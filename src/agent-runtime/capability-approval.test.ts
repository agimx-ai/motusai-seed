import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { canonicalSeedCapabilityApprovalPayload } from '@motus-ai/seed-sdk';
import { describe, expect, it } from 'vitest';
import {
  CapabilityApprovalController,
  classifyCapabilityApproval,
  type PendingCapabilityApproval,
} from './capability-approval.mjs';

describe('capability approval controller', () => {
  it('requests approval with hashed exact arguments and validates responder auth_id', async () => {
    const events: Array<PendingCapabilityApproval | null> = [];
    const controller = new CapabilityApprovalController((approval) => events.push(approval));

    const pendingPromise = controller.request({
      providerPluginId: 'com.motusai.seed.files',
      capability: 'files',
      capabilityVersion: 1,
      capabilityLabel: 'Files',
      method: 'write_file',
      methodLabel: 'write_file',
      risk: 'write',
      arguments: { root_id: 'root-1', path: 'note.md', content: 'hi' },
      displayArguments: { path: 'note.md', content: 'hi' },
      authorizationId: 'auth-1',
    });

    const pending = controller.current();
    expect(pending).toMatchObject({
      capability: 'files',
      method: 'write_file',
      arguments: { path: 'note.md', content: 'hi' },
      risk_tier: 'write',
      allow_for_run_eligible: true,
    });
    expect(events).toHaveLength(1);

    expect(controller.respond(pending!.id, 'wrong-auth', true)).toBe(false);
    expect(controller.respond(pending!.id, 'auth-1', true)).toBe(true);

    const approval = await pendingPromise;
    expect(controller.current()).toBeNull();
    expect(approval.kind).toBe('local_client_human_once');
    expect(approval.auth_id).toBe('auth-1');
    expect(approval.arguments_sha256).toBe(
      createHash('sha256')
        .update(
          canonicalSeedCapabilityApprovalPayload({
            provider_plugin_id: 'com.motusai.seed.files',
            capability: 'files',
            capability_version: 1,
            method: 'write_file',
            arguments: { root_id: 'root-1', path: 'note.md', content: 'hi' },
          }),
        )
        .digest('hex'),
    );
  });

  it('rejects on denial, revision feedback, or abort signal cancellation', async () => {
    const controller = new CapabilityApprovalController(() => undefined);
    const ac = new AbortController();
    const aborted = controller.request({
      providerPluginId: 'builtin.terminal',
      capability: 'terminal',
      capabilityVersion: 1,
      capabilityLabel: 'Terminal',
      method: 'run_bash_command',
      methodLabel: 'run_bash_command',
      risk: 'control',
      arguments: { command: 'rm -rf foo' },
      authorizationId: 'auth-1',
      signal: ac.signal,
    });
    ac.abort();
    await expect(aborted).rejects.toMatchObject({ name: 'AbortError' });

    const denied = controller.request({
      providerPluginId: 'builtin.terminal',
      capability: 'terminal',
      capabilityVersion: 1,
      capabilityLabel: 'Terminal',
      method: 'run_bash_command',
      methodLabel: 'run_bash_command',
      risk: 'control',
      arguments: { command: 'echo ok' },
      authorizationId: 'auth-1',
    });
    const current = controller.current()!;
    expect(controller.respond(current.id, 'auth-1', false)).toBe(true);
    await expect(denied).rejects.toMatchObject({ code: 'plugin_capability_denied' });

    const revised = controller.request({
      providerPluginId: 'com.motusai.seed.email',
      capability: 'email',
      capabilityVersion: 1,
      capabilityLabel: 'Email',
      method: 'send_message',
      methodLabel: 'send_message',
      risk: 'write',
      arguments: { to: ['a@example.com'], subject: 'Hi', text: 'Draft' },
      authorizationId: 'auth-1',
    });
    const revPending = controller.current()!;
    expect(revPending.risk_tier).toBe('external');
    expect(revPending.allow_for_run_eligible).toBe(false);
    expect(
      controller.respond(revPending.id, 'auth-1', false, {
        feedback: '把语气改柔和一点，并补充周三截止时间',
      }),
    ).toBe(true);
    await expect(revised).rejects.toMatchObject({
      code: 'plugin_capability_revision_requested',
      feedback: '把语气改柔和一点，并补充周三截止时间',
    });
  });

  it('queues concurrent approvals in FIFO order and auto-drains matching items when allowForRun is granted', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-approval-queue-'));
    try {
      const existingDoc = join(dir, 'existing.docx');
      writeFileSync(existingDoc, 'already-exists');

      const controller = new CapabilityApprovalController(() => undefined);
      const first = controller.request({
        providerPluginId: 'com.example.doc',
        capability: 'office',
        capabilityVersion: 1,
        capabilityLabel: 'Office',
        method: 'write_office_document',
        methodLabel: 'write_office_document',
        risk: 'write',
        arguments: { operation: 'batch', document_path: existingDoc, batch_commands: [{ text: 'part 1' }] },
        displayArguments: { operation: 'batch', document_path: existingDoc, batch_commands: [{ text: 'part 1' }] },
        authorizationId: 'auth-1',
      });
      const second = controller.request({
        providerPluginId: 'com.example.doc',
        capability: 'office',
        capabilityVersion: 1,
        capabilityLabel: 'Office',
        method: 'write_office_document',
        methodLabel: 'write_office_document',
        risk: 'write',
        arguments: { operation: 'batch', document_path: existingDoc, batch_commands: [{ text: 'part 2' }] },
        displayArguments: { operation: 'batch', document_path: existingDoc, batch_commands: [{ text: 'part 2' }] },
        authorizationId: 'auth-1',
      });

      const current = controller.current()!;
      expect(current.queued_count).toBe(1);
      expect(current.allow_for_run_eligible).toBe(true);

      // Granting allowForRun approves the first call AND immediately drains the queued second call
      expect(controller.respond(current.id, 'auth-1', true, { allowForRun: true })).toBe(true);
      const [r1, r2] = await Promise.all([first, second]);
      expect(r1.method).toBe('write_office_document');
      expect(r2.method).toBe('write_office_document');
      expect(controller.current()).toBeNull();

      // A third call in the same run also resolves immediately without prompting
      const third = await controller.request({
        providerPluginId: 'com.example.doc',
        capability: 'office',
        capabilityVersion: 1,
        capabilityLabel: 'Office',
        method: 'write_office_document',
        methodLabel: 'write_office_document',
        risk: 'write',
        arguments: { operation: 'add', document_path: existingDoc, text: 'part 3' },
        displayArguments: { operation: 'add', document_path: existingDoc, text: 'part 3' },
        authorizationId: 'auth-1',
      });
      expect(third.method).toBe('write_office_document');
      expect(controller.current()).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never applies allowForRun bulk trust to L2 external or control capabilities', async () => {
    const controller = new CapabilityApprovalController(() => undefined);
    const first = controller.request({
      providerPluginId: 'com.example.mail',
      capability: 'email',
      capabilityVersion: 1,
      capabilityLabel: 'Email',
      method: 'send_message',
      methodLabel: 'send_message',
      risk: 'write',
      arguments: { to: ['a@example.com'], subject: '1', text: 'one' },
      authorizationId: 'auth-1',
    });
    const second = controller.request({
      providerPluginId: 'com.example.mail',
      capability: 'email',
      capabilityVersion: 1,
      capabilityLabel: 'Email',
      method: 'send_message',
      methodLabel: 'send_message',
      risk: 'write',
      arguments: { to: ['b@example.com'], subject: '2', text: 'two' },
      authorizationId: 'auth-1',
    });

    const p1 = controller.current()!;
    expect(p1.risk_tier).toBe('external');
    expect(p1.allow_for_run_eligible).toBe(false);
    // Even if a caller passes allowForRun: true, L2 must ignore it and still prompt for the 2nd send
    expect(controller.respond(p1.id, 'auth-1', true, { allowForRun: true })).toBe(true);
    await first;

    const p2 = controller.current();
    expect(p2).not.toBeNull();
    expect(p2!.id).not.toBe(p1.id);
    expect(controller.respond(p2!.id, 'auth-1', true)).toBe(true);
    await second;
    expect(controller.current()).toBeNull();
  });

  it('classifies local drafts and newly created files (plus follow-up appends) as local_reversible', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-approval-tier-'));
    try {
      const freshPath = join(dir, 'report.docx');
      const existingPath = join(dir, 'existing.docx');
      writeFileSync(existingPath, 'existing');

      // Local draft -> L0
      expect(
        classifyCapabilityApproval({
          capability: 'email',
          method: 'save_draft',
          risk: 'write',
          arguments: { to: ['a@example.com'], subject: 'Draft', text: 'Hello' },
        }).riskTier,
      ).toBe('local_reversible');

      // Creating a brand-new file -> L0 + tracks path in controller
      const controller = new CapabilityApprovalController(() => undefined);
      const createInput = {
        providerPluginId: 'com.example.office',
        capability: 'office',
        capabilityVersion: 1,
        capabilityLabel: 'Office',
        method: 'write_office_document',
        methodLabel: 'write_office_document',
        risk: 'write' as const,
        arguments: { operation: 'create', document_path: freshPath },
        displayArguments: { operation: 'create', document_path: freshPath },
        authorizationId: 'auth-1',
      };
      expect(controller.classify(createInput).riskTier).toBe('local_reversible');
      controller.allow(createInput);

      // Even after the file exists on disk, follow-up batch writes in the same run stay L0
      writeFileSync(freshPath, 'created-now');
      expect(
        controller.classify({
          ...createInput,
          arguments: { operation: 'batch', document_path: freshPath },
          displayArguments: { operation: 'batch', document_path: freshPath },
        }).riskTier,
      ).toBe('local_reversible');

      // Modifying a pre-existing file is L1 (write)
      expect(
        controller.classify({
          ...createInput,
          arguments: { operation: 'batch', document_path: existingPath },
          displayArguments: { operation: 'batch', document_path: existingPath },
        }).riskTier,
      ).toBe('write');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('times out pending approvals gracefully so runs never hang forever', async () => {
    const controller = new CapabilityApprovalController(() => undefined, { timeoutMs: 30 });
    const req = controller.request({
      providerPluginId: 'com.example.mail',
      capability: 'email',
      capabilityVersion: 1,
      capabilityLabel: 'Email',
      method: 'send_message',
      methodLabel: 'send_message',
      risk: 'write',
      arguments: { to: ['a@example.com'], subject: 'Timeout test', text: 'Body' },
      authorizationId: 'auth-1',
    });
    expect(controller.current()).not.toBeNull();
    await expect(req).rejects.toMatchObject({ code: 'plugin_capability_approval_timeout' });
    expect(controller.current()).toBeNull();
  });
});

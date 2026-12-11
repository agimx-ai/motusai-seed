import { createHash } from 'node:crypto';
import { canonicalSeedCapabilityApprovalPayload } from '@motus-ai/seed-sdk';
import { describe, expect, it } from 'vitest';
import { CapabilityApprovalController, type PendingCapabilityApproval } from './capability-approval.mjs';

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

  it('rejects on denial or abort signal cancellation', async () => {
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
  });
});

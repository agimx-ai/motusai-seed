import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import {
  canonicalSeedCapabilityApprovalPayload,
  type SeedBillingReceipt,
  type SeedInvocation,
} from '@motus-ai/seed-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_BROWSER_PLUGIN_ID,
  BUILTIN_FILES_PLUGIN_ID,
  BUILTIN_RECORDING_PLUGIN_ID,
  BUILTIN_TERMINAL_PLUGIN_ID,
} from '../../shared/builtin-capabilities';
import { BUILTIN_AGENT_STORAGE_ID } from '../../shared/agent-runtime';
import { formatPromptAttachmentContextBlock } from '../../agent-runtime/attachments.mjs';
import { CapabilityApprovalController } from '../../agent-runtime/capability-approval.mjs';
import { buildSeedAgentTools, type DynamicAgentToolDescriptor } from '../../agent-runtime/seed-tools.mjs';
import { SeedPluginHost } from '../../connector/plugin-host';
import { FileBroker } from '../brokers/files';
import { BuiltinCapabilityRegistry } from './index';
import { capabilityProtocolDescriptor } from '../../shared/plugin-capability';
import { resolveSeedLocalizedText } from '../../shared/plugin-manifest';
import { validateLocalClientCapabilityApproval } from '../system/local-client-capability-approval';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('builtin capabilities registry (files + terminal)', () => {
  it('exposes builtin.files always and toggles builtin.terminal cleanly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'seed-builtin-caps-'));
    tempDirs.push(dir);
    const broker = new FileBroker(
      () => ({ backup_root: join(dir, 'backups') }),
      async () => undefined,
    );
    const registry = new BuiltinCapabilityRegistry({ fileBroker: broker, dataRoot: dir });

    const withTerminal = registry.runtimeDefinitions({ appVersion: '0.3.26', terminalEnabled: true });
    expect(withTerminal.map((d) => d.package_id)).toEqual([
      BUILTIN_FILES_PLUGIN_ID,
      BUILTIN_TERMINAL_PLUGIN_ID,
      BUILTIN_RECORDING_PLUGIN_ID,
      'builtin.home',
      BUILTIN_BROWSER_PLUGIN_ID,
    ]);

    const withoutTerminal = registry.runtimeDefinitions({ appVersion: '0.3.26', terminalEnabled: false });
    expect(withoutTerminal.map((d) => d.package_id)).toEqual([
      BUILTIN_FILES_PLUGIN_ID,
      BUILTIN_RECORDING_PLUGIN_ID,
      'builtin.home',
      BUILTIN_BROWSER_PLUGIN_ID,
    ]);

    const browserSnapshot = await registry.start(BUILTIN_BROWSER_PLUGIN_ID);
    expect(browserSnapshot.capabilities).toEqual(['browser']);
    const browserCap = browserSnapshot.capabilityDefinitions?.find((item) => item.id === 'browser');
    expect(browserCap?.methods.map((m) => m.name)).toEqual([
      'open',
      'tabs',
      'navigate',
      'snapshot',
      'act',
      'screenshot',
      'capture_long_screenshot',
      'diagnostics',
      'read',
      'save_media',
      'autofill',
      'handover',
      'list_playbooks',
      'run_playbook',
      'save_playbook',
      'propose_playbook_heal',
    ]);
    expect(browserCap?.methods.every((m) => m.annotations?.['browser.only'] === true)).toBe(true);

    const recordingDef = withTerminal.find((d) => d.package_id === BUILTIN_RECORDING_PLUGIN_ID)!;
    expect(recordingDef.consumes).toEqual([
      { match: { method_annotation: 'meeting.exporter', equals: true } },
    ]);

    const filesSnapshot = await registry.start(BUILTIN_FILES_PLUGIN_ID);
    expect(filesSnapshot.capabilities).toEqual(['files', 'file_bytes']);

    const termSnapshot = await registry.start(BUILTIN_TERMINAL_PLUGIN_ID);
    expect(termSnapshot.capabilities).toEqual(['terminal']);

    const recordingSnapshot = await registry.start(BUILTIN_RECORDING_PLUGIN_ID);
    expect(recordingSnapshot.capabilities).toEqual(['recording']);
    const recordingCap = recordingSnapshot.capabilityDefinitions?.find((item) => item.id === 'recording');
    expect(recordingCap?.events?.map((event) => event.name)).toEqual([
      'meeting.completed',
      'meeting.summarized',
    ]);
    expect(recordingCap?.methods.some((method) => method.name === 'get')).toBe(true);

    registry.stopAll();
    broker.dispose();
  });

  it('executes built-in files (read/write/edit/read_image/file_bytes) against FileBroker', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'seed-builtin-files-')));
    tempDirs.push(dir);
    const workspace = join(dir, 'workspace');
    const broker = new FileBroker(
      () => ({ backup_root: join(dir, 'backups') }),
      async () => undefined,
    );
    const registry = new BuiltinCapabilityRegistry({ fileBroker: broker, dataRoot: dir });
    await registry.start(BUILTIN_FILES_PLUGIN_ID);

    const roots = (await registry.invoke(BUILTIN_FILES_PLUGIN_ID, 'files', 'list_filesystem_roots', {
      request_id: 'r1',
      arguments: {},
    } as SeedInvocation)) as Array<{ id: string; display_path: string }>;
    expect(roots.length).toBeGreaterThan(0);
    const rootId = roots[0]!.id;
    const rel = (absPath: string) => relative(roots[0]!.display_path, absPath);

    await registry.invoke(BUILTIN_FILES_PLUGIN_ID, 'files', 'create_directory', {
      request_id: 'r2',
      arguments: { root_id: rootId, path: rel(workspace) },
    } as SeedInvocation);

    const txtPath = join(workspace, 'notes.txt');
    const relTxt = rel(txtPath);
    await registry.invoke(BUILTIN_FILES_PLUGIN_ID, 'files', 'write_file', {
      request_id: 'r3',
      arguments: { root_id: rootId, path: relTxt, content: 'line1\nline2\nline3\n' },
    } as SeedInvocation);

    await registry.invoke(BUILTIN_FILES_PLUGIN_ID, 'files', 'edit_file', {
      request_id: 'r4',
      arguments: {
        root_id: rootId,
        path: relTxt,
        edits: [{ oldText: 'line2', newText: 'updated-line2' }],
      },
    } as SeedInvocation);

    const readRes = (await registry.invoke(BUILTIN_FILES_PLUGIN_ID, 'files', 'read_file', {
      request_id: 'r5',
      arguments: { root_id: rootId, path: relTxt, offset: 1, limit: 10 },
    } as SeedInvocation)) as { content: string; lines_read: number };
    expect(readRes.content).toContain('updated-line2');
    expect(readRes.lines_read).toBeGreaterThanOrEqual(3);

    // 1x1 PNG valid magic bytes
    const pngPath = join(workspace, 'pixel.png');
    await writeFile(
      pngPath,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      ),
    );
    const imgRes = (await registry.invoke(BUILTIN_FILES_PLUGIN_ID, 'files', 'read_image', {
      request_id: 'r6',
      arguments: { root_id: rootId, path: rel(pngPath) },
    } as SeedInvocation)) as { content: Array<{ type: string; mime_type: string }> };
    expect(imgRes.content[0]?.type).toBe('image');
    expect(imgRes.content[0]?.mime_type).toBe('image/png');

    const bytesRes = (await registry.invoke(BUILTIN_FILES_PLUGIN_ID, 'file_bytes', 'read_file_bytes', {
      request_id: 'r7',
      arguments: { root_id: rootId, path: relTxt },
    } as SeedInvocation)) as { content_base64: string; size: number };
    expect(Buffer.from(bytesRes.content_base64, 'base64').toString('utf8')).toContain('updated-line2');
    expect(bytesRes.size).toBeGreaterThan(0);

    registry.stopAll();
    broker.dispose();
  });

  it('executes built-in terminal commands in workspace and rejects missing workspace', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'seed-builtin-terminal-'));
    tempDirs.push(dir);
    const broker = new FileBroker(
      () => ({ backup_root: join(dir, 'backups') }),
      async () => undefined,
    );
    const registry = new BuiltinCapabilityRegistry({ fileBroker: broker, dataRoot: dir });
    await registry.start(BUILTIN_TERMINAL_PLUGIN_ID);

    const method = process.platform === 'win32' ? 'run_powershell_command' : 'run_bash_command';
    await expect(
      registry.invoke(BUILTIN_TERMINAL_PLUGIN_ID, 'terminal', method, {
        request_id: 't0',
        arguments: { command: 'echo missing' },
      } as SeedInvocation),
    ).rejects.toMatchObject({ code: 'workspace_required' });

    const res = (await registry.invoke(BUILTIN_TERMINAL_PLUGIN_ID, 'terminal', method, {
      request_id: 't1',
      context: { kind: 'workspace', value: { cwd: dir } },
      arguments: { command: 'echo seed-builtin-terminal-ok' },
    } as SeedInvocation)) as { output: string; exit_code: number | null; timed_out: boolean; truncated: boolean };

    expect(res.exit_code).toBe(0);
    expect(res.timed_out).toBe(false);
    expect(res.truncated).toBe(false);
    expect(res.output).toContain('seed-builtin-terminal-ok');

    registry.stopAll();
    broker.dispose();
  });

  it('interpolates root_id in localized filesystem_root_missing error messages and restricts terminal methods by platform', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'seed-builtin-i18n-'));
    tempDirs.push(dir);
    const broker = new FileBroker(
      () => ({ backup_root: join(dir, 'backups') }),
      async () => undefined,
    );
    const registry = new BuiltinCapabilityRegistry({ fileBroker: broker, dataRoot: dir });
    await registry.start(BUILTIN_FILES_PLUGIN_ID);

    const defs = registry.runtimeDefinitions({ appVersion: '0.3.29', terminalEnabled: true });
    const filesDef = defs.find((d) => d.package_id === BUILTIN_FILES_PLUGIN_ID)!;
    const filesDescriptor = capabilityProtocolDescriptor(
      registry.capabilityDefinitions(BUILTIN_FILES_PLUGIN_ID)[0]!,
      filesDef.sdk_manifest?.translations,
    );

    const localizedZh = resolveSeedLocalizedText(filesDescriptor.errors?.filesystem_root_missing, 'zh-CN', '');
    expect(localizedZh).toContain('{root_id}');

    let caught: { code?: string; message?: string; params?: Record<string, unknown> } | undefined;
    try {
      await registry.invoke(BUILTIN_FILES_PLUGIN_ID, 'files', 'read_file', {
        request_id: 'r-bad-root',
        arguments: { root_id: 'local', path: 'note.md' },
      } as SeedInvocation);
    } catch (error) {
      caught = error as { code?: string; message?: string; params?: Record<string, unknown> };
    }
    expect(caught?.code).toBe('filesystem_root_missing');
    expect(caught?.params).toEqual({ root_id: 'local' });
    const formatted = localizedZh.replace(/\{([a-z][a-z0-9_.-]*)\}/g, (_m, k) => String(caught?.params?.[k] ?? ''));
    expect(formatted).toContain('local');
    expect(formatted).not.toContain('{root_id}');

    const termCap = registry.capabilityDefinitions(BUILTIN_TERMINAL_PLUGIN_ID)[0]!;
    const bashMethod = termCap.methods.find((m) => m.name === 'run_bash_command');
    const psMethod = termCap.methods.find((m) => m.name === 'run_powershell_command');
    expect(bashMethod?.platforms).toEqual(['darwin', 'linux']);
    expect(psMethod?.platforms).toEqual(['win32']);

    registry.stopAll();
    broker.dispose();
  });

  it('runs real full-chain agent tools (files, terminal, billing, approval, and .base attachments) through remote SeedPluginHost', async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), 'seed-full-chain-')));
    tempDirs.push(dir);
    const vault = join(dir, 'vault');
    await mkdir(join(vault, '00 Inbox'), { recursive: true });
    await mkdir(join(vault, '50 待产准备'), { recursive: true });
    await writeFile(join(vault, '00 Inbox/语音转写.md'), '第一行：产品定位与关键机制。\n第二行：研发启示。\n', 'utf8');
    await writeFile(join(vault, '50 待产准备/待产包清单.base'), 'filters:\n  and:\n    - file.inFolder("50 待产准备")\n', 'utf8');

    const broker = new FileBroker(
      () => ({ backup_root: join(dir, 'backups') }),
      async () => undefined,
    );
    const registry = new BuiltinCapabilityRegistry({ fileBroker: broker, dataRoot: join(dir, 'cap-data') });
    const runtimePlugins = registry.runtimeDefinitions({ appVersion: '0.3.42', terminalEnabled: true });
    const consumedApprovals = new Map<string, number>();
    const authId = 'obsidian-auth-e2e';
    const emptyReceipt: SeedBillingReceipt = { version: 1, complete: true, charges: [] };

    const host = new SeedPluginHost(
      {
        configuration: () => ({
          type: 'configure',
          appVersion: '0.3.42',
          locale: 'zh-CN',
          backupRoot: join(dir, 'backups'),
          pluginDataRoot: join(dir, 'plugin-data'),
          plugins: runtimePlugins,
        }),
        invoke_host: async (service, args) => {
          if (service === 'seed.native.start') {
            return await registry.start((args.plugin as { package_id: string }).package_id);
          }
          if (service === 'seed.native.stop') {
            registry.stop(String(args.package_id || ''));
            return null;
          }
          if (service === 'seed.native.cancel') {
            registry.cancel(String(args.package_id || ''), String(args.request_id || ''));
            return null;
          }
          if (service === 'seed.native.invoke') {
            const includeBilling = args.include_billing === true;
            try {
              const result = await registry.invoke(
                String(args.package_id || ''),
                String(args.capability || ''),
                String(args.method || ''),
                args.invocation as SeedInvocation,
              );
              return includeBilling ? { result, billing: emptyReceipt } : result;
            } catch (error) {
              if (includeBilling) {
                throw Object.assign(error instanceof Error ? error : new Error(String(error)), {
                  billing: emptyReceipt,
                });
              }
              throw error;
            }
          }
          if (service === 'seed.plugin-capability.verify-approval') {
            const valid = validateLocalClientCapabilityApproval(args, consumedApprovals);
            if (!valid || valid.authorizationId !== authId) return { allowed: false };
            consumedApprovals.set(valid.id, valid.expiresAt);
            return { allowed: true };
          }
          if (service === 'seed.plugin.audit') return null;
          throw new Error(`Unexpected host service in integration test: ${service}`);
        },
      },
      undefined,
      'remote',
    );

    try {
      await host.start(runtimePlugins);

      const descriptors: DynamicAgentToolDescriptor[] = [];
      for (const plugin of runtimePlugins) {
        const snapshot = host.runtimeSnapshot(plugin.package_id);
        for (const cap of snapshot?.capabilityDefinitions ?? []) {
          const capDesc = capabilityProtocolDescriptor(cap, plugin.sdk_manifest?.translations);
          for (const method of cap.methods) {
            if (method.annotations?.['agent.tool'] !== true) continue;
            if (method.platforms && !method.platforms.includes(process.platform)) continue;
            const localizedMethod = capDesc.methods.find((item) => item.name === method.name);
            descriptors.push({
              provider_plugin_id: plugin.package_id,
              capability_id: cap.id,
              capability_version: cap.version,
              capability_label: capDesc.description || cap.id,
              method: method.name,
              method_label: method.name,
              tool_name: String(method.annotations?.['agent.tool_name'] || method.name),
              ...(localizedMethod?.display_name ? { display_name_localized: localizedMethod.display_name } : {}),
              description: method.name,
              risk: method.risk,
              input_schema: method.inputSchema,
              annotations: method.annotations,
            });
          }
        }
      }

      const approvalController = new CapabilityApprovalController(() => undefined);
      const tools = buildSeedAgentTools(
        descriptors,
        'default',
        async (input) => {
          const context: Record<string, unknown> = {};
          if (input.cwd) context.cwd = input.cwd;
          if (input.auth_id) context.auth_id = input.auth_id;
          if (input.session_id) context.session_id = input.session_id;
          return await host.invokeConsumedByPackage(
            BUILTIN_AGENT_STORAGE_ID,
            {
              provider_plugin_id: input.provider_plugin_id,
              capability: input.capability,
              method: input.method,
              arguments: input.arguments,
              context,
              ...(input.approval ? { approval: input.approval } : {}),
              include_billing: true,
              request_id: input.request_id || 'e2e-req',
            },
            [BUILTIN_AGENT_STORAGE_ID],
          );
        },
        {
          cwd: vault,
          authId,
          sessionId: 'conv-e2e',
          approve: (req) => Promise.resolve(approvalController.allow({ ...req, authorizationId: authId })),
        },
      );
      const byName = new Map(tools.map((tool) => [tool.name, tool]));

      const listed = await byName.get('list_directory')!.execute('e2e-list', {}, undefined, undefined, undefined as never);
      expect((listed.content[0] as { text: string }).text).toContain('00 Inbox');
      expect((listed.content[0] as { text: string }).text).toContain('50 待产准备');

      const transcript = await byName
        .get('read_file')!
        .execute('e2e-read-md', { path: '00 Inbox/语音转写.md' }, undefined, undefined, undefined as never);
      expect((transcript.content[0] as { text: string }).text).toContain('产品定位与关键机制');
      expect(transcript.details).toMatchObject({ billing_receipt: emptyReceipt });

      const baseRes = await byName
        .get('read_file')!
        .execute('e2e-read-base', { path: '50 待产准备/待产包清单.base' }, undefined, undefined, undefined as never);
      expect(JSON.parse((baseRes.content[0] as { text: string }).text).content).toContain(
        'file.inFolder("50 待产准备")',
      );

      await expect(
        byName.get('read_file')!.execute('e2e-missing', { path: 'not-found.md' }, undefined, undefined, undefined as never),
      ).rejects.toMatchObject({ billing: emptyReceipt });

      await byName.get('create_directory')!.execute(
        'e2e-mkdir',
        { path: 'diagrams' },
        undefined,
        undefined,
        undefined as never,
      );
      await byName.get('write_file')!.execute(
        'e2e-write',
        { path: 'diagrams/arch.excalidraw.md', content: '# Diagram v1\n' },
        undefined,
        undefined,
        undefined as never,
      );
      await byName.get('edit_file')!.execute(
        'e2e-edit',
        {
          path: 'diagrams/arch.excalidraw.md',
          edits: [{ oldText: 'Diagram v1', newText: 'Diagram v2' }],
        },
        undefined,
        undefined,
        undefined as never,
      );
      expect(await readFile(join(vault, 'diagrams/arch.excalidraw.md'), 'utf8')).toBe('# Diagram v2\n');

      // Ensure our approval check really exercised canonical payload verification
      expect(consumedApprovals.size).toBe(3);
      expect(
        createHash('sha256').update(canonicalSeedCapabilityApprovalPayload({
          provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
          capability: 'files',
          capability_version: 1,
          method: 'write_file',
          arguments: {},
        })).digest('hex'),
      ).toHaveLength(64);

      const termToolName = process.platform === 'win32' ? 'run_powershell_command' : 'run_bash_command';
      const termOut = await byName
        .get(termToolName)!
        .execute('e2e-term', { command: 'echo terminal-e2e-ok' }, undefined, undefined, undefined as never);
      expect((termOut.content[0] as { text: string }).text).toContain('terminal-e2e-ok');

      const attWork = formatPromptAttachmentContextBlock(
        [
          {
            source: 'workspace',
            path: '50 待产准备/待产包清单.base',
            name: '待产包清单.base',
            mime_type: 'application/octet-stream',
            size: 48,
          },
        ],
        descriptors,
        ['text'],
        new Set(tools.map((tool) => tool.name)),
      );
      expect(attWork).toContain('path="50 待产准备/待产包清单.base" read_with="read_file" />');

      const attChat = formatPromptAttachmentContextBlock(
        [
          {
            source: 'workspace',
            path: '50 待产准备/待产包清单.base',
            name: '待产包清单.base',
            mime_type: 'application/octet-stream',
            size: 48,
          },
        ],
        descriptors,
        ['text'],
        new Set(['attachment_read']),
        new Set(tools.map((tool) => tool.name)),
      );
      expect(attChat).toContain('path="50 待产准备/待产包清单.base" read_with="read_file" requires_work_mode="true" />');
    } finally {
      await host.stop();
      registry.stopAll();
      broker.dispose();
    }
  });

  it('blocks builtin.browser capability calls when delegate feature flag is disabled', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'seed-builtin-browser-flag-'));
    tempDirs.push(dir);
    const broker = new FileBroker(
      () => ({ backup_root: join(dir, 'backups') }),
      async () => undefined,
    );
    const registry = new BuiltinCapabilityRegistry({ fileBroker: broker, dataRoot: dir });
    await registry.start(BUILTIN_BROWSER_PLUGIN_ID);

    let enabled = false;
    const calls: string[] = [];
    registry.setBrowserBridge(
      {
        handleCapabilityInvoke: async (method) => {
          calls.push(method);
          return { ok: true, method };
        },
      },
      () => enabled,
    );

    await expect(
      registry.invoke(BUILTIN_BROWSER_PLUGIN_ID, 'browser', 'list_playbooks', {
        request_id: 'b-disabled',
        arguments: {},
      } as SeedInvocation),
    ).rejects.toMatchObject({ code: 'feature_disabled' });
    expect(calls).toEqual([]);

    enabled = true;
    const res = await registry.invoke(BUILTIN_BROWSER_PLUGIN_ID, 'browser', 'list_playbooks', {
      request_id: 'b-enabled',
      arguments: {},
    } as SeedInvocation);
    expect(res).toEqual({ ok: true, method: 'list_playbooks' });
    expect(calls).toEqual(['list_playbooks']);

    registry.stopAll();
    broker.dispose();
  });
});

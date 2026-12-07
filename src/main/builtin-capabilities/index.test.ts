import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import type { SeedInvocation } from '@motus-ai/seed-sdk';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BUILTIN_FILES_PLUGIN_ID,
  BUILTIN_TERMINAL_PLUGIN_ID,
} from '../../shared/builtin-capabilities';
import { FileBroker } from '../brokers/files';
import { BuiltinCapabilityRegistry } from './index';
import { capabilityProtocolDescriptor } from '../../shared/plugin-capability';
import { resolveSeedLocalizedText } from '../../shared/plugin-manifest';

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
    ]);

    const withoutTerminal = registry.runtimeDefinitions({ appVersion: '0.3.26', terminalEnabled: false });
    expect(withoutTerminal.map((d) => d.package_id)).toEqual([BUILTIN_FILES_PLUGIN_ID]);

    const filesSnapshot = await registry.start(BUILTIN_FILES_PLUGIN_ID);
    expect(filesSnapshot.capabilities).toEqual(['files', 'file_bytes']);

    const termSnapshot = await registry.start(BUILTIN_TERMINAL_PLUGIN_ID);
    expect(termSnapshot.capabilities).toEqual(['terminal']);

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
});

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bootstrapWorkbench,
  mergeMetaDependencies,
  readWorkbenchManifest,
  writeWorkbenchManifest,
} from '@motus-ai/seed-sdk/workbench/tools';
import { DatasetCachePolicyEnforcer } from './cache-policy.mjs';
import {
  commitWorkbenchApp,
  diffWorkbenchApp,
  listWorkbenchCommits,
  migrateLegacyAppGitIfNeeded,
  revertWorkbenchAppCode,
} from './git-engine.mjs';
import { WorkbenchSqliteManager } from './sqlite-engine.mjs';
import { readTextFiles } from './text-files.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('workbench runtime engines (sqlite, git, cache_policy)', () => {
  it('applies safe sqlite migrations, blocks unapproved destructive changes, and backs up/restores cleanly', async () => {
    const root = await makeTempDir('seed-wb-sqlite-');
    const sqlite = new WorkbenchSqliteManager(root);
    try {
      const v1 = {
        tables: [
          {
            name: 'notes',
            columns: [
              { name: 'id', type: 'text' as const, primaryKey: true },
              { name: 'note', type: 'text' as const },
            ],
          },
        ],
      };
      const firstChanges = await sqlite.applySchema('demo', v1);
      expect(firstChanges).toEqual([{ kind: 'create_table', table: 'notes', destructive: false }]);
      await sqlite.insertRow('demo', 'notes', { id: 'n1', note: '初始记录' });
      expect((await sqlite.queryTable('demo', 'notes')).rows).toEqual([{ id: 'n1', note: '初始记录' }]);

      // Safe column addition succeeds automatically
      const v2 = {
        tables: [
          {
            name: 'notes',
            columns: [
              { name: 'id', type: 'text' as const, primaryKey: true },
              { name: 'note', type: 'text' as const },
              { name: 'priority', type: 'integer' as const, defaultValue: 1 },
            ],
          },
        ],
      };
      const safeChanges = await sqlite.applySchema('demo', v2);
      expect(safeChanges).toEqual([{ kind: 'add_column', table: 'notes', column: 'priority', destructive: false }]);

      const backupPath = await sqlite.backup('demo', 'sha-v2');
      await sqlite.kvSet('demo', 'filter', { status: 'open' });
      expect(await sqlite.kvGet('demo', 'filter')).toEqual({ found: true, value: { status: 'open' } });

      // Destructive table drop is rejected without approval
      await expect(sqlite.applySchema('demo', { tables: [] })).rejects.toMatchObject({
        code: 'destructive_schema_change',
      });

      // With explicit approval it succeeds, and backup restores prior data
      await sqlite.applySchema('demo', { tables: [] }, { allowDestructive: true });
      expect((await sqlite.queryTable('demo', 'notes')).rows).toEqual([]);
      await sqlite.restore('demo', backupPath);
      expect((await sqlite.queryTable('demo', 'notes')).rows).toEqual([{ id: 'n1', note: '初始记录', priority: 1 }]);
    } finally {
      sqlite.closeAll();
    }
  });

  it('commits only source files in git and reverts code without wiping personal sqlite data', async () => {
    const root = await makeTempDir('seed-wb-git-');
    await bootstrapWorkbench({ rootDir: root });
    const appDir = join(root, 'apps', 'board');
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, 'App.tsx'), 'export default function App() { return <div>v1</div>; }\n');
    await writeFile(join(appDir, 'meta.json'), '{"id":"board","name":"Board"}\n');

    const sqlite = new WorkbenchSqliteManager(root);
    try {
      await sqlite.applySchema('board', {
        tables: [{ name: 'notes', columns: [{ name: 'id', type: 'text', primaryKey: true }, { name: 'text', type: 'text' }] }],
      });
      await sqlite.insertRow('board', 'notes', { id: '1', text: '员工备注1' });

      const oid1 = await commitWorkbenchApp({ rootDir: root, appId: 'board', message: 'feat(board): v1', sessionId: 's1' });
      expect(existsSync(join(root, '.git'))).toBe(false);
      expect(existsSync(join(appDir, '.git'))).toBe(true);
      expect(existsSync(join(appDir, '.gitignore'))).toBe(true);

      await writeFile(join(appDir, 'App.tsx'), 'export default function App() { return <div>v2 broken</div>; }\n');
      await sqlite.insertRow('board', 'notes', { id: '2', text: '员工备注2' });

      const diff = await diffWorkbenchApp({ rootDir: root, appId: 'board', oid: oid1 });
      expect(diff.changedFiles.map((f) => f.file)).toEqual(['App.tsx']);

      await commitWorkbenchApp({ rootDir: root, appId: 'board', message: 'feat(board): v2' });
      const reverted = await revertWorkbenchAppCode({ rootDir: root, appId: 'board', targetOid: oid1 });
      expect(reverted.restoredFiles).toEqual(['App.tsx', 'meta.json']);

      const logs = await listWorkbenchCommits({ rootDir: root, appId: 'board', limit: 5 });
      expect(logs[0]?.message).toContain('revert(board)');
      // Personal SQLite data added after v1 is 100% preserved!
      expect((await sqlite.queryTable('board', 'notes')).rows).toHaveLength(2);
    } finally {
      sqlite.closeAll();
    }
  });

  it('isolates git commits, logs, and diffs per app without cross-app pollution', async () => {
    const root = await makeTempDir('seed-wb-git-isolated-');
    await bootstrapWorkbench({ rootDir: root });
    const appADir = join(root, 'apps', 'board-a');
    const appBDir = join(root, 'apps', 'board-b');
    await mkdir(appADir, { recursive: true });
    await mkdir(appBDir, { recursive: true });

    await writeFile(join(appADir, 'App.tsx'), 'export default function App() { return <div>A1</div>; }\n');
    await commitWorkbenchApp({ rootDir: root, appId: 'board-a', message: 'feat(board-a): a1' });

    await writeFile(join(appBDir, 'App.tsx'), 'export default function App() { return <div>B1</div>; }\n');
    await commitWorkbenchApp({ rootDir: root, appId: 'board-b', message: 'feat(board-b): b1' });

    await writeFile(join(appBDir, 'App.tsx'), 'export default function App() { return <div>B2</div>; }\n');
    await commitWorkbenchApp({ rootDir: root, appId: 'board-b', message: 'feat(board-b): b2' });

    const logsA = await listWorkbenchCommits({ rootDir: root, appId: 'board-a', limit: 10 });
    const logsB = await listWorkbenchCommits({ rootDir: root, appId: 'board-b', limit: 10 });
    expect(logsA.map((c) => c.message)).toEqual(['feat(board-a): a1']);
    expect(logsB.map((c) => c.message)).toEqual(['feat(board-b): b2', 'feat(board-b): b1']);

    await writeFile(join(appADir, 'App.tsx'), 'export default function App() { return <div>A2 draft</div>; }\n');
    const diffA = await diffWorkbenchApp({ rootDir: root, appId: 'board-a' });
    expect(diffA.targetOid).toBe(logsA[0]?.oid);
    expect(diffA.changedFiles).toEqual([
      {
        file: 'App.tsx',
        before: 'export default function App() { return <div>A1</div>; }\n',
        after: 'export default function App() { return <div>A2 draft</div>; }\n',
      },
    ]);

    // Deleting board-b completely removes its .git without touching board-a
    await rm(appBDir, { recursive: true, force: true });
    expect(await listWorkbenchCommits({ rootDir: root, appId: 'board-b', limit: 10 })).toEqual([]);
    expect((await listWorkbenchCommits({ rootDir: root, appId: 'board-a', limit: 10 })).map((c) => c.message)).toEqual([
      'feat(board-a): a1',
    ]);
  });

  it('migrates legacy app directory into standalone .git idempotently without touching data.sqlite', async () => {
    const root = await makeTempDir('seed-wb-git-migrate-');
    await bootstrapWorkbench({ rootDir: root });
    const appDir = join(root, 'apps', 'legacy-app');
    await mkdir(appDir, { recursive: true });
    await writeFile(join(appDir, 'App.tsx'), 'export default function App() { return <div>Legacy</div>; }\n');

    const sqlite = new WorkbenchSqliteManager(root);
    try {
      await sqlite.applySchema('legacy-app', {
        tables: [{ name: 'items', columns: [{ name: 'id', type: 'text', primaryKey: true }, { name: 'name', type: 'text' }] }],
      });
      await sqlite.insertRow('legacy-app', 'items', { id: '1', name: '保留数据' });

      expect(await migrateLegacyAppGitIfNeeded(root, 'legacy-app')).toBe(true);
      expect(existsSync(join(appDir, '.git'))).toBe(true);
      expect(await migrateLegacyAppGitIfNeeded(root, 'legacy-app')).toBe(false);

      const logs = await listWorkbenchCommits({ rootDir: root, appId: 'legacy-app', limit: 5 });
      expect(logs).toHaveLength(1);
      expect(logs[0]?.message).toContain('initialize standalone app git history');
      expect((await sqlite.queryTable('legacy-app', 'items')).rows).toEqual([{ id: '1', name: '保留数据' }]);
    } finally {
      sqlite.closeAll();
    }
  });

  it('strictly enforces no_store and ttl cache_policy', () => {
    const enforcer = new DatasetCachePolicyEnforcer();
    const sampleResult = {
      dataset_id: 'quality.defects_daily',
      rows: [{ id: 1 }],
      total: 1,
      page: 1,
      page_size: 50,
      cache_policy: { kind: 'no_store' as const },
      fetched_at: new Date().toISOString(),
      source: 'live' as const,
    };

    enforcer.set('quality.defects_daily', '{}', { kind: 'no_store' }, sampleResult);
    expect(enforcer.get('quality.defects_daily', '{}', { kind: 'no_store' })).toBeNull();
    expect(() => enforcer.assertLocalPersistenceAllowed('quality.defects_daily', { kind: 'no_store' })).toThrow(
      'no_store',
    );

    enforcer.set('shift.roster', '{}', { kind: 'ttl', ttl_seconds: 60 }, { ...sampleResult, dataset_id: 'shift.roster' });
    expect(enforcer.get('shift.roster', '{}', { kind: 'ttl', ttl_seconds: 60 })?.source).toBe('ttl_cache');
    enforcer.invalidateDataset('shift.roster');
    expect(enforcer.get('shift.roster', '{}', { kind: 'ttl', ttl_seconds: 60 })).toBeNull();
  });

  it('preserves existing dependencies when staging meta.json omits dependencies field', () => {
    const existingMeta = JSON.stringify({
      id: 'demo',
      name: 'Demo',
      dependencies: { echarts: '^6.1.0', '@xyflow/react': '^13.0.3' },
    });
    const incomingWithoutDeps = JSON.stringify({
      id: 'demo',
      name: 'Demo Renamed',
      entry: 'App.tsx',
    });

    const merged = JSON.parse(mergeMetaDependencies(incomingWithoutDeps, existingMeta)) as Record<string, unknown>;
    expect(merged.name).toBe('Demo Renamed');
    expect(merged.dependencies).toEqual({ echarts: '^6.1.0', '@xyflow/react': '^13.0.3' });

    const incomingExplicitClear = JSON.stringify({
      id: 'demo',
      name: 'Demo Cleared',
      dependencies: {},
    });
    const cleared = JSON.parse(mergeMetaDependencies(incomingExplicitClear, existingMeta)) as Record<string, unknown>;
    expect(cleared.dependencies).toEqual({});

    expect(mergeMetaDependencies('{ invalid json', existingMeta)).toBe('{ invalid json');
  });

  it('reads legacy flat workbench manifests and round-trips nested folders with folderId', async () => {
    const root = await makeTempDir('seed-wb-manifest-');
    await bootstrapWorkbench({ rootDir: root });
    await writeFile(
      join(root, 'workbench.json'),
      JSON.stringify({
        schemaVersion: 1,
        workbenchApiVersion: 1,
        apps: [
          {
            id: 'legacy-app',
            name: 'Legacy App',
            description: '',
            icon: 'layout-grid',
            pinned: false,
            order: 0,
            updatedAt: '2026-12-01T00:00:00Z',
          },
        ],
      }),
      'utf8',
    );
    const legacy = await readWorkbenchManifest(root);
    expect(legacy.folders).toBeUndefined();
    expect(legacy.apps[0]?.folderId).toBeUndefined();

    await writeWorkbenchManifest(root, {
      schemaVersion: 1,
      workbenchApiVersion: 1,
      activeAppId: 'legacy-app',
      folders: [
        { id: 'work', name: 'Work', order: 0, updatedAt: '2026-12-07T00:00:00Z' },
        { id: 'finance', name: 'Finance', parentId: 'work', order: 0, updatedAt: '2026-12-07T00:00:00Z' },
      ],
      apps: [{ ...legacy.apps[0]!, folderId: 'finance' }],
    });
    const saved = await readWorkbenchManifest(root);
    expect(saved.folders).toHaveLength(2);
    expect(saved.folders?.[1]?.parentId).toBe('work');
    expect(saved.apps[0]?.folderId).toBe('finance');
  });

  it('collects UTF-8 source/text assets while skipping binary files, sqlite files, and build dirs', async () => {
    const root = await makeTempDir('seed-wb-textfiles-');
    await mkdir(join(root, 'src'), { recursive: true });
    await mkdir(join(root, 'assets'), { recursive: true });
    await mkdir(join(root, 'node_modules', 'pkg'), { recursive: true });
    await mkdir(join(root, 'dist'), { recursive: true });
    await mkdir(join(root, '.git'), { recursive: true });

    await writeFile(join(root, 'App.tsx'), 'export default function App() { return null; }', 'utf8');
    await writeFile(join(root, 'src', 'helper.ts'), 'export const x = 1;', 'utf8');
    await writeFile(join(root, 'meta.json'), '{"id":"demo"}', 'utf8');
    await writeFile(join(root, 'assets', 'icon.svg'), '<svg viewBox="0 0 10 10" />', 'utf8');
    await writeFile(join(root, 'sample.csv'), 'a,b\n1,2\n', 'utf8');

    // Should be skipped
    await writeFile(join(root, 'assets', 'export.xlsx'), Buffer.from('not-really-text'));
    await writeFile(join(root, 'assets', 'preview.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00]));
    await writeFile(join(root, 'assets', 'manual.pdf'), Buffer.from('%PDF-1.4'));
    await writeFile(join(root, 'assets', 'archive.zip'), Buffer.from('PK\x03\x04'));
    await writeFile(join(root, 'unknown.dat'), Buffer.from([0x41, 0x00, 0x42, 0x43]));
    await writeFile(join(root, 'data.sqlite'), Buffer.from('SQLite format 3\x00'));
    await writeFile(join(root, 'data.sqlite-wal'), Buffer.from('wal'));
    await writeFile(join(root, 'node_modules', 'pkg', 'index.js'), 'module.exports = {};', 'utf8');
    await writeFile(join(root, 'dist', 'bundle.js'), 'console.log(1);', 'utf8');
    await writeFile(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');

    const collected = await readTextFiles(root);
    expect(Object.keys(collected).sort()).toEqual([
      'App.tsx',
      'assets/icon.svg',
      'meta.json',
      'sample.csv',
      'src/helper.ts',
    ]);
    expect(collected['assets/icon.svg']).toBe('<svg viewBox="0 0 10 10" />');
  });
});

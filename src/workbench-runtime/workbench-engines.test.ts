import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bootstrapWorkbench,
  generateWorkbenchAppFiles,
  inspectSeedAppArchive,
  mergeMetaDependencies,
  packWorkbenchApp,
  readWorkbenchManifest,
  verifyWorkbenchApp,
  writeWorkbenchManifest,
} from '@motus-ai/seed-sdk/workbench/tools';
import type { WorkbenchThemeBinding } from '@motus-ai/seed-sdk/workbench/contracts';
import { syncThemeInMetaJson } from './workbench-theme-sync.mjs';
import { DatasetCachePolicyEnforcer } from './cache-policy.mjs';
import {
  commitWorkbenchApp,
  diffWorkbenchApp,
  listWorkbenchCommits,
  migrateLegacyAppGitIfNeeded,
  revertWorkbenchAppCode,
} from './git-engine.mjs';
import { WorkbenchSqliteManager } from './sqlite-engine.mjs';
import {
  collectCloudDirtyAppIds,
  resolveWorkbenchCloudLocalStatus,
  unbindWorkbenchCloudBinding,
} from './cloud-sync-status.mjs';
import { computeWorkbenchTreeHash, readTextFiles } from './text-files.mjs';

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

  it('computes deterministic tree hashes independent of key order and path prefix slashes', () => {
    const h1 = computeWorkbenchTreeHash({
      'src/App.tsx': 'export default function App() {}',
      'meta.json': '{"id":"demo"}',
    });
    const h2 = computeWorkbenchTreeHash({
      '/meta.json': '{"id":"demo"}',
      'src\\App.tsx': 'export default function App() {}',
    });
    const h3 = computeWorkbenchTreeHash({
      'src/App.tsx': 'export default function App() { return null; }',
      'meta.json': '{"id":"demo"}',
    });
    expect(h1).toHaveLength(64);
    expect(h1).toBe(h2);
    expect(h3).not.toBe(h1);
  });

  it('tracks cloud local sync status, backfills legacy publishedTreeHash once, and collects dirty owner apps', async () => {
    const root = await makeTempDir('seed-wb-cloud-sync-');
    await bootstrapWorkbench({ rootDir: root });

    const legacyAppId = 'legacy-cloud';
    const cleanAppId = 'clean-cloud';
    const sharedAppId = 'shared-cloud';
    for (const appId of [legacyAppId, cleanAppId, sharedAppId]) {
      const appDir = join(root, 'apps', appId);
      await mkdir(appDir, { recursive: true });
      await writeFile(join(appDir, 'App.tsx'), `export default function App() { return "${appId}"; }\n`, 'utf8');
      await writeFile(join(appDir, 'meta.json'), JSON.stringify({ id: appId, name: appId }), 'utf8');
    }

    const legacyHash = computeWorkbenchTreeHash(await readTextFiles(join(root, 'apps', legacyAppId)));
    const cleanHash = computeWorkbenchTreeHash(await readTextFiles(join(root, 'apps', cleanAppId)));

    await writeWorkbenchManifest(root, {
      schemaVersion: 1,
      workbenchApiVersion: 1,
      activeAppId: legacyAppId,
      apps: [
        {
          id: legacyAppId,
          name: 'Legacy Cloud',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-08T00:00:00Z',
          cloud: {
            workbenchId: 'wb-legacy',
            dataSpaceId: 'ds-legacy',
            role: 'owner',
            permission: 'owner',
            dataAccess: 'read_write',
            headSeq: 2,
            isFork: false,
          },
        },
        {
          id: cleanAppId,
          name: 'Clean Cloud',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 1,
          updatedAt: '2026-12-08T00:00:00Z',
          cloud: {
            workbenchId: 'wb-clean',
            dataSpaceId: 'ds-clean',
            role: 'owner',
            permission: 'owner',
            dataAccess: 'read_write',
            headSeq: 4,
            isFork: false,
            publishedTreeHash: cleanHash,
          },
        },
        {
          id: sharedAppId,
          name: 'Shared Cloud',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 2,
          updatedAt: '2026-12-08T00:00:00Z',
          cloud: {
            workbenchId: 'wb-shared',
            dataSpaceId: 'ds-shared',
            role: 'shared',
            permission: 'view_only',
            dataAccess: 'read',
            headSeq: 1,
            isFork: false,
            publishedTreeHash: 'outdated-hash-ignored-for-shared',
          },
        },
      ],
    });

    // Unpublished app
    expect(await resolveWorkbenchCloudLocalStatus({ rootDir: root, appId: 'missing-app' })).toEqual({
      published: false,
      hasLocalChanges: false,
    });

    // Clean owner app matches publishedTreeHash without calling remote fetch
    let remoteCalls = 0;
    const cleanStatus = await resolveWorkbenchCloudLocalStatus({
      rootDir: root,
      appId: cleanAppId,
      fetchRemoteWorkbench: async () => {
        remoteCalls += 1;
        return null;
      },
    });
    expect(cleanStatus).toMatchObject({ published: true, hasLocalChanges: false, headSeq: 4 });
    expect(remoteCalls).toBe(0);

    // Legacy app without publishedTreeHash: backfills once from remote head_commit.tree_hash
    const legacyFirst = await resolveWorkbenchCloudLocalStatus({
      rootDir: root,
      appId: legacyAppId,
      fetchRemoteWorkbench: async () => {
        remoteCalls += 1;
        return {
          workbench: { head_seq: 3 },
          head_commit: { tree_hash: legacyHash },
        };
      },
    });
    expect(legacyFirst).toMatchObject({
      published: true,
      hasLocalChanges: false,
      publishedTreeHash: legacyHash,
      headSeq: 3,
    });
    expect(remoteCalls).toBe(1);

    // Persisted in manifest; second check does not hit remote again
    const persistedManifest = await readWorkbenchManifest(root);
    expect(persistedManifest.apps[0]?.cloud?.publishedTreeHash).toBe(legacyHash);
    expect(persistedManifest.apps[0]?.cloud?.headSeq).toBe(3);

    const legacySecond = await resolveWorkbenchCloudLocalStatus({
      rootDir: root,
      appId: legacyAppId,
      fetchRemoteWorkbench: async () => {
        remoteCalls += 1;
        return null;
      },
    });
    expect(legacySecond.hasLocalChanges).toBe(false);
    expect(remoteCalls).toBe(1);

    // Modifying local file marks owner app dirty in both resolve & collectCloudDirtyAppIds (ignores shared role)
    await writeFile(join(root, 'apps', cleanAppId, 'App.tsx'), 'export default function App() { return "edited"; }\n', 'utf8');
    const dirtyStatus = await resolveWorkbenchCloudLocalStatus({ rootDir: root, appId: cleanAppId });
    expect(dirtyStatus.hasLocalChanges).toBe(true);
    expect(await collectCloudDirtyAppIds(root, persistedManifest)).toEqual([cleanAppId]);
  });

  it('unbinds stale cloud bindings cleanly while preserving local files and other apps', async () => {
    const root = await makeTempDir('seed-wb-unbind-');
    await bootstrapWorkbench({ rootDir: root });
    await mkdir(join(root, 'apps', 'pomodoro'), { recursive: true });
    await writeFile(join(root, 'apps', 'pomodoro', 'App.tsx'), 'export default function App() { return "ok"; }\n', 'utf8');

    await writeWorkbenchManifest(root, {
      schemaVersion: 1,
      workbenchApiVersion: 1,
      activeAppId: 'pomodoro',
      apps: [
        {
          id: 'pomodoro',
          name: '番茄时钟',
          description: '',
          icon: 'clock',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-08T00:00:00Z',
          cloud: {
            workbenchId: 'wb-stale',
            dataSpaceId: 'ds-stale',
            role: 'owner',
            permission: 'owner',
            dataAccess: 'read_write',
            headSeq: 2,
            isFork: false,
          },
        },
        {
          id: 'other-app',
          name: 'Other',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 1,
          updatedAt: '2026-12-08T00:00:00Z',
          cloud: {
            workbenchId: 'wb-keep',
            dataSpaceId: 'ds-keep',
            role: 'owner',
            permission: 'owner',
            dataAccess: 'read_write',
            headSeq: 1,
            isFork: false,
          },
        },
      ],
    });

    const first = await unbindWorkbenchCloudBinding(root, 'pomodoro');
    expect(first).toEqual({ ok: true, appId: 'pomodoro', hadBinding: true });

    const manifestAfter = await readWorkbenchManifest(root);
    expect(manifestAfter.apps.find((a) => a.id === 'pomodoro')?.cloud).toBeUndefined();
    expect(manifestAfter.apps.find((a) => a.id === 'other-app')?.cloud?.workbenchId).toBe('wb-keep');
    expect(existsSync(join(root, 'apps', 'pomodoro', 'App.tsx'))).toBe(true);

    const second = await unbindWorkbenchCloudBinding(root, 'pomodoro');
    expect(second).toEqual({ ok: true, appId: 'pomodoro', hadBinding: false });
  });

  it('rejects managed collection keys in meta.json datasets only when rejectManagedCollectionsInMetaDatasets is enabled', async () => {
    const root = await makeTempDir('seed-wb-verify-meta-');
    await bootstrapWorkbench({ rootDir: root });
    const appDir = join(root, '.staging', 'app-verify-meta');
    await mkdir(appDir, { recursive: true });
    await writeFile(
      join(appDir, 'meta.json'),
      JSON.stringify({
        id: 'app-verify-meta',
        name: 'Verify Meta',
        datasets: ['org.ai_model_configs'],
      }),
      'utf8',
    );
    await writeFile(join(appDir, 'App.tsx'), 'export default function App() { return <div>ok</div>; }\n', 'utf8');

    const rejected = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId: 'app-verify-meta',
      sourceDir: appDir,
      runTypecheck: false,
      rejectManagedCollectionsInMetaDatasets: true,
    });
    expect(rejected.result.ok).toBe(false);
    expect(rejected.result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: 'meta',
          severity: 'error',
          file: 'meta.json',
          message: expect.stringContaining('org.ai_model_configs'),
        }),
      ]),
    );

    const legacyAllowed = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId: 'app-verify-meta',
      sourceDir: appDir,
      runTypecheck: false,
    });
    expect(legacyAllowed.result.ok).toBe(true);
  });

  it('reuses prebuiltBundle without node_modules when static checks pass, while still blocking undeclared imports and surfacing dependencyError', async () => {
    const root = await makeTempDir('seed-wb-prebuilt-');
    await bootstrapWorkbench({ rootDir: root });
    const appDir = join(root, '.staging', 'app-prebuilt-deps');
    await mkdir(appDir, { recursive: true });
    await writeFile(
      join(appDir, 'meta.json'),
      JSON.stringify({
        id: 'app-prebuilt-deps',
        name: 'Prebuilt Deps',
        dependencies: { exceljs: '4.4.0' },
      }),
      'utf8',
    );
    await writeFile(
      join(appDir, 'App.tsx'),
      `import ExcelJS from 'exceljs';\nexport default function App() { return <div>{String(Boolean(ExcelJS))}</div>; }\n`,
      'utf8',
    );

    const prebuiltOk = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId: 'app-prebuilt-deps',
      sourceDir: appDir,
      runTypecheck: false,
      prebuiltBundle: {
        bundleJs: 'console.log("exceljs-prebuilt");',
        appCss: '.prebuilt{color:red}',
        bundleHash: 'deadbeef12345678',
      },
    });
    expect(prebuiltOk.result.ok).toBe(true);
    expect(prebuiltOk.artifacts).toMatchObject({
      bundleJs: 'console.log("exceljs-prebuilt");',
      appCss: '.prebuilt{color:red}',
      bundleHash: 'deadbeef12345678',
    });

    const depErrRes = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId: 'app-prebuilt-deps',
      sourceDir: appDir,
      runTypecheck: false,
      dependencyError: 'Failed to resolve workbench dependencies: network timeout',
    });
    expect(depErrRes.result.ok).toBe(false);
    expect(depErrRes.result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: 'bundle',
          severity: 'error',
          file: 'meta.json',
          message: 'Failed to resolve workbench dependencies: network timeout',
        }),
      ]),
    );

    await writeFile(
      join(appDir, 'App.tsx'),
      `import evil from 'undeclared-evil-pkg';\nexport default function App() { return <div>{String(evil)}</div>; }\n`,
      'utf8',
    );
    const unsafeBlocked = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId: 'app-prebuilt-deps',
      sourceDir: appDir,
      runTypecheck: false,
      prebuiltBundle: {
        bundleJs: 'console.log("should-not-bypass");',
        appCss: '',
      },
    });
    expect(unsafeBlocked.result.ok).toBe(false);
    expect(unsafeBlocked.result.issues[0]?.stage).toBe('security');
  });

  it('reuses prebuiltBundle across packWorkbenchApp -> inspectSeedAppArchive -> renamed verifyWorkbenchApp import flow offline', async () => {
    const root = await makeTempDir('seed-wb-seedapp-rename-');
    await bootstrapWorkbench({ rootDir: root });
    const sourceAppDir = join(root, 'apps', 'excel-source');
    await mkdir(sourceAppDir, { recursive: true });
    await writeFile(
      join(sourceAppDir, 'meta.json'),
      JSON.stringify({
        id: 'excel-source',
        name: 'Excel Source',
        dependencies: { exceljs: '4.4.0' },
      }),
      'utf8',
    );
    await writeFile(
      join(sourceAppDir, 'App.tsx'),
      `import ExcelJS from 'exceljs';\nexport default function App() { return <div>{String(Boolean(ExcelJS))}</div>; }\n`,
      'utf8',
    );

    const archivePath = join(root, 'excel-source.seedapp');
    const packed = await packWorkbenchApp({
      sourceDir: sourceAppDir,
      outputFile: archivePath,
      prebuiltBundle: {
        bundleJs: 'export default function App(){return "ok";}',
        appCss: '.renamed-ok{display:block}',
        bundleHash: 'feedface00112233',
      },
    });
    expect(packed.hasPrebuiltBundle).toBe(true);

    const extractDir = join(root, '.staging', '_import_test');
    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir,
      workbenchRoot: root,
      fetchImpl: async () => {
        throw new Error('offline-should-not-fetch');
      },
    });
    expect(inspected.ok).toBe(true);
    expect(inspected.prebuiltBundle).toBeDefined();

    // Simulate seedapp.import renaming targetAppId (org-scoped clone)
    const renamedAppId = 'excel-source-org2';
    const stagingDir = join(root, '.staging', renamedAppId);
    await cp(extractDir, stagingDir, { recursive: true });
    const rawMeta = JSON.parse(await readFile(join(stagingDir, 'meta.json'), 'utf8')) as Record<string, unknown>;
    rawMeta.id = renamedAppId;
    await writeFile(join(stagingDir, 'meta.json'), `${JSON.stringify(rawMeta, null, 2)}\n`, 'utf8');

    const verified = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId: renamedAppId,
      sourceDir: stagingDir,
      runTypecheck: false,
      prebuiltBundle: inspected.prebuiltBundle,
    });
    expect(verified.result.ok).toBe(true);
    expect(verified.artifacts?.meta.id).toBe(renamedAppId);
    expect(verified.artifacts?.bundleJs).toBe('export default function App(){return "ok";}');
    expect(verified.artifacts?.appCss).toBe('.renamed-ok{display:block}');
    expect(verified.artifacts?.bundleHash).toBe('feedface00112233');
  });

  it('persists theme in meta.json during scaffolding and overrideFiles pack without mutating disk or invalidating prebuiltBundle', async () => {
    const root = await makeTempDir('wb-theme-');
    await bootstrapWorkbench({ rootDir: root });
    const expectedTheme: WorkbenchThemeBinding = {
      kind: 'plugin',
      pluginId: 'com.motusai.theme.studio',
      themeId: 'tokyo-night',
    };

    const withTheme = generateWorkbenchAppFiles({
      id: 'themed-app',
      name: 'Themed App',
      template: 'blank',
      theme: expectedTheme,
    });
    expect(withTheme.meta.theme).toEqual(expectedTheme);
    expect(JSON.parse(withTheme.files['meta.json']!).theme).toEqual(expectedTheme);

    const followApp = generateWorkbenchAppFiles({
      id: 'default-app',
      name: 'Default App',
      template: 'blank',
      theme: { kind: 'follow-app' },
    });
    expect('theme' in (JSON.parse(followApp.files['meta.json']!) as Record<string, unknown>)).toBe(false);

    // Simulate packing a legacy on-disk app whose meta.json does not yet carry theme, via overrideFiles
    const legacyDir = join(root, 'apps', 'legacy-themed');
    await mkdir(legacyDir, { recursive: true });
    const originalMeta = `${JSON.stringify({ id: 'legacy-themed', name: 'Legacy App', workbenchApiVersion: 1 }, null, 2)}\n`;
    await writeFile(join(legacyDir, 'meta.json'), originalMeta, 'utf8');
    await writeFile(join(legacyDir, 'App.tsx'), 'export default function App() { return null; }\n', 'utf8');

    const syncedMeta = syncThemeInMetaJson(originalMeta, expectedTheme);
    expect(syncedMeta.changed).toBe(true);

    const archivePath = join(root, 'legacy-themed.seedapp');
    const packed = await packWorkbenchApp({
      sourceDir: legacyDir,
      outputFile: archivePath,
      overrideFiles: { 'meta.json': syncedMeta.content },
      prebuiltBundle: {
        bundleJs: 'export default function App(){return "themed";}',
        appCss: '.themed{color:red}',
        bundleHash: '11223344aabbccdd',
      },
    });
    expect(packed.meta.theme).toEqual(expectedTheme);
    expect(packed.hasPrebuiltBundle).toBe(true);
    expect(await readFile(join(legacyDir, 'meta.json'), 'utf8')).toBe(originalMeta);

    const extractDir = join(root, 'extract-themed');
    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir,
      workbenchRoot: root,
    });
    expect(inspected.ok).toBe(true);
    expect(inspected.meta?.theme).toEqual(expectedTheme);
    expect(inspected.prebuiltBundle?.bundleHash).toBe('11223344aabbccdd');
  });

  it('allows inspecting .seedapp archives containing more than 100 source files while keeping size guards', async () => {
    const root = await makeTempDir('wb-many-files-');
    await bootstrapWorkbench({ rootDir: root });
    const appDir = join(root, 'apps', 'many-files');
    const componentsDir = join(appDir, 'components');
    await mkdir(componentsDir, { recursive: true });
    await writeFile(
      join(appDir, 'meta.json'),
      `${JSON.stringify({ id: 'many-files', name: 'Many Files App', workbenchApiVersion: 1 }, null, 2)}\n`,
      'utf8',
    );
    await writeFile(join(appDir, 'App.tsx'), 'export default function App() { return null; }\n', 'utf8');
    for (let i = 0; i < 120; i += 1) {
      await writeFile(join(componentsDir, `Item${i}.tsx`), `export const Item${i} = () => null;\n`, 'utf8');
    }

    const archivePath = join(root, 'many-files.seedapp');
    const packed = await packWorkbenchApp({ sourceDir: appDir, outputFile: archivePath });
    expect(packed.files.length).toBe(122);

    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir: join(root, 'extract-many'),
      workbenchRoot: root,
    });
    expect(inspected.ok).toBe(true);
    expect(inspected.files.length).toBe(122);
    expect(inspected.issues.filter((i) => i.severity === 'error')).toEqual([]);
  });
});

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bootstrapWorkbench } from '@motus-ai/workbench-cli';
import { DatasetCachePolicyEnforcer } from './cache-policy.mjs';
import { commitWorkbenchApp, diffWorkbenchApp, listWorkbenchCommits, revertWorkbenchAppCode } from './git-engine.mjs';
import { WorkbenchSqliteManager } from './sqlite-engine.mjs';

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
});

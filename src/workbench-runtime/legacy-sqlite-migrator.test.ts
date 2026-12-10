import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspectLegacySqlite, migrateLegacySqliteToEdge } from './legacy-sqlite-migrator.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempAppDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'seed-legacy-sqlite-'));
  tempDirs.push(dir);
  return dir;
}

describe('legacy-sqlite-migrator', () => {
  it('returns hasLegacySqlite=false without creating data.sqlite when missing', async () => {
    const appDir = await makeTempAppDir();
    const res = await inspectLegacySqlite(appDir);
    expect(res.hasLegacySqlite).toBe(false);
    expect(res.tables).toEqual([]);
    expect(res.totalRows).toBe(0);
    expect(fs.existsSync(join(appDir, 'data.sqlite'))).toBe(false);
  });

  it('inspects legacy SQLite read-only, migrates schema and rows in 500-row batches, and renames backup', async () => {
    const appDir = await makeTempAppDir();
    await writeFile(
      join(appDir, 'schema.json'),
      JSON.stringify({
        tables: [
          {
            name: 'tasks',
            columns: [
              { name: 'id', type: 'text', primaryKey: true },
              { name: 'title', type: 'text' },
              { name: 'done', type: 'boolean' },
              { name: 'meta', type: 'json' },
            ],
          },
        ],
      }),
      'utf8',
    );

    const dbPath = join(appDir, 'data.sqlite');
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE "_kv" ("key" TEXT PRIMARY KEY, "value_json" TEXT NOT NULL);
      INSERT INTO "_kv" ("key", "value_json") VALUES ('ignored', '{"a":1}');
      CREATE TABLE "tasks" ("id" TEXT PRIMARY KEY, "title" TEXT, "done" INTEGER, "meta" TEXT, "updated_at" TEXT);
    `);
    const insert = db.prepare(`INSERT INTO "tasks" ("id", "title", "done", "meta", "updated_at") VALUES (?, ?, ?, ?, ?)`);
    const insertMany = db.transaction(() => {
      for (let i = 0; i < 620; i += 1) {
        insert.run(`task-${i}`, `Task ${i}`, i % 2, JSON.stringify({ idx: i }), '2026-12-01T00:00:00Z');
      }
    });
    insertMany();
    db.close();

    const inspected = await inspectLegacySqlite(appDir);
    expect(inspected.hasLegacySqlite).toBe(true);
    expect(inspected.totalRows).toBe(620);
    expect(inspected.tables).toHaveLength(1);
    expect(inspected.tables[0]!.name).toBe('tasks');
    expect(inspected.tables[0]!.fields.map((f) => `${f.name}:${f.type}`)).toEqual([
      'title:text',
      'done:boolean',
      'meta:json',
    ]);

    const syncedSpecs: unknown[] = [];
    const chunks: Array<{ collection: string; count: number; sample: Record<string, unknown> }> = [];
    const syncCollection = vi.fn(async (spec) => {
      syncedSpecs.push(spec);
      return { collection: { key: `wb_demo.${spec.name}` } };
    });
    const upsertItems = vi.fn(async (collection: string, items: Array<Record<string, unknown>>) => {
      chunks.push({ collection, count: items.length, sample: items[0]! });
      return { inserted: items.length };
    });

    const migrated = await migrateLegacySqliteToEdge({ appDir, syncCollection, upsertItems });
    expect(migrated).toMatchObject({
      migrated: true,
      tablesMigrated: 1,
      rowsMigrated: 620,
      collections: ['wb_demo.tasks'],
    });
    expect(chunks.map((c) => c.count)).toEqual([500, 120]);
    expect(chunks[0]!.sample).toEqual({
      id: 'task-0',
      title: 'Task 0',
      done: false,
      meta: { idx: 0 },
    });
    expect(fs.existsSync(dbPath)).toBe(false);
    expect(fs.existsSync(`${dbPath}.migrated.bak`)).toBe(true);

    // Idempotent second inspection
    const after = await inspectLegacySqlite(appDir);
    expect(after.hasLegacySqlite).toBe(false);
  });

  it('splits large JSON rows by byte budget and sends oversized single rows alone', async () => {
    const appDir = await makeTempAppDir();
    const dbPath = join(appDir, 'data.sqlite');
    const db = new Database(dbPath);
    db.exec(`CREATE TABLE "big_rows" ("id" TEXT PRIMARY KEY, "payload" TEXT);`);
    const insert = db.prepare(`INSERT INTO "big_rows" ("id", "payload") VALUES (?, ?)`);
    insert.run('r1', 'a'.repeat(400));
    insert.run('r2', 'b'.repeat(400));
    insert.run('r3', 'c'.repeat(1200)); // exceeds maxBatchBytes=900 on its own
    insert.run('r4', 'd'.repeat(200));
    db.close();

    const batches: string[][] = [];
    const migrated = await migrateLegacySqliteToEdge({
      appDir,
      maxBatchBytes: 900,
      syncCollection: async (spec) => ({ collection: { key: `wb_demo.${spec.name}` } }),
      upsertItems: async (_collection, items) => {
        batches.push(items.map((it) => String(it.id)));
        return { inserted: items.length };
      },
    });

    expect(migrated.rowsMigrated).toBe(4);
    expect(batches).toEqual([['r1', 'r2'], ['r3'], ['r4']]);
  });

  it('extracts column type hints from schema.ts and maps SQLite text columns to unbounded text', async () => {
    const appDir = await makeTempAppDir();
    await writeFile(
      join(appDir, 'schema.ts'),
      `export const schema = {
        tables: [
          {
            name: 'role_scoring_configs',
            columns: [
              { name: 'id', type: 'text', primaryKey: true },
              { name: 'job_description', type: 'text' },
              { name: 'rubric_json', type: 'json' },
              { name: 'enabled', type: 'boolean', defaultValue: true },
              { name: 'weight', type: 'integer' },
            ],
            indexes: [['job_description']],
          },
        ],
      } as const;\n`,
      'utf8',
    );

    const dbPath = join(appDir, 'data.sqlite');
    const db = new Database(dbPath);
    db.exec(`
      CREATE TABLE "role_scoring_configs" (
        "id" TEXT PRIMARY KEY,
        "job_description" TEXT,
        "rubric_json" TEXT,
        "enabled" INTEGER,
        "weight" INTEGER
      );
    `);
    db.prepare(
      `INSERT INTO "role_scoring_configs" ("id", "job_description", "rubric_json", "enabled", "weight") VALUES (?, ?, ?, ?, ?)`,
    ).run('cfg-1', '长岗位描述：'.repeat(300), JSON.stringify({ maxScore: 100 }), 1, 10);
    db.close();

    const inspected = await inspectLegacySqlite(appDir);
    expect(inspected.tables[0]!.fields.map((f) => `${f.name}:${f.type}`)).toEqual([
      'job_description:text',
      'rubric_json:json',
      'enabled:boolean',
      'weight:integer',
    ]);

    const syncedFields: unknown[] = [];
    const sentItems: Array<Record<string, unknown>> = [];
    const migrated = await migrateLegacySqliteToEdge({
      appDir,
      syncCollection: async (spec) => {
        syncedFields.push(...spec.fields);
        return { collection: { key: `wb_demo.${spec.name}` } };
      },
      upsertItems: async (_collection, items) => {
        sentItems.push(...items);
        return { inserted: items.length };
      },
    });

    expect(migrated.rowsMigrated).toBe(1);
    expect(sentItems[0]).toEqual({
      id: 'cfg-1',
      job_description: '长岗位描述：'.repeat(300),
      rubric_json: { maxScore: 100 },
      enabled: true,
      weight: 10,
    });
  });
});

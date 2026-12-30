import { existsSync } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import type {
  SqliteColumnSpec,
  SqliteColumnType,
  WorkbenchSchemaChange,
  WorkbenchSchemaDefinition,
} from '@motus-ai/seed-sdk/workbench/contracts';

const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
const RESERVED_TABLES = new Set(['_kv', 'sqlite_sequence']);

function assertIdentifier(name: string, label: string): string {
  if (!IDENTIFIER_RE.test(name)) {
    throw Object.assign(new Error(`Invalid SQLite ${label}: ${name}`), { code: 'invalid_sql_identifier' });
  }
  return name;
}

function sqlType(type: SqliteColumnType): string {
  switch (type) {
    case 'integer':
    case 'boolean':
      return 'INTEGER';
    case 'real':
      return 'REAL';
    case 'text':
    case 'json':
    default:
      return 'TEXT';
  }
}

function formatDefault(value: SqliteColumnSpec['defaultValue']): string {
  if (value === undefined) return '';
  if (value === null) return ' DEFAULT NULL';
  if (typeof value === 'boolean') return ` DEFAULT ${value ? 1 : 0}`;
  if (typeof value === 'number' && Number.isFinite(value)) return ` DEFAULT ${value}`;
  return ` DEFAULT '${String(value).replace(/'/g, "''")}'`;
}

function columnSql(col: SqliteColumnSpec): string {
  const name = assertIdentifier(col.name, 'column');
  const parts = [`"${name}"`, sqlType(col.type)];
  if (col.primaryKey) parts.push('PRIMARY KEY');
  if (!col.nullable && !col.primaryKey && col.defaultValue === undefined) {
    // Allow nullable by default for safe incremental adds unless primaryKey
  }
  const def = formatDefault(col.defaultValue);
  if (def) parts.push(def.trim());
  return parts.join(' ');
}

function encodeValue(value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value !== null && typeof value === 'object') return JSON.stringify(value);
  return value;
}

function maskSampleRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (/(?:secret|token|password|api_?key)/i.test(key)) {
      out[key] = '[redacted]';
    } else if (typeof value === 'string' && value.length > 160) {
      out[key] = `${value.slice(0, 160)}…`;
    } else {
      out[key] = value;
    }
  }
  return out;
}

export class WorkbenchSqliteManager {
  private readonly connections = new Map<string, Database.Database>();

  constructor(private readonly rootDir: string) {}

  dbPath(appId: string): string {
    return join(this.rootDir, 'apps', appId, 'data.sqlite');
  }

  private open(appId: string): Database.Database {
    const existing = this.connections.get(appId);
    if (existing) return existing;
    const file = this.dbPath(appId);
    const db = new Database(file);
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    db.exec(`
      CREATE TABLE IF NOT EXISTS "_kv" (
        "key" TEXT PRIMARY KEY,
        "value_json" TEXT NOT NULL,
        "updated_at" TEXT NOT NULL
      );
    `);
    this.connections.set(appId, db);
    return db;
  }

  async ensureOpen(appId: string): Promise<Database.Database> {
    await mkdir(dirname(this.dbPath(appId)), { recursive: true });
    return this.open(appId);
  }

  close(appId: string): void {
    const db = this.connections.get(appId);
    if (!db) return;
    this.connections.delete(appId);
    db.close();
  }

  closeAll(): void {
    for (const [appId, db] of this.connections.entries()) {
      this.connections.delete(appId);
      try {
        db.close();
      } catch {
        // Ignore close errors during shutdown.
      }
    }
  }

  async diffSchema(appId: string, nextSchema: WorkbenchSchemaDefinition): Promise<WorkbenchSchemaChange[]> {
    const db = await this.ensureOpen(appId);
    const changes: WorkbenchSchemaChange[] = [];
    const existingTables = new Set(
      (db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as Array<{ name: string }>)
        .map((row) => row.name)
        .filter((name) => !RESERVED_TABLES.has(name) && !name.startsWith('sqlite_')),
    );
    const nextTableNames = new Set(nextSchema.tables.map((t) => t.name));

    for (const table of nextSchema.tables) {
      assertIdentifier(table.name, 'table');
      if (!existingTables.has(table.name)) {
        changes.push({ kind: 'create_table', table: table.name, destructive: false });
        continue;
      }
      const existingCols = new Map(
        (db.prepare(`PRAGMA table_info("${table.name}")`).all() as Array<{ name: string; type: string }>).map(
          (col) => [col.name, col.type.toUpperCase()],
        ),
      );
      const nextColNames = new Set(table.columns.map((c) => c.name));
      for (const col of table.columns) {
        assertIdentifier(col.name, 'column');
        const currentType = existingCols.get(col.name);
        if (!currentType) {
          changes.push({ kind: 'add_column', table: table.name, column: col.name, destructive: false });
        } else if (currentType !== sqlType(col.type)) {
          changes.push({
            kind: 'alter_column',
            table: table.name,
            column: col.name,
            from: currentType,
            to: sqlType(col.type),
            destructive: true,
          });
        }
      }
      for (const oldCol of existingCols.keys()) {
        if (!nextColNames.has(oldCol)) {
          changes.push({ kind: 'drop_column', table: table.name, column: oldCol, destructive: true });
        }
      }
    }

    for (const oldTable of existingTables) {
      if (!nextTableNames.has(oldTable)) {
        changes.push({ kind: 'drop_table', table: oldTable, destructive: true });
      }
    }

    return changes;
  }

  async backup(appId: string, commitSha: string): Promise<string> {
    const db = await this.ensureOpen(appId);
    const dest = join(this.rootDir, '.data-backups', appId, `${commitSha}.sqlite`);
    await mkdir(dirname(dest), { recursive: true });
    await db.backup(dest);
    return dest;
  }

  async restore(appId: string, backupFile: string): Promise<void> {
    this.close(appId);
    const dest = this.dbPath(appId);
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(backupFile, dest);
    this.open(appId);
  }

  async applySchema(
    appId: string,
    nextSchema: WorkbenchSchemaDefinition,
    options: { allowDestructive?: boolean } = {},
  ): Promise<WorkbenchSchemaChange[]> {
    const changes = await this.diffSchema(appId, nextSchema);
    const hasDestructive = changes.some((change) => change.destructive);
    if (hasDestructive && !options.allowDestructive) {
      throw Object.assign(
        new Error('Schema contains destructive changes (drop table/column or alter type) and requires explicit user confirmation.'),
        { code: 'destructive_schema_change', changes },
      );
    }

    const db = await this.ensureOpen(appId);
    const tx = db.transaction(() => {
      for (const table of nextSchema.tables) {
        const tableName = assertIdentifier(table.name, 'table');
        const exists = db
          .prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`)
          .get(tableName);
        if (!exists) {
          const colsSql = table.columns.map(columnSql).join(', ');
          db.exec(`CREATE TABLE "${tableName}" (${colsSql});`);
        } else {
          const existingCols = new Set(
            (db.prepare(`PRAGMA table_info("${tableName}")`).all() as Array<{ name: string }>).map((c) => c.name),
          );
          const needsRebuild = changes.some(
            (c) => (c.kind === 'drop_column' || c.kind === 'alter_column') && c.table === tableName,
          );
          if (needsRebuild) {
            const tempName = `_rebuild_${tableName}_${Date.now()}`;
            const colsSql = table.columns.map(columnSql).join(', ');
            db.exec(`CREATE TABLE "${tempName}" (${colsSql});`);
            const shared = table.columns.map((c) => c.name).filter((name) => existingCols.has(name));
            if (shared.length) {
              const quoted = shared.map((name) => `"${name}"`).join(', ');
              db.exec(`INSERT INTO "${tempName}" (${quoted}) SELECT ${quoted} FROM "${tableName}";`);
            }
            db.exec(`DROP TABLE "${tableName}"; ALTER TABLE "${tempName}" RENAME TO "${tableName}";`);
          } else {
            for (const col of table.columns) {
              if (!existingCols.has(col.name)) {
                db.exec(`ALTER TABLE "${tableName}" ADD COLUMN ${columnSql(col)};`);
              }
            }
          }
        }
        for (const [idx, indexCols] of (table.indexes ?? []).entries()) {
          const cols = indexCols.map((c) => `"${assertIdentifier(c, 'index column')}"`).join(', ');
          db.exec(`CREATE INDEX IF NOT EXISTS "idx_${tableName}_${idx}" ON "${tableName}" (${cols});`);
        }
      }
      if (options.allowDestructive) {
        for (const change of changes) {
          if (change.kind === 'drop_table') {
            db.exec(`DROP TABLE IF EXISTS "${assertIdentifier(change.table, 'table')}";`);
          }
        }
      }
    });
    tx();
    return changes;
  }

  async queryTable(
    appId: string,
    table: string,
    options: { where?: Record<string, unknown>; orderBy?: string; desc?: boolean; limit?: number } = {},
  ): Promise<{ rows: Array<Record<string, unknown>> }> {
    const tableName = assertIdentifier(table, 'table');
    if (RESERVED_TABLES.has(tableName)) throw new Error('Access to reserved internal table is forbidden.');
    const db = await this.ensureOpen(appId);
    const exists = db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(tableName);
    if (!exists) return { rows: [] };

    const clauses: string[] = [];
    const params: unknown[] = [];
    for (const [col, val] of Object.entries(options.where ?? {})) {
      const colName = assertIdentifier(col, 'column');
      if (val === null) clauses.push(`"${colName}" IS NULL`);
      else {
        clauses.push(`"${colName}" = ?`);
        params.push(encodeValue(val));
      }
    }
    const whereSql = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
    const orderSql = options.orderBy
      ? ` ORDER BY "${assertIdentifier(options.orderBy, 'orderBy column')}" ${options.desc ? 'DESC' : 'ASC'}`
      : '';
    const limit = Math.min(1_000, Math.max(1, options.limit ?? 200));
    const rows = db.prepare(`SELECT * FROM "${tableName}"${whereSql}${orderSql} LIMIT ?`).all(...params, limit) as Array<
      Record<string, unknown>
    >;
    return { rows };
  }

  async insertRow(appId: string, table: string, row: Record<string, unknown>): Promise<{ row: Record<string, unknown> }> {
    const tableName = assertIdentifier(table, 'table');
    if (RESERVED_TABLES.has(tableName)) throw new Error('Access to reserved internal table is forbidden.');
    const entries = Object.entries(row);
    if (!entries.length) throw new Error('Cannot insert an empty row.');
    const db = await this.ensureOpen(appId);
    const cols = entries.map(([col]) => `"${assertIdentifier(col, 'column')}"`).join(', ');
    const placeholders = entries.map(() => '?').join(', ');
    const values = entries.map(([, val]) => encodeValue(val));
    db.prepare(`INSERT INTO "${tableName}" (${cols}) VALUES (${placeholders})`).run(...values);
    return { row };
  }

  async updateRow(
    appId: string,
    table: string,
    id: string | number,
    patch: Record<string, unknown>,
  ): Promise<{ row: Record<string, unknown> | null }> {
    const tableName = assertIdentifier(table, 'table');
    if (RESERVED_TABLES.has(tableName)) throw new Error('Access to reserved internal table is forbidden.');
    const entries = Object.entries(patch).filter(([key]) => key !== 'id');
    if (!entries.length) return { row: null };
    const db = await this.ensureOpen(appId);
    const sets = entries.map(([col]) => `"${assertIdentifier(col, 'column')}" = ?`).join(', ');
    const values = entries.map(([, val]) => encodeValue(val));
    db.prepare(`UPDATE "${tableName}" SET ${sets} WHERE "id" = ?`).run(...values, id);
    const updated = db.prepare(`SELECT * FROM "${tableName}" WHERE "id" = ?`).get(id) as Record<string, unknown> | undefined;
    return { row: updated ?? null };
  }

  async deleteRow(appId: string, table: string, id: string | number): Promise<{ deleted: boolean }> {
    const tableName = assertIdentifier(table, 'table');
    if (RESERVED_TABLES.has(tableName)) throw new Error('Access to reserved internal table is forbidden.');
    const db = await this.ensureOpen(appId);
    const info = db.prepare(`DELETE FROM "${tableName}" WHERE "id" = ?`).run(id);
    return { deleted: info.changes > 0 };
  }

  async deleteRowsByIds(appId: string, table: string, ids: ReadonlyArray<string | number>): Promise<number> {
    if (ids.length === 0 || !existsSync(this.dbPath(appId))) return 0;
    const tableName = assertIdentifier(table, 'table');
    if (RESERVED_TABLES.has(tableName)) throw new Error('Access to reserved internal table is forbidden.');
    const db = await this.ensureOpen(appId);
    const exists = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`)
      .get(tableName);
    if (!exists) return 0;
    const placeholders = ids.map(() => '?').join(', ');
    const info = db.prepare(`DELETE FROM "${tableName}" WHERE "id" IN (${placeholders})`).run(...ids);
    return Number(info.changes ?? 0);
  }

  async listUserTablesWithCounts(appId: string): Promise<Array<{ name: string; rowCount: number }>> {
    if (!existsSync(this.dbPath(appId))) return [];
    const db = await this.ensureOpen(appId);
    const tables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
      .all() as Array<{ name: string }>;
    const results: Array<{ name: string; rowCount: number }> = [];
    for (const t of tables) {
      if (RESERVED_TABLES.has(t.name)) continue;
      try {
        const row = db.prepare(`SELECT COUNT(*) AS cnt FROM "${t.name}"`).get() as { cnt?: number } | undefined;
        results.push({ name: t.name, rowCount: Number(row?.cnt ?? 0) });
      } catch {
        // Skip unreadable table
      }
    }
    return results;
  }

  async kvGet(appId: string, key: string): Promise<{ found: boolean; value: unknown }> {
    const db = await this.ensureOpen(appId);
    const row = db.prepare(`SELECT value_json FROM "_kv" WHERE key = ?`).get(key) as { value_json: string } | undefined;
    if (!row) return { found: false, value: null };
    return { found: true, value: JSON.parse(row.value_json) };
  }

  async kvSet(appId: string, key: string, value: unknown): Promise<{ saved: true }> {
    const db = await this.ensureOpen(appId);
    db.prepare(
      `INSERT INTO "_kv" (key, value_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
    ).run(key, JSON.stringify(value), new Date().toISOString());
    return { saved: true };
  }

  async inspectDdlAndSamples(
    appId: string,
  ): Promise<{ ddl: string[]; samples: Record<string, Array<Record<string, unknown>>> }> {
    const db = await this.ensureOpen(appId);
    const tables = db
      .prepare(`SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
      .all() as Array<{ name: string; sql: string }>;
    const ddl: string[] = [];
    const samples: Record<string, Array<Record<string, unknown>>> = {};
    for (const table of tables) {
      if (table.name === '_kv') continue;
      if (table.sql) ddl.push(table.sql);
      const rows = db.prepare(`SELECT * FROM "${table.name}" LIMIT 3`).all() as Array<Record<string, unknown>>;
      samples[table.name] = rows.map(maskSampleRow);
    }
    return { ddl, samples };
  }
}

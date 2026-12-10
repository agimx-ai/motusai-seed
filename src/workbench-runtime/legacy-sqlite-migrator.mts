import fs from 'node:fs';
import { readFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import type { ManagedFieldSpec, ManagedFieldType, SyncCollectionInput } from '@motus-ai/seed-sdk/edge';

const MAX_MIGRATION_BATCH_ROWS = 500;
const MAX_MIGRATION_BATCH_BYTES = 4 * 1024 * 1024;

const RESERVED_TABLES = new Set(['_kv', '_wb_kv', 'sqlite_sequence']);
const RESERVED_SYSTEM_COLUMNS = new Set([
  'id',
  '_version',
  'created_at',
  'updated_at',
  'deleted_at',
  'created_by',
  'updated_by',
]);

export type LegacySqliteTableInfo = {
  name: string;
  rowCount: number;
  fields: ManagedFieldSpec[];
  hasIdColumn: boolean;
};

export type LegacySqliteInspection = {
  hasLegacySqlite: boolean;
  dbPath: string;
  tables: LegacySqliteTableInfo[];
  totalRows: number;
};

export type LegacySqliteMigrationResult = {
  migrated: boolean;
  tablesMigrated: number;
  rowsMigrated: number;
  backupPath?: string;
  collections: string[];
};

function mapSqliteType(rawType: string, schemaType?: string): ManagedFieldType {
  if (schemaType) {
    const s = schemaType.toLowerCase();
    if (s === 'integer') return 'integer';
    if (s === 'real') return 'number';
    if (s === 'boolean') return 'boolean';
    if (s === 'json') return 'json';
    if (s === 'text' || s === 'string') return 'text';
  }
  const upper = rawType.toUpperCase();
  if (upper.includes('INT')) return 'integer';
  if (upper.includes('REAL') || upper.includes('FLOAT') || upper.includes('DOUBLE') || upper.includes('NUMERIC')) {
    return 'number';
  }
  if (upper.includes('BOOL')) return 'boolean';
  return 'text';
}

function normalizeCollectionName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+/, '')
    .slice(0, 48);
  if (!cleaned || !/^[a-z]/.test(cleaned)) {
    return `t_${cleaned || 'data'}`.slice(0, 48);
  }
  return cleaned;
}

function normalizeFieldName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+/, '')
    .slice(0, 64);
  if (!cleaned || !/^[a-z]/.test(cleaned)) {
    return `f_${cleaned || 'col'}`.slice(0, 64);
  }
  return cleaned;
}

function extractBalancedBracketBlock(source: string, openIndex: number): string {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIndex; i < source.length; i += 1) {
    const ch = source[i]!;
    if (quote) {
      if (ch === '\\') {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '\'' || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex + 1, i);
    }
  }
  return '';
}

function parseSchemaTsHints(source: string): Map<string, Map<string, string>> {
  const hints = new Map<string, Map<string, string>>();
  const tableHeaderRe = /name\s*:\s*['"]([a-zA-Z0-9_]+)['"][\s\S]{0,200}?columns\s*:\s*\[/g;
  let match: RegExpExecArray | null;
  while ((match = tableHeaderRe.exec(source)) !== null) {
    const tableName = match[1];
    const openBracketIndex = match.index + match[0].length - 1;
    const block = extractBalancedBracketBlock(source, openBracketIndex);
    if (!tableName || !block) continue;
    const colMap = new Map<string, string>();
    const colEntryRe = /\{([^}]+)\}/g;
    let colMatch: RegExpExecArray | null;
    while ((colMatch = colEntryRe.exec(block)) !== null) {
      const body = colMatch[1] ?? '';
      const nameMatch = /\bname\s*:\s*['"]([a-zA-Z0-9_]+)['"]/.exec(body);
      const typeMatch = /\btype\s*:\s*['"]([a-zA-Z0-9_]+)['"]/.exec(body);
      if (nameMatch?.[1] && typeMatch?.[1]) {
        colMap.set(nameMatch[1], typeMatch[1]);
      }
    }
    if (colMap.size > 0) hints.set(tableName, colMap);
  }
  return hints;
}

async function readLegacySchemaHints(appDir: string): Promise<Map<string, Map<string, string>>> {
  const hints = new Map<string, Map<string, string>>();
  const schemaPath = join(appDir, 'schema.json');
  if (fs.existsSync(schemaPath)) {
    try {
      const parsed = JSON.parse(await readFile(schemaPath, 'utf8')) as {
        tables?: Array<{ name?: string; columns?: Array<{ name?: string; type?: string }> }>;
      };
      for (const table of parsed.tables ?? []) {
        if (!table?.name) continue;
        const colMap = new Map<string, string>();
        for (const col of table.columns ?? []) {
          if (col?.name && col?.type) colMap.set(col.name, col.type);
        }
        hints.set(table.name, colMap);
      }
    } catch {
      // Ignore malformed optional schema.json
    }
    return hints;
  }

  const schemaTsPath = join(appDir, 'schema.ts');
  if (fs.existsSync(schemaTsPath)) {
    try {
      return parseSchemaTsHints(await readFile(schemaTsPath, 'utf8'));
    } catch {
      // Ignore unreadable optional schema.ts
    }
  }
  return hints;
}

/**
 * Inspects a legacy per-workbench `data.sqlite` strictly read-only without ever creating
 * or mutating SQLite files on disk.
 */
export async function inspectLegacySqlite(appDir: string): Promise<LegacySqliteInspection> {
  const dbPath = join(appDir, 'data.sqlite');
  if (!fs.existsSync(dbPath)) {
    return { hasLegacySqlite: false, dbPath, tables: [], totalRows: 0 };
  }

  const schemaHints = await readLegacySchemaHints(appDir);
  const db = new Database(dbPath, { readonly: true, fileMustExist: true });
  try {
    const rawTables = (
      db.prepare(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`).all() as Array<{ name: string }>
    )
      .map((r) => r.name)
      .filter((name) => !RESERVED_TABLES.has(name) && !name.startsWith('sqlite_'));

    const tables: LegacySqliteTableInfo[] = [];
    let totalRows = 0;

    for (const tableName of rawTables) {
      const safeIdent = `"${tableName.replace(/"/g, '""')}"`;
      const countRow = db.prepare(`SELECT COUNT(*) AS cnt FROM ${safeIdent}`).get() as { cnt: number };
      const rowCount = Number(countRow?.cnt ?? 0);
      totalRows += rowCount;

      const cols = db.prepare(`PRAGMA table_info(${safeIdent})`).all() as Array<{
        name: string;
        type: string;
        notnull: number;
      }>;
      const hintCols = schemaHints.get(tableName);
      let hasIdColumn = false;
      const fields: ManagedFieldSpec[] = [];

      for (const col of cols) {
        if (col.name === 'id') {
          hasIdColumn = true;
          continue;
        }
        if (RESERVED_SYSTEM_COLUMNS.has(col.name.toLowerCase())) continue;
        const fieldName = normalizeFieldName(col.name);
        if (RESERVED_SYSTEM_COLUMNS.has(fieldName)) continue;
        const fieldType = mapSqliteType(col.type || 'TEXT', hintCols?.get(col.name));
        fields.push({
          name: fieldName,
          label: col.name,
          type: fieldType,
          nullable: true,
        });
      }

      if (fields.length === 0) {
        fields.push({ name: 'payload', label: 'Data', type: 'json', nullable: true });
      }

      tables.push({
        name: tableName,
        rowCount,
        fields,
        hasIdColumn,
      });
    }

    return {
      hasLegacySqlite: true,
      dbPath,
      tables,
      totalRows,
    };
  } finally {
    db.close();
  }
}

/**
 * One-shot migrator from legacy local `data.sqlite` into Edge Managed Collections (`app_data.*`).
 * Streams rows in byte- and count-bounded batches (up to 500 rows / 4 MiB default) and renames `data.sqlite` (and WAL/SHM sidecars) to `*.migrated.bak`.
 */
export async function migrateLegacySqliteToEdge(options: {
  appDir: string;
  syncCollection: (spec: SyncCollectionInput) => Promise<{ collection?: { key?: string } } | Record<string, unknown>>;
  upsertItems: (collection: string, items: Array<Record<string, unknown>>) => Promise<unknown>;
  maxBatchBytes?: number;
}): Promise<LegacySqliteMigrationResult> {
  const inspection = await inspectLegacySqlite(options.appDir);
  if (!inspection.hasLegacySqlite) {
    return { migrated: false, tablesMigrated: 0, rowsMigrated: 0, collections: [] };
  }

  const migratedCollections: string[] = [];
  let rowsMigrated = 0;

  const db = new Database(inspection.dbPath, { readonly: true, fileMustExist: true });
  try {
    for (const table of inspection.tables) {
      const collectionName = normalizeCollectionName(table.name);
      const syncResult = (await options.syncCollection({
        name: collectionName,
        display_name: table.name,
        description: `Migrated from legacy SQLite table "${table.name}"`,
        fields: table.fields,
        enable_realtime: true,
        enable_soft_delete: true,
      })) as { collection?: { key?: string } };
      const targetRef = syncResult?.collection?.key || collectionName;
      migratedCollections.push(targetRef);

      const safeIdent = `"${table.name.replace(/"/g, '""')}"`;
      const rawRows = db.prepare(`SELECT * FROM ${safeIdent}`).all() as Array<Record<string, unknown>>;
      const colNames = new Set(table.fields.map((f) => f.name));
      const hintCols = await readLegacySchemaHints(options.appDir);
      const tableHints = hintCols.get(table.name);

      const mappedRows = rawRows.map((row) => {
        const out: Record<string, unknown> = {};
        for (const [rawKey, rawVal] of Object.entries(row)) {
          if (rawKey === 'id' && rawVal !== null && rawVal !== undefined && String(rawVal).trim()) {
            out.id = String(rawVal);
            continue;
          }
          if (RESERVED_SYSTEM_COLUMNS.has(rawKey.toLowerCase())) continue;
          const fieldName = normalizeFieldName(rawKey);
          if (!colNames.has(fieldName)) continue;
          const fieldSpec = table.fields.find((f) => f.name === fieldName);
          let val: unknown = rawVal;
          if (fieldSpec?.type === 'boolean' && (val === 0 || val === 1)) {
            val = val === 1;
          } else if (
            (fieldSpec?.type === 'json' || tableHints?.get(rawKey) === 'json') &&
            typeof val === 'string'
          ) {
            try {
              val = JSON.parse(val);
            } catch {
              // Keep raw string if invalid JSON
            }
          }
          out[fieldName] = val;
        }
        return out;
      });

      const maxBatchBytes =
        typeof options.maxBatchBytes === 'number' && options.maxBatchBytes > 0
          ? options.maxBatchBytes
          : MAX_MIGRATION_BATCH_BYTES;
      let batch: Array<Record<string, unknown>> = [];
      let batchBytes = 2;
      const flushBatch = async () => {
        if (batch.length === 0) return;
        const toSend = batch;
        batch = [];
        batchBytes = 2;
        await options.upsertItems(targetRef, toSend);
        rowsMigrated += toSend.length;
      };

      for (const row of mappedRows) {
        const rowBytes = Buffer.byteLength(JSON.stringify(row), 'utf8') + 2;
        if (
          batch.length > 0 &&
          (batch.length >= MAX_MIGRATION_BATCH_ROWS || batchBytes + rowBytes > maxBatchBytes)
        ) {
          await flushBatch();
        }
        batch.push(row);
        batchBytes += rowBytes;
        if (batchBytes >= maxBatchBytes) {
          await flushBatch();
        }
      }
      await flushBatch();
    }
  } finally {
    db.close();
  }

  const backupPath = `${inspection.dbPath}.migrated.bak`;
  await rename(inspection.dbPath, backupPath);
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${inspection.dbPath}${suffix}`;
    if (fs.existsSync(sidecar)) {
      await rename(sidecar, `${backupPath}${suffix}`).catch(() => undefined);
    }
  }

  return {
    migrated: true,
    tablesMigrated: migratedCollections.length,
    rowsMigrated,
    backupPath,
    collections: migratedCollections,
  };
}

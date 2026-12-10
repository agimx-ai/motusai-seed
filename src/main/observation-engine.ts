import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { activityCategory, activityRisk } from '../shared/activity'
import type {
  AuditCategory,
  AuditEntry,
  AuditMetadata,
  AuditOutcome,
  AuditPage,
  AuditQueryInput,
  UsageSummary,
} from '../shared/contracts'

type Statement = {
  run(...values: unknown[]): { changes: number }
  get(...values: unknown[]): Record<string, unknown> | undefined
  all(...values: unknown[]): Array<Record<string, unknown>>
}

type DatabaseConnection = {
  exec(sql: string): void
  pragma(sql: string, options?: { simple?: boolean }): unknown
  prepare(sql: string): Statement
  transaction<TArgs extends unknown[], TResult>(fn: (...args: TArgs) => TResult): (...args: TArgs) => TResult
  close(): void
}

type SqliteConstructor = new (
  path: string,
  options?: { readonly?: boolean; fileMustExist?: boolean },
) => DatabaseConnection

export type ObservationEngineOptions = {
  diagnosticRetentionDays?: number
  maxTechnicalRows?: number
  pruneBatchSize?: number
  startupBusyTimeoutMs?: number
}

export type LegacyMigrationStatus = 'none' | 'migrated' | 'already_done' | 'failed'

export type LegacyMigrationResult = {
  status: LegacyMigrationStatus
  hadLegacyTable: boolean
  copiedRows: number
  error?: string
}

export type PreparedRecordWrite = {
  values: Record<string, string | number | null>
  isSpanFinish: boolean
  spanId?: string
  outcome: 'running' | 'failed' | 'allowed'
  durationMs: number | null
  errorCode: string | null
  errorMessage: string | null
  errorName: string | null
  errorStack: string | null
  diagnosticDetails: string | null
  level: string
  timestamp: string
}

export type AuditRow = {
  id: string
  timestamp: string
  source: AuditEntry['source']
  operation: string
  category: Exclude<AuditCategory, 'all'>
  capability: string | null
  method: string | null
  risk: NonNullable<AuditEntry['risk']>
  task_id: string | null
  run_id: string | null
  request_id: string | null
  approval_id: string | null
  error_code: string | null
  grant_id: string | null
  relative_path: string | null
  outcome: AuditOutcome
  summary: string
  metadata: string | null
  record_kind: 'activity' | 'span' | 'event'
  visibility: 'activity' | 'technical'
  trace_id: string | null
  span_id: string | null
  parent_span_id: string | null
  ended_at: string | null
  duration_ms: number | null
  level: string | null
  component: string | null
  plugin_id: string | null
  plugin_version: string | null
  event_name: string | null
  error_message: string | null
  error_name: string | null
  error_stack: string | null
  diagnostic_details: string | null
  session_id: string | null
  evidence_origin: 'host' | 'plugin'
}

export type DiagnosticsCursor = {
  timestamp: string
  id: string
}

export type ObservationWorkerData = {
  databasePath: string
  legacyDatabasePath: string | null
  options: ObservationEngineOptions
  sqliteModulePath?: string
}

export type ObservationWorkerIncomingMessage =
  | { type: 'record'; payload: PreparedRecordWrite }
  | { type: 'interrupt_open_spans'; pluginId?: string; code: string; message: string }
  | { type: 'flush'; requestId: number }
  | { type: 'wait_legacy_migration'; requestId: number }
  | { type: 'load_recent_audit'; requestId: number; limit?: number }
  | { type: 'add_audit'; requestId: number; input: Omit<AuditEntry, 'id' | 'timestamp'> }
  | { type: 'clear_audit'; requestId: number }
  | { type: 'query_audit'; requestId: number; input?: AuditQueryInput }
  | { type: 'query_usage'; requestId: number }
  | { type: 'count_diagnostics'; requestId: number; startAt: string; endAt: string }
  | {
      type: 'fetch_diagnostics_page'
      requestId: number
      startAt: string
      endAt: string
      cursor?: DiagnosticsCursor | null
      limit?: number
    }
  | { type: 'close'; requestId: number }

export type ObservationWorkerResponse = {
  type: 'response'
  requestId: number
  ok: boolean
  result?: unknown
  error?: string
  code?: string
}

const defaultDiagnosticRetentionDays = 7
const defaultMaxTechnicalRows = 50_000
const defaultPruneBatchSize = 5_000
const defaultStartupBusyTimeoutMs = 5_000
const runtimeBusyTimeoutMs = 5_000
const vacuumFreelistThresholdBytes = 32 * 1024 * 1024
const legacyMigrationBatchSize = 2_000
const legacyAncestorLookupBatchSize = 500
const maxAncestorResolutionRounds = 16

const OBSERVATION_COLUMNS = [
  'id',
  'timestamp',
  'ended_at',
  'source',
  'operation',
  'category',
  'capability',
  'method',
  'risk',
  'task_id',
  'run_id',
  'request_id',
  'approval_id',
  'error_code',
  'grant_id',
  'relative_path',
  'outcome',
  'summary',
  'metadata',
  'record_kind',
  'visibility',
  'trace_id',
  'span_id',
  'parent_span_id',
  'level',
  'component',
  'plugin_id',
  'plugin_version',
  'duration_ms',
  'event_name',
  'error_message',
  'error_name',
  'error_stack',
  'diagnostic_details',
  'session_id',
  'evidence_origin',
] as const

const REQUIRED_LEGACY_COLUMNS = ['id', 'timestamp', 'source', 'operation', 'category', 'risk', 'outcome', 'summary'] as const

function safeDatabasePrefix(appName: string) {
  return (
    appName
      .trim()
      .toLocaleLowerCase('en-US')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'application'
  )
}

export function seedDatabaseFileName(appName: string) {
  return `${safeDatabasePrefix(appName)}.sqlite3`
}

export function observationDatabaseFileName(appName: string) {
  return `${safeDatabasePrefix(appName)}.observations.sqlite3`
}

export function toAuditRow(entry: AuditEntry): AuditRow {
  return {
    id: entry.id,
    timestamp: entry.timestamp,
    source: entry.source,
    operation: entry.operation,
    category: activityCategory(entry),
    capability: entry.capability ?? null,
    method: entry.method ?? null,
    risk: activityRisk(entry),
    task_id: entry.taskId ?? null,
    run_id: entry.runId ?? null,
    request_id: entry.requestId ?? null,
    approval_id: entry.approvalId ?? null,
    error_code: entry.errorCode ?? null,
    grant_id: entry.grantId ?? null,
    relative_path: entry.relativePath ?? null,
    outcome: entry.outcome,
    summary: entry.summary,
    metadata: entry.metadata ? JSON.stringify(entry.metadata) : null,
    record_kind: entry.recordKind || 'activity',
    visibility: entry.visibility || 'activity',
    trace_id: entry.traceId ?? null,
    span_id: entry.spanId ?? null,
    parent_span_id: entry.parentSpanId ?? null,
    ended_at: entry.endedAt ?? null,
    duration_ms: entry.durationMs ?? null,
    level: entry.level ?? null,
    component: entry.component ?? null,
    plugin_id: entry.pluginId ?? null,
    plugin_version: entry.pluginVersion ?? null,
    event_name: entry.eventName ?? null,
    error_message: entry.errorMessage ?? null,
    error_name: entry.errorName ?? null,
    error_stack: entry.errorStack ?? null,
    diagnostic_details: entry.diagnosticDetails ? JSON.stringify(entry.diagnosticDetails) : null,
    session_id: null,
    evidence_origin: entry.evidenceOrigin || 'host',
  }
}

function parseAuditMetadata(value: string | null): AuditMetadata | undefined {
  if (!value) return undefined
  try {
    const parsed = JSON.parse(value) as unknown
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as AuditMetadata) : undefined
  } catch {
    return undefined
  }
}

function parseDiagnosticDetails(value: string | null): AuditEntry['diagnosticDetails'] | undefined {
  if (!value) return undefined
  try {
    return JSON.parse(value) as AuditEntry['diagnosticDetails']
  } catch {
    return undefined
  }
}

export function fromAuditRow(row: AuditRow): AuditEntry {
  const metadata = parseAuditMetadata(row.metadata)
  const diagnosticDetails = parseDiagnosticDetails(row.diagnostic_details)
  return {
    id: row.id,
    timestamp: row.timestamp,
    source: row.source,
    operation: row.operation,
    risk: row.risk,
    outcome: row.outcome,
    summary: row.summary,
    ...(row.capability ? { capability: row.capability } : {}),
    ...(row.method ? { method: row.method } : {}),
    ...(row.task_id ? { taskId: row.task_id } : {}),
    ...(row.run_id ? { runId: row.run_id } : {}),
    ...(row.request_id ? { requestId: row.request_id } : {}),
    ...(row.approval_id ? { approvalId: row.approval_id } : {}),
    ...(row.error_code ? { errorCode: row.error_code } : {}),
    ...(row.grant_id ? { grantId: row.grant_id } : {}),
    ...(row.relative_path ? { relativePath: row.relative_path } : {}),
    ...(metadata ? { metadata } : {}),
    recordKind: row.record_kind,
    visibility: row.visibility,
    ...(row.trace_id ? { traceId: row.trace_id } : {}),
    ...(row.span_id ? { spanId: row.span_id } : {}),
    ...(row.parent_span_id ? { parentSpanId: row.parent_span_id } : {}),
    ...(row.ended_at ? { endedAt: row.ended_at } : {}),
    ...(row.duration_ms !== null ? { durationMs: row.duration_ms } : {}),
    ...(row.level ? { level: row.level as AuditEntry['level'] } : {}),
    ...(row.component ? { component: row.component } : {}),
    ...(row.plugin_id ? { pluginId: row.plugin_id } : {}),
    ...(row.plugin_version ? { pluginVersion: row.plugin_version } : {}),
    ...(row.error_name ? { errorName: row.error_name } : {}),
    ...(row.error_stack ? { errorStack: row.error_stack } : {}),
    ...(row.error_message ? { errorMessage: row.error_message } : {}),
    ...(row.event_name ? { eventName: row.event_name } : {}),
    evidenceOrigin: row.evidence_origin,
    ...(diagnosticDetails ? { diagnosticDetails } : {}),
  }
}

export function encodeAuditCursor(row: Pick<AuditRow, 'id' | 'timestamp'>) {
  return Buffer.from(JSON.stringify([row.timestamp, row.id]), 'utf8').toString('base64url')
}

export function decodeAuditCursor(cursor?: string) {
  if (!cursor) return undefined
  try {
    const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown
    if (!Array.isArray(value) || value.length !== 2 || value.some((item) => typeof item !== 'string'))
      throw new Error('invalid cursor')
    return { timestamp: value[0] as string, id: value[1] as string }
  } catch {
    throw new Error('活动记录分页游标无效。')
  }
}

export function escapedLikePattern(value: string) {
  return `%${value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
}

function loadSqliteConstructor(sqliteModulePath?: string): SqliteConstructor {
  return require(sqliteModulePath || 'better-sqlite3') as SqliteConstructor
}

type LegacyMigrationState = {
  phase: 'open' | 'activity' | 'technical' | 'ancestors'
  legacyDb: DatabaseConnection | null
  copiedRows: number
  commonColumns: string[]
  columnSql: string
  insertBatch: ((rows: Array<Record<string, unknown>>) => number) | null
  activityQuery: Statement | null
  lastRowId: number
  cutoff: string
  maxTech: number
  migratedTech: number
  techCursor: DiagnosticsCursor | null
  firstTechStmt: Statement | null
  nextTechStmt: Statement | null
  missingParentsStmt: Statement | null
  attemptedAncestors: Set<string>
  ancestorRound: number
}

/**
 * Pure synchronous SQLite engine owning the standalone observations database (`*.observations.sqlite3`).
 * Runs exclusively inside the observation worker thread (and in unit tests covering engine failure paths).
 */
export class ObservationDatabaseEngine {
  readonly databasePath: string
  readonly legacyDatabasePath: string | null
  private readonly Sqlite: SqliteConstructor
  private readonly database: DatabaseConnection
  private readonly diagnosticRetentionDays: number
  private readonly maxTechnicalRows: number
  private readonly pruneBatchSize: number
  private legacyMigration: LegacyMigrationResult | null = null
  private pendingLegacyMigration = false
  private pendingStartupPrune = true
  private migrationState: LegacyMigrationState | null = null
  private insertsSincePrune = 0
  private closed = false

  constructor(
    databasePath: string,
    legacyDatabasePath: string | null = null,
    options: ObservationEngineOptions = {},
    sqliteModulePath?: string,
  ) {
    this.databasePath = databasePath
    this.legacyDatabasePath = legacyDatabasePath
    this.Sqlite = loadSqliteConstructor(sqliteModulePath)
    this.diagnosticRetentionDays = options.diagnosticRetentionDays ?? defaultDiagnosticRetentionDays
    this.maxTechnicalRows = options.maxTechnicalRows ?? defaultMaxTechnicalRows
    this.pruneBatchSize = Math.max(1, options.pruneBatchSize ?? defaultPruneBatchSize)
    const startupBusyTimeoutMs = Math.max(0, options.startupBusyTimeoutMs ?? defaultStartupBusyTimeoutMs)

    mkdirSync(dirname(this.databasePath), { recursive: true, mode: 0o700 })
    this.database = new this.Sqlite(this.databasePath)
    this.database.pragma(`busy_timeout = ${startupBusyTimeoutMs}`)
    if (this.readPragmaNumber('page_count') === 0) {
      // 对新建独立观测库提前开启 INCREMENTAL，后续增量清理即可持续回收空页。
      this.database.pragma('auto_vacuum = INCREMENTAL')
    }
    this.database.pragma('journal_mode = WAL')
    this.database.pragma('synchronous = NORMAL')
    this.database.pragma('foreign_keys = ON')
    this.database.exec(`
      CREATE TABLE IF NOT EXISTS observation_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS observation_records (
        id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, ended_at TEXT,
        source TEXT NOT NULL, operation TEXT NOT NULL, category TEXT NOT NULL,
        capability TEXT, method TEXT, risk TEXT NOT NULL,
        task_id TEXT, run_id TEXT, request_id TEXT, approval_id TEXT,
        error_code TEXT, grant_id TEXT, relative_path TEXT,
        outcome TEXT NOT NULL, summary TEXT NOT NULL, metadata TEXT,
        record_kind TEXT NOT NULL DEFAULT 'activity', visibility TEXT NOT NULL DEFAULT 'activity',
        trace_id TEXT, span_id TEXT, parent_span_id TEXT,
        level TEXT, component TEXT, plugin_id TEXT, plugin_version TEXT,
        duration_ms INTEGER, event_name TEXT, error_message TEXT, error_name TEXT, error_stack TEXT, diagnostic_details TEXT,
        session_id TEXT, evidence_origin TEXT NOT NULL DEFAULT 'host'
      );
      CREATE INDEX IF NOT EXISTS observation_time_idx ON observation_records(timestamp DESC, id DESC);
      CREATE INDEX IF NOT EXISTS observation_diagnostic_time_idx ON observation_records(timestamp)
        WHERE visibility = 'technical';
      CREATE INDEX IF NOT EXISTS observation_category_time_idx ON observation_records(category, timestamp DESC);
      CREATE INDEX IF NOT EXISTS observation_outcome_time_idx ON observation_records(outcome, timestamp DESC);
      CREATE INDEX IF NOT EXISTS observation_trace_idx ON observation_records(trace_id, timestamp, id);
      CREATE INDEX IF NOT EXISTS observation_parent_idx ON observation_records(parent_span_id);
      CREATE INDEX IF NOT EXISTS observation_request_idx ON observation_records(request_id);
      CREATE UNIQUE INDEX IF NOT EXISTS observation_span_idx ON observation_records(span_id) WHERE span_id IS NOT NULL;
    `)
    this.database
      .prepare(
        `UPDATE observation_records SET outcome = 'interrupted', ended_at = ?,
        error_code = 'process_interrupted', error_message = 'The process exited before this call completed.'
        WHERE record_kind = 'span' AND outcome = 'running'`,
      )
      .run(new Date().toISOString())

    if (process.platform !== 'win32') chmodSync(this.databasePath, 0o600)

    this.database.pragma(`busy_timeout = ${runtimeBusyTimeoutMs}`)
    this.prepareLegacyMigrationState()
  }

  getLegacyMigrationStatus(): LegacyMigrationResult {
    return this.legacyMigration ? { ...this.legacyMigration } : { status: 'none', hadLegacyTable: false, copiedRows: 0 }
  }

  hasPendingStartupWork(): boolean {
    return !this.closed && (this.pendingLegacyMigration || this.pendingStartupPrune)
  }

  /**
   * Executes one bounded startup step (a single legacy migration chunk or the initial startup prune)
   * so real-time writes and shutdown requests stay responsive even on multi-gigabyte legacy databases.
   */
  stepStartupWork(): boolean {
    if (this.closed) return false
    if (this.pendingLegacyMigration) {
      this.stepLegacyMigrationChunk()
      return this.hasPendingStartupWork()
    }
    if (this.pendingStartupPrune) {
      this.pendingStartupPrune = false
      try {
        this.prune(true)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        process.stderr.write(`Observation startup prune skipped: ${message}\n`)
      }
      return this.hasPendingStartupWork()
    }
    return false
  }

  runStartupWorkToCompletion(): void {
    while (this.stepStartupWork()) {
      // Advance through all bounded startup steps synchronously for direct callers/tests.
    }
  }

  private readMeta(key: string): string | undefined {
    const row = this.database.prepare('SELECT value FROM observation_meta WHERE key = ?').get(key)
    return typeof row?.value === 'string' ? row.value : undefined
  }

  private writeMeta(key: string, value: string) {
    this.database
      .prepare('INSERT INTO observation_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, value)
  }

  private openLegacyReadonlyDatabase(legacyPath: string): DatabaseConnection {
    try {
      const connection = new this.Sqlite(legacyPath, { readonly: true, fileMustExist: true })
      connection.pragma('busy_timeout = 5000')
      return connection
    } catch {
      // WAL mode without an existing -shm can refuse strict readonly opens; query_only=ON prevents all writes.
      const connection = new this.Sqlite(legacyPath, { fileMustExist: true })
      connection.pragma('busy_timeout = 5000')
      connection.pragma('query_only = ON')
      return connection
    }
  }

  private closeLegacyMigrationHandle(state: LegacyMigrationState | null) {
    if (!state?.legacyDb) return
    const handle = state.legacyDb
    state.legacyDb = null
    try {
      handle.close()
    } catch {
      // Ignore close errors on readonly legacy handle.
    }
  }

  private prepareLegacyMigrationState(): void {
    const metaKey = 'legacy_migration_v1'
    const recorded = this.readMeta(metaKey)
    if (recorded === 'done') {
      this.legacyMigration = { status: 'already_done', hadLegacyTable: true, copiedRows: 0 }
      this.pendingLegacyMigration = false
      return
    }
    if (recorded === 'none') {
      this.legacyMigration = { status: 'none', hadLegacyTable: false, copiedRows: 0 }
      this.pendingLegacyMigration = false
      return
    }
    const legacyPath = this.legacyDatabasePath
    if (!legacyPath || legacyPath === this.databasePath || !existsSync(legacyPath)) {
      this.writeMeta(metaKey, 'none')
      this.legacyMigration = { status: 'none', hadLegacyTable: false, copiedRows: 0 }
      this.pendingLegacyMigration = false
      return
    }
    this.pendingLegacyMigration = true
    this.migrationState = {
      phase: 'open',
      legacyDb: null,
      copiedRows: 0,
      commonColumns: [],
      columnSql: '',
      insertBatch: null,
      activityQuery: null,
      lastRowId: 0,
      cutoff: new Date(Date.now() - this.diagnosticRetentionDays * 86_400_000).toISOString(),
      maxTech: this.maxTechnicalRows > 0 ? this.maxTechnicalRows : Number.MAX_SAFE_INTEGER,
      migratedTech: 0,
      techCursor: null,
      firstTechStmt: null,
      nextTechStmt: null,
      missingParentsStmt: null,
      attemptedAncestors: new Set<string>(),
      ancestorRound: 0,
    }
  }

  private finishLegacyMigrationSuccess(state: LegacyMigrationState) {
    this.closeLegacyMigrationHandle(state)
    this.writeMeta('legacy_migration_v1', 'done')
    this.legacyMigration = { status: 'migrated', hadLegacyTable: true, copiedRows: state.copiedRows }
    this.pendingLegacyMigration = false
    this.migrationState = null
  }

  private transitionToAncestorsOrFinish(state: LegacyMigrationState) {
    if (state.commonColumns.includes('span_id') && state.commonColumns.includes('parent_span_id')) {
      state.missingParentsStmt = this.database.prepare(`
        SELECT DISTINCT child.parent_span_id AS span_id
        FROM observation_records AS child
        WHERE child.parent_span_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1 FROM observation_records AS parent
            WHERE parent.span_id = child.parent_span_id
          )
      `)
      state.phase = 'ancestors'
      return
    }
    this.finishLegacyMigrationSuccess(state)
  }

  private transitionToTechnicalOrNext(state: LegacyMigrationState) {
    if (this.maxTechnicalRows !== 0 && state.legacyDb) {
      const creditFilter = state.commonColumns.includes('event_name')
        ? `AND (event_name IS NULL OR event_name != 'credit.settled')`
        : ''
      state.firstTechStmt = state.legacyDb.prepare(
        `SELECT ${state.columnSql}
         FROM observation_records
         WHERE visibility = 'technical' AND timestamp >= ? ${creditFilter}
         ORDER BY timestamp DESC, id DESC
         LIMIT ?`,
      )
      state.nextTechStmt = state.legacyDb.prepare(
        `SELECT ${state.columnSql}
         FROM observation_records
         WHERE visibility = 'technical' AND timestamp >= ? ${creditFilter}
           AND (timestamp < ? OR (timestamp = ? AND id < ?))
         ORDER BY timestamp DESC, id DESC
         LIMIT ?`,
      )
      state.phase = 'technical'
      return
    }
    this.transitionToAncestorsOrFinish(state)
  }

  private stepLegacyMigrationChunk(): void {
    const state = this.migrationState
    if (!state || !this.legacyDatabasePath) {
      this.pendingLegacyMigration = false
      return
    }
    try {
      if (state.phase === 'open') {
        const legacyDb = this.openLegacyReadonlyDatabase(this.legacyDatabasePath)
        state.legacyDb = legacyDb
        const tableExists = legacyDb
          .prepare(`SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'observation_records'`)
          .get()
        if (!tableExists) {
          this.closeLegacyMigrationHandle(state)
          this.writeMeta('legacy_migration_v1', 'none')
          this.legacyMigration = { status: 'none', hadLegacyTable: false, copiedRows: 0 }
          this.pendingLegacyMigration = false
          this.migrationState = null
          return
        }
        const legacyColumns = new Set(
          legacyDb
            .prepare('PRAGMA table_info(observation_records)')
            .all()
            .map((column) => String(column.name)),
        )
        const commonColumns = OBSERVATION_COLUMNS.filter((column) => legacyColumns.has(column))
        if (!REQUIRED_LEGACY_COLUMNS.every((column) => commonColumns.includes(column))) {
          throw new Error('Legacy observation_records table is missing required columns.')
        }
        const columnSql = commonColumns.join(', ')
        const placeholders = commonColumns.map(() => '?').join(', ')
        const insertStmt = this.database.prepare(
          `INSERT OR IGNORE INTO observation_records (${columnSql}) VALUES (${placeholders})`,
        )
        state.commonColumns = commonColumns
        state.columnSql = columnSql
        state.insertBatch = this.database.transaction((rows: Array<Record<string, unknown>>) => {
          let inserted = 0
          for (const row of rows) {
            const result = insertStmt.run(...commonColumns.map((column) => row[column] ?? null))
            inserted += result.changes
          }
          return inserted
        })
        state.activityQuery = legacyDb.prepare(
          `SELECT rowid AS __rowid, ${columnSql}
           FROM observation_records
           WHERE rowid > ? AND (visibility = 'activity' OR event_name = 'credit.settled')
           ORDER BY rowid ASC
           LIMIT ?`,
        )
        state.phase = 'activity'
        return
      }

      if (state.phase === 'activity') {
        const batch = state.activityQuery!.all(state.lastRowId, legacyMigrationBatchSize)
        if (batch.length) {
          state.copiedRows += state.insertBatch!(batch)
          state.lastRowId = Number(batch.at(-1)!.__rowid)
        }
        if (batch.length < legacyMigrationBatchSize) {
          this.transitionToTechnicalOrNext(state)
        }
        return
      }

      if (state.phase === 'technical') {
        const batchLimit = Math.min(legacyMigrationBatchSize, state.maxTech - state.migratedTech)
        const batch: Array<Record<string, unknown>> =
          batchLimit > 0
            ? state.techCursor
              ? state.nextTechStmt!.all(
                  state.cutoff,
                  state.techCursor.timestamp,
                  state.techCursor.timestamp,
                  state.techCursor.id,
                  batchLimit,
                )
              : state.firstTechStmt!.all(state.cutoff, batchLimit)
            : []
        if (batch.length) {
          state.copiedRows += state.insertBatch!(batch)
          state.migratedTech += batch.length
          const last = batch.at(-1)!
          state.techCursor = { timestamp: String(last.timestamp), id: String(last.id) }
        }
        if (!batch.length || batch.length < batchLimit || state.migratedTech >= state.maxTech) {
          this.transitionToAncestorsOrFinish(state)
        }
        return
      }

      if (state.phase === 'ancestors') {
        if (state.ancestorRound >= maxAncestorResolutionRounds) {
          this.finishLegacyMigrationSuccess(state)
          return
        }
        const missingIds = state.missingParentsStmt!
          .all()
          .map((row) => String(row.span_id))
          .filter((spanId) => !state.attemptedAncestors.has(spanId))
        if (!missingIds.length) {
          this.finishLegacyMigrationSuccess(state)
          return
        }
        for (const spanId of missingIds) state.attemptedAncestors.add(spanId)
        state.ancestorRound += 1
        let resolvedInRound = 0
        for (let offset = 0; offset < missingIds.length; offset += legacyAncestorLookupBatchSize) {
          const chunk = missingIds.slice(offset, offset + legacyAncestorLookupBatchSize)
          const chunkPlaceholders = chunk.map(() => '?').join(', ')
          const ancestors = state.legacyDb!
            .prepare(`SELECT ${state.columnSql} FROM observation_records WHERE span_id IN (${chunkPlaceholders})`)
            .all(...chunk)
          if (ancestors.length) {
            resolvedInRound += ancestors.length
            state.copiedRows += state.insertBatch!(ancestors)
          }
        }
        if (resolvedInRound === 0 || state.ancestorRound >= maxAncestorResolutionRounds) {
          this.finishLegacyMigrationSuccess(state)
        }
      }
    } catch (error) {
      this.closeLegacyMigrationHandle(state)
      const message = error instanceof Error ? error.message : String(error)
      process.stderr.write(`Observation legacy migration failed: ${message}\n`)
      this.legacyMigration = { status: 'failed', hadLegacyTable: true, copiedRows: state.copiedRows, error: message }
      this.pendingLegacyMigration = false
      this.migrationState = null
    }
  }

  private readPragmaNumber(name: string): number {
    const result = this.database.pragma(name)
    if (typeof result === 'number') return result
    if (Array.isArray(result) && result.length > 0 && result[0] && typeof result[0] === 'object') {
      const value = (result[0] as Record<string, unknown>)[name]
      return typeof value === 'number' ? value : 0
    }
    return 0
  }

  /** Expire technical diagnostics and enforce row cap without removing user activities or retained span ancestry. */
  prune(drainAll = false) {
    const cutoff = new Date(Date.now() - this.diagnosticRetentionDays * 86_400_000).toISOString()
    let deletedTotal = 0
    if (drainAll) {
      deletedTotal += this.database
        .prepare(
          `
        WITH RECURSIVE expired(id, span_id, parent_span_id) AS MATERIALIZED (
          SELECT id, span_id, parent_span_id FROM observation_records
          WHERE visibility = 'technical' AND timestamp < ? AND outcome != 'running'
          AND (event_name IS NULL OR event_name != 'credit.settled')
          AND (trace_id IS NULL OR trace_id NOT IN (
            SELECT trace_id FROM observation_records INDEXED BY observation_outcome_time_idx
            WHERE outcome = 'running' AND trace_id IS NOT NULL
          ))
        ), retained_parents(span_id) AS (
          SELECT expired.span_id FROM expired
          JOIN observation_records AS child ON child.parent_span_id = expired.span_id
          WHERE child.id NOT IN (SELECT id FROM expired)
          UNION
          SELECT expired.parent_span_id FROM expired
          JOIN retained_parents ON expired.span_id = retained_parents.span_id
          WHERE expired.parent_span_id IS NOT NULL
        )
        DELETE FROM observation_records
        WHERE id IN (SELECT id FROM expired)
        AND (span_id IS NULL OR span_id NOT IN (SELECT span_id FROM retained_parents))
      `,
        )
        .run(cutoff).changes
    } else {
      deletedTotal += this.database
        .prepare(
          `
        WITH RECURSIVE expired(id, span_id, parent_span_id) AS MATERIALIZED (
          SELECT id, span_id, parent_span_id FROM observation_records
          WHERE visibility = 'technical' AND timestamp < ? AND outcome != 'running'
          AND (event_name IS NULL OR event_name != 'credit.settled')
          AND (trace_id IS NULL OR trace_id NOT IN (
            SELECT trace_id FROM observation_records INDEXED BY observation_outcome_time_idx
            WHERE outcome = 'running' AND trace_id IS NOT NULL
          ))
          ORDER BY timestamp ASC, id ASC
          LIMIT ?
        ), retained_parents(span_id) AS (
          SELECT expired.span_id FROM expired
          JOIN observation_records AS child ON child.parent_span_id = expired.span_id
          WHERE child.id NOT IN (SELECT id FROM expired)
          UNION
          SELECT expired.parent_span_id FROM expired
          JOIN retained_parents ON expired.span_id = retained_parents.span_id
          WHERE expired.parent_span_id IS NOT NULL
        )
        DELETE FROM observation_records
        WHERE id IN (SELECT id FROM expired)
        AND (span_id IS NULL OR span_id NOT IN (SELECT span_id FROM retained_parents))
      `,
        )
        .run(cutoff, this.pruneBatchSize).changes
    }

    if (this.maxTechnicalRows >= 0) {
      const countRow = this.database
        .prepare(
          `SELECT COUNT(*) AS total FROM observation_records
           WHERE visibility = 'technical' AND (event_name IS NULL OR event_name != 'credit.settled')`,
        )
        .get()
      const technicalTotal = typeof countRow?.total === 'number' ? countRow.total : 0
      const excess = technicalTotal - this.maxTechnicalRows
      if (excess > 0) {
        const overflowLimit = drainAll ? excess : Math.min(excess, this.pruneBatchSize)
        deletedTotal += this.database
          .prepare(
            `
          WITH RECURSIVE overflow(id, span_id, parent_span_id) AS MATERIALIZED (
            SELECT id, span_id, parent_span_id FROM observation_records
            WHERE visibility = 'technical' AND outcome != 'running'
            AND (event_name IS NULL OR event_name != 'credit.settled')
            AND (trace_id IS NULL OR trace_id NOT IN (
              SELECT trace_id FROM observation_records INDEXED BY observation_outcome_time_idx
              WHERE outcome = 'running' AND trace_id IS NOT NULL
            ))
            ORDER BY timestamp ASC, id ASC
            LIMIT ?
          ), retained_parents(span_id) AS (
            SELECT overflow.span_id FROM overflow
            JOIN observation_records AS child ON child.parent_span_id = overflow.span_id
            WHERE child.id NOT IN (SELECT id FROM overflow)
            UNION
            SELECT overflow.parent_span_id FROM overflow
            JOIN retained_parents ON overflow.span_id = retained_parents.span_id
            WHERE overflow.parent_span_id IS NOT NULL
          )
          DELETE FROM observation_records
          WHERE id IN (SELECT id FROM overflow)
          AND (span_id IS NULL OR span_id NOT IN (SELECT span_id FROM retained_parents))
        `,
          )
          .run(overflowLimit).changes
      }
    }

    if (drainAll) {
      const freelistBytes = this.readPragmaNumber('freelist_count') * this.readPragmaNumber('page_size')
      const autoVacuumMode = this.readPragmaNumber('auto_vacuum')
      if (autoVacuumMode === 0 && (deletedTotal >= this.pruneBatchSize || freelistBytes >= vacuumFreelistThresholdBytes)) {
        this.database.pragma('auto_vacuum = INCREMENTAL')
        this.database.exec('VACUUM')
      } else if (deletedTotal > 0 || freelistBytes >= vacuumFreelistThresholdBytes) {
        if (autoVacuumMode === 2) this.database.pragma('incremental_vacuum(2000)')
        this.database.pragma('wal_checkpoint(TRUNCATE)')
      }
    } else if (deletedTotal >= this.pruneBatchSize && this.readPragmaNumber('auto_vacuum') === 2) {
      this.database.pragma('incremental_vacuum(500)')
    }
  }

  maintenanceTick() {
    if (this.closed) return
    if (this.readPragmaNumber('auto_vacuum') === 2 && this.readPragmaNumber('freelist_count') > 0) {
      this.database.pragma('incremental_vacuum(500)')
    }
    this.database.pragma('wal_checkpoint(PASSIVE)')
  }

  recordPrepared(payload: PreparedRecordWrite) {
    if (payload.isSpanFinish && payload.spanId) {
      const existing = this.database.prepare('SELECT id FROM observation_records WHERE span_id = ?').get(payload.spanId)
      if (existing) {
        this.database
          .prepare(
            `UPDATE observation_records SET ended_at = ?, outcome = ?, duration_ms = ?,
            error_code = ?, error_message = ?, error_name = ?, error_stack = ?, diagnostic_details = ?, level = ?
            WHERE span_id = ? AND outcome = 'running'`,
          )
          .run(
            payload.timestamp,
            payload.outcome,
            payload.durationMs,
            payload.errorCode,
            payload.errorMessage,
            payload.errorName,
            payload.errorStack,
            payload.diagnosticDetails,
            payload.level,
            payload.spanId,
          )
        return
      }
    }
    const columns = Object.keys(payload.values)
    this.database
      .prepare(`INSERT INTO observation_records (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(...Object.values(payload.values))
    if (++this.insertsSincePrune >= 500) {
      this.insertsSincePrune = 0
      this.prune()
    }
  }

  interruptOpenSpans(
    pluginId?: string,
    code = 'process_interrupted',
    message = 'The process exited before this call completed.',
  ) {
    this.database
      .prepare(
        `UPDATE observation_records SET outcome = 'interrupted', ended_at = ?,
        error_code = ?, error_message = ? WHERE record_kind = 'span' AND outcome = 'running'
        AND (? IS NULL OR plugin_id = ?)`,
      )
      .run(new Date().toISOString(), code, message, pluginId || null, pluginId || null)
  }

  addAudit(input: Omit<AuditEntry, 'id' | 'timestamp'>): AuditEntry {
    const related =
      input.requestId && !input.traceId
        ? (this.database
            .prepare(
              `SELECT trace_id, span_id FROM observation_records
               WHERE request_id = ? AND record_kind = 'span'
               ORDER BY timestamp DESC LIMIT 1`,
            )
            .get(input.requestId) as { trace_id: string | null; span_id: string | null } | undefined)
        : undefined
    const frameworkCallAudit = input.source === 'plugin' && input.operation.includes('.capability.')
    const entry: AuditEntry = {
      ...input,
      id: randomUUID(),
      timestamp: new Date().toISOString(),
      ...(related?.trace_id && related.span_id
        ? {
            traceId: related.trace_id,
            parentSpanId: related.span_id,
            recordKind: 'event' as const,
            visibility: frameworkCallAudit ? ('technical' as const) : ('activity' as const),
          }
        : {}),
    }
    const row = toAuditRow(entry)
    const columns = Object.keys(row) as Array<keyof AuditRow>
    this.database
      .prepare(`INSERT INTO observation_records (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(...columns.map((column) => row[column]))
    return entry
  }

  loadRecentAudit(limit = 50): AuditEntry[] {
    const rows = this.database
      .prepare(
        `SELECT * FROM observation_records
         WHERE visibility = 'activity' AND parent_span_id IS NULL
         ORDER BY timestamp DESC, id DESC
         LIMIT ?`,
      )
      .all(limit) as unknown as AuditRow[]
    return rows.map(fromAuditRow)
  }

  clearAudit() {
    this.database.prepare('DELETE FROM observation_records').run()
    if (this.readPragmaNumber('auto_vacuum') === 2) {
      this.database.pragma('incremental_vacuum(2000)')
    }
    this.database.pragma('wal_checkpoint(TRUNCATE)')
  }

  queryAudit(input: AuditQueryInput = {}): AuditPage {
    const limit = Math.min(Math.max(input.limit ?? 50, 1), 100)
    const cursor = decodeAuditCursor(input.cursor)
    const conditions: string[] = [
      `visibility = 'activity'`,
      `NOT EXISTS (
        WITH RECURSIVE ancestors(span_id) AS (
          SELECT observation_records.parent_span_id
          UNION
          SELECT parent.parent_span_id
          FROM observation_records AS parent
          JOIN ancestors ON parent.span_id = ancestors.span_id
          WHERE ancestors.span_id IS NOT NULL
        )
        SELECT 1
        FROM ancestors
        JOIN observation_records AS ancestor ON ancestor.span_id = ancestors.span_id
        WHERE ancestor.visibility = 'activity'
      )`,
    ]
    const params: unknown[] = []

    if (input.category && input.category !== 'all') {
      conditions.push('category = ?')
      params.push(input.category)
    }
    if (input.status === 'attention') {
      conditions.push(`outcome IN ('denied', 'failed', 'interrupted')`)
    }
    if (input.risk && input.risk !== 'all') {
      conditions.push('risk = ?')
      params.push(input.risk)
    }
    const query = input.query?.trim().toLocaleLowerCase()
    if (query) {
      const pattern = escapedLikePattern(query)
      const fields: Array<keyof AuditRow> = [
        'summary',
        'operation',
        'relative_path',
        'capability',
        'method',
        'error_code',
        'task_id',
        'run_id',
        'request_id',
        'metadata',
        'diagnostic_details',
      ]
      conditions.push(`(${fields.map((field) => `lower(coalesce(${field}, '')) like ? escape '\\'`).join(' OR ')})`)
      for (let i = 0; i < fields.length; i += 1) params.push(pattern)
    }

    const baseWhere = conditions.join(' AND ')
    const totalRow = this.database
      .prepare(`SELECT COUNT(*) AS total FROM observation_records WHERE ${baseWhere}`)
      .get(...params) as { total: number | string } | undefined

    const dayExpression = "strftime('%Y-%m-%d', timestamp, 'localtime')"
    const dayRows = this.database
      .prepare(
        `SELECT ${dayExpression} AS day, COUNT(*) AS count
         FROM observation_records
         WHERE ${baseWhere}
         GROUP BY ${dayExpression}`,
      )
      .all(...params) as Array<{ day: string; count: number | string }>
    const dayCounts = Object.fromEntries(dayRows.map((row) => [String(row.day), Number(row.count)]))

    const pageConditions = [...conditions]
    const pageParams = [...params]
    if (cursor) {
      pageConditions.push('(timestamp < ? OR (timestamp = ? AND id < ?))')
      pageParams.push(cursor.timestamp, cursor.timestamp, cursor.id)
    }
    const rows = this.database
      .prepare(
        `SELECT * FROM observation_records
         WHERE ${pageConditions.join(' AND ')}
         ORDER BY timestamp DESC, id DESC
         LIMIT ?`,
      )
      .all(...pageParams, limit + 1) as unknown as AuditRow[]

    const hasMore = rows.length > limit
    const pageRows = hasMore ? rows.slice(0, limit) : rows
    const last = pageRows.at(-1)
    const traces = [...new Set(pageRows.map((row) => row.trace_id).filter((id): id is string => Boolean(id)))]
    const traceRows = traces.length
      ? (this.database
          .prepare(
            `SELECT * FROM observation_records
             WHERE trace_id IN (${traces.map(() => '?').join(', ')})
               AND id NOT IN (${pageRows.map(() => '?').join(', ')})
               AND parent_span_id IS NOT NULL
             ORDER BY timestamp ASC, id ASC`,
          )
          .all(...traces, ...pageRows.map((row) => row.id)) as unknown as AuditRow[])
      : []

    const reached = new Set(pageRows.map((row) => row.span_id).filter((id): id is string => Boolean(id)))
    const children: AuditRow[] = []
    let remaining = traceRows
    while (remaining.length) {
      const next = remaining.filter((row) => row.parent_span_id && reached.has(row.parent_span_id))
      if (!next.length) break
      children.push(...next)
      for (const row of next) if (row.span_id) reached.add(row.span_id)
      const included = new Set(next.map((row) => row.id))
      remaining = remaining.filter((row) => !included.has(row.id))
    }

    return {
      items: [...pageRows, ...children].map(fromAuditRow),
      total: Number(totalRow?.total ?? 0),
      dayCounts,
      ...(hasMore && last ? { nextCursor: encodeAuditCursor(last) } : {}),
    }
  }

  queryUsage(): UsageSummary {
    const retentionDays = 365
    const cutoff = new Date(Date.now() - (retentionDays - 1) * 86_400_000)
    cutoff.setHours(0, 0, 0, 0)
    type UsageRow = {
      date: string
      credits_charged: number | string | null
      paid_call_count: number | string | null
    }
    type UsagePluginRow = {
      plugin_id: string
      name_en_us: string | null
      name_zh_hans: string | null
      call_count: number | string | null
      credits_charged: number | string | null
    }
    const cutoffIso = cutoff.toISOString()
    const rows = this.database
      .prepare(
        `
      SELECT date(timestamp, 'localtime') AS date,
        ROUND(SUM(CAST(COALESCE(json_extract(diagnostic_details, '$.credit_charged_amount'), 0) AS REAL)), 2) AS credits_charged,
        SUM(CASE WHEN json_type(diagnostic_details, '$.credit_charged_amount') IN ('integer', 'real') THEN 1 ELSE 0 END) AS paid_call_count
      FROM observation_records
      WHERE timestamp >= ? AND evidence_origin = 'host'
        AND (visibility = 'activity' OR event_name = 'credit.settled')
      GROUP BY date(timestamp, 'localtime')
      ORDER BY date ASC
    `,
      )
      .all(cutoffIso) as UsageRow[]

    const plugins = this.database
      .prepare(
        `
      SELECT plugin_id,
        MAX(json_extract(diagnostic_details, '$.plugin_name_en_us')) AS name_en_us,
        MAX(json_extract(diagnostic_details, '$.plugin_name_zh_hans')) AS name_zh_hans,
        SUM(CASE WHEN (visibility = 'activity'
          AND event_name IN ('capability.invoke', 'local_api.request'))
          OR event_name = 'credit.settled' THEN 1 ELSE 0 END) AS call_count,
        ROUND(SUM(CAST(COALESCE(json_extract(diagnostic_details, '$.credit_charged_amount'), 0) AS REAL)), 2) AS credits_charged
      FROM observation_records
      WHERE timestamp >= ? AND evidence_origin = 'host' AND outcome = 'allowed' AND plugin_id IS NOT NULL
        AND ((visibility = 'activity' AND event_name IN ('capability.invoke', 'local_api.request'))
          OR event_name = 'credit.settled')
      GROUP BY plugin_id
      HAVING call_count > 0
      ORDER BY call_count DESC, credits_charged DESC, plugin_id ASC
    `,
      )
      .all(cutoffIso) as UsagePluginRow[]

    return {
      retentionDays,
      days: rows.map((row) => ({
        date: String(row.date),
        creditsCharged: Number(row.credits_charged || 0),
        paidCallCount: Number(row.paid_call_count || 0),
      })),
      plugins: plugins.map((row) => ({
        pluginId: row.plugin_id,
        ...(row.name_en_us ? { nameEnUs: row.name_en_us } : {}),
        ...(row.name_zh_hans ? { nameZhHans: row.name_zh_hans } : {}),
        callCount: Number(row.call_count || 0),
        creditsCharged: Number(row.credits_charged || 0),
      })),
    }
  }

  countAuditForDiagnostics(startAt: string, endAt: string): number {
    const row = this.database
      .prepare('SELECT COUNT(*) AS total FROM observation_records WHERE timestamp BETWEEN ? AND ?')
      .get(startAt, endAt) as { total: number | string } | undefined
    return Number(row?.total ?? 0)
  }

  fetchAuditForDiagnosticsPage(
    startAt: string,
    endAt: string,
    cursor?: DiagnosticsCursor | null,
    limit = 500,
  ): { entries: AuditEntry[]; nextCursor: DiagnosticsCursor | null; hasMore: boolean } {
    const safeLimit = Math.min(Math.max(limit, 1), 1_000)
    const rows = (
      cursor
        ? this.database
            .prepare(
              `SELECT * FROM observation_records
               WHERE timestamp BETWEEN ? AND ?
                 AND (timestamp < ? OR (timestamp = ? AND id < ?))
               ORDER BY timestamp DESC, id DESC
               LIMIT ?`,
            )
            .all(startAt, endAt, cursor.timestamp, cursor.timestamp, cursor.id, safeLimit)
        : this.database
            .prepare(
              `SELECT * FROM observation_records
               WHERE timestamp BETWEEN ? AND ?
               ORDER BY timestamp DESC, id DESC
               LIMIT ?`,
            )
            .all(startAt, endAt, safeLimit)
    ) as unknown as AuditRow[]

    const hasMore = rows.length >= safeLimit
    const last = rows.at(-1)
    return {
      entries: rows.map(fromAuditRow),
      nextCursor: hasMore && last ? { timestamp: last.timestamp, id: last.id } : null,
      hasMore,
    }
  }

  close() {
    if (this.closed) return
    this.closed = true
    this.pendingLegacyMigration = false
    this.pendingStartupPrune = false
    this.closeLegacyMigrationHandle(this.migrationState)
    this.migrationState = null
    this.database.close()
  }
}

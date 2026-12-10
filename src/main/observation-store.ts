import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

type Statement = {
  run(...values: unknown[]): { changes: number }
  get(...values: unknown[]): Record<string, unknown> | undefined
}
type DatabaseConnection = {
  exec(sql: string): void
  pragma(sql: string, options?: { simple?: boolean }): unknown
  prepare(sql: string): Statement
  close(): void
}
const Sqlite = require('better-sqlite3') as new (path: string) => DatabaseConnection

export type DiagnosticLevel = 'debug' | 'info' | 'warn' | 'error' | 'fatal'
export type DiagnosticSource = 'main' | 'renderer' | 'connector' | 'plugin-host' | 'broker' | 'sidecar'
export type DiagnosticRecord = {
  schema_version: 1
  event_id: string
  session_id: string
  timestamp: string
  level: DiagnosticLevel
  source: DiagnosticSource
  event: string
  message: string
  plugin_id?: string
  plugin_version?: string
  request_id?: string
  operation?: string
  trace_id?: string
  span_id?: string
  parent_span_id?: string
  phase?: 'started' | 'completed' | 'failed'
  duration_ms?: number
  error_code?: string
  error_name?: string
  error_stack?: string
  details?: Record<string, string | number | boolean | null>
}
export type DiagnosticInput = Pick<DiagnosticRecord, 'level' | 'source' | 'event' | 'message'> &
  Partial<Pick<DiagnosticRecord, 'plugin_id' | 'plugin_version' | 'request_id' | 'operation' | 'trace_id' | 'span_id' | 'parent_span_id' | 'phase' | 'duration_ms' | 'error_code' | 'error_name' | 'error_stack' | 'details'>> &
  { evidence_origin?: 'host' | 'plugin' }

export type ObservationStoreOptions = {
  diagnosticRetentionDays?: number
  maxTechnicalRows?: number
  pruneBatchSize?: number
  errorThrottleWindowMs?: number
  startupBusyTimeoutMs?: number
}

const defaultDiagnosticRetentionDays = 7
const defaultMaxTechnicalRows = 50_000
const defaultPruneBatchSize = 5_000
const defaultErrorThrottleWindowMs = 60_000
const defaultStartupBusyTimeoutMs = 5_000
const maxThrottleKeys = 500
const vacuumFreelistThresholdBytes = 32 * 1024 * 1024

type ErrorThrottleEntry = {
  key: string
  input: DiagnosticInput
  windowStartMs: number
  lastSeenMs: number
  suppressedCount: number
  firstSuppressedAt: string | null
  lastSuppressedAt: string | null
}

export function observationDatabaseFileName(appName: string) {
  const safeName = appName.trim().toLocaleLowerCase('en-US').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'application'
  return `${safeName}.sqlite3`
}

export function errorDetails(error: unknown): Pick<DiagnosticInput, 'message' | 'error_name' | 'error_stack'> {
  if (error instanceof Error) return {
    message: error.message,
    error_name: error.name,
    ...(error.stack ? { error_stack: error.stack } : {}),
  }
  return { message: String(error) }
}

/** The activity UI and diagnostic archive read this one SQLite table. Main owns every write. */
export class ObservationStore {
  readonly sessionId = randomUUID()
  readonly databasePath: string
  private readonly database: DatabaseConnection
  private readonly pendingWrites: Array<() => void> = []
  private readonly flushWaiters: Array<{ resolve(): void; reject(error: Error): void }> = []
  private readonly spanIds = new Map<string, { eventId: string; pluginId?: string }>()
  private readonly errorThrottleMap = new Map<string, ErrorThrottleEntry>()
  private readonly diagnosticRetentionDays: number
  private readonly maxTechnicalRows: number
  private readonly pruneBatchSize: number
  private readonly errorThrottleWindowMs: number
  private insertsSincePrune = 0
  private retryTimer: NodeJS.Timeout | null = null
  private errorThrottleTimer: NodeJS.Timeout | null = null
  private writeError: Error | null = null

  constructor(userDataPath: string, appName: string, options: ObservationStoreOptions = {}) {
    this.diagnosticRetentionDays = options.diagnosticRetentionDays ?? defaultDiagnosticRetentionDays
    this.maxTechnicalRows = options.maxTechnicalRows ?? defaultMaxTechnicalRows
    this.pruneBatchSize = Math.max(1, options.pruneBatchSize ?? defaultPruneBatchSize)
    this.errorThrottleWindowMs = Math.max(0, options.errorThrottleWindowMs ?? defaultErrorThrottleWindowMs)
    const startupBusyTimeoutMs = Math.max(0, options.startupBusyTimeoutMs ?? defaultStartupBusyTimeoutMs)
    mkdirSync(userDataPath, { recursive: true, mode: 0o700 })
    this.databasePath = join(userDataPath, observationDatabaseFileName(appName))
    this.database = new Sqlite(this.databasePath)
    // 启动初始化阶段允许短暂等待（如更新重启交接或外部短锁），结束后立即归零以免运行时阻塞主线程 Knex 事务。
    this.database.pragma(`busy_timeout = ${startupBusyTimeoutMs}`)
    try {
      if (this.readPragmaNumber('page_count') === 0) {
        // 对新建数据库提前开启 INCREMENTAL，后续增量清理即可释放空页，避免库文件长期只增不减。
        this.database.pragma('auto_vacuum = INCREMENTAL')
      }
      this.database.pragma('journal_mode = WAL')
      this.database.pragma('foreign_keys = ON')
      this.database.exec(`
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
      this.database.prepare(`UPDATE observation_records SET outcome = 'interrupted', ended_at = ?,
        error_code = 'process_interrupted', error_message = 'The process exited before this call completed.'
        WHERE record_kind = 'span' AND outcome = 'running'`).run(new Date().toISOString())
      try {
        this.prune(true)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        process.stderr.write(`Observation startup prune skipped: ${message}\n`)
      }
    } finally {
      // A synchronous wait would deadlock Main while Knex owns a write transaction.
      this.database.pragma('busy_timeout = 0')
    }
    if (process.platform !== 'win32') chmodSync(this.databasePath, 0o600)
  }

  interruptOpenSpans(pluginId?: string, code = 'process_interrupted', message = 'The process exited before this call completed.') {
    for (const [spanId, owner] of this.spanIds) if (!pluginId || owner.pluginId === pluginId) this.spanIds.delete(spanId)
    this.enqueue(() => {
      this.database.prepare(`UPDATE observation_records SET outcome = 'interrupted', ended_at = ?,
        error_code = ?, error_message = ? WHERE record_kind = 'span' AND outcome = 'running'
        AND (? IS NULL OR plugin_id = ?)`)
        .run(new Date().toISOString(), code, message, pluginId || null, pluginId || null)
    })
  }

  private enqueue(write: () => void) {
    this.pendingWrites.push(write)
    this.drain()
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
  private prune(drainAll = false) {
    const cutoff = new Date(Date.now() - this.diagnosticRetentionDays * 86_400_000).toISOString()
    let deletedTotal = 0
    if (drainAll) {
      deletedTotal += this.database.prepare(`
        WITH RECURSIVE expired(id, span_id, parent_span_id) AS MATERIALIZED (
          SELECT id, span_id, parent_span_id FROM observation_records
          WHERE visibility = 'technical' AND timestamp < ? AND outcome != 'running'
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
      `).run(cutoff).changes
    } else {
      deletedTotal += this.database.prepare(`
        WITH RECURSIVE expired(id, span_id, parent_span_id) AS MATERIALIZED (
          SELECT id, span_id, parent_span_id FROM observation_records
          WHERE visibility = 'technical' AND timestamp < ? AND outcome != 'running'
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
      `).run(cutoff, this.pruneBatchSize).changes
    }

    if (this.maxTechnicalRows >= 0) {
      const countRow = this.database
        .prepare(`SELECT COUNT(*) AS total FROM observation_records WHERE visibility = 'technical'`)
        .get()
      const technicalTotal = typeof countRow?.total === 'number' ? countRow.total : 0
      const excess = technicalTotal - this.maxTechnicalRows
      if (excess > 0) {
        const overflowLimit = drainAll ? excess : Math.min(excess, this.pruneBatchSize)
        deletedTotal += this.database.prepare(`
          WITH RECURSIVE overflow(id, span_id, parent_span_id) AS MATERIALIZED (
            SELECT id, span_id, parent_span_id FROM observation_records
            WHERE visibility = 'technical' AND outcome != 'running'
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
        `).run(overflowLimit).changes
      }
    }

    if (drainAll) {
      const freelistBytes = this.readPragmaNumber('freelist_count') * this.readPragmaNumber('page_size')
      const autoVacuumMode = this.readPragmaNumber('auto_vacuum')
      if (autoVacuumMode === 0 && (deletedTotal >= this.pruneBatchSize || freelistBytes >= vacuumFreelistThresholdBytes)) {
        // 历史旧库一次性切换为 INCREMENTAL 并压缩回收磁盘页，仅在积压清理或空页较多时触发。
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

  private drain() {
    while (this.pendingWrites.length) {
      try {
        this.pendingWrites[0]!()
        this.pendingWrites.shift()
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'SQLITE_BUSY') {
          if (!this.retryTimer) this.retryTimer = setTimeout(() => { this.retryTimer = null; this.drain() }, 10)
          return
        }
        this.pendingWrites.shift()
        this.writeError = error instanceof Error ? error : new Error(String(error))
        process.stderr.write(`Observation write failed: ${this.writeError.stack || this.writeError.message}\n`)
      }
    }
    if (this.flushWaiters.length) {
      const error = this.writeError
      this.writeError = null
      for (const waiter of this.flushWaiters.splice(0)) error ? waiter.reject(error) : waiter.resolve()
    }
  }

  async flush() {
    this.flushErrorThrottleSummaries(true)
    if (!this.pendingWrites.length) {
      if (this.writeError) { const error = this.writeError; this.writeError = null; throw error }
      return
    }
    await new Promise<void>((resolve, reject) => {
      const waiter = { resolve: () => { clearTimeout(timer); resolve() },
        reject: (error: Error) => { clearTimeout(timer); reject(error) } }
      const timer = setTimeout(() => {
        const index = this.flushWaiters.indexOf(waiter)
        if (index >= 0) this.flushWaiters.splice(index, 1)
        reject(new Error('Observation storage remained busy for 5 seconds.'))
      }, 5_000)
      this.flushWaiters.push(waiter)
    })
  }

  private errorThrottleKey(input: DiagnosticInput): string {
    return `${input.plugin_id || ''}\0${input.operation || input.event}\0${input.error_code || ''}\0${input.message}`
  }

  private scheduleErrorThrottleTimer() {
    if (this.errorThrottleTimer || this.errorThrottleWindowMs <= 0) return
    const now = Date.now()
    let earliestExpiry = Number.POSITIVE_INFINITY
    for (const entry of this.errorThrottleMap.values()) {
      const expiry = entry.windowStartMs + this.errorThrottleWindowMs
      if (expiry < earliestExpiry) earliestExpiry = expiry
    }
    if (!Number.isFinite(earliestExpiry)) return
    const delayMs = Math.max(10, earliestExpiry - now)
    this.errorThrottleTimer = setTimeout(() => {
      this.errorThrottleTimer = null
      this.flushErrorThrottleSummaries(false)
      this.scheduleErrorThrottleTimer()
    }, delayMs)
    this.errorThrottleTimer.unref?.()
  }

  private enqueueThrottleSummary(entry: ErrorThrottleEntry) {
    const timestamp = entry.lastSuppressedAt || new Date().toISOString()
    const details = {
      ...(entry.input.details ?? {}),
      repeat_count: entry.suppressedCount,
      suppressed_window_ms: this.errorThrottleWindowMs,
      ...(entry.firstSuppressedAt ? { first_suppressed_at: entry.firstSuppressedAt } : {}),
      ...(entry.lastSuppressedAt ? { last_suppressed_at: entry.lastSuppressedAt } : {}),
    }
    this.enqueueEventRecord({
      ...entry.input,
      error_stack: undefined,
      details,
    }, timestamp)
  }

  private flushErrorThrottleSummaries(forceAll: boolean) {
    const now = Date.now()
    for (const [key, entry] of this.errorThrottleMap) {
      const expired = now - entry.windowStartMs >= this.errorThrottleWindowMs
      if (!forceAll && !expired) continue
      if (entry.suppressedCount > 0) {
        this.enqueueThrottleSummary(entry)
        entry.suppressedCount = 0
        entry.firstSuppressedAt = null
        entry.lastSuppressedAt = null
      }
      if (expired) {
        this.errorThrottleMap.delete(key)
      }
    }
  }

  private enqueueEventRecord(input: DiagnosticInput, timestamp = new Date().toISOString()): DiagnosticRecord {
    const event: DiagnosticRecord = {
      schema_version: 1, event_id: randomUUID(), session_id: this.sessionId,
      timestamp, ...input,
    }
    const isSpan = Boolean(input.span_id && input.phase)
    const outcome = input.phase === 'started' ? 'running'
      : input.phase === 'failed' || input.level === 'error' || input.level === 'fatal' ? 'failed' : 'allowed'
    const source = input.plugin_id ? 'plugin' : 'system'
    const visibility = isSpan && ['capability.invoke', 'capability.execute', 'local_api.request'].includes(input.event)
      && input.details?.activity_visibility !== 'technical' ? 'activity' : 'technical'
    const category = input.plugin_id ? 'capabilities' : 'system'
    const values = {
      id: event.event_id, timestamp: event.timestamp, ended_at: input.phase && input.phase !== 'started' ? event.timestamp : null,
      source, operation: input.operation || input.event, category, capability: null, method: null, risk: 'read',
      task_id: null, run_id: null, request_id: input.request_id || null, approval_id: null,
      error_code: input.error_code || null, grant_id: null, relative_path: null, outcome,
      summary: input.plugin_id ? `${input.plugin_id} · ${input.operation || input.event}` : input.message,
      metadata: null, record_kind: isSpan ? 'span' : 'event', visibility,
      trace_id: input.trace_id || null, span_id: input.span_id || null,
      parent_span_id: input.parent_span_id || null, level: input.level,
      component: input.source, plugin_id: input.plugin_id || null, plugin_version: input.plugin_version || null,
      duration_ms: input.duration_ms ?? null, event_name: input.event, error_message: input.phase === 'failed' ? input.message : null,
      error_name: input.error_name || null,
      error_stack: input.error_stack || null, diagnostic_details: input.details ? JSON.stringify(input.details) : null,
      session_id: this.sessionId, evidence_origin: input.evidence_origin || 'host',
    }
    if (isSpan && input.phase === 'started') this.spanIds.set(input.span_id!, { eventId: event.event_id, pluginId: input.plugin_id })
    const originalId = isSpan && input.phase !== 'started' ? this.spanIds.get(input.span_id!)?.eventId : undefined
    this.enqueue(() => {
      if (isSpan && input.phase !== 'started') {
        const existing = this.database.prepare('SELECT id FROM observation_records WHERE span_id = ?').get(input.span_id!)
        if (existing) {
          this.database.prepare(`UPDATE observation_records SET ended_at = ?, outcome = ?, duration_ms = ?,
            error_code = ?, error_message = ?, error_name = ?, error_stack = ?, diagnostic_details = ?, level = ?
            WHERE span_id = ? AND outcome = 'running'`)
            .run(event.timestamp, outcome, input.duration_ms ?? null, input.error_code || null,
              input.phase === 'failed' ? input.message : null, input.error_name || null,
              input.error_stack || null, values.diagnostic_details, input.level, input.span_id!)
          this.spanIds.delete(input.span_id!)
          return
        }
      }
      const columns = Object.keys(values)
      this.database.prepare(`INSERT INTO observation_records (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
        .run(...Object.values(values))
      if (++this.insertsSincePrune >= 500) {
        this.insertsSincePrune = 0
        this.prune()
      }
    })
    return originalId ? { ...event, event_id: originalId } : event
  }

  record(input: DiagnosticInput): DiagnosticRecord {
    const isSpan = Boolean(input.span_id && input.phase)
    const isError = input.phase === 'failed' || input.level === 'error' || input.level === 'fatal'
    const hasOpenSpan = Boolean(isSpan && input.phase !== 'started' && input.span_id && this.spanIds.has(input.span_id))

    if (isError && this.errorThrottleWindowMs > 0) {
      const nowMs = Date.now()
      const key = this.errorThrottleKey(input)
      const existing = this.errorThrottleMap.get(key)
      if (existing && nowMs - existing.windowStartMs < this.errorThrottleWindowMs) {
        if (hasOpenSpan) {
          // 已有 started 跨度时仍闭合该 span，但剥离重复的完整堆栈以消除写放大。
          return this.enqueueEventRecord({ ...input, error_stack: undefined })
        }
        const nowIso = new Date(nowMs).toISOString()
        existing.lastSeenMs = nowMs
        existing.suppressedCount += 1
        existing.firstSuppressedAt ??= nowIso
        existing.lastSuppressedAt = nowIso
        this.scheduleErrorThrottleTimer()
        return {
          schema_version: 1,
          event_id: randomUUID(),
          session_id: this.sessionId,
          timestamp: nowIso,
          ...input,
        }
      }
      if (existing) {
        if (existing.suppressedCount > 0) this.enqueueThrottleSummary(existing)
        this.errorThrottleMap.delete(key)
      }
      if (this.errorThrottleMap.size >= maxThrottleKeys) {
        const oldestKey = this.errorThrottleMap.keys().next().value
        if (oldestKey !== undefined) {
          const oldest = this.errorThrottleMap.get(oldestKey)
          if (oldest && oldest.suppressedCount > 0) this.enqueueThrottleSummary(oldest)
          this.errorThrottleMap.delete(oldestKey)
        }
      }
      this.errorThrottleMap.set(key, {
        key,
        input,
        windowStartMs: nowMs,
        lastSeenMs: nowMs,
        suppressedCount: 0,
        firstSuppressedAt: null,
        lastSuppressedAt: null,
      })
      this.scheduleErrorThrottleTimer()
    }

    return this.enqueueEventRecord(input)
  }

  async close() {
    if (this.errorThrottleTimer) {
      clearTimeout(this.errorThrottleTimer)
      this.errorThrottleTimer = null
    }
    await this.flush()
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.database.close()
  }
}

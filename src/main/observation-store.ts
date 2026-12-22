import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type {
  AuditEntry,
  AuditPage,
  AuditQueryInput,
  UsageSummary,
} from '../shared/contracts'
import {
  observationDatabaseFileName,
  seedDatabaseFileName,
  type DiagnosticsCursor,
  type LegacyMigrationResult,
  type ObservationEngineOptions,
  type ObservationWorkerData,
  type ObservationWorkerIncomingMessage,
  type ObservationWorkerResponse,
  type PreparedRecordWrite,
} from './observation-engine'

export {
  observationDatabaseFileName,
  seedDatabaseFileName,
  type DiagnosticsCursor,
  type LegacyMigrationResult,
}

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
  Partial<
    Pick<
      DiagnosticRecord,
      | 'plugin_id'
      | 'plugin_version'
      | 'request_id'
      | 'operation'
      | 'trace_id'
      | 'span_id'
      | 'parent_span_id'
      | 'phase'
      | 'duration_ms'
      | 'error_code'
      | 'error_name'
      | 'error_stack'
      | 'details'
    >
  > & { evidence_origin?: 'host' | 'plugin' }

export type ObservationStoreOptions = ObservationEngineOptions & {
  errorThrottleWindowMs?: number
  maxOpenSpanIds?: number
}

const defaultErrorThrottleWindowMs = 60_000
const maxThrottleKeys = 500
const defaultMaxOpenSpanIds = 10_000
const defaultRpcTimeoutMs = 30_000
const historyRpcTimeoutMs = 120_000
const closeRpcTimeoutMs = 5_000
const maxWorkerRestarts = 3

type ErrorThrottleEntry = {
  key: string
  input: DiagnosticInput
  windowStartMs: number
  lastSeenMs: number
  suppressedCount: number
  firstSuppressedAt: string | null
  lastSuppressedAt: string | null
}

type PendingRequest = {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout | null
}

let cachedSourceWorkerBundle: string | null = null

function createObservationWorker(workerData: ObservationWorkerData): Worker {
  const compiledWorkerPath = join(__dirname, 'observation-worker.js')
  if (existsSync(compiledWorkerPath)) {
    return new Worker(compiledWorkerPath, { workerData })
  }
  const sourceWorkerPath = join(__dirname, 'observation-worker.ts')
  if (!cachedSourceWorkerBundle) {
    // Vitest imports TypeScript sources directly without emitting JS; bundle once into CJS for worker_threads.
    const esbuild = require('esbuild') as typeof import('esbuild')
    const built = esbuild.buildSync({
      entryPoints: [sourceWorkerPath],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      external: ['better-sqlite3'],
      write: false,
    })
    const output = built.outputFiles[0]
    if (!output) throw new Error('Failed to bundle observation-worker.ts for worker_threads.')
    cachedSourceWorkerBundle = output.text
  }
  return new Worker(cachedSourceWorkerBundle, {
    eval: true,
    workerData: {
      ...workerData,
      sqliteModulePath: require.resolve('better-sqlite3'),
    },
  })
}

export function errorDetails(error: unknown): Pick<DiagnosticInput, 'message' | 'error_name' | 'error_stack'> {
  if (error instanceof Error) {
    return {
      message: error.message,
      error_name: error.name,
      ...(error.stack ? { error_stack: error.stack } : {}),
    }
  }
  return { message: String(error) }
}

/**
 * Non-blocking Main-process facade for the standalone observations database (`*.observations.sqlite3`).
 * All SQLite I/O, retention pruning, and compaction execute inside a dedicated `worker_threads` worker.
 */
export class ObservationStore {
  readonly sessionId = randomUUID()
  readonly databasePath: string
  readonly legacyDatabasePath: string
  private readonly engineOptions: ObservationEngineOptions
  private readonly spanIds = new Map<string, { eventId: string; pluginId?: string }>()
  private readonly errorThrottleMap = new Map<string, ErrorThrottleEntry>()
  private readonly errorThrottleWindowMs: number
  private readonly maxOpenSpanIds: number
  private readonly pendingRequests = new Map<number, PendingRequest>()
  private worker: Worker | null = null
  private workerExitWaiter: Promise<void> = Promise.resolve()
  private resolveWorkerExit: (() => void) | null = null
  private errorThrottleTimer: NodeJS.Timeout | null = null
  private readonly errorListeners = new Set<(record: DiagnosticRecord) => void>()
  private nextRequestId = 1
  private restartCount = 0
  private closed = false
  private closePromise: Promise<void> | null = null

  constructor(userDataPath: string, appName: string, options: ObservationStoreOptions = {}) {
    this.errorThrottleWindowMs = Math.max(0, options.errorThrottleWindowMs ?? defaultErrorThrottleWindowMs)
    this.maxOpenSpanIds = Math.max(1, options.maxOpenSpanIds ?? defaultMaxOpenSpanIds)
    this.engineOptions = {
      ...(options.diagnosticRetentionDays !== undefined ? { diagnosticRetentionDays: options.diagnosticRetentionDays } : {}),
      ...(options.maxTechnicalRows !== undefined ? { maxTechnicalRows: options.maxTechnicalRows } : {}),
      ...(options.pruneBatchSize !== undefined ? { pruneBatchSize: options.pruneBatchSize } : {}),
      ...(options.startupBusyTimeoutMs !== undefined ? { startupBusyTimeoutMs: options.startupBusyTimeoutMs } : {}),
    }
    this.databasePath = join(userDataPath, observationDatabaseFileName(appName))
    this.legacyDatabasePath = join(userDataPath, seedDatabaseFileName(appName))
    this.startWorker()
  }

  private startWorker() {
    if (this.closed) return
    const worker = createObservationWorker({
      databasePath: this.databasePath,
      legacyDatabasePath: this.legacyDatabasePath,
      options: this.engineOptions,
    })
    this.worker = worker
    this.workerExitWaiter = new Promise<void>((resolve) => {
      this.resolveWorkerExit = resolve
    })

    worker.on('message', (raw: unknown) => {
      if (!raw || typeof raw !== 'object') return
      const response = raw as ObservationWorkerResponse
      if (response.type !== 'response') return
      const pending = this.pendingRequests.get(response.requestId)
      if (!pending) return
      this.pendingRequests.delete(response.requestId)
      if (pending.timer) clearTimeout(pending.timer)
      if (response.ok) {
        pending.resolve(response.result)
      } else {
        const error = Object.assign(new Error(response.error || 'Observation worker request failed.'), {
          ...(response.code ? { code: response.code } : {}),
        })
        pending.reject(error)
      }
    })

    worker.on('error', (error) => {
      const message = error instanceof Error ? error.stack || error.message : String(error)
      process.stderr.write(`Observation worker error: ${message}\n`)
      this.rejectPendingRequests(error instanceof Error ? error : new Error(String(error)))
    })

    worker.on('exit', (code) => {
      if (this.worker === worker) {
        this.worker = null
      }
      this.resolveWorkerExit?.()
      this.resolveWorkerExit = null
      if (!this.closed) {
        this.rejectPendingRequests(new Error(`Observation worker exited unexpectedly with code ${code}.`))
        if (this.restartCount < maxWorkerRestarts) {
          this.restartCount += 1
          process.stderr.write(
            `Observation worker exited unexpectedly (code ${code}); restarting (${this.restartCount}/${maxWorkerRestarts}).\n`,
          )
          this.startWorker()
        }
      }
    })
  }

  private rejectPendingRequests(error: Error) {
    for (const [requestId, pending] of this.pendingRequests) {
      this.pendingRequests.delete(requestId)
      if (pending.timer) clearTimeout(pending.timer)
      pending.reject(error)
    }
  }

  private ensureWorker(): Worker {
    if (this.closed) throw new Error('Observation store is closed.')
    if (!this.worker) this.startWorker()
    if (!this.worker) throw new Error('Observation worker is unavailable.')
    return this.worker
  }

  private postOneWay(message: ObservationWorkerIncomingMessage) {
    if (this.closed) return
    try {
      this.ensureWorker().postMessage(message)
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      process.stderr.write(`Observation postMessage failed: ${detail}\n`)
    }
  }

  private callWorker<T>(
    createMessage: (requestId: number) => ObservationWorkerIncomingMessage,
    timeoutMs = defaultRpcTimeoutMs,
  ): Promise<T> {
    const worker = this.ensureWorker()
    const requestId = this.nextRequestId++
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!this.pendingRequests.delete(requestId)) return
        reject(new Error(`Observation storage request timed out after ${timeoutMs}ms.`))
      }, timeoutMs)
      timer.unref?.()
      this.pendingRequests.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      })
      try {
        worker.postMessage(createMessage(requestId))
      } catch (error) {
        this.pendingRequests.delete(requestId)
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  interruptOpenSpans(
    pluginId?: string,
    code = 'process_interrupted',
    message = 'The process exited before this call completed.',
  ) {
    for (const [spanId, owner] of this.spanIds) if (!pluginId || owner.pluginId === pluginId) this.spanIds.delete(spanId)
    this.postOneWay({
      type: 'interrupt_open_spans',
      ...(pluginId ? { pluginId } : {}),
      code,
      message,
    })
  }

  async flush() {
    this.flushErrorThrottleSummaries(true)
    if (this.closed) return
    await this.callWorker<void>((requestId) => ({ type: 'flush', requestId }), defaultRpcTimeoutMs)
  }

  async waitForLegacyMigration(): Promise<LegacyMigrationResult> {
    if (this.closed) return { status: 'failed', hadLegacyTable: false, copiedRows: 0, error: 'Observation store is closed.' }
    return await this.callWorker<LegacyMigrationResult>(
      (requestId) => ({ type: 'wait_legacy_migration', requestId }),
      historyRpcTimeoutMs,
    )
  }

  async loadRecentAudit(limit = 50): Promise<AuditEntry[]> {
    return await this.callWorker<AuditEntry[]>((requestId) => ({
      type: 'load_recent_audit',
      requestId,
      limit,
    }))
  }

  async addAudit(input: Omit<AuditEntry, 'id' | 'timestamp'>): Promise<AuditEntry> {
    return await this.callWorker<AuditEntry>((requestId) => ({
      type: 'add_audit',
      requestId,
      input,
    }))
  }

  async clearAudit(): Promise<void> {
    this.flushErrorThrottleSummaries(true)
    await this.callWorker<void>(
      (requestId) => ({
        type: 'clear_audit',
        requestId,
      }),
      historyRpcTimeoutMs,
    )
  }

  async queryAudit(input: AuditQueryInput = {}): Promise<AuditPage> {
    this.flushErrorThrottleSummaries(true)
    return await this.callWorker<AuditPage>(
      (requestId) => ({
        type: 'query_audit',
        requestId,
        input,
      }),
      historyRpcTimeoutMs,
    )
  }

  async queryUsage(): Promise<UsageSummary> {
    return await this.callWorker<UsageSummary>(
      (requestId) => ({
        type: 'query_usage',
        requestId,
      }),
      historyRpcTimeoutMs,
    )
  }

  async countAuditForDiagnostics(startAt: string, endAt: string): Promise<number> {
    this.flushErrorThrottleSummaries(true)
    return await this.callWorker<number>(
      (requestId) => ({
        type: 'count_diagnostics',
        requestId,
        startAt,
        endAt,
      }),
      historyRpcTimeoutMs,
    )
  }

  async fetchAuditForDiagnosticsPage(
    startAt: string,
    endAt: string,
    cursor?: DiagnosticsCursor | null,
    limit = 500,
  ): Promise<{ entries: AuditEntry[]; nextCursor: DiagnosticsCursor | null; hasMore: boolean }> {
    return await this.callWorker(
      (requestId) => ({
        type: 'fetch_diagnostics_page',
        requestId,
        startAt,
        endAt,
        cursor,
        limit,
      }),
      historyRpcTimeoutMs,
    )
  }

  private errorThrottleKey(input: DiagnosticInput): string {
    return `${input.plugin_id || ''}\0${input.operation || input.event}\0${input.error_code || ''}\0${input.message}`
  }

  private scheduleErrorThrottleTimer() {
    if (this.closed || this.errorThrottleTimer || this.errorThrottleWindowMs <= 0) return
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
    this.enqueueEventRecord(
      {
        ...entry.input,
        error_stack: undefined,
        details,
      },
      timestamp,
    )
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

  onError(listener: (record: DiagnosticRecord) => void): () => void {
    this.errorListeners.add(listener)
    return () => {
      this.errorListeners.delete(listener)
    }
  }

  private enqueueEventRecord(input: DiagnosticInput, timestamp = new Date().toISOString()): DiagnosticRecord {
    const event: DiagnosticRecord = {
      schema_version: 1,
      event_id: randomUUID(),
      session_id: this.sessionId,
      timestamp,
      ...input,
    }
    const isSpan = Boolean(input.span_id && input.phase)
    const outcome: PreparedRecordWrite['outcome'] =
      input.phase === 'started'
        ? 'running'
        : input.phase === 'failed' || input.level === 'error' || input.level === 'fatal'
          ? 'failed'
          : 'allowed'
    const source = input.plugin_id ? 'plugin' : 'system'
    const visibility =
      isSpan &&
      ['capability.invoke', 'capability.execute', 'local_api.request'].includes(input.event) &&
      input.details?.activity_visibility !== 'technical'
        ? 'activity'
        : 'technical'
    const category = input.plugin_id ? 'capabilities' : 'system'
    const diagnosticDetails = input.details ? JSON.stringify(input.details) : null
    const values: Record<string, string | number | null> = {
      id: event.event_id,
      timestamp: event.timestamp,
      ended_at: input.phase && input.phase !== 'started' ? event.timestamp : null,
      source,
      operation: input.operation || input.event,
      category,
      capability: null,
      method: null,
      risk: 'read',
      task_id: null,
      run_id: null,
      request_id: input.request_id || null,
      approval_id: null,
      error_code: input.error_code || null,
      grant_id: null,
      relative_path: null,
      outcome,
      summary: input.plugin_id ? `${input.plugin_id} · ${input.operation || input.event}` : input.message,
      metadata: null,
      record_kind: isSpan ? 'span' : 'event',
      visibility,
      trace_id: input.trace_id || null,
      span_id: input.span_id || null,
      parent_span_id: input.parent_span_id || null,
      level: input.level,
      component: input.source,
      plugin_id: input.plugin_id || null,
      plugin_version: input.plugin_version || null,
      duration_ms: input.duration_ms ?? null,
      event_name: input.event,
      error_message: input.phase === 'failed' ? input.message : null,
      error_name: input.error_name || null,
      error_stack: input.error_stack || null,
      diagnostic_details: diagnosticDetails,
      session_id: this.sessionId,
      evidence_origin: input.evidence_origin || 'host',
    }
    if (isSpan && input.phase === 'started') {
      if (this.spanIds.size >= this.maxOpenSpanIds && !this.spanIds.has(input.span_id!)) {
        const oldestSpanId = this.spanIds.keys().next().value
        if (oldestSpanId !== undefined) this.spanIds.delete(oldestSpanId)
      }
      this.spanIds.set(input.span_id!, { eventId: event.event_id, pluginId: input.plugin_id })
    }
    const originalId = isSpan && input.phase !== 'started' ? this.spanIds.get(input.span_id!)?.eventId : undefined
    if (isSpan && input.phase !== 'started' && input.span_id) {
      this.spanIds.delete(input.span_id)
    }

    const payload: PreparedRecordWrite = {
      values,
      isSpanFinish: Boolean(isSpan && input.phase !== 'started'),
      ...(input.span_id ? { spanId: input.span_id } : {}),
      outcome,
      durationMs: input.duration_ms ?? null,
      errorCode: input.error_code || null,
      errorMessage: input.phase === 'failed' ? input.message : null,
      errorName: input.error_name || null,
      errorStack: input.error_stack || null,
      diagnosticDetails,
      level: input.level,
      timestamp: event.timestamp,
    }
    this.postOneWay({ type: 'record', payload })
    const result = originalId ? { ...event, event_id: originalId } : event
    if (result.level === 'error' || result.level === 'fatal') {
      for (const listener of this.errorListeners) {
        try {
          listener(result)
        } catch {
          // Listeners must never disrupt diagnostic persistence.
        }
      }
    }
    return result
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

  async close(): Promise<void> {
    if (this.closePromise) return await this.closePromise
    this.closePromise = this.performClose()
    return await this.closePromise
  }

  private async performClose(): Promise<void> {
    if (this.errorThrottleTimer) {
      clearTimeout(this.errorThrottleTimer)
      this.errorThrottleTimer = null
    }
    if (!this.closed) {
      this.flushErrorThrottleSummaries(true)
    }
    const worker = this.worker
    const exitWaiter = this.workerExitWaiter
    this.closed = true
    if (!worker) return

    const requestId = this.nextRequestId++
    const closeAck = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(requestId)
        reject(new Error('Observation worker close timed out.'))
      }, closeRpcTimeoutMs)
      timer.unref?.()
      this.pendingRequests.set(requestId, {
        resolve: () => resolve(),
        reject,
        timer,
      })
      try {
        worker.postMessage({ type: 'close', requestId } satisfies ObservationWorkerIncomingMessage)
      } catch (error) {
        this.pendingRequests.delete(requestId)
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })

    try {
      await closeAck
      await Promise.race([
        exitWaiter,
        new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1_000)
          timer.unref?.()
        }),
      ])
    } catch {
      await worker.terminate().catch(() => undefined)
    } finally {
      this.rejectPendingRequests(new Error('Observation store closed.'))
      if (this.worker === worker) this.worker = null
    }
  }
}

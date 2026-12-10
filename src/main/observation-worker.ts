import { parentPort, workerData } from 'node:worker_threads'
import {
  ObservationDatabaseEngine,
  type ObservationWorkerData,
  type ObservationWorkerIncomingMessage,
  type ObservationWorkerResponse,
} from './observation-engine'

const port = parentPort
if (!port) {
  throw new Error('observation-worker must be executed inside a Node worker thread.')
}

const data = workerData as ObservationWorkerData
const engine = new ObservationDatabaseEngine(
  data.databasePath,
  data.legacyDatabasePath,
  data.options,
  data.sqliteModulePath,
)

const maintenanceIntervalMs = 10 * 60_000
const maxQueuedTechnicalRecords = 20_000

const immediateQueue: ObservationWorkerIncomingMessage[] = []
const deferredQueue: ObservationWorkerIncomingMessage[] = []

let queuedTechnicalRecords = 0
let droppedTechnicalRecords = 0
let retryTimer: NodeJS.Timeout | null = null
let startupTimer: NodeJS.Immediate | null = null
let lastWriteError: Error | null = null
let shuttingDown = false
let closed = false

const maintenanceTimer = setInterval(() => {
  if (shuttingDown || closed) return
  try {
    engine.maintenanceTick()
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`Observation maintenance skipped: ${message}\n`)
  }
}, maintenanceIntervalMs)
maintenanceTimer.unref?.()

function isSqliteBusy(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false
  const code = (error as { code?: unknown }).code
  return code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED'
}

function isImmediateMessage(message: ObservationWorkerIncomingMessage): boolean {
  switch (message.type) {
    case 'record':
    case 'interrupt_open_spans':
    case 'add_audit':
    case 'load_recent_audit':
    case 'flush':
    case 'close':
      return true
    default:
      return false
  }
}

function isDroppableTechnicalRecord(message: ObservationWorkerIncomingMessage): boolean {
  return (
    message.type === 'record' &&
    !message.payload.isSpanFinish &&
    message.payload.values.visibility === 'technical'
  )
}

function sendResponse(response: ObservationWorkerResponse) {
  port!.postMessage(response)
}

function rejectDeferredQueue(reason: string) {
  while (deferredQueue.length) {
    const item = deferredQueue.shift()!
    if ('requestId' in item) {
      sendResponse({
        type: 'response',
        requestId: item.requestId,
        ok: false,
        error: reason,
      })
    }
  }
}

function performClose(requestId: number) {
  if (closed) {
    sendResponse({ type: 'response', requestId, ok: true })
    return
  }
  closed = true
  shuttingDown = true
  clearInterval(maintenanceTimer)
  if (retryTimer) {
    clearTimeout(retryTimer)
    retryTimer = null
  }
  if (startupTimer) {
    clearImmediate(startupTimer)
    startupTimer = null
  }
  rejectDeferredQueue('Observation worker closed.')
  engine.close()
  sendResponse({ type: 'response', requestId, ok: true })
  port!.close()
}

function executeMessage(message: ObservationWorkerIncomingMessage): void {
  switch (message.type) {
    case 'record': {
      engine.recordPrepared(message.payload)
      return
    }
    case 'interrupt_open_spans': {
      engine.interruptOpenSpans(message.pluginId, message.code, message.message)
      return
    }
    case 'flush': {
      if (lastWriteError) {
        const error = lastWriteError
        lastWriteError = null
        throw error
      }
      sendResponse({ type: 'response', requestId: message.requestId, ok: true })
      return
    }
    case 'wait_legacy_migration': {
      sendResponse({
        type: 'response',
        requestId: message.requestId,
        ok: true,
        result: engine.getLegacyMigrationStatus(),
      })
      return
    }
    case 'load_recent_audit': {
      sendResponse({
        type: 'response',
        requestId: message.requestId,
        ok: true,
        result: engine.loadRecentAudit(message.limit),
      })
      return
    }
    case 'add_audit': {
      sendResponse({
        type: 'response',
        requestId: message.requestId,
        ok: true,
        result: engine.addAudit(message.input),
      })
      return
    }
    case 'clear_audit': {
      engine.clearAudit()
      sendResponse({ type: 'response', requestId: message.requestId, ok: true })
      return
    }
    case 'query_audit': {
      sendResponse({
        type: 'response',
        requestId: message.requestId,
        ok: true,
        result: engine.queryAudit(message.input),
      })
      return
    }
    case 'query_usage': {
      sendResponse({
        type: 'response',
        requestId: message.requestId,
        ok: true,
        result: engine.queryUsage(),
      })
      return
    }
    case 'count_diagnostics': {
      sendResponse({
        type: 'response',
        requestId: message.requestId,
        ok: true,
        result: engine.countAuditForDiagnostics(message.startAt, message.endAt),
      })
      return
    }
    case 'fetch_diagnostics_page': {
      sendResponse({
        type: 'response',
        requestId: message.requestId,
        ok: true,
        result: engine.fetchAuditForDiagnosticsPage(
          message.startAt,
          message.endAt,
          message.cursor,
          message.limit,
        ),
      })
      return
    }
    case 'close': {
      performClose(message.requestId)
      return
    }
  }
}

function shiftFromImmediate(): ObservationWorkerIncomingMessage | undefined {
  const removed = immediateQueue.shift()
  if (removed && isDroppableTechnicalRecord(removed)) {
    queuedTechnicalRecords = Math.max(0, queuedTechnicalRecords - 1)
  }
  return removed
}

function drainSingleQueue(target: ObservationWorkerIncomingMessage[], isImmediate: boolean): boolean {
  while (target.length) {
    if (closed) return true
    const current = target[0]!
    try {
      executeMessage(current)
      if (isImmediate) shiftFromImmediate()
      else target.shift()
    } catch (error) {
      if (isSqliteBusy(error) && !shuttingDown) {
        if (!retryTimer) {
          retryTimer = setTimeout(() => {
            retryTimer = null
            drainQueues()
          }, 10)
        }
        return false
      }
      if (isImmediate) shiftFromImmediate()
      else target.shift()
      const err = error instanceof Error ? error : new Error(String(error))
      if ('requestId' in current) {
        const code =
          error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
            ? error.code
            : undefined
        sendResponse({
          type: 'response',
          requestId: current.requestId,
          ok: false,
          error: err.message,
          ...(code ? { code } : {}),
        })
      } else {
        lastWriteError = err
        process.stderr.write(`Observation write failed: ${err.stack || err.message}\n`)
      }
    }
  }
  return true
}

function scheduleStartupStep() {
  if (startupTimer || shuttingDown || closed || !engine.hasPendingStartupWork()) return
  startupTimer = setImmediate(driveStartupWork)
}

function drainQueues() {
  if (retryTimer || closed) return
  if (!drainSingleQueue(immediateQueue, true)) return
  if (closed) return
  if (shuttingDown) {
    rejectDeferredQueue('Observation worker closed.')
    return
  }
  if (engine.hasPendingStartupWork()) {
    scheduleStartupStep()
    return
  }
  drainSingleQueue(deferredQueue, false)
}

function driveStartupWork() {
  startupTimer = null
  if (shuttingDown || closed) return
  if (!drainSingleQueue(immediateQueue, true)) return
  if (shuttingDown || closed) return
  if (engine.hasPendingStartupWork()) {
    try {
      engine.stepStartupWork()
    } catch (error) {
      const message = error instanceof Error ? error.stack || error.message : String(error)
      process.stderr.write(`Observation startup step failed: ${message}\n`)
    }
  }
  drainQueues()
}

port.on('message', (message: ObservationWorkerIncomingMessage) => {
  if (closed) return
  if (message.type === 'close') {
    shuttingDown = true
    if (startupTimer) {
      clearImmediate(startupTimer)
      startupTimer = null
    }
    rejectDeferredQueue('Observation worker closed.')
    if (retryTimer) {
      // Clear blocked SQLITE_BUSY retries on shutdown so close completes immediately without hanging.
      clearTimeout(retryTimer)
      retryTimer = null
      immediateQueue.length = 0
      queuedTechnicalRecords = 0
    }
    immediateQueue.push(message)
    drainQueues()
    return
  }
  if (shuttingDown) {
    if ('requestId' in message) {
      sendResponse({
        type: 'response',
        requestId: message.requestId,
        ok: false,
        error: 'Observation worker closed.',
      })
    }
    return
  }
  if (isImmediateMessage(message)) {
    if (isDroppableTechnicalRecord(message)) {
      if (queuedTechnicalRecords >= maxQueuedTechnicalRecords) {
        droppedTechnicalRecords += 1
        if (droppedTechnicalRecords === 1 || droppedTechnicalRecords % 1000 === 0) {
          process.stderr.write(
            `Observation worker queue saturated (${maxQueuedTechnicalRecords}); dropped ${droppedTechnicalRecords} technical diagnostic records.\n`,
          )
        }
        return
      }
      queuedTechnicalRecords += 1
    }
    immediateQueue.push(message)
    drainQueues()
    return
  }
  deferredQueue.push(message)
  if (!engine.hasPendingStartupWork()) {
    drainQueues()
  } else {
    scheduleStartupStep()
  }
})

if (engine.hasPendingStartupWork()) {
  scheduleStartupStep()
}

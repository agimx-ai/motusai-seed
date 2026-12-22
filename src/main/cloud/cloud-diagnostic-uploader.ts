import { createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream, createWriteStream, type Stats } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { arch, release, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable, type Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import * as archiverModule from 'archiver'
import type { AuditEntry, TerminalLogUploadProgress, TerminalLogUploadResult } from '../../shared/contracts'
import { snapshotDiagnosticJsonl } from './diagnostic-jsonl'

type UploadSession = { upload_id: string; status: 'uploading' | 'completed' | 'aborted'; part_size: number; part_count: number; missing_parts: number[] }
type Pending = {
  accountId: string
  days: number
  includeLatestRecording?: boolean
  createdAt: string
  idempotencyKey: string
  fileSize: number
  fileSha256: string
  appVersion: string
  uploadId?: string
}
type PluginInventoryEntry = { package_id: string; version: string; runtime_kind?: 'sandboxed-web' | 'native-host' | 'theme'; enabled: boolean; status: 'ready' | 'incompatible'; capabilities: string[] }
type UploadInput = {
  cloudUrl: string
  accessToken?: string
  getAccessToken?: (rejectedToken?: string) => Promise<string>
  accountId: string
  workDirectory: string
  days: number
  includeLatestRecording?: boolean
  appName: string
  appVersion: string
  platform: NodeJS.Platform
  entries: Iterable<AuditEntry> | AsyncIterable<AuditEntry>
  entryCount: number
  featureFlags?: Record<string, boolean>
  plugins?: PluginInventoryEntry[]
  crashDumpDirectory?: string
  latestRecordingDirectory?: string
  pluginDataDirectory?: string
  agentRuntimeSessionsDirectory?: string
  startAt: string
  endAt: string
}
type UploadOptions = { signal?: AbortSignal; onProgress?: (progress: TerminalLogUploadProgress) => void }
export type DiagnosticUploaderOptions = {
  partConcurrency?: number
  partMaxRetries?: number
  partRetryBaseMs?: number
  requestTimeoutMs?: number
  completeTimeoutMs?: number
  resumeMaxAgeMs?: number
}
type ZipArchive = Transform & { append(body: Buffer | Readable, options: { name: string; date: Date }): void; finalize(): Promise<void> }
export const diagnosticUploadMaxBytes = 512 * 1024 * 1024
const DEFAULT_RESUME_MAX_AGE_MS = 30 * 60 * 1000
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_COMPLETE_TIMEOUT_MS = 60_000
const DEFAULT_PART_CONCURRENCY = 3
const DEFAULT_PART_MAX_RETRIES = 2
const DEFAULT_PART_RETRY_BASE_MS = 250

class DiagnosticHttpError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message)
  }
}

export function assertDiagnosticArchiveSize(fileSize: number) {
  if (fileSize > diagnosticUploadMaxBytes) throw new Error('诊断包超过 512 MiB，请缩小记录范围后重试。')
}

function json(value: unknown) { return Buffer.from(`${JSON.stringify(value, null, 2)}\n`) }
function entriesJson<T>(entries: Iterable<T> | AsyncIterable<T>) {
  return Readable.from((async function* () {
    yield '{\n  "entries": ['
    let count = 0
    for await (const entry of entries) {
      yield `${count ? ',' : ''}\n    ${JSON.stringify(entry)}`
      count += 1
    }
    yield `${count ? '\n  ' : ''}]\n}\n`
  })(), { objectMode: false })
}
function archiveFactory() {
  const Constructor = (archiverModule as unknown as { ZipArchive: new (options: unknown) => ZipArchive }).ZipArchive
  return new Constructor({ zlib: { level: 6 } })
}
async function fileSha256(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500
}

async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return
  if (signal?.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function combineSignals(userSignal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  if (!userSignal) return timeoutSignal
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([userSignal, timeoutSignal])
  return userSignal
}

async function recentCrashDumps(directory: string | undefined, startAt: string, endAt: string, maxBytes: number) {
  if (!directory) return []
  const found: Array<{ path: string; name: string; modified: number; size: number }> = []
  const walk = async (path: string, depth: number) => {
    if (depth > 2) return
    for (const entry of await readdir(path, { withFileTypes: true }).catch(() => [])) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await walk(child, depth + 1)
      else if (entry.isFile() && entry.name.endsWith('.dmp')) {
        const metadata = await stat(child).catch(() => null)
        if (metadata && metadata.mtime.toISOString() >= startAt && metadata.mtime.toISOString() <= endAt) {
          found.push({ path: child, name: entry.name, modified: metadata.mtimeMs, size: metadata.size })
        }
      }
    }
  }
  await walk(directory, 0)
  let size = 0
  return found.sort((a, b) => b.modified - a.modified).filter((item) => {
    // Keep crash evidence within the 512 MiB upload ceiling, leaving room for the
    // unified activity/diagnostic records and plugin inventory in the same archive.
    if (size + item.size > maxBytes) return false
    size += item.size
    return true
  })
}

function unchangedFile(before: Stats, after: Stats) {
  return before.dev === after.dev && before.ino === after.ino && before.size === after.size
    && before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs
}

async function optionalFile(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
}

/** Snapshot only the latest host-owned WAVs; never enumerate history or follow links. */
async function snapshotLatestRecording(source: string | undefined, destination: string) {
  if (!source) return []
  const directory = await optionalFile(source)
  if (!directory) return []
  const parent = await optionalFile(dirname(source))
  if (!directory.isDirectory() || directory.isSymbolicLink() || parent?.isSymbolicLink()) throw new Error('最近录音目录无效，请检查本地录音文件后重试。')
  const files: Array<{ name: string; path: string; metadata: Stats }> = []
  let size = 0
  for (const name of ['microphone.wav', 'system.wav', 'mixed.wav']) {
    const path = join(source, name)
    const metadata = await optionalFile(path)
    if (!metadata?.isFile() || metadata.isSymbolicLink()) continue
    size += metadata.size
    assertDiagnosticArchiveSize(size)
    files.push({ name, path, metadata })
  }
  if (!files.length) return []
  const changed = () => new Error('最近一次录音尚未保存完成或已发生变化，请停止录音后重新上传诊断包。')
  await mkdir(destination, { recursive: true, mode: 0o700 })
  for (const file of files) {
    const handle = await open(file.path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      if (!unchangedFile(file.metadata, await handle.stat())) throw changed()
      const header = Buffer.alloc(44)
      const { bytesRead } = await handle.read(header, 0, header.length, 0)
      if (bytesRead !== 44 || header.toString('ascii', 0, 4) !== 'RIFF' || header.toString('ascii', 8, 12) !== 'WAVE'
        || header.toString('ascii', 36, 40) !== 'data' || header.readUInt32LE(40) !== file.metadata.size - 44) throw changed()
      await pipeline(
        handle.createReadStream({ autoClose: false, start: 0, end: file.metadata.size - 1 }),
        createWriteStream(join(destination, file.name), { flags: 'wx', mode: 0o600 }),
      )
      if (!unchangedFile(file.metadata, await handle.stat())) throw changed()
    } finally { await handle.close() }
  }
  const current = await optionalFile(source)
  if (!current || !unchangedFile(directory, current)) throw changed()
  return files.map((file) => ({ name: file.name, path: join(destination, file.name), size: file.metadata.size }))
}

export async function createCloudDiagnosticArchive(
  input: Pick<
    UploadInput,
    | 'appName'
    | 'appVersion'
    | 'platform'
    | 'entries'
    | 'entryCount'
    | 'featureFlags'
    | 'plugins'
    | 'crashDumpDirectory'
    | 'latestRecordingDirectory'
    | 'includeLatestRecording'
    | 'pluginDataDirectory'
    | 'agentRuntimeSessionsDirectory'
    | 'startAt'
    | 'endAt'
  >,
  temporaryParent = tmpdir(),
  signal?: AbortSignal,
) {
  const directory = await mkdtemp(join(temporaryParent, 'motusai-seed-diagnostics-'))
  const path = join(directory, 'diagnostics.zip')
  const generatedAt = new Date()
  const archiveDate = new Date('1980-01-01T00:00:00.000Z')
  try {
    const recordingDirectory = join(directory, 'recordings', 'latest')
    const recordingSource = input.includeLatestRecording === false ? undefined : input.latestRecordingDirectory
    const recordings = await snapshotLatestRecording(recordingSource, recordingDirectory)
    const recordingBytes = recordings.reduce((total, recording) => total + recording.size, 0)

    const pluginJsonlDirectory = join(directory, 'plugin-jsonl')
    const pluginSnapshot = await snapshotDiagnosticJsonl(
      input.pluginDataDirectory,
      pluginJsonlDirectory,
      input.startAt,
      input.endAt,
      diagnosticUploadMaxBytes - recordingBytes,
      signal,
    )
    const pluginJsonlBytes = pluginSnapshot.files.reduce((total, file) => total + file.size, 0)

    const agentJsonlDirectory = join(directory, 'agent-runtime-jsonl')
    const agentSnapshot = await snapshotDiagnosticJsonl(
      input.agentRuntimeSessionsDirectory,
      agentJsonlDirectory,
      input.startAt,
      input.endAt,
      Math.max(0, diagnosticUploadMaxBytes - recordingBytes - pluginJsonlBytes),
      signal,
    )
    const agentJsonlBytes = agentSnapshot.files.reduce((total, file) => total + file.size, 0)

    const truncatedFiles = [
      ...pluginSnapshot.truncatedFiles.map((name) => `plugins/data/${name}`),
      ...agentSnapshot.truncatedFiles.map((name) => `agent-runtime/sessions/${name}`),
    ]

    const crashDumps = await recentCrashDumps(
      input.crashDumpDirectory,
      input.startAt,
      input.endAt,
      Math.max(0, 448 * 1024 * 1024 - recordingBytes - pluginJsonlBytes - agentJsonlBytes),
    )

    const archive = archiveFactory()
    const writing = pipeline(archive, createWriteStream(path, { mode: 0o600 }))
    archive.append(json({
      schema_version: 1,
      generated_at: generatedAt.toISOString(),
      app: { name: input.appName, version: input.appVersion },
      system: {
        platform: input.platform,
        architecture: arch(),
        os_release: release(),
        node: process.versions.node,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
      },
      activity_range: { start_at: input.startAt, end_at: input.endAt },
      feature_flags: input.featureFlags ?? {},
      record_count: input.entryCount,
      crash_dump_count: crashDumps.length,
      recording_file_count: recordings.length,
      plugin_jsonl_file_count: pluginSnapshot.files.length,
      agent_runtime_jsonl_file_count: agentSnapshot.files.length,
      truncated_jsonl_file_count: truncatedFiles.length,
      ...(truncatedFiles.length ? { truncated_jsonl_files: truncatedFiles.slice(0, 50) } : {}),
      plugin_jsonl_selection: 'complete_files_with_records_in_activity_range',
    }), { name: 'system/manifest.json', date: archiveDate })
    archive.append(entriesJson(input.entries), { name: 'activity/records.json', date: archiveDate })
    archive.append(json({ plugins: input.plugins || [] }), { name: 'plugins/inventory.json', date: archiveDate })
    for (const recording of recordings) archive.append(createReadStream(recording.path), { name: `recordings/latest/${recording.name}`, date: archiveDate })
    for (const file of pluginSnapshot.files) archive.append(createReadStream(file.path), { name: `plugins/data/${file.name}`, date: archiveDate })
    for (const file of agentSnapshot.files) archive.append(createReadStream(file.path), { name: `agent-runtime/sessions/${file.name}`, date: archiveDate })
    for (const dump of crashDumps) archive.append(createReadStream(dump.path), { name: `crashes/${dump.name}`, date: archiveDate })
    await archive.finalize()
    await writing
    await rm(join(directory, 'recordings'), { recursive: true, force: true })
    await rm(pluginJsonlDirectory, { recursive: true, force: true })
    await rm(agentJsonlDirectory, { recursive: true, force: true })
    const fileSize = (await stat(path)).size
    assertDiagnosticArchiveSize(fileSize)
    return { path, directory, fileSize, fileSha256: await fileSha256(path), generatedAt }
  } catch (error) {
    await rm(directory, { recursive: true, force: true })
    throw error
  }
}

async function savePending(path: string, state: Pending) {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(state), { mode: 0o600 })
    await rename(temporary, path)
  } finally {
    await rm(temporary, { force: true })
  }
}
function validSession(value: unknown): value is UploadSession {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.upload_id === 'string' && ['uploading', 'completed', 'aborted'].includes(String(row.status))
    && Number.isSafeInteger(row.part_size) && Number(row.part_size) > 0
    && Number.isSafeInteger(row.part_count) && Array.isArray(row.missing_parts)
    && row.missing_parts.every((number) => Number.isSafeInteger(number) && number > 0 && number <= Number(row.part_count))
}

export class CloudDiagnosticUploader {
  private readonly partConcurrency: number
  private readonly partMaxRetries: number
  private readonly partRetryBaseMs: number
  private readonly requestTimeoutMs: number
  private readonly completeTimeoutMs: number
  private readonly resumeMaxAgeMs: number

  constructor(
    private readonly fetcher: typeof fetch = fetch,
    options: DiagnosticUploaderOptions = {},
  ) {
    this.partConcurrency = Math.max(1, Math.min(8, Math.trunc(options.partConcurrency ?? DEFAULT_PART_CONCURRENCY)))
    this.partMaxRetries = Math.max(0, Math.min(5, Math.trunc(options.partMaxRetries ?? DEFAULT_PART_MAX_RETRIES)))
    this.partRetryBaseMs = Math.max(10, Math.trunc(options.partRetryBaseMs ?? DEFAULT_PART_RETRY_BASE_MS))
    this.requestTimeoutMs = Math.max(1_000, Math.trunc(options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS))
    this.completeTimeoutMs = Math.max(1_000, Math.trunc(options.completeTimeoutMs ?? DEFAULT_COMPLETE_TIMEOUT_MS))
    this.resumeMaxAgeMs = Math.max(1_000, Math.trunc(options.resumeMaxAgeMs ?? DEFAULT_RESUME_MAX_AGE_MS))
  }

  async upload(input: UploadInput, options: UploadOptions = {}): Promise<TerminalLogUploadResult> {
    let activeToken = input.getAccessToken ? await input.getAccessToken() : (input.accessToken || '')
    if (!activeToken) throw new Error('请先登录 MotusAI Cloud 账号后再上传诊断包。')

    const accountKey = createHash('sha256').update(input.accountId).digest('hex')
    const directory = join(input.workDirectory, accountKey)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    // Remove unfinished package snapshots left by a process exit, not pending upload ZIPs.
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && /^motusai-seed-diagnostics-[A-Za-z0-9]{6}$/.test(entry.name)) {
        await rm(join(directory, entry.name), { recursive: true, force: true })
      }
    }
    const statePath = join(directory, 'pending.json')
    const archivePath = join(directory, 'diagnostics.zip')
    const baseUrl = `${input.cloudUrl.replace(/\/+$/, '')}/api/v1/diagnostics/uploads`

    const request = async (
      url: string,
      init: RequestInit,
      timeoutMs = this.requestTimeoutMs,
      maxRetries = 0,
    ): Promise<unknown> => {
      let refreshed = false
      let attempt = 0
      while (true) {
        if (init.method !== 'DELETE' && options.signal?.aborted) {
          throw options.signal.reason ?? new DOMException('诊断包上传已取消。', 'AbortError')
        }
        const tokenUsed = activeToken
        const requestSignal = init.method === 'DELETE'
          ? AbortSignal.timeout(timeoutMs)
          : combineSignals(options.signal, timeoutMs)
        try {
          const response = await this.fetcher(url, {
            ...init,
            headers: {
              Authorization: `Bearer ${tokenUsed}`,
              Accept: 'application/json',
              ...init.headers,
            },
            signal: requestSignal,
          })
          const payload = response.status === 204 ? null : await response.json().catch(() => null) as { message?: string } | null
          if (response.status === 401 && !refreshed && input.getAccessToken && init.method !== 'DELETE') {
            refreshed = true
            activeToken = await input.getAccessToken(tokenUsed)
            if (activeToken) continue
          }
          if (!response.ok) {
            if (isRetryableStatus(response.status)) {
              throw new DiagnosticHttpError(payload?.message || `诊断包上传请求失败（${response.status}）。`, true)
            }
            if (response.status === 401) {
              throw new DiagnosticHttpError('MotusAI Cloud 登录已失效，请重新登录后再上传诊断包。', false)
            }
            throw new DiagnosticHttpError(payload?.message || `诊断包上传请求失败（${response.status}）。`, false)
          }
          return payload
        } catch (error) {
          if (init.method !== 'DELETE' && options.signal?.aborted) {
            throw error
          }
          const retryable = !(error instanceof DiagnosticHttpError) || error.retryable
          if (attempt < maxRetries && retryable) {
            attempt += 1
            await waitWithAbort(this.partRetryBaseMs * 2 ** (attempt - 1), options.signal)
            continue
          }
          if (isAbortError(error) && options.signal?.aborted) throw error
          throw error
        }
      }
    }

    let pending: Pending | null = null
    try {
      pending = JSON.parse(await readFile(statePath, 'utf8')) as Pending
    } catch { /* No pending upload. */ }
    const includeRecording = input.includeLatestRecording ?? true
    if (
      pending &&
      (pending.accountId !== input.accountId ||
        pending.days !== input.days ||
        (pending.includeLatestRecording ?? true) !== includeRecording ||
        !Number.isFinite(Date.parse(pending.createdAt)) ||
        Date.now() - Date.parse(pending.createdAt) > this.resumeMaxAgeMs ||
        pending.appVersion !== input.appVersion ||
        (await stat(archivePath).catch(() => null))?.size !== pending.fileSize ||
        (await fileSha256(archivePath)) !== pending.fileSha256)
    ) {
      if (pending.uploadId) await request(`${baseUrl}/${pending.uploadId}`, { method: 'DELETE' }).catch(() => undefined)
      await rm(statePath, { force: true })
      await rm(archivePath, { force: true })
      pending = null
    }
    if (!pending) {
      options.onProgress?.({ phase: 'preparing', percent: 0, transferred: 0, total: 0 })
      const archive = await createCloudDiagnosticArchive(input, directory, options.signal)
      try {
        await rm(archivePath, { force: true })
        await rename(archive.path, archivePath)
        pending = {
          accountId: input.accountId,
          days: input.days,
          includeLatestRecording: includeRecording,
          createdAt: new Date().toISOString(),
          idempotencyKey: randomUUID(),
          fileSize: archive.fileSize,
          fileSha256: archive.fileSha256,
          appVersion: input.appVersion,
        }
        await savePending(statePath, pending)
      } finally {
        await rm(archive.directory, { recursive: true, force: true })
      }
    }
    let session: UploadSession | null = null
    try {
      const created = await request(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: pending.idempotencyKey,
          file_size: pending.fileSize,
          file_sha256: pending.fileSha256,
          client_version: pending.appVersion,
        }),
      })
      if (!validSession(created)) throw new Error('云端返回的诊断上传会话无效。')
      session = created
      pending.uploadId = session.upload_id
      await savePending(statePath, pending)
      if (session.status === 'aborted') {
        await rm(statePath, { force: true })
        await rm(archivePath, { force: true })
        throw new Error('诊断包上传会话已取消，请重新上传。')
      }
      if (session.status === 'uploading') {
        const fetched = await request(`${baseUrl}/${session.upload_id}`, { method: 'GET' })
        if (!validSession(fetched) || fetched.upload_id !== session.upload_id) throw new Error('云端返回的诊断上传状态无效。')
        session = fetched
      }
      if (session.status === 'uploading') {
        const activeSession = session
        const activePending = pending
        const missing = [...activeSession.missing_parts]
        const transferred = activePending.fileSize - missing.reduce((total, part) =>
          total + Math.min(activeSession.part_size, activePending.fileSize - (part - 1) * activeSession.part_size), 0)
        let uploaded = transferred
        const progress = () => options.onProgress?.({
          phase: 'uploading',
          percent: Math.floor((uploaded / activePending.fileSize) * 100),
          transferred: uploaded,
          total: activePending.fileSize,
        })
        progress()
        const file = await open(archivePath, 'r')
        try {
          let cursor = 0
          const workerCount = Math.min(this.partConcurrency, missing.length)
          await Promise.all(
            Array.from({ length: workerCount }, async () => {
              while (cursor < missing.length) {
                if (options.signal?.aborted) throw options.signal.reason ?? new DOMException('诊断包上传已取消。', 'AbortError')
                const part = missing[cursor++]!
                const length = Math.min(activeSession.part_size, activePending.fileSize - (part - 1) * activeSession.part_size)
                const bytes = Buffer.alloc(length)
                const { bytesRead } = await file.read(bytes, 0, length, (part - 1) * activeSession.part_size)
                if (bytesRead !== length) throw new Error('本地诊断包已发生变化，请重试。')
                const partSha = createHash('sha256').update(bytes).digest('hex')
                await request(
                  `${baseUrl}/${activeSession.upload_id}/parts/${part}`,
                  {
                    method: 'PUT',
                    headers: {
                      'Content-Type': 'application/octet-stream',
                      'X-Part-SHA256': partSha,
                    },
                    body: new Uint8Array(bytes),
                  },
                  this.requestTimeoutMs,
                  this.partMaxRetries,
                )
                uploaded += length
                progress()
              }
            }),
          )
        } finally {
          await file.close()
        }
        options.onProgress?.({ phase: 'completing', percent: 100, transferred: activePending.fileSize, total: activePending.fileSize })
        const completed = await request(`${baseUrl}/${activeSession.upload_id}/complete`, { method: 'POST' }, this.completeTimeoutMs, 1)
        if (!completed || typeof completed !== 'object' || (completed as { status?: string }).status !== 'completed')
          throw new Error('云端未确认诊断包合并完成。')
      }
      options.onProgress?.({ phase: 'completed', percent: 100, transferred: pending.fileSize, total: pending.fileSize })
      await rm(statePath, { force: true })
      await rm(archivePath, { force: true })
      return { uploadId: session.upload_id, status: 'completed' }
    } catch (error) {
      if (options.signal?.aborted) {
        if (session?.status === 'uploading') await request(`${baseUrl}/${session.upload_id}`, { method: 'DELETE' }).catch(() => undefined)
        await rm(statePath, { force: true })
        await rm(archivePath, { force: true })
      }
      throw error
    }
  }
}

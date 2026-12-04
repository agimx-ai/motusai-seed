import { constants, createWriteStream } from 'node:fs'
import { lstat, mkdir, open, readdir, realpath, stat, type FileHandle } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { StringDecoder } from 'node:string_decoder'

export type DiagnosticJsonl = { path: string; name: string; size: number }
export type DiagnosticJsonlSnapshotResult = { files: DiagnosticJsonl[]; truncatedFiles: string[] }

type CandidateJsonl = {
  path: string
  name: string
  dev: number
  ino: number
  size: number
  mtimeMs: number
  ctimeMs: number
  latestTimestampMs: number
}

const BEARER_SECRET_RE = /\bBearer\s+[A-Za-z0-9._~+/-]{16,}=*/gi
const PREFIX_SECRET_RE = /\b(?:sk-[A-Za-z0-9_-]{20,}|rk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,})\b/g
const JSON_SECRET_FIELD_RE = /(["'](?:api_?key|access_?token|refresh_?token|client_?secret|secret_?key|authorization)["']\s*:\s*["'])([^"'\r\n]{8,})(["'])/gi

export function redactDiagnosticSecrets(text: string): string {
  return text
    .replace(BEARER_SECRET_RE, 'Bearer [REDACTED]')
    .replace(PREFIX_SECRET_RE, '[REDACTED]')
    .replace(JSON_SECRET_FIELD_RE, '$1[REDACTED]$3')
}

async function optionalStat(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
}

function inside(root: string, path: string) {
  const child = relative(root, path)
  return child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)
}

function rawSnapshotStream(handle: FileHandle, size: number, signal?: AbortSignal) {
  return Readable.from((async function* () {
    let position = 0
    while (position < size) {
      signal?.throwIfAborted()
      const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, size - position))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
      if (!bytesRead) throw new Error('插件诊断文件在收集时发生变化，请重新上传。')
      position += bytesRead
      yield buffer.subarray(0, bytesRead)
    }
  })(), { objectMode: false })
}

function redactedSnapshotStream(handle: FileHandle, size: number, signal?: AbortSignal) {
  return Readable.from((async function* () {
    const decoder = new StringDecoder('utf8')
    let position = 0
    let remainder = ''
    while (position < size) {
      signal?.throwIfAborted()
      const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, size - position))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position)
      if (!bytesRead) throw new Error('插件诊断文件在收集时发生变化，请重新上传。')
      position += bytesRead
      const chunk = remainder + decoder.write(buffer.subarray(0, bytesRead))
      const lastNewline = chunk.lastIndexOf('\n')
      if (lastNewline >= 0) {
        yield redactDiagnosticSecrets(chunk.slice(0, lastNewline + 1))
        remainder = chunk.slice(lastNewline + 1)
      } else {
        remainder = chunk
      }
    }
    const tail = remainder + decoder.end()
    if (tail) yield redactDiagnosticSecrets(tail)
  })(), { objectMode: false })
}

/** Use record timestamps, not file mtime: sessions can start earlier and be appended later. */
async function activeInRange(handle: FileHandle, size: number, start: number, end: number, signal?: AbortSignal) {
  if (!size) return { active: false, latestTimestampMs: 0 }
  const source = rawSnapshotStream(handle, size, signal)
  const lines = createInterface({ input: source, crlfDelay: Infinity })
  let active = false
  let latestTimestampMs = 0
  try {
    for await (const line of lines) {
      signal?.throwIfAborted()
      let record: unknown
      try { record = JSON.parse(line) } catch { continue }
      if (!record || typeof record !== 'object' || Array.isArray(record)) continue
      const timestamp = (record as Record<string, unknown>).timestamp
      if (typeof timestamp !== 'string') continue
      const time = Date.parse(timestamp)
      if (Number.isFinite(time) && time > latestTimestampMs) latestTimestampMs = time
      if (time >= start && time <= end) active = true
    }
    return { active, latestTimestampMs }
  } finally {
    lines.close()
    source.destroy()
  }
}

/** Generic host-owned JSONL collection with redaction and newest-first budget capping. */
export async function snapshotDiagnosticJsonl(
  source: string | undefined, destination: string, startAt: string, endAt: string,
  maxBytes: number, signal?: AbortSignal,
): Promise<DiagnosticJsonlSnapshotResult> {
  if (!source) return { files: [], truncatedFiles: [] }
  const start = Date.parse(startAt), end = Date.parse(endAt)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) throw new Error('诊断包时间范围无效。')
  const rootStat = await optionalStat(source)
  if (!rootStat) return { files: [], truncatedFiles: [] }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error('插件诊断数据目录无效。')
  const root = await realpath(source)
  const candidates: CandidateJsonl[] = []

  const walk = async (directory: string) => {
    signal?.throwIfAborted()
    // Check every directory and file; never traverse a symlink into user files elsewhere.
    const metadata = await optionalStat(directory)
    if (!metadata?.isDirectory() || metadata.isSymbolicLink()) return
    if (!inside(root, await realpath(directory))) return
    const entries = await readdir(directory, { withFileTypes: true })
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      signal?.throwIfAborted()
      if (entry.name.includes('\\')) continue
      const path = join(directory, entry.name)
      if (entry.isDirectory()) { await walk(path); continue }
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
      const before = await optionalStat(path)
      if (!before?.isFile() || before.isSymbolicLink()) continue
      const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
      try {
        const initial = await handle.stat()
        if (!inside(root, await realpath(path)) || initial.dev !== before.dev || initial.ino !== before.ino) {
          throw new Error('插件诊断文件在收集时发生变化，请重新上传。')
        }
        const scan = await activeInRange(handle, initial.size, start, end, signal)
        if (!scan.active) continue
        candidates.push({
          path,
          name: relative(source, path).split(sep).join('/'),
          dev: initial.dev,
          ino: initial.ino,
          size: initial.size,
          mtimeMs: initial.mtimeMs,
          ctimeMs: initial.ctimeMs,
          latestTimestampMs: scan.latestTimestampMs || initial.mtimeMs,
        })
      } finally { await handle.close() }
    }
  }
  await walk(source)

  candidates.sort((a, b) => b.latestTimestampMs - a.latestTimestampMs || a.name.localeCompare(b.name))
  const files: DiagnosticJsonl[] = []
  const truncatedFiles: string[] = []
  let totalBytes = 0

  for (const candidate of candidates) {
    signal?.throwIfAborted()
    if (totalBytes + candidate.size > maxBytes) {
      if (files.length === 0 && maxBytes >= 512 * 1024 * 1024) {
        throw new Error('诊断资料超过 512 MiB，无法收集完整会话文件。')
      }
      if (files.length === 0 && candidate.size > maxBytes && truncatedFiles.length === 0 && totalBytes === 0 && maxBytes <= 0) {
        throw new Error('诊断资料超过 512 MiB，无法收集完整会话文件。')
      }
      truncatedFiles.push(candidate.name)
      continue
    }

    const handle = await open(candidate.path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      const initial = await handle.stat()
      if (!inside(root, await realpath(candidate.path)) || initial.dev !== candidate.dev || initial.ino !== candidate.ino) {
        throw new Error('插件诊断文件在收集时发生变化，请重新上传。')
      }
      const target = join(destination, candidate.name)
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      // Bound the snapshot to the observed size. Normal append-only writes may continue.
      await pipeline(
        redactedSnapshotStream(handle, candidate.size, signal),
        createWriteStream(target, { flags: 'wx', mode: 0o600 }),
        { signal },
      )
      const after = await handle.stat()
      if (after.size < candidate.size || (after.size === candidate.size
        && (after.mtimeMs !== candidate.mtimeMs || after.ctimeMs !== candidate.ctimeMs))) {
        throw new Error('插件诊断文件在收集时发生变化，请重新上传。')
      }
      const writtenSize = (await stat(target)).size
      totalBytes += writtenSize
      files.push({ path: target, name: candidate.name, size: writtenSize })
    } finally { await handle.close() }
  }

  return { files, truncatedFiles }
}

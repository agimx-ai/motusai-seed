import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import {
  copyFile,
  lstat,
  link,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import ignore, { type Ignore } from 'ignore'
import { minimatch } from 'minimatch'
import { z } from 'zod'
import type { FilesystemRoot } from '../../../shared/contracts'
import { formatOsFilePermissionError, isOsPermissionErrno } from '../../../shared/os-file-permission'
import { systemVisibleDirectoryNames } from './system-directory-visibility'

export type LocalFileMethod = 'list' | 'stat' | 'search' | 'find' | 'grep' | 'read' | 'read_binary' | 'mkdir' | 'write' | 'write_binary' | 'edit' | 'move' | 'delete'
export type TrashItem = (path: string) => Promise<void>
type FileMetadata = Awaited<ReturnType<typeof lstat>>
type InspectPath = (path: string) => Promise<FileMetadata>
const relativePathSchema = z.string().max(2_048).transform((value, context) => {
  const normalized = value.replaceAll('\\', '/').replace(/^\.\//, '')
  if (!normalized || normalized === '.' || normalized.startsWith('/') || /^[a-zA-Z]:\//.test(normalized)) {
    context.addIssue({ code: 'custom', message: '必须提供文件系统根目录内的相对路径。' })
    return z.NEVER
  }
  const segments = normalized.split('/')
  if (segments.some((segment) => !segment || segment === '.' || segment === '..' || segment.includes('\0'))) {
    context.addIssue({ code: 'custom', message: '相对路径包含不安全的路径片段。' })
    return z.NEVER
  }
  return segments.join('/')
})

const maxReadBytes = 1024 * 1024
const maxBinaryReadBytes = 64 * 1024 * 1024
const maxWriteBytes = 16 * 1024 * 1024
const maxSearchEntries = 20_000
const maxSearchResults = 100
const protectedSegments = new Set([
  '.cache',
  '.documentrevisions-v100',
  '.fseventsd',
  '.git',
  '.spotlight-v100',
  '.temp',
  '.temporaryitems',
  '.trash',
  '.trashes',
  '$recycle.bin',
  '__macosx',
  'node_modules',
  'system volume information',
])
const protectedNames = new Set([
  '.apdisk',
  '.directory',
  '.ds_store',
  '.localized',
  '.volumeicon.icns',
  'desktop.ini',
  'icon\r',
  'thumbs.db',
])
const sensitiveSegments = new Set(['.ssh', '.gnupg', '.aws', '.azure', '.kube', 'keychains'])
const sensitiveNames = [
  /^\.env(?:\..+)?$/i,
  /^\.(?:bash|mysql|node_repl|psql|python|sqlite|zsh)_history$/i,
  /^\.(?:git-credentials|netrc|npmrc)$/i,
  /^(?:credentials|id_ed25519|id_rsa)$/i,
  /\.(?:key|p12|pem|pfx)$/i,
]
const searchableExtensions = new Set(['.txt', '.md', '.json', '.yaml', '.yml', '.toml', '.ini', '.csv', '.tsv', '.ts', '.tsx', '.js', '.jsx', '.css', '.html', '.xml', '.py', '.swift', '.java', '.cs', '.cpp', '.c', '.h', '.go', '.rs', '.sql'])

export class LocalFileError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly params?: Record<string, string | number | boolean>,
  ) {
    super(message)
    this.name = 'LocalFileError'
  }
}

function asString(value: unknown, field: string) {
  if (typeof value !== 'string') throw new LocalFileError('invalid_arguments', `${field} 必须是字符串。`)
  return value
}

function expectedHash(args: Record<string, unknown>) {
  return asString(args.expected_sha256 ?? args.expected_hash, 'expected_sha256')
}

function asOptionalPath(value: unknown) {
  if (value === undefined || value === null || value === '' || value === '.') return ''
  return relativePathSchema.parse(value)
}

function pathPolicyError(relativePath: string) {
  const segments = relativePath.split('/').filter(Boolean)
  const normalizedSegments = segments.map((segment) => segment.toLowerCase())
  if (normalizedSegments.some((segment) => sensitiveSegments.has(segment)) || segments.some((segment) => sensitiveNames.some((pattern) => pattern.test(segment)))) {
    return new LocalFileError('sensitive_path', '该路径可能包含凭据或密钥，本地连接器不允许访问。')
  }
  if (normalizedSegments.some((segment) => protectedSegments.has(segment) || protectedNames.has(segment))) {
    return new LocalFileError('protected_path', '该路径属于系统元数据、临时目录或内部管理目录，本地连接器不允许访问。')
  }
  return null
}

function assertPathAllowed(relativePath: string) {
  const error = pathPolicyError(relativePath)
  if (error) throw error
}

export function isFilePathVisible(relativePath: string) {
  return !pathPolicyError(relativePath)
}

function isInside(root: string, target: string) {
  const value = relative(root, target)
  return value === '' || (!value.startsWith(`..${sep}`) && value !== '..' && !isAbsolute(value))
}

async function sha256(path: string) {
  return createHash('sha256').update(await readFile(path)).digest('hex')
}

function isoDate(value: Date) {
  return value.toISOString()
}

function extractErrnoPath(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('path' in error)) return undefined
  const pathValue = (error as { path?: unknown }).path
  return typeof pathValue === 'string' && pathValue.trim() ? pathValue : undefined
}

function toOsPermissionError(targetPath?: string): LocalFileError {
  const formatted = formatOsFilePermissionError(targetPath)
  return new LocalFileError(formatted.code, formatted.message)
}

function isUnavailableDirectoryEntry(error: unknown) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  return code === 'EACCES' || code === 'EPERM' || code === 'ENOENT' || code === 'EINVAL'
}

type IgnoreRule = { base: string; matcher: Ignore }

async function ignoreRules(directory: string, inherited: IgnoreRule[]) {
  const contents = await readFile(resolve(directory, '.gitignore'), 'utf8').catch(() => '')
  return contents ? [...inherited, { base: directory, matcher: ignore().add(contents) }] : inherited
}

function isIgnored(absolutePath: string, rules: IgnoreRule[], directory = false) {
  return rules.some(({ base, matcher }) => {
    const relativePath = relative(base, absolutePath).split(sep).join('/')
    const candidate = directory ? `${relativePath}/` : relativePath
    return candidate !== '' && !candidate.startsWith('../') && matcher.ignores(candidate)
  })
}

export class LocalFileService {
  private readonly writes = new Map<string, Promise<unknown>>()
  constructor(
    private roots: FilesystemRoot[],
    private backupRoot: string,
    private trashItem: TrashItem,
    private inspectPath: InspectPath = lstat,
    private visibleDirectoryNames = systemVisibleDirectoryNames,
    private listDirectory: typeof readdir = readdir,
    private inspectTargetPath: InspectPath = lstat,
  ) {}

  replaceRoots(roots: FilesystemRoot[]) {
    this.roots = roots
  }

  async resolveProcessDirectory(rootId: string, pathValue: unknown, permission: 'read' | 'write') {
    try {
      const root = this.root(rootId, permission)
      const location = await this.target(root, pathValue, { existing: true, allowRoot: true })
      const metadata = await stat(location.target)
      if (!metadata.isDirectory()) throw new LocalFileError('directory_required', '进程工作目录必须是文件系统根目录内的文件夹。')
      return location.target
    } catch (error) {
      if (!(error instanceof LocalFileError) && isOsPermissionErrno(error)) {
        throw toOsPermissionError(extractErrnoPath(error) || (typeof pathValue === 'string' ? pathValue : undefined))
      }
      throw error
    }
  }

  async resolveWatchDirectory(rootId: string, pathValue: unknown) {
    try {
      const root = this.root(rootId, 'read')
      const location = await this.target(root, pathValue, { existing: true, allowRoot: true })
      const metadata = await stat(location.target)
      if (!metadata.isDirectory()) throw new LocalFileError('directory_required', 'watch 只能用于目录。')
      return { target: location.target, relativePath: location.relativePath }
    } catch (error) {
      if (!(error instanceof LocalFileError) && isOsPermissionErrno(error)) {
        throw toOsPermissionError(extractErrnoPath(error) || (typeof pathValue === 'string' ? pathValue : undefined))
      }
      throw error
    }
  }

  private root(id: string, permission: 'read' | 'write') {
    if (!this.roots.length) {
      throw new LocalFileError('filesystem_roots_unavailable', '当前没有可用的文件系统根目录。')
    }
    const root = this.roots.find((candidate) => candidate.id === id)
    if (!root) {
      throw new LocalFileError(
        'filesystem_root_missing',
        `无效的文件系统根目录标识（root_id: "${id}"）。请先通过根目录发现接口获取有效 root_id，此错误并非文件不存在或系统权限不足。`,
        { root_id: id },
      )
    }
    if (!root.permissions.includes(permission)) throw new LocalFileError('permission_denied', `该目录没有${permission === 'read' ? '读取' : '写入'}权限。`)
    return root
  }

  private async target(filesystemRoot: FilesystemRoot, pathValue: unknown, options: { existing: boolean; allowRoot?: boolean }) {
    const relativePath = asOptionalPath(pathValue)
    if (!relativePath && !options.allowRoot) throw new LocalFileError('invalid_path', '必须提供文件系统根目录内的相对路径。')
    assertPathAllowed(relativePath)
    const rootPath = await realpath(filesystemRoot.rootPath)
    const candidate = resolve(rootPath, relativePath)
    if (!isInside(rootPath, candidate)) throw new LocalFileError('path_escape', '路径超出了文件系统根目录。')
    if (options.existing) {
      const metadata = await this.inspectTargetPath(candidate).catch((error: unknown) => {
        if (isOsPermissionErrno(error)) throw toOsPermissionError(candidate)
        return null
      })
      if (!metadata) throw new LocalFileError('not_found', '文件或目录不存在。')
      if (metadata.isSymbolicLink()) throw new LocalFileError('symlink_forbidden', '不允许通过符号链接访问文件。')
      const canonical = await realpath(candidate).catch((error: unknown) => {
        if (isOsPermissionErrno(error)) throw toOsPermissionError(candidate)
        throw error
      })
      if (!isInside(rootPath, canonical)) throw new LocalFileError('path_escape', '路径解析后超出了文件系统根目录。')
      return { root: rootPath, target: canonical, relativePath }
    }
    const parentPath = dirname(candidate)
    const parent = await realpath(parentPath).catch((error: unknown) => {
      if (isOsPermissionErrno(error)) throw toOsPermissionError(parentPath)
      return null
    })
    if (!parent || !isInside(rootPath, parent)) throw new LocalFileError('parent_missing', '目标文件的父目录不存在或超出文件系统根目录。')
    return { root: rootPath, target: candidate, relativePath }
  }

  private async backup(root: FilesystemRoot, target: string) {
    const metadata = await stat(target).catch(() => null)
    if (!metadata) return undefined
    if (!metadata.isFile()) throw new LocalFileError('regular_file_required', '当前版本只允许修改或删除普通文件。')
    const folder = resolve(this.backupRoot, root.id)
    await mkdir(folder, { recursive: true })
    const backupId = `${Date.now()}-${randomUUID()}-${basename(target)}`
    await copyFile(target, resolve(folder, backupId))
    return backupId
  }

  private async readDirectoryForWalk(current: string, rootTarget: string) {
    try {
      return await this.listDirectory(current, { withFileTypes: true })
    } catch (error) {
      if (current === rootTarget && isOsPermissionErrno(error)) {
        throw toOsPermissionError(current)
      }
      return []
    }
  }

  async execute(method: LocalFileMethod, rootId: string, args: Record<string, unknown>) {
    try {
      switch (method) {
        case 'list': return await this.list(rootId, args)
        case 'stat': return await this.stat(rootId, args)
        case 'search': return await this.search(rootId, args)
        case 'find': return await this.find(rootId, args)
        case 'grep': return await this.grep(rootId, args)
        case 'read': return await this.read(rootId, args)
        case 'read_binary': return await this.readBinary(rootId, args)
        case 'mkdir': return await this.mkdir(rootId, args)
        case 'write': return await this.write(rootId, args)
        case 'write_binary': return await this.write(rootId, args, true)
        case 'edit': return await this.edit(rootId, args)
        case 'move': return await this.move(rootId, args)
        case 'delete': return await this.delete(rootId, args)
      }
    } catch (error) {
      if (!(error instanceof LocalFileError) && isOsPermissionErrno(error)) {
        const root = this.roots.find((candidate) => candidate.id === rootId)
        const fallback =
          typeof args.path === 'string' && root ? resolve(root.rootPath, args.path) : typeof args.path === 'string' ? args.path : undefined
        throw toOsPermissionError(extractErrnoPath(error) || fallback)
      }
      throw error
    }
  }

  private async list(rootId: string, args: Record<string, unknown>) {
    const root = this.root(rootId, 'read')
    const location = await this.target(root, args.path, { existing: true, allowRoot: true })
    const metadata = await stat(location.target)
    if (!metadata.isDirectory()) throw new LocalFileError('directory_required', 'list 只能用于目录。')
    const entries = await this.listDirectory(location.target, { withFileTypes: true })
    const systemVisibleNames = args.respect_system_visibility === true
      ? await this.visibleDirectoryNames(location.target, entries.map((entry) => entry.name)).catch(() => {
        throw new LocalFileError('directory_visibility_unavailable', '暂时无法读取系统的文件显示设置，请重新打开目录。')
      }) : null
    const maximum = Math.min(500, Math.max(1, Math.floor(Number(args.limit || 500))))
    const pageAfter = args.page_after === undefined ? undefined : asString(args.page_after, 'page_after')
    const allowedEntries = entries
      .filter((entry) => !systemVisibleNames || systemVisibleNames.has(entry.name))
      .filter((entry) => !pathPolicyError([location.relativePath, entry.name].filter(Boolean).join('/')))
    const remaining = pageAfter === undefined
      ? allowedEntries.sort((left, right) => left.name.localeCompare(right.name))
      : allowedEntries.filter((entry) => entry.name > pageAfter)
        .sort((left, right) => left.name < right.name ? -1 : 1)
    const selectedEntries = remaining.slice(0, maximum)
    const visible = (await Promise.all(selectedEntries
      .map(async (entry) => {
        const childPath = resolve(location.target, entry.name)
        const child = await this.inspectPath(childPath).catch((error: unknown) => {
          if (isUnavailableDirectoryEntry(error)) return null
          throw error
        })
        if (!child) return null
        return {
          name: entry.name,
          path: [location.relativePath, entry.name].filter(Boolean).join('/'),
          type: child.isSymbolicLink() ? 'symlink' : child.isDirectory() ? 'directory' : child.isFile() ? 'file' : 'other',
          size: child.isFile() ? child.size : undefined,
          modified_at: isoDate(child.mtime),
          ...(pageAfter !== undefined ? { identity: `${child.dev}:${child.ino}:${child.birthtimeMs}`, revision: `${child.mtimeMs}:${child.ctimeMs}` } : {}),
        }
      }))).filter((entry) => entry !== null)
    const truncated = remaining.length > maximum
    return { path: location.relativePath, entries: visible, truncated,
      ...(pageAfter !== undefined ? { next_page: truncated ? selectedEntries.at(-1)?.name : null } : {}),
    }
  }

  private async stat(rootId: string, args: Record<string, unknown>) {
    const root = this.root(rootId, 'read')
    const location = await this.target(root, args.path, { existing: true, allowRoot: true })
    const metadata = await stat(location.target)
    return {
      path: location.relativePath,
      type: metadata.isDirectory() ? 'directory' : metadata.isFile() ? 'file' : 'other',
      size: metadata.size,
      modified_at: isoDate(metadata.mtime),
      ...(metadata.isFile() && metadata.size <= maxWriteBytes ? { sha256: await sha256(location.target) } : {}),
    }
  }

  private async search(rootId: string, args: Record<string, unknown>) {
    const root = this.root(rootId, 'read')
    const query = asString(args.query, 'query').trim()
    if (!query) throw new LocalFileError('invalid_arguments', '搜索内容不能为空。')
    const location = await this.target(root, args.path, { existing: true, allowRoot: true })
    const needle = query.toLocaleLowerCase()
    const results: Array<{ path: string; kind: 'name' | 'content'; preview?: string }> = []
    const queue = [location.target]
    let visited = 0
    while (queue.length && visited < maxSearchEntries && results.length < maxSearchResults) {
      const current = queue.shift()!
      for (const entry of await this.readDirectoryForWalk(current, location.target)) {
        visited += 1
        if (visited >= maxSearchEntries) break
        const absolute = resolve(current, entry.name)
        const relativeName = relative(location.root, absolute).split(sep).join('/')
        if (pathPolicyError(relativeName)) continue
        if (entry.isDirectory()) {
          queue.push(absolute)
          if (entry.name.toLocaleLowerCase().includes(needle)) results.push({ path: relativeName, kind: 'name' })
          continue
        }
        if (!entry.isFile()) continue
        if (entry.name.toLocaleLowerCase().includes(needle)) {
          results.push({ path: relativeName, kind: 'name' })
          continue
        }
        const metadata = await stat(absolute)
        if (metadata.size > 256 * 1024 || !searchableExtensions.has(extname(entry.name).toLocaleLowerCase())) continue
        const content = await readFile(absolute, 'utf8').catch(() => '')
        const index = content.toLocaleLowerCase().indexOf(needle)
        if (index >= 0) results.push({
          path: relativeName,
          kind: 'content',
          preview: content.slice(Math.max(0, index - 80), Math.min(content.length, index + query.length + 120)).replace(/\s+/g, ' '),
        })
      }
    }
    return { query, results, truncated: visited >= maxSearchEntries || results.length >= maxSearchResults, visited }
  }

  private async find(rootId: string, args: Record<string, unknown>) {
    const root = this.root(rootId, 'read')
    const pattern = asString(args.pattern, 'pattern').trim()
    if (!pattern) throw new LocalFileError('invalid_arguments', '查找模式不能为空。')
    const location = await this.target(root, args.path, { existing: true, allowRoot: true })
    const metadata = await stat(location.target)
    const maximum = Math.min(maxSearchEntries, Math.max(1, Math.floor(Number(args.limit || 1_000))))
    const paths: string[] = []
    let visited = 0
    if (!metadata.isDirectory()) {
      const name = basename(location.target)
      if (minimatch(name, pattern, { dot: true, matchBase: !pattern.includes('/') })) paths.push(location.relativePath)
      return { pattern, paths, truncated: false, visited: 1 }
    }
    const queue: Array<{ absolute: string; relativeToSearch: string; rules: IgnoreRule[] }> = [{ absolute: location.target, relativeToSearch: '', rules: [] }]
    while (queue.length && visited < maxSearchEntries && paths.length < maximum) {
      const current = queue.shift()!
      const rules = await ignoreRules(current.absolute, current.rules)
      const entries = await this.readDirectoryForWalk(current.absolute, location.target)
      entries.sort((left, right) => left.name.localeCompare(right.name))
      for (const entry of entries) {
        visited += 1
        if (visited > maxSearchEntries) break
        const relativeToSearch = [current.relativeToSearch, entry.name].filter(Boolean).join('/')
        const rootRelative = [location.relativePath, relativeToSearch].filter(Boolean).join('/')
        const absolute = resolve(current.absolute, entry.name)
        if (pathPolicyError(rootRelative) || entry.isSymbolicLink() || isIgnored(absolute, rules, entry.isDirectory())) continue
        const candidate = entry.isDirectory() ? `${relativeToSearch}/` : relativeToSearch
        if (minimatch(candidate, pattern, { dot: true, matchBase: !pattern.includes('/') })) paths.push(rootRelative + (entry.isDirectory() ? '/' : ''))
        if (paths.length >= maximum) break
        if (entry.isDirectory()) queue.push({ absolute, relativeToSearch, rules })
      }
    }
    return { pattern, paths, truncated: visited >= maxSearchEntries || paths.length >= maximum, visited }
  }

  private async grep(rootId: string, args: Record<string, unknown>) {
    const root = this.root(rootId, 'read')
    const pattern = asString(args.pattern, 'pattern')
    if (!pattern) throw new LocalFileError('invalid_arguments', '搜索模式不能为空。')
    const location = await this.target(root, args.path, { existing: true, allowRoot: true })
    const literal = args.literal === true
    let expression: RegExp
    try {
      expression = new RegExp(literal ? pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : pattern, args.ignore_case === true || args.ignoreCase === true ? 'i' : '')
    } catch (error) {
      throw new LocalFileError('invalid_pattern', `搜索模式无效：${error instanceof Error ? error.message : String(error)}`)
    }
    const glob = typeof args.glob === 'string' && args.glob.trim() ? args.glob.trim() : ''
    const context = Math.min(20, Math.max(0, Math.floor(Number(args.context || 0))))
    const maximum = Math.min(10_000, Math.max(1, Math.floor(Number(args.limit || 100))))
    const matches: Array<{ path: string; line: number; text: string; before?: string[]; after?: string[] }> = []
    let visited = 0
    const metadata = await stat(location.target)
    const queue: Array<{ absolute: string; rules: IgnoreRule[] }> = metadata.isDirectory() ? [{ absolute: location.target, rules: [] }] : []
    const files = metadata.isFile() ? [location.target] : []
    while (queue.length && visited < maxSearchEntries) {
      const current = queue.shift()!
      const rules = await ignoreRules(current.absolute, current.rules)
      const entries = await this.readDirectoryForWalk(current.absolute, location.target)
      entries.sort((left, right) => left.name.localeCompare(right.name))
      for (const entry of entries) {
        visited += 1
        if (visited > maxSearchEntries) break
        const absolute = resolve(current.absolute, entry.name)
        const rootRelative = relative(location.root, absolute).split(sep).join('/')
        if (pathPolicyError(rootRelative) || entry.isSymbolicLink() || isIgnored(absolute, rules, entry.isDirectory())) continue
        if (entry.isDirectory()) queue.push({ absolute, rules })
        else if (entry.isFile()) files.push(absolute)
      }
    }
    for (const absolute of files) {
      const rootRelative = relative(location.root, absolute).split(sep).join('/')
      const relativeToSearch = metadata.isDirectory() ? relative(location.target, absolute).split(sep).join('/') : basename(absolute)
      if (glob && !minimatch(relativeToSearch, glob, { dot: true, matchBase: !glob.includes('/') })) continue
      const fileMetadata = await stat(absolute)
      if (fileMetadata.size > maxReadBytes) continue
      const content = await readFile(absolute).catch(() => null)
      if (!content || content.subarray(0, 8_192).includes(0)) continue
      const lines = content.toString('utf8').replace(/\r\n?/g, '\n').split('\n')
      for (let index = 0; index < lines.length && matches.length < maximum; index += 1) {
        if (!expression.test(lines[index] || '')) continue
        matches.push({
          path: rootRelative,
          line: index + 1,
          text: (lines[index] || '').slice(0, 2_000),
          ...(context ? { before: lines.slice(Math.max(0, index - context), index).map((line) => line.slice(0, 2_000)) } : {}),
          ...(context ? { after: lines.slice(index + 1, index + context + 1).map((line) => line.slice(0, 2_000)) } : {}),
        })
      }
      if (matches.length >= maximum) break
    }
    return { pattern, matches, truncated: visited >= maxSearchEntries || matches.length >= maximum, visited }
  }

  private async read(rootId: string, args: Record<string, unknown>) {
    const root = this.root(rootId, 'read')
    const location = await this.target(root, args.path, { existing: true })
    const metadata = await stat(location.target)
    if (!metadata.isFile()) throw new LocalFileError('regular_file_required', 'read 只能用于普通文件。')
    const offset = Math.max(0, Math.floor(Number(args.offset || 0)))
    const length = Math.min(maxReadBytes, Math.max(1, Math.floor(Number(args.length || maxReadBytes))))
    const handle = await open(location.target, 'r')
    try {
      const buffer = Buffer.alloc(Math.min(length, Math.max(0, metadata.size - offset)))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, offset)
      const value = buffer.subarray(0, bytesRead)
      if (value.includes(0)) throw new LocalFileError('binary_file', '该文件是二进制文件，请使用文件导入能力处理。')
      return {
        path: location.relativePath,
        content: value.toString('utf8'),
        offset,
        bytes_read: bytesRead,
        size: metadata.size,
        truncated: offset + bytesRead < metadata.size,
        sha256: await sha256(location.target),
      }
    } finally {
      await handle.close()
    }
  }

  private async readBinary(rootId: string, args: Record<string, unknown>) {
    const root = this.root(rootId, 'read')
    const location = await this.target(root, args.path, { existing: true })
    const metadata = await stat(location.target)
    if (!metadata.isFile()) throw new LocalFileError('regular_file_required', 'read_binary 只能用于普通文件。')
    if (metadata.size > maxBinaryReadBytes) throw new LocalFileError('file_too_large', '二进制文件不能超过 64 MiB。')
    const body = await readFile(location.target)
    return {
      path: location.relativePath,
      content_base64: body.toString('base64'),
      size: body.byteLength,
      sha256: createHash('sha256').update(body).digest('hex'),
    }
  }

  private async mkdir(rootId: string, args: Record<string, unknown>) {
    const filesystemRoot = this.root(rootId, 'write')
    const relativePath = asOptionalPath(args.path)
    if (!relativePath) throw new LocalFileError('invalid_path', '必须提供要创建的相对目录路径。')
    assertPathAllowed(relativePath)
    const rootPath = await realpath(filesystemRoot.rootPath)
    let current = rootPath
    let created = false
    for (const segment of relativePath.split('/')) {
      current = resolve(current, segment)
      if (!isInside(rootPath, current)) throw new LocalFileError('path_escape', '目录路径超出了文件系统根目录。')
      const metadata = await lstat(current).catch(() => null)
      if (metadata?.isSymbolicLink()) throw new LocalFileError('symlink_forbidden', '不允许通过符号链接创建目录。')
      if (metadata && !metadata.isDirectory()) throw new LocalFileError('directory_required', '目录路径中存在同名文件。')
      if (!metadata) {
        await mkdir(current, { mode: 0o700 })
        created = true
      }
      const canonical = await realpath(current)
      if (!isInside(rootPath, canonical)) throw new LocalFileError('path_escape', '目录解析后超出了文件系统根目录。')
      current = canonical
    }
    return { path: relativePath, created }
  }

  private async write(rootId: string, args: Record<string, unknown>, binary = false) {
    let content: Buffer
    if (binary) {
      const encoded = asString(args.content_base64, 'content_base64')
      if (encoded.length > 4 * Math.ceil(maxWriteBytes / 3)) throw new LocalFileError('file_too_large', '单次写入内容不能超过 16 MiB。')
      content = Buffer.from(encoded, 'base64')
      if (content.toString('base64') !== encoded) throw new LocalFileError('invalid_arguments', 'content_base64 必须是标准 Base64。')
    } else {
      const text = asString(args.content, 'content')
      if (Buffer.byteLength(text) > maxWriteBytes) throw new LocalFileError('file_too_large', '单次写入内容不能超过 16 MiB。')
      content = Buffer.from(text, 'utf8')
    }
    if (content.length > maxWriteBytes) throw new LocalFileError('file_too_large', '单次写入内容不能超过 16 MiB。')
    const root = this.root(rootId, 'write')
    const location = await this.target(root, args.path, { existing: false })
    const previous = this.writes.get(location.target) ?? Promise.resolve()
    const operation = previous.catch(() => undefined).then(() => this.writeSnapshot(root, location, args, content))
    this.writes.set(location.target, operation)
    try {
      return await operation
    } finally {
      if (this.writes.get(location.target) === operation) this.writes.delete(location.target)
    }
  }

  private async writeSnapshot(root: FilesystemRoot, location: { target: string; relativePath: string }, args: Record<string, unknown>, content: Buffer) {
    if (args.create_only !== undefined && typeof args.create_only !== 'boolean') throw new LocalFileError('invalid_arguments', 'create_only 必须是布尔值。')
    const current = await lstat(location.target).catch(() => null)
    if (current && args.create_only === true) throw new LocalFileError('destination_exists', '目标文件已经存在，拒绝覆盖。')
    if (current?.isSymbolicLink()) throw new LocalFileError('symlink_forbidden', '不允许通过符号链接写入文件。')
    if (current && !current.isFile()) throw new LocalFileError('regular_file_required', '目标路径不是普通文件。')
    if (!current && (args.expected_sha256 !== undefined || args.expected_hash !== undefined)) throw new LocalFileError('content_conflict', '文件已被移除，拒绝重新创建。')
    if (current) {
      const expected = expectedHash(args)
      if (await sha256(location.target) !== expected) throw new LocalFileError('content_conflict', '文件已发生变化，拒绝覆盖新版本。')
    }
    const backupId = await this.backup(root, location.target)
    const temporary = resolve(dirname(location.target), `.${basename(location.target)}.${randomUUID()}.motusai-tmp`)
    try {
      await writeFile(temporary, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      if (args.create_only === true) {
        // Publish a complete snapshot without ever replacing a racing creator.
        await link(temporary, location.target).catch((error: NodeJS.ErrnoException) => {
          if (error.code === 'EEXIST') throw new LocalFileError('destination_exists', '目标文件已经存在，拒绝覆盖。')
          throw error
        })
      } else {
        if (current && await sha256(location.target).catch(() => null) !== expectedHash(args)) throw new LocalFileError('content_conflict', '文件已发生变化，拒绝覆盖新版本。')
        await rename(temporary, location.target)
      }
    } finally {
      await rm(temporary, { force: true })
    }
    return { path: location.relativePath, size: Buffer.byteLength(content), sha256: createHash('sha256').update(content).digest('hex'), backup_id: backupId }
  }

  private async edit(rootId: string, args: Record<string, unknown>) {
    const root = this.root(rootId, 'write')
    if (!root.permissions.includes('read')) throw new LocalFileError('permission_denied', '编辑文件同时需要读取权限。')
    const location = await this.target(root, args.path, { existing: true })
    const expected = expectedHash(args)
    if (await sha256(location.target) !== expected) throw new LocalFileError('content_conflict', '文件已发生变化，请重新读取后再编辑。')
    const replacements = Array.isArray(args.replacements) ? args.replacements : []
    if (!replacements.length || replacements.length > 100) throw new LocalFileError('invalid_arguments', 'replacements 必须包含 1 到 100 项替换。')
    let content = await readFile(location.target, 'utf8')
    for (const raw of replacements) {
      const replacement = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
      const oldText = asString(replacement.old_text, 'old_text')
      const newText = asString(replacement.new_text, 'new_text')
      const first = content.indexOf(oldText)
      if (first < 0) throw new LocalFileError('edit_target_missing', '需要替换的原文不存在，文件可能已被修改。')
      if (replacement.replace_all === true) content = content.split(oldText).join(newText)
      else {
        if (content.indexOf(oldText, first + oldText.length) >= 0) throw new LocalFileError('edit_target_ambiguous', '需要替换的原文出现多次，请提供更完整的上下文。')
        content = `${content.slice(0, first)}${newText}${content.slice(first + oldText.length)}`
      }
    }
    return this.write(rootId, { path: location.relativePath, content, expected_hash: expected })
  }

  private async move(rootId: string, args: Record<string, unknown>) {
    const root = this.root(rootId, 'write')
    const source = await this.target(root, args.path, { existing: true })
    const destination = await this.target(root, args.destination_path, { existing: false })
    if (await stat(destination.target).catch(() => null)) throw new LocalFileError('destination_exists', '目标路径已经存在。')
    await rename(source.target, destination.target)
    return { path: source.relativePath, destination_path: destination.relativePath }
  }

  async copy(sourceRootId: string, sourcePath: string, destinationRootId: string, destinationPath: string, signal: AbortSignal, assertActive?: () => void) {
    try {
      const checkActive = () => { signal.throwIfAborted(); assertActive?.() }
      checkActive()
      const sourceRoot = this.root(sourceRootId, 'read')
      const destinationRoot = this.root(destinationRootId, 'write')
      const source = await this.target(sourceRoot, sourcePath, { existing: true })
      const destination = await this.target(destinationRoot, destinationPath, { existing: false })
      const parent = await realpath(dirname(destination.target))
      if (!isInside(destination.root, parent)) throw new LocalFileError('path_escape', '目标文件的父目录超出文件系统根目录。')
      const target = resolve(parent, basename(destination.target))
      assertPathAllowed(relative(source.root, source.target).split(sep).join('/'))
      assertPathAllowed(relative(destination.root, target).split(sep).join('/'))
      const initial = await lstat(source.target)
      if (!initial.isFile()) throw new LocalFileError('regular_file_required', '只能复制普通文件。')
      if (await lstat(target).then(() => true, (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return false
      })) return { status: 'destination_exists' as const }

      const temporary = resolve(parent, `.${randomUUID()}.motusai-tmp`)
      const sameFile = (current: FileMetadata) => current.isFile() && current.ino === initial.ino && current.dev === initial.dev
        && current.size === initial.size && current.mtimeMs === initial.mtimeMs && current.ctimeMs === initial.ctimeMs
      const changed = () => new LocalFileError('source_changed', '复制期间源文件发生变化，请重试。')
      checkActive()
      const input = await open(source.target, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
      let output: Awaited<ReturnType<typeof open>> | undefined
      try {
        if (!sameFile(await input.stat())) throw changed()
        output = await open(temporary, 'wx', 0o600)
        await pipeline(input.createReadStream(), async function* (chunks: AsyncIterable<Buffer>) {
          for await (const chunk of chunks) { checkActive(); yield chunk }
        }, output.createWriteStream(), { signal })
        const current = await lstat(source.target).catch(() => null)
        if (!current || !sameFile(current)) throw changed()
        if (await realpath(dirname(destination.target)) !== parent) {
          throw new LocalFileError('destination_changed', '复制期间目标目录发生变化，请重试。')
        }
        checkActive()
        try { await link(temporary, target) }
        catch (error) {
          const code = (error as NodeJS.ErrnoException).code
          if (code === 'EEXIST') return { status: 'destination_exists' as const }
          if (code === 'ENOTSUP' || code === 'EOPNOTSUPP' || code === 'ENOSYS') throw new LocalFileError('atomic_copy_unavailable', '目标文件系统不支持安全的无覆盖复制。')
          throw error
        }
        return { status: 'copied' as const, size: initial.size }
      } finally {
        await input.close()
        if (output) {
          await output.close()
          await rm(temporary, { force: true })
        }
      }
    } catch (error) {
      if (!(error instanceof LocalFileError) && isOsPermissionErrno(error)) {
        throw toOsPermissionError(extractErrnoPath(error) || sourcePath || destinationPath)
      }
      throw error
    }
  }

  private async delete(rootId: string, args: Record<string, unknown>) {
    const root = this.root(rootId, 'write')
    const location = await this.target(root, args.path, { existing: true })
    const metadata = await stat(location.target)
    const backupId = metadata.isFile() ? await this.backup(root, location.target) : undefined
    await this.trashItem(location.target)
    return { path: location.relativePath, deleted: true, trashed: true, recoverable: true, backup_id: backupId }
  }

}

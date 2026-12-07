import { lstat, mkdtemp, mkdir, readFile, readdir, realpath, rename, symlink, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { rm } from 'node:fs/promises'
import { OS_FILE_PERMISSION_ERROR_CODE } from '../../../shared/os-file-permission'
import { LocalFileService } from './file-service'
import type { FilesystemRoot } from '../../../shared/contracts'

describe('LocalFileService', () => {
  let root = ''
  let backupRoot = ''
  let service: LocalFileService
  let filesystemRoot: FilesystemRoot
  let trashedPaths: string[]

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'motusai-seed-root-'))
    backupRoot = await mkdtemp(join(tmpdir(), 'motusai-seed-backup-'))
    filesystemRoot = {
      id: '42b0744d-13c6-42c6-b618-b0d95902c1d0',
      rootPath: root,
      displayPath: root,
      label: 'Test',
      permissions: ['read', 'write'],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    trashedPaths = []
    service = new LocalFileService([filesystemRoot], backupRoot, async (path) => {
      trashedPaths.push(path)
      await rename(path, `${path}.trashed`)
    })
  })

  afterEach(async () => {
    await Promise.all([rm(root, { recursive: true, force: true }), rm(backupRoot, { recursive: true, force: true })])
  })

  it('lists and reads files without exposing an absolute path', async () => {
    await mkdir(join(root, 'docs'))
    await writeFile(join(root, 'docs', 'readme.md'), 'hello seed')
    const listed = await service.execute('list', filesystemRoot.id, { path: 'docs' }) as { entries: Array<{ path: string; modified_at: string }> }
    expect(listed.entries[0]?.path).toBe('docs/readme.md')
    expect(listed.entries[0]?.modified_at).toBeTruthy()
    const read = await service.execute('read', filesystemRoot.id, { path: 'docs/readme.md' }) as { content: string; sha256: string; bytes_read: number }
    expect(read.content).toBe('hello seed')
    expect(read.bytes_read).toBe(10)
    expect(read.sha256).toMatch(/^[a-f0-9]{64}$/)
  })

  it('applies system visibility before slicing pages and keeps background listings complete', async () => {
    const names = ['.hidden-file', '.env', 'visible-a', 'visible-b']
    await Promise.all(names.map((name) => writeFile(join(root, name), '')))
    await mkdir(join(root, 'hidden-directory'))
    let showHidden = false
    const browse = new LocalFileService([filesystemRoot], backupRoot, async () => {}, lstat,
      async () => showHidden ? null : new Set(['visible-a', 'visible-b', '.env']))
    const args = { respect_system_visibility: true, limit: 1, page_after: '' }
    const first = await browse.execute('list', filesystemRoot.id, args)
    expect(first).toMatchObject({ entries: [{ name: 'visible-a' }], truncated: true, next_page: 'visible-a' })
    const second = await browse.execute('list', filesystemRoot.id, { ...args, page_after: 'visible-a' })
    expect(second).toMatchObject({ entries: [{ name: 'visible-b' }], truncated: false, next_page: null })
    const full = await browse.execute('list', filesystemRoot.id, { page_after: '' })
    expect(full).toMatchObject({ entries: ['.hidden-file', 'hidden-directory', 'visible-a', 'visible-b'].map((name) => ({ name })) })
    showHidden = true
    await expect(browse.execute('list', filesystemRoot.id, { respect_system_visibility: true, page_after: '' })).resolves.toEqual(full)
  })

  it('skips inaccessible and unsupported directory entries without failing the whole listing', async () => {
    await writeFile(join(root, 'available.txt'), 'visible')
    await writeFile(join(root, 'hiberfil.sys'), 'protected')
    await writeFile(join(root, 'DumpStack.log.tmp'), 'protected')
    const guarded = new LocalFileService([filesystemRoot], backupRoot, async () => undefined, async (path) => {
      if (path.endsWith('hiberfil.sys')) throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
      if (path.endsWith('DumpStack.log.tmp')) throw Object.assign(new Error('invalid argument'), { code: 'EINVAL' })
      return lstat(path)
    })

    const listed = await guarded.execute('list', filesystemRoot.id, { path: '' }) as {
      entries: Array<{ name: string }>
      truncated: boolean
    }

    expect(listed.entries.map((entry) => entry.name)).toEqual(['available.txt'])
    expect(listed.truncated).toBe(false)

    const broken = new LocalFileService([filesystemRoot], backupRoot, async () => undefined, async () => {
      throw Object.assign(new Error('device failure'), { code: 'EIO' })
    })
    await expect(broken.execute('list', filesystemRoot.id, { path: '' })).rejects.toMatchObject({ code: 'EIO' })
  })

  it('publishes create-only snapshots without replacing concurrent creators', async () => {
    const results = await Promise.allSettled(Array.from({ length: 8 }, (_, index) => service.execute('write', filesystemRoot.id, {
      path: 'new.json', content: JSON.stringify({ index }), create_only: true,
    })))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    for (const result of results.filter((r) => r.status === 'rejected')) expect(result.reason).toMatchObject({ code: 'destination_exists' })
    expect(JSON.parse(await readFile(join(root, 'new.json'), 'utf8')).index).toBeGreaterThanOrEqual(0)
    expect((await readdir(root)).filter((p) => p.endsWith('.motusai-tmp'))).toEqual([])
    await expect(service.execute('write', filesystemRoot.id, { path: 'new.json', content: 'replace', create_only: true }))
      .rejects.toMatchObject({ code: 'destination_exists' })
  })

  it('writes exact binary bytes, hashes and backs up revision-checked replacements', async () => {
    const bytes = Buffer.from([0, 1, 128, 254, 255])
    const created = await service.execute('write_binary', filesystemRoot.id, {
      path: 'image.png', content_base64: bytes.toString('base64'), create_only: true,
    }) as { sha256: string }
    expect(await readFile(join(root, 'image.png'))).toEqual(bytes)
    expect(created.sha256).toBe(createHash('sha256').update(bytes).digest('hex'))
    const replacement = Buffer.from([0, 255])
    const updated = await service.execute('write_binary', filesystemRoot.id, {
      path: 'image.png', content_base64: replacement.toString('base64'), expected_sha256: created.sha256,
    }) as { backup_id: string }
    expect(await readFile(join(root, 'image.png'))).toEqual(replacement)
    expect(await readFile(join(backupRoot, filesystemRoot.id, updated.backup_id))).toEqual(bytes)
    await expect(service.execute('write_binary', filesystemRoot.id, {
      path: 'image.png', content_base64: bytes.toString('base64'), expected_sha256: created.sha256,
    })).rejects.toMatchObject({ code: 'content_conflict' })
  })

  it('applies binary limits, path safety and atomic create-only semantics', async () => {
    for (const content_base64 of ['@@@', 'YQ', 'YR==', 'YQ==\n']) {
      await expect(service.execute('write_binary', filesystemRoot.id, { path: 'bad.png', content_base64 }))
        .rejects.toMatchObject({ code: 'invalid_arguments' })
    }
    await expect(service.execute('write_binary', filesystemRoot.id, { path: 'big.png', content_base64: 'A'.repeat(4 * Math.ceil(16 * 1024 * 1024 / 3) + 4) }))
      .rejects.toMatchObject({ code: 'file_too_large' })
    const args = { content_base64: 'AA==', create_only: true }
    await expect(service.execute('write_binary', filesystemRoot.id, { ...args, path: '.ssh/secret.png' })).rejects.toMatchObject({ code: 'sensitive_path' })
    await writeFile(join(root, 'original.png'), 'keep')
    await symlink(join(root, 'original.png'), join(root, 'link.png'))
    await expect(service.execute('write_binary', filesystemRoot.id, { ...args, create_only: false, path: 'link.png' })).rejects.toMatchObject({ code: 'symlink_forbidden' })
    const results = await Promise.allSettled(Array.from({ length: 4 }, () => service.execute('write_binary', filesystemRoot.id, { ...args, path: 'race.png' })))
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    for (const result of results.filter((item) => item.status === 'rejected')) expect(result.reason.code).toBe('destination_exists')
    expect((await readdir(root)).filter((path) => path.endsWith('.motusai-tmp'))).toEqual([])
    service.replaceRoots([{ ...filesystemRoot, permissions: ['read'] }])
    await expect(service.execute('write_binary', filesystemRoot.id, { ...args, path: 'denied.png' })).rejects.toMatchObject({ code: 'permission_denied' })
  })

  it('serializes revision-checked writes so only one concurrent editor wins', async () => {
    await writeFile(join(root, 'shared.json'), 'original')
    const revision = createHash('sha256').update('original').digest('hex')
    const results = await Promise.allSettled(['one', 'two'].map((content) => service.execute('write', filesystemRoot.id, {
      path: 'shared.json', content, expected_sha256: revision,
    })))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'content_conflict' } })
    expect(['one', 'two']).toContain(await readFile(join(root, 'shared.json'), 'utf8'))
  })

  it('does not replace a racing creator from a separate service instance', async () => {
    const other = new LocalFileService([filesystemRoot], backupRoot, async () => undefined)
    const results = await Promise.allSettled([service, other].map((instance, index) => instance.execute('write', filesystemRoot.id, {
      path: 'racing.json', content: JSON.stringify({ index }), create_only: true,
    })))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'destination_exists' } })
    expect((await readdir(root)).filter((p) => p.endsWith('.motusai-tmp'))).toEqual([])
  })

  it('does not recreate removed files when a revision was supplied', async () => {
    await expect(service.execute('write', filesystemRoot.id, { path: 'gone.json', content: 'new', expected_sha256: 'old' }))
      .rejects.toMatchObject({ code: 'content_conflict' })
    await expect(service.execute('write', filesystemRoot.id, { path: 'invalid.json', content: 'new', create_only: 'yes' }))
      .rejects.toMatchObject({ code: 'invalid_arguments' })
  })

  it('reads binary files without exposing an absolute path', async () => {
    const body = Buffer.from([0, 1, 2, 3, 254, 255])
    await mkdir(join(root, 'resumes'))
    await writeFile(join(root, 'resumes', 'candidate.pdf'), body)

    const read = await service.execute('read_binary', filesystemRoot.id, { path: 'resumes/candidate.pdf' }) as {
      path: string
      content_base64: string
      size: number
      sha256: string
    }

    expect(read).toEqual({
      path: 'resumes/candidate.pdf',
      content_base64: body.toString('base64'),
      size: body.byteLength,
      sha256: createHash('sha256').update(body).digest('hex'),
    })
    expect(JSON.stringify(read)).not.toContain(root)
  })

  it('finds files with Pi-compatible glob parameters inside the root', async () => {
    await mkdir(join(root, 'notes'))
    await mkdir(join(root, 'notes', 'nested'))
    await writeFile(join(root, 'notes', 'one.md'), 'one')
    await writeFile(join(root, 'notes', 'nested', 'two.md'), 'two')
    await writeFile(join(root, 'notes', 'nested', 'two.txt'), 'two')

    const result = await service.execute('find', filesystemRoot.id, {
      path: 'notes', pattern: '**/*.md', limit: 10,
    }) as { paths: string[]; truncated: boolean }

    expect(result.paths).toEqual(['notes/one.md', 'notes/nested/two.md'])
    expect(result.truncated).toBe(false)
  })

  it('greps text with regex, glob, case and context parameters', async () => {
    await mkdir(join(root, 'notes'))
    await writeFile(join(root, 'notes', 'one.md'), 'before\nTODO: First\nafter')
    await writeFile(join(root, 'notes', 'two.md'), 'todo: second')
    await writeFile(join(root, 'notes', 'ignored.txt'), 'TODO: ignored')

    const result = await service.execute('grep', filesystemRoot.id, {
      path: 'notes', pattern: '^todo:', glob: '*.md', ignoreCase: true, context: 1, limit: 10,
    }) as { matches: Array<{ path: string; line: number; before: string[]; after: string[] }> }

    expect(result.matches).toEqual([
      { path: 'notes/one.md', line: 2, text: 'TODO: First', before: ['before'], after: ['after'] },
      { path: 'notes/two.md', line: 1, text: 'todo: second', before: [], after: [] },
    ])
  })

  it('respects nested gitignore rules for find and grep', async () => {
    await mkdir(join(root, 'notes'))
    await writeFile(join(root, '.gitignore'), 'ignored.md\n')
    await writeFile(join(root, 'ignored.md'), 'TODO: root ignored')
    await mkdir(join(root, 'notes', 'generated'))
    await writeFile(join(root, 'notes', '.gitignore'), '*.tmp\ngenerated/\n')
    await writeFile(join(root, 'notes', 'ignored.tmp'), 'TODO: nested ignored')
    await writeFile(join(root, 'notes', 'generated', 'ignored.md'), 'TODO: directory ignored')
    await writeFile(join(root, 'notes', 'kept.md'), 'TODO: kept')

    const found = await service.execute('find', filesystemRoot.id, { pattern: '**/*', limit: 20 }) as { paths: string[] }
    expect(found.paths).not.toContain('ignored.md')
    expect(found.paths).not.toContain('notes/ignored.tmp')
    expect(found.paths).not.toContain('notes/generated/ignored.md')
    expect(found.paths).toContain('notes/kept.md')

    const searched = await service.execute('grep', filesystemRoot.id, { pattern: 'TODO:', limit: 20 }) as { matches: Array<{ path: string }> }
    expect(searched.matches.map((match) => match.path)).toEqual(['notes/kept.md'])
  })

  it('rejects traversal and sensitive files', async () => {
    await writeFile(join(root, '.env'), 'TOKEN=secret')
    await expect(service.execute('read', filesystemRoot.id, { path: '../secret.txt' })).rejects.toThrow()
    await expect(service.execute('read', filesystemRoot.id, { path: '.env' })).rejects.toThrow(/凭据或密钥/)
  })

  it('hides system metadata while preserving project dotfiles', async () => {
    await writeFile(join(root, '.DS_Store'), 'finder metadata')
    await writeFile(join(root, '.localized'), '')
    await writeFile(join(root, 'desktop.ini'), 'windows metadata')
    await writeFile(join(root, '.gitignore'), 'dist\n')
    await mkdir(join(root, '.Temp'))
    await mkdir(join(root, '.git'))

    const listed = await service.execute('list', filesystemRoot.id, { path: '' }) as {
      entries: Array<{ name: string }>
      truncated: boolean
    }

    expect(listed.entries.map((entry) => entry.name)).toEqual(['.gitignore'])
    expect(listed.truncated).toBe(false)
  })

  it('rejects direct operations on protected system and internal paths', async () => {
    await writeFile(join(root, '.DS_Store'), 'finder metadata')
    await mkdir(join(root, '.git'))
    await writeFile(join(root, 'note.txt'), 'keep')

    await expect(service.execute('stat', filesystemRoot.id, { path: '.DS_Store' })).rejects.toThrow(/系统元数据/)
    await expect(service.execute('read', filesystemRoot.id, { path: '.DS_Store' })).rejects.toThrow(/系统元数据/)
    await expect(service.execute('write', filesystemRoot.id, { path: '.localized', content: '' })).rejects.toThrow(/系统元数据/)
    await expect(service.execute('mkdir', filesystemRoot.id, { path: '.Temp/session' })).rejects.toThrow(/系统元数据/)
    await expect(service.execute('move', filesystemRoot.id, { path: 'note.txt', destination_path: '.git/note.txt' })).rejects.toThrow(/系统元数据/)
    await expect(service.execute('delete', filesystemRoot.id, { path: '.git' })).rejects.toThrow(/系统元数据/)
    expect(trashedPaths).toEqual([])
  })

  it('rejects symlink reads and writes', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'motusai-seed-outside-'))
    try {
      await writeFile(join(outside, 'secret.txt'), 'secret')
      await symlink(join(outside, 'secret.txt'), join(root, 'link.txt'))
      await expect(service.execute('read', filesystemRoot.id, { path: 'link.txt' })).rejects.toThrow(/符号链接/)
      await expect(service.execute('write', filesystemRoot.id, { path: 'link.txt', content: 'changed', expected_hash: 'x' })).rejects.toThrow(/符号链接/)
      expect(await readFile(join(outside, 'secret.txt'), 'utf8')).toBe('secret')
    } finally {
      await rm(outside, { recursive: true, force: true })
    }
  })

  it('uses optimistic hashes and creates a recoverable backup', async () => {
    await writeFile(join(root, 'note.txt'), 'old')
    const read = await service.execute('read', filesystemRoot.id, { path: 'note.txt' }) as { sha256: string }
    await expect(service.execute('write', filesystemRoot.id, { path: 'note.txt', content: 'new', expected_hash: 'stale' })).rejects.toThrow(/发生变化/)
    const result = await service.execute('write', filesystemRoot.id, { path: 'note.txt', content: 'new', expected_hash: read.sha256 }) as { backup_id: string }
    expect(result.backup_id).toBeTruthy()
    expect(await readFile(join(root, 'note.txt'), 'utf8')).toBe('new')
  })

  it('edits an exact unique text selection', async () => {
    await writeFile(join(root, 'note.txt'), 'hello local world')
    const read = await service.execute('read', filesystemRoot.id, { path: 'note.txt' }) as { sha256: string }
    await service.execute('edit', filesystemRoot.id, {
      path: 'note.txt', expected_hash: read.sha256,
      replacements: [{ old_text: 'local', new_text: 'MotusAI' }],
    })
    expect(await readFile(join(root, 'note.txt'), 'utf8')).toBe('hello MotusAI world')
  })

  it('honors read-only roots', async () => {
    service.replaceRoots([{ ...filesystemRoot, permissions: ['read'] }])
    await expect(service.execute('write', filesystemRoot.id, { path: 'new.txt', content: 'nope' })).rejects.toThrow(/写入权限/)
  })

  it('creates nested project directories without following links', async () => {
    const result = await service.execute('mkdir', filesystemRoot.id, { path: 'generated/reports' }) as { created: boolean }
    expect(result.created).toBe(true)
    await writeFile(join(root, 'generated', 'reports', 'ready.txt'), 'ready')
    expect(await readFile(join(root, 'generated', 'reports', 'ready.txt'), 'utf8')).toBe('ready')
  })

  it.each(['report.md', '流程.canvas'])('writes %s after explicitly creating missing nested parents', async (name) => {
    const directory = '验收 目录/多级/交付'
    const path = `${directory}/${name}`
    const content = name.endsWith('.canvas')
      ? JSON.stringify({ nodes: [{ id: 'start', type: 'text', text: '开始', x: 0, y: 0, width: 240, height: 80 }], edges: [] })
      : '# 验收通过'
    await expect(service.execute('write', filesystemRoot.id, { path, content, create_only: true }))
      .rejects.toMatchObject({ code: 'parent_missing' })
    await expect(service.execute('mkdir', filesystemRoot.id, { path: directory }))
      .resolves.toEqual({ path: directory, created: true })
    await service.execute('write', filesystemRoot.id, { path, content, create_only: true })
    await expect(service.execute('mkdir', filesystemRoot.id, { path: directory }))
      .resolves.toEqual({ path: directory, created: false })
    expect(await readFile(join(root, path), 'utf8')).toBe(content)
    const snapshot = await service.execute('read', filesystemRoot.id, { path }) as { content: string }
    expect(snapshot.content).toBe(content)
  })

  it('moves deleted files to the system trash after creating an internal backup', async () => {
    await writeFile(join(root, 'note.txt'), 'keep me recoverable')
    const canonicalRoot = await realpath(root)

    const result = await service.execute('delete', filesystemRoot.id, { path: 'note.txt' }) as {
      backup_id: string
      recoverable: boolean
      trashed: boolean
    }

    expect(trashedPaths).toEqual([join(canonicalRoot, 'note.txt')])
    expect(await readFile(join(root, 'note.txt.trashed'), 'utf8')).toBe('keep me recoverable')
    expect(await readFile(join(backupRoot, filesystemRoot.id, result.backup_id), 'utf8')).toBe('keep me recoverable')
    expect(result).toMatchObject({ recoverable: true, trashed: true })
  })

  it('moves directories to the system trash without requiring a file backup', async () => {
    await mkdir(join(root, 'generated'))
    await writeFile(join(root, 'generated', 'report.txt'), 'report')
    const canonicalRoot = await realpath(root)

    const result = await service.execute('delete', filesystemRoot.id, { path: 'generated' }) as {
      backup_id?: string
      recoverable: boolean
      trashed: boolean
    }

    expect(trashedPaths).toEqual([join(canonicalRoot, 'generated')])
    expect(await readdir(join(root, 'generated.trashed'))).toEqual(['report.txt'])
    expect(result).toMatchObject({ recoverable: true, trashed: true })
    expect(result.backup_id).toBeUndefined()
  })

  it('throws os_file_permission_denied instead of not_found or empty results on root EPERM', async () => {
    await mkdir(join(root, 'Desktop'))
    await writeFile(join(root, 'Desktop', 'secret.txt'), 'locked')
    const deniedStat = new LocalFileService(
      [filesystemRoot],
      backupRoot,
      async () => undefined,
      lstat,
      undefined,
      readdir,
      async (candidate) => {
        if (candidate.endsWith('secret.txt')) {
          throw Object.assign(new Error(`EPERM: operation not permitted, lstat '${candidate}'`), { code: 'EPERM' })
        }
        return lstat(candidate)
      },
    )
    await expect(deniedStat.execute('read', filesystemRoot.id, { path: 'Desktop/secret.txt' })).rejects.toMatchObject({
      code: OS_FILE_PERMISSION_ERROR_CODE,
    })

    const deniedList = new LocalFileService(
      [filesystemRoot],
      backupRoot,
      async () => undefined,
      lstat,
      undefined,
      (async () => {
        throw Object.assign(new Error("EPERM: operation not permitted, scandir '/Users/alice/Desktop'"), {
          code: 'EPERM',
          path: '/Users/alice/Desktop',
        })
      }) as typeof readdir,
    )
    await expect(deniedList.execute('search', filesystemRoot.id, { path: 'Desktop', query: 'secret' })).rejects.toMatchObject({
      code: OS_FILE_PERMISSION_ERROR_CODE,
    })
    await expect(deniedList.execute('find', filesystemRoot.id, { path: 'Desktop', pattern: '*.txt' })).rejects.toMatchObject({
      code: OS_FILE_PERMISSION_ERROR_CODE,
    })
    await expect(deniedList.execute('grep', filesystemRoot.id, { path: 'Desktop', pattern: 'locked' })).rejects.toMatchObject({
      code: OS_FILE_PERMISSION_ERROR_CODE,
    })
  })

  it('distinguishes invalid root_id, unavailable roots, missing file, and OS permission denial messages', async () => {
    await expect(service.execute('read', 'workspace', { path: '周报/2026-W49.md' })).rejects.toMatchObject({
      code: 'filesystem_root_missing',
      params: { root_id: 'workspace' },
      message: expect.stringContaining('无效的文件系统根目录标识'),
    })
    await expect(service.execute('read', filesystemRoot.id, { path: 'missing.md' })).rejects.toMatchObject({
      code: 'not_found',
      message: expect.stringContaining('文件或目录不存在'),
    })
    const emptyRootService = new LocalFileService([], backupRoot, async () => undefined)
    await expect(emptyRootService.execute('read', 'filesystem-0', { path: 'missing.md' })).rejects.toMatchObject({
      code: 'filesystem_roots_unavailable',
      message: expect.stringContaining('当前没有可用的文件系统根目录'),
    })
  })

})

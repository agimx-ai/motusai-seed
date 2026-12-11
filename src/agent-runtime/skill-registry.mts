import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, open, opendir, readdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';
import * as unzipper from 'unzipper';
import type { BuiltinAgentSkillSummary } from '../shared/agent-runtime.js';

export type LoadedBuiltinSkill = BuiltinAgentSkillSummary & {
  content: string;
  directory: string;
};

export type LoadedSkillResource =
  | { kind: 'text'; body: string; mimeType: 'text/plain' }
  | { kind: 'image'; body: Buffer; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' };

export type SkillSourceAttachment = {
  name: string;
  mimeType: string;
  kind: 'text' | 'binary';
  data: string | Buffer;
};

export type SkillPackageFile = {
  path: string;
  body: Buffer;
  executable?: boolean;
};

const SKILL_TEXT_BYTE_LIMIT = 256 * 1024;
const SKILL_IMAGE_BYTE_LIMIT = 8 * 1024 * 1024;
const ARCHIVE_BYTE_LIMIT = 10 * 1024 * 1024;
const EXPANDED_BYTE_LIMIT = 32 * 1024 * 1024;
const FILE_BYTE_LIMIT = 8 * 1024 * 1024;
const FILE_COUNT_LIMIT = 512;

function parseFrontmatter(content: string): Record<string, string> {
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(content.replace(/\r\n?/g, '\n'));
  const fields: Record<string, string> = {};
  for (const line of match?.[1].split('\n') || []) {
    const entry = /^([a-z_]+):\s*(.+)$/.exec(line);
    if (entry) fields[entry[1]!] = entry[2]!.trim().replace(/^['"]|['"]$/g, '');
  }
  return fields;
}

function assertValidSkillId(id: string): string {
  if (!/^[a-z][a-z0-9-]{1,63}$/.test(id)) throw new Error(`Invalid skill id: ${id}`);
  return id;
}

function inferredSkillId(value: string): string {
  return assertValidSkillId(
    value
      .trim()
      .toLocaleLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, ''),
  );
}

function safeRelativePath(value: string): string {
  const normalized = value.replaceAll('\\', '/');
  if (!normalized || normalized.startsWith('/') || normalized.includes('\0')) {
    throw new Error('Skill package contains an unsafe path.');
  }
  const parts = normalized.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) {
    throw new Error('Skill package contains an unsafe path.');
  }
  return parts.join('/');
}

function validateSkillMarkdown(content: string): Record<string, string> {
  if (!content.startsWith('---\n') || Buffer.byteLength(content) > SKILL_TEXT_BYTE_LIMIT) {
    throw new Error('SKILL.md content is invalid.');
  }
  const fields = parseFrontmatter(content);
  if (!fields.name || !fields.description) {
    throw new Error('SKILL.md must declare name and description in frontmatter.');
  }
  return fields;
}

function assertInside(root: string, target: string): void {
  const rel = relative(root, target);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error('Skill attachment is outside its allowed directory.');
  }
}

async function readLocalSkillFile(
  filePath: string,
  name: string,
  limit: number,
  signal?: AbortSignal,
): Promise<{ body: Buffer; executable: boolean }> {
  signal?.throwIfAborted();
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  const file = await open(filePath, flags);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > limit) {
      throw new Error(`Skill file is invalid or too large: ${name}`);
    }
    const body = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < body.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await file.read(body, offset, body.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== info.size) throw new Error(`Skill file changed while reading: ${name}`);
    return { body: body.subarray(0, offset), executable: Boolean(info.mode & 0o111) };
  } finally {
    await file.close();
  }
}

async function readLocalSkillDirectory(root: string, signal?: AbortSignal): Promise<SkillPackageFile[]> {
  const manifestPath = join(root, 'SKILL.md');
  const manifest = await lstat(manifestPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw new Error('The attached Skill folder must contain a root SKILL.md.');
    throw error;
  });
  if (!manifest.isFile()) throw new Error('The attached Skill folder must contain a regular SKILL.md file.');
  const files: SkillPackageFile[] = [];
  let entries = 0;
  let bytes = 0;
  async function visit(directory: string, prefix: string): Promise<void> {
    signal?.throwIfAborted();
    if ((await realpath(directory)) !== directory) throw new Error('Skill folders cannot contain symbolic links.');
    for await (const entry of await opendir(directory)) {
      signal?.throwIfAborted();
      if (++entries > FILE_COUNT_LIMIT) throw new Error('Skill folder contains too many entries.');
      const entryRelPath = safeRelativePath(prefix + entry.name);
      const target = join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(target, `${entryRelPath}/`);
      } else if (entry.isFile()) {
        if ((await realpath(target)) !== target) throw new Error('Skill folders cannot contain symbolic links.');
        const limit = entryRelPath === 'SKILL.md' ? SKILL_TEXT_BYTE_LIMIT : FILE_BYTE_LIMIT;
        const file = await readLocalSkillFile(
          target,
          entryRelPath,
          Math.min(limit, EXPANDED_BYTE_LIMIT - bytes),
          signal,
        );
        bytes += file.body.byteLength;
        files.push({ path: entryRelPath, ...file });
      } else {
        throw new Error('Skill folders can only contain regular files and directories.');
      }
    }
  }
  await visit(root, '');
  return files;
}

async function archiveFiles(data: Buffer): Promise<SkillPackageFile[]> {
  if (!data.length || data.byteLength > ARCHIVE_BYTE_LIMIT) {
    throw new Error('Skill archive is empty or too large.');
  }
  const archive = await unzipper.Open.buffer(data);
  if (archive.files.length > FILE_COUNT_LIMIT) {
    throw new Error('Skill archive contains too many files.');
  }
  let expandedBytes = 0;
  const files: SkillPackageFile[] = [];
  for (const entry of archive.files) {
    const raw = entry as unknown as {
      path: string;
      type?: string;
      vars?: { externalFileAttributes?: number; uncompressedSize?: number };
    };
    const relPath = safeRelativePath(raw.path.replace(/\/$/, ''));
    const externalAttrs = raw.vars?.externalFileAttributes ?? 0;
    const unixMode = (externalAttrs >>> 16) & 0xffff;
    if (raw.type === 'SymbolicLink' || (unixMode & 0o170000) === 0o120000) {
      throw new Error('Skill archive cannot contain symbolic links.');
    }
    if (raw.type === 'Directory') continue;
    const declaredSize = raw.vars?.uncompressedSize ?? 0;
    if (declaredSize > FILE_BYTE_LIMIT) throw new Error(`Skill file is too large: ${relPath}`);
    const body = await entry.buffer();
    if (body.byteLength > FILE_BYTE_LIMIT) throw new Error(`Skill file is too large: ${relPath}`);
    expandedBytes += body.byteLength;
    if (expandedBytes > EXPANDED_BYTE_LIMIT) throw new Error('Expanded Skill archive is too large.');
    files.push({ path: relPath, body, ...(unixMode & 0o111 ? { executable: true } : {}) });
  }
  if (!files.length) throw new Error('Skill archive does not contain files.');
  const topLevels = new Set(files.map((file) => file.path.split('/')[0]));
  const hasRootManifest = files.some((file) => file.path === 'SKILL.md');
  if (!hasRootManifest && topLevels.size === 1) {
    const prefix = `${[...topLevels][0]}/`;
    return files.map((file) => ({ ...file, path: file.path.slice(prefix.length) }));
  }
  return files;
}

function selectSkillPackage(files: SkillPackageFile[], selector?: string) {
  const manifests = files.filter((file) => file.path === 'SKILL.md' || file.path.endsWith('/SKILL.md'));
  if (!manifests.length) throw new Error('Skill package does not contain SKILL.md.');
  const requested = selector?.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
  let selected = requested
    ? manifests.filter((file) => {
        const root = posix.dirname(file.path) === '.' ? '' : posix.dirname(file.path);
        return root === requested || posix.basename(root) === requested || file.path === `${requested}/SKILL.md`;
      })
    : manifests;
  if (requested && !selected.length && manifests.length === 1 && manifests[0]!.path === 'SKILL.md') {
    selected = manifests;
  }
  if (selected.length !== 1) {
    const choices = manifests
      .map((file) =>
        posix.dirname(file.path) === '.'
          ? parseFrontmatter(file.body.toString('utf8')).name || 'root'
          : posix.dirname(file.path),
      )
      .slice(0, 20);
    const suffix = choices.length
      ? ` Available Skills: ${choices.join(', ')}${manifests.length > choices.length ? ', …' : ''}.`
      : '';
    throw new Error(
      requested
        ? `Skill ${requested} was not found uniquely in the package.${suffix}`
        : `The package contains multiple Skills; specify which Skill to install.${suffix}`,
    );
  }
  const manifest = selected[0]!;
  const root = posix.dirname(manifest.path) === '.' ? '' : posix.dirname(manifest.path);
  const prefix = root ? `${root}/` : '';
  const packageFiles = files
    .filter((file) => !prefix || file.path.startsWith(prefix))
    .map((file) => ({ ...file, path: prefix ? file.path.slice(prefix.length) : file.path }));
  const content = manifest.body.toString('utf8').replace(/\r\n?/g, '\n');
  const fields = validateSkillMarkdown(content);
  const id =
    requested && !requested.includes('/')
      ? assertValidSkillId(requested)
      : root
        ? inferredSkillId(posix.basename(root))
        : inferredSkillId(fields.name!);
  return { id, files: packageFiles };
}

function githubSource(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('GitHub Skill URL is invalid.');
  }
  if (url.protocol !== 'https:' || url.hostname.toLocaleLowerCase() !== 'github.com') {
    throw new Error('Only HTTPS github.com Skill sources are supported.');
  }
  const parts = url.pathname
    .split('/')
    .filter(Boolean)
    .map((part) => decodeURIComponent(part));
  if (parts.length < 2 || !/^[A-Za-z0-9_.-]+$/.test(parts[0]!) || !/^[A-Za-z0-9_.-]+(?:\.git)?$/.test(parts[1]!)) {
    throw new Error('GitHub repository URL is invalid.');
  }
  const owner = parts[0]!;
  const repository = parts[1]!.replace(/\.git$/, '');
  const marker = parts[2];
  if (marker && marker !== 'tree' && marker !== 'blob') {
    throw new Error('GitHub URL must point to a repository or a Skill directory.');
  }
  const ref = marker ? parts[3] : undefined;
  let directory = marker ? parts.slice(4).join('/') : '';
  if (marker === 'blob' && posix.basename(directory).toLocaleLowerCase() === 'skill.md') {
    directory = posix.dirname(directory) === '.' ? '' : posix.dirname(directory);
  }
  return { owner, repository, ref, directory };
}

async function responseBuffer(response: Response): Promise<Buffer> {
  if (!response.ok) throw new Error(`Skill source download failed (${response.status}).`);
  const declaredSize = Number(response.headers.get('content-length') || 0);
  if (declaredSize > ARCHIVE_BYTE_LIMIT) throw new Error('Skill source archive is too large.');
  const body = Buffer.from(await response.arrayBuffer());
  if (body.byteLength > ARCHIVE_BYTE_LIMIT) throw new Error('Skill source archive is too large.');
  return body;
}

async function defaultGithubBranch(owner: string, repository: string): Promise<string> {
  const response = await fetch(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`,
    {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'MotusAI-Seed-Agent' },
    },
  );
  if (!response.ok) throw new Error(`Unable to resolve the GitHub repository default branch (${response.status}).`);
  const payload = (await response.json()) as { default_branch?: unknown };
  const branch = String(payload.default_branch || '');
  if (!branch || branch.length > 255) throw new Error('GitHub repository default branch is invalid.');
  return branch;
}

export class BuiltinSkillRegistry {
  private readonly root: string;

  constructor(dataPath: string) {
    this.root = join(dataPath, 'skills');
  }

  rootPath(): string {
    return this.root;
  }

  async initialize(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }

  async list(): Promise<LoadedBuiltinSkill[]> {
    await mkdir(this.root, { recursive: true });
    const entries = await readdir(this.root, { withFileTypes: true });
    const skills: LoadedBuiltinSkill[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      if (!/^[a-z][a-z0-9-]{1,63}$/.test(entry.name)) continue;
      const directory = join(this.root, entry.name);
      const content = await readFile(join(directory, 'SKILL.md'), 'utf8').catch(() => '');
      if (!content) continue;
      const fields = parseFrontmatter(content);
      skills.push({
        id: entry.name,
        name: fields.name || entry.name,
        description: fields.description || '',
        content,
        directory,
      });
    }
    return skills.sort((a, b) => a.id.localeCompare(b.id));
  }

  async summaries(): Promise<BuiltinAgentSkillSummary[]> {
    const all = await this.list();
    return all.map(({ id, name, description }) => ({ id, name, description }));
  }

  async selectByIds(ids: string[]): Promise<LoadedBuiltinSkill[]> {
    if (!ids.length) return [];
    const byId = new Map((await this.list()).map((item) => [item.id, item]));
    const selected: LoadedBuiltinSkill[] = [];
    const missing: string[] = [];
    for (const id of ids) {
      const skill = byId.get(id);
      if (!skill) missing.push(id);
      else selected.push(skill);
    }
    if (missing.length) throw new Error(`Selected Skill is not installed: ${missing.join(', ')}`);
    return selected;
  }

  async loadFromPaths(paths: string[]): Promise<LoadedBuiltinSkill[]> {
    if (!paths.length) return [];
    const loaded: LoadedBuiltinSkill[] = [];
    for (const filePath of paths) {
      if (!isAbsolute(filePath) || basename(filePath) !== 'SKILL.md') {
        throw new Error(`Invalid plugin skill path: ${filePath}`);
      }
      const content = await readFile(filePath, 'utf8');
      const fields = parseFrontmatter(content);
      const directory = dirname(filePath);
      const fallbackId = basename(directory);
      loaded.push({
        id: fields.name || fallbackId,
        name: fields.name || fallbackId,
        description: fields.description || '',
        content,
        directory,
      });
    }
    return loaded;
  }

  private async readFromDirectory(skillRoot: string, relativePath: string): Promise<LoadedSkillResource> {
    const isText = /\.(?:md|ya?ml|json|txt)$/i.test(relativePath);
    const imageExt = /\.(?:png|jpe?g|webp)$/i.exec(relativePath)?.[0].toLocaleLowerCase();
    if (!isText && !imageExt) {
      throw new Error('Only text references and PNG, JPEG, or WebP assets can be read from a Skill package.');
    }
    const target = await realpath(join(skillRoot, ...relativePath.split('/')));
    const withinPackage = relative(skillRoot, target);
    if (!withinPackage || withinPackage === '..' || withinPackage.startsWith(`..${sep}`) || isAbsolute(withinPackage)) {
      throw new Error('Skill reference path is outside the package.');
    }
    const info = await stat(target);
    if (!info.isFile() || info.size > (isText ? SKILL_TEXT_BYTE_LIMIT : SKILL_IMAGE_BYTE_LIMIT)) {
      throw new Error('Skill reference file is invalid or too large.');
    }
    if (isText) {
      return { kind: 'text', body: await readFile(target, 'utf8'), mimeType: 'text/plain' };
    }
    const mimeType = imageExt === '.png' ? 'image/png' : imageExt === '.webp' ? 'image/webp' : 'image/jpeg';
    return { kind: 'image', body: await readFile(target), mimeType };
  }

  async readResource(idValue: string, pathValue: string): Promise<LoadedSkillResource> {
    const id = assertValidSkillId(idValue);
    const relPath = safeRelativePath(pathValue);
    const skillRoot = await realpath(join(this.root, id));
    return await this.readFromDirectory(skillRoot, relPath);
  }

  async readAbsoluteResource(
    pathValue: string,
    bundledSkillPaths: readonly string[] = [],
  ): Promise<LoadedSkillResource | null> {
    if (!isAbsolute(pathValue)) return null;
    const absolute = await realpath(pathValue).catch(() => '');
    if (!absolute) return null;
    await this.initialize();
    const rootReal = await realpath(this.root);
    const relFromRoot = relative(rootReal, absolute);
    if (
      relFromRoot &&
      relFromRoot !== '..' &&
      !relFromRoot.startsWith(`..${sep}`) &&
      !isAbsolute(relFromRoot)
    ) {
      const [id, ...parts] = relFromRoot.split(sep);
      if (id && parts.length) {
        return await this.readResource(id, parts.join('/'));
      }
    }
    for (const manifest of bundledSkillPaths) {
      const skillRoot = await realpath(dirname(manifest)).catch(() => '');
      if (!skillRoot) continue;
      const rel = relative(skillRoot, absolute);
      if (rel && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
        const normalizedRel = rel.split(sep).join('/');
        return await this.readFromDirectory(skillRoot, safeRelativePath(normalizedRel));
      }
    }
    return null;
  }

  async install(idValue: string, content: string): Promise<LoadedBuiltinSkill> {
    const id = assertValidSkillId(idValue);
    const normalized = content.replace(/\r\n?/g, '\n');
    validateSkillMarkdown(normalized);
    return await this.installPackage(id, [{ path: 'SKILL.md', body: Buffer.from(normalized) }]);
  }

  async installArchive(data: Buffer, selector?: string): Promise<LoadedBuiltinSkill> {
    const selected = selectSkillPackage(await archiveFiles(data), selector);
    return await this.installPackage(selected.id, selected.files);
  }

  async installGithub(sourceUrl: string, selector?: string): Promise<LoadedBuiltinSkill> {
    const source = githubSource(sourceUrl);
    const ref = source.ref || (await defaultGithubBranch(source.owner, source.repository));
    const archiveUrl = `https://codeload.github.com/${encodeURIComponent(source.owner)}/${encodeURIComponent(source.repository)}/zip/${encodeURIComponent(ref)}`;
    const archive = await responseBuffer(
      await fetch(archiveUrl, { headers: { 'User-Agent': 'MotusAI-Seed-Agent' } }),
    );
    const requested = source.directory || selector;
    const selected = selectSkillPackage(await archiveFiles(archive), requested);
    const id = selector && !selector.includes('/') ? assertValidSkillId(selector) : selected.id;
    return await this.installPackage(id, selected.files);
  }

  async installAttachment(attachment: SkillSourceAttachment, selector?: string): Promise<LoadedBuiltinSkill> {
    if (attachment.kind === 'binary') {
      return await this.installArchive(
        Buffer.isBuffer(attachment.data) ? attachment.data : Buffer.from(attachment.data, 'base64'),
        selector,
      );
    }
    const normalized = (Buffer.isBuffer(attachment.data) ? attachment.data.toString('utf8') : attachment.data).replace(
      /\r\n?/g,
      '\n',
    );
    const fields = validateSkillMarkdown(normalized);
    const filename = posix.basename(attachment.name, posix.extname(attachment.name));
    const id = selector || inferredSkillId(filename.toLocaleLowerCase() === 'skill' ? fields.name! : filename);
    return await this.install(id, normalized);
  }

  async installLocalAttachment(
    targetPath: string,
    name: string,
    selector?: string,
    workspace?: string,
    signal?: AbortSignal,
  ): Promise<LoadedBuiltinSkill> {
    signal?.throwIfAborted();
    const root = workspace ? await realpath(workspace) : undefined;
    const requested = root ? resolve(root, targetPath) : targetPath;
    if (!isAbsolute(requested)) throw new Error('Skill attachment path must be absolute.');
    if (root) assertInside(root, requested);
    const info = await lstat(requested);
    if (!info.isFile() && !info.isDirectory()) {
      throw new Error('The Skill attachment must be a regular file or directory.');
    }
    const target = await realpath(requested);
    if (root) assertInside(root, target);
    if (info.isDirectory()) {
      const files = await readLocalSkillDirectory(target, signal);
      const manifest = files.find((file) => file.path === 'SKILL.md');
      if (!manifest) throw new Error('The attached Skill folder must contain a root SKILL.md.');
      const fields = validateSkillMarkdown(manifest.body.toString('utf8').replace(/\r\n?/g, '\n'));
      signal?.throwIfAborted();
      return await this.installPackage(selector || inferredSkillId(fields.name!), files);
    }
    const isArchive = /\.(?:zip|skill)$/i.test(name);
    if (!isArchive && !/\.(?:md|markdown)$/i.test(name)) {
      throw new Error('Attach a Skill folder, Markdown file, ZIP, or .skill package.');
    }
    const { body } = await readLocalSkillFile(
      target,
      name,
      isArchive ? ARCHIVE_BYTE_LIMIT : SKILL_TEXT_BYTE_LIMIT,
      signal,
    );
    signal?.throwIfAborted();
    return await this.installAttachment(
      {
        name,
        mimeType: isArchive ? 'application/zip' : 'text/markdown',
        kind: isArchive ? 'binary' : 'text',
        data: body,
      },
      selector,
    );
  }

  private async installPackage(idValue: string, files: SkillPackageFile[]): Promise<LoadedBuiltinSkill> {
    const id = assertValidSkillId(idValue);
    if (!files.length || files.length > FILE_COUNT_LIMIT) {
      throw new Error('Skill package contains an invalid number of files.');
    }
    let totalBytes = 0;
    const seenPaths = new Set<string>();
    for (const file of files) {
      file.path = safeRelativePath(file.path);
      if (seenPaths.has(file.path)) throw new Error(`Skill package contains a duplicate path: ${file.path}`);
      seenPaths.add(file.path);
      if (file.body.byteLength > FILE_BYTE_LIMIT) throw new Error(`Skill file is too large: ${file.path}`);
      totalBytes += file.body.byteLength;
      if (totalBytes > EXPANDED_BYTE_LIMIT) throw new Error('Skill package is too large.');
    }
    const manifest = files.find((file) => file.path === 'SKILL.md');
    if (!manifest) throw new Error('Skill package does not contain a root SKILL.md.');
    const content = manifest.body.toString('utf8').replace(/\r\n?/g, '\n');
    const fields = validateSkillMarkdown(content);
    manifest.body = Buffer.from(content);
    await this.initialize();
    const staging = join(this.root, `.install-${randomUUID()}`);
    const destination = join(this.root, id);
    const backup = join(this.root, `.backup-${id}-${randomUUID()}`);
    let backedUp = false;
    try {
      await mkdir(staging, { recursive: false, mode: 0o700 });
      for (const file of files) {
        const target = join(staging, ...file.path.split('/'));
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        await writeFile(target, file.body, { mode: file.executable ? 0o700 : 0o600, flag: 'wx' });
        await chmod(target, file.executable ? 0o700 : 0o600);
      }
      await rename(destination, backup).then(
        () => {
          backedUp = true;
        },
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        },
      );
      await rename(staging, destination);
      await rm(backup, { recursive: true, force: true });
    } catch (error) {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined);
      if (backedUp) await rename(backup, destination).catch(() => undefined);
      throw error;
    }
    return {
      id,
      name: fields.name!,
      description: fields.description!,
      content,
      directory: destination,
    };
  }

  async remove(id: string): Promise<void> {
    await rm(join(this.root, assertValidSkillId(id)), { recursive: true, force: true });
  }
}

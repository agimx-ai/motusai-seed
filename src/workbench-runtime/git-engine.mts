import fs from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import git from 'isomorphic-git';
import type { WorkbenchGitCommit } from '@motus-ai/seed-sdk/workbench/contracts';
import { WORKBENCH_GITIGNORE } from '@motus-ai/seed-sdk/workbench/runtime-docs';

const DEFAULT_AUTHOR = {
  name: 'MotusAI Seed',
  email: 'workbench@motusai.local',
};

function appRepoDir(rootDir: string, appId: string): string {
  return join(rootDir, 'apps', appId);
}

function isHiddenOrIgnoredPath(filepath: string): boolean {
  const normalized = filepath.replace(/\\/g, '/');
  if (normalized.split('/').some((part) => !part || part.startsWith('.'))) return true;
  if (normalized.split('/').some((part) => part === 'node_modules' || part === 'dist')) return true;
  if (/\.sqlite(?:-wal|-shm)?$/i.test(normalized)) return true;
  return false;
}

async function listAppTrackedFiles(appDir: string, relBase = ''): Promise<string[]> {
  const fullDir = relBase ? join(appDir, relBase) : appDir;
  const entries = await readdir(fullDir, { withFileTypes: true }).catch(() => []);
  const results: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') continue;
    if (/\.sqlite(?:-wal|-shm)?$/i.test(entry.name)) continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...(await listAppTrackedFiles(appDir, rel)));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results.sort();
}

export async function ensureAppGitRepo(rootDir: string, appId: string): Promise<string> {
  const appDir = appRepoDir(rootDir, appId);
  await mkdir(appDir, { recursive: true });
  const gitignorePath = join(appDir, '.gitignore');
  const existingIgnore = await readFile(gitignorePath, 'utf8').catch(() => null);
  if (existingIgnore !== WORKBENCH_GITIGNORE) {
    await writeFile(gitignorePath, WORKBENCH_GITIGNORE, 'utf8');
  }
  if (!fs.existsSync(join(appDir, '.git'))) {
    await git.init({ fs, dir: appDir, defaultBranch: 'main' });
  }
  return appDir;
}

export async function migrateLegacyAppGitIfNeeded(rootDir: string, appId: string): Promise<boolean> {
  const appDir = appRepoDir(rootDir, appId);
  if (!fs.existsSync(appDir) || fs.existsSync(join(appDir, '.git'))) {
    return false;
  }
  const files = await listAppTrackedFiles(appDir);
  if (files.length === 0) {
    return false;
  }
  await commitWorkbenchApp({
    rootDir,
    appId,
    message: `chore(${appId}): initialize standalone app git history`,
  });
  return true;
}

export async function commitWorkbenchApp(input: {
  rootDir: string;
  appId: string;
  message: string;
  sessionId?: string;
  userIntent?: string;
}): Promise<string> {
  const appDir = await ensureAppGitRepo(input.rootDir, input.appId);
  const files = ['.gitignore', ...(await listAppTrackedFiles(appDir))];
  for (const filepath of files) {
    if (fs.existsSync(join(appDir, filepath))) {
      await git.add({ fs, dir: appDir, filepath });
    }
  }
  // Stage deletions within apps/<appId> if any tracked source files were removed
  const matrix = await git.statusMatrix({ fs, dir: appDir });
  for (const [filepath, , workdirStatus] of matrix) {
    if (workdirStatus === 0) {
      await git.remove({ fs, dir: appDir, filepath });
    }
  }

  const trailers: string[] = [];
  if (input.sessionId) trailers.push(`Pi-Session: ${input.sessionId}`);
  if (input.userIntent) trailers.push(`User-Intent: ${input.userIntent.replace(/\s+/g, ' ').slice(0, 160)}`);
  const fullMessage = trailers.length ? `${input.message.trim()}\n\n${trailers.join('\n')}` : input.message.trim();

  return await git.commit({
    fs,
    dir: appDir,
    message: fullMessage,
    author: DEFAULT_AUTHOR,
  });
}

export async function listWorkbenchCommits(input: {
  rootDir: string;
  appId?: string;
  limit?: number;
}): Promise<WorkbenchGitCommit[]> {
  if (!input.appId) return [];
  const appDir = appRepoDir(input.rootDir, input.appId);
  if (!fs.existsSync(join(appDir, '.git'))) return [];

  const logs = await git.log({ fs, dir: appDir, depth: Math.min(50, Math.max(1, input.limit ?? 20)) }).catch(() => []);
  const results: WorkbenchGitCommit[] = [];
  for (const entry of logs) {
    const hasBackup = fs.existsSync(join(input.rootDir, '.data-backups', input.appId, `${entry.oid}.sqlite`));
    results.push({
      oid: entry.oid,
      message: entry.commit.message.trim(),
      timestamp: entry.commit.author.timestamp * 1000,
      author: entry.commit.author.name,
      ...(hasBackup ? { hasSchemaBackup: true } : {}),
    });
  }
  return results;
}

export async function readAppFilesAtCommit(rootDir: string, appId: string, oid: string): Promise<Record<string, string>> {
  const appDir = appRepoDir(rootDir, appId);
  if (!fs.existsSync(join(appDir, '.git'))) return {};
  const files: Record<string, string> = {};
  const list = await git.listFiles({ fs, dir: appDir, ref: oid }).catch(() => []);
  for (const filepath of list) {
    const rel = filepath.replace(/\\/g, '/');
    if (isHiddenOrIgnoredPath(rel)) continue;
    try {
      const { blob } = await git.readBlob({ fs, dir: appDir, oid, filepath });
      files[rel] = Buffer.from(blob).toString('utf8');
    } catch {
      // Skip unreadable blobs
    }
  }
  return files;
}

export async function diffWorkbenchApp(input: {
  rootDir: string;
  appId: string;
  oid?: string;
}): Promise<{ appId: string; targetOid: string; changedFiles: Array<{ file: string; before: string; after: string }> }> {
  const appDir = appRepoDir(input.rootDir, input.appId);
  if (!fs.existsSync(join(appDir, '.git'))) {
    return { appId: input.appId, targetOid: '', changedFiles: [] };
  }
  const logs = await git.log({ fs, dir: appDir, depth: 2 }).catch(() => []);
  const targetOid = input.oid || logs[0]?.oid || '';
  if (!targetOid) return { appId: input.appId, targetOid: '', changedFiles: [] };
  const baseFiles = await readAppFilesAtCommit(input.rootDir, input.appId, targetOid);
  const currentPaths = await listAppTrackedFiles(appDir);
  const currentFiles: Record<string, string> = {};
  for (const rel of currentPaths) {
    currentFiles[rel] = await readFile(join(appDir, rel), 'utf8');
  }
  const allKeys = new Set([...Object.keys(baseFiles), ...Object.keys(currentFiles)]);
  const changedFiles: Array<{ file: string; before: string; after: string }> = [];
  for (const file of [...allKeys].sort()) {
    const before = baseFiles[file] ?? '';
    const after = currentFiles[file] ?? '';
    if (before !== after) changedFiles.push({ file, before, after });
  }
  return { appId: input.appId, targetOid, changedFiles };
}

export async function revertWorkbenchAppCode(input: {
  rootDir: string;
  appId: string;
  targetOid: string;
}): Promise<{ restoredFiles: string[]; commitOid: string }> {
  const appFiles = await readAppFilesAtCommit(input.rootDir, input.appId, input.targetOid);
  const restoredFiles = Object.keys(appFiles).sort();
  if (!restoredFiles.length) {
    throw Object.assign(new Error(`No source files found for app "${input.appId}" at commit ${input.targetOid}.`), {
      code: 'git_revert_empty',
    });
  }
  const appDir = appRepoDir(input.rootDir, input.appId);
  await mkdir(appDir, { recursive: true });
  // Remove current source files (never touching .git, .gitignore, or data.sqlite)
  const existing = await listAppTrackedFiles(appDir);
  for (const rel of existing) {
    if (!(rel in appFiles)) {
      await rm(join(appDir, rel), { force: true });
    }
  }
  for (const [rel, content] of Object.entries(appFiles)) {
    const dest = join(appDir, rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content, 'utf8');
  }
  const commitOid = await commitWorkbenchApp({
    rootDir: input.rootDir,
    appId: input.appId,
    message: `revert(${input.appId}): restore source from ${input.targetOid.slice(0, 7)}`,
  });
  return { restoredFiles, commitOid };
}

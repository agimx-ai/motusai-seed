import fs from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import git from 'isomorphic-git';
import type { WorkbenchGitCommit } from '@motus-ai/workbench-sdk/contracts';

const DEFAULT_AUTHOR = {
  name: 'MotusAI Seed',
  email: 'workbench@motusai.local',
};

async function listTrackedFiles(rootDir: string, relBase: string): Promise<string[]> {
  const fullDir = join(rootDir, relBase);
  const entries = await readdir(fullDir, { withFileTypes: true }).catch(() => []);
  const results: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') continue;
    if (/\.sqlite(?:-wal|-shm)?$/i.test(entry.name)) continue;
    const rel = join(relBase, entry.name).replace(/\\/g, '/');
    if (entry.isDirectory()) {
      results.push(...(await listTrackedFiles(rootDir, rel)));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

export async function commitWorkbenchApp(input: {
  rootDir: string;
  appId: string;
  message: string;
  sessionId?: string;
  userIntent?: string;
}): Promise<string> {
  const appRel = `apps/${input.appId}`;
  const files = ['workbench.json', ...(await listTrackedFiles(input.rootDir, appRel))];
  for (const filepath of files) {
    if (fs.existsSync(join(input.rootDir, filepath))) {
      await git.add({ fs, dir: input.rootDir, filepath });
    }
  }
  // Stage deletions within apps/<appId> if any source files were removed
  const matrix = await git.statusMatrix({ fs, dir: input.rootDir, filepaths: [appRel] });
  for (const [filepath, , workdirStatus] of matrix) {
    if (workdirStatus === 0) {
      await git.remove({ fs, dir: input.rootDir, filepath });
    }
  }

  const trailers: string[] = [];
  if (input.sessionId) trailers.push(`Pi-Session: ${input.sessionId}`);
  if (input.userIntent) trailers.push(`User-Intent: ${input.userIntent.replace(/\s+/g, ' ').slice(0, 160)}`);
  const fullMessage = trailers.length ? `${input.message.trim()}\n\n${trailers.join('\n')}` : input.message.trim();

  return await git.commit({
    fs,
    dir: input.rootDir,
    message: fullMessage,
    author: DEFAULT_AUTHOR,
  });
}

export async function listWorkbenchCommits(input: {
  rootDir: string;
  appId?: string;
  limit?: number;
}): Promise<WorkbenchGitCommit[]> {
  const logs = await git.log({ fs, dir: input.rootDir, depth: Math.min(50, Math.max(1, input.limit ?? 20)) }).catch(() => []);
  const results: WorkbenchGitCommit[] = [];
  for (const entry of logs) {
    const hasBackup = input.appId
      ? fs.existsSync(join(input.rootDir, '.data-backups', input.appId, `${entry.oid}.sqlite`))
      : false;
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
  const appPrefix = `apps/${appId}/`;
  const files: Record<string, string> = {};
  const list = await git.listFiles({ fs, dir: rootDir, ref: oid }).catch(() => []);
  for (const filepath of list) {
    if (!filepath.startsWith(appPrefix)) continue;
    const rel = relative(`apps/${appId}`, filepath).replace(/\\/g, '/');
    try {
      const { blob } = await git.readBlob({ fs, dir: rootDir, oid, filepath });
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
  const logs = await git.log({ fs, dir: input.rootDir, depth: 2 }).catch(() => []);
  const targetOid = input.oid || logs[0]?.oid || '';
  if (!targetOid) return { appId: input.appId, targetOid: '', changedFiles: [] };
  const baseFiles = await readAppFilesAtCommit(input.rootDir, input.appId, targetOid);
  const currentPaths = await listTrackedFiles(input.rootDir, `apps/${input.appId}`);
  const currentFiles: Record<string, string> = {};
  for (const filepath of currentPaths) {
    const rel = relative(`apps/${input.appId}`, filepath).replace(/\\/g, '/');
    currentFiles[rel] = await readFile(join(input.rootDir, filepath), 'utf8');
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
  const appDir = join(input.rootDir, 'apps', input.appId);
  await fs.promises.mkdir(appDir, { recursive: true });
  // Remove current source files (never touching data.sqlite)
  const existing = await listTrackedFiles(input.rootDir, `apps/${input.appId}`);
  for (const rel of existing) {
    const short = relative(`apps/${input.appId}`, rel).replace(/\\/g, '/');
    if (!(short in appFiles)) {
      await fs.promises.rm(join(input.rootDir, rel), { force: true });
    }
  }
  for (const [rel, content] of Object.entries(appFiles)) {
    const dest = join(appDir, rel);
    await fs.promises.mkdir(join(dest, '..'), { recursive: true });
    await fs.promises.writeFile(dest, content, 'utf8');
  }
  const commitOid = await commitWorkbenchApp({
    rootDir: input.rootDir,
    appId: input.appId,
    message: `revert(${input.appId}): restore source from ${input.targetOid.slice(0, 7)}`,
  });
  return { restoredFiles, commitOid };
}

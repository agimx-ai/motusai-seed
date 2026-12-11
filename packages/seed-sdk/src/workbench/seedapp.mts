import { createWriteStream } from 'node:fs';
import { createRequire } from 'node:module';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, posix, relative } from 'node:path';
import type unzipperType from 'unzipper';
import {
  WORKBENCH_API_VERSION,
  WorkbenchAppMetaSchema,
  type DataCatalog,
  type SeedAppImportInspection,
  type WorkbenchAppMeta,
  type WorkbenchVerifyIssue,
} from './contracts.js';
import { ensureAppDependencies } from './packages.mjs';
import { verifyWorkbenchApp } from './verify.mjs';

const require = createRequire(import.meta.url);
type ZipArchiveInstance = {
  on(event: string, listener: (...args: unknown[]) => void): void;
  pipe(dest: NodeJS.WritableStream): void;
  file(source: string, data: { name: string }): void;
  append(source: string | Buffer, data: { name: string }): void;
  finalize(): Promise<void> | void;
};
const archiverModule = require('archiver') as
  | { ZipArchive?: new (options?: Record<string, unknown>) => ZipArchiveInstance }
  | ((format: string, options?: Record<string, unknown>) => ZipArchiveInstance);
const createZipArchive = (): ZipArchiveInstance => {
  if (typeof archiverModule === 'function') return archiverModule('zip', { zlib: { level: 9 } });
  if (archiverModule.ZipArchive) return new archiverModule.ZipArchive({ zlib: { level: 9 } });
  throw new Error('Unsupported archiver module export.');
};
const rawUnzipper = require('unzipper') as typeof unzipperType | { default?: typeof unzipperType };
const unzipper = ('Open' in rawUnzipper ? rawUnzipper : rawUnzipper.default!) as typeof unzipperType;

const ALLOWED_ARCHIVE_EXTENSIONS = new Set(['.json', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.css', '.md']);
const MAX_ARCHIVE_FILES = 100;
const MAX_ARCHIVE_BYTES = 5 * 1024 * 1024;

function isSafeArchivePath(entryPath: string): boolean {
  const normalized = posix.normalize(entryPath.replace(/\\/g, '/'));
  if (!normalized || normalized.startsWith('/') || normalized.startsWith('..') || normalized.includes('/../')) {
    return false;
  }
  if (normalized.split('/').some((part) => part === 'node_modules' || part === '.git' || part === 'dist')) {
    return false;
  }
  if (/\.sqlite(?:-wal|-shm)?$/i.test(normalized)) return false;
  return ALLOWED_ARCHIVE_EXTENSIONS.has(extname(normalized).toLowerCase());
}

async function walkPackableFiles(rootDir: string, current = rootDir): Promise<string[]> {
  const entries = await readdir(current, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist') continue;
    const full = join(current, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkPackableFiles(rootDir, full)));
    } else if (entry.isFile()) {
      const rel = relative(rootDir, full).replace(/\\/g, '/');
      if (isSafeArchivePath(rel)) files.push(rel);
    }
  }
  return files.sort();
}

export async function packWorkbenchApp(input: {
  sourceDir: string;
  outputFile: string;
  extraFiles?: Record<string, string>;
}): Promise<{ outputFile: string; files: string[]; meta: WorkbenchAppMeta }> {
  const rawMeta = await readFile(join(input.sourceDir, 'meta.json'), 'utf8');
  const meta = WorkbenchAppMetaSchema.parse(JSON.parse(rawMeta));
  const diskFiles = await walkPackableFiles(input.sourceDir);
  if (!diskFiles.includes('meta.json') || !diskFiles.includes('App.tsx')) {
    throw new Error('App directory must contain meta.json and App.tsx.');
  }
  const diskSet = new Set(diskFiles);
  const resolvedExtras: Array<{ name: string; content: string }> = [];
  if (input.extraFiles) {
    for (const [rawRel, content] of Object.entries(input.extraFiles)) {
      const normalized = posix.normalize(rawRel.replace(/\\/g, '/').replace(/^\/+/, ''));
      if (!normalized || diskSet.has(normalized) || !isSafeArchivePath(normalized)) continue;
      diskSet.add(normalized);
      resolvedExtras.push({ name: normalized, content });
    }
  }
  const files = [...diskSet].sort();
  await mkdir(dirname(input.outputFile), { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const output = createWriteStream(input.outputFile);
    const archive = createZipArchive();
    output.on('close', () => resolve());
    output.on('error', reject);
    archive.on('error', reject);
    archive.pipe(output);
    for (const rel of diskFiles) {
      archive.file(join(input.sourceDir, rel), { name: rel });
    }
    for (const extra of resolvedExtras) {
      archive.append(extra.content, { name: extra.name });
    }
    void archive.finalize();
  });
  return { outputFile: input.outputFile, files, meta };
}

/**
 * Zero-Trust import inspector for externally built .seedapp archives (e.g. from Codex / WorkBuddy).
 * Extracts into an isolated staging directory, rejects sqlite/node_modules/unsafe paths,
 * validates workbenchApiVersion, and runs full shared verifyWorkbenchApp().
 */
export async function inspectSeedAppArchive(input: {
  archivePath: string;
  extractDir: string;
  workbenchRoot: string;
  catalog?: DataCatalog | null;
}): Promise<SeedAppImportInspection> {
  const issues: WorkbenchVerifyIssue[] = [];
  const acceptedFiles: string[] = [];
  const rejectedFiles: string[] = [];

  const fileStat = await stat(input.archivePath);
  if (!fileStat.isFile() || fileStat.size > MAX_ARCHIVE_BYTES) {
    return {
      ok: false,
      files: [],
      rejectedFiles: [],
      requestedDatasets: [],
      requestedCapabilities: [],
      issues: [{ stage: 'security', severity: 'error', message: 'Archive is missing or exceeds the 5 MiB limit.' }],
    };
  }

  const directory = await unzipper.Open.file(input.archivePath);
  let totalBytes = 0;
  await mkdir(input.extractDir, { recursive: true });

  for (const entry of directory.files) {
    if (entry.type !== 'File') continue;
    const rel = entry.path.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!isSafeArchivePath(rel)) {
      rejectedFiles.push(rel);
      continue;
    }
    if (acceptedFiles.length >= MAX_ARCHIVE_FILES) {
      issues.push({ stage: 'security', severity: 'error', message: 'Archive exceeds maximum file count.' });
      break;
    }
    const content = await entry.buffer();
    totalBytes += content.byteLength;
    if (totalBytes > MAX_ARCHIVE_BYTES) {
      issues.push({ stage: 'security', severity: 'error', message: 'Uncompressed archive exceeds 5 MiB.' });
      break;
    }
    const dest = join(input.extractDir, rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content);
    acceptedFiles.push(rel);
  }

  let meta: WorkbenchAppMeta | undefined;
  try {
    const rawMeta = await readFile(join(input.extractDir, 'meta.json'), 'utf8');
    const parsed = JSON.parse(rawMeta) as Record<string, unknown>;
    if (parsed.workbenchApiVersion !== undefined && parsed.workbenchApiVersion !== WORKBENCH_API_VERSION) {
      issues.push({
        stage: 'meta',
        severity: 'error',
        file: 'meta.json',
        message: `Unsupported workbenchApiVersion: ${String(parsed.workbenchApiVersion)} (expected ${WORKBENCH_API_VERSION}).`,
      });
    } else {
      meta = WorkbenchAppMetaSchema.parse(parsed);
    }
  } catch (error) {
    issues.push({
      stage: 'meta',
      severity: 'error',
      file: 'meta.json',
      message: error instanceof Error ? error.message : String(error),
    });
  }

  if (meta && !issues.some((issue) => issue.severity === 'error')) {
    let pkgPaths: { nodeModulesDir: string; fallbackDtsPath: string } | undefined;
    if (meta.dependencies && Object.keys(meta.dependencies).length > 0) {
      try {
        const ensured = await ensureAppDependencies({
          workbenchRoot: input.workbenchRoot,
          appId: meta.id,
          dependencies: meta.dependencies,
        });
        pkgPaths = {
          nodeModulesDir: ensured.nodeModulesDir,
          fallbackDtsPath: ensured.fallbackDtsPath,
        };
      } catch (error) {
        issues.push({
          stage: 'bundle',
          severity: 'error',
          file: 'meta.json',
          message: `Failed to resolve archive dependencies: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
    if (!issues.some((issue) => issue.severity === 'error')) {
      const verified = await verifyWorkbenchApp({
        workbenchRoot: input.workbenchRoot,
        appId: meta.id,
        sourceDir: input.extractDir,
        catalog: input.catalog,
        runTypecheck: false,
        ...(pkgPaths ? { nodeModulesDir: pkgPaths.nodeModulesDir, fallbackDtsPath: pkgPaths.fallbackDtsPath } : {}),
      });
      issues.push(...verified.result.issues);
    }
  }

  return {
    ok: Boolean(meta && !issues.some((issue) => issue.severity === 'error')),
    ...(meta ? { meta } : {}),
    files: acceptedFiles.sort(),
    rejectedFiles: rejectedFiles.sort(),
    requestedDatasets: meta?.datasets ?? [],
    requestedCapabilities: meta?.capabilities ?? [],
    issues,
  };
}

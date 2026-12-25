import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { createRequire } from 'node:module';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, posix, relative } from 'node:path';
import type unzipperType from 'unzipper';
import {
  WORKBENCH_API_VERSION,
  WorkbenchAppMetaSchema,
  type DataCatalog,
  type SeedAppImportCollectionSummary,
  type SeedAppImportInspection,
  type SeedAppImportPlaybookSummary,
  type WorkbenchAppMeta,
  type WorkbenchVerifyIssue,
} from './contracts.js';
import { ensureAppDependencies, type FetchLike } from './packages.mjs';
import { verifyWorkbenchApp } from './verify.mjs';

export const SEEDAPP_PREBUILT_BUNDLE_FILE = '.seedapp-bundle.json';

export type SeedAppPrebuiltBundleInput = {
  bundleJs: string;
  appCss: string;
  bundleHash?: string;
};

export type SeedAppArchiveInspectionResult = SeedAppImportInspection & {
  prebuiltBundle?: SeedAppPrebuiltBundleInput;
};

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
const BUNDLED_PLAYBOOK_PATH_RE = /^playbooks\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,79})\.ya?ml$/i;
const BUNDLED_PLAYBOOK_SNAPSHOTS_PATH_RE = /^playbooks\/([a-zA-Z0-9][a-zA-Z0-9_-]{0,79})\.snapshots\.json$/i;
const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const MAX_PREBUILT_BUNDLE_JS_BYTES = 8 * 1024 * 1024;
const MAX_PREBUILT_BUNDLE_CSS_BYTES = 2 * 1024 * 1024;
const MAX_PREBUILT_BUNDLE_FILE_BYTES = 12 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;

function computeArchiveSourceTreeHash(files: Record<string, string>): string {
  const normalized: Record<string, string> = {};
  for (const [rawPath, content] of Object.entries(files)) {
    const clean = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!clean) continue;
    normalized[clean] = content;
  }
  const sortedKeys = Object.keys(normalized).sort((a, b) => a.localeCompare(b));
  const canonical = sortedKeys.map((key) => `${key}\0${normalized[key]}`).join('\n---\n');
  return createHash('sha256').update(canonical).digest('hex');
}

function collectBundledCollections(sourceContents: Record<string, string>): SeedAppImportCollectionSummary[] {
  const results: SeedAppImportCollectionSummary[] = [];
  for (const [rel, raw] of Object.entries(sourceContents)) {
    const match = /^collections\/([a-z][a-z0-9_]{0,63})\.json$/i.exec(rel);
    if (!match) continue;
    const slug = match[1]!;
    try {
      const parsed = JSON.parse(raw) as { display_name?: unknown; fields?: unknown };
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.fields)) continue;
      const displayName =
        typeof parsed.display_name === 'string' && parsed.display_name.trim() ? parsed.display_name.trim() : slug;
      results.push({
        slug,
        displayName,
        fieldCount: parsed.fields.length,
      });
    } catch {
      // Ignore malformed bundled collection descriptors
    }
  }
  return results.sort((a, b) => a.slug.localeCompare(b.slug));
}

function stripYamlScalarQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function collectBundledPlaybooks(sourceContents: Record<string, string>): SeedAppImportPlaybookSummary[] {
  const snapshotCounts = new Map<string, number>();
  for (const [rel, raw] of Object.entries(sourceContents)) {
    const snapMatch = BUNDLED_PLAYBOOK_SNAPSHOTS_PATH_RE.exec(rel);
    if (!snapMatch) continue;
    const slug = snapMatch[1]!;
    try {
      const parsed = JSON.parse(raw) as { version?: unknown; snapshots?: Record<string, unknown> };
      if (parsed && parsed.version === 1 && parsed.snapshots && typeof parsed.snapshots === 'object') {
        snapshotCounts.set(slug, Object.keys(parsed.snapshots).length);
      }
    } catch {
      // Malformed sidecar snapshots are caught by verifyWorkbenchApp
    }
  }
  const results: SeedAppImportPlaybookSummary[] = [];
  for (const [rel, raw] of Object.entries(sourceContents)) {
    const match = BUNDLED_PLAYBOOK_PATH_RE.exec(rel);
    if (!match) continue;
    const slug = match[1]!;
    const nameMatch = /^name\s*:\s*(.+)$/m.exec(raw);
    const originMatch = /^site_origin\s*:\s*(.+)$/m.exec(raw);
    const riskMatch = /^risk_level\s*:\s*(read|write|external_impact)\b/m.exec(raw);
    const stepMatches = raw.match(/^\s*-\s+(?:id|action)\s*:/gm);
    const name = nameMatch?.[1] ? stripYamlScalarQuotes(nameMatch[1]) || slug : slug;
    const siteOrigin = originMatch?.[1] ? stripYamlScalarQuotes(originMatch[1]) : undefined;
    const riskLevel = riskMatch?.[1] as SeedAppImportPlaybookSummary['riskLevel'] | undefined;
    const snapshotCount = snapshotCounts.get(slug);
    results.push({
      slug,
      name: name.slice(0, 100),
      ...(siteOrigin ? { siteOrigin: siteOrigin.slice(0, 200) } : {}),
      ...(riskLevel ? { riskLevel } : {}),
      stepCount: stepMatches ? stepMatches.length : 0,
      ...(snapshotCount && snapshotCount > 0 ? { snapshotCount } : {}),
    });
  }
  return results.sort((a, b) => a.slug.localeCompare(b.slug));
}

function parsePrebuiltBundlePayload(
  rawBuffer: Buffer,
  expectedSourceTreeHash: string,
): SeedAppPrebuiltBundleInput | undefined {
  if (rawBuffer.byteLength > MAX_PREBUILT_BUNDLE_FILE_BYTES) return undefined;
  try {
    const parsed = JSON.parse(rawBuffer.toString('utf8')) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
    if (parsed.version !== 1) return undefined;
    if (typeof parsed.bundleJs !== 'string' || !parsed.bundleJs.trim()) return undefined;
    if (typeof parsed.appCss !== 'string') return undefined;
    if (Buffer.byteLength(parsed.bundleJs, 'utf8') > MAX_PREBUILT_BUNDLE_JS_BYTES) return undefined;
    if (Buffer.byteLength(parsed.appCss, 'utf8') > MAX_PREBUILT_BUNDLE_CSS_BYTES) return undefined;
    if (typeof parsed.sourceTreeHash !== 'string' || parsed.sourceTreeHash !== expectedSourceTreeHash) {
      return undefined;
    }
    const bundleHash =
      typeof parsed.bundleHash === 'string' && parsed.bundleHash.trim() ? parsed.bundleHash.trim() : undefined;
    return {
      bundleJs: parsed.bundleJs,
      appCss: parsed.appCss,
      ...(bundleHash ? { bundleHash } : {}),
    };
  } catch {
    return undefined;
  }
}

function isSafeArchivePath(entryPath: string): boolean {
  const normalized = posix.normalize(entryPath.replace(/\\/g, '/'));
  if (!normalized || normalized.startsWith('/') || normalized.startsWith('..') || normalized.includes('/../')) {
    return false;
  }
  if (normalized.split('/').some((part) => part === 'node_modules' || part === '.git' || part === 'dist')) {
    return false;
  }
  if (/\.sqlite(?:-wal|-shm)?$/i.test(normalized)) return false;
  if (BUNDLED_PLAYBOOK_PATH_RE.test(normalized) || BUNDLED_PLAYBOOK_SNAPSHOTS_PATH_RE.test(normalized)) return true;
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
  overrideFiles?: Record<string, string>;
  prebuiltBundle?: SeedAppPrebuiltBundleInput;
}): Promise<{ outputFile: string; files: string[]; meta: WorkbenchAppMeta; hasPrebuiltBundle: boolean }> {
  const rawMeta = input.overrideFiles?.['meta.json'] ?? (await readFile(join(input.sourceDir, 'meta.json'), 'utf8'));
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
      if (
        !normalized ||
        normalized === SEEDAPP_PREBUILT_BUNDLE_FILE ||
        diskSet.has(normalized) ||
        !isSafeArchivePath(normalized)
      ) {
        continue;
      }
      diskSet.add(normalized);
      resolvedExtras.push({ name: normalized, content });
    }
  }

  let prebuiltPayload: string | undefined;
  const candidate = input.prebuiltBundle;
  if (
    candidate &&
    typeof candidate.bundleJs === 'string' &&
    candidate.bundleJs.trim() &&
    typeof candidate.appCss === 'string' &&
    Buffer.byteLength(candidate.bundleJs, 'utf8') <= MAX_PREBUILT_BUNDLE_JS_BYTES &&
    Buffer.byteLength(candidate.appCss, 'utf8') <= MAX_PREBUILT_BUNDLE_CSS_BYTES
  ) {
    const sourceMap: Record<string, string> = {};
    for (const rel of diskFiles) {
      sourceMap[rel] =
        input.overrideFiles && Object.prototype.hasOwnProperty.call(input.overrideFiles, rel)
          ? input.overrideFiles[rel]!
          : await readFile(join(input.sourceDir, rel), 'utf8');
    }
    for (const extra of resolvedExtras) {
      sourceMap[extra.name] = extra.content;
    }
    const sourceTreeHash = computeArchiveSourceTreeHash(sourceMap);
    const bundleHash =
      typeof candidate.bundleHash === 'string' && candidate.bundleHash.trim()
        ? candidate.bundleHash.trim()
        : createHash('sha256')
            .update(`${candidate.bundleJs}\n${candidate.appCss}`)
            .digest('hex')
            .slice(0, 16);
    const serialized = JSON.stringify({
      version: 1,
      bundleJs: candidate.bundleJs,
      appCss: candidate.appCss,
      bundleHash,
      sourceTreeHash,
    });
    if (Buffer.byteLength(serialized, 'utf8') <= MAX_PREBUILT_BUNDLE_FILE_BYTES) {
      prebuiltPayload = serialized;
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
      if (input.overrideFiles && Object.prototype.hasOwnProperty.call(input.overrideFiles, rel)) {
        archive.append(input.overrideFiles[rel]!, { name: rel });
      } else {
        archive.file(join(input.sourceDir, rel), { name: rel });
      }
    }
    for (const extra of resolvedExtras) {
      archive.append(extra.content, { name: extra.name });
    }
    if (prebuiltPayload !== undefined) {
      archive.append(prebuiltPayload, { name: SEEDAPP_PREBUILT_BUNDLE_FILE });
    }
    void archive.finalize();
  });
  return {
    outputFile: input.outputFile,
    files,
    meta,
    hasPrebuiltBundle: prebuiltPayload !== undefined,
  };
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
  fetchImpl?: FetchLike;
}): Promise<SeedAppArchiveInspectionResult> {
  const issues: WorkbenchVerifyIssue[] = [];
  const acceptedFiles: string[] = [];
  const rejectedFiles: string[] = [];
  const sourceContents: Record<string, string> = {};
  let rawPrebuiltBundle: Buffer | undefined;

  const fileStat = await stat(input.archivePath);
  if (!fileStat.isFile() || fileStat.size > MAX_ARCHIVE_BYTES) {
    return {
      ok: false,
      files: [],
      rejectedFiles: [],
      requestedDatasets: [],
      requestedCapabilities: [],
      issues: [{ stage: 'security', severity: 'error', message: 'Archive is missing or exceeds the 16 MiB limit.' }],
    };
  }

  const directory = await unzipper.Open.file(input.archivePath);
  let totalSourceBytes = 0;
  await mkdir(input.extractDir, { recursive: true });

  for (const entry of directory.files) {
    if (entry.type !== 'File') continue;
    const rel = entry.path.replace(/\\/g, '/').replace(/^\.\//, '');
    if (rel === SEEDAPP_PREBUILT_BUNDLE_FILE) {
      const bundleBuf = await entry.buffer();
      if (!rawPrebuiltBundle && bundleBuf.byteLength <= MAX_PREBUILT_BUNDLE_FILE_BYTES) {
        rawPrebuiltBundle = bundleBuf;
      }
      continue;
    }
    if (!isSafeArchivePath(rel)) {
      rejectedFiles.push(rel);
      continue;
    }
    const content = await entry.buffer();
    totalSourceBytes += content.byteLength;
    if (totalSourceBytes > MAX_SOURCE_BYTES) {
      issues.push({ stage: 'security', severity: 'error', message: 'Uncompressed archive source exceeds 5 MiB.' });
      break;
    }
    const dest = join(input.extractDir, rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content);
    sourceContents[rel] = content.toString('utf8');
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

  const extractedSourceTreeHash = computeArchiveSourceTreeHash(sourceContents);
  const prebuiltBundle = rawPrebuiltBundle
    ? parsePrebuiltBundlePayload(rawPrebuiltBundle, extractedSourceTreeHash)
    : undefined;

  if (meta && !issues.some((issue) => issue.severity === 'error')) {
    let pkgPaths: { nodeModulesDir: string; fallbackDtsPath: string } | undefined;
    if (!prebuiltBundle && meta.dependencies && Object.keys(meta.dependencies).length > 0) {
      try {
        const ensured = await ensureAppDependencies({
          workbenchRoot: input.workbenchRoot,
          appId: meta.id,
          dependencies: meta.dependencies,
          ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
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
        ...(prebuiltBundle
          ? { prebuiltBundle }
          : pkgPaths
            ? { nodeModulesDir: pkgPaths.nodeModulesDir, fallbackDtsPath: pkgPaths.fallbackDtsPath }
            : {}),
      });
      issues.push(...verified.result.issues);
    }
  }

  const bundledCollections = collectBundledCollections(sourceContents);
  const bundledPlaybooks = collectBundledPlaybooks(sourceContents);
  const ok = Boolean(meta && !issues.some((issue) => issue.severity === 'error'));
  return {
    ok,
    ...(meta ? { meta } : {}),
    files: acceptedFiles.sort(),
    rejectedFiles: rejectedFiles.sort(),
    requestedDatasets: meta?.datasets ?? [],
    requestedCapabilities: meta?.capabilities ?? [],
    ...(bundledCollections.length > 0 ? { bundledCollections } : {}),
    ...(bundledPlaybooks.length > 0 ? { bundledPlaybooks } : {}),
    ...(ok && prebuiltBundle ? { prebuiltBundle } : {}),
    issues,
  };
}

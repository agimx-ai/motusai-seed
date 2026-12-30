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
  type SeedAppImportFunctionSummary,
  type SeedAppImportInspection,
  type SeedAppImportPlaybookSummary,
  type SeedAppSampleDataSummary,
  type WorkbenchAppMeta,
  type WorkbenchTemplateManifestSummary,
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
export const SEEDAPP_SAMPLE_DATA_PATH_RE = /^sample-data\/([a-z][a-z0-9_]{0,63})\.json$/i;
export const SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE = 200;
export const SEEDAPP_MAX_SAMPLE_DATA_BYTES = 2 * 1024 * 1024;
const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const MAX_PREBUILT_BUNDLE_JS_BYTES = 8 * 1024 * 1024;
const MAX_PREBUILT_BUNDLE_CSS_BYTES = 2 * 1024 * 1024;
const MAX_PREBUILT_BUNDLE_FILE_BYTES = 12 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 16 * 1024 * 1024;

const SAMPLE_DATA_STRIPPED_SYSTEM_KEYS = new Set([
  'id',
  'created_at',
  'updated_at',
  'deleted_at',
  'created_by',
  'updated_by',
  'version',
]);
const SAMPLE_DATA_SENSITIVE_KEY_RE =
  /(?:^|_)(?:password|passwd|pwd|secret|token|access_?key|secret_?key|api_?key|private_?key|credential)(?:$|_)/i;

export type SeedAppSampleDataFile = {
  version: 1;
  storage: 'edge_collection' | 'sqlite';
  slug: string;
  displayName?: string;
  truncated?: boolean;
  rows: Array<Record<string, unknown>>;
};

export function sanitizeSampleDataRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (SAMPLE_DATA_STRIPPED_SYSTEM_KEYS.has(key.toLowerCase())) continue;
    if (SAMPLE_DATA_SENSITIVE_KEY_RE.test(key)) continue;
    if (value === undefined) continue;
    out[key] = value;
  }
  return out;
}

export function serializeSampleDataFile(input: {
  storage: 'edge_collection' | 'sqlite';
  slug: string;
  displayName?: string;
  rows: ReadonlyArray<Record<string, unknown>>;
  maxRows?: number;
}): { content: string; rowCount: number; truncated: boolean } {
  const limit = Math.max(1, Math.min(SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE, input.maxRows ?? SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE));
  const truncated = input.rows.length > limit;
  const rows = input.rows.slice(0, limit).map((row) => sanitizeSampleDataRow(row));
  const payload: SeedAppSampleDataFile = {
    version: 1,
    storage: input.storage,
    slug: input.slug,
    ...(input.displayName?.trim() ? { displayName: input.displayName.trim().slice(0, 120) } : {}),
    ...(truncated ? { truncated: true } : {}),
    rows,
  };
  return {
    content: `${JSON.stringify(payload, null, 2)}\n`,
    rowCount: rows.length,
    truncated,
  };
}

export function parseSampleDataFile(raw: string, fallbackSlug: string): SeedAppSampleDataFile | null {
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.version !== 1) return null;
    const storage = parsed.storage === 'sqlite' ? 'sqlite' : parsed.storage === 'edge_collection' ? 'edge_collection' : null;
    if (!storage) return null;
    const slugRaw = typeof parsed.slug === 'string' && parsed.slug.trim() ? parsed.slug.trim() : fallbackSlug;
    if (!/^[a-z][a-z0-9_]{0,63}$/i.test(slugRaw)) return null;
    if (!Array.isArray(parsed.rows)) return null;
    const rows: Array<Record<string, unknown>> = [];
    for (const item of parsed.rows.slice(0, SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE)) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      rows.push(sanitizeSampleDataRow(item as Record<string, unknown>));
    }
    const displayName =
      typeof parsed.displayName === 'string' && parsed.displayName.trim()
        ? parsed.displayName.trim().slice(0, 120)
        : undefined;
    return {
      version: 1,
      storage,
      slug: slugRaw,
      ...(displayName ? { displayName } : {}),
      ...(parsed.truncated === true || parsed.rows.length > SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE ? { truncated: true } : {}),
      rows,
    };
  } catch {
    return null;
  }
}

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

function collectBundledSampleData(sourceContents: Record<string, string>): Map<string, SeedAppSampleDataFile> {
  const results = new Map<string, SeedAppSampleDataFile>();
  for (const [rel, raw] of Object.entries(sourceContents)) {
    const match = SEEDAPP_SAMPLE_DATA_PATH_RE.exec(rel);
    if (!match) continue;
    const slug = match[1]!;
    const parsed = parseSampleDataFile(raw, slug);
    if (!parsed) continue;
    results.set(parsed.slug, parsed);
  }
  return results;
}

function collectBundledCollections(
  sourceContents: Record<string, string>,
  sampleDataMap?: ReadonlyMap<string, SeedAppSampleDataFile>,
): SeedAppImportCollectionSummary[] {
  const bySlug = new Map<string, SeedAppImportCollectionSummary>();
  for (const [rel, raw] of Object.entries(sourceContents)) {
    const match = /^collections\/([a-z][a-z0-9_]{0,63})\.json$/i.exec(rel);
    if (!match) continue;
    const slug = match[1]!;
    try {
      const parsed = JSON.parse(raw) as { display_name?: unknown; fields?: unknown };
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.fields)) continue;
      const displayName =
        typeof parsed.display_name === 'string' && parsed.display_name.trim() ? parsed.display_name.trim() : slug;
      const sample = sampleDataMap?.get(slug);
      bySlug.set(slug, {
        slug,
        displayName,
        fieldCount: parsed.fields.length,
        storage: 'edge_collection',
        ...(sample && sample.rows.length > 0 ? { sampleRowCount: sample.rows.length } : {}),
      });
    } catch {
      // Ignore malformed bundled collection descriptors
    }
  }
  // Include SQLite tables from schema.json or sample-data/*.json when not already declared as managed collections.
  const rawSchema = sourceContents['schema.json'];
  if (rawSchema) {
    try {
      const parsed = JSON.parse(rawSchema) as { tables?: Record<string, { columns?: unknown[] }> };
      if (parsed && typeof parsed === 'object' && parsed.tables && typeof parsed.tables === 'object') {
        for (const [tableName, tableDef] of Object.entries(parsed.tables)) {
          if (bySlug.has(tableName)) continue;
          const cols = Array.isArray(tableDef?.columns) ? tableDef.columns.length : 0;
          const sample = sampleDataMap?.get(tableName);
          bySlug.set(tableName, {
            slug: tableName,
            displayName: sample?.displayName || tableName,
            fieldCount: cols,
            storage: 'sqlite',
            ...(sample && sample.rows.length > 0 ? { sampleRowCount: sample.rows.length } : {}),
          });
        }
      }
    } catch {
      // Ignore malformed schema.json here; verifyWorkbenchApp validates it separately
    }
  }
  if (sampleDataMap) {
    for (const [slug, sample] of sampleDataMap.entries()) {
      if (bySlug.has(slug)) continue;
      const fieldCount = sample.rows[0] ? Object.keys(sample.rows[0]).length : 0;
      bySlug.set(slug, {
        slug,
        displayName: sample.displayName || slug,
        fieldCount,
        storage: sample.storage,
        ...(sample.rows.length > 0 ? { sampleRowCount: sample.rows.length } : {}),
      });
    }
  }
  return Array.from(bySlug.values()).sort((a, b) => a.slug.localeCompare(b.slug));
}

function collectBundledFunctions(sourceContents: Record<string, string>): SeedAppImportFunctionSummary[] {
  const bySlug = new Map<string, SeedAppImportFunctionSummary>();
  for (const [rel, raw] of Object.entries(sourceContents)) {
    const match = /^functions\/([a-z0-9][a-z0-9_-]{0,63})\/(?:function|meta)\.json$/i.exec(rel);
    if (!match) continue;
    const slug = match[1]!;
    if (bySlug.has(slug)) continue;
    try {
      const parsed = JSON.parse(raw) as { slug?: unknown; name?: unknown; description?: unknown };
      const resolvedSlug = typeof parsed.slug === 'string' && parsed.slug.trim() ? parsed.slug.trim() : slug;
      const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : resolvedSlug;
      const description =
        typeof parsed.description === 'string' && parsed.description.trim()
          ? parsed.description.trim().slice(0, 240)
          : undefined;
      bySlug.set(slug, {
        slug: resolvedSlug,
        name: name.slice(0, 100),
        ...(description ? { description } : {}),
      });
    } catch {
      bySlug.set(slug, { slug, name: slug });
    }
  }
  // Fallback for function directories without a function.json descriptor
  for (const rel of Object.keys(sourceContents)) {
    const match = /^functions\/([a-z0-9][a-z0-9_-]{0,63})\/[^/]+$/i.exec(rel);
    if (!match) continue;
    const slug = match[1]!;
    if (!bySlug.has(slug)) {
      bySlug.set(slug, { slug, name: slug });
    }
  }
  return Array.from(bySlug.values()).sort((a, b) => a.slug.localeCompare(b.slug));
}

export function collectSeedAppManifestSummary(
  sourceContents: Record<string, string>,
  meta?: WorkbenchAppMeta | null,
): {
  collections: SeedAppImportCollectionSummary[];
  playbooks: SeedAppImportPlaybookSummary[];
  functions: SeedAppImportFunctionSummary[];
  sampleDataSummary?: SeedAppSampleDataSummary;
  templateSummary: WorkbenchTemplateManifestSummary;
} {
  const sampleDataMap = collectBundledSampleData(sourceContents);
  const collections = collectBundledCollections(sourceContents, sampleDataMap);
  const playbooks = collectBundledPlaybooks(sourceContents);
  const functions = collectBundledFunctions(sourceContents);
  let totalRows = 0;
  let collectionCount = 0;
  let truncated = false;
  for (const sample of sampleDataMap.values()) {
    if (sample.rows.length > 0) {
      totalRows += sample.rows.length;
      collectionCount += 1;
    }
    if (sample.truncated) truncated = true;
  }
  const sampleDataSummary: SeedAppSampleDataSummary | undefined =
    totalRows > 0
      ? {
          totalRows,
          collectionCount,
          ...(truncated ? { truncated: true } : {}),
        }
      : undefined;
  return {
    collections,
    playbooks,
    functions,
    ...(sampleDataSummary ? { sampleDataSummary } : {}),
    templateSummary: {
      collections,
      playbooks,
      functions,
      datasets: meta?.datasets ?? [],
      capabilities: meta?.capabilities ?? [],
      theme: meta?.theme ?? null,
      includeSampleData: totalRows > 0,
      sampleRowCount: totalRows,
    },
  };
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
  if (
    BUNDLED_PLAYBOOK_PATH_RE.test(normalized) ||
    BUNDLED_PLAYBOOK_SNAPSHOTS_PATH_RE.test(normalized) ||
    SEEDAPP_SAMPLE_DATA_PATH_RE.test(normalized)
  ) {
    return true;
  }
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
  let totalSampleDataBytes = 0;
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
    if (SEEDAPP_SAMPLE_DATA_PATH_RE.test(rel)) {
      totalSampleDataBytes += content.byteLength;
      if (totalSampleDataBytes > SEEDAPP_MAX_SAMPLE_DATA_BYTES) {
        issues.push({
          stage: 'security',
          severity: 'error',
          file: rel,
          message: 'Bundled sample data exceeds the 2 MiB limit.',
        });
        break;
      }
    } else {
      totalSourceBytes += content.byteLength;
      if (totalSourceBytes > MAX_SOURCE_BYTES) {
        issues.push({ stage: 'security', severity: 'error', message: 'Uncompressed archive source exceeds 5 MiB.' });
        break;
      }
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

  const summary = collectSeedAppManifestSummary(sourceContents, meta);
  const bundledCollections = summary.collections;
  const bundledPlaybooks = summary.playbooks;
  const bundledFunctions = summary.functions;
  const sampleDataSummary = summary.sampleDataSummary;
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
    ...(bundledFunctions.length > 0 ? { bundledFunctions } : {}),
    ...(sampleDataSummary ? { sampleDataSummary } : {}),
    ...(ok && prebuiltBundle ? { prebuiltBundle } : {}),
    issues,
  };
}

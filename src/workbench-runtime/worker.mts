import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bootstrapWorkbench,
  cleanupAppPackages,
  collectSeedAppManifestSummary,
  ensureAppDependencies,
  generateWorkbenchAppFiles,
  inspectSeedAppArchive,
  installWorkbenchPackages,
  mergeMetaDependencies,
  packWorkbenchApp,
  parsePackageSpec,
  parseSampleDataFile,
  readWorkbenchManifest,
  SEEDAPP_MAX_SAMPLE_DATA_BYTES,
  SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE,
  SEEDAPP_SAMPLE_DATA_PATH_RE,
  serializeSampleDataFile,
  verifyWorkbenchApp,
  writeWorkbenchManifest,
  type CompiledWorkbenchArtifacts,
  type VerifyWorkbenchAppOptions,
} from '@motus-ai/seed-sdk/workbench/tools';
import {
  assertWorkbenchOrgAppQuota,
  assertWorkbenchOrgFolderQuota,
  normalizeWorkbenchOrgScope,
  WORKBENCH_APP_ID_REGEX,
  WORKBENCH_FOLDER_ID_REGEX,
  WORKBENCH_MAX_FOLDER_DEPTH,
  WorkbenchThemeBindingSchema,
  type DataCatalog,
  type DatasetQueryResult,
  type SeedAppImportConflict,
  type SeedAppImportDatasetStatus,
  type WorkbenchCloudBinding,
  type WorkbenchManifest,
  type WorkbenchManifestAppEntry,
  type WorkbenchManifestFolderEntry,
  type WorkbenchThemeBinding,
} from '@motus-ai/seed-sdk/workbench/contracts';
import {
  canCreateSubfolderUnder,
  canPlaceFolderUnder,
  deleteFolderReparenting,
  validateFolderTree,
} from '../shared/workbench-tree.js';
import { parseOrgPluginInstanceId } from '../shared/plugin-instance.js';
import {
  extractRuntimeSymbolDeclarations,
  WORKBENCH_REACT_DTS,
  WORKBENCH_SDK_DTS,
  WORKBENCH_UI_DTS,
} from '@motus-ai/seed-sdk/workbench/runtime-docs';
import type {
  WorkbenchAppInspection,
  WorkbenchExternalDebugSession,
  WorkbenchExternalDebugSource,
  WorkbenchPublishedBundle,
  WorkbenchRuntimeCommand,
  WorkbenchRuntimeErrorReport,
  WorkbenchRuntimeEvent,
  WorkbenchRuntimeOperation,
  WorkbenchRuntimeStartConfig,
  WorkbenchSeedAppProgress,
  WorkbenchSnapshot,
  WorkbenchVerifyPublishResponse,
} from '../shared/workbench.js';
import { DatasetCachePolicyEnforcer } from './cache-policy.mjs';
import { EdgeCommandGuard } from './edge-command-guard.mjs';
import {
  collectCloudDirtyAppIds,
  resolveWorkbenchCloudLocalStatus,
  unbindWorkbenchCloudBinding,
  type RemoteWorkbenchHeadInfo,
} from './cloud-sync-status.mjs';
import { countTextFileStats, sliceFileLines } from './file-reader.mjs';
import { DevWorkspaceWatcher } from './dev-workspace-watcher.mjs';
import { resolveScopedAppIdForCreateOrImport, selectSameOrgManifestEntry } from './scoped-app-id.js';
import { shouldSyncSharedRemoteSnapshot } from './shared-sync-decision.mjs';
import {
  planUpstreamSync,
  type UpstreamDiffPayload,
  type WorkbenchUpstreamSyncManifest,
} from './upstream-sync.mjs';
import { computeWorkbenchTreeHash, readTextFiles } from './text-files.mjs';
import { WorkbenchSqliteManager } from './sqlite-engine.mjs';
import {
  normalizePersistedWorkbenchTheme,
  preserveMetaTheme,
  resolvePublishedWorkbenchTheme,
  syncThemeInMetaJson,
  type WorkbenchThemePublishMode,
} from './workbench-theme-sync.mjs';
import {
  buildBundledCollectionFilesFromCatalog,
  extractBundledCollectionRewrites,
  formatImportedCopyName,
  parseBundledCollectionSpec,
  rewriteBundledCollectionRefsInDir,
  rewriteBundledCollectionRefsInText,
  sanitizeDatasetProvidersForOrg,
} from './seedapp-collections.mjs';
import {
  hasDeclaredMetaDependencies,
  hasInstalledAppNodeModules,
  persistedBundlePath,
  readPersistedBundleCache,
  rekeyPersistedBundleCache,
  writePersistedBundleCache,
} from './bundle-cache.mjs';
import {
  commitWorkbenchApp,
  diffWorkbenchApp,
  listWorkbenchCommits,
  migrateLegacyAppGitIfNeeded,
  revertWorkbenchAppCode,
} from './git-engine.mjs';
import { createDraftWorkbenchCoordinator } from './draft-workbench-coordinator.mjs';
import { inspectLegacySqlite, migrateLegacySqliteToEdge } from './legacy-sqlite-migrator.mjs';

type ParentPort = {
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  postMessage(message: WorkbenchRuntimeEvent): void;
};

const parentPort = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort;
if (!parentPort) throw new Error('Workbench Runtime requires an Electron utility process.');

const emit = (event: WorkbenchRuntimeEvent) => parentPort.postMessage(event);
const pendingHost = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
const sharedRefreshInFlight = new Map<string, Promise<unknown>>();

function normalizeCloudOptionalText(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed || null;
}

function normalizeCloudOptionalSeq(value: unknown): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.trunc(value);
}

type RemoteCloudProvenanceInput = {
  owner_display_name?: unknown;
  owner_username?: unknown;
  upstream_owner_display_name?: unknown;
  upstream_owner_username?: unknown;
  forked_from_commit_seq?: unknown;
  last_synced_upstream_seq?: unknown;
};

function extractCloudProvenance(wb: RemoteCloudProvenanceInput | null | undefined) {
  const ownerDisplayName = normalizeCloudOptionalText(wb?.owner_display_name);
  const ownerUsername = normalizeCloudOptionalText(wb?.owner_username);
  const upstreamOwnerDisplayName = normalizeCloudOptionalText(wb?.upstream_owner_display_name);
  const upstreamOwnerUsername = normalizeCloudOptionalText(wb?.upstream_owner_username);
  const forkedFromCommitSeq = normalizeCloudOptionalSeq(wb?.forked_from_commit_seq);
  const lastSyncedUpstreamSeq = normalizeCloudOptionalSeq(wb?.last_synced_upstream_seq);
  return {
    ...(ownerDisplayName !== undefined ? { ownerDisplayName } : {}),
    ...(ownerUsername !== undefined ? { ownerUsername } : {}),
    ...(upstreamOwnerDisplayName !== undefined ? { upstreamOwnerDisplayName } : {}),
    ...(upstreamOwnerUsername !== undefined ? { upstreamOwnerUsername } : {}),
    ...(forkedFromCommitSeq !== undefined ? { forkedFromCommitSeq } : {}),
    ...(lastSyncedUpstreamSeq !== undefined ? { lastSyncedUpstreamSeq } : {}),
  };
}

function invokeHost(service: string, args: Record<string, unknown>): Promise<unknown> {
  const requestId = randomUUID();
  return new Promise<unknown>((resolvePromise, rejectPromise) => {
    pendingHost.set(requestId, { resolve: resolvePromise, reject: rejectPromise });
    emit({ type: 'host.invoke', requestId, service, arguments: args });
  });
}

function reportDiagnostic(event: string, error: unknown) {
  emit({
    type: 'diagnostic',
    event,
    message: error instanceof Error ? error.message : String(error),
    ...(error instanceof Error ? { error_name: error.name, error_stack: error.stack } : {}),
  });
}

function emitSeedAppProgress(progress: WorkbenchSeedAppProgress) {
  emit({ type: 'seedapp.progress', progress });
}

process.on('uncaughtExceptionMonitor', (error) => reportDiagnostic('workbench_runtime.uncaught_exception', error));
process.on('unhandledRejection', (reason) => {
  reportDiagnostic('workbench_runtime.unhandled_rejection', reason);
  setImmediate(() => process.exit(1));
});

let startConfig: WorkbenchRuntimeStartConfig | null = null;
const cacheEnforcer = new DatasetCachePolicyEnforcer();
const edgeCommandGuard = new EdgeCommandGuard();
let currentCatalog: DataCatalog | null = null;
const publishedBundles = new Map<string, WorkbenchPublishedBundle>();
const stagingPreviewBundles = new Map<string, WorkbenchPublishedBundle>();
const lastRuntimeErrors = new Map<string, WorkbenchRuntimeErrorReport>();
const devWorkspaceWatcher = new DevWorkspaceWatcher(250);
const externalDebugSessions = new Map<string, WorkbenchExternalDebugSession>();
const externalDebugIdleTimers = new Map<string, ReturnType<typeof setTimeout>>();
const EXTERNAL_DEBUG_IDLE_TIMEOUT_MS = 15 * 60 * 1000;

function resetExternalDebugIdleTimer(appId: string): void {
  const prev = externalDebugIdleTimers.get(appId);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    externalDebugIdleTimers.delete(appId);
    devWorkspaceWatcher.unwatch(appId);
    clearExternalDebugSession(appId);
  }, EXTERNAL_DEBUG_IDLE_TIMEOUT_MS);
  timer.unref?.();
  externalDebugIdleTimers.set(appId, timer);
}

function upsertExternalDebugSession(options: {
  appId: string;
  source?: WorkbenchExternalDebugSource;
  watching?: boolean;
  bundleHash?: string;
}): WorkbenchExternalDebugSession {
  const existing = externalDebugSessions.get(options.appId);
  const now = new Date().toISOString();
  const nextSource: WorkbenchExternalDebugSource = options.source
    ? {
        ...(existing?.source ?? {}),
        ...options.source,
      }
    : (existing?.source ?? {});
  const next: WorkbenchExternalDebugSession = {
    appId: options.appId,
    source: nextSource,
    watching: options.watching ?? existing?.watching ?? false,
    startedAt: existing?.startedAt ?? now,
    lastUpdatedAt: now,
    ...(options.bundleHash
      ? { bundleHash: options.bundleHash }
      : existing?.bundleHash
        ? { bundleHash: existing.bundleHash }
        : {}),
  };
  externalDebugSessions.set(options.appId, next);
  resetExternalDebugIdleTimer(options.appId);
  emit({ type: 'external_debug.changed', appId: options.appId, session: next });
  return next;
}

function clearExternalDebugSession(appId?: string): void {
  if (appId) {
    const timer = externalDebugIdleTimers.get(appId);
    if (timer) {
      clearTimeout(timer);
      externalDebugIdleTimers.delete(appId);
    }
    if (!externalDebugSessions.delete(appId)) return;
    emit({ type: 'external_debug.changed', appId, session: null });
    return;
  }
  for (const timer of externalDebugIdleTimers.values()) {
    clearTimeout(timer);
  }
  externalDebugIdleTimers.clear();
  for (const id of [...externalDebugSessions.keys()]) {
    externalDebugSessions.delete(id);
    emit({ type: 'external_debug.changed', appId: id, session: null });
  }
}
let cachedBaseUtilitiesPromise: Promise<ReadonlySet<string>> | null = null;

function loadBaseUtilityClasses(workbenchRoot: string): Promise<ReadonlySet<string>> {
  if (!cachedBaseUtilitiesPromise) {
    cachedBaseUtilitiesPromise = (async () => {
      const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
      const candidates = [
        ...(resourcesPath ? [join(resourcesPath, 'dist', 'workbench-sandbox', 'base-utilities.json')] : []),
        fileURLToPath(new URL('../../../dist/workbench-sandbox/base-utilities.json', import.meta.url)),
        fileURLToPath(new URL('../../workbench-sandbox/base-utilities.json', import.meta.url)),
        join(workbenchRoot, '..', 'dist', 'workbench-sandbox', 'base-utilities.json'),
        join(process.cwd(), 'dist', 'workbench-sandbox', 'base-utilities.json'),
      ];
      for (const candidatePath of candidates) {
        try {
          const raw = await readFile(candidatePath, 'utf8');
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return new Set(parsed.filter((item): item is string => typeof item === 'string'));
          }
        } catch {
          // Try next candidate path.
        }
      }
      return new Set<string>();
    })();
  }
  return cachedBaseUtilitiesPromise;
}

function createHostNpmFetch(): typeof globalThis.fetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const headersInit = init?.headers;
    let accept: string | undefined;
    if (headersInit && typeof headersInit === 'object' && !Array.isArray(headersInit)) {
      if (headersInit instanceof Headers) {
        accept = headersInit.get('accept') ?? undefined;
      } else {
        for (const [k, v] of Object.entries(headersInit as Record<string, string>)) {
          if (k.toLowerCase() === 'accept') accept = v;
        }
      }
    }
    try {
      const res = (await invokeHost('seed.workbench.npm_fetch', {
        url,
        ...(accept ? { accept } : {}),
        timeoutMs: 45_000,
      })) as {
        status: number;
        statusText?: string;
        headers?: Record<string, string>;
        bodyBase64?: string;
      };
      const body = Buffer.from(res.bodyBase64 ?? '', 'base64');
      return new Response(body, {
        status: res.status,
        statusText: res.statusText ?? '',
        headers: res.headers ?? {},
      });
    } catch (err) {
      if ((err as { code?: string } | undefined)?.code === 'unsupported_workbench_host_service') {
        return await globalThis.fetch(input, init);
      }
      throw err;
    }
  };
}

function toPrebuiltBundle(raw: unknown): VerifyWorkbenchAppOptions['prebuiltBundle'] | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as { bundle_js?: unknown; app_css?: unknown; bundle_hash?: unknown };
  if (typeof obj.bundle_js !== 'string' || !obj.bundle_js.trim()) return undefined;
  return {
    bundleJs: obj.bundle_js,
    appCss: typeof obj.app_css === 'string' ? obj.app_css : '',
    ...(typeof obj.bundle_hash === 'string' && obj.bundle_hash.trim() ? { bundleHash: obj.bundle_hash.trim() } : {}),
  };
}

async function prepareDependenciesForDir(
  workbenchRoot: string,
  appId: string,
  sourceDir: string,
): Promise<{ nodeModulesDir?: string; fallbackDtsPath?: string; error?: string }> {
  let entries: Array<[string, string]> = [];
  try {
    const rawMeta = await readFile(join(sourceDir, 'meta.json'), 'utf8');
    const parsed = JSON.parse(rawMeta) as { dependencies?: unknown };
    const deps = parsed?.dependencies;
    if (!deps || typeof deps !== 'object' || Array.isArray(deps)) return {};
    entries = Object.entries(deps).filter(
      (item): item is [string, string] => typeof item[0] === 'string' && typeof item[1] === 'string',
    );
  } catch {
    return {};
  }
  if (entries.length === 0) return {};
  try {
    const ensured = await ensureAppDependencies({
      workbenchRoot,
      appId,
      dependencies: Object.fromEntries(entries),
      fetchImpl: createHostNpmFetch(),
    });
    return {
      nodeModulesDir: ensured.nodeModulesDir,
      fallbackDtsPath: ensured.fallbackDtsPath,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    reportDiagnostic('workbench_runtime.dependency_install_failed', err);
    return {
      error: `Failed to resolve workbench dependencies: ${msg}`,
    };
  }
}

async function runVerifyWorkbenchApp(options: Omit<VerifyWorkbenchAppOptions, 'baseUtilityClasses'>) {
  const baseUtilityClasses = await loadBaseUtilityClasses(options.workbenchRoot);
  const skipDependencyPrepare = Boolean(
    options.prebuiltBundle && typeof options.prebuiltBundle.bundleJs === 'string' && options.prebuiltBundle.bundleJs.trim(),
  );
  const resolvedDeps =
    skipDependencyPrepare || options.nodeModulesDir || options.fallbackDtsPath
      ? { nodeModulesDir: options.nodeModulesDir, fallbackDtsPath: options.fallbackDtsPath }
      : await prepareDependenciesForDir(options.workbenchRoot, options.appId, options.sourceDir);
  return verifyWorkbenchApp({
    ...options,
    ...(resolvedDeps.nodeModulesDir ? { nodeModulesDir: resolvedDeps.nodeModulesDir } : {}),
    ...(resolvedDeps.fallbackDtsPath ? { fallbackDtsPath: resolvedDeps.fallbackDtsPath } : {}),
    ...(resolvedDeps.error ? { dependencyError: resolvedDeps.error } : {}),
    baseUtilityClasses,
  });
}

const VERIFY_FOREIGN_WB_KEY_RE = /(['"`])(wb_[a-z0-9]{4,24}\.[a-z][a-z0-9_]{0,63})\1/gi;

async function resolveVerifyCollectionGuard(
  rootDir: string,
  appId: string,
  publishedDir: string,
  explicitAllowed?: string[],
): Promise<{ ownWorkbenchPrefix?: string; allowedForeignCollections: string[] }> {
  let ownWorkbenchPrefix: string | undefined;
  try {
    const manifest = await readWorkbenchManifest(rootDir);
    const appEntry = manifest.apps.find((item) => item.id === appId);
    const cloudWorkbenchId = appEntry?.cloud?.workbenchId?.trim();
    if (cloudWorkbenchId) {
      const short8 = cloudWorkbenchId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
      if (short8) ownWorkbenchPrefix = `wb_${short8}.`;
    }
  } catch {
    // Non-fatal: manifest may not yet have a cloud binding
  }

  const allowed = new Set<string>(
    (explicitAllowed ?? []).map((item) => item.trim().toLowerCase()).filter(Boolean),
  );
  if (fs.existsSync(publishedDir)) {
    try {
      const publishedFiles = await readTextFiles(publishedDir);
      for (const [relPath, text] of Object.entries(publishedFiles)) {
        if (!/\.(?:[cm]?[tj]sx?)$/i.test(relPath)) continue;
        VERIFY_FOREIGN_WB_KEY_RE.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = VERIFY_FOREIGN_WB_KEY_RE.exec(text)) !== null) {
          allowed.add(match[2]!.toLowerCase());
        }
      }
    } catch {
      // Ignore unreadable published files
    }
  }

  return {
    ...(ownWorkbenchPrefix ? { ownWorkbenchPrefix } : {}),
    allowedForeignCollections: [...allowed],
  };
}

const MANAGED_COLLECTION_KEY_RE = /^(?:org|plg_[a-z0-9_]+|wb_[a-z0-9_]+)\.[a-z][a-z0-9_]{0,63}$/i;

function assertAppId(appId: string): string {
  if (!WORKBENCH_APP_ID_REGEX.test(appId)) {
    throw Object.assign(new Error(`Invalid workbench appId: ${appId}`), { code: 'invalid_app_id' });
  }
  return appId;
}

function assertSafeRelativeFile(filePath: string): string {
  const normalized = posix.normalize(filePath.replace(/\\/g, '/'));
  if (
    !normalized ||
    normalized.startsWith('/') ||
    normalized.startsWith('..') ||
    normalized.includes('/../') ||
    normalized.startsWith('_runtime/') ||
    /\.sqlite(?:-wal|-shm)?$/i.test(normalized)
  ) {
    throw Object.assign(new Error(`Forbidden staging file path: ${filePath}`), { code: 'forbidden_file_path' });
  }
  return normalized;
}

async function compileAndCachePublished(appId: string): Promise<WorkbenchPublishedBundle | null> {
  if (!startConfig) return null;
  const appDir = join(startConfig.rootDir, 'apps', appId);
  if (!fs.existsSync(join(appDir, 'App.tsx'))) return null;
  const diskFiles = await readTextFiles(appDir);
  const treeHash = computeWorkbenchTreeHash(diskFiles);
  const persisted = await readPersistedBundleCache(startConfig.rootDir, appId, treeHash);
  if (persisted) {
    publishedBundles.set(appId, persisted);
    return persisted;
  }
  const verified = await runVerifyWorkbenchApp({
    workbenchRoot: startConfig.rootDir,
    appId,
    sourceDir: appDir,
    catalog: currentCatalog,
    runTypecheck: false,
    tscBinaryPath: startConfig.tscBinaryPath,
    allowLocalSqlite: true,
  });
  if (!verified.result.ok || !verified.artifacts) return null;
  if (!fs.existsSync(join(appDir, 'App.tsx'))) return null;
  const bundle: WorkbenchPublishedBundle = {
    appId,
    bundleHash: verified.artifacts.bundleHash,
    bundleJs: verified.artifacts.bundleJs,
    appCss: verified.artifacts.appCss,
    updatedAt: new Date().toISOString(),
    source: 'published',
  };
  publishedBundles.set(appId, bundle);
  await writePersistedBundleCache(startConfig.rootDir, appId, treeHash, bundle);
  return bundle;
}

async function compileCloudWebBundle(
  appId: string,
): Promise<{ bundle_js: string; app_css: string; bundle_hash: string } | undefined> {
  if (!startConfig) return undefined;
  const appDir = join(startConfig.rootDir, 'apps', appId);
  if (!fs.existsSync(join(appDir, 'App.tsx'))) return undefined;
  const diskFiles = await readTextFiles(appDir);
  const diskTreeHash = computeWorkbenchTreeHash(diskFiles);
  if (
    hasDeclaredMetaDependencies(diskFiles['meta.json']) &&
    !hasInstalledAppNodeModules(startConfig.rootDir, appId)
  ) {
    const cached = await readPersistedBundleCache(startConfig.rootDir, appId, diskTreeHash);
    if (cached) {
      return {
        bundle_js: cached.bundleJs,
        app_css: cached.appCss,
        bundle_hash: cached.bundleHash,
      };
    }
  }
  const verified = await runVerifyWorkbenchApp({
    workbenchRoot: startConfig.rootDir,
    appId,
    sourceDir: appDir,
    catalog: currentCatalog,
    runTypecheck: false,
    tscBinaryPath: startConfig.tscBinaryPath,
    allowLocalSqlite: true,
    minify: true,
  });
  if (verified.result.ok && verified.artifacts) {
    return {
      bundle_js: verified.artifacts.bundleJs,
      app_css: verified.artifacts.appCss,
      bundle_hash: verified.artifacts.bundleHash,
    };
  }
  const fallback = publishedBundles.get(appId) ?? (await compileAndCachePublished(appId));
  return fallback
    ? {
        bundle_js: fallback.bundleJs,
        app_css: fallback.appCss,
        bundle_hash: fallback.bundleHash,
      }
    : undefined;
}

async function resolveExportPrebuiltBundle(
  rootDir: string,
  appId: string,
  diskFiles: Record<string, string>,
): Promise<VerifyWorkbenchAppOptions['prebuiltBundle'] | undefined> {
  const diskTreeHash = computeWorkbenchTreeHash(diskFiles);
  const cached = await readPersistedBundleCache(rootDir, appId, diskTreeHash);
  const hasDependencies = hasDeclaredMetaDependencies(diskFiles['meta.json']);
  const hasNodeModules = hasInstalledAppNodeModules(rootDir, appId);
  if (hasDependencies && !hasNodeModules && cached) {
    return {
      bundleJs: cached.bundleJs,
      appCss: cached.appCss,
      bundleHash: cached.bundleHash,
    };
  }
  const compiled = await compileCloudWebBundle(appId).catch(() => undefined);
  if (compiled) {
    return {
      bundleJs: compiled.bundle_js,
      appCss: compiled.app_css,
      bundleHash: compiled.bundle_hash,
    };
  }
  if (cached) {
    return {
      bundleJs: cached.bundleJs,
      appCss: cached.appCss,
      bundleHash: cached.bundleHash,
    };
  }
  return undefined;
}

async function compileAndCacheStagingPreview(
  appId: string,
): Promise<{ bundle: WorkbenchPublishedBundle | null; issues: string[] }> {
  if (!startConfig) return { bundle: null, issues: [] };
  const stagingDir = join(startConfig.rootDir, '.staging', appId);
  if (!fs.existsSync(join(stagingDir, 'App.tsx'))) return { bundle: null, issues: [] };
  try {
    const verified = await runVerifyWorkbenchApp({
      workbenchRoot: startConfig.rootDir,
      appId,
      sourceDir: stagingDir,
      catalog: currentCatalog,
      runTypecheck: false,
      tscBinaryPath: startConfig.tscBinaryPath,
      allowLocalSqlite: false,
    });
    if (!verified.result.ok || !verified.artifacts) {
      return {
        bundle: null,
        issues: verified.result.issues
          .slice(0, 3)
          .map((i) => `${i.file ? `${i.file}: ` : ''}${i.message}`),
      };
    }
    const bundle: WorkbenchPublishedBundle = {
      appId,
      bundleHash: verified.artifacts.bundleHash,
      bundleJs: verified.artifacts.bundleJs,
      appCss: verified.artifacts.appCss,
      updatedAt: new Date().toISOString(),
      source: 'staging',
    };
    stagingPreviewBundles.set(appId, bundle);
    return { bundle, issues: [] };
  } catch (error) {
    return { bundle: null, issues: [error instanceof Error ? error.message : String(error)] };
  }
}

async function ensureStaging(appId: string): Promise<string> {
  const rootDir = startConfig!.rootDir;
  const stagingDir = join(rootDir, '.staging', appId);
  const appDir = join(rootDir, 'apps', appId);
  if (!fs.existsSync(stagingDir)) {
    await mkdir(stagingDir, { recursive: true });
    if (fs.existsSync(appDir)) {
      const files = await readTextFiles(appDir);
      for (const [rel, content] of Object.entries(files)) {
        const dest = join(stagingDir, rel);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, content, 'utf8');
      }
    }
  }
  return stagingDir;
}

function isBlankScaffoldAppTsx(source: string): boolean {
  return (
    source.length > 0 &&
    source.length < 500 &&
    /<WorkbenchPage>\s*<div className="min-h-full"\s*\/>\s*<\/WorkbenchPage>/.test(source)
  );
}

const FUNCTION_SYNC_ALLOWED_EXTS = /\.(?:[cm]?ts|[cm]?js|json)$/i;

function extractWorkbenchFunctionSlug(key: string): string | null {
  const trimmed = key.trim();
  if (!trimmed || /^org\./i.test(trimmed)) return null;
  const slug = /^wb_[a-z0-9]+\./i.test(trimmed) ? trimmed.slice(trimmed.indexOf('.') + 1) : trimmed;
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(slug)) return null;
  return slug;
}

async function readLocalFunctionDir(targetDir: string): Promise<{
  sourceFiles: Record<string, string>;
  meta: Record<string, unknown>;
}> {
  const collected: Record<string, string> = {};
  let meta: Record<string, unknown> = {};
  const walk = async (dir: string) => {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name.startsWith('.')) continue;
      const fullPath = join(dir, ent.name);
      if (ent.isDirectory()) {
        await walk(fullPath);
      } else if (ent.isFile() && FUNCTION_SYNC_ALLOWED_EXTS.test(ent.name)) {
        const relPath = relative(targetDir, fullPath).split(sep).join('/');
        if (relPath === 'function.json') {
          try {
            const parsed = JSON.parse(await readFile(fullPath, 'utf8'));
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              meta = parsed as Record<string, unknown>;
            }
          } catch {
            // Ignore malformed local function.json when gathering files
          }
          continue;
        }
        if (Object.keys(collected).length >= 64) {
          throw new Error(`云函数源码文件数量超过 64 个上限: ${targetDir}`);
        }
        collected[relPath] = await readFile(fullPath, 'utf8');
      }
    }
  };
  if (fs.existsSync(targetDir)) {
    await walk(targetDir);
  }
  return { sourceFiles: collected, meta };
}

function buildMirroredFunctionMeta(input: {
  slug: string;
  spec?: Record<string, unknown>;
  deployedFn?: Record<string, unknown> | null;
  deployedVer?: Record<string, unknown> | null;
}): Record<string, unknown> {
  const { slug, spec = {}, deployedFn = null, deployedVer = null } = input;
  return {
    key: typeof deployedFn?.key === 'string' ? deployedFn.key : slug,
    slug,
    name: typeof deployedFn?.name === 'string' ? deployedFn.name : (spec.name ?? slug),
    ...(typeof deployedFn?.description === 'string' || typeof spec.description === 'string'
      ? { description: deployedFn?.description ?? spec.description }
      : {}),
    entry_file:
      typeof deployedVer?.entry_file === 'string'
        ? deployedVer.entry_file
        : typeof spec.entry_file === 'string'
          ? spec.entry_file
          : 'index.ts',
    execution_mode:
      typeof deployedFn?.execution_mode === 'string'
        ? deployedFn.execution_mode
        : typeof spec.execution_mode === 'string'
          ? spec.execution_mode
          : 'sync',
    concurrency_mode:
      typeof deployedFn?.concurrency_mode === 'string'
        ? deployedFn.concurrency_mode
        : typeof spec.concurrency_mode === 'string'
          ? spec.concurrency_mode
          : 'unlimited',
    expose_as_agent_tool: Boolean(deployedFn?.expose_as_agent_tool ?? spec.expose_as_agent_tool ?? false),
    enabled: deployedFn?.enabled !== undefined ? Boolean(deployedFn.enabled) : spec.enabled !== false,
    ...(typeof deployedFn?.current_version === 'number' ? { version: deployedFn.current_version } : {}),
  };
}

async function mirrorFunctionToStaging(input: {
  appId: string;
  slug: string;
  spec: Record<string, unknown>;
  sourceFiles: Record<string, string>;
  syncResult: Record<string, unknown> | null;
}): Promise<string> {
  const stagingDir = await ensureStaging(input.appId);
  const fnDir = join(stagingDir, 'functions', input.slug);
  await mkdir(fnDir, { recursive: true });

  const existingFiles = await readTextFiles(fnDir);
  const nextPaths = new Set<string>(['function.json']);
  for (const [rawRel, content] of Object.entries(input.sourceFiles)) {
    const rel = rawRel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || rel === 'function.json') continue;
    assertSafeRelativeFile(`functions/${input.slug}/${rel}`);
    nextPaths.add(rel);
    const dest = join(fnDir, rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content, 'utf8');
  }
  for (const oldRel of Object.keys(existingFiles)) {
    if (!nextPaths.has(oldRel)) {
      await rm(join(fnDir, oldRel), { force: true });
    }
  }

  const deployedFn =
    input.syncResult?.function && typeof input.syncResult.function === 'object'
      ? (input.syncResult.function as Record<string, unknown>)
      : null;
  const deployedVer =
    input.syncResult?.version && typeof input.syncResult.version === 'object'
      ? (input.syncResult.version as Record<string, unknown>)
      : null;
  const functionMeta = buildMirroredFunctionMeta({
    slug: input.slug,
    spec: input.spec,
    deployedFn,
    deployedVer,
  });
  await writeFile(join(fnDir, 'function.json'), `${JSON.stringify(functionMeta, null, 2)}\n`, 'utf8');
  return `functions/${input.slug}`;
}

async function hydrateMissingWorkbenchFunctions(input: {
  appId: string;
  workbenchId: string;
  providerPluginId?: string;
  existingFilePaths: ReadonlySet<string>;
  catalogFunctions?: unknown[];
  writeToStaging: boolean;
}): Promise<Record<string, string>> {
  let functionsList = input.catalogFunctions;
  if (!functionsList) {
    const rawCatalog = (await invokeCloud(
      'get_unified_catalog',
      { workbenchId: input.workbenchId },
      input.providerPluginId,
    ).catch(() => null)) as Record<string, unknown> | null;
    functionsList = Array.isArray(rawCatalog?.functions) ? rawCatalog.functions : [];
  }
  const hydrated: Record<string, string> = {};
  for (const item of functionsList) {
    if (!item || typeof item !== 'object') continue;
    const fnRec = item as Record<string, unknown>;
    if (fnRec.scope !== 'workbench' || fnRec.owner_workbench_id !== input.workbenchId) continue;
    const fnKey = typeof fnRec.key === 'string' ? fnRec.key.trim() : '';
    const slug = extractWorkbenchFunctionSlug(fnKey);
    if (!slug) continue;
    const prefix = `functions/${slug}/`;
    const alreadyLocal = [...input.existingFilePaths].some((rel) => rel.startsWith(prefix));
    if (alreadyLocal) continue;

    const detail = (await invokeCloud(
      'get_function',
      { key: fnKey, workbenchId: input.workbenchId },
      input.providerPluginId,
    ).catch(() => null)) as Record<string, unknown> | null;
    if (!detail || typeof detail !== 'object') continue;
    const deployedFn =
      detail.function && typeof detail.function === 'object'
        ? (detail.function as Record<string, unknown>)
        : fnRec;
    const deployedVer =
      detail.version && typeof detail.version === 'object'
        ? (detail.version as Record<string, unknown>)
        : null;
    const rawSources =
      deployedVer?.source_files && typeof deployedVer.source_files === 'object'
        ? (deployedVer.source_files as Record<string, unknown>)
        : detail.source_files && typeof detail.source_files === 'object'
          ? (detail.source_files as Record<string, unknown>)
          : null;
    if (!rawSources) continue;
    const sourceFiles: Record<string, string> = {};
    for (const [rawRel, code] of Object.entries(rawSources)) {
      const rel = rawRel.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel || rel === 'function.json' || typeof code !== 'string') continue;
      sourceFiles[rel] = code;
    }
    if (Object.keys(sourceFiles).length === 0) continue;

    if (input.writeToStaging) {
      await mirrorFunctionToStaging({
        appId: input.appId,
        slug,
        spec: {},
        sourceFiles,
        syncResult: { function: deployedFn, version: deployedVer },
      }).catch(() => undefined);
    }

    const functionMeta = buildMirroredFunctionMeta({ slug, deployedFn, deployedVer });
    hydrated[`${prefix}function.json`] = `${JSON.stringify(functionMeta, null, 2)}\n`;
    for (const [rel, code] of Object.entries(sourceFiles)) {
      hydrated[`${prefix}${rel}`] = code;
    }
  }
  return hydrated;
}

async function isUnbuiltBlankApp(rootDir: string, appId: string): Promise<boolean> {
  const stagingAppPath = join(rootDir, '.staging', appId, 'App.tsx');
  if (fs.existsSync(stagingAppPath)) {
    const stagingSource = await readFile(stagingAppPath, 'utf8').catch(() => '');
    return isBlankScaffoldAppTsx(stagingSource);
  }
  const appPath = join(rootDir, 'apps', appId, 'App.tsx');
  const source = await readFile(appPath, 'utf8').catch(() => '');
  return isBlankScaffoldAppTsx(source);
}

async function hasUnpublishedStagingDiff(rootDir: string, appId: string): Promise<boolean> {
  const stagingDir = join(rootDir, '.staging', appId);
  if (!fs.existsSync(stagingDir)) return false;
  const appDir = join(rootDir, 'apps', appId);
  const [stagingFiles, appFiles] = await Promise.all([readTextFiles(stagingDir), readTextFiles(appDir)]);
  const keys = new Set([...Object.keys(stagingFiles), ...Object.keys(appFiles)]);
  for (const key of keys) {
    if (stagingFiles[key] !== appFiles[key]) return true;
  }
  return false;
}

let activeScopeOrgId: string | null = null;

type ReferenceCloudCacheEntry = {
  fetchedAt: number;
  cloudWorkbenchId: string;
  providerPluginId?: string;
  name: string;
  description?: string;
  icon?: string;
  permission: 'owner' | 'allow_fork' | 'view_only';
  files: Record<string, string>;
};

const REFERENCE_CLOUD_CACHE_TTL_MS = 5 * 60 * 1000;
const REFERENCE_CLOUD_CACHE_MAX_ENTRIES = 24;
const referenceCloudSnapshotCache = new Map<string, ReferenceCloudCacheEntry>();

function normalizeReferencePermission(
  role?: string | null,
  permission?: string | null,
): 'owner' | 'allow_fork' | 'view_only' {
  if (!role || role === 'owner' || permission === 'owner') return 'owner';
  if (permission === 'allow_fork') return 'allow_fork';
  return 'view_only';
}

function summarizeReferenceEdgeCatalog(
  rawCatalog: Record<string, unknown> | null,
  cloudWorkbenchId?: string,
) {
  const wbPrefix = cloudWorkbenchId ? `wb_${cloudWorkbenchId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}.` : '';
  const rawCollections = Array.isArray(rawCatalog?.managed_collections) ? rawCatalog.managed_collections : [];
  const managedCollections: Array<{
    key: string;
    displayName?: string;
    readOnly?: boolean;
    fields?: Array<{ name: string; type: string }>;
  }> = [];
  for (const col of rawCollections) {
    if (!col || typeof col !== 'object') continue;
    const rec = col as Record<string, unknown>;
    const key = typeof rec.key === 'string' ? rec.key.trim() : '';
    if (!key) continue;
    const matchesOwner =
      (cloudWorkbenchId && rec.owner_workbench_id === cloudWorkbenchId) ||
      Boolean(rec.is_current_workbench) ||
      (wbPrefix && key.startsWith(wbPrefix));
    if (!matchesOwner) continue;
    const rawFields = Array.isArray(rec.fields) ? rec.fields : [];
    const fields = rawFields
      .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
      .slice(0, 48)
      .map((f) => ({
        name: String(f.name ?? ''),
        type: String(f.type ?? 'string'),
      }))
      .filter((f) => f.name);
    managedCollections.push({
      key,
      ...(typeof rec.display_name === 'string' && rec.display_name.trim()
        ? { displayName: rec.display_name.trim() }
        : {}),
      ...(typeof rec.read_only === 'boolean' ? { readOnly: rec.read_only } : {}),
      ...(fields.length ? { fields } : {}),
    });
  }

  const rawFunctions = [
    ...(Array.isArray(rawCatalog?.functions) ? rawCatalog.functions : []),
    ...(Array.isArray(rawCatalog?.catalog_functions) ? rawCatalog.catalog_functions : []),
  ];
  const seenFns = new Set<string>();
  const cloudFunctions: Array<{
    key: string;
    name?: string;
    description?: string;
    endpoints?: string[];
  }> = [];
  for (const fn of rawFunctions) {
    if (!fn || typeof fn !== 'object') continue;
    const rec = fn as Record<string, unknown>;
    const key = typeof rec.key === 'string' ? rec.key.trim() : '';
    if (!key || seenFns.has(key)) continue;
    const matchesOwner =
      (cloudWorkbenchId && rec.owner_workbench_id === cloudWorkbenchId) ||
      (wbPrefix && key.startsWith(wbPrefix));
    if (!matchesOwner) continue;
    seenFns.add(key);
    const manifestJson =
      rec.manifest_json && typeof rec.manifest_json === 'object'
        ? (rec.manifest_json as { endpoints?: Record<string, unknown> })
        : undefined;
    const endpoints = manifestJson?.endpoints ? Object.keys(manifestJson.endpoints).slice(0, 24) : [];
    cloudFunctions.push({
      key,
      ...(typeof rec.name === 'string' && rec.name.trim() ? { name: rec.name.trim() } : {}),
      ...(typeof rec.description === 'string' && rec.description.trim()
        ? { description: rec.description.trim().slice(0, 400) }
        : {}),
      ...(endpoints.length ? { endpoints } : {}),
    });
  }

  return { managedCollections, cloudFunctions };
}

function parseReferenceDatasetsAndMeta(files: Record<string, string>) {
  let datasets: string[] = [];
  let description: string | undefined;
  let icon: string | undefined;
  if (files['meta.json']) {
    try {
      const meta = JSON.parse(files['meta.json']) as Record<string, unknown>;
      if (Array.isArray(meta.datasets)) {
        datasets = meta.datasets.filter((id): id is string => typeof id === 'string' && Boolean(id.trim())).slice(0, 32);
      }
      if (typeof meta.description === 'string' && meta.description.trim()) {
        description = meta.description.trim();
      }
      if (typeof meta.icon === 'string' && meta.icon.trim()) {
        icon = meta.icon.trim();
      }
    } catch {
      // ignore invalid meta.json
    }
  }
  const rawAgents = typeof files['AGENTS.md'] === 'string' ? files['AGENTS.md'].trim() : '';
  const agentsMd = rawAgents ? rawAgents.slice(0, 12_000) : undefined;
  return { datasets, description, icon, agentsMd };
}

async function resolveReferenceSnapshot(
  rootDir: string,
  operation: {
    source: 'local' | 'cloud';
    appId?: string;
    cloudWorkbenchId?: string;
    providerPluginId?: string;
  },
  forceCloudRefresh = false,
): Promise<{
  source: 'local' | 'cloud';
  appId?: string;
  cloudWorkbenchId?: string;
  providerPluginId?: string;
  name: string;
  description?: string;
  icon?: string;
  permission: 'owner' | 'allow_fork' | 'view_only';
  files: Record<string, string>;
}> {
  const manifest = await readWorkbenchManifest(rootDir);
  let localEntry: WorkbenchManifestAppEntry | undefined;
  if (operation.source === 'local') {
    const appId = assertAppId(operation.appId ?? '');
    localEntry = manifest.apps.find((item) => item.id === appId);
    if (!localEntry) {
      throw Object.assign(new Error(`Referenced workbench not found: ${appId}`), {
        code: 'reference_workbench_not_found',
      });
    }
    if (activeScopeOrgId && localEntry.organizationId && localEntry.organizationId !== activeScopeOrgId) {
      throw Object.assign(new Error(`Cross-organization workbench reference denied: ${appId}`), {
        code: 'reference_org_forbidden',
      });
    }
  } else if (operation.cloudWorkbenchId) {
    localEntry = manifest.apps.find(
      (item) =>
        item.cloud?.workbenchId === operation.cloudWorkbenchId &&
        (!operation.providerPluginId ||
          !item.cloud?.providerPluginId ||
          item.cloud.providerPluginId === operation.providerPluginId) &&
        (!activeScopeOrgId || !item.organizationId || item.organizationId === activeScopeOrgId),
    );
  }

  if (localEntry) {
    const publishedDir = join(rootDir, 'apps', localEntry.id);
    const stagingDir = join(rootDir, '.staging', localEntry.id);
    const publishedFiles = fs.existsSync(publishedDir) ? await readTextFiles(publishedDir) : {};
    const files = Object.keys(publishedFiles).length > 0
      ? publishedFiles
      : fs.existsSync(stagingDir)
        ? await readTextFiles(stagingDir)
        : {};
    const permission = localEntry.cloud
      ? normalizeReferencePermission(localEntry.cloud.role, localEntry.cloud.permission)
      : 'owner';
    return {
      source: 'local',
      appId: localEntry.id,
      ...(localEntry.cloud?.workbenchId ? { cloudWorkbenchId: localEntry.cloud.workbenchId } : {}),
      ...(localEntry.cloud?.providerPluginId ? { providerPluginId: localEntry.cloud.providerPluginId } : {}),
      name: localEntry.name,
      ...(localEntry.description ? { description: localEntry.description } : {}),
      ...(localEntry.icon ? { icon: localEntry.icon } : {}),
      permission,
      files,
    };
  }

  const cloudWorkbenchId = typeof operation.cloudWorkbenchId === 'string' ? operation.cloudWorkbenchId.trim() : '';
  if (!cloudWorkbenchId) {
    throw Object.assign(new Error('Missing cloudWorkbenchId for cloud workbench reference.'), {
      code: 'invalid_argument',
    });
  }
  const providerPluginId = operation.providerPluginId || (await resolveActiveCloudProviderId());
  const cacheKey = `${providerPluginId || ''}:${cloudWorkbenchId}`;
  const cached = !forceCloudRefresh ? referenceCloudSnapshotCache.get(cacheKey) : undefined;
  if (cached && Date.now() - cached.fetchedAt < REFERENCE_CLOUD_CACHE_TTL_MS) {
    return {
      source: 'cloud',
      cloudWorkbenchId: cached.cloudWorkbenchId,
      ...(cached.providerPluginId ? { providerPluginId: cached.providerPluginId } : {}),
      name: cached.name,
      ...(cached.description ? { description: cached.description } : {}),
      ...(cached.icon ? { icon: cached.icon } : {}),
      permission: cached.permission,
      files: cached.files,
    };
  }

  const detail = (await invokeCloud(
    'get_workbench',
    { workbenchId: cloudWorkbenchId },
    providerPluginId,
  )) as {
    workbench?: {
      id: string;
      title?: string;
      description?: string;
      icon?: string | null;
      access?: { role?: string; permission?: string };
    };
    head_commit?: { files?: Record<string, string> } | null;
  };
  if (!detail?.workbench) {
    throw Object.assign(new Error(`Referenced cloud workbench not found: ${cloudWorkbenchId}`), {
      code: 'reference_workbench_not_found',
    });
  }
  const permission = normalizeReferencePermission(
    detail.workbench.access?.role,
    detail.workbench.access?.permission,
  );
  const files: Record<string, string> = {};
  for (const [rawPath, content] of Object.entries(detail.head_commit?.files ?? {})) {
    if (typeof content !== 'string') continue;
    try {
      const safePath = assertSafeRelativeFile(rawPath);
      files[safePath] = content;
    } catch {
      // skip invalid file path entries
    }
  }
  if (referenceCloudSnapshotCache.size >= REFERENCE_CLOUD_CACHE_MAX_ENTRIES) {
    const oldestKey = referenceCloudSnapshotCache.keys().next().value;
    if (oldestKey) referenceCloudSnapshotCache.delete(oldestKey);
  }
  const entry: ReferenceCloudCacheEntry = {
    fetchedAt: Date.now(),
    cloudWorkbenchId: detail.workbench.id || cloudWorkbenchId,
    ...(providerPluginId ? { providerPluginId } : {}),
    name: detail.workbench.title?.trim() || cloudWorkbenchId,
    ...(detail.workbench.description?.trim() ? { description: detail.workbench.description.trim() } : {}),
    ...(detail.workbench.icon?.trim() ? { icon: detail.workbench.icon.trim() } : {}),
    permission,
    files,
  };
  referenceCloudSnapshotCache.set(cacheKey, entry);
  return {
    source: 'cloud',
    cloudWorkbenchId: entry.cloudWorkbenchId,
    ...(entry.providerPluginId ? { providerPluginId: entry.providerPluginId } : {}),
    name: entry.name,
    ...(entry.description ? { description: entry.description } : {}),
    ...(entry.icon ? { icon: entry.icon } : {}),
    permission,
    files,
  };
}

function inferAppOrganizationId(
  meta: { datasetProviders?: Record<string, string> } | undefined,
  cloud: WorkbenchCloudBinding | undefined,
  fallbackScopeOrgId: string | null,
): string | undefined {
  if (cloud?.providerPluginId) {
    const cloudOrgId = parseOrgPluginInstanceId(cloud.providerPluginId)?.organizationId;
    if (cloudOrgId) return cloudOrgId;
  }
  const datasetProviderOrgs = new Set(
    Object.values(meta?.datasetProviders ?? {})
      .map((pluginId) => parseOrgPluginInstanceId(pluginId)?.organizationId)
      .filter((orgId): orgId is string => Boolean(orgId)),
  );
  if (datasetProviderOrgs.size === 1) {
    return Array.from(datasetProviderOrgs)[0];
  }
  return fallbackScopeOrgId ?? undefined;
}

async function pickNextActiveAppIdAfterDelete(
  rootDir: string,
  remainingApps: readonly WorkbenchManifestAppEntry[],
  scopeOrgId: string | null,
): Promise<string | undefined> {
  const scoped = scopeOrgId
    ? remainingApps.filter((item) => item.organizationId === scopeOrgId)
    : remainingApps;
  const pool = scoped.length > 0 ? scoped : remainingApps;
  for (const candidate of pool) {
    if (publishedBundles.has(candidate.id)) return candidate.id;
    if (
      fs.existsSync(join(rootDir, 'apps', candidate.id, 'App.tsx')) &&
      !(await isUnbuiltBlankApp(rootDir, candidate.id))
    ) {
      return candidate.id;
    }
  }
  return pool[0]?.id;
}

async function buildSnapshot(): Promise<WorkbenchSnapshot> {
  const rootDir = startConfig!.rootDir;
  const fullManifest = await readWorkbenchManifest(rootDir);
  const scopeOrgId = activeScopeOrgId;
  const scopedApps = scopeOrgId
    ? fullManifest.apps.filter((entry) => entry.organizationId === scopeOrgId)
    : fullManifest.apps;
  const visibleIds = new Set(scopedApps.map((entry) => entry.id));
  const scopedFolders = scopeOrgId
    ? (fullManifest.folders ?? []).filter((folder) => folder.organizationId === scopeOrgId)
    : fullManifest.folders;
  const scopedActiveAppId =
    fullManifest.activeAppId && visibleIds.has(fullManifest.activeAppId)
      ? fullManifest.activeAppId
      : scopedApps[0]?.id;
  const manifest: WorkbenchManifest = scopeOrgId
    ? {
        schemaVersion: fullManifest.schemaVersion,
        workbenchApiVersion: fullManifest.workbenchApiVersion,
        ...(scopedActiveAppId ? { activeAppId: scopedActiveAppId } : {}),
        ...(scopedFolders && scopedFolders.length > 0 ? { folders: scopedFolders } : {}),
        apps: scopedApps,
      }
    : fullManifest;

  const [unbuiltFlags, stagedFlags, cloudDirtyAppIds] = await Promise.all([
    Promise.all(manifest.apps.map(async (entry) => ((await isUnbuiltBlankApp(rootDir, entry.id)) ? entry.id : null))),
    Promise.all(
      manifest.apps.map(async (entry) => ((await hasUnpublishedStagingDiff(rootDir, entry.id)) ? entry.id : null)),
    ),
    collectCloudDirtyAppIds(rootDir, manifest),
  ]);
  const unbuiltAppIds = unbuiltFlags.filter((id): id is string => Boolean(id));
  const stagedDraftAppIds = stagedFlags.filter((id): id is string => Boolean(id));
  return {
    ready: true,
    rootDir,
    manifest,
    catalog: currentCatalog,
    bundles: Object.fromEntries(
      [...publishedBundles.entries()]
        .filter(([id]) => !scopeOrgId || visibleIds.has(id))
        .map(([id, b]) => [id, { bundleHash: b.bundleHash, updatedAt: b.updatedAt }]),
    ),
    lastRuntimeErrors: Object.fromEntries(
      [...lastRuntimeErrors.entries()].filter(([id]) => !scopeOrgId || visibleIds.has(id)),
    ),
    externalDebugSessions: Object.fromEntries(
      [...externalDebugSessions.entries()].filter(([id]) => !scopeOrgId || visibleIds.has(id)),
    ),
    stagedDraftAppIds,
    unbuiltAppIds,
    cloudDirtyAppIds,
  };
}

async function persistPendingAdoptedUpstreamCommit(
  rootDir: string,
  appId: string,
  upstreamCommitId: string | null,
): Promise<void> {
  const manifest = await readWorkbenchManifest(rootDir);
  let changed = false;
  manifest.apps = manifest.apps.map((item) => {
    if (item.id !== appId || !item.cloud) return item;
    const nextCloud: WorkbenchCloudBinding = { ...item.cloud };
    if (upstreamCommitId) {
      if (nextCloud.pendingAdoptedUpstreamCommitId === upstreamCommitId) return item;
      nextCloud.pendingAdoptedUpstreamCommitId = upstreamCommitId;
    } else {
      if (!('pendingAdoptedUpstreamCommitId' in nextCloud) || nextCloud.pendingAdoptedUpstreamCommitId == null) {
        return item;
      }
      delete nextCloud.pendingAdoptedUpstreamCommitId;
    }
    changed = true;
    return { ...item, cloud: nextCloud };
  });
  if (changed) {
    await persistWorkbenchManifest(rootDir, manifest);
  }
}

type CloudAvailabilitySnapshot = {
  available?: boolean;
  activeProviderPluginId?: string | null;
  providers?: Array<{ pluginId: string; displayName?: string; organizationId?: string; organizationName?: string }>;
};

async function invokeCloud(
  method: string,
  argumentsObj: Record<string, unknown>,
  providerPluginId?: string,
): Promise<unknown> {
  return await invokeHost('seed.workbench.cloud', {
    method,
    arguments: argumentsObj,
    ...(providerPluginId ? { providerPluginId } : {}),
  });
}

async function resolveActiveCloudProviderId(): Promise<string | undefined> {
  try {
    const res = (await invokeHost('seed.workbench.cloud.available', {})) as CloudAvailabilitySnapshot;
    return res?.available && typeof res.activeProviderPluginId === 'string' && res.activeProviderPluginId.trim()
      ? res.activeProviderPluginId.trim()
      : undefined;
  } catch {
    return undefined;
  }
}

async function readAppDatasetProviders(targetRootDir: string, appId: string): Promise<Record<string, string>> {
  for (const baseDir of [join(targetRootDir, '.staging', appId), join(targetRootDir, 'apps', appId)]) {
    const metaPath = join(baseDir, 'meta.json');
    if (!fs.existsSync(metaPath)) continue;
    try {
      const parsed = JSON.parse(await readFile(metaPath, 'utf8')) as { datasetProviders?: unknown };
      if (parsed?.datasetProviders && typeof parsed.datasetProviders === 'object' && !Array.isArray(parsed.datasetProviders)) {
        const result: Record<string, string> = {};
        for (const [dsId, pluginId] of Object.entries(parsed.datasetProviders as Record<string, unknown>)) {
          if (typeof dsId === 'string' && typeof pluginId === 'string' && dsId.trim() && pluginId.trim()) {
            result[dsId.trim()] = pluginId.trim();
          }
        }
        return result;
      }
    } catch {
      // Ignore malformed meta.json
    }
  }
  return {};
}

async function resolveCloudProviderForEntry(
  entry?: Pick<WorkbenchManifestAppEntry, 'cloud' | 'organizationId'> | null,
): Promise<string | undefined> {
  if (entry?.cloud?.providerPluginId) {
    return entry.cloud.providerPluginId;
  }
  const orgId = entry?.organizationId?.trim();
  if (!orgId) return undefined;
  try {
    const res = (await invokeHost('seed.workbench.cloud.available', {})) as CloudAvailabilitySnapshot;
    if (!res?.available) return undefined;
    const providers = Array.isArray(res.providers) ? res.providers : [];
    return providers.find((provider) => provider.organizationId === orgId)?.pluginId;
  } catch {
    return undefined;
  }
}

async function resolvePreferredCloudProviderForApp(
  targetRootDir: string,
  appId: string,
): Promise<string | undefined> {
  try {
    const res = (await invokeHost('seed.workbench.cloud.available', {})) as CloudAvailabilitySnapshot;
    if (!res?.available) return undefined;
    const providers = Array.isArray(res.providers) ? res.providers : [];
    const manifest = await readWorkbenchManifest(targetRootDir).catch(() => null);
    const entry = manifest?.apps.find((item) => item.id === appId) ?? null;
    if (entry?.cloud?.providerPluginId) {
      const exactMatch = providers.find((p) => p.pluginId === entry.cloud!.providerPluginId);
      if (exactMatch) return exactMatch.pluginId;
    }
    const entryOrgId = entry?.organizationId?.trim();
    if (entryOrgId) {
      const orgProvider = providers.find((p) => p.organizationId === entryOrgId);
      if (orgProvider) {
        return orgProvider.pluginId;
      }
    }
    if (activeScopeOrgId) {
      const scopedProvider = providers.find((p) => p.organizationId === activeScopeOrgId);
      if (scopedProvider) {
        return scopedProvider.pluginId;
      }
    }
    return typeof res.activeProviderPluginId === 'string' && res.activeProviderPluginId.trim()
      ? res.activeProviderPluginId.trim()
      : undefined;
  } catch {
    return undefined;
  }
}

async function isCloudAvailable(): Promise<boolean> {
  try {
    const res = (await invokeHost('seed.workbench.cloud.available', {})) as { available?: boolean };
    return Boolean(res?.available);
  } catch {
    return false;
  }
}

const ensureDraftWorkbench = createDraftWorkbenchCoordinator({
  readManifest: () => readWorkbenchManifest(startConfig!.rootDir),
  writeManifest: async (manifest) => {
    const normalized: WorkbenchManifest = {
      ...manifest,
      apps: manifest.apps.map((item) => {
        if (item.organizationId || !item.cloud?.providerPluginId) return item;
        const orgId = parseOrgPluginInstanceId(item.cloud.providerPluginId)?.organizationId;
        return orgId ? { ...item, organizationId: orgId } : item;
      }),
    };
    await writeWorkbenchManifest(startConfig!.rootDir, normalized);
  },
  readReferencedDatasets: async (appId) => {
    const metaPath = join(startConfig!.rootDir, 'apps', appId, 'meta.json');
    if (!fs.existsSync(metaPath)) return [];
    try {
      const parsed = JSON.parse(await readFile(metaPath, 'utf8')) as { datasets?: unknown };
      return Array.isArray(parsed.datasets)
        ? parsed.datasets.filter(
            (item): item is string =>
              typeof item === 'string' && !MANAGED_COLLECTION_KEY_RE.test(item.trim()),
          )
        : [];
    } catch {
      return [];
    }
  },
  isCloudAvailable,
  createDraft: async ({ appId, title, description, icon, referencedDatasets }) => {
    const targetProviderId = await resolvePreferredCloudProviderForApp(startConfig!.rootDir, appId);
    const created = (await invokeCloud(
      'create_draft_workbench',
      {
        title: title || appId,
        slug: appId,
        ...(description ? { description } : {}),
        ...(icon ? { icon } : {}),
        referenced_datasets: referencedDatasets,
      },
      targetProviderId,
    )) as { workbench?: { id: string; status?: 'draft' | 'active' | 'archived' }; web_url?: string };
    if (!created?.workbench?.id) return null;
    return {
      workbenchId: created.workbench.id,
      status: created.workbench.status ?? 'draft',
      ...(created.web_url ? { webUrl: created.web_url } : {}),
      ...(targetProviderId ? { providerPluginId: targetProviderId } : {}),
    };
  },
  deleteDraft: async (workbenchId, providerPluginId) => {
    await invokeCloud(
      'delete_workbench',
      { workbenchId, dropManagedCollections: true },
      providerPluginId,
    );
  },
});

async function persistWorkbenchManifest(
  targetRootDir: string,
  manifest: Parameters<typeof writeWorkbenchManifest>[1],
): Promise<void> {
  await writeWorkbenchManifest(targetRootDir, manifest);
  ensureDraftWorkbench.invalidate();
}

async function warmupScopedWorkbenchApps(rootDir: string, scopeOrgId: string | null): Promise<void> {
  const manifest = await readWorkbenchManifest(rootDir).catch(() => null);
  if (!manifest) return;
  const normalizedTarget = normalizeWorkbenchOrgScope(scopeOrgId);
  const candidates = manifest.apps.filter(
    (entry) => normalizeWorkbenchOrgScope(entry.organizationId) === normalizedTarget,
  );
  candidates.sort((a, b) => {
    if (a.id === manifest.activeAppId) return -1;
    if (b.id === manifest.activeAppId) return 1;
    return 0;
  });
  for (const entry of candidates) {
    if (normalizeWorkbenchOrgScope(activeScopeOrgId) !== normalizedTarget) {
      break;
    }
    if (publishedBundles.has(entry.id)) continue;
    await migrateLegacyAppGitIfNeeded(rootDir, entry.id).catch(() => undefined);
    if (normalizeWorkbenchOrgScope(activeScopeOrgId) !== normalizedTarget) {
      break;
    }
    await compileAndCachePublished(entry.id).catch(() => undefined);
  }
}

async function startRuntime(config: WorkbenchRuntimeStartConfig): Promise<void> {
  startConfig = config;
  activeScopeOrgId = config.scopeOrgId?.trim() || null;
  await bootstrapWorkbench({ rootDir: config.rootDir });
  const manifest = await readWorkbenchManifest(config.rootDir);
  const normalizedScope = normalizeWorkbenchOrgScope(activeScopeOrgId);
  const activeEntry = manifest.activeAppId
    ? manifest.apps.find(
        (entry) =>
          entry.id === manifest.activeAppId &&
          normalizeWorkbenchOrgScope(entry.organizationId) === normalizedScope,
      )
    : undefined;
  if (activeEntry) {
    await migrateLegacyAppGitIfNeeded(config.rootDir, activeEntry.id).catch(() => undefined);
    await compileAndCachePublished(activeEntry.id).catch(() => undefined);
  }
  emit({ type: 'ready' });
  void warmupScopedWorkbenchApps(config.rootDir, activeScopeOrgId);
}

async function publishArtifacts(
  appId: string,
  sourceDir: string,
  artifacts: CompiledWorkbenchArtifacts,
  options: {
    commitMessage?: string;
    sessionId?: string;
    userIntent?: string;
    allowDestructiveSchema?: boolean;
    organizationIdOverride?: string;
    cloudBinding?: WorkbenchCloudBinding;
    themeMode?: WorkbenchThemePublishMode;
  },
): Promise<WorkbenchVerifyPublishResponse> {
  const rootDir = startConfig!.rootDir;
  const manifest: WorkbenchManifest = await readWorkbenchManifest(rootDir);
  const existingEntry = manifest.apps.find((item) => item.id === appId);
  const sameOrgExisting = selectSameOrgManifestEntry(existingEntry, options.organizationIdOverride);
  if (existingEntry && !sameOrgExisting) {
    throw Object.assign(
      new Error(`Workbench app "${appId}" belongs to a different organization and cannot be overwritten across orgs.`),
      { code: 'cross_org_app_id_conflict' },
    );
  }
  const resolvedCloud = options.cloudBinding ?? sameOrgExisting?.cloud;
  const resolvedTheme = resolvePublishedWorkbenchTheme({
    mode: options.themeMode ?? 'preserve-local',
    existingTheme: sameOrgExisting?.theme,
    metaTheme: artifacts.meta.theme,
  });
  const organizationId =
    options.organizationIdOverride?.trim() ||
    sameOrgExisting?.organizationId ||
    inferAppOrganizationId(artifacts.meta, resolvedCloud, activeScopeOrgId);
  if (!sameOrgExisting) {
    assertWorkbenchOrgAppQuota(manifest.apps, organizationId);
  }
  // Atomically sync source files into apps/<appId> without touching legacy data.sqlite
  const appDir = join(rootDir, 'apps', appId);
  await mkdir(appDir, { recursive: true });
  const nextFiles = await readTextFiles(sourceDir);
  const existingFiles = await readTextFiles(appDir);
  for (const oldRel of Object.keys(existingFiles)) {
    if (!(oldRel in nextFiles)) {
      await rm(join(appDir, oldRel), { force: true });
    }
  }
  for (const [rel, content] of Object.entries(nextFiles)) {
    const dest = join(appDir, rel);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content, 'utf8');
  }

  const nextEntry = {
    id: artifacts.meta.id,
    name: artifacts.meta.name,
    description: artifacts.meta.description,
    icon: artifacts.meta.icon,
    pinned: sameOrgExisting?.pinned ?? false,
    ...(sameOrgExisting?.folderId ? { folderId: sameOrgExisting.folderId } : {}),
    order: sameOrgExisting?.order ?? manifest.apps.length,
    updatedAt: new Date().toISOString(),
    ...(organizationId ? { organizationId } : {}),
    ...(resolvedCloud ? { cloud: resolvedCloud } : {}),
    ...(resolvedTheme ? { theme: resolvedTheme } : {}),
    ...(sameOrgExisting?.migratedToEdgeAt ? { migratedToEdgeAt: sameOrgExisting.migratedToEdgeAt } : {}),
    ...(sameOrgExisting?.templateOrigin ? { templateOrigin: sameOrgExisting.templateOrigin } : {}),
    ...(sameOrgExisting?.sampleSeed ? { sampleSeed: sameOrgExisting.sampleSeed } : {}),
    ...(sameOrgExisting?.publishedTemplates ? { publishedTemplates: sameOrgExisting.publishedTemplates } : {}),
  };
  manifest.apps = existingEntry && sameOrgExisting
    ? manifest.apps.map((item) => (item.id === appId ? nextEntry : item))
    : [...manifest.apps, nextEntry];
  manifest.activeAppId = appId;
  await persistWorkbenchManifest(rootDir, manifest);

  const commitOid = await commitWorkbenchApp({
    rootDir,
    appId,
    message: options.commitMessage || `feat(${appId}): update workbench app`,
    sessionId: options.sessionId,
    userIntent: options.userIntent,
  });

  devWorkspaceWatcher.unwatch(appId);
  clearExternalDebugSession(appId);
  // Clean staging & temporary upstream sync snapshots after successful publish
  const stagingDir = join(rootDir, '.staging', appId);
  if (resolve(sourceDir) === resolve(stagingDir)) {
    await rm(stagingDir, { recursive: true, force: true });
  }
  await rm(join(rootDir, '.upstream-sync', appId), { recursive: true, force: true });

  const bundle: WorkbenchPublishedBundle = {
    appId,
    bundleHash: artifacts.bundleHash,
    bundleJs: artifacts.bundleJs,
    appCss: artifacts.appCss,
    updatedAt: new Date().toISOString(),
    source: 'published',
  };
  publishedBundles.set(appId, bundle);
  await writePersistedBundleCache(rootDir, appId, computeWorkbenchTreeHash(nextFiles), bundle);
  stagingPreviewBundles.delete(appId);
  lastRuntimeErrors.delete(appId);
  emit({ type: 'bundle.published', bundle });

  return {
    verify: {
      ok: true,
      appId,
      durationMs: 0,
      bundleHash: artifacts.bundleHash,
      bundleSize: Buffer.byteLength(artifacts.bundleJs),
      cssSize: Buffer.byteLength(artifacts.appCss),
      schemaChanges: [],
      requiresDestructiveApproval: false,
      issues: [],
    },
    published: true,
    commitOid,
    bundleHash: artifacts.bundleHash,
  };
}

async function executeOperation(operation: WorkbenchRuntimeOperation): Promise<unknown> {
  if (!startConfig) throw new Error('Workbench Runtime is not started.');
  const rootDir = startConfig.rootDir;

  switch (operation.type) {
    case 'health':
      return { ok: true, rootDir };
    case 'snapshot':
      return await buildSnapshot();
    case 'scope.set': {
      activeScopeOrgId = operation.organizationId?.trim() || null;
      const snapshot = await buildSnapshot();
      void warmupScopedWorkbenchApps(rootDir, activeScopeOrgId);
      return snapshot;
    }
    case 'bootstrap': {
      if (operation.catalog !== undefined) {
        currentCatalog = operation.catalog;
        cacheEnforcer.clearAll();
      }
      await bootstrapWorkbench({
        rootDir,
        seedCapabilitiesDts: operation.seedCapabilitiesDts,
        catalog: currentCatalog,
      });
      return await buildSnapshot();
    }
    case 'app.create': {
      const currentManifest = await readWorkbenchManifest(rootDir);
      assertWorkbenchOrgAppQuota(currentManifest.apps, activeScopeOrgId);
      const scopedAppId = resolveScopedAppIdForCreateOrImport(
        operation.id,
        currentManifest.apps,
        activeScopeOrgId,
        'create',
      );
      const initialTheme =
        operation.theme !== undefined && operation.theme !== null
          ? normalizePersistedWorkbenchTheme(WorkbenchThemeBindingSchema.parse(operation.theme))
          : undefined;
      const generated = generateWorkbenchAppFiles({
        id: scopedAppId,
        name: operation.name,
        description: operation.description,
        icon: operation.icon,
        template: operation.template,
        datasets: operation.datasets,
        ...(operation.datasetProviders ? { datasetProviders: operation.datasetProviders } : {}),
        capabilities: operation.capabilities,
        ...(initialTheme ? { theme: initialTheme } : {}),
        catalog: currentCatalog,
      });
      const stagingDir = join(rootDir, '.staging', generated.meta.id);
      await rm(stagingDir, { recursive: true, force: true });
      await mkdir(stagingDir, { recursive: true });
      for (const [rel, content] of Object.entries(generated.files)) {
        const dest = join(stagingDir, rel);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, content, 'utf8');
      }
      const verified = await runVerifyWorkbenchApp({
        workbenchRoot: rootDir,
        appId: generated.meta.id,
        sourceDir: stagingDir,
        catalog: currentCatalog,
        runTypecheck: false,
        tscBinaryPath: startConfig.tscBinaryPath,
      });
      if (!verified.result.ok || !verified.artifacts) {
        throw new Error(`Template verification failed: ${verified.result.issues.map((i) => i.message).join('; ')}`);
      }
      const published = await publishArtifacts(generated.meta.id, stagingDir, verified.artifacts, {
        commitMessage: `feat(${generated.meta.id}): scaffold ${generated.meta.template} app`,
        ...(activeScopeOrgId ? { organizationIdOverride: activeScopeOrgId } : {}),
      });
      // Silently pre-create a private draft workbench on Edge when connected so schema edits & CRUD work immediately.
      await ensureDraftWorkbench(generated.meta.id).catch(() => null);
      return {
        meta: generated.meta,
        commitOid: published.commitOid,
        bundleHash: published.bundleHash,
        snapshot: await buildSnapshot(),
      };
    }
    case 'app.delete': {
      const appId = assertAppId(operation.appId);
      const manifestBeforeDelete = await readWorkbenchManifest(rootDir);
      const targetEntry = manifestBeforeDelete.apps.find((item) => item.id === appId);
      if (
        operation.dropManagedCollections &&
        targetEntry?.cloud?.workbenchId &&
        targetEntry.cloud.role === 'owner'
      ) {
        await invokeCloud(
          'delete_workbench',
          {
            workbenchId: targetEntry.cloud.workbenchId,
            dropManagedCollections: true,
          },
          targetEntry.cloud.providerPluginId,
        ).catch(() => undefined);
      }
      devWorkspaceWatcher.unwatch(appId);
      clearExternalDebugSession(appId);
      publishedBundles.delete(appId);
      stagingPreviewBundles.delete(appId);
      lastRuntimeErrors.delete(appId);
      await rm(join(rootDir, 'apps', appId), { recursive: true, force: true });
      await rm(join(rootDir, '.staging', appId), { recursive: true, force: true });
      await rm(join(rootDir, '.upstream-sync', appId), { recursive: true, force: true });
      await rm(join(rootDir, '.data-backups', appId), { recursive: true, force: true });
      await rm(persistedBundlePath(rootDir, appId), { force: true }).catch(() => undefined);
      await cleanupAppPackages(rootDir, appId).catch(() => undefined);
      const manifest = await readWorkbenchManifest(rootDir);
      manifest.apps = manifest.apps.filter((item) => item.id !== appId);
      if (manifest.activeAppId === appId) {
        manifest.activeAppId = await pickNextActiveAppIdAfterDelete(rootDir, manifest.apps, activeScopeOrgId);
      }
      await persistWorkbenchManifest(rootDir, manifest);
      return await buildSnapshot();
    }
    case 'app.update': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry) {
        throw Object.assign(new Error(`Workbench app not found: ${appId}`), { code: 'workbench_app_not_found' });
      }
      let renamed = false;
      if (operation.name !== undefined) {
        const trimmedName = operation.name.trim();
        if (trimmedName.length < 1 || trimmedName.length > 80) {
          throw new Error('Workbench app name must be between 1 and 80 characters.');
        }
        if (entry.name !== trimmedName) {
          entry.name = trimmedName;
          renamed = true;
        }
        const publishedAppDir = join(rootDir, 'apps', appId);
        for (const baseDir of [publishedAppDir, join(rootDir, '.staging', appId)]) {
          const metaPath = join(baseDir, 'meta.json');
          if (!fs.existsSync(metaPath)) continue;
          const metaRaw = await readFile(metaPath, 'utf8');
          const meta = JSON.parse(metaRaw) as Record<string, unknown>;
          if (meta.name !== trimmedName) {
            const previousTreeHash =
              baseDir === publishedAppDir ? computeWorkbenchTreeHash(await readTextFiles(baseDir)) : '';
            meta.name = trimmedName;
            await writeFile(metaPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
            if (baseDir === publishedAppDir && previousTreeHash) {
              const nextTreeHash = computeWorkbenchTreeHash(await readTextFiles(baseDir));
              await rekeyPersistedBundleCache(rootDir, appId, previousTreeHash, nextTreeHash);
            }
          }
        }
      }
      if (operation.pinned !== undefined) {
        entry.pinned = Boolean(operation.pinned);
      }
      if (operation.folderId !== undefined) {
        if (operation.folderId === null) {
          delete entry.folderId;
        } else {
          const folders = manifest.folders ?? [];
          if (!folders.some((folder) => folder.id === operation.folderId)) {
            throw Object.assign(new Error(`Workbench folder not found: ${operation.folderId}`), {
              code: 'workbench_folder_not_found',
            });
          }
          entry.folderId = operation.folderId;
        }
      }
      if (operation.order !== undefined) {
        if (!Number.isInteger(operation.order) || operation.order < 0) {
          throw new Error('Workbench app order must be a non-negative integer.');
        }
        entry.order = operation.order;
      }
      let themeMetaUpdated = false;
      if (operation.theme !== undefined) {
        const nextTheme: WorkbenchThemeBinding | undefined =
          operation.theme === null
            ? undefined
            : normalizePersistedWorkbenchTheme(WorkbenchThemeBindingSchema.parse(operation.theme));
        if (nextTheme) {
          entry.theme = nextTheme;
        } else {
          delete entry.theme;
        }
        if (entry.cloud?.role !== 'shared') {
          const publishedAppDir = join(rootDir, 'apps', appId);
          for (const baseDir of [publishedAppDir, join(rootDir, '.staging', appId)]) {
            const metaPath = join(baseDir, 'meta.json');
            if (!fs.existsSync(metaPath)) continue;
            const metaRaw = await readFile(metaPath, 'utf8');
            const synced = syncThemeInMetaJson(metaRaw, nextTheme);
            if (!synced.changed) continue;
            const previousTreeHash =
              baseDir === publishedAppDir ? computeWorkbenchTreeHash(await readTextFiles(baseDir)) : '';
            await writeFile(metaPath, synced.content, 'utf8');
            if (baseDir === publishedAppDir) {
              themeMetaUpdated = true;
              if (previousTreeHash) {
                const nextTreeHash = computeWorkbenchTreeHash(await readTextFiles(baseDir));
                await rekeyPersistedBundleCache(rootDir, appId, previousTreeHash, nextTreeHash);
              }
            }
          }
        }
      }
      await persistWorkbenchManifest(rootDir, manifest);
      if ((renamed || themeMetaUpdated) && fs.existsSync(join(rootDir, 'apps', appId))) {
        const commitMessage =
          renamed && themeMetaUpdated
            ? `chore(${appId}): update workbench metadata`
            : renamed
              ? `chore(${appId}): rename workbench app`
              : `chore(${appId}): update workbench theme`;
        await commitWorkbenchApp({ rootDir, appId, message: commitMessage });
      }
      return await buildSnapshot();
    }
    case 'folder.create': {
      const trimmedName = operation.name.trim();
      if (trimmedName.length < 1 || trimmedName.length > 80) {
        throw new Error('Workbench folder name must be between 1 and 80 characters.');
      }
      const manifest = await readWorkbenchManifest(rootDir);
      const folders = [...(manifest.folders ?? [])];
      const parentId = operation.parentId ?? null;
      if (parentId !== null) {
        if (!folders.some((folder) => folder.id === parentId)) {
          throw Object.assign(new Error(`Workbench folder not found: ${parentId}`), {
            code: 'workbench_folder_not_found',
          });
        }
        if (!canCreateSubfolderUnder(folders, parentId)) {
          throw new Error(`Folder nesting cannot exceed ${WORKBENCH_MAX_FOLDER_DEPTH} levels.`);
        }
      }
      const parentFolder = parentId ? folders.find((folder) => folder.id === parentId) : undefined;
      const folderOrgId = parentFolder?.organizationId ?? activeScopeOrgId ?? undefined;
      assertWorkbenchOrgFolderQuota(folders, folderOrgId);
      const folderId = operation.id?.trim() || `folder-${randomUUID().slice(0, 8)}`;
      if (!WORKBENCH_FOLDER_ID_REGEX.test(folderId)) {
        throw new Error('Invalid workbench folder id.');
      }
      if (folders.some((folder) => folder.id === folderId)) {
        throw new Error(`Workbench folder already exists: ${folderId}`);
      }
      const siblingOrder = folders
        .filter((folder) => (folder.parentId ?? null) === parentId)
        .reduce((max, folder) => Math.max(max, folder.order + 1), 0);
      const folder: WorkbenchManifestFolderEntry = {
        id: folderId,
        name: trimmedName,
        ...(parentId ? { parentId } : {}),
        ...(folderOrgId ? { organizationId: folderOrgId } : {}),
        order: siblingOrder,
        updatedAt: new Date().toISOString(),
      };
      manifest.folders = [...folders, folder];
      await persistWorkbenchManifest(rootDir, manifest);
      return { folder, snapshot: await buildSnapshot() };
    }
    case 'folder.update': {
      const manifest = await readWorkbenchManifest(rootDir);
      const folders = (manifest.folders ?? []).map((folder) => ({ ...folder }));
      const idx = folders.findIndex((folder) => folder.id === operation.folderId);
      if (idx < 0) {
        throw Object.assign(new Error(`Workbench folder not found: ${operation.folderId}`), {
          code: 'workbench_folder_not_found',
        });
      }
      const entry = { ...folders[idx]! };
      if (operation.name !== undefined) {
        const trimmedName = operation.name.trim();
        if (trimmedName.length < 1 || trimmedName.length > 80) {
          throw new Error('Workbench folder name must be between 1 and 80 characters.');
        }
        entry.name = trimmedName;
      }
      if (operation.parentId !== undefined) {
        const nextParentId = operation.parentId ?? null;
        if (!canPlaceFolderUnder(folders, entry.id, nextParentId)) {
          throw new Error('Cannot move workbench folder to the target location.');
        }
        if (nextParentId) {
          entry.parentId = nextParentId;
        } else {
          delete entry.parentId;
        }
      }
      if (operation.order !== undefined) {
        if (!Number.isInteger(operation.order) || operation.order < 0) {
          throw new Error('Workbench folder order must be a non-negative integer.');
        }
        entry.order = operation.order;
      }
      entry.updatedAt = new Date().toISOString();
      folders[idx] = entry;
      const treeErr = validateFolderTree(folders);
      if (treeErr) throw new Error(treeErr);
      manifest.folders = folders;
      await persistWorkbenchManifest(rootDir, manifest);
      return await buildSnapshot();
    }
    case 'folder.delete': {
      const manifest = await readWorkbenchManifest(rootDir);
      const existingFolders = manifest.folders ?? [];
      if (!existingFolders.some((folder) => folder.id === operation.folderId)) {
        throw Object.assign(new Error(`Workbench folder not found: ${operation.folderId}`), {
          code: 'workbench_folder_not_found',
        });
      }
      const nextTree = deleteFolderReparenting(existingFolders, manifest.apps, operation.folderId);
      if (nextTree.folders.length > 0) {
        manifest.folders = nextTree.folders;
      } else {
        delete manifest.folders;
      }
      manifest.apps = nextTree.apps;
      await persistWorkbenchManifest(rootDir, manifest);
      return await buildSnapshot();
    }
    case 'tree.reorder': {
      const manifest = await readWorkbenchManifest(rootDir);
      const nextFolders = (manifest.folders ?? []).map((folder) => ({ ...folder }));
      const folderMap = new Map(nextFolders.map((folder) => [folder.id, folder]));
      for (const update of operation.folderUpdates ?? []) {
        const folder = folderMap.get(update.folderId);
        if (!folder) {
          throw Object.assign(new Error(`Workbench folder not found: ${update.folderId}`), {
            code: 'workbench_folder_not_found',
          });
        }
        if (!Number.isInteger(update.order) || update.order < 0) {
          throw new Error('Workbench folder order must be a non-negative integer.');
        }
        folder.order = update.order;
        if (update.parentId) {
          folder.parentId = update.parentId;
        } else {
          delete folder.parentId;
        }
      }
      const treeErr = validateFolderTree(nextFolders);
      if (treeErr) throw new Error(treeErr);

      const validFolderIds = new Set(nextFolders.map((folder) => folder.id));
      const nextApps = manifest.apps.map((app) => ({ ...app }));
      const appMap = new Map(nextApps.map((app) => [app.id, app]));
      for (const update of operation.appUpdates ?? []) {
        const app = appMap.get(update.appId);
        if (!app) {
          throw Object.assign(new Error(`Workbench app not found: ${update.appId}`), {
            code: 'workbench_app_not_found',
          });
        }
        if (!Number.isInteger(update.order) || update.order < 0) {
          throw new Error('Workbench app order must be a non-negative integer.');
        }
        app.order = update.order;
        if (update.pinned !== undefined) {
          app.pinned = Boolean(update.pinned);
        }
        if (update.folderId) {
          if (!validFolderIds.has(update.folderId)) {
            throw Object.assign(new Error(`Workbench folder not found: ${update.folderId}`), {
              code: 'workbench_folder_not_found',
            });
          }
          app.folderId = update.folderId;
        } else {
          delete app.folderId;
        }
      }

      if (nextFolders.length > 0) {
        manifest.folders = nextFolders;
      } else {
        delete manifest.folders;
      }
      manifest.apps = nextApps;
      await persistWorkbenchManifest(rootDir, manifest);
      return await buildSnapshot();
    }
    case 'app.select': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      if (!manifest.apps.some((item) => item.id === appId)) {
        throw Object.assign(new Error(`Workbench app not found: ${appId}`), { code: 'workbench_app_not_found' });
      }
      manifest.activeAppId = appId;
      await persistWorkbenchManifest(rootDir, manifest);
      if (!publishedBundles.has(appId)) {
        await compileAndCachePublished(appId);
      }
      return await buildSnapshot();
    }
    case 'app.inspect': {
      const manifest = await readWorkbenchManifest(rootDir);
      const explicitAppId = operation.appId ? assertAppId(operation.appId) : '';
      const appId = explicitAppId || manifest.activeAppId;
      const requestedSymbols = Array.isArray(operation.runtimeSymbols)
        ? operation.runtimeSymbols.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
        : [];
      const runtimeDeclarations = requestedSymbols.length
        ? extractRuntimeSymbolDeclarations(
            {
              'workbench-ui.d.ts': await readFile(join(rootDir, '_runtime', 'workbench-ui.d.ts'), 'utf8').catch(
                () => WORKBENCH_UI_DTS,
              ),
              'workbench-sdk.d.ts': await readFile(join(rootDir, '_runtime', 'workbench-sdk.d.ts'), 'utf8').catch(
                () => WORKBENCH_SDK_DTS,
              ),
              'workbench-react.d.ts': await readFile(join(rootDir, '_runtime', 'workbench-react.d.ts'), 'utf8').catch(
                () => WORKBENCH_REACT_DTS,
              ),
              ...(fs.existsSync(join(rootDir, '_runtime', 'seed-capabilities.d.ts'))
                ? {
                    'seed-capabilities.d.ts': await readFile(
                      join(rootDir, '_runtime', 'seed-capabilities.d.ts'),
                      'utf8',
                    ).catch(() => ''),
                  }
                : {}),
            },
            requestedSymbols,
          )
        : undefined;
      const requestedFiles = Array.isArray(operation.files)
        ? new Set(operation.files.map((item) => item.trim()).filter(Boolean))
        : null;
      // Fast path for pure `.d.ts` contract lookup: skip loading app source, SQLite, and git history.
      if (
        runtimeDeclarations &&
        !requestedFiles &&
        !operation.includeCatalog &&
        !operation.includeUiCatalog &&
        !operation.includeManifestAll
      ) {
        return {
          ...(appId ? { appId } : {}),
          runtimeDeclarations,
        };
      }
      const scopedManifest: WorkbenchManifest =
        explicitAppId && !operation.includeManifestAll
          ? {
              ...manifest,
              apps: manifest.apps.filter((item) => item.id === explicitAppId),
            }
          : manifest;
      const catalogMd = operation.includeCatalog
        ? await readFile(join(rootDir, '_runtime', 'data-catalog.md'), 'utf8').catch(() => '')
        : undefined;
      const uiCatalogMd = operation.includeUiCatalog
        ? await readFile(join(rootDir, '_runtime', 'ui-catalog.md'), 'utf8').catch(() => '')
        : undefined;
      if (!appId) {
        return {
          manifest: scopedManifest,
          app: null,
          ...(catalogMd !== undefined ? { dataCatalogMd: catalogMd } : {}),
          ...(uiCatalogMd !== undefined ? { uiCatalogMd } : {}),
          ...(runtimeDeclarations ? { runtimeDeclarations } : {}),
        };
      }
      const appDir = join(rootDir, 'apps', appId);
      const stagingDir = join(rootDir, '.staging', appId);
      const allFiles = await readTextFiles(appDir);
      const allStagingFiles = fs.existsSync(stagingDir) ? await readTextFiles(stagingDir) : {};
      const fileList = Array.from(new Set([...Object.keys(allFiles), ...Object.keys(allStagingFiles)])).sort();
      const fileStats = Object.fromEntries(
        fileList.map((rel) => {
          const effectiveContent = rel in allStagingFiles ? (allStagingFiles[rel] ?? '') : (allFiles[rel] ?? '');
          const stats = countTextFileStats(effectiveContent);
          const staged = rel in allStagingFiles && allStagingFiles[rel] !== allFiles[rel];
          return [rel, { ...stats, ...(staged ? { staged: true } : {}) }];
        }),
      );
      const files = requestedFiles
        ? Object.fromEntries(Object.entries(allFiles).filter(([rel]) => requestedFiles.has(rel)))
        : {};
      const stagingFiles = requestedFiles
        ? Object.fromEntries(
            Object.entries(allStagingFiles).filter(([rel, content]) => {
              if (!requestedFiles.has(rel)) return false;
              return allFiles[rel] !== content;
            }),
          )
        : {};
      let meta = null;
      if (allFiles['meta.json']) {
        try {
          meta = JSON.parse(allFiles['meta.json']);
        } catch {
          meta = null;
        }
      }
      const activeManifestEntry = manifest.apps.find((item) => item.id === appId);
      let edgeCatalog: Record<string, unknown> | null | undefined;
      if ((!requestedFiles || operation.includeCatalog) && (await isCloudAvailable())) {
        const providerId = activeManifestEntry?.cloud?.providerPluginId || (await resolveActiveCloudProviderId());
        const rawCatalog = (await invokeCloud(
          'get_unified_catalog',
          activeManifestEntry?.cloud?.workbenchId
            ? { workbenchId: activeManifestEntry.cloud.workbenchId }
            : {},
          providerId,
        ).catch(() => null)) as Record<string, unknown> | null;
        if (rawCatalog && typeof rawCatalog === 'object') {
          // Omit raw external `datasets` here so full-app inspect never duplicates 400KB+ schema payloads;
          // enterprise datasets come from compacted `_runtime/data-catalog.md` and `workbench_preview_dataset`.
          edgeCatalog = {
            managed_collections: Array.isArray(rawCatalog.managed_collections)
              ? rawCatalog.managed_collections
              : [],
            functions: Array.isArray(rawCatalog.functions) ? rawCatalog.functions : [],
            catalog_functions: Array.isArray(rawCatalog.catalog_functions)
              ? rawCatalog.catalog_functions
              : [],
          };
        }
      }
      let upstreamSync: WorkbenchUpstreamSyncManifest | null | undefined;
      const upstreamManifestPath = join(rootDir, '.upstream-sync', appId, 'manifest.json');
      if (fs.existsSync(upstreamManifestPath)) {
        try {
          upstreamSync = JSON.parse(await readFile(upstreamManifestPath, 'utf8')) as WorkbenchUpstreamSyncManifest;
        } catch {
          upstreamSync = undefined;
        }
      }
      const commits = await listWorkbenchCommits({ rootDir, appId, limit: 5 });
      const app: WorkbenchAppInspection = {
        appId,
        meta,
        fileList,
        fileStats,
        files,
        stagingFiles,
        ddl: [],
        samples: {},
        ...(edgeCatalog !== undefined ? { edgeCatalog } : {}),
        commits,
        ...(lastRuntimeErrors.get(appId) ? { lastRuntimeError: lastRuntimeErrors.get(appId) } : {}),
        ...(upstreamSync !== undefined ? { upstreamSync } : {}),
      };
      return {
        manifest: scopedManifest,
        app,
        ...(catalogMd !== undefined ? { dataCatalogMd: catalogMd } : {}),
        ...(uiCatalogMd !== undefined ? { uiCatalogMd } : {}),
        ...(runtimeDeclarations ? { runtimeDeclarations } : {}),
      };
    }
    case 'app.read_file': {
      const appId = assertAppId(operation.appId);
      const rel = assertSafeRelativeFile(operation.path);
      const stagingBase = join(rootDir, '.staging', appId);
      const publishedBase = join(rootDir, 'apps', appId);
      const upstreamBase = join(rootDir, '.upstream-sync', appId, 'upstream');
      const upstreamAncestorBase = join(rootDir, '.upstream-sync', appId, 'base');

      const requestedSource = operation.source ?? 'auto';
      let resolvedSource: 'staging' | 'published' | 'upstream' | 'upstream_base';
      let baseDir: string;
      if (requestedSource === 'auto') {
        if (fs.existsSync(join(stagingBase, rel))) {
          resolvedSource = 'staging';
          baseDir = stagingBase;
        } else {
          resolvedSource = 'published';
          baseDir = publishedBase;
        }
      } else if (requestedSource === 'staging') {
        resolvedSource = 'staging';
        baseDir = stagingBase;
      } else if (requestedSource === 'published') {
        resolvedSource = 'published';
        baseDir = publishedBase;
      } else if (requestedSource === 'upstream') {
        resolvedSource = 'upstream';
        baseDir = upstreamBase;
      } else {
        resolvedSource = 'upstream_base';
        baseDir = upstreamAncestorBase;
      }

      const target = resolve(baseDir, rel);
      if (!target.startsWith(resolve(baseDir) + sep)) {
        throw Object.assign(new Error(`Path escapes target directory: ${operation.path}`), {
          code: 'forbidden_file_path',
        });
      }
      if (!fs.existsSync(target)) {
        const availableSources = (
          [
            ['staging', join(stagingBase, rel)],
            ['published', join(publishedBase, rel)],
            ['upstream', join(upstreamBase, rel)],
            ['upstream_base', join(upstreamAncestorBase, rel)],
          ] as const
        )
          .filter(([, p]) => fs.existsSync(p))
          .map(([name]) => name);
        const hint = availableSources.length
          ? ` (available in: ${availableSources.join(', ')})`
          : '';
        throw Object.assign(new Error(`File not found in ${resolvedSource}: ${rel}${hint}`), {
          code: 'file_not_found',
        });
      }
      const raw = await readFile(target, 'utf8');
      const slice = sliceFileLines(raw, {
        ...(operation.startLine !== undefined ? { startLine: operation.startLine } : {}),
        ...(operation.endLine !== undefined ? { endLine: operation.endLine } : {}),
      });
      return {
        appId,
        path: rel,
        source: resolvedSource,
        ...slice,
      };
    }
    case 'reference.inspect': {
      const snap = await resolveReferenceSnapshot(rootDir, {
        source: operation.source,
        appId: operation.appId,
        cloudWorkbenchId: operation.cloudWorkbenchId,
        providerPluginId: operation.providerPluginId,
      });
      const canReadSource =
        operation.includeSource !== false &&
        (snap.permission === 'owner' || snap.permission === 'allow_fork');
      const access: 'full_source' | 'data_and_api_only' = canReadSource ? 'full_source' : 'data_and_api_only';
      const parsedMeta = parseReferenceDatasetsAndMeta(snap.files);

      let managedCollections: Array<{
        key: string;
        displayName?: string;
        readOnly?: boolean;
        fields?: Array<{ name: string; type: string }>;
      }> = [];
      let cloudFunctions: Array<{
        key: string;
        name?: string;
        description?: string;
        endpoints?: string[];
      }> = [];

      if (snap.cloudWorkbenchId && (await isCloudAvailable())) {
        const providerId = snap.providerPluginId || (await resolveActiveCloudProviderId());
        const rawCatalog = (await invokeCloud(
          'get_unified_catalog',
          { workbenchId: snap.cloudWorkbenchId },
          providerId,
        ).catch(() => null)) as Record<string, unknown> | null;
        if (rawCatalog && typeof rawCatalog === 'object') {
          const summarized = summarizeReferenceEdgeCatalog(rawCatalog, snap.cloudWorkbenchId);
          managedCollections = summarized.managedCollections;
          cloudFunctions = summarized.cloudFunctions;
        }
      }

      if (!canReadSource) {
        return {
          source: snap.source,
          ...(snap.appId ? { appId: snap.appId } : {}),
          ...(snap.cloudWorkbenchId ? { cloudWorkbenchId: snap.cloudWorkbenchId } : {}),
          ...(snap.providerPluginId ? { providerPluginId: snap.providerPluginId } : {}),
          name: snap.name,
          ...(snap.description || parsedMeta.description ? { description: snap.description || parsedMeta.description } : {}),
          ...(snap.icon || parsedMeta.icon ? { icon: snap.icon || parsedMeta.icon } : {}),
          permission: snap.permission,
          access,
          datasets: parsedMeta.datasets,
          managedCollections,
          cloudFunctions,
          ...(parsedMeta.agentsMd ? { agentsMd: parsedMeta.agentsMd } : {}),
        };
      }

      const fileList = Object.keys(snap.files).sort();
      const fileStats = Object.fromEntries(
        fileList.map((rel) => [rel, countTextFileStats(snap.files[rel] ?? '')]),
      );
      const requestedFiles = Array.isArray(operation.files)
        ? new Set(operation.files.map((item) => item.trim()).filter(Boolean))
        : null;
      const files = requestedFiles
        ? Object.fromEntries(Object.entries(snap.files).filter(([rel]) => requestedFiles.has(rel)))
        : undefined;

      return {
        source: snap.source,
        ...(snap.appId ? { appId: snap.appId } : {}),
        ...(snap.cloudWorkbenchId ? { cloudWorkbenchId: snap.cloudWorkbenchId } : {}),
        ...(snap.providerPluginId ? { providerPluginId: snap.providerPluginId } : {}),
        name: snap.name,
        ...(snap.description || parsedMeta.description ? { description: snap.description || parsedMeta.description } : {}),
        ...(snap.icon || parsedMeta.icon ? { icon: snap.icon || parsedMeta.icon } : {}),
        permission: snap.permission,
        access,
        datasets: parsedMeta.datasets,
        managedCollections,
        cloudFunctions,
        ...(parsedMeta.agentsMd ? { agentsMd: parsedMeta.agentsMd } : {}),
        fileList,
        fileStats,
        ...(files ? { files } : {}),
      };
    }
    case 'reference.read_file': {
      const rel = assertSafeRelativeFile(operation.path);
      const snap = await resolveReferenceSnapshot(rootDir, {
        source: operation.source,
        appId: operation.appId,
        cloudWorkbenchId: operation.cloudWorkbenchId,
        providerPluginId: operation.providerPluginId,
      });
      if (snap.permission !== 'owner' && snap.permission !== 'allow_fork') {
        throw Object.assign(
          new Error(`Referenced workbench "${snap.name}" only grants view_only access; source code cannot be read.`),
          { code: 'reference_source_forbidden' },
        );
      }
      const raw = snap.files[rel];
      if (typeof raw !== 'string') {
        throw Object.assign(new Error(`File not found in referenced workbench ${snap.name}: ${rel}`), {
          code: 'file_not_found',
        });
      }
      const slice = sliceFileLines(raw, {
        ...(operation.startLine !== undefined ? { startLine: operation.startLine } : {}),
        ...(operation.endLine !== undefined ? { endLine: operation.endLine } : {}),
      });
      return {
        appId: snap.appId ?? snap.cloudWorkbenchId ?? 'reference',
        path: rel,
        source: 'reference',
        ...slice,
      };
    }
    case 'staging.write': {
      const appId = assertAppId(operation.appId);
      const fileEntries = operation.files && typeof operation.files === 'object' ? Object.entries(operation.files) : [];
      const editEntries = Array.isArray(operation.edits) ? operation.edits : [];
      const deleteEntries = Array.isArray(operation.deleteFiles) ? operation.deleteFiles : [];
      if (fileEntries.length === 0 && editEntries.length === 0 && deleteEntries.length === 0) {
        throw Object.assign(new Error('workbench_write_staging requires at least one of files, edits, or deleteFiles.'), {
          code: 'invalid_argument',
        });
      }
      const stagingDir = await ensureStaging(appId);
      const written: string[] = [];
      for (const [rawPath, content] of fileEntries) {
        const rel = assertSafeRelativeFile(rawPath);
        const dest = resolve(stagingDir, rel);
        if (!dest.startsWith(resolve(stagingDir) + sep)) {
          throw Object.assign(new Error(`Path escapes staging directory: ${rawPath}`), { code: 'forbidden_file_path' });
        }
        let nextContent = content;
        if (rel === 'meta.json') {
          const existingMeta = await readFile(dest, 'utf8').catch(() => null);
          nextContent = preserveMetaTheme(mergeMetaDependencies(content, existingMeta), existingMeta);
        }
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, nextContent, 'utf8');
        written.push(rel);
      }
      for (const editSpec of editEntries) {
        const rel = assertSafeRelativeFile(editSpec.path);
        const dest = resolve(stagingDir, rel);
        if (!dest.startsWith(resolve(stagingDir) + sep)) {
          throw Object.assign(new Error(`Path escapes staging directory: ${editSpec.path}`), {
            code: 'forbidden_file_path',
          });
        }
        if (!editSpec.oldText) {
          throw Object.assign(new Error(`Edit for ${rel} requires non-empty oldText.`), { code: 'invalid_argument' });
        }
        const current = await readFile(dest, 'utf8').catch(() => null);
        if (current === null) {
          throw Object.assign(new Error(`Target staging file does not exist for edit: ${rel}`), {
            code: 'file_not_found',
          });
        }
        if (!current.includes(editSpec.oldText)) {
          throw Object.assign(new Error(`oldText not found in staging file ${rel}`), {
            code: 'edit_target_not_found',
          });
        }
        const nextContent = current.split(editSpec.oldText).join(editSpec.newText);
        await writeFile(dest, nextContent, 'utf8');
        if (!written.includes(rel)) written.push(rel);
      }
      const deleted: string[] = [];
      if (deleteEntries.length > 0) {
        for (const rawPath of deleteEntries) {
          const rel = assertSafeRelativeFile(rawPath);
          if (rel === 'meta.json' || rel === 'App.tsx') {
            throw Object.assign(new Error(`Cannot delete protected workbench file: ${rel}`), {
              code: 'forbidden_file_path',
            });
          }
          const dest = resolve(stagingDir, rel);
          if (!dest.startsWith(resolve(stagingDir) + sep)) {
            throw Object.assign(new Error(`Path escapes staging directory: ${rawPath}`), { code: 'forbidden_file_path' });
          }
          await rm(dest, { force: true });
          deleted.push(rel);
        }
      }
      // Fast non-destructive staging preview compile (esbuild + Tailwind, <80ms, zero Git/SQLite writes)
      const { bundle: preview, issues: previewIssues } = await compileAndCacheStagingPreview(appId);
      if (preview) {
        emit({ type: 'bundle.staging_preview', bundle: preview });
      }
      return {
        appId,
        written,
        ...(deleted.length ? { deleted } : {}),
        previewReady: Boolean(preview),
        ...(preview ? { previewBundleHash: preview.bundleHash } : {}),
        ...(previewIssues.length ? { previewIssues } : {}),
      };
    }
    case 'packages.install': {
      const appId = assertAppId(operation.appId);
      const packages = Array.isArray(operation.packages)
        ? operation.packages.map((item) => String(item).trim()).filter(Boolean)
        : [];
      if (packages.length === 0) {
        throw Object.assign(new Error('packages must contain at least one package name.'), {
          code: 'invalid_argument',
        });
      }
      const stagingDir = await ensureStaging(appId);
      const metaPath = join(stagingDir, 'meta.json');
      const rawMeta = await readFile(metaPath, 'utf8');
      const metaJson = JSON.parse(rawMeta) as Record<string, unknown>;
      const existingDeps =
        metaJson.dependencies && typeof metaJson.dependencies === 'object' && !Array.isArray(metaJson.dependencies)
          ? (metaJson.dependencies as Record<string, string>)
          : {};
      const result = await installWorkbenchPackages({
        workbenchRoot: rootDir,
        appId,
        packages,
        existingDependencies: existingDeps,
        fetchImpl: createHostNpmFetch(),
      });
      if (Object.keys(result.dependencies).length > 0) {
        metaJson.dependencies = result.dependencies;
      } else {
        delete metaJson.dependencies;
      }
      await writeFile(metaPath, `${JSON.stringify(metaJson, null, 2)}\n`, 'utf8');
      const { bundle: preview } = await compileAndCacheStagingPreview(appId).catch(() => ({ bundle: null }));
      if (preview) {
        emit({ type: 'bundle.staging_preview', bundle: preview });
      }
      return {
        appId,
        installed: result.installed,
        dependencies: result.dependencies,
        skippedHostPackages: result.skippedHostPackages,
        ...(result.registryUsed ? { registryUsed: result.registryUsed } : {}),
        ...(preview ? { previewReady: true, previewBundleHash: preview.bundleHash } : {}),
      };
    }
    case 'packages.remove': {
      const appId = assertAppId(operation.appId);
      const packages = Array.isArray(operation.packages)
        ? operation.packages.map((item) => parsePackageSpec(String(item)).name)
        : [];
      const stagingDir = await ensureStaging(appId);
      const metaPath = join(stagingDir, 'meta.json');
      const rawMeta = await readFile(metaPath, 'utf8');
      const metaJson = JSON.parse(rawMeta) as Record<string, unknown>;
      const existingDeps =
        metaJson.dependencies && typeof metaJson.dependencies === 'object' && !Array.isArray(metaJson.dependencies)
          ? { ...(metaJson.dependencies as Record<string, string>) }
          : {};
      const removed: string[] = [];
      for (const name of packages) {
        if (name in existingDeps) {
          delete existingDeps[name];
          removed.push(name);
        }
      }
      const nextDeps = Object.fromEntries(
        Object.keys(existingDeps)
          .sort()
          .map((key) => [key, existingDeps[key]!]),
      );
      if (Object.keys(nextDeps).length > 0) {
        metaJson.dependencies = nextDeps;
        await ensureAppDependencies({
          workbenchRoot: rootDir,
          appId,
          dependencies: nextDeps,
          fetchImpl: createHostNpmFetch(),
        });
      } else {
        delete metaJson.dependencies;
        await cleanupAppPackages(rootDir, appId).catch(() => undefined);
      }
      await writeFile(metaPath, `${JSON.stringify(metaJson, null, 2)}\n`, 'utf8');
      return { appId, removed, dependencies: nextDeps };
    }
    case 'app.verify': {
      const appId = assertAppId(operation.appId);
      const stagingDir = join(rootDir, '.staging', appId);
      const publishedDir = join(rootDir, 'apps', appId);
      const targetDir =
        operation.target === 'published' || !fs.existsSync(stagingDir) ? publishedDir : stagingDir;
      const isStaging = targetDir === stagingDir;
      const verifyGuard = isStaging
        ? await resolveVerifyCollectionGuard(rootDir, appId, publishedDir, operation.allowedForeignCollections)
        : null;
      const verified = await runVerifyWorkbenchApp({
        workbenchRoot: rootDir,
        appId,
        sourceDir: targetDir,
        catalog: currentCatalog,
        runTypecheck: operation.runTypecheck ?? true,
        tscBinaryPath: startConfig.tscBinaryPath,
        allowLocalSqlite: targetDir === publishedDir,
        rejectBlockingDialogs: isStaging,
        rejectManagedCollectionsInMetaDatasets: isStaging,
        enforceAuthoringGuardrails: isStaging,
        ...(verifyGuard?.ownWorkbenchPrefix ? { ownWorkbenchPrefix: verifyGuard.ownWorkbenchPrefix } : {}),
        ...(verifyGuard?.allowedForeignCollections.length
          ? { allowedForeignCollections: verifyGuard.allowedForeignCollections }
          : {}),
      });
      return verified.result;
    }
    case 'app.publish': {
      const appId = assertAppId(operation.appId);
      const stagingDir = join(rootDir, '.staging', appId);
      const publishedDir = join(rootDir, 'apps', appId);
      const sourceDir = fs.existsSync(stagingDir) ? stagingDir : publishedDir;
      const isStaging = sourceDir === stagingDir;
      const verifyGuard = isStaging
        ? await resolveVerifyCollectionGuard(rootDir, appId, publishedDir, operation.allowedForeignCollections)
        : null;
      const verified = await runVerifyWorkbenchApp({
        workbenchRoot: rootDir,
        appId,
        sourceDir,
        catalog: currentCatalog,
        runTypecheck: true,
        tscBinaryPath: startConfig.tscBinaryPath,
        allowLocalSqlite: sourceDir === publishedDir,
        rejectBlockingDialogs: isStaging,
        rejectManagedCollectionsInMetaDatasets: isStaging,
        enforceAuthoringGuardrails: isStaging,
        ...(verifyGuard?.ownWorkbenchPrefix ? { ownWorkbenchPrefix: verifyGuard.ownWorkbenchPrefix } : {}),
        ...(verifyGuard?.allowedForeignCollections.length
          ? { allowedForeignCollections: verifyGuard.allowedForeignCollections }
          : {}),
      });
      if (!verified.result.ok || !verified.artifacts) {
        return { verify: verified.result, published: false } satisfies WorkbenchVerifyPublishResponse;
      }
      return await publishArtifacts(appId, sourceDir, verified.artifacts, {
        commitMessage: operation.commitMessage,
        sessionId: operation.sessionId,
        userIntent: operation.userIntent,
        allowDestructiveSchema: operation.allowDestructiveSchema,
      });
    }
    case 'app.bundle': {
      const appId = assertAppId(operation.appId);
      if (operation.source === 'staging') {
        const existingPreview = stagingPreviewBundles.get(appId);
        if (existingPreview) return existingPreview;
        const { bundle: compiledPreview } = await compileAndCacheStagingPreview(appId);
        return compiledPreview ?? null;
      }
      const existing = publishedBundles.get(appId);
      if (existing) return existing;
      const compiled = await compileAndCachePublished(appId);
      if (!compiled) {
        throw Object.assign(new Error(`Compiled bundle unavailable for app: ${appId}`), {
          code: 'workbench_bundle_unavailable',
        });
      }
      return compiled;
    }
    case 'app.runtime_error': {
      const appId = assertAppId(operation.appId);
      const report: WorkbenchRuntimeErrorReport = {
        appId,
        message: operation.message.slice(0, 2000),
        ...(operation.stack ? { stack: operation.stack.slice(0, 4000) } : {}),
        timestamp: new Date().toISOString(),
      };
      lastRuntimeErrors.set(appId, report);
      return report;
    }
    case 'git.log':
      return {
        commits: await listWorkbenchCommits({
          rootDir,
          appId: operation.appId ? assertAppId(operation.appId) : undefined,
          limit: operation.limit,
        }),
      };
    case 'git.diff':
      return await diffWorkbenchApp({ rootDir, appId: assertAppId(operation.appId), oid: operation.oid });
    case 'git.revert': {
      const appId = assertAppId(operation.appId);
      const reverted = await revertWorkbenchAppCode({ rootDir, appId, targetOid: operation.oid });
      const bundle = await compileAndCachePublished(appId);
      if (bundle) emit({ type: 'bundle.published', bundle });
      lastRuntimeErrors.delete(appId);
      return { ...reverted, dataRestored: false, bundleHash: bundle?.bundleHash };
    }
    case 'db.query': {
      const appId = assertAppId(operation.appId);
      const isQualifiedCollection = /^(?:wb_[a-z0-9_]+|plg_[a-z0-9_]+|org)\./i.test(operation.table);
      const workbenchId = await ensureDraftWorkbench(appId, { throwIfUnavailable: !isQualifiedCollection });
      const manifest = await readWorkbenchManifest(rootDir);
      const providerPluginId =
        operation.providerPluginId?.trim() ||
        manifest.apps.find((item) => item.id === appId)?.cloud?.providerPluginId;
      const whereFilters = Object.entries(operation.where ?? {}).map(([field, value]) => ({
        field,
        op: value === null ? 'is_null' : 'eq',
        ...(value === null ? {} : { value }),
      }));
      const command = {
        type: 'items.query',
        collection: operation.table,
        query: {
          include_total: true,
          ...(whereFilters.length ? { filters: whereFilters } : {}),
          ...(operation.orderBy
            ? { sort: [{ field: operation.orderBy, dir: operation.desc ? 'desc' : 'asc' }] }
            : {}),
          ...(operation.limit ? { limit: operation.limit, page_size: operation.limit } : {}),
        },
      };
      return await edgeCommandGuard.run({ workbenchId, command }, () =>
        invokeCloud(
          'edge_command',
          {
            ...(workbenchId ? { workbenchId } : {}),
            command,
          },
          providerPluginId,
        ),
      );
    }
    case 'db.insert': {
      const appId = assertAppId(operation.appId);
      const workbenchId = await ensureDraftWorkbench(appId, { throwIfUnavailable: true });
      const manifest = await readWorkbenchManifest(rootDir);
      const providerPluginId = manifest.apps.find((item) => item.id === appId)?.cloud?.providerPluginId;
      const res = (await invokeCloud(
        'edge_command',
        {
          ...(workbenchId ? { workbenchId } : {}),
          command: {
            type: 'items.create',
            collection: operation.table,
            item: operation.row,
          },
        },
        providerPluginId,
      )) as { rows?: Array<Record<string, unknown>> };
      return { row: res?.rows?.[0] ?? operation.row };
    }
    case 'db.update': {
      const appId = assertAppId(operation.appId);
      const workbenchId = await ensureDraftWorkbench(appId, { throwIfUnavailable: true });
      const manifest = await readWorkbenchManifest(rootDir);
      const providerPluginId = manifest.apps.find((item) => item.id === appId)?.cloud?.providerPluginId;
      const item = await invokeCloud(
        'edge_command',
        {
          ...(workbenchId ? { workbenchId } : {}),
          command: {
            type: 'items.update',
            collection: operation.table,
            id: String(operation.id),
            patch: operation.patch,
          },
        },
        providerPluginId,
      );
      return { row: item };
    }
    case 'db.delete': {
      const appId = assertAppId(operation.appId);
      const workbenchId = await ensureDraftWorkbench(appId, { throwIfUnavailable: true });
      const manifest = await readWorkbenchManifest(rootDir);
      const providerPluginId = manifest.apps.find((item) => item.id === appId)?.cloud?.providerPluginId;
      await invokeCloud(
        'edge_command',
        {
          ...(workbenchId ? { workbenchId } : {}),
          command: {
            type: 'items.delete',
            collection: operation.table,
            id: String(operation.id),
          },
        },
        providerPluginId,
      );
      return { deleted: true };
    }
    case 'kv.get':
      return { found: false, value: undefined };
    case 'kv.set':
      return { ok: true };
    case 'dataset.query': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      const datasetProviders = await readAppDatasetProviders(rootDir, appId);
      const explicitProviderId = operation.providerPluginId || datasetProviders[operation.datasetId];
      const preferredProviderId = entry?.cloud?.providerPluginId;
      const cacheKey = `${explicitProviderId || preferredProviderId || ''}:${operation.datasetId}`;
      const dataset = currentCatalog?.datasets.find((d) => d.dataset_id === operation.datasetId);
      const policy = dataset?.cache_policy ?? { kind: 'no_store' as const };
      const bypassCache = Boolean(operation.query?.bypass_cache);
      const { bypass_cache: _bypassCache, ...cacheableQuery } = operation.query ?? {};
      const queryKey = JSON.stringify(cacheableQuery);
      const cached = bypassCache ? undefined : cacheEnforcer.get(cacheKey, queryKey, policy);
      if (cached) return cached;
      const live = (await invokeHost('seed.workbench.dataset.query', {
        app_id: appId,
        dataset_id: operation.datasetId,
        ...(explicitProviderId ? { provider_plugin_id: explicitProviderId } : {}),
        ...(preferredProviderId ? { preferred_provider_plugin_id: preferredProviderId } : {}),
        query: operation.query ?? {},
      })) as DatasetQueryResult;
      cacheEnforcer.set(cacheKey, queryKey, policy, live);
      return live;
    }
    case 'dataset.asset.read': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      const datasetProviders = await readAppDatasetProviders(rootDir, appId);
      const explicitProviderId = operation.providerPluginId || datasetProviders[operation.datasetId];
      const preferredProviderId = entry?.cloud?.providerPluginId;
      return await invokeHost('seed.workbench.dataset.asset.read', {
        app_id: appId,
        dataset_id: operation.datasetId,
        ...(explicitProviderId ? { provider_plugin_id: explicitProviderId } : {}),
        ...(preferredProviderId ? { preferred_provider_plugin_id: preferredProviderId } : {}),
        record_id: operation.recordId,
        field: operation.field,
      });
    }
    case 'cloud.available':
      return await invokeHost('seed.workbench.cloud.available', {});
    case 'cloud.select_provider':
      return await invokeHost('seed.workbench.cloud.select_provider', {
        providerPluginId: operation.providerPluginId,
      });
    case 'cloud.bind_provider': {
      const appId = assertAppId(operation.appId);
      const providerPluginId = operation.providerPluginId.trim();
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        return { ok: false, cloud: null };
      }
      if (entry.cloud.providerPluginId !== providerPluginId) {
        const providerOrgId = parseOrgPluginInstanceId(providerPluginId)?.organizationId;
        manifest.apps = manifest.apps.map((item) =>
          item.id === appId && item.cloud
            ? {
                ...item,
                ...(!item.organizationId && providerOrgId ? { organizationId: providerOrgId } : {}),
                cloud: { ...item.cloud, providerPluginId },
              }
            : item,
        );
        await persistWorkbenchManifest(rootDir, manifest);
      }
      return { ok: true, cloud: manifest.apps.find((item) => item.id === appId)?.cloud ?? null };
    }
    case 'cloud.list':
      return await invokeCloud('list_workbenches', {}, operation.providerPluginId);
    case 'cloud.publish': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry) throw Object.assign(new Error(`Workbench app not found: ${appId}`), { code: 'app_not_found' });
      if (entry.cloud && entry.cloud.role !== 'owner') {
        throw Object.assign(
          new Error('当前打开的是他人分享的预览工作台，请先 Fork 为自己的二开版本后再发布更新。'),
          { code: 'workbench_read_only' },
        );
      }

      const appDir = join(rootDir, 'apps', appId);
      const files = await readTextFiles(appDir);
      const beforeTreeHash = computeWorkbenchTreeHash(files);
      if (files['meta.json']) {
        try {
          const parsedMeta = JSON.parse(files['meta.json']) as Record<string, unknown>;
          let metaPatched = false;
          if (entry.name && parsedMeta.name !== entry.name) {
            parsedMeta.name = entry.name;
            metaPatched = true;
          }
          if (typeof entry.description === 'string' && parsedMeta.description !== entry.description) {
            parsedMeta.description = entry.description;
            metaPatched = true;
          }
          if (entry.icon && parsedMeta.icon !== entry.icon) {
            parsedMeta.icon = entry.icon;
            metaPatched = true;
          }
          if (operation.copilot && Object.keys(operation.copilot).length > 0) {
            const nextCopilotJson = JSON.stringify(operation.copilot);
            const prevCopilotJson = JSON.stringify(parsedMeta.copilot ?? null);
            if (nextCopilotJson !== prevCopilotJson) {
              parsedMeta.copilot = operation.copilot;
              metaPatched = true;
            }
          }
          if (metaPatched) {
            files['meta.json'] = `${JSON.stringify(parsedMeta, null, 2)}\n`;
          }
        } catch {
          // Keep original meta.json if invalid JSON
        }
        const themeSynced = syncThemeInMetaJson(files['meta.json'], entry.theme);
        if (themeSynced.changed) {
          files['meta.json'] = themeSynced.content;
        }
      }
      const localTreeHash = computeWorkbenchTreeHash(files);
      if (localTreeHash !== beforeTreeHash && files['meta.json']) {
        await writeFile(join(appDir, 'meta.json'), files['meta.json'], 'utf8');
        await rekeyPersistedBundleCache(rootDir, appId, beforeTreeHash, localTreeHash);
      }
      const webBundle = await compileCloudWebBundle(appId);
      let referencedDatasets: string[] = [];
      if (files['meta.json']) {
        try {
          const parsed = JSON.parse(files['meta.json']) as { datasets?: unknown };
          if (Array.isArray(parsed.datasets)) {
            referencedDatasets = parsed.datasets.filter(
              (item): item is string =>
                typeof item === 'string' && !MANAGED_COLLECTION_KEY_RE.test(item.trim()),
            );
          }
        } catch {
          // Ignore malformed meta
        }
      }

      const switchingDraftProvider = Boolean(
        entry.cloud &&
          entry.cloud.status === 'draft' &&
          entry.cloud.headSeq === 0 &&
          operation.providerPluginId &&
          entry.cloud.providerPluginId &&
          operation.providerPluginId !== entry.cloud.providerPluginId,
      );
      if (!entry.cloud || operation.recreate || switchingDraftProvider) {
        const targetProviderId =
          operation.providerPluginId ||
          (operation.recreate || switchingDraftProvider
            ? await resolveActiveCloudProviderId()
            : await resolvePreferredCloudProviderForApp(rootDir, appId));
        const created = (await invokeCloud(
          'create_workbench',
          {
            title: entry.name,
            slug: appId,
            description: entry.description,
            icon: entry.icon,
            files,
            ...(webBundle ? { web_bundle: webBundle } : {}),
            commit_message: operation.commitMessage || `发布工作台「${entry.name}」`,
            referenced_datasets: referencedDatasets,
          },
          targetProviderId,
        )) as {
          web_url?: string;
          workbench: {
            id: string;
            data_space_id: string;
            head_seq: number;
            is_fork: boolean;
            upstream_workbench_id?: string | null;
            upstream_title?: string | null;
            upstream_alive?: boolean;
            owner_display_name?: string | null;
            owner_username?: string | null;
            upstream_owner_display_name?: string | null;
            upstream_owner_username?: string | null;
            forked_from_commit_seq?: number | null;
            last_synced_upstream_seq?: number | null;
          };
        };
        const cloudBinding: WorkbenchCloudBinding = {
          workbenchId: created.workbench.id,
          dataSpaceId: created.workbench.data_space_id ?? null,
          status: 'active',
          role: 'owner',
          permission: 'owner',
          dataAccess: 'read_write',
          headSeq: created.workbench.head_seq,
          isFork: Boolean(created.workbench.is_fork),
          upstreamWorkbenchId: created.workbench.upstream_workbench_id ?? null,
          upstreamTitle: created.workbench.upstream_title ?? null,
          upstreamAlive: created.workbench.upstream_alive,
          ...extractCloudProvenance(created.workbench),
          publishedTreeHash: localTreeHash,
          ...(created.web_url ? { webUrl: created.web_url } : {}),
          ...(targetProviderId ? { providerPluginId: targetProviderId } : {}),
        };
        const createdProviderOrgId = targetProviderId
          ? parseOrgPluginInstanceId(targetProviderId)?.organizationId
          : undefined;
        manifest.apps = manifest.apps.map((item) =>
          item.id === appId
            ? {
                ...item,
                ...(createdProviderOrgId && (!item.organizationId || switchingDraftProvider)
                  ? { organizationId: createdProviderOrgId }
                  : {}),
                cloud: cloudBinding,
                updatedAt: new Date().toISOString(),
              }
            : item,
        );
        await persistWorkbenchManifest(rootDir, manifest);
        return { mode: 'created', cloud: cloudBinding, workbench: created.workbench };
      }

      const targetProviderId =
        (await resolveCloudProviderForEntry(entry)) ||
        operation.providerPluginId ||
        (await resolveActiveCloudProviderId());
      const effectiveAdoptedUpstreamCommitId =
        operation.adoptedUpstreamCommitId ?? entry.cloud.pendingAdoptedUpstreamCommitId ?? undefined;
      const pushed = (await invokeCloud(
        'create_commit',
        {
          workbenchId: entry.cloud.workbenchId,
          message: operation.commitMessage || `同步本地版本到云端`,
          files,
          ...(webBundle ? { web_bundle: webBundle } : {}),
          ...(effectiveAdoptedUpstreamCommitId
            ? { adopted_upstream_commit_id: effectiveAdoptedUpstreamCommitId }
            : {}),
          referenced_datasets: referencedDatasets,
        },
        targetProviderId,
      )) as { commit: { id: string; seq: number; message: string }; notified_forks: number; web_url?: string };

      const updatedBinding: WorkbenchCloudBinding = {
        ...entry.cloud,
        status: 'active',
        headSeq: pushed.commit.seq,
        publishedTreeHash: localTreeHash,
        ...(pushed.web_url ? { webUrl: pushed.web_url } : {}),
        ...(targetProviderId ? { providerPluginId: targetProviderId } : {}),
      };
      delete updatedBinding.pendingAdoptedUpstreamCommitId;
      const updatedProviderOrgId = targetProviderId
        ? parseOrgPluginInstanceId(targetProviderId)?.organizationId
        : undefined;
      manifest.apps = manifest.apps.map((item) =>
        item.id === appId
          ? {
              ...item,
              ...(!item.organizationId && updatedProviderOrgId ? { organizationId: updatedProviderOrgId } : {}),
              cloud: updatedBinding,
              updatedAt: new Date().toISOString(),
            }
          : item,
      );
      await persistWorkbenchManifest(rootDir, manifest);
      return { mode: 'committed', cloud: updatedBinding, ...pushed };
    }
    case 'cloud.local_status': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      const providerPluginId = await resolveCloudProviderForEntry(entry);
      const statusRes = await resolveWorkbenchCloudLocalStatus({
        rootDir,
        appId,
        fetchRemoteWorkbench: async (workbenchId) =>
          (await invokeCloud('get_workbench', { workbenchId }, providerPluginId)) as RemoteWorkbenchHeadInfo,
      });
      const currentFiles = await readTextFiles(join(rootDir, 'apps', appId)).catch(() => ({}));
      const currentTreeHash = Object.keys(currentFiles).length > 0 ? computeWorkbenchTreeHash(currentFiles) : undefined;
      return {
        ...statusRes,
        ...(currentTreeHash ? { currentTreeHash } : {}),
      };
    }
    case 'cloud.unbind': {
      const appId = assertAppId(operation.appId);
      return await unbindWorkbenchCloudBinding(rootDir, appId);
    }
    case 'cloud.shares': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) return { shares: [] };
      return await invokeCloud(
        'list_shares',
        { workbenchId: entry.cloud.workbenchId },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.share': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('请先将工作台发布到企业云端，再配置分享权限。'), {
          code: 'not_published_to_cloud',
        });
      }
      return await invokeCloud(
        'upsert_share',
        {
          workbenchId: entry.cloud.workbenchId,
          target_type: operation.targetType,
          target_value: operation.targetValue,
          permission: operation.permission,
          data_access: operation.dataAccess,
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.revoke_share': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('该工作台尚未绑定云端记录。'), { code: 'not_published_to_cloud' });
      }
      return await invokeCloud(
        'delete_share',
        { workbenchId: entry.cloud.workbenchId, shareId: operation.shareId },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.directory':
      return await invokeCloud('get_org_directory', {}, operation.providerPluginId);
    case 'cloud.sync_shares': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('请先将工作台发布到企业云端，再配置分享权限。'), {
          code: 'not_published_to_cloud',
        });
      }
      return await invokeCloud(
        'sync_shares',
        {
          workbenchId: entry.cloud.workbenchId,
          targets: operation.targets.map((t) => ({
            target_type: t.targetType,
            target_value: t.targetValue,
          })),
          permission: operation.permission,
          data_access: operation.dataAccess,
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.list_web_snapshots': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        return { enabled: true, snapshots: [] };
      }
      return await invokeCloud(
        'list_web_snapshots',
        { workbenchId: entry.cloud.workbenchId },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.set_web_snapshots_enabled': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('请先将工作台发布到企业云端，再配置网页分享。'), {
          code: 'not_published_to_cloud',
        });
      }
      return await invokeCloud(
        'set_web_snapshots_enabled',
        { workbenchId: entry.cloud.workbenchId, enabled: Boolean(operation.enabled) },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.create_web_snapshot': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('请先将工作台发布到企业云端，再生成网页快照。'), {
          code: 'not_published_to_cloud',
        });
      }
      return await invokeCloud(
        'create_web_snapshot',
        {
          workbenchId: entry.cloud.workbenchId,
          payload: operation.payload,
          ...(operation.title ? { title: operation.title } : {}),
          ...(operation.theme ? { theme: operation.theme } : {}),
          access_mode: operation.accessMode,
          ...(operation.passcode ? { passcode: operation.passcode } : {}),
          ...(operation.expiresInDays !== undefined ? { expires_in_days: operation.expiresInDays } : {}),
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.revoke_web_snapshot': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('请先将工作台发布到企业云端，再撤销网页快照。'), {
          code: 'not_published_to_cloud',
        });
      }
      return await invokeCloud(
        'revoke_web_snapshot',
        {
          workbenchId: entry.cloud.workbenchId,
          snapshotId: operation.snapshotId,
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.workmate_mode': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('请先将工作台发布到企业云端，再开启工作搭子调用。'), {
          code: 'not_published_to_cloud',
        });
      }
      return await invokeCloud(
        'update_workmate_publish',
        {
          workbenchId: entry.cloud.workbenchId,
          workmate_mode: operation.workmateMode,
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.copilot_model': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        return { skipped: true };
      }
      return await invokeCloud(
        'update_copilot_model',
        {
          workbenchId: entry.cloud.workbenchId,
          copilot_model_id: operation.copilotModelId,
          ...(operation.copilotThinking !== undefined
            ? { copilot_thinking: operation.copilotThinking }
            : {}),
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.publish_channels': {
      return await invokeCloud('list_publish_channels', {}, operation.providerPluginId);
    }
    case 'cloud.channel_publications': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        return { publications: [] };
      }
      return await invokeCloud(
        'list_channel_publications',
        {
          workbenchId: entry.cloud.workbenchId,
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.update_channel_publication': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('请先将工作台发布到企业云端，再配置渠道发布。'), {
          code: 'not_published_to_cloud',
        });
      }
      return await invokeCloud(
        'update_channel_publication',
        {
          workbenchId: entry.cloud.workbenchId,
          channel: operation.channel,
          visibility: operation.visibility,
          ...(operation.dataAccess ? { data_access: operation.dataAccess } : {}),
          ...(Array.isArray(operation.departmentIds) ? { department_ids: operation.departmentIds } : {}),
          ...(Array.isArray(operation.userIds) ? { user_ids: operation.userIds } : {}),
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.open_shared':
    case 'cloud.fork': {
      const targetProviderId = operation.providerPluginId || (await resolveActiveCloudProviderId());
      const detail = (
        operation.type === 'cloud.fork'
          ? await invokeCloud(
              'fork_workbench',
              {
                workbenchId: operation.workbenchId,
                ...(operation.title ? { title: operation.title } : {}),
                ...(operation.dataMode ? { data_mode: operation.dataMode } : {}),
              },
              targetProviderId,
            )
          : await invokeCloud(
              'get_workbench',
              { workbenchId: operation.workbenchId },
              targetProviderId,
            )
      ) as {
        web_url?: string;
        workbench: {
          id: string;
          slug: string;
          title: string;
          description: string;
          icon: string | null;
          data_space_id: string;
          head_seq: number;
          is_fork: boolean;
          upstream_workbench_id?: string | null;
          upstream_title?: string | null;
          upstream_alive?: boolean;
          owner_display_name?: string | null;
          owner_username?: string | null;
          upstream_owner_display_name?: string | null;
          upstream_owner_username?: string | null;
          forked_from_commit_seq?: number | null;
          last_synced_upstream_seq?: number | null;
          access?: {
            role: 'owner' | 'shared';
            permission: 'owner' | 'view_only' | 'allow_fork';
            data_access: 'read' | 'read_write';
          };
        };
        head_commit: {
          files: Record<string, string>;
          seq: number;
          web_bundle?: { bundle_js?: string; app_css?: string; bundle_hash?: string } | null;
        } | null;
      };

      const prebuiltBundle = toPrebuiltBundle(detail.head_commit?.web_bundle);

      const remoteFiles = detail.head_commit?.files ?? {};
      if (!Object.keys(remoteFiles).length) {
        throw Object.assign(new Error('目标云端工作台暂无可运行的代码快照。'), { code: 'empty_cloud_snapshot' });
      }

      const manifest = await readWorkbenchManifest(rootDir);
      const existingByCloud = manifest.apps.find(
        (item) =>
          item.cloud?.workbenchId === detail.workbench.id &&
          (!item.cloud.providerPluginId || !targetProviderId || item.cloud.providerPluginId === targetProviderId) &&
          (!activeScopeOrgId || !item.organizationId || item.organizationId === activeScopeOrgId),
      );
      if (!existingByCloud) {
        const targetOrgId =
          activeScopeOrgId ||
          (targetProviderId ? parseOrgPluginInstanceId(targetProviderId)?.organizationId : undefined) ||
          null;
        assertWorkbenchOrgAppQuota(manifest.apps, targetOrgId);
      }
      const rawSlug = detail.workbench.slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
      const candidateBase = rawSlug && /^[a-z]/.test(rawSlug) ? rawSlug.slice(0, 34) : `cloud-${detail.workbench.id.slice(0, 8)}`;
      let localAppId = existingByCloud?.id ?? candidateBase;
      if (!existingByCloud && (!WORKBENCH_APP_ID_REGEX.test(localAppId) || manifest.apps.some((a) => a.id === localAppId))) {
        localAppId = `wb-${detail.workbench.id.slice(0, 8)}-${Date.now().toString(36).slice(-4)}`;
      }
      assertAppId(localAppId);

      const stagingDir = join(rootDir, '.staging', localAppId);
      await rm(stagingDir, { recursive: true, force: true });
      await mkdir(stagingDir, { recursive: true });
      for (const [rel, content] of Object.entries(remoteFiles)) {
        const safeRel = assertSafeRelativeFile(rel);
        let finalContent = content;
        if (safeRel === 'meta.json') {
          try {
            const parsed = JSON.parse(content) as Record<string, unknown>;
            parsed.id = localAppId;
            parsed.name = detail.workbench.title;
            if (detail.workbench.description) parsed.description = detail.workbench.description;
            finalContent = JSON.stringify(parsed, null, 2);
          } catch {
            // Keep original content if not valid JSON
          }
        }
        const dest = join(stagingDir, safeRel);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, finalContent, 'utf8');
      }

      const verified = await runVerifyWorkbenchApp({
        workbenchRoot: rootDir,
        appId: localAppId,
        sourceDir: stagingDir,
        catalog: currentCatalog,
        runTypecheck: false,
        tscBinaryPath: startConfig.tscBinaryPath,
        ...(prebuiltBundle ? { prebuiltBundle } : {}),
      });
      if (!verified.result.ok || !verified.artifacts) {
        await rm(stagingDir, { recursive: true, force: true });
        throw Object.assign(
          new Error(`云端工作台校验未通过：${verified.result.issues.map((i) => i.message).join('; ')}`),
          { code: 'cloud_workbench_verify_failed' },
        );
      }

      const syncedFiles = await readTextFiles(stagingDir);
      const binding: WorkbenchCloudBinding = {
        workbenchId: detail.workbench.id,
        dataSpaceId: detail.workbench.data_space_id,
        role: operation.type === 'cloud.fork' ? 'owner' : (detail.workbench.access?.role ?? 'shared'),
        permission:
          operation.type === 'cloud.fork'
            ? 'owner'
            : (detail.workbench.access?.permission ?? 'view_only'),
        dataAccess:
          operation.type === 'cloud.fork'
            ? 'read_write'
            : (detail.workbench.access?.data_access ?? 'read_write'),
        headSeq: detail.workbench.head_seq,
        isFork: Boolean(detail.workbench.is_fork),
        upstreamWorkbenchId: detail.workbench.upstream_workbench_id ?? null,
        upstreamTitle: detail.workbench.upstream_title ?? null,
        upstreamAlive: detail.workbench.upstream_alive,
        ...extractCloudProvenance(detail.workbench),
        publishedTreeHash: computeWorkbenchTreeHash(syncedFiles),
        ...(detail.web_url ? { webUrl: detail.web_url } : {}),
        ...(targetProviderId ? { providerPluginId: targetProviderId } : {}),
      };

      // Write cloud binding atomically with the manifest entry before emitting bundle.published
      // so initial frontend edge.command calls never see an unbound app and create an orphan draft.
      await publishArtifacts(localAppId, stagingDir, verified.artifacts, {
        commitMessage:
          operation.type === 'cloud.fork'
            ? `fork(${localAppId}): 从「${detail.workbench.upstream_title || detail.workbench.title}」派生`
            : `sync(${localAppId}): 拉取云端分享预览 #${detail.workbench.head_seq}`,
        ...(activeScopeOrgId ? { organizationIdOverride: activeScopeOrgId } : {}),
        cloudBinding: binding,
        themeMode: operation.type === 'cloud.fork' ? 'prefer-meta' : 'replace-from-meta',
      });

      return { appId: localAppId, cloud: binding, workbench: detail.workbench };
    }
    case 'cloud.refresh_access': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud || (!operation.includeOwner && entry.cloud.role === 'owner')) {
        return { updated: false, codeUpdated: false, headSeq: entry?.cloud?.headSeq ?? 0, cloud: entry?.cloud ?? null };
      }
      if (!(await isCloudAvailable())) {
        return { updated: false, codeUpdated: false, headSeq: entry.cloud.headSeq, cloud: entry.cloud };
      }

      const existingInFlight = sharedRefreshInFlight.get(appId);
      if (existingInFlight) {
        return await existingInFlight;
      }

      const runRefresh = async () => {
        const detail = (await invokeCloud(
          'get_workbench',
          { workbenchId: entry.cloud!.workbenchId },
          await resolveCloudProviderForEntry(entry),
        )) as {
          web_url?: string;
          workbench?: {
            title?: string;
            description?: string;
            icon?: string | null;
            head_seq?: number;
            is_fork?: boolean;
            upstream_workbench_id?: string | null;
            upstream_title?: string | null;
            upstream_alive?: boolean;
            owner_display_name?: string | null;
            owner_username?: string | null;
            upstream_owner_display_name?: string | null;
            upstream_owner_username?: string | null;
            forked_from_commit_seq?: number | null;
            last_synced_upstream_seq?: number | null;
            access?: {
              role?: 'owner' | 'shared';
              permission?: 'owner' | 'view_only' | 'allow_fork';
              data_access?: 'read' | 'read_write';
            };
          };
          head_commit?: {
            files?: Record<string, string>;
            seq?: number;
            web_bundle?: { bundle_js?: string; app_css?: string; bundle_hash?: string } | null;
          } | null;
        };
        const wb = detail?.workbench;
        const access = wb?.access;
        const nextRole = access?.role ?? entry.cloud!.role;
        const nextPermission = access?.permission ?? entry.cloud!.permission;
        const nextDataAccess = access?.data_access ?? entry.cloud!.dataAccess;
        const nextWebUrl = detail?.web_url ?? entry.cloud!.webUrl;
        const remoteSeq =
          typeof detail?.head_commit?.seq === 'number' && Number.isFinite(detail.head_commit.seq)
            ? detail.head_commit.seq
            : typeof wb?.head_seq === 'number' && Number.isFinite(wb.head_seq)
              ? wb.head_seq
              : entry.cloud!.headSeq;

        let codeUpdated = false;
        let nextPublishedTreeHash = entry.cloud!.publishedTreeHash;
        const decision = shouldSyncSharedRemoteSnapshot({
          role: nextRole,
          syncCode: operation.syncCode,
          localHeadSeq: entry.cloud!.headSeq,
          localTreeHash: entry.cloud!.publishedTreeHash,
          remoteSeq,
          remoteFiles: detail?.head_commit?.files ?? {},
          localAppId: appId,
          title: wb?.title,
          description: wb?.description,
        });

        if (decision.shouldSync) {
          const stagingDir = join(rootDir, '.staging', appId);
          await rm(stagingDir, { recursive: true, force: true });
          await mkdir(stagingDir, { recursive: true });
          try {
            for (const [rel, content] of Object.entries(decision.normalizedFiles)) {
              const safeRel = assertSafeRelativeFile(rel);
              const dest = join(stagingDir, safeRel);
              await mkdir(dirname(dest), { recursive: true });
              await writeFile(dest, content, 'utf8');
            }
            const refreshPrebuiltBundle = toPrebuiltBundle(detail?.head_commit?.web_bundle);
            const verified = await runVerifyWorkbenchApp({
              workbenchRoot: rootDir,
              appId,
              sourceDir: stagingDir,
              catalog: currentCatalog,
              runTypecheck: false,
              tscBinaryPath: startConfig?.tscBinaryPath,
              ...(refreshPrebuiltBundle ? { prebuiltBundle: refreshPrebuiltBundle } : {}),
            });
            if (verified.result.ok && verified.artifacts) {
              const prePublishManifest = await readWorkbenchManifest(rootDir);
              const prevActiveAppId = prePublishManifest.activeAppId;
              await publishArtifacts(appId, stagingDir, verified.artifacts, {
                commitMessage: `sync(${appId}): 自动同步云端分享 #${remoteSeq}`,
                ...(activeScopeOrgId ? { organizationIdOverride: activeScopeOrgId } : {}),
                themeMode: 'replace-from-meta',
              });
              if (prevActiveAppId && prevActiveAppId !== appId) {
                const afterPublishManifest = await readWorkbenchManifest(rootDir);
                if (afterPublishManifest.activeAppId === appId) {
                  afterPublishManifest.activeAppId = prevActiveAppId;
                  await persistWorkbenchManifest(rootDir, afterPublishManifest);
                }
              }
              const syncedFiles = await readTextFiles(join(rootDir, 'apps', appId));
              nextPublishedTreeHash = computeWorkbenchTreeHash(syncedFiles);
              codeUpdated = true;
            } else {
              await rm(stagingDir, { recursive: true, force: true });
            }
          } catch {
            await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
          }
        }

        // Only advance local headSeq for shared workbenches once code is actually synced;
        // owner metadata refresh may record remoteSeq without overwriting local owner code.
        const nextHeadSeq =
          nextRole === 'shared' ? (codeUpdated ? remoteSeq : entry.cloud!.headSeq) : remoteSeq;
        const nextIsFork = typeof wb?.is_fork === 'boolean' ? wb.is_fork : entry.cloud!.isFork;
        const nextUpstreamWorkbenchId =
          wb?.upstream_workbench_id !== undefined ? wb.upstream_workbench_id : entry.cloud!.upstreamWorkbenchId;
        const nextUpstreamTitle =
          wb?.upstream_title !== undefined ? wb.upstream_title : entry.cloud!.upstreamTitle;
        const nextUpstreamAlive =
          wb?.upstream_alive !== undefined ? wb.upstream_alive : entry.cloud!.upstreamAlive;
        const provenance = extractCloudProvenance(wb);
        const nextOwnerDisplayName =
          provenance.ownerDisplayName !== undefined ? provenance.ownerDisplayName : entry.cloud!.ownerDisplayName;
        const nextOwnerUsername =
          provenance.ownerUsername !== undefined ? provenance.ownerUsername : entry.cloud!.ownerUsername;
        const nextUpstreamOwnerDisplayName =
          provenance.upstreamOwnerDisplayName !== undefined
            ? provenance.upstreamOwnerDisplayName
            : entry.cloud!.upstreamOwnerDisplayName;
        const nextUpstreamOwnerUsername =
          provenance.upstreamOwnerUsername !== undefined
            ? provenance.upstreamOwnerUsername
            : entry.cloud!.upstreamOwnerUsername;
        const nextForkedFromCommitSeq =
          provenance.forkedFromCommitSeq !== undefined
            ? provenance.forkedFromCommitSeq
            : entry.cloud!.forkedFromCommitSeq;
        const nextLastSyncedUpstreamSeq =
          provenance.lastSyncedUpstreamSeq !== undefined
            ? provenance.lastSyncedUpstreamSeq
            : entry.cloud!.lastSyncedUpstreamSeq;
        const remoteTitle = typeof wb?.title === 'string' && wb.title.trim() ? wb.title.trim() : undefined;
        const remoteDescription = typeof wb?.description === 'string' ? wb.description.trim() : undefined;
        const remoteIcon = typeof wb?.icon === 'string' && wb.icon.trim() ? wb.icon.trim() : undefined;
        const sharedMetadataChanged =
          nextRole === 'shared' &&
          Boolean(
            (remoteTitle && remoteTitle !== entry.name) ||
              (remoteDescription !== undefined && remoteDescription !== entry.description) ||
              (remoteIcon && remoteIcon !== entry.icon),
          );
        const changed =
          codeUpdated ||
          sharedMetadataChanged ||
          nextRole !== entry.cloud!.role ||
          nextPermission !== entry.cloud!.permission ||
          nextDataAccess !== entry.cloud!.dataAccess ||
          nextWebUrl !== entry.cloud!.webUrl ||
          nextHeadSeq !== entry.cloud!.headSeq ||
          nextPublishedTreeHash !== entry.cloud!.publishedTreeHash ||
          nextIsFork !== entry.cloud!.isFork ||
          nextUpstreamWorkbenchId !== entry.cloud!.upstreamWorkbenchId ||
          nextUpstreamTitle !== entry.cloud!.upstreamTitle ||
          nextUpstreamAlive !== entry.cloud!.upstreamAlive ||
          nextOwnerDisplayName !== entry.cloud!.ownerDisplayName ||
          nextOwnerUsername !== entry.cloud!.ownerUsername ||
          nextUpstreamOwnerDisplayName !== entry.cloud!.upstreamOwnerDisplayName ||
          nextUpstreamOwnerUsername !== entry.cloud!.upstreamOwnerUsername ||
          nextForkedFromCommitSeq !== entry.cloud!.forkedFromCommitSeq ||
          nextLastSyncedUpstreamSeq !== entry.cloud!.lastSyncedUpstreamSeq;
        if (!changed) {
          return {
            updated: false,
            codeUpdated: false,
            headSeq: entry.cloud!.headSeq,
            cloud: entry.cloud,
          };
        }
        const freshManifest = await readWorkbenchManifest(rootDir);
        const freshEntry = freshManifest.apps.find((item) => item.id === appId);
        if (!freshEntry?.cloud) {
          return { updated: false, codeUpdated: false, headSeq: 0, cloud: null };
        }
        if (!codeUpdated && sharedMetadataChanged) {
          const sharedAppDir = join(rootDir, 'apps', appId);
          const sharedMetaPath = join(sharedAppDir, 'meta.json');
          if (fs.existsSync(sharedMetaPath)) {
            try {
              const previousTreeHash = computeWorkbenchTreeHash(await readTextFiles(sharedAppDir));
              const parsed = JSON.parse(await readFile(sharedMetaPath, 'utf8')) as Record<string, unknown>;
              if (remoteTitle) parsed.name = remoteTitle;
              if (remoteDescription !== undefined) parsed.description = remoteDescription;
              if (remoteIcon) parsed.icon = remoteIcon;
              await writeFile(sharedMetaPath, `${JSON.stringify(parsed, null, 2)}\n`, 'utf8');
              const syncedFiles = await readTextFiles(sharedAppDir);
              nextPublishedTreeHash = computeWorkbenchTreeHash(syncedFiles);
              await rekeyPersistedBundleCache(rootDir, appId, previousTreeHash, nextPublishedTreeHash);
            } catch {
              // Ignore malformed meta.json on shared cache
            }
          }
        }
        const nextCloud: WorkbenchCloudBinding = {
          ...freshEntry.cloud,
          role: nextRole,
          permission: nextPermission,
          dataAccess: nextDataAccess,
          headSeq: nextHeadSeq,
          isFork: nextIsFork,
          ...(nextPublishedTreeHash ? { publishedTreeHash: nextPublishedTreeHash } : {}),
          ...(nextUpstreamWorkbenchId !== undefined ? { upstreamWorkbenchId: nextUpstreamWorkbenchId } : {}),
          ...(nextUpstreamTitle !== undefined ? { upstreamTitle: nextUpstreamTitle } : {}),
          ...(nextUpstreamAlive !== undefined ? { upstreamAlive: nextUpstreamAlive } : {}),
          ...(nextOwnerDisplayName !== undefined ? { ownerDisplayName: nextOwnerDisplayName } : {}),
          ...(nextOwnerUsername !== undefined ? { ownerUsername: nextOwnerUsername } : {}),
          ...(nextUpstreamOwnerDisplayName !== undefined
            ? { upstreamOwnerDisplayName: nextUpstreamOwnerDisplayName }
            : {}),
          ...(nextUpstreamOwnerUsername !== undefined ? { upstreamOwnerUsername: nextUpstreamOwnerUsername } : {}),
          ...(nextForkedFromCommitSeq !== undefined ? { forkedFromCommitSeq: nextForkedFromCommitSeq } : {}),
          ...(nextLastSyncedUpstreamSeq !== undefined ? { lastSyncedUpstreamSeq: nextLastSyncedUpstreamSeq } : {}),
          ...(nextWebUrl ? { webUrl: nextWebUrl } : {}),
        };
        freshManifest.apps = freshManifest.apps.map((item) =>
          item.id === appId
            ? {
                ...item,
                ...(nextRole === 'shared'
                  ? {
                      ...(remoteTitle ? { name: remoteTitle } : {}),
                      ...(remoteDescription !== undefined ? { description: remoteDescription } : {}),
                      ...(remoteIcon ? { icon: remoteIcon } : {}),
                    }
                  : {}),
                cloud: nextCloud,
              }
            : item,
        );
        await persistWorkbenchManifest(rootDir, freshManifest);
        return {
          updated: true,
          codeUpdated,
          headSeq: nextHeadSeq,
          cloud: nextCloud,
        };
      };

      const task = runRefresh().finally(() => {
        if (sharedRefreshInFlight.get(appId) === task) {
          sharedRefreshInFlight.delete(appId);
        }
      });
      sharedRefreshInFlight.set(appId, task);
      return await task;
    }
    case 'cloud.sync_status': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        return {
          is_fork: false,
          upstream_alive: false,
          upstream_workbench_id: null,
          upstream_title: null,
          ahead_count: 0,
          behind_count: 0,
          last_synced_upstream_commit_id: null,
          upstream_head_commit_id: null,
          pending_commits: [],
        };
      }
      return await invokeCloud(
        'get_sync_status',
        { workbenchId: entry.cloud.workbenchId },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.upstream_diff': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('当前工作台尚未绑定云端上游。'), { code: 'not_published_to_cloud' });
      }
      return await invokeCloud(
        'get_upstream_diff',
        { workbenchId: entry.cloud.workbenchId },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.prepare_upstream_sync': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('当前工作台尚未绑定云端上游。'), { code: 'not_published_to_cloud' });
      }
      const diff = (await invokeCloud(
        'get_upstream_diff',
        { workbenchId: entry.cloud.workbenchId },
        await resolveCloudProviderForEntry(entry),
      )) as UpstreamDiffPayload;

      const appDir = join(rootDir, 'apps', appId);
      const publishedFiles = await readTextFiles(appDir);
      const existingStagingDir = join(rootDir, '.staging', appId);
      const existingStagingFiles = fs.existsSync(existingStagingDir)
        ? await readTextFiles(existingStagingDir)
        : {};
      const localDiskFiles: Record<string, string> = {
        ...publishedFiles,
        ...existingStagingFiles,
      };

      const plan = planUpstreamSync({
        diff,
        localDiskFiles,
        localAppId: appId,
        localAppName: entry.name,
      });

      if (
        plan.conflictFiles.length === 0 &&
        Object.keys(plan.autoApplyFiles).length === 0 &&
        plan.autoDeleteFiles.length === 0
      ) {
        await rm(join(rootDir, '.upstream-sync', appId), { recursive: true, force: true });
        if (fs.existsSync(existingStagingDir)) {
          const stagingSameAsPublished =
            computeWorkbenchTreeHash(existingStagingFiles) === computeWorkbenchTreeHash(publishedFiles);
          if (stagingSameAsPublished) {
            await rm(existingStagingDir, { recursive: true, force: true });
          }
        }
        await persistPendingAdoptedUpstreamCommit(rootDir, appId, diff.sync_status.upstream_head_commit_id);
        return {
          mode: 'already_synced' as const,
          published: true,
          alreadySyncedFiles: plan.alreadySyncedFiles,
          appliedFiles: [],
          deletedFiles: [],
          conflictFiles: [],
          file_comparisons: diff.file_comparisons,
          sync_status: diff.sync_status,
          upstreamHeadCommitId: diff.sync_status.upstream_head_commit_id,
        };
      }

      const stagingDir = await ensureStaging(appId);
      for (const [rawPath, content] of Object.entries(plan.autoApplyFiles)) {
        const rel = assertSafeRelativeFile(rawPath);
        const dest = resolve(stagingDir, rel);
        if (!dest.startsWith(resolve(stagingDir) + sep)) {
          throw Object.assign(new Error(`Path escapes staging directory: ${rawPath}`), {
            code: 'forbidden_file_path',
          });
        }
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, content, 'utf8');
      }
      for (const rawPath of plan.autoDeleteFiles) {
        const rel = assertSafeRelativeFile(rawPath);
        if (rel === 'meta.json' || rel === 'App.tsx') continue;
        const dest = resolve(stagingDir, rel);
        if (!dest.startsWith(resolve(stagingDir) + sep)) {
          throw Object.assign(new Error(`Path escapes staging directory: ${rawPath}`), {
            code: 'forbidden_file_path',
          });
        }
        await rm(dest, { force: true });
      }

      const appliedFiles = Object.keys(plan.autoApplyFiles).sort();
      const deletedFiles = [...plan.autoDeleteFiles].sort();
      let verifyIssues: string[] = [];

      if (plan.conflictFiles.length === 0) {
        const verified = await runVerifyWorkbenchApp({
          workbenchRoot: rootDir,
          appId,
          sourceDir: stagingDir,
          catalog: currentCatalog,
          runTypecheck: false,
          tscBinaryPath: startConfig.tscBinaryPath,
          allowLocalSqlite: false,
        });
        if (verified.result.ok && verified.artifacts) {
          const upstreamTitle = diff.sync_status.upstream_title || '原工作台';
          const behindCount = diff.sync_status.behind_count || 1;
          const published = await publishArtifacts(appId, stagingDir, verified.artifacts, {
            commitMessage: `sync(${appId}): 合并上游「${upstreamTitle}」${behindCount} 项更新`,
          });
          await persistPendingAdoptedUpstreamCommit(rootDir, appId, diff.sync_status.upstream_head_commit_id);
          return {
            mode: 'fast_forward' as const,
            published: true,
            alreadySyncedFiles: plan.alreadySyncedFiles,
            appliedFiles,
            deletedFiles,
            conflictFiles: [],
            file_comparisons: diff.file_comparisons,
            sync_status: diff.sync_status,
            upstreamHeadCommitId: diff.sync_status.upstream_head_commit_id,
            commitOid: published.commitOid,
            bundleHash: published.bundleHash,
          };
        }
        verifyIssues = verified.result.issues.map((issue) =>
          issue.file ? `${issue.file}${issue.line ? `:${issue.line}` : ''}: ${issue.message}` : issue.message,
        );
      }

      const upstreamSyncDir = join(rootDir, '.upstream-sync', appId);
      const upstreamFilesDir = join(upstreamSyncDir, 'upstream');
      const upstreamBaseDir = join(upstreamSyncDir, 'base');
      await rm(upstreamSyncDir, { recursive: true, force: true });
      await mkdir(upstreamFilesDir, { recursive: true });
      await mkdir(upstreamBaseDir, { recursive: true });

      for (const rawPath of plan.changedUpstreamPaths) {
        const upstreamContent = diff.upstream_files?.[rawPath];
        if (upstreamContent === undefined) continue;
        const rel = assertSafeRelativeFile(rawPath);
        const dest = resolve(upstreamFilesDir, rel);
        if (!dest.startsWith(resolve(upstreamFilesDir) + sep)) continue;
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, upstreamContent, 'utf8');
      }

      for (const conflict of plan.conflictFiles) {
        const baseContent = diff.base_files?.[conflict.path];
        if (baseContent === undefined) continue;
        const rel = assertSafeRelativeFile(conflict.path);
        const dest = resolve(upstreamBaseDir, rel);
        if (!dest.startsWith(resolve(upstreamBaseDir) + sep)) continue;
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, baseContent, 'utf8');
      }

      const syncManifest: WorkbenchUpstreamSyncManifest = {
        upstreamHeadCommitId: diff.sync_status.upstream_head_commit_id,
        upstreamTitle: diff.sync_status.upstream_title,
        pendingCommits: diff.sync_status.pending_commits,
        appliedFiles,
        deletedFiles,
        conflictFiles: plan.conflictFiles,
        ...(verifyIssues.length ? { verifyIssues } : {}),
        preparedAt: new Date().toISOString(),
      };
      await writeFile(join(upstreamSyncDir, 'manifest.json'), `${JSON.stringify(syncManifest, null, 2)}\n`, 'utf8');

      return {
        mode: 'needs_ai_merge' as const,
        published: false,
        alreadySyncedFiles: plan.alreadySyncedFiles,
        appliedFiles,
        deletedFiles,
        conflictFiles: plan.conflictFiles,
        file_comparisons: diff.file_comparisons,
        sync_status: diff.sync_status,
        upstreamHeadCommitId: diff.sync_status.upstream_head_commit_id,
        ...(verifyIssues.length ? { verifyIssues } : {}),
      };
    }
    case 'cloud.dismiss_sync': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud) {
        throw Object.assign(new Error('当前工作台尚未绑定云端上游。'), { code: 'not_published_to_cloud' });
      }
      const res = await invokeCloud(
        'dismiss_sync',
        {
          workbenchId: entry.cloud.workbenchId,
          ...(operation.upstreamCommitId ? { upstream_commit_id: operation.upstreamCommitId } : {}),
        },
        await resolveCloudProviderForEntry(entry),
      );
      await persistPendingAdoptedUpstreamCommit(rootDir, appId, null);
      return res;
    }
    case 'cloud.data.list': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud?.dataSpaceId) {
        throw Object.assign(
          new Error('当前工作台尚未发布到企业云端，请先点击右上角「云端分享」发布以启用实时协作数据空间。'),
          { code: 'data_space_not_bound' },
        );
      }
      return await invokeCloud(
        'list_data_space_records',
        {
          spaceId: entry.cloud.dataSpaceId,
          collection: operation.collection,
          ...(operation.sinceRevision !== undefined ? { since_revision: operation.sinceRevision } : {}),
          ...(operation.limit !== undefined ? { limit: operation.limit } : {}),
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.data.upsert': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud?.dataSpaceId) {
        throw Object.assign(
          new Error('当前工作台尚未发布到企业云端，请先点击右上角「云端分享」发布以启用实时协作数据空间。'),
          { code: 'data_space_not_bound' },
        );
      }
      return await invokeCloud(
        'upsert_data_space_record',
        {
          spaceId: entry.cloud.dataSpaceId,
          collection: operation.collection,
          recordKey: operation.recordKey,
          data: operation.data,
          ...(operation.expectedVersion !== undefined ? { expected_version: operation.expectedVersion } : {}),
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'cloud.data.delete': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.cloud?.dataSpaceId) {
        throw Object.assign(
          new Error('当前工作台尚未发布到企业云端，无法删除云端协作记录。'),
          { code: 'data_space_not_bound' },
        );
      }
      return await invokeCloud(
        'delete_data_space_record',
        {
          spaceId: entry.cloud.dataSpaceId,
          collection: operation.collection,
          recordKey: operation.recordKey,
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'edge.command': {
      const appId = assertAppId(operation.appId);
      const cmdType = typeof operation.command?.type === 'string' ? operation.command.type : '';
      let manifest = await readWorkbenchManifest(rootDir);
      let entry = manifest.apps.find((item) => item.id === appId);
      let workbenchId = entry?.cloud?.workbenchId;
      if (!workbenchId && (cmdType.startsWith('items.') || cmdType.startsWith('files.') || cmdType.startsWith('schema.'))) {
        workbenchId = (await ensureDraftWorkbench(appId).catch(() => null)) ?? undefined;
        manifest = await readWorkbenchManifest(rootDir);
        entry = manifest.apps.find((item) => item.id === appId);
      }
      const providerPluginId = await resolveCloudProviderForEntry(entry);
      return await edgeCommandGuard.run({ workbenchId, command: operation.command }, () =>
        invokeCloud(
          'edge_command',
          {
            command: operation.command,
            ...(workbenchId ? { workbenchId } : {}),
          },
          providerPluginId,
        ),
      );
    }
    case 'edge.auth_reset': {
      edgeCommandGuard.resetAuthCircuit();
      return { ok: true };
    }
    case 'collection.sync': {
      const appId = assertAppId(operation.appId);
      const workbenchId = await ensureDraftWorkbench(appId, { throwIfUnavailable: true });
      const manifest = await readWorkbenchManifest(rootDir);
      const providerPluginId = await resolveCloudProviderForEntry(
        manifest.apps.find((item) => item.id === appId),
      );
      const spec = operation.spec ?? {};
      const name = String(spec.name ?? '').trim();
      return await invokeCloud(
        'sync_collection_schema',
        {
          workbenchId,
          name,
          spec,
        },
        providerPluginId,
      );
    }
    case 'collection.delete': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      const workbenchId = entry?.cloud?.workbenchId;
      if (!workbenchId) {
        throw Object.assign(new Error('当前工作台尚未绑定云端草稿或已发布实例。'), {
          code: 'edge_required_for_storage',
        });
      }
      return await invokeCloud(
        'delete_collection',
        {
          workbenchId,
          name: operation.name,
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'function.get': {
      let workbenchId = operation.cloudWorkbenchId?.trim() || undefined;
      let providerId = operation.providerPluginId?.trim() || undefined;
      if (workbenchId) {
        const snap = await resolveReferenceSnapshot(rootDir, {
          source: 'cloud',
          cloudWorkbenchId: workbenchId,
          providerPluginId: providerId,
        });
        if (snap.permission !== 'owner' && snap.permission !== 'allow_fork') {
          throw Object.assign(
            new Error(`Referenced workbench "${snap.name}" only grants view_only access; function source code cannot be read.`),
            { code: 'reference_source_forbidden' },
          );
        }
        providerId = snap.providerPluginId || providerId || (await resolveActiveCloudProviderId());
      } else {
        const appId = assertAppId(operation.appId ?? '');
        const manifest = await readWorkbenchManifest(rootDir);
        const entry = manifest.apps.find((item) => item.id === appId);
        workbenchId = entry?.cloud?.workbenchId;
        providerId = await resolveCloudProviderForEntry(entry);
      }
      const raw = (await invokeCloud(
        'get_function',
        {
          key: operation.key,
          ...(workbenchId ? { workbenchId } : {}),
        },
        providerId,
      )) as Record<string, unknown> | null;
      if (operation.summaryOnly && raw && typeof raw === 'object') {
        const ver =
          raw.version && typeof raw.version === 'object' ? (raw.version as Record<string, unknown>) : null;
        const srcFiles =
          ver?.source_files && typeof ver.source_files === 'object'
            ? (ver.source_files as Record<string, unknown>)
            : raw.source_files && typeof raw.source_files === 'object'
              ? (raw.source_files as Record<string, unknown>)
              : {};
        const sourceStats = Object.fromEntries(
          Object.entries(srcFiles).map(([path, code]) => [
            path,
            countTextFileStats(typeof code === 'string' ? code : ''),
          ]),
        );
        const { source_files: _ignoredRootFiles, ...restRoot } = raw;
        if (ver) {
          const {
            source_files: _ignoredVerFiles,
            compiled_bundle: _ignoredBundle,
            source_map: _ignoredMap,
            ...restVer
          } = ver;
          return {
            ...restRoot,
            version: { ...restVer, source_stats: sourceStats },
          };
        }
        return { ...restRoot, source_stats: sourceStats };
      }
      return raw;
    }
    case 'function.sync': {
      const appId = assertAppId(operation.appId);
      const workbenchId = await ensureDraftWorkbench(appId, { throwIfUnavailable: true });
      const spec = { ...(operation.spec ?? {}) } as Record<string, unknown>;
      const slug = extractWorkbenchFunctionSlug(operation.key);
      const existingFiles = spec.source_files;
      const hasInlineFiles =
        existingFiles &&
        typeof existingFiles === 'object' &&
        !Array.isArray(existingFiles) &&
        Object.keys(existingFiles as Record<string, unknown>).length > 0;
      if (!hasInlineFiles) {
        const stagingDir = resolve(join(rootDir, '.staging', appId));
        const keySlug = slug ?? (operation.key.includes('.') ? operation.key.slice(operation.key.indexOf('.') + 1) : operation.key);
        const candidateRel = operation.sourceDir?.trim()
          ? operation.sourceDir.trim()
          : `functions/${keySlug}`;
        const targetDir = resolve(stagingDir, candidateRel);
        if (targetDir !== stagingDir && !targetDir.startsWith(stagingDir + sep)) {
          throw new Error(`云函数源码目录必须位于当前工作台 staging 目录内: ${candidateRel}`);
        }
        const { sourceFiles, meta: localMeta } = await readLocalFunctionDir(targetDir);
        if (Object.keys(sourceFiles).length === 0) {
          throw new Error(
            `未提供 source_files，且目录中未找到 .ts/.js 源码: ${candidateRel}`,
          );
        }
        spec.source_files = sourceFiles;
        for (const metaKey of [
          'name',
          'description',
          'entry_file',
          'execution_mode',
          'concurrency_mode',
          'expose_as_agent_tool',
          'enabled',
        ] as const) {
          if (spec[metaKey] === undefined && localMeta[metaKey] !== undefined) {
            spec[metaKey] = localMeta[metaKey];
          }
        }
      }
      const syncManifest = await readWorkbenchManifest(rootDir);
      const syncProviderPluginId = await resolveCloudProviderForEntry(
        syncManifest.apps.find((item) => item.id === appId),
      );
      const syncResult = (await invokeCloud(
        'upsert_workbench_function',
        {
          workbenchId,
          key: operation.key,
          spec,
        },
        syncProviderPluginId,
      )) as Record<string, unknown> | null;
      const syncedSourceFiles =
        spec.source_files && typeof spec.source_files === 'object' && !Array.isArray(spec.source_files)
          ? (spec.source_files as Record<string, string>)
          : null;
      let localDir: string | undefined;
      if (slug && syncedSourceFiles) {
        localDir = await mirrorFunctionToStaging({
          appId,
          slug,
          spec,
          sourceFiles: syncedSourceFiles,
          syncResult,
        }).catch(() => undefined);
      }
      return syncResult && typeof syncResult === 'object' && localDir
        ? { ...syncResult, local_dir: localDir }
        : syncResult;
    }
    case 'function.delete': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      const workbenchId = entry?.cloud?.workbenchId;
      if (!workbenchId) {
        throw Object.assign(new Error('当前工作台尚未绑定云端草稿或已发布实例。'), {
          code: 'edge_required_for_storage',
        });
      }
      const deleted = await invokeCloud(
        'delete_workbench_function',
        { workbenchId, key: operation.key },
        await resolveCloudProviderForEntry(entry),
      );
      const slug = extractWorkbenchFunctionSlug(operation.key);
      if (slug) {
        const localFnStaging = join(rootDir, '.staging', appId, 'functions', slug);
        if (fs.existsSync(localFnStaging)) {
          await rm(localFnStaging, { recursive: true, force: true }).catch(() => undefined);
        }
      }
      return deleted;
    }
    case 'function.test': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      const workbenchId = entry?.cloud?.workbenchId;
      const providerPluginId = await resolveCloudProviderForEntry(entry);
      const invokeRes = (await invokeCloud(
        'invoke_function',
        {
          key: operation.key,
          ...(operation.action ? { action: operation.action } : {}),
          input: operation.input ?? {},
          ...(workbenchId ? { workbenchId } : {}),
          ...(operation.async !== undefined ? { async: operation.async } : {}),
          ...(operation.lockKey ? { lockKey: operation.lockKey } : {}),
        },
        providerPluginId,
      )) as Record<string, unknown> | null;
      if (
        operation.wait !== false &&
        invokeRes &&
        invokeRes.status === 'running' &&
        typeof invokeRes.run_id === 'string'
      ) {
        const runId = invokeRes.run_id;
        const deadline = Date.now() + 25_000;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 400));
          const runEnvelope = (await invokeCloud(
            'get_function_run',
            { runId },
            providerPluginId,
          ).catch(() => null)) as { run?: Record<string, unknown> } | null;
          const run = runEnvelope?.run;
          if (run && run.status !== 'running') {
            return {
              run_id: run.id ?? runId,
              status: run.status,
              execution_mode: run.execution_mode ?? invokeRes.execution_mode ?? 'async',
              function_key: invokeRes.function_key ?? operation.key,
              action: run.entry_name ?? operation.action,
              progress_pct: run.progress_pct,
              progress_message: run.progress_message,
              output: run.output_json,
              logs: run.logs_json,
              metrics: run.metrics_json,
              ...(run.error_message ? { error_message: run.error_message } : {}),
              duration_ms: run.duration_ms,
            };
          }
        }
      }
      return invokeRes;
    }
    case 'function.runs': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      const workbenchId = entry?.cloud?.workbenchId;
      return await invokeCloud(
        'list_function_runs',
        {
          key: operation.key,
          ...(workbenchId ? { workbenchId } : {}),
          ...(operation.limit !== undefined ? { limit: operation.limit } : {}),
        },
        await resolveCloudProviderForEntry(entry),
      );
    }
    case 'migration.inspect_legacy_sqlite': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      const inspection = await inspectLegacySqlite(join(rootDir, 'apps', appId));
      return {
        ...inspection,
        migratedToEdgeAt: entry?.migratedToEdgeAt ?? null,
      };
    }
    case 'migration.run_legacy_sqlite': {
      const appId = assertAppId(operation.appId);
      const workbenchId = await ensureDraftWorkbench(appId, { throwIfUnavailable: true });
      const migrationManifest = await readWorkbenchManifest(rootDir);
      const migrationProviderPluginId = await resolveCloudProviderForEntry(
        migrationManifest.apps.find((item) => item.id === appId),
      );
      const migration = await migrateLegacySqliteToEdge({
        appDir: join(rootDir, 'apps', appId),
        syncCollection: async (spec) =>
          (await invokeCloud(
            'sync_collection_schema',
            {
              workbenchId,
              name: spec.name,
              spec,
            },
            migrationProviderPluginId,
          )) as { collection?: { key?: string } },
        upsertItems: async (collection, items) =>
          await invokeCloud(
            'edge_command',
            {
              workbenchId,
              command: { type: 'items.upsert_many', collection, items, upsert_on: ['id'] },
            },
            migrationProviderPluginId,
          ),
      });
      if (migration.migrated) {
        const nextManifest = await readWorkbenchManifest(rootDir);
        const now = new Date().toISOString();
        nextManifest.apps = nextManifest.apps.map((item) =>
          item.id === appId ? { ...item, migratedToEdgeAt: now, updatedAt: now } : item,
        );
        await persistWorkbenchManifest(rootDir, nextManifest);
      }
      return {
        ...migration,
        snapshot: await buildSnapshot(),
      };
    }
    case 'seedapp.inspect': {
      const extractDir = join(rootDir, '.staging', `_inspect_${randomUUID()}`);
      try {
        emitSeedAppProgress({ operation: 'inspect', stage: 'extracting', percent: 20 });
        const inspected = await inspectSeedAppArchive({
          archivePath: operation.archivePath,
          extractDir,
          workbenchRoot: rootDir,
          catalog: currentCatalog,
          fetchImpl: createHostNpmFetch(),
        });
        const { prebuiltBundle: _omitPrebuiltBundle, ...publicInspection } = inspected;
        if (!publicInspection.ok || !publicInspection.meta) {
          emitSeedAppProgress({ operation: 'inspect', stage: 'done', percent: 100 });
          return publicInspection;
        }

        emitSeedAppProgress({ operation: 'inspect', stage: 'checking_cloud', percent: 70 });
        const currentManifest = await readWorkbenchManifest(rootDir).catch(() => null);
        const targetOrg = activeScopeOrgId?.trim() || null;
        const existingById = currentManifest?.apps.find((item) => item.id === publicInspection.meta?.id);
        const sameOrgExisting =
          existingById && (existingById.organizationId?.trim() || null) === targetOrg ? existingById : undefined;
        const conflict: SeedAppImportConflict | undefined = sameOrgExisting
          ? {
              appId: sameOrgExisting.id,
              name: sameOrgExisting.name,
              role: sameOrgExisting.cloud?.role === 'shared' ? 'shared' : 'owner',
              canOverwrite: sameOrgExisting.cloud?.role !== 'shared',
              hasCloudBinding: Boolean(sameOrgExisting.cloud?.workbenchId),
              ...(sameOrgExisting.updatedAt ? { updatedAt: sameOrgExisting.updatedAt } : {}),
            }
          : undefined;

        const datasetDisplayNames: Record<string, string> = {};
        const datasetStatuses: Record<string, SeedAppImportDatasetStatus> = {};
        if (publicInspection.requestedDatasets.length > 0) {
          const resolvedMap = new Map<string, string>();
          const knownIds = new Set<string>();
          for (const ds of currentCatalog?.datasets ?? []) {
            if (ds.dataset_id) {
              knownIds.add(ds.dataset_id);
              if (ds.display_name?.trim()) {
                resolvedMap.set(ds.dataset_id, ds.display_name.trim());
              }
            }
          }
          let hasCloudCatalog = false;
          if (await isCloudAvailable()) {
            const providerId = await resolveActiveCloudProviderId();
            const rawCatalog = (await invokeCloud('get_unified_catalog', {}, providerId).catch(() => null)) as {
              datasets?: Array<{ dataset_id?: unknown; display_name?: unknown }>;
              managed_collections?: Array<{ key?: unknown; display_name?: unknown }>;
            } | null;
            if (rawCatalog && typeof rawCatalog === 'object') {
              hasCloudCatalog = true;
              for (const ds of rawCatalog.datasets ?? []) {
                if (typeof ds.dataset_id === 'string' && ds.dataset_id) {
                  knownIds.add(ds.dataset_id);
                  if (typeof ds.display_name === 'string' && ds.display_name.trim()) {
                    resolvedMap.set(ds.dataset_id, ds.display_name.trim());
                  }
                }
              }
              for (const col of rawCatalog.managed_collections ?? []) {
                if (typeof col.key === 'string' && col.key) {
                  knownIds.add(col.key);
                  if (typeof col.display_name === 'string' && col.display_name.trim()) {
                    resolvedMap.set(col.key, col.display_name.trim());
                  }
                }
              }
            }
          }
          const canVerifyPresence = hasCloudCatalog || Boolean(currentCatalog);
          for (const id of publicInspection.requestedDatasets) {
            const name = resolvedMap.get(id);
            if (name) {
              datasetDisplayNames[id] = name;
            }
            datasetStatuses[id] = knownIds.has(id) ? 'ready' : canVerifyPresence ? 'missing' : 'unknown';
          }
        }

        emitSeedAppProgress({ operation: 'inspect', stage: 'done', percent: 100 });
        return {
          ...publicInspection,
          ...(conflict ? { conflict } : {}),
          ...(Object.keys(datasetDisplayNames).length > 0 ? { datasetDisplayNames } : {}),
          ...(Object.keys(datasetStatuses).length > 0 ? { datasetStatuses } : {}),
        };
      } finally {
        await rm(extractDir, { recursive: true, force: true });
      }
    }
    case 'seedapp.import': {
      const extractDir = join(rootDir, '.staging', `_import_${randomUUID()}`);
      try {
        emitSeedAppProgress({ operation: 'import', stage: 'extracting', percent: 15 });
        const inspected = await inspectSeedAppArchive({
          archivePath: operation.archivePath,
          extractDir,
          workbenchRoot: rootDir,
          catalog: currentCatalog,
          fetchImpl: createHostNpmFetch(),
        });
        if (!inspected.ok || !inspected.meta) {
          throw Object.assign(
            new Error(`Import verification failed: ${inspected.issues.map((i) => i.message).join('; ')}`),
            { code: 'seedapp_import_rejected' },
          );
        }
        const approvedDatasets = new Set(operation.approvedDatasets);
        const approvedCaps = new Set(operation.approvedCapabilities);
        const unapprovedDs = inspected.requestedDatasets.filter((id) => !approvedDatasets.has(id));
        const unapprovedCaps = inspected.requestedCapabilities.filter((id) => !approvedCaps.has(id));
        if (unapprovedDs.length || unapprovedCaps.length) {
          throw Object.assign(new Error('All requested datasets and capabilities must be explicitly approved before import.'), {
            code: 'seedapp_approval_required',
          });
        }
        const currentManifest = await readWorkbenchManifest(rootDir);
        const targetOrg = activeScopeOrgId?.trim() || null;
        const existingById = currentManifest.apps.find((item) => item.id === inspected.meta!.id);
        const sameOrgExisting =
          existingById && (existingById.organizationId?.trim() || null) === targetOrg ? existingById : undefined;
        if (operation.conflictStrategy === 'overwrite' && sameOrgExisting?.cloud?.role === 'shared') {
          throw Object.assign(
            new Error('Cannot overwrite a shared read-only workbench. Import it as a new copy instead.'),
            { code: 'seedapp_overwrite_shared_forbidden' },
          );
        }
        const strategy = operation.conflictStrategy ?? 'overwrite';
        const targetAppId = resolveScopedAppIdForCreateOrImport(
          inspected.meta.id,
          currentManifest.apps,
          activeScopeOrgId,
          'import',
          strategy,
        );
        assertWorkbenchOrgAppQuota(currentManifest.apps, activeScopeOrgId, {
          replacingAppId: targetAppId,
        });
        emitSeedAppProgress({ operation: 'import', stage: 'preparing', percent: 35, appId: targetAppId });
        const stagingDir = join(rootDir, '.staging', targetAppId);
        await rm(stagingDir, { recursive: true, force: true });
        await cp(extractDir, stagingDir, { recursive: true });
        {
          const metaPath = join(stagingDir, 'meta.json');
          const rawMeta = JSON.parse(await readFile(metaPath, 'utf8')) as Record<string, unknown>;
          let metaChanged = false;
          if (targetAppId !== inspected.meta.id) {
            rawMeta.id = targetAppId;
            metaChanged = true;
          }
          if (
            strategy === 'copy' &&
            sameOrgExisting &&
            typeof rawMeta.name === 'string' &&
            rawMeta.name.trim() === sameOrgExisting.name.trim()
          ) {
            rawMeta.name = formatImportedCopyName(rawMeta.name, startConfig.locale);
            metaChanged = true;
          }
          const sanitizedProviders = sanitizeDatasetProvidersForOrg(rawMeta.datasetProviders, activeScopeOrgId);
          if (sanitizedProviders.changed) {
            if (sanitizedProviders.next) {
              rawMeta.datasetProviders = sanitizedProviders.next;
            } else {
              delete rawMeta.datasetProviders;
            }
            metaChanged = true;
          }
          if (metaChanged) {
            await writeFile(metaPath, `${JSON.stringify(rawMeta, null, 2)}\n`, 'utf8');
          }
        }
        let effectivePrebuiltBundle = inspected.prebuiltBundle;
        const stagingCollectionsRoot = join(stagingDir, 'collections');
        if (fs.existsSync(stagingCollectionsRoot)) {
          const stagingCollectionEntries = (
            await readdir(stagingCollectionsRoot, { withFileTypes: true }).catch(() => [])
          ).filter((ent) => ent.isFile() && /^[a-z][a-z0-9_]{0,63}\.json$/i.test(ent.name));
          const collectionTextMap: Record<string, string> = {};
          for (const ent of stagingCollectionEntries) {
            collectionTextMap[`collections/${ent.name}`] = await readFile(
              join(stagingCollectionsRoot, ent.name),
              'utf8',
            );
          }
          const rewrites = extractBundledCollectionRewrites(collectionTextMap);
          if (rewrites.length > 0) {
            const rewritten = await rewriteBundledCollectionRefsInDir(stagingDir, rewrites);
            if (rewritten && effectivePrebuiltBundle) {
              const stagingMetaRaw = await readFile(join(stagingDir, 'meta.json'), 'utf8').catch(() => undefined);
              if (
                !hasDeclaredMetaDependencies(stagingMetaRaw) ||
                hasInstalledAppNodeModules(rootDir, targetAppId)
              ) {
                effectivePrebuiltBundle = undefined;
              } else {
                const rewrittenJs = rewriteBundledCollectionRefsInText(
                  effectivePrebuiltBundle.bundleJs,
                  rewrites,
                  { quotedOnly: true },
                );
                effectivePrebuiltBundle = {
                  bundleJs: rewrittenJs.content,
                  appCss: effectivePrebuiltBundle.appCss,
                };
              }
            }
          }
        }
        emitSeedAppProgress({ operation: 'import', stage: 'verifying', percent: 55, appId: targetAppId });
        const verified = await runVerifyWorkbenchApp({
          workbenchRoot: rootDir,
          appId: targetAppId,
          sourceDir: stagingDir,
          catalog: currentCatalog,
          // Keep import compatible with legacy .seedapp bundles (deprecated @workbench/sdk symbols and .js modules)
          // while still enforcing meta, static security, schema, and esbuild checks.
          runTypecheck: false,
          tscBinaryPath: startConfig.tscBinaryPath,
          ...(effectivePrebuiltBundle ? { prebuiltBundle: effectivePrebuiltBundle } : {}),
        });
        if (!verified.result.ok || !verified.artifacts) {
          throw new Error(`Imported app failed verification: ${verified.result.issues.map((i) => i.message).join('; ')}`);
        }
        emitSeedAppProgress({ operation: 'import', stage: 'writing', percent: 72, appId: targetAppId });
        const publishResult = await publishArtifacts(targetAppId, stagingDir, verified.artifacts, {
          commitMessage: `feat(${targetAppId}): import external .seedapp archive`,
          ...(activeScopeOrgId ? { organizationIdOverride: activeScopeOrgId } : {}),
          themeMode: 'prefer-meta',
        });

        const syncedCollections: string[] = [];
        const collectionSyncWarnings: string[] = [];
        const syncedFunctions: string[] = [];
        const functionSyncWarnings: string[] = [];
        const collectionsRoot = join(rootDir, 'apps', targetAppId, 'collections');
        const functionsRoot = join(rootDir, 'apps', targetAppId, 'functions');
        const collectionFiles = fs.existsSync(collectionsRoot)
          ? (await readdir(collectionsRoot, { withFileTypes: true }).catch(() => []))
              .filter((ent) => ent.isFile() && /^[a-z][a-z0-9_]{0,63}\.json$/i.test(ent.name))
              .sort((a, b) => a.name.localeCompare(b.name))
          : [];
        const fnDirs = fs.existsSync(functionsRoot)
          ? (await readdir(functionsRoot, { withFileTypes: true }).catch(() => [])).filter(
              (ent) => ent.isDirectory() && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(ent.name),
            )
          : [];

        if ((collectionFiles.length > 0 || fnDirs.length > 0) && (await isCloudAvailable())) {
          let workbenchId: string | null = null;
          try {
            workbenchId = await ensureDraftWorkbench(targetAppId, { throwIfUnavailable: true });
          } catch (err) {
            const msg = `Cloud draft workbench unavailable: ${err instanceof Error ? err.message : String(err)}`;
            if (collectionFiles.length > 0) collectionSyncWarnings.push(msg);
            if (fnDirs.length > 0) functionSyncWarnings.push(msg);
          }
          if (workbenchId) {
            const importManifest = await readWorkbenchManifest(rootDir);
            const importProviderPluginId = await resolveCloudProviderForEntry(
              importManifest.apps.find((item) => item.id === targetAppId),
            );
            for (const [colIdx, colEnt] of collectionFiles.entries()) {
              emitSeedAppProgress({
                operation: 'import',
                stage: 'syncing_collections',
                percent: Math.min(
                  88,
                  78 + Math.round(((colIdx + 1) / Math.max(1, collectionFiles.length)) * 10),
                ),
                appId: targetAppId,
                detail: `${colIdx + 1}/${collectionFiles.length}`,
              });
              const fallbackSlug = colEnt.name.replace(/\.json$/i, '');
              try {
                const rawJson = await readFile(join(collectionsRoot, colEnt.name), 'utf8');
                const parsed = parseBundledCollectionSpec(rawJson, fallbackSlug);
                if (!parsed) continue;
                await invokeCloud(
                  'sync_collection_schema',
                  {
                    workbenchId,
                    name: parsed.slug,
                    spec: parsed.spec,
                  },
                  importProviderPluginId,
                );
                syncedCollections.push(parsed.slug);
              } catch (err) {
                collectionSyncWarnings.push(
                  `collections/${colEnt.name}: ${err instanceof Error ? err.message : String(err)}`,
                );
              }
            }
            for (const [fnIdx, fnEnt] of fnDirs.entries()) {
              emitSeedAppProgress({
                operation: 'import',
                stage: 'syncing_functions',
                percent: Math.min(96, 88 + Math.round(((fnIdx + 1) / Math.max(1, fnDirs.length)) * 8)),
                appId: targetAppId,
                detail: `${fnIdx + 1}/${fnDirs.length}`,
              });
              const slug = fnEnt.name;
              try {
                const { sourceFiles, meta: fnMeta } = await readLocalFunctionDir(join(functionsRoot, slug));
                if (Object.keys(sourceFiles).length === 0) continue;
                const key = typeof fnMeta.slug === 'string' ? fnMeta.slug : slug;
                await invokeCloud(
                  'upsert_workbench_function',
                  {
                    workbenchId,
                    key,
                    spec: {
                      name: typeof fnMeta.name === 'string' ? fnMeta.name : slug,
                      ...(typeof fnMeta.description === 'string' ? { description: fnMeta.description } : {}),
                      ...(typeof fnMeta.entry_file === 'string' ? { entry_file: fnMeta.entry_file } : {}),
                      ...(fnMeta.execution_mode === 'sync' || fnMeta.execution_mode === 'async'
                        ? { execution_mode: fnMeta.execution_mode }
                        : {}),
                      ...(fnMeta.concurrency_mode === 'unlimited' || fnMeta.concurrency_mode === 'single_flight'
                        ? { concurrency_mode: fnMeta.concurrency_mode }
                        : {}),
                      ...(typeof fnMeta.expose_as_agent_tool === 'boolean'
                        ? { expose_as_agent_tool: fnMeta.expose_as_agent_tool }
                        : {}),
                      ...(typeof fnMeta.enabled === 'boolean' ? { enabled: fnMeta.enabled } : {}),
                      source_files: sourceFiles,
                    },
                  },
                  importProviderPluginId,
                );
                syncedFunctions.push(slug);
              } catch (err) {
                functionSyncWarnings.push(
                  `functions/${slug}: ${err instanceof Error ? err.message : String(err)}`,
                );
              }
            }
          }
        }
        emitSeedAppProgress({ operation: 'import', stage: 'done', percent: 100, appId: targetAppId });
        return {
          ...publishResult,
          appId: targetAppId,
          ...(syncedCollections.length ? { syncedCollections } : {}),
          ...(collectionSyncWarnings.length ? { collectionSyncWarnings } : {}),
          ...(syncedFunctions.length ? { syncedFunctions } : {}),
          ...(functionSyncWarnings.length ? { functionSyncWarnings } : {}),
        };
      } finally {
        await rm(extractDir, { recursive: true, force: true });
      }
    }
    case 'seedapp.pack': {
      const appId = assertAppId(operation.appId);
      const sourceDir = join(rootDir, 'apps', appId);
      emitSeedAppProgress({ operation: 'pack', stage: 'collecting', percent: 20, appId });
      const diskFiles = await readTextFiles(sourceDir);
      let extraFiles: Record<string, string> | undefined;
      const manifest = await readWorkbenchManifest(rootDir).catch(() => null);
      const entry = manifest?.apps.find((item) => item.id === appId);
      if (entry?.cloud?.workbenchId && (await isCloudAvailable())) {
        const providerPluginId = await resolveCloudProviderForEntry(entry);
        const existingSet = new Set(Object.keys(diskFiles));
        const rawCatalog = (await invokeCloud(
          'get_unified_catalog',
          { workbenchId: entry.cloud.workbenchId },
          providerPluginId,
        ).catch(() => null)) as Record<string, unknown> | null;
        const hydratedFns = await hydrateMissingWorkbenchFunctions({
          appId,
          workbenchId: entry.cloud.workbenchId,
          providerPluginId,
          existingFilePaths: existingSet,
          ...(Array.isArray(rawCatalog?.functions) ? { catalogFunctions: rawCatalog.functions } : {}),
          writeToStaging: false,
        }).catch(() => ({}));
        const hydratedCols = buildBundledCollectionFilesFromCatalog(
          rawCatalog?.managed_collections,
          entry.cloud.workbenchId,
          existingSet,
        );
        const combined = { ...hydratedFns, ...hydratedCols };
        if (Object.keys(combined).length > 0) {
          extraFiles = combined;
        }
      }
      let overrideFiles: Record<string, string> | undefined;
      if (entry && diskFiles['meta.json']) {
        const syncedMeta = syncThemeInMetaJson(diskFiles['meta.json'], entry.theme);
        if (syncedMeta.changed) {
          overrideFiles = { 'meta.json': syncedMeta.content };
        }
      }
      emitSeedAppProgress({ operation: 'pack', stage: 'bundling', percent: 55, appId });
      const prebuiltBundle = await resolveExportPrebuiltBundle(rootDir, appId, diskFiles);
      emitSeedAppProgress({ operation: 'pack', stage: 'packing', percent: 85, appId });
      const packedResult = await packWorkbenchApp({
        sourceDir,
        outputFile: operation.outputFile,
        ...(extraFiles ? { extraFiles } : {}),
        ...(overrideFiles ? { overrideFiles } : {}),
        ...(prebuiltBundle ? { prebuiltBundle } : {}),
      });
      emitSeedAppProgress({ operation: 'pack', stage: 'done', percent: 100, appId });
      return packedResult;
    }
    case 'template.sample_preview': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir).catch(() => null);
      const entry = manifest?.apps.find((item) => item.id === appId);
      const tables: Array<{
        slug: string;
        displayName: string;
        storage: 'edge_collection' | 'sqlite';
        rowCount: number;
        cappedRowCount: number;
        truncated: boolean;
      }> = [];

      if (entry?.cloud?.workbenchId && (await isCloudAvailable())) {
        const providerPluginId = await resolveCloudProviderForEntry(entry);
        const rawCatalog = (await invokeCloud(
          'get_unified_catalog',
          { workbenchId: entry.cloud.workbenchId },
          providerPluginId,
        ).catch(() => null)) as { managed_collections?: Array<Record<string, unknown>> } | null;
        for (const col of rawCatalog?.managed_collections ?? []) {
          if (col.scope !== 'workbench' || col.owner_workbench_id !== entry.cloud.workbenchId) continue;
          if (typeof col.status === 'string' && col.status !== 'active') continue;
          const key = String(col.key ?? '').trim();
          const slug =
            (typeof col.short_name === 'string' && col.short_name.trim()) ||
            (key.includes('.') ? key.slice(key.indexOf('.') + 1) : key);
          if (!slug || !key) continue;
          const displayName =
            typeof col.display_name === 'string' && col.display_name.trim() ? col.display_name.trim() : slug;
          try {
            const qRes = (await invokeCloud(
              'edge_command',
              {
                workbenchId: entry.cloud.workbenchId,
                command: {
                  type: 'items.query',
                  collection: key,
                  query: { include_total: true, page_size: 1 },
                },
              },
              providerPluginId,
            )) as { total?: number | null; rows?: unknown[] };
            const rowCount =
              typeof qRes?.total === 'number'
                ? qRes.total
                : Array.isArray(qRes?.rows)
                  ? qRes.rows.length
                  : 0;
            const cappedRowCount = Math.min(rowCount, SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE);
            tables.push({
              slug,
              displayName,
              storage: 'edge_collection',
              rowCount,
              cappedRowCount,
              truncated: rowCount > SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE,
            });
          } catch {
            tables.push({
              slug,
              displayName,
              storage: 'edge_collection',
              rowCount: 0,
              cappedRowCount: 0,
              truncated: false,
            });
          }
        }
      }

      const previewSqlite = new WorkbenchSqliteManager(rootDir);
      const sqliteTables = await previewSqlite.listUserTablesWithCounts(appId).catch(() => []);
      previewSqlite.closeAll();
      for (const st of sqliteTables) {
        if (tables.some((item) => item.slug === st.name)) continue;
        const cappedRowCount = Math.min(st.rowCount, SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE);
        tables.push({
          slug: st.name,
          displayName: st.name,
          storage: 'sqlite',
          rowCount: st.rowCount,
          cappedRowCount,
          truncated: st.rowCount > SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE,
        });
      }

      const totalRows = tables.reduce((sum, item) => sum + item.rowCount, 0);
      const cappedTotalRows = tables.reduce((sum, item) => sum + item.cappedRowCount, 0);
      const hasTruncated = tables.some((item) => item.truncated);
      return { tables, totalRows, cappedTotalRows, hasTruncated };
    }
    case 'template.pack_archive': {
      const appId = assertAppId(operation.appId);
      const sourceDir = join(rootDir, 'apps', appId);
      const diskFiles = await readTextFiles(sourceDir);
      const extraFiles: Record<string, string> = {};
      const manifest = await readWorkbenchManifest(rootDir).catch(() => null);
      const entry = manifest?.apps.find((item) => item.id === appId);
      let totalSampleBytes = 0;

      if (entry?.cloud?.workbenchId && (await isCloudAvailable())) {
        const providerPluginId = await resolveCloudProviderForEntry(entry);
        const existingSet = new Set(Object.keys(diskFiles));
        const rawCatalog = (await invokeCloud(
          'get_unified_catalog',
          { workbenchId: entry.cloud.workbenchId },
          providerPluginId,
        ).catch(() => null)) as Record<string, unknown> | null;
        const hydratedFns = await hydrateMissingWorkbenchFunctions({
          appId,
          workbenchId: entry.cloud.workbenchId,
          providerPluginId,
          existingFilePaths: existingSet,
          ...(Array.isArray(rawCatalog?.functions) ? { catalogFunctions: rawCatalog.functions } : {}),
          writeToStaging: false,
        }).catch(() => ({}));
        const hydratedCols = buildBundledCollectionFilesFromCatalog(
          rawCatalog?.managed_collections,
          entry.cloud.workbenchId,
          existingSet,
        );
        Object.assign(extraFiles, hydratedFns, hydratedCols);

        if (operation.includeSampleData && Array.isArray(rawCatalog?.managed_collections)) {
          for (const rawCol of rawCatalog.managed_collections) {
            if (!rawCol || typeof rawCol !== 'object') continue;
            const col = rawCol as Record<string, unknown>;
            if (col.scope !== 'workbench' || col.owner_workbench_id !== entry.cloud.workbenchId) continue;
            if (typeof col.status === 'string' && col.status !== 'active') continue;
            const key = String(col.key ?? '').trim();
            const slug =
              (typeof col.short_name === 'string' && col.short_name.trim()) ||
              (key.includes('.') ? key.slice(key.indexOf('.') + 1) : key);
            if (!slug || !key || !/^[a-z][a-z0-9_]{0,63}$/i.test(slug)) continue;
            const displayName =
              typeof col.display_name === 'string' && col.display_name.trim() ? col.display_name.trim() : slug;
            try {
              const qRes = (await invokeCloud(
                'edge_command',
                {
                  workbenchId: entry.cloud.workbenchId,
                  command: {
                    type: 'items.query',
                    collection: key,
                    query: { page_size: SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE + 1 },
                  },
                },
                providerPluginId,
              )) as { rows?: Array<Record<string, unknown>> };
              const rows = Array.isArray(qRes?.rows) ? qRes.rows : [];
              if (rows.length === 0) continue;
              const serialized = serializeSampleDataFile({
                storage: 'edge_collection',
                slug,
                displayName,
                rows,
              });
              const bytes = Buffer.byteLength(serialized.content, 'utf8');
              if (totalSampleBytes + bytes <= SEEDAPP_MAX_SAMPLE_DATA_BYTES) {
                totalSampleBytes += bytes;
                extraFiles[`sample-data/${slug}.json`] = serialized.content;
              }
            } catch {
              // Skip unreadable collection sample
            }
          }
        }
      }

      if (operation.includeSampleData) {
        const localSqlite = new WorkbenchSqliteManager(rootDir);
        try {
          const sqliteTables = await localSqlite.listUserTablesWithCounts(appId).catch(() => []);
          for (const st of sqliteTables) {
            if (extraFiles[`sample-data/${st.name}.json`] || !/^[a-z][a-z0-9_]{0,63}$/i.test(st.name)) continue;
            if (st.rowCount <= 0) continue;
            try {
              const qRes = await localSqlite.queryTable(appId, st.name, {
                limit: SEEDAPP_MAX_SAMPLE_ROWS_PER_TABLE + 1,
              });
              if (!qRes.rows.length) continue;
              const serialized = serializeSampleDataFile({
                storage: 'sqlite',
                slug: st.name,
                displayName: st.name,
                rows: qRes.rows,
              });
              const bytes = Buffer.byteLength(serialized.content, 'utf8');
              if (totalSampleBytes + bytes <= SEEDAPP_MAX_SAMPLE_DATA_BYTES) {
                totalSampleBytes += bytes;
                extraFiles[`sample-data/${st.name}.json`] = serialized.content;
              }
            } catch {
              // Skip unreadable sqlite table
            }
          }
        } finally {
          localSqlite.closeAll();
        }
      }

      let overrideFiles: Record<string, string> | undefined;
      if (entry && diskFiles['meta.json']) {
        const syncedMeta = syncThemeInMetaJson(diskFiles['meta.json'], entry.theme);
        if (syncedMeta.changed) {
          overrideFiles = { 'meta.json': syncedMeta.content };
        }
      }
      const prebuiltBundle = await resolveExportPrebuiltBundle(rootDir, appId, diskFiles);
      const packedResult = await packWorkbenchApp({
        sourceDir,
        outputFile: operation.outputFile,
        ...(Object.keys(extraFiles).length > 0 ? { extraFiles } : {}),
        ...(overrideFiles ? { overrideFiles } : {}),
        ...(prebuiltBundle ? { prebuiltBundle } : {}),
      });
      const combinedForSummary: Record<string, string> = {
        ...diskFiles,
        ...extraFiles,
        ...(overrideFiles ?? {}),
      };
      const summary = collectSeedAppManifestSummary(combinedForSummary, packedResult.meta);
      return {
        ...packedResult,
        treeHash: computeWorkbenchTreeHash(diskFiles),
        manifestSummary: summary.templateSummary,
      };
    }
    case 'template.record_published_ref': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      manifest.apps = manifest.apps.map((item) => {
        if (item.id !== appId) return item;
        const nextRefs = { ...(item.publishedTemplates ?? {}) };
        if (operation.ref) {
          nextRefs[operation.target] = operation.ref;
        } else {
          delete nextRefs[operation.target];
        }
        const hasAny = Boolean(nextRefs.local || nextRefs.official);
        return {
          ...item,
          ...(hasAny ? { publishedTemplates: nextRefs } : { publishedTemplates: undefined }),
        };
      });
      await persistWorkbenchManifest(rootDir, manifest);
      return { ok: true };
    }
    case 'template.instantiate_cloud': {
      const targetProviderId = operation.providerPluginId || (await resolveActiveCloudProviderId());
      const res = (await invokeCloud(
        'instantiate_workbench_template',
        {
          templateId: operation.templateId,
          ...(operation.title?.trim() ? { title: operation.title.trim() } : {}),
        },
        targetProviderId,
      )) as {
        workbench: {
          id: string;
          slug: string;
          title: string;
          description: string;
          icon: string | null;
          head_seq: number;
        };
        template: {
          id: string;
          source: 'team' | 'personal';
          title: string;
          version: number;
        };
        files: Record<string, string>;
        web_bundle?: { bundle_js?: string; app_css?: string; bundle_hash?: string } | null;
        seeded_sample_rows?: Record<
          string,
          { slug: string; display_name: string; row_ids: string[] }
        >;
      };

      const prebuiltBundle = toPrebuiltBundle(res.web_bundle);
      const remoteFiles = res.files ?? {};
      if (!Object.keys(remoteFiles).length) {
        throw Object.assign(new Error('该模板暂无可运行的代码快照。'), { code: 'empty_template_snapshot' });
      }

      const manifest = await readWorkbenchManifest(rootDir);
      const targetOrgId =
        activeScopeOrgId ||
        (targetProviderId ? parseOrgPluginInstanceId(targetProviderId)?.organizationId : undefined) ||
        null;
      assertWorkbenchOrgAppQuota(manifest.apps, targetOrgId);

      const rawSlug = res.workbench.slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
      const candidateBase = rawSlug && /^[a-z]/.test(rawSlug) ? rawSlug.slice(0, 34) : `tpl-${res.workbench.id.slice(0, 8)}`;
      let localAppId = candidateBase;
      if (!WORKBENCH_APP_ID_REGEX.test(localAppId) || manifest.apps.some((a) => a.id === localAppId)) {
        localAppId = `wb-${res.workbench.id.slice(0, 8)}-${Date.now().toString(36).slice(-4)}`;
      }
      assertAppId(localAppId);

      const stagingDir = join(rootDir, '.staging', localAppId);
      await rm(stagingDir, { recursive: true, force: true });
      await mkdir(stagingDir, { recursive: true });
      for (const [rel, content] of Object.entries(remoteFiles)) {
        const safeRel = assertSafeRelativeFile(rel);
        let finalContent = content;
        if (safeRel === 'meta.json') {
          try {
            const parsed = JSON.parse(content) as Record<string, unknown>;
            parsed.id = localAppId;
            parsed.name = res.workbench.title;
            if (res.workbench.description) parsed.description = res.workbench.description;
            finalContent = JSON.stringify(parsed, null, 2);
          } catch {
            // Keep original content
          }
        }
        const dest = join(stagingDir, safeRel);
        await mkdir(dirname(dest), { recursive: true });
        await writeFile(dest, finalContent, 'utf8');
      }

      const verified = await runVerifyWorkbenchApp({
        workbenchRoot: rootDir,
        appId: localAppId,
        sourceDir: stagingDir,
        catalog: currentCatalog,
        runTypecheck: false,
        tscBinaryPath: startConfig.tscBinaryPath,
        ...(prebuiltBundle ? { prebuiltBundle } : {}),
      });
      if (!verified.result.ok || !verified.artifacts) {
        await rm(stagingDir, { recursive: true, force: true });
        throw Object.assign(
          new Error(`模板工作台校验未通过：${verified.result.issues.map((i) => i.message).join('; ')}`),
          { code: 'template_verify_failed' },
        );
      }

      const syncedFiles = await readTextFiles(stagingDir);
      const binding: WorkbenchCloudBinding = {
        workbenchId: res.workbench.id,
        dataSpaceId: null,
        role: 'owner',
        permission: 'owner',
        dataAccess: 'read_write',
        headSeq: res.workbench.head_seq,
        isFork: false,
        publishedTreeHash: computeWorkbenchTreeHash(syncedFiles),
        ...(targetProviderId ? { providerPluginId: targetProviderId } : {}),
      };

      await publishArtifacts(localAppId, stagingDir, verified.artifacts, {
        commitMessage: `feat(${localAppId}): created from template "${res.template.title}"`,
        ...(activeScopeOrgId ? { organizationIdOverride: activeScopeOrgId } : {}),
        cloudBinding: binding,
        themeMode: 'prefer-meta',
      });

      const seededCollections: Record<
        string,
        { storage: 'edge_collection' | 'sqlite'; displayName: string; rowIds: Array<string | number> }
      > = {};
      let sampleRowCount = 0;
      for (const [colKey, entry] of Object.entries(res.seeded_sample_rows ?? {})) {
        if (!entry || !Array.isArray(entry.row_ids) || entry.row_ids.length === 0) continue;
        seededCollections[colKey] = {
          storage: 'edge_collection',
          displayName: entry.display_name || entry.slug || colKey,
          rowIds: entry.row_ids,
        };
        sampleRowCount += entry.row_ids.length;
      }

      const updatedManifest = await readWorkbenchManifest(rootDir);
      const nowIso = new Date().toISOString();
      updatedManifest.apps = updatedManifest.apps.map((item) =>
        item.id === localAppId
          ? {
              ...item,
              templateOrigin: {
                templateId: res.template.id,
                source: res.template.source,
                title: res.template.title,
                version: res.template.version,
                instantiatedAt: nowIso,
              },
              ...(sampleRowCount > 0
                ? {
                    sampleSeed: {
                      templateId: res.template.id,
                      templateSource: res.template.source,
                      templateTitle: res.template.title,
                      seededAt: nowIso,
                      collections: seededCollections,
                    },
                  }
                : {}),
            }
          : item,
      );
      await persistWorkbenchManifest(rootDir, updatedManifest);

      return { appId: localAppId, name: res.workbench.title, sampleRowCount };
    }
    case 'template.instantiate_archive': {
      const extractDir = join(rootDir, '.tmp', `tpl-inst-${Date.now()}-${randomUUID().slice(0, 6)}`);
      try {
        const inspected = await inspectSeedAppArchive({
          archivePath: operation.archivePath,
          extractDir,
          workbenchRoot: rootDir,
          catalog: currentCatalog,
        });
        if (!inspected.ok || !inspected.meta) {
          throw new Error(
            `模板包校验未通过：${inspected.issues.map((i) => i.message).join('; ') || '未知错误'}`,
          );
        }

        const manifest = await readWorkbenchManifest(rootDir);
        assertWorkbenchOrgAppQuota(manifest.apps, activeScopeOrgId);

        const desiredBaseName = (operation.title?.trim() || inspected.meta.name || operation.templateTitle).slice(0, 80);
        const sameOrgNames = new Set(
          manifest.apps
            .filter((item) => normalizeWorkbenchOrgScope(item.organizationId) === normalizeWorkbenchOrgScope(activeScopeOrgId))
            .map((item) => item.name.trim().toLowerCase()),
        );
        let finalName = desiredBaseName;
        if (sameOrgNames.has(finalName.toLowerCase())) {
          let idx = 2;
          while (sameOrgNames.has(`${desiredBaseName} (${idx})`.toLowerCase()) && idx < 1000) {
            idx += 1;
          }
          finalName = `${desiredBaseName} (${idx})`.slice(0, 80);
        }

        const candidateBase = inspected.meta.id.slice(0, 34);
        let targetAppId = candidateBase;
        if (!WORKBENCH_APP_ID_REGEX.test(targetAppId) || manifest.apps.some((a) => a.id === targetAppId)) {
          targetAppId = `tpl-${Date.now().toString(36).slice(-5)}${randomUUID().slice(0, 4)}`;
        }
        assertAppId(targetAppId);

        const stagingDir = join(rootDir, '.staging', targetAppId);
        await rm(stagingDir, { recursive: true, force: true });
        await mkdir(stagingDir, { recursive: true });

        const sampleFiles: Array<{ slug: string; raw: string }> = [];
        for (const rel of inspected.files) {
          const raw = await readFile(join(extractDir, rel), 'utf8');
          const sampleMatch = SEEDAPP_SAMPLE_DATA_PATH_RE.exec(rel);
          if (sampleMatch) {
            sampleFiles.push({ slug: sampleMatch[1]!, raw });
            continue;
          }
          const dest = join(stagingDir, rel);
          await mkdir(dirname(dest), { recursive: true });
          await writeFile(dest, raw, 'utf8');
        }

        const metaPath = join(stagingDir, 'meta.json');
        const sanitizedProviders = sanitizeDatasetProvidersForOrg(
          inspected.meta.datasetProviders,
          activeScopeOrgId,
        );
        const nextMeta: Record<string, unknown> = {
          ...inspected.meta,
          id: targetAppId,
          name: finalName,
        };
        if (sanitizedProviders.changed) {
          if (sanitizedProviders.next) {
            nextMeta.datasetProviders = sanitizedProviders.next;
          } else {
            delete nextMeta.datasetProviders;
          }
        }
        await writeFile(metaPath, `${JSON.stringify(nextMeta, null, 2)}\n`, 'utf8');

        let effectivePrebuiltBundle = inspected.prebuiltBundle;
        const stagingCollectionsRoot = join(stagingDir, 'collections');
        if (fs.existsSync(stagingCollectionsRoot)) {
          const stagingCollectionEntries = (
            await readdir(stagingCollectionsRoot, { withFileTypes: true }).catch(() => [])
          ).filter((ent) => ent.isFile() && /^[a-z][a-z0-9_]{0,63}\.json$/i.test(ent.name));
          const collectionTextMap: Record<string, string> = {};
          for (const ent of stagingCollectionEntries) {
            collectionTextMap[`collections/${ent.name}`] = await readFile(
              join(stagingCollectionsRoot, ent.name),
              'utf8',
            );
          }
          const rewrites = extractBundledCollectionRewrites(collectionTextMap);
          if (rewrites.length > 0) {
            const rewritten = await rewriteBundledCollectionRefsInDir(stagingDir, rewrites);
            if (rewritten && effectivePrebuiltBundle) {
              const stagingMetaRaw = await readFile(metaPath, 'utf8').catch(() => undefined);
              if (
                !hasDeclaredMetaDependencies(stagingMetaRaw) ||
                hasInstalledAppNodeModules(rootDir, targetAppId)
              ) {
                effectivePrebuiltBundle = undefined;
              } else {
                const rewrittenJs = rewriteBundledCollectionRefsInText(
                  effectivePrebuiltBundle.bundleJs,
                  rewrites,
                  { quotedOnly: true },
                );
                effectivePrebuiltBundle = {
                  bundleJs: rewrittenJs.content,
                  appCss: effectivePrebuiltBundle.appCss,
                };
              }
            }
          }
        }

        const verified = await runVerifyWorkbenchApp({
          workbenchRoot: rootDir,
          appId: targetAppId,
          sourceDir: stagingDir,
          catalog: currentCatalog,
          runTypecheck: false,
          tscBinaryPath: startConfig.tscBinaryPath,
          ...(effectivePrebuiltBundle ? { prebuiltBundle: effectivePrebuiltBundle } : {}),
        });
        if (!verified.result.ok || !verified.artifacts) {
          await rm(stagingDir, { recursive: true, force: true });
          throw new Error(`模板校验失败：${verified.result.issues.map((i) => i.message).join('; ')}`);
        }

        await publishArtifacts(targetAppId, stagingDir, verified.artifacts, {
          commitMessage: `feat(${targetAppId}): created from template "${operation.templateTitle}"`,
          ...(activeScopeOrgId ? { organizationIdOverride: activeScopeOrgId } : {}),
          themeMode: 'prefer-meta',
        });

        const warnings: string[] = [];
        const seededCollections: Record<
          string,
          { storage: 'edge_collection' | 'sqlite'; displayName: string; rowIds: Array<string | number> }
        > = {};
        let sampleRowCount = 0;

        const collectionsRoot = join(rootDir, 'apps', targetAppId, 'collections');
        const functionsRoot = join(rootDir, 'apps', targetAppId, 'functions');
        const collectionFiles = fs.existsSync(collectionsRoot)
          ? (await readdir(collectionsRoot, { withFileTypes: true }).catch(() => []))
              .filter((ent) => ent.isFile() && /^[a-z][a-z0-9_]{0,63}\.json$/i.test(ent.name))
              .sort((a, b) => a.name.localeCompare(b.name))
          : [];
        const fnDirs = fs.existsSync(functionsRoot)
          ? (await readdir(functionsRoot, { withFileTypes: true }).catch(() => [])).filter(
              (ent) => ent.isDirectory() && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(ent.name),
            )
          : [];

        let syncedWorkbenchId: string | null = null;
        let syncedProviderPluginId: string | undefined;
        const syncedCollectionKeyBySlug = new Map<string, string>();

        if ((collectionFiles.length > 0 || fnDirs.length > 0) && (await isCloudAvailable())) {
          try {
            syncedWorkbenchId = await ensureDraftWorkbench(targetAppId, { throwIfUnavailable: true });
            if (syncedWorkbenchId) {
            const latestManifest = await readWorkbenchManifest(rootDir);
            syncedProviderPluginId = await resolveCloudProviderForEntry(
              latestManifest.apps.find((item) => item.id === targetAppId),
            );
            const shortId = syncedWorkbenchId.replace(/-/g, '').slice(0, 8).toLowerCase();

            for (const colEnt of collectionFiles) {
              const fallbackSlug = colEnt.name.replace(/\.json$/i, '');
              try {
                const rawJson = await readFile(join(collectionsRoot, colEnt.name), 'utf8');
                const parsed = parseBundledCollectionSpec(rawJson, fallbackSlug);
                if (!parsed) continue;
                const syncRes = (await invokeCloud(
                  'sync_collection_schema',
                  { workbenchId: syncedWorkbenchId, name: parsed.slug, spec: parsed.spec },
                  syncedProviderPluginId,
                )) as { collection?: { key?: string } } | null;
                const resolvedKey =
                  typeof syncRes?.collection?.key === 'string' && syncRes.collection.key.trim()
                    ? syncRes.collection.key.trim()
                    : `wb_${shortId}.${parsed.slug}`;
                syncedCollectionKeyBySlug.set(parsed.slug, resolvedKey);
              } catch (err) {
                warnings.push(`collections/${colEnt.name}: ${err instanceof Error ? err.message : String(err)}`);
              }
            }

            for (const fnEnt of fnDirs) {
              const slug = fnEnt.name;
              try {
                const { sourceFiles, meta: fnMeta } = await readLocalFunctionDir(join(functionsRoot, slug));
                if (Object.keys(sourceFiles).length === 0) continue;
                const key = typeof fnMeta.slug === 'string' ? fnMeta.slug : slug;
                await invokeCloud(
                  'upsert_workbench_function',
                  {
                    workbenchId: syncedWorkbenchId,
                    key,
                    spec: {
                      name: typeof fnMeta.name === 'string' ? fnMeta.name : slug,
                      ...(typeof fnMeta.description === 'string' ? { description: fnMeta.description } : {}),
                      ...(typeof fnMeta.entry_file === 'string' ? { entry_file: fnMeta.entry_file } : {}),
                      ...(fnMeta.execution_mode === 'sync' || fnMeta.execution_mode === 'async'
                        ? { execution_mode: fnMeta.execution_mode }
                        : {}),
                      ...(fnMeta.concurrency_mode === 'unlimited' || fnMeta.concurrency_mode === 'single_flight'
                        ? { concurrency_mode: fnMeta.concurrency_mode }
                        : {}),
                      ...(typeof fnMeta.expose_as_agent_tool === 'boolean'
                        ? { expose_as_agent_tool: fnMeta.expose_as_agent_tool }
                        : {}),
                      ...(typeof fnMeta.enabled === 'boolean' ? { enabled: fnMeta.enabled } : {}),
                      source_files: sourceFiles,
                    },
                  },
                  syncedProviderPluginId,
                );
              } catch (err) {
                warnings.push(`functions/${slug}: ${err instanceof Error ? err.message : String(err)}`);
              }
            }
            }
          } catch (err) {
            warnings.push(err instanceof Error ? err.message : String(err));
          }
        }

        // Seed bundled sample-data rows and record exact row IDs for safe one-click clearing
        for (const sf of sampleFiles) {
          const parsedSample = parseSampleDataFile(sf.raw, sf.slug);
          if (!parsedSample || parsedSample.rows.length === 0) continue;

          if (parsedSample.storage === 'edge_collection' && syncedWorkbenchId) {
            const colKey = syncedCollectionKeyBySlug.get(parsedSample.slug);
            if (!colKey) continue;
            const insertedIds: string[] = [];
            for (const row of parsedSample.rows) {
              try {
                const created = (await invokeCloud(
                  'edge_command',
                  {
                    workbenchId: syncedWorkbenchId,
                    command: {
                      type: 'items.create',
                      collection: colKey,
                      item: row,
                    },
                  },
                  syncedProviderPluginId,
                )) as { rows?: Array<Record<string, unknown>>; item?: Record<string, unknown>; id?: string };
                const newId =
                  created?.rows?.[0]?.id ?? created?.item?.id ?? created?.id;
                if (typeof newId === 'string' && newId.trim()) {
                  insertedIds.push(newId.trim());
                }
              } catch {
                // Skip incompatible sample row
              }
            }
            if (insertedIds.length > 0) {
              seededCollections[colKey] = {
                storage: 'edge_collection',
                displayName: parsedSample.displayName || parsedSample.slug,
                rowIds: insertedIds,
              };
              sampleRowCount += insertedIds.length;
            }
          } else if (parsedSample.storage === 'sqlite') {
            const insertedIds: Array<string | number> = [];
            const localSqlite = new WorkbenchSqliteManager(rootDir);
            try {
              for (const row of parsedSample.rows) {
                try {
                  const inserted = await localSqlite.insertRow(targetAppId, parsedSample.slug, row);
                  const newId = inserted.row?.id;
                  if (typeof newId === 'string' || typeof newId === 'number') {
                    insertedIds.push(newId);
                  }
                } catch {
                  // Skip incompatible sample row
                }
              }
            } finally {
              localSqlite.closeAll();
            }
            if (insertedIds.length > 0) {
              seededCollections[parsedSample.slug] = {
                storage: 'sqlite',
                displayName: parsedSample.displayName || parsedSample.slug,
                rowIds: insertedIds,
              };
              sampleRowCount += insertedIds.length;
            }
          }
        }

        const updatedManifest = await readWorkbenchManifest(rootDir);
        const nowIso = new Date().toISOString();
        updatedManifest.apps = updatedManifest.apps.map((item) =>
          item.id === targetAppId
            ? {
                ...item,
                templateOrigin: {
                  templateId: operation.templateId,
                  source: operation.templateSource,
                  title: operation.templateTitle,
                  ...(operation.templateVersion ? { version: operation.templateVersion } : {}),
                  instantiatedAt: nowIso,
                },
                ...(sampleRowCount > 0
                  ? {
                      sampleSeed: {
                        templateId: operation.templateId,
                        templateSource: operation.templateSource,
                        templateTitle: operation.templateTitle,
                        seededAt: nowIso,
                        collections: seededCollections,
                      },
                    }
                  : {}),
              }
            : item,
        );
        await persistWorkbenchManifest(rootDir, updatedManifest);

        return {
          appId: targetAppId,
          name: finalName,
          sampleRowCount,
          ...(warnings.length > 0 ? { warnings } : {}),
        };
      } finally {
        await rm(extractDir, { recursive: true, force: true }).catch(() => undefined);
      }
    }
    case 'template.clear_sample_data': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry?.sampleSeed) {
        return { ok: true, deletedCount: 0 };
      }
      const edgeCollectionsToClear: Record<string, string[]> = {};
      let deletedCount = 0;

      for (const [colKey, meta] of Object.entries(entry.sampleSeed.collections ?? {})) {
        if (!meta?.rowIds?.length) continue;
        if (meta.storage === 'edge_collection') {
          edgeCollectionsToClear[colKey] = meta.rowIds.map(String);
        } else if (meta.storage === 'sqlite') {
          const localSqlite = new WorkbenchSqliteManager(rootDir);
          try {
            deletedCount += await localSqlite.deleteRowsByIds(appId, colKey, meta.rowIds);
          } finally {
            localSqlite.closeAll();
          }
        }
      }

      if (Object.keys(edgeCollectionsToClear).length > 0 && entry.cloud?.workbenchId) {
        const providerPluginId = await resolveCloudProviderForEntry(entry);
        const res = (await invokeCloud(
          'clear_workbench_sample_data',
          {
            workbenchId: entry.cloud.workbenchId,
            collections: edgeCollectionsToClear,
          },
          providerPluginId,
        )) as { deleted_count?: number } | null;
        deletedCount += Number(res?.deleted_count ?? 0);
      }

      manifest.apps = manifest.apps.map((item) =>
        item.id === appId ? { ...item, sampleSeed: undefined, updatedAt: new Date().toISOString() } : item,
      );
      await persistWorkbenchManifest(rootDir, manifest);
      return { ok: true, deletedCount };
    }
    case 'template.dismiss_sample_banner': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      manifest.apps = manifest.apps.map((item) =>
        item.id === appId && item.sampleSeed
          ? {
              ...item,
              sampleSeed: {
                ...item.sampleSeed,
                dismissed: true,
              },
            }
          : item,
      );
      await persistWorkbenchManifest(rootDir, manifest);
      return { ok: true };
    }
    case 'dev.open_workspace': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      const entry = manifest.apps.find((item) => item.id === appId);
      if (!entry) {
        throw Object.assign(new Error(`Workbench app not found: ${appId}`), { code: 'app_not_found' });
      }
      const runtimeDir = join(rootDir, '_runtime');
      if (!fs.existsSync(join(runtimeDir, 'workbench-sdk.d.ts'))) {
        await bootstrapWorkbench({ rootDir, catalog: currentCatalog });
      }
      const stagingDir = await ensureStaging(appId);
      const tsconfigPath = join(runtimeDir, 'tsconfig.workbench.json');
      const tsconfigContent = `${JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'Bundler',
            jsx: 'react-jsx',
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            baseUrl: '.',
            paths: {
              '@workbench/sdk': ['./workbench-sdk.d.ts'],
              '@motus-ai/edge-function-sdk': ['./workbench-sdk.d.ts'],
              '@workbench/ui': ['./workbench-ui.d.ts'],
              react: ['./workbench-react.d.ts'],
              'react-dom': ['./workbench-react.d.ts'],
            },
          },
          include: ['../.staging/**/*', './*.d.ts'],
        },
        null,
        2,
      )}\n`;
      const existingTsconfig = await readFile(tsconfigPath, 'utf8').catch(() => null);
      if (existingTsconfig !== tsconfigContent) {
        await writeFile(tsconfigPath, tsconfigContent, 'utf8');
      }

      let edgeCatalog: Record<string, unknown> | null | undefined;
      if (await isCloudAvailable()) {
        const entryProviderId = await resolveCloudProviderForEntry(entry);
        const rawCatalog = (await invokeCloud(
          'get_unified_catalog',
          entry.cloud?.workbenchId ? { workbenchId: entry.cloud.workbenchId } : {},
          entryProviderId,
        ).catch(() => null)) as Record<string, unknown> | null;
        if (rawCatalog && typeof rawCatalog === 'object') {
          const rawFns = Array.isArray(rawCatalog.functions) ? rawCatalog.functions : [];
          edgeCatalog = {
            managed_collections: Array.isArray(rawCatalog.managed_collections)
              ? rawCatalog.managed_collections
              : [],
            functions: rawFns,
            catalog_functions: Array.isArray(rawCatalog.catalog_functions)
              ? rawCatalog.catalog_functions
              : [],
          };
          if (entry.cloud?.workbenchId && rawFns.length > 0) {
            const initialStagingFiles = await readTextFiles(stagingDir);
            await hydrateMissingWorkbenchFunctions({
              appId,
              workbenchId: entry.cloud.workbenchId,
              providerPluginId: entryProviderId,
              existingFilePaths: new Set(Object.keys(initialStagingFiles)),
              catalogFunctions: rawFns,
              writeToStaging: true,
            }).catch(() => undefined);
          }
        }
      }

      const enableWatch = operation.watch !== false;
      if (enableWatch) {
        devWorkspaceWatcher.watch(appId, stagingDir, (changedAppId) => {
          void compileAndCacheStagingPreview(changedAppId)
            .then(({ bundle }) => {
              if (bundle) {
                emit({ type: 'bundle.staging_preview', bundle });
                upsertExternalDebugSession({
                  appId: changedAppId,
                  watching: true,
                  bundleHash: bundle.bundleHash,
                });
              }
            })
            .catch(() => undefined);
        });
      }

      const { bundle: preview, issues: previewIssues } = await compileAndCacheStagingPreview(appId).catch(() => ({
        bundle: null,
        issues: [],
      }));
      upsertExternalDebugSession({
        appId,
        source: operation.source,
        watching: enableWatch,
        bundleHash: preview?.bundleHash,
      });
      if (preview) {
        emit({ type: 'bundle.staging_preview', bundle: preview });
      }

      const publishedDir = join(rootDir, 'apps', appId);
      const publishedFiles = await readTextFiles(publishedDir);
      const stagingFiles = await readTextFiles(stagingDir);
      const fileList = Array.from(new Set([...Object.keys(publishedFiles), ...Object.keys(stagingFiles)])).sort();
      const fileStats = Object.fromEntries(
        fileList.map((rel) => {
          const effectiveContent = rel in stagingFiles ? (stagingFiles[rel] ?? '') : (publishedFiles[rel] ?? '');
          return [
            rel,
            {
              ...countTextFileStats(effectiveContent),
              staged: stagingFiles[rel] !== publishedFiles[rel],
            },
          ];
        }),
      );
      let meta: Record<string, unknown> | null = null;
      const metaRaw = stagingFiles['meta.json'] ?? publishedFiles['meta.json'];
      if (metaRaw) {
        try {
          meta = JSON.parse(metaRaw) as Record<string, unknown>;
        } catch {
          meta = null;
        }
      }

      return {
        appId,
        name: entry.name,
        stagingDir,
        publishedDir,
        runtimeDir,
        tsconfigPath,
        agentsMdPath: join(rootDir, 'AGENTS.md'),
        watching: enableWatch,
        previewReady: Boolean(preview),
        ...(previewIssues.length ? { previewIssues } : {}),
        meta,
        fileList,
        fileStats,
        ...(edgeCatalog !== undefined ? { edgeCatalog } : {}),
        ...(lastRuntimeErrors.get(appId) ? { lastRuntimeError: lastRuntimeErrors.get(appId) } : {}),
      };
    }
    case 'dev.preview_staging': {
      const appId = assertAppId(operation.appId);
      const manifest = await readWorkbenchManifest(rootDir);
      if (!manifest.apps.some((item) => item.id === appId)) {
        throw Object.assign(new Error(`Workbench app not found: ${appId}`), { code: 'app_not_found' });
      }
      await ensureStaging(appId);
      const { bundle: preview, issues: previewIssues } = await compileAndCacheStagingPreview(appId);
      upsertExternalDebugSession({
        appId,
        source: operation.source,
        watching: devWorkspaceWatcher.listWatchedAppIds().includes(appId),
        bundleHash: preview?.bundleHash,
      });
      if (preview) {
        emit({ type: 'bundle.staging_preview', bundle: preview });
      }
      return {
        appId,
        previewReady: Boolean(preview),
        ...(preview ? { previewBundleHash: preview.bundleHash } : {}),
        ...(previewIssues.length ? { previewIssues } : {}),
      };
    }
    case 'dev.close_workspace': {
      if (operation.appId) {
        const appId = assertAppId(operation.appId);
        devWorkspaceWatcher.unwatch(appId);
        clearExternalDebugSession(appId);
      } else {
        devWorkspaceWatcher.closeAll();
        clearExternalDebugSession();
      }
      return {
        ok: true,
        watchedAppIds: devWorkspaceWatcher.listWatchedAppIds(),
      };
    }
  }
}

async function handleCommand(command: WorkbenchRuntimeCommand) {
  if (command.type === 'host.result') {
    const pending = pendingHost.get(command.requestId);
    if (!pending) return;
    pendingHost.delete(command.requestId);
    if (command.ok) pending.resolve(command.result);
    else {
      pending.reject(
        Object.assign(new Error(command.error || 'Host service failed.'), {
          code: command.errorCode || 'host_service_failed',
        }),
      );
    }
    return;
  }
  if (command.type === 'start') {
    await startRuntime(command.config);
    return;
  }
  if (command.type === 'call') {
    try {
      const result = await executeOperation(command.operation);
      emit({ type: 'result', requestId: command.requestId, ok: true, result });
    } catch (error) {
      emit({
        type: 'result',
        requestId: command.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        errorCode:
          error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
            ? error.code
            : 'workbench_runtime_error',
      });
    }
    return;
  }
  if (command.type === 'stop') {
    devWorkspaceWatcher.closeAll();
    clearExternalDebugSession();
    process.exit(0);
  }
}

parentPort.on('message', (event) => {
  void handleCommand(event.data as WorkbenchRuntimeCommand).catch((error) => {
    reportDiagnostic('workbench_runtime.command_failed', error);
  });
});

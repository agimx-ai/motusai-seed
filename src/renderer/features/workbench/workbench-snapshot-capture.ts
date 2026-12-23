import type { WorkbenchBridgeRequest } from '@motus-ai/seed-sdk/workbench/contracts';
import type {
  WorkbenchPublishedBundle,
  WorkbenchRuntimeOperation,
  WorkbenchWebSnapshotBinaryAsset,
  WorkbenchWebSnapshotPayload,
} from '../../../shared/workbench';

const MAX_ROWS_PER_SOURCE = 2_000;
const FETCH_PAGE_SIZE = 500;
const MAX_SINGLE_BINARY_BYTES = 1 * 1024 * 1024; // 1 MiB per file/asset
const MAX_TOTAL_BINARY_BYTES = 4 * 1024 * 1024; // 4 MiB total binary cache
const MAX_RPC_CACHE_ENTRIES = 60;
const MAX_RPC_CACHE_ENTRY_BYTES = 512 * 1024;
const MAX_SNAPSHOT_PAYLOAD_BYTES = 11_800_000; // Leave headroom under Edge's 12 MiB cap

let cachedSandboxBaseCss: string | null = null;

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const v = (value as Record<string, unknown>)[key];
    if (v !== undefined) {
      out[key] = canonicalizeValue(v);
    }
  }
  return out;
}

export function buildSnapshotRpcCacheKey(request: Record<string, unknown>): string {
  return JSON.stringify(canonicalizeValue(request));
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function sanitizeCurrentUser(raw: unknown): Record<string, unknown> | null {
  if (!isPlainRecord(raw)) return null;
  const out: Record<string, unknown> = {};
  for (const key of ['id', 'displayName', 'username', 'role', 'department', 'source'] as const) {
    if (typeof raw[key] === 'string' && raw[key]) {
      out[key] = raw[key];
    }
  }
  if (isPlainRecord(raw.organization)) {
    const org: Record<string, unknown> = {};
    if (typeof raw.organization.id === 'string') org.id = raw.organization.id;
    if (typeof raw.organization.name === 'string') org.name = raw.organization.name;
    if (Object.keys(org).length > 0) out.organization = org;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function mergeObservedRows(
  target: Map<string, Record<string, unknown>>,
  fallbackList: Array<Record<string, unknown>>,
  rows: unknown,
) {
  if (!Array.isArray(rows)) return;
  for (const row of rows) {
    if (!isPlainRecord(row)) continue;
    const rawId = row.id;
    if (typeof rawId === 'string' || typeof rawId === 'number') {
      const idKey = String(rawId);
      if (target.size < MAX_ROWS_PER_SOURCE || target.has(idKey)) {
        target.set(idKey, row);
      }
    } else if (fallbackList.length < MAX_ROWS_PER_SOURCE) {
      fallbackList.push(row);
    }
  }
}

export async function loadWorkbenchSandboxBaseCss(): Promise<string> {
  if (cachedSandboxBaseCss !== null) return cachedSandboxBaseCss;
  if (typeof fetch !== 'function') return '';
  try {
    const res = await fetch('seed-workbench://sandbox/runtime/base.css', { cache: 'no-store' });
    if (!res.ok) return '';
    const text = await res.text();
    if (text && text.trim()) {
      cachedSandboxBaseCss = text;
      return text;
    }
  } catch {
    // Non-Electron test environments may not register seed-workbench://
  }
  return '';
}

export class WorkbenchSnapshotTracker {
  readonly collections = new Set<string>();
  readonly collectionKinds = new Map<string, 'managed_collection' | 'external_dataset'>();
  readonly observedCollectionRowsById = new Map<string, Map<string, Record<string, unknown>>>();
  readonly observedCollectionRowsFallback = new Map<string, Array<Record<string, unknown>>>();

  readonly datasets = new Set<string>();
  readonly datasetCachePolicies = new Map<string, { kind: 'no_store' | 'ttl' | 'allow_local'; ttl_seconds?: number }>();
  readonly observedDatasetRowsById = new Map<string, Map<string, Record<string, unknown>>>();
  readonly observedDatasetRowsFallback = new Map<string, Array<Record<string, unknown>>>();

  readonly dbTables = new Set<string>();
  readonly observedDbRowsById = new Map<string, Map<string, Record<string, unknown>>>();
  readonly observedDbRowsFallback = new Map<string, Array<Record<string, unknown>>>();

  readonly kv = new Map<string, unknown>();

  readonly cloudCollections = new Set<string>();
  readonly observedCloudCollections = new Map<
    string,
    { space_id?: string; revision?: number; records: Array<Record<string, unknown>> }
  >();

  catalog: unknown = undefined;
  functions: unknown = undefined;
  currentUser: Record<string, unknown> | null | undefined = undefined;
  orgDirectory: Record<string, unknown> | null | undefined = undefined;

  readonly files = new Map<string, WorkbenchWebSnapshotBinaryAsset>();
  readonly datasetAssets = new Map<string, WorkbenchWebSnapshotBinaryAsset>();
  private totalBinaryBytes = 0;

  readonly rpcCache = new Map<string, unknown>();

  clear(): void {
    this.collections.clear();
    this.collectionKinds.clear();
    this.observedCollectionRowsById.clear();
    this.observedCollectionRowsFallback.clear();
    this.datasets.clear();
    this.datasetCachePolicies.clear();
    this.observedDatasetRowsById.clear();
    this.observedDatasetRowsFallback.clear();
    this.dbTables.clear();
    this.observedDbRowsById.clear();
    this.observedDbRowsFallback.clear();
    this.kv.clear();
    this.cloudCollections.clear();
    this.observedCloudCollections.clear();
    this.catalog = undefined;
    this.functions = undefined;
    this.currentUser = undefined;
    this.orgDirectory = undefined;
    this.files.clear();
    this.datasetAssets.clear();
    this.totalBinaryBytes = 0;
    this.rpcCache.clear();
  }

  private putRpcCache(request: Record<string, unknown>, value: unknown): void {
    try {
      const serialized = JSON.stringify(value);
      if (!serialized || serialized.length > MAX_RPC_CACHE_ENTRY_BYTES) return;
      const key = buildSnapshotRpcCacheKey(request);
      if (this.rpcCache.has(key)) {
        this.rpcCache.delete(key);
      } else if (this.rpcCache.size >= MAX_RPC_CACHE_ENTRIES) {
        const oldest = this.rpcCache.keys().next().value;
        if (oldest !== undefined) this.rpcCache.delete(oldest);
      }
      this.rpcCache.set(key, JSON.parse(serialized));
    } catch {
      // Skip non-JSON-serializable results
    }
  }

  private putBinaryAsset(
    target: Map<string, WorkbenchWebSnapshotBinaryAsset>,
    key: string,
    asset: WorkbenchWebSnapshotBinaryAsset,
  ): void {
    const size = asset.size || asset.data_base64.length;
    if (size > MAX_SINGLE_BINARY_BYTES) return;
    const prev = target.get(key);
    const prevSize = prev ? prev.size || prev.data_base64.length : 0;
    if (this.totalBinaryBytes - prevSize + size > MAX_TOTAL_BINARY_BYTES) return;
    target.set(key, asset);
    this.totalBinaryBytes = this.totalBinaryBytes - prevSize + size;
  }

  recordRpcSuccess(
    req: WorkbenchBridgeRequest,
    result: unknown,
    binaryAsset?: WorkbenchWebSnapshotBinaryAsset,
  ): void {
    switch (req.type) {
      case 'edge.command': {
        const cmd = req.command as Record<string, unknown> | undefined;
        if (!cmd || typeof cmd.type !== 'string') return;
        const collection = typeof cmd.collection === 'string' ? cmd.collection.trim() : '';

        if (cmd.type === 'items.query' && collection) {
          this.collections.add(collection);
          if (isPlainRecord(result)) {
            if (result.kind === 'managed_collection' || result.kind === 'external_dataset') {
              this.collectionKinds.set(collection, result.kind);
            }
            const byId = this.observedCollectionRowsById.get(collection) ?? new Map();
            const fallback = this.observedCollectionRowsFallback.get(collection) ?? [];
            this.observedCollectionRowsById.set(collection, byId);
            this.observedCollectionRowsFallback.set(collection, fallback);
            mergeObservedRows(byId, fallback, result.rows);
            this.putRpcCache(req as unknown as Record<string, unknown>, result);
          }
        } else if (cmd.type === 'items.get' && collection) {
          this.collections.add(collection);
          if (isPlainRecord(result)) {
            const byId = this.observedCollectionRowsById.get(collection) ?? new Map();
            const fallback = this.observedCollectionRowsFallback.get(collection) ?? [];
            this.observedCollectionRowsById.set(collection, byId);
            this.observedCollectionRowsFallback.set(collection, fallback);
            mergeObservedRows(byId, fallback, [result]);
            this.putRpcCache(req as unknown as Record<string, unknown>, result);
          }
        } else if (
          (cmd.type === 'items.create' ||
            cmd.type === 'items.update' ||
            cmd.type === 'items.upsert_many' ||
            cmd.type === 'items.delete') &&
          collection
        ) {
          this.collections.add(collection);
        } else if (cmd.type === 'schema.catalog') {
          this.catalog = result;
        } else if (cmd.type === 'functions.list') {
          this.functions = result;
        } else if (cmd.type === 'files.read' && typeof cmd.fileId === 'string' && cmd.fileId.trim() && binaryAsset) {
          this.putBinaryAsset(this.files, cmd.fileId.trim(), binaryAsset);
        }
        return;
      }

      case 'dataset.query': {
        const datasetId = typeof req.datasetId === 'string' ? req.datasetId.trim() : '';
        if (!datasetId) return;
        this.datasets.add(datasetId);
        if (isPlainRecord(result)) {
          if (
            isPlainRecord(result.cache_policy) &&
            (result.cache_policy.kind === 'no_store' ||
              result.cache_policy.kind === 'ttl' ||
              result.cache_policy.kind === 'allow_local')
          ) {
            this.datasetCachePolicies.set(datasetId, {
              kind: result.cache_policy.kind,
              ...(typeof result.cache_policy.ttl_seconds === 'number'
                ? { ttl_seconds: result.cache_policy.ttl_seconds }
                : {}),
            });
          }
          const byId = this.observedDatasetRowsById.get(datasetId) ?? new Map();
          const fallback = this.observedDatasetRowsFallback.get(datasetId) ?? [];
          this.observedDatasetRowsById.set(datasetId, byId);
          this.observedDatasetRowsFallback.set(datasetId, fallback);
          mergeObservedRows(byId, fallback, result.rows);
          this.putRpcCache(req as unknown as Record<string, unknown>, result);
        }
        return;
      }

      case 'dataset.asset.read': {
        if (!binaryAsset) return;
        const key = `${String(req.datasetId).trim()}::${String(req.recordId).trim()}::${String(req.field).trim()}`;
        this.putBinaryAsset(this.datasetAssets, key, binaryAsset);
        return;
      }

      case 'db.query': {
        const table = typeof req.table === 'string' ? req.table.trim() : '';
        if (!table) return;
        this.dbTables.add(table);
        if (isPlainRecord(result)) {
          const byId = this.observedDbRowsById.get(table) ?? new Map();
          const fallback = this.observedDbRowsFallback.get(table) ?? [];
          this.observedDbRowsById.set(table, byId);
          this.observedDbRowsFallback.set(table, fallback);
          mergeObservedRows(byId, fallback, result.rows);
        }
        return;
      }

      case 'db.insert':
      case 'db.update':
      case 'db.delete': {
        const table = typeof req.table === 'string' ? req.table.trim() : '';
        if (table) this.dbTables.add(table);
        return;
      }

      case 'kv.get': {
        if (typeof req.key === 'string' && isPlainRecord(result) && result.found) {
          this.kv.set(req.key, result.value);
        }
        return;
      }

      case 'kv.set': {
        if (typeof req.key === 'string') {
          this.kv.set(req.key, req.value);
        }
        return;
      }

      case 'cloud.data.list': {
        const collection = typeof req.collection === 'string' ? req.collection.trim() : '';
        if (!collection) return;
        this.cloudCollections.add(collection);
        if (isPlainRecord(result) && Array.isArray(result.records)) {
          this.observedCloudCollections.set(collection, {
            ...(typeof result.space_id === 'string' ? { space_id: result.space_id } : {}),
            ...(typeof result.revision === 'number' ? { revision: result.revision } : {}),
            records: result.records.filter(isPlainRecord).slice(0, MAX_ROWS_PER_SOURCE),
          });
        }
        return;
      }

      case 'cloud.data.upsert':
      case 'cloud.data.delete': {
        const collection = typeof req.collection === 'string' ? req.collection.trim() : '';
        if (collection) this.cloudCollections.add(collection);
        return;
      }

      case 'user.current': {
        this.currentUser = sanitizeCurrentUser(result);
        return;
      }

      case 'org.directory': {
        this.orgDirectory = isPlainRecord(result) ? result : null;
        return;
      }

      default:
        return;
    }
  }

  getObservedCollectionRows(collection: string): Array<Record<string, unknown>> {
    const byId = this.observedCollectionRowsById.get(collection);
    const fallback = this.observedCollectionRowsFallback.get(collection) ?? [];
    return [...(byId ? Array.from(byId.values()) : []), ...fallback].slice(0, MAX_ROWS_PER_SOURCE);
  }

  getObservedDatasetRows(datasetId: string): Array<Record<string, unknown>> {
    const byId = this.observedDatasetRowsById.get(datasetId);
    const fallback = this.observedDatasetRowsFallback.get(datasetId) ?? [];
    return [...(byId ? Array.from(byId.values()) : []), ...fallback].slice(0, MAX_ROWS_PER_SOURCE);
  }

  getObservedDbRows(table: string): Array<Record<string, unknown>> {
    const byId = this.observedDbRowsById.get(table);
    const fallback = this.observedDbRowsFallback.get(table) ?? [];
    return [...(byId ? Array.from(byId.values()) : []), ...fallback].slice(0, MAX_ROWS_PER_SOURCE);
  }
}

async function fetchFullCollectionRows(
  appId: string,
  collection: string,
  workbenchCall: (op: WorkbenchRuntimeOperation) => Promise<unknown>,
): Promise<{
  kind?: 'managed_collection' | 'external_dataset';
  rows: Array<Record<string, unknown>>;
  total: number | null;
  truncated: boolean;
  fetched_at: string;
} | null> {
  const rows: Array<Record<string, unknown>> = [];
  let kind: 'managed_collection' | 'external_dataset' | undefined;
  let total: number | null = null;
  let fetchedAt = new Date().toISOString();
  let page = 1;
  let cursor: string | undefined;
  let truncated = false;

  while (rows.length < MAX_ROWS_PER_SOURCE && page <= 10) {
    const raw = await workbenchCall({
      type: 'edge.command',
      appId,
      command: {
        type: 'items.query',
        collection,
        query: {
          page,
          page_size: FETCH_PAGE_SIZE,
          include_total: true,
          ...(cursor ? { cursor } : {}),
        },
      },
    });
    if (!isPlainRecord(raw) || !Array.isArray(raw.rows)) break;
    if (raw.kind === 'managed_collection' || raw.kind === 'external_dataset') {
      kind = raw.kind;
    }
    if (typeof raw.total === 'number' && Number.isFinite(raw.total)) {
      total = raw.total;
    }
    if (typeof raw.fetched_at === 'string' && raw.fetched_at) {
      fetchedAt = raw.fetched_at;
    }
    const batch = raw.rows.filter(isPlainRecord);
    const remaining = MAX_ROWS_PER_SOURCE - rows.length;
    rows.push(...batch.slice(0, remaining));

    const hasMore = Boolean(raw.has_more);
    if (!hasMore || batch.length === 0) break;
    if (rows.length >= MAX_ROWS_PER_SOURCE) {
      truncated = true;
      break;
    }
    cursor = typeof raw.next_cursor === 'string' && raw.next_cursor ? raw.next_cursor : undefined;
    page += 1;
  }

  return {
    ...(kind ? { kind } : {}),
    rows,
    total: total ?? rows.length,
    truncated,
    fetched_at: fetchedAt,
  };
}

async function fetchFullDatasetRows(
  appId: string,
  datasetId: string,
  workbenchCall: (op: WorkbenchRuntimeOperation) => Promise<unknown>,
): Promise<{
  rows: Array<Record<string, unknown>>;
  total: number | null;
  truncated: boolean;
  fetched_at: string;
  cache_policy?: { kind: 'no_store' | 'ttl' | 'allow_local'; ttl_seconds?: number };
} | null> {
  const rows: Array<Record<string, unknown>> = [];
  let total: number | null = null;
  let fetchedAt = new Date().toISOString();
  let cachePolicy: { kind: 'no_store' | 'ttl' | 'allow_local'; ttl_seconds?: number } | undefined;
  let page = 1;
  let truncated = false;

  while (rows.length < MAX_ROWS_PER_SOURCE && page <= 10) {
    const raw = await workbenchCall({
      type: 'dataset.query',
      appId,
      datasetId,
      query: {
        page,
        page_size: FETCH_PAGE_SIZE,
      },
    });
    if (!isPlainRecord(raw) || !Array.isArray(raw.rows)) break;
    if (typeof raw.total === 'number' && Number.isFinite(raw.total)) {
      total = raw.total;
    }
    if (typeof raw.fetched_at === 'string' && raw.fetched_at) {
      fetchedAt = raw.fetched_at;
    }
    if (
      isPlainRecord(raw.cache_policy) &&
      (raw.cache_policy.kind === 'no_store' ||
        raw.cache_policy.kind === 'ttl' ||
        raw.cache_policy.kind === 'allow_local')
    ) {
      cachePolicy = {
        kind: raw.cache_policy.kind,
        ...(typeof raw.cache_policy.ttl_seconds === 'number'
          ? { ttl_seconds: raw.cache_policy.ttl_seconds }
          : {}),
      };
    }
    const batch = raw.rows.filter(isPlainRecord);
    const remaining = MAX_ROWS_PER_SOURCE - rows.length;
    rows.push(...batch.slice(0, remaining));

    const hasMore =
      typeof raw.has_more === 'boolean'
        ? raw.has_more
        : total !== null
          ? rows.length < total
          : batch.length >= FETCH_PAGE_SIZE;
    if (!hasMore || batch.length === 0) break;
    if (rows.length >= MAX_ROWS_PER_SOURCE) {
      truncated = true;
      break;
    }
    page += 1;
  }

  return {
    rows,
    total: total ?? rows.length,
    truncated,
    fetched_at: fetchedAt,
    ...(cachePolicy ? { cache_policy: cachePolicy } : {}),
  };
}

export async function buildInteractiveWebSnapshot(options: {
  appId: string;
  bundle: WorkbenchPublishedBundle;
  tracker: WorkbenchSnapshotTracker;
  style: {
    theme: 'light' | 'dark';
    locale?: string;
    baseCss?: string;
    themeCss?: string;
    tokens?: Record<string, string>;
    localPrefs?: Record<string, string>;
  };
  workbenchCall: (op: WorkbenchRuntimeOperation) => Promise<unknown>;
}): Promise<{ payload: WorkbenchWebSnapshotPayload; theme: 'light' | 'dark' }> {
  const { appId, bundle, tracker, style, workbenchCall } = options;
  const capturedAt = new Date().toISOString();

  const collectionsData: NonNullable<WorkbenchWebSnapshotPayload['data']['collections']> = {};
  const datasetsData: NonNullable<WorkbenchWebSnapshotPayload['data']['datasets']> = {};
  const dbTablesData: NonNullable<WorkbenchWebSnapshotPayload['data']['db_tables']> = {};
  const cloudCollectionsData: NonNullable<WorkbenchWebSnapshotPayload['data']['cloud_collections']> = {};

  await Promise.all([
    ...Array.from(tracker.collections).map(async (collection) => {
      try {
        const fetched = await fetchFullCollectionRows(appId, collection, workbenchCall);
        if (fetched) {
          collectionsData[collection] = fetched;
          return;
        }
      } catch {
        // Fallback to observed rows if unfiltered full scan fails (e.g. mandatory filter)
      }
      const fallbackRows = tracker.getObservedCollectionRows(collection);
      collectionsData[collection] = {
        ...(tracker.collectionKinds.has(collection) ? { kind: tracker.collectionKinds.get(collection) } : {}),
        rows: fallbackRows,
        total: fallbackRows.length,
        fetched_at: capturedAt,
      };
    }),
    ...Array.from(tracker.datasets).map(async (datasetId) => {
      try {
        const fetched = await fetchFullDatasetRows(appId, datasetId, workbenchCall);
        if (fetched) {
          datasetsData[datasetId] = fetched;
          return;
        }
      } catch {
        // Fallback to observed rows
      }
      const fallbackRows = tracker.getObservedDatasetRows(datasetId);
      const cachedPolicy = tracker.datasetCachePolicies.get(datasetId);
      datasetsData[datasetId] = {
        rows: fallbackRows,
        total: fallbackRows.length,
        fetched_at: capturedAt,
        ...(cachedPolicy ? { cache_policy: cachedPolicy } : {}),
      };
    }),
    ...Array.from(tracker.dbTables).map(async (table) => {
      try {
        const raw = await workbenchCall({
          type: 'db.query',
          appId,
          table,
          limit: MAX_ROWS_PER_SOURCE,
        });
        if (isPlainRecord(raw) && Array.isArray(raw.rows)) {
          dbTablesData[table] = raw.rows.filter(isPlainRecord).slice(0, MAX_ROWS_PER_SOURCE);
          return;
        }
      } catch {
        // Fallback to observed rows
      }
      dbTablesData[table] = tracker.getObservedDbRows(table);
    }),
    ...Array.from(tracker.cloudCollections).map(async (collection) => {
      try {
        const raw = await workbenchCall({
          type: 'cloud.data.list',
          appId,
          collection,
          limit: MAX_ROWS_PER_SOURCE,
        });
        if (isPlainRecord(raw) && Array.isArray(raw.records)) {
          cloudCollectionsData[collection] = {
            ...(typeof raw.space_id === 'string' ? { space_id: raw.space_id } : {}),
            ...(typeof raw.revision === 'number' ? { revision: raw.revision } : {}),
            records: raw.records.filter(isPlainRecord).slice(0, MAX_ROWS_PER_SOURCE),
          };
          return;
        }
      } catch {
        // Fallback to observed cloud records
      }
      const observed = tracker.observedCloudCollections.get(collection);
      if (observed) {
        cloudCollectionsData[collection] = observed;
      }
    }),
  ]);

  const data: WorkbenchWebSnapshotPayload['data'] = {};
  if (Object.keys(collectionsData).length > 0) data.collections = collectionsData;
  if (Object.keys(datasetsData).length > 0) data.datasets = datasetsData;
  if (Object.keys(dbTablesData).length > 0) data.db_tables = dbTablesData;
  if (tracker.kv.size > 0) data.kv = Object.fromEntries(tracker.kv.entries());
  if (Object.keys(cloudCollectionsData).length > 0) data.cloud_collections = cloudCollectionsData;
  if (tracker.catalog !== undefined) data.catalog = tracker.catalog;
  if (tracker.functions !== undefined) data.functions = tracker.functions;
  if (tracker.currentUser !== undefined) data.current_user = tracker.currentUser;
  if (tracker.orgDirectory !== undefined) data.org_directory = tracker.orgDirectory;
  if (tracker.files.size > 0) data.files = Object.fromEntries(tracker.files.entries());
  if (tracker.datasetAssets.size > 0) data.dataset_assets = Object.fromEntries(tracker.datasetAssets.entries());
  if (tracker.rpcCache.size > 0) data.rpc_cache = Object.fromEntries(tracker.rpcCache.entries());

  const payload: WorkbenchWebSnapshotPayload = {
    version: 1,
    captured_at: capturedAt,
    bundle: {
      bundle_js: bundle.bundleJs,
      app_css: bundle.appCss,
      bundle_hash: bundle.bundleHash,
    },
    style: {
      theme: style.theme,
      ...(style.locale ? { locale: style.locale } : {}),
      ...(style.baseCss ? { base_css: style.baseCss } : {}),
      ...(style.themeCss ? { theme_css: style.themeCss } : {}),
      ...(style.tokens && Object.keys(style.tokens).length > 0 ? { tokens: style.tokens } : {}),
      ...(style.localPrefs && Object.keys(style.localPrefs).length > 0 ? { local_prefs: style.localPrefs } : {}),
    },
    data,
  };

  const measureBytes = () => new TextEncoder().encode(JSON.stringify(payload)).length;
  if (measureBytes() > MAX_SNAPSHOT_PAYLOAD_BYTES) {
    delete payload.data.files;
    delete payload.data.dataset_assets;
  }
  if (measureBytes() > MAX_SNAPSHOT_PAYLOAD_BYTES) {
    delete payload.data.rpc_cache;
  }
  if (measureBytes() > MAX_SNAPSHOT_PAYLOAD_BYTES) {
    throw new Error('快照数据体积超过 12MB 上限，请精简数据量后重试。');
  }

  return { payload, theme: style.theme };
}

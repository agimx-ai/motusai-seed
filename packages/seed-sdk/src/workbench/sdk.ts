import {
  getUiLocale,
  normalizeUiLocale,
  onUiLocaleChange,
  SEED_WORKBENCH_LOCALE_EVENT,
  useUiLocale,
} from '../react/i18n/index.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CloudDataListResult,
  CloudDataRecord,
  DatasetAssetResult,
  DatasetAssetWireResult,
  DatasetQuery,
  DatasetQueryResult,
  WorkbenchBridgeRequest,
  WorkbenchCopilotActionDescriptor,
  WorkbenchDataInvalidationEvent,
} from './contracts.js';

export type WorkbenchBridgeTransport = (request: WorkbenchBridgeRequest) => Promise<unknown>;

let activeTransport: WorkbenchBridgeTransport | null = null;

export function setWorkbenchBridgeTransport(transport: WorkbenchBridgeTransport | null): void {
  activeTransport = transport;
}

type RegisteredCopilotAction = {
  descriptor: WorkbenchCopilotActionDescriptor;
  handlerRef: { current: (args: Record<string, unknown>) => unknown | Promise<unknown> };
};

const registeredActions = new Map<string, RegisteredCopilotAction>();
const registeredContexts = new Map<string, unknown>();
const dataInvalidationListeners = new Set<(event: WorkbenchDataInvalidationEvent) => void>();
let copilotSyncTimer: ReturnType<typeof setTimeout> | null = null;
let messageBridgeInstalled = false;

function postToHost(payload: Record<string, unknown>): void {
  if (typeof window === 'undefined' || !window.parent || window.parent === window) return;
  window.parent.postMessage(payload, '*');
}

function emitCopilotSyncNow(): void {
  postToHost({
    channel: 'seed-workbench:copilot-sync',
    actions: Array.from(registeredActions.values()).map((entry) => entry.descriptor),
    context: Object.fromEntries(registeredContexts.entries()),
  });
}

function scheduleCopilotSync(): void {
  if (typeof window === 'undefined' || !window.parent || window.parent === window) return;
  if (copilotSyncTimer !== null) clearTimeout(copilotSyncTimer);
  copilotSyncTimer = setTimeout(() => {
    copilotSyncTimer = null;
    emitCopilotSyncNow();
  }, 80);
}

const pendingBridgeRequests = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();

function ensureSandboxMessageListener(): void {
  if (messageBridgeInstalled || typeof window === 'undefined') return;
  messageBridgeInstalled = true;
  window.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as Record<string, unknown> | undefined;
    if (!data || typeof data !== 'object') return;
    const channel = data.channel;

    if (channel === 'seed-workbench:rpc-response' && typeof data.requestId === 'string') {
      const waiter = pendingBridgeRequests.get(data.requestId);
      if (!waiter) return;
      pendingBridgeRequests.delete(data.requestId);
      if (data.ok) waiter.resolve(data.result);
      else waiter.reject(new Error(typeof data.error === 'string' ? data.error : 'Workbench bridge request failed.'));
      return;
    }

    if (channel === 'seed-workbench:locale' && typeof data.locale === 'string') {
      const next = normalizeUiLocale(data.locale);
      if (typeof document !== 'undefined' && document.documentElement.getAttribute('lang') !== next) {
        document.documentElement.setAttribute('lang', next);
      }
      window.dispatchEvent(new CustomEvent(SEED_WORKBENCH_LOCALE_EVENT, { detail: { locale: next } }));
      return;
    }

    if (channel === 'seed-workbench:copilot-sync-request') {
      emitCopilotSyncNow();
      return;
    }

    if (channel === 'seed-workbench:data-invalidated') {
      const scope =
        data.scope === 'db' || data.scope === 'kv' || data.scope === 'cloud' || data.scope === 'all'
          ? data.scope
          : 'all';
      const target = typeof data.target === 'string' && data.target ? data.target : undefined;
      for (const listener of dataInvalidationListeners) {
        try {
          listener({ scope, ...(target ? { target } : {}) });
        } catch {
          // Ignore individual listener failures.
        }
      }
      return;
    }

    if (channel === 'seed-workbench:copilot-action-invoke' && typeof data.requestId === 'string') {
      const requestId = data.requestId;
      const name = typeof data.name === 'string' ? data.name : '';
      const args =
        data.args && typeof data.args === 'object' && !Array.isArray(data.args)
          ? (data.args as Record<string, unknown>)
          : {};
      const registered = registeredActions.get(name);
      if (!registered) {
        postToHost({
          channel: 'seed-workbench:copilot-action-result',
          requestId,
          ok: false,
          error: `Action is not registered in this micro-app: ${name || '(empty)'}`,
        });
        return;
      }
      Promise.resolve()
        .then(() => registered.handlerRef.current(args))
        .then((result) => {
          postToHost({
            channel: 'seed-workbench:copilot-action-result',
            requestId,
            ok: true,
            result: result ?? { ok: true },
          });
        })
        .catch((cause) => {
          postToHost({
            channel: 'seed-workbench:copilot-action-result',
            requestId,
            ok: false,
            error: cause instanceof Error ? cause.message : String(cause),
          });
        });
    }
  });
}

function defaultWindowBridgeTransport(): WorkbenchBridgeTransport {
  let seq = 0;

  return (request: WorkbenchBridgeRequest) => {
    if (typeof window === 'undefined' || !window.parent || window.parent === window) {
      return Promise.reject(new Error('Workbench sandbox bridge is unavailable outside the sandbox iframe.'));
    }
    ensureSandboxMessageListener();
    const requestId = `wb-${Date.now()}-${++seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pendingBridgeRequests.delete(requestId)) reject(new Error(`Workbench bridge timeout: ${request.type}`));
      }, 60_000);
      pendingBridgeRequests.set(requestId, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      window.parent.postMessage({ channel: 'seed-workbench:rpc-request', requestId, request }, '*');
    });
  };
}

let cachedDefaultTransport: WorkbenchBridgeTransport | null = null;

export function invokeWorkbenchBridge<T = unknown>(request: WorkbenchBridgeRequest): Promise<T> {
  const transport = activeTransport ?? (cachedDefaultTransport ??= defaultWindowBridgeTransport());
  return transport(request) as Promise<T>;
}

export const toast = {
  info: (message: string) => void invokeWorkbenchBridge({ type: 'ui.toast', tone: 'info', message }).catch(() => undefined),
  success: (message: string) =>
    void invokeWorkbenchBridge({ type: 'ui.toast', tone: 'success', message }).catch(() => undefined),
  warning: (message: string) =>
    void invokeWorkbenchBridge({ type: 'ui.toast', tone: 'warning', message }).catch(() => undefined),
  error: (message: string) =>
    void invokeWorkbenchBridge({ type: 'ui.toast', tone: 'error', message }).catch(() => undefined),
};

export type TableQueryOptions = {
  where?: Record<string, unknown>;
  orderBy?: string;
  desc?: boolean;
  limit?: number;
  enabled?: boolean;
};

export function useTableQuery<TRow extends Record<string, unknown> = Record<string, unknown>>(
  table: string,
  options: TableQueryOptions = {},
) {
  const [rows, setRows] = useState<TRow[]>([]);
  const [loading, setLoading] = useState(options.enabled !== false);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify({ table, where: options.where, orderBy: options.orderBy, desc: options.desc, limit: options.limit });
  const versionRef = useRef(0);

  const refetch = useCallback(async () => {
    if (options.enabled === false) return;
    const version = ++versionRef.current;
    setLoading(true);
    setError(null);
    try {
      const result = await invokeWorkbenchBridge<{ rows: TRow[] }>({
        type: 'db.query',
        table,
        where: options.where,
        orderBy: options.orderBy,
        desc: options.desc,
        limit: options.limit,
      });
      if (version === versionRef.current) setRows(Array.isArray(result?.rows) ? result.rows : []);
    } catch (cause) {
      if (version === versionRef.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (version === versionRef.current) setLoading(false);
    }
  }, [key, options.enabled]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  useEffect(() => {
    if (options.enabled === false) return;
    const listener = (evt: WorkbenchDataInvalidationEvent) => {
      if (evt.scope === 'all' || (evt.scope === 'db' && (!evt.target || evt.target === table))) {
        void refetch();
      }
    };
    dataInvalidationListeners.add(listener);
    return () => {
      dataInvalidationListeners.delete(listener);
    };
  }, [options.enabled, refetch, table]);

  return { rows, loading, error, refetch };
}

export function useTableMutation<TRow extends Record<string, unknown> = Record<string, unknown>>(table: string) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async <T>(work: () => Promise<T>): Promise<T> => {
    setBusy(true);
    setError(null);
    try {
      return await work();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      throw cause;
    } finally {
      setBusy(false);
    }
  }, []);

  const insert = useCallback(
    (row: Partial<TRow>) =>
      run(() => invokeWorkbenchBridge<{ row: TRow }>({ type: 'db.insert', table, row: row as Record<string, unknown> })),
    [run, table],
  );
  const update = useCallback(
    (id: string | number, patch: Partial<TRow>) =>
      run(() =>
        invokeWorkbenchBridge<{ row: TRow }>({ type: 'db.update', table, id, patch: patch as Record<string, unknown> }),
      ),
    [run, table],
  );
  const remove = useCallback(
    (id: string | number) => run(() => invokeWorkbenchBridge<{ deleted: boolean }>({ type: 'db.delete', table, id })),
    [run, table],
  );

  return { insert, update, remove, busy, error };
}

export function useDatasetQuery<TRow extends Record<string, unknown> = Record<string, unknown>>(
  datasetId: string,
  query: Partial<DatasetQuery> = {},
  options: { enabled?: boolean; refreshSeconds?: number } = {},
) {
  const [data, setData] = useState<DatasetQueryResult & { rows: TRow[] } | null>(null);
  const [loading, setLoading] = useState(options.enabled !== false);
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify({ datasetId, query });
  const versionRef = useRef(0);

  const refetch = useCallback(async () => {
    if (options.enabled === false || !datasetId) return;
    const version = ++versionRef.current;
    setLoading(true);
    setError(null);
    try {
      const result = await invokeWorkbenchBridge<DatasetQueryResult & { rows: TRow[] }>({
        type: 'dataset.query',
        datasetId,
        query,
      });
      if (version === versionRef.current) setData(result);
    } catch (cause) {
      if (version === versionRef.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (version === versionRef.current) setLoading(false);
    }
  }, [key, options.enabled]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  useEffect(() => {
    if (!options.refreshSeconds || options.refreshSeconds < 5 || options.enabled === false) return;
    const timer = setInterval(() => void refetch(), options.refreshSeconds * 1000);
    return () => clearInterval(timer);
  }, [options.refreshSeconds, options.enabled, refetch]);

  return {
    data,
    rows: data?.rows ?? [],
    total: data?.total ?? 0,
    loading,
    error,
    refetch,
  };
}

function decodeWireAssetBytes(wire: DatasetAssetWireResult): ArrayBuffer {
  if (wire.data instanceof ArrayBuffer || Object.prototype.toString.call(wire.data) === '[object ArrayBuffer]') {
    return wire.data as ArrayBuffer;
  }
  if (ArrayBuffer.isView(wire.data)) {
    const view = new Uint8Array(wire.data.buffer, wire.data.byteOffset, wire.data.byteLength);
    return view.slice().buffer;
  }
  if (typeof wire.data_base64 === 'string' && wire.data_base64.length > 0 && typeof atob === 'function') {
    const bin = atob(wire.data_base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out.buffer;
  }
  throw new Error('Workbench bridge returned an empty asset payload.');
}

/**
 * Fetches an authorized enterprise dataset field asset as a Blob + Object URL.
 * Call `result.revoke()` once the Blob URL is no longer needed.
 */
export async function fetchDatasetAsset(
  datasetId: string,
  recordId: string | number,
  field: string,
): Promise<DatasetAssetResult> {
  const wire = await invokeWorkbenchBridge<DatasetAssetWireResult>({
    type: 'dataset.asset.read',
    datasetId,
    recordId,
    field,
  });
  const mimeType = typeof wire.mime_type === 'string' && wire.mime_type ? wire.mime_type : 'application/octet-stream';
  const bytes = decodeWireAssetBytes(wire);
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const filename = typeof wire.filename === 'string' && wire.filename ? wire.filename : field;
  const size = typeof wire.size === 'number' && Number.isFinite(wire.size) ? wire.size : blob.size;
  return {
    blob,
    url,
    mimeType,
    filename,
    size,
    revoke: () => URL.revokeObjectURL(url),
  };
}

/**
 * React hook for securely loading an authorized enterprise dataset field asset as a Blob URL.
 * Automatically revokes created Object URLs on parameter change, refetch, or unmount.
 */
export function useDatasetAsset(
  datasetId: string,
  recordId: string | number | null | undefined,
  field: string,
  options: { enabled?: boolean } = {},
) {
  const hasValidRecordId =
    typeof recordId === 'number'
      ? Number.isFinite(recordId)
      : typeof recordId === 'string' && recordId.trim().length > 0;
  const isEnabled = options.enabled !== false && Boolean(datasetId) && hasValidRecordId && Boolean(field);

  const [asset, setAsset] = useState<DatasetAssetResult | null>(null);
  const [loading, setLoading] = useState(isEnabled);
  const [error, setError] = useState<string | null>(null);
  const versionRef = useRef(0);
  const activeUrlRef = useRef<string | null>(null);

  const revokeActiveUrl = useCallback(() => {
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = null;
    }
  }, []);

  const refetch = useCallback(async () => {
    const version = ++versionRef.current;
    if (!isEnabled || recordId === null || recordId === undefined) {
      revokeActiveUrl();
      setAsset(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await fetchDatasetAsset(datasetId, recordId, field);
      if (version !== versionRef.current) {
        next.revoke();
        return;
      }
      revokeActiveUrl();
      activeUrlRef.current = next.url;
      setAsset(next);
    } catch (cause) {
      if (version === versionRef.current) {
        revokeActiveUrl();
        setAsset(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (version === versionRef.current) {
        setLoading(false);
      }
    }
  }, [datasetId, field, isEnabled, recordId, revokeActiveUrl]);

  useEffect(() => {
    void refetch();
    return () => {
      versionRef.current += 1;
      revokeActiveUrl();
    };
  }, [refetch, revokeActiveUrl]);

  return {
    url: asset?.url ?? null,
    blob: asset?.blob ?? null,
    mimeType: asset?.mimeType ?? null,
    filename: asset?.filename ?? null,
    size: asset?.size ?? 0,
    loading,
    error,
    refetch,
  };
}

export function useCloudCollection<TData extends Record<string, unknown> = Record<string, unknown>>(
  collection: string,
  options: { enabled?: boolean; refreshSeconds?: number; limit?: number } = {},
) {
  const [records, setRecords] = useState<Array<CloudDataRecord<TData>>>([]);
  const [revision, setRevision] = useState(0);
  const [dataAccess, setDataAccess] = useState<'read' | 'read_write'>('read_write');
  const [loading, setLoading] = useState(options.enabled !== false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const versionRef = useRef(0);

  const refetch = useCallback(async () => {
    if (options.enabled === false || !collection) return;
    const seq = ++versionRef.current;
    setError(null);
    try {
      const result = await invokeWorkbenchBridge<CloudDataListResult<TData>>({
        type: 'cloud.data.list',
        collection,
        ...(options.limit !== undefined ? { limit: options.limit } : {}),
      });
      if (seq === versionRef.current) {
        setRecords(Array.isArray(result?.records) ? result.records : []);
        setRevision(Number(result?.revision ?? 0));
        if (result?.data_access === 'read' || result?.data_access === 'read_write') {
          setDataAccess(result.data_access);
        }
      }
    } catch (cause) {
      if (seq === versionRef.current) {
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (seq === versionRef.current) setLoading(false);
    }
  }, [collection, options.enabled, options.limit]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  useEffect(() => {
    if (options.enabled === false || !collection) return;
    const listener = (evt: WorkbenchDataInvalidationEvent) => {
      if (evt.scope === 'all' || (evt.scope === 'cloud' && (!evt.target || evt.target === collection))) {
        void refetch();
      }
    };
    dataInvalidationListeners.add(listener);
    return () => {
      dataInvalidationListeners.delete(listener);
    };
  }, [collection, options.enabled, refetch]);

  useEffect(() => {
    const intervalSec = options.refreshSeconds ?? 5;
    if (intervalSec < 2 || options.enabled === false) return;
    const timer = setInterval(() => void refetch(), intervalSec * 1000);
    return () => clearInterval(timer);
  }, [options.refreshSeconds, options.enabled, refetch]);

  const upsert = useCallback(
    async (recordKey: string, data: TData, expectedVersion?: number) => {
      setBusy(true);
      setError(null);
      try {
        const res = await invokeWorkbenchBridge<{ record: CloudDataRecord<TData>; revision: number }>({
          type: 'cloud.data.upsert',
          collection,
          recordKey,
          data,
          ...(expectedVersion !== undefined ? { expectedVersion } : {}),
        });
        await refetch();
        return res;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [collection, refetch],
  );

  const remove = useCallback(
    async (recordKey: string) => {
      setBusy(true);
      setError(null);
      try {
        const res = await invokeWorkbenchBridge<{ ok: boolean; revision: number }>({
          type: 'cloud.data.delete',
          collection,
          recordKey,
        });
        await refetch();
        return res;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [collection, refetch],
  );

  return { records, revision, dataAccess, loading, busy, error, refetch, upsert, remove };
}

export function useSeedCapability() {
  const [busy, setBusy] = useState(false);
  const invoke = useCallback(async <T = unknown>(capability: string, method: string, args: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      return await invokeWorkbenchBridge<T>({ type: 'seed.invoke', capability, method, args });
    } finally {
      setBusy(false);
    }
  }, []);
  return { invoke, busy };
}

export function useWorkbenchAI() {
  const [busy, setBusy] = useState(false);
  const generateObject = useCallback(
    async <T = unknown>(input: {
      prompt: string;
      systemPrompt?: string;
      jsonSchema: Record<string, unknown>;
      model?: string;
    }): Promise<{ object: T; raw_text: string }> => {
      setBusy(true);
      try {
        return await invokeWorkbenchBridge<{ object: T; raw_text: string }>({
          type: 'ai.generateObject',
          ...input,
        });
      } finally {
        setBusy(false);
      }
    },
    [],
  );
  return { generateObject, busy };
}

export function useKvState<T>(key: string, initialValue: T): [T, (next: T) => void, boolean] {
  const initialValueRef = useRef(initialValue);
  initialValueRef.current = initialValue;
  const lastKeyRef = useRef(key);
  const [value, setValue] = useState<T>(initialValue);
  const [loaded, setLoaded] = useState(false);

  const loadLatest = useCallback(() => {
    let active = true;
    if (lastKeyRef.current !== key) {
      lastKeyRef.current = key;
      setValue(initialValueRef.current);
      setLoaded(false);
    }
    void invokeWorkbenchBridge<{ found: boolean; value: T }>({ type: 'kv.get', key })
      .then((result) => {
        if (!active) return;
        setValue(result?.found ? result.value : initialValueRef.current);
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setValue(initialValueRef.current);
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [key]);

  useEffect(() => loadLatest(), [loadLatest]);

  useEffect(() => {
    const listener = (evt: WorkbenchDataInvalidationEvent) => {
      if (evt.scope === 'all' || (evt.scope === 'kv' && (!evt.target || evt.target === key))) {
        void invokeWorkbenchBridge<{ found: boolean; value: T }>({ type: 'kv.get', key })
          .then((result) => {
            setValue(result?.found ? result.value : initialValueRef.current);
          })
          .catch(() => undefined);
      }
    };
    dataInvalidationListeners.add(listener);
    return () => {
      dataInvalidationListeners.delete(listener);
    };
  }, [key]);

  const update = useCallback(
    (next: T) => {
      setValue(next);
      void invokeWorkbenchBridge({ type: 'kv.set', key, value: next }).catch(() => undefined);
    },
    [key],
  );

  return [value, update, loaded];
}

/**
 * Exposes lightweight read-only screen state from the micro-app to the runtime Business Copilot.
 */
export function useWorkbenchContext(key: string, value: unknown): void {
  const serialized = (() => {
    try {
      return JSON.stringify(value) ?? 'undefined';
    } catch {
      return String(value);
    }
  })();
  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  useEffect(() => {
    if (!key) return;
    ensureSandboxMessageListener();
    registeredContexts.set(key, latestValueRef.current);
    scheduleCopilotSync();
    return () => {
      registeredContexts.delete(key);
      scheduleCopilotSync();
    };
  }, [key, serialized]);
}

export type WorkbenchActionSpec<
  TArgs extends Record<string, unknown> = Record<string, unknown>,
  TResult = unknown,
> = {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
  handler: (args: TArgs) => TResult | Promise<TResult>;
};

/**
 * Registers an in-app operational action so the runtime Business Copilot executes the exact same UI logic as humans.
 */
export function useWorkbenchAction<
  TArgs extends Record<string, unknown> = Record<string, unknown>,
  TResult = unknown,
>(spec: WorkbenchActionSpec<TArgs, TResult>): void {
  const handlerRef = useRef<(args: Record<string, unknown>) => unknown | Promise<unknown>>(
    spec.handler as (args: Record<string, unknown>) => unknown | Promise<unknown>,
  );
  handlerRef.current = spec.handler as (args: Record<string, unknown>) => unknown | Promise<unknown>;
  const paramsKey = (() => {
    try {
      return spec.parameters ? JSON.stringify(spec.parameters) : '';
    } catch {
      return '';
    }
  })();

  useEffect(() => {
    if (!spec.name) return;
    ensureSandboxMessageListener();
    registeredActions.set(spec.name, {
      descriptor: {
        name: spec.name,
        description: spec.description,
        ...(spec.parameters ? { parameters: spec.parameters } : {}),
      },
      handlerRef,
    });
    scheduleCopilotSync();
    return () => {
      registeredActions.delete(spec.name);
      scheduleCopilotSync();
    };
  }, [spec.name, spec.description, paramsKey]);
}

export type WorkbenchLocale = string;

/**
 * Returns the active host UI locale (BCP-47, e.g. `zh-CN` / `en-US`).
 */
export function getLocale(): WorkbenchLocale {
  return getUiLocale();
}

/**
 * Subscribes to live host locale changes inside the sandbox without reloading the micro-app.
 */
export function onLocaleChange(listener: (locale: WorkbenchLocale) => void): () => void {
  ensureSandboxMessageListener();
  return onUiLocaleChange(listener);
}

/**
 * React hook returning the active host UI locale when components need raw locale notifications.
 */
export function useLocale(): WorkbenchLocale {
  ensureSandboxMessageListener();
  return useUiLocale();
}

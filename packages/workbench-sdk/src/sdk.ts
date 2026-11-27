import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CloudDataListResult,
  CloudDataRecord,
  DatasetQuery,
  DatasetQueryResult,
  WorkbenchBridgeRequest,
} from './contracts.js';

export type WorkbenchBridgeTransport = (request: WorkbenchBridgeRequest) => Promise<unknown>;

let activeTransport: WorkbenchBridgeTransport | null = null;

export function setWorkbenchBridgeTransport(transport: WorkbenchBridgeTransport | null): void {
  activeTransport = transport;
}

function defaultWindowBridgeTransport(): WorkbenchBridgeTransport {
  const pending = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
  let installed = false;
  let seq = 0;

  const ensureListener = () => {
    if (installed || typeof window === 'undefined') return;
    installed = true;
    window.addEventListener('message', (event: MessageEvent) => {
      const data = event.data as
        | { channel?: string; requestId?: string; ok?: boolean; result?: unknown; error?: string }
        | undefined;
      if (!data || data.channel !== 'seed-workbench:rpc-response' || typeof data.requestId !== 'string') return;
      const waiter = pending.get(data.requestId);
      if (!waiter) return;
      pending.delete(data.requestId);
      if (data.ok) waiter.resolve(data.result);
      else waiter.reject(new Error(data.error || 'Workbench bridge request failed.'));
    });
  };

  return (request: WorkbenchBridgeRequest) => {
    if (typeof window === 'undefined' || !window.parent || window.parent === window) {
      return Promise.reject(new Error('Workbench sandbox bridge is unavailable outside the sandbox iframe.'));
    }
    ensureListener();
    const requestId = `wb-${Date.now()}-${++seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pending.delete(requestId)) reject(new Error(`Workbench bridge timeout: ${request.type}`));
      }, 60_000);
      pending.set(requestId, {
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
  const [value, setValue] = useState<T>(initialValue);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    void invokeWorkbenchBridge<{ found: boolean; value: T }>({ type: 'kv.get', key })
      .then((result) => {
        if (!active) return;
        if (result?.found) setValue(result.value);
        setLoaded(true);
      })
      .catch(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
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

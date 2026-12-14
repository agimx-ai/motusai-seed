import type { EdgeCommand, EdgeRealtimeEvent, EdgeTransport } from './types.js';

export type HttpTransportOptions = {
  baseUrl: string;
  getAccessToken?: () => string | null | undefined | Promise<string | null | undefined>;
  workbenchId?: string;
  channel?: string;
  webMode?: boolean;
  fetchImpl?: typeof fetch;
};

function appendChannelQuery(url: string, channel?: string): string {
  if (!channel) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}channel=${encodeURIComponent(channel)}`;
}

function normalizeItemsQueryForApi(query: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!query) return {};
  const next: Record<string, unknown> = { ...query };
  if (Array.isArray(query.metrics) && !Array.isArray(query.aggregations)) {
    next.aggregations = query.metrics;
    delete next.metrics;
  }
  if (Array.isArray(query.sort)) {
    next.sort = (query.sort as Array<{ field: string; dir?: string; direction?: string }>).map((s) => ({
      field: s.field,
      dir: s.dir === 'desc' || s.direction === 'desc' ? 'desc' : 'asc',
    }));
  }
  return next;
}

/**
 * Directus-inspired HTTP transport that works identically in Edge Web Player,
 * external IM channels (DingTalk/WeCom), and the Seed Edge plugin Node service.
 */
export function createHttpTransport(options: HttpTransportOptions): EdgeTransport {
  const fetchFn = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/+$/, '');

  const callJson = async <T>(path: string, init: RequestInit = {}): Promise<T> => {
    const token = options.getAccessToken ? await options.getAccessToken() : undefined;
    const headers: Record<string, string> = {
      ...(init.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...((init.headers as Record<string, string>) ?? {}),
    };
    const finalPath = appendChannelQuery(path, options.channel);
    const res = await fetchFn(`${base}${finalPath}`, { ...init, headers });
    const text = await res.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = text;
    }
    if (!res.ok) {
      const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as {
        message?: string;
        code?: string;
        details?: unknown;
      };
      const error = Object.assign(new Error(errObj.message || `Edge HTTP ${res.status}`), {
        status: res.status,
        code: errObj.code || `http_${res.status}`,
        details: errObj.details,
      });
      throw error;
    }
    return parsed as T;
  };

  const callBinary = async (path: string) => {
    const token = options.getAccessToken ? await options.getAccessToken() : undefined;
    const finalPath = appendChannelQuery(path, options.channel);
    const res = await fetchFn(`${base}${finalPath}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error(`Edge binary download failed (${res.status})`);
    }
    const arrayBuffer = await res.arrayBuffer();
    const mimeType = res.headers.get('content-type') || 'application/octet-stream';
    const disp = res.headers.get('content-disposition') || '';
    const m = disp.match(/filename\*=UTF-8''([^;]+)/i);
    const filename = m ? decodeURIComponent(m[1]!) : 'file';
    return {
      mime_type: mimeType,
      filename,
      size: arrayBuffer.byteLength,
      data_base64: typeof Buffer !== 'undefined' ? Buffer.from(arrayBuffer).toString('base64') : undefined,
      data: arrayBuffer,
    };
  };

  return {
    async request<T = unknown>(command: EdgeCommand): Promise<T> {
      const wbId = options.workbenchId;
      const webPrefix = options.webMode && wbId ? `/api/v1/workbenches/${encodeURIComponent(wbId)}/web` : '/api/v1';

      switch (command.type) {
        case 'items.query': {
          const url = `${webPrefix}/items/${encodeURIComponent(command.collection)}/query`;
          const body = {
            ...normalizeItemsQueryForApi(command.query as Record<string, unknown> | undefined),
            ...(wbId && !options.webMode ? { workbench_id: wbId } : {}),
          };
          return await callJson<T>(url, { method: 'POST', body: JSON.stringify(body) });
        }
        case 'items.get': {
          const qs = wbId ? `?workbench_id=${encodeURIComponent(wbId)}` : '';
          return (
            await callJson<{ item: T }>(
              `/api/v1/items/${encodeURIComponent(command.collection)}/${encodeURIComponent(command.id)}${qs}`,
            )
          ).item;
        }
        case 'items.create': {
          const url = `${webPrefix}/items/${encodeURIComponent(command.collection)}`;
          return await callJson<T>(url, {
            method: 'POST',
            body: JSON.stringify({
              item: command.item,
              ...(wbId && !options.webMode ? { workbench_id: wbId } : {}),
            }),
          });
        }
        case 'items.upsert_many': {
          const url = `${webPrefix}/items/${encodeURIComponent(command.collection)}`;
          return await callJson<T>(url, {
            method: 'POST',
            body: JSON.stringify({
              items: command.items,
              ...(command.upsert_on ? { upsert_on: command.upsert_on } : {}),
              ...(wbId && !options.webMode ? { workbench_id: wbId } : {}),
            }),
          });
        }
        case 'items.update': {
          const url = `${webPrefix}/items/${encodeURIComponent(command.collection)}/${encodeURIComponent(command.id)}`;
          return (
            await callJson<{ item: T }>(url, {
              method: 'PATCH',
              body: JSON.stringify({
                patch: command.patch,
                ...(command.expected_version !== undefined
                  ? { expected_version: command.expected_version }
                  : {}),
                ...(wbId && !options.webMode ? { workbench_id: wbId } : {}),
              }),
            })
          ).item;
        }
        case 'items.delete': {
          const url = `${webPrefix}/items/${encodeURIComponent(command.collection)}/${encodeURIComponent(command.id)}${
            command.hard ? '?hard=true' : ''
          }`;
          return await callJson<T>(url, { method: 'DELETE' });
        }
        case 'functions.list': {
          const qs = wbId ? `?workbench_id=${encodeURIComponent(wbId)}` : '';
          return await callJson<T>(`/api/v1/functions${qs}`);
        }
        case 'functions.invoke': {
          const url = `${webPrefix}/functions/${encodeURIComponent(command.functionKey)}/invoke`;
          return await callJson<T>(url, {
            method: 'POST',
            body: JSON.stringify({
              ...(command.action ? { action: command.action } : {}),
              input: command.input ?? {},
              ...(command.async !== undefined ? { async: command.async } : {}),
              ...(command.lockKey ? { lock_key: command.lockKey } : {}),
              ...(wbId && !options.webMode ? { workbench_id: wbId } : {}),
            }),
          });
        }
        case 'functions.get_run': {
          return await callJson<T>(`${webPrefix}/functions/runs/${encodeURIComponent(command.runId)}`);
        }
        case 'functions.cancel_run': {
          return await callJson<T>(`${webPrefix}/functions/runs/${encodeURIComponent(command.runId)}/cancel`, {
            method: 'POST',
          });
        }
        case 'files.upload': {
          const binaryStr = atob(command.dataBase64);
          const bytes = new Uint8Array(binaryStr.length);
          for (let i = 0; i < binaryStr.length; i += 1) {
            bytes[i] = binaryStr.charCodeAt(i);
          }
          const form = new FormData();
          form.append('file', new Blob([bytes], { type: command.mimeType }), command.filename);
          const params = new URLSearchParams();
          if (wbId && !options.webMode) params.set('workbench_id', wbId);
          if (command.collection) params.set('collection_id', command.collection);
          if (command.itemId) params.set('item_id', command.itemId);
          const qs = params.toString() ? `?${params.toString()}` : '';
          const res = await callJson<{ file: T }>(`${webPrefix}/files${qs}`, {
            method: 'POST',
            body: form,
          });
          return res.file;
        }
        case 'files.read': {
          return (await callBinary(`${webPrefix}/files/${encodeURIComponent(command.fileId)}`)) as T;
        }
        case 'files.delete': {
          return await callJson<T>(`/api/v1/files/${encodeURIComponent(command.fileId)}`, {
            method: 'DELETE',
          });
        }
        case 'schema.catalog': {
          const qs = wbId ? `?workbench_id=${encodeURIComponent(wbId)}` : '';
          return await callJson<T>(`/api/v1/schema/catalog${qs}`);
        }
        case 'schema.sync_collection': {
          if (!wbId) throw new Error('schema.sync_collection requires a bound workbenchId');
          const { name, ...rest } = command.spec;
          return await callJson<T>(
            `/api/v1/workbenches/${encodeURIComponent(wbId)}/collections/${encodeURIComponent(name)}`,
            { method: 'PUT', body: JSON.stringify(rest) },
          );
        }
        case 'schema.delete_collection': {
          if (!wbId) throw new Error('schema.delete_collection requires a bound workbenchId');
          return await callJson<T>(
            `/api/v1/workbenches/${encodeURIComponent(wbId)}/collections/${encodeURIComponent(command.name)}`,
            { method: 'DELETE' },
          );
        }
      }
    },
  };
}

/**
 * Bridge transport for sandboxed micro-app iframes (`@workbench/sdk`).
 */
export function createBridgeTransport(
  sendCommand: (command: EdgeCommand) => Promise<unknown>,
  subscribeFn?: (
    target: { collections?: string[]; workbenchId?: string },
    onEvent: (event: EdgeRealtimeEvent) => void,
  ) => () => void,
): EdgeTransport {
  return {
    request<T = unknown>(command: EdgeCommand): Promise<T> {
      return sendCommand(command) as Promise<T>;
    },
    ...(subscribeFn ? { subscribe: subscribeFn } : {}),
  };
}

export type CapabilityTransportOptions = {
  capability?: 'workbench_cloud' | 'enterprise_storage';
  workbenchId?: string;
};

/**
 * Capability transport for Seed built-in agents or cross-plugin callers invoking
 * a Seed Edge provider capability (`workbench_cloud` or `enterprise_storage`) through the Seed capability host.
 */
export function createCapabilityTransport(
  invokeCapability: (capability: string, method: string, args: Record<string, unknown>) => Promise<unknown>,
  workbenchIdOrOptions?: string | CapabilityTransportOptions,
): EdgeTransport {
  const opts: CapabilityTransportOptions =
    typeof workbenchIdOrOptions === 'string'
      ? { capability: 'workbench_cloud', workbenchId: workbenchIdOrOptions }
      : workbenchIdOrOptions ?? {};
  const capability = opts.capability ?? 'workbench_cloud';
  const workbenchId = opts.workbenchId;

  return {
    async request<T = unknown>(command: EdgeCommand): Promise<T> {
      return (await invokeCapability(capability, 'edge_command', {
        command,
        ...(capability === 'workbench_cloud' && workbenchId ? { workbenchId } : {}),
      })) as T;
    },
  };
}

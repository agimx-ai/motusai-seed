import { createCapabilityTransport } from './transports.js';
import type {
  EdgeCommand,
  EdgeExtensionDefinition,
  EdgeExtensionEndpointDef,
  EdgeFunctionInvokeResult,
  EdgeFunctionRunDetail,
  EdgeFunctionSummary,
  EdgeRealtimeEvent,
  EdgeTransport,
  FilePayloadWire,
  ItemsQuery,
  ItemsQueryResult,
  SyncCollectionInput,
  UploadedFileMeta,
  UpsertManyResult,
} from './types.js';

export function defineEdgeExtension<T extends EdgeExtensionDefinition>(spec: T): T {
  return spec;
}

export function defineEdgeFunction<TIn = Record<string, unknown>, TOut = unknown>(
  spec: EdgeExtensionEndpointDef<TIn, TOut> | EdgeExtensionEndpointDef<TIn, TOut>['handler'],
) {
  return spec;
}

export type EdgeExtension<TOut> = (transport: EdgeTransport) => TOut;

export type EdgeClient<TModules extends Record<string, unknown> = Record<string, never>> = TModules & {
  request<T = unknown>(command: EdgeCommand): Promise<T>;
  with<TNext extends Record<string, unknown>>(
    ext: EdgeExtension<TNext>,
  ): EdgeClient<TModules & TNext>;
  setTransport(transport: EdgeTransport): void;
  getTransport(): EdgeTransport;
};

/**
 * Creates a Directus-style composable Edge SDK client whose transport (HTTP, iframe bridge,
 * or Seed capability) can be swapped without touching any application code.
 */
export function createEdgeClient(initialTransport?: EdgeTransport): EdgeClient {
  let currentTransport: EdgeTransport =
    initialTransport ?? {
      request: () => Promise.reject(new Error('EdgeTransport has not been configured.')),
    };

  const dynamicProxyTransport: EdgeTransport = {
    request: (cmd) => currentTransport.request(cmd),
    subscribe: (target, onEvent) =>
      currentTransport.subscribe ? currentTransport.subscribe(target, onEvent) : () => undefined,
  };

  function wrap(modules: Record<string, unknown>): EdgeClient {
    const client: Record<string, unknown> = {
      ...modules,
      request: <T = unknown>(command: EdgeCommand) => dynamicProxyTransport.request<T>(command),
      setTransport: (next: EdgeTransport) => {
        currentTransport = next;
      },
      getTransport: () => currentTransport,
      with: <TNext extends Record<string, unknown>>(ext: EdgeExtension<TNext>) => {
        const added = ext(dynamicProxyTransport);
        return wrap({ ...modules, ...added });
      },
    };
    return client as unknown as EdgeClient;
  }

  return wrap({});
}

export function itemsModule() {
  return (transport: EdgeTransport) => ({
    readItems<TRow = Record<string, unknown>>(collection: string, query?: ItemsQuery) {
      return transport.request<ItemsQueryResult<TRow>>({
        type: 'items.query',
        collection,
        query,
      });
    },
    readItem<TRow = Record<string, unknown>>(collection: string, id: string) {
      return transport.request<TRow>({ type: 'items.get', collection, id });
    },
    createItem<TRow = Record<string, unknown>>(collection: string, item: Record<string, unknown>) {
      return transport.request<{ collection: string; rows: TRow[]; inserted: number; updated: number }>({
        type: 'items.create',
        collection,
        item,
      });
    },
    upsertItems<TRow = Record<string, unknown>>(
      collection: string,
      items: Array<Record<string, unknown>>,
      upsertOn?: string[],
    ) {
      return transport.request<UpsertManyResult<TRow>>({
        type: 'items.upsert_many',
        collection,
        items,
        ...(upsertOn ? { upsert_on: upsertOn } : {}),
      });
    },
    updateItem<TRow = Record<string, unknown>>(
      collection: string,
      id: string,
      patch: Record<string, unknown>,
      expectedVersion?: number,
    ) {
      return transport.request<TRow>({
        type: 'items.update',
        collection,
        id,
        patch,
        ...(expectedVersion !== undefined ? { expected_version: expectedVersion } : {}),
      });
    },
    deleteItem(collection: string, id: string, hard = false) {
      return transport.request<{ deleted: true; id: string }>({
        type: 'items.delete',
        collection,
        id,
        ...(hard ? { hard: true } : {}),
      });
    },
    collection<TRow = Record<string, unknown>>(name: string) {
      return {
        query: (query?: ItemsQuery) =>
          transport.request<ItemsQueryResult<TRow>>({ type: 'items.query', collection: name, query }),
        get: (id: string) => transport.request<TRow>({ type: 'items.get', collection: name, id }),
        create: async (item: Partial<TRow>) => {
          const res = await transport.request<{ rows: TRow[] }>({
            type: 'items.create',
            collection: name,
            item: item as Record<string, unknown>,
          });
          return res.rows[0]!;
        },
        upsertMany: (items: Array<Partial<TRow>>, upsertOn?: string[]) =>
          transport.request<UpsertManyResult<TRow>>({
            type: 'items.upsert_many',
            collection: name,
            items: items as Array<Record<string, unknown>>,
            ...(upsertOn ? { upsert_on: upsertOn } : {}),
          }),
        update: (id: string, patch: Partial<TRow>, expectedVersion?: number) =>
          transport.request<TRow>({
            type: 'items.update',
            collection: name,
            id,
            patch: patch as Record<string, unknown>,
            ...(expectedVersion !== undefined ? { expected_version: expectedVersion } : {}),
          }),
        remove: (id: string, hard = false) =>
          transport.request<{ deleted: true; id: string }>({
            type: 'items.delete',
            collection: name,
            id,
            ...(hard ? { hard: true } : {}),
          }),
      };
    },
  });
}

export function filesModule() {
  return (transport: EdgeTransport) => ({
    files: {
      upload: async (input: {
        filename: string;
        mimeType: string;
        dataBase64: string;
        collection?: string;
        itemId?: string;
      }) =>
        await transport.request<UploadedFileMeta>({
          type: 'files.upload',
          ...input,
        }),
      read: (fileId: string) =>
        transport.request<FilePayloadWire>({
          type: 'files.read',
          fileId,
        }),
      remove: (fileId: string) =>
        transport.request<{ deleted: true; id: string }>({
          type: 'files.delete',
          fileId,
        }),
    },
  });
}

export function functionsModule() {
  return (transport: EdgeTransport) => ({
    functions: {
      list: () =>
        transport.request<{ functions: EdgeFunctionSummary[] }>({
          type: 'functions.list',
        }),
      invoke: <TOut = unknown>(
        functionKey: string,
        options: {
          action?: string;
          input?: Record<string, unknown>;
          async?: boolean;
          lockKey?: string;
        } = {},
      ) =>
        transport.request<EdgeFunctionInvokeResult<TOut>>({
          type: 'functions.invoke',
          functionKey,
          ...(options.action ? { action: options.action } : {}),
          ...(options.input !== undefined ? { input: options.input } : {}),
          ...(options.async !== undefined ? { async: options.async } : {}),
          ...(options.lockKey ? { lockKey: options.lockKey } : {}),
        }),
      getRun: <TOut = unknown>(runId: string) =>
        transport.request<{ run: EdgeFunctionRunDetail<TOut> }>({
          type: 'functions.get_run',
          runId,
        }),
      cancelRun: (runId: string) =>
        transport.request<{ run: EdgeFunctionRunDetail }>({
          type: 'functions.cancel_run',
          runId,
        }),
    },
  });
}

export function schemaModule() {
  return (transport: EdgeTransport) => ({
    schema: {
      readCatalog: () =>
        transport.request<Record<string, unknown>>({
          type: 'schema.catalog',
        }),
      syncCollection: (spec: SyncCollectionInput) =>
        transport.request<Record<string, unknown>>({
          type: 'schema.sync_collection',
          spec,
        }),
      deleteCollection: (name: string, options?: { purgeData?: boolean }) =>
        transport.request<{ deleted: true; key: string }>({
          type: 'schema.delete_collection',
          name,
          ...(options?.purgeData ? { purge_data: true } : {}),
        }),
    },
  });
}

export function realtimeModule() {
  return (transport: EdgeTransport) => ({
    realtime: {
      subscribe: (
        target: { collections?: string[]; workbenchId?: string },
        onEvent: (event: EdgeRealtimeEvent) => void,
      ) => (transport.subscribe ? transport.subscribe(target, onEvent) : () => undefined),
    },
  });
}

export function createUnifiedEdgeClient(transport?: EdgeTransport) {
  return createEdgeClient(transport)
    .with(itemsModule())
    .with(filesModule())
    .with(functionsModule())
    .with(schemaModule())
    .with(realtimeModule());
}

export type UnifiedEdgeClient = ReturnType<typeof createUnifiedEdgeClient>;

export type PluginEdgeCapabilityService = {
  invoke(invocation: {
    capability: string;
    method: string;
    arguments: Record<string, unknown>;
    provider_plugin_id?: string;
  }): Promise<unknown>;
};

/**
 * Convenience Edge client for Seed plugins consuming the `enterprise_storage` capability.
 * All schema and short-name item operations are bound server-side to the calling plugin's ID.
 */
export function createPluginEdgeClient(
  capabilities: PluginEdgeCapabilityService,
  options?: { providerPluginId?: string },
) {
  const providerPluginId = options?.providerPluginId;
  const invokeCapability = (
    capability: string,
    method: string,
    args: Record<string, unknown>,
  ) =>
    capabilities.invoke({
      capability,
      method,
      arguments: args,
      ...(providerPluginId ? { provider_plugin_id: providerPluginId } : {}),
    });

  const unified = createUnifiedEdgeClient(
    createCapabilityTransport(invokeCapability, { capability: 'enterprise_storage' }),
  );

  const listCollections = () =>
    invokeCapability('enterprise_storage', 'list_collections', {}) as Promise<{
      collections: Array<Record<string, unknown>>;
    }>;

  return {
    ...unified,
    collections: {
      list: listCollections,
      sync: (spec: SyncCollectionInput) => unified.schema.syncCollection(spec),
      delete: (name: string, deleteOptions?: { purgeData?: boolean }) =>
        unified.schema.deleteCollection(name, deleteOptions),
    },
    listCollections,
  };
}

export type PluginEdgeClient = ReturnType<typeof createPluginEdgeClient>;

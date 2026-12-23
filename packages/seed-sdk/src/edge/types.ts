export type EdgeFilterOp =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'in'
  | 'not_in'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'between'
  | 'is_null'
  | 'is_not_null';

export type EdgeFilter = {
  field: string;
  op: EdgeFilterOp;
  value?: unknown;
};

export type EdgeTimeBucket = {
  field: string;
  bucket: 'day' | 'week' | 'month' | 'quarter' | 'year';
  as: string;
};

export type EdgeAggregation = {
  as: string;
  fn: 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max';
  field?: string;
};

export type EdgeSortItem = {
  field: string;
  dir?: 'asc' | 'desc';
  direction?: 'asc' | 'desc';
};

export type ItemsQuery = {
  select?: string[];
  filters?: EdgeFilter[];
  search?: { text: string; fields?: string[] };
  group_by?: string[];
  time_buckets?: EdgeTimeBucket[];
  metrics?: EdgeAggregation[];
  aggregations?: EdgeAggregation[];
  having?: EdgeFilter[];
  sort?: EdgeSortItem[];
  page?: number;
  page_size?: number;
  limit?: number;
  cursor?: string;
  include_total?: boolean;
  include_deleted?: boolean;
  bypass_cache?: boolean;
};

export type ItemsQueryResult<TRow = Record<string, unknown>> = {
  collection: string;
  kind: 'managed_collection' | 'external_dataset';
  read_only: boolean;
  rows: TRow[];
  total: number | null;
  has_more: boolean;
  next_cursor: string | null;
  page: number;
  page_size: number;
  fetched_at: string;
};

export type UpsertManyResult<TRow = Record<string, unknown>> = {
  collection: string;
  rows: TRow[];
  inserted: number;
  updated: number;
};

export type ManagedFieldType =
  | 'string'
  | 'text'
  | 'integer'
  | 'number'
  | 'decimal'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'enum'
  | 'json'
  | 'file'
  | 'user_ref'
  | 'relation';

export type ManagedFieldSpec = {
  name: string;
  label?: string;
  type: ManagedFieldType;
  nullable?: boolean;
  is_unique?: boolean;
  is_indexed?: boolean;
  default_value?: unknown;
  enum_values?: string[] | null;
  validation?: Record<string, unknown> | null;
  readonly_for_non_admin?: boolean;
};

export type PluginCollectionDefaultAccess = 'org_rw' | 'org_read_owner_write' | 'owner_only';

export type SyncCollectionInput = {
  name: string;
  display_name: string;
  description?: string;
  fields: ManagedFieldSpec[];
  unique_keys?: string[][];
  enable_realtime?: boolean;
  enable_soft_delete?: boolean;
  default_access?: PluginCollectionDefaultAccess;
  owner_plugin_name?: string;
  dry_run?: boolean;
  confirm_destructive?: boolean;
};

export type UploadedFileMeta = {
  id: string;
  owner_workbench_id?: string | null;
  collection_id?: string | null;
  item_id?: string | null;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  storage_driver: 'local' | 's3';
  created_at: string;
};

export type FilePayloadWire = {
  mime_type: string;
  filename: string;
  size: number;
  data?: ArrayBuffer | Uint8Array;
  data_base64?: string;
};

export type EdgeFunctionExecutionMode = 'sync' | 'async';

export type EdgeFunctionConcurrencyMode = 'unlimited' | 'single_flight';

export type EdgeFunctionEndpointMeta = {
  description?: string;
  execution_mode?: EdgeFunctionExecutionMode;
  input_schema?: Record<string, unknown>;
  output_schema?: Record<string, unknown>;
};

export type EdgeFunctionManifest = {
  endpoints?: Record<string, EdgeFunctionEndpointMeta>;
  hooks?: Array<{
    name: string;
    collection: string;
    events: string[];
    when_fields_changed?: string[];
    match?: Record<string, unknown>;
  }>;
  schedules?: Record<
    string,
    {
      cron: string;
      description?: string;
      input?: Record<string, unknown>;
    }
  >;
};

export type EdgeFunctionSummary = {
  id: string;
  key: string;
  name: string;
  description?: string;
  scope: 'org' | 'workbench';
  owner_workbench_id?: string | null;
  execution_mode: EdgeFunctionExecutionMode;
  concurrency_mode?: EdgeFunctionConcurrencyMode;
  runtime_profile?: 'standard' | 'compute';
  manifest_json?: EdgeFunctionManifest;
  expose_as_agent_tool?: boolean;
  enabled?: boolean;
  current_version?: number;
};

export type EdgeFunctionLogEntry = {
  ts: string;
  level: 'info' | 'warn' | 'error';
  message: string;
};

export type EdgeFunctionInvokeResult<TOut = unknown> = {
  run_id: string;
  status: 'running' | 'succeeded';
  execution_mode: EdgeFunctionExecutionMode;
  output?: TOut;
  progress_pct?: number;
  progress_message?: string;
  logs?: EdgeFunctionLogEntry[];
  metrics?: {
    rpc_count?: number;
    peak_heap_mb?: number;
    truncated_output?: boolean;
  };
  duration_ms: number | null;
};

export type EdgeFunctionRunDetail<TOut = unknown> = {
  id: string;
  function_id: string;
  version: number | null;
  trigger_kind: 'endpoint' | 'hook' | 'schedule';
  entry_name: string;
  execution_mode: EdgeFunctionExecutionMode;
  status: 'running' | 'succeeded' | 'failed' | 'cancelled';
  progress_pct: number;
  progress_message: string;
  output_json: TOut | null;
  logs_json: EdgeFunctionLogEntry[];
  metrics_json?: {
    rpc_count?: number;
    peak_heap_mb?: number;
    truncated_output?: boolean;
  };
  error_message: string | null;
  error_stack?: string | null;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
};

export type EdgeFunctionItemsClient = {
  query: <TRow = Record<string, unknown>>(collection: string, query?: ItemsQuery) => Promise<ItemsQueryResult<TRow>>;
  list: <TRow = Record<string, unknown>>(collection: string, query?: ItemsQuery) => Promise<ItemsQueryResult<TRow>>;
  queryAll: <TRow = Record<string, unknown>>(
    collection: string,
    query?: Omit<ItemsQuery, 'cursor' | 'page'>,
  ) => Promise<TRow[]>;
  get: <TRow = Record<string, unknown>>(collection: string, id: string) => Promise<{ item: TRow }>;
  create: <TRow = Record<string, unknown>>(collection: string, item: Record<string, unknown>) => Promise<TRow>;
  createMany: <TRow = Record<string, unknown>>(
    collection: string,
    items: Array<Record<string, unknown>>,
  ) => Promise<{ inserted: number; rows: TRow[] }>;
  upsertMany: <TRow = Record<string, unknown>>(
    collection: string,
    items: Array<Record<string, unknown>>,
    upsertOn?: string[] | { upsert_on?: string[]; upsertOn?: string[] },
  ) => Promise<{ inserted: number; updated: number; rows: TRow[] }>;
  update: <TRow = Record<string, unknown>>(
    collection: string,
    id: string,
    patch: Record<string, unknown>,
    expectedVersion?: number,
  ) => Promise<{ item: TRow }>;
  delete: (collection: string, id: string, hard?: boolean) => Promise<{ deleted: true; id: string }>;
  deleteWhere: (
    collection: string,
    filters: EdgeFilter[],
    opts?: { hard?: boolean; allowAll?: boolean },
  ) => Promise<{ deleted: number; ids: string[] }>;
};

export type EdgeFunctionContext<TIn = Record<string, unknown>> = {
  runId: string;
  functionKey: string;
  action: string;
  triggerKind: 'endpoint' | 'hook' | 'schedule';
  input: TIn;
  /** Event details (`beforeCreate`: `{ items }`, `beforeUpdate`: `{ patch, previousItem, item }`, `after*`: `{ item, previousItem }`). */
  trigger: {
    event?: string;
    op?: 'create' | 'update' | 'delete';
    collection?: string;
    items?: Array<Record<string, unknown>>;
    item?: Record<string, unknown>;
    previousItem?: Record<string, unknown> | null;
    itemId?: string;
    patch?: Record<string, unknown>;
    schedule?: string;
    cron?: string;
    scheduled_at?: string;
  };
  user: {
    id: string;
    username: string;
    display_name: string | null;
    department: string;
    role: string;
  } | null;
  signal: AbortSignal;
  log: {
    info: (...args: unknown[]) => void;
    warn: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
  };
  progress: (pct: number, message?: string) => void;
  items: EdgeFunctionItemsClient & {
    transaction: <T>(fn: (tx: EdgeFunctionItemsClient) => Promise<T>) => Promise<T>;
  };
  datasets: {
    query: <TRow = Record<string, unknown>>(datasetIdOrKey: string, query?: ItemsQuery) => Promise<ItemsQueryResult<TRow>>;
    queryAll: <TRow = Record<string, unknown>>(
      datasetIdOrKey: string,
      query?: Omit<ItemsQuery, 'cursor' | 'page'>,
    ) => Promise<TRow[]>;
  };
  files: {
    read: (fileId: string) => Promise<{
      filename: string;
      mime_type: string;
      size_bytes: number;
      data_base64: string;
    }>;
    upload: (input: {
      filename: string;
      mime_type?: string;
      data_base64: string;
      collection?: string;
      item_id?: string;
    }) => Promise<UploadedFileMeta>;
    delete: (fileId: string) => Promise<{ deleted: true; id: string }>;
  };
  excel: {
    parse: (input: {
      fileId?: string;
      dataBase64?: string;
      sheetName?: string;
      maxRows?: number;
    }) => Promise<{
      sheets: Array<{ name: string; columns: string[]; rows: Array<Record<string, unknown>> }>;
    }>;
    build: (
      sheets: Array<{ name?: string; columns?: string[]; rows?: Array<Record<string, unknown>> }>,
    ) => Promise<{ data_base64: string; mime_type: string }>;
  };
  http: {
    fetch: (
      url: string,
      init?: {
        method?: string;
        headers?: Record<string, string>;
        body?: unknown;
        timeoutMs?: number;
        signHmac?: boolean;
      },
    ) => Promise<{ ok: boolean; status: number; headers: Record<string, string>; data: unknown }>;
  };
  notify: {
    wecom: (
      payload: (
        | { touser: string; userIds?: string[] }
        | { userIds: string[]; touser?: string }
      ) & (
        | {
            message: string;
            file?:
              | { fileId: string; filename?: string; mime_type?: string }
              | { filename: string; data_base64: string; mime_type?: string };
          }
        | {
            file:
              | { fileId: string; filename?: string; mime_type?: string }
              | { filename: string; data_base64: string; mime_type?: string };
            message?: string;
          }
      ),
    ) => Promise<{
      ok: boolean;
      msgid?: string | null;
      media_id?: string;
      file_msgid?: string | null;
      unresolved_users?: string[];
    }>;
    dingtalk: (
      payload: { message: string } & (
        | { userid_list: string; userIds?: string[] }
        | { userIds: string[]; userid_list?: string }
      ),
    ) => Promise<{ ok: boolean; task_id?: number | null; unresolved_users?: string[] }>;
  };
  badge: {
    set: (payload: {
      count?: number;
      dot?: boolean;
      tone?: 'danger' | 'warning' | 'info' | 'neutral';
      autoClearOnFocus?: boolean;
      workbenchId?: string;
      userIds?: string[];
    }) => Promise<{
      workbench_id: string;
      count: number;
      dot: boolean;
      tone: 'danger' | 'warning' | 'info' | 'neutral';
      auto_clear_on_focus: boolean;
      updated_at: string;
    }>;
    clear: (payload?: { workbenchId?: string; userIds?: string[] }) => Promise<{
      workbench_id: string;
      count: number;
      dot: boolean;
      tone: 'danger' | 'warning' | 'info' | 'neutral';
      auto_clear_on_focus: boolean;
      updated_at: string;
    }>;
  };
  cache: {
    get: <T = unknown>(key: string) => Promise<T | null>;
    set: (key: string, value: unknown, ttlSeconds?: number) => Promise<void>;
    del: (key: string) => Promise<void>;
  };
  secrets: {
    get: (key: string) => Promise<string | undefined>;
  };
};

export type EdgeExtensionEndpointDef<TIn = Record<string, unknown>, TOut = unknown> = {
  description?: string;
  executionMode?: EdgeFunctionExecutionMode;
  execution_mode?: EdgeFunctionExecutionMode;
  inputSchema?: Record<string, unknown>;
  input_schema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  output_schema?: Record<string, unknown>;
  handler: (ctx: EdgeFunctionContext<TIn>, input?: TIn) => Promise<TOut> | TOut;
};

export type EdgeExtensionHookDef = {
  name?: string;
  collection: string;
  events: Array<'beforeCreate' | 'afterCreate' | 'beforeUpdate' | 'afterUpdate' | 'beforeDelete' | 'afterDelete'>;
  whenFieldsChanged?: string[];
  when_fields_changed?: string[];
  match?: Record<string, unknown>;
  handler: (ctx: EdgeFunctionContext, trigger?: EdgeFunctionContext['trigger']) => Promise<unknown> | unknown;
};

export type EdgeExtensionScheduleDef = {
  cron: string;
  description?: string;
  input?: Record<string, unknown>;
  handler: (ctx: EdgeFunctionContext) => Promise<unknown> | unknown;
};

export type EdgeExtensionDefinition = {
  endpoints?: Record<string, EdgeExtensionEndpointDef | EdgeExtensionEndpointDef['handler']>;
  hooks?: EdgeExtensionHookDef[] | Record<string, EdgeExtensionHookDef>;
  schedules?: Record<string, EdgeExtensionScheduleDef>;
};

export type EdgeCommand =
  | { type: 'items.query'; collection: string; query?: ItemsQuery }
  | { type: 'items.get'; collection: string; id: string }
  | { type: 'items.create'; collection: string; item: Record<string, unknown> }
  | {
      type: 'items.upsert_many';
      collection: string;
      items: Array<Record<string, unknown>>;
      upsert_on?: string[];
    }
  | {
      type: 'items.update';
      collection: string;
      id: string;
      patch: Record<string, unknown>;
      expected_version?: number;
    }
  | { type: 'items.delete'; collection: string; id: string; hard?: boolean }
  | { type: 'functions.list' }
  | {
      type: 'functions.invoke';
      functionKey: string;
      action?: string;
      input?: Record<string, unknown>;
      async?: boolean;
      lockKey?: string;
    }
  | { type: 'functions.get_run'; runId: string }
  | { type: 'functions.cancel_run'; runId: string }
  | {
      type: 'files.upload';
      filename: string;
      mimeType: string;
      dataBase64: string;
      collection?: string;
      itemId?: string;
    }
  | { type: 'files.read'; fileId: string }
  | { type: 'files.delete'; fileId: string }
  | { type: 'schema.catalog' }
  | { type: 'schema.sync_collection'; spec: SyncCollectionInput }
  | { type: 'schema.delete_collection'; name: string; purge_data?: boolean };

export type EdgeRealtimeEvent = {
  type: 'collection.changed' | 'all';
  collection_key?: string;
  op?: string;
  ids?: string[];
};

export interface EdgeTransport {
  request<T = unknown>(command: EdgeCommand): Promise<T>;
  subscribe?(
    target: { collections?: string[]; workbenchId?: string },
    onEvent: (event: EdgeRealtimeEvent) => void,
  ): () => void;
}

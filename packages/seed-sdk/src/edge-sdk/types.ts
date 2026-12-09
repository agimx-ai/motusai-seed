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

export type SyncCollectionInput = {
  name: string;
  display_name: string;
  description?: string;
  fields: ManagedFieldSpec[];
  unique_keys?: string[][];
  enable_realtime?: boolean;
  enable_soft_delete?: boolean;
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
  | { type: 'actions.list' }
  | { type: 'actions.run'; actionKey: string; input?: Record<string, unknown> }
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
  | { type: 'schema.delete_collection'; name: string };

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

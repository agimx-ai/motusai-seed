import { z } from 'zod';
import type { EdgeCommand } from '../edge/types.js';

export const WORKBENCH_API_VERSION = 1 as const;

export const WORKBENCH_TEMPLATE_IDS = ['data-dashboard', 'crud-table', 'split-workspace', 'blank'] as const;
export type WorkbenchTemplateId = (typeof WORKBENCH_TEMPLATE_IDS)[number];

export const WORKBENCH_APP_ID_REGEX = /^[a-z][a-z0-9-]{1,47}$/;
export const WORKBENCH_FOLDER_ID_REGEX = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const WORKBENCH_DATASET_ID_REGEX = /^[a-zA-Z0-9._-]{1,128}$/;
export const WORKBENCH_MAX_FOLDER_DEPTH = 5;
export const WORKBENCH_MAX_APPS_PER_ORG = 64;
export const WORKBENCH_MAX_FOLDERS_PER_ORG = 128;
export const WORKBENCH_MAX_MANIFEST_APPS = 2_048;
export const WORKBENCH_MAX_MANIFEST_FOLDERS = 4_096;

export const CachePolicyKindSchema = z.enum(['no_store', 'ttl', 'allow_local']);
export type CachePolicyKind = z.infer<typeof CachePolicyKindSchema>;

export const CachePolicySchema = z
  .object({
    kind: CachePolicyKindSchema,
    ttl_seconds: z.number().int().min(10).max(30 * 86_400).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.kind === 'ttl' && !value.ttl_seconds) {
      ctx.addIssue({
        code: 'custom',
        path: ['ttl_seconds'],
        message: 'ttl_seconds is required when cache_policy.kind is "ttl".',
      });
    }
  });
export type CachePolicy = z.infer<typeof CachePolicySchema>;

export const DatasetFieldTypeSchema = z.enum(['string', 'number', 'boolean', 'date', 'datetime', 'enum', 'json']);
export type DatasetFieldType = z.infer<typeof DatasetFieldTypeSchema>;

export const DatasetFieldAssetSchema = z.object({
  allowed_mime_types: z.array(z.string().min(1)).optional(),
  max_bytes: z.number().int().positive().optional(),
});
export type DatasetFieldAssetInfo = z.infer<typeof DatasetFieldAssetSchema>;

export const DatasetFieldSchema = z.object({
  name: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
  label: z.string().min(1).max(120),
  type: DatasetFieldTypeSchema,
  description: z.string().max(400).optional(),
  enum_values: z.array(z.string().max(120)).max(64).optional(),
  filterable: z.boolean().default(true),
  sortable: z.boolean().default(false),
  nullable: z.boolean().default(false),
  masked: z.boolean().default(false),
  asset: DatasetFieldAssetSchema.optional(),
});
export type DatasetField = z.infer<typeof DatasetFieldSchema>;

export const DatasetOperationSchema = z.enum(['read', 'aggregate']);
export type DatasetOperation = z.infer<typeof DatasetOperationSchema>;

export const DatasetDescriptorSchema = z.object({
  dataset_id: z.string().regex(WORKBENCH_DATASET_ID_REGEX),
  display_name: z.string().min(1).max(120),
  description: z.string().max(600).default(''),
  primary_key: z.string().min(1).max(64).optional(),
  source_kind: z.enum(['sql_db', 'rest_api', 'wecom_smartsheet', 'excel_import', 'materialized']).optional(),
  fields: z.array(DatasetFieldSchema).min(1).max(200),
  operations: z.array(DatasetOperationSchema).min(1),
  cache_policy: CachePolicySchema,
  max_page_size: z.number().int().min(1).max(500).default(100),
});
export type DatasetDescriptor = z.infer<typeof DatasetDescriptorSchema>;

export const DatasetRelationCardinalitySchema = z.enum(['many_to_one', 'one_to_many', 'one_to_one']);
export type DatasetRelationCardinality = z.infer<typeof DatasetRelationCardinalitySchema>;

export const DatasetRelationSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  from_dataset_id: z.string().regex(WORKBENCH_DATASET_ID_REGEX),
  from_field: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
  to_dataset_id: z.string().regex(WORKBENCH_DATASET_ID_REGEX),
  to_field: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
  cardinality: DatasetRelationCardinalitySchema.default('many_to_one'),
  label: z.string().max(160).default(''),
  description: z.string().max(600).optional(),
});
export type DatasetRelation = z.infer<typeof DatasetRelationSchema>;

export const DataCatalogSchema = z.object({
  schema_version: z.literal(1),
  factory_id: z.string().min(1).max(120).optional(),
  factory_name: z.string().min(1).max(160).optional(),
  user_id: z.string().min(1).max(128).optional(),
  generated_at: z.string().min(1),
  datasets: z.array(DatasetDescriptorSchema).max(200),
  relations: z.array(DatasetRelationSchema).max(500).optional(),
});
export type DataCatalog = z.infer<typeof DataCatalogSchema>;

export const DatasetFilterOpSchema = z.enum([
  'eq',
  'neq',
  'gt',
  'gte',
  'lt',
  'lte',
  'in',
  'not_in',
  'contains',
  'not_contains',
  'starts_with',
  'between',
  'is_null',
  'is_not_null',
]);
export type DatasetFilterOp = z.infer<typeof DatasetFilterOpSchema>;

export const DatasetFilterSchema = z.object({
  field: z.string().min(1).max(128),
  op: DatasetFilterOpSchema,
  value: z.unknown().optional(),
});
export type DatasetFilter = z.infer<typeof DatasetFilterSchema>;

export const DatasetTimeBucketSchema = z.object({
  field: z.string().min(1).max(128),
  bucket: z.enum(['day', 'week', 'month', 'quarter', 'year']),
  as: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
});
export type DatasetTimeBucket = z.infer<typeof DatasetTimeBucketSchema>;

export const DatasetSearchSchema = z.object({
  text: z.string().min(1).max(200),
  fields: z.array(z.string().min(1).max(128)).max(24).optional(),
});
export type DatasetSearch = z.infer<typeof DatasetSearchSchema>;

export const DatasetAggregateMetricSchema = z.object({
  as: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
  fn: z.enum(['count', 'count_distinct', 'sum', 'avg', 'min', 'max']),
  field: z.string().min(1).max(128).optional(),
});

export const DatasetJoinOnSchema = z.object({
  left_field: z.string().min(1).max(128),
  right_field: z.string().min(1).max(128),
});
export type DatasetJoinOnCondition = z.infer<typeof DatasetJoinOnSchema>;

export const DatasetJoinSchema = z.object({
  dataset: z.string().min(1).max(128),
  as: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
  type: z.enum(['inner', 'left']).default('inner'),
  on: z.array(DatasetJoinOnSchema).min(1).max(4),
  filters: z.array(DatasetFilterSchema).max(16).optional(),
});
export type DatasetJoinSpec = z.infer<typeof DatasetJoinSchema>;

export const DatasetQuerySchema = z.object({
  select: z.array(z.string().min(1).max(128)).max(100).optional(),
  filters: z.array(DatasetFilterSchema).max(32).optional(),
  search: DatasetSearchSchema.optional(),
  joins: z.array(DatasetJoinSchema).max(3).optional(),
  group_by: z.array(z.string().min(1).max(128)).max(8).optional(),
  time_buckets: z.array(DatasetTimeBucketSchema).max(4).optional(),
  metrics: z.array(DatasetAggregateMetricSchema).max(16).optional(),
  having: z.array(DatasetFilterSchema).max(16).optional(),
  sort: z
    .array(
      z.object({
        field: z.string().min(1).max(128),
        direction: z.enum(['asc', 'desc']).default('asc'),
      }),
    )
    .max(6)
    .optional(),
  page: z.number().int().min(1).max(10_000).default(1),
  page_size: z.number().int().min(1).max(500).default(50),
  bypass_cache: z.boolean().optional(),
});
export type DatasetQuery = z.infer<typeof DatasetQuerySchema>;

export const DatasetQueryResultSchema = z.object({
  dataset_id: z.string().min(1),
  rows: z.array(z.record(z.string(), z.unknown())),
  total: z.number().int().min(0).nullable(),
  has_more: z.boolean().optional(),
  next_cursor: z.string().nullable().optional(),
  page: z.number().int().min(1),
  page_size: z.number().int().min(1),
  cache_policy: CachePolicySchema,
  fetched_at: z.string().min(1),
  source: z.enum(['live', 'ttl_cache', 'local_sync', 'mock']).default('live'),
});
export type DatasetQueryResult = z.infer<typeof DatasetQueryResultSchema>;

export type DatasetAssetWireResult = {
  mime_type: string;
  filename: string;
  size: number;
  data?: ArrayBuffer | Uint8Array;
  data_base64?: string;
};

export type DatasetAssetResult = {
  blob: Blob;
  url: string;
  mimeType: string;
  filename: string;
  size: number;
  revoke: () => void;
};

export const WorkbenchCloudBindingSchema = z.object({
  workbenchId: z.string().min(1),
  dataSpaceId: z.string().nullable().optional(),
  status: z.enum(['draft', 'active', 'archived']).optional(),
  role: z.enum(['owner', 'shared']),
  permission: z.enum(['owner', 'view_only', 'allow_fork']),
  dataAccess: z.enum(['read', 'read_write']),
  headSeq: z.number().int().min(0).default(0),
  isFork: z.boolean().default(false),
  upstreamWorkbenchId: z.string().nullable().optional(),
  upstreamTitle: z.string().nullable().optional(),
  upstreamAlive: z.boolean().optional(),
  ownerDisplayName: z.string().nullable().optional(),
  ownerUsername: z.string().nullable().optional(),
  upstreamOwnerDisplayName: z.string().nullable().optional(),
  upstreamOwnerUsername: z.string().nullable().optional(),
  forkedFromCommitSeq: z.number().int().min(0).nullable().optional(),
  lastSyncedUpstreamSeq: z.number().int().min(0).nullable().optional(),
  webUrl: z.string().optional(),
  publishedTreeHash: z.string().optional(),
  pendingAdoptedUpstreamCommitId: z.string().nullable().optional(),
  providerPluginId: z.string().min(1).max(128).optional(),
});
export type WorkbenchCloudBinding = z.infer<typeof WorkbenchCloudBindingSchema>;

export type CloudDataRecord<TData = Record<string, unknown>> = {
  id: string;
  collection: string;
  record_key: string;
  data: TData;
  version: number;
  space_revision: number;
  deleted_at?: string | null;
  updated_by?: string | null;
  updated_by_name?: string;
  created_at?: string;
  updated_at?: string;
};

export type CloudDataListResult<TData = Record<string, unknown>> = {
  space_id: string;
  revision: number;
  data_access: 'read' | 'read_write';
  records: Array<CloudDataRecord<TData>>;
};

export const WORKBENCH_PACKAGE_NAME_REGEX =
  /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;

export const WORKBENCH_HOST_SHARED_PACKAGES = [
  'react',
  'react-dom',
  'lucide-react',
  'zod',
  'i18next',
  'react-i18next',
  '@workbench/sdk',
  '@workbench/ui',
  '@motus-ai/seed-sdk',
  '@motus-ai/workbench-sdk',
] as const;

export const WorkbenchThemeBindingSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('follow-app') }).strict(),
  z.object({ kind: z.literal('builtin'), styleId: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/) }).strict(),
  z
    .object({
      kind: z.literal('plugin'),
      pluginId: z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/),
      themeId: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
    })
    .strict(),
]);
export type WorkbenchThemeBinding = z.infer<typeof WorkbenchThemeBindingSchema>;

export const WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS = 8_000;

export const WorkbenchAppMetaCopilotSchema = z.object({
  name: z.string().trim().max(40).optional(),
  icon: z.string().trim().max(48).optional(),
  badge: z.string().trim().max(24).optional(),
  placeholder: z.string().trim().max(160).optional(),
  instructions: z.string().trim().max(WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS).optional(),
  starterPrompts: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(60),
        prompt: z.string().trim().min(1).max(300),
      }),
    )
    .max(8)
    .optional(),
});

export const WorkbenchAppMetaSchema = z.object({
  id: z.string().regex(WORKBENCH_APP_ID_REGEX, 'App id must be lowercase kebab-case (2-48 chars).'),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(400).default(''),
  icon: z.string().trim().min(1).max(48).default('layout-grid'),
  template: z.enum(WORKBENCH_TEMPLATE_IDS).default('blank'),
  workbenchApiVersion: z.literal(WORKBENCH_API_VERSION).default(WORKBENCH_API_VERSION),
  minSeedVersion: z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/).default('0.4.0'),
  datasets: z.array(z.string().regex(WORKBENCH_DATASET_ID_REGEX)).max(32).default([]),
  datasetProviders: z
    .record(z.string().regex(WORKBENCH_DATASET_ID_REGEX), z.string().min(1).max(128))
    .optional(),
  capabilities: z.array(z.string().min(1).max(128)).max(32).default([]),
  dependencies: z
    .record(
      z.string().regex(WORKBENCH_PACKAGE_NAME_REGEX, 'Invalid npm package name.'),
      z.string().trim().min(1).max(128),
    )
    .optional(),
  refreshSeconds: z.number().int().min(0).max(86_400).optional(),
  theme: WorkbenchThemeBindingSchema.optional(),
  copilot: WorkbenchAppMetaCopilotSchema.optional(),
});
export type WorkbenchAppMeta = z.infer<typeof WorkbenchAppMetaSchema>;

export const WorkbenchManifestFolderEntrySchema = z.object({
  id: z.string().regex(WORKBENCH_FOLDER_ID_REGEX),
  name: z.string().trim().min(1).max(80),
  parentId: z.string().regex(WORKBENCH_FOLDER_ID_REGEX).nullable().optional(),
  order: z.number().int().min(0).default(0),
  updatedAt: z.string().min(1),
  organizationId: z.string().min(1).max(128).optional(),
});
export type WorkbenchManifestFolderEntry = z.infer<typeof WorkbenchManifestFolderEntrySchema>;

export const WorkbenchTemplateSourceSchema = z.enum(['official', 'team', 'personal', 'local']);
export type WorkbenchTemplateSource = z.infer<typeof WorkbenchTemplateSourceSchema>;

export const WorkbenchTemplateOriginSchema = z.object({
  templateId: z.string().min(1).max(128),
  source: WorkbenchTemplateSourceSchema,
  title: z.string().trim().min(1).max(160),
  version: z.number().int().min(1).optional(),
  instantiatedAt: z.string().min(1),
});
export type WorkbenchTemplateOrigin = z.infer<typeof WorkbenchTemplateOriginSchema>;

export const WorkbenchSampleSeedCollectionSchema = z.object({
  storage: z.enum(['edge_collection', 'sqlite']),
  displayName: z.string().trim().min(1).max(120),
  rowIds: z.array(z.union([z.string().min(1), z.number().int()])).max(500),
});
export type WorkbenchSampleSeedCollection = z.infer<typeof WorkbenchSampleSeedCollectionSchema>;

export const WorkbenchTemplateSampleSeedSchema = z.object({
  templateId: z.string().min(1).max(128),
  templateSource: WorkbenchTemplateSourceSchema,
  templateTitle: z.string().trim().min(1).max(160),
  seededAt: z.string().min(1),
  collections: z.record(z.string().min(1).max(128), WorkbenchSampleSeedCollectionSchema),
  dismissed: z.boolean().optional(),
});
export type WorkbenchTemplateSampleSeed = z.infer<typeof WorkbenchTemplateSampleSeedSchema>;

export const WorkbenchPublishedTemplateRefSchema = z.object({
  templateId: z.string().min(1).max(128),
  version: z.number().int().min(1).default(1),
  publishedTreeHash: z.string().max(128).optional(),
  updatedAt: z.string().min(1).optional(),
});
export type WorkbenchPublishedTemplateRef = z.infer<typeof WorkbenchPublishedTemplateRefSchema>;

export const WorkbenchManifestAppEntrySchema = z.object({
  id: z.string().regex(WORKBENCH_APP_ID_REGEX),
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(400).default(''),
  icon: z.string().trim().min(1).max(48).default('layout-grid'),
  pinned: z.boolean().default(false),
  folderId: z.string().regex(WORKBENCH_FOLDER_ID_REGEX).nullable().optional(),
  order: z.number().int().min(0).default(0),
  updatedAt: z.string().min(1),
  organizationId: z.string().min(1).max(128).optional(),
  cloud: WorkbenchCloudBindingSchema.optional(),
  theme: WorkbenchThemeBindingSchema.optional(),
  migratedToEdgeAt: z.string().optional(),
  templateOrigin: WorkbenchTemplateOriginSchema.optional(),
  sampleSeed: WorkbenchTemplateSampleSeedSchema.optional(),
  publishedTemplates: z
    .object({
      local: WorkbenchPublishedTemplateRefSchema.optional(),
      official: WorkbenchPublishedTemplateRefSchema.optional(),
    })
    .optional(),
});
export type WorkbenchManifestAppEntry = z.infer<typeof WorkbenchManifestAppEntrySchema>;

export const WorkbenchManifestSchema = z.object({
  schemaVersion: z.literal(1),
  workbenchApiVersion: z.literal(WORKBENCH_API_VERSION),
  activeAppId: z.string().optional(),
  folders: z.array(WorkbenchManifestFolderEntrySchema).max(WORKBENCH_MAX_MANIFEST_FOLDERS).optional(),
  apps: z.array(WorkbenchManifestAppEntrySchema).max(WORKBENCH_MAX_MANIFEST_APPS),
});
export type WorkbenchManifest = z.infer<typeof WorkbenchManifestSchema>;

export function normalizeWorkbenchOrgScope(organizationId?: string | null): string | null {
  const trimmed = organizationId?.trim();
  return trimmed ? trimmed : null;
}

export function countWorkbenchAppsInOrg(
  apps: ReadonlyArray<Pick<WorkbenchManifestAppEntry, 'organizationId'>>,
  organizationId?: string | null,
): number {
  const targetOrg = normalizeWorkbenchOrgScope(organizationId);
  let count = 0;
  for (const app of apps) {
    if (normalizeWorkbenchOrgScope(app.organizationId) === targetOrg) {
      count += 1;
    }
  }
  return count;
}

export function countWorkbenchFoldersInOrg(
  folders: ReadonlyArray<Pick<WorkbenchManifestFolderEntry, 'organizationId'>>,
  organizationId?: string | null,
): number {
  const targetOrg = normalizeWorkbenchOrgScope(organizationId);
  let count = 0;
  for (const folder of folders) {
    if (normalizeWorkbenchOrgScope(folder.organizationId) === targetOrg) {
      count += 1;
    }
  }
  return count;
}

export function assertWorkbenchOrgAppQuota(
  apps: ReadonlyArray<Pick<WorkbenchManifestAppEntry, 'id' | 'organizationId'>>,
  organizationId?: string | null,
  options?: { replacingAppId?: string },
): void {
  const targetOrg = normalizeWorkbenchOrgScope(organizationId);
  if (
    options?.replacingAppId &&
    apps.some(
      (item) =>
        item.id === options.replacingAppId &&
        normalizeWorkbenchOrgScope(item.organizationId) === targetOrg,
    )
  ) {
    return;
  }
  const currentCount = countWorkbenchAppsInOrg(apps, targetOrg);
  if (currentCount >= WORKBENCH_MAX_APPS_PER_ORG) {
    const scopeLabel = targetOrg ? '当前组织' : '当前个人空间';
    throw Object.assign(
      new Error(
        `${scopeLabel}的工作台数量已达上限（${currentCount} / ${WORKBENCH_MAX_APPS_PER_ORG}），请先删除不再使用的工作台后再试。`,
      ),
      {
        code: 'workbench_org_app_limit_reached',
        organizationId: targetOrg,
        currentCount,
        limit: WORKBENCH_MAX_APPS_PER_ORG,
      },
    );
  }
  if (apps.length >= WORKBENCH_MAX_MANIFEST_APPS) {
    throw Object.assign(
      new Error(
        `本机工作台总数量已达安全上限（${apps.length} / ${WORKBENCH_MAX_MANIFEST_APPS}），请先清理不再使用的工作台后再试。`,
      ),
      {
        code: 'workbench_manifest_app_limit_reached',
        organizationId: targetOrg,
        currentCount: apps.length,
        limit: WORKBENCH_MAX_MANIFEST_APPS,
      },
    );
  }
}

export function assertWorkbenchOrgFolderQuota(
  folders: ReadonlyArray<Pick<WorkbenchManifestFolderEntry, 'organizationId'>>,
  organizationId?: string | null,
): void {
  const targetOrg = normalizeWorkbenchOrgScope(organizationId);
  const currentCount = countWorkbenchFoldersInOrg(folders, targetOrg);
  if (currentCount >= WORKBENCH_MAX_FOLDERS_PER_ORG) {
    const scopeLabel = targetOrg ? '当前组织' : '当前个人空间';
    throw Object.assign(
      new Error(
        `${scopeLabel}的工作台文件夹数量已达上限（${currentCount} / ${WORKBENCH_MAX_FOLDERS_PER_ORG}），请先删除不再使用的文件夹后再试。`,
      ),
      {
        code: 'workbench_org_folder_limit_reached',
        organizationId: targetOrg,
        currentCount,
        limit: WORKBENCH_MAX_FOLDERS_PER_ORG,
      },
    );
  }
  if (folders.length >= WORKBENCH_MAX_MANIFEST_FOLDERS) {
    throw Object.assign(
      new Error(
        `本机工作台文件夹总数量已达安全上限（${folders.length} / ${WORKBENCH_MAX_MANIFEST_FOLDERS}），请先清理不再使用的文件夹后再试。`,
      ),
      {
        code: 'workbench_manifest_folder_limit_reached',
        organizationId: targetOrg,
        currentCount: folders.length,
        limit: WORKBENCH_MAX_MANIFEST_FOLDERS,
      },
    );
  }
}

export const SqliteColumnTypeSchema = z.enum(['text', 'integer', 'real', 'boolean', 'json']);
export type SqliteColumnType = z.infer<typeof SqliteColumnTypeSchema>;

export const SqliteColumnSpecSchema = z.object({
  name: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
  type: SqliteColumnTypeSchema,
  primaryKey: z.boolean().optional(),
  nullable: z.boolean().optional(),
  defaultValue: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
});
export type SqliteColumnSpec = z.infer<typeof SqliteColumnSpecSchema>;

export const SqliteTableSpecSchema = z.object({
  name: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/),
  columns: z.array(SqliteColumnSpecSchema).min(1).max(64),
  indexes: z.array(z.array(z.string().min(1).max(64)).min(1).max(8)).max(16).optional(),
});
export type SqliteTableSpec = z.infer<typeof SqliteTableSpecSchema>;

export const WorkbenchSchemaDefinitionSchema = z.object({
  tables: z.array(SqliteTableSpecSchema).max(32),
});
export type WorkbenchSchemaDefinition = z.infer<typeof WorkbenchSchemaDefinitionSchema>;

export type WorkbenchSchemaChange =
  | { kind: 'create_table'; table: string; destructive: false }
  | { kind: 'add_column'; table: string; column: string; destructive: false }
  | { kind: 'drop_table'; table: string; destructive: true }
  | { kind: 'drop_column'; table: string; column: string; destructive: true }
  | { kind: 'alter_column'; table: string; column: string; from: string; to: string; destructive: true };

export type WorkbenchVerifyIssue = {
  stage: 'meta' | 'security' | 'cache_policy' | 'typecheck' | 'bundle' | 'css' | 'schema';
  severity: 'error' | 'warning';
  file?: string;
  line?: number;
  column?: number;
  message: string;
};

export type WorkbenchVerifyResult = {
  ok: boolean;
  appId: string;
  durationMs: number;
  bundleHash?: string;
  bundleSize?: number;
  cssSize?: number;
  schemaChanges: WorkbenchSchemaChange[];
  requiresDestructiveApproval: boolean;
  issues: WorkbenchVerifyIssue[];
};

export type WorkbenchGitCommit = {
  oid: string;
  message: string;
  timestamp: number;
  author: string;
  hasSchemaBackup?: boolean;
};

export type SeedAppImportConflict = {
  appId: string;
  name: string;
  role: 'owner' | 'shared';
  canOverwrite: boolean;
  hasCloudBinding: boolean;
  updatedAt?: string;
};

export type SeedAppImportCollectionSummary = {
  slug: string;
  displayName: string;
  fieldCount: number;
  storage?: 'edge_collection' | 'sqlite';
  sampleRowCount?: number;
};

export type SeedAppImportFunctionSummary = {
  slug: string;
  name: string;
  description?: string;
};

export type SeedAppSampleDataSummary = {
  totalRows: number;
  collectionCount: number;
  truncated?: boolean;
};

export type SeedAppImportPlaybookSummary = {
  slug: string;
  name: string;
  siteOrigin?: string;
  riskLevel?: 'read' | 'write' | 'external_impact';
  stepCount: number;
  snapshotCount?: number;
};

export type SeedAppImportDatasetStatus = 'ready' | 'missing' | 'unknown';

export type SeedAppImportInspection = {
  ok: boolean;
  meta?: WorkbenchAppMeta;
  files: string[];
  rejectedFiles: string[];
  requestedDatasets: string[];
  requestedCapabilities: string[];
  datasetDisplayNames?: Record<string, string>;
  datasetStatuses?: Record<string, SeedAppImportDatasetStatus>;
  bundledCollections?: SeedAppImportCollectionSummary[];
  bundledPlaybooks?: SeedAppImportPlaybookSummary[];
  bundledFunctions?: SeedAppImportFunctionSummary[];
  sampleDataSummary?: SeedAppSampleDataSummary;
  conflict?: SeedAppImportConflict;
  issues: WorkbenchVerifyIssue[];
};

export type WorkbenchTemplateManifestSummary = {
  collections: SeedAppImportCollectionSummary[];
  playbooks: SeedAppImportPlaybookSummary[];
  functions: SeedAppImportFunctionSummary[];
  datasets: string[];
  capabilities: string[];
  theme?: WorkbenchThemeBinding | null;
  includeSampleData: boolean;
  sampleRowCount: number;
};

export const WORKBENCH_ALLOWED_IMPORTS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'lucide-react',
  'zod',
  'i18next',
  'react-i18next',
  '@workbench/sdk',
  '@workbench/ui',
] as const;

export type WorkbenchBadgeTone = 'danger' | 'info' | 'warning';

export type WorkbenchBadgeOptions = {
  tone?: WorkbenchBadgeTone;
  autoClearOnFocus?: boolean;
};

export type WorkbenchBadgeInput =
  | number
  | null
  | undefined
  | {
      count?: number | null;
      dot?: boolean;
      tone?: WorkbenchBadgeTone;
      autoClearOnFocus?: boolean;
    };

export type NormalizedWorkbenchBadge = {
  count: number;
  dot: boolean;
  tone: WorkbenchBadgeTone;
  autoClearOnFocus: boolean;
};

/** Normalize a workbench badge tone, defaulting to `'info'` when omitted or invalid. */
export function normalizeWorkbenchBadgeTone(raw?: unknown): WorkbenchBadgeTone {
  return raw === 'info' || raw === 'warning' || raw === 'danger' ? raw : 'info';
}

/** Normalize raw badge input/options (or an inbound `ui.badge` request) to clamped host state. */
export function normalizeWorkbenchBadgePayload(
  input: WorkbenchBadgeInput,
  options?: WorkbenchBadgeOptions,
): NormalizedWorkbenchBadge {
  const isObject = Boolean(input && typeof input === 'object');
  const obj = isObject
    ? (input as {
        count?: number | null;
        dot?: boolean;
        tone?: WorkbenchBadgeTone;
        autoClearOnFocus?: boolean;
      })
    : undefined;
  const rawCount = isObject ? obj?.count : (input as number | null | undefined);
  const count =
    typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount > 0
      ? Math.min(999, Math.floor(rawCount))
      : 0;
  const dot = count > 0 ? false : Boolean(obj?.dot);
  const tone = normalizeWorkbenchBadgeTone(obj?.tone ?? options?.tone);
  const autoClearOnFocus = Boolean(obj?.autoClearOnFocus ?? options?.autoClearOnFocus);
  return { count, dot, tone, autoClearOnFocus };
}

export const PREVIEW_ASSET_MAX_BLOB_BYTES = 50 * 1024 * 1024;
export const PREVIEW_ASSET_MAX_ITEMS = 100;

export type PreviewAssetBadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export type PreviewAssetBadge = {
  label: string;
  tone?: PreviewAssetBadgeTone;
};

export type PreviewAssetMetaItem = {
  label: string;
  value: string;
};

export type PreviewAssetActionVariant = 'primary' | 'secondary' | 'destructive';

export type PreviewAssetAction = {
  id: string;
  label: string;
  variant?: PreviewAssetActionVariant;
  disabled?: boolean;
};

export type PreviewAssetItemMeta = {
  id?: string;
  filename?: string;
  mimeType?: string;
  title?: string;
  subtitle?: string;
  badges?: PreviewAssetBadge[];
  metadata?: PreviewAssetMetaItem[];
  allowDownload?: boolean;
  watermark?: string;
  initialPage?: number;
  initialSheet?: string;
  actions?: PreviewAssetAction[];
};

export type PreviewAssetInput =
  | ({ kind: 'file'; fileId: string } & PreviewAssetItemMeta)
  | ({ kind?: 'dataset'; datasetId: string; recordId: string | number; field: string } & PreviewAssetItemMeta)
  | ({
      kind: 'blob';
      blob: Blob | File | ArrayBuffer | Uint8Array;
      filename: string;
      mimeType?: string;
    } & PreviewAssetItemMeta);

export type PreviewAssetWireItem =
  | ({ kind: 'file'; fileId: string } & PreviewAssetItemMeta)
  | ({ kind?: 'dataset'; datasetId: string; recordId: string | number; field: string } & PreviewAssetItemMeta)
  | ({ kind: 'blob'; data: ArrayBuffer; filename: string; mimeType: string; size: number } & PreviewAssetItemMeta);

export type PreviewAssetActionContext = {
  index: number;
  item: PreviewAssetInput;
  close: () => Promise<void>;
  setIndex: (index: number) => Promise<void>;
};

export type PreviewAssetOptions = {
  initialIndex?: number;
  title?: string;
  subtitle?: string;
  badges?: PreviewAssetBadge[];
  metadata?: PreviewAssetMetaItem[];
  allowDownload?: boolean;
  watermark?: string;
  initialPage?: number;
  initialSheet?: string;
  actions?: PreviewAssetAction[];
  onAction?: (actionId: string, context: PreviewAssetActionContext) => void | Promise<void>;
  onIndexChange?: (index: number) => void;
  onClose?: () => void;
};

export type PreviewAssetHandle = {
  sessionId: string;
  close: () => Promise<void>;
  setIndex: (index: number) => Promise<void>;
  closed: Promise<void>;
};

export type WorkbenchPreviewHostEvent = {
  channel: 'seed-workbench:preview-event';
  sessionId: string;
  event: 'action' | 'closed' | 'index_changed';
  index: number;
  actionId?: string;
  callId?: string;
};

export function normalizePreviewBadges(raw: unknown): PreviewAssetBadge[] {
  if (!Array.isArray(raw)) return [];
  const out: PreviewAssetBadge[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const label = typeof rec.label === 'string' ? rec.label.trim().slice(0, 48) : '';
    if (!label) continue;
    const tone =
      rec.tone === 'info' || rec.tone === 'success' || rec.tone === 'warning' || rec.tone === 'danger'
        ? rec.tone
        : 'neutral';
    out.push({ label, tone });
    if (out.length >= 12) break;
  }
  return out;
}

export function normalizePreviewMetadata(raw: unknown): PreviewAssetMetaItem[] {
  if (!Array.isArray(raw)) return [];
  const out: PreviewAssetMetaItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const label = typeof rec.label === 'string' ? rec.label.trim().slice(0, 64) : '';
    const value = typeof rec.value === 'string' ? rec.value.trim().slice(0, 500) : '';
    if (!label || !value) continue;
    out.push({ label, value });
    if (out.length >= 40) break;
  }
  return out;
}

export function normalizePreviewActions(raw: unknown): PreviewAssetAction[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: PreviewAssetAction[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 64) : '';
    const label = typeof rec.label === 'string' ? rec.label.trim().slice(0, 48) : '';
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    const variant =
      rec.variant === 'primary' || rec.variant === 'destructive' ? rec.variant : 'secondary';
    out.push({
      id,
      label,
      variant,
      ...(typeof rec.disabled === 'boolean' ? { disabled: rec.disabled } : {}),
    });
    if (out.length >= 8) break;
  }
  return out;
}

export type WorkbenchVoiceState = 'idle' | 'starting' | 'recording' | 'transcribing';

export type WorkbenchVoiceResult = {
  text: string;
  durationMs: number;
};

export type WorkbenchVoiceTranscriptHostEvent = {
  channel: 'seed-workbench:voice-transcript';
  sessionId: string;
  text: string;
  confirmedText: string;
  delta?: string;
  interimText: string;
};

export type WorkbenchAudioTranscriptSegment = {
  speaker: string;
  speaker_index: number;
  start_ms: number;
  end_ms: number;
  text: string;
};

export type WorkbenchAudioTranscriptionResult = {
  text: string;
  duration_ms: number;
  language: 'auto' | 'zh' | 'en';
  segments: WorkbenchAudioTranscriptSegment[];
  meeting_id?: string;
};

export const WORKBENCH_AI_MAX_IMAGES = 10;
export const WORKBENCH_AI_MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const WORKBENCH_AI_MAX_IMAGE_BASE64_CHARS = 14_000_000;
export const WORKBENCH_AI_MAX_TOTAL_IMAGE_BASE64_CHARS = 28_000_000;
export const WORKBENCH_AI_ALLOWED_IMAGE_MIMES = [
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
] as const;
export const WORKBENCH_AI_THINKING_LEVELS = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
] as const;

export type WorkbenchAIImageMimeType = (typeof WORKBENCH_AI_ALLOWED_IMAGE_MIMES)[number];
export type WorkbenchAIThinkingLevel = (typeof WORKBENCH_AI_THINKING_LEVELS)[number];

export type WorkbenchAIImageWire = {
  mimeType: WorkbenchAIImageMimeType;
  data: string;
};

export type WorkbenchAIImageInput =
  | Blob
  | string
  | {
      mimeType?: string;
      data?: string;
      dataUrl?: string;
    };

export type WorkbenchAIUsage = {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
};

export type WorkbenchAITextResult = {
  text: string;
  reasoning?: string;
  usage?: WorkbenchAIUsage;
  model_id?: string;
  finish_reason?: string;
};

export type WorkbenchAIObjectResult<T = unknown> = {
  object: T;
  raw_text: string;
  reasoning?: string;
  usage?: WorkbenchAIUsage;
  model_id?: string;
};

export type WorkbenchAIRetrievalItemInput =
  | string
  | {
      text?: string;
      image?: WorkbenchAIImageInput;
      fileId?: string;
      file_id?: string;
    };

export type WorkbenchAIRetrievalItemWire = {
  text?: string;
  image?: string;
  fileId?: string;
};

export type WorkbenchAIRetrievalUsage = {
  input_tokens: number;
  image_tokens: number;
  total_tokens: number;
};

export type WorkbenchAIEmbedInput = {
  inputs: WorkbenchAIRetrievalItemInput[];
  model?: string;
  route?: 'auto' | 'text' | 'multimodal';
  dimensions?: number;
  instruct?: string;
};

export type WorkbenchAIEmbedResult = {
  model_id: string;
  upstream_model_id?: string;
  provider?: string;
  route?: 'text' | 'multimodal';
  dimensions: number;
  embeddings: Array<{ index: number; values: number[] }>;
  usage?: WorkbenchAIRetrievalUsage;
};

export type WorkbenchAIRerankInput = {
  query: WorkbenchAIRetrievalItemInput;
  documents: WorkbenchAIRetrievalItemInput[];
  model?: string;
  topN?: number;
  top_n?: number;
  instruct?: string;
};

export type WorkbenchAIRerankResult = {
  model_id: string;
  upstream_model_id?: string;
  provider?: string;
  results: Array<{ index: number; relevance_score: number }>;
  usage?: WorkbenchAIRetrievalUsage;
};

export type WorkbenchAIRetrievalModelSummary = {
  model_id: string;
  display_name: string;
  model_type: 'embedding' | 'rerank';
  provider?: string;
  supports_multimodal: boolean;
  badge?: string | null;
  is_default?: boolean;
};

export type WorkbenchAIRetrievalCatalog = {
  embedding: {
    enabled: boolean;
    configured?: boolean;
    default_model_id: string;
    supports_multimodal: boolean;
    models: WorkbenchAIRetrievalModelSummary[];
  };
  rerank: {
    enabled: boolean;
    configured?: boolean;
    default_model_id: string;
    supports_multimodal: boolean;
    models: WorkbenchAIRetrievalModelSummary[];
  };
};

export function normalizeWorkbenchAIImageMime(
  raw?: string | null,
  filename?: string | null,
): WorkbenchAIImageMimeType | null {
  const clean = typeof raw === 'string' ? raw.trim().toLowerCase().split(';')[0]?.trim() ?? '' : '';
  if (clean === 'image/jpg' || clean === 'image/jpeg') return 'image/jpeg';
  if (clean === 'image/png') return 'image/png';
  if (clean === 'image/webp') return 'image/webp';
  if (clean === 'image/gif') return 'image/gif';
  if (!clean && typeof filename === 'string') {
    const lowerName = filename.trim().toLowerCase();
    if (lowerName.endsWith('.png')) return 'image/png';
    if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
    if (lowerName.endsWith('.webp')) return 'image/webp';
    if (lowerName.endsWith('.gif')) return 'image/gif';
  }
  return null;
}

export function parseWorkbenchAIImageDataUrl(
  raw: string,
): { mimeType: WorkbenchAIImageMimeType; data: string } | null {
  const match = /^data:([^;,]+);base64,(.+)$/s.exec(raw.trim());
  if (!match) return null;
  const mimeType = normalizeWorkbenchAIImageMime(match[1]);
  if (!mimeType) return null;
  const data = match[2]!.replace(/\s+/g, '');
  if (!data) return null;
  return { mimeType, data };
}

export type WorkbenchBridgeRequest =
  | { type: 'edge.command'; command: EdgeCommand }
  | { type: 'db.query'; table: string; where?: Record<string, unknown>; orderBy?: string; desc?: boolean; limit?: number }
  | { type: 'db.insert'; table: string; row: Record<string, unknown> }
  | { type: 'db.update'; table: string; id: string | number; patch: Record<string, unknown> }
  | { type: 'db.delete'; table: string; id: string | number }
  | { type: 'kv.get'; key: string }
  | { type: 'kv.set'; key: string; value: unknown }
  | { type: 'dataset.query'; datasetId: string; query?: Partial<DatasetQuery> }
  | { type: 'dataset.asset.read'; datasetId: string; recordId: string | number; field: string }
  | { type: 'cloud.data.list'; collection: string; sinceRevision?: number; limit?: number }
  | {
      type: 'cloud.data.upsert';
      collection: string;
      recordKey: string;
      data: Record<string, unknown>;
      expectedVersion?: number;
    }
  | { type: 'cloud.data.delete'; collection: string; recordKey: string }
  | { type: 'seed.invoke'; capability: string; method: string; args?: Record<string, unknown> }
  | { type: 'voice.start' }
  | { type: 'voice.stop'; sessionId: string }
  | { type: 'voice.cancel'; sessionId?: string }
  | {
      type: 'ai.models';
      force?: boolean;
    }
  | {
      type: 'ai.generateText';
      prompt: string;
      systemPrompt?: string;
      model?: string;
      thinking?: WorkbenchAIThinkingLevel;
      maxTokens?: number;
      images?: WorkbenchAIImageWire[];
    }
  | {
      type: 'ai.generateObject';
      prompt: string;
      systemPrompt?: string;
      jsonSchema: Record<string, unknown>;
      model?: string;
      thinking?: WorkbenchAIThinkingLevel;
      maxTokens?: number;
      images?: WorkbenchAIImageWire[];
    }
  | {
      type: 'ai.embed';
      inputs: WorkbenchAIRetrievalItemWire[];
      model?: string;
      route?: 'auto' | 'text' | 'multimodal';
      dimensions?: number;
      instruct?: string;
    }
  | {
      type: 'ai.rerank';
      query: WorkbenchAIRetrievalItemWire;
      documents: WorkbenchAIRetrievalItemWire[];
      model?: string;
      topN?: number;
      instruct?: string;
    }
  | {
      type: 'ai.retrieval_models';
    }
  | { type: 'ui.toast'; tone: 'info' | 'success' | 'warning' | 'error'; message: string }
  | { type: 'ui.badge'; count: number; dot?: boolean; tone?: WorkbenchBadgeTone; autoClearOnFocus?: boolean }
  | {
      type: 'ui.preview_asset';
      sessionId: string;
      items: PreviewAssetWireItem[];
      initialIndex?: number;
      title?: string;
      subtitle?: string;
      badges?: PreviewAssetBadge[];
      metadata?: PreviewAssetMetaItem[];
      allowDownload?: boolean;
      watermark?: string;
      initialPage?: number;
      initialSheet?: string;
      actions?: PreviewAssetAction[];
      hasActionHandler?: boolean;
    }
  | {
      type: 'ui.preview_asset.control';
      sessionId: string;
      action: 'close' | 'set_index';
      index?: number;
    }
  | {
      type: 'ui.preview_asset.action_result';
      sessionId: string;
      callId: string;
      ok: boolean;
      error?: string;
    }
  | {
      type: 'ui.navigate_app';
      target: 'home' | 'workbench' | 'meeting' | 'plugin';
      appId?: string;
      pluginId?: string;
      view?: string;
      params?: Record<string, unknown>;
    }
  | {
      type: 'ui.open_assistant';
      prompt?: string;
      context?: Record<string, unknown>;
      references?: NormalizedWorkbenchCopilotReference[];
      autoSend?: boolean;
      replace?: boolean;
    }
  | {
      type: 'ui.copilot_quote';
      references: NormalizedWorkbenchCopilotReference[];
      prompt?: string;
      autoSend?: boolean;
      replace?: boolean;
      open?: boolean;
    }
  | {
      type: 'ui.copilot_clear_quotes';
      ids?: string[];
    }
  | {
      type: 'user.current';
    }
  | {
      type: 'org.directory';
    };

export type WorkbenchOrgMember = {
  id: string;
  username: string;
  displayName: string;
  department: string;
  role: string;
};

export type WorkbenchOrgDepartment = {
  id: string;
  parentId: string | null;
  name: string;
  fullPath: string;
  memberCount: number;
  members: WorkbenchOrgMember[];
};

/** Public organization directory projected for sandboxed workbenches; never includes emails, phones, or credentials. */
export type WorkbenchOrgDirectory = {
  organizationName: string;
  currentUserId?: string;
  departments: WorkbenchOrgDepartment[];
  unassignedMembers: WorkbenchOrgMember[];
  members: WorkbenchOrgMember[];
};

function normalizeOrgMember(raw: unknown): WorkbenchOrgMember | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 128) : '';
  if (!id) return null;
  const username = typeof obj.username === 'string' ? obj.username.trim().slice(0, 128) : '';
  const rawDisplay = obj.displayName ?? obj.display_name;
  const displayName =
    typeof rawDisplay === 'string' && rawDisplay.trim()
      ? rawDisplay.trim().slice(0, 200)
      : username || id;
  const department = typeof obj.department === 'string' ? obj.department.trim().slice(0, 200) : '';
  const role = typeof obj.role === 'string' ? obj.role.trim().slice(0, 64) : '';
  return { id, username, displayName, department, role };
}

/** Normalize Edge snake_case or camelCase org directory payload with deduplicated flat member list. */
export function normalizeWorkbenchOrgDirectory(raw: unknown): WorkbenchOrgDirectory | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const rawOrgName = obj.organizationName ?? obj.organization_name;
  const organizationName = typeof rawOrgName === 'string' ? rawOrgName.trim().slice(0, 200) : '';
  const rawCurrentUserId = obj.currentUserId ?? obj.current_user_id;
  const currentUserId =
    typeof rawCurrentUserId === 'string' && rawCurrentUserId.trim()
      ? rawCurrentUserId.trim().slice(0, 128)
      : undefined;

  const memberById = new Map<string, WorkbenchOrgMember>();
  const recordMember = (item: unknown): WorkbenchOrgMember | null => {
    const normalized = normalizeOrgMember(item);
    if (!normalized) return null;
    if (!memberById.has(normalized.id)) {
      memberById.set(normalized.id, normalized);
    }
    return normalized;
  };

  const rawDepts = Array.isArray(obj.departments) ? obj.departments : [];
  const departments: WorkbenchOrgDepartment[] = [];
  for (const item of rawDepts) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const dept = item as Record<string, unknown>;
    const name = typeof dept.name === 'string' ? dept.name.trim().slice(0, 200) : '';
    if (!name) continue;
    const rawFullPath = dept.fullPath ?? dept.full_path;
    const fullPath =
      typeof rawFullPath === 'string' && rawFullPath.trim() ? rawFullPath.trim().slice(0, 500) : name;
    const rawId = dept.id;
    const id = typeof rawId === 'string' && rawId.trim() ? rawId.trim().slice(0, 160) : fullPath;
    const rawParentId = dept.parentId ?? dept.parent_id;
    const parentId =
      typeof rawParentId === 'string' && rawParentId.trim() ? rawParentId.trim().slice(0, 160) : null;
    const rawMembers = Array.isArray(dept.members) ? dept.members : [];
    const deptMembers: WorkbenchOrgMember[] = [];
    for (const m of rawMembers) {
      const normalized = recordMember(m);
      if (normalized) deptMembers.push(normalized);
    }
    const rawCount = dept.memberCount ?? dept.member_count;
    const memberCount =
      typeof rawCount === 'number' && Number.isFinite(rawCount) && rawCount >= 0
        ? Math.floor(rawCount)
        : deptMembers.length;
    departments.push({ id, parentId, name, fullPath, memberCount, members: deptMembers });
  }

  const rawUnassigned = Array.isArray(obj.unassignedMembers)
    ? obj.unassignedMembers
    : Array.isArray(obj.unassigned_members)
      ? obj.unassigned_members
      : [];
  const unassignedMembers: WorkbenchOrgMember[] = [];
  for (const m of rawUnassigned) {
    const normalized = recordMember(m);
    if (normalized) unassignedMembers.push(normalized);
  }

  if (Array.isArray(obj.members)) {
    for (const m of obj.members) {
      recordMember(m);
    }
  }

  return {
    organizationName,
    ...(currentUserId ? { currentUserId } : {}),
    departments,
    unassignedMembers,
    members: [...memberById.values()],
  };
}

export type WorkbenchCurrentUserOrganization = {
  id: string;
  name: string;
};

/** Public current-user identity exposed to sandboxed workbenches; never includes tokens or email. */
export type WorkbenchCurrentUser = {
  id: string;
  displayName: string;
  username?: string;
  avatarUrl?: string | null;
  role?: string;
  department?: string;
  organization?: WorkbenchCurrentUserOrganization | null;
  source: 'edge' | 'seed';
};

/** Validate and project a host `user.current` response into a safe WorkbenchCurrentUser object. */
export function normalizeWorkbenchCurrentUser(raw: unknown): WorkbenchCurrentUser | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 128) : '';
  const displayName = typeof obj.displayName === 'string' ? obj.displayName.trim().slice(0, 200) : '';
  if (!id || !displayName) return null;
  const source = obj.source === 'edge' ? 'edge' : obj.source === 'seed' ? 'seed' : null;
  if (!source) return null;

  let avatarUrl: string | null | undefined;
  if (obj.avatarUrl === null) {
    avatarUrl = null;
  } else if (typeof obj.avatarUrl === 'string' && obj.avatarUrl.trim() && obj.avatarUrl.length <= 16_384) {
    try {
      const parsed = new URL(obj.avatarUrl);
      if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) {
        avatarUrl = parsed.href;
      } else {
        avatarUrl = null;
      }
    } catch {
      avatarUrl = null;
    }
  }

  let organization: WorkbenchCurrentUserOrganization | null | undefined;
  if (obj.organization === null) {
    organization = null;
  } else if (obj.organization && typeof obj.organization === 'object' && !Array.isArray(obj.organization)) {
    const orgObj = obj.organization as Record<string, unknown>;
    const orgId = typeof orgObj.id === 'string' ? orgObj.id.trim().slice(0, 200) : '';
    const orgName = typeof orgObj.name === 'string' ? orgObj.name.trim().slice(0, 200) : '';
    if (orgId && orgName) organization = { id: orgId, name: orgName };
  }

  const username = typeof obj.username === 'string' && obj.username.trim() ? obj.username.trim().slice(0, 128) : undefined;
  const role = typeof obj.role === 'string' && obj.role.trim() ? obj.role.trim().slice(0, 64) : undefined;
  const department =
    typeof obj.department === 'string' && obj.department.trim() ? obj.department.trim().slice(0, 200) : undefined;

  return {
    id,
    displayName,
    ...(username ? { username } : {}),
    ...(avatarUrl !== undefined ? { avatarUrl } : {}),
    ...(role ? { role } : {}),
    ...(department ? { department } : {}),
    ...(organization !== undefined ? { organization } : {}),
    source,
  };
}

export type WorkbenchCopilotStarterPrompt = {
  label: string;
  prompt: string;
};

export type WorkbenchCopilotConfig = {
  name?: string;
  icon?: string;
  badge?: string;
  placeholder?: string;
  instructions?: string;
  starterPrompts?: WorkbenchCopilotStarterPrompt[];
};

export type WorkbenchActionMetricPolarity = 'lower-is-better' | 'higher-is-better' | 'neutral';

export type WorkbenchActionMetricDelta = {
  label: string;
  before?: number | string;
  after: number | string;
  unit?: string;
  polarity?: WorkbenchActionMetricPolarity;
};

export type WorkbenchActionButtonVariant = 'primary' | 'secondary' | 'destructive';

export type WorkbenchActionQuickAction = {
  label: string;
  action: string;
  args?: Record<string, unknown>;
  variant?: WorkbenchActionButtonVariant;
};

export type WorkbenchActionPresentation = {
  title?: string;
  summary?: string;
  metrics?: WorkbenchActionMetricDelta[];
  actions?: WorkbenchActionQuickAction[];
};

export type WorkbenchActionResult<TData = unknown> = {
  ok: boolean;
  summary?: string;
  data?: TData;
  presentation?: WorkbenchActionPresentation;
};

export function normalizeWorkbenchCopilotConfig(raw: unknown): WorkbenchCopilotConfig | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 40) : '';
  const rawIcon = typeof obj.icon === 'string' ? obj.icon.trim().toLowerCase().slice(0, 48) : '';
  const icon = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rawIcon) ? rawIcon : '';
  const badge = typeof obj.badge === 'string' ? obj.badge.trim().slice(0, 24) : '';
  const placeholder = typeof obj.placeholder === 'string' ? obj.placeholder.trim().slice(0, 160) : '';
  const instructions =
    typeof obj.instructions === 'string'
      ? obj.instructions.trim().slice(0, WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS)
      : '';
  const starterPrompts: WorkbenchCopilotStarterPrompt[] = [];
  if (Array.isArray(obj.starterPrompts)) {
    for (const item of obj.starterPrompts) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const rec = item as Record<string, unknown>;
      const label = typeof rec.label === 'string' ? rec.label.trim().slice(0, 40) : '';
      const prompt = typeof rec.prompt === 'string' ? rec.prompt.trim().slice(0, 1_000) : '';
      if (!label || !prompt) continue;
      starterPrompts.push({ label, prompt });
      if (starterPrompts.length >= 8) break;
    }
  }
  const normalized: WorkbenchCopilotConfig = {
    ...(name ? { name } : {}),
    ...(icon ? { icon } : {}),
    ...(badge ? { badge } : {}),
    ...(placeholder ? { placeholder } : {}),
    ...(instructions ? { instructions } : {}),
    ...(starterPrompts.length > 0 ? { starterPrompts } : {}),
  };
  return Object.keys(normalized).length > 0 ? normalized : null;
}

export type WorkbenchCopilotActionDescriptor = {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
};

export type WorkbenchCopilotStateSnapshot = {
  actions: WorkbenchCopilotActionDescriptor[];
  context: Record<string, unknown>;
  copilot?: WorkbenchCopilotConfig | null;
};

export const WORKBENCH_COPILOT_REFERENCE_MAX_ITEMS = 12;
export const WORKBENCH_COPILOT_REFERENCE_MAX_DATA_CHARS = 16_000;
export const WORKBENCH_COPILOT_QUOTE_MAX_PROMPT_CHARS = 4_000;

export type WorkbenchCopilotReferenceInput = {
  /** Stable business identifier (e.g. "sku:14010002" or "po:PO-2026-008"); used to deduplicate/update existing references. */
  id?: string;
  /** Short category badge displayed in the Copilot reference tray (e.g. "SKU", "订单", "客户"). */
  kind?: string;
  /** Concise human-readable title shown in the reference pill and chat bubble. */
  label: string;
  /** Optional 1-2 line summary shown below the title in the preview card. */
  summary?: string;
  /** Optional structured business payload forwarded to the Copilot model (row object, IDs, metrics, etc.). */
  data?: unknown;
  /** Optional logical source identifier or UI path. */
  source?: string;
};

export type NormalizedWorkbenchCopilotReference = {
  id: string;
  kind?: string;
  label: string;
  summary?: string;
  data?: unknown;
  source?: string;
};

export type WorkbenchCopilotQuoteOptions = {
  /** Optional draft prompt pre-filled into the Copilot composer (or sent immediately when `autoSend: true`). */
  prompt?: string;
  /** Automatically send the prompt with the attached references instead of waiting for user input. Defaults to false. */
  autoSend?: boolean;
  /** Replace any currently attached references instead of appending/updating. Defaults to false. */
  replace?: boolean;
  /** Automatically expand the host Copilot drawer/floating panel. Defaults to true. */
  open?: boolean;
};

export type WorkbenchOpenCopilotOptions = {
  /** Optional business reference(s) to attach when opening Copilot. */
  references?: WorkbenchCopilotReferenceInput | WorkbenchCopilotReferenceInput[];
  /** Optional draft prompt to pre-fill (or send when `autoSend: true`). */
  prompt?: string;
  /** Automatically send immediately after opening. Defaults to false. */
  autoSend?: boolean;
  /** Replace existing attached references when `references` are supplied. Defaults to false. */
  replace?: boolean;
};

function sanitizeCopilotReferenceData(raw: unknown): unknown {
  if (raw === undefined) return undefined;
  try {
    const seen = new WeakSet<object>();
    const serialized = JSON.stringify(raw, (_key, value) => {
      if (typeof value === 'bigint') return value.toString();
      if (typeof value === 'function' || typeof value === 'symbol') return undefined;
      if (value && typeof value === 'object') {
        if (seen.has(value)) return '[Circular]';
        seen.add(value);
      }
      return value;
    });
    if (serialized === undefined) return undefined;
    if (serialized.length > WORKBENCH_COPILOT_REFERENCE_MAX_DATA_CHARS) {
      return {
        _truncated: true,
        preview: serialized.slice(0, WORKBENCH_COPILOT_REFERENCE_MAX_DATA_CHARS),
      };
    }
    return JSON.parse(serialized);
  } catch {
    return String(raw).slice(0, 1_000);
  }
}

export function normalizeWorkbenchCopilotReference(
  raw: unknown,
  fallbackIndex = 1,
): NormalizedWorkbenchCopilotReference | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 160) : '';
  if (!label) return null;
  const kind = typeof obj.kind === 'string' ? obj.kind.trim().slice(0, 32) : '';
  const summary = typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 600) : '';
  const source = typeof obj.source === 'string' ? obj.source.trim().slice(0, 200) : '';
  const rawId = typeof obj.id === 'string' ? obj.id.trim().slice(0, 128) : '';
  const id = rawId || `${kind || 'ref'}:${label}`.slice(0, 128) || `ref-${fallbackIndex}`;
  const data = sanitizeCopilotReferenceData(obj.data);
  return {
    id,
    ...(kind ? { kind } : {}),
    label,
    ...(summary ? { summary } : {}),
    ...(data !== undefined ? { data } : {}),
    ...(source ? { source } : {}),
  };
}

export function normalizeWorkbenchCopilotReferences(
  raw: unknown,
): NormalizedWorkbenchCopilotReference[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  const byId = new Map<string, NormalizedWorkbenchCopilotReference>();
  for (let i = 0; i < list.length; i += 1) {
    const normalized = normalizeWorkbenchCopilotReference(list[i], i + 1);
    if (!normalized) continue;
    byId.set(normalized.id, normalized);
    if (byId.size >= WORKBENCH_COPILOT_REFERENCE_MAX_ITEMS) break;
  }
  return Array.from(byId.values());
}

export type WorkbenchDataInvalidationEvent = {
  scope: 'collection' | 'db' | 'kv' | 'cloud' | 'all';
  target?: string;
};

export type SeedBrowserTabSummary = {
  id: string;
  title: string;
  url: string;
  active: boolean;
};

export type SeedBrowserPlaybookInputSpec = {
  key: string;
  label: string;
  type: 'string' | 'number' | 'date';
  default?: string;
  example?: string;
};

export type SeedBrowserPlaybookOutputSpec = {
  key: string;
  kind: 'table' | 'file' | 'receipt';
  label: string;
  accept?: string[];
};

export type SeedBrowserPlaybookSummary = {
  id: string;
  name: string;
  description: string;
  site_origin: string;
  start_url: string;
  risk_level: 'read' | 'write' | 'external_impact';
  inputs: SeedBrowserPlaybookInputSpec[];
  outputs: SeedBrowserPlaybookOutputSpec[];
  step_count: number;
  created_at: string;
  updated_at: string;
  last_run_at?: string;
  run_count: number;
};

export type SeedBrowserTableOutput = {
  title?: string;
  columns: string[];
  row_count: number;
  rows: Array<Record<string, string>>;
};

export type SeedBrowserPlaybookDownload = {
  filename: string;
  save_path: string;
  mime_type?: string;
  url?: string;
  tab_id?: string;
};

export type SeedBrowserLongScreenshotFrameMeta = {
  frame_index: number;
  scroll_top_before: number;
  scroll_top_after: number;
  actual_delta_css: number;
  capture_ms: number;
  frame_changed: boolean;
  diff_score: number;
};

export type SeedBrowserLongScreenshotArgs = {
  tab_id?: string;
  target?: string;
  scroll_container?: string;
  max_frames?: number;
  max_height?: number;
  step_px?: number;
  wait_ms?: number;
  timeout_ms?: number;
  frame_timeout_ms?: number;
  end_marker_text?: string;
  end_marker_selector?: string;
  format?: 'jpeg' | 'png';
  quality?: number;
  include_base64?: boolean;
};

export type SeedBrowserLongScreenshotResult = {
  ok: true;
  tab_id: string;
  url: string;
  title: string;
  save_path: string;
  mime_type: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  css_width: number;
  css_height: number;
  frames_captured: number;
  reached_end: boolean;
  stop_reason: 'reached_bottom' | 'end_marker' | 'max_frames' | 'max_height' | 'scroll_stalled' | 'single_frame';
  truncated_reason?: 'max_frames' | 'max_height' | 'scroll_stalled';
  displacements: SeedBrowserLongScreenshotFrameMeta[];
  total_duration_ms: number;
  image_base64?: string;
};

export type SeedBrowserMediaResource = {
  resource_id: string;
  url: string;
  kind: 'video' | 'audio' | 'manifest_hls' | 'manifest_dash' | 'media';
  format: string;
  mime_type: string;
  filename_hint?: string;
  content_length?: number;
  is_partial_range: boolean;
  request_count: number;
  drm_protected: boolean;
  source: 'network' | 'dom' | 'metadata' | 'manifest_variant';
  width?: number;
  height?: number;
  bandwidth?: number;
  codecs?: string;
  language?: string;
  label?: string;
  observed_at: string;
};

export type SeedBrowserMediaInspectResult = {
  tab_id: string;
  url: string;
  title: string;
  drm_detected: boolean;
  resources: SeedBrowserMediaResource[];
};

export type SeedBrowserSaveMediaArgs = {
  tab_id?: string;
  resource_id?: string;
  url?: string;
  filename?: string;
  max_bytes?: number;
  timeout_ms?: number;
};

export type SeedBrowserSaveMediaResult = {
  ok: true;
  tab_id: string;
  resource_id: string;
  url: string;
  save_path: string;
  filename: string;
  mime_type: string;
  bytes: number;
  duration_ms: number;
  assembled_segments?: number;
};

export type SeedBrowserPlaybookRunResult = {
  ok: boolean;
  playbook_id: string;
  playbook_name: string;
  run_mode: 'deterministic' | 'healed';
  steps_total: number;
  steps_executed: number;
  outputs: Record<
    string,
    | SeedBrowserTableOutput
    | SeedBrowserLongScreenshotResult
    | SeedBrowserSaveMediaResult
    | { item_count: number; items: string[] }
    | { text: string }
    | SeedBrowserPlaybookDownload
    | SeedBrowserPlaybookDownload[]
    | unknown
  >;
  downloads: SeedBrowserPlaybookDownload[];
  tab_id?: string;
  final_url: string;
  final_title: string;
  error?: string;
};

export type SeedBrowserNavigateArgs = {
  action?: 'goto' | 'back' | 'forward' | 'reload' | 'wait';
  tab_id?: string;
  url?: string;
  wait_for_text?: string;
  wait_for_selector?: string;
  timeout_ms?: number;
  required?: boolean;
};

export type SeedBrowserRunPlaybookArgs = {
  playbook_id?: string;
  yaml?: string;
  params?: Record<string, unknown>;
  tab_id?: string;
  background?: boolean;
  silent_background?: boolean;
  on_login_required?: 'handover' | 'fail';
  keep_tab_open?: boolean;
  tab_ttl_ms?: number;
};

export type SeedBrowserSavePlaybookArgs = {
  yaml: string;
  id?: string;
};

export type SeedBrowserSavePlaybookResult = {
  ok: boolean;
  playbook: SeedBrowserPlaybookSummary;
  yaml: string;
};

export type SeedBrowserOpenArgs = {
  tab_id?: string;
  url?: string;
  new_tab?: boolean;
  focus_window?: boolean;
};

export type SeedBrowserOpenResult = {
  ok: true;
  tab_id: string;
  url: string;
  title: string;
  opened_view: boolean;
};

export type SeedBrowserHandoverArgs = {
  tab_id?: string;
  reason: 'login' | 'captcha' | 'payment' | 'two_factor' | 'manual';
  message: string;
  wait_for_url_change?: boolean;
  open_view?: boolean;
  timeout_ms?: number;
};

export type SeedBrowserHandoverResult = {
  resumed: boolean;
  reason: string;
  url: string;
  title: string;
};

export type SeedBrowserCapabilityMethods = {
  open: {
    args: SeedBrowserOpenArgs;
    result: SeedBrowserOpenResult;
  };
  tabs: {
    args: { action: 'list' | 'new' | 'switch' | 'close'; tab_id?: string; url?: string; background?: boolean };
    result: { active_tab_id: string | null; created_tab_id?: string; tabs: SeedBrowserTabSummary[] };
  };
  navigate: {
    args: SeedBrowserNavigateArgs;
    result: { tab_id: string; url: string; title: string; loaded: boolean };
  };
  snapshot: {
    args: { tab_id?: string; include_offscreen?: boolean; max_elements?: number };
    result: {
      tab_id: string;
      url: string;
      title: string;
      is_login_page: boolean;
      element_count: number;
      elements: Array<{ ref: string; role: string; name: string; value?: string }>;
      text_excerpt: string;
    };
  };
  screenshot: {
    args: {
      tab_id?: string;
      ref?: string;
      selector?: string;
      annotate_refs?: boolean;
      format?: 'jpeg' | 'png';
      quality?: number;
      timeout_ms?: number;
    };
    result: { tab_id: string; url: string; title: string; mime_type: string; image_base64: string };
  };
  capture_long_screenshot: {
    args: SeedBrowserLongScreenshotArgs;
    result: SeedBrowserLongScreenshotResult;
  };
  diagnostics: {
    args: { domain?: string; tab_id?: string; kind?: string; limit?: number };
    result: { count: number; events: Array<Record<string, unknown>> };
  };
  read: {
    args: {
      tab_id?: string;
      mode?: 'markdown' | 'text' | 'console' | 'network' | 'media';
      selector?: string;
      max_chars?: number;
      inspect_manifests?: boolean;
    };
    result: {
      tab_id: string;
      url: string;
      title: string;
      content: string;
      entries?: unknown[];
      media?: SeedBrowserMediaInspectResult;
    };
  };
  save_media: {
    args: SeedBrowserSaveMediaArgs;
    result: SeedBrowserSaveMediaResult;
  };
  handover: {
    args: SeedBrowserHandoverArgs;
    result: SeedBrowserHandoverResult;
  };
  list_playbooks: {
    args: Record<string, never>;
    result: { playbooks: SeedBrowserPlaybookSummary[] };
  };
  run_playbook: {
    args: SeedBrowserRunPlaybookArgs;
    result: SeedBrowserPlaybookRunResult;
  };
  save_playbook: {
    args: SeedBrowserSavePlaybookArgs;
    result: SeedBrowserSavePlaybookResult;
  };
};

export interface SeedCapabilityInvokeFn {
  <M extends keyof SeedBrowserCapabilityMethods>(
    capability: 'browser',
    method: M,
    args?: SeedBrowserCapabilityMethods[M]['args'],
  ): Promise<SeedBrowserCapabilityMethods[M]['result']>;
  <T = unknown, C extends string = string>(
    capability: C extends 'browser' ? never : C,
    method: string,
    args?: Record<string, unknown>,
  ): Promise<T>;
}

export type UseBrowserPlaybookOptions<TRow extends Record<string, unknown> = Record<string, string>> = {
  /** Which key inside `res.outputs` holds the extracted table (defaults to the first table output found). */
  outputKey?: string;
  /** Default playbook input parameters merged with per-run `params`. */
  defaultParams?: Record<string, unknown>;
  /** Optional target Delegate browser tab ID. */
  tabId?: string;
  /** Run in a dedicated silent background tab without stealing focus or hijacking active tab. */
  background?: boolean;
  /** Login behavior in background mode ('handover' notifies user to take over; 'fail' errors immediately). */
  onLoginRequired?: 'handover' | 'fail';
  /** Keep the background tab open under a bounded lease after completion and return its tab_id. */
  keepTabOpen?: boolean;
  /** Optional lease duration in milliseconds when `keepTabOpen` is true. */
  tabTtlMs?: number;
  /** Optional column rename map (`{ '原始表头': 'field_key' }`) applied before `mapRow`. */
  columnMap?: Record<string, string>;
  /** Optional custom row transformer (applied after `columnMap`). */
  mapRow?: (row: Record<string, string>, index: number) => TRow;
  /** Optional Edge managed collection key; when set, extracted rows are automatically upserted and invalidated. */
  syncToCollection?: string;
  /** Optional deduplication key column(s) passed to `upsertMany` when `syncToCollection` is configured. */
  upsertOn?: string[];
  /** Optional inline YAML playbook (used when no saved or `workbench:<slug>` playbookId is provided). */
  yaml?: string;
};

export type BrowserPlaybookHookRunResult<TRow extends Record<string, unknown> = Record<string, string>> = {
  ok: true;
  playbookId: string;
  playbookName: string;
  runMode: 'deterministic' | 'healed';
  outputKey: string | null;
  columns: string[];
  rows: TRow[];
  rawRows: Array<Record<string, string>>;
  rowCount: number;
  syncedCount: number;
  outputs: SeedBrowserPlaybookRunResult['outputs'];
  downloads: SeedBrowserPlaybookDownload[];
  finalUrl: string;
  finalTitle: string;
  durationMs: number;
  ranAt: string;
  raw: SeedBrowserPlaybookRunResult;
};

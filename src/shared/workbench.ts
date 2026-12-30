import type {
  DataCatalog,
  DatasetQuery,
  DatasetQueryResult,
  SeedAppImportInspection,
  WorkbenchAppMeta,
  WorkbenchGitCommit,
  WorkbenchManifest,
  WorkbenchTemplateId,
  WorkbenchThemeBinding,
  WorkbenchVerifyResult,
} from '@motus-ai/seed-sdk/workbench/contracts';
import type { DiagnosticTraceContext } from './diagnostic-trace';

export type WorkbenchBundleSource = 'published' | 'staging';

export type WorkbenchWebSnapshotBinaryAsset = {
  mime_type: string;
  filename: string;
  size: number;
  data_base64: string;
};

export type WorkbenchWebSnapshotPayload = {
  version: 1;
  captured_at: string;
  bundle: {
    bundle_js: string;
    app_css: string;
    bundle_hash: string;
  };
  style: {
    theme: 'light' | 'dark';
    locale?: string;
    base_css?: string;
    theme_css?: string;
    tokens?: Record<string, string>;
    local_prefs?: Record<string, string>;
  };
  data: {
    collections?: Record<
      string,
      {
        kind?: 'managed_collection' | 'external_dataset';
        rows: Array<Record<string, unknown>>;
        total?: number | null;
        truncated?: boolean;
        fetched_at?: string;
      }
    >;
    datasets?: Record<
      string,
      {
        rows: Array<Record<string, unknown>>;
        total?: number | null;
        truncated?: boolean;
        fetched_at?: string;
        cache_policy?: { kind: 'no_store' | 'ttl' | 'allow_local'; ttl_seconds?: number };
      }
    >;
    db_tables?: Record<string, Array<Record<string, unknown>>>;
    kv?: Record<string, unknown>;
    cloud_collections?: Record<
      string,
      {
        space_id?: string;
        revision?: number;
        records: Array<Record<string, unknown>>;
      }
    >;
    catalog?: unknown;
    functions?: unknown;
    current_user?: Record<string, unknown> | null;
    org_directory?: Record<string, unknown> | null;
    files?: Record<string, WorkbenchWebSnapshotBinaryAsset>;
    dataset_assets?: Record<string, WorkbenchWebSnapshotBinaryAsset>;
    rpc_cache?: Record<string, unknown>;
  };
};

export type WorkbenchPublishedBundle = {
  appId: string;
  bundleHash: string;
  bundleJs: string;
  appCss: string;
  updatedAt: string;
  source?: WorkbenchBundleSource;
};

export type WorkbenchRuntimeErrorReport = {
  appId: string;
  message: string;
  stack?: string;
  timestamp: string;
};

export type WorkbenchExternalDebugSource = {
  id?: string;
  label?: string;
  transport?: string;
  version?: string;
};

export type WorkbenchExternalDebugSession = {
  appId: string;
  source: WorkbenchExternalDebugSource;
  watching: boolean;
  startedAt: string;
  lastUpdatedAt: string;
  bundleHash?: string;
};

export type WorkbenchSnapshot = {
  ready: boolean;
  rootDir: string;
  manifest: WorkbenchManifest;
  catalog: DataCatalog | null;
  bundles: Record<string, { bundleHash: string; updatedAt: string }>;
  lastRuntimeErrors: Record<string, WorkbenchRuntimeErrorReport>;
  externalDebugSessions?: Record<string, WorkbenchExternalDebugSession>;
  stagedDraftAppIds?: string[];
  unbuiltAppIds?: string[];
  pendingAskAppIds?: string[];
  cloudDirtyAppIds?: string[];
};

export type WorkbenchUpstreamSyncManifest = {
  upstreamHeadCommitId: string | null;
  upstreamTitle: string | null;
  pendingCommits: Array<{ seq: number; author_name: string; message: string }>;
  appliedFiles: string[];
  deletedFiles: string[];
  conflictFiles: Array<{
    path: string;
    upstream_status: string;
    local_status: string;
    reason: 'overlapping' | 'local_unpushed';
  }>;
  verifyIssues?: string[];
  preparedAt: string;
};

export type WorkbenchAppInspection = {
  appId: string;
  meta: WorkbenchAppMeta | null;
  fileList?: string[];
  fileStats?: Record<string, { lines: number; chars: number; staged?: boolean }>;
  files: Record<string, string>;
  stagingFiles: Record<string, string>;
  ddl: string[];
  samples: Record<string, Array<Record<string, unknown>>>;
  edgeCatalog?: Record<string, unknown> | null;
  commits: WorkbenchGitCommit[];
  lastRuntimeError?: WorkbenchRuntimeErrorReport;
  upstreamSync?: WorkbenchUpstreamSyncManifest | null;
};

export type WorkbenchRuntimeStartConfig = {
  rootDir: string;
  locale: string;
  appVersion: string;
  tscBinaryPath?: string;
  scopeOrgId?: string | null;
};

export type WorkbenchRuntimeOperation =
  | { type: 'health' }
  | { type: 'snapshot' }
  | { type: 'user.current' }
  | { type: 'org.directory' }
  | { type: 'scope.set'; organizationId: string | null }
  | { type: 'bootstrap'; seedCapabilitiesDts?: string; catalog?: DataCatalog | null }
  | {
      type: 'app.create';
      id: string;
      name: string;
      description?: string;
      icon?: string;
      template?: WorkbenchTemplateId;
      datasets?: string[];
      datasetProviders?: Record<string, string>;
      capabilities?: string[];
      theme?: WorkbenchThemeBinding | null;
    }
  | { type: 'app.delete'; appId: string; dropManagedCollections?: boolean }
  | {
      type: 'app.update';
      appId: string;
      name?: string;
      pinned?: boolean;
      theme?: WorkbenchThemeBinding | null;
      folderId?: string | null;
      order?: number;
    }
  | { type: 'folder.create'; name: string; parentId?: string | null; id?: string }
  | { type: 'folder.update'; folderId: string; name?: string; parentId?: string | null; order?: number }
  | { type: 'folder.delete'; folderId: string }
  | {
      type: 'tree.reorder';
      folderUpdates?: Array<{ folderId: string; parentId: string | null; order: number }>;
      appUpdates?: Array<{ appId: string; folderId: string | null; order: number; pinned?: boolean }>;
    }
  | { type: 'app.select'; appId: string }
  | {
      type: 'app.inspect';
      appId?: string;
      files?: string[];
      runtimeSymbols?: string[];
      includeCatalog?: boolean;
      includeUiCatalog?: boolean;
      includeManifestAll?: boolean;
    }
  | {
      type: 'app.read_file';
      appId: string;
      path: string;
      source?: 'auto' | 'staging' | 'published' | 'upstream' | 'upstream_base';
      startLine?: number;
      endLine?: number;
    }
  | {
      type: 'staging.write';
      appId: string;
      files?: Record<string, string>;
      edits?: Array<{ path: string; oldText: string; newText: string }>;
      deleteFiles?: string[];
    }
  | { type: 'packages.install'; appId: string; packages: string[] }
  | { type: 'packages.remove'; appId: string; packages: string[] }
  | {
      type: 'app.verify';
      appId: string;
      target?: 'staging' | 'published';
      runTypecheck?: boolean;
      allowedForeignCollections?: string[];
    }
  | {
      type: 'app.publish';
      appId: string;
      commitMessage?: string;
      sessionId?: string;
      userIntent?: string;
      allowDestructiveSchema?: boolean;
      allowedForeignCollections?: string[];
    }
  | { type: 'app.bundle'; appId: string; source?: WorkbenchBundleSource }
  | { type: 'app.runtime_error'; appId: string; message: string; stack?: string }
  | { type: 'git.log'; appId?: string; limit?: number }
  | { type: 'git.diff'; appId: string; oid?: string }
  | { type: 'git.revert'; appId: string; oid: string; restoreData?: boolean }
  | { type: 'db.query'; appId: string; table: string; providerPluginId?: string; where?: Record<string, unknown>; orderBy?: string; desc?: boolean; limit?: number }
  | { type: 'db.insert'; appId: string; table: string; row: Record<string, unknown> }
  | { type: 'db.update'; appId: string; table: string; id: string | number; patch: Record<string, unknown> }
  | { type: 'db.delete'; appId: string; table: string; id: string | number }
  | { type: 'kv.get'; appId: string; key: string }
  | { type: 'kv.set'; appId: string; key: string; value: unknown }
  | { type: 'dataset.query'; appId: string; datasetId: string; providerPluginId?: string; query?: Partial<DatasetQuery> }
  | { type: 'dataset.asset.read'; appId: string; datasetId: string; providerPluginId?: string; recordId: string | number; field: string }
  | { type: 'cloud.available' }
  | { type: 'cloud.select_provider'; providerPluginId: string }
  | { type: 'cloud.bind_provider'; appId: string; providerPluginId: string }
  | { type: 'cloud.list'; providerPluginId?: string }
  | { type: 'cloud.badges.list'; providerPluginId?: string }
  | { type: 'cloud.badges.clear'; workbenchId: string; providerPluginId?: string }
  | {
      type: 'sidebar.badges.sync';
      scopeKey: string;
      badges: Record<
        string,
        { count: number; dot: boolean; tone: string; updatedAt?: string }
      >;
    }
  | {
      type: 'cloud.publish';
      appId: string;
      providerPluginId?: string;
      commitMessage?: string;
      adoptedUpstreamCommitId?: string;
      recreate?: boolean;
      copilot?: import('@motus-ai/seed-sdk/workbench').WorkbenchCopilotConfig | null;
    }
  | { type: 'cloud.local_status'; appId: string }
  | { type: 'cloud.unbind'; appId: string }
  | { type: 'cloud.shares'; appId: string }
  | {
      type: 'cloud.share';
      appId: string;
      targetType: 'user' | 'department' | 'org' | 'public';
      targetValue: string;
      permission: 'view_only' | 'allow_fork';
      dataAccess: 'read' | 'read_write';
    }
  | { type: 'cloud.revoke_share'; appId: string; shareId: string }
  | { type: 'cloud.directory'; providerPluginId?: string }
  | {
      type: 'cloud.sync_shares';
      appId: string;
      targets: Array<{ targetType: 'org' | 'department' | 'user'; targetValue: string }>;
      permission: 'view_only' | 'allow_fork';
      dataAccess: 'read' | 'read_write';
    }
  | {
      type: 'cloud.list_web_snapshots';
      appId: string;
    }
  | {
      type: 'cloud.set_web_snapshots_enabled';
      appId: string;
      enabled: boolean;
    }
  | {
      type: 'cloud.create_web_snapshot';
      appId: string;
      payload: WorkbenchWebSnapshotPayload;
      title?: string;
      theme?: 'light' | 'dark';
      accessMode: 'public' | 'passcode';
      passcode?: string;
      expiresInDays?: number | null;
    }
  | {
      type: 'cloud.revoke_web_snapshot';
      appId: string;
      snapshotId: string;
    }
  | {
      type: 'cloud.workmate_mode';
      appId: string;
      workmateMode: 'off' | 'org' | 'cross_org';
    }
  | {
      type: 'cloud.copilot_model';
      appId: string;
      copilotModelId: string | null;
      copilotThinking?: string | null;
    }
  | { type: 'cloud.publish_channels'; providerPluginId?: string }
  | { type: 'cloud.channel_publications'; appId: string }
  | {
      type: 'cloud.update_channel_publication';
      appId: string;
      channel: string;
      visibility: 'off' | 'org' | 'custom';
      dataAccess?: 'read' | 'read_write';
      departmentIds?: string[];
      userIds?: string[];
    }
  | { type: 'cloud.open_shared'; workbenchId: string; providerPluginId?: string }
  | { type: 'cloud.fork'; workbenchId: string; title?: string; dataMode?: 'shared' | 'isolated'; providerPluginId?: string }
  | { type: 'cloud.refresh_access'; appId: string; includeOwner?: boolean; syncCode?: boolean }
  | { type: 'cloud.sync_status'; appId: string }
  | { type: 'cloud.upstream_diff'; appId: string }
  | { type: 'cloud.prepare_upstream_sync'; appId: string }
  | { type: 'cloud.dismiss_sync'; appId: string; upstreamCommitId?: string }
  | { type: 'cloud.data.list'; appId: string; collection: string; sinceRevision?: number; limit?: number }
  | {
      type: 'cloud.data.upsert';
      appId: string;
      collection: string;
      recordKey: string;
      data: Record<string, unknown>;
      expectedVersion?: number;
    }
  | { type: 'cloud.data.delete'; appId: string; collection: string; recordKey: string }
  | { type: 'edge.command'; appId: string; command: Record<string, unknown> }
  | { type: 'edge.auth_reset' }
  | { type: 'collection.sync'; appId: string; spec: Record<string, unknown> }
  | { type: 'collection.delete'; appId: string; name: string }
  | { type: 'function.get'; appId?: string; cloudWorkbenchId?: string; providerPluginId?: string; key: string; summaryOnly?: boolean }
  | { type: 'function.sync'; appId: string; key: string; spec: Record<string, unknown>; sourceDir?: string }
  | { type: 'function.delete'; appId: string; key: string }
  | {
      type: 'reference.inspect';
      source: 'local' | 'cloud';
      appId?: string;
      cloudWorkbenchId?: string;
      providerPluginId?: string;
      includeSource?: boolean;
      files?: string[];
    }
  | {
      type: 'reference.read_file';
      source: 'local' | 'cloud';
      appId?: string;
      cloudWorkbenchId?: string;
      providerPluginId?: string;
      path: string;
      startLine?: number;
      endLine?: number;
    }
  | {
      type: 'function.test';
      appId: string;
      key: string;
      action?: string;
      input?: Record<string, unknown>;
      async?: boolean;
      lockKey?: string;
      wait?: boolean;
    }
  | { type: 'function.runs'; appId: string; key: string; limit?: number }
  | { type: 'migration.inspect_legacy_sqlite'; appId: string }
  | { type: 'migration.run_legacy_sqlite'; appId: string }
  | { type: 'seedapp.inspect'; archivePath: string }
  | {
      type: 'seedapp.import';
      archivePath: string;
      approvedDatasets: string[];
      approvedCapabilities: string[];
      conflictStrategy?: 'copy' | 'overwrite';
    }
  | { type: 'seedapp.pack'; appId: string; outputFile: string }
  | { type: 'template.sample_preview'; appId: string }
  | {
      type: 'template.pack_archive';
      appId: string;
      outputFile: string;
      includeSampleData?: boolean;
    }
  | {
      type: 'template.record_published_ref';
      appId: string;
      target: 'local' | 'official';
      ref: import('@motus-ai/seed-sdk/workbench/contracts').WorkbenchPublishedTemplateRef | null;
    }
  | {
      type: 'template.instantiate_cloud';
      templateId: string;
      title?: string;
      providerPluginId?: string;
    }
  | {
      type: 'template.instantiate_archive';
      archivePath: string;
      templateId: string;
      templateSource: 'official' | 'local';
      templateTitle: string;
      templateVersion?: number;
      title?: string;
    }
  | { type: 'template.clear_sample_data'; appId: string }
  | { type: 'template.dismiss_sample_banner'; appId: string }
  | { type: 'dev.open_workspace'; appId: string; watch?: boolean; source?: WorkbenchExternalDebugSource }
  | { type: 'dev.preview_staging'; appId: string; source?: WorkbenchExternalDebugSource }
  | { type: 'dev.close_workspace'; appId?: string };

export type WorkbenchRuntimeCommand =
  | { type: 'start'; config: WorkbenchRuntimeStartConfig }
  | { type: 'call'; requestId: string; operation: WorkbenchRuntimeOperation; trace?: DiagnosticTraceContext }
  | {
      type: 'host.result';
      requestId: string;
      ok: boolean;
      result?: unknown;
      error?: string;
      errorCode?: string;
    }
  | { type: 'stop' };

export type WorkbenchRuntimeEvent =
  | { type: 'ready' }
  | {
      type: 'result';
      requestId: string;
      ok: boolean;
      result?: unknown;
      error?: string;
      errorCode?: string;
    }
  | {
      type: 'host.invoke';
      requestId: string;
      service: string;
      arguments: Record<string, unknown>;
    }
  | {
      type: 'bundle.published';
      bundle: WorkbenchPublishedBundle;
    }
  | {
      type: 'bundle.staging_preview';
      bundle: WorkbenchPublishedBundle;
    }
  | {
      type: 'external_debug.changed';
      appId: string;
      session: WorkbenchExternalDebugSession | null;
    }
  | {
      type: 'seedapp.progress';
      progress: WorkbenchSeedAppProgress;
    }
  | {
      type: 'diagnostic';
      event: string;
      message: string;
      error_name?: string;
      error_stack?: string;
    };

export type WorkbenchSeedAppProgressStage =
  | 'extracting'
  | 'verifying'
  | 'checking_cloud'
  | 'preparing'
  | 'writing'
  | 'syncing_collections'
  | 'syncing_functions'
  | 'collecting'
  | 'bundling'
  | 'packing'
  | 'done';

export type WorkbenchSeedAppProgress = {
  operation: 'inspect' | 'import' | 'pack';
  stage: WorkbenchSeedAppProgressStage;
  percent: number;
  appId?: string;
  detail?: string;
};

export type WorkbenchVerifyPublishResponse = {
  verify: WorkbenchVerifyResult;
  published: boolean;
  commitOid?: string;
  bundleHash?: string;
  backupPath?: string;
};

export type WorkbenchDatasetResult = DatasetQueryResult;
export type WorkbenchSeedAppInspection = SeedAppImportInspection;

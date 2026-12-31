import type { SeedChangelogFeed, SeedWhatsNewState } from './changelog';
import type {
  MeetingDetail,
  MeetingEvent,
  MeetingExporterTarget,
  MeetingLanguage,
  MeetingLiveSnapshot,
  MeetingOrigin,
  MeetingOverlayMode,
  MeetingOverlayState,
  MeetingRecord,
  MeetingSettings,
  MeetingSource,
  MeetingSummary,
  MeetingTranslationLanguage,
  MeetingVoiceprintState,
} from './meeting';
import type { ObsidianPluginBatchResult, ObsidianPluginStatus } from './obsidian-plugin';
import type {
  ExperienceCommentCreate,
  ExperienceCommentDelete,
  ExperienceCommentImageUploadResult,
  ExperienceCommentReactionSummary,
  ExperienceCommentReactionToggle,
  ExperienceCommentReply,
  ExperienceFeatureCountsResponse,
  ExperienceTagsResponse,
  ExperienceTipArticle,
  ExperienceTipCommentsResponse,
  ExperienceTipContext,
  ExperienceTipCounts,
  ExperienceTipEngagement,
  ExperienceTipLike,
  ExperienceTipPage,
  ExperienceTipRead,
  ExperienceTipRemoval,
  ExperienceTipSource,
} from './experience-tips';
import type {
  SeedBillingReceipt,
  SeedNavigationTarget,
  SeedPluginKind,
  SeedResolvedThemeVariant,
} from '@motus-ai/seed-sdk';
import type { WorkbenchCopilotConfig } from '@motus-ai/seed-sdk/workbench/contracts';
import type { SeedConsumedCapability, SeedPluginLabel } from './plugin-manifest';
import type { SeedLocalizedText } from './plugin-manifest';
import type { DiagnosticTraceContext } from './diagnostic-trace';
import type {
  BuiltinAgentCustomProviderId,
  BuiltinAgentMemoryMode,
  BuiltinAgentMemoryView,
  BuiltinAgentModelSummary,
  BuiltinAgentSettingsSnapshot,
  BuiltinAgentSkillSummary,
  WorkbenchBuildAttachment,
} from './agent-runtime';

export type { WorkbenchBuildAttachment };

export type WorkbenchDatasetRelation = {
  id?: string;
  from_dataset_id: string;
  from_field: string;
  to_dataset_id: string;
  to_field: string;
  cardinality: 'many_to_one' | 'one_to_many' | 'one_to_one';
  label: string;
  description?: string;
};

export type WorkbenchDatasetCatalogProvider = {
  pluginId: string;
  displayName: string;
  organizationId?: string;
  organizationName?: string;
  datasetCount: number;
};

export type WorkbenchCloudProviderInfo = {
  pluginId: string;
  displayName: string;
  organizationId?: string;
  organizationName?: string;
};

export type WorkbenchDatasetCatalogItem = {
  datasetId: string;
  displayName: string;
  description: string;
  sourceKind?: 'sql_db' | 'rest_api' | 'wecom_smartsheet' | 'excel_import' | 'materialized' | 'managed_collection';
  collectionScope?: 'org' | 'plugin' | 'workbench';
  managedOperations?: Array<'read' | 'aggregate' | 'create' | 'update' | 'delete'>;
  cachePolicy: { kind: 'no_store' | 'ttl' | 'allow_local'; ttl_seconds?: number };
  operations: Array<'read' | 'aggregate'>;
  fields: Array<{
    name: string;
    label: string;
    type: string;
    description?: string;
    filterable?: boolean;
    sortable?: boolean;
    nullable?: boolean;
    masked?: boolean;
    enum_values?: string[];
    asset?: { allowed_mime_types?: string[]; max_bytes?: number };
  }>;
  relations?: WorkbenchDatasetRelation[];
  maxPageSize?: number;
  providerPluginId: string;
  providerName?: string;
  providerOrganizationId?: string;
  providerOrganizationName?: string;
  factoryName?: string;
};

export type WorkbenchDatasetCatalogResult = {
  status: 'ready' | 'no_provider' | 'disconnected' | 'error';
  datasets: WorkbenchDatasetCatalogItem[];
  providers?: WorkbenchDatasetCatalogProvider[];
  relations?: WorkbenchDatasetRelation[];
  fetchedAt?: string;
  factoryName?: string;
  error?: string;
  errorCode?: string;
};

export type WorkbenchMentionSourceMeta = {
  sourceKey: string;
  providerPluginId: string;
  providerName: string;
  capability: string;
  listMethod: string;
  resolveMethod?: string;
  tabLabel: string;
  description?: string;
  iconDataUrl?: string;
  iconDarkDataUrl?: string;
  supportsSearch: boolean;
  supportsHierarchy?: boolean;
};

export type WorkbenchMentionSourceItem = {
  sourceKey: string;
  providerPluginId: string;
  providerName: string;
  tabLabel: string;
  itemId: string;
  itemKind?: 'item' | 'folder';
  hasChildren?: boolean;
  label: string;
  subtitle?: string;
  description?: string;
  badge?: string;
  uri?: string;
  iconDataUrl?: string;
  iconDarkDataUrl?: string;
};

export type WorkbenchMentionSourceResult = {
  source: WorkbenchMentionSourceMeta;
  status: 'ready' | 'unconfigured' | 'error';
  items: WorkbenchMentionSourceItem[];
  message?: string;
};

export type WorkbenchMentionSourcesCatalogResult = {
  sources: WorkbenchMentionSourceResult[];
  fetchedAt: string;
};

export type AuthStatus = 'signed_out' | 'authorizing' | 'signed_in' | 'error';
export type SeedAppNavigationTarget =
  | SeedNavigationTarget
  | { destination: 'home'; signalId?: string }
  | { destination: 'agent-settings' }
  | { destination: 'meeting'; meetingId?: string; provider?: 'edge' | 'cloud' }
  | { destination: 'workmate'; roomId?: string }
  | { destination: 'browser-work'; tabId?: string }
  | { destination: 'experience-tips'; tipId: string }
  | { destination: 'shortcuts' }
  | { destination: 'activity' }
  | { destination: 'diagnostics'; action: 'upload' | 'export' }
  | {
      destination: 'workbench';
      appId?: string;
      profile?: import('./agent-runtime').WorkbenchAssistantProfile;
      handoffPrompt?: string;
      create?: boolean;
      importArchivePath?: string;
    };

export type SeedDistribution = {
  ver: 3;
  dist_id: string;
  auth: {
    issuer: string;
    client_id: string;
    redirect_uri: string;
    authorization_endpoint: string;
    token_endpoint: string;
    userinfo_endpoint: string;
    revocation_endpoint: string;
  };
  market_url: string | null;
  update_url: string | null;
  events_url: string;
  exp: number;
};

export type SeedDistributionEvent =
  | { ver: 1; type: 'announcement.changed'; dist_id: string; revision: string; occurred_at: string }
  | { ver: 1; type: 'plugin.catalog.changed'; dist_id: string; revision: string; occurred_at: string }
  | { ver: 1; type: 'feature.flags.changed'; dist_id: string; revision: string; occurred_at: string }
  | { ver: 1; type: 'obsidian.release.changed'; dist_id: string; revision: string; occurred_at: string }
  | { ver: 1; type: 'experience.articles.changed'; dist_id: string; revision: string; occurred_at: string }
  | {
      ver: 1;
      type: 'client.release.changed';
      dist_id: string;
      revision: string;
      occurred_at: string;
      channel: 'stable' | 'beta';
      platform: 'win-x64' | 'win-arm64' | 'mac-x64' | 'mac-arm64' | 'mac-universal' | 'linux-x64' | 'linux-arm64';
      version: string;
    };

export type FilesystemPermission = 'read' | 'write';
export type SeedLocale = 'zh-CN' | 'en-US';
export type SeedLanguagePreference = 'system' | SeedLocale;
export type SeedThemePreference = 'light' | 'dark' | 'system';
export type SeedThemeSelection = { pluginId: string; themeId: string } | null;
export type SeedThemeBindings = { light: SeedThemeSelection; dark: SeedThemeSelection };
export type SeedThemeBindingTarget = 'light' | 'dark' | 'both';
export type SeedClientThemeVariant = SeedResolvedThemeVariant & { styleUrl?: string };
export type AssistantCompletionNotificationMode = 'never' | 'unfocused' | 'always';
export type HomeReminderNotificationMode = 'never' | 'unfocused' | 'always';
export type WorkmateMessageNotificationMode = 'all' | 'mentions_only' | 'never';
export type NotificationSoundMode = 'default' | 'silent';
export type SeedNotificationPreferences = {
  assistantCompletion: AssistantCompletionNotificationMode;
  assistantQuestion: boolean;
  homeReminders: HomeReminderNotificationMode;
  workmateMessages: WorkmateMessageNotificationMode;
  workmateReceipts: boolean;
  browserHandover: boolean;
  badgeEnabled: boolean;
  sound: NotificationSoundMode;
};
/** Encrypted plugin-owned JSON; Core does not interpret configuration fields. */
export type StoredPluginConfiguration = unknown;
export function pluginConfigurationKey(pluginId: string, configurationId: string) {
  return `${pluginId}:${configurationId}`;
}
export type AppUpdateStatus =
  'disabled' | 'idle' | 'checking' | 'available' | 'downloading' | 'downloaded' | 'up-to-date' | 'error';
export type AppUpdateState = {
  status: AppUpdateStatus;
  currentVersion: string;
  availableVersion?: string;
  percent?: number;
  transferred?: number;
  total?: number;
  bytesPerSecond?: number;
  error?: string;
};

export type TerminalLogUploadResult = {
  uploadId: string;
  status: 'completed';
};

export type TerminalLogExportResult = {
  filePath: string;
  fileSize: number;
};

export type TerminalLogUploadRange = {
  days: 1 | 3 | 7;
  includeLatestRecording?: boolean;
};

export type TerminalLogUploadProgress = {
  phase: 'preparing' | 'uploading' | 'completing' | 'completed';
  percent: number;
  transferred: number;
  total: number;
};

export type SeedPlatformRole = 'user' | 'developer' | 'admin';

export type TerminalUserProfile = {
  id: string;
  displayName: string;
  username?: string;
  email?: string;
  avatarDataUrl?: string;
  role?: SeedPlatformRole;
};

export type UpdateProfileInput = { displayName: string; username: string; avatarDataUrl?: string };

export type AuditOutcome = 'allowed' | 'denied' | 'failed' | 'running' | 'interrupted';
export type AuditCategory = 'all' | 'capabilities' | 'permissions' | 'plugins' | 'system';
export type AuditStatusFilter = 'all' | 'attention';
export type AuditRisk = 'read' | 'write' | 'control';
export type AuditRiskFilter = 'all' | AuditRisk;
export type AuditMetadata = Partial<
  Record<
    | 'plugin_version'
    | 'plugin_id'
    | 'plugin_name_en_us'
    | 'plugin_name_zh_hans'
    | 'action_label_en_us'
    | 'action_label_zh_hans'
    | 'client_id'
    | 'client_name'
    | 'workspace_id'
    | 'conversation_id'
    | 'model_profile_id'
    | 'thinking_level'
    | 'duration_ms'
    | 'input_length'
    | 'output_length'
    | 'attachment_count'
    | 'provider_plugin_id'
    | 'capability_id'
    | 'capability_method',
    string | number | boolean
  >
>;

export type AuditEntry = {
  id: string;
  timestamp: string;
  source: 'user' | 'agent' | 'plugin' | 'system';
  operation: string;
  capability?: string;
  method?: string;
  risk?: AuditRisk;
  taskId?: string;
  runId?: string;
  requestId?: string;
  approvalId?: string;
  errorCode?: string;
  grantId?: string;
  relativePath?: string;
  outcome: AuditOutcome;
  summary: string;
  metadata?: AuditMetadata;
  recordKind?: 'activity' | 'span' | 'event';
  traceId?: string;
  spanId?: string;
  parentSpanId?: string;
  visibility?: 'activity' | 'technical';
  endedAt?: string;
  durationMs?: number;
  level?: 'debug' | 'info' | 'warn' | 'error' | 'fatal';
  component?: string;
  pluginId?: string;
  pluginVersion?: string;
  errorName?: string;
  errorStack?: string;
  errorMessage?: string;
  eventName?: string;
  evidenceOrigin?: 'host' | 'plugin';
  diagnosticDetails?: Record<string, string | number | boolean | null>;
};

export type UsageDay = {
  date: string;
  creditsCharged: number;
  paidCallCount: number;
};

export type UsagePlugin = {
  pluginId: string;
  nameEnUs?: string;
  nameZhHans?: string;
  callCount: number;
  creditsCharged: number;
};

export type UsageProductBreakdown = {
  billingProductId: string;
  callCount: number;
  creditsCharged: number;
  promptTokens: number;
  completionTokens: number;
};

export type UsageModelBreakdown = {
  modelId: string;
  billingProductId: string;
  callCount: number;
  creditsCharged: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
};

export type UsageTotals = {
  creditsCharged: number;
  paidCallCount: number;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  reasoningTokens: number;
};

export type UsageRecord = {
  id: string;
  createdAt: string;
  billingProductId: string | null;
  pluginId: string;
  capabilityId: string;
  method: string;
  modelId: string | null;
  providerName?: string | null;
  billingUnit?: 'credits' | 'cny';
  chargedAmount: number;
  promptTokens: number | null;
  completionTokens: number | null;
  reasoningTokens: number | null;
  cachedTokens: number | null;
  durationMs: number | null;
};

export type UsageRecordsQueryInput = {
  product?: string;
  modelId?: string;
  cursor?: string;
  pageSize?: number;
};

export type UsageRecordPage = {
  items: UsageRecord[];
  nextCursor: string | null;
  unavailable?: boolean;
};

export type UsageSummary = {
  retentionDays: number;
  days: UsageDay[];
  plugins: UsagePlugin[];
  source?: 'cloud' | 'local' | 'edge';
  billingUnit?: 'credits' | 'cny';
  currency?: 'CNY';
  organizationName?: string;
  byProduct?: UsageProductBreakdown[];
  byModel?: UsageModelBreakdown[];
  totals?: UsageTotals;
};

export type AuditQueryInput = {
  query?: string;
  category?: AuditCategory;
  status?: AuditStatusFilter;
  risk?: AuditRiskFilter;
  cursor?: string;
  limit?: number;
};

export type AuditPage = {
  items: AuditEntry[];
  dayCounts: Record<string, number>;
  total: number;
  nextCursor?: string;
};

export type SeedAgentToolMeta = {
  icon?: string;
  pluginId?: string;
};

export type SeedDebugCatalogOrganization = {
  id: string;
  name: string;
  slug?: string;
  grantedPluginCount?: number;
  isMember?: boolean;
};

export type SeedEnterpriseClientBranding = {
  mode: 'default' | 'text' | 'icon_text' | 'full_logo';
  name: string;
  logoUrl: string | null;
  logoDarkUrl: string | null;
  iconUrl: string | null;
  iconDarkUrl: string | null;
};

export type SeedSnapshot = {
  announcements?: import('./announcements').SeedAnnouncement[];
  whatsNew?: SeedWhatsNewState | null;
  featureFlags?: import('./feature-flags').FeatureFlagValues;
  featureFlagsReady?: boolean;
  appName: string;
  appVersion: string;
  platform: NodeJS.Platform;
  architecture: NodeJS.Architecture;
  startup: {
    status: 'initializing' | 'ready';
  };
  auth: {
    status: AuthStatus;
    error?: string;
  };
  user?: TerminalUserProfile;
  plugins: SeedInstalledPlugin[];
  connections?: import('@motus-ai/seed-sdk').SeedConnectionSnapshot[];
  agentToolDisplayNames?: Record<string, SeedLocalizedText>;
  agentToolMeta?: Record<string, SeedAgentToolMeta>;
  installedPluginsStatus: 'loading' | 'ready' | 'error';
  catalogPlugins: SeedCatalogPlugin[];
  catalogOrganizations?: SeedDebugCatalogOrganization[];
  activeOrganizationId?: string | null;
  activeOrganization?: { id: string; name: string } | null;
  enterpriseCloudActive?: boolean;
  enterpriseBranding?: SeedEnterpriseClientBranding | null;
  pluginCatalogStatus: 'loading' | 'ready' | 'error';
  pluginCatalogError?: string;
  pluginUpdates?: { running: boolean; result?: PluginUpdateResult };
  catalogNextCursor?: string;
  localClients: LocalClientAuthorization[];
  navigationRequest?: SeedAppNavigationTarget & { id: string };
  audit: AuditEntry[];
  launchAtLogin: boolean;
  preventSystemSleep: boolean;
  telemetryEnabled: boolean;
  builtinTerminalEnabled: boolean;
  agentApprovalMode?: import('./agent-runtime').BuiltinAgentApprovalMode;
  workbenchMcpEnabled?: boolean;
  autoUpdatePlugins: boolean;
  pluginDevelopmentEnabled: boolean;
  systemNotificationsEnabled: boolean;
  notifications: SeedNotificationPreferences;
  languagePreference: SeedLanguagePreference;
  locale: SeedLocale;
  themePreference: SeedThemePreference;
  themeBindings?: SeedThemeBindings;
  update: AppUpdateState;
  audio: {
    sessionId?: string;
    state: 'idle' | 'starting' | 'recording' | 'paused' | 'stopping' | 'failed';
    durationMs: number;
    /** Distinct active tasks explicitly associated with this capture operation. */
    relatedTaskCount?: number;
    lowDiskSpace?: true;
    error?: string;
  };
};

export type LocalClientAuthorization = {
  id: string;
  pluginIds: string[];
  clientId: string;
  installationId: string;
  displayName: string;
  deviceName?: string;
  createdAt: string;
  updatedAt: string;
};

export type SeedInstalledPlugin = {
  id: string;
  sourcePackageId?: string;
  kind?: SeedPluginKind;
  visibility: 'public' | 'organization';
  organization?: { id: string; name: string } | null;
  name: SeedLocalizedText;
  description: SeedLocalizedText;
  labels: SeedPluginLabel[];
  version: string;
  publisher: string;
  runtimeKind?: 'sandboxed-web' | 'native-host' | 'theme';
  themes?: SeedClientThemeVariant[];
  manifestDigest: string;
  iconDataUrl?: string;
  iconDarkDataUrl?: string;
  capabilities: CapsPluginDescriptor[];
  permissions: string[];
  source: 'installed' | 'development';
  publisherType: 'official' | 'community';
  status: 'ready' | 'incompatible';
  incompatibilityReason?: string;
  enabled: boolean;
  installedAt?: string;
};

export type SeedCatalogPluginOrganization = {
  id: string;
  name: string;
  displayName?: string;
  description?: string;
  pluginName?: SeedLocalizedText;
  pluginDescription?: SeedLocalizedText;
  iconUrl?: string;
  iconDarkUrl?: string;
};

export type SeedCatalogPlugin = {
  id: string;
  sourcePackageId?: string;
  kind?: SeedPluginKind;
  visibility: 'public' | 'organization';
  organization: { id: string; name: string } | null;
  organizations?: SeedCatalogPluginOrganization[];
  name: SeedLocalizedText;
  description: SeedLocalizedText;
  readme?: SeedLocalizedText;
  labels: SeedPluginLabel[];
  publisher: string;
  publisherType: 'official' | 'community';
  latestVersion: string;
  packageSha256: string;
  packageSize: number;
  apiVersion: '2';
  minSeedVersion: string | null;
  runtimeKind: 'sandboxed-web' | 'native-host' | 'theme';
  themes?: SeedResolvedThemeVariant[];
  permissions: string[];
  capabilities: CapsPluginDescriptor[];
  compatible: boolean;
  publishedAt: string;
  iconUrl?: string;
  iconDarkUrl?: string;
  versions: SeedCatalogPluginVersion[];
};

export type SeedCatalogPluginVersion = {
  version: string;
  platform: NodeJS.Platform;
  architecture: NodeJS.Architecture;
  packageSha256: string;
  packageSize: number;
  apiVersion: '2';
  minSeedVersion: string | null;
  runtimeKind: 'sandboxed-web' | 'native-host' | 'theme';
  permissions: string[];
  capabilities: CapsPluginDescriptor[];
  publishedAt: string;
  downloadUrl: string;
  releaseNotes?: string;
};

export type SeedCatalogPage = {
  items: SeedCatalogPlugin[];
  nextCursor?: string;
};

export type PersonalCreditGrant = {
  id: string;
  amount: number;
  reason: string;
  createdAt: string;
};

export type PersonalCreditGrantPage = {
  items: PersonalCreditGrant[];
  nextCursor?: string;
};

export type PluginInstallProgress = {
  operationId: string;
  version: string;
  phase: 'preparing' | 'downloading' | 'verifying' | 'installing' | 'activating' | 'completed';
  transferred?: number;
  total?: number;
  percent?: number;
  cancelable: boolean;
};

export type PluginUpdateResult = {
  id: string;
  updated: number;
  cancelled: number;
  failed: Array<{ pluginId: string; name: SeedLocalizedText; reason: string }>;
  error?: string;
};

export type WorkbenchCloudBadgeItem = {
  workbench_id: string;
  count: number;
  dot: boolean;
  tone: 'danger' | 'warning' | 'info' | 'neutral';
  auto_clear_on_focus: boolean;
  updated_at: string;
};

export type SeedEvent =
  | { type: 'snapshot.changed'; snapshot: SeedSnapshot }
  | { type: 'experience.articles.changed' }
  | { type: 'experience.comments.changed' }
  | { type: 'obsidian.release.changed' }
  | { type: 'experience.review.changed' }
  | { type: 'org.models.changed' }
  | { type: 'workmate.changed'; roomId?: string; receiptId?: string }
  | { type: 'browser_work.changed'; state: import('./browser-work').BrowserWorkStateSnapshot }
  | { type: 'browser_work.open_settings' }
  | { type: 'browser_work.open_plugins' }
  | { type: 'browser_work.trigger_extension'; actionKey: string }
  | { type: 'browser_work.toast'; tone: 'success' | 'error'; message: string }
  | { type: 'home.changed' }
  | { type: 'home.navigate'; target: SeedAppNavigationTarget }
  | {
      type: 'home.speech';
      event:
        | { type: 'chunk'; streamId: string; pcmBase64: string; sampleRate: number }
        | { type: 'end'; streamId: string }
        | { type: 'error'; streamId: string; message: string; unavailable?: boolean }
        | { type: 'stopped'; streamId: string };
    }
  | { type: 'agent.skills.changed' }
  | { type: 'logs.upload.progress'; progress: TerminalLogUploadProgress | null }
  | { type: 'plugin.install.progress'; pluginId: string; progress: PluginInstallProgress }
  | { type: 'plugin.install.progress'; pluginId: string; operationId: string; progress: null }
  | {
      type: 'workbench.bundle_published';
      bundle: { appId: string; bundleHash: string; appCss: string; updatedAt: string };
    }
  | {
      type: 'workbench.bundle_preview';
      bundle: { appId: string; bundleHash: string; appCss: string; updatedAt: string };
    }
  | {
      type: 'workbench.external_debug_changed';
      appId: string;
      session: import('./workbench').WorkbenchExternalDebugSession | null;
    }
  | {
      type: 'workbench.seedapp_progress';
      progress: import('./workbench').WorkbenchSeedAppProgress;
    }
  | {
      type: 'workbench.copilot_action_request';
      requestId: string;
      appId: string;
      action: string;
      args: Record<string, unknown>;
    }
  | {
      type: 'workbench.page_inspect_request';
      requestId: string;
      appId: string;
      includeVisual?: boolean;
      selector?: string;
    }
  | {
      type: 'workbench.data_invalidated';
      appId: string;
      scope: 'db' | 'kv' | 'cloud' | 'all';
      target?: string;
    }
  | {
      type: 'workbench.badges.changed';
      mode: 'snapshot' | 'delta';
      providerPluginId?: string;
      badges: WorkbenchCloudBadgeItem[];
    }
  | {
      type: 'workbench.local_badge.changed';
      appId: string;
      badge: {
        count: number;
        dot: boolean;
        tone: 'danger' | 'warning' | 'info' | 'neutral';
        autoClearOnFocus?: boolean;
        updatedAt: string;
      } | null;
    }
  | {
      type: 'workbench.run_started';
      appId: string;
      profile: import('./agent-runtime').WorkbenchAssistantProfile;
      sessionId: string;
      runId: string;
    }
  | { type: 'workbench.voice_level'; sessionId: string; level: number }
  | {
      type: 'workbench.voice_transcript';
      sessionId: string;
      text: string;
      confirmedText: string;
      delta?: string;
      interimText: string;
    }
  | MeetingEvent;

export type PluginDataResetResult = {
  reset: string[];
  skipped: string[];
  failed: Array<{ id: string; message: string }>;
};

export type SeedApi = {
  dismissAnnouncement(id: string): Promise<void>;
  activateAnnouncement(id: string): Promise<void>;
  announcementBackground(id: string): Promise<string>;
  mountPluginView(input: {
    pluginId: string;
    token: string;
    background?: boolean;
    surface?: 'page' | 'popover';
  }): Promise<import('./plugin-view').PluginViewConfiguration | null>;
  sendPluginViewMessage(token: string, message: import('@motus-ai/seed-sdk').RpcMessage): Promise<void>;
  onPluginViewEvent(listener: (event: import('./plugin-view').PluginViewEvent) => void): () => void;
  unmountPluginView(token: string, release?: boolean): Promise<void>;
  listOrphanedPluginData(): Promise<string[]>;
  resetOrphanedPluginData(pluginIds: string[]): Promise<PluginDataResetResult>;
  snapshot(): Promise<SeedSnapshot>;
  readExperienceTips(input: ExperienceTipRead): Promise<ExperienceTipPage | ExperienceTipArticle | ExperienceTipCounts | ExperienceTipContext | ExperienceTipCommentsResponse | ExperienceTagsResponse | ExperienceFeatureCountsResponse>;
  recordExperienceTipShare(tipId: string): Promise<{ share_count: number }>;
  setExperienceTipLike(input: ExperienceTipLike): Promise<ExperienceTipEngagement>;
  createExperienceTipComment(input: ExperienceCommentCreate): Promise<ExperienceCommentReply>;
  uploadExperienceTipCommentImage(input: { tipId: string; mimeType: string; bytes: Uint8Array }): Promise<ExperienceCommentImageUploadResult>;
  toggleExperienceTipCommentReaction(input: ExperienceCommentReactionToggle): Promise<{ reactions: ExperienceCommentReactionSummary[] }>;
  deleteExperienceTipComment(input: ExperienceCommentDelete): Promise<void>;
  removeExperienceTip(input: ExperienceTipRemoval): Promise<void>;
  openExperienceTipSource(input: ExperienceTipSource): Promise<void>;
  obsidianPluginStatus(force?: boolean): Promise<ObsidianPluginStatus>;
  installObsidianPlugin(): Promise<ObsidianPluginBatchResult>;
  personalCreditWallet(): Promise<{ available: number; total?: number }>;
  personalCreditGrants(cursor?: string): Promise<PersonalCreditGrantPage>;
  signIn(): Promise<void>;
  cancelSignIn(): Promise<void>;
  logout(): Promise<void>;
  openWebsite(): Promise<void>;
  dismissWhatsNew(version?: string): Promise<void>;
  readChangelog(): Promise<SeedChangelogFeed>;
  openChangelogUrl(url?: string): Promise<void>;
  openPersonalWallet(): Promise<void>;
  readProfile(): Promise<TerminalUserProfile>;
  updateProfile(input: UpdateProfileInput): Promise<TerminalUserProfile>;
  setLaunchAtLogin(enabled: boolean): Promise<boolean>;
  setPreventSystemSleep(enabled: boolean): Promise<boolean>;
  setTelemetryEnabled(enabled: boolean): Promise<boolean>;
  setBuiltinTerminalEnabled(enabled: boolean): Promise<boolean>;
  setAgentApprovalMode(
    mode: import('./agent-runtime').BuiltinAgentApprovalMode,
  ): Promise<import('./agent-runtime').BuiltinAgentApprovalMode>;
  setWorkbenchMcpEnabled(enabled: boolean): Promise<boolean>;
  getExternalWorkbenchAgentStatus(): Promise<ExternalWorkbenchAgentStatus>;
  setupCodexWorkbench(): Promise<ExternalWorkbenchAgentStatus>;
  setupAntigravityWorkbench(): Promise<ExternalWorkbenchAgentStatus>;
  setupWorkbuddyWorkbench(): Promise<ExternalWorkbenchAgentStatus>;
  setAutoUpdatePlugins(enabled: boolean): Promise<boolean>;
  setPluginDevelopmentEnabled(enabled: boolean): Promise<boolean>;
  setSystemNotificationsEnabled(enabled: boolean): Promise<boolean>;
  setNotificationPreferences(patch: Partial<SeedNotificationPreferences>): Promise<SeedNotificationPreferences>;
  setLanguagePreference(preference: SeedLanguagePreference): Promise<void>;
  setThemePreference(preference: SeedThemePreference): Promise<void>;
  setThemeBinding(
    target: SeedThemeBindingTarget,
    selection: SeedThemeSelection,
    switchAppearance?: 'light' | 'dark',
  ): Promise<void>;
  resetThemes(): Promise<void>;
  checkForUpdates(): Promise<boolean>;
  downloadUpdate(): Promise<boolean>;
  installUpdate(): Promise<boolean>;
  clearAudit(): Promise<void>;
  queryAudit(input: AuditQueryInput): Promise<AuditPage>;
  queryUsage(): Promise<UsageSummary>;
  queryUsageRecords(input?: UsageRecordsQueryInput): Promise<UsageRecordPage>;
  uploadLogs(input: TerminalLogUploadRange): Promise<TerminalLogUploadResult | false>;
  exportLogs(input: TerminalLogUploadRange): Promise<TerminalLogExportResult | false>;
  cancelLogUpload(): Promise<boolean>;
  refreshPluginCatalog(): Promise<SeedCatalogPlugin[]>;
  loadMorePluginCatalog(): Promise<SeedCatalogPlugin[]>;
  searchPluginCatalog(query: string, cursor?: string): Promise<SeedCatalogPage>;
  setActiveOrganization(organizationId: string): Promise<void>;
  installPlugin(pluginId: string, version: string): Promise<boolean>;
  updateAllPlugins(): Promise<void>;
  cancelPluginInstall(pluginId: string): Promise<boolean>;
  uninstallPlugin(pluginId: string): Promise<boolean>;
  agentSettingsSnapshot(options?: { forceRefresh?: boolean }): Promise<BuiltinAgentSettingsSnapshot>;
  requestNavigation?(target: SeedAppNavigationTarget): Promise<void>;
  agentSelectDefaultModel(profileId: string): Promise<{ default_model_profile_id: string }>;
  agentSaveDualModelRouting(input: import('./agent-runtime').BuiltinAgentDualModelConfig): Promise<{
    dual_model_routing: import('./agent-runtime').BuiltinAgentDualModelConfig;
    models: BuiltinAgentModelSummary[];
  }>;
  agentSaveCustomModels(input: {
    profiles: Array<{
      id?: string;
      provider: BuiltinAgentCustomProviderId;
      model: string;
      base_url?: string;
      api_key?: string;
      context_window?: number;
      max_output_tokens?: number;
    }>;
    default_profile_id?: string;
  }): Promise<{ models: BuiltinAgentModelSummary[] }>;
  agentSetMemoryMode(mode: BuiltinAgentMemoryMode): Promise<BuiltinAgentMemoryView>;
  agentUpsertMemory(input: {
    id?: string;
    expected_revision?: number;
    content: string;
    category?: 'preference' | 'fact' | 'convention';
    layer?: 'identity' | 'principle' | 'recent';
    status?: 'proposed' | 'confirmed';
    locked?: boolean;
    expires_at?: string | null;
  }): Promise<BuiltinAgentMemoryView>;
  agentConfirmMemory(id: string, expectedRevision: number): Promise<BuiltinAgentMemoryView>;
  agentRejectMemory(id: string, expectedRevision: number): Promise<BuiltinAgentMemoryView>;
  agentRemoveMemory(id: string, expectedRevision: number): Promise<BuiltinAgentMemoryView>;
  agentClearMemory(expectedRevision: number): Promise<BuiltinAgentMemoryView>;
  agentRemoveSkill(id: string): Promise<{ skills: BuiltinAgentSkillSummary[] }>;
  workbenchCall<T = unknown>(operation: import('./workbench').WorkbenchRuntimeOperation): Promise<T>;
  workbenchTemplateCall<T = unknown>(
    operation: import('./workbench-templates').WorkbenchTemplateOperation,
  ): Promise<T>;
  workbenchPickSeedAppFile(): Promise<string | null>;
  workbenchSaveSeedAppFile(defaultFileName?: string): Promise<string | null>;
  workbenchOpenExportedFile(input: { filePath: string; reveal?: boolean }): Promise<{ ok: true }>;
  workbenchReadSessionImage(input: {
    appId?: string;
    profile: import('./agent-runtime').WorkbenchAssistantProfile;
    sessionId: string;
    uri: string;
  }): Promise<{ data: string; mime_type: string; size: number; name: string }>;
  workbenchBuildSession(input?: {
    appId?: string;
    profile?: import('./agent-runtime').WorkbenchAssistantProfile;
    sessionId?: string;
    reset?: boolean;
  }): Promise<{
    context_id: string;
    session_id: string;
    messages: import('./agent-runtime').BuiltinAgentSessionMessage[];
    run?: import('./agent-runtime').BuiltinAgentRunState;
    pending_question?: import('./agent-runtime').BuiltinAgentPendingQuestion;
  }>;
  workbenchListSessions(input?: {
    appId?: string;
    profile?: import('./agent-runtime').WorkbenchAssistantProfile;
    limit?: number;
  }): Promise<{
    context_id: string;
    active_session_id: string;
    sessions: import('./agent-runtime').BuiltinAgentSessionSummary[];
  }>;
  workbenchDeleteSession(input: {
    appId?: string;
    profile?: import('./agent-runtime').WorkbenchAssistantProfile;
    sessionId: string;
  }): Promise<{
    deleted: boolean;
    active_session_id: string;
  }>;
  workbenchListDatasets(options?: { refresh?: boolean }): Promise<WorkbenchDatasetCatalogResult>;
  workbenchListMentionSources(options?: {
    query?: string;
    sourceKey?: string;
    parentId?: string;
    mode?: 'flat' | 'hierarchy';
    refresh?: boolean;
  }): Promise<WorkbenchMentionSourcesCatalogResult>;
  workbenchBuildSubmit(input: {
    appId?: string;
    profile?: import('./agent-runtime').WorkbenchAssistantProfile;
    text: string;
    model?: string;
    thinking?: string;
    buildMode?: import('./agent-runtime').WorkbenchBuildMode;
    approvalMode?: import('./agent-runtime').BuiltinAgentApprovalMode;
    attachments?: WorkbenchBuildAttachment[];
    stylePrompt?: string;
  }): Promise<{ run_id: string; session_id: string; status: import('./agent-runtime').BuiltinAgentRunState['status'] }>;
  workbenchBuildPoll(input: {
    runId: string;
    after?: number;
    waitMs?: number;
  }): Promise<{
    run: import('./agent-runtime').BuiltinAgentRunState;
    events: import('./agent-runtime').BuiltinAgentRunEvent[];
    next_cursor: number;
  }>;
  workbenchBuildCancel(runId: string): Promise<import('./agent-runtime').BuiltinAgentRunState>;
  workbenchBuildSteer(input: {
    runId: string;
    text: string;
    attachments?: import('./agent-runtime').WorkbenchBuildAttachment[];
  }): Promise<{ ok: true; queued: boolean }>;
  workbenchBuildAnswerQuestion(input: {
    runId: string;
    questionId: string;
    answers: import('./agent-runtime').BuiltinAgentQuestionResponseItem[];
    skipped?: boolean;
    model?: string;
    thinking?: string;
    approvalMode?: import('./agent-runtime').BuiltinAgentApprovalMode;
  }): Promise<{ ok: true; resumed_run_id?: string }>;
  workbenchBuildRespondCapabilityApproval(input: {
    runId: string;
    approvalId: string;
    allowed: boolean;
    allowForRun?: boolean;
    feedback?: string;
  }): Promise<{ ok: true }>;
  workbenchCopilotSync(input: {
    appId: string;
    actions: Array<{ name: string; description: string; parameters?: Record<string, unknown> }>;
    context: Record<string, unknown>;
    copilot?: WorkbenchCopilotConfig | null;
  }): Promise<{ ok: true }>;
  workbenchCopilotInvokeAction(input: {
    appId: string;
    action: string;
    args?: Record<string, unknown>;
  }): Promise<unknown>;
  workbenchCopilotActionResult(input: {
    requestId: string;
    ok: boolean;
    result?: unknown;
    error?: string;
  }): Promise<{ ok: true }>;
  workbenchPageInspectResult(input: {
    requestId: string;
    ok: boolean;
    result?: unknown;
    error?: string;
  }): Promise<{ ok: true }>;
  workbenchListModels(input?: { force?: boolean }): Promise<{ models: BuiltinAgentModelSummary[] }>;
  workbenchListRetrievalModels(): Promise<{
    embedding: {
      enabled: boolean;
      configured?: boolean;
      default_model_id: string;
      supports_multimodal: boolean;
      models: Array<{
        model_id: string;
        display_name: string;
        model_type: 'embedding' | 'rerank';
        provider?: string;
        supports_multimodal: boolean;
        badge?: string | null;
        is_default?: boolean;
      }>;
    };
    rerank: {
      enabled: boolean;
      configured?: boolean;
      default_model_id: string;
      supports_multimodal: boolean;
      models: Array<{
        model_id: string;
        display_name: string;
        model_type: 'embedding' | 'rerank';
        provider?: string;
        supports_multimodal: boolean;
        badge?: string | null;
        is_default?: boolean;
      }>;
    };
  }>;
  workbenchRunAI(input: {
    prompt: string;
    systemPrompt?: string;
    jsonSchema?: Record<string, unknown>;
    model?: string;
    thinking?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    maxTokens?: number;
    images?: Array<{
      mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
      data: string;
    }>;
  }): Promise<{
    object?: unknown;
    text?: string;
    raw_text: string;
    reasoning?: string;
    usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
    model_id?: string;
    finish_reason?: string;
  }>;
  workbenchEmbedAI(input: {
    appId?: string;
    inputs: Array<{ text?: string; image?: string; fileId?: string }>;
    model?: string;
    route?: 'auto' | 'text' | 'multimodal';
    dimensions?: number;
    instruct?: string;
  }): Promise<{
    model_id: string;
    upstream_model_id?: string;
    provider?: string;
    route?: 'text' | 'multimodal';
    dimensions: number;
    embeddings: Array<{ index: number; values: number[] }>;
    usage?: { input_tokens: number; image_tokens: number; total_tokens: number };
  }>;
  workbenchRerankAI(input: {
    appId?: string;
    query: { text?: string; image?: string; fileId?: string };
    documents: Array<{ text?: string; image?: string; fileId?: string }>;
    model?: string;
    topN?: number;
    instruct?: string;
  }): Promise<{
    model_id: string;
    upstream_model_id?: string;
    provider?: string;
    results: Array<{ index: number; relevance_score: number }>;
    usage?: { input_tokens: number; image_tokens: number; total_tokens: number };
  }>;
  workbenchInvokeCapability(input: {
    appId: string;
    capability: string;
    method: string;
    args?: Record<string, unknown>;
  }): Promise<unknown>;
  workbenchVoiceStart(): Promise<{ sessionId: string }>;
  workbenchVoiceStop(sessionId: string): Promise<{ text: string; durationMs: number }>;
  workbenchVoiceCancel(sessionId?: string): Promise<{ ok: true }>;
  meetingSnapshot(): Promise<MeetingLiveSnapshot>;
  meetingList(query?: string): Promise<MeetingRecord[]>;
  meetingGet(id: string): Promise<MeetingDetail | null>;
  meetingStart(input?: {
    source?: MeetingSource;
    title?: string;
    language?: MeetingLanguage;
    translation_language?: MeetingTranslationLanguage;
    keep_audio?: boolean;
    origin?: MeetingOrigin;
  }): Promise<MeetingDetail>;
  meetingImportAudio(input?: {
    filePath?: string;
    language?: MeetingLanguage;
  }): Promise<MeetingDetail | null>;
  meetingPause(): Promise<MeetingLiveSnapshot>;
  meetingResume(): Promise<MeetingLiveSnapshot>;
  meetingStop(): Promise<MeetingDetail | null>;
  meetingCancel(): Promise<{ ok: true }>;
  meetingSwitchSource(source: MeetingSource): Promise<MeetingLiveSnapshot>;
  meetingUpdate(input: {
    id: string;
    title?: string;
    language?: MeetingLanguage;
    translation_language?: MeetingTranslationLanguage;
    keep_audio?: boolean;
    summary?: MeetingSummary | null;
  }): Promise<MeetingDetail | null>;
  meetingDelete(id: string): Promise<{ ok: true }>;
  meetingRenameSpeaker(input: {
    meetingId: string;
    speakerIndex: number;
    displayName: string;
    userId?: string | null;
  }): Promise<MeetingDetail | null>;
  meetingRespondSuggestion(input: {
    meetingId: string;
    speakerIndex: number;
    candidateUserId: string;
    action: 'accept' | 'dismiss';
  }): Promise<MeetingDetail | null>;
  meetingSummarize(id: string): Promise<MeetingDetail | null>;
  meetingListExporters(): Promise<MeetingExporterTarget[]>;
  meetingUpdateSettings(patch: Partial<MeetingSettings>): Promise<MeetingSettings>;
  meetingExportToPlugin(input: { meetingId: string; targetKey: string }): Promise<MeetingDetail | null>;
  meetingExportMarkdownFile(meetingId: string): Promise<{ filePath: string } | null>;
  meetingOpenExternalUrl(url: string): Promise<{ ok: true }>;
  meetingRevealFile(filePath: string): Promise<{ ok: true }>;
  meetingReadAudio(id: string): Promise<{ dataUrl: string } | null>;
  meetingDeleteOwnVoiceprint(): Promise<MeetingVoiceprintState>;
  meetingSetOverlayMode(mode: MeetingOverlayMode): Promise<MeetingOverlayState>;
  meetingShowMainWindow(): Promise<void>;
  meetingCloud<T = unknown>(operation: import('./meeting').MeetingCloudOperation): Promise<T>;
  homeBriefing(options?: { forceRefresh?: boolean }): Promise<import('./home-contracts').HomeBriefingSnapshot>;
  homeSignalAction(input: import('./home-contracts').HomeSignalActionInput): Promise<{ ok: boolean }>;
  homeRecordEvent(input: import('./home-contracts').HomeBehaviorEventInput): Promise<{ ok: boolean }>;
  homeConsolidateMemory(): Promise<{ proposed_count: number; memory: BuiltinAgentMemoryView }>;
  homePersonalRun(input: {
    prompt: string;
    sessionId?: string;
    model?: string;
    thinking?: string;
    attachments?: WorkbenchBuildAttachment[];
  }): Promise<{
    run_id: string;
    session_id: string;
    status: import('./agent-runtime').BuiltinAgentRunState['status'];
  }>;
  homePersonalPoll(input: {
    runId: string;
    after?: number;
    waitMs?: number;
  }): Promise<{
    run: import('./agent-runtime').BuiltinAgentRunState;
    events: import('./agent-runtime').BuiltinAgentRunEvent[];
    next_cursor: number;
  }>;
  homePersonalCancel(runId: string): Promise<import('./agent-runtime').BuiltinAgentRunState>;
  homePersonalSession(sessionId: string): Promise<{
    session_id: string;
    prompt: string;
    reply: string;
  } | null>;
  homePersonalAnswerQuestion(input: {
    runId: string;
    questionId: string;
    answers: import('./agent-runtime').BuiltinAgentQuestionResponseItem[];
    skipped?: boolean;
    model?: string;
    thinking?: string;
  }): Promise<{ ok: true; resumed_run_id?: string }>;
  homePersonalResolveApproval(input: {
    runId: string;
    approvalId: string;
    allowed: boolean;
    allowForRun?: boolean;
    feedback?: string;
  }): Promise<{ ok: true }>;
  homePersonalSpeak(input: {
    streamId?: string;
    text: string;
    voice?: string;
  }): Promise<{ streamId: string; spokenText: string }>;
  homePersonalSpeakEnqueue(input: {
    streamId: string;
    text: string;
    voice?: string;
  }): Promise<{ streamId: string; seq: number; queuedText: string }>;
  homePersonalSpeakFinish(streamId: string): Promise<{ ok: true }>;
  homePersonalSpeakStop(streamId?: string): Promise<{ ok: true }>;
  homeAutomationsList(): Promise<{
    tasks: import('./home-contracts').PersonalAutomationTask[];
    runs: import('./home-contracts').PersonalAutomationRun[];
    available_playbooks?: import('./home-contracts').HomeAutomationPlaybookOption[];
    available_workbenches?: import('./home-contracts').HomeAutomationWorkbenchOption[];
  }>;
  homeAutomationsCreate(
    input: import('./home-contracts').PersonalAutomationCreateInput,
  ): Promise<import('./home-contracts').PersonalAutomationTask>;
  homeAutomationsUpdate(
    taskId: string,
    patch: import('./home-contracts').PersonalAutomationUpdateInput,
  ): Promise<import('./home-contracts').PersonalAutomationTask>;
  homeAutomationsDelete(taskId: string): Promise<{ ok: true }>;
  homeAutomationsRunNow(taskId: string): Promise<import('./home-contracts').PersonalAutomationRun>;
  homeProactiveState(): Promise<import('./home-contracts').PersonalProactiveStateSnapshot>;
  homeProactiveUpdatePolicy(
    patch: import('./home-contracts').PersonalProactivePolicyPatch,
  ): Promise<import('./home-contracts').PersonalProactiveStateSnapshot>;
  workmateUpsertShareCard(
    input: import('./workmate-contracts').WorkmateUpsertShareCardInput,
  ): Promise<import('./workmate-contracts').WorkmateShareCard | null>;
  workmateGetGovernance(input: {
    orgId?: string;
    workbenchId: string;
  }): Promise<import('./workmate-contracts').WorkbenchWorkmateGovernance>;
  workmateRotateShareCode(input: {
    orgId?: string;
    workbenchId: string;
  }): Promise<import('./workmate-contracts').WorkmateShareCard>;
  workmateCreateInviteCode(input: {
    orgId?: string;
    workbenchId: string;
    label: string;
    interactionMode?: import('./workmate-contracts').WorkmateInviteCodeInteractionMode;
    requireApproval?: boolean | null;
    expiresInDays?: number | null;
    maxUses?: number | null;
  }): Promise<import('./workmate-contracts').WorkmateInviteCode>;
  workmateRevokeInviteCode(input: {
    codeId: string;
    disconnectRooms?: boolean;
  }): Promise<{
    invite_code: import('./workmate-contracts').WorkmateInviteCode;
    disconnected_room_ids: string[];
  }>;
  workmateReviewJoinRequest(input: {
    requestId: string;
    decision: 'approved' | 'rejected';
  }): Promise<import('./workmate-contracts').WorkmateJoinRequest>;
  workmateDisconnectRoom(input: {
    orgId?: string;
    workbenchId: string;
    roomId: string;
  }): Promise<{ ok: true }>;
  workmateResolveShareCard(code: string): Promise<import('./workmate-contracts').WorkmateShareCard>;
  workmateDirectory(): Promise<import('./workmate-contracts').WorkmateDirectory>;
  workmateListRooms(input?: {
    scope?: 'all' | import('./workmate-contracts').WorkmateRoomScope;
    q?: string;
  }): Promise<import('./workmate-contracts').WorkmateRoom[]>;
  workmateCreateRoom(input: {
    title?: string;
    subtitle?: string;
    memberUserIds?: string[];
    shareCodes?: string[];
  }): Promise<import('./workmate-contracts').WorkmateRoomDetail>;
  workmateGetRoom(roomId: string): Promise<import('./workmate-contracts').WorkmateRoomDetail>;
  workmateRenameRoom(
    roomId: string,
    title: string,
  ): Promise<import('./workmate-contracts').WorkmateRoomDetail>;
  workmateDeleteRoom(roomId: string): Promise<{ action: 'deleted' | 'left'; room_id: string }>;
  workmateAddMembers(
    roomId: string,
    input: { memberUserIds?: string[]; shareCodes?: string[] },
  ): Promise<import('./workmate-contracts').WorkmateRoomDetail>;
  workmateMarkRead(roomId: string, seq?: number): Promise<{ last_read_seq: number }>;
  workmateUploadAttachment(
    roomId: string,
    input: { filename: string; mimeType: string; dataBase64: string },
  ): Promise<import('./workmate-contracts').WorkmateAttachment>;
  workmateReadAttachment(
    roomId: string,
    attachmentId: string,
  ): Promise<{ mimeType: string; dataBase64: string }>;
  workmateSaveAttachment(
    roomId: string,
    attachmentId: string,
    filename: string,
  ): Promise<{ saved: boolean; filePath?: string }>;
  workmateSendMessage(
    roomId: string,
    input: {
      body: string;
      mentions?: import('./workmate-contracts').WorkmateMention[];
      attachmentIds?: string[];
      clientMsgId?: string;
    },
  ): Promise<{ message: import('./workmate-contracts').WorkmateMessage; deduplicated: boolean }>;
  workmatePendingReceipts(): Promise<import('./workmate-contracts').WorkmateReceipt[]>;
  workmateDecideReceipt(
    receiptId: string,
    input: { status: 'accepted' | 'deferred' | 'rejected'; note?: string },
  ): Promise<{
    receipt: import('./workmate-contracts').WorkmateReceipt;
    message: import('./workmate-contracts').WorkmateMessage;
  }>;
  workmateRevokeReceipt(
    receiptId: string,
    reason?: string,
  ): Promise<{
    receipt: import('./workmate-contracts').WorkmateReceipt;
    message: import('./workmate-contracts').WorkmateMessage;
  }>;
  browserWorkGetState(): Promise<import('./browser-work').BrowserWorkStateSnapshot>;
  browserWorkSetHostVisibility(visible: boolean): Promise<void>;
  browserWorkSyncPageBounds(bounds: import('./browser-work').BrowserPageBoundsSyncInput): void;
  browserWorkSyncComposerBounds(
    bounds: import('./browser-work').BrowserComposerBoundsSyncInput,
    visible?: boolean,
  ): Promise<void>;
  browserWorkSetModalOcclusion(occluded: boolean): Promise<void>;
  browserWorkOpenPopover(
    kind: import('./browser-work').BrowserPopoverKind,
    anchorBounds?: import('./browser-work').BrowserOverlayBounds,
  ): Promise<void>;
  browserWorkClosePopover(): Promise<void>;
  browserWorkOpenSettings(): Promise<void>;
  browserWorkOpenExtensionsManager(): Promise<void>;
  browserWorkSyncExtensionActions(
    actions: import('./browser-work').BrowserExtensionActionSummary[],
  ): Promise<void>;
  browserWorkToggleExtensionPin(
    actionKey: string,
  ): Promise<import('./browser-work').BrowserExtensionActionSummary[]>;
  browserWorkOpenExtensionPopover(
    actionKey: string,
    anchorBounds?: import('./browser-work').BrowserOverlayBounds,
  ): Promise<void>;
  browserWorkTriggerExtensionAction(actionKey: string): Promise<void>;
  browserWorkClearObservedMedia(tabId?: string): Promise<void>;
  browserWorkRevealFile(savePath: string): Promise<boolean>;
  browserWorkSetModalPanel(panel: import('./browser-work').BrowserWorkModalPanel): Promise<void>;
  browserWorkTabCreate(url?: string, activate?: boolean): Promise<import('./browser-work').BrowserTabSnapshot>;
  browserWorkTabSwitch(tabId: string): Promise<void>;
  browserWorkTabClose(tabId: string): Promise<void>;
  browserWorkNavigate(input: { tabId?: string; url: string }): Promise<void>;
  browserWorkNavAction(action: 'back' | 'forward' | 'reload' | 'stop', tabId?: string): Promise<void>;
  browserWorkSetZoom(action: 'in' | 'out' | 'reset', tabId?: string): Promise<number>;
  browserWorkSetDevicePreset(preset: import('./browser-work').BrowserDevicePreset, tabId?: string): Promise<void>;
  browserWorkFindInPage(query: string, forward?: boolean): Promise<void>;
  browserWorkStopFindInPage(): Promise<void>;
  browserWorkPrint(tabId?: string): Promise<void>;
  browserWorkCaptureScreenshot(tabId?: string): Promise<{ dataUrl: string; savedPath?: string }>;
  browserWorkSetComposerExpanded(expanded: boolean): Promise<void>;
  browserWorkUpdateComposerOptions(
    patch: import('./browser-work').BrowserComposerOptionsPatch,
  ): Promise<void>;
  browserWorkFocusOverlay(target: 'page' | 'composer' | 'popover'): Promise<void>;
  browserWorkToggleAnnotationMode(active?: boolean): Promise<void>;
  browserWorkRemoveAnnotation(annotationId: string): Promise<void>;
  browserWorkUpdateAnnotationComment(annotationId: string, comment: string): Promise<void>;
  browserWorkFocusAnnotation(annotationId: string | null): Promise<void>;
  browserWorkClearAnnotations(): Promise<void>;
  browserWorkResumeHandover(): Promise<void>;
  browserWorkSetAgentPaused(paused: boolean): Promise<void>;
  browserWorkRecordingStart(): Promise<import('./browser-work').BrowserRecordingState>;
  browserWorkRecordingSetPaused(paused: boolean): Promise<import('./browser-work').BrowserRecordingState>;
  browserWorkRecordingRemoveStep(stepId: string): Promise<import('./browser-work').BrowserRecordingState>;
  browserWorkRecordingStop(): Promise<import('./browser-work').BrowserRecordingState>;
  browserWorkRecordingCancel(): Promise<import('./browser-work').BrowserRecordingState>;
  browserWorkPlaybooksList(): Promise<import('./browser-work').BrowserPlaybookSummary[]>;
  browserWorkPlaybookGet(id: string): Promise<{
    playbook: import('./browser-work').BrowserPlaybook;
    yaml: string;
    snapshots: Record<string, import('./browser-work').BrowserPlaybookStepSnapshot>;
  } | null>;
  browserWorkPlaybookOpenDraft(input: {
    playbook?: import('./browser-work').BrowserPlaybook;
    yaml?: string;
  }): Promise<import('./browser-work').BrowserRecordingState>;
  browserWorkPlaybookSave(input: {
    playbook?: import('./browser-work').BrowserPlaybook;
    yaml?: string;
    includeSnapshots?: boolean;
  }): Promise<{ playbook: import('./browser-work').BrowserPlaybook; yaml: string }>;
  browserWorkPlaybookClearSnapshots(id: string): Promise<boolean>;
  browserWorkPlaybookDelete(id: string): Promise<boolean>;
  browserWorkPlaybookRun(input: {
    playbookId: string;
    params?: Record<string, unknown>;
    tabId?: string;
  }): Promise<import('./browser-work').BrowserPlaybookRunResult>;
  browserWorkPlaybookHealApply(
    proposalId?: string,
  ): Promise<{ playbook: import('./browser-work').BrowserPlaybook; yaml: string } | null>;
  browserWorkPlaybookHealDismiss(): Promise<void>;
  browserWorkListHistory(query?: string, limit?: number): Promise<import('./browser-work').BrowserHistoryEntry[]>;
  browserWorkSuggest(query?: string, limit?: number): Promise<import('./browser-work').BrowserOmniboxSuggestion[]>;
  browserWorkSyncOmnibox(input: {
    open: boolean;
    query?: string;
    activeIndex?: number;
    anchorBounds?: import('./browser-work').BrowserOverlayBounds;
  }): Promise<import('./browser-work').BrowserOmniboxSuggestion[]>;
  browserWorkClearData(options: import('./browser-work').BrowserClearDataOptions): Promise<void>;
  browserWorkBookmarkAdd(input: { title: string; url: string; faviconUrl?: string; folder?: string }): Promise<import('./browser-work').BrowserBookmarkItem>;
  browserWorkBookmarkRemove(id: string): Promise<void>;
  browserWorkImportBookmarks(source: 'chrome' | 'edge'): Promise<import('./browser-work').BrowserBookmarkImportResult>;
  browserWorkListCredentials(): Promise<import('./browser-work').BrowserCredentialSummary[]>;
  browserWorkSaveCredential(input: {
    id?: string;
    url: string;
    label?: string;
    username: string;
    password: string;
  }): Promise<import('./browser-work').BrowserCredentialSummary>;
  browserWorkDeleteCredential(id: string): Promise<void>;
  browserWorkDecideSavePrompt(save: boolean): Promise<void>;
  browserWorkImportPasswordsCsv(input: {
    filePath: string;
    deleteSourceAfterImport: boolean;
  }): Promise<import('./browser-work').BrowserCsvImportResult>;
  browserWorkAutofillManual(credentialId: string): Promise<{ ok: boolean }>;
  browserWorkUpdateSettings(patch: Partial<import('./browser-work').BrowserSettingsState>): Promise<import('./browser-work').BrowserSettingsState>;
  browserWorkPickCsvFile(): Promise<{ filePath: string | null }>;
  browserWorkRevealDownload(id: string): Promise<void>;
  browserWorkOpenExternal(url?: string): Promise<void>;
  browserWorkAgentGetSession(sessionId?: string): Promise<{
    session_id: string;
    title: string;
    messages: import('./agent-runtime').BuiltinAgentSessionMessage[];
  } | null>;
  browserWorkAgentRun(input: {
    prompt: string;
    sessionId?: string;
    createNewSession?: boolean;
    model?: string;
    thinking?: string;
    approvalMode?: import('./agent-runtime').BuiltinAgentApprovalMode;
    attachments?: WorkbenchBuildAttachment[];
    useAnnotations?: boolean;
  }): Promise<{
    run_id: string;
    session_id: string;
    status: import('./agent-runtime').BuiltinAgentRunState['status'];
  }>;
  browserWorkAgentPoll(input: {
    runId: string;
    after?: number;
    waitMs?: number;
  }): Promise<{
    run: import('./agent-runtime').BuiltinAgentRunState;
    events: import('./agent-runtime').BuiltinAgentRunEvent[];
    next_cursor: number;
  }>;
  browserWorkAgentCancel(runId: string): Promise<import('./agent-runtime').BuiltinAgentRunState>;
  browserWorkAgentResolveApproval(input: {
    runId: string;
    approvalId: string;
    allowed: boolean;
    allowForRun?: boolean;
    feedback?: string;
  }): Promise<unknown>;
  browserWorkAgentAnswerQuestion(input: {
    runId: string;
    questionId: string;
    answers: import('./agent-runtime').BuiltinAgentQuestionResponseItem[];
    skipped?: boolean;
  }): Promise<unknown>;
  subscribe(listener: (event: SeedEvent) => void): () => void;
};

export type ExternalWorkbenchAgentStatus = {
  enabled: boolean;
  mcpUrl: string;
  codexDetected?: boolean;
  codexConfigured: boolean;
  skillInstalled: boolean;
  skillVersion: string | null;
  bundledSkillVersion: string;
  skillUpdateAvailable: boolean;
  codexConfigPath: string;
  skillInstallPaths: string[];
  antigravityDetected?: boolean;
  antigravityConfigured: boolean;
  antigravitySkillInstalled: boolean;
  antigravitySkillVersion: string | null;
  antigravitySkillUpdateAvailable: boolean;
  antigravityConfigPath: string;
  antigravitySkillInstallPaths: string[];
  workbuddyDetected?: boolean;
  workbuddyConfigured: boolean;
  workbuddySkillInstalled: boolean;
  workbuddySkillVersion: string | null;
  workbuddySkillUpdateAvailable: boolean;
  workbuddyConfigPath: string;
  workbuddySkillInstallPaths: string[];
};

export type SeedWindowEditAction = 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll';

export type SeedWindowApi = {
  platform: NodeJS.Platform;
  getPathForFile(file: File): string;
  copyText(text: string, html?: string): Promise<void>;
  openSystemPrivacySettings(scope: 'files_and_folders' | 'full_disk_access'): Promise<boolean>;
  reportDiagnostic(input: { event: string; message: string; error_stack?: string; error_name?: string }): void;
  reportActiveView(view: string): void;
  reportBreadcrumb(category: string, action: string): void;
  editAction(action: SeedWindowEditAction): Promise<void>;
  minimize(): Promise<void>;
  toggleMaximize(): Promise<boolean>;
  toggleFullScreen(): Promise<boolean>;
  toggleDevTools(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  subscribeMaximized(listener: (maximized: boolean) => void): () => void;
};

export const ipcChannels = {
  dismissAnnouncement: 'seed:announcements:dismiss',
  activateAnnouncement: 'seed:announcements:activate',
  announcementBackground: 'seed:announcements:background',
  mountPluginView: 'seed:plugins:mount-view',
  pluginViewMessage: 'seed:plugins:view-message',
  pluginViewEvent: 'seed:plugins:view-event',
  unmountPluginView: 'seed:plugins:unmount-view',
  listOrphanedPluginData: 'seed:plugins:list-orphaned-data',
  resetOrphanedPluginData: 'seed:plugins:reset-orphaned-data',
  snapshot: 'seed:snapshot',
  readExperienceTips: 'seed:experience-tips:read',
  recordExperienceTipShare: 'seed:experience-tips:share',
  setExperienceTipLike: 'seed:experience-tips:like',
  createExperienceTipComment: 'seed:experience-tips:comment-create',
  uploadExperienceTipCommentImage: 'seed:experience-tips:comment-image-upload',
  toggleExperienceTipCommentReaction: 'seed:experience-tips:comment-react',
  deleteExperienceTipComment: 'seed:experience-tips:comment-delete',
  removeExperienceTip: 'seed:experience-tips:remove',
  openExperienceTipSource: 'seed:experience-tips:open-source',
  obsidianPluginStatus: 'seed:obsidian-plugin:status',
  installObsidianPlugin: 'seed:obsidian-plugin:install',
  personalCreditWallet: 'seed:credits:personal-wallet',
  personalCreditGrants: 'seed:credits:personal-grants',
  signIn: 'seed:account:sign-in',
  cancelSignIn: 'seed:account:cancel-sign-in',
  logout: 'seed:account:logout',
  openWebsite: 'seed:distribution:open-website',
  dismissWhatsNew: 'seed:changelog:dismiss',
  readChangelog: 'seed:changelog:read',
  openChangelogUrl: 'seed:changelog:open-url',
  openPersonalWallet: 'seed:credits:open-personal-wallet',
  readProfile: 'seed:account:read-profile',
  updateProfile: 'seed:account:update-profile',
  launchAtLogin: 'seed:settings:launch-at-login',
  preventSystemSleep: 'seed:settings:prevent-system-sleep',
  telemetryEnabled: 'seed:settings:telemetry-enabled',
  builtinTerminalEnabled: 'seed:settings:builtin-terminal',
  agentApprovalMode: 'seed:settings:agent-approval-mode',
  workbenchMcpEnabled: 'seed:settings:workbench-mcp-enabled',
  externalWorkbenchStatus: 'seed:workbench:external-agent-status',
  setupCodexWorkbench: 'seed:workbench:setup-codex',
  setupAntigravityWorkbench: 'seed:workbench:setup-antigravity',
  setupWorkbuddyWorkbench: 'seed:workbench:setup-workbuddy',
  autoUpdatePlugins: 'seed:settings:auto-update-plugins',
  pluginDevelopmentEnabled: 'seed:settings:plugin-development-enabled',
  systemNotificationsEnabled: 'seed:settings:system-notifications',
  notificationPreferences: 'seed:settings:notifications',
  languagePreference: 'seed:settings:language-preference',
  themePreference: 'seed:settings:theme-preference',
  setThemeBinding: 'seed:settings:set-theme-binding',
  resetThemes: 'seed:settings:reset-themes',
  checkForUpdates: 'seed:updates:check',
  downloadUpdate: 'seed:updates:download',
  installUpdate: 'seed:updates:install',
  clearAudit: 'seed:audit:clear',
  queryAudit: 'seed:audit:query',
  queryUsage: 'seed:usage:query',
  queryUsageRecords: 'seed:usage:records',
  uploadLogs: 'seed:logs:upload',
  exportLogs: 'seed:logs:export',
  cancelLogUpload: 'seed:logs:cancel-upload',
  refreshPluginCatalog: 'seed:plugins:refresh-catalog',
  loadMorePluginCatalog: 'seed:plugins:load-more-catalog',
  searchPluginCatalog: 'seed:plugins:search-catalog',
  setActiveOrganization: 'seed:organization:set-active',
  installPlugin: 'seed:plugins:install',
  updateAllPlugins: 'seed:plugins:update-all',
  cancelPluginInstall: 'seed:plugins:cancel-install',
  uninstallPlugin: 'seed:plugins:uninstall',
  agentSettingsSnapshot: 'seed:agent:settings-snapshot',
  requestNavigation: 'seed:app:request-navigation',
  agentSelectDefaultModel: 'seed:agent:select-default-model',
  agentSaveDualModelRouting: 'seed:agent:save-dual-model-routing',
  agentSaveCustomModels: 'seed:agent:save-custom-models',
  agentSetMemoryMode: 'seed:agent:set-memory-mode',
  agentUpsertMemory: 'seed:agent:upsert-memory',
  agentConfirmMemory: 'seed:agent:confirm-memory',
  agentRejectMemory: 'seed:agent:reject-memory',
  agentRemoveMemory: 'seed:agent:remove-memory',
  agentClearMemory: 'seed:agent:clear-memory',
  agentRemoveSkill: 'seed:agent:remove-skill',
  workbenchCall: 'seed:workbench:call',
  workbenchTemplateCall: 'seed:workbench:template-call',
  workbenchPickSeedAppFile: 'seed:workbench:pick-seedapp-file',
  workbenchSaveSeedAppFile: 'seed:workbench:save-seedapp-file',
  workbenchOpenExportedFile: 'seed:workbench:open-exported-file',
  workbenchReadSessionImage: 'seed:workbench:read-session-image',
  workbenchListDatasets: 'seed:workbench:list-datasets',
  workbenchListMentionSources: 'seed:workbench:list-mention-sources',
  workbenchBuildSession: 'seed:workbench:build-session',
  workbenchListSessions: 'seed:workbench:list-sessions',
  workbenchDeleteSession: 'seed:workbench:delete-session',
  workbenchBuildSubmit: 'seed:workbench:build-submit',
  workbenchBuildPoll: 'seed:workbench:build-poll',
  workbenchBuildCancel: 'seed:workbench:build-cancel',
  workbenchBuildSteer: 'seed:workbench:build-steer',
  workbenchBuildAnswerQuestion: 'seed:workbench:build-answer-question',
  workbenchBuildRespondCapabilityApproval: 'seed:workbench:build-respond-capability-approval',
  workbenchCopilotSync: 'seed:workbench:copilot-sync',
  workbenchCopilotInvokeAction: 'seed:workbench:copilot-action-invoke',
  workbenchCopilotActionResult: 'seed:workbench:copilot-action-result',
  workbenchPageInspectResult: 'seed:workbench:page-inspect-result',
  workbenchListModels: 'seed:workbench:list-models',
  workbenchListRetrievalModels: 'seed:workbench:list-retrieval-models',
  workbenchRunAI: 'seed:workbench:run-ai',
  workbenchEmbedAI: 'seed:workbench:embed-ai',
  workbenchRerankAI: 'seed:workbench:rerank-ai',
  workbenchInvokeCapability: 'seed:workbench:invoke-capability',
  workbenchVoiceStart: 'seed:workbench:voice-start',
  workbenchVoiceStop: 'seed:workbench:voice-stop',
  workbenchVoiceCancel: 'seed:workbench:voice-cancel',
  meetingSnapshot: 'seed:meeting:snapshot',
  meetingList: 'seed:meeting:list',
  meetingGet: 'seed:meeting:get',
  meetingStart: 'seed:meeting:start',
  meetingImportAudio: 'seed:meeting:import-audio',
  meetingPause: 'seed:meeting:pause',
  meetingResume: 'seed:meeting:resume',
  meetingStop: 'seed:meeting:stop',
  meetingCancel: 'seed:meeting:cancel',
  meetingSwitchSource: 'seed:meeting:switch-source',
  meetingUpdate: 'seed:meeting:update',
  meetingDelete: 'seed:meeting:delete',
  meetingRenameSpeaker: 'seed:meeting:rename-speaker',
  meetingRespondSuggestion: 'seed:meeting:respond-suggestion',
  meetingSummarize: 'seed:meeting:summarize',
  meetingListExporters: 'seed:meeting:list-exporters',
  meetingUpdateSettings: 'seed:meeting:update-settings',
  meetingExportToPlugin: 'seed:meeting:export-to-plugin',
  meetingExportMarkdownFile: 'seed:meeting:export-markdown-file',
  meetingOpenExternalUrl: 'seed:meeting:open-external-url',
  meetingRevealFile: 'seed:meeting:reveal-file',
  meetingReadAudio: 'seed:meeting:read-audio',
  meetingDeleteOwnVoiceprint: 'seed:meeting:delete-own-voiceprint',
  meetingSetOverlayMode: 'seed:meeting:set-overlay-mode',
  meetingShowMainWindow: 'seed:meeting:show-main-window',
  meetingCloud: 'seed:meeting:cloud',
  homeBriefing: 'seed:home:briefing',
  homeSignalAction: 'seed:home:signal-action',
  homeRecordEvent: 'seed:home:record-event',
  homeConsolidateMemory: 'seed:home:consolidate-memory',
  homePersonalRun: 'seed:home:personal-run',
  homePersonalPoll: 'seed:home:personal-poll',
  homePersonalCancel: 'seed:home:personal-cancel',
  homePersonalSession: 'seed:home:personal-session',
  homePersonalAnswerQuestion: 'seed:home:personal-answer-question',
  homePersonalResolveApproval: 'seed:home:personal-resolve-approval',
  homePersonalSpeak: 'seed:home:personal-speak',
  homePersonalSpeakEnqueue: 'seed:home:personal-speak-enqueue',
  homePersonalSpeakFinish: 'seed:home:personal-speak-finish',
  homePersonalSpeakStop: 'seed:home:personal-speak-stop',
  homeAutomationsList: 'seed:home:automations-list',
  homeAutomationsCreate: 'seed:home:automations-create',
  homeAutomationsUpdate: 'seed:home:automations-update',
  homeAutomationsDelete: 'seed:home:automations-delete',
  homeAutomationsRunNow: 'seed:home:automations-run-now',
  homeProactiveState: 'seed:home:proactive-state',
  homeProactiveUpdatePolicy: 'seed:home:proactive-update-policy',
  workmateUpsertShareCard: 'seed:workmate:upsert-share-card',
  workmateGetGovernance: 'seed:workmate:get-governance',
  workmateRotateShareCode: 'seed:workmate:rotate-share-code',
  workmateCreateInviteCode: 'seed:workmate:create-invite-code',
  workmateRevokeInviteCode: 'seed:workmate:revoke-invite-code',
  workmateReviewJoinRequest: 'seed:workmate:review-join-request',
  workmateDisconnectRoom: 'seed:workmate:disconnect-room',
  workmateResolveShareCard: 'seed:workmate:resolve-share-card',
  workmateDirectory: 'seed:workmate:directory',
  workmateListRooms: 'seed:workmate:list-rooms',
  workmateCreateRoom: 'seed:workmate:create-room',
  workmateGetRoom: 'seed:workmate:get-room',
  workmateRenameRoom: 'seed:workmate:rename-room',
  workmateDeleteRoom: 'seed:workmate:delete-room',
  workmateAddMembers: 'seed:workmate:add-members',
  workmateMarkRead: 'seed:workmate:mark-read',
  workmateUploadAttachment: 'seed:workmate:upload-attachment',
  workmateReadAttachment: 'seed:workmate:read-attachment',
  workmateSaveAttachment: 'seed:workmate:save-attachment',
  workmateSendMessage: 'seed:workmate:send-message',
  workmatePendingReceipts: 'seed:workmate:pending-receipts',
  workmateDecideReceipt: 'seed:workmate:decide-receipt',
  workmateRevokeReceipt: 'seed:workmate:revoke-receipt',
  browserWorkGetState: 'seed:browser-work:get-state',
  browserWorkSetHostVisibility: 'seed:browser-work:set-host-visibility',
  browserWorkSyncPageBounds: 'seed:browser-work:sync-page-bounds',
  browserWorkSyncComposerBounds: 'seed:browser-work:sync-composer-bounds',
  browserWorkSetModalOcclusion: 'seed:browser-work:set-modal-occlusion',
  browserWorkOpenPopover: 'seed:browser-work:open-popover',
  browserWorkClosePopover: 'seed:browser-work:close-popover',
  browserWorkOpenSettings: 'seed:browser-work:open-settings',
  browserWorkOpenExtensionsManager: 'seed:browser-work:open-extensions-manager',
  browserWorkSyncExtensionActions: 'seed:browser-work:sync-extension-actions',
  browserWorkToggleExtensionPin: 'seed:browser-work:toggle-extension-pin',
  browserWorkOpenExtensionPopover: 'seed:browser-work:open-extension-popover',
  browserWorkTriggerExtensionAction: 'seed:browser-work:trigger-extension-action',
  browserWorkClearObservedMedia: 'seed:browser-work:clear-observed-media',
  browserWorkRevealFile: 'seed:browser-work:reveal-file',
  browserWorkSetModalPanel: 'seed:browser-work:set-modal-panel',
  browserWorkTabCreate: 'seed:browser-work:tab-create',
  browserWorkTabSwitch: 'seed:browser-work:tab-switch',
  browserWorkTabClose: 'seed:browser-work:tab-close',
  browserWorkNavigate: 'seed:browser-work:navigate',
  browserWorkNavAction: 'seed:browser-work:nav-action',
  browserWorkSetZoom: 'seed:browser-work:set-zoom',
  browserWorkSetDevicePreset: 'seed:browser-work:set-device-preset',
  browserWorkFindInPage: 'seed:browser-work:find-in-page',
  browserWorkStopFindInPage: 'seed:browser-work:stop-find-in-page',
  browserWorkPrint: 'seed:browser-work:print',
  browserWorkCaptureScreenshot: 'seed:browser-work:capture-screenshot',
  browserWorkSetComposerExpanded: 'seed:browser-work:set-composer-expanded',
  browserWorkUpdateComposerOptions: 'seed:browser-work:update-composer-options',
  browserWorkFocusOverlay: 'seed:browser-work:focus-overlay',
  browserWorkToggleAnnotationMode: 'seed:browser-work:toggle-annotation-mode',
  browserWorkRemoveAnnotation: 'seed:browser-work:remove-annotation',
  browserWorkUpdateAnnotationComment: 'seed:browser-work:update-annotation-comment',
  browserWorkFocusAnnotation: 'seed:browser-work:focus-annotation',
  browserWorkClearAnnotations: 'seed:browser-work:clear-annotations',
  browserWorkResumeHandover: 'seed:browser-work:resume-handover',
  browserWorkSetAgentPaused: 'seed:browser-work:set-agent-paused',
  browserWorkRecordingStart: 'seed:browser-work:recording-start',
  browserWorkRecordingSetPaused: 'seed:browser-work:recording-set-paused',
  browserWorkRecordingRemoveStep: 'seed:browser-work:recording-remove-step',
  browserWorkRecordingStop: 'seed:browser-work:recording-stop',
  browserWorkRecordingCancel: 'seed:browser-work:recording-cancel',
  browserWorkPlaybooksList: 'seed:browser-work:playbooks-list',
  browserWorkPlaybookGet: 'seed:browser-work:playbook-get',
  browserWorkPlaybookOpenDraft: 'seed:browser-work:playbook-open-draft',
  browserWorkPlaybookSave: 'seed:browser-work:playbook-save',
  browserWorkPlaybookClearSnapshots: 'seed:browser-work:playbook-clear-snapshots',
  browserWorkPlaybookDelete: 'seed:browser-work:playbook-delete',
  browserWorkPlaybookRun: 'seed:browser-work:playbook-run',
  browserWorkPlaybookHealApply: 'seed:browser-work:playbook-heal-apply',
  browserWorkPlaybookHealDismiss: 'seed:browser-work:playbook-heal-dismiss',
  browserWorkListHistory: 'seed:browser-work:list-history',
  browserWorkSuggest: 'seed:browser-work:suggest',
  browserWorkSyncOmnibox: 'seed:browser-work:sync-omnibox',
  browserWorkClearData: 'seed:browser-work:clear-data',
  browserWorkBookmarkAdd: 'seed:browser-work:bookmark-add',
  browserWorkBookmarkRemove: 'seed:browser-work:bookmark-remove',
  browserWorkImportBookmarks: 'seed:browser-work:import-bookmarks',
  browserWorkListCredentials: 'seed:browser-work:list-credentials',
  browserWorkSaveCredential: 'seed:browser-work:save-credential',
  browserWorkDeleteCredential: 'seed:browser-work:delete-credential',
  browserWorkDecideSavePrompt: 'seed:browser-work:decide-save-prompt',
  browserWorkImportPasswordsCsv: 'seed:browser-work:import-passwords-csv',
  browserWorkAutofillManual: 'seed:browser-work:autofill-manual',
  browserWorkUpdateSettings: 'seed:browser-work:update-settings',
  browserWorkPickCsvFile: 'seed:browser-work:pick-csv-file',
  browserWorkRevealDownload: 'seed:browser-work:reveal-download',
  browserWorkOpenExternal: 'seed:browser-work:open-external',
  browserWorkAgentGetSession: 'seed:browser-work:agent-get-session',
  browserWorkAgentRun: 'seed:browser-work:agent-run',
  browserWorkAgentPoll: 'seed:browser-work:agent-poll',
  browserWorkAgentCancel: 'seed:browser-work:agent-cancel',
  browserWorkAgentResolveApproval: 'seed:browser-work:agent-resolve-approval',
  browserWorkAgentAnswerQuestion: 'seed:browser-work:agent-answer-question',
  windowEditAction: 'seed:window:edit-action',
  windowMinimize: 'seed:window:minimize',
  windowCopyText: 'seed:window:copy-text',
  windowOpenSystemPrivacySettings: 'seed:window:open-system-privacy-settings',
  windowToggleMaximize: 'seed:window:toggle-maximize',
  windowToggleFullScreen: 'seed:window:toggle-fullscreen',
  windowToggleDevTools: 'seed:window:toggle-devtools',
  windowClose: 'seed:window:close',
  windowIsMaximized: 'seed:window:is-maximized',
  windowMaximizedChanged: 'seed:window:maximized-changed',
  event: 'seed:event',
} as const;

export type LocalFileMethod = 'list' | 'stat' | 'search' | 'read' | 'mkdir' | 'write' | 'edit' | 'move' | 'delete';
export type LocalFileWriteMethod = 'mkdir' | 'write' | 'edit' | 'move' | 'delete';

export type CapsMethodRisk = 'read' | 'write' | 'control';

export type CapsMethodDescriptor = {
  name: string;
  display_name?: SeedLocalizedText;
  platforms?: Array<'darwin' | 'linux' | 'win32'>;
  risk: CapsMethodRisk;
  description?: SeedLocalizedText;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
};

export type CapsPluginDescriptor = {
  provider_plugin_id?: string;
  id: string;
  version: number;
  exposure?: 'terminal' | 'plugin' | 'local';
  description?: SeedLocalizedText;
  annotations?: Record<string, unknown>;
  errors?: Record<string, SeedLocalizedText>;
  methods: CapsMethodDescriptor[];
  events?: import('@motus-ai/seed-sdk').CapabilityEvent[];
  roots?: Array<{
    id: string;
    label: string;
    display_path: string;
    permissions: FilesystemPermission[];
  }>;
};

export type FilesystemRoot = {
  id: string;
  label: string;
  displayPath: string;
  permissions: FilesystemPermission[];
  createdAt: string;
  updatedAt: string;
  rootPath: string;
};

export type SeedPluginRuntimeDefinition = {
  installation_id?: string;
  source?: 'development';
  api_version: 2;
  has_service: boolean;
  resources: string[];
  sdk_manifest: import('@motus-ai/seed-sdk').PluginManifest;
  package_id: string;
  version: string;
  name?: SeedLocalizedText;
  icon_data_url?: string;
  icon_dark_data_url?: string;
  publisher_type: 'official' | 'community';
  runtime_kind: 'sandboxed-web' | 'native-host';
  root_path: string;
  entry_path: string;
  sidecars: Array<{ id: string; path: string }>;
  permissions: string[];
  configuration_revision?: string;
  consumes: SeedConsumedCapability[];
  capabilities: CapsPluginDescriptor[];
};

export type WorkerCommand =
  | {
      type: 'configure';
      requestId?: string;
      appVersion: string;
      locale: string;
      backupRoot: string;
      pluginDataRoot: string;
      plugins: SeedPluginRuntimeDefinition[];
    }
  | { type: 'unconfigure' }
  | {
      type: 'host.result';
      requestId: string;
      ok: boolean;
      result?: unknown;
      error?: string;
      errorCode?: string;
      errorParams?: Record<string, string | number | boolean>;
      errorBilling?: SeedBillingReceipt;
    }
  | { type: 'native.runtime.updated'; packageId: string; snapshot: NativePluginRuntimeSnapshot | null }
  | { type: 'plugin.capability.list'; requestId: string; packageId: string }
  | { type: 'plugin.capability.cancel'; requestId: string }
  | {
      type: 'plugin.capability.invoke';
      requestId: string;
      packageId: string;
      invocation: import('@motus-ai/seed-sdk').SeedPluginCapabilityInvocation;
      chain: string[];
      invocation_scope_id?: string;
      trace?: DiagnosticTraceContext;
    }
  | { type: 'local-gateway.event'; event: import('@motus-ai/seed-sdk').SeedLocalGatewayEvent }
  | { type: 'obsidian-bridge.event'; workspace_id: string; event: Record<string, unknown>; transient?: boolean }
  | { type: 'workbench.mcp.configure'; enabled: boolean }
  | { type: 'shutdown' };

export type WorkerEvent =
  | {
      type: 'diagnostic';
      level: 'info' | 'warn' | 'error' | 'fatal';
      event: string;
      message: string;
      error_name?: string;
      error_stack?: string;
      plugin_id?: string;
      plugin_version?: string;
      request_id?: string;
      operation?: string;
      trace_id?: string;
      span_id?: string;
      parent_span_id?: string;
      phase?: 'started' | 'completed' | 'failed';
      duration_ms?: number;
      error_code?: string;
      details?: Record<string, string | number | boolean | null>;
    }
  | { type: 'plugin.runtime.ready'; packageId: string; configurationRevision?: string }
  | { type: 'plugin.runtime.failed'; packageId: string; message: string; configurationRevision?: string }
  | {
      type: 'host.invoke';
      requestId: string;
      service: string;
      arguments: Record<string, unknown>;
      trace?: import('./diagnostic-trace').DiagnosticTraceContext;
    }
  | {
      type: 'plugin.capability.result' | 'configure.result';
      requestId: string;
      ok: boolean;
      result?: unknown;
      error?: string;
      errorCode?: string;
      errorParams?: Record<string, string | number | boolean>;
      errorBilling?: SeedBillingReceipt;
    }
  | {
      type: 'task.changed';
      requestId: string;
      taskId: string;
      phase: 'started' | 'completed' | 'failed';
      operation: string;
    }
  | { type: 'audit'; entry: Omit<AuditEntry, 'id' | 'timestamp'> };

export type NativePluginRuntimeSnapshot = {
  capabilities: string[];
  capabilityDefinitions?: import('@motus-ai/seed-sdk').CapabilityDefinition[];
  localApi?: Omit<import('@motus-ai/seed-sdk').SeedLocalApiRegistration, 'handle'>;
  connections: import('@motus-ai/seed-sdk').SeedConnectionSnapshot[];
};

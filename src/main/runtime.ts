import { homedir } from 'node:os';
import { isIP } from 'node:net';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { closeSync, openSync, readSync } from 'node:fs';
import { copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { app, BrowserWindow, dialog, nativeImage, nativeTheme, net, powerSaveBlocker, shell, session } from 'electron';
import { z } from 'zod';
import { WorkbenchExportRunner } from './workbench/export/export-runner';
import { renderHtmlWithElectron } from './workbench/export/html-visual';
import {
  assertSafeExportedFilePath,
  parseWorkbenchExportInput,
  type ExportDatasetPageResult,
} from './workbench/export/workbench-exporter';
import {
  buildWorkbenchPageInspectSummary,
  captureWorkbenchMirrorWithElectron,
  type WorkbenchPageInspectFramePayload,
  type WorkbenchPageInspectVisualMeta,
} from './workbench/workbench-page-inspect';
import { WorkbenchTemplatesCoordinator } from './workbench/workbench-templates-coordinator';
import {
  ModelCatalogCoordinator,
  toModelCatalogMeta,
} from './agent/model-catalog-coordinator';
import {
  normalizeWorkbenchCopilotConfig,
  type WorkbenchCopilotConfig,
} from '@motus-ai/seed-sdk/workbench/contracts';
import { buildConfig } from '../shared/build-config.generated';
import {
  BUILTIN_AGENT_STORAGE_ID,
  LEGACY_AGENT_HARNESS_PLUGIN_ID,
  resolveAgentToolName,
  type BuiltinAgentMemoryAttachment,
  type BuiltinAgentModelSummary,
  type BuiltinAgentOperation,
  type BuiltinAgentPendingQuestion,
  type BuiltinAgentQuestionResponseItem,
  type BuiltinAgentRunState,
} from '../shared/agent-runtime';
import {
  pluginConfigurationKey,
  type AppUpdateState,
  AuditQueryInput,
  LocalClientAuthorization,
  PluginInstallProgress,
  SeedAgentToolMeta,
  SeedAppNavigationTarget,
  SeedCatalogPage,
  SeedCatalogPlugin,
  SeedDebugCatalogOrganization,
  SeedDistribution,
  SeedDistributionEvent,
  SeedEnterpriseClientBranding,
  SeedEvent,
  SeedInstalledPlugin,
  SeedLanguagePreference,
  SeedNotificationPreferences,
  SeedPluginRuntimeDefinition,
  SeedSnapshot,
  SeedThemeBindingTarget,
  SeedThemePreference,
  SeedThemeSelection,
  TerminalLogUploadProgress,
  TerminalLogUploadRange,
  TerminalUserProfile,
  UpdateProfileInput,
  WorkerEvent,
} from '../shared/contracts';
import { resolveSeedLocale } from './i18n/locale';
import { nativeMenuMessages } from './i18n/native-menu';
import { workbenchVoiceMessages } from './i18n/workbench-voice';
import { openPluginPath } from './plugins/plugin-path-opening';
import { invokePluginSettings } from './plugins/plugin-settings';
import { pluginUserProfile } from './plugins/plugin-user-profile';
import { pluginCatalogV2Url, pluginDebugOrganizationsV2Url } from './plugins/plugin-catalog-url';
import { PluginCapabilityCatalog } from './plugins/plugin-capability-catalog';
import { PluginEventBroker } from './plugins/plugin-event-broker';
import { PluginCloudResourceBroker } from './plugins/plugin-cloud-resources';
import {
  requestExperienceTips,
  type ExperienceTipCloudRequest,
} from './cloud/experience-tips';
import {
  ExperienceTipsRouter,
  type ExperienceTipsEdgeAnnotation,
  type ExperienceTipsEdgeProvider,
} from './experience-tips-router';
import {
  experienceCommentImageUploadResultSchema,
  experienceCommentReactionSummarySchema,
  experienceCommentReplySchema,
  experienceFeatureCountsResponseSchema,
  experienceTagsResponseSchema,
  experienceTipArticleSchema,
  experienceTipCommentsResponseSchema,
  experienceTipContextSchema,
  experienceTipCountsSchema,
  experienceTipEngagementSchema,
  experienceTipShareCountSchema,
  experienceTipPageSchema,
  experienceTipWriteSchema,
  experienceTipsLocalScope,
  experienceTipsObsidianClient,
  type ExperienceCommentCreate,
  type ExperienceCommentDelete,
  type ExperienceCommentReactionToggle,
  type ExperienceTipRead,
  type ExperienceTipLike,
  type ExperienceTipRemoval,
  type ExperienceTipResult,
  type ExperienceTipSource,
} from '../shared/experience-tips';
import {
  pluginAuditRecordSchema,
  seedCatalogResponseSchema,
  seedDebugOrganizationsResponseSchema,
  serverUrlSchema,
} from '../shared/validation';
import { resolveSeedLocalizedText, type SeedLocalizedText } from '../shared/plugin-manifest';
import { basePackageIdOf, formatOrgPluginInstanceId, parseOrgPluginInstanceId } from '../shared/plugin-instance';
import {
  BUILTIN_HOME_PLUGIN_ID,
  BUILTIN_RECORDING_PLUGIN_ID,
  isBuiltinCapabilityPlugin,
} from '../shared/builtin-capabilities';
import type {
  HomeBehaviorEventInput,
  HomeBriefingSnapshot,
  HomeCollision,
  HomeIdentity,
  HomeSignalActionInput,
  HomeSignalCard,
} from '../shared/home-contracts';
import { BehaviorObserver, buildStableSignalPatternKey } from './home/behavior-observer';
import {
  extractHomePreferenceRules,
  mergeHomeBriefingSources,
  type HomeProviderResult,
} from './home/home-aggregator';
import {
  buildMemoryAttachments,
  buildPersonalEpisodeDigest,
  extractMemoryAttachmentsFromSessionMessages,
  isTextPreviewableFile,
} from './home/personal-episode-digest';
import { reflectRecurringFocuses } from './home/personal-memory-reflector';
import {
  computeQuietHoursEndTime,
  isWithinQuietHours,
  MORNING_BRIEFING_TASK_ID,
  PersonalScheduler,
  type PersonalTaskExecutionResult,
  type PersonalTaskRunContext,
} from './home/personal-scheduler';
import {
  buildPlaybookPatrolOutcome,
  extractPlaybookPatrolPayload,
} from './home/playbook-patrol';
import { parsePlaybookYaml } from './browser/playbook-store';
import { PersonalSpeechSynthesizer, type PersonalSpeechBillingClient } from './home/personal-speech';
import { WorkmateManager } from './workmate/workmate-manager';
import type {
  MeetingDetail,
  MeetingExportPayload,
  MeetingExportResult,
  MeetingExporterTarget,
  MeetingCloudOperation,
  MeetingLanguage,
  MeetingLiveSnapshot,
  MeetingOverlayMode,
  MeetingOverlayState,
  MeetingOrigin,
  MeetingRecord,
  MeetingSettings,
  MeetingSource,
  MeetingSummary,
  MeetingTranslationLanguage,
  MeetingVoiceprintState,
} from '../shared/meeting';
import { MeetingCloudService, type MeetingEdgeProviderRef } from './meeting/meeting-cloud';
import { MeetingManager, type MeetingLifecycleEventData } from './meeting/meeting-manager';
import { ConnectorManager } from './system/connector-manager';
import { AgentRuntimeManager } from './system/agent-runtime-manager';
import { SystemLocationService } from './system/location-service';
import { WorkbenchRuntimeManager } from './workbench/workbench-runtime-manager';
import { WorkbenchLocalFileReader } from './workbench/workbench-attachments';
import {
  getExternalAgentIntegrationStatus,
  setupAntigravityWorkbenchIntegration,
  setupCodexWorkbenchIntegration,
  setupWorkbuddyWorkbenchIntegration,
  syncInstalledExternalWorkbenchAgents,
  type ExternalAgentId,
} from './workbench/external-agent-setup';
import type { WorkbenchPublishedBundle, WorkbenchSnapshot, WorkbenchRuntimeOperation } from '../shared/workbench';
import {
  filterRetiredCatalogPlugins,
  filterRetiredRuntimePlugins,
  isRetiredBuiltinPlugin,
} from './plugins/builtin-retired-plugins';
import { BuiltinCapabilityRegistry } from './builtin-capabilities';
import { migrateLegacyAgentHarness } from './plugins/legacy-agent-harness-migration';
import { migrateLegacyOrgPlugin } from './plugins/legacy-org-plugin-migration';
import { migrateLegacyWorkbenchesToOrg } from './workbench/legacy-workbench-org-migration';
import {
  ObsidianAgentBridge,
  type ObsidianBridgeRequest,
  type ObsidianBridgeToolMeta,
} from './plugins/obsidian-agent-bridge';
import {
  CloudAuthHttpError,
  createCloudAuthorization,
  cloudSessionWasRejected,
  exchangeCloudAuthorizationCode,
  openCloudAuthorization,
  parseCloudAuthorizationCallback,
  readCloudUser,
  refreshCloudCredential,
  revokeCloudCredential,
  stateMatches,
  updateCloudUser,
} from './cloud/cloud-auth';
import { FileBroker } from './brokers/files';
import { fileBrokerPermissions } from './brokers/files/permissions';
import { ScreenCaptureService } from './system/screen-capture-service';
import { AudioService } from './audio/audio-service';
import { SeedPluginSandboxSupervisor } from './plugins/plugin-sandbox-host';
import { NativePluginManager } from './plugins/native-plugin-manager';
import {
  nativePluginSnapshotFingerprint,
  PluginRuntimeSnapshotCache,
} from './plugins/plugin-runtime-snapshot-cache';
import { registerStaticPluginResources, SeedPluginViewHost } from './plugins/plugin-view-host';
import { currentNativePluginRuntimeDefinition } from './plugins/native-plugin-runtime-definition';
import { SeedStore } from './store';
import { SeedPluginInstaller } from './plugins/seed-plugin-installer';
import { PluginUpdates } from './plugins/plugin-updates';
import { SystemNotifications } from './system/system-notifications';
import { AppAttentionController } from './system/app-attention';
import { AppNotifications } from './system/app-notifications';
import { WorkbenchNotifications } from './system/workbench-notifications';
import { SeedUpdater } from './app/updater';
import { CloudDiagnosticUploader, createCloudDiagnosticArchive } from './cloud/cloud-diagnostic-uploader';
import { CreditBillingClient } from './cloud/credit-billing';
import { invokeLocalCreditRelay } from './cloud/local-credit-relay';
import { ObservationStore, errorDetails } from './observation-store';
import { validateLocalClientCapabilityApproval } from './system/local-client-capability-approval';
import { SidecarProcessService } from './system/sidecar-process-service';
import { discoverDistribution } from './cloud/distribution-discovery';
import { SeedDistributionEvents } from './cloud/distribution-events';
import { ObsidianPluginInstaller } from './system/obsidian-plugin-installer';
import { registeredObsidianVaultPaths } from './system/obsidian-desktop';
import { AnnouncementInbox } from './cloud/announcements';
import { ChangelogInbox, validateChangelogExternalUrl } from './cloud/changelog';
import { FeatureFlagsFeed } from './cloud/feature-flags';
import { ClientErrorTelemetry } from './cloud/error-telemetry';
import { defaultFeatureFlags, type FeatureFlagKey } from '../shared/feature-flags';
import { authorizationEndpointPermission, PluginBrowserAuthorization } from './plugins/plugin-browser-authorization';
import { entitlementRefreshChangesRuntime, managedConfigSignature, pluginInstallNeedsReload } from './plugins/entitlement-refresh';
import { selectDevelopmentOverrides } from './plugins/plugin-source-selection';
import { DevelopmentPluginSource } from './plugins/development-plugin-source';
import { PluginDevelopmentStatusWriter } from './plugins/plugin-development-status';
import type { AudioStreamDelivery, PluginDevelopmentStatus } from '@motus-ai/seed-sdk';
import { PluginDataCleaner } from './plugins/plugin-data-cleaner';
import { pluginErrorBilling, pluginErrorParams } from '../shared/plugin-error';
import { hostAudioOperation, quietSuccessHostServices, type DiagnosticTraceContext } from '../shared/diagnostic-trace';
import {
  HOSTED_TRANSCRIPTION_PLUGIN_ID,
  WORKBENCH_VOICE_OWNER_ID,
  transcribeWorkbenchVoiceStream,
} from './workbench/workbench-voice';
import { BrowserWorkspaceManager } from './browser/browser-workspace-manager';

const entitlementManagedValueSchema = z.union([z.string(), z.number().finite(), z.boolean()]);

const BUILTIN_RUNTIME_AGENT_TOOL_DISPLAY_NAMES: Record<string, SeedLocalizedText> = {
  browser_task: { en_US: 'Operate Browser Task', zh_Hans: '执行网页任务' },
  codemode: { en_US: 'Batch Browser Script', zh_Hans: '批量执行网页步骤' },
  ask_user: { en_US: 'Ask User', zh_Hans: '向用户提问' },
  update_goal_progress: { en_US: 'Update Goal Progress', zh_Hans: '更新目标进度' },
  request_work_mode: { en_US: 'Request Work Mode', zh_Hans: '申请工作模式' },
  get_current_time: { en_US: 'Read Current Time', zh_Hans: '获取当前时间' },
  get_current_location: { en_US: 'Read Current Location', zh_Hans: '获取当前位置' },
  attachment_read: { en_US: 'Read Temporary Attachment', zh_Hans: '读取临时附件' },
  read_skill_resource: { en_US: 'Read Skill Resource', zh_Hans: '读取 Skill 资源' },
  skills_list: { en_US: 'List Skills', zh_Hans: '列出 Skills' },
  skills_install: { en_US: 'Install Skill', zh_Hans: '安装 Skill' },
  skills_remove: { en_US: 'Remove Skill', zh_Hans: '卸载 Skill' },
  search_memories: { en_US: 'Search Global Memories', zh_Hans: '查找全局记忆' },
  save_memory: { en_US: 'Save Global Memory', zh_Hans: '保存全局记忆' },
  delete_memory: { en_US: 'Delete Global Memory', zh_Hans: '删除全局记忆' },
  tool_search: { en_US: 'Search Plugin Tools', zh_Hans: '检索插件工具' },
  load_plugin_tools: { en_US: 'Load Plugin Tools', zh_Hans: '加载插件工具' },
  start_new_conversation: { en_US: 'Start New Conversation', zh_Hans: '开启新对话' },
};

const BUILTIN_RUNTIME_AGENT_TOOL_ICONS: Record<string, string> = {
  get_current_time: 'compass',
  get_current_location: 'compass',
  attachment_read: 'file-text',
  read_skill_resource: 'book-open',
  skills_list: 'book-open',
  skills_install: 'book-open',
  skills_remove: 'book-open',
  search_memories: 'search',
  save_memory: 'book-open',
  delete_memory: 'book-open',
  tool_search: 'search',
  load_plugin_tools: 'layers',
};

const entitlementBrandingSchema = z.object({
  display_name: z.string().optional(),
  description: z.string().optional(),
  icon_url: z.string().optional(),
  icon_dark_url: z.string().optional(),
});

const entitlementManagedConfigSchema = z.object({
  organization_id: z.string(),
  organization_name: z.string(),
  revision: z.string(),
  values: z.record(z.string(), entitlementManagedValueSchema),
});

const entitlementOrganizationGrantSchema = z.object({
  organization: z.object({ id: z.string(), name: z.string() }),
  branding: entitlementBrandingSchema.optional(),
  managed_config: entitlementManagedConfigSchema,
});

const entitlementResponseSchema = z
  .object({
    items: z.array(
      z.object({
        plugin_id: z.string(),
        visibility: z.enum(['public', 'organization']),
        authorized: z.boolean(),
        organization: z.object({ id: z.string(), name: z.string() }).optional(),
        branding: entitlementBrandingSchema.optional(),
        managed_config: entitlementManagedConfigSchema.optional(),
        organization_grants: z.array(entitlementOrganizationGrantSchema).optional(),
      }),
    ),
  })
  .strict();

type CachedManagedEntitlement = {
  organizationId: string;
  organizationName: string;
  revision: string;
  signature: string;
  values: Record<string, string | number | boolean>;
  displayName?: string;
  description?: string;
  iconUrl?: string;
  iconDarkUrl?: string;
  iconDataUrl?: string;
  iconDarkDataUrl?: string;
};

const officialWebsiteUrl = 'https://motusseed.com';

function isAbortError(error: unknown) {
  return error instanceof DOMException && error.name === 'AbortError';
}

export function shouldBlockSystemSleep(
  enabled: boolean,
  activeTasksCount: number,
  audioState: import('./audio/audio-service').AudioState,
  activeAgentRunsCount: number,
): boolean {
  if (!enabled) return false;
  if (activeTasksCount > 0 || activeAgentRunsCount > 0) return true;
  return audioState === 'starting' || audioState === 'recording' || audioState === 'stopping';
}

export class SeedRuntime {
  private resettingPluginData = false;
  private readonly pluginUninstallOperations = new Set<string>();
  private readonly pluginConfigurationWrites = new Map<string, Promise<unknown>>();
  readonly store: SeedStore;
  readonly connector: ConnectorManager;
  readonly agentRuntime: AgentRuntimeManager;
  readonly locationService = new SystemLocationService();
  private readonly obsidianBridge: ObsidianAgentBridge;
  private readonly seedCloudUrl = serverUrlSchema.parse(buildConfig.seedCloudUrl);
  private readonly obsidianPlugin = new ObsidianPluginInstaller(
    this.seedCloudUrl, (url, options) => net.fetch(url, options), registeredObsidianVaultPaths,
  );
  private distribution: SeedDistribution | undefined;
  private user: TerminalUserProfile | undefined;
  private startupStatus: SeedSnapshot['startup']['status'] = 'initializing';
  private authStatus: SeedSnapshot['auth'] = { status: 'signed_out' };
  private pendingRevokedReason: 'account_disabled' | null = null;
  private pendingCloudAuthorization: {
    state: string;
    verifier: string;
    resolve: (code: string) => void;
    reject: (error: Error) => void;
    timeout: ReturnType<typeof setTimeout>;
  } | null = null;
  private readonly activeTasks = new Set<string>();
  private readonly activeTaskIds = new Map<string, string>();
  private readonly activeAgentRuns = new Set<string>();
  private powerSaveBlockerId: number | null = null;
  private remotePluginCatalog: SeedCatalogPlugin[] = [];
  private debugCatalogOrganizations: SeedDebugCatalogOrganization[] = [];
  private debugCatalogOrganizationsLoaded = false;
  private activeOrganizationId: string | null = null;
  private userOwnOrganizationId: string | null = null;
  private userOwnOrganizationProbedForUserId: string | null = null;
  private pluginCatalogStatus: SeedSnapshot['pluginCatalogStatus'] = 'loading';
  private pluginCatalogError: string | undefined;
  private installedPluginsStatus: SeedSnapshot['installedPluginsStatus'] = 'loading';
  private remotePluginCatalogNextCursor: string | null = null;
  private readonly verifiedCatalogPlugins = new Map<string, SeedCatalogPlugin>();
  private readonly retiredPluginPublishedVersions = new Map<string, string>();
  private remotePluginCatalogRevision = '';
  private pluginCatalogRefreshQueue = Promise.resolve();
  private cloudSessionGeneration = 0;
  private catalogRefreshSequence = 0;
  private activeCatalogRefreshPromise: Promise<SeedCatalogPlugin[]> | null = null;
  private entitlementsRefreshSequence = 0;
  private entitlementsLoadedScopeKey: string | null = null;
  private startupCloudStateInFlight: Promise<void> | null = null;
  private externalWorkbenchSyncInFlight: Promise<void> | null = null;
  private legacyOrgMigrationsInFlight = new Map<string, Promise<{ migrated: boolean }>>();
  private legacyWorkbenchMigrationInFlight: Promise<{ migrated: boolean }> | null = null;
  private installedPlugins: SeedInstalledPlugin[] = [];
  private runtimePlugins: SeedPluginRuntimeDefinition[] = [];
  private readonly pluginCapabilityCatalog = new PluginCapabilityCatalog();
  private readonly pluginEvents = new PluginEventBroker(
    () => (this.stopping ? [] : this.runtimePlugins.filter((plugin) => this.pluginIsAuthorized(plugin.package_id))),
    this.pluginCapabilityCatalog,
  );
  private readonly cloudResources = new PluginCloudResourceBroker({
    plugin: (id) => this.stopping || !this.pluginIsAuthorized(id) ? undefined : this.runtimePlugins.find(plugin => plugin.package_id === id),
    session: async (rejectedToken) => {
      await this.currentDistribution();
      const token = await this.cloudAccessToken(rejectedToken);
      if (!this.user) throw new Error('Cloud sign-in is required.');
      return { userId: this.user.id, baseUrl: this.seedCloudUrl, token };
    },
  });
  private readonly authorizedInstalledPluginIds = new Set<string>();
  private readonly pluginManagedEntitlements = new Map<string, CachedManagedEntitlement>();
  private readonly appliedManagedSignatures = new Map<string, string>();
  private entitlementsConfirmed = false;
  private cloudRefreshPromise: Promise<string> | null = null;
  private localClients: LocalClientAuthorization[] = [];
  private navigationRequest: SeedSnapshot['navigationRequest'];
  private readonly consumedLocalClientApprovalIds = new Map<string, number>();
  private readonly workbenchApprovalAuthId = `workbench-host:${randomUUID()}`;
  private readonly pluginInstaller: SeedPluginInstaller;
  private readonly pluginUpdates: PluginUpdates;
  private readonly systemNotifications: SystemNotifications;
  private readonly appAttention: AppAttentionController;
  private readonly appNotifications: AppNotifications;
  private readonly workbenchNotifications: WorkbenchNotifications;
  private workmateRefreshInFlight = false;
  private workmateRefreshQueued = false;
  private readonly workbenchAppNames = new Map<string, string>();
  private workbenchTrayApps: Array<{
    id: string;
    name: string;
    pinned: boolean;
    order: number;
    updatedAt: string;
  }> = [];
  private workbenchTrayFingerprint = '';
  private readonly fileBroker: FileBroker;
  private readonly builtinCapabilities: BuiltinCapabilityRegistry;
  private readonly screenCaptureService = new ScreenCaptureService();
  private readonly audioService: AudioService;
  private readonly sidecarProcessService: SidecarProcessService;
  private readonly sandboxHost: SeedPluginSandboxSupervisor;
  private readonly workbenchRuntime: WorkbenchRuntimeManager;
  private readonly workbenchLocalFiles = new WorkbenchLocalFileReader();
  private readonly workbenchExporter = new WorkbenchExportRunner();
  private readonly meetingManager: MeetingManager;
  private readonly meetingCloudService: MeetingCloudService;
  private readonly workmateManager: WorkmateManager;
  private readonly browserWorkspace: BrowserWorkspaceManager;
  private activeBrowserWorkRunId: string | null = null;
  private readonly personalScheduler: PersonalScheduler;
  private readonly personalSpeech: PersonalSpeechSynthesizer;
  private workbenchDatasetCatalogCache: {
    expiresAt: number;
    result: import('../shared/contracts').WorkbenchDatasetCatalogResult;
  } | null = null;
  private workbenchMentionSourcesCache: {
    expiresAt: number;
    result: import('../shared/contracts').WorkbenchMentionSourcesCatalogResult;
  } | null = null;
  private readonly pluginSnapshotCache?: PluginRuntimeSnapshotCache;
  private readonly nativeHost: NativePluginManager;
  private readonly pluginViewHosts = new Map<string, SeedPluginViewHost>();
  private themeResourceDisposers?: Map<string, { generation: string; manifestDigest: string; dispose: () => void }>;
  private readonly pluginViewPreparations = new Map<
    BrowserWindow,
    Map<string, { pluginId: string; controller: AbortController }>
  >();
  private readonly pluginViewMounts = new Map<
    BrowserWindow,
    {
      token: string;
      pluginId: string;
      controller: AbortController;
    }
  >();
  private stopping = false;
  private readonly experienceEditContexts = new Map<string, ExperienceTipSource & { userId: string; expiresAt: number }>();
  private readonly experienceTipsRouter = new ExperienceTipsRouter({
    requestCloud: (request) => this.requestExperienceTipFromCloud(request),
    findEdgeProvider: (annotation) => this.findExperienceTipsEdgeProvider(annotation),
    invokeEdgeProvider: (provider, args) =>
      this.connector.invokePluginCapability(
        'builtin.experience-tips',
        {
          provider_plugin_id: provider.provider_plugin_id,
          capability: provider.capability,
          method: provider.method,
          arguments: args,
          request_id: randomUUID(),
        },
        ['builtin.experience-tips'],
      ),
  });
  private readonly workbenchTemplatesCoordinator = new WorkbenchTemplatesCoordinator({
    getWorkbenchRootDir: () => this.workbenchRuntime.rootDir(),
    getActiveScopeKey: () => this.activeWorkbenchScopeId(),
    isCloudSignedIn: () => Boolean(this.user),
    canPublishOfficialTemplates: () =>
      this.user?.role === 'admin' || this.user?.role === 'developer',
    getOfficialCloudDeps: () => {
      const accountId = this.user?.id ?? '';
      return {
        cloudUrl: this.seedCloudUrl,
        getAccessToken: (rejectedToken) => this.cloudAccessToken(rejectedToken),
        accountIsCurrent: () => Boolean(accountId && this.user?.id === accountId),
      };
    },
    workbenchCall: (operation) => this.workbenchCall(operation),
    hasEdgeTemplateProvider: () => {
      const plugin = this.findEnterpriseConnectorPlugin('workbench_cloud');
      if (!plugin) return false;
      const cap = this.pluginCapabilityCatalog
        .capabilities(plugin)
        .find((item) => item.id === 'workbench_cloud');
      return Boolean(cap?.methods.some((method) => method.name === 'list_workbench_templates'));
    },
    invokeEdgeTemplateMethod: async <T = unknown>(
      method: string,
      args: Record<string, unknown>,
      providerPluginId?: string,
    ): Promise<T> => {
      const plugin = this.findEnterpriseConnectorPlugin('workbench_cloud', undefined, {
        ...(providerPluginId ? { providerPluginId } : {}),
      });
      if (!plugin || !this.connector) {
        throw new Error('当前未启用支持模板的企业连接器插件。');
      }
      return (await this.connector.invokePluginCapability(
        'builtin.workbench',
        {
          provider_plugin_id: plugin.package_id,
          capability: 'workbench_cloud',
          method,
          arguments: args,
          request_id: randomUUID(),
        },
        ['builtin.workbench'],
      )) as T;
    },
    listDatasets: () => this.workbenchListDatasets({ refresh: false }),
    listInstalledPlugins: () => this.snapshot().plugins,
    captureVisualScreenshot: async (appId: string) => {
      const inspected = await this.runWorkbenchPageInspect({ appId, includeVisual: true });
      return 'screenshot' in inspected ? (inspected.screenshot ?? null) : null;
    },
  });
  private pluginReloadWork: Promise<void> = Promise.resolve();
  private pluginServicesReady: Promise<void> = Promise.resolve();
  private startupPluginsReady: Promise<void> = Promise.resolve();
  private developmentPlugins?: DevelopmentPluginSource;
  private developmentStatus?: PluginDevelopmentStatusWriter;
  private readonly developmentPluginStates: PluginDevelopmentStatus['plugins'] = {};
  private pluginDevelopmentWork: Promise<unknown> = Promise.resolve();
  private readonly systemAppearanceChanged = () => this.updatePluginViewAppearance();
  private readonly updater: SeedUpdater;
  private readonly distributionEvents: SeedDistributionEvents;
  private readonly announcements: AnnouncementInbox;
  private readonly changelog: ChangelogInbox;
  private readonly featureFlags: FeatureFlagsFeed;
  private readonly errorTelemetry: ClientErrorTelemetry;
  private readonly unsubscribeErrorTelemetry: () => void;
  private readonly logUploader = new CloudDiagnosticUploader();
  private readonly creditBilling = new CreditBillingClient(this.seedCloudUrl, (rejectedToken) =>
    this.cloudAccessToken(rejectedToken),
  );
  private readonly billedRelayStreams = new Map<string, string>();
  private readonly edgeModelProviders = new Map<string, string>();
  private modelCatalogCoordinator?: ModelCatalogCoordinator;
  private readonly edgeRelayStreams = new Map<string, string>();
  private readonly workbenchBadgesByProvider = new Map<
    string,
    Map<string, import('../shared/contracts').WorkbenchCloudBadgeItem>
  >();
  private readonly workbenchSidebarBadgesByAppId = new Map<
    string,
    {
      count: number;
      dot: boolean;
      tone: 'danger' | 'warning' | 'info' | 'neutral';
      updated_at: string;
    }
  >();
  private lastWorkbenchBadgeSyncAt = 0;
  private readonly enterpriseRelayStatusCache = new Map<
    string,
    { available: boolean; reason?: string; message?: string; checkedAt: number }
  >();
  private readonly pluginRuntimeConnections = new Map<
    string,
    import('@motus-ai/seed-sdk').SeedConnectionSnapshot[]
  >();
  private cachedLaunchAtLogin: { value: boolean; checkedAt: number } | null = null;
  private activeWorkbenchConsults = 0;
  private readonly workbenchConsultWaiters: Array<() => void> = [];
  private enterpriseBranding: SeedEnterpriseClientBranding | null = null;
  private enterpriseBrandingFetchedAt = 0;
  private enterpriseBrandingInFlight: Promise<void> | null = null;
  private enterpriseBrandingSeq = 0;
  private readonly capabilityCalls = new Map<string, AbortController>();
  private readonly sandboxCalls = new Map<string, AbortController>();
  private activeWorkbenchVoice: {
    sessionId: string;
    controller: AbortController;
    transcription: Promise<string>;
  } | null = null;
  private readonly workbenchCopilotState = new Map<
    string,
    {
      actions: Array<{ name: string; description: string; parameters?: Record<string, unknown> }>;
      context: Record<string, unknown>;
      copilot: WorkbenchCopilotConfig | null;
      updatedAt: string;
    }
  >();
  private readonly pendingCopilotActions = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >();
  private readonly pendingPageInspections = new Map<
    string,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >();
  private cachedWorkbenchSandboxBaseCss: string | null = null;
  private readonly sandboxTasks = new Map<string, { requestId: string; taskId: string; operation: string }>();
  private readonly pluginBrowserAuthorization = new PluginBrowserAuthorization(buildConfig.appId, async (url) => {
    await shell.openExternal(url);
  });
  private logUploadAbortController: AbortController | null = null;
  private logUploadPhase: TerminalLogUploadProgress['phase'] | null = null;
  private readonly behaviorObserver = new BehaviorObserver(
    join(app.getPath('userData'), 'home-behavior-events.json'),
  );
  private lastAutoConsolidateAt = 0;
  private autoConsolidateTimer: ReturnType<typeof setTimeout> | null = null;
  private cloudRelayReadinessTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly hydratedMemoryAttachmentIds = new Set<string>();
  private readonly pendingPersonalEpisodes = new Map<
    string,
    {
      sessionId: string;
      organizationId: string | null;
      prompt: string;
      toolNames: Set<string>;
      reply: string;
      attachments?: BuiltinAgentMemoryAttachment[];
    }
  >();
  private readonly pluginInstallOperations = new Map<
    string,
    {
      operationId: string;
      controller: AbortController;
      cancelable: boolean;
    }
  >();
  private readonly hostServices: Map<string, (argumentsValue: Record<string, unknown>) => Promise<unknown>> = new Map([
    [
      'seed.billing.prepare',
      async (argumentsValue) => {
        const input = z
          .object({
            invocation_id: z.string().uuid(),
            plugin_id: z.string().min(1),
            plugin_version: z.string().min(1),
            capability_id: z.string().min(1),
            method: z.string().min(1),
            model_id: z.string().min(1).max(200).optional(),
            arguments_sha256: z.string().regex(/^[0-9a-f]{64}$/),
            source_plugin_ids: z.array(z.string().min(1)).max(16).optional(),
          })
          .parse(argumentsValue);
        if (
          !this.runtimePlugins.some(
            (plugin) => plugin.package_id === input.plugin_id && plugin.version === input.plugin_version,
          )
        ) {
          throw new Error('计费请求的插件未在当前客户端运行。');
        }
        if (input.source_plugin_ids?.some((id) => !this.runtimePlugins.some((plugin) => plugin.package_id === id))) {
          throw new Error('计费请求的调用来源插件未在当前客户端运行。');
        }
        if (this.isEnterpriseCloudMode()) {
          throw Object.assign(
            new Error('当前处于企业 Edge 模式，不使用云端个人积分；如需使用请切换至个人账号。'),
            { code: 'enterprise_cloud_credits_disabled' },
          );
        }
        return this.creditBilling.prepare(input);
      },
    ],
    [
      'seed.billing.status',
      async (argumentsValue) => {
        const callId = z.string().uuid().parse(argumentsValue.call_id);
        return this.creditBilling.status(callId);
      },
    ],
    [
      'seed.billing.cancel',
      async (argumentsValue) => {
        const callId = z.string().uuid().parse(argumentsValue.call_id);
        return this.creditBilling.cancel(callId);
      },
    ],
    [
      'seed.cloud.relay',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.cloud.relay', argumentsValue),
    ],
    [
      'seed.cloud.control',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.cloud.control', argumentsValue),
    ],
    ...(
      ['seed.cloud.relay.stream.start', 'seed.cloud.relay.stream.next', 'seed.cloud.relay.stream.close'] as const
    ).map(
      (service) =>
        [
          service,
          async (argumentsValue: Record<string, unknown>) =>
            await this.invokePluginBroker(String(argumentsValue.package_id || ''), service, argumentsValue),
        ] as const,
    ),
    [
      'seed.cloud.models',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.cloud.models', argumentsValue),
    ],
    [
      'seed.cloud.status',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.cloud.status', argumentsValue),
    ],
    ['seed.cloud.resources', async (argumentsValue) =>
      this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.cloud.resources', argumentsValue)],
    ...(['seed.local.relay.prepare', 'seed.local.relay'] as const).map(
      (service) =>
        [
          service,
          async (argumentsValue: Record<string, unknown>) =>
            this.invokePluginBroker(String(argumentsValue.package_id || ''), service, argumentsValue),
        ] as const,
    ),
    [
      'seed.plugin.diagnostic',
      async (argumentsValue) => {
        const packageId = String(argumentsValue.package_id || '');
        const pluginVersion = String(argumentsValue.plugin_version || '');
        if (
          !this.runtimePlugins.some(
            (candidate) => candidate.package_id === packageId && candidate.version === pluginVersion,
          )
        ) {
          throw new Error('插件诊断事件来源无效。');
        }
        const entry =
          argumentsValue.entry && typeof argumentsValue.entry === 'object'
            ? (argumentsValue.entry as Record<string, unknown>)
            : {};
        const level = String(entry.level || '');
        if (!['debug', 'info', 'warn', 'error', 'fatal'].includes(level)) throw new Error('插件诊断等级无效。');
        const event = String(entry.event || '');
        if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(event)) throw new Error('插件诊断事件名无效。');
        const details =
          entry.details && typeof entry.details === 'object' && !Array.isArray(entry.details)
            ? Object.fromEntries(
                Object.entries(entry.details)
                  .filter(
                    ([key, value]) =>
                      key.length <= 128 && (value === null || ['string', 'number', 'boolean'].includes(typeof value)),
                  )
                  .slice(0, 32),
              )
            : undefined;
        this.diagnostics.record({
          level: level as import('./observation-store').DiagnosticLevel,
          source: 'plugin-host',
          event,
          evidence_origin: 'plugin',
          message: String(entry.message || ''),
          plugin_id: packageId,
          plugin_version: pluginVersion,
          ...(argumentsValue.trace && typeof argumentsValue.trace === 'object'
            ? {
                trace_id: String((argumentsValue.trace as Record<string, unknown>).trace_id || ''),
                parent_span_id: String((argumentsValue.trace as Record<string, unknown>).span_id || ''),
              }
            : {}),
          ...(typeof entry.error_name === 'string' ? { error_name: entry.error_name } : {}),
          ...(typeof entry.error_stack === 'string' ? { error_stack: entry.error_stack } : {}),
          ...(typeof entry.error_code === 'string' ? { error_code: entry.error_code } : {}),
          ...(typeof entry.request_id === 'string' ? { request_id: entry.request_id } : {}),
          ...(typeof entry.operation === 'string' ? { operation: entry.operation } : {}),
          ...(details ? { details } : {}),
        });
      },
    ],
    [
      'seed.plugin.invoke',
      async (argumentsValue) => {
        const invocation =
          argumentsValue.invocation && typeof argumentsValue.invocation === 'object'
            ? (argumentsValue.invocation as import('@motus-ai/seed-sdk').SeedInvocation)
            : null;
        if (!invocation) throw new Error('插件调用缺少 invocation。');
        const packageId = String(argumentsValue.package_id || '');
        const key = packageId + ':' + invocation.request_id;
        if (this.sandboxCalls.has(key)) throw new Error('Duplicate sandbox invocation.');
        const controller = new AbortController();
        this.sandboxCalls.set(key, controller);
        try {
          return await this.sandboxHost.invoke(
            packageId,
            String(argumentsValue.capability || ''),
            String(argumentsValue.method || ''),
            invocation,
            controller.signal,
          );
        } finally {
          this.sandboxCalls.delete(key);
        }
      },
    ],
    [
      'seed.plugin.cancel',
      async (args) => {
        this.sandboxCalls.get(String(args.package_id) + ':' + String(args.request_id))?.abort();
        return null;
      },
    ],
    [
      'seed.broker.files.invoke',
      async (argumentsValue) =>
        await this.invokePluginBroker(
          String(argumentsValue.package_id || ''),
          'seed.broker.files.invoke',
          argumentsValue,
        ),
    ],
    [
      'seed.shell.open-path',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.shell.open-path', argumentsValue),
    ],
    [
      'seed.shell.open-url',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.shell.open-url', argumentsValue),
    ],
    [
      'seed.audio',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.audio', argumentsValue),
    ],
    [
      'seed.screen',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.screen', argumentsValue),
    ],
    [
      'seed.notifications',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.notifications', argumentsValue),
    ],
    [
      'seed.plugin-settings',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.plugin-settings', argumentsValue),
    ],
    [
      'seed.user-profile',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.user-profile', argumentsValue),
    ],
    [
      'seed.managed-config',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.managed-config', argumentsValue),
    ],
    [
      'seed.agent',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.agent', argumentsValue),
    ],
    [
      'seed.plugin-capabilities',
      async (argumentsValue) =>
        await this.invokePluginBroker(
          String(argumentsValue.package_id || ''),
          'seed.plugin-capabilities',
          argumentsValue,
        ),
    ],
    [
      'seed.experience-tips.request',
      async (args) => {
        const token = z.string().max(128).parse(args.token);
        const authorizationId = await this.store.localClientAuthorizationId(experienceTipsLocalScope, token);
        if (!authorizationId)
          return { ok: false, status: 401, code: 'unauthorized', message: 'A valid Obsidian connection is required.' };
        const request = experienceTipWriteSchema.parse(args.request);
        if (request.kind === 'tags') {
          if (!this.user || this.stopping) {
            return { ok: false, status: 401, code: 'experience_tip_unauthorized', message: 'Sign in to Seed.' };
          }
          const tagsResult = await this.experienceTipsRouter.read({ kind: 'tags' });
          if (!tagsResult.ok) return tagsResult;
          const parsed = experienceTagsResponseSchema.safeParse(tagsResult.value);
          if (!parsed.success) return tagsResult;
          const candidates = [...parsed.data.feature_candidates];
          const existingTargets = new Set(candidates.map((item) => `${item.target.type}:${item.target.id}`));
          const tagByTarget = new Map<string, string>();
          for (const tag of parsed.data.items) {
            if (tag.target) tagByTarget.set(`${tag.target.type}:${tag.target.id}`, tag.id);
          }
          const activeOrgId = this.activeOrganizationId;
          if (activeOrgId) {
            try {
              const snap = (await this.workbenchCall({ type: 'snapshot' })) as {
                manifest?: { apps?: Array<{ id: string; name: string; cloud?: { workbenchId?: string } | null }> };
                apps?: Array<{ id: string; name: string; cloud?: { workbenchId?: string } | null }>;
              };
              const apps = snap.manifest?.apps ?? snap.apps ?? [];
              for (const app of apps) {
                const targetId = app.cloud?.workbenchId ?? app.id;
                const key = `workbench:${targetId}`;
                if (!targetId || !app.name || existingTargets.has(key)) continue;
                existingTargets.add(key);
                candidates.push({
                  scope: 'organization',
                  name: app.name,
                  target: { type: 'workbench', id: targetId },
                  tag_id: tagByTarget.get(key) ?? null,
                });
              }
            } catch {
              // Workbench may not be initialized yet; keep merged tags/candidates usable.
            }
          }
          return {
            ok: true,
            value: {
              items: parsed.data.items,
              feature_candidates: candidates,
            },
          };
        }
        if (request.kind === 'account') {
          if (!this.user || this.stopping) {
            return { ok: false, status: 401, code: 'experience_tip_unauthorized', message: 'Sign in to Seed.' };
          }
          const contextResult = await this.experienceTipsRouter.read({ kind: 'context' });
          const context = contextResult.ok ? experienceTipContextSchema.safeParse(contextResult.value).data : undefined;
          return {
            ok: true,
            value: {
              user_id: this.user.id,
              ...(context ?? {}),
            },
          };
        }
        if (request.kind === 'edit-context') {
          const { ticket, tip_id } = request.body;
          const context = this.experienceEditContexts.get(ticket);
          if (!context || context.tipId !== tip_id || context.userId !== this.user?.id
            || context.expiresAt <= Date.now() || this.stopping) {
            return { ok: false, status: 404, code: 'edit_context_unavailable', message: 'Open the draft again from My submissions.' };
          }
          this.experienceEditContexts.delete(ticket);
          return { ok: true, value: { user_id: context.userId, review_notes: context.reviewNotes } };
        }
        if (!this.user || this.stopping) {
          return {
            ok: false, status: 401, code: 'experience_tip_unauthorized', message: 'Sign in to Seed to use Experience tips.',
          };
        }
        return this.experienceTipsRouter.writeFromBridge(request);
      },
    ],
    [
      'seed.obsidian-bridge.request',
      async (argumentsValue) => {
        return await this.obsidianBridge.handleRequest(argumentsValue as unknown as ObsidianBridgeRequest);
      },
    ],
    [
      'seed.meeting.local-api',
      async (argumentsValue) => {
        return await this.meetingManager.handleGatewayRequest(
          argumentsValue as {
            scope: 'meeting' | 'legacy-recording';
            method: string;
            path: string;
            body?: Record<string, unknown>;
          },
        );
      },
    ],
    [
      'seed.local-client.authorize',
      async (argumentsValue) => {
        const pluginId = String(argumentsValue.package_id || '');
        const clientId = String(argumentsValue.client_id || '');
        const builtInExperienceTips = pluginId === experienceTipsLocalScope;
        if (builtInExperienceTips && clientId !== experienceTipsObsidianClient)
          throw new Error('本地客户端身份无效。');
        const installationId = String(argumentsValue.installation_id || '');
        const displayName = String(argumentsValue.display_name || '').trim();
        const deviceName = typeof argumentsValue.device_name === 'string' ? argumentsValue.device_name.trim() : '';
        const presentedToken = String(argumentsValue.token || '');
        if (
          !pluginId ||
          !/^[a-z0-9][a-z0-9._-]{2,127}$/.test(clientId) ||
          !/^[a-zA-Z0-9][a-zA-Z0-9._-]{7,127}$/.test(installationId) ||
          !displayName ||
          displayName.length > 100 ||
          deviceName.length > 100
        ) {
          throw new Error('本地客户端身份无效。');
        }
        const existing = await this.store.localClientByIdentity(clientId, installationId);
        const tokenMatches = Boolean(
          existing && (await this.store.matchesLocalClientToken(existing.id, presentedToken)),
        );
        if (existing?.pluginIds.includes(pluginId) && tokenMatches) {
          const metadataChanged =
            existing.displayName !== displayName || (Boolean(deviceName) && existing.deviceName !== deviceName);
          if (metadataChanged) {
            await this.store.updateLocalClientMetadata(existing.id, {
              displayName,
              ...(deviceName ? { deviceName } : {}),
            });
            this.localClients = await this.store.localClients();
            await this.publishSnapshot();
          }
          return { id: existing.id, token: presentedToken };
        }
        const token = tokenMatches ? presentedToken : randomBytes(32).toString('base64url');
        const authorizationBeforeSave = await this.store.localClientByIdentity(clientId, installationId);
        const id = await this.store.authorizeLocalClient({
          pluginId,
          clientId,
          installationId,
          displayName,
          ...(deviceName ? { deviceName } : {}),
          token,
        });
        this.localClients = await this.store.localClients();
        const authorized = this.localClients.find((client) => client.id === id);
        if (authorized)
          this.connector.send({
            type: 'local-gateway.event',
            event: {
              type: 'client.authorization.changed',
              client_id: authorized.clientId,
              installation_id: authorized.installationId,
              plugin_ids: authorized.pluginIds,
              state: 'authorized',
            },
          });
        const authorizedPlugin = this.installedPlugins.find((candidate) => candidate.id === pluginId);
        const targetLabel = builtInExperienceTips
          ? '使用技巧'
          : pluginId === LEGACY_AGENT_HARNESS_PLUGIN_ID || pluginId === BUILTIN_AGENT_STORAGE_ID
            ? '内置智能体'
            : authorizedPlugin?.name.zh_Hans || '插件';
        await this.store.auditSystem(
          authorizationBeforeSave ? 'local_client.scope.grant' : 'local_client.authorize',
          'allowed',
          `已允许 ${displayName} 连接 ${targetLabel}。`,
          'control',
          {
            client_name: displayName,
            plugin_id: pluginId,
            ...(authorizedPlugin
              ? { plugin_name_en_us: authorizedPlugin.name.en_US, plugin_name_zh_hans: authorizedPlugin.name.zh_Hans }
              : {}),
          },
        );
        await this.publishSnapshot();
        return { id, token };
      },
    ],
    [
      'seed.local-client.verify',
      async (argumentsValue) => {
        const packageId = String(argumentsValue.package_id || '');
        const token = String(argumentsValue.token || '');
        const authorizationId =
          packageId === '*'
            ? await this.store.localClientAuthorizationIdForAnyScope(token)
            : (await this.store.localClientAuthorizationId(packageId, token)) ||
              (packageId === LEGACY_AGENT_HARNESS_PLUGIN_ID
                ? await this.store.localClientAuthorizationId(BUILTIN_AGENT_STORAGE_ID, token)
                : null);
        return {
          authorized: Boolean(authorizationId),
          ...(authorizationId ? { auth_id: authorizationId } : {}),
        };
      },
    ],
    [
      'seed.local-client.current-user',
      async () => {
        const ctx = await this.resolveCurrentUserContext();
        return {
          authenticated: Boolean(ctx.seedUser || ctx.edgeUser),
          user: ctx.seedUser
            ? {
                id: ctx.seedUser.id ?? null,
                display_name: ctx.seedUser.display_name,
                username: ctx.seedUser.username ?? null,
                avatar_url: ctx.seedUser.avatar_url,
              }
            : null,
          organization: ctx.organization,
          enterprise_cloud_active: ctx.enterpriseCloudActive,
          edge_user: ctx.edgeUser
            ? {
                id: ctx.edgeUser.id,
                username: ctx.edgeUser.username,
                display_name: ctx.edgeUser.display_name,
                role: ctx.edgeUser.role,
                department: ctx.edgeUser.department,
              }
            : null,
        };
      },
    ],
    [
      'seed.plugin.audit',
      async (argumentsValue) => {
        const packageId = String(argumentsValue.package_id || '');
        const pluginVersion = String(argumentsValue.plugin_version || '');
        const isBuiltinHostConsumer =
          packageId === BUILTIN_AGENT_STORAGE_ID ||
          packageId === 'builtin.workbench' ||
          packageId === 'builtin.experience-tips' ||
          packageId === 'builtin.meeting' ||
          packageId.startsWith('workbench:');
        const plugin = this.runtimePlugins.find(
          (candidate) => candidate.package_id === packageId && candidate.version === pluginVersion,
        );
        if (!plugin && !isBuiltinHostConsumer) throw new Error('插件审计事件来源无效。');
        const entry = pluginAuditRecordSchema.parse(argumentsValue.entry);
        const locale = resolveSeedLocale(this.store.languagePreference());
        const trace =
          argumentsValue.trace && typeof argumentsValue.trace === 'object'
            ? (argumentsValue.trace as Record<string, unknown>)
            : null;
        const visibility = entry.visibility ?? (entry.operation.startsWith('capability.') ? 'technical' : 'activity');
        const hasParentSpan = Boolean(typeof trace?.trace_id === 'string' && typeof trace.span_id === 'string');
        await this.store.addAudit({
          source: 'plugin',
          operation: `plugin.${packageId}.${entry.operation}`,
          capability: packageId,
          method: entry.operation,
          outcome: entry.outcome,
          risk: entry.risk ?? 'read',
          summary: resolveSeedLocalizedText(entry.summary, locale, `${packageId}: ${entry.operation}`),
          ...(entry.run_id ? { runId: entry.run_id } : {}),
          ...(entry.request_id ? { requestId: entry.request_id } : {}),
          ...(entry.error_code ? { errorCode: entry.error_code } : {}),
          visibility,
          ...(hasParentSpan
            ? ({ traceId: trace!.trace_id as string, parentSpanId: trace!.span_id as string, recordKind: 'event' } as const)
            : {}),
          metadata: { plugin_version: pluginVersion, ...entry.metadata },
        });
        if (visibility !== 'technical' && !hasParentSpan) {
          await this.publishSnapshot();
        }
        return { recorded: true };
      },
    ],
    [
      'seed.plugin-secret',
      async (argumentsValue) => {
        const packageId = String(argumentsValue.package_id || '');
        const key = String(argumentsValue.key || '');
        const operation = String(argumentsValue.operation || '');
        if (
          !this.runtimePlugins.some((plugin) => plugin.package_id === packageId) ||
          !/^[a-z][a-z0-9_.-]{0,127}$/.test(key)
        )
          throw new Error('插件私密凭据请求无效。');
        if (operation === 'get') return { value: this.store.pluginSecret(packageId, key) };
        if (operation === 'set') {
          const value = typeof argumentsValue.value === 'string' ? argumentsValue.value : '';
          if (!value || Buffer.byteLength(value, 'utf8') > 64 * 1024)
            throw new Error('插件私密凭据为空或超过 64 KiB。');
          await this.store.setPluginSecret(packageId, key, value);
          return { stored: true };
        }
        if (operation === 'delete') {
          await this.store.removePluginSecret(packageId, key);
          return { deleted: true };
        }
        throw new Error('插件私密凭据操作无效。');
      },
    ],
    [
      'seed.plugin-authorization',
      async (argumentsValue) => {
        const packageId = String(argumentsValue.package_id || '');
        const plugin = this.runtimePlugins.find((candidate) => candidate.package_id === packageId);
        const installedPlugin = this.installedPlugins.find((candidate) => candidate.id === packageId);
        const pluginName = installedPlugin?.name.zh_Hans || '插件';
        const auditMetadata = installedPlugin
          ? {
              plugin_id: packageId,
              plugin_name_en_us: installedPlugin.name.en_US,
              plugin_name_zh_hans: installedPlugin.name.zh_Hans,
            }
          : { plugin_id: packageId };
        const requestId = String(argumentsValue.request_id || '');
        if (argumentsValue.operation === 'cancel') {
          if (!plugin) throw Object.assign(new Error('插件授权来源无效。'), { code: 'broker_permission_denied' });
          this.pluginBrowserAuthorization.cancel(packageId, requestId);
          return { cancelled: true };
        }
        if (argumentsValue.operation !== 'start') throw new Error('插件授权操作无效。');
        const request = argumentsValue.request as import('@motus-ai/seed-sdk').SeedBrowserAuthorizationRequest;
        if (!request || typeof request !== 'object') throw new Error('插件授权请求无效。');
        const standardPermission =
          request.standard === 'oauth2.authorization_code.pkce'
            ? 'authorization.oauth2.pkce'
            : request.standard === 'openid_connect.authorization_code.pkce'
              ? 'authorization.oidc.pkce'
              : '';
        if (!standardPermission || !plugin?.permissions.includes(standardPermission)) {
          await this.store
            .auditSystem(
              'plugin.authorization',
              'denied',
              `${pluginName} 未获浏览器授权权限。`,
              'control',
              auditMetadata,
            )
            .catch(() => undefined);
          throw Object.assign(new Error('插件未声明对应标准的浏览器授权权限。'), { code: 'broker_permission_denied' });
        }
        const permission = authorizationEndpointPermission(request.authorization_endpoint);
        if (!plugin.permissions.includes(permission)) {
          await this.store
            .auditSystem(
              'plugin.authorization',
              'denied',
              `${pluginName} 未获浏览器授权权限。`,
              'control',
              auditMetadata,
            )
            .catch(() => undefined);
          throw Object.assign(new Error(`插件未声明 ${permission} 权限。`), { code: 'broker_permission_denied' });
        }
        try {
          const result = await this.pluginBrowserAuthorization.start(packageId, requestId, request);
          await this.store
            .auditSystem(
              'plugin.authorization',
              'allowed',
              `${pluginName} 已完成浏览器授权。`,
              'control',
              auditMetadata,
            )
            .catch(() => undefined);
          return result;
        } catch (error) {
          await this.store
            .auditSystem(
              'plugin.authorization',
              'failed',
              `${pluginName} 的浏览器授权未完成。`,
              'control',
              auditMetadata,
            )
            .catch(() => undefined);
          throw error;
        }
      },
    ],
    [
      'seed.plugin-capability.verify-approval',
      async (argumentsValue) => {
        const consumerPluginId = String(argumentsValue.consumer_plugin_id || '');
        const capabilityVersion = Number(argumentsValue.capability_version);
        if (
          !consumerPluginId ||
          !argumentsValue.provider_plugin_id ||
          !argumentsValue.capability ||
          !argumentsValue.method ||
          !Number.isInteger(capabilityVersion) ||
          capabilityVersion <= 0
        ) {
          throw new Error('本地客户端的逐次审批凭据请求无效。');
        }
        const consumer = this.runtimePlugins.find((plugin) => plugin.package_id === consumerPluginId);
        const isBuiltinAgent = consumerPluginId === BUILTIN_AGENT_STORAGE_ID;
        if (!isBuiltinAgent && !consumer?.permissions.includes('local.client-capability-approval')) {
          return { allowed: false };
        }
        return { allowed: await this.verifyLocalClientCapabilityApproval(argumentsValue, consumer) };
      },
    ],
  ]);

  constructor(
    private window: () => BrowserWindow | null,
    private languagePreferenceChanged: (preference: SeedLanguagePreference) => void,
    prepareToInstallUpdate: () => void,
    private readonly trayStateChanged: () => void = () => undefined,
    readonly diagnostics = new ObservationStore(app.getPath('userData'), buildConfig.appName),
  ) {
    this.store = new SeedStore(app.getPath('userData'), buildConfig.appName, diagnostics);
    this.systemNotifications = new SystemNotifications((owner, message) =>
      this.diagnostics.record({
        level: 'warn',
        source: 'main',
        event: 'notification.failed',
        plugin_id: owner,
        message,
      }),
    );
    this.appAttention = new AppAttentionController({
      getWindow: () => this.window(),
      onError: (message) =>
        this.diagnostics.record({
          level: 'warn',
          source: 'main',
          event: 'attention.failed',
          message,
        }),
    });
    const isMainWindowFocused = () => {
      const win = this.window();
      return Boolean(win && !win.isDestroyed() && win.isFocused());
    };
    const activateTargetFromNotification = (target: SeedAppNavigationTarget) => {
      this.activateMainWindow();
      void this.requestNavigation(target).catch((error: unknown) => {
        this.diagnostics.record({
          level: 'warn',
          source: 'main',
          event: 'notification.activation.failed',
          message: error instanceof Error ? error.message : String(error),
        });
      });
    };
    this.appNotifications = new AppNotifications({
      getPreferences: () => this.store.notificationPreferences(),
      getLocale: () => resolveSeedLocale(this.store.languagePreference()),
      isWindowFocused: isMainWindowFocused,
      getCurrentUserName: () => this.user?.displayName || this.user?.username,
      checkRoomMentionsCurrentUser: async (room, sinceSeq) => {
        const currentUserId = this.user?.id;
        const currentUserName = (this.user?.displayName || this.user?.username || '').trim();
        if (!currentUserId && !currentUserName) return false;
        const detail = await this.workmateManager.getRoomDetail(room.id);
        return detail.messages.some(
          (msg) =>
            msg.seq > sinceSeq &&
            msg.sender_id !== currentUserId &&
            (msg.mentions.some((m) => m.kind === 'user' && m.id === currentUserId) ||
              (currentUserName.length > 0 && msg.body.includes(`@${currentUserName}`))),
        );
      },
      activate: activateTargetFromNotification,
      setBadgeCount: (count) => this.appAttention.setBadgeCount(count),
      requestAttention: () => this.appAttention.requestAttention(),
      onError: (message) =>
        this.diagnostics.record({
          level: 'warn',
          source: 'main',
          event: 'notification.failed',
          message,
        }),
    });
    this.workbenchNotifications = new WorkbenchNotifications({
      getPreferences: () => this.store.notificationPreferences(),
      getLocale: () => resolveSeedLocale(this.store.languagePreference()),
      isWindowFocused: isMainWindowFocused,
      resolveAppName: (appId) => this.resolveWorkbenchAppName(appId),
      activate: activateTargetFromNotification,
      reply: async (target, text, sessionId) => {
        if (this.stopping || !target.appId || !target.profile) return;
        const submitted = await this.workbenchBuildSubmit({
          appId: target.appId,
          profile: target.profile,
          sessionId,
          text,
        });
        this.emit({
          type: 'workbench.run_started',
          appId: target.appId,
          profile: target.profile,
          sessionId: submitted.session_id,
          runId: submitted.run_id,
        });
      },
      onError: (message) =>
        this.diagnostics.record({
          level: 'warn',
          source: 'main',
          event: 'notification.failed',
          message,
        }),
      setBadgeCount: (count) => this.appNotifications.setAssistantUnread(count),
      requestAttention: () => this.appAttention.requestAttention(),
    });
    this.pluginInstaller = new SeedPluginInstaller(
      app.getPath('userData'),
      () => this.distribution?.market_url || '',
      {
        read: () => this.store.installedPluginState(),
        write: (state) => this.store.setInstalledPluginState(state),
      },
      app.getVersion(),
      () => this.cloudAccessToken(),
    );
    this.pluginUpdates = new PluginUpdates({
      appVersion: app.getVersion(),
      automaticEnabled: () => this.store.autoUpdatePlugins(),
      account: () => (this.authStatus.status === 'signed_in' && !this.stopping ? this.user?.id : undefined),
      installed: () => filterRetiredCatalogPlugins(this.installedPlugins),
      canUpdate: (plugin) => this.pluginIsAuthorized(plugin.id),
      refreshCatalog: () => this.refreshPluginCatalog(),
      read: (account) => this.store.pluginUpdateCheckpoint(account),
      write: (account, checkpoint) => this.store.setPluginUpdateCheckpoint(account, checkpoint),
      install: (id, version, signal) => this.installPlugin(id, version, signal),
      changed: () => {
        if (!this.stopping) void this.publishSnapshot().catch(() => undefined);
      },
    });
    this.fileBroker = new FileBroker(
      () => ({
        backup_root: join(app.getPath('userData'), 'backups'),
      }),
      (path) => shell.trashItem(path),
    );
    this.builtinCapabilities = new BuiltinCapabilityRegistry({
      fileBroker: this.fileBroker,
      dataRoot: join(app.getPath('userData'), 'builtin-capabilities'),
    });
    this.sidecarProcessService = new SidecarProcessService(
      () => this.runtimePlugins,
      this.fileBroker,
      (packageId, event, message, details) => {
        this.diagnostics.record({
          level: event === 'sidecar.stderr' ? 'warn' : 'error',
          source: 'sidecar',
          event,
          message,
          plugin_id: packageId,
          details,
        });
      },
    );
    this.hostServices.set(
      'seed.process',
      async (argumentsValue) =>
        await this.invokePluginBroker(String(argumentsValue.package_id || ''), 'seed.process', argumentsValue),
    );
    this.audioService = new AudioService(
      () => {
        this.syncPreventSystemSleep();
        this.trayStateChanged();
        void this.publishSnapshot();
      },
      join(app.getPath('userData'), 'plugin-data'),
      undefined,
      join(app.getPath('userData'), 'recordings'),
    );
    this.audioService.setLevelListener(({ sessionId, packageId, level }) => {
      if (packageId === WORKBENCH_VOICE_OWNER_ID) {
        this.emit({ type: 'workbench.voice_level', sessionId, level });
      } else if (packageId === BUILTIN_RECORDING_PLUGIN_ID) {
        this.meetingManager.handleAudioLevel(sessionId, level);
      }
    });
    this.sandboxHost = new SeedPluginSandboxSupervisor(
      (packageId, service, argumentsValue, assertActive) =>
        this.invokePluginBroker(packageId, service, argumentsValue, assertActive),
      (packageId, event, message, details) => {
        const configurationRevision =
          typeof details?.configuration_revision === 'string' ? details.configuration_revision : undefined;
        if (event === 'plugin.configure.ready')
          void this.handleWorkerEvent({ type: 'plugin.runtime.ready', packageId, configurationRevision });
        if (['plugin.process.gone', 'plugin.configure.failed', 'plugin.restart.exhausted'].includes(event))
          void this.handleWorkerEvent({ type: 'plugin.runtime.failed', packageId, configurationRevision, message });
        if (event === 'plugin.process.gone') {
          void this.releasePluginWork(packageId, true).catch(() => undefined);
          this.pluginCapabilityCatalog.remove(packageId);
          this.meetingManager?.notifyExportersChanged();
          this.configureWorker();
        }
        this.diagnostics.record({
          level: event.endsWith('.failed') || event.endsWith('.gone') ? 'error' : 'info',
          source: 'plugin-host',
          event,
          message,
          plugin_id: packageId,
          details,
        });
      },
    );
    this.updater = new SeedUpdater((_state: AppUpdateState) => void this.publishSnapshot(), prepareToInstallUpdate);
    this.distributionEvents = new SeedDistributionEvents(
      (event) => void this.handleDistributionEvent(event).catch(() => undefined),
      () => void this.reconcileDistributionState().catch(() => undefined),
    );
    this.featureFlags = new FeatureFlagsFeed({
      userId: () => this.user?.id,
      accessToken: () => this.cloudAccessToken().catch(() => undefined),
      eventsUrl: async () => (await this.currentDistribution()).events_url,
      readCache: () => this.store.readFeatureFlagsCache(buildConfig.distributionId),
      writeCache: (value) => this.store.writeFeatureFlagsCache(buildConfig.distributionId, value),
      clearCache: () => this.store.clearFeatureFlagsCache(buildConfig.distributionId),
      changed: () => {
        this.errorTelemetry?.addBreadcrumb('flag', 'changed');
        if (this.personalScheduler) {
          this.appNotifications.setHomeUnread(
            this.isFeatureEnabled('xiaohei') ? this.personalScheduler.countActiveBriefingCards() : 0,
          );
        }
        if (this.isFeatureEnabled('workmate')) {
          void this.refreshWorkmateNotifications();
        } else {
          this.appNotifications.resetWorkmateState();
        }
        if (!this.isFeatureEnabled('delegate')) {
          this.browserWorkspace.cancelRecording();
          this.browserWorkspace.dismissPlaybookHealUpdate();
          this.browserWorkspace.closePopover();
          this.browserWorkspace.setHostVisibility(false);
          this.appNotifications.resetBrowserHandoverState();
        }
        this.workbenchMentionSourcesCache = null;
        void this.publishSnapshot();
      },
    });
    this.errorTelemetry = new ClientErrorTelemetry({
      enabled: () => (typeof this.store.telemetryEnabled === 'function' ? this.store.telemetryEnabled() : true),
      userId: () => this.user?.id,
      accessToken: () => this.cloudAccessToken().catch(() => undefined),
      eventsUrl: async () => (await this.currentDistribution()).events_url,
      appVersion: () => app.getVersion(),
      featureFlags: () => (this.user ? this.featureFlags.snapshot() : {}),
      plugins: () =>
        this.installedPlugins
          .filter((plugin) => plugin.enabled)
          .map((plugin) => ({ id: plugin.id, version: plugin.version })),
    });
    this.unsubscribeErrorTelemetry = this.diagnostics.onError((record) => {
      this.errorTelemetry.capture(record);
    });
    this.announcements = new AnnouncementInbox({
      userId: () => this.user?.id,
      eventsUrl: async () => (await this.currentDistribution()).events_url,
      readIds: (userId) => this.store.readAnnouncementIds(userId),
      markRead: (userId, id) => this.store.markAnnouncementRead(userId, id),
      changed: () => {
        void this.publishSnapshot();
      },
    });
    this.changelog = new ChangelogInbox({
      websiteUrl: process.env.MOTUSAI_WEBSITE_URL?.trim() || officialWebsiteUrl,
      lastSeenVersion: () => this.store.lastSeenChangelogVersion(),
      setLastSeenVersion: (version) => this.store.setLastSeenChangelogVersion(version),
      changed: () => {
        void this.publishSnapshot();
      },
    });
    this.connector = new ConnectorManager(
      buildConfig.appName,
      (event) => void this.handleWorkerEvent(event),
      (code) => {
        this.diagnostics.record({
          level: 'fatal',
          source: 'connector',
          event: 'process.gone',
          message: `Connector exited with code ${code}.`,
          details: { exit_code: code },
        });
        this.diagnostics.interruptOpenSpans(undefined, 'connector_process_gone', `Connector exited with code ${code}.`);
        for (const plugin of this.runtimePlugins.filter((entry) => entry.source === 'development'))
          void this.handleWorkerEvent({
            type: 'plugin.runtime.failed',
            packageId: plugin.package_id,
            configurationRevision: plugin.configuration_revision,
            message: 'Seed connector stopped. Waiting for it to restart.',
          });
      },
      (stream, chunk) =>
        this.diagnostics.record({
          level: stream === 'stderr' ? 'warn' : 'info',
          source: 'connector',
          event: `process.${stream}`,
          message: chunk,
        }),
    );
    this.agentRuntime = new AgentRuntimeManager(
      buildConfig.appName,
      (service, args) => this.invokeBuiltinAgentHostService(service, args),
      (ownerId, run) => {
        if (run.status === 'running') this.activeAgentRuns.add(run.run_id);
        else this.activeAgentRuns.delete(run.run_id);
        this.syncPreventSystemSleep();
        if (!this.stopping) {
          void this.workbenchNotifications.handleRunChanged(ownerId, run);
          if (ownerId === 'builtin.personal' && run.status !== 'running') {
            this.handlePersonalRunSettled(run);
          }
          if (ownerId === 'builtin.browser-work' && run.status !== 'running') {
            if (this.activeBrowserWorkRunId === run.run_id) {
              this.activeBrowserWorkRunId = null;
            }
            this.browserWorkspace.setAgentRunState({
              runId: null,
              stepLabel: '',
              stepCount: 0,
              paused: false,
              status: 'idle',
            });
            this.browserWorkspace.setComposerSession(run.session_id, null);
            if (run.status === 'completed' || run.status === 'failed') {
              this.browserWorkspace.setComposerExpanded(true);
            }
          } else if (
            ownerId === 'builtin.browser-work' &&
            run.status === 'running' &&
            (run.pending_capability_approval || run.pending_question)
          ) {
            this.browserWorkspace.setComposerExpanded(true);
          }
        }
      },
      (event, error) => {
        this.diagnostics.record({
          level: 'error',
          source: 'main',
          event,
          ...errorDetails(error),
        });
      },
      (stream, chunk) =>
        this.diagnostics.record({
          level: stream === 'stderr' ? 'warn' : 'info',
          source: 'main',
          event: `agent_runtime.process.${stream}`,
          message: chunk,
        }),
      (ownerId, contextId, sessionId, runId, event) => {
        if (!this.stopping) {
          this.obsidianBridge.handleRunEvent(ownerId, contextId, sessionId, runId, event);
          if (ownerId === 'builtin.personal') {
            this.handlePersonalRunEvent(runId, event);
          } else if (ownerId === 'builtin.browser-work' && event.type === 'browser_subagent.progress') {
            const label = typeof event.payload?.label === 'string' ? event.payload.label.trim() : '';
            const phase = event.payload?.phase;
            if (label && phase !== 'completed' && phase !== 'failed') {
              this.browserWorkspace.setAgentRunState({ stepLabel: label });
            }
          }
        }
      },
      () => {
        if (!this.stopping) {
          this.emit({ type: 'agent.skills.changed' });
        }
      },
    );
    this.obsidianBridge = new ObsidianAgentBridge({
      agentRuntime: this.agentRuntime,
      userDataPath: app.getPath('userData'),
      listToolMeta: () => this.collectObsidianToolMeta(),
      publishEvent: (workspaceId, event, transient) => {
        if (this.stopping) return;
        this.connector.send({
          type: 'obsidian-bridge.event',
          workspace_id: workspaceId,
          event,
          ...(transient ? { transient: true } : {}),
        });
      },
    });
    this.workbenchRuntime = new WorkbenchRuntimeManager(
      app.getPath('userData'),
      () => resolveSeedLocale(this.store.languagePreference()),
      (service, args) => this.invokeWorkbenchHostService(service, args),
      (bundle) => {
        this.emit({
          type: 'workbench.bundle_published',
          bundle: {
            appId: bundle.appId,
            bundleHash: bundle.bundleHash,
            appCss: bundle.appCss,
            updatedAt: bundle.updatedAt,
          },
        });
      },
      this.diagnostics,
      (bundle) => {
        this.emit({
          type: 'workbench.bundle_preview',
          bundle: {
            appId: bundle.appId,
            bundleHash: bundle.bundleHash,
            appCss: bundle.appCss,
            updatedAt: bundle.updatedAt,
          },
        });
      },
      (appId, session) => {
        this.emit({
          type: 'workbench.external_debug_changed',
          appId,
          session,
        });
      },
      (progress) => {
        this.emit({
          type: 'workbench.seedapp_progress',
          progress,
        });
      },
    );
    this.meetingManager = new MeetingManager({
      userDataPath: app.getPath('userData'),
      store: this.store,
      audioService: this.audioService,
      creditBilling: this.createTranscriptionBillingAdapter(),
      seedCloudUrl: this.seedCloudUrl,
      getAccessToken: (rejectedToken) => this.cloudAccessToken(rejectedToken),
      getCurrentUser: () =>
        this.user ? { id: this.user.id, displayName: this.user.displayName || this.user.username || 'User' } : null,
      getLocale: () => resolveSeedLocale(this.store.languagePreference()),
      getTheme: () => this.pluginViewAppearance().theme,
      resolveTranscriptionPluginVersion: () =>
        this.resolveWorkbenchVoicePluginVersion('语音转写服务暂不可用，请检查账号登录或网络连接。'),
      runAI: (input) => this.workbenchRunAI(input),
      emitEvent: (event) => this.emit(event),
      listExporters: () => this.listMeetingExporters(),
      invokeExporter: (target, payload) => this.invokeMeetingExporter(target, payload),
      publishPluginEvent: (eventName, data) => this.publishMeetingPluginEvent(eventName, data),
      onCharge: (pluginId, amount) => {
        this.recordRelayCharge(pluginId, amount);
      },
      onRequestMainWindowFocus: () => {
        this.activateMainWindow();
      },
      onNavigateToMeeting: () => {
        void this.requestNavigation({ destination: 'meeting' });
      },
    });
    this.builtinCapabilities.setRecordingBridge(this.meetingManager);
    this.meetingCloudService = new MeetingCloudService({
      meetingStore: this.meetingManager.meetingStore,
      seedCloudUrl: this.seedCloudUrl,
      getAccessToken: (rejectedToken) => this.cloudAccessToken(rejectedToken),
      getCurrentUser: () =>
        this.user ? { id: this.user.id, displayName: this.user.displayName || this.user.username || 'User' } : null,
      getActiveOrganization: () => {
        const orgId = this.activeWorkbenchScopeId();
        if (!orgId) return null;
        const catalogOrg = this.debugCatalogOrganizations?.find((item) => item.id === orgId);
        if (catalogOrg) return { id: catalogOrg.id, name: catalogOrg.name };
        const installedOrg = this.installedPlugins?.find((item) => item.organization?.id === orgId)?.organization;
        if (installedOrg) return { id: installedOrg.id, name: installedOrg.name };
        return { id: orgId, name: orgId };
      },
      findEdgeMeetingProvider: (preferredPluginId) => this.findMeetingEdgeProvider(preferredPluginId),
      findEdgeDirectoryProvider: (preferredPluginId) => this.findMeetingEdgeDirectoryProvider(preferredPluginId),
      invokeEdgeProvider: (provider, args) =>
        this.connector.invokePluginCapability(
          'builtin.meeting',
          {
            provider_plugin_id: provider.provider_plugin_id,
            capability: provider.capability,
            method: provider.method,
            arguments: args,
            request_id: randomUUID(),
          },
          ['builtin.meeting'],
        ),
      emitEvent: (event) => this.emit(event),
    });
    this.browserWorkspace = new BrowserWorkspaceManager(
      this.window,
      (hashRoute) =>
        process.env.VITE_DEV_SERVER_URL
          ? `${process.env.VITE_DEV_SERVER_URL.replace(/\/$/, '')}/#${hashRoute}`
          : `${pathToFileURL(join(__dirname, '../../renderer/index.html')).toString()}#${hashRoute}`,
      join(__dirname, '../preload/index.js'),
      join(app.getPath('userData'), 'browser-work'),
      (state) => {
        this.emit({ type: 'browser_work.changed', state });
        if (this.isFeatureEnabled('delegate')) {
          this.appNotifications.syncBrowserHandover(state.handover ?? null, {
            isDelegateVisible: this.browserWorkspace.isHostVisible(),
          });
        } else {
          this.appNotifications.resetBrowserHandoverState();
        }
      },
      (tabId, options) => {
        if (!this.isFeatureEnabled('delegate')) return;
        const win = this.window();
        if (options?.focusWindow !== false && win && !win.isDestroyed()) {
          if (win.isMinimized()) win.restore();
          win.show();
          win.focus();
        }
        this.emit({
          type: 'home.navigate',
          target: {
            destination: 'browser-work',
            ...(tabId ? { tabId } : {}),
          },
        });
      },
    );
    this.builtinCapabilities.setBrowserBridge(this.browserWorkspace, () =>
      this.isFeatureEnabled('delegate'),
    );
    this.workmateManager = new WorkmateManager({
      userDataPath: app.getPath('userData'),
      seedCloudUrl: this.seedCloudUrl,
      getAccessToken: (rejectedToken) => this.cloudAccessToken(rejectedToken),
      getActiveOrgId: () => this.activeOrganizationId ?? null,
      emitEvent: (event) => this.emit(event),
      onRoomsUpdated: (rooms) => {
        if (this.isFeatureEnabled('workmate')) {
          void this.appNotifications.syncWorkmateRooms(rooms).catch(() => undefined);
        } else {
          this.appNotifications.resetWorkmateState();
        }
      },
    });
    this.personalScheduler = new PersonalScheduler({
      dbPath: join(app.getPath('userData'), 'home', 'personal-automations.db'),
      executeTask: (task, context) => this.executePersonalScheduledTask(task, context),
      onChanged: () => {
        this.appNotifications.setHomeUnread(
          this.isFeatureEnabled('xiaohei') ? this.personalScheduler.countActiveBriefingCards() : 0,
        );
        this.emit({ type: 'home.changed' });
      },
      onCardSurfaced: (card) => {
        if (this.isFeatureEnabled('xiaohei')) {
          void this.handleSurfacedHomeCard(card);
        }
      },
      onFlushDeferredPushes: () => {
        if (this.isFeatureEnabled('xiaohei')) {
          void this.flushDeferredHomePushes();
        }
      },
    });
    this.personalScheduler.start();
    this.personalSpeech = new PersonalSpeechSynthesizer({
      appVersion: app.getVersion() || '0.3.48',
      billing: this.createSpeechBillingAdapter(),
      canUseCloudCredits: () => Boolean(this.user),
      emit: (event) => {
        this.emit({ type: 'home.speech', event });
      },
    });
    this.appNotifications.setHomeUnread(
      this.isFeatureEnabled('xiaohei') ? this.personalScheduler.countActiveBriefingCards() : 0,
    );
    this.autoConsolidateTimer = setTimeout(() => {
      if (!this.stopping && this.isFeatureEnabled('xiaohei')) {
        void this.maybeAutoConsolidateMemory();
      }
    }, 30_000);
    this.autoConsolidateTimer.unref?.();
    this.pluginSnapshotCache = new PluginRuntimeSnapshotCache(app.getPath('userData'));
    this.nativeHost = new NativePluginManager(
      buildConfig.appName,
      (packageId, service, args, assertActive, trace) =>
        this.invokePluginBroker(packageId, service, args, assertActive, trace),
      (packageId, snapshot) => {
        const previousConnections = this.pluginRuntimeConnections.get(packageId) ?? [];
        const previousRuntime = this.runtimePlugins.find((plugin) => plugin.package_id === packageId);
        const wasEnterpriseProvider =
          Boolean(previousRuntime) &&
          this.pluginCapabilityCatalog
            .capabilities(previousRuntime!)
            .some((cap) => cap.id === 'workbench_cloud');
        const nextConnections = snapshot?.connections ?? [];
        const connectionsChanged =
          this.pluginConnectionSignature(previousConnections) !==
          this.pluginConnectionSignature(nextConnections);
        if (!snapshot) {
          this.pluginRuntimeConnections.delete(packageId);
          void this.releasePluginWork(packageId, true).catch(() => undefined);
          this.pluginCapabilityCatalog.remove(packageId);
          this.meetingManager?.notifyExportersChanged();
          if (wasEnterpriseProvider) {
            this.enterpriseRelayStatusCache.clear();
            this.scheduleCloudRelayPluginReadinessRefresh();
          }
        } else {
          if (nextConnections.length > 0) {
            this.pluginRuntimeConnections.set(packageId, nextConnections);
          } else {
            this.pluginRuntimeConnections.delete(packageId);
          }
          const activePlugin = this.runtimePlugins.find((plugin) => plugin.package_id === packageId);
          if (activePlugin && activePlugin.source !== 'development') {
            this.pluginSnapshotCache?.set(
              packageId,
              nativePluginSnapshotFingerprint(
                activePlugin,
                resolveSeedLocale(this.store?.languagePreference?.() ?? 'system'),
              ),
              snapshot,
            );
          }
        }
        if (connectionsChanged) {
          void this.publishSnapshot();
        }
        this.connector.send({ type: 'native.runtime.updated', packageId, snapshot });
        if (snapshot)
          void this.handleWorkerEvent({
            type: 'plugin.runtime.ready',
            packageId,
            configurationRevision: this.runtimePlugins.find((plugin) => plugin.package_id === packageId)
              ?.configuration_revision,
          });
      },
      (packageId, event, error) => {
        this.diagnostics.record({
          level: 'error',
          source: 'plugin-host',
          event,
          plugin_id: packageId,
          ...errorDetails(error),
        });
        if (event === 'native.process.gone') {
          this.diagnostics.interruptOpenSpans(packageId, 'native_process_gone', error.message);
          void this.handleWorkerEvent({ type: 'plugin.runtime.failed', packageId, message: error.message });
        }
      },
      (event) => void this.handleWorkerEvent(event),
      (packageId, stream, chunk) =>
        this.diagnostics.record({
          level: stream === 'stderr' ? 'warn' : 'info',
          source: 'plugin-host',
          event: `native.process.${stream}`,
          message: chunk,
          plugin_id: packageId,
        }),
      (entry) =>
        this.diagnostics.record({
          ...entry,
          level: entry.phase === 'failed' ? 'error' : 'info',
          source: 'plugin-host',
        }),
    );
    this.hostServices.set('seed.native.start', async (args) => {
      const requested = args.plugin as SeedPluginRuntimeDefinition | undefined;
      const configured = this.runtimePlugins.find((candidate) => candidate.package_id === requested?.package_id);
      const plugin = currentNativePluginRuntimeDefinition(requested, configured);
      if (!plugin) throw new Error('原生插件运行定义无效。');
      const configuration = args.configuration as
        Extract<import('../shared/contracts').WorkerCommand, { type: 'configure' }> | undefined;
      if (!configuration || configuration.pluginDataRoot !== join(app.getPath('userData'), 'plugin-data'))
        throw new Error('原生插件运行配置无效。');
      if (this.builtinCapabilities.isBuiltin(plugin.package_id)) {
        const snapshot = await this.builtinCapabilities.start(plugin.package_id);
        if (configured) {
          this.pluginCapabilityCatalog.publish(configured, snapshot.capabilityDefinitions ?? []);
          this.meetingManager?.notifyExportersChanged();
          void this.publishSnapshot().catch(() => undefined);
        }
        return snapshot;
      }
      const cachedSnapshot =
        plugin.source !== 'development'
          ? (this.pluginSnapshotCache?.get(
              plugin.package_id,
              nativePluginSnapshotFingerprint(plugin, configuration.locale),
            ) ?? null)
          : null;
      const snapshot = await this.nativeHost.start(
        plugin,
        { ...configuration, plugins: this.runtimePlugins },
        cachedSnapshot,
      );
      if (plugin.api_version === 2 && configured) {
        this.pluginCapabilityCatalog.publish(configured, snapshot.capabilityDefinitions ?? []);
        this.meetingManager?.notifyExportersChanged();
        this.notifyDynamicCapabilitiesChangedIfApplicable(configured);
        void this.publishSnapshot().catch(() => undefined);
      }
      return snapshot;
    });
    this.hostServices.set('seed.native.stop', async (args) => {
      const packageId = String(args.package_id || '');
      if (this.builtinCapabilities.isBuiltin(packageId)) {
        this.builtinCapabilities.stop(packageId);
        return null;
      }
      await this.nativeHost.stop(packageId);
      return null;
    });
    this.hostServices.set('seed.native.invoke', (args) => this.invokeNativeHostCapability(args));
    this.hostServices.set('seed.native.cancel', async (args) => {
      const packageId = String(args.package_id || '');
      const requestId = String(args.request_id || '');
      if (this.builtinCapabilities.isBuiltin(packageId)) {
        this.builtinCapabilities.cancel(packageId, requestId);
        return null;
      }
      this.nativeHost.cancel(packageId, requestId);
      return null;
    });
    this.hostServices.set(
      'seed.native.local-api',
      async (args) =>
        await this.nativeHost.call(String(args.package_id || ''), {
          type: 'local-api',
          url: String(args.url || ''),
          method: String(args.method || ''),
          headers: args.headers as Array<[string, string]>,
          body: args.body as Uint8Array | undefined,
          client: args.client as import('@motus-ai/seed-sdk').SeedLocalApiClient | null,
          trace: args.trace as import('../shared/diagnostic-trace').DiagnosticTraceContext | undefined,
        }),
    );
    this.hostServices.set(
      'seed.native.local-api.read',
      async (args) =>
        await this.nativeHost.call(String(args.package_id || ''), {
          type: 'local-api-read',
          stream_id: String(args.stream_id || ''),
        }),
    );
    this.hostServices.set(
      'seed.native.local-api.close',
      async (args) =>
        await this.nativeHost.call(String(args.package_id || ''), {
          type: 'local-api-close',
          stream_id: String(args.stream_id || ''),
        }),
    );
    this.hostServices.set('seed.workbench.external_mcp', async (argumentsValue) => {
      if (!this.store.workbenchMcpEnabled()) {
        throw Object.assign(new Error('工作台本地 MCP 尚未启用，请在「设置 → 集成」中开启后重试。'), {
          code: 'workbench_mcp_disabled',
        });
      }
      const operation = z.object({ type: z.string().min(1).max(64) }).passthrough().parse(argumentsValue.operation);
      const startedAt = performance.now();
      this.diagnostics.record({
        level: 'info',
        source: 'main',
        event: 'external_mcp.invoke',
        operation: operation.type,
        phase: 'started',
        message: `External MCP invoked ${operation.type}.`,
      });
      try {
        const res = await this.executeExternalWorkbenchMcpOperation(operation);
        this.diagnostics.record({
          level: 'info',
          source: 'main',
          event: 'external_mcp.invoke',
          operation: operation.type,
          phase: 'completed',
          duration_ms: Math.round(performance.now() - startedAt),
          message: `External MCP completed ${operation.type}.`,
        });
        return res;
      } catch (error) {
        this.diagnostics.record({
          level: 'error',
          source: 'main',
          event: 'external_mcp.invoke',
          operation: operation.type,
          phase: 'failed',
          duration_ms: Math.round(performance.now() - startedAt),
          message: error instanceof Error ? error.message : String(error),
        });
        throw error;
      }
    });
  }

  async initialize() {
    await this.store.load();
    this.appNotifications.syncPreferences();
    try {
      const migration = await migrateLegacyAgentHarness({
        userDataPath: app.getPath('userData'),
        store: this.store,
      });
      if (migration.migrated) {
        await this.store.auditSystem(
          'agent.legacy_migrated',
          'allowed',
          `已自动迁移旧大脑数据（配置 ${migration.copiedConfigs} 项、凭据 ${migration.copiedSecrets} 项、文件 ${migration.copiedFiles} 个、客户端授权 ${migration.migratedClientScopes} 条）。`,
        );
      }
    } catch (error) {
      this.diagnostics.record({
        level: 'error',
        source: 'main',
        event: 'agent.legacy_migration.failed',
        ...errorDetails(error),
      });
    }
    this.meetingManager.initialize();
    const initialWin = this.window();
    if (initialWin && !initialWin.isDestroyed()) {
      this.meetingManager.attachMainWindow(initialWin);
    }
    this.developmentStatus = new PluginDevelopmentStatusWriter(
      join(app.getPath('userData'), 'plugins/development'),
      app.getVersion(),
      () => ({ enabled: Boolean(this.developmentPlugins), plugins: { ...this.developmentPluginStates } }),
      (error) => this.reportPluginViewFailure('', error),
    );
    await this.developmentStatus.start();
    if (this.store.pluginDevelopmentEnabled()) await this.startPluginDevelopment();
    nativeTheme?.on?.('updated', this.systemAppearanceChanged);
    this.browserWorkspace.setTheme(this.pluginViewAppearance().theme);
    this.localClients = await this.store.localClients();
    this.languagePreferenceChanged(this.store.languagePreference());
    this.syncPreventSystemSleep();
    await this.reloadPlugins(false);
    const storedCloudSession = this.store.cloudSession();
    if (storedCloudSession && Date.parse(storedCloudSession.refreshExpiresAt) > Date.now()) {
      this.user = storedCloudSession.user;
      this.authStatus = { status: 'signed_in' };
      await this.featureFlags.loadCache();
      await this.restoreActiveOrganizationScope(storedCloudSession.user.id);
      this.watchCloudAccountEvents();
      void this.refreshWorkmateNotifications();
      void this.meetingManager.refreshVoiceprintDirectory().catch(() => undefined);
    } else if (storedCloudSession) {
      await this.store.clearCloudSession();
    }
    this.connector.start();
    void this.agentRuntime
      .start({
        dataPath: join(app.getPath('userData'), 'agent-runtime'),
        locale: resolveSeedLocale(this.store.languagePreference()),
        appVersion: app.getVersion(),
      })
      .catch((error) => {
        this.diagnostics.record({
          level: 'error',
          source: 'main',
          event: 'agent_runtime.startup.failed',
          ...errorDetails(error),
        });
      });
    if (this.user || this.developmentPlugins) this.configureWorker();
    this.updater.start();
    void this.currentDistribution().catch(() => undefined);
    void this.changelog.checkOnStartup(app.getVersion());
    this.startupStatus = 'ready';
    await this.publishSnapshot();
    let resolveStartupPluginsReady!: () => void;
    this.startupPluginsReady = new Promise<void>((resolve) => {
      resolveStartupPluginsReady = resolve;
    });
    if (storedCloudSession && Date.parse(storedCloudSession.refreshExpiresAt) > Date.now()) {
      const startupWork = this.refreshStartupCloudState(storedCloudSession, resolveStartupPluginsReady)
        .catch(() => undefined)
        .finally(() => {
          if (this.startupCloudStateInFlight === startupWork) {
            this.startupCloudStateInFlight = null;
          }
        });
      this.startupCloudStateInFlight = startupWork;
    } else {
      void this.waitForPluginServices()
        .catch(() => undefined)
        .finally(resolveStartupPluginsReady);
    }
    if (this.shouldWarmWorkbenchSnapshotAtStartup()) {
      void this.workbenchRuntime
        .call({ type: 'snapshot' })
        .then((snapshot) => this.cacheWorkbenchAppNames(snapshot))
        .catch(() => undefined);
    }
    if (this.store.workbenchMcpEnabled()) {
      void this.syncExternalWorkbenchAgents('startup');
    }
  }

  private async refreshStartupCloudState(
    storedCloudSession: ReturnType<SeedStore['cloudSession']>,
    resolveStartupPluginsReady: () => void = () => {},
  ) {
    let settled = false;
    const markPluginsReady = () => {
      if (settled) return;
      settled = true;
      resolveStartupPluginsReady();
    };
    if (!storedCloudSession || Date.parse(storedCloudSession.refreshExpiresAt) <= Date.now()) {
      markPluginsReady();
      return;
    }
    if (this.store.cloudSession()?.refreshToken !== storedCloudSession.refreshToken) {
      markPluginsReady();
      return;
    }
    try {
      await this.cloudAccessToken(storedCloudSession.accessToken);
      void this.featureFlags.refresh();
      // Lock platform staff into a single organization before reading installed entitlements so
      // cold start never pulls or activates every organization's enterprise plugins.
      await this.ensureStaffActiveOrganizationBeforeEntitlements();
      // Prioritize installed entitlements and runtime activation before full catalog pagination so
      // workbench data/cloud capabilities do not fail during cold start.
      await this.refreshInstalledEntitlements().catch(() => undefined);
      await this.waitForPluginServices().catch(() => undefined);
      markPluginsReady();
      await this.readProfile().catch(() => undefined);
      void this.currentDistribution(true)
        .then(() => this.updater.check().catch(() => false))
        .catch(() => undefined);
      void this.announcements.refresh();
      await this.refreshPluginCatalog({ refreshEntitlements: false }).catch(() => undefined);
      if (this.user) {
        void this.refreshModelCatalog();
      }
    } catch (error) {
      // Keep the current session, but do not report a failed initial load as an empty catalog.
      this.pluginCatalogStatus = 'error';
      this.pluginCatalogError = error instanceof Error ? error.message : String(error);
      await this.publishSnapshot();
    } finally {
      markPluginsReady();
    }
  }

  private emit(event: SeedEvent) {
    this.window()?.webContents.send('seed:event', event);
    if (event.type === 'snapshot.changed') {
      this.browserWorkspace?.broadcastHostEvent(event);
    }
  }

  private enqueuePluginCatalogRefresh(options?: {
    revision?: string;
    refreshProfile?: boolean;
    joinInFlight?: boolean;
  }): Promise<void> {
    if (options?.joinInFlight && this.activeCatalogRefreshPromise) {
      return this.activeCatalogRefreshPromise.then(() => undefined, () => undefined);
    }
    const queue = this.pluginCatalogRefreshQueue ?? Promise.resolve();
    this.pluginCatalogRefreshQueue = queue
      .catch(() => undefined)
      .then(async () => {
        if (!this.user) return;
        if (options?.revision && options.revision === this.remotePluginCatalogRevision) return;
        if (options?.refreshProfile) {
          await this.readProfile().catch(() => undefined);
          if (!this.user) return;
        }
        await this.refreshPluginCatalog();
        if (this.user) {
          void this.refreshModelCatalog();
        }
      })
      .catch(() => undefined);
    return this.pluginCatalogRefreshQueue;
  }

  private watchCloudAccountEvents() {
    this.cloudResources.watchAccountEvents((type, payload) => {
      if (!this.user) return;
      if (type === 'account.session.revoked') {
        if (payload?.reason === 'account_disabled') {
          this.pendingRevokedReason = 'account_disabled';
        }
        const currentAccessToken = this.store.cloudSession()?.accessToken;
        void this.cloudAccessToken(currentAccessToken).catch(() => undefined);
        return;
      }
      if (type === null || type === 'experience.review.changed')
        this.emit({ type: 'experience.review.changed' });
      if (type === null || type === 'experience.articles.changed')
        this.emit({ type: 'experience.articles.changed' });
      if (type === null || type === 'experience.comments.changed')
        this.emit({ type: 'experience.comments.changed' });
      if (type === 'plugin.catalog.changed') {
        void this.enqueuePluginCatalogRefresh({ refreshProfile: true });
        void this.currentDistribution(true)
          .then(() => this.updater.check().catch(() => false))
          .catch(() => undefined);
      } else if (type === null && !this.startupCloudStateInFlight) {
        void this.enqueuePluginCatalogRefresh({ refreshProfile: true, joinInFlight: true });
      }
      if (type === null || type === 'org.models.changed') {
        void this.refreshModelCatalog();
      }
      if (type === null || type === 'workmate.changed') {
        this.emit({ type: 'workmate.changed' });
        void this.refreshWorkmateNotifications();
      }
      if (type === null || type === 'meeting.share.changed') {
        this.emit({ type: 'meeting.shared.changed' });
      }
    });
  }

  private async refreshWorkmateNotifications() {
    if (this.stopping || !this.user) return;
    if (!this.isFeatureEnabled('workmate')) {
      this.appNotifications.resetWorkmateState();
      return;
    }
    if (this.workmateRefreshInFlight) {
      this.workmateRefreshQueued = true;
      return;
    }
    this.workmateRefreshInFlight = true;
    try {
      await this.workmateManager.listRooms();
    } catch {
      // Offline / transient network errors fall back to cached rooms silently
    } finally {
      this.workmateRefreshInFlight = false;
      if (this.workmateRefreshQueued && !this.stopping && this.user) {
        this.workmateRefreshQueued = false;
        void this.refreshWorkmateNotifications();
      }
    }
  }

  private async handleWorkerEvent(event: WorkerEvent) {
    if (event.type === 'diagnostic') {
      this.diagnostics.record({
        level: event.level,
        source: 'connector',
        event: event.event,
        message: event.message,
        error_name: event.error_name,
        error_stack: event.error_stack,
        plugin_id: event.plugin_id,
        plugin_version: event.plugin_version,
        request_id: event.request_id,
        operation: event.operation,
        trace_id: event.trace_id,
        span_id: event.span_id,
        parent_span_id: event.parent_span_id,
        phase: event.phase,
        duration_ms: event.duration_ms,
        error_code: event.error_code,
        details: event.details,
      });
      return;
    }
    if (event.type === 'plugin.runtime.ready' || event.type === 'plugin.runtime.failed') {
      const current = this.runtimePlugins.find((plugin) => plugin.package_id === event.packageId);
      if (
        current?.source === 'development' &&
        (!event.configurationRevision || event.configurationRevision === current.configuration_revision)
      ) {
        const entry = this.installedPlugins.find((plugin) => plugin.id === event.packageId);
        if (
          event.type === 'plugin.runtime.ready' &&
          current.has_service &&
          current.runtime_kind === 'sandboxed-web' &&
          !this.sandboxHost.isReady(event.packageId, current.configuration_revision)
        )
          return;
        const previous = this.developmentPluginStates[event.packageId];
        if (
          this.developmentPlugins?.failures.has(event.packageId) &&
          previous?.manifestDigest !== entry?.manifestDigest
        )
          return;
        this.developmentPluginStates[event.packageId] = {
          manifestDigest: entry?.manifestDigest,
          state: event.type === 'plugin.runtime.ready' ? 'loaded' : 'failed',
          ...(event.type === 'plugin.runtime.failed' ? { message: event.message.slice(0, 500) } : {}),
        };
        await this.publishDevelopmentStatus();
      }
      if (event.type === 'plugin.runtime.ready') {
        const isEnterpriseProvider =
          typeof this.findEnterpriseConnectorPlugins === 'function' &&
          this.findEnterpriseConnectorPlugins('workbench_cloud').some(
            (plugin) => plugin.package_id === event.packageId,
          );
        const providesBranding = this.hasEnterpriseBrandingProvider(event.packageId);
        if (providesBranding) {
          void this.refreshEnterpriseBranding({ force: this.enterpriseBrandingFetchedAt === 0 });
        }
        if (isEnterpriseProvider) {
          this.enterpriseRelayStatusCache.clear();
          this.scheduleCloudRelayPluginReadinessRefresh();
        }
        return;
      }
    }
    if (event.type === 'plugin.runtime.failed') {
      const plugin = this.installedPlugins.find((candidate) => candidate.id === event.packageId);
      await this.store.addAudit({
        source: 'system',
        operation: 'plugin.runtime.start',
        outcome: 'failed',
        summary: `${plugin?.name.zh_Hans || '插件'}启动失败：${event.message}`,
        risk: 'control',
        errorMessage: event.message,
        metadata: {
          plugin_id: event.packageId,
          ...(plugin ? { plugin_name_en_us: plugin.name.en_US, plugin_name_zh_hans: plugin.name.zh_Hans } : {}),
        },
      });
      await this.publishSnapshot();
      return;
    }
    if (event.type === 'host.invoke') {
      const audioOperation = hostAudioOperation(event.service, event.arguments);
      const details = audioOperation ? { audio_operation: audioOperation } : undefined;
      const logSuccess = audioOperation !== 'stream.next' && !quietSuccessHostServices.has(event.service);
      const trace = event.trace && {
        trace_id: event.trace.trace_id,
        span_id: randomUUID(),
        parent_span_id: event.trace.span_id,
      };
      const started = performance.now();
      const span = trace && {
        ...trace,
        source: 'broker' as const,
        event: 'host.invoke',
        operation: event.service,
        request_id: event.requestId,
        details,
      };
      if (span && logSuccess)
        this.diagnostics.record({ ...span, level: 'info', phase: 'started', message: 'Host service started.' });
      try {
        const service = this.hostServices.get(event.service);
        if (!service) throw new Error(`Seed 主进程不支持服务：${event.service}`);
        const result = await service(event.arguments);
        if (span && logSuccess)
          this.diagnostics.record({
            ...span,
            level: 'info',
            phase: 'completed',
            duration_ms: Math.round(performance.now() - started),
            message: 'Host service completed.',
          });
        this.connector.send({
          type: 'host.result',
          requestId: event.requestId,
          ok: true,
          result,
        });
      } catch (error) {
        this.diagnostics.record({
          ...(span || {
            source: 'broker' as const,
            event: 'host.invoke',
            operation: event.service,
            request_id: event.requestId,
            details,
          }),
          level: 'error',
          phase: 'failed',
          duration_ms: Math.round(performance.now() - started),
          error_code: error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined,
          ...errorDetails(error),
        });
        const errorBilling = pluginErrorBilling(error);
        this.connector.send({
          type: 'host.result',
          requestId: event.requestId,
          ok: false,
          ...(errorBilling ? { errorBilling } : {}),
          error: error instanceof Error ? error.message : String(error),
          errorParams: pluginErrorParams(error),
          errorCode:
            error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
              ? String((error as { code: string }).code)
              : 'host_invoke_error',
        });
      }
      return;
    }
    if (event.type === 'task.changed') {
      if (event.phase === 'started') {
        this.activeTasks.add(event.requestId);
        this.activeTaskIds.set(event.requestId, event.taskId);
      } else {
        this.activeTasks.delete(event.requestId);
        this.activeTaskIds.delete(event.requestId);
      }
      this.syncPreventSystemSleep();
      return;
    }
    if (event.type === 'audit') {
      await this.store.addAudit(event.entry);
      if (event.entry.visibility !== 'technical' && !event.entry.parentSpanId) {
        await this.publishSnapshot();
      }
      return;
    }
    await this.publishSnapshot();
  }

  private configureWorker() {
    const ready = this.connector.configure({
      type: 'configure',
      appVersion: app.getVersion(),
      locale: resolveSeedLocale(this.store.languagePreference()),
      backupRoot: join(app.getPath('userData'), 'backups'),
      pluginDataRoot: join(app.getPath('userData'), 'plugin-data'),
      plugins: this.runtimePlugins.map((plugin) =>
        plugin.runtime_kind === 'sandboxed-web' && plugin.api_version === 2
          ? this.pluginCapabilityCatalog.withCapabilities(plugin)
          : plugin,
      ),
    });
    this.connector.send({
      type: 'workbench.mcp.configure',
      enabled: this.store.workbenchMcpEnabled(),
    });
    this.pluginServicesReady = ready;
    void ready.catch((error) => {
      this.reportPluginViewFailure('', error);
      for (const plugin of this.runtimePlugins.filter((entry) => entry.source === 'development'))
        void this.handleWorkerEvent({
          type: 'plugin.runtime.failed',
          packageId: plugin.package_id,
          configurationRevision: plugin.configuration_revision,
          message: error instanceof Error ? error.message : String(error),
        });
    });
    return ready;
  }

  private currentLaunchAtLogin(forceRefresh = false): boolean {
    const now = Date.now();
    if (!forceRefresh && this.cachedLaunchAtLogin && now - this.cachedLaunchAtLogin.checkedAt < 30_000) {
      return this.cachedLaunchAtLogin.value;
    }
    const openAtLogin = app.getLoginItemSettings().openAtLogin;
    this.cachedLaunchAtLogin = { value: openAtLogin, checkedAt: now };
    return openAtLogin;
  }

  snapshot(): SeedSnapshot {
    const launchAtLogin = this.currentLaunchAtLogin();
    const audio = this.audioService.snapshot();
    const activeTaskIds = new Set(this.activeTaskIds.values());
    return {
      appName: buildConfig.appName,
      appVersion: app.getVersion(),
      platform: process.platform,
      architecture: process.arch,
      startup: { status: this.startupStatus },
      auth: this.authStatus,
      ...(this.user ? { user: this.user } : {}),
      announcements: this.user ? this.announcements.snapshot() : [],
      whatsNew: this.user ? this.changelog.snapshot() : null,
      featureFlags: this.user ? this.featureFlags.snapshot() : defaultFeatureFlags(),
      featureFlagsReady: this.user ? this.featureFlags.isResolved() : false,
      plugins: filterRetiredCatalogPlugins(this.installedPlugins)
        .filter((plugin) => this.pluginIsAuthorized(plugin.id))
        .map((plugin) => {
          const runtime = this.runtimePlugins.find((candidate) => candidate.package_id === plugin.id);
          return runtime ? { ...plugin, capabilities: this.pluginCapabilityCatalog.capabilities(runtime) } : plugin;
        }),
      connections: this.collectPluginConnections(),
      agentToolDisplayNames: this.collectAgentToolDisplayNames(),
      agentToolMeta: this.collectAgentToolMeta(),
      installedPluginsStatus: this.installedPluginsStatus,
      catalogPlugins: this.remotePluginCatalog,
      ...(this.isPlatformStaff() && (this.debugCatalogOrganizations?.length ?? 0) > 0
        ? { catalogOrganizations: this.debugCatalogOrganizations }
        : {}),
      activeOrganizationId: this.activeOrganizationId ?? null,
      activeOrganization: this.resolveActiveOrganization(),
      enterpriseCloudActive: this.isEnterpriseCloudMode(),
      enterpriseBranding: this.isEnterpriseCloudMode() ? this.enterpriseBranding : null,
      pluginCatalogStatus: this.pluginCatalogStatus,
      pluginUpdates: this.pluginUpdates?.snapshot(),
      ...(this.pluginCatalogError ? { pluginCatalogError: this.pluginCatalogError } : {}),
      ...(this.remotePluginCatalogNextCursor ? { catalogNextCursor: this.remotePluginCatalogNextCursor } : {}),
      localClients: this.localClients,
      ...(this.navigationRequest ? { navigationRequest: this.navigationRequest } : {}),
      audit: this.store.audit(),
      launchAtLogin,
      preventSystemSleep: this.store.preventSystemSleep(),
      telemetryEnabled: typeof this.store.telemetryEnabled === 'function' ? this.store.telemetryEnabled() : true,
      builtinTerminalEnabled: this.store.builtinTerminalEnabled(),
      agentApprovalMode:
        typeof this.store.agentApprovalMode === 'function' ? this.store.agentApprovalMode() : 'request_approval',
      workbenchMcpEnabled: this.store.workbenchMcpEnabled(),
      autoUpdatePlugins: this.store.autoUpdatePlugins(),
      pluginDevelopmentEnabled: this.store.pluginDevelopmentEnabled(),
      systemNotificationsEnabled: this.store.systemNotificationsEnabled(),
      notifications: this.store.notificationPreferences(),
      languagePreference: this.store.languagePreference(),
      locale: resolveSeedLocale(this.store.languagePreference()),
      themePreference: this.store.themePreference(),
      themeBindings: this.store.themeBindings(),
      update: this.updater.snapshot(),
      audio: {
        ...(audio.session_id ? { sessionId: audio.session_id } : {}),
        state: audio.state,
        durationMs: audio.duration_ms,
        ...(audio.audio_save_failed_reason === 'low_disk_space' ? { lowDiskSpace: true as const } : {}),
        relatedTaskCount: audio.task_id && activeTaskIds.has(audio.task_id) ? 1 : 0,
        ...(audio.error ? { error: audio.error } : {}),
      },
    };
  }

  async publishSnapshot() {
    this.emit({ type: 'snapshot.changed', snapshot: this.snapshot() });
  }

  async requestNavigation(request: SeedAppNavigationTarget) {
    const normalized: SeedAppNavigationTarget =
      request.destination === 'plugins' &&
      (request.pluginId === LEGACY_AGENT_HARNESS_PLUGIN_ID ||
        (!request.pluginId && request.query === LEGACY_AGENT_HARNESS_PLUGIN_ID))
        ? { destination: 'agent-settings' }
        : request;
    this.navigationRequest = { id: randomUUID(), ...normalized };
    await this.publishSnapshot();
  }

  dismissAnnouncement(id: string) {
    return this.announcements.dismiss(id);
  }
  announcementBackground(id: string) {
    return this.announcements.background(id);
  }
  async activateAnnouncement(id: string) {
    const item = this.announcements.snapshot().find((entry) => entry.id === id);
    if (!this.user || !item || item.background_type === 'video') return;
    if (item.action?.kind === 'plugin')
      await this.requestNavigation({
        destination: 'plugins',
        pluginId: item.action.plugin_id,
        query: item.action.plugin_id,
      });
    else if (item.action?.kind === 'url') await shell.openExternal(item.action.url);
    await this.announcements.dismiss(id);
  }

  audioSnapshot() {
    return this.audioService.snapshot();
  }

  resumeNetworkConnections() {
    this.distributionEvents.reconnectNow();
    this.cloudResources.reconnectNow();
  }

  handleSystemResume() {
    this.locationService.clearCache();
    this.resumeNetworkConnections();
    if (!this.stopping) {
      void this.personalScheduler.reconcileSchedules().catch(() => undefined);
      void this.refreshEnterpriseBranding({ force: true });
    }
  }

  async cancelAudio() {
    return await this.audioService.cancelActive();
  }

  async signIn() {
    if (this.pendingCloudAuthorization) return;
    this.pendingRevokedReason = null;
    const distribution = await this.currentDistribution();
    const authorization = createCloudAuthorization(distribution);
    this.authStatus = { status: 'authorizing' };
    await this.publishSnapshot();
    let authorizationTimeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const code = await new Promise<string>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('登录请求已超时，请重新登录。')), 10 * 60_000);
        authorizationTimeout = timeout;
        this.pendingCloudAuthorization = {
          state: authorization.state,
          verifier: authorization.verifier,
          resolve,
          reject,
          timeout,
        };
        void openCloudAuthorization(authorization).catch(reject);
      });
      const credential = await exchangeCloudAuthorizationCode(distribution, code, authorization.verifier);
      await this.store.setCloudSession(credential);
      this.bumpCloudSessionGeneration();
      this.user = credential.user;
      this.debugCatalogOrganizations = [];
      this.debugCatalogOrganizationsLoaded = false;
      this.activeOrganizationId = null;
      this.entitlementsLoadedScopeKey = null;
      await this.restoreActiveOrganizationScope(credential.user.id);
      await this.featureFlags.loadCache();
      const flagsRefresh = this.featureFlags.refresh();
      let flagsTimeout: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        flagsRefresh,
        new Promise<void>((resolve) => {
          flagsTimeout = setTimeout(resolve, 1_500);
        }),
      ]).finally(() => {
        if (flagsTimeout) clearTimeout(flagsTimeout);
      });
      this.appNotifications.resetWorkmateState();
      this.watchCloudAccountEvents();
      void this.refreshWorkmateNotifications();
      void this.announcements.refresh();
      this.authStatus = { status: 'signed_in' };
      void this.currentDistribution(true)
        .then(() => this.updater.check().catch(() => false))
        .catch(() => undefined);
      try {
        await this.ensureStaffActiveOrganizationBeforeEntitlements();
        await this.refreshInstalledEntitlements();
      } catch (error) {
        if (!this.user) throw error;
        await this.store.auditSystem(
          'plugin.entitlements',
          'failed',
          error instanceof Error ? error.message : String(error),
        );
      }
      await this.store.auditSystem('account.login', 'allowed', 'Seed Cloud 账号登录已完成。');
      await this.refreshPluginCatalog({ refreshEntitlements: false }).catch(() => undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message === '登录已取消。') {
        this.authStatus = { status: 'signed_out' };
        return;
      }
      this.authStatus = { status: 'error', error: message };
      await this.store.auditSystem('account.login', 'failed', message);
      await this.publishSnapshot();
      throw error;
    } finally {
      if (authorizationTimeout) clearTimeout(authorizationTimeout);
      this.pendingCloudAuthorization = null;
      await this.publishSnapshot();
    }
  }

  async cancelSignIn() {
    if (!this.pendingCloudAuthorization) throw new Error('当前没有等待中的登录流程。');
    const pending = this.pendingCloudAuthorization;
    this.pendingCloudAuthorization = null;
    clearTimeout(pending.timeout);
    pending.reject(new Error('登录已取消。'));
    this.authStatus = { status: 'signed_out' };
    await this.publishSnapshot();
  }

  handleOAuthCallback(value: string) {
    const distribution = this.distribution;
    if (!distribution) return false;
    const callback = parseCloudAuthorizationCallback(value, distribution.auth.redirect_uri);
    if (!callback) return false;
    this.showAuthorizationWindow();
    const pending = this.pendingCloudAuthorization;
    if (!pending) {
      this.authStatus = { status: 'error', error: '登录请求已经结束，请重新登录。' };
      void this.publishSnapshot();
      return true;
    }
    if (!stateMatches(callback.state, pending.state)) {
      pending.reject(new Error('登录状态无效，请重新登录。'));
    } else if (callback.error) {
      pending.reject(
        new Error(
          callback.error === 'access_denied'
            ? '登录已取消。'
            : callback.error === 'account_disabled'
              ? this.accountDisabledMessage()
              : '登录授权失败。',
        ),
      );
    } else if (!callback.code) {
      pending.reject(new Error('登录回调缺少授权码。'));
    } else {
      pending.resolve(callback.code);
    }
    return true;
  }

  handlePluginOAuthCallback(value: string) {
    return this.pluginBrowserAuthorization.handleCallback(value);
  }

  async logout() {
    this.experienceEditContexts.clear();
    this.experienceTipsRouter.reset();
    this.cloudResources.reset();
    this.browserWorkspace.cancelRecording();
    this.browserWorkspace.dismissPlaybookHealUpdate();
    this.browserWorkspace.closePopover();
    this.browserWorkspace.setHostVisibility(false);
    this.workbenchMentionSourcesCache = null;
    const pluginUpdatesStopped = this.pluginUpdates.stop();
    this.pluginBrowserAuthorization.cancelAll();
    this.pendingCloudAuthorization?.reject(new Error('登录已取消。'));
    if (this.pendingCloudAuthorization) clearTimeout(this.pendingCloudAuthorization.timeout);
    this.pendingCloudAuthorization = null;
    const cloudSession = this.store.cloudSession();
    // Connector lifecycle commands are serialized; let it finish plugin cleanup without blocking account logout.
    this.connector.send({ type: 'unconfigure' });
    await this.store.clearCloudSession();
    this.bumpCloudSessionGeneration();
    this.user = undefined;
    this.modelCatalogCoordinator?.reset();
    this.edgeModelProviders?.clear();
    this.appNotifications.resetWorkmateState();
    this.appNotifications.resetBrowserHandoverState();
    this.announcements.clear();
    await this.featureFlags.clear();
    this.errorTelemetry.clear();
    this.authorizedInstalledPluginIds.clear();
    this.pluginManagedEntitlements.clear();
    this.appliedManagedSignatures.clear();
    this.entitlementsConfirmed = false;
    this.entitlementsLoadedScopeKey = null;
    this.remotePluginCatalog = [];
    this.debugCatalogOrganizations = [];
    this.debugCatalogOrganizationsLoaded = false;
    this.activeOrganizationId = null;
    this.workbenchBadgesByProvider?.clear();
    this.enterpriseBranding = null;
    this.enterpriseBrandingFetchedAt = 0;
    this.enterpriseBrandingSeq += 1;
    this.userOwnOrganizationId = null;
    this.userOwnOrganizationProbedForUserId = null;
    await this.syncWorkbenchScope();
    this.remotePluginCatalogNextCursor = null;
    this.startupPluginsReady = Promise.resolve();
    this.pluginCatalogStatus = 'loading';
    this.pluginCatalogError = undefined;
    this.installedPluginsStatus = 'loading';
    this.verifiedCatalogPlugins.clear();
    await pluginUpdatesStopped;
    await this.reloadPlugins(Boolean(this.developmentPlugins));
    this.authStatus = { status: 'signed_out' };
    this.pendingRevokedReason = null;
    this.activeTasks.clear();
    this.activeTaskIds.clear();
    this.activeAgentRuns.clear();
    this.syncPreventSystemSleep();
    if (cloudSession && this.distribution) {
      void revokeCloudCredential(this.distribution, cloudSession.refreshToken).catch(() => undefined);
    }
    void this.currentDistribution(true, { anonymous: true }).catch(() => undefined);
    await this.store.auditSystem('account.logout', 'allowed', '已退出登录。');
    await this.publishSnapshot();
  }

  private showAuthorizationWindow() {
    const window = this.window();
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.show();
    if (process.platform === 'darwin') app.focus({ steal: true });
    window.focus();
  }

  private async verifyLocalClientCapabilityApproval(
    argumentsValue: Record<string, unknown>,
    consumer?: SeedPluginRuntimeDefinition,
  ) {
    const consumerPluginId = String(argumentsValue.consumer_plugin_id || '');
    const isBuiltinAgent = consumerPluginId === BUILTIN_AGENT_STORAGE_ID;
    if (!isBuiltinAgent && (!consumer || consumer.publisher_type !== 'official' || consumer.runtime_kind !== 'native-host')) {
      return false;
    }
    const approval = argumentsValue.approval;
    const now = Date.now();
    for (const [id, expiresAt] of this.consumedLocalClientApprovalIds) {
      if (expiresAt <= now) this.consumedLocalClientApprovalIds.delete(id);
    }
    if (!approval) return false;
    const valid = validateLocalClientCapabilityApproval(argumentsValue, this.consumedLocalClientApprovalIds, now);
    if (!valid) return false;
    const authorized = isBuiltinAgent
      ? valid.authorizationId === this.workbenchApprovalAuthId ||
        (await this.store.hasLocalClientAuthorization(BUILTIN_AGENT_STORAGE_ID, valid.authorizationId)) ||
        (await this.store.hasLocalClientAuthorization(LEGACY_AGENT_HARNESS_PLUGIN_ID, valid.authorizationId))
      : await this.store.hasLocalClientAuthorization(consumer!.package_id, valid.authorizationId);
    if (!authorized) return false;
    this.consumedLocalClientApprovalIds.set(valid.id, valid.expiresAt);
    return true;
  }

  private async invokeNativeHostCapability(args: Record<string, unknown>): Promise<unknown> {
    const invocation = args.invocation as import('@motus-ai/seed-sdk').SeedInvocation;
    const packageId = String(args.package_id || '');
    const includeBilling = args.include_billing === true;
    if (this.builtinCapabilities.isBuiltin(packageId)) {
      const active = this.runtimePlugins.find((candidate) => candidate.package_id === packageId);
      if (!active) throw new Error(`内置能力提供方当前不可用：${packageId}`);
      const emptyReceipt: import('@motus-ai/seed-sdk').SeedBillingReceipt = {
        version: 1,
        complete: true,
        charges: [],
      };
      try {
        const result = await this.builtinCapabilities.invoke(
          packageId,
          String(args.capability || ''),
          String(args.method || ''),
          invocation,
          () => {
            if (this.stopping || !this.runtimePlugins.includes(active)) {
              throw new Error(`内置能力提供方已停用：${packageId}`);
            }
          },
        );
        return includeBilling ? { result, billing: emptyReceipt } : result;
      } catch (error) {
        if (includeBilling) {
          throw Object.assign(error instanceof Error ? error : new Error(String(error)), { billing: emptyReceipt });
        }
        throw error;
      }
    }
    return await this.nativeHost.call(
      packageId,
      {
        type: 'invoke',
        capability: String(args.capability || ''),
        method: String(args.method || ''),
        invocation,
        chain: Array.isArray(args.chain) ? args.chain.filter((x): x is string => typeof x === 'string') : [],
        invocation_scope_id: typeof args.invocation_scope_id === 'string' ? args.invocation_scope_id : undefined,
        trace: args.trace as import('../shared/diagnostic-trace').DiagnosticTraceContext | undefined,
        include_billing: includeBilling,
      },
      invocation.request_id,
    );
  }

  async setLaunchAtLogin(enabled: boolean) {
    app.setLoginItemSettings({ openAtLogin: enabled });
    const openAtLogin = this.currentLaunchAtLogin(true);
    await this.store.auditSystem(
      'settings.launch_at_login',
      'allowed',
      enabled ? '已开启登录时启动。' : '已关闭登录时启动。',
    );
    await this.publishSnapshot();
    return openAtLogin;
  }

  async setPreventSystemSleep(enabled: boolean) {
    await this.store.setPreventSystemSleep(enabled);
    this.syncPreventSystemSleep();
    await this.store.auditSystem(
      'settings.prevent_system_sleep',
      'allowed',
      enabled ? '已开启运行时防止系统休眠。' : '已关闭运行时防止系统休眠。',
    );
    await this.publishSnapshot();
    return this.store.preventSystemSleep();
  }

  warnBeforeQuitting() {
    return this.store.warnBeforeQuitting();
  }

  async setWarnBeforeQuitting(enabled: boolean) {
    await this.store.setWarnBeforeQuitting(enabled);
    return this.store.warnBeforeQuitting();
  }

  getAppearance() {
    return this.pluginViewAppearance();
  }

  isRecordingActive() {
    const audioState = this.audioSnapshot().state;
    return this.meetingManager.isRecordingActive() || audioState === 'recording' || audioState === 'paused';
  }

  async setTelemetryEnabled(enabled: boolean) {
    await this.store.setTelemetryEnabled(enabled);
    await this.store.auditSystem(
      'settings.telemetry',
      'allowed',
      enabled ? '已开启自动发送异常报告。' : '已关闭自动发送异常报告。',
    );
    await this.publishSnapshot();
    return this.store.telemetryEnabled();
  }

  reportActiveView(view: string) {
    this.errorTelemetry.setActiveView(view);
  }

  reportBreadcrumb(category: string, action: string) {
    this.errorTelemetry.addBreadcrumb(category, action);
  }

  async setBuiltinTerminalEnabled(enabled: boolean) {
    await this.store.setBuiltinTerminalEnabled(enabled);
    await this.reloadPlugins();
    await this.store.auditSystem(
      'settings.builtin_terminal',
      'allowed',
      enabled ? '已开启内置终端能力。' : '已关闭内置终端能力。',
    );
    await this.publishSnapshot();
    return this.store.builtinTerminalEnabled();
  }

  async setAgentApprovalMode(mode: import('../shared/agent-runtime').BuiltinAgentApprovalMode) {
    await this.store.setAgentApprovalMode(mode);
    await this.store.auditSystem(
      'settings.agent_approval_mode',
      'allowed',
      `已将业务助手默认操作权限设置为 ${mode}。`,
    );
    await this.publishSnapshot();
    return this.store.agentApprovalMode();
  }

  private syncExternalWorkbenchAgents(trigger: 'startup' | 'enabled'): Promise<void> {
    if (this.stopping || !this.store.workbenchMcpEnabled()) return Promise.resolve();
    if (this.externalWorkbenchSyncInFlight) return this.externalWorkbenchSyncInFlight;
    const labels: Record<ExternalAgentId, string> = {
      codex: 'Codex',
      antigravity: 'Antigravity',
      workbuddy: 'WorkBuddy',
    };
    const task = (async () => {
      try {
        const result = await syncInstalledExternalWorkbenchAgents({
          enabled: this.store.workbenchMcpEnabled(),
        });
        if (result.synced.length > 0 && !this.stopping) {
          const names = result.synced.map((agent) => labels[agent]).join('、');
          await this.store.auditSystem(
            'workbench.external_agents_auto_sync',
            'allowed',
            `已自动配置或更新本机编程工具（${names}）的工作台 MCP 与开发规范 Skill。`,
          );
        }
        if (result.errors.length > 0 && !this.stopping) {
          this.diagnostics.record({
            level: 'warn',
            source: 'main',
            event: 'workbench.external_agents_auto_sync.partial_error',
            message: result.errors.map((entry) => `${labels[entry.agent]}: ${entry.message}`).join('; '),
            details: {
              trigger,
              failed_agents: result.errors.map((entry) => entry.agent).join(','),
              failed_count: result.errors.length,
            },
          });
        }
      } catch (error) {
        if (!this.stopping) {
          this.diagnostics.record({
            level: 'warn',
            source: 'main',
            event: 'workbench.external_agents_auto_sync.failed',
            details: { trigger },
            ...errorDetails(error),
          });
        }
      }
    })().finally(() => {
      if (this.externalWorkbenchSyncInFlight === task) {
        this.externalWorkbenchSyncInFlight = null;
      }
    });
    this.externalWorkbenchSyncInFlight = task;
    return task;
  }

  async setWorkbenchMcpEnabled(enabled: boolean) {
    await this.store.setWorkbenchMcpEnabled(enabled);
    this.connector.send({ type: 'workbench.mcp.configure', enabled });
    if (enabled) {
      await this.syncExternalWorkbenchAgents('enabled');
    } else {
      await this.workbenchRuntime.call({ type: 'dev.close_workspace' }).catch(() => undefined);
    }
    await this.store.auditSystem(
      'settings.workbench_mcp',
      'allowed',
      enabled ? '已开启工作台本地 MCP（供 Codex 等外部编程助手接入）。' : '已关闭工作台本地 MCP。',
    );
    await this.publishSnapshot();
    return this.store.workbenchMcpEnabled();
  }

  async getExternalWorkbenchAgentStatus() {
    return await getExternalAgentIntegrationStatus({
      enabled: this.store.workbenchMcpEnabled(),
    });
  }

  async setupCodexWorkbench() {
    if (!this.store.workbenchMcpEnabled()) {
      await this.setWorkbenchMcpEnabled(true);
    }
    const status = await setupCodexWorkbenchIntegration();
    await this.store.auditSystem(
      'workbench.external_codex_setup',
      'allowed',
      '已一键写入 Codex MCP 配置并同步 seed-workbench-dev 开发规范 Skill。',
    );
    return status;
  }

  async setupAntigravityWorkbench() {
    if (!this.store.workbenchMcpEnabled()) {
      await this.setWorkbenchMcpEnabled(true);
    }
    const status = await setupAntigravityWorkbenchIntegration();
    await this.store.auditSystem(
      'workbench.external_antigravity_setup',
      'allowed',
      '已一键写入 Antigravity MCP 配置并同步 seed-workbench-dev 开发规范 Skill。',
    );
    return status;
  }

  async setupWorkbuddyWorkbench() {
    if (!this.store.workbenchMcpEnabled()) {
      await this.setWorkbenchMcpEnabled(true);
    }
    const status = await setupWorkbuddyWorkbenchIntegration();
    await this.store.auditSystem(
      'workbench.external_workbuddy_setup',
      'allowed',
      '已一键写入 WorkBuddy MCP 配置并同步 seed-workbench-dev 开发规范 Skill。',
    );
    return status;
  }

  private async publishDevelopmentStatus() {
    await this.developmentStatus?.publish().catch((error) => this.reportPluginViewFailure('', error));
  }

  private async startPluginDevelopment() {
    if (this.stopping) throw new Error('Seed is stopping.');
    const source: DevelopmentPluginSource = new DevelopmentPluginSource(
      join(app.getPath('userData'), 'plugins/development'),
      app.getVersion(),
      () => {
        if (this.developmentPlugins !== source || this.stopping) return;
        void this.reloadPlugins()
          .then(() => this.publishSnapshot())
          .catch((error) => this.reportPluginViewFailure('', error));
      },
      (id, error) => {
        this.developmentPluginStates[id] = {
          ...source.failures.get(id),
          state: 'failed',
          message: (error instanceof Error ? error.message : String(error)).slice(0, 500),
        };
        void this.publishDevelopmentStatus();
        this.diagnostics.record({
          level: 'warn',
          source: 'main',
          event: 'plugin.development.invalid',
          plugin_id: id,
          ...errorDetails(error),
        });
      },
    );
    await source.start();
    if (this.stopping) {
      await source.stop();
      throw new Error('Seed is stopping.');
    }
    this.developmentPlugins = source;
  }

  setPluginDevelopmentEnabled(enabled: boolean): Promise<boolean> {
    const work = this.pluginDevelopmentWork
      .catch(() => undefined)
      .then(async () => {
        if (this.stopping) throw new Error('Seed is stopping.');
        const previous = this.store.pluginDevelopmentEnabled();
        if (enabled === previous) return enabled;
        try {
          if (enabled) await this.startPluginDevelopment();
          else {
            const source = this.developmentPlugins;
            this.developmentPlugins = undefined;
            await source?.stop();
          }
          await this.store.setPluginDevelopmentEnabled(enabled);
          await this.reloadPlugins();
        } catch (error) {
          const source = this.developmentPlugins;
          this.developmentPlugins = undefined;
          await source?.stop();
          if (previous && !this.stopping) await this.startPluginDevelopment();
          await this.store.setPluginDevelopmentEnabled(previous);
          await this.reloadPlugins().catch((failure) => this.reportPluginViewFailure('', failure));
          await this.publishSnapshot();
          throw error;
        }
        await this.publishDevelopmentStatus();
        await this.publishSnapshot();
        return enabled;
      });
    this.pluginDevelopmentWork = work;
    return work;
  }

  async setAutoUpdatePlugins(enabled: boolean) {
    await this.store.setAutoUpdatePlugins(enabled);
    if (!enabled) this.pluginUpdates.stopAutomatic();
    await this.publishSnapshot();
    if (enabled && this.pluginCatalogStatus === 'ready') this.updatePluginsAfterStartup();
    return this.store.autoUpdatePlugins();
  }

  async setSystemNotificationsEnabled(enabled: boolean) {
    await this.store.setSystemNotificationsEnabled(enabled);
    if (!enabled) this.systemNotifications.clear();
    await this.publishSnapshot();
    return enabled;
  }

  async setNotificationPreferences(patch: Partial<SeedNotificationPreferences>) {
    const updated = await this.store.setNotificationPreferences(patch);
    this.appNotifications.syncPreferences();
    await this.publishSnapshot();
    return updated;
  }

  handleMainWindowFocused() {
    this.appAttention?.clearAttention();
    this.workbenchNotifications?.clearUnread();
    void this.refreshEnterpriseBranding();
  }

  private activateMainWindow() {
    this.handleMainWindowFocused();
    const window = this.window();
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  }

  private cacheWorkbenchAppNames(snapshot: unknown) {
    if (!snapshot || typeof snapshot !== 'object') return;
    const candidate =
      'snapshot' in snapshot && (snapshot as { snapshot?: unknown }).snapshot
        ? (snapshot as { snapshot?: unknown }).snapshot
        : snapshot;
    if (!candidate || typeof candidate !== 'object') return;
    const manifest = (
      candidate as {
        manifest?: {
          apps?: Array<{
            id?: unknown;
            name?: unknown;
            pinned?: unknown;
            order?: unknown;
            updatedAt?: unknown;
          }>;
        };
      }
    ).manifest;
    if (!Array.isArray(manifest?.apps)) return;
    this.workbenchAppNames.clear();
    const nextTrayApps: Array<{
      id: string;
      name: string;
      pinned: boolean;
      order: number;
      updatedAt: string;
    }> = [];
    for (const entry of manifest.apps) {
      if (typeof entry?.id === 'string' && typeof entry?.name === 'string' && entry.id.trim() && entry.name.trim()) {
        const id = entry.id.trim();
        const name = entry.name.trim();
        this.workbenchAppNames.set(id, name);
        nextTrayApps.push({
          id,
          name,
          pinned: entry.pinned === true,
          order: typeof entry.order === 'number' && Number.isFinite(entry.order) ? entry.order : 0,
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : '',
        });
      }
    }
    this.workbenchTrayApps = nextTrayApps;
    const nextFingerprint = JSON.stringify(
      nextTrayApps.map((app) => [app.id, app.name, app.pinned, app.order, app.updatedAt]),
    );
    if (nextFingerprint !== this.workbenchTrayFingerprint) {
      this.workbenchTrayFingerprint = nextFingerprint;
      this.trayStateChanged();
    }
  }

  workbenchTrayAppsSnapshot(): {
    pinned: Array<{ id: string; name: string }>;
    recent: Array<{ id: string; name: string }>;
  } {
    const compareUpdatedDesc = (a: { updatedAt: string }, b: { updatedAt: string }) =>
      (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0);
    const pinned = this.workbenchTrayApps
      .filter((entry) => entry.pinned)
      .sort((a, b) => a.order - b.order || compareUpdatedDesc(a, b))
      .slice(0, 12)
      .map(({ id, name }) => ({ id, name }));
    const recent = [...this.workbenchTrayApps]
      .sort(compareUpdatedDesc)
      .slice(0, 8)
      .map(({ id, name }) => ({ id, name }));
    return { pinned, recent };
  }

  openWorkbenchFromTray(target: { appId?: string; create?: boolean }): void {
    this.activateMainWindow();
    void this.requestNavigation({
      destination: 'workbench',
      ...(target.create ? { create: true } : {}),
      ...(target.appId ? { appId: target.appId } : {}),
    }).catch(() => undefined);
  }

  private async resolveWorkbenchAppName(appId: string): Promise<string | undefined> {
    const cached = this.workbenchAppNames.get(appId);
    if (cached) return cached;
    if (this.stopping) return undefined;
    try {
      const snapshot = await this.workbenchRuntime.call({ type: 'snapshot' });
      this.cacheWorkbenchAppNames(snapshot);
      return this.workbenchAppNames.get(appId);
    } catch {
      return undefined;
    }
  }

  async setLanguagePreference(preference: SeedLanguagePreference) {
    await this.store.setLanguagePreference(preference);
    const locale = resolveSeedLocale(preference);
    this.sandboxHost.setLocale(locale);
    this.agentRuntime.configureLocale(locale);
    this.languagePreferenceChanged(preference);
    this.updatePluginViewAppearance();
    this.configureWorker();
    await this.publishSnapshot();
  }

  async setThemePreference(preference: SeedThemePreference) {
    await this.store.setThemePreference(preference);
    this.updatePluginViewAppearance();
    await this.publishSnapshot();
  }

  async setThemeBinding(
    target: SeedThemeBindingTarget,
    selection: SeedThemeSelection,
    switchAppearance?: 'light' | 'dark',
  ) {
    const next = this.store.themeBindings();
    if (selection === null) {
      if (target === 'light' || target === 'both') next.light = null;
      if (target === 'dark' || target === 'both') next.dark = null;
      await this.store.setThemeBindings(next);
      if (switchAppearance) {
        await this.store.setThemePreference(switchAppearance);
        this.updatePluginViewAppearance();
      }
      await this.publishSnapshot();
      return;
    }

    const plugin = this.installedPlugins.find((item) => item.id === selection.pluginId);
    if (
      !plugin ||
      plugin.status !== 'ready' ||
      !plugin.enabled ||
      plugin.kind !== 'theme' ||
      (plugin.source !== 'development' && !this.pluginIsAuthorized(plugin.id))
    ) {
      throw new Error('所选主题包当前不可用。');
    }
    const variant = plugin.themes?.find((item) => item.id === selection.themeId);
    if (!variant) throw new Error('未找到对应的主题款式。');
    if ((variant.scope ?? 'app') !== 'app') {
      throw new Error('工作台专用主题请在工作台内选用。');
    }

    if (target === 'both') {
      if (!variant.modes.length) throw new Error('主题款式未声明适用的外观模式。');
      if (variant.modes.includes('light')) next.light = { ...selection };
      if (variant.modes.includes('dark')) next.dark = { ...selection };
    } else if (target === 'light') {
      if (!variant.modes.includes('light')) throw new Error('该主题款式不支持浅色外观。');
      next.light = { ...selection };
    } else {
      if (!variant.modes.includes('dark')) throw new Error('该主题款式不支持深色外观。');
      next.dark = { ...selection };
    }

    await this.store.setThemeBindings(next);
    if (switchAppearance) {
      await this.store.setThemePreference(switchAppearance);
      this.updatePluginViewAppearance();
    }
    await this.publishSnapshot();
  }

  async resetThemes() {
    await this.store.setThemeBindings({ light: null, dark: null });
    await this.publishSnapshot();
  }

  private async withPluginConfigurationWrite<T>(pluginId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.pluginConfigurationWrites.get(pluginId) || Promise.resolve();
    const pending = previous.catch(() => undefined).then(work);
    this.pluginConfigurationWrites.set(pluginId, pending);
    try {
      return await pending;
    } finally {
      if (this.pluginConfigurationWrites.get(pluginId) === pending) this.pluginConfigurationWrites.delete(pluginId);
    }
  }

  async checkForUpdates() {
    await this.currentDistribution(true);
    return await this.updater.check();
  }

  async downloadUpdate() {
    return await this.updater.download();
  }

  installUpdate() {
    return this.updater.install();
  }

  private syncPreventSystemSleep() {
    const audioState = this.audioService?.snapshot().state ?? 'idle';
    const shouldBlock = shouldBlockSystemSleep(
      this.store.preventSystemSleep(),
      this.activeTasks?.size ?? 0,
      audioState,
      this.activeAgentRuns?.size ?? 0,
    );
    if (shouldBlock) {
      if (this.powerSaveBlockerId === null || !powerSaveBlocker.isStarted(this.powerSaveBlockerId)) {
        this.powerSaveBlockerId = powerSaveBlocker.start('prevent-app-suspension');
      }
      return;
    }
    if (this.powerSaveBlockerId !== null && powerSaveBlocker.isStarted(this.powerSaveBlockerId))
      powerSaveBlocker.stop(this.powerSaveBlockerId);
    this.powerSaveBlockerId = null;
  }

  async clearAudit() {
    await this.store.clearAudit();
    await this.publishSnapshot();
  }

  queryAudit(input: AuditQueryInput) {
    return this.store.queryAudit(input);
  }

  async queryUsage() {
    const local = await this.store.queryUsage();
    if (!this.user) {
      return { ...local, source: 'local' as const };
    }
    if (this.isEnterpriseCloudMode()) {
      const tzOffsetMinutes = new Date().getTimezoneOffset();
      const orgName = this.resolveActiveOrganization()?.name;
      try {
        const res = (await this.invokeEnterpriseCloudMethod(
          'get_ai_usage_summary',
          { days: local.retentionDays, tz_offset_minutes: tzOffsetMinutes },
          '当前组织 Edge 暂未启用 AI 用量统计接口。',
        )) as {
          summary?: {
            retention_days?: number;
            organization_name?: string;
            totals?: {
              cost_cny?: number;
              call_count?: number;
              prompt_tokens?: number;
              completion_tokens?: number;
              cached_tokens?: number;
              reasoning_tokens?: number;
            };
            days?: Array<{ date: string; cost_cny?: number; call_count?: number }>;
            by_product?: Array<{
              billing_product_id: string;
              call_count?: number;
              cost_cny?: number;
              prompt_tokens?: number;
              completion_tokens?: number;
            }>;
            by_model?: Array<{
              model_id: string;
              billing_product_id: string;
              call_count?: number;
              cost_cny?: number;
              prompt_tokens?: number;
              completion_tokens?: number;
              cached_tokens?: number;
            }>;
          };
        };
        const edge = res?.summary;
        return {
          retentionDays: Number(edge?.retention_days) || local.retentionDays,
          days: (edge?.days ?? []).map((d) => ({
            date: String(d.date),
            creditsCharged: Number(d.cost_cny ?? 0) || 0,
            paidCallCount: Number(d.call_count ?? 0) || 0,
          })),
          plugins: [],
          source: 'edge' as const,
          billingUnit: 'cny' as const,
          currency: 'CNY' as const,
          ...(orgName || edge?.organization_name
            ? { organizationName: orgName || edge?.organization_name }
            : {}),
          byProduct: (edge?.by_product ?? []).map((p) => ({
            billingProductId: String(p.billing_product_id),
            callCount: Number(p.call_count ?? 0) || 0,
            creditsCharged: Number(p.cost_cny ?? 0) || 0,
            promptTokens: Number(p.prompt_tokens ?? 0) || 0,
            completionTokens: Number(p.completion_tokens ?? 0) || 0,
          })),
          byModel: (edge?.by_model ?? []).map((m) => ({
            modelId: String(m.model_id),
            billingProductId: String(m.billing_product_id),
            callCount: Number(m.call_count ?? 0) || 0,
            creditsCharged: Number(m.cost_cny ?? 0) || 0,
            promptTokens: Number(m.prompt_tokens ?? 0) || 0,
            completionTokens: Number(m.completion_tokens ?? 0) || 0,
            cachedTokens: Number(m.cached_tokens ?? 0) || 0,
          })),
          totals: {
            creditsCharged: Number(edge?.totals?.cost_cny ?? 0) || 0,
            paidCallCount: Number(edge?.totals?.call_count ?? 0) || 0,
            promptTokens: Number(edge?.totals?.prompt_tokens ?? 0) || 0,
            completionTokens: Number(edge?.totals?.completion_tokens ?? 0) || 0,
            cachedTokens: Number(edge?.totals?.cached_tokens ?? 0) || 0,
            reasoningTokens: Number(edge?.totals?.reasoning_tokens ?? 0) || 0,
          },
        };
      } catch {
        return {
          retentionDays: local.retentionDays,
          days: [],
          plugins: [],
          source: 'edge' as const,
          billingUnit: 'cny' as const,
          currency: 'CNY' as const,
          ...(orgName ? { organizationName: orgName } : {}),
          byProduct: [],
          byModel: [],
          totals: {
            creditsCharged: 0,
            paidCallCount: 0,
            promptTokens: 0,
            completionTokens: 0,
            cachedTokens: 0,
            reasoningTokens: 0,
          },
        };
      }
    }
    try {
      const cloud = await this.creditBilling.usageSummary({
        days: local.retentionDays,
        tzOffsetMinutes: new Date().getTimezoneOffset(),
      });
      return {
        retentionDays: cloud.retentionDays,
        days: cloud.days,
        plugins: local.plugins,
        source: 'cloud' as const,
        billingUnit: 'credits' as const,
        byProduct: cloud.byProduct,
        byModel: cloud.byModel,
        totals: cloud.totals,
      };
    } catch {
      return { ...local, source: 'local' as const };
    }
  }

  async queryUsageRecords(input: { product?: string; modelId?: string; cursor?: string; pageSize?: number } = {}) {
    if (!this.user) {
      return { items: [], nextCursor: null, unavailable: true };
    }
    if (this.isEnterpriseCloudMode()) {
      try {
        const res = (await this.invokeEnterpriseCloudMethod(
          'get_ai_usage_records',
          {
            ...(input.product ? { product: input.product } : {}),
            ...(input.modelId ? { model_id: input.modelId } : {}),
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.pageSize ? { page_size: input.pageSize } : {}),
          },
          '当前组织 Edge 暂未启用 AI 用量明细接口。',
        )) as {
          items?: Array<{
            id: string;
            created_at: string;
            billing_product_id: string;
            provider_name?: string | null;
            model_id?: string | null;
            method?: string;
            cost_cny?: number;
            prompt_tokens?: number | null;
            completion_tokens?: number | null;
            reasoning_tokens?: number | null;
            cached_tokens?: number | null;
            duration_ms?: number | null;
          }>;
          next_cursor?: string | null;
        };
        const items = (res?.items ?? []).map((item) => ({
          id: String(item.id),
          createdAt: String(item.created_at),
          billingProductId: item.billing_product_id ? String(item.billing_product_id) : null,
          pluginId: item.provider_name || 'com.motusai.seed.edge',
          capabilityId: String(item.billing_product_id || ''),
          method: String(item.method || ''),
          modelId: item.model_id ? String(item.model_id) : null,
          providerName: item.provider_name ? String(item.provider_name) : null,
          billingUnit: 'cny' as const,
          chargedAmount: Number(item.cost_cny ?? 0) || 0,
          promptTokens: item.prompt_tokens ?? null,
          completionTokens: item.completion_tokens ?? null,
          reasoningTokens: item.reasoning_tokens ?? null,
          cachedTokens: item.cached_tokens ?? null,
          durationMs: item.duration_ms ?? null,
        }));
        return {
          items,
          nextCursor: typeof res?.next_cursor === 'string' ? res.next_cursor : null,
        };
      } catch {
        return { items: [], nextCursor: null, unavailable: true };
      }
    }
    try {
      return await this.creditBilling.usageRecords(input);
    } catch {
      return { items: [], nextCursor: null, unavailable: true };
    }
  }

  async readProfile(): Promise<TerminalUserProfile> {
    return this.requestProfile(readCloudUser);
  }

  async updateProfile(input: UpdateProfileInput): Promise<TerminalUserProfile> {
    return this.requestProfile((distribution, accessToken) => updateCloudUser(distribution, accessToken, input));
  }

  private async requestProfile(
    request: (distribution: SeedDistribution, accessToken: string) => Promise<TerminalUserProfile>,
  ) {
    const distribution = await this.currentDistribution();
    const accessToken = await this.cloudAccessToken();
    let user: TerminalUserProfile;
    try {
      user = await request(distribution, accessToken);
    } catch (error) {
      if (!cloudSessionWasRejected(error)) throw error;
      user = await request(distribution, await this.cloudAccessToken(accessToken));
    }
    await this.rememberProfile(user);
    return user;
  }

  private async rememberProfile(user: TerminalUserProfile) {
    const session = this.store.cloudSession();
    if (!session || session.user.id !== user.id) throw new Error('登录会话已改变。');
    if (
      session.user.displayName === user.displayName &&
      session.user.username === user.username &&
      session.user.avatarDataUrl === user.avatarDataUrl &&
      session.user.role === user.role
    )
      return;
    await this.store.setCloudSession({ ...session, user });
    this.user = user;
    await this.publishSnapshot();
  }

  private async collectDiagnosticArchiveInputs(input: TerminalLogUploadRange) {
    const endAt = new Date().toISOString();
    const startAt = new Date(Date.now() - input.days * 24 * 60 * 60 * 1_000).toISOString();
    const activity = await this.store.auditForDiagnostics(startAt, endAt);
    const includeLatestRecording = input.includeLatestRecording !== false;
    const userDataPath = app.getPath('userData');
    return {
      appName: buildConfig.appName,
      appVersion: app.getVersion(),
      platform: process.platform,
      entries: activity.entries,
      entryCount: activity.count,
      featureFlags: this.user ? this.featureFlags.snapshot() : {},
      plugins: this.installedPlugins.map((plugin) => ({
        package_id: plugin.id,
        version: plugin.version,
        runtime_kind: plugin.runtimeKind,
        enabled: plugin.enabled,
        status: plugin.status,
        capabilities: plugin.capabilities.map((capability) => capability.id),
      })),
      crashDumpDirectory: app.getPath('crashDumps'),
      includeLatestRecording,
      latestRecordingDirectory: includeLatestRecording ? join(userDataPath, 'recordings', 'latest') : undefined,
      pluginDataDirectory: join(userDataPath, 'plugin-data'),
      agentRuntimeSessionsDirectory: join(userDataPath, 'agent-runtime', 'sessions'),
      startAt,
      endAt,
    };
  }

  async uploadLogs(input: TerminalLogUploadRange) {
    if (this.logUploadAbortController) throw new Error('已有诊断包正在上传。');
    const accessToken = await this.cloudAccessToken();
    if (!this.user) throw new Error('请先登录 MotusAI Cloud 账号后再上传诊断包。');
    const abortController = new AbortController();
    this.logUploadAbortController = abortController;
    try {
      const collected = await this.collectDiagnosticArchiveInputs(input);
      const result = await this.logUploader.upload(
        {
          ...collected,
          cloudUrl: this.seedCloudUrl,
          accessToken,
          getAccessToken: (rejectedToken) => this.cloudAccessToken(rejectedToken),
          accountId: this.user.id,
          workDirectory: join(app.getPath('userData'), 'diagnostic-uploads'),
          days: input.days,
        },
        {
          signal: abortController.signal,
          onProgress: (progress) => {
            this.logUploadPhase = progress.phase;
            this.emit({ type: 'logs.upload.progress', progress });
          },
        },
      );
      await this.store.auditSystem('logs.upload', 'allowed', `诊断包已上传：${result.uploadId}`, 'write');
      await this.publishSnapshot();
      return result;
    } catch (error) {
      if (abortController.signal.aborted) {
        await this.store.auditSystem('logs.upload', 'denied', '诊断包上传已取消。', 'write');
        await this.publishSnapshot();
        return false;
      }
      const message = error instanceof Error ? error.message : String(error);
      await this.store.auditSystem('logs.upload', 'failed', `诊断包上传失败：${message}`, 'write');
      await this.publishSnapshot();
      throw error;
    } finally {
      if (this.logUploadAbortController === abortController) {
        this.logUploadAbortController = null;
        this.logUploadPhase = null;
        this.emit({ type: 'logs.upload.progress', progress: null });
      }
    }
  }

  async exportLogs(input: TerminalLogUploadRange) {
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
    const defaultName = `motusai-seed-diagnostics-${stamp}.zip`;
    const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const saveOptions: Electron.SaveDialogOptions = {
      title: '导出本地诊断包',
      defaultPath: defaultName,
      filters: [{ name: 'Diagnostic Archive', extensions: ['zip'] }],
    };
    const chosen = win ? await dialog.showSaveDialog(win, saveOptions) : await dialog.showSaveDialog(saveOptions);
    if (chosen.canceled || !chosen.filePath) return false;
    const targetPath = chosen.filePath.toLowerCase().endsWith('.zip') ? chosen.filePath : `${chosen.filePath}.zip`;
    const workParent = join(app.getPath('userData'), 'diagnostic-uploads');
    await mkdir(workParent, { recursive: true, mode: 0o700 });
    const collected = await this.collectDiagnosticArchiveInputs(input);
    const archive = await createCloudDiagnosticArchive(collected, workParent);
    try {
      await copyFile(archive.path, targetPath);
      await this.store.auditSystem('logs.export', 'allowed', `本地诊断包已导出：${targetPath}`, 'write');
      await this.publishSnapshot();
      return { filePath: targetPath, fileSize: archive.fileSize };
    } finally {
      await rm(archive.directory, { recursive: true, force: true });
    }
  }

  async cancelLogUpload() {
    if (!this.logUploadAbortController) return false;
    if (this.logUploadPhase === 'completing' || this.logUploadPhase === 'completed')
      throw new Error('诊断包正在服务端完成合并，当前无法取消。');
    this.logUploadAbortController.abort();
    return true;
  }

  private trustedCatalogUrl(value: string) {
    const marketUrl = this.distribution?.market_url;
    if (!marketUrl) throw new Error('客户端尚未配置插件市场。');
    const url = new URL(value, marketUrl);
    if (url.origin !== new URL(marketUrl).origin || url.username || url.password) {
      throw new Error('Seed Cloud 返回了不受信任的插件资源地址。');
    }
    return url.toString();
  }

  private async privateCatalogIcon(value: string, accessToken: string): Promise<string | undefined> {
    const response = await fetch(this.trustedCatalogUrl(value), {
      headers: { Accept: 'image/*', Authorization: `Bearer ${accessToken}` },
      redirect: 'error',
    });
    if (!response.ok) return undefined;
    const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim();
    if (!contentType || !['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(contentType))
      return undefined;
    const maximum = 256 * 1024;
    if (Number(response.headers.get('content-length') || 0) > maximum || !response.body) return undefined;
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let size = 0;
    while (true) {
      const item = await reader.read();
      if (item.done) break;
      size += item.value.length;
      if (size > maximum) {
        await reader.cancel();
        return undefined;
      }
      chunks.push(Buffer.from(item.value));
    }
    if (!size) return undefined;
    const bytes = Buffer.concat(chunks);
    return `data:${contentType};base64,${bytes.toString('base64')}`;
  }

  private async cloudAccessToken(rejectedToken?: string): Promise<string> {
    const session = this.store.cloudSession();
    if (!session) throw new Error('请先登录 MotusAI Cloud 账号。');
    if (rejectedToken && session.accessToken !== rejectedToken) return session.accessToken;
    if (this.cloudRefreshPromise) return this.cloudRefreshPromise;
    if (!rejectedToken && Date.parse(session.accessExpiresAt) > Date.now() + 30_000) return session.accessToken;
    const refresh = this.refreshCloudAccessToken(session);
    this.cloudRefreshPromise = refresh;
    try {
      return await refresh;
    } finally {
      if (this.cloudRefreshPromise === refresh) this.cloudRefreshPromise = null;
    }
  }

  private accountDisabledMessage(serverMessage?: string): string {
    const trimmed = typeof serverMessage === 'string' ? serverMessage.trim() : '';
    if (trimmed) return trimmed;
    const locale = resolveSeedLocale(this.store.languagePreference());
    return locale === 'en-US'
      ? 'Your account access has been suspended. Please contact our support team if you need assistance.'
      : '您的账号访问权限已暂停，如有疑问请联系支持团队。';
  }

  private async refreshCloudAccessToken(session: NonNullable<ReturnType<SeedStore['cloudSession']>>): Promise<string> {
    try {
      const refreshed = await refreshCloudCredential(
        await this.currentDistribution(false, { anonymous: true }),
        session.refreshToken,
        session.user,
      );
      if (this.store.cloudSession()?.refreshToken !== session.refreshToken) throw new Error('登录会话已改变。');
      await this.store.setCloudSession(refreshed);
      this.pendingRevokedReason = null;
      this.user = refreshed.user;
      this.authStatus = { status: 'signed_in' };
      return refreshed.accessToken;
    } catch (error) {
      if (cloudSessionWasRejected(error) && this.store.cloudSession()?.refreshToken === session.refreshToken) {
        const disabledByServer = error instanceof CloudAuthHttpError && error.code === 'account_disabled';
        const isAccountDisabled = disabledByServer || this.pendingRevokedReason === 'account_disabled';
        this.pendingRevokedReason = null;
        await this.store.clearCloudSession();
        this.bumpCloudSessionGeneration();
        this.user = undefined;
        this.modelCatalogCoordinator?.reset();
        this.edgeModelProviders?.clear();
        this.cloudResources.reset();
        this.announcements.clear();
        await this.featureFlags.clear();
        this.errorTelemetry.clear();
        this.authStatus = isAccountDisabled
          ? {
              status: 'error',
              error: this.accountDisabledMessage(disabledByServer ? error.message : undefined),
            }
          : { status: 'signed_out' };
        this.entitlementsConfirmed = false;
        this.entitlementsLoadedScopeKey = null;
        await this.clearPluginEntitlements();
        void this.currentDistribution(true, { anonymous: true }).catch(() => undefined);
        await this.publishSnapshot();
      }
      throw error;
    }
  }

  private async clearPluginEntitlements() {
    const hadState =
      this.entitlementsConfirmed ||
      this.authorizedInstalledPluginIds.size > 0 ||
      this.pluginManagedEntitlements.size > 0 ||
      this.remotePluginCatalog.some((plugin) => plugin.visibility === 'organization');
    this.entitlementsConfirmed = false;
    if (!hadState) return;
    this.authorizedInstalledPluginIds.clear();
    this.pluginManagedEntitlements.clear();
    this.appliedManagedSignatures.clear();
    this.entitlementsLoadedScopeKey = null;
    this.debugCatalogOrganizations = [];
    this.debugCatalogOrganizationsLoaded = false;
    this.activeOrganizationId = null;
    this.userOwnOrganizationId = null;
    this.userOwnOrganizationProbedForUserId = null;
    await this.syncWorkbenchScope();
    this.remotePluginCatalog = this.remotePluginCatalog.filter((plugin) => plugin.visibility === 'public');
    for (const [id, plugin] of this.verifiedCatalogPlugins) {
      if (plugin.visibility === 'organization') this.verifiedCatalogPlugins.delete(id);
    }
    await this.reloadPlugins();
    await this.publishSnapshot();
  }

  private pluginIsAuthorized(pluginId: string): boolean {
    if (isBuiltinCapabilityPlugin(pluginId)) return true;
    return (
      this.installedPlugins.some((plugin) => plugin.id === pluginId && plugin.source === 'development') ||
      (Boolean(this.entitlementsConfirmed) && this.authorizedInstalledPluginIds.has(pluginId))
    );
  }

  private async refreshInstalledEntitlements() {
    const initial = this.installedPluginsStatus !== 'ready' || !this.entitlementsConfirmed;
    if (this.installedPluginsStatus !== 'ready') {
      this.installedPluginsStatus = 'loading';
      await this.publishSnapshot();
    }
    try {
      const committed = await this.readInstalledEntitlements();
      if (committed === false) return;
      this.installedPluginsStatus = 'ready';
      if (initial && this.pluginCatalogStatus === 'ready') this.updatePluginsAfterStartup();
    } catch (error) {
      // Preserve an already-loaded list during a failed routine renewal.
      if (this.installedPluginsStatus !== 'ready') this.installedPluginsStatus = 'error';
      throw error;
    } finally {
      await this.publishSnapshot();
    }
  }

  private async fetchEntitlementsRaw(
    marketUrl: string,
    accessToken: string,
    pluginIds: string[],
    debugOrgId?: string | null,
  ) {
    const endpoint = new URL(marketUrl);
    endpoint.pathname = endpoint.pathname.replace(/\/plugins$/, '/entitlements');
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        plugin_ids: pluginIds,
        include_managed_config: true,
        ...(debugOrgId ? { debug_org_id: debugOrgId } : {}),
      }),
      redirect: 'error',
    });
    if (!response.ok) throw new Error(`无法确认插件使用权限（${response.status}）。`);
    return entitlementResponseSchema.parse(await response.json());
  }

  private async runLegacyOrgPluginMigrations(
    installed: SeedInstalledPlugin[],
    primaryOrgIdByPackageId: ReadonlyMap<string, string>,
  ): Promise<boolean> {
    let migratedAny = false;
    if (
      typeof this.pluginInstaller.migrateLegacyPluginId === 'function' &&
      typeof this.store.legacyOrgPluginMigratedAt === 'function' &&
      typeof this.store.pluginConfigurationEntries === 'function'
    ) {
      const inFlight = (this.legacyOrgMigrationsInFlight ??= new Map());
      const userDataPath = this.pluginInstaller.root ? dirname(this.pluginInstaller.root) : app.getPath('userData');
      for (const plugin of installed) {
        if (parseOrgPluginInstanceId(plugin.id)) continue;
        const primaryOrgId = primaryOrgIdByPackageId.get(plugin.id);
        if (!primaryOrgId) continue;
        const targetId = formatOrgPluginInstanceId(plugin.id, primaryOrgId);
        try {
          let work = inFlight.get(plugin.id);
          if (!work) {
            work = migrateLegacyOrgPlugin({
              userDataPath,
              legacyId: plugin.id,
              targetId,
              installer: this.pluginInstaller,
              store: this.store,
            }).finally(() => {
              if (inFlight.get(plugin.id) === work) {
                inFlight.delete(plugin.id);
              }
            });
            inFlight.set(plugin.id, work);
          }
          const migrated = await work;
          if (migrated.migrated) migratedAny = true;
        } catch (error) {
          console.warn(`[plugin-migration] Failed migrating legacy org plugin ${plugin.id} -> ${targetId}:`, error);
        }
      }
    }
    return migratedAny;
  }

  private async runLegacyWorkbenchOrgMigration(targetOrgId: string | null): Promise<void> {
    if (!targetOrgId || typeof this.store.legacyWorkbenchOrgMigratedAt !== 'function') return;
    if (!this.pluginInstaller?.root && typeof app?.getPath !== 'function') return;
    const userDataPath = this.pluginInstaller?.root ? dirname(this.pluginInstaller.root) : app.getPath('userData');
    try {
      if (!this.legacyWorkbenchMigrationInFlight) {
        this.legacyWorkbenchMigrationInFlight = migrateLegacyWorkbenchesToOrg({
          userDataPath,
          organizationId: targetOrgId,
          store: this.store,
        }).finally(() => {
          this.legacyWorkbenchMigrationInFlight = null;
        });
      }
      await this.legacyWorkbenchMigrationInFlight;
    } catch (error) {
      console.warn(`[workbench-migration] Failed migrating legacy workbenches to org ${targetOrgId}:`, error);
    }
  }

  private async resolveStaffActiveOrganizationBeforeCatalog(
    options?: { organizationsLoaded?: boolean },
  ): Promise<{ orgChanged: boolean }> {
    if (!this.isPlatformStaff() || !this.user) return { orgChanged: false };
    const sessionUserId = this.user.id;
    const sessionGeneration = this.currentCloudSessionGeneration();
    const distribution = await this.currentDistribution();
    if (!this.isSameCloudSession(sessionUserId, sessionGeneration)) return { orgChanged: false };
    const availableOrgs = this.debugCatalogOrganizations ?? [];
    const savedRaw =
      typeof this.store.activeOrganizationId === 'function'
        ? this.store.activeOrganizationId(sessionUserId)
        : null;
    if (options?.organizationsLoaded === false) {
      // Never wipe a known or saved activeOrganizationId when /debug-organizations fails,
      // otherwise subsequent staff catalog/entitlement requests omit debug_org_id and leak all orgs.
      if (this.activeOrganizationId) return { orgChanged: false };
      if (savedRaw) {
        this.activeOrganizationId = savedRaw;
        await this.syncWorkbenchScope();
        return { orgChanged: true };
      }
      if (availableOrgs.length === 0) return { orgChanged: false };
    }
    const availableIds = new Set(availableOrgs.map((org) => org.id));
    const savedOrgId = savedRaw && availableIds.has(savedRaw) ? savedRaw : null;

    const hasExplicitMembershipInfo = availableOrgs.some((org) => typeof org.isMember === 'boolean');
    const memberOrgs = availableOrgs.filter((org) => org.isMember === true);
    const memberOrgIds = new Set(memberOrgs.map((org) => org.id));

    const installed = await this.pluginInstaller.listInstalled().catch(() => [] as SeedInstalledPlugin[]);
    const hasUnmigratedBarePlugin =
      typeof this.store.legacyOrgPluginMigratedAt === 'function' &&
      installed.some((plugin) => !parseOrgPluginInstanceId(plugin.id));
    const workbenchMigratedAt =
      typeof this.store.legacyWorkbenchOrgMigratedAt === 'function'
        ? await this.store.legacyWorkbenchOrgMigratedAt().catch(() => 'checked')
        : 'skipped';

    if (hasExplicitMembershipInfo && memberOrgs.length === 0) {
      // Zero-org staff must never migrate unscoped legacy workbenches/plugins into a client organization.
      this.userOwnOrganizationId = null;
      this.userOwnOrganizationProbedForUserId = sessionUserId;
    } else {
      const needsOwnOrgProbe =
        this.userOwnOrganizationProbedForUserId !== sessionUserId &&
        (!savedOrgId || hasUnmigratedBarePlugin || !workbenchMigratedAt);

      if (needsOwnOrgProbe && distribution.market_url) {
        try {
          const accessToken = await this.cloudAccessToken();
          const requestIds = Array.from(new Set(installed.map((plugin) => basePackageIdOf(plugin.id))));
          const probeResult = await this.fetchEntitlementsRaw(distribution.market_url, accessToken, requestIds);
          if (!this.isSameCloudSession(sessionUserId, sessionGeneration)) return { orgChanged: false };
          const connectorBaseIds = new Set<string>();
          for (const plugin of this.runtimePlugins ?? []) {
            const caps = this.pluginCapabilityCatalog?.capabilities?.(plugin) ?? [];
            if (caps.some((cap) => cap.id === 'workbench_cloud')) {
              connectorBaseIds.add(basePackageIdOf(plugin.package_id));
            }
          }
          if (typeof this.findEnterpriseConnectorPlugins === 'function') {
            try {
              for (const plugin of this.findEnterpriseConnectorPlugins('workbench_cloud') ?? []) {
                connectorBaseIds.add(basePackageIdOf(plugin.package_id));
              }
            } catch {
              // Ignore stubbed capability lookup errors during cold boot
            }
          }
          const primaryOrgIdByPackageId = new Map<string, string>();
          let workbenchCloudOrgId: string | null = null;
          let multiGrantOrgId: string | null = null;
          let firstOwnOrgId: string | null = null;
          for (const item of probeResult.items) {
            if (item.visibility !== 'organization' || !item.authorized) continue;
            const grants = item.organization_grants?.length
              ? item.organization_grants
              : item.managed_config
                ? [{ organization: item.organization, managed_config: item.managed_config }]
                : [];
            const matchedGrant = hasExplicitMembershipInfo
              ? grants.find((grant) => memberOrgIds.has(grant.managed_config.organization_id))
              : grants[0];
            const grantOrgId =
              matchedGrant?.managed_config.organization_id ??
              (!hasExplicitMembershipInfo ? (item.organization?.id ?? null) : null);
            if (!grantOrgId) continue;
            if (!workbenchCloudOrgId && connectorBaseIds.has(item.plugin_id)) {
              workbenchCloudOrgId = grantOrgId;
            }
            if (!multiGrantOrgId && (item.organization_grants?.length ?? 0) > 1) {
              multiGrantOrgId = grantOrgId;
            }
            if (!firstOwnOrgId) firstOwnOrgId = grantOrgId;
            if (!primaryOrgIdByPackageId.has(item.plugin_id)) {
              primaryOrgIdByPackageId.set(item.plugin_id, grantOrgId);
            }
          }
          const resolvedOwnOrgId =
            workbenchCloudOrgId ?? multiGrantOrgId ?? firstOwnOrgId ?? (hasExplicitMembershipInfo ? (memberOrgs[0]?.id ?? null) : null);
          this.userOwnOrganizationId = resolvedOwnOrgId;
          this.userOwnOrganizationProbedForUserId = sessionUserId;
          if (resolvedOwnOrgId) {
            await this.runLegacyOrgPluginMigrations(installed, primaryOrgIdByPackageId);
            await this.runLegacyWorkbenchOrgMigration(resolvedOwnOrgId);
          }
        } catch {
          // Best-effort probe; keep saved/first organization fallback below if offline or transient error.
        }
      }
    }

    if (!this.isSameCloudSession(sessionUserId, sessionGeneration)) return { orgChanged: false };

    const currentIfAvailable =
      this.activeOrganizationId && availableIds.has(this.activeOrganizationId) ? this.activeOrganizationId : null;
    const ownIfAvailable =
      this.userOwnOrganizationId && availableIds.has(this.userOwnOrganizationId) ? this.userOwnOrganizationId : null;
    const nextOrgId = currentIfAvailable ?? savedOrgId ?? ownIfAvailable ?? availableOrgs[0]?.id ?? null;
    const orgChanged = nextOrgId !== (this.activeOrganizationId ?? null);
    this.activeOrganizationId = nextOrgId;
    const resolvedOrgName =
      availableOrgs.find((org) => org.id === nextOrgId)?.name?.trim() || null;
    const savedOrgName =
      typeof this.store.activeOrganizationName === 'function'
        ? this.store.activeOrganizationName(sessionUserId)
        : null;
    if (
      nextOrgId &&
      typeof this.store.setActiveOrganizationId === 'function' &&
      ((!currentIfAvailable && nextOrgId !== savedOrgId) ||
        (nextOrgId === savedOrgId && Boolean(resolvedOrgName) && resolvedOrgName !== savedOrgName))
    ) {
      await this.store.setActiveOrganizationId(sessionUserId, nextOrgId, resolvedOrgName);
    }
    if (orgChanged) {
      await this.syncWorkbenchScope();
    }
    return { orgChanged };
  }

  private async readInstalledEntitlements(): Promise<boolean> {
    const seq = (this.entitlementsRefreshSequence ?? 0) + 1;
    this.entitlementsRefreshSequence = seq;
    const distribution = await this.currentDistribution();
    if (!distribution.market_url || !this.user) {
      await this.clearPluginEntitlements();
      return false;
    }
    const sessionUserId = this.user.id;
    const sessionGeneration = this.currentCloudSessionGeneration();
    if (this.isPlatformStaff() && !this.activeOrganizationId && !this.debugCatalogOrganizationsLoaded) {
      await this.ensureStaffActiveOrganizationBeforeEntitlements();
      if (
        (this.entitlementsRefreshSequence ?? 0) !== seq ||
        !this.isSameCloudSession(sessionUserId, sessionGeneration)
      ) {
        return false;
      }
      if (this.isPlatformStaff() && !this.activeOrganizationId && !this.debugCatalogOrganizationsLoaded) {
        throw new Error('无法读取可用组织列表，暂不能确认插件使用权限。');
      }
    }
    const installed = await this.pluginInstaller.listInstalled();
    const devEntries = this.developmentPlugins
      ? await this.developmentPlugins.refresh().catch(() => [])
      : [];
    const devBaseIdSet = new Set(devEntries.map((entry) => basePackageIdOf(entry.installed.id)));
    for (const plugin of this.installedPlugins ?? []) {
      if (plugin.source === 'development') devBaseIdSet.add(basePackageIdOf(plugin.id));
    }
    const requestPluginIds = Array.from(
      new Set([...installed.map((plugin) => basePackageIdOf(plugin.id)), ...devBaseIdSet]),
    );
    const isStaff = this.isPlatformStaff();
    const staffDebugOrgId = isStaff ? (this.activeOrganizationId ?? null) : null;
    const isStale = () =>
      (this.entitlementsRefreshSequence ?? 0) !== seq ||
      !this.isSameCloudSession(sessionUserId, sessionGeneration) ||
      this.isPlatformStaff() !== isStaff ||
      (isStaff && (this.activeOrganizationId ?? null) !== staffDebugOrgId);
    if (isStale()) return false;
    const accessToken = await this.cloudAccessToken();
    const result = await this.fetchEntitlementsRaw(
      distribution.market_url,
      accessToken,
      requestPluginIds,
      staffDebugOrgId,
    );
    if (isStale()) return false;
    const previousSignatures = new Map(
      [...(this.pluginManagedEntitlements?.entries() ?? [])].map(([id, entry]) => [id, entry.signature]),
    );
    const nextAuthorized = new Set<string>();
    const expandedEntitlements: Array<{
      plugin_id: string;
      visibility: 'public' | 'organization';
      authorized: boolean;
      managed_config?: { organization_id: string; revision: string };
    }> = [];
    const nextManaged = new Map<string, CachedManagedEntitlement>();
    const primaryOrgIdByPackageId = new Map<string, string>();
    let detectedNonStaffOrgId: string | null = null;
    let detectedNonStaffOrgName: string | null = null;
    for (const item of result.items) {
      if (item.visibility === 'public') {
        expandedEntitlements.push({
          plugin_id: item.plugin_id,
          visibility: 'public',
          authorized: item.authorized,
        });
        if (item.authorized) nextAuthorized.add(item.plugin_id);
        continue;
      }
      if (!item.authorized) {
        expandedEntitlements.push({
          plugin_id: item.plugin_id,
          visibility: 'organization',
          authorized: false,
        });
        continue;
      }
      const grants = item.organization_grants?.length
        ? item.organization_grants
        : item.managed_config
          ? [
              {
                organization: item.organization ?? {
                  id: item.managed_config.organization_id,
                  name: item.managed_config.organization_name,
                },
                ...(item.branding ? { branding: item.branding } : {}),
                managed_config: item.managed_config,
              },
            ]
          : [];
      for (const grant of grants) {
        if (staffDebugOrgId && grant.managed_config.organization_id !== staffDebugOrgId) continue;
        if (!isStaff && !detectedNonStaffOrgId) {
          detectedNonStaffOrgId = grant.managed_config.organization_id;
          detectedNonStaffOrgName =
            grant.managed_config.organization_name?.trim() ||
            grant.organization?.name?.trim() ||
            null;
        }
        const instanceId = formatOrgPluginInstanceId(item.plugin_id, grant.managed_config.organization_id);
        if (!primaryOrgIdByPackageId.has(item.plugin_id)) {
          primaryOrgIdByPackageId.set(item.plugin_id, grant.managed_config.organization_id);
        }
        nextAuthorized.add(instanceId);
        expandedEntitlements.push({
          plugin_id: instanceId,
          visibility: 'organization',
          authorized: true,
          managed_config: {
            organization_id: grant.managed_config.organization_id,
            revision: grant.managed_config.revision,
          },
        });
        const previous = this.pluginManagedEntitlements?.get(instanceId);
        const nextIconUrl = grant.branding?.icon_url ? this.trustedCatalogUrl(grant.branding.icon_url) : undefined;
        const nextIconDarkUrl = grant.branding?.icon_dark_url
          ? this.trustedCatalogUrl(grant.branding.icon_dark_url)
          : undefined;
        const iconDataUrl = nextIconUrl
          ? previous?.iconUrl === nextIconUrl && previous.iconDataUrl
            ? previous.iconDataUrl
            : await this.privateCatalogIcon(nextIconUrl, accessToken)
          : undefined;
        const iconDarkDataUrl = nextIconDarkUrl
          ? previous?.iconDarkUrl === nextIconDarkUrl && previous.iconDarkDataUrl
            ? previous.iconDarkDataUrl
            : await this.privateCatalogIcon(nextIconDarkUrl, accessToken)
          : undefined;
        if (isStale()) return false;
        nextManaged.set(instanceId, {
          organizationId: grant.managed_config.organization_id,
          organizationName: grant.managed_config.organization_name,
          revision: grant.managed_config.revision,
          signature: managedConfigSignature(grant.managed_config),
          values: { ...grant.managed_config.values },
          ...(grant.branding?.display_name ? { displayName: grant.branding.display_name } : {}),
          ...(grant.branding?.description ? { description: grant.branding.description } : {}),
          ...(nextIconUrl ? { iconUrl: nextIconUrl } : {}),
          ...(nextIconDarkUrl ? { iconDarkUrl: nextIconDarkUrl } : {}),
          ...(iconDataUrl ? { iconDataUrl } : {}),
          ...(iconDarkDataUrl ? { iconDarkDataUrl } : {}),
        });
      }
    }
    let migratedAny = false;
    if (!isStaff) {
      this.userOwnOrganizationId = detectedNonStaffOrgId;
      const scopeChanged = (this.activeOrganizationId ?? null) !== detectedNonStaffOrgId;
      this.activeOrganizationId = detectedNonStaffOrgId;
      if (typeof this.store.setActiveOrganizationId === 'function') {
        const resolvedOrg = detectedNonStaffOrgId ? this.resolveActiveOrganization() : null;
        const resolvedOrgName =
          detectedNonStaffOrgName ||
          (resolvedOrg && resolvedOrg.name !== resolvedOrg.id ? resolvedOrg.name : null);
        await this.store.setActiveOrganizationId(
          sessionUserId,
          detectedNonStaffOrgId,
          resolvedOrgName,
        );
      }
      migratedAny = await this.runLegacyOrgPluginMigrations(installed, primaryOrgIdByPackageId);
      if (detectedNonStaffOrgId) {
        await this.runLegacyWorkbenchOrgMigration(detectedNonStaffOrgId);
      }
      if (scopeChanged) {
        await this.syncWorkbenchScope();
      }
    } else if (!staffDebugOrgId) {
      migratedAny = await this.runLegacyOrgPluginMigrations(installed, primaryOrgIdByPackageId);
    }
    if (isStale()) return false;
    const effectiveInstalled = migratedAny ? await this.pluginInstaller.listInstalled() : installed;
    if (isStale()) return false;
    const runtimeChanged = entitlementRefreshChangesRuntime(
      effectiveInstalled,
      this.authorizedInstalledPluginIds,
      expandedEntitlements,
      !this.entitlementsConfirmed,
      previousSignatures,
    );
    const activeKnownIds = Array.from(
      new Set([
        ...effectiveInstalled.map((plugin) => plugin.id),
        ...(this.installedPlugins ?? []).map((plugin) => plugin.id),
        ...nextManaged.keys(),
      ]),
    );
    const effectiveManagedChanged = activeKnownIds.some((pluginId) => {
      const prevEffective = this.appliedManagedSignatures?.get(pluginId) ?? '';
      const isDev =
        (this.installedPlugins ?? []).some((plugin) => plugin.id === pluginId && plugin.source === 'development') ||
        devBaseIdSet.has(basePackageIdOf(pluginId));
      const nextEffective =
        this.shouldApplyManagedConfigToPlugin(pluginId, isDev) && nextAuthorized.has(pluginId)
          ? (nextManaged.get(pluginId)?.signature ?? '')
          : '';
      return prevEffective !== nextEffective;
    });
    const shouldReload = migratedAny || runtimeChanged || effectiveManagedChanged;
    await this.pluginInstaller.syncEntitlements(result.items);
    if (isStale()) return false;
    this.authorizedInstalledPluginIds.clear();
    for (const id of nextAuthorized) this.authorizedInstalledPluginIds.add(id);
    this.pluginManagedEntitlements.clear();
    for (const [id, entry] of nextManaged) this.pluginManagedEntitlements.set(id, entry);
    this.entitlementsConfirmed = true;
    this.entitlementsLoadedScopeKey = this.currentEntitlementsScopeKey();
    // A routine renewal must not restart plugins or abort their active Cloud streams.
    if (shouldReload) {
      await this.reloadPlugins();
    }
    return true;
  }

  obsidianPluginStatus(force: boolean) {
    return this.obsidianPlugin.status(force);
  }

  installObsidianPlugin() {
    return this.obsidianPlugin.installAll();
  }

  private refreshObsidianPluginVersion() {
    this.obsidianPlugin.invalidateRelease();
    this.emit({ type: 'obsidian.release.changed' });
  }

  private async handleDistributionEvent(event: SeedDistributionEvent) {
    if (event.dist_id !== buildConfig.distributionId) return;
    if (event.type === 'obsidian.release.changed') {
      this.refreshObsidianPluginVersion();
      return;
    }
    if (event.type === 'feature.flags.changed') {
      await this.featureFlags.refresh();
      return;
    }
    if (event.type === 'announcement.changed') {
      await this.announcements.refresh();
      return;
    }
    if (event.type === 'experience.articles.changed') {
      if (this.user) this.emit({ type: 'experience.articles.changed' });
      return;
    }
    if (event.type === 'plugin.catalog.changed') {
      await this.enqueuePluginCatalogRefresh({ revision: event.revision });
      return;
    }
    const targets =
      process.platform === 'darwin'
        ? [`mac-${process.arch}`, 'mac-universal']
        : process.platform === 'win32'
          ? [`win-${process.arch}`]
          : process.platform === 'linux'
            ? [`linux-${process.arch}`]
            : [];
    if (!targets.includes(event.platform)) return;
    if (event.channel === 'beta' && !this.user) return;
    await this.currentDistribution(true);
    await this.updater.check().catch(() => false);
  }

  private async reconcileDistributionState() {
    this.refreshObsidianPluginVersion();
    if (this.user) this.emit({ type: 'experience.articles.changed' });
    if (this.startupCloudStateInFlight) {
      await this.startupCloudStateInFlight;
      return;
    }
    await this.currentDistribution(true);
    if (this.user)
      await Promise.all([
        this.enqueuePluginCatalogRefresh({ joinInFlight: true }),
        this.announcements.refresh(),
        this.featureFlags.refresh(),
      ]);
    await this.updater.check().catch(() => false);
  }

  private async currentDistribution(force = false, options?: { anonymous?: boolean }) {
    const now = Math.floor(Date.now() / 1000);
    if (force || !this.distribution || this.distribution.exp <= now + 30) {
      let accessToken: string | undefined;
      if (!options?.anonymous) {
        const session = this.store.cloudSession();
        if (session && Date.parse(session.accessExpiresAt) > Date.now() + 30_000) {
          accessToken = session.accessToken;
        } else if (session && this.distribution && Date.parse(session.refreshExpiresAt) > Date.now()) {
          accessToken = await this.cloudAccessToken().catch(() => undefined);
        }
      }
      const discovered = await discoverDistribution(
        fetch,
        buildConfig,
        accessToken ? { accessToken } : undefined,
      );
      const expectedRedirectUri = `${buildConfig.appId}:/oauth/callback`;
      if (discovered.auth.redirect_uri !== expectedRedirectUri) {
        throw new Error('登录回调与当前客户端身份不匹配。');
      }
      if (
        this.distribution &&
        (discovered.auth.client_id !== this.distribution.auth.client_id ||
          discovered.auth.issuer !== this.distribution.auth.issuer)
      ) {
        throw new Error('客户端连接配置已更改，请重新启动应用。');
      }
      this.distribution = discovered;
      this.updater.configure(discovered.update_url);
      this.distributionEvents.configure(discovered.events_url);
    }
    return this.distribution;
  }

  isFeatureEnabled(key: FeatureFlagKey): boolean {
    return Boolean(this.user && this.featureFlags.isEnabled(key));
  }

  async openWebsite() {
    await shell.openExternal(officialWebsiteUrl);
  }

  dismissWhatsNew(version?: string) {
    return this.changelog.dismiss(version);
  }

  readChangelog() {
    return this.changelog.readAll();
  }

  async openChangelogUrl(url?: string) {
    await shell.openExternal(validateChangelogExternalUrl(url, this.changelog.getOrigin()));
  }

  private notifyDynamicCapabilitiesChangedIfApplicable(plugin: SeedPluginRuntimeDefinition): void {
    const capabilities = this.pluginCapabilityCatalog?.capabilities(plugin) ?? [];
    const providesOrgTips = capabilities.some(
      (cap) =>
        cap.exposure !== 'local' &&
        cap.methods.some((method) => method.annotations?.['experience_tips.org_provider'] === true),
    );
    if (providesOrgTips) {
      this.experienceTipsRouter?.reset?.();
      this.emit?.({ type: 'experience.articles.changed' });
      this.emit?.({ type: 'experience.comments.changed' });
    }
    const providesOrgModels = capabilities.some(
      (cap) =>
        cap.id === 'workbench_cloud' &&
        cap.exposure !== 'local' &&
        cap.methods.some((method) => method.name === 'list_org_models'),
    );
    if (providesOrgModels) {
      void this.agentRuntime?.call?.({ type: 'models.list' }).catch(() => undefined);
      this.emit?.({ type: 'org.models.changed' });
    }
    const providesOrgMeetings = capabilities.some(
      (cap) =>
        cap.exposure !== 'local' &&
        cap.methods.some((method) => method.annotations?.['meeting.org_provider'] === true),
    );
    if (providesOrgMeetings) {
      this.emit?.({ type: 'meeting.shared.changed' });
    }
  }

  private findExperienceTipsEdgeProvider(
    annotation: ExperienceTipsEdgeAnnotation,
  ): ExperienceTipsEdgeProvider | null {
    const scopeOrgId = typeof this.activeWorkbenchScopeId === 'function' ? this.activeWorkbenchScopeId() : null;
    for (const plugin of this.runtimePlugins ?? []) {
      if (!this.pluginIsAuthorized(plugin.package_id)) continue;
      if (isBuiltinCapabilityPlugin(plugin.package_id)) continue;
      const pluginOrgId =
        this.pluginManagedEntitlements?.get(plugin.package_id)?.organizationId ??
        this.installedPlugins?.find((item) => item.id === plugin.package_id)?.organization?.id ??
        parseOrgPluginInstanceId(plugin.package_id)?.organizationId;
      if (scopeOrgId && pluginOrgId !== scopeOrgId) continue;
      for (const capability of this.pluginCapabilityCatalog.capabilities(plugin)) {
        if (capability.exposure === 'local') continue;
        for (const method of capability.methods) {
          if (method.annotations?.[annotation] === true) {
            return {
              provider_plugin_id: plugin.package_id,
              capability: capability.id,
              method: method.name,
            };
          }
        }
      }
    }
    return null;
  }

  private requestExperienceTipFromCloud(request: ExperienceTipCloudRequest): Promise<ExperienceTipResult> {
    const owner = this.user?.id;
    if (!owner || this.stopping) {
      return Promise.resolve({
        ok: false, status: 401, code: 'experience_tip_unauthorized', message: 'Sign in to Seed to use Experience tips.',
      });
    }
    return requestExperienceTips(
      this.seedCloudUrl,
      (rejectedToken) => this.cloudAccessToken(rejectedToken),
      () => !this.stopping && this.user?.id === owner,
      request,
    );
  }

  async readExperienceTips(request: ExperienceTipRead) {
    if (!this.user || this.stopping) throw new Error('Sign in to Seed to use Experience tips.');
    const result = await this.experienceTipsRouter.read(request);
    if (!result.ok) throw new Error(result.message);
    if (request.kind === 'activity-counts') return experienceTipCountsSchema.parse(result.value);
    if (request.kind === 'context') return experienceTipContextSchema.parse(result.value);
    if (request.kind === 'comments') return experienceTipCommentsResponseSchema.parse(result.value);
    if (request.kind === 'tags') return experienceTagsResponseSchema.parse(result.value);
    if (request.kind === 'feature-counts') return experienceFeatureCountsResponseSchema.parse(result.value);
    return (request.kind === 'article' ? experienceTipArticleSchema : experienceTipPageSchema).parse(result.value);
  }

  async createExperienceTipComment(input: ExperienceCommentCreate) {
    if (!this.user || this.stopping) throw new Error('Sign in to Seed to use Experience tips.');
    const result = await this.experienceTipsRouter.createComment(input);
    if (!result.ok) throw new Error(result.message);
    return experienceCommentReplySchema.parse(result.value);
  }

  async uploadExperienceTipCommentImage(input: { tipId: string; mimeType: string; bytes: Uint8Array }) {
    if (!this.user || this.stopping) throw new Error('Sign in to Seed to use Experience tips.');
    const result = await this.experienceTipsRouter.uploadCommentImage(input);
    if (!result.ok) throw new Error(result.message);
    return experienceCommentImageUploadResultSchema.parse(result.value);
  }

  async toggleExperienceTipCommentReaction(input: ExperienceCommentReactionToggle) {
    if (!this.user || this.stopping) throw new Error('Sign in to Seed to use Experience tips.');
    const result = await this.experienceTipsRouter.toggleCommentReaction(input);
    if (!result.ok) throw new Error(result.message);
    return z.object({ reactions: z.array(experienceCommentReactionSummarySchema) }).parse(result.value);
  }

  async deleteExperienceTipComment(input: ExperienceCommentDelete) {
    if (!this.user || this.stopping) throw new Error('Sign in to Seed to use Experience tips.');
    const result = await this.experienceTipsRouter.deleteComment(input);
    if (!result.ok) throw new Error(result.message);
    z.object({ ok: z.literal(true) }).parse(result.value);
  }

  async recordExperienceTipShare(tipId: string) {
    if (!this.user || this.stopping) throw new Error('Sign in to Seed to use Experience tips.');
    const result = await this.experienceTipsRouter.recordShare(tipId);
    if (!result.ok) throw new Error(result.message);
    return experienceTipShareCountSchema.parse(result.value);
  }

  async setExperienceTipLike(input: ExperienceTipLike) {
    if (!this.user || this.stopping) throw new Error('Sign in to Seed to use Experience tips.');
    const result = await this.experienceTipsRouter.setLike(input);
    if (!result.ok) throw new Error(result.message);
    return experienceTipEngagementSchema.parse(result.value);
  }

  async removeExperienceTip(input: ExperienceTipRemoval) {
    if (!this.user || this.stopping) throw new Error('Sign in to Seed to use Experience tips.');
    const result = await this.experienceTipsRouter.removeTip(input);
    if (!result.ok) throw new Error(result.message);
    z.object({ ok: z.literal(true) }).parse(result.value);
  }

  async openExperienceTipSource(input: ExperienceTipSource) {
    if (!this.user || this.stopping) throw new Error('Experience tip source is unavailable.');
    const now = Date.now();
    for (const [ticket, context] of this.experienceEditContexts) {
      if (context.expiresAt <= now || context.userId !== this.user.id) this.experienceEditContexts.delete(ticket);
    }
    if (this.experienceEditContexts.size >= 32) {
      const oldest = this.experienceEditContexts.keys().next();
      if (!oldest.done) this.experienceEditContexts.delete(oldest.value);
    }
    const ticket = randomUUID();
    this.experienceEditContexts.set(ticket, { ...input, userId: this.user.id, expiresAt: now + 120_000 });
    const url = new URL('obsidian://motusai-edit-experience');
    url.searchParams.set('tip', input.tipId);
    url.searchParams.set('ticket', ticket);
    try {
      await shell.openExternal(url.href);
    } catch (error) {
      this.experienceEditContexts.delete(ticket);
      throw error;
    }
  }

  async personalCreditWallet() {
    if (!this.user) throw new Error('请先登录后查看个人积分。');
    return this.creditBilling.personalWallet();
  }

  async personalCreditGrants(cursor?: string) {
    if (!this.user) throw new Error('请先登录后查看赠送记录。');
    return this.creditBilling.personalGrants(cursor);
  }

  async openPersonalWallet() {
    if (!this.user) throw new Error('请先登录后查看个人积分。');
    await shell.openExternal(new URL('/credits', this.seedCloudUrl).toString());
  }

  private shouldApplyManagedConfigToPlugin(packageId: string, isDevelopment: boolean): boolean {
    return !isDevelopment || Boolean(parseOrgPluginInstanceId(packageId));
  }

  private applyManagedPluginBranding(
    plugin: SeedInstalledPlugin,
    managed: CachedManagedEntitlement | undefined,
  ): SeedInstalledPlugin {
    if (!managed) return plugin;
    const hasCustomIcon = Boolean(managed.iconDataUrl || managed.iconDarkDataUrl);
    return {
      ...plugin,
      organization: { id: managed.organizationId, name: managed.organizationName },
      ...(managed.displayName ? { name: { en_US: managed.displayName, zh_Hans: managed.displayName } } : {}),
      ...(managed.description
        ? { description: { en_US: managed.description, zh_Hans: managed.description } }
        : {}),
      iconDataUrl: managed.iconDataUrl ?? plugin.iconDataUrl,
      iconDarkDataUrl: managed.iconDarkDataUrl ?? (hasCustomIcon ? undefined : plugin.iconDarkDataUrl),
    };
  }

  private isPlatformStaff(): boolean {
    return this.user?.role === 'admin' || this.user?.role === 'developer';
  }

  private currentCloudSessionGeneration(): number {
    return this.cloudSessionGeneration ?? 0;
  }

  private bumpCloudSessionGeneration(): void {
    this.cloudSessionGeneration = this.currentCloudSessionGeneration() + 1;
  }

  private isSameCloudSession(userId: string, sessionGeneration: number): boolean {
    if (!this.user || this.user.id !== userId) return false;
    if (this.currentCloudSessionGeneration() !== sessionGeneration) return false;
    return typeof this.store?.cloudSession === 'function' ? Boolean(this.store.cloudSession()) : true;
  }

  private currentEntitlementsScopeKey(): string | null {
    if (!this.user?.id) return null;
    const isStaff = this.isPlatformStaff();
    const orgScope = isStaff ? (this.activeOrganizationId ?? '') : '';
    return `${this.user.id}:${isStaff ? 'staff' : 'user'}:${orgScope}`;
  }

  private async ensureStaffActiveOrganizationBeforeEntitlements(): Promise<void> {
    if (!this.isPlatformStaff() || !this.user) return;
    if (this.activeOrganizationId) return;
    const organizationsLoaded = await this.readDebugCatalogOrganizations().catch(() => false);
    await this.resolveStaffActiveOrganizationBeforeCatalog({ organizationsLoaded });
  }

  private async restoreActiveOrganizationScope(userId: string): Promise<void> {
    const savedOrgId =
      typeof this.store.activeOrganizationId === 'function'
        ? this.store.activeOrganizationId(userId)
        : null;
    if (!savedOrgId) return;
    this.activeOrganizationId = savedOrgId;
    await this.syncWorkbenchScope();
  }

  private shouldWarmWorkbenchSnapshotAtStartup(): boolean {
    return !(this.user && !this.activeOrganizationId && this.installedPluginsStatus === 'loading');
  }

  private resolveActiveOrganization(): { id: string; name: string } | null {
    const activeId = this.activeOrganizationId?.trim();
    if (!activeId) return null;
    const debugMatch = this.debugCatalogOrganizations?.find((org) => org.id === activeId);
    if (debugMatch) return { id: debugMatch.id, name: debugMatch.name };
    for (const managed of this.pluginManagedEntitlements?.values() ?? []) {
      if (managed.organizationId === activeId && managed.organizationName?.trim()) {
        return { id: activeId, name: managed.organizationName.trim() };
      }
    }
    for (const installed of this.installedPlugins ?? []) {
      if (installed.organization?.id === activeId && installed.organization.name?.trim()) {
        return { id: activeId, name: installed.organization.name.trim() };
      }
    }
    for (const item of this.remotePluginCatalog ?? []) {
      if (item.organization?.id === activeId && item.organization.name?.trim()) {
        return { id: activeId, name: item.organization.name.trim() };
      }
    }
    const savedOrgId =
      typeof this.store?.activeOrganizationId === 'function'
        ? this.store.activeOrganizationId(this.user?.id)
        : null;
    const savedOrgName =
      savedOrgId === activeId && typeof this.store?.activeOrganizationName === 'function'
        ? this.store.activeOrganizationName(this.user?.id)
        : null;
    if (savedOrgName) return { id: activeId, name: savedOrgName };
    return { id: activeId, name: activeId };
  }

  private async readDebugCatalogOrganizations(): Promise<boolean> {
    if (!this.isPlatformStaff()) {
      this.debugCatalogOrganizations = [];
      this.debugCatalogOrganizationsLoaded = false;
      return false;
    }
    const distribution = await this.currentDistribution();
    const sessionUserId = this.user?.id;
    const sessionGeneration = this.currentCloudSessionGeneration();
    if (!distribution.market_url || !sessionUserId) return false;
    const accessToken = await this.cloudAccessToken();
    const response = await fetch(pluginDebugOrganizationsV2Url(distribution.market_url), {
      headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      redirect: 'error',
    });
    if (!response.ok) return false;
    const parsed = seedDebugOrganizationsResponseSchema.parse(await response.json());
    if (!this.isSameCloudSession(sessionUserId, sessionGeneration)) return false;
    this.debugCatalogOrganizations = parsed.items;
    this.debugCatalogOrganizationsLoaded = true;
    return true;
  }

  private async fetchPluginCatalog(search = '', cursor?: string): Promise<SeedCatalogPage> {
    const distribution = await this.currentDistribution();
    if (!distribution.market_url) throw new Error('客户端尚未配置插件市场。');
    const requestedUserId = this.user?.id ?? null;
    const requestedSessionGeneration = this.currentCloudSessionGeneration();
    const requestedIsStaff = this.isPlatformStaff();
    const requestedOrgId = requestedIsStaff ? (this.activeOrganizationId ?? null) : null;
    const query = new URLSearchParams({
      platform: process.platform,
      architecture: process.arch,
      page_size: '20',
    });
    if (search.trim()) query.set('query', search.trim());
    query.set('client_version', app.getVersion());
    if (cursor) query.set('cursor', cursor);
    if (requestedIsStaff && requestedOrgId) {
      query.set('debug_org_id', requestedOrgId);
    }
    const catalogUrl = pluginCatalogV2Url(distribution.market_url);
    for (const [key, value] of query) catalogUrl.searchParams.set(key, value);
    const accessToken = await this.cloudAccessToken();
    const response = await fetch(catalogUrl, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${accessToken}` },
      redirect: 'error',
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error(`无法读取 Seed Cloud 插件目录（${response.status}）。`);
    const parsed = seedCatalogResponseSchema.parse(body);
    const items = (
      await Promise.all(
        parsed.items.map(async (plugin) => {
          const iconUrlCache = new Map<string, Promise<string | undefined>>();
          const resolvePrivateIcon = (rawUrl: string) => {
            let pending = iconUrlCache.get(rawUrl);
            if (!pending) {
              pending = this.privateCatalogIcon(rawUrl, accessToken);
              iconUrlCache.set(rawUrl, pending);
            }
            return pending;
          };
          const rawIconUrl = plugin.iconUrl;
          const rawIconDarkUrl = plugin.iconDarkUrl;
          const iconUrl = rawIconUrl
            ? plugin.visibility === 'organization'
              ? await resolvePrivateIcon(rawIconUrl)
              : this.trustedCatalogUrl(rawIconUrl)
            : undefined;
          const iconDarkUrl = rawIconDarkUrl
            ? plugin.visibility === 'organization'
              ? await resolvePrivateIcon(rawIconDarkUrl)
              : this.trustedCatalogUrl(rawIconDarkUrl)
            : undefined;
          const resolvedVersions = plugin.versions.map((version) => ({
            ...version,
            downloadUrl: this.trustedCatalogUrl(version.downloadUrl),
          }));

          if (plugin.visibility !== 'organization') {
            return [
              {
                ...plugin,
                ...(iconUrl ? { iconUrl } : {}),
                ...(iconDarkUrl ? { iconDarkUrl } : {}),
                versions: resolvedVersions,
              },
            ];
          }

          const orgGrants = plugin.organizations?.length
            ? plugin.organizations
            : plugin.organization
              ? [{ id: plugin.organization.id, name: plugin.organization.name }]
              : [];
          if (!orgGrants.length) {
            return [
              {
                ...plugin,
                ...(iconUrl ? { iconUrl } : {}),
                ...(iconDarkUrl ? { iconDarkUrl } : {}),
                versions: resolvedVersions,
              },
            ];
          }

          return await Promise.all(
            orgGrants.map(async (org) => {
              const orgIconUrl = org.iconUrl ? await resolvePrivateIcon(org.iconUrl) : iconUrl;
              const orgIconDarkUrl = org.iconDarkUrl
                ? await resolvePrivateIcon(org.iconDarkUrl)
                : org.iconUrl
                  ? undefined
                  : iconDarkUrl;
              const { organizations: _organizations, ...basePlugin } = plugin;
              return {
                ...basePlugin,
                id: formatOrgPluginInstanceId(plugin.id, org.id),
                sourcePackageId: plugin.id,
                organization: { id: org.id, name: org.name },
                name: org.pluginName
                  ? org.pluginName
                  : org.displayName
                    ? { en_US: org.displayName, zh_Hans: org.displayName }
                    : plugin.name,
                description: org.pluginDescription
                  ? org.pluginDescription
                  : org.description
                    ? { en_US: org.description, zh_Hans: org.description }
                    : plugin.description,
                ...(orgIconUrl ? { iconUrl: orgIconUrl } : {}),
                ...(orgIconDarkUrl ? { iconDarkUrl: orgIconDarkUrl } : {}),
                versions: resolvedVersions,
              };
            }),
          );
        }),
      )
    ).flat();
    for (const plugin of items) {
      if (isRetiredBuiltinPlugin(plugin.id) && plugin.latestVersion) {
        this.retiredPluginPublishedVersions.set(plugin.id, plugin.latestVersion);
      }
    }
    const visibleItems = filterRetiredCatalogPlugins(items);
    const sameScope =
      (this.user?.id ?? null) === requestedUserId &&
      this.currentCloudSessionGeneration() === requestedSessionGeneration &&
      this.isPlatformStaff() === requestedIsStaff &&
      (!requestedIsStaff || (this.activeOrganizationId ?? null) === requestedOrgId);
    if (sameScope) {
      for (const plugin of visibleItems) this.verifiedCatalogPlugins.set(plugin.id, plugin);
    }
    return { items: visibleItems, ...(parsed.next_cursor ? { nextCursor: parsed.next_cursor } : {}) };
  }

  async refreshPluginCatalog(options: { refreshEntitlements?: boolean } = {}): Promise<SeedCatalogPlugin[]> {
    const seq = (this.catalogRefreshSequence ?? 0) + 1;
    this.catalogRefreshSequence = seq;
    this.pluginCatalogStatus = 'loading';
    this.pluginCatalogError = undefined;
    await this.publishSnapshot();
    let run!: Promise<SeedCatalogPlugin[]>;
    run = (async (): Promise<SeedCatalogPlugin[]> => {
      let items: SeedCatalogPlugin[] | undefined;
      let caughtError: unknown;
      let failed = false;
      try {
        items = await this.readPluginCatalog(options, seq);
      } catch (error) {
        failed = true;
        caughtError = error;
        if ((this.catalogRefreshSequence ?? 0) === seq) {
          this.pluginCatalogStatus = 'error';
          this.pluginCatalogError = error instanceof Error ? error.message : String(error);
        }
      } finally {
        if (this.activeCatalogRefreshPromise === run) {
          this.activeCatalogRefreshPromise = null;
        }
        if ((this.catalogRefreshSequence ?? 0) === seq) {
          await this.publishSnapshot();
        }
      }
      if ((this.catalogRefreshSequence ?? 0) !== seq) {
        const latest = this.activeCatalogRefreshPromise;
        if (latest && latest !== run) return await latest;
        return this.remotePluginCatalog;
      }
      if (failed) throw caughtError;
      return items!;
    })();
    this.activeCatalogRefreshPromise = run;
    return await run;
  }

  private async readPluginCatalog(options: { refreshEntitlements?: boolean }, seq?: number) {
    const isSuperseded = () => seq !== undefined && (this.catalogRefreshSequence ?? 0) !== seq;
    const expectedUserId = this.user?.id ?? null;
    const expectedSessionGeneration = this.currentCloudSessionGeneration();
    const isSessionLost = () =>
      (this.user?.id ?? null) !== expectedUserId ||
      this.currentCloudSessionGeneration() !== expectedSessionGeneration;

    let staffOrgChanged = false;
    if (this.isPlatformStaff()) {
      const organizationsLoaded = await this.readDebugCatalogOrganizations().catch(() => false);
      if (isSuperseded() || isSessionLost()) return this.remotePluginCatalog;
      const resolved = await this.resolveStaffActiveOrganizationBeforeCatalog({ organizationsLoaded });
      if (isSuperseded() || isSessionLost()) return this.remotePluginCatalog;
      staffOrgChanged = resolved.orgChanged;
      if (
        !organizationsLoaded &&
        !this.activeOrganizationId &&
        (this.debugCatalogOrganizations?.length ?? 0) === 0
      ) {
        throw new Error('无法读取可用组织列表，请稍后重试。');
      }
    } else {
      this.debugCatalogOrganizations = [];
      this.debugCatalogOrganizationsLoaded = false;
    }

    const expectedIsStaff = this.isPlatformStaff();
    const expectedOrgId = expectedIsStaff ? (this.activeOrganizationId ?? null) : null;
    const isStale = () =>
      isSuperseded() ||
      isSessionLost() ||
      this.isPlatformStaff() !== expectedIsStaff ||
      (expectedIsStaff && (this.activeOrganizationId ?? null) !== expectedOrgId);

    const items: SeedCatalogPlugin[] = [];
    const visited = new Set<string>();
    let cursor: string | undefined;
    while (true) {
      const page = await this.fetchPluginCatalog('', cursor);
      if (isStale()) return this.remotePluginCatalog;
      items.push(...page.items);
      if (!page.nextCursor) break;
      if (visited.has(page.nextCursor)) throw new Error('Seed Cloud 插件目录分页游标重复。');
      visited.add(page.nextCursor);
      cursor = page.nextCursor;
    }
    const expectedEntitlementsScopeKey = this.currentEntitlementsScopeKey();
    const shouldRefreshEntitlements =
      options.refreshEntitlements !== false ||
      staffOrgChanged ||
      (expectedIsStaff &&
        Boolean(expectedOrgId) &&
        (this.entitlementsLoadedScopeKey ?? null) !== expectedEntitlementsScopeKey);
    // Entitlement refresh publishes snapshots too. Keep the previous catalog until installed
    // identities/icons are ready, so new cards cannot briefly classify every plugin as uninstalled.
    if (shouldRefreshEntitlements) await this.refreshInstalledEntitlements();
    if (isStale()) return this.remotePluginCatalog;
    this.verifiedCatalogPlugins.clear();
    for (const plugin of items) this.verifiedCatalogPlugins.set(plugin.id, plugin);
    this.remotePluginCatalog = items;
    this.remotePluginCatalogNextCursor = null;
    this.remotePluginCatalogRevision = `${Date.now()}`;
    this.pluginCatalogStatus = 'ready';
    this.updatePluginsAfterStartup();
    return this.remotePluginCatalog;
  }

  async setActiveOrganization(organizationId: string) {
    const nextId = organizationId.trim();
    if (!this.isPlatformStaff()) {
      throw new Error('仅平台管理员或开发者支持切换当前组织。');
    }
    if (!nextId) {
      throw new Error('请选择有效的目标组织。');
    }
    if (!this.debugCatalogOrganizations.some((org) => org.id === nextId)) {
      await this.readDebugCatalogOrganizations().catch(() => undefined);
    }
    if (!this.debugCatalogOrganizations.some((org) => org.id === nextId)) {
      throw new Error('所选组织不存在或暂无权限访问。');
    }
    if (nextId === (this.activeOrganizationId ?? null)) return;
    const previousOrgId = this.activeOrganizationId ?? null;
    const previousEntitlementsScopeKey = this.entitlementsLoadedScopeKey ?? null;
    this.activeOrganizationId = nextId;
    this.entitlementsLoadedScopeKey = null;
    this.workbenchDatasetCatalogCache = null;
    this.workbenchMentionSourcesCache = null;
    this.workbenchBadgesByProvider?.clear();
    this.homeProviderCache?.clear();
    this.enterpriseBranding = null;
    this.enterpriseBrandingFetchedAt = 0;
    this.enterpriseBrandingSeq += 1;
    this.workbenchNotifications?.clear?.();
    await this.syncWorkbenchScope();
    try {
      await this.refreshPluginCatalog({ refreshEntitlements: true });
    } catch (error) {
      this.activeOrganizationId = previousOrgId;
      if (this.entitlementsLoadedScopeKey === null) {
        this.entitlementsLoadedScopeKey = previousEntitlementsScopeKey;
      }
      this.workbenchDatasetCatalogCache = null;
      this.workbenchMentionSourcesCache = null;
      await this.syncWorkbenchScope().catch(() => undefined);
      await this.publishSnapshot().catch(() => undefined);
      throw error;
    }
    if (this.user && typeof this.store.setActiveOrganizationId === 'function') {
      const resolvedOrg = this.resolveActiveOrganization();
      const resolvedOrgName =
        resolvedOrg && resolvedOrg.name !== resolvedOrg.id ? resolvedOrg.name : null;
      await this.store.setActiveOrganizationId(this.user.id, nextId, resolvedOrgName);
    }
    this.experienceTipsRouter.reset();
    void this.meetingManager.refreshVoiceprintDirectory().catch(() => undefined);
    if (typeof this.waitForPluginServices === 'function') {
      await this.waitForPluginServices();
    }
    this.experienceTipsRouter.reset();
    this.emit({ type: 'experience.articles.changed' });
    this.emit({ type: 'experience.comments.changed' });
    if (this.agentRuntime && typeof this.agentRuntime.call === 'function') {
      await this.agentRuntime.call({ type: 'models.list' }).catch(() => undefined);
    }
    this.emit({ type: 'org.models.changed' });
    if (typeof this.syncWorkbenchDataCatalogBestEffort === 'function') {
      await this.syncWorkbenchDataCatalogBestEffort(2000);
    }
    if (typeof this.syncWorkbenchBadgesBestEffort === 'function') {
      void Promise.resolve(this.syncWorkbenchBadgesBestEffort()).then(() => {
        this.emit?.({ type: 'home.changed' });
      });
    }
    void this.refreshEnterpriseBranding({ force: true });
  }

  private updatePluginsAfterStartup() {
    if (
      app.isPackaged &&
      this.store.autoUpdatePlugins() &&
      this.authStatus.status === 'signed_in' &&
      this.installedPluginsStatus === 'ready' &&
      Boolean(this.entitlementsConfirmed) &&
      !this.stopping
    )
      void this.pluginUpdates.automatic(this.remotePluginCatalog);
  }

  async loadMorePluginCatalog() {
    const cursor = this.remotePluginCatalogNextCursor;
    if (!cursor) return this.remotePluginCatalog;
    const expectedUserId = this.user?.id ?? null;
    const expectedSessionGeneration = this.currentCloudSessionGeneration();
    const expectedIsStaff = this.isPlatformStaff();
    const expectedOrgId = expectedIsStaff ? (this.activeOrganizationId ?? null) : null;
    const expectedRevision = this.remotePluginCatalogRevision;
    const page = await this.fetchPluginCatalog('', cursor);
    if (
      (this.user?.id ?? null) !== expectedUserId ||
      this.currentCloudSessionGeneration() !== expectedSessionGeneration ||
      this.remotePluginCatalogRevision !== expectedRevision ||
      this.isPlatformStaff() !== expectedIsStaff ||
      (expectedIsStaff && (this.activeOrganizationId ?? null) !== expectedOrgId)
    ) {
      return this.remotePluginCatalog;
    }
    const known = new Set(this.remotePluginCatalog.map((plugin) => plugin.id));
    this.remotePluginCatalog = [...this.remotePluginCatalog, ...page.items.filter((plugin) => !known.has(plugin.id))];
    this.remotePluginCatalogNextCursor = page.nextCursor ?? null;
    await this.publishSnapshot();
    return this.remotePluginCatalog;
  }

  async searchPluginCatalog(query: string, cursor?: string) {
    if (this.isPlatformStaff() && !this.activeOrganizationId && !this.debugCatalogOrganizationsLoaded) {
      await this.ensureStaffActiveOrganizationBeforeEntitlements();
    }
    return this.fetchPluginCatalog(query, cursor);
  }

  updateAllPlugins() {
    return this.pluginUpdates.updateAll();
  }

  async installPlugin(pluginId: string, version: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.resettingPluginData) throw new Error('正在重置插件数据，请稍后安装。');
    if (this.pluginInstallOperations.has(pluginId)) throw new Error('此插件正在安装或更新。');
    if (this.pluginUninstallOperations.has(pluginId)) throw new Error('此插件正在卸载。');
    const operationId = randomUUID();
    const operation = { operationId, controller: new AbortController(), cancelable: true };
    this.pluginInstallOperations.set(pluginId, operation);
    const abort = () => {
      if (operation.cancelable) operation.controller.abort();
    };
    signal?.addEventListener('abort', abort, { once: true });
    const emitProgress = (progress: Omit<PluginInstallProgress, 'operationId'>) => {
      this.emit({ type: 'plugin.install.progress', pluginId, progress: { operationId, ...progress } });
    };
    const clearProgress = () => this.emit({ type: 'plugin.install.progress', pluginId, operationId, progress: null });
    emitProgress({ version, phase: 'preparing', cancelable: true });
    let installedSummary = '';
    let installedMetadata:
      { plugin_id: string; plugin_version: string; plugin_name_en_us: string; plugin_name_zh_hans: string } | undefined;
    let completed = false;
    try {
      try {
        const plugin = this.verifiedCatalogPlugins.get(pluginId);
        if (!plugin) throw new Error('插件不在当前已验证的服务端目录中，请刷新后重试。');
        const release = plugin.versions.find((candidate) => candidate.version === version);
        if (!release) throw new Error('所选插件版本不在当前服务端目录中，请刷新后重试。');
        if (!plugin.compatible)
          throw new Error(
            plugin.minSeedVersion
              ? `此插件需要 Seed ${plugin.minSeedVersion} 或更高版本，请先更新客户端。`
              : '此插件版本缺少最低 Seed 版本声明，请等待发布新版。',
          );
        if (release.runtimeKind === 'native-host' && plugin.publisherType !== 'official') {
          throw new Error('当前 Seed 只允许安装官方 native-host 插件。');
        }
        let lastDownloadPercent = -1;
        const verified = await this.pluginInstaller.downloadAndVerify(plugin, release, {
          signal: operation.controller.signal,
          onProgress: ({ transferred, total, percent }) => {
            const roundedPercent = Math.floor(percent);
            if (roundedPercent === lastDownloadPercent && transferred !== total) return;
            lastDownloadPercent = roundedPercent;
            emitProgress({ version, phase: 'downloading', transferred, total, percent, cancelable: true });
          },
          onVerifying: () => {
            operation.cancelable = false;
            emitProgress({ version, phase: 'verifying', cancelable: false });
          },
        });
        const targetPluginId = plugin.id || pluginId;
        emitProgress({ version, phase: 'installing', cancelable: false });
        await this.pluginInstaller.install(verified, {
          instanceId: targetPluginId,
          publisherType: plugin.publisherType,
          labels: plugin.labels,
          visibility: plugin.visibility,
          source: 'marketplace',
          deferInactiveCleanup: true,
        });
        emitProgress({ version, phase: 'activating', cancelable: false });
        await this.refreshInstalledEntitlements();
        if (
          pluginInstallNeedsReload(
            targetPluginId,
            verified.manifest.version,
            this.installedPlugins,
            this.runtimePlugins,
          )
        ) {
          await this.reloadPlugins();
        }
        await this.waitForPluginServices();
        const installed = (await this.pluginInstaller.listInstalled()).find(
          (candidate) => candidate.id === targetPluginId,
        );
        const active = this.installedPlugins.find((candidate) => candidate.id === targetPluginId);
        const runtime = this.runtimePlugins.find((candidate) => candidate.package_id === targetPluginId);
        if (!installed) throw new Error('插件安装后未通过本地文件完整性校验。');
        if (installed.status === 'incompatible')
          throw new Error(installed.incompatibilityReason || '插件格式与当前客户端不兼容。');
        if (installed.version !== verified.manifest.version) throw new Error('插件安装状态与所选版本不一致。');
        if (!this.entitlementsConfirmed || !this.authorizedInstalledPluginIds.has(installed.id))
          throw new Error('插件已安装，但当前账号未获得运行权限。');
        const activeVersion = active?.source === 'development' ? active.version : verified.manifest.version;
        const isTheme = installed.kind === 'theme' || installed.runtimeKind === 'theme';
        if (installed.enabled && !isTheme && runtime?.version !== activeVersion)
          throw new Error('插件已安装，但对应版本的运行时未能载入。');
        if (installed.enabled && isTheme && (active?.version !== activeVersion || active?.status !== 'ready'))
          throw new Error('主题已安装，但未能激活对应版本。');
        installedSummary = `已安装 ${installed.name.zh_Hans}（${installed.version}）。`;
        installedMetadata = {
          plugin_id: installed.id,
          plugin_version: installed.version,
          plugin_name_en_us: installed.name.en_US,
          plugin_name_zh_hans: installed.name.zh_Hans,
        };
      } catch (error) {
        if (isAbortError(error)) {
          await this.store.auditSystem(
            'plugin.install',
            'interrupted',
            `已取消安装 ${pluginId}@${version}。`,
            'control',
          );
          await this.publishSnapshot();
          return false;
        }
        const message = error instanceof Error ? error.message : String(error);
        await this.store.auditSystem(
          'plugin.install',
          'failed',
          `安装 ${pluginId}@${version} 失败：${message}`,
          'control',
        );
        await this.publishSnapshot();
        throw error;
      }
      await this.store.auditSystem('plugin.install', 'allowed', installedSummary, undefined, installedMetadata);
      await this.publishSnapshot();
      emitProgress({ version, phase: 'completed', percent: 100, cancelable: false });
      completed = true;
      setTimeout(clearProgress, 500);
      return true;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (this.pluginInstallOperations.get(pluginId)?.operationId === operationId)
        this.pluginInstallOperations.delete(pluginId);
      if (!completed) clearProgress();
    }
  }

  cancelPluginInstall(pluginId: string) {
    const operation = this.pluginInstallOperations.get(pluginId);
    if (!operation?.cancelable) return false;
    operation.cancelable = false;
    operation.controller.abort();
    return true;
  }

  async uninstallPlugin(pluginId: string) {
    if (this.resettingPluginData) throw new Error('正在重置插件数据，请稍后卸载。');
    if (this.pluginInstallOperations.has(pluginId)) throw new Error('此插件正在安装或更新。');
    if (this.pluginUninstallOperations.has(pluginId)) throw new Error('插件正在卸载。');
    this.pluginUninstallOperations.add(pluginId);
    try {
      return await this.uninstallPluginPackage(pluginId);
    } finally {
      this.pluginUninstallOperations.delete(pluginId);
    }
  }

  private async uninstallPluginPackage(pluginId: string) {
    let uninstalledSummary = '';
    let uninstalledMetadata:
      { plugin_id: string; plugin_version: string; plugin_name_en_us: string; plugin_name_zh_hans: string } | undefined;
    try {
      const plugin = this.installedPlugins.find((candidate) => candidate.id === pluginId);
      if (!plugin) throw new Error('插件尚未安装。');
      if (plugin.source === 'development')
        throw new Error('Remove the plugin directory to unload a development plugin.');
      this.pluginBrowserAuthorization.cancelPlugin(plugin.id);
      await this.pluginInstaller.uninstall(plugin.id, { deferPackageRemoval: true });
      await this.store.removePluginLocalClientAuthorizations(plugin.id);
      this.localClients = await this.store.localClients();
      await this.reloadPlugins();
      uninstalledSummary = `已卸载 ${plugin.name.zh_Hans}（${plugin.version}）。`;
      uninstalledMetadata = {
        plugin_id: plugin.id,
        plugin_version: plugin.version,
        plugin_name_en_us: plugin.name.en_US,
        plugin_name_zh_hans: plugin.name.zh_Hans,
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.store.auditSystem('plugin.uninstall', 'failed', `卸载 ${pluginId} 失败：${message}`, 'control');
      await this.publishSnapshot();
      throw error;
    }
    await this.store.auditSystem('plugin.uninstall', 'allowed', uninstalledSummary, undefined, uninstalledMetadata);
    await this.publishSnapshot();
    return true;
  }

  private pluginDataCleaner() {
    return new PluginDataCleaner(
      app.getPath('userData'),
      async () => [
        ...new Set([
          ...(await this.pluginInstaller.installedPluginIds()),
          ...(this.installedPlugins ?? [])
            .filter((plugin) => plugin.source === 'development')
            .map((plugin) => plugin.id),
          ...(this.developmentPlugins
            ? (await this.developmentPlugins.refresh()).map((entry) => entry.installed.id)
            : []),
        ]),
      ],
      () => this.store.pluginDataIds(),
      async (id) => {
        await this.store.removePluginConfigurations(id);
        await this.store.removePluginSecrets(id);
        await this.store.removePluginData(id);
      },
    );
  }

  listOrphanedPluginData() {
    return this.pluginDataCleaner().list();
  }

  async resetOrphanedPluginData(ids: string[]) {
    if (this.resettingPluginData || this.pluginInstallOperations.size || this.pluginUninstallOperations.size) {
      throw new Error('插件正在安装、卸载或重置，请稍后再试。');
    }
    this.resettingPluginData = true;
    try {
      const result = await this.pluginDataCleaner().reset(ids);
      await this.store.auditSystem(
        'plugin.data.reset',
        result.failed.length ? 'failed' : 'allowed',
        `已重置 ${result.reset.length} 个已卸载插件的数据，跳过 ${result.skipped.length} 个，失败 ${result.failed.length} 个。`,
        'control',
      );
      return result;
    } finally {
      this.resettingPluginData = false;
      if (this.developmentPlugins) {
        await this.reloadPlugins();
      }
      await this.publishSnapshot();
    }
  }

  private reloadPlugins(activate = true): Promise<void> {
    this.workbenchDatasetCatalogCache = null;
    this.workbenchMentionSourcesCache = null;
    const work = this.pluginReloadWork
      .catch(() => undefined)
      .then(async () => {
        await this.pluginServicesReady.catch(() => undefined);
        if (this.stopping || this.resettingPluginData) return;
        await this.reloadPluginSources();
        if (activate && !this.stopping) await this.configureWorker();
      });
    this.pluginReloadWork = work;
    return work;
  }

  private async reloadPluginSources() {
    if (this.stopping || this.resettingPluginData) return;
    const rawDevelopmentCandidates = (await this.developmentPlugins?.refresh()) ?? [];
    const developmentCandidates = rawDevelopmentCandidates.flatMap((entry) => {
      const baseId = entry.installed.id;
      const matchedOrgEntries = [...(this.pluginManagedEntitlements?.entries() ?? [])].filter(
        ([instanceId]) =>
          parseOrgPluginInstanceId(instanceId)?.packageId === baseId &&
          this.authorizedInstalledPluginIds.has(instanceId),
      );
      if (!matchedOrgEntries.length) return [entry];
      return matchedOrgEntries.map(([instanceId, managed]) => ({
        ...entry,
        installed: {
          ...entry.installed,
          id: instanceId,
          sourcePackageId: baseId,
          visibility: 'organization' as const,
          organization: { id: managed.organizationId, name: managed.organizationName },
        },
        ...(entry.runtime
          ? {
              runtime: {
                ...entry.runtime,
                package_id: instanceId,
                sdk_manifest: { ...entry.runtime.sdk_manifest, id: instanceId },
              },
            }
          : {}),
        ...(entry.themeSource
          ? {
              themeSource: {
                ...entry.themeSource,
                pluginId: instanceId,
              },
            }
          : {}),
      }));
    });
    const rawInstalled = await this.pluginInstaller.listInstalled();
    const installed = rawInstalled.filter(
      (plugin) => plugin.visibility !== 'organization' || Boolean(parseOrgPluginInstanceId(plugin.id)),
    );
    const development = selectDevelopmentOverrides(developmentCandidates, installed);
    for (const id of Object.keys(this.developmentPluginStates)) {
      if (
        !developmentCandidates.some((entry) => entry.installed.id === id) &&
        !this.developmentPlugins?.failures.has(id)
      )
        delete this.developmentPluginStates[id];
    }
    for (const entry of developmentCandidates) {
      const failureKey = entry.installed.sourcePackageId ?? entry.installed.id;
      if (this.developmentPlugins?.failures.has(failureKey)) continue;
      const selected = development.includes(entry);
      const previous = this.developmentPluginStates[entry.installed.id];
      if (!selected || previous?.manifestDigest !== entry.installed.manifestDigest) {
        this.developmentPluginStates[entry.installed.id] = {
          manifestDigest: entry.installed.manifestDigest,
          state: selected ? 'loading' : 'superseded',
        };
      }
    }
    await this.publishDevelopmentStatus();
    const downloadedRuntime = await this.pluginInstaller.listRuntimePlugins();
    const downloadedThemes = await (this.pluginInstaller.listInstalledThemeSources?.() ?? Promise.resolve([]));
    if (this.stopping) return;
    const developmentIds = new Set(development.map((entry) => entry.installed.id));

    const activeThemeSources = [
      ...downloadedThemes.filter(
        (source) => !developmentIds.has(source.pluginId) && this.pluginIsAuthorized(source.pluginId),
      ),
      ...development.flatMap((entry) => (entry.themeSource ? [entry.themeSource] : [])),
    ];
    const themeStyleUrls = new Map<string, Record<string, string>>();
    const disposers = (this.themeResourceDisposers ??= new Map());
    const activeThemeById = new Map(activeThemeSources.map((source) => [source.pluginId, source]));
    for (const [pluginId, current] of [...disposers.entries()]) {
      const nextTheme = activeThemeById.get(pluginId);
      if (!nextTheme || nextTheme.manifestDigest !== current.manifestDigest) {
        current.dispose();
        disposers.delete(pluginId);
      }
    }
    const targetSession = session?.defaultSession;
    if (typeof targetSession?.protocol?.handle === 'function') {
      for (const source of activeThemeSources) {
        let registered = disposers.get(source.pluginId);
        if (!registered) {
          const generation = `theme-${randomUUID()}`;
          const dispose = registerStaticPluginResources(
            targetSession,
            generation,
            source.rootPath,
            source.resources,
          );
          registered = { generation, manifestDigest: source.manifestDigest, dispose };
          disposers.set(source.pluginId, registered);
        }
        themeStyleUrls.set(
          source.pluginId,
          Object.fromEntries(source.themes.map((variant) => [variant.id, `seed-plugin://${registered.generation}/${variant.style}`])),
        );
      }
    }

    const withThemeUrls = (plugin: SeedInstalledPlugin): SeedInstalledPlugin => {
      if (plugin.status !== 'ready' || plugin.kind !== 'theme' || !plugin.themes?.length) return plugin;
      const urls = themeStyleUrls.get(plugin.id);
      return {
        ...plugin,
        themes: plugin.themes.map((variant) => {
          const styleUrl = urls?.[variant.id];
          return styleUrl ? { ...variant, styleUrl } : variant;
        }),
      };
    };

    this.installedPlugins = [
      ...installed
        .filter((plugin) => !developmentIds.has(plugin.id))
        .map((plugin) => {
          const managed =
            plugin.status === 'ready' && this.shouldApplyManagedConfigToPlugin(plugin.id, false)
              ? this.pluginManagedEntitlements.get(plugin.id)
              : undefined;
          return withThemeUrls(this.applyManagedPluginBranding(plugin, managed));
        }),
      ...development.map((entry) => {
        const managed =
          entry.installed.status === 'ready' && this.shouldApplyManagedConfigToPlugin(entry.installed.id, true)
            ? this.pluginManagedEntitlements.get(entry.installed.id)
            : undefined;
        return withThemeUrls(this.applyManagedPluginBranding(entry.installed, managed));
      }),
    ];

    let themeDevelopmentStatusUpdated = false;
    for (const entry of development) {
      const failureKey = entry.installed.sourcePackageId ?? entry.installed.id;
      if (!entry.themeSource || entry.runtime || this.developmentPlugins?.failures.has(failureKey)) {
        continue;
      }
      const currentState = this.developmentPluginStates[entry.installed.id];
      if (currentState?.manifestDigest === entry.installed.manifestDigest && currentState.state !== 'loaded') {
        this.developmentPluginStates[entry.installed.id] = {
          manifestDigest: entry.installed.manifestDigest,
          state: 'loaded',
        };
        themeDevelopmentStatusUpdated = true;
      }
    }
    if (themeDevelopmentStatusUpdated) {
      await this.publishDevelopmentStatus();
    }

    if (typeof this.store.themeBindings === 'function') {
      const bindings = this.store.themeBindings();
      let changedBindings = false;
      for (const slot of ['light', 'dark'] as const) {
        const current = bindings[slot];
        if (!current) continue;
        const matchedPlugin = this.installedPlugins.find((item) => item.id === current.pluginId);
        const valid =
          Boolean(matchedPlugin) &&
          matchedPlugin!.status === 'ready' &&
          matchedPlugin!.enabled &&
          matchedPlugin!.kind === 'theme' &&
          (matchedPlugin!.source === 'development' || this.pluginIsAuthorized(matchedPlugin!.id)) &&
          Boolean(
            matchedPlugin!.themes?.some(
              (variant) =>
                variant.id === current.themeId &&
                (variant.scope ?? 'app') === 'app' &&
                variant.modes.includes(slot),
            ),
          );
        const pendingLegacyOrgTheme =
          !this.entitlementsConfirmed &&
          !parseOrgPluginInstanceId(current.pluginId) &&
          rawInstalled.some(
            (item) =>
              item.id === current.pluginId &&
              item.visibility === 'organization' &&
              item.kind === 'theme',
          );
        if (!valid && !pendingLegacyOrgTheme) {
          bindings[slot] = null;
          changedBindings = true;
        }
      }
      if (changedBindings) {
        await this.store.setThemeBindings(bindings);
      }
    }

    const managedSignatureFor = (packageId: string) =>
      this.shouldApplyManagedConfigToPlugin(packageId, developmentIds.has(packageId))
        ? (this.pluginManagedEntitlements.get(packageId)?.signature ?? '')
        : '';
    const sourceIdentity = (plugin: SeedPluginRuntimeDefinition) => {
      const { configuration_revision: _configurationRevision, ...source } = plugin;
      return JSON.stringify(source);
    };
    const builtinDefs = this.builtinCapabilities.runtimeDefinitions({
      appVersion: app.getVersion(),
      terminalEnabled: this.store.builtinTerminalEnabled(),
    });
    const next = [
      ...builtinDefs,
      ...filterRetiredRuntimePlugins([
        ...downloadedRuntime.filter(
          (plugin) => !developmentIds.has(plugin.package_id) && this.pluginIsAuthorized(plugin.package_id),
        ),
        ...development.flatMap((entry) => (entry.runtime ? [entry.runtime] : [])),
      ]),
    ].map((candidate) => {
      const previous = this.runtimePlugins.find((item) => sourceIdentity(item) === sourceIdentity(candidate));
      const nextSig = managedSignatureFor(candidate.package_id);
      const prevSig = this.appliedManagedSignatures.get(candidate.package_id) ?? '';
      if (previous && nextSig === prevSig) return previous;
      return nextSig !== prevSig ? { ...candidate, configuration_revision: randomUUID() } : candidate;
    });
    this.appliedManagedSignatures.clear();
    for (const plugin of next) {
      const sig = managedSignatureFor(plugin.package_id);
      if (sig) this.appliedManagedSignatures.set(plugin.package_id, sig);
    }
    const changed = this.runtimePlugins.filter(
      (previous) => !next.some((plugin) => JSON.stringify(plugin) === JSON.stringify(previous)),
    );
    // Provider replacement changes the routing catalog, not a consumer's service identity.
    // Consumers discover the current contracts through the capability service.
    // Revoke frontend RPC before backend shutdown can reject its in-flight reads or writes.
    for (const [id, host] of this.pluginViewHosts) {
      const current = next.find((plugin) => plugin.package_id === id);
      if (
        current &&
        sourceIdentity(current) === sourceIdentity(host.plugin) &&
        managedSignatureFor(id) === host.managedSignature
      )
        continue;
      this.pluginViewHosts.delete(id);
      await host.destroy(current ? 'replaced' : 'removed');
    }
    if (this.pluginViewPreparations) {
      const nextIds = new Set(next.map((plugin) => plugin.package_id));
      for (const requests of this.pluginViewPreparations.values()) {
        for (const entry of requests.values()) {
          if (!nextIds.has(entry.pluginId)) entry.controller.abort();
        }
      }
    }
    for (const previous of changed) {
      await this.releasePluginWork(previous.package_id);
      this.pluginBrowserAuthorization.cancelPlugin(previous.package_id);
      await this.creditBilling.closePluginRelayStreams(previous.package_id);
      for (const [streamId, id] of this.billedRelayStreams)
        if (id === previous.package_id) this.billedRelayStreams.delete(streamId);
      if (this.builtinCapabilities.isBuiltin(previous.package_id)) {
        this.builtinCapabilities.stop(previous.package_id);
      } else if (previous.runtime_kind === 'native-host') {
        await this.nativeHost.stop(previous.package_id);
      }
      await this.sidecarProcessService?.stopPackage(previous.package_id);
      this.pluginCapabilityCatalog.remove(previous.package_id);
      this.meetingManager?.notifyExportersChanged();
    }
    const validSnapshotFingerprints = new Map<string, string>();
    const currentLocale = resolveSeedLocale(this.store?.languagePreference?.() ?? 'system');
    for (const plugin of next) {
      if (plugin.source !== 'development' && plugin.runtime_kind === 'native-host') {
        validSnapshotFingerprints.set(plugin.package_id, nativePluginSnapshotFingerprint(plugin, currentLocale));
      }
    }
    this.pluginSnapshotCache?.prune(validSnapshotFingerprints);
    for (const def of next) {
      if (this.builtinCapabilities.isBuiltin(def.package_id)) {
        this.pluginCapabilityCatalog.publish(def, this.builtinCapabilities.capabilityDefinitions(def.package_id));
      }
    }
    this.runtimePlugins = next;
    this.meetingManager.notifyExportersChanged();
    await this.sandboxHost.configure(this.runtimePlugins, resolveSeedLocale(this.store.languagePreference()));
    await this.developmentPlugins?.pruneSnapshots();
    await this.pluginInstaller.pruneInactiveVersions();
  }

  private pluginViewAppearance() {
    const preference = this.store.themePreference();
    return {
      locale: resolveSeedLocale(this.store.languagePreference()),
      theme: (preference === 'dark' || (preference === 'system' && nativeTheme?.shouldUseDarkColors)
        ? 'dark'
        : 'light') as 'dark' | 'light',
    };
  }

  private updatePluginViewAppearance() {
    const appearance = this.pluginViewAppearance();
    for (const host of this.pluginViewHosts.values()) host.setAppearance(appearance);
    this.meetingManager.setAppearance(appearance);
    this.browserWorkspace.setTheme(appearance.theme);
  }

  private reportPluginViewFailure(id: string, error: unknown) {
    this.diagnostics.record({
      level: 'error',
      source: 'plugin-host',
      event: 'plugin.view.failed',
      plugin_id: id,
      ...errorDetails(error),
    });
  }

  private ensurePluginView(plugin: SeedPluginRuntimeDefinition) {
    if (this.stopping || !this.runtimePlugins.includes(plugin))
      throw new Error('Plugin view owner is no longer active.');
    let host = this.pluginViewHosts.get(plugin.package_id);
    if (host && !host.active) {
      this.pluginViewHosts.delete(plugin.package_id);
      host = undefined;
    }
    if (!host) {
      const isDevelopment = this.installedPlugins.some(
        (candidate) => candidate.id === plugin.package_id && candidate.source === 'development',
      );
      const managed = this.shouldApplyManagedConfigToPlugin(plugin.package_id, isDevelopment)
        ? this.pluginManagedEntitlements.get(plugin.package_id)
        : undefined;
      host = new SeedPluginViewHost(
        plugin,
        {
          loadData: (id) => this.store.loadPluginData(id),
          saveData: (id, data, revision, assertActive) => this.store.savePluginData(id, data, revision, assertActive),
          reloadService: async (id) => {
            await this.waitForPluginServices();
            const current = this.runtimePlugins.find(
              (candidate) => candidate.package_id === id && candidate.api_version === 2 && candidate.has_service,
            );
            if (!current || !host?.active || this.pluginViewHosts.get(id) !== host)
              throw new Error('Plugin service reload owner is no longer active.');
            // A new service generation reads the same encrypted records; unrelated services keep their identity.
            this.runtimePlugins = this.runtimePlugins.map((candidate) =>
              candidate === current ? { ...candidate, configuration_revision: randomUUID() } : candidate,
            );
            this.pluginCapabilityCatalog.remove(id);
            this.meetingManager?.notifyExportersChanged();
            if (current.runtime_kind === 'sandboxed-web')
              await this.sandboxHost.configure(this.runtimePlugins, resolveSeedLocale(this.store.languagePreference()));
            await this.configureWorker();
          },
          call: async (id, method, args, signal) => {
            if (!plugin.has_service) throw new Error('This plugin does not declare a service.');
            await this.waitForPluginServices();
            signal.throwIfAborted();
            if (!host?.active || this.pluginViewHosts.get(id) !== host)
              throw new Error('Plugin view owner is no longer active.');
            if (plugin.runtime_kind === 'sandboxed-web')
              return await this.sandboxHost.callService(id, method, args, signal);
            const requestId = randomUUID();
            const cancel = () => this.nativeHost.cancel(id, requestId);
            if (signal.aborted) throw signal.reason;
            signal.addEventListener('abort', cancel, { once: true });
            try {
              return await this.nativeHost.call(id, { type: 'service-call', method, arguments: args }, requestId);
            } finally {
              signal.removeEventListener('abort', cancel);
            }
          },
        },
        this.pluginViewAppearance(),
        (error) => this.reportPluginViewFailure(plugin.package_id, error),
        managed
          ? {
              managedConfig: {
                organizationId: managed.organizationId,
                organizationName: managed.organizationName,
                revision: managed.revision,
                values: { ...managed.values },
              },
              ...(managed.displayName ? { displayName: managed.displayName } : {}),
              signature: managed.signature,
            }
          : undefined,
      );
      this.pluginViewHosts.set(plugin.package_id, host);
    }
    return host;
  }

  private async waitForPluginServices() {
    // Follow newer work too when builds/configuration overlap while a page or call is waiting.
    for (;;) {
      const reload = this.pluginReloadWork;
      await reload;
      const ready = this.pluginServicesReady;
      await ready;
      if (reload === this.pluginReloadWork && ready === this.pluginServicesReady) return;
    }
  }

  private async preparePluginView(owner: BrowserWindow, input: { pluginId: string; token: string }) {
    let requests = this.pluginViewPreparations.get(owner);
    if (!requests) this.pluginViewPreparations.set(owner, (requests = new Map()));
    requests.get(input.token)?.controller.abort();
    const controller = new AbortController();
    const entry = { pluginId: input.pluginId, controller };
    requests.set(input.token, entry);
    let cancel!: () => void;
    const cancelled = new Promise<void>((resolve) => {
      cancel = resolve;
      controller.signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      await Promise.race([this.waitForPluginServices(), cancelled]);
      if (
        controller.signal.aborted ||
        this.stopping ||
        owner.isDestroyed() ||
        this.pluginUninstallOperations.has(input.pluginId)
      )
        return null;
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === input.pluginId && candidate.api_version === 2,
      );
      // Publisher type comes from the verified catalog or an explicitly enabled development source.
      if (plugin?.publisher_type !== 'official' || !this.pluginIsAuthorized(plugin.package_id))
        throw new Error('Plugin view is unavailable for background loading.');
      return this.ensurePluginView(plugin).mount(owner, input.token, false);
    } finally {
      controller.signal.removeEventListener('abort', cancel);
      if (requests.get(input.token) === entry) requests.delete(input.token);
      if (!requests.size) this.pluginViewPreparations.delete(owner);
    }
  }

  async mountPluginView(
    owner: BrowserWindow,
    input: { pluginId: string; token: string; background?: boolean; surface?: 'page' | 'popover' },
    senderWebContents?: Electron.WebContents,
  ) {
    if (input.surface === 'popover') {
      await this.waitForPluginServices();
      if (this.stopping || owner.isDestroyed() || this.pluginUninstallOperations.has(input.pluginId)) {
        return null;
      }
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === input.pluginId && candidate.api_version === 2,
      );
      if (!plugin || !this.pluginIsAuthorized(plugin.package_id)) throw new Error('Plugin view is unavailable.');
      const host = this.ensurePluginView(plugin);
      return host.mountPopover(owner, senderWebContents ?? owner.webContents, input.token);
    }
    if (input.background) return this.preparePluginView(owner, input);
    const previous = this.pluginViewMounts.get(owner);
    previous?.controller.abort();
    if (previous && previous.pluginId !== input.pluginId) this.pluginViewHosts.get(previous.pluginId)?.unmount();
    const controller = new AbortController();
    const request = { token: input.token, pluginId: input.pluginId, controller };
    this.pluginViewMounts.set(owner, request);
    let cancel!: () => void;
    const cancelled = new Promise<void>((resolve) => {
      cancel = resolve;
      controller.signal.addEventListener('abort', cancel, { once: true });
    });
    try {
      // A snapshot may reach the renderer before the Connector has started the replacement services.
      await Promise.race([this.waitForPluginServices(), cancelled]);
      if (
        this.stopping ||
        owner.isDestroyed() ||
        this.pluginUninstallOperations.has(input.pluginId) ||
        this.pluginViewMounts.get(owner) !== request
      ) {
        if (this.pluginViewMounts.get(owner) === request) this.pluginViewMounts.delete(owner);
        return null;
      }
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === input.pluginId && candidate.api_version === 2,
      );
      if (!plugin || !this.pluginIsAuthorized(plugin.package_id)) throw new Error('Plugin view is unavailable.');
      const host = this.ensurePluginView(plugin);
      return host.mount(owner, input.token);
    } catch (error) {
      if (controller.signal.aborted) return null;
      if (this.pluginViewMounts.get(owner) === request) this.pluginViewMounts.delete(owner);
      throw error;
    } finally {
      controller.signal.removeEventListener('abort', cancel);
    }
  }

  async sendPluginViewMessage(owner: BrowserWindow, token: string, message: unknown) {
    const host = [...this.pluginViewHosts.values()].find((candidate) => candidate.owns(owner, token));
    if (!host || !this.pluginIsAuthorized(host.plugin.package_id)) throw new Error('Plugin view is unavailable.');
    await host.receive(owner, token, message);
  }

  unmountPluginView(owner: BrowserWindow, token: string, release = false) {
    const popoverHost = [...this.pluginViewHosts.values()].find(
      (candidate) => typeof candidate.hasPopover === 'function' && candidate.hasPopover(token),
    );
    if (popoverHost) {
      popoverHost.unmountPopover(token);
      return;
    }
    if (release) this.pluginViewPreparations.get(owner)?.get(token)?.controller.abort();
    const request = this.pluginViewMounts.get(owner);
    if (request?.token === token) {
      this.pluginViewMounts.delete(owner);
      request.controller.abort();
      this.pluginViewHosts.get(request.pluginId)?.unmount();
    }
    if (release) {
      const host = [...this.pluginViewHosts.values()].find((candidate) => candidate.owns(owner, token));
      if (host) {
        this.pluginViewHosts.delete(host.plugin.package_id);
        return host.destroy('removed');
      }
    }
  }

  private async releasePluginWork(packageId: string, failed = false) {
    this.cloudResources.closePlugin(packageId);
    this.pluginEvents.closePlugin(packageId);
    await this.audioService.releasePlugin(packageId);
    this.systemNotifications.clear(packageId);
    for (const calls of [this.sandboxCalls, this.capabilityCalls])
      for (const [key, call] of calls) if (key.startsWith(packageId + ':')) call.abort();
    for (const [key, activity] of this.sandboxTasks)
      if (key.startsWith(packageId + ':')) {
        this.sandboxTasks.delete(key);
        await this.handleWorkerEvent({ type: 'task.changed', ...activity, phase: failed ? 'failed' : 'completed' });
      }
  }

  private async invokePluginBroker(
    packageId: string,
    service: string,
    argumentsValue: Record<string, unknown>,
    assertActive?: () => void,
    trace?: DiagnosticTraceContext,
  ): Promise<unknown> {
    assertActive?.();
    if (service === 'seed.cloud.resources') return this.cloudResources.invoke(packageId, argumentsValue, assertActive);
    if (service === 'seed.agent') {
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === packageId && candidate.api_version === 2 && candidate.has_service,
      );
      if (!plugin || !this.pluginIsAuthorized(packageId) || !plugin.permissions.includes('agent.sessions')) {
        throw Object.assign(new Error('插件未声明 agent.sessions 权限，无法调用内置 Agent。'), {
          code: 'broker_permission_denied',
        });
      }
      return await this.invokePluginAgentService(packageId, argumentsValue);
    }
    if (service === 'seed.user-profile') {
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === packageId && candidate.api_version === 2 && candidate.has_service,
      );
      if (!plugin || !this.pluginIsAuthorized(packageId))
        throw Object.assign(new Error('Plugin user profile access is unavailable.'), {
          code: 'broker_permission_denied',
        });
      z.object({ operation: z.literal('read') })
        .strict()
        .parse(Object.fromEntries(Object.entries(argumentsValue).filter(([key]) => key !== 'package_id')));
      const activeOrg = typeof this.resolveActiveOrganization === 'function' ? this.resolveActiveOrganization() : null;
      return pluginUserProfile(this.user, activeOrg);
    }
    if (service === 'seed.managed-config') {
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === packageId && candidate.api_version === 2 && candidate.has_service,
      );
      if (!plugin || !this.pluginIsAuthorized(packageId))
        throw Object.assign(new Error('Plugin managed configuration access is unavailable.'), {
          code: 'broker_permission_denied',
        });
      z.object({ operation: z.literal('read') })
        .strict()
        .parse(Object.fromEntries(Object.entries(argumentsValue).filter(([key]) => key !== 'package_id')));
      const isDevelopment = this.installedPlugins.some(
        (candidate) => candidate.id === packageId && candidate.source === 'development',
      );
      if (!this.shouldApplyManagedConfigToPlugin(packageId, isDevelopment)) return null;
      const managed = this.pluginManagedEntitlements.get(packageId);
      if (!managed) return null;
      return {
        organizationId: managed.organizationId,
        organizationName: managed.organizationName,
        revision: managed.revision,
        values: { ...managed.values },
      };
    }
    if (service === 'seed.network.resolve-proxy') {
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === packageId && candidate.has_service,
      );
      if (
        !plugin ||
        !this.pluginIsAuthorized(packageId) ||
        !plugin.permissions.some((permission) =>
          ['network.connect.internet', 'network.connect.lan', 'network.connect.loopback'].includes(permission),
        )
      )
        throw Object.assign(new Error('Plugin network permission is unavailable.'), {
          code: 'broker_permission_denied',
        });
      const url = new URL(z.string().max(2048).parse(argumentsValue.url));
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
        throw new Error('Proxy resolution requires an HTTP(S) URL without credentials.');
      const proxy = await session.defaultSession.resolveProxy(url.origin);
      assertActive?.();
      if (!this.runtimePlugins.includes(plugin)) throw new Error('Proxy resolution owner is no longer active.');
      return { proxy };
    }
    if (service === 'seed.plugin-events')
      return await this.pluginEvents.invoke(packageId, argumentsValue, assertActive);
    if (service === 'seed.plugin-event') {
      if (!this.runtimePlugins.some((plugin) => plugin.package_id === packageId && plugin.api_version === 2))
        throw new Error('Plugin event owner is not running.');
      const event = z
        .object({ name: z.string().regex(/^[a-z][a-zA-Z0-9._-]{0,127}$/), data: z.unknown() })
        .strict()
        .parse(Object.fromEntries(Object.entries(argumentsValue).filter(([key]) => key !== 'package_id')));
      if (JSON.stringify(event).length > 1_048_576) throw new Error('Plugin event exceeds size limit.');
      this.pluginViewHosts.get(packageId)?.sendEvent(event.name, event.data);
      if (event.name === 'connection.changed') {
        void this.workbenchRuntime?.call?.({ type: 'edge.auth_reset' }).catch(() => undefined);
        this.experienceTipsRouter.reset();
        this.emit({ type: 'experience.articles.changed' });
        this.emit({ type: 'experience.review.changed' });
        this.emit({ type: 'experience.comments.changed' });
        if (this.findEnterpriseConnectorPlugins('workbench_cloud').some((plugin) => plugin.package_id === packageId)) {
          void Promise.resolve(this.syncWorkbenchBadgesBestEffort(packageId)).then((res) => {
            if (res?.entries?.some((entry) => entry.badges.some((b) => b.count > 0 || b.dot))) {
              this.emit?.({ type: 'home.changed' });
            }
          });
          void this.refreshModelCatalog();
          if (this.hasEnterpriseBrandingProvider(packageId)) {
            void this.refreshEnterpriseBranding({ force: true });
          }
        }
      }
      if (event.name === 'branding.changed') {
        if (!this.hasEnterpriseBrandingProvider(packageId)) {
          return null;
        }
        void this.refreshEnterpriseBranding({ force: true });
        return null;
      }
      if (event.name === 'workbench.badges.changed') {
        if (!this.findEnterpriseConnectorPlugins('workbench_cloud').some((plugin) => plugin.package_id === packageId)) {
          return null;
        }
        const badgeItemSchema = z.object({
          workbench_id: z.string().min(1),
          count: z.number().int().min(0).max(9999),
          dot: z.boolean(),
          tone: z.enum(['danger', 'warning', 'info', 'neutral']),
          auto_clear_on_focus: z.boolean(),
          updated_at: z.string().min(1),
        });
        const parsed = z
          .object({
            mode: z.enum(['snapshot', 'delta']),
            badges: z.array(badgeItemSchema).max(500),
          })
          .parse(event.data);
        this.recordWorkbenchBadges(packageId, parsed.mode, parsed.badges);
        this.emit({
          type: 'workbench.badges.changed',
          mode: parsed.mode,
          providerPluginId: packageId,
          badges: parsed.badges,
        });
        this.emit({ type: 'home.changed' });
      }
      return null;
    }
    if (service === 'seed.plugin-capabilities') {
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === packageId && candidate.api_version === 2,
      );
      if (!plugin) throw new Error('Code capability owner is not running.');
      this.pluginCapabilityCatalog.publish(plugin, argumentsValue.definitions);
      this.pluginEvents.reconcile();
      this.meetingManager?.notifyExportersChanged();
      this.notifyDynamicCapabilitiesChangedIfApplicable(plugin);
      void this.publishSnapshot().catch(() => undefined);
      // Sandboxed registrations are code-owned too. Refresh the authoritative router on publication or withdrawal.
      if (plugin.runtime_kind === 'sandboxed-web') this.configureWorker();
      if (
        this.pluginCapabilityCatalog
          .capabilities(plugin)
          .some((cap) => cap.id === 'workbench_cloud')
      ) {
        void this.syncWorkbenchBadgesBestEffort(packageId);
        if (this.hasEnterpriseBrandingProvider(packageId) && this.enterpriseBrandingFetchedAt === 0) {
          void this.refreshEnterpriseBranding({ force: true });
        }
      }
      return null;
    }
    if (service === 'seed.local.relay.prepare' || service === 'seed.local.relay') {
      if (this.isEnterpriseCloudMode()) {
        throw Object.assign(
          new Error('当前处于企业 Edge 模式，不使用云端个人积分；如需使用请切换至个人账号。'),
          { code: 'enterprise_cloud_credits_disabled' },
        );
      }
      const plugin = this.runtimePlugins.find((candidate) => candidate.package_id === packageId);
      return invokeLocalCreditRelay(
        this.creditBilling,
        plugin ? this.pluginCapabilityCatalog.withCapabilities(plugin) : undefined,
        service,
        argumentsValue,
      );
    }
    if (
      service === 'seed.cloud.relay' ||
      service === 'seed.cloud.control' ||
      service === 'seed.cloud.models' ||
      service === 'seed.cloud.status' ||
      ['seed.cloud.relay.stream.start', 'seed.cloud.relay.stream.next', 'seed.cloud.relay.stream.close'].includes(
        service,
      )
    ) {
      const plugin = this.runtimePlugins.find((candidate) => candidate.package_id === packageId);
      if (!plugin?.permissions.includes('cloud.relay')) {
        throw Object.assign(new Error('插件未声明云转发权限。'), { code: 'broker_permission_denied' });
      }
      if (service === 'seed.cloud.relay.stream.next' || service === 'seed.cloud.relay.stream.close') {
        const streamId = z.string().uuid().parse(argumentsValue.stream_id);
        if (service.endsWith('.next')) {
          const result = await this.creditBilling.nextRelayStream(packageId, streamId);
          if (result.done) {
            const billingPluginId = this.billedRelayStreams.get(streamId);
            this.billedRelayStreams.delete(streamId);
            if (billingPluginId && result.billing)
              this.recordRelayCharge(billingPluginId, result.billing.charged_amount);
          }
          return result;
        }
        this.billedRelayStreams.delete(streamId);
        return this.creditBilling.closeRelayStream(packageId, streamId);
      }
      const input = z
        .object({
          capability_id: z.string().regex(/^[a-z][a-z0-9._-]*$/),
          method: z.string().regex(/^[a-z][a-z0-9._-]*$/),
          ...(service === 'seed.cloud.status' ? { refresh: z.boolean().optional() } : {}),
          ...(service === 'seed.cloud.control' ? { payload: z.record(z.string(), z.unknown()) } : {}),
          ...(service === 'seed.cloud.relay' || service === 'seed.cloud.relay.stream.start'
            ? {
                call_id: z.string().uuid().optional(),
                model_id: z.string().trim().min(1).max(200).optional(),
                payload: z.record(z.string(), z.unknown()),
              }
            : {}),
        })
        .parse(argumentsValue);
      const declared = this.pluginCapabilityCatalog
        .capabilities(plugin)
        .find((capability) => capability.id === input.capability_id)
        ?.methods.find((method) => method.name === input.method);
      if (
        !declared ||
        declared.annotations?.['billing.settlement'] !== 'cloud_relay' ||
        typeof declared.annotations?.['billing.relay_template'] !== 'string'
      ) {
        throw Object.assign(new Error('云转发能力未在插件中声明。'), { code: 'broker_permission_denied' });
      }
      const billingProduct =
        typeof declared.annotations?.['billing.product'] === 'string'
          ? declared.annotations['billing.product']
          : '';
      if (service === 'seed.cloud.status') {
        return await this.checkCloudRelayStatus(
          billingProduct,
          (input as { refresh?: boolean }).refresh === true,
        );
      }
      if (this.isEnterpriseCloudMode()) {
        if (service === 'seed.cloud.relay' && billingProduct === 'web.search') {
          return await this.invokeEnterpriseWebRelay(
            'web.search',
            'ai_web_search',
            { payload: (input as { payload: Record<string, unknown> }).payload },
            '组织 Edge 尚未配置联网搜索服务，请联系组织管理员在 Edge 后台配置。',
          );
        }
        if (service === 'seed.cloud.relay' && billingProduct === 'web.read') {
          return await this.invokeEnterpriseWebRelay(
            'web.read',
            'ai_web_read',
            { payload: (input as { payload: Record<string, unknown> }).payload },
            '组织 Edge 尚未配置网页读取服务，请联系组织管理员在 Edge 后台配置。',
          );
        }
        throw Object.assign(
          new Error('当前处于企业 Edge 模式，不使用云端个人积分；如需使用请切换至个人账号。'),
          { code: 'enterprise_cloud_credits_disabled' },
        );
      }
      if (service === 'seed.cloud.models')
        return this.creditBilling.models({
          plugin_id: packageId,
          capability_id: input.capability_id,
          method: input.method,
        });
      const {
        call_id: callId,
        payload,
        model_id: modelId,
      } = input as typeof input & {
        call_id?: string;
        model_id?: string;
        payload: Record<string, unknown>;
      };
      if (service === 'seed.cloud.control')
        return this.creditBilling.relayControl({
          plugin_id: packageId,
          plugin_version: plugin.version,
          capability_id: input.capability_id,
          method: input.method,
          payload,
        });
      const body = JSON.stringify(payload);
      const relay =
        service === 'seed.cloud.relay.stream.start'
          ? this.creditBilling.startRelayStream.bind(this.creditBilling)
          : this.creditBilling.relay.bind(this.creditBilling);
      if (callId)
        return relay({
          call_id: callId,
          plugin_id: packageId,
          capability_id: input.capability_id,
          method: input.method,
          payload,
        });
      const preparation = await this.creditBilling.prepare({
        invocation_id: randomUUID(),
        plugin_id: packageId,
        plugin_version: plugin.version,
        capability_id: input.capability_id,
        method: input.method,
        ...(modelId ? { model_id: modelId } : {}),
        arguments_sha256: createHash('sha256').update(body).digest('hex'),
      });
      if (!preparation.billable) {
        throw Object.assign(new Error('此云转发能力尚未配置积分价格。'), { code: 'credit_price_unavailable' });
      }
      try {
        const result = await relay({
          call_id: preparation.call_id,
          plugin_id: packageId,
          capability_id: input.capability_id,
          method: input.method,
          payload,
        });
        if (service === 'seed.cloud.relay.stream.start') {
          const streamId = z
            .string()
            .uuid()
            .parse((result as { stream_id?: unknown }).stream_id);
          this.billedRelayStreams.set(streamId, packageId);
        } else {
          const billing = 'billing' in result ? result.billing : undefined;
          if (billing) this.recordRelayCharge(packageId, billing.charged_amount);
        }
        return result;
      } catch (error) {
        await this.creditBilling.cancel(preparation.call_id).catch(() => undefined);
        throw error;
      }
    }
    if (service === 'seed.capabilities.cancel') {
      this.capabilityCalls.get(packageId + ':' + z.string().uuid().parse(argumentsValue.call_id))?.abort();
      return null;
    }
    if (service === 'seed.capabilities.list' || service === 'seed.capabilities.invoke') {
      if (!this.runtimePlugins.some((plugin) => plugin.package_id === packageId && plugin.has_service)) {
        throw new Error('Plugin capability caller is unavailable.');
      }
      if (service === 'seed.capabilities.list') return await this.connector.queryPluginCapabilities(packageId);
      const key = packageId + ':' + z.string().uuid().parse(argumentsValue.call_id);
      if (this.capabilityCalls.has(key)) throw new Error('Duplicate capability call.');
      const controller = new AbortController();
      this.capabilityCalls.set(key, controller);
      try {
        return await this.connector.invokePluginCapability(
          packageId,
          argumentsValue.invocation as import('@motus-ai/seed-sdk').SeedPluginCapabilityInvocation,
          Array.isArray(argumentsValue.chain)
            ? argumentsValue.chain.filter((x): x is string => typeof x === 'string')
            : [],
          controller.signal,
          trace,
          typeof argumentsValue.invocation_scope_id === 'string' ? argumentsValue.invocation_scope_id : undefined,
        );
      } finally {
        this.capabilityCalls.delete(key);
      }
    }
    if (service === 'seed.plugin-task') {
      if (!this.runtimePlugins.some((plugin) => plugin.package_id === packageId && plugin.has_service))
        throw new Error('Plugin task owner is not running.');
      const id = z.string().min(1).max(128).parse(argumentsValue.id);
      const key = packageId + ':' + id;
      const phase = z.enum(['started', 'completed', 'failed']).parse(argumentsValue.phase);
      if (phase === 'started') {
        assertActive?.();
        if (this.sandboxTasks.has(key)) throw new Error('Duplicate plugin task.');
        if ([...this.sandboxTasks.keys()].filter((key) => key.startsWith(packageId + ':')).length >= 64)
          throw new Error('Too many plugin tasks.');
        const activity = {
          requestId: randomUUID(),
          taskId: id,
          operation: z
            .string()
            .max(200)
            .parse(argumentsValue.label ?? packageId),
        };
        this.sandboxTasks.set(key, activity);
        await this.handleWorkerEvent({ type: 'task.changed', ...activity, phase });
      } else {
        const activity = this.sandboxTasks.get(key);
        if (activity) {
          this.sandboxTasks.delete(key);
          await this.handleWorkerEvent({ type: 'task.changed', ...activity, phase });
        }
      }
      return null;
    }
    if (service === 'seed.plugin.audit' || service === 'seed.plugin.diagnostic') {
      const plugin = this.runtimePlugins.find((candidate) => candidate.package_id === packageId);
      const handler = this.hostServices.get(service);
      if (!plugin || !handler) throw new Error('插件上报服务不可用。');
      return await handler({ ...argumentsValue, package_id: packageId, plugin_version: plugin.version });
    }
    if (service === 'seed.plugin-authorization') {
      const handler = this.hostServices.get(service);
      if (!handler) throw new Error('插件浏览器授权服务不可用。');
      return await handler({ ...argumentsValue, package_id: packageId });
    }
    if (service === 'seed.plugin-settings') {
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === packageId && candidate.api_version === 2,
      );
      if (!plugin) throw new Error('Plugin settings owner is not running with the class-based API.');
      const input = Object.fromEntries(Object.entries(argumentsValue).filter(([key]) => key !== 'package_id'));
      const result = await this.withPluginConfigurationWrite(packageId, () =>
        invokePluginSettings(this.store, packageId, input, () => {
          assertActive?.();
          if (!this.runtimePlugins.includes(plugin)) throw new Error('Plugin settings owner changed before saving.');
        }),
      );
      if ((input as { operation?: string }).operation === 'save') {
        this.workbenchDatasetCatalogCache = null;
        this.workbenchMentionSourcesCache = null;
      }
      return result;
    }
    if (service === 'seed.plugin-data') {
      const plugin = this.runtimePlugins.find((candidate) => candidate.package_id === packageId);
      if (!plugin) throw new Error('Plugin data owner is not running.');
      if (argumentsValue.operation === 'load') return await this.store.loadPluginData(packageId);
      if (argumentsValue.operation !== 'save') throw new Error('Unknown plugin data operation.');
      const revision = z.number().int().nonnegative().parse(argumentsValue.revision);
      return await this.store.savePluginData(packageId, argumentsValue.data, revision, () => {
        assertActive?.();
        if (!this.runtimePlugins.includes(plugin)) throw new Error('Plugin data owner changed before saving.');
      });
    }
    if (service === 'seed.plugin-secret') {
      const handler = this.hostServices.get(service);
      if (!handler) throw new Error('插件私密凭据服务不可用。');
      return await handler({ ...argumentsValue, package_id: packageId });
    }
    if (service === 'seed.broker.files.invoke') {
      const method = String(argumentsValue.method || '');
      const plugin = this.runtimePlugins.find((candidate) => candidate.package_id === packageId);
      const permissions = fileBrokerPermissions(method);
      if (!plugin || !permissions || permissions.some((permission) => !plugin.permissions.includes(permission))) {
        throw Object.assign(new Error('插件未声明文件操作所需权限。'), { code: 'broker_permission_denied' });
      }
      const request =
        argumentsValue.request && typeof argumentsValue.request === 'object'
          ? (argumentsValue.request as import('@motus-ai/seed-sdk').SeedInvocation)
          : null;
      if (!method || !request) throw new Error('文件 Broker 请求无效。');
      return await this.fileBroker.invoke(method, request, assertActive, packageId);
    }
    if (service === 'seed.screen') {
      const plugin = this.runtimePlugins.find((candidate) => candidate.package_id === packageId);
      const { package_id: _packageId, ...request } = argumentsValue;
      return await this.screenCaptureService.invoke(request, plugin?.permissions ?? []);
    }
    if (service === 'seed.notifications') {
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === packageId && candidate.api_version === 2 && candidate.has_service,
      );
      if (!plugin?.permissions.includes('system.notifications') || !this.pluginIsAuthorized(packageId))
        throw Object.assign(new Error('Plugin system notification permission is unavailable.'), {
          code: 'broker_permission_denied',
        });
      const { package_id: _packageId, ...request } = argumentsValue;
      return await this.systemNotifications.invoke(packageId, request, {
        plugin,
        enabled: () => !this.stopping && this.store.systemNotificationsEnabled(),
        silent: () => this.store.notificationPreferences?.().sound === 'silent',
        assertActive: () => {
          assertActive?.();
          if (!this.runtimePlugins.includes(plugin) || !this.pluginIsAuthorized(packageId))
            throw new Error('System notification owner is no longer running.');
        },
        activate: (target) => {
          this.activateMainWindow();
          void this.requestNavigation(target).catch((error: unknown) => {
            this.diagnostics.record({
              level: 'warn',
              source: 'main',
              event: 'notification.activation.failed',
              plugin_id: packageId,
              message: error instanceof Error ? error.message : String(error),
            });
          });
        },
      });
    }
    if (service === 'seed.shell.open-url') {
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === packageId && candidate.api_version === 2 && candidate.has_service,
      );
      if (!plugin?.permissions.includes('shell.open-url') || !this.pluginIsAuthorized(packageId))
        throw Object.assign(new Error('Plugin browser permission is unavailable.'), {
          code: 'broker_permission_denied',
        });
      let url: URL;
      try {
        const value = argumentsValue.url;
        if (typeof value !== 'string' || value.length > 16384 || /[\u0000-\u0020\u007f]/.test(value)) throw new Error();
        url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
      } catch {
        throw Object.assign(new Error('Opening a browser requires an HTTP(S) URL without credentials.'), {
          code: 'broker_url_denied',
        });
      }
      try {
        await shell.openExternal(url.href);
      } catch {
        throw Object.assign(new Error('Unable to open the system browser.'), { code: 'broker_open_url_failed' });
      }
      assertActive?.();
      if (!this.runtimePlugins.includes(plugin) || !this.pluginIsAuthorized(packageId))
        throw Object.assign(new Error('Browser request owner is no longer active.'), { code: 'broker_owner_inactive' });
      return { opened: true };
    }
    if (service === 'seed.shell.open-path') {
      const plugin = this.runtimePlugins.find((candidate) => candidate.package_id === packageId);
      if (!plugin?.permissions.includes('shell.open-path') || !this.pluginIsAuthorized(packageId))
        throw Object.assign(new Error('插件未声明打开路径权限。'), { code: 'broker_permission_denied' });
      const messages = nativeMenuMessages(this.store.languagePreference());
      const input = Object.fromEntries(Object.entries(argumentsValue).filter(([key]) => key !== 'package_id'));
      return openPluginPath(join(app.getPath('userData'), 'plugin-data', packageId), input, {
        window: this.window(), title: messages.openWith, applicationLabel: messages.application,
        assertActive: () => {
          assertActive?.();
          if (!this.runtimePlugins.includes(plugin) || !this.pluginIsAuthorized(packageId))
            throw Object.assign(new Error('File action owner is no longer active.'), { code: 'broker_owner_inactive' });
        },
      });
    }
    if (service === 'seed.process') {
      return await this.sidecarProcessService.invoke(packageId, argumentsValue);
    }
    if (service === 'seed.audio') {
      const plugin = this.runtimePlugins.find((candidate) => candidate.package_id === packageId);
      if (!plugin?.permissions.includes('device.audio.capture'))
        throw Object.assign(new Error('插件未声明音频采集权限。'), { code: 'broker_permission_denied' });
      const result = await this.audioService.invoke(
        argumentsValue,
        packageId,
        plugin.runtime_kind === 'native-host' && typeof argumentsValue.activity_task_id === 'string'
          ? argumentsValue.activity_task_id
          : undefined,
      );
      if (String(argumentsValue.operation).startsWith('stream.')) assertActive?.();
      return result;
    }
    throw new Error(`Seed 不支持 Broker 服务：${service}`);
  }

  private recordRelayCharge(pluginId: string, chargedAmount: number) {
    const plugin = this.runtimePlugins.find((candidate) => candidate.package_id === pluginId);
    this.diagnostics.record({
      level: 'info',
      source: 'main',
      event: 'credit.settled',
      message: 'Cloud relay credit settlement recorded.',
      plugin_id: pluginId,
      plugin_version: plugin?.version,
      operation: 'credit.settled',
      details: {
        credit_charged_amount: chargedAmount,
        ...(plugin?.name ? { plugin_name_en_us: plugin.name.en_US, plugin_name_zh_hans: plugin.name.zh_Hans } : {}),
      },
    });
  }

  async callBuiltinAgent<T = unknown>(operation: BuiltinAgentOperation, signal?: AbortSignal): Promise<T> {
    const activeOrgId = this.activeOrganizationId ?? null;
    let scopedOperation = operation;
    if (
      operation.type === 'settings.snapshot' ||
      operation.type === 'memory.view' ||
      operation.type === 'memory.set_mode' ||
      operation.type === 'memory.confirm' ||
      operation.type === 'memory.reject' ||
      operation.type === 'memory.remove' ||
      operation.type === 'memory.clear'
    ) {
      if (operation.organization_id === undefined) {
        scopedOperation = { ...operation, organization_id: activeOrgId };
      }
    } else if (operation.type === 'memory.upsert') {
      const nextOrgId =
        operation.organization_id !== undefined
          ? operation.organization_id
          : operation.layer === 'recent'
            ? activeOrgId
            : undefined;
      scopedOperation = {
        ...operation,
        ...(nextOrgId !== undefined ? { organization_id: nextOrgId } : {}),
        ...(operation.view_organization_id === undefined ? { view_organization_id: activeOrgId } : {}),
      };
    }
    return await this.agentRuntime.call<T>(scopedOperation, signal);
  }

  private async invokePluginAgentService(packageId: string, args: Record<string, unknown>): Promise<unknown> {
    const operation = z.string().min(1).parse(args.operation);
    switch (operation) {
      case 'models.list':
        return await this.agentRuntime.call({ type: 'models.list' });
      case 'skills.list':
        return await this.agentRuntime.call({ type: 'skills.list' });
      case 'sessions.open': {
        const input = z
          .object({
            context_id: z.string().min(1).max(256),
            reset: z.boolean().optional(),
            visibility: z.string().max(64).optional(),
            skill_paths: z.array(z.string().min(1).max(1024)).max(16).optional(),
            cwd: z.string().min(1).max(1024).optional(),
          })
          .parse(args);
        return await this.agentRuntime.call({
          type: 'sessions.open',
          owner_id: packageId,
          profile: 'plugin-channel',
          ...input,
        });
      }
      case 'sessions.get': {
        const input = z
          .object({ context_id: z.string().min(1).max(256), session_id: z.string().min(1).max(256).optional() })
          .parse(args);
        return await this.agentRuntime.call({ type: 'sessions.get', owner_id: packageId, ...input });
      }
      case 'sessions.reset': {
        const input = z
          .object({ context_id: z.string().min(1).max(256), cwd: z.string().min(1).max(1024).optional() })
          .parse(args);
        return await this.agentRuntime.call({ type: 'sessions.reset', owner_id: packageId, ...input });
      }
      case 'sessions.read_resource': {
        const input = z
          .object({
            context_id: z.string().min(1).max(256),
            session_id: z.string().min(1).max(256),
            uri: z.string().min(1).max(2048),
          })
          .parse(args);
        return await this.agentRuntime.call({ type: 'sessions.read_resource', owner_id: packageId, ...input });
      }
      case 'contexts.list':
        return await this.agentRuntime.call({ type: 'contexts.list', owner_id: packageId });
      case 'contexts.delete': {
        const input = z.object({ context_id: z.string().min(1).max(256) }).parse(args);
        return await this.agentRuntime.call({ type: 'contexts.delete', owner_id: packageId, ...input });
      }
      case 'events.append': {
        const input = z
          .object({
            context_id: z.string().min(1).max(256),
            session_id: z.string().min(1).max(256),
            event_id: z.string().min(1).max(256).optional(),
            role: z.enum(['user', 'assistant', 'system']).optional(),
            text: z.string().max(200_000),
          })
          .parse(args);
        return await this.agentRuntime.call({ type: 'events.append', owner_id: packageId, ...input });
      }
      case 'messages.submit': {
        const input = z
          .object({
            context_id: z.string().min(1).max(256),
            session_id: z.string().min(1).max(256),
            text: z.string().max(200_000),
            model: z.string().min(1).max(200).optional(),
            thinking: z.string().min(1).max(64).optional(),
            skill_ids: z.array(z.string().min(1).max(64)).max(16).optional(),
            attachments: z.array(z.unknown()).max(32).optional(),
            event_id: z.string().min(1).max(256).optional(),
            tool_policy: z.enum(['default', 'all', 'read_only', 'attachments_only', 'none']).optional(),
            mode: z.enum(['chat', 'task']).optional(),
            question_mode: z.enum(['interactive', 'conversation']).optional(),
            session_control: z.enum(['manual', 'agent']).optional(),
            cwd: z.string().min(1).max(1024).optional(),
          })
          .refine((value) => value.text.trim().length > 0 || (value.attachments?.length ?? 0) > 0, {
            message: 'Either text or attachments must be provided.',
          })
          .parse(args);
        return await this.agentRuntime.call({
          type: 'messages.submit',
          owner_id: packageId,
          profile: 'plugin-channel',
          ...input,
        });
      }
      case 'runs.get': {
        const input = z.object({ run_id: z.string().min(1).max(256) }).parse(args);
        return await this.agentRuntime.call({ type: 'runs.get', owner_id: packageId, ...input });
      }
      case 'runs.wait': {
        const input = z
          .object({
            run_id: z.string().min(1).max(256),
            timeout_ms: z.number().int().min(50).max(600_000).optional(),
          })
          .parse(args);
        return await this.agentRuntime.call({ type: 'runs.wait', owner_id: packageId, ...input });
      }
      case 'runs.events': {
        const input = z
          .object({
            run_id: z.string().min(1).max(256),
            after: z.number().int().min(0).optional(),
            wait_ms: z.number().int().min(0).max(30_000).optional(),
          })
          .parse(args);
        return await this.agentRuntime.call({ type: 'runs.events', owner_id: packageId, ...input });
      }
      case 'interactions.respond': {
        const input = z
          .object({
            context_id: z.string().min(1).max(256),
            session_id: z.string().min(1).max(256),
            interaction_id: z.string().min(1).max(256),
            kind: z.literal('question'),
            answer: z.string().trim().min(1).max(20_000),
          })
          .parse(args);
        const session = await this.agentRuntime.call<{
          run?: BuiltinAgentRunState;
          pending_question?: BuiltinAgentPendingQuestion;
        }>({
          type: 'sessions.get',
          owner_id: packageId,
          context_id: input.context_id,
          session_id: input.session_id,
        });
        const pendingQuestion = session.run?.pending_question ?? session.pending_question;
        if (!pendingQuestion || pendingQuestion.question_id !== input.interaction_id) {
          throw Object.assign(new Error('Agent interaction is no longer pending or belongs to another caller.'), {
            code: 'invalid_request',
          });
        }
        const item = pendingQuestion.questions[0];
        const isListedOption = Boolean(item?.options?.some((option) => option.label === input.answer));
        const responseItems: BuiltinAgentQuestionResponseItem[] = item
          ? [
              {
                question_id: item.id,
                question: item.question,
                selected: isListedOption ? [input.answer] : [],
                ...(!isListedOption ? { other_text: input.answer } : {}),
              },
            ]
          : [
              {
                question_id: input.interaction_id,
                question: '',
                selected: [],
                other_text: input.answer,
              },
            ];
        await this.agentRuntime.call({
          type: 'runs.answer_question',
          owner_id: packageId,
          run_id: pendingQuestion.run_id,
          question_id: input.interaction_id,
          answers: responseItems,
        });
        return { responded: true };
      }
      case 'runs.cancel': {
        const input = z.object({ run_id: z.string().min(1).max(256) }).parse(args);
        return await this.agentRuntime.call({ type: 'runs.cancel', owner_id: packageId, ...input });
      }
      default:
        throw Object.assign(new Error(`Unsupported seed.agent operation: ${operation}`), {
          code: 'invalid_agent_operation',
        });
    }
  }

  private async invokeBuiltinAgentHostService(service: string, argumentsValue: Record<string, unknown>): Promise<unknown> {
    if (service === 'seed.workbench.invoke') {
      const operation = z.object({ type: z.string().min(1).max(64) }).passthrough().parse(argumentsValue.operation);
      if (operation.type === 'local_file.list') {
        const listInput = z
          .object({
            type: z.literal('local_file.list'),
            path: z.string().min(1).max(4_096),
            entryPath: z.string().max(1024).optional(),
            limit: z.number().int().min(1).max(200).optional(),
          })
          .parse(operation);
        return await this.workbenchLocalFiles.list(listInput);
      }
      if (operation.type === 'local_file.read') {
        const readInput = z
          .object({
            type: z.literal('local_file.read'),
            path: z.string().min(1).max(4_096),
            entryPath: z.string().max(1024).optional(),
            sheet: z.string().max(256).optional(),
            offset: z.number().int().min(0).max(1_000_000).optional(),
            limit: z.number().int().min(1).max(400).optional(),
          })
          .parse(operation);
        return await this.workbenchLocalFiles.read(readInput);
      }
      if (operation.type === 'dataset.preview') {
        const previewInput = z
          .object({
            type: z.literal('dataset.preview'),
            datasetId: z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/),
            providerPluginId: z.string().min(1).max(128).optional(),
            limit: z.number().int().min(1).max(20).optional(),
            select: z.array(z.string().min(1).max(64)).max(100).optional(),
            filters: z
              .array(
                z.object({
                  field: z.string().min(1).max(64),
                  op: z.string().min(1).max(32),
                  value: z.unknown(),
                }),
              )
              .max(32)
              .optional(),
            sort: z
              .array(
                z.object({
                  field: z.string().min(1).max(64),
                  direction: z.enum(['asc', 'desc']).optional(),
                }),
              )
              .max(6)
              .optional(),
          })
          .parse(operation);
        return await this.runWorkbenchDatasetPreview(previewInput);
      }
      if (operation.type === 'copilot.state.get') {
        const stateInput = z
          .object({
            type: z.literal('copilot.state.get'),
            appId: z.string().min(1).max(64),
          })
          .parse(operation);
        const state = this.workbenchCopilotState.get(stateInput.appId);
        return (
          state ?? {
            actions: [],
            context: {},
            copilot: null,
            updatedAt: null,
          }
        );
      }
      if (operation.type === 'copilot.action.invoke') {
        const invokeInput = z
          .object({
            type: z.literal('copilot.action.invoke'),
            appId: z.string().min(1).max(64),
            action: z.string().min(1).max(128),
            args: z.record(z.string(), z.unknown()).optional(),
          })
          .parse(operation);
        return await this.invokeWorkbenchCopilotAction(invokeInput);
      }
      if (operation.type === 'page.inspect') {
        const inspectInput = z
          .object({
            type: z.literal('page.inspect'),
            appId: z.string().min(1).max(64),
            includeVisual: z.boolean().optional(),
            selector: z.string().max(300).optional(),
          })
          .parse(operation);
        return await this.runWorkbenchPageInspect(inspectInput);
      }
      if (operation.type === 'dataset.query') {
        const safeAlias = z
          .string()
          .regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/, '别名仅允许英文字母、数字和下划线，且以字母或下划线开头');
        const filterOpSchema = z.enum([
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
        const filterItemSchema = z.object({
          field: z.string().min(1).max(128),
          op: filterOpSchema,
          value: z.unknown().optional(),
        });
        const joinSpecSchema = z.object({
          dataset: z.string().min(1).max(128),
          as: safeAlias,
          type: z.enum(['inner', 'left']).optional(),
          on: z
            .array(
              z.object({
                left_field: z.string().min(1).max(128),
                right_field: z.string().min(1).max(128),
              }),
            )
            .min(1)
            .max(4),
          filters: z.array(filterItemSchema).max(16).optional(),
        });
        const datasetQueryInputSchema = z.object({
          type: z.literal('dataset.query'),
          appId: z.string().min(1).max(64).optional(),
          datasetId: z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/),
          providerPluginId: z.string().min(1).max(128).optional(),
          query: z
            .object({
              select: z.array(z.string().min(1).max(128)).max(100).optional(),
              filters: z.array(filterItemSchema).max(32).optional(),
              search: z
                .object({
                  text: z.string().min(1).max(200),
                  fields: z.array(z.string().min(1).max(128)).max(24).optional(),
                })
                .optional(),
              joins: z.array(joinSpecSchema).max(3).optional(),
              group_by: z.array(z.string().min(1).max(128)).max(16).optional(),
              time_buckets: z
                .array(
                  z.object({
                    field: z.string().min(1).max(128),
                    bucket: z.enum(['day', 'week', 'month', 'quarter', 'year']),
                    as: safeAlias,
                  }),
                )
                .max(4)
                .optional(),
              metrics: z
                .array(
                  z
                    .object({
                      as: safeAlias,
                      fn: z.enum(['count', 'count_distinct', 'sum', 'avg', 'min', 'max']),
                      field: z.string().min(1).max(128).optional(),
                    })
                    .superRefine((m, ctx) => {
                      if (m.fn !== 'count' && !m.field?.trim()) {
                        ctx.addIssue({
                          code: 'custom',
                          path: ['field'],
                          message: `聚合函数 ${m.fn} 必须指定 field 字段。`,
                        });
                      }
                    }),
                )
                .max(24)
                .optional(),
              having: z.array(filterItemSchema).max(16).optional(),
              sort: z
                .array(
                  z.object({
                    field: z.string().min(1).max(128),
                    direction: z.enum(['asc', 'desc']).optional(),
                  }),
                )
                .max(6)
                .optional(),
              page: z.number().int().min(1).max(10_000).optional(),
              page_size: z.number().int().min(1).max(500).optional(),
              limit: z.number().int().min(1).max(500).optional(),
              bypass_cache: z.boolean().optional(),
            })
            .optional(),
        });
        const parsedQuery = datasetQueryInputSchema.safeParse(operation);
        if (!parsedQuery.success) {
          const detail = parsedQuery.error.issues
            .slice(0, 4)
            .map((iss) => `${iss.path.join('.') || 'query'}: ${iss.message}`)
            .join('; ');
          throw Object.assign(new Error(`dataset.query 参数无效：${detail}`), { code: 'invalid_arguments' });
        }
        const queryInput = parsedQuery.data;
        const { limit: rawLimit, ...restQuery } = queryInput.query ?? {};
        const safePageSize = Math.min(500, Math.max(1, restQuery.page_size ?? rawLimit ?? 50));
        return await this.invokeWorkbenchHostService('seed.workbench.dataset.query', {
          app_id: queryInput.appId || 'builtin.copilot',
          dataset_id: queryInput.datasetId,
          ...(queryInput.providerPluginId ? { provider_plugin_id: queryInput.providerPluginId } : {}),
          query: {
            ...restQuery,
            page: restQuery.page ?? 1,
            page_size: safePageSize,
          },
        });
      }
      if (operation.type === 'dataset.asset.read') {
        const datasetAssetInputSchema = z.object({
          type: z.literal('dataset.asset.read'),
          appId: z.string().min(1).max(64).optional(),
          datasetId: z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/),
          providerPluginId: z.string().min(1).max(128).optional(),
          recordId: z.union([
            z.string().trim().min(1).max(256),
            z.number().refine((v) => Number.isFinite(v)),
          ]),
          field: z.string().trim().min(1).max(128),
        });
        const parsedAsset = datasetAssetInputSchema.safeParse(operation);
        if (!parsedAsset.success) {
          const detail = parsedAsset.error.issues
            .slice(0, 4)
            .map((iss) => `${iss.path.join('.') || 'asset'}: ${iss.message}`)
            .join('; ');
          throw Object.assign(new Error(`dataset.asset.read 参数无效：${detail}`), { code: 'invalid_arguments' });
        }
        return await this.invokeWorkbenchHostService('seed.workbench.dataset.asset.read', {
          app_id: parsedAsset.data.appId || 'builtin.copilot',
          dataset_id: parsedAsset.data.datasetId,
          ...(parsedAsset.data.providerPluginId ? { provider_plugin_id: parsedAsset.data.providerPluginId } : {}),
          record_id: parsedAsset.data.recordId,
          field: parsedAsset.data.field,
        });
      }
      if (operation.type === 'export.file') {
        const parsedExport = parseWorkbenchExportInput(operation);
        const appId = parsedExport.appId?.trim() || 'builtin.copilot';
        return await this.workbenchExporter.export(parsedExport, {
          outputDir: app.getPath('downloads'),
          queryDataset: async (datasetId, query) =>
            (await this.invokeWorkbenchHostService('seed.workbench.dataset.query', {
              app_id: appId,
              dataset_id: datasetId,
              query,
            })) as ExportDatasetPageResult,
          queryLocalTable: async (tableSpec) =>
            (await this.workbenchRuntime.call({
              type: 'db.query',
              appId,
              table: tableSpec.table,
              ...(tableSpec.where ? { where: tableSpec.where } : {}),
              ...(tableSpec.orderBy ? { orderBy: tableSpec.orderBy } : {}),
              ...(tableSpec.desc !== undefined ? { desc: tableSpec.desc } : {}),
              limit: Math.min(100_000, tableSpec.limit ?? 5_000),
            } as WorkbenchRuntimeOperation)) as { rows: Array<Record<string, unknown>> },
          renderVisual: renderHtmlWithElectron,
        });
      }
      const result = await this.workbenchRuntime.call(operation as WorkbenchRuntimeOperation);
      this.emitWorkbenchDataInvalidation(operation);
      return result;
    }
    if (service === 'seed.agent.tools.list') {
      const locale = resolveSeedLocale(this.store.languagePreference());
      return this.listAuthorizedAgentToolEntries({ includeHidden: true }).map(({ plugin, capability, method, toolName }) => {
        const displayName = resolveSeedLocalizedText(method.display_name, locale, '').trim();
        const capabilityLabel = resolveSeedLocalizedText(capability.description, locale, capability.id).trim();
        return {
          provider_plugin_id: plugin.package_id,
          capability_id: capability.id,
          capability_version: capability.version,
          capability_label: capabilityLabel || capability.id,
          method: method.name,
          method_label: method.name,
          tool_name: toolName,
          ...(displayName ? { display_name: displayName } : {}),
          ...(method.display_name ? { display_name_localized: method.display_name } : {}),
          description: resolveSeedLocalizedText(method.description, locale, `${capability.id}.${method.name}`),
          risk: method.risk,
          ...(method.inputSchema ? { input_schema: method.inputSchema } : {}),
          ...(method.annotations ? { annotations: method.annotations } : {}),
        };
      });
    }
    if (service === 'seed.agent.tools.invoke') {
      const input = z
        .object({
          provider_plugin_id: z.string().min(1),
          capability: z.string().min(1),
          method: z.string().min(1),
          arguments: z.record(z.string(), z.unknown()).default({}),
          cwd: z.string().min(1).max(1024).optional(),
          auth_id: z.string().min(1).max(256).optional(),
          session_id: z.string().min(1).max(256).optional(),
          approval: z.record(z.string(), z.unknown()).optional(),
          include_billing: z.boolean().optional(),
          request_id: z.string().min(1).optional(),
        })
        .parse(argumentsValue);
      const plugin = this.runtimePlugins.find(
        (candidate) => candidate.package_id === input.provider_plugin_id && this.pluginIsAuthorized(candidate.package_id),
      );
      const capability = plugin
        ? this.pluginCapabilityCatalog
            .capabilities(plugin)
            .find((candidate) => candidate.id === input.capability && candidate.exposure !== 'local')
        : undefined;
      const declared = capability?.methods.find(
        (method) =>
          method.name === input.method &&
          (!method.platforms || method.platforms.some((platform) => platform === process.platform)) &&
          (method.annotations?.['agent.tool'] === true ||
            capability.methods.some(
              (parent) =>
                parent.annotations?.['agent.tool'] === true &&
                parent.annotations?.['agent.cancel_method'] === method.name,
            )),
      );
      if (!declared) {
        throw Object.assign(new Error(`Tool ${input.capability}.${input.method} is unavailable or not opted in.`), {
          code: 'agent_tool_unavailable',
        });
      }
      const invocationContext: Record<string, unknown> = {};
      if (input.cwd) invocationContext.cwd = input.cwd;
      if (input.auth_id) invocationContext.auth_id = input.auth_id;
      if (input.session_id) invocationContext.session_id = input.session_id;
      return await this.connector.invokePluginCapability(
        BUILTIN_AGENT_STORAGE_ID,
        {
          provider_plugin_id: input.provider_plugin_id,
          capability: input.capability,
          method: input.method,
          arguments: input.arguments,
          ...(Object.keys(invocationContext).length > 0 ? { context: invocationContext } : {}),
          ...(input.approval ? { approval: input.approval as import('@motus-ai/seed-sdk').SeedLocalClientCapabilityApproval } : {}),
          ...(input.include_billing === true ? { include_billing: true } : {}),
          request_id: input.request_id || randomUUID(),
        },
        [BUILTIN_AGENT_STORAGE_ID],
      );
    }
    if (service === 'seed.personal.invoke') {
      const action = z.string().min(1).max(80).parse(argumentsValue.action);
      const args =
        argumentsValue.args && typeof argumentsValue.args === 'object' && !Array.isArray(argumentsValue.args)
          ? (argumentsValue.args as Record<string, unknown>)
          : {};
      return await this.handlePersonalHostInvoke(action, args);
    }
    if (service === 'seed.agent.skills.plugin_paths') {
      const discovered: string[] = [];
      for (const plugin of this.runtimePlugins) {
        if (!this.pluginIsAuthorized(plugin.package_id)) continue;
        for (const capability of this.pluginCapabilityCatalog.capabilities(plugin)) {
          if (capability.exposure === 'local') continue;
          for (const method of capability.methods) {
            if (method.annotations?.['agent.skill_source'] !== true) continue;
            if (method.platforms && !method.platforms.some((platform) => platform === process.platform)) continue;
            try {
              const result = (await this.connector.invokePluginCapability(
                BUILTIN_AGENT_STORAGE_ID,
                {
                  provider_plugin_id: plugin.package_id,
                  capability: capability.id,
                  method: method.name,
                  arguments: {},
                  request_id: randomUUID(),
                },
                [BUILTIN_AGENT_STORAGE_ID],
              )) as { paths?: unknown };
              if (Array.isArray(result?.paths)) {
                for (const item of result.paths) {
                  if (typeof item === 'string' && item.trim()) discovered.push(item.trim());
                }
              }
            } catch (error) {
              this.diagnostics.record({
                level: 'warn',
                source: 'main',
                event: 'agent_runtime.skill_source_failed',
                plugin_id: plugin.package_id,
                message: error instanceof Error ? error.message : String(error),
              });
            }
          }
        }
      }
      return [...new Set(discovered)];
    }
    if (service === 'seed.agent.storage.get') {
      const settingId = z.string().min(1).max(128).parse(argumentsValue.setting_id);
      return this.store.pluginConfiguration(pluginConfigurationKey(BUILTIN_AGENT_STORAGE_ID, settingId));
    }
    if (service === 'seed.agent.storage.set') {
      const settingId = z.string().min(1).max(128).parse(argumentsValue.setting_id);
      await this.store.setPluginConfiguration(
        pluginConfigurationKey(BUILTIN_AGENT_STORAGE_ID, settingId),
        argumentsValue.value,
      );
      return null;
    }
    if (service === 'seed.network.resolve-proxy') {
      const url = new URL(z.string().max(2048).parse(argumentsValue.url));
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Proxy resolution requires an HTTP(S) URL without credentials.');
      }
      const proxy = await session.defaultSession.resolveProxy(url.origin);
      return { proxy };
    }
    if (service === 'seed.system.location.current') {
      const locale = z.string().max(64).optional().parse(argumentsValue.locale);
      const forceRefresh = argumentsValue.force_refresh === true;
      return await this.locationService.getCurrentLocation({
        ...(locale ? { locale } : {}),
        ...(forceRefresh ? { forceRefresh: true } : {}),
      });
    }
    if (service === 'seed.cloud.models') {
      const enterpriseMode = this.isEnterpriseCloudMode();
      if (!this.user) {
        this.modelCatalogCoordinator?.reset();
        this.edgeModelProviders?.clear();
        return argumentsValue.include_meta === true
          ? {
              models: [],
              meta: { status: 'unauthenticated', error_code: 'not_connected', updated_at: Date.now() },
            }
          : [];
      }
      const activeOrg = typeof this.resolveActiveOrganization === 'function' ? this.resolveActiveOrganization() : null;
      const scopeKey = `${this.user.id}:${activeOrg?.id ?? ''}:${enterpriseMode ? 'edge' : 'cloud'}`;
      const allowCache = argumentsValue.allow_cache === true;
      const force = argumentsValue.force === true || !allowCache;

      const result = await this.getModelCatalogCoordinator().fetch({
        scopeKey,
        enterpriseMode,
        allowCache,
        force,
        fetcher: async () => {
          let cloudModels: unknown[] = [];
          let cloudFetchFailed = false;
          let lastError: unknown;
          if (!enterpriseMode) {
            try {
              const fetched = await this.creditBilling.models({
                plugin_id: LEGACY_AGENT_HARNESS_PLUGIN_ID,
                capability_id: 'hosted_models',
                method: 'complete',
              });
              cloudModels = Array.isArray(fetched) ? fetched : [];
            } catch (error) {
              cloudFetchFailed = true;
              lastError = error;
              this.diagnostics?.record?.({
                level: 'warn',
                source: 'main',
                event: 'agent_runtime.hosted_models.fetch_failed',
                ...errorDetails(error),
              });
            }
          }

          const edgeModels: Array<Record<string, unknown>> = [];
          const nextEdgeProviders = new Map<string, string>();
          const providers =
            typeof this.findEnterpriseConnectorPlugins === 'function'
              ? this.findEnterpriseConnectorPlugins('workbench_cloud')
              : [];
          let queriedEdgeProviders = 0;
          let succeededEdgeProviders = 0;
          let providerPluginId: string | undefined;
          for (const plugin of providers) {
            providerPluginId = providerPluginId ?? plugin.package_id;
            const cap = this.pluginCapabilityCatalog
              ?.capabilities(plugin)
              .find((item) => item.id === 'workbench_cloud');
            if (!cap?.methods.some((method) => method.name === 'list_org_models')) continue;
            queriedEdgeProviders += 1;
            try {
              const res = (await this.connector.invokePluginCapability(
                'builtin.workbench',
                {
                  provider_plugin_id: plugin.package_id,
                  capability: 'workbench_cloud',
                  method: 'list_org_models',
                  arguments: {},
                  request_id: randomUUID(),
                },
                ['builtin.workbench'],
              )) as { models?: Array<Record<string, unknown>> } | null;
              succeededEdgeProviders += 1;
              for (const model of Array.isArray(res?.models) ? res.models : []) {
                const modelId = typeof model.model_id === 'string' ? model.model_id.trim() : '';
                if (!modelId) continue;
                nextEdgeProviders.set(modelId, plugin.package_id);
                edgeModels.push({
                  ...model,
                  model_id: modelId,
                  source: 'organization',
                  billing_type: 'org_byok',
                  organization_id: activeOrg?.id ?? null,
                  organization_name: activeOrg?.name || (typeof model.provider_name === 'string' ? model.provider_name : 'Edge'),
                });
              }
            } catch (error) {
              lastError = error;
              providerPluginId = plugin.package_id;
              this.diagnostics?.record?.({
                level: 'warn',
                source: 'main',
                event: 'agent_runtime.edge_models.fetch_failed',
                details: { provider_plugin_id: plugin.package_id },
                ...errorDetails(error),
              });
              // In enterprise mode we still refuse to fall back to Cloud models below.
            }
          }

          return {
            models: enterpriseMode ? edgeModels : [...edgeModels, ...cloudModels],
            edgeProviders: nextEdgeProviders,
            queriedEdgeProviders,
            succeededEdgeProviders,
            cloudFetchFailed,
            lastError,
            providerPluginId,
          };
        },
      });

      if (this.edgeModelProviders) {
        this.edgeModelProviders.clear();
        for (const [modelId, providerId] of result.edgeProviders) {
          this.edgeModelProviders.set(modelId, providerId);
        }
      }
      return argumentsValue.include_meta === true
        ? { models: result.models, meta: toModelCatalogMeta(result) }
        : result.models;
    }
    if (service === 'seed.cloud.relay.stream.next') {
      const streamId = z.string().uuid().parse(argumentsValue.stream_id);
      const edgeProviderId = this.edgeRelayStreams?.get(streamId);
      if (edgeProviderId) {
        const edgeRes = (await this.connector.invokePluginCapability(
          'builtin.workbench',
          {
            provider_plugin_id: edgeProviderId,
            capability: 'workbench_cloud',
            method: 'ai_stream_next',
            activity: 'background',
            arguments: { stream_id: streamId },
            request_id: randomUUID(),
          },
          ['builtin.workbench'],
        )) as { done: boolean; chunk?: string; encoding?: string };
        if (edgeRes?.done) {
          this.edgeRelayStreams?.delete(streamId);
          return { done: true };
        }
        if (typeof edgeRes?.chunk === 'string') {
          const base64Chunk =
            edgeRes.encoding === 'base64'
              ? edgeRes.chunk
              : Buffer.from(edgeRes.chunk, 'utf8').toString('base64');
          return { done: false, chunk: base64Chunk };
        }
        return edgeRes;
      }
      const result = await this.creditBilling.nextRelayStream(LEGACY_AGENT_HARNESS_PLUGIN_ID, streamId);
      if (result.done) {
        const billingPluginId = this.billedRelayStreams.get(streamId);
        this.billedRelayStreams.delete(streamId);
        if (billingPluginId && result.billing) this.recordRelayCharge(billingPluginId, result.billing.charged_amount);
      }
      return result;
    }
    if (service === 'seed.cloud.relay.stream.close') {
      const streamId = z.string().uuid().parse(argumentsValue.stream_id);
      const edgeProviderId = this.edgeRelayStreams?.get(streamId);
      if (edgeProviderId) {
        this.edgeRelayStreams?.delete(streamId);
        return await this.connector.invokePluginCapability(
          'builtin.workbench',
          {
            provider_plugin_id: edgeProviderId,
            capability: 'workbench_cloud',
            method: 'ai_stream_close',
            activity: 'background',
            arguments: { stream_id: streamId },
            request_id: randomUUID(),
          },
          ['builtin.workbench'],
        );
      }
      this.billedRelayStreams.delete(streamId);
      return await this.creditBilling.closeRelayStream(LEGACY_AGENT_HARNESS_PLUGIN_ID, streamId);
    }
    if (service === 'seed.cloud.relay.stream.start') {
      const input = z
        .object({
          model_id: z.string().trim().min(1).max(200).optional(),
          payload: z.record(z.string(), z.unknown()),
        })
        .parse(argumentsValue);
      const requestedModelId = input.model_id ?? (typeof input.payload.model === 'string' ? input.payload.model : '');
      let edgeProviderId = requestedModelId ? this.edgeModelProviders?.get(requestedModelId) : undefined;
      if (!edgeProviderId && requestedModelId.startsWith('edge:') && typeof this.findEnterpriseConnectorPlugins === 'function') {
        const fallbackProvider = this.findEnterpriseConnectorPlugins('workbench_cloud').find((plugin) =>
          this.pluginCapabilityCatalog
            ?.capabilities(plugin)
            .find((item) => item.id === 'workbench_cloud')
            ?.methods.some((method) => method.name === 'ai_stream_start'),
        );
        edgeProviderId = fallbackProvider?.package_id;
      }
      if (edgeProviderId) {
        const started = (await this.connector.invokePluginCapability(
          'builtin.workbench',
          {
            provider_plugin_id: edgeProviderId,
            capability: 'workbench_cloud',
            method: 'ai_stream_start',
            arguments: { payload: input.payload },
            request_id: randomUUID(),
          },
          ['builtin.workbench'],
        )) as { stream_id: string };
        const streamId = z.string().uuid().parse(started?.stream_id);
        this.edgeRelayStreams?.set(streamId, edgeProviderId);
        return { stream_id: streamId };
      }
      if (this.isEnterpriseCloudMode()) {
        throw Object.assign(
          new Error('当前处于企业 Edge 模式，仅可使用组织配置的模型，请联系组织管理员在 Edge 后台配置。'),
          { code: 'enterprise_cloud_model_required' },
        );
      }
      const body = JSON.stringify(input.payload);
      const lookupAgentBillingVersion = () =>
        this.retiredPluginPublishedVersions?.get(LEGACY_AGENT_HARNESS_PLUGIN_ID) ||
        this.installedPlugins.find(
          (plugin) => plugin.id === LEGACY_AGENT_HARNESS_PLUGIN_ID && plugin.source !== 'development',
        )?.version ||
        this.remotePluginCatalog.find((plugin) => plugin.id === LEGACY_AGENT_HARNESS_PLUGIN_ID)?.latestVersion ||
        '';
      let billingPluginVersion = lookupAgentBillingVersion();
      if (!billingPluginVersion && this.remotePluginCatalog.length === 0) {
        await this.refreshPluginCatalog({ refreshEntitlements: false }).catch(() => undefined);
        billingPluginVersion = lookupAgentBillingVersion();
      }
      if (!billingPluginVersion) billingPluginVersion = app.getVersion();
      const preparation = await this.creditBilling.prepare({
        invocation_id: randomUUID(),
        plugin_id: LEGACY_AGENT_HARNESS_PLUGIN_ID,
        plugin_version: billingPluginVersion,
        capability_id: 'hosted_models',
        method: 'complete',
        ...(input.model_id ? { model_id: input.model_id } : {}),
        arguments_sha256: createHash('sha256').update(body).digest('hex'),
      });
      if (!preparation.billable) {
        throw Object.assign(new Error('此云转发能力尚未配置积分价格。'), { code: 'credit_price_unavailable' });
      }
      try {
        const result = await this.creditBilling.startRelayStream({
          call_id: preparation.call_id,
          plugin_id: LEGACY_AGENT_HARNESS_PLUGIN_ID,
          capability_id: 'hosted_models',
          method: 'complete',
          payload: input.payload,
        });
        const streamId = z.string().uuid().parse((result as { stream_id?: unknown }).stream_id);
        this.billedRelayStreams.set(streamId, LEGACY_AGENT_HARNESS_PLUGIN_ID);
        return result;
      } catch (error) {
        await this.creditBilling.cancel(preparation.call_id).catch(() => undefined);
        throw error;
      }
    }
    throw Object.assign(new Error(`Unsupported built-in agent host service: ${service}`), {
      code: 'unsupported_host_service',
    });
  }

  private isEnterpriseCloudMode(): boolean {
    if (!this.user) return false;
    if (typeof this.findEnterpriseConnectorPlugins !== 'function') return false;
    try {
      return this.findEnterpriseConnectorPlugins('workbench_cloud').length > 0;
    } catch {
      return false;
    }
  }

  private async invokeEnterpriseWebRelay(
    billingProduct: 'web.search' | 'web.read',
    method: 'ai_web_search' | 'ai_web_read',
    args: Record<string, unknown>,
    missingMessage: string,
  ): Promise<unknown> {
    const cacheKey = `${this.activeWorkbenchScopeId() || 'default'}:${billingProduct}`;
    try {
      const result = await this.invokeEnterpriseCloudMethod(method, args, missingMessage);
      this.enterpriseRelayStatusCache?.set(cacheKey, { available: true, checkedAt: Date.now() });
      return result;
    } catch (error) {
      const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : '';
      const message = error instanceof Error ? error.message : String(error);
      if (
        code === 'edge_web_search_not_configured' ||
        code === 'enterprise_capability_unavailable' ||
        message.includes('尚未配置联网搜索') ||
        message.includes('尚未配置网页读取')
      ) {
        this.enterpriseRelayStatusCache?.set(cacheKey, {
          available: false,
          reason: 'edge_not_configured',
          message: message || missingMessage,
          checkedAt: Date.now(),
        });
      }
      throw error;
    }
  }

  private async checkCloudRelayStatus(
    billingProduct: string,
    refresh = false,
  ): Promise<{
    mode: 'personal_cloud' | 'enterprise_edge';
    available: boolean;
    reason?: string;
    message?: string;
  }> {
    if (!this.isEnterpriseCloudMode()) {
      return { mode: 'personal_cloud', available: true };
    }
    const enterpriseMethod =
      billingProduct === 'web.search'
        ? 'ai_web_search'
        : billingProduct === 'web.read'
          ? 'ai_web_read'
          : null;
    if (!enterpriseMethod) {
      return {
        mode: 'enterprise_edge',
        available: false,
        reason: 'enterprise_cloud_credits_disabled',
        message: '当前处于企业 Edge 模式，不使用云端个人积分。',
      };
    }
    const missingMessage =
      billingProduct === 'web.read'
        ? '组织 Edge 尚未配置网页读取服务，请联系组织管理员在 Edge 后台配置。'
        : '组织 Edge 尚未配置联网搜索服务，请联系组织管理员在 Edge 后台配置。';
    const provider = this.findEnterpriseConnectorPlugins('workbench_cloud').find((plugin) =>
      this.pluginCapabilityCatalog
        ?.capabilities(plugin)
        .find((item) => item.id === 'workbench_cloud')
        ?.methods.some((candidate) => candidate.name === enterpriseMethod),
    );
    if (!provider) {
      return {
        mode: 'enterprise_edge',
        available: false,
        reason: 'edge_not_configured',
        message: missingMessage,
      };
    }

    const cacheKey = `${this.activeWorkbenchScopeId() || 'default'}:${billingProduct}`;
    const cached = this.enterpriseRelayStatusCache?.get(cacheKey);
    if (!refresh && cached && Date.now() - cached.checkedAt < 30_000) {
      return {
        mode: 'enterprise_edge',
        available: cached.available,
        ...(cached.reason ? { reason: cached.reason } : {}),
        ...(cached.message ? { message: cached.message } : {}),
      };
    }

    const hasStatusProbe = this.pluginCapabilityCatalog
      ?.capabilities(provider)
      .find((item) => item.id === 'workbench_cloud')
      ?.methods.some((candidate) => candidate.name === 'get_ai_capabilities_status');
    if (hasStatusProbe && this.connector) {
      try {
        const status = (await this.connector.invokePluginCapability(
          'builtin.workbench',
          {
            provider_plugin_id: provider.package_id,
            capability: 'workbench_cloud',
            method: 'get_ai_capabilities_status',
            arguments: {},
            request_id: randomUUID(),
          },
          ['builtin.workbench'],
        )) as {
          web_search?: { enabled?: boolean; configured?: boolean };
          web_read?: { enabled?: boolean; configured?: boolean };
        } | null;
        if (status && typeof status === 'object') {
          const entry = billingProduct === 'web.read' ? status.web_read : status.web_search;
          if (entry && typeof entry.enabled === 'boolean') {
            const available = entry.enabled === true && entry.configured !== false;
            const entryState = {
              available,
              ...(available ? {} : { reason: 'edge_not_configured', message: missingMessage }),
              checkedAt: Date.now(),
            };
            this.enterpriseRelayStatusCache?.set(cacheKey, entryState);
            return {
              mode: 'enterprise_edge',
              available: entryState.available,
              ...(entryState.reason ? { reason: entryState.reason } : {}),
              ...(entryState.message ? { message: entryState.message } : {}),
            };
          }
        }
      } catch {
        // Older Edge servers without /api/v1/ai/capabilities/status gracefully fall back below
      }
    }

    if (cached) {
      return {
        mode: 'enterprise_edge',
        available: cached.available,
        ...(cached.reason ? { reason: cached.reason } : {}),
        ...(cached.message ? { message: cached.message } : {}),
      };
    }
    return { mode: 'enterprise_edge', available: true };
  }

  private async invokeEnterpriseCloudMethod(
    method:
      | 'ai_transcription_control'
      | 'ai_transcription_relay'
      | 'ai_web_search'
      | 'ai_web_read'
      | 'ai_embed'
      | 'ai_rerank'
      | 'list_org_models'
      | 'get_ai_capabilities_status'
      | 'get_ai_usage_summary'
      | 'get_ai_usage_records',
    args: Record<string, unknown>,
    missingMessage: string,
  ): Promise<unknown> {
    const provider = this.findEnterpriseConnectorPlugins('workbench_cloud').find((plugin) =>
      this.pluginCapabilityCatalog
        ?.capabilities(plugin)
        .find((item) => item.id === 'workbench_cloud')
        ?.methods.some((candidate) => candidate.name === method),
    );
    if (!provider) {
      throw Object.assign(new Error(missingMessage), { code: 'enterprise_capability_unavailable' });
    }
    return await this.connector.invokePluginCapability(
      'builtin.workbench',
      {
        provider_plugin_id: provider.package_id,
        capability: 'workbench_cloud',
        method,
        arguments: args,
        request_id: randomUUID(),
      },
      ['builtin.workbench'],
    );
  }

  private createTranscriptionBillingAdapter(): Pick<
    CreditBillingClient,
    'prepare' | 'cancel' | 'relay' | 'relayControl'
  > {
    const notConfiguredMessage = '组织 Edge 尚未配置语音转写服务（阿里云通义听悟），请联系组织管理员配置或更新 Edge 插件。';
    return {
      prepare: async (input) => {
        if (this.isEnterpriseCloudMode()) {
          return {
            billable: true,
            call_id: `edge-${randomUUID()}`,
            billing_mode: 'per_call',
            amount: 0,
            charged_amount: 0,
            minimum_credits: 0,
            price_revision: 1,
            state: 'prepared',
          };
        }
        return await this.creditBilling.prepare(input);
      },
      cancel: async (callId) => {
        if (callId.startsWith('edge-')) {
          return {
            billable: true,
            call_id: callId,
            billing_mode: 'per_call',
            amount: 0,
            charged_amount: 0,
            minimum_credits: 0,
            price_revision: 1,
            state: 'released',
          };
        }
        return await this.creditBilling.cancel(callId);
      },
      relay: async (input) => {
        if (this.isEnterpriseCloudMode() || input.call_id.startsWith('edge-')) {
          return (await this.invokeEnterpriseCloudMethod(
            'ai_transcription_relay',
            { payload: input.payload },
            notConfiguredMessage,
          )) as Awaited<ReturnType<CreditBillingClient['relay']>>;
        }
        return await this.creditBilling.relay(input);
      },
      relayControl: async (input) => {
        if (this.isEnterpriseCloudMode()) {
          if (input.payload.action === 'ReportUsage') {
            return (await this.invokeEnterpriseCloudMethod(
              'ai_transcription_control',
              { payload: input.payload },
              notConfiguredMessage,
            ).catch(() => ({ payload: { ok: true } }))) as Awaited<
              ReturnType<CreditBillingClient['relayControl']>
            >;
          }
          return (await this.invokeEnterpriseCloudMethod(
            'ai_transcription_control',
            { payload: input.payload },
            notConfiguredMessage,
          )) as Awaited<ReturnType<CreditBillingClient['relayControl']>>;
        }
        return await this.creditBilling.relayControl(input);
      },
    };
  }

  private createSpeechBillingAdapter(): PersonalSpeechBillingClient {
    const notConfiguredMessage = '组织 Edge 尚未启用语音合成服务（小米 MiMo TTS），请联系组织管理员配置或更新 Edge 插件。';
    return {
      prepare: async (input) => {
        if (this.isEnterpriseCloudMode()) {
          return {
            billable: true,
            call_id: `edge-${randomUUID()}`,
            billing_mode: 'per_call',
            amount: 0,
            charged_amount: 0,
            minimum_credits: 0,
            price_revision: 1,
            state: 'prepared',
          };
        }
        return await this.creditBilling.prepare(input);
      },
      cancel: async (callId) => {
        if (callId.startsWith('edge-')) {
          return {
            billable: true,
            call_id: callId,
            billing_mode: 'per_call',
            amount: 0,
            charged_amount: 0,
            minimum_credits: 0,
            price_revision: 1,
            state: 'released',
          };
        }
        return await this.creditBilling.cancel(callId);
      },
      startRelayStream: async (input) => {
        if (this.isEnterpriseCloudMode() || input.call_id.startsWith('edge-')) {
          const provider = this.findEnterpriseConnectorPlugins('workbench_cloud').find((plugin) =>
            this.pluginCapabilityCatalog
              ?.capabilities(plugin)
              .find((item) => item.id === 'workbench_cloud')
              ?.methods.some((candidate) => candidate.name === 'ai_speech_stream_start'),
          );
          if (!provider) {
            throw Object.assign(new Error(notConfiguredMessage), {
              code: 'enterprise_capability_unavailable',
            });
          }
          const started = (await this.connector.invokePluginCapability(
            'builtin.workbench',
            {
              provider_plugin_id: provider.package_id,
              capability: 'workbench_cloud',
              method: 'ai_speech_stream_start',
              arguments: { payload: input.payload },
              request_id: randomUUID(),
            },
            ['builtin.workbench'],
          )) as { stream_id: string };
          const streamId = z.string().uuid().parse(started?.stream_id) as `${string}-${string}-${string}-${string}-${string}`;
          this.edgeRelayStreams?.set(streamId, provider.package_id);
          return { stream_id: streamId };
        }
        return await this.creditBilling.startRelayStream(input);
      },
      nextRelayStream: async (pluginId, streamId) => {
        const providerPluginId = this.edgeRelayStreams?.get(streamId);
        if (providerPluginId) {
          const res = (await this.connector.invokePluginCapability(
            'builtin.workbench',
            {
              provider_plugin_id: providerPluginId,
              capability: 'workbench_cloud',
              method: 'ai_stream_next',
              activity: 'background',
              arguments: { stream_id: streamId },
              request_id: randomUUID(),
            },
            ['builtin.workbench'],
          )) as { done: boolean; chunk?: string; encoding?: 'base64' | 'utf8' };
          if (res?.done) {
            this.edgeRelayStreams?.delete(streamId);
            return { done: true as const };
          }
          const rawChunk = typeof res?.chunk === 'string' ? res.chunk : '';
          const chunk =
            res?.encoding === 'base64'
              ? rawChunk
              : Buffer.from(rawChunk, 'utf8').toString('base64');
          return { done: false as const, chunk };
        }
        return await this.creditBilling.nextRelayStream(pluginId, streamId);
      },
      closeRelayStream: async (pluginId, streamId) => {
        const providerPluginId = this.edgeRelayStreams?.get(streamId);
        if (providerPluginId) {
          this.edgeRelayStreams?.delete(streamId);
          await this.connector
            .invokePluginCapability(
              'builtin.workbench',
              {
                provider_plugin_id: providerPluginId,
                capability: 'workbench_cloud',
                method: 'ai_stream_close',
                activity: 'background',
                arguments: { stream_id: streamId },
                request_id: randomUUID(),
              },
              ['builtin.workbench'],
            )
            .catch(() => undefined);
          return { closed: true };
        }
        return await this.creditBilling.closeRelayStream(pluginId, streamId);
      },
    };
  }

  private findEnterpriseConnectorPlugins(capabilityId = 'enterprise_data'): SeedPluginRuntimeDefinition[] {
    const scopeOrgId = this.activeWorkbenchScopeId();
    return this.runtimePlugins.filter((plugin) => {
      const pluginOrgId =
        this.pluginManagedEntitlements?.get(plugin.package_id)?.organizationId ??
        this.installedPlugins?.find((item) => item.id === plugin.package_id)?.organization?.id ??
        parseOrgPluginInstanceId(plugin.package_id)?.organizationId;
      return (
        this.pluginIsAuthorized(plugin.package_id) &&
        (!scopeOrgId || pluginOrgId === scopeOrgId) &&
        this.pluginCapabilityCatalog
          .capabilities(plugin)
          .some((cap) => cap.id === capabilityId || (capabilityId === 'enterprise_data' && cap.id === 'business_cloud'))
      );
    });
  }

  private resolveEnterpriseConnectorMetas(
    plugins: SeedPluginRuntimeDefinition[],
    locale: import('../shared/contracts').SeedLocale,
  ): Array<{
    pluginId: string;
    displayName: string;
    organizationId?: string;
    organizationName?: string;
  }> {
    const raw = plugins.map((plugin) => {
      const managed = this.pluginManagedEntitlements?.get(plugin.package_id);
      const installed = this.installedPlugins?.find((item) => item.id === plugin.package_id);
      const parsedOrgId = parseOrgPluginInstanceId(plugin.package_id)?.organizationId;
      const organizationId = managed?.organizationId ?? installed?.organization?.id ?? parsedOrgId;
      const organizationName =
        managed?.organizationName ??
        installed?.organization?.name ??
        this.debugCatalogOrganizations?.find((org) => org.id === organizationId)?.name;
      const baseDisplayName =
        managed?.displayName?.trim() ||
        (installed ? resolveSeedLocalizedText(installed.name, locale, '').trim() : '') ||
        resolveSeedLocalizedText(plugin.name, locale, '').trim() ||
        plugin.package_id;
      return {
        pluginId: plugin.package_id,
        baseDisplayName,
        ...(organizationId ? { organizationId } : {}),
        ...(organizationName ? { organizationName } : {}),
      };
    });

    const nameCounts = new Map<string, number>();
    for (const item of raw) {
      const key = item.baseDisplayName.toLocaleLowerCase();
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }

    return raw.map((item) => {
      const duplicated = (nameCounts.get(item.baseDisplayName.toLocaleLowerCase()) ?? 0) > 1;
      const displayName =
        duplicated &&
        item.organizationName &&
        !item.baseDisplayName.toLocaleLowerCase().includes(item.organizationName.toLocaleLowerCase())
          ? `${item.baseDisplayName} · ${item.organizationName}`
          : item.baseDisplayName;
      return {
        pluginId: item.pluginId,
        displayName,
        ...(item.organizationId ? { organizationId: item.organizationId } : {}),
        ...(item.organizationName ? { organizationName: item.organizationName } : {}),
      };
    });
  }

  private findEnterpriseConnectorPlugin(
    capabilityId = 'enterprise_data',
    _datasetId?: string,
    options?: { providerPluginId?: string; preferredProviderPluginId?: string; appId?: string },
  ): SeedPluginRuntimeDefinition | undefined {
    const candidates = this.findEnterpriseConnectorPlugins(capabilityId);
    if (options?.providerPluginId) {
      return candidates.find((plugin) => plugin.package_id === options.providerPluginId);
    }
    return candidates[0];
  }

  private async waitForWorkbenchPluginsReady(timeoutMs = 8_000): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        (async () => {
          await this.startupPluginsReady.catch(() => undefined);
          await this.waitForPluginServices().catch(() => undefined);
        })(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async workbenchListDatasets(options?: {
    refresh?: boolean;
  }): Promise<import('../shared/contracts').WorkbenchDatasetCatalogResult> {
    if (!options?.refresh && this.workbenchDatasetCatalogCache && this.workbenchDatasetCatalogCache.expiresAt > Date.now()) {
      return this.workbenchDatasetCatalogCache.result;
    }
    await this.waitForWorkbenchPluginsReady();

    const locale = resolveSeedLocale(this.store.languagePreference());
    const providers = this.findEnterpriseConnectorPlugins('enterprise_data');
    if (providers.length === 0) {
      return { status: 'no_provider', datasets: [] };
    }

    const providerMetas = this.resolveEnterpriseConnectorMetas(providers, locale);
    const providerMetaById = new Map(providerMetas.map((meta) => [meta.pluginId, meta]));
    const datasets: import('../shared/contracts').WorkbenchDatasetCatalogItem[] = [];
    const seenDatasetKeys = new Set<string>();
    const seenDatasetIds = new Set<string>();
    const succeededProviders: import('../shared/contracts').WorkbenchDatasetCatalogProvider[] = [];
    const rawCatalogDatasets: NonNullable<import('../shared/workbench').WorkbenchSnapshot['catalog']>['datasets'] = [];
    const providerRelations: Array<{
      providerPluginId: string;
      rel: import('../shared/contracts').WorkbenchDatasetRelation;
    }> = [];
    const seenRelationKeys = new Set<string>();
    let factoryId: string | undefined;
    let factoryName: string | undefined;
    let latestGeneratedAt: string | undefined;
    let succeededCount = 0;
    let firstError: { message: string; code?: string } | null = null;

    for (const plugin of providers) {
      const cap = this.pluginCapabilityCatalog
        .capabilities(plugin)
        .find((item) => item.id === 'enterprise_data' || item.id === 'business_cloud');
      if (!cap) continue;
      const meta = providerMetaById.get(plugin.package_id);
      const providerName = meta?.displayName || resolveSeedLocalizedText(plugin.name, locale) || plugin.package_id;

      try {
        const catalogRaw = (await this.connector.invokePluginCapability(
          'builtin.workbench',
          {
            provider_plugin_id: plugin.package_id,
            capability: cap.id,
            method: 'get_catalog',
            arguments: {},
            request_id: randomUUID(),
          },
          ['builtin.workbench'],
        )) as Record<string, unknown> | null;
        succeededCount += 1;
        if (!catalogRaw || typeof catalogRaw !== 'object') continue;
        if (!factoryId && typeof catalogRaw.factory_id === 'string' && catalogRaw.factory_id.trim()) {
          factoryId = catalogRaw.factory_id.trim();
        }
        if (!factoryName && typeof catalogRaw.factory_name === 'string' && catalogRaw.factory_name.trim()) {
          factoryName = catalogRaw.factory_name.trim();
        }
        if (!latestGeneratedAt && typeof catalogRaw.generated_at === 'string' && catalogRaw.generated_at.trim()) {
          latestGeneratedAt = catalogRaw.generated_at.trim();
        }
        const list = Array.isArray(catalogRaw.datasets) ? catalogRaw.datasets : [];
        const pluginFactoryName =
          typeof catalogRaw.factory_name === 'string' && catalogRaw.factory_name.trim()
            ? catalogRaw.factory_name.trim()
            : undefined;
        let providerDatasetCount = 0;
        for (const rawItem of list) {
          if (!rawItem || typeof rawItem !== 'object') continue;
          const ds = rawItem as Record<string, unknown>;
          const datasetId = typeof ds.dataset_id === 'string' ? ds.dataset_id.trim() : '';
          const datasetKey = `${plugin.package_id}:${datasetId}`;
          if (!datasetId || seenDatasetKeys.has(datasetKey)) continue;
          seenDatasetKeys.add(datasetKey);
          const isFirstGlobalDatasetId = !seenDatasetIds.has(datasetId);
          seenDatasetIds.add(datasetId);
          providerDatasetCount += 1;

          const rawCache =
            ds.cache_policy && typeof ds.cache_policy === 'object'
              ? (ds.cache_policy as Record<string, unknown>)
              : {};
          const cacheKind =
            rawCache.kind === 'ttl' || rawCache.kind === 'allow_local' || rawCache.kind === 'no_store'
              ? rawCache.kind
              : 'no_store';
          const ttlSeconds =
            cacheKind === 'ttl' && typeof rawCache.ttl_seconds === 'number' && rawCache.ttl_seconds > 0
              ? rawCache.ttl_seconds
              : undefined;
          const cachePolicy: { kind: 'no_store' | 'ttl' | 'allow_local'; ttl_seconds?: number } =
            cacheKind === 'ttl' && ttlSeconds
              ? { kind: 'ttl', ttl_seconds: ttlSeconds }
              : { kind: cacheKind === 'allow_local' ? 'allow_local' : 'no_store' };

          const sourceKind =
            ds.source_kind === 'sql_db' ||
            ds.source_kind === 'rest_api' ||
            ds.source_kind === 'wecom_smartsheet' ||
            ds.source_kind === 'excel_import' ||
            ds.source_kind === 'materialized'
              ? ds.source_kind
              : undefined;

          const operations: Array<'read' | 'aggregate'> = Array.isArray(ds.operations)
            ? ds.operations.filter((op): op is 'read' | 'aggregate' => op === 'read' || op === 'aggregate')
            : ['read'];
          if (operations.length === 0) operations.push('read');

          const fields = Array.isArray(ds.fields)
            ? ds.fields
                .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
                .map((f) => {
                  const rawAsset = f.asset && typeof f.asset === 'object' ? (f.asset as Record<string, unknown>) : null;
                  const asset = rawAsset
                    ? {
                        ...(Array.isArray(rawAsset.allowed_mime_types)
                          ? {
                              allowed_mime_types: rawAsset.allowed_mime_types.filter(
                                (v): v is string => typeof v === 'string' && Boolean(v.trim()),
                              ),
                            }
                          : {}),
                        ...(typeof rawAsset.max_bytes === 'number' &&
                        Number.isFinite(rawAsset.max_bytes) &&
                        rawAsset.max_bytes > 0
                          ? { max_bytes: Math.floor(rawAsset.max_bytes) }
                          : {}),
                      }
                    : undefined;
                  return {
                    name: typeof f.name === 'string' ? f.name : '',
                    label: typeof f.label === 'string' && f.label ? f.label : String(f.name || ''),
                    type: typeof f.type === 'string' && f.type ? f.type : 'string',
                    ...(typeof f.description === 'string' && f.description ? { description: f.description } : {}),
                    ...(typeof f.filterable === 'boolean' ? { filterable: f.filterable } : {}),
                    ...(typeof f.sortable === 'boolean' ? { sortable: f.sortable } : {}),
                    ...(typeof f.nullable === 'boolean' ? { nullable: f.nullable } : {}),
                    ...(typeof f.masked === 'boolean' ? { masked: f.masked } : {}),
                    ...(Array.isArray(f.enum_values)
                      ? { enum_values: f.enum_values.filter((v): v is string => typeof v === 'string') }
                      : {}),
                    ...(asset ? { asset } : {}),
                  };
                })
                .filter((f) => Boolean(f.name))
            : [];

          const displayName =
            typeof ds.display_name === 'string' && ds.display_name.trim() ? ds.display_name.trim() : datasetId;
          const description = typeof ds.description === 'string' ? ds.description.trim() : '';
          const maxPageSize = typeof ds.max_page_size === 'number' && ds.max_page_size > 0 ? ds.max_page_size : undefined;

          datasets.push({
            datasetId,
            displayName,
            description,
            ...(sourceKind ? { sourceKind } : {}),
            cachePolicy,
            operations,
            fields,
            ...(maxPageSize ? { maxPageSize } : {}),
            providerPluginId: plugin.package_id,
            providerName,
            ...(meta?.organizationId ? { providerOrganizationId: meta.organizationId } : {}),
            ...(meta?.organizationName ? { providerOrganizationName: meta.organizationName } : {}),
            ...(pluginFactoryName ? { factoryName: pluginFactoryName } : {}),
          });

          if (fields.length > 0 && isFirstGlobalDatasetId) {
            rawCatalogDatasets.push({
              dataset_id: datasetId,
              display_name: displayName,
              description,
              ...(typeof ds.primary_key === 'string' && ds.primary_key ? { primary_key: ds.primary_key } : {}),
              ...(sourceKind ? { source_kind: sourceKind } : {}),
              fields: fields.map((f) => ({
                name: f.name,
                label: f.label,
                type:
                  f.type === 'string' ||
                  f.type === 'number' ||
                  f.type === 'boolean' ||
                  f.type === 'date' ||
                  f.type === 'datetime' ||
                  f.type === 'enum' ||
                  f.type === 'json'
                    ? f.type
                    : 'string',
                ...(f.description ? { description: f.description } : {}),
                ...(f.enum_values ? { enum_values: f.enum_values } : {}),
                ...(f.asset ? { asset: f.asset } : {}),
                filterable: f.filterable ?? true,
                sortable: f.sortable ?? false,
                nullable: f.nullable ?? false,
                masked: f.masked ?? false,
              })),
              operations,
              cache_policy: cachePolicy,
              max_page_size: maxPageSize ?? 100,
            });
          }
        }

        const workbenchCloudCap = this.pluginCapabilityCatalog
          .capabilities(plugin)
          .find((item) => item.id === 'workbench_cloud');
        const supportsUnifiedCatalog = Boolean(
          workbenchCloudCap?.methods?.some((method) => method.name === 'get_unified_catalog'),
        );
        if (supportsUnifiedCatalog) {
          const unifiedRaw = (await this.connector
            .invokePluginCapability(
              'builtin.workbench',
              {
                provider_plugin_id: plugin.package_id,
                capability: 'workbench_cloud',
                method: 'get_unified_catalog',
                arguments: {},
                request_id: randomUUID(),
              },
              ['builtin.workbench'],
            )
            .catch(() => null)) as Record<string, unknown> | null;
          const managedList = Array.isArray(unifiedRaw?.managed_collections)
            ? unifiedRaw.managed_collections
            : [];
          for (const rawCol of managedList) {
            if (!rawCol || typeof rawCol !== 'object') continue;
            const col = rawCol as Record<string, unknown>;
            if (col.scope !== 'org') continue;
            const collectionKey = typeof col.key === 'string' ? col.key.trim() : '';
            const datasetKey = `${plugin.package_id}:${collectionKey}`;
            if (!collectionKey || seenDatasetKeys.has(datasetKey)) continue;
            seenDatasetKeys.add(datasetKey);
            seenDatasetIds.add(collectionKey);
            providerDatasetCount += 1;

            const managedOperations = Array.isArray(col.operations)
              ? col.operations.filter(
                  (op): op is 'read' | 'aggregate' | 'create' | 'update' | 'delete' =>
                    op === 'read' || op === 'aggregate' || op === 'create' || op === 'update' || op === 'delete',
                )
              : (['read'] as Array<'read' | 'aggregate' | 'create' | 'update' | 'delete'>);
            const operations: Array<'read' | 'aggregate'> = managedOperations.filter(
              (op): op is 'read' | 'aggregate' => op === 'read' || op === 'aggregate',
            );
            if (operations.length === 0) operations.push('read');

            const colFields = Array.isArray(col.fields)
              ? col.fields
                  .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
                  .map((f) => ({
                    name: typeof f.name === 'string' ? f.name : '',
                    label: typeof f.label === 'string' && f.label ? f.label : String(f.name || ''),
                    type: typeof f.type === 'string' && f.type ? f.type : 'string',
                    ...(typeof f.nullable === 'boolean' ? { nullable: f.nullable } : {}),
                    ...(Array.isArray(f.enum_values)
                      ? { enum_values: f.enum_values.filter((v): v is string => typeof v === 'string') }
                      : {}),
                    filterable: true,
                    sortable: true,
                  }))
                  .filter((f) => Boolean(f.name))
              : [];

            const displayName =
              typeof col.display_name === 'string' && col.display_name.trim()
                ? col.display_name.trim()
                : collectionKey;
            const description = typeof col.description === 'string' ? col.description.trim() : '';

            datasets.push({
              datasetId: collectionKey,
              displayName,
              description,
              sourceKind: 'managed_collection',
              collectionScope: 'org',
              managedOperations: managedOperations.length > 0 ? managedOperations : ['read'],
              cachePolicy: { kind: 'no_store' },
              operations,
              fields: colFields,
              providerPluginId: plugin.package_id,
              providerName,
              ...(meta?.organizationId ? { providerOrganizationId: meta.organizationId } : {}),
              ...(meta?.organizationName ? { providerOrganizationName: meta.organizationName } : {}),
              ...(pluginFactoryName ? { factoryName: pluginFactoryName } : {}),
            });
          }
        }

        succeededProviders.push({
          pluginId: plugin.package_id,
          displayName: providerName,
          ...(meta?.organizationId ? { organizationId: meta.organizationId } : {}),
          ...(meta?.organizationName ? { organizationName: meta.organizationName } : {}),
          datasetCount: providerDatasetCount,
        });

        const relList = Array.isArray(catalogRaw.relations) ? catalogRaw.relations : [];
        for (const rawRel of relList) {
          if (!rawRel || typeof rawRel !== 'object') continue;
          const rel = rawRel as Record<string, unknown>;
          const fromDatasetId = typeof rel.from_dataset_id === 'string' ? rel.from_dataset_id.trim() : '';
          const fromField = typeof rel.from_field === 'string' ? rel.from_field.trim() : '';
          const toDatasetId = typeof rel.to_dataset_id === 'string' ? rel.to_dataset_id.trim() : '';
          const toField = typeof rel.to_field === 'string' ? rel.to_field.trim() : '';
          if (!fromDatasetId || !fromField || !toDatasetId || !toField) continue;
          const relKey = `${plugin.package_id}:${fromDatasetId}.${fromField}->${toDatasetId}.${toField}`;
          if (seenRelationKeys.has(relKey)) continue;
          seenRelationKeys.add(relKey);
          const cardinality: import('../shared/contracts').WorkbenchDatasetRelation['cardinality'] =
            rel.cardinality === 'one_to_many' || rel.cardinality === 'one_to_one'
              ? rel.cardinality
              : 'many_to_one';
          providerRelations.push({
            providerPluginId: plugin.package_id,
            rel: {
              ...(typeof rel.id === 'string' && rel.id.trim() ? { id: rel.id.trim() } : {}),
              from_dataset_id: fromDatasetId,
              from_field: fromField,
              to_dataset_id: toDatasetId,
              to_field: toField,
              cardinality,
              label: typeof rel.label === 'string' ? rel.label.trim() : '',
              ...(typeof rel.description === 'string' && rel.description.trim()
                ? { description: rel.description.trim() }
                : {}),
            },
          });
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const code = typeof (err as { code?: unknown })?.code === 'string' ? (err as { code: string }).code : undefined;
        if (!firstError) firstError = { message, ...(code ? { code } : {}) };
        this.diagnostics.record({
          level: 'warn',
          source: 'main',
          event: 'workbench.datasets.catalog_provider_failed',
          message,
          plugin_id: plugin.package_id,
          ...(code ? { error_code: code } : {}),
        });
      }
    }

    if (succeededCount === 0 && firstError) {
      const code = firstError.code ?? '';
      const disconnected =
        code === 'not_connected' ||
        code === 'unauthorized' ||
        /未登录|未连接|登录状态已过期|Sign in|Not connected/i.test(firstError.message);
      return {
        status: disconnected ? 'disconnected' : 'error',
        datasets: [],
        error: firstError.message,
        ...(firstError.code ? { errorCode: firstError.code } : {}),
      };
    }

    const authorizedProviderRelations = providerRelations.filter(
      (entry) =>
        seenDatasetKeys.has(`${entry.providerPluginId}:${entry.rel.from_dataset_id}`) &&
        seenDatasetKeys.has(`${entry.providerPluginId}:${entry.rel.to_dataset_id}`),
    );
    const authorizedRelations = authorizedProviderRelations.map((entry) => entry.rel);
    if (authorizedProviderRelations.length > 0) {
      for (const item of datasets) {
        const matched = authorizedProviderRelations
          .filter(
            (entry) =>
              entry.providerPluginId === item.providerPluginId &&
              (entry.rel.from_dataset_id === item.datasetId || entry.rel.to_dataset_id === item.datasetId),
          )
          .map((entry) => entry.rel);
        if (matched.length > 0) {
          item.relations = matched;
        }
      }
    }

    const fetchedAt = latestGeneratedAt || new Date().toISOString();
    await this.workbenchRuntime
      .call({
        type: 'bootstrap',
        catalog:
          rawCatalogDatasets.length > 0
            ? {
                schema_version: 1,
                ...(factoryId ? { factory_id: factoryId } : {}),
                ...(factoryName ? { factory_name: factoryName } : {}),
                generated_at: fetchedAt,
                datasets: rawCatalogDatasets,
                ...(authorizedRelations.length > 0 ? { relations: authorizedRelations } : {}),
              }
            : null,
      })
      .catch(() => undefined);

    const activeProviders =
      succeededProviders.some((item) => item.datasetCount > 0)
        ? succeededProviders.filter((item) => item.datasetCount > 0)
        : succeededProviders;
    const result: import('../shared/contracts').WorkbenchDatasetCatalogResult = {
      status: 'ready',
      datasets,
      ...(activeProviders.length > 0 ? { providers: activeProviders } : {}),
      ...(authorizedRelations.length > 0 ? { relations: authorizedRelations } : {}),
      fetchedAt,
      ...(factoryName ? { factoryName } : {}),
    };
    this.workbenchDatasetCatalogCache = {
      expiresAt: Date.now() + 60_000,
      result,
    };
    return result;
  }

  private listWorkbenchMentionSourcesMeta(): import('../shared/contracts').WorkbenchMentionSourceMeta[] {
    const locale = resolveSeedLocale(this.store.languagePreference());
    const sources: import('../shared/contracts').WorkbenchMentionSourceMeta[] = [];
    for (const plugin of this.runtimePlugins ?? []) {
      if (!this.pluginIsAuthorized(plugin.package_id)) continue;
      for (const capability of this.pluginCapabilityCatalog.capabilities(plugin)) {
        if (capability.exposure === 'local') continue;
        for (const method of capability.methods) {
          if (method.annotations?.['mention.source'] !== true) continue;
          if (method.platforms && !method.platforms.some((platform) => platform === process.platform)) continue;
          const rawProviderName = plugin.name ?? plugin.sdk_manifest?.name;
          const providerName =
            typeof rawProviderName === 'string'
              ? rawProviderName.trim() || plugin.package_id
              : resolveSeedLocalizedText(rawProviderName, locale, plugin.package_id) || plugin.package_id;
          const rawTabLabel = method.annotations['mention.source_label'];
          const tabLabel =
            typeof rawTabLabel === 'string' && rawTabLabel.trim()
              ? rawTabLabel.trim()
              : resolveSeedLocalizedText(method.display_name, locale, providerName);
          const description = method.description
            ? resolveSeedLocalizedText(method.description, locale, '') || undefined
            : undefined;
          const explicitResolve =
            typeof method.annotations['mention.resolve_method'] === 'string'
              ? method.annotations['mention.resolve_method'].trim()
              : '';
          const resolveMethodObj = explicitResolve
            ? capability.methods.find((candidate) => candidate.name === explicitResolve)
            : capability.methods.find((candidate) => candidate.annotations?.['mention.resolve'] === true);
          sources.push({
            sourceKey: `${plugin.package_id}/${capability.id}/${method.name}`,
            providerPluginId: plugin.package_id,
            providerName,
            capability: capability.id,
            listMethod: method.name,
            ...(resolveMethodObj ? { resolveMethod: resolveMethodObj.name } : {}),
            tabLabel,
            ...(description ? { description } : {}),
            ...(plugin.icon_data_url ? { iconDataUrl: plugin.icon_data_url } : {}),
            ...(plugin.icon_dark_data_url ? { iconDarkDataUrl: plugin.icon_dark_data_url } : {}),
            supportsSearch: method.annotations['mention.supports_search'] !== false,
            ...(method.annotations['mention.supports_hierarchy'] === true ? { supportsHierarchy: true } : {}),
          });
        }
      }
    }
    return sources.sort(
      (left, right) =>
        left.tabLabel.localeCompare(right.tabLabel) ||
        left.providerName.localeCompare(right.providerName) ||
        left.sourceKey.localeCompare(right.sourceKey),
    );
  }

  private buildBuiltinPlaybookMentionSource(
    query: string,
    includeWhenEmpty: boolean,
  ): import('../shared/contracts').WorkbenchMentionSourceResult | null {
    if (!this.isFeatureEnabled('delegate')) {
      return null;
    }
    this.syncBrowserWorkScope();
    const allPlaybooks = this.browserWorkspace.listPlaybooks();
    if (allPlaybooks.length === 0 && !includeWhenEmpty) {
      return null;
    }
    const locale = resolveSeedLocale(this.store.languagePreference());
    const isEn = locale === 'en-US';
    const tabLabel = isEn ? 'Delegate Playbooks' : '代劳剧本';
    const providerName = isEn ? 'Delegate Browser' : '代劳浏览器';
    const sourceKey = 'builtin.browser/browser/playbooks';
    const q = query.trim().toLowerCase();
    const matched = q
      ? allPlaybooks.filter(
          (pb) =>
            pb.name.toLowerCase().includes(q) ||
            pb.description.toLowerCase().includes(q) ||
            pb.site_origin.toLowerCase().includes(q) ||
            pb.id.toLowerCase().includes(q),
        )
      : allPlaybooks;

    const items: import('../shared/contracts').WorkbenchMentionSourceItem[] = matched.map((pb) => {
      const host = (() => {
        try {
          return new URL(pb.site_origin).host || pb.site_origin;
        } catch {
          return pb.site_origin;
        }
      })();
      const paramHint =
        pb.inputs.length > 0
          ? isEn
            ? `Params: ${pb.inputs.map((p) => p.label || p.key).join(', ')}`
            : `参数：${pb.inputs.map((p) => p.label || p.key).join('、')}`
          : '';
      const outputHint =
        pb.outputs.length > 0
          ? isEn
            ? `Outputs: ${pb.outputs.map((o) => o.key).join(', ')}`
            : `输出：${pb.outputs.map((o) => o.key).join('、')}`
          : '';
      const descParts = [pb.description, paramHint, outputHint].filter(Boolean);
      return {
        sourceKey,
        providerPluginId: 'builtin.browser',
        providerName,
        tabLabel,
        itemId: pb.id,
        label: pb.name,
        subtitle: host,
        ...(descParts.length > 0 ? { description: descParts.join(' · ') } : {}),
        badge: isEn ? `${pb.step_count} steps` : `${pb.step_count} 步`,
        uri: pb.site_origin,
      };
    });

    return {
      source: {
        sourceKey,
        providerPluginId: 'builtin.browser',
        providerName,
        capability: 'browser',
        listMethod: 'list_playbooks',
        resolveMethod: 'get_playbook',
        tabLabel,
        description: isEn
          ? 'Reusable YAML web automation playbooks recorded in Delegate'
          : '在「代劳」中通过「带我做一遍」录制的网页自动化剧本',
        supportsSearch: true,
      },
      status: 'ready',
      items,
    };
  }

  async workbenchListMentionSources(options?: {
    query?: string;
    sourceKey?: string;
    parentId?: string;
    mode?: 'flat' | 'hierarchy';
    refresh?: boolean;
  }): Promise<import('../shared/contracts').WorkbenchMentionSourcesCatalogResult> {
    const query = options?.query?.trim() || '';
    const sourceKeyFilter = options?.sourceKey?.trim() || '';
    const hasParentId = typeof options?.parentId === 'string';
    const parentId = hasParentId ? options.parentId!.trim() : undefined;
    const isHierarchy = !query && (options?.mode === 'hierarchy' || hasParentId);
    const cacheable = !query && !sourceKeyFilter && !isHierarchy;
    if (
      cacheable &&
      !options?.refresh &&
      this.workbenchMentionSourcesCache &&
      this.workbenchMentionSourcesCache.expiresAt > Date.now()
    ) {
      return this.workbenchMentionSourcesCache.result;
    }

    await this.waitForWorkbenchPluginsReady();
    const allMetas = this.listWorkbenchMentionSourcesMeta();
    const targetMetas = sourceKeyFilter
      ? allMetas.filter((meta) => meta.sourceKey === sourceKeyFilter)
      : allMetas;

    const sources = await Promise.all(
      targetMetas.map(async (meta): Promise<import('../shared/contracts').WorkbenchMentionSourceResult> => {
        try {
          const useHierarchy = isHierarchy && meta.supportsHierarchy === true;
          const raw = (await this.connector.invokePluginCapability(
            'builtin.workbench',
            {
              provider_plugin_id: meta.providerPluginId,
              capability: meta.capability,
              method: meta.listMethod,
              arguments: {
                ...(query ? { query } : {}),
                ...(useHierarchy
                  ? { mode: 'hierarchy', parent_id: parentId ?? '', limit: 200 }
                  : { limit: query ? 30 : 20 }),
              },
              request_id: randomUUID(),
            },
            ['builtin.workbench'],
          )) as Record<string, unknown> | null;
          const rawStatus = typeof raw?.status === 'string' ? raw.status.trim() : 'ready';
          const status: 'ready' | 'unconfigured' | 'error' =
            rawStatus === 'unconfigured' || rawStatus === 'error' ? rawStatus : 'ready';
          const message =
            typeof raw?.message === 'string' && raw.message.trim() ? raw.message.trim().slice(0, 400) : undefined;
          const rawItems = Array.isArray(raw?.items) ? raw.items : [];
          const seenKeys = new Set<string>();
          const items: import('../shared/contracts').WorkbenchMentionSourceItem[] = [];
          const maxItems = useHierarchy ? 200 : 50;
          for (const entry of rawItems) {
            if (!entry || typeof entry !== 'object') continue;
            const rec = entry as Record<string, unknown>;
            const itemId = typeof rec.id === 'string' ? rec.id.trim() : '';
            const label = typeof rec.label === 'string' ? rec.label.trim() : '';
            const itemKind = rec.kind === 'folder' ? ('folder' as const) : undefined;
            const dedupeKey = `${itemKind ?? 'item'}:${itemId}`;
            if (!itemId || !label || seenKeys.has(dedupeKey)) continue;
            seenKeys.add(dedupeKey);
            const hasChildren =
              typeof rec.has_children === 'boolean'
                ? rec.has_children
                : itemKind === 'folder'
                  ? true
                  : undefined;
            const subtitle =
              typeof rec.subtitle === 'string' && rec.subtitle.trim() ? rec.subtitle.trim().slice(0, 300) : undefined;
            const description =
              typeof rec.description === 'string' && rec.description.trim()
                ? rec.description.trim().slice(0, 600)
                : undefined;
            const badge =
              typeof rec.badge === 'string' && rec.badge.trim() ? rec.badge.trim().slice(0, 48) : undefined;
            const uri = typeof rec.uri === 'string' && rec.uri.trim() ? rec.uri.trim().slice(0, 2048) : undefined;
            items.push({
              sourceKey: meta.sourceKey,
              providerPluginId: meta.providerPluginId,
              providerName: meta.providerName,
              tabLabel: meta.tabLabel,
              itemId,
              ...(itemKind ? { itemKind } : {}),
              ...(hasChildren !== undefined ? { hasChildren } : {}),
              label: label.slice(0, 200),
              ...(subtitle ? { subtitle } : {}),
              ...(description ? { description } : {}),
              ...(badge ? { badge } : {}),
              ...(uri ? { uri } : {}),
              ...(meta.iconDataUrl ? { iconDataUrl: meta.iconDataUrl } : {}),
              ...(meta.iconDarkDataUrl ? { iconDarkDataUrl: meta.iconDarkDataUrl } : {}),
            });
            if (items.length >= maxItems) break;
          }
          return {
            source: meta,
            status,
            items,
            ...(message ? { message } : {}),
          };
        } catch (err) {
          const code =
            err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code ?? '') : '';
          const message = err instanceof Error ? err.message : String(err);
          const isUnconfigured =
            code === 'not_configured' || code === 'unconfigured' || /not configured|未配置|选择.*库/i.test(message);
          return {
            source: meta,
            status: isUnconfigured ? 'unconfigured' : 'error',
            items: [],
            message: message.slice(0, 400),
          };
        }
      }),
    );

    const builtinPlaybookSourceKey = 'builtin.browser/browser/playbooks';
    const wantPlaybooks = !sourceKeyFilter || sourceKeyFilter === builtinPlaybookSourceKey;
    const builtinPlaybookSource = wantPlaybooks
      ? this.buildBuiltinPlaybookMentionSource(query, sourceKeyFilter === builtinPlaybookSourceKey)
      : null;
    const mergedSources = builtinPlaybookSource ? [builtinPlaybookSource, ...sources] : sources;

    const result: import('../shared/contracts').WorkbenchMentionSourcesCatalogResult = {
      sources: mergedSources,
      fetchedAt: new Date().toISOString(),
    };
    if (cacheable) {
      this.workbenchMentionSourcesCache = {
        expiresAt: Date.now() + 15_000,
        result,
      };
    }
    return result;
  }

  private sanitizeEnterpriseBrandUrl(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml)(;[^,]*)?,/i.test(trimmed)) return trimmed;
    return null;
  }

  private hasEnterpriseBrandingProvider(packageId: string): boolean {
    if (typeof this.findEnterpriseConnectorPlugins !== 'function') return false;
    return this.findEnterpriseConnectorPlugins('workbench_cloud').some(
      (plugin) =>
        plugin.package_id === packageId &&
        Boolean(
          this.pluginCapabilityCatalog
            ?.capabilities(plugin)
            .find((item) => item.id === 'workbench_cloud')
            ?.methods.some((method) => method.name === 'get_branding'),
        ),
    );
  }

  private async refreshEnterpriseBranding(opts?: { force?: boolean }): Promise<void> {
    if (typeof this.isEnterpriseCloudMode !== 'function') return;
    if (!this.isEnterpriseCloudMode()) {
      const hadValue = this.enterpriseBranding !== null;
      this.enterpriseBrandingSeq = (this.enterpriseBrandingSeq ?? 0) + 1;
      this.enterpriseBranding = null;
      this.enterpriseBrandingFetchedAt = 0;
      if (hadValue && typeof this.publishSnapshot === 'function') {
        await this.publishSnapshot().catch(() => undefined);
      }
      return;
    }
    if (!opts?.force && Date.now() - this.enterpriseBrandingFetchedAt < 300_000) {
      return;
    }
    if (this.enterpriseBrandingInFlight && !opts?.force) {
      return await this.enterpriseBrandingInFlight;
    }
    const provider =
      typeof this.findEnterpriseConnectorPlugins === 'function'
        ? this.findEnterpriseConnectorPlugins('workbench_cloud').find((plugin) =>
            this.pluginCapabilityCatalog
              ?.capabilities(plugin)
              .find((item) => item.id === 'workbench_cloud')
              ?.methods.some((method) => method.name === 'get_branding'),
          )
        : undefined;
    if (!provider || !this.connector) return;

    const seq = (this.enterpriseBrandingSeq = (this.enterpriseBrandingSeq ?? 0) + 1);
    const run = (async () => {
      try {
        const res = (await this.connector.invokePluginCapability(
          'builtin.workbench',
          {
            provider_plugin_id: provider.package_id,
            capability: 'workbench_cloud',
            method: 'get_branding',
            arguments: {},
            request_id: randomUUID(),
          },
          ['builtin.workbench'],
          undefined,
          { trace_id: randomUUID(), span_id: randomUUID(), activity_visibility: 'technical' },
        )) as {
          client_branding?: {
            mode?: unknown;
            name?: unknown;
            logo_url?: unknown;
            logo_dark_url?: unknown;
            icon_url?: unknown;
            icon_dark_url?: unknown;
          } | null;
        } | null;

        if (seq !== this.enterpriseBrandingSeq || !this.isEnterpriseCloudMode()) {
          return;
        }
        this.enterpriseBrandingFetchedAt = Date.now();
        const raw = res?.client_branding;
        let next: SeedEnterpriseClientBranding | null = null;
        if (raw && typeof raw === 'object') {
          const mode =
            raw.mode === 'text' || raw.mode === 'icon_text' || raw.mode === 'full_logo'
              ? raw.mode
              : 'default';
          next = {
            mode,
            name: typeof raw.name === 'string' ? raw.name.trim() : '',
            logoUrl: this.sanitizeEnterpriseBrandUrl(raw.logo_url),
            logoDarkUrl: this.sanitizeEnterpriseBrandUrl(raw.logo_dark_url),
            iconUrl: this.sanitizeEnterpriseBrandUrl(raw.icon_url),
            iconDarkUrl: this.sanitizeEnterpriseBrandUrl(raw.icon_dark_url),
          };
        }
        if (JSON.stringify(this.enterpriseBranding) !== JSON.stringify(next)) {
          this.enterpriseBranding = next;
          if (typeof this.publishSnapshot === 'function') {
            await this.publishSnapshot().catch(() => undefined);
          }
        }
      } catch {
        // Keep existing cached branding if Edge branding fetch fails.
      }
    })();

    this.enterpriseBrandingInFlight = run;
    try {
      await run;
    } finally {
      if (this.enterpriseBrandingInFlight === run) {
        this.enterpriseBrandingInFlight = null;
      }
    }
  }

  private async syncWorkbenchDataCatalogBestEffort(timeoutMs = 3500): Promise<void> {
    void this.refreshEnterpriseBranding();
    if (!Array.isArray(this.runtimePlugins) || !this.pluginCapabilityCatalog) {
      return;
    }
    if (this.workbenchDatasetCatalogCache && this.workbenchDatasetCatalogCache.expiresAt > Date.now()) {
      return;
    }
    if (this.findEnterpriseConnectorPlugins('enterprise_data').length === 0) {
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        this.workbenchListDatasets({ refresh: false }).catch(() => undefined),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } catch {
      // Best-effort catalog sync must never block workbench submission.
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async invokeWorkbenchHostService(service: string, args: Record<string, unknown>): Promise<unknown> {
    await this.waitForWorkbenchPluginsReady();
    if (service === 'seed.workbench.dataset.query') {
      const resolvedDatasetId =
        (typeof args.datasetId === 'string' && args.datasetId.trim()) ||
        (typeof args.dataset_id === 'string' && args.dataset_id.trim()) ||
        '';
      if (!resolvedDatasetId) {
        throw Object.assign(new Error('缺少有效的数据集 ID（datasetId）。'), { code: 'invalid_arguments' });
      }
      const requestedProviderId =
        (typeof args.providerPluginId === 'string' && args.providerPluginId.trim()) ||
        (typeof args.provider_plugin_id === 'string' && args.provider_plugin_id.trim()) ||
        undefined;
      const preferredProviderId =
        (typeof args.preferredProviderPluginId === 'string' && args.preferredProviderPluginId.trim()) ||
        (typeof args.preferred_provider_plugin_id === 'string' && args.preferred_provider_plugin_id.trim()) ||
        undefined;
      const appIdHint =
        (typeof args.appId === 'string' && args.appId.trim()) ||
        (typeof args.app_id === 'string' && args.app_id.trim()) ||
        undefined;
      const plugin = this.findEnterpriseConnectorPlugin('enterprise_data', resolvedDatasetId, {
        providerPluginId: requestedProviderId,
        preferredProviderPluginId: preferredProviderId,
        appId: appIdHint,
      });
      if (!plugin) {
        throw Object.assign(
          new Error('未安装或未启用企业业务云连接器插件（enterprise_data），无法查询企业数据集。'),
          { code: 'enterprise_connector_unavailable' },
        );
      }
      const cap = this.pluginCapabilityCatalog
        .capabilities(plugin)
        .find((item) => item.id === 'enterprise_data' || item.id === 'business_cloud');
      if (!cap) {
        throw Object.assign(new Error('企业业务云连接器插件未声明数据查询能力。'), {
          code: 'enterprise_connector_unavailable',
        });
      }

      const rawQuery = args.query && typeof args.query === 'object' ? (args.query as Record<string, unknown>) : {};
      const page =
        typeof rawQuery.page === 'number' && Number.isFinite(rawQuery.page) && rawQuery.page >= 1
          ? Math.floor(rawQuery.page)
          : 1;
      const rawLimit =
        typeof rawQuery.limit === 'number' && Number.isFinite(rawQuery.limit)
          ? rawQuery.limit
          : typeof rawQuery.page_size === 'number' && Number.isFinite(rawQuery.page_size)
            ? rawQuery.page_size
            : 50;
      const pageSize = Math.min(500, Math.max(1, Math.floor(rawLimit)));
      const cursor =
        typeof rawQuery.cursor === 'string' && rawQuery.cursor
          ? rawQuery.cursor
          : page > 1
            ? Buffer.from(JSON.stringify({ offset: (page - 1) * pageSize }), 'utf8').toString('base64url')
            : undefined;
      const normalizedSort = Array.isArray(rawQuery.sort)
        ? rawQuery.sort
            .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
            .map((s) => ({
              field: String(s.field ?? ''),
              dir: s.dir === 'desc' || s.direction === 'desc' ? 'desc' : 'asc',
            }))
            .filter((s) => Boolean(s.field))
        : [];
      const normalizedAggregations = Array.isArray(rawQuery.aggregations)
        ? rawQuery.aggregations
        : Array.isArray(rawQuery.metrics)
          ? rawQuery.metrics
          : undefined;

      const normalizedSearch =
        rawQuery.search && typeof rawQuery.search === 'object' && !Array.isArray(rawQuery.search)
          ? (rawQuery.search as { text?: unknown; fields?: unknown })
          : undefined;
      const normalizedQuery: Record<string, unknown> = {
        ...(Array.isArray(rawQuery.select) && rawQuery.select.length > 0 ? { select: rawQuery.select } : {}),
        ...(Array.isArray(rawQuery.filters) ? { filters: rawQuery.filters } : {}),
        ...(normalizedSearch && typeof normalizedSearch.text === 'string' && normalizedSearch.text.trim()
          ? { search: normalizedSearch }
          : {}),
        ...(Array.isArray(rawQuery.joins) && rawQuery.joins.length > 0 ? { joins: rawQuery.joins } : {}),
        ...(normalizedSort.length > 0 ? { sort: normalizedSort } : {}),
        limit: pageSize,
        ...(cursor ? { cursor } : {}),
        include_total: rawQuery.include_total !== false,
        ...(rawQuery.bypass_cache ? { bypass_cache: true } : {}),
        ...(Array.isArray(rawQuery.group_by) && rawQuery.group_by.length > 0 ? { group_by: rawQuery.group_by } : {}),
        ...(Array.isArray(rawQuery.time_buckets) && rawQuery.time_buckets.length > 0
          ? { time_buckets: rawQuery.time_buckets }
          : {}),
        ...(Array.isArray(normalizedAggregations) && normalizedAggregations.length > 0
          ? { aggregations: normalizedAggregations }
          : {}),
        ...(Array.isArray(rawQuery.having) && rawQuery.having.length > 0 ? { having: rawQuery.having } : {}),
      };

      const cachedItem = this.workbenchDatasetCatalogCache?.result?.datasets?.find(
        (item) => item.providerPluginId === plugin.package_id && item.datasetId === resolvedDatasetId,
      );
      const isManagedCollectionRef =
        cachedItem?.sourceKind === 'managed_collection' ||
        /^(?:org|plg_[a-z0-9_]+|wb_[a-z0-9_]+)\.[a-z][a-z0-9_]*$/i.test(resolvedDatasetId);
      const workbenchCloudCap = this.pluginCapabilityCatalog
        .capabilities(plugin)
        .find((item) => item.id === 'workbench_cloud');
      const supportsEdgeCommand = Boolean(
        workbenchCloudCap?.methods?.some((method) => method.name === 'edge_command'),
      );

      const rawResponse = (
        isManagedCollectionRef && supportsEdgeCommand
          ? await this.connector.invokePluginCapability(
              'builtin.workbench',
              {
                provider_plugin_id: plugin.package_id,
                capability: 'workbench_cloud',
                method: 'edge_command',
                arguments: {
                  command: {
                    type: 'items.query',
                    collection: resolvedDatasetId,
                    query: {
                      ...normalizedQuery,
                      page,
                      page_size: pageSize,
                    },
                  },
                },
                request_id: randomUUID(),
              },
              ['builtin.workbench'],
            )
          : await this.connector.invokePluginCapability(
              'builtin.workbench',
              {
                provider_plugin_id: plugin.package_id,
                capability: cap.id,
                method: 'query_dataset',
                arguments: {
                  datasetId: resolvedDatasetId,
                  query: normalizedQuery,
                },
                request_id: randomUUID(),
              },
              ['builtin.workbench'],
            )
      ) as Record<string, unknown> | null;

      const rows = Array.isArray(rawResponse?.rows)
        ? (rawResponse!.rows as Array<Record<string, unknown>>)
        : [];
      const total =
        typeof rawResponse?.total === 'number' && Number.isFinite(rawResponse.total)
          ? rawResponse.total
          : null;
      const hasMore =
        typeof rawResponse?.has_more === 'boolean'
          ? rawResponse.has_more
          : total !== null
            ? (page - 1) * pageSize + rows.length < total
            : rows.length >= pageSize;
      const cachePolicy =
        rawResponse?.cache_policy && typeof rawResponse.cache_policy === 'object'
          ? rawResponse.cache_policy
          : { kind: 'no_store' };
      return {
        ...rawResponse,
        dataset_id: typeof rawResponse?.dataset_id === 'string' ? rawResponse.dataset_id : resolvedDatasetId,
        rows,
        total,
        has_more: hasMore,
        ...(typeof rawResponse?.next_cursor === 'string' && rawResponse.next_cursor
          ? { next_cursor: rawResponse.next_cursor }
          : {}),
        page,
        page_size: pageSize,
        cache_policy: cachePolicy,
        fetched_at: typeof rawResponse?.fetched_at === 'string' ? rawResponse.fetched_at : new Date().toISOString(),
        source:
          typeof rawResponse?.source === 'string'
            ? rawResponse.source
            : rawResponse?.cache_hit === true
              ? 'ttl_cache'
              : 'live',
      };
    }

    if (service === 'seed.workbench.dataset.asset.read') {
      const resolvedDatasetId =
        (typeof args.datasetId === 'string' && args.datasetId.trim()) ||
        (typeof args.dataset_id === 'string' && args.dataset_id.trim()) ||
        '';
      if (!resolvedDatasetId) {
        throw Object.assign(new Error('缺少有效的数据集 ID（datasetId）。'), { code: 'invalid_arguments' });
      }
      const rawRecordId = args.recordId ?? args.record_id;
      const recordId =
        typeof rawRecordId === 'number' && Number.isFinite(rawRecordId)
          ? rawRecordId
          : typeof rawRecordId === 'string'
            ? rawRecordId.trim()
            : '';
      const field = typeof args.field === 'string' ? args.field.trim() : '';
      if (recordId === '' || !field) {
        throw Object.assign(new Error('缺少有效的记录主键（recordId）或字段名（field）。'), {
          code: 'invalid_arguments',
        });
      }
      const requestedProviderId =
        (typeof args.providerPluginId === 'string' && args.providerPluginId.trim()) ||
        (typeof args.provider_plugin_id === 'string' && args.provider_plugin_id.trim()) ||
        undefined;
      const preferredProviderId =
        (typeof args.preferredProviderPluginId === 'string' && args.preferredProviderPluginId.trim()) ||
        (typeof args.preferred_provider_plugin_id === 'string' && args.preferred_provider_plugin_id.trim()) ||
        undefined;
      const appIdHint =
        (typeof args.appId === 'string' && args.appId.trim()) ||
        (typeof args.app_id === 'string' && args.app_id.trim()) ||
        undefined;
      const plugin = this.findEnterpriseConnectorPlugin('enterprise_data', resolvedDatasetId, {
        providerPluginId: requestedProviderId,
        preferredProviderPluginId: preferredProviderId,
        appId: appIdHint,
      });
      if (!plugin) {
        throw Object.assign(
          new Error('未安装或未启用企业业务云连接器插件（enterprise_data），无法读取企业数据集附件。'),
          { code: 'enterprise_connector_unavailable' },
        );
      }
      const cap = this.pluginCapabilityCatalog
        .capabilities(plugin)
        .find((item) => item.id === 'enterprise_data' || item.id === 'business_cloud');
      if (!cap || !cap.methods.some((m) => m.name === 'read_dataset_asset')) {
        throw Object.assign(new Error('当前企业业务云连接器插件版本不支持读取数据集附件，请更新插件后重试。'), {
          code: 'enterprise_connector_unavailable',
        });
      }
      const rawResponse = (await this.connector.invokePluginCapability(
        'builtin.workbench',
        {
          provider_plugin_id: plugin.package_id,
          capability: cap.id,
          method: 'read_dataset_asset',
          arguments: {
            datasetId: resolvedDatasetId,
            recordId,
            field,
          },
          request_id: randomUUID(),
        },
        ['builtin.workbench'],
      )) as Record<string, unknown> | null;

      return {
        dataset_id: typeof rawResponse?.dataset_id === 'string' ? rawResponse.dataset_id : resolvedDatasetId,
        record_id: typeof rawResponse?.record_id === 'string' ? rawResponse.record_id : String(recordId),
        field: typeof rawResponse?.field === 'string' ? rawResponse.field : field,
        mime_type:
          typeof rawResponse?.mime_type === 'string' && rawResponse.mime_type
            ? rawResponse.mime_type
            : 'application/octet-stream',
        filename: typeof rawResponse?.filename === 'string' && rawResponse.filename ? rawResponse.filename : field,
        size: typeof rawResponse?.size === 'number' && Number.isFinite(rawResponse.size) ? rawResponse.size : 0,
        data_base64: typeof rawResponse?.data_base64 === 'string' ? rawResponse.data_base64 : '',
        fetched_at: typeof rawResponse?.fetched_at === 'string' ? rawResponse.fetched_at : new Date().toISOString(),
      };
    }

    if (service === 'seed.workbench.cloud.available') {
      const locale = resolveSeedLocale(this.store?.languagePreference?.());
      const cloudPlugins = this.findEnterpriseConnectorPlugins('workbench_cloud');
      const providers = this.resolveEnterpriseConnectorMetas(cloudPlugins, locale);
      const plugin = this.findEnterpriseConnectorPlugin('workbench_cloud');
      const hasCap = Boolean(
        plugin &&
          this.pluginCapabilityCatalog
            .capabilities(plugin)
            .some((item) => item.id === 'workbench_cloud'),
      );
      return {
        available: hasCap,
        activeProviderPluginId: hasCap && plugin ? plugin.package_id : null,
        providers,
      };
    }

    if (service === 'seed.workbench.cloud.select_provider') {
      const locale = resolveSeedLocale(this.store?.languagePreference?.());
      const requestedPluginId =
        typeof args.providerPluginId === 'string' ? args.providerPluginId.trim() : '';
      const cloudPlugins = this.findEnterpriseConnectorPlugins('workbench_cloud');
      const matched = cloudPlugins.find((item) => item.package_id === requestedPluginId);
      if (!matched) {
        throw Object.assign(
          new Error('当前组织未安装或未启用目标企业云端连接器插件。'),
          { code: 'workbench_cloud_unavailable' },
        );
      }
      const providers = this.resolveEnterpriseConnectorMetas(cloudPlugins, locale);
      return {
        available: true,
        activeProviderPluginId: matched.package_id,
        providers,
      };
    }

    if (service === 'seed.workbench.cloud') {
      const requestedProviderId =
        (typeof args.providerPluginId === 'string' && args.providerPluginId.trim()) ||
        (typeof args.provider_plugin_id === 'string' && args.provider_plugin_id.trim()) ||
        undefined;
      const plugin = this.findEnterpriseConnectorPlugin('workbench_cloud', undefined, {
        providerPluginId: requestedProviderId,
      });
      const cap = plugin
        ? this.pluginCapabilityCatalog
            .capabilities(plugin)
            .find((item) => item.id === 'workbench_cloud')
        : undefined;
      if (!plugin || !cap) {
        throw Object.assign(
          new Error(
            requestedProviderId
              ? `绑定的企业云端连接器插件（${requestedProviderId}）当前未启用或不可用。`
              : '未安装或未启用支持云端工作台（workbench_cloud）的企业连接器插件。',
          ),
          { code: 'workbench_cloud_unavailable' },
        );
      }
      const method = typeof args.method === 'string' ? args.method : '';
      const methodArgs =
        args.arguments && typeof args.arguments === 'object'
          ? (args.arguments as Record<string, unknown>)
          : {};
      if (!method) {
        throw Object.assign(new Error('Missing workbench_cloud method name.'), { code: 'invalid_request' });
      }
      return await this.connector.invokePluginCapability(
        'builtin.workbench',
        {
          provider_plugin_id: plugin.package_id,
          capability: cap.id,
          method,
          arguments: methodArgs,
          request_id: randomUUID(),
        },
        ['builtin.workbench'],
      );
    }

    if (service === 'seed.workbench.npm_fetch') {
      const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
      let parsed: URL;
      try {
        parsed = new URL(rawUrl);
      } catch {
        throw Object.assign(new Error(`Invalid npm fetch URL: ${rawUrl}`), { code: 'invalid_npm_url' });
      }
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        throw Object.assign(new Error(`Blocked unsafe npm fetch URL protocol or credentials: ${parsed.origin}`), {
          code: 'forbidden_npm_url',
        });
      }
      const hostname = parsed.hostname.toLowerCase();
      if (!hostname || hostname === 'localhost' || isIP(hostname) !== 0) {
        throw Object.assign(new Error(`Blocked non-public npm host: ${hostname}`), {
          code: 'forbidden_npm_host',
        });
      }
      const extraHosts = (process.env.MOTUSAI_WORKBENCH_NPM_REGISTRIES ?? '')
        .split(/[\s,]+/)
        .map((entry) => entry.trim())
        .filter(Boolean)
        .flatMap((entry) => {
          try {
            const u = new URL(entry);
            return u.protocol === 'https:' ? [u.hostname.toLowerCase()] : [];
          } catch {
            return [];
          }
        });
      const allowedHost =
        hostname === 'registry.npmmirror.com' ||
        hostname.endsWith('.npmmirror.com') ||
        hostname === 'registry.npmjs.org' ||
        hostname.endsWith('.npmjs.org') ||
        extraHosts.includes(hostname);
      if (!allowedHost) {
        throw Object.assign(new Error(`Blocked unauthorized npm host: ${hostname}`), {
          code: 'forbidden_npm_host',
        });
      }

      const timeoutMs =
        typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs)
          ? Math.min(60_000, Math.max(1_000, Math.floor(args.timeoutMs)))
          : 45_000;
      const accept = typeof args.accept === 'string' && args.accept.trim() ? args.accept.trim() : undefined;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await net.fetch(parsed.toString(), {
          method: 'GET',
          redirect: 'follow',
          ...(accept ? { headers: { accept } } : {}),
          signal: controller.signal,
        });
        const finalHost = new URL(res.url || parsed.toString()).hostname.toLowerCase();
        if (
          !finalHost ||
          finalHost === 'localhost' ||
          isIP(finalHost) !== 0 ||
          !(
            finalHost === 'registry.npmmirror.com' ||
            finalHost.endsWith('.npmmirror.com') ||
            finalHost === 'registry.npmjs.org' ||
            finalHost.endsWith('.npmjs.org') ||
            finalHost.endsWith('.npm.taobao.org') ||
            extraHosts.includes(finalHost)
          )
        ) {
          throw Object.assign(new Error(`Blocked unsafe npm redirect target host: ${finalHost}`), {
            code: 'forbidden_npm_host',
          });
        }
        const MAX_NPM_RESPONSE_BYTES = 30 * 1024 * 1024;
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength > MAX_NPM_RESPONSE_BYTES) {
          throw Object.assign(new Error(`npm artifact exceeds 30 MiB limit (${buf.byteLength} bytes).`), {
            code: 'npm_artifact_too_large',
          });
        }
        const headers: Record<string, string> = {};
        res.headers.forEach((value, key) => {
          headers[key] = value;
        });
        return {
          status: res.status,
          statusText: res.statusText,
          headers,
          bodyBase64: buf.toString('base64'),
        };
      } finally {
        clearTimeout(timer);
      }
    }

    throw Object.assign(new Error(`Unsupported workbench host service: ${service}`), {
      code: 'unsupported_workbench_host_service',
    });
  }

  async getWorkbenchBundle(
    appId: string,
    source: 'published' | 'staging' = 'published',
  ): Promise<WorkbenchPublishedBundle | null> {
    try {
      return await this.workbenchRuntime.getBundle(appId, source);
    } catch {
      return null;
    }
  }

  private emitWorkbenchDataInvalidation(operation: Record<string, unknown>): void {
    const rawAppId = operation['appId'];
    const opAppId = typeof rawAppId === 'string' ? rawAppId.trim() : '';
    if (!opAppId) return;

    const opType = operation['type'];
    if (opType === 'db.insert' || opType === 'db.update' || opType === 'db.delete') {
      const table = operation['table'];
      this.emit({
        type: 'workbench.data_invalidated',
        appId: opAppId,
        scope: 'db',
        ...(typeof table === 'string' && table ? { target: table } : {}),
      });
      return;
    }
    if (opType === 'kv.set') {
      const key = operation['key'];
      this.emit({
        type: 'workbench.data_invalidated',
        appId: opAppId,
        scope: 'kv',
        ...(typeof key === 'string' && key ? { target: key } : {}),
      });
      return;
    }
    if (opType === 'cloud.data.upsert' || opType === 'cloud.data.delete' || opType === 'function.test') {
      const collection = operation['collection'];
      this.emit({
        type: 'workbench.data_invalidated',
        appId: opAppId,
        scope: opType === 'function.test' ? 'all' : 'cloud',
        ...(typeof collection === 'string' && collection ? { target: collection } : {}),
      });
      return;
    }
    if (opType === 'edge.command') {
      const cmd = operation['command'];
      if (!cmd || typeof cmd !== 'object') return;
      const cmdType = (cmd as { type?: unknown }).type;
      if (
        cmdType === 'items.create' ||
        cmdType === 'items.upsert_many' ||
        cmdType === 'items.update' ||
        cmdType === 'items.delete' ||
        cmdType === 'functions.invoke'
      ) {
        // Emit 'all' so secondary tables mutated by Cloud Functions / collection hooks also refresh in mounted sandboxes.
        this.emit({
          type: 'workbench.data_invalidated',
          appId: opAppId,
          scope: 'all',
        });
      }
    }
  }

  private async runWorkbenchDatasetPreview(previewInput: {
    datasetId: string;
    providerPluginId?: string;
    limit?: number;
    select?: string[];
    filters?: Array<{ field: string; op: string; value?: unknown }>;
    sort?: Array<{ field: string; direction?: 'asc' | 'desc' }>;
  }) {
    const safeLimit = Math.min(5, Math.max(1, previewInput.limit ?? 5));
    const rawResult = (await this.invokeWorkbenchHostService('seed.workbench.dataset.query', {
      app_id: 'builtin.preview',
      dataset_id: previewInput.datasetId,
      ...(previewInput.providerPluginId ? { provider_plugin_id: previewInput.providerPluginId } : {}),
      query: {
        ...(previewInput.select?.length ? { select: previewInput.select } : {}),
        ...(previewInput.filters?.length ? { filters: previewInput.filters } : {}),
        ...(previewInput.sort?.length ? { sort: previewInput.sort } : {}),
        page: 1,
        page_size: safeLimit,
      },
    })) as {
      dataset_id?: string;
      rows?: unknown[];
      total?: number;
      cache_policy?: unknown;
      source?: unknown;
      fetched_at?: string;
    };
    const rows = Array.isArray(rawResult?.rows) ? rawResult.rows.slice(0, 5) : [];
    return {
      dataset_id: rawResult?.dataset_id || previewInput.datasetId,
      total: typeof rawResult?.total === 'number' ? rawResult.total : rows.length,
      returned_rows: rows.length,
      page_size: safeLimit,
      ...(rawResult?.cache_policy ? { cache_policy: rawResult.cache_policy } : {}),
      ...(rawResult?.source ? { source: rawResult.source } : {}),
      ...(rawResult?.fetched_at ? { fetched_at: rawResult.fetched_at } : {}),
      rows,
    };
  }

  private async runWorkbenchPageInspect(inspectInput: {
    appId: string;
    includeVisual?: boolean;
    selector?: string;
  }) {
    const requestId = randomUUID();
    let framePayload: WorkbenchPageInspectFramePayload | null = null;
    try {
      framePayload = (await new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (this.pendingPageInspections.delete(requestId)) {
            reject(new Error('读取工作台实时渲染页面超时，请确认工作台预览区已打开并加载完成。'));
          }
        }, 8_000);
        this.pendingPageInspections.set(requestId, { resolve, reject, timer });
        this.emit({
          type: 'workbench.page_inspect_request',
          requestId,
          appId: inspectInput.appId,
          ...(inspectInput.includeVisual ? { includeVisual: true } : {}),
          ...(inspectInput.selector ? { selector: inspectInput.selector } : {}),
        });
      })) as WorkbenchPageInspectFramePayload;
    } catch (error) {
      return {
        summary: {
          available: false,
          appId: inspectInput.appId,
          reason: 'sandbox_not_open',
          message: error instanceof Error ? error.message : String(error),
        },
      };
    }

    if (!framePayload?.snapshot || typeof framePayload.snapshot !== 'object') {
      return {
        summary: {
          available: false,
          appId: inspectInput.appId,
          reason: 'sandbox_not_open',
          message: '工作台实时渲染页面暂不可用或尚未挂载完成。',
        },
      };
    }

    let visual: WorkbenchPageInspectVisualMeta | undefined;
    let screenshot: { data: string; mimeType: 'image/jpeg'; width: number; height: number } | undefined;
    if (inspectInput.includeVisual) {
      if (!framePayload.visualMirror || typeof framePayload.visualMirror.rootHtml !== 'string') {
        visual = {
          captured: false,
          reason: 'frame_not_visible',
          occludedByFloatingAssistant: Boolean(framePayload.occludedByFloatingAssistant),
          message: 'Sandbox visual mirror was unavailable or exceeded size limit.',
        };
      } else {
        try {
          const baseCss = await this.readWorkbenchSandboxBaseCss();
          const captured = await captureWorkbenchMirrorWithElectron(framePayload.visualMirror, { baseCss });
          if (!captured) {
            visual = { captured: false, reason: 'capture_empty', occludedByFloatingAssistant: false };
          } else {
            screenshot = captured;
            visual = {
              captured: true,
              width: captured.width,
              height: captured.height,
              occludedByFloatingAssistant: false,
            };
          }
        } catch {
          visual = { captured: false, reason: 'window_unavailable', occludedByFloatingAssistant: false };
        }
      }
    }

    const summary = buildWorkbenchPageInspectSummary(framePayload, {
      liveContext: this.workbenchCopilotState.get(inspectInput.appId)?.context ?? null,
      visual,
    });
    return {
      summary,
      ...(screenshot ? { screenshot } : {}),
    };
  }

  private async executeExternalWorkbenchMcpOperation(operation: Record<string, unknown> & { type: string }) {
    if (operation.type === 'dev.list_apps') {
      const snap = await this.workbenchRuntime.call<WorkbenchSnapshot>({ type: 'snapshot' });
      return {
        rootDir: snap.rootDir,
        activeAppId: snap.manifest.activeAppId ?? null,
        apps: snap.manifest.apps.map((entry) => ({
          id: entry.id,
          name: entry.name,
          description: entry.description,
          icon: entry.icon,
          updatedAt: entry.updatedAt,
          hasStaging: false,
          cloud: entry.cloud
            ? {
                workbenchId: entry.cloud.workbenchId,
                role: entry.cloud.role,
                isFork: entry.cloud.isFork,
                status: entry.cloud.status ?? 'active',
              }
            : null,
        })),
      };
    }

    const externalSourceSchema = z
      .object({
        id: z.string().min(1).max(120).optional(),
        label: z.string().min(1).max(120).optional(),
        transport: z.string().min(1).max(40).optional(),
        version: z.string().min(1).max(64).optional(),
      })
      .optional();

    if (operation.type === 'dev.create_and_open') {
      const input = z
        .object({
          type: z.literal('dev.create_and_open'),
          id: z.string().regex(/^[a-z][a-z0-9-]{1,47}$/),
          name: z.string().min(1).max(80),
          description: z.string().max(400).optional(),
          icon: z.string().max(48).optional(),
          template: z
            .enum(['blank', 'crud-table', 'data-dashboard', 'split-workspace'])
            .optional(),
          datasets: z.array(z.string().min(1).max(128)).optional(),
          capabilities: z.array(z.string().min(1).max(128)).optional(),
          source: externalSourceSchema,
        })
        .parse(operation);
      await this.workbenchRuntime.call({
        type: 'app.create',
        id: input.id,
        name: input.name,
        ...(input.description ? { description: input.description } : {}),
        ...(input.icon ? { icon: input.icon } : {}),
        ...(input.template ? { template: input.template } : {}),
        ...(input.datasets ? { datasets: input.datasets } : {}),
        ...(input.capabilities ? { capabilities: input.capabilities } : {}),
      });
      await this.workbenchRuntime.call({ type: 'app.select', appId: input.id });
      const opened = await this.workbenchRuntime.call({
        type: 'dev.open_workspace',
        appId: input.id,
        watch: true,
        ...(input.source ? { source: input.source } : {}),
      });
      await this.requestNavigation({ destination: 'workbench', appId: input.id });
      return opened;
    }

    if (operation.type === 'dev.open_workspace') {
      const input = z
        .object({
          type: z.literal('dev.open_workspace'),
          appId: z.string().min(1).max(64),
          watch: z.boolean().optional(),
          focus: z.boolean().optional(),
          source: externalSourceSchema,
        })
        .parse(operation);
      const opened = await this.workbenchRuntime.call({
        type: 'dev.open_workspace',
        appId: input.appId,
        ...(input.watch !== undefined ? { watch: input.watch } : {}),
        ...(input.source ? { source: input.source } : {}),
      });
      if (input.focus !== false) {
        await this.workbenchRuntime.call({ type: 'app.select', appId: input.appId });
        await this.requestNavigation({ destination: 'workbench', appId: input.appId });
      }
      return opened;
    }

    if (operation.type === 'dev.catalog') {
      const input = z
        .object({
          type: z.literal('dev.catalog'),
          appId: z.string().min(1).max(64).optional(),
          keyword: z.string().max(120).optional(),
        })
        .parse(operation);
      const [snap, inspect] = await Promise.all([
        this.workbenchRuntime.call<WorkbenchSnapshot>({ type: 'snapshot' }),
        this.workbenchRuntime.call<{ app?: { edgeCatalog?: Record<string, unknown> | null } | null }>({
          type: 'app.inspect',
          ...(input.appId ? { appId: input.appId, files: ['meta.json'] } : {}),
          includeCatalog: false,
          includeUiCatalog: false,
        }),
      ]);
      const kw = input.keyword?.trim().toLowerCase() ?? '';
      const allDatasets = snap.catalog?.datasets ?? [];
      const matched = kw
        ? allDatasets.filter(
            (d) =>
              d.dataset_id.toLowerCase().includes(kw) ||
              d.display_name.toLowerCase().includes(kw) ||
              d.description.toLowerCase().includes(kw),
          )
        : allDatasets;
      const relations = snap.catalog?.relations ?? [];
      const relevantIds = new Set(matched.map((d) => d.dataset_id));
      const matchedRelations = kw
        ? relations.filter((r) => relevantIds.has(r.from_dataset_id) || relevantIds.has(r.to_dataset_id))
        : relations;
      return {
        catalogStatus: snap.catalog ? 'connected' : 'disconnected',
        totalDatasets: allDatasets.length,
        datasets: matched.slice(0, 60).map((d) => ({
          dataset_id: d.dataset_id,
          display_name: d.display_name,
          description: d.description,
          operations: d.operations,
          cache_policy: d.cache_policy,
          fields: matched.length <= 15 ? d.fields.map((f) => ({ name: f.name, type: f.type, label: f.label })) : d.fields.length,
        })),
        relations: matchedRelations.slice(0, 100),
        edgeCatalog: inspect?.app?.edgeCatalog ?? null,
      };
    }

    if (operation.type === 'dataset.preview') {
      const previewInput = z
        .object({
          type: z.literal('dataset.preview'),
          datasetId: z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/),
          providerPluginId: z.string().min(1).max(128).optional(),
          limit: z.number().int().min(1).max(5).optional(),
          select: z.array(z.string().min(1).max(64)).max(100).optional(),
          filters: z
            .array(
              z.object({
                field: z.string().min(1).max(64),
                op: z.string().min(1).max(32),
                value: z.unknown(),
              }),
            )
            .max(32)
            .optional(),
          sort: z
            .array(
              z.object({
                field: z.string().min(1).max(64),
                direction: z.enum(['asc', 'desc']).optional(),
              }),
            )
            .max(6)
            .optional(),
        })
        .parse(operation);
      return await this.runWorkbenchDatasetPreview(previewInput);
    }

    if (operation.type === 'page.inspect') {
      const inspectInput = z
        .object({
          type: z.literal('page.inspect'),
          appId: z.string().min(1).max(64),
          includeVisual: z.boolean().optional(),
          selector: z.string().max(300).optional(),
        })
        .parse(operation);
      return await this.runWorkbenchPageInspect(inspectInput);
    }

    if (operation.type === 'collection.sync') {
      const syncInput = z
        .object({
          type: z.literal('collection.sync'),
          appId: z.string().min(1).max(64),
          spec: z.record(z.string(), z.unknown()),
        })
        .parse(operation);
      if (syncInput.spec.confirm_destructive === true) {
        throw Object.assign(new Error('External MCP cannot bypass destructive schema change confirmation.'), {
          code: 'destructive_schema_blocked',
        });
      }
      const result = await this.workbenchRuntime.call({
        type: 'collection.sync',
        appId: syncInput.appId,
        spec: { ...syncInput.spec, confirm_destructive: false },
      });
      this.emitWorkbenchDataInvalidation(operation);
      return result;
    }

    if (operation.type === 'dev.preview_staging') {
      const input = z
        .object({
          type: z.literal('dev.preview_staging'),
          appId: z.string().min(1).max(64),
          source: externalSourceSchema,
        })
        .parse(operation);
      return await this.workbenchRuntime.call({
        type: 'dev.preview_staging',
        appId: input.appId,
        ...(input.source ? { source: input.source } : {}),
      });
    }

    if (operation.type === 'dev.close_workspace') {
      const input = z
        .object({
          type: z.literal('dev.close_workspace'),
          appId: z.string().min(1).max(64).optional(),
        })
        .parse(operation);
      return await this.workbenchRuntime.call({
        type: 'dev.close_workspace',
        ...(input.appId ? { appId: input.appId } : {}),
      });
    }

    const ALLOWED_FORWARDED_OPS = new Set([
      'function.get',
      'function.sync',
      'function.delete',
      'function.test',
      'function.runs',
      'packages.install',
      'app.verify',
      'app.publish',
      'git.log',
      'git.revert',
    ]);
    if (!ALLOWED_FORWARDED_OPS.has(operation.type)) {
      throw Object.assign(new Error(`Unsupported external MCP workbench operation: ${operation.type}`), {
        code: 'unsupported_operation',
      });
    }
    const result = await this.workbenchRuntime.call(operation as WorkbenchRuntimeOperation);
    this.emitWorkbenchDataInvalidation(operation);
    this.cacheWorkbenchAppNames(result);
    return result;
  }

  private recordWorkbenchBadges(
    providerPluginId: string,
    mode: 'snapshot' | 'delta',
    badges: import('../shared/contracts').WorkbenchCloudBadgeItem[],
  ): void {
    const store = this.workbenchBadgesByProvider;
    if (!store) return;
    const providerMap =
      mode === 'snapshot'
        ? new Map<string, import('../shared/contracts').WorkbenchCloudBadgeItem>()
        : new Map(store.get(providerPluginId));
    for (const badge of badges) {
      if (badge.count > 0 || badge.dot) {
        providerMap.set(badge.workbench_id, badge);
      } else {
        providerMap.delete(badge.workbench_id);
      }
    }
    store.set(providerPluginId, providerMap);
  }

  private hasAnyCloudWorkbenchBadge(): boolean {
    const store = this.workbenchBadgesByProvider;
    if (!store) return false;
    for (const providerMap of store.values()) {
      for (const badge of providerMap.values()) {
        if (badge.count > 0 || badge.dot) return true;
      }
    }
    return false;
  }

  private resolveEffectiveWorkbenchBadge(
    appId: string,
    cloudWorkbenchId: string | null | undefined,
    providerPluginId?: string | null,
  ): {
    count: number;
    dot: boolean;
    tone: 'danger' | 'warning' | 'info' | 'neutral';
    updated_at: string;
  } | null {
    const cloudBadge = this.lookupWorkbenchBadge(cloudWorkbenchId, providerPluginId);
    const localBadge = this.workbenchSidebarBadgesByAppId?.get(appId) ?? null;
    const hasCloud = Boolean(cloudBadge && (cloudBadge.count > 0 || cloudBadge.dot));
    const hasLocal = Boolean(localBadge && (localBadge.count > 0 || localBadge.dot));
    if (hasCloud && hasLocal) {
      const cloudTs = Date.parse(cloudBadge!.updated_at);
      const localTs = Date.parse(localBadge!.updated_at);
      if (Number.isFinite(localTs) && (!Number.isFinite(cloudTs) || localTs > cloudTs)) {
        return localBadge!;
      }
      return {
        count: cloudBadge!.count,
        dot: cloudBadge!.dot,
        tone: cloudBadge!.tone,
        updated_at: cloudBadge!.updated_at,
      };
    }
    if (hasCloud) {
      return {
        count: cloudBadge!.count,
        dot: cloudBadge!.dot,
        tone: cloudBadge!.tone,
        updated_at: cloudBadge!.updated_at,
      };
    }
    return hasLocal ? localBadge! : null;
  }

  private lookupWorkbenchBadge(
    cloudWorkbenchId: string | null | undefined,
    providerPluginId?: string | null,
  ): import('../shared/contracts').WorkbenchCloudBadgeItem | null {
    const id = cloudWorkbenchId?.trim();
    const store = this.workbenchBadgesByProvider;
    if (!id || !store) return null;
    if (providerPluginId) {
      return store.get(providerPluginId)?.get(id) ?? null;
    }
    for (const providerMap of store.values()) {
      const hit = providerMap.get(id);
      if (hit) return hit;
    }
    return null;
  }

  private async syncWorkbenchBadgesBestEffort(providerPluginId?: string): Promise<{
    entries: Array<{ providerPluginId: string; badges: import('../shared/contracts').WorkbenchCloudBadgeItem[] }>;
  }> {
    const entries: Array<{
      providerPluginId: string;
      badges: import('../shared/contracts').WorkbenchCloudBadgeItem[];
    }> = [];
    if (typeof this.findEnterpriseConnectorPlugins !== 'function' || !this.connector) {
      return { entries };
    }
    const requestedId = providerPluginId?.trim();
    const providers = this.findEnterpriseConnectorPlugins('workbench_cloud').filter(
      (plugin) => !requestedId || plugin.package_id === requestedId,
    );
    const badgeSchema = z.object({
      workbench_id: z.string().min(1),
      count: z.number().int().min(0).max(9999),
      dot: z.boolean(),
      tone: z.enum(['danger', 'warning', 'info', 'neutral']),
      auto_clear_on_focus: z.boolean(),
      updated_at: z.string().min(1),
    });

    for (const plugin of providers) {
      const cap = this.pluginCapabilityCatalog
        ?.capabilities(plugin)
        .find((item) => item.id === 'workbench_cloud');
      if (!cap?.methods.some((method) => method.name === 'list_badges')) continue;
      try {
        const res = await this.connector.invokePluginCapability(
          'builtin.workbench',
          {
            provider_plugin_id: plugin.package_id,
            capability: 'workbench_cloud',
            method: 'list_badges',
            arguments: {},
            request_id: randomUUID(),
          },
          ['builtin.workbench'],
        );
        const parsed = z.object({ badges: z.array(badgeSchema).max(500) }).safeParse(res);
        if (!parsed.success) continue;
        this.recordWorkbenchBadges(plugin.package_id, 'snapshot', parsed.data.badges);
        entries.push({ providerPluginId: plugin.package_id, badges: parsed.data.badges });
        this.emit?.({
          type: 'workbench.badges.changed',
          mode: 'snapshot',
          providerPluginId: plugin.package_id,
          badges: parsed.data.badges,
        });
      } catch {
        // Best-effort sync; ignore offline/unconfigured cloud connectors
      }
    }
    this.lastWorkbenchBadgeSyncAt = Date.now();
    return { entries };
  }

  private async resolveCurrentUserContext(): Promise<{
    seedUser: ReturnType<typeof pluginUserProfile>;
    organization: { id: string; name: string } | null;
    enterpriseCloudActive: boolean;
    edgeUser: {
      id: string;
      username: string;
      display_name: string;
      role: string;
      department: string;
      factory_id: string;
      factory_name: string;
    } | null;
  }> {
    const organization = typeof this.resolveActiveOrganization === 'function' ? this.resolveActiveOrganization() : null;
    const seedUser = pluginUserProfile(this.user, organization);
    const enterpriseCloudActive =
      typeof this.isEnterpriseCloudMode === 'function' ? this.isEnterpriseCloudMode() : false;
    let edgeUser: {
      id: string;
      username: string;
      display_name: string;
      role: string;
      department: string;
      factory_id: string;
      factory_name: string;
    } | null = null;
    const provider =
      typeof this.findEnterpriseConnectorPlugins === 'function'
        ? this.findEnterpriseConnectorPlugins('workbench_cloud').find((plugin) =>
            this.pluginCapabilityCatalog
              ?.capabilities(plugin)
              .find((item) => item.id === 'workbench_cloud')
              ?.methods.some((method) => method.name === 'get_current_user'),
          )
        : undefined;
    if (provider && this.connector) {
      try {
        const res = (await this.connector.invokePluginCapability(
          'builtin.workbench',
          {
            provider_plugin_id: provider.package_id,
            capability: 'workbench_cloud',
            method: 'get_current_user',
            arguments: {},
            request_id: randomUUID(),
          },
          ['builtin.workbench'],
        )) as {
          user?: {
            id?: unknown;
            username?: unknown;
            display_name?: unknown;
            role?: unknown;
            department?: unknown;
          } | null;
          factory_id?: unknown;
          factory_name?: unknown;
        } | null;
        const u = res?.user;
        if (u && typeof u.id === 'string' && u.id.trim()) {
          edgeUser = {
            id: u.id.trim(),
            username: typeof u.username === 'string' ? u.username.trim() : '',
            display_name: typeof u.display_name === 'string' ? u.display_name.trim() : '',
            role: typeof u.role === 'string' ? u.role.trim() : '',
            department: typeof u.department === 'string' ? u.department.trim() : '',
            factory_id: typeof res?.factory_id === 'string' ? res.factory_id.trim() : '',
            factory_name: typeof res?.factory_name === 'string' ? res.factory_name.trim() : '',
          };
        }
      } catch {
        // Fall back to Seed profile when Edge identity lookup is unavailable.
      }
    }
    return { seedUser, organization, enterpriseCloudActive, edgeUser };
  }

  async workbenchTemplateCall<T = unknown>(
    operation: import('../shared/workbench-templates').WorkbenchTemplateOperation,
  ): Promise<T> {
    return (await this.workbenchTemplatesCoordinator.handle(operation)) as T;
  }

  async workbenchCall<T = unknown>(operation: WorkbenchRuntimeOperation): Promise<T> {
    if (operation.type === 'user.current') {
      const ctx = await this.resolveCurrentUserContext();
      if (ctx.edgeUser) {
        const displayName = ctx.edgeUser.display_name || ctx.edgeUser.username || ctx.seedUser?.display_name || '';
        const org =
          ctx.organization ??
          (ctx.edgeUser.factory_name
            ? { id: ctx.edgeUser.factory_id || 'edge', name: ctx.edgeUser.factory_name }
            : null);
        return {
          id: ctx.edgeUser.id,
          displayName,
          ...(ctx.edgeUser.username || ctx.seedUser?.username
            ? { username: ctx.edgeUser.username || ctx.seedUser?.username || undefined }
            : {}),
          avatarUrl: ctx.seedUser?.avatar_url ?? null,
          ...(ctx.edgeUser.role ? { role: ctx.edgeUser.role } : {}),
          ...(ctx.edgeUser.department ? { department: ctx.edgeUser.department } : {}),
          organization: org,
          source: 'edge',
        } as T;
      }
      if (this.user && ctx.seedUser) {
        return {
          id: this.user.id,
          displayName: ctx.seedUser.display_name,
          ...(ctx.seedUser.username ? { username: ctx.seedUser.username } : {}),
          avatarUrl: ctx.seedUser.avatar_url,
          organization: ctx.organization,
          source: 'seed',
        } as T;
      }
      return null as T;
    }
    if (operation.type === 'org.directory') {
      const provider =
        typeof this.findEnterpriseConnectorPlugins === 'function'
          ? this.findEnterpriseConnectorPlugins('workbench_cloud').find((plugin) =>
              this.pluginCapabilityCatalog
                ?.capabilities(plugin)
                .find((item) => item.id === 'workbench_cloud')
                ?.methods.some((method) => method.name === 'get_org_directory'),
            )
          : undefined;
      if (!provider || !this.connector) {
        return null as T;
      }
      try {
        return (await this.connector.invokePluginCapability(
          'builtin.workbench',
          {
            provider_plugin_id: provider.package_id,
            capability: 'workbench_cloud',
            method: 'get_org_directory',
            arguments: {},
            request_id: randomUUID(),
          },
          ['builtin.workbench'],
        )) as T;
      } catch {
        return null as T;
      }
    }
    if (operation.type === 'sidebar.badges.sync') {
      const normalizeScopeKey = (raw: unknown): string => {
        const trimmed = typeof raw === 'string' ? raw.trim() : '';
        if (!trimmed || trimmed === 'default') return 'default';
        return trimmed.startsWith('org:') ? trimmed.slice(4).trim() || 'default' : trimmed;
      };
      const expectedScope = normalizeScopeKey(this.activeWorkbenchScopeId());
      const incomingScope = normalizeScopeKey(operation.scopeKey);
      if (incomingScope !== expectedScope) {
        return { ok: false, stale: true } as T;
      }
      const next = new Map<
        string,
        {
          count: number;
          dot: boolean;
          tone: 'danger' | 'warning' | 'info' | 'neutral';
          updated_at: string;
        }
      >();
      const rawBadges =
        operation.badges && typeof operation.badges === 'object' && !Array.isArray(operation.badges)
          ? operation.badges
          : {};
      const validTones = new Set(['danger', 'warning', 'info', 'neutral']);
      for (const [appId, entry] of Object.entries(rawBadges)) {
        const cleanAppId = appId.trim();
        if (!cleanAppId || !entry || typeof entry !== 'object') continue;
        const count =
          typeof entry.count === 'number' && Number.isFinite(entry.count)
            ? Math.max(0, Math.min(9999, Math.floor(entry.count)))
            : 0;
        const dot = entry.dot === true;
        if (count === 0 && !dot) continue;
        const tone = (
          typeof entry.tone === 'string' && validTones.has(entry.tone) ? entry.tone : 'danger'
        ) as 'danger' | 'warning' | 'info' | 'neutral';
        const updatedAt =
          typeof entry.updatedAt === 'string' && entry.updatedAt.trim()
            ? entry.updatedAt.trim()
            : new Date().toISOString();
        next.set(cleanAppId, { count, dot, tone, updated_at: updatedAt });
      }
      this.workbenchSidebarBadgesByAppId.clear();
      for (const [k, v] of next) this.workbenchSidebarBadgesByAppId.set(k, v);
      return { ok: true, count: next.size } as T;
    }
    if (operation.type === 'cloud.badges.list') {
      return (await this.syncWorkbenchBadgesBestEffort(operation.providerPluginId)) as T;
    }
    if (operation.type === 'cloud.badges.clear') {
      const requestedProviderId = operation.providerPluginId?.trim() || undefined;
      const plugin = this.findEnterpriseConnectorPlugin('workbench_cloud', undefined, {
        providerPluginId: requestedProviderId,
      });
      const cap = plugin
        ? this.pluginCapabilityCatalog.capabilities(plugin).find((item) => item.id === 'workbench_cloud')
        : undefined;
      if (!plugin || !cap?.methods.some((method) => method.name === 'clear_badge') || !this.connector) {
        return { ok: false } as T;
      }
      try {
        const result = await this.connector.invokePluginCapability(
          'builtin.workbench',
          {
            provider_plugin_id: plugin.package_id,
            capability: 'workbench_cloud',
            method: 'clear_badge',
            arguments: { workbenchId: operation.workbenchId },
            request_id: randomUUID(),
          },
          ['builtin.workbench'],
        );
        this.workbenchBadgesByProvider?.get(plugin.package_id)?.delete(operation.workbenchId);
        this.emit({ type: 'home.changed' });
        return { ok: true, result } as T;
      } catch {
        return { ok: false } as T;
      }
    }
    const effectiveOperation: WorkbenchRuntimeOperation =
      operation.type === 'cloud.publish' && operation.copilot === undefined
        ? {
            ...operation,
            copilot: this.workbenchCopilotState?.get?.(operation.appId)?.copilot ?? undefined,
          }
        : operation;
    const result = await this.workbenchRuntime.call<T>(effectiveOperation);
    this.emitWorkbenchDataInvalidation(operation as Record<string, unknown>);
    this.cacheWorkbenchAppNames(result);
    if (operation.type === 'snapshot' && result && typeof result === 'object') {
      const pending = await this.agentRuntime
        .call<{ context_ids?: string[] }>({
          type: 'sessions.pending_questions',
          owner_id: 'builtin.workbench',
          profile: 'workbench-build',
        })
        .catch(() => null);
      const unscopedPrefix = 'workbench-build:';
      const snapshotManifest = (result as { manifest?: { apps?: Array<{ id?: unknown }> } }).manifest;
      const apps = Array.isArray(snapshotManifest?.apps) ? snapshotManifest.apps : [];
      const visibleAppIds = new Set(
        apps.map((appEntry) => (typeof appEntry?.id === 'string' ? appEntry.id.trim() : '')).filter(Boolean),
      );
      const pendingAskAppIds = Array.from(
        new Set(
          (pending?.context_ids ?? [])
            .map((id) => {
              if (id.startsWith(unscopedPrefix)) return id.slice(unscopedPrefix.length).trim();
              const legacyScoped = /^org:[^:]+:workbench-build:(.+)$/.exec(id);
              return legacyScoped?.[1]?.trim() ?? '';
            })
            .filter((appId) => Boolean(appId) && appId !== 'global' && visibleAppIds.has(appId)),
        ),
      );
      return {
        ...(result as Record<string, unknown>),
        pendingAskAppIds,
      } as T;
    }
    if (operation.type === 'app.delete' && operation.appId?.trim()) {
      const profiles: Array<import('../shared/agent-runtime').WorkbenchAssistantProfile> = [
        'workbench-build',
        'workbench-copilot',
      ];
      for (const profile of profiles) {
        const contextId = this.workbenchAssistantContextId(operation.appId, profile);
        await this.agentRuntime
          .call({ type: 'contexts.delete', owner_id: 'builtin.workbench', context_id: contextId })
          .catch(() => undefined);
      }
    }
    return result;
  }

  async workbenchPickSeedAppFile(): Promise<string | null> {
    const win = this.window();
    const options: Electron.OpenDialogOptions = {
      title: '选择 .seedapp 应用包',
      properties: ['openFile'],
      filters: [{ name: 'Seed Workbench App', extensions: ['seedapp', 'zip'] }],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0]!;
  }

  async workbenchSaveSeedAppFile(defaultFileName?: string): Promise<string | null> {
    const win = this.window();
    const cleanedBase = (defaultFileName ?? '')
      .replace(/[/\\:*?"<>|]/g, '-')
      .replace(/\.seedapp$/i, '')
      .trim();
    const safeName = `${cleanedBase || 'workbench-app'}.seedapp`;
    const options: Electron.SaveDialogOptions = {
      title: '导出 .seedapp 应用包',
      defaultPath: safeName,
      filters: [{ name: 'Seed Workbench App', extensions: ['seedapp'] }],
    };
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (result.canceled || !result.filePath) return null;
    return result.filePath.toLowerCase().endsWith('.seedapp') ? result.filePath : `${result.filePath}.seedapp`;
  }

  async workbenchOpenExportedFile(input: { filePath: string; reveal?: boolean }): Promise<{ ok: true }> {
    const safePath = assertSafeExportedFilePath(input.filePath, app.getPath('downloads'));
    const info = await stat(safePath).catch(() => null);
    if (!info || !info.isFile()) {
      throw new Error('导出文件不存在或已被移动。');
    }
    if (input.reveal) {
      shell.showItemInFolder(safePath);
      return { ok: true };
    }
    const err = await shell.openPath(safePath);
    if (err) {
      throw new Error(err);
    }
    return { ok: true };
  }

  async workbenchReadSessionImage(input: {
    appId?: string;
    profile: import('../shared/agent-runtime').WorkbenchAssistantProfile;
    sessionId: string;
    uri: string;
  }): Promise<{ data: string; mime_type: string; size: number; name: string }> {
    if (!input.uri.startsWith('motusai-tool-image:')) {
      throw new Error('仅支持读取会话工具图片引用。');
    }
    const contextId = this.workbenchAssistantContextId(input.appId, input.profile);
    return (await this.agentRuntime.call({
      type: 'sessions.read_resource',
      owner_id: 'builtin.workbench',
      context_id: contextId,
      session_id: input.sessionId,
      uri: input.uri,
    })) as { data: string; mime_type: string; size: number; name: string };
  }

  private activeWorkbenchScopeId(): string | null {
    return this.activeOrganizationId ?? null;
  }

  private workbenchAssistantScopePrefix(): string {
    const scopeId = this.activeWorkbenchScopeId();
    return scopeId ? `org:${scopeId}:` : '';
  }

  private async syncWorkbenchScope(): Promise<void> {
    const nextScope = this.activeWorkbenchScopeId();
    this.workbenchDatasetCatalogCache = null;
    this.workbenchMentionSourcesCache = null;
    this.workbenchCopilotState?.clear?.();
    this.workbenchAppNames?.clear?.();
    this.workbenchSidebarBadgesByAppId?.clear?.();
    this.lastWorkbenchBadgeSyncAt = 0;
    this.enterpriseRelayStatusCache?.clear?.();
    if (Array.isArray(this.workbenchTrayApps)) {
      this.workbenchTrayApps = [];
    }
    await this.workbenchRuntime?.setScope?.(nextScope);
    this.scheduleCloudRelayPluginReadinessRefresh();
  }

  private scheduleCloudRelayPluginReadinessRefresh(): void {
    if (this.stopping) return;
    if (this.cloudRelayReadinessTimer) {
      clearTimeout(this.cloudRelayReadinessTimer);
    }
    this.cloudRelayReadinessTimer = setTimeout(() => {
      this.cloudRelayReadinessTimer = null;
      if (!this.stopping) {
        void this.refreshCloudRelayPluginReadiness();
      }
    }, 250);
    this.cloudRelayReadinessTimer.unref?.();
  }

  private pluginConnectionSignature(
    connections: ReadonlyArray<import('@motus-ai/seed-sdk').SeedConnectionSnapshot>,
  ): string {
    return connections
      .map((conn) => `${conn.plugin_id}\0${conn.id}\0${conn.state}\0${conn.error ?? ''}`)
      .sort()
      .join('\n');
  }

  private collectPluginConnections(): import('@motus-ai/seed-sdk').SeedConnectionSnapshot[] {
    if (!this.pluginRuntimeConnections) return [];
    const results: import('@motus-ai/seed-sdk').SeedConnectionSnapshot[] = [];
    for (const [packageId, list] of this.pluginRuntimeConnections.entries()) {
      if (!this.pluginIsAuthorized(packageId)) continue;
      for (const item of list) results.push(item);
    }
    return results;
  }

  private async refreshCloudRelayPluginReadiness(): Promise<void> {
    if (!this.nativeHost || !Array.isArray(this.runtimePlugins)) return;
    const targets = this.runtimePlugins.filter(
      (plugin) =>
        plugin.runtime_kind === 'native-host' &&
        plugin.has_service &&
        plugin.permissions.includes('cloud.relay') &&
        this.pluginIsAuthorized(plugin.package_id),
    );
    if (targets.length === 0) return;
    await Promise.allSettled(
      targets.map((plugin) =>
        this.nativeHost.call(
          plugin.package_id,
          { type: 'service-call', method: 'status', arguments: { refresh: true } },
          randomUUID(),
        ),
      ),
    );
  }

  private workbenchAssistantContextId(
    appId?: string,
    profile: import('../shared/agent-runtime').WorkbenchAssistantProfile = 'workbench-build',
  ): string {
    const normalizedAppId = appId?.trim();
    if (normalizedAppId) return `${profile}:${normalizedAppId}`;
    return `${this.workbenchAssistantScopePrefix()}${profile}:global`;
  }

  workbenchCopilotSync(input: {
    appId: string;
    actions: Array<{ name: string; description: string; parameters?: Record<string, unknown> }>;
    context: Record<string, unknown>;
    copilot?: WorkbenchCopilotConfig | null;
  }): { ok: true } {
    this.workbenchCopilotState.set(input.appId, {
      actions: input.actions,
      context: input.context,
      copilot: input.copilot ? normalizeWorkbenchCopilotConfig(input.copilot) : null,
      updatedAt: new Date().toISOString(),
    });
    return { ok: true };
  }

  async invokeWorkbenchCopilotAction(input: {
    appId: string;
    action: string;
    args?: Record<string, unknown>;
  }): Promise<unknown> {
    const requestId = randomUUID();
    return await new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pendingCopilotActions.delete(requestId)) {
          reject(new Error(`执行工作台动作「${input.action}」超时，请确认工作台页面已打开并已加载完成。`));
        }
      }, 25_000);
      this.pendingCopilotActions.set(requestId, { resolve, reject, timer });
      this.emit({
        type: 'workbench.copilot_action_request',
        requestId,
        appId: input.appId,
        action: input.action,
        args: input.args ?? {},
      });
    });
  }

  workbenchCopilotActionResult(input: {
    requestId: string;
    ok: boolean;
    result?: unknown;
    error?: string;
  }): { ok: true } {
    const waiter = this.pendingCopilotActions.get(input.requestId);
    if (!waiter) return { ok: true };
    this.pendingCopilotActions.delete(input.requestId);
    clearTimeout(waiter.timer);
    if (input.ok) {
      waiter.resolve(input.result ?? { ok: true });
    } else {
      waiter.reject(new Error(input.error || '工作台动作执行失败。'));
    }
    return { ok: true };
  }

  private async readWorkbenchSandboxBaseCss(): Promise<string> {
    if (this.cachedWorkbenchSandboxBaseCss !== null) return this.cachedWorkbenchSandboxBaseCss;
    const baseDir = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'dist', 'workbench-sandbox');
    try {
      const css = await readFile(join(baseDir, 'base.css'), 'utf8');
      this.cachedWorkbenchSandboxBaseCss = css;
      return css;
    } catch {
      return '';
    }
  }

  workbenchPageInspectResult(input: {
    requestId: string;
    ok: boolean;
    result?: unknown;
    error?: string;
  }): { ok: true } {
    const waiter = this.pendingPageInspections.get(input.requestId);
    if (!waiter) return { ok: true };
    this.pendingPageInspections.delete(input.requestId);
    clearTimeout(waiter.timer);
    if (input.ok) {
      waiter.resolve(input.result ?? {});
    } else {
      waiter.reject(new Error(input.error || '工作台页面检查失败。'));
    }
    return { ok: true };
  }

  private workbenchAssistantCwd(profile: import('../shared/agent-runtime').WorkbenchAssistantProfile): string {
    return profile === 'workbench-copilot' ? homedir() : this.workbenchRuntime.rootDir();
  }

  async workbenchBuildSession(input: {
    appId?: string;
    profile?: import('../shared/agent-runtime').WorkbenchAssistantProfile;
    sessionId?: string;
    reset?: boolean;
  }) {
    const profile = input.profile ?? 'workbench-build';
    const contextId = this.workbenchAssistantContextId(input.appId, profile);
    const cwd = this.workbenchAssistantCwd(profile);
    const opened = (await this.agentRuntime.call({
      type: 'sessions.open',
      owner_id: 'builtin.workbench',
      profile,
      context_id: contextId,
      cwd,
      ...(input.sessionId ? { session_id: input.sessionId } : {}),
      ...(input.reset ? { reset: true, ...(profile === 'workbench-build' ? { purge_previous: true } : {}) } : {}),
    })) as { context_id: string; session_id: string };
    return (await this.agentRuntime.call({
      type: 'sessions.get',
      owner_id: 'builtin.workbench',
      context_id: opened.context_id,
      session_id: opened.session_id,
    })) as {
      context_id: string;
      session_id: string;
      messages: import('../shared/agent-runtime').BuiltinAgentSessionMessage[];
      run?: import('../shared/agent-runtime').BuiltinAgentRunState;
      pending_question?: import('../shared/agent-runtime').BuiltinAgentPendingQuestion;
    };
  }

  async workbenchListSessions(input: {
    appId?: string;
    profile?: import('../shared/agent-runtime').WorkbenchAssistantProfile;
    limit?: number;
  }) {
    const profile = input.profile ?? 'workbench-copilot';
    const contextId = this.workbenchAssistantContextId(input.appId, profile);
    return (await this.agentRuntime.call({
      type: 'sessions.list',
      owner_id: 'builtin.workbench',
      context_id: contextId,
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    })) as {
      context_id: string;
      active_session_id: string;
      sessions: import('../shared/agent-runtime').BuiltinAgentSessionSummary[];
    };
  }

  async workbenchDeleteSession(input: {
    appId?: string;
    profile?: import('../shared/agent-runtime').WorkbenchAssistantProfile;
    sessionId: string;
  }) {
    const profile = input.profile ?? 'workbench-copilot';
    const contextId = this.workbenchAssistantContextId(input.appId, profile);
    return (await this.agentRuntime.call({
      type: 'sessions.delete',
      owner_id: 'builtin.workbench',
      context_id: contextId,
      session_id: input.sessionId,
    })) as {
      deleted: boolean;
      active_session_id: string;
    };
  }

  private async hydrateWorkbenchReferenceAttachments(
    attachments: import('../shared/agent-runtime').WorkbenchBuildAttachment[] | undefined,
    profile: import('../shared/agent-runtime').WorkbenchAssistantProfile,
    currentAppId?: string,
  ): Promise<import('../shared/agent-runtime').WorkbenchBuildAttachment[] | undefined> {
    if (!attachments?.length) return attachments;
    const includeSource = profile === 'workbench-build';
    const seenRefIds = new Set<string>();
    const seenResourceRefIds = new Set<string>();
    let workbenchRefCount = 0;
    let resourceRefCount = 0;
    let mentionSourceMetas: import('../shared/contracts').WorkbenchMentionSourceMeta[] | null = null;
    const getMentionSourceMetas = () => {
      if (!mentionSourceMetas) {
        mentionSourceMetas = this.listWorkbenchMentionSourcesMeta();
      }
      return mentionSourceMetas;
    };

    type InspectedWorkbenchResult = {
      source: 'local' | 'cloud';
      appId?: string;
      cloudWorkbenchId?: string;
      providerPluginId?: string;
      name: string;
      description?: string;
      icon?: string;
      permission: 'owner' | 'allow_fork' | 'view_only';
      access: 'full_source' | 'data_and_api_only';
      datasets?: string[];
      fileList?: string[];
      fileStats?: Record<string, { lines: number; chars: number }>;
      agentsMd?: string;
      managedCollections?: Array<{
        key: string;
        displayName?: string;
        readOnly?: boolean;
        fields?: Array<{ name: string; type: string }>;
      }>;
      cloudFunctions?: Array<{
        key: string;
        name?: string;
        description?: string;
        endpoints?: string[];
      }>;
    };

    const tasks = attachments.map(
      async (item): Promise<import('../shared/agent-runtime').WorkbenchBuildAttachment | null> => {
        if (item.kind === 'resource') {
          if (seenResourceRefIds.has(item.refId) || resourceRefCount >= 8) {
            return null;
          }
          seenResourceRefIds.add(item.refId);
          resourceRefCount += 1;
          if (typeof item.content === 'string' && item.content.length > 0) {
            return {
              ...item,
              content: item.content.slice(0, 24_000),
            };
          }
          if (
            item.sourceKey === 'builtin.browser/browser/playbooks' ||
            item.providerPluginId === 'builtin.browser'
          ) {
            this.syncBrowserWorkScope();
            const loaded = this.browserWorkspace.getPlaybook(item.itemId);
            if (!loaded) {
              return item;
            }
            const { playbook, yaml } = loaded;
            const inputsText =
              playbook.inputs.length > 0
                ? playbook.inputs
                    .map(
                      (p) =>
                        `  - ${p.key} (${p.label}, type=${p.type}${p.default ? `, default="${p.default}"` : ''})`,
                    )
                    .join('\n')
                : '  (none)';
            const outputsText =
              playbook.outputs.length > 0
                ? playbook.outputs
                    .map((o) => `  - ${o.key} (${o.kind}${o.label ? `: ${o.label}` : ''})`)
                    .join('\n')
                : '  (page state / downloads if triggered)';
            const content = [
              `[Delegate Browser Automation Playbook]`,
              `playbook_id: ${playbook.id}`,
              `name: ${playbook.name}`,
              `site_origin: ${playbook.site_origin}`,
              `start_url: ${playbook.start_url}`,
              `risk_level: ${playbook.risk_level}`,
              `description: ${playbook.description || playbook.name}`,
              `inputs:\n${inputsText}`,
              `outputs:\n${outputsText}`,
              `execution_hint: Call browser_run_playbook({ playbook_id: "${playbook.id}", params: { ... } }) directly to execute this automation in the background built-in browser and collect its structured outputs / downloaded files.`,
              `yaml:\n\`\`\`yaml\n${yaml.slice(0, 12_000)}\n\`\`\``,
            ].join('\n');
            return {
              ...item,
              providerName: item.providerName || '代劳浏览器',
              tabLabel: item.tabLabel || '代劳剧本',
              label: playbook.name,
              subtitle: playbook.site_origin,
              uri: playbook.start_url,
              mimeType: 'application/yaml',
              content,
            };
          }
          const meta =
            getMentionSourceMetas().find((candidate) => candidate.sourceKey === item.sourceKey) ??
            getMentionSourceMetas().find(
              (candidate) => candidate.providerPluginId === item.providerPluginId && Boolean(candidate.resolveMethod),
            );
          if (!meta?.resolveMethod) {
            return item;
          }
          try {
            const resolved = (await this.connector.invokePluginCapability(
              'builtin.workbench',
              {
                provider_plugin_id: meta.providerPluginId,
                capability: meta.capability,
                method: meta.resolveMethod,
                arguments: {
                  id: item.itemId,
                  max_chars: 20_000,
                },
                request_id: randomUUID(),
              },
              ['builtin.workbench'],
            )) as Record<string, unknown> | null;
            const rawContent = typeof resolved?.content === 'string' ? resolved.content : '';
            const content = rawContent.length > 24_000 ? rawContent.slice(0, 24_000) : rawContent;
            const mimeType =
              typeof resolved?.mime_type === 'string' && resolved.mime_type.trim()
                ? resolved.mime_type.trim()
                : item.mimeType;
            const uri =
              typeof resolved?.uri === 'string' && resolved.uri.trim() ? resolved.uri.trim() : item.uri;
            const subtitle =
              typeof resolved?.subtitle === 'string' && resolved.subtitle.trim()
                ? resolved.subtitle.trim()
                : item.subtitle;
            const label =
              typeof resolved?.label === 'string' && resolved.label.trim() ? resolved.label.trim() : item.label;
            const truncated = resolved?.truncated === true || rawContent.length > 24_000;
            return {
              ...item,
              providerName: item.providerName || meta.providerName,
              tabLabel: item.tabLabel || meta.tabLabel,
              label,
              ...(subtitle ? { subtitle } : {}),
              ...(uri ? { uri } : {}),
              ...(mimeType ? { mimeType } : {}),
              ...(content ? { content } : {}),
              ...(truncated ? { truncated: true } : {}),
            };
          } catch (err) {
            this.diagnostics.record({
              level: 'warn',
              source: 'main',
              event: 'workbench.mention_resource_resolve_failed',
              message: err instanceof Error ? err.message : String(err),
              details: {
                refId: item.refId,
                sourceKey: item.sourceKey,
                providerPluginId: item.providerPluginId,
              },
            });
            return item;
          }
        }
        if (item.kind !== 'workbench') {
          return item;
        }
        if (seenRefIds.has(item.refId) || workbenchRefCount >= 8) {
          return null;
        }
        if (currentAppId && item.source === 'local' && item.appId === currentAppId) {
          return null;
        }
        seenRefIds.add(item.refId);
        workbenchRefCount += 1;

        try {
          const inspected = (await this.workbenchRuntime.call({
            type: 'reference.inspect',
            source: item.source,
            ...(item.appId ? { appId: item.appId } : {}),
            ...(item.cloudWorkbenchId ? { cloudWorkbenchId: item.cloudWorkbenchId } : {}),
            ...(item.providerPluginId ? { providerPluginId: item.providerPluginId } : {}),
            includeSource,
          })) as InspectedWorkbenchResult;

          const canExposeSource = includeSource && inspected.access === 'full_source';
          return {
            kind: 'workbench',
            source: inspected.source,
            refId: item.refId,
            ...(inspected.appId ? { appId: inspected.appId } : {}),
            ...(inspected.cloudWorkbenchId ? { cloudWorkbenchId: inspected.cloudWorkbenchId } : {}),
            ...(inspected.providerPluginId ? { providerPluginId: inspected.providerPluginId } : {}),
            name: inspected.name || item.name,
            ...(inspected.description ? { description: inspected.description } : {}),
            ...(inspected.icon ? { icon: inspected.icon } : {}),
            permission: inspected.permission,
            access: canExposeSource ? 'full_source' : 'data_and_api_only',
            ...(inspected.datasets?.length ? { datasets: inspected.datasets } : {}),
            ...(canExposeSource && inspected.fileList?.length ? { fileList: inspected.fileList } : {}),
            ...(canExposeSource && inspected.fileStats ? { fileStats: inspected.fileStats } : {}),
            ...(inspected.agentsMd ? { agentsMd: inspected.agentsMd } : {}),
            ...(inspected.managedCollections?.length ? { managedCollections: inspected.managedCollections } : {}),
            ...(inspected.cloudFunctions?.length ? { cloudFunctions: inspected.cloudFunctions } : {}),
          };
        } catch (err) {
          this.diagnostics.record({
            level: 'warn',
            source: 'main',
            event: 'workbench.reference_inspect_failed',
            message: err instanceof Error ? err.message : String(err),
            details: { refId: item.refId, source: item.source },
          });
          return null;
        }
      },
    );

    const resolved = (await Promise.all(tasks)).filter(
      (item): item is import('../shared/agent-runtime').WorkbenchBuildAttachment => item !== null,
    );
    return resolved.length > 0 ? resolved : undefined;
  }

  async workbenchBuildSubmit(input: {
    appId?: string;
    profile?: import('../shared/agent-runtime').WorkbenchAssistantProfile;
    sessionId?: string;
    text: string;
    model?: string;
    thinking?: string;
    buildMode?: import('../shared/agent-runtime').WorkbenchBuildMode;
    approvalMode?: import('../shared/agent-runtime').BuiltinAgentApprovalMode;
    attachments?: import('../shared/contracts').WorkbenchBuildAttachment[];
    stylePrompt?: string;
  }) {
    const profile = input.profile ?? 'workbench-build';
    const contextId = this.workbenchAssistantContextId(input.appId, profile);
    const cwd = this.workbenchAssistantCwd(profile);
    const [opened, hydratedAttachments] = await Promise.all([
      this.agentRuntime.call({
        type: 'sessions.open',
        owner_id: 'builtin.workbench',
        profile,
        context_id: contextId,
        cwd,
        ...(input.sessionId ? { session_id: input.sessionId } : {}),
      }) as Promise<{ context_id: string; session_id: string }>,
      this.hydrateWorkbenchReferenceAttachments(input.attachments, profile, input.appId),
      this.syncWorkbenchDataCatalogBestEffort(),
    ]);
    const extraSystemPrompt = input.stylePrompt?.trim() || '';
    const result = (await this.agentRuntime.call({
      type: 'messages.submit',
      owner_id: 'builtin.workbench',
      profile,
      context_id: opened.context_id,
      session_id: opened.session_id,
      text: input.text,
      ...(input.model ? { model: input.model } : {}),
      ...(input.thinking ? { thinking: input.thinking } : {}),
      ...(input.buildMode ? { build_mode: input.buildMode } : {}),
      ...(hydratedAttachments?.length ? { attachments: hydratedAttachments } : {}),
      ...(extraSystemPrompt ? { append_system_prompt: extraSystemPrompt } : {}),
      ...(profile === 'workbench-copilot'
        ? {
            auth_id: this.workbenchApprovalAuthId,
            approval_mode:
              input.approvalMode ??
              (typeof this.store.agentApprovalMode === 'function'
                ? this.store.agentApprovalMode()
                : ('request_approval' as const)),
          }
        : {}),
      organization_id: this.activeOrganizationId ?? null,
      cwd,
    })) as {
      run_id: string;
      session_id: string;
      status: import('../shared/agent-runtime').BuiltinAgentRunState['status'];
    };
    if (result.status === 'running') {
      this.activeAgentRuns.add(result.run_id);
      this.syncPreventSystemSleep();
    }
    return result;
  }

  async workbenchBuildPoll(input: { runId: string; after?: number; waitMs?: number }) {
    const polled = (await this.agentRuntime.call({
      type: 'runs.events',
      owner_id: 'builtin.workbench',
      run_id: input.runId,
      ...(input.after !== undefined ? { after: input.after } : {}),
      ...(input.waitMs !== undefined ? { wait_ms: input.waitMs } : {}),
    })) as {
      run: import('../shared/agent-runtime').BuiltinAgentRunState;
      events: import('../shared/agent-runtime').BuiltinAgentRunEvent[];
      next_cursor: number;
    };
    if (polled.run.status === 'running') this.activeAgentRuns.add(polled.run.run_id);
    else this.activeAgentRuns.delete(polled.run.run_id);
    this.syncPreventSystemSleep();
    return polled;
  }

  async workbenchBuildCancel(runId: string) {
    const cancelled = (await this.agentRuntime.call({
      type: 'runs.cancel',
      owner_id: 'builtin.workbench',
      run_id: runId,
    })) as import('../shared/agent-runtime').BuiltinAgentRunState;
    if (cancelled.status !== 'running') this.activeAgentRuns.delete(runId);
    this.syncPreventSystemSleep();
    return cancelled;
  }

  async workbenchBuildSteer(input: {
    runId: string;
    text: string;
    attachments?: import('../shared/agent-runtime').WorkbenchBuildAttachment[];
  }) {
    const hydratedAttachments = await this.hydrateWorkbenchReferenceAttachments(
      input.attachments,
      'workbench-build',
    );
    return (await this.agentRuntime.call({
      type: 'runs.steer',
      owner_id: 'builtin.workbench',
      run_id: input.runId,
      text: input.text,
      ...(hydratedAttachments?.length ? { attachments: hydratedAttachments } : {}),
    })) as { ok: true; queued: boolean };
  }

  async workbenchBuildAnswerQuestion(input: {
    runId: string;
    questionId: string;
    answers: import('../shared/agent-runtime').BuiltinAgentQuestionResponseItem[];
    skipped?: boolean;
    model?: string;
    thinking?: string;
    approvalMode?: import('../shared/agent-runtime').BuiltinAgentApprovalMode;
  }) {
    return (await this.agentRuntime.call({
      type: 'runs.answer_question',
      owner_id: 'builtin.workbench',
      run_id: input.runId,
      question_id: input.questionId,
      answers: input.answers,
      auth_id: this.workbenchApprovalAuthId,
      ...(input.approvalMode
        ? { approval_mode: input.approvalMode }
        : typeof this.store.agentApprovalMode === 'function'
          ? { approval_mode: this.store.agentApprovalMode() }
          : {}),
      ...(input.skipped ? { skipped: true } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.thinking ? { thinking: input.thinking } : {}),
      organization_id: this.activeOrganizationId ?? null,
    })) as { ok: true; resumed_run_id?: string };
  }

  async workbenchBuildRespondCapabilityApproval(input: {
    runId: string;
    approvalId: string;
    allowed: boolean;
    allowForRun?: boolean;
    feedback?: string;
  }): Promise<{ ok: true }> {
    return (await this.agentRuntime.call({
      type: 'runs.respond_approval',
      owner_id: 'builtin.workbench',
      run_id: input.runId,
      approval_id: input.approvalId,
      auth_id: this.workbenchApprovalAuthId,
      allowed: input.allowed,
      ...(input.allowForRun !== undefined ? { allow_for_run: input.allowForRun } : {}),
      ...(input.feedback !== undefined ? { feedback: input.feedback } : {}),
    })) as { ok: true };
  }

  async workbenchListModels(input?: { force?: boolean }): Promise<{ models: BuiltinAgentModelSummary[] }> {
    const res = (await this.agentRuntime.call({
      type: 'models.list',
      force: input?.force === true,
    })) as { models?: BuiltinAgentModelSummary[] };
    const models = Array.isArray(res?.models)
      ? res.models.filter((item) => item && item.provider !== 'seed-router')
      : [];
    return { models };
  }

  private async resolveCloudWorkbenchIdForApp(appId?: string): Promise<string | undefined> {
    const clean = appId?.trim();
    if (!clean) return undefined;
    try {
      const snap = (await this.workbenchRuntime.call({ type: 'snapshot' })) as {
        manifest?: { apps?: Array<{ id?: string; cloud?: { workbenchId?: string | null } | null }> };
        apps?: Array<{ id?: string; cloud?: { workbenchId?: string | null } | null }>;
      } | null;
      const list = Array.isArray(snap?.manifest?.apps)
        ? snap.manifest.apps
        : Array.isArray(snap?.apps)
          ? snap.apps
          : [];
      const found = list.find((item) => item?.id === clean);
      const wbId = found?.cloud?.workbenchId;
      return typeof wbId === 'string' && wbId.trim() ? wbId.trim() : undefined;
    } catch {
      return undefined;
    }
  }

  async workbenchListRetrievalModels(): Promise<{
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
  }> {
    const empty = {
      embedding: { enabled: false, configured: false, default_model_id: '', supports_multimodal: false, models: [] },
      rerank: { enabled: false, configured: false, default_model_id: '', supports_multimodal: false, models: [] },
    };

    if (this.isEnterpriseCloudMode()) {
      const [embRes, rerankRes, statusRes] = await Promise.all([
        this.invokeEnterpriseCloudMethod('list_org_models', { type: 'embedding' }, '').catch(() => null),
        this.invokeEnterpriseCloudMethod('list_org_models', { type: 'rerank' }, '').catch(() => null),
        this.invokeEnterpriseCloudMethod('get_ai_capabilities_status', {}, '').catch(() => null),
      ]);
      const status = (statusRes && typeof statusRes === 'object' ? statusRes : {}) as {
        embedding?: {
          enabled?: boolean;
          default_model_id?: string;
          model_id?: string;
          supports_multimodal?: boolean;
          multimodal?: { enabled?: boolean; model_id?: string };
          text?: { enabled?: boolean; model_id?: string };
        };
        rerank?: { enabled?: boolean; default_model_id?: string; model_id?: string; supports_multimodal?: boolean };
      };
      const normalizeEdgeList = (
        raw: unknown,
        modelType: 'embedding' | 'rerank',
        preferredDefaultId: string,
        fallbackUpstreamId: string,
        statusEnabled: boolean,
        statusMultimodal: boolean,
      ) => {
        const rows =
          raw && typeof raw === 'object' && Array.isArray((raw as { models?: unknown }).models)
            ? ((raw as { models: Array<Record<string, unknown>> }).models ?? [])
            : [];
        const normalized = rows
          .filter((row) => row && typeof row.model_id === 'string' && row.model_id.trim())
          .map((row) => {
            const id = String(row.model_id).trim();
            const modelKey = typeof row.model_key === 'string' ? row.model_key.trim() : '';
            const upstreamId = typeof row.upstream_model_id === 'string' ? row.upstream_model_id.trim() : '';
            const arch =
              row.architecture && typeof row.architecture === 'object'
                ? (row.architecture as { input_modalities?: unknown })
                : null;
            const supportsMultimodal =
              Boolean(row.supports_vision) ||
              (Array.isArray(arch?.input_modalities) && arch.input_modalities.includes('image'));
            return {
              model_id: id,
              _matchKeys: [id, modelKey, upstreamId].filter(Boolean),
              display_name: typeof row.display_name === 'string' && row.display_name.trim() ? row.display_name.trim() : id,
              model_type: modelType,
              ...(typeof row.provider_name === 'string' && row.provider_name.trim()
                ? { provider: row.provider_name.trim() }
                : {}),
              supports_multimodal: supportsMultimodal,
            };
          });
        const matchedDefault =
          (preferredDefaultId
            ? normalized.find((item) => item._matchKeys.includes(preferredDefaultId))
            : undefined) ??
          (fallbackUpstreamId
            ? normalized.find((item) => item._matchKeys.includes(fallbackUpstreamId))
            : undefined);
        const effectiveDefault = matchedDefault?.model_id || normalized[0]?.model_id || preferredDefaultId || fallbackUpstreamId || '';
        return {
          enabled: normalized.length > 0 || statusEnabled,
          configured: normalized.length > 0 || statusEnabled,
          default_model_id: effectiveDefault,
          supports_multimodal: normalized.some((item) => item.supports_multimodal) || statusMultimodal,
          models: normalized.map(({ _matchKeys: _mk, ...item }) => ({
            ...item,
            is_default: Boolean(effectiveDefault) && item.model_id === effectiveDefault,
          })),
        };
      };
      return {
        embedding: normalizeEdgeList(
          embRes,
          'embedding',
          status.embedding?.default_model_id ?? '',
          status.embedding?.multimodal?.model_id ?? status.embedding?.text?.model_id ?? status.embedding?.model_id ?? '',
          Boolean(
            status.embedding?.enabled ||
              status.embedding?.multimodal?.enabled ||
              status.embedding?.text?.enabled,
          ),
          Boolean(status.embedding?.supports_multimodal || status.embedding?.multimodal?.enabled),
        ),
        rerank: normalizeEdgeList(
          rerankRes,
          'rerank',
          status.rerank?.default_model_id ?? '',
          status.rerank?.model_id ?? '',
          Boolean(status.rerank?.enabled),
          Boolean(status.rerank?.supports_multimodal),
        ),
      };
    }

    if (!this.user) return empty;
    try {
      return await this.creditBilling.retrievalModels();
    } catch {
      return empty;
    }
  }

  async workbenchEmbedAI(input: {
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
  }> {
    if (this.isEnterpriseCloudMode()) {
      const hasFileId = input.inputs.some((item) => Boolean(item.fileId));
      const workbenchId = hasFileId ? await this.resolveCloudWorkbenchIdForApp(input.appId) : undefined;
      return (await this.invokeEnterpriseCloudMethod(
        'ai_embed',
        {
          inputs: input.inputs,
          ...(input.model ? { model: input.model } : {}),
          ...(input.route ? { route: input.route } : {}),
          ...(input.dimensions !== undefined ? { dimensions: input.dimensions } : {}),
          ...(input.instruct ? { instruct: input.instruct } : {}),
          ...(workbenchId ? { workbench_id: workbenchId } : {}),
        },
        '组织 Edge 尚未启用向量化模型或 Edge 插件版本过旧，请联系组织管理员配置或更新插件。',
      )) as {
        model_id: string;
        upstream_model_id?: string;
        provider?: string;
        route?: 'text' | 'multimodal';
        dimensions: number;
        embeddings: Array<{ index: number; values: number[] }>;
        usage?: { input_tokens: number; image_tokens: number; total_tokens: number };
      };
    }

    if (!this.user) {
      throw Object.assign(new Error('请先登录 MotusAI 账号后再使用云端向量化能力。'), { code: 'unauthorized' });
    }
    if (input.inputs.some((item) => Boolean(item.fileId) && !item.image && !item.text)) {
      throw Object.assign(
        new Error('个人云端模式不支持通过 Edge fileId 读取文件，请改传图片 File/Blob、Data URL 或 https:// 链接。'),
        { code: 'invalid_request' },
      );
    }

    const relayPayload: Record<string, unknown> = {
      inputs: input.inputs.map((item) => ({
        ...(item.text ? { text: item.text } : {}),
        ...(item.image ? { image: item.image } : {}),
      })),
      ...(input.dimensions !== undefined ? { dimensions: input.dimensions } : {}),
      ...(input.instruct ? { instruct: input.instruct } : {}),
    };
    const appVersion = (typeof app?.getVersion === 'function' ? app.getVersion() : '') || '0.0.0';
    const prep = await this.creditBilling.prepare({
      invocation_id: randomUUID(),
      plugin_id: 'builtin.retrieval',
      plugin_version: appVersion,
      capability_id: 'retrieval',
      method: 'embed',
      ...(input.model ? { model_id: input.model } : {}),
      arguments_sha256: createHash('sha256').update(JSON.stringify(relayPayload)).digest('hex'),
    });
    if (!prep.billable) {
      throw Object.assign(new Error('云端向量化计费准备失败，请稍后重试。'), { code: 'credit_service_error' });
    }
    try {
      const relayed = await this.creditBilling.relay({
        call_id: prep.call_id,
        plugin_id: 'builtin.retrieval',
        capability_id: 'retrieval',
        method: 'embed',
        payload: relayPayload,
      });
      if (relayed.billing) {
        this.recordRelayCharge('builtin.retrieval', relayed.billing.charged_amount);
      }
      return relayed.payload as {
        model_id: string;
        upstream_model_id?: string;
        provider?: string;
        route?: 'text' | 'multimodal';
        dimensions: number;
        embeddings: Array<{ index: number; values: number[] }>;
        usage?: { input_tokens: number; image_tokens: number; total_tokens: number };
      };
    } catch (error) {
      const status = (error as { status?: number })?.status;
      if (status === undefined) {
        await this.creditBilling.cancel(prep.call_id).catch(() => undefined);
      }
      throw error;
    }
  }

  async workbenchRerankAI(input: {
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
  }> {
    if (this.isEnterpriseCloudMode()) {
      const hasFileId = Boolean(input.query.fileId) || input.documents.some((doc) => Boolean(doc.fileId));
      const workbenchId = hasFileId ? await this.resolveCloudWorkbenchIdForApp(input.appId) : undefined;
      return (await this.invokeEnterpriseCloudMethod(
        'ai_rerank',
        {
          query: input.query,
          documents: input.documents,
          ...(input.model ? { model: input.model } : {}),
          ...(input.topN !== undefined ? { top_n: input.topN } : {}),
          ...(input.instruct ? { instruct: input.instruct } : {}),
          ...(workbenchId ? { workbench_id: workbenchId } : {}),
        },
        '组织 Edge 尚未启用重排模型或 Edge 插件版本过旧，请联系组织管理员配置或更新插件。',
      )) as {
        model_id: string;
        upstream_model_id?: string;
        provider?: string;
        results: Array<{ index: number; relevance_score: number }>;
        usage?: { input_tokens: number; image_tokens: number; total_tokens: number };
      };
    }

    if (!this.user) {
      throw Object.assign(new Error('请先登录 MotusAI 账号后再使用云端重排能力。'), { code: 'unauthorized' });
    }
    const items = [input.query, ...input.documents];
    if (items.some((item) => Boolean(item.fileId) && !item.image && !item.text)) {
      throw Object.assign(
        new Error('个人云端模式不支持通过 Edge fileId 读取文件，请改传图片 File/Blob、Data URL 或 https:// 链接。'),
        { code: 'invalid_request' },
      );
    }

    const stripFileId = (item: { text?: string; image?: string }) => ({
      ...(item.text ? { text: item.text } : {}),
      ...(item.image ? { image: item.image } : {}),
    });
    const relayPayload: Record<string, unknown> = {
      query: stripFileId(input.query),
      documents: input.documents.map(stripFileId),
      ...(input.topN !== undefined ? { top_n: input.topN } : {}),
      ...(input.instruct ? { instruct: input.instruct } : {}),
    };
    const appVersion = (typeof app?.getVersion === 'function' ? app.getVersion() : '') || '0.0.0';
    const prep = await this.creditBilling.prepare({
      invocation_id: randomUUID(),
      plugin_id: 'builtin.retrieval',
      plugin_version: appVersion,
      capability_id: 'retrieval',
      method: 'rerank',
      ...(input.model ? { model_id: input.model } : {}),
      arguments_sha256: createHash('sha256').update(JSON.stringify(relayPayload)).digest('hex'),
    });
    if (!prep.billable) {
      throw Object.assign(new Error('云端重排计费准备失败，请稍后重试。'), { code: 'credit_service_error' });
    }
    try {
      const relayed = await this.creditBilling.relay({
        call_id: prep.call_id,
        plugin_id: 'builtin.retrieval',
        capability_id: 'retrieval',
        method: 'rerank',
        payload: relayPayload,
      });
      if (relayed.billing) {
        this.recordRelayCharge('builtin.retrieval', relayed.billing.charged_amount);
      }
      return relayed.payload as {
        model_id: string;
        upstream_model_id?: string;
        provider?: string;
        results: Array<{ index: number; relevance_score: number }>;
        usage?: { input_tokens: number; image_tokens: number; total_tokens: number };
      };
    } catch (error) {
      const status = (error as { status?: number })?.status;
      if (status === undefined) {
        await this.creditBilling.cancel(prep.call_id).catch(() => undefined);
      }
      throw error;
    }
  }

  async workbenchRunAI(input: {
    prompt: string;
    systemPrompt?: string;
    jsonSchema: Record<string, unknown>;
    model?: string;
    thinking?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    maxTokens?: number;
    images?: Array<{
      mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
      data: string;
    }>;
  }): Promise<{
    object: unknown;
    raw_text: string;
    reasoning?: string;
    usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
    model_id?: string;
  }>;
  async workbenchRunAI(input: {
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
  async workbenchRunAI(input: {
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
  }) {
    return (await this.agentRuntime.call({
      type: 'workbench.generate_object',
      owner_id: 'builtin.workbench',
      prompt: input.prompt,
      ...(input.systemPrompt ? { system_prompt: input.systemPrompt } : {}),
      ...(input.jsonSchema ? { json_schema: input.jsonSchema } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.thinking ? { thinking: input.thinking } : {}),
      ...(typeof input.maxTokens === 'number' ? { max_tokens: input.maxTokens } : {}),
      ...(input.images?.length ? { images: input.images } : {}),
    })) as {
      object?: unknown;
      text?: string;
      raw_text: string;
      reasoning?: string;
      usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
      model_id?: string;
      finish_reason?: string;
    };
  }

  async workbenchInvokeCapability(input: {
    appId: string;
    capability: string;
    method: string;
    args?: Record<string, unknown>;
  }) {
    await this.waitForWorkbenchPluginsReady();
    const plugin = this.runtimePlugins.find(
      (candidate) =>
        this.pluginIsAuthorized(candidate.package_id) &&
        this.pluginCapabilityCatalog
          .capabilities(candidate)
          .some((cap) => cap.id === input.capability && cap.exposure !== 'local'),
    );
    if (!plugin) {
      throw Object.assign(new Error(`未找到已授权且提供能力 ${input.capability} 的插件。`), {
        code: 'workbench_capability_unavailable',
      });
    }
    let effectiveArgs: Record<string, unknown> = input.args ? { ...input.args } : {};
    if (
      input.capability === 'browser' &&
      input.method === 'run_playbook' &&
      !(typeof effectiveArgs.yaml === 'string' && effectiveArgs.yaml.trim())
    ) {
      const requestedId = typeof effectiveArgs.playbook_id === 'string' ? effectiveArgs.playbook_id.trim() : '';
      if (requestedId.startsWith('workbench:')) {
        const resolvedYaml = await this.resolveWorkbenchBundledPlaybookYaml(requestedId, input.appId);
        effectiveArgs = {
          ...effectiveArgs,
          yaml: resolvedYaml,
        };
      }
    }
    return await this.connector.invokePluginCapability(
      `workbench:${input.appId}`,
      {
        provider_plugin_id: plugin.package_id,
        capability: input.capability,
        method: input.method,
        arguments: effectiveArgs,
        request_id: randomUUID(),
      },
      [`workbench:${input.appId}`],
    );
  }

  private workbenchVoiceStrings() {
    const locale = resolveSeedLocale(this.store.languagePreference());
    return { locale, msg: workbenchVoiceMessages(locale) };
  }

  private async resolveWorkbenchVoicePluginVersion(serviceUnavailableMessage: string): Promise<string> {
    if (this.isEnterpriseCloudMode()) {
      return (typeof app.getVersion === 'function' ? app.getVersion() : '') || 'edge';
    }
    const lookupVersion = () =>
      this.retiredPluginPublishedVersions?.get(HOSTED_TRANSCRIPTION_PLUGIN_ID) ||
      this.remotePluginCatalog.find((plugin) => plugin.id === HOSTED_TRANSCRIPTION_PLUGIN_ID)?.latestVersion ||
      this.installedPlugins.find(
        (plugin) => plugin.id === HOSTED_TRANSCRIPTION_PLUGIN_ID && plugin.source !== 'development',
      )?.version ||
      '';
    let pluginVersion = lookupVersion();
    if (!pluginVersion) {
      await this.refreshPluginCatalog({ refreshEntitlements: false }).catch(() => undefined);
      pluginVersion = lookupVersion();
    }
    if (!pluginVersion) {
      const appVersion = typeof app.getVersion === 'function' ? app.getVersion() : '';
      if (appVersion) return appVersion;
      throw new Error(serviceUnavailableMessage);
    }
    return pluginVersion;
  }

  async workbenchVoiceStart(): Promise<{ sessionId: string }> {
    const { locale, msg } = this.workbenchVoiceStrings();
    if (!this.user) {
      throw new Error(msg.loginRequired);
    }
    if (this.activeWorkbenchVoice) {
      await this.workbenchVoiceCancel().catch(() => undefined);
    }

    const pluginVersion = await this.resolveWorkbenchVoicePluginVersion(msg.serviceUnavailable);
    const sessionId = randomUUID();
    await this.audioService.startLiveStream(sessionId, 'microphone', WORKBENCH_VOICE_OWNER_ID);

    const controller = new AbortController();
    const transcription = transcribeWorkbenchVoiceStream({
      reader: {
        next: () =>
          this.audioService.invoke(
            { operation: 'stream.next', session_id: sessionId },
            WORKBENCH_VOICE_OWNER_ID,
          ) as Promise<AudioStreamDelivery>,
      },
      locale,
      pluginVersion,
      creditBilling: this.createTranscriptionBillingAdapter(),
      signal: controller.signal,
      onCharge: (pluginId, amount) => this.recordRelayCharge(pluginId, amount),
      onTranscript: (update) => {
        if (controller.signal.aborted) return;
        this.emit({
          type: 'workbench.voice_transcript',
          sessionId,
          ...update,
        });
      },
    });
    // Prevent UnhandledPromiseRejection if the remote stream fails while the user is still speaking;
    // workbenchVoiceStop() awaits `transcription` directly to surface the failure to the UI.
    void transcription.catch(() => undefined);

    this.activeWorkbenchVoice = { sessionId, controller, transcription };
    return { sessionId };
  }

  async workbenchVoiceStop(sessionId: string): Promise<{ text: string; durationMs: number }> {
    const { msg } = this.workbenchVoiceStrings();
    const active = this.activeWorkbenchVoice;
    if (!active || active.sessionId !== sessionId) {
      await this.workbenchVoiceCancel(sessionId).catch(() => undefined);
      throw new Error(msg.noActiveSession);
    }
    this.activeWorkbenchVoice = null;

    if (!this.user) {
      active.controller.abort(new Error(msg.loginRequired));
      await this.audioService
        .invoke({ operation: 'stream.cancel', session_id: sessionId }, WORKBENCH_VOICE_OWNER_ID)
        .catch(() => undefined);
      await active.transcription.catch(() => undefined);
      throw new Error(msg.loginRequired);
    }

    let stopped: { duration_ms?: number };
    try {
      stopped = (await this.audioService.invoke(
        { operation: 'stream.stop', session_id: sessionId },
        WORKBENCH_VOICE_OWNER_ID,
      )) as { duration_ms?: number };
    } catch (error) {
      active.controller.abort(error instanceof Error ? error : new Error(String(error)));
      await this.audioService
        .invoke({ operation: 'stream.cancel', session_id: sessionId }, WORKBENCH_VOICE_OWNER_ID)
        .catch(() => undefined);
      await active.transcription.catch(() => undefined);
      throw error;
    }

    const durationMs = Number(stopped.duration_ms || 0);
    const text = await active.transcription;
    return { text, durationMs };
  }

  async workbenchVoiceCancel(sessionId?: string): Promise<{ ok: true }> {
    const { msg } = this.workbenchVoiceStrings();
    const active = this.activeWorkbenchVoice;
    if (active && (!sessionId || active.sessionId === sessionId)) {
      this.activeWorkbenchVoice = null;
      active.controller.abort(new Error(msg.cancelled));
      await this.audioService
        .invoke({ operation: 'stream.cancel', session_id: active.sessionId }, WORKBENCH_VOICE_OWNER_ID)
        .catch(() => undefined);
      await active.transcription.catch(() => undefined);
    }
    return { ok: true };
  }

  attachMeetingMainWindow(win: BrowserWindow): void {
    this.meetingManager.attachMainWindow(win);
  }

  meetingSnapshot(): MeetingLiveSnapshot {
    return this.meetingManager.snapshot();
  }

  meetingList(query?: string): MeetingRecord[] {
    return this.meetingManager.list(query);
  }

  meetingGet(id: string): MeetingDetail | null {
    return this.meetingManager.get(id);
  }

  meetingStart(input: {
    source?: MeetingSource;
    title?: string;
    language?: MeetingLanguage;
    translation_language?: MeetingTranslationLanguage;
    keep_audio?: boolean;
    origin?: MeetingOrigin;
  }): Promise<MeetingDetail> {
    return this.meetingManager.start(input);
  }

  meetingImportAudio(input: { filePath?: string; language?: MeetingLanguage }): Promise<MeetingDetail | null> {
    return this.meetingManager.importAudio(input);
  }

  meetingPause(): Promise<MeetingLiveSnapshot> {
    return this.meetingManager.pause();
  }

  meetingResume(): Promise<MeetingLiveSnapshot> {
    return this.meetingManager.resume();
  }

  meetingStop(): Promise<MeetingDetail | null> {
    return this.meetingManager.stop();
  }

  meetingCancel(): Promise<{ ok: true }> {
    return this.meetingManager.cancel();
  }

  meetingSwitchSource(source: MeetingSource): Promise<MeetingLiveSnapshot> {
    return this.meetingManager.switchSource(source);
  }

  meetingUpdate(input: {
    id: string;
    title?: string;
    language?: MeetingLanguage;
    translation_language?: MeetingTranslationLanguage;
    keep_audio?: boolean;
    summary?: MeetingSummary | null;
  }): Promise<MeetingDetail | null> {
    return this.meetingManager.update(input);
  }

  meetingDelete(id: string): Promise<{ ok: true }> {
    return this.meetingManager.delete(id);
  }

  meetingRenameSpeaker(input: {
    meetingId: string;
    speakerIndex: number;
    displayName: string;
    userId?: string | null;
  }): Promise<MeetingDetail | null> {
    return this.meetingManager.renameSpeaker(input);
  }

  meetingRespondSuggestion(input: {
    meetingId: string;
    speakerIndex: number;
    candidateUserId: string;
    action: 'accept' | 'dismiss';
  }): Promise<MeetingDetail | null> {
    return this.meetingManager.respondSuggestion(input);
  }

  meetingSummarize(id: string): Promise<MeetingDetail | null> {
    return this.meetingManager.summarize(id);
  }

  meetingCloud(operation: MeetingCloudOperation): Promise<unknown> {
    return this.meetingCloudService.execute(operation);
  }

  private findMeetingEdgeProvider(preferredPluginId?: string | null): MeetingEdgeProviderRef | null {
    const scopeOrgId = typeof this.activeWorkbenchScopeId === 'function' ? this.activeWorkbenchScopeId() : null;
    const locale = resolveSeedLocale(this.store.languagePreference());
    const candidates: MeetingEdgeProviderRef[] = [];
    for (const plugin of this.runtimePlugins ?? []) {
      if (!this.pluginIsAuthorized(plugin.package_id)) continue;
      if (isBuiltinCapabilityPlugin(plugin.package_id)) continue;
      const managed = this.pluginManagedEntitlements?.get(plugin.package_id);
      const installed = this.installedPlugins?.find((item) => item.id === plugin.package_id);
      const pluginOrgId =
        managed?.organizationId ??
        installed?.organization?.id ??
        parseOrgPluginInstanceId(plugin.package_id)?.organizationId ??
        null;
      const pluginOrgName = managed?.organizationName ?? installed?.organization?.name ?? null;
      if (!preferredPluginId && scopeOrgId && pluginOrgId !== scopeOrgId) continue;
      for (const capability of this.pluginCapabilityCatalog.capabilities(plugin)) {
        if (capability.exposure === 'local') continue;
        for (const method of capability.methods) {
          if (method.annotations?.['meeting.org_provider'] === true) {
            const rawName = plugin.name ?? plugin.sdk_manifest?.name;
            const displayName =
              typeof rawName === 'string'
                ? rawName.trim() || plugin.package_id
                : resolveSeedLocalizedText(rawName, locale, plugin.package_id) || plugin.package_id;
            candidates.push({
              provider_plugin_id: plugin.package_id,
              capability: capability.id,
              method: method.name,
              display_name: displayName,
              organization_id: pluginOrgId,
              organization_name: pluginOrgName,
            });
          }
        }
      }
    }
    if (preferredPluginId) {
      const exact = candidates.find((item) => item.provider_plugin_id === preferredPluginId);
      if (exact) return exact;
    }
    return candidates[0] ?? null;
  }

  private findMeetingEdgeDirectoryProvider(preferredPluginId?: string | null): {
    provider_plugin_id: string;
    capability: string;
    method: string;
  } | null {
    const plugins =
      typeof this.findEnterpriseConnectorPlugins === 'function'
        ? this.findEnterpriseConnectorPlugins('workbench_cloud')
        : [];
    const matching = plugins.filter((plugin) =>
      this.pluginCapabilityCatalog
        ?.capabilities(plugin)
        .find((item) => item.id === 'workbench_cloud')
        ?.methods.some((method) => method.name === 'get_org_directory'),
    );
    const chosen =
      (preferredPluginId ? matching.find((p) => p.package_id === preferredPluginId) : undefined) ??
      matching[0];
    if (!chosen) return null;
    return {
      provider_plugin_id: chosen.package_id,
      capability: 'workbench_cloud',
      method: 'get_org_directory',
    };
  }

  private listMeetingExporters(): MeetingExporterTarget[] {
    const locale = resolveSeedLocale(this.store.languagePreference());
    const targets: MeetingExporterTarget[] = [];
    for (const plugin of this.runtimePlugins ?? []) {
      if (!this.pluginIsAuthorized(plugin.package_id)) continue;
      if (plugin.package_id === BUILTIN_RECORDING_PLUGIN_ID) continue;
      for (const capability of this.pluginCapabilityCatalog.capabilities(plugin)) {
        if (capability.exposure === 'local') continue;
        for (const method of capability.methods) {
          if (method.annotations?.['meeting.exporter'] !== true) continue;
          if (method.platforms && !method.platforms.some((platform) => platform === process.platform)) continue;
          const rawProviderName = plugin.name ?? plugin.sdk_manifest?.name;
          const providerName =
            typeof rawProviderName === 'string'
              ? rawProviderName.trim() || plugin.package_id
              : resolveSeedLocalizedText(rawProviderName, locale, plugin.package_id) || plugin.package_id;
          const rawLabel = method.annotations['meeting.exporter_label'];
          const label =
            typeof rawLabel === 'string' && rawLabel.trim()
              ? rawLabel.trim()
              : resolveSeedLocalizedText(method.display_name, locale, providerName);
          const description = method.description
            ? resolveSeedLocalizedText(method.description, locale, '') || undefined
            : undefined;
          targets.push({
            target_key: `${plugin.package_id}/${capability.id}/${method.name}`,
            provider_plugin_id: plugin.package_id,
            provider_name: providerName,
            ...(plugin.icon_data_url ? { provider_icon_data_url: plugin.icon_data_url } : {}),
            ...(plugin.icon_dark_data_url ? { provider_icon_dark_data_url: plugin.icon_dark_data_url } : {}),
            capability: capability.id,
            method: method.name,
            label,
            ...(description ? { description } : {}),
            supports_auto: method.annotations['meeting.exporter_supports_auto'] !== false,
          });
        }
      }
    }
    return targets.sort(
      (left, right) =>
        left.provider_name.localeCompare(right.provider_name) ||
        left.label.localeCompare(right.label) ||
        left.target_key.localeCompare(right.target_key),
    );
  }

  private async invokeMeetingExporter(
    target: MeetingExporterTarget,
    payload: MeetingExportPayload,
  ): Promise<MeetingExportResult> {
    const result = await this.connector.invokePluginCapability(
      BUILTIN_RECORDING_PLUGIN_ID,
      {
        provider_plugin_id: target.provider_plugin_id,
        capability: target.capability,
        method: target.method,
        arguments: payload as unknown as Record<string, unknown>,
        request_id: randomUUID(),
      },
      [BUILTIN_RECORDING_PLUGIN_ID],
    );
    return (result && typeof result === 'object' ? result : {}) as MeetingExportResult;
  }

  private async publishMeetingPluginEvent(
    eventName: 'meeting.completed' | 'meeting.summarized',
    data: MeetingLifecycleEventData,
  ): Promise<void> {
    try {
      await this.pluginEvents.invoke(BUILTIN_RECORDING_PLUGIN_ID, {
        operation: 'publish',
        publication: {
          capability: 'recording',
          event: eventName,
          version: 1,
          data,
        },
      });
    } catch (error) {
      this.diagnostics.record({
        level: 'warn',
        source: 'main',
        event: 'meeting.plugin_event_failed',
        plugin_id: BUILTIN_RECORDING_PLUGIN_ID,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  meetingListExporters(): MeetingExporterTarget[] {
    return this.meetingManager.listExporters();
  }

  meetingUpdateSettings(patch: Partial<MeetingSettings>): Promise<MeetingSettings> {
    return this.meetingManager.updateSettings(patch);
  }

  meetingExportToPlugin(input: { meetingId: string; targetKey: string }): Promise<MeetingDetail | null> {
    return this.meetingManager.exportToPlugin(input.meetingId, input.targetKey);
  }

  meetingExportMarkdownFile(meetingId: string): Promise<{ filePath: string } | null> {
    return this.meetingManager.exportMarkdownFile(meetingId);
  }

  meetingOpenExternalUrl(url: string): Promise<{ ok: true }> {
    return this.meetingManager.openExternalUrl(url);
  }

  meetingRevealFile(filePath: string): Promise<{ ok: true }> {
    return this.meetingManager.revealFile(filePath);
  }

  private readonly homeProviderCache = new Map<string, { at: number; result: HomeProviderResult }>();
  private deferredPushFlushInFlight = false;

  private async withTimeout<T>(work: Promise<T>, timeoutMs: number, label: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      return await Promise.race([
        work,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private resolveRuntimePluginName(plugin: SeedPluginRuntimeDefinition, locale: 'en-US' | 'zh-CN'): string {
    const raw = plugin.name ?? plugin.sdk_manifest?.name;
    return typeof raw === 'string'
      ? raw.trim() || plugin.package_id
      : resolveSeedLocalizedText(raw, locale, plugin.package_id);
  }

  private listAnnotatedHomeMethods(
    annotationKey: 'home.signal_provider' | 'home.dispatcher' | 'home.signal_action' | 'home.notifier',
  ) {
    const locale = resolveSeedLocale(this.store.languagePreference());
    const matches: Array<{
      target_key: string;
      provider_plugin_id: string;
      provider_name: string;
      capability: string;
      method: string;
      label: string;
    }> = [];
    for (const plugin of this.runtimePlugins ?? []) {
      if (!this.pluginIsAuthorized(plugin.package_id)) continue;
      if (isBuiltinCapabilityPlugin(plugin.package_id)) continue;
      for (const capability of this.pluginCapabilityCatalog.capabilities(plugin)) {
        if (capability.exposure === 'local') continue;
        for (const method of capability.methods) {
          if (method.annotations?.[annotationKey] !== true) continue;
          const rawProviderName = plugin.name ?? plugin.sdk_manifest?.name;
          const providerName =
            typeof rawProviderName === 'string'
              ? rawProviderName.trim() || plugin.package_id
              : resolveSeedLocalizedText(rawProviderName, locale, plugin.package_id) || plugin.package_id;
          const label = resolveSeedLocalizedText(method.display_name, locale, providerName);
          matches.push({
            target_key: `${plugin.package_id}/${capability.id}/${method.name}`,
            provider_plugin_id: plugin.package_id,
            provider_name: providerName,
            capability: capability.id,
            method: method.name,
            label,
          });
        }
      }
    }
    return matches;
  }

  private async buildWorkbenchBadgeHomeSignals(): Promise<HomeSignalCard[]> {
    const hasCloudBadge = this.hasAnyCloudWorkbenchBadge();
    const hasLocalBadge = (this.workbenchSidebarBadgesByAppId?.size ?? 0) > 0;
    if (!hasCloudBadge && !hasLocalBadge) return [];

    const snap = (await this.workbenchCall({ type: 'snapshot' }).catch(() => null)) as {
      manifest?: {
        apps?: Array<{
          id: string;
          name: string;
          description?: string;
          cloud?: { workbenchId?: string; providerPluginId?: string; role?: string } | null;
        }>;
      };
      apps?: Array<{
        id: string;
        name: string;
        description?: string;
        cloud?: { workbenchId?: string; providerPluginId?: string; role?: string } | null;
      }>;
    } | null;
    const apps = snap?.manifest?.apps ?? snap?.apps ?? [];
    const signals: HomeSignalCard[] = [];
    for (const app of apps) {
      const badge = this.resolveEffectiveWorkbenchBadge(
        app.id,
        app.cloud?.workbenchId,
        app.cloud?.providerPluginId,
      );
      if (!badge || (badge.count <= 0 && !badge.dot)) continue;
      const severity: HomeSignalCard['severity'] =
        badge.tone === 'danger' ? 'urgent' : badge.tone === 'warning' ? 'high' : 'normal';
      const title =
        badge.count > 0
          ? `${app.name} 有 ${badge.count} 条待处理异常`
          : `${app.name} 有新动态提醒`;
      const desc = app.description?.trim();
      const summary = desc
        ? `${desc} · 检测到新的企业工作台异常角标，可交给小黑直接巡检汇总。`
        : '检测到企业工作台有新的异常角标提醒，可交给小黑直接巡检或打开工作台查看。';
      signals.push({
        id: `workbench-badge:${app.id}:${badge.count}:${badge.updated_at}`,
        source_kind: 'local',
        workbench_id: app.id,
        workbench_name: app.name,
        signal_key: `workbench_badge:${app.id}`,
        mode: 'execution',
        severity,
        title,
        summary,
        source_label: app.name,
        certainty: 'verified',
        actions: [
          {
            id: 'delegate_xiaohei',
            label: '交给小黑跟进',
            kind: 'open_assistant',
            primary: true,
            payload: {
              workbench_app_id: app.id,
              workbench_name: app.name,
              badge_count: badge.count,
              cloud_workbench_id: app.cloud?.workbenchId ?? '',
            },
          },
          { id: 'open_workbench', label: '打开工作台', kind: 'open_workbench' },
          { id: 'dismiss', label: '忽略', kind: 'dismiss' },
        ],
        deep_link: {
          target: 'workbench',
          appId: app.id,
        },
        updated_at: badge.updated_at,
      });
    }
    return signals;
  }

  async homeBriefing(options?: { forceRefresh?: boolean }): Promise<HomeBriefingSnapshot> {
    const forceRefresh = options?.forceRefresh === true;
    const user = this.user;
    const fallbackIdentity: HomeIdentity = {
      display_name: user?.displayName?.trim() || user?.username?.trim() || '你',
      role_tier: 'specialist',
      source: 'local',
    };

    if (forceRefresh) {
      this.homeProviderCache?.clear();
    }

    const shouldSyncBadges =
      typeof this.isEnterpriseCloudMode === 'function' &&
      this.isEnterpriseCloudMode() &&
      typeof this.syncWorkbenchBadgesBestEffort === 'function' &&
      (forceRefresh ||
        !this.hasAnyCloudWorkbenchBadge() ||
        Date.now() - (this.lastWorkbenchBadgeSyncAt ?? 0) > 30_000);

    const providers = this.listAnnotatedHomeMethods('home.signal_provider');
    const nowMs = Date.now();
    const PROVIDER_CACHE_TTL_MS = 45_000;
    const PROVIDER_TIMEOUT_MS = 4_500;

    const [providerResults, workmateReceipts] = await Promise.all([
      Promise.all(
        providers.map(async (provider): Promise<HomeProviderResult> => {
          const cached = this.homeProviderCache.get(provider.target_key);
          if (!forceRefresh && cached && nowMs - cached.at < PROVIDER_CACHE_TTL_MS && !cached.result.error) {
            return cached.result;
          }
          try {
            const raw = await this.withTimeout(
              this.connector.invokePluginCapability(
                BUILTIN_HOME_PLUGIN_ID,
                {
                  provider_plugin_id: provider.provider_plugin_id,
                  capability: provider.capability,
                  method: provider.method,
                  arguments: {},
                  request_id: randomUUID(),
                },
                [BUILTIN_HOME_PLUGIN_ID],
              ),
              PROVIDER_TIMEOUT_MS,
              provider.provider_name,
            );
            const data = (raw && typeof raw === 'object' ? raw : {}) as {
              identity?: Partial<HomeIdentity>;
              cards?: HomeSignalCard[];
              collisions?: HomeCollision[];
            };
            const result: HomeProviderResult = {
              provider_plugin_id: provider.provider_plugin_id,
              provider_name: provider.provider_name,
              identity: data.identity ?? null,
              cards: Array.isArray(data.cards) ? data.cards : [],
              collisions: Array.isArray(data.collisions) ? data.collisions : [],
            };
            this.homeProviderCache.set(provider.target_key, { at: Date.now(), result });
            return result;
          } catch (err) {
            if (cached && !cached.result.error) {
              return cached.result;
            }
            return {
              provider_plugin_id: provider.provider_plugin_id,
              provider_name: provider.provider_name,
              error: err instanceof Error ? err.message : String(err),
            };
          }
        }),
      ),
      this.user && this.isFeatureEnabled('workmate')
        ? this.workmateManager.listPendingReceipts().catch(() => [])
        : Promise.resolve([]),
      shouldSyncBadges
        ? Promise.race([
            this.syncWorkbenchBadgesBestEffort().catch(() => undefined),
            new Promise<void>((resolve) => setTimeout(resolve, forceRefresh ? 3_000 : 2_000)),
          ])
        : Promise.resolve(),
    ]);

    const [meetingSignals, workbenchBadgeSignals] = await Promise.all([
      Promise.resolve(this.isFeatureEnabled('meeting') ? this.meetingManager.listHomeSignals(10) : []),
      this.buildWorkbenchBadgeHomeSignals(),
    ]);
    const automationSignals = this.personalScheduler.listActiveBriefingCards(10);
    const memoryView = (await this.callBuiltinAgent({ type: 'memory.view' }).catch(() => null)) as
      | import('../shared/agent-runtime').BuiltinAgentMemoryView
      | null;
    const preferenceRules = memoryView?.entries ? extractHomePreferenceRules(memoryView.entries) : [];
    const dispatchers = [
      ...this.listAnnotatedHomeMethods('home.dispatcher'),
      ...this.listAnnotatedHomeMethods('home.notifier'),
    ];
    return mergeHomeBriefingSources({
      fallbackIdentity,
      providerResults,
      meetingSignals,
      automationSignals,
      workbenchBadgeSignals,
      workmateReceipts,
      dismissedLocalIds: this.personalScheduler.listDismissedLocalSignalIds(),
      preferenceRules,
      dispatchers,
    });
  }

  private async listExternalPushTargets(): Promise<
    import('../shared/home-contracts').PersonalPushChannelTarget[]
  > {
    const locale = resolveSeedLocale(this.store.languagePreference());
    const targets: import('../shared/home-contracts').PersonalPushChannelTarget[] = [];

    // 1. Generic discovery of plugins exposing `notification_delivery` (targets.list + messages.send)
    const deliveryPlugins: Array<{ pluginId: string; pluginName: string }> = [];
    for (const plugin of this.runtimePlugins ?? []) {
      if (!this.pluginIsAuthorized(plugin.package_id)) continue;
      if (isBuiltinCapabilityPlugin(plugin.package_id)) continue;
      const caps = this.pluginCapabilityCatalog.capabilities(plugin);
      const deliveryCap = caps.find(
        (c) =>
          c.id === 'notification_delivery' &&
          c.exposure !== 'local' &&
          c.methods.some((m) => m.name === 'targets.list') &&
          c.methods.some((m) => m.name === 'messages.send'),
      );
      if (!deliveryCap) continue;
      deliveryPlugins.push({
        pluginId: plugin.package_id,
        pluginName: this.resolveRuntimePluginName(plugin, locale),
      });
    }

    const deliveryResults = await Promise.all(
      deliveryPlugins.map(async (entry) => {
        try {
          const raw = (await this.withTimeout(
            this.connector.invokePluginCapability(
              BUILTIN_HOME_PLUGIN_ID,
              {
                provider_plugin_id: entry.pluginId,
                capability: 'notification_delivery',
                method: 'targets.list',
                arguments: {},
                request_id: randomUUID(),
              },
              [BUILTIN_HOME_PLUGIN_ID],
            ),
            3_000,
            `${entry.pluginName} notification targets`,
          )) as {
            targets?: Array<{
              id?: string;
              label?: string;
              profile_name?: string;
              available?: boolean;
              conversation_required?: boolean;
              requires_user_id?: boolean;
            }>;
          };
          const list = Array.isArray(raw?.targets) ? raw.targets : [];
          return list
            .filter((t) => typeof t?.id === 'string' && t.id.trim().length > 0)
            .map((t): import('../shared/home-contracts').PersonalPushChannelTarget => {
              const targetId = t.id!.trim();
              const targetLabel = (t.label || t.profile_name || targetId).trim();
              const available = t.available === true;
              const reason = !available
                ? t.conversation_required
                  ? '请先在对应通道私聊发送一条消息完成绑定'
                  : t.requires_user_id
                    ? '尚未绑定个人接收账号'
                    : '通道当前未连接'
                : undefined;
              return {
                target_key: `notification_delivery:${entry.pluginId}:${targetId}`,
                kind: 'notification_delivery',
                plugin_id: entry.pluginId,
                plugin_name: entry.pluginName,
                capability: 'notification_delivery',
                method: 'messages.send',
                target_id: targetId,
                label: `${entry.pluginName} · ${targetLabel}`,
                available,
                ...(reason ? { reason } : {}),
              };
            });
        } catch {
          return [];
        }
      }),
    );
    for (const batch of deliveryResults) {
      targets.push(...batch);
    }

    // 2. Generic discovery of plugins exposing `home.notifier` annotation
    for (const notifier of this.listAnnotatedHomeMethods('home.notifier')) {
      targets.push({
        target_key: `home_notifier:${notifier.target_key}`,
        kind: 'home_notifier',
        plugin_id: notifier.provider_plugin_id,
        plugin_name: notifier.provider_name,
        capability: notifier.capability,
        method: notifier.method,
        label: notifier.label || notifier.provider_name,
        available: true,
      });
    }

    return targets;
  }

  private cardQualifiesForExternalPush(
    card: HomeSignalCard,
    policy: import('../shared/home-contracts').PersonalProactivePolicy,
  ): boolean {
    if (card.task_id === MORNING_BRIEFING_TASK_ID) return true;
    const rank: Record<HomeSignalCard['severity'], number> = { urgent: 4, high: 3, normal: 2, info: 1 };
    const minRank = rank[policy.push_min_severity] ?? 3;
    return (rank[card.severity] ?? 1) >= minRank;
  }

  private async handleSurfacedHomeCard(card: HomeSignalCard): Promise<void> {
    const now = new Date();
    const policy = this.personalScheduler.getProactivePolicy(now);
    const inQuiet = isWithinQuietHours(policy, now);
    const blockedByQuiet = inQuiet && !(card.severity === 'urgent' && policy.urgent_breaks_quiet_hours);

    if (blockedByQuiet) {
      this.personalScheduler.enqueueDeferredPush(card, computeQuietHoursEndTime(policy, now), now);
      return;
    }

    this.appNotifications.notifyHomeReminder(card, this.personalScheduler.countActiveBriefingCards());
    await this.deliverExternalPushForCard(card, policy, now);
  }

  private async flushDeferredHomePushes(): Promise<void> {
    if (this.deferredPushFlushInFlight || this.stopping) return;
    const now = new Date();
    const policy = this.personalScheduler.getProactivePolicy(now);
    if (isWithinQuietHours(policy, now)) return;

    const due = this.personalScheduler.claimDueDeferredPushes(now);
    if (due.length === 0) return;

    this.deferredPushFlushInFlight = true;
    try {
      for (const item of due) {
        this.appNotifications.notifyHomeReminder(item.card, this.personalScheduler.countActiveBriefingCards());
        await this.deliverExternalPushForCard(item.card, policy, now);
        this.personalScheduler.markDeferredPushResult(item.id, 'sent', new Date());
      }
      this.emit({ type: 'home.changed' });
    } finally {
      this.deferredPushFlushInFlight = false;
    }
  }

  private async deliverExternalPushForCard(
    card: HomeSignalCard,
    policy: import('../shared/home-contracts').PersonalProactivePolicy,
    now = new Date(),
  ): Promise<void> {
    if (policy.push_enabled_targets.length === 0) return;
    if (!this.cardQualifiesForExternalPush(card, policy)) return;

    const sentToday = this.personalScheduler.countPushesSentToday(now);
    if (card.severity !== 'urgent' && sentToday >= policy.daily_push_cap) {
      return;
    }

    const enabledSet = new Set(policy.push_enabled_targets);
    const targets = (await this.listExternalPushTargets()).filter(
      (t) => enabledSet.has(t.target_key) && t.available,
    );
    if (targets.length === 0) return;

    const textBody = `【小黑】${card.title}\n${card.summary}`.slice(0, 1200);
    let remainingBudget =
      card.severity === 'urgent' ? Number.POSITIVE_INFINITY : Math.max(0, policy.daily_push_cap - sentToday);

    for (const target of targets) {
      if (remainingBudget <= 0) break;
      const digest = createHash('sha256')
        .update(`${card.id}|${target.target_key}`)
        .digest('hex')
        .slice(0, 24);
      const deliveryId = `xiaohei-${digest}`;
      if (this.personalScheduler.hasPushBeenDelivered(deliveryId)) continue;

      try {
        if (target.kind === 'notification_delivery' && target.target_id) {
          await this.connector.invokePluginCapability(
            BUILTIN_HOME_PLUGIN_ID,
            {
              provider_plugin_id: target.plugin_id,
              capability: target.capability,
              method: target.method,
              arguments: {
                target_id: target.target_id,
                delivery_id: deliveryId,
                text: textBody,
              },
              request_id: deliveryId,
            },
            [BUILTIN_HOME_PLUGIN_ID],
          );
        } else {
          await this.connector.invokePluginCapability(
            BUILTIN_HOME_PLUGIN_ID,
            {
              provider_plugin_id: target.plugin_id,
              capability: target.capability,
              method: target.method,
              arguments: {
                signal_id: card.id,
                severity: card.severity,
                title: card.title,
                summary: card.summary,
                detail_markdown: card.detail_markdown ?? card.summary,
                source_label: card.source_label,
                updated_at: card.updated_at,
              },
              request_id: deliveryId,
            },
            [BUILTIN_HOME_PLUGIN_ID],
          );
        }
        this.personalScheduler.recordPushDelivery({
          cardId: card.id,
          targetKey: target.target_key,
          deliveryId,
          status: 'sent',
          now,
        });
        remainingBudget -= 1;
      } catch (error) {
        this.personalScheduler.recordPushDelivery({
          cardId: card.id,
          targetKey: target.target_key,
          deliveryId,
          status: 'failed',
          now,
        });
        this.diagnostics.record({
          level: 'warn',
          source: 'main',
          event: 'home.notifier.forward_failed',
          plugin_id: target.plugin_id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  private summarizeAuthorizedExternalPlugins(): string[] {
    const locale = resolveSeedLocale(this.store.languagePreference());
    const items: string[] = [];
    for (const plugin of this.runtimePlugins ?? []) {
      if (!this.pluginIsAuthorized(plugin.package_id)) continue;
      if (isBuiltinCapabilityPlugin(plugin.package_id)) continue;
      const caps = this.pluginCapabilityCatalog.capabilities(plugin).filter((c) => c.exposure !== 'local');
      if (caps.length === 0) continue;
      const name = this.resolveRuntimePluginName(plugin, locale);
      const tags: string[] = [];
      const toolNames: string[] = [];
      let hasSignals = false;
      let hasPush = false;
      for (const cap of caps) {
        if (cap.id === 'notification_delivery') hasPush = true;
        for (const m of cap.methods) {
          if (m.annotations?.['home.signal_provider'] === true) hasSignals = true;
          if (m.annotations?.['home.notifier'] === true) hasPush = true;
          if (m.annotations?.['agent.tool'] === true && m.annotations?.['agent.hidden'] !== true) {
            const tn = typeof m.annotations?.['agent.tool_name'] === 'string'
              ? m.annotations['agent.tool_name']
              : m.name;
            if (toolNames.length < 6) toolNames.push(tn);
          }
        }
      }
      if (toolNames.length > 0) tags.push(`工具: ${toolNames.join(', ')}`);
      if (hasSignals) tags.push('首页信号源');
      if (hasPush) tags.push('可外发推送');
      const failedConnection = this.pluginRuntimeConnections
        ?.get(plugin.package_id)
        ?.find((conn) => conn.state === 'failed');
      if (failedConnection) {
        tags.push(
          failedConnection.error
            ? `当前暂不可用：${failedConnection.error}`
            : '当前暂不可用（需完成配置）',
        );
      }
      if (tags.length > 0) {
        items.push(`- ${name}（${tags.join(' · ')}）`);
      }
    }
    return items.slice(0, 30);
  }

  private async buildPersonalContextPrompt(extraGuidance?: string): Promise<string> {
    const [homeSnap, tasks, pushTargets] = await Promise.all([
      this.homeBriefing().catch(() => null),
      Promise.resolve(this.personalScheduler.listTasks()),
      this.listExternalPushTargets().catch(() => []),
    ]);
    const policy = this.personalScheduler.getProactivePolicy();
    const lines: string[] = [];
    if (homeSnap) {
      const id = homeSnap.identity;
      const roleBits = [
        id.display_name,
        id.org_name ? `组织：${id.org_name}` : '',
        id.department ? `部门：${id.department}` : '',
        id.position ? `岗位：${id.position}` : '',
        `职责层级：${id.role_tier}`,
      ]
        .filter(Boolean)
        .join(' · ');
      lines.push(`## 用户身份 (IDENTITY)\n${roleBits}`);
      if (id.responsibility_summary?.trim()) {
        lines.push(`岗位职责：${id.responsibility_summary.trim()}`);
      }
      lines.push(`## 今日实时态势\n摘要：${homeSnap.summary}`);
      if (homeSnap.collisions.length > 0) {
        lines.push(
          `跨工作台硬碰撞（${homeSnap.collisions.length}）：\n${homeSnap.collisions
            .map((c) => `- ${c.cross_key}（涉及：${c.workbench_names.join(' × ')}）`)
            .join('\n')}`,
        );
      }
      if (homeSnap.cards.length > 0) {
        lines.push(
          `活跃事项卡片（${homeSnap.cards.length} 项）：\n${homeSnap.cards
            .slice(0, 10)
            .map((c) => `- [${c.severity}/${c.source_kind}] ${c.title}：${c.summary}`)
            .join('\n')}`,
        );
      }
    }
    const enabledTasks = tasks.filter((t) => t.enabled);
    if (enabledTasks.length > 0) {
      lines.push(
        `## 已启用的个人定时任务（${enabledTasks.length} 个）\n${enabledTasks
          .slice(0, 10)
          .map((t) => `- ${t.title}（${t.kind === 'once' ? t.run_at : t.cron_expr}，下次：${t.next_run_at ?? '待定'}）`)
          .join('\n')}`,
      );
    }
    const enabledPushLabels = pushTargets
      .filter((t) => policy.push_enabled_targets.includes(t.target_key))
      .map((t) => t.label);
    lines.push(
      [
        '## 主动陪伴节奏与免打扰设置',
        `- 每日早报：${policy.morning_briefing_enabled ? `已开启（${policy.morning_briefing_weekdays_only ? '工作日' : '每天'} ${policy.morning_briefing_time}）` : '未开启'}`,
        `- 免打扰时段：${policy.quiet_hours_enabled ? `${policy.quiet_hours_start}–${policy.quiet_hours_end}（紧急事项${policy.urgent_breaks_quiet_hours ? '允许' : '不'}突破）` : '已关闭'}`,
        `- 防打扰节流：同类巡检冷却 ${policy.cooldown_minutes} 分钟，每日外发上限 ${policy.daily_push_cap} 条`,
        `- 外部推送通道：${enabledPushLabels.length > 0 ? enabledPushLabels.join('、') : pushTargets.length > 0 ? `已发现 ${pushTargets.length} 个可用通道（尚未开启同步推送）` : '暂未绑定外部推送通道'}`,
      ].join('\n'),
    );
    const externalPlugins = this.summarizeAuthorizedExternalPlugins();
    if (externalPlugins.length > 0) {
      lines.push(`## 已授权的外部生态插件能力（经 tool_search 按需检索加载）\n${externalPlugins.join('\n')}`);
    }
    if (extraGuidance?.trim()) {
      lines.push(extraGuidance.trim());
    }
    return lines.join('\n\n');
  }

  private async handlePersonalHostInvoke(
    action: string,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    if (action === 'home.briefing') {
      return await this.homeBriefing();
    }
    if (action === 'home.resolve_signal') {
      const signalId = String(args.signal_id ?? '').trim();
      const sourceKind = String(args.source_kind ?? 'local').trim() as HomeSignalCard['source_kind'];
      const resolution = args.resolution === 'dismissed' ? 'dismissed' : 'completed';
      if (!signalId) throw new Error('Missing signal_id');
      await this.homeSignalAction({
        signal_id: signalId,
        source_kind: sourceKind,
        action_id:
          resolution === 'dismissed'
            ? 'dismiss'
            : sourceKind === 'meeting'
              ? 'complete_meeting_action'
              : 'resolve',
        ...(typeof args.provider_plugin_id === 'string' && args.provider_plugin_id.trim()
          ? { provider_plugin_id: args.provider_plugin_id.trim() }
          : {}),
        ...(typeof args.label === 'string' && args.label.trim() ? { label: args.label.trim() } : {}),
      });
      this.emit({ type: 'home.changed' });
      return { ok: true, signal_id: signalId, resolution };
    }
    if (action === 'workbench.list') {
      if (
        typeof this.isEnterpriseCloudMode === 'function' &&
        this.isEnterpriseCloudMode() &&
        typeof this.syncWorkbenchBadgesBestEffort === 'function' &&
        (!this.hasAnyCloudWorkbenchBadge() || Date.now() - (this.lastWorkbenchBadgeSyncAt ?? 0) > 30_000)
      ) {
        await Promise.race([
          this.syncWorkbenchBadgesBestEffort().catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
        ]);
      }
      const snap = (await this.workbenchCall({ type: 'snapshot' })) as {
        manifest?: {
          apps?: Array<{
            id: string;
            name: string;
            description?: string;
            cloud?: { workbenchId?: string; providerPluginId?: string; role?: string } | null;
          }>;
        };
        apps?: Array<{
          id: string;
          name: string;
          description?: string;
          cloud?: { workbenchId?: string; providerPluginId?: string; role?: string } | null;
        }>;
      };
      const apps = snap.manifest?.apps ?? snap.apps ?? [];
      const workbenches = apps.map((a) => {
        const badge = this.resolveEffectiveWorkbenchBadge(
          a.id,
          a.cloud?.workbenchId,
          a.cloud?.providerPluginId,
        );
        return {
          app_id: a.id,
          name: a.name,
          description: a.description ?? '',
          cloud_workbench_id: a.cloud?.workbenchId ?? null,
          role: a.cloud?.role ?? 'local',
          badge: badge
            ? {
                count: badge.count,
                dot: badge.dot,
                tone: badge.tone,
                updated_at: badge.updated_at,
              }
            : null,
        };
      });
      return {
        workbenches,
        badged_app_ids: workbenches.filter((wb) => wb.badge !== null).map((wb) => wb.app_id),
      };
    }
    if (action === 'workbench.query') {
      const appId = String(args.app_id ?? '').trim();
      const mode = String(args.mode ?? 'inspect').trim();
      if (!appId) throw new Error('Missing app_id');
      if (mode === 'inspect') {
        const [res, schemaCatalog, fnList] = await Promise.all([
          this.workbenchCall({
            type: 'app.inspect',
            appId,
            files: ['meta.json', 'AGENTS.md'],
            includeCatalog: true,
            includeUiCatalog: false,
          }) as Promise<Record<string, unknown>>,
          this.workbenchCall({
            type: 'edge.command',
            appId,
            command: { type: 'schema.catalog' },
          }).catch(() => null),
          this.workbenchCall({
            type: 'edge.command',
            appId,
            command: { type: 'functions.list' },
          }).catch(() => null),
        ]);
        return {
          app: res.app ?? null,
          managed_collections: schemaCatalog ?? null,
          cloud_functions: fnList ?? null,
          data_catalog_md:
            typeof res.dataCatalogMd === 'string' ? res.dataCatalogMd.slice(0, 6000) : undefined,
        };
      }
      if (mode === 'query_collection') {
        const collection = String(args.collection ?? '').trim();
        if (!collection) throw new Error('Missing collection key');
        return await this.workbenchCall({
          type: 'edge.command',
          appId,
          command: {
            type: 'items.query',
            collection,
            query: {
              ...(typeof args.search === 'string' && args.search.trim()
                ? { search: { text: args.search.trim() } }
                : {}),
              ...(Array.isArray(args.filters) ? { filters: args.filters } : {}),
              page: typeof args.page === 'number' ? args.page : 1,
              page_size: Math.min(100, Math.max(1, typeof args.page_size === 'number' ? args.page_size : 30)),
              include_total: true,
            },
          },
        });
      }
      if (mode === 'query_dataset') {
        const datasetId = String(args.dataset_id ?? '').trim();
        if (!datasetId) throw new Error('Missing dataset_id');
        return await this.workbenchCall({
          type: 'dataset.query',
          appId,
          datasetId,
          query: {
            ...(typeof args.search === 'string' && args.search.trim()
              ? { search: { text: args.search.trim() } }
              : {}),
            ...(Array.isArray(args.filters) ? { filters: args.filters } : {}),
            page: typeof args.page === 'number' ? args.page : 1,
            page_size: Math.min(100, Math.max(1, typeof args.page_size === 'number' ? args.page_size : 30)),
          },
        });
      }
      if (mode === 'invoke_function') {
        const key = String(args.function_key ?? '').trim();
        if (!key) throw new Error('Missing function_key');
        return await this.workbenchCall({
          type: 'edge.command',
          appId,
          command: {
            type: 'functions.invoke',
            key,
            ...(typeof args.function_action === 'string' ? { action: args.function_action } : {}),
            ...(args.function_input && typeof args.function_input === 'object'
              ? { input: args.function_input }
              : {}),
          },
        });
      }
      throw new Error(`Unsupported workbench.query mode: ${mode}`);
    }
    if (action === 'workbench.consult') {
      const appId = String(args.app_id ?? '').trim();
      const question = String(args.question ?? '').trim();
      if (!appId || !question) throw new Error('Missing app_id or question');
      return await this.consultWorkbenchCopilot(appId, question);
    }
    if (action === 'workbench.open') {
      const appId = String(args.app_id ?? '').trim();
      if (!appId) throw new Error('Missing app_id');
      const handoffPrompt =
        typeof args.handoff_prompt === 'string' && args.handoff_prompt.trim()
          ? args.handoff_prompt.trim()
          : undefined;
      this.emit({
        type: 'home.navigate',
        target: {
          destination: 'workbench',
          appId,
          ...(handoffPrompt ? { profile: 'workbench-copilot' as const, handoffPrompt } : {}),
        },
      });
      return { ok: true, opened_app_id: appId, handed_off: Boolean(handoffPrompt) };
    }
    if (action === 'workbench.build_delegate') {
      const mode = args.mode === 'edit' ? 'edit' : 'create';
      const prompt = String(args.prompt ?? '').trim();
      if (!prompt) throw new Error('Missing build prompt');
      const openUi = args.open_ui === true;

      const snap = (await this.workbenchCall({ type: 'snapshot' }).catch(() => null)) as {
        manifest?: { apps?: Array<{ id: string; name: string }> };
        apps?: Array<{ id: string; name: string }>;
      } | null;
      const existingApps = snap?.manifest?.apps ?? snap?.apps ?? [];
      const existingIds = new Set(existingApps.map((a) => a.id));

      let targetAppId = typeof args.app_id === 'string' ? args.app_id.trim().toLowerCase() : '';
      let workbenchName = typeof args.name === 'string' ? args.name.trim().slice(0, 80) : '';

      if (mode === 'edit') {
        if (!targetAppId) throw new Error('mode="edit" 需要提供已有工作台的 app_id。');
        const found = existingApps.find((a) => a.id === targetAppId);
        if (!found) {
          throw new Error(`未找到要改建的工作台「${targetAppId}」，请先调用 personal_list_workbenches 核对 app_id。`);
        }
        workbenchName = found.name || targetAppId;
      } else {
        if (!workbenchName) {
          workbenchName = prompt.replace(/[\r\n]+/g, ' ').trim().slice(0, 18) || '新建工作台';
        }
        const rawSlug = targetAppId
          .replace(/[^a-z0-9-]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 44);
        let candidateId =
          rawSlug && /^[a-z][a-z0-9-]{1,47}$/.test(rawSlug)
            ? rawSlug
            : `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        if (existingIds.has(candidateId)) {
          candidateId = `${candidateId.slice(0, 38)}-${Date.now().toString(36).slice(-4)}`;
        }
        targetAppId = candidateId;

        const description = typeof args.description === 'string' ? args.description.trim().slice(0, 400) : '';
        const rawIcon = typeof args.icon === 'string' ? args.icon.trim().toLowerCase() : '';
        const icon = /^[a-z][a-z0-9-]{1,40}$/.test(rawIcon) ? rawIcon : undefined;
        const datasets = Array.isArray(args.datasets)
          ? args.datasets
              .filter((d): d is string => typeof d === 'string' && Boolean(d.trim()))
              .map((d) => d.trim())
              .slice(0, 16)
          : [];
        const hasPlaybooks =
          Array.isArray(args.playbook_ids) &&
          args.playbook_ids.some((id) => typeof id === 'string' && Boolean(id.trim()));

        await this.workbenchCall({
          type: 'app.create',
          id: targetAppId,
          name: workbenchName,
          description,
          ...(icon ? { icon } : {}),
          template: 'blank',
          ...(datasets.length > 0 ? { datasets } : {}),
          ...(hasPlaybooks ? { capabilities: ['browser'] } : {}),
        });
      }

      const playbookIds = Array.isArray(args.playbook_ids)
        ? args.playbook_ids
            .filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
            .map((id) => id.trim())
            .slice(0, 4)
        : [];
      const attachments: import('../shared/contracts').WorkbenchBuildAttachment[] = playbookIds.map((pbId) => ({
        kind: 'resource' as const,
        refId: `browser-playbook:${pbId}`,
        sourceKey: 'builtin.browser/browser/playbooks',
        providerPluginId: 'builtin.browser',
        providerName: '代劳浏览器',
        tabLabel: '代劳剧本',
        itemId: pbId,
        label: pbId,
      }));

      const buildRun = await this.workbenchBuildSubmit({
        appId: targetAppId,
        profile: 'workbench-build',
        text: prompt,
        ...(attachments.length > 0 ? { attachments } : {}),
      });

      this.emit({ type: 'home.changed' });
      if (openUi) {
        this.emit({
          type: 'home.navigate',
          target: {
            destination: 'workbench',
            appId: targetAppId,
            profile: 'workbench-build',
          },
        });
      }

      return {
        ok: true,
        mode,
        app_id: targetAppId,
        workbench_name: workbenchName,
        run_id: buildRun.run_id,
        session_id: buildRun.session_id,
        status: buildRun.status,
        opened_ui: openUi,
      };
    }
    if (action === 'browser_work.open') {
      if (!this.isFeatureEnabled('delegate')) {
        return { ok: false, error: '当前账号暂未开放「代劳」灰度功能。' };
      }
      const tabId = typeof args.tab_id === 'string' && args.tab_id.trim() ? args.tab_id.trim() : undefined;
      const url = typeof args.url === 'string' && args.url.trim() ? args.url.trim() : undefined;
      if (tabId) {
        this.browserWorkspace.switchTab(tabId);
      } else if (url) {
        await this.browserWorkspace.navigate({ url });
      }
      this.emit({
        type: 'home.navigate',
        target: {
          destination: 'browser-work',
          ...(tabId ? { tabId } : {}),
        },
      });
      return { ok: true, destination: 'browser-work', ...(tabId ? { tab_id: tabId } : {}) };
    }
    if (action === 'workmate.rooms') {
      const q = typeof args.q === 'string' ? args.q : undefined;
      const [rooms, pendingReceipts] = await Promise.all([
        this.workmateListRooms(q ? { q } : undefined).catch(() => []),
        this.workmatePendingReceipts().catch(() => []),
      ]);
      return { rooms, pending_receipts: pendingReceipts };
    }
    if (action === 'workmate.room_detail') {
      const roomId = String(args.room_id ?? '').trim();
      if (!roomId) throw new Error('Missing room_id');
      const limit = Math.min(50, Math.max(1, typeof args.limit === 'number' ? args.limit : 20));
      const detail = await this.workmateGetRoom(roomId);
      return {
        room: detail.room,
        messages: detail.messages.slice(-limit),
      };
    }
    if (action === 'workmate.send_message') {
      const roomId = String(args.room_id ?? '').trim();
      const body = String(args.body ?? '').trim();
      if (!roomId || !body) throw new Error('Missing room_id or body');
      const mentionWbId =
        typeof args.mention_workbench_id === 'string' && args.mention_workbench_id.trim()
          ? args.mention_workbench_id.trim()
          : '';
      const mentionTitle =
        typeof args.mention_workbench_title === 'string' && args.mention_workbench_title.trim()
          ? args.mention_workbench_title.trim()
          : '工作台';
      const mentions = mentionWbId
        ? [{ kind: 'workbench' as const, id: mentionWbId, label: mentionTitle }]
        : undefined;
      return await this.workmateSendMessage(roomId, { body, ...(mentions ? { mentions } : {}) });
    }
    if (action === 'workmate.decide_receipt') {
      const receiptId = String(args.receipt_id ?? '').trim();
      const status = String(args.status ?? '').trim();
      if (!receiptId || !['accepted', 'deferred', 'rejected'].includes(status)) {
        throw new Error('Invalid receipt_id or status');
      }
      return await this.workmateDecideReceipt(receiptId, {
        status: status as 'accepted' | 'deferred' | 'rejected',
        ...(typeof args.note === 'string' ? { note: args.note } : {}),
      });
    }
    if (action === 'meeting.list') {
      const limit = Math.min(30, Math.max(1, typeof args.limit === 'number' ? args.limit : 10));
      const items = this.meetingManager.list().slice(0, limit);
      return {
        meetings: items.map((m) => ({
          id: m.id,
          title: m.title,
          status: m.status,
          created_at: m.created_at,
          ended_at: m.ended_at,
          summary_overview: m.summary?.overview ?? null,
          action_items_count: m.summary?.action_items?.length ?? 0,
        })),
      };
    }
    if (action === 'meeting.read') {
      const meetingId = String(args.meeting_id ?? '').trim();
      if (!meetingId) throw new Error('Missing meeting_id');
      const detail = this.meetingManager.get(meetingId);
      if (!detail) throw new Error(`未找到面聊记录：${meetingId}`);
      return {
        id: detail.meeting.id,
        title: detail.meeting.title,
        status: detail.meeting.status,
        created_at: detail.meeting.created_at,
        summary: detail.meeting.summary ?? null,
        segments: (detail.segments ?? []).slice(0, 80).map((s) => ({
          speaker: s.speaker_name || `发言人 ${s.speaker_index + 1}`,
          text: s.text,
        })),
      };
    }
    if (action === 'automation.list') {
      return {
        tasks: this.personalScheduler.listTasks(),
        recent_runs: this.personalScheduler.listRuns(undefined, 15),
      };
    }
    if (action === 'automation.create') {
      const playbookId = typeof args.playbook_id === 'string' ? args.playbook_id.trim() : '';
      const playbookConfig: import('../shared/home-contracts').PersonalAutomationPlaybookConfig | null = playbookId
        ? {
            playbook_id: playbookId,
            ...(typeof args.playbook_name === 'string' && args.playbook_name.trim()
              ? { playbook_name: args.playbook_name.trim() }
              : {}),
            ...(args.playbook_params && typeof args.playbook_params === 'object' && !Array.isArray(args.playbook_params)
              ? { params: args.playbook_params as Record<string, unknown> }
              : {}),
            ...(typeof args.target_workbench_id === 'string' && args.target_workbench_id.trim()
              ? { target_workbench_id: args.target_workbench_id.trim() }
              : {}),
            ...(typeof args.target_workbench_name === 'string' && args.target_workbench_name.trim()
              ? { target_workbench_name: args.target_workbench_name.trim() }
              : {}),
            ...(typeof args.target_collection === 'string' && args.target_collection.trim()
              ? { target_collection: args.target_collection.trim() }
              : {}),
            ...(args.column_map && typeof args.column_map === 'object' && !Array.isArray(args.column_map)
              ? { column_map: args.column_map as Record<string, string> }
              : {}),
            ...(Array.isArray(args.upsert_on)
              ? { upsert_on: args.upsert_on.map((v) => String(v).trim()).filter(Boolean) }
              : {}),
            ...(typeof args.notify_workbench_badge === 'boolean'
              ? { notify_workbench_badge: args.notify_workbench_badge }
              : {}),
            ...(args.report_mode === 'always' || args.report_mode === 'on_change'
              ? { report_mode: args.report_mode }
              : {}),
            ...(Array.isArray(args.alert_keywords)
              ? { alert_keywords: args.alert_keywords.map((v) => String(v).trim()).filter(Boolean) }
              : {}),
          }
        : null;
      return this.personalScheduler.createTask({
        title: String(args.title ?? ''),
        prompt: typeof args.prompt === 'string' ? args.prompt : '',
        kind: (args.kind === 'once' || args.kind === 'heartbeat' ? args.kind : 'cron') as import('../shared/home-contracts').PersonalAutomationKind,
        cron_expr: typeof args.cron_expr === 'string' ? args.cron_expr : null,
        run_at: typeof args.run_at === 'string' ? args.run_at : null,
        ...(playbookConfig ? { playbook_config: playbookConfig } : {}),
      });
    }
    if (action === 'automation.update') {
      const taskId = String(args.task_id ?? '').trim();
      if (!taskId) throw new Error('Missing task_id');
      const hasPlaybookUpdate =
        typeof args.playbook_id === 'string' ||
        args.playbook_id === null ||
        args.target_workbench_id !== undefined ||
        args.target_collection !== undefined ||
        args.report_mode !== undefined;
      const existingTask = hasPlaybookUpdate ? this.personalScheduler.getTask(taskId) : null;
      let nextPlaybookConfig: import('../shared/home-contracts').PersonalAutomationPlaybookConfig | null | undefined;
      if (hasPlaybookUpdate) {
        if (args.playbook_id === null || args.playbook_id === '') {
          nextPlaybookConfig = null;
        } else {
          const base = existingTask?.playbook_config ?? null;
          const nextPbId =
            typeof args.playbook_id === 'string' && args.playbook_id.trim()
              ? args.playbook_id.trim()
              : base?.playbook_id ?? '';
          nextPlaybookConfig = nextPbId
            ? {
                ...(base ?? {}),
                playbook_id: nextPbId,
                ...(typeof args.playbook_name === 'string' ? { playbook_name: args.playbook_name } : {}),
                ...(args.playbook_params && typeof args.playbook_params === 'object' && !Array.isArray(args.playbook_params)
                  ? { params: args.playbook_params as Record<string, unknown> }
                  : {}),
                ...(typeof args.target_workbench_id === 'string' ? { target_workbench_id: args.target_workbench_id } : {}),
                ...(typeof args.target_workbench_name === 'string'
                  ? { target_workbench_name: args.target_workbench_name }
                  : {}),
                ...(typeof args.target_collection === 'string' ? { target_collection: args.target_collection } : {}),
                ...(args.column_map && typeof args.column_map === 'object' && !Array.isArray(args.column_map)
                  ? { column_map: args.column_map as Record<string, string> }
                  : {}),
                ...(Array.isArray(args.upsert_on)
                  ? { upsert_on: args.upsert_on.map((v) => String(v).trim()).filter(Boolean) }
                  : {}),
                ...(typeof args.notify_workbench_badge === 'boolean'
                  ? { notify_workbench_badge: args.notify_workbench_badge }
                  : {}),
                ...(args.report_mode === 'always' || args.report_mode === 'on_change'
                  ? { report_mode: args.report_mode }
                  : {}),
                ...(Array.isArray(args.alert_keywords)
                  ? { alert_keywords: args.alert_keywords.map((v) => String(v).trim()).filter(Boolean) }
                  : {}),
              }
            : null;
        }
      }
      return this.personalScheduler.updateTask(taskId, {
        ...(typeof args.title === 'string' ? { title: args.title } : {}),
        ...(typeof args.prompt === 'string' ? { prompt: args.prompt } : {}),
        ...(typeof args.cron_expr === 'string' ? { cron_expr: args.cron_expr } : {}),
        ...(typeof args.run_at === 'string' ? { run_at: args.run_at } : {}),
        ...(typeof args.enabled === 'boolean' ? { enabled: args.enabled } : {}),
        ...(nextPlaybookConfig !== undefined ? { playbook_config: nextPlaybookConfig } : {}),
      });
    }
    if (action === 'automation.delete') {
      const taskId = String(args.task_id ?? '').trim();
      if (!taskId) throw new Error('Missing task_id');
      return this.personalScheduler.deleteTask(taskId);
    }
    if (action === 'proactive.get_policy') {
      return await this.homeProactiveState();
    }
    if (action === 'proactive.update_policy') {
      const patch: import('../shared/home-contracts').PersonalProactivePolicyPatch = {
        ...(typeof args.quiet_hours_enabled === 'boolean' ? { quiet_hours_enabled: args.quiet_hours_enabled } : {}),
        ...(typeof args.quiet_hours_start === 'string' ? { quiet_hours_start: args.quiet_hours_start } : {}),
        ...(typeof args.quiet_hours_end === 'string' ? { quiet_hours_end: args.quiet_hours_end } : {}),
        ...(typeof args.urgent_breaks_quiet_hours === 'boolean'
          ? { urgent_breaks_quiet_hours: args.urgent_breaks_quiet_hours }
          : {}),
        ...(typeof args.cooldown_minutes === 'number' ? { cooldown_minutes: args.cooldown_minutes } : {}),
        ...(typeof args.daily_push_cap === 'number' ? { daily_push_cap: args.daily_push_cap } : {}),
        ...(typeof args.morning_briefing_enabled === 'boolean'
          ? { morning_briefing_enabled: args.morning_briefing_enabled }
          : {}),
        ...(typeof args.morning_briefing_time === 'string' ? { morning_briefing_time: args.morning_briefing_time } : {}),
        ...(typeof args.morning_briefing_weekdays_only === 'boolean'
          ? { morning_briefing_weekdays_only: args.morning_briefing_weekdays_only }
          : {}),
        ...(Array.isArray(args.push_enabled_targets)
          ? { push_enabled_targets: args.push_enabled_targets.map((v) => String(v)) }
          : {}),
        ...(args.push_min_severity === 'urgent' ||
        args.push_min_severity === 'high' ||
        args.push_min_severity === 'normal'
          ? { push_min_severity: args.push_min_severity }
          : {}),
      };
      return await this.homeProactiveUpdatePolicy(patch);
    }
    if (action === 'history.recall') {
      const query = typeof args.query === 'string' ? args.query.trim().slice(0, 200) : '';
      const limit = Math.min(10, Math.max(1, typeof args.limit === 'number' ? Math.floor(args.limit) : 5));
      return await this.recallPersonalUnderwaterHistory(query, limit);
    }
    throw new Error(`Unsupported personal host action: ${action}`);
  }

  private async withWorkbenchConsultSlot<T>(work: () => Promise<T>): Promise<T> {
    const maxConcurrent = 4;
    const waiters = this.workbenchConsultWaiters;
    if (waiters && (this.activeWorkbenchConsults ?? 0) >= maxConcurrent) {
      await new Promise<void>((resolve) => {
        waiters.push(resolve);
      });
    }
    this.activeWorkbenchConsults = (this.activeWorkbenchConsults ?? 0) + 1;
    try {
      return await work();
    } finally {
      this.activeWorkbenchConsults = Math.max(0, (this.activeWorkbenchConsults ?? 1) - 1);
      const next = waiters?.shift();
      if (next) next();
    }
  }

  private async consultWorkbenchCopilot(
    appId: string,
    question: string,
  ): Promise<{
    app_id: string;
    workbench_name: string;
    answer: string;
    tools_used: string[];
    timed_out?: boolean;
  }> {
    return await this.withWorkbenchConsultSlot(async () => {
      const contextId = this.workbenchAssistantContextId(appId, 'workbench-copilot');
      const cwd = app.getPath('userData');
      const snap = (await this.workbenchCall({ type: 'snapshot' }).catch(() => null)) as {
        manifest?: { apps?: Array<{ id: string; name: string }> };
        apps?: Array<{ id: string; name: string }>;
      } | null;
      const apps = snap?.manifest?.apps ?? snap?.apps ?? [];
      const workbenchName = apps.find((a) => a.id === appId)?.name || appId;

      const opened = (await this.agentRuntime.call({
        type: 'sessions.open',
        owner_id: 'builtin.personal.consult',
        profile: 'workbench-copilot',
        context_id: contextId,
        create_new: true,
        cwd,
      })) as { context_id: string; session_id: string };

      const guidance = [
        `你正在作为「${workbenchName}」工作台的专属业务专家，响应个人助理「小黑」的后台只读调研委托。`,
        '请直接运用本工作台的业务口径、Authorized Data Catalog、workbench_query_dataset（含 joins / group_by / metrics）与只读云函数给出精准结论、核心数字与依据。',
        '请优先用 1–2 次聚焦聚合查询在 25 秒内给出高密度结论，避免逐条翻页扫描全表导致超时。',
        '后台委派模式下工作台前端页面未打开：禁止执行未获用户前台确认的写回/删除操作（若任务需要写入或修改数据，仅在结论中列出建议操作方案交由小黑向用户确认）。',
        '用简洁、结构化的中文汇报核心结论与关键依据，不要暴露内部技术表名或参数 ID。',
      ].join('\n');

      const submitted = (await this.agentRuntime.call({
        type: 'messages.submit',
        owner_id: 'builtin.personal.consult',
        profile: 'workbench-copilot',
        context_id: opened.context_id,
        session_id: opened.session_id,
        mode: 'task',
        text: question,
        append_system_prompt: guidance,
        organization_id: this.activeOrganizationId ?? null,
        cwd,
      })) as { run_id: string; status: string };

      let cursor = 0;
      let collected = '';
      let lastStatus = submitted.status;
      const toolsUsed = new Set<string>();
      const deadline = Date.now() + 35_000;
      while (Date.now() < deadline && !this.stopping) {
        const polled = (await this.agentRuntime.call({
          type: 'runs.events',
          owner_id: 'builtin.personal.consult',
          run_id: submitted.run_id,
          after: cursor,
          wait_ms: 2_500,
        })) as {
          run: import('../shared/agent-runtime').BuiltinAgentRunState;
          events: import('../shared/agent-runtime').BuiltinAgentRunEvent[];
          next_cursor: number;
        };
        cursor = polled.next_cursor;
        lastStatus = polled.run.status;
        for (const ev of polled.events) {
          const payload = ev.payload ?? {};
          if (ev.type === 'tool.started' && typeof payload.tool_name === 'string' && payload.tool_name) {
            toolsUsed.add(payload.tool_name);
          } else if (ev.type === 'assistant.delta' && typeof payload.delta === 'string') {
            collected += payload.delta;
          } else if (ev.type === 'assistant.message' && typeof payload.text === 'string' && payload.text.trim()) {
            collected = payload.text;
          }
        }
        if (polled.run.status !== 'running') {
          if (polled.run.status === 'failed') {
            throw new Error(polled.run.error || `委派「${workbenchName}」业务助手执行失败。`);
          }
          break;
        }
      }

      const timedOut = lastStatus === 'running';
      if (timedOut) {
        await this.agentRuntime
          .call({
            type: 'runs.cancel',
            owner_id: 'builtin.personal.consult',
            run_id: submitted.run_id,
          })
          .catch(() => undefined);
      }

      if (!collected.trim()) {
        const history = (await this.agentRuntime.call({
          type: 'sessions.get',
          owner_id: 'builtin.personal.consult',
          context_id: opened.context_id,
          session_id: opened.session_id,
        })) as { messages?: Array<{ role: string; text?: string }> };
        const lastAssistant = [...(history.messages ?? [])].reverse().find((m) => m.role === 'assistant');
        if (lastAssistant?.text) collected = lastAssistant.text;
      }

      const trimmed = collected.trim();
      const answer = timedOut
        ? trimmed
          ? `${trimmed}\n\n（注：「${workbenchName}」深度核查超时，以上为已采集的阶段性结果，如需明细可稍后单独深查。）`
          : `「${workbenchName}」在 35 秒内尚未返回完整结果，已自动熔断跳过以避免阻塞整体简报，可稍后单独深查。`
        : trimmed || `未能从「${workbenchName}」业务助手获取到有效分析结论。`;

      return {
        app_id: appId,
        workbench_name: workbenchName,
        answer,
        tools_used: [...toolsUsed],
        ...(timedOut ? { timed_out: true } : {}),
      };
    });
  }

  private async maybeAutoConsolidateMemory(force = false): Promise<void> {
    // 0-token local reflection is inexpensive; 10-minute cooldown lets recurring focus insights
    // surface organically within the same work session without repeated disk scans.
    const cooldownMs = 10 * 60 * 1000;
    const nowMs = Date.now();
    if (!force && nowMs - this.lastAutoConsolidateAt < cooldownMs) return;
    this.lastAutoConsolidateAt = nowMs;
    try {
      const res = await this.homeConsolidateMemory();
      if (res.proposed_count > 0) {
        this.emit({ type: 'home.changed' });
      }
    } catch {
      // Never surface background memory consolidation errors
    }
  }

  private handlePersonalRunEvent(
    runId: string,
    event: import('../shared/agent-runtime').BuiltinAgentRunEvent,
  ): void {
    const entry = this.pendingPersonalEpisodes.get(runId);
    if (!entry) return;
    const payload = event.payload ?? {};
    if (event.type === 'tool.started' && typeof payload.tool_name === 'string' && payload.tool_name) {
      entry.toolNames.add(payload.tool_name);
    } else if (event.type === 'assistant.delta' && typeof payload.delta === 'string') {
      entry.reply += payload.delta;
    } else if (event.type === 'assistant.message' && typeof payload.text === 'string' && payload.text.trim()) {
      entry.reply = payload.text;
    }
  }

  private getModelCatalogCoordinator(): ModelCatalogCoordinator {
    if (!this.modelCatalogCoordinator) {
      this.modelCatalogCoordinator = new ModelCatalogCoordinator();
    }
    return this.modelCatalogCoordinator;
  }

  private async refreshModelCatalog(): Promise<void> {
    if (!this.user) return;
    if (this.agentRuntime && typeof this.agentRuntime.call === 'function') {
      await this.agentRuntime.call({ type: 'models.list' }).catch(() => undefined);
    }
    this.emit?.({ type: 'org.models.changed' });
  }

  async agentSettingsSnapshot(options?: {
    forceRefresh?: boolean;
  }): Promise<import('../shared/agent-runtime').BuiltinAgentSettingsSnapshot> {
    const snapshot = (await this.callBuiltinAgent({
      type: 'settings.snapshot',
      ...(options?.forceRefresh ? { force_refresh: true } : {}),
    })) as import('../shared/agent-runtime').BuiltinAgentSettingsSnapshot;
    const entries = snapshot?.memory?.entries;
    if (!Array.isArray(entries) || entries.length === 0) return snapshot;

    const contextId = `${this.workbenchAssistantScopePrefix()}personal:home`;
    const candidates = entries.filter((entry) => {
      if (entry.layer !== 'recent' || !entry.source?.session_id) return false;
      if (this.hydratedMemoryAttachmentIds.has(`${contextId}:${entry.id}`)) return false;
      const hasLegacyTag = /\[附件[：:]/.test(entry.content);
      const hasIncompleteAttachment = Boolean(
        entry.attachments?.some(
          (att) =>
            (att.kind === 'image' && !att.thumbnail_data_url) ||
            (att.kind === 'file' &&
              !att.text_preview &&
              (!att.local_path || isTextPreviewableFile(att.name, att.mime_type))),
        ),
      );
      return (!entry.attachments && hasLegacyTag) || hasIncompleteAttachment;
    });
    if (candidates.length === 0) return snapshot;

    let currentMemory = snapshot.memory;

    for (const entry of candidates.slice(0, 6)) {
      this.hydratedMemoryAttachmentIds.add(`${contextId}:${entry.id}`);
      const sessionId = entry.source?.session_id;
      if (!sessionId) continue;
      try {
        const detail = (await this.agentRuntime
          .call({
            type: 'sessions.get',
            owner_id: 'builtin.personal',
            context_id: contextId,
            session_id: sessionId,
          })
          .catch(() => null)) as {
          messages?: Array<Pick<import('../shared/agent-runtime').BuiltinAgentSessionMessage, 'role' | 'text' | 'images'>>;
        } | null;
        if (!detail?.messages?.length) continue;
        const hydrated = extractMemoryAttachmentsFromSessionMessages(
          detail.messages,
          entry.content,
          entry.attachments,
          (mimeType, data) => this.createMemoryImageThumbnail(mimeType, data),
          (filePath, name, mimeType) => this.readMemoryLocalTextPreview(filePath, name, mimeType),
        );
        if (hydrated.length === 0) continue;
        const changed = JSON.stringify(hydrated) !== JSON.stringify(entry.attachments ?? []);
        if (!changed) continue;
        currentMemory = (await this.callBuiltinAgent({
          type: 'memory.upsert',
          id: entry.id,
          expected_revision: currentMemory.revision,
          content: entry.content,
          attachments: hydrated,
        })) as import('../shared/agent-runtime').BuiltinAgentMemoryView;
      } catch {
        // Non-fatal: keep existing entry view if session backfill fails
      }
    }

    return {
      ...snapshot,
      memory: currentMemory,
    };
  }

  private readMemoryLocalTextPreview(filePath: string, name: string, mimeType?: string): string | undefined {
    if (!filePath || !isTextPreviewableFile(name, mimeType)) return undefined;
    const MAX_READ_BYTES = 8192;
    let fd: number | null = null;
    try {
      fd = openSync(filePath, 'r');
      const buffer = Buffer.allocUnsafe(MAX_READ_BYTES);
      const bytesRead = readSync(fd, buffer, 0, MAX_READ_BYTES, 0);
      if (bytesRead <= 0) return undefined;
      const slice = buffer.subarray(0, bytesRead);
      // Skip binary files containing NUL bytes
      if (slice.includes(0)) return undefined;
      const text = slice.toString('utf8').trim();
      return text || undefined;
    } catch {
      return undefined;
    } finally {
      if (fd !== null) {
        try {
          closeSync(fd);
        } catch {
          // Ignore close failure
        }
      }
    }
  }

  private createMemoryImageThumbnail(mimeType: string, base64Data: string): string | undefined {
    const MAX_LONG_EDGE = 640;
    const MAX_DATA_URL_CHARS = 90_000;
    try {
      const raw = Buffer.from(base64Data, 'base64');
      if (raw.length === 0) return undefined;
      if (typeof nativeImage?.createFromBuffer === 'function') {
        const img = nativeImage.createFromBuffer(raw);
        if (!img.isEmpty()) {
          const size = img.getSize();
          const maxSide = Math.max(size.width, size.height);
          const resized =
            maxSide > MAX_LONG_EDGE
              ? size.width >= size.height
                ? img.resize({ width: MAX_LONG_EDGE, quality: 'good' })
                : img.resize({ height: MAX_LONG_EDGE, quality: 'good' })
              : img;
          for (const quality of [76, 62, 48]) {
            const url = `data:image/jpeg;base64,${resized.toJPEG(quality).toString('base64')}`;
            if (url.length <= MAX_DATA_URL_CHARS) return url;
          }
          const small =
            size.width >= size.height
              ? img.resize({ width: 320, quality: 'good' })
              : img.resize({ height: 320, quality: 'good' });
          const smallUrl = `data:image/jpeg;base64,${small.toJPEG(64).toString('base64')}`;
          if (smallUrl.length <= MAX_DATA_URL_CHARS) return smallUrl;
        }
      }
      if (/^image\/(?:png|jpeg|webp|gif)$/i.test(mimeType)) {
        const url = `data:${mimeType.toLowerCase()};base64,${base64Data}`;
        if (url.length <= MAX_DATA_URL_CHARS) return url;
      }
    } catch {
      // Never block episode capture if thumbnail generation fails
    }
    return undefined;
  }

  private handlePersonalRunSettled(run: import('../shared/agent-runtime').BuiltinAgentRunState): void {
    const entry = this.pendingPersonalEpisodes.get(run.run_id);
    if (!entry) return;
    // Keep tracking while waiting for an interactive ask_user answer so resumed_run_id inherits it
    if (run.pending_question) return;
    this.pendingPersonalEpisodes.delete(run.run_id);
    if (run.status !== 'completed') return;
    void this.recordPersonalRecentEpisode({
      sessionId: entry.sessionId,
      organizationId: entry.organizationId,
      runId: run.run_id,
      prompt: entry.prompt,
      reply: entry.reply,
      toolNames: [...entry.toolNames],
      ...(entry.attachments && entry.attachments.length > 0 ? { attachments: entry.attachments } : {}),
      patternKey: `personal.episode:${entry.sessionId}`,
    });
  }

  private async recordPersonalRecentEpisode(input: {
    sessionId?: string;
    organizationId?: string | null;
    runId?: string;
    prompt: string;
    reply: string;
    toolNames?: readonly string[];
    attachments?: BuiltinAgentMemoryAttachment[];
    patternKey: string;
  }): Promise<void> {
    try {
      const episodeOrgId =
        input.organizationId !== undefined ? input.organizationId : (this.activeOrganizationId ?? null);
      let replyText = input.reply.trim();
      if (!replyText && input.sessionId) {
        const contextId = `${this.workbenchAssistantScopePrefix()}personal:home`;
        const detail = (await this.agentRuntime
          .call({
            type: 'sessions.get',
            owner_id: 'builtin.personal',
            context_id: contextId,
            session_id: input.sessionId,
          })
          .catch(() => null)) as { messages?: Array<{ role?: string; text?: string }> } | null;
        const lastAssistant = [...(detail?.messages ?? [])].reverse().find((m) => m.role === 'assistant');
        if (lastAssistant?.text) replyText = lastAssistant.text.trim();
      }
      const digest = buildPersonalEpisodeDigest({
        prompt: input.prompt,
        reply: replyText,
        toolNames: input.toolNames,
        ...(input.attachments && input.attachments.length > 0
          ? { attachmentNames: input.attachments.map((item) => item.name) }
          : {}),
      });
      if (!digest) return;
      await this.callBuiltinAgent({
        type: 'memory.upsert',
        content: digest,
        category: 'fact',
        layer: 'recent',
        status: 'confirmed',
        organization_id: episodeOrgId,
        ...(input.attachments && input.attachments.length > 0 ? { attachments: input.attachments } : {}),
        source: {
          kind: 'conversation',
          ...(input.sessionId ? { session_id: input.sessionId } : {}),
          ...(input.runId ? { run_id: input.runId } : {}),
          pattern_key: input.patternKey,
        },
      });
      void this.maybeAutoConsolidateMemory();
    } catch {
      // Never fail user interaction if background recent memory persistence fails
    }
  }

  private async recallPersonalUnderwaterHistory(
    query: string,
    limit: number,
  ): Promise<{
    query: string;
    matches: Array<{
      source: 'home' | 'automation';
      context_id: string;
      session_id: string;
      title: string;
      modified_at: string;
      snippet: string;
      excerpts: Array<{ role: string; text: string }>;
    }>;
  }> {
    const scopePrefix = this.workbenchAssistantScopePrefix();
    const homeContextId = `${scopePrefix}personal:home`;
    const autoPrefix = `${scopePrefix}personal-auto:`;

    const allContexts = (await this.agentRuntime
      .call({ type: 'contexts.list', owner_id: 'builtin.personal' })
      .catch(() => [])) as Array<{ context_id?: string }>;
    const candidateContexts = new Set<string>([homeContextId]);
    for (const ctx of Array.isArray(allContexts) ? allContexts : []) {
      const cid = typeof ctx?.context_id === 'string' ? ctx.context_id : '';
      if (cid === homeContextId || cid.startsWith(autoPrefix)) {
        candidateContexts.add(cid);
      }
    }

    type CandidateMatch = {
      source: 'home' | 'automation';
      context_id: string;
      session_id: string;
      title: string;
      modified_at: string;
      snippet: string;
    };

    const hits: CandidateMatch[] = [];
    if (query) {
      const searchResults = await Promise.all(
        [...candidateContexts].map(async (contextId) => {
          const res = (await this.agentRuntime
            .call({
              type: 'sessions.search',
              owner_id: 'builtin.personal',
              context_id: contextId,
              query,
            })
            .catch(() => ({ results: [] }))) as {
            results?: Array<{ id: string; title: string; modified_at: string; snippet: string }>;
          };
          const source: 'home' | 'automation' = contextId === homeContextId ? 'home' : 'automation';
          return (res.results ?? []).map((item) => ({
            source,
            context_id: contextId,
            session_id: item.id,
            title: item.title,
            modified_at: item.modified_at,
            snippet: item.snippet,
          }));
        }),
      );
      for (const batch of searchResults) {
        hits.push(...batch);
      }
    } else {
      const listResults = await Promise.all(
        [...candidateContexts].map(async (contextId) => {
          const res = (await this.agentRuntime
            .call({
              type: 'sessions.list',
              owner_id: 'builtin.personal',
              context_id: contextId,
            })
            .catch(() => ({ sessions: [] }))) as {
            sessions?: Array<{ id: string; title: string; updated_at?: string; message_count?: number }>;
          };
          const source: 'home' | 'automation' = contextId === homeContextId ? 'home' : 'automation';
          return (res.sessions ?? [])
            .filter((s) => (s.message_count ?? 0) >= 2)
            .map((item) => ({
              source,
              context_id: contextId,
              session_id: item.id,
              title: item.title || (source === 'automation' ? '定时巡检' : '历史对话'),
              modified_at: item.updated_at || '',
              snippet: item.title || '',
            }));
        }),
      );
      for (const batch of listResults) {
        hits.push(...batch);
      }
      hits.sort((a, b) => Date.parse(b.modified_at) - Date.parse(a.modified_at));
    }

    const topHits = hits.slice(0, limit);
    const enriched = await Promise.all(
      topHits.map(async (hit, idx) => {
        if (idx >= 3) {
          return { ...hit, excerpts: [] as Array<{ role: string; text: string }> };
        }
        const detail = (await this.agentRuntime
          .call({
            type: 'sessions.get',
            owner_id: 'builtin.personal',
            context_id: hit.context_id,
            session_id: hit.session_id,
          })
          .catch(() => null)) as {
          messages?: Array<{ role?: string; text?: string }>;
        } | null;
        const excerpts = (detail?.messages ?? [])
          .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
          .slice(-6)
          .map((m) => ({
            role: m.role!,
            text: m.text!.trim().slice(0, 500),
          }));
        return { ...hit, excerpts };
      }),
    );

    return { query, matches: enriched };
  }

  private async resolveWorkbenchBundledPlaybookYaml(
    requestedId: string,
    preferredAppId?: string,
  ): Promise<string> {
    const rest = requestedId.slice('workbench:'.length);
    const colonIdx = rest.indexOf(':');
    const targetAppId = colonIdx > 0 ? rest.slice(0, colonIdx).trim() : (preferredAppId?.trim() || '');
    const slug = (colonIdx > 0 ? rest.slice(colonIdx + 1) : rest).trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(slug)) {
      throw new Error(`无效的工作台随包剧本标识「${requestedId}」。`);
    }
    const tryReadPlaybook = async (candidateAppId: string): Promise<string | null> => {
      if (!candidateAppId) return null;
      for (const ext of ['yaml', 'yml']) {
        try {
          const res = (await this.workbenchCall({
            type: 'app.read_file',
            appId: candidateAppId,
            path: `playbooks/${slug}.${ext}`,
            source: 'auto',
            startLine: 1,
            endLine: 600,
          })) as { content?: string; lines?: string[] };
          const yamlText = Array.isArray(res?.lines)
            ? res.lines.join('\n')
            : typeof res?.content === 'string'
              ? res.content
              : '';
          if (yamlText.trim()) {
            return yamlText;
          }
        } catch {
          // Try next extension or fallback app
        }
      }
      return null;
    };
    let resolvedYaml = await tryReadPlaybook(targetAppId);
    if (!resolvedYaml && colonIdx < 0) {
      const snap = (await this.workbenchCall({ type: 'snapshot' }).catch(() => null)) as {
        manifest?: { apps?: Array<{ id?: string }> };
        apps?: Array<{ id?: string }>;
      } | null;
      const allApps = (snap?.manifest?.apps ?? snap?.apps ?? [])
        .map((a) => (typeof a?.id === 'string' ? a.id.trim() : ''))
        .filter((id) => Boolean(id) && id !== targetAppId)
        .slice(0, 32);
      for (const otherAppId of allApps) {
        resolvedYaml = await tryReadPlaybook(otherAppId);
        if (resolvedYaml) break;
      }
    }
    if (!resolvedYaml) {
      throw new Error(
        `未找到工作台随包剧本「${requestedId}」（请确认 playbooks/${slug}.yaml 是否存在于工作台源码中）。`,
      );
    }
    return resolvedYaml;
  }

  private async executePlaybookScheduledTask(
    task: import('../shared/home-contracts').PersonalAutomationTask,
    config: import('../shared/home-contracts').PersonalAutomationPlaybookConfig,
  ): Promise<PersonalTaskExecutionResult> {
    this.syncBrowserWorkScope();
    const requestedId = config.playbook_id.trim();
    const runInput: Parameters<BrowserWorkspaceManager['runPlaybook']>[0] = {
      params: config.params,
      silentBackground: true,
      onLoginRequired: 'fail',
    };
    if (requestedId.startsWith('workbench:')) {
      runInput.yaml = await this.resolveWorkbenchBundledPlaybookYaml(
        requestedId,
        config.target_workbench_id,
      );
      runInput.playbookId = requestedId;
    } else {
      runInput.playbookId = requestedId;
    }

    const runResult = await this.browserWorkspace.runPlaybook(runInput);
    const payload = extractPlaybookPatrolPayload(runResult, config);
    const previousFingerprint = this.personalScheduler.getTaskDataFingerprint(task.id);

    let rowsWritten = 0;
    let writeError: string | null = null;
    const targetWbId = config.target_workbench_id?.trim() || '';
    const targetCollection = config.target_collection?.trim() || '';

    if (runResult.ok && targetWbId && targetCollection && payload.rows.length > 0) {
      try {
        await this.workbenchCall({
          type: 'edge.command',
          appId: targetWbId,
          command: {
            type: 'items.upsert_many',
            collection: targetCollection,
            items: payload.rows,
            ...(config.upsert_on?.length ? { upsert_on: config.upsert_on } : {}),
          },
        });
        rowsWritten = payload.rows.length;
      } catch (err) {
        writeError = err instanceof Error ? err.message : String(err);
      }
    }

    const outcome = buildPlaybookPatrolOutcome({
      task,
      config,
      runResult,
      payload,
      rowsWritten,
      writeError,
      previousFingerprint,
    });

    if (outcome.badge) {
      const updatedAt = new Date().toISOString();
      this.workbenchSidebarBadgesByAppId.set(outcome.badge.appId, {
        count: outcome.badge.count,
        dot: outcome.badge.dot,
        tone: outcome.badge.tone,
        updated_at: updatedAt,
      });
      this.emit({
        type: 'workbench.local_badge.changed',
        appId: outcome.badge.appId,
        badge: {
          count: outcome.badge.count,
          dot: outcome.badge.dot,
          tone: outcome.badge.tone,
          autoClearOnFocus: true,
          updatedAt,
        },
      });
    }

    return {
      text: outcome.text,
      ...(outcome.severity ? { severity: outcome.severity } : {}),
      ...(outcome.workbench_id ? { workbench_id: outcome.workbench_id } : {}),
      ...(outcome.workbench_name ? { workbench_name: outcome.workbench_name } : {}),
      ...(outcome.source_label ? { source_label: outcome.source_label } : {}),
      ...(outcome.deep_link ? { deep_link: outcome.deep_link } : {}),
      ...(outcome.actions ? { actions: outcome.actions } : {}),
      ...(runResult.ok && outcome.dataFingerprint ? { data_fingerprint: outcome.dataFingerprint } : {}),
    };
  }

  private async executePersonalScheduledTask(
    task: import('../shared/home-contracts').PersonalAutomationTask,
    context?: PersonalTaskRunContext,
  ): Promise<PersonalTaskExecutionResult> {
    if (task.playbook_config?.playbook_id) {
      return await this.executePlaybookScheduledTask(task, task.playbook_config);
    }
    const contextId = `${this.workbenchAssistantScopePrefix()}personal-auto:${task.id}`;
    const cwd = app.getPath('userData');
    const opened = (await this.agentRuntime.call({
      type: 'sessions.open',
      owner_id: 'builtin.personal',
      profile: 'personal',
      context_id: contextId,
      create_new: true,
      cwd,
    })) as { context_id: string; session_id: string };

    const extraPrompt = await this.buildPersonalContextPrompt(
      [
        `当前正在后台自动执行用户配置的个人定时任务：「${task.title}」（类型：${task.kind}）。`,
        ...(context?.delayedFrom ? [`本次为设备恢复在线后的延迟补执行（原定触发时间：${context.delayedFrom}）。`] : []),
        '后台无人值守模式仅允许只读探查与分析，禁止调用需要用户确认的发送搭子消息、批复回执或删除任务等写操作；如判断需要对外通知或行动，请在输出简报中写出具体建议等待用户拍板。',
        '如果巡检后确实没有任何异常、逾期或值得打扰用户的新信息，请仅回复 HEARTBEAT_OK。',
        '如果有需要用户知晓或处理的事项，请用简洁清晰的 Markdown 输出核心结论与具体单据/行动建议。',
      ].join('\n'),
    );

    const taskOrgId = this.activeOrganizationId ?? null;
    const submitted = (await this.agentRuntime.call({
      type: 'messages.submit',
      owner_id: 'builtin.personal',
      profile: 'personal',
      context_id: opened.context_id,
      session_id: opened.session_id,
      mode: 'task',
      text: task.prompt,
      append_system_prompt: extraPrompt,
      organization_id: taskOrgId,
      cwd,
    })) as { run_id: string; status: string };

    let cursor = 0;
    let collected = '';
    let lastStatus = submitted.status;
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      const polled = (await this.agentRuntime.call({
        type: 'runs.events',
        owner_id: 'builtin.personal',
        run_id: submitted.run_id,
        after: cursor,
        wait_ms: 4_000,
      })) as {
        run: import('../shared/agent-runtime').BuiltinAgentRunState;
        events: import('../shared/agent-runtime').BuiltinAgentRunEvent[];
        next_cursor: number;
      };
      cursor = polled.next_cursor;
      lastStatus = polled.run.status;
      for (const ev of polled.events) {
        const payload = ev.payload ?? {};
        if (ev.type === 'assistant.delta' && typeof payload.delta === 'string') {
          collected += payload.delta;
        } else if (ev.type === 'assistant.message' && typeof payload.text === 'string' && payload.text.trim()) {
          collected = payload.text;
        }
      }
      if (polled.run.status !== 'running') {
        if (polled.run.status === 'failed') {
          throw new Error(polled.run.error || '定时任务执行失败。');
        }
        break;
      }
    }

    if (lastStatus === 'running') {
      await this.agentRuntime
        .call({
          type: 'runs.cancel',
          owner_id: 'builtin.personal',
          run_id: submitted.run_id,
        })
        .catch(() => undefined);
    }

    if (!collected.trim()) {
      const history = (await this.agentRuntime.call({
        type: 'sessions.get',
        owner_id: 'builtin.personal',
        context_id: opened.context_id,
        session_id: opened.session_id,
      })) as { messages?: Array<{ role: string; text?: string }> };
      const lastAssistant = [...(history.messages ?? [])].reverse().find((m) => m.role === 'assistant');
      if (lastAssistant?.text) collected = lastAssistant.text;
    }

    const finalText = collected.trim() || 'HEARTBEAT_OK';
    if (finalText !== 'HEARTBEAT_OK') {
      void this.recordPersonalRecentEpisode({
        sessionId: opened.session_id,
        organizationId: taskOrgId,
        runId: submitted.run_id,
        prompt: `定时巡检「${task.title}」`,
        reply: finalText,
        toolNames: ['personal_list_automations'],
        patternKey: `personal.auto:${task.id}`,
      });
    }
    return { text: finalText };
  }

  async homePersonalRun(input: {
    prompt: string;
    sessionId?: string;
    model?: string;
    thinking?: string;
    attachments?: import('../shared/contracts').WorkbenchBuildAttachment[];
  }) {
    const contextId = `${this.workbenchAssistantScopePrefix()}personal:home`;
    const cwd = app.getPath('userData');
    const attachments = Array.isArray(input.attachments) && input.attachments.length > 0 ? input.attachments : undefined;
    const rawPrompt = input.prompt.trim();
    const effectivePrompt =
      rawPrompt ||
      (attachments && attachments.length > 1
        ? '请帮我查看并提炼这几份附件的核心要点与需要注意的地方。'
        : '请帮我查看并提炼这份附件的核心要点与需要注意的地方。');
    const [opened, extraSystemPrompt] = await Promise.all([
      this.agentRuntime.call({
        type: 'sessions.open',
        owner_id: 'builtin.personal',
        profile: 'personal',
        context_id: contextId,
        ...(input.sessionId ? { session_id: input.sessionId } : { create_new: true }),
        cwd,
      }) as Promise<{ context_id: string; session_id: string }>,
      this.buildPersonalContextPrompt(),
    ]);

    const runOrgId = this.activeOrganizationId ?? null;
    const result = (await this.agentRuntime.call({
      type: 'messages.submit',
      owner_id: 'builtin.personal',
      profile: 'personal',
      context_id: opened.context_id,
      session_id: opened.session_id,
      text: effectivePrompt,
      ...(input.model ? { model: input.model } : {}),
      ...(input.thinking ? { thinking: input.thinking } : {}),
      ...(attachments ? { attachments } : {}),
      ...(extraSystemPrompt ? { append_system_prompt: extraSystemPrompt } : {}),
      auth_id: this.workbenchApprovalAuthId,
      approval_mode:
        typeof this.store.agentApprovalMode === 'function'
          ? this.store.agentApprovalMode()
          : ('request_approval' as const),
      organization_id: runOrgId,
      cwd,
    })) as {
      run_id: string;
      session_id: string;
      status: import('../shared/agent-runtime').BuiltinAgentRunState['status'];
    };

    if (result.status === 'running') {
      this.activeAgentRuns.add(result.run_id);
      this.syncPreventSystemSleep();
    }
    const memoryAttachments = buildMemoryAttachments(
      attachments,
      (mimeType, data) => this.createMemoryImageThumbnail(mimeType, data),
      (filePath, name, mimeType) => this.readMemoryLocalTextPreview(filePath, name, mimeType),
    );
    this.pendingPersonalEpisodes.set(result.run_id, {
      sessionId: opened.session_id,
      organizationId: runOrgId,
      prompt: effectivePrompt,
      toolNames: new Set(),
      reply: '',
      ...(memoryAttachments.length > 0 ? { attachments: memoryAttachments } : {}),
    });
    return result;
  }

  async homePersonalPoll(input: { runId: string; after?: number; waitMs?: number }) {
    const polled = (await this.agentRuntime.call({
      type: 'runs.events',
      owner_id: 'builtin.personal',
      run_id: input.runId,
      ...(input.after !== undefined ? { after: input.after } : {}),
      ...(input.waitMs !== undefined ? { wait_ms: input.waitMs } : {}),
    })) as {
      run: import('../shared/agent-runtime').BuiltinAgentRunState;
      events: import('../shared/agent-runtime').BuiltinAgentRunEvent[];
      next_cursor: number;
    };
    if (polled.run.status === 'running') this.activeAgentRuns.add(polled.run.run_id);
    else this.activeAgentRuns.delete(polled.run.run_id);
    this.syncPreventSystemSleep();
    return polled;
  }

  async homePersonalCancel(runId: string) {
    this.pendingPersonalEpisodes.delete(runId);
    const cancelled = (await this.agentRuntime.call({
      type: 'runs.cancel',
      owner_id: 'builtin.personal',
      run_id: runId,
    })) as import('../shared/agent-runtime').BuiltinAgentRunState;
    if (cancelled.status !== 'running') this.activeAgentRuns.delete(runId);
    this.syncPreventSystemSleep();
    return cancelled;
  }

  async homePersonalSession(sessionId: string): Promise<{
    session_id: string;
    prompt: string;
    reply: string;
  } | null> {
    const cleanId = sessionId.trim();
    if (!cleanId) return null;
    const scopePrefix = this.workbenchAssistantScopePrefix();
    const homeContextId = `${scopePrefix}personal:home`;
    const candidateContexts = [homeContextId];

    const tryRead = async (contextId: string) => {
      const detail = (await this.agentRuntime
        .call({
          type: 'sessions.get',
          owner_id: 'builtin.personal',
          context_id: contextId,
          session_id: cleanId,
        })
        .catch(() => null)) as {
        messages?: Array<{ role?: string; text?: string }>;
      } | null;
      const msgs = detail?.messages ?? [];
      if (!msgs.length) return null;
      const lastAssistant = [...msgs]
        .reverse()
        .find((m) => m.role === 'assistant' && typeof m.text === 'string' && m.text.trim());
      if (!lastAssistant?.text) return null;
      const lastUser = [...msgs]
        .reverse()
        .find((m) => m.role === 'user' && typeof m.text === 'string' && m.text.trim());
      return {
        session_id: cleanId,
        prompt: (lastUser?.text ?? '').trim(),
        reply: lastAssistant.text.trim(),
      };
    };

    const primary = await tryRead(candidateContexts[0]!);
    if (primary) return primary;

    const autoPrefix = `${scopePrefix}personal-auto:`;
    const allContexts = (await this.agentRuntime
      .call({ type: 'contexts.list', owner_id: 'builtin.personal' })
      .catch(() => [])) as Array<{ context_id?: string }>;
    for (const ctx of Array.isArray(allContexts) ? allContexts : []) {
      const cid = typeof ctx?.context_id === 'string' ? ctx.context_id : '';
      if (!cid.startsWith(autoPrefix)) continue;
      const found = await tryRead(cid);
      if (found) return found;
    }
    return null;
  }

  async homePersonalAnswerQuestion(input: {
    runId: string;
    questionId: string;
    answers: import('../shared/agent-runtime').BuiltinAgentQuestionResponseItem[];
    skipped?: boolean;
    model?: string;
    thinking?: string;
  }) {
    const previousEpisode = this.pendingPersonalEpisodes.get(input.runId);
    const res = (await this.agentRuntime.call({
      type: 'runs.answer_question',
      owner_id: 'builtin.personal',
      run_id: input.runId,
      question_id: input.questionId,
      answers: input.answers,
      auth_id: this.workbenchApprovalAuthId,
      approval_mode:
        typeof this.store.agentApprovalMode === 'function'
          ? this.store.agentApprovalMode()
          : ('request_approval' as const),
      ...(input.skipped ? { skipped: true } : {}),
      ...(input.model ? { model: input.model } : {}),
      ...(input.thinking ? { thinking: input.thinking } : {}),
      organization_id: previousEpisode?.organizationId ?? this.activeOrganizationId ?? null,
    })) as { ok: true; resumed_run_id?: string };
    if (previousEpisode && res.resumed_run_id) {
      this.pendingPersonalEpisodes.delete(input.runId);
      this.pendingPersonalEpisodes.set(res.resumed_run_id, {
        sessionId: previousEpisode.sessionId,
        organizationId: previousEpisode.organizationId,
        prompt: previousEpisode.prompt,
        toolNames: new Set(previousEpisode.toolNames),
        reply: '',
        ...(previousEpisode.attachments ? { attachments: previousEpisode.attachments } : {}),
      });
    }
    return res;
  }

  async homePersonalResolveApproval(input: {
    runId: string;
    approvalId: string;
    allowed: boolean;
    allowForRun?: boolean;
    feedback?: string;
  }): Promise<{ ok: true }> {
    return (await this.agentRuntime.call({
      type: 'runs.respond_approval',
      owner_id: 'builtin.personal',
      run_id: input.runId,
      approval_id: input.approvalId,
      auth_id: this.workbenchApprovalAuthId,
      allowed: input.allowed,
      ...(input.allowForRun !== undefined ? { allow_for_run: input.allowForRun } : {}),
      ...(input.feedback !== undefined ? { feedback: input.feedback } : {}),
    })) as { ok: true };
  }

  async homePersonalSpeak(input: {
    streamId?: string;
    text: string;
    voice?: string;
  }): Promise<{ streamId: string; spokenText: string }> {
    return await this.personalSpeech.speak(input);
  }

  async homePersonalSpeakEnqueue(input: {
    streamId: string;
    text: string;
    voice?: string;
  }): Promise<{ streamId: string; seq: number; queuedText: string }> {
    return await this.personalSpeech.enqueue(input);
  }

  async homePersonalSpeakFinish(streamId: string): Promise<{ ok: true }> {
    return await this.personalSpeech.finish(streamId);
  }

  async homePersonalSpeakStop(streamId?: string): Promise<{ ok: true }> {
    await this.personalSpeech.stop(streamId);
    return { ok: true };
  }

  async homeAutomationsList() {
    this.syncBrowserWorkScope();
    const tasks = this.personalScheduler.listTasks();
    const runs = this.personalScheduler.listRuns(undefined, 20);
    const availablePlaybooks: import('../shared/home-contracts').HomeAutomationPlaybookOption[] =
      this.browserWorkspace.listPlaybooks().map((pb) => ({
        id: pb.id,
        name: pb.name,
        source: 'personal' as const,
        site_origin: pb.site_origin,
        inputs: pb.inputs.map((inp) => ({
          key: inp.key,
          label: inp.label,
          ...(inp.default !== undefined ? { default: inp.default } : {}),
        })),
      }));
    const availableWorkbenches: import('../shared/home-contracts').HomeAutomationWorkbenchOption[] = [];

    try {
      const snap = (await this.workbenchCall({ type: 'snapshot' }).catch(() => null)) as {
        manifest?: { apps?: Array<{ id?: string; name?: string }> };
        apps?: Array<{ id?: string; name?: string }>;
      } | null;
      const apps = (snap?.manifest?.apps ?? snap?.apps ?? [])
        .filter((a): a is { id: string; name?: string } => typeof a?.id === 'string' && a.id.trim().length > 0)
        .slice(0, 24);
      const bundledRaw: Array<{
        appId: string;
        workbenchName: string;
        slug: string;
        yaml: string;
      }> = [];

      await Promise.all(
        apps.map(async (entry) => {
          const appId = entry.id.trim();
          const wbName = (entry.name || appId).trim();
          const inspected = (await this.workbenchCall({
            type: 'app.inspect',
            appId,
            files: ['meta.json'],
            includeCatalog: false,
            includeUiCatalog: false,
          }).catch(() => null)) as {
            app?: { fileList?: string[] };
            files?: Record<string, string>;
          } | null;
          const collections: string[] = [];
          const metaRaw = inspected?.files?.['meta.json'];
          if (typeof metaRaw === 'string' && metaRaw.trim()) {
            try {
              const parsed = JSON.parse(metaRaw) as {
                collections?: Record<string, unknown>;
                cloud_collections?: Record<string, unknown>;
              };
              const keys = new Set<string>([
                ...Object.keys(parsed.collections ?? {}),
                ...Object.keys(parsed.cloud_collections ?? {}),
              ]);
              for (const k of keys) collections.push(k);
            } catch {
              // Ignore malformed meta.json
            }
          }
          availableWorkbenches.push({ id: appId, name: wbName, collections });

          const pbFiles = (inspected?.app?.fileList ?? []).filter((f) =>
            /^playbooks\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.ya?ml$/.test(f),
          );
          for (const relPath of pbFiles) {
            try {
              const fileRes = (await this.workbenchCall({
                type: 'app.read_file',
                appId,
                path: relPath,
                source: 'auto',
                startLine: 1,
                endLine: 400,
              })) as { content?: string; lines?: string[] };
              const yamlText = Array.isArray(fileRes?.lines)
                ? fileRes.lines.join('\n')
                : typeof fileRes?.content === 'string'
                  ? fileRes.content
                  : '';
              if (!yamlText.trim()) continue;
              const slug = relPath.replace(/^playbooks\//, '').replace(/\.ya?ml$/, '');
              bundledRaw.push({ appId, workbenchName: wbName, slug, yaml: yamlText });
            } catch {
              // Skip unreadable playbook file
            }
          }
        }),
      );

      const slugCounts = new Map<string, number>();
      for (const item of bundledRaw) {
        slugCounts.set(item.slug, (slugCounts.get(item.slug) ?? 0) + 1);
      }
      for (const item of bundledRaw) {
        const pbId =
          (slugCounts.get(item.slug) ?? 0) > 1
            ? `workbench:${item.appId}:${item.slug}`
            : `workbench:${item.slug}`;
        try {
          const parsed = parsePlaybookYaml(item.yaml, pbId);
          availablePlaybooks.push({
            id: pbId,
            name: parsed.name || item.slug,
            source: 'workbench',
            site_origin: parsed.site_origin,
            workbench_name: item.workbenchName,
            inputs: parsed.inputs.map((inp) => ({
              key: inp.key,
              label: inp.label,
              ...(inp.default !== undefined ? { default: inp.default } : {}),
            })),
          });
        } catch {
          availablePlaybooks.push({
            id: pbId,
            name: item.slug,
            source: 'workbench',
            workbench_name: item.workbenchName,
          });
        }
      }
    } catch {
      // Keep personal playbooks even if workbench worker is unavailable
    }

    return {
      tasks,
      runs,
      available_playbooks: availablePlaybooks,
      available_workbenches: availableWorkbenches,
    };
  }

  async homeAutomationsCreate(input: import('../shared/home-contracts').PersonalAutomationCreateInput) {
    return this.personalScheduler.createTask(input);
  }

  async homeAutomationsUpdate(
    taskId: string,
    patch: import('../shared/home-contracts').PersonalAutomationUpdateInput,
  ) {
    return this.personalScheduler.updateTask(taskId, patch);
  }

  async homeAutomationsDelete(taskId: string) {
    return this.personalScheduler.deleteTask(taskId);
  }

  async homeAutomationsRunNow(taskId: string) {
    return await this.personalScheduler.runTaskNow(taskId);
  }

  async homeProactiveState(): Promise<
    import('../shared/home-contracts').PersonalProactiveStateSnapshot
  > {
    const now = new Date();
    const [policy, targets] = await Promise.all([
      Promise.resolve(this.personalScheduler.getProactivePolicy(now)),
      this.listExternalPushTargets().catch(() => []),
    ]);
    return {
      policy,
      targets,
      pushes_sent_today: this.personalScheduler.countPushesSentToday(now),
      deferred_push_count: this.personalScheduler.countPendingDeferredPushes(),
      in_quiet_hours: isWithinQuietHours(policy, now),
    };
  }

  async homeProactiveUpdatePolicy(
    patch: import('../shared/home-contracts').PersonalProactivePolicyPatch,
  ): Promise<import('../shared/home-contracts').PersonalProactiveStateSnapshot> {
    this.personalScheduler.updateProactivePolicy(patch);
    return await this.homeProactiveState();
  }

  async homeSignalAction(input: HomeSignalActionInput): Promise<{ ok: boolean }> {
    this.homeProviderCache.clear();
    if (input.source_kind === 'automation') {
      if (input.action_id === 'run_missed_task') {
        const taskId = this.personalScheduler.getBriefingCardTaskId(input.signal_id);
        this.personalScheduler.dismissBriefingCard(input.signal_id);
        if (taskId) {
          await this.personalScheduler.runTaskNow(taskId);
        }
      } else if (input.action_id === 'dismiss' || input.action_id === 'resolve' || input.action_id === 'acknowledge') {
        this.personalScheduler.dismissBriefingCard(input.signal_id);
      }
    } else if (input.source_kind === 'meeting') {
      if (input.action_id === 'complete_meeting_action' || input.action_id === 'resolve') {
        const completed = this.meetingManager.completeHomeActionItem(input.signal_id);
        if (!completed) {
          this.personalScheduler.markLocalSignalDismissed(input.signal_id, input.source_kind);
        } else {
          this.emit({ type: 'home.changed' });
        }
      } else if (input.action_id === 'dismiss' || input.action_id === 'acknowledge') {
        this.personalScheduler.markLocalSignalDismissed(input.signal_id, input.source_kind);
      }
    } else if (input.source_kind === 'local') {
      if (input.action_id === 'dismiss' || input.action_id === 'resolve' || input.action_id === 'acknowledge') {
        this.personalScheduler.markLocalSignalDismissed(input.signal_id, input.source_kind);
      }
    } else if (input.provider_plugin_id) {
      const actionMethod = this.listAnnotatedHomeMethods('home.signal_action').find(
        (m) => m.provider_plugin_id === input.provider_plugin_id,
      );
      if (actionMethod) {
        await this.connector.invokePluginCapability(
          BUILTIN_HOME_PLUGIN_ID,
          {
            provider_plugin_id: actionMethod.provider_plugin_id,
            capability: actionMethod.capability,
            method: actionMethod.method,
            arguments: {
              signal_id: input.signal_id,
              action_id: input.action_id,
              ...(input.option_id ? { option_id: input.option_id } : {}),
              ...(input.note ? { note: input.note } : {}),
            },
            request_id: randomUUID(),
          },
          [BUILTIN_HOME_PLUGIN_ID],
        );
      }
    }

    const kind =
      input.action_id === 'dismiss'
        ? 'signal.dismissed'
        : input.action_id === 'resolve' ||
            input.action_id === 'acknowledge' ||
            input.action_id === 'complete_meeting_action'
          ? 'signal.resolved'
          : 'signal.action';
    const patternKey = buildStableSignalPatternKey(kind, input);
    const label = input.source_label || input.label || input.signal_id;
    await this.behaviorObserver
      .record({
        kind,
        pattern_key: patternKey,
        label,
        metadata: { action_id: input.action_id, source_kind: input.source_kind },
      })
      .catch(() => undefined);
    // Automatically run 0-token consolidation when user dismisses/resolves so proposed rules surface without manual clicks
    if (kind === 'signal.dismissed' || kind === 'signal.resolved') {
      void this.maybeAutoConsolidateMemory(true);
    }
    return { ok: true };
  }

  async workmateUpsertShareCard(
    input: import('../shared/workmate-contracts').WorkmateUpsertShareCardInput,
  ) {
    return await this.workmateManager.upsertShareCard(input);
  }

  async workmateGetGovernance(input: { orgId?: string; workbenchId: string }) {
    return await this.workmateManager.getGovernance(input);
  }

  async workmateRotateShareCode(input: { orgId?: string; workbenchId: string }) {
    return await this.workmateManager.rotateShareCode(input);
  }

  async workmateCreateInviteCode(input: {
    orgId?: string;
    workbenchId: string;
    label: string;
    interactionMode?: import('../shared/workmate-contracts').WorkmateInviteCodeInteractionMode;
    requireApproval?: boolean | null;
    expiresInDays?: number | null;
    maxUses?: number | null;
  }) {
    return await this.workmateManager.createInviteCode(input);
  }

  async workmateRevokeInviteCode(input: { codeId: string; disconnectRooms?: boolean }) {
    return await this.workmateManager.revokeInviteCode(input);
  }

  async workmateReviewJoinRequest(input: { requestId: string; decision: 'approved' | 'rejected' }) {
    return await this.workmateManager.reviewJoinRequest(input);
  }

  async workmateDisconnectRoom(input: { orgId?: string; workbenchId: string; roomId: string }) {
    return await this.workmateManager.disconnectRoom(input);
  }

  async workmateResolveShareCard(code: string) {
    return await this.workmateManager.resolveShareCard(code);
  }

  async workmateDirectory() {
    return await this.workmateManager.getDirectory();
  }

  async workmateListRooms(input?: {
    scope?: 'all' | import('../shared/workmate-contracts').WorkmateRoomScope;
    q?: string;
  }) {
    return await this.workmateManager.listRooms(input);
  }

  async workmateCreateRoom(input: {
    title?: string;
    subtitle?: string;
    memberUserIds?: string[];
    shareCodes?: string[];
  }) {
    return await this.workmateManager.createRoom(input);
  }

  async workmateGetRoom(roomId: string) {
    return await this.workmateManager.getRoomDetail(roomId);
  }

  async workmateRenameRoom(roomId: string, title: string) {
    return await this.workmateManager.renameRoom(roomId, title);
  }

  async workmateDeleteRoom(roomId: string) {
    return await this.workmateManager.deleteRoom(roomId);
  }

  async workmateAddMembers(
    roomId: string,
    input: { memberUserIds?: string[]; shareCodes?: string[] },
  ) {
    return await this.workmateManager.addRoomMembers(roomId, input);
  }

  async workmateMarkRead(roomId: string, seq?: number) {
    return await this.workmateManager.markRoomRead(roomId, seq);
  }

  async workmateUploadAttachment(
    roomId: string,
    input: { filename: string; mimeType: string; dataBase64: string },
  ) {
    return await this.workmateManager.uploadAttachment(roomId, input);
  }

  async workmateReadAttachment(roomId: string, attachmentId: string) {
    return await this.workmateManager.readAttachment(roomId, attachmentId);
  }

  async workmateSaveAttachment(roomId: string, attachmentId: string, filename: string) {
    return await this.workmateManager.saveAttachment(roomId, attachmentId, filename);
  }

  async workmateSendMessage(
    roomId: string,
    input: {
      body: string;
      mentions?: import('../shared/workmate-contracts').WorkmateMention[];
      attachmentIds?: string[];
      clientMsgId?: string;
    },
  ) {
    return await this.workmateManager.sendMessage(roomId, input);
  }

  async workmatePendingReceipts() {
    return await this.workmateManager.listPendingReceipts();
  }

  async workmateDecideReceipt(
    receiptId: string,
    input: { status: 'accepted' | 'deferred' | 'rejected'; note?: string },
  ) {
    return await this.workmateManager.decideReceipt(receiptId, input);
  }

  async workmateRevokeReceipt(receiptId: string, reason?: string) {
    return await this.workmateManager.revokeReceipt(receiptId, reason);
  }

  async homeRecordEvent(input: HomeBehaviorEventInput): Promise<{ ok: boolean }> {
    await this.behaviorObserver.record(input).catch(() => undefined);
    return { ok: true };
  }

  async agentRejectMemory(
    id: string,
    expectedRevision: number,
  ): Promise<import('../shared/agent-runtime').BuiltinAgentMemoryView> {
    try {
      const current = (await this.callBuiltinAgent({
        type: 'memory.view',
      })) as import('../shared/agent-runtime').BuiltinAgentMemoryView;
      const target = current.entries.find((entry) => entry.id === id);
      if (target?.source?.pattern_key) {
        await this.behaviorObserver.suppressPattern(target.source.pattern_key).catch(() => undefined);
      }
    } catch {
      // Best-effort suppression; proceed with rejection
    }
    return (await this.callBuiltinAgent({
      type: 'memory.reject',
      id,
      expected_revision: expectedRevision,
    })) as import('../shared/agent-runtime').BuiltinAgentMemoryView;
  }

  async homeConsolidateMemory(): Promise<{
    proposed_count: number;
    memory: import('../shared/agent-runtime').BuiltinAgentMemoryView;
  }> {
    const current = (await this.callBuiltinAgent({
      type: 'memory.view',
    })) as import('../shared/agent-runtime').BuiltinAgentMemoryView;
    const [behaviorCandidates, recentEvents, suppressedPatterns] = await Promise.all([
      this.behaviorObserver.consolidate(current.entries),
      this.behaviorObserver.listRecent(),
      this.behaviorObserver.listSuppressedPatterns(),
    ]);
    const focusCandidates = reflectRecurringFocuses({
      entries: current.entries,
      meetings: this.meetingManager.list(),
      behaviorEvents: recentEvents,
      suppressedPatterns,
    });
    const candidates = [...behaviorCandidates, ...focusCandidates];
    let latest = current;
    let proposedCount = 0;
    for (const candidate of candidates) {
      latest = (await this.callBuiltinAgent({
        type: 'memory.upsert',
        content: candidate.content,
        category: candidate.category,
        layer: candidate.layer,
        status: 'proposed',
        source: { kind: 'observer', pattern_key: candidate.pattern_key },
      })) as import('../shared/agent-runtime').BuiltinAgentMemoryView;
      proposedCount += 1;
    }
    return { proposed_count: proposedCount, memory: latest };
  }

  meetingReadAudio(id: string): Promise<{ dataUrl: string } | null> {
    return this.meetingManager.readAudio(id);
  }

  meetingDeleteOwnVoiceprint(): Promise<MeetingVoiceprintState> {
    return this.meetingManager.deleteOwnVoiceprint();
  }

  meetingSetOverlayMode(mode: MeetingOverlayMode): MeetingOverlayState {
    return this.meetingManager.setOverlayMode(mode);
  }

  meetingShowMainWindow(): void {
    this.meetingManager.showMainWindow();
  }

  meetingOverlayGetState(): MeetingOverlayState {
    return this.meetingManager.overlayWindow.getState();
  }

  async meetingOverlayStartReady(): Promise<MeetingDetail> {
    return await this.meetingManager.start({ source: 'microphone', origin: 'desktop' });
  }

  meetingOverlayDismissReady(): void {
    this.meetingManager.dismissOverlayReadyPrompt();
  }

  meetingOverlayStartDrag(deltaX: number, deltaY: number): void {
    this.meetingManager.overlayWindow.startDrag(deltaX, deltaY);
  }

  meetingOverlayMoveDrag(): void {
    this.meetingManager.overlayWindow.moveDrag();
  }

  meetingOverlayEndDrag(): void {
    this.meetingManager.overlayWindow.endDrag();
  }

  isMeetingOverlayHandlingPointer(): boolean {
    return this.meetingManager.overlayWindow.isCursorInsideOverlay();
  }

  private agentToolProviderPriority(pluginId: string): number {
    const scopeOrgId = this.activeWorkbenchScopeId?.();
    const parsedOrgId = parseOrgPluginInstanceId(pluginId)?.organizationId;
    if (scopeOrgId && parsedOrgId === scopeOrgId) return 2;
    if (parsedOrgId) return 1;
    return 0;
  }

  private listAuthorizedAgentToolEntries(options?: { includeHidden?: boolean }) {
    const includeHidden = options?.includeHidden === true;
    type AgentToolEntry = {
      plugin: SeedPluginRuntimeDefinition;
      capability: ReturnType<PluginCapabilityCatalog['capabilities']>[number];
      method: ReturnType<PluginCapabilityCatalog['capabilities']>[number]['methods'][number];
      toolName: string;
    };
    const byToolName = new Map<string, { entry: AgentToolEntry; priority: number }>();
    for (const plugin of this.runtimePlugins ?? []) {
      if (!this.pluginIsAuthorized(plugin.package_id)) continue;
      const priority = this.agentToolProviderPriority(plugin.package_id);
      for (const capability of this.pluginCapabilityCatalog.capabilities(plugin)) {
        if (capability.exposure === 'local') continue;
        for (const method of capability.methods) {
          if (method.annotations?.['agent.tool'] !== true) continue;
          if (method.platforms && !method.platforms.some((platform) => platform === process.platform)) continue;
          if (!includeHidden && method.annotations?.['agent.hidden'] === true) continue;
          const toolName = resolveAgentToolName({
            capability_id: capability.id,
            method: method.name,
            annotations: method.annotations,
          });
          if (!toolName) continue;
          const existing = byToolName.get(toolName);
          if (!existing || priority > existing.priority) {
            byToolName.set(toolName, {
              entry: { plugin, capability, method, toolName },
              priority,
            });
          }
        }
      }
    }
    return Array.from(byToolName.values(), (item) => item.entry);
  }

  private collectAgentToolDisplayNames(): Record<string, SeedLocalizedText> {
    const map: Record<string, SeedLocalizedText> = { ...BUILTIN_RUNTIME_AGENT_TOOL_DISPLAY_NAMES };
    for (const { method, toolName } of this.listAuthorizedAgentToolEntries()) {
      if (method.display_name && (method.display_name.en_US?.trim() || method.display_name.zh_Hans?.trim())) {
        map[toolName] = method.display_name;
      }
    }
    return map;
  }

  private collectAgentToolMeta(): Record<string, SeedAgentToolMeta> {
    const map: Record<string, SeedAgentToolMeta> = {};
    for (const [toolName, icon] of Object.entries(BUILTIN_RUNTIME_AGENT_TOOL_ICONS)) {
      map[toolName] = { icon };
    }
    for (const { plugin, method, toolName } of this.listAuthorizedAgentToolEntries()) {
      const icon =
        typeof method.annotations?.['agent.tool_icon'] === 'string'
          ? method.annotations['agent.tool_icon'].trim().toLowerCase()
          : '';
      const pluginId = plugin.package_id?.trim() || '';
      if (icon || pluginId) {
        map[toolName] = {
          ...(icon ? { icon } : {}),
          ...(pluginId ? { pluginId } : {}),
        };
      }
    }
    return map;
  }

  private collectObsidianToolMeta(): Record<string, ObsidianBridgeToolMeta> {
    const locale = resolveSeedLocale(this.store.languagePreference());
    const map: Record<string, ObsidianBridgeToolMeta> = {};
    for (const [toolName, displayName] of Object.entries(BUILTIN_RUNTIME_AGENT_TOOL_DISPLAY_NAMES)) {
      map[toolName] = { display_name: displayName };
    }
    for (const { plugin, method, toolName } of this.listAuthorizedAgentToolEntries()) {
      const displayName =
        method.display_name && (method.display_name.en_US?.trim() || method.display_name.zh_Hans?.trim())
          ? method.display_name
          : undefined;
      map[toolName] = {
        ...(displayName ? { display_name: displayName } : {}),
        ...(plugin.package_id
          ? {
              provider_plugin: {
                plugin_id: plugin.package_id,
                name: plugin.name
                  ? resolveSeedLocalizedText(plugin.name, locale, plugin.package_id)
                  : plugin.package_id,
                ...(plugin.icon_data_url ? { icon_data_url: plugin.icon_data_url } : {}),
                ...(plugin.icon_dark_data_url ? { icon_dark_data_url: plugin.icon_dark_data_url } : {}),
              },
            }
          : {}),
      };
    }
    return map;
  }

  async stop() {
    this.stopping = true;
    if (this.autoConsolidateTimer) {
      clearTimeout(this.autoConsolidateTimer);
      this.autoConsolidateTimer = null;
    }
    if (this.cloudRelayReadinessTimer) {
      clearTimeout(this.cloudRelayReadinessTimer);
      this.cloudRelayReadinessTimer = null;
    }
    await this.meetingManager.destroy().catch(() => undefined);
    this.personalSpeech.dispose();
    this.personalScheduler.dispose();
    this.workmateManager.dispose();
    this.obsidianBridge.dispose();
    void this.workbenchVoiceCancel().catch(() => undefined);
    this.cloudResources.reset();
    for (const requests of this.pluginViewPreparations.values())
      for (const entry of requests.values()) entry.controller.abort();
    this.pluginViewPreparations.clear();
    for (const request of this.pluginViewMounts.values()) request.controller.abort();
    this.systemNotifications.clear();
    this.workbenchNotifications.clear();
    this.appNotifications.clear();
    this.unsubscribeErrorTelemetry();
    this.errorTelemetry.stop();
    this.appAttention.reset();
    await this.pluginUpdates.stop();
    this.pluginEvents.clear();
    for (const calls of [this.capabilityCalls, this.sandboxCalls]) {
      for (const controller of calls.values()) controller.abort();
      calls.clear();
    }
    this.sandboxTasks.clear();
    await this.pluginDevelopmentWork.catch(() => undefined);
    await this.developmentPlugins?.stop();
    await this.developmentStatus?.stop();
    await this.pluginReloadWork.catch(() => undefined);
    nativeTheme?.off?.('updated', this.systemAppearanceChanged);
    this.pluginViewMounts.clear();
    for (const current of this.themeResourceDisposers?.values() ?? []) current.dispose();
    this.themeResourceDisposers?.clear();
    await Promise.allSettled([...this.pluginViewHosts.values()].map((host) => host.destroy('removed')));
    this.pluginViewHosts.clear();
    this.pluginBrowserAuthorization.cancelAll();
    this.updater.stop();
    this.distributionEvents.stop();
    this.pendingCloudAuthorization?.reject(new Error('登录已取消。'));
    if (this.pendingCloudAuthorization) clearTimeout(this.pendingCloudAuthorization.timeout);
    this.pendingCloudAuthorization = null;
    this.activeTasks.clear();
    this.activeTaskIds.clear();
    if (this.powerSaveBlockerId !== null && powerSaveBlocker.isStarted(this.powerSaveBlockerId))
      powerSaveBlocker.stop(this.powerSaveBlockerId);
    this.powerSaveBlockerId = null;
    this.workbenchExporter.dispose();
    this.browserWorkspace.dispose();
    await this.workbenchRuntime.stop();
    await this.agentRuntime.stop();
    this.builtinCapabilities.stopAll();
    await this.nativeHost.stopAll();
    await this.creditBilling.closeAllRelayStreams();
    this.billedRelayStreams.clear();
    this.modelCatalogCoordinator?.reset();
    this.edgeModelProviders.clear();
    this.edgeRelayStreams.clear();
    await this.connector.stop();
    await this.sidecarProcessService.stop();
    await this.audioService.destroy();
    this.fileBroker.dispose();
    this.sandboxHost.destroy();
    await this.store.close();
  }

  // ---- Built-in Delegate Browser & Agent APIs ----

  private syncBrowserWorkScope(): void {
    const user = this.store.cloudSession()?.user;
    const scope = `${user?.id || 'local'}_${this.activeOrganizationId || 'personal'}`;
    this.browserWorkspace.setScope(scope);
  }

  private browserWorkContextId(): string {
    return `${this.workbenchAssistantScopePrefix()}browser-work:main`;
  }

  browserWorkGetState() {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.getState();
  }

  browserWorkSetHostVisibility(visible: boolean) {
    this.syncBrowserWorkScope();
    if (visible && (!this.store.cloudSession()?.user || !this.isFeatureEnabled('delegate'))) {
      this.browserWorkspace.setHostVisibility(false);
      return;
    }
    this.browserWorkspace.setHostVisibility(visible);
  }

  browserWorkSyncPageBounds(bounds: import('../shared/browser-work').BrowserPageBoundsSyncInput) {
    this.browserWorkspace.syncPageBounds(bounds);
  }

  browserWorkSyncComposerBounds(
    bounds: import('../shared/browser-work').BrowserComposerBoundsSyncInput,
    visible?: boolean,
  ) {
    this.browserWorkspace.syncComposerBounds(bounds, visible);
  }

  async browserWorkSetModalOcclusion(occluded: boolean) {
    await this.browserWorkspace.setModalOcclusion(occluded);
  }

  browserWorkOpenPopover(
    kind: import('../shared/browser-work').BrowserPopoverKind,
    anchorBounds?: import('../shared/browser-work').BrowserOverlayBounds,
  ) {
    this.browserWorkspace.openPopover(kind, anchorBounds);
  }

  browserWorkClosePopover() {
    this.browserWorkspace.closePopover();
  }

  browserWorkOpenSettings() {
    this.browserWorkspace.closePopover();
    this.emit({ type: 'browser_work.open_settings' });
  }

  browserWorkOpenExtensionsManager() {
    this.browserWorkspace.closePopover();
    this.emit({ type: 'browser_work.open_plugins' });
  }

  browserWorkSyncExtensionActions(
    actions: import('../shared/browser-work').BrowserExtensionActionSummary[],
  ) {
    this.browserWorkspace.syncExtensionActions(actions);
  }

  browserWorkToggleExtensionPin(actionKey: string) {
    return this.browserWorkspace.toggleExtensionPin(actionKey);
  }

  browserWorkOpenExtensionPopover(
    actionKey: string,
    anchorBounds?: import('../shared/browser-work').BrowserOverlayBounds,
  ) {
    this.browserWorkspace.openExtensionPopover(actionKey, anchorBounds);
  }

  browserWorkTriggerExtensionAction(actionKey: string) {
    this.browserWorkspace.closePopover();
    this.emit({ type: 'browser_work.trigger_extension', actionKey });
  }

  browserWorkClearObservedMedia(tabId?: string) {
    this.browserWorkspace.clearObservedMedia(tabId);
  }

  browserWorkRevealFile(savePath: string) {
    return this.browserWorkspace.revealSavedDownload(savePath);
  }

  async browserWorkSetModalPanel(panel: import('../shared/browser-work').BrowserWorkModalPanel) {
    await this.browserWorkspace.setModalPanel(panel);
  }

  browserWorkTabCreate(url?: string, activate?: boolean) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.createTab(url, activate);
  }

  browserWorkTabSwitch(tabId: string) {
    this.browserWorkspace.switchTab(tabId);
  }

  browserWorkTabClose(tabId: string) {
    this.browserWorkspace.closeTab(tabId);
  }

  async browserWorkNavigate(input: { tabId?: string; url: string }) {
    this.syncBrowserWorkScope();
    await this.browserWorkspace.navigate(input);
  }

  browserWorkNavAction(action: 'back' | 'forward' | 'reload' | 'stop', tabId?: string) {
    this.browserWorkspace.navAction(action, tabId);
  }

  browserWorkSetZoom(action: 'in' | 'out' | 'reset', tabId?: string) {
    return this.browserWorkspace.setZoom(action, tabId);
  }

  browserWorkSetDevicePreset(preset: import('../shared/browser-work').BrowserDevicePreset, tabId?: string) {
    this.browserWorkspace.setDevicePreset(preset, tabId);
  }

  browserWorkFindInPage(query: string, forward?: boolean) {
    this.browserWorkspace.findInPageQuery(query, forward);
  }

  browserWorkStopFindInPage() {
    this.browserWorkspace.stopFindInPage();
  }

  browserWorkPrint(tabId?: string) {
    this.browserWorkspace.printPage(tabId);
  }

  async browserWorkCaptureScreenshot(tabId?: string) {
    try {
      const res = await this.browserWorkspace.captureScreenshotToDisk(tabId);
      this.emit({
        type: 'browser_work.toast',
        tone: 'success',
        message: '截图已复制到剪贴板，并保存至「下载/MotusAI-Seed-Screenshots」',
      });
      return res;
    } catch (error) {
      const message = error instanceof Error ? error.message : '截取屏幕截图失败。';
      this.emit({
        type: 'browser_work.toast',
        tone: 'error',
        message,
      });
      throw error;
    }
  }

  browserWorkSetComposerExpanded(expanded: boolean) {
    this.browserWorkspace.setComposerExpanded(expanded);
  }

  browserWorkUpdateComposerOptions(
    patch: import('../shared/browser-work').BrowserComposerOptionsPatch,
  ) {
    this.browserWorkspace.updateComposerOptions(patch);
  }

  browserWorkFocusOverlay(target: 'page' | 'composer' | 'popover') {
    this.browserWorkspace.focusOverlay(target);
  }

  browserWorkToggleAnnotationMode(active?: boolean) {
    this.browserWorkspace.toggleAnnotationMode(active);
  }

  browserWorkRemoveAnnotation(annotationId: string) {
    this.browserWorkspace.removeAnnotation(annotationId);
  }

  browserWorkUpdateAnnotationComment(annotationId: string, comment: string) {
    this.browserWorkspace.updateAnnotationComment(annotationId, comment);
  }

  async browserWorkFocusAnnotation(annotationId: string | null) {
    await this.browserWorkspace.focusAnnotation(annotationId);
  }

  browserWorkClearAnnotations() {
    this.browserWorkspace.clearAnnotations();
  }

  browserWorkResumeHandover() {
    this.browserWorkspace.resumeHandover('user_confirmed');
  }

  browserWorkSetAgentPaused(paused: boolean) {
    this.browserWorkspace.setAgentPaused(paused);
  }

  browserWorkRecordingStart() {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.startRecording();
  }

  browserWorkRecordingSetPaused(paused: boolean) {
    return this.browserWorkspace.setRecordingPaused(paused);
  }

  browserWorkRecordingRemoveStep(stepId: string) {
    return this.browserWorkspace.removeRecordedStep(stepId);
  }

  browserWorkRecordingStop() {
    return this.browserWorkspace.stopRecording();
  }

  browserWorkRecordingCancel() {
    return this.browserWorkspace.cancelRecording();
  }

  browserWorkPlaybooksList() {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.listPlaybooks();
  }

  browserWorkPlaybookGet(id: string) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.getPlaybook(id);
  }

  browserWorkPlaybookOpenDraft(input: {
    playbook?: import('../shared/browser-work').BrowserPlaybook;
    yaml?: string;
  }) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.openPlaybookDraftForSave(input);
  }

  browserWorkPlaybookSave(input: {
    playbook?: import('../shared/browser-work').BrowserPlaybook;
    yaml?: string;
    includeSnapshots?: boolean;
  }) {
    this.syncBrowserWorkScope();
    const saved = this.browserWorkspace.savePlaybook(input);
    this.workbenchMentionSourcesCache = null;
    return saved;
  }

  browserWorkPlaybookClearSnapshots(id: string) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.clearPlaybookSnapshots(id);
  }

  browserWorkPlaybookDelete(id: string) {
    this.syncBrowserWorkScope();
    const ok = this.browserWorkspace.deletePlaybook(id);
    if (ok) {
      this.workbenchMentionSourcesCache = null;
    }
    return ok;
  }

  browserWorkPlaybookRun(input: {
    playbookId: string;
    params?: Record<string, unknown>;
    tabId?: string;
  }) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.runPlaybook(input);
  }

  browserWorkPlaybookHealApply(proposalId?: string) {
    this.syncBrowserWorkScope();
    const saved = this.browserWorkspace.applyPlaybookHealUpdate(proposalId);
    if (saved) {
      this.workbenchMentionSourcesCache = null;
    }
    return saved;
  }

  browserWorkPlaybookHealDismiss() {
    this.syncBrowserWorkScope();
    this.browserWorkspace.dismissPlaybookHealUpdate();
  }

  browserWorkListHistory(query?: string, limit?: number) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.listHistory(query, limit);
  }

  browserWorkSuggest(query?: string, limit?: number) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.getOmniboxSuggestions(query, limit);
  }

  browserWorkSyncOmnibox(input: {
    open: boolean;
    query?: string;
    activeIndex?: number;
    anchorBounds?: import('../shared/browser-work').BrowserOverlayBounds;
  }) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.syncOmnibox(input);
  }

  browserWorkClearData(options: import('../shared/browser-work').BrowserClearDataOptions) {
    return this.browserWorkspace.clearData(options);
  }

  browserWorkBookmarkAdd(input: { title: string; url: string; faviconUrl?: string; folder?: string }) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.addBookmark(input);
  }

  browserWorkBookmarkRemove(id: string) {
    this.browserWorkspace.removeBookmark(id);
  }

  browserWorkImportBookmarks(source: 'chrome' | 'edge') {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.importBookmarks(source);
  }

  browserWorkListCredentials() {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.listCredentials();
  }

  browserWorkSaveCredential(input: {
    id?: string;
    url: string;
    label?: string;
    username: string;
    password: string;
  }) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.saveCredential(input);
  }

  browserWorkDeleteCredential(id: string) {
    this.browserWorkspace.deleteCredential(id);
  }

  browserWorkDecideSavePrompt(save: boolean) {
    this.browserWorkspace.decideSavePrompt(save);
  }

  browserWorkImportPasswordsCsv(input: { filePath: string; deleteSourceAfterImport: boolean }) {
    this.syncBrowserWorkScope();
    return this.browserWorkspace.importPasswordsCsv(input);
  }

  browserWorkAutofillManual(credentialId: string) {
    return this.browserWorkspace.autofillManual(credentialId);
  }

  async browserWorkUpdateSettings(patch: Partial<import('../shared/browser-work').BrowserSettingsState>) {
    this.syncBrowserWorkScope();
    const updated = this.browserWorkspace.updateSettings(patch);
    if (typeof patch.executorModelProfileId === 'string') {
      await this.agentRuntime
        .call({
          type: 'models.save_browser_executor',
          executor_model_profile_id: updated.executorModelProfileId,
        })
        .catch(() => undefined);
    }
    return updated;
  }

  browserWorkPickCsvFile() {
    return this.browserWorkspace.pickCsvFile();
  }

  browserWorkRevealDownload(id: string) {
    this.browserWorkspace.revealDownload(id);
  }

  browserWorkOpenExternal(url?: string) {
    this.browserWorkspace.openExternal(url);
  }

  async browserWorkAgentGetSession(sessionId?: string): Promise<{
    session_id: string;
    title: string;
    messages: import('../shared/agent-runtime').BuiltinAgentSessionMessage[];
  } | null> {
    const contextId = this.browserWorkContextId();
    const cleanId = sessionId?.trim();
    if (!cleanId) return null;
    const detail = (await this.agentRuntime
      .call({
        type: 'sessions.get',
        owner_id: 'builtin.browser-work',
        context_id: contextId,
        session_id: cleanId,
      })
      .catch(() => null)) as {
      session_id?: string;
      title?: string;
      messages?: import('../shared/agent-runtime').BuiltinAgentSessionMessage[];
    } | null;
    if (!detail?.session_id) return null;
    return {
      session_id: detail.session_id,
      title: detail.title?.trim() || '代劳',
      messages: Array.isArray(detail.messages) ? detail.messages : [],
    };
  }

  async browserWorkAgentRun(input: {
    prompt: string;
    sessionId?: string;
    createNewSession?: boolean;
    model?: string;
    thinking?: string;
    approvalMode?: import('../shared/agent-runtime').BuiltinAgentApprovalMode;
    attachments?: import('../shared/contracts').WorkbenchBuildAttachment[];
    useAnnotations?: boolean;
  }) {
    this.syncBrowserWorkScope();
    if (this.browserWorkspace.getState().popover === 'composer-options') {
      this.browserWorkspace.closePopover();
    }
    const contextId = this.browserWorkContextId();
    const cwd = app.getPath('userData');
    const annotations = input.useAnnotations !== false ? this.browserWorkspace.consumeAnnotationsForSubmit() : [];
    const activeTab = this.browserWorkspace.getActiveTab();
    const composerState = this.browserWorkspace.getState().composer;
    const effectiveModel = input.model?.trim() || composerState.modelId || undefined;
    const effectiveThinking = input.thinking?.trim() || composerState.thinkingLevel || undefined;
    const effectiveApprovalMode =
      input.approvalMode ||
      composerState.approvalMode ||
      (typeof this.store.agentApprovalMode === 'function'
        ? this.store.agentApprovalMode()
        : ('request_approval' as const));
    const rawPrompt = input.prompt.trim();
    const effectivePrompt =
      rawPrompt || (annotations.length > 0 ? '请根据我刚刚在页面上标注的批注要求处理当前网页。' : '请查看当前打开的网页并告诉我概况。');

    const opened = (await this.agentRuntime.call({
      type: 'sessions.open',
      owner_id: 'builtin.browser-work',
      profile: 'browser-work',
      context_id: contextId,
      ...(input.sessionId && !input.createNewSession ? { session_id: input.sessionId } : { create_new: true }),
      cwd,
    })) as { context_id: string; session_id: string };

    const settings = this.browserWorkspace.getSettings();
    const activeContextHint = activeTab
      ? `当前活跃标签页：tab_id=${activeTab.id}，title=${JSON.stringify(activeTab.title)}，url=${JSON.stringify(activeTab.url)}。`
      : '当前尚未打开网页。';

    const result = (await this.agentRuntime.call({
      type: 'messages.submit',
      owner_id: 'builtin.browser-work',
      profile: 'browser-work',
      context_id: opened.context_id,
      session_id: opened.session_id,
      text: effectivePrompt,
      ...(effectiveModel ? { model: effectiveModel } : {}),
      ...(effectiveThinking ? { thinking: effectiveThinking } : {}),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      ...(annotations.length > 0 ? { browser_annotations: annotations } : {}),
      ...(settings.executorModelProfileId ? { browser_executor_model: settings.executorModelProfileId } : {}),
      ...(activeTab ? { browser_tab_id: activeTab.id } : {}),
      append_system_prompt: activeContextHint,
      auth_id: this.workbenchApprovalAuthId,
      approval_mode: effectiveApprovalMode,
      organization_id: this.activeOrganizationId ?? null,
      cwd,
    })) as {
      run_id: string;
      session_id: string;
      status: import('../shared/agent-runtime').BuiltinAgentRunState['status'];
    };

    if (result.status === 'running') {
      this.activeAgentRuns.add(result.run_id);
      this.activeBrowserWorkRunId = result.run_id;
      this.browserWorkspace.setComposerSession(result.session_id, result.run_id);
      // Always collapse to the compact single-line status capsule while driving the webpage.
      this.browserWorkspace.setComposerExpanded(false);
      this.browserWorkspace.setAgentRunState({
        runId: result.run_id,
        tabId: activeTab?.id ?? null,
        stepLabel: '正在分析页面…',
        stepCount: 0,
        paused: false,
        status: 'running',
      });
      this.syncPreventSystemSleep();
    }
    return result;
  }

  async browserWorkAgentPoll(input: { runId: string; after?: number; waitMs?: number }) {
    const polled = (await this.agentRuntime.call({
      type: 'runs.events',
      owner_id: 'builtin.browser-work',
      run_id: input.runId,
      ...(input.after !== undefined ? { after: input.after } : {}),
      ...(input.waitMs !== undefined ? { wait_ms: input.waitMs } : {}),
    })) as {
      run: import('../shared/agent-runtime').BuiltinAgentRunState;
      events: import('../shared/agent-runtime').BuiltinAgentRunEvent[];
      next_cursor: number;
    };
    if (polled.run.status === 'running') {
      this.activeAgentRuns.add(polled.run.run_id);
    } else {
      this.activeAgentRuns.delete(polled.run.run_id);
      if (this.activeBrowserWorkRunId === polled.run.run_id) {
        this.activeBrowserWorkRunId = null;
        this.browserWorkspace.setAgentRunState({
          runId: null,
          stepLabel: '',
          stepCount: 0,
          paused: false,
          status: 'idle',
        });
        this.browserWorkspace.setComposerSession(polled.run.session_id, null);
      }
    }
    this.syncPreventSystemSleep();
    return polled;
  }

  async browserWorkAgentCancel(runId: string) {
    this.browserWorkspace.resumeHandover('cancelled');
    if (runId.startsWith('pb_run_')) {
      this.browserWorkspace.cancelPlaybookRun(runId);
      return {
        run_id: runId,
        session_id: '',
        status: 'cancelled' as const,
      };
    }
    const cancelled = (await this.agentRuntime.call({
      type: 'runs.cancel',
      owner_id: 'builtin.browser-work',
      run_id: runId,
    })) as import('../shared/agent-runtime').BuiltinAgentRunState;
    if (cancelled.status !== 'running') {
      this.activeAgentRuns.delete(runId);
      if (this.activeBrowserWorkRunId === runId) this.activeBrowserWorkRunId = null;
      this.browserWorkspace.setAgentRunState({
        runId: null,
        stepLabel: '',
        stepCount: 0,
        paused: false,
        status: 'idle',
      });
      this.browserWorkspace.setComposerSession(cancelled.session_id, null);
    }
    this.syncPreventSystemSleep();
    return cancelled;
  }

  async browserWorkAgentResolveApproval(input: {
    runId: string;
    approvalId: string;
    allowed: boolean;
    allowForRun?: boolean;
    feedback?: string;
  }) {
    return await this.agentRuntime.call({
      type: 'runs.respond_approval',
      owner_id: 'builtin.browser-work',
      run_id: input.runId,
      approval_id: input.approvalId,
      auth_id: this.workbenchApprovalAuthId,
      allowed: input.allowed,
      ...(input.allowForRun ? { allow_for_run: true } : {}),
      ...(input.feedback?.trim() ? { feedback: input.feedback.trim() } : {}),
    });
  }

  async browserWorkAgentAnswerQuestion(input: {
    runId: string;
    questionId: string;
    answers: import('../shared/agent-runtime').BuiltinAgentQuestionResponseItem[];
    skipped?: boolean;
  }) {
    return await this.agentRuntime.call({
      type: 'runs.answer_question',
      owner_id: 'builtin.browser-work',
      run_id: input.runId,
      question_id: input.questionId,
      answers: input.answers,
      ...(input.skipped ? { skipped: true } : {}),
      auth_id: this.workbenchApprovalAuthId,
      approval_mode:
        typeof this.store.agentApprovalMode === 'function'
          ? this.store.agentApprovalMode()
          : ('request_approval' as const),
      organization_id: this.activeOrganizationId ?? null,
    });
  }
}

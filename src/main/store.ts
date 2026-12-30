import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { safeStorage } from 'electron';
import createKnex, { type Knex } from 'knex';
import type {
  AssistantCompletionNotificationMode,
  AuditEntry,
  AuditOutcome,
  AuditPage,
  AuditQueryInput,
  HomeReminderNotificationMode,
  LocalClientAuthorization,
  NotificationSoundMode,
  SeedLanguagePreference,
  SeedNotificationPreferences,
  SeedThemeBindings,
  SeedThemePreference,
  SeedThemeSelection,
  StoredPluginConfiguration,
  UsageSummary,
  WorkmateMessageNotificationMode,
} from '../shared/contracts';
import type { CloudSessionCredential } from './cloud/cloud-auth';
import type { PluginUpdateCheckpoint } from './plugins/plugin-updates';
import { ObservationStore, seedDatabaseFileName, type DiagnosticsCursor } from './observation-store';
import type { PluginDataSnapshot } from '@motus-ai/seed-sdk';
import { BUILTIN_AGENT_STORAGE_ID, type BuiltinAgentApprovalMode } from '../shared/agent-runtime';
import { BUILTIN_FILES_PLUGIN_ID, BUILTIN_TERMINAL_PLUGIN_ID } from '../shared/builtin-capabilities';
import type { MeetingSettings } from '../shared/meeting';

function parseBuiltinAgentApprovalMode(raw: unknown): BuiltinAgentApprovalMode {
  return raw === 'auto_write' || raw === 'full_access' ? raw : 'request_approval';
}

type StoredConfig = {
  encryptedCloudSession?: string;
  encryptedPluginConfigurations?: string;
  encryptedPluginSecrets?: string;
  encryptedPluginData?: string;
  preventSystemSleep: boolean;
  warnBeforeQuitting: boolean;
  telemetryEnabled: boolean;
  builtinTerminalEnabled: boolean;
  agentApprovalMode: BuiltinAgentApprovalMode;
  workbenchMcpEnabled: boolean;
  autoUpdatePlugins: boolean;
  pluginDevelopmentEnabled: boolean;
  systemNotificationsEnabled: boolean;
  assistantCompletionNotification: AssistantCompletionNotificationMode;
  assistantQuestionNotification: boolean;
  homeRemindersNotification: HomeReminderNotificationMode;
  workmateMessagesNotification: WorkmateMessageNotificationMode;
  workmateReceiptsNotification: boolean;
  browserHandoverNotification: boolean;
  badgeCountEnabled: boolean;
  notificationSound: NotificationSoundMode;
  languagePreference: SeedLanguagePreference;
  themePreference: SeedThemePreference;
  themeBindings: SeedThemeBindings;
  activeOrganizationSelection?: { userId: string; organizationId: string; organizationName?: string } | null;
  lastSeenChangelogVersion: string | null;
  meetingSettings: MeetingSettings;
};

function defaultMeetingSettings(): MeetingSettings {
  return {
    preferredExportTarget: 'markdown',
    defaultSource: ['darwin', 'win32'].includes(process.platform) ? 'mixed' : 'microphone',
  };
}

function normalizeMeetingSettings(raw: unknown): MeetingSettings {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  const fallback = defaultMeetingSettings();
  if (!parsed || typeof parsed !== 'object') return fallback;
  const record = parsed as Record<string, unknown>;
  const source = record.defaultSource;
  const preferredExportTarget =
    typeof record.preferredExportTarget === 'string' && record.preferredExportTarget.trim()
      ? record.preferredExportTarget.trim()
      : fallback.preferredExportTarget;
  const rawPos = record.overlayPosition;
  let overlayPosition: MeetingSettings['overlayPosition'];
  if (rawPos && typeof rawPos === 'object' && !Array.isArray(rawPos)) {
    const pos = rawPos as Record<string, unknown>;
    if (
      typeof pos.x === 'number' &&
      Number.isFinite(pos.x) &&
      typeof pos.y === 'number' &&
      Number.isFinite(pos.y) &&
      (pos.dockSide === 'left' || pos.dockSide === 'right')
    ) {
      overlayPosition = {
        x: Math.round(pos.x),
        y: Math.round(pos.y),
        dockSide: pos.dockSide,
      };
    }
  }
  return {
    preferredExportTarget,
    defaultSource: source === 'microphone' || source === 'system' || source === 'mixed' ? source : fallback.defaultSource,
    ...(overlayPosition ? { overlayPosition } : {}),
  };
}

function parseActiveOrganizationSelection(
  raw: unknown,
): { userId: string; organizationId: string; organizationName?: string } | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as {
      userId?: unknown;
      organizationId?: unknown;
      organizationName?: unknown;
    } | null;
    if (!parsed || typeof parsed !== 'object') return null;
    const userId = typeof parsed.userId === 'string' ? parsed.userId.trim() : '';
    const organizationId = typeof parsed.organizationId === 'string' ? parsed.organizationId.trim() : '';
    const organizationName =
      typeof parsed.organizationName === 'string' && parsed.organizationName.trim()
        ? parsed.organizationName.trim()
        : undefined;
    return userId && organizationId
      ? { userId, organizationId, ...(organizationName ? { organizationName } : {}) }
      : null;
  } catch {
    return null;
  }
}

const pluginIdPattern = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;
const themeIdPattern = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function parseThemeSelection(raw: unknown): SeedThemeSelection | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Record<string, unknown>;
  if (typeof candidate.pluginId !== 'string' || !pluginIdPattern.test(candidate.pluginId)) return null;
  if (typeof candidate.themeId !== 'string' || !themeIdPattern.test(candidate.themeId)) return null;
  return { pluginId: candidate.pluginId, themeId: candidate.themeId };
}

function normalizeThemeBindings(raw: unknown): SeedThemeBindings {
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  if (!parsed || typeof parsed !== 'object') return { light: null, dark: null };
  const record = parsed as Record<string, unknown>;
  return {
    light: parseThemeSelection(record.light),
    dark: parseThemeSelection(record.dark),
  };
}
type SettingRow = { key: string; value: string };
type LocalClientRow = {
  id: string;
  client_id: string;
  installation_id: string;
  display_name: string;
  device_name: string | null;
  token_hash: string;
  created_at: string;
  updated_at: string;
};
type LegacyLocalClientRow = Omit<LocalClientRow, 'device_name'> & { plugin_id: string; device_name?: string | null };
type LocalClientScopeRow = { auth_id: string; plugin_id: string; created_at: string };
type LegacyLocalClientScopeRow = { authorization_id: string; plugin_id: string; created_at: string };
const defaults = (): StoredConfig => ({
  preventSystemSleep: false,
  warnBeforeQuitting: true,
  telemetryEnabled: true,
  builtinTerminalEnabled: true,
  agentApprovalMode: 'request_approval',
  workbenchMcpEnabled: true,
  autoUpdatePlugins: true,
  pluginDevelopmentEnabled: false,
  systemNotificationsEnabled: true,
  assistantCompletionNotification: 'unfocused',
  assistantQuestionNotification: true,
  homeRemindersNotification: 'always',
  workmateMessagesNotification: 'all',
  workmateReceiptsNotification: true,
  browserHandoverNotification: true,
  badgeCountEnabled: true,
  notificationSound: 'default',
  languagePreference: 'system',
  themePreference: 'system',
  themeBindings: { light: null, dark: null },
  activeOrganizationSelection: null,
  lastSeenChangelogVersion: null,
  meetingSettings: defaultMeetingSettings(),
});

export class SeedStore {
  readonly databasePath: string;
  readonly observations: ObservationStore;
  private readonly ownsObservations: boolean;
  private value: StoredConfig = defaults();
  private database: Knex | null = null;
  private recentAudit: AuditEntry[] = [];
  private legacyObservationCleanup: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(userDataPath: string, appName: string, observations?: ObservationStore) {
    this.databasePath = join(userDataPath, seedDatabaseFileName(appName));
    this.observations = observations || new ObservationStore(userDataPath, appName);
    this.ownsObservations = !observations;
  }

  async load() {
    await mkdir(dirname(this.databasePath), { recursive: true });
    await this.initializeDatabase();
    await chmod(this.databasePath, 0o600);
    await this.loadCachedState();
    if (!this.closed) {
      this.legacyObservationCleanup = this.cleanupLegacyObservationTableIfNeeded();
    }
  }

  private async initializeDatabase() {
    this.database = createKnex({
      client: 'better-sqlite3',
      connection: { filename: this.databasePath },
      useNullAsDefault: true,
      pool: {
        min: 1,
        max: 1,
        afterCreate(
          connection: { pragma: (value: string) => unknown },
          done: (error: Error | null, connection: unknown) => void,
        ) {
          try {
            connection.pragma('journal_mode = WAL');
            connection.pragma('foreign_keys = ON');
            connection.pragma('busy_timeout = 5000');
            done(null, connection);
          } catch (error) {
            done(error instanceof Error ? error : new Error(String(error)), connection);
          }
        },
      },
    });
    const database = this.getDatabase();
    if (!(await database.schema.hasTable('app_settings')))
      await database.schema.createTable('app_settings', (table) => {
        table.text('key').primary();
        table.text('value').notNullable();
      });
    if (await database.schema.hasTable('plugin_capability_grants'))
      await database.schema.dropTable('plugin_capability_grants');
    await this.initializeLocalClientAuthorizationSchema(database);
  }

  private async initializeLocalClientAuthorizationSchema(database: Knex) {
    const tableName = 'local_client_authorizations';
    const scopeTableName = 'local_client_authorization_scopes';
    const exists = await database.schema.hasTable(tableName);
    const legacy = exists && (await database.schema.hasColumn(tableName, 'plugin_id'));
    const legacyRows = legacy ? await database<LegacyLocalClientRow>(tableName).select('*') : [];
    if (legacy) {
      await database.transaction(async (transaction) => {
        if (await transaction.schema.hasTable(scopeTableName)) await transaction.schema.dropTable(scopeTableName);
        await transaction.schema.dropTable(tableName);
        await this.createLocalClientAuthorizationTables(transaction);
        const identities = new Map<string, LegacyLocalClientRow[]>();
        for (const row of legacyRows) {
          const key = `${row.client_id}\0${row.installation_id}`;
          const rows = identities.get(key);
          if (rows) rows.push(row);
          else identities.set(key, [row]);
        }
        for (const rows of identities.values()) {
          const selected = [...rows].sort((left, right) => right.updated_at.localeCompare(left.updated_at))[0]!;
          await transaction<LocalClientRow>(tableName).insert({
            id: selected.id,
            client_id: selected.client_id,
            installation_id: selected.installation_id,
            display_name: selected.display_name,
            device_name: selected.device_name ?? null,
            token_hash: selected.token_hash,
            created_at: rows.reduce(
              (earliest, row) => (row.created_at < earliest ? row.created_at : earliest),
              rows[0]!.created_at,
            ),
            updated_at: selected.updated_at,
          });
          for (const pluginId of new Set(rows.map((row) => row.plugin_id))) {
            const source = rows.find((row) => row.plugin_id === pluginId)!;
            await transaction<LocalClientScopeRow>(scopeTableName).insert({
              auth_id: selected.id,
              plugin_id: pluginId,
              created_at: source.created_at,
            });
          }
        }
      });
      return;
    }
    if (!exists) {
      await this.createLocalClientAuthorizationTables(database);
      return;
    }
    if (!(await database.schema.hasColumn(tableName, 'device_name'))) {
      await database.schema.alterTable(tableName, (table) => table.text('device_name'));
    }
    if (!(await database.schema.hasTable(scopeTableName))) {
      await this.createLocalClientScopeTable(database);
      return;
    }
    if (!(await database.schema.hasColumn(scopeTableName, 'auth_id'))) {
      if (!(await database.schema.hasColumn(scopeTableName, 'authorization_id'))) {
        throw new Error('本地客户端授权范围表结构无法识别。');
      }
      const scopeRows = await database<LegacyLocalClientScopeRow>(scopeTableName).select('*');
      await database.transaction(async (transaction) => {
        await transaction.schema.dropTable(scopeTableName);
        await this.createLocalClientScopeTable(transaction);
        if (scopeRows.length) {
          await transaction<LocalClientScopeRow>(scopeTableName).insert(
            scopeRows.map((row) => ({
              auth_id: row.authorization_id,
              plugin_id: row.plugin_id,
              created_at: row.created_at,
            })),
          );
        }
      });
    }
  }

  private async createLocalClientAuthorizationTables(database: Knex | Knex.Transaction) {
    await database.schema.createTable('local_client_authorizations', (table) => {
      table.text('id').primary();
      table.text('client_id').notNullable();
      table.text('installation_id').notNullable();
      table.text('display_name').notNullable();
      table.text('device_name');
      table.text('token_hash').notNullable().unique();
      table.text('created_at').notNullable();
      table.text('updated_at').notNullable();
      table.unique(['client_id', 'installation_id'], { indexName: 'local_client_identity_unique' });
    });
    await this.createLocalClientScopeTable(database);
  }

  private async createLocalClientScopeTable(database: Knex | Knex.Transaction) {
    await database.schema.createTable('local_client_authorization_scopes', (table) => {
      table.text('auth_id').notNullable();
      table.text('plugin_id').notNullable();
      table.text('created_at').notNullable();
      table.primary(['auth_id', 'plugin_id']);
      table.foreign('auth_id').references('id').inTable('local_client_authorizations').onDelete('CASCADE');
      table.index(['plugin_id', 'auth_id'], 'local_client_scope_plugin_index');
    });
  }

  private async loadCachedState() {
    const database = this.getDatabase();
    await database<SettingRow>('app_settings')
      .whereIn('key', [
        'encrypted_transcription_api_key',
        'transcription_model',
        'transcription_base_url',
        'encrypted_chat_model_configuration',
        'terminal_id',
        'encrypted_token',
      ])
      .delete();
    const settings = new Map(
      (await database<SettingRow>('app_settings').select('*')).map((row) => [row.key, row.value]),
    );
    const language = settings.get('language_preference');
    const completionNotification = settings.get('assistant_completion_notification');
    const homeRemindersNotification = settings.get('home_reminders_notification');
    const workmateMessagesNotification = settings.get('workmate_messages_notification');
    this.value = {
      encryptedCloudSession: settings.get('encrypted_cloud_session'),
      encryptedPluginConfigurations: settings.get('encrypted_plugin_configurations'),
      encryptedPluginSecrets: settings.get('encrypted_plugin_secrets'),
      encryptedPluginData: settings.get('encrypted_plugin_data'),
      preventSystemSleep: settings.get('prevent_system_sleep') === 'true',
      warnBeforeQuitting: settings.get('warn_before_quitting') !== 'false',
      telemetryEnabled: settings.get('telemetry_enabled') !== 'false',
      builtinTerminalEnabled: settings.get('builtin_terminal_enabled') !== 'false',
      agentApprovalMode: parseBuiltinAgentApprovalMode(settings.get('agent_approval_mode')),
      workbenchMcpEnabled: settings.get('workbench_mcp_enabled') !== 'false',
      autoUpdatePlugins: settings.get('auto_update_plugins') !== 'false',
      pluginDevelopmentEnabled: settings.get('plugin_development_enabled') === 'true',
      systemNotificationsEnabled: settings.get('system_notifications_enabled') !== 'false',
      assistantCompletionNotification:
        completionNotification === 'never' || completionNotification === 'always' || completionNotification === 'unfocused'
          ? completionNotification
          : 'unfocused',
      assistantQuestionNotification: settings.get('assistant_question_notification') !== 'false',
      homeRemindersNotification:
        homeRemindersNotification === 'never' ||
        homeRemindersNotification === 'unfocused' ||
        homeRemindersNotification === 'always'
          ? homeRemindersNotification
          : 'always',
      workmateMessagesNotification:
        workmateMessagesNotification === 'never' ||
        workmateMessagesNotification === 'mentions_only' ||
        workmateMessagesNotification === 'all'
          ? workmateMessagesNotification
          : 'all',
      workmateReceiptsNotification: settings.get('workmate_receipts_notification') !== 'false',
      browserHandoverNotification: settings.get('browser_handover_notification') !== 'false',
      badgeCountEnabled: settings.get('badge_count_enabled') !== 'false',
      notificationSound: settings.get('notification_sound') === 'silent' ? 'silent' : 'default',
      languagePreference: language === 'zh-CN' || language === 'en-US' ? language : 'system',
      themePreference:
        settings.get('theme_preference') === 'light' || settings.get('theme_preference') === 'dark'
          ? (settings.get('theme_preference') as SeedThemePreference)
          : 'system',
      themeBindings: normalizeThemeBindings(settings.get('theme_bindings')),
      activeOrganizationSelection: parseActiveOrganizationSelection(settings.get('active_organization_id')),
      lastSeenChangelogVersion: settings.get('last_seen_changelog_version')?.trim() || null,
      meetingSettings: normalizeMeetingSettings(settings.get('meeting_settings')),
    };
    this.recentAudit = await this.loadRecentAudit();
  }

  private getDatabase() {
    if (!this.database) throw new Error('客户端数据库尚未初始化。');
    return this.database;
  }
  private async setSetting(key: string, value?: string) {
    const table = this.getDatabase()<SettingRow>('app_settings');
    if (value === undefined) await table.where({ key }).delete();
    else await table.insert({ key, value }).onConflict('key').merge({ value });
  }
  private async loadRecentAudit(limit = 50) {
    return await this.observations.loadRecentAudit(limit);
  }

  private async readPragmaNumber(database: Knex, name: string): Promise<number> {
    const rows = (await database.raw(`PRAGMA ${name}`)) as unknown;
    if (typeof rows === 'number') return rows;
    if (Array.isArray(rows) && rows.length > 0 && rows[0] && typeof rows[0] === 'object') {
      const value = (rows[0] as Record<string, unknown>)[name];
      return typeof value === 'number' ? value : 0;
    }
    return 0;
  }

  private async cleanupLegacyObservationTableIfNeeded(): Promise<void> {
    try {
      const migration = await this.observations.waitForLegacyMigration();
      if (this.closed || !this.database) return;
      if (migration.status === 'migrated') {
        const migratedRecent = await this.loadRecentAudit();
        if (!this.closed && migratedRecent.length) {
          const seenIds = new Set(this.recentAudit.map((entry) => entry.id));
          const merged = [...this.recentAudit, ...migratedRecent.filter((entry) => !seenIds.has(entry.id))];
          merged.sort((left, right) => right.timestamp.localeCompare(left.timestamp) || right.id.localeCompare(left.id));
          this.recentAudit = merged.slice(0, 50);
        }
      }
      if (!migration.hadLegacyTable || migration.status === 'failed' || migration.status === 'none') return;
      const database = this.database;
      if (!(await database.schema.hasTable('observation_records'))) return;
      await database.schema.dropTableIfExists('observation_records');
      const freelistBytes =
        (await this.readPragmaNumber(database, 'freelist_count')) *
        (await this.readPragmaNumber(database, 'page_size'));
      if (freelistBytes >= 16 * 1024 * 1024) {
        if ((await this.readPragmaNumber(database, 'auto_vacuum')) === 0) {
          await database.raw('PRAGMA auto_vacuum = INCREMENTAL');
        }
        await database.raw('VACUUM');
      } else {
        await database.raw('PRAGMA wal_checkpoint(TRUNCATE)');
      }
    } catch (error) {
      if (this.closed) return;
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(`Legacy observation table cleanup skipped: ${message}\n`);
    }
  }

  async readFeatureFlagsCache(distributionId: string): Promise<string | undefined> {
    const row = await this.getDatabase()<SettingRow>('app_settings')
      .where({ key: `feature_flags:${distributionId}` })
      .first('value');
    return row?.value;
  }

  async writeFeatureFlagsCache(distributionId: string, value: string) {
    await this.setSetting(`feature_flags:${distributionId}`, value);
  }

  async clearFeatureFlagsCache(distributionId: string) {
    await this.getDatabase()('app_settings').where({ key: `feature_flags:${distributionId}` }).delete();
  }

  async readAnnouncementIds(userId: string): Promise<string[]> {
    const prefix = `announcement_read:${userId}:`;
    const rows = await this.getDatabase()<SettingRow>('app_settings').where('key', 'like', `${prefix}%`).select('key');
    return rows.map((row) => row.key.slice(prefix.length));
  }

  async markAnnouncementRead(userId: string, id: string) {
    await this.setSetting(`announcement_read:${userId}:${id}`, new Date().toISOString());
  }

  cloudSession(): CloudSessionCredential | undefined {
    if (!this.value.encryptedCloudSession || !safeStorage.isEncryptionAvailable()) return undefined;
    try {
      const value = JSON.parse(
        safeStorage.decryptString(Buffer.from(this.value.encryptedCloudSession, 'base64')),
      ) as CloudSessionCredential;
      if (
        !value.accessToken ||
        !value.refreshToken ||
        !value.accessExpiresAt ||
        !value.refreshExpiresAt ||
        !value.user?.id ||
        !value.user.displayName
      )
        return undefined;
      return value;
    } catch {
      return undefined;
    }
  }
  async setCloudSession(session: CloudSessionCredential) {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('当前系统无法安全保存登录凭据。');
    const encrypted = safeStorage.encryptString(JSON.stringify(session)).toString('base64');
    await this.setSetting('encrypted_cloud_session', encrypted);
    this.value.encryptedCloudSession = encrypted;
  }
  async clearCloudSession() {
    await this.setSetting('encrypted_cloud_session');
    this.value.encryptedCloudSession = undefined;
  }
  preventSystemSleep() {
    return this.value.preventSystemSleep;
  }
  telemetryEnabled() {
    return this.value.telemetryEnabled;
  }
  async setTelemetryEnabled(enabled: boolean) {
    await this.setSetting('telemetry_enabled', JSON.stringify(enabled));
    this.value.telemetryEnabled = enabled;
  }
  builtinTerminalEnabled() {
    return this.value.builtinTerminalEnabled;
  }
  async setBuiltinTerminalEnabled(enabled: boolean) {
    await this.setSetting('builtin_terminal_enabled', JSON.stringify(enabled));
    this.value.builtinTerminalEnabled = enabled;
  }
  agentApprovalMode(): BuiltinAgentApprovalMode {
    return this.value.agentApprovalMode;
  }
  async setAgentApprovalMode(mode: BuiltinAgentApprovalMode) {
    const normalized = parseBuiltinAgentApprovalMode(mode);
    await this.setSetting('agent_approval_mode', normalized);
    this.value.agentApprovalMode = normalized;
  }
  workbenchMcpEnabled() {
    return this.value.workbenchMcpEnabled;
  }
  async setWorkbenchMcpEnabled(enabled: boolean) {
    await this.setSetting('workbench_mcp_enabled', JSON.stringify(enabled));
    this.value.workbenchMcpEnabled = enabled;
  }
  pluginDevelopmentEnabled() {
    return this.value.pluginDevelopmentEnabled;
  }
  async setPluginDevelopmentEnabled(enabled: boolean) {
    await this.setSetting('plugin_development_enabled', JSON.stringify(enabled));
    this.value.pluginDevelopmentEnabled = enabled;
  }
  autoUpdatePlugins() {
    return this.value.autoUpdatePlugins;
  }
  async setAutoUpdatePlugins(enabled: boolean) {
    await this.setSetting('auto_update_plugins', JSON.stringify(enabled));
    this.value.autoUpdatePlugins = enabled;
  }
  meetingSettings(): MeetingSettings {
    return { ...this.value.meetingSettings };
  }
  async setMeetingSettings(patch: Partial<MeetingSettings>): Promise<MeetingSettings> {
    const next = normalizeMeetingSettings({
      ...this.value.meetingSettings,
      ...patch,
    });
    await this.setSetting('meeting_settings', JSON.stringify(next));
    this.value.meetingSettings = next;
    return { ...next };
  }
  systemNotificationsEnabled() {
    return this.value.systemNotificationsEnabled;
  }
  async setSystemNotificationsEnabled(enabled: boolean) {
    await this.setSetting('system_notifications_enabled', JSON.stringify(enabled));
    this.value.systemNotificationsEnabled = enabled;
  }
  notificationPreferences(): SeedNotificationPreferences {
    return {
      assistantCompletion: this.value.assistantCompletionNotification,
      assistantQuestion: this.value.assistantQuestionNotification,
      homeReminders: this.value.homeRemindersNotification,
      workmateMessages: this.value.workmateMessagesNotification,
      workmateReceipts: this.value.workmateReceiptsNotification,
      browserHandover: this.value.browserHandoverNotification,
      badgeEnabled: this.value.badgeCountEnabled,
      sound: this.value.notificationSound,
    };
  }
  async setNotificationPreferences(
    patch: Partial<SeedNotificationPreferences>,
  ): Promise<SeedNotificationPreferences> {
    if (patch.assistantCompletion !== undefined) {
      await this.setSetting('assistant_completion_notification', patch.assistantCompletion);
      this.value.assistantCompletionNotification = patch.assistantCompletion;
    }
    if (patch.assistantQuestion !== undefined) {
      await this.setSetting('assistant_question_notification', JSON.stringify(patch.assistantQuestion));
      this.value.assistantQuestionNotification = patch.assistantQuestion;
    }
    if (patch.homeReminders !== undefined) {
      await this.setSetting('home_reminders_notification', patch.homeReminders);
      this.value.homeRemindersNotification = patch.homeReminders;
    }
    if (patch.workmateMessages !== undefined) {
      await this.setSetting('workmate_messages_notification', patch.workmateMessages);
      this.value.workmateMessagesNotification = patch.workmateMessages;
    }
    if (patch.workmateReceipts !== undefined) {
      await this.setSetting('workmate_receipts_notification', JSON.stringify(patch.workmateReceipts));
      this.value.workmateReceiptsNotification = patch.workmateReceipts;
    }
    if (patch.browserHandover !== undefined) {
      await this.setSetting('browser_handover_notification', JSON.stringify(patch.browserHandover));
      this.value.browserHandoverNotification = patch.browserHandover;
    }
    if (patch.badgeEnabled !== undefined) {
      await this.setSetting('badge_count_enabled', JSON.stringify(patch.badgeEnabled));
      this.value.badgeCountEnabled = patch.badgeEnabled;
    }
    if (patch.sound !== undefined) {
      await this.setSetting('notification_sound', patch.sound);
      this.value.notificationSound = patch.sound;
    }
    return this.notificationPreferences();
  }
  async setPreventSystemSleep(enabled: boolean) {
    await this.setSetting('prevent_system_sleep', JSON.stringify(enabled));
    this.value.preventSystemSleep = enabled;
  }
  warnBeforeQuitting() {
    return this.value.warnBeforeQuitting;
  }
  async setWarnBeforeQuitting(enabled: boolean) {
    await this.setSetting('warn_before_quitting', JSON.stringify(enabled));
    this.value.warnBeforeQuitting = enabled;
  }
  languagePreference() {
    return this.value.languagePreference;
  }
  async setLanguagePreference(preference: SeedLanguagePreference) {
    await this.setSetting('language_preference', preference);
    this.value.languagePreference = preference;
  }
  themePreference() {
    return this.value.themePreference;
  }
  async setThemePreference(preference: SeedThemePreference) {
    await this.setSetting('theme_preference', preference);
    this.value.themePreference = preference;
  }

  themeBindings(): SeedThemeBindings {
    return {
      light: this.value.themeBindings.light ? { ...this.value.themeBindings.light } : null,
      dark: this.value.themeBindings.dark ? { ...this.value.themeBindings.dark } : null,
    };
  }

  async setThemeBindings(bindings: SeedThemeBindings) {
    const normalized = normalizeThemeBindings(bindings);
    await this.setSetting('theme_bindings', JSON.stringify(normalized));
    this.value.themeBindings = normalized;
  }
  lastSeenChangelogVersion(): string | null {
    return this.value.lastSeenChangelogVersion;
  }
  async setLastSeenChangelogVersion(version: string) {
    const normalized = version.trim() || null;
    await this.setSetting('last_seen_changelog_version', normalized ?? undefined);
    this.value.lastSeenChangelogVersion = normalized;
  }
  activeOrganizationId(userId?: string): string | null {
    const selected = this.value.activeOrganizationSelection;
    if (!selected) return null;
    if (userId && selected.userId !== userId) return null;
    return selected.organizationId;
  }
  activeOrganizationName(userId?: string): string | null {
    const selected = this.value.activeOrganizationSelection;
    if (!selected) return null;
    if (userId && selected.userId !== userId) return null;
    return selected.organizationName?.trim() || null;
  }
  async setActiveOrganizationId(userId: string, organizationId: string | null, organizationName?: string | null) {
    const normalizedUserId = userId.trim();
    const normalizedOrgId = organizationId?.trim() || null;
    const normalizedOrgName = organizationName?.trim() || undefined;
    if (!normalizedUserId || !normalizedOrgId) {
      await this.setSetting('active_organization_id', undefined);
      this.value.activeOrganizationSelection = null;
      return;
    }
    const next = {
      userId: normalizedUserId,
      organizationId: normalizedOrgId,
      ...(normalizedOrgName ? { organizationName: normalizedOrgName } : {}),
    };
    await this.setSetting('active_organization_id', JSON.stringify(next));
    this.value.activeOrganizationSelection = next;
  }
  private decodePluginStorage<T>(encrypted: string | undefined): Record<string, T> {
    if (encrypted === undefined) return {};
    if (!safeStorage.isEncryptionAvailable())
      throw Object.assign(new Error('插件安全存储暂不可用，未修改任何数据。'), { code: 'plugin_storage_unavailable' });
    try {
      const value: unknown = JSON.parse(safeStorage.decryptString(Buffer.from(encrypted, 'base64')));
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('Invalid encrypted storage format.');
      return value as Record<string, T>;
    } catch (cause) {
      throw Object.assign(new Error('无法读取插件安全存储，未修改任何数据。', { cause }), {
        code: 'plugin_storage_unreadable',
      });
    }
  }
  private pluginStorageWrites: Promise<unknown> = Promise.resolve();
  private validatePluginStorage(key: string, records: Record<string, unknown>) {
    const object = (value: unknown): value is Record<string, unknown> =>
      Boolean(value && typeof value === 'object' && !Array.isArray(value));
    const strings = (value: unknown) => object(value) && Object.values(value).every((item) => typeof item === 'string');
    // Configuration JSON has already been serialized in encrypted storage. Its business schema belongs to the plugin.
    if (key === 'encrypted_plugin_configurations') return;
    for (const value of Object.values(records)) {
      if (!object(value))
        throw Object.assign(new Error('插件安全存储记录格式不受支持，未修改任何数据。'), {
          code: 'plugin_storage_schema_unsupported',
        });
      let valid = true;
      if (key === 'encrypted_plugin_secrets') valid = strings(value);
      if (key === 'encrypted_plugin_data')
        valid =
          valid && Number.isSafeInteger(value.revision) && Number(value.revision) > 0 && Object.hasOwn(value, 'data');
      if (!valid)
        throw Object.assign(new Error('插件安全存储记录格式不受支持，未修改任何数据。'), {
          code: 'plugin_storage_schema_unsupported',
        });
    }
  }
  private mutatePluginStorage<T>(
    key: string,
    cacheKey: 'encryptedPluginConfigurations' | 'encryptedPluginSecrets' | 'encryptedPluginData',
    mutate: (value: Record<string, T>) => void,
  ) {
    const operation = this.pluginStorageWrites
      .catch(() => undefined)
      .then(async () => {
        if (!safeStorage.isEncryptionAvailable())
          throw Object.assign(new Error('当前系统无法安全保存插件数据。'), { code: 'plugin_storage_unavailable' });
        const encrypted = await this.getDatabase().transaction(async (transaction) => {
          // Read the authoritative row inside the write transaction, never a stale aggregate cache.
          const row = await transaction<SettingRow>('app_settings').where({ key }).first();
          const value = this.decodePluginStorage<T>(row?.value);
          this.validatePluginStorage(key, value);
          mutate(value);
          const next = Object.keys(value).length
            ? safeStorage.encryptString(JSON.stringify(value)).toString('base64')
            : undefined;
          if (next) await transaction('app_settings').insert({ key, value: next }).onConflict('key').merge();
          else await transaction('app_settings').where({ key }).delete();
          return next;
        });
        this.value[cacheKey] = encrypted;
      });
    this.pluginStorageWrites = operation;
    return operation;
  }
  private pluginConfigurations(): Record<string, StoredPluginConfiguration> {
    const records = this.decodePluginStorage<StoredPluginConfiguration>(this.value.encryptedPluginConfigurations);
    this.validatePluginStorage('encrypted_plugin_configurations', records);
    return records;
  }
  pluginConfiguration(key: string): StoredPluginConfiguration | undefined {
    const value = this.pluginConfigurations()[key];
    return structuredClone(value);
  }
  pluginConfigurationEntries(pluginId: string): Array<{ settingId: string; value: StoredPluginConfiguration }> {
    const prefix = `${pluginId}:`;
    const entries: Array<{ settingId: string; value: StoredPluginConfiguration }> = [];
    for (const [key, value] of Object.entries(this.pluginConfigurations())) {
      if (key.startsWith(prefix)) entries.push({ settingId: key.slice(prefix.length), value: structuredClone(value) });
    }
    return entries;
  }
  async setPluginConfiguration(key: string, configuration: StoredPluginConfiguration) {
    await this.setPluginConfigurations({ [key]: configuration });
  }
  async setPluginConfigurations(updates: Record<string, StoredPluginConfiguration>, assertActive?: () => void) {
    await this.mutatePluginStorage<StoredPluginConfiguration>(
      'encrypted_plugin_configurations',
      'encryptedPluginConfigurations',
      (configurations) => {
        assertActive?.();
        Object.assign(configurations, updates);
      },
    );
  }
  async removePluginConfigurations(pluginId: string) {
    await this.mutatePluginStorage<StoredPluginConfiguration>(
      'encrypted_plugin_configurations',
      'encryptedPluginConfigurations',
      (configurations) => {
        for (const key of Object.keys(configurations)) if (key.startsWith(`${pluginId}:`)) delete configurations[key];
      },
    );
  }
  private pluginSecrets(): Record<string, Record<string, string>> {
    const records = this.decodePluginStorage<Record<string, string>>(this.value.encryptedPluginSecrets);
    this.validatePluginStorage('encrypted_plugin_secrets', records);
    return records;
  }
  pluginSecret(pluginId: string, key: string) {
    return this.pluginSecrets()[pluginId]?.[key];
  }
  pluginSecretEntries(pluginId: string): Array<{ key: string; value: string }> {
    const record = this.pluginSecrets()[pluginId];
    if (!record) return [];
    return Object.entries(record).map(([key, value]) => ({ key, value }));
  }
  async setPluginSecret(pluginId: string, key: string, value: string) {
    await this.mutatePluginStorage<Record<string, string>>(
      'encrypted_plugin_secrets',
      'encryptedPluginSecrets',
      (secrets) => {
        secrets[pluginId] = { ...(secrets[pluginId] || {}), [key]: value };
      },
    );
  }
  async removePluginSecret(pluginId: string, key: string) {
    await this.mutatePluginStorage<Record<string, string>>(
      'encrypted_plugin_secrets',
      'encryptedPluginSecrets',
      (secrets) => {
        if (!secrets[pluginId] || !(key in secrets[pluginId])) return;
        delete secrets[pluginId]![key];
        if (!Object.keys(secrets[pluginId]!).length) delete secrets[pluginId];
      },
    );
  }
  async removePluginSecrets(pluginId: string) {
    await this.mutatePluginStorage<Record<string, string>>(
      'encrypted_plugin_secrets',
      'encryptedPluginSecrets',
      (secrets) => {
        delete secrets[pluginId];
      },
    );
  }
  async loadPluginData(pluginId: string): Promise<PluginDataSnapshot> {
    const row = await this.getDatabase()<SettingRow>('app_settings').where({ key: 'encrypted_plugin_data' }).first();
    const records = this.decodePluginStorage<PluginDataSnapshot>(row?.value);
    const record = records[pluginId];
    if (!record) return { revision: 0, data: null };
    if (!Number.isSafeInteger(record.revision) || record.revision < 1 || !Object.hasOwn(record, 'data'))
      throw new Error('Invalid plugin data record.');
    return structuredClone(record);
  }
  async savePluginData(
    pluginId: string,
    data: unknown,
    expectedRevision: number,
    assertActive?: () => void,
  ): Promise<PluginDataSnapshot> {
    if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER)
      throw new Error('Invalid plugin data revision.');
    const encoded = JSON.stringify(data);
    if (encoded === undefined || Buffer.byteLength(encoded) > 2 * 1024 * 1024)
      throw new Error('Plugin data must be JSON within 2 MiB.');
    const snapshot = { revision: expectedRevision + 1, data: JSON.parse(encoded) as unknown };
    await this.mutatePluginStorage<PluginDataSnapshot>('encrypted_plugin_data', 'encryptedPluginData', (records) => {
      assertActive?.();
      if ((records[pluginId]?.revision ?? 0) !== expectedRevision)
        throw Object.assign(new Error('插件数据已更新，请重新读取后保存。'), { code: 'plugin_data_conflict' });
      records[pluginId] = snapshot;
    });
    return structuredClone(snapshot);
  }
  async removePluginData(pluginId: string) {
    await this.mutatePluginStorage<PluginDataSnapshot>('encrypted_plugin_data', 'encryptedPluginData', (records) => {
      delete records[pluginId];
    });
  }
  pluginDataIds() {
    const ids = new Set<string>();
    for (const [encrypted, configurations] of [
      [this.value.encryptedPluginConfigurations, true],
      [this.value.encryptedPluginSecrets, false],
      [this.value.encryptedPluginData, false],
    ] as const) {
      if (!encrypted) continue;
      if (!safeStorage.isEncryptionAvailable()) throw new Error('无法读取安全存储，已停止清理插件数据。');
      const value: unknown = JSON.parse(safeStorage.decryptString(Buffer.from(encrypted, 'base64')));
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw new Error('插件安全存储格式无效，已停止清理。');
      for (const key of Object.keys(value)) ids.add(configurations ? key.split(':')[0]! : key);
    }
    ids.delete(BUILTIN_AGENT_STORAGE_ID);
    ids.delete(BUILTIN_FILES_PLUGIN_ID);
    ids.delete(BUILTIN_TERMINAL_PLUGIN_ID);
    return [...ids];
  }
  async legacyAgentHarnessMigratedAt(): Promise<string | undefined> {
    const row = await this.getDatabase()<SettingRow>('app_settings')
      .where({ key: 'legacy_agent_harness_migrated_v1' })
      .first('value');
    return row?.value;
  }
  async markLegacyAgentHarnessMigrated(timestamp: string): Promise<void> {
    await this.setSetting('legacy_agent_harness_migrated_v1', timestamp);
  }
  async legacyOrgPluginMigratedAt(pluginId: string): Promise<string | undefined> {
    const row = await this.getDatabase()<SettingRow>('app_settings')
      .where({ key: `legacy_org_plugin_migrated_v1:${pluginId}` })
      .first('value');
    return row?.value;
  }
  async markLegacyOrgPluginMigrated(pluginId: string, timestamp: string): Promise<void> {
    await this.setSetting(`legacy_org_plugin_migrated_v1:${pluginId}`, timestamp);
  }
  async legacyWorkbenchOrgMigratedAt(): Promise<string | undefined> {
    const row = await this.getDatabase()<SettingRow>('app_settings')
      .where({ key: 'legacy_workbench_org_migrated_v1' })
      .first('value');
    return row?.value;
  }
  async markLegacyWorkbenchOrgMigrated(timestamp: string): Promise<void> {
    await this.setSetting('legacy_workbench_org_migrated_v1', timestamp);
  }
  async installedPluginState(): Promise<unknown | undefined> {
    const row = await this.getDatabase()<SettingRow>('app_settings').where({ key: 'installed_plugin_state' }).first();
    if (!row) return undefined;
    try {
      return JSON.parse(row.value) as unknown;
    } catch {
      throw new Error('数据库中的插件安装状态无效。');
    }
  }
  async setInstalledPluginState(state: unknown) {
    await this.setSetting('installed_plugin_state', JSON.stringify(state));
  }
  async pluginUpdateCheckpoint(account: string): Promise<unknown> {
    const row = await this.getDatabase()<SettingRow>('app_settings')
      .where({ key: `plugin_updates:${account}` })
      .first();
    if (!row) return undefined;
    try {
      return JSON.parse(row.value) as unknown;
    } catch {
      throw new Error('无法读取本机插件更新记录。');
    }
  }
  async setPluginUpdateCheckpoint(account: string, checkpoint: PluginUpdateCheckpoint) {
    await this.setSetting(`plugin_updates:${account}`, JSON.stringify(checkpoint));
  }
  async localClients(): Promise<LocalClientAuthorization[]> {
    const rows = await this.getDatabase()<LocalClientRow>('local_client_authorizations')
      .select('*')
      .orderBy('created_at', 'asc');
    const scopes = await this.getDatabase()<LocalClientScopeRow>('local_client_authorization_scopes').select('*');
    const pluginIdsByAuthorization = new Map<string, string[]>();
    for (const scope of scopes) {
      const pluginIds = pluginIdsByAuthorization.get(scope.auth_id);
      if (pluginIds) pluginIds.push(scope.plugin_id);
      else pluginIdsByAuthorization.set(scope.auth_id, [scope.plugin_id]);
    }
    return rows.map((row) => ({
      id: row.id,
      pluginIds: (pluginIdsByAuthorization.get(row.id) || []).sort(),
      clientId: row.client_id,
      installationId: row.installation_id,
      displayName: row.display_name,
      ...(row.device_name ? { deviceName: row.device_name } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));
  }
  async authorizeLocalClient(input: {
    pluginId: string;
    clientId: string;
    installationId: string;
    displayName: string;
    deviceName?: string;
    token: string;
  }) {
    const now = new Date().toISOString();
    const tokenHash = createHash('sha256').update(input.token).digest('hex');
    return await this.getDatabase().transaction(async (transaction) => {
      const existing = await transaction<LocalClientRow>('local_client_authorizations')
        .where({ client_id: input.clientId, installation_id: input.installationId })
        .first();
      const row: LocalClientRow = {
        id: existing?.id ?? randomUUID(),
        client_id: input.clientId,
        installation_id: input.installationId,
        display_name: input.displayName,
        device_name: input.deviceName ?? existing?.device_name ?? null,
        token_hash: tokenHash,
        created_at: existing?.created_at ?? now,
        updated_at: now,
      };
      await transaction<LocalClientRow>('local_client_authorizations')
        .insert(row)
        .onConflict(['client_id', 'installation_id'])
        .merge(row);
      await transaction<LocalClientScopeRow>('local_client_authorization_scopes')
        .insert({
          auth_id: row.id,
          plugin_id: input.pluginId,
          created_at: now,
        })
        .onConflict(['auth_id', 'plugin_id'])
        .ignore();
      return row.id;
    });
  }
  async localClientAuthorizationId(pluginId: string, token: string) {
    if (!token) return null;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const row = await this.getDatabase()('local_client_authorizations as authorization')
      .join('local_client_authorization_scopes as scope', 'scope.auth_id', 'authorization.id')
      .where({ 'scope.plugin_id': pluginId, 'authorization.token_hash': tokenHash })
      .select<{ id: string }[]>('authorization.id')
      .first();
    return row?.id ?? null;
  }
  async localClientAuthorizationIdForAnyScope(token: string) {
    if (!token) return null;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const row = await this.getDatabase()('local_client_authorizations as authorization')
      .join('local_client_authorization_scopes as scope', 'scope.auth_id', 'authorization.id')
      .where({ 'authorization.token_hash': tokenHash })
      .select<{ id: string }[]>('authorization.id')
      .first();
    return row?.id ?? null;
  }
  async localClientByIdentity(clientId: string, installationId: string) {
    const row = await this.getDatabase()<LocalClientRow>('local_client_authorizations')
      .where({ client_id: clientId, installation_id: installationId })
      .first();
    if (!row) return null;
    const pluginIds = (
      await this.getDatabase()<LocalClientScopeRow>('local_client_authorization_scopes').where({ auth_id: row.id })
    )
      .map((scope) => scope.plugin_id)
      .sort();
    return {
      id: row.id,
      pluginIds,
      clientId: row.client_id,
      installationId: row.installation_id,
      displayName: row.display_name,
      ...(row.device_name ? { deviceName: row.device_name } : {}),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
  async updateLocalClientMetadata(id: string, input: { displayName: string; deviceName?: string }) {
    const updatedAt = new Date().toISOString();
    await this.getDatabase()<LocalClientRow>('local_client_authorizations')
      .where({ id })
      .update({
        display_name: input.displayName,
        ...(input.deviceName ? { device_name: input.deviceName } : {}),
        updated_at: updatedAt,
      });
  }
  async matchesLocalClientToken(authorizationId: string, token: string) {
    if (!authorizationId || !token) return false;
    const tokenHash = createHash('sha256').update(token).digest('hex');
    return Boolean(
      await this.getDatabase()<LocalClientRow>('local_client_authorizations')
        .where({ id: authorizationId, token_hash: tokenHash })
        .first(),
    );
  }
  async hasLocalClientAuthorization(pluginId: string, authorizationId: string) {
    if (!authorizationId) return false;
    return Boolean(
      await this.getDatabase()<LocalClientScopeRow>('local_client_authorization_scopes')
        .where({ auth_id: authorizationId, plugin_id: pluginId })
        .first(),
    );
  }
  async copyLocalClientScopes(fromPluginId: string, toPluginId: string): Promise<number> {
    const now = new Date().toISOString();
    return await this.getDatabase().transaction(async (transaction) => {
      const existing = await transaction<LocalClientScopeRow>('local_client_authorization_scopes')
        .where({ plugin_id: fromPluginId })
        .select('auth_id');
      let copied = 0;
      for (const { auth_id: authId } of existing) {
        const already = await transaction<LocalClientScopeRow>('local_client_authorization_scopes')
          .where({ auth_id: authId, plugin_id: toPluginId })
          .first();
        if (already) continue;
        await transaction<LocalClientScopeRow>('local_client_authorization_scopes')
          .insert({ auth_id: authId, plugin_id: toPluginId, created_at: now })
          .onConflict(['auth_id', 'plugin_id'])
          .ignore();
        copied += 1;
      }
      return copied;
    });
  }
  async removePluginLocalClientAuthorizations(pluginId: string) {
    await this.getDatabase().transaction(async (transaction) => {
      const affected = await transaction<LocalClientScopeRow>('local_client_authorization_scopes')
        .where({ plugin_id: pluginId })
        .select('auth_id');
      await transaction<LocalClientScopeRow>('local_client_authorization_scopes')
        .where({ plugin_id: pluginId })
        .delete();
      for (const { auth_id: authorizationId } of affected) {
        const remainingScope = await transaction<LocalClientScopeRow>('local_client_authorization_scopes')
          .where({ auth_id: authorizationId })
          .first();
        if (!remainingScope)
          await transaction<LocalClientRow>('local_client_authorizations').where({ id: authorizationId }).delete();
      }
    });
  }

  audit() {
    return [...this.recentAudit];
  }
  async addAudit(input: Omit<AuditEntry, 'id' | 'timestamp'>) {
    const entry = await this.observations.addAudit(input);
    if (!entry.parentSpanId && entry.visibility !== 'technical')
      this.recentAudit = [entry, ...this.recentAudit].slice(0, 50);
  }
  async auditSystem(
    operation: string,
    outcome: AuditOutcome,
    summary: string,
    risk?: AuditEntry['risk'],
    metadata?: AuditEntry['metadata'],
  ) {
    await this.addAudit({
      source: 'system',
      operation,
      outcome,
      summary,
      ...(risk ? { risk } : {}),
      ...(metadata ? { metadata } : {}),
    });
  }
  async clearAudit() {
    await this.observations.clearAudit();
    this.recentAudit = [];
  }

  async queryAudit(input: AuditQueryInput = {}): Promise<AuditPage> {
    return await this.observations.queryAudit(input);
  }

  async queryUsage(): Promise<UsageSummary> {
    return await this.observations.queryUsage();
  }
  async auditForDiagnostics(startAt: string, endAt: string) {
    const count = await this.observations.countAuditForDiagnostics(startAt, endAt);
    const observations = this.observations;
    async function* entries() {
      let cursor: DiagnosticsCursor | null = null;
      while (true) {
        const page = await observations.fetchAuditForDiagnosticsPage(startAt, endAt, cursor, 500);
        for (const entry of page.entries) yield entry;
        if (!page.hasMore || !page.nextCursor) return;
        cursor = page.nextCursor;
      }
    }
    return { count, entries: entries() };
  }
  async close() {
    this.closed = true;
    await this.pluginStorageWrites.catch(() => undefined);
    await this.legacyObservationCleanup.catch(() => undefined);
    const database = this.database;
    this.database = null;
    if (database) await database.destroy();
    if (this.ownsObservations) await this.observations.close();
  }
}

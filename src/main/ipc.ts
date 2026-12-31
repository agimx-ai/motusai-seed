import { app, BrowserWindow, clipboard, ClipboardItem, ipcMain, shell } from 'electron';
import { z } from 'zod';
import {
  auditQuerySchema,
  installPluginSchema,
  mountPluginViewSchema,
  pluginIdSchema,
  terminalLogUploadRangeSchema,
  workbenchAttachmentSchema,
} from '../shared/validation';
import {
  experienceCommentCreateSchema,
  experienceCommentDeleteSchema,
  experienceCommentImageMaxBytes,
  experienceCommentImageTypes,
  experienceCommentReactionToggleSchema,
  experienceTipLikeSchema,
  experienceTipReadSchema,
  experienceTipRemovalSchema,
  experienceTipSourceSchema,
} from '../shared/experience-tips';
import { WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS } from '@motus-ai/seed-sdk/workbench/contracts';
import { ipcChannels } from '../shared/contracts';
import { macOsPrivacySettingsUrl } from '../shared/os-file-permission';
import type { SeedRuntime } from './runtime';

const usageRecordsQuerySchema = z
  .object({
    product: z.string().trim().min(1).max(64).optional(),
    modelId: z.string().trim().min(1).max(200).optional(),
    cursor: z.string().regex(/^\d+$/).optional(),
    pageSize: z.number().int().min(1).max(100).optional(),
  })
  .optional();

function assertTrustedSender(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
  if (event.senderFrame !== event.sender.mainFrame) throw new Error('拒绝来自子页面的 IPC 请求。');
  const url = event.senderFrame?.url || '';
  const trusted =
    url.startsWith('file://') || (process.env.VITE_DEV_SERVER_URL && url.startsWith(process.env.VITE_DEV_SERVER_URL));
  if (!trusted) throw new Error('拒绝来自未知页面的 IPC 请求。');
}

function handle<T extends unknown[], R>(
  channel: string,
  action: (event: Electron.IpcMainInvokeEvent, ...args: T) => R | Promise<R>,
) {
  ipcMain.handle(channel, async (event, ...args: T) => {
    assertTrustedSender(event);
    return action(event, ...args);
  });
}

export function registerIpc(runtime: SeedRuntime) {
  handle(ipcChannels.obsidianPluginStatus, (_event, force) => runtime.obsidianPluginStatus(force === true));
  handle(ipcChannels.installObsidianPlugin, () => runtime.installObsidianPlugin());
  handle(ipcChannels.pluginViewMessage, (event, token, message) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('Plugin view requires the product window.');
    return runtime.sendPluginViewMessage(window, z.string().uuid().parse(token), message);
  });
  handle(ipcChannels.mountPluginView, (event, input) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) throw new Error('Plugin view requires the product window.');
    return runtime.mountPluginView(window, mountPluginViewSchema.parse(input), event.sender);
  });
  handle(ipcChannels.unmountPluginView, (event, token, release) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window) return runtime.unmountPluginView(window, z.string().uuid().parse(token), z.boolean().optional().parse(release));
  });
  handle(ipcChannels.snapshot, () => runtime.snapshot());
  handle(ipcChannels.readExperienceTips, (_event, input) => runtime.readExperienceTips(experienceTipReadSchema.parse(input)));
  handle(ipcChannels.recordExperienceTipShare, (_event, tipId) => runtime.recordExperienceTipShare(z.uuid().parse(tipId)));
  handle(ipcChannels.setExperienceTipLike, (_event, input) => runtime.setExperienceTipLike(experienceTipLikeSchema.parse(input)));
  handle(ipcChannels.createExperienceTipComment, (_event, input) => runtime.createExperienceTipComment(experienceCommentCreateSchema.parse(input)));
  handle(ipcChannels.uploadExperienceTipCommentImage, (_event, input) => {
    const parsed = z.strictObject({
      tipId: z.uuid(),
      mimeType: z.enum(experienceCommentImageTypes),
      bytes: z.instanceof(Uint8Array).refine((value) => value.byteLength > 0 && value.byteLength <= experienceCommentImageMaxBytes),
    }).parse(input);
    return runtime.uploadExperienceTipCommentImage(parsed);
  });
  handle(ipcChannels.toggleExperienceTipCommentReaction, (_event, input) => runtime.toggleExperienceTipCommentReaction(experienceCommentReactionToggleSchema.parse(input)));
  handle(ipcChannels.deleteExperienceTipComment, (_event, input) => runtime.deleteExperienceTipComment(experienceCommentDeleteSchema.parse(input)));
  handle(ipcChannels.removeExperienceTip, (_event, input) => runtime.removeExperienceTip(experienceTipRemovalSchema.parse(input)));
  handle(ipcChannels.openExperienceTipSource, (_event, input) => runtime.openExperienceTipSource(experienceTipSourceSchema.parse(input)));
  handle(ipcChannels.personalCreditWallet, () => runtime.personalCreditWallet());
  handle(ipcChannels.personalCreditGrants, (_event, cursor) =>
    runtime.personalCreditGrants(z.string().regex(/^\d+$/).optional().parse(cursor)),
  );
  handle(ipcChannels.signIn, () => runtime.signIn());
  handle(ipcChannels.dismissAnnouncement, (_event, id) => runtime.dismissAnnouncement(z.uuid().parse(id)));
  handle(ipcChannels.activateAnnouncement, (_event, id) => runtime.activateAnnouncement(z.uuid().parse(id)));
  handle(ipcChannels.announcementBackground, (_event, id) => runtime.announcementBackground(z.uuid().parse(id)));
  handle(ipcChannels.cancelSignIn, () => runtime.cancelSignIn());
  handle(ipcChannels.logout, () => runtime.logout());
  handle(ipcChannels.openWebsite, () => runtime.openWebsite());
  handle(ipcChannels.dismissWhatsNew, (_event, version) =>
    runtime.dismissWhatsNew(z.string().max(64).optional().parse(version)),
  );
  handle(ipcChannels.readChangelog, () => runtime.readChangelog());
  handle(ipcChannels.openChangelogUrl, (_event, url) =>
    runtime.openChangelogUrl(z.string().max(2000).optional().parse(url)),
  );
  handle(ipcChannels.openPersonalWallet, () => runtime.openPersonalWallet());
  handle(ipcChannels.readProfile, () => runtime.readProfile());
  handle(ipcChannels.updateProfile, (_event, input) =>
    runtime.updateProfile(
      z
        .object({
          displayName: z.string().trim().min(1).max(120),
          username: z
            .string()
            .trim()
            .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{2,79}$/),
          avatarDataUrl: z.string().max(512_000).startsWith('data:image/webp;base64,').optional(),
        })
        .strict()
        .parse(input),
    ),
  );
  handle(ipcChannels.launchAtLogin, (_event, enabled) => runtime.setLaunchAtLogin(z.boolean().parse(enabled)));
  handle(ipcChannels.preventSystemSleep, (_event, enabled) =>
    runtime.setPreventSystemSleep(z.boolean().parse(enabled)),
  );
  handle(ipcChannels.telemetryEnabled, (_event, enabled) =>
    runtime.setTelemetryEnabled(z.boolean().parse(enabled)),
  );
  handle(ipcChannels.builtinTerminalEnabled, (_event, enabled) =>
    runtime.setBuiltinTerminalEnabled(z.boolean().parse(enabled)),
  );
  handle(ipcChannels.agentApprovalMode, (_event, mode) =>
    runtime.setAgentApprovalMode(z.enum(['request_approval', 'auto_write', 'full_access']).parse(mode)),
  );
  handle(ipcChannels.workbenchMcpEnabled, (_event, enabled) =>
    runtime.setWorkbenchMcpEnabled(z.boolean().parse(enabled)),
  );
  handle(ipcChannels.externalWorkbenchStatus, () => runtime.getExternalWorkbenchAgentStatus());
  handle(ipcChannels.setupCodexWorkbench, () => runtime.setupCodexWorkbench());
  handle(ipcChannels.setupAntigravityWorkbench, () => runtime.setupAntigravityWorkbench());
  handle(ipcChannels.setupWorkbuddyWorkbench, () => runtime.setupWorkbuddyWorkbench());
  handle(ipcChannels.autoUpdatePlugins, (_event, enabled) => runtime.setAutoUpdatePlugins(z.boolean().parse(enabled)));
  handle(ipcChannels.pluginDevelopmentEnabled, (_event, enabled) =>
    runtime.setPluginDevelopmentEnabled(z.boolean().parse(enabled)),
  );
  handle(ipcChannels.systemNotificationsEnabled, (_event, enabled) =>
    runtime.setSystemNotificationsEnabled(z.boolean().parse(enabled)),
  );
  handle(ipcChannels.notificationPreferences, (_event, patch) =>
    runtime.setNotificationPreferences(
      z
        .object({
          assistantCompletion: z.enum(['never', 'unfocused', 'always']).optional(),
          assistantQuestion: z.boolean().optional(),
          homeReminders: z.enum(['never', 'unfocused', 'always']).optional(),
          workmateMessages: z.enum(['all', 'mentions_only', 'never']).optional(),
          workmateReceipts: z.boolean().optional(),
          browserHandover: z.boolean().optional(),
          badgeEnabled: z.boolean().optional(),
          sound: z.enum(['default', 'silent']).optional(),
        })
        .strict()
        .parse(patch),
    ),
  );
  handle(ipcChannels.languagePreference, (_event, preference) =>
    runtime.setLanguagePreference(z.enum(['system', 'zh-CN', 'en-US']).parse(preference)),
  );
  handle(ipcChannels.themePreference, (_event, preference) =>
    runtime.setThemePreference(z.enum(['light', 'dark', 'system']).parse(preference)),
  );
  handle(ipcChannels.setThemeBinding, (_event, target, selection, switchAppearance) =>
    runtime.setThemeBinding(
      z.enum(['light', 'dark', 'both']).parse(target),
      z
        .object({
          pluginId: pluginIdSchema,
          themeId: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
        })
        .strict()
        .nullable()
        .parse(selection),
      z.enum(['light', 'dark']).optional().parse(switchAppearance),
    ),
  );
  handle(ipcChannels.resetThemes, () => runtime.resetThemes());
  handle(ipcChannels.checkForUpdates, () => runtime.checkForUpdates());
  handle(ipcChannels.downloadUpdate, () => runtime.downloadUpdate());
  handle(ipcChannels.installUpdate, () => runtime.installUpdate());
  handle(ipcChannels.clearAudit, () => runtime.clearAudit());
  handle(ipcChannels.queryAudit, (_event, input) => runtime.queryAudit(auditQuerySchema.parse(input)));
  handle(ipcChannels.queryUsage, () => runtime.queryUsage());
  handle(ipcChannels.queryUsageRecords, (_event, input) =>
    runtime.queryUsageRecords(usageRecordsQuerySchema.parse(input)),
  );
  handle(ipcChannels.uploadLogs, (_event, input) => runtime.uploadLogs(terminalLogUploadRangeSchema.parse(input)));
  handle(ipcChannels.exportLogs, (_event, input) => runtime.exportLogs(terminalLogUploadRangeSchema.parse(input)));
  handle(ipcChannels.cancelLogUpload, () => runtime.cancelLogUpload());
  handle(ipcChannels.refreshPluginCatalog, () => runtime.refreshPluginCatalog());
  handle(ipcChannels.loadMorePluginCatalog, () => runtime.loadMorePluginCatalog());
  handle(ipcChannels.searchPluginCatalog, (_event, query, cursor) =>
    runtime.searchPluginCatalog(z.string().max(500).parse(query), z.string().max(1_000).optional().parse(cursor)),
  );
  handle(ipcChannels.setActiveOrganization, (_event, organizationId) =>
    runtime.setActiveOrganization(z.string().uuid().parse(organizationId)),
  );
  handle(ipcChannels.installPlugin, (_event, pluginId, version) => {
    const input = installPluginSchema.parse({ pluginId, version });
    return runtime.installPlugin(input.pluginId, input.version);
  });
  handle(ipcChannels.updateAllPlugins, () => runtime.updateAllPlugins());
  handle(ipcChannels.cancelPluginInstall, (_event, pluginId) =>
    runtime.cancelPluginInstall(pluginIdSchema.parse(pluginId)),
  );
  handle(ipcChannels.uninstallPlugin, (_event, pluginId) => runtime.uninstallPlugin(pluginIdSchema.parse(pluginId)));
  handle(ipcChannels.agentSettingsSnapshot, (_event, options?: { forceRefresh?: boolean }) =>
    runtime.agentSettingsSnapshot(options),
  );
  handle(ipcChannels.requestNavigation, (_event, target) => {
    const parsed = z
      .union([
        z.object({ destination: z.literal('agent-settings') }).strict(),
        z
          .object({
            destination: z.literal('plugins'),
            pluginId: z.string().min(1).max(200).optional(),
            query: z.string().max(200).optional(),
          })
          .strict(),
      ])
      .parse(target);
    return runtime.requestNavigation(parsed);
  });
  handle(ipcChannels.agentSelectDefaultModel, (_event, profileId) =>
    runtime.callBuiltinAgent({ type: 'models.select_default', profile_id: z.string().min(1).max(128).parse(profileId) }),
  );
  handle(ipcChannels.agentSaveDualModelRouting, (_event, input) => {
    const parsed = z
      .object({
        enabled: z.boolean(),
        planner_model_profile_id: z.string().max(128),
        executor_model_profile_id: z.string().max(128),
      })
      .strict()
      .parse(input);
    return runtime.callBuiltinAgent({ type: 'models.save_dual_routing', ...parsed });
  });
  handle(ipcChannels.agentSaveCustomModels, (_event, input) => {
    const parsed = z
      .object({
        profiles: z
          .array(
            z
              .object({
                id: z.string().min(1).max(128).optional(),
                provider: z.enum([
                  'openai',
                  'anthropic',
                  'google',
                  'openrouter',
                  'openai-completions',
                  'dashscope',
                  'deepseek',
                  'xiaomi',
                ]),
                model: z.string().trim().min(1).max(200),
                base_url: z.string().max(1024).optional(),
                api_key: z.string().max(2048).optional(),
                context_window: z.number().int().min(4_096).max(10_000_000).optional(),
                max_output_tokens: z.number().int().min(256).max(1_000_000).optional(),
              })
              .strict(),
          )
          .max(64),
        default_profile_id: z.string().max(128).optional(),
      })
      .strict()
      .parse(input);
    return runtime.callBuiltinAgent({ type: 'models.save_custom', ...parsed });
  });
  handle(ipcChannels.agentSetMemoryMode, (_event, mode) =>
    runtime.callBuiltinAgent({ type: 'memory.set_mode', mode: z.enum(['manual', 'read_only', 'off']).parse(mode) }),
  );
  handle(ipcChannels.agentUpsertMemory, (_event, input) => {
    const parsed = z
      .object({
        id: z.string().uuid().optional(),
        expected_revision: z.number().int().min(0).optional(),
        content: z.string().min(1).max(2000),
        category: z.enum(['preference', 'fact', 'convention']).optional(),
        layer: z.enum(['identity', 'principle', 'recent']).optional(),
        status: z.enum(['proposed', 'confirmed']).optional(),
        locked: z.boolean().optional(),
        expires_at: z.string().nullable().optional(),
      })
      .strict()
      .parse(input);
    return runtime.callBuiltinAgent({ type: 'memory.upsert', ...parsed, source: { kind: 'management' } });
  });
  handle(ipcChannels.agentConfirmMemory, (_event, id, expectedRevision) =>
    runtime.callBuiltinAgent({
      type: 'memory.confirm',
      id: z.string().uuid().parse(id),
      expected_revision: z.number().int().min(0).parse(expectedRevision),
    }),
  );
  handle(ipcChannels.agentRejectMemory, (_event, id, expectedRevision) =>
    runtime.agentRejectMemory(
      z.string().uuid().parse(id),
      z.number().int().min(0).parse(expectedRevision),
    ),
  );
  handle(ipcChannels.agentRemoveMemory, (_event, id, expectedRevision) =>
    runtime.callBuiltinAgent({
      type: 'memory.remove',
      id: z.string().uuid().parse(id),
      expected_revision: z.number().int().min(0).parse(expectedRevision),
    }),
  );
  handle(ipcChannels.agentClearMemory, (_event, expectedRevision) =>
    runtime.callBuiltinAgent({
      type: 'memory.clear',
      expected_revision: z.number().int().min(0).parse(expectedRevision),
    }),
  );
  handle(ipcChannels.agentRemoveSkill, (_event, id) =>
    runtime.callBuiltinAgent({ type: 'skills.remove', id: z.string().regex(/^[a-z][a-z0-9-]{1,63}$/).parse(id) }),
  );
  handle(ipcChannels.workbenchCall, (_event, operation) => {
    const parsed = z.object({ type: z.string().min(1).max(64) }).passthrough().parse(operation);
    return runtime.workbenchCall(parsed as import('../shared/workbench').WorkbenchRuntimeOperation);
  });
  handle(ipcChannels.workbenchTemplateCall, (_event, operation) => {
    const parsed = z.object({ kind: z.string().min(1).max(64) }).passthrough().parse(operation);
    return runtime.workbenchTemplateCall(
      parsed as import('../shared/workbench-templates').WorkbenchTemplateOperation,
    );
  });
  handle(ipcChannels.workbenchPickSeedAppFile, () => runtime.workbenchPickSeedAppFile());
  handle(ipcChannels.workbenchSaveSeedAppFile, (_event, defaultFileName) =>
    runtime.workbenchSaveSeedAppFile(z.string().max(120).optional().parse(defaultFileName)),
  );
  handle(ipcChannels.workbenchOpenExportedFile, (_event, input) =>
    runtime.workbenchOpenExportedFile(
      z.object({ filePath: z.string().min(1).max(4_096), reveal: z.boolean().optional() }).strict().parse(input),
    ),
  );
  handle(ipcChannels.workbenchReadSessionImage, (_event, input) =>
    runtime.workbenchReadSessionImage(
      z
        .object({
          appId: z.string().min(1).max(64).optional(),
          profile: z.enum(['workbench-build', 'workbench-copilot']),
          sessionId: z.string().min(1).max(128),
          uri: z.string().startsWith('motusai-tool-image:').max(512),
        })
        .strict()
        .parse(input),
    ),
  );
  handle(ipcChannels.workbenchListDatasets, (_event, input) => {
    const parsed = z.object({ refresh: z.boolean().optional() }).strict().optional().parse(input);
    return runtime.workbenchListDatasets(parsed);
  });
  handle(ipcChannels.workbenchListMentionSources, (_event, input) => {
    const parsed = z
      .object({
        query: z.string().max(200).optional(),
        sourceKey: z.string().min(1).max(256).optional(),
        parentId: z.string().max(1024).optional(),
        mode: z.enum(['flat', 'hierarchy']).optional(),
        refresh: z.boolean().optional(),
      })
      .strict()
      .optional()
      .parse(input);
    return runtime.workbenchListMentionSources(parsed);
  });
  handle(ipcChannels.workbenchBuildSession, (_event, input) => {
    const parsed = z
      .object({
        appId: z.string().min(1).max(64).optional(),
        profile: z.enum(['workbench-build', 'workbench-copilot']).optional(),
        sessionId: z.string().min(1).max(128).optional(),
        reset: z.boolean().optional(),
      })
      .strict()
      .parse(input ?? {});
    return runtime.workbenchBuildSession(parsed);
  });
  handle(ipcChannels.workbenchListSessions, (_event, input) => {
    const parsed = z
      .object({
        appId: z.string().min(1).max(64).optional(),
        profile: z.enum(['workbench-build', 'workbench-copilot']).optional(),
        limit: z.number().int().min(1).max(50).optional(),
      })
      .strict()
      .parse(input ?? {});
    return runtime.workbenchListSessions(parsed);
  });
  handle(ipcChannels.workbenchDeleteSession, (_event, input) => {
    const parsed = z
      .object({
        appId: z.string().min(1).max(64).optional(),
        profile: z.enum(['workbench-build', 'workbench-copilot']).optional(),
        sessionId: z.string().min(1).max(128),
      })
      .strict()
      .parse(input);
    return runtime.workbenchDeleteSession(parsed);
  });
  handle(ipcChannels.workbenchBuildSubmit, (_event, input) => {
    const parsed = z
      .object({
        appId: z.string().min(1).max(64).optional(),
        profile: z.enum(['workbench-build', 'workbench-copilot']).optional(),
        text: z.string().trim().min(1).max(50_000),
        model: z.string().min(1).max(200).optional(),
        thinking: z.string().min(1).max(64).optional(),
        buildMode: z.enum(['direct', 'plan']).optional(),
        approvalMode: z.enum(['request_approval', 'auto_write', 'full_access']).optional(),
        attachments: z.array(workbenchAttachmentSchema).max(64).optional(),
        stylePrompt: z.string().max(4_000).optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchBuildSubmit(parsed);
  });
  handle(ipcChannels.workbenchBuildPoll, (_event, input) => {
    const parsed = z
      .object({
        runId: z.string().min(1).max(256),
        after: z.number().int().min(0).optional(),
        waitMs: z.number().int().min(0).max(30_000).optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchBuildPoll(parsed);
  });
  handle(ipcChannels.workbenchBuildCancel, (_event, runId) =>
    runtime.workbenchBuildCancel(z.string().min(1).max(256).parse(runId)),
  );
  handle(ipcChannels.workbenchBuildSteer, (_event, input) => {
    const parsed = z
      .object({
        runId: z.string().min(1).max(256),
        text: z.string().trim().min(1).max(50_000),
        attachments: z.array(workbenchAttachmentSchema).max(64).optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchBuildSteer(parsed);
  });
  handle(ipcChannels.workbenchBuildAnswerQuestion, (_event, input) => {
    const parsed = z
      .object({
        runId: z.string().min(1).max(256),
        questionId: z.string().min(1).max(256),
        answers: z
          .array(
            z
              .object({
                question_id: z.string().min(1).max(128),
                question: z.string().min(1).max(1_000),
                selected: z.array(z.string().max(240)).max(12),
                other_text: z.string().max(2_000).optional(),
              })
              .strict(),
          )
          .max(10),
        skipped: z.boolean().optional(),
        model: z.string().min(1).max(200).optional(),
        thinking: z.string().min(1).max(64).optional(),
        approvalMode: z.enum(['request_approval', 'auto_write', 'full_access']).optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchBuildAnswerQuestion(parsed);
  });
  handle(ipcChannels.workbenchBuildRespondCapabilityApproval, (_event, input) => {
    const parsed = z
      .object({
        runId: z.string().min(1).max(256),
        approvalId: z.string().min(1).max(256),
        allowed: z.boolean(),
        allowForRun: z.boolean().optional(),
        feedback: z.string().max(1000).optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchBuildRespondCapabilityApproval(parsed);
  });
  handle(ipcChannels.workbenchCopilotSync, (_event, input) => {
    const copilotConfigSchema = z
      .object({
        name: z.string().max(40).optional(),
        icon: z
          .string()
          .max(48)
          .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
          .optional(),
        badge: z.string().max(24).optional(),
        placeholder: z.string().max(160).optional(),
        instructions: z.string().max(WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS).optional(),
        starterPrompts: z
          .array(
            z
              .object({
                label: z.string().min(1).max(40),
                prompt: z.string().min(1).max(1_000),
              })
              .strict(),
          )
          .max(8)
          .optional(),
      })
      .strict();
    const parsed = z
      .object({
        appId: z.string().min(1).max(64),
        actions: z
          .array(
            z
              .object({
                name: z.string().min(1).max(128),
                description: z.string().max(1_000),
                parameters: z.record(z.string(), z.unknown()).optional(),
              })
              .strict(),
          )
          .max(64),
        context: z.record(z.string(), z.unknown()),
        copilot: copilotConfigSchema.nullable().optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchCopilotSync(parsed);
  });
  handle(ipcChannels.workbenchCopilotInvokeAction, (_event, input) => {
    const parsed = z
      .object({
        appId: z.string().min(1).max(64),
        action: z.string().min(1).max(128),
        args: z.record(z.string(), z.unknown()).optional(),
      })
      .strict()
      .parse(input);
    return runtime.invokeWorkbenchCopilotAction(parsed);
  });
  handle(ipcChannels.workbenchCopilotActionResult, (_event, input) => {
    const parsed = z
      .object({
        requestId: z.string().min(1).max(256),
        ok: z.boolean(),
        result: z.unknown().optional(),
        error: z.string().max(4_000).optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchCopilotActionResult(parsed);
  });
  handle(ipcChannels.workbenchPageInspectResult, (_event, input) => {
    const parsed = z
      .object({
        requestId: z.string().min(1).max(256),
        ok: z.boolean(),
        result: z.unknown().optional(),
        error: z.string().max(4_000).optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchPageInspectResult(parsed);
  });
  handle(ipcChannels.workbenchListModels, (_event, input) => {
    const parsed = z
      .object({
        force: z.boolean().optional(),
      })
      .strict()
      .optional()
      .parse(input);
    return runtime.workbenchListModels(parsed);
  });
  handle(ipcChannels.workbenchListRetrievalModels, () => runtime.workbenchListRetrievalModels());
  handle(ipcChannels.workbenchRunAI, (_event, input) => {
    const parsed = z
      .object({
        prompt: z.string().trim().min(1).max(100_000),
        systemPrompt: z.string().max(50_000).optional(),
        jsonSchema: z.record(z.string(), z.unknown()).optional(),
        model: z.string().min(1).max(200).optional(),
        thinking: z.enum(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']).optional(),
        maxTokens: z.number().int().min(1).max(65_536).optional(),
        images: z
          .array(
            z
              .object({
                mimeType: z.enum(['image/png', 'image/jpeg', 'image/webp', 'image/gif']),
                data: z.string().min(1).max(14_000_000),
              })
              .strict(),
          )
          .max(10)
          .refine(
            (items) => items.reduce((sum, item) => sum + item.data.length, 0) <= 28_000_000,
            '单次请求图片总大小超过 20 MB 上限。',
          )
          .optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchRunAI(parsed);
  });
  const retrievalWireItemSchema = z
    .object({
      text: z.string().max(200_000).optional(),
      image: z.string().max(15_000_000).optional(),
      fileId: z.string().trim().min(1).max(128).optional(),
    })
    .strict()
    .refine(
      (item) => Boolean((item.text && item.text.trim()) || (item.image && item.image.trim()) || item.fileId),
      '至少需要提供 text、image 或 fileId 之一。',
    );
  handle(ipcChannels.workbenchEmbedAI, (_event, input) => {
    const parsed = z
      .object({
        appId: z.string().min(1).max(128).optional(),
        inputs: z
          .array(retrievalWireItemSchema)
          .min(1)
          .max(32)
          .refine(
            (items) => items.reduce((sum, item) => sum + (item.image?.length ?? 0), 0) <= 30_000_000,
            '单次请求图片总大小超过上限。',
          ),
        model: z.string().trim().min(1).max(200).optional(),
        route: z.enum(['auto', 'text', 'multimodal']).optional(),
        dimensions: z.number().int().min(64).max(4096).optional(),
        instruct: z.string().trim().max(2000).optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchEmbedAI(parsed);
  });
  handle(ipcChannels.workbenchRerankAI, (_event, input) => {
    const parsed = z
      .object({
        appId: z.string().min(1).max(128).optional(),
        query: retrievalWireItemSchema,
        documents: z.array(retrievalWireItemSchema).min(1).max(100),
        model: z.string().trim().min(1).max(200).optional(),
        topN: z.number().int().min(1).max(100).optional(),
        instruct: z.string().trim().max(2000).optional(),
      })
      .strict()
      .refine(
        (payload) =>
          (payload.query.image?.length ?? 0) +
            payload.documents.reduce((sum, item) => sum + (item.image?.length ?? 0), 0) <=
          30_000_000,
        '单次请求图片总大小超过上限。',
      )
      .parse(input);
    return runtime.workbenchRerankAI(parsed);
  });
  handle(ipcChannels.workbenchInvokeCapability, (_event, input) => {
    const parsed = z
      .object({
        appId: z.string().min(1).max(64),
        capability: z.string().min(1).max(128),
        method: z.string().min(1).max(128),
        args: z.record(z.string(), z.unknown()).optional(),
      })
      .strict()
      .parse(input);
    return runtime.workbenchInvokeCapability(parsed);
  });
  handle(ipcChannels.workbenchVoiceStart, () => runtime.workbenchVoiceStart());
  handle(ipcChannels.workbenchVoiceStop, (_event, sessionId) =>
    runtime.workbenchVoiceStop(z.string().min(1).max(128).parse(sessionId)),
  );
  handle(ipcChannels.workbenchVoiceCancel, (_event, sessionId) =>
    runtime.workbenchVoiceCancel(z.string().min(1).max(128).optional().parse(sessionId)),
  );

  handle(ipcChannels.meetingSnapshot, () => runtime.meetingSnapshot());
  handle(ipcChannels.meetingList, (_event, query) =>
    runtime.meetingList(z.string().max(200).optional().parse(query)),
  );
  handle(ipcChannels.meetingGet, (_event, id) => runtime.meetingGet(z.string().min(1).max(128).parse(id)));
  handle(ipcChannels.meetingStart, (_event, input) => {
    const parsed = z
      .object({
        source: z.enum(['microphone', 'system', 'mixed']).optional(),
        title: z.string().max(200).optional(),
        language: z.enum(['auto', 'zh', 'en']).optional(),
        translation_language: z.enum(['', 'en', 'zh', 'ja', 'ko', 'fr', 'de', 'es']).optional(),
        keep_audio: z.boolean().optional(),
        origin: z.enum(['desktop', 'obsidian', 'import', 'agent']).optional(),
      })
      .strict()
      .parse(input ?? {});
    return runtime.meetingStart(parsed);
  });
  handle(ipcChannels.meetingImportAudio, (_event, input) => {
    const parsed = z
      .object({
        filePath: z.string().max(1000).optional(),
        language: z.enum(['auto', 'zh', 'en']).optional(),
      })
      .strict()
      .parse(input ?? {});
    return runtime.meetingImportAudio(parsed);
  });
  handle(ipcChannels.meetingPause, () => runtime.meetingPause());
  handle(ipcChannels.meetingResume, () => runtime.meetingResume());
  handle(ipcChannels.meetingStop, () => runtime.meetingStop());
  handle(ipcChannels.meetingCancel, () => runtime.meetingCancel());
  handle(ipcChannels.meetingSwitchSource, (_event, source) =>
    runtime.meetingSwitchSource(z.enum(['microphone', 'system', 'mixed']).parse(source)),
  );
  handle(ipcChannels.meetingUpdate, (_event, input) => {
    const parsed = z
      .object({
        id: z.string().min(1).max(128),
        title: z.string().max(200).optional(),
        language: z.enum(['auto', 'zh', 'en']).optional(),
        translation_language: z.enum(['', 'en', 'zh', 'ja', 'ko', 'fr', 'de', 'es']).optional(),
        keep_audio: z.boolean().optional(),
        summary: z
          .object({
            title: z.string(),
            overview: z.string(),
            topics: z.array(
              z.object({
                heading: z.string(),
                items: z.array(
                  z.object({
                    label: z.string(),
                    detail: z.string(),
                    segment_ids: z.array(z.string()).optional(),
                  }),
                ),
              }),
            ),
            action_items: z.array(
              z.object({
                text: z.string(),
                owner: z.string().optional(),
                done: z.boolean().optional(),
              }),
            ),
            generated_at: z.string(),
          })
          .nullable()
          .optional(),
      })
      .strict()
      .parse(input);
    return runtime.meetingUpdate(parsed);
  });
  handle(ipcChannels.meetingDelete, (_event, id) => runtime.meetingDelete(z.string().min(1).max(128).parse(id)));
  handle(ipcChannels.meetingRenameSpeaker, (_event, input) => {
    const parsed = z
      .object({
        meetingId: z.string().min(1).max(128),
        speakerIndex: z.number().int().min(1).max(100),
        displayName: z.string().trim().min(1).max(80),
        userId: z.string().min(1).max(128).nullable().optional(),
      })
      .strict()
      .parse(input);
    return runtime.meetingRenameSpeaker(parsed);
  });
  handle(ipcChannels.meetingRespondSuggestion, (_event, input) => {
    const parsed = z
      .object({
        meetingId: z.string().min(1).max(128),
        speakerIndex: z.number().int().min(1).max(100),
        candidateUserId: z.string().min(1).max(128),
        action: z.enum(['accept', 'dismiss']),
      })
      .strict()
      .parse(input);
    return runtime.meetingRespondSuggestion(parsed);
  });
  handle(ipcChannels.meetingSummarize, (_event, id) => runtime.meetingSummarize(z.string().min(1).max(128).parse(id)));
  handle(ipcChannels.meetingListExporters, () => runtime.meetingListExporters());
  handle(ipcChannels.meetingUpdateSettings, (_event, patch) => {
    const parsed = z
      .object({
        preferredExportTarget: z.string().min(1).max(300).optional(),
        defaultSource: z.enum(['microphone', 'system', 'mixed']).optional(),
      })
      .strict()
      .parse(patch ?? {});
    return runtime.meetingUpdateSettings(parsed);
  });
  handle(ipcChannels.meetingExportToPlugin, (_event, input) => {
    const parsed = z
      .object({
        meetingId: z.string().min(1).max(128),
        targetKey: z.string().min(1).max(300),
      })
      .strict()
      .parse(input);
    return runtime.meetingExportToPlugin(parsed);
  });
  handle(ipcChannels.meetingExportMarkdownFile, (_event, meetingId) =>
    runtime.meetingExportMarkdownFile(z.string().min(1).max(128).parse(meetingId)),
  );
  handle(ipcChannels.meetingOpenExternalUrl, (_event, url) =>
    runtime.meetingOpenExternalUrl(z.string().min(1).max(16384).parse(url)),
  );
  handle(ipcChannels.meetingRevealFile, (_event, filePath) =>
    runtime.meetingRevealFile(z.string().min(1).max(1000).parse(filePath)),
  );
  handle(ipcChannels.meetingReadAudio, (_event, id) => runtime.meetingReadAudio(z.string().min(1).max(128).parse(id)));
  handle(ipcChannels.meetingDeleteOwnVoiceprint, () => runtime.meetingDeleteOwnVoiceprint());
  handle(ipcChannels.meetingSetOverlayMode, (_event, mode) =>
    runtime.meetingSetOverlayMode(z.enum(['pill', 'ball']).parse(mode)),
  );
  handle(ipcChannels.meetingShowMainWindow, () => runtime.meetingShowMainWindow());
  handle(ipcChannels.meetingCloud, (_event, operation) => {
    const providerEnum = z.enum(['edge', 'cloud']);
    const contentScopeEnum = z.enum(['summary_only', 'summary_and_transcript']);
    const idStr = z.string().min(1).max(160);
    const parsed = z
      .discriminatedUnion('type', [
        z.object({ type: z.literal('status'), localMeetingId: idStr.optional() }).strict(),
        z
          .object({
            type: z.literal('publish'),
            localMeetingId: idStr,
            contentScope: contentScopeEnum,
            recreate: z.boolean().optional(),
          })
          .strict(),
        z.object({ type: z.literal('unpublish'), localMeetingId: idStr }).strict(),
        z.object({ type: z.literal('unbind'), localMeetingId: idStr }).strict(),
        z
          .object({
            type: z.literal('directory'),
            provider: providerEnum.optional(),
            providerPluginId: z.string().max(160).nullable().optional(),
          })
          .strict(),
        z.object({ type: z.literal('shares.list'), localMeetingId: idStr }).strict(),
        z
          .object({
            type: z.literal('shares.sync'),
            localMeetingId: idStr,
            targets: z
              .array(
                z
                  .object({
                    target_type: z.enum(['user', 'department', 'org']),
                    target_value: z.string().min(1).max(160),
                  })
                  .strict(),
              )
              .max(500),
          })
          .strict(),
        z
          .object({
            type: z.literal('shares.delete'),
            localMeetingId: idStr,
            shareId: idStr,
          })
          .strict(),
        z.object({ type: z.literal('snapshots.list'), localMeetingId: idStr }).strict(),
        z
          .object({
            type: z.literal('snapshots.set_enabled'),
            localMeetingId: idStr,
            enabled: z.boolean(),
          })
          .strict(),
        z
          .object({
            type: z.literal('snapshots.create'),
            localMeetingId: idStr,
            accessMode: z.enum(['public', 'passcode']),
            passcode: z.string().max(32).optional(),
            expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
            contentScope: contentScopeEnum.optional(),
          })
          .strict(),
        z
          .object({
            type: z.literal('snapshots.revoke'),
            localMeetingId: idStr,
            snapshotId: idStr,
          })
          .strict(),
        z.object({ type: z.literal('shared.list') }).strict(),
        z
          .object({
            type: z.literal('shared.get'),
            provider: providerEnum,
            remoteId: idStr,
            providerPluginId: z.string().max(160).nullable().optional(),
          })
          .strict(),
        z
          .object({
            type: z.literal('shared.save_local'),
            provider: providerEnum,
            remoteId: idStr,
            providerPluginId: z.string().max(160).nullable().optional(),
          })
          .strict(),
        z
          .object({
            type: z.literal('notifications.list'),
            limit: z.number().int().min(1).max(100).optional(),
          })
          .strict(),
        z
          .object({
            type: z.literal('notifications.mark_read'),
            id: idStr.optional(),
          })
          .strict(),
      ])
      .parse(operation);
    return runtime.meetingCloud(parsed);
  });
  handle(ipcChannels.homeBriefing, (_event, options) => {
    const parsed = z
      .object({
        forceRefresh: z.boolean().optional(),
      })
      .strict()
      .optional()
      .parse(options);
    return runtime.homeBriefing(parsed);
  });
  handle(ipcChannels.homeSignalAction, (_event, input) => {
    const parsed = z
      .object({
        signal_id: z.string().min(1).max(240),
        source_kind: z.enum(['provider', 'meeting', 'workmate', 'automation', 'local']),
        provider_plugin_id: z.string().max(160).optional(),
        signal_key: z.string().max(160).optional(),
        source_label: z.string().max(160).optional(),
        task_id: z.string().max(160).optional(),
        workbench_id: z.string().max(160).optional(),
        action_id: z.string().min(1).max(80),
        option_id: z.string().max(80).optional(),
        note: z.string().max(2000).optional(),
        label: z.string().max(160).optional(),
      })
      .strict()
      .parse(input);
    return runtime.homeSignalAction(parsed);
  });
  handle(ipcChannels.homePersonalRun, (_event, input) => {
    const parsed = z
      .object({
        prompt: z.string().trim().max(20_000),
        sessionId: z.string().max(160).optional(),
        model: z.string().max(160).optional(),
        thinking: z.string().max(32).optional(),
        attachments: z.array(workbenchAttachmentSchema).max(24).optional(),
      })
      .strict()
      .refine((v) => v.prompt.length > 0 || (v.attachments?.length ?? 0) > 0, {
        message: '请输入指令或附加至少一个文件。',
      })
      .parse(input);
    return runtime.homePersonalRun(parsed);
  });
  handle(ipcChannels.homePersonalPoll, (_event, input) => {
    const parsed = z
      .object({
        runId: z.string().min(1).max(160),
        after: z.number().int().min(0).optional(),
        waitMs: z.number().int().min(0).max(30_000).optional(),
      })
      .strict()
      .parse(input);
    return runtime.homePersonalPoll(parsed);
  });
  handle(ipcChannels.homePersonalCancel, (_event, runId) =>
    runtime.homePersonalCancel(z.string().min(1).max(160).parse(runId)),
  );
  handle(ipcChannels.homePersonalSession, (_event, sessionId) =>
    runtime.homePersonalSession(z.string().min(1).max(160).parse(sessionId)),
  );
  handle(ipcChannels.homePersonalAnswerQuestion, (_event, input) => {
    const parsed = z
      .object({
        runId: z.string().min(1).max(160),
        questionId: z.string().min(1).max(160),
        answers: z
          .array(
            z.object({
              question_id: z.string().min(1).max(160),
              question: z.string().max(1000),
              selected: z.array(z.string().max(400)).max(20),
              other: z.string().max(2000).optional(),
            }),
          )
          .max(10),
        skipped: z.boolean().optional(),
        model: z.string().max(160).optional(),
        thinking: z.string().max(32).optional(),
      })
      .strict()
      .parse(input);
    return runtime.homePersonalAnswerQuestion(parsed);
  });
  handle(ipcChannels.homePersonalResolveApproval, (_event, input) => {
    const parsed = z
      .object({
        runId: z.string().min(1).max(160),
        approvalId: z.string().min(1).max(160),
        allowed: z.boolean(),
        allowForRun: z.boolean().optional(),
        feedback: z.string().max(1000).optional(),
      })
      .strict()
      .parse(input);
    return runtime.homePersonalResolveApproval(parsed);
  });
  handle(ipcChannels.homePersonalSpeak, (_event, input) => {
    const parsed = z
      .object({
        streamId: z.string().trim().min(1).max(160).optional(),
        text: z.string().trim().min(1).max(12_000),
        voice: z.string().trim().min(1).max(80).optional(),
      })
      .strict()
      .parse(input);
    return runtime.homePersonalSpeak(parsed);
  });
  handle(ipcChannels.homePersonalSpeakEnqueue, (_event, input) => {
    const parsed = z
      .object({
        streamId: z.string().trim().min(1).max(160),
        text: z.string().trim().min(1).max(1_000),
        voice: z.string().trim().min(1).max(80).optional(),
      })
      .strict()
      .parse(input);
    return runtime.homePersonalSpeakEnqueue(parsed);
  });
  handle(ipcChannels.homePersonalSpeakFinish, (_event, streamId) =>
    runtime.homePersonalSpeakFinish(z.string().trim().min(1).max(160).parse(streamId)),
  );
  handle(ipcChannels.homePersonalSpeakStop, (_event, streamId) =>
    runtime.homePersonalSpeakStop(z.string().min(1).max(160).optional().parse(streamId)),
  );
  const playbookConfigSchema = z
    .object({
      playbook_id: z.string().trim().min(1).max(160),
      playbook_name: z.string().trim().max(120).optional(),
      params: z.record(z.string(), z.unknown()).optional(),
      target_workbench_id: z.string().trim().max(120).optional(),
      target_workbench_name: z.string().trim().max(120).optional(),
      target_collection: z.string().trim().max(120).optional(),
      column_map: z.record(z.string(), z.string()).optional(),
      upsert_on: z.array(z.string().trim().min(1).max(80)).max(8).optional(),
      notify_workbench_badge: z.boolean().optional(),
      report_mode: z.enum(['always', 'on_change']).optional(),
      alert_keywords: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    })
    .strict();

  handle(ipcChannels.homeAutomationsList, () => runtime.homeAutomationsList());
  handle(ipcChannels.homeAutomationsCreate, (_event, input) => {
    const parsed = z
      .object({
        title: z.string().trim().min(1).max(120),
        prompt: z.string().trim().max(4000).optional(),
        kind: z.enum(['cron', 'once', 'heartbeat']),
        cron_expr: z.string().max(120).nullable().optional(),
        run_at: z.string().max(80).nullable().optional(),
        enabled: z.boolean().optional(),
        playbook_config: playbookConfigSchema.nullable().optional(),
      })
      .strict()
      .parse(input);
    return runtime.homeAutomationsCreate(parsed);
  });
  handle(ipcChannels.homeAutomationsUpdate, (_event, taskId, patch) => {
    const id = z.string().min(1).max(160).parse(taskId);
    const parsed = z
      .object({
        title: z.string().trim().min(1).max(120).optional(),
        prompt: z.string().trim().max(4000).optional(),
        kind: z.enum(['cron', 'once', 'heartbeat']).optional(),
        cron_expr: z.string().max(120).nullable().optional(),
        run_at: z.string().max(80).nullable().optional(),
        enabled: z.boolean().optional(),
        playbook_config: playbookConfigSchema.nullable().optional(),
      })
      .strict()
      .parse(patch);
    return runtime.homeAutomationsUpdate(id, parsed);
  });
  handle(ipcChannels.homeAutomationsDelete, (_event, taskId) =>
    runtime.homeAutomationsDelete(z.string().min(1).max(160).parse(taskId)),
  );
  handle(ipcChannels.homeAutomationsRunNow, (_event, taskId) =>
    runtime.homeAutomationsRunNow(z.string().min(1).max(160).parse(taskId)),
  );
  handle(ipcChannels.homeProactiveState, () => runtime.homeProactiveState());
  handle(ipcChannels.homeProactiveUpdatePolicy, (_event, patch) => {
    const hhmm = z.string().regex(/^([01]\d|2[0-3]):([0-5]\d)$/);
    const parsed = z
      .object({
        quiet_hours_enabled: z.boolean().optional(),
        quiet_hours_start: hhmm.optional(),
        quiet_hours_end: hhmm.optional(),
        urgent_breaks_quiet_hours: z.boolean().optional(),
        cooldown_minutes: z.number().int().min(0).max(1440).optional(),
        daily_push_cap: z.number().int().min(1).max(50).optional(),
        morning_briefing_enabled: z.boolean().optional(),
        morning_briefing_time: hhmm.optional(),
        morning_briefing_weekdays_only: z.boolean().optional(),
        push_enabled_targets: z.array(z.string().min(1).max(240)).max(32).optional(),
        push_min_severity: z.enum(['urgent', 'high', 'normal']).optional(),
      })
      .strict()
      .parse(patch);
    return runtime.homeProactiveUpdatePolicy(parsed);
  });
  handle(ipcChannels.workmateUpsertShareCard, (_event, input) => {
    const parsed = z
      .object({
        orgId: z.string().max(160).optional(),
        workbenchId: z.string().min(1).max(160),
        workbenchTitle: z.string().min(1).max(240),
        workbenchIcon: z.string().trim().max(64).nullable().optional(),
        scope: z.enum(['off', 'org', 'cross_org']).optional(),
        internalScope: z.enum(['off', 'owner', 'org', 'custom']).optional(),
        interactionMode: z.enum(['read_only', 'propose_mutations']).optional(),
        externalEnabled: z.boolean().optional(),
        externalInteractionMode: z.enum(['read_only', 'propose_mutations']).optional(),
        externalJoinApproval: z.boolean().optional(),
        externalRedactionFields: z.array(z.string().trim().min(1).max(80)).max(80).optional(),
        allowedDepartmentIds: z.array(z.string().trim().min(1).max(160)).max(200).optional(),
        allowedUserIds: z.array(z.string().trim().min(1).max(160)).max(500).optional(),
        allowedUsernames: z.array(z.string().trim().min(1).max(160)).max(500).optional(),
      })
      .strict()
      .parse(input);
    return runtime.workmateUpsertShareCard(parsed);
  });
  handle(ipcChannels.workmateGetGovernance, (_event, input) => {
    const parsed = z
      .object({
        orgId: z.string().max(160).optional(),
        workbenchId: z.string().min(1).max(160),
      })
      .strict()
      .parse(input);
    return runtime.workmateGetGovernance(parsed);
  });
  handle(ipcChannels.workmateRotateShareCode, (_event, input) => {
    const parsed = z
      .object({
        orgId: z.string().max(160).optional(),
        workbenchId: z.string().min(1).max(160),
      })
      .strict()
      .parse(input);
    return runtime.workmateRotateShareCode(parsed);
  });
  handle(ipcChannels.workmateCreateInviteCode, (_event, input) => {
    const parsed = z
      .object({
        orgId: z.string().max(160).optional(),
        workbenchId: z.string().min(1).max(160),
        label: z.string().trim().min(1).max(120),
        interactionMode: z.enum(['inherit', 'read_only', 'propose_mutations']).optional(),
        requireApproval: z.boolean().nullable().optional(),
        expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
        maxUses: z.number().int().min(1).max(1000).nullable().optional(),
      })
      .strict()
      .parse(input);
    return runtime.workmateCreateInviteCode(parsed);
  });
  handle(ipcChannels.workmateRevokeInviteCode, (_event, input) => {
    const parsed = z
      .object({
        codeId: z.string().min(1).max(120),
        disconnectRooms: z.boolean().optional(),
      })
      .strict()
      .parse(input);
    return runtime.workmateRevokeInviteCode(parsed);
  });
  handle(ipcChannels.workmateReviewJoinRequest, (_event, input) => {
    const parsed = z
      .object({
        requestId: z.string().min(1).max(120),
        decision: z.enum(['approved', 'rejected']),
      })
      .strict()
      .parse(input);
    return runtime.workmateReviewJoinRequest(parsed);
  });
  handle(ipcChannels.workmateDisconnectRoom, (_event, input) => {
    const parsed = z
      .object({
        orgId: z.string().max(160).optional(),
        workbenchId: z.string().min(1).max(160),
        roomId: z.string().min(1).max(120),
      })
      .strict()
      .parse(input);
    return runtime.workmateDisconnectRoom(parsed);
  });
  handle(ipcChannels.workmateResolveShareCard, (_event, code) => {
    const parsed = z.string().trim().min(4).max(32).safeParse(code);
    if (!parsed.success) {
      throw new Error('请输入完整的邀请码');
    }
    return runtime.workmateResolveShareCard(parsed.data);
  });
  handle(ipcChannels.workmateDirectory, () => runtime.workmateDirectory());
  handle(ipcChannels.workmateListRooms, (_event, input) => {
    const parsed = z
      .object({
        scope: z.enum(['all', 'internal', 'cross_org']).optional(),
        q: z.string().max(120).optional(),
      })
      .optional()
      .parse(input);
    return runtime.workmateListRooms(parsed);
  });
  handle(ipcChannels.workmateCreateRoom, (_event, input) => {
    const parsed = z
      .object({
        title: z.string().max(240).optional(),
        subtitle: z.string().max(240).optional(),
        memberUserIds: z.array(z.string().max(160)).max(50).optional(),
        shareCodes: z.array(z.string().max(32)).max(20).optional(),
      })
      .strict()
      .parse(input ?? {});
    return runtime.workmateCreateRoom(parsed);
  });
  handle(ipcChannels.workmateGetRoom, (_event, roomId) =>
    runtime.workmateGetRoom(z.string().min(1).max(160).parse(roomId)),
  );
  handle(ipcChannels.workmateRenameRoom, (_event, roomId, title) =>
    runtime.workmateRenameRoom(
      z.string().min(1).max(160).parse(roomId),
      z.string().trim().min(1).max(80).parse(title),
    ),
  );
  handle(ipcChannels.workmateDeleteRoom, (_event, roomId) =>
    runtime.workmateDeleteRoom(z.string().min(1).max(160).parse(roomId)),
  );
  handle(ipcChannels.workmateAddMembers, (_event, roomId, input) => {
    const parsed = z
      .object({
        memberUserIds: z.array(z.string().max(160)).max(50).optional(),
        shareCodes: z.array(z.string().max(32)).max(20).optional(),
      })
      .strict()
      .parse(input ?? {});
    return runtime.workmateAddMembers(z.string().min(1).max(160).parse(roomId), parsed);
  });
  handle(ipcChannels.workmateMarkRead, (_event, roomId, seq) =>
    runtime.workmateMarkRead(
      z.string().min(1).max(160).parse(roomId),
      z.number().int().min(0).optional().parse(seq),
    ),
  );
  handle(ipcChannels.workmateUploadAttachment, (_event, roomId, input) => {
    const parsed = z
      .object({
        filename: z.string().min(1).max(255),
        mimeType: z.string().min(1).max(160),
        dataBase64: z.string().min(1).max(22 * 1024 * 1024),
      })
      .strict()
      .parse(input ?? {});
    return runtime.workmateUploadAttachment(z.string().min(1).max(160).parse(roomId), parsed);
  });
  handle(ipcChannels.workmateReadAttachment, (_event, roomId, attachmentId) =>
    runtime.workmateReadAttachment(
      z.string().min(1).max(160).parse(roomId),
      z.string().min(1).max(160).parse(attachmentId),
    ),
  );
  handle(ipcChannels.workmateSaveAttachment, (_event, roomId, attachmentId, filename) =>
    runtime.workmateSaveAttachment(
      z.string().min(1).max(160).parse(roomId),
      z.string().min(1).max(160).parse(attachmentId),
      z.string().min(1).max(255).parse(filename),
    ),
  );
  handle(ipcChannels.workmateSendMessage, (_event, roomId, input) => {
    const parsed = z
      .object({
        body: z.string().trim().max(8000).default(''),
        clientMsgId: z.string().max(120).optional(),
        mentions: z
          .array(
            z.object({
              kind: z.enum(['user', 'workbench']),
              id: z.string().min(1).max(160),
              label: z.string().min(1).max(200),
            }),
          )
          .max(20)
          .optional(),
        attachmentIds: z.array(z.string().min(1).max(160)).max(6).optional(),
      })
      .strict()
      .refine((v) => v.body.length > 0 || (v.attachmentIds?.length ?? 0) > 0, {
        message: '消息内容或附件不能同时为空',
      })
      .parse(input ?? {});
    return runtime.workmateSendMessage(z.string().min(1).max(160).parse(roomId), parsed);
  });
  handle(ipcChannels.workmatePendingReceipts, () => runtime.workmatePendingReceipts());
  handle(ipcChannels.workmateDecideReceipt, (_event, receiptId, input) => {
    const parsed = z
      .object({
        status: z.enum(['accepted', 'deferred', 'rejected']),
        note: z.string().max(2000).optional(),
      })
      .strict()
      .parse(input ?? {});
    return runtime.workmateDecideReceipt(z.string().min(1).max(160).parse(receiptId), parsed);
  });
  handle(ipcChannels.workmateRevokeReceipt, (_event, receiptId, reason) =>
    runtime.workmateRevokeReceipt(
      z.string().min(1).max(160).parse(receiptId),
      z.string().max(1000).optional().parse(reason),
    ),
  );
  const browserOverlayBoundsSchema = z.object({
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().finite().min(0),
    height: z.number().finite().min(0),
  });
  const browserPageBoundsSyncSchema = browserOverlayBoundsSchema.extend({
    viewportWidth: z.number().finite().positive().optional(),
    viewportHeight: z.number().finite().positive().optional(),
  });
  const browserComposerBoundsSyncSchema = browserOverlayBoundsSchema.extend({
    fullscreen: z.boolean().optional(),
  });
  handle(ipcChannels.browserWorkGetState, () => runtime.browserWorkGetState());
  handle(ipcChannels.browserWorkSetHostVisibility, (_event, visible) =>
    runtime.browserWorkSetHostVisibility(z.boolean().parse(visible)),
  );
  ipcMain.on(ipcChannels.browserWorkSyncPageBounds, (event, bounds) => {
    try {
      assertTrustedSender(event);
      runtime.browserWorkSyncPageBounds(browserPageBoundsSyncSchema.parse(bounds));
    } catch {
      // Ignore malformed or untrusted one-way bounds sync events.
    }
  });
  handle(ipcChannels.browserWorkSyncComposerBounds, (_event, bounds, visible) =>
    runtime.browserWorkSyncComposerBounds(
      browserComposerBoundsSyncSchema.parse(bounds),
      z.boolean().optional().parse(visible),
    ),
  );
  handle(ipcChannels.browserWorkSetModalOcclusion, (_event, occluded) =>
    runtime.browserWorkSetModalOcclusion(z.boolean().parse(occluded)),
  );
  handle(ipcChannels.browserWorkOpenPopover, (_event, kind, anchorBounds) =>
    runtime.browserWorkOpenPopover(
      z
        .enum([
          'more-menu',
          'vault',
          'device',
          'find',
          'composer-options',
          'omnibox',
          'playbooks',
          'recording',
          'annotation-comment',
          'annotations-preview',
          'extensions',
          'extension-view',
        ])
        .nullable()
        .parse(kind),
      browserOverlayBoundsSchema.optional().parse(anchorBounds),
    ),
  );
  handle(ipcChannels.browserWorkClosePopover, () => runtime.browserWorkClosePopover());
  handle(ipcChannels.browserWorkOpenSettings, () => runtime.browserWorkOpenSettings());
  handle(ipcChannels.browserWorkOpenExtensionsManager, () => runtime.browserWorkOpenExtensionsManager());
  handle(ipcChannels.browserWorkSyncExtensionActions, (_event, actions) =>
    runtime.browserWorkSyncExtensionActions(
      z
        .array(
          z.object({
            key: z.string().min(1).max(200),
            pluginId: z.string().min(1).max(160),
            actionId: z.string().min(1).max(128),
            title: z.string().min(1).max(80),
            description: z.string().max(180).optional(),
            icon: z.string().max(64).optional(),
            iconSources: z
              .object({
                light: z.string().min(1).max(512),
                dark: z.string().min(1).max(512).optional(),
              })
              .optional(),
            popoverView: z.string().min(1).max(128).optional(),
            popoverWidth: z.number().min(300).max(520).optional(),
            badge: z.union([z.number(), z.string().max(8)]).optional(),
            pinned: z.boolean(),
            defaultPinned: z.boolean().optional(),
            order: z.number().optional(),
          }),
        )
        .max(64)
        .parse(actions),
    ),
  );
  handle(ipcChannels.browserWorkToggleExtensionPin, (_event, actionKey) =>
    runtime.browserWorkToggleExtensionPin(z.string().min(1).max(200).parse(actionKey)),
  );
  handle(ipcChannels.browserWorkOpenExtensionPopover, (_event, actionKey, anchorBounds) =>
    runtime.browserWorkOpenExtensionPopover(
      z.string().min(1).max(200).parse(actionKey),
      browserOverlayBoundsSchema.optional().parse(anchorBounds),
    ),
  );
  handle(ipcChannels.browserWorkTriggerExtensionAction, (_event, actionKey) =>
    runtime.browserWorkTriggerExtensionAction(z.string().min(1).max(200).parse(actionKey)),
  );
  handle(ipcChannels.browserWorkClearObservedMedia, (_event, tabId) =>
    runtime.browserWorkClearObservedMedia(z.string().min(1).max(120).optional().parse(tabId)),
  );
  handle(ipcChannels.browserWorkRevealFile, (_event, savePath) =>
    runtime.browserWorkRevealFile(z.string().min(1).max(2048).parse(savePath)),
  );
  handle(ipcChannels.browserWorkSetModalPanel, (_event, panel) =>
    runtime.browserWorkSetModalPanel(
      z
        .enum([
          'import-bookmarks',
          'import-passwords',
          'passwords',
          'downloads',
          'history',
          'clear-data',
          'save-playbook',
        ])
        .nullable()
        .parse(panel),
    ),
  );
  handle(ipcChannels.browserWorkTabCreate, (_event, url, activate) =>
    runtime.browserWorkTabCreate(
      z.string().max(4000).optional().parse(url),
      z.boolean().optional().parse(activate),
    ),
  );
  handle(ipcChannels.browserWorkTabSwitch, (_event, tabId) =>
    runtime.browserWorkTabSwitch(z.string().min(1).max(120).parse(tabId)),
  );
  handle(ipcChannels.browserWorkTabClose, (_event, tabId) =>
    runtime.browserWorkTabClose(z.string().min(1).max(120).parse(tabId)),
  );
  handle(ipcChannels.browserWorkNavigate, (_event, input) =>
    runtime.browserWorkNavigate(
      z
        .object({
          tabId: z.string().min(1).max(120).optional(),
          url: z.string().max(4000),
        })
        .parse(input),
    ),
  );
  handle(ipcChannels.browserWorkNavAction, (_event, action, tabId) =>
    runtime.browserWorkNavAction(
      z.enum(['back', 'forward', 'reload', 'stop']).parse(action),
      z.string().min(1).max(120).optional().parse(tabId),
    ),
  );
  handle(ipcChannels.browserWorkSetZoom, (_event, action, tabId) =>
    runtime.browserWorkSetZoom(
      z.enum(['in', 'out', 'reset']).parse(action),
      z.string().min(1).max(120).optional().parse(tabId),
    ),
  );
  handle(ipcChannels.browserWorkSetDevicePreset, (_event, preset, tabId) =>
    runtime.browserWorkSetDevicePreset(
      z.enum(['desktop', 'mobile', 'tablet']).parse(preset),
      z.string().min(1).max(120).optional().parse(tabId),
    ),
  );
  handle(ipcChannels.browserWorkFindInPage, (_event, query, forward) =>
    runtime.browserWorkFindInPage(
      z.string().max(500).parse(query),
      z.boolean().optional().parse(forward),
    ),
  );
  handle(ipcChannels.browserWorkStopFindInPage, () => runtime.browserWorkStopFindInPage());
  handle(ipcChannels.browserWorkPrint, (_event, tabId) =>
    runtime.browserWorkPrint(z.string().min(1).max(120).optional().parse(tabId)),
  );
  handle(ipcChannels.browserWorkCaptureScreenshot, (_event, tabId) =>
    runtime.browserWorkCaptureScreenshot(z.string().min(1).max(120).optional().parse(tabId)),
  );
  handle(ipcChannels.browserWorkSetComposerExpanded, (_event, expanded) =>
    runtime.browserWorkSetComposerExpanded(z.boolean().parse(expanded)),
  );
  handle(ipcChannels.browserWorkUpdateComposerOptions, (_event, patch) =>
    runtime.browserWorkUpdateComposerOptions(
      z
        .object({
          modelId: z.string().max(200).optional(),
          thinkingLevel: z.string().max(64).optional(),
          approvalMode: z.enum(['', 'request_approval', 'auto_write', 'full_access']).optional(),
        })
        .parse(patch),
    ),
  );
  handle(ipcChannels.browserWorkFocusOverlay, (_event, target) =>
    runtime.browserWorkFocusOverlay(z.enum(['page', 'composer', 'popover']).parse(target)),
  );
  handle(ipcChannels.browserWorkToggleAnnotationMode, (_event, active) =>
    runtime.browserWorkToggleAnnotationMode(z.boolean().optional().parse(active)),
  );
  handle(ipcChannels.browserWorkRemoveAnnotation, (_event, annotationId) =>
    runtime.browserWorkRemoveAnnotation(z.string().min(1).max(120).parse(annotationId)),
  );
  handle(ipcChannels.browserWorkUpdateAnnotationComment, (_event, annotationId, comment) =>
    runtime.browserWorkUpdateAnnotationComment(
      z.string().min(1).max(120).parse(annotationId),
      z.string().max(4000).parse(comment),
    ),
  );
  handle(ipcChannels.browserWorkFocusAnnotation, (_event, annotationId) =>
    runtime.browserWorkFocusAnnotation(z.string().min(1).max(120).nullable().parse(annotationId)),
  );
  handle(ipcChannels.browserWorkClearAnnotations, () => runtime.browserWorkClearAnnotations());
  handle(ipcChannels.browserWorkResumeHandover, () => runtime.browserWorkResumeHandover());
  handle(ipcChannels.browserWorkSetAgentPaused, (_event, paused) =>
    runtime.browserWorkSetAgentPaused(z.boolean().parse(paused)),
  );
  handle(ipcChannels.browserWorkRecordingStart, () => runtime.browserWorkRecordingStart());
  handle(ipcChannels.browserWorkRecordingSetPaused, (_event, paused) =>
    runtime.browserWorkRecordingSetPaused(z.boolean().parse(paused)),
  );
  handle(ipcChannels.browserWorkRecordingRemoveStep, (_event, stepId) =>
    runtime.browserWorkRecordingRemoveStep(z.string().min(1).max(80).parse(stepId)),
  );
  handle(ipcChannels.browserWorkRecordingStop, () => runtime.browserWorkRecordingStop());
  handle(ipcChannels.browserWorkRecordingCancel, () => runtime.browserWorkRecordingCancel());
  handle(ipcChannels.browserWorkPlaybooksList, () => runtime.browserWorkPlaybooksList());
  handle(ipcChannels.browserWorkPlaybookGet, (_event, id) =>
    runtime.browserWorkPlaybookGet(z.string().min(1).max(120).parse(id)),
  );
  handle(ipcChannels.browserWorkPlaybookOpenDraft, (_event, input) =>
    runtime.browserWorkPlaybookOpenDraft(
      z
        .object({
          playbook: z.record(z.string(), z.unknown()).optional(),
          yaml: z.string().max(200_000).optional(),
        })
        .parse(input) as {
        playbook?: import('../shared/browser-work').BrowserPlaybook;
        yaml?: string;
      },
    ),
  );
  handle(ipcChannels.browserWorkPlaybookSave, (_event, input) =>
    runtime.browserWorkPlaybookSave(
      z
        .object({
          playbook: z.record(z.string(), z.unknown()).optional(),
          yaml: z.string().max(200_000).optional(),
          includeSnapshots: z.boolean().optional(),
        })
        .parse(input) as {
        playbook?: import('../shared/browser-work').BrowserPlaybook;
        yaml?: string;
        includeSnapshots?: boolean;
      },
    ),
  );
  handle(ipcChannels.browserWorkPlaybookClearSnapshots, (_event, id) =>
    runtime.browserWorkPlaybookClearSnapshots(z.string().min(1).max(120).parse(id)),
  );
  handle(ipcChannels.browserWorkPlaybookDelete, (_event, id) =>
    runtime.browserWorkPlaybookDelete(z.string().min(1).max(120).parse(id)),
  );
  handle(ipcChannels.browserWorkPlaybookRun, (_event, input) =>
    runtime.browserWorkPlaybookRun(
      z
        .object({
          playbookId: z.string().min(1).max(120),
          params: z.record(z.string(), z.unknown()).optional(),
          tabId: z.string().min(1).max(120).optional(),
        })
        .parse(input),
    ),
  );
  handle(ipcChannels.browserWorkPlaybookHealApply, (_event, proposalId) =>
    runtime.browserWorkPlaybookHealApply(
      proposalId === undefined ? undefined : z.string().min(1).max(120).parse(proposalId),
    ),
  );
  handle(ipcChannels.browserWorkPlaybookHealDismiss, () => runtime.browserWorkPlaybookHealDismiss());
  handle(ipcChannels.browserWorkListHistory, (_event, query, limit) =>
    runtime.browserWorkListHistory(
      z.string().max(400).optional().parse(query),
      z.number().int().min(1).max(500).optional().parse(limit),
    ),
  );
  handle(ipcChannels.browserWorkSuggest, (_event, query, limit) =>
    runtime.browserWorkSuggest(
      z.string().max(400).optional().parse(query),
      z.number().int().min(1).max(20).optional().parse(limit),
    ),
  );
  handle(ipcChannels.browserWorkSyncOmnibox, (_event, input) =>
    runtime.browserWorkSyncOmnibox(
      z
        .object({
          open: z.boolean(),
          query: z.string().max(400).optional(),
          activeIndex: z.number().int().min(-1).max(50).optional(),
          anchorBounds: browserOverlayBoundsSchema.optional(),
        })
        .parse(input),
    ),
  );
  handle(ipcChannels.browserWorkClearData, (_event, options) =>
    runtime.browserWorkClearData(
      z
        .object({
          cookies: z.boolean().optional(),
          cache: z.boolean().optional(),
          storage: z.boolean().optional(),
          history: z.boolean().optional(),
          downloads: z.boolean().optional(),
        })
        .parse(options),
    ),
  );
  handle(ipcChannels.browserWorkBookmarkAdd, (_event, input) =>
    runtime.browserWorkBookmarkAdd(
      z
        .object({
          title: z.string().max(400),
          url: z.string().min(1).max(4000),
          faviconUrl: z.string().max(2000).optional(),
          folder: z.string().max(200).optional(),
        })
        .parse(input),
    ),
  );
  handle(ipcChannels.browserWorkBookmarkRemove, (_event, id) =>
    runtime.browserWorkBookmarkRemove(z.string().min(1).max(120).parse(id)),
  );
  handle(ipcChannels.browserWorkImportBookmarks, (_event, source) =>
    runtime.browserWorkImportBookmarks(z.enum(['chrome', 'edge']).parse(source)),
  );
  handle(ipcChannels.browserWorkListCredentials, () => runtime.browserWorkListCredentials());
  handle(ipcChannels.browserWorkSaveCredential, (_event, input) =>
    runtime.browserWorkSaveCredential(
      z
        .object({
          id: z.string().min(1).max(120).optional(),
          url: z.string().min(1).max(4000),
          label: z.string().max(200).optional(),
          username: z.string().max(400),
          password: z.string().min(1).max(2000),
        })
        .parse(input),
    ),
  );
  handle(ipcChannels.browserWorkDeleteCredential, (_event, id) =>
    runtime.browserWorkDeleteCredential(z.string().min(1).max(120).parse(id)),
  );
  handle(ipcChannels.browserWorkDecideSavePrompt, (_event, save) =>
    runtime.browserWorkDecideSavePrompt(z.boolean().parse(save)),
  );
  handle(ipcChannels.browserWorkImportPasswordsCsv, (_event, input) =>
    runtime.browserWorkImportPasswordsCsv(
      z
        .object({
          filePath: z.string().min(1).max(4000),
          deleteSourceAfterImport: z.boolean(),
        })
        .parse(input),
    ),
  );
  handle(ipcChannels.browserWorkAutofillManual, (_event, credentialId) =>
    runtime.browserWorkAutofillManual(z.string().min(1).max(120).parse(credentialId)),
  );
  handle(ipcChannels.browserWorkUpdateSettings, (_event, patch) =>
    runtime.browserWorkUpdateSettings(
      z
        .object({
          homeUrl: z.string().max(2000).optional(),
          autoPromptSavePassword: z.boolean().optional(),
          executorModelProfileId: z.string().max(200).optional(),
          defaultDevicePreset: z.enum(['desktop', 'mobile', 'tablet']).optional(),
          glowPreset: z.enum(['aurora', 'halo', 'frost', 'spark']).optional(),
        })
        .parse(patch),
    ),
  );
  handle(ipcChannels.browserWorkPickCsvFile, () => runtime.browserWorkPickCsvFile());
  handle(ipcChannels.browserWorkRevealDownload, (_event, id) =>
    runtime.browserWorkRevealDownload(z.string().min(1).max(120).parse(id)),
  );
  handle(ipcChannels.browserWorkOpenExternal, (_event, url) =>
    runtime.browserWorkOpenExternal(z.string().max(4000).optional().parse(url)),
  );
  handle(ipcChannels.browserWorkAgentGetSession, (_event, sessionId) =>
    runtime.browserWorkAgentGetSession(z.string().max(160).optional().parse(sessionId)),
  );
  handle(ipcChannels.browserWorkAgentRun, (_event, input) =>
    runtime.browserWorkAgentRun(
      z
        .object({
          prompt: z.string().max(40_000),
          sessionId: z.string().max(160).optional(),
          createNewSession: z.boolean().optional(),
          model: z.string().max(200).optional(),
          thinking: z.string().max(64).optional(),
          approvalMode: z.enum(['request_approval', 'auto_write', 'full_access']).optional(),
          attachments: z.array(workbenchAttachmentSchema).max(20).optional(),
          useAnnotations: z.boolean().optional(),
        })
        .parse(input),
    ),
  );
  handle(ipcChannels.browserWorkAgentPoll, (_event, input) =>
    runtime.browserWorkAgentPoll(
      z
        .object({
          runId: z.string().min(1).max(160),
          after: z.number().int().min(0).optional(),
          waitMs: z.number().int().min(0).max(30_000).optional(),
        })
        .parse(input),
    ),
  );
  handle(ipcChannels.browserWorkAgentCancel, (_event, runId) =>
    runtime.browserWorkAgentCancel(z.string().min(1).max(160).parse(runId)),
  );
  handle(ipcChannels.browserWorkAgentResolveApproval, (_event, input) =>
    runtime.browserWorkAgentResolveApproval(
      z
        .object({
          runId: z.string().min(1).max(160),
          approvalId: z.string().min(1).max(160),
          allowed: z.boolean(),
          allowForRun: z.boolean().optional(),
          feedback: z.string().max(4_000).optional(),
        })
        .strict()
        .parse(input),
    ),
  );
  handle(ipcChannels.browserWorkAgentAnswerQuestion, (_event, input) =>
    runtime.browserWorkAgentAnswerQuestion(
      z
        .object({
          runId: z.string().min(1).max(160),
          questionId: z.string().min(1).max(160),
          answers: z
            .array(
              z
                .object({
                  question_id: z.string().min(1).max(128),
                  question: z.string().min(1).max(1_000),
                  selected: z.array(z.string().max(240)).max(12),
                  other_text: z.string().max(2_000).optional(),
                })
                .strict(),
            )
            .max(10),
          skipped: z.boolean().optional(),
        })
        .strict()
        .parse(input),
    ),
  );
  handle(ipcChannels.homeRecordEvent, (_event, input) => {
    const parsed = z
      .object({
        kind: z.enum(['signal.dismissed', 'signal.resolved', 'signal.action', 'workbench.opened', 'home.chat_prompt']),
        pattern_key: z.string().min(1).max(120),
        label: z.string().min(1).max(120),
        metadata: z.record(z.string(), z.unknown()).optional(),
      })
      .strict()
      .parse(input);
    return runtime.homeRecordEvent(parsed);
  });
  handle(ipcChannels.homeConsolidateMemory, () => runtime.homeConsolidateMemory());

  // Overlay window dedicated channels
  handle('seed:meeting-overlay:get-state', () => runtime.meetingOverlayGetState());
  handle('seed:meeting-overlay:start-ready', () => runtime.meetingOverlayStartReady());
  handle('seed:meeting-overlay:pause', () => runtime.meetingPause());
  handle('seed:meeting-overlay:resume', () => runtime.meetingResume());
  handle('seed:meeting-overlay:stop', () => runtime.meetingStop());
  handle('seed:meeting-overlay:set-mode', (_event, mode) =>
    runtime.meetingSetOverlayMode(z.enum(['pill', 'ball']).parse(mode)),
  );
  handle('seed:meeting-overlay:open-main', () => runtime.meetingShowMainWindow());
  handle('seed:meeting-overlay:dismiss-ready', () => runtime.meetingOverlayDismissReady());
  const overlayDragDeltaSchema = z
    .object({
      deltaX: z.number().finite().min(-500).max(500),
      deltaY: z.number().finite().min(-500).max(500),
    })
    .optional();
  const onOverlayDragStart = (event: Electron.IpcMainEvent, raw?: unknown) => {
    try {
      assertTrustedSender(event);
      const parsed = overlayDragDeltaSchema.parse(raw);
      runtime.meetingOverlayStartDrag(parsed?.deltaX ?? 0, parsed?.deltaY ?? 0);
    } catch {
      // ignore untrusted or malformed drag events
    }
  };
  const onOverlayDragMove = (event: Electron.IpcMainEvent) => {
    try {
      assertTrustedSender(event);
      runtime.meetingOverlayMoveDrag();
    } catch {
      // ignore untrusted drag events
    }
  };
  const onOverlayDragEnd = (event: Electron.IpcMainEvent) => {
    try {
      assertTrustedSender(event);
      runtime.meetingOverlayEndDrag();
    } catch {
      // ignore untrusted drag events
    }
  };
  ipcMain.on('seed:meeting-overlay:drag-start', onOverlayDragStart);
  ipcMain.on('seed:meeting-overlay:drag-move', onOverlayDragMove);
  ipcMain.on('seed:meeting-overlay:drag-end', onOverlayDragEnd);
  handle(ipcChannels.listOrphanedPluginData, () => runtime.listOrphanedPluginData());
  handle(ipcChannels.resetOrphanedPluginData, (_event, ids) =>
    runtime.resetOrphanedPluginData(z.array(pluginIdSchema).max(500).parse(ids)),
  );
  handle(ipcChannels.windowCopyText, async (_event, text, html) => {
    const parsedText = z.string().max(10_000_000).parse(text);
    const parsedHtml = z.string().max(10_000_000).optional().parse(html);
    if (parsedHtml && parsedHtml.trim().length > 0) {
      await clipboard.write([
        new ClipboardItem({
          'text/plain': parsedText,
          'text/html': parsedHtml,
        }),
      ]);
      return;
    }
    await clipboard.writeText(parsedText);
  });
  handle(ipcChannels.windowOpenSystemPrivacySettings, async (_event, scope) => {
    const parsed = z.enum(['files_and_folders', 'full_disk_access']).parse(scope);
    if (process.platform !== 'darwin') return false;
    await shell.openExternal(macOsPrivacySettingsUrl(parsed));
    return true;
  });
  handle(ipcChannels.windowEditAction, (event, action) => {
    const parsed = z.enum(['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll']).parse(action);
    event.sender[parsed]();
  });
  handle(ipcChannels.windowMinimize, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize();
  });
  handle(ipcChannels.windowToggleMaximize, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) return false;
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
    return window.isMaximized();
  });
  handle(ipcChannels.windowToggleFullScreen, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (!window) return false;
    window.setFullScreen(!window.isFullScreen());
    return window.isFullScreen();
  });
  handle(ipcChannels.windowToggleDevTools, (event) => {
    event.sender.toggleDevTools();
  });
  handle(ipcChannels.windowClose, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });
  handle(ipcChannels.windowIsMaximized, (event) => BrowserWindow.fromWebContents(event.sender)?.isMaximized() ?? false);

  app.once('will-quit', () => {
    for (const channel of Object.values(ipcChannels)) {
      if (channel !== ipcChannels.event && channel !== ipcChannels.windowMaximizedChanged)
        ipcMain.removeHandler(channel);
    }
    for (const overlayChannel of [
      'seed:meeting-overlay:get-state',
      'seed:meeting-overlay:start-ready',
      'seed:meeting-overlay:pause',
      'seed:meeting-overlay:resume',
      'seed:meeting-overlay:stop',
      'seed:meeting-overlay:set-mode',
      'seed:meeting-overlay:open-main',
      'seed:meeting-overlay:dismiss-ready',
    ]) {
      ipcMain.removeHandler(overlayChannel);
    }
    ipcMain.removeListener('seed:meeting-overlay:drag-start', onOverlayDragStart);
    ipcMain.removeListener('seed:meeting-overlay:drag-move', onOverlayDragMove);
    ipcMain.removeListener('seed:meeting-overlay:drag-end', onOverlayDragEnd);
  });
}

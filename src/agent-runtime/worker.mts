import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { VERSION as PI_CODING_AGENT_VERSION, type ModelRuntime } from '@earendil-works/pi-coding-agent';
import {
  BUILTIN_AGENT_STORAGE_ID,
  type BuiltinAgentMemoryMode,
  type BuiltinAgentModelCatalogState,
  type BuiltinAgentOperation,
  type BuiltinAgentRuntimeCommand,
  type BuiltinAgentRuntimeEvent,
  type BuiltinAgentRuntimeStartConfig,
  type BuiltinAgentSettingsSnapshot,
} from '../shared/agent-runtime.js';
import type { SystemLocationResult } from '../shared/location.js';
import { BuiltinMemoryStore } from './memory-store.mjs';
import { installSystemProxyTransport } from './http-transport.mjs';
import {
  createBuiltinModelRuntime,
  ensureProxyAwareFetch,
  listAvailableModels,
  type SeedCloudModel,
} from './model-runtime.mjs';
import {
  hostedProfileId,
  isModelProfileConfigured,
  normalizeBrainConfig,
  normalizeDualModelConfig,
  preferredDefaultProfileId,
  syncHostedModels,
  type BrainConfig,
} from './model-settings.mjs';
import { BuiltinAgentSessionEngine } from './session-engine.mjs';
import type { DynamicAgentToolDescriptor } from './seed-tools.mjs';
import { BuiltinSkillRegistry } from './skill-registry.mjs';

type ParentPort = {
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  postMessage(message: BuiltinAgentRuntimeEvent): void;
};

const parentPort = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort;
if (!parentPort) throw new Error('Built-in Agent Runtime requires an Electron utility process.');

const emit = (event: BuiltinAgentRuntimeEvent) => parentPort.postMessage(event);
const pendingHost = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
const activeCalls = new Map<string, AbortController>();

function invokeHost(service: string, args: Record<string, unknown>): Promise<unknown> {
  const requestId = randomUUID();
  return new Promise<unknown>((resolve, reject) => {
    pendingHost.set(requestId, { resolve, reject });
    emit({ type: 'host.invoke', requestId, service, arguments: args });
  });
}

function reportDiagnostic(event: string, error: unknown) {
  emit({
    type: 'diagnostic',
    event,
    message: error instanceof Error ? error.message : String(error),
    ...(error instanceof Error ? { error_name: error.name, error_stack: error.stack } : {}),
  });
}

process.on('uncaughtExceptionMonitor', (error) => reportDiagnostic('agent_runtime.uncaught_exception', error));
process.on('unhandledRejection', (reason) => {
  reportDiagnostic('agent_runtime.unhandled_rejection', reason);
  setImmediate(() => process.exit(1));
});

let startConfig: BuiltinAgentRuntimeStartConfig | null = null;
let brainConfig: BrainConfig = normalizeBrainConfig({});
let preferredDefaultId = '';
let hostedModels: SeedCloudModel[] = [];
let hostedModelsState: BuiltinAgentModelCatalogState = { status: 'idle' };
let modelRuntime: ModelRuntime | null = null;
let rebuildInFlight: { force: boolean; promise: Promise<ModelRuntime> } | null = null;
let memoryStore: BuiltinMemoryStore | null = null;
let skillRegistry: BuiltinSkillRegistry | null = null;
let sessionEngine: BuiltinAgentSessionEngine | null = null;
let closeHttpTransport: (() => Promise<void>) | null = null;

async function readStoredSetting(settingId: string): Promise<unknown> {
  return await invokeHost('seed.agent.storage.get', {
    storage_id: BUILTIN_AGENT_STORAGE_ID,
    setting_id: settingId,
  });
}

async function writeStoredSetting(settingId: string, value: unknown): Promise<void> {
  await invokeHost('seed.agent.storage.set', {
    storage_id: BUILTIN_AGENT_STORAGE_ID,
    setting_id: settingId,
    value,
  });
}

async function fetchHostedModels(options?: { allowCache?: boolean; force?: boolean }): Promise<SeedCloudModel[]> {
  try {
    const allowCache = options?.allowCache === true;
    const force = options?.force === true;
    const value = await invokeHost('seed.cloud.models', {
      capability_id: 'hosted_models',
      method: 'complete',
      include_meta: true,
      allow_cache: allowCache,
      ...(force ? { force: true } : {}),
    });
    if (Array.isArray(value)) {
      hostedModels = value as SeedCloudModel[];
      hostedModelsState = {
        status: hostedModels.length > 0 ? 'ready' : 'empty',
        updated_at: Date.now(),
      };
    } else if (value && typeof value === 'object' && 'models' in value) {
      const envelope = value as { models?: unknown; meta?: BuiltinAgentModelCatalogState };
      hostedModels = Array.isArray(envelope.models) ? (envelope.models as SeedCloudModel[]) : [];
      hostedModelsState = envelope.meta ?? {
        status: hostedModels.length > 0 ? 'ready' : 'empty',
        updated_at: Date.now(),
      };
    }
  } catch (error) {
    if (hostedModels.length > 0) {
      hostedModelsState = {
        ...hostedModelsState,
        status: 'degraded',
        error_code: 'network_error',
        error_message: error instanceof Error ? error.message : String(error),
        updated_at: Date.now(),
      };
    } else {
      hostedModelsState = {
        status: 'error',
        error_code: 'network_error',
        error_message: error instanceof Error ? error.message : String(error),
        updated_at: Date.now(),
      };
    }
  }
  return hostedModels;
}

async function rebuildModelRuntime(options?: { allowCache?: boolean; force?: boolean }): Promise<ModelRuntime> {
  if (!startConfig) throw new Error('Built-in Agent Runtime is not started.');
  const wantForce = options?.force === true;
  if (rebuildInFlight) {
    if (wantForce && !rebuildInFlight.force) {
      await rebuildInFlight.promise.catch(() => undefined);
      return await rebuildModelRuntime({ allowCache: false, force: true });
    }
    return await rebuildInFlight.promise;
  }

  const work = (async (): Promise<ModelRuntime> => {
    const models = await fetchHostedModels(options);
    syncHostedModels(brainConfig, models, preferredDefaultId);
    modelRuntime = await createBuiltinModelRuntime({
      config: brainConfig,
      dataPath: startConfig!.dataPath,
      cloudModels: models,
      cloudRelay: (request) => {
        const { operation, ...args } = request;
        if (typeof operation !== 'string' || !['stream.start', 'stream.next', 'stream.close'].includes(operation)) {
          throw new Error('Unsupported Cloud model stream operation.');
        }
        return invokeHost(`seed.cloud.relay.${operation}`, {
          capability_id: 'hosted_models',
          method: 'complete',
          ...args,
        });
      },
    });
    return modelRuntime;
  })();

  rebuildInFlight = { force: wantForce, promise: work };
  try {
    return await work;
  } finally {
    if (rebuildInFlight?.promise === work) {
      rebuildInFlight = null;
    }
  }
}

async function ensureModelRuntime(options?: { forceRefresh?: boolean }): Promise<ModelRuntime> {
  if (options?.forceRefresh) {
    return await rebuildModelRuntime({ allowCache: false, force: true });
  }
  if (!modelRuntime) {
    return await rebuildModelRuntime({ allowCache: true });
  }
  const hasConfiguredModel = brainConfig.model_profiles.some((item) => isModelProfileConfigured(item));
  if (!hasConfiguredModel) {
    return await rebuildModelRuntime({ allowCache: false, force: true });
  }
  return modelRuntime;
}

function normalizeMemoryMode(value: unknown): BuiltinAgentMemoryMode {
  const mode =
    value && typeof value === 'object' && 'values' in value
      ? (value as { values?: { mode?: unknown } }).values?.mode
      : (value as { mode?: unknown } | null)?.mode;
  return mode === 'read_only' || mode === 'off' ? mode : 'manual';
}

async function startRuntime(config: BuiltinAgentRuntimeStartConfig): Promise<void> {
  startConfig = config;
  ensureProxyAwareFetch();
  if (!closeHttpTransport) {
    closeHttpTransport = installSystemProxyTransport(
      (url) => invokeHost('seed.network.resolve-proxy', { url }) as Promise<{ proxy: string }>,
    );
  }
  await mkdir(config.dataPath, { recursive: true });
  const [customModels, hostedSelection, dualModelRouting, browserExecutorSetting, memorySetting, cloudModels] =
    await Promise.all([
      readStoredSetting('custom-conversation-models').catch(() => undefined),
      readStoredSetting('hosted-conversation-model').catch(() => undefined),
      readStoredSetting('dual-model-routing').catch(() => undefined),
      readStoredSetting('browser-executor-model').catch(() => undefined),
      readStoredSetting('global-memory').catch(() => undefined),
      fetchHostedModels({ allowCache: true }),
    ]);
  preferredDefaultId = preferredDefaultProfileId(customModels, hostedSelection);
  brainConfig = normalizeBrainConfig(customModels, cloudModels, hostedSelection, dualModelRouting);
  const rawBrowserExec =
    browserExecutorSetting && typeof browserExecutorSetting === 'object'
      ? 'values' in browserExecutorSetting
        ? (browserExecutorSetting as { values?: { executor_model_profile_id?: unknown } }).values
            ?.executor_model_profile_id
        : (browserExecutorSetting as { executor_model_profile_id?: unknown }).executor_model_profile_id
      : undefined;
  if (typeof rawBrowserExec === 'string' && rawBrowserExec.trim()) {
    brainConfig.browser_executor_model_profile_id = rawBrowserExec.trim();
  }

  memoryStore = new BuiltinMemoryStore(join(config.dataPath, 'memory', 'state.json'));
  await memoryStore.initialize(normalizeMemoryMode(memorySetting));

  skillRegistry = new BuiltinSkillRegistry(config.dataPath);
  await skillRegistry.initialize();

  await rebuildModelRuntime({ allowCache: true });

  sessionEngine = new BuiltinAgentSessionEngine(
    config.dataPath,
    () => brainConfig,
    ensureModelRuntime,
    memoryStore,
    skillRegistry,
    (ownerId, run) => emit({ type: 'run.changed', owner_id: ownerId, run }),
    async () => {
      const value = await invokeHost('seed.agent.tools.list', {});
      return Array.isArray(value) ? (value as DynamicAgentToolDescriptor[]) : [];
    },
    async (input) => {
      input.signal?.throwIfAborted();
      return await invokeHost('seed.agent.tools.invoke', {
        provider_plugin_id: input.provider_plugin_id,
        capability: input.capability,
        method: input.method,
        arguments: input.arguments,
        ...(input.cwd ? { cwd: input.cwd } : {}),
        ...(input.auth_id ? { auth_id: input.auth_id } : {}),
        ...(input.session_id ? { session_id: input.session_id } : {}),
        ...(input.approval ? { approval: input.approval } : {}),
        include_billing: true,
        request_id: input.request_id || randomUUID(),
      });
    },
    async (operation, signal) => {
      signal?.throwIfAborted();
      return await invokeHost('seed.workbench.invoke', { operation });
    },
    (ownerId, contextId, sessionId, runId, event) =>
      emit({
        type: 'run.event',
        owner_id: ownerId,
        context_id: contextId,
        session_id: sessionId,
        run_id: runId,
        event,
      }),
    async () => {
      const value = await invokeHost('seed.agent.skills.plugin_paths', {});
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
    },
    () => emit({ type: 'skills.changed' }),
    async (action, args, signal) => {
      signal?.throwIfAborted();
      return await invokeHost('seed.personal.invoke', { action, args });
    },
    () => hostedModelsState,
    async () =>
      (await invokeHost('seed.system.location.current', {
        ...(startConfig?.locale ? { locale: startConfig.locale } : {}),
      })) as SystemLocationResult,
  );
  await sessionEngine.initialize();
  emit({ type: 'ready', piVersion: PI_CODING_AGENT_VERSION });
}

async function executeOperation(operation: BuiltinAgentOperation, signal: AbortSignal): Promise<unknown> {
  if (!startConfig || !memoryStore || !skillRegistry || !sessionEngine) {
    throw new Error('Built-in Agent Runtime is not ready.');
  }
  switch (operation.type) {
    case 'health':
      return { ok: true, pi_version: PI_CODING_AGENT_VERSION };
    case 'models.list': {
      const force = operation.force !== false;
      const runtime = await rebuildModelRuntime({ force, allowCache: !force });
      return { models: listAvailableModels(brainConfig, runtime, hostedModels) };
    }
    case 'settings.snapshot': {
      const force = operation.force_refresh === true;
      const runtime = await rebuildModelRuntime({ force, allowCache: !force });
      const customProfiles = brainConfig.model_profiles
        .filter((profile) => profile.provider !== 'seed')
        .map((profile) => ({
          id: profile.id,
          provider: profile.provider as Exclude<typeof profile.provider, 'seed'>,
          model: profile.model,
          base_url: profile.base_url,
          has_api_key: Boolean(profile.api_key),
          ...(profile.context_window !== undefined ? { context_window: profile.context_window } : {}),
          ...(profile.max_output_tokens !== undefined ? { max_output_tokens: profile.max_output_tokens } : {}),
        }));
      const snapshot: BuiltinAgentSettingsSnapshot = {
        models: listAvailableModels(brainConfig, runtime, hostedModels),
        model_catalog: hostedModelsState,
        custom_profiles: customProfiles,
        default_model_profile_id: brainConfig.default_model_profile_id,
        dual_model_routing: brainConfig.dual_model_routing,
        ...(brainConfig.browser_executor_model_profile_id
          ? { browser_executor_model_profile_id: brainConfig.browser_executor_model_profile_id }
          : {}),
        memory: memoryStore.view(operation.organization_id),
        skills: await skillRegistry.summaries(),
      };
      return snapshot;
    }
    case 'models.save_custom': {
      const existingById = new Map(
        brainConfig.model_profiles.filter((item) => item.provider !== 'seed').map((item) => [item.id, item]),
      );
      const nextProfiles = operation.profiles.map((entry, index) => {
        const id = entry.id?.trim() || `model-${index + 1}`;
        const existing = existingById.get(id);
        return {
          id,
          provider: entry.provider,
          model: entry.model.trim(),
          base_url: (entry.base_url ?? '').trim(),
          api_key: entry.api_key !== undefined ? entry.api_key.trim() : existing?.api_key || '',
          ...(entry.context_window !== undefined ? { context_window: entry.context_window } : {}),
          ...(entry.max_output_tokens !== undefined ? { max_output_tokens: entry.max_output_tokens } : {}),
        };
      });
      const defaultProfileId = operation.default_profile_id?.trim() || preferredDefaultId;
      await writeStoredSetting('custom-conversation-models', {
        profiles: nextProfiles,
        default_profile_id: defaultProfileId,
      });
      preferredDefaultId = defaultProfileId;
      brainConfig = normalizeBrainConfig(
        { profiles: nextProfiles, default_profile_id: defaultProfileId },
        hostedModels,
        undefined,
        brainConfig.dual_model_routing,
      );
      const runtime = await rebuildModelRuntime();
      return { models: listAvailableModels(brainConfig, runtime, hostedModels) };
    }
    case 'models.save_dual_routing': {
      const normalized = normalizeDualModelConfig(
        {
          enabled: operation.enabled,
          planner_model_profile_id: operation.planner_model_profile_id,
          executor_model_profile_id: operation.executor_model_profile_id,
        },
        brainConfig,
      );
      await writeStoredSetting('dual-model-routing', normalized);
      brainConfig = {
        ...brainConfig,
        dual_model_routing: normalized,
      };
      const runtime = await rebuildModelRuntime();
      return {
        dual_model_routing: brainConfig.dual_model_routing,
        models: listAvailableModels(brainConfig, runtime, hostedModels),
      };
    }
    case 'models.save_browser_executor': {
      const executorId = operation.executor_model_profile_id.trim();
      await writeStoredSetting('browser-executor-model', { executor_model_profile_id: executorId });
      brainConfig = {
        ...brainConfig,
        browser_executor_model_profile_id: executorId,
      };
      return { browser_executor_model_profile_id: executorId };
    }
    case 'models.select_default': {
      const target = brainConfig.model_profiles.find((item) => item.id === operation.profile_id);
      if (!target) throw new Error(`Model profile not found: ${operation.profile_id}`);
      preferredDefaultId = target.id;
      if (target.provider === 'seed') {
        await writeStoredSetting('hosted-conversation-model', {
          default_profile_id: target.id,
          profiles: [{ id: hostedProfileId(target.model), model: target.model }],
        });
      } else {
        const customProfiles = brainConfig.model_profiles.filter((item) => item.provider !== 'seed');
        await writeStoredSetting('custom-conversation-models', {
          profiles: customProfiles,
          default_profile_id: target.id,
        });
        await writeStoredSetting('hosted-conversation-model', { default_profile_id: '', profiles: [] });
      }
      syncHostedModels(brainConfig, hostedModels, preferredDefaultId);
      return { default_model_profile_id: brainConfig.default_model_profile_id };
    }
    case 'skills.list':
      return { skills: await skillRegistry.summaries() };
    case 'skills.remove':
      await skillRegistry.remove(operation.id);
      emit({ type: 'skills.changed' });
      return { skills: await skillRegistry.summaries() };
    case 'memory.view':
      return memoryStore.view(operation.organization_id);
    case 'memory.set_mode':
      memoryStore.setMode(operation.mode);
      await writeStoredSetting('global-memory', { values: { mode: operation.mode } });
      return memoryStore.view(operation.organization_id);
    case 'memory.upsert':
      return await memoryStore.upsertEntry({
        id: operation.id,
        expected_revision: operation.expected_revision,
        content: operation.content,
        category: operation.category,
        layer: operation.layer,
        status: operation.status,
        organization_id: operation.organization_id,
        view_organization_id: operation.view_organization_id,
        locked: operation.locked,
        expires_at: operation.expires_at,
        attachments: operation.attachments,
        source: operation.source,
      });
    case 'memory.confirm':
      return await memoryStore.confirm(operation.id, operation.expected_revision, operation.organization_id);
    case 'memory.reject':
      return await memoryStore.reject(operation.id, operation.expected_revision, operation.organization_id);
    case 'memory.remove':
      return await memoryStore.remove(operation.id, operation.expected_revision, operation.organization_id);
    case 'memory.clear':
      return await memoryStore.clear(operation.expected_revision, operation.organization_id);
    case 'sessions.open':
      return await sessionEngine.openSession(operation);
    case 'sessions.get':
      return await sessionEngine.getSession(operation);
    case 'sessions.list':
      return await sessionEngine.listSessions(operation);
    case 'sessions.rename':
      return await sessionEngine.renameSession(operation);
    case 'sessions.set_model_selection':
      return await sessionEngine.setSessionModelSelection(operation);
    case 'sessions.search':
      return await sessionEngine.searchSessions(operation);
    case 'sessions.delete':
      return await sessionEngine.deleteSession(operation);
    case 'sessions.reset':
      return await sessionEngine.resetSession(operation);
    case 'sessions.pending_questions':
      return await sessionEngine.listPendingQuestionContexts(operation);
    case 'sessions.read_resource':
      return await sessionEngine.readSessionResource(operation);
    case 'contexts.list':
      return sessionEngine.listContexts(operation.owner_id);
    case 'contexts.delete':
      return await sessionEngine.deleteContext(operation);
    case 'events.append':
      return await sessionEngine.appendEvent(operation);
    case 'messages.submit':
      return await sessionEngine.submitMessage(operation);
    case 'runs.get':
      return sessionEngine.getRun(operation.owner_id, operation.run_id);
    case 'runs.wait':
      return await sessionEngine.waitForRun(operation.owner_id, operation.run_id, operation.timeout_ms, signal);
    case 'runs.events':
      return await sessionEngine.readRunEvents(operation);
    case 'runs.cancel':
      return await sessionEngine.cancelRun(operation.owner_id, operation.run_id);
    case 'runs.steer':
      return await sessionEngine.steerRun(operation);
    case 'runs.answer_question':
      return await sessionEngine.answerRunQuestion(operation);
    case 'runs.respond_work_mode':
      return await sessionEngine.respondWorkModeRequest(operation);
    case 'runs.respond_approval':
      return await sessionEngine.respondCapabilityApproval(operation);
    case 'sessions.cancel_goal':
      return await sessionEngine.cancelGoal(operation);
    case 'workbench.generate_object':
      return await sessionEngine.generateWorkbenchObject({ ...operation, signal });
  }
}

async function handleCommand(command: BuiltinAgentRuntimeCommand) {
  if (command.type === 'host.result') {
    const pending = pendingHost.get(command.requestId);
    if (!pending) return;
    pendingHost.delete(command.requestId);
    if (command.ok) pending.resolve(command.result);
    else {
      pending.reject(
        Object.assign(new Error(command.error || 'Host service failed.'), {
          code: command.errorCode || 'host_service_failed',
          ...(command.errorBilling !== undefined ? { billing: command.errorBilling } : {}),
        }),
      );
    }
    return;
  }
  if (command.type === 'start') {
    await startRuntime(command.config);
    return;
  }
  if (command.type === 'configure') {
    if (startConfig) startConfig = { ...startConfig, locale: command.locale };
    return;
  }
  if (command.type === 'cancel') {
    activeCalls.get(command.requestId)?.abort(new Error('Agent runtime call cancelled.'));
    return;
  }
  if (command.type === 'call') {
    const controller = new AbortController();
    activeCalls.set(command.requestId, controller);
    try {
      const result = await executeOperation(command.operation, controller.signal);
      emit({ type: 'result', requestId: command.requestId, ok: true, result });
    } catch (error) {
      emit({
        type: 'result',
        requestId: command.requestId,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        errorCode:
          error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
            ? error.code
            : 'agent_runtime_error',
      });
    } finally {
      activeCalls.delete(command.requestId);
    }
    return;
  }
  if (command.type === 'stop') {
    for (const controller of activeCalls.values()) controller.abort(new Error('Agent runtime stopping.'));
    await sessionEngine?.shutdown().catch(() => undefined);
    await closeHttpTransport?.().catch(() => undefined);
    closeHttpTransport = null;
    process.exit(0);
  }
}

parentPort.on('message', (event) => {
  void handleCommand(event.data as BuiltinAgentRuntimeCommand).catch((error) => {
    reportDiagnostic('agent_runtime.command_failed', error);
  });
});

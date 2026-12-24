import { join } from 'node:path';
import {
  createAssistantMessageEventStream,
  createModels,
  createProvider,
  envApiKeyAuth,
  getSupportedThinkingLevels,
  InMemoryCredentialStore,
  InMemoryModelsStore,
  type Api,
  type Message,
  type Model,
  type ModelThinkingLevel,
  type MutableModels,
  type Provider,
  type ProviderStreams,
} from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { googleProvider } from '@earendil-works/pi-ai/providers/google';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { qwenTokenPlanCnProvider } from '@earendil-works/pi-ai/providers/qwen-token-plan-cn';
import { xiaomiProvider } from '@earendil-works/pi-ai/providers/xiaomi';
import { ModelRuntime, type VirtualModelDefinition } from '@earendil-works/pi-coding-agent';
import { EnvHttpProxyAgent, install, setGlobalDispatcher } from 'undici';
import {
  DUAL_MODEL_VIRTUAL_MODEL_ID,
  DUAL_MODEL_VIRTUAL_PROFILE_ID,
  DUAL_MODEL_VIRTUAL_PROVIDER,
  PRESENT_PLAN_APPROVE_VALUE,
  type BuiltinAgentModelProfile,
  type BuiltinAgentModelSummary,
} from '../shared/agent-runtime.js';
import { attachCreditSettlement } from './credit-settlement.mjs';
import { isModelProfileConfigured, type BrainConfig } from './model-settings.mjs';
import { WORKBENCH_WRITE_TOOL_NAMES } from './workbench-plan-extension.mjs';

let proxyInstalled = false;
export function ensureProxyAwareFetch() {
  if (proxyInstalled) return;
  proxyInstalled = true;
  setGlobalDispatcher(new EnvHttpProxyAgent({ connect: { autoSelectFamilyAttemptTimeout: 2_000 } }));
  install();
}

export type SeedCloudModelCall = (request: Record<string, unknown>) => Promise<unknown>;
export type SeedCloudModel = {
  model_id: string;
  display_name: string;
  icon_data_url?: string | null;
  icon_dark_data_url?: string | null;
  badge?: string | null;
  source?: 'platform' | 'organization';
  organization_id?: string | null;
  organization_name?: string | null;
  billing_type?: 'credits' | 'org_byok';
  display_original_multiplier_basis_points?: number | null;
  display_discounted_multiplier_basis_points?: number | null;
  max_output_tokens?: number;
  context_window?: number;
  supported_parameters?: string[];
  architecture?: {
    input_modalities: string[];
    output_modalities: string[];
  } | null;
  reasoning?: {
    supported_efforts?: string[] | null;
    mandatory?: boolean;
    default_enabled?: boolean | null;
    default_effort?: string | null;
  } | null;
};

function cloudRelayErrorStatus(code: string): number {
  if (code === 'plugin_not_published') return 409;
  if (code === 'credit_relay_request_too_large') return 413;
  if (code === 'insufficient_credits') return 402;
  if (code === 'plugin_not_authorized' || code === 'organization_model_policy_restricted') return 403;
  if (code === 'credit_relay_upstream_failed') return 502;
  if (code === 'credit_relay_outcome_uncertain') return 503;
  return 400;
}

function normalizeCloudTransportError(error: unknown, signal: AbortSignal): Error {
  const cause = error instanceof Error ? error : new Error(String(error));
  if (signal.aborted) return cause;
  if (cause.name === 'AbortError' || /(?:this |the )?operation was aborted/i.test(cause.message)) {
    return new Error(`Cloud model connection lost: ${cause.message}`, { cause });
  }
  return cause;
}

function createSeedCloudProvider(
  profiles: BuiltinAgentModelProfile[],
  call: SeedCloudModelCall,
  cloudModels: SeedCloudModel[],
): Provider {
  const api = openAICompletionsApi();
  const byId = new Map(cloudModels.map((item) => [item.model_id, item]));
  const createCloudFetch =
    (onSettlement?: (billing: unknown) => void): typeof fetch =>
    async (input, init) => {
    const request = new Request(input, init);
    request.signal.throwIfAborted();
    const payload = JSON.parse(await request.text()) as Record<string, unknown>;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Invalid model request.');
    }
    const { stream_options: _streamOptions, ...body } = payload;
    let result: { stream_id?: unknown };
    try {
      result = (await call({
        operation: 'stream.start',
        model_id: body.model,
        payload: { ...body, stream: true },
      })) as { stream_id?: unknown };
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
      if (
        code === 'insufficient_credits' ||
        code.startsWith('credit_') ||
        code.startsWith('billing_') ||
        code === 'plugin_not_authorized' ||
        code === 'plugin_not_published'
      ) {
        return new Response(
          JSON.stringify({ error: { code, message: error instanceof Error ? error.message : String(error) } }),
          {
            status: cloudRelayErrorStatus(code),
            headers: { 'content-type': 'application/json; charset=utf-8' },
          },
        );
      }
      throw normalizeCloudTransportError(error, request.signal);
    }
    if (typeof result?.stream_id !== 'string') throw new Error('Cloud model stream is missing.');
    const streamId = result.stream_id;
    let finished = false;
    let closeRequested = false;
    let streamController: ReadableStreamDefaultController<Uint8Array>;
    const close = () => {
      if (closeRequested) return;
      closeRequested = true;
      void call({ operation: 'stream.close', stream_id: streamId }).catch(() => undefined);
    };
    const abort = () => {
      if (finished) return;
      finished = true;
      request.signal.removeEventListener('abort', abort);
      close();
      streamController.error(request.signal.reason || new DOMException('The operation was aborted.', 'AbortError'));
    };
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          streamController = controller;
          request.signal.addEventListener('abort', abort, { once: true });
          if (request.signal.aborted) abort();
        },
        async pull(controller) {
          if (finished) return;
          try {
            const next = (await call({ operation: 'stream.next', stream_id: streamId })) as {
              done?: boolean;
              chunk?: string;
              billing?: unknown;
            };
            if (finished) return;
            if (next.done) {
              onSettlement?.(next.billing);
              finished = true;
              request.signal.removeEventListener('abort', abort);
              controller.close();
            } else if (typeof next.chunk === 'string') {
              controller.enqueue(new Uint8Array(Buffer.from(next.chunk, 'base64')));
            } else {
              throw new Error('Cloud model stream returned an invalid chunk.');
            }
          } catch (error) {
            if (finished) return;
            finished = true;
            request.signal.removeEventListener('abort', abort);
            close();
            controller.error(normalizeCloudTransportError(error, request.signal));
          }
        },
        cancel() {
          finished = true;
          request.signal.removeEventListener('abort', abort);
          close();
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream; charset=utf-8' } },
    );
  };

  const models: Model<'openai-completions'>[] = profiles
    .filter((profile) => profile.provider === 'seed')
    .map((profile) => {
      const meta = byId.get(profile.model);
      const input: ('text' | 'image')[] = meta?.architecture?.input_modalities?.includes('image')
        ? ['text', 'image']
        : ['text'];
      const supported = meta?.reasoning?.supported_efforts ?? [];
      const levels = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
      const reasoning = Boolean(
        meta?.reasoning &&
          (supported.some((effort) => effort !== 'none' && effort !== 'off') || meta.reasoning.mandatory),
      );
      const isOrgByok =
        profile.model.startsWith('edge:') ||
        meta?.billing_type === 'org_byok' ||
        meta?.source === 'organization';
      return {
        id: profile.model,
        name: meta?.display_name || profile.model,
        api: 'openai-completions',
        provider: 'seed',
        baseUrl: 'https://seed-cloud-relay.local/v1',
        reasoning,
        ...(reasoning
          ? {
              thinkingLevelMap: {
                ...(isOrgByok
                  ? meta?.reasoning?.mandatory
                    ? { off: null }
                    : {}
                  : { off: !meta?.reasoning?.mandatory ? 'none' : null }),
                ...Object.fromEntries(levels.map((level) => [level, supported.includes(level) ? level : null])),
              },
              compat: { thinkingFormat: isOrgByok ? ('openai' as const) : ('openrouter' as const) },
            }
          : {}),
        input,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: meta?.context_window || 128_000,
        maxTokens: meta?.max_output_tokens || 16_384,
      };
    });

  const streams: ProviderStreams = {
    stream(model, context, options) {
      const inner = createAssistantMessageEventStream();
      let billing: unknown;
      const customFetch = createCloudFetch((value) => {
        billing = value;
      });
      const upstream = api.stream(model as Model<'openai-completions'>, context, {
        ...options,
        apiKey: 'seed-cloud-relay',
        fetch: customFetch,
      } as Parameters<typeof api.stream>[2]);
      void (async () => {
        try {
          for await (const event of upstream) {
            if (event.type === 'done') attachCreditSettlement(event.message, billing);
            if (event.type === 'error') attachCreditSettlement(event.error, billing);
            inner.push(event);
          }
          inner.end();
        } catch (error) {
          const errorMessage = {
            role: 'assistant' as const,
            content: [],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: (options?.signal?.aborted ? 'aborted' : 'error') as 'aborted' | 'error',
            errorMessage: error instanceof Error ? error.message : String(error),
            timestamp: Date.now(),
          };
          attachCreditSettlement(errorMessage, billing);
          inner.push({
            type: 'error',
            reason: options?.signal?.aborted ? 'aborted' : 'error',
            error: errorMessage,
          });
          inner.end();
        }
      })();
      return inner;
    },
    streamSimple(model, context, options) {
      return streams.stream(model, context, options as Parameters<ProviderStreams['stream']>[2]);
    },
  };

  return createProvider({
    id: 'seed',
    name: 'MotusAI Seed',
    baseUrl: 'https://seed-cloud-relay.local/v1',
    auth: { apiKey: envApiKeyAuth('MotusAI Seed', ['SEED_CLOUD_RELAY_KEY']) },
    models,
    api: streams,
  });
}

const QWEN_BASE_URL_PATTERN = /dashscope(?:-intl)?\.aliyuncs\.com|qianwenaiapi\.com|qwencloudapi\.com/i;
const QWEN_SNAPSHOT_SUFFIX_PATTERN = /-(?:\d{4}(?:-\d{2}-\d{2})?|\d{2}-\d{2}|\d{8}|latest)$/i;
const QWEN_HYBRID_THINKING_PATTERN = /^(?:qwen3|qwen4|qwq)/i;

function isQwenCompatibleProfile(profile: BuiltinAgentModelProfile, baseUrl: string): boolean {
  if (profile.provider === 'dashscope') return true;
  if (QWEN_BASE_URL_PATTERN.test(baseUrl)) return true;
  return profile.provider === 'openai-completions' && profile.model.trim().toLowerCase().startsWith('qwen');
}

function findModelInList(models: readonly Model<Api>[], modelId: string, allowQwenSnapshotMatch: boolean): Model<Api> | undefined {
  const exact = models.find((item) => item.id === modelId);
  if (exact) return exact;
  const lower = modelId.toLowerCase();
  const caseInsensitive = models.find((item) => item.id.toLowerCase() === lower);
  if (caseInsensitive || !allowQwenSnapshotMatch) return caseInsensitive;
  const stripped = lower.replace(QWEN_SNAPSHOT_SUFFIX_PATTERN, '');
  if (!stripped || stripped === lower) return undefined;
  return models.find((item) => item.id.toLowerCase() === stripped);
}

function findOpenRouterQwenModelMatch(modelId: string): Model<Api> | undefined {
  const requested = modelId.trim().toLowerCase().replace(/^qwen\//, '');
  if (!requested) return undefined;
  const requestedBase = requested.replace(QWEN_SNAPSHOT_SUFFIX_PATTERN, '');
  const candidates = openrouterProvider()
    .getModels()
    .filter((item) => item.id.toLowerCase().startsWith('qwen/') && !item.id.includes(':'));
  const stripPrefix = (id: string) => id.toLowerCase().replace(/^qwen\//, '');
  const matched =
    candidates.find((item) => stripPrefix(item.id) === requested) ??
    candidates.find((item) => stripPrefix(item.id) === requestedBase) ??
    candidates.find((item) => stripPrefix(item.id).replace(QWEN_SNAPSHOT_SUFFIX_PATTERN, '') === requestedBase);
  if (!matched) return undefined;
  const { thinkingLevelMap: _ignoredThinkingLevelMap, ...rest } = matched;
  return {
    ...rest,
    ...(rest.api === 'openai-completions'
      ? { compat: { thinkingFormat: 'qwen' as const, supportsStore: false } }
      : {}),
  } as Model<Api>;
}

function findStaticModelMatch(profile: BuiltinAgentModelProfile, baseUrl: string): Model<Api> | undefined {
  const modelId = profile.model.trim();
  if (!modelId) return undefined;
  const qwenCompatible = isQwenCompatibleProfile(profile, baseUrl);
  const directModels = builtinStaticProvider(profile.provider)?.getModels() ?? [];
  const directMatch = findModelInList(directModels, modelId, profile.provider === 'dashscope');
  if (directMatch) return directMatch;
  if (!qwenCompatible) return undefined;
  return (
    findModelInList(qwenTokenPlanCnProvider().getModels(), modelId, true) ??
    findOpenRouterQwenModelMatch(modelId)
  );
}

function applyProfileLimits<T extends Api>(model: Model<T>, profile: BuiltinAgentModelProfile): Model<T> {
  if (!profile.context_window && !profile.max_output_tokens) return model;
  return {
    ...model,
    ...(profile.context_window ? { contextWindow: profile.context_window } : {}),
    ...(profile.max_output_tokens ? { maxTokens: profile.max_output_tokens } : {}),
  };
}

function createOpenAICompatibleProvider(profile: BuiltinAgentModelProfile): Provider {
  const providerId = customProfileProviderId(profile);
  const api = openAICompletionsApi();
  const baseUrl = profile.base_url || 'https://api.openai.com/v1';
  const qwenCompatible = isQwenCompatibleProfile(profile, baseUrl);
  const staticMatch = findStaticModelMatch(profile, baseUrl);
  const input: ('text' | 'image')[] = staticMatch?.input?.length
    ? [...staticMatch.input]
    : ['text', 'image'];
  const staticCompat =
    staticMatch?.api === 'openai-completions' && staticMatch.compat ? { ...staticMatch.compat } : undefined;
  const compat = staticCompat ?? (qwenCompatible ? { thinkingFormat: 'qwen' as const, supportsStore: false } : undefined);
  const reasoning = staticMatch?.reasoning ?? (qwenCompatible && QWEN_HYBRID_THINKING_PATTERN.test(profile.model.trim()));
  const model: Model<'openai-completions'> = {
    id: profile.model,
    name: staticMatch?.name || profile.model,
    api: 'openai-completions',
    provider: providerId,
    baseUrl,
    reasoning,
    ...(staticMatch?.thinkingLevelMap ? { thinkingLevelMap: { ...staticMatch.thinkingLevelMap } } : {}),
    ...(compat ? { compat } : {}),
    input,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: profile.context_window || staticMatch?.contextWindow || 128_000,
    maxTokens: profile.max_output_tokens || staticMatch?.maxTokens || 16_384,
  };
  return createProvider({
    id: providerId,
    name: profile.provider,
    baseUrl,
    auth: { apiKey: envApiKeyAuth(profile.provider, []) },
    models: [model],
    api,
  });
}

export function customProfileProviderId(profile: BuiltinAgentModelProfile): string {
  if (profile.provider === 'seed') return 'seed';
  if (profile.provider === 'openai-completions' || profile.provider === 'dashscope' || profile.base_url) {
    return profile.id.startsWith('custom-') ? profile.id : `custom-${profile.id}`;
  }
  return profile.provider;
}

export type DualModelRouterState = {
  phase: 'planning' | 'executing';
};

function isToolResultApprovedPlan(message: Message): boolean {
  if (message.role !== 'toolResult' || message.toolName !== 'present_plan' || message.isError) {
    return false;
  }
  const details =
    'details' in message && message.details && typeof message.details === 'object'
      ? (message.details as { status?: unknown })
      : undefined;
  if (details?.status === 'approved') return true;
  if (Array.isArray(message.content)) {
    const joined = message.content
      .map((part) => (part.type === 'text' ? part.text : ''))
      .join('\n');
    if (
      /"status"\s*:\s*"approved"/.test(joined) ||
      joined.includes(PRESENT_PLAN_APPROVE_VALUE) ||
      joined.includes('确认并开始构建')
    ) {
      return true;
    }
  }
  return false;
}

function hasTransitionedToExecutionInTurn(messages: readonly Message[]): boolean {
  let lastUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'user') {
      lastUserIndex = i;
      break;
    }
  }
  const turnMessages = lastUserIndex >= 0 ? messages.slice(lastUserIndex + 1) : messages;
  return turnMessages.some((message) => {
    if (message.role !== 'toolResult' || message.isError) return false;
    return isToolResultApprovedPlan(message) || WORKBENCH_WRITE_TOOL_NAMES.has(message.toolName);
  });
}

/**
 * Registers a Pi native `VirtualModelDefinition` that uses `plannerModel` while exploring/planning
 * and switches once to `executorModel` after `present_plan` is approved or the first write tool executes.
 * Direct out-of-loop calls (summaries/compaction) always route to `executorModel`.
 */
export function buildDualModelVirtualDefinition(options: {
  plannerModel: Model<Api>;
  executorModel: Model<Api>;
}): VirtualModelDefinition<DualModelRouterState> {
  const { plannerModel, executorModel } = options;
  const plannerThinking = getSupportedThinkingLevels(plannerModel);
  const executorThinking = getSupportedThinkingLevels(executorModel);
  const thinkingLevels = [...new Set([...plannerThinking, ...executorThinking])] as ModelThinkingLevel[];
  const plannerSupportsImage = Array.isArray(plannerModel.input) && plannerModel.input.includes('image');
  const executorSupportsImage = Array.isArray(executorModel.input) && executorModel.input.includes('image');
  const input: ('text' | 'image')[] =
    plannerSupportsImage && executorSupportsImage ? ['text', 'image'] : ['text'];

  return {
    provider: DUAL_MODEL_VIRTUAL_PROVIDER,
    id: DUAL_MODEL_VIRTUAL_MODEL_ID,
    name: 'Planner → Executor',
    thinkingLevels: thinkingLevels.length > 0 ? thinkingLevels : ['off'],
    contextWindow: Math.min(plannerModel.contextWindow || 128_000, executorModel.contextWindow || 128_000),
    maxTokens: Math.min(plannerModel.maxTokens || 16_384, executorModel.maxTokens || 16_384),
    input,
    route(request) {
      if (request.reason === 'direct') {
        return { model: executorModel, thinkingLevel: request.thinkingLevel };
      }
      if (request.state?.phase === 'executing') {
        return { model: executorModel, thinkingLevel: request.thinkingLevel, state: request.state };
      }
      if (hasTransitionedToExecutionInTurn(request.messages)) {
        return {
          model: executorModel,
          thinkingLevel: request.thinkingLevel,
          state: { phase: 'executing' },
        };
      }
      return {
        model: plannerModel,
        thinkingLevel: request.thinkingLevel,
        state: { phase: 'planning' },
      };
    },
  };
}

export async function createBuiltinModelRuntime(options: {
  config: BrainConfig;
  dataPath: string;
  cloudModels: SeedCloudModel[];
  cloudRelay?: SeedCloudModelCall;
}): Promise<ModelRuntime> {
  ensureProxyAwareFetch();
  const credentials = new InMemoryCredentialStore();
  const modelsStore = new InMemoryModelsStore();
  const runtime = await ModelRuntime.create({
    credentials,
    modelsStore,
    modelsPath: null,
    modelsStorePath: join(options.dataPath, 'models-cache.json'),
    allowModelNetwork: false,
    refreshOnCreate: false,
  });

  if (options.cloudRelay) {
    const seedProvider = createSeedCloudProvider(options.config.model_profiles, options.cloudRelay, options.cloudModels);
    runtime.registerNativeProvider(seedProvider);
    await runtime.setRuntimeApiKey('seed', 'seed-cloud-relay');
  }

  for (const profile of options.config.model_profiles) {
    if (profile.provider === 'seed' || !profile.api_key) continue;
    const providerId = customProfileProviderId(profile);
    if (providerId.startsWith('custom-')) {
      runtime.registerNativeProvider(createOpenAICompatibleProvider(profile));
    }
    await runtime.setRuntimeApiKey(providerId, profile.api_key);
  }

  if (options.config.dual_model_routing?.enabled) {
    const plannerProfile = options.config.model_profiles.find(
      (item) => item.id === options.config.dual_model_routing.planner_model_profile_id && isModelProfileConfigured(item),
    );
    const executorProfile = options.config.model_profiles.find(
      (item) => item.id === options.config.dual_model_routing.executor_model_profile_id && isModelProfileConfigured(item),
    );
    const plannerModel = plannerProfile ? resolveBuiltinModel(runtime, plannerProfile) : undefined;
    const executorModel = executorProfile ? resolveBuiltinModel(runtime, executorProfile) : undefined;
    if (plannerModel && executorModel) {
      runtime.registerVirtualModel(buildDualModelVirtualDefinition({ plannerModel, executorModel }));
    }
  }

  return runtime;
}

function builtinStaticProvider(provider: BuiltinAgentModelProfile['provider']): Provider | null {
  switch (provider) {
    case 'openai':
      return openaiProvider();
    case 'anthropic':
      return anthropicProvider();
    case 'google':
      return googleProvider();
    case 'openrouter':
      return openrouterProvider();
    case 'deepseek':
      return deepseekProvider();
    case 'dashscope':
      return qwenTokenPlanCnProvider();
    case 'xiaomi':
      return xiaomiProvider();
    default:
      return null;
  }
}

export function resolveBuiltinModel(
  runtime: ModelRuntime,
  profile: BuiltinAgentModelProfile,
): Model<Api> | undefined {
  const providerId = customProfileProviderId(profile);
  const direct = runtime.getModel(providerId, profile.model);
  if (direct) return applyProfileLimits(direct, profile);
  const staticProvider = builtinStaticProvider(profile.provider);
  const fallback = staticProvider?.getModels().find((item) => item.id === profile.model);
  if (fallback) return applyProfileLimits(fallback, profile);
  return undefined;
}

function normalizeCapabilityList(values: readonly string[] | null | undefined): string[] {
  if (!values?.length) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of values) {
    const item = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!item || seen.has(item)) continue;
    seen.add(item);
    normalized.push(item);
  }
  return normalized;
}

export function listAvailableModels(
  config: BrainConfig,
  runtime: ModelRuntime,
  cloudModels: SeedCloudModel[],
): BuiltinAgentModelSummary[] {
  const cloudById = new Map(cloudModels.map((item) => [item.model_id, item]));
  const models: BuiltinAgentModelSummary[] = [];
  for (const profile of config.model_profiles) {
    if (!isModelProfileConfigured(profile)) continue;
    const cloudMeta = profile.provider === 'seed' ? cloudById.get(profile.model) : undefined;
    const resolved = resolveBuiltinModel(runtime, profile);
    const thinkingLevels = resolved
      ? getSupportedThinkingLevels(resolved)
      : cloudMeta?.reasoning?.supported_efforts?.length
        ? cloudMeta.reasoning.supported_efforts
        : ['off'];
    const cloudInput = normalizeCapabilityList(cloudMeta?.architecture?.input_modalities);
    const resolvedInput = normalizeCapabilityList(resolved?.input);
    const inputModalities = cloudInput.length > 0 ? cloudInput : resolvedInput.length > 0 ? resolvedInput : ['text'];
    const outputModalities = normalizeCapabilityList(cloudMeta?.architecture?.output_modalities);
    const supportedParameters = normalizeCapabilityList(cloudMeta?.supported_parameters);
    const rawContextWindow = cloudMeta ? cloudMeta.context_window : resolved?.contextWindow;
    const contextWindow =
      typeof rawContextWindow === 'number' && Number.isFinite(rawContextWindow) && rawContextWindow > 0
        ? rawContextWindow
        : undefined;
    const rawMaxOutput = cloudMeta ? cloudMeta.max_output_tokens : resolved?.maxTokens;
    const maxOutputTokens =
      typeof rawMaxOutput === 'number' && Number.isFinite(rawMaxOutput) && rawMaxOutput > 0
        ? rawMaxOutput
        : undefined;
    models.push({
      id: profile.id,
      name: cloudMeta?.display_name || resolved?.name || profile.model,
      provider: profile.provider,
      model: profile.model,
      is_default: profile.id === config.default_model_profile_id,
      thinking_levels: thinkingLevels,
      ...(cloudMeta?.reasoning?.default_effort?.trim()
        ? { default_thinking_level: cloudMeta.reasoning.default_effort.trim() }
        : {}),
      input_modalities: inputModalities,
      ...(outputModalities.length > 0 ? { output_modalities: outputModalities } : {}),
      ...(supportedParameters.length > 0 ? { supported_parameters: supportedParameters } : {}),
      ...(contextWindow !== undefined ? { context_window: contextWindow } : {}),
      ...(maxOutputTokens !== undefined ? { max_output_tokens: maxOutputTokens } : {}),
      ...(cloudMeta?.reasoning?.mandatory === true ? { reasoning_mandatory: true } : {}),
      ...(cloudMeta?.icon_data_url ? { icon_data_url: cloudMeta.icon_data_url } : {}),
      ...(cloudMeta?.icon_dark_data_url ? { icon_dark_data_url: cloudMeta.icon_dark_data_url } : {}),
      ...(cloudMeta?.badge?.trim() ? { badge: cloudMeta.badge.trim() } : {}),
      ...(cloudMeta?.source ? { source: cloudMeta.source } : {}),
      ...(cloudMeta?.organization_id?.trim() ? { organization_id: cloudMeta.organization_id.trim() } : {}),
      ...(cloudMeta?.organization_name?.trim() ? { organization_name: cloudMeta.organization_name.trim() } : {}),
      ...(cloudMeta?.billing_type ? { billing_type: cloudMeta.billing_type } : {}),
      ...(cloudMeta?.billing_type !== 'org_byok' &&
      typeof cloudMeta?.display_original_multiplier_basis_points === 'number'
        ? { display_original_multiplier_basis_points: cloudMeta.display_original_multiplier_basis_points }
        : {}),
      ...(cloudMeta?.billing_type !== 'org_byok' &&
      typeof cloudMeta?.display_discounted_multiplier_basis_points === 'number'
        ? { display_discounted_multiplier_basis_points: cloudMeta.display_discounted_multiplier_basis_points }
        : {}),
    });
  }

  if (config.dual_model_routing?.enabled) {
    const virtualModel = runtime.getModel(DUAL_MODEL_VIRTUAL_PROVIDER, DUAL_MODEL_VIRTUAL_MODEL_ID);
    const byId = new Map(models.map((item) => [item.id, item]));
    const planner = byId.get(config.dual_model_routing.planner_model_profile_id);
    const executor = byId.get(config.dual_model_routing.executor_model_profile_id);
    if (virtualModel && planner && executor) {
      const plannerInputs = normalizeCapabilityList(planner.input_modalities);
      const executorInputs = normalizeCapabilityList(executor.input_modalities);
      const inputModalities =
        plannerInputs.includes('image') && executorInputs.includes('image') ? ['text', 'image'] : ['text'];
      const thinkingLevels = [
        ...new Set([...(planner.thinking_levels ?? []), ...(executor.thinking_levels ?? [])]),
      ];
      const contextWindow =
        planner.context_window && executor.context_window
          ? Math.min(planner.context_window, executor.context_window)
          : (planner.context_window ?? executor.context_window);
      const maxOutputTokens =
        planner.max_output_tokens && executor.max_output_tokens
          ? Math.min(planner.max_output_tokens, executor.max_output_tokens)
          : (planner.max_output_tokens ?? executor.max_output_tokens);
      const supportedParameters = [
        ...new Set([...(planner.supported_parameters ?? []), ...(executor.supported_parameters ?? [])]),
      ];
      models.unshift({
        id: DUAL_MODEL_VIRTUAL_PROFILE_ID,
        name: `${planner.name} → ${executor.name}`,
        provider: DUAL_MODEL_VIRTUAL_PROVIDER,
        is_default: false,
        thinking_levels: thinkingLevels.length > 0 ? thinkingLevels : ['off'],
        ...(planner.default_thinking_level ? { default_thinking_level: planner.default_thinking_level } : {}),
        input_modalities: inputModalities,
        ...(supportedParameters.length > 0 ? { supported_parameters: supportedParameters } : {}),
        ...(contextWindow !== undefined ? { context_window: contextWindow } : {}),
        ...(maxOutputTokens !== undefined ? { max_output_tokens: maxOutputTokens } : {}),
        badge: 'Auto',
      });
    }
  }

  return models;
}

export function createStandaloneModelsRegistry(): MutableModels {
  return createModels({
    credentials: new InMemoryCredentialStore(),
    modelsStore: new InMemoryModelsStore(),
  });
}

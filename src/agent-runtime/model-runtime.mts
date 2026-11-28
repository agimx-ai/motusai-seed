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
  type Model,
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
import { xiaomiProvider } from '@earendil-works/pi-ai/providers/xiaomi';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { EnvHttpProxyAgent, install, setGlobalDispatcher } from 'undici';
import type { BuiltinAgentModelProfile, BuiltinAgentModelSummary } from '../shared/agent-runtime.js';
import { isModelProfileConfigured, type BrainConfig } from './model-settings.mjs';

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
  max_output_tokens?: number;
  context_window?: number;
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
  if (code === 'plugin_not_authorized') return 403;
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
  const createCloudFetch = (): typeof fetch => async (input, init) => {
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
            };
            if (finished) return;
            if (next.done) {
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
      return {
        id: profile.model,
        name: meta?.display_name || profile.model,
        api: 'openai-completions',
        provider: 'seed',
        baseUrl: 'https://seed-cloud-relay.local/v1',
        reasoning: Boolean(meta?.reasoning?.supported_efforts?.length || meta?.reasoning?.mandatory),
        input,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: meta?.context_window || 128_000,
        maxTokens: meta?.max_output_tokens || 16_384,
      };
    });

  const streams: ProviderStreams = {
    stream(model, context, options) {
      const inner = createAssistantMessageEventStream();
      const customFetch = createCloudFetch();
      const upstream = api.stream(model as Model<'openai-completions'>, context, {
        ...options,
        apiKey: 'seed-cloud-relay',
        fetch: customFetch,
      } as Parameters<typeof api.stream>[2]);
      void (async () => {
        try {
          for await (const event of upstream) inner.push(event);
          inner.end();
        } catch (error) {
          inner.push({
            type: 'error',
            reason: options?.signal?.aborted ? 'aborted' : 'error',
            error: {
              role: 'assistant',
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
              stopReason: options?.signal?.aborted ? 'aborted' : 'error',
              errorMessage: error instanceof Error ? error.message : String(error),
              timestamp: Date.now(),
            },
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

function createOpenAICompatibleProvider(profile: BuiltinAgentModelProfile): Provider {
  const providerId = customProfileProviderId(profile);
  const api = openAICompletionsApi();
  const baseUrl = profile.base_url || 'https://api.openai.com/v1';
  const staticMatch = builtinStaticProvider(profile.provider)
    ?.getModels()
    .find((item) => item.id === profile.model);
  const input: ('text' | 'image')[] = staticMatch?.input?.length
    ? [...staticMatch.input]
    : ['text', 'image'];
  const model: Model<'openai-completions'> = {
    id: profile.model,
    name: staticMatch?.name || profile.model,
    api: 'openai-completions',
    provider: providerId,
    baseUrl,
    reasoning: staticMatch?.reasoning ?? false,
    input,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: staticMatch?.contextWindow || 128_000,
    maxTokens: staticMatch?.maxTokens || 16_384,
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
    return `custom-${profile.id}`;
  }
  return profile.provider;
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
  if (direct) return direct;
  const staticProvider = builtinStaticProvider(profile.provider);
  const fallback = staticProvider?.getModels().find((item) => item.id === profile.model);
  if (fallback) return fallback;
  return undefined;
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
    const rawInput: readonly ('text' | 'image')[] = resolved?.input?.length
      ? resolved.input
      : cloudMeta?.architecture?.input_modalities?.includes('image')
        ? ['text', 'image']
        : ['text'];
    const inputModalities: Array<'text' | 'image'> = rawInput.includes('image')
      ? ['text', 'image']
      : ['text'];
    models.push({
      id: profile.id,
      name: cloudMeta?.display_name || resolved?.name || profile.model,
      provider: profile.provider,
      is_default: profile.id === config.default_model_profile_id,
      thinking_levels: thinkingLevels,
      input_modalities: inputModalities,
      ...(cloudMeta?.icon_data_url ? { icon_data_url: cloudMeta.icon_data_url } : {}),
      ...(cloudMeta?.icon_dark_data_url ? { icon_dark_data_url: cloudMeta.icon_dark_data_url } : {}),
    });
  }
  return models;
}

export function createStandaloneModelsRegistry(): MutableModels {
  return createModels({
    credentials: new InMemoryCredentialStore(),
    modelsStore: new InMemoryModelsStore(),
  });
}

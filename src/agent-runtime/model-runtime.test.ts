import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DUAL_MODEL_VIRTUAL_PROFILE_ID,
  DUAL_MODEL_VIRTUAL_PROVIDER,
} from '../shared/agent-runtime.js';
import {
  buildDualModelVirtualDefinition,
  createBuiltinModelRuntime,
  customProfileProviderId,
  listAvailableModels,
  resolveBuiltinModel,
  type SeedCloudModel,
} from './model-runtime.mjs';
import { hostedProfileId, normalizeBrainConfig } from './model-settings.mjs';

describe('builtin agent model-runtime modalities', () => {
  it('exposes real input_modalities from Cloud architecture and native Pi SDK registries', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-model-runtime-'));
    try {
      const cloudModels: SeedCloudModel[] = [
        {
          model_id: 'vision-cloud-model',
          display_name: 'Cloud Vision',
          badge: '限时优惠',
          display_original_multiplier_basis_points: 10_000,
          display_discounted_multiplier_basis_points: 100,
          context_window: 1_000_000,
          max_output_tokens: 64_000,
          supported_parameters: ['tools', 'response_format', 'reasoning_effort'],
          reasoning: { supported_efforts: ['low', 'high'], mandatory: true, default_effort: 'high' },
          architecture: { input_modalities: ['text', 'image', 'file', 'audio', 'video'], output_modalities: ['text', 'image'] },
        },
        {
          model_id: 'text-cloud-model',
          display_name: 'Cloud Text Only',
          display_original_multiplier_basis_points: 6_500,
          display_discounted_multiplier_basis_points: 6_500,
          architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        },
        {
          model_id: 'reasoning-cloud-model',
          display_name: 'Cloud Reasoning Custom',
          reasoning: { supported_efforts: ['low', 'high', 'max'], mandatory: false, default_effort: 'low' },
          architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        },
        {
          model_id: 'org:11111111-1111-4111-8111-111111111111:gpt-4o',
          display_name: 'Enterprise GPT-4o',
          source: 'organization',
          organization_id: '11111111-1111-4111-8111-111111111111',
          organization_name: 'Acme Corp',
          billing_type: 'org_byok',
          display_original_multiplier_basis_points: null,
          display_discounted_multiplier_basis_points: null,
          architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
        },
      ];

      const config = normalizeBrainConfig(
        {
          default_profile_id: hostedProfileId('vision-cloud-model'),
          profiles: [
            { id: 'ds-text', provider: 'deepseek', model: 'deepseek-v4-pro', api_key: 'sk-ds' },
            { id: 'openai-vision', provider: 'openai', model: 'gpt-4o', api_key: 'sk-oai' },
          ],
        },
        cloudModels,
      );

      const runtime = await createBuiltinModelRuntime({
        config,
        dataPath,
        cloudModels,
        cloudRelay: async () => ({ stream_id: 'unused' }),
      });

      const listed = listAvailableModels(config, runtime, cloudModels);
      const byId = new Map(listed.map((item) => [item.id, item]));

      expect(byId.get(hostedProfileId('vision-cloud-model'))?.input_modalities).toEqual([
        'text',
        'image',
        'file',
        'audio',
        'video',
      ]);
      expect(byId.get(hostedProfileId('vision-cloud-model'))?.output_modalities).toEqual(['text', 'image']);
      expect(byId.get(hostedProfileId('vision-cloud-model'))?.supported_parameters).toEqual([
        'tools',
        'response_format',
        'reasoning_effort',
      ]);
      expect(byId.get(hostedProfileId('vision-cloud-model'))?.context_window).toBe(1_000_000);
      expect(byId.get(hostedProfileId('vision-cloud-model'))?.max_output_tokens).toBe(64_000);
      expect(byId.get(hostedProfileId('vision-cloud-model'))?.reasoning_mandatory).toBe(true);
      expect(byId.get(hostedProfileId('vision-cloud-model'))?.default_thinking_level).toBe('high');
      expect(byId.get(hostedProfileId('vision-cloud-model'))?.thinking_levels).toEqual(['low', 'high']);
      expect(byId.get(hostedProfileId('text-cloud-model'))?.thinking_levels).toEqual(['off']);
      expect(byId.get(hostedProfileId('reasoning-cloud-model'))?.thinking_levels).toEqual([
        'off',
        'low',
        'high',
        'max',
      ]);
      expect(byId.get(hostedProfileId('vision-cloud-model'))?.badge).toBe('限时优惠');
      expect(byId.get(hostedProfileId('vision-cloud-model'))?.display_original_multiplier_basis_points).toBe(10_000);
      expect(byId.get(hostedProfileId('vision-cloud-model'))?.display_discounted_multiplier_basis_points).toBe(100);
      expect(byId.get(hostedProfileId('text-cloud-model'))?.input_modalities).toEqual(['text']);
      expect(byId.get(hostedProfileId('text-cloud-model'))?.context_window).toBeUndefined();
      expect(byId.get(hostedProfileId('text-cloud-model'))?.max_output_tokens).toBeUndefined();
      expect(byId.get(hostedProfileId('text-cloud-model'))?.badge).toBeUndefined();
      expect(byId.get(hostedProfileId('text-cloud-model'))?.display_discounted_multiplier_basis_points).toBe(6_500);
      expect(byId.get('ds-text')?.input_modalities).toEqual(['text']);
      expect(byId.get('ds-text')?.badge).toBeUndefined();
      expect(byId.get('ds-text')?.display_discounted_multiplier_basis_points).toBeUndefined();
      expect(byId.get('openai-vision')?.input_modalities).toEqual(['text', 'image']);
      const orgSummary = byId.get(hostedProfileId('org:11111111-1111-4111-8111-111111111111:gpt-4o'));
      expect(orgSummary?.source).toBe('organization');
      expect(orgSummary?.organization_id).toBe('11111111-1111-4111-8111-111111111111');
      expect(orgSummary?.organization_name).toBe('Acme Corp');
      expect(orgSummary?.billing_type).toBe('org_byok');
      expect(orgSummary?.display_original_multiplier_basis_points).toBeUndefined();
      expect(orgSummary?.display_discounted_multiplier_basis_points).toBeUndefined();
      expect(byId.get(DUAL_MODEL_VIRTUAL_PROFILE_ID)).toBeUndefined();
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });

  it('registers virtual planner-executor model when dual_model_routing is enabled and routes planner -> executor', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-dual-model-runtime-'));
    try {
      const cloudModels: SeedCloudModel[] = [
        {
          model_id: 'planner-cloud-model',
          display_name: 'Cloud Planner',
          architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
        },
        {
          model_id: 'executor-cloud-model',
          display_name: 'Cloud Executor',
          architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        },
      ];
      const config = normalizeBrainConfig(
        {
          default_profile_id: hostedProfileId('executor-cloud-model'),
          profiles: [],
        },
        cloudModels,
        undefined,
        {
          enabled: true,
          planner_model_profile_id: hostedProfileId('planner-cloud-model'),
          executor_model_profile_id: hostedProfileId('executor-cloud-model'),
        },
      );
      const runtime = await createBuiltinModelRuntime({
        config,
        dataPath,
        cloudModels,
        cloudRelay: async () => ({ stream_id: 'unused' }),
      });

      const listed = listAvailableModels(config, runtime, cloudModels);
      expect(listed[0]).toEqual(
        expect.objectContaining({
          id: DUAL_MODEL_VIRTUAL_PROFILE_ID,
          provider: DUAL_MODEL_VIRTUAL_PROVIDER,
          badge: 'Auto',
        }),
      );

      const plannerModel = {
        id: 'planner-cloud-model',
        name: 'Cloud Planner',
        api: 'openai-completions',
        provider: 'seed',
        baseUrl: 'https://example.invalid',
        reasoning: true,
        input: ['text', 'image'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128_000,
        maxTokens: 16_384,
      } as any;
      const executorModel = {
        ...plannerModel,
        id: 'executor-cloud-model',
        name: 'Cloud Executor',
        input: ['text'],
      } as any;

      const virtualDef = buildDualModelVirtualDefinition({ plannerModel, executorModel });

      // Direct calls always use executorModel
      expect(
        virtualDef.route({
          reason: 'direct',
          messages: [],
          thinkingLevel: 'medium',
          state: undefined,
        } as any).model.id,
      ).toBe('executor-cloud-model');

      // Planning turn starts on plannerModel
      const planningDecision = virtualDef.route({
        reason: 'turn',
        messages: [{ role: 'user', content: 'build dashboard' }],
        thinkingLevel: 'high',
        state: undefined,
      } as any);
      expect(planningDecision.model.id).toBe('planner-cloud-model');
      expect(planningDecision.state).toEqual({ phase: 'planning' });

      // Approved present_plan switches to executorModel
      const approvedDecision = virtualDef.route({
        reason: 'turn',
        messages: [
          { role: 'user', content: 'build dashboard' },
          {
            role: 'toolResult',
            toolName: 'present_plan',
            isError: false,
            details: { status: 'approved' },
            content: [{ type: 'text', text: '{"status":"approved"}' }],
          },
        ],
        thinkingLevel: 'medium',
        state: { phase: 'planning' },
      } as any);
      expect(approvedDecision.model.id).toBe('executor-cloud-model');
      expect(approvedDecision.state).toEqual({ phase: 'executing' });

      // Sticky executing phase stays on executorModel
      const stickyDecision = virtualDef.route({
        reason: 'turn',
        messages: [{ role: 'user', content: 'next follow-up' }],
        thinkingLevel: 'low',
        state: { phase: 'executing' },
      } as any);
      expect(stickyDecision.model.id).toBe('executor-cloud-model');

      // Direct-mode first write tool also switches to executorModel
      const directWriteDecision = virtualDef.route({
        reason: 'turn',
        messages: [
          { role: 'user', content: 'edit page' },
          {
            role: 'toolResult',
            toolName: 'workbench_write_staging',
            isError: false,
            content: [{ type: 'text', text: '{"ok":true}' }],
          },
        ],
        thinkingLevel: 'medium',
        state: { phase: 'planning' },
      } as any);
      expect(directWriteDecision.model.id).toBe('executor-cloud-model');
      expect(directWriteDecision.state).toEqual({ phase: 'executing' });
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });

  it('inherits Qwen catalog limits, compat, and thinking levels for dashscope and openai-completions Qwen profiles', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-qwen-runtime-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'custom-mxpzs8np',
          profiles: [
            { id: 'custom-mxpzs8np', provider: 'dashscope', model: 'qwen3.8-max', api_key: 'sk-qwen' },
            {
              id: 'qwen-snapshot',
              provider: 'openai-completions',
              model: 'qwen3.8-max-0902',
              base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
              api_key: 'sk-qwen-2',
            },
            {
              id: 'qwen-fallback',
              provider: 'dashscope',
              model: 'qwen3.5-flash',
              api_key: 'sk-qwen-3',
              context_window: 256_000,
              max_output_tokens: 32_768,
            },
          ],
        },
        [],
      );

      expect(customProfileProviderId(config.model_profiles[0]!)).toBe('custom-mxpzs8np');
      expect(customProfileProviderId(config.model_profiles[1]!)).toBe('custom-qwen-snapshot');

      const runtime = await createBuiltinModelRuntime({
        config,
        dataPath,
        cloudModels: [],
      });

      const listed = listAvailableModels(config, runtime, []);
      const byId = new Map(listed.map((item) => [item.id, item]));

      const qwen38Max = resolveBuiltinModel(runtime, config.model_profiles[0]!) as any;
      expect(qwen38Max).toMatchObject({
        id: 'qwen3.8-max',
        provider: 'custom-mxpzs8np',
        reasoning: true,
        contextWindow: 1_000_000,
        maxTokens: 131_072,
        compat: expect.objectContaining({
          thinkingFormat: 'qwen',
          supportsStore: false,
        }),
      });
      expect(byId.get('custom-mxpzs8np')?.thinking_levels).toContain('off');
      expect(byId.get('custom-mxpzs8np')?.thinking_levels).toContain('low');
      expect(byId.get('custom-mxpzs8np')?.context_window).toBe(1_000_000);
      expect(byId.get('custom-mxpzs8np')?.max_output_tokens).toBe(131_072);

      const qwenSnapshot = resolveBuiltinModel(runtime, config.model_profiles[1]!) as any;
      expect(qwenSnapshot).toMatchObject({
        id: 'qwen3.8-max-0902',
        reasoning: true,
        contextWindow: 1_000_000,
        maxTokens: 131_072,
        compat: expect.objectContaining({
          thinkingFormat: 'qwen',
          supportsStore: false,
        }),
      });

      const qwenFallback = resolveBuiltinModel(runtime, config.model_profiles[2]!) as any;
      expect(qwenFallback).toMatchObject({
        id: 'qwen3.5-flash',
        reasoning: true,
        contextWindow: 256_000,
        maxTokens: 32_768,
        compat: {
          thinkingFormat: 'qwen',
          supportsStore: false,
        },
      });
      expect(byId.get('qwen-fallback')?.context_window).toBe(256_000);
      expect(byId.get('qwen-fallback')?.max_output_tokens).toBe(32_768);
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });

  it('resolves older Qwen and snapshot model names from static catalog metadata without leaking OpenRouter compat', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'motusai-seed-qwen-openrouter-fallback-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'qwen35-plus',
          profiles: [
            {
              id: 'qwen35-plus',
              provider: 'openai-completions',
              model: 'qwen3.5-plus-2026-02-15',
              base_url: 'https://llm.corp.internal/v1',
              api_key: 'sk-qwen-35',
            },
            {
              id: 'qwen-plus-classic',
              provider: 'openai-completions',
              model: 'qwen-plus',
              base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
              api_key: 'sk-qwen-plus',
            },
          ],
        },
        [],
      );

      const runtime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });

      const qwen35 = resolveBuiltinModel(runtime, config.model_profiles[0]!) as any;
      expect(qwen35).toMatchObject({
        id: 'qwen3.5-plus-2026-02-15',
        contextWindow: 1_000_000,
        maxTokens: 65_536,
        reasoning: true,
        compat: {
          thinkingFormat: 'qwen',
          supportsStore: false,
        },
      });
      expect(qwen35.thinkingLevelMap).toBeUndefined();

      const qwenPlus = resolveBuiltinModel(runtime, config.model_profiles[1]!) as any;
      expect(qwenPlus).toMatchObject({
        id: 'qwen-plus',
        contextWindow: 1_000_000,
        maxTokens: 32_768,
        compat: {
          thinkingFormat: 'qwen',
          supportsStore: false,
        },
      });
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });

  it('uses standard OpenAI thinking format for Edge/org BYOK models and omits reasoning params when thinking is off', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-edge-reasoning-runtime-'));
    try {
      const cloudModels: SeedCloudModel[] = [
        {
          model_id: 'edge:agimx:gpt-5',
          display_name: 'AGIMX GPT-5',
          source: 'organization',
          billing_type: 'org_byok',
          reasoning: { supported_efforts: ['low', 'medium', 'high'], mandatory: false, default_effort: 'medium' },
          architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        },
        {
          model_id: 'platform/claude-sonnet',
          display_name: 'Platform Claude',
          source: 'platform',
          billing_type: 'credits',
          reasoning: { supported_efforts: ['low', 'high'], mandatory: false, default_effort: 'low' },
          architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        },
      ];

      const config = normalizeBrainConfig(
        {
          default_profile_id: hostedProfileId('edge:agimx:gpt-5'),
          profiles: [],
        },
        cloudModels,
      );

      const capturedPayloads: Array<Record<string, unknown>> = [];
      let streamReads = 0;
      const runtime = await createBuiltinModelRuntime({
        config,
        dataPath,
        cloudModels,
        cloudRelay: async (request) => {
          if (request.operation === 'stream.start') {
            capturedPayloads.push((request.payload ?? {}) as Record<string, unknown>);
            streamReads = 0;
            return { stream_id: 'stream-test-1' };
          }
          if (request.operation === 'stream.next') {
            streamReads += 1;
            if (streamReads === 1) {
              const sse =
                'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"edge:agimx:gpt-5","choices":[{"index":0,"delta":{"role":"assistant","content":"{\\"ok\\":true}"},"finish_reason":null}]}\n\n' +
                'data: {"id":"chatcmpl-1","object":"chat.completion.chunk","created":1,"model":"edge:agimx:gpt-5","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n' +
                'data: [DONE]\n\n';
              return { done: false, chunk: Buffer.from(sse, 'utf8').toString('base64') };
            }
            return { done: true };
          }
          return { ok: true };
        },
      });

      const listed = listAvailableModels(config, runtime, cloudModels);
      const byId = new Map(listed.map((item) => [item.id, item]));
      expect(byId.get(hostedProfileId('edge:agimx:gpt-5'))?.thinking_levels).toEqual([
        'off',
        'low',
        'medium',
        'high',
      ]);

      const edgeProfile = config.model_profiles.find((p) => p.model === 'edge:agimx:gpt-5')!;
      const edgeModel = resolveBuiltinModel(runtime, edgeProfile) as any;
      expect(edgeModel.compat).toEqual({ thinkingFormat: 'openai' });
      expect(edgeModel.thinkingLevelMap?.off).toBeUndefined();

      const platformProfile = config.model_profiles.find((p) => p.model === 'platform/claude-sonnet')!;
      const platformModel = resolveBuiltinModel(runtime, platformProfile) as any;
      expect(platformModel.compat).toEqual({ thinkingFormat: 'openrouter' });
      expect(platformModel.thinkingLevelMap?.off).toBe('none');

      const response = await runtime.completeSimple(
        edgeModel,
        {
          systemPrompt: 'Respond with JSON.',
          messages: [{ role: 'user', content: 'Summarize.', timestamp: Date.now() }],
        },
        { maxTokens: 512 },
      );
      expect(response.stopReason).toBe('stop');
      expect(capturedPayloads).toHaveLength(1);
      expect(capturedPayloads[0]).not.toHaveProperty('reasoning');
      expect(capturedPayloads[0]).not.toHaveProperty('reasoning_effort');

      const thinkingResponse = await runtime.complete(
        edgeModel,
        {
          systemPrompt: 'Respond with JSON.',
          messages: [{ role: 'user', content: 'Reason deeply.', timestamp: Date.now() }],
        },
        { maxTokens: 512, reasoningEffort: 'medium' } as any,
      );
      expect(thinkingResponse.stopReason).toBe('stop');
      expect(capturedPayloads).toHaveLength(2);
      expect(capturedPayloads[1]).not.toHaveProperty('reasoning');
      expect(capturedPayloads[1]?.reasoning_effort).toBe('medium');
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });

  it('resolves gemini-helium on native google provider with full pi-ai 1.12 metadata', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-google-helium-runtime-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'google-helium',
          profiles: [
            { id: 'google-helium', provider: 'google', model: 'gemini-helium', api_key: 'AQ.test-key' },
          ],
        },
        [],
      );

      const runtime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });
      const resolved = resolveBuiltinModel(runtime, config.model_profiles[0]!) as any;
      expect(resolved).toMatchObject({
        id: 'gemini-helium',
        name: 'Gemini Helium',
        provider: 'google',
        api: 'google-generative-ai',
        reasoning: true,
        input: ['text', 'image'],
        contextWindow: 1_048_576,
        maxTokens: 65_536,
      });

      const listed = listAvailableModels(config, runtime, []);
      expect(listed[0]).toMatchObject({
        id: 'google-helium',
        name: 'Gemini Helium',
        provider: 'google',
        model: 'gemini-helium',
        input_modalities: ['text', 'image'],
      });
      expect(listed[0]?.thinking_levels).toContain('high');
      expect(listed[0]?.thinking_levels).toContain('xhigh');
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });
});

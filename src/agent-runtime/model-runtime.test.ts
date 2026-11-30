import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createBuiltinModelRuntime,
  listAvailableModels,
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
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });
});

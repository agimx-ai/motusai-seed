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
          architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
        },
        {
          model_id: 'text-cloud-model',
          display_name: 'Cloud Text Only',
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

      expect(byId.get(hostedProfileId('vision-cloud-model'))?.input_modalities).toEqual(['text', 'image']);
      expect(byId.get(hostedProfileId('text-cloud-model'))?.input_modalities).toEqual(['text']);
      expect(byId.get('ds-text')?.input_modalities).toEqual(['text']);
      expect(byId.get('openai-vision')?.input_modalities).toEqual(['text', 'image']);
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });
});

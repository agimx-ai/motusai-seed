import { describe, expect, it } from 'vitest';
import { hostedProfileId, normalizeBrainConfig, resolveDefaultProfile, syncHostedModels } from './model-settings.mjs';

describe('builtin agent model settings', () => {
  it('merges hosted cloud models with legacy custom profiles and keeps hosted default selection', () => {
    const hostedModelId = 'gemini-4-neon';
    const hostedId = hostedProfileId(hostedModelId);
    const config = normalizeBrainConfig(
      {
        default_profile_id: 'custom-1',
        profiles: [
          {
            id: 'custom-1',
            provider: 'openai',
            model: 'gpt-4.1-mini',
            api_key: 'sk-test',
          },
        ],
      },
      [{ model_id: hostedModelId }],
      {
        default_profile_id: 'hosted-selection-1',
        profiles: [{ id: 'hosted-selection-1', model: hostedModelId }],
      },
    );

    expect(config.default_model_profile_id).toBe(hostedId);
    expect(resolveDefaultProfile(config)?.provider).toBe('seed');
    expect(config.model_profiles.map((item) => item.provider)).toEqual(['seed', 'openai']);
  });

  it('falls back to configured custom profile when hosted models are unavailable', () => {
    const config = normalizeBrainConfig(
      {
        default_profile_id: 'custom-1',
        profiles: [
          { id: 'custom-unconfigured', provider: 'anthropic', model: 'claude-sonnet-4-6', api_key: '' },
          { id: 'custom-1', provider: 'deepseek', model: 'deepseek-v4-flash', api_key: 'sk-ds' },
        ],
      },
      [],
    );

    expect(config.default_model_profile_id).toBe('custom-1');
    expect(syncHostedModels(config, [{ model_id: 'claude-opus-5' }], 'custom-1')).toBe(true);
    expect(config.default_model_profile_id).toBe('custom-1');
  });
});

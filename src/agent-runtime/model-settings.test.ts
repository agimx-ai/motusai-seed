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

  it('normalizes valid optional context_window and max_output_tokens on custom profiles', () => {
    const config = normalizeBrainConfig(
      {
        profiles: [
          {
            id: 'qwen-valid',
            provider: 'dashscope',
            model: 'qwen3.8-max',
            api_key: 'sk-qwen',
            context_window: 1_000_000,
            max_output_tokens: 131_072,
          },
          {
            id: 'qwen-invalid',
            provider: 'dashscope',
            model: 'qwen3.5-flash',
            api_key: 'sk-qwen-2',
            context_window: 100,
            max_output_tokens: -1,
          },
        ],
      },
      [],
    );

    expect(config.model_profiles[0]).toMatchObject({
      id: 'qwen-valid',
      context_window: 1_000_000,
      max_output_tokens: 131_072,
    });
    expect(config.model_profiles[1]?.context_window).toBeUndefined();
    expect(config.model_profiles[1]?.max_output_tokens).toBeUndefined();
  });
});

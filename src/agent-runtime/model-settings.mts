import { createHash } from 'node:crypto';
import type {
  BuiltinAgentCustomProviderId,
  BuiltinAgentDualModelConfig,
  BuiltinAgentModelProfile,
  BuiltinAgentProviderId,
} from '../shared/agent-runtime.js';

export const CUSTOM_PROVIDERS = [
  'openai',
  'anthropic',
  'google',
  'openrouter',
  'openai-completions',
  'dashscope',
  'deepseek',
  'xiaomi',
] as const;

export type BrainConfig = {
  model_profiles: BuiltinAgentModelProfile[];
  default_model_profile_id: string;
  dual_model_routing: BuiltinAgentDualModelConfig;
  browser_executor_model_profile_id?: string;
  system_prompt: string;
};

export type HostedModelCatalogEntry = { model_id: string };

const builtInSystemPrompt = 'You are a helpful assistant running locally through MotusAI Seed.';

const defaultModels: Record<BuiltinAgentProviderId, string> = {
  openai: 'gpt-4.1-mini',
  anthropic: 'claude-sonnet-4-6',
  google: 'gemini-2.5-flash',
  openrouter: 'anthropic/claude-sonnet-4.6',
  seed: '',
  'openai-completions': 'gpt-4.1-mini',
  dashscope: 'qwen3.5-flash',
  deepseek: 'deepseek-v4-flash',
  xiaomi: 'mimo-v2.5',
};

export function defaultBaseUrl(provider: BuiltinAgentProviderId): string {
  if (provider === 'dashscope') return 'https://dashscope.aliyuncs.com/compatible-mode/v1';
  if (provider === 'openai-completions') return 'https://api.openai.com/v1';
  return '';
}

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function positiveInt(value: unknown, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined;
  return value >= min && value <= max ? value : undefined;
}

function normalizeCustomProfile(value: unknown, index: number): BuiltinAgentModelProfile | null {
  const input = asObject(value);
  const provider = (CUSTOM_PROVIDERS as readonly string[]).includes(String(input.provider || ''))
    ? (String(input.provider) as BuiltinAgentCustomProviderId)
    : null;
  if (!provider) return null;
  const model = String(input.model || '').trim() || defaultModels[provider];
  const id = String(input.id || '').trim() || `model-${index + 1}`;
  const contextWindow = positiveInt(input.context_window, 4_096, 10_000_000);
  const maxOutputTokens = positiveInt(input.max_output_tokens, 256, 1_000_000);
  return {
    id,
    provider,
    api_key: String(input.api_key || '').trim(),
    base_url: (String(input.base_url || '').trim() || defaultBaseUrl(provider)).replace(/\/$/, ''),
    model,
    ...(contextWindow !== undefined ? { context_window: contextWindow } : {}),
    ...(maxOutputTokens !== undefined ? { max_output_tokens: maxOutputTokens } : {}),
  };
}

export function hostedProfileId(model: string): string {
  return `seed-model-${createHash('sha256').update(model).digest('hex').slice(0, 16)}`;
}

function hostedProfiles(hostedModels: HostedModelCatalogEntry[]): BuiltinAgentModelProfile[] {
  return [
    ...new Map(
      hostedModels.flatMap((entry) => {
        const model = String(entry?.model_id || '').trim();
        if (!model) return [];
        return [
          [
            model,
            {
              id: hostedProfileId(model),
              provider: 'seed' as const,
              api_key: '',
              base_url: '',
              model,
            },
          ] as const,
        ];
      }),
    ).values(),
  ];
}

export function preferredDefaultProfileId(customValue: unknown, hostedValue?: unknown): string {
  const hosted = asObject(hostedValue);
  const hostedDefaultId = String(hosted.default_profile_id || '').trim();
  if (hostedDefaultId && Array.isArray(hosted.profiles)) {
    const selected = hosted.profiles.find((item) => {
      const record = asObject(item);
      return String(record.id || '').trim() === hostedDefaultId;
    });
    const model = String(asObject(selected).model || '').trim();
    if (model) return hostedProfileId(model);
  }
  const custom = asObject(customValue);
  return String(custom.default_profile_id || '').trim();
}

export function isModelProfileConfigured(profile: BuiltinAgentModelProfile | undefined): boolean {
  return Boolean(profile?.model && (profile.provider === 'seed' || profile.api_key));
}

export function normalizeDualModelConfig(
  rawValue: unknown,
  config: Pick<BrainConfig, 'model_profiles' | 'default_model_profile_id'>,
): BuiltinAgentDualModelConfig {
  const input = asObject(rawValue);
  const configuredIds = new Set(
    config.model_profiles.filter((item) => isModelProfileConfigured(item)).map((item) => item.id),
  );
  const fallbackId =
    (config.default_model_profile_id && configuredIds.has(config.default_model_profile_id)
      ? config.default_model_profile_id
      : '') ||
    config.model_profiles.find((item) => isModelProfileConfigured(item))?.id ||
    config.model_profiles[0]?.id ||
    '';

  const pickValid = (rawId: unknown): string => {
    const id = String(rawId || '').trim();
    return id && configuredIds.has(id) ? id : fallbackId;
  };

  return {
    enabled: input.enabled === true && configuredIds.size > 0,
    planner_model_profile_id: pickValid(input.planner_model_profile_id),
    executor_model_profile_id: pickValid(input.executor_model_profile_id),
  };
}

export function syncHostedModels(
  config: BrainConfig,
  hostedModels: HostedModelCatalogEntry[],
  preferredDefaultId?: string,
): boolean {
  const profiles = [
    ...hostedProfiles(hostedModels),
    ...config.model_profiles.filter((profile) => profile.provider !== 'seed'),
  ];
  const preferred = String(preferredDefaultId || '').trim();
  const pickConfigured = (id: string) =>
    id && profiles.some((profile) => profile.id === id && isModelProfileConfigured(profile)) ? id : '';
  const defaultId =
    pickConfigured(preferred) ||
    pickConfigured(config.default_model_profile_id) ||
    profiles.find(isModelProfileConfigured)?.id ||
    profiles[0]?.id ||
    '';
  const prevDual = JSON.stringify(config.dual_model_routing);
  const changed =
    JSON.stringify(profiles) !== JSON.stringify(config.model_profiles) || defaultId !== config.default_model_profile_id;
  config.model_profiles.splice(0, config.model_profiles.length, ...profiles);
  config.default_model_profile_id = defaultId;
  config.dual_model_routing = normalizeDualModelConfig(config.dual_model_routing, config);
  return changed || JSON.stringify(config.dual_model_routing) !== prevDual;
}

export function normalizeBrainConfig(
  customValue: unknown,
  hostedModels: HostedModelCatalogEntry[] = [],
  hostedValue?: unknown,
  dualRoutingValue?: unknown,
): BrainConfig {
  const custom = asObject(customValue);
  const customProfiles = Array.isArray(custom.profiles)
    ? custom.profiles
        .map(normalizeCustomProfile)
        .filter((item): item is BuiltinAgentModelProfile => Boolean(item))
    : [];
  const preferredId = preferredDefaultProfileId(customValue, hostedValue);
  const config: BrainConfig = {
    model_profiles: customProfiles,
    default_model_profile_id: preferredId,
    dual_model_routing: {
      enabled: false,
      planner_model_profile_id: '',
      executor_model_profile_id: '',
    },
    system_prompt: builtInSystemPrompt,
  };
  syncHostedModels(config, hostedModels, preferredId);
  if (dualRoutingValue !== undefined) {
    config.dual_model_routing = normalizeDualModelConfig(dualRoutingValue, config);
  } else if (custom.dual_model_routing !== undefined) {
    config.dual_model_routing = normalizeDualModelConfig(custom.dual_model_routing, config);
  }
  return config;
}

export function resolveDefaultProfile(config: BrainConfig): BuiltinAgentModelProfile | undefined {
  return config.model_profiles.find((item) => item.id === config.default_model_profile_id) || config.model_profiles[0];
}

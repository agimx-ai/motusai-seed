import { Brain, FileText, Globe, Image as ImageIcon, Sparkles, Type } from 'lucide-react';
import type { ReactNode } from 'react';
import type { SeedAgentModel } from '../../agent';
import { getUiLocale, tSeedUi } from '../i18n/index';
import { cn } from '../primitives/utils';
import type { PickerModel, PickerModelCapability } from './ModelPicker';

export const DUAL_MODEL_VIRTUAL_PROVIDER = 'seed-router';

export type AgentModelCapabilityLabels = {
  textOnly: string;
  vision: string;
  file: string;
  audio: string;
  video: string;
  imageOutput: string;
  audioOutput: string;
  videoOutput: string;
  outputSuffix: (modality: string) => string;
  thinking: string;
  tools: string;
  structuredOutput: string;
  webSearch: string;
  contextWindow: (size: string) => string;
  maxOutput: (size: string) => string;
  customProvider: string;
  otherProvider: string;
  builtinModels: string;
  customModels: string;
  multiplier: (value: string) => string;
  orgModelIncluded: string;
  dualModelShortName: string;
};

export type BuildAgentPickerModelsOptions = {
  locale?: string;
  resolvedTheme?: 'light' | 'dark';
  visionTagLabel?: string;
  textOnlyTagLabel?: string;
  thinkingTagLabel?: string;
  capabilityLabels?: Partial<AgentModelCapabilityLabels>;
  renderIcon?: (model: SeedAgentModel) => ReactNode;
};

const PROVIDER_LABELS: Record<string, string> = {
  'seed-router': 'Auto',
  seed: 'MotusAI Seed',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  deepseek: 'DeepSeek',
  openrouter: 'OpenRouter',
};

function resolveCapabilityLocale(locale?: string): string {
  const candidate = (locale ?? getUiLocale()).trim().toLowerCase();
  if (candidate.startsWith('en')) return 'en-US';
  if (candidate.startsWith('zh')) return 'zh-CN';
  return getUiLocale();
}

export function getAgentModelCapabilityLabels(locale?: string): AgentModelCapabilityLabels {
  const lng = resolveCapabilityLocale(locale);
  return {
    textOnly: tSeedUi('modelCapabilities.textOnly', undefined, lng),
    vision: tSeedUi('modelCapabilities.vision', undefined, lng),
    file: tSeedUi('modelCapabilities.file', undefined, lng),
    audio: tSeedUi('modelCapabilities.audio', undefined, lng),
    video: tSeedUi('modelCapabilities.video', undefined, lng),
    imageOutput: tSeedUi('modelCapabilities.imageOutput', undefined, lng),
    audioOutput: tSeedUi('modelCapabilities.audioOutput', undefined, lng),
    videoOutput: tSeedUi('modelCapabilities.videoOutput', undefined, lng),
    outputSuffix: (modality) => tSeedUi('modelCapabilities.outputSuffix', { modality }, lng),
    thinking: tSeedUi('modelCapabilities.thinking', undefined, lng),
    tools: tSeedUi('modelCapabilities.tools', undefined, lng),
    structuredOutput: tSeedUi('modelCapabilities.structuredOutput', undefined, lng),
    webSearch: tSeedUi('modelCapabilities.webSearch', undefined, lng),
    contextWindow: (size) => tSeedUi('modelCapabilities.contextWindow', { size }, lng),
    maxOutput: (size) => tSeedUi('modelCapabilities.maxOutput', { size }, lng),
    customProvider: tSeedUi('modelCapabilities.customProvider', undefined, lng),
    otherProvider: tSeedUi('modelCapabilities.otherProvider', undefined, lng),
    builtinModels: tSeedUi('modelCapabilities.builtinModels', undefined, lng),
    customModels: tSeedUi('modelCapabilities.customModels', undefined, lng),
    multiplier: (value) => tSeedUi('modelCapabilities.multiplier', { value }, lng),
    orgModelIncluded: tSeedUi('modelCapabilities.orgModelIncluded', undefined, lng),
    dualModelShortName: tSeedUi('modelCapabilities.dualModelShortName', undefined, lng),
  };
}

function resolveCapabilityLabels(options?: BuildAgentPickerModelsOptions): AgentModelCapabilityLabels {
  return {
    ...getAgentModelCapabilityLabels(options?.locale),
    ...(options?.visionTagLabel ? { vision: options.visionTagLabel } : {}),
    ...(options?.textOnlyTagLabel ? { textOnly: options.textOnlyTagLabel } : {}),
    ...(options?.thinkingTagLabel ? { thinking: options.thinkingTagLabel } : {}),
    ...options?.capabilityLabels,
  };
}

function formatProviderLabel(
  provider: string | undefined,
  labels: AgentModelCapabilityLabels,
): string {
  const key = (provider ?? '').trim().toLowerCase();
  if (!key) return labels.otherProvider;
  if (key === 'openai-compatible') return labels.customProvider;
  if (PROVIDER_LABELS[key]) return PROVIDER_LABELS[key];
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function normalizeTags(values: readonly string[] | undefined): string[] {
  if (!values?.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const item = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function buildModelCapabilities(
  model: SeedAgentModel,
  labels: AgentModelCapabilityLabels,
): PickerModelCapability[] {
  const capabilities: PickerModelCapability[] = [];

  const inputs = normalizeTags(model.input_modalities);
  if (model.input_modalities === undefined || inputs.includes('image')) {
    capabilities.push({ id: 'vision', label: labels.vision, icon: <ImageIcon className="size-3" /> });
  } else {
    capabilities.push({ id: 'text', label: labels.textOnly, icon: <Type className="size-3" /> });
  }
  if (inputs.includes('file')) {
    capabilities.push({ id: 'file', label: labels.file, icon: <FileText className="size-3" /> });
  }

  const outputs = normalizeTags(model.output_modalities);
  if (outputs.includes('image')) {
    capabilities.push({ id: 'output-image', label: labels.imageOutput, icon: <ImageIcon className="size-3" /> });
  }

  const params = new Set(normalizeTags(model.supported_parameters));
  const supportsThinking =
    model.reasoning_mandatory === true ||
    model.thinking_levels?.some((lvl) => lvl && lvl !== 'off') ||
    params.has('reasoning') ||
    params.has('reasoning_effort') ||
    params.has('include_reasoning');
  if (supportsThinking) {
    capabilities.push({ id: 'thinking', label: labels.thinking, icon: <Brain className="size-3" /> });
  }
  if (params.has('web_search') || params.has('web_search_options')) {
    capabilities.push({ id: 'web-search', label: labels.webSearch, icon: <Globe className="size-3" /> });
  }

  return capabilities;
}

function formatMultiplier(basisPoints: number): string {
  return `${(basisPoints / 10_000).toFixed(2).replace(/\.?0+$/, '')}x`;
}

function renderPromoBadge(model: SeedAgentModel): ReactNode {
  const badgeText = model.badge?.trim();
  if (!badgeText) return undefined;
  return (
    <span
      data-slot="model-picker-inline-badge"
      className="inline-flex items-center rounded-[5px] bg-info-soft px-1.5 py-[1px] text-[10.5px] font-medium leading-[15px] text-info"
    >
      {badgeText}
    </span>
  );
}

function renderMultiplierMeta(model: SeedAgentModel): ReactNode {
  if (model.billing_type === 'org_byok' || typeof model.display_discounted_multiplier_basis_points !== 'number') {
    return undefined;
  }
  const discounted = model.display_discounted_multiplier_basis_points;
  const original = model.display_original_multiplier_basis_points;
  const hasDiscount = typeof original === 'number' && discounted < original;
  return (
    <span className={cn(hasDiscount ? 'font-medium text-info' : 'text-black/40 dark:text-white/40')}>
      {formatMultiplier(discounted)}
    </span>
  );
}

function renderPricingSummary(
  model: SeedAgentModel,
  labels: AgentModelCapabilityLabels,
): ReactNode {
  if (model.billing_type === 'org_byok') {
    return <span>{labels.orgModelIncluded}</span>;
  }
  if (typeof model.display_discounted_multiplier_basis_points !== 'number') return undefined;
  const discounted = model.display_discounted_multiplier_basis_points;
  const original = model.display_original_multiplier_basis_points;
  const hasDiscount = typeof original === 'number' && discounted < original;

  return (
    <span className="inline-flex flex-wrap items-center gap-1 tabular-nums">
      {hasDiscount && <span className="line-through opacity-55">{formatMultiplier(original)}</span>}
      <span className={cn(hasDiscount && 'font-medium text-info')}>
        {labels.multiplier(formatMultiplier(discounted))}
      </span>
    </span>
  );
}

/**
 * Converts `SeedAgentModel[]` from `agent.models.list()` into grouped, annotated `PickerModel[]`
 * consumed by `<ModelPicker />`, unifying organization grouping, promo badges, rate multipliers,
 * pricing summaries, and capability tags across the client and plugins.
 */
export function buildAgentPickerModels(
  models: readonly SeedAgentModel[],
  options?: BuildAgentPickerModelsOptions,
): PickerModel[] {
  const labels = resolveCapabilityLabels(options);
  // Keep each organization, built-in models and custom models in stable, contiguous groups.
  const grouped = new Map<string, SeedAgentModel[]>();
  for (const model of models) {
    const providerLabel =
      model.source === 'organization'
        ? model.organization_name?.trim() || formatProviderLabel(model.provider, labels)
        : model.provider === DUAL_MODEL_VIRTUAL_PROVIDER
          ? formatProviderLabel(model.provider, labels)
          : model.source === 'platform' || model.provider === 'seed'
            ? labels.builtinModels
            : labels.customModels;
    const bucket = grouped.get(providerLabel);
    if (bucket) {
      bucket.push(model);
    } else {
      grouped.set(providerLabel, [model]);
    }
  }

  const items: PickerModel[] = [];
  for (const [providerLabel, groupModels] of grouped) {
    for (const model of groupModels) {
      const isVirtualRouter = model.provider === DUAL_MODEL_VIRTUAL_PROVIDER;
      const routeDetail = isVirtualRouter && model.name?.trim() ? model.name.trim() : undefined;
      const customIcon = options?.renderIcon
        ? options.renderIcon(model)
        : isVirtualRouter
          ? <Sparkles className="size-3.5 text-[#007aff] dark:text-[#0a84ff]" />
          : undefined;
      const fallbackIconDataUrl = customIcon === undefined ? model.icon_data_url || model.icon_dark_data_url : undefined;
      const fallbackIconDarkDataUrl =
        customIcon === undefined && model.icon_data_url ? model.icon_dark_data_url : undefined;

      items.push({
        id: model.id,
        name: isVirtualRouter ? labels.dualModelShortName : model.name || model.id,
        provider: providerLabel,
        ...(customIcon !== undefined ? { icon: customIcon } : {}),
        ...(fallbackIconDataUrl ? { iconDataUrl: fallbackIconDataUrl } : {}),
        ...(fallbackIconDarkDataUrl ? { iconDarkDataUrl: fallbackIconDarkDataUrl } : {}),
        badge: renderPromoBadge(model),
        trailingMeta: renderMultiplierMeta(model),
        pricingSummary:
          routeDetail ??
          renderPricingSummary(model, labels) ??
          (model.source === 'organization' ? providerLabel : formatProviderLabel(model.provider, labels)),
        ...(routeDetail ? { description: routeDetail } : {}),
        capabilities: buildModelCapabilities(model, labels),
        thinkingLevels: model.thinking_levels ?? [],
        defaultThinkingLevel: model.default_thinking_level,
      });
    }
  }

  return items;
}

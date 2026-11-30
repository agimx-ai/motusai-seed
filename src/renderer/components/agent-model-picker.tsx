import claudeIcon from '@lobehub/icons-static-svg/icons/claude-color.svg';
import deepseekIcon from '@lobehub/icons-static-svg/icons/deepseek-color.svg';
import doubaoIcon from '@lobehub/icons-static-svg/icons/doubao-color.svg';
import geminiIcon from '@lobehub/icons-static-svg/icons/gemini-color.svg';
import grokIcon from '@lobehub/icons-static-svg/icons/grok.svg';
import kimiIcon from '@lobehub/icons-static-svg/icons/kimi-color.svg';
import metaIcon from '@lobehub/icons-static-svg/icons/meta-color.svg';
import minimaxIcon from '@lobehub/icons-static-svg/icons/minimax-color.svg';
import mistralIcon from '@lobehub/icons-static-svg/icons/mistral-color.svg';
import ollamaIcon from '@lobehub/icons-static-svg/icons/ollama.svg';
import openaiIcon from '@lobehub/icons-static-svg/icons/openai.svg';
import openrouterIcon from '@lobehub/icons-static-svg/icons/openrouter.svg';
import qwenIcon from '@lobehub/icons-static-svg/icons/qwen-color.svg';
import zhipuIcon from '@lobehub/icons-static-svg/icons/zhipu-color.svg';
import { Brain, FileText, Globe, Image as ImageIcon, Sparkles, Type } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { cn } from '@motus-ai/seed-sdk/react';
import type { BuiltinAgentModelSummary } from '../../shared/agent-runtime';
import type { ModelPickerThinkingLabels, PickerModel, PickerModelCapability } from './ModelPicker';

export const DEFAULT_AGENT_MODEL_PICKER_ID = '__default__';

const BRAND_ICON_RULES: Array<{ match: RegExp; src: string; monochrome?: boolean }> = [
  { match: /\b(claude|anthropic)\b/, src: claudeIcon },
  { match: /\b(openai|gpt|o1|o3|o4|codex)\b/, src: openaiIcon, monochrome: true },
  { match: /\b(gemini|google)\b/, src: geminiIcon },
  { match: /\bdeepseek\b/, src: deepseekIcon },
  { match: /\bqwen\b/, src: qwenIcon },
  { match: /\b(glm|zhipu|chatglm)\b/, src: zhipuIcon },
  { match: /\b(kimi|moonshot)\b/, src: kimiIcon },
  { match: /\bminimax\b/, src: minimaxIcon },
  { match: /\b(grok|xai)\b/, src: grokIcon, monochrome: true },
  { match: /\bopenrouter\b/, src: openrouterIcon, monochrome: true },
  { match: /\b(doubao|bytedance)\b/, src: doubaoIcon },
  { match: /\bmistral\b/, src: mistralIcon },
  { match: /\b(llama|meta)\b/, src: metaIcon },
  { match: /\bollama\b/, src: ollamaIcon, monochrome: true },
];

const PROVIDER_LABELS: Record<string, string> = {
  seed: 'MotusAI Seed',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  deepseek: 'DeepSeek',
  openrouter: 'OpenRouter',
  'openai-compatible': '自定义接口',
};

function formatProviderLabel(provider?: string): string {
  const key = (provider ?? '').trim().toLowerCase();
  if (!key) return '其他';
  if (PROVIDER_LABELS[key]) return PROVIDER_LABELS[key];
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function renderModelIcon(model: BuiltinAgentModelSummary, resolvedTheme: 'light' | 'dark'): ReactNode {
  const customUrl =
    resolvedTheme === 'dark' ? model.icon_dark_data_url || model.icon_data_url : model.icon_data_url;
  if (customUrl) {
    return <img src={customUrl} alt="" aria-hidden="true" className="size-4 rounded-[3px] object-contain" />;
  }

  const haystack = `${model.provider ?? ''} ${model.id} ${model.name}`.toLowerCase();
  const matched = BRAND_ICON_RULES.find((rule) => rule.match.test(haystack));
  if (matched) {
    return (
      <img
        src={matched.src}
        alt=""
        aria-hidden="true"
        className={cn('size-4 object-contain', matched.monochrome && 'dark:invert')}
      />
    );
  }

  return <Sparkles className="size-3.5 text-muted-foreground" />;
}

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
};

const DEFAULT_CAPABILITY_LABELS: AgentModelCapabilityLabels = {
  textOnly: '仅文本',
  vision: '视觉',
  file: '文件',
  audio: '音频',
  video: '视频',
  imageOutput: '生图',
  audioOutput: '语音输出',
  videoOutput: '视频输出',
  outputSuffix: (modality) => `${modality} 输出`,
  thinking: '深度思考',
  tools: '工具调用',
  structuredOutput: '结构化输出',
  webSearch: '联网搜索',
  contextWindow: (size) => `${size} 上下文`,
  maxOutput: (size) => `${size} 输出`,
};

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

function resolveCapabilityLabels(options: {
  visionTagLabel?: string;
  textOnlyTagLabel?: string;
  thinkingTagLabel?: string;
  capabilityLabels?: Partial<AgentModelCapabilityLabels>;
}): AgentModelCapabilityLabels {
  return {
    ...DEFAULT_CAPABILITY_LABELS,
    ...(options.visionTagLabel ? { vision: options.visionTagLabel } : {}),
    ...(options.textOnlyTagLabel ? { textOnly: options.textOnlyTagLabel } : {}),
    ...(options.thinkingTagLabel ? { thinking: options.thinkingTagLabel } : {}),
    ...options.capabilityLabels,
  };
}

function buildModelCapabilities(
  model: BuiltinAgentModelSummary | undefined,
  options: {
    visionTagLabel?: string;
    textOnlyTagLabel?: string;
    thinkingTagLabel?: string;
    capabilityLabels?: Partial<AgentModelCapabilityLabels>;
  },
): PickerModelCapability[] {
  if (!model) return [];
  const labels = resolveCapabilityLabels(options);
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

function renderPromoBadge(model: BuiltinAgentModelSummary | undefined): ReactNode {
  const badgeText = model?.badge?.trim();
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

function renderMultiplierMeta(model: BuiltinAgentModelSummary | undefined): ReactNode {
  if (!model || typeof model.display_discounted_multiplier_basis_points !== 'number') return undefined;
  const discounted = model.display_discounted_multiplier_basis_points;
  const original = model.display_original_multiplier_basis_points;
  const hasDiscount = typeof original === 'number' && discounted < original;
  return (
    <span className={cn(hasDiscount ? 'font-medium text-info' : 'text-black/40 dark:text-white/40')}>
      {formatMultiplier(discounted)}
    </span>
  );
}

function renderPricingSummary(model: BuiltinAgentModelSummary | undefined, defaultPrefix?: string): ReactNode {
  if (!model) return defaultPrefix;
  const discounted = model.display_discounted_multiplier_basis_points;
  const original = model.display_original_multiplier_basis_points;
  const hasMultiplier = typeof discounted === 'number';
  const hasDiscount = hasMultiplier && typeof original === 'number' && discounted < original;
  if (!defaultPrefix && !hasMultiplier) return undefined;

  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 tabular-nums">
      {defaultPrefix && <span>{defaultPrefix}</span>}
      {defaultPrefix && hasMultiplier && <span className="opacity-40">·</span>}
      {hasMultiplier && (
        <span className="inline-flex items-center gap-1">
          {hasDiscount && <span className="line-through opacity-55">{formatMultiplier(original)}</span>}
          <span className={cn(hasDiscount && 'font-medium text-info')}>{formatMultiplier(discounted)} 倍率</span>
        </span>
      )}
    </span>
  );
}

export function buildAgentPickerModels(
  models: BuiltinAgentModelSummary[],
  options: {
    resolvedTheme: 'light' | 'dark';
    defaultModelLabel: string;
    visionTagLabel?: string;
    textOnlyTagLabel?: string;
    thinkingTagLabel?: string;
    capabilityLabels?: Partial<AgentModelCapabilityLabels>;
  },
): PickerModel[] {
  const defaultResolved = models.find((m) => m.is_default) ?? models[0];
  const defaultPrefix = defaultResolved ? `跟随全局默认 · ${defaultResolved.name || defaultResolved.id}` : options.defaultModelLabel;
  const defaultOption: PickerModel = {
    id: DEFAULT_AGENT_MODEL_PICKER_ID,
    name: options.defaultModelLabel,
    icon: <Sparkles className="size-3.5 text-primary" />,
    badge: renderPromoBadge(defaultResolved),
    trailingMeta: renderMultiplierMeta(defaultResolved),
    pricingSummary: renderPricingSummary(defaultResolved, defaultPrefix),
    capabilities: buildModelCapabilities(defaultResolved, options),
    thinkingLevels: defaultResolved?.thinking_levels ?? [],
    defaultThinkingLevel: defaultResolved?.default_thinking_level,
    description: defaultPrefix,
  };

  // Group stably by formatted provider label so ModelPicker never emits duplicate consecutive headers.
  const grouped = new Map<string, BuiltinAgentModelSummary[]>();
  for (const model of models) {
    const providerLabel = formatProviderLabel(model.provider);
    const bucket = grouped.get(providerLabel);
    if (bucket) {
      bucket.push(model);
    } else {
      grouped.set(providerLabel, [model]);
    }
  }

  const items: PickerModel[] = [defaultOption];
  for (const [providerLabel, groupModels] of grouped) {
    for (const model of groupModels) {
      items.push({
        id: model.id,
        name: model.name || model.id,
        provider: providerLabel,
        icon: renderModelIcon(model, options.resolvedTheme),
        badge: renderPromoBadge(model),
        trailingMeta: renderMultiplierMeta(model),
        pricingSummary: renderPricingSummary(model) ?? providerLabel,
        capabilities: buildModelCapabilities(model, options),
        thinkingLevels: model.thinking_levels ?? [],
        defaultThinkingLevel: model.default_thinking_level,
      });
    }
  }

  return items;
}

/**
 * Resolves localized labels for all model capability tags inside ModelPicker.
 */
export function buildAgentCapabilityLabels(t: TFunction): AgentModelCapabilityLabels {
  return {
    textOnly: t('workbench.modelCapabilities.textOnly'),
    vision: t('workbench.modelCapabilities.vision'),
    file: t('workbench.modelCapabilities.file'),
    audio: t('workbench.modelCapabilities.audio'),
    video: t('workbench.modelCapabilities.video'),
    imageOutput: t('workbench.modelCapabilities.imageOutput'),
    audioOutput: t('workbench.modelCapabilities.audioOutput'),
    videoOutput: t('workbench.modelCapabilities.videoOutput'),
    outputSuffix: (modality) => t('workbench.modelCapabilities.outputSuffix', { modality }),
    thinking: t('workbench.modelCapabilities.thinking'),
    tools: t('workbench.modelCapabilities.tools'),
    structuredOutput: t('workbench.modelCapabilities.structuredOutput'),
    webSearch: t('workbench.modelCapabilities.webSearch'),
    contextWindow: (size) => t('workbench.modelCapabilities.contextWindow', { size }),
    maxOutput: (size) => t('workbench.modelCapabilities.maxOutput', { size }),
  };
}

/**
 * Resolves localized labels for the DiscreteSlider thinking level control inside ModelPicker.
 */
export function buildAgentThinkingLabels(t: TFunction): ModelPickerThinkingLabels {
  return {
    label: t('workbench.thinking.label'),
    default: t('workbench.thinking.default'),
    unselected: t('workbench.thinking.unselected'),
    unsupported: t('workbench.thinking.unsupported'),
    levels: {
      off: t('workbench.thinking.levels.off'),
      minimal: t('workbench.thinking.levels.minimal'),
      low: t('workbench.thinking.levels.low'),
      medium: t('workbench.thinking.levels.medium'),
      high: t('workbench.thinking.levels.high'),
      xhigh: t('workbench.thinking.levels.xhigh'),
      max: t('workbench.thinking.levels.max'),
    },
  };
}

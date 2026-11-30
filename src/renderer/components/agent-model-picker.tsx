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
import { Image as ImageIcon, Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { cn } from '@motus-ai/seed-sdk/react';
import type { BuiltinAgentModelSummary } from '../../shared/agent-runtime';
import { modelSupportsImageInput } from '../features/workbench/workbench-attachments';
import type { ModelPickerThinkingLabels, PickerModel } from './ModelPicker';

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

/**
 * Maps runtime agent model summaries into global ModelPicker options, grouping stably by
 * provider and resolving local @lobehub SVG icons or uploaded Seed Cloud brand icons.
 */
export function buildAgentPickerModels(
  models: BuiltinAgentModelSummary[],
  options: {
    resolvedTheme: 'light' | 'dark';
    defaultModelLabel: string;
    visionTagLabel: string;
    textOnlyTagLabel: string;
  },
): PickerModel[] {
  const defaultResolved = models.find((m) => m.is_default) ?? models[0];
  const defaultOption: PickerModel = {
    id: DEFAULT_AGENT_MODEL_PICKER_ID,
    name: options.defaultModelLabel,
    icon: <Sparkles className="size-3.5 text-primary" />,
    thinkingLevels: defaultResolved?.thinking_levels ?? [],
    description: defaultResolved
      ? `跟随全局默认 · ${defaultResolved.name || defaultResolved.id}`
      : options.defaultModelLabel,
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
      const supportsVision = modelSupportsImageInput(model);
      const supportsThinking = model.thinking_levels?.some((lvl) => lvl && lvl !== 'off');
      const capability = supportsVision ? '支持视觉理解' : '纯文本对话';
      const description = supportsThinking ? `${capability} · 支持深度思考` : capability;

      items.push({
        id: model.id,
        name: model.name || model.id,
        provider: providerLabel,
        icon: renderModelIcon(model, options.resolvedTheme),
        thinkingLevels: model.thinking_levels ?? [],
        badge: supportsVision ? (
          <span className="inline-flex items-center gap-0.5 rounded bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            <ImageIcon size={10} />
            {options.visionTagLabel}
          </span>
        ) : (
          <span className="rounded bg-foreground/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {options.textOnlyTagLabel}
          </span>
        ),
        description,
      });
    }
  }

  return items;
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

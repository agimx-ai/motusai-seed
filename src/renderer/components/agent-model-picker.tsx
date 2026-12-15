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
import { Sparkles } from 'lucide-react';
import type { ReactNode } from 'react';
import type { TFunction } from 'i18next';
import {
  buildAgentPickerModels as buildSdkAgentPickerModels,
  cn,
  type AgentModelCapabilityLabels,
  type ModelPickerThinkingLabels,
  type PickerModel,
} from '@motus-ai/seed-sdk/react';
import type { BuiltinAgentModelSummary } from '../../shared/agent-runtime';

export type { AgentModelCapabilityLabels };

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

function renderModelIcon(model: BuiltinAgentModelSummary, resolvedTheme: 'light' | 'dark'): ReactNode {
  if (model.provider === 'seed-router') {
    return <Sparkles className="size-3.5 text-[#007aff] dark:text-[#0a84ff]" />;
  }
  const customUrl =
    resolvedTheme === 'dark' ? model.icon_dark_data_url || model.icon_data_url : model.icon_data_url;
  if (customUrl) {
    return <img src={customUrl} alt="" aria-hidden="true" className="size-3.5 rounded-[3px] object-contain" />;
  }

  const haystack = `${model.provider ?? ''} ${model.id} ${model.name}`.toLowerCase();
  const matched = BRAND_ICON_RULES.find((rule) => rule.match.test(haystack));
  if (matched) {
    return (
      <img
        src={matched.src}
        alt=""
        aria-hidden="true"
        className={cn('size-3.5 object-contain', matched.monochrome && 'dark:invert')}
      />
    );
  }

  return <Sparkles className="size-3.5 text-muted-foreground" />;
}

export function buildAgentPickerModels(
  models: BuiltinAgentModelSummary[],
  options: {
    resolvedTheme: 'light' | 'dark';
    visionTagLabel?: string;
    textOnlyTagLabel?: string;
    thinkingTagLabel?: string;
    capabilityLabels?: Partial<AgentModelCapabilityLabels>;
  },
): PickerModel[] {
  return buildSdkAgentPickerModels(models, {
    ...options,
    renderIcon: (model) => renderModelIcon(model, options.resolvedTheme),
  });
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
    customProvider: t('workbench.modelCapabilities.customProvider'),
    otherProvider: t('workbench.modelCapabilities.otherProvider'),
    builtinModels: t('workbench.modelCapabilities.builtinModels'),
    customModels: t('workbench.modelCapabilities.customModels'),
    multiplier: (value) => t('workbench.modelCapabilities.multiplier', { value }),
    orgModelIncluded: t('workbench.modelCapabilities.orgModelIncluded', '组织模型 · 不限量'),
    dualModelShortName: t('workbench.modelCapabilities.dualModelShortName', '自动分模型'),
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

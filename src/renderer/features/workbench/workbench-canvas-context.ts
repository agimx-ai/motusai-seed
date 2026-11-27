export type WorkbenchCanvasRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
};

export type WorkbenchCanvasSelection = {
  mode: 'element' | 'region';
  label: string;
  selector: string;
  tagName: string;
  textSnippet: string;
  className: string;
  rect: WorkbenchCanvasRect;
  htmlSnippet: string;
  nearbyHeading?: string;
  childSummary?: string[];
};

export type WorkbenchAiCursorTarget = {
  id: string;
  label: string;
  color: string;
  darkColor?: string;
  file?: string;
  targetSelector?: string;
  targetRect?: WorkbenchCanvasRect;
  hintText?: string;
  done?: boolean;
};

export const WORKBENCH_AI_CURSOR_PALETTE: ReadonlyArray<{ color: string; darkColor: string }> = [
  { color: '#007aff', darkColor: '#0a84ff' },
  { color: '#8b5cf6', darkColor: '#a78bfa' },
  { color: '#0ea5e9', darkColor: '#38bdf8' },
];

export type WorkbenchCanvasAiPhase =
  | 'idle'
  | 'thinking'
  | 'inspect'
  | 'edit'
  | 'verify'
  | 'publish'
  | 'done';

export type WorkbenchCanvasAiActivity = {
  active: boolean;
  phase: WorkbenchCanvasAiPhase;
  label: string;
  targetSelector?: string;
  targetRect?: WorkbenchCanvasRect;
  hintText?: string;
  /** Adaptive 1-3 concurrent AI cursors bound strictly to real DOM targets (1 for single edit, 2-3 for multi-file edits) */
  cursors?: WorkbenchAiCursorTarget[];
  /** Monotonic token bumped on each distinct tool/phase transition to trigger cursor ripple */
  seq?: number;
};

const BILINGUAL_COMPONENT_HINTS: ReadonlyArray<[RegExp, string, string]> = [
  [/overview|banner|hero/i, 'AI · 核心概览', '概览 总览 目标 完成度'],
  [/metric|kpi|stat|summary/i, 'AI · 核心指标', '核心指标 关键指标 进行中 指标'],
  [/portfolio|project|progress/i, 'AI · 项目进度', '项目进度 研发项目 项目组合 进度'],
  [/milestone|timeline|roadmap/i, 'AI · 关键里程碑', '里程碑 节点 计划'],
  [/deliver|release|ship/i, 'AI · 交付进度', '交付 发布 风险'],
  [/activity|feed|recent|log|event/i, 'AI · 近期动态', '近期工作 近期动态 动态 活动 记录'],
  [/task|todo|ledger|table|list/i, 'AI · 任务台账', '任务 台账 待办 跟进'],
  [/risk|alert|issue/i, 'AI · 风险预警', '风险 异常 预警'],
  [/chart|trend|analytic/i, 'AI · 趋势分析', '趋势 图表 统计'],
  [/filter|toolbar|search/i, 'AI · 筛选工具栏', '筛选 搜索'],
];

export function formatFileCursorLabel(filePath: string): { label: string; hintText: string; isNonVisual?: boolean } {
  const normalized = filePath.replace(/\\/g, '/').trim();
  const base = normalized.split('/').pop() || normalized;
  const stem = base.replace(/\.(?:tsx?|jsx?|json|css)$/i, '');
  if (base === 'schema.ts') return { label: 'AI · 数据模型', hintText: '', isNonVisual: true };
  if (base === 'meta.json') return { label: 'AI · 页面配置', hintText: '', isNonVisual: true };
  if (base === 'App.tsx') return { label: 'AI · 主页面布局', hintText: 'header main' };
  const words = stem
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim();
  for (const [pattern, cnLabel, cnHints] of BILINGUAL_COMPONENT_HINTS) {
    if (pattern.test(stem)) {
      return {
        label: cnLabel,
        hintText: `${words} ${cnHints}`.trim(),
      };
    }
  }
  return {
    label: `AI · ${stem}`,
    hintText: words || stem,
  };
}

export function buildAdaptiveAiCursors(params: {
  phase: WorkbenchCanvasAiPhase;
  primaryLabel: string;
  selection?: WorkbenchCanvasSelection | null;
  files?: string[];
  hintText?: string;
}): WorkbenchAiCursorTarget[] {
  const { phase, primaryLabel, selection, files = [], hintText } = params;
  const isDone = phase === 'done';

  // Only include files that map to real visual UI components (or explicit files being edited)
  const distinctFiles = Array.from(new Set(files.filter((f) => f && f !== 'meta.json'))).slice(0, 3);

  // Multi-file edit: spawn up to 3 color-coded cursors; each resolves strictly against real DOM targets
  if (distinctFiles.length >= 2 && (phase === 'edit' || phase === 'verify' || phase === 'publish')) {
    return distinctFiles.map((file, idx) => {
      const palette = WORKBENCH_AI_CURSOR_PALETTE[idx % WORKBENCH_AI_CURSOR_PALETTE.length]!;
      const formatted = formatFileCursorLabel(file);
      return {
        id: `file-${file}`,
        label: formatted.label,
        color: palette.color,
        darkColor: palette.darkColor,
        file,
        ...(idx === 0 && selection?.selector ? { targetSelector: selection.selector } : {}),
        ...(idx === 0 && selection?.rect ? { targetRect: selection.rect } : {}),
        ...(formatted.hintText ? { hintText: formatted.hintText } : {}),
        done: isDone,
      };
    });
  }

  // Single-target edit: 1 primary cursor (#007aff)
  const primaryPalette = WORKBENCH_AI_CURSOR_PALETTE[0]!;
  const singleFile = distinctFiles[0];
  const singleFormatted = singleFile ? formatFileCursorLabel(singleFile) : null;
  // Never fall back to prompt hintText when editing non-visual files like schema.ts
  const resolvedHint = singleFormatted?.isNonVisual
    ? ''
    : [singleFormatted?.hintText, hintText].filter(Boolean).join(' ');
  const resolvedLabel =
    !selection && singleFormatted && !isDone && phase === 'edit' ? singleFormatted.label : primaryLabel;
  return [
    {
      id: 'primary',
      label: resolvedLabel,
      color: primaryPalette.color,
      darkColor: primaryPalette.darkColor,
      ...(singleFile ? { file: singleFile } : {}),
      ...(selection?.selector ? { targetSelector: selection.selector } : {}),
      ...(selection?.rect ? { targetRect: selection.rect } : {}),
      ...(resolvedHint ? { hintText: resolvedHint } : {}),
      done: isDone,
    },
  ];
}

const SELECTION_START_TAG = '[画布选区上下文]';
const SELECTION_END_TAG = '[/画布选区上下文]';

/**
 * Encodes a user prompt together with a visual canvas selection into a deterministic structured
 * prefix so the built-in workbench agent receives exact DOM/layout context while the chat UI
 * can decode and render it as a clean pill badge rather than raw JSON.
 */
export function encodePromptWithCanvasSelection(
  prompt: string,
  selection: WorkbenchCanvasSelection | null | undefined,
): string {
  const cleanPrompt = prompt.trim();
  if (!selection) return cleanPrompt;
  const compactPayload = {
    mode: selection.mode,
    label: selection.label,
    tagName: selection.tagName,
    selector: selection.selector,
    ...(selection.nearbyHeading ? { nearbyHeading: selection.nearbyHeading } : {}),
    ...(selection.textSnippet ? { text: selection.textSnippet } : {}),
    ...(selection.className ? { className: selection.className } : {}),
    rect: {
      x: Math.round(selection.rect.x),
      y: Math.round(selection.rect.y),
      width: Math.round(selection.rect.width),
      height: Math.round(selection.rect.height),
      viewportWidth: Math.round(selection.rect.viewportWidth),
      viewportHeight: Math.round(selection.rect.viewportHeight),
    },
    ...(selection.childSummary?.length ? { elementsInRegion: selection.childSummary } : {}),
    ...(selection.htmlSnippet ? { htmlSnippet: selection.htmlSnippet } : {}),
  };
  return `${SELECTION_START_TAG}\n${JSON.stringify(compactPayload)}\n${SELECTION_END_TAG}\n\n${cleanPrompt}`;
}

export type ParsedCanvasPrompt = {
  text: string;
  selectionLabel?: string;
  selectionMode?: 'element' | 'region';
  selectionTagName?: string;
};

/**
 * Extracts any encoded canvas selection header from a persisted or live user message so chat
 * bubbles display a crisp badge chip + clean user prose.
 */
export function parsePromptCanvasSelection(rawText: string): ParsedCanvasPrompt {
  if (!rawText.includes(SELECTION_START_TAG)) {
    return { text: rawText };
  }
  const startIdx = rawText.indexOf(SELECTION_START_TAG);
  const endIdx = rawText.indexOf(SELECTION_END_TAG, startIdx + SELECTION_START_TAG.length);
  if (startIdx === -1 || endIdx === -1) {
    return { text: rawText };
  }
  const jsonSlice = rawText.slice(startIdx + SELECTION_START_TAG.length, endIdx).trim();
  const remaining = `${rawText.slice(0, startIdx)}${rawText.slice(endIdx + SELECTION_END_TAG.length)}`.trim();

  try {
    const parsed = JSON.parse(jsonSlice) as {
      label?: unknown;
      mode?: unknown;
      tagName?: unknown;
    };
    return {
      text: remaining || rawText,
      selectionLabel: typeof parsed.label === 'string' && parsed.label.trim() ? parsed.label.trim() : undefined,
      selectionMode: parsed.mode === 'region' ? 'region' : 'element',
      selectionTagName: typeof parsed.tagName === 'string' ? parsed.tagName : undefined,
    };
  } catch {
    return { text: remaining || rawText };
  }
}

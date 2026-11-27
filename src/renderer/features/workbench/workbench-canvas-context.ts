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
  /** Monotonic token bumped on each distinct tool/phase transition to trigger cursor ripple */
  seq?: number;
};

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

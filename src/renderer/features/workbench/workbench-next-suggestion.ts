import type { WorkbenchAssistantProfile } from '../../../shared/agent-runtime';
import { parsePromptAttachmentsDisplay } from './workbench-attachments';
import { parsePromptCanvasSelection } from './workbench-canvas-context';
import type { WorkbenchUIMessage } from './workbench-chat-transport';
import { formatInlineDatasetPlainText } from './workbench-mentions';

const MAX_USER_QUESTION_CHARS = 600;
const MAX_ASSISTANT_ANSWER_CHARS = 1200;
const MAX_SUGGESTION_CHARS = 60;
const MAX_CACHE_ENTRIES = 50;

export type NextStepConversationPair = {
  turnKey: string;
  userQuestion: string;
  assistantAnswer: string;
};

const suggestionCache = new Map<string, string | null>();

function extractMessageText(message: WorkbenchUIMessage): string {
  return message.parts
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')
    .trim();
}

function cleanUserPromptText(rawText: string): string {
  const withoutSelection = parsePromptCanvasSelection(rawText).text;
  return formatInlineDatasetPlainText(parsePromptAttachmentsDisplay(withoutSelection).text).trim();
}

function truncateText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Extracts the most recent non-empty user question and assistant answer pair
 * from a conversation history for generating a contextual follow-up prompt.
 */
export function extractLastConversationPair(
  messages: WorkbenchUIMessage[],
): NextStepConversationPair | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const assistantMsg = messages[i];
    if (!assistantMsg || assistantMsg.role !== 'assistant') continue;
    const assistantText = extractMessageText(assistantMsg);
    if (!assistantText) continue;

    for (let j = i - 1; j >= 0; j -= 1) {
      const userMsg = messages[j];
      if (!userMsg || userMsg.role !== 'user') continue;
      const cleanedUser = cleanUserPromptText(extractMessageText(userMsg));
      if (!cleanedUser) continue;

      return {
        turnKey: `${userMsg.id}:${assistantMsg.id}:${assistantText.length}`,
        userQuestion: truncateText(cleanedUser, MAX_USER_QUESTION_CHARS),
        assistantAnswer: truncateText(assistantText, MAX_ASSISTANT_ANSWER_CHARS),
      };
    }
    return null;
  }
  return null;
}

/**
 * Normalizes a model-generated follow-up suggestion into a single clean input string.
 */
export function sanitizeNextStepSuggestion(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let text = raw.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';

  text = text.replace(/^(?:\d+[.)、]\s*|[-*•]\s*|下一步[：:]\s*|建议[：:]\s*)/, '').trim();

  const quotePairs: Array<[string, string]> = [
    ['"', '"'],
    ["'", "'"],
    ['「', '」'],
    ['『', '』'],
    ['“', '”'],
    ['‘', '’'],
  ];
  for (const [openQuote, closeQuote] of quotePairs) {
    if (text.startsWith(openQuote) && text.endsWith(closeQuote) && text.length >= 2) {
      text = text.slice(openQuote.length, -closeQuote.length).trim();
    }
  }

  text = text.replace(/^(?:\d+[.)、]\s*|[-*•]\s*)/, '').trim();
  if (!text) return '';
  if (text.length > MAX_SUGGESTION_CHARS) {
    text = text.slice(0, MAX_SUGGESTION_CHARS).trim();
  }
  return text;
}

/**
 * Builds the constrained JSON inference payload passed to `window.motusSeed.workbenchRunAI`.
 */
export function buildNextStepSuggestionRequest(input: {
  profile: WorkbenchAssistantProfile;
  appName?: string;
  pair: NextStepConversationPair;
  model?: string;
}): {
  prompt: string;
  systemPrompt: string;
  jsonSchema: Record<string, unknown>;
  model?: string;
} {
  const roleContext =
    input.profile === 'workbench-build'
      ? 'Personal Workbench Builder (helping the user iteratively refine a micro-app UI, filters, charts, forms, or local SQLite persistence)'
      : 'Workbench Business Copilot (helping the user analyze data, inspect anomalies, or fill/update drafts inside an open micro-app)';

  const systemPrompt = [
    `You suggest ONE concise next prompt for the user inside ${roleContext}.`,
    'Rules:',
    '- Write from the user’s first-person perspective as a direct, actionable follow-up instruction they can press Tab to accept and send immediately.',
    '- Match the user’s language (use Simplified Chinese if the user wrote Chinese; concise ≤ 32 Chinese characters or ≤ 14 English words).',
    '- Output ONLY a valid JSON object {"suggestion": "..."} with NO prose before or after, NO markdown fences, and NO quotes, numbering, or bullet prefixes inside the value.',
    '- Do NOT repeat what was already completed; propose the most logical next step based on the user’s last question and assistant’s final reply.',
    '- Return an empty string "" if no natural follow-up suggestion is needed.',
  ].join('\n');

  const prompt = [
    input.appName?.trim() ? `Workbench App: ${input.appName.trim()}` : '',
    `User Last Question:\n${input.pair.userQuestion}`,
    `Assistant Final Reply:\n${input.pair.assistantAnswer}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  return {
    prompt,
    systemPrompt,
    jsonSchema: {
      type: 'object',
      additionalProperties: false,
      required: ['suggestion'],
      properties: {
        suggestion: { type: 'string' },
      },
    },
    ...(input.model ? { model: input.model } : {}),
  };
}

export function buildNextStepCacheKey(
  appId: string,
  profile: WorkbenchAssistantProfile,
  turnKey: string,
): string {
  return `${appId}:${profile}:${turnKey}`;
}

export function getCachedNextStepSuggestion(key: string): string | null | undefined {
  if (!suggestionCache.has(key)) return undefined;
  const val = suggestionCache.get(key);
  // Refresh insertion order for LRU eviction.
  suggestionCache.delete(key);
  suggestionCache.set(key, val ?? null);
  return val;
}

export function setCachedNextStepSuggestion(key: string, value: string | null): void {
  if (suggestionCache.has(key)) {
    suggestionCache.delete(key);
  }
  suggestionCache.set(key, value);
  while (suggestionCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = suggestionCache.keys().next().value;
    if (oldestKey === undefined) break;
    suggestionCache.delete(oldestKey);
  }
}

export function clearAppNextStepSuggestions(
  appId: string,
  profile?: WorkbenchAssistantProfile,
): void {
  if (!appId) return;
  const prefix = profile ? `${appId}:${profile}:` : `${appId}:`;
  for (const key of suggestionCache.keys()) {
    if (key.startsWith(prefix)) {
      suggestionCache.delete(key);
    }
  }
}

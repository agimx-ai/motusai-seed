import { defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { BuiltinAgentQuestionAnswer } from '../shared/agent-runtime.js';
import type { InteractiveQuestionRequest } from './workbench-tools.mjs';

export const askUserPrompt =
  '需要用户补充必需信息、作出选择或确认时，如果提供 ask_user 就调用并等待回答；如果没有提供，就在普通答复中提出澄清问题并结束本轮，后续消息按正常对话理解，不猜测答案或执行依赖缺失信息的操作。';

const GeneralAskUserParameters = Type.Object({
  question: Type.String(),
  options: Type.Optional(
    Type.Array(
      Type.Object({
        label: Type.String(),
        description: Type.Optional(Type.String()),
      }),
      { maxItems: 8 },
    ),
  ),
  allow_custom: Type.Optional(Type.Boolean()),
});

export function normalizeGeneralAskUserParams(input: unknown): {
  question: string;
  options: Array<{ label: string; description?: string }>;
  allow_custom: boolean;
} | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as { question?: unknown; options?: unknown; allow_custom?: unknown };
  if (typeof raw.question !== 'string' || !raw.question.trim()) return null;
  const options = Array.isArray(raw.options)
    ? raw.options
        .filter((opt): opt is { label: unknown; description?: unknown } => Boolean(opt && typeof opt === 'object'))
        .map((opt) => ({
          label: typeof opt.label === 'string' ? opt.label.trim() : '',
          ...(typeof opt.description === 'string' && opt.description.trim()
            ? { description: opt.description.trim() }
            : {}),
        }))
        .filter((opt) => opt.label.length > 0)
        .slice(0, 8)
    : [];
  const allowCustom = raw.allow_custom !== false || options.length === 0;
  return {
    question: raw.question.trim(),
    options,
    allow_custom: allowCustom,
  };
}

export function formatGeneralAskUserAnswer(
  question: string,
  options: Array<{ label: string; description?: string }>,
  answer: BuiltinAgentQuestionAnswer,
): { text: string; details: { question: string; options: string[]; answer: string } } {
  const first = answer.answers[0];
  const answerText = first?.other_text?.trim() || first?.selected?.join(', ') || '';
  return {
    text: answer.skipped ? 'User skipped the question.' : `User answered: ${answerText}`,
    details: {
      question,
      options: options.map((option) => option.label),
      answer: answerText,
    },
  };
}

export function buildGeneralAskUserTool(
  requestQuestion: (request: InteractiveQuestionRequest, signal?: AbortSignal) => Promise<BuiltinAgentQuestionAnswer>,
): ToolDefinition {
  return defineTool({
    name: 'ask_user',
    label: 'Ask user',
    description: '向已连接的用户询问完成任务所需的信息，并等待用户回答。',
    promptSnippet: '向用户提出问题并等待回答。',
    promptGuidelines: [
      '缺少必要信息或重要选择需要由用户决定时，请使用 ask_user。',
      '如果只有少量明确选项，请提供简洁选项；否则允许用户自由输入回答。',
    ],
    parameters: GeneralAskUserParameters,
    executionMode: 'sequential',
    execute: async (toolCallId, params, signal) => {
      const normalized = normalizeGeneralAskUserParams(params);
      if (!normalized) {
        throw Object.assign(new Error('Invalid ask_user parameters: a non-empty question is required.'), {
          code: 'invalid_ask_user_params',
        });
      }
      const answer = await requestQuestion(
        {
          questions: [
            {
              id: toolCallId || 'q1',
              question: normalized.question,
              multi_select: false,
              allow_other: normalized.allow_custom,
              options: normalized.options,
            },
          ],
        },
        signal,
      );
      const formatted = formatGeneralAskUserAnswer(normalized.question, normalized.options, answer);
      return {
        content: [{ type: 'text' as const, text: formatted.text }],
        details: formatted.details,
      };
    },
  });
}

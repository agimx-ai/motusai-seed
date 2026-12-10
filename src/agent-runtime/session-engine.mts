import { randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ThinkingLevel } from '@earendil-works/pi-agent-core';
import { contentText, type Api, type ImageContent, type Model, type ToolResultMessage } from '@earendil-works/pi-ai';
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
  type AgentSession,
  type AgentSessionEvent,
  type ModelRuntime,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import {
  DUAL_MODEL_VIRTUAL_MODEL_ID,
  DUAL_MODEL_VIRTUAL_PROFILE_ID,
  DUAL_MODEL_VIRTUAL_PROVIDER,
  type BuiltinAgentExecutionMode,
  type BuiltinAgentExecutionModeTransition,
  type BuiltinAgentGoalRequest,
  type BuiltinAgentGoalState,
  type BuiltinAgentPendingQuestion,
  type BuiltinAgentPendingWorkModeRequest,
  type BuiltinAgentProfileId,
  type BuiltinAgentQuestionAnswer,
  type BuiltinAgentQuestionMode,
  type BuiltinAgentQuestionResponseItem,
  type BuiltinAgentRunEvent,
  type BuiltinAgentRunState,
  type BuiltinAgentSessionMessage,
  type BuiltinAgentSessionSummary,
  type BuiltinAgentToolPolicy,
  type WorkbenchBuildAttachment,
  type WorkbenchBuildMode,
} from '../shared/agent-runtime.js';
import {
  conversationTitleEntryType,
  ConversationTitleExtension,
  type ConversationTitleEntry,
} from './conversation-title-extension.mjs';
import {
  extractLatestGoalState,
  GoalExtension,
  persistCancelledGoal,
} from './goal-extension.mjs';
import type { BuiltinMemoryStore } from './memory-store.mjs';
import { resolveBuiltinModel } from './model-runtime.mjs';
import { isModelProfileConfigured, resolveDefaultProfile, type BrainConfig } from './model-settings.mjs';
import { getProfilePolicy, resolveEffectiveToolPolicy } from './profiles.mjs';
import {
  buildSeedAgentTools,
  filterToolsByPolicy,
  filterWorkbenchDynamicTools,
  resolveToolName,
  type DynamicAgentToolDescriptor,
  type DynamicAgentToolInvoker,
} from './seed-tools.mjs';
import {
  buildWorkModeRequestTool,
  CHAT_MODE_UPGRADE_GUIDANCE,
  EXECUTION_MODE_TRANSITION_ENTRY_TYPE,
  EXECUTION_MODE_TURN_ENTRY_TYPE,
  extractLatestExecutionModeTransition,
  WORK_MODE_REQUEST_TOOL_NAME,
} from './work-mode-request.mjs';
import {
  buildInteractiveQuestionTool,
  buildPresentPlanFallbackQuestions,
  buildPresentPlanTool,
  buildWorkbenchBuildTools,
  buildWorkbenchCopilotTools,
  buildWorkbenchUpdateStepsTool,
  formatAskUserToolPayload,
  formatPresentPlanToolPayload,
  formatWorkbenchCopilotStaticContext,
  formatWorkbenchStaticContext,
  formatWorkbenchTurnState,
  normalizeAskUserParams,
  normalizePresentPlanParams,
  type InteractiveQuestionRequest,
  type WorkbenchHostInvoker,
} from './workbench-tools.mjs';
import { createWorkbenchPlanExtension, getWorkbenchPlanToolNames } from './workbench-plan-extension.mjs';
import type { BuiltinSkillRegistry } from './skill-registry.mjs';
import {
  buildToolImageReference,
  createToolImageReferencesExtension,
  extractToolResultImages,
  parseToolImageReference,
  TOOL_IMAGE_PROTOCOL,
} from './tool-image-references.mjs';

type ContextRecord = {
  context_id: string;
  owner_id: string;
  profile: BuiltinAgentProfileId;
  active_session_id: string;
  cwd: string;
  session_files: Record<string, string>;
  legacy_sessions_imported?: boolean;
  skill_paths?: string[];
  appended_event_ids?: string[];
  updated_at: string;
};

type PersistedState = {
  schema_version: 1;
  contexts: ContextRecord[];
  runs: BuiltinAgentRunState[];
};

type PendingSteerEntry = {
  effectiveText: string;
  displayText: string;
  images?: ImageContent[];
};

type RunRuntimeSlot = {
  state: BuiltinAgentRunState;
  events: BuiltinAgentRunEvent[];
  waiters: Set<() => void>;
  abortController: AbortController;
  session?: AgentSession;
  supportsImageInput?: boolean;
  executionMode?: BuiltinAgentExecutionMode;
  workActiveToolNames?: string[];
  goalExtension?: GoalExtension;
  goalState?: BuiltinAgentGoalState | null;
  pendingSteers?: PendingSteerEntry[];
  earlySteers?: PendingSteerEntry[];
  pendingQuestion?: {
    question: BuiltinAgentPendingQuestion;
    resolve(answer: BuiltinAgentQuestionAnswer): void;
    reject(error: Error): void;
  };
  pendingWorkModeRequest?: {
    request: BuiltinAgentPendingWorkModeRequest;
    resolve(allowed: boolean): void;
    reject(error: Error): void;
  };
};

function buildPromptAttachmentsPayload(
  text: string,
  attachments: unknown[] | undefined,
  turnContextBlock: string,
): { effectiveText: string; promptImages: ImageContent[] } {
  const rawAttachments = Array.isArray(attachments) ? attachments : [];
  const promptImages: ImageContent[] = [];
  const textAttachmentBlocks: string[] = [];
  const localFileLines: string[] = [];
  const datasetMentionBlocks: string[] = [];
  const inlineImageDiskPaths: string[] = [];
  for (const rawItem of rawAttachments) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const item = rawItem as Partial<WorkbenchBuildAttachment>;
    if (
      item.kind === 'image' &&
      typeof item.data === 'string' &&
      item.data &&
      typeof item.mimeType === 'string' &&
      item.mimeType
    ) {
      promptImages.push({ type: 'image', data: item.data, mimeType: item.mimeType });
      if (typeof item.path === 'string' && item.path.trim()) {
        inlineImageDiskPaths.push(item.path.trim());
      }
    } else if (item.kind === 'text' && typeof item.content === 'string' && item.content) {
      const safeName = (typeof item.name === 'string' && item.name ? item.name : 'file').replace(/"/g, "'");
      const pathAttr =
        typeof item.path === 'string' && item.path ? ` path="${item.path.replace(/"/g, "'")}"` : '';
      textAttachmentBlocks.push(`<attached_file name="${safeName}"${pathAttr}>\n${item.content}\n</attached_file>`);
    } else if (item.kind === 'local_file' && typeof item.path === 'string' && item.path) {
      const safePath = item.path.replace(/"/g, "'");
      const safeName = (typeof item.name === 'string' && item.name ? item.name : 'file').replace(/"/g, "'");
      const safeMime = (
        typeof item.mimeType === 'string' && item.mimeType ? item.mimeType : 'application/octet-stream'
      ).replace(/"/g, "'");
      const safeSize = typeof item.size === 'number' ? item.size : 0;
      localFileLines.push(`- path="${safePath}" name="${safeName}" mime="${safeMime}" size=${safeSize}`);
    } else if (item.kind === 'dataset' && typeof item.datasetId === 'string' && item.datasetId) {
      const safeName = (typeof item.displayName === 'string' && item.displayName ? item.displayName : item.datasetId).replace(/"/g, "'");
      const cacheLabel = item.cachePolicy?.kind
        ? item.cachePolicy.kind === 'ttl' && item.cachePolicy.ttl_seconds
          ? `ttl(${item.cachePolicy.ttl_seconds}s)`
          : item.cachePolicy.kind
        : 'no_store';
      const fieldSummary =
        Array.isArray(item.fields) && item.fields.length
          ? item.fields
              .slice(0, 24)
              .map((f) => {
                const flags = [f.filterable ? 'filter' : '', f.sortable ? 'sort' : '', f.masked ? 'masked' : '']
                  .filter(Boolean)
                  .join(',');
                const enums = f.enum_values?.length ? ` enum=[${f.enum_values.slice(0, 6).join('|')}]` : '';
                return `${f.name} (${f.label}: ${f.type}${flags ? ` [${flags}]` : ''}${enums})`;
              })
              .join('; ')
          : '';
      const relationSummary =
        Array.isArray(item.relations) && item.relations.length
          ? item.relations
              .slice(0, 20)
              .map((r) => {
                const card = r.cardinality === 'one_to_many' ? '1:N' : r.cardinality === 'one_to_one' ? '1:1' : 'N:1';
                const tag = [card, r.label].filter(Boolean).join(' · ');
                return `${r.from_dataset_id}.${r.from_field} -> ${r.to_dataset_id}.${r.to_field}${tag ? ` (${tag})` : ''}`;
              })
              .join('; ')
          : '';
      datasetMentionBlocks.push(
        [
          `- dataset_id="${item.datasetId}" name="${safeName}" source="${item.sourceKind || 'enterprise'}" cache_policy="${cacheLabel}" operations=[${(item.operations ?? ['read']).join(',')}]`,
          ...(item.description ? [`  description: ${item.description}`] : []),
          ...(fieldSummary ? [`  fields: ${fieldSummary}`] : []),
          ...(relationSummary ? [`  relations: ${relationSummary}`] : []),
        ].join('\n'),
      );
    }
  }

  const attachmentSections: string[] = [];
  if (promptImages.length > 0) {
    const sourceNote = inlineImageDiskPaths.length
      ? ` Source path(s): ${inlineImageDiskPaths.join(', ')}.`
      : '';
    attachmentSections.push(
      `[Attached inline vision images: ${promptImages.length} image(s) already embedded directly in this message. Inspect them directly using vision — do NOT call workbench_list_local_file or workbench_read_local_file for them.${sourceNote}]`,
    );
  }
  if (textAttachmentBlocks.length) {
    attachmentSections.push(`[Attached reference files]\n${textAttachmentBlocks.join('\n\n')}`);
  }
  if (localFileLines.length) {
    attachmentSections.push(
      `[Attached local files — read directly from disk via workbench_list_local_file / workbench_read_local_file or local tools]\n${localFileLines.join('\n')}`,
    );
  }
  if (datasetMentionBlocks.length) {
    attachmentSections.push(
      `[Referenced live enterprise datasets — bind via useDatasetQuery, declare in meta.json datasets, and inspect samples with workbench_preview_dataset]\n${datasetMentionBlocks.join('\n')}`,
    );
  }
  if (turnContextBlock) {
    attachmentSections.push(turnContextBlock);
  }
  const effectiveText = attachmentSections.length ? `${text}\n\n${attachmentSections.join('\n\n')}` : text;
  return { effectiveText, promptImages };
}

function sanitizeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 96) || 'default';
}

function extractSummaryTitle(raw: string): string {
  const withoutAttachments = raw
    .replace(/^(?:<skill name="[^"]+" location="[^"]+">\n[\s\S]*?\n<\/skill>\n*)+/g, '')
    .replace(/<!--\s*motusai:selected-skills:[a-z0-9,-]+\s*-->\n*/g, '')
    .replace(
      /<!--\s*motusai:attachment-context:start\s*-->[\s\S]*?<!--\s*motusai:attachment-context:end\s*-->\n*/g,
      '',
    )
    .replace(/\n*<workbench_turn_state>[\s\S]*?<\/workbench_turn_state>\n*/g, '\n')
    .replace(/\n\n\[(Attached |Referenced ).*/s, '');
  const normalized = withoutAttachments.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  return normalized.length > 48 ? `${normalized.slice(0, 48)}…` : normalized;
}

function guessMimeType(filePath: string): string {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  if (ext === '.gif') return 'image/gif';
  if (ext === '.svg') return 'image/svg+xml';
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.json') return 'application/json';
  if (ext === '.md') return 'text/markdown; charset=utf-8';
  if (ext === '.txt' || ext === '.csv' || ext === '.log') return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

function extractMessageText(message: unknown): string {
  if (!message || typeof message !== 'object') return '';
  const record = message as { content?: unknown };
  if (typeof record.content === 'string') return record.content;
  if (Array.isArray(record.content)) {
    return record.content
      .map((part) => {
        if (!part || typeof part !== 'object') return '';
        const item = part as { type?: unknown; text?: unknown };
        return item.type === 'text' && typeof item.text === 'string' ? item.text : '';
      })
      .join('');
  }
  return '';
}

function extractMessageImages(message: unknown): Array<{ mime_type: string; data: string }> {
  if (!message || typeof message !== 'object') return [];
  const record = message as { content?: unknown };
  if (!Array.isArray(record.content)) return [];
  const images: Array<{ mime_type: string; data: string }> = [];
  for (const part of record.content) {
    if (!part || typeof part !== 'object') continue;
    const item = part as { type?: unknown; data?: unknown; mimeType?: unknown };
    if (
      item.type === 'image' &&
      typeof item.data === 'string' &&
      item.data &&
      typeof item.mimeType === 'string' &&
      item.mimeType
    ) {
      images.push({ mime_type: item.mimeType, data: item.data });
    }
  }
  return images;
}

function extractReasoningText(message: unknown): string {
  if (!message || typeof message !== 'object') return '';
  const record = message as { content?: unknown };
  if (!Array.isArray(record.content)) return '';
  return record.content
    .map((part) => {
      if (!part || typeof part !== 'object') return '';
      const item = part as { type?: unknown; thinking?: unknown; text?: unknown };
      if (item.type === 'thinking' && typeof item.thinking === 'string') return item.thinking;
      if (item.type === 'reasoning' && typeof item.text === 'string') return item.text;
      return '';
    })
    .filter(Boolean)
    .join('\n');
}

function extractToolCalls(
  message: unknown,
  skipMalformedAborted = false,
): Array<{ id: string; name: string; input?: unknown }> {
  if (!message || typeof message !== 'object') return [];
  const record = message as { content?: unknown };
  if (!Array.isArray(record.content)) return [];
  const calls: Array<{ id: string; name: string; input?: unknown }> = [];
  for (const part of record.content) {
    if (!part || typeof part !== 'object') continue;
    const item = part as {
      type?: unknown;
      id?: unknown;
      name?: unknown;
      arguments?: unknown;
      input?: unknown;
      argumentsError?: unknown;
    };
    if (item.type === 'toolCall' && typeof item.name === 'string') {
      if (skipMalformedAborted && typeof item.argumentsError === 'string' && item.argumentsError) {
        continue;
      }
      calls.push({
        id: typeof item.id === 'string' && item.id ? item.id : `call-${calls.length + 1}`,
        name: item.name,
        input: item.arguments ?? item.input,
      });
    }
  }
  return calls;
}

function messageCreatedIso(msg: unknown, fallbackTimestamp: string): string {
  if (msg && typeof msg === 'object') {
    const rawTs = (msg as { timestamp?: unknown }).timestamp;
    if (typeof rawTs === 'number' && Number.isFinite(rawTs) && rawTs > 0) {
      return new Date(rawTs).toISOString();
    }
  }
  return fallbackTimestamp;
}

function extractSessionMessages(
  sessionManager: SessionManager,
  latestRunId?: string,
): BuiltinAgentSessionMessage[] {
  const entries =
    typeof sessionManager.getBranch === 'function' ? sessionManager.getBranch() : sessionManager.getEntries();
  const messages: BuiltinAgentSessionMessage[] = [];
  let activeExecutionMode: BuiltinAgentExecutionMode | undefined;
  let activeRunId = '';
  let turnIndex = 0;
  let currentTurnId = '';
  let currentTurnRunId = '';

  for (const entry of entries) {
    if (entry.type === 'custom') {
      if (entry.customType === EXECUTION_MODE_TURN_ENTRY_TYPE && entry.data && typeof entry.data === 'object') {
        const data = entry.data as { execution_mode?: unknown; mode?: unknown; run_id?: unknown };
        const mode = data.execution_mode ?? data.mode;
        if (mode === 'chat' || mode === 'agent' || mode === 'goal') {
          activeExecutionMode = mode;
        }
        if (typeof data.run_id === 'string' && data.run_id) {
          activeRunId = data.run_id;
        }
      } else if (entry.customType === 'motusai.prompt-context.v1' && entry.data && typeof entry.data === 'object') {
        const data = entry.data as { execution_mode?: unknown; run_id?: unknown };
        if (
          data.execution_mode === 'chat' ||
          data.execution_mode === 'agent' ||
          data.execution_mode === 'goal'
        ) {
          activeExecutionMode = data.execution_mode;
        }
        if (typeof data.run_id === 'string' && data.run_id) {
          activeRunId = data.run_id;
        }
      } else if (
        entry.customType === EXECUTION_MODE_TRANSITION_ENTRY_TYPE &&
        entry.data &&
        typeof entry.data === 'object'
      ) {
        const data = entry.data as { execution_mode?: unknown; run_id?: unknown };
        if (data.execution_mode === 'agent') {
          activeExecutionMode = 'agent';
          if (typeof data.run_id === 'string' && data.run_id) {
            for (const item of messages) {
              if (item.run_id === data.run_id && (item.role === 'user' || item.role === 'assistant')) {
                item.execution_mode = 'agent';
              }
            }
          }
        }
      }
      continue;
    }
    if (entry.type !== 'message') continue;
    const msg = entry.message as {
      role?: unknown;
      stopReason?: unknown;
      errorMessage?: unknown;
      toolName?: unknown;
      toolCallId?: unknown;
      isError?: unknown;
    };
    if (msg.role === 'toolResult') {
      const toolCallId = typeof msg.toolCallId === 'string' ? msg.toolCallId : '';
      const rawContent = (msg as { content?: unknown }).content;
      const rawDetails = (msg as { details?: unknown }).details;
      const rawImages = toolCallId ? extractToolResultImages(rawContent) : [];
      const toolImages = rawImages.map((img, index) => ({
        data: img.data,
        mime_type: img.mimeType,
        uri: buildToolImageReference(toolCallId, index),
      }));
      const toolDetails =
        rawDetails && typeof rawDetails === 'object' && !Array.isArray(rawDetails)
          ? (rawDetails as Record<string, unknown>)
          : undefined;
      messages.push({
        id: entry.id,
        role: 'tool',
        text: extractMessageText(msg),
        created_at: messageCreatedIso(msg, entry.timestamp),
        ...(currentTurnId ? { turn_id: currentTurnId } : {}),
        ...(currentTurnRunId ? { run_id: currentTurnRunId } : {}),
        phase: 'progress',
        ...(typeof msg.toolName === 'string' ? { tool_name: msg.toolName } : {}),
        ...(toolCallId ? { tool_call_id: toolCallId } : {}),
        ...(typeof msg.isError === 'boolean' ? { tool_is_error: msg.isError } : {}),
        ...(toolImages.length ? { tool_images: toolImages } : {}),
        ...(toolDetails ? { tool_details: toolDetails } : {}),
      });
      continue;
    }
    if (msg.role !== 'user' && msg.role !== 'assistant' && msg.role !== 'system') continue;
    if (msg.role === 'user') {
      turnIndex += 1;
      currentTurnId = `turn-${turnIndex}`;
      currentTurnRunId = activeRunId;
    }
    const images = msg.role === 'user' ? extractMessageImages(msg) : [];
    const text = extractMessageText(msg);
    const reasoning = msg.role === 'assistant' ? extractReasoningText(msg) : '';
    const isAborted = msg.role === 'assistant' && msg.stopReason === 'aborted';
    const toolCalls = msg.role === 'assistant' ? extractToolCalls(msg, isAborted) : [];
    if (isAborted && !text.trim() && !reasoning.trim() && toolCalls.length === 0) {
      continue;
    }
    const createdAt = messageCreatedIso(msg, entry.timestamp);
    messages.push({
      id: entry.id,
      role: msg.role,
      text,
      created_at: createdAt,
      ...(currentTurnId && (msg.role === 'user' || msg.role === 'assistant') ? { turn_id: currentTurnId } : {}),
      ...(currentTurnRunId && (msg.role === 'user' || msg.role === 'assistant') ? { run_id: currentTurnRunId } : {}),
      ...(activeExecutionMode && (msg.role === 'user' || msg.role === 'assistant')
        ? { execution_mode: activeExecutionMode }
        : {}),
      ...(images.length ? { images } : {}),
      ...(msg.role === 'assistant'
        ? {
            completed_at: entry.timestamp,
            ...(typeof msg.stopReason === 'string' ? { stop_reason: msg.stopReason } : {}),
            ...(typeof msg.errorMessage === 'string' ? { error: msg.errorMessage } : {}),
            ...(reasoning ? { reasoning } : {}),
            ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
          }
        : {}),
    });
  }

  if (latestRunId && currentTurnId && !currentTurnRunId) {
    for (const item of messages) {
      if (item.turn_id === currentTurnId && !item.run_id) {
        item.run_id = latestRunId;
      }
    }
  }

  const finalAssistantIndexByTurn = new Map<string, number>();
  for (let i = 0; i < messages.length; i += 1) {
    const item = messages[i]!;
    if (item.role !== 'assistant' || !item.turn_id) continue;
    const hasPayload = Boolean(item.text.trim() || item.error || item.stop_reason === 'aborted');
    if (hasPayload && !item.tool_calls?.length) {
      finalAssistantIndexByTurn.set(item.turn_id, i);
    }
  }
  for (let i = 0; i < messages.length; i += 1) {
    const item = messages[i]!;
    if (item.role !== 'assistant') continue;
    if (item.turn_id) {
      item.phase = finalAssistantIndexByTurn.get(item.turn_id) === i ? 'final' : 'progress';
    } else {
      item.phase = item.tool_calls?.length ? 'progress' : 'final';
    }
  }

  return messages;
}

type ResumedQuestionRecord = {
  owner_id: string;
  context_id: string;
  session_id: string;
  tool_call_id: string;
  question: BuiltinAgentPendingQuestion;
};

function extractDanglingPendingQuestion(
  sessionManager: SessionManager,
  sessionId: string,
): { question: BuiltinAgentPendingQuestion; toolCallId: string } | null {
  const entries =
    typeof sessionManager.getBranch === 'function' ? sessionManager.getBranch() : sessionManager.getEntries();
  const answeredToolCallIds = new Set<string>();
  let lastNonToolResultEntry: (typeof entries)[number] | undefined;

  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i]!;
    if (entry.type !== 'message') continue;
    const msg = entry.message as { role?: unknown; toolCallId?: unknown };
    if (msg.role === 'toolResult') {
      if (typeof msg.toolCallId === 'string' && msg.toolCallId) {
        answeredToolCallIds.add(msg.toolCallId);
      }
      continue;
    }
    lastNonToolResultEntry = entry;
    break;
  }

  if (!lastNonToolResultEntry || lastNonToolResultEntry.type !== 'message') return null;
  const lastMsg = lastNonToolResultEntry.message as { role?: unknown; stopReason?: unknown };
  if (lastMsg.role !== 'assistant') return null;
  if (lastMsg.stopReason === 'error' || lastMsg.stopReason === 'aborted') return null;

  for (const call of extractToolCalls(lastMsg)) {
    if (answeredToolCallIds.has(call.id)) continue;
    if (call.name === 'ask_user') {
      const normalized = normalizeAskUserParams(call.input);
      if (!normalized) continue;
      return {
        toolCallId: call.id,
        question: {
          kind: 'questions',
          question_id: `resumed:${call.id}`,
          run_id: `resumed:${sessionId}:${call.id}`,
          tool_call_id: call.id,
          ...(normalized.title ? { title: normalized.title } : {}),
          questions: normalized.questions,
          created_at: lastNonToolResultEntry.timestamp || new Date().toISOString(),
        },
      };
    }
    if (call.name === 'present_plan') {
      const normalized = normalizePresentPlanParams(call.input);
      if (!normalized) continue;
      return {
        toolCallId: call.id,
        question: {
          kind: 'plan',
          question_id: `resumed:${call.id}`,
          run_id: `resumed:${sessionId}:${call.id}`,
          tool_call_id: call.id,
          title: normalized.title,
          ...(normalized.summary ? { plan_summary: normalized.summary } : {}),
          plan_markdown: normalized.plan_markdown,
          ...(normalized.steps ? { plan_steps: normalized.steps } : {}),
          questions: buildPresentPlanFallbackQuestions(),
          created_at: lastNonToolResultEntry.timestamp || new Date().toISOString(),
        },
      };
    }
  }
  return null;
}

export class BuiltinAgentSessionEngine {
  private readonly statePath: string;
  private readonly sessionsRoot: string;
  private readonly contexts = new Map<string, ContextRecord>();
  private readonly runs = new Map<string, RunRuntimeSlot>();
  private readonly resumedQuestions = new Map<string, ResumedQuestionRecord>();
  private readonly danglingAskCache = new Map<string, { mtimeMs: number; size: number; hasDangling: boolean }>();
  private readonly eventIds = new Map<string, string>();
  private readonly activeTitleControllers = new Set<AbortController>();
  private persistQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly dataPath: string,
    private readonly getConfig: () => BrainConfig,
    private readonly getModelRuntime: () => Promise<ModelRuntime>,
    private readonly memoryStore: BuiltinMemoryStore,
    private readonly skillRegistry: BuiltinSkillRegistry,
    private readonly onRunChanged: (ownerId: string, run: BuiltinAgentRunState) => void,
    private readonly listDynamicTools: () => Promise<DynamicAgentToolDescriptor[]> = async () => [],
    private readonly invokeDynamicTool?: DynamicAgentToolInvoker,
    private readonly invokeWorkbench?: WorkbenchHostInvoker,
    private readonly onRunEvent?: (
      ownerId: string,
      contextId: string,
      sessionId: string,
      runId: string,
      event: BuiltinAgentRunEvent,
    ) => void,
  ) {
    this.statePath = join(dataPath, 'builtin-sessions-state.json');
    this.sessionsRoot = join(dataPath, 'sessions');
  }

  async initialize(): Promise<void> {
    await mkdir(this.sessionsRoot, { recursive: true });
    try {
      const raw = await readFile(this.statePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      for (const context of parsed.contexts || []) {
        if (!context?.context_id || !context.owner_id) continue;
        this.contexts.set(this.contextKey(context.owner_id, context.context_id), context);
      }
      for (const run of parsed.runs || []) {
        if (!run?.run_id || !run.owner_id) continue;
        const normalized: BuiltinAgentRunState =
          run.status === 'running'
            ? {
                ...run,
                pending_question: undefined,
                status: 'failed',
                completed_at: new Date().toISOString(),
                error: 'Seed built-in agent restarted before the run completed.',
              }
            : { ...run, pending_question: undefined };
        this.runs.set(run.run_id, {
          state: normalized,
          events: [],
          waiters: new Set(),
          abortController: new AbortController(),
        });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  private contextKey(ownerId: string, contextId: string): string {
    return `${ownerId}\0${contextId}`;
  }

  private persist(): Promise<void> {
    const work = async () => {
      const payload: PersistedState = {
        schema_version: 1,
        contexts: [...this.contexts.values()],
        runs: [...this.runs.values()].slice(-200).map((slot) => slot.state),
      };
      await mkdir(this.dataPath, { recursive: true });
      const tmp = `${this.statePath}.${randomUUID()}.tmp`;
      await writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      await rename(tmp, this.statePath);
    };
    const next = this.persistQueue.then(work, work);
    this.persistQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private requireContext(ownerId: string, contextId: string): ContextRecord {
    const record = this.contexts.get(this.contextKey(ownerId, contextId));
    if (!record) {
      throw Object.assign(new Error(`Agent context not found: ${contextId}`), { code: 'agent_context_not_found' });
    }
    return record;
  }

  private sessionDirFor(record: ContextRecord): string {
    return join(this.sessionsRoot, sanitizeSegment(record.owner_id), sanitizeSegment(record.context_id));
  }

  private async importLegacyWorkspaceSessions(record: ContextRecord): Promise<boolean> {
    if (record.owner_id !== 'local.obsidian' || record.legacy_sessions_imported) {
      return false;
    }
    const contextSegment = sanitizeSegment(record.context_id);
    const candidateDirs = [
      join(this.dataPath, 'workspaces', contextSegment, 'sessions'),
      join(
        dirname(this.dataPath),
        'plugin-data',
        'com.motusai.seed.agent-harness',
        'workspaces',
        contextSegment,
        'sessions',
      ),
    ];
    const targetSessionDir = this.sessionDirFor(record);

    for (const legacyDir of candidateDirs) {
      let dirStat;
      try {
        dirStat = await lstat(legacyDir);
      } catch {
        continue;
      }
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue;

      let legacySessions: Awaited<ReturnType<typeof SessionManager.listAll>> = [];
      try {
        legacySessions = await SessionManager.listAll(legacyDir);
      } catch {
        continue;
      }

      for (const session of legacySessions) {
        if (!session?.id || !session?.path || record.session_files[session.id]) continue;
        let fileStat;
        try {
          fileStat = await lstat(session.path);
        } catch {
          continue;
        }
        if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue;

        await mkdir(targetSessionDir, { recursive: true });
        const dstPath = join(targetSessionDir, basename(session.path));
        try {
          await lstat(dstPath);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            await copyFile(session.path, dstPath);
          } else {
            throw error;
          }
        }
        record.session_files[session.id] = dstPath;
      }
    }

    record.legacy_sessions_imported = true;
    return true;
  }

  private async removeSessionFile(filePath?: string): Promise<void> {
    if (!filePath) return;
    await rm(filePath, { force: true }).catch(() => undefined);
  }

  private hasRunningRunForSession(ownerId: string, sessionId: string): boolean {
    for (const slot of this.runs.values()) {
      if (slot.state.owner_id === ownerId && slot.state.session_id === sessionId && slot.state.status === 'running') {
        return true;
      }
    }
    return false;
  }

  private clearResumedQuestionsForSession(ownerId: string, contextId: string, sessionId?: string): void {
    for (const [key, item] of this.resumedQuestions.entries()) {
      if (item.owner_id !== ownerId || item.context_id !== contextId) continue;
      if (sessionId && item.session_id !== sessionId) continue;
      this.resumedQuestions.delete(key);
    }
  }

  private clearFinishedRunsForContext(ownerId: string, contextId: string, sessionId?: string): void {
    for (const [runId, slot] of this.runs.entries()) {
      if (slot.state.owner_id !== ownerId || slot.state.context_id !== contextId) continue;
      if (sessionId && slot.state.session_id !== sessionId) continue;
      if (slot.state.status !== 'running') {
        this.runs.delete(runId);
      }
    }
  }

  private async inspectSessionMeta(
    record: ContextRecord,
    sessionId: string,
  ): Promise<{
    session_id: string;
    title: string;
    message_count: number;
    updated_at: string;
    is_running: boolean;
  } | null> {
    const filePath = record.session_files[sessionId];
    if (!filePath) return null;
    const isRunning = this.hasRunningRunForSession(record.owner_id, sessionId);
    let fileMtimeIso = '';
    try {
      const info = await lstat(filePath);
      if (!info.isFile()) return null;
      fileMtimeIso = info.mtime.toISOString();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return {
          session_id: sessionId,
          title: '',
          message_count: 0,
          updated_at: record.updated_at,
          is_running: isRunning,
        };
      }
      return null;
    }
    const sessionDir = this.sessionDirFor(record);
    try {
      const manager = SessionManager.open(filePath, sessionDir);
      const explicitName = typeof manager.getSessionName === 'function' ? manager.getSessionName()?.trim() : '';
      const entries = manager.getEntries();
      let messageCount = 0;
      let firstUserTitle = '';
      let updatedAt = '';
      for (const entry of entries) {
        if (entry.type !== 'message') continue;
        const msg = entry.message as { role?: unknown };
        if (msg.role !== 'user' && msg.role !== 'assistant' && msg.role !== 'system') continue;
        messageCount += 1;
        if (entry.timestamp) updatedAt = entry.timestamp;
        if (!firstUserTitle && msg.role === 'user') {
          const title = extractSummaryTitle(extractMessageText(msg));
          if (title) firstUserTitle = title;
        }
      }
      return {
        session_id: sessionId,
        title: explicitName || firstUserTitle,
        message_count: messageCount,
        updated_at: updatedAt || fileMtimeIso || record.updated_at,
        is_running: isRunning,
      };
    } catch {
      return null;
    }
  }

  private async pruneIdleSessions(record: ContextRecord, maxRetained = 20): Promise<boolean> {
    let changed = false;
    const retained: Array<{ session_id: string; updated_at: string }> = [];
    let activeHasMessages = false;

    for (const sid of Object.keys(record.session_files)) {
      const meta = await this.inspectSessionMeta(record, sid);
      if (sid === record.active_session_id) {
        if (meta && (meta.message_count > 0 || meta.is_running)) {
          activeHasMessages = true;
        }
        continue;
      }
      if (!meta || (meta.message_count === 0 && !meta.is_running)) {
        await this.removeSessionFile(record.session_files[sid]);
        delete record.session_files[sid];
        changed = true;
        continue;
      }
      if (!meta.is_running) {
        retained.push({ session_id: sid, updated_at: meta.updated_at });
      }
    }

    const keepNonActive = activeHasMessages ? Math.max(0, maxRetained - 1) : maxRetained;
    if (retained.length > keepNonActive) {
      retained.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
      for (const stale of retained.slice(keepNonActive)) {
        await this.removeSessionFile(record.session_files[stale.session_id]);
        delete record.session_files[stale.session_id];
        this.clearFinishedRunsForContext(record.owner_id, record.context_id, stale.session_id);
        changed = true;
      }
    }
    return changed;
  }

  private async openSessionManager(record: ContextRecord, sessionId: string): Promise<SessionManager> {
    const sessionDir = this.sessionDirFor(record);
    await mkdir(sessionDir, { recursive: true });
    const existingFile = record.session_files[sessionId];
    if (existingFile) {
      try {
        return SessionManager.open(existingFile, sessionDir);
      } catch {
        // Recreate cleanly if session file was removed externally.
      }
    }
    const manager = SessionManager.create(record.cwd, sessionDir);
    const sessionFile = manager.getSessionFile();
    if (sessionFile) {
      record.session_files[sessionId] = sessionFile;
      await this.persist();
    }
    return manager;
  }

  async openSession(input: {
    owner_id: string;
    profile: BuiltinAgentProfileId;
    context_id: string;
    session_id?: string;
    reset?: boolean;
    create_new?: boolean;
    purge_previous?: boolean;
    skill_paths?: string[];
    cwd?: string;
  }): Promise<{ context_id: string; session_id: string; profile: BuiltinAgentProfileId }> {
    const key = this.contextKey(input.owner_id, input.context_id);
    const existing = this.contexts.get(key);
    if (existing) {
      let legacyDirty = false;
      if (existing.owner_id === 'local.obsidian' && !existing.legacy_sessions_imported) {
        legacyDirty = await this.importLegacyWorkspaceSessions(existing);
      }
      if (input.create_new) {
        const nextSessionId = randomUUID();
        existing.active_session_id = nextSessionId;
        if (input.cwd) existing.cwd = input.cwd;
        if (input.skill_paths !== undefined) {
          existing.skill_paths = input.skill_paths.length ? [...input.skill_paths] : undefined;
        }
        existing.updated_at = new Date().toISOString();
        await this.openSessionManager(existing, nextSessionId);
        await this.persist();
        return { context_id: existing.context_id, session_id: nextSessionId, profile: existing.profile };
      }
      if (input.reset) {
        if (input.purge_previous) {
          for (const filePath of Object.values(existing.session_files)) {
            await this.removeSessionFile(filePath);
          }
          existing.session_files = {};
          this.clearFinishedRunsForContext(existing.owner_id, existing.context_id);
          const nextSessionId = randomUUID();
          existing.active_session_id = nextSessionId;
          if (input.cwd) existing.cwd = input.cwd;
          existing.skill_paths = input.skill_paths?.length ? [...input.skill_paths] : undefined;
          existing.updated_at = new Date().toISOString();
          await this.openSessionManager(existing, nextSessionId);
          await this.persist();
          return { context_id: existing.context_id, session_id: nextSessionId, profile: existing.profile };
        }

        const currentMeta = await this.inspectSessionMeta(existing, existing.active_session_id);
        const maxRetained = existing.owner_id === 'local.obsidian' ? 200 : 20;
        if (currentMeta && currentMeta.message_count === 0 && !currentMeta.is_running) {
          if (input.cwd) existing.cwd = input.cwd;
          existing.skill_paths = input.skill_paths?.length ? [...input.skill_paths] : undefined;
          existing.updated_at = new Date().toISOString();
          await this.openSessionManager(existing, existing.active_session_id);
          await this.pruneIdleSessions(existing, maxRetained);
          await this.persist();
          return {
            context_id: existing.context_id,
            session_id: existing.active_session_id,
            profile: existing.profile,
          };
        }

        const nextSessionId = randomUUID();
        existing.active_session_id = nextSessionId;
        if (input.cwd) existing.cwd = input.cwd;
        existing.skill_paths = input.skill_paths?.length ? [...input.skill_paths] : undefined;
        existing.updated_at = new Date().toISOString();
        await this.openSessionManager(existing, nextSessionId);
        await this.pruneIdleSessions(existing, maxRetained);
        await this.persist();
        return { context_id: existing.context_id, session_id: nextSessionId, profile: existing.profile };
      }

      if (input.session_id) {
        if (!existing.session_files[input.session_id]) {
          throw Object.assign(new Error(`Agent session not found: ${input.session_id}`), {
            code: 'agent_session_not_found',
          });
        }
        const prevSessionId = existing.active_session_id;
        existing.active_session_id = input.session_id;
        if (input.cwd && input.cwd !== existing.cwd) existing.cwd = input.cwd;
        if (input.skill_paths !== undefined) {
          existing.skill_paths = input.skill_paths.length ? [...input.skill_paths] : undefined;
        }
        if (prevSessionId && prevSessionId !== input.session_id) {
          const prevMeta = await this.inspectSessionMeta(existing, prevSessionId);
          if (!prevMeta || (prevMeta.message_count === 0 && !prevMeta.is_running)) {
            await this.removeSessionFile(existing.session_files[prevSessionId]);
            delete existing.session_files[prevSessionId];
          }
        }
        existing.updated_at = new Date().toISOString();
        await this.openSessionManager(existing, existing.active_session_id);
        await this.persist();
        return {
          context_id: existing.context_id,
          session_id: existing.active_session_id,
          profile: existing.profile,
        };
      }

      let dirty = legacyDirty;
      if (input.cwd && input.cwd !== existing.cwd) {
        existing.cwd = input.cwd;
        dirty = true;
      }
      if (input.skill_paths !== undefined) {
        existing.skill_paths = input.skill_paths.length ? [...input.skill_paths] : undefined;
        dirty = true;
      }
      if (dirty) {
        existing.updated_at = new Date().toISOString();
        await this.persist();
      }
      return {
        context_id: existing.context_id,
        session_id: existing.active_session_id,
        profile: existing.profile,
      };
    }
    const record: ContextRecord = {
      context_id: input.context_id,
      owner_id: input.owner_id,
      profile: input.profile,
      active_session_id: '',
      cwd: input.cwd || this.dataPath,
      session_files: {},
      ...(input.skill_paths?.length ? { skill_paths: [...input.skill_paths] } : {}),
      appended_event_ids: [],
      updated_at: new Date().toISOString(),
    };
    this.contexts.set(key, record);
    await this.importLegacyWorkspaceSessions(record);

    const importedIds = Object.keys(record.session_files);
    if (importedIds.length > 0) {
      const candidates: Array<{ session_id: string; message_count: number; updated_ms: number }> = [];
      for (const importedId of importedIds) {
        const meta = await this.inspectSessionMeta(record, importedId);
        if (!meta) continue;
        candidates.push({
          session_id: importedId,
          message_count: meta.message_count,
          updated_ms: Date.parse(meta.updated_at || '') || 0,
        });
      }
      candidates.sort((a, b) => {
        const nonEmptyDiff = Number(b.message_count > 0) - Number(a.message_count > 0);
        if (nonEmptyDiff !== 0) return nonEmptyDiff;
        return b.updated_ms - a.updated_ms;
      });
      record.active_session_id = candidates[0]?.session_id || randomUUID();
    } else {
      record.active_session_id = randomUUID();
    }

    await this.openSessionManager(record, record.active_session_id);
    await this.persist();
    return { context_id: record.context_id, session_id: record.active_session_id, profile: record.profile };
  }

  async listSessions(input: {
    owner_id: string;
    context_id: string;
    limit?: number;
    include_empty?: boolean;
  }): Promise<{
    context_id: string;
    active_session_id: string;
    sessions: BuiltinAgentSessionSummary[];
  }> {
    const record = this.contexts.get(this.contextKey(input.owner_id, input.context_id));
    if (!record) {
      return { context_id: input.context_id, active_session_id: '', sessions: [] };
    }
    if (record.owner_id === 'local.obsidian' && !record.legacy_sessions_imported) {
      if (await this.importLegacyWorkspaceSessions(record)) {
        await this.persist();
      }
    }
    const maxRetained = record.owner_id === 'local.obsidian' ? 200 : 20;
    const pruned = await this.pruneIdleSessions(record, maxRetained);
    if (pruned) await this.persist();

    const summaries: BuiltinAgentSessionSummary[] = [];
    for (const sessionId of Object.keys(record.session_files)) {
      const meta = await this.inspectSessionMeta(record, sessionId);
      if (!meta) continue;
      if (!input.include_empty && meta.message_count === 0 && !meta.is_running) continue;
      summaries.push({
        session_id: meta.session_id,
        title: meta.title,
        message_count: meta.message_count,
        updated_at: meta.updated_at,
        is_active: sessionId === record.active_session_id,
        ...(meta.is_running ? { is_running: true } : {}),
      });
    }
    summaries.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
    const maxItems =
      typeof input.limit === 'number' && input.limit > 0
        ? Math.min(input.limit, 200)
        : input.include_empty
          ? 200
          : 20;
    return {
      context_id: record.context_id,
      active_session_id: record.active_session_id,
      sessions: summaries.slice(0, maxItems),
    };
  }

  async renameSession(input: {
    owner_id: string;
    context_id: string;
    session_id: string;
    title: string;
  }): Promise<{ session_id: string; title: string }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    if (!record.session_files[input.session_id]) {
      throw Object.assign(new Error(`Agent session not found: ${input.session_id}`), {
        code: 'agent_session_not_found',
      });
    }
    const normalizedTitle = input.title.replace(/\s+/g, ' ').trim();
    if (!normalizedTitle || normalizedTitle.length > 120) {
      throw Object.assign(new Error('Conversation title must contain 1–120 characters.'), {
        code: 'invalid_request',
      });
    }
    const manager = await this.openSessionManager(record, input.session_id);
    manager.appendSessionInfo(normalizedTitle);
    record.updated_at = new Date().toISOString();
    await this.persist();
    return { session_id: input.session_id, title: normalizedTitle };
  }

  async searchSessions(input: {
    owner_id: string;
    context_id: string;
    query: string;
  }): Promise<{
    results: Array<{
      id: string;
      title: string;
      modified_at: string;
      message_count: number;
      snippet: string;
    }>;
  }> {
    const record = this.contexts.get(this.contextKey(input.owner_id, input.context_id));
    const normalizedQuery = input.query.trim().toLocaleLowerCase();
    if (!record || !normalizedQuery) {
      return { results: [] };
    }
    const sessionDir = this.sessionDirFor(record);
    const matches: Array<{
      id: string;
      title: string;
      modified_at: string;
      message_count: number;
      snippet: string;
    }> = [];
    for (const sessionId of Object.keys(record.session_files)) {
      const meta = await this.inspectSessionMeta(record, sessionId);
      if (!meta) continue;
      const titleLower = meta.title.toLocaleLowerCase();
      let snippet = '';
      if (titleLower.includes(normalizedQuery)) {
        snippet = meta.title;
      } else {
        const filePath = record.session_files[sessionId];
        if (!filePath) continue;
        try {
          const manager = SessionManager.open(filePath, sessionDir);
          for (const msg of extractSessionMessages(manager)) {
            if (msg.role !== 'user' && msg.role !== 'assistant') continue;
            const lowerText = msg.text.toLocaleLowerCase();
            const idx = lowerText.indexOf(normalizedQuery);
            if (idx >= 0) {
              const start = Math.max(0, idx - 32);
              const end = Math.min(msg.text.length, idx + normalizedQuery.length + 64);
              snippet = msg.text.slice(start, end).replace(/\s+/g, ' ').trim();
              break;
            }
          }
        } catch {
          continue;
        }
      }
      if (!snippet) continue;
      matches.push({
        id: sessionId,
        title: meta.title,
        modified_at: meta.updated_at,
        message_count: meta.message_count,
        snippet,
      });
    }
    matches.sort((a, b) => Date.parse(b.modified_at) - Date.parse(a.modified_at));
    return { results: matches };
  }

  async deleteSession(input: {
    owner_id: string;
    context_id: string;
    session_id: string;
  }): Promise<{ deleted: boolean; active_session_id: string }> {
    const record = this.contexts.get(this.contextKey(input.owner_id, input.context_id));
    if (!record) return { deleted: false, active_session_id: '' };
    if (this.hasRunningRunForSession(input.owner_id, input.session_id)) {
      throw Object.assign(new Error('Cannot delete a session while a run is still active.'), {
        code: 'session_busy',
      });
    }
    const filePath = record.session_files[input.session_id];
    if (!filePath && record.active_session_id !== input.session_id) {
      return { deleted: false, active_session_id: record.active_session_id };
    }
    await this.removeSessionFile(filePath);
    delete record.session_files[input.session_id];
    this.clearFinishedRunsForContext(input.owner_id, input.context_id, input.session_id);
    this.clearResumedQuestionsForSession(input.owner_id, input.context_id, input.session_id);

    if (record.active_session_id === input.session_id) {
      const candidates: Array<{ session_id: string; updated_at: string }> = [];
      for (const sid of Object.keys(record.session_files)) {
        const meta = await this.inspectSessionMeta(record, sid);
        if (meta && (meta.message_count > 0 || meta.is_running)) {
          candidates.push({ session_id: sid, updated_at: meta.updated_at });
        }
      }
      candidates.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
      if (candidates[0]) {
        record.active_session_id = candidates[0].session_id;
      } else {
        const freshId = randomUUID();
        record.active_session_id = freshId;
        await this.openSessionManager(record, freshId);
      }
    }

    record.updated_at = new Date().toISOString();
    await this.persist();
    return { deleted: true, active_session_id: record.active_session_id };
  }

  async getSession(input: {
    owner_id: string;
    context_id: string;
    session_id?: string;
  }): Promise<{
    context_id: string;
    session_id: string;
    messages: BuiltinAgentSessionMessage[];
    run?: BuiltinAgentRunState;
    pending_question?: BuiltinAgentPendingQuestion;
    goal?: BuiltinAgentGoalState | null;
    execution_mode_transition?: BuiltinAgentExecutionModeTransition | null;
  }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    const sessionId = input.session_id || record.active_session_id;
    const manager = await this.openSessionManager(record, sessionId);
    const activeSlot = [...this.runs.values()]
      .filter((slot) => slot.state.owner_id === input.owner_id && slot.state.session_id === sessionId)
      .at(-1);
    const activeRun = activeSlot?.state;
    let resumedPendingQuestion: BuiltinAgentPendingQuestion | undefined;
    if (activeRun?.status !== 'running') {
      const dangling = extractDanglingPendingQuestion(manager, sessionId);
      this.clearResumedQuestionsForSession(input.owner_id, record.context_id, sessionId);
      if (dangling) {
        this.resumedQuestions.set(dangling.question.run_id, {
          owner_id: input.owner_id,
          context_id: record.context_id,
          session_id: sessionId,
          tool_call_id: dangling.toolCallId,
          question: dangling.question,
        });
        resumedPendingQuestion = dangling.question;
      }
    }
    let goal: BuiltinAgentGoalState | null = null;
    if (activeRun?.status === 'running' && activeSlot?.goalState !== undefined) {
      goal = activeSlot.goalState ? structuredClone(activeSlot.goalState) : null;
    } else {
      const persistedGoal = extractLatestGoalState(manager);
      goal =
        persistedGoal?.status === 'running'
          ? { ...persistedGoal, status: 'paused', reason: 'interrupted' }
          : persistedGoal;
    }
    const executionModeTransition = extractLatestExecutionModeTransition(manager);
    return {
      context_id: record.context_id,
      session_id: sessionId,
      messages: extractSessionMessages(manager, activeRun?.run_id),
      ...(activeRun ? { run: activeRun } : {}),
      ...(resumedPendingQuestion ? { pending_question: resumedPendingQuestion } : {}),
      goal,
      execution_mode_transition: executionModeTransition,
    };
  }

  async listPendingQuestionContexts(input: {
    owner_id: string;
    profile?: BuiltinAgentProfileId;
  }): Promise<{ context_ids: string[] }> {
    const contextIds: string[] = [];
    for (const record of this.contexts.values()) {
      if (record.owner_id !== input.owner_id) continue;
      if (input.profile && record.profile !== input.profile) continue;
      const sessionId = record.active_session_id;
      if (!sessionId) continue;

      const activeRun = Array.from(this.runs.values())
        .filter(
          (slot) =>
            slot.state.owner_id === input.owner_id &&
            slot.state.context_id === record.context_id &&
            slot.state.session_id === sessionId,
        )
        .at(-1)?.state;
      if (activeRun?.status === 'running') {
        if (activeRun.pending_question) {
          contextIds.push(record.context_id);
        }
        continue;
      }

      const sessionFile = record.session_files[sessionId];
      if (!sessionFile) continue;
      let fileStats;
      try {
        fileStats = await stat(sessionFile);
      } catch {
        continue;
      }
      const cached = this.danglingAskCache.get(sessionFile);
      if (cached && cached.mtimeMs === fileStats.mtimeMs && cached.size === fileStats.size) {
        if (cached.hasDangling) {
          contextIds.push(record.context_id);
        }
        continue;
      }

      try {
        const manager = SessionManager.open(sessionFile, dirname(sessionFile));
        const hasDangling = Boolean(extractDanglingPendingQuestion(manager, sessionId));
        this.danglingAskCache.set(sessionFile, {
          mtimeMs: fileStats.mtimeMs,
          size: fileStats.size,
          hasDangling,
        });
        if (hasDangling) {
          contextIds.push(record.context_id);
        }
      } catch {
        // Ignore unreadable or corrupt session files when scanning snapshots.
      }
    }
    return { context_ids: contextIds };
  }

  async resetSession(input: {
    owner_id: string;
    context_id: string;
    cwd?: string;
  }): Promise<{ context_id: string; session_id: string }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    this.clearResumedQuestionsForSession(input.owner_id, record.context_id);
    const sessionId = randomUUID();
    record.active_session_id = sessionId;
    if (input.cwd) record.cwd = input.cwd;
    record.updated_at = new Date().toISOString();
    await this.openSessionManager(record, sessionId);
    await this.persist();
    return { context_id: record.context_id, session_id: sessionId };
  }

  async readSessionResource(input: {
    owner_id: string;
    context_id: string;
    session_id: string;
    uri: string;
  }): Promise<{ data: string; mime_type: string; size: number; name: string }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    const rawUri = input.uri.trim();
    if (!rawUri || rawUri.includes('\0')) {
      throw Object.assign(new Error('Invalid session resource URI.'), { code: 'invalid_resource_uri' });
    }
    if (rawUri.startsWith(`${TOOL_IMAGE_PROTOCOL}:`)) {
      const ref = parseToolImageReference(rawUri);
      if (!ref) {
        throw Object.assign(new Error('Invalid tool image reference URI.'), { code: 'invalid_resource_uri' });
      }
      const sessionFile = record.session_files[input.session_id];
      const activeSlot = Array.from(this.runs.values())
        .filter(
          (slot) =>
            slot.state.owner_id === input.owner_id &&
            slot.state.context_id === input.context_id &&
            slot.state.session_id === input.session_id,
        )
        .at(-1);
      if (!sessionFile && !activeSlot?.session) {
        throw Object.assign(new Error(`Agent session not found: ${input.session_id}`), {
          code: 'agent_session_not_found',
        });
      }

      const findInMessages = (messages: readonly unknown[]) => {
        for (let i = messages.length - 1; i >= 0; i -= 1) {
          const msg = messages[i] as { role?: unknown; toolCallId?: unknown; content?: unknown } | undefined;
          if (!msg || typeof msg !== 'object') continue;
          if (msg.role === 'toolResult' && msg.toolCallId === ref.toolCallId) {
            const images = extractToolResultImages(msg.content);
            return images[ref.imageIndex];
          }
        }
        return undefined;
      };

      let match = activeSlot?.session?.messages ? findInMessages(activeSlot.session.messages) : undefined;
      if (!match && sessionFile) {
        const manager = SessionManager.open(sessionFile, dirname(sessionFile));
        const entries = typeof manager.getBranch === 'function' ? manager.getBranch() : manager.getEntries();
        const branchMessages = entries.flatMap((entry) =>
          entry.type === 'message' ? [entry.message as unknown] : [],
        );
        match = findInMessages(branchMessages);
      }

      if (!match) {
        throw Object.assign(new Error('Tool image is unavailable in this session.'), {
          code: 'resource_not_found',
        });
      }

      const size = Buffer.byteLength(match.data, 'base64');
      if (size > 25 * 1024 * 1024) {
        throw Object.assign(new Error('Tool image exceeds 25 MiB limit.'), {
          code: 'resource_unavailable',
        });
      }
      const ext =
        match.mimeType === 'image/jpeg'
          ? 'jpg'
          : match.mimeType === 'image/gif'
            ? 'gif'
            : match.mimeType === 'image/webp'
              ? 'webp'
              : 'png';
      return {
        data: match.data,
        mime_type: match.mimeType,
        size,
        name: `tool-image-${ref.imageIndex + 1}.${ext}`,
      };
    }

    const rootPath = await realpath(record.cwd);
    const candidate = isAbsolute(rawUri) ? resolve(rawUri) : resolve(rootPath, rawUri);
    const targetPath = await realpath(candidate);
    const rel = relative(rootPath, targetPath);
    if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
      throw Object.assign(new Error('Resource path is outside the session workspace.'), { code: 'resource_forbidden' });
    }
    const info = await lstat(targetPath);
    if (!info.isFile() || info.size > 16 * 1024 * 1024) {
      throw Object.assign(new Error('Session resource is unavailable or exceeds 16 MiB.'), {
        code: 'resource_unavailable',
      });
    }
    const buffer = await readFile(targetPath);
    return {
      data: buffer.toString('base64'),
      mime_type: guessMimeType(targetPath),
      size: buffer.byteLength,
      name: basename(targetPath),
    };
  }

  async deleteContext(input: { owner_id: string; context_id: string }): Promise<{ deleted: boolean }> {
    const key = this.contextKey(input.owner_id, input.context_id);
    const existing = this.contexts.get(key);
    const existed = this.contexts.delete(key);
    this.clearFinishedRunsForContext(input.owner_id, input.context_id);
    this.clearResumedQuestionsForSession(input.owner_id, input.context_id);
    const sessionDir = existing
      ? this.sessionDirFor(existing)
      : join(this.sessionsRoot, sanitizeSegment(input.owner_id), sanitizeSegment(input.context_id));
    await rm(sessionDir, { recursive: true, force: true }).catch(() => undefined);
    if (existed) await this.persist();
    return { deleted: existed };
  }

  async appendEvent(input: {
    owner_id: string;
    context_id: string;
    session_id: string;
    event_id?: string;
    role?: 'user' | 'assistant' | 'system';
    text: string;
  }): Promise<{ appended: true }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    if (input.event_id) {
      record.appended_event_ids = record.appended_event_ids ?? [];
      if (record.appended_event_ids.includes(input.event_id)) return { appended: true };
      record.appended_event_ids.push(input.event_id);
      if (record.appended_event_ids.length > 256) record.appended_event_ids.shift();
      await this.persist();
    }
    const manager = await this.openSessionManager(record, input.session_id);
    const role = input.role === 'assistant' ? 'assistant' : 'user';
    manager.appendMessage({
      role,
      content: [{ type: 'text', text: input.text }],
      timestamp: Date.now(),
    } as Parameters<SessionManager['appendMessage']>[0]);
    return { appended: true };
  }

  private pushRunEvent(
    slot: RunRuntimeSlot,
    type: BuiltinAgentRunEvent['type'],
    payload: Record<string, unknown>,
  ) {
    const event: BuiltinAgentRunEvent = {
      cursor: slot.events.length + 1,
      run_id: slot.state.run_id,
      session_id: slot.state.session_id,
      type,
      created_at: new Date().toISOString(),
      payload,
    };
    slot.events.push(event);
    this.onRunEvent?.(slot.state.owner_id, slot.state.context_id, slot.state.session_id, slot.state.run_id, event);
    for (const wake of slot.waiters) wake();
    slot.waiters.clear();
  }

  private resolveModelSelection(
    modelRuntime: ModelRuntime,
    requestedModelId?: string,
    profileId?: BuiltinAgentProfileId,
  ): { model: Model<Api>; profileId: string } {
    const config = this.getConfig();
    const shouldUseDualVirtual =
      profileId === 'workbench-build' &&
      config.dual_model_routing?.enabled === true &&
      (requestedModelId === DUAL_MODEL_VIRTUAL_PROFILE_ID ||
        !requestedModelId ||
        requestedModelId === config.default_model_profile_id);
    if (shouldUseDualVirtual) {
      const virtualModel = modelRuntime.getModel(DUAL_MODEL_VIRTUAL_PROVIDER, DUAL_MODEL_VIRTUAL_MODEL_ID);
      if (virtualModel) {
        return { model: virtualModel, profileId: DUAL_MODEL_VIRTUAL_PROFILE_ID };
      }
    }

    const profile = requestedModelId
      ? config.model_profiles.find((item) => item.id === requestedModelId || item.model === requestedModelId)
      : resolveDefaultProfile(config);
    if (!profile || !isModelProfileConfigured(profile)) {
      throw Object.assign(new Error('No configured AI model is available. Configure a model in Seed Settings.'), {
        code: 'model_not_configured',
      });
    }
    const model = resolveBuiltinModel(modelRuntime, profile);
    if (!model) {
      throw Object.assign(new Error(`Unable to resolve model "${profile.model}" for provider "${profile.provider}".`), {
        code: 'model_capabilities_unavailable',
      });
    }
    return { model, profileId: profile.id };
  }

  private async prepareSessionRun(
    record: ContextRecord,
    input: {
      owner_id: string;
      profile: BuiltinAgentProfileId;
      session_id: string;
      model?: string;
      thinking?: string;
      skill_ids?: string[];
      event_id?: string;
      tool_policy?: BuiltinAgentToolPolicy;
      execution_mode?: BuiltinAgentExecutionMode;
      goal?: BuiltinAgentGoalRequest;
      build_mode?: WorkbenchBuildMode;
      question_mode?: BuiltinAgentQuestionMode;
      append_system_prompt?: string;
      cwd?: string;
      promptImagesCount?: number;
    },
  ): Promise<{
    slot: RunRuntimeSlot;
    modelRuntime: ModelRuntime;
    model: Model<Api>;
    cwd: string;
    staticSystemPrompt: string;
    appendPrompts: string[];
    turnContextBlock: string;
    customTools: ToolDefinition[];
    initialActiveToolNames?: string[];
    buildMode: WorkbenchBuildMode;
  }> {
    const modelRuntime = await this.getModelRuntime();
    const { model } = this.resolveModelSelection(modelRuntime, input.model, input.profile);
    const supportsImageInput = Array.isArray(model.input) && model.input.includes('image');
    if ((input.promptImagesCount ?? 0) > 0 && !supportsImageInput) {
      throw Object.assign(
        new Error(
          `当前所选模型「${model.name || model.id}」不支持图片多模态输入，请切换支持视觉的模型，或移除图片附件后重试。`,
        ),
        { code: 'model_image_input_unsupported' },
      );
    }

    const selectedSkills = [
      ...(await this.skillRegistry.selectByIds(input.skill_ids ?? [])),
      ...(await this.skillRegistry.loadFromPaths(record.skill_paths ?? [])),
    ];
    const policy = getProfilePolicy(input.profile);
    const effectiveToolPolicy = resolveEffectiveToolPolicy(input.profile, input.tool_policy);

    const extractWorkbenchAppId = (contextId: string): string => {
      for (const prefix of ['workbench-build:', 'workbench-copilot:', 'workbench:']) {
        if (contextId.startsWith(prefix)) {
          const rest = contextId.slice(prefix.length).trim();
          return rest && rest !== 'global' ? rest : '';
        }
      }
      return '';
    };

    const cwd = input.cwd || record.cwd;
    const isInteractiveChatUpgrade =
      input.profile === 'general' &&
      input.execution_mode === 'chat' &&
      input.question_mode !== 'conversation';
    let chatAllowedToolNames: Set<string> | null = null;
    let customTools: ToolDefinition[] = [];
    let workbenchContextBlock = '';
    let turnContextBlock = '';
    if (input.profile === 'workbench-build' && this.invokeWorkbench) {
      const targetAppId = extractWorkbenchAppId(record.context_id);
      customTools = buildWorkbenchBuildTools(this.invokeWorkbench, {
        supportsImageInput,
        ...(targetAppId ? { appId: targetAppId } : {}),
      });
      try {
        const inspection = (await this.invokeWorkbench({
          type: 'app.inspect',
          ...(targetAppId ? { appId: targetAppId, files: ['meta.json', 'AGENTS.md'] } : {}),
          includeCatalog: true,
          includeUiCatalog: true,
        })) as Parameters<typeof formatWorkbenchStaticContext>[0];
        workbenchContextBlock = formatWorkbenchStaticContext(inspection);
        turnContextBlock = formatWorkbenchTurnState(inspection, 'build');
      } catch {
        // Proceed with tools even if workbench has not been initialized yet.
        if (targetAppId) {
          workbenchContextBlock = `Active Target App ID: ${targetAppId}`;
        }
      }
    } else if (input.profile === 'workbench-copilot' && this.invokeWorkbench) {
      const targetAppId = extractWorkbenchAppId(record.context_id);
      customTools = buildWorkbenchCopilotTools(this.invokeWorkbench, {
        supportsImageInput,
        ...(targetAppId ? { appId: targetAppId } : {}),
      });
      try {
        const [inspection, copilotState] = await Promise.all([
          this.invokeWorkbench({
            type: 'app.inspect',
            ...(targetAppId ? { appId: targetAppId, files: ['meta.json', 'AGENTS.md'] } : {}),
            includeCatalog: true,
            includeUiCatalog: false,
          }) as Promise<{
            manifest?: { activeAppId?: string; apps?: Array<{ id: string; name: string }> };
            app?: { appId: string; files?: Record<string, string>; ddl?: string[] } | null;
            dataCatalogMd?: string;
          }>,
          targetAppId
            ? (this.invokeWorkbench({ type: 'copilot.state.get', appId: targetAppId }).catch(() => null) as Promise<{
                actions?: Array<{ name: string; description: string; parameters?: Record<string, unknown> }>;
                context?: Record<string, unknown>;
              } | null>)
            : Promise.resolve(null),
        ]);
        const copilotInput = {
          ...(targetAppId ? { appId: targetAppId } : {}),
          ...inspection,
          copilotState,
        };
        workbenchContextBlock = formatWorkbenchCopilotStaticContext(copilotInput);
        turnContextBlock = formatWorkbenchTurnState(copilotInput, 'copilot');
      } catch {
        if (targetAppId) {
          workbenchContextBlock = `Active Target App ID: ${targetAppId}`;
        }
      }
    } else if (isInteractiveChatUpgrade && this.invokeDynamicTool) {
      const descriptors = await this.listDynamicTools();
      customTools = buildSeedAgentTools(descriptors, 'default', this.invokeDynamicTool, {
        supportsImageInput,
        cwd,
      });
      chatAllowedToolNames = new Set(filterToolsByPolicy(descriptors, 'chat').map(resolveToolName));
    } else if (effectiveToolPolicy !== 'none' && this.invokeDynamicTool) {
      const descriptors = await this.listDynamicTools();
      customTools = buildSeedAgentTools(descriptors, effectiveToolPolicy, this.invokeDynamicTool, {
        supportsImageInput,
        cwd,
      });
    }

    if (
      (input.profile === 'workbench-build' || input.profile === 'workbench-copilot') &&
      effectiveToolPolicy !== 'none' &&
      this.invokeDynamicTool
    ) {
      const descriptors = await this.listDynamicTools();
      const dynamicTools = buildSeedAgentTools(
        filterWorkbenchDynamicTools(descriptors),
        effectiveToolPolicy,
        this.invokeDynamicTool,
        {
          supportsImageInput,
          cwd,
        },
      );
      const existingNames = new Set(customTools.map((tool) => tool.name));
      for (const tool of dynamicTools) {
        if (!existingNames.has(tool.name)) {
          customTools.push(tool);
          existingNames.add(tool.name);
        }
      }
    }

    const runId = randomUUID();
    const state: BuiltinAgentRunState = {
      run_id: runId,
      context_id: record.context_id,
      session_id: input.session_id,
      owner_id: input.owner_id,
      profile: input.profile,
      status: 'running',
      started_at: new Date().toISOString(),
      ...(input.event_id ? { event_id: input.event_id } : {}),
      ...(input.execution_mode ? { execution_mode: input.execution_mode } : {}),
    };
    const slot: RunRuntimeSlot = {
      state,
      events: [],
      waiters: new Set(),
      abortController: new AbortController(),
      ...(input.execution_mode ? { executionMode: input.execution_mode } : {}),
    };
    const buildMode: WorkbenchBuildMode =
      input.profile === 'workbench-build' && input.build_mode === 'plan'
        ? 'plan'
        : 'direct';
    if (input.profile === 'workbench-build') {
      customTools.push(buildWorkbenchUpdateStepsTool());
    }
    if (
      policy.allowInteractiveQuestions &&
      input.question_mode !== 'conversation' &&
      (input.profile === 'workbench-build' || input.profile === 'workbench-copilot' || input.profile === 'general')
    ) {
      customTools.push(
        buildInteractiveQuestionTool((request, signal) => this.requestRunQuestion(slot, request, signal)),
      );
      if (input.profile === 'workbench-build' && buildMode !== 'direct') {
        customTools.push(
          buildPresentPlanTool((request, signal) => this.requestRunQuestion(slot, request, signal)),
        );
      }
    }
    if (input.goal) {
      const goalExtension = new GoalExtension((goalState) => {
        slot.goalState = goalState;
        slot.state = { ...slot.state, goal: goalState };
        this.pushRunEvent(slot, 'goal.changed', { goal: goalState });
        this.onRunChanged(slot.state.owner_id, { ...slot.state });
      });
      slot.goalExtension = goalExtension;
      customTools.push(goalExtension.tool);
    }
    let initialActiveToolNames: string[] | undefined;
    if (isInteractiveChatUpgrade) {
      customTools.push(
        buildWorkModeRequestTool((toolCallId, reason, signal) =>
          this.requestRunWorkMode(slot, toolCallId, reason, signal),
        ),
      );
      const chatSet = chatAllowedToolNames ?? new Set<string>();
      initialActiveToolNames = customTools
        .map((tool) => tool.name)
        .filter((name) => chatSet.has(name) || name === 'ask_user' || name === WORK_MODE_REQUEST_TOOL_NAME);
      slot.workActiveToolNames = customTools
        .map((tool) => tool.name)
        .filter((name) => name !== WORK_MODE_REQUEST_TOOL_NAME);
    }
    this.runs.set(runId, slot);
    if (input.event_id) {
      this.eventIds.set(`${input.owner_id}\0${record.context_id}\0${input.event_id}`, runId);
    }
    this.pushRunEvent(slot, 'run.started', {
      profile: input.profile,
      tool_count: initialActiveToolNames ? initialActiveToolNames.length : customTools.length,
    });
    this.onRunChanged(input.owner_id, { ...state });
    void this.persist();

    const appendPrompts: string[] = [];
    if (policy.allowMemoryRead && effectiveToolPolicy !== 'none') {
      const memoryBlock = this.memoryStore.formatForSystemPrompt();
      if (memoryBlock) appendPrompts.push(memoryBlock);
    }
    if (selectedSkills.length) {
      appendPrompts.push(selectedSkills.map((skill) => `## Skill: ${skill.name}\n${skill.content}`).join('\n\n'));
    }
    if (workbenchContextBlock) {
      appendPrompts.push(workbenchContextBlock);
    }
    if (isInteractiveChatUpgrade) {
      appendPrompts.push(CHAT_MODE_UPGRADE_GUIDANCE);
    }
    if (input.append_system_prompt?.trim()) {
      appendPrompts.push(input.append_system_prompt.trim());
    }

    return {
      slot,
      modelRuntime,
      model,
      cwd,
      staticSystemPrompt: policy.systemPromptPrefix,
      appendPrompts,
      turnContextBlock,
      customTools,
      ...(initialActiveToolNames ? { initialActiveToolNames } : {}),
      buildMode,
    };
  }

  async submitMessage(input: {
    owner_id: string;
    profile: BuiltinAgentProfileId;
    context_id: string;
    session_id: string;
    text: string;
    model?: string;
    thinking?: string;
    skill_ids?: string[];
    attachments?: WorkbenchBuildAttachment[] | unknown[];
    event_id?: string;
    tool_policy?: BuiltinAgentToolPolicy;
    execution_mode?: BuiltinAgentExecutionMode;
    goal?: BuiltinAgentGoalRequest;
    build_mode?: WorkbenchBuildMode;
    question_mode?: BuiltinAgentQuestionMode;
    append_system_prompt?: string;
    cwd?: string;
  }): Promise<{ run_id: string; session_id: string; status: BuiltinAgentRunState['status'] }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    if (input.event_id) {
      const idempotencyKey = `${input.owner_id}\0${input.context_id}\0${input.event_id}`;
      const existingRunId = this.eventIds.get(idempotencyKey);
      const existingSlot = existingRunId ? this.runs.get(existingRunId) : undefined;
      if (existingSlot) {
        return {
          run_id: existingSlot.state.run_id,
          session_id: existingSlot.state.session_id,
          status: existingSlot.state.status,
        };
      }
    }

    if (input.goal || input.execution_mode) {
      const manager = await this.openSessionManager(record, input.session_id);
      const existingGoal = extractLatestGoalState(manager);
      if (!input.goal && existingGoal && !['completed', 'cancelled'].includes(existingGoal.status)) {
        throw Object.assign(new Error('Resume or cancel the current Goal before changing execution mode.'), {
          code: 'invalid_request',
        });
      }
      if (input.goal?.kind === 'start') {
        if (existingGoal && !['completed', 'cancelled'].includes(existingGoal.status)) {
          throw Object.assign(new Error('Resume or cancel the current Goal before starting another.'), {
            code: 'invalid_request',
          });
        }
        if (!input.text.trim() || input.text.length > 20_000) {
          throw Object.assign(new Error('Goal objective must contain 1–20000 characters.'), {
            code: 'invalid_request',
          });
        }
      } else if (input.goal?.kind === 'resume') {
        if (!existingGoal || !['paused', 'blocked'].includes(existingGoal.status)) {
          throw Object.assign(new Error('No paused Goal is available to resume.'), {
            code: 'invalid_request',
          });
        }
      }
    }

    const rawAttachments = Array.isArray(input.attachments) ? input.attachments : [];
    const previewPayload = buildPromptAttachmentsPayload(input.text, rawAttachments, '');

    const prepared = await this.prepareSessionRun(record, {
      owner_id: input.owner_id,
      profile: input.profile,
      session_id: input.session_id,
      model: input.model,
      thinking: input.thinking,
      skill_ids: input.skill_ids,
      event_id: input.event_id,
      tool_policy: input.tool_policy,
      execution_mode: input.execution_mode,
      goal: input.goal,
      build_mode: input.build_mode,
      question_mode: input.question_mode,
      append_system_prompt: input.append_system_prompt,
      cwd: input.cwd,
      promptImagesCount: previewPayload.promptImages.length,
    });

    const { effectiveText, promptImages } = buildPromptAttachmentsPayload(
      input.text,
      rawAttachments,
      prepared.turnContextBlock,
    );

    const attachmentNames = rawAttachments
      .map((item) =>
        item && typeof item === 'object' && 'name' in item && typeof item.name === 'string'
          ? item.name.trim()
          : '',
      )
      .filter(Boolean);

    void this.executeRun(record, prepared.slot, {
      mode: 'prompt',
      modelRuntime: prepared.modelRuntime,
      model: prepared.model,
      cwd: prepared.cwd,
      text: effectiveText,
      rawUserText: input.text,
      attachmentNames,
      images: promptImages.length ? promptImages : undefined,
      thinkingLevel: input.thinking as ThinkingLevel | undefined,
      staticSystemPrompt: prepared.staticSystemPrompt,
      appendSystemPrompt: prepared.appendPrompts,
      customTools: prepared.customTools,
      initialActiveToolNames: prepared.initialActiveToolNames,
      executionMode: input.execution_mode,
      goal: input.goal,
      goalObjective: input.text,
      buildMode: prepared.buildMode,
    });

    return {
      run_id: prepared.slot.state.run_id,
      session_id: input.session_id,
      status: 'running',
    };
  }

  private async executeRun(
    record: ContextRecord,
    slot: RunRuntimeSlot,
    params: {
      mode: 'prompt' | 'continue';
      modelRuntime: ModelRuntime;
      model: Model<Api>;
      cwd: string;
      text: string;
      rawUserText?: string;
      attachmentNames?: string[];
      images?: ImageContent[];
      thinkingLevel?: ThinkingLevel;
      staticSystemPrompt: string;
      appendSystemPrompt: string[];
      customTools: ToolDefinition[];
      initialActiveToolNames?: string[];
      executionMode?: BuiltinAgentExecutionMode;
      goal?: BuiltinAgentGoalRequest;
      goalObjective?: string;
      buildMode?: WorkbenchBuildMode;
    },
  ): Promise<void> {
    let unsubscribe: (() => void) | undefined;
    let titleExtension: ConversationTitleExtension | null = null;
    try {
      const sessionManager = await this.openSessionManager(record, slot.state.session_id);
      const settingsManager = SettingsManager.inMemory();
      const buildMode = params.buildMode ?? 'direct';
      const allToolNames = params.customTools.map((tool) => tool.name);
      slot.supportsImageInput = Array.isArray(params.model.input) && params.model.input.includes('image');
      titleExtension =
        record.profile === 'general' && params.mode === 'prompt'
          ? new ConversationTitleExtension({
              onTitleChanged: (_runId, title) => {
                this.pushRunEvent(slot, 'session.title_changed', { title });
              },
              persistFinalTitle: async ({ fallbackTitle, title, entry }) => {
                if (!record.session_files[slot.state.session_id]) return false;
                try {
                  const mgr = await this.openSessionManager(record, slot.state.session_id);
                  if (title && mgr.getSessionName()?.trim() === fallbackTitle) {
                    mgr.appendSessionInfo(title);
                    mgr.appendCustomEntry(conversationTitleEntryType, entry as ConversationTitleEntry);
                    return true;
                  }
                  if (!title) {
                    mgr.appendCustomEntry(conversationTitleEntryType, entry as ConversationTitleEntry);
                  }
                } catch {
                  // Ignore late persistence errors if session was deleted.
                }
                return false;
              },
              trackController: (controller) => {
                this.activeTitleControllers.add(controller);
                return () => {
                  this.activeTitleControllers.delete(controller);
                };
              },
            })
          : null;
      const resourceLoader = new DefaultResourceLoader({
        cwd: params.cwd,
        agentDir: join(this.dataPath, 'pi-agent'),
        settingsManager,
        extensionFactories: [
          createToolImageReferencesExtension({
            supportsImageInput: () => slot.supportsImageInput !== false,
          }),
          createWorkbenchPlanExtension({ mode: buildMode, allToolNames }),
          ...(titleExtension ? [titleExtension.factory(params.modelRuntime)] : []),
          ...(slot.goalExtension ? [slot.goalExtension.factory] : []),
        ],
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
        systemPrompt: params.staticSystemPrompt,
        appendSystemPrompt: params.appendSystemPrompt,
      });
      await resourceLoader.reload();

      const { session } = await createAgentSession({
        cwd: params.cwd,
        agentDir: join(this.dataPath, 'pi-agent'),
        modelRuntime: params.modelRuntime,
        model: params.model,
        ...(params.thinkingLevel ? { thinkingLevel: params.thinkingLevel } : {}),
        noTools: params.customTools.length ? 'builtin' : 'all',
        ...(params.customTools.length ? { customTools: params.customTools } : {}),
        resourceLoader,
        sessionManager,
        settingsManager,
      });

      await session.bindExtensions({});
      titleExtension?.begin(slot.state.run_id, params.rawUserText ?? params.text, params.attachmentNames ?? []);

      if (buildMode !== 'direct') {
        session.setActiveToolsByName(getWorkbenchPlanToolNames(allToolNames));
      } else if (params.initialActiveToolNames) {
        session.setActiveToolsByName(params.initialActiveToolNames);
      }

      if (params.mode === 'prompt' || params.executionMode) {
        sessionManager.appendCustomEntry(EXECUTION_MODE_TURN_ENTRY_TYPE, {
          run_id: slot.state.run_id,
          ...(params.executionMode ? { execution_mode: params.executionMode } : {}),
        });
      }
      if (slot.goalExtension && params.goal) {
        if (params.goal.kind === 'start') {
          slot.goalExtension.start(params.goalObjective ?? params.text);
        } else {
          slot.goalExtension.resume();
        }
      }

      slot.session = session;
      slot.supportsImageInput = Array.isArray(params.model.input) && params.model.input.includes('image');
      let initialPromptConsumed = params.mode !== 'prompt';

      const onAbort = () => {
        void session.abort().catch(() => undefined);
      };
      slot.abortController.signal.addEventListener('abort', onAbort, { once: true });

      const toolDeltaBuffers = new Map<
        number,
        { id: string; name: string; buffer: string; lastFlush: number }
      >();
      const flushToolDelta = (contentIndex?: number) => {
        const targets = contentIndex !== undefined
          ? (toolDeltaBuffers.has(contentIndex) ? [[contentIndex, toolDeltaBuffers.get(contentIndex)!] as const] : [])
          : [...toolDeltaBuffers.entries()];
        for (const [idx, entry] of targets) {
          if (entry.buffer) {
            this.pushRunEvent(slot, 'tool.delta', {
              tool_call_id: entry.id,
              tool_name: entry.name,
              delta: entry.buffer,
            });
            entry.buffer = '';
            entry.lastFlush = Date.now();
          }
          if (contentIndex === undefined) toolDeltaBuffers.delete(idx);
        }
      };

      unsubscribe = session.subscribe((event: AgentSessionEvent) => {
        if (event.type === 'agent_start') {
          if (slot.earlySteers?.length) {
            const early = slot.earlySteers.splice(0, slot.earlySteers.length);
            for (const entry of early) {
              void session
                .steer(entry.effectiveText, entry.images?.length ? entry.images : undefined)
                .catch(() => undefined);
            }
          }
        } else if (event.type === 'queue_update') {
          const sanitizedSteering = event.steering.map((raw) => {
            const match = slot.pendingSteers?.find((entry) => entry.effectiveText === raw);
            if (match) return match.displayText;
            return raw.replace(/\n\n\[(Attached |Referenced )[\s\S]*$/s, '').trim();
          });
          this.pushRunEvent(slot, 'queue.updated', {
            steering: sanitizedSteering,
            follow_up: [...event.followUp],
          });
        } else if (event.type === 'message_start' && event.message.role === 'user') {
          if (!initialPromptConsumed) {
            initialPromptConsumed = true;
          } else if (slot.pendingSteers?.length) {
            const deliveredText = extractMessageText(event.message);
            const matchIdx = slot.pendingSteers.findIndex((entry) => entry.effectiveText === deliveredText);
            const matched = slot.pendingSteers.splice(matchIdx >= 0 ? matchIdx : 0, 1)[0];
            if (matched) {
              this.pushRunEvent(slot, 'steering.delivered', { text: matched.displayText });
            }
          }
        } else if (event.type === 'message_start' && event.message.role === 'assistant') {
          this.pushRunEvent(slot, 'assistant.started', {});
        } else if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') {
          this.pushRunEvent(slot, 'assistant.delta', { delta: event.assistantMessageEvent.delta });
        } else if (event.type === 'message_update' && event.assistantMessageEvent.type === 'thinking_delta') {
          this.pushRunEvent(slot, 'assistant.reasoning', { delta: event.assistantMessageEvent.delta });
        } else if (event.type === 'message_update' && event.assistantMessageEvent.type === 'toolcall_delta') {
          const idx = event.assistantMessageEvent.contentIndex;
          const block = event.assistantMessageEvent.partial?.content?.[idx] as
            | { type?: string; id?: string; name?: string }
            | undefined;
          const toolName = typeof block?.name === 'string' ? block.name : '';
          const toolCallId = typeof block?.id === 'string' ? block.id : `tc-${idx}`;
          const delta = event.assistantMessageEvent.delta || '';
          if (toolName && delta) {
            let entry = toolDeltaBuffers.get(idx);
            if (!entry) {
              entry = { id: toolCallId, name: toolName, buffer: '', lastFlush: 0 };
              toolDeltaBuffers.set(idx, entry);
            }
            entry.buffer += delta;
            const now = Date.now();
            if (entry.buffer.length >= 220 || now - entry.lastFlush >= 180) {
              flushToolDelta(idx);
            }
          }
        } else if (event.type === 'message_update' && event.assistantMessageEvent.type === 'toolcall_end') {
          flushToolDelta(event.assistantMessageEvent.contentIndex);
          toolDeltaBuffers.delete(event.assistantMessageEvent.contentIndex);
        } else if (event.type === 'message_end' && event.message.role === 'assistant') {
          flushToolDelta();
          const msgMeta = event.message as { timestamp?: unknown; stopReason?: unknown; errorMessage?: unknown };
          const createdAt =
            typeof msgMeta.timestamp === 'number' && Number.isFinite(msgMeta.timestamp)
              ? new Date(msgMeta.timestamp).toISOString()
              : new Date().toISOString();
          const completedAt = new Date().toISOString();
          this.pushRunEvent(slot, 'assistant.message', {
            text: extractMessageText(event.message),
            created_at: createdAt,
            completed_at: completedAt,
            ...(slot.executionMode ? { execution_mode: slot.executionMode } : {}),
            ...(typeof msgMeta.stopReason === 'string' ? { stop_reason: msgMeta.stopReason } : {}),
            ...(typeof msgMeta.errorMessage === 'string' ? { error: msgMeta.errorMessage } : {}),
          });
        } else if (event.type === 'tool_execution_start') {
          flushToolDelta();
          this.pushRunEvent(slot, 'tool.started', {
            tool_call_id: event.toolCallId,
            tool_name: event.toolName,
            input: (event as { args?: unknown }).args ?? {},
          });
        } else if (event.type === 'tool_execution_end') {
          const rawResult = (event as { result?: unknown }).result;
          const outputText = extractMessageText(rawResult);
          let parsedOutput: unknown = outputText;
          if (outputText) {
            try {
              parsedOutput = JSON.parse(outputText);
            } catch {
              parsedOutput = outputText;
            }
          } else if (rawResult && typeof rawResult === 'object' && 'details' in rawResult) {
            parsedOutput = (rawResult as { details?: unknown }).details;
          }
          const rawContent = rawResult && typeof rawResult === 'object' ? (rawResult as { content?: unknown }).content : undefined;
          const rawDetails = rawResult && typeof rawResult === 'object' ? (rawResult as { details?: unknown }).details : undefined;
          const rawImages = event.toolCallId ? extractToolResultImages(rawContent) : [];
          const images = rawImages.map((img, index) => ({
            data: img.data,
            mime_type: img.mimeType,
            uri: buildToolImageReference(event.toolCallId, index),
          }));
          const details =
            rawDetails && typeof rawDetails === 'object' && !Array.isArray(rawDetails)
              ? (rawDetails as Record<string, unknown>)
              : undefined;
          this.pushRunEvent(slot, 'tool.completed', {
            tool_call_id: event.toolCallId,
            tool_name: event.toolName,
            is_error: event.isError,
            output: parsedOutput,
            result_text: outputText,
            ...(images.length ? { images } : {}),
            ...(details ? { details } : {}),
          });
        }
      });

      if (params.mode === 'continue') {
        await session.agent.continue();
      } else {
        await session.prompt(params.text, params.images?.length ? { images: params.images } : undefined);
      }
      slot.abortController.signal.removeEventListener('abort', onAbort);

      if (slot.abortController.signal.aborted) {
        slot.goalExtension?.pause('user_paused');
        slot.state = { ...slot.state, status: 'cancelled', completed_at: new Date().toISOString() };
        this.pushRunEvent(slot, 'run.cancelled', {});
      } else {
        const lastAssistant = extractSessionMessages(sessionManager, slot.state.run_id)
          .filter((msg) => msg.role === 'assistant')
          .at(-1);
        if (lastAssistant?.stop_reason === 'error' || lastAssistant?.error) {
          slot.goalExtension?.pause('model_error');
          const errText = lastAssistant.error || 'Model request failed.';
          slot.state = { ...slot.state, status: 'failed', completed_at: new Date().toISOString(), error: errText };
          this.pushRunEvent(slot, 'run.failed', { error: errText });
        } else {
          const summary = lastAssistant?.text?.trim() ? lastAssistant.text.trim().slice(0, 600) : undefined;
          slot.state = {
            ...slot.state,
            status: 'completed',
            completed_at: new Date().toISOString(),
            ...(summary ? { summary } : {}),
          };
          this.pushRunEvent(slot, 'run.completed', {});
        }
      }
      session.dispose();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (slot.abortController.signal.aborted) {
        slot.goalExtension?.pause('user_paused');
        slot.state = { ...slot.state, status: 'cancelled', completed_at: new Date().toISOString() };
        this.pushRunEvent(slot, 'run.cancelled', {});
      } else {
        slot.goalExtension?.pause('model_error');
        slot.state = { ...slot.state, status: 'failed', completed_at: new Date().toISOString(), error: message };
        this.pushRunEvent(slot, 'run.failed', { error: message });
      }
    } finally {
      titleExtension?.detach();
      slot.session = undefined;
      slot.pendingSteers = undefined;
      slot.earlySteers = undefined;
      unsubscribe?.();
      if (slot.pendingQuestion) {
        const pending = slot.pendingQuestion;
        slot.pendingQuestion = undefined;
        slot.state = { ...slot.state, pending_question: undefined };
        pending.reject(new Error('Agent run ended before question was answered.'));
      }
      if (slot.pendingWorkModeRequest) {
        const pending = slot.pendingWorkModeRequest;
        slot.pendingWorkModeRequest = undefined;
        slot.state = { ...slot.state, pending_work_mode_request: undefined };
        pending.reject(new Error('Agent run ended before work mode request was answered.'));
      }
      this.onRunChanged(slot.state.owner_id, { ...slot.state });
      for (const wake of slot.waiters) wake();
      slot.waiters.clear();
      void this.persist();
    }
  }

  getRun(ownerId: string, runId: string): BuiltinAgentRunState {
    const slot = this.runs.get(runId);
    if (!slot || slot.state.owner_id !== ownerId) {
      throw Object.assign(new Error(`Agent run not found: ${runId}`), { code: 'agent_run_not_found' });
    }
    return { ...slot.state };
  }

  async steerRun(input: {
    owner_id: string;
    run_id: string;
    text: string;
    attachments?: unknown[];
  }): Promise<{ ok: true; queued: boolean }> {
    const slot = this.runs.get(input.run_id);
    if (!slot || slot.state.owner_id !== input.owner_id) {
      throw Object.assign(new Error(`Agent run not found: ${input.run_id}`), { code: 'agent_run_not_found' });
    }
    if (slot.state.status !== 'running' || slot.abortController.signal.aborted) {
      throw Object.assign(new Error(`Agent run is not active: ${input.run_id}`), { code: 'agent_run_not_running' });
    }
    const { effectiveText, promptImages } = buildPromptAttachmentsPayload(input.text, input.attachments, '');
    if (promptImages.length > 0 && slot.supportsImageInput === false) {
      throw Object.assign(
        new Error('当前所选模型不支持图片多模态输入，请切换支持视觉的模型，或移除图片附件后重试。'),
        { code: 'model_image_input_unsupported' },
      );
    }

    const entry: PendingSteerEntry = {
      effectiveText,
      displayText: input.text.trim(),
      ...(promptImages.length ? { images: promptImages } : {}),
    };
    slot.pendingSteers ??= [];
    slot.pendingSteers.push(entry);

    if (slot.session?.isStreaming) {
      await slot.session.steer(effectiveText, promptImages.length ? promptImages : undefined);
    } else {
      slot.earlySteers ??= [];
      slot.earlySteers.push(entry);
      this.pushRunEvent(slot, 'queue.updated', {
        steering: slot.pendingSteers.map((item) => item.displayText),
        follow_up: [],
      });
    }
    return { ok: true, queued: true };
  }

  async waitForRun(
    ownerId: string,
    runId: string,
    timeoutMs = 180_000,
    signal?: AbortSignal,
  ): Promise<BuiltinAgentRunState> {
    signal?.throwIfAborted();
    const slot = this.runs.get(runId);
    if (!slot || slot.state.owner_id !== ownerId) {
      throw Object.assign(new Error(`Agent run not found: ${runId}`), { code: 'agent_run_not_found' });
    }
    if (slot.state.status !== 'running') return { ...slot.state };

    const boundedTimeout = Math.min(10 * 60_000, Math.max(50, timeoutMs));
    const deadline = Date.now() + boundedTimeout;
    while (slot.state.status === 'running') {
      signal?.throwIfAborted();
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw Object.assign(new Error(`Timed out waiting for Agent run: ${runId}`), { code: 'agent_run_wait_timeout' });
      }
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          cleanup();
          reject(signal?.reason || new Error('Wait aborted.'));
        };
        const wake = () => {
          cleanup();
          resolve();
        };
        const timer = setTimeout(() => {
          cleanup();
          resolve();
        }, Math.min(remaining, 15_000));
        const cleanup = () => {
          clearTimeout(timer);
          slot.waiters.delete(wake);
          signal?.removeEventListener('abort', onAbort);
        };
        slot.waiters.add(wake);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    return { ...slot.state };
  }

  async readRunEvents(input: {
    owner_id: string;
    run_id: string;
    after?: number;
    wait_ms?: number;
  }): Promise<{ run: BuiltinAgentRunState; events: BuiltinAgentRunEvent[]; next_cursor: number }> {
    const slot = this.runs.get(input.run_id);
    if (!slot || slot.state.owner_id !== input.owner_id) {
      throw Object.assign(new Error(`Agent run not found: ${input.run_id}`), { code: 'agent_run_not_found' });
    }
    const after = Math.max(0, input.after ?? 0);
    let events = slot.events.filter((event) => event.cursor > after);
    if (!events.length && slot.state.status === 'running' && (input.wait_ms ?? 0) > 0) {
      const waitMs = Math.min(30_000, Math.max(50, input.wait_ms!));
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          slot.waiters.delete(wake);
          resolve();
        }, waitMs);
        const wake = () => {
          clearTimeout(timer);
          resolve();
        };
        slot.waiters.add(wake);
      });
      events = slot.events.filter((event) => event.cursor > after);
    }
    const nextCursor = events.at(-1)?.cursor ?? after;
    return { run: { ...slot.state }, events, next_cursor: nextCursor };
  }

  private requestRunQuestion(
    slot: RunRuntimeSlot,
    request: InteractiveQuestionRequest,
    signal?: AbortSignal,
  ): Promise<BuiltinAgentQuestionAnswer> {
    if (slot.abortController.signal.aborted || signal?.aborted) {
      return Promise.reject(new Error('Agent run cancelled.'));
    }
    if (slot.pendingQuestion) {
      return Promise.reject(new Error('Another interactive question is already pending for this run.'));
    }

    const question: BuiltinAgentPendingQuestion = {
      question_id: randomUUID(),
      run_id: slot.state.run_id,
      ...(request.kind ? { kind: request.kind } : {}),
      ...(request.toolCallId ? { tool_call_id: request.toolCallId } : {}),
      ...(request.title ? { title: request.title } : {}),
      ...(request.plan_summary ? { plan_summary: request.plan_summary } : {}),
      ...(request.plan_markdown ? { plan_markdown: request.plan_markdown } : {}),
      ...(request.plan_steps?.length ? { plan_steps: request.plan_steps } : {}),
      questions: request.questions,
      created_at: new Date().toISOString(),
    };

    return new Promise<BuiltinAgentQuestionAnswer>((resolve, reject) => {
      const cleanup = () => {
        slot.abortController.signal.removeEventListener('abort', onAbort);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        if (slot.pendingQuestion?.question.question_id === question.question_id) {
          slot.pendingQuestion = undefined;
          slot.state = { ...slot.state, pending_question: undefined };
          this.onRunChanged(slot.state.owner_id, { ...slot.state });
          for (const wake of slot.waiters) wake();
        }
        reject(new Error('Agent run cancelled.'));
      };

      slot.pendingQuestion = {
        question,
        resolve: (answer) => {
          cleanup();
          resolve(answer);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
      };
      slot.abortController.signal.addEventListener('abort', onAbort, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });

      slot.state = { ...slot.state, pending_question: question };
      this.pushRunEvent(slot, 'question.asked', { question });
      this.onRunChanged(slot.state.owner_id, { ...slot.state });
      for (const wake of slot.waiters) wake();
    });
  }

  private findResumedQuestion(
    ownerId: string,
    runId: string,
    questionId?: string,
  ): ResumedQuestionRecord | undefined {
    const direct = this.resumedQuestions.get(runId);
    if (direct && direct.owner_id === ownerId && (!questionId || direct.question.question_id === questionId)) {
      return direct;
    }
    if (!questionId) return undefined;
    for (const item of this.resumedQuestions.values()) {
      if (item.owner_id === ownerId && item.question.question_id === questionId) {
        return item;
      }
    }
    return undefined;
  }

  async answerRunQuestion(input: {
    owner_id: string;
    run_id: string;
    question_id: string;
    answers: BuiltinAgentQuestionResponseItem[];
    skipped?: boolean;
    model?: string;
    thinking?: string;
  }): Promise<{ ok: true; resumed_run_id?: string }> {
    const slot = this.runs.get(input.run_id);
    if (slot) {
      if (slot.state.owner_id !== input.owner_id) {
        throw Object.assign(new Error(`Agent run not found: ${input.run_id}`), { code: 'agent_run_not_found' });
      }
      if (slot.state.status !== 'running' || slot.pendingQuestion?.question.question_id !== input.question_id) {
        throw Object.assign(new Error(`Pending question not found: ${input.question_id}`), {
          code: 'agent_question_not_found',
        });
      }
      const pending = slot.pendingQuestion;
      slot.pendingQuestion = undefined;
      slot.state = { ...slot.state, pending_question: undefined };
      this.pushRunEvent(slot, 'question.answered', {
        question_id: input.question_id,
        answers: input.answers,
        skipped: Boolean(input.skipped),
      });
      this.onRunChanged(slot.state.owner_id, { ...slot.state });
      for (const wake of slot.waiters) wake();
      pending.resolve({
        question_id: input.question_id,
        answers: input.answers,
        ...(input.skipped ? { skipped: true } : {}),
      });
      return { ok: true };
    }

    const resumed = this.findResumedQuestion(input.owner_id, input.run_id, input.question_id);
    if (!resumed) {
      throw Object.assign(new Error(`Pending question not found: ${input.question_id}`), {
        code: 'agent_question_not_found',
      });
    }
    const record = this.requireContext(resumed.owner_id, resumed.context_id);
    if (this.hasRunningRunForSession(resumed.owner_id, resumed.session_id)) {
      throw Object.assign(new Error('Agent session already has an active run.'), { code: 'session_busy' });
    }

    const sessionManager = await this.openSessionManager(record, resumed.session_id);
    const stillDangling = extractDanglingPendingQuestion(sessionManager, resumed.session_id);
    this.clearResumedQuestionsForSession(resumed.owner_id, resumed.context_id, resumed.session_id);
    if (!stillDangling || stillDangling.toolCallId !== resumed.tool_call_id) {
      throw Object.assign(new Error(`Pending question not found: ${input.question_id}`), {
        code: 'agent_question_not_found',
      });
    }

    const isPlanDecision = resumed.question.kind === 'plan';
    const rawAnswer: BuiltinAgentQuestionAnswer = {
      question_id: input.question_id,
      answers: input.answers,
      ...(input.skipped ? { skipped: true } : {}),
    };
    const payload = isPlanDecision
      ? formatPresentPlanToolPayload(rawAnswer)
      : formatAskUserToolPayload(rawAnswer);
    const toolResultMsg: ToolResultMessage = {
      role: 'toolResult',
      toolCallId: resumed.tool_call_id,
      toolName: isPlanDecision ? 'present_plan' : 'ask_user',
      content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
      details: payload,
      isError: false,
      timestamp: Date.now(),
    };
    sessionManager.appendMessage(toolResultMsg);

    const sessionCtx = sessionManager.buildSessionContext();
    let modelIdToUse = input.model;
    if (!modelIdToUse && sessionCtx.model) {
      if (
        sessionCtx.model.provider === DUAL_MODEL_VIRTUAL_PROVIDER &&
        sessionCtx.model.modelId === DUAL_MODEL_VIRTUAL_MODEL_ID
      ) {
        modelIdToUse = DUAL_MODEL_VIRTUAL_PROFILE_ID;
      } else {
        const config = this.getConfig();
        const matchedProfile = config.model_profiles.find(
          (item) =>
            isModelProfileConfigured(item) &&
            item.provider === sessionCtx.model?.provider &&
            item.model === sessionCtx.model?.modelId,
        );
        modelIdToUse = matchedProfile?.id;
      }
    }
    const thinkingToUse =
      input.thinking || (sessionCtx.thinkingLevel && sessionCtx.thinkingLevel !== 'off' ? sessionCtx.thinkingLevel : undefined);
    const resumeBuildMode: WorkbenchBuildMode | undefined =
      isPlanDecision && payload.status === 'revise' ? 'plan' : undefined;

    const prepared = await this.prepareSessionRun(record, {
      owner_id: resumed.owner_id,
      profile: record.profile,
      session_id: resumed.session_id,
      model: modelIdToUse,
      thinking: thinkingToUse,
      ...(resumeBuildMode ? { build_mode: resumeBuildMode } : {}),
      cwd: record.cwd,
    });

    void this.executeRun(record, prepared.slot, {
      mode: 'continue',
      modelRuntime: prepared.modelRuntime,
      model: prepared.model,
      cwd: prepared.cwd,
      text: '',
      thinkingLevel: thinkingToUse as ThinkingLevel | undefined,
      staticSystemPrompt: prepared.staticSystemPrompt,
      appendSystemPrompt: prepared.appendPrompts,
      customTools: prepared.customTools,
      buildMode: prepared.buildMode,
    });

    return { ok: true, resumed_run_id: prepared.slot.state.run_id };
  }

  private requestRunWorkMode(
    slot: RunRuntimeSlot,
    toolCallId: string,
    reason: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (slot.abortController.signal.aborted || signal?.aborted) {
      return Promise.reject(new Error('Agent run cancelled.'));
    }
    if (slot.pendingWorkModeRequest) {
      return Promise.reject(new Error('Another work mode request is already pending for this run.'));
    }
    const request: BuiltinAgentPendingWorkModeRequest = {
      id: toolCallId,
      reason,
      run_id: slot.state.run_id,
      created_at: new Date().toISOString(),
    };
    return new Promise<boolean>((resolve, reject) => {
      const cleanup = () => {
        slot.abortController.signal.removeEventListener('abort', onAbort);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        if (slot.pendingWorkModeRequest?.request.id === request.id) {
          slot.pendingWorkModeRequest = undefined;
          slot.state = { ...slot.state, pending_work_mode_request: undefined };
          this.onRunChanged(slot.state.owner_id, { ...slot.state });
          for (const wake of slot.waiters) wake();
        }
        reject(new Error('Agent run cancelled.'));
      };
      slot.pendingWorkModeRequest = {
        request,
        resolve: (allowed) => {
          cleanup();
          resolve(allowed);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
      };
      slot.abortController.signal.addEventListener('abort', onAbort, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });

      slot.state = { ...slot.state, pending_work_mode_request: request };
      this.pushRunEvent(slot, 'work_mode.requested', { request: { id: request.id, reason: request.reason } });
      this.onRunChanged(slot.state.owner_id, { ...slot.state });
      for (const wake of slot.waiters) wake();
    });
  }

  async respondWorkModeRequest(input: {
    owner_id: string;
    run_id: string;
    request_id: string;
    allowed: boolean;
  }): Promise<{ ok: true }> {
    const slot = this.runs.get(input.run_id);
    if (!slot || slot.state.owner_id !== input.owner_id) {
      throw Object.assign(new Error(`Agent run not found: ${input.run_id}`), { code: 'agent_run_not_found' });
    }
    if (slot.state.status !== 'running' || slot.pendingWorkModeRequest?.request.id !== input.request_id) {
      throw Object.assign(
        new Error('Work mode request is no longer pending or belongs to another local client.'),
        { code: 'invalid_request' },
      );
    }
    const pending = slot.pendingWorkModeRequest;
    if (input.allowed) {
      if (slot.workActiveToolNames?.length) {
        slot.session?.setActiveToolsByName(slot.workActiveToolNames);
      }
      const messages = slot.session?.messages ?? [];
      const lastUser = [...messages].reverse().find((msg) => msg.role === 'user');
      const userTimestamp =
        lastUser && typeof (lastUser as { timestamp?: unknown }).timestamp === 'number'
          ? (lastUser as { timestamp: number }).timestamp
          : Date.now();
      const transitionId = slot.session
        ? slot.session.sessionManager.appendCustomEntry(EXECUTION_MODE_TRANSITION_ENTRY_TYPE, {
            run_id: slot.state.run_id,
            user_timestamp: userTimestamp,
            execution_mode: 'agent',
          })
        : randomUUID();
      slot.executionMode = 'agent';
      slot.state = { ...slot.state, execution_mode: 'agent' };
      this.pushRunEvent(slot, 'execution_mode.changed', {
        transition_id: transitionId,
        user_timestamp: userTimestamp,
        execution_mode: 'agent',
      });
    }
    slot.pendingWorkModeRequest = undefined;
    slot.state = { ...slot.state, pending_work_mode_request: undefined };
    this.pushRunEvent(slot, 'work_mode.responded', {
      request_id: input.request_id,
      allowed: input.allowed,
    });
    this.onRunChanged(slot.state.owner_id, { ...slot.state });
    for (const wake of slot.waiters) wake();
    pending.resolve(input.allowed);
    return { ok: true };
  }

  async cancelGoal(input: {
    owner_id: string;
    context_id: string;
    session_id?: string;
  }): Promise<{ goal: BuiltinAgentGoalState | null }> {
    const record = this.requireContext(input.owner_id, input.context_id);
    const sessionId = input.session_id || record.active_session_id;
    const activeSlot = [...this.runs.values()]
      .filter(
        (slot) =>
          slot.state.owner_id === input.owner_id &&
          slot.state.context_id === input.context_id &&
          slot.state.session_id === sessionId &&
          slot.state.status === 'running',
      )
      .at(-1);

    if (activeSlot) {
      if (activeSlot.goalExtension) {
        activeSlot.goalExtension.cancel();
      }
      if (activeSlot.pendingQuestion) {
        const pending = activeSlot.pendingQuestion;
        activeSlot.pendingQuestion = undefined;
        activeSlot.state = { ...activeSlot.state, pending_question: undefined };
        pending.reject(new Error('Agent run cancelled.'));
      }
      if (activeSlot.pendingWorkModeRequest) {
        const pending = activeSlot.pendingWorkModeRequest;
        activeSlot.pendingWorkModeRequest = undefined;
        activeSlot.state = { ...activeSlot.state, pending_work_mode_request: undefined };
        pending.reject(new Error('Agent run cancelled.'));
      }
      activeSlot.abortController.abort(new Error('Agent run cancelled.'));
      await this.waitForRun(input.owner_id, activeSlot.state.run_id, 5_000).catch(() => undefined);
    }

    const manager = await this.openSessionManager(record, sessionId);
    const persisted = persistCancelledGoal(manager);
    const finalGoal = persisted ?? activeSlot?.goalExtension?.current() ?? null;
    return { goal: finalGoal };
  }

  async cancelRun(ownerId: string, runId: string): Promise<BuiltinAgentRunState> {
    const slot = this.runs.get(runId);
    if (slot) {
      if (slot.state.owner_id !== ownerId) {
        throw Object.assign(new Error(`Agent run not found: ${runId}`), { code: 'agent_run_not_found' });
      }
      if (slot.state.status === 'running') {
        slot.goalExtension?.pause('user_paused');
        if (slot.pendingQuestion) {
          const pending = slot.pendingQuestion;
          slot.pendingQuestion = undefined;
          slot.state = { ...slot.state, pending_question: undefined };
          pending.reject(new Error('Agent run cancelled.'));
        }
        if (slot.pendingWorkModeRequest) {
          const pending = slot.pendingWorkModeRequest;
          slot.pendingWorkModeRequest = undefined;
          slot.state = { ...slot.state, pending_work_mode_request: undefined };
          pending.reject(new Error('Agent run cancelled.'));
        }
        slot.abortController.abort(new Error('Agent run cancelled.'));
      }
      return { ...slot.state };
    }

    const resumed = this.findResumedQuestion(ownerId, runId);
    if (resumed) {
      const record = this.requireContext(resumed.owner_id, resumed.context_id);
      const sessionManager = await this.openSessionManager(record, resumed.session_id);
      const stillDangling = extractDanglingPendingQuestion(sessionManager, resumed.session_id);
      this.clearResumedQuestionsForSession(resumed.owner_id, resumed.context_id, resumed.session_id);
      if (stillDangling && stillDangling.toolCallId === resumed.tool_call_id) {
        const cancelResult: ToolResultMessage = {
          role: 'toolResult',
          toolCallId: resumed.tool_call_id,
          toolName: resumed.question.kind === 'plan' ? 'present_plan' : 'ask_user',
          content: [{ type: 'text', text: 'Agent run cancelled.' }],
          isError: true,
          timestamp: Date.now(),
        };
        sessionManager.appendMessage(cancelResult);
      }
      return {
        run_id: runId,
        context_id: resumed.context_id,
        session_id: resumed.session_id,
        owner_id: resumed.owner_id,
        profile: record.profile,
        status: 'cancelled',
        started_at: resumed.question.created_at,
        completed_at: new Date().toISOString(),
      };
    }

    throw Object.assign(new Error(`Agent run not found: ${runId}`), { code: 'agent_run_not_found' });
  }

  /**
   * Restricted workbench-run structured inference: zero tools, zero memory write,
   * strict JSON output enforcement for personal workbench micro-apps.
   */
  async generateWorkbenchObject(input: {
    prompt: string;
    system_prompt?: string;
    json_schema: Record<string, unknown>;
    model?: string;
    signal?: AbortSignal;
  }): Promise<{ object: unknown; raw_text: string }> {
    const modelRuntime = await this.getModelRuntime();
    const { model } = this.resolveModelSelection(modelRuntime, input.model);
    const policy = getProfilePolicy('workbench-run');
    const systemPrompt = [
      policy.systemPromptPrefix,
      input.system_prompt?.trim() || '',
      `Respond ONLY with valid JSON matching this JSON Schema:\n${JSON.stringify(input.json_schema)}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const response = await modelRuntime.completeSimple(
      model,
      {
        systemPrompt,
        messages: [{ role: 'user', content: input.prompt, timestamp: Date.now() }],
      },
      { signal: input.signal },
    );
    const rawText = contentText(response.content).trim();
    const cleaned = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as unknown;
    return { object: parsed, raw_text: rawText };
  }

  async shutdown(): Promise<void> {
    for (const controller of this.activeTitleControllers) {
      controller.abort();
    }
    this.activeTitleControllers.clear();
    for (const slot of this.runs.values()) {
      slot.goalExtension?.pause('interrupted');
      if (slot.pendingQuestion) {
        const pending = slot.pendingQuestion;
        slot.pendingQuestion = undefined;
        slot.state = { ...slot.state, pending_question: undefined };
        pending.reject(new Error('Agent runtime stopping.'));
      }
      if (slot.pendingWorkModeRequest) {
        const pending = slot.pendingWorkModeRequest;
        slot.pendingWorkModeRequest = undefined;
        slot.state = { ...slot.state, pending_work_mode_request: undefined };
        pending.reject(new Error('Agent runtime stopping.'));
      }
      if (slot.state.status === 'running') slot.abortController.abort(new Error('Agent runtime stopping.'));
    }
    await this.persistQueue.catch(() => undefined);
  }
}

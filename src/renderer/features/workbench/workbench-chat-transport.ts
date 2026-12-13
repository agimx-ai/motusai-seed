import type { ChatTransport, DynamicToolUIPart, UIMessage, UIMessageChunk } from 'ai';
import type {
  BuiltinAgentPendingQuestion,
  BuiltinAgentRunEvent,
  BuiltinAgentSessionMessage,
  WorkbenchAssistantProfile,
  WorkbenchBuildMode,
} from '../../../shared/agent-runtime';
import type { WorkbenchBuildAttachment } from '../../../shared/contracts';
import { userFacingErrorMessage } from '../../lib/errors';
import type { WorkbenchCanvasAiPhase } from './workbench-canvas-context';

export type WorkbenchMessageMetadata = {
  createdAt?: number;
  startedAt?: number;
  completedAt?: number;
  durationMs?: number;
  /** Per-ChainOfThought-segment active elapsed durations (ms), keyed by the segment's first non-ask toolCallId. */
  chainDurations?: Record<string, number>;
  /** Start timestamp (ms) of the currently streaming ChainOfThought segment in multi-segment responses. */
  activeChainStartedAt?: number;
};

export type WorkbenchUIMessage = UIMessage<WorkbenchMessageMetadata>;

export type WorkbenchAgentActivityEvent = {
  appId: string;
  phase: WorkbenchCanvasAiPhase;
  toolName?: string;
  files?: string[];
  hintText?: string;
  activeFile?: string;
  previewReady?: boolean;
  previewBundleHash?: string;
};

export type WorkbenchSteeringEvent = {
  appId: string;
  profile: WorkbenchAssistantProfile;
  kind: 'queue_updated' | 'delivered';
  pendingSteering?: string[];
  deliveredText?: string;
};

export type WorkbenchChatTransportApi = Pick<
  typeof window.motusSeed,
  'workbenchBuildSubmit' | 'workbenchBuildPoll' | 'workbenchBuildCancel' | 'workbenchBuildSession'
>;

export type ElectronWorkbenchChatTransportOptions = {
  getAppId: () => string;
  getProfile?: () => WorkbenchAssistantProfile;
  getBuildMode?: () => WorkbenchBuildMode | undefined;
  getModel?: () => string | undefined;
  getThinking?: () => string | undefined;
  translate?: (key: string, defaultValue: string) => string;
  onRunStatusChange?: (appId: string, running: boolean, profile: WorkbenchAssistantProfile) => void;
  onRunFinished?: (appId: string, profile: WorkbenchAssistantProfile) => void;
  onAgentActivity?: (event: WorkbenchAgentActivityEvent) => void;
  onSteeringEvent?: (event: WorkbenchSteeringEvent) => void;
  onPendingQuestionChange?: (
    appId: string,
    profile: WorkbenchAssistantProfile,
    question: BuiltinAgentPendingQuestion | null,
  ) => void;
  api?: WorkbenchChatTransportApi;
};

function parseTimestamp(value?: string): number | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

function extractTextFromUIMessage(message: UIMessage): string {
  return message.parts
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('')
    .trim();
}

function tryParseJson(value: string): unknown {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return value;
    }
  }
  return value;
}

const MAX_ACTIVE_STEP_GAP_MS = 10 * 60 * 1000;
const HUMAN_WAIT_TOOL_NAMES = new Set(['ask_user', 'present_plan']);

/**
 * Converts persisted Seed built-in agent session messages into canonical Vercel AI SDK UIMessages,
 * merging assistant tool calls and subsequent toolResult entries into collapsible dynamic-tool parts,
 * while excluding human ask_user/present_plan waits and long sleep/restart gaps from active elapsed duration.
 */
export function sessionMessagesToUIMessages(messages: BuiltinAgentSessionMessage[]): WorkbenchUIMessage[] {
  const result: WorkbenchUIMessage[] = [];
  const toolPartByCallId = new Map<string, { message: WorkbenchUIMessage; index: number; part: DynamicToolUIPart }>();
  let currentAssistant: WorkbenchUIMessage | null = null;
  let lastUserTimestamp: number | undefined;
  let currentStartMs: number | undefined;
  let currentEndMs: number | undefined;
  let prevTimestampMs: number | undefined;
  let activeDurationMs = 0;
  const pendingHumanWaitCallIds = new Set<string>();
  let completedChains: Array<{ key: string; durationMs: number }> = [];
  let currentChainKey: string | null = null;
  let currentChainDurationMs = 0;
  const toolCallToChainKey = new Map<string, string>();

  const closeCurrentChain = () => {
    if (currentChainKey !== null) {
      completedChains.push({
        key: currentChainKey,
        durationMs: Math.max(1000, currentChainDurationMs),
      });
      currentChainKey = null;
    }
    currentChainDurationMs = 0;
  };

  const finalizeAssistantMetadata = () => {
    if (!currentAssistant) return;
    closeCurrentChain();
    const chainDurations =
      completedChains.length > 1
        ? Object.fromEntries(completedChains.map((item) => [item.key, Math.max(1000, item.durationMs)]))
        : undefined;
    if (currentStartMs !== undefined && currentEndMs !== undefined && currentEndMs >= currentStartMs) {
      currentAssistant.metadata = {
        startedAt: currentStartMs,
        completedAt: currentEndMs,
        durationMs: Math.max(1000, activeDurationMs),
        ...(chainDurations ? { chainDurations } : {}),
      };
    } else if (currentEndMs !== undefined || currentStartMs !== undefined) {
      currentAssistant.metadata = {
        ...(currentStartMs !== undefined ? { startedAt: currentStartMs } : {}),
        ...(currentEndMs !== undefined ? { completedAt: currentEndMs } : {}),
        ...(chainDurations ? { chainDurations } : {}),
      };
    }
  };

  const trackAssistantTimestamp = (
    createdAt?: string,
    options?: { isHumanWaitResume?: boolean; targetChainKey?: string },
  ) => {
    const ts = parseTimestamp(createdAt);
    if (ts === undefined) return;
    if (currentStartMs === undefined) currentStartMs = ts;
    if (currentEndMs === undefined || ts > currentEndMs) currentEndMs = ts;
    if (prevTimestampMs !== undefined && ts > prevTimestampMs) {
      const gapMs = ts - prevTimestampMs;
      if (!options?.isHumanWaitResume && gapMs <= MAX_ACTIVE_STEP_GAP_MS) {
        activeDurationMs += gapMs;
        const completed =
          options?.targetChainKey && options.targetChainKey !== currentChainKey
            ? completedChains.find((item) => item.key === options.targetChainKey)
            : undefined;
        if (completed) completed.durationMs += gapMs;
        else currentChainDurationMs += gapMs;
      }
      prevTimestampMs = ts;
    } else if (prevTimestampMs === undefined) {
      prevTimestampMs = ts;
    }
  };

  const ensureAssistant = (id: string, createdAt?: string): WorkbenchUIMessage => {
    if (!currentAssistant) {
      currentAssistant = { id, role: 'assistant', parts: [] };
      currentStartMs = lastUserTimestamp ?? parseTimestamp(createdAt);
      currentEndMs = parseTimestamp(createdAt);
      prevTimestampMs = lastUserTimestamp;
      activeDurationMs = 0;
      completedChains = [];
      currentChainKey = null;
      currentChainDurationMs = 0;
      toolCallToChainKey.clear();
      result.push(currentAssistant);
    }
    trackAssistantTimestamp(createdAt);
    return currentAssistant;
  };

  for (const msg of messages) {
    if (msg.role === 'user') {
      finalizeAssistantMetadata();
      currentAssistant = null;
      currentStartMs = undefined;
      currentEndMs = undefined;
      prevTimestampMs = undefined;
      activeDurationMs = 0;
      pendingHumanWaitCallIds.clear();
      completedChains = [];
      currentChainKey = null;
      currentChainDurationMs = 0;
      toolCallToChainKey.clear();
      lastUserTimestamp = parseTimestamp(msg.created_at);
      const text = msg.text.trim();
      const imageParts = (msg.images ?? []).map((img) => ({
        type: 'file' as const,
        mediaType: img.mime_type,
        url: `data:${img.mime_type};base64,${img.data}`,
      }));
      if (!text && imageParts.length === 0) continue;
      result.push({
        id: msg.id,
        role: 'user',
        parts: [...imageParts, ...(text ? [{ type: 'text' as const, text }] : [])],
        ...(lastUserTimestamp !== undefined ? { metadata: { createdAt: lastUserTimestamp } } : {}),
      });
      continue;
    }

    if (msg.role === 'assistant') {
      const target = ensureAssistant(msg.id, msg.created_at);
      if (msg.reasoning?.trim()) {
        target.parts.push({ type: 'reasoning', text: msg.reasoning.trim(), state: 'done' });
      }
      if (msg.tool_calls?.length) {
        for (const call of msg.tool_calls) {
          if (HUMAN_WAIT_TOOL_NAMES.has(call.name)) {
            closeCurrentChain();
            if (call.id) {
              pendingHumanWaitCallIds.add(call.id);
            }
          } else if (call.id) {
            if (currentChainKey === null) {
              currentChainKey = call.id;
            }
            toolCallToChainKey.set(call.id, currentChainKey);
          }
          const part: DynamicToolUIPart = {
            type: 'dynamic-tool',
            toolName: call.name,
            toolCallId: call.id,
            state: 'input-available',
            input: call.input ?? {},
          };
          const index = target.parts.push(part) - 1;
          toolPartByCallId.set(call.id, { message: target, index, part });
        }
      }
      if (msg.text.trim()) {
        target.parts.push({ type: 'text', text: msg.text });
        closeCurrentChain();
      }
      if (msg.error?.trim()) {
        target.parts.push({
          type: 'text',
          text: `> **Error**: ${userFacingErrorMessage(msg.error)}`,
        });
        closeCurrentChain();
      }
      continue;
    }

    if (msg.role === 'tool') {
      const parsedOutput = tryParseJson(msg.text);
      const tracked = msg.tool_call_id ? toolPartByCallId.get(msg.tool_call_id) : undefined;
      if (tracked) {
        const isHumanWaitResume = Boolean(msg.tool_call_id && pendingHumanWaitCallIds.delete(msg.tool_call_id));
        const targetChainKey = msg.tool_call_id ? toolCallToChainKey.get(msg.tool_call_id) : undefined;
        trackAssistantTimestamp(msg.created_at, { isHumanWaitResume, targetChainKey });
        const updated: DynamicToolUIPart = msg.tool_is_error
          ? {
              type: 'dynamic-tool',
              toolName: tracked.part.toolName,
              toolCallId: tracked.part.toolCallId,
              state: 'output-error',
              input: tracked.part.input,
              errorText: typeof parsedOutput === 'string' ? parsedOutput : JSON.stringify(parsedOutput),
            }
          : {
              type: 'dynamic-tool',
              toolName: tracked.part.toolName,
              toolCallId: tracked.part.toolCallId,
              state: 'output-available',
              input: tracked.part.input,
              output: parsedOutput,
            };
        tracked.message.parts[tracked.index] = updated;
        toolPartByCallId.set(tracked.part.toolCallId, { ...tracked, part: updated });
      } else {
        const target = ensureAssistant(`assistant-tool-${msg.id}`, msg.created_at);
        const toolCallId = msg.tool_call_id || `call-${msg.id}`;
        if (!HUMAN_WAIT_TOOL_NAMES.has(msg.tool_name || 'workbench_tool') && currentChainKey === null) {
          currentChainKey = toolCallId;
        }
        if (currentChainKey !== null) {
          toolCallToChainKey.set(toolCallId, currentChainKey);
        }
        const part: DynamicToolUIPart = msg.tool_is_error
          ? {
              type: 'dynamic-tool',
              toolName: msg.tool_name || 'workbench_tool',
              toolCallId,
              state: 'output-error',
              input: {},
              errorText: typeof parsedOutput === 'string' ? parsedOutput : JSON.stringify(parsedOutput),
            }
          : {
              type: 'dynamic-tool',
              toolName: msg.tool_name || 'workbench_tool',
              toolCallId,
              state: 'output-available',
              input: {},
              output: parsedOutput,
            };
        target.parts.push(part);
      }
    }
  }

  finalizeAssistantMetadata();
  return result.filter((m) => m.parts.length > 0);
}

/**
 * Custom Vercel AI SDK ChatTransport bridging `useChat` directly to Electron IPC
 * (`workbenchBuildSubmit` / `workbenchBuildPoll` / `workbenchBuildCancel` / `workbenchBuildSession`)
 * with background-run persistence across app switches and seamless `reconnectToStream()` support.
 */
export class ElectronWorkbenchChatTransport implements ChatTransport<WorkbenchUIMessage> {
  readonly resumeStreamIsReplay = true;
  private readonly getAppId: () => string;
  private readonly getProfile: () => WorkbenchAssistantProfile;
  private readonly getBuildMode?: () => WorkbenchBuildMode | undefined;
  private readonly getModel?: () => string | undefined;
  private readonly getThinking?: () => string | undefined;
  private readonly translate?: (key: string, defaultValue: string) => string;
  private readonly onRunStatusChange?: (appId: string, running: boolean, profile: WorkbenchAssistantProfile) => void;
  private readonly onRunFinished?: (appId: string, profile: WorkbenchAssistantProfile) => void;
  private readonly onAgentActivity?: (event: WorkbenchAgentActivityEvent) => void;
  private readonly onSteeringEvent?: (event: WorkbenchSteeringEvent) => void;
  private readonly onPendingQuestionChange?: (
    appId: string,
    profile: WorkbenchAssistantProfile,
    question: BuiltinAgentPendingQuestion | null,
  ) => void;
  private readonly api: WorkbenchChatTransportApi;
  private readonly activeRunIds = new Map<string, string>();
  private readonly submittingKeys = new Set<string>();

  constructor(options: ElectronWorkbenchChatTransportOptions) {
    this.getAppId = options.getAppId;
    this.getProfile = options.getProfile ?? (() => 'workbench-build');
    this.getBuildMode = options.getBuildMode;
    this.getModel = options.getModel;
    this.getThinking = options.getThinking;
    this.translate = options.translate;
    this.onRunStatusChange = options.onRunStatusChange;
    this.onRunFinished = options.onRunFinished;
    this.onAgentActivity = options.onAgentActivity;
    this.onSteeringEvent = options.onSteeringEvent;
    this.onPendingQuestionChange = options.onPendingQuestionChange;
    this.api = options.api ?? window.motusSeed;
  }

  private runMapKey(profile: WorkbenchAssistantProfile, appId: string): string {
    return `${profile}:${appId}`;
  }

  hasActiveRun(appId: string, explicitProfile?: WorkbenchAssistantProfile): boolean {
    const profile = explicitProfile ?? this.getProfile();
    const mapKey = this.runMapKey(profile, appId);
    return this.submittingKeys.has(mapKey) || this.activeRunIds.has(mapKey);
  }

  getActiveRunId(appId: string, explicitProfile?: WorkbenchAssistantProfile): string | undefined {
    const profile = explicitProfile ?? this.getProfile();
    return this.activeRunIds.get(this.runMapKey(profile, appId));
  }

  /**
   * Explicitly cancels the backend run for an app (only invoked when the user clicks Stop).
   * Switching apps or navigating away only detaches the UI stream without cancelling backend work.
   */
  async cancelActiveRun(appId: string, explicitProfile?: WorkbenchAssistantProfile): Promise<void> {
    const profile = explicitProfile ?? this.getProfile();
    const mapKey = this.runMapKey(profile, appId);
    let runId = this.activeRunIds.get(mapKey);
    if (!runId) {
      const session = await this.api
        .workbenchBuildSession({ ...(appId ? { appId } : {}), ...(profile !== 'workbench-build' ? { profile } : {}) })
        .catch(() => null);
      if (session?.run?.status === 'running') runId = session.run.run_id;
    }
    if (!runId) return;
    this.activeRunIds.delete(mapKey);
    await this.api.workbenchBuildCancel(runId).catch(() => undefined);
    this.onPendingQuestionChange?.(appId, profile, null);
    this.onRunStatusChange?.(appId, false, profile);
    if (profile === 'workbench-build') {
      this.onAgentActivity?.({ appId, phase: 'idle' });
    }
  }

  async sendMessages(options: {
    trigger: 'submit-message' | 'regenerate-message';
    chatId: string;
    messageId: string | undefined;
    messages: WorkbenchUIMessage[];
    abortSignal: AbortSignal | undefined;
    headers?: Record<string, string> | Headers;
    body?: object;
    metadata?: unknown;
  }): Promise<ReadableStream<UIMessageChunk>> {
    const lastUser = [...options.messages].reverse().find((m) => m.role === 'user');
    const text = lastUser ? extractTextFromUIMessage(lastUser) : '';
    if (!text) {
      const emptyMsg = this.translate?.('workbench.errors.emptyPrompt', '请输入指令后再发送。') ?? '请输入指令后再发送。';
      return new ReadableStream<UIMessageChunk>({
        start(controller) {
          controller.enqueue({ type: 'error', errorText: emptyMsg });
          controller.close();
        },
      });
    }

    const appId = this.getAppId();
    const profile = this.getProfile();
    const mapKey = this.runMapKey(profile, appId);
    const model = this.getModel?.();
    const thinking = this.getThinking?.();
    const bodyRecord = options.body && typeof options.body === 'object' ? (options.body as Record<string, unknown>) : undefined;
    const attachments = Array.isArray(bodyRecord?.attachments)
      ? (bodyRecord.attachments as WorkbenchBuildAttachment[])
      : undefined;
    const stylePrompt =
      typeof bodyRecord?.stylePrompt === 'string' && bodyRecord.stylePrompt.trim()
        ? bodyRecord.stylePrompt.trim()
        : undefined;
    const bodyBuildMode =
      bodyRecord?.buildMode === 'direct' || bodyRecord?.buildMode === 'plan'
        ? bodyRecord.buildMode
        : undefined;
    const buildMode = bodyBuildMode ?? this.getBuildMode?.();
    this.submittingKeys.add(mapKey);
    let submitted: { run_id: string };
    try {
      submitted = await this.api.workbenchBuildSubmit({
        ...(appId ? { appId } : {}),
        ...(profile !== 'workbench-build' ? { profile } : {}),
        ...(buildMode && buildMode !== 'direct' ? { buildMode } : {}),
        text,
        ...(model ? { model } : {}),
        ...(thinking ? { thinking } : {}),
        ...(attachments?.length ? { attachments } : {}),
        ...(stylePrompt ? { stylePrompt } : {}),
      });
    } finally {
      this.submittingKeys.delete(mapKey);
    }
    this.activeRunIds.set(mapKey, submitted.run_id);
    this.onRunStatusChange?.(appId, true, profile);

    return this.streamRun(submitted.run_id, appId, profile, options.abortSignal, undefined, text);
  }

  async reconnectToStream(): Promise<ReadableStream<UIMessageChunk> | null> {
    const appId = this.getAppId();
    const profile = this.getProfile();
    try {
      const session = await this.api.workbenchBuildSession({
        ...(appId ? { appId } : {}),
        ...(profile !== 'workbench-build' ? { profile } : {}),
      });
      if (session.run?.status === 'running') {
        this.activeRunIds.set(this.runMapKey(profile, appId), session.run.run_id);
        this.onRunStatusChange?.(appId, true, profile);
        return this.streamRun(session.run.run_id, appId, profile, undefined, parseTimestamp(session.run.started_at));
      }
      this.activeRunIds.delete(this.runMapKey(profile, appId));
      this.onRunStatusChange?.(appId, false, profile);
      return null;
    } catch {
      return null;
    }
  }

  private streamRun(
    runId: string,
    appId: string,
    profile: WorkbenchAssistantProfile,
    abortSignal?: AbortSignal,
    initialStartedAt?: number,
    hintText?: string,
  ): ReadableStream<UIMessageChunk> {
    const api = this.api;
    const activeRunIds = this.activeRunIds;
    const mapKey = this.runMapKey(profile, appId);
    const isBuildProfile = profile === 'workbench-build';
    const onRunStatusChange = this.onRunStatusChange;
    const onRunFinished = this.onRunFinished;
    const onAgentActivity = isBuildProfile ? this.onAgentActivity : undefined;
    const onSteeringEvent = this.onSteeringEvent;
    const onPendingQuestionChange = this.onPendingQuestionChange;
    const translate = this.translate;
    let closed = false;

    return new ReadableStream<UIMessageChunk>({
      cancel() {
        // Consumer detached stream (e.g., app switch / unmount): leave backend run intact.
        closed = true;
      },
      async start(controller) {
        let cursor = 0;
        let partCounter = 0;
        let activeTextId: string | null = null;
        let activeReasoningId: string | null = null;
        let stepOpen = false;
        let completedOnServer = false;
        let startedAt = initialStartedAt ?? Date.now();
        let syncedServerStart = initialStartedAt !== undefined;
        let lastQuestionId: string | null = null;
        let questionPausedAt: number | null = null;
        let accumulatedHumanWaitMs = 0;
        const chainDurations: Record<string, number> = {};
        let currentChainKey: string | null = null;
        let currentChainStartMs = startedAt;
        let currentChainHumanWaitMs = 0;
        let chainClosedByBoundary = false;
        let lastBoundaryEndMs = startedAt;
        let activeTextHasNonWhitespace = false;
        let lastTextEventMs: number | null = null;
        const streamingToolArgs = new Map<string, string>();
        let lastEmittedFilesKey = '';

        const safeEnqueue = (chunk: UIMessageChunk) => {
          if (closed) return;
          try {
            controller.enqueue(chunk);
          } catch {
            closed = true;
          }
        };

        const finalizeOpenChain = (endMs: number) => {
          if (currentChainKey !== null) {
            chainDurations[currentChainKey] = Math.max(1000, endMs - currentChainStartMs - currentChainHumanWaitMs);
            currentChainKey = null;
          }
          currentChainHumanWaitMs = 0;
        };

        const emitMultiChainMetadata = (activeChainStart?: number) => {
          if (Object.keys(chainDurations).length === 0) return;
          safeEnqueue({
            type: 'message-metadata',
            messageMetadata: {
              startedAt,
              chainDurations: { ...chainDurations },
              ...(activeChainStart !== undefined ? { activeChainStartedAt: activeChainStart } : {}),
            } satisfies WorkbenchMessageMetadata,
          });
        };

        const resumeHumanWait = (resumedAt: number) => {
          if (questionPausedAt === null) return;
          const waitDelta = Math.max(0, resumedAt - questionPausedAt);
          accumulatedHumanWaitMs += waitDelta;
          if (chainClosedByBoundary) {
            lastBoundaryEndMs = Math.max(lastBoundaryEndMs, resumedAt);
            currentChainStartMs = Math.max(currentChainStartMs, resumedAt);
          } else {
            currentChainHumanWaitMs += waitDelta;
          }
          questionPausedAt = null;
        };

        const closeText = (endMs?: number) => {
          if (activeTextId) {
            if (activeTextHasNonWhitespace) {
              const boundaryMs = endMs ?? lastTextEventMs ?? Date.now();
              finalizeOpenChain(boundaryMs);
              chainClosedByBoundary = true;
              lastBoundaryEndMs = boundaryMs;
            }
            safeEnqueue({ type: 'text-end', id: activeTextId });
            activeTextId = null;
          }
          activeTextHasNonWhitespace = false;
          lastTextEventMs = null;
        };

        const closeReasoning = () => {
          if (activeReasoningId) {
            safeEnqueue({ type: 'reasoning-end', id: activeReasoningId });
            activeReasoningId = null;
          }
        };

        // Detaching UI stream (app switch / unmount) MUST NOT cancel the backend Pi run.
        const onAbort = () => {
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              // Ignore already-closed stream.
            }
          }
        };
        abortSignal?.addEventListener('abort', onAbort, { once: true });

        try {
          safeEnqueue({
            type: 'start',
            messageId: `wb-run-${runId}`,
            messageMetadata: { startedAt } satisfies WorkbenchMessageMetadata,
          });
          safeEnqueue({ type: 'start-step' });
          stepOpen = true;
          onAgentActivity?.({ appId, phase: 'thinking', ...(hintText ? { hintText } : {}) });

          while (!abortSignal?.aborted && !closed) {
            const polled = await api.workbenchBuildPoll({ runId, after: cursor, waitMs: 5_000 });
            if (abortSignal?.aborted || closed) break;
            cursor = polled.next_cursor;

            if (!syncedServerStart) {
              const serverStart = parseTimestamp(polled.run.started_at);
              if (serverStart !== undefined) {
                startedAt = serverStart;
                syncedServerStart = true;
                if (Object.keys(chainDurations).length === 0 && !chainClosedByBoundary) {
                  currentChainStartMs = serverStart;
                  lastBoundaryEndMs = serverStart;
                }
                safeEnqueue({
                  type: 'message-metadata',
                  messageMetadata: { startedAt } satisfies WorkbenchMessageMetadata,
                });
              }
            }

            for (const evt of polled.events as BuiltinAgentRunEvent[]) {
              switch (evt.type) {
                case 'assistant.reasoning': {
                  const delta = typeof evt.payload.delta === 'string' ? evt.payload.delta : '';
                  if (!delta) break;
                  closeText();
                  if (chainClosedByBoundary) {
                    chainClosedByBoundary = false;
                    currentChainStartMs = lastBoundaryEndMs;
                    currentChainHumanWaitMs = 0;
                    emitMultiChainMetadata(currentChainStartMs);
                  }
                  if (!activeReasoningId) {
                    activeReasoningId = `reasoning-${++partCounter}`;
                    safeEnqueue({ type: 'reasoning-start', id: activeReasoningId });
                    onAgentActivity?.({ appId, phase: 'thinking', ...(hintText ? { hintText } : {}) });
                  }
                  safeEnqueue({ type: 'reasoning-delta', id: activeReasoningId, delta });
                  break;
                }
                case 'assistant.delta': {
                  const delta = typeof evt.payload.delta === 'string' ? evt.payload.delta : '';
                  if (!delta) break;
                  closeReasoning();
                  if (delta.trim().length > 0) {
                    activeTextHasNonWhitespace = true;
                  }
                  lastTextEventMs = parseTimestamp(evt.created_at) ?? Date.now();
                  if (!activeTextId) {
                    activeTextId = `text-${++partCounter}`;
                    safeEnqueue({ type: 'text-start', id: activeTextId });
                  }
                  safeEnqueue({ type: 'text-delta', id: activeTextId, delta });
                  break;
                }
                case 'tool.delta': {
                  const toolCallId = String(evt.payload.tool_call_id || '');
                  const toolName = String(evt.payload.tool_name || '');
                  const delta = typeof evt.payload.delta === 'string' ? evt.payload.delta : '';
                  if (!toolCallId || !delta) break;
                  const accumulated = (streamingToolArgs.get(toolCallId) ?? '') + delta;
                  streamingToolArgs.set(toolCallId, accumulated);

                  if (toolName === 'workbench_write_staging') {
                    // Extract real file keys being streamed into workbench_write_staging
                    const fileMatches = [...accumulated.matchAll(/"([A-Za-z0-9_./-]+\.(?:tsx?|json|css))"\s*:\s*"/g)];
                    const streamedFiles = Array.from(new Set(fileMatches.map((m) => m[1]!).filter(Boolean)));
                    const latestFile = streamedFiles.at(-1);
                    const nextFilesKey = streamedFiles.join(',');
                    if (streamedFiles.length > 0 && nextFilesKey !== lastEmittedFilesKey) {
                      lastEmittedFilesKey = nextFilesKey;
                      onAgentActivity?.({
                        appId,
                        phase: 'edit',
                        toolName,
                        files: streamedFiles,
                        activeFile: latestFile,
                        ...(hintText ? { hintText } : {}),
                      });
                    }
                  }
                  break;
                }
                case 'tool.started': {
                  closeReasoning();
                  closeText();
                  const toolCallId = String(evt.payload.tool_call_id || `tool-${++partCounter}`);
                  const toolName = String(evt.payload.tool_name || 'workbench_tool');
                  const evtMs = parseTimestamp(evt.created_at) ?? Date.now();
                  if (HUMAN_WAIT_TOOL_NAMES.has(toolName)) {
                    finalizeOpenChain(evtMs);
                    chainClosedByBoundary = true;
                    lastBoundaryEndMs = evtMs;
                  } else if (chainClosedByBoundary) {
                    chainClosedByBoundary = false;
                    currentChainStartMs = lastBoundaryEndMs;
                    currentChainHumanWaitMs = 0;
                    currentChainKey = toolCallId;
                    emitMultiChainMetadata(currentChainStartMs);
                  } else if (currentChainKey === null) {
                    currentChainKey = toolCallId;
                  }
                  const inputObj =
                    evt.payload.input && typeof evt.payload.input === 'object'
                      ? (evt.payload.input as Record<string, unknown>)
                      : null;
                  const files =
                    inputObj?.files && typeof inputObj.files === 'object'
                      ? Object.keys(inputObj.files as Record<string, unknown>)
                      : undefined;
                  const phase: WorkbenchCanvasAiPhase =
                    HUMAN_WAIT_TOOL_NAMES.has(toolName) || toolName === 'workbench_inspect_page'
                      ? 'idle'
                      : toolName === 'workbench_write_staging' ||
                          toolName === 'workbench_create_app' ||
                          toolName === 'workbench_sync_collection' ||
                          toolName === 'workbench_sync_function' ||
                          toolName === 'workbench_delete_function'
                        ? 'edit'
                        : toolName === 'workbench_verify' || toolName === 'workbench_test_function'
                          ? 'verify'
                          : toolName === 'workbench_publish' || toolName === 'workbench_git_revert'
                            ? 'publish'
                            : 'inspect';
                  if (toolName !== 'workbench_update_steps') {
                    onAgentActivity?.({
                      appId,
                      phase,
                      toolName,
                      ...(files?.length ? { files, activeFile: files[0] } : {}),
                      ...(hintText ? { hintText } : {}),
                    });
                  }
                  safeEnqueue({
                    type: 'tool-input-available',
                    toolCallId,
                    toolName,
                    input: evt.payload.input ?? {},
                    dynamic: true,
                  });
                  break;
                }
                case 'tool.completed': {
                  const toolCallId = String(evt.payload.tool_call_id || '');
                  const toolName = String(evt.payload.tool_name || '');
                  const isError = Boolean(evt.payload.is_error);
                  const output = evt.payload.output;
                  if (toolCallId) streamingToolArgs.delete(toolCallId);
                  if (!isError && toolName === 'workbench_write_staging') {
                    const outObj = output && typeof output === 'object' ? (output as Record<string, unknown>) : null;
                    const writtenFiles = Array.isArray(outObj?.written)
                      ? outObj.written.filter((f): f is string => typeof f === 'string')
                      : undefined;
                    const previewReady = Boolean(outObj?.previewReady);
                    const previewBundleHash =
                      typeof outObj?.previewBundleHash === 'string' ? outObj.previewBundleHash : undefined;
                    lastEmittedFilesKey = '';
                    if (previewReady || writtenFiles?.length) {
                      onAgentActivity?.({
                        appId,
                        phase: 'edit',
                        toolName,
                        ...(writtenFiles?.length ? { files: writtenFiles, activeFile: writtenFiles.at(-1) } : {}),
                        previewReady,
                        ...(previewBundleHash ? { previewBundleHash } : {}),
                        ...(hintText ? { hintText } : {}),
                      });
                    }
                  }
                  if (toolCallId) {
                    if (isError) {
                      safeEnqueue({
                        type: 'tool-output-error',
                        toolCallId,
                        errorText:
                          typeof output === 'string' && output ? output : JSON.stringify(output ?? 'Tool execution failed'),
                        dynamic: true,
                      });
                    } else {
                      safeEnqueue({
                        type: 'tool-output-available',
                        toolCallId,
                        output: output ?? { ok: true },
                        dynamic: true,
                      });
                    }
                  }
                  break;
                }
                case 'question.asked': {
                  closeReasoning();
                  closeText();
                  if (questionPausedAt === null) {
                    questionPausedAt = parseTimestamp(evt.created_at) ?? Date.now();
                  }
                  const question = evt.payload.question as BuiltinAgentPendingQuestion | undefined;
                  if (question?.question_id) {
                    lastQuestionId = question.question_id;
                    onPendingQuestionChange?.(appId, profile, question);
                    onAgentActivity?.({ appId, phase: 'idle' });
                  }
                  break;
                }
                case 'question.answered': {
                  resumeHumanWait(parseTimestamp(evt.created_at) ?? Date.now());
                  lastQuestionId = null;
                  onPendingQuestionChange?.(appId, profile, null);
                  onAgentActivity?.({ appId, phase: 'thinking', ...(hintText ? { hintText } : {}) });
                  break;
                }
                case 'queue.updated': {
                  const steering = Array.isArray(evt.payload.steering)
                    ? evt.payload.steering.filter((item): item is string => typeof item === 'string')
                    : [];
                  onSteeringEvent?.({
                    appId,
                    profile,
                    kind: 'queue_updated',
                    pendingSteering: steering,
                  });
                  break;
                }
                case 'steering.delivered': {
                  closeReasoning();
                  closeText();
                  const deliveredText = typeof evt.payload.text === 'string' ? evt.payload.text : '';
                  onSteeringEvent?.({
                    appId,
                    profile,
                    kind: 'delivered',
                    deliveredText,
                  });
                  break;
                }
                case 'run.failed': {
                  closeReasoning();
                  closeText();
                  const errText =
                    typeof evt.payload.error === 'string' && evt.payload.error
                      ? userFacingErrorMessage(evt.payload.error)
                      : (translate?.('workbench.errors.buildFailed', 'AI 构建运行失败。') ?? 'AI 构建运行失败。');
                  safeEnqueue({ type: 'error', errorText: errText });
                  break;
                }
                default:
                  break;
              }
            }

            const serverPending =
              polled.run.status === 'running' ? (polled.run.pending_question ?? null) : null;
            if (serverPending && serverPending.question_id !== lastQuestionId) {
              if (questionPausedAt === null) questionPausedAt = Date.now();
              lastQuestionId = serverPending.question_id;
              onPendingQuestionChange?.(appId, profile, serverPending);
              onAgentActivity?.({ appId, phase: 'idle' });
            } else if (!serverPending && lastQuestionId !== null) {
              resumeHumanWait(Date.now());
              lastQuestionId = null;
              onPendingQuestionChange?.(appId, profile, null);
            }

            if (polled.run.status !== 'running') {
              if (lastQuestionId !== null) {
                lastQuestionId = null;
                onPendingQuestionChange?.(appId, profile, null);
              }
              const runStartMs = parseTimestamp(polled.run.started_at) ?? startedAt;
              const runEndMs = parseTimestamp(polled.run.completed_at) ?? Date.now();
              resumeHumanWait(runEndMs);
              completedOnServer = true;
              closeReasoning();
              closeText(runEndMs);
              finalizeOpenChain(runEndMs);
              if (polled.run.status === 'failed' && polled.run.error && !polled.events.some((e) => e.type === 'run.failed')) {
                safeEnqueue({ type: 'error', errorText: userFacingErrorMessage(polled.run.error) });
              }
              if (stepOpen) {
                safeEnqueue({ type: 'finish-step' });
                stepOpen = false;
              }
              const durationMs = Math.max(1000, runEndMs - runStartMs - accumulatedHumanWaitMs);
              const hasMultiChains = Object.keys(chainDurations).length > 1;
              safeEnqueue({
                type: 'finish',
                finishReason: polled.run.status === 'cancelled' ? 'stop' : polled.run.status === 'failed' ? 'error' : 'stop',
                messageMetadata: {
                  startedAt: runStartMs,
                  completedAt: runEndMs,
                  durationMs,
                  ...(hasMultiChains ? { chainDurations: { ...chainDurations } } : {}),
                } satisfies WorkbenchMessageMetadata,
              });
              onAgentActivity?.({
                appId,
                phase: polled.run.status === 'completed' ? 'done' : 'idle',
                ...(hintText ? { hintText } : {}),
              });
              break;
            }
          }
        } catch (error) {
          if (!abortSignal?.aborted && !closed) {
            completedOnServer = true;
            closeReasoning();
            closeText();
            safeEnqueue({
              type: 'error',
              errorText: error instanceof Error ? error.message : String(error),
            });
          }
        } finally {
          abortSignal?.removeEventListener('abort', onAbort);
          if (completedOnServer) {
            if (activeRunIds.get(mapKey) === runId) activeRunIds.delete(mapKey);
            onRunStatusChange?.(appId, false, profile);
            onRunFinished?.(appId, profile);
          }
          if (!closed) {
            closed = true;
            try {
              controller.close();
            } catch {
              // Ignore already-closed stream.
            }
          }
        }
      },
    });
  }
}

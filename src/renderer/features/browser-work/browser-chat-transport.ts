import type { ChatTransport, UIMessage, UIMessageChunk } from 'ai';
import type {
  BuiltinAgentPendingCapabilityApproval,
  BuiltinAgentPendingQuestion,
  BuiltinAgentRunEvent,
  BuiltinAgentSessionMessage,
} from '../../../shared/agent-runtime';
import type { WorkbenchBuildAttachment } from '../../../shared/contracts';
import { userFacingErrorMessage } from '../../lib/errors';
import {
  sessionMessagesToUIMessages,
  type WorkbenchMessageMetadata,
  type WorkbenchUIMessage,
} from '../workbench/workbench-chat-transport';

export type BrowserUIMessage = WorkbenchUIMessage;

export type BrowserHumanStep = {
  id: string;
  label: string;
  status: 'running' | 'ok' | 'error';
  count: number;
};

export type BrowserPendingApproval = {
  runId: string;
  approval: BuiltinAgentPendingCapabilityApproval;
};

export type BrowserPendingQuestion = {
  runId: string;
  question: BuiltinAgentPendingQuestion;
};

export type BrowserChatTransportApi = Pick<
  typeof window.motusSeed,
  'browserWorkAgentRun' | 'browserWorkAgentPoll' | 'browserWorkAgentCancel' | 'browserWorkGetState'
>;

export type BrowserChatTransportLabels = {
  analyzingPage: string;
  continuingTask: string;
  toolErrorFallback: string;
  taskErrorFallback: string;
};

const DEFAULT_TRANSPORT_LABELS: BrowserChatTransportLabels = {
  analyzingPage: 'Analyzing page…',
  continuingTask: 'Continuing task…',
  toolErrorFallback: 'Browser action failed',
  taskErrorFallback: 'Task execution failed. Please try again.',
};

export type ElectronBrowserChatTransportOptions = {
  getSessionId: () => string;
  getLabels?: () => BrowserChatTransportLabels;
  onSessionResolved?: (sessionId: string, title?: string) => void;
  onRunStatusChange?: (running: boolean, runId: string | null) => void;
  onStepsChange?: (steps: BrowserHumanStep[], latestLabel: string) => void;
  onPendingApprovalChange?: (pending: BrowserPendingApproval | null) => void;
  onPendingQuestionChange?: (pending: BrowserPendingQuestion | null) => void;
  api?: BrowserChatTransportApi;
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

/**
 * Merges consecutive identical human-friendly browser steps into compact deduplicated entries
 * (e.g., repeated "查看当前页面内容" collapses into a single row with `count: 2`).
 */
export function appendHumanBrowserStep(
  prev: readonly BrowserHumanStep[],
  label: string,
  status: 'running' | 'ok' | 'error',
): BrowserHumanStep[] {
  const cleanLabel = label.trim();
  if (!cleanLabel) return [...prev];
  const settled = prev.map((item) =>
    item.status === 'running' ? { ...item, status: 'ok' as const } : item,
  );
  const last = settled.at(-1);
  if (last && last.label === cleanLabel && last.status !== 'error' && status !== 'error') {
    settled[settled.length - 1] = {
      ...last,
      status,
      count: last.count + 1,
    };
    return settled;
  }
  return [
    ...settled,
    {
      id: `bstep-${settled.length}-${cleanLabel.slice(0, 16)}`,
      label: cleanLabel,
      status,
      count: 1,
    },
  ].slice(-10);
}

/**
 * Converts persisted `browser-work` session messages into canonical AI SDK UIMessages,
 * reusing the shared Workbench converter so Markdown, tool timelines, and durations stay consistent.
 */
export function browserSessionMessagesToUIMessages(
  messages: BuiltinAgentSessionMessage[],
): BrowserUIMessage[] {
  return sessionMessagesToUIMessages(messages);
}

/**
 * Vercel AI SDK ChatTransport bridging `useChat` inside the「代劳」composer overlay
 * to Electron Main's `browserWorkAgentRun` / `browserWorkAgentPoll` / `browserWorkAgentCancel`.
 */
export class ElectronBrowserChatTransport implements ChatTransport<BrowserUIMessage> {
  private readonly api: BrowserChatTransportApi;
  private readonly getSessionId: () => string;
  private readonly getLabels: () => BrowserChatTransportLabels;
  private readonly onSessionResolved?: (sessionId: string, title?: string) => void;
  private readonly onRunStatusChange?: (running: boolean, runId: string | null) => void;
  private readonly onStepsChange?: (steps: BrowserHumanStep[], latestLabel: string) => void;
  private readonly onPendingApprovalChange?: (pending: BrowserPendingApproval | null) => void;
  private readonly onPendingQuestionChange?: (pending: BrowserPendingQuestion | null) => void;
  private activeRunId: string | null = null;

  constructor(options: ElectronBrowserChatTransportOptions) {
    this.api = options.api ?? window.motusSeed;
    this.getSessionId = options.getSessionId;
    this.getLabels = options.getLabels ?? (() => DEFAULT_TRANSPORT_LABELS);
    this.onSessionResolved = options.onSessionResolved;
    this.onRunStatusChange = options.onRunStatusChange;
    this.onStepsChange = options.onStepsChange;
    this.onPendingApprovalChange = options.onPendingApprovalChange;
    this.onPendingQuestionChange = options.onPendingQuestionChange;
  }

  getActiveRunId(): string | null {
    return this.activeRunId;
  }

  async cancelActiveRun(): Promise<void> {
    const runId = this.activeRunId;
    if (!runId) return;
    this.activeRunId = null;
    this.onPendingApprovalChange?.(null);
    this.onPendingQuestionChange?.(null);
    this.onRunStatusChange?.(false, null);
    await this.api.browserWorkAgentCancel(runId).catch(() => undefined);
  }

  async sendMessages(options: {
    trigger: 'submit-message' | 'regenerate-message';
    chatId: string;
    messageId: string | undefined;
    messages: BrowserUIMessage[];
    abortSignal: AbortSignal | undefined;
    headers?: Record<string, string> | Headers;
    body?: object;
    metadata?: unknown;
  }): Promise<ReadableStream<UIMessageChunk>> {
    const lastUser = [...options.messages].reverse().find((m) => m.role === 'user');
    const text = lastUser ? extractTextFromUIMessage(lastUser) : '';
    const bodyRecord =
      options.body && typeof options.body === 'object' ? (options.body as Record<string, unknown>) : undefined;
    const attachments = Array.isArray(bodyRecord?.attachments)
      ? (bodyRecord.attachments as WorkbenchBuildAttachment[])
      : undefined;
    const useAnnotations = bodyRecord?.useAnnotations !== false;
    const rawPrompt = typeof bodyRecord?.rawPrompt === 'string' ? bodyRecord.rawPrompt : text;

    const currentSessionId = this.getSessionId();
    const submitted = await this.api.browserWorkAgentRun({
      prompt: rawPrompt,
      ...(currentSessionId ? { sessionId: currentSessionId } : {}),
      ...(attachments?.length ? { attachments } : {}),
      useAnnotations,
    });

    this.activeRunId = submitted.run_id;
    this.onSessionResolved?.(submitted.session_id);
    this.onRunStatusChange?.(true, submitted.run_id);
    this.onStepsChange?.([], this.getLabels().analyzingPage);

    return this.streamRun(submitted.run_id, options.abortSignal, undefined);
  }

  async reconnectToStream(): Promise<ReadableStream<UIMessageChunk> | null> {
    try {
      const state = await this.api.browserWorkGetState();
      const runId = state?.composer?.activeRunId;
      if (!runId) {
        this.activeRunId = null;
        this.onRunStatusChange?.(false, null);
        return null;
      }
      this.activeRunId = runId;
      if (state.composer.activeSessionId) {
        this.onSessionResolved?.(state.composer.activeSessionId);
      }
      this.onRunStatusChange?.(true, runId);
      const initialLabel = state.agentActivity?.stepLabel || this.getLabels().continuingTask;
      this.onStepsChange?.(
        appendHumanBrowserStep([], initialLabel, 'running'),
        initialLabel,
      );
      return this.streamRun(runId, undefined, undefined);
    } catch {
      return null;
    }
  }

  private streamRun(
    runId: string,
    abortSignal: AbortSignal | undefined,
    initialStartedAt: number | undefined,
  ): ReadableStream<UIMessageChunk> {
    const api = this.api;
    const getLabels = this.getLabels;
    const onSessionResolved = this.onSessionResolved;
    const onRunStatusChange = this.onRunStatusChange;
    const onStepsChange = this.onStepsChange;
    const onPendingApprovalChange = this.onPendingApprovalChange;
    const onPendingQuestionChange = this.onPendingQuestionChange;
    const clearActiveRun = () => {
      if (this.activeRunId === runId) this.activeRunId = null;
    };

    let closed = false;

    return new ReadableStream<UIMessageChunk>({
      cancel() {
        // Detaching overlay stream (e.g. tab/view switch) leaves the backend run alive.
        closed = true;
      },
      async start(controller) {
        let cursor = 0;
        let partCounter = 0;
        let activeTextId: string | null = null;
        let streamedAnyTextDelta = false;
        let stepOpen = false;
        let completedOnServer = false;
        let startedAt = initialStartedAt ?? Date.now();
        let syncedServerStart = initialStartedAt !== undefined;
        let lastApprovalId: string | null = null;
        let lastQuestionId: string | null = null;
        let humanPausedAt: number | null = null;
        let accumulatedHumanWaitMs = 0;
        let steps: BrowserHumanStep[] = [];
        let latestStepLabel = getLabels().analyzingPage;
        const seenToolCalls = new Set<string>();

        const safeEnqueue = (chunk: UIMessageChunk) => {
          if (closed) return;
          try {
            controller.enqueue(chunk);
          } catch {
            closed = true;
          }
        };

        const emitTimingMetadata = (pausedAt: number | null) => {
          safeEnqueue({
            type: 'message-metadata',
            messageMetadata: {
              startedAt,
              ...(accumulatedHumanWaitMs > 0 ? { pausedMs: accumulatedHumanWaitMs } : {}),
              pausedAt,
            } satisfies WorkbenchMessageMetadata,
          });
        };

        const resumeHumanWait = (resumedAt: number) => {
          if (humanPausedAt === null) return;
          accumulatedHumanWaitMs += Math.max(0, resumedAt - humanPausedAt);
          humanPausedAt = null;
          emitTimingMetadata(null);
        };

        const closeText = () => {
          if (activeTextId) {
            safeEnqueue({ type: 'text-end', id: activeTextId });
            activeTextId = null;
          }
        };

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
            messageId: `bw-run-${runId}`,
            messageMetadata: { startedAt } satisfies WorkbenchMessageMetadata,
          });
          safeEnqueue({ type: 'start-step' });
          stepOpen = true;

          while (!abortSignal?.aborted && !closed) {
            const polled = await api.browserWorkAgentPoll({ runId, after: cursor, waitMs: 3_500 });
            if (abortSignal?.aborted || closed) break;
            cursor = polled.next_cursor;

            if (!syncedServerStart) {
              const serverStart = parseTimestamp(polled.run.started_at);
              if (serverStart !== undefined) {
                startedAt = serverStart;
                syncedServerStart = true;
                emitTimingMetadata(humanPausedAt);
              }
            }

            for (const evt of polled.events as BuiltinAgentRunEvent[]) {
              const payload = evt.payload ?? {};
              switch (evt.type) {
                case 'session.title_changed': {
                  const nextTitle = typeof payload.title === 'string' ? payload.title.trim() : '';
                  if (nextTitle) {
                    onSessionResolved?.(polled.run.session_id, nextTitle);
                  }
                  break;
                }
                case 'assistant.delta': {
                  const delta = typeof payload.delta === 'string' ? payload.delta : '';
                  if (!delta) break;
                  streamedAnyTextDelta = true;
                  if (!activeTextId) {
                    activeTextId = `text-${++partCounter}`;
                    safeEnqueue({ type: 'text-start', id: activeTextId });
                  }
                  safeEnqueue({ type: 'text-delta', id: activeTextId, delta });
                  break;
                }
                case 'assistant.message': {
                  const text = typeof payload.text === 'string' ? payload.text : '';
                  if (text.trim() && !streamedAnyTextDelta) {
                    if (!activeTextId) {
                      activeTextId = `text-${++partCounter}`;
                      safeEnqueue({ type: 'text-start', id: activeTextId });
                    }
                    safeEnqueue({ type: 'text-delta', id: activeTextId, delta: text });
                    streamedAnyTextDelta = true;
                  }
                  break;
                }
                case 'tool.started': {
                  const toolCallId = String(payload.tool_call_id || `tool-${++partCounter}`);
                  const toolName = String(payload.tool_name || '');
                  if (!toolName || seenToolCalls.has(toolCallId)) break;
                  seenToolCalls.add(toolCallId);
                  closeText();
                  const inputObj =
                    payload.input && typeof payload.input === 'object' ? payload.input : {};
                  safeEnqueue({
                    type: 'tool-input-available',
                    toolCallId,
                    toolName,
                    input: inputObj,
                    dynamic: true,
                  });
                  break;
                }
                case 'tool.completed': {
                  const toolCallId = String(payload.tool_call_id || '');
                  const toolName = String(payload.tool_name || '');
                  if (!toolCallId) break;
                  if (!seenToolCalls.has(toolCallId) && toolName) {
                    seenToolCalls.add(toolCallId);
                    closeText();
                    safeEnqueue({
                      type: 'tool-input-available',
                      toolCallId,
                      toolName,
                      input: {},
                      dynamic: true,
                    });
                  }
                  const isError = payload.is_error === true;
                  if (isError) {
                    const errMsg =
                      typeof payload.output === 'string' && payload.output.trim()
                        ? userFacingErrorMessage(payload.output)
                        : typeof payload.error === 'string' && payload.error.trim()
                          ? userFacingErrorMessage(payload.error)
                          : getLabels().toolErrorFallback;
                    safeEnqueue({
                      type: 'tool-output-error',
                      toolCallId,
                      errorText: errMsg,
                      dynamic: true,
                    });
                  } else {
                    const output =
                      payload.details && typeof payload.details === 'object'
                        ? payload.details
                        : payload.output ?? { ok: true };
                    safeEnqueue({
                      type: 'tool-output-available',
                      toolCallId,
                      output,
                      dynamic: true,
                    });
                  }
                  break;
                }
                case 'browser_subagent.progress': {
                  const calls = payload.calls as
                    | Array<{ name: string; status: string }>
                    | undefined;
                  if (Array.isArray(calls) && calls.length > 0) {
                    let nextSteps: BrowserHumanStep[] = [];
                    for (const c of calls) {
                      const st: 'running' | 'ok' | 'error' =
                        c.status === 'ok' ? 'ok' : c.status === 'running' ? 'running' : 'error';
                      nextSteps = appendHumanBrowserStep(nextSteps, c.name, st);
                    }
                    steps = nextSteps;
                    latestStepLabel = calls[calls.length - 1]?.name || latestStepLabel;
                    onStepsChange?.(steps, latestStepLabel);
                  } else if (typeof payload.label === 'string' && payload.label.trim()) {
                    const phase = payload.phase;
                    if (phase === 'completed') {
                      steps = steps.map((s) => (s.status === 'running' ? { ...s, status: 'ok' as const } : s));
                      latestStepLabel = payload.label.trim();
                      onStepsChange?.(steps, latestStepLabel);
                    } else {
                      const st: 'running' | 'ok' | 'error' =
                        phase === 'failed' ? 'error' : 'running';
                      steps = appendHumanBrowserStep(steps, payload.label, st);
                      latestStepLabel = payload.label.trim();
                      onStepsChange?.(steps, latestStepLabel);
                    }
                  }
                  break;
                }
                case 'run.failed': {
                  closeText();
                  const errText =
                    typeof payload.error === 'string' && payload.error.trim()
                      ? userFacingErrorMessage(payload.error)
                      : getLabels().taskErrorFallback;
                  safeEnqueue({ type: 'error', errorText: errText });
                  break;
                }
                default:
                  break;
              }
            }

            const serverQuestion =
              polled.run.status === 'running' ? (polled.run.pending_question ?? null) : null;
            if (serverQuestion && serverQuestion.question_id !== lastQuestionId) {
              if (humanPausedAt === null) {
                humanPausedAt = Date.now();
                emitTimingMetadata(humanPausedAt);
              }
              lastQuestionId = serverQuestion.question_id;
              onPendingQuestionChange?.({ runId, question: serverQuestion });
            } else if (!serverQuestion && lastQuestionId !== null) {
              lastQuestionId = null;
              if (lastApprovalId === null) resumeHumanWait(Date.now());
              onPendingQuestionChange?.(null);
            }

            const serverApproval =
              polled.run.status === 'running' ? (polled.run.pending_capability_approval ?? null) : null;
            if (serverApproval && serverApproval.id !== lastApprovalId) {
              if (humanPausedAt === null) {
                humanPausedAt = Date.now();
                emitTimingMetadata(humanPausedAt);
              }
              lastApprovalId = serverApproval.id;
              onPendingApprovalChange?.({ runId, approval: serverApproval });
            } else if (!serverApproval && lastApprovalId !== null) {
              lastApprovalId = null;
              if (lastQuestionId === null) resumeHumanWait(Date.now());
              onPendingApprovalChange?.(null);
            }

            if (polled.run.status !== 'running') {
              if (lastQuestionId !== null) {
                lastQuestionId = null;
                onPendingQuestionChange?.(null);
              }
              if (lastApprovalId !== null) {
                lastApprovalId = null;
                onPendingApprovalChange?.(null);
              }
              steps = steps.map((s) => (s.status === 'running' ? { ...s, status: 'ok' as const } : s));
              onStepsChange?.(steps, '');

              const runStartMs = parseTimestamp(polled.run.started_at) ?? startedAt;
              const runEndMs = parseTimestamp(polled.run.completed_at) ?? Date.now();
              resumeHumanWait(runEndMs);
              completedOnServer = true;
              closeText();
              if (
                polled.run.status === 'failed' &&
                polled.run.error &&
                !polled.events.some((e) => e.type === 'run.failed')
              ) {
                safeEnqueue({ type: 'error', errorText: userFacingErrorMessage(polled.run.error) });
              }
              if (stepOpen) {
                safeEnqueue({ type: 'finish-step' });
                stepOpen = false;
              }
              const durationMs = Math.max(1000, runEndMs - runStartMs - accumulatedHumanWaitMs);
              safeEnqueue({
                type: 'finish',
                finishReason: polled.run.status === 'failed' ? 'error' : 'stop',
                messageMetadata: {
                  startedAt: runStartMs,
                  completedAt: runEndMs,
                  durationMs,
                  pausedAt: null,
                  ...(accumulatedHumanWaitMs > 0 ? { pausedMs: accumulatedHumanWaitMs } : {}),
                } satisfies WorkbenchMessageMetadata,
              });
              break;
            }
          }
        } catch (error) {
          if (lastQuestionId !== null) {
            lastQuestionId = null;
            onPendingQuestionChange?.(null);
          }
          if (lastApprovalId !== null) {
            lastApprovalId = null;
            onPendingApprovalChange?.(null);
          }
          if (!abortSignal?.aborted && !closed) {
            completedOnServer = true;
            closeText();
            safeEnqueue({
              type: 'error',
              errorText: userFacingErrorMessage(error instanceof Error ? error.message : String(error)),
            });
          }
        } finally {
          abortSignal?.removeEventListener('abort', onAbort);
          if (completedOnServer) {
            clearActiveRun();
            onRunStatusChange?.(false, null);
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

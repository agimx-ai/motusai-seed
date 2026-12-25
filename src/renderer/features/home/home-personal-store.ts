import { useSyncExternalStore } from 'react';
import { toast } from '@motus-ai/seed-sdk';
import type {
  BuiltinAgentPendingCapabilityApproval,
  BuiltinAgentPendingQuestion,
} from '../../../shared/agent-runtime';
import type { WorkbenchBuildAttachment } from '../../../shared/contracts';
import { userFacingErrorMessage } from '../../lib/errors';

export type PersonalToolStep = {
  id: string;
  name: string;
  label: string;
  status: 'running' | 'done' | 'error';
};

export type PersonalTurn = {
  id: string;
  prompt: string;
  displayPrompt?: string;
  attachedNames?: string[];
  /** Transient natural narration spoken by the Agent itself while checking tools in the background */
  liveNote?: string;
  reply: string;
  steps: PersonalToolStep[];
  error?: string;
};

export type HomePersonalPersistedMode = 'idle' | 'thinking' | 'reply';

export type HomePersonalLiveCallbacks = {
  onOutcomeMutated?: () => void;
  onTurnStarted?: (turnId: string) => void;
  onAssistantDelta?: (turnId: string, delta: string) => void;
  onAssistantMessage?: (turnId: string, text: string, stopReason?: string) => void;
  onTurnFinished?: (turnId: string) => void;
};

export type HomePersonalScopeState = {
  mode: HomePersonalPersistedMode;
  turns: PersonalTurn[];
  sessionId?: string;
  activeRunId: string | null;
  running: boolean;
  pendingApproval: BuiltinAgentPendingCapabilityApproval | null;
  pendingQuestion: BuiltinAgentPendingQuestion | null;
  busyAction: boolean;
};

const MAX_CACHED_SESSIONS = 24;

type ScopeRuntime = {
  scopeKey: string;
  state: HomePersonalScopeState;
  pollAbort: AbortController | null;
  listeners: Set<() => void>;
  callbacks: HomePersonalLiveCallbacks | null;
  homeMounted: boolean;
  notifiedInteractionId: string | null;
  /** In-memory hot cache of completed turns keyed by sessionId so Memory -> Recent opens instantaneously */
  sessionCache: Map<string, PersonalTurn>;
};

const scopes = new Map<string, ScopeRuntime>();
let navigateHomeHandler: (() => void) | null = null;
let latestActiveScopeKey: string | null = null;

function createInitialScopeState(): HomePersonalScopeState {
  return {
    mode: 'idle',
    turns: [],
    sessionId: undefined,
    activeRunId: null,
    running: false,
    pendingApproval: null,
    pendingQuestion: null,
    busyAction: false,
  };
}

function getOrCreateScope(scopeKey: string): ScopeRuntime {
  const key = scopeKey.trim() || 'default';
  let runtime = scopes.get(key);
  if (!runtime) {
    runtime = {
      scopeKey: key,
      state: createInitialScopeState(),
      pollAbort: null,
      listeners: new Set(),
      callbacks: null,
      homeMounted: false,
      notifiedInteractionId: null,
      sessionCache: new Map(),
    };
    scopes.set(key, runtime);
  }
  return runtime;
}

function emitScope(runtime: ScopeRuntime): void {
  for (const listener of runtime.listeners) {
    listener();
  }
}

function updateScopeState(
  runtime: ScopeRuntime,
  updater: (prev: HomePersonalScopeState) => HomePersonalScopeState,
): HomePersonalScopeState {
  const next = updater(runtime.state);
  if (next === runtime.state) return next;
  runtime.state = next;
  emitScope(runtime);
  return next;
}

function cacheCompletedTurn(
  runtime: ScopeRuntime,
  turn: PersonalTurn,
  sessionId: string | undefined,
): void {
  if (!sessionId || !turn.reply.trim()) return;
  runtime.sessionCache.delete(sessionId);
  runtime.sessionCache.set(sessionId, {
    ...turn,
    liveNote: undefined,
    steps: [],
  });
  while (runtime.sessionCache.size > MAX_CACHED_SESSIONS) {
    const oldestKey = runtime.sessionCache.keys().next().value;
    if (oldestKey === undefined) break;
    runtime.sessionCache.delete(oldestKey);
  }
}

function stopScopePolling(runtime: ScopeRuntime): void {
  runtime.pollAbort?.abort();
  runtime.pollAbort = null;
}

function shortPromptLabel(turn: PersonalTurn | undefined): string {
  const raw = (turn?.displayPrompt ?? turn?.prompt ?? '').trim();
  if (!raw) return '刚才的问题';
  return raw.length > 24 ? `${raw.slice(0, 24)}…` : raw;
}

function notifyOffPageIfNeeded(
  runtime: ScopeRuntime,
  kind: 'completed' | 'failed' | 'interaction',
  turn: PersonalTurn | undefined,
  interactionId?: string,
): void {
  if (runtime.homeMounted) return;
  if (latestActiveScopeKey && latestActiveScopeKey !== runtime.scopeKey) return;

  const openHomeAction = navigateHomeHandler
    ? {
        label: '去看看',
        onClick: () => {
          navigateHomeHandler?.();
        },
      }
    : undefined;

  if (kind === 'interaction') {
    if (!interactionId || runtime.notifiedInteractionId === interactionId) return;
    runtime.notifiedInteractionId = interactionId;
    toast.info('小黑有一步需要你确认', {
      id: `home-personal-interaction:${interactionId}`,
      description: `关于「${shortPromptLabel(turn)}」`,
      ...(openHomeAction ? { action: openHomeAction } : {}),
    });
    return;
  }

  if (kind === 'failed') {
    const errText = turn?.error ? userFacingErrorMessage(turn.error) : '执行遇到问题';
    toast.error(`小黑处理「${shortPromptLabel(turn)}」未完成`, {
      id: `home-personal-done:${turn?.id ?? runtime.scopeKey}`,
      description: errText,
      ...(openHomeAction ? { action: openHomeAction } : {}),
    });
    return;
  }

  const snippet = (turn?.reply ?? '').replace(/\s+/g, ' ').trim();
  toast.success(`小黑已查好「${shortPromptLabel(turn)}」`, {
    id: `home-personal-done:${turn?.id ?? runtime.scopeKey}`,
    ...(snippet ? { description: snippet.length > 52 ? `${snippet.slice(0, 52)}…` : snippet } : {}),
    ...(openHomeAction ? { action: openHomeAction } : {}),
  });
}

async function pollScopeRun(runtime: ScopeRuntime, runId: string, turnId: string): Promise<void> {
  stopScopePolling(runtime);
  const abort = new AbortController();
  runtime.pollAbort = abort;
  runtime.notifiedInteractionId = null;
  let cursor = 0;

  try {
    while (!abort.signal.aborted) {
      const polled = await window.motusSeed.homePersonalPoll({
        runId,
        after: cursor,
        waitMs: 5_000,
      });
      if (abort.signal.aborted) return;
      cursor = polled.next_cursor;

      const nextApproval = polled.run.pending_capability_approval ?? null;
      const nextQuestion = polled.run.pending_question ?? null;

      if (polled.events.length > 0) {
        for (const ev of polled.events) {
          const payload = ev.payload ?? {};
          if (ev.type === 'assistant.delta' && typeof payload.delta === 'string' && payload.delta) {
            runtime.callbacks?.onAssistantDelta?.(turnId, payload.delta);
          } else if (
            ev.type === 'assistant.message' &&
            typeof payload.text === 'string' &&
            payload.text.trim()
          ) {
            const stopReason = typeof payload.stop_reason === 'string' ? payload.stop_reason : undefined;
            runtime.callbacks?.onAssistantMessage?.(turnId, payload.text.trim(), stopReason);
          }
        }
      }

      updateScopeState(runtime, (prev) => {
        let nextTurns = prev.turns;
        if (polled.events.length > 0) {
          nextTurns = prev.turns.map((turn) => {
            if (turn.id !== turnId) return turn;
            let reply = turn.reply;
            let liveNote = turn.liveNote;
            const steps = [...turn.steps];
            let error = turn.error;

            for (const ev of polled.events) {
              const payload = ev.payload ?? {};
              if (ev.type === 'assistant.started') {
                if (reply.trim() && steps.some((s) => s.name !== 'ask_user')) {
                  liveNote = reply.trim();
                  reply = '';
                }
              } else if (ev.type === 'assistant.delta' && typeof payload.delta === 'string') {
                reply += payload.delta;
                if (reply.trim()) {
                  liveNote = undefined;
                }
              } else if (
                ev.type === 'assistant.message' &&
                typeof payload.text === 'string' &&
                payload.text.trim()
              ) {
                const text = payload.text.trim();
                const stopReason = typeof payload.stop_reason === 'string' ? payload.stop_reason : '';
                if (stopReason === 'toolUse' && !polled.run.pending_question) {
                  liveNote = text;
                  reply = '';
                } else {
                  reply = text;
                  liveNote = undefined;
                }
              } else if (ev.type === 'tool.started') {
                const toolId = String(payload.tool_call_id ?? `${Date.now()}-${steps.length}`);
                const toolName = String(payload.tool_name ?? 'tool');
                if (toolName === 'ask_user') {
                  if (!reply.trim() && liveNote) {
                    reply = liveNote;
                    liveNote = undefined;
                  }
                } else if (reply.trim()) {
                  liveNote = reply.trim();
                  reply = '';
                }
                if (!steps.some((s) => s.id === toolId)) {
                  steps.push({
                    id: toolId,
                    name: toolName,
                    label: toolName,
                    status: 'running',
                  });
                }
              } else if (ev.type === 'tool.completed') {
                const toolId = String(payload.tool_call_id ?? '');
                const isError = payload.is_error === true;
                const idx = steps.findIndex((s) => s.id === toolId);
                if (idx >= 0) {
                  steps[idx] = { ...steps[idx]!, status: isError ? 'error' : 'done' };
                }
              } else if (ev.type === 'run.failed' && typeof payload.error === 'string') {
                error = payload.error;
              }
            }

            return {
              ...turn,
              reply,
              ...(liveNote ? { liveNote } : { liveNote: undefined }),
              steps,
              ...(error ? { error } : {}),
            };
          });
        }

        const currentTurn = nextTurns.find((t) => t.id === turnId);
        const shouldRevealReply =
          prev.mode === 'thinking' &&
          (Boolean(currentTurn?.reply) ||
            Boolean(currentTurn?.liveNote) ||
            Boolean(currentTurn?.error) ||
            Boolean(nextApproval) ||
            Boolean(nextQuestion) ||
            Boolean(currentTurn && currentTurn.steps.length > 0));

        return {
          ...prev,
          mode: shouldRevealReply ? 'reply' : prev.mode,
          turns: nextTurns,
          pendingApproval: nextApproval,
          pendingQuestion: nextQuestion,
        };
      });

      const activeTurn = runtime.state.turns.find((t) => t.id === turnId);
      if (nextApproval) {
        notifyOffPageIfNeeded(runtime, 'interaction', activeTurn, `approval:${nextApproval.id}`);
      } else if (nextQuestion && nextQuestion.questions.length > 0) {
        runtime.callbacks?.onTurnFinished?.(turnId);
        notifyOffPageIfNeeded(
          runtime,
          'interaction',
          activeTurn,
          `question:${nextQuestion.question_id}`,
        );
      }

      if (polled.run.status !== 'running') {
        runtime.callbacks?.onTurnFinished?.(turnId);
        let finalizedTurn: PersonalTurn | undefined;
        updateScopeState(runtime, (prev) => {
          const nextTurns = prev.turns.map((turn) => {
            if (turn.id !== turnId) return turn;
            const finalReply = turn.reply.trim() || turn.liveNote || '';
            const finalError =
              polled.run.status === 'failed' && polled.run.error
                ? polled.run.error || '执行失败'
                : turn.error;
            const nextTurn: PersonalTurn = {
              ...turn,
              reply: finalReply,
              liveNote: undefined,
              ...(finalError ? { error: finalError } : {}),
            };
            finalizedTurn = nextTurn;
            return nextTurn;
          });
          return {
            ...prev,
            mode: prev.turns.length > 0 ? 'reply' : prev.mode,
            turns: nextTurns,
            running: false,
            activeRunId: null,
            pendingApproval: null,
            pendingQuestion: null,
          };
        });

        if (finalizedTurn) {
          cacheCompletedTurn(runtime, finalizedTurn, runtime.state.sessionId);
        }

        if (polled.run.status === 'failed' || finalizedTurn?.error) {
          notifyOffPageIfNeeded(runtime, 'failed', finalizedTurn);
        } else if (finalizedTurn?.reply) {
          notifyOffPageIfNeeded(runtime, 'completed', finalizedTurn);
        }

        runtime.callbacks?.onOutcomeMutated?.();
        return;
      }
    }
  } catch (err) {
    if (abort.signal.aborted) return;
    const msg = err instanceof Error ? err.message : String(err);
    let failedTurn: PersonalTurn | undefined;
    updateScopeState(runtime, (prev) => {
      const nextTurns = prev.turns.map((turn) => {
        if (turn.id !== turnId) return turn;
        const nextTurn = { ...turn, error: msg };
        failedTurn = nextTurn;
        return nextTurn;
      });
      return {
        ...prev,
        mode: prev.turns.length > 0 ? 'reply' : prev.mode,
        turns: nextTurns,
        running: false,
        activeRunId: null,
      };
    });
    if (failedTurn) {
      notifyOffPageIfNeeded(runtime, 'failed', failedTurn);
    }
  }
}

export function registerHomeNavigateHandler(handler: (() => void) | null): void {
  navigateHomeHandler = handler;
}

export function setHomePersonalActiveScope(scopeKey: string): void {
  latestActiveScopeKey = scopeKey.trim() || 'default';
}

export function setHomePersonalMounted(
  scopeKey: string,
  mounted: boolean,
  callbacks: HomePersonalLiveCallbacks | null,
): void {
  const runtime = getOrCreateScope(scopeKey);
  runtime.homeMounted = mounted;
  runtime.callbacks = mounted ? callbacks : null;
  if (mounted) {
    latestActiveScopeKey = runtime.scopeKey;
  }
}

export function syncHomePersonalCallbacks(
  scopeKey: string,
  callbacks: HomePersonalLiveCallbacks,
): void {
  const runtime = getOrCreateScope(scopeKey);
  if (runtime.homeMounted) {
    runtime.callbacks = callbacks;
  }
}

export function getHomePersonalScopeSnapshot(scopeKey: string): HomePersonalScopeState {
  return getOrCreateScope(scopeKey).state;
}

export function subscribeHomePersonalScope(
  scopeKey: string,
  listener: () => void,
): () => void {
  const runtime = getOrCreateScope(scopeKey);
  runtime.listeners.add(listener);
  return () => {
    runtime.listeners.delete(listener);
  };
}

export function useHomePersonalScopeState(scopeKey: string): HomePersonalScopeState {
  return useSyncExternalStore(
    (listener) => subscribeHomePersonalScope(scopeKey, listener),
    () => getHomePersonalScopeSnapshot(scopeKey),
    () => getHomePersonalScopeSnapshot(scopeKey),
  );
}

export async function runHomePersonalPrompt(
  scopeKey: string,
  text: string,
  continueSession = false,
  displayText?: string,
  attachments?: WorkbenchBuildAttachment[],
  attachedNames?: string[],
): Promise<void> {
  const runtime = getOrCreateScope(scopeKey);
  const clean = text.trim();
  const outgoingAttachments = attachments && attachments.length > 0 ? attachments : undefined;
  if (!clean && !outgoingAttachments) return;

  const cleanDisplay = displayText?.trim();
  const names =
    attachedNames && attachedNames.length > 0
      ? attachedNames
      : (outgoingAttachments ?? [])
          .map((item) => ('name' in item && typeof item.name === 'string' ? item.name.trim() : ''))
          .filter(Boolean);
  const fallbackDisplay =
    names.length === 1
      ? `查看「${names[0]}」`
      : names.length > 1
        ? `查看这 ${names.length} 个文件`
        : clean;
  const turnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const nextTurn: PersonalTurn = {
    id: turnId,
    prompt: clean || fallbackDisplay,
    ...(cleanDisplay ? { displayPrompt: cleanDisplay } : {}),
    ...(names.length > 0 ? { attachedNames: names } : {}),
    reply: '',
    steps: [],
  };

  const existingSessionId = runtime.state.sessionId;
  stopScopePolling(runtime);
  updateScopeState(runtime, (prev) => ({
    ...prev,
    mode: 'thinking',
    turns: continueSession ? [...prev.turns, nextTurn] : [nextTurn],
    running: true,
    pendingApproval: null,
    pendingQuestion: null,
  }));

  runtime.callbacks?.onTurnStarted?.(turnId);
  const eventLabel = (clean || fallbackDisplay).slice(0, 80);
  void window.motusSeed
    .homeRecordEvent({
      kind: 'home.chat_prompt',
      pattern_key: `home.command:${eventLabel.slice(0, 48)}`,
      label: eventLabel,
    })
    .catch(() => undefined);

  try {
    const res = await window.motusSeed.homePersonalRun({
      prompt: clean,
      ...(continueSession && existingSessionId ? { sessionId: existingSessionId } : {}),
      ...(outgoingAttachments ? { attachments: outgoingAttachments } : {}),
    });
    updateScopeState(runtime, (prev) => ({
      ...prev,
      sessionId: res.session_id,
      activeRunId: res.run_id,
    }));
    void pollScopeRun(runtime, res.run_id, turnId);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    updateScopeState(runtime, (prev) => ({
      ...prev,
      mode: 'reply',
      turns: prev.turns.map((turn) => (turn.id === turnId ? { ...turn, error: msg } : turn)),
      running: false,
      activeRunId: null,
    }));
  }
}

export function stopHomePersonalRun(scopeKey: string): void {
  const runtime = getOrCreateScope(scopeKey);
  if (runtime.state.activeRunId && runtime.state.running) {
    void window.motusSeed.homePersonalCancel(runtime.state.activeRunId).catch(() => undefined);
  }
  stopScopePolling(runtime);
  updateScopeState(runtime, (prev) => ({
    ...prev,
    running: false,
    activeRunId: null,
  }));
}

export function resetHomePersonalScope(scopeKey: string): void {
  const runtime = getOrCreateScope(scopeKey);
  if (runtime.state.activeRunId && runtime.state.running) {
    void window.motusSeed.homePersonalCancel(runtime.state.activeRunId).catch(() => undefined);
  }
  stopScopePolling(runtime);
  runtime.notifiedInteractionId = null;
  updateScopeState(runtime, (prev) => ({
    ...prev,
    mode: 'idle',
    turns: [],
    sessionId: undefined,
    activeRunId: null,
    running: false,
    pendingApproval: null,
    pendingQuestion: null,
  }));
}

export type HomePersonalApprovalDecision = {
  allowed: boolean;
  allowForRun?: boolean;
  feedback?: string;
};

export async function resolveHomePersonalApproval(
  scopeKey: string,
  decision: boolean | HomePersonalApprovalDecision,
): Promise<void> {
  const runtime = getOrCreateScope(scopeKey);
  const { activeRunId, pendingApproval, busyAction } = runtime.state;
  if (!activeRunId || !pendingApproval || busyAction) return;
  const payload =
    typeof decision === 'boolean' ? { allowed: decision } : decision;
  updateScopeState(runtime, (prev) => ({ ...prev, busyAction: true }));
  try {
    await window.motusSeed.homePersonalResolveApproval({
      runId: activeRunId,
      approvalId: pendingApproval.id,
      allowed: payload.allowed,
      ...(payload.allowForRun !== undefined ? { allowForRun: payload.allowForRun } : {}),
      ...(payload.feedback !== undefined ? { feedback: payload.feedback } : {}),
    });
    updateScopeState(runtime, (prev) => ({ ...prev, pendingApproval: null }));
  } catch (err) {
    // Gracefully clear stale/timed-out approval cards so the UI never hangs indefinitely
    updateScopeState(runtime, (prev) => ({ ...prev, pendingApproval: null }));
    toast.error(userFacingErrorMessage(err));
  } finally {
    updateScopeState(runtime, (prev) => ({ ...prev, busyAction: false }));
  }
}

export async function answerHomePersonalQuestion(
  scopeKey: string,
  questionItemId: string,
  questionText: string,
  answer: { optionLabel?: string; otherText?: string },
): Promise<void> {
  const runtime = getOrCreateScope(scopeKey);
  const { activeRunId, pendingQuestion, busyAction, turns } = runtime.state;
  if (!activeRunId || !pendingQuestion || busyAction) return;
  const selected = answer.optionLabel?.trim() ? [answer.optionLabel.trim()] : [];
  const otherText = answer.otherText?.trim() || '';
  if (selected.length === 0 && !otherText) return;

  updateScopeState(runtime, (prev) => ({ ...prev, busyAction: true }));
  try {
    const res = await window.motusSeed.homePersonalAnswerQuestion({
      runId: activeRunId,
      questionId: pendingQuestion.question_id,
      answers: [
        {
          question_id: questionItemId,
          question: questionText,
          selected,
          ...(otherText ? { other_text: otherText } : {}),
        },
      ],
    });
    updateScopeState(runtime, (prev) => ({ ...prev, pendingQuestion: null }));
    if (res.resumed_run_id && turns.length > 0) {
      const targetTurnId = turns[turns.length - 1]!.id;
      updateScopeState(runtime, (prev) => ({
        ...prev,
        turns: prev.turns.map((turn) =>
          turn.id === targetTurnId ? { ...turn, reply: '', liveNote: undefined } : turn,
        ),
        activeRunId: res.resumed_run_id ?? null,
        running: true,
      }));
      runtime.callbacks?.onTurnStarted?.(targetTurnId);
      void pollScopeRun(runtime, res.resumed_run_id, targetTurnId);
    }
  } finally {
    updateScopeState(runtime, (prev) => ({ ...prev, busyAction: false }));
  }
}

export function getCachedHomePersonalTurnBySession(
  scopeKey: string,
  sessionId: string,
): PersonalTurn | undefined {
  return getOrCreateScope(scopeKey).sessionCache.get(sessionId);
}

export function restoreHomePersonalTurn(
  scopeKey: string,
  turn: Omit<PersonalTurn, 'steps'>,
  sessionId?: string,
): void {
  const runtime = getOrCreateScope(scopeKey);
  if (runtime.state.activeRunId && runtime.state.running) {
    void window.motusSeed.homePersonalCancel(runtime.state.activeRunId).catch(() => undefined);
  }
  stopScopePolling(runtime);
  const restored: PersonalTurn = {
    ...turn,
    liveNote: undefined,
    steps: [],
  };
  updateScopeState(runtime, (prev) => ({
    ...prev,
    mode: 'reply',
    turns: [restored],
    sessionId,
    activeRunId: null,
    running: false,
    pendingApproval: null,
    pendingQuestion: null,
  }));
}

export function resetHomePersonalStoreForTests(): void {
  for (const runtime of scopes.values()) {
    stopScopePolling(runtime);
    runtime.listeners.clear();
    runtime.sessionCache.clear();
  }
  scopes.clear();
  navigateHomeHandler = null;
  latestActiveScopeKey = null;
}

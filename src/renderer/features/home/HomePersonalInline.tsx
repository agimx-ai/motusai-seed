import {
  ArrowDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type RefObject,
} from 'react';
import { MarkdownContent } from '@motus-ai/seed-sdk/react';
import type {
  BuiltinAgentPendingCapabilityApproval,
  BuiltinAgentPendingQuestion,
} from '../../../shared/agent-runtime';
import { userFacingErrorMessage } from '../../lib/errors';
import { WorkbenchVoiceBeam } from '../workbench/WorkbenchVoiceBeam';
import type { WorkbenchVoiceState } from '../workbench/use-workbench-voice';

export type PersonalToolStep = {
  id: string;
  name: string;
  label: string;
  status: 'running' | 'done' | 'error';
};

export type PersonalTurn = {
  id: string;
  prompt: string;
  reply: string;
  steps: PersonalToolStep[];
  error?: string;
};

const TOOL_LABELS: Record<string, string> = {
  personal_home_briefing: '读取今日简报',
  personal_list_workbenches: '读取工作台列表',
  personal_query_workbench: '查询工作台数据',
  personal_open_workbench: '打开工作台',
  personal_list_workmate_rooms: '读取搭子群聊',
  personal_read_workmate_room: '读取群聊上下文',
  personal_send_workmate_message: '发送搭子消息',
  personal_decide_workmate_receipt: '处理搭子回执',
  personal_list_meetings: '读取最近面聊',
  personal_read_meeting: '读取面聊纪要',
  personal_list_automations: '读取定时任务',
  personal_create_automation: '创建定时任务',
  personal_update_automation: '更新定时任务',
  personal_delete_automation: '删除定时任务',
  get_current_time: '校对当前时间',
  search_memories: '检索个人记忆',
  load_plugin_tools: '加载插件工具',
};

function labelForTool(name: string): string {
  return TOOL_LABELS[name] || name.replace(/^personal_/, '').replace(/_/g, ' ');
}

export function useHomePersonalAgent({
  onOutcomeMutated,
}: {
  onOutcomeMutated: () => void;
}) {
  const [turns, setTurns] = useState<PersonalTurn[]>([]);
  const [sessionId, setSessionId] = useState<string | undefined>(undefined);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [pendingApproval, setPendingApproval] =
    useState<BuiltinAgentPendingCapabilityApproval | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<BuiltinAgentPendingQuestion | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const pollAbortRef = useRef<AbortController | null>(null);
  const onOutcomeMutatedRef = useRef(onOutcomeMutated);
  onOutcomeMutatedRef.current = onOutcomeMutated;

  const stopPolling = useCallback(() => {
    pollAbortRef.current?.abort();
    pollAbortRef.current = null;
  }, []);

  useEffect(() => () => stopPolling(), [stopPolling]);

  const pollRun = useCallback(
    async (runId: string, turnId: string) => {
      stopPolling();
      const abort = new AbortController();
      pollAbortRef.current = abort;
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

          setPendingApproval(polled.run.pending_capability_approval ?? null);
          setPendingQuestion(polled.run.pending_question ?? null);

          if (polled.events.length > 0) {
            setTurns((prev) =>
              prev.map((turn) => {
                if (turn.id !== turnId) return turn;
                let reply = turn.reply;
                const steps = [...turn.steps];
                let error = turn.error;

                for (const ev of polled.events) {
                  const payload = ev.payload ?? {};
                  if (ev.type === 'assistant.delta' && typeof payload.delta === 'string') {
                    reply += payload.delta;
                  } else if (
                    ev.type === 'assistant.message' &&
                    typeof payload.text === 'string' &&
                    payload.text.trim()
                  ) {
                    reply = payload.text;
                  } else if (ev.type === 'tool.started') {
                    const toolId = String(payload.tool_call_id ?? `${Date.now()}-${steps.length}`);
                    const toolName = String(payload.tool_name ?? 'tool');
                    if (!steps.some((s) => s.id === toolId)) {
                      steps.push({
                        id: toolId,
                        name: toolName,
                        label: labelForTool(toolName),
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
                return { ...turn, reply, steps, ...(error ? { error } : {}) };
              }),
            );
          }

          if (polled.run.status !== 'running') {
            if (polled.run.status === 'failed' && polled.run.error) {
              setTurns((prev) =>
                prev.map((turn) =>
                  turn.id === turnId ? { ...turn, error: polled.run.error || '执行失败' } : turn,
                ),
              );
            }
            setRunning(false);
            setActiveRunId(null);
            setPendingApproval(null);
            setPendingQuestion(null);
            onOutcomeMutatedRef.current();
            return;
          }
        }
      } catch (err) {
        if (abort.signal.aborted) return;
        const msg = err instanceof Error ? err.message : String(err);
        setTurns((prev) =>
          prev.map((turn) => (turn.id === turnId ? { ...turn, error: msg } : turn)),
        );
        setRunning(false);
        setActiveRunId(null);
      }
    },
    [stopPolling],
  );

  const runPrompt = useCallback(
    async (text: string, continueSession = false) => {
      const clean = text.trim();
      if (!clean) return;
      const turnId = `turn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setTurns((prev) =>
        continueSession
          ? [...prev, { id: turnId, prompt: clean, reply: '', steps: [] }]
          : [{ id: turnId, prompt: clean, reply: '', steps: [] }],
      );
      setRunning(true);
      setPendingApproval(null);
      setPendingQuestion(null);
      void window.motusSeed
        .homeRecordEvent({
          kind: 'home.chat_prompt',
          pattern_key: `home.command:${clean.slice(0, 48)}`,
          label: clean.slice(0, 80),
        })
        .catch(() => undefined);

      try {
        const res = await window.motusSeed.homePersonalRun({
          prompt: clean,
          ...(continueSession && sessionId ? { sessionId } : {}),
        });
        setSessionId(res.session_id);
        setActiveRunId(res.run_id);
        void pollRun(res.run_id, turnId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setTurns((prev) =>
          prev.map((turn) => (turn.id === turnId ? { ...turn, error: msg } : turn)),
        );
        setRunning(false);
      }
    },
    [pollRun, sessionId],
  );

  const stop = useCallback(() => {
    if (activeRunId && running) {
      void window.motusSeed.homePersonalCancel(activeRunId).catch(() => undefined);
    }
    stopPolling();
    setRunning(false);
    setActiveRunId(null);
  }, [activeRunId, running, stopPolling]);

  const reset = useCallback(() => {
    if (activeRunId && running) {
      void window.motusSeed.homePersonalCancel(activeRunId).catch(() => undefined);
    }
    stopPolling();
    setTurns([]);
    setSessionId(undefined);
    setActiveRunId(null);
    setRunning(false);
    setPendingApproval(null);
    setPendingQuestion(null);
  }, [activeRunId, running, stopPolling]);

  const resolveApproval = useCallback(
    async (allowed: boolean) => {
      if (!activeRunId || !pendingApproval || busyAction) return;
      setBusyAction(true);
      try {
        await window.motusSeed.homePersonalResolveApproval({
          runId: activeRunId,
          approvalId: pendingApproval.id,
          allowed,
        });
        setPendingApproval(null);
      } finally {
        setBusyAction(false);
      }
    },
    [activeRunId, busyAction, pendingApproval],
  );

  const answerQuestion = useCallback(
    async (questionItemId: string, questionText: string, optionLabel: string) => {
      if (!activeRunId || !pendingQuestion || busyAction) return;
      setBusyAction(true);
      try {
        const res = await window.motusSeed.homePersonalAnswerQuestion({
          runId: activeRunId,
          questionId: pendingQuestion.question_id,
          answers: [{ question_id: questionItemId, question: questionText, selected: [optionLabel] }],
        });
        setPendingQuestion(null);
        if (res.resumed_run_id && turns.length > 0) {
          setActiveRunId(res.resumed_run_id);
          setRunning(true);
          void pollRun(res.resumed_run_id, turns[turns.length - 1]!.id);
        }
      } finally {
        setBusyAction(false);
      }
    },
    [activeRunId, busyAction, pendingQuestion, pollRun, turns],
  );

  return {
    turns,
    running,
    pendingApproval,
    pendingQuestion,
    busyAction,
    runPrompt,
    stop,
    reset,
    resolveApproval,
    answerQuestion,
  };
}

/** Reactive 5-bar waveform driven by real microphone levelRef (falls back to subtle idle wave) */
function LiveVoiceWave({
  levelRef,
  active,
}: {
  levelRef: RefObject<number>;
  active: boolean;
}) {
  const [heights, setHeights] = useState([6, 12, 16, 11, 7]);

  useEffect(() => {
    if (!active) return;
    let raf = 0;
    const weights = [0.55, 0.9, 1.0, 0.85, 0.6];
    const phases = [0, 1.1, 2.2, 3.3, 4.4];
    const loop = (now: number) => {
      const level = Math.max(0, Math.min(1, levelRef.current ?? 0));
      if (level > 0.02) {
        setHeights(
          weights.map((w, i) => {
            const jitter = 0.85 + 0.15 * Math.sin(now * 0.015 + phases[i]!);
            return Math.round(5 + level * 15 * w * jitter);
          }),
        );
      } else {
        setHeights(
          weights.map((w, i) =>
            Math.round(5 + (0.22 + 0.18 * Math.sin(now * 0.008 + phases[i]!)) * 14 * w),
          ),
        );
      }
      raf = window.requestAnimationFrame(loop);
    };
    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [active, levelRef]);

  return (
    <div className="flex h-[18px] shrink-0 items-center gap-[3px]" aria-hidden="true">
      {heights.map((h, i) => (
        <span
          key={i}
          className="home-voice-wave-bar"
          style={{ height: `${h}px` }}
        />
      ))}
    </div>
  );
}

export function HomeComposerBeamPill({
  mode,
  resolvedTheme,
  reducedMotion,
  voiceState,
  levelRef,
  statusText,
  inputValue,
  onInputChange,
  onSubmitText,
  onDismiss,
  inputRef,
}: {
  mode: 'voice' | 'typing' | 'thinking';
  resolvedTheme: 'light' | 'dark';
  reducedMotion: boolean;
  voiceState: WorkbenchVoiceState;
  levelRef: RefObject<number>;
  statusText: string;
  inputValue: string;
  onInputChange: (val: string) => void;
  onSubmitText: (e: FormEvent) => void;
  onDismiss: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const beamId = resolvedTheme === 'dark' ? 'home-composer-dark' : 'home-composer-light';
  const isListening = mode === 'voice' && (voiceState === 'starting' || voiceState === 'listening');
  const isTranscribing = mode === 'voice' && voiceState === 'transcribing';

  const pillContent = (
    <div
      data-beam={beamId}
      data-active=""
      className="relative w-full max-w-[560px] rounded-[24px] border border-border/80 bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-12px_rgba(15,23,42,0.1)] dark:bg-[#14171d] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.65)]"
      style={{ ['--home-composer-radius' as string]: '24px' }}
    >
      <div data-beam-bloom="" aria-hidden="true" />

      {mode === 'typing' ? (
        <form
          onSubmit={onSubmitText}
          className="relative z-[2] flex min-h-[46px] items-center gap-2.5 px-4 py-2"
        >
          <input
            ref={inputRef}
            type="text"
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            placeholder="交代一件事给小黑，回车执行（Esc 取消）…"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-foreground outline-none placeholder:text-muted-foreground/75"
          />
          <button
            type="submit"
            disabled={!inputValue.trim()}
            className="inline-flex h-7 shrink-0 items-center rounded-full bg-foreground px-3.5 text-[12px] font-medium text-background transition-opacity hover:opacity-88 disabled:opacity-35"
          >
            执行
          </button>
        </form>
      ) : (
        <div className="relative z-[2] flex min-h-[46px] items-center gap-3 px-4 py-2">
          {isListening && <LiveVoiceWave levelRef={levelRef} active={isListening} />}

          <span className="min-w-0 flex-1 truncate text-[13.5px] text-foreground">
            {statusText}
          </span>

          <button
            type="button"
            onClick={onDismiss}
            className="shrink-0 rounded-md px-2 py-1 text-[11.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            Esc 取消
          </button>
        </div>
      )}
    </div>
  );

  // Layer native WorkbenchVoiceBeam during active microphone capture / transcription so real audio levels drive glow
  if (mode === 'voice') {
    return (
      <div className="flex w-full justify-center">
        <WorkbenchVoiceBeam
          active={isListening}
          processing={isTranscribing}
          levelRef={levelRef}
          theme={resolvedTheme}
          reducedMotion={reducedMotion}
          type="pill"
          roundedClassName="rounded-[24px]"
          className="w-full max-w-[560px]"
        >
          {pillContent}
        </WorkbenchVoiceBeam>
      </div>
    );
  }

  return <div className="flex w-full justify-center">{pillContent}</div>;
}

function StepsDisclosure({ steps, running }: { steps: PersonalToolStep[]; running: boolean }) {
  const [expanded, setExpanded] = useState(false);
  if (steps.length === 0) return null;

  const activeStep = steps.find((s) => s.status === 'running');
  const failedCount = steps.filter((s) => s.status === 'error').length;
  const summaryLabel = activeStep
    ? `正在${activeStep.label}…`
    : failedCount > 0
      ? `执行了 ${steps.length} 步（${failedCount} 步异常）`
      : `已完成 ${steps.length} 项调度`;

  return (
    <div className="text-[12px]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="inline-flex items-center gap-1.5 rounded-lg py-0.5 text-muted-foreground transition-colors hover:text-foreground"
      >
        {activeStep || running ? (
          <Loader2 size={12} className="animate-spin text-foreground/70" />
        ) : (
          <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400" />
        )}
        <span>{summaryLabel}</span>
        {expanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>

      {expanded && (
        <ul className="mt-1.5 mb-0 list-none space-y-1 border-l border-border/70 pl-3">
          {steps.map((step) => (
            <li key={step.id} className="flex items-center gap-2 text-[11.5px] text-muted-foreground">
              {step.status === 'running' && <Loader2 size={10} className="animate-spin" />}
              {step.status === 'done' && (
                <CheckCircle2 size={10} className="text-emerald-600 dark:text-emerald-400" />
              )}
              {step.status === 'error' && <XCircle size={10} className="text-red-500" />}
              <span>{step.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function HomeInlineReplyCard({
  turns,
  running,
  resolvedTheme,
  pendingApproval,
  pendingQuestion,
  busyAction,
  onStop,
  onDismiss,
  onResolveApproval,
  onAnswerQuestion,
}: {
  turns: PersonalTurn[];
  running: boolean;
  resolvedTheme: 'light' | 'dark';
  pendingApproval: BuiltinAgentPendingCapabilityApproval | null;
  pendingQuestion: BuiltinAgentPendingQuestion | null;
  busyAction: boolean;
  onStop: () => void;
  onDismiss: () => void;
  onResolveApproval: (allowed: boolean) => void;
  onAnswerQuestion: (qId: string, qText: string, optionLabel: string) => void;
}) {
  const latest = turns[turns.length - 1];
  const latestId = latest?.id;
  const latestReply = latest?.reply ?? '';
  const latestStepsCount = latest?.steps.length ?? 0;
  const latestError = latest?.error;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickyRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const [showScrollDown, setShowScrollDown] = useState(false);

  const syncScrollIndicator = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isOverflowing = el.scrollHeight > el.clientHeight + 8;
    setShowScrollDown(isOverflowing && !stickyRef.current && distance > 28);
  }, []);

  const followBottomIfPinned = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stickyRef.current) {
      el.scrollTop = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
      setShowScrollDown(false);
    } else {
      syncScrollIndicator();
    }
  }, [syncScrollIndicator]);

  // Reset sticky tracking & scroll position whenever a new turn replaces the foreground card
  useLayoutEffect(() => {
    stickyRef.current = true;
    lastScrollTopRef.current = 0;
    setShowScrollDown(false);
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [latestId]);

  // Follow streaming output while pinned; yield immediately when user scrolls up
  useLayoutEffect(() => {
    followBottomIfPinned();
  }, [
    followBottomIfPinned,
    latestId,
    latestReply,
    latestStepsCount,
    latestError,
    pendingApproval,
    pendingQuestion,
  ]);

  // Observe dynamic height changes (Markdown tables/lists, disclosure expansion, window resize)
  useEffect(() => {
    const contentEl = contentRef.current;
    const scrollEl = scrollRef.current;
    if (!contentEl || !scrollEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      followBottomIfPinned();
    });
    ro.observe(contentEl);
    ro.observe(scrollEl);
    return () => ro.disconnect();
  }, [followBottomIfPinned, latestId]);

  // Yield control immediately on upward wheel/scroll, re-pin when user reaches bottom
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
        if (el.scrollHeight > el.clientHeight + 8 && distance >= 0) {
          stickyRef.current = false;
          if (distance > 28) {
            setShowScrollDown(true);
          }
        }
      }
    };

    const onScroll = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      const isOverflowing = el.scrollHeight > el.clientHeight + 8;
      const scrolledUp = el.scrollTop < lastScrollTopRef.current - 1;

      if (scrolledUp) {
        stickyRef.current = false;
      } else if (distance <= 28) {
        stickyRef.current = true;
      }

      lastScrollTopRef.current = el.scrollTop;
      setShowScrollDown(isOverflowing && !stickyRef.current && distance > 28);
    };

    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', onScroll);
    };
  }, [latestId]);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    stickyRef.current = true;
    setShowScrollDown(false);
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    } else {
      el.scrollTop = el.scrollHeight;
    }
    lastScrollTopRef.current = el.scrollHeight;
  }, []);

  if (!latest) return null;

  const beamId = resolvedTheme === 'dark' ? 'home-composer-dark' : 'home-composer-light';

  return (
    <article
      data-beam={beamId}
      data-active=""
      style={{ ['--home-composer-radius' as string]: '18px' }}
      className="relative flex max-h-full min-h-0 w-full flex-col rounded-[18px] border border-border/80 bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-12px_rgba(15,23,42,0.1)] dark:bg-[#14171d] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.65)]"
    >
      <div data-beam-bloom="" aria-hidden="true" />

      {/* Minimal Siri-style Header: Full current prompt + crisp close icon */}
      <div className="relative z-[2] flex shrink-0 items-start justify-between gap-3 px-4 pt-3 pb-1.5">
        <p className="m-0 min-w-0 flex-1 text-[12.5px] leading-relaxed text-muted-foreground">
          「{latest.prompt}」
        </p>

        <div className="-mr-1 -mt-0.5 flex shrink-0 items-center gap-1">
          {running && (
            <button
              type="button"
              onClick={onStop}
              className="inline-flex h-6 items-center gap-1 rounded-md border border-border/80 px-2 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <Square size={8} className="fill-current" />
              停止
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            title="Esc 返回"
            aria-label="返回"
            className="grid size-[26px] place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {/* Single scroll container in reply mode: edge-aligned scrollbar, sticky-to-bottom while streaming */}
      <div className="relative z-[2] flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          data-testid="home-reply-scroll"
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div ref={contentRef} className="space-y-2 px-4 pt-0.5 pb-3.5">
            <StepsDisclosure steps={latest.steps} running={running} />

            {latest.reply ? (
              <div className="max-w-none text-[13.5px] leading-relaxed text-foreground/95 select-text [&_.seed-markdown>*:first-child]:mt-0 [&_.seed-markdown>*:last-child]:mb-0 [&_.seed-markdown_li>p]:my-0.5 [&_.seed-markdown_ol]:my-2 [&_.seed-markdown_p]:my-2 [&_.seed-markdown_ul]:my-2">
                <MarkdownContent streaming={running}>{latest.reply}</MarkdownContent>
              </div>
            ) : running && !latest.error ? (
              <div className="flex items-center gap-2 py-1 text-[13px] text-muted-foreground">
                <Loader2 size={13} className="animate-spin" />
                <span>正在整理结果…</span>
              </div>
            ) : null}

            {latest.error && (
              <div className="break-words [overflow-wrap:anywhere] rounded-xl border border-red-500/30 bg-red-500/8 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-red-600 dark:text-red-400">
                {userFacingErrorMessage(latest.error)}
              </div>
            )}

            {/* Inline Capability Approval */}
            {pendingApproval && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.06] p-3.5">
                <div className="flex items-center gap-2 text-[12.5px] font-semibold text-amber-700 dark:text-amber-300">
                  <ShieldAlert size={14} />
                  <span>需要你确认执行：{pendingApproval.method_label || pendingApproval.method}</span>
                </div>
                {Object.keys(pendingApproval.arguments ?? {}).length > 0 && (
                  <pre className="mt-2 mb-0 max-h-32 overflow-auto rounded-lg bg-background/80 p-2.5 font-mono text-[11px] text-foreground/85 select-text">
                    {JSON.stringify(pendingApproval.arguments, null, 2)}
                  </pre>
                )}
                <div className="mt-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => onResolveApproval(true)}
                    className="inline-flex h-[30px] items-center gap-1.5 rounded-[9px] bg-foreground px-3 text-[12px] font-medium text-background hover:opacity-88 disabled:opacity-50"
                  >
                    <Check size={12} />
                    允许执行
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={() => onResolveApproval(false)}
                    className="inline-flex h-[30px] items-center rounded-[9px] border border-border/80 bg-background px-3 text-[12px] text-foreground hover:bg-muted disabled:opacity-50"
                  >
                    拒绝
                  </button>
                </div>
              </div>
            )}

            {/* Inline Clarification Question */}
            {pendingQuestion && pendingQuestion.questions.length > 0 && (
              <div className="space-y-2.5 rounded-xl border border-border/75 bg-muted/25 p-3.5">
                {pendingQuestion.questions.map((q) => (
                  <div key={q.id} className="space-y-2">
                    <p className="m-0 text-[13px] font-medium text-foreground">{q.question}</p>
                    <div className="flex flex-wrap gap-2">
                      {q.options.map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          disabled={busyAction}
                          onClick={() => onAnswerQuestion(q.id, q.question, opt.label)}
                          className="rounded-lg border border-border/80 bg-background px-3 py-1.5 text-[12px] text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {showScrollDown && (
          <button
            type="button"
            onClick={scrollToBottom}
            aria-label="回到底部"
            title="回到底部"
            className="absolute bottom-2 left-1/2 z-10 grid size-7 -translate-x-1/2 place-items-center rounded-full border border-border bg-card/95 text-foreground shadow-md backdrop-blur-sm transition-colors hover:bg-muted"
          >
            <ArrowDown size={13} />
          </button>
        )}
      </div>
    </article>
  );
}

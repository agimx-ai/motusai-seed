import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Paperclip,
  ShieldAlert,
  Square,
  Volume2,
  VolumeX,
  X,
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
import type { WorkbenchBuildAttachment } from '../../../shared/contracts';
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
  displayPrompt?: string;
  attachedNames?: string[];
  /** Transient natural narration spoken by the Agent itself while checking tools in the background */
  liveNote?: string;
  reply: string;
  steps: PersonalToolStep[];
  error?: string;
};

export function useHomePersonalAgent({
  onOutcomeMutated,
  onTurnStarted,
  onAssistantDelta,
  onAssistantMessage,
  onTurnFinished,
}: {
  onOutcomeMutated: () => void;
  onTurnStarted?: (turnId: string) => void;
  onAssistantDelta?: (turnId: string, delta: string) => void;
  onAssistantMessage?: (turnId: string, text: string, stopReason?: string) => void;
  onTurnFinished?: (turnId: string) => void;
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
  const onTurnStartedRef = useRef(onTurnStarted);
  onTurnStartedRef.current = onTurnStarted;
  const onAssistantDeltaRef = useRef(onAssistantDelta);
  onAssistantDeltaRef.current = onAssistantDelta;
  const onAssistantMessageRef = useRef(onAssistantMessage);
  onAssistantMessageRef.current = onAssistantMessage;
  const onTurnFinishedRef = useRef(onTurnFinished);
  onTurnFinishedRef.current = onTurnFinished;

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
            // Dispatch live streaming callbacks outside setState updater so they fire exactly once per event
            for (const ev of polled.events) {
              const payload = ev.payload ?? {};
              if (ev.type === 'assistant.delta' && typeof payload.delta === 'string' && payload.delta) {
                onAssistantDeltaRef.current?.(turnId, payload.delta);
              } else if (
                ev.type === 'assistant.message' &&
                typeof payload.text === 'string' &&
                payload.text.trim()
              ) {
                const stopReason = typeof payload.stop_reason === 'string' ? payload.stop_reason : undefined;
                onAssistantMessageRef.current?.(turnId, payload.text.trim(), stopReason);
              }
            }
            setTurns((prev) =>
              prev.map((turn) => {
                if (turn.id !== turnId) return turn;
                let reply = turn.reply;
                let liveNote = turn.liveNote;
                const steps = [...turn.steps];
                let error = turn.error;

                for (const ev of polled.events) {
                  const payload = ev.payload ?? {};
                  if (ev.type === 'assistant.started') {
                    // Preserve any pre-tool narration as liveNote and start a fresh buffer for the new assistant turn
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
              }),
            );
          }

          if (polled.run.pending_question && polled.run.pending_question.questions.length > 0) {
            onTurnFinishedRef.current?.(turnId);
          }

          if (polled.run.status !== 'running') {
            onTurnFinishedRef.current?.(turnId);
            setTurns((prev) =>
              prev.map((turn) => {
                if (turn.id !== turnId) return turn;
                const finalReply = turn.reply.trim() || turn.liveNote || '';
                const finalError =
                  polled.run.status === 'failed' && polled.run.error
                    ? polled.run.error || '执行失败'
                    : turn.error;
                return {
                  ...turn,
                  reply: finalReply,
                  liveNote: undefined,
                  ...(finalError ? { error: finalError } : {}),
                };
              }),
            );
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
    async (
      text: string,
      continueSession = false,
      displayText?: string,
      attachments?: WorkbenchBuildAttachment[],
      attachedNames?: string[],
    ) => {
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
      setTurns((prev) => (continueSession ? [...prev, nextTurn] : [nextTurn]));
      setRunning(true);
      setPendingApproval(null);
      setPendingQuestion(null);
      onTurnStartedRef.current?.(turnId);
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
          ...(continueSession && sessionId ? { sessionId } : {}),
          ...(outgoingAttachments ? { attachments: outgoingAttachments } : {}),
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
    async (
      questionItemId: string,
      questionText: string,
      answer: { optionLabel?: string; otherText?: string },
    ) => {
      if (!activeRunId || !pendingQuestion || busyAction) return;
      const selected = answer.optionLabel?.trim() ? [answer.optionLabel.trim()] : [];
      const otherText = answer.otherText?.trim() || '';
      if (selected.length === 0 && !otherText) return;
      setBusyAction(true);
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
        setPendingQuestion(null);
        if (res.resumed_run_id && turns.length > 0) {
          const targetTurnId = turns[turns.length - 1]!.id;
          setTurns((prev) =>
            prev.map((turn) =>
              turn.id === targetTurnId
                ? { ...turn, reply: '', liveNote: undefined }
                : turn,
            ),
          );
          setActiveRunId(res.resumed_run_id);
          setRunning(true);
          onTurnStartedRef.current?.(targetTurnId);
          void pollRun(res.resumed_run_id, targetTurnId);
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

/**
 * Reactive 5-bar microphone waveform driven exclusively by real `levelRef` audio levels
 * (same attack/release envelope + rolling peak cadence as Meeting's live waveform,
 * mutating DOM heights directly in 60fps rAF with zero React re-renders and zero fake idle motion).
 */
function LiveVoiceWave({
  levelRef,
  active,
}: {
  levelRef: RefObject<number>;
  active: boolean;
}) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    const restingHeight = 3;
    const resetBars = () => {
      for (let i = 0; i < 5; i += 1) {
        const el = barRefs.current[i];
        if (!el) continue;
        el.style.height = `${restingHeight}px`;
        el.style.opacity = '0.45';
      }
    };

    if (!active) {
      resetBars();
      return;
    }

    let raf = 0;
    const weights = [0.58, 0.88, 1.0, 0.84, 0.54];
    const SAMPLE_MS = 55;
    let smoothed = 0;
    let pendingPeak = 0;
    let lastStepAt = 0;
    // Rolling centered history: [outer (-2 steps), inner (-1 step), center (live)]
    let histInner = 0;
    let histOuter = 0;
    const barSmoothed = [0, 0, 0, 0, 0];

    const loop = (now: number) => {
      const raw = Math.max(0, Math.min(1, levelRef.current ?? 0));
      const alpha = raw > smoothed ? 0.42 : 0.14;
      smoothed += (raw - smoothed) * alpha;
      if (smoothed > pendingPeak) pendingPeak = smoothed;

      if (lastStepAt === 0) lastStepAt = now;
      if (now - lastStepAt >= SAMPLE_MS) {
        histOuter = histInner;
        histInner = pendingPeak;
        pendingPeak = smoothed;
        lastStepAt = now;
      }

      const targets = [histOuter, histInner, smoothed, histInner * 0.94, histOuter * 0.92];
      for (let i = 0; i < 5; i += 1) {
        const t = targets[i]!;
        const barAlpha = t > barSmoothed[i]! ? 0.48 : 0.18;
        barSmoothed[i]! += (t - barSmoothed[i]!) * barAlpha;
        const amp = barSmoothed[i]!;
        const el = barRefs.current[i];
        if (!el) continue;
        if (amp < 0.025) {
          el.style.height = `${restingHeight}px`;
          el.style.opacity = '0.45';
        } else {
          const env = Math.min(1, amp * 1.18);
          const h = restingHeight + env * 15 * weights[i]!;
          el.style.height = `${Math.max(restingHeight, Math.min(18, h)).toFixed(1)}px`;
          el.style.opacity = `${Math.min(1, 0.58 + env * 0.42).toFixed(2)}`;
        }
      }

      raf = window.requestAnimationFrame(loop);
    };

    resetBars();
    raf = window.requestAnimationFrame(loop);
    return () => {
      window.cancelAnimationFrame(raf);
      resetBars();
    };
  }, [active, levelRef]);

  return (
    <div className="flex h-[18px] shrink-0 items-center gap-[3px]" aria-hidden="true">
      {[0, 1, 2, 3, 4].map((idx) => (
        <span
          key={idx}
          ref={(el) => {
            barRefs.current[idx] = el;
          }}
          className="home-voice-wave-bar"
          style={{ height: '3px', opacity: 0.45 }}
        />
      ))}
    </div>
  );
}

/** Real 3-band speech equalizer driven by the active AudioContext AnalyserNode while 小黑 speaks. */
function LiveSpeechEqualizer({
  analyserRef,
}: {
  analyserRef?: RefObject<AnalyserNode | null>;
}) {
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

  useEffect(() => {
    let raf = 0;
    let freqData: Uint8Array<ArrayBuffer> | null = null;
    const smoothed = [0, 0, 0];
    // For 24kHz / fftSize=128 (187.5Hz per bin): low chest, mid vowels, upper consonants
    const bandRanges: ReadonlyArray<readonly [number, number]> = [
      [1, 4],
      [4, 11],
      [11, 24],
    ];

    const loop = () => {
      const analyser = analyserRef?.current;
      if (analyser && typeof analyser.getByteFrequencyData === 'function') {
        if (!freqData || freqData.length !== analyser.frequencyBinCount) {
          freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        }
        analyser.getByteFrequencyData(freqData);

        for (let b = 0; b < 3; b += 1) {
          const [start, end] = bandRanges[b]!;
          const limit = Math.min(end, freqData.length);
          let sum = 0;
          let count = 0;
          for (let bin = start; bin < limit; bin += 1) {
            sum += freqData[bin]!;
            count += 1;
          }
          const avg = count > 0 ? sum / (count * 255) : 0;
          const boosted = Math.min(1, Math.pow(avg * 1.85, 0.8));
          const alpha = boosted > smoothed[b]! ? 0.45 : 0.18;
          smoothed[b]! += (boosted - smoothed[b]!) * alpha;

          const el = barRefs.current[b];
          if (el) {
            const h = smoothed[b]! < 0.04 ? 2.5 : 2.5 + smoothed[b]! * 9.5;
            el.style.height = `${Math.min(12, h).toFixed(1)}px`;
          }
        }
      }
      raf = window.requestAnimationFrame(loop);
    };

    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [analyserRef]);

  return (
    <span className="inline-flex h-3 items-center gap-[2px]" aria-hidden="true">
      {[3, 7, 4].map((initialHeight, idx) => (
        <span
          key={idx}
          ref={(el) => {
            barRefs.current[idx] = el;
          }}
          className="w-[2px] rounded-full bg-current will-change-[height]"
          style={{ height: `${initialHeight}px` }}
        />
      ))}
    </span>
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
  hasAttachments = false,
  onInputChange,
  onPickFiles,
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
  hasAttachments?: boolean;
  onInputChange: (val: string) => void;
  onPickFiles?: () => void;
  onSubmitText: (e: FormEvent) => void;
  onDismiss: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const beamId = resolvedTheme === 'dark' ? 'home-composer-dark' : 'home-composer-light';
  const isListening = mode === 'voice' && (voiceState === 'starting' || voiceState === 'listening');
  const isTranscribing = mode === 'voice' && voiceState === 'transcribing';
  // Align with PromptComposer: typing stays calm (no beam), voice uses only WorkbenchVoiceBeam (no duplicate CSS spin),
  // and CSS border beam activates only while actively thinking/working.
  const showCssBeam = mode === 'thinking';

  const pillContent = (
    <div
      data-beam={beamId}
      {...(showCssBeam ? { 'data-active': '' } : {})}
      className={`relative w-full max-w-[560px] rounded-[24px] border bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-12px_rgba(15,23,42,0.1)] transition-colors dark:bg-[#14171d] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.65)] ${
        mode === 'typing'
          ? 'border-black/[0.1] focus-within:border-black/[0.2] dark:border-white/[0.12] dark:focus-within:border-white/[0.24]'
          : 'border-border/80'
      }`}
      style={{ ['--home-composer-radius' as string]: '24px' }}
    >
      <div data-beam-bloom="" aria-hidden="true" />

      {mode === 'typing' ? (
        <form
          onSubmit={onSubmitText}
          className="relative z-[2] flex min-h-[46px] items-center gap-2 px-3.5 py-2"
        >
          {onPickFiles && (
            <button
              type="button"
              onClick={onPickFiles}
              title="添加文件或图片"
              aria-label="添加文件或图片"
              className="grid size-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Paperclip size={14} strokeWidth={1.9} />
            </button>
          )}
          <input
            ref={inputRef}
            type="text"
            value={inputValue}
            onChange={(e) => onInputChange(e.target.value)}
            placeholder={
              hasAttachments
                ? '想让小黑怎么看这份文件？直接回车提炼重点…'
                : '想问什么或交代什么，直接说（Esc 取消）…'
            }
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-foreground outline-none placeholder:text-muted-foreground/75"
          />
          <button
            type="submit"
            disabled={!inputValue.trim() && !hasAttachments}
            aria-label="发给小黑"
            title="发给小黑（回车）"
            className="grid size-7 shrink-0 place-items-center rounded-full bg-foreground text-background transition-all hover:opacity-88 active:scale-95 disabled:opacity-30"
          >
            <ArrowUp size={15} strokeWidth={2.2} />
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

function AmbientPresenceLine({ note }: { note?: string }) {
  return (
    <div
      data-testid="home-ambient-presence"
      className="flex items-start gap-2.5 py-0.5 text-[13.5px] leading-relaxed text-muted-foreground"
    >
      <span
        aria-hidden="true"
        className="mt-[8px] size-[6px] shrink-0 animate-pulse rounded-full bg-foreground/45"
      />
      <span className="min-w-0 flex-1">{note || '稍等一下，我在帮你核对情况…'}</span>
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
  speechState = 'idle',
  speechAnalyserRef,
  onToggleSpeech,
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
  speechState?: 'idle' | 'loading' | 'speaking';
  speechAnalyserRef?: RefObject<AnalyserNode | null>;
  onToggleSpeech?: () => void;
  onStop: () => void;
  onDismiss: () => void;
  onResolveApproval: (allowed: boolean) => void;
  onAnswerQuestion: (
    qId: string,
    qText: string,
    answer: { optionLabel?: string; otherText?: string },
  ) => void;
}) {
  const latest = turns[turns.length - 1];
  const latestId = latest?.id;
  const latestReply = latest?.reply ?? '';
  const latestLiveNote = latest?.liveNote ?? '';
  const latestError = latest?.error;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickyRef = useRef(false);
  const lastScrollTopRef = useRef(0);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [customAnswers, setCustomAnswers] = useState<Record<string, string>>({});

  useEffect(() => {
    setPromptExpanded(false);
  }, [latestId]);

  useEffect(() => {
    setCustomAnswers({});
  }, [pendingQuestion?.question_id]);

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

  // Anchor new replies at the top so the opening judgment never scrolls out of sight;
  // scrolling down to the bottom re-pins sticky tracking seamlessly.
  useLayoutEffect(() => {
    stickyRef.current = false;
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
    latestLiveNote,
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
  const promptText = latest.displayPrompt ?? latest.prompt;
  const isLongPrompt = promptText.length > 76;
  const awaitingUserAction = Boolean(pendingApproval || (pendingQuestion && pendingQuestion.questions.length > 0));
  const beamActive = running && !awaitingUserAction;

  return (
    <article
      data-beam={beamId}
      {...(beamActive ? { 'data-active': '' } : {})}
      style={{ ['--home-composer-radius' as string]: '18px' }}
      className="relative flex max-h-full min-h-0 w-full flex-col rounded-[18px] border border-border/80 bg-card shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_24px_-12px_rgba(15,23,42,0.1)] dark:bg-[#14171d] dark:shadow-[0_10px_28px_-14px_rgba(0,0,0,0.65)]"
    >
      <div data-beam-bloom="" aria-hidden="true" />

      {/* Zone 1: Visually distinct, clamped Prompt Header (never blends into or crushes the body) */}
      <div className="relative z-[2] flex shrink-0 items-start justify-between gap-3 border-b border-border/65 bg-muted/30 px-4 py-2.5 dark:bg-white/[0.025]">
        <div className="min-w-0 flex-1">
          <p
            className={`m-0 text-[12.5px] leading-relaxed text-muted-foreground ${
              promptExpanded ? '' : 'line-clamp-2'
            }`}
          >
            「{promptText}」
          </p>
          {latest.attachedNames && latest.attachedNames.length > 0 && (
            <div className="mt-1 flex flex-wrap items-center gap-1">
              {latest.attachedNames.map((name, idx) => (
                <span
                  key={`${name}-${idx}`}
                  className="inline-flex max-w-[180px] items-center gap-1 rounded-md bg-black/[0.045] px-1.5 py-0.5 text-[10.5px] text-muted-foreground dark:bg-white/[0.08]"
                >
                  <Paperclip size={9.5} className="shrink-0 opacity-75" />
                  <span className="truncate">{name}</span>
                </span>
              ))}
            </div>
          )}
          {isLongPrompt && (
            <button
              type="button"
              onClick={() => setPromptExpanded((v) => !v)}
              className="mt-0.5 text-[11px] font-medium text-muted-foreground/80 transition-colors hover:text-foreground"
            >
              {promptExpanded ? '收起指令' : '展开完整指令'}
            </button>
          )}
        </div>

        <div className="-mr-1 -mt-0.5 flex shrink-0 items-center gap-1">
          {(speechState !== 'idle' || (!running && Boolean(latest.reply))) && onToggleSpeech && (
            <button
              type="button"
              onClick={onToggleSpeech}
              title={speechState === 'idle' ? '朗读这条回复' : '停止朗读'}
              aria-label={speechState === 'idle' ? '朗读这条回复' : '停止朗读'}
              className={`inline-flex h-[26px] items-center justify-center gap-1 rounded-lg transition-colors ${
                speechState === 'speaking'
                  ? 'bg-emerald-500/12 px-2 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400'
                  : speechState === 'loading'
                    ? 'w-[26px] bg-emerald-500/12 text-emerald-600 hover:bg-emerald-500/20 dark:text-emerald-400'
                    : 'w-[26px] text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {speechState === 'speaking' ? (
                <>
                  <LiveSpeechEqualizer analyserRef={speechAnalyserRef} />
                  <span className="text-[11px] font-medium">静音</span>
                </>
              ) : speechState === 'loading' ? (
                <VolumeX size={13.5} className="animate-pulse" />
              ) : (
                <Volume2 size={13.5} />
              )}
            </button>
          )}
          {running && !awaitingUserAction && (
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

      {/* Zone 2: Dedicated Scrollable Output Body (cleanly separated from header and action dock) */}
      <div className="relative z-[2] flex min-h-0 flex-1 flex-col">
        <div
          ref={scrollRef}
          data-testid="home-reply-scroll"
          className="min-h-0 flex-1 overflow-y-auto"
        >
          <div ref={contentRef} className="space-y-2.5 px-4 py-3.5">
            {latest.reply || (awaitingUserAction && latest.liveNote) ? (
              <div className="max-w-none text-[13.5px] leading-relaxed text-foreground/95 select-text [&_.seed-markdown>*:first-child]:mt-0 [&_.seed-markdown>*:last-child]:mb-0 [&_.seed-markdown_li>p]:my-0.5 [&_.seed-markdown_ol]:my-2 [&_.seed-markdown_p]:my-2 [&_.seed-markdown_ul]:my-2">
                <MarkdownContent streaming={running && !awaitingUserAction}>
                  {latest.reply || latest.liveNote || ''}
                </MarkdownContent>
              </div>
            ) : running && !latest.error && !awaitingUserAction ? (
              <AmbientPresenceLine note={latest.liveNote} />
            ) : null}

            {latest.error && (
              <div className="break-words [overflow-wrap:anywhere] rounded-xl border border-red-500/30 bg-red-500/8 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-red-600 dark:text-red-400">
                {userFacingErrorMessage(latest.error)}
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

      {/* Zone 3: Pinned Interactive Action Dock (Approval / Clarification Question — never clipped mid-scroll) */}
      {pendingApproval && (
        <div
          data-approval-dock
          className="relative z-[2] max-h-[46%] shrink-0 overflow-y-auto border-t border-amber-500/30 bg-amber-500/[0.06] px-4 py-3"
        >
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-amber-700 dark:text-amber-300">
            <ShieldAlert size={14} />
            <span>需要你确认执行：{pendingApproval.method_label || pendingApproval.method}</span>
          </div>
          {Object.keys(pendingApproval.arguments ?? {}).length > 0 && (
            <pre className="mt-2 mb-0 max-h-28 overflow-auto rounded-lg bg-background/85 p-2.5 font-mono text-[11px] text-foreground/85 select-text">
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

      {!pendingApproval && pendingQuestion && pendingQuestion.questions.length > 0 && (
        <div
          data-question-card
          className="relative z-[2] max-h-[62%] shrink-0 overflow-y-auto border-t border-border/75 bg-muted/25 px-4 py-2.5 dark:bg-white/[0.03]"
        >
          <div className="space-y-2.5">
            {pendingQuestion.questions.map((q) => {
              const customVal = customAnswers[q.id] ?? '';
              return (
                <div key={q.id} className="space-y-1.5">
                  <p className="m-0 text-[12.5px] font-semibold leading-snug text-foreground">
                    {q.question}
                  </p>
                  {q.options.length > 0 && (
                    <div className="flex flex-col gap-1.5">
                      {q.options.map((opt, idx) => (
                        <button
                          key={opt.label}
                          type="button"
                          disabled={busyAction}
                          onClick={() => onAnswerQuestion(q.id, q.question, { optionLabel: opt.label })}
                          className="group flex w-full items-start gap-2.5 rounded-xl border border-border/75 bg-background/90 px-3 py-1.5 text-left text-[12.5px] leading-snug text-foreground transition-colors hover:border-foreground/35 hover:bg-muted/70 disabled:opacity-50 dark:bg-white/[0.04] dark:hover:bg-white/[0.09]"
                        >
                          <span className="mt-[1px] grid size-[18px] shrink-0 place-items-center rounded-md bg-muted font-mono text-[10.5px] font-semibold text-muted-foreground transition-colors group-hover:bg-foreground group-hover:text-background">
                            {idx + 1}
                          </span>
                          <span className="min-w-0 flex-1">{opt.label}</span>
                          <ChevronRight
                            size={13}
                            className="mt-[2px] shrink-0 text-muted-foreground/50 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                  {q.allow_other !== false && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!customVal.trim()) return;
                        onAnswerQuestion(q.id, q.question, { otherText: customVal });
                      }}
                      className="flex items-center gap-1.5 pt-0.5"
                    >
                      <input
                        type="text"
                        disabled={busyAction}
                        value={customVal}
                        onChange={(e) =>
                          setCustomAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="或直接输入你的决定，回车确认…"
                        className="h-[30px] min-w-0 flex-1 rounded-lg border border-border/75 bg-background/90 px-2.5 text-[12px] text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-foreground/40 dark:bg-white/[0.04]"
                      />
                      <button
                        type="submit"
                        disabled={busyAction || !customVal.trim()}
                        className="inline-flex h-[30px] shrink-0 items-center rounded-lg bg-foreground px-3 text-[11.5px] font-medium text-background transition-opacity hover:opacity-88 disabled:opacity-35"
                      >
                        确认
                      </button>
                    </form>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </article>
  );
}

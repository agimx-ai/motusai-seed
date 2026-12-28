import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Loader2,
  Mic,
  Paperclip,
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
import { Button, Input, MarkdownContent } from '@motus-ai/seed-sdk/react';
import type {
  BuiltinAgentPendingCapabilityApproval,
  BuiltinAgentPendingQuestion,
} from '../../../shared/agent-runtime';
import type { WorkbenchBuildAttachment } from '../../../shared/contracts';
import { userFacingErrorMessage } from '../../lib/errors';
import {
  WorkbenchCapabilityApprovalCard,
  type CapabilityApprovalDecision,
} from '../workbench/WorkbenchCapabilityApprovalCard';
import { WorkbenchVoiceBeam } from '../workbench/WorkbenchVoiceBeam';
import type { WorkbenchVoiceState } from '../workbench/use-workbench-voice';

import {
  answerHomePersonalQuestion,
  getCachedHomePersonalTurnBySession,
  resetHomePersonalScope,
  resolveHomePersonalApproval,
  restoreHomePersonalTurn,
  runHomePersonalPrompt,
  setHomePersonalMounted,
  stopHomePersonalRun,
  syncHomePersonalCallbacks,
  useHomePersonalScopeState,
  type HomePersonalPersistedMode,
  type PersonalToolStep,
  type PersonalTurn,
} from './home-personal-store';

export type {
  HomePersonalPersistedMode,
  PersonalToolStep,
  PersonalTurn,
};

const MARKDOWN_TABLE_RE = /(?:^|\n)\s*\|[^\n]+\|\s*\n\s*\|[\s:|-]+\|/;

export function containsMarkdownTable(text: string): boolean {
  if (!text || !text.includes('|')) return false;
  return MARKDOWN_TABLE_RE.test(text);
}

export function useHomePersonalAgent({
  scopeKey = 'default',
  onOutcomeMutated,
  onTurnStarted,
  onAssistantDelta,
  onAssistantMessage,
  onTurnFinished,
}: {
  scopeKey?: string;
  onOutcomeMutated: () => void;
  onTurnStarted?: (turnId: string) => void;
  onAssistantDelta?: (turnId: string, delta: string) => void;
  onAssistantMessage?: (turnId: string, text: string, stopReason?: string) => void;
  onTurnFinished?: (turnId: string) => void;
}) {
  const scopeState = useHomePersonalScopeState(scopeKey);

  const callbacksRef = useRef({
    onOutcomeMutated,
    onTurnStarted,
    onAssistantDelta,
    onAssistantMessage,
    onTurnFinished,
  });
  callbacksRef.current = {
    onOutcomeMutated,
    onTurnStarted,
    onAssistantDelta,
    onAssistantMessage,
    onTurnFinished,
  };

  useEffect(() => {
    const bridge = {
      onOutcomeMutated: () => callbacksRef.current.onOutcomeMutated(),
      onTurnStarted: (turnId: string) => callbacksRef.current.onTurnStarted?.(turnId),
      onAssistantDelta: (turnId: string, delta: string) =>
        callbacksRef.current.onAssistantDelta?.(turnId, delta),
      onAssistantMessage: (turnId: string, text: string, stopReason?: string) =>
        callbacksRef.current.onAssistantMessage?.(turnId, text, stopReason),
      onTurnFinished: (turnId: string) => callbacksRef.current.onTurnFinished?.(turnId),
    };
    setHomePersonalMounted(scopeKey, true, bridge);
    syncHomePersonalCallbacks(scopeKey, bridge);
    return () => {
      setHomePersonalMounted(scopeKey, false, null);
    };
  }, [scopeKey]);

  const runPrompt = useCallback(
    (
      text: string,
      continueSession = false,
      displayText?: string,
      attachments?: WorkbenchBuildAttachment[],
      attachedNames?: string[],
    ) =>
      runHomePersonalPrompt(
        scopeKey,
        text,
        continueSession,
        displayText,
        attachments,
        attachedNames,
      ),
    [scopeKey],
  );

  const stop = useCallback(() => {
    stopHomePersonalRun(scopeKey);
  }, [scopeKey]);

  const reset = useCallback(() => {
    resetHomePersonalScope(scopeKey);
  }, [scopeKey]);

  const resolveApproval = useCallback(
    (decision: boolean | CapabilityApprovalDecision) =>
      resolveHomePersonalApproval(scopeKey, decision),
    [scopeKey],
  );

  const answerQuestion = useCallback(
    (
      questionItemId: string,
      questionText: string,
      answer: { optionLabel?: string; otherText?: string },
    ) => answerHomePersonalQuestion(scopeKey, questionItemId, questionText, answer),
    [scopeKey],
  );

  const getCachedTurnBySession = useCallback(
    (sessionId: string) => getCachedHomePersonalTurnBySession(scopeKey, sessionId),
    [scopeKey],
  );

  const restoreTurn = useCallback(
    (turn: Omit<PersonalTurn, 'steps'>, sessionId?: string) => {
      restoreHomePersonalTurn(scopeKey, turn, sessionId);
    },
    [scopeKey],
  );

  return {
    persistedMode: scopeState.mode,
    turns: scopeState.turns,
    running: scopeState.running,
    pendingApproval: scopeState.pendingApproval,
    pendingQuestion: scopeState.pendingQuestion,
    busyAction: scopeState.busyAction,
    runPrompt,
    stop,
    reset,
    resolveApproval,
    answerQuestion,
    getCachedTurnBySession,
    restoreTurn,
  };
}

/**
 * Reactive 5-bar microphone waveform driven exclusively by real `levelRef` audio levels
 * (same attack/release envelope + rolling peak cadence as Meeting's live waveform,
 * mutating DOM heights directly in 60fps rAF with zero React re-renders and zero fake idle motion).
 */
export function LiveVoiceWave({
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
  voiceConfirmedText = '',
  voiceInterimText = '',
  levelRef,
  statusText,
  inputValue,
  hasAttachments = false,
  onInputChange,
  onPickFiles,
  onToggleTypingVoice,
  onSubmitText,
  onDismiss,
  inputRef,
}: {
  mode: 'voice' | 'typing' | 'thinking';
  resolvedTheme: 'light' | 'dark';
  reducedMotion: boolean;
  voiceState: WorkbenchVoiceState;
  voiceConfirmedText?: string;
  voiceInterimText?: string;
  levelRef: RefObject<number>;
  statusText: string;
  inputValue: string;
  hasAttachments?: boolean;
  onInputChange: (val: string) => void;
  onPickFiles?: () => void;
  onToggleTypingVoice?: () => void;
  onSubmitText: (e: FormEvent) => void;
  onDismiss: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const beamId = resolvedTheme === 'dark' ? 'home-composer-dark' : 'home-composer-light';
  const isListening = (mode === 'voice' || mode === 'typing') && (voiceState === 'starting' || voiceState === 'listening');
  const isTranscribing = (mode === 'voice' || mode === 'typing') && voiceState === 'transcribing';
  const isTypingVoiceActive = mode === 'typing' && (isListening || isTranscribing);
  const hasLiveTranscript = mode === 'voice' && Boolean(voiceConfirmedText || voiceInterimText);
  const transcriptScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = transcriptScrollRef.current;
    if (!el || !hasLiveTranscript) return;
    el.scrollTop = el.scrollHeight;
  }, [hasLiveTranscript, voiceConfirmedText, voiceInterimText]);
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
          className="relative z-[2] flex min-h-[46px] items-center gap-1.5 px-3.5 py-2"
        >
          {onPickFiles && (
            <button
              type="button"
              onClick={onPickFiles}
              title="添加文件或图片"
              aria-label="添加文件或图片"
              className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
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
              isListening
                ? '正在聆听，可直接说话…'
                : hasAttachments
                  ? '想让小黑怎么看这份文件？直接回车提炼重点…'
                  : '想问什么或交代什么，直接说（Esc 取消）…'
            }
            className="min-w-0 flex-1 bg-transparent px-0.5 text-[13.5px] text-foreground outline-none placeholder:text-muted-foreground/75"
          />
          {onToggleTypingVoice && (
            <button
              type="button"
              disabled={isTranscribing}
              aria-pressed={isListening}
              aria-label={isTypingVoiceActive ? '停止语音输入' : '语音输入'}
              title={isTypingVoiceActive ? '停止语音输入' : '语音输入'}
              onMouseDown={(event) => event.preventDefault()}
              onClick={onToggleTypingVoice}
              className={`grid size-7 shrink-0 cursor-pointer place-items-center rounded-full transition-colors disabled:opacity-45 ${
                isListening
                  ? 'bg-rose-500/12 text-rose-600 hover:bg-rose-500/20 dark:bg-rose-500/20 dark:text-rose-400 dark:hover:bg-rose-500/28'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              {voiceState === 'starting' || isTranscribing ? (
                <Loader2 size={13.5} className="animate-spin" />
              ) : voiceState === 'listening' ? (
                <Square size={9.5} className="fill-current" strokeWidth={0} />
              ) : (
                <Mic size={14.5} strokeWidth={1.85} />
              )}
            </button>
          )}
          <button
            type="submit"
            disabled={!inputValue.trim() && !voiceInterimText.trim() && !hasAttachments}
            aria-label="发给小黑"
            title="发给小黑（回车）"
            className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-foreground text-background transition-all hover:opacity-88 active:scale-95 disabled:opacity-30"
          >
            <ArrowUp size={15} strokeWidth={2.2} />
          </button>
        </form>
      ) : (
        <div className="relative z-[2] flex min-h-[46px] items-center gap-3 px-4 py-2">
          {isListening && <LiveVoiceWave levelRef={levelRef} active={isListening} />}

          {hasLiveTranscript ? (
            <div
              ref={transcriptScrollRef}
              data-slot="home-voice-live-transcript"
              aria-live="polite"
              className="max-h-[66px] min-w-0 flex-1 overflow-y-auto text-[13.5px] leading-[1.45] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {voiceConfirmedText && <span className="text-foreground">{voiceConfirmedText}</span>}
              {voiceConfirmedText && voiceInterimText && /[A-Za-z0-9.,!?:;)]$/.test(voiceConfirmedText) && /^[A-Za-z0-9]/.test(voiceInterimText) ? ' ' : ''}
              {voiceInterimText && (
                <span className="text-muted-foreground/75">{voiceInterimText}</span>
              )}
            </div>
          ) : (
            <span className="min-w-0 flex-1 truncate text-[13.5px] text-foreground">
              {statusText}
            </span>
          )}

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

  // Always keep WorkbenchVoiceBeam mounted across voice & typing modes so toggling live dictation
  // never remounts the input or drops focus/caret position.
  if (mode === 'voice' || mode === 'typing') {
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

const QUIET_PROGRESS_TOOLS = new Set(['tool_search', 'get_current_time']);

function formatElapsedClock(elapsedSec: number): string {
  const mins = Math.floor(elapsedSec / 60);
  const secs = elapsedSec % 60;
  return mins > 0 ? `${mins}:${String(secs).padStart(2, '0')}` : `${secs}s`;
}

function AmbientPresenceLine({
  note,
  steps = [],
  startedAt,
  browserSubstatus,
}: {
  note?: string;
  steps?: PersonalToolStep[];
  startedAt?: number;
  browserSubstatus?: string;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!startedAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const elapsedSec = startedAt ? Math.max(0, Math.floor((now - startedAt) / 1000)) : 0;
  const substantiveSteps = steps.filter((s) => !QUIET_PROGRESS_TOOLS.has(s.name));
  const totalCount = substantiveSteps.length;
  const doneCount = substantiveSteps.filter((s) => s.status !== 'running').length;
  const runningSteps = substantiveSteps.filter((s) => s.status === 'running');

  // Show sleek structured stage progress bar + step list once substantive tools start (never on silent tool_search warm-up alone)
  const showStructuredProgress = totalCount > 0 && (totalCount >= 2 || elapsedSec >= 2 || Boolean(browserSubstatus));
  const progressPct =
    totalCount > 0
      ? Math.max(
          14,
          Math.min(
            92,
            Math.round(((doneCount + runningSteps.length * 0.45) / Math.max(totalCount, 1)) * 100),
          ),
        )
      : 18;

  // Keep timeline compact: up to 4 most relevant recent substantive steps (active steps always visible)
  const timelineSteps = (() => {
    if (substantiveSteps.length <= 4) return substantiveSteps;
    const recentDone = substantiveSteps
      .filter((s) => s.status !== 'running')
      .slice(-Math.max(1, 4 - runningSteps.length));
    return [...recentDone, ...runningSteps].slice(-4);
  })();

  const activeHeadline =
    note ||
    (runningSteps.length > 1
      ? `正在并行推进 ${runningSteps.length} 项查证…`
      : runningSteps[0]
        ? `正在${runningSteps[0].label}…`
        : '稍等一下，我在帮你核对情况…');

  return (
    <div
      data-testid="home-ambient-presence"
      className="space-y-2 py-0.5 text-[13px] leading-relaxed text-muted-foreground"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2.5 text-[13.5px]">
          <span
            aria-hidden="true"
            className="mt-[8px] size-[6px] shrink-0 animate-pulse rounded-full bg-foreground/50"
          />
          <span className="min-w-0 flex-1 text-foreground/85">{activeHeadline}</span>
        </div>
        {(showStructuredProgress || elapsedSec >= 3) && (
          <div className="mt-[2px] flex shrink-0 items-center gap-2 text-[11px] tabular-nums text-muted-foreground/80">
            {totalCount > 0 && (
              <span data-testid="home-progress-count">
                {doneCount}/{totalCount} 步
              </span>
            )}
            {elapsedSec >= 1 && (
              <span data-testid="home-progress-elapsed">{formatElapsedClock(elapsedSec)}</span>
            )}
          </div>
        )}
      </div>

      {showStructuredProgress && (
        <div data-testid="home-research-progress" className="space-y-2 pl-[16px]">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPct}
            className="h-[3px] w-full overflow-hidden rounded-full bg-muted/90 dark:bg-white/[0.08]"
          >
            <div
              className="h-full rounded-full bg-foreground/55 transition-[width] duration-500 ease-out dark:bg-foreground/65"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          <div className="space-y-1">
            {timelineSteps.map((step) => {
              const subDetail =
                step.status === 'running' && step.name === 'browser_task' && browserSubstatus
                  ? browserSubstatus
                  : step.detail;
              return (
                <div
                  key={step.id}
                  className={`flex items-center gap-2 text-[12px] leading-snug ${
                    step.status === 'running'
                      ? 'text-foreground/85'
                      : step.status === 'error'
                        ? 'text-amber-600/90 dark:text-amber-400/90'
                        : 'text-muted-foreground/75'
                  }`}
                >
                  {step.status === 'done' ? (
                    <Check size={11.5} strokeWidth={2.4} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : step.status === 'error' ? (
                    <span className="size-[5px] shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
                  ) : (
                    <span
                      className="size-[5px] shrink-0 animate-pulse rounded-full bg-foreground/60"
                      aria-hidden="true"
                    />
                  )}
                  <span className="shrink-0 font-medium">{step.label}</span>
                  {subDetail && (
                    <span className="min-w-0 truncate text-[11.5px] text-muted-foreground/75">
                      {subDetail}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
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
  onResolveApproval: (decision: CapabilityApprovalDecision) => void;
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
  const [hasOverflow, setHasOverflow] = useState(false);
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
    setHasOverflow(isOverflowing);
    setShowScrollDown(isOverflowing && !stickyRef.current && distance > 28);
  }, []);

  const followBottomIfPinned = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stickyRef.current) {
      el.scrollTop = el.scrollHeight;
      lastScrollTopRef.current = el.scrollTop;
      setHasOverflow(el.scrollHeight > el.clientHeight + 8);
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
    setHasOverflow(false);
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
      setHasOverflow(isOverflowing);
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

      {/* Zone 2: Dedicated Scrollable Output Body (hidden when empty during pure approval/question sign-off) */}
      {(!awaitingUserAction || Boolean(latest.reply || latest.liveNote || latest.error)) && (
        <div className="relative z-[2] flex min-h-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            data-testid="home-reply-scroll"
            className="min-h-0 flex-1 overflow-y-auto"
          >
            <div
              ref={contentRef}
              className={`space-y-2.5 px-4 pt-3.5 ${hasOverflow ? 'pb-12' : 'pb-4'}`}
            >
              {latest.reply || (awaitingUserAction && latest.liveNote) ? (
                <div className="max-w-none text-[13.5px] leading-relaxed text-foreground/95 select-text [&_.seed-markdown>*:first-child]:mt-0 [&_.seed-markdown>*:last-child]:mb-0 [&_.seed-markdown_li>p]:my-0.5 [&_.seed-markdown_ol]:my-2 [&_.seed-markdown_p]:my-2 [&_.seed-markdown_table]:w-full [&_.seed-markdown_td]:align-top [&_.seed-markdown_td]:break-normal [&_.seed-markdown_td]:tabular-nums [&_.seed-markdown_td:not(:first-child)]:[word-break:keep-all] [&_.seed-markdown_td_code]:whitespace-nowrap [&_.seed-markdown_td_code]:[word-break:keep-all] [&_.seed-markdown_th]:whitespace-nowrap [&_.seed-markdown_ul]:my-2">
                  <MarkdownContent streaming={running && !awaitingUserAction}>
                    {latest.reply || latest.liveNote || ''}
                  </MarkdownContent>
                </div>
              ) : running && !latest.error && !awaitingUserAction ? (
                <AmbientPresenceLine
                  note={latest.liveNote}
                  steps={latest.steps}
                  startedAt={latest.startedAt}
                  browserSubstatus={latest.browserSubstatus}
                />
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
              className="absolute right-4 bottom-3 z-10 grid size-7 place-items-center rounded-full border border-border/85 bg-card/95 text-foreground shadow-md backdrop-blur-sm transition-colors hover:bg-muted"
            >
              <ArrowDown size={13} />
            </button>
          )}
        </div>
      )}

      {/* Zone 3: Pinned Interactive Action Dock (Approval / Clarification Question — never clipped mid-scroll) */}
      {pendingApproval && (
        <div
          data-approval-dock
          className={`relative z-[2] shrink-0 overflow-y-auto ${
            latest.reply || latest.liveNote || latest.error
              ? 'max-h-[72%] border-t border-border/65 bg-muted/15 dark:bg-white/[0.02]'
              : 'max-h-[85%]'
          }`}
        >
          <WorkbenchCapabilityApprovalCard
            approval={pendingApproval}
            embedded
            submitting={busyAction}
            resolvedTheme={resolvedTheme}
            onRespond={onResolveApproval}
            onStop={onStop}
          />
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
                      className="flex items-center gap-2 pt-0.5"
                    >
                      <Input
                        size="sm"
                        type="text"
                        disabled={busyAction}
                        value={customVal}
                        onChange={(e) =>
                          setCustomAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }
                        placeholder="或直接输入你的决定，回车确认…"
                        className="flex-1 border-transparent bg-muted/65 shadow-none focus-visible:border-transparent focus-visible:bg-muted dark:bg-muted/55 dark:focus-visible:bg-muted/80"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={busyAction || !customVal.trim()}
                      >
                        确认
                      </Button>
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

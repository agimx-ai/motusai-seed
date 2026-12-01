import {
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DynamicToolUIPart } from 'ai';
import {
  formatWorkbenchToolTitle,
  getWorkbenchToolPresentation,
  summarizeWorkbenchToolOutcome,
  usePluginToolDisplayNames,
} from './tool-presentation';

export function formatElapsedDuration(durationMs: number): string {
  const totalSeconds = Math.max(1, Math.round(durationMs / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const remMinutes = minutes % 60;
    return remMinutes > 0 ? `${hours}h ${remMinutes}m` : `${hours}h`;
  }
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

export type ChainOfThoughtStep =
  | { kind: 'reasoning'; id: string; text: string; streaming: boolean }
  | { kind: 'tool'; id: string; part: DynamicToolUIPart };

function formatJson(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    const text = JSON.stringify(value, null, 2);
    return text.length > 3000 ? `${text.slice(0, 3000)}\n…[truncated]` : text;
  } catch {
    return String(value);
  }
}

/**
 * Vercel AI SDK Elements `ChainOfThought` / Codex-style compact collapsible execution timeline.
 * Groups consecutive reasoning + tool invocations into a single borderless trigger line with a
 * lightweight vertical rail on expand (no heavy boxed pills around every individual step).
 */
export function ChainOfThought({
  steps,
  isStreaming = false,
  startedAt,
  durationMs,
}: {
  steps: ChainOfThoughtStep[];
  isStreaming?: boolean;
  startedAt?: number;
  durationMs?: number;
}) {
  const { t, i18n } = useTranslation();
  const pluginToolDisplayNames = usePluginToolDisplayNames();
  const activeLocale = i18n.resolvedLanguage || i18n.language;
  const [open, setOpen] = useState(isStreaming);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const fallbackStartRef = useRef<number | undefined>(isStreaming ? Date.now() : undefined);
  const [now, setNow] = useState(() => Date.now());
  const [capturedDurationMs, setCapturedDurationMs] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (isStreaming) {
      setOpen(true);
      if (fallbackStartRef.current === undefined) {
        fallbackStartRef.current = startedAt ?? Date.now();
      }
      setNow(Date.now());
      const timer = window.setInterval(() => setNow(Date.now()), 1000);
      return () => window.clearInterval(timer);
    }
    setOpen(false);
    if (durationMs === undefined && (startedAt !== undefined || fallbackStartRef.current !== undefined)) {
      const start = startedAt ?? fallbackStartRef.current!;
      setCapturedDurationMs((prev) => prev ?? Math.max(1000, Date.now() - start));
    }
    return undefined;
  }, [durationMs, isStreaming, startedAt]);

  if (!steps.length) return null;

  const toolSteps = steps.filter((s) => s.kind === 'tool');
  const activeStep = steps.at(-1);
  const effectiveDurationMs = durationMs ?? capturedDurationMs;
  const liveStart = startedAt ?? fallbackStartRef.current;
  const liveElapsedMs = liveStart !== undefined ? Math.max(1000, now - liveStart) : undefined;

  let headerLabel =
    effectiveDurationMs !== undefined
      ? t('workbench.builder.workedFor', { duration: formatElapsedDuration(effectiveDurationMs) })
      : t('workbench.builder.stepsCompleted', { count: toolSteps.length || steps.length });

  if (isStreaming && activeStep) {
    const actionLabel =
      activeStep.kind === 'reasoning'
        ? t('workbench.builder.reasoningStreaming')
        : t('workbench.builder.stepWorking', {
            action: formatWorkbenchToolTitle(activeStep.part.toolName, t, {
              locale: activeLocale,
              pluginToolDisplayNames,
            }),
          });
    headerLabel =
      liveElapsedMs !== undefined ? `${actionLabel} · ${formatElapsedDuration(liveElapsedMs)}` : actionLabel;
  }

  return (
    <div className="w-full py-0.5">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="group inline-flex max-w-full select-none items-center gap-1.5 rounded-md px-0.5 py-0.5 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
      >
        {isStreaming && <Loader2 size={12} className="shrink-0 animate-spin text-primary" />}
        <span className="truncate">{headerLabel}</span>
        {open ? (
          <ChevronDown size={12} className="shrink-0 opacity-70 group-hover:opacity-100" />
        ) : (
          <ChevronRight size={12} className="shrink-0 opacity-70 group-hover:opacity-100" />
        )}
      </button>

      {open && (
        <div className="mt-1.5 ml-1.5 space-y-1 border-l border-border/80 pl-3">
          {steps.map((step) => {
            const detailOpen = expandedStepId === step.id;
            if (step.kind === 'reasoning') {
              return (
                <div key={step.id} className="text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => setExpandedStepId(detailOpen ? null : step.id)}
                    className="flex w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <Brain size={12} className={step.streaming ? 'shrink-0 animate-pulse text-primary' : 'shrink-0 opacity-75'} />
                    <span className="truncate">
                      {step.streaming ? t('workbench.builder.reasoningStreaming') : t('workbench.builder.reasoningDone')}
                    </span>
                  </button>
                  {(detailOpen || step.streaming) && step.text.trim() && (
                    <div className="mt-1 max-h-36 overflow-y-auto rounded-lg bg-muted/45 px-2.5 py-1.5 font-mono text-[10.5px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
                      {step.text}
                    </div>
                  )}
                </div>
              );
            }

            const { part } = step;
            const meta = getWorkbenchToolPresentation(part.toolName);
            const title = formatWorkbenchToolTitle(part.toolName, t, {
              locale: activeLocale,
              pluginToolDisplayNames,
            });
            const running = part.state === 'input-streaming' || part.state === 'input-available';
            const isError = part.state === 'output-error';
            const output = part.state === 'output-available' ? part.output : undefined;
            const { summary, failed } = summarizeWorkbenchToolOutcome(
              part.toolName,
              part.input,
              output,
              running,
              isError,
              t,
            );

            return (
              <div key={step.id} className="text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setExpandedStepId(detailOpen ? null : step.id)}
                  className="flex w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span className="shrink-0">
                    {running ? (
                      <Loader2 size={12} className="animate-spin text-primary" />
                    ) : failed ? (
                      <AlertCircle size={12} className="text-amber-500" />
                    ) : (
                      <Check size={12} className="text-emerald-600 dark:text-emerald-400" />
                    )}
                  </span>
                  <span className="shrink-0 opacity-75">{meta.icon}</span>
                  <span className="truncate text-foreground/85">{title}</span>
                  {summary && (
                    <span className="max-w-[120px] shrink-0 truncate font-mono text-[10.5px] text-muted-foreground/80">
                      {summary}
                    </span>
                  )}
                </button>
                {detailOpen && (
                  <div className="mt-1 grid gap-1.5 rounded-lg bg-muted/45 p-2 text-[10.5px]">
                    {part.input !== undefined && (
                      <pre className="m-0 max-h-32 overflow-auto font-mono leading-relaxed text-muted-foreground">
                        {formatJson(part.input)}
                      </pre>
                    )}
                    {part.state === 'output-available' && part.output !== undefined && (
                      <pre className="m-0 max-h-40 overflow-auto border-t border-border/50 pt-1.5 font-mono leading-relaxed text-foreground/85">
                        {formatJson(part.output)}
                      </pre>
                    )}
                    {part.state === 'output-error' && part.errorText && (
                      <div className="font-mono text-danger">{part.errorText}</div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

import { useReducedMotion } from '@motus-ai/seed-sdk/react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DynamicToolUIPart } from 'ai';
import { ShimmerText } from '../../../components/Shimmer';
import {
  formatToolSubStepHint,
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

export type GroupedChainStep =
  | { kind: 'tool'; id: string; part: DynamicToolUIPart }
  | {
      kind: 'tool-group';
      id: string;
      toolName: string;
      target: string;
      parts: Array<{ id: string; part: DynamicToolUIPart }>;
    };

/**
 * Merges consecutive tool calls with the same tool and target into a single grouped row,
 * omitting internal reasoning steps from the persisted timeline.
 */
export function groupChainOfThoughtSteps(
  steps: ChainOfThoughtStep[],
  getTarget: (part: DynamicToolUIPart) => string,
): GroupedChainStep[] {
  const grouped: GroupedChainStep[] = [];
  for (const step of steps) {
    if (step.kind === 'reasoning') continue;
    const target = getTarget(step.part);
    const prev = grouped.at(-1);
    if (prev && prev.kind === 'tool' && prev.part.toolName === step.part.toolName && getTarget(prev.part) === target) {
      grouped[grouped.length - 1] = {
        kind: 'tool-group',
        id: `group-${prev.id}`,
        toolName: step.part.toolName,
        target,
        parts: [
          { id: prev.id, part: prev.part },
          { id: step.id, part: step.part },
        ],
      };
    } else if (prev && prev.kind === 'tool-group' && prev.toolName === step.part.toolName && prev.target === target) {
      prev.parts.push({ id: step.id, part: step.part });
    } else {
      grouped.push(step);
    }
  }
  return grouped;
}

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

function StepDetailsDrawer({ part }: { part: DynamicToolUIPart }) {
  return (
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
  );
}

/**
 * Compact collapsible execution timeline with single-icon tool rows, right-aligned non-truncating
 * outcome badges, shimmer streaming status without exposed thinking prose, and grouped identical calls.
 */
export function ChainOfThought({
  steps,
  isStreaming = false,
  startedAt,
  durationMs,
  datasetDisplayNames,
}: {
  steps: ChainOfThoughtStep[];
  isStreaming?: boolean;
  startedAt?: number;
  durationMs?: number;
  datasetDisplayNames?: Record<string, string>;
}) {
  const { t, i18n } = useTranslation();
  const reducedMotion = useReducedMotion();
  const pluginToolDisplayNames = usePluginToolDisplayNames();
  const activeLocale = i18n.resolvedLanguage || i18n.language;
  const [open, setOpen] = useState(false);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const fallbackStartRef = useRef<number | undefined>(isStreaming ? Date.now() : undefined);
  const [now, setNow] = useState(() => Date.now());
  const [capturedDurationMs, setCapturedDurationMs] = useState<number | undefined>(undefined);

  useEffect(() => {
    if (isStreaming) {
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
  // Pure thinking leaves no trace once completed.
  if (!isStreaming && toolSteps.length === 0) return null;

  const activeStep = steps.at(-1);
  const effectiveDurationMs = durationMs ?? capturedDurationMs;
  const liveStart = startedAt ?? fallbackStartRef.current;
  const liveElapsedMs = liveStart !== undefined ? Math.max(1000, now - liveStart) : undefined;

  let headerLabel =
    effectiveDurationMs !== undefined
      ? t('workbench.builder.workedFor', { duration: formatElapsedDuration(effectiveDurationMs) })
      : t('workbench.builder.stepsCompleted', { count: toolSteps.length });

  if (isStreaming && activeStep) {
    if (activeStep.kind === 'reasoning') {
      headerLabel =
        liveElapsedMs !== undefined
          ? t('workbench.builder.thinkingFor', { duration: formatElapsedDuration(liveElapsedMs) })
          : t('workbench.builder.reasoningStreaming');
    } else {
      const actionLabel = t('workbench.builder.stepWorking', {
        action: formatWorkbenchToolTitle(activeStep.part.toolName, t, {
          locale: activeLocale,
          pluginToolDisplayNames,
        }),
      });
      headerLabel =
        liveElapsedMs !== undefined ? `${actionLabel} · ${formatElapsedDuration(liveElapsedMs)}` : actionLabel;
    }
  }

  const canExpand = toolSteps.length > 0;

  const resolveStepOutcome = (part: DynamicToolUIPart) => {
    const running = part.state === 'input-streaming' || part.state === 'input-available';
    const isError = part.state === 'output-error';
    const output = part.state === 'output-available' ? part.output : undefined;
    return {
      running,
      ...summarizeWorkbenchToolOutcome(part.toolName, part.input, output, running, isError, t, {
        datasetDisplayNames,
      }),
    };
  };

  const groupedSteps = groupChainOfThoughtSteps(steps, (part) => resolveStepOutcome(part).target);

  const headerTextNode =
    isStreaming && !reducedMotion ? (
      <ShimmerText
        text={headerLabel}
        color="var(--muted-foreground)"
        shineColor="var(--foreground)"
        speed={1.8}
        delay={0.3}
        className="truncate"
      />
    ) : (
      <span className="truncate">{headerLabel}</span>
    );

  return (
    <div className="w-full py-0.5">
      {canExpand ? (
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="group inline-flex max-w-full select-none items-center gap-1.5 rounded-md px-0.5 py-0.5 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
        >
          {headerTextNode}
          {open ? (
            <ChevronDown size={12} className="shrink-0 opacity-70 group-hover:opacity-100" />
          ) : (
            <ChevronRight size={12} className="shrink-0 opacity-70 group-hover:opacity-100" />
          )}
        </button>
      ) : (
        <div className="inline-flex max-w-full select-none items-center px-0.5 py-0.5 text-left text-[12px] text-muted-foreground">
          {headerTextNode}
        </div>
      )}

      {open && canExpand && (
        <div className="mt-1.5 ml-1.5 space-y-1.5 border-l border-border/75 pl-3">
          {groupedSteps.map((step) => {

            if (step.kind === 'tool-group') {
              const groupOpen = expandedGroupId === step.id;
              const meta = getWorkbenchToolPresentation(step.toolName);
              const title = formatWorkbenchToolTitle(step.toolName, t, {
                locale: activeLocale,
                pluginToolDisplayNames,
              });
              const outcomes = step.parts.map((entry) => ({
                ...entry,
                outcome: resolveStepOutcome(entry.part),
              }));
              const anyRunning = outcomes.some((o) => o.outcome.running);
              const anyFailed = outcomes.some((o) => !o.outcome.running && o.outcome.failed);

              return (
                <div key={step.id} className="text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => setExpandedGroupId(groupOpen ? null : step.id)}
                    className="flex w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <span className="shrink-0">
                      {anyRunning ? (
                        <Loader2 size={12} className="animate-spin text-primary" />
                      ) : anyFailed ? (
                        <AlertCircle size={12} className="text-amber-500" />
                      ) : (
                        <span className="inline-flex opacity-75">{meta.icon}</span>
                      )}
                    </span>
                    <span className="min-w-0 flex flex-1 items-center gap-1.5">
                      <span className="shrink-0 text-foreground/85">{title}</span>
                      {step.target && (
                        <span className="min-w-0 truncate text-[11px] text-muted-foreground/80">
                          {step.target}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 tabular-nums text-[10.5px] text-muted-foreground/75">
                      {t('workbench.tools.summary.callCount', { count: step.parts.length })}
                    </span>
                    {groupOpen ? (
                      <ChevronDown size={11} className="shrink-0 opacity-60" />
                    ) : (
                      <ChevronRight size={11} className="shrink-0 opacity-60" />
                    )}
                  </button>
                  {groupOpen && (
                    <div className="mt-1 ml-2.5 space-y-1 border-l border-border/55 pl-2.5">
                      {outcomes.map((entry, idx) => {
                        const subOpen = expandedStepId === entry.id;
                        const hint = formatToolSubStepHint(entry.part.toolName, entry.part.input);
                        return (
                          <div key={entry.id} className="text-[11px]">
                            <button
                              type="button"
                              onClick={() => setExpandedStepId(subOpen ? null : entry.id)}
                              className="flex w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground/85 transition-colors hover:text-foreground"
                            >
                              <span className="shrink-0 tabular-nums text-[10.5px] text-muted-foreground/65">
                                #{idx + 1}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-[10.5px] text-muted-foreground/80">
                                {hint || title}
                              </span>
                              {entry.outcome.running ? (
                                <Loader2 size={11} className="shrink-0 animate-spin text-primary" />
                              ) : entry.outcome.failed ? (
                                <AlertCircle size={11} className="shrink-0 text-amber-500" />
                              ) : null}
                              {entry.outcome.badge && (
                                <span className="shrink-0 tabular-nums text-[10.5px] text-muted-foreground/75">
                                  {entry.outcome.badge}
                                </span>
                              )}
                            </button>
                            {subOpen && <StepDetailsDrawer part={entry.part} />}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }

            const detailOpen = expandedStepId === step.id;
            const { part } = step;
            const meta = getWorkbenchToolPresentation(part.toolName);
            const title = formatWorkbenchToolTitle(part.toolName, t, {
              locale: activeLocale,
              pluginToolDisplayNames,
            });
            const { target, badge, failed, running } = resolveStepOutcome(part);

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
                      <span className="inline-flex opacity-75">{meta.icon}</span>
                    )}
                  </span>
                  <span className="min-w-0 flex flex-1 items-center gap-1.5">
                    <span className="shrink-0 text-foreground/85">{title}</span>
                    {target && (
                      <span className="min-w-0 truncate text-[11px] text-muted-foreground/80">
                        {target}
                      </span>
                    )}
                  </span>
                  {badge && (
                    <span className="shrink-0 tabular-nums text-[10.5px] text-muted-foreground/75">
                      {badge}
                    </span>
                  )}
                </button>
                {detailOpen && <StepDetailsDrawer part={part} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

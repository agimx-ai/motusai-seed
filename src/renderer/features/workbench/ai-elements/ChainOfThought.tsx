import { useReducedMotion } from '@motus-ai/seed-sdk/react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ExternalLink,
  Loader2,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DynamicToolUIPart } from 'ai';
import type { WorkbenchStepItem, WorkbenchStepStatus } from '../../../../shared/agent-runtime';
import {
  detectOsFilePermissionError,
  type DetectedOsFilePermissionError,
} from '../../../../shared/os-file-permission';
import { ShimmerText } from '../../../components/Shimmer';
import {
  formatToolSubStepHint,
  formatWorkbenchToolTitle,
  getWorkbenchToolPresentation,
  summarizeWorkbenchToolOutcome,
  usePluginToolDisplayNames,
  usePluginToolMeta,
  useWorkbenchDeveloperMode,
} from './tool-presentation';

const BUSINESS_COLLAPSE_TOOLS = new Set(['workbench_write_staging', 'workbench_inspect']);
const UPDATE_STEPS_TOOL_NAME = 'workbench_update_steps';
const VALID_STEP_STATUSES = new Set<WorkbenchStepStatus>([
  'pending',
  'in_progress',
  'done',
  'skipped',
  'failed',
]);

function parseStepList(raw: unknown): WorkbenchStepItem[] {
  if (!Array.isArray(raw)) return [];
  const list: WorkbenchStepItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as { title?: unknown; status?: unknown };
    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    if (!title) continue;
    const status =
      typeof rec.status === 'string' && VALID_STEP_STATUSES.has(rec.status as WorkbenchStepStatus)
        ? (rec.status as WorkbenchStepStatus)
        : 'pending';
    list.push({ title, status });
  }
  return list;
}

/**
 * Extracts the latest execution checklist reported via `workbench_update_steps`
 * inside this ChainOfThought segment, falling back to streaming inputs if available.
 */
export function extractLatestPlanSteps(steps: readonly ChainOfThoughtStep[]): WorkbenchStepItem[] {
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (!step || step.kind !== 'tool' || step.part.toolName !== UPDATE_STEPS_TOOL_NAME) {
      continue;
    }
    if (step.part.state === 'output-available' && step.part.output && typeof step.part.output === 'object') {
      const parsed = parseStepList((step.part.output as { steps?: unknown }).steps);
      if (parsed.length > 0) return parsed;
    }
    if (step.part.input && typeof step.part.input === 'object') {
      const parsed = parseStepList((step.part.input as { steps?: unknown }).steps);
      if (parsed.length > 0) return parsed;
    }
  }
  return [];
}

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
  | { kind: 'note'; id: string; text: string }
  | { kind: 'tool'; id: string; part: DynamicToolUIPart };

export type GroupedChainStep =
  | { kind: 'note'; id: string; text: string }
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
 * optionally collapsing noise tools (such as incremental page writes) into one clean row,
 * preserving mid-turn narrative notes in chronological order and omitting internal reasoning steps.
 */
export function groupChainOfThoughtSteps(
  steps: ChainOfThoughtStep[],
  getTarget: (part: DynamicToolUIPart) => string,
  options?: { collapseTools?: ReadonlySet<string> },
): GroupedChainStep[] {
  const collapseTools = options?.collapseTools;
  const grouped: GroupedChainStep[] = [];
  for (const step of steps) {
    if (step.kind === 'reasoning') continue;
    if (step.kind === 'note') {
      grouped.push(step);
      continue;
    }
    const prev = grouped.at(-1);
    if (collapseTools?.has(step.part.toolName) && prev && prev.kind === 'tool' && prev.part.toolName === step.part.toolName) {
      grouped[grouped.length - 1] = {
        kind: 'tool',
        id: step.id,
        part: step.part,
      };
      continue;
    }
    const target = getTarget(step.part);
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
    <div className="mt-1 grid min-w-0 max-w-full gap-1.5 overflow-hidden rounded-lg bg-muted/45 p-2 text-[10.5px]">
      {part.input !== undefined && (
        <pre className="m-0 max-h-32 min-w-0 max-w-full overflow-auto font-mono leading-relaxed text-muted-foreground">
          {formatJson(part.input)}
        </pre>
      )}
      {part.state === 'output-available' && part.output !== undefined && (
        <pre className="m-0 max-h-40 min-w-0 max-w-full overflow-auto border-t border-border/50 pt-1.5 font-mono leading-relaxed text-foreground/85">
          {formatJson(part.output)}
        </pre>
      )}
      {part.state === 'output-error' && part.errorText && (
        <div className="min-w-0 break-all whitespace-pre-wrap font-mono text-danger">{part.errorText}</div>
      )}
    </div>
  );
}

/**
 * Compact collapsible execution timeline with inline status header, real tool/plugin icons,
 * business-friendly labels, and developer-only raw JSON diagnostic drawers.
 */
export function ChainOfThought({
  steps,
  isStreaming = false,
  isPaused = false,
  startedAt,
  durationMs,
  pausedMs = 0,
  pausedAt = null,
  datasetDisplayNames,
  initialPlanSteps,
}: {
  steps: ChainOfThoughtStep[];
  isStreaming?: boolean;
  isPaused?: boolean;
  startedAt?: number;
  durationMs?: number;
  pausedMs?: number;
  pausedAt?: number | null;
  datasetDisplayNames?: Record<string, string>;
  initialPlanSteps?: readonly string[];
}) {
  const { t, i18n } = useTranslation();
  const reducedMotion = useReducedMotion();
  const pluginToolDisplayNames = usePluginToolDisplayNames();
  const pluginToolMeta = usePluginToolMeta();
  const developerMode = useWorkbenchDeveloperMode();
  const activeLocale = i18n.resolvedLanguage || i18n.language;
  const [open, setOpen] = useState(false);
  const [stepsExpanded, setStepsExpanded] = useState(true);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const fallbackStartRef = useRef<number | undefined>(isStreaming ? Date.now() : undefined);
  const wasStreamingRef = useRef(isStreaming);
  const [now, setNow] = useState(() => (typeof pausedAt === 'number' ? pausedAt : Date.now()));
  const [capturedDurationMs, setCapturedDurationMs] = useState<number | undefined>(undefined);
  const effectivelyPaused = isStreaming && (isPaused || typeof pausedAt === 'number');

  useEffect(() => {
    if (isStreaming) {
      wasStreamingRef.current = true;
      if (fallbackStartRef.current === undefined) {
        fallbackStartRef.current = startedAt ?? Date.now();
      }
      if (effectivelyPaused) {
        setNow(typeof pausedAt === 'number' ? pausedAt : Date.now());
        return undefined;
      }
      setNow(Date.now());
      const timer = window.setInterval(() => setNow(Date.now()), 1000);
      return () => window.clearInterval(timer);
    }
    setOpen(false);
    // Only capture elapsed duration when transitioning out of an active live stream;
    // historical persisted messages without stored durationMs fall back to step counts.
    if (
      wasStreamingRef.current &&
      durationMs === undefined &&
      (startedAt !== undefined || fallbackStartRef.current !== undefined)
    ) {
      const start = startedAt ?? fallbackStartRef.current!;
      const stopAt = typeof pausedAt === 'number' ? pausedAt : Date.now();
      setCapturedDurationMs((prev) => prev ?? Math.max(1000, stopAt - start - pausedMs));
    }
    wasStreamingRef.current = false;
    return undefined;
  }, [durationMs, effectivelyPaused, isStreaming, pausedAt, pausedMs, startedAt]);

  if (!steps.length) return null;

  const visibleSteps = developerMode
    ? steps
    : steps.filter((s) => !(s.kind === 'tool' && s.part.toolName === UPDATE_STEPS_TOOL_NAME));
  const toolSteps = visibleSteps.filter((s) => s.kind === 'tool');
  const noteSteps = visibleSteps.filter((s) => s.kind === 'note');
  const reportedPlanSteps = extractLatestPlanSteps(steps);

  const lastCompletedToolStep = [...toolSteps]
    .reverse()
    .find((s) => s.part.state !== 'input-streaming' && s.part.state !== 'input-available');
  const hasTerminalToolError = lastCompletedToolStep?.part.state === 'output-error';

  const planSteps: WorkbenchStepItem[] =
    reportedPlanSteps.length > 0
      ? reportedPlanSteps
      : initialPlanSteps && initialPlanSteps.length > 0 && (isStreaming || toolSteps.length > 0)
        ? initialPlanSteps.map((title, idx) => ({
            title: title.trim(),
            status: isStreaming
              ? idx === 0
                ? 'in_progress'
                : 'pending'
              : hasTerminalToolError
                ? idx === 0
                  ? 'failed'
                  : 'pending'
                : 'done',
          }))
        : [];

  // Pure thinking leaves no trace once completed.
  if (!isStreaming && toolSteps.length === 0 && noteSteps.length === 0 && planSteps.length === 0) return null;

  const resolveStepOutcome = (part: DynamicToolUIPart) => {
    const running = isStreaming && (part.state === 'input-streaming' || part.state === 'input-available');
    const isError = part.state === 'output-error';
    const output = part.state === 'output-available' ? part.output : undefined;
    return {
      running,
      ...summarizeWorkbenchToolOutcome(part.toolName, part.input, output, running, isError, t, {
        datasetDisplayNames,
        developerMode,
        ...(isError ? { errorText: part.errorText } : {}),
      }),
    };
  };

  const groupedSteps = groupChainOfThoughtSteps(visibleSteps, (part) => resolveStepOutcome(part).target, {
    collapseTools: developerMode ? undefined : BUSINESS_COLLAPSE_TOOLS,
  });

  const activeSource = developerMode ? steps : visibleSteps;
  const activeStep = [...activeSource].reverse().find((s) => s.kind !== 'note');
  const groupedToolCount = groupedSteps.filter((s) => s.kind !== 'note').length;
  const effectiveDurationMs = durationMs ?? capturedDurationMs;
  const liveStart = startedAt ?? fallbackStartRef.current;
  const effectiveNow = effectivelyPaused && typeof pausedAt === 'number' ? pausedAt : now;
  const liveElapsedMs = liveStart !== undefined ? Math.max(1000, effectiveNow - liveStart - pausedMs) : undefined;

  let headerLabel =
    effectiveDurationMs !== undefined
      ? t('workbench.builder.workedFor', { duration: formatElapsedDuration(effectiveDurationMs) })
      : t('workbench.builder.stepsCompleted', { count: groupedToolCount || groupedSteps.length });

  let streamingIcon: ReactNode = <Sparkles size={12} className="text-muted-foreground" />;
  let streamingMotionKey = 'reasoning';
  let streamingTarget = '';

  if (isStreaming) {
    if (!activeStep || activeStep.kind === 'reasoning') {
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
      const activeOutcome = resolveStepOutcome(activeStep.part);
      streamingTarget = activeOutcome.target;
      streamingIcon = getWorkbenchToolPresentation(activeStep.part.toolName, pluginToolMeta).icon;
      streamingMotionKey = `tool:${activeStep.part.toolName}:${streamingTarget}`;
      headerLabel = actionLabel;
    }
  }

  const canExpand = toolSteps.length > 0 || noteSteps.length > 0;
  const activeToolStreaming = isStreaming && activeStep?.kind === 'tool';
  const activelyStreamingHeader = isStreaming && !effectivelyPaused;
  const completedStepCount = planSteps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  const allStepsComplete = planSteps.length > 0 && completedStepCount === planSteps.length;
  const progressRatio = planSteps.length > 0 ? completedStepCount / planSteps.length : 0;

  let permissionIssue: DetectedOsFilePermissionError | null = null;
  for (const step of toolSteps) {
    if (step.part.state !== 'output-error') continue;
    const detected = detectOsFilePermissionError(step.part.errorText);
    if (!detected) continue;
    if (!permissionIssue || detected.scope === 'full_disk_access') {
      permissionIssue = detected;
      if (detected.scope === 'full_disk_access') break;
    }
  }

  const motusWindow = typeof window !== 'undefined' ? window.motusWindow : undefined;
  const isMacOs = motusWindow?.platform === 'darwin';
  const permissionScope = permissionIssue?.scope;
  const canOpenPrivacySettings =
    isMacOs && Boolean(permissionScope) && typeof motusWindow?.openSystemPrivacySettings === 'function';

  let permissionTitle = '';
  let permissionHint = '';
  if (permissionIssue) {
    if (isMacOs) {
      if (permissionIssue.scope === 'full_disk_access') {
        permissionTitle = t('workbench.tools.permission.fullDiskTitle');
        permissionHint = t('workbench.tools.permission.macFullDiskHint');
      } else {
        const folderLabel =
          permissionIssue.folderKind && permissionIssue.folderKind !== 'protected'
            ? t(`workbench.tools.permission.folders.${permissionIssue.folderKind}`)
            : '';
        permissionTitle = folderLabel
          ? t('workbench.tools.permission.folderNamedTitle', { folder: folderLabel })
          : t('workbench.tools.permission.filesAndFoldersTitle');
        permissionHint = t('workbench.tools.permission.macFilesHint');
      }
    } else {
      permissionTitle = t('workbench.tools.permission.genericTitle');
      permissionHint = t('workbench.tools.permission.genericHint');
    }
  }

  const headerTextNode =
    activelyStreamingHeader && !reducedMotion ? (
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={streamingMotionKey}
          initial={{ opacity: 0, y: 2 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -2 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          className="inline-flex min-w-0 items-center gap-1.5 truncate"
        >
          <ShimmerText
            text={streamingTarget ? `${headerLabel} · ${streamingTarget}` : headerLabel}
            color="var(--muted-foreground)"
            shineColor="var(--foreground)"
            speed={1.8}
            delay={0.3}
            className="truncate"
          />
        </motion.span>
      </AnimatePresence>
    ) : (
      <span className="truncate">
        {activeToolStreaming && streamingTarget ? `${headerLabel} · ${streamingTarget}` : headerLabel}
      </span>
    );

  const headerLeadingBadge = isStreaming ? (
    <span
      data-slot="chain-header-streaming-icon"
      className={
        reducedMotion || effectivelyPaused
          ? 'inline-flex shrink-0 items-center justify-center text-muted-foreground'
          : 'inline-flex shrink-0 items-center justify-center text-muted-foreground animate-pulse'
      }
    >
      {streamingIcon}
    </span>
  ) : hasTerminalToolError ? (
    <AlertCircle data-slot="chain-header-error-icon" size={12} className="shrink-0 text-amber-500" />
  ) : null;

  const ringCircumference = 2 * Math.PI * 5;
  const ringOffset = ringCircumference * (1 - progressRatio);

  return (
    <div className="w-full py-0.5">
      <div className="flex min-w-0 items-center gap-0.5">
        {canExpand ? (
          <button
            type="button"
            onClick={() => setOpen((prev) => !prev)}
            className="group inline-flex min-w-0 max-w-full select-none items-center gap-1.5 rounded-md px-0.5 py-0.5 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
          >
            {headerLeadingBadge}
            {headerTextNode}
            {activeToolStreaming && liveElapsedMs !== undefined && (
              <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground/70">
                {formatElapsedDuration(liveElapsedMs)}
              </span>
            )}
            {open ? (
              <ChevronDown size={12} className="shrink-0 opacity-70 group-hover:opacity-100" />
            ) : (
              <ChevronRight size={12} className="shrink-0 opacity-70 group-hover:opacity-100" />
            )}
          </button>
        ) : (
          <div className="inline-flex min-w-0 max-w-full select-none items-center gap-1.5 px-0.5 py-0.5 text-left text-[12px] text-muted-foreground">
            {headerLeadingBadge}
            {headerTextNode}
          </div>
        )}

        {planSteps.length > 0 && (
          <button
            type="button"
            data-testid="workbench-steps-toggle"
            aria-expanded={stepsExpanded}
            onClick={() => setStepsExpanded((prev) => !prev)}
            className="inline-flex shrink-0 cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded-md px-0.5 py-0.5 text-[12px] font-medium text-foreground/80 transition-colors hover:bg-muted/60 hover:text-foreground"
          >
            <svg width="13" height="13" viewBox="0 0 14 14" aria-hidden="true" className="shrink-0 -rotate-90">
              <circle
                cx="7"
                cy="7"
                r="5"
                fill="none"
                strokeWidth="1.6"
                className="stroke-muted-foreground/30"
              />
              <circle
                cx="7"
                cy="7"
                r="5"
                fill="none"
                strokeWidth="1.6"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                strokeLinecap="round"
                className={
                  allStepsComplete
                    ? 'stroke-foreground/75'
                    : isStreaming && !effectivelyPaused
                      ? 'stroke-[#007aff] dark:stroke-[#0a84ff]'
                      : hasTerminalToolError
                        ? 'stroke-amber-500/80'
                        : 'stroke-muted-foreground/55'
                }
              />
            </svg>
            <span className="tabular-nums">
              {t('workbench.builder.stepsProgress', {
                completed: completedStepCount,
                total: planSteps.length,
              })}
            </span>
          </button>
        )}
      </div>

      {stepsExpanded && planSteps.length > 0 && (
        <div
          data-testid="workbench-steps-card"
          className="mt-1.5 rounded-[14px] border border-border/75 bg-card/80 px-3.5 py-2.5"
        >
          <ul className="space-y-1.5">
            {planSteps.map((item, idx) => {
              const isActiveRunning = isStreaming && !effectivelyPaused && item.status === 'in_progress';
              const isPausedStep = effectivelyPaused && item.status === 'in_progress';
              const isInterrupted = !isStreaming && item.status === 'in_progress';
              const displayStatus = isInterrupted ? 'interrupted' : item.status;
              return (
                <li
                  key={`${idx}-${item.title}`}
                  data-step-status={displayStatus}
                  className="flex items-start gap-2 text-[12px] leading-snug"
                >
                  <span className="mt-[2px] inline-flex shrink-0 items-center justify-center">
                    {item.status === 'done' ? (
                      <CheckCircle2 size={14} className="text-muted-foreground/75" />
                    ) : isActiveRunning ? (
                      <Loader2
                        size={14}
                        className={
                          reducedMotion
                            ? 'text-[#007aff] dark:text-[#0a84ff]'
                            : 'animate-spin text-[#007aff] dark:text-[#0a84ff]'
                        }
                      />
                    ) : isPausedStep ? (
                      <Loader2 size={14} className="text-[#007aff] dark:text-[#0a84ff]" />
                    ) : isInterrupted ? (
                      hasTerminalToolError ? (
                        <AlertCircle size={14} className="text-amber-500" />
                      ) : (
                        <Circle size={14} className="text-muted-foreground/55" />
                      )
                    ) : item.status === 'failed' ? (
                      <AlertCircle size={14} className="text-destructive" />
                    ) : (
                      <Circle size={14} className="text-muted-foreground/45" />
                    )}
                  </span>
                  <span
                    className={
                      isActiveRunning || isPausedStep
                        ? 'min-w-0 flex-1 font-medium text-foreground'
                        : item.status === 'done'
                          ? 'min-w-0 flex-1 text-foreground/70'
                          : item.status === 'skipped'
                            ? 'min-w-0 flex-1 text-muted-foreground line-through'
                            : item.status === 'failed'
                              ? 'min-w-0 flex-1 text-destructive'
                              : 'min-w-0 flex-1 text-muted-foreground'
                    }
                  >
                    {item.title}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {permissionIssue && (
        <div
          data-slot="os-permission-guidance"
          className="mt-1.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-2.5 py-2 text-[11.5px] dark:border-amber-400/30 dark:bg-amber-400/[0.08]"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <ShieldAlert size={14} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="min-w-0 flex-1">
              <div className="font-medium text-foreground">{permissionTitle}</div>
              <div className="mt-0.5 leading-snug text-muted-foreground">{permissionHint}</div>
            </div>
          </div>
          {canOpenPrivacySettings && motusWindow && permissionScope && (
            <button
              type="button"
              onClick={() => void motusWindow.openSystemPrivacySettings(permissionScope)}
              className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-amber-500/15 px-2.5 text-[11px] font-medium text-amber-800 transition-colors hover:bg-amber-500/25 dark:bg-amber-400/20 dark:text-amber-200 dark:hover:bg-amber-400/30"
            >
              <span>{t('workbench.tools.permission.openSettings')}</span>
              <ExternalLink size={11} />
            </button>
          )}
        </div>
      )}

      {open && canExpand && (
        <div className="mt-1.5 ml-1.5 space-y-1.5 border-l border-border/75 pl-3">
          {groupedSteps.map((step) => {
            if (step.kind === 'note') {
              return (
                <div
                  key={step.id}
                  data-slot="chain-note-step"
                  className="py-0.5 text-[11.5px] leading-relaxed text-muted-foreground/90 whitespace-pre-wrap break-words"
                >
                  {step.text}
                </div>
              );
            }
            if (step.kind === 'tool-group') {
              const groupOpen = expandedGroupId === step.id;
              const meta = getWorkbenchToolPresentation(step.toolName, pluginToolMeta);
              const title = formatWorkbenchToolTitle(step.toolName, t, {
                locale: activeLocale,
                pluginToolDisplayNames,
              });
              const outcomes = step.parts.map((entry) => ({
                ...entry,
                outcome: resolveStepOutcome(entry.part),
              }));
              const anyRunning = outcomes.some((o) => o.outcome.running);
              const lastCompletedInGroup = [...outcomes].reverse().find((o) => !o.outcome.running);
              const groupFailed = Boolean(lastCompletedInGroup?.outcome.failed);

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
                      ) : groupFailed ? (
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
                        const subOpen = developerMode && expandedStepId === entry.id;
                        const hint = developerMode ? formatToolSubStepHint(entry.part.toolName, entry.part.input) : '';
                        const subRowContent = (
                          <>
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
                          </>
                        );
                        return (
                          <div key={entry.id} className="text-[11px]">
                            {developerMode ? (
                              <button
                                type="button"
                                onClick={() => setExpandedStepId(subOpen ? null : entry.id)}
                                className="flex w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground/85 transition-colors hover:text-foreground"
                              >
                                {subRowContent}
                              </button>
                            ) : (
                              <div className="flex w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground/85">
                                {subRowContent}
                              </div>
                            )}
                            {subOpen && <StepDetailsDrawer part={entry.part} />}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            }

            const detailOpen = developerMode && expandedStepId === step.id;
            const { part } = step;
            const meta = getWorkbenchToolPresentation(part.toolName, pluginToolMeta);
            const title = formatWorkbenchToolTitle(part.toolName, t, {
              locale: activeLocale,
              pluginToolDisplayNames,
            });
            const { target, badge, failed, running } = resolveStepOutcome(part);
            const singleRowContent = (
              <>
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
              </>
            );

            return (
              <div key={step.id} className="text-[11.5px]">
                {developerMode ? (
                  <button
                    type="button"
                    onClick={() => setExpandedStepId(detailOpen ? null : step.id)}
                    className="flex w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground transition-colors hover:text-foreground"
                  >
                    {singleRowContent}
                  </button>
                ) : (
                  <div className="flex w-full items-center gap-1.5 py-0.5 text-left text-muted-foreground">
                    {singleRowContent}
                  </div>
                )}
                {detailOpen && <StepDetailsDrawer part={part} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

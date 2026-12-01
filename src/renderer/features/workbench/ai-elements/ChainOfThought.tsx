import {
  AlertCircle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  FileCode2,
  FileText,
  FolderSearch,
  GitBranch,
  HelpCircle,
  History,
  Loader2,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DynamicToolUIPart } from 'ai';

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

function toolMeta(toolName: string): { labelKey: string; icon: ReactNode } {
  switch (toolName) {
    case 'workbench_create_app':
      return { labelKey: 'workbench.tools.createApp', icon: <Sparkles size={12} /> };
    case 'workbench_inspect':
      return { labelKey: 'workbench.tools.inspect', icon: <Search size={12} /> };
    case 'workbench_write_staging':
      return { labelKey: 'workbench.tools.writeStaging', icon: <FileCode2 size={12} /> };
    case 'workbench_verify':
      return { labelKey: 'workbench.tools.verify', icon: <ShieldCheck size={12} /> };
    case 'workbench_publish':
      return { labelKey: 'workbench.tools.publish', icon: <Rocket size={12} /> };
    case 'workbench_git_log':
      return { labelKey: 'workbench.tools.gitLog', icon: <History size={12} /> };
    case 'workbench_git_diff':
      return { labelKey: 'workbench.tools.gitDiff', icon: <GitBranch size={12} /> };
    case 'workbench_git_revert':
      return { labelKey: 'workbench.tools.gitRevert', icon: <History size={12} /> };
    case 'workbench_list_local_file':
      return { labelKey: 'workbench.tools.listAttachment', icon: <FolderSearch size={12} /> };
    case 'workbench_read_local_file':
      return { labelKey: 'workbench.tools.readAttachment', icon: <FileText size={12} /> };
    case 'workbench_preview_dataset':
      return { labelKey: 'workbench.tools.previewDataset', icon: <Database size={12} /> };
    case 'ask_user':
      return { labelKey: '', icon: <HelpCircle size={12} /> };
    default:
      return { labelKey: '', icon: <Wrench size={12} /> };
  }
}

function summarizeTool(part: DynamicToolUIPart): { summary: string; failed: boolean; running: boolean } {
  const running = part.state === 'input-streaming' || part.state === 'input-available';
  if (running) return { summary: '', failed: false, running: true };
  if (part.state === 'output-error') return { summary: '', failed: true, running: false };

  const out =
    part.state === 'output-available' && part.output && typeof part.output === 'object'
      ? (part.output as Record<string, unknown>)
      : null;
  const inp = part.input && typeof part.input === 'object' ? (part.input as Record<string, unknown>) : null;

  if (part.toolName === 'workbench_write_staging') {
    const written = Array.isArray(out?.written)
      ? out.written.map(String)
      : inp?.files && typeof inp.files === 'object'
        ? Object.keys(inp.files as Record<string, unknown>)
        : [];
    return { summary: written.join(', '), failed: false, running: false };
  }
  if (part.toolName === 'workbench_verify') {
    if (out?.ok === true) {
      return {
        summary: typeof out.durationMs === 'number' ? `${out.durationMs}ms` : '',
        failed: false,
        running: false,
      };
    }
    const count = Array.isArray(out?.issues) ? out.issues.length : 0;
    return { summary: count ? `${count} 个待修复` : '未通过', failed: true, running: false };
  }
  if (part.toolName === 'workbench_publish') {
    if (out?.published === true) {
      return {
        summary: typeof out.bundleHash === 'string' ? `#${out.bundleHash.slice(0, 7)}` : 'HMR',
        failed: false,
        running: false,
      };
    }
    return { summary: '等待修复', failed: true, running: false };
  }
  if (part.toolName === 'workbench_inspect') {
    const app = out?.app && typeof out.app === 'object' ? (out.app as Record<string, unknown>) : null;
    return { summary: typeof app?.appId === 'string' ? app.appId : '', failed: false, running: false };
  }
  if (part.toolName === 'workbench_list_local_file' || part.toolName === 'workbench_read_local_file') {
    const target =
      (typeof inp?.entryPath === 'string' && inp.entryPath) ||
      (typeof inp?.sheet === 'string' && inp.sheet) ||
      (typeof out?.name === 'string' && out.name) ||
      (typeof inp?.path === 'string' && inp.path) ||
      '';
    return { summary: target, failed: false, running: false };
  }
  if (part.toolName === 'workbench_preview_dataset') {
    const id = (typeof out?.dataset_id === 'string' && out.dataset_id) || (typeof inp?.datasetId === 'string' && inp.datasetId) || '';
    const count = typeof out?.returned_rows === 'number' ? `${out.returned_rows} 条样本` : '';
    return { summary: id && count ? `${id} · ${count}` : id, failed: false, running: false };
  }
  return { summary: '', failed: false, running: false };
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
  const { t } = useTranslation();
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
        : (() => {
            const meta = toolMeta(activeStep.part.toolName);
            const action = meta.labelKey
              ? t(meta.labelKey)
              : activeStep.part.toolName === 'ask_user'
                ? '向用户确认'
                : activeStep.part.toolName;
            return t('workbench.builder.stepWorking', { action });
          })();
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
            const meta = toolMeta(part.toolName);
            const title = meta.labelKey
              ? t(meta.labelKey)
              : part.toolName === 'ask_user'
                ? '向用户确认'
                : part.toolName;
            const { summary, failed, running } = summarizeTool(part);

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

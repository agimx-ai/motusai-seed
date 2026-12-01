import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  FileCode2,
  FileText,
  FolderSearch,
  GitBranch,
  History,
  Loader2,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { DynamicToolUIPart } from 'ai';

type ToolPresentation = {
  labelKey: string;
  icon: ReactNode;
};

function getToolPresentation(toolName: string): ToolPresentation {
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
    default:
      return { labelKey: '', icon: <Wrench size={12} /> };
  }
}

function summarizeToolOutcome(
  toolName: string,
  input: unknown,
  output: unknown,
  isRunning: boolean,
  isError: boolean,
): { summary: string; failed: boolean } {
  if (isRunning) return { summary: '', failed: false };
  if (isError) return { summary: '', failed: true };

  const out = output && typeof output === 'object' ? (output as Record<string, unknown>) : null;
  const inp = input && typeof input === 'object' ? (input as Record<string, unknown>) : null;

  if (toolName === 'workbench_write_staging') {
    const written = Array.isArray(out?.written)
      ? out.written.map(String)
      : inp?.files && typeof inp.files === 'object'
        ? Object.keys(inp.files as Record<string, unknown>)
        : [];
    return { summary: written.length ? written.join(', ') : '', failed: false };
  }

  if (toolName === 'workbench_verify') {
    const ok = out?.ok === true;
    const ms = typeof out?.durationMs === 'number' ? `${out.durationMs}ms` : '';
    const issuesCount = Array.isArray(out?.issues) ? out.issues.length : 0;
    if (ok) return { summary: ms ? `✓ ${ms}` : '✓', failed: false };
    return { summary: issuesCount ? `${issuesCount} issue(s)` : 'failed', failed: true };
  }

  if (toolName === 'workbench_publish') {
    const published = out?.published === true;
    const hash = typeof out?.bundleHash === 'string' ? out.bundleHash.slice(0, 7) : '';
    if (published) return { summary: hash ? `#${hash}` : 'HMR', failed: false };
    const verify = out?.verify && typeof out.verify === 'object' ? (out.verify as Record<string, unknown>) : null;
    const issuesCount = Array.isArray(verify?.issues) ? verify.issues.length : 0;
    return { summary: issuesCount ? `${issuesCount} issue(s)` : 'blocked', failed: true };
  }

  if (toolName === 'workbench_inspect') {
    const app = out?.app && typeof out.app === 'object' ? (out.app as Record<string, unknown>) : null;
    const appId = typeof app?.appId === 'string' ? app.appId : '';
    return { summary: appId, failed: false };
  }

  if (toolName === 'workbench_create_app') {
    const meta = out?.meta && typeof out.meta === 'object' ? (out.meta as Record<string, unknown>) : null;
    const name = typeof meta?.name === 'string' ? meta.name : '';
    return { summary: name, failed: false };
  }

  if (toolName === 'workbench_list_local_file' || toolName === 'workbench_read_local_file') {
    const target =
      (typeof inp?.entryPath === 'string' && inp.entryPath) ||
      (typeof inp?.sheet === 'string' && inp.sheet) ||
      (typeof out?.name === 'string' && out.name) ||
      (typeof inp?.path === 'string' && inp.path) ||
      '';
    return { summary: target, failed: false };
  }

  if (toolName === 'workbench_preview_dataset') {
    const id = (typeof out?.dataset_id === 'string' && out.dataset_id) || (typeof inp?.datasetId === 'string' && inp.datasetId) || '';
    const count = typeof out?.returned_rows === 'number' ? `${out.returned_rows} rows` : '';
    return { summary: id && count ? `${id} · ${count}` : id, failed: false };
  }

  return { summary: '', failed: false };
}

function formatJsonPreview(value: unknown): string {
  if (value === undefined) return '';
  if (typeof value === 'string') return value;
  try {
    const text = JSON.stringify(value, null, 2);
    return text.length > 4000 ? `${text.slice(0, 4000)}\n…[truncated]` : text;
  } catch {
    return String(value);
  }
}

export function Tool({ part }: { part: DynamicToolUIPart }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const isRunning = part.state === 'input-streaming' || part.state === 'input-available';
  const isHardError = part.state === 'output-error';
  const outputValue = part.state === 'output-available' ? part.output : undefined;
  const errorText = part.state === 'output-error' ? part.errorText : undefined;

  const { summary, failed } = summarizeToolOutcome(
    part.toolName,
    part.input,
    outputValue,
    isRunning,
    isHardError,
  );
  const pres = getToolPresentation(part.toolName);
  const title = pres.labelKey ? t(pres.labelKey) : part.toolName;

  const statusTone = isRunning
    ? 'text-primary'
    : failed || isHardError
      ? 'text-amber-600 dark:text-amber-400'
      : 'text-emerald-600 dark:text-emerald-400';

  return (
    <div className="w-full overflow-hidden rounded-xl border border-border/75 bg-muted/35">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] transition-colors hover:bg-muted/70"
      >
        <span className={`shrink-0 ${statusTone}`}>
          {isRunning ? (
            <Loader2 size={12} className="animate-spin" />
          ) : failed || isHardError ? (
            <AlertCircle size={12} />
          ) : (
            <CheckCircle2 size={12} />
          )}
        </span>
        <span className="shrink-0 text-muted-foreground">{pres.icon}</span>
        <span className="min-w-0 flex-1 truncate font-medium text-foreground">{title}</span>
        {summary && (
          <span className="max-w-[110px] shrink-0 truncate rounded bg-background/80 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
            {summary}
          </span>
        )}
        <span className="shrink-0 text-muted-foreground">
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
      </button>

      {open && (
        <div className="grid gap-2 border-t border-border/60 bg-background/70 p-2.5 text-[11px]">
          {part.input !== undefined && (
            <div>
              <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Input · {part.toolName}
              </div>
              <pre className="m-0 max-h-40 overflow-auto rounded-lg bg-muted/60 p-2 font-mono text-[10.5px] leading-relaxed text-foreground">
                {formatJsonPreview(part.input)}
              </pre>
            </div>
          )}
          {outputValue !== undefined && (
            <div>
              <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                Output
              </div>
              <pre className="m-0 max-h-48 overflow-auto rounded-lg bg-muted/60 p-2 font-mono text-[10.5px] leading-relaxed text-foreground">
                {formatJsonPreview(outputValue)}
              </pre>
            </div>
          )}
          {errorText && (
            <div className="rounded-lg border border-danger/30 bg-danger/10 p-2 font-mono text-[10.5px] text-danger">
              {errorText}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Loader2,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DynamicToolUIPart } from 'ai';
import {
  formatWorkbenchToolTitle,
  getWorkbenchToolPresentation,
  summarizeWorkbenchToolOutcome,
  usePluginToolDisplayNames,
  usePluginToolMeta,
  useWorkbenchDeveloperMode,
} from './tool-presentation';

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
  const { t, i18n } = useTranslation();
  const pluginToolDisplayNames = usePluginToolDisplayNames();
  const pluginToolMeta = usePluginToolMeta();
  const developerMode = useWorkbenchDeveloperMode();
  const activeLocale = i18n.resolvedLanguage || i18n.language;
  const [open, setOpen] = useState(false);

  const isRunning = part.state === 'input-streaming' || part.state === 'input-available';
  const isHardError = part.state === 'output-error';
  const outputValue = part.state === 'output-available' ? part.output : undefined;
  const errorText = part.state === 'output-error' ? part.errorText : undefined;

  const { target, badge, failed } = summarizeWorkbenchToolOutcome(
    part.toolName,
    part.input,
    outputValue,
    isRunning,
    isHardError,
    t,
    { developerMode },
  );
  const pres = getWorkbenchToolPresentation(part.toolName, pluginToolMeta);
  const title = formatWorkbenchToolTitle(part.toolName, t, {
    locale: activeLocale,
    pluginToolDisplayNames,
  });

  const rowBody = (
    <>
      <span className="shrink-0">
        {isRunning ? (
          <Loader2 size={12} className="animate-spin text-primary" />
        ) : failed || isHardError ? (
          <AlertCircle size={12} className="text-amber-600 dark:text-amber-400" />
        ) : (
          <span className="inline-flex text-muted-foreground">{pres.icon}</span>
        )}
      </span>
      <span className="min-w-0 flex flex-1 items-center gap-1.5">
        <span className="shrink-0 font-medium text-foreground">{title}</span>
        {target && (
          <span className="min-w-0 truncate text-[10.5px] text-muted-foreground/80">
            {target}
          </span>
        )}
      </span>
      {badge && (
        <span className="shrink-0 tabular-nums rounded bg-background/80 px-1.5 py-0.5 text-[10px] text-muted-foreground">
          {badge}
        </span>
      )}
      {developerMode && (
        <span className="shrink-0 text-muted-foreground">
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </span>
      )}
    </>
  );

  return (
    <div className="w-full overflow-hidden rounded-xl border border-border/75 bg-muted/35">
      {developerMode ? (
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px] transition-colors hover:bg-muted/70"
        >
          {rowBody}
        </button>
      ) : (
        <div className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-[11px]">
          {rowBody}
        </div>
      )}

      {developerMode && open && (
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

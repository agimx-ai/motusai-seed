import { Brain, ChevronDown, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function Reasoning({
  text,
  isStreaming = false,
  defaultOpen = false,
}: {
  text: string;
  isStreaming?: boolean;
  defaultOpen?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(defaultOpen || isStreaming);

  useEffect(() => {
    if (isStreaming) setOpen(true);
    else setOpen(false);
  }, [isStreaming]);

  if (!text.trim() && !isStreaming) return null;

  return (
    <div className="w-full overflow-hidden rounded-xl border border-border/70 bg-muted/35">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <Brain size={12} className={isStreaming ? 'animate-pulse text-primary' : 'shrink-0'} />
        <span className="flex-1 truncate">
          {isStreaming ? t('workbench.builder.reasoningStreaming') : t('workbench.builder.reasoningDone')}
        </span>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
      </button>
      {open && (
        <div className="max-h-48 overflow-y-auto border-t border-border/60 px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
          {text}
        </div>
      )}
    </div>
  );
}

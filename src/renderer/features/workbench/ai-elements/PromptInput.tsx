import { ArrowUp, Check, Crosshair, SlidersHorizontal, Square, X } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { BuiltinAgentModelSummary } from '../../../../shared/agent-runtime';
import type { WorkbenchCanvasSelection } from '../workbench-canvas-context';

export function Suggestions({
  items,
  onSelect,
  disabled = false,
}: {
  items: string[];
  onSelect: (prompt: string) => void;
  disabled?: boolean;
}) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((item) => (
        <button
          key={item}
          type="button"
          disabled={disabled}
          onClick={() => onSelect(item)}
          className="rounded-[10px] border border-black/[0.07] bg-black/[0.015] px-3 py-2 text-left text-[12px] leading-snug text-foreground/75 transition-colors hover:border-black/[0.14] hover:bg-black/[0.04] hover:text-foreground disabled:opacity-50 dark:border-white/[0.08] dark:bg-white/[0.025] dark:hover:border-white/[0.16] dark:hover:bg-white/[0.06] dark:hover:text-foreground"
        >
          {item}
        </button>
      ))}
    </div>
  );
}

export function PromptInput({
  value,
  onChange,
  onSubmit,
  onStop,
  status,
  placeholder,
  sendLabel,
  stopLabel,
  models = [],
  selectedModel,
  onSelectModel,
  defaultModelLabel,
  selectMode = false,
  onToggleSelectMode,
  selectModeLabel,
  canvasSelection = null,
  onClearSelection,
}: {
  value: string;
  onChange: (next: string) => void;
  onSubmit: (text: string) => void;
  onStop: () => void;
  status: 'ready' | 'submitted' | 'streaming' | 'error';
  placeholder: string;
  sendLabel: string;
  stopLabel: string;
  models?: BuiltinAgentModelSummary[];
  selectedModel?: string;
  onSelectModel?: (modelId: string) => void;
  defaultModelLabel?: string;
  selectMode?: boolean;
  onToggleSelectMode?: () => void;
  selectModeLabel?: string;
  canvasSelection?: WorkbenchCanvasSelection | null;
  onClearSelection?: () => void;
}) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const busy = status === 'submitted' || status === 'streaming';
  const canSend = Boolean(value.trim()) && !busy;

  // Auto-grow single-line textarea smoothly up to ~5 lines
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
  }, [value]);

  // Focus input right after the user clicks/drags an element on the canvas
  useEffect(() => {
    if (canvasSelection) {
      textareaRef.current?.focus();
    }
  }, [canvasSelection]);

  useEffect(() => {
    if (!modelMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!modelMenuRef.current?.contains(event.target as Node)) setModelMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setModelMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [modelMenuOpen]);

  const handleSubmit = (event?: FormEvent) => {
    event?.preventDefault();
    const trimmed = value.trim();
    if (!trimmed || busy) return;
    onSubmit(trimmed);
  };

  const activeModel = models.find((m) => m.id === selectedModel);
  const activeModelLabel = activeModel ? activeModel.name || activeModel.id : defaultModelLabel || 'Default';

  return (
    <form
      onSubmit={handleSubmit}
      className="border-t border-border/60 bg-card px-2.5 py-2"
    >
      {canvasSelection && (
        <div className="mb-1.5 flex items-center gap-1.5 px-1">
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary">
            <Crosshair size={11} className="shrink-0" />
            <span className="truncate">{canvasSelection.label}</span>
            {canvasSelection.mode === 'element' && canvasSelection.tagName && (
              <span className="shrink-0 font-mono text-[10px] opacity-75">{canvasSelection.tagName}</span>
            )}
            {onClearSelection && (
              <button
                type="button"
                onClick={onClearSelection}
                className="ml-0.5 rounded-full p-0.5 transition-colors hover:bg-primary/20"
                aria-label="Clear selection"
              >
                <X size={10} />
              </button>
            )}
          </span>
        </div>
      )}

      <div className="flex items-end gap-1.5">
        {onToggleSelectMode && (
          <button
            type="button"
            disabled={busy}
            onClick={onToggleSelectMode}
            title={selectModeLabel}
            aria-label={selectModeLabel}
            aria-pressed={selectMode}
            className={`mb-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors disabled:opacity-40 ${
              selectMode
                ? 'bg-[#007aff]/15 text-[#007aff] ring-1 ring-[#007aff]/40 dark:bg-[#0a84ff]/20 dark:text-[#0a84ff] dark:ring-[#0a84ff]/40'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            <Crosshair size={14} />
          </button>
        )}

        <textarea
          ref={textareaRef}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              handleSubmit();
            }
          }}
          placeholder={placeholder}
          rows={1}
          disabled={busy}
          className="min-h-[28px] max-h-[120px] flex-1 resize-none overflow-y-auto bg-transparent py-1 pl-0.5 pr-1 text-[13px] leading-[1.45] text-foreground placeholder:text-muted-foreground/70 focus:outline-none disabled:opacity-60"
        />

        <div className="flex shrink-0 items-center gap-1 pb-0.5">
          {models.length > 0 && onSelectModel && (
            <div className="relative" ref={modelMenuRef}>
              <button
                type="button"
                disabled={busy}
                onClick={() => setModelMenuOpen((open) => !open)}
                title={activeModelLabel}
                aria-label={activeModelLabel}
                aria-expanded={modelMenuOpen}
                className="relative grid h-7 w-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              >
                <SlidersHorizontal size={14} />
                {selectedModel && (
                  <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-primary" />
                )}
              </button>

              {modelMenuOpen && (
                <div className="absolute right-0 bottom-full z-40 mb-2 max-h-60 w-56 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-xl">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectModel('');
                      setModelMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                      !selectedModel
                        ? 'bg-primary/10 font-medium text-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    <span className="truncate">{defaultModelLabel || 'Default'}</span>
                    {!selectedModel && <Check size={12} className="shrink-0 text-primary" />}
                  </button>
                  {models.map((m) => {
                    const active = selectedModel === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onSelectModel(m.id);
                          setModelMenuOpen(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                          active
                            ? 'bg-primary/10 font-medium text-foreground'
                            : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                        }`}
                      >
                        <span className="truncate">{m.name || m.id}</span>
                        {active && <Check size={12} className="shrink-0 text-primary" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {busy ? (
            <button
              type="button"
              onClick={onStop}
              title={stopLabel}
              aria-label={stopLabel}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85"
            >
              <Square size={10} className="fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              title={sendLabel}
              aria-label={sendLabel}
              className={`grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors ${
                canSend
                  ? 'bg-primary text-primary-foreground hover:opacity-90'
                  : 'cursor-not-allowed bg-muted text-muted-foreground/55'
              }`}
            >
              <ArrowUp size={15} strokeWidth={2.2} />
            </button>
          )}
        </div>
      </div>
    </form>
  );
}

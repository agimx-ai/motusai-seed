import { Check, Compass } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@motus-ai/seed-sdk/react';
import type { WorkbenchBuildMode } from '../../../shared/agent-runtime';
import type { WorkbenchSlashCommandItem } from './workbench-build-mode';

export type WorkbenchSlashCommandPopoverProps = {
  open: boolean;
  items: readonly WorkbenchSlashCommandItem[];
  activeMode: WorkbenchBuildMode;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onSelect: (item: WorkbenchSlashCommandItem) => void;
  onClose: () => void;
  placement?: 'top' | 'bottom';
};

export function WorkbenchSlashCommandPopover({
  open,
  items,
  activeMode,
  activeIndex,
  onActiveIndexChange,
  onSelect,
  onClose,
  placement = 'bottom',
}: WorkbenchSlashCommandPopoverProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open, onClose]);

  if (!open || items.length === 0) return null;

  const positionClass =
    placement === 'top'
      ? 'bottom-full left-0 right-0 mb-2'
      : 'top-full left-0 right-0 mt-2';

  return (
    <div
      ref={rootRef}
      data-testid="workbench-slash-popover"
      data-slot="slash-popover-panel"
      role="listbox"
      aria-label={t('workbench.buildMode.slashMenuTitle', '快捷指令')}
      className={`absolute ${positionClass} z-50 overflow-hidden rounded-[16px] border border-black/[0.08] bg-white text-black/90 shadow-[var(--overlay-shadow)] dark:border-white/[0.08] dark:bg-[#1c1c1c] dark:text-white/90`}
    >
      <div className="p-1.5">
        <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-1">
          <span className="min-w-0 truncate text-[11px] font-medium text-black/40 dark:text-white/40">
            {t('workbench.buildMode.slashMenuTitle', '快捷指令')}
          </span>
          <span className="shrink-0 text-[10.5px] text-black/35 dark:text-white/35">
            {t('workbench.buildMode.slashMenuHint', 'Enter / Tab 应用')}
          </span>
        </div>

        <div className="space-y-0.5">
          {items.map((item, idx) => {
            const isHighlighted = idx === activeIndex;
            const isCurrentMode = item.mode === activeMode;
            const Icon = Compass;
            return (
              <button
                key={item.command}
                type="button"
                role="option"
                aria-selected={isHighlighted}
                data-testid={`workbench-slash-option-${item.mode}`}
                onMouseEnter={() => onActiveIndexChange(idx)}
                onMouseDown={(event) => {
                  event.preventDefault();
                  onSelect(item);
                }}
                className={cn(
                  'flex w-full cursor-pointer items-center gap-2.5 rounded-[11px] px-2.5 py-2 text-left transition-colors',
                  isHighlighted
                    ? 'bg-black/[0.05] dark:bg-white/[0.08]'
                    : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.05]',
                )}
              >
                <span
                  className={cn(
                    'grid size-7 shrink-0 place-items-center rounded-[8px]',
                    isCurrentMode
                      ? 'bg-[#007aff]/12 text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]'
                      : 'bg-black/[0.04] text-black/60 dark:bg-white/[0.06] dark:text-white/60',
                  )}
                >
                  <Icon className="size-3.5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground dark:bg-white/[0.08]">
                      {item.command}
                    </span>
                    <span className="truncate text-[12.5px] font-medium text-foreground">
                      {t(item.labelKey, item.labelDefault)}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-black/50 dark:text-white/50">
                    {t(item.descKey, item.descDefault)}
                  </p>
                </div>
                {isCurrentMode && (
                  <Check className="size-3.5 shrink-0 text-[#007aff] dark:text-[#0a84ff]" />
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

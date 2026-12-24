import { Tooltip } from '@motus-ai/seed-sdk/react';
import { Check, RefreshCw } from 'lucide-react';
import { Fragment, useEffect, useRef, type ReactNode } from 'react';

export type PromptMentionPopoverPlacement = 'top' | 'bottom';

export type PromptMentionPopoverShellProps = {
  open: boolean;
  ariaLabel: string;
  activeIndex: number;
  activeScrollKey?: string | null;
  onClose: () => void;
  placement?: PromptMentionPopoverPlacement;
  horizontalInsetClass?: string;
  children: ReactNode;
};

/**
 * Shared floating `@` mention popover shell used across Workbench Builder,
 * Business Copilot, New Workbench hero, and Workmate IM composer.
 */
export function PromptMentionPopoverShell({
  open,
  ariaLabel,
  activeIndex,
  activeScrollKey,
  onClose,
  placement = 'bottom',
  horizontalInsetClass = 'left-0 right-0',
  children,
}: PromptMentionPopoverShellProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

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

  useEffect(() => {
    if (!open || activeScrollKey === null) return;
    const option =
      listRef.current?.querySelector<HTMLElement>(`[data-mention-index="${activeIndex}"]`) ??
      listRef.current?.querySelector<HTMLElement>(`[data-dataset-index="${activeIndex}"]`);
    option?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, activeScrollKey, open]);

  if (!open) return null;

  const positionClass =
    placement === 'top'
      ? `bottom-full ${horizontalInsetClass} mb-2`
      : `top-full ${horizontalInsetClass} mt-2`;

  return (
    <div
      ref={rootRef}
      data-slot="mention-popover-panel"
      role="listbox"
      aria-label={ariaLabel}
      className={`absolute ${positionClass} z-50 overflow-hidden rounded-[16px] border border-black/[0.08] bg-white text-black/90 shadow-[var(--overlay-shadow)] dark:border-white/[0.08] dark:bg-[#1c1c1c] dark:text-white/90`}
    >
      <div
        ref={listRef}
        className="max-h-[280px] overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </div>
    </div>
  );
}

export type PromptMentionTabOption<T extends string = string> = {
  id: T;
  label: string;
  title?: string;
  icon?: ReactNode;
};

export function PromptMentionTabPills<T extends string>({
  tabs,
  activeTab,
  onSelectTab,
  dataSlot = 'mention-kind-tabs',
  className = 'flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
  pillClassName = 'px-2.5',
}: {
  tabs: readonly PromptMentionTabOption<T>[];
  activeTab: T;
  onSelectTab: (tab: T) => void;
  dataSlot?: string;
  className?: string;
  pillClassName?: string;
}) {
  return (
    <div data-slot={dataSlot} className={className}>
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            data-mention-tab={tab.id}
            aria-pressed={isActive}
            title={tab.title}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onSelectTab(tab.id)}
            className={`inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full text-[11px] font-medium transition-colors ${pillClassName} ${
              isActive
                ? 'bg-black/[0.09] text-black/90 dark:bg-white/[0.14] dark:text-white/95'
                : 'text-black/45 hover:bg-black/[0.05] hover:text-black/75 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PromptMentionHeader({
  children,
  onRefresh,
  refreshing = false,
  refreshLabel = '刷新',
}: {
  children: ReactNode;
  onRefresh?: () => void;
  refreshing?: boolean;
  refreshLabel?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-1.5">
      {children}
      {onRefresh ? (
        <Tooltip content={refreshLabel} side="top">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onRefresh}
            disabled={refreshing}
            aria-label={refreshLabel}
            className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-black/40 transition-colors hover:bg-black/[0.05] hover:text-black/75 disabled:opacity-45 dark:text-white/40 dark:hover:bg-white/[0.07] dark:hover:text-white/80"
          >
            <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
          </button>
        </Tooltip>
      ) : null}
    </div>
  );
}

export function PromptMentionHeaderLabel({
  children,
  count,
}: {
  children: ReactNode;
  count?: number;
}) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5 px-0.5 text-[11px] font-medium text-black/40 dark:text-white/40">
      <span className="min-w-0 truncate">{children}</span>
      {count !== undefined && count > 0 ? (
        <span className="shrink-0 tabular-nums text-[10.5px] opacity-80">{count}</span>
      ) : null}
    </div>
  );
}

export function PromptMentionSectionHeader({
  label,
  count,
  withDivider = false,
  dataSlot,
}: {
  label: string;
  count?: number;
  withDivider?: boolean;
  dataSlot?: string;
}) {
  return (
    <div
      data-slot={dataSlot}
      className={`flex items-center justify-between gap-2 px-2.5 pb-1 text-[11px] font-medium text-black/40 dark:text-white/40 ${
        withDivider
          ? 'mt-1.5 border-t border-black/[0.06] pt-2 dark:border-white/[0.06]'
          : 'pt-0.5'
      }`}
    >
      <span className="min-w-0 truncate">{label}</span>
      {count !== undefined && count > 0 ? (
        <span className="shrink-0 tabular-nums text-[10.5px] opacity-80">{count}</span>
      ) : null}
    </div>
  );
}

export function PromptMentionOption({
  icon,
  label,
  meta,
  badge,
  title,
  active,
  selected = false,
  showCheckSlot = false,
  mentionIndex,
  datasetIndex,
  workbenchRef,
  onHover,
  onSelect,
}: {
  icon: ReactNode;
  label: string;
  meta?: string;
  badge?: string;
  title?: string;
  active: boolean;
  selected?: boolean;
  showCheckSlot?: boolean;
  mentionIndex: number;
  datasetIndex?: number;
  workbenchRef?: string;
  onHover: () => void;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      data-mention-index={mentionIndex}
      data-dataset-index={datasetIndex}
      data-workbench-ref={workbenchRef}
      title={title}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={onHover}
      onClick={onSelect}
      className={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] font-medium transition-colors ${
        active
          ? 'bg-black/[0.05] text-black/90 dark:bg-white/[0.07] dark:text-white/90'
          : 'text-black/65 hover:bg-black/[0.04] hover:text-black/90 dark:text-white/65 dark:hover:bg-white/[0.06] dark:hover:text-white/90'
      }`}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {meta ? (
        <span className="hidden max-w-[96px] shrink-0 truncate text-[11px] text-black/40 sm:inline dark:text-white/40">
          {meta}
        </span>
      ) : null}
      {badge ? (
        <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10.5px] font-medium text-black/55 dark:bg-white/[0.1] dark:text-white/60">
          {badge}
        </span>
      ) : null}
      {showCheckSlot ? (
        <span
          data-slot="mention-item-check-slot"
          className="grid size-4 shrink-0 place-items-center"
          aria-hidden="true"
        >
          {selected ? <Check className="size-3.5 text-foreground/75" /> : null}
        </span>
      ) : null}
    </button>
  );
}

export function PromptMentionEmptyState({
  children,
  compact = false,
}: {
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={`text-[12px] text-black/45 dark:text-white/45 ${
        compact ? 'px-2.5 py-2.5 text-left' : 'px-3 py-5 text-center text-[12.5px]'
      }`}
    >
      {children}
    </div>
  );
}

export type PromptMentionListItem = {
  key: string;
  icon: ReactNode;
  label: string;
  meta?: string;
  badge?: string;
  title?: string;
  selected?: boolean;
  onSelect: () => void;
};

export type PromptMentionListSection = {
  id: string;
  label?: string;
  count?: number;
  items: readonly PromptMentionListItem[];
};

export type PromptMentionListPopoverProps<TTab extends string = string> = {
  open: boolean;
  ariaLabel: string;
  headerLabel?: string;
  headerCount?: number;
  tabs?: readonly PromptMentionTabOption<TTab>[];
  activeTab?: TTab;
  onActiveTabChange?: (tab: TTab) => void;
  sections: readonly PromptMentionListSection[];
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onClose: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  refreshLabel?: string;
  emptyText: string;
  placement?: PromptMentionPopoverPlacement;
  horizontalInsetClass?: string;
};

export function PromptMentionListPopover<TTab extends string = string>({
  open,
  ariaLabel,
  headerLabel,
  headerCount,
  tabs,
  activeTab,
  onActiveTabChange,
  sections,
  activeIndex,
  onActiveIndexChange,
  onClose,
  onRefresh,
  refreshing = false,
  refreshLabel,
  emptyText,
  placement = 'top',
  horizontalInsetClass,
}: PromptMentionListPopoverProps<TTab>) {
  const nonEmptySections = sections.filter((section) => section.items.length > 0);
  const flatItems = nonEmptySections.flatMap((section) => section.items);
  const hasAnySelectedVisible = flatItems.some((item) => Boolean(item.selected));
  const activeKey = flatItems[activeIndex]?.key ?? null;

  let runningIndex = 0;

  return (
    <PromptMentionPopoverShell
      open={open}
      ariaLabel={ariaLabel}
      activeIndex={activeIndex}
      activeScrollKey={activeKey}
      onClose={onClose}
      placement={placement}
      horizontalInsetClass={horizontalInsetClass}
    >
      <PromptMentionHeader
        onRefresh={onRefresh}
        refreshing={refreshing}
        refreshLabel={refreshLabel}
      >
        {tabs && tabs.length > 1 && activeTab !== undefined && onActiveTabChange ? (
          <PromptMentionTabPills
            tabs={tabs}
            activeTab={activeTab}
            onSelectTab={(nextTab) => {
              onActiveTabChange(nextTab);
              onActiveIndexChange(0);
            }}
          />
        ) : (
          <PromptMentionHeaderLabel count={headerCount}>{headerLabel ?? ariaLabel}</PromptMentionHeaderLabel>
        )}
      </PromptMentionHeader>

      {nonEmptySections.length === 0 ? (
        <PromptMentionEmptyState>{emptyText}</PromptMentionEmptyState>
      ) : (
        nonEmptySections.map((section, sectionIdx) => (
          <Fragment key={section.id}>
            {section.label ? (
              <PromptMentionSectionHeader
                label={section.label}
                count={section.count ?? section.items.length}
                withDivider={sectionIdx > 0}
              />
            ) : null}
            {section.items.map((item) => {
              const itemIndex = runningIndex++;
              return (
                <PromptMentionOption
                  key={item.key}
                  icon={item.icon}
                  label={item.label}
                  meta={item.meta}
                  badge={item.badge}
                  title={item.title}
                  active={itemIndex === activeIndex}
                  selected={Boolean(item.selected)}
                  showCheckSlot={hasAnySelectedVisible}
                  mentionIndex={itemIndex}
                  onHover={() => onActiveIndexChange(itemIndex)}
                  onSelect={item.onSelect}
                />
              );
            })}
          </Fragment>
        ))
      )}
    </PromptMentionPopoverShell>
  );
}

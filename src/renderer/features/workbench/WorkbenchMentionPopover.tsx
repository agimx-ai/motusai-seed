import { Tooltip } from '@motus-ai/seed-sdk/react';
import { Check, Database, Loader2, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
} from '../../../shared/contracts';
import { filterDatasetsByQuery, formatDatasetTooltip } from './workbench-mentions';

type WorkbenchMentionPopoverProps = {
  open: boolean;
  query: string;
  catalog: WorkbenchDatasetCatalogResult | null;
  loading: boolean;
  selectedDatasetIds: Set<string>;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onSelect: (item: WorkbenchDatasetCatalogItem) => void;
  onRefresh: () => void;
  onClose: () => void;
  placement?: 'top' | 'bottom';
};

export function WorkbenchMentionPopover({
  open,
  query,
  catalog,
  loading,
  selectedDatasetIds,
  activeIndex,
  onActiveIndexChange,
  onSelect,
  onRefresh,
  onClose,
  placement = 'bottom',
}: WorkbenchMentionPopoverProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const filtered = useMemo(
    () => filterDatasetsByQuery(catalog?.datasets ?? [], query),
    [catalog?.datasets, query],
  );

  const status = catalog?.status;
  const showList = status === 'ready' && filtered.length > 0;
  const activeDatasetId = showList ? (filtered[activeIndex]?.datasetId ?? null) : null;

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
    if (!open || !activeDatasetId) return;
    const option = listRef.current?.querySelector<HTMLElement>(
      `[data-dataset-index="${activeIndex}"]`,
    );
    option?.scrollIntoView?.({ block: 'nearest' });
  }, [activeDatasetId, activeIndex, open]);

  if (!open) return null;

  const positionClass =
    placement === 'top'
      ? 'bottom-full left-0 right-0 mb-2'
      : 'top-full left-0 right-0 mt-2';

  const groupHeaderText = catalog?.factoryName
    ? `${t('workbench.mention.datasetsGroup')} · ${catalog.factoryName}`
    : t('workbench.mention.datasetsGroup');

  return (
    <div
      ref={rootRef}
      data-slot="mention-popover-panel"
      role="listbox"
      aria-label={t('workbench.mention.datasetsGroup')}
      className={`absolute ${positionClass} z-50 overflow-hidden rounded-[16px] border border-black/[0.08] bg-white text-black/90 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.22)] dark:border-white/[0.08] dark:bg-[#1c1c1c] dark:text-white/90 dark:shadow-[0_12px_40px_-12px_rgba(0,0,0,0.68)]`}
    >
      <div
        ref={listRef}
        className="max-h-[256px] overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {/* Minimal Monochrome Group Header */}
        <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-1">
          <span className="min-w-0 truncate text-[11px] font-medium text-black/40 dark:text-white/40">
            {groupHeaderText}
          </span>
          <Tooltip content={t('workbench.mention.refresh')} side="top">
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onRefresh}
              disabled={loading}
              aria-label={t('workbench.mention.refresh')}
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-black/40 transition-colors hover:bg-black/[0.05] hover:text-black/75 disabled:opacity-45 dark:text-white/40 dark:hover:bg-white/[0.07] dark:hover:text-white/80"
            >
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            </button>
          </Tooltip>
        </div>

        {loading && !catalog?.datasets.length ? (
          <div className="flex items-center justify-center gap-2 py-7 text-[12px] text-black/45 dark:text-white/45">
            <Loader2 size={14} className="animate-spin" />
            <span>{t('workbench.mention.loading')}</span>
          </div>
        ) : status === 'no_provider' ? (
          <div className="px-3 py-5 text-center">
            <div className="text-[12.5px] font-medium text-black/85 dark:text-white/85">
              {t('workbench.mention.noProviderTitle')}
            </div>
            <div className="mt-1 text-[11px] text-black/45 dark:text-white/45">
              {t('workbench.mention.noProviderDesc')}
            </div>
          </div>
        ) : status === 'disconnected' ? (
          <div className="px-3 py-5 text-center">
            <div className="text-[12.5px] font-medium text-amber-600 dark:text-amber-400">
              {t('workbench.mention.disconnectedTitle')}
            </div>
            <div className="mt-1 text-[11px] text-black/45 dark:text-white/45">
              {catalog?.error || t('workbench.mention.disconnectedDesc')}
            </div>
          </div>
        ) : status === 'error' ? (
          <div className="px-3 py-5 text-center">
            <div className="text-[12.5px] font-medium text-destructive">
              {t('workbench.mention.errorTitle')}
            </div>
            <div className="mt-1 text-[11px] text-black/45 dark:text-white/45">{catalog?.error}</div>
          </div>
        ) : !showList ? (
          <div className="px-3 py-5 text-center text-[12.5px] text-black/45 dark:text-white/45">
            {query.trim()
              ? t('workbench.mention.noMatch', { query: query.trim() })
              : t('workbench.mention.emptyCatalog')}
          </div>
        ) : (
          filtered.map((item, idx) => {
            const isSelected = selectedDatasetIds.has(item.datasetId);
            const isActive = idx === activeIndex;
            return (
              <button
                key={item.datasetId}
                type="button"
                role="option"
                aria-selected={isSelected}
                data-dataset-index={idx}
                title={formatDatasetTooltip(item, t)}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => onActiveIndexChange(idx)}
                onClick={() => onSelect(item)}
                className={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] font-medium transition-colors ${
                  isActive
                    ? 'bg-black/[0.05] text-black/90 dark:bg-white/[0.07] dark:text-white/90'
                    : 'text-black/65 hover:bg-black/[0.04] hover:text-black/90 dark:text-white/65 dark:hover:bg-white/[0.06] dark:hover:text-white/90'
                }`}
              >
                <Database className="size-3.5 shrink-0 opacity-50" />
                <span className="min-w-0 flex-1 truncate">{item.displayName}</span>
                <span className="shrink-0 text-[11.5px] font-normal tabular-nums text-black/40 dark:text-white/40">
                  {t('workbench.mention.fieldCount', { count: item.fields.length })}
                </span>
                {isSelected && <Check className="size-3.5 shrink-0 opacity-65" />}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

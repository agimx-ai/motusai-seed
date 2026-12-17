import { Tooltip } from '@motus-ai/seed-sdk/react';
import { Check, Database, Loader2, RefreshCw, Table2 } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
} from '../../../shared/contracts';
import {
  filterDatasetsForMention,
  formatDatasetTooltip,
  formatInlineDatasetRef,
  resolveMentionProviders,
} from './workbench-mentions';

type WorkbenchMentionPopoverProps = {
  open: boolean;
  query: string;
  catalog: WorkbenchDatasetCatalogResult | null;
  loading: boolean;
  selectedDatasetIds: Set<string>;
  selectedProviderId?: string | null;
  onSelectedProviderChange?: (providerPluginId: string | null) => void;
  activeIndex: number;
  onActiveIndexChange: (index: number) => void;
  onSelect: (item: WorkbenchDatasetCatalogItem) => void;
  onRefresh: () => void;
  onClose: () => void;
  placement?: 'top' | 'bottom';
  horizontalInsetClass?: string;
};

export function WorkbenchMentionPopover({
  open,
  query,
  catalog,
  loading,
  selectedDatasetIds,
  selectedProviderId,
  onSelectedProviderChange,
  activeIndex,
  onActiveIndexChange,
  onSelect,
  onRefresh,
  onClose,
  placement = 'bottom',
  horizontalInsetClass = 'left-0 right-0',
}: WorkbenchMentionPopoverProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [internalProviderId, setInternalProviderId] = useState<string | null>(null);

  const providers = useMemo(() => resolveMentionProviders(catalog), [catalog]);
  const hasMultipleProviders = providers.length > 1;
  const rawSelectedProviderId =
    selectedProviderId !== undefined ? selectedProviderId : internalProviderId;
  const effectiveProviderId =
    hasMultipleProviders &&
    rawSelectedProviderId &&
    providers.some((provider) => provider.pluginId === rawSelectedProviderId)
      ? rawSelectedProviderId
      : null;
  const providerNameById = useMemo(
    () => new Map(providers.map((provider) => [provider.pluginId, provider.displayName])),
    [providers],
  );

  const handleSelectProvider = (providerPluginId: string | null) => {
    if (selectedProviderId === undefined) {
      setInternalProviderId(providerPluginId);
    }
    onSelectedProviderChange?.(providerPluginId);
    onActiveIndexChange(0);
  };

  const filtered = useMemo(
    () => filterDatasetsForMention(catalog?.datasets ?? [], query, effectiveProviderId),
    [catalog?.datasets, effectiveProviderId, query],
  );

  const visibleCountByProvider = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of filtered) {
      counts.set(item.providerPluginId, (counts.get(item.providerPluginId) ?? 0) + 1);
    }
    return counts;
  }, [filtered]);

  const status = catalog?.status;
  const showList = status === 'ready' && filtered.length > 0;
  const activeDatasetKey =
    showList && filtered[activeIndex]
      ? `${filtered[activeIndex]!.providerPluginId}:${filtered[activeIndex]!.datasetId}`
      : null;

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
    if (!open || !activeDatasetKey) return;
    const option = listRef.current?.querySelector<HTMLElement>(
      `[data-dataset-index="${activeIndex}"]`,
    );
    option?.scrollIntoView?.({ block: 'nearest' });
  }, [activeDatasetKey, activeIndex, open]);

  if (!open) return null;

  const positionClass =
    placement === 'top'
      ? `bottom-full ${horizontalInsetClass} mb-2`
      : `top-full ${horizontalInsetClass} mt-2`;

  const groupHeaderText =
    providers[0]?.displayName || catalog?.factoryName || t('workbench.mention.datasetsGroup');
  const showInlineProviderGroups = hasMultipleProviders && !effectiveProviderId;

  return (
    <div
      ref={rootRef}
      data-slot="mention-popover-panel"
      role="listbox"
      aria-label={t('workbench.mention.datasetsGroup')}
      className={`absolute ${positionClass} z-50 overflow-hidden rounded-[16px] border border-black/[0.08] bg-white text-black/90 shadow-[var(--overlay-shadow)] dark:border-white/[0.08] dark:bg-[#1c1c1c] dark:text-white/90`}
    >
      <div
        ref={listRef}
        className="max-h-[256px] overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {/* Minimal Monochrome Header / Multi-Provider Filter Bar */}
        <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-1.5">
          {hasMultipleProviders ? (
            <div
              data-slot="mention-provider-tabs"
              className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              <button
                type="button"
                aria-pressed={effectiveProviderId === null}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => handleSelectProvider(null)}
                className={`h-6 shrink-0 cursor-pointer rounded-full px-2 text-[11px] font-medium transition-colors ${
                  effectiveProviderId === null
                    ? 'bg-black/[0.09] text-black/90 dark:bg-white/[0.14] dark:text-white/95'
                    : 'text-black/45 hover:bg-black/[0.05] hover:text-black/75 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80'
                }`}
              >
                {t('workbench.mention.allProviders', '全部')}
              </button>
              {providers.map((provider) => {
                const isActive = effectiveProviderId === provider.pluginId;
                return (
                  <button
                    key={provider.pluginId}
                    type="button"
                    aria-pressed={isActive}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectProvider(provider.pluginId)}
                    title={
                      provider.organizationName &&
                      !provider.displayName
                        .toLocaleLowerCase()
                        .includes(provider.organizationName.toLocaleLowerCase())
                        ? `${provider.displayName} · ${provider.organizationName}`
                        : provider.displayName
                    }
                    className={`h-6 max-w-[168px] shrink-0 cursor-pointer truncate rounded-full px-2 text-[11px] font-medium transition-colors ${
                      isActive
                        ? 'bg-black/[0.09] text-black/90 dark:bg-white/[0.14] dark:text-white/95'
                        : 'text-black/45 hover:bg-black/[0.05] hover:text-black/75 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80'
                    }`}
                  >
                    {provider.displayName}
                  </button>
                );
              })}
            </div>
          ) : (
            <span className="min-w-0 truncate px-0.5 text-[11px] font-medium text-black/40 dark:text-white/40">
              {groupHeaderText}
            </span>
          )}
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
            const scopedRef = formatInlineDatasetRef(item.datasetId, item.providerPluginId);
            const isSelected = selectedDatasetIds.has(scopedRef) || selectedDatasetIds.has(item.datasetId);
            const isActive = idx === activeIndex;
            const prevProviderId = idx > 0 ? filtered[idx - 1]?.providerPluginId : null;
            const showGroupTitle =
              showInlineProviderGroups && item.providerPluginId !== prevProviderId;
            const sectionProviderName =
              providerNameById.get(item.providerPluginId) ||
              item.providerName ||
              item.factoryName ||
              item.providerPluginId;
            const sectionCount = visibleCountByProvider.get(item.providerPluginId) ?? 0;
            return (
              <Fragment key={`${item.providerPluginId}:${item.datasetId}`}>
                {showGroupTitle && (
                  <div
                    data-slot="mention-provider-group-header"
                    className={`flex items-center justify-between gap-2 px-2.5 pb-1 text-[11px] font-medium text-black/40 dark:text-white/40 ${
                      idx > 0 ? 'mt-1.5 border-t border-black/[0.06] pt-2 dark:border-white/[0.06]' : 'pt-0.5'
                    }`}
                  >
                    <span className="min-w-0 truncate">{sectionProviderName}</span>
                    <span className="shrink-0 tabular-nums text-[10.5px] opacity-80">
                      {sectionCount}
                    </span>
                  </div>
                )}
                <button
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
                  {item.sourceKind === 'managed_collection' ? (
                    <Table2
                      data-slot="mention-item-icon-table"
                      className="size-3.5 shrink-0 opacity-50"
                    />
                  ) : (
                    <Database
                      data-slot="mention-item-icon-database"
                      className="size-3.5 shrink-0 opacity-50"
                    />
                  )}
                  <span className="min-w-0 flex-1 truncate">{item.displayName}</span>
                  {item.sourceKind === 'managed_collection' && (
                    <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10.5px] font-medium text-black/55 dark:bg-white/[0.1] dark:text-white/60">
                      {t('workbench.mention.orgSharedBadge', '企业共享')}
                    </span>
                  )}
                  {isSelected && <Check className="size-3.5 shrink-0 opacity-65" />}
                </button>
              </Fragment>
            );
          })
        )}
      </div>
    </div>
  );
}

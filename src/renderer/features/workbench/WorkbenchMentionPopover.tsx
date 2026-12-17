import { Tooltip } from '@motus-ai/seed-sdk/react';
import { Check, ChevronRight, Database, LayoutGrid, Loader2, RefreshCw, Table2 } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
} from '../../../shared/contracts';
import {
  filterDatasetsForMention,
  filterWorkbenchesForMention,
  formatDatasetTooltip,
  formatInlineDatasetRef,
  formatWorkbenchTooltip,
  resolveMentionProviders,
  type WorkbenchMentionCandidate,
} from './workbench-mentions';

export type WorkbenchMentionTab = 'all' | 'workbenches' | 'datasets';

export type MentionFlatItem =
  | { kind: 'workbench'; item: WorkbenchMentionCandidate }
  | { kind: 'dataset'; item: WorkbenchDatasetCatalogItem };

export function computeVisibleMentionItems(input: {
  activeTab: WorkbenchMentionTab;
  query: string;
  workbenches?: WorkbenchMentionCandidate[];
  datasets: WorkbenchDatasetCatalogItem[];
  maxPreviewWorkbenches?: number;
}): {
  visibleWorkbenches: WorkbenchMentionCandidate[];
  totalFilteredWorkbenches: number;
  hasMoreWorkbenches: boolean;
  visibleDatasets: WorkbenchDatasetCatalogItem[];
  flatItems: MentionFlatItem[];
} {
  const maxPreview = input.maxPreviewWorkbenches ?? 5;
  const hasQuery = input.query.trim().length > 0;
  const filteredWorkbenches = input.workbenches
    ? filterWorkbenchesForMention(input.workbenches, input.query)
    : [];

  let visibleWorkbenches: WorkbenchMentionCandidate[] = [];
  let hasMoreWorkbenches = false;
  if (input.activeTab === 'workbenches') {
    visibleWorkbenches = filteredWorkbenches;
  } else if (input.activeTab === 'all' && input.workbenches !== undefined) {
    if (!hasQuery && filteredWorkbenches.length > maxPreview) {
      visibleWorkbenches = filteredWorkbenches.slice(0, maxPreview);
      hasMoreWorkbenches = true;
    } else {
      visibleWorkbenches = filteredWorkbenches;
    }
  }

  const visibleDatasets =
    input.activeTab === 'workbenches' ? [] : input.datasets;

  const flatItems: MentionFlatItem[] = [
    ...visibleWorkbenches.map((item) => ({ kind: 'workbench' as const, item })),
    ...visibleDatasets.map((item) => ({ kind: 'dataset' as const, item })),
  ];

  return {
    visibleWorkbenches,
    totalFilteredWorkbenches: filteredWorkbenches.length,
    hasMoreWorkbenches,
    visibleDatasets,
    flatItems,
  };
}

type WorkbenchMentionPopoverProps = {
  open: boolean;
  query: string;
  catalog: WorkbenchDatasetCatalogResult | null;
  loading: boolean;
  selectedDatasetIds: Set<string>;
  selectedProviderId?: string | null;
  onSelectedProviderChange?: (providerPluginId: string | null) => void;
  workbenches?: WorkbenchMentionCandidate[];
  workbenchesLoading?: boolean;
  selectedWorkbenchIds?: Set<string>;
  onSelectWorkbench?: (item: WorkbenchMentionCandidate) => void;
  mentionMode?: 'build' | 'copilot';
  activeTab?: WorkbenchMentionTab;
  onActiveTabChange?: (tab: WorkbenchMentionTab) => void;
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
  workbenches,
  workbenchesLoading = false,
  selectedWorkbenchIds,
  onSelectWorkbench,
  mentionMode = 'build',
  activeTab,
  onActiveTabChange,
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
  const [internalTab, setInternalTab] = useState<WorkbenchMentionTab>('all');

  const supportsWorkbenches = workbenches !== undefined;
  const effectiveTab: WorkbenchMentionTab = supportsWorkbenches
    ? activeTab ?? internalTab
    : 'datasets';

  const handleSelectTab = (nextTab: WorkbenchMentionTab) => {
    if (activeTab === undefined) {
      setInternalTab(nextTab);
    }
    onActiveTabChange?.(nextTab);
    onActiveIndexChange(0);
  };

  useEffect(() => {
    if (!open && activeTab === undefined) {
      setInternalTab('all');
    }
  }, [activeTab, open]);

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

  const filteredDatasets = useMemo(
    () => filterDatasetsForMention(catalog?.datasets ?? [], query, effectiveProviderId),
    [catalog?.datasets, effectiveProviderId, query],
  );

  const status = catalog?.status;
  const readyDatasets = status === 'ready' ? filteredDatasets : [];

  const {
    visibleWorkbenches,
    totalFilteredWorkbenches,
    hasMoreWorkbenches,
    visibleDatasets,
    flatItems,
  } = useMemo(
    () =>
      computeVisibleMentionItems({
        activeTab: effectiveTab,
        query,
        workbenches,
        datasets: readyDatasets,
      }),
    [effectiveTab, query, readyDatasets, workbenches],
  );

  const visibleCountByProvider = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of visibleDatasets) {
      counts.set(item.providerPluginId, (counts.get(item.providerPluginId) ?? 0) + 1);
    }
    return counts;
  }, [visibleDatasets]);

  const activeItemKey = useMemo(() => {
    const active = flatItems[activeIndex];
    if (!active) return null;
    return active.kind === 'workbench'
      ? `wb:${active.item.refId}`
      : `ds:${active.item.providerPluginId}:${active.item.datasetId}`;
  }, [activeIndex, flatItems]);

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
    if (!open || !activeItemKey) return;
    const option =
      listRef.current?.querySelector<HTMLElement>(`[data-mention-index="${activeIndex}"]`) ??
      listRef.current?.querySelector<HTMLElement>(`[data-dataset-index="${activeIndex}"]`);
    option?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, activeItemKey, open]);

  if (!open) return null;

  const positionClass =
    placement === 'top'
      ? `bottom-full ${horizontalInsetClass} mb-2`
      : `top-full ${horizontalInsetClass} mt-2`;

  const groupHeaderText =
    providers[0]?.displayName || catalog?.factoryName || t('workbench.mention.datasetsGroup');
  const showInlineProviderGroups = hasMultipleProviders && !effectiveProviderId;
  const showDatasetsSection = effectiveTab !== 'workbenches';
  const showWorkbenchesSection = supportsWorkbenches && effectiveTab !== 'datasets';
  const showProviderTabs =
    hasMultipleProviders && (effectiveTab === 'datasets' || effectiveTab === 'all');

  const resolveWorkbenchBadgeLabel = (item: WorkbenchMentionCandidate) => {
    if (mentionMode === 'copilot') {
      return t('workbench.mention.badgeDataAndApi', '数据与能力');
    }
    if (item.permission === 'owner') {
      return t('workbench.mention.badgeOwner', '我的');
    }
    if (item.permission === 'allow_fork') {
      return t('workbench.mention.badgeAllowFork', '可引用源码');
    }
    return t('workbench.mention.badgeViewOnly', '仅数据与能力');
  };

  const renderProviderFilterRow = () => {
    if (!showProviderTabs) return null;
    return (
      <div
        data-slot="mention-provider-tabs"
        className={`flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
          supportsWorkbenches ? 'px-1.5 pt-0.5 pb-1' : 'flex-1'
        }`}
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
    );
  };

  const renderDatasetEmptyOrStatus = (compact: boolean) => {
    if (loading && !catalog?.datasets.length) {
      return (
        <div
          className={`flex items-center justify-center gap-2 text-[12px] text-black/45 dark:text-white/45 ${
            compact ? 'py-3' : 'py-7'
          }`}
        >
          <Loader2 size={14} className="animate-spin" />
          <span>{t('workbench.mention.loading')}</span>
        </div>
      );
    }
    if (status === 'no_provider') {
      return (
        <div className={compact ? 'px-2.5 py-2.5 text-left' : 'px-3 py-5 text-center'}>
          <div className="text-[12px] font-medium text-black/80 dark:text-white/80">
            {t('workbench.mention.noProviderTitle')}
          </div>
          <div className="mt-0.5 text-[11px] text-black/45 dark:text-white/45">
            {t('workbench.mention.noProviderDesc')}
          </div>
        </div>
      );
    }
    if (status === 'disconnected') {
      return (
        <div className={compact ? 'px-2.5 py-2.5 text-left' : 'px-3 py-5 text-center'}>
          <div className="text-[12px] font-medium text-amber-600 dark:text-amber-400">
            {t('workbench.mention.disconnectedTitle')}
          </div>
          <div className="mt-0.5 text-[11px] text-black/45 dark:text-white/45">
            {catalog?.error || t('workbench.mention.disconnectedDesc')}
          </div>
        </div>
      );
    }
    if (status === 'error') {
      return (
        <div className={compact ? 'px-2.5 py-2.5 text-left' : 'px-3 py-5 text-center'}>
          <div className="text-[12px] font-medium text-destructive">
            {t('workbench.mention.errorTitle')}
          </div>
          <div className="mt-0.5 text-[11px] text-black/45 dark:text-white/45">{catalog?.error}</div>
        </div>
      );
    }
    if (visibleDatasets.length === 0) {
      return (
        <div
          className={`text-[12px] text-black/45 dark:text-white/45 ${
            compact ? 'px-2.5 py-2.5 text-left' : 'px-3 py-5 text-center text-[12.5px]'
          }`}
        >
          {query.trim()
            ? t('workbench.mention.noMatch', { query: query.trim() })
            : t('workbench.mention.emptyCatalog')}
        </div>
      );
    }
    return null;
  };

  const anyLoading = loading || workbenchesLoading;
  const datasetFlatOffset = visibleWorkbenches.length;
  const hasAnySelectedVisible =
    (showWorkbenchesSection &&
      visibleWorkbenches.some((wb) =>
        Boolean(selectedWorkbenchIds?.has(wb.refId) || (wb.appId && selectedWorkbenchIds?.has(wb.appId))),
      )) ||
    (showDatasetsSection &&
      visibleDatasets.some((item) => {
        const scopedRef = formatInlineDatasetRef(item.datasetId, item.providerPluginId);
        return selectedDatasetIds.has(scopedRef) || selectedDatasetIds.has(item.datasetId);
      }));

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
        className="max-h-[280px] overflow-y-auto p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="flex items-center justify-between gap-2 px-2 pt-1 pb-1.5">
          {supportsWorkbenches ? (
            <div
              data-slot="mention-kind-tabs"
              className="flex min-w-0 flex-1 items-center gap-1"
            >
              {(
                [
                  { id: 'all', label: t('workbench.mention.tabAll', '全部') },
                  { id: 'workbenches', label: t('workbench.mention.tabWorkbenches', '工作台') },
                  { id: 'datasets', label: t('workbench.mention.tabDatasets', '数据表') },
                ] as const
              ).map((tab) => {
                const isTabActive = effectiveTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    data-mention-tab={tab.id}
                    aria-pressed={isTabActive}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectTab(tab.id)}
                    className={`h-6 shrink-0 cursor-pointer rounded-full px-2.5 text-[11px] font-medium transition-colors ${
                      isTabActive
                        ? 'bg-black/[0.09] text-black/90 dark:bg-white/[0.14] dark:text-white/95'
                        : 'text-black/45 hover:bg-black/[0.05] hover:text-black/75 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          ) : hasMultipleProviders ? (
            renderProviderFilterRow()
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
              disabled={anyLoading}
              aria-label={t('workbench.mention.refresh')}
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-black/40 transition-colors hover:bg-black/[0.05] hover:text-black/75 disabled:opacity-45 dark:text-white/40 dark:hover:bg-white/[0.07] dark:hover:text-white/80"
            >
              <RefreshCw size={12} className={anyLoading ? 'animate-spin' : ''} />
            </button>
          </Tooltip>
        </div>

        {supportsWorkbenches && renderProviderFilterRow()}

        {showWorkbenchesSection && (
          <div data-slot="mention-workbench-section">
            {effectiveTab === 'all' && (visibleWorkbenches.length > 0 || workbenchesLoading) && (
              <div
                data-slot="mention-workbench-group-header"
                className="flex items-center justify-between gap-2 px-2.5 pt-0.5 pb-1 text-[11px] font-medium text-black/40 dark:text-white/40"
              >
                <span className="min-w-0 truncate">
                  {t('workbench.mention.workbenchesGroup', '工作台')}
                </span>
                {totalFilteredWorkbenches > 0 && (
                  <span className="shrink-0 tabular-nums text-[10.5px] opacity-80">
                    {totalFilteredWorkbenches}
                  </span>
                )}
              </div>
            )}

            {workbenchesLoading && visibleWorkbenches.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-4 text-[12px] text-black/45 dark:text-white/45">
                <Loader2 size={14} className="animate-spin" />
                <span>{t('workbench.mention.loadingWorkbenches', '正在读取可用工作台…')}</span>
              </div>
            ) : visibleWorkbenches.length === 0 ? (
              effectiveTab === 'workbenches' ? (
                <div className="px-3 py-5 text-center text-[12.5px] text-black/45 dark:text-white/45">
                  {query.trim()
                    ? t('workbench.mention.noWorkbenchesMatch', {
                        query: query.trim(),
                        defaultValue: `未找到匹配「${query.trim()}」的工作台`,
                      })
                    : t('workbench.mention.emptyWorkbenches', '暂无可引用的工作台')}
                </div>
              ) : null
            ) : (
              <>
                {visibleWorkbenches.map((wb, wbIdx) => {
                  const isSelected = Boolean(
                    selectedWorkbenchIds?.has(wb.refId) ||
                      (wb.appId && selectedWorkbenchIds?.has(wb.appId)),
                  );
                  const isActive = wbIdx === activeIndex;
                  const badgeLabel = resolveWorkbenchBadgeLabel(wb);
                  return (
                    <button
                      key={wb.refId}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      data-mention-index={wbIdx}
                      data-workbench-ref={wb.refId}
                      title={formatWorkbenchTooltip(wb, mentionMode, t)}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => onActiveIndexChange(wbIdx)}
                      onClick={() => onSelectWorkbench?.(wb)}
                      className={`flex h-9 w-full cursor-pointer items-center gap-2 rounded-[10px] px-2.5 text-left text-[13px] font-medium transition-colors ${
                        isActive
                          ? 'bg-black/[0.05] text-black/90 dark:bg-white/[0.07] dark:text-white/90'
                          : 'text-black/65 hover:bg-black/[0.04] hover:text-black/90 dark:text-white/65 dark:hover:bg-white/[0.06] dark:hover:text-white/90'
                      }`}
                    >
                      <LayoutGrid
                        data-slot="mention-item-icon-workbench"
                        className="size-3.5 shrink-0 opacity-55"
                      />
                      <span className="min-w-0 flex-1 truncate">{wb.name}</span>
                      {wb.ownerDisplayName && wb.permission !== 'owner' && (
                        <span className="hidden max-w-[84px] shrink-0 truncate text-[11px] text-black/40 sm:inline dark:text-white/40">
                          {wb.ownerDisplayName}
                        </span>
                      )}
                      <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10.5px] font-medium text-black/55 dark:bg-white/[0.1] dark:text-white/60">
                        {badgeLabel}
                      </span>
                      {hasAnySelectedVisible && (
                        <span
                          data-slot="mention-item-check-slot"
                          className="grid size-4 shrink-0 place-items-center"
                          aria-hidden="true"
                        >
                          {isSelected ? <Check className="size-3.5 text-foreground/75" /> : null}
                        </span>
                      )}
                    </button>
                  );
                })}
                {hasMoreWorkbenches && (
                  <button
                    type="button"
                    data-slot="mention-view-all-workbenches"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleSelectTab('workbenches')}
                    className="mt-0.5 flex h-7 w-full cursor-pointer items-center justify-between rounded-[8px] px-2.5 text-[11.5px] font-medium text-black/55 transition-colors hover:bg-black/[0.04] hover:text-black/85 dark:text-white/55 dark:hover:bg-white/[0.06] dark:hover:text-white/85"
                  >
                    <span>
                      {t('workbench.mention.viewAllWorkbenches', {
                        count: totalFilteredWorkbenches,
                        defaultValue: `查看全部 ${totalFilteredWorkbenches} 个工作台`,
                      })}
                    </span>
                    <ChevronRight size={13} className="shrink-0 opacity-70" />
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {showDatasetsSection && (
          <div data-slot="mention-dataset-section">
            {supportsWorkbenches &&
              effectiveTab === 'all' &&
              (visibleWorkbenches.length > 0 || visibleDatasets.length > 0) && (
                <div
                  data-slot="mention-dataset-group-header"
                  className={`flex items-center justify-between gap-2 px-2.5 pb-1 text-[11px] font-medium text-black/40 dark:text-white/40 ${
                    visibleWorkbenches.length > 0
                      ? 'mt-1.5 border-t border-black/[0.06] pt-2 dark:border-white/[0.06]'
                      : 'pt-0.5'
                  }`}
                >
                  <span className="min-w-0 truncate">{groupHeaderText}</span>
                  {visibleDatasets.length > 0 && (
                    <span className="shrink-0 tabular-nums text-[10.5px] opacity-80">
                      {visibleDatasets.length}
                    </span>
                  )}
                </div>
              )}

            {visibleDatasets.length > 0
              ? visibleDatasets.map((item, dsIdx) => {
                  const flatIdx = datasetFlatOffset + dsIdx;
                  const scopedRef = formatInlineDatasetRef(item.datasetId, item.providerPluginId);
                  const isSelected =
                    selectedDatasetIds.has(scopedRef) || selectedDatasetIds.has(item.datasetId);
                  const isActive = flatIdx === activeIndex;
                  const prevProviderId =
                    dsIdx > 0 ? visibleDatasets[dsIdx - 1]?.providerPluginId : null;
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
                            dsIdx > 0 ? 'mt-1.5 border-t border-black/[0.06] pt-2 dark:border-white/[0.06]' : 'pt-0.5'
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
                        data-mention-index={flatIdx}
                        data-dataset-index={dsIdx}
                        title={formatDatasetTooltip(item, t)}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => onActiveIndexChange(flatIdx)}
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
                            className="size-3.5 shrink-0 opacity-55"
                          />
                        ) : (
                          <Database
                            data-slot="mention-item-icon-database"
                            className="size-3.5 shrink-0 opacity-55"
                          />
                        )}
                        <span className="min-w-0 flex-1 truncate">{item.displayName}</span>
                        {item.sourceKind === 'managed_collection' && (
                          <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10.5px] font-medium text-black/55 dark:bg-white/[0.1] dark:text-white/60">
                            {t('workbench.mention.orgSharedBadge', '企业共享')}
                          </span>
                        )}
                        {hasAnySelectedVisible && (
                          <span
                            data-slot="mention-item-check-slot"
                            className="grid size-4 shrink-0 place-items-center"
                            aria-hidden="true"
                          >
                            {isSelected ? <Check className="size-3.5 text-foreground/75" /> : null}
                          </span>
                        )}
                      </button>
                    </Fragment>
                  );
                })
              : renderDatasetEmptyOrStatus(
                  supportsWorkbenches && effectiveTab === 'all' && visibleWorkbenches.length > 0,
                )}
          </div>
        )}
      </div>
    </div>
  );
}

import {
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  FileText,
  Folder,
  FolderOpen,
  LayoutGrid,
  Loader2,
  SquareMousePointer,
  Table2,
} from 'lucide-react';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PromptMentionEmptyState,
  PromptMentionHeader,
  PromptMentionHeaderLabel,
  PromptMentionOption,
  PromptMentionPopoverShell,
  PromptMentionSectionHeader,
  PromptMentionTabPills,
  type PromptMentionTabOption,
} from '../../components/PromptMentionPopover';
import type {
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
  WorkbenchMentionSourceItem,
  WorkbenchMentionSourceResult,
} from '../../../shared/contracts';
import {
  hierarchyNodeCacheKey,
  type WorkbenchMentionHierarchyState,
} from './use-workbench-mention-sources';
import {
  filterDatasetsForMention,
  filterMentionSourceItems,
  filterWorkbenchesForMention,
  formatDatasetTooltip,
  formatInlineDatasetRef,
  formatInlineResourceRef,
  formatResourceTooltip,
  formatWorkbenchTooltip,
  parsePluginMentionTab,
  resolveMentionProviders,
  toPluginMentionTab,
  type WorkbenchMentionCandidate,
} from './workbench-mentions';

export type WorkbenchMentionTab = 'all' | 'workbenches' | 'datasets' | `plugin:${string}`;

export type MentionFlatItem =
  | { kind: 'workbench'; item: WorkbenchMentionCandidate }
  | { kind: 'dataset'; item: WorkbenchDatasetCatalogItem }
  | { kind: 'resource'; item: WorkbenchMentionSourceItem; parentFolderId?: string | null }
  | {
      kind: 'resource-folder';
      sourceKey: string;
      item: WorkbenchMentionSourceItem;
      expanded: boolean;
      parentFolderId: string | null;
    };

export type ResourceTreeRow =
  | {
      kind: 'folder';
      sourceKey: string;
      item: WorkbenchMentionSourceItem;
      depth: number;
      expanded: boolean;
      loading: boolean;
      parentFolderId: string | null;
      flatIndex: number;
    }
  | {
      kind: 'item';
      sourceKey: string;
      item: WorkbenchMentionSourceItem;
      depth: number;
      parentFolderId: string | null;
      flatIndex: number;
    }
  | {
      kind: 'empty-folder';
      key: string;
      depth: number;
    };

export type VisibleResourceGroup = {
  sourceResult: WorkbenchMentionSourceResult;
  visibleItems: WorkbenchMentionSourceItem[];
  totalFiltered: number;
  hasMore: boolean;
  flatOffset: number;
  treeMode: boolean;
  treeRows: ResourceTreeRow[];
  treeRootLoaded: boolean;
  treeRootLoading: boolean;
};

export function computeVisibleMentionItems(input: {
  activeTab: WorkbenchMentionTab;
  query: string;
  workbenches?: WorkbenchMentionCandidate[];
  datasets: WorkbenchDatasetCatalogItem[];
  mentionSources?: WorkbenchMentionSourceResult[];
  hierarchyState?: WorkbenchMentionHierarchyState;
  maxPreviewWorkbenches?: number;
  maxPreviewPerSource?: number;
}): {
  visibleWorkbenches: WorkbenchMentionCandidate[];
  totalFilteredWorkbenches: number;
  hasMoreWorkbenches: boolean;
  visibleDatasets: WorkbenchDatasetCatalogItem[];
  visibleResourceGroups: VisibleResourceGroup[];
  flatItems: MentionFlatItem[];
} {
  const maxPreview = input.maxPreviewWorkbenches ?? 5;
  const maxPreviewSource = input.maxPreviewPerSource ?? 5;
  const hasQuery = input.query.trim().length > 0;
  const activePluginSourceKey = parsePluginMentionTab(input.activeTab);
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
    input.activeTab === 'workbenches' || activePluginSourceKey ? [] : input.datasets;

  const flatItems: MentionFlatItem[] = [
    ...visibleWorkbenches.map((item) => ({ kind: 'workbench' as const, item })),
    ...visibleDatasets.map((item) => ({ kind: 'dataset' as const, item })),
  ];

  const visibleResourceGroups: VisibleResourceGroup[] = [];
  const sources = input.mentionSources ?? [];
  if (input.activeTab === 'all' || activePluginSourceKey) {
    const targetSources = activePluginSourceKey
      ? sources.filter((entry) => entry.source.sourceKey === activePluginSourceKey)
      : sources;
    for (const entry of targetSources) {
      const isDedicatedTab = Boolean(activePluginSourceKey);
      const useTreeMode = Boolean(
        isDedicatedTab &&
          !hasQuery &&
          entry.status === 'ready' &&
          entry.source.supportsHierarchy &&
          input.hierarchyState,
      );

      if (useTreeMode && input.hierarchyState) {
        const { childrenByNodeKey, loadingNodeKeys, expandedFolderIdsBySource } =
          input.hierarchyState;
        const sourceKey = entry.source.sourceKey;
        const rootKey = hierarchyNodeCacheKey(sourceKey, '');
        const treeRootLoaded = Object.prototype.hasOwnProperty.call(childrenByNodeKey, rootKey);
        const treeRootLoading = loadingNodeKeys.has(rootKey);
        const expandedSet = expandedFolderIdsBySource[sourceKey];
        const treeRows: ResourceTreeRow[] = [];
        const flatOffset = flatItems.length;
        const visitedFolders = new Set<string>();

        const walk = (parentId: string, depth: number, parentFolderId: string | null) => {
          if (depth > 8) return;
          const nodeKey = hierarchyNodeCacheKey(sourceKey, parentId);
          const children = childrenByNodeKey[nodeKey];
          if (!children) return;
          for (const child of children) {
            if (child.itemKind === 'folder') {
              if (visitedFolders.has(child.itemId)) continue;
              visitedFolders.add(child.itemId);
              const expanded = Boolean(expandedSet?.has(child.itemId));
              const childKey = hierarchyNodeCacheKey(sourceKey, child.itemId);
              const loading = loadingNodeKeys.has(childKey);
              const flatIndex = flatItems.length;
              flatItems.push({
                kind: 'resource-folder',
                sourceKey,
                item: child,
                expanded,
                parentFolderId,
              });
              treeRows.push({
                kind: 'folder',
                sourceKey,
                item: child,
                depth,
                expanded,
                loading,
                parentFolderId,
                flatIndex,
              });
              if (expanded) {
                const loadedChildren = childrenByNodeKey[childKey];
                if (loadedChildren) {
                  if (loadedChildren.length === 0 && !loading) {
                    treeRows.push({
                      kind: 'empty-folder',
                      key: `${childKey}::__empty__`,
                      depth: depth + 1,
                    });
                  } else {
                    walk(child.itemId, depth + 1, child.itemId);
                  }
                }
              }
            } else {
              const flatIndex = flatItems.length;
              flatItems.push({
                kind: 'resource',
                item: child,
                parentFolderId,
              });
              treeRows.push({
                kind: 'item',
                sourceKey,
                item: child,
                depth,
                parentFolderId,
                flatIndex,
              });
            }
          }
        };

        if (treeRootLoaded) {
          walk('', 0, null);
        }

        visibleResourceGroups.push({
          sourceResult: entry,
          visibleItems: [],
          totalFiltered: treeRows.length,
          hasMore: false,
          flatOffset,
          treeMode: true,
          treeRows,
          treeRootLoaded,
          treeRootLoading,
        });
        continue;
      }

      const selectableOnly = entry.items.filter((item) => item.itemKind !== 'folder');
      const filtered =
        entry.status === 'ready' ? filterMentionSourceItems(selectableOnly, input.query) : [];
      let visibleItems = filtered;
      let hasMore = false;
      if (!isDedicatedTab && !hasQuery && filtered.length > maxPreviewSource) {
        visibleItems = filtered.slice(0, maxPreviewSource);
        hasMore = true;
      }
      const flatOffset = flatItems.length;
      for (const item of visibleItems) {
        flatItems.push({ kind: 'resource', item });
      }
      visibleResourceGroups.push({
        sourceResult: entry,
        visibleItems,
        totalFiltered: filtered.length,
        hasMore,
        flatOffset,
        treeMode: false,
        treeRows: [],
        treeRootLoaded: false,
        treeRootLoading: false,
      });
    }
  }

  return {
    visibleWorkbenches,
    totalFilteredWorkbenches: filteredWorkbenches.length,
    hasMoreWorkbenches,
    visibleDatasets,
    visibleResourceGroups,
    flatItems,
  };
}

function MentionSourceIcon({
  sourceKey,
  iconDataUrl,
  iconDarkDataUrl,
  sizeClass = 'size-3.5',
}: {
  sourceKey?: string;
  iconDataUrl?: string;
  iconDarkDataUrl?: string;
  sizeClass?: string;
}) {
  if (iconDataUrl && iconDarkDataUrl) {
    return (
      <>
        <img
          src={iconDataUrl}
          alt=""
          aria-hidden="true"
          className={`${sizeClass} shrink-0 object-contain dark:hidden`}
        />
        <img
          src={iconDarkDataUrl}
          alt=""
          aria-hidden="true"
          className={`hidden ${sizeClass} shrink-0 object-contain dark:block`}
        />
      </>
    );
  }
  if (iconDataUrl || iconDarkDataUrl) {
    return (
      <img
        src={iconDataUrl || iconDarkDataUrl}
        alt=""
        aria-hidden="true"
        className={`${sizeClass} shrink-0 object-contain`}
      />
    );
  }
  if (sourceKey === 'builtin.browser/browser/playbooks') {
    return (
      <SquareMousePointer
        data-slot="mention-item-icon-playbook"
        className={`${sizeClass} shrink-0 opacity-65`}
      />
    );
  }
  return <FileText data-slot="mention-item-icon-resource" className={`${sizeClass} shrink-0 opacity-55`} />;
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
  mentionSources?: WorkbenchMentionSourceResult[];
  mentionSourcesLoading?: boolean;
  hierarchyState?: WorkbenchMentionHierarchyState;
  selectedResourceRefIds?: Set<string>;
  onSelectResource?: (item: WorkbenchMentionSourceItem) => void;
  onToggleResourceFolder?: (sourceKey: string, folderId: string) => void;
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
  mentionSources = [],
  mentionSourcesLoading = false,
  hierarchyState,
  selectedResourceRefIds,
  onSelectResource,
  onToggleResourceFolder,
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
  const [internalProviderId, setInternalProviderId] = useState<string | null>(null);
  const [internalTab, setInternalTab] = useState<WorkbenchMentionTab>('all');

  const supportsWorkbenches = workbenches !== undefined;
  const hasPluginSources = mentionSources.length > 0;
  const showKindTabs = supportsWorkbenches || hasPluginSources;
  const rawTab: WorkbenchMentionTab = showKindTabs ? activeTab ?? internalTab : 'datasets';
  const activePluginKey = parsePluginMentionTab(rawTab);
  const effectiveTab: WorkbenchMentionTab =
    activePluginKey && !mentionSources.some((entry) => entry.source.sourceKey === activePluginKey)
      ? 'all'
      : rawTab;
  const effectivePluginSourceKey = parsePluginMentionTab(effectiveTab);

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
    visibleResourceGroups,
    flatItems,
  } = useMemo(
    () =>
      computeVisibleMentionItems({
        activeTab: effectiveTab,
        query,
        workbenches,
        datasets: readyDatasets,
        mentionSources,
        hierarchyState,
      }),
    [effectiveTab, hierarchyState, mentionSources, query, readyDatasets, workbenches],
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
    if (active.kind === 'workbench') return `wb:${active.item.refId}`;
    if (active.kind === 'resource') {
      return `res:${formatInlineResourceRef(active.item.sourceKey, active.item.itemId)}`;
    }
    if (active.kind === 'resource-folder') {
      return `dir:${active.sourceKey}:${active.item.itemId}`;
    }
    return `ds:${active.item.providerPluginId}:${active.item.datasetId}`;
  }, [activeIndex, flatItems]);

  const totalVisibleResources = useMemo(
    () =>
      visibleResourceGroups.reduce(
        (sum, group) => sum + (group.treeMode ? group.treeRows.length : group.visibleItems.length),
        0,
      ),
    [visibleResourceGroups],
  );

  const groupHeaderText =
    providers[0]?.displayName || catalog?.factoryName || t('workbench.mention.datasetsGroup');
  const showInlineProviderGroups = hasMultipleProviders && !effectiveProviderId;
  const showWorkbenchesSection = supportsWorkbenches && (effectiveTab === 'all' || effectiveTab === 'workbenches');
  const suppressNoProviderInAllTab =
    effectiveTab === 'all' &&
    status === 'no_provider' &&
    (visibleWorkbenches.length > 0 || totalVisibleResources > 0);
  const showDatasetsSection =
    (effectiveTab === 'all' || effectiveTab === 'datasets') && !suppressNoProviderInAllTab;
  const showResourcesSection = effectiveTab === 'all' || Boolean(effectivePluginSourceKey);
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

  const kindTabs = useMemo<PromptMentionTabOption<WorkbenchMentionTab>[]>(() => {
    const tabs: PromptMentionTabOption<WorkbenchMentionTab>[] = [
      { id: 'all', label: t('workbench.mention.tabAll', '全部') },
    ];
    if (supportsWorkbenches) {
      tabs.push({ id: 'workbenches', label: t('workbench.mention.tabWorkbenches', '工作台') });
    }
    tabs.push({ id: 'datasets', label: t('workbench.mention.tabDatasets', '数据表') });
    for (const entry of mentionSources) {
      tabs.push({
        id: toPluginMentionTab(entry.source.sourceKey),
        label: entry.source.tabLabel,
        title: entry.source.description || entry.source.providerName,
        icon: (
          <MentionSourceIcon
            sourceKey={entry.source.sourceKey}
            iconDataUrl={entry.source.iconDataUrl}
            iconDarkDataUrl={entry.source.iconDarkDataUrl}
            sizeClass="size-3"
          />
        ),
      });
    }
    return tabs;
  }, [mentionSources, supportsWorkbenches, t]);

  const renderProviderFilterRow = () => {
    if (!showProviderTabs) return null;
    return (
      <div
        data-slot="mention-provider-tabs"
        className={`flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${
          showKindTabs ? 'px-1.5 pt-0.5 pb-1' : 'flex-1'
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
        <PromptMentionEmptyState compact={compact}>
          {query.trim()
            ? t('workbench.mention.noMatch', { query: query.trim() })
            : t('workbench.mention.emptyCatalog')}
        </PromptMentionEmptyState>
      );
    }
    return null;
  };

  const anyLoading =
    loading ||
    workbenchesLoading ||
    mentionSourcesLoading ||
    Boolean(hierarchyState && hierarchyState.loadingNodeKeys.size > 0);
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
      })) ||
    (showResourcesSection &&
      visibleResourceGroups.some((group) =>
        group.treeMode
          ? group.treeRows.some(
              (row) =>
                row.kind === 'item' &&
                Boolean(
                  selectedResourceRefIds?.has(
                    formatInlineResourceRef(row.item.sourceKey, row.item.itemId),
                  ),
                ),
            )
          : group.visibleItems.some((item) =>
              Boolean(
                selectedResourceRefIds?.has(formatInlineResourceRef(item.sourceKey, item.itemId)),
              ),
            ),
      ));

  const hasContentAboveResources =
    (showWorkbenchesSection && visibleWorkbenches.length > 0) ||
    (showDatasetsSection && visibleDatasets.length > 0);

  return (
    <PromptMentionPopoverShell
      open={open}
      ariaLabel={t('workbench.mention.datasetsGroup')}
      activeIndex={activeIndex}
      activeScrollKey={activeItemKey}
      onClose={onClose}
      placement={placement}
      horizontalInsetClass={horizontalInsetClass}
    >
      <PromptMentionHeader
        onRefresh={onRefresh}
        refreshing={anyLoading}
        refreshLabel={t('workbench.mention.refresh')}
      >
        {showKindTabs ? (
          <PromptMentionTabPills
            tabs={kindTabs}
            activeTab={effectiveTab}
            onSelectTab={handleSelectTab}
          />
        ) : hasMultipleProviders ? (
          renderProviderFilterRow()
        ) : (
          <PromptMentionHeaderLabel>{groupHeaderText}</PromptMentionHeaderLabel>
        )}
      </PromptMentionHeader>

      {showKindTabs && renderProviderFilterRow()}

      {showWorkbenchesSection && (
        <div data-slot="mention-workbench-section">
          {effectiveTab === 'all' && (visibleWorkbenches.length > 0 || workbenchesLoading) && (
            <PromptMentionSectionHeader
              dataSlot="mention-workbench-group-header"
              label={t('workbench.mention.workbenchesGroup', '工作台')}
              count={totalFilteredWorkbenches}
            />
          )}

          {workbenchesLoading && visibleWorkbenches.length === 0 ? (
            <div className="flex items-center justify-center gap-2 py-4 text-[12px] text-black/45 dark:text-white/45">
              <Loader2 size={14} className="animate-spin" />
              <span>{t('workbench.mention.loadingWorkbenches', '正在读取可用工作台…')}</span>
            </div>
          ) : visibleWorkbenches.length === 0 ? (
            effectiveTab === 'workbenches' ? (
              <PromptMentionEmptyState>
                {query.trim()
                  ? t('workbench.mention.noWorkbenchesMatch', {
                      query: query.trim(),
                      defaultValue: `未找到匹配「${query.trim()}」的工作台`,
                    })
                  : t('workbench.mention.emptyWorkbenches', '暂无可引用的工作台')}
              </PromptMentionEmptyState>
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
                  <PromptMentionOption
                    key={wb.refId}
                    icon={
                      <LayoutGrid
                        data-slot="mention-item-icon-workbench"
                        className="size-3.5 shrink-0 opacity-55"
                      />
                    }
                    label={wb.name}
                    meta={wb.ownerDisplayName && wb.permission !== 'owner' ? wb.ownerDisplayName : undefined}
                    badge={badgeLabel}
                    title={formatWorkbenchTooltip(wb, mentionMode, t)}
                    active={isActive}
                    selected={isSelected}
                    showCheckSlot={hasAnySelectedVisible}
                    mentionIndex={wbIdx}
                    workbenchRef={wb.refId}
                    onHover={() => onActiveIndexChange(wbIdx)}
                    onSelect={() => onSelectWorkbench?.(wb)}
                  />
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
          {showKindTabs &&
            effectiveTab === 'all' &&
            (visibleWorkbenches.length > 0 || visibleDatasets.length > 0) && (
              <PromptMentionSectionHeader
                dataSlot="mention-dataset-group-header"
                label={groupHeaderText}
                count={visibleDatasets.length}
                withDivider={visibleWorkbenches.length > 0}
              />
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
                      <PromptMentionSectionHeader
                        dataSlot="mention-provider-group-header"
                        label={sectionProviderName}
                        count={sectionCount}
                        withDivider={dsIdx > 0}
                      />
                    )}
                    <PromptMentionOption
                      icon={
                        item.sourceKind === 'managed_collection' ? (
                          <Table2
                            data-slot="mention-item-icon-table"
                            className="size-3.5 shrink-0 opacity-55"
                          />
                        ) : (
                          <Database
                            data-slot="mention-item-icon-database"
                            className="size-3.5 shrink-0 opacity-55"
                          />
                        )
                      }
                      label={item.displayName}
                      badge={
                        item.sourceKind === 'managed_collection'
                          ? t('workbench.mention.orgSharedBadge', '企业共享')
                          : undefined
                      }
                      title={formatDatasetTooltip(item, t)}
                      active={isActive}
                      selected={isSelected}
                      showCheckSlot={hasAnySelectedVisible}
                      mentionIndex={flatIdx}
                      datasetIndex={dsIdx}
                      onHover={() => onActiveIndexChange(flatIdx)}
                      onSelect={() => onSelect(item)}
                    />
                  </Fragment>
                );
              })
            : renderDatasetEmptyOrStatus(
                showKindTabs && effectiveTab === 'all' && (visibleWorkbenches.length > 0 || totalVisibleResources > 0),
              )}
        </div>
      )}

      {showResourcesSection &&
        visibleResourceGroups.map((group, groupIdx) => {
          const {
            sourceResult,
            visibleItems,
            totalFiltered,
            hasMore,
            flatOffset,
            treeMode,
            treeRows,
            treeRootLoaded,
            treeRootLoading,
          } = group;
          const isDedicatedTab = Boolean(effectivePluginSourceKey);
          if (!isDedicatedTab && visibleItems.length === 0) {
            return null;
          }
          const hasAbove =
            groupIdx > 0
              ? visibleResourceGroups.slice(0, groupIdx).some((prev) => prev.visibleItems.length > 0) ||
                hasContentAboveResources
              : hasContentAboveResources;
          const isTreeLoadingInitial = treeMode && (!treeRootLoaded || treeRootLoading) && treeRows.length === 0;
          const isEmptyDedicated = treeMode ? treeRootLoaded && !treeRootLoading && treeRows.length === 0 : visibleItems.length === 0;

          return (
            <div
              key={sourceResult.source.sourceKey}
              data-slot="mention-resource-section"
              data-mention-source-key={sourceResult.source.sourceKey}
            >
              {!isDedicatedTab && (
                <PromptMentionSectionHeader
                  dataSlot="mention-resource-group-header"
                  label={sourceResult.source.tabLabel}
                  count={totalFiltered}
                  withDivider={hasAbove}
                />
              )}

              {((mentionSourcesLoading && visibleItems.length === 0 && !treeMode) || isTreeLoadingInitial) &&
              isDedicatedTab ? (
                <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-black/45 dark:text-white/45">
                  <Loader2 size={14} className="animate-spin" />
                  <span>{t('workbench.mention.loadingResources', '正在读取内容…')}</span>
                </div>
              ) : sourceResult.status === 'unconfigured' && isDedicatedTab ? (
                <div className="px-3 py-5 text-center">
                  <div className="text-[12px] font-medium text-amber-600 dark:text-amber-400">
                    {t('workbench.mention.resourceUnconfiguredTitle', {
                      source: sourceResult.source.providerName,
                      defaultValue: `尚未配置「${sourceResult.source.providerName}」`,
                    })}
                  </div>
                  <div className="mt-0.5 text-[11px] text-black/45 dark:text-white/45">
                    {sourceResult.message ||
                      t('workbench.mention.resourceUnconfiguredDesc', '请先在插件设置中完成配置后再引用。')}
                  </div>
                </div>
              ) : sourceResult.status === 'error' && isDedicatedTab ? (
                <div className="px-3 py-5 text-center">
                  <div className="text-[12px] font-medium text-destructive">
                    {t('workbench.mention.resourceErrorTitle', '无法读取来源内容')}
                  </div>
                  <div className="mt-0.5 text-[11px] text-black/45 dark:text-white/45">
                    {sourceResult.message}
                  </div>
                </div>
              ) : isEmptyDedicated && isDedicatedTab ? (
                <PromptMentionEmptyState>
                  {query.trim()
                    ? t('workbench.mention.noResourcesMatch', {
                        query: query.trim(),
                        source: sourceResult.source.tabLabel,
                        defaultValue: `在「${sourceResult.source.tabLabel}」中未找到匹配「${query.trim()}」的内容`,
                      })
                    : t('workbench.mention.emptyResources', {
                        source: sourceResult.source.tabLabel,
                        defaultValue: `「${sourceResult.source.tabLabel}」暂无可引用内容`,
                      })}
                </PromptMentionEmptyState>
              ) : treeMode ? (
                <div data-slot="mention-resource-tree" className="space-y-0.5">
                  {treeRows.map((row) => {
                    const cappedDepth = Math.min(row.depth, 5);
                    const indentPx = 10 + cappedDepth * 16;
                    const guides =
                      cappedDepth > 0
                        ? Array.from({ length: cappedDepth }, (_, level) => (
                            <span
                              key={level}
                              aria-hidden="true"
                              className="pointer-events-none absolute top-0 bottom-0 w-px bg-black/[0.06] dark:bg-white/[0.08]"
                              style={{ left: `${10 + level * 16 + 5}px` }}
                            />
                          ))
                        : null;

                    if (row.kind === 'empty-folder') {
                      return (
                        <div
                          key={row.key}
                          data-slot="mention-tree-empty-folder"
                          className="relative flex h-7 items-center text-[11.5px] text-black/35 dark:text-white/35"
                          style={{ paddingLeft: `${indentPx + 18}px`, paddingRight: '10px' }}
                        >
                          {guides}
                          <span className="truncate">
                            {t('workbench.mention.emptyFolder', '空文件夹')}
                          </span>
                        </div>
                      );
                    }

                    if (row.kind === 'folder') {
                      const isActive = row.flatIndex === activeIndex;
                      return (
                        <button
                          key={`dir:${row.sourceKey}:${row.item.itemId}`}
                          type="button"
                          role="option"
                          aria-selected={false}
                          aria-expanded={row.expanded}
                          data-slot="mention-tree-folder"
                          data-mention-index={row.flatIndex}
                          data-mention-folder={row.item.itemId}
                          title={row.item.itemId}
                          onMouseDown={(e) => e.preventDefault()}
                          onMouseEnter={() => onActiveIndexChange(row.flatIndex)}
                          onClick={() => onToggleResourceFolder?.(row.sourceKey, row.item.itemId)}
                          style={{ paddingLeft: `${indentPx}px`, paddingRight: '10px' }}
                          className={`relative flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-[8px] text-left text-[13px] font-medium transition-colors ${
                            isActive
                              ? 'bg-black/[0.05] text-black/90 dark:bg-white/[0.07] dark:text-white/90'
                              : 'text-black/70 hover:bg-black/[0.04] hover:text-black/90 dark:text-white/70 dark:hover:bg-white/[0.06] dark:hover:text-white/90'
                          }`}
                        >
                          {guides}
                          <span className="grid size-3.5 shrink-0 place-items-center opacity-50">
                            {row.loading ? (
                              <Loader2 className="size-3 animate-spin" />
                            ) : row.expanded ? (
                              <ChevronDown className="size-3" />
                            ) : (
                              <ChevronRight className="size-3" />
                            )}
                          </span>
                          {row.expanded ? (
                            <FolderOpen
                              data-slot="mention-tree-folder-icon"
                              className="size-3.5 shrink-0 opacity-65"
                            />
                          ) : (
                            <Folder
                              data-slot="mention-tree-folder-icon"
                              className="size-3.5 shrink-0 opacity-60"
                            />
                          )}
                          <span className="min-w-0 flex-1 truncate">{row.item.label}</span>
                          {hasAnySelectedVisible ? (
                            <span
                              data-slot="mention-item-check-slot"
                              className="grid size-4 shrink-0 place-items-center"
                              aria-hidden="true"
                            />
                          ) : null}
                        </button>
                      );
                    }

                    const refId = formatInlineResourceRef(row.item.sourceKey, row.item.itemId);
                    const isSelected = Boolean(selectedResourceRefIds?.has(refId));
                    const isActive = row.flatIndex === activeIndex;
                    return (
                      <button
                        key={refId}
                        type="button"
                        role="option"
                        aria-selected={isSelected}
                        data-slot="mention-tree-file"
                        data-mention-index={row.flatIndex}
                        title={formatResourceTooltip(row.item)}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => onActiveIndexChange(row.flatIndex)}
                        onClick={() => onSelectResource?.(row.item)}
                        style={{ paddingLeft: `${indentPx}px`, paddingRight: '10px' }}
                        className={`relative flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-[8px] text-left text-[13px] font-medium transition-colors ${
                          isActive
                            ? 'bg-black/[0.05] text-black/90 dark:bg-white/[0.07] dark:text-white/90'
                            : 'text-black/65 hover:bg-black/[0.04] hover:text-black/90 dark:text-white/65 dark:hover:bg-white/[0.06] dark:hover:text-white/90'
                        }`}
                      >
                        {guides}
                        <span className="size-3.5 shrink-0" aria-hidden="true" />
                        <FileText
                          data-slot="mention-item-icon-resource-file"
                          className="size-3.5 shrink-0 opacity-50"
                        />
                        <span className="min-w-0 flex-1 truncate">{row.item.label}</span>
                        {row.item.badge ? (
                          <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10.5px] font-medium text-black/55 dark:bg-white/[0.1] dark:text-white/60">
                            {row.item.badge}
                          </span>
                        ) : null}
                        {hasAnySelectedVisible ? (
                          <span
                            data-slot="mention-item-check-slot"
                            className="grid size-4 shrink-0 place-items-center"
                            aria-hidden="true"
                          >
                            {isSelected ? <Check className="size-3.5 text-foreground/75" /> : null}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <>
                  {visibleItems.map((item, itemIdx) => {
                    const flatIdx = flatOffset + itemIdx;
                    const refId = formatInlineResourceRef(item.sourceKey, item.itemId);
                    const isSelected = Boolean(selectedResourceRefIds?.has(refId));
                    const isActive = flatIdx === activeIndex;
                    return (
                      <PromptMentionOption
                        key={refId}
                        icon={
                          <MentionSourceIcon
                            sourceKey={item.sourceKey}
                            iconDataUrl={item.iconDataUrl}
                            iconDarkDataUrl={item.iconDarkDataUrl}
                          />
                        }
                        label={item.label}
                        meta={item.subtitle}
                        badge={item.badge}
                        title={formatResourceTooltip(item)}
                        active={isActive}
                        selected={isSelected}
                        showCheckSlot={hasAnySelectedVisible}
                        mentionIndex={flatIdx}
                        onHover={() => onActiveIndexChange(flatIdx)}
                        onSelect={() => onSelectResource?.(item)}
                      />
                    );
                  })}
                  {hasMore && (
                    <button
                      type="button"
                      data-slot="mention-view-all-resources"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSelectTab(toPluginMentionTab(sourceResult.source.sourceKey))}
                      className="mt-0.5 flex h-7 w-full cursor-pointer items-center justify-between rounded-[8px] px-2.5 text-[11.5px] font-medium text-black/55 transition-colors hover:bg-black/[0.04] hover:text-black/85 dark:text-white/55 dark:hover:bg-white/[0.06] dark:hover:text-white/85"
                    >
                      <span>
                        {t('workbench.mention.viewAllResources', {
                          count: totalFiltered,
                          source: sourceResult.source.tabLabel,
                          defaultValue: `查看全部 ${totalFiltered} 条 ${sourceResult.source.tabLabel}`,
                        })}
                      </span>
                      <ChevronRight size={13} className="shrink-0 opacity-70" />
                    </button>
                  )}
                </>
              )}
            </div>
          );
        })}
    </PromptMentionPopoverShell>
  );
}

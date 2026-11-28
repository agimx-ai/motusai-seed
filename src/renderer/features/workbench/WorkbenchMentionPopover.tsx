import { Check, Database, Loader2, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
} from '../../../shared/contracts';
import { filterDatasetsByQuery } from './workbench-mentions';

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

function sourceKindLabelKey(sourceKind?: WorkbenchDatasetCatalogItem['sourceKind']): string {
  switch (sourceKind) {
    case 'sql_db':
      return 'workbench.mention.sourceSql';
    case 'rest_api':
      return 'workbench.mention.sourceApi';
    case 'wecom_smartsheet':
      return 'workbench.mention.sourceSmartsheet';
    case 'excel_import':
      return 'workbench.mention.sourceExcel';
    case 'materialized':
      return 'workbench.mention.sourceMaterialized';
    default:
      return '';
  }
}

function cachePolicyLabelKey(kind: WorkbenchDatasetCatalogItem['cachePolicy']['kind']): string {
  switch (kind) {
    case 'no_store':
      return 'workbench.mention.cacheNoStore';
    case 'ttl':
      return 'workbench.mention.cacheTtl';
    case 'allow_local':
      return 'workbench.mention.cacheAllowLocal';
  }
}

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

  const filtered = useMemo(
    () => filterDatasetsByQuery(catalog?.datasets ?? [], query),
    [catalog?.datasets, query],
  );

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

  if (!open) return null;

  const positionClass =
    placement === 'top'
      ? 'bottom-full left-0 right-0 mb-2'
      : 'top-full left-0 right-0 mt-2';

  const status = catalog?.status;
  const showList = status === 'ready' && filtered.length > 0;

  return (
    <div
      ref={rootRef}
      role="listbox"
      aria-label={t('workbench.mention.datasetsGroup')}
      className={`absolute ${positionClass} z-50 overflow-hidden rounded-2xl border border-border/90 bg-card/98 shadow-[0_16px_44px_-12px_rgba(0,0,0,0.22)] backdrop-blur-xl dark:bg-card/96`}
    >
      {/* Extensible Group Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Database size={12.5} className="shrink-0 text-[#007aff] dark:text-[#0a84ff]" />
          <span className="text-[11.5px] font-semibold text-foreground">
            {t('workbench.mention.datasetsGroup')}
          </span>
          {status === 'ready' && (
            <span className="rounded-full bg-muted px-1.5 py-0.2 text-[10px] font-medium text-muted-foreground">
              {filtered.length}
            </span>
          )}
          {catalog?.factoryName && (
            <span className="truncate text-[10.5px] text-muted-foreground">
              · {catalog.factoryName}
            </span>
          )}
        </div>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onRefresh}
          disabled={loading}
          title={t('workbench.mention.refresh')}
          aria-label={t('workbench.mention.refresh')}
          className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw size={11} className={loading ? 'animate-spin' : ''} />
          <span>{t('workbench.mention.refresh')}</span>
        </button>
      </div>

      {/* Body */}
      <div className="max-h-[248px] overflow-y-auto p-1.5">
        {loading && !catalog?.datasets.length ? (
          <div className="flex items-center justify-center gap-2 py-7 text-xs text-muted-foreground">
            <Loader2 size={14} className="animate-spin" />
            <span>{t('workbench.mention.loading')}</span>
          </div>
        ) : status === 'no_provider' ? (
          <div className="px-3 py-5 text-center">
            <div className="text-xs font-medium text-foreground">{t('workbench.mention.noProviderTitle')}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">{t('workbench.mention.noProviderDesc')}</div>
          </div>
        ) : status === 'disconnected' ? (
          <div className="px-3 py-5 text-center">
            <div className="text-xs font-medium text-amber-600 dark:text-amber-400">
              {t('workbench.mention.disconnectedTitle')}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              {catalog?.error || t('workbench.mention.disconnectedDesc')}
            </div>
          </div>
        ) : status === 'error' ? (
          <div className="px-3 py-5 text-center">
            <div className="text-xs font-medium text-destructive">{t('workbench.mention.errorTitle')}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">{catalog?.error}</div>
          </div>
        ) : !showList ? (
          <div className="px-3 py-5 text-center text-xs text-muted-foreground">
            {query.trim()
              ? t('workbench.mention.noMatch', { query: query.trim() })
              : t('workbench.mention.emptyCatalog')}
          </div>
        ) : (
          filtered.map((item, idx) => {
            const isSelected = selectedDatasetIds.has(item.datasetId);
            const isActive = idx === activeIndex;
            const sourceKey = sourceKindLabelKey(item.sourceKind);
            const cacheKey = cachePolicyLabelKey(item.cachePolicy.kind);
            const fieldPreview = item.fields
              .slice(0, 4)
              .map((f) => f.label || f.name)
              .join(' · ');

            return (
              <button
                key={item.datasetId}
                type="button"
                role="option"
                aria-selected={isSelected}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => onActiveIndexChange(idx)}
                onClick={() => onSelect(item)}
                className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                  isActive ? 'bg-muted/85' : 'hover:bg-muted/55'
                }`}
              >
                <span
                  className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-lg border ${
                    isSelected
                      ? 'border-[#007aff]/35 bg-[#007aff]/10 text-[#007aff] dark:border-[#0a84ff]/35 dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]'
                      : 'border-border/70 bg-background text-muted-foreground'
                  }`}
                >
                  <Database size={13} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-medium text-foreground">
                      {item.displayName}
                    </span>
                    <span className="truncate font-mono text-[10.5px] text-muted-foreground">
                      {item.datasetId}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                    <span>{t('workbench.mention.fieldCount', { count: item.fields.length })}</span>
                    {fieldPreview && <span className="truncate opacity-85">· {fieldPreview}</span>}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1 pt-0.5">
                  {sourceKey && (
                    <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      {t(sourceKey)}
                    </span>
                  )}
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                      item.cachePolicy.kind === 'no_store'
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {t(cacheKey)}
                  </span>
                  {isSelected && (
                    <Check size={13} className="ml-0.5 text-[#007aff] dark:text-[#0a84ff]" />
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      {/* Footer keyboard hints */}
      {showList && (
        <div className="flex items-center justify-between border-t border-border/60 bg-muted/25 px-3.5 py-1.5 text-[10.5px] text-muted-foreground">
          <span>{t('workbench.mention.keyboardHint')}</span>
        </div>
      )}
    </div>
  );
}

import { CloudUpload, FileArchive, ListFilter, MoreHorizontal, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  AuditCategory,
  AuditEntry,
  AuditStatusFilter,
  SeedAgentToolMeta,
  SeedCatalogPlugin,
  SeedInstalledPlugin,
  TerminalLogUploadProgress,
  TerminalLogUploadRange,
} from '../../shared/contracts';
import type { SeedLocalizedText } from '../../shared/plugin-manifest';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { DiagnosticPackageDialog, type DiagnosticPackageMode } from '../components/DiagnosticPackageDialog';
import { InfiniteScrollTrigger } from '../components/InfiniteScrollTrigger';
import {
  EmptyState,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@motus-ai/seed-sdk/react';
import { ActivityList } from '../features/activity/ActivityList';
import {
  activityHierarchy,
  groupActivityEntriesByDay,
  filterActivityEntries,
} from '../features/activity/activity-model';
import { cx } from '../lib/display';
import { HeaderActionButton } from '../components/HeaderActionButton';

const pageSize = 50;

export function ActivityActions({
  uploading,
  exporting = false,
  uploadProgress,
  onClear,
  onOpenDiagnosticDialog,
  onUploadLogs,
  onExportLogs,
  onCancelUploadLogs,
}: {
  uploading: boolean;
  exporting?: boolean;
  uploadProgress: TerminalLogUploadProgress | null;
  onClear: () => void;
  onOpenDiagnosticDialog?: (mode: DiagnosticPackageMode) => void;
  onUploadLogs: (range: TerminalLogUploadRange) => Promise<unknown>;
  onExportLogs?: (range: TerminalLogUploadRange) => Promise<unknown>;
  onCancelUploadLogs: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [confirmingPackage, setConfirmingPackage] = useState(false);
  const [packageMode, setPackageMode] = useState<DiagnosticPackageMode>('upload');
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const isWindows = window.motusWindow.platform === 'win32';

  const openPackageDialog = (mode: DiagnosticPackageMode) => {
    setOpen(false);
    if (onOpenDiagnosticDialog) {
      onOpenDiagnosticDialog(mode);
      return;
    }
    setPackageMode(mode);
    setConfirmingPackage(true);
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('blur', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('blur', close);
    };
  }, [open]);

  return (
    <>
      <div className="relative [-webkit-app-region:no-drag]" ref={containerRef}>
        <HeaderActionButton
          aria-controls={open ? menuId : undefined}
          aria-expanded={open}
          aria-haspopup="menu"
          aria-label={t('activity.moreActions')}
          className={cx(open && 'bg-muted text-foreground')}
          onClick={() => setOpen((value) => !value)}
          ref={triggerRef}
          type="button"
        >
          <MoreHorizontal size={18} />
        </HeaderActionButton>
        {open && (
          <div
            className={cx(
              'absolute top-[40px] z-10 w-max max-w-[calc(100vw-24px)] overflow-hidden rounded-[12px] border border-border bg-card p-1.5 shadow-[var(--overlay-shadow)]',
              isWindows ? 'left-0' : 'right-0',
            )}
            id={menuId}
            role="menu"
          >
            <button
              className="flex h-8 w-full items-center gap-2 whitespace-nowrap rounded-[8px] px-2 text-left text-[12px] text-foreground hover:bg-muted"
              onClick={() => openPackageDialog('upload')}
              role="menuitem"
              type="button"
            >
              <CloudUpload size={14} />
              {t('activity.uploadLogs')}
            </button>
            {onExportLogs && (
              <button
                className="flex h-8 w-full items-center gap-2 whitespace-nowrap rounded-[8px] px-2 text-left text-[12px] text-foreground hover:bg-muted"
                onClick={() => openPackageDialog('export')}
                role="menuitem"
                type="button"
              >
                <FileArchive size={14} />
                {t('activity.exportLogs')}
              </button>
            )}
            <button
              className="flex h-8 w-full items-center gap-2 whitespace-nowrap rounded-[8px] px-2 text-left text-[12px] text-danger hover:bg-danger-soft"
              onClick={() => {
                setOpen(false);
                setConfirmingClear(true);
              }}
              role="menuitem"
              type="button"
            >
              <Trash2 size={14} />
              {t('activity.clear')}
            </button>
          </div>
        )}
      </div>
      {!onOpenDiagnosticDialog && (
        <DiagnosticPackageDialog
          open={confirmingPackage}
          mode={packageMode}
          uploading={uploading}
          exporting={exporting}
          uploadProgress={uploadProgress}
          onClose={() => setConfirmingPackage(false)}
          onUploadLogs={onUploadLogs}
          onExportLogs={onExportLogs}
          onCancelUploadLogs={onCancelUploadLogs}
        />
      )}
      <ConfirmDialog
        cancelLabel={t('common.cancel')}
        confirmLabel={t('activity.clear')}
        description={t('activity.clearConfirm')}
        onCancel={() => setConfirmingClear(false)}
        onConfirm={() => {
          onClear();
          setConfirmingClear(false);
        }}
        open={confirmingClear}
        title={t('activity.clear')}
        tone="danger"
      />
    </>
  );
}

export function ActivityPage({
  entries,
  appName,
  plugins,
  agentToolDisplayNames,
  agentToolMeta,
  catalogPlugins,
  developerMode = false,
}: {
  entries: AuditEntry[];
  appName: string;
  plugins?: readonly SeedInstalledPlugin[];
  agentToolDisplayNames?: Readonly<Record<string, SeedLocalizedText>>;
  agentToolMeta?: Readonly<Record<string, SeedAgentToolMeta>>;
  catalogPlugins?: readonly SeedCatalogPlugin[];
  developerMode?: boolean;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<AuditStatusFilter>('all');
  const [category, setCategory] = useState<AuditCategory>('all');
  const [results, setResults] = useState(entries.slice(0, pageSize));
  const [total, setTotal] = useState(entries.length);
  const [nextCursor, setNextCursor] = useState<string>();
  const [loadingMore, setLoadingMore] = useState(false);
  const requestVersion = useRef(0);
  const loadingPage = useRef<number | undefined>(undefined);
  const [dayCounts, setDayCounts] = useState<Record<string, number>>();
  const [refreshing, setRefreshing] = useState(true);
  const statusOptions: Array<{ value: AuditStatusFilter; label: string }> = (['all', 'attention'] as const).map(
    (value) => ({ value, label: t(`activity.filter.${value}`) }),
  );
  const categoryOptions: Array<{ value: AuditCategory; label: string }> = (
    ['all', 'capabilities', 'permissions', 'plugins', 'system'] as const
  ).map((value) => ({ value, label: t(`activity.category.${value}`) }));
  const hasActiveFilters = Boolean(query.trim()) || status !== 'all' || category !== 'all';
  const showFilters = entries.length > 0 || total > 0 || hasActiveFilters;

  useEffect(() => {
    const version = ++requestVersion.current;
    setRefreshing(true);
    setNextCursor(undefined);
    setLoadingMore(false);
    const timer = window.setTimeout(
      () => {
        const bridge = window.motusSeed;
        if (!bridge) {
          const filtered = filterActivityEntries(entries, { category, status, risk: 'all', query });
          setResults(filtered.slice(0, pageSize));
          setTotal(filtered.length);
          setNextCursor(undefined);
          setDayCounts(
            Object.fromEntries(
              groupActivityEntriesByDay(activityHierarchy(filtered).roots).map((group) => [
                group.key,
                group.entries.length,
              ]),
            ),
          );
          setRefreshing(false);
          return;
        }
        void bridge.queryAudit({ category, status, query, limit: pageSize }).then((page) => {
          if (version !== requestVersion.current) return;
          setResults(page.items);
          setTotal(page.total);
          setNextCursor(page.nextCursor);
          setDayCounts(page.dayCounts);
          setRefreshing(false);
        });
      },
      query.trim() ? 250 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      ++requestVersion.current;
    };
  }, [category, entries, query, status]);

  const loadMore = async () => {
    const version = requestVersion.current;
    if (!nextCursor || !window.motusSeed || refreshing || loadingPage.current === version) return;
    loadingPage.current = version;
    setLoadingMore(true);
    try {
      const page = await window.motusSeed.queryAudit({
        category,
        status,
        query,
        cursor: nextCursor,
        limit: pageSize,
      });
      if (version !== requestVersion.current) return;
      setResults((current) => {
        const known = new Set(current.map((entry) => entry.id));
        return [...current, ...page.items.filter((entry) => !known.has(entry.id))];
      });
      setDayCounts(page.dayCounts);
      setTotal(page.total);
      setNextCursor(page.nextCursor);
    } finally {
      if (loadingPage.current === version) loadingPage.current = undefined;
      if (version === requestVersion.current) setLoadingMore(false);
    }
  };

  return (
    <section className="mx-auto flex min-h-full w-full max-w-[840px] flex-col pt-5 seed-full-motion:animate-[rise_.25s_ease_both]">
      {showFilters && (
        <>
          <div className="flex flex-wrap items-center gap-2 pb-3">
            <SearchInput
              className="min-w-[280px] flex-1 gap-2 rounded-[10px] border-border/80 bg-card shadow-none dark:bg-input/25"
              leading={
                <div className="flex shrink-0 items-center">
                  <ListFilter aria-hidden="true" size={14} className="shrink-0 text-muted-foreground" />
                  <Select value={category} onValueChange={(value) => setCategory(value as AuditCategory)}>
                    <SelectTrigger
                      aria-label={t('activity.category.label')}
                      className="h-7 max-w-[150px] gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 text-xs text-muted-foreground shadow-none hover:bg-transparent hover:text-foreground focus-visible:ring-0"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {categoryOptions.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span aria-hidden="true" className="ml-1.5 h-4 w-px shrink-0 bg-border/80" />
                </div>
              }
              clearLabel={t('common.clearSearch')}
              label={t('activity.search')}
              onValueChange={setQuery}
              placeholder={t('activity.searchPlaceholder')}
              value={query}
            />
            <Tabs value={status} onValueChange={(value) => setStatus(value as AuditStatusFilter)}>
              <TabsList
                aria-label={t('activity.status.label')}
                className="rounded-[10px] border-border/80 bg-card shadow-none dark:bg-input/25"
              >
                {statusOptions.map((option) => (
                  <TabsTrigger key={option.value} value={option.value} className="rounded-[7px]">
                    {option.label}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
        </>
      )}

      {!entries.length && total === 0 && !hasActiveFilters ? (
        <EmptyState
          className="flex-1 border-0 bg-transparent"
          title={t('activity.empty')}
          description={t('activity.emptyDescription', { appName })}
        />
      ) : !results.length ? (
        <div className="grid min-h-[220px] flex-1 place-items-center px-6 py-10 text-center">
          <div>
            <strong className="block text-[14px] font-medium text-foreground">{t('activity.noResults')}</strong>
            <button
              className="mt-2 text-[12px] text-muted-foreground underline underline-offset-4 hover:text-foreground"
              onClick={() => {
                setQuery('');
                setStatus('all');
                setCategory('all');
              }}
              type="button"
            >
              {t('activity.resetFilters')}
            </button>
          </div>
        </div>
      ) : (
        <>
          <ActivityList
            entries={results}
            dayCounts={dayCounts}
            plugins={plugins}
            agentToolDisplayNames={agentToolDisplayNames}
            agentToolMeta={agentToolMeta}
            catalogPlugins={catalogPlugins}
            developerMode={developerMode}
          />
          <InfiniteScrollTrigger
            hasMore={!refreshing && Boolean(nextCursor)}
            label={t('common.loadingMore')}
            loading={loadingMore}
            onLoadMore={() => void loadMore()}
          />
        </>
      )}
    </section>
  );
}

import { Check, CloudUpload, Copy, FileArchive, ListFilter, MoreHorizontal, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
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
import { InfiniteScrollTrigger } from '../components/InfiniteScrollTrigger';
import {
  Button,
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

function defaultUploadRange(): TerminalLogUploadRange {
  return { days: 1 };
}

function formatBytes(value: number) {
  if (value < 1_024) return `${value} B`;
  if (value < 1_048_576) return `${(value / 1_024).toFixed(1)} KB`;
  return `${(value / 1_048_576).toFixed(1)} MB`;
}

export function ActivityActions({
  uploading,
  exporting = false,
  uploadProgress,
  onClear,
  onUploadLogs,
  onExportLogs,
  onCancelUploadLogs,
}: {
  uploading: boolean;
  exporting?: boolean;
  uploadProgress: TerminalLogUploadProgress | null;
  onClear: () => void;
  onUploadLogs: (range: TerminalLogUploadRange) => Promise<unknown>;
  onExportLogs?: (range: TerminalLogUploadRange) => Promise<unknown>;
  onCancelUploadLogs: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [confirmingPackage, setConfirmingPackage] = useState(false);
  const [packageMode, setPackageMode] = useState<'upload' | 'export'>('upload');
  const [uploadRange, setUploadRange] = useState<TerminalLogUploadRange>(defaultUploadRange);
  const [completedUploadId, setCompletedUploadId] = useState<string | null>(null);
  const [copiedUploadId, setCopiedUploadId] = useState(false);
  const [cancellingUpload, setCancellingUpload] = useState(false);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const isWindows = window.motusWindow.platform === 'win32';
  const dialogBusy = packageMode === 'upload' ? uploading : exporting;
  const uploadRangeOptions: Array<{ value: '1' | '3' | '7'; label: string }> = ([1, 3, 7] as const).map((days) => ({
    value: String(days) as '1' | '3' | '7',
    label: t('activity.uploadRangeDays', { count: days }),
  }));

  const handleCopyUploadId = async () => {
    if (!completedUploadId) return;
    try {
      if (typeof window.motusWindow?.copyText === 'function') {
        await window.motusWindow.copyText(completedUploadId);
      } else {
        await navigator.clipboard.writeText(completedUploadId);
      }
      setCopiedUploadId(true);
      setTimeout(() => setCopiedUploadId(false), 1800);
    } catch {
      toast.error(t('common.copyFailed', '复制失败'));
    }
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
              onClick={() => {
                setOpen(false);
                setPackageMode('upload');
                setCompletedUploadId(null);
                setCopiedUploadId(false);
                setUploadRange(defaultUploadRange());
                setConfirmingPackage(true);
              }}
              role="menuitem"
              type="button"
            >
              <CloudUpload size={14} />
              {t('activity.uploadLogs')}
            </button>
            {onExportLogs && (
              <button
                className="flex h-8 w-full items-center gap-2 whitespace-nowrap rounded-[8px] px-2 text-left text-[12px] text-foreground hover:bg-muted"
                onClick={() => {
                  setOpen(false);
                  setPackageMode('export');
                  setCompletedUploadId(null);
                  setCopiedUploadId(false);
                  setUploadRange(defaultUploadRange());
                  setConfirmingPackage(true);
                }}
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
      <ConfirmDialog
        busy={dialogBusy}
        busyActionDisabled={
          packageMode === 'upload' &&
          (cancellingUpload || uploadProgress?.phase === 'completing' || uploadProgress?.phase === 'completed')
        }
        busyActionLabel={
          uploadProgress?.phase === 'completing' || uploadProgress?.phase === 'completed'
            ? t('activity.completingUpload')
            : cancellingUpload
              ? t('activity.cancellingUpload')
              : t('activity.cancelUpload')
        }
        cancelLabel={t('common.cancel')}
        hideCancel={Boolean(completedUploadId)}
        confirmLabel={
          completedUploadId
            ? t('activity.done')
            : packageMode === 'export'
              ? t('activity.exportLogs')
              : t('activity.uploadLogs')
        }
        description={
          completedUploadId
            ? t('activity.uploadCompletedDescription')
            : packageMode === 'export'
              ? t('activity.exportLogsDescription')
              : t('activity.uploadLogsDescription')
        }
        onCancel={() => {
          setCompletedUploadId(null);
          setConfirmingPackage(false);
        }}
        onBusyAction={
          packageMode === 'upload'
            ? () => {
                setCancellingUpload(true);
                void onCancelUploadLogs().then((cancelled) => {
                  if (!cancelled) setCancellingUpload(false);
                });
              }
            : undefined
        }
        onConfirm={() => {
          if (completedUploadId) {
            setCompletedUploadId(null);
            setConfirmingPackage(false);
            return;
          }
          if (packageMode === 'export' && onExportLogs) {
            void onExportLogs(uploadRange).finally(() => {
              setConfirmingPackage(false);
            });
            return;
          }
          void onUploadLogs(uploadRange)
            .then((result) => {
              const uploadId =
                result && typeof result === 'object' && typeof (result as { uploadId?: unknown }).uploadId === 'string'
                  ? (result as { uploadId: string }).uploadId
                  : null;
              if (uploadId) {
                setCompletedUploadId(uploadId);
              } else {
                setConfirmingPackage(false);
              }
            })
            .catch(() => {
              setConfirmingPackage(false);
            })
            .finally(() => {
              setCancellingUpload(false);
            });
        }}
        open={confirmingPackage}
        title={
          completedUploadId
            ? t('activity.uploadCompletedTitle')
            : packageMode === 'export'
              ? t('activity.exportLogsTitle')
              : t('activity.uploadLogsTitle')
        }
        icon={
          <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-muted text-foreground">
            {completedUploadId ? (
              <Check size={17} strokeWidth={1.8} />
            ) : (
              <FileArchive size={17} strokeWidth={1.8} />
            )}
          </span>
        }
      >
        {completedUploadId ? (
          <div className="space-y-1.5">
            <div className="text-[11px] text-muted-foreground">{t('activity.uploadIdLabel')}</div>
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1 truncate font-mono text-[12px] font-medium text-foreground select-all">
                {completedUploadId}
              </div>
              <Button className="shrink-0" type="button" variant="outline" size="sm" onClick={() => void handleCopyUploadId()}>
                {copiedUploadId ? <Check size={13} /> : <Copy size={13} />}
                <span>{copiedUploadId ? t('activity.uploadIdCopied') : t('activity.copyUploadId')}</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-3">
            <div className="flex items-center justify-between gap-4">
              <span className="text-muted-foreground">{t('activity.uploadRange')}</span>
              <Select
                disabled={dialogBusy}
                value={String(uploadRange.days) as '1' | '3' | '7'}
                onValueChange={(days) => setUploadRange((prev) => ({ ...prev, days: Number(days) as 1 | 3 | 7 }))}
              >
                <SelectTrigger size="sm" aria-label={t('activity.uploadRange')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {uploadRangeOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {packageMode === 'upload' && uploading && (
              <div aria-live="polite" className="grid gap-1.5">
                <div className="flex items-center justify-between text-muted-foreground">
                  <span>
                    {t(`activity.uploadPhase.${uploadProgress?.phase || 'preparing'}`)}
                    {uploadProgress?.total
                      ? ` · ${formatBytes(uploadProgress.transferred)} / ${formatBytes(uploadProgress.total)}`
                      : ''}
                  </span>
                  <span className="tabular-nums text-foreground">{uploadProgress?.percent ?? 0}%</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-border/70">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
                    style={{ width: `${uploadProgress?.percent ?? 0}%` }}
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </ConfirmDialog>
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

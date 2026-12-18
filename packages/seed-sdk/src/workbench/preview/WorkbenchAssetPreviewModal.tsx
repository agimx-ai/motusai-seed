import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Download, Info, Loader2, X } from 'lucide-react';
import type {
  PreviewAssetAction,
  PreviewAssetBadge,
  PreviewAssetBadgeTone,
  PreviewAssetMetaItem,
  PreviewAssetWireItem,
} from '../contracts.js';
import {
  AssetPreviewCanvas,
  FormatFileIcon,
  PreviewFormatControls,
  usePreviewControllerState,
} from './AssetPreviewCanvas.js';
import {
  detectPreviewFormat,
  formatFileSize,
  formatFriendlyFileType,
  triggerBlobDownload,
} from './detect.js';

export type WorkbenchPreviewSession = {
  sessionId: string;
  items: PreviewAssetWireItem[];
  initialIndex?: number;
  title?: string;
  subtitle?: string;
  badges?: PreviewAssetBadge[];
  metadata?: PreviewAssetMetaItem[];
  allowDownload?: boolean;
  watermark?: string;
  initialPage?: number;
  initialSheet?: string;
  actions?: PreviewAssetAction[];
  hasActionHandler?: boolean;
  controlledIndex?: number;
};

export type ResolvedPreviewAsset = {
  data: ArrayBuffer;
  mimeType: string;
  filename: string;
  size: number;
};

export type WorkbenchAssetPreviewModalProps = {
  open: boolean;
  session: WorkbenchPreviewSession | null;
  resolveAsset: (item: PreviewAssetWireItem, signal: AbortSignal) => Promise<ResolvedPreviewAsset>;
  onClose: () => void;
  onIndexChange?: (index: number) => void;
  onInvokeAction?: (actionId: string, index: number) => Promise<void>;
  cMapUrl?: string;
  locale?: string;
};

function badgeToneClass(tone?: PreviewAssetBadgeTone): string {
  switch (tone) {
    case 'info':
      return 'bg-sky-500/12 text-sky-700 border-sky-500/25 dark:text-sky-300';
    case 'success':
      return 'bg-emerald-500/12 text-emerald-700 border-emerald-500/25 dark:text-emerald-300';
    case 'warning':
      return 'bg-amber-500/12 text-amber-700 border-amber-500/25 dark:text-amber-300';
    case 'danger':
      return 'bg-rose-500/12 text-rose-700 border-rose-500/25 dark:text-rose-300';
    default:
      return 'bg-muted text-muted-foreground border-border';
  }
}

function actionVariantClass(variant?: PreviewAssetAction['variant']): string {
  switch (variant) {
    case 'primary':
      return 'bg-primary text-primary-foreground border-transparent hover:opacity-90';
    case 'destructive':
      return 'bg-destructive text-destructive-foreground border-transparent hover:opacity-90';
    default:
      return 'border-border/75 bg-background text-foreground hover:bg-muted/70';
  }
}

function fallbackItemName(item: PreviewAssetWireItem, idx: number): string {
  if (item.filename) return item.filename;
  if (item.title) return item.title;
  if (item.kind === 'file') return `file-${item.fileId}`;
  if (item.kind === 'blob') return item.filename || `attachment-${idx + 1}`;
  return item.field || `attachment-${idx + 1}`;
}

export function WorkbenchAssetPreviewModal({
  open,
  session,
  resolveAsset,
  onClose,
  onIndexChange,
  onInvokeAction,
  cMapUrl,
  locale,
}: WorkbenchAssetPreviewModalProps) {
  const isZh = (locale ?? 'zh-CN').toLowerCase().startsWith('zh');
  const items = session?.items ?? [];
  const total = items.length;

  const clampIndex = useCallback(
    (raw?: number) => {
      if (total <= 0) return 0;
      const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : 0;
      return Math.max(0, Math.min(total - 1, n));
    },
    [total],
  );

  const [index, setIndex] = useState(() => clampIndex(session?.initialIndex));
  const [infoOpen, setInfoOpen] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolved, setResolved] = useState<ResolvedPreviewAsset | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  const cacheRef = useRef<Map<number, ResolvedPreviewAsset>>(new Map());
  const resolveAssetRef = useRef(resolveAsset);
  resolveAssetRef.current = resolveAsset;
  const onIndexChangeRef = useRef(onIndexChange);
  onIndexChangeRef.current = onIndexChange;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Reset modal state on new session
  useEffect(() => {
    if (!session) {
      cacheRef.current.clear();
      setResolved(null);
      setError(null);
      setLoading(false);
      setInfoOpen(false);
      setBusyActionId(null);
      return;
    }
    cacheRef.current.clear();
    setIndex(clampIndex(session.initialIndex));
    setInfoOpen(false);
    setBusyActionId(null);
  }, [session?.sessionId, clampIndex, session?.initialIndex]);

  // Honor external index changes (e.g., handle.setIndex(...))
  useEffect(() => {
    if (typeof session?.controlledIndex === 'number') {
      setIndex(clampIndex(session.controlledIndex));
    }
  }, [session?.controlledIndex, clampIndex]);

  const activeItem = items[index] ?? null;

  const activeTitle =
    activeItem?.title ?? session?.title ?? resolved?.filename ?? (activeItem ? fallbackItemName(activeItem, index) : '');
  const activeSubtitle = activeItem?.subtitle ?? session?.subtitle;
  const activeBadges = activeItem?.badges ?? session?.badges ?? [];
  const activeMetadata = activeItem?.metadata ?? session?.metadata ?? [];
  const activeAllowDownload = activeItem?.allowDownload ?? session?.allowDownload ?? true;
  const activeWatermark = activeItem?.watermark ?? session?.watermark;
  const activeInitialPage = activeItem?.initialPage ?? session?.initialPage;
  const activeInitialSheet = activeItem?.initialSheet ?? session?.initialSheet;
  const activeActions = activeItem?.actions ?? session?.actions ?? [];

  const activeFilename =
    resolved?.filename ?? (activeItem ? fallbackItemName(activeItem, index) : 'attachment');
  const activeMimeType = resolved?.mimeType ?? activeItem?.mimeType ?? '';
  const activeFormat = detectPreviewFormat(activeMimeType, activeFilename);

  const controller = usePreviewControllerState(activeFormat, activeInitialPage);

  useEffect(() => {
    controller.resetForItem(activeInitialPage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.sessionId, index, activeInitialPage]);

  // Fetch bytes for active item with session cache
  useEffect(() => {
    if (!open || !session || !activeItem) return;

    const cached = cacheRef.current.get(index);
    if (cached && reloadTick === 0) {
      setResolved(cached);
      setError(null);
      setLoading(false);
      return;
    }

    const ac = new AbortController();
    setLoading(true);
    setError(null);
    setResolved(null);

    void (async () => {
      try {
        const asset = await resolveAssetRef.current(activeItem, ac.signal);
        if (ac.signal.aborted) return;
        cacheRef.current.set(index, asset);
        setResolved(asset);
        setLoading(false);
      } catch (cause) {
        if (ac.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      }
    })();

    return () => ac.abort();
  }, [open, session, activeItem, index, reloadTick]);

  const navigateTo = useCallback(
    (next: number) => {
      const clamped = clampIndex(next);
      if (clamped === index) return;
      setReloadTick(0);
      setIndex(clamped);
      onIndexChangeRef.current?.(clamped);
    },
    [clampIndex, index],
  );

  // Keyboard shortcuts
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (isEditing) return;

      if (e.key === 'ArrowLeft' && total > 1 && index > 0) {
        e.preventDefault();
        navigateTo(index - 1);
      } else if (e.key === 'ArrowRight' && total > 1 && index < total - 1) {
        e.preventDefault();
        navigateTo(index + 1);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        controller.zoomIn();
      } else if (e.key === '-') {
        e.preventDefault();
        controller.zoomOut();
      } else if (e.key === '0') {
        e.preventDefault();
        controller.resetZoom();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [open, total, index, navigateTo, controller]);

  type DisplayMetaItem = PreviewAssetMetaItem & { tooltip?: string };

  const resolvedMetadata = useMemo<DisplayMetaItem[]>(() => {
    const base: DisplayMetaItem[] = [];
    if (resolved) {
      base.push({ label: isZh ? '文件名' : 'File Name', value: resolved.filename });
      base.push({ label: isZh ? '大小' : 'Size', value: formatFileSize(resolved.size) });
      const friendlyType = formatFriendlyFileType(resolved.mimeType, resolved.filename, locale);
      if (friendlyType) {
        base.push({
          label: isZh ? '格式' : 'Format',
          value: friendlyType,
          tooltip: resolved.mimeType || undefined,
        });
      }
    }
    return [...base, ...activeMetadata];
  }, [resolved, activeMetadata, isZh, locale]);

  const orderedActions = useMemo(() => {
    if (activeActions.length <= 1) return activeActions;
    const secondary = activeActions.filter((act) => act.variant !== 'primary');
    const primary = activeActions.filter((act) => act.variant === 'primary');
    return [...secondary, ...primary];
  }, [activeActions]);

  if (!open || !session) return null;

  const showFilenameInSubtitle = Boolean(resolved && resolved.filename.trim() !== activeTitle.trim());
  const showSpreadsheetInlineControls = activeFormat === 'spreadsheet';
  const showFloatingViewerControls = Boolean(
    !loading && !error && resolved && (activeFormat === 'pdf' || activeFormat === 'image' || activeFormat === 'docx'),
  );
  const showFooter = total > 1 || orderedActions.length > 0;

  const handleActionClick = async (actionId: string) => {
    if (!onInvokeAction || busyActionId) return;
    setBusyActionId(actionId);
    try {
      await onInvokeAction(actionId, index);
    } finally {
      setBusyActionId(null);
    }
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeTitle || (isZh ? '附件预览' : 'Attachment Preview')}
      data-slot="workbench-asset-preview-modal"
      className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/55 p-3 backdrop-blur-[6px] sm:p-5 dark:bg-black/70"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="flex h-[min(90vh,880px)] w-[min(95vw,1320px)] flex-col overflow-hidden rounded-[18px] border border-border/50 bg-card text-foreground shadow-2xl"
        style={{ width: 'min(95vw, 1320px)', height: 'min(90vh, 880px)' }}
      >
        {/* Top Toolbar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 bg-card px-4 py-2.5">
          {/* Left: File identity, title, badges, item index */}
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted/80">
              <FormatFileIcon format={activeFormat} className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate text-sm font-semibold leading-[18px] tracking-[-0.15px] text-foreground">
                  {activeTitle}
                </h2>
                {total > 1 && (
                  <span className="shrink-0 rounded-full bg-muted/80 px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {index + 1} / {total}
                  </span>
                )}
                {activeBadges.slice(0, 4).map((b, i) => (
                  <span
                    key={i}
                    className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${badgeToneClass(b.tone)}`}
                  >
                    {b.label}
                  </span>
                ))}
              </div>
              {(activeSubtitle || resolved) && (
                <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] leading-[15px] text-muted-foreground">
                  {activeSubtitle && <span className="truncate">{activeSubtitle}</span>}
                  {activeSubtitle && resolved && <span>·</span>}
                  {resolved && (
                    <span className="shrink-0">
                      {showFilenameInSubtitle
                        ? `${resolved.filename} (${formatFileSize(resolved.size)})`
                        : formatFileSize(resolved.size)}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Right: Inline spreadsheet filter (if active) + Window tools */}
          <div className="flex shrink-0 items-center gap-1.5">
            {showSpreadsheetInlineControls && (
              <>
                <PreviewFormatControls controller={controller} locale={locale} variant="inline" />
                <span aria-hidden="true" className="mx-0.5 hidden h-4 w-px bg-border/60 sm:block" />
              </>
            )}

            {activeAllowDownload && resolved && (
              <button
                type="button"
                onClick={() => triggerBlobDownload(resolved.data, resolved.filename, resolved.mimeType)}
                title={isZh ? '下载附件' : 'Download'}
                aria-label={isZh ? '下载附件' : 'Download'}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{isZh ? '下载' : 'Download'}</span>
              </button>
            )}

            {(resolvedMetadata.length > 0 || activeMetadata.length > 0) && (
              <button
                type="button"
                onClick={() => setInfoOpen((prev) => !prev)}
                title={isZh ? '附件信息' : 'Details'}
                aria-label={isZh ? '附件信息' : 'Details'}
                aria-pressed={infoOpen}
                className={`grid size-7 cursor-pointer place-items-center rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 ${
                  infoOpen
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Info className="h-4 w-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              title={isZh ? '关闭 (Esc)' : 'Close (Esc)'}
              aria-label={isZh ? '关闭' : 'Close'}
              className="-mr-1 grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Main Viewport + Optional Metadata Panel */}
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
            <AssetPreviewCanvas
              data={resolved?.data ?? null}
              mimeType={activeMimeType}
              filename={activeFilename}
              size={resolved?.size ?? 0}
              loading={loading}
              error={error}
              onRetry={() => setReloadTick((n) => n + 1)}
              allowDownload={activeAllowDownload}
              watermark={activeWatermark}
              initialPage={activeInitialPage}
              initialSheet={activeInitialSheet}
              cMapUrl={cMapUrl}
              locale={locale}
              controller={controller}
            />

            {showFloatingViewerControls && (
              <div
                data-slot="preview-floating-controls"
                className="pointer-events-none absolute inset-x-0 bottom-4 z-20 flex justify-center px-4"
              >
                <div className="pointer-events-auto inline-flex items-center gap-0.5 rounded-full border border-border/80 bg-card/95 p-1 text-xs shadow-[0_1px_2px_rgba(0,0,0,0.04),0_2px_6px_-1px_rgba(0,0,0,0.06)] backdrop-blur-md dark:border-white/[0.12] dark:bg-card/90 dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]">
                  <PreviewFormatControls controller={controller} locale={locale} variant="floating" />
                </div>
              </div>
            )}

            {total > 1 && index > 0 && (
              <button
                type="button"
                onClick={() => navigateTo(index - 1)}
                aria-label={isZh ? '上一个附件' : 'Previous file'}
                className="absolute left-3 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card/95 text-foreground opacity-85 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_2px_6px_-1px_rgba(0,0,0,0.06)] backdrop-blur-sm transition-all hover:bg-card hover:opacity-100 dark:border-white/[0.12] dark:bg-card/90 dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}

            {total > 1 && index < total - 1 && (
              <button
                type="button"
                onClick={() => navigateTo(index + 1)}
                aria-label={isZh ? '下一个附件' : 'Next file'}
                className="absolute right-3 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card/95 text-foreground opacity-85 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_2px_6px_-1px_rgba(0,0,0,0.06)] backdrop-blur-sm transition-all hover:bg-card hover:opacity-100 dark:border-white/[0.12] dark:bg-card/90 dark:shadow-[0_2px_8px_rgba(0,0,0,0.35)]"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            )}
          </div>

          {infoOpen && resolvedMetadata.length > 0 && (
            <aside
              data-slot="preview-metadata-panel"
              className="w-72 shrink-0 overflow-y-auto border-l border-border/50 bg-card px-4 py-4"
            >
              <div className="mb-2 px-1 text-[11px] font-medium text-muted-foreground">
                {isZh ? '附件详细信息' : 'Attachment Details'}
              </div>
              <dl className="divide-y divide-border/50 overflow-hidden rounded-[12px] border border-border/60 bg-muted/40 dark:bg-white/[0.035]">
                {resolvedMetadata.map((entry, idx) => (
                  <div key={idx} className="space-y-0.5 px-3.5 py-2.5 text-xs">
                    <dt className="text-[11px] text-muted-foreground">{entry.label}</dt>
                    <dd title={entry.tooltip} className="break-words font-medium text-foreground">
                      {entry.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </aside>
          )}
        </div>

        {/* Bottom strip: multi-item switcher (left) + business actions (right) */}
        {showFooter && (
          <footer className="flex shrink-0 items-center justify-between gap-3 bg-card px-4 py-2">
            <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {total > 1 &&
                items.map((item, idx) => {
                  const active = idx === index;
                  const name = item.title ?? item.filename ?? fallbackItemName(item, idx);
                  const fmt = detectPreviewFormat(item.mimeType, item.filename ?? name);
                  return (
                    <button
                      key={item.id ?? `${idx}-${name}`}
                      type="button"
                      onClick={() => navigateTo(idx)}
                      className={`inline-flex h-7 max-w-[200px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[8px] px-2.5 text-xs transition-colors ${
                        active
                          ? 'bg-muted font-medium text-foreground'
                          : 'bg-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                      }`}
                    >
                      <FormatFileIcon format={fmt} className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{name}</span>
                    </button>
                  );
                })}
            </div>

            {orderedActions.length > 0 && (
              <div className="flex shrink-0 items-center gap-2">
                {orderedActions.map((act) => {
                  const busy = busyActionId === act.id;
                  return (
                    <button
                      key={act.id}
                      type="button"
                      disabled={Boolean(act.disabled) || Boolean(busyActionId)}
                      onClick={() => void handleActionClick(act.id)}
                      className={`inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[8px] border px-3 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 ${actionVariantClass(act.variant)}`}
                    >
                      {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      <span>{act.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </footer>
        )}
      </div>
    </div>
  );

  if (typeof document === 'undefined' || !document.body) {
    return modalContent;
  }
  return createPortal(modalContent, document.body);
}

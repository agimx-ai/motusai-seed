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
      return 'bg-background text-foreground border-border hover:bg-accent';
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

  if (!open || !session) return null;

  const showFilenameInSubtitle = Boolean(resolved && resolved.filename.trim() !== activeTitle.trim());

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
        className="flex h-[min(90vh,880px)] w-[min(95vw,1320px)] flex-col overflow-hidden rounded-2xl border border-border/80 bg-background text-foreground shadow-2xl"
        style={{ width: 'min(95vw, 1320px)', height: 'min(90vh, 880px)' }}
      >
        {/* Top Toolbar */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card/85 px-4 py-2.5">
          {/* Left: File identity, title, badges, item index */}
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/70 bg-muted/50">
              <FormatFileIcon format={activeFormat} className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate text-sm font-semibold text-foreground">{activeTitle}</h2>
                {total > 1 && (
                  <span className="shrink-0 rounded-full border border-border bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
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
                <div className="flex items-center gap-2 truncate text-[11px] text-muted-foreground">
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

          {/* Center: Format controls */}
          <div className="flex items-center gap-2">
            <PreviewFormatControls controller={controller} locale={locale} />
          </div>

          {/* Right: Business Actions, Metadata toggle, Download, Close */}
          <div className="flex shrink-0 items-center gap-1.5">
            {activeActions.map((act) => {
              const busy = busyActionId === act.id;
              return (
                <button
                  key={act.id}
                  type="button"
                  disabled={Boolean(act.disabled) || Boolean(busyActionId)}
                  onClick={() => void handleActionClick(act.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 ${actionVariantClass(act.variant)}`}
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{act.label}</span>
                </button>
              );
            })}

            {(resolvedMetadata.length > 0 || activeMetadata.length > 0) && (
              <button
                type="button"
                onClick={() => setInfoOpen((prev) => !prev)}
                title={isZh ? '附件信息' : 'Details'}
                aria-label={isZh ? '附件信息' : 'Details'}
                aria-pressed={infoOpen}
                className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                  infoOpen
                    ? 'border-border bg-accent text-foreground'
                    : 'border-border/80 bg-background text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                <Info className="h-4 w-4" />
              </button>
            )}

            {activeAllowDownload && resolved && (
              <button
                type="button"
                onClick={() => triggerBlobDownload(resolved.data, resolved.filename, resolved.mimeType)}
                title={isZh ? '下载附件' : 'Download'}
                aria-label={isZh ? '下载附件' : 'Download'}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border/80 bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">{isZh ? '下载' : 'Download'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              title={isZh ? '关闭 (Esc)' : 'Close (Esc)'}
              aria-label={isZh ? '关闭' : 'Close'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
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

            {total > 1 && (
              <>
                <button
                  type="button"
                  disabled={index <= 0}
                  onClick={() => navigateTo(index - 1)}
                  aria-label={isZh ? '上一个附件' : 'Previous file'}
                  className="absolute left-2 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-border/80 bg-background/90 text-foreground opacity-75 shadow-md backdrop-blur-sm transition-all hover:bg-background hover:opacity-100 disabled:pointer-events-none disabled:opacity-25"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  disabled={index >= total - 1}
                  onClick={() => navigateTo(index + 1)}
                  aria-label={isZh ? '下一个附件' : 'Next file'}
                  className="absolute right-2 top-1/2 z-20 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-border/80 bg-background/90 text-foreground opacity-75 shadow-md backdrop-blur-sm transition-all hover:bg-background hover:opacity-100 disabled:pointer-events-none disabled:opacity-25"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </>
            )}
          </div>

          {infoOpen && resolvedMetadata.length > 0 && (
            <aside
              data-slot="preview-metadata-panel"
              className="w-72 shrink-0 overflow-y-auto border-l border-border bg-card/65 p-4"
            >
              <div className="mb-3 text-xs font-semibold text-foreground">
                {isZh ? '附件详细信息' : 'Attachment Details'}
              </div>
              <dl className="space-y-3 text-xs">
                {resolvedMetadata.map((entry, idx) => (
                  <div key={idx} className="space-y-0.5">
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

        {/* Bottom multi-item strip */}
        {total > 1 && (
          <footer className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-t border-border bg-card/75 px-4 py-2">
            {items.map((item, idx) => {
              const active = idx === index;
              const name = item.title ?? item.filename ?? fallbackItemName(item, idx);
              const fmt = detectPreviewFormat(item.mimeType, item.filename ?? name);
              return (
                <button
                  key={item.id ?? `${idx}-${name}`}
                  type="button"
                  onClick={() => navigateTo(idx)}
                  className={`inline-flex max-w-[200px] shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                    active
                      ? 'border-primary/40 bg-primary/10 font-medium text-foreground'
                      : 'border-border/70 bg-background text-muted-foreground hover:bg-accent hover:text-foreground'
                  }`}
                >
                  <FormatFileIcon format={fmt} className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{name}</span>
                </button>
              );
            })}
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

import { History, Loader2, RefreshCw, RotateCcw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkbenchGitCommit } from '@motus-ai/workbench-sdk/contracts';
import { useSeedI18n } from '../../i18n';
import type { WorkbenchPopoverAnchor } from './workbench-sidebar-store';

const POPOVER_WIDTH = 380;

/**
 * Formats a git commit timestamp stored as either Unix seconds or milliseconds.
 */
export function formatCommitTimestamp(rawTimestamp: number, locale: string, now: Date = new Date()): string {
  if (!Number.isFinite(rawTimestamp) || rawTimestamp <= 0) return '—';
  // Git log callers have historically emitted either seconds (1e9) or milliseconds (1e12+).
  const ms = rawTimestamp < 1e12 ? rawTimestamp * 1000 : rawTimestamp;
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '—';

  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleString(locale, {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

type WorkbenchHistoryPopoverProps = {
  open: boolean;
  anchor?: WorkbenchPopoverAnchor | null;
  loading: boolean;
  commits: WorkbenchGitCommit[];
  restoreDataMap: Record<string, boolean>;
  revertingOid: string | null;
  onClose: () => void;
  onRefresh: () => void;
  onToggleRestoreData: (oid: string, checked: boolean) => void;
  onRollback: (oid: string) => void;
};

/**
 * Anchored floating popover showing Git commit history and lossless rollback controls.
 */
export function WorkbenchHistoryPopover({
  open,
  anchor,
  loading,
  commits,
  restoreDataMap,
  revertingOid,
  onClose,
  onRefresh,
  onToggleRestoreData,
  onRollback,
}: WorkbenchHistoryPopoverProps) {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const [viewportWidth, setViewportWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1200,
  );

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const handleResize = () => setViewportWidth(window.innerWidth);
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [open]);

  if (!open) return null;

  const activeWidth = Math.min(POPOVER_WIDTH, Math.max(280, viewportWidth - 24));
  const topPx = anchor ? Math.round(anchor.bottom + 10) : 54;
  const desiredLeft = anchor
    ? Math.round(anchor.left + anchor.width / 2 - activeWidth + 32)
    : viewportWidth - activeWidth - 16;
  const leftPx = Math.max(12, Math.min(viewportWidth - activeWidth - 12, desiredLeft));
  const caretLeftPx = anchor
    ? Math.max(20, Math.min(activeWidth - 24, Math.round(anchor.left + anchor.width / 2 - leftPx)))
    : activeWidth - 40;

  return (
    <>
      {/* Transparent click-outside layer matching WorkbenchCloudModal */}
      <div className="fixed inset-0 z-40" onClick={onClose} aria-hidden="true" />

      <div
        role="dialog"
        aria-label={t('workbench.historyDrawer.title')}
        style={{ top: topPx, left: leftPx, width: activeWidth }}
        className="fixed z-50 rounded-[14px] border border-border bg-muted/95 text-foreground shadow-[var(--overlay-shadow)] backdrop-blur-xl dark:bg-card/98"
      >
        <span
          aria-hidden="true"
          style={{ left: caretLeftPx - 6 }}
          className="pointer-events-none absolute -top-[6px] h-3 w-3 rotate-45 rounded-[2px] border-t border-l border-border bg-muted/95 dark:bg-card/98"
        />

        <div className="flex items-center justify-between border-b border-border/70 px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <History size={14} className="shrink-0 text-muted-foreground" />
            <span className="truncate text-[13px] font-semibold text-foreground">
              {t('workbench.historyDrawer.title')}
            </span>
            {commits.length > 0 && (
              <span className="shrink-0 rounded-full bg-secondary px-1.5 text-[10px] font-medium text-secondary-foreground">
                {commits.length}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="rounded-md p-1 text-muted-foreground hover:bg-background/80 hover:text-foreground disabled:opacity-50"
              aria-label={t('workbench.historyDrawer.refresh')}
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-muted-foreground hover:bg-background/80 hover:text-foreground"
              aria-label={t('workbench.historyDrawer.close')}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="max-h-[min(520px,calc(100vh-88px))] space-y-2 overflow-y-auto p-3 text-xs">
          {loading && commits.length === 0 ? (
            <div className="flex items-center justify-center gap-2 rounded-[12px] border border-border/60 bg-card p-5 text-muted-foreground">
              <Loader2 size={14} className="animate-spin" />
              <span>{t('workbench.loading')}</span>
            </div>
          ) : !loading && commits.length === 0 ? (
            <div className="rounded-[12px] border border-border/60 bg-card p-5 text-center text-muted-foreground">
              <History size={18} className="mx-auto text-muted-foreground" />
              <p className="mt-1.5 text-[11px]">{t('workbench.historyDrawer.empty')}</p>
            </div>
          ) : (
            commits.map((commit, index) => (
              <div
                key={commit.oid}
                className="rounded-[12px] border border-border/60 bg-card p-3 transition-colors hover:border-border"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="line-clamp-2 min-w-0 text-[12.5px] font-medium leading-snug text-foreground">
                    {commit.message.split('\n')[0]}
                  </div>
                  {(index === 0 || commit.hasSchemaBackup) && (
                    <div className="flex shrink-0 items-center gap-1">
                      {index === 0 && (
                        <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-secondary-foreground">
                          {t('workbench.historyDrawer.currentBadge')}
                        </span>
                      )}
                      {commit.hasSchemaBackup && (
                        <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                          {t('workbench.historyDrawer.schemaBackupBadge')}
                        </span>
                      )}
                    </div>
                  )}
                </div>

                {commit.hasSchemaBackup && (
                  <label className="mt-2 flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(restoreDataMap[commit.oid])}
                      onChange={(e) => onToggleRestoreData(commit.oid, e.target.checked)}
                    />
                    <span>{t('workbench.historyDrawer.restoreDataLabel')}</span>
                  </label>
                )}

                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="shrink-0 rounded bg-muted/80 px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground">
                      {commit.oid.slice(0, 7)}
                    </span>
                    <span className="truncate text-[11px] tabular-nums text-muted-foreground">
                      {formatCommitTimestamp(commit.timestamp, locale)}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={revertingOid === commit.oid}
                    onClick={() => onRollback(commit.oid)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                  >
                    <RotateCcw size={11} />
                    <span>
                      {revertingOid === commit.oid
                        ? t('workbench.historyDrawer.rollingBack')
                        : t('workbench.historyDrawer.rollback')}
                    </span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </>
  );
}

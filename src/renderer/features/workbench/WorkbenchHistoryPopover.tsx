import { History, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WorkbenchGitCommit } from '@motus-ai/seed-sdk/workbench/contracts';
import { LiquidGlassPopover, LiquidGlassSection } from '../../components/LiquidGlass';
import { useSeedI18n } from '../../i18n';
import type { WorkbenchPopoverAnchor } from './workbench-sidebar-store';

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
 * Anchored Liquid Glass floating popover showing Git commit history and lossless rollback controls.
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

  return (
    <LiquidGlassPopover
      open={open}
      anchor={anchor}
      width={384}
      onClose={onClose}
      ariaLabel={t('workbench.historyDrawer.title')}
      headerLeft={
        <>
          <History size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
            {t('workbench.historyDrawer.title')}
          </span>
          {commits.length > 0 && (
            <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground dark:bg-white/[0.1]">
              {commits.length}
            </span>
          )}
        </>
      }
      headerRight={
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.08]"
          aria-label={t('workbench.historyDrawer.refresh')}
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
        </button>
      }
      bodyClassName="p-0"
    >
      <div className="max-h-[min(520px,calc(100vh-88px))] space-y-2 overflow-y-auto p-3 text-xs">
        {loading && commits.length === 0 ? (
          <LiquidGlassSection className="flex items-center justify-center gap-2 py-6 text-muted-foreground">
            <Loader2 size={14} className="animate-spin" />
            <span>{t('workbench.loading')}</span>
          </LiquidGlassSection>
        ) : !loading && commits.length === 0 ? (
          <LiquidGlassSection className="py-6 text-center text-muted-foreground">
            <History size={18} className="mx-auto text-muted-foreground" />
            <p className="mt-1.5 text-[11px]">{t('workbench.historyDrawer.empty')}</p>
          </LiquidGlassSection>
        ) : (
          commits.map((commit, index) => (
            <LiquidGlassSection
              key={commit.oid}
              padded={false}
              className="p-3 transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.09]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="line-clamp-2 min-w-0 text-[12.5px] font-medium leading-snug text-foreground">
                  {commit.message.split('\n')[0]}
                </div>
                {(index === 0 || commit.hasSchemaBackup) && (
                  <div className="flex shrink-0 items-center gap-1">
                    {index === 0 && (
                      <span className="rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-foreground dark:bg-white/[0.12]">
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
                  <span className="shrink-0 rounded bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10.5px] text-muted-foreground dark:bg-white/[0.08]">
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
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-black/[0.08] bg-black/[0.03] px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-black/[0.06] disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.06] dark:hover:bg-white/[0.12]"
                >
                  <RotateCcw size={11} />
                  <span>
                    {revertingOid === commit.oid
                      ? t('workbench.historyDrawer.rollingBack')
                      : t('workbench.historyDrawer.rollback')}
                  </span>
                </button>
              </div>
            </LiquidGlassSection>
          ))
        )}
      </div>
    </LiquidGlassPopover>
  );
}

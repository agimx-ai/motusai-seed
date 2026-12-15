import { ExternalLink, RefreshCw, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
} from '@motus-ai/seed-sdk/react';
import type {
  SeedChangelogChangeType,
  SeedChangelogFeed,
  SeedChangelogRelease,
  SeedWhatsNewState,
} from '../../shared/changelog';
import type { SeedLocale } from '../../shared/contracts';

const TYPE_BADGE_CLASS: Record<SeedChangelogChangeType, string> = {
  added: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
  improved: 'bg-sky-500/12 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300',
  fixed: 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300',
  changed: 'bg-violet-500/12 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
};

function shimmerDelay(ms: number): CSSProperties {
  return { '--seed-shimmer-delay': `${ms}ms` } as CSSProperties;
}

function ChangelogSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-5 select-none">
      {[0, 1].map((group) => (
        <div key={group} className="space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="seed-skeleton-shimmer h-4 w-16 rounded-full" style={shimmerDelay(group * 80)} />
            <div className="seed-skeleton-shimmer h-3.5 w-10 rounded-full" style={shimmerDelay(group * 80 + 30)} />
          </div>
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-2.5">
              <div
                className="seed-skeleton-shimmer h-5 w-10 shrink-0 rounded-md"
                style={shimmerDelay(group * 80 + row * 40)}
              />
              <div
                className="seed-skeleton-shimmer h-3.5 flex-1 rounded-full"
                style={shimmerDelay(group * 80 + row * 40 + 20)}
              />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

export function WhatsNewDialog({
  open,
  mode,
  whatsNew,
  currentVersion,
  locale,
  onClose,
  onDismissUpgrade,
  onReadChangelog,
  onOpenUrl,
}: {
  open: boolean;
  mode: 'upgrade' | 'history';
  whatsNew?: SeedWhatsNewState | null;
  currentVersion: string;
  locale: SeedLocale;
  onClose: () => void;
  onDismissUpgrade?: (version: string) => void | Promise<void>;
  onReadChangelog?: () => Promise<SeedChangelogFeed>;
  onOpenUrl: (url?: string) => void | Promise<void>;
}) {
  const { t } = useTranslation();
  const [historyFeed, setHistoryFeed] = useState<SeedChangelogFeed | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);

  const loadHistory = useCallback(async () => {
    if (!onReadChangelog) return;
    setHistoryLoading(true);
    setHistoryError(false);
    try {
      const feed = await onReadChangelog();
      setHistoryFeed(feed);
    } catch {
      setHistoryError(true);
    } finally {
      setHistoryLoading(false);
    }
  }, [onReadChangelog]);

  useEffect(() => {
    if (!open || mode !== 'history') return;
    void loadHistory();
  }, [loadHistory, mode, open]);

  const langKey = locale === 'en-US' ? 'en-US' : 'zh-CN';
  const fallbackLangKey = langKey === 'en-US' ? 'zh-CN' : 'en-US';
  const releases: readonly SeedChangelogRelease[] =
    mode === 'upgrade' ? (whatsNew?.releases ?? []) : (historyFeed?.versions ?? []);
  const fullChangelogUrl =
    mode === 'upgrade'
      ? (whatsNew?.changelogUrl ?? 'https://motusseed.com/changelog')
      : (historyFeed?.changelog_url ?? 'https://motusseed.com/changelog');

  const handleDismiss = () => {
    if (mode === 'upgrade' && whatsNew && onDismissUpgrade) {
      void onDismissUpgrade(whatsNew.currentVersion);
    } else {
      onClose();
    }
  };

  const title =
    mode === 'upgrade' && whatsNew
      ? t('whatsNew.updatedTitle', { version: whatsNew.currentVersion, defaultValue: `已更新到 v${whatsNew.currentVersion}` })
      : t('whatsNew.historyTitle', '更新日志');

  const subtitle =
    mode === 'upgrade' && whatsNew?.previousVersion
      ? t('whatsNew.sinceVersion', {
          version: whatsNew.previousVersion,
          defaultValue: `自 v${whatsNew.previousVersion} 以来的更新`,
        })
      : t('whatsNew.currentVersionSubtitle', {
          version: currentVersion,
          defaultValue: `当前版本 v${currentVersion}`,
        });

  const typeLabel = (type: SeedChangelogChangeType) => {
    if (type === 'added') return t('whatsNew.badgeAdded', '新增');
    if (type === 'improved') return t('whatsNew.badgeImproved', '改进');
    if (type === 'fixed') return t('whatsNew.badgeFixed', '修复');
    return t('whatsNew.badgeChanged', '变更');
  };

  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next) handleDismiss();
      }}
    >
      <DialogContent
        hideClose
        className="flex max-h-[min(580px,84vh)] max-w-[540px] flex-col gap-0 overflow-hidden rounded-[18px] bg-card p-0 shadow-2xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
        }}
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-border/60 px-6 pt-5 pb-3.5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <Sparkles size={17} strokeWidth={1.8} className="shrink-0 text-primary" aria-hidden="true" />
              <DialogTitle className="m-0 truncate text-[16px] font-semibold leading-6 tracking-[-0.2px] text-foreground">
                {title}
              </DialogTitle>
            </div>
            <DialogDescription className="m-0 text-[12.5px] leading-4 text-muted-foreground">
              {subtitle}
            </DialogDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={handleDismiss}
            aria-label={t('whatsNew.close', '关闭')}
            className="mt-0.5 size-7 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
          >
            <X size={15} strokeWidth={1.8} aria-hidden="true" />
          </Button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-4">
          {mode === 'history' && historyLoading && releases.length === 0 ? (
            <ChangelogSkeleton />
          ) : mode === 'history' && historyError && releases.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
              <p className="m-0 text-[13px] text-muted-foreground">
                {t('whatsNew.loadError', '暂无法获取更新日志，请检查网络连接后重试。')}
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => void loadHistory()}>
                <RefreshCw size={13} strokeWidth={1.8} aria-hidden="true" />
                <span>{t('whatsNew.retry', '重试')}</span>
              </Button>
            </div>
          ) : releases.length === 0 ? (
            <div className="py-8 text-center text-[13px] text-muted-foreground">
              {t('whatsNew.empty', '暂无可展示的版本更新记录。')}
            </div>
          ) : (
            releases.map((release) => {
              const items =
                release.items[langKey].length > 0 ? release.items[langKey] : release.items[fallbackLangKey];
              const summary = release.summary[langKey] || release.summary[fallbackLangKey];
              const notes =
                release.notes[langKey].length > 0 ? release.notes[langKey] : release.notes[fallbackLangKey];

              return (
                <section key={release.version} className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="m-0 text-[15px] font-semibold leading-5 tabular-nums text-foreground">
                      {`v${release.version}`}
                    </h3>
                    <button
                      type="button"
                      onClick={() => void onOpenUrl(release.url)}
                      className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span>{t('whatsNew.details', '详情')}</span>
                      <ExternalLink size={11} strokeWidth={1.8} aria-hidden="true" />
                    </button>
                  </div>

                  {summary && (
                    <p className="m-0 text-[12.5px] leading-[1.5] text-muted-foreground">{summary}</p>
                  )}

                  {items.length > 0 && (
                    <ul className="m-0 list-none space-y-2 p-0">
                      {items.map((item, idx) => (
                        <li key={`${release.version}-${idx}`} className="flex items-start gap-2.5">
                          <span
                            className={`mt-[2px] inline-flex shrink-0 items-center justify-center rounded-[6px] px-1.5 py-0.5 text-[11px] font-medium leading-4 ${TYPE_BADGE_CLASS[item.type]}`}
                          >
                            {typeLabel(item.type)}
                          </span>
                          <span className="min-w-0 flex-1 text-[13px] leading-[1.55] text-foreground/90">
                            {item.title ? (
                              <>
                                <span className="font-medium text-foreground">{item.title}</span>
                                {langKey === 'en-US' ? ': ' : '：'}
                                {item.text}
                              </>
                            ) : (
                              item.text
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  {notes.length > 0 && (
                    <div className="space-y-1 rounded-[10px] border border-border/60 bg-muted/40 px-3.5 py-2.5 text-[12px] leading-[1.5] text-muted-foreground dark:bg-white/[0.035]">
                      {notes.map((note, idx) => (
                        <p key={`${release.version}-note-${idx}`} className="m-0">
                          {note}
                        </p>
                      ))}
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2.5 border-t border-border/60 px-6 py-3.5">
          <Button type="button" variant="outline" size="sm" onClick={() => void onOpenUrl(fullChangelogUrl)}>
            {t('whatsNew.viewFull', '查看完整更新内容')}
          </Button>
          <Button type="button" size="sm" onClick={handleDismiss}>
            {mode === 'upgrade' ? t('whatsNew.gotIt', '知道了') : t('whatsNew.close', '关闭')}
          </Button>
        </footer>
      </DialogContent>
    </DialogRoot>
  );
}

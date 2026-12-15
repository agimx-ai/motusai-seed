import { RefreshCw, Sparkles } from 'lucide-react';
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

function shimmerDelay(ms: number): CSSProperties {
  return { '--seed-shimmer-delay': `${ms}ms` } as CSSProperties;
}

function ChangelogSkeleton() {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-6 select-none">
      {[0, 1].map((group) => (
        <div key={group} className="flex flex-col gap-3">
          <div className="seed-skeleton-shimmer h-4 w-16 rounded-full" style={shimmerDelay(group * 80)} />
          <div className="flex flex-col gap-2.5">
            {[0, 1, 2].map((row) => (
              <div key={row} className="flex items-center gap-2.5">
                <div
                  className="seed-skeleton-shimmer h-5 w-10 shrink-0 rounded-[5px]"
                  style={shimmerDelay(group * 80 + row * 40)}
                />
                <div
                  className="seed-skeleton-shimmer h-3.5 flex-1 rounded-full"
                  style={shimmerDelay(group * 80 + row * 40 + 20)}
                />
              </div>
            ))}
          </div>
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
    mode === 'history'
      ? t('whatsNew.currentVersionSubtitle', {
          version: currentVersion,
          defaultValue: `当前版本 v${currentVersion}`,
        })
      : null;

  const typeLabel = (type: SeedChangelogChangeType) => {
    if (type === 'added') return t('whatsNew.badgeAdded', '新增');
    if (type === 'improved') return t('whatsNew.badgeImproved', '改进');
    if (type === 'fixed') return t('whatsNew.badgeFixed', '修复');
    return t('whatsNew.badgeChanged', '变更');
  };

  const showReleaseHeading =
    mode === 'history' ||
    releases.length > 1 ||
    (releases.length === 1 && releases[0]?.version !== (whatsNew?.currentVersion || currentVersion));

  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next) handleDismiss();
      }}
    >
      <DialogContent
        hideClose
        className="flex max-h-[min(600px,84vh)] max-w-[540px] flex-col gap-0 overflow-hidden rounded-[18px] bg-card p-0 shadow-2xl"
        {...(subtitle ? {} : { 'aria-describedby': undefined })}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
        }}
      >
        <header className="flex shrink-0 flex-col gap-1.5 px-6 pt-6 pb-4">
          <div className="flex items-center gap-2">
            <Sparkles size={17} strokeWidth={1.8} className="shrink-0 text-foreground" aria-hidden="true" />
            <DialogTitle className="m-0 truncate text-[16px] font-semibold leading-6 tracking-[-0.015em] text-foreground">
              {title}
            </DialogTitle>
          </div>
          {subtitle && (
            <DialogDescription className="m-0 text-[12.5px] leading-4 text-muted-foreground">
              {subtitle}
            </DialogDescription>
          )}
        </header>

        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="min-h-0 flex-1 overflow-y-auto px-6 pt-2 pb-6">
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
              <div className="flex flex-col gap-6">
                {releases.map((release) => {
                  const items =
                    release.items[langKey].length > 0 ? release.items[langKey] : release.items[fallbackLangKey];
                  const summary = release.summary[langKey] || release.summary[fallbackLangKey];
                  const notes =
                    release.notes[langKey].length > 0 ? release.notes[langKey] : release.notes[fallbackLangKey];

                  return (
                    <section key={release.version} className="flex flex-col gap-3">
                      {showReleaseHeading && (
                        <h3 className="m-0 text-[14px] font-semibold leading-5 tabular-nums text-foreground">
                          {`v${release.version}`}
                        </h3>
                      )}

                      {items.length > 0 ? (
                        <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
                          {items.map((item, idx) => (
                            <li key={`${release.version}-${idx}`} className="flex items-start gap-2.5">
                              <span className="mt-[2px] inline-flex shrink-0 items-center justify-center rounded-[5px] bg-muted px-1.5 py-0.5 text-[11px] font-medium leading-4 text-muted-foreground dark:bg-white/[0.08]">
                                {typeLabel(item.type)}
                              </span>
                              <span className="min-w-0 flex-1 text-[13px] leading-[1.55] text-foreground">
                                {item.title ? (
                                  <>
                                    {item.title}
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
                      ) : (
                        summary && (
                          <p className="m-0 text-[13px] leading-[1.55] text-foreground/90">{summary}</p>
                        )
                      )}

                      {notes.length > 0 && (
                        <div className="flex flex-col gap-1.5 rounded-[10px] bg-muted/50 px-3.5 py-2.5 text-[12px] leading-[1.55] text-muted-foreground dark:bg-white/[0.04]">
                          {notes.map((note, idx) => (
                            <p key={`${release.version}-note-${idx}`} className="m-0">
                              {note}
                            </p>
                          ))}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </div>

          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-card to-transparent"
            aria-hidden="true"
          />
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2.5 px-6 pt-3 pb-5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void onOpenUrl(fullChangelogUrl)}
          >
            {t('whatsNew.viewFull', '查看完整更新内容')}
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={handleDismiss}
          >
            {mode === 'upgrade' ? t('whatsNew.gotIt', '知道了') : t('whatsNew.close', '关闭')}
          </Button>
        </footer>
      </DialogContent>
    </DialogRoot>
  );
}

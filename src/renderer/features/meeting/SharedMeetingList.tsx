import { FileText, Loader2, Users } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SharedMeetingSummary } from '../../../shared/meeting';
import {
  formatMeetingDisplayTitleParts,
  formatMeetingDuration,
  formatMeetingListTime,
  resolveMeetingDayGroup,
} from './meeting-format';

type SharedMeetingListProps = {
  items: SharedMeetingSummary[];
  loading: boolean;
  query: string;
  onSelect: (item: SharedMeetingSummary) => void;
};

export function SharedMeetingList({
  items,
  loading,
  query,
  onSelect,
}: SharedMeetingListProps) {
  const { t, i18n } = useTranslation();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.owner_display_name.toLowerCase().includes(q) ||
        item.owner_username.toLowerCase().includes(q),
    );
  }, [items, query]);

  const groups = useMemo(() => {
    const now = new Date();
    const labels = {
      today: t('meeting.groups.today'),
      yesterday: t('meeting.groups.yesterday'),
      earlier: t('meeting.groups.earlier'),
    };
    const grouped: Array<{ key: string; label: string; items: SharedMeetingSummary[] }> = [];
    const byKey = new Map<string, { key: string; label: string; items: SharedMeetingSummary[] }>();
    for (const item of filtered) {
      const info = resolveMeetingDayGroup(item.updated_at || item.created_at, i18n.language, labels, now);
      let bucket = byKey.get(info.key);
      if (!bucket) {
        bucket = { key: info.key, label: info.label, items: [] };
        byKey.set(info.key, bucket);
        grouped.push(bucket);
      }
      bucket.items.push(item);
    }
    return grouped;
  }, [filtered, i18n.language, t]);

  return (
    <div className="relative flex w-full min-w-0 flex-1 flex-col px-7 pt-2.5 pb-6">
      <div className="mx-auto flex w-full min-w-0 max-w-4xl flex-1 flex-col">
        {loading && items.length === 0 ? (
          <div className="flex flex-1 items-center justify-center gap-2 py-24 text-[13px] text-muted-foreground">
            <Loader2 size={15} className="animate-spin" />
            <span>{t('meeting.share.loading')}</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-24 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-black/[0.04] text-foreground/40 dark:bg-white/[0.06]">
              <Users size={20} />
            </div>
            <p className="text-[14.5px] font-medium text-foreground/80">
              {query.trim() ? t('meeting.emptySearch') : t('meeting.share.sharedEmptyTitle')}
            </p>
            {!query.trim() && (
              <p className="mt-1 text-[12.5px] text-foreground/50">
                {t('meeting.share.sharedEmptyDesc')}
              </p>
            )}
          </div>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-5">
            {groups.map((group) => (
              <section key={group.key} className="grid min-w-0 grid-cols-1 gap-1.5">
                <h2 className="px-1 text-[11.5px] font-medium tracking-wide text-foreground/45">
                  {group.label}
                </h2>
                <div className="divide-y divide-border/70 overflow-hidden rounded-[var(--radius-card)] border border-border bg-card">
                  {group.items.map((item) => {
                    const ownerLabel =
                      item.owner_display_name || item.owner_username || t('meeting.share.colleague');
                    const titleParts = formatMeetingDisplayTitleParts(
                      item.title,
                      item.meeting_created_at || item.created_at,
                      i18n.language,
                      {
                        today: t('meeting.groups.today'),
                        yesterday: t('meeting.groups.yesterday'),
                        untitled: t('meeting.untitled'),
                      },
                    );
                    const timeLabel = formatMeetingListTime(item.updated_at || item.created_at, {
                      includeDate: false,
                    });
                    const fullDateTime = formatMeetingListTime(item.updated_at || item.created_at, {
                      includeDate: true,
                    });
                    const durationLabel =
                      item.duration_ms > 0 ? formatMeetingDuration(item.duration_ms, i18n.language) : null;
                    return (
                      <button
                        key={`${item.provider}:${item.id}`}
                        type="button"
                        onClick={() => onSelect(item)}
                        className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-4 px-4 py-3 text-left transition-colors hover:bg-black/[0.028] focus-visible:outline-none dark:hover:bg-white/[0.04]"
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#007aff]/10 text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]">
                            <Users size={14} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex min-w-0 items-baseline gap-1.5">
                                <span className="min-w-0 truncate text-[13.5px] font-medium text-foreground">
                                  {titleParts.primary}
                                </span>
                                {titleParts.timeSuffix && (
                                  <span className="shrink-0 text-[12px] font-normal text-foreground/45 tabular-nums">
                                    {titleParts.timeSuffix}
                                  </span>
                                )}
                              </span>
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-black/[0.045] px-1.5 py-0.5 text-[10px] font-medium text-foreground/60 dark:bg-white/[0.08]">
                                <FileText size={9.5} />
                                <span>
                                  {item.content_scope === 'summary_and_transcript'
                                    ? t('meeting.share.scopeFullShort')
                                    : t('meeting.share.scopeSummaryShort')}
                                </span>
                              </span>
                            </div>
                            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-foreground/50">
                              {timeLabel && (
                                <>
                                  <span className="shrink-0 tabular-nums text-foreground/45">{timeLabel}</span>
                                  <span aria-hidden="true" className="shrink-0 text-foreground/25">
                                    ·
                                  </span>
                                </>
                              )}
                              <span className="min-w-0 truncate">
                                {t('meeting.share.sharedByInline', { owner: ownerLabel })}
                              </span>
                            </p>
                          </div>
                        </div>

                        {durationLabel && (
                          <span
                            title={fullDateTime || undefined}
                            className="shrink-0 text-[12px] text-foreground/45 tabular-nums"
                          >
                            {durationLabel}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

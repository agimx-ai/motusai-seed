import { FileText, Loader2, Users } from 'lucide-react';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SharedMeetingSummary } from '../../../shared/meeting';

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(min).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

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

  return (
    <div className="relative flex w-full min-w-0 flex-1 flex-col px-7 pt-5 pb-6">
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
          <div className="divide-y divide-border/70 overflow-hidden rounded-[var(--radius-card)] border border-border bg-card">
            {filtered.map((item) => {
              const ownerLabel =
                item.owner_display_name || item.owner_username || t('meeting.share.colleague');
              const dateLabel = new Date(item.updated_at || item.created_at).toLocaleString(
                i18n.language,
                { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' },
              );
              return (
                <button
                  key={`${item.provider}:${item.id}`}
                  type="button"
                  onClick={() => onSelect(item)}
                  className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-black/[0.028] focus-visible:outline-none dark:hover:bg-white/[0.04]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#007aff]/10 text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]">
                      <Users size={14} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13.5px] font-medium text-foreground">
                          {item.title || t('meeting.untitled')}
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
                      <p className="mt-0.5 truncate text-[12px] text-foreground/50">
                        {t('meeting.share.sharedByInline', { owner: ownerLabel })}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5 text-[12px] text-foreground/45">
                    <span className="font-mono tabular-nums">{dateLabel}</span>
                    {item.duration_ms > 0 && (
                      <span className="font-mono tabular-nums text-foreground/40">
                        {formatDuration(item.duration_ms)}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

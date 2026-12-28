import { FileAudio, Mic } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SearchInput, Tooltip } from '@motus-ai/seed-sdk/react';

export type MeetingListTab = 'mine' | 'shared';

type MeetingHomeBarProps = {
  busy: boolean;
  hasActiveMeeting?: boolean;
  tab?: MeetingListTab;
  sharedCount?: number;
  onTabChange?: (tab: MeetingListTab) => void;
  query: string;
  onQueryChange: (query: string) => void;
  onStartRecording: () => void;
  onImportAudio: () => void;
};

export function MeetingHomeBar({
  busy,
  hasActiveMeeting = false,
  tab = 'mine',
  sharedCount = 0,
  onTabChange,
  query,
  onQueryChange,
  onStartRecording,
  onImportAudio,
}: MeetingHomeBarProps) {
  const { t } = useTranslation();

  return (
    <header className="sticky top-0 z-10 shrink-0 border-b border-black/[0.06] bg-[var(--seed-canvas-bg)]/95 px-7 py-3 backdrop-blur-md dark:border-white/[0.08]">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          {onTabChange && (
            <div
              role="tablist"
              aria-label={t('meeting.share.tabAriaLabel')}
              className="inline-flex h-8 shrink-0 items-center rounded-lg bg-black/[0.045] p-0.5 text-[12px] dark:bg-white/[0.07]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'mine'}
                onClick={() => onTabChange('mine')}
                className={`inline-flex h-7 cursor-pointer items-center rounded-[6px] px-2.5 font-medium transition-colors ${
                  tab === 'mine'
                    ? 'bg-white text-foreground shadow-xs dark:bg-zinc-800'
                    : 'text-foreground/60 hover:text-foreground'
                }`}
              >
                {t('meeting.share.tabMine')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'shared'}
                onClick={() => onTabChange('shared')}
                className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 font-medium transition-colors ${
                  tab === 'shared'
                    ? 'bg-white text-foreground shadow-xs dark:bg-zinc-800'
                    : 'text-foreground/60 hover:text-foreground'
                }`}
              >
                <span>{t('meeting.share.tabShared')}</span>
                {sharedCount > 0 && (
                  <span className="rounded-full bg-black/[0.06] px-1.5 py-0.2 text-[10px] font-semibold tabular-nums text-foreground/75 dark:bg-white/[0.12]">
                    {sharedCount > 99 ? '99+' : sharedCount}
                  </span>
                )}
              </button>
            </div>
          )}

          <SearchInput
            size="sm"
            value={query}
            onValueChange={onQueryChange}
            placeholder={t('meeting.searchPlaceholder')}
            clearLabel={t('meeting.cancel')}
            className="max-w-[260px] rounded-lg shadow-none"
          />
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Tooltip content={t('meeting.importAudioDesc')} side="bottom">
            <span className="inline-flex">
              <button
                type="button"
                disabled={busy}
                onClick={onImportAudio}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white px-2.5 text-[12.5px] font-medium text-foreground/75 transition-colors hover:bg-black/[0.04] hover:text-foreground disabled:opacity-50 dark:border-white/[0.1] dark:bg-zinc-900/80 dark:hover:bg-white/[0.08]"
              >
                <FileAudio size={14} className="text-foreground/60" />
                <span>{t('meeting.importAudio')}</span>
              </button>
            </span>
          </Tooltip>

          <Tooltip
            content={hasActiveMeeting ? t('meeting.startMeetingDisabledActive') : t('meeting.startMeetingDesc')}
            side="bottom"
          >
            <span className="inline-flex">
              <button
                type="button"
                disabled={busy || hasActiveMeeting}
                onClick={onStartRecording}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-[12.5px] font-medium text-background shadow-xs transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Mic size={14} />
                <span>{t('meeting.startMeeting')}</span>
              </button>
            </span>
          </Tooltip>
        </div>
      </div>
    </header>
  );
}

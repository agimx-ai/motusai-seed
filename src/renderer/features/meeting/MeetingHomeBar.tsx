import { FileAudio, Mic } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SearchInput, Tooltip } from '@motus-ai/seed-sdk/react';

type MeetingHomeBarProps = {
  busy: boolean;
  hasActiveMeeting?: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  onStartRecording: () => void;
  onImportAudio: () => void;
};

export function MeetingHomeBar({
  busy,
  hasActiveMeeting = false,
  query,
  onQueryChange,
  onStartRecording,
  onImportAudio,
}: MeetingHomeBarProps) {
  const { t } = useTranslation();

  return (
    <header className="sticky top-0 z-10 shrink-0 border-b border-black/[0.06] bg-[var(--seed-canvas-bg)]/95 px-7 py-3 backdrop-blur-md dark:border-white/[0.08]">
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-4">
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

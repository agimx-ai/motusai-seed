import { FileAudio, Mic, Search, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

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
          <div className="relative w-full max-w-[260px]">
            <Search
              size={14}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-foreground/40"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => onQueryChange(e.target.value)}
              placeholder={t('meeting.searchPlaceholder')}
              className="h-8 w-full rounded-lg border border-black/[0.07] bg-black/[0.025] pr-7 pl-8 text-[12.5px] text-foreground placeholder:text-foreground/40 focus:border-blue-500/40 focus:bg-white focus:outline-none dark:border-white/[0.09] dark:bg-white/[0.04] dark:focus:bg-zinc-900"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                aria-label={t('meeting.cancel')}
                className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-foreground/40 hover:text-foreground"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onImportAudio}
            title={t('meeting.importAudioDesc')}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-black/[0.08] bg-white px-2.5 text-[12.5px] font-medium text-foreground/75 transition-colors hover:bg-black/[0.04] hover:text-foreground disabled:opacity-50 dark:border-white/[0.1] dark:bg-zinc-900/80 dark:hover:bg-white/[0.08]"
          >
            <FileAudio size={14} className="text-foreground/60" />
            <span>{t('meeting.importAudio')}</span>
          </button>

          <button
            type="button"
            disabled={busy || hasActiveMeeting}
            onClick={onStartRecording}
            title={hasActiveMeeting ? t('meeting.startMeetingDisabledActive') : t('meeting.startMeetingDesc')}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-foreground px-3 text-[12.5px] font-medium text-background shadow-xs transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Mic size={14} />
            <span>{t('meeting.startMeeting')}</span>
          </button>
        </div>
      </div>
    </header>
  );
}

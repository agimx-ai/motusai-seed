import { useTranslation } from 'react-i18next';
import { SearchInput, Tabs, TabsList, TabsTrigger } from '@motus-ai/seed-sdk/react';

export type MeetingListTab = 'mine' | 'shared';

type MeetingHomeBarProps = {
  tab?: MeetingListTab;
  sharedCount?: number;
  onTabChange?: (tab: MeetingListTab) => void;
  query: string;
  onQueryChange: (query: string) => void;
};

export function MeetingHomeBar({
  tab = 'mine',
  sharedCount = 0,
  onTabChange,
  query,
  onQueryChange,
}: MeetingHomeBarProps) {
  const { t } = useTranslation();

  return (
    <header className="sticky top-0 z-10 shrink-0 bg-[var(--seed-canvas-bg)]/95 px-7 pt-5 pb-2.5 backdrop-blur-md">
      <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center gap-2">
        <SearchInput
          size="sm"
          value={query}
          onValueChange={onQueryChange}
          placeholder={t('meeting.searchPlaceholder')}
          clearLabel={t('meeting.cancel')}
          className="min-w-[min(100%,260px)] flex-1 rounded-[9px] border-border/80 bg-card shadow-none dark:bg-input/25"
        />

        {onTabChange && (
          <Tabs value={tab} onValueChange={(value) => onTabChange(value as MeetingListTab)}>
            <TabsList size="sm" aria-label={t('meeting.share.tabAriaLabel')}>
              <TabsTrigger value="mine">{t('meeting.share.tabMine')}</TabsTrigger>
              <TabsTrigger value="shared" className="gap-1.5">
                <span>{t('meeting.share.tabShared')}</span>
                {sharedCount > 0 && (
                  <span className="rounded-full bg-black/[0.06] px-1.5 text-[10px] font-semibold tabular-nums text-foreground/75 dark:bg-white/[0.12]">
                    {sharedCount > 99 ? '99+' : sharedCount}
                  </span>
                )}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        )}
      </div>
    </header>
  );
}

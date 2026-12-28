import { useTranslation } from 'react-i18next';
import type {
  AssistantCompletionNotificationMode,
  HomeReminderNotificationMode,
  NotificationSoundMode,
  SeedNotificationPreferences,
  WorkmateMessageNotificationMode,
} from '../../shared/contracts';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@motus-ai/seed-sdk/react';
import { SettingsRow } from '../components/SettingsControls';

type NotificationSettingsPageProps = {
  preferences: SeedNotificationPreferences;
  systemNotificationsEnabled: boolean;
  xiaoheiEnabled?: boolean;
  workmateEnabled?: boolean;
  delegateEnabled?: boolean;
  busy?: boolean;
  onUpdatePreferences: (patch: Partial<SeedNotificationPreferences>) => void;
  onSystemNotificationsChange: () => void;
};

export function NotificationSettingsPage({
  preferences,
  systemNotificationsEnabled,
  xiaoheiEnabled = true,
  workmateEnabled = true,
  delegateEnabled = true,
  busy = false,
  onUpdatePreferences,
  onSystemNotificationsChange,
}: NotificationSettingsPageProps) {
  const { t } = useTranslation();
  const completionOptions: Array<{ value: AssistantCompletionNotificationMode; label: string }> = [
    { value: 'never', label: t('settings.notificationSettings.completionNever') },
    { value: 'unfocused', label: t('settings.notificationSettings.completionUnfocused') },
    { value: 'always', label: t('settings.notificationSettings.completionAlways') },
  ];
  const homeReminderOptions: Array<{ value: HomeReminderNotificationMode; label: string }> = [
    { value: 'always', label: t('settings.notificationSettings.homeRemindersAlways') },
    { value: 'unfocused', label: t('settings.notificationSettings.homeRemindersUnfocused') },
    { value: 'never', label: t('settings.notificationSettings.homeRemindersNever') },
  ];
  const workmateMessageOptions: Array<{ value: WorkmateMessageNotificationMode; label: string }> = [
    { value: 'all', label: t('settings.notificationSettings.workmateMessagesAll') },
    { value: 'mentions_only', label: t('settings.notificationSettings.workmateMessagesMentionsOnly') },
    { value: 'never', label: t('settings.notificationSettings.workmateMessagesNever') },
  ];
  const soundOptions: Array<{ value: NotificationSoundMode; label: string }> = [
    { value: 'default', label: t('settings.notificationSettings.soundDefault') },
    { value: 'silent', label: t('settings.notificationSettings.soundSilent') },
  ];

  return (
    <section className="mx-auto w-full max-w-[730px] pt-7 pb-12 seed-full-motion:animate-[rise_.25s_ease_both]">
      <section className="mb-10">
        <h2 className="mb-4 text-[14px] font-medium">{t('settings.notificationSettings.generalSection')}</h2>
        <div className="rounded-[14px] border border-border bg-card px-5">
          <SettingsRow
            title={t('settings.notificationSettings.soundTitle')}
            description={t('settings.notificationSettings.soundDescription')}
            action={
              <Select
                value={preferences.sound}
                disabled={busy}
                onValueChange={(value) => onUpdatePreferences({ sound: value as NotificationSoundMode })}
              >
                <SelectTrigger
                  size="sm"
                  className="text-[13px]"
                  aria-label={t('settings.notificationSettings.soundTitle')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {soundOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
          <SettingsRow
            title={t('settings.notificationSettings.badgeTitle')}
            description={t('settings.notificationSettings.badgeDescription')}
            action={
              <Switch
                checked={preferences.badgeEnabled}
                aria-label={t('settings.notificationSettings.badgeTitle')}
                disabled={busy}
                onCheckedChange={(checked) => onUpdatePreferences({ badgeEnabled: checked })}
              />
            }
          />
        </div>
      </section>

      {xiaoheiEnabled && (
        <section className="mb-10">
          <h2 className="mb-4 text-[14px] font-medium">{t('settings.notificationSettings.homeSection')}</h2>
          <div className="rounded-[14px] border border-border bg-card px-5">
            <SettingsRow
              title={t('settings.notificationSettings.homeRemindersTitle')}
              description={t('settings.notificationSettings.homeRemindersDescription')}
              action={
                <Select
                  value={preferences.homeReminders}
                  disabled={busy}
                  onValueChange={(value) =>
                    onUpdatePreferences({ homeReminders: value as HomeReminderNotificationMode })
                  }
                >
                  <SelectTrigger
                    size="sm"
                    className="text-[13px]"
                    aria-label={t('settings.notificationSettings.homeRemindersTitle')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end">
                    {homeReminderOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              }
            />
          </div>
        </section>
      )}

      {workmateEnabled && (
        <section className="mb-10">
          <h2 className="mb-4 text-[14px] font-medium">{t('settings.notificationSettings.workmateSection')}</h2>
          <div className="rounded-[14px] border border-border bg-card px-5">
            <SettingsRow
              title={t('settings.notificationSettings.workmateMessagesTitle')}
              description={t('settings.notificationSettings.workmateMessagesDescription')}
              action={
                <Select
                  value={preferences.workmateMessages}
                  disabled={busy}
                  onValueChange={(value) =>
                    onUpdatePreferences({ workmateMessages: value as WorkmateMessageNotificationMode })
                  }
                >
                  <SelectTrigger
                    size="sm"
                    className="text-[13px]"
                    aria-label={t('settings.notificationSettings.workmateMessagesTitle')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end">
                    {workmateMessageOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              }
            />
            <SettingsRow
              title={t('settings.notificationSettings.workmateReceiptsTitle')}
              description={t('settings.notificationSettings.workmateReceiptsDescription')}
              action={
                <Switch
                  checked={preferences.workmateReceipts}
                  aria-label={t('settings.notificationSettings.workmateReceiptsTitle')}
                  disabled={busy}
                  onCheckedChange={(checked) => onUpdatePreferences({ workmateReceipts: checked })}
                />
              }
            />
          </div>
        </section>
      )}

      {delegateEnabled && (
        <section className="mb-10">
          <h2 className="mb-4 text-[14px] font-medium">{t('settings.notificationSettings.delegateSection')}</h2>
          <div className="rounded-[14px] border border-border bg-card px-5">
            <SettingsRow
              title={t('settings.notificationSettings.browserHandoverTitle')}
              description={t('settings.notificationSettings.browserHandoverDescription')}
              action={
                <Switch
                  checked={preferences.browserHandover}
                  aria-label={t('settings.notificationSettings.browserHandoverTitle')}
                  disabled={busy}
                  onCheckedChange={(checked) => onUpdatePreferences({ browserHandover: checked })}
                />
              }
            />
          </div>
        </section>
      )}

      <section className="mb-10">
        <h2 className="mb-4 text-[14px] font-medium">{t('settings.notificationSettings.assistantSection')}</h2>
        <div className="rounded-[14px] border border-border bg-card px-5">
          <SettingsRow
            title={t('settings.notificationSettings.completionTitle')}
            description={t('settings.notificationSettings.completionDescription')}
            action={
              <Select
                value={preferences.assistantCompletion}
                disabled={busy}
                onValueChange={(value) =>
                  onUpdatePreferences({ assistantCompletion: value as AssistantCompletionNotificationMode })
                }
              >
                <SelectTrigger
                  size="sm"
                  className="text-[13px]"
                  aria-label={t('settings.notificationSettings.completionTitle')}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {completionOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
          <SettingsRow
            title={t('settings.notificationSettings.questionTitle')}
            description={t('settings.notificationSettings.questionDescription')}
            action={
              <Switch
                checked={preferences.assistantQuestion}
                aria-label={t('settings.notificationSettings.questionTitle')}
                disabled={busy}
                onCheckedChange={(checked) => onUpdatePreferences({ assistantQuestion: checked })}
              />
            }
          />
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-[14px] font-medium">{t('settings.notificationSettings.pluginSection')}</h2>
        <div className="rounded-[14px] border border-border bg-card px-5">
          <SettingsRow
            title={t('settings.notificationSettings.pluginNotificationsTitle')}
            description={t('settings.notificationSettings.pluginNotificationsDescription')}
            action={
              <Switch
                checked={systemNotificationsEnabled}
                aria-label={t('settings.notificationSettings.pluginNotificationsTitle')}
                disabled={busy}
                onCheckedChange={onSystemNotificationsChange}
              />
            }
          />
        </div>
      </section>
    </section>
  );
}

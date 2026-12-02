import { useTranslation } from 'react-i18next';
import type {
  AssistantCompletionNotificationMode,
  NotificationSoundMode,
  SeedNotificationPreferences,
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
  busy?: boolean;
  onUpdatePreferences: (patch: Partial<SeedNotificationPreferences>) => void;
  onSystemNotificationsChange: () => void;
};

export function NotificationSettingsPage({
  preferences,
  systemNotificationsEnabled,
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
  const soundOptions: Array<{ value: NotificationSoundMode; label: string }> = [
    { value: 'default', label: t('settings.notificationSettings.soundDefault') },
    { value: 'silent', label: t('settings.notificationSettings.soundSilent') },
  ];

  return (
    <section className="mx-auto w-full max-w-[730px] pt-7 seed-full-motion:animate-[rise_.25s_ease_both]">
      <section className="mb-12">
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

import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SeedSnapshot } from '../../shared/contracts';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@motus-ai/seed-sdk/react';
import { SettingsRow } from '../components/SettingsControls';
import { ThemePreviewControl } from '../components/ThemePreviewControl';
import type { ReducedMotionPreference } from '../hooks/use-reduced-motion';
import type { ResolvedTheme, ThemePreference } from '../hooks/use-theme';
import { useSeedI18n, type SeedLanguagePreference } from '../i18n';

type SettingsPageProps = {
  snapshot: SeedSnapshot;
  themePreference: ThemePreference;
  reducedMotionPreference: ReducedMotionPreference;
  onReducedMotionChange: (preference: ReducedMotionPreference) => void;
  resolvedTheme: ResolvedTheme;
  onThemeChange: (preference: ThemePreference) => void;
  onPreventSystemSleepChange: () => void;
  onBuiltinTerminalChange: () => void;
  onLaunchAtLoginChange: () => void;
  notificationsBusy?: boolean;
  onSystemNotificationsChange: () => void;
  onCheckForUpdates: () => void;
  onDownloadUpdate: () => void;
  onInstallUpdate: () => void;
};

function formatRuntimePlatform(platform: NodeJS.Platform, architecture: NodeJS.Architecture) {
  const platformName =
    platform === 'win32' ? 'Windows' : platform === 'darwin' ? 'macOS' : platform === 'linux' ? 'Linux' : platform;
  const architectureName = architecture === 'ia32' ? 'x86' : architecture;
  return `${platformName} ${architectureName}`;
}

export function SettingsPage({
  snapshot,
  themePreference,
  reducedMotionPreference,
  onReducedMotionChange,
  resolvedTheme,
  onThemeChange,
  onPreventSystemSleepChange,
  onBuiltinTerminalChange,
  onLaunchAtLoginChange,
  notificationsBusy = false,
  onSystemNotificationsChange,
  onCheckForUpdates,
  onDownloadUpdate,
  onInstallUpdate,
}: SettingsPageProps) {
  const { t } = useTranslation();
  const { languagePreference, setLanguagePreference } = useSeedI18n();
  const languageOptions: Array<{ value: SeedLanguagePreference; label: string }> = [
    { value: 'system', label: t('settings.languageSystem') },
    { value: 'zh-CN', label: t('settings.languageZhCN') },
    { value: 'en-US', label: t('settings.languageEnUS') },
  ];
  const update = snapshot.update;
  const updatePercent = Math.round(update.percent || 0);
  const updateDescription =
    update.status === 'disabled'
      ? t('settings.updateDisabled')
      : update.status === 'checking'
        ? t('settings.updateChecking')
        : update.status === 'available'
          ? t('settings.updateAvailableDescription', { version: update.availableVersion })
          : update.status === 'downloading'
            ? t('settings.updateDownloadingDescription', { percent: updatePercent })
            : update.status === 'downloaded'
              ? t('settings.updateReadyDescription', { version: update.availableVersion })
              : update.status === 'up-to-date'
                ? t('settings.updateCurrent')
                : update.status === 'error'
                  ? t('settings.updateFailed')
                  : t('settings.updateAutomatic');
  const updateButton =
    update.status === 'available' || (update.status === 'error' && update.availableVersion) ? (
      <Button size="sm" onClick={onDownloadUpdate}>
        {t(snapshot.platform === 'darwin' ? 'settings.downloadNewVersion' : 'settings.downloadUpdate')}
      </Button>
    ) : update.status === 'downloading' ? (
      <Button variant="outline" size="sm" disabled>
        <Loader2 className="size-3.5 animate-spin" />
        {t('settings.downloadingUpdate', { percent: updatePercent })}
      </Button>
    ) : update.status === 'downloaded' ? (
      <Button size="sm" onClick={onInstallUpdate}>
        {t('settings.restartToUpdate')}
      </Button>
    ) : (
      <Button
        variant="outline"
        size="sm"
        disabled={update.status === 'disabled' || update.status === 'checking'}
        onClick={onCheckForUpdates}
      >
        {update.status === 'checking' && <Loader2 className="size-3.5 animate-spin" />}
        {update.status === 'checking' ? t('settings.checkingUpdate') : t('settings.checkForUpdates')}
      </Button>
    );

  return (
    <section className="mx-auto w-full max-w-[730px] pt-7 seed-full-motion:animate-[rise_.25s_ease_both]">
      <section className="mb-12">
        <h2 className="mb-4 text-[14px] font-medium">{t('settings.visualStyle')}</h2>
        <div className="rounded-[16px] border border-border bg-card px-4">
          <div className="flex min-h-[78px] flex-wrap items-center justify-between gap-5 border-b border-border py-2">
            <strong className="text-[13px] font-medium text-foreground">{t('settings.themeMode')}</strong>
            <ThemePreviewControl value={themePreference} resolvedTheme={resolvedTheme} onValueChange={onThemeChange} />
          </div>
          <SettingsRow
            title={t('settings.reducedMotion')}
            action={
              <Tabs
                value={reducedMotionPreference}
                onValueChange={(value) => onReducedMotionChange(value as ReducedMotionPreference)}
              >
                <TabsList aria-label={t('settings.reducedMotion')}>
                  <TabsTrigger value="system">{t('settings.themeSystem')}</TabsTrigger>
                  <TabsTrigger value="on">{t('settings.reducedMotionOn')}</TabsTrigger>
                  <TabsTrigger value="off">{t('settings.reducedMotionOff')}</TabsTrigger>
                </TabsList>
              </Tabs>
            }
          />
          <SettingsRow
            title={t('settings.language')}
            action={
              <Select
                value={languagePreference}
                onValueChange={(value) => setLanguagePreference(value as SeedLanguagePreference)}
              >
                <SelectTrigger size="sm" className="text-[13px]" aria-label={t('settings.language')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent align="end">
                  {languageOptions.map((option) => (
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
      <section className="mb-12">
        <h2 className="mb-4 text-[14px] font-medium">{t('settings.system')}</h2>
        <div className="rounded-[14px] border border-border bg-card px-5">
          <SettingsRow
            title={t('settings.launchAtLogin')}
            description={t('settings.launchAtLoginDescription')}
            action={
              <Switch
                checked={snapshot.launchAtLogin}
                onCheckedChange={onLaunchAtLoginChange}
                aria-label={t('settings.launchAtLogin')}
              />
            }
          />
          <SettingsRow
            title={t('settings.preventSleep')}
            description={t('settings.preventSleepDescription')}
            action={
              <Switch
                checked={snapshot.preventSystemSleep}
                onCheckedChange={onPreventSystemSleepChange}
                aria-label={t('settings.preventSleep')}
              />
            }
          />
          <SettingsRow
            title={t('settings.builtinTerminal')}
            description={t('settings.builtinTerminalDescription')}
            action={
              <Switch
                checked={snapshot.builtinTerminalEnabled}
                onCheckedChange={onBuiltinTerminalChange}
                aria-label={t('settings.builtinTerminal')}
              />
            }
          />
          <SettingsRow
            title={t('settings.systemNotifications')}
            description={t('settings.systemNotificationsDescription')}
            action={
              <Switch
                checked={snapshot.systemNotificationsEnabled}
                aria-label={t('settings.systemNotifications')}
                disabled={notificationsBusy}
                onCheckedChange={onSystemNotificationsChange}
              />
            }
          />
        </div>
      </section>
      <section>
        <h2 className="mb-4 text-[14px] font-medium">{t('settings.about')}</h2>
        <div className="rounded-[14px] border border-border bg-card px-5">
          <SettingsRow
            title={t('settings.version')}
            description={`${t('common.appName')} ${snapshot.appVersion} · ${formatRuntimePlatform(snapshot.platform, snapshot.architecture)} · ${updateDescription}`}
            action={updateButton}
          />
        </div>
      </section>
    </section>
  );
}

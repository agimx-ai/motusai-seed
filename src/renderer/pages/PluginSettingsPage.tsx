import type { SeedCatalogPlugin } from '../../shared/contracts';
import { useTranslation } from 'react-i18next';
import { Switch } from '@motus-ai/seed-sdk/react';
import { SettingsRow } from '../components/SettingsControls';
import { PluginDataResetSetting } from '../features/plugins/PluginDataResetSetting';

export function PluginSettingsPage({
  catalog,
  busy,
  autoUpdatePlugins,
  onAutoUpdatePluginsChange,
  pluginDevelopmentEnabled,
  onPluginDevelopmentChange,
  onListOrphanedPluginData,
  onResetOrphanedPluginData,
}: {
  catalog: SeedCatalogPlugin[];
  busy: boolean;
  autoUpdatePlugins: boolean;
  onAutoUpdatePluginsChange: () => void;
  pluginDevelopmentEnabled: boolean;
  onPluginDevelopmentChange: () => void;
  onListOrphanedPluginData: () => Promise<string[] | undefined>;
  onResetOrphanedPluginData: (ids: string[]) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  return (
    <section className="mx-auto w-full max-w-[730px] pt-7 seed-full-motion:animate-[rise_.25s_ease_both]">
      <div className="rounded-[14px] border border-border bg-card px-5">
        <SettingsRow
          title={t('settings.autoUpdatePlugins')}
          description={t('settings.autoUpdatePluginsDescription')}
          action={
            <Switch
              checked={autoUpdatePlugins}
              aria-label={t('settings.autoUpdatePlugins')}
              disabled={busy}
              onCheckedChange={onAutoUpdatePluginsChange}
            />
          }
        />
        <SettingsRow
          title={t('settings.pluginDevelopment')}
          description={t('settings.pluginDevelopmentDescription')}
          action={
            <Switch
              checked={pluginDevelopmentEnabled}
              aria-label={t('settings.pluginDevelopment')}
              disabled={busy}
              onCheckedChange={onPluginDevelopmentChange}
            />
          }
        />
        <PluginDataResetSetting
          catalog={catalog}
          disabled={busy}
          onList={onListOrphanedPluginData}
          onReset={onResetOrphanedPluginData}
        />
      </div>
    </section>
  );
}

import { ThemedIcon } from '@motus-ai/seed-sdk/react';
import { useTranslation } from 'react-i18next';
import obsidianIcon from '../../assets/obsidian-integration.svg';
import obsidianDarkIcon from '../../assets/obsidian-integration-dark.svg';
import { PluginActionButton } from './PluginActionButton';
import { PluginVersionTransition } from './PluginCards';
import type { ObsidianIntegration } from './use-obsidian-integration';

export function ObsidianIntegrationCard({ busy, checking, status, result, runAction }: ObsidianIntegration) {
  const { t } = useTranslation();
  const state = status?.state;
  const firstVersion = status?.installedVersions?.[0];
  const lastVersion = status?.installedVersions?.at(-1);
  const targetVersion = status?.targetVersion;
  const versionLabel = firstVersion && lastVersion && (
    firstVersion === lastVersion ? `v${firstVersion}` : `v${firstVersion}–v${lastVersion}`
  );
  const action = (!checking || busy) && (state === 'install' || state === 'update') ? state : 'details';
  const label = busy || action !== 'details'
    ? undefined
    : t(`obsidianPlugin.button.${checking || !state ? 'checking' : state}`);
  const statusMessage = status?.state === 'error'
    ? t(`obsidianPlugin.errors.${status.error}`)
    : status?.state === 'noVaults' ? t('obsidianPlugin.noVaults') : null;

  const vaults = result?.ok ? result.vaults : [];
  const resultErrors = result && !result.ok ? [result.error]
    : [...new Set(vaults.flatMap((vault) => vault.status === 'failed' ? [vault.error] : []))];

  return (
    <article className="grid min-h-[68px] min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 rounded-[16px] px-2 py-2 transition-colors hover:bg-muted">
      <div className="grid min-w-0 grid-cols-[36px_minmax(0,1fr)] items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-[10px] border border-plugin-icon-border bg-card">
          <ThemedIcon iconDataUrl={obsidianIcon} iconDarkDataUrl={obsidianDarkIcon} className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <div className="mb-0.5 flex min-w-0 items-center gap-1.5 text-[14px] font-medium text-foreground">
            <span className="truncate">{t('obsidianPlugin.title')}</span>
            {firstVersion && targetVersion ? (
              <span className="shrink-0 whitespace-nowrap">
                <PluginVersionTransition currentVersion={`v${firstVersion}`} targetVersion={`v${targetVersion}`} large />
              </span>
            ) : versionLabel && (
              <span className="shrink-0 text-[11px] font-normal tabular-nums text-muted-foreground">{versionLabel}</span>
            )}
          </div>
          <small className="block truncate text-[13px] text-muted-foreground">{t('obsidianPlugin.summary')}</small>
        </div>
      </div>
      <PluginActionButton
        action={action}
        label={label}
        busy={busy}
        disabled={checking || state === 'current'}
        onStart={() => void runAction()}
      />
      {!checking && !busy && !result && statusMessage && (
        <p role={state === 'error' ? 'alert' : 'status'} className="col-span-full m-0 pl-12 text-[12px] text-muted-foreground">
          {statusMessage}
        </p>
      )}
      {result?.ok && vaults.length === 0 && (
        <p role="status" className="col-span-full m-0 pl-12 text-[12px] text-muted-foreground">{t('obsidianPlugin.noVaults')}</p>
      )}
      {resultErrors.length > 0 && (
        <div role="alert" className="col-span-full space-y-1 pl-12 text-[12px] leading-5 text-destructive">
          {resultErrors.map((error) => <p key={error} className="m-0">{t(`obsidianPlugin.errors.${error}`)}</p>)}
        </div>
      )}
    </article>
  );
}

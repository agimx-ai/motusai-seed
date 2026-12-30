import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Loader2, RotateCw } from 'lucide-react';
import { toast } from '@motus-ai/seed-sdk';
import { Button, Switch } from '@motus-ai/seed-sdk/react';
import type { ExternalWorkbenchAgentStatus } from '../../shared/contracts';
import { seedLocalWorkbenchMcpUrl } from '../../shared/local-api';
import { SettingsRow } from '../components/SettingsControls';
import { copyTextToClipboard } from '../lib/clipboard';
import { userFacingErrorMessage } from '../lib/errors';

type ExternalToolId = 'codex' | 'antigravity' | 'workbuddy';

type ExternalToolRow = {
  id: ExternalToolId;
  titleKey: string;
  successKey: string;
  detected: boolean;
  configured: boolean;
  skillInstalled: boolean;
  skillVersion: string | null;
  skillUpdateAvailable: boolean;
};

export function ExternalAgentSettingsPage({
  workbenchMcpEnabled = false,
  workbenchMcpBusy = false,
  onWorkbenchMcpChange,
}: {
  workbenchMcpEnabled?: boolean;
  workbenchMcpBusy?: boolean;
  onWorkbenchMcpChange?: () => void;
}) {
  const { t } = useTranslation();
  const [externalStatus, setExternalStatus] = useState<ExternalWorkbenchAgentStatus | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);
  const [busyTarget, setBusyTarget] = useState<ExternalToolId | null>(null);

  const load = useCallback(async () => {
    if (typeof window.motusSeed?.getExternalWorkbenchAgentStatus !== 'function') return;
    try {
      const next = await window.motusSeed.getExternalWorkbenchAgentStatus();
      setExternalStatus(next);
    } catch {
      // Keep fallback status if host status read is temporarily unavailable.
    }
  }, []);

  useEffect(() => {
    void load();
    let lastFocusRefreshAt = Date.now();
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefreshAt < 3000) return;
      lastFocusRefreshAt = now;
      void load();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
    };
  }, [load, workbenchMcpEnabled]);

  const mcpUrl = externalStatus?.mcpUrl || seedLocalWorkbenchMcpUrl;
  const bundledSkillVersion = externalStatus?.bundledSkillVersion || '';
  const copyLabel = t(copiedJson ? 'agentSettings.externalAgent.copiedShort' : 'agentSettings.externalAgent.copyJson');
  const manualMcpJson = JSON.stringify(
    {
      mcpServers: {
        motusai_seed_workbench: {
          type: 'http',
          url: mcpUrl,
        },
      },
    },
    null,
    2,
  );

  const tools: ExternalToolRow[] = [
    {
      id: 'codex',
      titleKey: 'agentSettings.externalAgent.codexTitle',
      successKey: 'agentSettings.externalAgent.codexSetupSuccess',
      detected: Boolean(externalStatus?.codexDetected),
      configured: Boolean(externalStatus?.codexConfigured),
      skillInstalled: Boolean(externalStatus?.skillInstalled),
      skillVersion: externalStatus?.skillVersion ?? null,
      skillUpdateAvailable: Boolean(externalStatus?.skillUpdateAvailable),
    },
    {
      id: 'antigravity',
      titleKey: 'agentSettings.externalAgent.antigravityTitle',
      successKey: 'agentSettings.externalAgent.antigravitySetupSuccess',
      detected: Boolean(externalStatus?.antigravityDetected),
      configured: Boolean(externalStatus?.antigravityConfigured),
      skillInstalled: Boolean(externalStatus?.antigravitySkillInstalled),
      skillVersion: externalStatus?.antigravitySkillVersion ?? null,
      skillUpdateAvailable: Boolean(externalStatus?.antigravitySkillUpdateAvailable),
    },
    {
      id: 'workbuddy',
      titleKey: 'agentSettings.externalAgent.workbuddyTitle',
      successKey: 'agentSettings.externalAgent.workbuddySetupSuccess',
      detected: Boolean(externalStatus?.workbuddyDetected),
      configured: Boolean(externalStatus?.workbuddyConfigured),
      skillInstalled: Boolean(externalStatus?.workbuddySkillInstalled),
      skillVersion: externalStatus?.workbuddySkillVersion ?? null,
      skillUpdateAvailable: Boolean(externalStatus?.workbuddySkillUpdateAvailable),
    },
  ];

  const handleCopyJson = async () => {
    try {
      await copyTextToClipboard(manualMcpJson);
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 1800);
      toast.success(t('agentSettings.externalAgent.copiedJson'));
    } catch {
      toast.error(t('agentSettings.externalAgent.copyFailed'));
    }
  };

  const handleSetup = async (tool: ExternalToolRow) => {
    const invoker =
      tool.id === 'codex'
        ? window.motusSeed?.setupCodexWorkbench
        : tool.id === 'antigravity'
          ? window.motusSeed?.setupAntigravityWorkbench
          : window.motusSeed?.setupWorkbuddyWorkbench;
    if (typeof invoker !== 'function') return;
    setBusyTarget(tool.id);
    try {
      const updated = await invoker();
      setExternalStatus(updated);
      toast.success(t(tool.successKey));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyTarget(null);
    }
  };

  return (
    <section className="mx-auto w-full max-w-[730px] pt-7 seed-full-motion:animate-[rise_.25s_ease_both]">
      <section className="mb-10">
        <h2 className="mb-4 text-[14px] font-medium">{t('agentSettings.externalAgent.title')}</h2>
        <div className="rounded-[16px] border border-border bg-card px-4">
          <SettingsRow
            title={t('agentSettings.externalAgent.mcpTitle')}
            description={t('agentSettings.externalAgent.mcpDescription')}
            action={
              <Switch
                checked={workbenchMcpEnabled}
                disabled={workbenchMcpBusy || !onWorkbenchMcpChange}
                onCheckedChange={onWorkbenchMcpChange}
                aria-label={t('agentSettings.externalAgent.mcpTitle')}
              />
            }
          />
          {workbenchMcpEnabled &&
            tools.map((tool) => {
              const title = t(tool.titleKey);
              const isConfigured = tool.configured && tool.skillInstalled;
              const isUpToDate = isConfigured && !tool.skillUpdateAvailable;
              const needsUpdate = isConfigured && tool.skillUpdateAvailable;
              const isBusy = busyTarget === tool.id;
              const versionText = tool.skillVersion || bundledSkillVersion;

              const description = !externalStatus
                ? t('agentSettings.externalAgent.statusChecking')
                : isUpToDate
                  ? t('agentSettings.externalAgent.statusUpToDate', { version: versionText })
                  : needsUpdate
                    ? tool.skillVersion && bundledSkillVersion && tool.skillVersion !== bundledSkillVersion
                      ? t('agentSettings.externalAgent.statusUpdateVersion', {
                          current: tool.skillVersion,
                          latest: bundledSkillVersion,
                        })
                      : t('agentSettings.externalAgent.statusUpdateContent')
                    : tool.detected
                      ? t('agentSettings.externalAgent.statusDetectedUnconfigured')
                      : t('agentSettings.externalAgent.statusNotInstalled');

              const actionLabel = needsUpdate
                ? t('agentSettings.externalAgent.updateAction')
                : tool.detected
                  ? t('agentSettings.externalAgent.setupNowAction')
                  : t('agentSettings.externalAgent.manualSetupAction');
              const reconfigureLabel = `${title} · ${t('agentSettings.externalAgent.reconfigureTooltip')}`;

              return (
                <SettingsRow
                  key={tool.id}
                  title={title}
                  description={description}
                  titleTone="body"
                  action={
                    isUpToDate ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 text-[12px] font-medium text-emerald-600 dark:text-emerald-400">
                          <Check size={14} strokeWidth={2.2} aria-hidden="true" />
                          {t('agentSettings.externalAgent.upToDate')}
                        </span>
                        <button
                          type="button"
                          disabled={busyTarget !== null}
                          aria-label={reconfigureLabel}
                          aria-busy={isBusy || undefined}
                          title={t('agentSettings.externalAgent.reconfigureTooltip')}
                          className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 disabled:cursor-default disabled:opacity-50"
                          onClick={() => void handleSetup(tool)}
                        >
                          {isBusy ? (
                            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                          ) : (
                            <RotateCw size={13} aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    ) : (
                      <Button
                        size="sm"
                        variant={needsUpdate || tool.detected ? 'default' : 'outline'}
                        disabled={busyTarget !== null}
                        aria-label={`${title} · ${actionLabel}`}
                        aria-busy={isBusy || undefined}
                        onClick={() => void handleSetup(tool)}
                      >
                        <span className="inline-grid place-items-center">
                          <span
                            className={`${isBusy ? 'invisible ' : ''}[grid-area:1/1]`}
                            aria-hidden={isBusy || undefined}
                          >
                            {actionLabel}
                          </span>
                          {isBusy && (
                            <Loader2 size={13} className="animate-spin [grid-area:1/1]" aria-hidden="true" />
                          )}
                        </span>
                      </Button>
                    )
                  }
                />
              );
            })}
        </div>
      </section>

      {workbenchMcpEnabled && (
        <section className="mb-12">
          <div className="mb-4 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-[14px] font-medium">{t('agentSettings.externalAgent.manualTitle')}</h2>
              <p className="mt-1 text-[12px] text-muted-foreground">{t('agentSettings.externalAgent.manualDesc')}</p>
            </div>
            <button
              type="button"
              className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
              aria-label={copyLabel}
              title={copyLabel}
              onClick={() => void handleCopyJson()}
            >
              {copiedJson ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            </button>
          </div>
          <pre className="overflow-x-auto rounded-[16px] border border-border bg-card p-4 font-mono text-[12px] leading-relaxed text-foreground">
            {manualMcpJson}
          </pre>
        </section>
      )}
    </section>
  );
}

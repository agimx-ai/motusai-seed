import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Loader2 } from 'lucide-react';
import { toast } from '@motus-ai/seed-sdk';
import { Button, Switch } from '@motus-ai/seed-sdk/react';
import type { ExternalWorkbenchAgentStatus } from '../../shared/contracts';
import { seedLocalWorkbenchMcpUrl } from '../../shared/local-api';
import { SettingsRow } from '../components/SettingsControls';
import { copyTextToClipboard } from '../lib/clipboard';
import { userFacingErrorMessage } from '../lib/errors';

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
  const [busyTarget, setBusyTarget] = useState<'codex' | 'antigravity' | 'workbuddy' | null>(null);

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
  const copyLabel = t(copiedJson ? 'agentSettings.externalAgent.copiedShort' : 'agentSettings.externalAgent.copyJson');
  const setupLabel = externalStatus?.codexConfigured && externalStatus?.skillInstalled
    ? externalStatus.skillUpdateAvailable
      ? t('agentSettings.externalAgent.codexUpdate')
      : t('agentSettings.externalAgent.codexReconfigure')
    : t('agentSettings.externalAgent.codexSetup');
  const antigravitySetupLabel =
    externalStatus?.antigravityConfigured && externalStatus?.antigravitySkillInstalled
      ? externalStatus.antigravitySkillUpdateAvailable
        ? t('agentSettings.externalAgent.antigravityUpdate')
        : t('agentSettings.externalAgent.antigravityReconfigure')
      : t('agentSettings.externalAgent.antigravitySetup');
  const workbuddySetupLabel =
    externalStatus?.workbuddyConfigured && externalStatus?.workbuddySkillInstalled
      ? externalStatus.workbuddySkillUpdateAvailable
        ? t('agentSettings.externalAgent.workbuddyUpdate')
        : t('agentSettings.externalAgent.workbuddyReconfigure')
      : t('agentSettings.externalAgent.workbuddySetup');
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

  const handleSetupCodex = async () => {
    if (typeof window.motusSeed?.setupCodexWorkbench !== 'function') return;
    setBusyTarget('codex');
    try {
      const updated = await window.motusSeed.setupCodexWorkbench();
      setExternalStatus(updated);
      toast.success(t('agentSettings.externalAgent.codexSetupSuccess'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyTarget(null);
    }
  };

  const handleSetupAntigravity = async () => {
    if (typeof window.motusSeed?.setupAntigravityWorkbench !== 'function') return;
    setBusyTarget('antigravity');
    try {
      const updated = await window.motusSeed.setupAntigravityWorkbench();
      setExternalStatus(updated);
      toast.success(t('agentSettings.externalAgent.antigravitySetupSuccess'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyTarget(null);
    }
  };

  const handleSetupWorkbuddy = async () => {
    if (typeof window.motusSeed?.setupWorkbuddyWorkbench !== 'function') return;
    setBusyTarget('workbuddy');
    try {
      const updated = await window.motusSeed.setupWorkbuddyWorkbench();
      setExternalStatus(updated);
      toast.success(t('agentSettings.externalAgent.workbuddySetupSuccess'));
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
            action={
              <Switch
                checked={workbenchMcpEnabled}
                disabled={workbenchMcpBusy || !onWorkbenchMcpChange}
                onCheckedChange={onWorkbenchMcpChange}
                aria-label={t('agentSettings.externalAgent.mcpTitle')}
              />
            }
          />
          {workbenchMcpEnabled && <SettingsRow
            title={t('agentSettings.externalAgent.codexTitle')}
            titleTone="body"
            action={
              <Button
                size="sm"
                variant={
                  externalStatus?.codexConfigured && externalStatus?.skillInstalled && !externalStatus.skillUpdateAvailable
                    ? 'outline'
                    : 'default'
                }
                disabled={busyTarget !== null}
                aria-label={setupLabel}
                aria-busy={busyTarget === 'codex' || undefined}
                onClick={() => void handleSetupCodex()}
              >
                <span className="inline-grid place-items-center">
                  <span
                    className={`${busyTarget === 'codex' ? 'invisible ' : ''}[grid-area:1/1]`}
                    aria-hidden={busyTarget === 'codex' || undefined}
                  >
                    {setupLabel}
                  </span>
                  {busyTarget === 'codex' && (
                    <Loader2 size={13} className="animate-spin [grid-area:1/1]" aria-hidden="true" />
                  )}
                </span>
              </Button>
            }
          />}
          {workbenchMcpEnabled && <SettingsRow
            title={t('agentSettings.externalAgent.antigravityTitle')}
            titleTone="body"
            action={
              <Button
                size="sm"
                variant={
                  externalStatus?.antigravityConfigured &&
                  externalStatus?.antigravitySkillInstalled &&
                  !externalStatus.antigravitySkillUpdateAvailable
                    ? 'outline'
                    : 'default'
                }
                disabled={busyTarget !== null}
                aria-label={antigravitySetupLabel}
                aria-busy={busyTarget === 'antigravity' || undefined}
                onClick={() => void handleSetupAntigravity()}
              >
                <span className="inline-grid place-items-center">
                  <span
                    className={`${busyTarget === 'antigravity' ? 'invisible ' : ''}[grid-area:1/1]`}
                    aria-hidden={busyTarget === 'antigravity' || undefined}
                  >
                    {antigravitySetupLabel}
                  </span>
                  {busyTarget === 'antigravity' && (
                    <Loader2 size={13} className="animate-spin [grid-area:1/1]" aria-hidden="true" />
                  )}
                </span>
              </Button>
            }
          />}
          {workbenchMcpEnabled && <SettingsRow
            title={t('agentSettings.externalAgent.workbuddyTitle')}
            titleTone="body"
            action={
              <Button
                size="sm"
                variant={
                  externalStatus?.workbuddyConfigured &&
                  externalStatus?.workbuddySkillInstalled &&
                  !externalStatus.workbuddySkillUpdateAvailable
                    ? 'outline'
                    : 'default'
                }
                disabled={busyTarget !== null}
                aria-label={workbuddySetupLabel}
                aria-busy={busyTarget === 'workbuddy' || undefined}
                onClick={() => void handleSetupWorkbuddy()}
              >
                <span className="inline-grid place-items-center">
                  <span
                    className={`${busyTarget === 'workbuddy' ? 'invisible ' : ''}[grid-area:1/1]`}
                    aria-hidden={busyTarget === 'workbuddy' || undefined}
                  >
                    {workbuddySetupLabel}
                  </span>
                  {busyTarget === 'workbuddy' && (
                    <Loader2 size={13} className="animate-spin [grid-area:1/1]" aria-hidden="true" />
                  )}
                </span>
              </Button>
            }
          />}
        </div>
      </section>

      {workbenchMcpEnabled && <section className="mb-12">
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
      </section>}
    </section>
  );
}

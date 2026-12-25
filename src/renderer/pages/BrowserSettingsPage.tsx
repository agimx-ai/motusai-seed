import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { Input, Switch } from '@motus-ai/seed-sdk/react';
import type { BrowserGlowPreset, BrowserSettingsState } from '../../shared/browser-work';
import { SettingsRow } from '../components/SettingsControls';
import { userFacingErrorMessage } from '../lib/errors';

const DEFAULT_BROWSER_SETTINGS: BrowserSettingsState = {
  homeUrl: '',
  autoPromptSavePassword: true,
  executorModelProfileId: '',
  defaultDevicePreset: 'desktop',
  glowPreset: 'aurora',
};

const GLOW_PRESET_OPTIONS: Array<{
  id: BrowserGlowPreset;
  name: string;
  labelKey: string;
  descKey: string;
  orbGradient: string;
  barGradient: string;
}> = [
  {
    id: 'aurora',
    name: 'Aurora',
    labelKey: 'browserSettings.glowPresets.aurora.label',
    descKey: 'browserSettings.glowPresets.aurora.desc',
    orbGradient: 'radial-gradient(circle at 30% 30%, #508cff 0%, #a06eff 42%, #ff6eb4 74%, #ffbe8c 100%)',
    barGradient: 'linear-gradient(90deg, rgb(80,140,255), rgb(160,110,255), rgb(255,110,180), rgb(255,190,140))',
  },
  {
    id: 'halo',
    name: 'Halo',
    labelKey: 'browserSettings.glowPresets.halo.label',
    descKey: 'browserSettings.glowPresets.halo.desc',
    orbGradient: 'radial-gradient(circle at 30% 30%, #ff963c 0%, #ffbe46 46%, #ffe178 78%, #fff5d2 100%)',
    barGradient: 'linear-gradient(90deg, rgb(255,150,60), rgb(255,190,70), rgb(255,225,120), rgb(255,245,210))',
  },
  {
    id: 'frost',
    name: 'Frost',
    labelKey: 'browserSettings.glowPresets.frost.label',
    descKey: 'browserSettings.glowPresets.frost.desc',
    orbGradient: 'radial-gradient(circle at 30% 30%, #50dcaf 0%, #46c3e1 46%, #b4f096 78%, #ebfff5 100%)',
    barGradient: 'linear-gradient(90deg, rgb(80,220,175), rgb(70,195,225), rgb(180,240,150), rgb(235,255,245))',
  },
  {
    id: 'spark',
    name: 'Spark',
    labelKey: 'browserSettings.glowPresets.spark.label',
    descKey: 'browserSettings.glowPresets.spark.desc',
    orbGradient: 'radial-gradient(circle at 30% 30%, #8c64ff 0%, #c882ff 45%, #ffc86e 78%, #ffebaa 100%)',
    barGradient: 'linear-gradient(90deg, rgb(140,100,255), rgb(200,130,255), rgb(255,200,110), rgb(255,235,170))',
  },
];

export function BrowserSettingsPage() {
  const { t } = useTranslation();
  const [settings, setSettings] = useState<BrowserSettingsState>(DEFAULT_BROWSER_SETTINGS);
  const [homeUrlDraft, setHomeUrlDraft] = useState('');
  const lastSyncedHomeUrlRef = useRef('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const api = window.motusSeed;
    if (!api) return undefined;

    void api
      .browserWorkGetState()
      .then((snap) => {
        if (!active) return;
        const nextUrl = snap.settings.homeUrl ?? '';
        lastSyncedHomeUrlRef.current = nextUrl;
        setSettings(snap.settings);
        setHomeUrlDraft(nextUrl);
      })
      .catch(() => undefined);

    const unsubscribe = api.subscribe((event) => {
      if (event.type === 'browser_work.changed') {
        const nextUrl = event.state.settings.homeUrl ?? '';
        const prevSynced = lastSyncedHomeUrlRef.current;
        lastSyncedHomeUrlRef.current = nextUrl;
        setSettings(event.state.settings);
        setHomeUrlDraft((prev) => (prev === prevSynced ? nextUrl : prev));
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const updateSettings = async (patch: Partial<BrowserSettingsState>) => {
    const api = window.motusSeed;
    if (!api) return;
    setSaving(true);
    try {
      const next = await api.browserWorkUpdateSettings(patch);
      setSettings(next);
      if ('homeUrl' in patch) {
        const nextUrl = next.homeUrl ?? '';
        lastSyncedHomeUrlRef.current = nextUrl;
        setHomeUrlDraft(nextUrl);
      }
      toast.success(t('notifications.settingUpdated'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setSaving(false);
    }
  };

  const commitHomeUrl = () => {
    const nextUrl = homeUrlDraft.trim();
    if (nextUrl === (settings.homeUrl ?? '').trim()) return;
    void updateSettings({ homeUrl: nextUrl });
  };

  return (
    <section className="mx-auto w-full max-w-[730px] pt-7 pb-12 seed-full-motion:animate-[rise_.25s_ease_both]">
      <section className="mb-10">
        <h2 className="mb-4 text-[14px] font-medium">{t('browserSettings.glowPresetTitle')}</h2>
        <div className="rounded-[16px] border border-border bg-card p-4">
          <div
            role="radiogroup"
            aria-label={t('browserSettings.glowPresetTitle')}
            className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
          >
              {GLOW_PRESET_OPTIONS.map((preset, index) => {
                const selected = (settings.glowPreset ?? 'aurora') === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    tabIndex={selected ? 0 : -1}
                    disabled={saving}
                    onClick={() => void updateSettings({ glowPreset: preset.id })}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                        event.preventDefault();
                        void updateSettings({
                          glowPreset: GLOW_PRESET_OPTIONS[(index + 1) % GLOW_PRESET_OPTIONS.length]!.id,
                        });
                      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                        event.preventDefault();
                        void updateSettings({
                          glowPreset:
                            GLOW_PRESET_OPTIONS[
                              (index - 1 + GLOW_PRESET_OPTIONS.length) % GLOW_PRESET_OPTIONS.length
                            ]!.id,
                        });
                      }
                    }}
                    className={`relative flex cursor-pointer flex-col items-start gap-1.5 overflow-hidden rounded-[10px] px-3 py-2.5 text-left transition-colors outline-none after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:border-2 after:content-[''] disabled:opacity-60 ${
                      selected
                        ? 'bg-background after:border-[#3c82f6]'
                        : 'bg-background hover:shadow-[0_0_0_1px_var(--input)] after:border-border/80'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5">
                        <span
                          className="inline-block h-3.5 w-3.5 shrink-0 rounded-full shadow-inner ring-1 ring-black/10"
                          style={{ background: preset.orbGradient }}
                        />
                        <span className="text-[12.5px] font-medium text-foreground">{preset.name}</span>
                      </span>
                      <span className="text-[11px] text-muted-foreground">{t(preset.labelKey)}</span>
                    </div>
                    <div
                      className="h-1 w-full rounded-full opacity-85"
                      style={{ background: preset.barGradient }}
                    />
                    <span className="text-[11px] text-muted-foreground">{t(preset.descKey)}</span>
                  </button>
                );
              })}
          </div>
        </div>
      </section>

      <section className="mb-10">
        <h2 className="mb-4 text-[14px] font-medium">{t('browserSettings.browsingSection')}</h2>
        <div className="rounded-[16px] border border-border bg-card px-5">
          <SettingsRow
            title={t('browserSettings.homeUrlTitle')}
            description={t('browserSettings.homeUrlDescription')}
            action={
              <Input
                type="text"
                size="sm"
                className="w-[240px] text-[13px]"
                aria-label={t('browserSettings.homeUrlTitle')}
                value={homeUrlDraft}
                onChange={(e) => setHomeUrlDraft(e.target.value)}
                onBlur={commitHomeUrl}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                placeholder={t('browserSettings.homeUrlPlaceholder')}
              />
            }
          />
          <SettingsRow
            title={t('browserSettings.autoPromptSavePasswordTitle')}
            description={t('browserSettings.autoPromptSavePasswordDescription')}
            action={
              <Switch
                aria-label={t('browserSettings.autoPromptSavePasswordTitle')}
                checked={settings.autoPromptSavePassword}
                disabled={saving}
                onCheckedChange={(checked) => void updateSettings({ autoPromptSavePassword: checked })}
              />
            }
          />
        </div>
      </section>
    </section>
  );
}

import { Loader2, Pencil, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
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
import {
  KEYBOARD_SHORTCUT_ACTION_IDS,
  findShortcutConflict,
  formatShortcutForDisplay,
  normalizeShortcutFromEvent,
  setShortcutRecordingActive,
  useKeyboardShortcuts,
  type KeyboardShortcutActionId,
} from '../hooks/use-keyboard-shortcuts';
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
  const { bindings, setShortcut, resetAll, hasCustom } = useKeyboardShortcuts(snapshot.platform);
  const [shortcutQuery, setShortcutQuery] = useState('');
  const [recordingActionId, setRecordingActionId] = useState<KeyboardShortcutActionId | null>(null);

  const requiredModifierHint =
    snapshot.platform === 'darwin'
      ? '⌘ / ⌃ / ⌥'
      : snapshot.platform === 'win32'
        ? 'Ctrl / Alt / Win'
        : 'Ctrl / Alt / Super';

  useEffect(() => {
    setShortcutRecordingActive(recordingActionId !== null);
    if (!recordingActionId) return;

    const handleCapture = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (event.key === 'Escape') {
        setRecordingActionId(null);
        return;
      }

      const normalized = normalizeShortcutFromEvent(event, snapshot.platform);
      if (!normalized) {
        if (!['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) {
          toast.info(t('settings.shortcutsRequireModifier', { modifiers: requiredModifierHint }));
        }
        return;
      }

      const conflictId = findShortcutConflict(bindings, recordingActionId, normalized, snapshot.platform);
      if (conflictId) {
        toast.warning(
          t('settings.shortcutsConflict', {
            other: t(`settings.shortcutActions.${conflictId}.title`),
          }),
        );
        return;
      }

      setShortcut(recordingActionId, normalized);
      setRecordingActionId(null);
    };

    window.addEventListener('keydown', handleCapture, true);
    return () => {
      window.removeEventListener('keydown', handleCapture, true);
      setShortcutRecordingActive(false);
    };
  }, [bindings, recordingActionId, requiredModifierHint, setShortcut, snapshot.platform, t]);

  useEffect(() => () => setShortcutRecordingActive(false), []);

  const filteredShortcutIds = useMemo(() => {
    const q = shortcutQuery.trim().toLowerCase();
    if (!q) return KEYBOARD_SHORTCUT_ACTION_IDS;
    return KEYBOARD_SHORTCUT_ACTION_IDS.filter((id) => {
      const title = t(`settings.shortcutActions.${id}.title`).toLowerCase();
      const description = t(`settings.shortcutActions.${id}.description`).toLowerCase();
      const keycaps = formatShortcutForDisplay(bindings[id], snapshot.platform).join(' ').toLowerCase();
      const raw = (bindings[id] || '').toLowerCase();
      return title.includes(q) || description.includes(q) || keycaps.includes(q) || raw.includes(q);
    });
  }, [bindings, shortcutQuery, snapshot.platform, t]);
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
                <SelectTrigger className="h-8 w-[160px] text-[13px]" aria-label={t('settings.language')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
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
      <section className="mb-12" aria-label={t('settings.shortcuts')}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-medium">{t('settings.shortcuts')}</h2>
            <p className="mt-0.5 text-[12px] text-muted-foreground">{t('settings.shortcutsDescription')}</p>
          </div>
          {hasCustom && (
            <button
              type="button"
              onClick={() => {
                setRecordingActionId(null);
                resetAll();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <RotateCcw className="size-3" />
              <span>{t('settings.shortcutsResetAll')}</span>
            </button>
          )}
        </div>
        <div className="mb-3 flex h-9 items-center gap-2 rounded-[12px] border border-border bg-card px-3 focus-within:border-ring">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="search"
            value={shortcutQuery}
            onChange={(event) => setShortcutQuery(event.target.value)}
            placeholder={t('settings.shortcutsSearchPlaceholder')}
            aria-label={t('settings.shortcutsSearchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {shortcutQuery && (
            <button
              type="button"
              onClick={() => setShortcutQuery('')}
              aria-label={t('workbench.importModal.cancel')}
              className="grid size-5 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>
        <div className="rounded-[16px] border border-border bg-card px-4">
          {filteredShortcutIds.length === 0 ? (
            <div className="py-6 text-center text-[12px] text-muted-foreground">
              {t('settings.shortcutsNoMatches')}
            </div>
          ) : (
            filteredShortcutIds.map((actionId) => {
              const title = t(`settings.shortcutActions.${actionId}.title`);
              const description = t(`settings.shortcutActions.${actionId}.description`);
              const isRecording = recordingActionId === actionId;
              const currentBinding = bindings[actionId];
              const keyTokens = formatShortcutForDisplay(currentBinding, snapshot.platform);
              return (
                <div
                  key={actionId}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-border py-3.5 last:border-b-0"
                >
                  <div className="min-w-0">
                    <strong className="block text-[13px] font-medium text-foreground">{title}</strong>
                    <p className="mt-1 truncate text-[12px] text-muted-foreground">{description}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {isRecording ? (
                      <button
                        type="button"
                        onClick={() => setRecordingActionId(null)}
                        className="inline-flex h-7 animate-pulse items-center rounded-md border border-[#007aff]/60 bg-[#007aff]/10 px-2.5 text-[12px] font-medium text-[#007aff] dark:border-[#0a84ff]/60 dark:text-[#0a84ff]"
                      >
                        {t('settings.shortcutsRecording')}
                      </button>
                    ) : keyTokens.length > 0 ? (
                      <div className="inline-flex h-7 items-center gap-1 rounded-md border border-border/80 bg-muted/65 px-2 text-[12px] font-medium text-foreground">
                        {keyTokens.map((token, idx) => (
                          <span key={`${token}-${idx}`} className="inline-flex items-center gap-1">
                            {idx > 0 && snapshot.platform !== 'darwin' && (
                              <span className="text-[10px] text-muted-foreground">+</span>
                            )}
                            <kbd className="font-sans leading-none">{token}</kbd>
                          </span>
                        ))}
                      </div>
                    ) : (
                      <span className="text-[12px] text-muted-foreground">{t('settings.shortcutsUnassigned')}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setRecordingActionId(isRecording ? null : actionId)}
                      title={t('settings.shortcutsEdit', { name: title })}
                      aria-label={t('settings.shortcutsEdit', { name: title })}
                      className={`grid size-7 place-items-center rounded-md transition-colors ${
                        isRecording
                          ? 'bg-[#007aff]/15 text-[#007aff] dark:text-[#0a84ff]'
                          : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                      }`}
                    >
                      <Pencil className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={!currentBinding}
                      onClick={() => {
                        if (isRecording) setRecordingActionId(null);
                        setShortcut(actionId, null);
                      }}
                      title={t('settings.shortcutsClear', { name: title })}
                      aria-label={t('settings.shortcutsClear', { name: title })}
                      className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-30"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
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

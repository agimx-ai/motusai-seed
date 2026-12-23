import { Pencil, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  KEYBOARD_SHORTCUT_ACTION_IDS,
  findShortcutConflict,
  formatShortcutForDisplay,
  hasCustomKeyboardShortcuts,
  normalizeShortcutFromEvent,
  setShortcutRecordingActive,
  useKeyboardShortcuts,
  type KeyboardShortcutActionId,
} from '../hooks/use-keyboard-shortcuts';

export function ShortcutsPage({
  platform,
  xiaoheiEnabled = true,
}: {
  platform: NodeJS.Platform;
  xiaoheiEnabled?: boolean;
}) {
  const { t } = useTranslation();
  const { bindings, setShortcut, resetAll } = useKeyboardShortcuts(platform);
  const [shortcutQuery, setShortcutQuery] = useState('');
  const [recordingActionId, setRecordingActionId] = useState<KeyboardShortcutActionId | null>(null);

  const visibleShortcutIds = useMemo(
    () =>
      xiaoheiEnabled
        ? KEYBOARD_SHORTCUT_ACTION_IDS
        : KEYBOARD_SHORTCUT_ACTION_IDS.filter((id) => id !== 'openPersonalAgent'),
    [xiaoheiEnabled],
  );
  const hasCustom = hasCustomKeyboardShortcuts(bindings, platform, visibleShortcutIds);

  const requiredModifierHint =
    platform === 'darwin'
      ? '⌘ / ⌃ / ⌥'
      : platform === 'win32'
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

      const normalized = normalizeShortcutFromEvent(event, platform);
      if (!normalized) {
        if (!['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key)) {
          toast.info(t('settings.shortcutsRequireModifier', { modifiers: requiredModifierHint }));
        }
        return;
      }

      const conflictId = findShortcutConflict(
        bindings,
        recordingActionId,
        normalized,
        platform,
        visibleShortcutIds,
      );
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
  }, [bindings, recordingActionId, requiredModifierHint, setShortcut, platform, t, visibleShortcutIds]);

  useEffect(() => () => setShortcutRecordingActive(false), []);

  const filteredShortcutIds = useMemo(() => {
    const q = shortcutQuery.trim().toLowerCase();
    if (!q) return visibleShortcutIds;
    return visibleShortcutIds.filter((id) => {
      const title = t(`settings.shortcutActions.${id}.title`).toLowerCase();
      const description = t(`settings.shortcutActions.${id}.description`).toLowerCase();
      const keycaps = formatShortcutForDisplay(bindings[id], platform).join(' ').toLowerCase();
      const raw = (bindings[id] || '').toLowerCase();
      return title.includes(q) || description.includes(q) || keycaps.includes(q) || raw.includes(q);
    });
  }, [bindings, shortcutQuery, platform, t, visibleShortcutIds]);

  return (
    <section
      className="mx-auto w-full max-w-[730px] pt-7 seed-full-motion:animate-[rise_.25s_ease_both]"
      aria-label={t('settings.shortcuts')}
    >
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
            const keyTokens = formatShortcutForDisplay(currentBinding, platform);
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
                          {idx > 0 && platform !== 'darwin' && (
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
  );
}

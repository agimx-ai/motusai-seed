import { useCallback, useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type {
  SeedInstalledPlugin,
  SeedThemeBindings,
  SeedThemePreference,
} from '../../../shared/contracts';
import { getLiquidGlassFloatingStyle } from '../../components/LiquidGlass';
import { useTheme } from '../../hooks/use-theme';
import { useReducedMotion } from '../../hooks/use-reduced-motion';

/**
 * Transparent native input shield layered directly over an AI-driven Delegate webpage
 * (below the floating composer capsule and top-bar popovers).
 *
 * Prevents accidental human mouse clicks, wheel scrolling, context menus, and stray typing
 * from disrupting active AI / Playbook runs without interfering with CDP input dispatch
 * or target-page DOM / screenshots. Clicking anywhere on the locked page displays a subtle
 * non-interactive floating status pill (take-over controls live solely in the bottom capsule).
 */
export function BrowserInputShieldOverlay() {
  const { t } = useTranslation();
  const [themePreference, setThemePreference] = useState<SeedThemePreference>('system');
  const [themeBindings, setThemeBindings] = useState<SeedThemeBindings | undefined>(undefined);
  const [plugins, setPlugins] = useState<SeedInstalledPlugin[] | undefined>(undefined);
  const { resolvedTheme } = useTheme(themePreference, { bindings: themeBindings, plugins });
  const reducedMotion = useReducedMotion();
  const [hintVisible, setHintVisible] = useState(false);
  const hideTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const applySnapshot = (snap?: {
      themePreference?: SeedThemePreference;
      themeBindings?: SeedThemeBindings;
      plugins?: SeedInstalledPlugin[];
    }) => {
      if (!snap) return;
      if (snap.themePreference) setThemePreference(snap.themePreference);
      if (snap.themeBindings !== undefined) setThemeBindings(snap.themeBindings);
      if (snap.plugins) setPlugins(snap.plugins);
    };

    void window.motusSeed?.snapshot?.().then(applySnapshot).catch(() => undefined);
    const unsub = window.motusSeed?.subscribe?.((ev) => {
      if (ev.type === 'snapshot.changed') {
        applySnapshot(ev.snapshot);
      }
    });
    return () => unsub?.();
  }, []);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      setHintVisible(false);
      hideTimerRef.current = null;
    }, 3200);
  }, [clearHideTimer]);

  const revealHint = useCallback(() => {
    setHintVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  useEffect(() => {
    return () => clearHideTimer();
  }, [clearHideTimer]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Allow system / OS shortcuts (Cmd+Q, Cmd+H, Cmd+M, etc.) to propagate cleanly.
      if (event.metaKey || event.ctrlKey) return;
      event.preventDefault();
      event.stopPropagation();
      revealHint();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [revealHint]);

  const handleBlockedInteraction = useCallback(
    (event: React.SyntheticEvent) => {
      event.preventDefault();
      event.stopPropagation();
      revealHint();
    },
    [revealHint],
  );

  return (
    <div
      data-browser-input-shield="true"
      aria-label={t('browserWork.shield.ariaLabel')}
      onMouseDown={handleBlockedInteraction}
      onClick={handleBlockedInteraction}
      onDoubleClick={handleBlockedInteraction}
      onContextMenu={handleBlockedInteraction}
      onWheel={handleBlockedInteraction}
      className="fixed inset-0 select-none overflow-hidden bg-transparent"
    >
      <div
        style={getLiquidGlassFloatingStyle(resolvedTheme, 'pill')}
        className={`pointer-events-none fixed left-1/2 top-3.5 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground ${
          reducedMotion ? '' : 'transition-all duration-200 ease-out'
        } ${
          hintVisible
            ? 'translate-y-0 opacity-100'
            : '-translate-y-2 opacity-0'
        }`}
        role="status"
        aria-live="polite"
      >
        <Lock size={13} strokeWidth={2} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="whitespace-nowrap">{t('browserWork.shield.lockedHint')}</span>
      </div>
    </div>
  );
}

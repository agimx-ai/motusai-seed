import { useCallback, useEffect, useRef, useState } from 'react';
import { Lock, Hand } from 'lucide-react';
import { Button } from '@motus-ai/seed-sdk/react';
import { useTranslation } from 'react-i18next';
import {
  getLiquidGlassFloatingStyle,
  useResolvedGlassAppearance,
} from '../../components/LiquidGlass';
import { useTheme } from '../../hooks/use-theme';
import { useReducedMotion } from '../../hooks/use-reduced-motion';

/**
 * Transparent native input shield layered directly over an AI-driven Delegate webpage
 * (below the floating composer capsule and top-bar popovers).
 *
 * Prevents accidental human mouse clicks, wheel scrolling, context menus, and stray typing
 * from disrupting active AI / Playbook runs without interfering with CDP input dispatch
 * or target-page DOM / screenshots. Clicking anywhere on the locked page displays a subtle
 * floating hint pill with a one-click "Take over" button.
 */
export function BrowserInputShieldOverlay() {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const glassAppearance = useResolvedGlassAppearance(resolvedTheme);
  const reducedMotion = useReducedMotion();
  const [hintVisible, setHintVisible] = useState(false);
  const [takingOver, setTakingOver] = useState(false);
  const hideTimerRef = useRef<number | null>(null);
  const pillHoveredRef = useRef(false);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    hideTimerRef.current = window.setTimeout(() => {
      if (!pillHoveredRef.current) {
        setHintVisible(false);
      }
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

  const handleTakeOver = useCallback(async () => {
    if (takingOver) return;
    setTakingOver(true);
    clearHideTimer();
    try {
      await window.motusSeed.browserWorkSetAgentPaused(true);
      setHintVisible(false);
    } finally {
      setTakingOver(false);
    }
  }, [clearHideTimer, takingOver]);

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
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => {
          pillHoveredRef.current = true;
          clearHideTimer();
        }}
        onMouseLeave={() => {
          pillHoveredRef.current = false;
          scheduleHide();
        }}
        style={getLiquidGlassFloatingStyle(glassAppearance, {
          radius: 999,
          elevated: true,
        })}
        className={`pointer-events-auto fixed left-1/2 top-3.5 z-10 flex -translate-x-1/2 items-center gap-2.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium text-foreground ${
          reducedMotion ? '' : 'transition-all duration-200 ease-out'
        } ${
          hintVisible
            ? 'translate-y-0 opacity-100'
            : 'pointer-events-none -translate-y-2 opacity-0'
        }`}
        role="status"
        aria-live="polite"
      >
        <Lock size={13} strokeWidth={2} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="whitespace-nowrap">{t('browserWork.shield.lockedHint')}</span>
        <Button
          type="button"
          size="xs"
          variant="default"
          disabled={takingOver}
          onClick={() => void handleTakeOver()}
          className="h-6 rounded-full px-2.5 text-[11.5px] font-medium"
        >
          <Hand size={11.5} aria-hidden="true" />
          <span>{t('browserWork.shield.takeOverAction')}</span>
        </Button>
      </div>
    </div>
  );
}

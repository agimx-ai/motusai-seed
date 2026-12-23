import type { QuitConfirmHudState } from '../../../shared/quit-confirm';

type QuitConfirmBridge = {
  subscribe: (listener: (state: QuitConfirmHudState) => void) => () => void;
};

const RING_RADIUS = 16;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

const hudEl = document.getElementById('hud');
const ringEl = document.getElementById('ring-progress');
const prefixEl = document.getElementById('prefix');
const suffixEl = document.getElementById('suffix');
const subtitleTextEl = document.getElementById('subtitle-text');

let rafId = 0;

if (ringEl) {
  ringEl.style.strokeDasharray = `${RING_CIRCUMFERENCE.toFixed(3)}`;
  ringEl.style.strokeDashoffset = `${RING_CIRCUMFERENCE.toFixed(3)}`;
}

function stopRingAnimation(): void {
  if (rafId) {
    window.cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function setRingFraction(fraction: number): void {
  if (!ringEl) return;
  const clamped = Math.max(0, Math.min(1, fraction));
  const offset = RING_CIRCUMFERENCE * (1 - clamped);
  ringEl.style.strokeDashoffset = `${offset.toFixed(3)}`;
}

function applyCopy(state: QuitConfirmHudState): void {
  const isEn = state.locale === 'en-US';
  document.documentElement.lang = isEn ? 'en' : 'zh-CN';
  const appName = state.displayName || (isEn ? 'MotusAI Seed' : 'MotusAI 小黑');

  if (prefixEl && suffixEl) {
    if (isEn) {
      prefixEl.textContent = 'Press';
      suffixEl.textContent = `again to quit ${appName}`;
    } else {
      prefixEl.textContent = '再按一次';
      suffixEl.textContent = `退出 ${appName}`;
    }
  }

  if (subtitleTextEl) {
    subtitleTextEl.textContent = isEn ? 'Meeting recording in progress' : '当前正在面聊录音';
  }
}

function applyState(state: QuitConfirmHudState): void {
  document.documentElement.dataset.theme = state.theme === 'dark' ? 'dark' : 'light';
  applyCopy(state);

  if (hudEl) {
    hudEl.classList.toggle('has-subtitle', Boolean(state.recordingActive));
    if (state.visible && !hudEl.classList.contains('is-visible')) {
      void hudEl.offsetWidth;
    }
    hudEl.classList.toggle('is-visible', Boolean(state.visible));
  }

  stopRingAnimation();

  if (state.visible) {
    const duration = Math.max(200, state.confirmWindowMs || 1500);
    const initialElapsed = Math.max(0, state.elapsedMs || 0);
    const syncedAt = performance.now();
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      setRingFraction(1);
      return;
    }

    const tick = (now: number) => {
      const remaining = Math.max(0, 1 - (initialElapsed + (now - syncedAt)) / duration);
      setRingFraction(remaining);
      if (remaining > 0) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    setRingFraction(Math.max(0, 1 - initialElapsed / duration));
    rafId = window.requestAnimationFrame(tick);
    return;
  }

  setRingFraction(0);
}

const bridge = (window as unknown as { quitConfirmHud?: QuitConfirmBridge }).quitConfirmHud;
bridge?.subscribe(applyState);

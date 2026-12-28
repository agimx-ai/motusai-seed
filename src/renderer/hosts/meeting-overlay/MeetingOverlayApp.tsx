import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Play, Power, X } from 'lucide-react';
import {
  resolveMeetingOverlayVisualState,
  type MeetingOverlayState,
  type MeetingOverlayVisualState,
} from '../../../shared/meeting';

type OverlayBridge = {
  getState: () => Promise<MeetingOverlayState>;
  subscribe: (listener: (state: MeetingOverlayState) => void) => () => void;
  subscribeAudioLevel?: (listener: (level: number) => void) => () => void;
  startReady: () => Promise<unknown>;
  pause: () => Promise<unknown>;
  resume: () => Promise<unknown>;
  stop: () => Promise<unknown>;
  setMode: (mode: 'pill' | 'ball') => Promise<MeetingOverlayState>;
  openMain: () => Promise<void>;
  dismissReady: () => Promise<void>;
  startDrag?: (deltaX: number, deltaY: number) => void;
  moveDrag?: () => void;
  endDrag?: () => void;
};

const DRAG_THRESHOLD_PX = 4;

export function formatOverlayDuration(durationMs: number): string {
  const totalSec = Math.max(0, Math.floor((Number.isFinite(durationMs) ? durationMs : 0) / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

const bridge = (): OverlayBridge | undefined =>
  (window as unknown as { meetingOverlay?: OverlayBridge }).meetingOverlay;

const defaultState: MeetingOverlayState = {
  visible: false,
  mode: 'ball',
  dockSide: 'right',
  theme: 'light',
  locale: 'zh-CN',
  meetingId: null,
  title: '',
  status: 'idle',
  transcriptionState: 'idle',
  source: 'microphone',
  durationMs: 0,
  audioLevel: 0,
  readyPrompt: false,
};

const BUBBLE_GRADIENTS: Record<MeetingOverlayVisualState, readonly [string, string, string]> = {
  recording: ['#4594FF', '#4D9CFF', '#5CA6FF'],
  paused: ['#8F96A3', '#9CA3AF', '#ACB2BD'],
  reconnecting: ['#ED9008', '#F59E0B', '#FBBF24'],
  disconnected: ['#E04347', '#EF4F53', '#F56565'],
};

function SeedBubbleIcon({
  variant = 'recording',
  className,
}: {
  variant?: MeetingOverlayVisualState;
  className?: string;
}) {
  const [c0, c1, c2] = BUBBLE_GRADIENTS[variant];
  const gradId = `seedBubbleGrad-${variant}`;
  return (
    <span className={`relative inline-flex items-center justify-center ${className ?? ''}`}>
      <svg
        width="23"
        height="23.5"
        viewBox="0 0 23 23.5"
        fill="none"
        aria-hidden="true"
        className={variant === 'reconnecting' ? 'animate-pulse motion-reduce:animate-none' : undefined}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="23" y2="19.5" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor={c0} />
            <stop offset="50%" stopColor={c1} />
            <stop offset="100%" stopColor={c2} />
          </linearGradient>
        </defs>
        <path
          d="M3.8 0H19.2A3.8 3.8 0 0 1 23 3.8V15.7A3.8 3.8 0 0 1 19.2 19.5H10.7L6.9 23.05C6.55 23.4 6.0 23.15 6.0 22.65V19.5H3.8A3.8 3.8 0 0 1 0 15.7V3.8A3.8 3.8 0 0 1 3.8 0Z"
          fill={`url(#${gradId})`}
        />
        <path
          d="M11.6 0L8.95 11.15Q8.75 12.05 9.65 12.05H11.75V19.5"
          stroke="white"
          strokeWidth="1.25"
          strokeLinecap="butt"
          strokeLinejoin="round"
        />
        <circle cx="15.6" cy="7.3" r="1.45" fill="white" />
      </svg>
      {variant === 'disconnected' && (
        <span
          aria-hidden="true"
          className="absolute -right-[5px] -bottom-[2px] flex h-[13px] w-[13px] items-center justify-center rounded-full border-[1.5px] border-white bg-[#DC2626] text-white shadow-[0_1px_2px_rgba(0,0,0,0.2)] dark:border-[#1E1F24] dark:bg-[#EF4444]"
        >
          <svg width="7" height="7" viewBox="0 0 8 8" fill="none">
            <path d="M1.8 1.8L6.2 6.2M6.2 1.8L1.8 6.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          </svg>
        </span>
      )}
    </span>
  );
}

const BASE_WAVE_BARS = [2, 2, 6, 14, 2, 14, 6, 2, 2] as const;
const REST_WAVE_BARS = [2, 2, 4.5, 9.5, 2, 9.5, 4.5, 2, 2] as const;
const PAUSED_WAVE_BARS = [2, 2, 4, 8, 2, 8, 4, 2, 2] as const;
const DISCONNECTED_WAVE_BARS = [2, 2, 2.5, 3, 2, 3, 2.5, 2, 2] as const;

export function MeetingOverlayApp() {
  const [state, setState] = useState<MeetingOverlayState>(defaultState);
  const [transitionsEnabled, setTransitionsEnabled] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const levelRef = useRef(0);
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const capsuleRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startScreenX: number;
    startScreenY: number;
    dragging: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const suppressResetTimerRef = useRef<number | null>(null);

  const finishDrag = useCallback(() => {
    const active = dragRef.current;
    if (!active) return;
    dragRef.current = null;
    if (active.dragging) {
      try {
        if (capsuleRef.current?.hasPointerCapture?.(active.pointerId)) {
          capsuleRef.current.releasePointerCapture(active.pointerId);
        }
      } catch {
        // ignore synthetic events
      }
      setIsDragging(false);
      bridge()?.endDrag?.();
      if (suppressResetTimerRef.current !== null) {
        window.clearTimeout(suppressResetTimerRef.current);
      }
      suppressResetTimerRef.current = window.setTimeout(() => {
        suppressClickRef.current = false;
        suppressResetTimerRef.current = null;
      }, 0);
    }
  }, []);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const active = dragRef.current;
      if (!active || e.pointerId !== active.pointerId) return;
      if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
        finishDrag();
        return;
      }
      const dx = e.screenX - active.startScreenX;
      const dy = e.screenY - active.startScreenY;
      if (!active.dragging) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
        active.dragging = true;
        suppressClickRef.current = true;
        setIsDragging(true);
        try {
          capsuleRef.current?.setPointerCapture?.(active.pointerId);
        } catch {
          // ignore synthetic events
        }
        bridge()?.startDrag?.(dx, dy);
        return;
      }
      bridge()?.moveDrag?.();
    };

    const onPointerEnd = (e: PointerEvent) => {
      const active = dragRef.current;
      if (!active || e.pointerId !== active.pointerId) return;
      finishDrag();
    };

    const onBlur = () => finishDrag();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') finishDrag();
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerEnd);
    window.addEventListener('pointercancel', onPointerEnd);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerEnd);
      window.removeEventListener('pointercancel', onPointerEnd);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKeyDown);
      finishDrag();
      if (suppressResetTimerRef.current !== null) {
        window.clearTimeout(suppressResetTimerRef.current);
        suppressResetTimerRef.current = null;
      }
    };
  }, [finishDrag]);

  const handleCapsulePointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    suppressClickRef.current = false;
    dragRef.current = {
      pointerId: e.pointerId,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      dragging: false,
    };
  }, []);

  const handleCapsuleClickCapture = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    suppressClickRef.current = false;
  }, []);

  const handleCapsuleLostPointerCapture = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!dragRef.current?.dragging) return;
      // On Windows WS_EX_NOACTIVATE windows, SetWindowPos during drag can drop pointer capture while
      // the primary button is still pressed; only finish if the mouse button is no longer held.
      if (e.pointerType === 'mouse' && (e.buttons & 1) !== 0) return;
      finishDrag();
    },
    [finishDrag],
  );

  const handleCapsuleDoubleClick = useCallback((e: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    void bridge()?.openMain();
  }, []);

  useEffect(() => {
    const api = bridge();
    if (!api) return;
    void api
      .getState()
      .then((initial) => {
        levelRef.current = initial.audioLevel;
        setState(initial);
      })
      .catch(() => undefined);
    const unsubState = api.subscribe((next) => {
      levelRef.current = next.audioLevel;
      setState(next);
    });
    const unsubLevel = api.subscribeAudioLevel?.((level) => {
      levelRef.current = level;
    });
    return () => {
      unsubState();
      unsubLevel?.();
    };
  }, []);

  useEffect(() => {
    const isDark = state.theme === 'dark';
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', isDark);
  }, [state.theme]);

  useEffect(() => {
    if (!state.visible) {
      setTransitionsEnabled(false);
      return;
    }
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setTransitionsEnabled(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
    };
  }, [state.visible]);

  const visualState = resolveMeetingOverlayVisualState(state.status, state.transcriptionState ?? 'idle');

  useEffect(() => {
    if (!state.visible) return;
    if (visualState === 'paused') {
      for (let i = 0; i < PAUSED_WAVE_BARS.length; i += 1) {
        const el = barRefs.current[i];
        if (el) el.style.height = `${PAUSED_WAVE_BARS[i]}px`;
      }
      return;
    }
    if (visualState === 'disconnected') {
      for (let i = 0; i < DISCONNECTED_WAVE_BARS.length; i += 1) {
        const el = barRefs.current[i];
        if (el) el.style.height = `${DISCONNECTED_WAVE_BARS[i]}px`;
      }
      return;
    }

    let rafId = 0;
    let smoothed = Math.max(0, Math.min(1, levelRef.current));

    const frame = (now: number) => {
      const t = now * 0.008;

      if (visualState === 'reconnecting') {
        for (let idx = 0; idx < BASE_WAVE_BARS.length; idx += 1) {
          const el = barRefs.current[idx];
          if (!el) continue;
          const wave = 0.5 + 0.5 * Math.sin(t * 0.7 - idx * 0.6);
          const h = PAUSED_WAVE_BARS[idx]! * 0.75 + wave * (idx === 3 || idx === 5 ? 3.5 : 1.5);
          el.style.height = `${Math.max(2, Math.min(12, h)).toFixed(1)}px`;
        }
        rafId = window.requestAnimationFrame(frame);
        return;
      }

      const raw = Math.max(0, Math.min(1, levelRef.current));
      const alpha = raw > smoothed ? 0.38 : 0.12;
      smoothed += (raw - smoothed) * alpha;

      for (let idx = 0; idx < BASE_WAVE_BARS.length; idx += 1) {
        const el = barRefs.current[idx];
        if (!el) continue;

        let h: number;
        if (smoothed < 0.04) {
          const breath = 0.5 + 0.5 * Math.sin(t * 0.6 + idx * 0.7);
          h =
            REST_WAVE_BARS[idx]! +
            (idx === 3 || idx === 5 ? breath * 1.4 : idx === 2 || idx === 6 ? breath * 0.9 : 0);
        } else {
          const phase = Math.sin(t * (1.2 + (idx % 3) * 0.35) + idx * 1.15);
          const phase2 = Math.cos(t * 0.85 - idx * 0.9);
          const mod = 0.65 + 0.35 * (0.5 + 0.5 * (phase * 0.65 + phase2 * 0.35));
          const env = Math.min(1, smoothed * 1.25);
          if (idx === 0 || idx === 1 || idx === 7 || idx === 8) {
            h = 2 + env * 4.5 * mod;
          } else if (idx === 2 || idx === 6) {
            h = 4.5 + env * 9.5 * mod;
          } else if (idx === 3 || idx === 5) {
            h = 9.5 + env * 8.5 * mod;
          } else {
            h = 2 + env * 7 * mod;
          }
        }
        el.style.height = `${Math.max(2, Math.min(18, h)).toFixed(1)}px`;
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, [visualState, state.visible]);

  const isEn = state.locale === 'en-US';
  const isPaused = visualState === 'paused';
  const isRight = state.dockSide !== 'left';
  const isExpanded = state.mode === 'pill';
  const anchorClass = isRight ? 'right-0' : 'left-0';
  const outerClass = `flex h-screen w-screen items-center px-[24px] bg-transparent ${
    isRight ? 'justify-end' : 'justify-start'
  } ${state.visible ? 'opacity-100' : 'opacity-0 pointer-events-none'}`;

  const capsuleBorderClass =
    visualState === 'disconnected'
      ? 'border-[#F2746C]/85 dark:border-[#FF6B60]/55'
      : visualState === 'reconnecting'
        ? 'border-[#F3B65B]/80 dark:border-[#F59E0B]/45'
        : 'border-[#CECFD1] dark:border-white/14';

  const ballShadowClass =
    visualState === 'disconnected'
      ? 'shadow-[0_0_0_3px_rgba(234,84,72,0.24),0_4px_12px_rgba(234,84,72,0.18)] dark:shadow-[0_0_0_3px_rgba(255,107,96,0.34),0_4px_12px_rgba(0,0,0,0.48)]'
      : visualState === 'reconnecting'
        ? 'shadow-[0_0_0_3px_rgba(245,158,11,0.22),0_4px_12px_rgba(15,23,42,0.14)] dark:shadow-[0_0_0_3px_rgba(251,191,36,0.28),0_4px_12px_rgba(0,0,0,0.45)]'
        : visualState === 'paused'
          ? 'shadow-[0_4px_12px_rgba(15,23,42,0.12),0_1px_3px_rgba(15,23,42,0.06)] dark:shadow-[0_4px_12px_rgba(0,0,0,0.42)]'
          : 'shadow-[0_0_0_3px_rgba(55,120,255,0.14),0_4px_12px_rgba(15,23,42,0.14)] dark:shadow-[0_0_0_3px_rgba(82,156,255,0.22),0_4px_12px_rgba(0,0,0,0.42)]';

  const statusLabel =
    visualState === 'paused'
      ? isEn
        ? 'Paused'
        : '已暂停'
      : visualState === 'reconnecting'
        ? isEn
          ? 'Retrying'
          : '重连中'
        : visualState === 'disconnected'
          ? isEn
            ? 'Offline'
            : '已断开'
          : isEn
            ? 'Meeting'
            : '面聊中';

  const formattedDuration = formatOverlayDuration(state.durationMs);

  const statusLabelColorClass =
    visualState === 'disconnected'
      ? 'text-[#DC2626] dark:text-[#FF6B60]'
      : visualState === 'reconnecting'
        ? 'text-[#C27803] dark:text-[#FBBF24]'
        : visualState === 'paused'
          ? 'text-[#7A808D] dark:text-[#8E95A3]'
          : 'text-[#646975] dark:text-[#9CA3AF]';

  const durationColorClass =
    visualState === 'paused'
      ? 'text-[#646975] dark:text-[#A4AAB6]'
      : 'text-[#111111] dark:text-[#F4F4F6]';

  const waveBarColorClass =
    visualState === 'disconnected'
      ? 'bg-[#EF4444] dark:bg-[#FF6B60]'
      : visualState === 'reconnecting'
        ? 'bg-[#F59E0B] dark:bg-[#FBBF24]'
        : visualState === 'paused'
          ? 'bg-[#9CA3AF] dark:bg-[#7A808D]'
          : 'bg-[#3B8BFF] dark:bg-[#5BA0FF]';

  const waveBarOpacity =
    visualState === 'disconnected' ? 0.35 : visualState === 'reconnecting' ? 0.6 : visualState === 'paused' ? 0.45 : 1;

  const overlayTitle =
    visualState === 'disconnected'
      ? isEn
        ? 'Live transcription disconnected · Click to open Seed'
        : '实时转写已断开 · 点击打开主窗口查看'
      : visualState === 'reconnecting'
        ? isEn
          ? 'Reconnecting live transcription…'
          : '实时转写重连中…'
        : isEn
          ? 'Hover to expand · Drag to move · Double-click to open Seed'
          : '悬停展开 · 拖拽移动 · 双击打开主窗口';

  if (state.readyPrompt && state.status === 'idle') {
    return (
      <div className={outerClass}>
        <div
          ref={capsuleRef}
          onPointerDown={handleCapsulePointerDown}
          onClickCapture={handleCapsuleClickCapture}
          onLostPointerCapture={handleCapsuleLostPointerCapture}
          onDragStart={(e) => e.preventDefault()}
          className={`flex h-[56px] w-[204px] select-none items-center justify-between gap-2 rounded-full border border-[#CECFD1] bg-white px-2.5 shadow-[0_4px_12px_rgba(15,23,42,0.14),0_1px_3px_rgba(15,23,42,0.08)] dark:border-white/14 dark:bg-[#1E1F24] dark:shadow-[0_4px_12px_rgba(0,0,0,0.45),0_1px_3px_rgba(0,0,0,0.28)] ${
            isDragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <button
            type="button"
            onClick={() => void bridge()?.openMain()}
            aria-label={isEn ? 'Open main window' : '打开主窗口'}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-opacity hover:opacity-80 ${
              isDragging ? 'cursor-grabbing' : 'cursor-pointer'
            }`}
          >
            <SeedBubbleIcon variant="recording" />
          </button>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void bridge()?.startReady()}
              className={`h-9 rounded-full bg-blue-600 px-3.5 text-[12.5px] font-medium whitespace-nowrap text-white transition-colors hover:bg-blue-500 ${
                isDragging ? 'cursor-grabbing' : 'cursor-pointer'
              }`}
            >
              {isEn ? 'Start' : '开始面聊'}
            </button>
            <button
              type="button"
              onClick={() => void bridge()?.dismissReady()}
              aria-label={isEn ? 'Close' : '关闭'}
              className={`flex h-9 w-9 items-center justify-center rounded-full bg-[#E7E7E9] text-[#3C3C44] transition-colors hover:bg-[#DCDCE0] dark:bg-[#2E3038] dark:text-[#E4E6EB] dark:hover:bg-[#3A3D47] ${
                isDragging ? 'cursor-grabbing' : 'cursor-pointer'
              }`}
            >
              <X size={15} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={outerClass}>
      <div
        ref={capsuleRef}
        data-visual-state={visualState}
        data-dragging={isDragging ? 'true' : undefined}
        onPointerDown={handleCapsulePointerDown}
        onClickCapture={handleCapsuleClickCapture}
        onLostPointerCapture={handleCapsuleLostPointerCapture}
        onDragStart={(e) => e.preventDefault()}
        onDoubleClick={handleCapsuleDoubleClick}
        title={overlayTitle}
        className={`relative flex h-[56px] select-none items-center overflow-hidden rounded-full border bg-white dark:bg-[#1E1F24] ${capsuleBorderClass} ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        } ${
          transitionsEnabled && !isDragging
            ? 'transition-[width,box-shadow,border-color] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]'
            : 'transition-none'
        } ${
          isExpanded
            ? 'w-[204px] shadow-[0_4px_12px_rgba(15,23,42,0.14),0_1px_3px_rgba(15,23,42,0.08)] dark:shadow-[0_4px_12px_rgba(0,0,0,0.45),0_1px_3px_rgba(0,0,0,0.28)]'
            : `w-[56px] ${ballShadowClass}`
        }`}
      >
        <div
          className={`absolute inset-y-0 ${anchorClass} flex w-[54px] items-center justify-center ${
            transitionsEnabled ? 'transition-[opacity,transform] duration-150 ease-out' : 'transition-none'
          } ${
            isExpanded ? 'pointer-events-none opacity-0 scale-75' : 'opacity-100 scale-100'
          }`}
        >
          <SeedBubbleIcon variant={visualState} className="translate-y-[1.5px]" />
        </div>

        <div
          className={`absolute inset-y-0 ${anchorClass} flex w-[202px] items-center pr-[5px] ${
            transitionsEnabled ? 'transition-opacity duration-150' : 'transition-none'
          } ${
            isExpanded ? 'opacity-100 delay-75' : 'pointer-events-none opacity-0'
          }`}
        >
          <button
            type="button"
            onClick={() => void bridge()?.openMain()}
            title={isEn ? 'Open main window' : '打开面聊主窗口'}
            className={`flex h-full min-w-0 flex-1 items-center justify-center gap-[10px] text-left whitespace-nowrap transition-opacity hover:opacity-75 ${
              isDragging ? 'cursor-grabbing' : 'cursor-pointer'
            }`}
          >
            {/* 60fps rAF-driven 9-bar status-colored waveform */}
            <span className="flex h-[20px] shrink-0 items-center gap-[1px]" aria-hidden="true">
              {BASE_WAVE_BARS.map((baseH, idx) => (
                <span
                  key={idx}
                  ref={(el) => {
                    barRefs.current[idx] = el;
                  }}
                  className={`w-[2px] rounded-full transition-colors duration-150 ${waveBarColorClass}`}
                  style={{
                    height: `${
                      visualState === 'disconnected'
                        ? DISCONNECTED_WAVE_BARS[idx]
                        : visualState === 'paused'
                          ? PAUSED_WAVE_BARS[idx]
                          : baseH
                    }px`,
                    opacity: waveBarOpacity,
                  }}
                />
              ))}
            </span>

            <span className="flex flex-col items-start gap-[2px]">
              <span className={`text-[10px] leading-tight font-medium ${statusLabelColorClass}`}>{statusLabel}</span>
              <span
                data-slot="overlay-duration"
                className={`leading-none font-semibold tracking-[-0.01em] tabular-nums ${durationColorClass} ${
                  formattedDuration.length > 5 ? 'text-[12px]' : 'text-[13px]'
                }`}
              >
                {formattedDuration}
              </span>
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-[6px]">
            <button
              type="button"
              onClick={() => void bridge()?.stop()}
              aria-label={isEn ? 'End meeting' : '结束面聊'}
              title={isEn ? 'End meeting' : '结束面聊'}
              className={`group flex h-[44px] w-[44px] items-center justify-center rounded-full bg-[#FFE7E7] text-[#EA5448] transition-[background-color,transform,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:bg-[#422327] dark:text-[#FF6B60] ${
                isDragging
                  ? 'cursor-grabbing'
                  : 'cursor-pointer hover:scale-[1.05] hover:bg-[#FFD4D4] hover:shadow-[0_2px_8px_rgba(234,84,72,0.22)] active:scale-[0.93] motion-reduce:hover:scale-100 motion-reduce:active:scale-100 dark:hover:bg-[#582C32] dark:hover:shadow-[0_2px_8px_rgba(255,107,96,0.24)]'
              }`}
            >
              <Power
                size={17}
                strokeWidth={2.2}
                className={
                  isDragging
                    ? ''
                    : 'transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.12] group-active:scale-95 motion-reduce:transition-none motion-reduce:group-hover:scale-100'
                }
              />
            </button>
            <button
              type="button"
              onClick={() => void (isPaused ? bridge()?.resume() : bridge()?.pause())}
              aria-label={isPaused ? (isEn ? 'Resume' : '继续') : isEn ? 'Pause' : '暂停'}
              title={isPaused ? (isEn ? 'Resume' : '继续') : isEn ? 'Pause' : '暂停'}
              className={`group flex h-[44px] w-[44px] items-center justify-center rounded-full bg-[#E7E7E9] text-[#3C3C44] transition-[background-color,transform,box-shadow] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:bg-[#2E3038] dark:text-[#E4E6EB] ${
                isDragging
                  ? 'cursor-grabbing'
                  : 'cursor-pointer hover:scale-[1.05] hover:bg-[#DADCE0] hover:shadow-[0_2px_8px_rgba(15,23,42,0.1)] active:scale-[0.93] motion-reduce:hover:scale-100 motion-reduce:active:scale-100 dark:hover:bg-[#3C404B] dark:hover:shadow-[0_2px_8px_rgba(0,0,0,0.32)]'
              }`}
            >
              {isPaused ? (
                <Play
                  size={16}
                  fill="currentColor"
                  className={
                    isDragging
                      ? 'translate-x-[0.5px]'
                      : 'translate-x-[0.5px] transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-x-[1.5px] group-hover:scale-[1.12] group-active:scale-95 motion-reduce:transition-none motion-reduce:group-hover:translate-x-[0.5px] motion-reduce:group-hover:scale-100'
                  }
                />
              ) : (
                <span
                  className={`flex items-center gap-[4.5px] ${
                    isDragging
                      ? ''
                      : 'transition-[gap,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:gap-[6px] group-hover:scale-[1.08] group-active:scale-95 motion-reduce:transition-none motion-reduce:group-hover:gap-[4.5px] motion-reduce:group-hover:scale-100'
                  }`}
                  aria-hidden="true"
                >
                  <span className="h-[15px] w-[3.5px] rounded-[1.5px] bg-current" />
                  <span className="h-[15px] w-[3.5px] rounded-[1.5px] bg-current" />
                </span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

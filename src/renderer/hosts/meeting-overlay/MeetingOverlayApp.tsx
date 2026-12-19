import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Play, Power, X } from 'lucide-react';
import type { MeetingOverlayState } from '../../../shared/meeting';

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
};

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
  source: 'microphone',
  durationMs: 0,
  audioLevel: 0,
  readyPrompt: false,
};

const dragRegionStyle = { WebkitAppRegion: 'drag' } as CSSProperties;
const noDragRegionStyle = { WebkitAppRegion: 'no-drag' } as CSSProperties;

function SeedBubbleIcon({ className }: { className?: string }) {
  return (
    <svg width="23" height="23.5" viewBox="0 0 23 23.5" fill="none" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id="seedBubbleGrad" x1="0" y1="0" x2="23" y2="19.5" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4594FF" />
          <stop offset="50%" stopColor="#4D9CFF" />
          <stop offset="100%" stopColor="#5CA6FF" />
        </linearGradient>
      </defs>
      <path
        d="M3.8 0H19.2A3.8 3.8 0 0 1 23 3.8V15.7A3.8 3.8 0 0 1 19.2 19.5H10.7L6.9 23.05C6.55 23.4 6.0 23.15 6.0 22.65V19.5H3.8A3.8 3.8 0 0 1 0 15.7V3.8A3.8 3.8 0 0 1 3.8 0Z"
        fill="url(#seedBubbleGrad)"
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
  );
}

const BASE_WAVE_BARS = [2, 2, 6, 14, 2, 14, 6, 2, 2] as const;
const REST_WAVE_BARS = [2, 2, 4.5, 9.5, 2, 9.5, 4.5, 2, 2] as const;
const PAUSED_WAVE_BARS = [2, 2, 4, 8, 2, 8, 4, 2, 2] as const;

export function MeetingOverlayApp() {
  const [state, setState] = useState<MeetingOverlayState>(defaultState);
  const [transitionsEnabled, setTransitionsEnabled] = useState(false);
  const levelRef = useRef(0);
  const barRefs = useRef<Array<HTMLSpanElement | null>>([]);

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

  useEffect(() => {
    if (state.status !== 'recording') {
      for (let i = 0; i < PAUSED_WAVE_BARS.length; i += 1) {
        const el = barRefs.current[i];
        if (el) el.style.height = `${PAUSED_WAVE_BARS[i]}px`;
      }
      return;
    }

    let rafId = 0;
    let smoothed = Math.max(0, Math.min(1, levelRef.current));

    const frame = (now: number) => {
      const raw = Math.max(0, Math.min(1, levelRef.current));
      const alpha = raw > smoothed ? 0.38 : 0.12;
      smoothed += (raw - smoothed) * alpha;
      const t = now * 0.008;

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
  }, [state.status]);

  const isEn = state.locale === 'en-US';
  const isPaused = state.status === 'paused';
  const isRight = state.dockSide !== 'left';
  const isExpanded = state.mode === 'pill';
  const anchorClass = isRight ? 'right-0' : 'left-0';
  const outerClass = `flex h-screen w-screen items-center px-[24px] bg-transparent ${
    isRight ? 'justify-end' : 'justify-start'
  }`;

  if (state.readyPrompt && state.status === 'idle') {
    return (
      <div className={outerClass}>
        <div
          style={dragRegionStyle}
          className="flex h-[56px] w-[204px] items-center justify-between gap-2 rounded-full border border-[#CECFD1] bg-white px-2.5 shadow-[0_4px_12px_rgba(15,23,42,0.14),0_1px_3px_rgba(15,23,42,0.08)] dark:border-white/14 dark:bg-[#1E1F24] dark:shadow-[0_4px_12px_rgba(0,0,0,0.45),0_1px_3px_rgba(0,0,0,0.28)]"
        >
          <button
            type="button"
            style={noDragRegionStyle}
            onClick={() => void bridge()?.openMain()}
            aria-label={isEn ? 'Open main window' : '打开主窗口'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-opacity hover:opacity-80"
          >
            <SeedBubbleIcon />
          </button>
          <div style={noDragRegionStyle} className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void bridge()?.startReady()}
              className="h-9 rounded-full bg-blue-600 px-3.5 text-[12.5px] font-medium whitespace-nowrap text-white transition-colors hover:bg-blue-500"
            >
              {isEn ? 'Start' : '开始面聊'}
            </button>
            <button
              type="button"
              onClick={() => void bridge()?.dismissReady()}
              aria-label={isEn ? 'Close' : '关闭'}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#E7E7E9] text-[#3C3C44] transition-colors hover:bg-[#DCDCE0] dark:bg-[#2E3038] dark:text-[#E4E6EB] dark:hover:bg-[#3A3D47]"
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
        style={dragRegionStyle}
        onDoubleClick={() => void bridge()?.openMain()}
        title={isEn ? 'Hover to expand · Drag to move · Double-click to open Seed' : '悬停展开 · 拖拽移动 · 双击打开主窗口'}
        className={`relative flex h-[56px] items-center overflow-hidden rounded-full border border-[#CECFD1] bg-white dark:border-white/14 dark:bg-[#1E1F24] ${
          transitionsEnabled ? 'transition-[width,box-shadow] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]' : 'transition-none'
        } ${
          isExpanded
            ? 'w-[204px] shadow-[0_4px_12px_rgba(15,23,42,0.14),0_1px_3px_rgba(15,23,42,0.08)] dark:shadow-[0_4px_12px_rgba(0,0,0,0.45),0_1px_3px_rgba(0,0,0,0.28)]'
            : 'w-[56px] cursor-grab shadow-[0_0_0_3px_rgba(55,120,255,0.14),0_4px_12px_rgba(15,23,42,0.14)] active:cursor-grabbing dark:shadow-[0_0_0_3px_rgba(82,156,255,0.22),0_4px_12px_rgba(0,0,0,0.42)]'
        }`}
      >
        <div
          className={`absolute inset-y-0 ${anchorClass} flex w-[54px] items-center justify-center ${
            transitionsEnabled ? 'transition-[opacity,transform] duration-150 ease-out' : 'transition-none'
          } ${
            isExpanded ? 'pointer-events-none opacity-0 scale-75' : 'opacity-100 scale-100'
          }`}
        >
          <SeedBubbleIcon className="translate-y-[1.5px]" />
        </div>

        <div
          className={`absolute inset-y-0 ${anchorClass} flex w-[202px] items-center pl-[15px] pr-[5px] ${
            transitionsEnabled ? 'transition-opacity duration-150' : 'transition-none'
          } ${
            isExpanded ? 'opacity-100 delay-75' : 'pointer-events-none opacity-0'
          }`}
        >
          <button
            type="button"
            style={noDragRegionStyle}
            onClick={() => void bridge()?.openMain()}
            title={isEn ? 'Open main window' : '打开面聊主窗口'}
            className={`min-w-0 shrink-0 leading-none font-medium whitespace-nowrap text-[#111111] transition-opacity hover:opacity-75 dark:text-[#F4F4F6] ${
              isEn ? 'text-[12px]' : 'text-[13px]'
            }`}
          >
            {isPaused ? (isEn ? 'Paused' : '已暂停') : isEn ? 'Meeting' : '面聊中'}
          </button>

          {/* 60fps rAF-driven 9-bar blue waveform */}
          <div className="ml-[10px] flex h-[20px] items-center gap-[1px]" aria-hidden="true">
            {BASE_WAVE_BARS.map((baseH, idx) => (
              <span
                key={idx}
                ref={(el) => {
                  barRefs.current[idx] = el;
                }}
                className="w-[2px] rounded-full bg-[#3B8BFF] dark:bg-[#5BA0FF]"
                style={{ height: `${isPaused ? PAUSED_WAVE_BARS[idx] : baseH}px`, opacity: isPaused ? 0.45 : 1 }}
              />
            ))}
          </div>

          <div style={noDragRegionStyle} className="ml-auto flex items-center gap-[6px]">
            <button
              type="button"
              onClick={() => void bridge()?.stop()}
              aria-label={isEn ? 'End meeting' : '结束面聊'}
              title={isEn ? 'End meeting' : '结束面聊'}
              className="flex h-[44px] w-[44px] items-center justify-center rounded-full bg-[#FFE7E7] text-[#EA5448] transition-colors hover:bg-[#FFDADA] dark:bg-[#422327] dark:text-[#FF6B60] dark:hover:bg-[#522B30]"
            >
              <Power size={17} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              onClick={() => void (isPaused ? bridge()?.resume() : bridge()?.pause())}
              aria-label={isPaused ? (isEn ? 'Resume' : '继续') : isEn ? 'Pause' : '暂停'}
              title={isPaused ? (isEn ? 'Resume' : '继续') : isEn ? 'Pause' : '暂停'}
              className="flex h-[44px] w-[44px] items-center justify-center rounded-full bg-[#E7E7E9] text-[#3C3C44] transition-colors hover:bg-[#DCDCE0] dark:bg-[#2E3038] dark:text-[#E4E6EB] dark:hover:bg-[#3A3D47]"
            >
              {isPaused ? (
                <Play size={16} fill="currentColor" />
              ) : (
                <span className="flex items-center gap-[4.5px]" aria-hidden="true">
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

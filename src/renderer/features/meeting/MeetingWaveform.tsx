import { Pause, Play } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import WaveSurfer from 'wavesurfer.js';

const BAR_WIDTH = 2.5;
const BAR_GAP = 2.5;
const BAR_STEP = BAR_WIDTH + BAR_GAP;
const BAR_RADIUS = 2;
const SAMPLE_MS = 65;
const PLAYBACK_RATES = [1, 1.25, 1.5, 2] as const;

function formatClock(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(min).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function isDarkMode(): boolean {
  return (
    document.documentElement.classList.contains('dark') ||
    document.documentElement.dataset.theme === 'dark'
  );
}

function drawRoundedBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();
}

export type MeetingLiveWaveformCanvasProps = {
  levelRef: RefObject<number>;
  initialPeaks?: number[];
  active: boolean;
  paused: boolean;
  meetingId: string;
};

/** 60fps persistent scrolling live waveform Canvas matching MeetingWaveformPlayer bar geometry. */
export function MeetingLiveWaveformCanvas({
  levelRef,
  initialPeaks,
  active,
  paused,
  meetingId,
}: MeetingLiveWaveformCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const peaksRef = useRef<number[]>([]);
  const smoothedRef = useRef(0);
  const pendingPeakRef = useRef(0);
  const lastSampleAtRef = useRef(0);
  const hydratedRef = useRef(false);
  const lastMeetingIdRef = useRef<string | null>(null);
  const sizeRef = useRef({ width: 0, height: 38 });
  const [hydrateRevision, setHydrateRevision] = useState(0);

  useEffect(() => {
    if (lastMeetingIdRef.current !== meetingId) {
      lastMeetingIdRef.current = meetingId;
      peaksRef.current = initialPeaks?.length ? [...initialPeaks] : [];
      hydratedRef.current = Boolean(initialPeaks?.length);
      smoothedRef.current = 0;
      pendingPeakRef.current = 0;
      lastSampleAtRef.current = 0;
      setHydrateRevision((v) => v + 1);
      return;
    }
    if (!hydratedRef.current && initialPeaks && initialPeaks.length > 0) {
      peaksRef.current = [...initialPeaks];
      hydratedRef.current = true;
      setHydrateRevision((v) => v + 1);
    }
  }, [meetingId, initialPeaks]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height || 38));
      sizeRef.current = { width, height };
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const ctx = canvas.getContext('2d');
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;

    const renderFrame = (now: number) => {
      const { width, height } = sizeRef.current;
      const dark = isDarkMode();
      const barColor = dark ? '#71717A' : '#64748B';
      const cursorColor = dark ? '#60A5FA' : '#3B82F6';
      const centerY = height / 2;
      const headX = width - 4;
      const maxBars = Math.ceil(headX / BAR_STEP) + 2;

      let scrollOffset = 0;
      if (active && !paused) {
        const raw = Math.max(0, Math.min(1, levelRef.current ?? 0));
        const alpha = raw > smoothedRef.current ? 0.42 : 0.14;
        smoothedRef.current += (raw - smoothedRef.current) * alpha;
        if (smoothedRef.current > pendingPeakRef.current) {
          pendingPeakRef.current = smoothedRef.current;
        }
        if (lastSampleAtRef.current === 0) {
          lastSampleAtRef.current = now;
        }
        const elapsed = now - lastSampleAtRef.current;
        if (elapsed >= SAMPLE_MS) {
          const steps = Math.min(8, Math.floor(elapsed / SAMPLE_MS));
          for (let s = 0; s < steps; s += 1) {
            peaksRef.current.push(Math.max(0.07, pendingPeakRef.current));
          }
          pendingPeakRef.current = smoothedRef.current;
          lastSampleAtRef.current = now - (elapsed % SAMPLE_MS);
          if (peaksRef.current.length > maxBars) {
            peaksRef.current.splice(0, peaksRef.current.length - maxBars);
          }
        }
        scrollOffset = Math.min(BAR_STEP, ((now - lastSampleAtRef.current) / SAMPLE_MS) * BAR_STEP);
      }

      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.fillStyle = barColor;

      const peaks = peaksRef.current;
      const maxBarHeight = Math.max(8, height - 6);
      const fadeSpan = Math.min(72, width * 0.16);
      for (let i = 0; i < peaks.length; i += 1) {
        const fromRight = peaks.length - 1 - i;
        const x = headX - 5 - fromRight * BAR_STEP - scrollOffset;
        if (x + BAR_WIDTH < 0) continue;
        const amp = Math.max(0.07, Math.min(1, peaks[i]!));
        const barH = Math.max(2.5, amp * maxBarHeight);
        const edgeFade = x < fadeSpan ? Math.max(0.12, x / fadeSpan) : 1;
        const liveAlpha = paused ? 0.35 : 0.78;
        ctx.globalAlpha = liveAlpha * edgeFade;
        drawRoundedBar(ctx, x, centerY - barH / 2, BAR_WIDTH, barH, BAR_RADIUS);
      }

      // Live head cursor pinned to the right edge
      ctx.globalAlpha = paused ? 0.4 : 0.95;
      ctx.fillStyle = cursorColor;
      drawRoundedBar(ctx, headX, 5, 2, height - 10, 1);
      ctx.restore();

      if (active && !paused) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    renderFrame(performance.now());
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [active, paused, levelRef, meetingId, hydrateRevision]);

  return <canvas ref={canvasRef} className="block h-[38px] w-full" aria-hidden="true" />;
}

export type MeetingWaveformPlayerProps = {
  audioUrl: string;
  durationMs: number;
  seekRequest?: { ms: number; nonce: number } | null;
  onTimeUpdate?: (ms: number) => void;
};

function waveThemeColors(dark: boolean) {
  return dark
    ? { waveColor: '#3F3F46', progressColor: '#60A5FA', cursorColor: '#60A5FA' }
    : { waveColor: '#CBD5E1', progressColor: '#3B82F6', cursorColor: '#2563EB' };
}

function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+)?(?:;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) {
    throw new Error('Invalid audio data URL.');
  }
  const mime = match[1] || 'audio/wav';
  const isBase64 = dataUrl.slice(0, dataUrl.indexOf(',')).includes(';base64');
  if (!isBase64) {
    return new Blob([decodeURIComponent(match[2] ?? '')], { type: mime });
  }
  const binary = window.atob(match[2] ?? '');
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

/** Interactive wavesurfer.js (v7) playback bar sharing exact geometry with MeetingLiveWaveformCanvas. */
export function MeetingWaveformPlayer({
  audioUrl,
  durationMs,
  seekRequest,
  onTimeUpdate,
}: MeetingWaveformPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  onTimeUpdateRef.current = onTimeUpdate;

  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentMs, setCurrentMs] = useState(0);
  const [totalMs, setTotalMs] = useState(durationMs);
  const [rateIndex, setRateIndex] = useState(0);
  const rateIndexRef = useRef(0);
  rateIndexRef.current = rateIndex;

  useEffect(() => {
    setTotalMs(durationMs);
  }, [durationMs]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const ws = WaveSurfer.create({
      container,
      height: 36,
      barWidth: BAR_WIDTH,
      barGap: BAR_GAP,
      barRadius: BAR_RADIUS,
      normalize: true,
      cursorWidth: 2,
      dragToSeek: true,
      ...waveThemeColors(isDarkMode()),
    });
    wsRef.current = ws;
    setReady(false);
    setPlaying(false);
    setCurrentMs(0);

    ws.on('ready', (durationSec) => {
      setReady(true);
      if (Number.isFinite(durationSec) && durationSec > 0) {
        setTotalMs(Math.round(durationSec * 1000));
      }
      ws.setPlaybackRate(PLAYBACK_RATES[rateIndexRef.current]!);
    });
    try {
      void ws.loadBlob(dataUrlToBlob(audioUrl)).catch(() => undefined);
    } catch {
      // Ignore malformed audio data URLs without crashing the meeting view.
    }
    ws.on('play', () => setPlaying(true));
    ws.on('pause', () => setPlaying(false));
    ws.on('finish', () => setPlaying(false));
    ws.on('timeupdate', (timeSec) => {
      const ms = Math.round(timeSec * 1000);
      setCurrentMs(ms);
      onTimeUpdateRef.current?.(ms);
    });
    ws.on('interaction', (timeSec) => {
      const ms = Math.round(timeSec * 1000);
      setCurrentMs(ms);
      onTimeUpdateRef.current?.(ms);
    });

    const observer = new MutationObserver(() => {
      ws.setOptions(waveThemeColors(isDarkMode()));
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });

    return () => {
      observer.disconnect();
      wsRef.current = null;
      ws.destroy();
    };
  }, [audioUrl]);

  useEffect(() => {
    if (!seekRequest || !wsRef.current) return;
    const ws = wsRef.current;
    const targetSec = Math.max(0, seekRequest.ms / 1000);
    ws.setTime(targetSec);
    setCurrentMs(seekRequest.ms);
    onTimeUpdateRef.current?.(seekRequest.ms);
    void ws.play().catch(() => undefined);
  }, [seekRequest?.nonce]);

  const togglePlay = () => {
    const ws = wsRef.current;
    if (!ws || !ready) return;
    void ws.playPause().catch(() => undefined);
  };

  const cycleRate = () => {
    const nextIdx = (rateIndex + 1) % PLAYBACK_RATES.length;
    setRateIndex(nextIdx);
    wsRef.current?.setPlaybackRate(PLAYBACK_RATES[nextIdx]!);
  };

  const rate = PLAYBACK_RATES[rateIndex]!;

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={togglePlay}
        disabled={!ready}
        aria-label={playing ? 'Pause playback' : 'Play recording'}
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-500/12 text-blue-600 transition-colors hover:bg-blue-500/20 disabled:opacity-45 dark:bg-blue-400/15 dark:text-blue-400"
      >
        {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" className="translate-x-[0.5px]" />}
      </button>

      <span className="shrink-0 font-mono text-[12px] tabular-nums text-foreground/60">
        {formatClock(currentMs)} / {formatClock(totalMs)}
      </span>

      <div ref={containerRef} className="min-w-0 flex-1 cursor-pointer" />

      <button
        type="button"
        onClick={cycleRate}
        className="inline-flex h-7 shrink-0 items-center justify-center rounded-md border border-black/[0.08] bg-white px-2 font-mono text-[11.5px] font-medium tabular-nums text-foreground/75 transition-colors hover:bg-black/[0.04] dark:border-white/[0.12] dark:bg-zinc-900 dark:hover:bg-white/[0.08]"
      >
        {rate}x
      </button>
    </div>
  );
}

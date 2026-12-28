import { Pause, Play } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import WaveSurfer from 'wavesurfer.js';
import {
  buildWaveformColorRuns,
  findSpeakerAtTime,
  getSpeakerTooltipDotColor,
  getSpeakerWaveformColor,
  MEETING_WAVEFORM_NEUTRAL,
  normalizeSpeakerIntervals,
  resolveWaveformBarSpeakers,
  type MeetingWaveformSegmentInput,
  type NormalizedSpeakerInterval,
} from './meeting-speaker-palette';

const BAR_WIDTH = 2;
const BAR_GAP = 2;
const BAR_STEP = BAR_WIDTH + BAR_GAP;
const BAR_RADIUS = 999;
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
  const sizeRef = useRef({ width: 0, height: 28 });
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
      const height = Math.max(1, Math.round(rect.height || 28));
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
      const barColor = dark ? 'rgba(255, 255, 255, 0.72)' : 'rgba(24, 24, 27, 0.62)';
      const centerY = height / 2;
      const headX = width - BAR_WIDTH;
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
        const x = headX - fromRight * BAR_STEP - scrollOffset;
        if (x + BAR_WIDTH < 0) continue;
        const amp = Math.max(0.07, Math.min(1, peaks[i]!));
        const barH = Math.max(2.5, amp * maxBarHeight);
        const edgeFade = x < fadeSpan ? Math.max(0.12, x / fadeSpan) : 1;
        const liveAlpha = paused ? 0.35 : 0.78;
        ctx.globalAlpha = liveAlpha * edgeFade;
        drawRoundedBar(ctx, x, centerY - barH / 2, BAR_WIDTH, barH, BAR_RADIUS);
      }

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

  return <canvas ref={canvasRef} className="block h-[28px] w-full" aria-hidden="true" />;
}

export type MeetingTimeUpdateSource = 'playback' | 'scrub' | 'seek';

export type MeetingWaveformPlayerProps = {
  audioUrl: string;
  durationMs: number;
  segments?: readonly MeetingWaveformSegmentInput[];
  seekRequest?: { ms: number; nonce: number } | null;
  onTimeUpdate?: (ms: number, meta?: { source: MeetingTimeUpdateSource }) => void;
  onPlayingChange?: (playing: boolean) => void;
  onScrubStateChange?: (scrubbing: boolean) => void;
};

let gradientCtxCache: CanvasRenderingContext2D | null | undefined;

function getGradientContext(): CanvasRenderingContext2D | null {
  if (gradientCtxCache !== undefined) return gradientCtxCache;
  if (typeof document === 'undefined') {
    gradientCtxCache = null;
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = 1;
  canvas.height = 1;
  gradientCtxCache = canvas.getContext('2d');
  return gradientCtxCache;
}

function waveThemeColors(dark: boolean) {
  return dark
    ? {
        waveColor: MEETING_WAVEFORM_NEUTRAL.monochromeDark.wave,
        progressColor: MEETING_WAVEFORM_NEUTRAL.monochromeDark.progress,
        cursorColor: 'transparent',
      }
    : {
        waveColor: MEETING_WAVEFORM_NEUTRAL.monochromeLight.wave,
        progressColor: MEETING_WAVEFORM_NEUTRAL.monochromeLight.progress,
        cursorColor: 'transparent',
      };
}

function buildWaveSurferColors(
  intervals: readonly NormalizedSpeakerInterval[],
  totalMs: number,
  cssWidth: number,
  dpr: number,
  dark: boolean,
): {
  waveColor: string | CanvasGradient;
  progressColor: string | CanvasGradient;
  cursorColor: string;
} {
  const fallback = waveThemeColors(dark);
  if (intervals.length === 0 || totalMs <= 0 || cssWidth <= 0) {
    return fallback;
  }

  const safeDpr = Math.max(1, dpr || 1);
  const canvasWidthPx = Math.round(cssWidth * safeDpr);
  if (canvasWidthPx <= 0) return fallback;

  const barWidthPx = BAR_WIDTH * safeDpr;
  const barGapPx = BAR_GAP * safeDpr;
  const barSpeakers = resolveWaveformBarSpeakers(
    intervals,
    totalMs,
    canvasWidthPx,
    barWidthPx,
    barGapPx,
  );
  if (!barSpeakers.some((speaker) => speaker !== null)) {
    return fallback;
  }

  const ctx = getGradientContext();
  if (!ctx) return fallback;

  const runs = buildWaveformColorRuns(barSpeakers, canvasWidthPx, barWidthPx, barGapPx);
  const waveGradient = ctx.createLinearGradient(0, 0, canvasWidthPx, 0);
  const progressGradient = ctx.createLinearGradient(0, 0, canvasWidthPx, 0);

  for (const run of runs) {
    const waveColor = getSpeakerWaveformColor(run.speakerIndex, dark, false);
    const progressColor = getSpeakerWaveformColor(run.speakerIndex, dark, true);
    waveGradient.addColorStop(run.startRatio, waveColor);
    waveGradient.addColorStop(run.endRatio, waveColor);
    progressGradient.addColorStop(run.startRatio, progressColor);
    progressGradient.addColorStop(run.endRatio, progressColor);
  }

  return {
    waveColor: waveGradient,
    progressColor: progressGradient,
    cursorColor: 'transparent',
  };
}

function buildIntervalsKey(intervals: readonly NormalizedSpeakerInterval[]): string {
  if (intervals.length === 0) return '';
  return intervals
    .map((item) => `${item.speakerIndex}:${Math.round(item.startMs)}-${Math.round(item.endMs)}`)
    .join('|');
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

/** Interactive wavesurfer.js playback bar sharing exact geometry with MeetingLiveWaveformCanvas. */
export function MeetingWaveformPlayer({
  audioUrl,
  durationMs,
  segments,
  seekRequest,
  onTimeUpdate,
  onPlayingChange,
  onScrubStateChange,
}: MeetingWaveformPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const onTimeUpdateRef = useRef(onTimeUpdate);
  onTimeUpdateRef.current = onTimeUpdate;
  const onPlayingChangeRef = useRef(onPlayingChange);
  onPlayingChangeRef.current = onPlayingChange;
  const onScrubStateChangeRef = useRef(onScrubStateChange);
  onScrubStateChangeRef.current = onScrubStateChange;
  const segmentsRef = useRef(segments);
  segmentsRef.current = segments;

  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [currentMs, setCurrentMs] = useState(0);
  const [totalMs, setTotalMs] = useState(durationMs);
  const [rateIndex, setRateIndex] = useState(0);
  const [darkMode, setDarkMode] = useState<boolean>(() => isDarkMode());
  const [trackWidth, setTrackWidth] = useState(0);
  const rateIndexRef = useRef(0);
  rateIndexRef.current = rateIndex;
  const totalMsRef = useRef(durationMs);
  totalMsRef.current = totalMs;
  const readyRef = useRef(false);
  readyRef.current = ready;
  const lastColorKeyRef = useRef('');
  const dragRef = useRef<{
    pointerId: number;
    wasPlaying: boolean;
    lastRatio: number;
  } | null>(null);

  const normalizedIntervals = useMemo(
    () => normalizeSpeakerIntervals(segments, totalMs),
    [segments, totalMs],
  );
  const intervalsKey = useMemo(
    () => buildIntervalsKey(normalizedIntervals),
    [normalizedIntervals],
  );
  const normalizedIntervalsRef = useRef(normalizedIntervals);
  normalizedIntervalsRef.current = normalizedIntervals;

  const syncWaveColors = useCallback((durationOverrideMs?: number) => {
    const ws = wsRef.current;
    const container = containerRef.current;
    if (!ws || !container) return;

    const effectiveTotalMs = durationOverrideMs ?? totalMsRef.current;
    const effectiveIntervals =
      durationOverrideMs !== undefined
        ? normalizeSpeakerIntervals(segmentsRef.current, durationOverrideMs)
        : normalizedIntervalsRef.current;
    const cssWidth = Math.round(ws.getRenderer().getWidth() || container.clientWidth);
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const dark = isDarkMode();
    const colorKey = `${dark ? 1 : 0}:${cssWidth}:${dpr}:${Math.round(effectiveTotalMs)}:${buildIntervalsKey(effectiveIntervals)}`;
    if (lastColorKeyRef.current === colorKey) return;
    lastColorKeyRef.current = colorKey;

    ws.setOptions(buildWaveSurferColors(effectiveIntervals, effectiveTotalMs, cssWidth, dpr, dark));
  }, []);

  useEffect(() => {
    setTotalMs(durationMs);
  }, [durationMs]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const initialDark = isDarkMode();
    const initialWidth = Math.round(container.clientWidth);
    const initialDpr = Math.max(1, window.devicePixelRatio || 1);
    const initialTotalMs = totalMsRef.current;
    const initialIntervals = normalizeSpeakerIntervals(segmentsRef.current, initialTotalMs);
    lastColorKeyRef.current = `${initialDark ? 1 : 0}:${initialWidth}:${initialDpr}:${Math.round(initialTotalMs)}:${buildIntervalsKey(initialIntervals)}`;
    setDarkMode(initialDark);
    setTrackWidth(initialWidth);

    const ws = WaveSurfer.create({
      container,
      height: 24,
      barWidth: BAR_WIDTH,
      barGap: BAR_GAP,
      barRadius: BAR_RADIUS,
      normalize: true,
      cursorWidth: 0,
      interact: false,
      dragToSeek: false,
      ...buildWaveSurferColors(initialIntervals, initialTotalMs, initialWidth, initialDpr, initialDark),
    });
    wsRef.current = ws;
    setReady(false);
    setPlaying(false);
    setScrubbing(false);
    setScrubRatio(null);
    setHoverRatio(null);
    setCurrentMs(0);

    ws.on('decode', (durationSec) => {
      if (Number.isFinite(durationSec) && durationSec > 0) {
        const ms = Math.round(durationSec * 1000);
        totalMsRef.current = ms;
        syncWaveColors(ms);
      } else {
        syncWaveColors();
      }
    });
    ws.on('ready', (durationSec) => {
      setReady(true);
      if (Number.isFinite(durationSec) && durationSec > 0) {
        const ms = Math.round(durationSec * 1000);
        setTotalMs(ms);
        totalMsRef.current = ms;
        syncWaveColors(ms);
      } else {
        syncWaveColors();
      }
      ws.setPlaybackRate(PLAYBACK_RATES[rateIndexRef.current]!);
    });
    try {
      void ws.loadBlob(dataUrlToBlob(audioUrl)).catch(() => undefined);
    } catch {
      // Ignore malformed audio data URLs without crashing the meeting view.
    }
    ws.on('play', () => {
      setPlaying(true);
      onPlayingChangeRef.current?.(true);
    });
    ws.on('pause', () => {
      setPlaying(false);
      onPlayingChangeRef.current?.(false);
    });
    ws.on('finish', () => {
      setPlaying(false);
      onPlayingChangeRef.current?.(false);
    });
    ws.on('timeupdate', (timeSec) => {
      if (dragRef.current) return;
      const ms = Math.round(timeSec * 1000);
      setCurrentMs(ms);
      onTimeUpdateRef.current?.(ms, { source: 'playback' });
    });

    const observer = new MutationObserver(() => {
      setDarkMode(isDarkMode());
      syncWaveColors();
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });

    const resizeObserver = new ResizeObserver(() => {
      setTrackWidth(Math.round(container.clientWidth));
      syncWaveColors();
    });
    resizeObserver.observe(container);

    let unbindDpr: (() => void) | undefined;
    const bindDprListener = () => {
      unbindDpr?.();
      unbindDpr = undefined;
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
      const currentDpr = Math.max(1, window.devicePixelRatio || 1);
      const mq = window.matchMedia(`(resolution: ${currentDpr}dppx)`);
      const onDprChange = () => {
        syncWaveColors();
        bindDprListener();
      };
      mq.addEventListener?.('change', onDprChange);
      unbindDpr = () => mq.removeEventListener?.('change', onDprChange);
    };
    bindDprListener();

    return () => {
      observer.disconnect();
      resizeObserver.disconnect();
      unbindDpr?.();
      if (dragRef.current) {
        dragRef.current = null;
        onScrubStateChangeRef.current?.(false);
      }
      onPlayingChangeRef.current?.(false);
      wsRef.current = null;
      lastColorKeyRef.current = '';
      ws.destroy();
    };
  }, [audioUrl, syncWaveColors]);

  useEffect(() => {
    syncWaveColors();
  }, [intervalsKey, totalMs, syncWaveColors]);

  useEffect(() => {
    if (!seekRequest || !wsRef.current) return;
    const ws = wsRef.current;
    const targetSec = Math.max(0, seekRequest.ms / 1000);
    ws.setTime(targetSec);
    setCurrentMs(seekRequest.ms);
    onTimeUpdateRef.current?.(seekRequest.ms, { source: 'seek' });
    void ws.play().catch(() => undefined);
  }, [seekRequest?.nonce]);

  const computeRatioFromClientX = useCallback((clientX: number): number => {
    const track = trackRef.current;
    if (!track) return 0;
    const rect = track.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  }, []);

  const previewScrubRatio = useCallback((ratio: number) => {
    const clamped = Math.min(1, Math.max(0, ratio));
    setScrubRatio(clamped);
    wsRef.current?.getRenderer().renderProgress(clamped);
    const ms = Math.round(clamped * totalMsRef.current);
    setCurrentMs(ms);
    onTimeUpdateRef.current?.(ms, { source: 'scrub' });
    return ms;
  }, []);

  const finishDrag = useCallback(
    (pointerId: number, commitRatio?: number, canceled = false) => {
      const state = dragRef.current;
      if (!state || state.pointerId !== pointerId) return;
      const finalRatio = Math.min(1, Math.max(0, commitRatio ?? state.lastRatio));
      dragRef.current = null;
      setScrubbing(false);
      setScrubRatio(null);
      onScrubStateChangeRef.current?.(false);

      const ws = wsRef.current;
      if (!ws || !readyRef.current) return;
      if (!canceled) {
        ws.seekTo(finalRatio);
        const ms = Math.round(finalRatio * totalMsRef.current);
        setCurrentMs(ms);
        onTimeUpdateRef.current?.(ms, { source: 'seek' });
      }
      if (state.wasPlaying && !canceled) {
        void ws.play().catch(() => undefined);
      }
    },
    [],
  );

  const handleTrackPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !readyRef.current || !wsRef.current || dragRef.current) return;
    event.preventDefault();
    const ws = wsRef.current;
    const wasPlaying = ws.isPlaying();
    if (wasPlaying) {
      ws.pause();
    }
    const ratio = computeRatioFromClientX(event.clientX);
    dragRef.current = { pointerId: event.pointerId, wasPlaying, lastRatio: ratio };
    event.currentTarget.setPointerCapture(event.pointerId);
    setScrubbing(true);
    setHoverRatio(ratio);
    onScrubStateChangeRef.current?.(true);
    previewScrubRatio(ratio);
  };

  const handleTrackPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const ratio = computeRatioFromClientX(event.clientX);
    setHoverRatio(ratio);
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    state.lastRatio = ratio;
    previewScrubRatio(ratio);
  };

  const handleTrackPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    const ratio = computeRatioFromClientX(event.clientX);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    finishDrag(event.pointerId, ratio, false);
  };

  const handleTrackPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== event.pointerId) return;
    finishDrag(event.pointerId, state.lastRatio, true);
  };

  const handleTrackPointerLeave = () => {
    if (!dragRef.current) {
      setHoverRatio(null);
    }
  };

  const handleTrackKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const ws = wsRef.current;
    if (!ws || !readyRef.current || totalMsRef.current <= 0) return;
    const stepMs = event.shiftKey ? 10_000 : 5_000;
    let targetMs: number | null = null;
    if (event.key === 'ArrowLeft') targetMs = Math.max(0, currentMs - stepMs);
    else if (event.key === 'ArrowRight') targetMs = Math.min(totalMsRef.current, currentMs + stepMs);
    else if (event.key === 'Home') targetMs = 0;
    else if (event.key === 'End') targetMs = totalMsRef.current;
    if (targetMs === null) return;
    event.preventDefault();
    const ratio = targetMs / totalMsRef.current;
    ws.seekTo(ratio);
    setCurrentMs(targetMs);
    onTimeUpdateRef.current?.(targetMs, { source: 'seek' });
  };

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
  const playbackRatio = totalMs > 0 ? Math.min(1, Math.max(0, currentMs / totalMs)) : 0;
  const activeRatio = scrubRatio ?? playbackRatio;
  const showPlayhead = ready && (playing || scrubbing || currentMs > 0);
  const bubbleRatio = scrubbing ? activeRatio : hoverRatio;
  const bubbleMs = bubbleRatio !== null ? Math.round(bubbleRatio * totalMs) : 0;
  const bubbleSpeaker = useMemo(() => {
    if (bubbleRatio === null) return null;
    const found = findSpeakerAtTime(normalizedIntervals, bubbleMs);
    if (!found) return null;
    const trimmedName = found.speakerName.trim();
    return trimmedName ? { speakerIndex: found.speakerIndex, speakerName: trimmedName } : null;
  }, [bubbleRatio, normalizedIntervals, bubbleMs]);
  const bubbleLeftStyle = (() => {
    if (bubbleRatio === null) return '0%';
    if (trackWidth > 0) {
      const rawPx = bubbleRatio * trackWidth;
      const edgePad = bubbleSpeaker ? Math.min(36, trackWidth / 2) : Math.min(18, trackWidth / 2);
      const clampedPx = Math.min(Math.max(rawPx, edgePad), Math.max(edgePad, trackWidth - edgePad));
      return `${clampedPx}px`;
    }
    const minPct = bubbleSpeaker ? 14 : 6;
    const maxPct = bubbleSpeaker ? 86 : 94;
    return `${Math.min(maxPct, Math.max(minPct, bubbleRatio * 100))}%`;
  })();

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        onClick={togglePlay}
        disabled={!ready}
        aria-label={playing ? 'Pause playback' : 'Play recording'}
        className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-40"
      >
        {playing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" className="translate-x-[0.5px]" />}
      </button>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={ready ? 0 : -1}
        aria-label="Audio playback position"
        aria-valuemin={0}
        aria-valuemax={Math.max(0, totalMs)}
        aria-valuenow={Math.min(Math.max(0, currentMs), Math.max(0, totalMs))}
        aria-valuetext={`${formatClock(currentMs)} / ${formatClock(totalMs)}`}
        onPointerDown={handleTrackPointerDown}
        onPointerMove={handleTrackPointerMove}
        onPointerUp={handleTrackPointerUp}
        onPointerCancel={handleTrackPointerCancel}
        onLostPointerCapture={handleTrackPointerCancel}
        onPointerLeave={handleTrackPointerLeave}
        onKeyDown={handleTrackKeyDown}
        className={`relative flex h-9 min-w-0 flex-1 select-none items-center touch-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 ${
          ready ? (scrubbing ? 'cursor-grabbing' : 'cursor-pointer') : 'cursor-default opacity-60'
        }`}
      >
        <div ref={containerRef} className="pointer-events-none w-full" />

        {ready && hoverRatio !== null && !scrubbing && (
          <span
            aria-hidden="true"
            style={{ left: `${hoverRatio * 100}%` }}
            className="pointer-events-none absolute top-1/2 h-[24px] w-px -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/30"
          />
        )}

        {showPlayhead && (
          <span
            aria-hidden="true"
            style={{ left: `${activeRatio * 100}%` }}
            className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
          >
            <span className="block h-[26px] w-[1.5px] rounded-full bg-foreground" />
            <span
              className={`absolute top-1/2 left-1/2 size-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground ring-2 ring-white/90 transition-transform dark:ring-zinc-900/90 ${
                scrubbing ? 'scale-110' : 'scale-100'
              }`}
            />
          </span>
        )}

        {ready && bubbleRatio !== null && (
          <span
            aria-hidden="true"
            style={{ left: bubbleLeftStyle }}
            className={`pointer-events-none absolute -top-8 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-md bg-foreground py-0.5 text-[10.5px] font-medium text-background shadow-xs ${
              bubbleSpeaker ? 'px-2' : 'px-1.5'
            }`}
          >
            {bubbleSpeaker && (
              <>
                <span
                  style={{
                    backgroundColor: getSpeakerTooltipDotColor(bubbleSpeaker.speakerIndex, darkMode),
                  }}
                  className="size-1.5 shrink-0 rounded-full"
                />
                <span className="max-w-[108px] truncate">{bubbleSpeaker.speakerName}</span>
                <span className="opacity-40">·</span>
              </>
            )}
            <span className="font-mono tabular-nums">{formatClock(bubbleMs)}</span>
          </span>
        )}
      </div>

      <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-foreground/55">
        <span className="text-foreground/85">{formatClock(currentMs)}</span>
        <span className="mx-1 text-foreground/30">/</span>
        <span>{formatClock(totalMs)}</span>
      </span>

      <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border/70" />

      <button
        type="button"
        onClick={cycleRate}
        className="inline-flex h-7 min-w-[38px] shrink-0 cursor-pointer items-center justify-center rounded-full px-2 font-mono text-[11.5px] font-medium tabular-nums text-foreground/65 transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
      >
        {rate}x
      </button>
    </div>
  );
}

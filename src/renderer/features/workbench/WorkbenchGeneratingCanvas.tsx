import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from '@motus-ai/seed-sdk/react';
import type { WorkbenchCanvasAiActivity } from './workbench-canvas-context';

export type WorkbenchGeneratingCanvasProps = {
  aiActivity?: WorkbenchCanvasAiActivity | null;
  resolvedTheme?: 'light' | 'dark';
  active?: boolean;
};

type ThemeMode = 'light' | 'dark';

type PulseEmitter = {
  anchorX: number;
  anchorY: number;
  radiusMul: number;
  freq: number;
  phase: number;
  driftX: number;
  driftY: number;
  driftPhase: number;
};

type ThemePalette = {
  baseColor: string;
  accentColor: string;
  maxBaseAlpha: number;
  maxAccentAlpha: number;
};

const GRID_PITCH = 14;
const MIN_RADIUS = 0.35;
const MAX_RADIUS = 1.75;
const NOISE_THRESHOLD = 0.075;
const SPRITE_SIZE = 16;
const STATIC_SAMPLE_MS = 4800;

const THEME_PALETTES: Record<ThemeMode, ThemePalette> = {
  dark: {
    baseColor: '#e8eef6',
    accentColor: '#7dd3fc',
    maxBaseAlpha: 0.56,
    maxAccentAlpha: 0.36,
  },
  light: {
    baseColor: '#334155',
    accentColor: '#2563eb',
    maxBaseAlpha: 0.32,
    maxAccentAlpha: 0.28,
  },
};

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

const PULSE_EMITTERS: readonly PulseEmitter[] = Array.from({ length: 10 }, (_, index) => {
  const angle = index * GOLDEN_ANGLE + 0.45;
  const ring = 0.14 + 0.26 * ((index % 4) / 3) + 0.06 * Math.sin(index * 1.7);
  const clamp01 = (v: number) => Math.max(0.08, Math.min(0.92, v));
  return {
    anchorX: clamp01(0.5 + Math.cos(angle) * ring),
    anchorY: clamp01(0.5 + Math.sin(angle) * ring * 0.92),
    radiusMul: 0.86 + 0.34 * ((index * 7) % 5) / 4,
    freq: 0.00024 + 0.00014 * ((index * 3) % 5) / 4,
    phase: (index / 10) * Math.PI * 2,
    driftX: 18 + ((index * 5) % 4) * 5,
    driftY: 16 + ((index * 3) % 4) * 5,
    driftPhase: index * 1.37,
  };
});

function readDomTheme(): ThemeMode {
  if (typeof document === 'undefined') return 'dark';
  const root = document.documentElement;
  if (root.classList.contains('dark') || root.dataset.theme === 'dark') {
    return 'dark';
  }
  return 'light';
}

function dotHash(col: number, row: number): number {
  let h = Math.imul(col, 374761393) + Math.imul(row, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function createDotSprite(color: string): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const offscreen = document.createElement('canvas');
  offscreen.width = SPRITE_SIZE;
  offscreen.height = SPRITE_SIZE;
  const ctx = offscreen.getContext('2d');
  if (!ctx) return null;
  const center = SPRITE_SIZE / 2;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(center, center, center - 1.5, 0, Math.PI * 2);
  ctx.fill();
  return offscreen;
}

/**
 * Pure TypeScript + Canvas 2D breathing dot-grid generating canvas:
 * Shown ONLY while Stage 1 initial build compiles before the live sandbox UI mounts.
 * Features centered symmetric pitch, deterministic spatial seeding, localized
 * breathing pulse fields with a subtle cool-blue highlight on active crests,
 * ResizeObserver responsiveness, light/dark themes, and reduced-motion/visibility pausing.
 */
export function WorkbenchGeneratingCanvas({
  aiActivity,
  resolvedTheme,
  active = true,
}: WorkbenchGeneratingCanvasProps) {
  const reducedMotion = useReducedMotion();
  const isDone = aiActivity?.phase === 'done';
  const animateLayers = Boolean(active && !reducedMotion && !isDone);

  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [domTheme, setDomTheme] = useState<ThemeMode>(() => resolvedTheme ?? readDomTheme());

  useEffect(() => {
    if (resolvedTheme) {
      setDomTheme(resolvedTheme);
      return;
    }
    const updateTheme = () => setDomTheme(readDomTheme());
    updateTheme();
    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    return () => observer.disconnect();
  }, [resolvedTheme]);

  const effectiveTheme = resolvedTheme ?? domTheme;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    const palette = THEME_PALETTES[effectiveTheme];
    const baseSprite = createDotSprite(palette.baseColor);
    const accentSprite = createDotSprite(palette.accentColor);
    if (!baseSprite || !accentSprite) return;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let cols = 0;
    let rows = 0;
    let offsetX = 0;
    let offsetY = 0;
    let seeds = new Float32Array(0);
    let rafId: number | null = null;
    let startTs: number | null = null;
    let disposed = false;

    const activeSpots: Array<{ sx: number; sy: number; invR2: number; breath: number }> = [];

    const measure = () => {
      const rect = container.getBoundingClientRect();
      const nextWidth = Math.max(0, Math.round(rect.width || container.clientWidth || 0));
      const nextHeight = Math.max(0, Math.round(rect.height || container.clientHeight || 0));
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      if (nextWidth === 0 || nextHeight === 0) {
        width = 0;
        height = 0;
        return;
      }
      if (nextWidth === width && nextHeight === height && nextDpr === dpr) {
        return;
      }
      width = nextWidth;
      height = nextHeight;
      dpr = nextDpr;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      cols = Math.max(1, Math.floor((width - GRID_PITCH) / GRID_PITCH) + 1);
      rows = Math.max(1, Math.floor((height - GRID_PITCH) / GRID_PITCH) + 1);
      offsetX = (width - (cols - 1) * GRID_PITCH) * 0.5;
      offsetY = (height - (rows - 1) * GRID_PITCH) * 0.5;

      seeds = new Float32Array(cols * rows);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          seeds[r * cols + c] = dotHash(c, r);
        }
      }
    };

    const drawFrame = (timeMs: number) => {
      if (width <= 0 || height <= 0) return;

      const minDim = Math.max(1, Math.min(width, height));
      const baseRadius = minDim * 0.48;
      activeSpots.length = 0;

      for (let i = 0; i < PULSE_EMITTERS.length; i++) {
        const s = PULSE_EMITTERS[i];
        const rawWave = Math.sin(timeMs * s.freq + s.phase);
        if (rawWave <= 0.015) continue;
        const breath = rawWave * rawWave * (3 - 2 * rawWave);
        const sx = s.anchorX * width + Math.sin(timeMs * 0.00012 + s.driftPhase) * s.driftX;
        const sy = s.anchorY * height + Math.cos(timeMs * 0.0001 + s.driftPhase * 1.27) * s.driftY;
        const radius = baseRadius * s.radiusMul;
        activeSpots.push({ sx, sy, invR2: 1 / (radius * radius), breath });
      }

      ctx.clearRect(0, 0, width, height);

      const halfW = width * 0.5;
      const halfH = height * 0.5;
      const invHalfW = 1 / Math.max(1, halfW);
      const invHalfH = 1 / Math.max(1, halfH);

      let idx = 0;
      for (let r = 0; r < rows; r++) {
        const y = offsetY + r * GRID_PITCH;
        const ny = (y - halfH) * invHalfH;
        const ny2 = ny * ny;

        for (let c = 0; c < cols; c++) {
          const x = offsetX + c * GRID_PITCH;
          const seed = seeds[idx++];

          let maxSpot = 0;
          for (let i = 0; i < activeSpots.length; i++) {
            const sp = activeSpots[i];
            const dx = x - sp.sx;
            const dy = y - sp.sy;
            const distNorm = (dx * dx + dy * dy) * sp.invR2;
            if (distNorm >= 1) continue;
            const falloff = 1 - distNorm;
            const contribution = sp.breath * falloff * falloff;
            if (contribution > maxSpot) maxSpot = contribution;
          }

          const nx = (x - halfW) * invHalfW;
          const edgeDist = nx * nx + ny2;
          const edgeFeather = edgeDist <= 0.34 ? 1 : Math.max(0.15, 1 - (edgeDist - 0.34) * 0.52);

          const ambient =
            (Math.sin(x * 0.0014 + y * 0.0009 + timeMs * 0.00014) +
              Math.sin(x * -0.001 + y * 0.0013 + timeMs * 0.00017 + 1.9)) *
              0.25 +
            0.5;

          const combined = 0.24 * seed + 0.22 * ambient + 0.58 * maxSpot;
          const intensity = Math.pow(Math.min(1, combined), 2.75) * edgeFeather;
          if (intensity < NOISE_THRESHOLD) continue;

          const norm = Math.min(1, (intensity - NOISE_THRESHOLD) / (1 - NOISE_THRESHOLD));
          const radius = MIN_RADIUS + (MAX_RADIUS - MIN_RADIUS) * norm;
          const size = radius * 2;
          const drawX = x - radius;
          const drawY = y - radius;

          ctx.globalAlpha = palette.maxBaseAlpha * norm;
          ctx.drawImage(baseSprite, drawX, drawY, size, size);

          if (norm > 0.48) {
            const accentMix = (norm - 0.48) / 0.52;
            ctx.globalAlpha = palette.maxAccentAlpha * norm * accentMix;
            ctx.drawImage(accentSprite, drawX, drawY, size, size);
          }
        }
      }
      ctx.globalAlpha = 1;
    };

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const startOrRenderStatic = () => {
      stopLoop();
      measure();
      const shouldAnimate = animateLayers && document.visibilityState !== 'hidden';
      if (!shouldAnimate) {
        drawFrame(STATIC_SAMPLE_MS);
        return;
      }
      const tick = (now: number) => {
        if (disposed || document.visibilityState === 'hidden') {
          rafId = null;
          return;
        }
        if (startTs === null) startTs = now - STATIC_SAMPLE_MS;
        drawFrame(now - startTs);
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    };

    startOrRenderStatic();

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        measure();
        if (!animateLayers || document.visibilityState === 'hidden') {
          drawFrame(STATIC_SAMPLE_MS);
        }
      });
      resizeObserver.observe(container);
    } else {
      window.addEventListener('resize', startOrRenderStatic);
    }

    const onVisibilityChange = () => {
      startOrRenderStatic();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disposed = true;
      stopLoop();
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else {
        window.removeEventListener('resize', startOrRenderStatic);
      }
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [animateLayers, effectiveTheme]);

  return (
    <motion.div
      ref={containerRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.995 }}
      transition={{ duration: reducedMotion ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
      data-slot="workbench-generating-stage"
      data-theme={effectiveTheme}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none"
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        data-slot="workbench-generating-canvas"
        className="pointer-events-none absolute inset-0 block size-full"
      />
    </motion.div>
  );
}

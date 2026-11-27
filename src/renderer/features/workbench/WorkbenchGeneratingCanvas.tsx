import { motion } from 'motion/react';
import { useReducedMotion } from '@motus-ai/seed-sdk/react';
import type { WorkbenchCanvasAiActivity } from './workbench-canvas-context';

export type WorkbenchGeneratingCanvasProps = {
  aiActivity?: WorkbenchCanvasAiActivity | null;
};

/**
 * 9.5+ Optical Multi-Layer Generating Canvas:
 * Shown ONLY for the brief initial window before Stage 1 real React UI compiles and mounts
 * into the live sandbox iframe via `workbench.bundle_preview` HMR.
 * 1. Center-feathered 20x20 dot-grid (no harsh corner edges)
 * 2. Masked optical dot-grid illumination (lights up the underlying dots as the beam sweeps, zero muddy fog)
 * 3. Organic ambient mesh aura (slow, subtle multi-hue depth breathing)
 */
export function WorkbenchGeneratingCanvas({ aiActivity }: WorkbenchGeneratingCanvasProps) {
  const reducedMotion = useReducedMotion();
  const isDone = aiActivity?.phase === 'done';
  const animateLayers = !reducedMotion && !isDone;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.995 }}
      transition={{ duration: reducedMotion ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none"
    >
      {/* Layer 1 & 2: Feathered radial vignette wrapping base dot-grid + optical illuminated dot-grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          WebkitMaskImage: 'radial-gradient(ellipse 78% 72% at 50% 48%, #000 34%, transparent 100%)',
          maskImage: 'radial-gradient(ellipse 78% 72% at 50% 48%, #000 34%, transparent 100%)',
        }}
      >
        <div
          className="absolute inset-0 opacity-70 dark:opacity-45"
          style={{
            backgroundImage:
              'radial-gradient(circle, color-mix(in srgb, var(--foreground) 15%, transparent) 1px, transparent 1px)',
            backgroundSize: '20px 20px',
          }}
        />
        {animateLayers && <div className="wb-dot-illumination absolute inset-0" />}
      </div>

      {/* Layer 3: Subtle organic ambient mesh aura (Apple Intelligence / Stitch depth) */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <motion.div
          animate={
            animateLayers
              ? { x: ['-4%', '6%', '-2%'], y: ['-3%', '5%', '-1%'], scale: [0.96, 1.06, 0.98] }
              : undefined
          }
          transition={animateLayers ? { duration: 7.5, repeat: Infinity, repeatType: 'mirror', ease: 'easeInOut' } : undefined}
          className="absolute -top-24 left-[12%] h-[360px] w-[420px] rounded-full bg-[#007aff]/[0.065] blur-[88px] dark:bg-[#0a84ff]/[0.12]"
        />
        <motion.div
          animate={
            animateLayers
              ? { x: ['4%', '-6%', '2%'], y: ['4%', '-4%', '2%'], scale: [1.04, 0.95, 1.02] }
              : undefined
          }
          transition={animateLayers ? { duration: 9.2, repeat: Infinity, repeatType: 'mirror', ease: 'easeInOut' } : undefined}
          className="absolute right-[10%] -bottom-24 h-[340px] w-[420px] rounded-full bg-[#6366f1]/[0.055] blur-[88px] dark:bg-[#38bdf8]/[0.10]"
        />
      </div>

      <div className="relative flex flex-1" />
    </motion.div>
  );
}

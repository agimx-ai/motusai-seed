import { motion } from 'motion/react';
import { useReducedMotion } from '@motus-ai/seed-sdk/react';
import type { WorkbenchCanvasAiActivity } from './workbench-canvas-context';

export type WorkbenchGeneratingCanvasProps = {
  aiActivity?: WorkbenchCanvasAiActivity | null;
};

/**
 * Pure Full-Canvas Ambient Shimmer:
 * Shown ONLY for the brief initial window before Stage 1 real React UI compiles and mounts
 * into the live sandbox iframe via `workbench.bundle_preview` HMR.
 * Deliberately renders ZERO schematic wireframes or guessed charts/tables so what the user
 * watches appear on screen is ALWAYS 100% the real micro-app, never a mismatched mockup.
 */
export function WorkbenchGeneratingCanvas({ aiActivity }: WorkbenchGeneratingCanvasProps) {
  const reducedMotion = useReducedMotion();
  const isDone = aiActivity?.phase === 'done';

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.995 }}
      transition={{ duration: reducedMotion ? 0 : 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-background select-none"
    >
      {/* Subtle architectural dot grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-60 dark:opacity-35"
        style={{
          backgroundImage:
            'radial-gradient(circle, color-mix(in srgb, var(--foreground) 14%, transparent) 1px, transparent 1px)',
          backgroundSize: '22px 22px',
        }}
      />

      {/* Ambient full-canvas shimmer sweep */}
      {!reducedMotion && !isDone && (
        <motion.div
          aria-hidden="true"
          initial={{ x: '-55%' }}
          animate={{ x: '165%' }}
          transition={{ duration: 2.3, repeat: Infinity, ease: 'easeInOut' }}
          className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-[#007aff]/[0.09] to-transparent dark:via-[#0a84ff]/[0.14]"
        />
      )}

      <div className="relative flex flex-1" />
    </motion.div>
  );
}

import type { CSSProperties } from 'react';

function shimmerDelay(ms: number): CSSProperties {
  return { '--seed-shimmer-delay': `${ms}ms` } as CSSProperties;
}

const STYLE_CARD_SLOTS = [0, 1, 2, 3, 4] as const;

export function WorkbenchHomeSkeleton({ label }: { label: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={label}
      data-slot="workbench-home-skeleton"
      className="relative @container flex h-full min-h-0 flex-1 flex-col items-center justify-center bg-[var(--seed-canvas-bg)] px-6 pb-10 sm:px-8"
    >
      {/* Brand Title Row Placeholder */}
      <div
        aria-hidden="true"
        className="mb-7 flex items-center gap-2.5 @5xl:mb-8"
      >
        <div
          className="seed-skeleton-shimmer h-7 w-7 shrink-0 rounded-[8px]"
          style={shimmerDelay(0)}
        />
        <div
          className="seed-skeleton-shimmer h-6 w-48 rounded-lg"
          style={shimmerDelay(45)}
        />
      </div>

      {/* Prompt Composer Card Placeholder */}
      <div
        aria-hidden="true"
        className="w-full max-w-[clamp(560px,62cqi,740px)]"
      >
        <div className="rounded-[22px] border border-black/[0.08] bg-white p-2 shadow-[0_8px_30px_-12px_rgba(0,0,0,0.08)] dark:border-white/[0.08] dark:bg-[#1a1a1a] dark:shadow-[0_12px_36px_-12px_rgba(0,0,0,0.5)]">
          <div className="flex min-h-[64px] flex-col gap-2.5 px-2 pt-2.5 pb-3 @5xl:min-h-[72px]">
            <div
              className="seed-skeleton-shimmer h-3.5 w-3/4 rounded-full"
              style={shimmerDelay(90)}
            />
            <div
              className="seed-skeleton-shimmer h-3.5 w-2/5 rounded-full"
              style={shimmerDelay(135)}
            />
          </div>
          <div className="flex items-center justify-between px-0.5 pt-0.5">
            <div className="flex items-center gap-1.5">
              <div
                className="seed-skeleton-shimmer h-7 w-7 rounded-full"
                style={shimmerDelay(150)}
              />
              <div
                className="seed-skeleton-shimmer h-7 w-28 rounded-full"
                style={shimmerDelay(180)}
              />
            </div>
            <div className="flex items-center gap-1.5">
              <div
                className="seed-skeleton-shimmer h-7 w-20 rounded-full"
                style={shimmerDelay(195)}
              />
              <div
                className="seed-skeleton-shimmer h-7 w-7 rounded-full"
                style={shimmerDelay(210)}
              />
              <div
                className="seed-skeleton-shimmer h-7 w-7 rounded-full"
                style={shimmerDelay(240)}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Style Presets Row Placeholder */}
      <div
        aria-hidden="true"
        className="mt-5 grid w-full max-w-[460px] grid-cols-5 gap-3"
      >
        {STYLE_CARD_SLOTS.map((slot) => (
          <div key={slot} className="flex flex-col items-center">
            <div
              className="seed-skeleton-shimmer aspect-[16/10] w-full rounded-[8px] border border-black/[0.06] dark:border-white/[0.08]"
              style={shimmerDelay(160 + slot * 45)}
            />
            <div
              className="seed-skeleton-shimmer mt-1.5 h-2.5 w-11 rounded-full"
              style={shimmerDelay(190 + slot * 45)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

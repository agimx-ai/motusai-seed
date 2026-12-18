import { useId } from 'react';

export type WatermarkSurface = 'adaptive' | 'light-paper' | 'media';

export function WatermarkOverlay({
  text,
  surface = 'adaptive',
}: {
  text?: string;
  surface?: WatermarkSurface;
}) {
  const clean = typeof text === 'string' ? text.trim() : '';
  const patternId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean) return null;

  const textProps =
    surface === 'light-paper'
      ? {
          fill: '#334155',
          fillOpacity: 0.13,
        }
      : surface === 'media'
        ? {
            fill: '#64748b',
            fillOpacity: 0.18,
            stroke: '#ffffff',
            strokeOpacity: 0.22,
            strokeWidth: 0.75,
            paintOrder: 'stroke' as const,
          }
        : {
            fill: 'currentColor',
            fillOpacity: 0.095,
          };

  return (
    <div
      aria-hidden="true"
      data-slot="preview-watermark"
      data-surface={surface}
      className="pointer-events-none absolute inset-0 z-10 select-none overflow-hidden"
    >
      <svg
        className={surface === 'adaptive' ? 'h-full w-full text-foreground' : 'h-full w-full'}
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern
            id={`wb-wm-${patternId}`}
            width="280"
            height="170"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-24)"
          >
            <text
              x="20"
              y="90"
              {...textProps}
              fontSize="14"
              fontWeight="500"
              fontFamily="-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Segoe UI', sans-serif"
            >
              {clean.slice(0, 40)}
            </text>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#wb-wm-${patternId})`} />
      </svg>
    </div>
  );
}

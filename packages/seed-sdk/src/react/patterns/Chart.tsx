import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '../primitives/utils';
import { getUiLocale, normalizeUiLocale, useSeedUiI18n, type SeedUiLocale } from '../i18n/index';

export const CHART_PALETTE = [
  '#2563eb',
  '#10b981',
  '#f59e0b',
  '#8b5cf6',
  '#ec4899',
  '#06b6d4',
] as const;

export type ChartSeries = {
  key: string;
  label: string;
  color?: string;
};

export type PieChartDatum = {
  label: string;
  value: number;
  color?: string;
};

export type ComputedPieSlice = {
  label: string;
  value: number;
  color: string;
  ratio: number;
  startAngle: number;
  endAngle: number;
};

/**
 * Formats chart axis ticks and tooltip numbers compactly using Intl.NumberFormat for the active locale.
 */
export function formatCompactChartValue(value: number, unit = '', locale: SeedUiLocale = getUiLocale()): string {
  if (!Number.isFinite(value)) return '—';
  const normalized = normalizeUiLocale(locale);
  const abs = Math.abs(value);
  let formatted: string;
  if (abs < 1000) {
    formatted = Number.isInteger(value)
      ? value.toLocaleString(normalized)
      : Number(value.toFixed(1)).toLocaleString(normalized);
  } else {
    formatted = new Intl.NumberFormat(normalized, {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(value);
  }
  return `${formatted}${unit}`;
}

/**
 * Computes clean, human-readable non-negative Y-axis ticks starting from 0.
 */
export function computeNiceScale(maxValue: number, tickCount = 5): { max: number; ticks: number[] } {
  const segments = Math.max(2, Math.floor(tickCount) - 1);
  if (!Number.isFinite(maxValue) || maxValue <= 0) {
    const ticks = Array.from({ length: segments + 1 }, (_, i) => i);
    return { max: segments, ticks };
  }
  const rawStep = maxValue / segments;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const fraction = rawStep / magnitude;
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10;
  const niceStep = niceFraction * magnitude;
  const max = Number((niceStep * segments).toFixed(6));
  const ticks = Array.from({ length: segments + 1 }, (_, i) => Number((i * niceStep).toFixed(6)));
  return { max, ticks };
}

/**
 * Computes clockwise pie/donut slice geometry starting at 12 o'clock (-PI/2).
 */
export function computePieSlices(items: PieChartDatum[]): ComputedPieSlice[] {
  const valid = items.filter((item) => Number.isFinite(item.value) && item.value > 0);
  const total = valid.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0) return [];

  let angle = -Math.PI / 2;
  return valid.map((item, idx) => {
    const ratio = item.value / total;
    const sweep = ratio * Math.PI * 2;
    const slice: ComputedPieSlice = {
      label: item.label,
      value: item.value,
      color: item.color ?? CHART_PALETTE[idx % CHART_PALETTE.length],
      ratio,
      startAngle: angle,
      endAngle: angle + sweep,
    };
    angle += sweep;
    return slice;
  });
}

function useContainerWidth(defaultWidth = 640) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(defaultWidth);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 120) {
        setWidth((prev) => (Math.abs(prev - next) >= 2 ? next : prev));
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    let rafId = 0;
    const ro = new ResizeObserver(() => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        measure();
      });
    });
    ro.observe(el);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, []);

  return { containerRef, width };
}

function readNumericValue(datum: Record<string, unknown>, key: string): number {
  const raw = datum[key];
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function resolveXLabel(datum: Record<string, unknown>, xKey: string, index: number): string {
  const raw = datum[xKey];
  if (raw === undefined || raw === null) return String(index + 1);
  return String(raw);
}

function ChartLegend({
  series,
  activeKey,
  onHoverKey,
}: {
  series: Array<{ key: string; label: string; color: string }>;
  activeKey: string | null;
  onHoverKey: (key: string | null) => void;
}) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-xs">
      {series.map((s) => {
        const dimmed = activeKey !== null && activeKey !== s.key;
        return (
          <button
            key={s.key}
            type="button"
            onMouseEnter={() => onHoverKey(s.key)}
            onMouseLeave={() => onHoverKey(null)}
            className={cn(
              'inline-flex cursor-pointer items-center gap-1.5 transition-opacity',
              dimmed ? 'opacity-40' : 'opacity-100',
            )}
          >
            <span className="inline-block size-2.5 rounded-[3px]" style={{ backgroundColor: s.color }} />
            <span className="text-muted-foreground">{s.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function ChartEmpty({ height, text }: { height: number; text: string }) {
  return (
    <div
      style={{ height }}
      className="flex w-full items-center justify-center rounded-lg border border-dashed border-border bg-muted/15 text-xs text-muted-foreground"
    >
      {text}
    </div>
  );
}

export type BarChartProps<TDatum extends Record<string, unknown> = Record<string, unknown>> = {
  data: TDatum[];
  xKey: string;
  series: ChartSeries[];
  stacked?: boolean;
  height?: number;
  unit?: string;
  valueFormatter?: (value: number) => string;
  showLegend?: boolean;
  showValues?: boolean;
  emptyText?: string;
  onSelectDatum?: (datum: TDatum, seriesKey: string, index: number) => void;
  className?: string;
};

/**
 * Responsive multi-series grouped or stacked SVG BarChart with interactive Studio Admin tooltip.
 */
export function BarChart<TDatum extends Record<string, unknown>>({
  data,
  xKey,
  series,
  stacked = false,
  height = 240,
  unit = '',
  valueFormatter,
  showLegend = true,
  showValues = false,
  emptyText,
  onSelectDatum,
  className,
}: BarChartProps<TDatum>) {
  const { t, locale } = useSeedUiI18n();
  const resolvedEmptyText = emptyText ?? t('chart.emptyBar');
  const { containerRef, width } = useContainerWidth(640);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [hoveredSeries, setHoveredSeries] = useState<string | null>(null);

  const normalizedSeries = useMemo(
    () =>
      series.map((s, idx) => ({
        ...s,
        color: s.color ?? CHART_PALETTE[idx % CHART_PALETTE.length],
      })),
    [series],
  );

  const formatVal = useMemo(
    () => valueFormatter ?? ((val: number) => formatCompactChartValue(val, unit, locale)),
    [locale, unit, valueFormatter],
  );

  const { max, ticks } = useMemo(() => {
    let peak = 0;
    for (const datum of data) {
      if (stacked) {
        let sum = 0;
        for (const s of normalizedSeries) {
          sum += Math.max(0, readNumericValue(datum, s.key));
        }
        if (sum > peak) peak = sum;
      } else {
        for (const s of normalizedSeries) {
          const v = Math.max(0, readNumericValue(datum, s.key));
          if (v > peak) peak = v;
        }
      }
    }
    return computeNiceScale(peak, 5);
  }, [data, normalizedSeries, stacked]);

  if (data.length === 0 || normalizedSeries.length === 0) {
    return (
      <div ref={containerRef} className={cn('w-full', className)}>
        <ChartEmpty height={height} text={resolvedEmptyText} />
      </div>
    );
  }

  const margin = { top: 14, right: 12, bottom: 28, left: 52 };
  const plotW = Math.max(120, width - margin.left - margin.right);
  const plotH = Math.max(80, height - margin.top - margin.bottom);
  const bandW = plotW / data.length;
  const labelStride = Math.max(1, Math.ceil((data.length * 56) / plotW));

  const activeDatum = hoveredIndex !== null ? data[hoveredIndex] : undefined;
  const tooltipLeftPct =
    hoveredIndex !== null ? Math.min(82, Math.max(18, ((margin.left + (hoveredIndex + 0.5) * bandW) / width) * 100)) : 50;

  return (
    <div ref={containerRef} className={cn('relative w-full select-none', className)}>
      {showLegend && normalizedSeries.length > 1 && (
        <ChartLegend series={normalizedSeries} activeKey={hoveredSeries} onHoverKey={setHoveredSeries} />
      )}

      <div className="relative">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="block w-full overflow-visible"
          style={{ height }}
          role="img"
          aria-label={t('chart.barAria')}
        >
          {ticks.map((tick) => {
            const y = margin.top + plotH - (tick / max) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={margin.left}
                  x2={margin.left + plotW}
                  y1={y}
                  y2={y}
                  stroke="currentColor"
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                  className={tick === 0 ? 'text-border' : 'text-border/70'}
                />
                <text
                  x={margin.left - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-muted-foreground text-[11px] tabular-nums"
                >
                  {formatVal(tick)}
                </text>
              </g>
            );
          })}

          {data.map((datum, idx) => {
            const bandX = margin.left + idx * bandW;
            const isHovered = hoveredIndex === idx;
            const innerW = Math.max(6, Math.min(64, bandW * 0.68));
            const innerX = bandX + (bandW - innerW) / 2;
            const xLabel = resolveXLabel(datum, xKey, idx);
            const showXLabel = idx % labelStride === 0 || idx === data.length - 1;

            let runningStackHeight = 0;

            return (
              <g
                key={`${xLabel}-${idx}`}
                onMouseEnter={() => setHoveredIndex(idx)}
                onMouseLeave={() => setHoveredIndex(null)}
              >
                <rect
                  x={bandX}
                  y={margin.top}
                  width={bandW}
                  height={plotH}
                  fill="currentColor"
                  className={cn(
                    'transition-opacity',
                    isHovered ? 'text-muted/35 opacity-100' : 'text-transparent opacity-0',
                  )}
                />

                {stacked
                  ? normalizedSeries.map((s, sIdx) => {
                      const val = Math.max(0, readNumericValue(datum, s.key));
                      const segH = (val / max) * plotH;
                      const barW = Math.min(36, innerW);
                      const barX = bandX + (bandW - barW) / 2;
                      const barY = margin.top + plotH - runningStackHeight - segH;
                      runningStackHeight += segH;
                      const dimmed = hoveredSeries !== null && hoveredSeries !== s.key;
                      const isTopSegment = sIdx === normalizedSeries.length - 1;
                      return (
                        <rect
                          key={s.key}
                          x={barX}
                          y={barY}
                          width={barW}
                          height={Math.max(val > 0 ? 1.5 : 0, segH)}
                          rx={isTopSegment ? 3 : 0}
                          fill={s.color}
                          opacity={dimmed ? 0.35 : 0.92}
                          className={onSelectDatum ? 'cursor-pointer transition-opacity' : 'transition-opacity'}
                          onClick={() => onSelectDatum?.(datum, s.key, idx)}
                        />
                      );
                    })
                  : normalizedSeries.map((s, sIdx) => {
                      const val = Math.max(0, readNumericValue(datum, s.key));
                      const gap = normalizedSeries.length > 1 ? 3 : 0;
                      const singleW = Math.min(
                        34,
                        Math.max(4, (innerW - gap * (normalizedSeries.length - 1)) / normalizedSeries.length),
                      );
                      const totalGroupW = singleW * normalizedSeries.length + gap * (normalizedSeries.length - 1);
                      const groupStartX = bandX + (bandW - totalGroupW) / 2;
                      const barX = groupStartX + sIdx * (singleW + gap);
                      const barH = (val / max) * plotH;
                      const barY = margin.top + plotH - barH;
                      const dimmed = hoveredSeries !== null && hoveredSeries !== s.key;

                      return (
                        <g key={s.key}>
                          <rect
                            x={barX}
                            y={barY}
                            width={singleW}
                            height={Math.max(val > 0 ? 2 : 0, barH)}
                            rx={3}
                            fill={s.color}
                            opacity={dimmed ? 0.35 : isHovered ? 1 : 0.88}
                            className={onSelectDatum ? 'cursor-pointer transition-opacity' : 'transition-opacity'}
                            onClick={() => onSelectDatum?.(datum, s.key, idx)}
                          />
                          {showValues && val > 0 && (
                            <text
                              x={barX + singleW / 2}
                              y={Math.max(margin.top + 8, barY - 4)}
                              textAnchor="middle"
                              className="fill-muted-foreground text-[10px] tabular-nums"
                            >
                              {formatVal(val)}
                            </text>
                          )}
                        </g>
                      );
                    })}

                {showXLabel && (
                  <text
                    x={innerX + innerW / 2}
                    y={height - 8}
                    textAnchor="middle"
                    className="fill-muted-foreground text-[11px]"
                  >
                    {xLabel.length > 10 ? `${xLabel.slice(0, 9)}…` : xLabel}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {activeDatum && hoveredIndex !== null && (
          <div
            style={{ left: `${tooltipLeftPct}%` }}
            className="pointer-events-none absolute top-2 z-10 min-w-[136px] -translate-x-1/2 rounded-lg border border-border bg-popover/95 px-2.5 py-2 text-xs text-popover-foreground shadow-lg backdrop-blur-xs"
          >
            <div className="mb-1 font-semibold text-foreground">{resolveXLabel(activeDatum, xKey, hoveredIndex)}</div>
            <div className="space-y-0.5">
              {normalizedSeries.map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <span className="inline-block size-2 rounded-full" style={{ backgroundColor: s.color }} />
                    <span>{s.label}</span>
                  </span>
                  <span className="font-medium tabular-nums text-foreground">
                    {formatVal(readNumericValue(activeDatum, s.key))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export type LineChartProps<TDatum extends Record<string, unknown> = Record<string, unknown>> = {
  data: TDatum[];
  xKey: string;
  series: ChartSeries[];
  area?: boolean;
  smooth?: boolean;
  showDots?: boolean;
  height?: number;
  unit?: string;
  valueFormatter?: (value: number) => string;
  showLegend?: boolean;
  emptyText?: string;
  onSelectDatum?: (datum: TDatum, seriesKey: string, index: number) => void;
  className?: string;
};

function buildSmoothPath(points: Array<{ x: number; y: number }>, minY: number, maxY: number): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  if (points.length === 2) {
    return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  }
  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y));
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

/**
 * Responsive multi-series SVG Line/Area chart with crosshair guideline and floating tooltip.
 */
export function LineChart<TDatum extends Record<string, unknown>>({
  data,
  xKey,
  series,
  area = false,
  smooth = true,
  showDots,
  height = 240,
  unit = '',
  valueFormatter,
  showLegend = true,
  emptyText,
  onSelectDatum,
  className,
}: LineChartProps<TDatum>) {
  const { t, locale } = useSeedUiI18n();
  const resolvedEmptyText = emptyText ?? t('chart.emptyLine');
  const uid = useId().replace(/:/g, '');
  const { containerRef, width } = useContainerWidth(640);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [hoveredSeries, setHoveredSeries] = useState<string | null>(null);

  const normalizedSeries = useMemo(
    () =>
      series.map((s, idx) => ({
        ...s,
        color: s.color ?? CHART_PALETTE[idx % CHART_PALETTE.length],
      })),
    [series],
  );

  const formatVal = useMemo(
    () => valueFormatter ?? ((val: number) => formatCompactChartValue(val, unit, locale)),
    [locale, unit, valueFormatter],
  );

  const { max, ticks } = useMemo(() => {
    let peak = 0;
    for (const datum of data) {
      for (const s of normalizedSeries) {
        const v = Math.max(0, readNumericValue(datum, s.key));
        if (v > peak) peak = v;
      }
    }
    return computeNiceScale(peak, 5);
  }, [data, normalizedSeries]);

  if (data.length === 0 || normalizedSeries.length === 0) {
    return (
      <div ref={containerRef} className={cn('w-full', className)}>
        <ChartEmpty height={height} text={resolvedEmptyText} />
      </div>
    );
  }

  const margin = { top: 16, right: 16, bottom: 28, left: 52 };
  const plotW = Math.max(120, width - margin.left - margin.right);
  const plotH = Math.max(80, height - margin.top - margin.bottom);
  const baselineY = margin.top + plotH;
  const xForIndex = (idx: number) =>
    data.length === 1 ? margin.left + plotW / 2 : margin.left + (idx / (data.length - 1)) * plotW;
  const labelStride = Math.max(1, Math.ceil((data.length * 60) / plotW));
  const shouldRenderDots = showDots ?? data.length <= 24;

  const seriesGeometries = normalizedSeries.map((s) => {
    const points = data.map((datum, idx) => {
      const value = Math.max(0, readNumericValue(datum, s.key));
      const x = xForIndex(idx);
      const y = baselineY - (value / max) * plotH;
      return { x, y, value };
    });
    const linePath = smooth
      ? buildSmoothPath(points, margin.top, baselineY)
      : points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');
    const first = points[0];
    const last = points[points.length - 1];
    const areaPath =
      area && points.length >= 2
        ? `${linePath} L ${last.x.toFixed(2)} ${baselineY.toFixed(2)} L ${first.x.toFixed(2)} ${baselineY.toFixed(2)} Z`
        : '';
    return { series: s, points, linePath, areaPath };
  });

  const activeDatum = hoveredIndex !== null ? data[hoveredIndex] : undefined;
  const activeX = hoveredIndex !== null ? xForIndex(hoveredIndex) : 0;
  const tooltipLeftPct = hoveredIndex !== null ? Math.min(82, Math.max(18, (activeX / width) * 100)) : 50;

  return (
    <div ref={containerRef} className={cn('relative w-full select-none', className)}>
      {showLegend && normalizedSeries.length > 1 && (
        <ChartLegend series={normalizedSeries} activeKey={hoveredSeries} onHoverKey={setHoveredSeries} />
      )}

      <div className="relative">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="block w-full overflow-visible"
          style={{ height }}
          role="img"
          aria-label={t('chart.lineAria')}
        >
          <defs>
            {normalizedSeries.map((s, sIdx) => (
              <linearGradient key={s.key} id={`${uid}-grad-${sIdx}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity="0.24" />
                <stop offset="100%" stopColor={s.color} stopOpacity="0.01" />
              </linearGradient>
            ))}
          </defs>

          {ticks.map((tick) => {
            const y = baselineY - (tick / max) * plotH;
            return (
              <g key={tick}>
                <line
                  x1={margin.left}
                  x2={margin.left + plotW}
                  y1={y}
                  y2={y}
                  stroke="currentColor"
                  strokeDasharray={tick === 0 ? undefined : '3 3'}
                  className={tick === 0 ? 'text-border' : 'text-border/70'}
                />
                <text
                  x={margin.left - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-muted-foreground text-[11px] tabular-nums"
                >
                  {formatVal(tick)}
                </text>
              </g>
            );
          })}

          {hoveredIndex !== null && (
            <line
              x1={activeX}
              x2={activeX}
              y1={margin.top}
              y2={baselineY}
              stroke="currentColor"
              strokeDasharray="3 3"
              className="text-muted-foreground/50"
            />
          )}

          {seriesGeometries.map(({ series: s, points, linePath, areaPath }, sIdx) => {
            const dimmed = hoveredSeries !== null && hoveredSeries !== s.key;
            return (
              <g key={s.key} opacity={dimmed ? 0.25 : 1} className="transition-opacity">
                {area && areaPath && <path d={areaPath} fill={`url(#${uid}-grad-${sIdx})`} />}
                <path d={linePath} fill="none" stroke={s.color} strokeWidth={2.25} strokeLinecap="round" />
                {points.map((pt, idx) => {
                  const isPointActive = hoveredIndex === idx;
                  if (!shouldRenderDots && !isPointActive) return null;
                  return (
                    <circle
                      key={idx}
                      cx={pt.x}
                      cy={pt.y}
                      r={isPointActive ? 4.5 : 2.75}
                      fill={s.color}
                      stroke="var(--background, #ffffff)"
                      strokeWidth={isPointActive ? 2 : 1.5}
                    />
                  );
                })}
              </g>
            );
          })}

          {data.map((datum, idx) => {
            const cx = xForIndex(idx);
            const sliceW = data.length === 1 ? plotW : plotW / Math.max(1, data.length - 1);
            const hitX = Math.max(margin.left, cx - sliceW / 2);
            const hitW = Math.min(margin.left + plotW, cx + sliceW / 2) - hitX;
            const xLabel = resolveXLabel(datum, xKey, idx);
            const showXLabel = idx % labelStride === 0 || idx === data.length - 1;

            return (
              <g key={`${xLabel}-${idx}`}>
                {showXLabel && (
                  <text x={cx} y={height - 8} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                    {xLabel.length > 10 ? `${xLabel.slice(0, 9)}…` : xLabel}
                  </text>
                )}
                <rect
                  x={hitX}
                  y={margin.top}
                  width={Math.max(8, hitW)}
                  height={plotH}
                  fill="transparent"
                  className={onSelectDatum ? 'cursor-pointer' : undefined}
                  onMouseEnter={() => setHoveredIndex(idx)}
                  onMouseLeave={() => setHoveredIndex(null)}
                  onClick={() => onSelectDatum?.(datum, normalizedSeries[0]?.key ?? '', idx)}
                />
              </g>
            );
          })}
        </svg>

        {activeDatum && hoveredIndex !== null && (
          <div
            style={{ left: `${tooltipLeftPct}%` }}
            className="pointer-events-none absolute top-2 z-10 min-w-[136px] -translate-x-1/2 rounded-lg border border-border bg-popover/95 px-2.5 py-2 text-xs text-popover-foreground shadow-lg backdrop-blur-xs"
          >
            <div className="mb-1 font-semibold text-foreground">{resolveXLabel(activeDatum, xKey, hoveredIndex)}</div>
            <div className="space-y-0.5">
              {normalizedSeries.map((s) => (
                <div key={s.key} className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <span className="inline-block size-2 rounded-full" style={{ backgroundColor: s.color }} />
                    <span>{s.label}</span>
                  </span>
                  <span className="font-medium tabular-nums text-foreground">
                    {formatVal(readNumericValue(activeDatum, s.key))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export type PieChartProps = {
  data: PieChartDatum[];
  donut?: boolean;
  centerLabel?: ReactNode;
  centerValue?: ReactNode;
  height?: number;
  unit?: string;
  valueFormatter?: (value: number) => string;
  showLegend?: boolean;
  emptyText?: string;
  onSelectSlice?: (slice: { label: string; value: number; ratio: number }, index: number) => void;
  className?: string;
};

function describeArcSegment(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const x1 = cx + outerR * Math.cos(startAngle);
  const y1 = cy + outerR * Math.sin(startAngle);
  const x2 = cx + outerR * Math.cos(endAngle);
  const y2 = cy + outerR * Math.sin(endAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;

  if (innerR <= 0) {
    return `M ${cx} ${cy} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
  }

  const ix2 = cx + innerR * Math.cos(endAngle);
  const iy2 = cy + innerR * Math.sin(endAngle);
  const ix1 = cx + innerR * Math.cos(startAngle);
  const iy1 = cy + innerR * Math.sin(startAngle);
  return [
    `M ${x1.toFixed(2)} ${y1.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
    `L ${ix2.toFixed(2)} ${iy2.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${ix1.toFixed(2)} ${iy1.toFixed(2)}`,
    'Z',
  ].join(' ');
}

/**
 * Responsive Pie / Donut Chart with interactive hover breakdown and legend.
 */
export function PieChart({
  data,
  donut = true,
  centerLabel,
  centerValue,
  height = 220,
  unit = '',
  valueFormatter,
  showLegend = true,
  emptyText,
  onSelectSlice,
  className,
}: PieChartProps) {
  const { t, locale } = useSeedUiI18n();
  const resolvedCenterLabelDefault = centerLabel ?? t('chart.total');
  const resolvedEmptyText = emptyText ?? t('chart.emptyPie');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const slices = useMemo(() => computePieSlices(data), [data]);
  const total = useMemo(() => slices.reduce((sum, s) => sum + s.value, 0), [slices]);

  const formatVal = useMemo(
    () => valueFormatter ?? ((val: number) => formatCompactChartValue(val, unit, locale)),
    [locale, unit, valueFormatter],
  );

  if (slices.length === 0) {
    return <ChartEmpty height={height} text={resolvedEmptyText} />;
  }

  const size = Math.max(160, height);
  const cx = size / 2;
  const cy = size / 2;
  const outerR = size * 0.42;
  const innerR = donut ? size * 0.27 : 0;

  const activeSlice = hoveredIdx !== null ? slices[hoveredIdx] : null;
  const resolvedCenterValue = activeSlice
    ? formatVal(activeSlice.value)
    : (centerValue ?? formatVal(total));
  const resolvedCenterLabel = activeSlice
    ? t('chart.sliceLabel', { label: activeSlice.label, percent: Math.round(activeSlice.ratio * 100) })
    : resolvedCenterLabelDefault;

  return (
    <div className={cn('flex flex-col items-center gap-4 sm:flex-row sm:items-center', className)}>
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={t('chart.pieAria')}>
          {slices.map((slice, idx) => {
            const isHovered = hoveredIdx === idx;
            const dimmed = hoveredIdx !== null && !isHovered;
            const isFullCircle = slice.ratio >= 0.9999;
            const activeOuter = isHovered ? outerR + 3 : outerR;

            if (isFullCircle) {
              if (donut) {
                const ringR = (activeOuter + innerR) / 2;
                const ringW = activeOuter - innerR;
                return (
                  <circle
                    key={slice.label}
                    cx={cx}
                    cy={cy}
                    r={ringR}
                    fill="none"
                    stroke={slice.color}
                    strokeWidth={ringW}
                    opacity={dimmed ? 0.4 : 1}
                    className={onSelectSlice ? 'cursor-pointer transition-all' : 'transition-all'}
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    onClick={() => onSelectSlice?.(slice, idx)}
                  />
                );
              }
              return (
                <circle
                  key={slice.label}
                  cx={cx}
                  cy={cy}
                  r={activeOuter}
                  fill={slice.color}
                  opacity={dimmed ? 0.4 : 1}
                  className={onSelectSlice ? 'cursor-pointer transition-all' : 'transition-all'}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onClick={() => onSelectSlice?.(slice, idx)}
                />
              );
            }

            const d = describeArcSegment(cx, cy, activeOuter, innerR, slice.startAngle, slice.endAngle);
            return (
              <path
                key={slice.label}
                d={d}
                fill={slice.color}
                stroke="var(--background, #ffffff)"
                strokeWidth={1.5}
                opacity={dimmed ? 0.4 : 1}
                className={onSelectSlice ? 'cursor-pointer transition-all' : 'transition-all'}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={() => onSelectSlice?.(slice, idx)}
              />
            );
          })}
        </svg>

        {donut && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
            <span className="max-w-full truncate text-[11px] text-muted-foreground">{resolvedCenterLabel}</span>
            <span className="mt-0.5 text-sm font-semibold tabular-nums text-foreground">{resolvedCenterValue}</span>
          </div>
        )}
      </div>

      {showLegend && (
        <div className="grid w-full min-w-0 flex-1 grid-cols-1 gap-1.5">
          {slices.map((slice, idx) => {
            const isHovered = hoveredIdx === idx;
            return (
              <button
                key={slice.label}
                type="button"
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                onClick={() => onSelectSlice?.(slice, idx)}
                className={cn(
                  'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors',
                  isHovered ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/50',
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: slice.color }} />
                  <span className="truncate text-foreground">{slice.label}</span>
                </span>
                <span className="flex shrink-0 items-center gap-2 tabular-nums">
                  <span className="font-medium text-foreground">{formatVal(slice.value)}</span>
                  <span className="w-10 text-right text-muted-foreground">{Math.round(slice.ratio * 100)}%</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

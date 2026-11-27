import { Tooltip } from '../primitives/tooltip';
import { cn } from '../primitives/utils';

export type HealthBarData = {
  score: number | null;
  sample_count: number;
  ok_count: number;
  latest_ok: boolean | null;
  latest_latency_ms: number | null;
  avg_latency_ms: number | null;
  last_checked_at: string | null;
  last_error: string | null;
};

const TOTAL_SEGMENTS = 18;

/**
 * Studio Admin signature 18-segment vertical health bar (0-100% score) with portal hover details.
 */
export function HealthBar({
  health,
  segments = TOTAL_SEGMENTS,
  className,
}: {
  health?: HealthBarData | null;
  segments?: number;
  className?: string;
}) {
  const score = health?.score ?? null;
  const activeCount =
    score === null ? 0 : score === 0 ? 0 : Math.max(1, Math.min(segments, Math.round((score / 100) * segments)));

  const palette =
    score === null
      ? { active: 'bg-muted-foreground/20', inactive: 'bg-muted-foreground/20' }
      : score >= 70
        ? { active: 'bg-emerald-500 dark:bg-emerald-400', inactive: 'bg-emerald-500/18 dark:bg-emerald-400/18' }
        : score >= 35
          ? { active: 'bg-amber-500 dark:bg-amber-400', inactive: 'bg-amber-500/20 dark:bg-amber-400/20' }
          : { active: 'bg-red-500 dark:bg-red-400', inactive: 'bg-red-500/20 dark:bg-red-400/20' };

  const tooltip = (
    <div className="space-y-1 text-left text-[11px]">
      <div className="font-medium text-foreground">
        健康度：{score === null ? '暂无探测数据' : `${score}%`}
      </div>
      {health && health.sample_count > 0 && (
        <div className="text-muted-foreground">
          成功 {health.ok_count} / {health.sample_count}
          {health.avg_latency_ms !== null ? ` · 均值 ${health.avg_latency_ms}ms` : ''}
        </div>
      )}
      {health?.last_error && <div className="text-destructive">{health.last_error}</div>}
    </div>
  );

  return (
    <Tooltip content={tooltip}>
      <span
        aria-label={score === null ? '健康度未知' : `健康度 ${score}%`}
        className={cn('inline-flex items-center gap-[2px]', className)}
      >
        {Array.from({ length: segments }).map((_, index) => (
          <span
            key={index}
            className={cn(
              'h-3.5 w-[3px] rounded-[1px] transition-colors',
              index < activeCount ? palette.active : palette.inactive,
            )}
          />
        ))}
      </span>
    </Tooltip>
  );
}

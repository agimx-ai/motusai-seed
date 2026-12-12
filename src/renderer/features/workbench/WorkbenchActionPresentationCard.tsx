import type { DynamicToolUIPart } from 'ai';
import { ArrowRight, Loader2, TrendingDown, TrendingUp } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import type {
  WorkbenchActionButtonVariant,
  WorkbenchActionMetricDelta,
  WorkbenchActionMetricPolarity,
  WorkbenchActionQuickAction,
} from '@motus-ai/seed-sdk/workbench/contracts';
import { userFacingErrorMessage } from '../../lib/errors';

export type ExtractedActionPresentation = {
  title?: string;
  summary?: string;
  metrics: WorkbenchActionMetricDelta[];
  actions: WorkbenchActionQuickAction[];
};

function isFiniteNumericValue(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizePolarity(raw: unknown): WorkbenchActionMetricPolarity {
  if (raw === 'lower-is-better' || raw === 'higher-is-better' || raw === 'neutral') return raw;
  return 'neutral';
}

function normalizeButtonVariant(raw: unknown): WorkbenchActionButtonVariant {
  if (raw === 'primary' || raw === 'destructive') return raw;
  return 'secondary';
}

/**
 * Extracts optional `presentation` UI metadata from a completed `workbench_invoke_action` tool output.
 */
export function extractActionPresentation(part: DynamicToolUIPart): ExtractedActionPresentation | null {
  if (part.toolName !== 'workbench_invoke_action' || part.state !== 'output-available') return null;
  let out: unknown = part.output;
  if (typeof out === 'string') {
    try {
      out = JSON.parse(out);
    } catch {
      return null;
    }
  }
  if (!out || typeof out !== 'object' || Array.isArray(out)) return null;
  const rec = out as Record<string, unknown>;
  const rawPres = rec.presentation;
  if (!rawPres || typeof rawPres !== 'object' || Array.isArray(rawPres)) return null;
  const pres = rawPres as Record<string, unknown>;

  const title = typeof pres.title === 'string' && pres.title.trim() ? pres.title.trim() : undefined;
  const summary =
    typeof pres.summary === 'string' && pres.summary.trim() ? pres.summary.trim() : undefined;

  const metrics: WorkbenchActionMetricDelta[] = [];
  if (Array.isArray(pres.metrics)) {
    for (const item of pres.metrics) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const m = item as Record<string, unknown>;
      const label = typeof m.label === 'string' ? m.label.trim() : '';
      const hasAfter = typeof m.after === 'number' || typeof m.after === 'string';
      if (!label || !hasAfter) continue;
      const before =
        typeof m.before === 'number' || typeof m.before === 'string' ? m.before : undefined;
      const unit = typeof m.unit === 'string' && m.unit.trim() ? m.unit.trim() : undefined;
      metrics.push({
        label,
        ...(before !== undefined ? { before } : {}),
        after: m.after as number | string,
        ...(unit ? { unit } : {}),
        polarity: normalizePolarity(m.polarity),
      });
      if (metrics.length >= 8) break;
    }
  }

  const actions: WorkbenchActionQuickAction[] = [];
  if (Array.isArray(pres.actions)) {
    for (const item of pres.actions) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const a = item as Record<string, unknown>;
      const label = typeof a.label === 'string' ? a.label.trim() : '';
      const action = typeof a.action === 'string' ? a.action.trim() : '';
      if (!label || !action) continue;
      const args =
        a.args && typeof a.args === 'object' && !Array.isArray(a.args)
          ? (a.args as Record<string, unknown>)
          : undefined;
      actions.push({
        label,
        action,
        ...(args ? { args } : {}),
        variant: normalizeButtonVariant(a.variant),
      });
      if (actions.length >= 6) break;
    }
  }

  if (metrics.length === 0 && actions.length === 0) return null;
  return {
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
    metrics,
    actions,
  };
}

function resolveDeltaSentiment(metric: WorkbenchActionMetricDelta): 'improved' | 'regressed' | 'neutral' {
  if (metric.polarity === 'neutral' || !isFiniteNumericValue(metric.before) || !isFiniteNumericValue(metric.after)) {
    return 'neutral';
  }
  const diff = metric.after - metric.before;
  if (diff === 0) return 'neutral';
  if (metric.polarity === 'lower-is-better') return diff < 0 ? 'improved' : 'regressed';
  if (metric.polarity === 'higher-is-better') return diff > 0 ? 'improved' : 'regressed';
  return 'neutral';
}

function formatMetricValue(value: number | string, unit?: string): string {
  return unit ? `${value}${unit}` : String(value);
}

export function WorkbenchActionPresentationCard({
  data,
  appId,
}: {
  data: ExtractedActionPresentation;
  appId?: string;
}) {
  const { t } = useTranslation();
  const [busyIndex, setBusyIndex] = useState<number | null>(null);

  const handleQuickAction = async (item: WorkbenchActionQuickAction, index: number) => {
    const invoker = window.motusSeed?.workbenchCopilotInvokeAction;
    if (!appId || typeof invoker !== 'function' || busyIndex !== null) return;
    setBusyIndex(index);
    try {
      const result = await invoker({
        appId,
        action: item.action,
        ...(item.args ? { args: item.args } : {}),
      });
      const rec =
        result && typeof result === 'object' && !Array.isArray(result)
          ? (result as Record<string, unknown>)
          : null;
      const summary = typeof rec?.summary === 'string' ? rec.summary.trim() : '';
      if (summary) {
        toast.success(summary);
      }
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setBusyIndex(null);
    }
  };

  return (
    <div
      data-slot="workbench-action-presentation-card"
      className="my-1.5 w-full rounded-xl border border-black/[0.08] bg-black/[0.025] px-3 py-2.5 dark:border-white/[0.1] dark:bg-white/[0.04]"
    >
      {data.title && (
        <div className="mb-1 text-[12px] font-medium text-foreground">{data.title}</div>
      )}
      {data.summary && (
        <div className="mb-2 text-[11.5px] leading-snug text-muted-foreground">{data.summary}</div>
      )}
      {data.metrics.length > 0 && (
        <div data-slot="workbench-action-metrics" className="flex flex-wrap gap-1.5">
          {data.metrics.map((metric, idx) => {
            const sentiment = resolveDeltaSentiment(metric);
            const hasDirection =
              isFiniteNumericValue(metric.before) &&
              isFiniteNumericValue(metric.after) &&
              metric.after !== metric.before;
            const isDown = hasDirection && (metric.after as number) < (metric.before as number);
            const chipClasses =
              sentiment === 'improved'
                ? 'border-emerald-500/25 bg-emerald-500/[0.09] text-emerald-700 dark:border-emerald-400/25 dark:bg-emerald-400/[0.12] dark:text-emerald-300'
                : sentiment === 'regressed'
                  ? 'border-rose-500/25 bg-rose-500/[0.09] text-rose-700 dark:border-rose-400/25 dark:bg-rose-400/[0.12] dark:text-rose-300'
                  : 'border-black/[0.08] bg-black/[0.03] text-foreground dark:border-white/[0.12] dark:bg-white/[0.06]';

            return (
              <div
                key={`${metric.label}-${idx}`}
                data-sentiment={sentiment}
                className={`inline-flex max-w-full items-center gap-1 rounded-lg border px-2 py-1 text-[11px] leading-none ${chipClasses}`}
              >
                <span className="truncate opacity-80">{metric.label}</span>
                {metric.before !== undefined ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 font-mono font-semibold tabular-nums">
                    <span className="opacity-70">{formatMetricValue(metric.before, metric.unit)}</span>
                    <ArrowRight size={10} className="shrink-0 opacity-65" aria-hidden="true" />
                    <span>{formatMetricValue(metric.after, metric.unit)}</span>
                  </span>
                ) : (
                  <span className="shrink-0 font-mono font-semibold tabular-nums">
                    {formatMetricValue(metric.after, metric.unit)}
                  </span>
                )}
                {hasDirection &&
                  (isDown ? (
                    <TrendingDown size={11} className="shrink-0 opacity-80" aria-hidden="true" />
                  ) : (
                    <TrendingUp size={11} className="shrink-0 opacity-80" aria-hidden="true" />
                  ))}
              </div>
            );
          })}
        </div>
      )}
      {data.actions.length > 0 && (
        <div
          data-slot="workbench-action-buttons"
          className={`flex flex-wrap gap-1.5 ${data.metrics.length > 0 ? 'mt-2' : ''}`}
        >
          {data.actions.map((item, idx) => {
            const isBusy = busyIndex === idx;
            const disabled = !appId || busyIndex !== null;
            const buttonClasses =
              item.variant === 'primary'
                ? 'border-transparent bg-primary text-primary-foreground hover:bg-primary/90'
                : item.variant === 'destructive'
                  ? 'border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/15'
                  : 'border-black/[0.1] bg-background/85 text-foreground hover:bg-muted dark:border-white/[0.14] dark:bg-white/[0.06] dark:hover:bg-white/[0.12]';
            return (
              <button
                key={`${item.action}-${idx}`}
                type="button"
                disabled={disabled}
                onClick={() => void handleQuickAction(item, idx)}
                className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50 ${buttonClasses}`}
                aria-label={item.label || t('workbench.assistant.quickAction', '快捷操作')}
              >
                {isBusy && <Loader2 size={11} className="animate-spin" aria-hidden="true" />}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

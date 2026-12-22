import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  SeedInstalledPlugin,
  TerminalUserProfile,
  UsageDay,
  UsageRecord,
  UsageSummary,
} from '../../shared/contracts';
import { UserAvatar } from '../components/UserAvatar';
import { PluginIcon } from '../components/PluginIcon';
import { ActivityGrid, type ActivityContribution } from '../components/ActivityGrid';
import { Button } from '@motus-ai/seed-sdk/react';
import { useSeedI18n } from '../i18n';
import { cx } from '../lib/display';

function localDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function streaks(days: UsageDay[]) {
  let longest = 0;
  let running = 0;
  for (const day of days) {
    running = day.paidCallCount > 0 ? running + 1 : 0;
    longest = Math.max(longest, running);
  }
  let index = days.length - 1;
  if (index >= 0 && days[index]?.paidCallCount === 0) index -= 1;
  let current = 0;
  while (index >= 0 && days[index]?.paidCallCount && days[index]!.paidCallCount > 0) {
    current += 1;
    index -= 1;
  }
  return { current, longest };
}

function usageLevel(value: number, maximum: number) {
  if (!value || !maximum) return 0;
  return Math.min(4, Math.max(1, Math.ceil((value / maximum) * 4)));
}

function formatCny(value: number): string {
  const amount = Number.isFinite(value) ? value : 0;
  if (amount === 0) return '¥0.00';
  if (Math.abs(amount) < 0.01) return `¥${amount.toFixed(4)}`;
  return `¥${amount.toFixed(2)}`;
}

export function UsagePage({ plugins, user }: { plugins: SeedInstalledPlugin[]; user: TerminalUserProfile }) {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const [summary, setSummary] = useState<UsageSummary>();
  const [error, setError] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<string | undefined>();
  const [selectedModel, setSelectedModel] = useState<string | undefined>();
  const [records, setRecords] = useState<UsageRecord[]>([]);
  const [recordsNextCursor, setRecordsNextCursor] = useState<string | null>(null);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [recordsLoadingMore, setRecordsLoadingMore] = useState(false);
  const [recordsUnavailable, setRecordsUnavailable] = useState(false);
  const usageRequest = useRef(0);
  const recordsRequest = useRef(0);

  useEffect(() => {
    void window.motusSeed.readProfile().catch(() => undefined);
  }, [user.id]);

  const loadUsage = useCallback(async () => {
    const request = ++usageRequest.current;
    setError(false);
    try {
      const result = await window.motusSeed.queryUsage();
      if (request === usageRequest.current) setSummary(result);
    } catch {
      if (request === usageRequest.current) setError(true);
    }
  }, []);

  const loadRecords = useCallback(
    async (options: { product?: string; modelId?: string; cursor?: string; append?: boolean } = {}) => {
      if (typeof window.motusSeed.queryUsageRecords !== 'function') {
        setRecordsUnavailable(true);
        return;
      }
      const request = ++recordsRequest.current;
      if (options.append) setRecordsLoadingMore(true);
      else setRecordsLoading(true);
      setRecordsUnavailable(false);
      try {
        const page = await window.motusSeed.queryUsageRecords({
          ...(options.product ? { product: options.product } : {}),
          ...(options.modelId ? { modelId: options.modelId } : {}),
          ...(options.cursor ? { cursor: options.cursor } : {}),
          pageSize: 20,
        });
        if (request !== recordsRequest.current) return;
        if (page.unavailable) {
          setRecordsUnavailable(true);
          if (!options.append) setRecords([]);
          setRecordsNextCursor(null);
          return;
        }
        setRecords((prev) => (options.append ? [...prev, ...page.items] : page.items));
        setRecordsNextCursor(page.nextCursor);
      } catch {
        if (request === recordsRequest.current) {
          setRecordsUnavailable(true);
        }
      } finally {
        if (request === recordsRequest.current) {
          setRecordsLoading(false);
          setRecordsLoadingMore(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') {
        void loadUsage();
        void loadRecords({ product: selectedProduct, modelId: selectedModel });
      }
    };
    void loadUsage();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      usageRequest.current += 1;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loadUsage, loadRecords, selectedProduct, selectedModel]);

  useEffect(() => {
    void loadRecords({ product: selectedProduct, modelId: selectedModel });
    return () => {
      recordsRequest.current += 1;
    };
  }, [loadRecords, selectedProduct, selectedModel, user.id]);

  const usage = useMemo(() => {
    if (!summary) return undefined;
    const storedDays = new Map(summary.days.map((day) => [day.date, day]));
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date(today.getFullYear(), 0, 1);
    const end = new Date(today.getFullYear(), 11, 31);
    const days: UsageDay[] = [];
    for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
      days.push(
        storedDays.get(localDateKey(cursor)) || {
          date: localDateKey(cursor),
          creditsCharged: 0,
          paidCallCount: 0,
        },
      );
    }
    const elapsedDays = days.filter((day) => day.date <= localDateKey(today));
    const totalCredits = summary.totals
      ? summary.totals.creditsCharged
      : elapsedDays.reduce((total, day) => total + day.creditsCharged, 0);
    const paidCallCount = summary.totals
      ? summary.totals.paidCallCount
      : elapsedDays.reduce((total, day) => total + day.paidCallCount, 0);
    const peakCredits = Math.max(0, ...elapsedDays.map((day) => day.creditsCharged));
    return {
      days,
      plugins: summary.plugins,
      byProduct: summary.byProduct ?? [],
      byModel: summary.byModel ?? [],
      source: summary.source ?? 'local',
      billingUnit: summary.billingUnit ?? (summary.source === 'edge' ? 'cny' : 'credits'),
      organizationName: summary.organizationName,
      totalCredits,
      paidCallCount,
      peakCredits,
      totalTokens:
        (summary.totals?.promptTokens ?? 0) + (summary.totals?.completionTokens ?? 0),
      ...streaks(elapsedDays),
      start,
      end,
    };
  }, [summary]);

  const number = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
  const exactCredits = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const integerFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const fullDate = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric' });
  const dateTimeFormat = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const monthNames = Array.from({ length: 12 }, (_, month) =>
    new Intl.DateTimeFormat(locale, { month: 'short' }).format(new Date(2024, month, 1)),
  );

  const productLabel = (productId: string | null | undefined): string => {
    if (!productId) return t('usage.productLabels.other', '其他服务');
    return t(`usage.productLabels.${productId}`, { defaultValue: productId });
  };

  const resolvePluginName = (pluginId: string, fallbackZh?: string, fallbackEn?: string): string => {
    const installed = plugins.find((plugin) => plugin.id === pluginId);
    if (installed) {
      return locale.toLowerCase().startsWith('en') ? installed.name.en_US : installed.name.zh_Hans;
    }
    if (locale.toLowerCase().startsWith('en')) return fallbackEn || fallbackZh || pluginId;
    return fallbackZh || fallbackEn || pluginId;
  };

  const contributions = useMemo<ActivityContribution[]>(() => {
    if (!usage) return [];
    const leadingDays = usage.start.getDay();
    const empty = Array.from({ length: leadingDays }, (_, index) => {
      const day = new Date(usage.start);
      day.setDate(day.getDate() - leadingDays + index);
      return { date: localDateKey(day), count: 0, level: 0 as const };
    });
    return [
      ...empty,
      ...usage.days.map((day) => ({
        date: day.date,
        count: day.creditsCharged,
        level: usageLevel(day.creditsCharged, usage.peakCredits) as 0 | 1 | 2 | 3 | 4,
      })),
    ];
  }, [usage]);

  const maxProductCredits = useMemo(
    () => Math.max(0.01, ...(usage?.byProduct.map((p) => p.creditsCharged) ?? [0])),
    [usage?.byProduct],
  );

  const hasFilter = Boolean(selectedProduct || selectedModel);
  const isCny = Boolean(usage && (usage.billingUnit === 'cny' || usage.source === 'edge'));
  const formatAmount = (value: number, compact = false) =>
    isCny ? formatCny(value) : compact ? number.format(value) : `${exactCredits.format(value)} ${t('usage.creditsUnit')}`;

  return (
    <section className="mx-auto w-full max-w-[920px] pb-12 pt-7 seed-full-motion:animate-[rise_.25s_ease_both]">
      <div className="mb-9 flex flex-col items-center text-center">
        <UserAvatar
          className="grid size-20 place-items-center overflow-hidden rounded-full bg-muted text-[25px] text-foreground"
          imageUrl={user.avatarDataUrl}
          name={user.displayName}
        />
        <div className="mt-3 text-[22px] font-medium tracking-[-.02em]">{user.displayName}</div>
        {user.username && <div className="mt-1 text-[13px] text-muted-foreground">@{user.username}</div>}
      </div>
      {error ? (
        <div className="rounded-[14px] border border-border bg-card px-5 py-8 text-center text-[13px] text-muted-foreground">
          {t('usage.loadFailed')}
        </div>
      ) : usage ? (
        <>
          <div className="grid grid-cols-5 rounded-[14px] border border-border bg-card px-3 py-5">
            {[
              [
                formatAmount(usage.totalCredits, true),
                isCny ? t('usage.totalCost') : t('usage.totalCredits'),
              ],
              [
                formatAmount(usage.peakCredits, true),
                isCny ? t('usage.peakCost') : t('usage.peakCredits'),
              ],
              [
                number.format(usage.paidCallCount),
                isCny ? t('usage.orgCalls') : t('usage.paidCalls'),
              ],
              [t('usage.dayCount', { count: usage.current }), t('usage.currentStreak')],
              [t('usage.dayCount', { count: usage.longest }), t('usage.longestStreak')],
            ].map(([value, label], index) => (
              <div className={cx('min-w-0 px-3 text-center', index > 0 && 'border-l border-border')} key={label}>
                <div className="truncate text-[16px] font-medium tabular-nums text-foreground">{value}</div>
                <div className="mt-1 truncate text-[11px] text-muted-foreground">{label}</div>
              </div>
            ))}
          </div>

          <section className="mt-10">
            <div className="mb-4 flex items-end justify-between gap-4">
              <div>
                <h2 className="m-0 text-[16px] font-medium">
                  {isCny ? t('usage.costActivity') : t('usage.activity')}
                </h2>
                <p className="mb-0 mt-1 text-[11px] text-muted-foreground">
                  {isCny
                    ? t('usage.costBreakdown', {
                        amount: formatCny(usage.totalCredits),
                        count: number.format(usage.paidCallCount),
                      })
                    : t('usage.creditBreakdown', {
                        credits: exactCredits.format(usage.totalCredits),
                        count: number.format(usage.paidCallCount),
                      })}
                  {isCny && usage.totalTokens > 0
                    ? ` · ${number.format(usage.totalTokens)} Token`
                    : ''}
                  {' · '}
                  {usage.source === 'edge'
                    ? usage.organizationName
                      ? t('usage.sourceEdgeNamed', { name: usage.organizationName })
                      : t('usage.sourceEdge')
                    : usage.source === 'cloud'
                      ? t('usage.sourceCloud')
                      : t('usage.sourceLocal')}
                </p>
              </div>
              <span className="text-[11px] text-muted-foreground">{fullDate.formatRange(usage.start, usage.end)}</span>
            </div>
            <ActivityGrid
              accent="var(--seed-accent)"
              cellSize={11}
              contributions={contributions}
              describeDay={(day) =>
                isCny
                  ? t('usage.dayCostDescription', {
                      date: fullDate.format(new Date(`${day.date}T00:00:00`)),
                      amount: formatCny(day.count),
                    })
                  : t('usage.dayDescription', {
                      date: fullDate.format(new Date(`${day.date}T00:00:00`)),
                      count: day.count,
                    })
              }
              label={isCny ? t('usage.costActivityChart') : t('usage.activityChart')}
              monthNames={monthNames}
              months={12}
              rangeEnd={localDateKey(usage.end)}
              rangeStart={localDateKey(usage.start)}
            />
          </section>

          {(usage.byProduct.length > 0 || usage.byModel.length > 0) && (
            <section className="mt-10">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 className="m-0 text-[16px] font-medium">
                  {isCny ? t('usage.costBreakdownTitle') : t('usage.breakdownTitle')}
                </h2>
                {hasFilter && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSelectedProduct(undefined);
                      setSelectedModel(undefined);
                    }}
                  >
                    {t('usage.clearFilter')}
                  </Button>
                )}
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {usage.byProduct.length > 0 && (
                  <div className="rounded-[14px] border border-border bg-card p-4">
                    <div className="mb-3 text-[13px] font-medium text-foreground">{t('usage.byProductTitle')}</div>
                    <div className="space-y-2.5">
                      {usage.byProduct.map((item) => {
                        const active = selectedProduct === item.billingProductId && !selectedModel;
                        const pct = Math.max(4, Math.round((item.creditsCharged / maxProductCredits) * 100));
                        return (
                          <button
                            key={item.billingProductId}
                            type="button"
                            onClick={() => {
                              setSelectedModel(undefined);
                              setSelectedProduct((curr) =>
                                curr === item.billingProductId ? undefined : item.billingProductId,
                              );
                            }}
                            className={cx(
                              'w-full rounded-[10px] border px-3 py-2 text-left transition-colors',
                              active
                                ? 'border-foreground/30 bg-muted/65'
                                : 'border-transparent hover:bg-muted/40',
                            )}
                          >
                            <div className="flex items-center justify-between gap-2 text-[12px]">
                              <span className="truncate font-medium text-foreground">
                                {productLabel(item.billingProductId)}
                              </span>
                              <span className="shrink-0 tabular-nums text-muted-foreground">
                                {integerFormat.format(item.callCount)} ·{' '}
                                {isCny
                                  ? formatCny(item.creditsCharged)
                                  : `${exactCredits.format(item.creditsCharged)} ${t('usage.creditsUnit')}`}
                              </span>
                            </div>
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full rounded-full bg-[var(--seed-accent)]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {usage.byModel.length > 0 && (
                  <div className="rounded-[14px] border border-border bg-card p-4">
                    <div className="mb-3 text-[13px] font-medium text-foreground">{t('usage.byModelTitle')}</div>
                    <div className="space-y-1.5">
                      {usage.byModel.map((item) => {
                        const active = selectedModel === item.modelId;
                        return (
                          <button
                            key={`${item.modelId}:${item.billingProductId}`}
                            type="button"
                            onClick={() => {
                              setSelectedProduct(undefined);
                              setSelectedModel((curr) => (curr === item.modelId ? undefined : item.modelId));
                            }}
                            className={cx(
                              'flex w-full items-center justify-between gap-3 rounded-[10px] border px-3 py-2 text-left transition-colors',
                              active
                                ? 'border-foreground/30 bg-muted/65'
                                : 'border-transparent hover:bg-muted/40',
                            )}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[12px] font-medium text-foreground">{item.modelId}</div>
                              {(item.promptTokens > 0 || item.completionTokens > 0) && (
                                <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                                  {t('usage.tokenStats', {
                                    prompt: number.format(item.promptTokens),
                                    completion: number.format(item.completionTokens),
                                    cached: number.format(item.cachedTokens),
                                  })}
                                </div>
                              )}
                            </div>
                            <span className="shrink-0 text-[12px] tabular-nums text-foreground">
                              {isCny
                                ? formatCny(item.creditsCharged)
                                : `${exactCredits.format(item.creditsCharged)} ${t('usage.creditsUnit')}`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {!isCny && (
          <section className="mt-10">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="m-0 text-[16px] font-medium">{t('usage.frequentPlugins')}</h2>
              <span className="text-[11px] text-muted-foreground">{t('usage.localPluginsHint')}</span>
            </div>
            {usage.plugins.length ? (
              <div className="mt-3 grid grid-cols-2 gap-x-10 gap-y-1">
                {usage.plugins.map((item) => {
                  const installed = plugins.find((plugin) => plugin.id === item.pluginId);
                  const name = resolvePluginName(item.pluginId, item.nameZhHans, item.nameEnUs);
                  return (
                    <div className="flex min-h-11 items-center gap-3" key={item.pluginId}>
                      <PluginIcon iconUrl={installed?.iconDataUrl} iconDarkUrl={installed?.iconDarkDataUrl} />
                      <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{name}</span>
                      <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
                        {t('usage.pluginStats', {
                          count: number.format(item.callCount),
                          credits: number.format(item.creditsCharged),
                        })}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="mb-0 mt-3 text-[12px] text-muted-foreground">{t('usage.noPluginUsage')}</p>
            )}
          </section>
          )}

          <section className="mt-10">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-[16px] font-medium">
                {isCny ? t('usage.costLedgerTitle') : t('usage.ledgerTitle')}
              </h2>
              {usage.byProduct.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedProduct(undefined);
                      setSelectedModel(undefined);
                    }}
                    className={cx(
                      'rounded-full border px-2.5 py-1 text-[11px] transition-colors',
                      !hasFilter
                        ? 'border-foreground/25 bg-muted text-foreground'
                        : 'border-border bg-transparent text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t('usage.allProducts')}
                  </button>
                  {usage.byProduct.map((p) => {
                    const active = selectedProduct === p.billingProductId && !selectedModel;
                    return (
                      <button
                        key={p.billingProductId}
                        type="button"
                        onClick={() => {
                          setSelectedModel(undefined);
                          setSelectedProduct(p.billingProductId);
                        }}
                        className={cx(
                          'rounded-full border px-2.5 py-1 text-[11px] transition-colors',
                          active
                            ? 'border-foreground/25 bg-muted text-foreground'
                            : 'border-border bg-transparent text-muted-foreground hover:text-foreground',
                        )}
                      >
                        {productLabel(p.billingProductId)}
                      </button>
                    );
                  })}
                  {selectedModel && (
                    <span className="rounded-full border border-foreground/25 bg-muted px-2.5 py-1 text-[11px] text-foreground">
                      {selectedModel}
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="divide-y divide-border/70 rounded-[14px] border border-border bg-card">
              {recordsLoading ? (
                <p className="m-0 px-4 py-6 text-center text-[12px] text-muted-foreground">
                  {t('usage.ledgerLoading')}
                </p>
              ) : recordsUnavailable ? (
                <p className="m-0 px-4 py-6 text-center text-[12px] text-muted-foreground">
                  {isCny ? t('usage.edgeLedgerUnavailable') : t('usage.ledgerUnavailable')}
                </p>
              ) : records.length === 0 ? (
                <p className="m-0 px-4 py-6 text-center text-[12px] text-muted-foreground">{t('usage.ledgerEmpty')}</p>
              ) : (
                records.map((rec) => {
                  const title = rec.modelId || `${productLabel(rec.billingProductId)} · ${rec.method}`;
                  const pluginDisplay = resolvePluginName(rec.pluginId);
                  const hasTokens =
                    (rec.promptTokens ?? 0) > 0 || (rec.completionTokens ?? 0) > 0 || (rec.cachedTokens ?? 0) > 0;
                  return (
                    <div key={rec.id} className="flex items-center justify-between gap-4 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-[6px] bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                            {productLabel(rec.billingProductId)}
                          </span>
                          <span className="truncate text-[13px] font-medium text-foreground">{title}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                          <span>{dateTimeFormat.format(new Date(rec.createdAt))}</span>
                          <span>· {pluginDisplay}</span>
                          {hasTokens && (
                            <span>
                              ·{' '}
                              {t('usage.tokenSummary', {
                                prompt: number.format(rec.promptTokens ?? 0),
                                completion: number.format(rec.completionTokens ?? 0),
                              })}
                              {(rec.cachedTokens ?? 0) > 0
                                ? t('usage.tokenCached', { cached: number.format(rec.cachedTokens ?? 0) })
                                : ''}
                            </span>
                          )}
                          {rec.durationMs != null && rec.durationMs > 0 && (
                            <span>· {(rec.durationMs / 1000).toFixed(1)}s</span>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 text-[13px] font-medium tabular-nums text-foreground">
                        {isCny || rec.billingUnit === 'cny'
                          ? formatCny(rec.chargedAmount)
                          : `-${exactCredits.format(rec.chargedAmount)} ${t('usage.creditsUnit')}`}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
            {recordsNextCursor && (
              <div className="mt-3 flex justify-center">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={recordsLoadingMore}
                  onClick={() =>
                    void loadRecords({
                      product: selectedProduct,
                      modelId: selectedModel,
                      cursor: recordsNextCursor,
                      append: true,
                    })
                  }
                >
                  {t('usage.loadMore')}
                </Button>
              </div>
            )}
          </section>
        </>
      ) : null}
    </section>
  );
}

import {
  AlertCircle,
  AlertTriangle,
  Archive,
  Blocks,
  BookOpen,
  Camera,
  ChevronDown,
  ChevronRight,
  Compass,
  Database,
  FileCode2,
  FileText,
  Folder,
  FolderSearch,
  Globe,
  Layers,
  Loader2,
  Mail,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Table2,
  Terminal,
  Wrench,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  AuditCategory,
  AuditEntry,
  SeedAgentToolMeta,
  SeedCatalogPlugin,
  SeedInstalledPlugin,
} from '../../../shared/contracts';
import type { SeedLocalizedText } from '../../../shared/plugin-manifest';
import { prefersReducedMotion } from '@motus-ai/seed-sdk';
import { ThemedIcon, Tooltip } from '@motus-ai/seed-sdk/react';
import { useSeedI18n } from '../../i18n';
import { cx } from '../../lib/display';
import { scheduleRevealIntoView, useRevealIntoView } from '../../lib/reveal-into-view';
import {
  activityCategory,
  activityHeadline,
  activityHierarchy,
  activityRisk,
  buildActivityPluginLookup,
  collapseConsecutiveActivityEntries,
  formatActivityDuration,
  groupActivityEntriesByDay,
  pluginActivityPresentation,
  resolveActivityDisplay,
  resolveActivityIcon,
  visibleActivityChildren,
  type ActivityIcon,
  type ActivityPluginLookup,
} from './activity-model';

const statusPillClass: Record<AuditEntry['outcome'], string> = {
  allowed: 'text-muted-foreground/85',
  denied: 'rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive',
  failed: 'rounded-full bg-destructive/10 px-2 py-0.5 font-medium text-destructive',
  running: 'rounded-full bg-[#007aff]/10 px-2 py-0.5 font-medium text-[#007aff] dark:text-[#0a84ff]',
  interrupted: 'rounded-full bg-amber-500/12 px-2 py-0.5 font-medium text-amber-600 dark:text-amber-400',
};

const TOOL_ICON_MAP: Record<string, LucideIcon> = {
  terminal: Terminal,
  folder: Folder,
  'folder-search': FolderSearch,
  'file-text': FileText,
  'file-code': FileCode2,
  database: Database,
  search: Search,
  globe: Globe,
  mail: Mail,
  send: Send,
  table: Table2,
  'book-open': BookOpen,
  layers: Layers,
  camera: Camera,
  compass: Compass,
  archive: Archive,
  sparkles: Sparkles,
};

const outcomeToneClass: Record<AuditEntry['outcome'], string> = {
  allowed: 'bg-muted/80 text-foreground/75',
  denied: 'bg-destructive/10 text-destructive',
  failed: 'bg-destructive/10 text-destructive',
  interrupted: 'bg-amber-500/12 text-amber-600 dark:text-amber-400',
  running: 'bg-[#007aff]/10 text-[#007aff] dark:text-[#0a84ff]',
};

const pluginStatusDotClass: Record<Exclude<AuditEntry['outcome'], 'allowed'>, string> = {
  denied: 'bg-destructive',
  failed: 'bg-destructive',
  interrupted: 'bg-amber-500',
  running: 'bg-[#007aff] dark:bg-[#0a84ff] animate-pulse',
};

function categoryIcon(category: Exclude<AuditCategory, 'all'>) {
  switch (category) {
    case 'capabilities':
      return Zap;
    case 'permissions':
      return ShieldCheck;
    case 'plugins':
      return Blocks;
    case 'system':
      return Settings2;
  }
}

function EntryIconBadge({
  icon,
  outcome,
}: {
  icon: ActivityIcon;
  outcome: AuditEntry['outcome'];
}) {
  if (icon.kind === 'plugin-image') {
    return (
      <span className="relative grid size-7 shrink-0 place-items-center rounded-[8px] border border-plugin-icon-border bg-card p-[3px]">
        <ThemedIcon iconDataUrl={icon.light} iconDarkDataUrl={icon.dark} className="h-full w-full rounded-[4px]" />
        {outcome !== 'allowed' && (
          <span
            aria-hidden="true"
            className={cx(
              'pointer-events-none absolute -bottom-0.5 -right-0.5 size-2 rounded-full ring-2 ring-card',
              pluginStatusDotClass[outcome],
            )}
          />
        )}
      </span>
    );
  }

  if (icon.kind === 'tool') {
    const ToolIcon = TOOL_ICON_MAP[icon.name] ?? Wrench;
    return (
      <span className={cx('grid size-7 shrink-0 place-items-center rounded-[8px]', outcomeToneClass[outcome])}>
        <ToolIcon size={14} strokeWidth={1.85} aria-hidden="true" />
      </span>
    );
  }

  if (outcome === 'failed' || outcome === 'denied') {
    return (
      <span className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-destructive/10 text-destructive">
        <AlertCircle size={14} strokeWidth={1.9} aria-hidden="true" />
      </span>
    );
  }
  if (outcome === 'interrupted') {
    return (
      <span className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-amber-500/12 text-amber-600 dark:text-amber-400">
        <AlertTriangle size={14} strokeWidth={1.9} aria-hidden="true" />
      </span>
    );
  }
  if (outcome === 'running') {
    return (
      <span className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-[#007aff]/10 text-[#007aff] dark:text-[#0a84ff]">
        <Loader2 size={14} strokeWidth={2} className="animate-spin" aria-hidden="true" />
      </span>
    );
  }
  const Icon = categoryIcon(icon.category);
  return (
    <span className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-muted/80 text-muted-foreground">
      <Icon size={14} strokeWidth={1.8} aria-hidden="true" />
    </span>
  );
}

function dayLabel(timestamp: string, locale: string, todayLabel: string, yesterdayLabel: string) {
  const date = new Date(timestamp);
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const difference = Math.round((startOfToday - startOfDate) / 86_400_000);
  if (difference === 0) return todayLabel;
  if (difference === 1) return yesterdayLabel;
  return new Intl.DateTimeFormat(locale, {
    month: 'long',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  }).format(date);
}

function DetailField({ label, value, code = false }: { label: string; value?: string; code?: boolean }) {
  if (!value) return null;
  return (
    <div className="grid min-w-0 grid-cols-[84px_minmax(0,1fr)] gap-3 py-1 text-[11.5px] leading-5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cx('m-0 min-w-0 break-words text-foreground', code && 'font-mono text-[10.5px]')}>{value}</dd>
    </div>
  );
}

function AnimatedDisclosure({ expanded, children }: { expanded: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(expanded);
  const [visible, setVisible] = useState(expanded);
  const containerRef = useRef<HTMLDivElement>(null);
  const wasVisibleRef = useRef(expanded);

  useEffect(() => {
    const wasVisible = wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!visible || wasVisible) return;
    return scheduleRevealIntoView(containerRef.current, {
      margin: 24,
      delayMs: prefersReducedMotion() ? 0 : 170,
    });
  }, [visible]);

  useEffect(() => {
    if (expanded) {
      setMounted(true);
      let revealFrame = 0;
      const mountFrame = requestAnimationFrame(() => {
        revealFrame = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(mountFrame);
        cancelAnimationFrame(revealFrame);
      };
    }

    setVisible(false);
    const timeout = window.setTimeout(() => setMounted(false), 200);
    return () => window.clearTimeout(timeout);
  }, [expanded]);

  if (!mounted) return null;
  return (
    <div
      ref={containerRef}
      aria-hidden={!visible}
      className={cx(
        'grid transition-[grid-template-rows,opacity] duration-150 ease-out seed-reduced-motion:transition-none',
        visible ? 'grid-rows-[1fr] opacity-100' : 'pointer-events-none grid-rows-[0fr] opacity-0',
      )}
      inert={!visible ? true : undefined}
      onTransitionEnd={(event) => {
        if (event.currentTarget === event.target && !expanded) setMounted(false);
      }}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

function formatTimeRange(entries: readonly AuditEntry[], locale: string) {
  const newest = entries[0]!;
  const oldest = entries[entries.length - 1]!;
  const fmtShort = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' });
  const fmtExact = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'medium' });
  const shortText = fmtShort.format(new Date(newest.timestamp));
  const newestExact = fmtExact.format(new Date(newest.timestamp));
  const oldestExact = fmtExact.format(new Date(oldest.timestamp));
  const exactText = entries.length > 1 && oldestExact !== newestExact ? `${oldestExact} – ${newestExact}` : newestExact;
  return { shortText, exactText };
}

function ActivityRow({
  entry,
  occurrences,
  children,
  hasChildren,
  expanded,
  depth,
  headline,
  pluginLookup,
  developerMode = false,
  onToggle,
}: {
  entry: AuditEntry;
  occurrences?: readonly AuditEntry[];
  children?: ReactNode;
  hasChildren: boolean;
  expanded: boolean;
  depth: number;
  headline?: string;
  pluginLookup: ActivityPluginLookup;
  developerMode?: boolean;
  onToggle(): void;
}) {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const [techExpanded, setTechExpanded] = useState(false);
  const techDetailsRef = useRevealIntoView<HTMLDivElement>(techExpanded, { margin: 24 });

  const rowEntries = occurrences && occurrences.length > 0 ? occurrences : [entry];
  const repeatCount = rowEntries.length;
  const { shortText, exactText } = formatTimeRange(rowEntries, locale);

  const outcomeLabel = t(`activity.outcome.${entry.outcome}`);
  const presentation = pluginActivityPresentation(entry, locale);
  const presentationText = presentation ? t(presentation.key, presentation.values) : undefined;
  const display = resolveActivityDisplay(entry, locale, {
    lookup: pluginLookup,
    headline,
    presentationText,
    developerMode,
  });

  const category = activityCategory(entry);
  const entryIcon = resolveActivityIcon(entry, category, pluginLookup);
  const categoryLabel = t(`activity.category.${category}`);
  const riskLabel = t(`activity.risk.${activityRisk(entry)}`);
  const sourceLabel = t(`activity.source.${entry.source}`);
  const durationText = formatActivityDuration(entry.durationMs);
  const metadataValue = (key: keyof NonNullable<AuditEntry['metadata']>) => {
    const value = entry.metadata?.[key];
    return value === undefined ? undefined : String(value);
  };

  const sourceDisplay = display.callerName
    ? `${display.callerName} →`
    : display.pluginName && entry.source === 'plugin'
      ? ''
      : sourceLabel;
  const subtitleParts = [display.pluginName, sourceDisplay, entry.relativePath].filter(Boolean);
  const hideSourceField = Boolean(display.pluginName) && entry.source === 'plugin';
  const isAttention = entry.outcome === 'failed' || entry.outcome === 'denied' || entry.outcome === 'interrupted';
  const attentionSnippet = isAttention ? entry.errorMessage?.trim() : undefined;

  const clientName = metadataValue('client_name');
  const capabilityMethod = metadataValue('capability_method');
  const pluginVersion = entry.pluginVersion || metadataValue('plugin_version');
  const thinkingLevel = metadataValue('thinking_level');
  const inputLength = metadataValue('input_length');
  const outputLength = metadataValue('output_length');
  const attachments = metadataValue('attachment_count');
  const hasTechnicalDetails = Boolean(
    entry.operation ||
      capabilityMethod ||
      pluginVersion ||
      entry.component ||
      entry.errorCode ||
      entry.errorName ||
      thinkingLevel ||
      inputLength ||
      outputLength ||
      attachments ||
      entry.errorStack,
  );

  const toggleAriaLabel = locale.toLowerCase().startsWith('en')
    ? expanded
      ? 'Collapse activity'
      : 'Expand activity'
    : expanded
      ? '收起活动'
      : '展开活动';

  const exactTimeFormatter = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <div className="min-w-0">
      <div className="group/activity flex min-h-[52px] items-center gap-2.5 px-3 py-2 transition-colors hover:bg-muted/35">
        <button
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left outline-none"
          onClick={onToggle}
          type="button"
        >
          <EntryIconBadge icon={entryIcon} outcome={entry.outcome} />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="min-w-0 truncate text-[13px] font-medium leading-5 text-foreground">
                {display.title}
              </span>
              {repeatCount > 1 && (
                <span className="inline-flex shrink-0 items-center rounded-full bg-muted px-1.5 py-0.5 text-[10.5px] font-medium tabular-nums text-muted-foreground">
                  ×{repeatCount}
                </span>
              )}
            </div>
            {(subtitleParts.length > 0 || attentionSnippet) && (
              <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11.5px] leading-4 text-muted-foreground">
                {subtitleParts.length > 0 && (
                  <span className="min-w-0 truncate">{subtitleParts.join(' · ')}</span>
                )}
                {attentionSnippet && (
                  <>
                    {subtitleParts.length > 0 && <span aria-hidden="true">·</span>}
                    <span className="min-w-0 truncate text-destructive/90">{attentionSnippet}</span>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            {(entry.outcome !== 'allowed' || depth > 0) && (
              <span className={cx('shrink-0 text-[11px]', statusPillClass[entry.outcome])}>{outcomeLabel}</span>
            )}
            {depth === 0 && (
              <Tooltip content={exactText}>
                <time
                  className="w-[42px] shrink-0 whitespace-nowrap text-right text-[11.5px] tabular-nums text-muted-foreground/80"
                  dateTime={entry.timestamp}
                >
                  {shortText}
                </time>
              </Tooltip>
            )}
          </div>
        </button>
        <button
          aria-expanded={expanded}
          aria-label={toggleAriaLabel}
          className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground/70 outline-none transition-colors hover:bg-muted/70 hover:text-foreground"
          onClick={onToggle}
          type="button"
        >
          <ChevronRight
            aria-hidden="true"
            className={cx(
              'transition-transform duration-150 ease-out seed-reduced-motion:transition-none',
              expanded && 'rotate-90',
            )}
            size={13}
          />
        </button>
      </div>
      <AnimatedDisclosure expanded={expanded}>
        <div className="relative border-t border-border/50 bg-muted/20">
          {hasChildren && (
            <span aria-hidden="true" className="absolute bottom-0 left-6 top-0 border-l border-foreground/15" />
          )}
          <div className="px-4 py-3 sm:pl-[52px]">
            {display.description && (
              <p className="m-0 mb-2.5 text-[12px] leading-relaxed text-muted-foreground">{display.description}</p>
            )}
            <dl className="m-0 grid grid-cols-1 gap-x-10 gap-y-0.5 sm:grid-cols-2">
              <DetailField label={t('activity.detail.time')} value={exactText} />
              <DetailField label={t('activity.detail.result')} value={outcomeLabel} />
              <DetailField label={t('activity.detail.duration')} value={durationText} />
              <DetailField label={t('activity.detail.plugin')} value={display.pluginName} />
              {!hideSourceField && <DetailField label={t('activity.detail.source')} value={sourceLabel} />}
              <DetailField label={t('activity.detail.caller')} value={display.callerName} />
              <DetailField label={t('activity.detail.category')} value={categoryLabel} />
              <DetailField code label={t('activity.detail.path')} value={entry.relativePath} />
              <DetailField label={t('activity.detail.client')} value={clientName} />
              <DetailField label={t('activity.detail.errorMessage')} value={entry.errorMessage} />
              {!entry.errorMessage && entry.outcome === 'failed' && (
                <DetailField label={t('activity.detail.originalSummary')} value={entry.summary} />
              )}
            </dl>

            {repeatCount > 1 && (
              <div className="mt-2.5 border-t border-border/50 pt-2">
                <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                  <span>{t('activity.detail.occurrences', '执行记录')}</span>
                  <span className="tabular-nums">{t('activity.detail.repeatCount', { count: repeatCount })}</span>
                </div>
                <div className="grid max-h-36 gap-1 overflow-y-auto pr-1">
                  {rowEntries.map((item) => {
                    const itemDuration = formatActivityDuration(item.durationMs);
                    return (
                      <div
                        key={item.id}
                        className="flex items-center justify-between text-[11px] tabular-nums text-muted-foreground"
                      >
                        <span>{exactTimeFormatter.format(new Date(item.timestamp))}</span>
                        <span>{itemDuration ?? outcomeLabel}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {developerMode && hasTechnicalDetails && (
              <div className="mt-2.5 border-t border-border/50 pt-2">
                <button
                  type="button"
                  aria-expanded={techExpanded}
                  onClick={() => setTechExpanded((prev) => !prev)}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {techExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  <span>{t('activity.detail.technicalDetails', '诊断信息')}</span>
                </button>
                {techExpanded && (
                  <div ref={techDetailsRef} className="mt-1.5">
                    <dl className="m-0 grid grid-cols-1 gap-x-10 gap-y-0.5 sm:grid-cols-2">
                      <DetailField code label={t('activity.detail.operation')} value={entry.operation} />
                      <DetailField code label={t('activity.detail.capabilityMethod')} value={capabilityMethod} />
                      <DetailField code label={t('activity.detail.pluginVersion')} value={pluginVersion} />
                      <DetailField code label={t('activity.detail.component')} value={entry.component} />
                      <DetailField label={t('activity.detail.risk')} value={riskLabel} />
                      <DetailField code label={t('activity.detail.errorCode')} value={entry.errorCode} />
                      <DetailField code label={t('activity.detail.errorName')} value={entry.errorName} />
                      <DetailField label={t('activity.detail.thinkingLevel')} value={thinkingLevel} />
                      <DetailField label={t('activity.detail.inputLength')} value={inputLength} />
                      <DetailField label={t('activity.detail.outputLength')} value={outputLength} />
                      <DetailField label={t('activity.detail.attachments')} value={attachments} />
                    </dl>
                    {entry.errorStack && (
                      <pre className="m-0 mt-2 max-h-64 overflow-auto border-t border-border/50 pt-2 whitespace-pre-wrap break-all font-mono text-[10px] leading-5 text-muted-foreground">
                        {entry.errorStack}
                      </pre>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        {children}
      </AnimatedDisclosure>
    </div>
  );
}

function ActivityNode({
  entry,
  occurrences,
  childrenByParent,
  pluginLookup,
  developerMode = false,
  depth = 0,
  isLast = false,
}: {
  entry: AuditEntry;
  occurrences?: readonly AuditEntry[];
  childrenByParent: Map<string, AuditEntry[]>;
  pluginLookup: ActivityPluginLookup;
  developerMode?: boolean;
  depth?: number;
  isLast?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const children = entry.spanId ? visibleActivityChildren(entry.spanId, childrenByParent) : [];
  const headline = activityHeadline(entry, children);
  return (
    <div className={cx('relative', depth > 0 && 'ml-6 pl-4')}>
      {depth > 0 && (
        <span
          aria-hidden="true"
          className={cx('absolute left-0 top-0 border-l border-foreground/15', isLast ? 'h-[26px]' : 'bottom-0')}
        />
      )}
      {depth > 0 && (
        <span aria-hidden="true" className="absolute left-0 top-[26px] w-3.5 border-t border-foreground/15" />
      )}
      <ActivityRow
        depth={depth}
        entry={entry}
        occurrences={occurrences}
        expanded={expanded}
        hasChildren={children.length > 0}
        headline={headline}
        pluginLookup={pluginLookup}
        developerMode={developerMode}
        onToggle={() => setExpanded((value) => !value)}
      >
        {children.map((child, index) => (
          <ActivityNode
            depth={depth + 1}
            isLast={index === children.length - 1}
            key={child.id}
            entry={child}
            childrenByParent={childrenByParent}
            pluginLookup={pluginLookup}
            developerMode={developerMode}
          />
        ))}
      </ActivityRow>
    </div>
  );
}

export function ActivityList({
  entries,
  dayCounts,
  plugins,
  agentToolDisplayNames,
  agentToolMeta,
  catalogPlugins,
  developerMode = false,
}: {
  entries: AuditEntry[];
  dayCounts?: Record<string, number>;
  plugins?: readonly SeedInstalledPlugin[];
  agentToolDisplayNames?: Readonly<Record<string, SeedLocalizedText>>;
  agentToolMeta?: Readonly<Record<string, SeedAgentToolMeta>>;
  catalogPlugins?: readonly SeedCatalogPlugin[];
  developerMode?: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const pluginLookup = useMemo(
    () => buildActivityPluginLookup(plugins, agentToolDisplayNames, { agentToolMeta, catalogPlugins }),
    [agentToolDisplayNames, agentToolMeta, catalogPlugins, plugins],
  );
  const { roots, childrenByParent } = useMemo(() => activityHierarchy(entries), [entries]);
  const groups = useMemo(() => groupActivityEntriesByDay(roots), [roots]);

  const collapsedGroups = useMemo(
    () =>
      groups.map((group) => ({
        key: group.key,
        entries: group.entries,
        items: collapseConsecutiveActivityEntries(group.entries, childrenByParent, (entry) => {
          const children = entry.spanId ? visibleActivityChildren(entry.spanId, childrenByParent) : [];
          const headline = activityHeadline(entry, children);
          const presentation = pluginActivityPresentation(entry, locale);
          const presentationText = presentation ? t(presentation.key, presentation.values) : undefined;
          return resolveActivityDisplay(entry, locale, {
            lookup: pluginLookup,
            headline,
            presentationText,
            developerMode,
          }).title;
        }),
      })),
    [childrenByParent, developerMode, groups, locale, pluginLookup, t],
  );

  return (
    <div className="space-y-4 pb-6">
      {collapsedGroups.map((group) => (
        <section key={group.key}>
          <div className="sticky top-0 z-10 -mx-2 flex items-baseline gap-2 bg-[var(--seed-canvas-bg)] px-2 pb-2 pt-3">
            <h3 className="m-0 text-[12px] font-medium text-foreground">
              {dayLabel(group.entries[0]!.timestamp, locale, t('activity.today'), t('activity.yesterday'))}
            </h3>
            {dayCounts?.[group.key] !== undefined && (
              <span className="text-[11px] tabular-nums text-muted-foreground">{dayCounts[group.key]}</span>
            )}
          </div>
          <div className="divide-y divide-border/60 overflow-hidden rounded-[12px] border border-border/80 bg-card">
            {group.items.map((item) =>
              item.kind === 'collapsed' ? (
                <ActivityNode
                  key={item.id}
                  entry={item.primary}
                  occurrences={item.entries}
                  childrenByParent={childrenByParent}
                  pluginLookup={pluginLookup}
                  developerMode={developerMode}
                />
              ) : (
                <ActivityNode
                  key={item.entry.id}
                  entry={item.entry}
                  childrenByParent={childrenByParent}
                  pluginLookup={pluginLookup}
                  developerMode={developerMode}
                />
              ),
            )}
          </div>
        </section>
      ))}
    </div>
  );
}

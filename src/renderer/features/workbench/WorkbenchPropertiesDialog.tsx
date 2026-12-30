import {
  Check,
  Copy,
  LayoutGrid,
  Sparkles,
  X,
  icons,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  Badge,
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
} from '@motus-ai/seed-sdk/react';
import type {
  DataCatalog,
  WorkbenchAppMeta,
  WorkbenchManifestAppEntry,
} from '@motus-ai/seed-sdk/workbench/contracts';
import type { SeedInstalledPlugin } from '../../../shared/contracts';
import { resolveSeedLocalizedText } from '../../../shared/plugin-manifest';
import { useSeedI18n } from '../../i18n';
import { copyTextToClipboard } from '../../lib/clipboard';
import { isPublishedCloudWorkbench } from './workbench-sidebar-store';

export type WorkbenchPropertiesSyncStatus = {
  is_fork: boolean;
  upstream_alive: boolean;
  upstream_title: string | null;
  upstream_owner_display_name?: string | null;
  upstream_owner_username?: string | null;
  forked_from_commit_seq?: number | null;
  ahead_count: number;
  behind_count: number;
};

type CapabilityResolution = {
  id: string;
  state: 'ready' | 'disabled' | 'missing';
  providerName?: string;
};

function resolveAppIcon(iconName: string | undefined) {
  const iconKey = iconName?.replace(
    /(^|-)([a-z0-9])/g,
    (_match, _dash: string, char: string) => char.toUpperCase(),
  );
  return iconKey ? (icons[iconKey as keyof typeof icons] ?? LayoutGrid) : LayoutGrid;
}

function formatUpdatedAt(raw: string | undefined, locale: string): string {
  if (!raw) return '—';
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleString(locale, {
    ...(sameYear ? {} : { year: 'numeric' }),
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function resolveCapabilityStates(
  capabilityIds: readonly string[],
  plugins: readonly SeedInstalledPlugin[] | undefined,
  locale: string,
): CapabilityResolution[] {
  return capabilityIds.map((capId) => {
    let disabledMatch: SeedInstalledPlugin | undefined;
    for (const plugin of plugins ?? []) {
      const hasCap = (plugin.capabilities ?? []).some((cap) => cap.id === capId);
      if (!hasCap) continue;
      if (plugin.enabled && plugin.status === 'ready') {
        return {
          id: capId,
          state: 'ready',
          providerName: resolveSeedLocalizedText(plugin.name, locale, plugin.id) || plugin.id,
        };
      }
      if (!disabledMatch) {
        disabledMatch = plugin;
      }
    }
    if (disabledMatch) {
      return {
        id: capId,
        state: 'disabled',
        providerName: resolveSeedLocalizedText(disabledMatch.name, locale, disabledMatch.id) || disabledMatch.id,
      };
    }
    return { id: capId, state: 'missing' };
  });
}

function PropertyRow({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3.5 py-2 text-xs leading-[18px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <div className="min-w-0 max-w-full text-right text-foreground">{children}</div>
    </div>
  );
}

function PropertySection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section>
      <div className="mb-1.5 px-1 text-[11px] font-medium text-muted-foreground">{title}</div>
      <div className="divide-y divide-border/50 overflow-hidden rounded-[12px] border border-border/60 bg-muted/40 dark:bg-white/[0.035]">
        {children}
      </div>
    </section>
  );
}

const DEFAULT_MIN_SKELETON_MS = 320;

function shimmerDelay(ms: number): CSSProperties {
  return { '--seed-shimmer-delay': `${ms}ms` } as CSSProperties;
}

function SkeletonBar({
  className,
  delayMs,
}: {
  className: string;
  delayMs: number;
}) {
  return <div className={`seed-skeleton-shimmer rounded-md ${className}`} style={shimmerDelay(delayMs)} />;
}

function WorkbenchPropertiesSkeleton({
  showOwnership,
  isFork,
  loadingLabel,
}: {
  showOwnership: boolean;
  isFork: boolean;
  loadingLabel: string;
}) {
  let step = 0;
  const nextDelay = () => {
    const ms = step * 45;
    step += 1;
    return ms;
  };

  const renderSection = (rows: Array<[string, string]>) => (
    <section>
      <div className="mb-1.5 px-1">
        <SkeletonBar className="h-3 w-16 rounded-full" delayMs={nextDelay()} />
      </div>
      <div className="divide-y divide-border/50 overflow-hidden rounded-[12px] border border-border/60 bg-muted/40 dark:bg-white/[0.035]">
        {rows.map(([lw, vw], idx) => (
          <div key={idx} className="flex items-center justify-between gap-4 px-3.5 py-2">
            <SkeletonBar className={`h-3 rounded-full ${lw}`} delayMs={nextDelay()} />
            <SkeletonBar className={`h-3.5 rounded-full ${vw}`} delayMs={nextDelay()} />
          </div>
        ))}
      </div>
    </section>
  );

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={loadingLabel}
      data-slot="workbench-properties-skeleton"
      className="space-y-3.5 select-none"
    >
      {showOwnership &&
        renderSection([
          ['w-12', 'w-20'],
          ['w-14', 'w-32'],
          ['w-14', 'w-16'],
        ])}
      {isFork &&
        renderSection([
          ['w-16', 'w-36'],
          ['w-14', 'w-20'],
          ['w-20', 'w-28'],
        ])}
      {renderSection([
        ['w-14', 'w-10'],
        ['w-14', 'w-44'],
        ['w-14', 'w-24'],
      ])}
      <section>
        <div className="mb-1.5 px-1">
          <SkeletonBar className="h-3 w-16 rounded-full" delayMs={nextDelay()} />
        </div>
        <div className="divide-y divide-border/50 overflow-hidden rounded-[12px] border border-border/60 bg-muted/40 dark:bg-white/[0.035]">
          <div className="px-3.5 py-2.5">
            <SkeletonBar className="mb-2 h-3 w-16 rounded-full" delayMs={nextDelay()} />
            <div className="flex flex-col items-start gap-1.5">
              <SkeletonBar className="h-6 w-24 rounded-md" delayMs={nextDelay()} />
              <SkeletonBar className="h-6 w-20 rounded-md" delayMs={nextDelay()} />
              <SkeletonBar className="h-6 w-28 rounded-md" delayMs={nextDelay()} />
            </div>
          </div>
          <div className="flex items-center justify-between gap-4 px-3.5 py-2.5">
            <SkeletonBar className="h-3.5 w-36 rounded-full" delayMs={nextDelay()} />
            <SkeletonBar className="h-5 w-16 rounded-full" delayMs={nextDelay()} />
          </div>
        </div>
      </section>
    </div>
  );
}

/**
 * Displays structured workbench provenance, upstream lineage, version identity,
 * and local runtime dependencies (datasets & plugin capabilities).
 */
export function WorkbenchPropertiesDialog({
  open,
  onClose,
  app,
  meta,
  metaLoading = false,
  cloudRefreshing = false,
  minSkeletonMs = DEFAULT_MIN_SKELETON_MS,
  organizationName,
  catalog,
  datasetDisplayNames,
  plugins,
  syncStatus,
  onAdoptUpstream,
  onClearSampleData,
  clearingSampleData = false,
}: {
  open: boolean;
  onClose: () => void;
  app: WorkbenchManifestAppEntry | undefined;
  meta: WorkbenchAppMeta | null;
  metaLoading?: boolean;
  cloudRefreshing?: boolean;
  minSkeletonMs?: number;
  organizationName?: string | null;
  catalog?: DataCatalog | null;
  datasetDisplayNames?: Record<string, string> | null;
  plugins?: readonly SeedInstalledPlugin[];
  syncStatus?: WorkbenchPropertiesSyncStatus | null;
  onAdoptUpstream?: () => void;
  onClearSampleData?: () => Promise<void> | void;
  clearingSampleData?: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const copyTimerRef = useRef<number | null>(null);
  const skeletonTimerRef = useRef<number | null>(null);
  const skeletonStartedAtRef = useRef<number | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [holdingSkeleton, setHoldingSkeleton] = useState(false);

  const rawLoading = Boolean(metaLoading || cloudRefreshing);
  const showSkeleton = rawLoading || holdingSkeleton;

  useEffect(() => {
    if (!open) {
      setCopiedId(false);
    }
  }, [open, app?.id]);

  useEffect(() => {
    if (skeletonTimerRef.current !== null) {
      window.clearTimeout(skeletonTimerRef.current);
      skeletonTimerRef.current = null;
    }

    if (!open) {
      skeletonStartedAtRef.current = null;
      setHoldingSkeleton(false);
      return;
    }

    if (rawLoading) {
      if (skeletonStartedAtRef.current === null) {
        skeletonStartedAtRef.current = Date.now();
      }
      setHoldingSkeleton(true);
      return;
    }

    if (holdingSkeleton && skeletonStartedAtRef.current !== null) {
      const elapsed = Date.now() - skeletonStartedAtRef.current;
      const remaining = Math.max(0, minSkeletonMs - elapsed);
      if (remaining === 0) {
        skeletonStartedAtRef.current = null;
        setHoldingSkeleton(false);
      } else {
        skeletonTimerRef.current = window.setTimeout(() => {
          skeletonTimerRef.current = null;
          skeletonStartedAtRef.current = null;
          setHoldingSkeleton(false);
        }, remaining);
      }
    }

    return () => {
      if (skeletonTimerRef.current !== null) {
        window.clearTimeout(skeletonTimerRef.current);
        skeletonTimerRef.current = null;
      }
    };
  }, [open, rawLoading, holdingSkeleton, minSkeletonMs]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      if (skeletonTimerRef.current !== null) {
        window.clearTimeout(skeletonTimerRef.current);
      }
    };
  }, []);

  const datasetMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const ds of catalog?.datasets ?? []) {
      const displayName = ds.display_name?.trim();
      if (ds.dataset_id && displayName) {
        map.set(ds.dataset_id, displayName);
      }
    }
    for (const [key, value] of Object.entries(datasetDisplayNames ?? {})) {
      const displayName = value?.trim();
      if (key && displayName) {
        map.set(key, displayName);
      }
    }
    return map;
  }, [catalog, datasetDisplayNames]);

  const datasets = useMemo(() => meta?.datasets ?? [], [meta]);
  const capabilityStates = useMemo(
    () => resolveCapabilityStates(meta?.capabilities ?? [], plugins, locale),
    [meta, plugins, locale],
  );

  if (!app) return null;

  const cloud = isPublishedCloudWorkbench(app.cloud) ? app.cloud : undefined;
  const AppIcon = resolveAppIcon(meta?.icon || app.icon);
  const description = (meta?.description || app.description || '').trim();
  const showOwnershipSection = Boolean(cloud || organizationName?.trim());
  const isShared = cloud?.role === 'shared';

  const ownerDisplay = cloud
    ? cloud.ownerDisplayName?.trim() ||
      cloud.ownerUsername?.trim() ||
      (isShared
        ? t('workbench.propertiesModal.colleagueFallback', '同事')
        : t('workbench.propertiesModal.ownerSelf', '我'))
    : '';

  const permissionSummary = cloud
    ? (() => {
        const permLabel =
          cloud.permission === 'owner'
            ? t('workbench.propertiesModal.permissionOwner', '所有者')
            : cloud.permission === 'allow_fork'
              ? t('workbench.propertiesModal.permissionAllowFork', '允许复制一份')
              : t('workbench.propertiesModal.permissionViewOnly', '仅查看');
        if (cloud.permission === 'owner') return permLabel;
        const dataLabel =
          cloud.dataAccess === 'read_write'
            ? t('workbench.propertiesModal.dataAccessReadWrite', '协作读写')
            : t('workbench.propertiesModal.dataAccessReadOnly', '数据只读');
        return `${permLabel} · ${dataLabel}`;
      })()
    : '';

  const upstreamAlive = syncStatus?.upstream_alive ?? cloud?.upstreamAlive ?? true;
  const upstreamTitle =
    syncStatus?.upstream_title?.trim() ||
    cloud?.upstreamTitle?.trim() ||
    t('workbench.cloud.defaultOriginalTitle', '原工作台');
  const upstreamAuthor =
    syncStatus?.upstream_owner_display_name?.trim() ||
    cloud?.upstreamOwnerDisplayName?.trim() ||
    syncStatus?.upstream_owner_username?.trim() ||
    cloud?.upstreamOwnerUsername?.trim() ||
    '—';
  const forkedFromSeq = syncStatus?.forked_from_commit_seq ?? cloud?.forkedFromCommitSeq ?? null;
  const canSyncUpstream = Boolean(
    cloud?.isFork && syncStatus && syncStatus.upstream_alive && syncStatus.behind_count > 0 && onAdoptUpstream,
  );

  const workbenchIdentifier = cloud?.workbenchId || app.id;
  const handleCopyId = async () => {
    try {
      await copyTextToClipboard(workbenchIdentifier);
      setCopiedId(true);
      toast.success(t('workbench.propertiesModal.copiedIdToast', '已复制工作台 ID'));
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedId(false);
      }, 1500);
    } catch {
      // Clipboard write can fail in headless test or restricted sandboxes.
    }
  };

  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent
        hideClose
        className="flex max-h-[min(620px,84vh)] max-w-[460px] flex-col gap-0 overflow-hidden rounded-[18px] bg-card p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
        }}
      >
        <div
          className={`flex shrink-0 ${description ? 'items-start' : 'items-center'} justify-between gap-3 px-5 pt-5 pb-3`}
        >
          <div className={`flex min-w-0 flex-1 ${description ? 'items-start' : 'items-center'} gap-3`}>
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-muted/80 text-muted-foreground">
              <AppIcon size={18} strokeWidth={1.65} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle
                title={app.name}
                className="m-0 min-w-0 truncate text-[15px] font-semibold leading-5 tracking-[-0.2px] text-foreground"
              >
                {app.name}
              </DialogTitle>
              {description ? (
                <DialogDescription
                  title={description}
                  className="mt-0.5 line-clamp-2 break-words text-xs leading-[17px] text-muted-foreground"
                >
                  {description}
                </DialogDescription>
              ) : (
                <DialogDescription className="sr-only">
                  {t('workbench.propertiesModal.title', '工作台属性')}
                </DialogDescription>
              )}
            </div>
          </div>
          <button
            type="button"
            aria-label={t('workbench.propertiesModal.close', '关闭')}
            onClick={onClose}
            className="-mr-1 grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-2 pb-5">
          {showSkeleton ? (
            <WorkbenchPropertiesSkeleton
              showOwnership={showOwnershipSection}
              isFork={Boolean(cloud?.isFork)}
              loadingLabel={t('workbench.propertiesModal.loadingDependencies', '正在读取运行依赖…')}
            />
          ) : (
            <div className="space-y-3.5">
              {showOwnershipSection && (
                <PropertySection title={t('workbench.propertiesModal.sectionOwnership', '归属与来源')}>
                  {cloud && (
                    <PropertyRow
                      label={
                        isShared
                          ? t('workbench.propertiesModal.sharedByLabel', '分享人')
                          : t('workbench.propertiesModal.ownerLabel', '所有者')
                      }
                    >
                      <span className="font-medium break-words">{ownerDisplay}</span>
                    </PropertyRow>
                  )}
                  {cloud && (
                    <PropertyRow label={t('workbench.propertiesModal.permissionLabel', '当前权限')}>
                      <span className="break-words">{permissionSummary}</span>
                    </PropertyRow>
                  )}
                  {organizationName?.trim() && (
                    <PropertyRow label={t('workbench.propertiesModal.organizationLabel', '所属组织')}>
                      <span className="break-words">{organizationName.trim()}</span>
                    </PropertyRow>
                  )}
                </PropertySection>
              )}

              {cloud?.isFork && (
                <PropertySection title={t('workbench.propertiesModal.sectionUpstream', '上游血缘')}>
                  <PropertyRow label={t('workbench.propertiesModal.upstreamWorkbenchLabel', '上游工作台')}>
                    <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
                      <span className={upstreamAlive ? 'font-medium break-words' : 'text-muted-foreground break-words'}>
                        {upstreamTitle}
                      </span>
                      {!upstreamAlive && (
                        <Badge variant="outline" className="px-1.5 py-0 text-[10px] font-normal text-muted-foreground">
                          {t('workbench.propertiesModal.upstreamDeletedTag', '上游已删除')}
                        </Badge>
                      )}
                    </span>
                  </PropertyRow>
                  <PropertyRow label={t('workbench.propertiesModal.upstreamAuthorLabel', '上游作者')}>
                    <span className="break-words">{upstreamAuthor}</span>
                  </PropertyRow>
                  {(forkedFromSeq !== null || syncStatus) && (
                    <PropertyRow label={t('workbench.propertiesModal.forkStatusLabel', '上游版本与状态')}>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        <span className="break-words">
                          {[
                            forkedFromSeq !== null
                              ? t('workbench.propertiesModal.forkedFromSeq', {
                                  seq: forkedFromSeq,
                                  defaultValue: `基于上游 #${forkedFromSeq} 复制`,
                                })
                              : null,
                            syncStatus
                              ? t('workbench.propertiesModal.aheadBehind', {
                                  ahead: syncStatus.ahead_count,
                                  behind: syncStatus.behind_count,
                                  defaultValue: `领先 ${syncStatus.ahead_count} · 落后 ${syncStatus.behind_count}`,
                                })
                              : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </span>
                        {canSyncUpstream && (
                          <Button
                            type="button"
                            size="xs"
                            onClick={() => {
                              onClose();
                              onAdoptUpstream?.();
                            }}
                          >
                            <Sparkles size={11} aria-hidden="true" />
                            <span>{t('workbench.propertiesModal.syncUpdatesAction', '同步更新')}</span>
                          </Button>
                        )}
                      </div>
                    </PropertyRow>
                  )}
                </PropertySection>
              )}

              <PropertySection title={t('workbench.propertiesModal.sectionVersion', '版本与标识')}>
                <PropertyRow label={t('workbench.propertiesModal.cloudVersionLabel', '云端版本')}>
                  <span className="font-mono font-medium">
                    {cloud ? `#${cloud.headSeq}` : t('workbench.propertiesModal.localOnly', '仅本地')}
                  </span>
                </PropertyRow>
                <PropertyRow label={t('workbench.propertiesModal.workbenchIdLabel', '工作台 ID')}>
                  <span className="inline-flex max-w-full items-center gap-1.5">
                    <code className="break-all font-mono text-[11px] text-foreground/85">
                      {workbenchIdentifier}
                    </code>
                    <button
                      type="button"
                      aria-label={t('workbench.propertiesModal.copyIdAria', '复制工作台 ID')}
                      onClick={() => void handleCopyId()}
                      className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-background/80 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
                    >
                      {copiedId ? (
                        <Check size={12} className="text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      ) : (
                        <Copy size={12} aria-hidden="true" />
                      )}
                    </button>
                  </span>
                </PropertyRow>
                <PropertyRow label={t('workbench.propertiesModal.updatedAtLabel', '最近更新')}>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {formatUpdatedAt(app.updatedAt, locale)}
                  </span>
                </PropertyRow>
              </PropertySection>

              <PropertySection title={t('workbench.propertiesModal.sectionDependencies', '运行依赖')}>
                {datasets.length === 0 && capabilityStates.length === 0 ? (
                  <div className="px-3.5 py-2.5 text-xs text-muted-foreground">
                    {t('workbench.propertiesModal.noDependencies', '无外部数据集或插件依赖')}
                  </div>
                ) : (
                  <>
                    {datasets.length > 0 && (
                      <div className="px-3.5 py-2.5">
                        <div className="mb-2 text-[11px] text-muted-foreground">
                          {t('workbench.propertiesModal.datasetsLabel', '引用数据集')}
                        </div>
                        <div className="flex flex-col items-start gap-1.5">
                          {datasets.map((dsId) => {
                            const displayName = datasetMap.get(dsId);
                            return displayName && displayName !== dsId ? (
                              <span
                                key={dsId}
                                title={dsId}
                                className="inline-flex max-w-full items-center rounded-md border border-border/70 bg-background px-2 py-0.5 text-xs font-normal text-foreground dark:bg-white/[0.06]"
                              >
                                <span className="truncate">{displayName}</span>
                              </span>
                            ) : (
                              <code
                                key={dsId}
                                className="inline-flex max-w-full items-center rounded-md border border-border/70 bg-background px-2 py-0.5 font-mono text-[11px] font-normal text-foreground dark:bg-white/[0.06]"
                              >
                                <span className="truncate">{dsId}</span>
                              </code>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {capabilityStates.length > 0 && (
                      <div className="px-3.5 py-2.5">
                        <div className="mb-2 text-[11px] text-muted-foreground">
                          {t('workbench.propertiesModal.capabilitiesLabel', '依赖插件能力')}
                        </div>
                        <div className="space-y-2">
                          {capabilityStates.map((cap) => (
                            <div key={cap.id} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="min-w-0">
                                <code className="break-all font-mono text-[11px] font-normal text-foreground">
                                  {cap.id}
                                </code>
                                {cap.providerName && (
                                  <span className="ml-1.5 text-[11px] text-muted-foreground break-words">
                                    {cap.providerName}
                                  </span>
                                )}
                              </div>
                              {cap.state === 'ready' ? (
                                <Badge variant="success" className="shrink-0 px-2 py-0.5 text-[10px]">
                                  {t('workbench.propertiesModal.capabilityReady', '已就绪')}
                                </Badge>
                              ) : cap.state === 'disabled' ? (
                                <Badge variant="warning" className="shrink-0 px-2 py-0.5 text-[10px]">
                                  {t('workbench.propertiesModal.capabilityDisabled', '未启用')}
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="shrink-0 px-2 py-0.5 text-[10px] text-muted-foreground">
                                  {t('workbench.propertiesModal.capabilityMissing', '本机未安装')}
                                </Badge>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </PropertySection>

              {(app.templateOrigin || app.sampleSeed) && (
                <PropertySection title={t('workbench.propertiesModal.templateSection', '模板与示例数据')}>
                  {app.templateOrigin && (
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                      <span className="text-muted-foreground">
                        {t('workbench.propertiesModal.templateOriginLabel', '创建自模板')}
                      </span>
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="truncate font-medium text-foreground">{app.templateOrigin.title}</span>
                        {app.templateOrigin.version ? (
                          <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                            v{app.templateOrigin.version}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  )}
                  {app.sampleSeed && (() => {
                    const totalSeedRows = Object.values(app.sampleSeed.collections ?? {}).reduce(
                      (sum, col) => sum + (col.rowIds?.length ?? 0),
                      0,
                    );
                    return totalSeedRows > 0 ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-foreground">
                            {t('workbench.propertiesModal.sampleDataActive', {
                              count: totalSeedRows,
                              defaultValue: `包含 ${totalSeedRows} 条模板示例数据`,
                            })}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {t(
                              'workbench.propertiesModal.sampleDataClearSafeHint',
                              '仅清空模板自带示例行，不会删除你自行录入的数据',
                            )}
                          </div>
                        </div>
                        {onClearSampleData && (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={clearingSampleData}
                            onClick={() => void onClearSampleData()}
                          >
                            {t('workbench.templates.clearSampleAction', '一键清空示例数据')}
                          </Button>
                        )}
                      </div>
                    ) : null;
                  })()}
                </PropertySection>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

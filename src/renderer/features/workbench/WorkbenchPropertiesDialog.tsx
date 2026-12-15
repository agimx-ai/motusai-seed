import {
  Blocks,
  Check,
  Copy,
  Database,
  GitFork,
  LayoutGrid,
  Loader2,
  Sparkles,
  User,
  X,
  icons,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs leading-[18px]">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <div className="min-w-0 max-w-full text-right text-foreground">{children}</div>
    </div>
  );
}

function PropertySection({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="mt-4 border-t border-border pt-3.5">
      <div className="mb-2.5 flex items-center gap-1.5 text-[11px] font-medium tracking-[0.02em] text-muted-foreground">
        {icon}
        <span>{title}</span>
      </div>
      <div className="space-y-2">{children}</div>
    </section>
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
  organizationName,
  catalog,
  plugins,
  syncStatus,
  onAdoptUpstream,
}: {
  open: boolean;
  onClose: () => void;
  app: WorkbenchManifestAppEntry | undefined;
  meta: WorkbenchAppMeta | null;
  metaLoading?: boolean;
  cloudRefreshing?: boolean;
  organizationName?: string | null;
  catalog?: DataCatalog | null;
  plugins?: readonly SeedInstalledPlugin[];
  syncStatus?: WorkbenchPropertiesSyncStatus | null;
  onAdoptUpstream?: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const copyTimerRef = useRef<number | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  useEffect(() => {
    if (!open) {
      setCopiedId(false);
    }
  }, [open, app?.id]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const datasetMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const ds of catalog?.datasets ?? []) {
      map.set(ds.dataset_id, ds.display_name);
    }
    return map;
  }, [catalog]);

  const datasets = useMemo(() => meta?.datasets ?? [], [meta]);
  const capabilityStates = useMemo(
    () => resolveCapabilityStates(meta?.capabilities ?? [], plugins, locale),
    [meta, plugins, locale],
  );

  if (!app) return null;

  const cloud = app.cloud;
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
      await navigator.clipboard.writeText(workbenchIdentifier);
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
        className="flex max-h-[min(540px,80vh)] max-w-[480px] flex-col gap-0 overflow-hidden rounded-[17px] bg-card p-0 shadow-xl"
      >
        <div
          className={`flex shrink-0 ${description ? 'items-start' : 'items-center'} justify-between gap-3 border-b border-border px-5 py-3.5`}
        >
          <div className={`flex min-w-0 flex-1 ${description ? 'items-start' : 'items-center'} gap-2.5`}>
            <span className="grid size-8 shrink-0 place-items-center rounded-[8px] bg-muted text-muted-foreground">
              <AppIcon size={17} strokeWidth={1.65} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle className="m-0 break-words text-[15px] font-semibold leading-[20px] tracking-[-0.2px] text-foreground">
                {app.name}
              </DialogTitle>
              {description ? (
                <DialogDescription className="mt-0.5 break-words text-xs leading-[18px] text-muted-foreground">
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
            className={`-mr-[5px] ${description ? '-mt-0.5' : ''} grid size-[25px] shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20`}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 pt-3.5 [&>section:first-child]:mt-0 [&>section:first-child]:border-t-0 [&>section:first-child]:pt-0">
        {showOwnershipSection && (
          <PropertySection
            title={t('workbench.propertiesModal.sectionOwnership', '归属与来源')}
            icon={<User size={12} aria-hidden="true" />}
          >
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
          <PropertySection
            title={t('workbench.propertiesModal.sectionUpstream', '上游血缘')}
            icon={<GitFork size={12} aria-hidden="true" />}
          >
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
              <PropertyRow label={t('workbench.propertiesModal.forkStatusLabel', 'Fork 基线与状态')}>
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
            <span className="inline-flex items-center gap-1.5 font-mono">
              <span>{cloud ? `#${cloud.headSeq}` : t('workbench.propertiesModal.localOnly', '仅本地')}</span>
              {cloudRefreshing && (
                <Loader2 size={11} className="animate-spin text-muted-foreground" aria-hidden="true" />
              )}
            </span>
          </PropertyRow>
          <PropertyRow label={t('workbench.propertiesModal.workbenchIdLabel', '工作台 ID')}>
            <span className="inline-flex max-w-full items-center gap-1.5">
              <code className="break-all rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                {workbenchIdentifier}
              </code>
              <button
                type="button"
                aria-label={t('workbench.propertiesModal.copyIdAria', '复制工作台 ID')}
                onClick={() => void handleCopyId()}
                className="grid size-6 shrink-0 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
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
          {metaLoading && !meta ? (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 size={12} className="animate-spin" aria-hidden="true" />
              <span>{t('workbench.propertiesModal.loadingDependencies', '正在读取运行依赖…')}</span>
            </div>
          ) : datasets.length === 0 && capabilityStates.length === 0 ? (
            <div className="text-xs text-muted-foreground">
              {t('workbench.propertiesModal.noDependencies', '无外部数据集或插件依赖')}
            </div>
          ) : (
            <div className="space-y-3">
              {datasets.length > 0 && (
                <div className="flex items-start gap-2 text-xs leading-[18px]">
                  <Database size={14} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 text-[11px] text-muted-foreground">
                      {t('workbench.propertiesModal.datasetsLabel', '引用数据集')}
                    </div>
                    <div className="space-y-1">
                      {datasets.map((dsId) => {
                        const displayName = datasetMap.get(dsId);
                        return (
                          <div key={dsId} className="min-w-0">
                            {displayName ? (
                              <span title={dsId} className="font-medium text-foreground break-words">
                                {displayName}
                              </span>
                            ) : (
                              <code className="break-all font-mono text-[11px] font-medium text-foreground">
                                {dsId}
                              </code>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {capabilityStates.length > 0 && (
                <div className="flex items-start gap-2 text-xs leading-[18px]">
                  <Blocks size={14} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <div className="mb-1.5 text-[11px] text-muted-foreground">
                      {t('workbench.propertiesModal.capabilitiesLabel', '依赖插件能力')}
                    </div>
                    <div className="space-y-1.5">
                      {capabilityStates.map((cap) => (
                        <div key={cap.id} className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <code className="break-all font-mono text-[11px] font-medium text-foreground">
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
                </div>
              )}
            </div>
          )}
        </PropertySection>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

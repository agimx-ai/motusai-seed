import { AlertTriangle, Database, LayoutGrid, X, icons } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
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
  SeedAppImportDatasetStatus,
  SeedAppImportInspection,
} from '@motus-ai/seed-sdk/workbench/contracts';
import type { SeedInstalledPlugin } from '../../../shared/contracts';
import { resolveSeedLocalizedText } from '../../../shared/plugin-manifest';
import type { WorkbenchSeedAppProgress } from '../../../shared/workbench';
import { SeedAppProgressBar } from './SeedAppProgressBar';

type DatasetChipItem = {
  id: string;
  label: string;
  resolved: boolean;
  status: SeedAppImportDatasetStatus;
};

type CapabilityGroupItem = {
  key: string;
  label: string;
  rawIds: string[];
  state: 'ready' | 'disabled' | 'missing';
  resolved: boolean;
};

function resolveCapabilityPlugin(
  capId: string,
  plugins: readonly SeedInstalledPlugin[] | undefined,
  locale: string,
): { pluginId: string; name: string; state: 'ready' | 'disabled' } | undefined {
  let disabledMatch: SeedInstalledPlugin | undefined;
  for (const plugin of plugins ?? []) {
    if (!(plugin.capabilities ?? []).some((cap) => cap.id === capId)) continue;
    if (plugin.enabled && plugin.status === 'ready') {
      return {
        pluginId: plugin.id,
        name: resolveSeedLocalizedText(plugin.name, locale, plugin.id) || plugin.id,
        state: 'ready',
      };
    }
    if (!disabledMatch) disabledMatch = plugin;
  }
  if (!disabledMatch) return undefined;
  return {
    pluginId: disabledMatch.id,
    name: resolveSeedLocalizedText(disabledMatch.name, locale, disabledMatch.id) || disabledMatch.id,
    state: 'disabled',
  };
}

export function WorkbenchImportDialog({
  open,
  inspection,
  inspecting = false,
  fileName,
  importing,
  progress,
  targetOrganizationName,
  catalog,
  plugins,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  inspection: SeedAppImportInspection | null;
  inspecting?: boolean;
  fileName?: string | null;
  importing: boolean;
  progress?: WorkbenchSeedAppProgress | null;
  targetOrganizationName?: string | null;
  catalog?: DataCatalog | null;
  plugins?: readonly SeedInstalledPlugin[];
  onCancel: () => void;
  onConfirm: (options?: { conflictStrategy?: 'copy' | 'overwrite' }) => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [conflictStrategy, setConflictStrategy] = useState<'copy' | 'overwrite'>('copy');
  useEffect(() => {
    setConflictStrategy('copy');
  }, [inspection]);

  const bundledCollections = inspection?.bundledCollections ?? [];
  const hasBundledCollections = bundledCollections.length > 0;
  const hasPermissions =
    Boolean(inspection && (inspection.requestedDatasets.length > 0 || inspection.requestedCapabilities.length > 0));
  const conflict = inspection?.ok ? inspection.conflict : undefined;
  const iconKey = inspection?.meta?.icon?.replace(
    /(^|-)([a-z0-9])/g,
    (_match, _dash: string, char: string) => char.toUpperCase(),
  );
  const AppIcon = iconKey ? (icons[iconKey as keyof typeof icons] ?? LayoutGrid) : LayoutGrid;

  const { datasetItems, capabilityItems } = useMemo(() => {
    if (!inspection) {
      return { datasetItems: [] as DatasetChipItem[], capabilityItems: [] as CapabilityGroupItem[] };
    }
    const catalogMap = new Map<string, string>();
    for (const ds of catalog?.datasets ?? []) {
      if (ds.dataset_id && ds.display_name?.trim()) {
        catalogMap.set(ds.dataset_id, ds.display_name.trim());
      }
    }

    const seenDatasetIds = new Set<string>();
    const resolvedDatasets: DatasetChipItem[] = [];
    for (const dsId of inspection.requestedDatasets) {
      if (seenDatasetIds.has(dsId)) continue;
      seenDatasetIds.add(dsId);
      const displayName = inspection.datasetDisplayNames?.[dsId]?.trim() || catalogMap.get(dsId);
      const resolved = Boolean(displayName && displayName !== dsId);
      resolvedDatasets.push({
        id: dsId,
        label: resolved ? displayName! : dsId,
        resolved,
        status: inspection.datasetStatuses?.[dsId] ?? 'unknown',
      });
    }

    const capabilityByKey = new Map<string, CapabilityGroupItem>();
    for (const capId of inspection.requestedCapabilities) {
      const match = resolveCapabilityPlugin(capId, plugins, locale);
      const key = match ? `plugin:${match.pluginId}` : `cap:${capId}`;
      const existing = capabilityByKey.get(key);
      if (existing) {
        if (!existing.rawIds.includes(capId)) {
          existing.rawIds.push(capId);
        }
        continue;
      }
      capabilityByKey.set(key, {
        key,
        label: match ? match.name : capId,
        rawIds: [capId],
        state: match ? match.state : 'missing',
        resolved: Boolean(match),
      });
    }

    return {
      datasetItems: resolvedDatasets,
      capabilityItems: Array.from(capabilityByKey.values()),
    };
  }, [catalog, inspection, locale, plugins]);

  const confirmLabel = importing
    ? t('workbench.importModal.importing')
    : conflict
      ? conflictStrategy === 'overwrite'
        ? t('workbench.importModal.confirmOverwrite', '覆盖并导入')
        : t('workbench.importModal.confirmCopy', '导入为新工作台')
      : hasPermissions
        ? t('workbench.importModal.approve')
        : t('workbench.importModal.confirm');

  const isInspecting = Boolean(inspecting && !inspection);
  const headerTitle =
    inspection?.meta?.name ||
    (isInspecting && fileName ? fileName.replace(/\.seedapp$/i, '') : null) ||
    t('workbench.importModal.fallbackName');

  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next && !importing) onCancel();
      }}
    >
      <DialogContent
        hideClose
        className="flex max-h-[min(560px,82vh)] max-w-[460px] flex-col gap-0 overflow-hidden rounded-[18px] bg-card p-0 shadow-2xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (inspection?.ok && !isInspecting ? confirmRef : cancelRef).current?.focus();
        }}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-5 py-3.5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-muted/80 text-muted-foreground">
              <AppIcon size={18} strokeWidth={1.65} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle
                title={headerTitle}
                className="m-0 min-w-0 truncate text-[15px] font-semibold leading-5 tracking-[-0.2px] text-foreground"
              >
                {headerTitle}
              </DialogTitle>
              {targetOrganizationName && (
                <div
                  data-slot="import-target-organization"
                  className="mt-0.5 truncate text-xs leading-[17px] text-muted-foreground"
                >
                  {t('workbench.importModal.targetOrganization', {
                    name: targetOrganizationName,
                    defaultValue: `将导入至组织：${targetOrganizationName}`,
                  })}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={importing}
            aria-label={t('workbench.importModal.close')}
            onClick={onCancel}
            className="-mr-1 grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 disabled:pointer-events-none disabled:opacity-45"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {isInspecting ? (
            <div className="space-y-4">
              <DialogDescription className="sr-only">{t('workbench.importModal.title')}</DialogDescription>
              <div className="rounded-[12px] border border-border/60 bg-muted/40 px-3.5 py-3 dark:bg-white/[0.035]">
                <SeedAppProgressBar
                  stage={progress?.operation === 'inspect' ? progress.stage : 'extracting'}
                  percent={progress?.operation === 'inspect' ? progress.percent : 15}
                  detail={progress?.detail}
                />
              </div>
            </div>
          ) : !inspection?.ok ? (
            <div className="rounded-[12px] border border-warning/30 bg-warning-soft px-3.5 py-3 text-xs leading-[19px]">
              <div className="mb-[3px] font-semibold text-foreground">{t('workbench.importModal.unavailableTitle')}</div>
              <DialogDescription className="text-xs leading-[19px]">
                {t('workbench.importModal.unavailableDescription')}
              </DialogDescription>
            </div>
          ) : (
            <div className="space-y-4">
              {importing && (
                <div className="rounded-[12px] border border-border/60 bg-muted/40 px-3.5 py-3 dark:bg-white/[0.035]">
                  <SeedAppProgressBar
                    stage={progress?.operation === 'import' ? progress.stage : 'preparing'}
                    percent={progress?.operation === 'import' ? progress.percent : 10}
                    detail={progress?.detail}
                  />
                </div>
              )}

              {conflict && (
                <section>
                  <div className="mb-2 flex items-start gap-2 rounded-[10px] border border-warning/30 bg-warning-soft px-3 py-2 text-xs leading-[18px] text-foreground">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
                    <span className="min-w-0 break-words font-medium">
                      {t('workbench.importModal.conflictTitle', {
                        name: conflict.name,
                        defaultValue: `当前组织已存在同名工作台「${conflict.name}」`,
                      })}
                    </span>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label={t('workbench.importModal.conflictTitle', { name: conflict.name })}
                    className="space-y-2"
                  >
                    <button
                      type="button"
                      role="radio"
                      disabled={importing}
                      aria-checked={conflictStrategy === 'copy'}
                      onClick={() => setConflictStrategy('copy')}
                      onKeyDown={(e) => {
                        if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && conflict.canOverwrite) {
                          e.preventDefault();
                          setConflictStrategy('overwrite');
                        }
                      }}
                      className={`w-full rounded-[12px] border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 disabled:cursor-not-allowed disabled:opacity-55 ${
                        conflictStrategy === 'copy'
                          ? 'border-foreground/50 bg-muted/60 dark:bg-white/[0.07]'
                          : 'border-border/60 bg-background hover:bg-muted/40 dark:bg-white/[0.02]'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                        <span
                          className={`grid size-3.5 shrink-0 place-items-center rounded-full border ${
                            conflictStrategy === 'copy' ? 'border-foreground' : 'border-muted-foreground/50'
                          }`}
                        >
                          {conflictStrategy === 'copy' && <span className="size-2 rounded-full bg-foreground" />}
                        </span>
                        <span>{t('workbench.importModal.conflictCopyTitle', '另存为新工作台（推荐）')}</span>
                      </div>
                      <div className="mt-1 pl-[22px] text-[11px] leading-[17px] text-muted-foreground">
                        {t(
                          'workbench.importModal.conflictCopyDescription',
                          '创建独立副本和新的私有业务表，不影响现有工作台。',
                        )}
                      </div>
                    </button>

                    <button
                      type="button"
                      role="radio"
                      aria-checked={conflictStrategy === 'overwrite'}
                      disabled={importing || !conflict.canOverwrite}
                      onClick={() => {
                        if (conflict.canOverwrite) setConflictStrategy('overwrite');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                          e.preventDefault();
                          setConflictStrategy('copy');
                        }
                      }}
                      className={`w-full rounded-[12px] border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 disabled:cursor-not-allowed disabled:opacity-55 ${
                        conflictStrategy === 'overwrite'
                          ? 'border-foreground/50 bg-muted/60 dark:bg-white/[0.07]'
                          : 'border-border/60 bg-background hover:bg-muted/40 dark:bg-white/[0.02]'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                        <span
                          className={`grid size-3.5 shrink-0 place-items-center rounded-full border ${
                            conflictStrategy === 'overwrite' ? 'border-foreground' : 'border-muted-foreground/50'
                          }`}
                        >
                          {conflictStrategy === 'overwrite' && <span className="size-2 rounded-full bg-foreground" />}
                        </span>
                        <span>{t('workbench.importModal.conflictOverwriteTitle', '覆盖更新现有工作台')}</span>
                      </div>
                      <div className="mt-1 pl-[22px] text-[11px] leading-[17px] text-muted-foreground">
                        {conflict.canOverwrite
                          ? t(
                              'workbench.importModal.conflictOverwriteDescription',
                              '保留云端绑定和已有数据，仅更新代码并增量同步表结构（历史版本仍可回滚）。',
                            )
                          : t(
                              'workbench.importModal.conflictOverwriteDisabledShared',
                              '他人分享的只读工作台不支持覆盖，仅可另存为新工作台。',
                            )}
                      </div>
                    </button>
                  </div>
                </section>
              )}

              {hasBundledCollections && (
                <section>
                  <div className="mb-1.5 px-1 text-[11px] font-medium text-muted-foreground">
                    {t('workbench.importModal.bundledCollections', '将同步的私有业务表')}
                  </div>
                  <div className="divide-y divide-border/50 overflow-hidden rounded-[12px] border border-border/60 bg-muted/40 dark:bg-white/[0.035]">
                    {bundledCollections.map((col) => (
                      <div key={col.slug} className="flex items-center justify-between gap-2 px-3.5 py-2 text-xs">
                        <div className="flex min-w-0 items-center gap-2">
                          <Database size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="truncate text-foreground">{col.displayName}</span>
                        </div>
                        <Badge variant="outline" className="shrink-0 px-2 py-0.5 text-[10px] text-muted-foreground">
                          {t('workbench.importModal.bundledCollectionFields', {
                            count: col.fieldCount,
                            defaultValue: `${col.fieldCount} 个字段`,
                          })}
                        </Badge>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {hasPermissions ? (
                <section>
                  <DialogDescription className="m-0 mb-1.5 px-1 text-[11px] font-medium text-muted-foreground">
                    {t('workbench.importModal.permissions')}
                  </DialogDescription>
                  <div className="divide-y divide-border/50 overflow-hidden rounded-[12px] border border-border/60 bg-muted/40 dark:bg-white/[0.035]">
                    {datasetItems.length > 0 && (
                      <div className="px-3.5 py-2.5">
                        <div className="mb-2 text-[11px] text-muted-foreground">
                          {t('workbench.importModal.requestedDatasets')}
                        </div>
                        <div className="space-y-1.5">
                          {datasetItems.map((item) => (
                            <div key={item.id} className="flex items-center justify-between gap-2">
                              {item.resolved ? (
                                <span
                                  title={item.id}
                                  className="inline-flex min-w-0 max-w-full items-center rounded-md border border-border/70 bg-background px-2 py-0.5 text-xs font-normal text-foreground dark:bg-white/[0.06]"
                                >
                                  <span className="truncate">{item.label}</span>
                                </span>
                              ) : (
                                <code className="inline-flex min-w-0 max-w-full items-center rounded-md border border-border/70 bg-background px-2 py-0.5 font-mono text-[11px] font-normal text-foreground dark:bg-white/[0.06]">
                                  <span className="truncate">{item.id}</span>
                                </code>
                              )}
                              {item.status === 'ready' ? (
                                <Badge variant="success" className="shrink-0 px-2 py-0.5 text-[10px]">
                                  {t('workbench.importModal.datasetReady', '已就绪')}
                                </Badge>
                              ) : item.status === 'missing' ? (
                                <Badge variant="warning" className="shrink-0 px-2 py-0.5 text-[10px]">
                                  {t('workbench.importModal.datasetMissing', '当前环境缺失')}
                                </Badge>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {capabilityItems.length > 0 && (
                      <div className="px-3.5 py-2.5">
                        <div className="mb-2 text-[11px] text-muted-foreground">
                          {t('workbench.importModal.requestedCapabilities')}
                        </div>
                        <div className="space-y-2">
                          {capabilityItems.map((item) => (
                            <div key={item.key} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              {item.resolved ? (
                                <span
                                  className="min-w-0 break-words font-normal text-foreground"
                                  title={item.rawIds.join(', ')}
                                >
                                  {item.label}
                                </span>
                              ) : (
                                <code className="min-w-0 break-all font-mono text-[11px] font-normal text-foreground">
                                  {item.label}
                                </code>
                              )}
                              {plugins !== undefined &&
                                (item.state === 'ready' ? (
                                  <Badge variant="success" className="shrink-0 px-2 py-0.5 text-[10px]">
                                    {t('workbench.propertiesModal.capabilityReady', '已就绪')}
                                  </Badge>
                                ) : item.state === 'disabled' ? (
                                  <Badge variant="warning" className="shrink-0 px-2 py-0.5 text-[10px]">
                                    {t('workbench.propertiesModal.capabilityDisabled', '未启用')}
                                  </Badge>
                                ) : (
                                  <Badge variant="outline" className="shrink-0 px-2 py-0.5 text-[10px] text-muted-foreground">
                                    {t('workbench.propertiesModal.capabilityMissing', '本机未安装')}
                                  </Badge>
                                ))}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </section>
              ) : !hasBundledCollections ? (
                <DialogDescription className="text-xs leading-5 text-muted-foreground">
                  {t('workbench.importModal.noPermissions')}
                </DialogDescription>
              ) : (
                <DialogDescription className="sr-only">{t('workbench.importModal.title')}</DialogDescription>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-border/70 px-5 py-3">
          <Button
            ref={cancelRef}
            variant="outline"
            size="sm"
            disabled={importing}
            className="h-[33px] rounded-[9px] px-[15px]"
            onClick={onCancel}
          >
            {t('workbench.importModal.cancel')}
          </Button>
          <Button
            ref={confirmRef}
            size="sm"
            className="h-[33px] rounded-[9px] px-[15px]"
            disabled={isInspecting || !inspection?.ok || importing}
            onClick={() => onConfirm(conflict ? { conflictStrategy } : undefined)}
          >
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

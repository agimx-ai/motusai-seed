import { LayoutGrid, X, icons } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
} from '@motus-ai/seed-sdk/react';
import type { DataCatalog, SeedAppImportInspection } from '@motus-ai/seed-sdk/workbench/contracts';
import type { SeedInstalledPlugin } from '../../../shared/contracts';
import { resolveSeedLocalizedText } from '../../../shared/plugin-manifest';

type DatasetChipItem = {
  id: string;
  label: string;
  resolved: boolean;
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
  importing,
  targetOrganizationName,
  catalog,
  plugins,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  inspection: SeedAppImportInspection;
  importing: boolean;
  targetOrganizationName?: string | null;
  catalog?: DataCatalog | null;
  plugins?: readonly SeedInstalledPlugin[];
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const hasPermissions = inspection.requestedDatasets.length > 0 || inspection.requestedCapabilities.length > 0;
  const iconKey = inspection.meta?.icon?.replace(
    /(^|-)([a-z0-9])/g,
    (_match, _dash: string, char: string) => char.toUpperCase(),
  );
  const AppIcon = iconKey ? (icons[iconKey as keyof typeof icons] ?? LayoutGrid) : LayoutGrid;

  const { datasetItems, capabilityItems } = useMemo(() => {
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
  }, [catalog, inspection.datasetDisplayNames, inspection.requestedCapabilities, inspection.requestedDatasets, locale, plugins]);

  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent
        hideClose
        className="flex max-h-[min(560px,82vh)] max-w-[460px] flex-col gap-0 overflow-hidden rounded-[18px] bg-card p-0 shadow-2xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (inspection.ok ? confirmRef : cancelRef).current?.focus();
        }}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border/70 px-5 py-3.5">
          <DialogTitle className="m-0 text-[15px] font-semibold leading-5 tracking-[-0.2px] text-foreground">
            {t('workbench.importModal.title')}
          </DialogTitle>
          <button
            type="button"
            aria-label={t('workbench.importModal.close')}
            onClick={onCancel}
            className="-mr-1 grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="grid size-[38px] shrink-0 place-items-center rounded-[10px] bg-muted text-muted-foreground">
              <AppIcon size={20} strokeWidth={1.65} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="break-words text-[15px] font-semibold leading-[22px] tracking-[-0.2px]">
                {inspection.meta?.name || t('workbench.importModal.fallbackName')}
              </div>
              {targetOrganizationName && (
                <div
                  data-slot="import-target-organization"
                  className="mt-0.5 text-xs leading-[18px] text-muted-foreground"
                >
                  {t('workbench.importModal.targetOrganization', {
                    name: targetOrganizationName,
                    defaultValue: `将导入至组织：${targetOrganizationName}`,
                  })}
                </div>
              )}
            </div>
          </div>

          {!inspection.ok ? (
            <div className="mt-4 rounded-[12px] border border-warning/30 bg-warning-soft px-3.5 py-3 text-xs leading-[19px]">
              <div className="mb-[3px] font-semibold text-foreground">{t('workbench.importModal.unavailableTitle')}</div>
              <DialogDescription className="text-xs leading-[19px]">
                {t('workbench.importModal.unavailableDescription')}
              </DialogDescription>
            </div>
          ) : hasPermissions ? (
            <section className="mt-4">
              <DialogDescription className="m-0 mb-1.5 px-1 text-[11px] font-medium text-muted-foreground">
                {t('workbench.importModal.permissions')}
              </DialogDescription>
              <div className="divide-y divide-border/50 overflow-hidden rounded-[12px] border border-border/60 bg-muted/40 dark:bg-white/[0.035]">
                {datasetItems.length > 0 && (
                  <div className="px-3.5 py-2.5">
                    <div className="mb-2 text-[11px] text-muted-foreground">
                      {t('workbench.importModal.requestedDatasets')}
                    </div>
                    <div className="flex flex-col items-start gap-1.5">
                      {datasetItems.map((item) =>
                        item.resolved ? (
                          <span
                            key={item.id}
                            title={item.id}
                            className="inline-flex max-w-full items-center rounded-md border border-border/70 bg-background px-2 py-0.5 text-xs font-normal text-foreground dark:bg-white/[0.06]"
                          >
                            <span className="truncate">{item.label}</span>
                          </span>
                        ) : (
                          <code
                            key={item.id}
                            className="inline-flex max-w-full items-center rounded-md border border-border/70 bg-background px-2 py-0.5 font-mono text-[11px] font-normal text-foreground dark:bg-white/[0.06]"
                          >
                            <span className="truncate">{item.id}</span>
                          </code>
                        ),
                      )}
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
          ) : (
            <DialogDescription className="mt-4 text-xs leading-5 text-muted-foreground">
              {t('workbench.importModal.noPermissions')}
            </DialogDescription>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-border/70 px-5 py-3">
          <Button
            ref={cancelRef}
            variant="outline"
            size="sm"
            className="h-[33px] rounded-[9px] px-[15px]"
            onClick={onCancel}
          >
            {t('workbench.importModal.cancel')}
          </Button>
          <Button
            ref={confirmRef}
            size="sm"
            className="h-[33px] rounded-[9px] px-[15px]"
            disabled={!inspection.ok || importing}
            onClick={onConfirm}
          >
            {t(
              importing
                ? 'workbench.importModal.importing'
                : hasPermissions
                  ? 'workbench.importModal.approve'
                  : 'workbench.importModal.confirm',
            )}
          </Button>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

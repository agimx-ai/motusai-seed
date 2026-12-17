import { Blocks, Database, LayoutGrid, X, icons } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
} from '@motus-ai/seed-sdk/react';
import type { DataCatalog, SeedAppImportInspection } from '@motus-ai/seed-sdk/workbench/contracts';
import type { SeedInstalledPlugin } from '../../../shared/contracts';
import { resolveSeedLocalizedText } from '../../../shared/plugin-manifest';

function resolveCapabilityPluginName(
  capId: string,
  plugins: readonly SeedInstalledPlugin[] | undefined,
  locale: string,
): string | undefined {
  let fallbackMatch: SeedInstalledPlugin | undefined;
  for (const plugin of plugins ?? []) {
    if (!(plugin.capabilities ?? []).some((cap) => cap.id === capId)) continue;
    if (plugin.enabled && plugin.status === 'ready') {
      return resolveSeedLocalizedText(plugin.name, locale, plugin.id) || plugin.id;
    }
    if (!fallbackMatch) fallbackMatch = plugin;
  }
  return fallbackMatch ? resolveSeedLocalizedText(fallbackMatch.name, locale, fallbackMatch.id) || fallbackMatch.id : undefined;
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

  const { datasetLabels, hasMappedDataset, capabilityLabels, hasMappedCapability } = useMemo(() => {
    const catalogMap = new Map<string, string>();
    for (const ds of catalog?.datasets ?? []) {
      if (ds.dataset_id && ds.display_name?.trim()) {
        catalogMap.set(ds.dataset_id, ds.display_name.trim());
      }
    }

    let mappedDs = false;
    const resolvedDatasets = inspection.requestedDatasets.map((dsId) => {
      const displayName = inspection.datasetDisplayNames?.[dsId]?.trim() || catalogMap.get(dsId);
      if (displayName && displayName !== dsId) {
        mappedDs = true;
        return displayName;
      }
      return dsId;
    });

    let mappedCap = false;
    const seenCapLabels = new Set<string>();
    const resolvedCapabilities: string[] = [];
    for (const capId of inspection.requestedCapabilities) {
      const pluginName = resolveCapabilityPluginName(capId, plugins, locale);
      if (pluginName && pluginName !== capId) {
        mappedCap = true;
      }
      const label = pluginName || capId;
      if (!seenCapLabels.has(label)) {
        seenCapLabels.add(label);
        resolvedCapabilities.push(label);
      }
    }

    return {
      datasetLabels: resolvedDatasets,
      hasMappedDataset: mappedDs,
      capabilityLabels: resolvedCapabilities,
      hasMappedCapability: mappedCap,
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
        className="block max-h-[85vh] max-w-[480px] overflow-y-auto rounded-[17px] bg-card px-6 py-[23px] shadow-xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (inspection.ok ? confirmRef : cancelRef).current?.focus();
        }}
      >
        <div className="flex h-[25px] items-center justify-between gap-3">
          <DialogTitle className="m-0 text-[17px] font-semibold leading-[25px] tracking-[-0.35px]">
            {t('workbench.importModal.title')}
          </DialogTitle>
          <button
            type="button"
            aria-label={t('workbench.importModal.close')}
            onClick={onCancel}
            className="-mr-[5px] grid size-[25px] shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </div>

        <div className="mt-[26px] flex items-center gap-3">
          <span className="grid size-[38px] shrink-0 place-items-center rounded-[10px] bg-muted text-muted-foreground">
            <AppIcon size={20} strokeWidth={1.65} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="break-words text-[15px] font-semibold leading-[23px] tracking-[-0.2px]">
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
          <div className="mt-5 rounded-[9px] border border-warning/30 bg-warning-soft px-[13px] py-3 text-xs leading-[19px]">
            <div className="mb-[3px] font-semibold text-foreground">{t('workbench.importModal.unavailableTitle')}</div>
            <DialogDescription className="text-xs leading-[19px]">
              {t('workbench.importModal.unavailableDescription')}
            </DialogDescription>
          </div>
        ) : hasPermissions ? (
          <div className="mt-5 border-t border-border pt-4">
            <DialogDescription className="text-xs leading-[18px]">
              {t('workbench.importModal.permissions')}
            </DialogDescription>
            {inspection.requestedDatasets.length > 0 && (
              <div className="mt-3 flex items-start gap-[9px] text-xs leading-[18px]">
                <Database size={15} className="mt-px shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0">
                  <div
                    className="break-words font-medium"
                    title={hasMappedDataset ? inspection.requestedDatasets.join(t('common.listSeparator')) : undefined}
                  >
                    {datasetLabels.join(t('common.listSeparator'))}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{t('workbench.importModal.requestedDatasets')}</div>
                </div>
              </div>
            )}
            {inspection.requestedCapabilities.length > 0 && (
              <div className="mt-3 flex items-start gap-[9px] text-xs leading-[18px]">
                <Blocks size={15} className="mt-px shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0">
                  <div
                    className="break-words font-medium"
                    title={hasMappedCapability ? inspection.requestedCapabilities.join(t('common.listSeparator')) : undefined}
                  >
                    {capabilityLabels.join(t('common.listSeparator'))}
                  </div>
                  <div className="mt-0.5 text-[11px] text-muted-foreground">{t('workbench.importModal.requestedCapabilities')}</div>
                </div>
              </div>
            )}
          </div>
        ) : (
          <DialogDescription className="mt-[19px] text-xs leading-5">
            {t('workbench.importModal.noPermissions')}
          </DialogDescription>
        )}

        <div className="mt-[25px] flex justify-end gap-2">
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

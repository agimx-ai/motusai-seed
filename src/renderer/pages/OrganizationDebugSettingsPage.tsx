import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@motus-ai/seed-sdk/react';
import type { SeedCatalogPlugin } from '../../shared/contracts';
import { SettingsRow } from '../components/SettingsControls';

type OrganizationDebugSettingsPageProps = {
  organizations: Array<NonNullable<SeedCatalogPlugin['organization']>>;
  activeOrganizationId: string | null;
  busy?: boolean;
  refreshing?: boolean;
  onSelectOrganization: (organizationId: string | null) => void;
  onRefreshOrganizations: () => void;
};

const DEFAULT_ORGANIZATION_VALUE = '__default__';

export function OrganizationDebugSettingsPage({
  organizations,
  activeOrganizationId,
  busy = false,
  refreshing = false,
  onSelectOrganization,
  onRefreshOrganizations,
}: OrganizationDebugSettingsPageProps) {
  const { t } = useTranslation();

  const dedupedOrganizations = new Map<string, string>();
  for (const org of organizations) {
    if (org.id && !dedupedOrganizations.has(org.id)) {
      dedupedOrganizations.set(org.id, org.name || org.id);
    }
  }
  if (activeOrganizationId && !dedupedOrganizations.has(activeOrganizationId)) {
    dedupedOrganizations.set(activeOrganizationId, activeOrganizationId);
  }
  const organizationOptions = Array.from(dedupedOrganizations, ([id, name]) => ({ id, name }));

  const selectValue = activeOrganizationId ?? DEFAULT_ORGANIZATION_VALUE;
  const activeOrganizationName = activeOrganizationId
    ? (dedupedOrganizations.get(activeOrganizationId) ?? activeOrganizationId)
    : null;
  const currentOrgLabel = activeOrganizationName ?? t('organizationDebug.defaultOption');

  return (
    <section className="mx-auto w-full max-w-[730px] pt-7 seed-full-motion:animate-[rise_.25s_ease_both]">
      <section className="mb-10">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 className="text-[14px] font-medium">{t('organizationDebug.sectionTitle')}</h2>
          <button
            type="button"
            disabled={busy || refreshing}
            aria-label={t('organizationDebug.refresh')}
            title={t('organizationDebug.refresh')}
            onClick={onRefreshOrganizations}
            className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : undefined} aria-hidden="true" />
          </button>
        </div>

        <div className="rounded-[16px] border border-border bg-card px-4">
          <SettingsRow
            title={t('organizationDebug.currentOrgTitle')}
            description={
              activeOrganizationName
                ? t('organizationDebug.currentOrgActiveDesc', { name: activeOrganizationName })
                : t('organizationDebug.currentOrgDefaultDesc')
            }
            action={
              <Select
                value={selectValue}
                disabled={busy}
                onValueChange={(value) =>
                  onSelectOrganization(value === DEFAULT_ORGANIZATION_VALUE ? null : value)
                }
              >
                <SelectTrigger
                  size="sm"
                  className="text-[13px]"
                  aria-label={t('organizationDebug.currentOrgTitle')}
                >
                  <SelectValue>{currentOrgLabel}</SelectValue>
                </SelectTrigger>
                <SelectContent align="end">
                  <SelectItem value={DEFAULT_ORGANIZATION_VALUE}>
                    {t('organizationDebug.defaultOption')}
                  </SelectItem>
                  {organizationOptions.map((org) => (
                    <SelectItem key={org.id} value={org.id}>
                      {org.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            }
          />
          {activeOrganizationName && (
            <SettingsRow
              title={t('organizationDebug.isolationTitle')}
              description={t('organizationDebug.isolationDesc', { name: activeOrganizationName })}
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onSelectOrganization(null)}
                >
                  {t('organizationDebug.exitButton')}
                </Button>
              }
            />
          )}
        </div>
      </section>
    </section>
  );
}

import { ListFilter, Moon, Sun } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import type {
  PluginInstallProgress,
  SeedCatalogPlugin,
  SeedInstalledPlugin,
  SeedThemeBindingTarget,
  SeedThemeBindings,
  SeedThemeSelection,
} from '../../shared/contracts';
import { resolveSeedLocalizedText, type SeedLocalizedText } from '../../shared/plugin-manifest';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { InfiniteScrollTrigger } from '../components/InfiniteScrollTrigger';
import {
  Button,
  EmptyState,
  MarkdownContent,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
} from '@motus-ai/seed-sdk/react';
import { resourceCardGridClass } from '../components/ResourceCard';
import {
  CatalogPluginCard,
  CatalogPluginMark,
  McpMark,
  OfficialMark,
  PluginDevMark,
  PluginMark,
  PluginVersionTransition,
} from '../features/plugins/PluginCards';
import {
  ClientThemePreviewThumbnail,
  WorkbenchPluginThemeThumbnail,
} from '../features/workbench/WorkbenchStyleThumbnail';
import { PluginActionButton } from '../features/plugins/PluginActionButton';
import { PluginDetailActions } from '../features/plugins/PluginDetailActions';
import { PluginListSkeleton } from '../features/plugins/PluginListSkeleton';
import { AppIntegrationsSection } from '../features/plugins/AppIntegrationsSection';
import type { ObsidianIntegration } from '../features/plugins/use-obsidian-integration';
import { pluginMcpTools } from '../features/plugins/mcp-tools';
import { isCatalogPluginInstallable } from '../../shared/plugin-updates';
import { compareSeedVersions } from '../../shared/seed-version';
import { PluginViewSurface } from '../features/plugins/PluginViewSurface';
import type { PluginHeaderNavigation } from '../features/plugins/plugin-navigation';
import type { PluginSettingsTarget } from '../features/plugins/plugin-sidebar';
import { useSeedI18n } from '../i18n';

function searchableText(value: SeedLocalizedText) {
  return `${value.en_US} ${value.zh_Hans}`;
}

type PluginSourceFilter = 'all' | 'public' | `organization:${string}`;

type PluginsPageProps = {
  appName: string;
  plugins: SeedInstalledPlugin[];
  connections?: import('@motus-ai/seed-sdk').SeedConnectionSnapshot[];
  catalogPlugins: SeedCatalogPlugin[];
  catalogLabels?: string[];
  catalogOrganizations?: Array<NonNullable<SeedCatalogPlugin['organization']>>;
  installedLoading: boolean;
  installedError?: boolean;
  catalogLoading: boolean;
  catalogError?: string;
  selectedPlugin?: SeedInstalledPlugin | SeedCatalogPlugin;
  settingsTarget?: PluginSettingsTarget;
  pluginNavigation?: PluginHeaderNavigation;
  query: string;
  searchRef: RefObject<HTMLInputElement | null>;
  busy: string;
  updateCount: number;
  updatesBusy: boolean;
  onUpdateAll: () => void;
  obsidian: ObsidianIntegration;
  installProgress: Record<string, PluginInstallProgress>;
  hasMore: boolean;
  loadingMore: boolean;
  onQueryChange: (query: string) => void;
  onLoadMore: () => void;
  onSelectPlugin: (id: string) => void;
  onInstall: (id: string, version: string) => void;
  onCancelInstall: (id: string) => void;
  onUninstall: (id: string) => void;
  onNavigationChange?: (navigation: PluginHeaderNavigation | undefined) => void;
  focusThemesSectionSeq?: number;
  themeBindings?: SeedThemeBindings;
  resolvedTheme?: 'light' | 'dark';
  onApplyThemeBinding?: (
    target: SeedThemeBindingTarget,
    selection: SeedThemeSelection,
    switchAppearance?: 'light' | 'dark',
  ) => void;
  onResetThemes?: () => void;
  onOpenPluginTips?: (pluginId: string) => void;
};

export function PluginsPage({
  appName,
  plugins,
  connections,
  catalogPlugins,
  catalogLabels,
  catalogOrganizations,
  installedLoading,
  installedError,
  catalogLoading,
  catalogError,
  selectedPlugin,
  settingsTarget,
  pluginNavigation,
  query,
  searchRef,
  busy,
  updateCount,
  updatesBusy,
  onUpdateAll,
  obsidian,
  installProgress,
  hasMore,
  loadingMore,
  onQueryChange,
  onLoadMore,
  onSelectPlugin,
  onInstall,
  onCancelInstall,
  onUninstall,
  onNavigationChange,
  focusThemesSectionSeq = 0,
  themeBindings,
  resolvedTheme = 'light',
  onApplyThemeBinding,
  onResetThemes,
  onOpenPluginTips,
}: PluginsPageProps) {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const themesSectionRef = useRef<HTMLElement | null>(null);
  const lastHandledThemesSeqRef = useRef(0);
  const [confirmation, setConfirmation] = useState<
    | { kind: 'install'; plugin: SeedCatalogPlugin; version: string; updating: boolean; currentVersion?: string }
    | { kind: 'uninstall'; plugin: SeedInstalledPlugin }
  >();
  const [sourceFilter, setSourceFilter] = useState<PluginSourceFilter>('all');
  const [labelFilter, setLabelFilter] = useState('all');
  // Use the full directory metadata, independently of keyword search pages.
  const availableLabels = Array.from(new Set(catalogLabels ?? catalogPlugins.flatMap((plugin) => plugin.labels)));
  const selectedLabelMissing = labelFilter !== 'all' && !availableLabels.includes(labelFilter);
  if (catalogLoading && selectedLabelMissing) availableLabels.push(labelFilter);
  useEffect(() => {
    if (!catalogLoading && selectedLabelMissing && (catalogLabels !== undefined || !query.trim())) {
      setLabelFilter('all');
    }
  }, [catalogLoading, labelFilter, selectedLabelMissing, catalogLabels, query]);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const installedById = new Map(plugins.map((plugin) => [plugin.id, plugin]));
  const matches = (plugin: SeedInstalledPlugin | SeedCatalogPlugin) =>
    (labelFilter === 'all' || plugin.labels.some((label) => label === labelFilter)) &&
    (!normalizedQuery ||
      [
        searchableText(plugin.name),
        plugin.id,
        plugin.publisher,
        searchableText(plugin.description),
        ...plugin.labels.map((label) => t(`plugins.labels.${label}`)),
        ...(plugin.organization ? [plugin.organization.name] : []),
      ]
        .join(' ')
        .toLocaleLowerCase()
        .includes(normalizedQuery));
  const installedPlugins = plugins.filter(matches);
  const organizations = new Map<string, string>();
  const availableOrganizations =
    catalogOrganizations ??
    catalogPlugins.flatMap((plugin) =>
      plugin.visibility === 'organization' && plugin.organization ? [plugin.organization] : [],
    );
  for (const organization of availableOrganizations) {
    if (!organizations.has(organization.id)) organizations.set(organization.id, organization.name);
  }
  const sourceFilters = [
    { key: 'all' as const, label: t('plugins.sources.all') },
    { key: 'public' as const, label: t('plugins.sources.public') },
    ...Array.from(organizations, ([id, name]) => ({
      key: `organization:${id}` as const,
      label: t('plugins.organizationName', { name }),
    })),
  ];
  const selectedOrganizationId = sourceFilter.startsWith('organization:')
    ? sourceFilter.slice('organization:'.length)
    : undefined;
  const selectedOrganizationMissing =
    selectedOrganizationId !== undefined && !organizations.has(selectedOrganizationId);
  const sourcePlugins = catalogPlugins.filter(
    (plugin) =>
      sourceFilter === 'all' ||
      (sourceFilter === 'public'
        ? plugin.visibility === 'public'
        : plugin.visibility === 'organization' && plugin.organization?.id === selectedOrganizationId),
  );
  useEffect(() => {
    if (!catalogLoading && selectedOrganizationMissing) {
      setSourceFilter('all');
    }
  }, [catalogLoading, selectedOrganizationMissing]);
  const visiblePlugins = sourcePlugins.filter(matches);
  const visibleFunctionalPlugins = visiblePlugins.filter((plugin) => (plugin.kind ?? 'plugin') !== 'theme');
  const visibleThemePlugins = visiblePlugins.filter((plugin) => plugin.kind === 'theme');
  const hasCatalogFilters = Boolean(normalizedQuery) || labelFilter !== 'all' || sourceFilter !== 'all';
  const showCatalogLoading = catalogLoading || (hasMore && !catalogError);
  const showCatalogEmpty =
    !visibleFunctionalPlugins.length && !visibleThemePlugins.length && !showCatalogLoading && !catalogError;
  useEffect(() => {
    if (
      focusThemesSectionSeq > lastHandledThemesSeqRef.current &&
      themesSectionRef.current &&
      !selectedPlugin
    ) {
      lastHandledThemesSeqRef.current = focusThemesSectionSeq;
      themesSectionRef.current.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    }
  }, [focusThemesSectionSeq, visibleThemePlugins.length, selectedPlugin]);
  const selectedInstalledPlugin = selectedPlugin && 'source' in selectedPlugin ? selectedPlugin : undefined;
  const isPluginSubpage =
    selectedInstalledPlugin?.status === 'ready' &&
    pluginNavigation?.pluginId === selectedInstalledPlugin.id &&
    pluginNavigation.path.length > 0;
  const selectedCatalogPlugin = selectedPlugin
    ? (catalogPlugins.find((plugin) => plugin.id === selectedPlugin.id) ??
      (!('source' in selectedPlugin) ? selectedPlugin : undefined))
    : undefined;
  const selectedLatestRelease = selectedCatalogPlugin?.versions.find(
    (version) => version.version === selectedCatalogPlugin.latestVersion,
  );
  const selectedCatalogInstallable = selectedCatalogPlugin ? isCatalogPluginInstallable(selectedCatalogPlugin) : false;
  const selectedVersion = selectedInstalledPlugin?.version ?? selectedCatalogPlugin?.latestVersion;
  const selectedInstallProgress = selectedPlugin ? installProgress[selectedPlugin.id] : undefined;
  const selectedInstallBusy = Boolean(selectedCatalogPlugin && busy === `plugin-install-${selectedCatalogPlugin.id}`);
  const selectedUpdateAvailable = Boolean(
    selectedInstalledPlugin &&
    selectedCatalogPlugin &&
    compareSeedVersions(selectedInstalledPlugin.version, selectedCatalogPlugin.latestVersion) < 0 &&
    selectedCatalogInstallable,
  );
  const [pluginTipCount, setPluginTipCount] = useState(0);
  useEffect(() => {
    const pluginId = selectedPlugin?.id;
    setPluginTipCount(0);
    if (!pluginId || !onOpenPluginTips || !window.motusSeed?.readExperienceTips) return;
    let active = true;
    const key = `plugin:${pluginId}`;
    void window.motusSeed
      .readExperienceTips({ kind: 'feature-counts', targets: [key] })
      .then((res) => {
        if (active && 'counts' in res) setPluginTipCount(res.counts[key] ?? 0);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [selectedPlugin?.id, onOpenPluginTips]);

  const confirmationDialog = confirmation && (
    <ConfirmDialog
      open
      icon={confirmation.kind === 'install' ? <CatalogPluginMark plugin={confirmation.plugin} /> : undefined}
      title={
        confirmation.kind === 'install'
          ? t(confirmation.updating ? 'plugins.confirmUpdateTitle' : 'plugins.confirmInstallTitle', {
              name: resolveSeedLocalizedText(confirmation.plugin.name, locale),
            })
          : t('plugins.confirmUninstallTitle', { name: resolveSeedLocalizedText(confirmation.plugin.name, locale) })
      }
      description={confirmation.kind === 'uninstall' ? t('plugins.confirmUninstallDescription') : undefined}
      confirmLabel={
        confirmation.kind === 'install'
          ? t(confirmation.updating ? 'plugins.update' : 'plugins.install')
          : t('plugins.uninstall')
      }
      cancelLabel={t('common.cancel')}
      tone={confirmation.kind === 'install' ? 'primary' : 'danger'}
      confirmDisabled={updatesBusy}
      onCancel={() => setConfirmation(undefined)}
      onConfirm={() => {
        if (confirmation.kind === 'install') onInstall(confirmation.plugin.id, confirmation.version);
        else onUninstall(confirmation.plugin.id);
        setConfirmation(undefined);
      }}
    >
      {confirmation.kind === 'install' && (
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">{t('plugins.publisher')}</dt>
          <dd className="m-0 truncate text-foreground">{confirmation.plugin.publisher}</dd>
          <dt className="text-muted-foreground">{t('plugins.version')}</dt>
          <dd className="m-0 text-foreground">
            {confirmation.updating && confirmation.currentVersion ? (
              <PluginVersionTransition
                currentVersion={confirmation.currentVersion}
                targetVersion={confirmation.version}
                large
              />
            ) : (
              confirmation.version
            )}
          </dd>
        </dl>
      )}
    </ConfirmDialog>
  );

  if (selectedPlugin)
    return (
      <>
        <section className="mx-auto flex min-h-full w-full max-w-[730px] flex-col seed-full-motion:animate-[rise_.25s_ease_both]">
          <div
            data-plugin-information
            hidden={isPluginSubpage}
            className="sticky top-0 z-10 grid shrink-0 grid-cols-[56px_minmax(0,1fr)_auto] items-center gap-4 bg-background pb-6 pt-4"
          >
            {selectedInstalledPlugin ? (
              <PluginMark plugin={selectedInstalledPlugin} large />
            ) : selectedCatalogPlugin ? (
              <CatalogPluginMark plugin={selectedCatalogPlugin} large />
            ) : null}
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <h2 className="m-0 text-[20px] font-medium">{resolveSeedLocalizedText(selectedPlugin.name, locale)}</h2>
                {selectedPlugin.publisherType === 'official' && <OfficialMark appName={appName} />}
                {selectedInstalledPlugin && pluginMcpTools(selectedInstalledPlugin).length > 0 && <McpMark />}
                {(() => {
                  const organization = selectedCatalogPlugin?.organization ?? selectedInstalledPlugin?.organization;
                  return selectedPlugin.visibility === 'organization' && organization ? (
                    <span className="max-w-[140px] truncate rounded-full bg-info-soft px-2 py-0.5 text-[10px] font-medium text-info">
                      {t('plugins.organizationName', { name: organization.name })}
                    </span>
                  ) : null;
                })()}
                <PluginDevMark plugin={selectedInstalledPlugin} />
                {selectedVersion && (
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] tabular-nums text-muted-foreground">
                    {selectedVersion}
                  </span>
                )}
                {selectedPlugin.labels.map((label) => (
                  <span className="rounded-md bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground" key={label}>
                    {t(`plugins.labels.${label}`)}
                  </span>
                ))}
                {pluginTipCount > 0 && onOpenPluginTips && (
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-primary/25 bg-primary/[0.06] px-2 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/12"
                    onClick={() => onOpenPluginTips(selectedPlugin.id)}
                  >
                    {t('experienceTips.tags.relatedTips', { count: pluginTipCount })}
                  </button>
                )}
              </div>
              <p className="mb-0 mt-1.5 max-w-[600px] text-[13px] text-muted-foreground">
                {resolveSeedLocalizedText(selectedPlugin.description, locale)}
              </p>
            </div>
            {selectedInstalledPlugin?.source !== 'development' && (
              <PluginDetailActions
                installed={Boolean(selectedInstalledPlugin)}
                updateAvailable={selectedUpdateAvailable}
                installable={selectedCatalogInstallable}
                progress={selectedInstallProgress}
                installing={selectedInstallBusy}
                uninstalling={Boolean(
                  selectedInstalledPlugin && busy === `plugin-uninstall-${selectedInstalledPlugin.id}`,
                )}
                updatesBusy={updatesBusy}
                onUpdate={() =>
                  selectedCatalogPlugin &&
                  selectedInstalledPlugin &&
                  setConfirmation({
                    kind: 'install',
                    plugin: selectedCatalogPlugin,
                    version: selectedCatalogPlugin.latestVersion,
                    updating: true,
                    currentVersion: selectedInstalledPlugin.version,
                  })
                }
                onUninstall={() =>
                  selectedInstalledPlugin && setConfirmation({ kind: 'uninstall', plugin: selectedInstalledPlugin })
                }
                onInstall={() =>
                  selectedCatalogPlugin &&
                  setConfirmation({
                    kind: 'install',
                    plugin: selectedCatalogPlugin,
                    version: selectedCatalogPlugin.latestVersion,
                    updating: false,
                  })
                }
                onCancel={() => onCancelInstall(selectedPlugin.id)}
              />
            )}
          </div>
          {selectedInstalledPlugin?.status === 'incompatible' && (
            <section className="rounded-[14px] border border-border px-4 py-3">
              <strong className="block text-[14px] font-medium text-foreground">
                {t('plugins.installedVersionIncompatible')}
              </strong>
            </section>
          )}
          {!selectedInstalledPlugin && selectedCatalogPlugin && !selectedCatalogPlugin.compatible && (
            <p className="m-0 text-[12px] text-muted-foreground">
              {selectedCatalogPlugin.minSeedVersion
                ? t('plugins.requiresSeedVersion', { version: selectedCatalogPlugin.minSeedVersion })
                : t('plugins.missingSeedVersion')}
            </p>
          )}
          {(selectedPlugin.kind === 'theme' || selectedInstalledPlugin?.kind === 'theme') && (
            (() => {
              const variants = selectedInstalledPlugin?.themes ?? selectedCatalogPlugin?.themes ?? [];
              const canApply =
                selectedInstalledPlugin?.status === 'ready' &&
                selectedInstalledPlugin.enabled &&
                Boolean(onApplyThemeBinding);
              const packageInUse =
                themeBindings?.light?.pluginId === selectedPlugin.id ||
                themeBindings?.dark?.pluginId === selectedPlugin.id;
              const appVariants = variants.filter((variant) => (variant.scope ?? 'app') === 'app');
              const workbenchVariants = variants.filter((variant) => (variant.scope ?? 'app') === 'workbench');
              const groups = [
                ...(appVariants.length > 0
                  ? [{ scope: 'app' as const, title: t('plugins.theme.appSectionTitle'), items: appVariants }]
                  : []),
                ...(workbenchVariants.length > 0
                  ? [{ scope: 'workbench' as const, title: t('plugins.theme.workbenchSectionTitle'), items: workbenchVariants }]
                  : []),
              ];
              if (groups.length === 0) return null;
              return (
                <div className="mb-6 mt-2 space-y-6">
                  {groups.map((group) => (
                    <section key={group.scope}>
                      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="m-0 text-[16px] font-medium text-foreground">{group.title}</h3>
                        {group.scope === 'app' && packageInUse && onResetThemes && (
                          <Button variant="outline" size="xs" onClick={onResetThemes}>
                            {t('plugins.theme.resetDefault')}
                          </Button>
                        )}
                      </div>
                      <div className="flex flex-wrap items-start gap-x-3.5 gap-y-4">
                        {group.items.map((variant) => {
                          const isWorkbenchVariant = group.scope === 'workbench';
                          const activeLight =
                            !isWorkbenchVariant &&
                            themeBindings?.light?.pluginId === selectedPlugin.id &&
                            themeBindings?.light?.themeId === variant.id;
                          const activeDark =
                            !isWorkbenchVariant &&
                            themeBindings?.dark?.pluginId === selectedPlugin.id &&
                            themeBindings?.dark?.themeId === variant.id;
                          const anyActive = activeLight || activeDark;
                          const fullyActive =
                            !isWorkbenchVariant &&
                            (!variant.modes.includes('light') || activeLight) &&
                            (!variant.modes.includes('dark') || activeDark);
                          const switchAppearance =
                            !isWorkbenchVariant && variant.modes.length === 1 && variant.modes[0] !== resolvedTheme
                              ? variant.modes[0]
                              : undefined;
                          const singleMode = variant.modes.length === 1 ? variant.modes[0] : null;
                          const variantName = resolveSeedLocalizedText(variant.name, locale);
                          const interactiveApp = Boolean(canApply && !isWorkbenchVariant && onApplyThemeBinding);
                          const thumbnailFrameClass = `relative aspect-[16/10] w-full overflow-hidden rounded-[8px] transition-all duration-150 ${
                            anyActive
                              ? 'border border-[#007aff]/75 ring-[2.5px] ring-[#007aff]/14 shadow-[0_2px_6px_-2px_rgba(0,122,255,0.18)] dark:border-[#0a84ff]/80 dark:ring-[#0a84ff]/20'
                              : 'border border-black/[0.08] dark:border-white/[0.12]'
                          }`;
                          const thumbnailContent = (
                            <>
                              {isWorkbenchVariant ? (
                                <WorkbenchPluginThemeThumbnail variant={variant} resolvedTheme={resolvedTheme} />
                              ) : (
                                <ClientThemePreviewThumbnail variant={variant} resolvedTheme={resolvedTheme} />
                              )}
                              {singleMode && (
                                <span
                                  aria-hidden="true"
                                  className="pointer-events-none absolute right-1 bottom-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-[2px]"
                                >
                                  {singleMode === 'dark' ? <Moon size={8} /> : <Sun size={8} />}
                                </span>
                              )}
                            </>
                          );
                          return (
                            <div key={variant.id} className="flex w-[96px] flex-col items-center">
                              {interactiveApp && onApplyThemeBinding ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onApplyThemeBinding(
                                      'both',
                                      { pluginId: selectedPlugin.id, themeId: variant.id },
                                      switchAppearance,
                                    )
                                  }
                                  aria-pressed={fullyActive}
                                  aria-label={`${variantName} · ${t(fullyActive ? 'plugins.theme.applied' : 'plugins.theme.apply')}`}
                                  className="group flex w-full cursor-pointer flex-col items-center rounded-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/40"
                                >
                                  <div className={thumbnailFrameClass}>{thumbnailContent}</div>
                                  <span
                                    className={`mt-1.5 block w-full truncate text-center text-[11px] leading-tight transition-colors ${
                                      anyActive
                                        ? 'font-medium text-[#007aff] dark:text-[#4da3ff]'
                                        : 'text-foreground/85 group-hover:text-foreground'
                                    }`}
                                  >
                                    {variantName}
                                  </span>
                                </button>
                              ) : (
                                <>
                                  <div className={thumbnailFrameClass}>{thumbnailContent}</div>
                                  <span className="mt-1.5 block w-full truncate text-center text-[11px] leading-tight text-foreground/85">
                                    {variantName}
                                  </span>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ))}
                </div>
              );
            })()
          )}
          {!selectedInstalledPlugin && selectedCatalogPlugin?.readme && (
            <section className="mt-2 rounded-[16px] border border-border bg-muted/20 px-6 py-5">
              <MarkdownContent>{resolveSeedLocalizedText(selectedCatalogPlugin.readme, locale)}</MarkdownContent>
            </section>
          )}
          {selectedPlugin.kind !== 'theme' &&
            selectedInstalledPlugin?.kind !== 'theme' &&
            selectedInstalledPlugin?.status === 'ready' && (
              <PluginViewSurface
                key={selectedInstalledPlugin.id}
                revision={selectedInstalledPlugin.manifestDigest}
                pluginId={selectedInstalledPlugin.id}
                target={settingsTarget}
                onNavigationChange={onNavigationChange}
              />
            )}
          {selectedLatestRelease?.releaseNotes && (
            <section hidden={isPluginSubpage} className="mt-8">
              <div>
                <h3 className="m-0 text-[17px] font-medium">{t('plugins.releaseNotes')}</h3>
                <p className="mb-0 mt-1 text-[12px] leading-5 text-muted-foreground">
                  {t('plugins.releaseNotesDescription')}
                </p>
              </div>
              <p className="mb-0 mt-3 whitespace-pre-wrap text-[13px] leading-6 text-muted-foreground">
                {selectedLatestRelease.releaseNotes}
              </p>
            </section>
          )}
        </section>
        {confirmationDialog}
      </>
    );

  return (
    <>
      <section className={`mx-auto w-full max-w-[730px] [--plugin-search-sticky-height:64px] seed-full-motion:animate-[rise_.25s_ease_both]${showCatalogEmpty ? ' flex min-h-full flex-col' : ''}`}>
        <div className="sticky top-0 z-20 flex h-[var(--plugin-search-sticky-height)] shrink-0 items-start bg-background pt-4">
          <SearchInput
            className="gap-2 rounded-[10px] border-border/80 bg-card shadow-none dark:bg-input/25"
            leading={
              <div className="flex shrink-0 items-center">
                <ListFilter aria-hidden="true" size={14} className="shrink-0 text-muted-foreground" />
                <Select value={labelFilter} onValueChange={setLabelFilter}>
                  <SelectTrigger
                    aria-label={t('plugins.labelFilter')}
                    className="h-7 max-w-[150px] gap-1.5 rounded-[6px] border-0 bg-transparent px-1.5 text-xs text-muted-foreground shadow-none hover:bg-transparent hover:text-foreground focus-visible:ring-0"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t('plugins.allLabels')}</SelectItem>
                    {availableLabels.map((value) => (
                      <SelectItem key={value} value={value}>
                        {t(`plugins.labels.${value}`, { defaultValue: value })}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <span aria-hidden="true" className="ml-1.5 h-4 w-px shrink-0 bg-border/80" />
              </div>
            }
            ref={searchRef}
            clearLabel={t('common.clearSearch')}
            label={t('plugins.search')}
            onValueChange={onQueryChange}
            placeholder={t('plugins.search')}
            value={query}
          />
        </div>
        {(installedLoading || installedError || installedPlugins.length > 0) && (
          <section className="mb-7 mt-4" aria-busy={installedLoading}>
            <div className="flex items-center justify-between gap-3 pb-2 pl-2 pr-1">
              <h3 className="m-0 text-[16px] font-medium">{t('plugins.installedSection')}</h3>
              {(themeBindings?.light || themeBindings?.dark) && onResetThemes && (
                <Button variant="ghost" size="xs" onClick={onResetThemes}>
                  {t('plugins.theme.resetDefault')}
                </Button>
              )}
            </div>
            {installedLoading ? (
              <PluginListSkeleton installed label={t('plugins.loadingInstalled')} />
            ) : installedError ? (
              <p role="alert" className="m-0 px-2 py-2 text-[12px] text-muted-foreground">
                {t('plugins.loadFailed')}
              </p>
            ) : (
              <div className="flex min-h-[52px] flex-wrap items-center justify-start gap-x-2 gap-y-3 px-2 py-2">
                {installedPlugins.map((plugin) => {
                  const name = resolveSeedLocalizedText(plugin.name, locale);
                  const orgSuffix =
                    plugin.visibility === 'organization' && plugin.organization ? ` · ${plugin.organization.name}` : '';
                  const failedConnection = connections?.find(
                    (conn) => conn.plugin_id === plugin.id && conn.state === 'failed',
                  );
                  const baseLabel =
                    plugin.source === 'development'
                      ? `${name}${orgSuffix} (${t('plugins.localDevelopment')})`
                      : `${name}${orgSuffix}`;
                  const label = failedConnection
                    ? `${baseLabel} · ${failedConnection.error || t('plugins.needsConfig', '需管理员配置')}`
                    : baseLabel;
                  return (
                    <Tooltip content={label} key={plugin.id}>
                      <button
                        className="relative rounded-xl transition hover:-translate-y-0.5"
                        onClick={() => onSelectPlugin(plugin.id)}
                        aria-label={label}
                      >
                        <PluginMark plugin={plugin} />
                        <PluginDevMark plugin={plugin} overlay />
                        {failedConnection && (
                          <span
                            data-slot="plugin-needs-config-dot"
                            aria-hidden="true"
                            className="pointer-events-none absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-amber-500 ring-2 ring-background"
                          />
                        )}
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
            )}
          </section>
        )}
        <AppIntegrationsSection obsidian={obsidian} />
        {(() => {
          const hasCatalogToolbar = organizations.size > 0;
          const showCapabilitiesSection = visibleFunctionalPlugins.length > 0 || !visibleThemePlugins.length;
          const updateAllActionButton = (
            <PluginActionButton
              action="updateAll"
              busy={updatesBusy}
              disabled={
                !updatesBusy &&
                (catalogLoading ||
                  !updateCount ||
                  Boolean(busy) ||
                  Object.values(installProgress).some((progress) => progress.phase !== 'completed'))
              }
              onStart={onUpdateAll}
            />
          );
          return (
            <>
              {hasCatalogToolbar && (
                <div className="mb-5 pr-1">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-1" aria-label={t('plugins.sourceFilter')}>
                      {sourceFilters.map(({ key, label }) => (
                        <button
                          className={`h-7 rounded-full px-3 text-[12px] transition-colors ${sourceFilter === key ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
                          key={key}
                          type="button"
                          aria-pressed={sourceFilter === key}
                          onClick={() => setSourceFilter(key)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    {updateAllActionButton}
                  </div>
                </div>
              )}
              {showCapabilitiesSection && (
                <section aria-busy={catalogLoading} className={showCatalogEmpty ? 'flex flex-1 flex-col' : undefined}>
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 pl-2 pr-1">
                    <h3 className="m-0 text-[16px] font-medium">{t('plugins.availableSection')}</h3>
                    {!hasCatalogToolbar && updateAllActionButton}
                  </div>
                  <div className={showCatalogEmpty ? 'flex flex-1 flex-col' : undefined}>
                    {visibleFunctionalPlugins.length ? (
                      <div className={resourceCardGridClass()}>
                        {visibleFunctionalPlugins.map((plugin) => (
                          <CatalogPluginCard
                            key={plugin.id}
                            plugin={plugin}
                            appName={appName}
                            installedPlugin={installedById.get(plugin.id)}
                            installing={busy === `plugin-install-${plugin.id}`}
                            updatesBusy={updatesBusy}
                            installProgress={installProgress[plugin.id]}
                            onInstall={() =>
                              setConfirmation({
                                kind: 'install',
                                plugin,
                                version: plugin.latestVersion,
                                updating: installedById.has(plugin.id),
                                currentVersion: installedById.get(plugin.id)?.version,
                              })
                            }
                            onCancelInstall={() => onCancelInstall(plugin.id)}
                            onOpen={() => onSelectPlugin(plugin.id)}
                          />
                        ))}
                      </div>
                    ) : showCatalogLoading ? (
                      <PluginListSkeleton label={t('plugins.loadingAvailable')} />
                    ) : catalogError ? (
                      <div
                        role="alert"
                        className="flex min-h-[240px] flex-col items-center justify-center text-center text-muted-foreground"
                      >
                        <strong className="text-[14px] font-medium text-foreground">{t('plugins.loadFailed')}</strong>
                        <p className="mb-0 mt-2 max-w-full break-words text-[12px]">{catalogError}</p>
                      </div>
                    ) : (
                      <EmptyState
                        className="flex-1 border-0 bg-transparent"
                        title={t(hasCatalogFilters ? 'plugins.noMatches' : 'plugins.noAvailable')}
                        description={t(hasCatalogFilters ? 'plugins.searchHint' : 'plugins.noAvailableDescription')}
                      />
                    )}
                  </div>
                </section>
              )}
              {visibleThemePlugins.length > 0 && (
                <section ref={themesSectionRef} className={showCapabilitiesSection ? 'mt-4 scroll-mt-4' : 'scroll-mt-4'}>
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 pl-2 pr-1">
                    <h3 className="m-0 text-[16px] font-medium">{t('plugins.theme.sectionTitle', '主题')}</h3>
                    {!hasCatalogToolbar && !showCapabilitiesSection && updateAllActionButton}
                  </div>
                  <div className={resourceCardGridClass()}>
                    {visibleThemePlugins.map((plugin) => (
                      <CatalogPluginCard
                        key={plugin.id}
                        plugin={plugin}
                        appName={appName}
                        installedPlugin={installedById.get(plugin.id)}
                        installing={busy === `plugin-install-${plugin.id}`}
                        updatesBusy={updatesBusy}
                        installProgress={installProgress[plugin.id]}
                        onInstall={() =>
                          setConfirmation({
                            kind: 'install',
                            plugin,
                            version: plugin.latestVersion,
                            updating: installedById.has(plugin.id),
                            currentVersion: installedById.get(plugin.id)?.version,
                          })
                        }
                        onCancelInstall={() => onCancelInstall(plugin.id)}
                        onOpen={() => onSelectPlugin(plugin.id)}
                      />
                    ))}
                  </div>
                </section>
              )}
            </>
          );
        })()}
        <InfiniteScrollTrigger
          hasMore={hasMore && !catalogLoading}
          label={t('common.loadingMore')}
          loading={loadingMore && !catalogLoading}
          onLoadMore={onLoadMore}
        />
      </section>
      {confirmationDialog}
    </>
  );
}

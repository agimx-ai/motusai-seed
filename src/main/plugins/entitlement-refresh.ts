import { compareSeedVersions } from '../../shared/seed-version'

type InstalledPlugin = { id: string; visibility: 'public' | 'organization' }
type Entitlement = {
  plugin_id: string
  visibility: 'public' | 'organization'
  authorized: boolean
  managed_config?: { organization_id: string; revision: string }
}

export function managedConfigSignature(managed: { organization_id: string; revision: string } | undefined): string {
  return managed ? `${managed.organization_id}:${managed.revision}` : ''
}

export function pluginInstallNeedsReload(
  pluginId: string,
  version: string,
  installed: readonly { id: string; version: string; source?: string }[],
  runtime: readonly { package_id: string; version: string }[],
): boolean {
  const active = installed.find((plugin) => plugin.id === pluginId)
  const developmentWins = active?.source === 'development' && compareSeedVersions(active.version, version) >= 0
  const activeVersion = developmentWins ? active.version : version
  return (!developmentWins && active?.version !== version)
    || runtime.find((plugin) => plugin.package_id === pluginId)?.version !== activeVersion
}

export function entitlementRefreshChangesRuntime(
  installed: readonly InstalledPlugin[],
  authorized: ReadonlySet<string>,
  items: readonly Entitlement[],
  forceReload: boolean,
  managedSignatures: ReadonlyMap<string, string> = new Map(),
): boolean {
  if (forceReload) return true
  const nextAuthorized = new Set(items.filter((item) => item.authorized).map((item) => item.plugin_id))
  if (nextAuthorized.size !== authorized.size || [...nextAuthorized].some((id) => !authorized.has(id))) return true
  const itemById = new Map(items.map((item) => [item.plugin_id, item]))
  return installed.some((plugin) => {
    const item = itemById.get(plugin.id)
    if (!item) return false
    if (item.visibility !== plugin.visibility) return true
    const prevSig = managedSignatures.get(plugin.id) ?? ''
    const nextSig = item.authorized ? managedConfigSignature(item.managed_config) : ''
    return prevSig !== nextSig
  })
}

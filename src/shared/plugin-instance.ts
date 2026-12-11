const ORG_PLUGIN_INSTANCE_PATTERN =
  /^([a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+)\.org-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export type ParsedOrgPluginInstanceId = {
  packageId: string;
  organizationId: string;
};

export function formatOrgPluginInstanceId(packageId: string, organizationId: string): string {
  const normalizedBase = basePackageIdOf(packageId.trim());
  const normalizedOrgId = organizationId.trim().toLowerCase();
  return `${normalizedBase}.org-${normalizedOrgId}`;
}

export function parseOrgPluginInstanceId(instanceId: string): ParsedOrgPluginInstanceId | null {
  const match = ORG_PLUGIN_INSTANCE_PATTERN.exec(instanceId.trim());
  if (!match) return null;
  return {
    packageId: match[1]!,
    organizationId: match[2]!.toLowerCase(),
  };
}

export function basePackageIdOf(pluginId: string): string {
  return parseOrgPluginInstanceId(pluginId)?.packageId ?? pluginId;
}

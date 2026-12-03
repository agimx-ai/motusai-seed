export type SeedPluginManagedConfigValue = string | number | boolean;

export type SeedPluginManagedConfig = {
  organizationId: string;
  organizationName: string;
  revision: string;
  values: Record<string, SeedPluginManagedConfigValue>;
};

export type PluginOrganizationConfigFieldType = 'string' | 'url' | 'boolean' | 'number' | 'enum';

export type PluginOrganizationConfigField = {
  key: string;
  type: PluginOrganizationConfigFieldType;
  label: string | { $t: string };
  description?: string | { $t: string };
  placeholder?: string | { $t: string };
  required?: boolean;
  default?: SeedPluginManagedConfigValue;
  options?: Array<{ value: string; label: string | { $t: string } }>;
};

export type PluginOrganizationConfigSchema = {
  fields: PluginOrganizationConfigField[];
};

export type SeedManagedConfigService = {
  /** Returns null when the plugin is not governed by an organization-managed configuration. */
  get(signal?: AbortSignal): Promise<SeedPluginManagedConfig | null>;
};

function isValidManagedConfig(value: unknown): value is SeedPluginManagedConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const candidate = value as Partial<SeedPluginManagedConfig>;
  if (
    typeof candidate.organizationId !== 'string' ||
    !candidate.organizationId ||
    typeof candidate.organizationName !== 'string' ||
    !candidate.organizationName ||
    typeof candidate.revision !== 'string' ||
    !candidate.values ||
    typeof candidate.values !== 'object' ||
    Array.isArray(candidate.values)
  ) {
    return false;
  }
  for (const item of Object.values(candidate.values)) {
    if (typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean') return false;
  }
  return true;
}

export function createManagedConfigClient(
  invokeHost: (service: string, args: Record<string, unknown>) => Promise<unknown>,
  owner: AbortSignal,
): SeedManagedConfigService {
  return {
    async get(signal) {
      const active = signal ? AbortSignal.any([owner, signal]) : owner;
      active.throwIfAborted();
      const value = await invokeHost('seed.managed-config', { operation: 'read' });
      active.throwIfAborted();
      if (value === null || value === undefined) return null;
      if (!isValidManagedConfig(value)) {
        throw new Error('Invalid managed configuration response.');
      }
      return {
        organizationId: value.organizationId,
        organizationName: value.organizationName,
        revision: value.revision,
        values: { ...value.values },
      };
    },
  };
}

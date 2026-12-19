import { LEGACY_AGENT_HARNESS_PLUGIN_ID } from '../../shared/agent-runtime';
import {
  LEGACY_FILES_PLUGIN_ID,
  LEGACY_RECORDING_PLUGIN_ID,
  LEGACY_TERMINAL_PLUGIN_ID,
} from '../../shared/builtin-capabilities';

/**
 * Legacy plugins whose capabilities have been promoted into Seed's built-in core runtime.
 * They are hidden from the available plugin catalog and blocked from starting locally.
 */
export const RETIRED_BUILTIN_PLUGIN_IDS: ReadonlySet<string> = new Set([
  LEGACY_AGENT_HARNESS_PLUGIN_ID,
  LEGACY_FILES_PLUGIN_ID,
  LEGACY_TERMINAL_PLUGIN_ID,
  LEGACY_RECORDING_PLUGIN_ID,
]);

export function isRetiredBuiltinPlugin(pluginId: string): boolean {
  return RETIRED_BUILTIN_PLUGIN_IDS.has(pluginId);
}

export function filterRetiredCatalogPlugins<T extends { id: string }>(items: readonly T[]): T[] {
  return items.filter((item) => !isRetiredBuiltinPlugin(item.id));
}

export function filterRetiredRuntimePlugins<T extends { package_id: string }>(items: readonly T[]): T[] {
  return items.filter((item) => !isRetiredBuiltinPlugin(item.package_id));
}

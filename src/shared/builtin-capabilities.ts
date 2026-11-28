export const BUILTIN_FILES_PLUGIN_ID = 'builtin.files';
export const BUILTIN_TERMINAL_PLUGIN_ID = 'builtin.terminal';
export const LEGACY_FILES_PLUGIN_ID = 'com.motusai.seed.files';
export const LEGACY_TERMINAL_PLUGIN_ID = 'com.motusai.seed.terminal';

export const BUILTIN_CAPABILITY_PLUGIN_IDS: ReadonlySet<string> = new Set([
  BUILTIN_FILES_PLUGIN_ID,
  BUILTIN_TERMINAL_PLUGIN_ID,
]);

export function isBuiltinCapabilityPlugin(pluginId: string): boolean {
  return BUILTIN_CAPABILITY_PLUGIN_IDS.has(pluginId);
}

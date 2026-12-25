import type { SeedLocalizedText } from './plugin-manifest';

export const BUILTIN_FILES_PLUGIN_ID = 'builtin.files';
export const BUILTIN_TERMINAL_PLUGIN_ID = 'builtin.terminal';
export const BUILTIN_RECORDING_PLUGIN_ID = 'builtin.recording';
export const BUILTIN_HOME_PLUGIN_ID = 'builtin.home';
export const BUILTIN_BROWSER_PLUGIN_ID = 'builtin.browser';
export const LEGACY_FILES_PLUGIN_ID = 'com.motusai.seed.files';
export const LEGACY_TERMINAL_PLUGIN_ID = 'com.motusai.seed.terminal';
export const LEGACY_RECORDING_PLUGIN_ID = 'com.motusai.seed.recording';

export const BUILTIN_CAPABILITY_PLUGIN_IDS: ReadonlySet<string> = new Set([
  BUILTIN_FILES_PLUGIN_ID,
  BUILTIN_TERMINAL_PLUGIN_ID,
  BUILTIN_RECORDING_PLUGIN_ID,
  BUILTIN_HOME_PLUGIN_ID,
  BUILTIN_BROWSER_PLUGIN_ID,
]);

export const BUILTIN_CAPABILITY_NAMES: Record<string, SeedLocalizedText> = {
  [BUILTIN_FILES_PLUGIN_ID]: { en_US: 'File Engine', zh_Hans: '文件引擎' },
  [LEGACY_FILES_PLUGIN_ID]: { en_US: 'File Engine', zh_Hans: '文件引擎' },
  [BUILTIN_TERMINAL_PLUGIN_ID]: { en_US: 'Terminal', zh_Hans: '终端' },
  [LEGACY_TERMINAL_PLUGIN_ID]: { en_US: 'Terminal', zh_Hans: '终端' },
  [BUILTIN_RECORDING_PLUGIN_ID]: { en_US: 'Meeting & Recording', zh_Hans: '面聊录音' },
  [LEGACY_RECORDING_PLUGIN_ID]: { en_US: 'Meeting & Recording', zh_Hans: '面聊录音' },
  [BUILTIN_HOME_PLUGIN_ID]: { en_US: 'Today Home', zh_Hans: '今日首页' },
  [BUILTIN_BROWSER_PLUGIN_ID]: { en_US: 'Delegate Browser', zh_Hans: '代劳浏览器' },
};

export function isBuiltinCapabilityPlugin(pluginId: string): boolean {
  return BUILTIN_CAPABILITY_PLUGIN_IDS.has(pluginId);
}

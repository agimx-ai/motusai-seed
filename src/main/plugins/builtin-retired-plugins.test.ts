import { describe, expect, it } from 'vitest';
import {
  filterRetiredCatalogPlugins,
  filterRetiredRuntimePlugins,
  isRetiredBuiltinPlugin,
} from './builtin-retired-plugins';
import { LEGACY_AGENT_HARNESS_PLUGIN_ID } from '../../shared/agent-runtime';
import { LEGACY_FILES_PLUGIN_ID, LEGACY_TERMINAL_PLUGIN_ID } from '../../shared/builtin-capabilities';

describe('builtin retired plugins', () => {
  it('hides retired legacy builtin plugins from catalog and blocks runtime startup', () => {
    expect(isRetiredBuiltinPlugin(LEGACY_AGENT_HARNESS_PLUGIN_ID)).toBe(true);
    expect(isRetiredBuiltinPlugin(LEGACY_FILES_PLUGIN_ID)).toBe(true);
    expect(isRetiredBuiltinPlugin(LEGACY_TERMINAL_PLUGIN_ID)).toBe(true);
    expect(isRetiredBuiltinPlugin('com.motusai.seed.workmate')).toBe(false);

    const catalog = filterRetiredCatalogPlugins([
      { id: LEGACY_AGENT_HARNESS_PLUGIN_ID },
      { id: LEGACY_FILES_PLUGIN_ID },
      { id: LEGACY_TERMINAL_PLUGIN_ID },
      { id: 'com.motusai.seed.workmate' },
      { id: 'com.motusai.seed.archive' },
    ]);
    expect(catalog.map((item) => item.id)).toEqual(['com.motusai.seed.workmate', 'com.motusai.seed.archive']);

    const runtime = filterRetiredRuntimePlugins([
      { package_id: LEGACY_AGENT_HARNESS_PLUGIN_ID },
      { package_id: LEGACY_FILES_PLUGIN_ID },
      { package_id: LEGACY_TERMINAL_PLUGIN_ID },
      { package_id: 'com.motusai.seed.archive' },
    ]);
    expect(runtime.map((item) => item.package_id)).toEqual(['com.motusai.seed.archive']);
  });
});

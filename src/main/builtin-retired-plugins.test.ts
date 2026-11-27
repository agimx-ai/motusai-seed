import { describe, expect, it } from 'vitest';
import {
  filterRetiredCatalogPlugins,
  filterRetiredRuntimePlugins,
  isRetiredBuiltinPlugin,
} from './builtin-retired-plugins';
import { LEGACY_AGENT_HARNESS_PLUGIN_ID } from '../shared/agent-runtime';

describe('builtin retired plugins', () => {
  it('hides retired legacy agent-harness from catalog and blocks runtime startup', () => {
    expect(isRetiredBuiltinPlugin(LEGACY_AGENT_HARNESS_PLUGIN_ID)).toBe(true);
    expect(isRetiredBuiltinPlugin('com.motusai.seed.workmate')).toBe(false);

    const catalog = filterRetiredCatalogPlugins([
      { id: LEGACY_AGENT_HARNESS_PLUGIN_ID },
      { id: 'com.motusai.seed.workmate' },
      { id: 'com.motusai.seed.files' },
    ]);
    expect(catalog.map((item) => item.id)).toEqual(['com.motusai.seed.workmate', 'com.motusai.seed.files']);

    const runtime = filterRetiredRuntimePlugins([
      { package_id: LEGACY_AGENT_HARNESS_PLUGIN_ID },
      { package_id: 'com.motusai.seed.files' },
    ]);
    expect(runtime.map((item) => item.package_id)).toEqual(['com.motusai.seed.files']);
  });
});

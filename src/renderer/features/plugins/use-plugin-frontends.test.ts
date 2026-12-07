// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedInstalledPlugin, SeedSnapshot } from '../../../shared/contracts';
import { usePluginFrontends } from './use-plugin-frontends';

const retainPluginDomMock = vi.hoisted(() => vi.fn());

vi.mock('./plugin-dom-host', () => ({
  retainPluginDom: (...args: unknown[]) => retainPluginDomMock(...args),
}));

function makePlugin(overrides: Partial<SeedInstalledPlugin>): SeedInstalledPlugin {
  return {
    id: 'com.motusai.seed.example',
    kind: 'plugin',
    visibility: 'public',
    name: { en_US: 'Example', zh_Hans: '示例' },
    description: { en_US: 'Example plugin', zh_Hans: '示例插件' },
    labels: [],
    version: '0.1.0',
    publisher: 'MotusAI',
    runtimeKind: 'sandboxed-web',
    manifestDigest: 'sha256:' + 'a'.repeat(64),
    capabilities: [],
    permissions: [],
    source: 'installed',
    publisherType: 'official',
    status: 'ready',
    enabled: true,
    ...overrides,
  };
}

function makeSnapshot(plugins: SeedInstalledPlugin[]): SeedSnapshot {
  return {
    startup: { status: 'ready' },
    user: { id: 'user-1', name: 'Test User', email: 'test@example.com' },
    plugins,
  } as unknown as SeedSnapshot;
}

describe('usePluginFrontends', () => {
  afterEach(() => {
    cleanup();
    retainPluginDomMock.mockReset();
  });

  it('retains official functional plugins while skipping theme packages', () => {
    const releaseFunctional = vi.fn();
    retainPluginDomMock.mockReturnValue(releaseFunctional);

    const functionalPlugin = makePlugin({ id: 'com.motusai.seed.office' });
    const workbenchThemePack = makePlugin({
      id: 'com.motusai.theme.workbench-dashboards',
      kind: 'theme',
      runtimeKind: 'theme',
      source: 'development',
    });

    const { unmount } = renderHook(() =>
      usePluginFrontends(makeSnapshot([functionalPlugin, workbenchThemePack])),
    );

    expect(retainPluginDomMock).toHaveBeenCalledTimes(1);
    expect(retainPluginDomMock).toHaveBeenCalledWith('com.motusai.seed.office', expect.any(Function));

    unmount();
    expect(releaseFunctional).toHaveBeenCalledTimes(1);
  });
});

// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedInstalledPlugin, SeedThemeBindings } from '../../shared/contracts';
import { useTheme } from './use-theme';

function matchMediaStub(matches = false) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn().mockImplementation(() => ({
      matches,
      media: '(prefers-color-scheme: dark)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
}

function makeThemePlugin(styleUrl = 'seed-plugin://theme-gen-1/theme.css'): SeedInstalledPlugin {
  return {
    id: 'com.motusai.theme.warm-paper',
    kind: 'theme',
    visibility: 'public',
    name: { en_US: 'Warm Paper', zh_Hans: 'Warm Paper' },
    description: { en_US: 'Paper theme', zh_Hans: '暖纸主题' },
    labels: ['design'],
    version: '1.0.0',
    publisher: 'MotusAI',
    runtimeKind: 'theme',
    themes: [
      {
        id: 'warm-paper',
        name: { en_US: 'Warm Paper', zh_Hans: 'Warm Paper' },
        modes: ['light', 'dark'],
        style: 'theme.css',
        styleUrl,
      },
    ],
    manifestDigest: 'sha256:' + 'a'.repeat(64),
    capabilities: [],
    permissions: [],
    source: 'installed',
    publisherType: 'official',
    status: 'ready',
    enabled: true,
  };
}

describe('useTheme dynamic stylesheet swapping', () => {
  afterEach(() => {
    cleanup();
    for (const node of document.head.querySelectorAll('link[data-seed-active-theme], link[data-seed-active-theme-pending]')) {
      node.remove();
    }
    delete document.documentElement.dataset.themePack;
    delete document.documentElement.dataset.themeVariant;
  });

  it('swaps pending and active theme links without flicker and clears on reset', () => {
    matchMediaStub(false);
    const plugins = [makeThemePlugin('seed-plugin://gen-a/theme.css')];
    const bindings: SeedThemeBindings = {
      light: { pluginId: 'com.motusai.theme.warm-paper', themeId: 'warm-paper' },
      dark: null,
    };

    const { result, rerender } = renderHook(
      ({ b, p }: { b?: SeedThemeBindings; p?: SeedInstalledPlugin[] }) =>
        useTheme('light', { bindings: b, plugins: p }),
      { initialProps: { b: bindings, p: plugins } },
    );

    const pendingA = document.head.querySelector('link[data-seed-active-theme-pending]');
    expect(pendingA?.getAttribute('href')).toBe('seed-plugin://gen-a/theme.css');
    expect(document.head.querySelector('link[data-seed-active-theme]')).toBeNull();

    act(() => {
      pendingA?.dispatchEvent(new Event('load'));
    });

    const activeA = document.head.querySelector('link[data-seed-active-theme]');
    expect(activeA?.getAttribute('href')).toBe('seed-plugin://gen-a/theme.css');
    expect(document.documentElement.dataset.themePack).toBe('com.motusai.theme.warm-paper');
    expect(document.documentElement.dataset.themeVariant).toBe('warm-paper');
    const revAfterA = result.current.themeRevision;
    expect(revAfterA).toBeGreaterThan(0);

    // Simulate dev hot-reload with a new generation URL; old stylesheet stays mounted until new one loads
    rerender({ b: bindings, p: [makeThemePlugin('seed-plugin://gen-b/theme.css')] });
    const pendingB = document.head.querySelector('link[data-seed-active-theme-pending]');
    expect(pendingB?.getAttribute('href')).toBe('seed-plugin://gen-b/theme.css');
    expect(document.head.querySelector('link[data-seed-active-theme]')?.getAttribute('href')).toBe(
      'seed-plugin://gen-a/theme.css',
    );

    act(() => {
      pendingB?.dispatchEvent(new Event('load'));
    });

    const activeLinks = document.head.querySelectorAll('link[data-seed-active-theme]');
    expect(activeLinks).toHaveLength(1);
    expect(activeLinks[0]?.getAttribute('href')).toBe('seed-plugin://gen-b/theme.css');
    expect(result.current.themeRevision).toBeGreaterThan(revAfterA);

    // Resetting clears active stylesheet and dataset attributes
    rerender({ b: { light: null, dark: null }, p: plugins });
    expect(document.head.querySelector('link[data-seed-active-theme]')).toBeNull();
    expect(document.documentElement.dataset.themePack).toBeUndefined();
    expect(document.documentElement.dataset.themeVariant).toBeUndefined();
  });

  it('falls back cleanly and notifies caller when stylesheet fails to load', () => {
    matchMediaStub(false);
    const onLoadError = vi.fn();
    renderHook(() =>
      useTheme('light', {
        bindings: { light: { pluginId: 'com.motusai.theme.warm-paper', themeId: 'warm-paper' }, dark: null },
        plugins: [makeThemePlugin('seed-plugin://broken/theme.css')],
        onLoadError,
      }),
    );

    const pending = document.head.querySelector('link[data-seed-active-theme-pending]');
    act(() => {
      pending?.dispatchEvent(new Event('error'));
    });

    expect(onLoadError).toHaveBeenCalledWith('com.motusai.theme.warm-paper:warm-paper');
    expect(document.head.querySelector('link[data-seed-active-theme]')).toBeNull();
    expect(document.documentElement.dataset.themePack).toBeUndefined();
  });

  it('ignores workbench-scoped theme variants even if referenced in bindings', () => {
    matchMediaStub(false);
    const workbenchPlugin: SeedInstalledPlugin = {
      ...makeThemePlugin('seed-plugin://gen-wb/executive-glass.css'),
      id: 'com.motusai.theme.workbench-dashboards',
      themes: [
        {
          id: 'executive-glass',
          name: { en_US: 'Executive Glass', zh_Hans: '商务流光' },
          scope: 'workbench',
          modes: ['light', 'dark'],
          style: 'themes/executive-glass.css',
          styleUrl: 'seed-plugin://gen-wb/executive-glass.css',
        },
      ],
    };

    const { result } = renderHook(() =>
      useTheme('light', {
        bindings: {
          light: { pluginId: 'com.motusai.theme.workbench-dashboards', themeId: 'executive-glass' },
          dark: null,
        },
        plugins: [workbenchPlugin],
      }),
    );

    expect(result.current.activeTheme).toBeNull();
    expect(document.head.querySelector('link[data-seed-active-theme]')).toBeNull();
    expect(document.head.querySelector('link[data-seed-active-theme-pending]')).toBeNull();
    expect(document.documentElement.dataset.themePack).toBeUndefined();
  });

  it('does not bump themeRevision or recompute styles when snapshot rerenders with unchanged theme binding', () => {
    matchMediaStub(false);
    const bindingsA: SeedThemeBindings = {
      light: { pluginId: 'com.motusai.theme.warm-paper', themeId: 'warm-paper' },
      dark: null,
    };
    const { result, rerender } = renderHook(
      ({ b, p }: { b?: SeedThemeBindings; p?: SeedInstalledPlugin[] }) =>
        useTheme('light', { bindings: b, plugins: p }),
      { initialProps: { b: bindingsA, p: [makeThemePlugin('seed-plugin://stable/theme.css')] } },
    );

    const pending = document.head.querySelector('link[data-seed-active-theme-pending]');
    act(() => {
      pending?.dispatchEvent(new Event('load'));
    });

    const revAfterLoad = result.current.themeRevision;
    const styleSpy = vi.spyOn(window, 'getComputedStyle');

    // Simulate repeated snapshot.changed broadcasts with fresh bindings/plugins object references
    for (let i = 0; i < 10; i++) {
      rerender({
        b: { light: { pluginId: 'com.motusai.theme.warm-paper', themeId: 'warm-paper' }, dark: null },
        p: [makeThemePlugin('seed-plugin://stable/theme.css')],
      });
    }

    expect(result.current.themeRevision).toBe(revAfterLoad);
    expect(styleSpy).not.toHaveBeenCalled();
    styleSpy.mockRestore();
  });
});

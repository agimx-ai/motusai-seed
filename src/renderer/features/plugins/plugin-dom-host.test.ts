// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Plugin, PluginSettingTab } from '@motus-ai/seed-sdk';
import type { PluginViewEvent } from '../../../shared/plugin-view';
import { mountPluginDom, retainPluginDom } from './plugin-dom-host';
import { pluginSidebar } from './plugin-sidebar';

const state = vi.hoisted(() => ({ load: vi.fn(), unload: vi.fn(), display: vi.fn(), hide: vi.fn(), copy: vi.fn(), navigation: vi.fn() }));
vi.mock('../../../shared/plugin-bundle', async (original) => {
  const actual = await original<typeof import('../../../shared/plugin-bundle')>();
  return { ...actual, loadPluginBundle: async () => ({ seedPluginBundleVersion: 2, loadView: () => TestPlugin }) };
});
class TestTab extends PluginSettingTab {
  async display() {
    await state.display();
    state.copy.mockImplementation(() => this.app.clipboard?.writeText('Plugin-owned clipboard text'));
    this.containerEl.textContent = 'Plugin-owned content';
    this.containerEl.dataset.installationId = this.app.installationId;
    const navigation = this.app.navigation!.create({ signal: this.signal, onNavigate: vi.fn() });
    navigation.setPath([{ id: 'detail', label: 'Detail' }]);
    this.register(navigation.dispose);
    state.navigation(navigation);
    this.register(state.hide);
  }
}
class TestPlugin extends Plugin {
  onload() {
    state.load();
    this.register(state.unload);
    this.addSettingTab(new TestTab(this.app, this));
    this.addNavigationItem({ id: 'home', title: 'Test home', view: 'home', parent: { host: 'activity' } });
  }
}
const listeners = new Set<(event: PluginViewEvent) => void>();
const releases: Array<() => void> = [];
let token = '';
function fixture(id: string, styleUrl?: string) {
  const container = document.createElement('section');
  document.body.append(container);
  const configuration = {
    installationId: 'installation-' + id,
    generation: id,
    entryUrl: 'seed-plugin://' + id + '/main.js',
    manifest: { id, name: 'Test', version: '1.0.0', minAppVersion: '0.2.15', author: 'Test', description: 'Test' },
    locale: 'en-US',
    theme: 'light' as const,
    ...(styleUrl ? { styleUrl } : {}),
  };
  window.motusSeed = {
    mountPluginView: vi.fn(async (input) => {
      token = input.token;
      return structuredClone(configuration);
    }),
    unmountPluginView: vi.fn(async () => {}),
    sendPluginViewMessage: vi.fn(async () => {}),
    onPluginViewEvent: (listener: (event: PluginViewEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  } as any;
  window.motusWindow = { getPathForFile: vi.fn(), copyText: vi.fn(async () => {}) } as any;
  const error = vi.fn();
  const loading = vi.fn();
  const navigation = vi.fn();
  return {
    container,
    error,
    loading,
    configuration,
    navigation,
    show: () => {
      const release = mountPluginDom(id, container, error, loading, navigation);
      releases.push(release);
      return release;
    },
  };
}
afterEach(async () => {
  for (const listener of [...listeners]) listener({ token, type: 'stop' });
  releases.splice(0).forEach((release) => release());
  await vi.waitFor(() => expect(listeners.size).toBe(0));
  await vi.waitFor(() => expect(state.unload).toHaveBeenCalledTimes(state.load.mock.calls.length));
  document.body.replaceChildren();
  vi.clearAllMocks();
});
describe('trusted frontend DOM mounting', () => {
  it('registers entries before opening a page, reuses the frontend, and withdraws them on disposal', async () => {
    const { container, show } = fixture('com.example.background');
    const release = retainPluginDom('com.example.background', (error) => { throw error; });
    releases.push(release);
    await vi.waitFor(() => expect(pluginSidebar.snapshot().some((entry) => entry.pluginId === 'com.example.background')).toBe(true));
    expect(state.load).toHaveBeenCalledOnce();
    expect(state.display).not.toHaveBeenCalled();
    expect(container.children).toHaveLength(0);
    expect(window.motusSeed.mountPluginView).toHaveBeenCalledWith({ pluginId: 'com.example.background', token: expect.any(String), background: true });
    const hide = show();
    await vi.waitFor(() => expect(state.display).toHaveBeenCalledOnce());
    expect(state.load).toHaveBeenCalledOnce();
    hide();
    await vi.waitFor(() => expect(state.hide).toHaveBeenCalledOnce());
    expect(pluginSidebar.snapshot().some((entry) => entry.pluginId === 'com.example.background')).toBe(true);
    release();
    await vi.waitFor(() => expect(pluginSidebar.snapshot().some((entry) => entry.pluginId === 'com.example.background')).toBe(false));
  });
  it('publishes only the visible lease navigation and fences hidden and reloaded generations', async () => {
    const { show, navigation, configuration } = fixture('com.example.navigation');
    const hide = show();
    await vi.waitFor(() => expect(navigation.mock.lastCall?.[0]?.path[0]?.id).toBe('detail'));
    expect(navigation.mock.lastCall?.[0]?.pluginId).toBe('com.example.navigation');
    const first = state.navigation.mock.lastCall![0];
    hide();
    expect(navigation).toHaveBeenLastCalledWith(undefined);
    await vi.waitFor(() => expect(state.hide).toHaveBeenCalledOnce());
    expect(() => first.setPath([])).toThrow('no longer active');
    show();
    await vi.waitFor(() => expect(state.navigation).toHaveBeenCalledTimes(2));
    const second = state.navigation.mock.lastCall![0];
    configuration.generation = 'reloaded-navigation';
    for (const listener of [...listeners]) listener({ token, type: 'stop' });
    expect(navigation).toHaveBeenLastCalledWith(undefined);
    await vi.waitFor(() => expect(state.navigation).toHaveBeenCalledTimes(3));
    const current = navigation.mock.lastCall![0];
    expect(() => second.setPath([])).toThrow('no longer active');
    second.dispose();
    expect(navigation.mock.lastCall![0]).toBe(current);
  });
  it('keeps loading until the plugin has finished displaying its initial content', async () => {
    const { container, loading, show } = fixture('com.example.loading');
    let finish!: () => void;
    state.display.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    show();
    expect(loading).toHaveBeenLastCalledWith(true);
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(loading).not.toHaveBeenCalledWith(false);
    finish();
    await vi.waitFor(() => expect(loading).toHaveBeenLastCalledWith(false));
    expect(container.textContent).toContain('Plugin-owned content');
  });

  it('ends loading on a real mount failure instead of spinning indefinitely', async () => {
    const { error, loading, show } = fixture('com.example.failed');
    const failure = new Error('Backend activation failed');
    vi.mocked(window.motusSeed.mountPluginView).mockRejectedValueOnce(failure);
    show();
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith(failure));
    expect(loading.mock.calls.map(([value]) => value)).toEqual([true, false]);
  });

  it('reports a page failure without unloading the frontend and allows reopening', async () => {
    const { container, error, loading, show } = fixture('com.example.page-failure');
    const failure = new Error('Page failed to open');
    state.display.mockRejectedValueOnce(failure);
    const hide = show();
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith(failure));
    expect(loading).toHaveBeenLastCalledWith(false);
    expect(container.children).toHaveLength(0);
    expect(state.unload).not.toHaveBeenCalled();
    const firstToken = token;
    hide();
    show();
    await vi.waitFor(() => expect(container.textContent).toContain('Plugin-owned content'));
    expect(token).toBe(firstToken);
    expect(state.load).toHaveBeenCalledOnce();
  });

  it('provides generic write-only clipboard access and fences it after runtime withdrawal', async () => {
    const { container, show } = fixture('com.example.clipboard');
    show();
    await vi.waitFor(() => expect(container.textContent).toContain('Plugin-owned content'));
    await state.copy();
    expect(window.motusWindow.copyText).toHaveBeenCalledExactlyOnceWith('Plugin-owned clipboard text');
    for (const listener of listeners) listener({ token, type: 'stop' });
    await expect(state.copy()).rejects.toThrow('Plugin DOM runtime stopped');
    expect(window.motusWindow.copyText).toHaveBeenCalledTimes(1);
  });
  it('mounts into the real document with natural height and no frame, observer or wheel forwarding', async () => {
    const { container, error, show } = fixture('com.example.dom');
    show();
    await vi.waitFor(() => expect(container.textContent).toContain('Plugin-owned content'));
    expect(error).not.toHaveBeenCalled();
    expect(container.querySelector('[data-plugin-view-owner]')?.ownerDocument).toBe(document);
    expect(container.querySelector('[data-installation-id]')?.getAttribute('data-installation-id')).toBe('installation-com.example.dom');
    expect(container.querySelector('iframe, webview')).toBeNull();
    expect(container.style.height).toBe('');
    expect(window.motusSeed.mountPluginView).toHaveBeenCalledWith({
      pluginId: 'com.example.dom',
      token: expect.any(String),
    });
    expect(window.motusSeed.sendPluginViewMessage).not.toHaveBeenCalled();
  });
  it('hides the view without unloading its controller and reuses it on return', async () => {
    const { container, show } = fixture('com.example.navigation');
    const hide = show();
    await vi.waitFor(() => expect(state.display).toHaveBeenCalledTimes(1));
    hide();
    await vi.waitFor(() => expect(state.hide).toHaveBeenCalledTimes(1));
    expect(container.children).toHaveLength(0);
    expect(state.unload).not.toHaveBeenCalled();
    show();
    await vi.waitFor(() => expect(state.display).toHaveBeenCalledTimes(2));
    expect(state.load).toHaveBeenCalledTimes(1);
  });
  it('fences stale async mounting after navigation and does not reinsert detached content', async () => {
    const { container, error, loading, show } = fixture('com.example.race');
    let finish!: (value: unknown) => void;
    const mounted = (window.motusSeed.mountPluginView as any).getMockImplementation();
    (window.motusSeed.mountPluginView as any).mockImplementationOnce(
      (input: any) =>
        new Promise((resolve) => {
          token = input.token;
          finish = async () => resolve(await mounted(input));
        }),
    );
    const hide = show();
    hide();
    finish(undefined);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(container.children).toHaveLength(0);
    expect(state.display).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(loading).not.toHaveBeenCalledWith(false);
    show();
    await vi.waitFor(() => expect(state.display).toHaveBeenCalledTimes(1));
  });
  it('replaces withdrawn stylesheet loading immediately without waiting for the old timeout', async () => {
    const { container, configuration, error, loading, show } = fixture('com.example.styles', 'seed-plugin://styles/styles.css');
    show();
    await vi.waitFor(() =>
      expect(document.querySelector('link[href="seed-plugin://styles/styles.css"]')).not.toBeNull(),
    );
    configuration.generation = 'new-styles';
    configuration.styleUrl = 'seed-plugin://new-styles/styles.css';
    for (const listener of [...listeners]) listener({ token, type: 'stop' });
    await vi.waitFor(() => expect(document.querySelector('link[href="seed-plugin://new-styles/styles.css"]')).not.toBeNull());
    expect(loading).not.toHaveBeenCalledWith(false);
    document.querySelector('link[href="seed-plugin://new-styles/styles.css"]')!.dispatchEvent(new Event('load'));
    await vi.waitFor(() => expect(container.textContent).toContain('Plugin-owned content'));
    expect(error).not.toHaveBeenCalled();
    expect(document.querySelector('link[href="seed-plugin://styles/styles.css"]')).toBeNull();
    expect(state.load).toHaveBeenCalledOnce();
    expect(loading).toHaveBeenLastCalledWith(false);
  });

  it('remounts an open page after update without navigation or a changed React revision', async () => {
    const { container, configuration, error, loading, show } = fixture('com.example.visible-update');
    show();
    await vi.waitFor(() => expect(state.display).toHaveBeenCalledOnce());
    const previousToken = token;
    configuration.generation = 'updated-generation';
    configuration.entryUrl = 'seed-plugin://updated-generation/main.js';
    for (const listener of [...listeners]) listener({ token: previousToken, type: 'stop' });
    expect(loading).toHaveBeenLastCalledWith(true);
    await vi.waitFor(() => expect(state.display).toHaveBeenCalledTimes(2));
    expect(container.textContent).toContain('Plugin-owned content');
    expect(token).not.toBe(previousToken);
    expect(state.unload).toHaveBeenCalledOnce();
    expect(error).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(loading).toHaveBeenLastCalledWith(false));
  });

  it('keeps the visible page mounted when the snapshot replaces its background frontend', async () => {
    const id = 'com.example.snapshot-reload';
    const { configuration, container, error, loading, show } = fixture(id);
    const release = retainPluginDom(id, error);
    releases.push(release);
    show();
    await vi.waitFor(() => expect(loading).toHaveBeenLastCalledWith(false));

    configuration.generation = 'replacement';
    for (const listener of [...listeners]) listener({ token, type: 'stop' });
    await vi.waitFor(() => expect(state.display).toHaveBeenCalledTimes(2));
    release();
    releases.push(retainPluginDom(id, error));

    await vi.waitFor(() => expect(container.textContent).toContain('Plugin-owned content'));
    expect(loading).toHaveBeenLastCalledWith(false);
    expect(error).not.toHaveBeenCalled();
  });

  it('replaces a withdrawn hidden generation without requiring a manual reopen', async () => {
    const { container, error, configuration, show } = fixture('com.example.reload');
    const hide = show();
    await vi.waitFor(() => expect(state.display).toHaveBeenCalledTimes(1));
    hide();
    await vi.waitFor(() => expect(state.hide).toHaveBeenCalledTimes(1));
    configuration.generation = 'new-generation';
    configuration.entryUrl = 'seed-plugin://new-generation/main.js';
    show();
    await vi.waitFor(() => expect(state.load).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(container.textContent).toContain('Plugin-owned content'));
    expect(state.unload).toHaveBeenCalledTimes(1);
    expect(error).not.toHaveBeenCalled();
  });

  it('stops a background plugin without reconnecting on removal, while reconnecting on replacement', async () => {
    const id = 'com.example.org-switch';
    const { configuration, error } = fixture(id);
    const release = retainPluginDom(id, error);
    releases.push(release);
    await vi.waitFor(() => expect(pluginSidebar.snapshot().some((entry) => entry.pluginId === id)).toBe(true));
    expect(window.motusSeed.mountPluginView).toHaveBeenCalledTimes(1);

    configuration.generation = 'replacement';
    for (const listener of [...listeners]) listener({ token, type: 'stop', reason: 'replaced' });
    await vi.waitFor(() => expect(window.motusSeed.mountPluginView).toHaveBeenCalledTimes(2));
    expect(pluginSidebar.snapshot().some((entry) => entry.pluginId === id)).toBe(true);

    for (const listener of [...listeners]) listener({ token, type: 'stop', reason: 'removed' });
    await vi.waitFor(() => expect(pluginSidebar.snapshot().some((entry) => entry.pluginId === id)).toBe(false));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(window.motusSeed.mountPluginView).toHaveBeenCalledTimes(2);
    expect(error).not.toHaveBeenCalled();
  });
});

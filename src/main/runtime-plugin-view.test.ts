import { describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({
  app: { getPreferredSystemLanguages: () => ['en-US'], getLocale: () => 'en-US' },
  BrowserWindow: class {},
  powerSaveBlocker: {},
  shell: {},
  ipcMain: {},
  session: {},
}));
vi.mock('./app/updater', () => ({ SeedUpdater: class {} }));
import { SeedRuntime } from './runtime';

function fixture() {
  const plugin = { package_id: 'com.example.generic', api_version: 2, publisher_type: 'official' };
  const configuration = { generation: 'generation', entryUrl: 'seed-plugin://generation/main.js' };
  const host = {
    plugin,
    active: true,
    mount: vi.fn(() => configuration),
    unmount: vi.fn(),
    destroy: vi.fn(async () => {}),
    owns: vi.fn((_owner: unknown, _token: string) => true),
    receive: vi.fn(async () => {}),
  };
  const owner = { isDestroyed: () => false, webContents: { send: vi.fn() } };
  const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
    pluginReloadWork: Promise.resolve(),
    pluginServicesReady: Promise.resolve(),
    runtimePlugins: [plugin],
    installedPlugins: [],
    pluginManagedEntitlements: new Map(),
    pluginIsAuthorized: () => true,
    ensurePluginView: vi.fn(() => host),
    pluginViewHosts: new Map([[plugin.package_id, host]]),
    pluginViewMounts: new Map(),
    pluginViewPreparations: new Map(),
    pluginUninstallOperations: new Set(),
  });
  const input = { pluginId: plugin.package_id, token: 'mount-one' };
  return { runtime, host, owner, plugin, input, configuration };
}
describe('product page DOM mounting', () => {
  it('prepares unrelated plugins without aborting a foreground page or granting visible mounting', async () => {
    const { runtime, host, owner, input } = fixture();
    const page = await runtime.mountPluginView(owner, input);
    const foreground = runtime.pluginViewMounts.get(owner);
    const plugin = { package_id: 'com.example.other', api_version: 2, publisher_type: 'official' };
    runtime.runtimePlugins.push(plugin);
    expect(await runtime.mountPluginView(owner, { pluginId: plugin.package_id, token: 'background', background: true })).toBe(page);
    expect(host.mount).toHaveBeenLastCalledWith(owner, 'background', false);
    expect(host.unmount).not.toHaveBeenCalled();
    expect(foreground.controller.signal.aborted).toBe(false);
    expect(runtime.pluginViewMounts.get(owner)).toBe(foreground);
    expect(runtime.pluginViewPreparations.size).toBe(0);
  });
  it('cancels a pending background preparation and checks authorization after service startup', async () => {
    const { runtime, host, owner, input } = fixture();
    let finish!: () => void;
    runtime.pluginServicesReady = new Promise<void>((resolve) => { finish = resolve; });
    const pending = runtime.mountPluginView(owner, { ...input, background: true });
    await runtime.unmountPluginView(owner, input.token, true);
    await expect(pending).resolves.toBeNull();
    expect(runtime.pluginViewPreparations.size).toBe(0);
    expect(host.mount).not.toHaveBeenCalled();
    runtime.pluginIsAuthorized = () => false;
    finish();
    await expect(runtime.mountPluginView(owner, { ...input, background: true })).rejects.toThrow('unavailable');
  });
  it('withdraws stale foreground and background retries while a plugin is uninstalling', async () => {
    const { runtime, host, owner, input } = fixture();
    runtime.pluginUninstallOperations.add(input.pluginId);
    await expect(runtime.mountPluginView(owner, input)).resolves.toBeNull();
    await expect(
      runtime.mountPluginView(owner, { ...input, token: 'background', background: true }),
    ).resolves.toBeNull();
    expect(host.mount).not.toHaveBeenCalled();
    expect(runtime.pluginViewMounts.size).toBe(0);
    expect(runtime.pluginViewPreparations.size).toBe(0);
  });
  it('preserves on-demand mounting without allowing community plugins to start in the background', async () => {
    const { runtime, host, owner, input, plugin, configuration } = fixture();
    plugin.publisher_type = 'community';
    await expect(runtime.mountPluginView(owner, { ...input, background: true })).rejects.toThrow('background loading');
    expect(host.mount).not.toHaveBeenCalled();
    await expect(runtime.mountPluginView(owner, input)).resolves.toBe(configuration);
  });
  it('keeps background registrations when hiding a page and releases only the matching frontend', async () => {
    const { runtime, host, owner, input } = fixture();
    host.owns.mockImplementation((_owner, token) => token === input.token);
    let finish!: () => void;
    runtime.pluginServicesReady = new Promise<void>((resolve) => { finish = resolve; });
    const background = runtime.mountPluginView(owner, { ...input, background: true });
    const foreground = runtime.mountPluginView(owner, input);
    runtime.unmountPluginView(owner, input.token);
    finish();
    await expect(foreground).resolves.toBeNull();
    await expect(background).resolves.not.toBeNull();
    runtime.unmountPluginView(owner, 'stale-token', true);
    expect(host.destroy).not.toHaveBeenCalled();
    await runtime.unmountPluginView(owner, input.token, true);
    expect(host.destroy).toHaveBeenCalledOnce();
    expect(runtime.pluginViewHosts.size).toBe(0);
  });
  it.each(['ready', 'cancelled', 'withdrawn'])(
    'queues calls during service restart and fences %s requests before dispatch', async (outcome) => {
      const { runtime, owner, plugin, input } = fixture();
      Object.assign(plugin, {
        sdk_manifest: { id: plugin.package_id, name: 'Generic', version: '1.0.0',
          author: 'Example', minAppVersion: '0.2.15', description: 'Fixture' },
        resources: ['main.js'], runtime_kind: 'native-host', has_service: true,
      });
      Object.assign(owner.webContents, { session: { protocol: { handle: vi.fn() } } });
      runtime.store = { themePreference: () => 'light', languagePreference: () => 'en-US' };
      runtime.nativeHost = { call: vi.fn(async () => 'ready'), cancel: vi.fn() };
      runtime.pluginViewHosts.clear();
      delete runtime.ensurePluginView;
      await runtime.mountPluginView(owner, input);
      const broker = runtime.pluginViewHosts.get(plugin.package_id);
      const controller = new AbortController();
      let finish!: () => void;
      runtime.pluginServicesReady = new Promise<void>((resolve) => { finish = resolve; });
      try {
        const pending = Reflect.get(broker, 'services').call(plugin.package_id, 'save', { value: 1 }, controller.signal);
        await Promise.resolve();
        expect(runtime.nativeHost.call).not.toHaveBeenCalled();
        if (outcome === 'cancelled') controller.abort(new Error('Cancelled'));
        if (outcome === 'withdrawn') await broker.destroy();
        finish();
        if (outcome === 'ready') {
          await expect(pending).resolves.toBe('ready');
          expect(runtime.nativeHost.call).toHaveBeenCalledExactlyOnceWith(plugin.package_id,
            { type: 'service-call', method: 'save', arguments: { value: 1 } }, expect.any(String));
        } else {
          await expect(pending).rejects.toThrow(outcome === 'cancelled' ? 'Cancelled' : 'no longer active');
          expect(runtime.nativeHost.call).not.toHaveBeenCalled();
        }
      } finally {
        finish();
        await broker.destroy();
      }
    },
  );

  it('creates a broker only when opened and reuses it without starting backend work', async () => {
    const { runtime, owner, plugin, input } = fixture();
    Object.assign(plugin, {
      sdk_manifest: {
        id: plugin.package_id,
        name: 'Generic',
        version: '1.0.0',
        author: 'Example',
        minAppVersion: '0.2.15',
        description: 'Fixture',
      },
      resources: ['main.js'],
      runtime_kind: 'native-host',
      has_service: true,
    });
    Object.assign(owner.webContents, { session: { protocol: { handle: vi.fn() } } });
    runtime.stopping = false;
    runtime.store = { themePreference: () => 'light', languagePreference: () => 'en-US' };
    runtime.nativeHost = { start: vi.fn(), call: vi.fn() };
    runtime.pluginViewHosts.clear();
    delete runtime.ensurePluginView;
    expect(runtime.pluginViewHosts.size).toBe(0);
    const first = await runtime.mountPluginView(owner, input);
    const broker = runtime.pluginViewHosts.get(plugin.package_id);
    try {
      const second = await runtime.mountPluginView(owner, { ...input, token: 'mount-two' });
      expect(runtime.pluginViewHosts.size).toBe(1);
      expect(runtime.pluginViewHosts.get(plugin.package_id)).toBe(broker);
      expect(first.generation).toBe(second.generation);
      expect(runtime.nativeHost.start).not.toHaveBeenCalled();
      expect(runtime.nativeHost.call).not.toHaveBeenCalled();
    } finally {
      await broker.destroy();
    }
  });
  it('returns a module descriptor without starting a rendering process', async () => {
    const { runtime, host, owner, input, configuration } = fixture();
    expect(await runtime.mountPluginView(owner, input)).toEqual(configuration);
    expect(host.mount).toHaveBeenCalledExactlyOnceWith(owner, input.token);
  });
  it('keeps current mounts intact when an older page sends a stale unmount token', async () => {
    const { runtime, host, owner, input } = fixture();
    await runtime.mountPluginView(owner, input);
    await runtime.mountPluginView(owner, { ...input, token: 'mount-two' });
    expect(host.mount).toHaveBeenCalledTimes(2);
    runtime.unmountPluginView(owner, 'mount-one');
    expect(host.unmount).not.toHaveBeenCalled();
    runtime.unmountPluginView(owner, 'mount-two');
    expect(host.unmount).toHaveBeenCalledTimes(1);
  });
  it('waits for source replacement and backend configuration before opening the current page', async () => {
    const { runtime, host, owner, input } = fixture();
    let finishReload!: () => void;
    let finishServices!: () => void;
    runtime.pluginReloadWork = new Promise<void>((resolve) => { finishReload = resolve; });
    runtime.pluginServicesReady = new Promise<void>((resolve) => { finishServices = resolve; });
    const pending = runtime.mountPluginView(owner, input);
    await Promise.resolve();
    expect(host.mount).not.toHaveBeenCalled();
    finishReload();
    await Promise.resolve();
    expect(host.mount).not.toHaveBeenCalled();
    finishServices();
    await pending;
    expect(host.mount).toHaveBeenCalledTimes(1);
  });

  it('does not mount a page that was closed while its backend was starting', async () => {
    const { runtime, host, owner, input } = fixture();
    let finish!: () => void;
    runtime.pluginServicesReady = new Promise<void>((resolve) => { finish = resolve; });
    const pending = runtime.mountPluginView(owner, input);
    runtime.unmountPluginView(owner, input.token);
    await expect(pending).resolves.toBeNull();
    finish();
    expect(host.mount).not.toHaveBeenCalled();
    expect(runtime.pluginViewMounts.size).toBe(0);
  });

  it('cancels superseded page requests immediately and keeps the latest owner waiting for activation', async () => {
    const { runtime, host, owner, input, configuration } = fixture();
    let finish!: () => void;
    runtime.pluginServicesReady = new Promise<void>((resolve) => { finish = resolve; });
    const first = runtime.mountPluginView(owner, input);
    const second = runtime.mountPluginView(owner, { ...input, token: 'mount-two' });
    await expect(first).resolves.toBeNull();
    expect(host.mount).not.toHaveBeenCalled();
    finish();
    await expect(second).resolves.toEqual(configuration);
    expect(host.mount).toHaveBeenCalledExactlyOnceWith(owner, 'mount-two');
  });

  it('reports real activation failures only to the page that still owns the mount', async () => {
    const { runtime, host, owner, input } = fixture();
    let fail!: (error: Error) => void;
    runtime.pluginServicesReady = new Promise<void>((_resolve, reject) => { fail = reject; });
    const first = runtime.mountPluginView(owner, input);
    const second = runtime.mountPluginView(owner, { ...input, token: 'mount-two' });
    await expect(first).resolves.toBeNull();
    const rejected = expect(second).rejects.toThrow('Activation failed');
    fail(new Error('Activation failed'));
    await rejected;
    expect(host.mount).not.toHaveBeenCalled();
    expect(runtime.pluginViewMounts.size).toBe(0);
  });

  it('follows a newer backend generation when builds overlap', async () => {
    const { runtime, host, owner, input } = fixture();
    let first!: () => void;
    let second!: () => void;
    runtime.pluginServicesReady = new Promise<void>((resolve) => { first = resolve; });
    const pending = runtime.mountPluginView(owner, input);
    await Promise.resolve();
    runtime.pluginServicesReady = new Promise<void>((resolve) => { second = resolve; });
    first();
    await Promise.resolve();
    await Promise.resolve();
    expect(host.mount).not.toHaveBeenCalled();
    second();
    await pending;
    expect(host.mount).toHaveBeenCalledTimes(1);
  });

  it('dispatches RPC only through an authorized current token owner', async () => {
    const { runtime, host, owner } = fixture();
    const message = { generation: 'generation', type: 'cancel', id: '1' };
    await runtime.sendPluginViewMessage(owner, 'token', message);
    expect(host.receive).toHaveBeenCalledExactlyOnceWith(owner, 'token', message);
    host.owns.mockReturnValue(false);
    await expect(runtime.sendPluginViewMessage(owner, 'stale', message)).rejects.toThrow('unavailable');
    host.owns.mockReturnValue(true);
    runtime.pluginIsAuthorized = () => false;
    await expect(runtime.sendPluginViewMessage(owner, 'token', message)).rejects.toThrow('unavailable');
  });
});

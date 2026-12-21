import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getVersion: () => '9.8.7' },
  BrowserWindow: class {},
  powerSaveBlocker: {},
  shell: {},
  ipcMain: {},
  session: {},
}));
vi.mock('./app/updater', () => ({ SeedUpdater: class {} }));
import { SeedRuntime } from './runtime';
import { PluginCapabilityCatalog } from './plugins/plugin-capability-catalog';
import { LEGACY_AGENT_HARNESS_PLUGIN_ID } from '../shared/agent-runtime';
import { LEGACY_RECORDING_PLUGIN_ID } from '../shared/builtin-capabilities';

function relayRuntime(creditBilling: Record<string, unknown>, permissions = ['cloud.relay']) {
  const plugin = {
    package_id: 'com.example.plugin',
    version: '1.0.0',
    api_version: 2 as const,
    has_service: true,
    permissions,
    capabilities: [],
    consumes: [],
    resources: [],
    sidecars: [],
    runtime_kind: 'native-host' as const,
    publisher_type: 'official' as const,
    root_path: '/plugin',
    entry_path: '/plugin/main.js',
    sdk_manifest: {
      id: 'com.example.plugin',
      name: 'Probe',
      description: 'Probe',
      author: 'Example',
      version: '1.0.0',
      minAppVersion: '0.2.15',
    },
  };
  const catalog = new PluginCapabilityCatalog();
  catalog.publish(plugin, [
    {
      id: 'hosted_models',
      version: 1,
      methods: [
        {
          name: 'complete',
          risk: 'read',
          annotations: {
            'billing.settlement': 'cloud_relay',
            'billing.relay_template': 'model_chat',
            'billing.product': 'model.generate',
          },
        },
      ],
    },
  ]);
  return Object.assign(Object.create(SeedRuntime.prototype), {
    pluginCapabilityCatalog: catalog,
    runtimePlugins: [plugin],
    creditBilling,
  });
}

describe('Runtime Cloud relay', () => {
  it.each([
    { installed: [], catalog: [], version: '9.8.7', refresh: true },
    { installed: [{ id: LEGACY_AGENT_HARNESS_PLUGIN_ID, version: '0.3.16' }], catalog: [], version: '0.3.16', refresh: false },
    { installed: [], catalog: [{ id: LEGACY_AGENT_HARNESS_PLUGIN_ID, latestVersion: '0.3.17' }], version: '0.3.17', refresh: false },
  ])('prepares built-in model billing with version $version (catalog refresh: $refresh)', async ({ installed, catalog, version, refresh }) => {
    const streamId = crypto.randomUUID();
    let catalogReady = !refresh;
    const prepare = vi.fn(async () => {
      expect(catalogReady).toBe(true);
      return { billable: true, call_id: crypto.randomUUID() };
    });
    const refreshPluginCatalog = vi.fn(async () => {
      await Promise.resolve();
      catalogReady = true;
    });
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      installedPlugins: installed,
      remotePluginCatalog: catalog,
      refreshPluginCatalog,
      billedRelayStreams: new Map(),
      creditBilling: {
        prepare,
        startRelayStream: vi.fn(async () => ({ stream_id: streamId })),
      },
    });
    await expect(Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(
      runtime, 'seed.cloud.relay.stream.start', { model_id: 'fixture-model', payload: { messages: [] } },
    )).resolves.toEqual({ stream_id: streamId });
    expect(prepare).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      plugin_id: LEGACY_AGENT_HARNESS_PLUGIN_ID,
      plugin_version: version,
      model_id: 'fixture-model',
    }));
    expect(refreshPluginCatalog).toHaveBeenCalledTimes(refresh ? 1 : 0);
    if (refresh) expect(refreshPluginCatalog).toHaveBeenCalledWith({ refreshEntitlements: false });
    expect(runtime.billedRelayStreams.get(streamId)).toBe(LEGACY_AGENT_HARNESS_PLUGIN_ID);
  });

  it('passes control messages without preparing an invoice and uses the installed plugin identity', async () => {
    const prepare = vi.fn();
    const relayControl = vi.fn(async () => ({ payload: 'fixture' }));
    const runtime = relayRuntime({ prepare, relayControl });
    const call = (capability: string) => Reflect.get(runtime, 'invokePluginBroker').call(
      runtime, 'com.example.plugin', 'seed.cloud.control',
      { plugin_version: 'caller-value', capability_id: capability, method: 'complete', payload: { example: true } },
    );
    await expect(call('hosted_models')).resolves.toEqual({ payload: 'fixture' });
    expect(relayControl).toHaveBeenCalledExactlyOnceWith({
      plugin_id: 'com.example.plugin', plugin_version: '1.0.0',
      capability_id: 'hosted_models', method: 'complete', payload: { example: true },
    });
    await expect(call('undeclared')).rejects.toMatchObject({ code: 'broker_permission_denied' });
    expect(prepare).not.toHaveBeenCalled();
  });

  it.each(['seed.cloud.relay', 'seed.cloud.relay.stream.start'])(
    'uses explicit billing identity without interpreting the %s payload',
    async (service) => {
      const prepare = vi.fn(async (_input: Record<string, unknown>) => ({
        billable: true,
        call_id: crypto.randomUUID(),
      }));
      const relay = vi.fn(async (_input: Record<string, unknown>) => ({ payload: {} }));
      const startRelayStream = vi.fn(async (_input: Record<string, unknown>) => ({ stream_id: crypto.randomUUID() }));
      const runtime = relayRuntime({ prepare, relay, startRelayStream, cancel: vi.fn() });
      runtime.billedRelayStreams = new Map();
      const invoke = (extra: Record<string, unknown>) =>
        Reflect.get(runtime, 'invokePluginBroker').call(runtime, 'com.example.plugin', service, {
          capability_id: 'hosted_models',
          method: 'complete',
          payload: { model: 'body-is-not-billing' },
          ...extra,
        });
      await invoke({ model_id: 'explicit-price-model' });
      expect(prepare.mock.calls[0][0]).toMatchObject({ model_id: 'explicit-price-model' });
      await invoke({});
      expect(prepare.mock.calls[1][0]).not.toHaveProperty('model_id');
      expect((service === 'seed.cloud.relay' ? relay : startRelayStream).mock.calls[0][0].payload).toEqual({
        model: 'body-is-not-billing',
      });
      await expect(invoke({ model_id: '' })).rejects.toThrow();
      expect(prepare).toHaveBeenCalledTimes(2);
    },
  );

  it('rejects undeclared Cloud relay permissions before forwarding', async () => {
    const relay = vi.fn();
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      pluginCapabilityCatalog: new PluginCapabilityCatalog(),
      runtimePlugins: [{ package_id: 'com.example.plugin', permissions: [], capabilities: [] }],
      creditBilling: { relay },
    });
    await expect(
      Reflect.get(runtime, 'invokePluginBroker').call(runtime, 'com.example.plugin', 'seed.cloud.relay', {
        capability_id: 'hosted_models',
        method: 'complete',
        payload: {},
      }),
    ).rejects.toMatchObject({ code: 'broker_permission_denied' });
    expect(relay).not.toHaveBeenCalled();
  });

  it.each(['seed.cloud.relay', 'seed.cloud.relay.stream.start'])(
    'does not impose a second 1 MiB limit on %s',
    async (service) => {
      const relay = vi.fn(async () => ({ payload: {} }));
      const startRelayStream = vi.fn(async () => ({ stream_id: 'c14cb3bb-cc6c-4009-b1d9-7ebae4b00694' }));
      const runtime = relayRuntime({ relay, startRelayStream });
      await Reflect.get(runtime, 'invokePluginBroker').call(runtime, 'com.example.plugin', service, {
        call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432',
        capability_id: 'hosted_models',
        method: 'complete',
        payload: { text: '内容'.repeat(200_000) },
      });
      expect(service === 'seed.cloud.relay' ? relay : startRelayStream).toHaveBeenCalledOnce();
    },
  );

  it('cancels an automatically prepared invocation if transport rejects an oversized request', async () => {
    const callId = 'a9505c1e-9f5d-4658-a3e1-594a8bab2432';
    const failure = Object.assign(new Error('Request exceeds transport limit'), {
      code: 'credit_relay_request_too_large',
    });
    const cancel = vi.fn(async () => undefined);
    const runtime = relayRuntime({
      prepare: vi.fn(async () => ({ billable: true, call_id: callId })),
      relay: vi.fn(async () => {
        throw failure;
      }),
      startRelayStream: vi.fn(),
      cancel,
    });
    await expect(
      Reflect.get(runtime, 'invokePluginBroker').call(runtime, 'com.example.plugin', 'seed.cloud.relay', {
        capability_id: 'hosted_models',
        method: 'complete',
        payload: { model: 'example/model' },
      }),
    ).rejects.toBe(failure);
    expect(cancel).toHaveBeenCalledExactlyOnceWith(callId);
  });

  it('accepts a code-registered relay at bootstrap and refuses missing or withdrawn registrations', async () => {
    const plugin = {
      package_id: 'com.example.plugin',
      api_version: 2,
      version: '1.0.0',
      permissions: ['cloud.relay'],
      capabilities: [],
    };
    const catalog = new PluginCapabilityCatalog(),
      relay = vi.fn(async () => ({ payload: {} }));
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      runtimePlugins: [plugin],
      pluginCapabilityCatalog: catalog,
      creditBilling: { relay },
      pluginEvents: { reconcile: vi.fn() },
    });
    const broker = (service: string, args: Record<string, unknown>) =>
      Reflect.get(runtime, 'invokePluginBroker').call(runtime, plugin.package_id, service, args);
    const request = {
      call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432',
      capability_id: 'hosted_models',
      method: 'complete',
      payload: {},
    };
    await expect(broker('seed.cloud.relay', request)).rejects.toThrow();
    await broker('seed.plugin-capabilities', {
      definitions: [
        {
          id: 'hosted_models',
          version: 1,
          exposure: 'local',
          methods: [
            {
              name: 'complete',
              risk: 'read',
              annotations: {
                'billing.settlement': 'cloud_relay',
                'billing.relay_template': 'model_chat',
                'billing.product': 'model.generate',
              },
            },
          ],
        },
      ],
    });
    await expect(broker('seed.cloud.relay', request)).resolves.toEqual({ payload: {} });
    expect(relay).toHaveBeenCalledOnce();
    catalog.remove(plugin.package_id);
    await expect(broker('seed.cloud.relay', request)).rejects.toThrow();
    expect(relay).toHaveBeenCalledOnce();
  });

  it('ignores local development recording plugin version and prefers published catalog version', async () => {
    const refreshPluginCatalog = vi.fn(async () => undefined);
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      retiredPluginPublishedVersions: new Map([[LEGACY_RECORDING_PLUGIN_ID, '0.3.10']]),
      installedPlugins: [{ id: LEGACY_RECORDING_PLUGIN_ID, version: '0.3.11-dev.1', source: 'development' }],
      remotePluginCatalog: [],
      refreshPluginCatalog,
    });
    await expect(
      Reflect.get(runtime, 'resolveWorkbenchVoicePluginVersion').call(runtime, 'unavailable'),
    ).resolves.toBe('0.3.10');
    expect(refreshPluginCatalog).not.toHaveBeenCalled();
  });

  it('falls back to app version when retired recording plugin is hidden from catalog', async () => {
    const refreshPluginCatalog = vi.fn(async () => undefined);
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      retiredPluginPublishedVersions: new Map(),
      installedPlugins: [{ id: LEGACY_RECORDING_PLUGIN_ID, version: '0.3.11', source: 'development' }],
      remotePluginCatalog: [],
      refreshPluginCatalog,
    });
    await expect(
      Reflect.get(runtime, 'resolveWorkbenchVoicePluginVersion').call(runtime, 'unavailable'),
    ).resolves.toBe('9.8.7');
    expect(refreshPluginCatalog).toHaveBeenCalledOnce();
  });

  it('base64-encodes plain UTF-8 Edge SSE chunks and avoids double-encoding base64 chunks', async () => {
    const streamId = crypto.randomUUID();
    const rawSse = 'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n';
    const preEncoded = Buffer.from('data: [DONE]\n\n', 'utf8').toString('base64');
    const invokePluginCapability = vi
      .fn()
      .mockResolvedValueOnce({ done: false, chunk: rawSse })
      .mockResolvedValueOnce({ done: false, chunk: preEncoded, encoding: 'base64' })
      .mockResolvedValueOnce({ done: true });
    const edgeRelayStreams = new Map([[streamId, 'com.motusai.seed.edge']]);
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      edgeRelayStreams,
      connector: { invokePluginCapability },
    });
    const invoke = () =>
      Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(runtime, 'seed.cloud.relay.stream.next', {
        stream_id: streamId,
      });

    await expect(invoke()).resolves.toEqual({
      done: false,
      chunk: Buffer.from(rawSse, 'utf8').toString('base64'),
    });
    await expect(invoke()).resolves.toEqual({
      done: false,
      chunk: preEncoded,
    });
    await expect(invoke()).resolves.toEqual({ done: true });
    expect(edgeRelayStreams.has(streamId)).toBe(false);
  });

  it('prefers retiredPluginPublishedVersions and skips development plugins for agent billing', async () => {
    const streamId = crypto.randomUUID();
    const prepare = vi.fn(async () => ({ billable: true, call_id: crypto.randomUUID() }));
    const refreshPluginCatalog = vi.fn(async () => undefined);
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      retiredPluginPublishedVersions: new Map([[LEGACY_AGENT_HARNESS_PLUGIN_ID, '0.3.20']]),
      installedPlugins: [{ id: LEGACY_AGENT_HARNESS_PLUGIN_ID, version: '0.3.99-dev.1', source: 'development' }],
      remotePluginCatalog: [{ id: LEGACY_AGENT_HARNESS_PLUGIN_ID, latestVersion: '0.3.19' }],
      refreshPluginCatalog,
      billedRelayStreams: new Map(),
      creditBilling: {
        prepare,
        startRelayStream: vi.fn(async () => ({ stream_id: streamId })),
      },
    });
    await expect(
      Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(runtime, 'seed.cloud.relay.stream.start', {
        model_id: 'fixture-model',
        payload: { messages: [] },
      }),
    ).resolves.toEqual({ stream_id: streamId });
    expect(prepare).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        plugin_id: LEGACY_AGENT_HARNESS_PLUGIN_ID,
        plugin_version: '0.3.20',
      }),
    );
    expect(refreshPluginCatalog).not.toHaveBeenCalled();
  });
});

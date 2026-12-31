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

  it('hard-isolates models and stream start to Edge when enterpriseCloudActive mode is enabled', async () => {
    const cloudModels = vi.fn(async () => [{ model_id: 'cloud-model', display_name: 'Cloud' }]);
    const prepare = vi.fn();
    const edgePlugin = {
      package_id: 'com.motusai.seed.edge',
      version: '1.0.0',
      api_version: 2 as const,
      has_service: true,
      permissions: [],
      capabilities: [],
      consumes: [],
      resources: [],
      sidecars: [],
      runtime_kind: 'native-host' as const,
      publisher_type: 'official' as const,
      root_path: '/edge',
      entry_path: '/edge/main.js',
      sdk_manifest: {
        id: 'com.motusai.seed.edge',
        name: 'Edge',
        description: 'Edge',
        author: 'MotusAI',
        version: '1.0.0',
        minAppVersion: '0.2.15',
      },
    };
    const catalog = new PluginCapabilityCatalog();
    catalog.publish(edgePlugin, [
      {
        id: 'workbench_cloud',
        version: 1,
        methods: [
          { name: 'list_org_models', risk: 'read' },
          { name: 'ai_stream_start', risk: 'read' },
        ],
      },
    ]);
    const invokePluginCapability = vi.fn(async () => ({
      models: [{ model_id: 'edge:deepseek-v3', display_name: 'Edge DeepSeek' }],
    }));
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      user: { id: 'u1' },
      pluginCapabilityCatalog: catalog,
      edgeModelProviders: new Map(),
      findEnterpriseConnectorPlugins: () => [edgePlugin],
      connector: { invokePluginCapability },
      creditBilling: { models: cloudModels, prepare },
      resolveActiveOrganization: () => ({ id: 'org-1', name: 'Agimx' }),
    });

    const models = (await Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(
      runtime,
      'seed.cloud.models',
      {},
    )) as Array<{ model_id: string }>;
    expect(cloudModels).not.toHaveBeenCalled();
    expect(models).toEqual([
      expect.objectContaining({
        model_id: 'edge:deepseek-v3',
        source: 'organization',
        billing_type: 'org_byok',
      }),
    ]);

    await expect(
      Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(runtime, 'seed.cloud.relay.stream.start', {
        model_id: 'cloud-model',
        payload: { messages: [] },
      }),
    ).rejects.toMatchObject({ code: 'enterprise_cloud_model_required' });
    expect(prepare).not.toHaveBeenCalled();
  });

  it('routes web.search/web.read and transcription through Edge and blocks other Cloud credits in Edge mode', async () => {
    const edgePlugin = {
      package_id: 'com.motusai.seed.edge',
      version: '1.0.0',
      api_version: 2 as const,
      has_service: true,
      permissions: [],
      capabilities: [],
      consumes: [],
      resources: [],
      sidecars: [],
      runtime_kind: 'native-host' as const,
      publisher_type: 'official' as const,
      root_path: '/edge',
      entry_path: '/edge/main.js',
      sdk_manifest: {
        id: 'com.motusai.seed.edge',
        name: 'Edge',
        description: 'Edge',
        author: 'MotusAI',
        version: '1.0.0',
        minAppVersion: '0.2.15',
      },
    };
    const webPlugin = {
      package_id: 'com.motusai.seed.web-search',
      version: '1.0.0',
      api_version: 2 as const,
      has_service: true,
      permissions: ['cloud.relay'],
      capabilities: [],
      consumes: [],
      resources: [],
      sidecars: [],
      runtime_kind: 'native-host' as const,
      publisher_type: 'official' as const,
      root_path: '/web',
      entry_path: '/web/main.js',
      sdk_manifest: {
        id: 'com.motusai.seed.web-search',
        name: 'Web Search',
        description: 'Web Search',
        author: 'MotusAI',
        version: '1.0.0',
        minAppVersion: '0.2.15',
      },
    };
    const travelPlugin = {
      ...webPlugin,
      package_id: 'com.motusai.seed.travel-search',
    };
    const catalog = new PluginCapabilityCatalog();
    catalog.publish(edgePlugin, [
      {
        id: 'workbench_cloud',
        version: 1,
        methods: [
          { name: 'ai_web_search', risk: 'read' },
          { name: 'ai_web_read', risk: 'read' },
          { name: 'ai_transcription_control', risk: 'read' },
          { name: 'ai_transcription_relay', risk: 'read' },
        ],
      },
    ]);
    catalog.publish(webPlugin, [
      {
        id: 'web_search',
        version: 1,
        methods: [
          {
            name: 'seed_search',
            risk: 'read',
            annotations: {
              'billing.settlement': 'cloud_relay',
              'billing.relay_template': 'firecrawl_search',
              'billing.product': 'web.search',
            },
          },
          {
            name: 'seed_read',
            risk: 'read',
            annotations: {
              'billing.settlement': 'cloud_relay',
              'billing.relay_template': 'firecrawl_scrape',
              'billing.product': 'web.read',
            },
          },
        ],
      },
    ]);
    catalog.publish(travelPlugin, [
      {
        id: 'travel_search',
        version: 1,
        methods: [
          {
            name: 'search',
            risk: 'read',
            annotations: {
              'billing.settlement': 'cloud_relay',
              'billing.relay_template': 'flyai_mcp',
              'billing.product': 'travel.search',
            },
          },
        ],
      },
    ]);
    const invokePluginCapability = vi.fn(async (_owner, req: { method: string }) => ({
      payload: { via: req.method },
    }));
    const cloudCredit = {
      prepare: vi.fn(),
      cancel: vi.fn(),
      relay: vi.fn(),
      relayControl: vi.fn(),
    };
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      user: { id: 'u1' },
      pluginCapabilityCatalog: catalog,
      runtimePlugins: [edgePlugin, webPlugin, travelPlugin],
      findEnterpriseConnectorPlugins: () => [edgePlugin],
      connector: { invokePluginCapability },
      creditBilling: cloudCredit,
    });

    const broker = (pkg: string, svc: string, args: Record<string, unknown>) =>
      Reflect.get(runtime, 'invokePluginBroker').call(runtime, pkg, svc, args);

    await expect(
      broker(webPlugin.package_id, 'seed.cloud.relay', {
        capability_id: 'web_search',
        method: 'seed_search',
        payload: { query: 'Seed' },
      }),
    ).resolves.toEqual({ payload: { via: 'ai_web_search' } });
    await expect(
      broker(webPlugin.package_id, 'seed.cloud.relay', {
        capability_id: 'web_search',
        method: 'seed_read',
        payload: { url: 'https://example.com' },
      }),
    ).resolves.toEqual({ payload: { via: 'ai_web_read' } });
    await expect(
      broker(travelPlugin.package_id, 'seed.cloud.relay', {
        capability_id: 'travel_search',
        method: 'search',
        payload: {},
      }),
    ).rejects.toMatchObject({ code: 'enterprise_cloud_credits_disabled' });
    await expect(
      broker(travelPlugin.package_id, 'seed.local.relay.prepare', {}),
    ).rejects.toMatchObject({ code: 'enterprise_cloud_credits_disabled' });

    const adapter = Reflect.get(runtime, 'createTranscriptionBillingAdapter').call(runtime) as typeof cloudCredit;
    await expect(
      adapter.relayControl({
        plugin_id: LEGACY_RECORDING_PLUGIN_ID,
        plugin_version: '1.0.0',
        capability_id: 'hosted_transcription',
        method: 'complete',
        payload: { action: 'ReportUsage', task_id: 't1', pcm_bytes: 3200 },
      }),
    ).resolves.toEqual({ payload: { via: 'ai_transcription_control' } });
    expect(invokePluginCapability).toHaveBeenCalledWith(
      'builtin.workbench',
      expect.objectContaining({
        capability: 'workbench_cloud',
        method: 'ai_transcription_control',
        provider_plugin_id: edgePlugin.package_id,
        arguments: { payload: { action: 'ReportUsage', task_id: 't1', pcm_bytes: 3200 } },
      }),
      ['builtin.workbench'],
    );
    await expect(
      adapter.relayControl({
        plugin_id: LEGACY_RECORDING_PLUGIN_ID,
        plugin_version: '1.0.0',
        capability_id: 'hosted_transcription',
        method: 'complete',
        payload: {
          action: 'CreateTask',
          type: 'realtime',
          operation: 'stop',
          body: { Input: { TaskId: 't1' } },
        },
      }),
    ).resolves.toEqual({ payload: { via: 'ai_transcription_control' } });
    const prepared = await adapter.prepare({
      invocation_id: crypto.randomUUID(),
      plugin_id: LEGACY_RECORDING_PLUGIN_ID,
      plugin_version: '1.0.0',
      capability_id: 'hosted_transcription',
      method: 'complete',
      arguments_sha256: 'a'.repeat(64),
    });
    expect(prepared.billable).toBe(true);
    if (!prepared.billable) throw new Error('expected billable');
    expect(prepared.call_id.startsWith('edge-')).toBe(true);
    await expect(
      adapter.relay({
        call_id: prepared.call_id,
        plugin_id: LEGACY_RECORDING_PLUGIN_ID,
        capability_id: 'hosted_transcription',
        method: 'complete',
        payload: { action: 'CreateTask' },
      }),
    ).resolves.toEqual({ payload: { via: 'ai_transcription_relay' } });
    expect(cloudCredit.prepare).not.toHaveBeenCalled();
    expect(cloudCredit.relay).not.toHaveBeenCalled();
    expect(cloudCredit.relayControl).not.toHaveBeenCalled();

    const refreshPluginCatalog = vi.fn();
    Object.assign(runtime, { refreshPluginCatalog });
    const voiceVersion = await Reflect.get(runtime, 'resolveWorkbenchVoicePluginVersion').call(
      runtime,
      'unavailable',
    );
    expect(typeof voiceVersion).toBe('string');
    expect(voiceVersion.length).toBeGreaterThan(0);
    expect(refreshPluginCatalog).not.toHaveBeenCalled();
  });

  it('routes Personal Agent speech synthesis through Edge in enterprise mode and through Cloud in personal mode', async () => {
    const streamUuid = '11111111-2222-4333-8444-555555555555';
    const edgePlugin = {
      package_id: 'com.motusai.seed.edge.org-1',
      api_version: 2,
      version: '0.1.12',
      permissions: [],
      capabilities: [],
      organization: { id: 'org-1', name: 'Org 1' },
    };
    const catalog = new PluginCapabilityCatalog();
    catalog.publish(edgePlugin as never, [
      {
        id: 'workbench_cloud',
        version: 1,
        methods: [
          { name: 'ai_speech_stream_start', risk: 'read' },
          { name: 'ai_stream_next', risk: 'read' },
          { name: 'ai_stream_close', risk: 'read' },
        ],
      },
    ]);
    const invokePluginCapability = vi.fn(async (_pkg: string, req: { method: string }) => {
      if (req.method === 'ai_speech_stream_start') return { stream_id: streamUuid };
      if (req.method === 'ai_stream_next') return { done: false, chunk: 'data: hi\n\n', encoding: 'utf8' };
      if (req.method === 'ai_stream_close') return { closed: true };
      return {};
    });
    const cloudCredit = {
      prepare: vi.fn(async () => ({ billable: true, call_id: 'cloud-call-1', state: 'prepared' })),
      cancel: vi.fn(async () => ({ state: 'released' })),
      startRelayStream: vi.fn(async () => ({ stream_id: 'cloud-stream-1' })),
      nextRelayStream: vi.fn(async () => ({ done: true as const })),
      closeRelayStream: vi.fn(async () => ({ closed: true })),
    };

    const edgeRuntime = Object.assign(Object.create(SeedRuntime.prototype), {
      user: { id: 'u1' },
      pluginCapabilityCatalog: catalog,
      runtimePlugins: [edgePlugin],
      edgeRelayStreams: new Map<string, string>(),
      pluginIsAuthorized: () => true,
      activeWorkbenchScopeId: () => 'org-1',
      findEnterpriseConnectorPlugins: () => [edgePlugin],
      connector: { invokePluginCapability },
      creditBilling: cloudCredit,
    });
    const edgeAdapter = Reflect.get(edgeRuntime, 'createSpeechBillingAdapter').call(edgeRuntime);
    const prepared = await edgeAdapter.prepare({
      invocation_id: crypto.randomUUID(),
      plugin_id: 'builtin.speech',
      plugin_version: '0.3.48',
      capability_id: 'speech',
      method: 'synthesize',
      arguments_sha256: 'a'.repeat(64),
    });
    expect(prepared.billable).toBe(true);
    expect(prepared.call_id.startsWith('edge-')).toBe(true);
    const opened = await edgeAdapter.startRelayStream({
      call_id: prepared.call_id,
      plugin_id: 'builtin.speech',
      capability_id: 'speech',
      method: 'synthesize',
      payload: { messages: [] },
    });
    expect(opened).toEqual({ stream_id: streamUuid });
    const chunk = await edgeAdapter.nextRelayStream('builtin.speech', streamUuid);
    expect(chunk).toEqual({
      done: false,
      chunk: Buffer.from('data: hi\n\n', 'utf8').toString('base64'),
    });
    await expect(edgeAdapter.closeRelayStream('builtin.speech', streamUuid)).resolves.toEqual({
      closed: true,
    });
    expect(cloudCredit.prepare).not.toHaveBeenCalled();
    expect(cloudCredit.startRelayStream).not.toHaveBeenCalled();
    expect(cloudCredit.nextRelayStream).not.toHaveBeenCalled();
    expect(cloudCredit.closeRelayStream).not.toHaveBeenCalled();

    // Missing Edge speech capability should throw enterprise_capability_unavailable, never fall back to Cloud
    const oldEdgeCatalog = new PluginCapabilityCatalog();
    oldEdgeCatalog.publish(edgePlugin as never, [
      { id: 'workbench_cloud', version: 1, methods: [{ name: 'list_workbenches', risk: 'read' }] },
    ]);
    const oldEdgeRuntime = Object.assign(Object.create(SeedRuntime.prototype), {
      user: { id: 'u1' },
      pluginCapabilityCatalog: oldEdgeCatalog,
      runtimePlugins: [edgePlugin],
      edgeRelayStreams: new Map<string, string>(),
      findEnterpriseConnectorPlugins: () => [edgePlugin],
      connector: { invokePluginCapability },
      creditBilling: cloudCredit,
    });
    const oldEdgeAdapter = Reflect.get(oldEdgeRuntime, 'createSpeechBillingAdapter').call(oldEdgeRuntime);
    await expect(
      oldEdgeAdapter.startRelayStream({
        call_id: 'edge-123',
        plugin_id: 'builtin.speech',
        capability_id: 'speech',
        method: 'synthesize',
        payload: { messages: [] },
      }),
    ).rejects.toMatchObject({ code: 'enterprise_capability_unavailable' });

    // Personal mode routes through Cloud creditBilling
    const personalRuntime = Object.assign(Object.create(SeedRuntime.prototype), {
      user: { id: 'u1' },
      edgeRelayStreams: new Map<string, string>(),
      findEnterpriseConnectorPlugins: () => [],
      creditBilling: cloudCredit,
    });
    const personalAdapter = Reflect.get(personalRuntime, 'createSpeechBillingAdapter').call(personalRuntime);
    await personalAdapter.prepare({
      invocation_id: crypto.randomUUID(),
      plugin_id: 'builtin.speech',
      plugin_version: '0.3.48',
      capability_id: 'speech',
      method: 'synthesize',
      arguments_sha256: 'b'.repeat(64),
    });
    expect(cloudCredit.prepare).toHaveBeenCalledOnce();
  });

  it('syncs enterprise client branding in Edge mode and forces null in personal mode', async () => {
    const edgePlugin = {
      package_id: 'com.motusai.seed.edge.org-agimx',
      version: '1.0.0',
      api_version: 2 as const,
      has_service: true,
      permissions: [],
      capabilities: [],
      consumes: [],
      resources: [],
      sidecars: [],
      runtime_kind: 'native-host' as const,
      publisher_type: 'official' as const,
      root_path: '/edge',
      entry_path: '/edge/main.js',
      sdk_manifest: {
        id: 'com.motusai.seed.edge.org-agimx',
        name: 'Edge',
        description: 'Edge',
        author: 'MotusAI',
        version: '1.0.0',
        minAppVersion: '0.3.0',
      },
    };
    const catalog = new PluginCapabilityCatalog();
    catalog.publish(edgePlugin, [
      {
        id: 'workbench_cloud',
        version: 1,
        methods: [{ name: 'get_branding', risk: 'read' }],
      },
    ]);
    const invokePluginCapability = vi.fn().mockResolvedValue({
      factory_id: 'plant-a',
      factory_name: '一厂 Edge',
      client_branding: {
        mode: 'icon_text',
        name: '一厂 AI',
        icon_url: 'https://edge.example.com/icon.png',
        icon_dark_url: null,
        logo_url: 'javascript:alert(1)',
        logo_dark_url: null,
      },
    });
    const publishSnapshot = vi.fn().mockResolvedValue(undefined);
    const enterpriseRuntime = Object.assign(Object.create(SeedRuntime.prototype), {
      runtimePlugins: [],
      pluginCapabilityCatalog: catalog,
      isEnterpriseCloudMode: () => true,
      findEnterpriseConnectorPlugins: () => [edgePlugin],
      connector: { invokePluginCapability },
      publishSnapshot,
      enterpriseBranding: null,
      enterpriseBrandingFetchedAt: 0,
      enterpriseBrandingInFlight: null,
    });

    await Reflect.get(enterpriseRuntime, 'refreshEnterpriseBranding').call(enterpriseRuntime, { force: true });
    expect(invokePluginCapability).toHaveBeenCalledWith(
      'builtin.workbench',
      expect.objectContaining({
        provider_plugin_id: 'com.motusai.seed.edge.org-agimx',
        capability: 'workbench_cloud',
        method: 'get_branding',
      }),
      ['builtin.workbench'],
      undefined,
      expect.objectContaining({
        activity_visibility: 'technical',
      }),
    );
    expect(enterpriseRuntime.enterpriseBranding).toEqual({
      mode: 'icon_text',
      name: '一厂 AI',
      iconUrl: 'https://edge.example.com/icon.png',
      iconDarkUrl: null,
      logoUrl: null,
      logoDarkUrl: null,
    });
    expect(publishSnapshot).toHaveBeenCalledTimes(1);

    // Unrelated plugin.runtime.ready events must not force-refresh branding
    invokePluginCapability.mockClear();
    await Reflect.get(enterpriseRuntime, 'handleWorkerEvent').call(enterpriseRuntime, {
      type: 'plugin.runtime.ready',
      packageId: 'com.motusai.seed.sharing',
    });
    expect(invokePluginCapability).not.toHaveBeenCalled();

    // Personal mode clears cached branding
    enterpriseRuntime.isEnterpriseCloudMode = () => false;
    await Reflect.get(enterpriseRuntime, 'refreshEnterpriseBranding').call(enterpriseRuntime, { force: true });
    expect(enterpriseRuntime.enterpriseBranding).toBeNull();
  });

  it('force-refreshes enterprise branding on branding.changed / connection.changed events and guards against out-of-order responses', async () => {
    const edgePlugin = {
      package_id: 'org.connector.edge-live',
      version: '1.0.0',
      api_version: 2 as const,
      has_service: true,
      permissions: [],
      capabilities: [],
      consumes: [],
      resources: [],
      sidecars: [],
      runtime_kind: 'native-host' as const,
      publisher_type: 'official' as const,
      root_path: '/edge',
      entry_path: '/edge/main.js',
      sdk_manifest: {
        id: 'org.connector.edge-live',
        name: 'Edge',
        description: 'Edge',
        author: 'MotusAI',
        version: '1.0.0',
        minAppVersion: '0.3.0',
      },
    };
    const roguePlugin = {
      ...edgePlugin,
      package_id: 'org.untrusted.other',
    };
    const catalog = new PluginCapabilityCatalog();
    catalog.publish(edgePlugin, [
      {
        id: 'workbench_cloud',
        version: 1,
        methods: [{ name: 'get_branding', risk: 'read' }],
      },
    ]);

    let resolveFirst!: (value: unknown) => void;
    let resolveSecond!: (value: unknown) => void;
    const invokePluginCapability = vi
      .fn()
      .mockResolvedValueOnce({
        factory_id: 'plant-a',
        factory_name: '测试',
        client_branding: {
          mode: 'text',
          name: '测试',
          icon_url: null,
          icon_dark_url: null,
          logo_url: null,
          logo_dark_url: null,
        },
      })
      .mockResolvedValueOnce({
        factory_id: 'plant-a',
        factory_name: 'Seed Edge',
        client_branding: {
          mode: 'default',
          name: '',
          icon_url: null,
          icon_dark_url: null,
          logo_url: null,
          logo_dark_url: null,
        },
      })
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

    const publishSnapshot = vi.fn().mockResolvedValue(undefined);
    const emit = vi.fn();
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      runtimePlugins: [edgePlugin, roguePlugin],
      pluginViewHosts: new Map(),
      pluginCapabilityCatalog: catalog,
      isEnterpriseCloudMode: () => true,
      findEnterpriseConnectorPlugins: () => [edgePlugin],
      syncWorkbenchBadgesBestEffort: vi.fn(async () => ({ entries: [] })),
      experienceTipsRouter: { reset: vi.fn() },
      workbenchRuntime: { call: vi.fn(async () => null) },
      agentRuntime: { call: vi.fn(async () => null) },
      connector: { invokePluginCapability },
      publishSnapshot,
      emit,
      enterpriseBranding: null,
      enterpriseBrandingFetchedAt: 0,
      enterpriseBrandingInFlight: null,
      enterpriseBrandingSeq: 0,
    });

    const invokeBroker = Reflect.get(runtime, 'invokePluginBroker').bind(runtime) as (
      packageId: string,
      service: string,
      args: Record<string, unknown>,
    ) => Promise<unknown>;

    // Initial fetch populates 5-minute TTL cache with custom text brand "测试"
    await Reflect.get(runtime, 'refreshEnterpriseBranding').call(runtime, { force: true });
    expect(runtime.enterpriseBranding).toMatchObject({ mode: 'text', name: '测试' });
    expect(publishSnapshot).toHaveBeenCalledTimes(1);

    // Non-provider plugin cannot trigger branding refresh
    await invokeBroker(roguePlugin.package_id, 'seed.plugin-event', {
      name: 'branding.changed',
      data: { updated_at: '2026-12-28T03:00:00.000Z' },
    });
    expect(invokePluginCapability).toHaveBeenCalledTimes(1);

    // Authorized provider branding.changed bypasses the 5-minute cache immediately
    await invokeBroker(edgePlugin.package_id, 'seed.plugin-event', {
      name: 'branding.changed',
      data: { updated_at: null },
    });
    await vi.waitFor(() => expect(runtime.enterpriseBranding).toMatchObject({ mode: 'default', name: '' }));
    expect(invokePluginCapability).toHaveBeenCalledTimes(2);
    expect(publishSnapshot).toHaveBeenCalledTimes(2);

    // Overlapping forced refreshes: older slower response must not overwrite newer result
    const stalePromise = Reflect.get(runtime, 'refreshEnterpriseBranding').call(runtime, { force: true });
    const latestPromise = Reflect.get(runtime, 'refreshEnterpriseBranding').call(runtime, { force: true });
    resolveSecond({
      factory_id: 'plant-a',
      factory_name: '新品牌',
      client_branding: {
        mode: 'text',
        name: '新品牌',
        icon_url: null,
        icon_dark_url: null,
        logo_url: null,
        logo_dark_url: null,
      },
    });
    await latestPromise;
    expect(runtime.enterpriseBranding).toMatchObject({ mode: 'text', name: '新品牌' });

    resolveFirst({
      factory_id: 'plant-a',
      factory_name: '旧品牌',
      client_branding: {
        mode: 'text',
        name: '旧品牌',
        icon_url: null,
        icon_dark_url: null,
        logo_url: null,
        logo_dark_url: null,
      },
    });
    await stalePromise;
    expect(runtime.enterpriseBranding).toMatchObject({ mode: 'text', name: '新品牌' });
  });

  it('does not broadcast publishSnapshot for technical/child plugin audits while still publishing activity audits', async () => {
    const addAudit = vi.fn().mockResolvedValue(undefined);
    const publishSnapshot = vi.fn().mockResolvedValue(undefined);
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      runtimePlugins: [],
      store: {
        languagePreference: () => 'zh-CN',
        addAudit,
      },
      publishSnapshot,
    });
    const auditHandler = Reflect.get(runtime, 'hostServices')?.get?.('seed.plugin.audit');
    // Construct a fresh instance only to inspect the handler map shape if absent on prototype
    expect(auditHandler).toBeUndefined();

    // Verify handleWorkerEvent skips publishSnapshot for technical/parentSpan audits and publishes for activity audits
    await Reflect.get(runtime, 'handleWorkerEvent').call(runtime, {
      type: 'audit',
      entry: {
        source: 'plugin',
        operation: 'plugin.builtin.workbench.capability.workbench_cloud.ai_stream_next',
        outcome: 'allowed',
        summary: 'technical',
        visibility: 'technical',
      },
    });
    expect(addAudit).toHaveBeenCalledTimes(1);
    expect(publishSnapshot).not.toHaveBeenCalled();

    await Reflect.get(runtime, 'handleWorkerEvent').call(runtime, {
      type: 'audit',
      entry: {
        source: 'system',
        operation: 'settings.updated',
        outcome: 'allowed',
        summary: 'user activity',
        visibility: 'activity',
      },
    });
    expect(addAudit).toHaveBeenCalledTimes(2);
    expect(publishSnapshot).toHaveBeenCalledTimes(1);
  });

  it('caches cloud and local sidebar workbench badges for personal workbench.list and caps concurrent workbench consults at 4', async () => {
    const badgesByProvider = new Map();
    const sidebarBadgesByAppId = new Map();
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      workbenchBadgesByProvider: badgesByProvider,
      workbenchSidebarBadgesByAppId: sidebarBadgesByAppId,
      lastWorkbenchBadgeSyncAt: Date.now(),
      activeWorkbenchConsults: 0,
      workbenchConsultWaiters: [],
      activeWorkbenchScopeId: () => 'org-1',
      isEnterpriseCloudMode: () => false,
      workbenchCall: vi.fn(async (op: { type: string; scopeKey?: string; badges?: Record<string, unknown> }) => {
        if (op.type === 'sidebar.badges.sync') {
          return await SeedRuntime.prototype.workbenchCall.call(runtime, op as never);
        }
        return {
          manifest: {
            apps: [
              { id: 'app-1', name: '生产交付台', description: '交期监控', cloud: { workbenchId: 'wb-cloud-1', role: 'owner' } },
              { id: 'app-2', name: '销售看板', description: '线索追踪', cloud: { workbenchId: 'wb-cloud-2', role: 'shared' } },
              { id: 'app-3', name: '本地监控台', description: '无角标', cloud: null },
            ],
          },
        };
      }),
    });

    Reflect.get(runtime, 'recordWorkbenchBadges').call(runtime, 'com.motusai.seed.edge.org-1', 'snapshot', [
      {
        workbench_id: 'wb-cloud-1',
        count: 6,
        dot: false,
        tone: 'danger',
        auto_clear_on_focus: false,
        updated_at: '2026-12-24T09:00:00Z',
      },
    ]);

    // Stale cross-org sync must be rejected cleanly
    const staleRes = await SeedRuntime.prototype.workbenchCall.call(runtime, {
      type: 'sidebar.badges.sync',
      scopeKey: 'org:other-org',
      badges: {
        'app-3': { count: 9, dot: false, tone: 'danger', updatedAt: '2026-12-24T09:05:00Z' },
      },
    });
    expect(staleRes).toEqual({ ok: false, stale: true });

    // Mirror local sidebar badge from renderer (renderer sends `org:<uuid>` while activeWorkbenchScopeId returns bare `<uuid>`)
    const syncRes = await SeedRuntime.prototype.workbenchCall.call(runtime, {
      type: 'sidebar.badges.sync',
      scopeKey: 'org:org-1',
      badges: {
        'app-2': { count: 3, dot: false, tone: 'danger', updatedAt: '2026-12-24T09:05:00Z' },
      },
    });
    expect(syncRes).toEqual({ ok: true, count: 1 });

    const listed = (await Reflect.get(runtime, 'handlePersonalHostInvoke').call(runtime, 'workbench.list', {})) as {
      workbenches: Array<{ app_id: string; badge: { count: number; tone: string } | null }>;
      badged_app_ids: string[];
    };
    expect(listed.badged_app_ids).toEqual(['app-1', 'app-2']);
    expect(listed.workbenches[0]?.badge).toMatchObject({ count: 6, tone: 'danger' });
    expect(listed.workbenches[1]?.badge).toMatchObject({ count: 3, tone: 'danger' });
    expect(listed.workbenches[2]?.badge).toBeNull();

    // Concurrency semaphore allows up to 4 simultaneous consults (so 4-workbench morning patrol runs in parallel)
    let inFlight = 0;
    let peak = 0;
    const tasks = Array.from({ length: 6 }, (_, idx) =>
      Reflect.get(runtime, 'withWorkbenchConsultSlot').call(runtime, async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 15));
        inFlight -= 1;
        return idx;
      }),
    );
    const results = await Promise.all(tasks);
    expect(results).toEqual([0, 1, 2, 3, 4, 5]);
    expect(peak).toBe(4);
  });

  it('reports accurate seed.cloud.status for personal cloud vs unconfigured/configured organization Edge web search', async () => {
    const makeRuntimePlugin = (packageId: string, permissions: string[]) => ({
      package_id: packageId,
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
      root_path: `/${packageId}`,
      entry_path: `/${packageId}/main.js`,
      sdk_manifest: {
        id: packageId,
        name: packageId,
        description: packageId,
        author: 'motusai',
        version: '1.0.0',
        minAppVersion: '0.3.28',
      },
    });
    const catalog = new PluginCapabilityCatalog();
    const webPlugin = makeRuntimePlugin('com.motusai.seed.web-search', ['cloud.relay']);
    const edgePlugin = makeRuntimePlugin('com.motusai.seed.edge.org-1', []);
    catalog.publish(webPlugin, [
      {
        id: 'web_search',
        version: 1,
        methods: [
          {
            name: 'seed_search',
            risk: 'read',
            annotations: {
              'billing.settlement': 'cloud_relay',
              'billing.relay_template': 'firecrawl_search',
              'billing.product': 'web.search',
            },
          },
        ],
      },
    ]);
    catalog.publish(edgePlugin, [
      {
        id: 'workbench_cloud',
        version: 1,
        methods: [
          { name: 'ai_web_search', risk: 'read' },
          { name: 'get_ai_capabilities_status', risk: 'read' },
        ],
      },
    ]);

    let enterpriseMode = false;
    let edgeWebSearchEnabled = false;
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      runtimePlugins: [webPlugin, edgePlugin],
      pluginCapabilityCatalog: catalog,
      enterpriseRelayStatusCache: new Map(),
      activeWorkbenchScopeId: () => 'org:org-1',
      isEnterpriseCloudMode: () => enterpriseMode,
      findEnterpriseConnectorPlugins: () => [edgePlugin],
      connector: {
        invokePluginCapability: vi.fn(async (_caller: string, req: { method: string }) => {
          if (req.method === 'get_ai_capabilities_status') {
            return {
              web_search: { enabled: edgeWebSearchEnabled, configured: edgeWebSearchEnabled },
              web_read: { enabled: edgeWebSearchEnabled, configured: edgeWebSearchEnabled },
            };
          }
          return { payload: { success: true } };
        }),
      },
    });
    const broker = (service: string, args: Record<string, unknown>) =>
      Reflect.get(runtime, 'invokePluginBroker').call(runtime, webPlugin.package_id, service, args);

    // 1. Personal cloud mode -> available
    await expect(
      broker('seed.cloud.status', { capability_id: 'web_search', method: 'seed_search' }),
    ).resolves.toMatchObject({ mode: 'personal_cloud', available: true });

    // 2. Enterprise Edge mode with web_search disabled -> unavailable + edge_not_configured
    enterpriseMode = true;
    await expect(
      broker('seed.cloud.status', { capability_id: 'web_search', method: 'seed_search', refresh: true }),
    ).resolves.toMatchObject({
      mode: 'enterprise_edge',
      available: false,
      reason: 'edge_not_configured',
    });

    // 3. After org admin enables web_search on Edge -> refresh returns available: true
    edgeWebSearchEnabled = true;
    await expect(
      broker('seed.cloud.status', { capability_id: 'web_search', method: 'seed_search', refresh: true }),
    ).resolves.toMatchObject({ mode: 'enterprise_edge', available: true });
  });

  it('preserves scoped Cloud hosted models on transient failure and clears across org switch or sign-out', async () => {
    const diagnostics = { record: vi.fn() };
    const cloudModels = vi
      .fn()
      .mockResolvedValueOnce([{ model_id: 'openai/gpt-5', display_name: 'GPT-5' }])
      .mockRejectedValueOnce(new Error('network timeout'))
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ model_id: 'anthropic/claude-4', display_name: 'Claude 4' }])
      .mockRejectedValueOnce(new Error('org switch network timeout'));

    let activeOrg: { id: string; name: string } | null = { id: 'org-a', name: 'Org A' };
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      user: { id: 'u1' },
      diagnostics,
      edgeModelProviders: new Map(),
      findEnterpriseConnectorPlugins: () => [],
      creditBilling: { models: cloudModels },
      resolveActiveOrganization: () => activeOrg,
    });
    const fetchModels = () =>
      Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(runtime, 'seed.cloud.models', {});

    // 1. Successful fetch populates cache.
    await expect(fetchModels()).resolves.toEqual([{ model_id: 'openai/gpt-5', display_name: 'GPT-5' }]);

    // 2. Transient failure within the same (user, org, mode) scope preserves cached models and logs a warning.
    await expect(fetchModels()).resolves.toEqual([{ model_id: 'openai/gpt-5', display_name: 'GPT-5' }]);
    expect(diagnostics.record).toHaveBeenCalledWith(
      expect.objectContaining({ level: 'warn', event: 'agent_runtime.hosted_models.fetch_failed' }),
    );

    // 3. Authoritative empty response from Cloud updates cache to [].
    await expect(fetchModels()).resolves.toEqual([]);

    // 4. Populate cache again, then switch organizations and fail -> must NOT leak Org A models into Org B.
    await expect(fetchModels()).resolves.toEqual([{ model_id: 'anthropic/claude-4', display_name: 'Claude 4' }]);
    activeOrg = { id: 'org-b', name: 'Org B' };
    await expect(fetchModels()).resolves.toEqual([]);

    // 5. Signed-out state clears cache and returns [] without hitting Cloud.
    runtime.user = undefined;
    await expect(fetchModels()).resolves.toEqual([]);
    expect(cloudModels).toHaveBeenCalledTimes(5);
  });

  it('preserves Edge org models and provider routing on transient failure without leaking across orgs', async () => {
    const edgePlugin = {
      package_id: 'com.motusai.seed.edge',
      version: '1.0.0',
      api_version: 2 as const,
      has_service: true,
      permissions: [],
      capabilities: [],
      consumes: [],
      resources: [],
      sidecars: [],
      runtime_kind: 'native-host' as const,
      publisher_type: 'official' as const,
      root_path: '/edge',
      entry_path: '/edge/main.js',
      sdk_manifest: {
        id: 'com.motusai.seed.edge',
        name: 'Edge',
        description: 'Edge',
        author: 'MotusAI',
        version: '1.0.0',
        minAppVersion: '0.2.15',
      },
    };
    const catalog = new PluginCapabilityCatalog();
    catalog.publish(edgePlugin, [
      {
        id: 'workbench_cloud',
        version: 1,
        methods: [{ name: 'list_org_models', risk: 'read' }],
      },
    ]);
    const invokePluginCapability = vi
      .fn()
      .mockResolvedValueOnce({ models: [{ model_id: 'edge:qwen', display_name: 'Edge Qwen' }] })
      .mockRejectedValueOnce(new Error('edge temporary unavailable'))
      .mockRejectedValueOnce(new Error('org b edge unavailable'));
    const cloudModels = vi.fn();
    const diagnostics = { record: vi.fn() };
    let activeOrg = { id: 'org-a', name: 'Org A' };
    const edgeModelProviders = new Map<string, string>();
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      user: { id: 'u1' },
      diagnostics,
      pluginCapabilityCatalog: catalog,
      edgeModelProviders,
      findEnterpriseConnectorPlugins: () => [edgePlugin],
      connector: { invokePluginCapability },
      creditBilling: { models: cloudModels },
      resolveActiveOrganization: () => activeOrg,
    });
    const fetchModels = () =>
      Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(runtime, 'seed.cloud.models', {});

    // 1. Initial Edge load succeeds.
    await expect(fetchModels()).resolves.toEqual([
      expect.objectContaining({ model_id: 'edge:qwen', organization_id: 'org-a' }),
    ]);
    expect(edgeModelProviders.get('edge:qwen')).toBe('com.motusai.seed.edge');

    // 2. Transient Edge failure preserves cached Edge models and provider mapping without falling back to Cloud.
    await expect(fetchModels()).resolves.toEqual([
      expect.objectContaining({ model_id: 'edge:qwen', organization_id: 'org-a' }),
    ]);
    expect(edgeModelProviders.get('edge:qwen')).toBe('com.motusai.seed.edge');
    expect(cloudModels).not.toHaveBeenCalled();

    // 3. Switching organizations must drop Org A cache and provider mapping on failure.
    activeOrg = { id: 'org-b', name: 'Org B' };
    await expect(fetchModels()).resolves.toEqual([]);
    expect(edgeModelProviders.size).toBe(0);
    expect(cloudModels).not.toHaveBeenCalled();
  });

  it('normalizes legacy agent-harness plugin navigation requests to agent-settings', async () => {
    const publishSnapshot = vi.fn(async () => undefined);
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      publishSnapshot,
    });

    await runtime.requestNavigation({ destination: 'plugins', pluginId: LEGACY_AGENT_HARNESS_PLUGIN_ID });
    expect(Reflect.get(runtime, 'navigationRequest')).toMatchObject({ destination: 'agent-settings' });

    await runtime.requestNavigation({ destination: 'plugins', query: LEGACY_AGENT_HARNESS_PLUGIN_ID });
    expect(Reflect.get(runtime, 'navigationRequest')).toMatchObject({ destination: 'agent-settings' });

    await runtime.requestNavigation({ destination: 'plugins', pluginId: 'com.motusai.seed.web-search' });
    expect(Reflect.get(runtime, 'navigationRequest')).toMatchObject({
      destination: 'plugins',
      pluginId: 'com.motusai.seed.web-search',
    });
  });

  it('coalesces concurrent allow_cache model fetches and returns structured meta when include_meta is true', async () => {
    let resolveEdge!: (value: { models: Array<{ model_id: string; display_name: string }> }) => void;
    const invokePluginCapability = vi.fn(
      () =>
        new Promise<{ models: Array<{ model_id: string; display_name: string }> }>((resolve) => {
          resolveEdge = resolve;
        }),
    );
    const edgePlugin = {
      package_id: 'com.motusai.seed.edge',
      version: '1.0.0',
      api_version: 2 as const,
      has_service: true,
      permissions: [],
      capabilities: [],
      consumes: [],
      resources: [],
      sidecars: [],
      runtime_kind: 'native-host' as const,
      publisher_type: 'official' as const,
      root_path: '/edge',
      entry_path: '/edge/main.js',
      sdk_manifest: {
        id: 'com.motusai.seed.edge',
        name: 'Edge',
        description: 'Edge',
        author: 'MotusAI',
        version: '1.0.0',
        minAppVersion: '0.2.15',
      },
    };
    const catalog = new PluginCapabilityCatalog();
    catalog.publish(edgePlugin, [
      {
        id: 'workbench_cloud',
        version: 1,
        methods: [{ name: 'list_org_models', risk: 'read' }],
      },
    ]);
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      user: { id: 'u1' },
      diagnostics: { record: vi.fn() },
      pluginCapabilityCatalog: catalog,
      edgeModelProviders: new Map<string, string>(),
      findEnterpriseConnectorPlugins: () => [edgePlugin],
      connector: { invokePluginCapability },
      creditBilling: { models: vi.fn() },
      resolveActiveOrganization: () => ({ id: 'org-a', name: 'Org A' }),
    });
    const fetchWithMeta = () =>
      Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(runtime, 'seed.cloud.models', {
        allow_cache: true,
        include_meta: true,
      });

    const p1 = fetchWithMeta();
    const p2 = fetchWithMeta();
    const p3 = fetchWithMeta();
    expect(invokePluginCapability).toHaveBeenCalledTimes(1);

    resolveEdge({ models: [{ model_id: 'edge:deepseek', display_name: 'DeepSeek' }] });
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1).toMatchObject({
      models: [expect.objectContaining({ model_id: 'edge:deepseek' })],
      meta: { status: 'ready' },
    });
    expect(r2).toMatchObject({ meta: { status: 'ready' } });
    expect(r3).toMatchObject({ meta: { status: 'ready' } });

    // Immediate subsequent call within TTL hits cache without calling plugin again
    const cached = await fetchWithMeta();
    expect(cached).toMatchObject({ meta: { status: 'ready' } });
    expect(invokePluginCapability).toHaveBeenCalledTimes(1);
  });

  it('routes workbench retrieval (listRetrievalModels, embed, rerank) to Edge workbench_cloud in enterprise mode without falling back to Cloud', async () => {
    const edgePlugin = {
      package_id: 'com.motusai.seed.edge',
      version: '0.1.15',
      api_version: 2 as const,
      has_service: true,
      permissions: [],
      capabilities: [],
      consumes: [],
      resources: [],
      sidecars: [],
      runtime_kind: 'native-host' as const,
      publisher_type: 'official' as const,
      root_path: '/edge',
      entry_path: '/edge/main.js',
      sdk_manifest: {
        id: 'com.motusai.seed.edge',
        name: 'Edge',
        description: 'Edge',
        author: 'MotusAI',
        version: '0.1.15',
        minAppVersion: '0.3.51',
      },
    };
    const catalog = new PluginCapabilityCatalog();
    catalog.publish(edgePlugin, [
      {
        id: 'workbench_cloud',
        version: 1,
        methods: [
          { name: 'list_org_models', risk: 'read' },
          { name: 'get_ai_capabilities_status', risk: 'read' },
          { name: 'ai_embed', risk: 'read' },
          { name: 'ai_rerank', risk: 'read' },
        ],
      },
    ]);
    const invokePluginCapability = vi.fn(async (_caller: string, req: { method: string; arguments: Record<string, unknown> }) => {
      if (req.method === 'list_org_models' && req.arguments.type === 'embedding') {
        return {
          models: [
            {
              model_id: 'edge:factory-1:emb-vl-uuid',
              model_key: 'emb-vl-uuid',
              upstream_model_id: 'qwen3-vl-embedding',
              display_name: 'Qwen3 VL Embedding',
              provider_name: '百炼',
              supports_vision: true,
            },
            {
              model_id: 'edge:factory-1:emb-txt-uuid',
              model_key: 'emb-txt-uuid',
              upstream_model_id: 'text-embedding-v4',
              display_name: 'Text Embedding v4',
              provider_name: '百炼',
              supports_vision: false,
            },
          ],
        };
      }
      if (req.method === 'list_org_models' && req.arguments.type === 'rerank') {
        return {
          models: [
            {
              model_id: 'edge:factory-1:rerank-vl-uuid',
              model_key: 'rerank-vl-uuid',
              upstream_model_id: 'qwen3-vl-rerank',
              display_name: 'Qwen3 VL Rerank',
              provider_name: '百炼',
              supports_vision: true,
            },
          ],
        };
      }
      if (req.method === 'get_ai_capabilities_status') {
        return {
          embedding: {
            text: { enabled: true, configured: true, model_id: 'text-embedding-v4' },
            multimodal: { enabled: true, configured: true, model_id: 'qwen3-vl-embedding' },
          },
          rerank: { enabled: true, configured: true, model_id: 'qwen3-vl-rerank', supports_multimodal: true },
        };
      }
      if (req.method === 'ai_embed') {
        return { model_id: 'qwen3-vl-embedding', route: 'multimodal', dimensions: 2, embeddings: [{ index: 0, values: [0.1, 0.9] }] };
      }
      if (req.method === 'ai_rerank') {
        return { model_id: 'qwen3-vl-rerank', results: [{ index: 1, relevance_score: 0.95 }] };
      }
      throw new Error(`unexpected ${req.method}`);
    });
    const creditBilling = {
      retrievalModels: vi.fn(),
      prepare: vi.fn(),
      relay: vi.fn(),
      cancel: vi.fn(),
    };
    const workbenchRuntime = {
      call: vi.fn(async () => ({ manifest: { apps: [{ id: 'cap-app', cloud: { workbenchId: 'wb-cloud-99' } }] } })),
    };

    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      user: { id: 'u-ent' },
      pluginCapabilityCatalog: catalog,
      findEnterpriseConnectorPlugins: () => [edgePlugin],
      connector: { invokePluginCapability },
      creditBilling,
      workbenchRuntime,
    });

    const models = await runtime.workbenchListRetrievalModels();
    expect(models.embedding.enabled).toBe(true);
    expect(models.embedding.supports_multimodal).toBe(true);
    expect(models.embedding.default_model_id).toBe('edge:factory-1:emb-vl-uuid');
    expect(models.embedding.models).toHaveLength(2);
    expect(models.rerank.enabled).toBe(true);
    expect(models.rerank.default_model_id).toBe('edge:factory-1:rerank-vl-uuid');
    expect(models.rerank.models).toHaveLength(1);
    expect(creditBilling.retrievalModels).not.toHaveBeenCalled();

    const embedRes = await runtime.workbenchEmbedAI({
      appId: 'cap-app',
      inputs: [{ text: '28mm 瓶盖', fileId: 'file-1' }],
      model: 'qwen3-vl-embedding',
      dimensions: 1024,
    });
    expect(embedRes.model_id).toBe('qwen3-vl-embedding');
    expect(invokePluginCapability).toHaveBeenCalledWith(
      'builtin.workbench',
      expect.objectContaining({
        method: 'ai_embed',
        arguments: {
          inputs: [{ text: '28mm 瓶盖', fileId: 'file-1' }],
          model: 'qwen3-vl-embedding',
          dimensions: 1024,
          workbench_id: 'wb-cloud-99',
        },
      }),
      ['builtin.workbench'],
    );

    const rerankRes = await runtime.workbenchRerankAI({
      appId: 'cap-app',
      query: { text: '找同款' },
      documents: [{ text: '普通盖' }, { text: '防盗盖' }],
      topN: 1,
    });
    expect(rerankRes.results[0]?.index).toBe(1);
    expect(creditBilling.prepare).not.toHaveBeenCalled();
  });

  it('routes workbench retrieval through Cloud builtin.retrieval credit billing in personal mode, records charges, and cancels on network failure', async () => {
    const prepare = vi.fn().mockResolvedValue({
      billable: true,
      call_id: '11111111-1111-4111-8111-111111111111',
      amount: 1,
      price_revision: 1,
      state: 'prepared',
    });
    const relay = vi
      .fn()
      .mockResolvedValueOnce({
        payload: { model_id: 'qwen3-vl-embedding', route: 'multimodal', dimensions: 2, embeddings: [{ index: 0, values: [0.2, 0.8] }] },
        billing: { state: 'settled', call_id: '11111111-1111-4111-8111-111111111111', charged_amount: 1.25 },
      })
      .mockRejectedValueOnce(new Error('network reset'));
    const cancel = vi.fn().mockResolvedValue({ billable: true, state: 'released' });
    const retrievalModels = vi.fn().mockResolvedValue({
      embedding: { enabled: true, default_model_id: 'qwen3-vl-embedding', supports_multimodal: true, models: [] },
      rerank: { enabled: true, default_model_id: 'qwen3-vl-rerank', supports_multimodal: true, models: [] },
    });
    const recordRelayCharge = vi.fn();

    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      user: { id: 'u-personal' },
      findEnterpriseConnectorPlugins: () => [],
      creditBilling: { retrievalModels, prepare, relay, cancel },
      recordRelayCharge,
    });

    const catalogRes = await runtime.workbenchListRetrievalModels();
    expect(catalogRes.embedding.default_model_id).toBe('qwen3-vl-embedding');
    expect(retrievalModels).toHaveBeenCalledTimes(1);

    const embedRes = await runtime.workbenchEmbedAI({
      inputs: [{ text: '28mm 瓶盖', image: 'https://cdn.example.com/cap.png' }],
      model: 'qwen3-vl-embedding',
      dimensions: 1024,
    });
    expect(embedRes).toMatchObject({ model_id: 'qwen3-vl-embedding', dimensions: 2 });
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        plugin_id: 'builtin.retrieval',
        capability_id: 'retrieval',
        method: 'embed',
        model_id: 'qwen3-vl-embedding',
      }),
    );
    expect(recordRelayCharge).toHaveBeenCalledWith('builtin.retrieval', 1.25);

    // Rejects Edge-only fileId cleanly in personal mode before prepare()
    await expect(
      runtime.workbenchEmbedAI({
        inputs: [{ fileId: 'edge-file-1' }],
      }),
    ).rejects.toThrow('fileId');

    // Network failure without HTTP status cancels prepared call_id
    await expect(
      runtime.workbenchRerankAI({
        query: { text: '瓶盖' },
        documents: [{ text: 'A' }],
        topN: 1,
      }),
    ).rejects.toThrow('network reset');
    expect(cancel).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('electron', () => ({
  app: {
    getLoginItemSettings: () => ({ openAtLogin: false }),
    getVersion: () => '0.2.15',
    getPreferredSystemLanguages: () => ['en-US'],
    getLocale: () => 'en-US',
  },
  BrowserWindow: class {},
  powerSaveBlocker: {},
  shell: { openExternal: vi.fn(async () => undefined) },
  ipcMain: {},
  net: { fetch: vi.fn() },
  session: { defaultSession: { resolveProxy: vi.fn(async () => 'PROXY 127.0.0.1:7890') } },
}));
vi.mock('./app/updater', () => ({ SeedUpdater: class {} }));
import { SeedRuntime } from './runtime';
import { net, session, shell } from 'electron';
import type { PluginCapabilityCatalog } from './plugins/plugin-capability-catalog';

beforeEach(() => vi.mocked(shell.openExternal).mockReset().mockResolvedValue(undefined));

function fixture(kind = 'sandboxed-web') {
  const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
    runtimePlugins: ['one', 'two'].map((name) => ({
      package_id: 'com.example.' + name,
      api_version: 2,
      runtime_kind: kind,
      has_service: true,
      permissions: [],
    })),
    capabilityCalls: new Map(),
    sandboxCalls: new Map(),
    sandboxTasks: new Map(),
    connector: { queryPluginCapabilities: vi.fn(async () => []), invokePluginCapability: vi.fn() },
    handleWorkerEvent: vi.fn(async () => undefined),
    pluginCapabilityCatalog: { publish: vi.fn(), capabilities: vi.fn(() => []) },
    pluginEvents: { reconcile: vi.fn(), closePlugin: vi.fn() },
    cloudResources: { invoke: vi.fn(), closePlugin: vi.fn(), reset: vi.fn() },
    audioService: { releasePlugin: vi.fn() },
    systemNotifications: { invoke: vi.fn(async () => 'sent'), clear: vi.fn() },
    pluginIsAuthorized: vi.fn(() => true),
    installedPlugins: [],
    pluginManagedEntitlements: new Map(),
    store: { systemNotificationsEnabled: vi.fn(() => true) },
    window: vi.fn(() => null),
    requestNavigation: vi.fn(async () => undefined),
    diagnostics: { record: vi.fn() },
    publishSnapshot: vi.fn(async () => undefined),
    configureWorker: vi.fn(),
  });
  const call = (owner: string, service: string, args: Record<string, unknown>) =>
    Reflect.get(runtime, 'invokePluginBroker').call(runtime, 'com.example.' + owner, service, args);
  return { runtime, call };
}
describe('generic plugin SDK brokers', () => {
  it('omits successful frame diagnostics from the connector and retains a failed read', async () => {
    const { runtime } = fixture();
    const audio = vi.fn().mockResolvedValueOnce({ done: false }).mockRejectedValueOnce(
      Object.assign(new Error('Audio stream closed'), { code: 'audio_stream_closed' }),
    );
    runtime.hostServices = new Map([['seed.audio', audio]]);
    runtime.connector.send = vi.fn();
    const handle = Reflect.get(SeedRuntime.prototype, 'handleWorkerEvent').bind(runtime);
    const event = {
      type: 'host.invoke', service: 'seed.audio', arguments: { operation: 'stream.next' },
      trace: { trace_id: 'capture', span_id: 'subscriber' },
    };
    await handle({ ...event, requestId: 'read' });
    await handle({ ...event, requestId: 'failure' });
    expect(runtime.connector.send).toHaveBeenNthCalledWith(1, expect.objectContaining({ requestId: 'read', ok: true }));
    expect(runtime.connector.send).toHaveBeenNthCalledWith(2, expect.objectContaining({ requestId: 'failure', ok: false }));
    expect(runtime.diagnostics.record).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      request_id: 'failure', phase: 'failed', error_code: 'audio_stream_closed', trace_id: 'capture',
      details: { audio_operation: 'stream.next' },
    }));
  });

  it('rejects missing or revoked private-file opening authority without trusting a supplied plugin identity', async () => {
    const { runtime, call } = fixture('native-host');
    runtime.runtimePlugins[1].permissions = ['shell.open-path'];
    await expect(call('one', 'seed.shell.open-path', { path: '/private/file.txt', package_id: 'com.example.two' }))
      .rejects.toMatchObject({ code: 'broker_permission_denied' });
    runtime.runtimePlugins[0].permissions = ['shell.open-path'];
    runtime.pluginIsAuthorized.mockReturnValue(false);
    await expect(call('one', 'seed.shell.open-path', { path: '/private/file.txt' }))
      .rejects.toMatchObject({ code: 'broker_permission_denied' });
  });
  it.each(['native-host', 'sandboxed-web'])(
    'returns only the current public profile to an active %s plugin',
    async (kind) => {
      const { runtime, call } = fixture(kind);
      runtime.user = {
        id: 'private-id',
        displayName: '测试用户',
        email: 'private@example.test',
        avatarDataUrl: 'https://example.test/avatar.webp',
        accessToken: 'private-token',
      };
      const expected = {
        id: 'private-id',
        display_name: '测试用户',
        username: null,
        avatar_url: 'https://example.test/avatar.webp',
        organization: null,
      };
      await expect(
        call('one', 'seed.user-profile', { operation: 'read', package_id: 'com.example.two' }),
      ).resolves.toEqual(expected);
      await expect(call('one', 'seed.user-profile', { operation: 'read', user_id: 'another-user' })).rejects.toThrow();
      runtime.user.avatarDataUrl = 'file:///private/image.png';
      await expect(call('one', 'seed.user-profile', { operation: 'read' })).resolves.toEqual({
        ...expected,
        avatar_url: null,
      });
      runtime.user = undefined;
      await expect(call('one', 'seed.user-profile', { operation: 'read' })).resolves.toBeNull();
      runtime.pluginIsAuthorized.mockReturnValue(false);
      await expect(call('one', 'seed.user-profile', { operation: 'read' })).rejects.toMatchObject({
        code: 'broker_permission_denied',
      });
      await expect(call('missing', 'seed.user-profile', { operation: 'read' })).rejects.toMatchObject({
        code: 'broker_permission_denied',
      });
    },
  );
  it.each(['native-host', 'sandboxed-web'])(
    'returns scoped organization managed config to an active %s plugin',
    async (kind) => {
      const { runtime, call } = fixture(kind);
      runtime.pluginManagedEntitlements.set('com.example.one', {
        organizationId: 'org-1',
        organizationName: 'Plant A',
        revision: 'rev-1',
        signature: 'org-1:rev-1',
        values: { origin: 'https://edge.a.internal', allowCustomOrigin: false },
      });
      await expect(
        call('one', 'seed.managed-config', { operation: 'read', package_id: 'com.example.two' }),
      ).resolves.toEqual({
        organizationId: 'org-1',
        organizationName: 'Plant A',
        revision: 'rev-1',
        values: { origin: 'https://edge.a.internal', allowCustomOrigin: false },
      });
      await expect(call('two', 'seed.managed-config', { operation: 'read' })).resolves.toBeNull();
      await expect(call('one', 'seed.managed-config', { operation: 'read', unexpected: true })).rejects.toThrow();

      runtime.installedPlugins = [{ id: 'com.example.one', source: 'development' }];
      await expect(call('one', 'seed.managed-config', { operation: 'read' })).resolves.toBeNull();

      // Bare development plugins stay unmanaged even when an active organization is set
      runtime.user = { id: 'u-admin', role: 'admin' };
      runtime.activeOrganizationId = '11111111-1111-4111-8111-111111111111';
      await expect(call('one', 'seed.managed-config', { operation: 'read' })).resolves.toBeNull();

      // Organization-scoped derived development instances receive their own organization's managed_config
      const scopedDevId = 'com.example.one.org-11111111-1111-4111-8111-111111111111';
      runtime.runtimePlugins.push({
        ...runtime.runtimePlugins[0],
        package_id: scopedDevId,
      });
      runtime.installedPlugins = [{ id: scopedDevId, source: 'development' }];
      runtime.pluginManagedEntitlements.set(scopedDevId, {
        organizationId: '11111111-1111-4111-8111-111111111111',
        organizationName: 'Plant A',
        revision: 'rev-1',
        signature: '11111111-1111-4111-8111-111111111111:rev-1',
        values: { origin: 'https://edge.a.internal', allowCustomOrigin: false },
      });
      const callScoped = () =>
        runtime.invokePluginBroker(scopedDevId, 'seed.managed-config', { operation: 'read' });
      await expect(callScoped()).resolves.toEqual({
        organizationId: '11111111-1111-4111-8111-111111111111',
        organizationName: 'Plant A',
        revision: 'rev-1',
        values: { origin: 'https://edge.a.internal', allowCustomOrigin: false },
      });

      runtime.user = undefined;
      runtime.activeOrganizationId = null;
      runtime.installedPlugins = [];

      runtime.pluginIsAuthorized.mockReturnValue(false);
      await expect(call('one', 'seed.managed-config', { operation: 'read' })).rejects.toMatchObject({
        code: 'broker_permission_denied',
      });
      await expect(call('missing', 'seed.managed-config', { operation: 'read' })).rejects.toMatchObject({
        code: 'broker_permission_denied',
      });
    },
  );
  it.each(['native-host', 'sandboxed-web'])(
    'opens HTTP LAN and HTTPS pages in the system browser for %s',
    async (kind) => {
      const { runtime, call } = fixture(kind);
      runtime.runtimePlugins[0].permissions = ['shell.open-url'];
      for (const url of ['http://192.168.2.58:18182/authorize?state=private-state', 'https://example.com/login']) {
        await expect(call('one', 'seed.shell.open-url', { url, package_id: 'com.example.two' })).resolves.toEqual({
          opened: true,
        });
        expect(shell.openExternal).toHaveBeenLastCalledWith(url);
      }
      expect(runtime.diagnostics.record).not.toHaveBeenCalled();
    },
  );

  it('rejects missing browser permission and revoked owners before opening any URL', async () => {
    const { runtime, call } = fixture();
    for (const owner of ['one', 'missing'])
      await expect(call(owner, 'seed.shell.open-url', { url: 'https://example.com' })).rejects.toMatchObject({
        code: 'broker_permission_denied',
      });
    runtime.runtimePlugins[0].permissions = ['shell.open-url'];
    runtime.pluginIsAuthorized.mockReturnValue(false);
    await expect(call('one', 'seed.shell.open-url', { url: 'https://example.com' })).rejects.toMatchObject({
      code: 'broker_permission_denied',
    });
    expect(shell.openExternal).not.toHaveBeenCalled();
  });

  it('rejects unsafe browser targets without disclosing the supplied URL', async () => {
    const { runtime, call } = fixture();
    runtime.runtimePlugins[0].permissions = ['shell.open-url'];
    for (const url of [
      'file:///private/file',
      'javascript:alert(1)',
      'mailto:private@example.com',
      'https://user:private-token@example.com',
      '/relative',
      'https://example.com/\nprivate-token',
      'https://example.com/' + 'x'.repeat(16384),
    ]) {
      const error = await call('one', 'seed.shell.open-url', { url }).catch((cause: unknown) => cause);
      expect(error).toMatchObject({ code: 'broker_url_denied' });
      expect(String(error)).not.toContain('private-token');
    }
    expect(shell.openExternal).not.toHaveBeenCalled();
  });

  it('sanitizes system browser launch failures and suppresses success after an owner changes', async () => {
    const { runtime, call } = fixture();
    runtime.runtimePlugins[0].permissions = ['shell.open-url'];
    vi.mocked(shell.openExternal).mockRejectedValueOnce(new Error('private-token from OS'));
    const error = await call('one', 'seed.shell.open-url', { url: 'https://example.com?token=private-token' }).catch(
      (cause: unknown) => cause,
    );
    expect(error).toMatchObject({ code: 'broker_open_url_failed' });
    expect(String(error)).not.toContain('private-token');
    vi.mocked(shell.openExternal).mockImplementationOnce(async () => {
      runtime.runtimePlugins = [runtime.runtimePlugins[1]];
    });
    await expect(call('one', 'seed.shell.open-url', { url: 'https://example.com' })).rejects.toMatchObject({
      code: 'broker_owner_inactive',
    });
  });

  it('resolves OS proxy routes only for active plugins with network permission, without forwarding URL secrets', async () => {
    const { runtime, call } = fixture('native-host');
    await expect(call('one', 'seed.network.resolve-proxy', { url: 'https://example.com' })).rejects.toMatchObject({
      code: 'broker_permission_denied',
    });
    runtime.runtimePlugins[0].permissions = ['network.connect.internet'];
    await expect(
      call('one', 'seed.network.resolve-proxy', { url: 'https://example.com/path?token=private' }),
    ).resolves.toEqual({ proxy: 'PROXY 127.0.0.1:7890' });
    expect(session.defaultSession.resolveProxy).toHaveBeenCalledWith('https://example.com');
    await expect(call('one', 'seed.network.resolve-proxy', { url: 'https://user:secret@example.com' })).rejects.toThrow(
      'without credentials',
    );
    await expect(call('one', 'seed.network.resolve-proxy', { url: 'file:///tmp/private' })).rejects.toThrow('HTTP(S)');
  });
  it.each(['native-host', 'sandboxed-web'])(
    'routes notification identity, permission and optional navigation for %s',
    async (kind) => {
      const { runtime, call } = fixture(kind);
      runtime.runtimePlugins[0].permissions = ['system.notifications'];
      const window = {
        isDestroyed: () => false,
        isMinimized: () => true,
        restore: vi.fn(),
        show: vi.fn(),
        focus: vi.fn(),
      };
      runtime.window.mockReturnValue(window);
      const request = { version: 1, operation: 'show', id: crypto.randomUUID(), notification: { title: 'Complete' } };
      expect(await call('one', 'seed.notifications', { ...request, package_id: 'com.example.two' })).toBe('sent');
      const [owner, input, context] = runtime.systemNotifications.invoke.mock.calls[0];
      expect(owner).toBe('com.example.one');
      expect(input).toEqual(request);
      expect(context.plugin).toBe(runtime.runtimePlugins[0]);
      expect(context.enabled()).toBe(true);
      expect(runtime.requestNavigation).not.toHaveBeenCalled();
      const target = { destination: 'plugins', pluginId: 'com.example.target', query: 'details' };
      context.activate(target);
      expect(window.restore).toHaveBeenCalledOnce();
      expect(window.show).toHaveBeenCalledOnce();
      expect(window.focus).toHaveBeenCalledOnce();
      expect(runtime.requestNavigation).toHaveBeenCalledExactlyOnceWith(target);
      runtime.store.systemNotificationsEnabled.mockReturnValue(false);
      expect(context.enabled()).toBe(false);
      await runtime.releasePluginWork('com.example.one');
      expect(runtime.systemNotifications.clear).toHaveBeenCalledExactlyOnceWith('com.example.one');
      runtime.runtimePlugins = [runtime.runtimePlugins[1]];
      expect(() => context.assertActive()).toThrow('no longer running');
    },
  );
  it('checks plugin notification permission before touching the notification service', async () => {
    const { runtime, call } = fixture();
    for (const owner of ['one', 'missing'])
      await expect(call(owner, 'seed.notifications', { version: 1, operation: 'is-supported' })).rejects.toMatchObject({
        code: 'broker_permission_denied',
      });
    runtime.runtimePlugins[0].permissions = ['system.notifications'];
    runtime.pluginIsAuthorized.mockReturnValue(false);
    await expect(call('one', 'seed.notifications', { version: 1, operation: 'is-supported' })).rejects.toMatchObject({
      code: 'broker_permission_denied',
    });
    expect(runtime.systemNotifications.invoke).not.toHaveBeenCalled();
  });
  it('persists notification disable and clears pending handles', async () => {
    const { runtime } = fixture();
    runtime.store.setSystemNotificationsEnabled = vi.fn();
    runtime.publishSnapshot = vi.fn();
    expect(await runtime.setSystemNotificationsEnabled(false)).toBe(false);
    expect(runtime.store.setSystemNotificationsEnabled).toHaveBeenCalledWith(false);
    expect(runtime.systemNotifications.clear).toHaveBeenCalledExactlyOnceWith();
    expect(runtime.publishSnapshot).toHaveBeenCalledOnce();
  });
  it('counts only a real active capture task, deduplicating repeated requests for the same task', () => {
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      store: {
        audit: () => [],
        preventSystemSleep: () => false,
        builtinTerminalEnabled: () => false,
        workbenchMcpEnabled: () => false,
        autoUpdatePlugins: () => true,
        pluginDevelopmentEnabled: () => false,
        systemNotificationsEnabled: () => true,
        notificationPreferences: () => ({
          assistantCompletion: 'unfocused',
          assistantQuestion: true,
          homeReminders: 'always',
          workmateMessages: 'all',
          workmateReceipts: true,
          badgeEnabled: true,
          sound: 'default',
        }),
        languagePreference: () => 'en-US',
        themePreference: () => 'light',
        themeBindings: () => ({}),
      },
      audioService: { snapshot: () => ({ state: 'stopping', duration_ms: 0, task_id: 'capture-task' }) },
      activeTaskIds: new Map([
        ['first', 'capture-task'],
        ['second', 'capture-task'],
        ['other', 'unrelated-task'],
      ]),
      installedPlugins: [],
      updater: { snapshot: () => ({}) },
    });
    expect(runtime.snapshot().audio.relatedTaskCount).toBe(1);
    expect(runtime.snapshot().mascot.activeTaskCount).toBe(2);
    runtime.activeTaskIds.delete('first');
    runtime.activeTaskIds.delete('second');
    expect(runtime.snapshot().audio.relatedTaskCount).toBe(0);
    expect(runtime.snapshot().mascot.activeTaskCount).toBe(1);
  });

  it.each(['native-host', 'sandboxed-web'])('accepts only host-attributed audio activity for %s', async (kind) => {
    const { runtime, call } = fixture(kind);
    runtime.runtimePlugins[0].permissions = ['device.audio.capture'];
    runtime.audioService = { invoke: vi.fn() };
    await call('one', 'seed.audio', { operation: 'capture.stop', activity_task_id: 'actual-task' });
    expect(runtime.audioService.invoke).toHaveBeenCalledWith(
      { operation: 'capture.stop', activity_task_id: 'actual-task' },
      'com.example.one',
      kind === 'native-host' ? 'actual-task' : undefined,
    );
  });

  it('refreshes sandbox code registrations and withdrawals without requiring an app restart', async () => {
    const { runtime, call } = fixture();
    await call('one', 'seed.plugin-capabilities', { definitions: [] });
    expect(runtime.pluginCapabilityCatalog.publish).toHaveBeenCalledWith(runtime.runtimePlugins[0], []);
    expect(runtime.publishSnapshot).toHaveBeenCalled();
    expect(runtime.configureWorker).toHaveBeenCalledTimes(1);
  });
  it.each(['native-host', 'sandboxed-web'])('uses the same authoritative capability router for %s', async (kind) => {
    const { runtime, call } = fixture(kind);
    await call('one', 'seed.capabilities.list', {});
    expect(runtime.connector.queryPluginCapabilities).toHaveBeenCalledExactlyOnceWith('com.example.one');
    const id = crypto.randomUUID();
    runtime.connector.invokePluginCapability.mockImplementation(
      async (_owner: string, _args: unknown, _chain: unknown, signal: AbortSignal) => {
        return await new Promise((_resolve, reject) =>
          signal.addEventListener(
            'abort',
            () => reject(Object.assign(new Error('Cancelled'), { code: 'provider_cancelled' })),
            { once: true },
          ),
        );
      },
    );
    const pending = call('one', 'seed.capabilities.invoke', {
      call_id: id,
      invocation: { capability: 'probe', method: 'read', arguments: {} },
    });
    await call('two', 'seed.capabilities.cancel', { call_id: id });
    expect(runtime.connector.invokePluginCapability.mock.calls[0][3].aborted).toBe(false);
    await call('one', 'seed.capabilities.cancel', { call_id: id });
    await expect(pending).rejects.toMatchObject({ code: 'provider_cancelled' });
    expect(runtime.capabilityCalls.size).toBe(0);
  });
  it('keeps the originating trace when the native broker routes a consumed capability', async () => {
    const { runtime } = fixture('native-host');
    const trace = { trace_id: 'request-trace', span_id: 'broker-span' };
    const scopeId = crypto.randomUUID();
    await Reflect.get(runtime, 'invokePluginBroker').call(
      runtime,
      'com.example.one',
      'seed.capabilities.invoke',
      {
        call_id: crypto.randomUUID(),
        invocation: { capability: 'probe', method: 'read', arguments: {} },
        invocation_scope_id: scopeId,
      },
      undefined,
      trace,
    );
    expect(runtime.connector.invokePluginCapability).toHaveBeenCalledWith(
      'com.example.one',
      { capability: 'probe', method: 'read', arguments: {} },
      [],
      expect.any(AbortSignal),
      trace,
      scopeId,
    );
  });
  it('reports owned tasks once and cleans only that plugin on reload or process loss', async () => {
    const { runtime, call } = fixture();
    await call('one', 'seed.plugin-task', { id: 'task', phase: 'started', label: 'Work' });
    await call('two', 'seed.plugin-task', { id: 'task', phase: 'started', label: 'Other' });
    await expect(call('one', 'seed.plugin-task', { id: 'task', phase: 'started' })).rejects.toThrow('Duplicate');
    await runtime.releasePluginWork('com.example.one', true);
    expect(runtime.audioService.releasePlugin).toHaveBeenCalledExactlyOnceWith('com.example.one');
    expect(runtime.sandboxTasks.size).toBe(1);
    expect(runtime.handleWorkerEvent.mock.calls.map(([event]: any[]) => event.phase)).toEqual([
      'started',
      'started',
      'failed',
    ]);
    await call('one', 'seed.plugin-task', { id: 'task', phase: 'completed' });
    expect(runtime.handleWorkerEvent).toHaveBeenCalledTimes(3);
    await call('two', 'seed.plugin-task', { id: 'task', phase: 'completed' });
    expect(runtime.sandboxTasks.size).toBe(0);
    expect(runtime.handleWorkerEvent.mock.calls[3][0].requestId).toBe(
      runtime.handleWorkerEvent.mock.calls[1][0].requestId,
    );
  });

  it('filters authorized agent tools by process.platform and includes hidden workspace root discovery in seed.agent.tools.list', async () => {
    const { runtime } = fixture('native-host');
    runtime.store = {
      ...runtime.store,
      languagePreference: () => 'zh-CN',
    };
    const otherPlatform = process.platform === 'win32' ? 'darwin' : 'win32';
    const currentMethod = process.platform === 'win32' ? 'run_powershell_command' : 'run_bash_command';
    const alienMethod = process.platform === 'win32' ? 'run_bash_command' : 'run_powershell_command';
    const descriptors = [
      {
        id: 'files',
        version: 1,
        exposure: 'plugin',
        methods: [
          {
            name: 'list_filesystem_roots',
            risk: 'read',
            annotations: { 'agent.tool': true, 'agent.hidden': true, 'agent.workspace_roots': true },
          },
          {
            name: 'read_file',
            risk: 'read',
            annotations: { 'agent.tool': true, 'agent.workspace_scoped': true },
          },
        ],
      },
      {
        id: 'terminal',
        version: 1,
        exposure: 'plugin',
        methods: [
          {
            name: currentMethod,
            risk: 'control',
            platforms: [process.platform],
            annotations: { 'agent.tool': true, 'agent.tool_name': currentMethod },
          },
          {
            name: alienMethod,
            risk: 'control',
            platforms: [otherPlatform],
            annotations: { 'agent.tool': true, 'agent.tool_name': alienMethod },
          },
        ],
      },
    ];
    runtime.pluginCapabilityCatalog = {
      capabilities: vi.fn((plugin: { package_id: string }) => (plugin.package_id === 'com.example.one' ? descriptors : [])),
    } as unknown as PluginCapabilityCatalog;

    const listed = (await Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(
      runtime,
      'seed.agent.tools.list',
      {},
    )) as Array<{ tool_name: string }>;

    expect(listed.map((item) => item.tool_name)).toEqual([
      'files_list_filesystem_roots',
      'files_read_file',
      currentMethod,
    ]);
    expect(listed.some((item) => item.tool_name === alienMethod)).toBe(false);

    await expect(
      Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(runtime, 'seed.agent.tools.invoke', {
        provider_plugin_id: 'com.example.one',
        capability: 'terminal',
        method: alienMethod,
        arguments: { command: 'echo hi' },
      }),
    ).rejects.toMatchObject({ code: 'agent_tool_unavailable' });
  });

  it('verifies local client capability approvals for builtin.agent and forwards auth/session/approval context', async () => {
    const { runtime } = fixture('native-host');
    const { createHash, randomUUID } = await import('node:crypto');
    const { canonicalSeedCapabilityApprovalPayload } = await import('@motus-ai/seed-sdk');
    const { BUILTIN_AGENT_STORAGE_ID, LEGACY_AGENT_HARNESS_PLUGIN_ID } = await import('../shared/agent-runtime');

    runtime.consumedLocalClientApprovalIds = new Map();
    runtime.store = {
      ...runtime.store,
      hasLocalClientAuthorization: vi.fn(async (pluginId: string, authId: string) => {
        return pluginId === LEGACY_AGENT_HARNESS_PLUGIN_ID && authId === 'obsidian-auth-1';
      }),
    };

    const approvalId = randomUUID();
    const argsSha = createHash('sha256')
      .update(
        canonicalSeedCapabilityApprovalPayload({
          provider_plugin_id: 'com.example.one',
          capability: 'files',
          capability_version: 1,
          method: 'write_file',
          arguments: { path: 'a.md', content: 'x' },
        }),
      )
      .digest('hex');

    const verify = Reflect.get(runtime, 'verifyLocalClientCapabilityApproval').bind(runtime) as (
      args: Record<string, unknown>,
      consumer?: unknown,
    ) => Promise<boolean>;
    const payload = {
      consumer_plugin_id: BUILTIN_AGENT_STORAGE_ID,
      provider_plugin_id: 'com.example.one',
      capability: 'files',
      capability_version: 1,
      method: 'write_file',
      auth_id: 'obsidian-auth-1',
      arguments_sha256: argsSha,
      approval: {
        kind: 'local_client_human_once',
        id: approvalId,
        auth_id: 'obsidian-auth-1',
        provider_plugin_id: 'com.example.one',
        capability: 'files',
        capability_version: 1,
        method: 'write_file',
        arguments_sha256: argsSha,
        approved_at: new Date().toISOString(),
      },
    };
    await expect(verify(payload, undefined)).resolves.toBe(true);
    await expect(verify(payload, undefined)).resolves.toBe(false);

    runtime.pluginCapabilityCatalog = {
      capabilities: vi.fn((plugin: { package_id: string }) =>
        plugin.package_id === 'com.example.one'
          ? [
              {
                id: 'terminal',
                version: 1,
                exposure: 'plugin',
                methods: [
                  {
                    name: 'run_bash_command',
                    risk: 'control',
                    annotations: { 'agent.tool': true, 'agent.cancel_method': 'cancel' },
                  },
                  {
                    name: 'cancel',
                    risk: 'read',
                    annotations: {},
                  },
                ],
              },
            ]
          : [],
      ),
    } as unknown as PluginCapabilityCatalog;
    vi.mocked(runtime.connector.invokePluginCapability).mockResolvedValueOnce({ cancelled: true });
    await expect(
      Reflect.get(runtime, 'invokeBuiltinAgentHostService').call(runtime, 'seed.agent.tools.invoke', {
        provider_plugin_id: 'com.example.one',
        capability: 'terminal',
        method: 'cancel',
        arguments: { request_id: 'req-1' },
        auth_id: 'obsidian-auth-1',
        session_id: 'conv-1',
      }),
    ).resolves.toEqual({ cancelled: true });
    expect(runtime.connector.invokePluginCapability).toHaveBeenCalledWith(
      BUILTIN_AGENT_STORAGE_ID,
      expect.objectContaining({
        capability: 'terminal',
        method: 'cancel',
        context: { auth_id: 'obsidian-auth-1', session_id: 'conv-1' },
      }),
      [BUILTIN_AGENT_STORAGE_ID],
    );
  });

  it('supports plugin contexts.list and interactions.respond via seed.agent', async () => {
    const { runtime, call } = fixture('native-host');
    runtime.runtimePlugins[0].permissions = ['agent.sessions'];
    const agentCall = vi.fn(async (op: Record<string, unknown>) => {
      if (op.type === 'contexts.list') {
        return { contexts: [{ id: 'room-1', active: true }] };
      }
      if (op.type === 'sessions.get') {
        return {
          context_id: 'room-1',
          session_id: 'sess-1',
          pending_question: {
            question_id: 'q-1',
            run_id: 'run-1',
            created_at: new Date().toISOString(),
            questions: [
              {
                id: 'item-1',
                question: 'Choose target',
                options: [{ label: 'Option A' }, { label: 'Option B' }],
              },
            ],
          },
        };
      }
      if (op.type === 'runs.answer_question') {
        return { ok: true };
      }
      return {};
    });
    runtime.agentRuntime = { call: agentCall } as unknown as typeof runtime.agentRuntime;

    await expect(call('one', 'seed.agent', { operation: 'contexts.list' })).resolves.toEqual({
      contexts: [{ id: 'room-1', active: true }],
    });

    await expect(
      call('one', 'seed.agent', {
        operation: 'interactions.respond',
        context_id: 'room-1',
        session_id: 'sess-1',
        interaction_id: 'q-1',
        kind: 'question',
        answer: 'Option A',
      }),
    ).resolves.toEqual({ responded: true });

    expect(agentCall).toHaveBeenCalledWith({
      type: 'runs.answer_question',
      owner_id: 'com.example.one',
      run_id: 'run-1',
      question_id: 'q-1',
      answers: [{ question_id: 'item-1', question: 'Choose target', selected: ['Option A'] }],
    });

    await expect(
      call('one', 'seed.agent', {
        operation: 'interactions.respond',
        context_id: 'room-1',
        session_id: 'sess-1',
        interaction_id: 'wrong-id',
        kind: 'question',
        answer: 'Option A',
      }),
    ).rejects.toMatchObject({ code: 'invalid_request' });
  });

  it('strictly isolates dataset queries and workbench_cloud to the active organization without cross-org fallback', async () => {
    const agimxId = 'com.motusai.seed.edge.org-agimx';
    const sinnoId = 'com.motusai.seed.edge.org-sinno';
    const invokePluginCapability = vi.fn(async (_caller: string, payload: Record<string, unknown>) => {
      if (payload.method === 'get_catalog') {
        const isSinno = payload.provider_plugin_id === sinnoId;
        return {
          schema_version: 1,
          factory_name: 'MotusAI Seed Edge',
          generated_at: '2026-12-11T00:00:00.000Z',
          datasets: [
            {
              dataset_id: 'sales_order',
              display_name: isSinno ? '中研销售' : 'Agimx 销售',
              description: '',
              fields: [{ name: 'id', label: 'ID', type: 'string' }],
              operations: ['read'],
              cache_policy: { kind: 'no_store' },
            },
          ],
          relations: [],
        };
      }
      return {
        dataset_id: (payload.arguments as { datasetId?: string } | undefined)?.datasetId ?? 'sales_order',
        rows: [{ provider: payload.provider_plugin_id }],
        total: 1,
        has_more: false,
      };
    });

    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      runtimePlugins: [
        { package_id: agimxId, api_version: 2, name: { en_US: 'MotusAI Seed Edge', zh_Hans: 'MotusAI Seed Edge' } },
        { package_id: sinnoId, api_version: 2, name: { en_US: 'Sinno 数据网关', zh_Hans: 'Sinno 数据网关' } },
      ],
      installedPlugins: [
        {
          id: agimxId,
          visibility: 'organization',
          organization: { id: 'agimx', name: 'Agimx' },
          name: { en_US: 'MotusAI Seed Edge', zh_Hans: 'MotusAI Seed Edge' },
        },
        {
          id: sinnoId,
          visibility: 'organization',
          organization: { id: 'sinno', name: 'Sinno' },
          name: { en_US: 'Sinno 数据网关', zh_Hans: 'Sinno 数据网关' },
        },
      ],
      pluginManagedEntitlements: new Map([
        [agimxId, { organizationId: 'agimx', organizationName: 'Agimx', displayName: 'MotusAI Seed Edge' }],
        [sinnoId, { organizationId: 'sinno', organizationName: 'Sinno', displayName: 'Sinno 数据网关' }],
      ]),
      debugCatalogOrganizations: [],
      workbenchDatasetCatalogCache: null,
      startupPluginsReady: Promise.resolve(),
      waitForPluginServices: vi.fn(async () => undefined),
      pluginIsAuthorized: vi.fn(() => true),
      isPlatformStaff: () => true,
      activeOrganizationId: 'sinno',
      pluginCapabilityCatalog: {
        capabilities: () => [
          { id: 'enterprise_data', methods: [{ name: 'get_catalog' }, { name: 'query_dataset' }] },
          { id: 'workbench_cloud', methods: [{ name: 'list_workbenches' }] },
        ],
      },
      connector: { invokePluginCapability },
      workbenchRuntime: { call: vi.fn(async () => undefined) },
      store: { languagePreference: () => 'zh-CN' },
      diagnostics: { record: vi.fn() },
    });

    const catalog = await runtime.workbenchListDatasets({ refresh: true });
    expect(catalog.datasets.map((d: { providerPluginId: string; datasetId: string }) => `${d.providerPluginId}:${d.datasetId}`)).toEqual([
      `${sinnoId}:sales_order`,
    ]);

    const invokeWorkbenchHost = Reflect.get(SeedRuntime.prototype, 'invokeWorkbenchHostService').bind(runtime);
    await invokeWorkbenchHost('seed.workbench.dataset.query', {
      dataset_id: 'sales_order',
      query: {},
    });
    expect(invokePluginCapability).toHaveBeenLastCalledWith(
      'builtin.workbench',
      expect.objectContaining({ provider_plugin_id: sinnoId, capability: 'enterprise_data', method: 'query_dataset' }),
      ['builtin.workbench'],
    );

    // Explicit foreign providerPluginId must reject rather than falling back to active org connector
    await expect(
      invokeWorkbenchHost('seed.workbench.dataset.query', {
        dataset_id: 'sales_order',
        provider_plugin_id: agimxId,
        query: {},
      }),
    ).rejects.toMatchObject({ code: 'enterprise_connector_unavailable' });

    await expect(
      invokeWorkbenchHost('seed.workbench.cloud', {
        method: 'list_workbenches',
        providerPluginId: agimxId,
        arguments: {},
      }),
    ).rejects.toMatchObject({ code: 'workbench_cloud_unavailable' });
  });

  it('scopes authorized agent tool entries to the active organization', async () => {
    const orgAId = 'com.motusai.seed.edge.org-11111111-1111-4111-8111-111111111111';
    const orgBId = 'com.motusai.seed.edge.org-22222222-2222-4222-8222-222222222222';
    const sharedCapabilities = [
      {
        id: 'enterprise_data',
        version: '1.0.0',
        exposure: 'agent',
        description: { en_US: 'Enterprise Catalog', zh_Hans: '企业数据目录' },
        methods: [
          {
            name: 'catalog',
            risk: 'read',
            display_name: { en_US: 'Catalog', zh_Hans: '数据目录' },
            description: { en_US: 'List datasets', zh_Hans: '读取目录' },
            annotations: { 'agent.tool': true, 'agent.tool_name': 'seed_edge_catalog' },
          },
        ],
      },
    ];
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      runtimePlugins: [
        { package_id: orgAId, api_version: 2, runtime_kind: 'sandboxed-web', has_service: true, permissions: [] },
        { package_id: orgBId, api_version: 2, runtime_kind: 'sandboxed-web', has_service: true, permissions: [] },
      ],
      pluginCapabilityCatalog: { capabilities: () => sharedCapabilities },
      pluginIsAuthorized: () => true,
      isPlatformStaff: () => true,
      activeOrganizationId: '22222222-2222-4222-8222-222222222222',
      store: { languagePreference: () => 'zh-CN' },
    });

    const invokeBuiltIn = Reflect.get(SeedRuntime.prototype, 'invokeBuiltinAgentHostService').bind(runtime);
    const list = (await invokeBuiltIn('seed.agent.tools.list', {})) as Array<{
      tool_name: string;
      provider_plugin_id: string;
    }>;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      tool_name: 'seed_edge_catalog',
      provider_plugin_id: orgBId,
    });
  });

  it('wraps built-in seed.native.invoke responses and errors with billing receipt when include_billing is true', async () => {
    const { runtime } = fixture('native-host');
    const { BUILTIN_FILES_PLUGIN_ID } = await import('../shared/builtin-capabilities');
    const { BuiltinCapabilityRegistry } = await import('./builtin-capabilities');

    const builtinFilesDef = {
      package_id: BUILTIN_FILES_PLUGIN_ID,
      api_version: 2,
      runtime_kind: 'native-host',
      has_service: true,
      permissions: [],
    };
    runtime.runtimePlugins.push(builtinFilesDef);
    runtime.stopping = false;
    runtime.builtinCapabilities = {
      isBuiltin: (id: string) => id === BUILTIN_FILES_PLUGIN_ID,
      invoke: vi
        .fn()
        .mockResolvedValueOnce([{ id: 'filesystem-0', display_path: '/' }])
        .mockResolvedValueOnce([{ id: 'filesystem-0', display_path: '/' }])
        .mockRejectedValueOnce(Object.assign(new Error('No such file'), { code: 'file_not_found' })),
    } as unknown as InstanceType<typeof BuiltinCapabilityRegistry>;

    const invokeNativeHost = Reflect.get(runtime, 'invokeNativeHostCapability').bind(runtime) as (
      args: Record<string, unknown>,
    ) => Promise<unknown>;

    await expect(
      invokeNativeHost({
        package_id: BUILTIN_FILES_PLUGIN_ID,
        capability: 'files',
        method: 'list_filesystem_roots',
        invocation: { request_id: 'r-1', arguments: {} },
        include_billing: true,
      }),
    ).resolves.toEqual({
      result: [{ id: 'filesystem-0', display_path: '/' }],
      billing: { version: 1, complete: true, charges: [] },
    });

    await expect(
      invokeNativeHost({
        package_id: BUILTIN_FILES_PLUGIN_ID,
        capability: 'files',
        method: 'list_filesystem_roots',
        invocation: { request_id: 'r-2', arguments: {} },
        include_billing: false,
      }),
    ).resolves.toEqual([{ id: 'filesystem-0', display_path: '/' }]);

    await expect(
      invokeNativeHost({
        package_id: BUILTIN_FILES_PLUGIN_ID,
        capability: 'files',
        method: 'read_file',
        invocation: { request_id: 'r-3', arguments: { root_id: 'filesystem-0', path: 'missing.md' } },
        include_billing: true,
      }),
    ).rejects.toMatchObject({
      code: 'file_not_found',
      billing: { version: 1, complete: true, charges: [] },
    });
  });

  it('accepts built-in workbench host one-time capability approval and rejects replays or forged authIds', async () => {
    const { runtime } = fixture('native-host');
    const { createHash, randomUUID } = await import('node:crypto');
    const { canonicalSeedCapabilityApprovalPayload } = await import('@motus-ai/seed-sdk');
    const { BUILTIN_AGENT_STORAGE_ID } = await import('../shared/agent-runtime');

    runtime.consumedLocalClientApprovalIds = new Map();
    runtime.store = {
      ...runtime.store,
      hasLocalClientAuthorization: vi.fn(async () => false),
    };
    const workbenchApprovalAuthId = `workbench-host:${randomUUID()}`;
    runtime.workbenchApprovalAuthId = workbenchApprovalAuthId;

    const wbApprovalId = randomUUID();
    const wbArgsSha = createHash('sha256')
      .update(
        canonicalSeedCapabilityApprovalPayload({
          provider_plugin_id: 'com.motusai.seed.email',
          capability: 'email',
          capability_version: 1,
          method: 'send',
          arguments: { to: 'lead@example.com' },
        }),
      )
      .digest('hex');
    const wbPayload = {
      consumer_plugin_id: BUILTIN_AGENT_STORAGE_ID,
      provider_plugin_id: 'com.motusai.seed.email',
      capability: 'email',
      capability_version: 1,
      method: 'send',
      auth_id: workbenchApprovalAuthId,
      arguments_sha256: wbArgsSha,
      approval: {
        kind: 'local_client_human_once',
        id: wbApprovalId,
        auth_id: workbenchApprovalAuthId,
        provider_plugin_id: 'com.motusai.seed.email',
        capability: 'email',
        capability_version: 1,
        method: 'send',
        arguments_sha256: wbArgsSha,
        approved_at: new Date().toISOString(),
      },
    };
    const verify = Reflect.get(runtime, 'verifyLocalClientCapabilityApproval').bind(runtime) as (
      args: Record<string, unknown>,
      consumer?: unknown,
    ) => Promise<boolean>;
    await expect(verify(wbPayload, undefined)).resolves.toBe(true);
    await expect(verify(wbPayload, undefined)).resolves.toBe(false);
    await expect(
      verify(
        {
          ...wbPayload,
          auth_id: 'workbench-host:forged',
          approval: { ...wbPayload.approval, id: randomUUID(), auth_id: 'workbench-host:forged' },
        },
        undefined,
      ),
    ).resolves.toBe(false);
  });

  it('merges org-scoped managed collections into workbenchListDatasets and routes item queries via edge_command', async () => {
    const pluginId = 'com.motusai.seed.edge.org-epl';
    const invokePluginCapability = vi.fn(
      async (_caller: string, req: { capability: string; method: string; arguments: Record<string, unknown> }) => {
        if (req.capability === 'enterprise_data' && req.method === 'get_catalog') {
          return {
            factory_id: 'epl',
            datasets: [
              {
                dataset_id: 'epl_sap_machine_list',
                display_name: 'EPL SAP · 机台清单',
                operations: ['read', 'aggregate'],
                fields: [{ name: 'machine_no', label: '机台', type: 'string' }],
                cache_policy: { kind: 'no_store' },
              },
            ],
          };
        }
        if (req.capability === 'workbench_cloud' && req.method === 'get_unified_catalog') {
          return {
            managed_collections: [
              {
                key: 'org.mold_machine_maps',
                display_name: '模具-机台适用表',
                description: '企业共享模具映射表',
                scope: 'org',
                operations: ['read', 'aggregate', 'create', 'update', 'delete'],
                fields: [{ name: 'mold_code', label: '模具编码', type: 'string' }],
              },
              {
                key: 'wb_6a6af81b.epl_edge_version',
                display_name: '排产版本',
                scope: 'workbench',
                operations: ['read'],
                fields: [],
              },
            ],
          };
        }
        if (req.capability === 'workbench_cloud' && req.method === 'edge_command') {
          return {
            collection: 'org.mold_machine_maps',
            kind: 'managed_collection',
            rows: [{ id: 'row-1', mold_code: 'M-001' }],
            total: 1,
            has_more: false,
          };
        }
        return null;
      },
    );

    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      runtimePlugins: [
        {
          package_id: pluginId,
          api_version: 2,
          runtime_kind: 'sandboxed-web',
          has_service: true,
          permissions: [],
          name: { en_US: 'EPL 数据网关', zh_Hans: 'EPL 数据网关' },
        },
      ],
      installedPlugins: [
        {
          id: pluginId,
          visibility: 'organization',
          organization: { id: 'epl', name: '爱索尔' },
          name: { en_US: 'EPL 数据网关', zh_Hans: 'EPL 数据网关' },
        },
      ],
      pluginManagedEntitlements: new Map([
        [pluginId, { organizationId: 'epl', organizationName: '爱索尔', displayName: 'EPL 数据网关' }],
      ]),
      debugCatalogOrganizations: [],
      workbenchDatasetCatalogCache: null,
      startupPluginsReady: Promise.resolve(),
      waitForPluginServices: vi.fn(async () => undefined),
      pluginIsAuthorized: vi.fn(() => true),
      isPlatformStaff: () => true,
      activeOrganizationId: 'epl',
      pluginCapabilityCatalog: {
        capabilities: () => [
          { id: 'enterprise_data', methods: [{ name: 'get_catalog' }, { name: 'query_dataset' }] },
          {
            id: 'workbench_cloud',
            methods: [{ name: 'get_unified_catalog' }, { name: 'edge_command' }],
          },
        ],
      },
      connector: { invokePluginCapability },
      workbenchRuntime: { call: vi.fn(async () => undefined) },
      store: { languagePreference: () => 'zh-CN' },
      diagnostics: { record: vi.fn() },
    });

    const catalog = await runtime.workbenchListDatasets({ refresh: true });
    expect(catalog.datasets.map((d: { datasetId: string; sourceKind?: string }) => [d.datasetId, d.sourceKind])).toEqual([
      ['epl_sap_machine_list', undefined],
      ['org.mold_machine_maps', 'managed_collection'],
    ]);
    const orgCol = catalog.datasets.find((d: { datasetId: string }) => d.datasetId === 'org.mold_machine_maps');
    expect(orgCol?.collectionScope).toBe('org');
    expect(orgCol?.managedOperations).toEqual(['read', 'aggregate', 'create', 'update', 'delete']);

    const invokeWorkbenchHost = Reflect.get(SeedRuntime.prototype, 'invokeWorkbenchHostService').bind(runtime);
    const preview = await invokeWorkbenchHost('seed.workbench.dataset.query', {
      dataset_id: 'org.mold_machine_maps',
      query: { page: 1, page_size: 5 },
    });
    expect(invokePluginCapability).toHaveBeenLastCalledWith(
      'builtin.workbench',
      expect.objectContaining({
        provider_plugin_id: pluginId,
        capability: 'workbench_cloud',
        method: 'edge_command',
        arguments: expect.objectContaining({
          command: expect.objectContaining({
            type: 'items.query',
            collection: 'org.mold_machine_maps',
          }),
        }),
      }),
      ['builtin.workbench'],
    );
    expect(preview).toMatchObject({
      dataset_id: 'org.mold_machine_maps',
      rows: [{ id: 'row-1', mold_code: 'M-001' }],
      total: 1,
    });
  });

  it('proxies seed.workbench.npm_fetch via Electron net.fetch for allowlisted registries and blocks unsafe hosts', async () => {
    vi.mocked(net.fetch).mockReset();
    vi.mocked(net.fetch).mockResolvedValue(
      new Response(JSON.stringify({ name: 'exceljs', 'dist-tags': { latest: '4.4.0' } }), {
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/json' },
      }),
    );

    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      startupPluginsReady: Promise.resolve(),
      waitForPluginServices: vi.fn(async () => undefined),
    });
    const invokeWorkbenchHost = Reflect.get(SeedRuntime.prototype, 'invokeWorkbenchHostService').bind(runtime);

    const okRes = (await invokeWorkbenchHost('seed.workbench.npm_fetch', {
      url: 'https://registry.npmmirror.com/exceljs',
      accept: 'application/json',
    })) as { status: number; bodyBase64: string };
    expect(okRes.status).toBe(200);
    expect(JSON.parse(Buffer.from(okRes.bodyBase64, 'base64').toString('utf8'))).toMatchObject({
      name: 'exceljs',
    });
    expect(vi.mocked(net.fetch)).toHaveBeenCalledWith(
      'https://registry.npmmirror.com/exceljs',
      expect.objectContaining({ method: 'GET', redirect: 'follow' }),
    );

    await expect(
      invokeWorkbenchHost('seed.workbench.npm_fetch', { url: 'http://registry.npmmirror.com/exceljs' }),
    ).rejects.toMatchObject({ code: 'forbidden_npm_url' });

    await expect(
      invokeWorkbenchHost('seed.workbench.npm_fetch', { url: 'https://127.0.0.1/exceljs' }),
    ).rejects.toMatchObject({ code: 'forbidden_npm_host' });

    await expect(
      invokeWorkbenchHost('seed.workbench.npm_fetch', { url: 'https://localhost/exceljs' }),
    ).rejects.toMatchObject({ code: 'forbidden_npm_host' });

    await expect(
      invokeWorkbenchHost('seed.workbench.npm_fetch', { url: 'https://evil.example.com/exceljs.tgz' }),
    ).rejects.toMatchObject({ code: 'forbidden_npm_host' });
  });

  it('discovers generic mention.source plugins, isolates failures, and hydrates resource attachments via mention.resolve', async () => {
    const invokePluginCapability = vi.fn(async (_caller: string, req: Record<string, unknown>) => {
      if (req.provider_plugin_id === 'com.example.notes' && req.method === 'list_items') {
        const reqArgs = (req.arguments ?? {}) as Record<string, unknown>;
        if (reqArgs.mode === 'hierarchy') {
          if (reqArgs.parent_id === 'docs') {
            return {
              status: 'ready',
              items: [
                {
                  id: 'docs/plan.md',
                  kind: 'item',
                  label: '项目规划',
                  subtitle: 'docs',
                  badge: '12-24',
                },
              ],
            };
          }
          return {
            status: 'ready',
            items: [{ id: 'docs', kind: 'folder', label: 'docs', has_children: true }],
          };
        }
        return {
          status: 'ready',
          items: [
            {
              id: 'docs/plan.md',
              label: '项目规划',
              subtitle: 'docs',
              badge: '12-24',
              uri: 'notes://docs/plan.md',
            },
          ],
        };
      }
      if (req.provider_plugin_id === 'com.example.notes' && req.method === 'read_item') {
        return {
          id: 'docs/plan.md',
          label: '项目规划',
          subtitle: 'docs',
          mime_type: 'text/markdown',
          content: '# 项目规划\n\n第一阶段完成插件扩展协议。',
          truncated: false,
          uri: 'notes://docs/plan.md',
        };
      }
      if (req.provider_plugin_id === 'com.example.broken' && req.method === 'list_items') {
        throw Object.assign(new Error('请先选择知识库'), { code: 'not_configured' });
      }
      return null;
    });

    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      startupPluginsReady: Promise.resolve(),
      waitForWorkbenchPluginsReady: vi.fn(async () => undefined),
      pluginIsAuthorized: vi.fn(() => true),
      runtimePlugins: [
        {
          package_id: 'com.example.notes',
          name: { zh_Hans: '外部笔记', en_US: 'External Notes' },
          icon_data_url: 'data:image/svg+xml;base64,AAA',
        },
        {
          package_id: 'com.example.broken',
          name: 'Broken Provider',
        },
      ],
      pluginCapabilityCatalog: {
        capabilities: (plugin: { package_id: string }) => {
          if (plugin.package_id === 'com.example.notes') {
            return [
              {
                id: 'notes',
                exposure: 'plugin',
                methods: [
                  {
                    name: 'list_items',
                    annotations: {
                      'mention.source': true,
                      'mention.source_label': 'Notes',
                      'mention.supports_search': true,
                      'mention.supports_hierarchy': true,
                      'mention.resolve_method': 'read_item',
                    },
                  },
                  {
                    name: 'read_item',
                    annotations: { 'mention.resolve': true },
                  },
                ],
              },
            ];
          }
          return [
            {
              id: 'broken',
              exposure: 'plugin',
              methods: [
                {
                  name: 'list_items',
                  annotations: {
                    'mention.source': true,
                    'mention.source_label': 'Broken',
                  },
                },
              ],
            },
          ];
        },
      },
      connector: { invokePluginCapability },
      store: { languagePreference: () => 'zh-CN' },
      diagnostics: { record: vi.fn() },
    });

    const catalog = await runtime.workbenchListMentionSources({ refresh: true });
    expect(catalog.sources).toHaveLength(2);
    const notesSource = catalog.sources.find(
      (entry: { source: { providerPluginId: string } }) => entry.source.providerPluginId === 'com.example.notes',
    );
    const brokenSource = catalog.sources.find(
      (entry: { source: { providerPluginId: string } }) => entry.source.providerPluginId === 'com.example.broken',
    );
    expect(notesSource).toMatchObject({
      status: 'ready',
      source: {
        sourceKey: 'com.example.notes/notes/list_items',
        providerName: '外部笔记',
        tabLabel: 'Notes',
        resolveMethod: 'read_item',
        supportsHierarchy: true,
        iconDataUrl: 'data:image/svg+xml;base64,AAA',
      },
      items: [
        expect.objectContaining({
          itemId: 'docs/plan.md',
          label: '项目规划',
          subtitle: 'docs',
        }),
      ],
    });
    expect(brokenSource).toMatchObject({
      status: 'unconfigured',
      items: [],
      message: '请先选择知识库',
    });

    const treeRoot = await runtime.workbenchListMentionSources({
      sourceKey: 'com.example.notes/notes/list_items',
      mode: 'hierarchy',
      parentId: '',
    });
    expect(treeRoot.sources[0]?.items).toEqual([
      expect.objectContaining({
        itemId: 'docs',
        itemKind: 'folder',
        hasChildren: true,
        label: 'docs',
      }),
    ]);

    const treeChild = await runtime.workbenchListMentionSources({
      sourceKey: 'com.example.notes/notes/list_items',
      mode: 'hierarchy',
      parentId: 'docs',
    });
    expect(treeChild.sources[0]?.items).toEqual([
      expect.objectContaining({
        itemId: 'docs/plan.md',
        label: '项目规划',
      }),
    ]);

    const hydrate = Reflect.get(SeedRuntime.prototype, 'hydrateWorkbenchReferenceAttachments').bind(runtime);
    const hydrated = await hydrate(
      [
        {
          kind: 'resource',
          refId: 'com.example.notes/notes/list_items::docs%2Fplan.md',
          sourceKey: 'com.example.notes/notes/list_items',
          providerPluginId: 'com.example.notes',
          providerName: '外部笔记',
          tabLabel: 'Notes',
          itemId: 'docs/plan.md',
          label: '项目规划',
        },
      ],
      'workbench-build',
    );
    expect(hydrated).toHaveLength(1);
    expect(hydrated[0]).toMatchObject({
      kind: 'resource',
      mimeType: 'text/markdown',
      content: '# 项目规划\n\n第一阶段完成插件扩展协议。',
      uri: 'notes://docs/plan.md',
    });
  });
});

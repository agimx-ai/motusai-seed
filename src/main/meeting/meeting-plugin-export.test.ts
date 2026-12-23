import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dialog, shell } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedPluginRuntimeDefinition } from '../../shared/contracts';
import type { MeetingExportPayload, MeetingExporterTarget, MeetingSettings } from '../../shared/meeting';
import { BUILTIN_RECORDING_PLUGIN_ID } from '../../shared/builtin-capabilities';
import { BuiltinCapabilityRegistry } from '../builtin-capabilities';
import { PluginCapabilityCatalog } from '../plugins/plugin-capability-catalog';
import { PluginEventBroker } from '../plugins/plugin-event-broker';
import { MeetingManager } from './meeting-manager';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd() },
  BrowserWindow: class {},
  dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn(async () => undefined), showItemInFolder: vi.fn() },
}));

function makeManager(options: {
  dir: string;
  exporters?: MeetingExporterTarget[];
  settings?: Partial<MeetingSettings>;
  invokeExporter?: (
    target: MeetingExporterTarget,
    payload: MeetingExportPayload,
  ) => Promise<{ label?: string; external_id?: string | null; external_url?: string | null; local_path?: string | null }>;
  publishPluginEvent?: (eventName: 'meeting.completed' | 'meeting.summarized', data: Record<string, unknown>) => Promise<void>;
}) {
  let currentSettings: MeetingSettings = {
    preferredExportTarget: 'markdown',
    defaultSource: 'microphone',
    ...options.settings,
  };
  const fakeStore = {
    meetingSettings: () => ({ ...currentSettings }),
    setMeetingSettings: async (patch: Partial<MeetingSettings>) => {
      currentSettings = { ...currentSettings, ...patch };
      return { ...currentSettings };
    },
    activeOrganizationId: () => null,
  };
  const manager = new MeetingManager({
    userDataPath: options.dir,
    store: fakeStore as never,
    audioService: {
      startSession: vi.fn(),
    } as never,
    creditBilling: {} as never,
    seedCloudUrl: 'https://seed.test',
    getAccessToken: async () => 'token',
    getCurrentUser: () => null,
    getLocale: () => 'zh-CN',
    resolveTranscriptionPluginVersion: async () => '1.0.0',
    runAI: async () => ({
      object: {
        title: 'Summary Title',
        overview: 'Summary overview',
        topics: [{ heading: 'Topic 1', items: [{ label: 'Point', detail: 'Detail' }] }],
        action_items: [],
      },
      raw_text: '{}',
    }),
    emitEvent: () => undefined,
    listExporters: () => options.exporters ?? [],
    invokeExporter: options.invokeExporter,
    publishPluginEvent: options.publishPluginEvent,
  });
  manager.initialize();
  return manager;
}

describe('meeting plugin export & lifecycle events', () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.clearAllMocks();
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('publishes builtin.recording meeting.completed and meeting.summarized events through PluginEventBroker', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-meeting-events-'));
    dirs.push(dir);
    const registry = new BuiltinCapabilityRegistry({ fileBroker: {} as never, dataRoot: dir });
    const recordingProvider = registry
      .runtimeDefinitions({ appVersion: '1.0.0', terminalEnabled: false })
      .find((item) => item.package_id === BUILTIN_RECORDING_PLUGIN_ID)!;

    const subscriber: SeedPluginRuntimeDefinition = {
      api_version: 2,
      has_service: true,
      resources: [],
      sdk_manifest: {
        id: 'com.example.subscriber',
        name: 'Subscriber',
        version: '1.0.0',
        minAppVersion: '0.0.0',
        description: 'Subscribes to meeting events',
        author: 'Test',
      },
      package_id: 'com.example.subscriber',
      version: '1.0.0',
      publisher_type: 'official',
      runtime_kind: 'native-host',
      root_path: '',
      entry_path: '',
      sidecars: [],
      permissions: [],
      consumes: [
        {
          capability: 'recording',
          events: ['meeting.completed', 'meeting.summarized'],
        },
      ],
      capabilities: [],
    };

    const catalog = new PluginCapabilityCatalog();
    catalog.publish(recordingProvider, registry.capabilityDefinitions(BUILTIN_RECORDING_PLUGIN_ID));
    const broker = new PluginEventBroker(() => [recordingProvider, subscriber], catalog);

    const completedSub = (await broker.invoke(subscriber.package_id, {
      operation: 'subscribe',
      subscription: {
        provider_plugin_id: BUILTIN_RECORDING_PLUGIN_ID,
        capability: 'recording',
        event: 'meeting.completed',
        version: 1,
      },
    })) as { id: string };
    const summarizedSub = (await broker.invoke(subscriber.package_id, {
      operation: 'subscribe',
      subscription: {
        provider_plugin_id: BUILTIN_RECORDING_PLUGIN_ID,
        capability: 'recording',
        event: 'meeting.summarized',
        version: 1,
      },
    })) as { id: string };

    const samplePayload = {
      meeting_id: 'm-evt-1',
      title: 'Event Test',
      status: 'completed',
      source: 'microphone',
      duration_ms: 12000,
      has_summary: true,
      segment_count: 3,
      created_at: '2026-12-19T01:00:00.000Z',
      ended_at: '2026-12-19T01:00:12.000Z',
    };

    await broker.invoke(BUILTIN_RECORDING_PLUGIN_ID, {
      operation: 'publish',
      publication: {
        capability: 'recording',
        event: 'meeting.completed',
        version: 1,
        data: samplePayload,
      },
    });
    await broker.invoke(BUILTIN_RECORDING_PLUGIN_ID, {
      operation: 'publish',
      publication: {
        capability: 'recording',
        event: 'meeting.summarized',
        version: 1,
        data: samplePayload,
      },
    });

    const completedDelivery = (await broker.invoke(subscriber.package_id, {
      operation: 'next',
      id: completedSub.id,
    })) as { done: boolean; event: { event: string; data: typeof samplePayload } };
    const summarizedDelivery = (await broker.invoke(subscriber.package_id, {
      operation: 'next',
      id: summarizedSub.id,
    })) as { done: boolean; event: { event: string; data: typeof samplePayload } };

    expect(completedDelivery.done).toBe(false);
    expect(completedDelivery.event.event).toBe('meeting.completed');
    expect(completedDelivery.event.data.meeting_id).toBe('m-evt-1');
    expect(summarizedDelivery.done).toBe(false);
    expect(summarizedDelivery.event.event).toBe('meeting.summarized');
    expect(summarizedDelivery.event.data.has_summary).toBe(true);
  });

  it('persists export success, passes previous_export on re-export, and records failures cleanly', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-meeting-export-'));
    dirs.push(dir);
    const exporter: MeetingExporterTarget = {
      target_key: 'com.example.docs/export/sync',
      provider_plugin_id: 'com.example.docs',
      provider_name: 'Docs',
      capability: 'export',
      method: 'sync',
      label: 'Docs Sync',
      supports_auto: true,
    };
    const seenPayloads: MeetingExportPayload[] = [];
    let shouldFail = false;

    const manager = makeManager({
      dir,
      exporters: [exporter],
      invokeExporter: async (_target, payload) => {
        seenPayloads.push(payload);
        if (shouldFail) throw new Error('network_timeout');
        return {
          label: 'Team Docs',
          external_id: 'doc-42',
          external_url: 'https://docs.example.com/42',
        };
      },
    });

    const record = manager.meetingStore.create({ title: 'Sync Test', source: 'microphone', status: 'completed' });
    const first = await manager.exportToPlugin(record.id, exporter.target_key);
    expect(first?.meeting.exports).toHaveLength(1);
    expect(first?.meeting.exports[0]?.status).toBe('succeeded');
    expect(first?.meeting.exports[0]?.target_label).toBe('Team Docs');
    expect(first?.meeting.exports[0]?.external_id).toBe('doc-42');
    expect(seenPayloads[0]?.previous_export).toBeUndefined();
    expect(manager.snapshot().settings.preferredExportTarget).toBe(exporter.target_key);

    // Second export passes previous_export
    await manager.exportToPlugin(record.id, exporter.target_key);
    expect(seenPayloads[1]?.previous_export?.external_id).toBe('doc-42');

    // Failing re-export records failure while preserving prior external metadata
    shouldFail = true;
    await expect(manager.exportToPlugin(record.id, exporter.target_key)).rejects.toThrow('network_timeout');
    const afterFail = manager.get(record.id)!;
    expect(afterFail.meeting.exports[0]?.status).toBe('failed');
    expect(afterFail.meeting.exports[0]?.error_message).toBe('network_timeout');
    expect(afterFail.meeting.exports[0]?.external_id).toBe('doc-42');
    expect(afterFail.meeting.exports[0]?.external_url).toBe('https://docs.example.com/42');

    await manager.destroy();
  });

  it('records markdown exports and updates preferredExportTarget only after a confirmed save', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-meeting-md-export-'));
    dirs.push(dir);
    const manager = makeManager({
      dir,
      settings: { preferredExportTarget: 'plugin:docs::meeting.export:save' },
    });

    const record = manager.meetingStore.create({ title: 'MD Save Test', source: 'microphone', status: 'completed' });
    const showSaveDialogMock = vi.mocked(dialog.showSaveDialog);

    // Cancel save dialog -> returns null, no export record, global preference untouched
    showSaveDialogMock.mockResolvedValueOnce({ canceled: true, filePath: '' });
    const canceled = await manager.exportMarkdownFile(record.id);
    expect(canceled).toBeNull();
    expect(manager.get(record.id)?.meeting.exports).toHaveLength(0);
    expect(manager.snapshot().settings.preferredExportTarget).toBe('plugin:docs::meeting.export:save');

    // Confirm save dialog -> writes file, records builtin markdown export, updates preference
    const targetPath = join(dir, 'exported-meeting.md');
    showSaveDialogMock.mockResolvedValueOnce({ canceled: false, filePath: targetPath });
    const saved = await manager.exportMarkdownFile(record.id);
    expect(saved).toEqual({ filePath: targetPath });
    expect(existsSync(targetPath)).toBe(true);
    expect(readFileSync(targetPath, 'utf8')).toContain('MD Save Test');
    const updated = manager.get(record.id)!;
    expect(updated.meeting.exports).toHaveLength(1);
    expect(updated.meeting.exports[0]?.target_key).toBe('markdown');
    expect(updated.meeting.exports[0]?.provider_plugin_id).toBe('builtin');
    expect(updated.meeting.exports[0]?.status).toBe('succeeded');
    expect(updated.meeting.exports[0]?.local_path).toBe(targetPath);
    expect(manager.snapshot().settings.preferredExportTarget).toBe('markdown');

    await manager.destroy();
  });

  it('publishes meeting.summarized on summarize() and serves canonical payload via recording.get', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-meeting-get-event-'));
    dirs.push(dir);
    const published: Array<{ eventName: string; data: Record<string, unknown> }> = [];
    const manager = makeManager({
      dir,
      publishPluginEvent: async (eventName, data) => {
        published.push({ eventName, data });
      },
    });

    const record = manager.meetingStore.create({ title: 'Summary Hook Test', source: 'microphone', status: 'completed' });
    manager.meetingStore.appendSegment({
      meeting_id: record.id,
      speaker_index: 1,
      speaker_name: 'Alice',
      start_ms: 0,
      end_ms: 4000,
      text: '确认新的导出下拉按钮交互。',
      is_final: true,
    });

    await manager.summarize(record.id);
    expect(published).toHaveLength(1);
    expect(published[0]?.eventName).toBe('meeting.summarized');
    expect(published[0]?.data.meeting_id).toBe(record.id);
    expect(published[0]?.data.has_summary).toBe(true);

    const payload = (await manager.handleCapabilityInvoke('get', {
      meeting_id: record.id,
    })) as MeetingExportPayload;
    expect(payload.meeting_id).toBe(record.id);
    expect(payload.summary?.title).toBe('Summary Title');
    expect(payload.segments).toHaveLength(1);
    expect(payload.markdown).toContain('seed_meeting_id:');

    await manager.destroy();
  });

  it('records exporter receipts via recording.record_export and exposes previous_export on recording.get', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-meeting-record-export-'));
    dirs.push(dir);
    const exporter: MeetingExporterTarget = {
      target_key: 'com.example.notes/notes/export_meeting',
      provider_plugin_id: 'com.example.notes',
      provider_name: 'Notes',
      capability: 'notes',
      method: 'export_meeting',
      label: 'Notes',
      supports_auto: true,
    };
    const manager = makeManager({ dir, exporters: [exporter] });
    const record = manager.meetingStore.create({ title: 'Auto Sync', source: 'microphone', status: 'completed' });

    // Non-plugin or unregistered exporter callers are rejected
    await expect(
      manager.handleCapabilityInvoke('record_export', {
        meeting_id: record.id,
        capability: 'notes',
        method: 'export_meeting',
      }),
    ).rejects.toMatchObject({ code: 'meeting_exporter_unauthorized' });
    await expect(
      manager.handleCapabilityInvoke(
        'record_export',
        { meeting_id: record.id, capability: 'notes', method: 'export_meeting' },
        'com.example.other',
      ),
    ).rejects.toMatchObject({ code: 'meeting_exporter_unavailable' });

    const recorded = await manager.handleCapabilityInvoke(
      'record_export',
      {
        meeting_id: record.id,
        capability: 'notes',
        method: 'export_meeting',
        label: 'Notes',
        status: 'succeeded',
        external_id: 'Meetings/auto.md',
        external_url: 'obsidian://open?path=%2Ftmp%2Fauto.md',
        local_path: '/tmp/auto.md',
      },
      'com.example.notes',
    );
    expect(recorded).toEqual({ ok: true, target_key: exporter.target_key });

    const detail = manager.get(record.id)!;
    expect(detail.meeting.exports).toHaveLength(1);
    expect(detail.meeting.exports[0]).toMatchObject({
      target_key: exporter.target_key,
      status: 'succeeded',
      local_path: '/tmp/auto.md',
    });

    // Subsequent recording.get from that plugin receives its own previous_export
    const forPlugin = (await manager.handleCapabilityInvoke(
      'get',
      { meeting_id: record.id },
      'com.example.notes',
    )) as MeetingExportPayload;
    expect(forPlugin.previous_export?.local_path).toBe('/tmp/auto.md');

    // Other callers do not receive another plugin's previous_export
    const forOther = (await manager.handleCapabilityInvoke(
      'get',
      { meeting_id: record.id },
      'com.example.other',
    )) as MeetingExportPayload;
    expect(forOther.previous_export).toBeUndefined();

    await manager.destroy();
  });

  it('validates external URL schemes and rejects unsafe URLs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-meeting-url-'));
    dirs.push(dir);
    const manager = makeManager({ dir });

    await expect(manager.openExternalUrl('https://docs.example.com/a')).resolves.toEqual({ ok: true });
    await expect(manager.openExternalUrl('obsidian://open?path=%2Ftmp%2Fa.md')).resolves.toEqual({ ok: true });
    expect(shell.openExternal).toHaveBeenCalledTimes(2);

    await expect(manager.openExternalUrl('file:///etc/passwd')).rejects.toThrow();
    await expect(manager.openExternalUrl('javascript:alert(1)')).rejects.toThrow();
    await expect(manager.openExternalUrl('https://user:pass@example.com/secret')).rejects.toThrow();
    await expect(manager.openExternalUrl('https://example.com/\nnewline')).rejects.toThrow();

    await manager.destroy();
  });
});

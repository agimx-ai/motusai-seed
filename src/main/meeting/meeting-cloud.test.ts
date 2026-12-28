import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedEvent } from '../../shared/contracts';
import type { MeetingCloudStatus, MeetingDetail, SharedMeetingSummary } from '../../shared/meeting';
import { MeetingCloudService, computeMeetingContentHash } from './meeting-cloud';
import { MeetingStore } from './meeting-store';

describe('MeetingCloudService', () => {
  const tempDirs: string[] = [];

  function createTempStore(): MeetingStore {
    const dir = mkdtempSync(join(tmpdir(), 'seed-meeting-cloud-test-'));
    tempDirs.push(dir);
    const store = new MeetingStore(join(dir, 'meetings.sqlite'));
    store.open();
    return store;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('publishes to Edge when an Edge meeting provider is active and detects local modifications via content hash', async () => {
    const store = createTempStore();
    const record = store.create({ title: '周会评审', source: 'mixed', status: 'completed' });
    store.update(record.id, {
      summary: {
        title: '周会评审',
        overview: '明确了本周发布计划',
        topics: [{ heading: '发版节奏', items: [{ label: '目标', detail: '周五前完成灰度' }] }],
        action_items: [{ text: '准备发布单', owner: '张三', done: false }],
        generated_at: '2026-06-01T10:00:00.000Z',
      },
    });
    store.appendSegment({
      meeting_id: record.id,
      speaker_index: 1,
      speaker_name: '张三',
      start_ms: 0,
      end_ms: 3000,
      text: '本周五前完成灰度发布。',
    });

    const events: SeedEvent[] = [];
    const invokeEdgeProvider = vi.fn(async (_provider, args: Record<string, unknown>) => {
      if (args.method === 'POST' && args.path === '/publish') {
        const body = args.body as { content_scope: string; segments: unknown[]; content_hash: string };
        expect(body.content_scope).toBe('summary_only');
        expect(body.segments).toEqual([]);
        return {
          meeting: {
            id: 'edge-mtg-1',
            local_meeting_id: record.id,
            title: '周会评审',
            source: 'mixed',
            duration_ms: 0,
            content_scope: 'summary_only',
            content_version: 1,
            content_hash: body.content_hash,
            owner_user_id: 'u1',
            owner_display_name: '张三',
            owner_username: 'zhangsan',
            role: 'owner',
            share_count: 0,
            viewer_count: 0,
            web_snapshots_enabled: true,
            web_url: 'https://edge.example.com/m/edge-mtg-1',
            meeting_created_at: record.created_at,
            created_at: record.created_at,
            updated_at: '2026-06-01T10:05:00.000Z',
          },
        };
      }
      if (args.method === 'GET' && args.path === '/edge-mtg-1?record_view=0') {
        return {
          meeting: {
            id: 'edge-mtg-1',
            content_version: 1,
            viewer_count: 3,
            share_count: 2,
            web_url: 'https://edge.example.com/m/edge-mtg-1',
          },
        };
      }
      if (args.method === 'DELETE' && args.path === '/edge-mtg-1') {
        return { ok: true };
      }
      return {};
    });

    const service = new MeetingCloudService({
      meetingStore: store,
      seedCloudUrl: 'https://cloud.example.com',
      getAccessToken: async () => 'token-1',
      getCurrentUser: () => ({ id: 'u1', displayName: '张三' }),
      getActiveOrganization: () => ({ id: 'org-1', name: '测试企业' }),
      findEdgeMeetingProvider: () => ({
        provider_plugin_id: 'com.motusai.seed.edge@org-1',
        capability: 'org_meetings',
        method: 'request',
        display_name: '企业 Edge',
        organization_id: 'org-1',
        organization_name: '测试企业',
      }),
      findEdgeDirectoryProvider: () => null,
      invokeEdgeProvider,
      emitEvent: (ev) => events.push(ev),
    });

    const published = (await service.execute({
      type: 'publish',
      localMeetingId: record.id,
      contentScope: 'summary_only',
    })) as { meeting: { cloud: { remote_id: string; provider: string } | null } };

    expect(published.meeting.cloud?.provider).toBe('edge');
    expect(published.meeting.cloud?.remote_id).toBe('edge-mtg-1');
    expect(events).toContainEqual({ type: 'meeting.list.changed' });

    const cleanStatus = (await service.execute({
      type: 'status',
      localMeetingId: record.id,
    })) as MeetingCloudStatus;
    expect(cleanStatus.hasLocalChanges).toBe(false);
    expect(cleanStatus.viewerCount).toBe(3);
    expect(cleanStatus.webUrl).toBe('https://edge.example.com/m/edge-mtg-1');

    // Editing local title marks hasLocalChanges = true
    store.update(record.id, { title: '周会评审（修订版）' });
    const dirtyStatus = (await service.execute({
      type: 'status',
      localMeetingId: record.id,
    })) as MeetingCloudStatus;
    expect(dirtyStatus.hasLocalChanges).toBe(true);

    // Unpublish clears binding while preserving local meeting record
    await service.execute({ type: 'unpublish', localMeetingId: record.id });
    const afterUnpublish = store.getRecord(record.id);
    expect(afterUnpublish).not.toBeNull();
    expect(afterUnpublish?.cloud).toBeNull();

    store.close();
  });

  it('falls back to Seed Cloud when no Edge provider exists and saves shared meetings locally', async () => {
    const store = createTempStore();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/v1/meetings/directory')) {
        return new Response(
          JSON.stringify({
            organization: { id: 'org-cloud', name: '云端组织' },
            departments: [],
            unassigned_members: [
              { id: 'u2', username: 'lisi', display_name: '李四', is_self: false },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/api/v1/meetings?scope=shared')) {
        return new Response(
          JSON.stringify({
            meetings: [
              {
                id: 'cloud-mtg-9',
                local_meeting_id: 'loc-9',
                title: '客户访谈纪要',
                source: 'mixed',
                duration_ms: 420_000,
                content_scope: 'summary_and_transcript',
                content_version: 2,
                content_hash: 'abc',
                owner_user_id: 'u2',
                owner_display_name: '李四',
                owner_username: 'lisi',
                role: 'shared',
                share_count: 1,
                viewer_count: 1,
                web_snapshots_enabled: false,
                web_url: null,
                meeting_created_at: '2026-06-01T09:00:00.000Z',
                created_at: '2026-06-01T09:00:00.000Z',
                updated_at: '2026-06-01T11:00:00.000Z',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/meetings/cloud-mtg-9')) {
        return new Response(
          JSON.stringify({
            meeting: {
              id: 'cloud-mtg-9',
              local_meeting_id: 'loc-9',
              title: '客户访谈纪要',
              source: 'mixed',
              duration_ms: 420_000,
              content_scope: 'summary_and_transcript',
              content_version: 2,
              content_hash: 'abc',
              owner_user_id: 'u2',
              owner_display_name: '李四',
              owner_username: 'lisi',
              role: 'shared',
              share_count: 1,
              viewer_count: 1,
              web_snapshots_enabled: false,
              web_url: null,
              meeting_created_at: '2026-06-01T09:00:00.000Z',
              created_at: '2026-06-01T09:00:00.000Z',
              updated_at: '2026-06-01T11:00:00.000Z',
              summary: {
                title: '客户访谈纪要',
                overview: '客户希望支持单点登录与卡片推送',
                topics: [],
                action_items: [{ text: '输出方案', owner: '李四', done: false }],
                generated_at: '2026-06-01T09:30:00.000Z',
              },
              segments: [
                {
                  id: 'seg-1',
                  meeting_id: 'cloud-mtg-9',
                  seq: 1,
                  speaker_index: 1,
                  speaker_user_id: null,
                  speaker_name: '客户 A',
                  start_ms: 0,
                  end_ms: 5000,
                  text: '希望企微卡片可以直接点开阅读。',
                  translated_text: null,
                  is_final: true,
                },
              ],
              markdown: '# 客户访谈纪要',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const service = new MeetingCloudService({
      meetingStore: store,
      seedCloudUrl: 'https://cloud.example.com',
      getAccessToken: async () => 'token-cloud',
      getCurrentUser: () => ({ id: 'u1', displayName: '张三' }),
      getActiveOrganization: () => null,
      findEdgeMeetingProvider: () => null,
      findEdgeDirectoryProvider: () => null,
      invokeEdgeProvider: async () => ({}),
      emitEvent: () => undefined,
    });

    const status = (await service.execute({ type: 'status' })) as MeetingCloudStatus;
    expect(status.provider).toBe('cloud');
    expect(status.hasOrg).toBe(true);
    expect(status.organizationName).toBe('云端组织');

    const shared = (await service.execute({ type: 'shared.list' })) as { items: SharedMeetingSummary[] };
    expect(shared.items).toHaveLength(1);
    expect(shared.items[0]!.provider).toBe('cloud');

    const saved = (await service.execute({
      type: 'shared.save_local',
      provider: 'cloud',
      remoteId: 'cloud-mtg-9',
    })) as MeetingDetail;
    expect(saved.meeting.title).toBe('客户访谈纪要');
    expect(saved.meeting.cloud).toBeNull();
    expect(saved.segments).toHaveLength(1);
    expect(saved.segments[0]!.text).toContain('企微卡片');

    store.close();
  });

  it('computes distinct hashes for summary_only vs summary_and_transcript when segments exist', () => {
    const baseDetail: Pick<MeetingDetail, 'meeting' | 'segments'> = {
      meeting: {
        id: 'm1',
        title: '产品评审',
        source: 'mixed',
        status: 'completed',
        language: 'auto',
        translation_language: '',
        keep_audio: false,
        origin: 'desktop',
        audio_file_path: null,
        duration_ms: 1000,
        summary: {
          title: '产品评审',
          overview: '概览',
          topics: [],
          action_items: [],
          generated_at: '2026-06-01T00:00:00.000Z',
        },
        exports: [],
        error_message: null,
        created_at: '2026-06-01T00:00:00.000Z',
        updated_at: '2026-06-01T00:00:00.000Z',
        ended_at: '2026-06-01T00:00:00.000Z',
      },
      segments: [
        {
          id: 's1',
          meeting_id: 'm1',
          seq: 1,
          speaker_index: 1,
          speaker_user_id: null,
          speaker_name: 'Alice',
          start_ms: 0,
          end_ms: 1000,
          text: 'Hello',
          translated_text: null,
          is_final: true,
        },
      ],
    };

    const hSummary = computeMeetingContentHash(baseDetail, 'summary_only');
    const hFull = computeMeetingContentHash(baseDetail, 'summary_and_transcript');
    expect(hSummary).not.toBe(hFull);
    expect(hSummary).toMatch(/^[0-9a-f]{64}$/);
  });

  it('distinguishes Edge 404 unsupported server from unauthenticated state', async () => {
    const store = createTempStore();
    const service = new MeetingCloudService({
      meetingStore: store,
      seedCloudUrl: 'https://cloud.example.com',
      getAccessToken: async () => 'token',
      getCurrentUser: () => ({ id: 'u1', displayName: '张三' }),
      getActiveOrganization: () => ({ id: 'org-1', name: '测试企业' }),
      findEdgeMeetingProvider: () => ({
        provider_plugin_id: 'com.motusai.seed.edge@org-1',
        capability: 'org_meetings',
        method: 'request',
        display_name: 'MotusAI Seed Edge',
        organization_id: 'org-1',
        organization_name: '测试企业',
      }),
      findEdgeDirectoryProvider: () => null,
      invokeEdgeProvider: async () => {
        const err = Object.assign(new Error('Route GET:/api/v1/meetings?scope=owned not found'), { status: 404 });
        throw err;
      },
      emitEvent: () => undefined,
    });

    const status = (await service.execute({ type: 'status' })) as MeetingCloudStatus;
    expect(status.connected).toBe(true);
    expect(status.edgeUnsupported).toBe(true);

    store.close();
  });

  it('tracks is_actively_shared based on colleague shares and active web snapshots', async () => {
    const store = createTempStore();
    const record = store.create({ title: '需求同步', source: 'mixed', status: 'completed' });
    let remoteShares: Array<{ id: string; target_type: string; target_value: string }> = [];
    let remoteSnapshots: Array<{ id: string; expired: boolean }> = [];
    let snapshotsEnabled = true;

    const invokeEdgeProvider = vi.fn(async (_provider, args: Record<string, unknown>) => {
      if (args.method === 'POST' && args.path === '/publish') {
        const body = args.body as { content_hash: string };
        return {
          meeting: {
            id: 'edge-mtg-active',
            local_meeting_id: record.id,
            title: '需求同步',
            source: 'mixed',
            duration_ms: 0,
            content_scope: 'summary_only',
            content_version: 1,
            content_hash: body.content_hash,
            owner_user_id: 'u1',
            owner_display_name: '张三',
            owner_username: 'zhangsan',
            role: 'owner',
            share_count: 0,
            viewer_count: 0,
            web_snapshots_enabled: true,
            web_url: 'https://edge.example.com/m/edge-mtg-active',
            meeting_created_at: record.created_at,
            created_at: record.created_at,
            updated_at: '2026-06-01T10:05:00.000Z',
          },
        };
      }
      if (args.method === 'GET' && args.path === '/edge-mtg-active?record_view=0') {
        return {
          meeting: {
            id: 'edge-mtg-active',
            content_version: 1,
            viewer_count: 0,
            share_count: remoteShares.length,
            web_url: 'https://edge.example.com/m/edge-mtg-active',
          },
        };
      }
      if (args.method === 'GET' && args.path === '/edge-mtg-active/shares') {
        return { shares: remoteShares };
      }
      if (args.method === 'PUT' && args.path === '/edge-mtg-active/shares/sync') {
        const body = args.body as { targets: Array<{ target_type: string; target_value: string }> };
        remoteShares = body.targets.map((t, i) => ({ id: `s-${i}`, ...t }));
        return { shares: remoteShares };
      }
      if (args.method === 'GET' && args.path === '/edge-mtg-active/snapshots') {
        return { enabled: snapshotsEnabled, snapshots: remoteSnapshots };
      }
      if (args.method === 'POST' && args.path === '/edge-mtg-active/snapshots') {
        remoteSnapshots = [{ id: 'snap-1', expired: false }];
        snapshotsEnabled = true;
        return { snapshot: { id: 'snap-1', expired: false } };
      }
      if (args.method === 'PUT' && args.path === '/edge-mtg-active/snapshots/enabled') {
        const body = args.body as { enabled: boolean };
        snapshotsEnabled = body.enabled;
        return { enabled: snapshotsEnabled, snapshots: remoteSnapshots };
      }
      return {};
    });

    const service = new MeetingCloudService({
      meetingStore: store,
      seedCloudUrl: 'https://cloud.example.com',
      getAccessToken: async () => 'token',
      getCurrentUser: () => ({ id: 'u1', displayName: '张三' }),
      getActiveOrganization: () => ({ id: 'org-1', name: '测试企业' }),
      findEdgeMeetingProvider: () => ({
        provider_plugin_id: 'com.motusai.seed.edge@org-1',
        capability: 'org_meetings',
        method: 'request',
      }),
      findEdgeDirectoryProvider: () => null,
      invokeEdgeProvider,
      emitEvent: () => undefined,
    });

    // Published but private & 0 snapshots -> NOT actively shared
    await service.execute({ type: 'publish', localMeetingId: record.id, contentScope: 'summary_only' });
    expect(store.getRecord(record.id)?.cloud?.is_actively_shared).toBe(false);

    // Add colleague share -> actively shared
    await service.execute({
      type: 'shares.sync',
      localMeetingId: record.id,
      targets: [{ target_type: 'user', target_value: 'u2' }],
    });
    expect(store.getRecord(record.id)?.cloud?.is_actively_shared).toBe(true);

    // Clear colleague shares with 0 snapshots -> back to false
    await service.execute({ type: 'shares.sync', localMeetingId: record.id, targets: [] });
    expect(store.getRecord(record.id)?.cloud?.is_actively_shared).toBe(false);

    // Create active web snapshot -> true; pause snapshots -> false
    await service.execute({
      type: 'snapshots.create',
      localMeetingId: record.id,
      accessMode: 'public',
    });
    expect(store.getRecord(record.id)?.cloud?.is_actively_shared).toBe(true);

    await service.execute({
      type: 'snapshots.set_enabled',
      localMeetingId: record.id,
      enabled: false,
    });
    expect(store.getRecord(record.id)?.cloud?.is_actively_shared).toBe(false);

    const status = (await service.execute({ type: 'status', localMeetingId: record.id })) as MeetingCloudStatus;
    expect(status.shareCount).toBe(0);
    expect(status.activeSnapshotCount).toBe(0);

    store.close();
  });
});

import { createHash } from 'node:crypto';
import type { SeedEvent } from '../../shared/contracts';
import type {
  CloudMeetingNotification,
  MeetingCloudBinding,
  MeetingCloudOperation,
  MeetingCloudProvider,
  MeetingCloudStatus,
  MeetingContentScope,
  MeetingDetail,
  MeetingOrgDirectory,
  MeetingRecord,
  MeetingShareRule,
  MeetingViewStats,
  MeetingWebSnapshot,
  SharedMeetingDetail,
  SharedMeetingSummary,
} from '../../shared/meeting';
import { buildMeetingMarkdown } from './meeting-markdown';
import type { MeetingStore } from './meeting-store';

export type MeetingEdgeProviderRef = {
  provider_plugin_id: string;
  capability: string;
  method: string;
  display_name?: string;
  organization_id?: string | null;
  organization_name?: string | null;
};

export type MeetingCloudServiceDeps = {
  meetingStore: MeetingStore;
  seedCloudUrl: string;
  getAccessToken: (rejectedToken?: string) => Promise<string>;
  getCurrentUser: () => { id: string; displayName: string } | null;
  getActiveOrganization: () => { id: string; name: string } | null;
  findEdgeMeetingProvider: (preferredPluginId?: string | null) => MeetingEdgeProviderRef | null;
  findEdgeDirectoryProvider: (preferredPluginId?: string | null) => {
    provider_plugin_id: string;
    capability: string;
    method: string;
  } | null;
  invokeEdgeProvider: (
    provider: { provider_plugin_id: string; capability: string; method: string },
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  emitEvent: (event: SeedEvent) => void;
};

class CloudRequestError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = 'CloudRequestError';
    this.status = status;
    this.code = code;
  }
}

function getErrorStatus(error: unknown): number {
  const err = error as { status?: unknown; statusCode?: unknown } | null;
  if (typeof err?.status === 'number') return err.status;
  if (typeof err?.statusCode === 'number') return err.statusCode;
  return 0;
}

function getErrorCode(error: unknown): string {
  const err = error as { code?: unknown } | null;
  return typeof err?.code === 'string' ? err.code : '';
}

function isAuthError(error: unknown): boolean {
  const status = getErrorStatus(error);
  const code = getErrorCode(error).toLowerCase();
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    status === 401 ||
    code === 'not_authenticated' ||
    code === 'unauthorized' ||
    code === 'edge_not_connected' ||
    /not connected|unauthorized|未登录|尚未登录|请先登录|401/i.test(message)
  );
}

function isNotFoundError(error: unknown): boolean {
  const status = getErrorStatus(error);
  const code = getErrorCode(error).toLowerCase();
  const message = error instanceof Error ? error.message : String(error ?? '');
  return (
    status === 404 ||
    code === 'meeting_not_found' ||
    /not_found|不存在|已取消发布/i.test(message)
  );
}

export function computeMeetingContentHash(
  detail: Pick<MeetingDetail, 'meeting' | 'segments'>,
  contentScope: MeetingContentScope,
): string {
  const canonical = {
    title: detail.meeting.title.trim(),
    content_scope: contentScope,
    summary: detail.meeting.summary
      ? {
          title: detail.meeting.summary.title ?? '',
          overview: detail.meeting.summary.overview ?? '',
          topics: detail.meeting.summary.topics ?? [],
          action_items: detail.meeting.summary.action_items ?? [],
        }
      : null,
    segments:
      contentScope === 'summary_and_transcript'
        ? detail.segments.map((seg) => ({
            seq: seg.seq,
            speaker_index: seg.speaker_index,
            speaker_name: seg.speaker_name,
            start_ms: seg.start_ms,
            end_ms: seg.end_ms,
            text: seg.text,
            translated_text: seg.translated_text ?? null,
          }))
        : [],
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function buildMarkdownForScope(detail: MeetingDetail, contentScope: MeetingContentScope): string {
  if (contentScope === 'summary_and_transcript') {
    return buildMeetingMarkdown(detail);
  }
  return buildMeetingMarkdown({
    ...detail,
    segments: [],
  });
}

function extractWebOrigin(url?: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.origin;
  } catch {
    return null;
  }
}

export class MeetingCloudService {
  constructor(private readonly deps: MeetingCloudServiceDeps) {}

  private async requestCloudApi<T = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const user = this.deps.getCurrentUser();
    if (!user) {
      throw new CloudRequestError('请先登录 Seed 账号后再使用云端分享功能。', 401, 'unauthorized');
    }
    const base = '/api/v1/meetings';
    const serializedBody = body !== undefined ? JSON.stringify(body) : undefined;
    let token = await this.deps.getAccessToken();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await fetch(new URL(base + path, this.deps.seedCloudUrl), {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          ...(serializedBody !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: serializedBody,
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      });
      if (response.status === 401 && attempt === 0) {
        await response.body?.cancel();
        token = await this.deps.getAccessToken(token);
        continue;
      }
      const data: unknown = await response.json().catch(() => null);
      if (response.ok) {
        return data as T;
      }
      const detail = data as { code?: unknown; message?: unknown; error?: unknown } | null;
      const code =
        typeof detail?.code === 'string' && detail.code.trim()
          ? detail.code.trim()
          : `http_${response.status}`;
      const message =
        typeof detail?.message === 'string' && detail.message.trim()
          ? detail.message.trim()
          : typeof detail?.error === 'string' && detail.error.trim()
            ? detail.error.trim()
            : `请求失败 (${response.status})`;
      throw new CloudRequestError(message, response.status, code);
    }
    throw new CloudRequestError('云端登录状态已失效，请重新登录。', 401, 'unauthorized');
  }

  private async requestEdgeApi<T = unknown>(
    provider: MeetingEdgeProviderRef,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    return (await this.deps.invokeEdgeProvider(provider, {
      method,
      path,
      ...(body !== undefined ? { body } : {}),
    })) as T;
  }

  private resolveTargetForBoundMeeting(localMeetingId: string): {
    detail: MeetingDetail;
    binding: MeetingCloudBinding;
    edgeProvider: MeetingEdgeProviderRef | null;
  } {
    const detail = this.deps.meetingStore.get(localMeetingId);
    if (!detail) {
      throw new CloudRequestError('未找到该本地面聊记录。', 404, 'local_meeting_not_found');
    }
    const binding = detail.meeting.cloud;
    if (!binding) {
      throw new CloudRequestError('该面聊尚未发布到云端。', 400, 'meeting_not_published');
    }
    if (binding.provider === 'edge') {
      const edgeProvider = this.deps.findEdgeMeetingProvider(binding.provider_plugin_id);
      if (!edgeProvider) {
        throw new CloudRequestError('当前未启用或未连接企业 Edge 插件。', 503, 'edge_unavailable');
      }
      return { detail, binding, edgeProvider };
    }
    return { detail, binding, edgeProvider: null };
  }

  private async requestBound<T = unknown>(
    localMeetingId: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    subPath: string,
    body?: unknown,
  ): Promise<T> {
    const { binding, edgeProvider } = this.resolveTargetForBoundMeeting(localMeetingId);
    const fullPath = `/${encodeURIComponent(binding.remote_id)}${subPath}`;
    if (binding.provider === 'edge') {
      return await this.requestEdgeApi<T>(edgeProvider!, method, fullPath, body);
    }
    return await this.requestCloudApi<T>(method, fullPath, body);
  }

  async execute(operation: MeetingCloudOperation): Promise<unknown> {
    switch (operation.type) {
      case 'status':
        return await this.getStatus(operation.localMeetingId);
      case 'publish':
        return await this.publish(operation.localMeetingId, operation.contentScope, Boolean(operation.recreate));
      case 'unpublish':
        return await this.unpublish(operation.localMeetingId);
      case 'unbind':
        return this.unbind(operation.localMeetingId);
      case 'directory':
        return await this.getDirectory(operation.provider, operation.providerPluginId);
      case 'shares.list':
        return await this.requestBound<{ shares: MeetingShareRule[] }>(
          operation.localMeetingId,
          'GET',
          '/shares',
        );
      case 'shares.sync': {
        const { binding, edgeProvider } = this.resolveTargetForBoundMeeting(operation.localMeetingId);
        const targets =
          binding.provider === 'cloud'
            ? operation.targets.filter((t) => t.target_type === 'user' || t.target_type === 'org')
            : operation.targets;
        const fullPath = `/${encodeURIComponent(binding.remote_id)}/shares/sync`;
        const res =
          binding.provider === 'edge'
            ? await this.requestEdgeApi<{ shares: MeetingShareRule[] }>(
                edgeProvider!,
                'PUT',
                fullPath,
                { targets },
              )
            : await this.requestCloudApi<{ shares: MeetingShareRule[] }>('PUT', fullPath, { targets });
        await this.syncLocalSharedActiveFlag(operation.localMeetingId, (res?.shares ?? []).length);
        return res;
      }
      case 'shares.delete': {
        const res = await this.requestBound<{ shares: MeetingShareRule[] }>(
          operation.localMeetingId,
          'DELETE',
          `/shares/${encodeURIComponent(operation.shareId)}`,
        );
        await this.syncLocalSharedActiveFlag(operation.localMeetingId, (res?.shares ?? []).length);
        return res;
      }
      case 'views.list':
        return await this.requestBound<MeetingViewStats>(operation.localMeetingId, 'GET', '/views');
      case 'snapshots.list':
        return await this.requestBound<{ enabled: boolean; snapshots: MeetingWebSnapshot[] }>(
          operation.localMeetingId,
          'GET',
          '/snapshots',
        );
      case 'snapshots.set_enabled': {
        const res = await this.requestBound<{ enabled: boolean; snapshots: MeetingWebSnapshot[] }>(
          operation.localMeetingId,
          'PUT',
          '/snapshots/enabled',
          { enabled: operation.enabled },
        );
        const activeCount =
          res?.enabled !== false ? (res?.snapshots ?? []).filter((s) => !s.expired).length : 0;
        await this.syncLocalSharedActiveFlag(operation.localMeetingId, undefined, activeCount);
        return res;
      }
      case 'snapshots.create': {
        const res = await this.requestBound<{ snapshot: MeetingWebSnapshot }>(
          operation.localMeetingId,
          'POST',
          '/snapshots',
          {
            access_mode: operation.accessMode,
            ...(operation.accessMode === 'passcode' && operation.passcode
              ? { passcode: operation.passcode }
              : {}),
            expires_in_days: operation.expiresInDays ?? null,
            ...(operation.contentScope ? { content_scope: operation.contentScope } : {}),
          },
        );
        if (res?.snapshot && !res.snapshot.expired) {
          if (this.deps.meetingStore.updateCloudSharedActive(operation.localMeetingId, true)) {
            this.deps.emitEvent({ type: 'meeting.list.changed' });
          }
        }
        return res;
      }
      case 'snapshots.revoke': {
        const res = await this.requestBound<{ ok: true }>(
          operation.localMeetingId,
          'DELETE',
          `/snapshots/${encodeURIComponent(operation.snapshotId)}`,
        );
        await this.syncLocalSharedActiveFlag(operation.localMeetingId);
        return res;
      }
      case 'shared.list':
        return await this.listSharedMeetings();
      case 'shared.get':
        return await this.getSharedMeeting(
          operation.provider,
          operation.remoteId,
          operation.providerPluginId,
          operation.recordView !== false,
        );
      case 'shared.save_local':
        return await this.saveSharedToLocal(
          operation.provider,
          operation.remoteId,
          operation.providerPluginId,
        );
      case 'notifications.list':
        return await this.listCloudNotifications(operation.limit);
      case 'notifications.mark_read':
        return await this.markCloudNotificationRead(operation.id);
    }
  }

  private async getStatus(localMeetingId?: string): Promise<MeetingCloudStatus> {
    const localDetail = localMeetingId ? this.deps.meetingStore.get(localMeetingId) : null;
    const binding = localDetail?.meeting.cloud ?? null;
    const activeOrg = this.deps.getActiveOrganization();
    const currentUser = this.deps.getCurrentUser();

    const preferredPluginId = binding?.provider === 'edge' ? binding.provider_plugin_id : null;
    const edgeProvider =
      binding?.provider === 'cloud'
        ? null
        : this.deps.findEdgeMeetingProvider(preferredPluginId);

    // Case 1: Edge provider active (or meeting explicitly bound to Edge)
    if (binding?.provider === 'edge' || edgeProvider) {
      if (!edgeProvider) {
        return {
          available: false,
          provider: 'edge',
          providerPluginId: binding?.provider_plugin_id ?? null,
          providerName: 'MotusAI Seed Edge',
          connected: false,
          hasOrg: true,
          organizationName: activeOrg?.name ?? null,
          remoteMissing: false,
          hasLocalChanges: false,
        };
      }
      let connected = true;
      let edgeUnsupported = false;
      let probeError: string | null = null;
      let remoteMissing = false;
      let remoteVersion: number | null = binding?.content_version ?? null;
      let viewerCount = 0;
      let shareCount = 0;
      let activeSnapshotCount = 0;
      let webUrl: string | null = binding?.web_url ?? null;
      let webOrigin: string | null = extractWebOrigin(binding?.web_url);

      try {
        if (binding && binding.provider === 'edge') {
          const [res, snapRes] = await Promise.all([
            this.requestEdgeApi<{ meeting?: SharedMeetingSummary }>(
              edgeProvider,
              'GET',
              `/${encodeURIComponent(binding.remote_id)}?record_view=0`,
            ),
            this.requestEdgeApi<{ enabled?: boolean; snapshots?: MeetingWebSnapshot[] }>(
              edgeProvider,
              'GET',
              `/${encodeURIComponent(binding.remote_id)}/snapshots`,
            ).catch(() => null),
          ]);
          if (res?.meeting) {
            remoteVersion = res.meeting.content_version ?? remoteVersion;
            viewerCount = Number(res.meeting.viewer_count ?? 0);
            shareCount = Number(res.meeting.share_count ?? 0);
            webUrl = res.meeting.web_url ?? webUrl;
            webOrigin = extractWebOrigin(webUrl) ?? webOrigin;
            if (snapRes && snapRes.enabled !== false && Array.isArray(snapRes.snapshots)) {
              activeSnapshotCount = snapRes.snapshots.filter((s) => !s.expired).length;
            }
            if (localDetail) {
              const activeNow = shareCount > 0 || activeSnapshotCount > 0;
              if (this.deps.meetingStore.updateCloudSharedActive(localDetail.meeting.id, activeNow)) {
                this.deps.emitEvent({ type: 'meeting.list.changed' });
              }
            }
          } else {
            remoteMissing = true;
          }
        } else {
          // Lightweight connectivity probe
          const listRes = await this.requestEdgeApi<{ web_origin?: string }>(
            edgeProvider,
            'GET',
            '?scope=owned',
          );
          if (typeof listRes?.web_origin === 'string' && listRes.web_origin.trim()) {
            webOrigin = listRes.web_origin.trim().replace(/\/+$/, '');
          }
        }
      } catch (error) {
        if (isNotFoundError(error) && binding) {
          remoteMissing = true;
        } else if (isAuthError(error)) {
          connected = false;
        } else if (getErrorStatus(error) === 404 || /route .* not found|404/i.test(error instanceof Error ? error.message : String(error ?? ''))) {
          edgeUnsupported = true;
        } else {
          probeError = error instanceof Error && error.message.trim() ? error.message.trim() : '无法连接到企业 Edge 服务';
        }
      }

      const hasLocalChanges = Boolean(
        localDetail &&
          binding &&
          !remoteMissing &&
          computeMeetingContentHash(localDetail, binding.content_scope) !== binding.content_hash,
      );

      return {
        available: true,
        provider: 'edge',
        providerPluginId: edgeProvider.provider_plugin_id,
        providerName: edgeProvider.display_name || 'MotusAI Seed Edge',
        connected,
        ...(edgeUnsupported ? { edgeUnsupported: true } : {}),
        ...(probeError ? { probeError } : {}),
        hasOrg: true,
        organizationName: edgeProvider.organization_name ?? activeOrg?.name ?? null,
        webOrigin,
        remoteMissing,
        hasLocalChanges,
        remoteVersion,
        viewerCount,
        shareCount,
        activeSnapshotCount,
        webUrl,
      };
    }

    // Case 2: Pure Seed Cloud fallback (organizations without Edge + personal accounts)
    if (!currentUser) {
      return {
        available: false,
        provider: null,
        connected: false,
        hasOrg: false,
        organizationName: null,
      };
    }

    let hasOrg = Boolean(activeOrg?.id);
    let orgName: string | null = activeOrg?.name ?? null;
    let connected = true;
    let remoteMissing = false;
    let remoteVersion: number | null = binding?.content_version ?? null;
    let viewerCount = 0;
    let shareCount = 0;
    let activeSnapshotCount = 0;
    let webUrl: string | null = binding?.web_url ?? null;

    try {
      const dir = await this.requestCloudApi<{
        organization?: { id: string; name: string } | null;
      }>('GET', '/directory');
      hasOrg = Boolean(dir?.organization?.id);
      orgName = dir?.organization?.name ?? orgName;
    } catch (error) {
      if (isAuthError(error)) {
        connected = false;
      }
    }

    if (connected && binding && binding.provider === 'cloud') {
      try {
        const [res, snapRes] = await Promise.all([
          this.requestCloudApi<{ meeting?: SharedMeetingSummary }>(
            'GET',
            `/${encodeURIComponent(binding.remote_id)}?record_view=0`,
          ),
          this.requestCloudApi<{ enabled?: boolean; snapshots?: MeetingWebSnapshot[] }>(
            'GET',
            `/${encodeURIComponent(binding.remote_id)}/snapshots`,
          ).catch(() => null),
        ]);
        if (res?.meeting) {
          remoteVersion = res.meeting.content_version ?? remoteVersion;
          viewerCount = Number(res.meeting.viewer_count ?? 0);
          shareCount = Number(res.meeting.share_count ?? 0);
          webUrl = res.meeting.web_url ?? webUrl;
          if (snapRes && snapRes.enabled !== false && Array.isArray(snapRes.snapshots)) {
            activeSnapshotCount = snapRes.snapshots.filter((s) => !s.expired).length;
          }
          if (localDetail) {
            const activeNow = shareCount > 0 || activeSnapshotCount > 0;
            if (this.deps.meetingStore.updateCloudSharedActive(localDetail.meeting.id, activeNow)) {
              this.deps.emitEvent({ type: 'meeting.list.changed' });
            }
          }
        } else {
          remoteMissing = true;
        }
      } catch (error) {
        if (isNotFoundError(error)) {
          remoteMissing = true;
        } else if (isAuthError(error)) {
          connected = false;
        }
      }
    }

    const hasLocalChanges = Boolean(
      localDetail &&
        binding &&
        !remoteMissing &&
        computeMeetingContentHash(localDetail, binding.content_scope) !== binding.content_hash,
    );

    return {
      available: true,
      provider: 'cloud',
      providerName: 'MotusAI Seed Cloud',
      connected,
      hasOrg,
      organizationName: orgName,
      webOrigin: extractWebOrigin(webUrl),
      remoteMissing,
      hasLocalChanges,
      remoteVersion,
      viewerCount,
      shareCount,
      activeSnapshotCount,
      webUrl,
    };
  }

  private async syncLocalSharedActiveFlag(
    localMeetingId: string,
    knownShareCount?: number,
    knownActiveSnapshotCount?: number,
  ): Promise<void> {
    try {
      let shareCount = knownShareCount;
      let activeSnapshotCount = knownActiveSnapshotCount;
      if (shareCount === undefined) {
        const sharesRes = await this.requestBound<{ shares?: MeetingShareRule[] }>(
          localMeetingId,
          'GET',
          '/shares',
        ).catch(() => null);
        shareCount = Array.isArray(sharesRes?.shares) ? sharesRes.shares.length : 0;
      }
      if (shareCount > 0) {
        if (this.deps.meetingStore.updateCloudSharedActive(localMeetingId, true)) {
          this.deps.emitEvent({ type: 'meeting.list.changed' });
        }
        return;
      }
      if (activeSnapshotCount === undefined) {
        const snapsRes = await this.requestBound<{
          enabled?: boolean;
          snapshots?: MeetingWebSnapshot[];
        }>(localMeetingId, 'GET', '/snapshots').catch(() => null);
        activeSnapshotCount =
          snapsRes && snapsRes.enabled !== false
            ? (snapsRes.snapshots ?? []).filter((s) => !s.expired).length
            : 0;
      }
      const nextActive = shareCount > 0 || activeSnapshotCount > 0;
      if (this.deps.meetingStore.updateCloudSharedActive(localMeetingId, nextActive)) {
        this.deps.emitEvent({ type: 'meeting.list.changed' });
      }
    } catch {
      // Best-effort local badge sync
    }
  }

  private async publish(
    localMeetingId: string,
    contentScope: MeetingContentScope,
    recreate: boolean,
  ): Promise<{ meeting: MeetingRecord; remote: SharedMeetingSummary }> {
    const detail = this.deps.meetingStore.get(localMeetingId);
    if (!detail) {
      throw new CloudRequestError('未找到该本地面聊记录。', 404, 'local_meeting_not_found');
    }
    const existingBinding = recreate ? null : detail.meeting.cloud ?? null;
    const edgeProvider =
      existingBinding?.provider === 'cloud'
        ? null
        : this.deps.findEdgeMeetingProvider(existingBinding?.provider_plugin_id);

    const useEdge = existingBinding?.provider === 'edge' || (!existingBinding && Boolean(edgeProvider));
    if (useEdge && !edgeProvider) {
      throw new CloudRequestError('当前未启用或未连接企业 Edge 插件。', 503, 'edge_unavailable');
    }

    const contentHash = computeMeetingContentHash(detail, contentScope);
    const markdown = buildMarkdownForScope(detail, contentScope);
    const payload = {
      local_meeting_id: detail.meeting.id,
      title: detail.meeting.title.trim() || '未命名面聊',
      source: detail.meeting.source,
      duration_ms: detail.meeting.duration_ms,
      content_scope: contentScope,
      content_hash: contentHash,
      summary: detail.meeting.summary,
      segments:
        contentScope === 'summary_and_transcript'
          ? detail.segments.map((seg) => ({
              id: seg.id,
              seq: seg.seq,
              speaker_index: seg.speaker_index,
              speaker_user_id: seg.speaker_user_id,
              speaker_name: seg.speaker_name,
              start_ms: seg.start_ms,
              end_ms: seg.end_ms,
              text: seg.text,
              translated_text: seg.translated_text,
              is_final: seg.is_final,
            }))
          : [],
      markdown,
      meeting_created_at: detail.meeting.created_at,
    };

    const res = useEdge
      ? await this.requestEdgeApi<{ meeting: SharedMeetingSummary }>(
          edgeProvider!,
          'POST',
          '/publish',
          payload,
        )
      : await this.requestCloudApi<{ meeting: SharedMeetingSummary }>('POST', '/publish', payload);

    if (!res?.meeting?.id) {
      throw new CloudRequestError('云端发布返回结果无效，请重试。', 502, 'invalid_publish_response');
    }

    const provider: MeetingCloudProvider = useEdge ? 'edge' : 'cloud';
    const nextBinding: MeetingCloudBinding = {
      provider,
      provider_plugin_id: useEdge ? edgeProvider!.provider_plugin_id : null,
      remote_id: res.meeting.id,
      content_scope: res.meeting.content_scope || contentScope,
      content_version: Number(res.meeting.content_version ?? 1),
      content_hash: contentHash,
      web_url: res.meeting.web_url ?? null,
      published_at: res.meeting.updated_at || new Date().toISOString(),
      is_actively_shared: Boolean(existingBinding?.is_actively_shared) || Number(res.meeting.share_count ?? 0) > 0,
    };

    const updatedRecord = this.deps.meetingStore.updateCloudBinding(detail.meeting.id, nextBinding)!;
    this.deps.emitEvent({ type: 'meeting.list.changed' });

    return {
      meeting: updatedRecord,
      remote: {
        ...res.meeting,
        provider,
        provider_plugin_id: nextBinding.provider_plugin_id,
      },
    };
  }

  private async unpublish(localMeetingId: string): Promise<{ ok: true }> {
    const detail = this.deps.meetingStore.get(localMeetingId);
    const binding = detail?.meeting.cloud ?? null;
    if (binding) {
      try {
        await this.requestBound(localMeetingId, 'DELETE', '');
      } catch (error) {
        if (!isNotFoundError(error)) {
          throw error;
        }
      }
      this.deps.meetingStore.updateCloudBinding(localMeetingId, null);
      this.deps.emitEvent({ type: 'meeting.list.changed' });
    }
    return { ok: true };
  }

  private unbind(localMeetingId: string): { ok: true } {
    this.deps.meetingStore.updateCloudBinding(localMeetingId, null);
    this.deps.emitEvent({ type: 'meeting.list.changed' });
    return { ok: true };
  }

  private async getDirectory(
    provider?: MeetingCloudProvider,
    providerPluginId?: string | null,
  ): Promise<MeetingOrgDirectory | null> {
    const targetEdge =
      provider === 'cloud'
        ? null
        : this.deps.findEdgeDirectoryProvider(providerPluginId);

    if (provider === 'edge' || (!provider && targetEdge)) {
      if (!targetEdge) return null;
      const result = await this.deps.invokeEdgeProvider(targetEdge, {});
      if (!result || typeof result !== 'object') return null;
      return result as MeetingOrgDirectory;
    }

    const currentUser = this.deps.getCurrentUser();
    if (!currentUser) return null;
    const res = await this.requestCloudApi<{
      organization?: { id: string; name: string } | null;
      organization_name?: string;
      current_user_id?: string;
      departments?: Array<{
        id?: string;
        name: string;
        full_path?: string;
        parent_id?: string | null;
        member_count?: number;
        members?: Array<{
          id: string;
          username?: string;
          display_name?: string;
          department?: string;
          role?: string;
          is_self?: boolean;
        }>;
      }>;
      unassigned_members?: Array<{
        id: string;
        username?: string;
        display_name?: string;
        department?: string;
        role?: string;
        is_self?: boolean;
      }>;
    }>('GET', '/directory');

    const normalizeMember = (m: {
      id: string;
      username?: string;
      display_name?: string;
      department?: string;
      role?: string;
      is_self?: boolean;
    }) => ({
      id: m.id,
      username: m.username ?? '',
      display_name: m.display_name || m.username || m.id,
      department: m.department ?? '',
      role: m.role ?? '',
      ...(m.is_self !== undefined ? { is_self: m.is_self } : {}),
    });

    return {
      organization_name:
        res?.organization_name || res?.organization?.name || this.deps.getActiveOrganization()?.name || '',
      current_user_id: res?.current_user_id || currentUser.id,
      departments: Array.isArray(res?.departments)
        ? res.departments.map((d) => ({
            ...d,
            members: Array.isArray(d.members) ? d.members.map(normalizeMember) : [],
          }))
        : [],
      unassigned_members: Array.isArray(res?.unassigned_members)
        ? res.unassigned_members.map(normalizeMember)
        : [],
    };
  }

  private async listSharedMeetings(): Promise<{ items: SharedMeetingSummary[] }> {
    const edgeProvider = this.deps.findEdgeMeetingProvider();
    const hasCloudUser = Boolean(this.deps.getCurrentUser());

    const [edgeRes, cloudRes] = await Promise.all([
      edgeProvider
        ? this.requestEdgeApi<{ meetings?: SharedMeetingSummary[]; shared_with_me?: SharedMeetingSummary[] }>(
            edgeProvider,
            'GET',
            '?scope=shared',
          ).catch(() => null)
        : Promise.resolve(null),
      hasCloudUser
        ? this.requestCloudApi<{ meetings?: SharedMeetingSummary[]; shared_with_me?: SharedMeetingSummary[] }>(
            'GET',
            '?scope=shared',
          ).catch(() => null)
        : Promise.resolve(null),
    ]);

    const merged: SharedMeetingSummary[] = [];
    const seen = new Set<string>();

    for (const item of edgeRes?.meetings ?? edgeRes?.shared_with_me ?? []) {
      const key = `edge:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        ...item,
        provider: 'edge',
        provider_plugin_id: edgeProvider?.provider_plugin_id ?? null,
      });
    }

    for (const item of cloudRes?.meetings ?? cloudRes?.shared_with_me ?? []) {
      const key = `cloud:${item.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        ...item,
        provider: 'cloud',
        provider_plugin_id: null,
      });
    }

    merged.sort((a, b) => Date.parse(b.updated_at || '') - Date.parse(a.updated_at || ''));
    return { items: merged };
  }

  private async getSharedMeeting(
    provider: MeetingCloudProvider,
    remoteId: string,
    providerPluginId?: string | null,
    recordView = true,
  ): Promise<{ meeting: SharedMeetingDetail }> {
    const query = recordView ? '' : '?record_view=0';
    if (provider === 'edge') {
      const edgeProvider = this.deps.findEdgeMeetingProvider(providerPluginId);
      if (!edgeProvider) {
        throw new CloudRequestError('当前未启用或未连接企业 Edge 插件，无法查看该共享面聊。', 503, 'edge_unavailable');
      }
      const res = await this.requestEdgeApi<{ meeting: SharedMeetingDetail }>(
        edgeProvider,
        'GET',
        `/${encodeURIComponent(remoteId)}${query}`,
      );
      return {
        meeting: {
          ...res.meeting,
          provider: 'edge',
          provider_plugin_id: edgeProvider.provider_plugin_id,
        },
      };
    }

    const res = await this.requestCloudApi<{ meeting: SharedMeetingDetail }>(
      'GET',
      `/${encodeURIComponent(remoteId)}${query}`,
    );
    return {
      meeting: {
        ...res.meeting,
        provider: 'cloud',
        provider_plugin_id: null,
      },
    };
  }

  private async saveSharedToLocal(
    provider: MeetingCloudProvider,
    remoteId: string,
    providerPluginId?: string | null,
  ): Promise<MeetingDetail> {
    const { meeting } = await this.getSharedMeeting(provider, remoteId, providerPluginId, false);
    const created = this.deps.meetingStore.createFromShared(meeting);
    this.deps.emitEvent({ type: 'meeting.list.changed' });
    return created;
  }

  private async listCloudNotifications(limit = 50): Promise<{
    items: CloudMeetingNotification[];
    unread_count: number;
  }> {
    if (!this.deps.getCurrentUser()) {
      return { items: [], unread_count: 0 };
    }
    try {
      const res = await this.requestCloudApi<{
        items?: CloudMeetingNotification[];
        unread_count?: number;
      }>('GET', `/notifications?limit=${Math.max(1, Math.min(100, limit))}`);
      return {
        items: Array.isArray(res?.items) ? res.items : [],
        unread_count: Number(res?.unread_count ?? 0),
      };
    } catch {
      return { items: [], unread_count: 0 };
    }
  }

  private async markCloudNotificationRead(id?: string): Promise<{ ok: true }> {
    if (!this.deps.getCurrentUser()) return { ok: true };
    try {
      if (id) {
        await this.requestCloudApi('POST', `/notifications/${encodeURIComponent(id)}/read`);
      } else {
        await this.requestCloudApi('POST', '/notifications/read-all');
      }
    } catch {
      // Ignore offline/network failures when acknowledging notification read state
    }
    return { ok: true };
  }
}

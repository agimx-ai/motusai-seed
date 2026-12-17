import type {
  WorkbenchCloudBinding,
  WorkbenchManifest,
} from '@motus-ai/seed-sdk/workbench/contracts';

export type EnsureDraftWorkbenchOutcome =
  | { kind: 'ok'; workbenchId: string }
  | { kind: 'cloud_unavailable' }
  | { kind: 'app_not_found' };

export type DraftWorkbenchCoordinatorDeps = {
  readManifest: () => Promise<WorkbenchManifest>;
  writeManifest: (manifest: WorkbenchManifest) => Promise<void>;
  readReferencedDatasets: (appId: string) => Promise<string[]>;
  isCloudAvailable: () => Promise<boolean>;
  createDraft: (input: {
    appId: string;
    title: string;
    description?: string;
    icon?: string;
    referencedDatasets: string[];
  }) => Promise<{
    workbenchId: string;
    status: 'draft' | 'active' | 'archived';
    webUrl?: string;
    providerPluginId?: string;
  } | null>;
  deleteDraft?: (workbenchId: string, providerPluginId?: string) => Promise<void>;
};

export type DraftWorkbenchCoordinator = ((
  appId: string,
  options?: { throwIfUnavailable?: boolean },
) => Promise<string | null>) & {
  invalidate: (appId?: string) => void;
};

export function createDraftWorkbenchCoordinator(deps: DraftWorkbenchCoordinatorDeps): DraftWorkbenchCoordinator {
  const pending = new Map<string, Promise<EnsureDraftWorkbenchOutcome>>();
  const resolvedCache = new Map<string, string>();

  async function ensureInner(appId: string): Promise<EnsureDraftWorkbenchOutcome> {
    const cachedWorkbenchId = resolvedCache.get(appId);
    if (cachedWorkbenchId) {
      return { kind: 'ok', workbenchId: cachedWorkbenchId };
    }
    const manifest = await deps.readManifest();
    const entry = manifest.apps.find((item) => item.id === appId);
    if (!entry) {
      resolvedCache.delete(appId);
      return { kind: 'app_not_found' };
    }
    if (entry.cloud?.workbenchId) {
      resolvedCache.set(appId, entry.cloud.workbenchId);
      return { kind: 'ok', workbenchId: entry.cloud.workbenchId };
    }
    if (!(await deps.isCloudAvailable())) {
      return { kind: 'cloud_unavailable' };
    }

    const referencedDatasets = await deps.readReferencedDatasets(appId);
    const created = await deps.createDraft({
      appId,
      title: entry.name || appId,
      ...(entry.description ? { description: entry.description } : {}),
      ...(entry.icon ? { icon: entry.icon } : {}),
      referencedDatasets,
    });
    if (!created?.workbenchId) {
      return { kind: 'cloud_unavailable' };
    }

    const latestManifest = await deps.readManifest();
    const latestEntry = latestManifest.apps.find((item) => item.id === appId);
    if (!latestEntry) {
      resolvedCache.delete(appId);
      // Local app was deleted while createDraft was in flight: clean up the newly created orphan draft.
      await deps.deleteDraft?.(created.workbenchId, created.providerPluginId).catch(() => undefined);
      return { kind: 'app_not_found' };
    }
    if (latestEntry.cloud?.workbenchId) {
      resolvedCache.set(appId, latestEntry.cloud.workbenchId);
      // Another operation (e.g. cloud.fork / cloud.open_shared / cloud.publish) bound a cloud
      // workbench while createDraft was in flight: keep that binding and clean up the orphan draft.
      if (latestEntry.cloud.workbenchId !== created.workbenchId) {
        await deps.deleteDraft?.(created.workbenchId, created.providerPluginId).catch(() => undefined);
      }
      return { kind: 'ok', workbenchId: latestEntry.cloud.workbenchId };
    }

    const draftBinding: WorkbenchCloudBinding = {
      workbenchId: created.workbenchId,
      dataSpaceId: null,
      status: created.status ?? 'draft',
      role: 'owner',
      permission: 'owner',
      dataAccess: 'read_write',
      headSeq: 0,
      isFork: false,
      ...(created.webUrl ? { webUrl: created.webUrl } : {}),
      ...(created.providerPluginId ? { providerPluginId: created.providerPluginId } : {}),
    };
    latestManifest.apps = latestManifest.apps.map((item) =>
      item.id === appId ? { ...item, cloud: draftBinding, updatedAt: new Date().toISOString() } : item,
    );
    await deps.writeManifest(latestManifest);
    resolvedCache.set(appId, created.workbenchId);
    return { kind: 'ok', workbenchId: created.workbenchId };
  }

  const ensureDraftWorkbench = async function ensureDraftWorkbench(
    appId: string,
    options?: { throwIfUnavailable?: boolean },
  ): Promise<string | null> {
    const cached = resolvedCache.get(appId);
    if (cached) return cached;

    let promise = pending.get(appId);
    if (!promise) {
      promise = ensureInner(appId).finally(() => {
        pending.delete(appId);
      });
      pending.set(appId, promise);
    }

    const outcome = await promise;
    if (outcome.kind === 'ok') {
      return outcome.workbenchId;
    }
    if (outcome.kind === 'app_not_found') {
      if (options?.throwIfUnavailable) {
        throw Object.assign(new Error(`Workbench app not found: ${appId}`), {
          code: 'workbench_app_not_found',
        });
      }
      return null;
    }
    if (options?.throwIfUnavailable) {
      throw Object.assign(
        new Error('当前未连接到 MotusAI Seed Edge 企业云端，无法使用托管业务表或云端存储。'),
        { code: 'edge_required_for_storage' },
      );
    }
    return null;
  } as DraftWorkbenchCoordinator;

  ensureDraftWorkbench.invalidate = (appId?: string) => {
    if (appId) resolvedCache.delete(appId);
    else resolvedCache.clear();
  };

  return ensureDraftWorkbench;
}

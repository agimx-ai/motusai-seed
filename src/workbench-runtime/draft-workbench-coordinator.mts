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
  }) => Promise<{ workbenchId: string; status: 'draft' | 'active' | 'archived'; webUrl?: string } | null>;
  deleteDraft?: (workbenchId: string) => Promise<void>;
};

export function createDraftWorkbenchCoordinator(deps: DraftWorkbenchCoordinatorDeps) {
  const pending = new Map<string, Promise<EnsureDraftWorkbenchOutcome>>();

  async function ensureInner(appId: string): Promise<EnsureDraftWorkbenchOutcome> {
    const manifest = await deps.readManifest();
    const entry = manifest.apps.find((item) => item.id === appId);
    if (!entry) {
      return { kind: 'app_not_found' };
    }
    if (entry.cloud?.workbenchId) {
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
    const stillPresent = latestManifest.apps.some((item) => item.id === appId);
    if (!stillPresent) {
      // Local app was deleted while createDraft was in flight: clean up the newly created orphan draft.
      await deps.deleteDraft?.(created.workbenchId).catch(() => undefined);
      return { kind: 'app_not_found' };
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
    };
    latestManifest.apps = latestManifest.apps.map((item) =>
      item.id === appId ? { ...item, cloud: draftBinding, updatedAt: new Date().toISOString() } : item,
    );
    await deps.writeManifest(latestManifest);
    return { kind: 'ok', workbenchId: created.workbenchId };
  }

  return async function ensureDraftWorkbench(
    appId: string,
    options?: { throwIfUnavailable?: boolean },
  ): Promise<string | null> {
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
  };
}

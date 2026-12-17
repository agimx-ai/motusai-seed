import { describe, expect, it, vi } from 'vitest';
import type { WorkbenchManifest } from '@motus-ai/seed-sdk/workbench/contracts';
import { createDraftWorkbenchCoordinator } from './draft-workbench-coordinator.mjs';

function makeManifest(appIds: string[]): WorkbenchManifest {
  const now = '2026-12-09T00:00:00.000Z';
  return {
    schemaVersion: 1,
    workbenchApiVersion: 1,
    apps: appIds.map((id, order) => ({
      id,
      name: `App ${id}`,
      description: '',
      icon: 'layout-dashboard',
      pinned: false,
      order,
      createdAt: now,
      updatedAt: now,
    })),
    folders: [],
  };
}

describe('createDraftWorkbenchCoordinator', () => {
  it('deduplicates 5 concurrent calls for the same appId into a single createDraft', async () => {
    let manifest = makeManifest(['app-a']);
    let draftCounter = 0;
    const createDraft = vi.fn(async ({ appId }: { appId: string }) => {
      await new Promise((r) => setTimeout(r, 25));
      draftCounter += 1;
      return { workbenchId: `wb-${appId}-${draftCounter}`, status: 'draft' as const };
    });

    const ensure = createDraftWorkbenchCoordinator({
      readManifest: async () => structuredClone(manifest),
      writeManifest: async (next) => {
        manifest = structuredClone(next);
      },
      readReferencedDatasets: async () => [],
      isCloudAvailable: async () => true,
      createDraft,
    });

    const results = await Promise.all([
      ensure('app-a', { throwIfUnavailable: true }),
      ensure('app-a', { throwIfUnavailable: true }),
      ensure('app-a'),
      ensure('app-a', { throwIfUnavailable: true }),
      ensure('app-a'),
    ]);

    expect(createDraft).toHaveBeenCalledTimes(1);
    expect(results).toEqual(['wb-app-a-1', 'wb-app-a-1', 'wb-app-a-1', 'wb-app-a-1', 'wb-app-a-1']);
    expect(manifest.apps[0]?.cloud?.workbenchId).toBe('wb-app-a-1');
  });

  it('never creates an orphan draft when appId is missing/deleted from manifest', async () => {
    const manifest = makeManifest([]);
    const createDraft = vi.fn();

    const ensure = createDraftWorkbenchCoordinator({
      readManifest: async () => structuredClone(manifest),
      writeManifest: async () => undefined,
      readReferencedDatasets: async () => [],
      isCloudAvailable: async () => true,
      createDraft,
    });

    await expect(ensure('deleted-app')).resolves.toBeNull();
    await expect(ensure('deleted-app', { throwIfUnavailable: true })).rejects.toMatchObject({
      code: 'workbench_app_not_found',
    });
    expect(createDraft).not.toHaveBeenCalled();
  });

  it.each([undefined, 'provider-plugin'])('rolls back an orphan draft with provider %s if the app is deleted while creation is in flight', async (providerPluginId) => {
    let manifest = makeManifest(['app-race']);
    const deleteDraft = vi.fn(async () => undefined);
    const ensure = createDraftWorkbenchCoordinator({
      readManifest: async () => structuredClone(manifest),
      writeManifest: async (next) => {
        manifest = structuredClone(next);
      },
      readReferencedDatasets: async () => [],
      isCloudAvailable: async () => true,
      createDraft: async () => {
        // Simulate app.delete removing app-race from manifest before createDraft finishes
        manifest = makeManifest([]);
        return { workbenchId: 'orphan-wb-id', status: 'draft', providerPluginId };
      },
      deleteDraft,
    });

    await expect(ensure('app-race')).resolves.toBeNull();
    expect(deleteDraft).toHaveBeenCalledWith('orphan-wb-id', providerPluginId);
  });

  it('does not block different appIds against each other', async () => {
    let manifest = makeManifest(['app-1', 'app-2']);
    let releaseApp1!: () => void;
    const app1Blocker = new Promise<void>((resolve) => {
      releaseApp1 = resolve;
    });
    const ensure = createDraftWorkbenchCoordinator({
      readManifest: async () => structuredClone(manifest),
      writeManifest: async (next) => {
        manifest = structuredClone(next);
      },
      readReferencedDatasets: async () => [],
      isCloudAvailable: async () => true,
      createDraft: async ({ appId }) => {
        if (appId === 'app-1') await app1Blocker;
        return { workbenchId: `wb-${appId}`, status: 'draft' };
      },
    });

    const p1 = ensure('app-1');
    const p2 = ensure('app-2');
    // app-2 resolves immediately even while app-1 is still blocked
    await expect(p2).resolves.toBe('wb-app-2');
    releaseApp1();
    await expect(p1).resolves.toBe('wb-app-1');
  });

  it('allows retry after transient cloud unavailability without caching failure', async () => {
    let manifest = makeManifest(['app-retry']);
    let available = false;
    const createDraft = vi.fn(async () => ({ workbenchId: 'wb-recovered', status: 'draft' as const }));
    const ensure = createDraftWorkbenchCoordinator({
      readManifest: async () => structuredClone(manifest),
      writeManifest: async (next) => {
        manifest = structuredClone(next);
      },
      readReferencedDatasets: async () => [],
      isCloudAvailable: async () => available,
      createDraft,
    });

    await expect(ensure('app-retry')).resolves.toBeNull();
    await expect(ensure('app-retry', { throwIfUnavailable: true })).rejects.toMatchObject({
      code: 'edge_required_for_storage',
    });
    expect(createDraft).not.toHaveBeenCalled();

    available = true;
    await expect(ensure('app-retry', { throwIfUnavailable: true })).resolves.toBe('wb-recovered');
    expect(createDraft).toHaveBeenCalledTimes(1);
  });

  it('caches resolved workbenchId in memory across subsequent calls and clears on invalidate()', async () => {
    let manifest = makeManifest(['app-cached']);
    manifest.apps[0] = {
      ...manifest.apps[0]!,
      cloud: {
        workbenchId: 'wb-1',
        dataSpaceId: null,
        status: 'draft',
        role: 'owner',
        permission: 'owner',
        dataAccess: 'read_write',
        headSeq: 0,
        isFork: false,
      },
    };
    const readManifest = vi.fn(async () => structuredClone(manifest));
    const ensure = createDraftWorkbenchCoordinator({
      readManifest,
      writeManifest: async () => undefined,
      readReferencedDatasets: async () => [],
      isCloudAvailable: async () => true,
      createDraft: vi.fn(),
    });

    await expect(ensure('app-cached')).resolves.toBe('wb-1');
    await expect(ensure('app-cached')).resolves.toBe('wb-1');
    await expect(ensure('app-cached')).resolves.toBe('wb-1');
    expect(readManifest).toHaveBeenCalledTimes(1);

    manifest.apps[0] = {
      ...manifest.apps[0]!,
      cloud: { ...manifest.apps[0]!.cloud!, workbenchId: 'wb-2' },
    };
    ensure.invalidate('app-cached');
    await expect(ensure('app-cached')).resolves.toBe('wb-2');
    expect(readManifest).toHaveBeenCalledTimes(2);
  });

  it('preserves a cloud binding set in flight (e.g. cloud.fork) and deletes the orphan draft instead of overwriting', async () => {
    let manifest = makeManifest(['app-fork-race']);
    const deleteDraft = vi.fn(async () => undefined);
    const writeManifest = vi.fn(async (next: WorkbenchManifest) => {
      manifest = structuredClone(next);
    });
    const readManifest = vi.fn(async () => structuredClone(manifest));
    const forkedCloud = {
      workbenchId: 'wb-fork-real',
      dataSpaceId: null,
      status: 'active' as const,
      role: 'owner' as const,
      permission: 'owner' as const,
      dataAccess: 'read_write' as const,
      headSeq: 1,
      isFork: true,
    };

    const ensure = createDraftWorkbenchCoordinator({
      readManifest,
      writeManifest,
      readReferencedDatasets: async () => [],
      isCloudAvailable: async () => true,
      createDraft: async () => {
        // Simulate cloud.fork writing the authoritative cloud binding while createDraft is in flight
        manifest.apps[0] = { ...manifest.apps[0]!, cloud: forkedCloud };
        return { workbenchId: 'orphan-draft-wb', status: 'draft', providerPluginId: 'edge-org' };
      },
      deleteDraft,
    });

    await expect(ensure('app-fork-race', { throwIfUnavailable: true })).resolves.toBe('wb-fork-real');
    expect(manifest.apps[0]?.cloud).toEqual(forkedCloud);
    expect(writeManifest).not.toHaveBeenCalled();
    expect(deleteDraft).toHaveBeenCalledWith('orphan-draft-wb', 'edge-org');

    // Subsequent calls hit the in-memory cache for the real forked workbench
    await expect(ensure('app-fork-race')).resolves.toBe('wb-fork-real');
    expect(readManifest).toHaveBeenCalledTimes(2);
  });
});

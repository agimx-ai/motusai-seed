import { join } from 'node:path';
import { readWorkbenchManifest, writeWorkbenchManifest } from '@motus-ai/seed-sdk/workbench/tools';
import type { WorkbenchManifest } from '@motus-ai/seed-sdk/workbench/contracts';
import { computeWorkbenchTreeHash, readTextFiles } from './text-files.mjs';

export type WorkbenchCloudLocalStatus = {
  published: boolean;
  hasLocalChanges: boolean;
  localTreeHash?: string;
  publishedTreeHash?: string;
  headSeq?: number;
};

export type RemoteWorkbenchHeadInfo = {
  workbench?: { head_seq?: number };
  head_commit?: { tree_hash?: string } | null;
} | null;

/**
 * Collects published owner workbench IDs whose local files differ from `publishedTreeHash`.
 */
export async function collectCloudDirtyAppIds(
  rootDir: string,
  manifest: WorkbenchManifest,
): Promise<string[]> {
  const flags = await Promise.all(
    manifest.apps.map(async (entry) => {
      if (entry.cloud?.role !== 'owner' || !entry.cloud.publishedTreeHash) return null;
      const files = await readTextFiles(join(rootDir, 'apps', entry.id));
      const localTreeHash = computeWorkbenchTreeHash(files);
      return localTreeHash !== entry.cloud.publishedTreeHash ? entry.id : null;
    }),
  );
  return flags.filter((id): id is string => Boolean(id));
}

/**
 * Resolves whether a published workbench has unsynced local changes compared to cloud HEAD,
 * backfilling `publishedTreeHash` once from the remote HEAD commit for legacy published apps.
 */
export async function resolveWorkbenchCloudLocalStatus(options: {
  rootDir: string;
  appId: string;
  fetchRemoteWorkbench?: (workbenchId: string) => Promise<RemoteWorkbenchHeadInfo>;
}): Promise<WorkbenchCloudLocalStatus> {
  const { rootDir, appId, fetchRemoteWorkbench } = options;
  const manifest = await readWorkbenchManifest(rootDir);
  const entry = manifest.apps.find((item) => item.id === appId);
  if (!entry?.cloud || (entry.cloud.status === 'draft' && entry.cloud.headSeq === 0)) {
    return { published: false, hasLocalChanges: false };
  }

  const files = await readTextFiles(join(rootDir, 'apps', appId));
  const localTreeHash = computeWorkbenchTreeHash(files);
  let publishedTreeHash = entry.cloud.publishedTreeHash;
  let headSeq = entry.cloud.headSeq;

  if (!publishedTreeHash && fetchRemoteWorkbench) {
    try {
      const detail = await fetchRemoteWorkbench(entry.cloud.workbenchId);
      const remoteTreeHash =
        typeof detail?.head_commit?.tree_hash === 'string' && detail.head_commit.tree_hash.trim()
          ? detail.head_commit.tree_hash.trim()
          : undefined;
      if (remoteTreeHash) {
        publishedTreeHash = remoteTreeHash;
        if (typeof detail?.workbench?.head_seq === 'number') {
          headSeq = detail.workbench.head_seq;
        }
        manifest.apps = manifest.apps.map((item) =>
          item.id === appId && item.cloud
            ? {
                ...item,
                cloud: {
                  ...item.cloud,
                  headSeq,
                  publishedTreeHash: remoteTreeHash,
                },
              }
            : item,
        );
        await writeWorkbenchManifest(rootDir, manifest);
      }
    } catch {
      // Best-effort backfill for legacy published bindings
    }
  }

  const hasLocalChanges = publishedTreeHash ? localTreeHash !== publishedTreeHash : true;
  return {
    published: true,
    hasLocalChanges,
    localTreeHash,
    ...(publishedTreeHash ? { publishedTreeHash } : {}),
    headSeq,
  };
}

/**
 * Removes the local cloud binding for a workbench without modifying its local source files or SQLite data.
 */
export async function unbindWorkbenchCloudBinding(
  rootDir: string,
  appId: string,
): Promise<{ ok: boolean; appId: string; hadBinding: boolean }> {
  const manifest = await readWorkbenchManifest(rootDir);
  const entry = manifest.apps.find((item) => item.id === appId);
  if (!entry?.cloud) {
    return { ok: true, appId, hadBinding: false };
  }
  manifest.apps = manifest.apps.map((item) => {
    if (item.id !== appId) return item;
    const { cloud: _removed, ...rest } = item;
    return rest;
  });
  await writeWorkbenchManifest(rootDir, manifest);
  return { ok: true, appId, hadBinding: true };
}

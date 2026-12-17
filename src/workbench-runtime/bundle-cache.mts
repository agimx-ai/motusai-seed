import fs from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { getAppPackagesDir } from '@motus-ai/seed-sdk/workbench/tools';
import type { WorkbenchPublishedBundle } from '../shared/workbench.js';

/**
 * Returns the on-disk persisted bundle cache file path for a workbench app.
 */
export function persistedBundlePath(workbenchRoot: string, appId: string): string {
  return join(workbenchRoot, '.bundles', `${appId}.json`);
}

/**
 * Reads a persisted bundle cache entry if its stored treeHash matches `expectedTreeHash`.
 */
export async function readPersistedBundleCache(
  workbenchRoot: string,
  appId: string,
  expectedTreeHash: string,
): Promise<WorkbenchPublishedBundle | null> {
  try {
    const raw = await readFile(persistedBundlePath(workbenchRoot, appId), 'utf8');
    const parsed = JSON.parse(raw) as {
      treeHash?: unknown;
      bundleHash?: unknown;
      bundleJs?: unknown;
      appCss?: unknown;
      updatedAt?: unknown;
    };
    if (
      parsed.treeHash !== expectedTreeHash ||
      typeof parsed.bundleJs !== 'string' ||
      !parsed.bundleJs.trim()
    ) {
      return null;
    }
    return {
      appId,
      bundleHash:
        typeof parsed.bundleHash === 'string' && parsed.bundleHash ? parsed.bundleHash : expectedTreeHash.slice(0, 16),
      bundleJs: parsed.bundleJs,
      appCss: typeof parsed.appCss === 'string' ? parsed.appCss : '',
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      source: 'published',
    };
  } catch {
    return null;
  }
}

/**
 * Persists a compiled workbench bundle keyed by `treeHash` to `.bundles/<appId>.json`.
 */
export async function writePersistedBundleCache(
  workbenchRoot: string,
  appId: string,
  treeHash: string,
  bundle: WorkbenchPublishedBundle,
): Promise<void> {
  try {
    const filePath = persistedBundlePath(workbenchRoot, appId);
    await mkdir(dirname(filePath), { recursive: true });
    await writeFile(
      filePath,
      JSON.stringify({
        treeHash,
        bundleHash: bundle.bundleHash,
        bundleJs: bundle.bundleJs,
        appCss: bundle.appCss,
        updatedAt: bundle.updatedAt,
      }),
      'utf8',
    );
  } catch {
    // Non-fatal persistent cache write failure
  }
}

/**
 * Updates the cached `treeHash` key in place after metadata-only changes (such as renaming),
 * only when the existing cache matches `previousTreeHash`.
 */
export async function rekeyPersistedBundleCache(
  workbenchRoot: string,
  appId: string,
  previousTreeHash: string,
  nextTreeHash: string,
): Promise<boolean> {
  if (!previousTreeHash || !nextTreeHash || previousTreeHash === nextTreeHash) {
    return false;
  }
  const existing = await readPersistedBundleCache(workbenchRoot, appId, previousTreeHash);
  if (!existing) {
    return false;
  }
  await writePersistedBundleCache(workbenchRoot, appId, nextTreeHash, existing);
  return true;
}

/**
 * Returns true if raw `meta.json` declares a non-empty `dependencies` map.
 */
export function hasDeclaredMetaDependencies(metaJsonRaw: string | undefined): boolean {
  if (typeof metaJsonRaw !== 'string' || !metaJsonRaw.trim()) {
    return false;
  }
  try {
    const parsed = JSON.parse(metaJsonRaw) as { dependencies?: unknown };
    if (!parsed?.dependencies || typeof parsed.dependencies !== 'object' || Array.isArray(parsed.dependencies)) {
      return false;
    }
    return Object.keys(parsed.dependencies).length > 0;
  } catch {
    return false;
  }
}

/**
 * Checks whether the SDK-managed `node_modules` directory exists for `appId`.
 */
export function hasInstalledAppNodeModules(workbenchRoot: string, appId: string): boolean {
  const { nodeModulesDir } = getAppPackagesDir(workbenchRoot, appId);
  return fs.existsSync(nodeModulesDir);
}

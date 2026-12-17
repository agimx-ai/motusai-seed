import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getAppPackagesDir } from '@motus-ai/seed-sdk/workbench/tools';
import {
  hasDeclaredMetaDependencies,
  hasInstalledAppNodeModules,
  persistedBundlePath,
  readPersistedBundleCache,
  rekeyPersistedBundleCache,
  writePersistedBundleCache,
} from './bundle-cache.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('bundle-cache helpers', () => {
  it('rekeys persisted bundle cache only when previousTreeHash matches', async () => {
    const root = await makeTempDir('seed-bundle-cache-');
    const appId = 'app-rename-cache';
    await writePersistedBundleCache(root, appId, 'hash-old-111', {
      appId,
      bundleHash: 'b-hash-1',
      bundleJs: 'console.log("cached");',
      appCss: '.ok{color:blue}',
      updatedAt: '2026-12-17T00:00:00.000Z',
      source: 'published',
    });

    // Wrong previousTreeHash must not mutate cache
    expect(await rekeyPersistedBundleCache(root, appId, 'hash-wrong', 'hash-new-222')).toBe(false);
    expect(await readPersistedBundleCache(root, appId, 'hash-new-222')).toBeNull();
    expect(await readPersistedBundleCache(root, appId, 'hash-old-111')).not.toBeNull();

    // Matching previousTreeHash rekeys cleanly while preserving bundleJs/appCss/bundleHash
    expect(await rekeyPersistedBundleCache(root, appId, 'hash-old-111', 'hash-new-222')).toBe(true);
    expect(await readPersistedBundleCache(root, appId, 'hash-old-111')).toBeNull();
    const rekeyed = await readPersistedBundleCache(root, appId, 'hash-new-222');
    expect(rekeyed).toMatchObject({
      appId,
      bundleHash: 'b-hash-1',
      bundleJs: 'console.log("cached");',
      appCss: '.ok{color:blue}',
      source: 'published',
    });

    const raw = JSON.parse(await readFile(persistedBundlePath(root, appId), 'utf8')) as { treeHash?: string };
    expect(raw.treeHash).toBe('hash-new-222');
  });

  it('detects installed node_modules via SDK getAppPackagesDir (.pkg-cache/apps/<appId>)', async () => {
    const root = await makeTempDir('seed-pkg-dir-');
    const appId = 'app-pkg-check';

    // Legacy wrong path `.packages/<appId>/node_modules` must NOT falsely count
    await mkdir(join(root, '.packages', appId, 'node_modules'), { recursive: true });
    expect(hasInstalledAppNodeModules(root, appId)).toBe(false);

    // Real SDK-managed `.pkg-cache/apps/<appId>/node_modules` must return true
    await mkdir(getAppPackagesDir(root, appId).nodeModulesDir, { recursive: true });
    expect(hasInstalledAppNodeModules(root, appId)).toBe(true);
  });

  it('distinguishes declared meta.json dependencies safely', () => {
    expect(hasDeclaredMetaDependencies(JSON.stringify({ dependencies: { xlsx: '^0.18.5' } }))).toBe(true);
    expect(hasDeclaredMetaDependencies(JSON.stringify({ dependencies: {} }))).toBe(false);
    expect(hasDeclaredMetaDependencies(JSON.stringify({ id: 'a' }))).toBe(false);
    expect(hasDeclaredMetaDependencies('not-json')).toBe(false);
    expect(hasDeclaredMetaDependencies(undefined)).toBe(false);
  });
});

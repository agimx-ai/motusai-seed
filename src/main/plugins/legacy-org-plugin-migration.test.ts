import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pluginConfigurationKey } from '../../shared/contracts';
import { SeedStore } from '../store';
import { migrateLegacyOrgPlugin } from './legacy-org-plugin-migration';

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text, 'utf8'),
    decryptString: (buffer: Buffer) => buffer.toString('utf8'),
  },
}));

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('legacy organization plugin migration', () => {
  it('migrates configs, secrets, plugin data, local scopes, theme bindings, and files once while preserving legacy records & files', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-legacy-org-migration-'));
    tempDirs.push(userData);

    const legacyId = 'com.example.gateway';
    const targetId = 'com.example.gateway.org-11111111-1111-4111-8111-111111111111';

    const store = new SeedStore(userData, 'MotusAI Seed');
    await store.load();
    try {
      await store.setPluginConfiguration(pluginConfigurationKey(legacyId, 'connection'), {
        values: { edgeBaseUrl: 'https://edge.example.com' },
      });
      await store.setPluginSecret(legacyId, 'session_token', 'tok-secret-legacy');
      await store.savePluginData(legacyId, { cursor: 42, cachedAt: '2026-12-10T00:00:00Z' }, 0);
      await store.setThemeBindings({
        light: { pluginId: legacyId, themeId: 'default-light' },
        dark: { pluginId: 'com.other.theme', themeId: 'night' },
      });
      const authId = await store.authorizeLocalClient({
        pluginId: legacyId,
        clientId: 'client-1',
        installationId: 'inst-1',
        displayName: 'Local Client',
        token: 'tok-local',
      });

      const legacyDataDir = join(userData, 'plugin-data', legacyId);
      await mkdir(join(legacyDataDir, 'nested'), { recursive: true });
      await writeFile(join(legacyDataDir, 'nested', 'cache.json'), '{"ok":true}\n');

      const migrateLegacyPluginId = vi.fn(async () => ({
        migratedInstall: true,
      }));

      const first = await migrateLegacyOrgPlugin({
        userDataPath: userData,
        legacyId,
        targetId,
        installer: { migrateLegacyPluginId },
        store,
      });

      expect(first).toEqual({
        migrated: true,
        reason: 'migrated',
        legacyId,
        targetId,
        copiedConfigs: 1,
        copiedSecrets: 1,
        copiedPluginData: true,
        copiedFiles: 1,
        migratedClientScopes: 1,
        migratedInstall: true,
      });
      expect(migrateLegacyPluginId).toHaveBeenCalledTimes(1);
      expect(migrateLegacyPluginId).toHaveBeenCalledWith(legacyId, targetId);
      expect(await store.legacyOrgPluginMigratedAt(legacyId)).toBeTruthy();

      // Target received all migrated records & files
      expect(store.pluginConfiguration(pluginConfigurationKey(targetId, 'connection'))).toEqual({
        values: { edgeBaseUrl: 'https://edge.example.com' },
      });
      expect(store.pluginSecret(targetId, 'session_token')).toBe('tok-secret-legacy');
      expect(await store.loadPluginData(targetId)).toMatchObject({
        revision: 1,
        data: { cursor: 42, cachedAt: '2026-12-10T00:00:00Z' },
      });
      expect(await store.hasLocalClientAuthorization(targetId, authId)).toBe(true);
      expect(store.themeBindings()).toEqual({
        light: { pluginId: targetId, themeId: 'default-light' },
        dark: { pluginId: 'com.other.theme', themeId: 'night' },
      });
      expect(await readFile(join(userData, 'plugin-data', targetId, 'nested', 'cache.json'), 'utf8')).toBe('{"ok":true}\n');

      // Legacy directory & legacy stored records remain intact for rollback
      expect(await readFile(join(legacyDataDir, 'nested', 'cache.json'), 'utf8')).toBe('{"ok":true}\n');
      expect(store.pluginConfigurationEntries(legacyId)).toHaveLength(1);
      expect(store.pluginSecret(legacyId, 'session_token')).toBe('tok-secret-legacy');
      expect((await store.loadPluginData(legacyId)).data).toEqual({ cursor: 42, cachedAt: '2026-12-10T00:00:00Z' });
      expect(await store.hasLocalClientAuthorization(legacyId, authId)).toBe(true);

      // Second run is strictly idempotent and does not re-run installer migration
      const second = await migrateLegacyOrgPlugin({
        userDataPath: userData,
        legacyId,
        targetId,
        installer: { migrateLegacyPluginId },
        store,
      });
      expect(second).toEqual({
        migrated: false,
        reason: 'already_migrated',
        legacyId,
        targetId,
        copiedConfigs: 0,
        copiedSecrets: 0,
        copiedPluginData: false,
        copiedFiles: 0,
        migratedClientScopes: 0,
        migratedInstall: false,
      });
      expect(migrateLegacyPluginId).toHaveBeenCalledTimes(1);
    } finally {
      await store.close();
    }
  });

  it('preserves existing target secrets, configs, pluginData, and files while filling missing ones and keeping legacy untouched', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-legacy-org-merge-'));
    tempDirs.push(userData);

    const legacyId = 'com.example.gateway';
    const targetId = 'com.example.gateway.org-11111111-1111-4111-8111-111111111111';

    const store = new SeedStore(userData, 'MotusAI Seed');
    await store.load();
    try {
      await store.setPluginConfiguration(pluginConfigurationKey(targetId, 'connection'), { values: { mode: 'new' } });
      await store.setPluginConfiguration(pluginConfigurationKey(legacyId, 'connection'), { values: { mode: 'old' } });
      await store.setPluginConfiguration(pluginConfigurationKey(legacyId, 'extra'), { values: { retries: 3 } });

      await store.setPluginSecret(targetId, 'session_token', 'new-token');
      await store.setPluginSecret(legacyId, 'session_token', 'old-token');
      await store.setPluginSecret(legacyId, 'refresh_token', 'old-refresh');

      await store.savePluginData(targetId, { state: 'new' }, 0);
      await store.savePluginData(legacyId, { state: 'old' }, 0);

      const legacyDataDir = join(userData, 'plugin-data', legacyId);
      const targetDataDir = join(userData, 'plugin-data', targetId);
      await mkdir(legacyDataDir, { recursive: true });
      await mkdir(targetDataDir, { recursive: true });
      await writeFile(join(targetDataDir, 'state.json'), '{"version":"new"}\n');
      await writeFile(join(legacyDataDir, 'state.json'), '{"version":"old"}\n');
      await writeFile(join(legacyDataDir, 'legacy-only.json'), '{"only":"legacy"}\n');

      const result = await migrateLegacyOrgPlugin({
        userDataPath: userData,
        legacyId,
        targetId,
        installer: {
          migrateLegacyPluginId: vi.fn(async () => ({ migratedInstall: false })),
        },
        store,
      });

      expect(result.migrated).toBe(true);
      expect(result.copiedConfigs).toBe(1);
      expect(result.copiedSecrets).toBe(1);
      expect(result.copiedPluginData).toBe(false);
      expect(result.copiedFiles).toBe(1);
      expect(result.migratedInstall).toBe(false);

      expect(store.pluginConfiguration(pluginConfigurationKey(targetId, 'connection'))).toEqual({
        values: { mode: 'new' },
      });
      expect(store.pluginConfiguration(pluginConfigurationKey(targetId, 'extra'))).toEqual({
        values: { retries: 3 },
      });
      expect(store.pluginSecret(targetId, 'session_token')).toBe('new-token');
      expect(store.pluginSecret(targetId, 'refresh_token')).toBe('old-refresh');
      expect((await store.loadPluginData(targetId)).data).toEqual({ state: 'new' });
      expect(await readFile(join(targetDataDir, 'state.json'), 'utf8')).toBe('{"version":"new"}\n');
      expect(await readFile(join(targetDataDir, 'legacy-only.json'), 'utf8')).toBe('{"only":"legacy"}\n');

      // Legacy remains untouched
      expect(store.pluginSecret(legacyId, 'session_token')).toBe('old-token');
      expect(await readFile(join(legacyDataDir, 'state.json'), 'utf8')).toBe('{"version":"old"}\n');
    } finally {
      await store.close();
    }
  });

  it('does not set the migration marker if installer migration throws', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-legacy-org-fail-'));
    tempDirs.push(userData);

    const legacyId = 'com.example.gateway';
    const targetId = 'com.example.gateway.org-11111111-1111-4111-8111-111111111111';

    const store = new SeedStore(userData, 'MotusAI Seed');
    await store.load();
    try {
      await store.setPluginSecret(legacyId, 'session_token', 'tok-keep');
      const legacyDataDir = join(userData, 'plugin-data', legacyId);
      await mkdir(legacyDataDir, { recursive: true });
      await writeFile(join(legacyDataDir, 'data.json'), '{"keep":true}\n');

      await expect(
        migrateLegacyOrgPlugin({
          userDataPath: userData,
          legacyId,
          targetId,
          installer: {
            migrateLegacyPluginId: vi.fn(async () => {
              throw new Error('disk full');
            }),
          },
          store,
        }),
      ).rejects.toThrow('disk full');

      expect(await store.legacyOrgPluginMigratedAt(legacyId)).toBeUndefined();
      expect(store.pluginSecret(legacyId, 'session_token')).toBe('tok-keep');
      expect(await readFile(join(legacyDataDir, 'data.json'), 'utf8')).toBe('{"keep":true}\n');
    } finally {
      await store.close();
    }
  });
});

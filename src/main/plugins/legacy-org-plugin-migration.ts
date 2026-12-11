import { copyFile, lstat, mkdir, readdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  pluginConfigurationKey,
  type SeedThemeBindings,
  type StoredPluginConfiguration,
} from '../../shared/contracts';
import { parseOrgPluginInstanceId } from '../../shared/plugin-instance';
import { pluginIdSchema } from '../../shared/validation';

export type LegacyOrgMigrationInstaller = {
  migrateLegacyPluginId(
    legacyId: string,
    targetId: string,
  ): Promise<{ migratedInstall: boolean }>;
};

export type LegacyOrgMigrationStore = {
  legacyOrgPluginMigratedAt(pluginId: string): Promise<string | undefined>;
  markLegacyOrgPluginMigrated(pluginId: string, timestamp: string): Promise<void>;
  pluginConfigurationEntries(pluginId: string): Array<{ settingId: string; value: StoredPluginConfiguration }>;
  pluginConfiguration(key: string): StoredPluginConfiguration | undefined;
  setPluginConfigurations(updates: Record<string, StoredPluginConfiguration>): Promise<void>;
  pluginSecretEntries(pluginId: string): Array<{ key: string; value: string }>;
  pluginSecret(pluginId: string, key: string): string | undefined;
  setPluginSecret(pluginId: string, key: string, value: string): Promise<void>;
  loadPluginData(pluginId: string): Promise<{ revision: number; data: unknown }>;
  savePluginData(pluginId: string, data: unknown, expectedRevision: number): Promise<unknown>;
  copyLocalClientScopes(fromPluginId: string, toPluginId: string): Promise<number>;
  themeBindings?: () => SeedThemeBindings;
  setThemeBindings?: (bindings: SeedThemeBindings) => Promise<void>;
};

export type LegacyOrgMigrationResult = {
  migrated: boolean;
  reason: 'migrated' | 'already_migrated';
  legacyId: string;
  targetId: string;
  copiedConfigs: number;
  copiedSecrets: number;
  copiedPluginData: boolean;
  copiedFiles: number;
  migratedClientScopes: number;
  migratedInstall: boolean;
};

async function exists(targetPath: string): Promise<boolean> {
  try {
    await lstat(targetPath);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function resolveSafePluginDataRoot(userDataPath: string): Promise<string | undefined> {
  const root = join(userDataPath, 'plugin-data');
  try {
    const metadata = await lstat(root);
    const resolvedRoot = await realpath(root);
    const expectedRoot = join(await realpath(userDataPath), 'plugin-data');
    if (!metadata.isDirectory() || metadata.isSymbolicLink() || resolvedRoot !== expectedRoot) {
      throw new Error('Unsafe plugin-data root directory.');
    }
    return resolvedRoot;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function copyDirectoryPreserveExisting(sourceRoot: string, destinationRoot: string): Promise<number> {
  let copied = 0;
  async function visit(srcDir: string, dstDir: string) {
    const srcStat = await lstat(srcDir);
    if (!srcStat.isDirectory() || srcStat.isSymbolicLink()) return;
    await mkdir(dstDir, { recursive: true });
    const entries = await readdir(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      const srcPath = join(srcDir, entry.name);
      const dstPath = join(dstDir, entry.name);
      const entryStat = await lstat(srcPath);
      if (entryStat.isSymbolicLink()) continue;
      if (entryStat.isDirectory()) {
        await visit(srcPath, dstPath);
      } else if (entryStat.isFile()) {
        if (await exists(dstPath)) continue;
        await copyFile(srcPath, dstPath);
        copied += 1;
      }
    }
  }
  await visit(sourceRoot, destinationRoot);
  return copied;
}

/**
 * Idempotent one-time migration from an unscoped legacy organization plugin
 * (`<packageId>`) to `<packageId>.org-<orgId>`, preserving all legacy files,
 * install records, and stored data intact for safe rollback.
 */
export async function migrateLegacyOrgPlugin(options: {
  userDataPath: string;
  legacyId: string;
  targetId: string;
  installer: LegacyOrgMigrationInstaller;
  store: LegacyOrgMigrationStore;
}): Promise<LegacyOrgMigrationResult> {
  const legacyId = pluginIdSchema.parse(options.legacyId);
  const targetId = pluginIdSchema.parse(options.targetId);
  if (legacyId === targetId) {
    throw new Error('Legacy and target plugin IDs must be distinct.');
  }
  if (parseOrgPluginInstanceId(legacyId)) {
    throw new Error(`Expected unscoped legacy plugin ID, received: ${legacyId}`);
  }
  if (!parseOrgPluginInstanceId(targetId)) {
    throw new Error(`Expected org-scoped target plugin ID, received: ${targetId}`);
  }

  const alreadyMigrated = await options.store.legacyOrgPluginMigratedAt(legacyId);
  if (alreadyMigrated) {
    return {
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
    };
  }

  // 1. Copy plugin configurations without overwriting existing target keys
  const legacyConfigs = options.store.pluginConfigurationEntries(legacyId);
  const configUpdates: Record<string, StoredPluginConfiguration> = {};
  for (const { settingId, value } of legacyConfigs) {
    const targetKey = pluginConfigurationKey(targetId, settingId);
    if (options.store.pluginConfiguration(targetKey) === undefined) {
      configUpdates[targetKey] = value;
    }
  }
  const copiedConfigs = Object.keys(configUpdates).length;
  if (copiedConfigs > 0) {
    await options.store.setPluginConfigurations(configUpdates);
  }

  // 2. Copy plugin secrets without overwriting existing target keys
  const legacySecrets = options.store.pluginSecretEntries(legacyId);
  let copiedSecrets = 0;
  for (const { key, value } of legacySecrets) {
    if (options.store.pluginSecret(targetId, key) === undefined) {
      await options.store.setPluginSecret(targetId, key, value);
      copiedSecrets += 1;
    }
  }

  // 3. Copy encrypted plugin data JSON if target has no record yet
  let copiedPluginData = false;
  const legacyData = await options.store.loadPluginData(legacyId);
  if (legacyData.revision > 0 && legacyData.data !== null) {
    const targetData = await options.store.loadPluginData(targetId);
    if (targetData.revision === 0) {
      await options.store.savePluginData(targetId, legacyData.data, 0);
      copiedPluginData = true;
    }
  }

  // 4. Copy local client authorization scopes
  const migratedClientScopes = await options.store.copyLocalClientScopes(legacyId, targetId);

  // 5. Remap theme bindings if pointing at legacyId
  if (options.store.themeBindings && options.store.setThemeBindings) {
    const bindings = options.store.themeBindings();
    let themeChanged = false;
    const nextBindings: SeedThemeBindings = { ...bindings };
    if (bindings.light?.pluginId === legacyId) {
      nextBindings.light = { ...bindings.light, pluginId: targetId };
      themeChanged = true;
    }
    if (bindings.dark?.pluginId === legacyId) {
      nextBindings.dark = { ...bindings.dark, pluginId: targetId };
      themeChanged = true;
    }
    if (themeChanged) {
      await options.store.setThemeBindings(nextBindings);
    }
  }

  // 6. Copy plugin-data directory preserving existing destination files (never delete legacy files)
  const safeDataRoot = await resolveSafePluginDataRoot(options.userDataPath);
  let copiedFiles = 0;
  if (safeDataRoot) {
    const candidateLegacyDir = resolve(safeDataRoot, legacyId);
    if (await exists(candidateLegacyDir)) {
      const metadata = await lstat(candidateLegacyDir);
      const resolvedLegacyDir = await realpath(candidateLegacyDir);
      if (!metadata.isDirectory() || metadata.isSymbolicLink() || resolvedLegacyDir !== candidateLegacyDir) {
        throw new Error(`Unsafe legacy plugin-data path: ${candidateLegacyDir}`);
      }
      const targetDataDir = resolve(safeDataRoot, targetId);
      copiedFiles = await copyDirectoryPreserveExisting(candidateLegacyDir, targetDataDir);
    }
  }

  // 7. Copy installer state & package files if target is not yet installed (keep legacy install intact)
  const { migratedInstall } = await options.installer.migrateLegacyPluginId(legacyId, targetId);

  // 8. Record one-time completion marker only after all copy steps succeed
  await options.store.markLegacyOrgPluginMigrated(legacyId, new Date().toISOString());

  return {
    migrated: true,
    reason: 'migrated',
    legacyId,
    targetId,
    copiedConfigs,
    copiedSecrets,
    copiedPluginData,
    copiedFiles,
    migratedClientScopes,
    migratedInstall,
  };
}

import { copyFile, lstat, mkdir, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BUILTIN_AGENT_STORAGE_ID,
  LEGACY_AGENT_HARNESS_PLUGIN_ID,
} from '../../shared/agent-runtime';
import { pluginConfigurationKey, type StoredPluginConfiguration } from '../../shared/contracts';

export type LegacyAgentMigrationStore = {
  legacyAgentHarnessMigratedAt(): Promise<string | undefined>;
  markLegacyAgentHarnessMigrated(timestamp: string): Promise<void>;
  pluginConfigurationEntries(pluginId: string): Array<{ settingId: string; value: StoredPluginConfiguration }>;
  pluginConfiguration(key: string): StoredPluginConfiguration | undefined;
  setPluginConfigurations(updates: Record<string, StoredPluginConfiguration>): Promise<void>;
  pluginSecretEntries(pluginId: string): Array<{ key: string; value: string }>;
  pluginSecret(pluginId: string, key: string): string | undefined;
  setPluginSecret(pluginId: string, key: string, value: string): Promise<void>;
  copyLocalClientScopes(fromPluginId: string, toPluginId: string): Promise<number>;
};

export type LegacyAgentMigrationResult = {
  migrated: boolean;
  reason: 'migrated' | 'already_migrated' | 'no_legacy_data';
  copiedConfigs: number;
  copiedSecrets: number;
  copiedFiles: number;
  migratedClientScopes: number;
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

/**
 * Recursively copy legacy agent-harness files into the built-in agent-runtime directory.
 * Never deletes source files and skips symlinks or files already present at destination.
 */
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
 * Isolated, idempotent one-time migration from the retired `com.motusai.seed.agent-harness`
 * plugin to Seed's built-in pi-agent runtime storage.
 */
export async function migrateLegacyAgentHarness(options: {
  userDataPath: string;
  store: LegacyAgentMigrationStore;
}): Promise<LegacyAgentMigrationResult> {
  const alreadyMigrated = await options.store.legacyAgentHarnessMigratedAt();
  if (alreadyMigrated) {
    return {
      migrated: false,
      reason: 'already_migrated',
      copiedConfigs: 0,
      copiedSecrets: 0,
      copiedFiles: 0,
      migratedClientScopes: 0,
    };
  }

  const legacyConfigs = options.store.pluginConfigurationEntries(LEGACY_AGENT_HARNESS_PLUGIN_ID);
  const legacySecrets = options.store.pluginSecretEntries(LEGACY_AGENT_HARNESS_PLUGIN_ID);
  const legacyDataDir = join(options.userDataPath, 'plugin-data', LEGACY_AGENT_HARNESS_PLUGIN_ID);
  const hasLegacyDir = await exists(legacyDataDir);
  const migratedClientScopes = await options.store.copyLocalClientScopes(
    LEGACY_AGENT_HARNESS_PLUGIN_ID,
    BUILTIN_AGENT_STORAGE_ID,
  );

  if (!legacyConfigs.length && !legacySecrets.length && !hasLegacyDir && migratedClientScopes === 0) {
    await options.store.markLegacyAgentHarnessMigrated(new Date().toISOString());
    return {
      migrated: false,
      reason: 'no_legacy_data',
      copiedConfigs: 0,
      copiedSecrets: 0,
      copiedFiles: 0,
      migratedClientScopes: 0,
    };
  }

  const configUpdates: Record<string, StoredPluginConfiguration> = {};
  for (const { settingId, value } of legacyConfigs) {
    const targetKey = pluginConfigurationKey(BUILTIN_AGENT_STORAGE_ID, settingId);
    if (options.store.pluginConfiguration(targetKey) === undefined) {
      configUpdates[targetKey] = value;
    }
  }
  const copiedConfigs = Object.keys(configUpdates).length;
  if (copiedConfigs > 0) {
    await options.store.setPluginConfigurations(configUpdates);
  }

  let copiedSecrets = 0;
  for (const { key, value } of legacySecrets) {
    if (options.store.pluginSecret(BUILTIN_AGENT_STORAGE_ID, key) === undefined) {
      await options.store.setPluginSecret(BUILTIN_AGENT_STORAGE_ID, key, value);
      copiedSecrets += 1;
    }
  }

  const targetDataDir = join(options.userDataPath, 'agent-runtime');
  const copiedFiles = hasLegacyDir ? await copyDirectoryPreserveExisting(legacyDataDir, targetDataDir) : 0;

  await options.store.markLegacyAgentHarnessMigrated(new Date().toISOString());
  return {
    migrated: true,
    reason: 'migrated',
    copiedConfigs,
    copiedSecrets,
    copiedFiles,
    migratedClientScopes,
  };
}

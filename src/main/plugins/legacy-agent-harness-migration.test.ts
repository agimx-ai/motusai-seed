import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_AGENT_STORAGE_ID, LEGACY_AGENT_HARNESS_PLUGIN_ID } from '../../shared/agent-runtime';
import { pluginConfigurationKey } from '../../shared/contracts';
import { migrateLegacyAgentHarness } from './legacy-agent-harness-migration';
import { SeedStore } from '../store';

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

describe('legacy agent-harness migration', () => {
  it('migrates configs, secrets, files, and local client scopes once without deleting legacy files', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-legacy-migration-'));
    tempDirs.push(userData);

    const store = new SeedStore(userData, 'MotusAI Seed');
    await store.load();
    try {
      await store.setPluginConfiguration(
        pluginConfigurationKey(LEGACY_AGENT_HARNESS_PLUGIN_ID, 'custom-conversation-models'),
        { default_profile_id: 'custom-1', profiles: [{ id: 'custom-1', provider: 'openai', model: 'gpt-4.1-mini', api_key: 'sk-old' }] },
      );
      await store.setPluginConfiguration(
        pluginConfigurationKey(LEGACY_AGENT_HARNESS_PLUGIN_ID, 'global-memory'),
        { values: { mode: 'read_only' } },
      );
      await store.setPluginSecret(LEGACY_AGENT_HARNESS_PLUGIN_ID, 'provider_key', 'secret-val');
      const authId = await store.authorizeLocalClient({
        pluginId: LEGACY_AGENT_HARNESS_PLUGIN_ID,
        clientId: 'obsidian-seed',
        installationId: 'install-1',
        displayName: 'Obsidian',
        token: 'tok-123',
      });

      const legacyDir = join(userData, 'plugin-data', LEGACY_AGENT_HARNESS_PLUGIN_ID);
      await mkdir(join(legacyDir, 'memory'), { recursive: true });
      await mkdir(join(legacyDir, 'skills', 'demo-skill'), { recursive: true });
      await mkdir(join(legacyDir, 'sessions'), { recursive: true });
      await writeFile(join(legacyDir, 'memory', 'state.json'), '{"schema_version":1,"revision":2,"generation":0,"entries":[],"receipts":[]}\n');
      await writeFile(join(legacyDir, 'skills', 'demo-skill', 'SKILL.md'), '---\nname: Demo\ndescription: Demo skill\n---\nBody\n');
      await writeFile(join(legacyDir, 'sessions', 'conv-1.jsonl'), '{"type":"session","id":"conv-1"}\n');

      const first = await migrateLegacyAgentHarness({ userDataPath: userData, store });
      expect(first).toEqual({
        migrated: true,
        reason: 'migrated',
        copiedConfigs: 2,
        copiedSecrets: 1,
        copiedFiles: 3,
        migratedClientScopes: 1,
      });

      // Verify new built-in storage received copied data
      expect(
        store.pluginConfiguration(pluginConfigurationKey(BUILTIN_AGENT_STORAGE_ID, 'custom-conversation-models')),
      ).toMatchObject({ default_profile_id: 'custom-1' });
      expect(store.pluginSecret(BUILTIN_AGENT_STORAGE_ID, 'provider_key')).toBe('secret-val');
      expect(await store.hasLocalClientAuthorization(BUILTIN_AGENT_STORAGE_ID, authId)).toBe(true);
      expect(await store.hasLocalClientAuthorization(LEGACY_AGENT_HARNESS_PLUGIN_ID, authId)).toBe(true);
      expect(await readFile(join(userData, 'agent-runtime', 'sessions', 'conv-1.jsonl'), 'utf8')).toContain('conv-1');
      // Original files must remain intact
      expect(await readFile(join(legacyDir, 'sessions', 'conv-1.jsonl'), 'utf8')).toContain('conv-1');
      // Built-in storage must never appear in orphaned plugin cleanup list
      expect(store.pluginDataIds()).not.toContain(BUILTIN_AGENT_STORAGE_ID);

      // Second run is strictly idempotent
      const second = await migrateLegacyAgentHarness({ userDataPath: userData, store });
      expect(second.migrated).toBe(false);
      expect(second.reason).toBe('already_migrated');
    } finally {
      await store.close();
    }
  });

  it('marks clean environments without failing', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-clean-migration-'));
    tempDirs.push(userData);
    const store = new SeedStore(userData, 'MotusAI Seed');
    await store.load();
    try {
      const result = await migrateLegacyAgentHarness({ userDataPath: userData, store });
      expect(result.migrated).toBe(false);
      expect(result.reason).toBe('no_legacy_data');
      expect(await store.legacyAgentHarnessMigratedAt()).toBeTruthy();
    } finally {
      await store.close();
    }
  });
});

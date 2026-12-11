import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SeedStore } from '../store';
import { migrateLegacyWorkbenchesToOrg } from './legacy-workbench-org-migration';
import { vi } from 'vitest';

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

describe('legacy workbench organization migration', () => {
  it('tags legacy apps & folders with company org, backs up workbench.json, and is strictly idempotent', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-legacy-wb-migration-'));
    tempDirs.push(userData);

    const companyOrgId = 'ed8f512e-8aa9-4665-82e6-faa2ca9999a9';
    const otherOrgId = 'a08ac4dc-f6c8-4346-b7de-c6c813be1cfb';
    const workbenchRoot = join(userData, 'workbench');
    await mkdir(join(workbenchRoot, 'apps', 'app-1'), { recursive: true });
    await mkdir(join(workbenchRoot, 'apps', 'app-2'), { recursive: true });

    const originalManifest = {
      schemaVersion: 1,
      workbenchApiVersion: 1,
      activeAppId: 'app-1',
      folders: [
        {
          id: 'folder-1',
          name: '生产分析',
          order: 0,
          updatedAt: '2026-12-10T00:00:00.000Z',
        },
      ],
      apps: [
        {
          id: 'app-1',
          name: 'EPL 排产',
          description: '',
          icon: 'calendar',
          pinned: false,
          folderId: 'folder-1',
          order: 0,
          updatedAt: '2026-12-10T00:00:00.000Z',
        },
        {
          id: 'app-2',
          name: 'Sinno 对账',
          description: '',
          icon: 'file',
          pinned: false,
          order: 1,
          updatedAt: '2026-12-10T00:00:00.000Z',
          cloud: {
            workbenchId: 'wb-2',
            dataSpaceId: null,
            role: 'owner',
            permission: 'owner',
            dataAccess: 'read_write',
            headSeq: 1,
            isFork: false,
            providerPluginId: `com.motusai.seed.edge.org-${otherOrgId}`,
          },
        },
      ],
    };
    await writeFile(join(workbenchRoot, 'workbench.json'), JSON.stringify(originalManifest, null, 2));

    const store = new SeedStore(userData, 'MotusAI Seed');
    await store.load();
    try {
      const first = await migrateLegacyWorkbenchesToOrg({
        userDataPath: userData,
        organizationId: companyOrgId,
        store,
      });

      expect(first).toEqual({
        migrated: true,
        reason: 'migrated',
        organizationId: companyOrgId,
        taggedApps: 2,
        taggedFolders: 1,
        importedSandboxApps: 0,
      });

      const backup = JSON.parse(await readFile(join(workbenchRoot, 'workbench.legacy-backup.json'), 'utf8'));
      expect(backup).toEqual(originalManifest);

      const migrated = JSON.parse(await readFile(join(workbenchRoot, 'workbench.json'), 'utf8'));
      expect(migrated.folders[0].organizationId).toBe(companyOrgId);
      expect(migrated.apps.find((a: { id: string }) => a.id === 'app-1').organizationId).toBe(companyOrgId);
      // Respects existing cloud.providerPluginId org when present
      expect(migrated.apps.find((a: { id: string }) => a.id === 'app-2').organizationId).toBe(otherOrgId);
      expect(await store.legacyWorkbenchOrgMigratedAt()).toBeTruthy();

      const second = await migrateLegacyWorkbenchesToOrg({
        userDataPath: userData,
        organizationId: otherOrgId,
        store,
      });
      expect(second).toEqual({
        migrated: false,
        reason: 'already_migrated',
        organizationId: otherOrgId,
        taggedApps: 0,
        taggedFolders: 0,
        importedSandboxApps: 0,
      });
    } finally {
      await store.close();
    }
  });

  it('folds apps from workbench-orgs/<orgId> sandboxes into unified workbench without deleting sandbox backup', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-legacy-wb-sandbox-'));
    tempDirs.push(userData);

    const companyOrgId = 'ed8f512e-8aa9-4665-82e6-faa2ca9999a9';
    const sandboxOrgId = 'a08ac4dc-f6c8-4346-b7de-c6c813be1cfb';
    const sandboxAppDir = join(userData, 'workbench-orgs', sandboxOrgId, 'apps', 'sandbox-app');
    await mkdir(sandboxAppDir, { recursive: true });
    await writeFile(join(sandboxAppDir, 'meta.json'), '{"id":"sandbox-app","name":"沙箱工作台"}\n');
    await writeFile(
      join(userData, 'workbench-orgs', sandboxOrgId, 'workbench.json'),
      JSON.stringify({
        schemaVersion: 1,
        workbenchApiVersion: 1,
        apps: [
          {
            id: 'sandbox-app',
            name: '沙箱工作台',
            description: '',
            icon: 'layout-grid',
            pinned: false,
            order: 0,
            updatedAt: '2026-12-11T00:00:00.000Z',
          },
        ],
      }),
    );

    const store = new SeedStore(userData, 'MotusAI Seed');
    await store.load();
    try {
      const result = await migrateLegacyWorkbenchesToOrg({
        userDataPath: userData,
        organizationId: companyOrgId,
        store,
      });

      expect(result).toEqual({
        migrated: true,
        reason: 'migrated',
        organizationId: companyOrgId,
        taggedApps: 0,
        taggedFolders: 0,
        importedSandboxApps: 1,
      });

      const unified = JSON.parse(await readFile(join(userData, 'workbench', 'workbench.json'), 'utf8'));
      expect(unified.apps).toHaveLength(1);
      expect(unified.apps[0]).toMatchObject({ id: 'sandbox-app', organizationId: sandboxOrgId });
      expect(await readFile(join(userData, 'workbench', 'apps', 'sandbox-app', 'meta.json'), 'utf8')).toContain(
        '沙箱工作台',
      );
      // Original workbench-orgs directory remains intact as backup
      expect(await readFile(join(sandboxAppDir, 'meta.json'), 'utf8')).toContain('沙箱工作台');
    } finally {
      await store.close();
    }
  });
});

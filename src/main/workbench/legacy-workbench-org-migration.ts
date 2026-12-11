import { randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { WorkbenchManifest, WorkbenchManifestAppEntry, WorkbenchManifestFolderEntry } from '@motus-ai/seed-sdk/workbench/contracts';
import { parseOrgPluginInstanceId } from '../../shared/plugin-instance';

export type LegacyWorkbenchMigrationStore = {
  legacyWorkbenchOrgMigratedAt(): Promise<string | undefined>;
  markLegacyWorkbenchOrgMigrated(timestamp: string): Promise<void>;
};

export type LegacyWorkbenchMigrationResult = {
  migrated: boolean;
  reason: 'migrated' | 'already_migrated' | 'no_legacy_data';
  organizationId: string;
  taggedApps: number;
  taggedFolders: number;
  importedSandboxApps: number;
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

function tryReadManifest(raw: string): WorkbenchManifest | null {
  try {
    const parsed = JSON.parse(raw) as Partial<WorkbenchManifest> | null;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.apps)) return null;
    return {
      schemaVersion: 1,
      workbenchApiVersion: 1,
      ...(typeof parsed.activeAppId === 'string' && parsed.activeAppId ? { activeAppId: parsed.activeAppId } : {}),
      ...(Array.isArray(parsed.folders) ? { folders: parsed.folders } : {}),
      apps: parsed.apps,
    };
  } catch {
    return null;
  }
}

/**
 * Idempotent one-time migration assigning legacy unscoped workbenches/folders to the
 * user's primary company organization, backing up `workbench.json`, and importing any
 * apps created inside `workbench-orgs/<orgId>/` (keeping `workbench-orgs/` intact).
 */
export async function migrateLegacyWorkbenchesToOrg(options: {
  userDataPath: string;
  organizationId: string;
  store: LegacyWorkbenchMigrationStore;
}): Promise<LegacyWorkbenchMigrationResult> {
  const organizationId = options.organizationId.trim();
  if (!organizationId) {
    throw new Error('Target organizationId is required for legacy workbench migration.');
  }

  const alreadyMigrated = await options.store.legacyWorkbenchOrgMigratedAt();
  if (alreadyMigrated) {
    return {
      migrated: false,
      reason: 'already_migrated',
      organizationId,
      taggedApps: 0,
      taggedFolders: 0,
      importedSandboxApps: 0,
    };
  }

  const workbenchRoot = join(options.userDataPath, 'workbench');
  const manifestPath = join(workbenchRoot, 'workbench.json');
  const backupPath = join(workbenchRoot, 'workbench.legacy-backup.json');
  const sandboxRoot = join(options.userDataPath, 'workbench-orgs');

  const manifestExisted = await exists(manifestPath);
  let manifest: WorkbenchManifest | null = manifestExisted
    ? tryReadManifest(await readFile(manifestPath, 'utf8').catch(() => ''))
    : null;

  // Collect apps from legacy workbench-orgs/<orgDir> sandboxes that aren't already in main workbench
  const sandboxAppsToImport: Array<{
    orgDir: string;
    app: WorkbenchManifestAppEntry;
    sourceAppDir: string;
    folders: WorkbenchManifestFolderEntry[];
  }> = [];
  if (await exists(sandboxRoot)) {
    const sandboxStat = await lstat(sandboxRoot);
    if (sandboxStat.isDirectory() && !sandboxStat.isSymbolicLink()) {
      const orgEntries = await readdir(sandboxRoot, { withFileTypes: true });
      const knownAppIds = new Set((manifest?.apps ?? []).map((item) => item.id));
      for (const orgEntry of orgEntries) {
        if (!orgEntry.isDirectory()) continue;
        const orgDirPath = join(sandboxRoot, orgEntry.name);
        const orgStat = await lstat(orgDirPath).catch(() => null);
        if (!orgStat || orgStat.isSymbolicLink()) continue;
        const orgManifestPath = join(orgDirPath, 'workbench.json');
        if (!(await exists(orgManifestPath))) continue;
        const orgManifest = tryReadManifest(await readFile(orgManifestPath, 'utf8').catch(() => ''));
        if (!orgManifest?.apps.length) continue;
        const folderById = new Map((orgManifest.folders ?? []).map((f) => [f.id, f]));
        for (const app of orgManifest.apps) {
          if (!app?.id || knownAppIds.has(app.id)) continue;
          const appDir = join(orgDirPath, 'apps', app.id);
          const appStat = await lstat(appDir).catch(() => null);
          if (!appStat || !appStat.isDirectory() || appStat.isSymbolicLink()) continue;
          const referencedFolders: WorkbenchManifestFolderEntry[] = [];
          let cursorFolderId = app.folderId;
          const visitedFolderIds = new Set<string>();
          while (cursorFolderId && !visitedFolderIds.has(cursorFolderId)) {
            visitedFolderIds.add(cursorFolderId);
            const f = folderById.get(cursorFolderId);
            if (!f) break;
            referencedFolders.push(f);
            cursorFolderId = f.parentId;
          }
          knownAppIds.add(app.id);
          sandboxAppsToImport.push({
            orgDir: orgEntry.name,
            app,
            sourceAppDir: appDir,
            folders: referencedFolders,
          });
        }
      }
    }
  }

  const hasExistingContent = Boolean(manifest && (manifest.apps.length > 0 || (manifest.folders?.length ?? 0) > 0));
  if (!hasExistingContent && sandboxAppsToImport.length === 0) {
    await options.store.markLegacyWorkbenchOrgMigrated(new Date().toISOString());
    return {
      migrated: false,
      reason: 'no_legacy_data',
      organizationId,
      taggedApps: 0,
      taggedFolders: 0,
      importedSandboxApps: 0,
    };
  }

  await mkdir(workbenchRoot, { recursive: true });
  await mkdir(join(workbenchRoot, 'apps'), { recursive: true });

  if (manifestExisted && !(await exists(backupPath))) {
    await copyFile(manifestPath, backupPath);
  }

  const nextManifest: WorkbenchManifest = manifest ?? {
    schemaVersion: 1,
    workbenchApiVersion: 1,
    apps: [],
  };

  let importedSandboxApps = 0;
  const folderMap = new Map((nextManifest.folders ?? []).map((f) => [f.id, f]));
  for (const item of sandboxAppsToImport) {
    const destAppDir = join(workbenchRoot, 'apps', item.app.id);
    if (!(await exists(destAppDir))) {
      await copyDirectoryPreserveExisting(item.sourceAppDir, destAppDir);
    }
    for (const folder of item.folders) {
      if (!folderMap.has(folder.id)) {
        const importedFolder: WorkbenchManifestFolderEntry = {
          ...folder,
          organizationId: folder.organizationId ?? item.orgDir,
        };
        folderMap.set(folder.id, importedFolder);
      }
    }
    nextManifest.apps.push({
      ...item.app,
      organizationId: item.app.organizationId ?? item.orgDir,
    });
    if (!nextManifest.activeAppId) {
      nextManifest.activeAppId = item.app.id;
    }
    importedSandboxApps += 1;
  }
  if (folderMap.size > 0) {
    nextManifest.folders = Array.from(folderMap.values());
  }

  let taggedApps = 0;
  nextManifest.apps = nextManifest.apps.map((app) => {
    if (app.organizationId) return app;
    const inferredFromProvider = app.cloud?.providerPluginId
      ? parseOrgPluginInstanceId(app.cloud.providerPluginId)?.organizationId
      : undefined;
    taggedApps += 1;
    return {
      ...app,
      organizationId: inferredFromProvider ?? organizationId,
    };
  });

  let taggedFolders = 0;
  if (nextManifest.folders?.length) {
    nextManifest.folders = nextManifest.folders.map((folder) => {
      if (folder.organizationId) return folder;
      taggedFolders += 1;
      return {
        ...folder,
        organizationId,
      };
    });
  }

  if (taggedApps > 0 || taggedFolders > 0 || importedSandboxApps > 0) {
    const tmpPath = join(workbenchRoot, `workbench.json.migrate-${randomUUID()}.tmp`);
    await writeFile(tmpPath, `${JSON.stringify(nextManifest, null, 2)}\n`, 'utf8');
    await rename(tmpPath, manifestPath);
  }

  await options.store.markLegacyWorkbenchOrgMigrated(new Date().toISOString());
  return {
    migrated: true,
    reason: 'migrated',
    organizationId,
    taggedApps,
    taggedFolders,
    importedSandboxApps,
  };
}

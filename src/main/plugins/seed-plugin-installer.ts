import { createHash, randomUUID } from 'node:crypto';
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import type {
  SeedCatalogPlugin,
  SeedCatalogPluginVersion,
  SeedInstalledPlugin,
  SeedPluginRuntimeDefinition,
} from '../../shared/contracts';
import { basePackageIdOf } from '../../shared/plugin-instance';
import { seedPluginLabelsSchema, type SeedPluginLabel } from '../../shared/plugin-manifest';
import { inspectPluginDirectory, directoryRuntimePlugin } from './plugin-directory';
import { compareSeedVersions } from '../../shared/seed-version';
import { MAX_SEED_PLUGIN_PACKAGE_BYTES, verifySeedPackage, type VerifiedSeedPackage } from './seed-package';

const installedPluginIdSchema = z.string().regex(/^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/);
const installedVersionSchema = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
const TRANSIENT_LOCK_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);

function isTransientLockError(error: unknown): boolean {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  return TRANSIENT_LOCK_CODES.has(String((error as { code?: unknown }).code));
}

export async function removePathWithRetry(
  targetPath: string,
  options: {
    bestEffort?: boolean;
    retries?: number;
    baseDelayMs?: number;
    remove?: (target: string) => Promise<void>;
  } = {},
): Promise<boolean> {
  const retries = options.retries ?? 5;
  const baseDelayMs = options.baseDelayMs ?? 120;
  const remover = options.remove ?? ((target: string) => rm(target, { recursive: true, force: true }));
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      await remover(targetPath);
      return true;
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
        return true;
      }
      if (!isTransientLockError(error) || attempt >= retries) {
        if (options.bestEffort && isTransientLockError(error)) return false;
        throw error;
      }
      const delayMs = Math.min(1_000, baseDelayMs * (attempt + 1));
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return false;
}

const stateSchema = z
  .object({
    schema_version: z.literal(1),
    plugins: z
      .array(
        z
          .object({
            id: installedPluginIdSchema,
            installation_id: z.string().min(1).optional(),
            active_version: installedVersionSchema,
            enabled: z.boolean(),
            versions: z.array(
              z
                .object({
                  version: installedVersionSchema,
                  package_sha256: z.string().regex(/^[0-9a-f]{64}$/),
                  manifest_sha256: z
                    .string()
                    .regex(/^[0-9a-f]{64}$/)
                    .optional(),
                  publisher_id: z.string(),
                  labels: seedPluginLabelsSchema.optional(),
                  publisher_type: z.enum(['official', 'community']).default('community'),
                  visibility: z.enum(['public', 'organization']).default('public'),
                  source: z.literal('marketplace').default('marketplace'),
                  installed_at: z.string(),
                })
                .strict(),
            ),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

type InstalledState = z.infer<typeof stateSchema>;
type InstalledStateStorage = {
  read(): Promise<unknown | undefined>;
  write(state: InstalledState): Promise<void>;
};
type PluginPackageDownloadOptions = {
  signal?: AbortSignal;
  onProgress?: (progress: { transferred: number; total: number; percent: number }) => void;
  onVerifying?: () => void;
};

async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

async function copyDirectoryPreservingMode(sourceDir: string, destinationDir: string) {
  await mkdir(destinationDir, { recursive: true, mode: 0o700 });
  const entries = await readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = join(sourceDir, entry.name);
    const dstPath = join(destinationDir, entry.name);
    const entryStat = await lstat(srcPath);
    if (entryStat.isSymbolicLink()) continue;
    if (entryStat.isDirectory()) {
      await copyDirectoryPreservingMode(srcPath, dstPath);
    } else if (entryStat.isFile()) {
      await mkdir(dirname(dstPath), { recursive: true, mode: 0o700 });
      await copyFile(srcPath, dstPath);
      await chmod(dstPath, entryStat.mode & 0o777);
    }
  }
}

export async function responseBuffer(
  response: Response,
  maxBytes: number,
  options: Pick<PluginPackageDownloadOptions, 'signal' | 'onProgress'> = {},
) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (!Number.isSafeInteger(declared) || declared <= 0 || declared > maxBytes)
    throw new Error('服务端返回的插件包大小无效。');
  if (!response.body) throw new Error('服务端没有返回插件包内容。');
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  options.onProgress?.({ transferred: 0, total: declared, percent: 0 });
  while (true) {
    if (options.signal?.aborted) {
      await reader.cancel().catch(() => undefined);
      throw new DOMException('插件安装已取消。', 'AbortError');
    }
    const item = await reader.read();
    if (item.done) break;
    total += item.value.byteLength;
    if (total > maxBytes || total > declared) {
      await reader.cancel();
      throw new Error('下载的插件包超过声明大小。');
    }
    chunks.push(Buffer.from(item.value));
    options.onProgress?.({
      transferred: total,
      total: declared,
      percent: Math.min(100, (total / declared) * 100),
    });
  }
  if (total !== declared) throw new Error('下载的插件包长度与服务端声明不一致。');
  return Buffer.concat(chunks);
}

export type SeedThemePackageSource = {
  pluginId: string;
  manifestDigest: string;
  rootPath: string;
  resources: string[];
  themes: NonNullable<SeedInstalledPlugin['themes']>;
};

export class SeedPluginInstaller {
  readonly root: string;
  private readonly installedRoot: string;
  private readonly stagingRoot: string;

  constructor(
    userDataPath: string,
    private readonly marketplaceUrl: string | (() => string),
    private readonly stateStorage: InstalledStateStorage,
    private readonly currentSeedVersion: string,
    private readonly accessToken?: () => Promise<string>,
  ) {
    this.root = join(userDataPath, 'plugins');
    this.installedRoot = join(this.root, 'installed');
    this.stagingRoot = join(this.root, 'staging');
  }

  private async readState(): Promise<InstalledState> {
    const stored = await this.stateStorage.read();
    return stored === undefined ? { schema_version: 1, plugins: [] } : stateSchema.parse(stored);
  }

  private async writeState(state: InstalledState) {
    await this.stateStorage.write(state);
  }

  private removeTargetPath = (targetPath: string) => rm(targetPath, { recursive: true, force: true });

  private async removePathWithRetry(
    targetPath: string,
    options: { bestEffort?: boolean; retries?: number; baseDelayMs?: number } = {},
  ): Promise<boolean> {
    return await removePathWithRetry(targetPath, {
      ...options,
      remove: this.removeTargetPath,
    });
  }

  private async cleanupInactiveVersions(pluginId: string, activeVersion: string): Promise<void> {
    const pluginRoot = join(this.installedRoot, pluginId);
    let installedNames: string[];
    try {
      installedNames = await readdir(pluginRoot);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return;
      throw error;
    }
    for (const name of installedNames) {
      if (name === activeVersion) continue;
      await this.removePathWithRetry(join(pluginRoot, name), { bestEffort: true });
    }
  }

  async pruneInactiveVersions() {
    const state = await this.readState();
    let changed = false;
    for (const plugin of state.plugins) {
      const active = plugin.versions.find((version) => version.version === plugin.active_version);
      if (!active) continue;
      await this.cleanupInactiveVersions(plugin.id, plugin.active_version);
      if (plugin.versions.length !== 1 || plugin.versions[0]?.version !== active.version) {
        plugin.versions = [active];
        changed = true;
      }
    }
    if (changed) await this.writeState(state);

    const activeIds = new Set(state.plugins.map((plugin) => plugin.id));
    try {
      const installedDirs = await readdir(this.installedRoot);
      for (const dirName of installedDirs) {
        if (!activeIds.has(dirName)) {
          await this.removePathWithRetry(join(this.installedRoot, dirName), { bestEffort: true });
        }
      }
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
        throw error;
      }
    }

    try {
      const stagedEntries = await readdir(this.stagingRoot);
      for (const entry of stagedEntries) {
        if (entry.startsWith('replace-') || entry.startsWith('uninstall-')) {
          await this.removePathWithRetry(join(this.stagingRoot, entry), { bestEffort: true });
        }
      }
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) {
        throw error;
      }
    }
  }

  async downloadAndVerify(
    plugin: SeedCatalogPlugin,
    version: SeedCatalogPluginVersion,
    options: PluginPackageDownloadOptions = {},
  ) {
    const url = new URL(version.downloadUrl);
    const marketplaceUrl = typeof this.marketplaceUrl === 'function' ? this.marketplaceUrl() : this.marketplaceUrl;
    if (!marketplaceUrl || url.origin !== new URL(marketplaceUrl).origin || url.username || url.password) {
      throw new Error('插件下载地址不属于当前 Seed Cloud。');
    }
    const token = await this.accessToken?.();
    const response = await fetch(url, {
      headers: {
        Accept: 'application/vnd.motusai.seed-plugin',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      redirect: 'error',
      signal: options.signal,
    });
    if (!response.ok) throw new Error(`插件下载失败（${response.status}）。`);
    const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim();
    if (contentType !== 'application/vnd.motusai.seed-plugin') throw new Error('服务端返回了错误的插件内容类型。');
    const bytes = await responseBuffer(response, MAX_SEED_PLUGIN_PACKAGE_BYTES, options);
    if (bytes.length !== version.packageSize) throw new Error('插件包大小与目录记录不一致。');
    options.onVerifying?.();
    return await verifySeedPackage(bytes, {
      expectedPackageSha256: version.packageSha256,
      expectedPluginId: plugin.sourcePackageId ?? basePackageIdOf(plugin.id),
      expectedVersion: version.version,
    });
  }

  async install(
    verified: VerifiedSeedPackage,
    options: {
      instanceId?: string;
      publisherType?: 'official' | 'community';
      labels?: SeedPluginLabel[];
      visibility?: 'public' | 'organization';
      source?: 'marketplace';
      enabled?: boolean;
      deferInactiveCleanup?: boolean;
    } = {},
  ) {
    if (compareSeedVersions(this.currentSeedVersion, verified.manifest.minSeedVersion) < 0) {
      throw new Error(`此插件需要 Seed ${verified.manifest.minSeedVersion} 或更高版本，请先更新客户端。`);
    }
    const installId = options.instanceId ? installedPluginIdSchema.parse(options.instanceId) : verified.manifest.id;
    await mkdir(this.stagingRoot, { recursive: true, mode: 0o700 });
    await mkdir(this.installedRoot, { recursive: true, mode: 0o700 });
    const staging = await mkdtemp(join(this.stagingRoot, 'install-'));
    const finalDirectory = join(this.installedRoot, installId, verified.manifest.version);
    try {
      for (const [archivePath, body] of verified.files) {
        const destination = resolve(staging, archivePath);
        const boundary = relative(staging, destination);
        if (boundary.startsWith('..') || boundary === '') throw new Error('插件安装路径越过 staging 边界。');
        await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
        await writeFile(destination, body, { mode: 0o600, flag: 'wx' });
        if (verified.manifest.sidecars.some((sidecar) => sidecar.path.slice(2) === archivePath))
          await chmod(destination, 0o700);
      }
      const state = await this.readState();
      const existingRecord = state.plugins.find((plugin) => plugin.id === installId);
      if (await exists(finalDirectory)) {
        const current = existingRecord?.versions.find((version) => version.version === verified.manifest.version);
        if (current?.package_sha256 === verified.packageSha256 && existingRecord) {
          existingRecord.installation_id ??= existingRecord.versions[0]?.installed_at ?? randomUUID();
          await inspectPluginDirectory(
            await realpath(finalDirectory),
            createHash('sha256').update(verified.files.get('manifest.json')!).digest('hex'),
          );
          current.publisher_type = options.publisherType || current.publisher_type;
          if (options.labels) current.labels = seedPluginLabelsSchema.parse(options.labels);
          current.visibility = options.visibility || current.visibility;
          current.source = options.source || current.source;
          existingRecord.active_version = verified.manifest.version;
          existingRecord.enabled = options.enabled ?? existingRecord.enabled;
          existingRecord.versions = [current];
          await this.writeState(state);
          if (!options.deferInactiveCleanup) {
            await this.cleanupInactiveVersions(installId, verified.manifest.version);
          }
          return;
        }
        if (!existingRecord) {
          await this.removePathWithRetry(finalDirectory);
        } else {
          throw new Error('同版本插件已经存在，但摘要不同。');
        }
      }
      await mkdir(dirname(finalDirectory), { recursive: true, mode: 0o700 });
      await rename(staging, finalDirectory);

      const installedAt = new Date().toISOString();
      const record = state.plugins.find((plugin) => plugin.id === installId);
      const version = {
        version: verified.manifest.version,
        package_sha256: verified.packageSha256,
        manifest_sha256: createHash('sha256').update(verified.files.get('manifest.json')!).digest('hex'),
        publisher_id: '',
        ...(options.labels ? { labels: seedPluginLabelsSchema.parse(options.labels) } : {}),
        publisher_type: options.publisherType || ('community' as const),
        visibility: options.visibility || ('public' as const),
        source: options.source || ('marketplace' as const),
        installed_at: installedAt,
      };
      if (record) {
        record.installation_id ??= record.versions[0]?.installed_at ?? randomUUID();
        record.versions = [version];
        record.active_version = version.version;
        record.enabled = options.enabled ?? record.enabled;
      } else {
        state.plugins.push({
          id: installId,
          installation_id: randomUUID(),
          active_version: version.version,
          enabled: options.enabled ?? true,
          versions: [version],
        });
      }
      try {
        await this.writeState(state);
      } catch (error) {
        await rm(finalDirectory, { recursive: true, force: true }).catch(() => undefined);
        throw error;
      }
      if (!options.deferInactiveCleanup) {
        await this.cleanupInactiveVersions(installId, verified.manifest.version);
      }
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  async uninstall(pluginId: string, options: { deferPackageRemoval?: boolean } = {}) {
    const id = installedPluginIdSchema.parse(pluginId);
    const state = await this.readState();
    const index = state.plugins.findIndex((plugin) => plugin.id === id);
    if (index < 0) throw new Error('插件尚未安装。');

    const nextState: InstalledState = {
      ...state,
      plugins: state.plugins.filter((plugin) => plugin.id !== id),
    };
    await this.writeState(nextState);
    if (!options.deferPackageRemoval) {
      await this.removePathWithRetry(join(this.installedRoot, id), { bestEffort: true });
    }
  }

  async installedPluginIds() {
    return (await this.readState()).plugins.map((plugin) => plugin.id);
  }

  async listInstalled(): Promise<SeedInstalledPlugin[]> {
    const state = await this.readState();
    const installed: SeedInstalledPlugin[] = [];
    for (const pluginState of state.plugins) {
      const versionState = pluginState.versions.find((version) => version.version === pluginState.active_version);
      if (!versionState) continue;
      const directory = join(this.installedRoot, pluginState.id, versionState.version);
      if (!versionState.manifest_sha256) {
        installed.push({
          id: pluginState.id,
          visibility: versionState.visibility,
          name: { en_US: pluginState.id, zh_Hans: pluginState.id },
          description: {
            en_US: 'Update this plugin to the new plugin format.',
            zh_Hans: '请更新此插件以使用新的插件格式。',
          },
          labels: versionState.labels ?? ['other'],
          version: versionState.version,
          publisher: versionState.publisher_id,
          manifestDigest: '',
          capabilities: [],
          permissions: [],
          source: 'installed',
          publisherType: versionState.publisher_type,
          status: 'incompatible',
          incompatibilityReason: 'Plugin API v2 is required.',
          enabled: false,
          installedAt: versionState.installed_at,
        });
        continue;
      }
      try {
        const inspected = await inspectPluginDirectory(directory, versionState.manifest_sha256);
        const { manifestDigest } = inspected;
        try {
          const { manifest, iconDataUrl, iconDarkDataUrl } = inspected;
          if (compareSeedVersions(this.currentSeedVersion, manifest.minSeedVersion) < 0) {
            throw new Error(`此插件需要 Seed ${manifest.minSeedVersion} 或更高版本，请先更新客户端。`);
          }
          installed.push({
            id: pluginState.id,
            ...(pluginState.id !== manifest.id ? { sourcePackageId: manifest.id } : {}),
            visibility: versionState.visibility,
            name: manifest.name,
            description: manifest.description || { en_US: 'Local capability plugin', zh_Hans: '本地能力插件' },
            labels: versionState.labels ?? ['other'],
            version: manifest.version,
            publisher: manifest.publisher,
            kind: manifest.kind ?? 'plugin',
            runtimeKind: manifest.runtime.kind,
            ...(manifest.themes ? { themes: manifest.themes } : {}),
            manifestDigest,
            iconDataUrl,
            iconDarkDataUrl,
            capabilities: [],
            permissions: manifest.permissions,
            source: 'installed',
            publisherType: versionState.publisher_type,
            status: 'ready',
            enabled: pluginState.enabled,
            installedAt: versionState.installed_at,
          });
        } catch (error) {
          installed.push({
            id: pluginState.id,
            visibility: versionState.visibility,
            name: { en_US: pluginState.id, zh_Hans: pluginState.id },
            description: {
              en_US: 'This installed version uses an incompatible plugin format.',
              zh_Hans: '这个已安装版本使用了不兼容的插件格式。',
            },
            labels: ['other'],
            version: versionState.version,
            publisher: versionState.publisher_id,
            kind: 'plugin',
            manifestDigest,
            capabilities: [],
            permissions: [],
            source: 'installed',
            publisherType: versionState.publisher_type,
            status: 'incompatible',
            incompatibilityReason: error instanceof Error ? error.message : '插件格式不兼容。',
            enabled: false,
            installedAt: versionState.installed_at,
          });
        }
      } catch {
        // Tampered or unreadable packages remain hidden and never reach a plugin host.
      }
    }
    return installed;
  }

  async listRuntimePlugins(allowedPluginIds?: ReadonlySet<string>): Promise<SeedPluginRuntimeDefinition[]> {
    const state = await this.readState();
    const plugins: SeedPluginRuntimeDefinition[] = [];
    for (const pluginState of state.plugins) {
      if (!pluginState.enabled) continue;
      if (allowedPluginIds && !allowedPluginIds.has(pluginState.id)) continue;
      const versionState = pluginState.versions.find((version) => version.version === pluginState.active_version);
      if (!versionState) continue;
      if (!versionState.manifest_sha256) continue;
      const rootPath = await realpath(join(this.installedRoot, pluginState.id, versionState.version)).catch(() => '');
      if (!rootPath) continue;
      try {
        const inspected = await inspectPluginDirectory(rootPath, versionState.manifest_sha256);
        const { manifest } = inspected;
        if (compareSeedVersions(this.currentSeedVersion, manifest.minSeedVersion) < 0) continue;
        if (manifest.kind === 'theme' || manifest.runtime.kind === 'theme') continue;
        if (manifest.runtime.kind === 'native-host' && versionState.publisher_type !== 'official') continue;
        const baseRuntime = directoryRuntimePlugin(inspected, versionState.publisher_type);
        plugins.push({
          ...baseRuntime,
          package_id: pluginState.id,
          sdk_manifest: { ...baseRuntime.sdk_manifest, id: pluginState.id },
          installation_id: pluginState.installation_id ?? pluginState.versions[0]?.installed_at,
        });
      } catch {
        // Invalid packages never enter either the connector router or sandbox.
      }
    }
    return plugins;
  }

  async listInstalledThemeSources(allowedPluginIds?: ReadonlySet<string>): Promise<SeedThemePackageSource[]> {
    const state = await this.readState();
    const sources: SeedThemePackageSource[] = [];
    for (const pluginState of state.plugins) {
      if (!pluginState.enabled) continue;
      if (allowedPluginIds && !allowedPluginIds.has(pluginState.id)) continue;
      const versionState = pluginState.versions.find((version) => version.version === pluginState.active_version);
      if (!versionState?.manifest_sha256) continue;
      const rootPath = await realpath(join(this.installedRoot, pluginState.id, versionState.version)).catch(() => '');
      if (!rootPath) continue;
      try {
        const inspected = await inspectPluginDirectory(rootPath, versionState.manifest_sha256);
        const { manifest, manifestDigest } = inspected;
        if (compareSeedVersions(this.currentSeedVersion, manifest.minSeedVersion) < 0) continue;
        if (manifest.kind !== 'theme' && manifest.runtime.kind !== 'theme') continue;
        if (!manifest.themes?.length) continue;
        sources.push({
          pluginId: pluginState.id,
          manifestDigest,
          rootPath,
          resources: manifest.jsonManifest.resources.map((resource) => resource.path),
          themes: manifest.themes,
        });
      } catch {
        // Invalid packages never reach the renderer theme loader.
      }
    }
    return sources;
  }

  async syncEntitlements(items: Array<{ plugin_id: string; visibility: 'public' | 'organization' }>) {
    const state = await this.readState();
    const byId = new Map(items.map((item) => [item.plugin_id, item.visibility]));
    let changed = false;
    for (const plugin of state.plugins) {
      const visibility = byId.get(plugin.id) ?? byId.get(basePackageIdOf(plugin.id));
      if (!visibility) continue;
      const version = plugin.versions.find((item) => item.version === plugin.active_version);
      if (version && version.visibility !== visibility) {
        version.visibility = visibility;
        changed = true;
      }
    }
    if (changed) await this.writeState(state);
  }

  async migrateLegacyPluginId(
    legacyId: string,
    targetId: string,
  ): Promise<{ migratedInstall: boolean }> {
    const parsedLegacyId = installedPluginIdSchema.parse(legacyId);
    const parsedTargetId = installedPluginIdSchema.parse(targetId);
    if (parsedLegacyId === parsedTargetId) {
      throw new Error('Legacy and target plugin IDs must be distinct.');
    }

    const state = await this.readState();
    const legacyRecord = state.plugins.find((plugin) => plugin.id === parsedLegacyId);
    if (!legacyRecord) {
      return { migratedInstall: false };
    }

    const existingTarget = state.plugins.find((plugin) => plugin.id === parsedTargetId);
    if (existingTarget) {
      return { migratedInstall: false };
    }

    const legacyVersionDir = join(this.installedRoot, parsedLegacyId, legacyRecord.active_version);
    if (!(await exists(legacyVersionDir))) {
      throw new Error(`Legacy plugin installation directory is missing: ${legacyVersionDir}`);
    }

    await mkdir(this.stagingRoot, { recursive: true, mode: 0o700 });
    await mkdir(this.installedRoot, { recursive: true, mode: 0o700 });

    const staging = await mkdtemp(join(this.stagingRoot, 'migrate-'));
    const targetPackageDir = join(this.installedRoot, parsedTargetId);
    const targetVersionDir = join(targetPackageDir, legacyRecord.active_version);
    const targetPackageExisted = await exists(targetPackageDir);
    let movedToTarget = false;
    try {
      await copyDirectoryPreservingMode(legacyVersionDir, staging);
      const latestState = await this.readState();
      const latestLegacy = latestState.plugins.find((plugin) => plugin.id === parsedLegacyId);
      const latestTarget = latestState.plugins.find((plugin) => plugin.id === parsedTargetId);
      if (!latestLegacy || latestTarget || latestLegacy.active_version !== legacyRecord.active_version) {
        return { migratedInstall: false };
      }
      await mkdir(targetPackageDir, { recursive: true, mode: 0o700 });
      if (await exists(targetVersionDir)) {
        await rm(targetVersionDir, { recursive: true, force: true });
      }
      await rename(staging, targetVersionDir);
      movedToTarget = true;

      const activeVersions = latestLegacy.versions.filter((v) => v.version === latestLegacy.active_version);
      const versionsToKeep = activeVersions.length > 0 ? activeVersions : latestLegacy.versions;
      const targetRecord = {
        id: parsedTargetId,
        installation_id: randomUUID(),
        active_version: latestLegacy.active_version,
        enabled: latestLegacy.enabled,
        versions: versionsToKeep.map((v) => ({ ...v, visibility: 'organization' as const })),
      };
      const nextState: InstalledState = {
        ...latestState,
        plugins: [...latestState.plugins, targetRecord],
      };
      await this.writeState(nextState);
    } catch (error) {
      if (movedToTarget) {
        await rm(targetPackageExisted ? targetVersionDir : targetPackageDir, { recursive: true, force: true }).catch(
          () => undefined,
        );
      }
      throw error;
    } finally {
      await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    }

    return { migratedInstall: true };
  }
}

import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { NativePluginRuntimeSnapshot, SeedPluginRuntimeDefinition } from '../../shared/contracts';

type CachedPluginSnapshotRecord = {
  fingerprint: string;
  snapshot: NativePluginRuntimeSnapshot;
  updatedAt: string;
};

type CachedPluginSnapshotFile = {
  schemaVersion: 1;
  entries: Record<string, CachedPluginSnapshotRecord>;
};

export function nativePluginSnapshotFingerprint(plugin: SeedPluginRuntimeDefinition, locale: string): string {
  return JSON.stringify({
    package_id: plugin.package_id,
    version: plugin.version,
    entry_path: plugin.entry_path,
    configuration_revision: plugin.configuration_revision ?? '',
    permissions: plugin.permissions,
    locale,
    sdk_manifest: plugin.sdk_manifest,
  });
}

function isValidRuntimeSnapshot(value: unknown): value is NativePluginRuntimeSnapshot {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<NativePluginRuntimeSnapshot>;
  return Array.isArray(candidate.capabilities) && Array.isArray(candidate.connections);
}

/** 持久化官方 Native 插件的最近运行快照，供冷启动懒加载直接恢复能力目录。 */
export class PluginRuntimeSnapshotCache {
  private readonly filePath: string;
  private readonly entries = new Map<string, CachedPluginSnapshotRecord>();

  constructor(userDataPath: string) {
    this.filePath = join(userDataPath, 'plugin-runtime-snapshots.json');
    this.load();
  }

  get(packageId: string, fingerprint: string): NativePluginRuntimeSnapshot | null {
    const entry = this.entries.get(packageId);
    if (!entry || entry.fingerprint !== fingerprint) return null;
    if (!isValidRuntimeSnapshot(entry.snapshot)) return null;
    return entry.snapshot;
  }

  set(packageId: string, fingerprint: string, snapshot: NativePluginRuntimeSnapshot): void {
    const previous = this.entries.get(packageId);
    if (
      previous &&
      previous.fingerprint === fingerprint &&
      JSON.stringify(previous.snapshot) === JSON.stringify(snapshot)
    ) {
      return;
    }
    this.entries.set(packageId, {
      fingerprint,
      snapshot,
      updatedAt: new Date().toISOString(),
    });
    this.persist();
  }

  delete(packageId: string): boolean {
    if (!this.entries.delete(packageId)) return false;
    this.persist();
    return true;
  }

  prune(validFingerprints: ReadonlyMap<string, string>): boolean {
    let changed = false;
    for (const [packageId, entry] of this.entries) {
      if (validFingerprints.get(packageId) !== entry.fingerprint) {
        this.entries.delete(packageId);
        changed = true;
      }
    }
    if (changed) this.persist();
    return changed;
  }

  private load(): void {
    if (!existsSync(this.filePath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<CachedPluginSnapshotFile> | null;
      if (!raw || raw.schemaVersion !== 1 || !raw.entries || typeof raw.entries !== 'object') return;
      for (const [packageId, record] of Object.entries(raw.entries)) {
        if (
          record &&
          typeof record.fingerprint === 'string' &&
          typeof record.updatedAt === 'string' &&
          isValidRuntimeSnapshot(record.snapshot)
        ) {
          this.entries.set(packageId, record);
        }
      }
    } catch {
      // 缓存文件损坏时静默回退为空，下次启动插件后自动重建。
      this.entries.clear();
    }
  }

  private persist(): void {
    const payload: CachedPluginSnapshotFile = {
      schemaVersion: 1,
      entries: Object.fromEntries(this.entries.entries()),
    };
    const directory = dirname(this.filePath);
    const tempPath = `${this.filePath}.${process.pid}.tmp`;
    try {
      mkdirSync(directory, { recursive: true, mode: 0o700 });
      writeFileSync(tempPath, JSON.stringify(payload) + '\n', { encoding: 'utf8', mode: 0o600 });
      renameSync(tempPath, this.filePath);
      if (process.platform !== 'win32') chmodSync(this.filePath, 0o600);
    } catch {
      try {
        if (existsSync(tempPath)) unlinkSync(tempPath);
      } catch {
        // Ignore cleanup failure for best-effort temp file.
      }
    }
  }
}

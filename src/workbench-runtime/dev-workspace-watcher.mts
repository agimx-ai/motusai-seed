import fs, { type FSWatcher } from 'node:fs';

export type DevWorkspaceChangeHandler = (appId: string) => void;

type WatchedEntry = {
  dir: string;
  watcher: FSWatcher;
  timer: ReturnType<typeof setTimeout> | null;
  onChange: DevWorkspaceChangeHandler;
};

function isIgnoredWatchPath(rawFilename: string | Buffer | null | undefined): boolean {
  if (!rawFilename) return false;
  const normalized = String(rawFilename).replace(/\\/g, '/');
  if (/\.sqlite(?:-wal|-shm)?$/i.test(normalized)) return true;
  const segments = normalized.split('/').filter(Boolean);
  for (const segment of segments) {
    if (segment.startsWith('.')) return true;
    if (segment === 'node_modules' || segment === 'dist') return true;
  }
  return false;
}

/**
 * Watches `.staging/<appId>` directories edited by external Coding Agents (e.g. Codex / Claude Code)
 * and coalesces rapid writes into a single debounced HMR rebuild callback.
 */
export class DevWorkspaceWatcher {
  private readonly entries = new Map<string, WatchedEntry>();

  constructor(private readonly debounceMs = 250) {}

  watch(appId: string, dir: string, onChange: DevWorkspaceChangeHandler): void {
    const existing = this.entries.get(appId);
    if (existing && existing.dir === dir) {
      existing.onChange = onChange;
      return;
    }
    this.unwatch(appId);

    const trigger = () => {
      const current = this.entries.get(appId);
      if (!current) return;
      if (current.timer) clearTimeout(current.timer);
      current.timer = setTimeout(() => {
        const latest = this.entries.get(appId);
        if (!latest) return;
        latest.timer = null;
        latest.onChange(appId);
      }, this.debounceMs);
    };

    let watcher: FSWatcher;
    const listener = (_eventType: string, filename: string | Buffer | null) => {
      if (isIgnoredWatchPath(filename)) return;
      trigger();
    };
    try {
      watcher = fs.watch(dir, { recursive: true }, listener);
    } catch {
      watcher = fs.watch(dir, listener);
    }
    watcher.on('error', () => {
      this.unwatch(appId);
    });

    this.entries.set(appId, {
      dir,
      watcher,
      timer: null,
      onChange,
    });
  }

  unwatch(appId: string): void {
    const existing = this.entries.get(appId);
    if (!existing) return;
    if (existing.timer) clearTimeout(existing.timer);
    this.entries.delete(appId);
    try {
      existing.watcher.close();
    } catch {
      // Ignore already-closed watcher errors during cleanup.
    }
  }

  closeAll(): void {
    for (const appId of [...this.entries.keys()]) {
      this.unwatch(appId);
    }
  }

  listWatchedAppIds(): string[] {
    return [...this.entries.keys()].sort();
  }
}

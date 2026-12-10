import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DevWorkspaceWatcher } from './dev-workspace-watcher.mjs';

describe('DevWorkspaceWatcher', () => {
  const dirs: string[] = [];
  const watchers: DevWorkspaceWatcher[] = [];

  afterEach(async () => {
    for (const watcher of watchers.splice(0)) {
      watcher.closeAll();
    }
    for (const dir of dirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function makeTmpDir() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'seed-dev-watcher-'));
    dirs.push(dir);
    return dir;
  }

  it('coalesces rapid source file edits into a single debounced callback', async () => {
    const dir = await makeTmpDir();
    const watcher = new DevWorkspaceWatcher(60);
    watchers.push(watcher);
    const onChange = vi.fn();

    watcher.watch('app-a', dir, onChange);
    expect(watcher.listWatchedAppIds()).toEqual(['app-a']);

    await fs.writeFile(path.join(dir, 'App.tsx'), 'export default 1;\n', 'utf8');
    await fs.writeFile(path.join(dir, 'App.tsx'), 'export default 2;\n', 'utf8');

    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('app-a');
  });

  it('ignores dotfiles, node_modules, dist, and sqlite artifacts', async () => {
    const dir = await makeTmpDir();
    await fs.mkdir(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
    await fs.mkdir(path.join(dir, 'dist'), { recursive: true });
    // Allow macOS FSEvents to flush pre-watch mkdir notifications before attaching watcher
    await new Promise((resolve) => setTimeout(resolve, 120));

    const watcher = new DevWorkspaceWatcher(40);
    watchers.push(watcher);
    const onChange = vi.fn();

    watcher.watch('app-ignore', dir, onChange);

    await fs.writeFile(path.join(dir, '.hidden.ts'), 'ignored\n', 'utf8');
    await fs.writeFile(path.join(dir, 'data.sqlite-wal'), 'ignored\n', 'utf8');
    await fs.writeFile(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'ignored\n', 'utf8');
    await fs.writeFile(path.join(dir, 'dist', 'bundle.js'), 'ignored\n', 'utf8');

    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('stops watching cleanly on unwatch and closeAll', async () => {
    const dir = await makeTmpDir();
    const watcher = new DevWorkspaceWatcher(40);
    watchers.push(watcher);
    const onChange = vi.fn();

    watcher.watch('app-b', dir, onChange);
    expect(watcher.listWatchedAppIds()).toEqual(['app-b']);

    watcher.unwatch('app-b');
    expect(watcher.listWatchedAppIds()).toEqual([]);

    await fs.writeFile(path.join(dir, 'index.ts'), 'export {}\n', 'utf8');
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(onChange).not.toHaveBeenCalled();

    watcher.watch('app-b', dir, onChange);
    watcher.closeAll();
    expect(watcher.listWatchedAppIds()).toEqual([]);
  });
});

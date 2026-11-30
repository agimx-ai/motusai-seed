import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachMainWindowStatePersistence,
  DEFAULT_HEIGHT,
  DEFAULT_WIDTH,
  loadMainWindowState,
  MIN_HEIGHT,
  MIN_WIDTH,
  resolveRestoredWindowState,
  saveMainWindowState,
  STATE_FILENAME,
  type DisplayWorkArea,
} from './window-state';

const tempDirs: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'seed-win-state-'));
  tempDirs.push(dir);
  return dir;
}

class MockBrowserWindow extends EventEmitter {
  destroyed = false;
  minimized = false;
  fullscreen = false;
  maximized = false;
  normalBounds = { x: 100, y: 120, width: 1200, height: 800 };

  isDestroyed() {
    return this.destroyed;
  }
  isMinimized() {
    return this.minimized;
  }
  isFullScreen() {
    return this.fullscreen;
  }
  isMaximized() {
    return this.maximized;
  }
  getNormalBounds() {
    return { ...this.normalBounds };
  }
}

const primaryDisplay: DisplayWorkArea = { x: 0, y: 25, width: 1728, height: 1092 };
const externalDisplay: DisplayWorkArea = { x: 1728, y: 25, width: 2560, height: 1415 };

describe('main window state persistence', () => {
  it('falls back to default dimensions for missing or corrupt saved data', () => {
    expect(resolveRestoredWindowState(null, [primaryDisplay], primaryDisplay)).toEqual({
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      isMaximized: false,
    });
    expect(resolveRestoredWindowState({ width: 'bad', height: 800 }, [primaryDisplay], primaryDisplay)).toEqual({
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      isMaximized: false,
    });
  });

  it('restores valid saved bounds on primary or secondary monitor', () => {
    const onPrimary = resolveRestoredWindowState(
      { x: 120, y: 80, width: 1320, height: 860, isMaximized: false },
      [primaryDisplay, externalDisplay],
      primaryDisplay,
    );
    expect(onPrimary).toEqual({ x: 120, y: 80, width: 1320, height: 860, isMaximized: false });

    const onExternal = resolveRestoredWindowState(
      { x: 1900, y: 100, width: 1600, height: 980, isMaximized: true },
      [primaryDisplay, externalDisplay],
      primaryDisplay,
    );
    expect(onExternal).toEqual({ x: 1900, y: 100, width: 1600, height: 980, isMaximized: true });
  });

  it('drops off-screen coordinates when an external monitor is unplugged while preserving clamped size', () => {
    const restored = resolveRestoredWindowState(
      { x: 2100, y: 120, width: 1440, height: 900, isMaximized: false },
      [primaryDisplay],
      primaryDisplay,
    );
    expect(restored).toEqual({ width: 1440, height: 900, isMaximized: false });
    expect(restored.x).toBeUndefined();
    expect(restored.y).toBeUndefined();
  });

  it('clamps oversized dimensions to workArea and enforces minimum dimensions', () => {
    const oversized = resolveRestoredWindowState(
      { x: 1500, y: 900, width: 3200, height: 2200, isMaximized: false },
      [primaryDisplay],
      primaryDisplay,
    );
    expect(oversized.width).toBe(primaryDisplay.width);
    expect(oversized.height).toBe(primaryDisplay.height);
    expect(oversized.x).toBe(primaryDisplay.x);
    expect(oversized.y).toBe(primaryDisplay.y);

    const undersized = resolveRestoredWindowState(
      { x: 50, y: 50, width: 300, height: 200, isMaximized: false },
      [primaryDisplay],
      primaryDisplay,
    );
    expect(undersized).toEqual({ x: 50, y: 50, width: MIN_WIDTH, height: MIN_HEIGHT, isMaximized: false });
  });

  it('loads and saves window-state.json atomically and recovers from corrupt JSON', async () => {
    const dir = await makeTempDir();
    expect(loadMainWindowState(dir, [primaryDisplay], primaryDisplay)).toEqual({
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      isMaximized: false,
    });

    saveMainWindowState(dir, { x: 80, y: 60, width: 1280, height: 820, isMaximized: true });
    expect(existsSync(join(dir, `${STATE_FILENAME}.tmp`))).toBe(false);
    expect(loadMainWindowState(dir, [primaryDisplay], primaryDisplay)).toEqual({
      x: 80,
      y: 60,
      width: 1280,
      height: 820,
      isMaximized: true,
    });

    await writeFile(join(dir, STATE_FILENAME), '{corrupt-json', 'utf8');
    expect(loadMainWindowState(dir, [primaryDisplay], primaryDisplay)).toEqual({
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      isMaximized: false,
    });
  });

  it('debounces resize/move saves, preserves normal bounds on maximize/minimize, and flushes on close', async () => {
    vi.useFakeTimers();
    const dir = await makeTempDir();
    const mockWin = new MockBrowserWindow();
    const initial = { x: 100, y: 120, width: 1200, height: 800, isMaximized: false };

    const tracker = attachMainWindowStatePersistence(mockWin as unknown as BrowserWindow, dir, initial);

    mockWin.normalBounds = { x: 140, y: 150, width: 1380, height: 880 };
    mockWin.emit('resize');
    mockWin.emit('move');
    expect(existsSync(join(dir, STATE_FILENAME))).toBe(false);

    vi.advanceTimersByTime(260);
    expect(JSON.parse(await readFile(join(dir, STATE_FILENAME), 'utf8'))).toEqual({
      x: 140,
      y: 150,
      width: 1380,
      height: 880,
      isMaximized: false,
    });

    // Maximize should save isMaximized: true while preserving pre-maximize normal bounds
    mockWin.maximized = true;
    mockWin.normalBounds = { x: 0, y: 25, width: 1728, height: 1092 };
    mockWin.emit('maximize');
    expect(JSON.parse(await readFile(join(dir, STATE_FILENAME), 'utf8'))).toEqual({
      x: 140,
      y: 150,
      width: 1380,
      height: 880,
      isMaximized: true,
    });

    // Minimize must not overwrite normal bounds or maximized state
    mockWin.minimized = true;
    mockWin.maximized = false;
    mockWin.normalBounds = { x: -32000, y: -32000, width: 160, height: 28 };
    mockWin.emit('resize');
    vi.advanceTimersByTime(300);
    expect(JSON.parse(await readFile(join(dir, STATE_FILENAME), 'utf8'))).toEqual({
      x: 140,
      y: 150,
      width: 1380,
      height: 880,
      isMaximized: true,
    });

    // Unmaximize + resize + immediate close flush writes latest bounds right away
    mockWin.minimized = false;
    mockWin.normalBounds = { x: 200, y: 110, width: 1420, height: 910 };
    mockWin.emit('unmaximize');
    mockWin.normalBounds = { x: 210, y: 115, width: 1460, height: 920 };
    mockWin.emit('resize');
    mockWin.emit('close');
    tracker.flush();
    expect(JSON.parse(await readFile(join(dir, STATE_FILENAME), 'utf8'))).toEqual({
      x: 210,
      y: 115,
      width: 1460,
      height: 920,
      isMaximized: false,
    });
  });
});

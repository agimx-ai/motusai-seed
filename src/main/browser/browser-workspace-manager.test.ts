import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { MockWebContentsView, createdViews } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events');
  const views: Array<InstanceType<typeof HoistedMockWebContentsView>> = [];

  class HoistedMockWebContents extends EE {
    private destroyed = false;
    private url = 'about:blank';
    setBackgroundThrottling = vi.fn();
    setWindowOpenHandler = vi.fn();
    loadURL = vi.fn(async (nextUrl: string) => {
      this.url = nextUrl;
    });
    send = vi.fn();
    focus = vi.fn();
    close = vi.fn(() => {
      this.destroyed = true;
    });
    isDestroyed = vi.fn(() => this.destroyed);
    getURL = vi.fn(() => this.url);
    getTitle = vi.fn(() => '');
    navigationHistory = {
      canGoBack: () => false,
      canGoForward: () => false,
    };
    debugger = {
      isAttached: () => false,
      attach: vi.fn(),
      detach: vi.fn(),
      sendCommand: vi.fn(async () => ({})),
      on: vi.fn(),
      off: vi.fn(),
    };
  }

  class HoistedMockWebContentsView extends EE {
    readonly webContents = new HoistedMockWebContents();
    private bounds = { x: 0, y: 0, width: 0, height: 0 };
    private visible = true;
    backgroundColor = '';
    setBounds = vi.fn((next: { x: number; y: number; width: number; height: number }) => {
      this.bounds = { ...next };
    });
    getBounds = vi.fn(() => ({ ...this.bounds }));
    setVisible = vi.fn((next: boolean) => {
      this.visible = next;
    });
    getVisible = vi.fn(() => this.visible);
    setBackgroundColor = vi.fn((color: string) => {
      this.backgroundColor = color;
    });

    constructor() {
      super();
      views.push(this);
    }
  }

  return { MockWebContentsView: HoistedMockWebContentsView, createdViews: views };
});

type MockWebContentsViewInstance = InstanceType<typeof MockWebContentsView>;

class MockContentView extends EventEmitter {
  children: MockWebContentsViewInstance[] = [];
  private bounds = { x: 0, y: 0, width: 1200, height: 800 };

  getBounds = vi.fn(() => ({ ...this.bounds }));
  setSize(width: number, height: number) {
    this.bounds = { x: 0, y: 0, width, height };
  }
  addChildView = vi.fn((child: MockWebContentsViewInstance, index?: number) => {
    const existingIdx = this.children.indexOf(child);
    if (existingIdx >= 0) this.children.splice(existingIdx, 1);
    if (typeof index === 'number') {
      this.children.splice(index, 0, child);
    } else {
      this.children.push(child);
    }
  });
  removeChildView = vi.fn((child: MockWebContentsViewInstance) => {
    const idx = this.children.indexOf(child);
    if (idx >= 0) this.children.splice(idx, 1);
  });
}

class MockBrowserWindow extends EventEmitter {
  readonly contentView = new MockContentView();
  private destroyed = false;
  webContents = {
    focus: vi.fn(),
    isDestroyed: vi.fn(() => this.destroyed),
  };

  isDestroyed = vi.fn(() => this.destroyed);
  getContentBounds = vi.fn(() => this.contentView.getBounds());

  simulateResize(width: number, height: number, extraEvents: string[] = ['resize']) {
    this.contentView.setSize(width, height);
    this.contentView.emit('bounds-changed');
    for (const ev of extraEvents) {
      this.emit(ev);
    }
  }
}

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => tmpdir()) },
  clipboard: { writeText: vi.fn() },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8'),
  },
  session: {
    fromPartition: vi.fn(() => {
      const ses = new EventEmitter() as EventEmitter & {
        clearStorageData: ReturnType<typeof vi.fn>;
        clearCache: ReturnType<typeof vi.fn>;
      };
      ses.clearStorageData = vi.fn(async () => undefined);
      ses.clearCache = vi.fn(async () => undefined);
      return ses;
    }),
  },
  shell: { openExternal: vi.fn(), showItemInFolder: vi.fn() },
  WebContentsView: MockWebContentsView,
}));

import { BrowserWorkspaceManager } from './browser-workspace-manager';

describe('BrowserWorkspaceManager native window resize & theme sync', () => {
  const tempDirs: string[] = [];

  function createTempStorage(): string {
    const dir = mkdtempSync(join(tmpdir(), 'motusai-seed-bw-manager-'));
    tempDirs.push(dir);
    return dir;
  }

  beforeEach(() => {
    createdViews.length = 0;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('synchronously resizes active tab & composer from contentView bounds-changed, ignores stale IPCs, and defers hidden popover pre-sizing', () => {
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );

    mgr.setHostVisibility(true);
    mgr.createTab('https://example.com', true);
    mgr.syncPageBounds({
      x: 241,
      y: 89,
      width: 950,
      height: 702,
      viewportWidth: 1200,
      viewportHeight: 800,
    });

    const activeTabView = mgr.getActiveTab()!.view as unknown as MockWebContentsViewInstance;
    const composerView = (mgr as unknown as { composerView: MockWebContentsViewInstance }).composerView;
    const popoverView = (mgr as unknown as { popoverView: MockWebContentsViewInstance }).popoverView;

    expect(activeTabView.getBounds()).toEqual({ x: 241, y: 89, width: 950, height: 702 });
    expect(activeTabView.getVisible()).toBe(true);
    expect(composerView.getVisible()).toBe(true);
    expect(popoverView.getVisible()).toBe(false);

    // Flush initial idle popover pre-size and clear call counters.
    vi.advanceTimersByTime(200);
    activeTabView.setBounds.mockClear();
    activeTabView.setVisible.mockClear();
    composerView.setBounds.mockClear();
    popoverView.setBounds.mockClear();

    // 1. Live multi-frame maximize animation: bounds-changed + resize + maximize.
    win.simulateResize(1400, 900, ['resize']);
    win.simulateResize(1680, 1050, ['resize', 'maximize']);

    expect(activeTabView.getBounds()).toEqual({ x: 241, y: 89, width: 1430, height: 952 });
    // Bounds deduplication: resize & maximize after bounds-changed do not duplicate setBounds/setVisible calls.
    expect(activeTabView.setBounds).toHaveBeenCalledTimes(2);
    expect(activeTabView.setVisible).toHaveBeenCalledTimes(0);
    expect(composerView.setBounds).toHaveBeenCalledTimes(2);
    // Composer stays centered horizontally inside the resized pageBounds.
    const compAfterMax = composerView.getBounds();
    expect(compAfterMax.x + compAfterMax.width / 2).toBeCloseTo(241 + 1430 / 2, 0);
    // Hidden popoverView is NOT resized during live resize ticks.
    expect(popoverView.setBounds).toHaveBeenCalledTimes(0);

    // 2. Stale renderer IPC captured at pre-maximize 1200x800 viewport must NOT shrink view back.
    mgr.syncPageBounds({
      x: 241,
      y: 89,
      width: 950,
      height: 702,
      viewportWidth: 1200,
      viewportHeight: 800,
    });
    expect(activeTabView.getBounds()).toEqual({ x: 241, y: 89, width: 1430, height: 952 });
    expect(activeTabView.setBounds).toHaveBeenCalledTimes(2);

    // 3. Settled idle timer pre-sizes hidden popoverView ONCE for frame-1 LiquidGlass stability.
    vi.advanceTimersByTime(200);
    expect(popoverView.setBounds).toHaveBeenCalledTimes(1);
    expect(popoverView.getBounds()).toEqual({
      x: 241,
      y: 36,
      width: 1439,
      height: 1014,
    });

    // 4. Unmaximize + settled 'resized' event syncs immediately.
    popoverView.setBounds.mockClear();
    win.simulateResize(1200, 800, ['unmaximize', 'resized']);
    expect(activeTabView.getBounds()).toEqual({ x: 241, y: 89, width: 950, height: 702 });
    expect(popoverView.setBounds).toHaveBeenCalledTimes(1);

    mgr.dispose();
    expect(win.contentView.listenerCount('bounds-changed')).toBe(0);
    expect(win.listenerCount('resize')).toBe(0);
    expect(win.listenerCount('maximize')).toBe(0);
    expect(win.listenerCount('unmaximize')).toBe(0);
    expect(win.listenerCount('resized')).toBe(0);
  });

  it('recomputes bounds immediately when returning from hidden state after background window resize', () => {
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );

    mgr.setHostVisibility(true);
    mgr.createTab('https://example.com', true);
    mgr.syncPageBounds({
      x: 241,
      y: 89,
      width: 950,
      height: 702,
      viewportWidth: 1200,
      viewportHeight: 800,
    });

    const activeTabView = mgr.getActiveTab()!.view as unknown as MockWebContentsViewInstance;
    mgr.setHostVisibility(false);
    activeTabView.setBounds.mockClear();

    // Window resizes while user is on another view (e.g., Home / Workbench).
    win.simulateResize(1600, 1000);
    expect(activeTabView.setBounds).toHaveBeenCalledTimes(0);

    // Switching back to Delegate snaps tab view directly to new window size on frame 0.
    mgr.setHostVisibility(true);
    expect(activeTabView.getBounds()).toEqual({ x: 241, y: 89, width: 1350, height: 902 });
    mgr.dispose();
  });

  it('applies theme-matched backgroundColor to guest tabs and keeps only foreground visible active tab unthrottled', () => {
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );

    mgr.setTheme('dark');
    mgr.setHostVisibility(true);
    const first = mgr.createTab('https://example.com/1', true);
    const firstView = mgr.getActiveTab()!.view as unknown as MockWebContentsViewInstance;
    expect(firstView.backgroundColor).toBe('#070708');

    mgr.syncPageBounds({
      x: 241,
      y: 89,
      width: 950,
      height: 702,
      viewportWidth: 1200,
      viewportHeight: 800,
    });
    // Visible foreground active tab stays unthrottled during idle browsing for crisp resizes.
    expect(firstView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false);

    // Create second active tab -> first becomes hidden background tab and re-enables throttling.
    const second = mgr.createTab('https://example.com/2', true);
    expect(second.id).not.toBe(first.id);
    const secondView = mgr.getActiveTab()!.view as unknown as MockWebContentsViewInstance;
    expect(secondView.backgroundColor).toBe('#070708');
    expect(secondView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(false);
    expect(firstView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true);

    // Switching theme updates all existing tabs.
    mgr.setTheme('light');
    expect(firstView.backgroundColor).toBe('#ffffff');
    expect(secondView.backgroundColor).toBe('#ffffff');

    // Hiding Delegate re-enables throttling on active tab when Agent is idle.
    mgr.setHostVisibility(false);
    expect(secondView.webContents.setBackgroundThrottling).toHaveBeenLastCalledWith(true);

    mgr.dispose();
  });
});

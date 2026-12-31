import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { MockWebContentsView, MockBrowserWindow, createdViews, createdWindows } = vi.hoisted(() => {
  const { EventEmitter: EE } = require('node:events') as typeof import('node:events');
  const views: Array<InstanceType<typeof HoistedMockWebContentsView>> = [];
  const windows: Array<InstanceType<typeof HoistedMockBrowserWindow>> = [];

  class HoistedMockWebContents extends EE {
    private destroyed = false;
    private debuggerAttached = false;
    private url = 'about:blank';
    id = views.length + 1;
    setBackgroundThrottling = vi.fn();
    setWindowOpenHandler = vi.fn();
    loadURL = vi.fn(async (nextUrl: string) => {
      this.url = nextUrl;
      if (!this.destroyed) {
        this.emit('did-navigate', {}, nextUrl);
        this.emit('did-stop-loading');
      }
    });
    send = vi.fn();
    focus = vi.fn();
    reload = vi.fn();
    stop = vi.fn();
    stopFindInPage = vi.fn();
    close = vi.fn(() => {
      this.destroyed = true;
    });
    isDestroyed = vi.fn(() => this.destroyed);
    getURL = vi.fn(() => this.url);
    getTitle = vi.fn(() => '');
    navigationHistory = {
      canGoBack: () => false,
      canGoForward: () => false,
      goBack: vi.fn(),
      goForward: vi.fn(),
    };
    debugger = {
      isAttached: () => this.debuggerAttached,
      attach: vi.fn(() => {
        this.debuggerAttached = true;
      }),
      detach: vi.fn(() => {
        this.debuggerAttached = false;
      }),
      sendCommand: vi.fn(async (method: string) => {
        if (method === 'Page.getFrameTree') {
          return { frameTree: { frame: { id: 'frame-main' } } };
        }
        if (method === 'Page.createIsolatedWorld') {
          return { executionContextId: 42 };
        }
        return { result: { value: true } };
      }),
      on: vi.fn(),
      off: vi.fn(),
    };

    markDestroyedExternally() {
      this.destroyed = true;
      this.debuggerAttached = false;
    }
  }

  class HoistedMockWebContentsView extends EE {
    webContents: HoistedMockWebContents | undefined = new HoistedMockWebContents();
    destroyedView = false;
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

    simulateGuestWindowClose(parentContentView?: { children: HoistedMockWebContentsView[] }) {
      const wc = this.webContents;
      this.destroyedView = true;
      this.webContents = undefined;
      if (parentContentView) {
        const idx = parentContentView.children.indexOf(this);
        if (idx >= 0) parentContentView.children.splice(idx, 1);
      }
      if (wc) {
        wc.markDestroyedExternally();
        wc.emit('destroyed');
      }
    }
  }

  class HoistedMockContentView extends EE {
    children: HoistedMockWebContentsView[] = [];
    private bounds = { x: 0, y: 0, width: 1200, height: 800 };

    getBounds = vi.fn(() => ({ ...this.bounds }));
    setSize(width: number, height: number) {
      this.bounds = { x: 0, y: 0, width, height };
    }
    addChildView = vi.fn((child: HoistedMockWebContentsView, index?: number) => {
      if (child.destroyedView) {
        throw new Error("Can't add a destroyed child view to a parent view");
      }
      const existingIdx = this.children.indexOf(child);
      if (existingIdx >= 0) this.children.splice(existingIdx, 1);
      if (typeof index === 'number') {
        this.children.splice(index, 0, child);
      } else {
        this.children.push(child);
      }
    });
    removeChildView = vi.fn((child: HoistedMockWebContentsView) => {
      const idx = this.children.indexOf(child);
      if (idx >= 0) this.children.splice(idx, 1);
    });
  }

  class HoistedMockBrowserWindow extends EE {
    readonly contentView = new HoistedMockContentView();
    private destroyed = false;
    readonly options?: Record<string, unknown>;
    webContents = {
      focus: vi.fn(),
      isDestroyed: vi.fn(() => this.destroyed),
    };

    constructor(options?: Record<string, unknown>) {
      super();
      this.options = options;
      if (typeof options?.width === 'number' && typeof options?.height === 'number') {
        this.contentView.setSize(options.width, options.height);
      }
      windows.push(this);
    }

    isDestroyed = vi.fn(() => this.destroyed);
    getContentBounds = vi.fn(() => this.contentView.getBounds());
    setContentSize = vi.fn((width: number, height: number) => {
      this.contentView.setSize(width, height);
    });
    destroy = vi.fn(() => {
      this.destroyed = true;
      this.emit('closed');
    });

    simulateResize(width: number, height: number, extraEvents: string[] = ['resize']) {
      this.contentView.setSize(width, height);
      this.contentView.emit('bounds-changed');
      for (const ev of extraEvents) {
        this.emit(ev);
      }
    }
  }

  return {
    MockWebContentsView: HoistedMockWebContentsView,
    MockBrowserWindow: HoistedMockBrowserWindow,
    createdViews: views,
    createdWindows: windows,
  };
});

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => tmpdir()) },
  BrowserWindow: MockBrowserWindow,
  clipboard: { writeText: vi.fn() },
  dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() },
  nativeImage: {
    createFromBuffer: vi.fn(),
    createFromBitmap: vi.fn(),
  },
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
    createdWindows.length = 0;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('finishes shutdown when native tab and overlay webContents have already been released', () => {
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );
    mgr.setHostVisibility(true);
    mgr.createTab('https://example.com/closed', true);
    const releasedViews = [...createdViews];
    mgr.createTab('https://example.com/live', true);
    const liveView = mgr.getActiveTab()!.view as unknown as MockWebContentsViewInstance;
    for (const view of releasedViews) {
      Object.defineProperty(view, 'webContents', { value: undefined });
    }

    expect(() => mgr.dispose()).not.toThrow();
    expect(liveView.webContents.close).toHaveBeenCalledOnce();
    expect(mgr.getActiveTab()).toBeNull();
    expect(win.contentView.children).toEqual([]);
    expect(() => mgr.dispose()).not.toThrow();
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
    expect(firstView.webContents!.setBackgroundThrottling).toHaveBeenLastCalledWith(false);

    // Create second active tab -> first becomes hidden background tab and re-enables throttling.
    const second = mgr.createTab('https://example.com/2', true);
    expect(second.id).not.toBe(first.id);
    const secondView = mgr.getActiveTab()!.view as unknown as MockWebContentsViewInstance;
    expect(secondView.backgroundColor).toBe('#070708');
    expect(secondView.webContents!.setBackgroundThrottling).toHaveBeenLastCalledWith(false);
    expect(firstView.webContents!.setBackgroundThrottling).toHaveBeenLastCalledWith(true);

    // Switching theme updates all existing tabs.
    mgr.setTheme('light');
    expect(firstView.backgroundColor).toBe('#ffffff');
    expect(secondView.backgroundColor).toBe('#ffffff');

    // Hiding Delegate re-enables throttling on active tab when Agent is idle.
    mgr.setHostVisibility(false);
    expect(secondView.webContents!.setBackgroundThrottling).toHaveBeenLastCalledWith(true);

    mgr.dispose();
  });

  it('does not eagerly attach CDP debugger during passive browsing and detaches when returning to idle', async () => {
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );

    mgr.setHostVisibility(true);
    mgr.createTab('https://www.zhipin.com/guangzhou/?seoRefer=index', true);
    const tabView = mgr.getActiveTab()!.view as unknown as MockWebContentsViewInstance;
    const wc = tabView.webContents!;

    // Normal passive page load completes -> debugger must remain detached.
    wc.emit('did-navigate', {}, 'https://www.zhipin.com/guangzhou/?seoRefer=index');
    wc.emit('did-stop-loading');
    await Promise.resolve();
    expect(wc.debugger.attach).not.toHaveBeenCalled();

    // Entering annotation mode attaches debugger on demand without enabling Runtime console previews.
    mgr.toggleAnnotationMode(true);
    await vi.waitFor(() => {
      expect(wc.debugger.attach).toHaveBeenCalledTimes(1);
    });
    expect(wc.debugger.isAttached()).toBe(true);
    expect(wc.debugger.sendCommand).not.toHaveBeenCalledWith('Runtime.enable');

    // Exiting annotation mode with zero annotations detaches debugger cleanly after idle grace delay.
    mgr.toggleAnnotationMode(false);
    await vi.advanceTimersByTimeAsync(350);
    expect(wc.debugger.detach).toHaveBeenCalledTimes(1);
    expect(wc.debugger.isAttached()).toBe(false);

    // Re-entering annotation mode attaches again without duplicating debugger listeners.
    mgr.toggleAnnotationMode(true);
    await vi.waitFor(() => {
      expect(wc.debugger.attach).toHaveBeenCalledTimes(2);
    });
    expect(wc.debugger.on).toHaveBeenCalledTimes(2); // only 'detach' + 'message' once

    // Navigating while idle detaches immediately if still attached.
    mgr.toggleAnnotationMode(false);
    wc.emit('did-navigate', {}, 'https://example.com/next');
    expect(wc.debugger.isAttached()).toBe(false);

    mgr.dispose();
  });

  it('gracefully recovers without crashing when a guest WebContentsView is destroyed externally (e.g. window.close)', () => {
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );

    mgr.setHostVisibility(true);
    const first = mgr.createTab('https://www.zhipin.com/guangzhou/?seoRefer=index', true);
    mgr.syncPageBounds({
      x: 241,
      y: 89,
      width: 950,
      height: 702,
      viewportWidth: 1200,
      viewportHeight: 800,
    });

    const deadView = mgr.getActiveTab()!.view as unknown as MockWebContentsViewInstance;
    expect(win.contentView.children).toContain(deadView);

    // Simulate Electron 44 guest WebContentsView destruction via window.close():
    // view.webContents becomes undefined, view is removed from contentView, and 'destroyed' emits.
    deadView.simulateGuestWindowClose(win.contentView);

    // Manager must immediately replace the sole destroyed tab with a fresh healthy blank tab
    // and never throw on subsequent resize, state query, navigation, focus, or shutdown calls.
    const state = mgr.getState();
    expect(state.tabs).toHaveLength(1);
    expect(state.tabs[0]!.id).not.toBe(first.id);
    expect(state.tabs[0]!.isBlank).toBe(true);

    expect(() => win.simulateResize(1440, 900, ['resize', 'resized'])).not.toThrow();
    expect(() => mgr.syncComposerBounds({ x: 0, y: 0, width: 620, height: 82 })).not.toThrow();
    expect(() => mgr.setComposerExpanded(true)).not.toThrow();
    expect(() => mgr.focusOverlay('page')).not.toThrow();
    expect(() => mgr.navAction('reload')).not.toThrow();
    expect(() => mgr.openPopover('more-menu')).not.toThrow();
    expect(() => mgr.closePopover()).not.toThrow();
    expect(() => mgr.dispose()).not.toThrow();
  });

  it('guards against transiently destroyed view.webContents === undefined before destroyed event arrives', () => {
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

    // Force transient Electron 44 destroyed state without emitting 'destroyed' yet.
    const tabView = mgr.getActiveTab()!.view as unknown as MockWebContentsViewInstance;
    tabView.destroyedView = true;
    tabView.webContents = undefined;
    win.contentView.removeChildView(tabView);

    expect(() => mgr.getState()).not.toThrow();
    expect(() => win.simulateResize(1400, 900, ['resize', 'resized'])).not.toThrow();
    expect(() => mgr.navAction('reload')).not.toThrow();
    expect(() => mgr.focusOverlay('page')).not.toThrow();
    expect(() => mgr.setComposerExpanded(true)).not.toThrow();
    expect(() => mgr.dispose()).not.toThrow();
  });

  it('reloads instead of throwing ERR_ABORTED (-3) when navigating repeatedly to the exact same URL', async () => {
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );
    mgr.setHostVisibility(true);
    const created = mgr.createTab('https://erp.company.test/orders', true);
    const tabView = mgr.getActiveTab()!.view as unknown as MockWebContentsViewInstance;
    tabView.webContents!.url = 'https://erp.company.test/orders';

    // Same-URL navigate uses reload() cleanly without crashing
    await expect(
      mgr.navigate({ tabId: created.id, url: 'https://erp.company.test/orders' }),
    ).resolves.toBeUndefined();
    expect(tabView.webContents!.reload).toHaveBeenCalled();

    // Navigating to a URL that triggers Electron ERR_ABORTED (-3) during SPA redirect is tolerated safely
    tabView.webContents!.loadURL.mockRejectedValueOnce(
      Object.assign(new Error('ERR_ABORTED (-3) loading https://erp.company.test/other'), {
        code: 'ERR_ABORTED',
        errno: -3,
      }),
    );
    await expect(
      mgr.navigate({ tabId: created.id, url: 'https://erp.company.test/other' }),
    ).resolves.toBeUndefined();

    mgr.dispose();
  });

  it('detaches native WebContentsViews while save-playbook modal is open, blocks focus theft, and restores cleanly on cancel/save', async () => {
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );

    mgr.setHostVisibility(true);
    mgr.createTab('https://afu.company.test/workbench', true);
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

    expect(win.contentView.children).toContain(activeTabView);
    expect(win.contentView.children).toContain(composerView);

    await mgr.openPlaybookDraftForSave({
      yaml: [
        'version: 1',
        'name: AFU 库存查询',
        'site_origin: https://afu.company.test',
        'start_url: https://afu.company.test/workbench',
        'risk_level: read',
        'steps:',
        '  - id: s1',
        '    action: navigate',
        '    url: https://afu.company.test/workbench',
        '    intent: 打开 AFU',
      ].join('\n'),
    });

    // Native child views must be fully detached so they can never occlude SavePlaybookDialog on macOS/Windows.
    expect(mgr.getState().modalPanel).toBe('save-playbook');
    expect(mgr.getState().recording.draftPlaybook?.name).toBe('AFU 库存查询');
    expect(win.contentView.children).not.toContain(activeTabView);
    expect(win.contentView.children).not.toContain(composerView);
    expect(win.contentView.children).not.toContain(popoverView);
    expect(win.webContents.focus).toHaveBeenCalled();

    // Stray onMouseDown -> focusOverlay('composer') during modal must not steal focus back to hidden overlay.
    composerView.webContents!.focus.mockClear();
    mgr.focusOverlay('composer');
    expect(composerView.webContents!.focus).not.toHaveBeenCalled();

    // Cancelling restores active tab and composer cleanly with fresh visibility sync.
    mgr.cancelRecording();
    expect(mgr.getState().modalPanel).toBeNull();
    expect(win.contentView.children).toContain(activeTabView);
    expect(win.contentView.children).toContain(composerView);
    expect(activeTabView.getVisible()).toBe(true);
    expect(composerView.getVisible()).toBe(true);

    // Scope switch or leaving Delegate while modalPanel is open clears modalPanel & draftPlaybook cleanly.
    await mgr.openPlaybookDraftForSave({
      yaml: [
        'version: 1',
        'name: AFU 临时草稿',
        'site_origin: https://afu.company.test',
        'start_url: https://afu.company.test/workbench',
        'risk_level: read',
        'steps:',
        '  - id: s1',
        '    action: navigate',
        '    url: https://afu.company.test/workbench',
        '    intent: 打开 AFU',
      ].join('\n'),
    });
    expect(mgr.getState().modalPanel).toBe('save-playbook');
    mgr.setHostVisibility(false);
    expect(mgr.getState().modalPanel).toBeNull();
    expect(mgr.getState().recording.draftPlaybook).toBeNull();

    mgr.dispose();
  });

  it('strictly fails when an explicit tab_id is closed/missing and never hijacks the user active tab', async () => {
    vi.useRealTimers();
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );

    const userTab = mgr.createTab('https://mail.example.com/inbox', true);
    const bgRes = (await mgr.handleCapabilityInvoke('tabs', {
      action: 'new',
      url: 'https://hr.example.com/list',
      background: true,
    })) as { active_tab_id: string; created_tab_id?: string };

    expect(bgRes.active_tab_id).toBe(userTab.id);
    expect(bgRes.created_tab_id).toBeTruthy();
    const bgTabId = bgRes.created_tab_id!;

    // Navigating the background tab by explicit tab_id must NOT steal active_tab_id
    await mgr.handleCapabilityInvoke('navigate', {
      tab_id: bgTabId,
      action: 'goto',
      url: 'https://hr.example.com/candidate/42',
    });
    expect(mgr.getState().activeTabId).toBe(userTab.id);

    // Close the background tab, then verify subsequent calls with that tab_id fail with TARGET_TAB_CLOSED
    mgr.closeTab(bgTabId);
    await expect(
      mgr.handleCapabilityInvoke('screenshot', { tab_id: bgTabId }),
    ).rejects.toThrow(/TARGET_TAB_CLOSED/);
    await expect(
      mgr.handleCapabilityInvoke('act', { tab_id: bgTabId, action: 'scroll', delta_y: 200 }),
    ).rejects.toThrow(/TARGET_TAB_CLOSED/);
    await expect(
      mgr.handleCapabilityInvoke('navigate', { tab_id: bgTabId, action: 'goto', url: 'https://hr.example.com' }),
    ).rejects.toThrow(/TARGET_TAB_CLOSED/);

    // Active user tab remains untouched
    expect(mgr.getActiveTab()?.id).toBe(userTab.id);
    expect(mgr.getActiveTab()?.url).toBe('https://mail.example.com/inbox');

    mgr.dispose();
  });

  it('attributes downloads strictly to the originating tab_id so concurrent downloads never cross-contaminate', async () => {
    vi.useRealTimers();
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );

    const tabA = mgr.createTab('https://hr.example.com/resume/A', true);
    const tabB = mgr.createTab('https://finance.example.com/invoices', false);
    const managedTabs = (
      mgr as unknown as { tabs: Map<string, { view: { webContents: unknown } }> }
    ).tabs;
    const wcA = managedTabs.get(tabA.id)!.view.webContents;
    const wcB = managedTabs.get(tabB.id)!.view.webContents;
    const ses = (mgr as unknown as { guestSession: EventEmitter }).guestSession;

    const emitCompletedDownload = (filename: string, url: string, sourceWc: unknown) => {
      const item = new EventEmitter() as EventEmitter & {
        getFilename: () => string;
        getSavePath: () => string;
        setSavePath: (p: string) => void;
        getURL: () => string;
        getMimeType: () => string;
        getReceivedBytes: () => number;
        getTotalBytes: () => number;
      };
      let savePath = '';
      item.getFilename = () => filename;
      item.getSavePath = () => savePath;
      item.setSavePath = (p: string) => {
        savePath = p;
      };
      item.getURL = () => url;
      item.getMimeType = () => 'application/pdf';
      item.getReceivedBytes = () => 1024;
      item.getTotalBytes = () => 1024;
      ses.emit('will-download', {}, item, sourceWc);
      item.emit('done', {}, 'completed');
    };

    const runPromise = mgr.runPlaybook({
      tabId: tabA.id,
      yaml: [
        'version: 1',
        'name: 简历 PDF 下载归属验证',
        'site_origin: https://hr.example.com',
        'start_url: https://hr.example.com/resume/A',
        'steps:',
        '  - id: w1',
        '    action: wait_download',
        '    timeout_ms: 4000',
        '    expect_download: resume_pdf',
        '    intent: 等待候选人 A 的简历下载',
      ].join('\n'),
    });

    // Fire an unrelated download from tabB first, then the genuine download from tabA
    await new Promise((r) => setTimeout(r, 60));
    emitCompletedDownload('reimbursement-invoice.pdf', 'https://finance.example.com/invoice.pdf', wcB);
    await new Promise((r) => setTimeout(r, 120));
    emitCompletedDownload('candidate-A-resume.pdf', 'https://hr.example.com/resume-A.pdf', wcA);

    const result = await runPromise;
    expect(result.ok).toBe(true);
    expect(result.downloads).toHaveLength(1);
    expect(result.downloads[0]?.filename).toBe('candidate-A-resume.pdf');
    expect(result.downloads[0]?.tab_id).toBe(tabA.id);

    mgr.dispose();
  });

  it('supports background run_playbook with keep_tab_open lease and sanitized diagnostics query', async () => {
    vi.useRealTimers();
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );

    const userTab = mgr.createTab('https://workbench.example.com/jd', true);
    const runRes = (await mgr.handleCapabilityInvoke('run_playbook', {
      background: true,
      keep_tab_open: true,
      tab_ttl_ms: 30_000,
      yaml: [
        'version: 1',
        'name: 后台打开候选人页并交接标签',
        'site_origin: https://hr.example.com',
        'start_url: https://hr.example.com/candidates',
        'steps:',
        '  - id: s1',
        '    action: navigate',
        '    url: https://hr.example.com/candidates',
        '    intent: 打开候选人列表',
      ].join('\n'),
    })) as { ok: boolean; tab_id?: string };

    expect(runRes.ok).toBe(true);
    expect(runRes.tab_id).toBeTruthy();
    expect(runRes.tab_id).not.toBe(userTab.id);
    // User's active tab was never stolen
    expect(mgr.getState().activeTabId).toBe(userTab.id);

    // The leased background tab remains usable by the caller until closed
    const navAgain = (await mgr.handleCapabilityInvoke('navigate', {
      tab_id: runRes.tab_id,
      action: 'goto',
      url: 'https://hr.example.com/candidates/detail',
    })) as { tab_id: string };
    expect(navAgain.tab_id).toBe(runRes.tab_id);

    // Closing the leased ephemeral tab cleans it up without touching userTab
    await mgr.handleCapabilityInvoke('tabs', { action: 'close', tab_id: runRes.tab_id });
    expect(mgr.getState().activeTabId).toBe(userTab.id);
    await expect(
      mgr.handleCapabilityInvoke('snapshot', { tab_id: runRes.tab_id }),
    ).rejects.toThrow(/TARGET_TAB_CLOSED/);

    // Diagnostics query returns recorded sanitized lifecycle events
    const diag = (await mgr.handleCapabilityInvoke('diagnostics', { limit: 20 })) as {
      count: number;
      events: Array<{ kind: string; tab_id?: string }>;
    };
    expect(diag.count).toBeGreaterThan(0);
    expect(diag.events.some((e) => e.kind === 'tab_closed' && e.tab_id === runRes.tab_id)).toBe(true);

    mgr.dispose();
  });

  it('locks input with a per-tab shield only on AI-driven tabs and unlocks on pause, handover, or switching to an idle tab', async () => {
    vi.useRealTimers();
    const win = new MockBrowserWindow();
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
    );

    mgr.setHostVisibility(true);
    const idleTab = mgr.createTab('https://idle.example.com', true);
    const aiTab = mgr.createTab('https://task.example.com', true);
    mgr.syncPageBounds({
      x: 241,
      y: 89,
      width: 950,
      height: 702,
      viewportWidth: 1200,
      viewportHeight: 800,
    });

    // Idle state: no shield view created or visible
    expect(mgr.getState().tabs.every((t) => !t.inputLocked && !t.controlledByAgent)).toBe(true);
    expect((mgr as unknown as { shieldView: MockWebContentsViewInstance | null }).shieldView).toBeNull();

    // Start AI driving on aiTab -> shield mounts above page and below composer
    mgr.setAgentRunState({
      runId: 'run_lock_1',
      tabId: aiTab.id,
      stepLabel: '正在填写表单',
      stepCount: 1,
      paused: false,
      status: 'running',
    });
    const shieldView = (mgr as unknown as { shieldView: MockWebContentsViewInstance | null }).shieldView;
    const composerView = (mgr as unknown as { composerView: MockWebContentsViewInstance | null }).composerView;
    expect(shieldView).not.toBeNull();
    expect(shieldView!.visible).toBe(true);
    expect(win.contentView.children.indexOf(shieldView!)).toBeLessThan(
      win.contentView.children.indexOf(composerView!),
    );
    const aiSnapLocked = mgr.getState().tabs.find((t) => t.id === aiTab.id)!;
    const idleSnap = mgr.getState().tabs.find((t) => t.id === idleTab.id)!;
    expect(aiSnapLocked.controlledByAgent).toBe(true);
    expect(aiSnapLocked.inputLocked).toBe(true);
    expect(idleSnap.controlledByAgent).toBe(false);
    expect(idleSnap.inputLocked).toBe(false);

    // Switching to idleTab immediately hides shield so user can browse idleTab freely
    mgr.switchTab(idleTab.id);
    expect(shieldView!.visible).toBe(false);

    // Switching back to aiTab immediately re-engages shield
    mgr.switchTab(aiTab.id);
    expect(shieldView!.visible).toBe(true);

    // User clicks "Take over" (setAgentPaused(true)) -> shield immediately hides to unlock page
    mgr.setAgentPaused(true);
    expect(shieldView!.visible).toBe(false);
    expect(mgr.getState().tabs.find((t) => t.id === aiTab.id)!.inputLocked).toBe(false);

    // User clicks "Hand back" (setAgentPaused(false)) -> shield immediately re-engages
    mgr.setAgentPaused(false);
    expect(shieldView!.visible).toBe(true);
    expect(mgr.getState().tabs.find((t) => t.id === aiTab.id)!.inputLocked).toBe(true);

    // AI triggers handover -> shield immediately hides so user can sign in
    const handoverPromise = mgr.handleCapabilityInvoke('handover', {
      tab_id: aiTab.id,
      reason: 'login',
      message: '请扫码登录',
      wait_for_url_change: false,
      timeout_ms: 5000,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(shieldView!.visible).toBe(false);
    expect(mgr.getState().tabs.find((t) => t.id === aiTab.id)!.inputLocked).toBe(false);

    // Confirming handover re-locks the AI-driven tab
    mgr.resumeHandover('user_confirmed');
    const hoRes = (await handoverPromise) as { resumed: boolean };
    expect(hoRes.resumed).toBe(true);
    expect(shieldView!.visible).toBe(true);

    // Finishing the run hides the shield cleanly
    mgr.setAgentRunState({ runId: null, tabId: null, stepLabel: '', stepCount: 0, paused: false, status: 'idle' });
    expect(shieldView!.visible).toBe(false);

    mgr.dispose();
  });

  it('supports explicit browser.open view navigation and handover open_view opt-in without stealing focus by default', async () => {
    vi.useRealTimers();
    const win = new MockBrowserWindow();
    const openCalls: Array<{ tabId: string; focusWindow?: boolean }> = [];
    const mgr = new BrowserWorkspaceManager(
      () => win as unknown as Electron.BrowserWindow,
      (route) => `http://127.0.0.1:5173/#${route}`,
      '/tmp/preload.js',
      createTempStorage(),
      () => undefined,
      (tabId, options) => {
        openCalls.push({ tabId, focusWindow: options?.focusWindow });
      },
    );

    // 1. Explicit browser.open({ url }) opens the URL and switches the host UI to Delegate
    const openRes = (await mgr.handleCapabilityInvoke('open', {
      url: 'https://login.example.com/qr',
    })) as { ok: boolean; tab_id: string; url: string; opened_view: boolean };
    expect(openRes.ok).toBe(true);
    expect(openRes.opened_view).toBe(true);
    expect(openRes.url).toBe('https://login.example.com/qr');
    expect(openCalls).toHaveLength(1);
    expect(openCalls[0]).toEqual({ tabId: openRes.tab_id, focusWindow: true });

    // 2. Rejects unsafe non-HTTP(S) protocols
    await expect(
      mgr.handleCapabilityInvoke('open', { url: 'javascript:alert(1)' }),
    ).rejects.toThrow(/http:\/\/ 或 https:\/\//);

    // 3. Default handover (open_view omitted/false) does NOT forcibly steal view focus
    const silentHo = mgr.handleCapabilityInvoke('handover', {
      tab_id: openRes.tab_id,
      reason: 'login',
      message: '后台静默登录提醒',
      wait_for_url_change: false,
      timeout_ms: 5000,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(openCalls).toHaveLength(1);
    mgr.resumeHandover('user_confirmed');
    await silentHo;

    // 4. Handover with open_view: true jumps straight to Delegate and focuses window
    const loudHo = mgr.handleCapabilityInvoke('handover', {
      tab_id: openRes.tab_id,
      reason: 'login',
      message: '请立即扫码登录',
      open_view: true,
      wait_for_url_change: false,
      timeout_ms: 5000,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(openCalls).toHaveLength(2);
    expect(openCalls[1]).toEqual({ tabId: openRes.tab_id, focusWindow: true });
    mgr.resumeHandover('user_confirmed');
    await loudHo;

    // 5. Closing a tab that has an active handover clears handover state instead of leaking to other tabs
    const otherTab = mgr.createTab('https://docs.example.com', false);
    const closingHo = mgr.handleCapabilityInvoke('handover', {
      tab_id: openRes.tab_id,
      reason: 'captcha',
      message: '请完成人机验证',
      wait_for_url_change: false,
      timeout_ms: 5000,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(mgr.getState().handover?.tabId).toBe(openRes.tab_id);
    mgr.closeTab(openRes.tab_id);
    const closedHoRes = (await closingHo) as { resumed: boolean; reason: string };
    expect(closedHoRes.resumed).toBe(false);
    expect(closedHoRes.reason).toBe('tab_closed');
    expect(mgr.getState().handover).toBeNull();
    expect(mgr.getState().activeTabId).toBe(otherTab.id);

    mgr.dispose();
  });
});

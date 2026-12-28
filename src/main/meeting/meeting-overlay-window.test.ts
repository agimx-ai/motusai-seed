import { describe, expect, it, vi } from 'vitest';

const { mockCursor, primaryWorkArea, state, MockBrowserWindow } = vi.hoisted(() => {
  const mockCursor = { x: 1200, y: 100 };
  const primaryWorkArea = { x: 0, y: 25, width: 1440, height: 875 };
  const state: {
    allDisplays: Array<{ workArea: { x: number; y: number; width: number; height: number } }>;
    lastCreatedWindow: MockBrowserWindow | null;
  } = {
    allDisplays: [{ workArea: primaryWorkArea }],
    lastCreatedWindow: null,
  };

  class MockBrowserWindow {
    bounds: { x: number; y: number; width: number; height: number };
    ctorOptions: Record<string, unknown>;
    visible = false;
    opacity: number | undefined;
    opacityCalls: number[] = [];
    ignoreMouseCalls: Array<{ ignore: boolean; visibleAtCall: boolean }> = [];
    destroyed = false;
    ignoreMouse = false;
    sent: Array<{ channel: string; payload: unknown }> = [];
    webContents = {
      setWindowOpenHandler: vi.fn(),
      on: vi.fn(),
      once: vi.fn(),
      isLoading: () => false,
      send: (channel: string, payload: unknown) => {
        this.sent.push({ channel, payload });
      },
      executeJavaScript: vi.fn(async () => true),
    };

    constructor(opts: { x?: number; y?: number; width: number; height: number; opacity?: number; [key: string]: unknown }) {
      this.ctorOptions = { ...opts };
      this.opacity = opts.opacity;
      this.bounds = {
        x: opts.x ?? 0,
        y: opts.y ?? 0,
        width: opts.width,
        height: opts.height,
      };
      state.lastCreatedWindow = this;
    }

    getBounds() {
      return { ...this.bounds };
    }

    setBounds(next: { x: number; y: number; width: number; height: number }) {
      this.bounds = { ...next };
    }

    setVisibleOnAllWorkspaces = vi.fn();
    setAlwaysOnTop = vi.fn();
    on = vi.fn();
    loadURL = vi.fn(async () => undefined);
    loadFile = vi.fn(async () => undefined);
    isDestroyed = () => this.destroyed;
    isVisible = () => this.visible;
    showInactive = () => {
      this.visible = true;
    };
    hide = () => {
      this.visible = false;
    };
    setOpacity = (v: number) => {
      this.opacity = v;
      this.opacityCalls.push(v);
    };
    setIgnoreMouseEvents = (ignore: boolean) => {
      this.ignoreMouse = ignore;
      this.ignoreMouseCalls.push({ ignore, visibleAtCall: this.visible });
    };
    destroy = () => {
      this.destroyed = true;
    };
  }

  return { mockCursor, primaryWorkArea, state, MockBrowserWindow };
});

vi.mock('electron', () => ({
  BrowserWindow: MockBrowserWindow,
  screen: {
    getPrimaryDisplay: () => ({ workArea: primaryWorkArea }),
    getAllDisplays: () => state.allDisplays,
    getCursorScreenPoint: () => ({ ...mockCursor }),
    getDisplayNearestPoint: (pt: { x: number; y: number }) => {
      const match = state.allDisplays.find(
        (d) =>
          pt.x >= d.workArea.x &&
          pt.x <= d.workArea.x + d.workArea.width &&
          pt.y >= d.workArea.y &&
          pt.y <= d.workArea.y + d.workArea.height,
      );
      return match ?? state.allDisplays[0]!;
    },
    getDisplayMatching: () => state.allDisplays[0]!,
  },
}));

import {
  OVERLAY_BALL_SIZE,
  OVERLAY_CAPSULE_HEIGHT,
  OVERLAY_PILL_WIDTH,
  OVERLAY_WINDOW_HEIGHT,
  OVERLAY_WINDOW_PAD_X,
  OVERLAY_WINDOW_PAD_Y,
  OVERLAY_WINDOW_WIDTH,
  MeetingOverlayWindow,
  adjustWindowXForDockSideFlip,
  clampOverlayPositionToMultiDisplay,
  clampOverlayPositionToWorkArea,
  resolveOverlayDockSide,
} from './meeting-overlay-window';

describe('meeting-overlay-window geometry and drag', () => {
  it('clamps overlay window bounds so the visible pill stays inside workArea with edge margin', () => {
    const area = { x: 0, y: 25, width: 1440, height: 875 };
    const topLeft = clampOverlayPositionToWorkArea(-500, -500, area);
    expect(topLeft.x + OVERLAY_WINDOW_PAD_X).toBe(8);
    expect(topLeft.y + OVERLAY_WINDOW_PAD_Y).toBe(33);

    const bottomRight = clampOverlayPositionToWorkArea(5000, 5000, area);
    expect(bottomRight.x + OVERLAY_WINDOW_PAD_X + OVERLAY_PILL_WIDTH).toBe(1432);
    expect(bottomRight.y + OVERLAY_WINDOW_PAD_Y + OVERLAY_CAPSULE_HEIGHT).toBe(892);
  });

  it('allows smooth cross-display horizontal dragging while clamping vertically to nearest display', () => {
    const leftArea = { x: 0, y: 25, width: 1440, height: 875 };
    const rightArea = { x: 1440, y: 0, width: 1920, height: 1080 };
    const seamPos = clampOverlayPositionToMultiDisplay(1380, 100, leftArea, [leftArea, rightArea]);
    expect(seamPos.x).toBe(1380);
    expect(seamPos.y).toBe(100);
  });

  it('resolves dockSide from visible capsule center and preserves screen ball X on flip', () => {
    const area = { x: 0, y: 25, width: 1440, height: 875 };
    expect(
      resolveOverlayDockSide(
        { x: 100, y: 100, width: OVERLAY_WINDOW_WIDTH, height: OVERLAY_WINDOW_HEIGHT },
        area,
        'pill',
        'right',
      ),
    ).toBe('left');

    const prevX = 500;
    const prevVisibleBallX = prevX + OVERLAY_WINDOW_WIDTH - OVERLAY_WINDOW_PAD_X - OVERLAY_BALL_SIZE;
    const flippedX = adjustWindowXForDockSideFlip(prevX, 'right', 'left', 'ball');
    const nextVisibleBallX = flippedX + OVERLAY_WINDOW_PAD_X;
    expect(nextVisibleBallX).toBe(prevVisibleBallX);
    expect(adjustWindowXForDockSideFlip(prevX, 'right', 'left', 'pill')).toBe(prevX);
  });

  it('moves overlay via startDrag/moveDrag/endDrag, flips dockSide across screen center, and commits position', () => {
    state.allDisplays = [{ workArea: primaryWorkArea }];
    const committed: Array<{ x: number; y: number; dockSide: 'left' | 'right' }> = [];
    const overlay = new MeetingOverlayWindow();
    overlay.setOnPositionCommit((pos) => committed.push(pos));
    overlay.updateState({ visible: true, mode: 'pill', status: 'recording' });

    expect(state.lastCreatedWindow).not.toBeNull();
    const startBounds = state.lastCreatedWindow!.getBounds();
    mockCursor.x = startBounds.x + 120;
    mockCursor.y = startBounds.y + 52;

    overlay.startDrag(10, 5);
    expect(overlay.isCursorInsideOverlay()).toBe(true);

    // Drag across screen center into the left half
    mockCursor.x = 260;
    mockCursor.y = 320;
    overlay.moveDrag();

    const midBounds = state.lastCreatedWindow!.getBounds();
    expect(midBounds.x).toBeLessThan(300);
    expect(midBounds.y).toBeGreaterThan(200);

    overlay.endDrag();
    expect(overlay.getState().dockSide).toBe('left');
    expect(committed).toHaveLength(1);
    expect(committed[0]?.dockSide).toBe('left');
    expect(committed[0]?.x).toBe(state.lastCreatedWindow!.getBounds().x);

    overlay.destroy();
  });

  it('restores saved overlay position clamped inside currently active display', () => {
    state.allDisplays = [{ workArea: primaryWorkArea }];
    const overlay = new MeetingOverlayWindow();
    // Simulate a saved position from a disconnected monitor far to the right
    overlay.setSavedPosition({ x: 3200, y: 200, dockSide: 'right' });
    overlay.updateState({ visible: true, mode: 'ball', status: 'recording' });

    const bounds = state.lastCreatedWindow!.getBounds();
    expect(bounds.x + OVERLAY_WINDOW_PAD_X + OVERLAY_PILL_WIDTH).toBeLessThanOrEqual(
      primaryWorkArea.x + primaryWorkArea.width - 8,
    );
    expect(bounds.y).toBe(200);
    overlay.destroy();
  });

  it('avoids Windows Electron #56379 input loss and native setOpacity clashes across hide/show cycles', async () => {
    state.allDisplays = [{ workArea: primaryWorkArea }];
    const overlay = new MeetingOverlayWindow('win32');

    // Place cursor far away during first show
    mockCursor.x = 100;
    mockCursor.y = 100;
    overlay.updateState({ visible: true, mode: 'ball', status: 'recording' });
    await Promise.resolve();

    const win = state.lastCreatedWindow!;
    expect(win.ctorOptions.focusable).toBe(false);
    expect((win.ctorOptions.webPreferences as { backgroundThrottling?: boolean }).backgroundThrottling).toBe(true);
    expect('opacity' in win.ctorOptions).toBe(false);
    expect('type' in win.ctorOptions).toBe(false);
    expect(win.opacityCalls).toEqual([]);
    // On Windows, setIgnoreMouseEvents must only run after showInactive() makes the window visible.
    expect(win.ignoreMouseCalls.length).toBeGreaterThan(0);
    expect(win.ignoreMouseCalls.every((c) => c.visibleAtCall)).toBe(true);
    expect(win.ignoreMouse).toBe(true);

    // Hide overlay (e.g. user focused Seed main window)
    overlay.updateState({ visible: false });
    expect(win.isVisible()).toBe(false);
    expect(win.ignoreMouse).toBe(false);
    expect(win.opacityCalls).toEqual([]);

    // Re-show overlay with cursor inside the right-docked ball -> must re-enable mouse input after showInactive()
    const bounds = win.getBounds();
    mockCursor.x = bounds.x + bounds.width - OVERLAY_WINDOW_PAD_X - OVERLAY_BALL_SIZE / 2;
    mockCursor.y = bounds.y + OVERLAY_WINDOW_PAD_Y + OVERLAY_CAPSULE_HEIGHT / 2;
    win.ignoreMouseCalls = [];

    overlay.updateState({ visible: true, mode: 'ball', status: 'recording' });
    await Promise.resolve();

    expect(win.isVisible()).toBe(true);
    expect(win.ignoreMouseCalls.length).toBeGreaterThan(0);
    expect(win.ignoreMouseCalls.every((c) => c.visibleAtCall)).toBe(true);
    expect(win.ignoreMouse).toBe(false);
    expect(win.opacityCalls).toEqual([]);

    overlay.destroy();
  });

  it('preserves macOS panel type and native opacity fade reveal behavior', async () => {
    state.allDisplays = [{ workArea: primaryWorkArea }];
    const overlay = new MeetingOverlayWindow('darwin');
    mockCursor.x = 100;
    mockCursor.y = 100;

    overlay.updateState({ visible: true, mode: 'ball', status: 'recording' });
    await Promise.resolve();

    const win = state.lastCreatedWindow!;
    expect(win.ctorOptions.type).toBe('panel');
    expect(win.ctorOptions.opacity).toBe(0);
    expect((win.ctorOptions.webPreferences as { backgroundThrottling?: boolean }).backgroundThrottling).toBe(true);
    expect(win.opacityCalls).toContain(0);
    expect(win.opacityCalls.at(-1)).toBe(1);

    overlay.destroy();
  });
});

import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import type { MeetingOverlayMode, MeetingOverlayPosition, MeetingOverlayState } from '../../shared/meeting';

export const OVERLAY_WINDOW_PAD_X = 24;
export const OVERLAY_WINDOW_PAD_Y = 24;
export const OVERLAY_BALL_SIZE = 56;
export const OVERLAY_PILL_WIDTH = 204;
export const OVERLAY_CAPSULE_HEIGHT = 56;
export const OVERLAY_WINDOW_WIDTH = OVERLAY_PILL_WIDTH + OVERLAY_WINDOW_PAD_X * 2;
export const OVERLAY_WINDOW_HEIGHT = OVERLAY_CAPSULE_HEIGHT + OVERLAY_WINDOW_PAD_Y * 2;
const OVERLAY_EDGE_MARGIN = 8;
const HOVER_POLL_MS = 25;
const DRAG_SYNC_MS = 16;
const COLLAPSE_DEBOUNCE_MS = 220;

export type OverlayRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

/**
 * Clamps the overlay BrowserWindow position so the full expanded pill capsule
 * always stays comfortably inside the target display's workArea.
 */
export function clampOverlayPositionToWorkArea(
  x: number,
  y: number,
  workArea: OverlayRect,
): { x: number; y: number } {
  const minX = workArea.x + OVERLAY_EDGE_MARGIN - OVERLAY_WINDOW_PAD_X;
  const maxX = workArea.x + workArea.width - OVERLAY_EDGE_MARGIN - OVERLAY_WINDOW_PAD_X - OVERLAY_PILL_WIDTH;
  const minY = workArea.y + OVERLAY_EDGE_MARGIN - OVERLAY_WINDOW_PAD_Y;
  const maxY = workArea.y + workArea.height - OVERLAY_EDGE_MARGIN - OVERLAY_WINDOW_PAD_Y - OVERLAY_CAPSULE_HEIGHT;
  return {
    x: Math.round(maxX >= minX ? Math.max(minX, Math.min(maxX, x)) : minX),
    y: Math.round(maxY >= minY ? Math.max(minY, Math.min(maxY, y)) : minY),
  };
}

/**
 * Allows smooth cross-display horizontal dragging across multi-monitor seams while
 * clamping to the union of all connected workAreas and keeping vertical position valid.
 */
export function clampOverlayPositionToMultiDisplay(
  x: number,
  y: number,
  nearestWorkArea: OverlayRect,
  allWorkAreas: readonly OverlayRect[],
): { x: number; y: number } {
  if (allWorkAreas.length <= 1) {
    return clampOverlayPositionToWorkArea(x, y, nearestWorkArea);
  }
  let unionLeft = Infinity;
  let unionRight = -Infinity;
  for (const area of allWorkAreas) {
    if (area.x < unionLeft) unionLeft = area.x;
    if (area.x + area.width > unionRight) unionRight = area.x + area.width;
  }
  const minX = unionLeft + OVERLAY_EDGE_MARGIN - OVERLAY_WINDOW_PAD_X;
  const maxX = unionRight - OVERLAY_EDGE_MARGIN - OVERLAY_WINDOW_PAD_X - OVERLAY_PILL_WIDTH;
  const minY = nearestWorkArea.y + OVERLAY_EDGE_MARGIN - OVERLAY_WINDOW_PAD_Y;
  const maxY =
    nearestWorkArea.y + nearestWorkArea.height - OVERLAY_EDGE_MARGIN - OVERLAY_WINDOW_PAD_Y - OVERLAY_CAPSULE_HEIGHT;
  return {
    x: Math.round(maxX >= minX ? Math.max(minX, Math.min(maxX, x)) : minX),
    y: Math.round(maxY >= minY ? Math.max(minY, Math.min(maxY, y)) : minY),
  };
}

export function resolveOverlayDockSide(
  bounds: OverlayRect,
  workArea: OverlayRect,
  mode: MeetingOverlayMode,
  currentDockSide: 'left' | 'right',
  readyPrompt = false,
): 'left' | 'right' {
  const visibleCenterX =
    mode === 'pill' || readyPrompt
      ? bounds.x + OVERLAY_WINDOW_PAD_X + OVERLAY_PILL_WIDTH / 2
      : currentDockSide === 'right'
        ? bounds.x + bounds.width - OVERLAY_WINDOW_PAD_X - OVERLAY_BALL_SIZE / 2
        : bounds.x + OVERLAY_WINDOW_PAD_X + OVERLAY_BALL_SIZE / 2;
  return visibleCenterX >= workArea.x + workArea.width / 2 ? 'right' : 'left';
}

export function adjustWindowXForDockSideFlip(
  x: number,
  prevDockSide: 'left' | 'right',
  nextDockSide: 'left' | 'right',
  mode: MeetingOverlayMode,
  readyPrompt = false,
): number {
  if (mode !== 'ball' || readyPrompt || prevDockSide === nextDockSide) return x;
  const delta = OVERLAY_PILL_WIDTH - OVERLAY_BALL_SIZE;
  return prevDockSide === 'right' ? x + delta : x - delta;
}

type ActiveDragState = {
  offsetX: number;
  offsetY: number;
  startX: number;
  startY: number;
  moved: boolean;
};

export class MeetingOverlayWindow {
  private readonly platform: NodeJS.Platform;
  private window: BrowserWindow | null = null;
  private dockSide: 'left' | 'right' = 'right';
  private savedPosition: MeetingOverlayPosition | null = null;
  private onPositionCommit: ((position: MeetingOverlayPosition) => void) | null = null;
  private hoverTimer: ReturnType<typeof setInterval> | null = null;
  private dragTimer: ReturnType<typeof setInterval> | null = null;
  private dragState: ActiveDragState | null = null;
  private lastInsideAt = 0;
  private ignoringMouseEvents = false;
  private showToken = 0;
  private revealed = false;
  private revealing = false;
  private state: MeetingOverlayState = {
    visible: false,
    mode: 'ball',
    dockSide: 'right',
    theme: 'light',
    locale: 'zh-CN',
    meetingId: null,
    title: '',
    status: 'idle',
    transcriptionState: 'idle',
    source: 'microphone',
    durationMs: 0,
    audioLevel: 0,
    readyPrompt: false,
  };

  constructor(platform: NodeJS.Platform = process.platform) {
    this.platform = platform;
  }

  private get isWindows(): boolean {
    return this.platform === 'win32';
  }

  private get isMac(): boolean {
    return this.platform === 'darwin';
  }

  setSavedPosition(position: MeetingOverlayPosition | null): void {
    this.savedPosition = position ? { ...position } : null;
    if (position && !this.window) {
      this.dockSide = position.dockSide;
      this.state = { ...this.state, dockSide: position.dockSide };
    }
  }

  setOnPositionCommit(listener: ((position: MeetingOverlayPosition) => void) | null): void {
    this.onPositionCommit = listener;
  }

  getState(): MeetingOverlayState {
    return { ...this.state };
  }

  private createWindow(): BrowserWindow {
    const primaryWorkArea = screen.getPrimaryDisplay().workArea;
    const saved = this.savedPosition;
    const targetArea = saved
      ? screen.getDisplayNearestPoint({
          x: Math.round(saved.x + OVERLAY_WINDOW_WIDTH / 2),
          y: Math.round(saved.y + OVERLAY_WINDOW_HEIGHT / 2),
        }).workArea
      : primaryWorkArea;
    const initialPos = saved
      ? clampOverlayPositionToWorkArea(saved.x, saved.y, targetArea)
      : {
          x: primaryWorkArea.x + Math.max(0, primaryWorkArea.width - OVERLAY_WINDOW_WIDTH),
          y: primaryWorkArea.y + 30,
        };
    const initialDockSide = saved
      ? resolveOverlayDockSide(
          { x: initialPos.x, y: initialPos.y, width: OVERLAY_WINDOW_WIDTH, height: OVERLAY_WINDOW_HEIGHT },
          targetArea,
          'pill',
          saved.dockSide,
          false,
        )
      : 'right';
    this.dockSide = initialDockSide;
    this.state = { ...this.state, dockSide: initialDockSide };

    const win = new BrowserWindow({
      width: OVERLAY_WINDOW_WIDTH,
      height: OVERLAY_WINDOW_HEIGHT,
      x: initialPos.x,
      y: initialPos.y,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      roundedCorners: false,
      alwaysOnTop: true,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      ...(this.isMac ? { type: 'panel' as const } : {}),
      acceptFirstMouse: true,
      hasShadow: false,
      // Avoid Win32 SetLayeredWindowAttributes (LWA_ALPHA) on transparent HWNDs; Windows hides via renderer CSS opacity.
      ...(this.isWindows ? {} : { opacity: 0 }),
      show: false,
      webPreferences: {
        preload: join(__dirname, '../../preload/meeting-overlay.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        // Keep backgroundThrottling enabled: on Windows, focusable:false + backgroundThrottling:false triggers
        // Electron #56379 where Chrome_RenderWidgetHostHWND stays hidden after hide() -> showInactive() and drops all clicks.
        backgroundThrottling: true,
      },
    });

    if (this.isMac) {
      // skipTransformProcessType preserves the macOS Dock icon while visible across Spaces/fullscreen.
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      win.setAlwaysOnTop(true, 'floating');
    } else {
      win.setAlwaysOnTop(true, 'screen-saver');
    }

    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.once('did-finish-load', () => {
      if (!win.isDestroyed()) {
        win.webContents.send('seed:meeting-overlay:state', this.state);
      }
    });
    win.on('moved', () => {
      if (win.isDestroyed() || this.dragState) return;
      this.lastInsideAt = Date.now();
      const bounds = win.getBounds();
      const area = screen.getDisplayMatching(bounds).workArea;
      const nextDockSide = resolveOverlayDockSide(
        bounds,
        area,
        this.state.mode,
        this.dockSide,
        this.state.readyPrompt,
      );
      if (nextDockSide !== this.dockSide) {
        this.dockSide = nextDockSide;
        this.state = { ...this.state, dockSide: nextDockSide };
        // At full pill width, left and right alignment share exact coordinates, so syncing now causes zero jump.
        if (this.state.mode === 'pill' || this.state.readyPrompt) {
          win.webContents.send('seed:meeting-overlay:state', this.state);
        }
      }
    });
    win.on('closed', () => {
      this.stopHoverPolling();
      this.stopDragTrackingTimer();
      this.dragState = null;
      this.ignoringMouseEvents = false;
      this.revealed = false;
      this.revealing = false;
      this.showToken += 1;
      if (this.window === win) this.window = null;
    });

    if (process.env.VITE_DEV_SERVER_URL) {
      void win.loadURL(`${process.env.VITE_DEV_SERVER_URL.replace(/\/$/, '')}/src/renderer/hosts/meeting-overlay/index.html`);
    } else {
      void win.loadFile(join(__dirname, '../../../renderer/src/renderer/hosts/meeting-overlay/index.html'));
    }

    this.window = win;
    return win;
  }

  private setMouseIgnore(win: BrowserWindow, ignore: boolean, force = false): void {
    if (win.isDestroyed()) return;
    if (!force && this.ignoringMouseEvents === ignore) return;
    this.ignoringMouseEvents = ignore;
    win.setIgnoreMouseEvents(ignore);
  }

  private isCursorInsideRect(cursor: Electron.Point, rect: OverlayRect, margin: number): boolean {
    return (
      cursor.x >= rect.x - margin &&
      cursor.x <= rect.x + rect.width + margin &&
      cursor.y >= rect.y - margin &&
      cursor.y <= rect.y + rect.height + margin
    );
  }

  private resolveDesiredMouseIgnore(win: BrowserWindow): boolean {
    if (this.dragState || this.state.readyPrompt) return false;
    const cursor = screen.getCursorScreenPoint();
    const rect = this.getActiveCapsuleRect(win.getBounds());
    const margin = this.state.mode === 'pill' ? 6 : 4;
    if (this.isCursorInsideRect(cursor, rect, margin)) return false;
    return this.state.mode === 'ball';
  }

  private getActiveCapsuleRect(bounds: Electron.Rectangle): OverlayRect {
    const y = bounds.y + OVERLAY_WINDOW_PAD_Y;
    const height = OVERLAY_CAPSULE_HEIGHT;
    if (this.state.mode === 'pill' || this.state.readyPrompt) {
      return {
        x: bounds.x + OVERLAY_WINDOW_PAD_X,
        y,
        width: OVERLAY_PILL_WIDTH,
        height,
      };
    }
    const x =
      this.state.dockSide === 'right'
        ? bounds.x + bounds.width - OVERLAY_WINDOW_PAD_X - OVERLAY_BALL_SIZE
        : bounds.x + OVERLAY_WINDOW_PAD_X;
    return {
      x,
      y,
      width: OVERLAY_BALL_SIZE,
      height,
    };
  }

  private startDragTrackingTimer(): void {
    if (this.dragTimer) return;
    this.dragTimer = setInterval(() => {
      const win = this.window;
      if (!win || win.isDestroyed() || !this.dragState || !this.state.visible) {
        this.stopDragTrackingTimer();
        return;
      }
      this.applyDragPosition(win);
    }, DRAG_SYNC_MS);
    this.dragTimer.unref?.();
  }

  private stopDragTrackingTimer(): void {
    if (this.dragTimer) {
      clearInterval(this.dragTimer);
      this.dragTimer = null;
    }
  }

  private applyDragPosition(win: BrowserWindow): void {
    if (!this.dragState || win.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const rawX = Math.round(cursor.x - this.dragState.offsetX);
    const rawY = Math.round(cursor.y - this.dragState.offsetY);
    const displays = screen.getAllDisplays();
    const nearestArea = screen.getDisplayNearestPoint(cursor).workArea;
    const target =
      displays.length <= 1
        ? clampOverlayPositionToWorkArea(rawX, rawY, nearestArea)
        : clampOverlayPositionToMultiDisplay(
            rawX,
            rawY,
            nearestArea,
            displays.map((d) => d.workArea),
          );
    const current = win.getBounds();
    if (current.x !== target.x || current.y !== target.y) {
      this.dragState.moved = true;
      win.setBounds({ x: target.x, y: target.y, width: OVERLAY_WINDOW_WIDTH, height: OVERLAY_WINDOW_HEIGHT }, false);
    }
    this.lastInsideAt = Date.now();
  }

  startDrag(deltaX = 0, deltaY = 0): void {
    const win = this.window;
    if (!win || win.isDestroyed() || !this.state.visible) return;
    const cursor = screen.getCursorScreenPoint();
    const bounds = win.getBounds();
    const safeDx = Number.isFinite(deltaX) ? Math.max(-200, Math.min(200, deltaX)) : 0;
    const safeDy = Number.isFinite(deltaY) ? Math.max(-200, Math.min(200, deltaY)) : 0;
    this.dragState = {
      offsetX: cursor.x - safeDx - bounds.x,
      offsetY: cursor.y - safeDy - bounds.y,
      startX: bounds.x,
      startY: bounds.y,
      moved: false,
    };
    this.lastInsideAt = Date.now();
    this.setMouseIgnore(win, false);
    this.applyDragPosition(win);
    this.startDragTrackingTimer();
  }

  moveDrag(): void {
    const win = this.window;
    if (!win || win.isDestroyed() || !this.dragState) return;
    this.applyDragPosition(win);
  }

  endDrag(): void {
    this.stopDragTrackingTimer();
    const drag = this.dragState;
    this.dragState = null;
    const win = this.window;
    if (!win || win.isDestroyed() || !drag) return;
    this.lastInsideAt = Date.now();
    const current = win.getBounds();
    const area = screen.getDisplayNearestPoint({
      x: Math.round(current.x + OVERLAY_WINDOW_WIDTH / 2),
      y: Math.round(current.y + OVERLAY_WINDOW_HEIGHT / 2),
    }).workArea;
    const nextDockSide = resolveOverlayDockSide(
      current,
      area,
      this.state.mode,
      this.dockSide,
      this.state.readyPrompt,
    );
    const adjustedX = adjustWindowXForDockSideFlip(
      current.x,
      this.dockSide,
      nextDockSide,
      this.state.mode,
      this.state.readyPrompt,
    );
    const clamped = clampOverlayPositionToWorkArea(adjustedX, current.y, area);
    if (clamped.x !== current.x || clamped.y !== current.y) {
      win.setBounds({ x: clamped.x, y: clamped.y, width: OVERLAY_WINDOW_WIDTH, height: OVERLAY_WINDOW_HEIGHT }, false);
    }
    if (nextDockSide !== this.dockSide) {
      this.dockSide = nextDockSide;
      this.state = { ...this.state, dockSide: nextDockSide };
      win.webContents.send('seed:meeting-overlay:state', this.state);
    }
    const finalBounds = win.getBounds();
    const committed: MeetingOverlayPosition = {
      x: finalBounds.x,
      y: finalBounds.y,
      dockSide: this.dockSide,
    };
    this.savedPosition = committed;
    if (drag.moved || finalBounds.x !== drag.startX || finalBounds.y !== drag.startY) {
      this.onPositionCommit?.(committed);
    }
  }

  private revealWhenPainted(win: BrowserWindow, token: number): void {
    this.revealing = true;
    const finish = () => {
      if (win.isDestroyed() || token !== this.showToken || !this.state.visible) {
        if (token === this.showToken) this.revealing = false;
        return;
      }
      win.webContents.send('seed:meeting-overlay:state', this.state);
      if (!this.isWindows) {
        win.setOpacity(0);
      }
      if (!win.isVisible()) {
        win.showInactive();
      }
      // Always synchronize WS_EX_TRANSPARENT / mouse-ignore state after the window is shown.
      this.setMouseIgnore(win, this.resolveDesiredMouseIgnore(win), true);
      const reveal = () => {
        if (win.isDestroyed() || token !== this.showToken || !this.state.visible) {
          if (token === this.showToken) this.revealing = false;
          return;
        }
        this.revealing = false;
        this.revealed = true;
        if (!this.isWindows) {
          win.setOpacity(1);
        }
        this.setMouseIgnore(win, this.resolveDesiredMouseIgnore(win), true);
        if (this.state.readyPrompt) {
          this.stopHoverPolling();
        } else {
          this.startHoverPolling();
        }
      };
      const fallback = setTimeout(reveal, 120);
      fallback.unref?.();
      void win.webContents
        .executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))')
        .then(() => {
          clearTimeout(fallback);
          reveal();
        })
        .catch(() => {
          clearTimeout(fallback);
          reveal();
        });
    };

    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', finish);
    } else {
      finish();
    }
  }

  private startHoverPolling(): void {
    if (this.hoverTimer) return;
    this.lastInsideAt = 0;
    this.hoverTimer = setInterval(() => {
      const win = this.window;
      if (!win || win.isDestroyed() || !this.state.visible || this.state.readyPrompt || !this.revealed) {
        this.stopHoverPolling();
        return;
      }
      if (this.dragState) {
        this.lastInsideAt = Date.now();
        this.setMouseIgnore(win, false);
        return;
      }
      const cursor = screen.getCursorScreenPoint();
      const rect = this.getActiveCapsuleRect(win.getBounds());
      const margin = this.state.mode === 'pill' ? 6 : 4;
      const inside = this.isCursorInsideRect(cursor, rect, margin);

      const now = Date.now();
      if (inside) {
        this.lastInsideAt = now;
        this.setMouseIgnore(win, false);
        if (this.state.mode !== 'pill') {
          this.setMode('pill');
        }
      } else if (this.state.mode === 'pill' && now - this.lastInsideAt >= COLLAPSE_DEBOUNCE_MS) {
        this.setMode('ball');
        this.setMouseIgnore(win, true);
      } else if (this.state.mode === 'ball') {
        this.setMouseIgnore(win, true);
      }
    }, HOVER_POLL_MS);
    this.hoverTimer.unref?.();
  }

  private stopHoverPolling(): void {
    if (this.hoverTimer) {
      clearInterval(this.hoverTimer);
      this.hoverTimer = null;
    }
  }

  updateState(patch: Partial<MeetingOverlayState>): MeetingOverlayState {
    const prevMode = this.state.mode;
    const prevVisible = this.state.visible;
    const prevReadyPrompt = this.state.readyPrompt;
    const becomingVisible = patch.visible === true && !prevVisible;

    if (patch.visible === false) {
      this.showToken += 1;
      this.revealed = false;
      this.revealing = false;
      this.stopHoverPolling();
      this.stopDragTrackingTimer();
      this.dragState = null;
      this.state = {
        ...this.state,
        ...patch,
        dockSide: patch.dockSide ?? this.dockSide,
        mode: 'ball',
      };
      this.dockSide = this.state.dockSide;
      if (this.window && !this.window.isDestroyed()) {
        this.setMouseIgnore(this.window, false, true);
        if (!this.isWindows) {
          this.window.setOpacity(0);
        }
        this.window.webContents.send('seed:meeting-overlay:state', this.state);
        if (this.window.isVisible()) {
          this.window.hide();
        }
      }
      return this.getState();
    }

    this.state = {
      ...this.state,
      ...patch,
      dockSide: patch.dockSide ?? this.dockSide,
      ...(becomingVisible && !patch.readyPrompt && patch.mode === undefined ? { mode: 'ball' } : {}),
    };
    this.dockSide = this.state.dockSide;
    if (this.state.mode === 'pill' && prevMode !== 'pill') {
      this.lastInsideAt = Date.now();
    }

    if (this.state.visible) {
      const win = this.window && !this.window.isDestroyed() ? this.window : this.createWindow();
      if (becomingVisible || (!win.isVisible() && !this.revealing)) {
        this.stopHoverPolling();
        this.revealed = false;
        if (!this.isWindows) {
          this.setMouseIgnore(win, !this.state.readyPrompt && this.state.mode === 'ball');
        }
        this.revealWhenPainted(win, ++this.showToken);
      } else {
        if (this.state.readyPrompt !== prevReadyPrompt) {
          this.setMouseIgnore(win, this.resolveDesiredMouseIgnore(win), true);
        }
        if (!win.isDestroyed()) {
          win.webContents.send('seed:meeting-overlay:state', this.state);
        }
        if (this.revealed) {
          if (this.state.readyPrompt) {
            this.stopHoverPolling();
          } else {
            this.startHoverPolling();
          }
        }
      }
    } else {
      this.stopHoverPolling();
    }
    return this.getState();
  }

  setMode(mode: MeetingOverlayMode): MeetingOverlayState {
    return this.updateState({ mode });
  }

  pushAudioLevel(level: number): void {
    this.state.audioLevel = level;
    if (this.window && !this.window.isDestroyed() && this.state.visible && this.revealed) {
      this.window.webContents.send('seed:meeting-overlay:audio-level', level);
    }
  }

  isCursorInsideOverlay(): boolean {
    if (this.dragState) return true;
    const win = this.window;
    if (!win || win.isDestroyed() || !this.state.visible || !this.revealed) return false;
    const cursor = screen.getCursorScreenPoint();
    const rect = this.getActiveCapsuleRect(win.getBounds());
    const margin = 8;
    return (
      cursor.x >= rect.x - margin &&
      cursor.x <= rect.x + rect.width + margin &&
      cursor.y >= rect.y - margin &&
      cursor.y <= rect.y + rect.height + margin
    );
  }

  destroy(): void {
    this.stopHoverPolling();
    this.stopDragTrackingTimer();
    this.dragState = null;
    this.showToken += 1;
    this.revealed = false;
    this.revealing = false;
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy();
    }
    this.window = null;
  }
}

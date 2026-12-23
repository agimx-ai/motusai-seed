import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import type { QuitConfirmHudState } from '../../shared/quit-confirm';

const WINDOW_WIDTH = 480;
const WINDOW_HEIGHT = 136;
const HIDE_FADE_MS = 200;

export type Rect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export function computeQuitConfirmHudBounds(
  anchorBounds: Rect | null,
  workArea: Rect,
  hudSize: { width: number; height: number } = { width: WINDOW_WIDTH, height: WINDOW_HEIGHT },
): Rect {
  const rawX = anchorBounds
    ? Math.round(anchorBounds.x + (anchorBounds.width - hudSize.width) / 2)
    : Math.round(workArea.x + (workArea.width - hudSize.width) / 2);
  const rawY = anchorBounds
    ? Math.round(anchorBounds.y + (anchorBounds.height - hudSize.height) / 2)
    : Math.round(workArea.y + (workArea.height - hudSize.height) * 0.42);

  const maxX = workArea.x + Math.max(0, workArea.width - hudSize.width);
  const maxY = workArea.y + Math.max(0, workArea.height - hudSize.height);
  const x = Math.max(workArea.x, Math.min(rawX, maxX));
  const y = Math.max(workArea.y, Math.min(rawY, maxY));

  return { x, y, width: hudSize.width, height: hudSize.height };
}

export class QuitConfirmHudWindow {
  private window: BrowserWindow | null = null;
  private trackedAnchor: BrowserWindow | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private showToken = 0;
  private lastState: QuitConfirmHudState | null = null;
  private destroyed = false;

  private readonly handleAnchorGeometryChanged = (): void => {
    const win = this.window;
    if (!win || win.isDestroyed() || !this.lastState?.visible) return;
    this.positionWindow(win, this.resolveVisibleAnchor());
  };

  constructor(private readonly getAnchorWindow: () => BrowserWindow | null) {}

  update(state: QuitConfirmHudState): void {
    if (this.destroyed) return;
    this.lastState = { ...state };
    if (state.visible) {
      this.clearHideTimer();
      const win = this.window && !this.window.isDestroyed() ? this.window : this.createWindow();
      const anchor = this.resolveVisibleAnchor();
      this.syncAnchorTracking(anchor);
      this.positionWindow(win, anchor);
      this.pushAndReveal(win, state, ++this.showToken);
      return;
    }

    this.showToken += 1;
    const win = this.window;
    if (!win || win.isDestroyed()) return;
    if (!win.webContents.isLoading()) {
      win.webContents.send('seed:quit-confirm:state', state);
    }
    this.clearHideTimer();
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      if (this.window && !this.window.isDestroyed() && this.lastState && !this.lastState.visible) {
        this.clearAnchorTracking();
        if (this.window.isVisible()) {
          this.window.hide();
        }
      }
    }, HIDE_FADE_MS);
    this.hideTimer.unref?.();
  }

  destroy(): void {
    this.destroyed = true;
    this.clearHideTimer();
    this.clearAnchorTracking();
    this.showToken += 1;
    this.lastState = null;
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy();
    }
    this.window = null;
  }

  private clearHideTimer(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private resolveVisibleAnchor(): BrowserWindow | null {
    const anchor = this.getAnchorWindow();
    if (!anchor || anchor.isDestroyed() || !anchor.isVisible() || anchor.isMinimized()) {
      return null;
    }
    return anchor;
  }

  private syncAnchorTracking(anchor: BrowserWindow | null): void {
    if (this.trackedAnchor === anchor) return;
    this.clearAnchorTracking();
    if (!anchor || anchor.isDestroyed()) return;
    anchor.on('move', this.handleAnchorGeometryChanged);
    anchor.on('resize', this.handleAnchorGeometryChanged);
    this.trackedAnchor = anchor;
  }

  private clearAnchorTracking(): void {
    if (!this.trackedAnchor) return;
    if (!this.trackedAnchor.isDestroyed()) {
      this.trackedAnchor.off('move', this.handleAnchorGeometryChanged);
      this.trackedAnchor.off('resize', this.handleAnchorGeometryChanged);
    }
    this.trackedAnchor = null;
  }

  private positionWindow(win: BrowserWindow, anchor: BrowserWindow | null): void {
    const anchorBounds = anchor && !anchor.isDestroyed() ? anchor.getBounds() : null;
    const display = anchorBounds
      ? screen.getDisplayMatching(anchorBounds)
      : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const nextBounds = computeQuitConfirmHudBounds(anchorBounds, display.workArea);
    const current = win.getBounds();
    if (
      current.x !== nextBounds.x ||
      current.y !== nextBounds.y ||
      current.width !== nextBounds.width ||
      current.height !== nextBounds.height
    ) {
      win.setBounds(nextBounds, false);
    }
  }

  private createWindow(): BrowserWindow {
    const area = screen.getPrimaryDisplay().workArea;
    const initialBounds = computeQuitConfirmHudBounds(null, area);
    const win = new BrowserWindow({
      ...initialBounds,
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
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: join(__dirname, '../../preload/quit-confirm.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        backgroundThrottling: false,
      },
    });

    if (process.platform === 'darwin') {
      // Preserve Dock icon and allow HUD over fullscreen spaces without stealing focus.
      win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      win.setAlwaysOnTop(true, 'floating');
    } else {
      win.setAlwaysOnTop(true, 'floating');
    }
    win.setIgnoreMouseEvents(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.on('closed', () => {
      this.clearHideTimer();
      this.clearAnchorTracking();
      this.showToken += 1;
      if (this.window === win) this.window = null;
    });

    if (process.env.VITE_DEV_SERVER_URL) {
      void win.loadURL(`${process.env.VITE_DEV_SERVER_URL.replace(/\/$/, '')}/src/renderer/hosts/quit-confirm/index.html`);
    } else {
      void win.loadFile(join(__dirname, '../../../renderer/src/renderer/hosts/quit-confirm/index.html'));
    }

    this.window = win;
    return win;
  }

  private pushAndReveal(win: BrowserWindow, state: QuitConfirmHudState, token: number): void {
    const sendStartedAt = Date.now();
    const deliver = () => {
      if (win.isDestroyed() || token !== this.showToken || !this.lastState?.visible) return;
      const anchor = this.resolveVisibleAnchor();
      this.syncAnchorTracking(anchor);
      this.positionWindow(win, anchor);
      const latencyMs = Math.max(0, Date.now() - sendStartedAt);
      const syncedState: QuitConfirmHudState = {
        ...state,
        elapsedMs: Math.min(state.confirmWindowMs, state.elapsedMs + latencyMs),
      };
      win.webContents.send('seed:quit-confirm:state', syncedState);
      if (!win.isVisible()) {
        win.showInactive();
      }
    };

    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', deliver);
    } else {
      deliver();
    }
  }
}

import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import type { QuitConfirmHudState } from '../../shared/quit-confirm';

const WINDOW_WIDTH = 480;
const WINDOW_HEIGHT = 136;
const HIDE_FADE_MS = 200;

export class QuitConfirmHudWindow {
  private window: BrowserWindow | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private showToken = 0;
  private lastState: QuitConfirmHudState | null = null;

  constructor(private readonly getAnchorWindow: () => BrowserWindow | null) {}

  update(state: QuitConfirmHudState): void {
    this.lastState = { ...state };
    if (state.visible) {
      this.clearHideTimer();
      const win = this.window && !this.window.isDestroyed() ? this.window : this.createWindow();
      this.positionWindow(win);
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
        if (this.window.isVisible()) {
          this.window.hide();
        }
      }
    }, HIDE_FADE_MS);
    this.hideTimer.unref?.();
  }

  destroy(): void {
    this.clearHideTimer();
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

  private positionWindow(win: BrowserWindow): void {
    const anchor = this.getAnchorWindow();
    const display =
      anchor && !anchor.isDestroyed() && anchor.isVisible()
        ? screen.getDisplayMatching(anchor.getBounds())
        : screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const area = display.workArea;
    const x = Math.round(area.x + (area.width - WINDOW_WIDTH) / 2);
    const y = Math.round(area.y + (area.height - WINDOW_HEIGHT) * 0.42);
    const current = win.getBounds();
    if (current.x !== x || current.y !== y || current.width !== WINDOW_WIDTH || current.height !== WINDOW_HEIGHT) {
      win.setBounds({ x, y, width: WINDOW_WIDTH, height: WINDOW_HEIGHT }, false);
    }
  }

  private createWindow(): BrowserWindow {
    const area = screen.getPrimaryDisplay().workArea;
    const win = new BrowserWindow({
      width: WINDOW_WIDTH,
      height: WINDOW_HEIGHT,
      x: Math.round(area.x + (area.width - WINDOW_WIDTH) / 2),
      y: Math.round(area.y + (area.height - WINDOW_HEIGHT) * 0.42),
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
      win.setAlwaysOnTop(true, 'screen-saver');
    } else {
      win.setAlwaysOnTop(true, 'screen-saver');
    }
    win.setIgnoreMouseEvents(true);
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (event) => event.preventDefault());
    win.on('closed', () => {
      this.clearHideTimer();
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
      const latencyMs = Math.max(0, Date.now() - sendStartedAt);
      const syncedState: QuitConfirmHudState =
        state.phase === 'holding'
          ? { ...state, elapsedMs: Math.min(state.holdDurationMs, state.elapsedMs + latencyMs) }
          : state;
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

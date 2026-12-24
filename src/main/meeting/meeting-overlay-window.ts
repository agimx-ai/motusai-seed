import { join } from 'node:path';
import { BrowserWindow, screen } from 'electron';
import type { MeetingOverlayMode, MeetingOverlayState } from '../../shared/meeting';

const WINDOW_PAD_X = 24;
const WINDOW_PAD_Y = 24;
const BALL_SIZE = 56;
const PILL_WIDTH = 204;
const CAPSULE_HEIGHT = 56;
const WINDOW_WIDTH = PILL_WIDTH + WINDOW_PAD_X * 2;
const WINDOW_HEIGHT = CAPSULE_HEIGHT + WINDOW_PAD_Y * 2;
const HOVER_POLL_MS = 25;
const COLLAPSE_DEBOUNCE_MS = 220;

export class MeetingOverlayWindow {
  private window: BrowserWindow | null = null;
  private dockSide: 'left' | 'right' = 'right';
  private hoverTimer: ReturnType<typeof setInterval> | null = null;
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

  getState(): MeetingOverlayState {
    return { ...this.state };
  }

  private createWindow(): BrowserWindow {
    const workArea = screen.getPrimaryDisplay().workArea;
    const x = workArea.x + Math.max(0, workArea.width - WINDOW_WIDTH);
    const y = workArea.y + 30;

    const win = new BrowserWindow({
      width: WINDOW_WIDTH,
      height: WINDOW_HEIGHT,
      x,
      y,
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
      acceptFirstMouse: true,
      hasShadow: false,
      opacity: 0,
      show: false,
      webPreferences: {
        preload: join(__dirname, '../../preload/meeting-overlay.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        backgroundThrottling: false,
      },
    });

    if (process.platform === 'darwin') {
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
      if (win.isDestroyed()) return;
      this.lastInsideAt = Date.now();
      const bounds = win.getBounds();
      const area = screen.getDisplayMatching(bounds).workArea;
      const centerX = bounds.x + bounds.width / 2;
      const nextDockSide: 'left' | 'right' = centerX >= area.x + area.width / 2 ? 'right' : 'left';
      if (nextDockSide !== this.dockSide) {
        this.dockSide = nextDockSide;
        this.state = { ...this.state, dockSide: nextDockSide };
        // At full pill width, left and right alignment share exact coordinates, so syncing now causes zero jump.
        if (this.state.mode === 'pill') {
          win.webContents.send('seed:meeting-overlay:state', this.state);
        }
      }
    });
    win.on('closed', () => {
      this.stopHoverPolling();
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

  private setMouseIgnore(win: BrowserWindow, ignore: boolean): void {
    if (win.isDestroyed() || this.ignoringMouseEvents === ignore) return;
    this.ignoringMouseEvents = ignore;
    win.setIgnoreMouseEvents(ignore);
  }

  private getActiveCapsuleRect(bounds: Electron.Rectangle): {
    x: number;
    y: number;
    width: number;
    height: number;
  } {
    const y = bounds.y + WINDOW_PAD_Y;
    const height = CAPSULE_HEIGHT;
    if (this.state.mode === 'pill' || this.state.readyPrompt) {
      return {
        x: bounds.x + WINDOW_PAD_X,
        y,
        width: PILL_WIDTH,
        height,
      };
    }
    const x =
      this.state.dockSide === 'right'
        ? bounds.x + WINDOW_WIDTH - WINDOW_PAD_X - BALL_SIZE
        : bounds.x + WINDOW_PAD_X;
    return {
      x,
      y,
      width: BALL_SIZE,
      height,
    };
  }

  private revealWhenPainted(win: BrowserWindow, token: number): void {
    this.revealing = true;
    const finish = () => {
      if (win.isDestroyed() || token !== this.showToken || !this.state.visible) {
        if (token === this.showToken) this.revealing = false;
        return;
      }
      win.webContents.send('seed:meeting-overlay:state', this.state);
      win.setOpacity(0);
      if (!win.isVisible()) {
        win.showInactive();
      }
      const reveal = () => {
        if (win.isDestroyed() || token !== this.showToken || !this.state.visible) {
          if (token === this.showToken) this.revealing = false;
          return;
        }
        this.revealing = false;
        this.revealed = true;
        win.setOpacity(1);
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
      const cursor = screen.getCursorScreenPoint();
      const rect = this.getActiveCapsuleRect(win.getBounds());
      const margin = this.state.mode === 'pill' ? 6 : 4;
      const inside =
        cursor.x >= rect.x - margin &&
        cursor.x <= rect.x + rect.width + margin &&
        cursor.y >= rect.y - margin &&
        cursor.y <= rect.y + rect.height + margin;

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
      this.state = {
        ...this.state,
        ...patch,
        dockSide: patch.dockSide ?? this.dockSide,
        mode: 'ball',
      };
      this.dockSide = this.state.dockSide;
      if (this.window && !this.window.isDestroyed()) {
        this.setMouseIgnore(this.window, false);
        this.window.setOpacity(0);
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
        this.setMouseIgnore(win, !this.state.readyPrompt && this.state.mode === 'ball');
        this.revealWhenPainted(win, ++this.showToken);
      } else {
        if (this.state.readyPrompt !== prevReadyPrompt) {
          this.setMouseIgnore(win, !this.state.readyPrompt && this.state.mode === 'ball');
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
    this.showToken += 1;
    this.revealed = false;
    this.revealing = false;
    if (this.window && !this.window.isDestroyed()) {
      this.window.destroy();
    }
    this.window = null;
  }
}

import { app, type BrowserWindow } from 'electron';

export type AppAttentionDeps = {
  getWindow?: () => BrowserWindow | null;
  platform?: NodeJS.Platform;
  setDockBadge?: (label: string) => void;
  bounceDock?: (type: 'informational') => void;
  setAppBadgeCount?: (count: number) => void;
  flashWindowFrame?: (flag: boolean) => void;
  onError?: (message: string) => void;
};

/**
 * Coordinates OS-level Dock / taskbar badge counts and gentle attention feedback
 * (macOS informational bounce, Windows frame flash cleared on focus) for actionable items.
 */
export class AppAttentionController {
  private readonly platform: NodeJS.Platform;
  private lastBadgeCount = 0;
  private flashing = false;

  constructor(private readonly deps: AppAttentionDeps = {}) {
    this.platform = deps.platform ?? process.platform;
  }

  private reportError(error: unknown): void {
    this.deps.onError?.(error instanceof Error ? error.message : String(error));
  }

  setBadgeCount(rawCount: number, options?: { force?: boolean }): void {
    const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
    if (!options?.force && count === this.lastBadgeCount) return;
    this.lastBadgeCount = count;

    try {
      if (this.platform === 'darwin') {
        const label = count <= 0 ? '' : count > 99 ? '99+' : String(count);
        if (this.deps.setDockBadge) {
          this.deps.setDockBadge(label);
        } else {
          app.dock?.setBadge(label);
        }
        return;
      }
      if (this.deps.setAppBadgeCount) {
        this.deps.setAppBadgeCount(count);
      } else {
        app.setBadgeCount(count);
      }
    } catch (error) {
      this.reportError(error);
    }
  }

  requestAttention(): void {
    try {
      if (this.platform === 'darwin') {
        if (this.deps.bounceDock) {
          this.deps.bounceDock('informational');
        } else {
          app.dock?.bounce('informational');
        }
        return;
      }
      if (this.platform === 'win32') {
        this.flashing = true;
        if (this.deps.flashWindowFrame) {
          this.deps.flashWindowFrame(true);
        } else {
          const win = this.deps.getWindow?.();
          if (win && !win.isDestroyed()) win.flashFrame(true);
        }
      }
    } catch (error) {
      this.reportError(error);
    }
  }

  clearAttention(): void {
    if (this.platform !== 'win32' || !this.flashing) return;
    this.flashing = false;
    try {
      if (this.deps.flashWindowFrame) {
        this.deps.flashWindowFrame(false);
      } else {
        const win = this.deps.getWindow?.();
        if (win && !win.isDestroyed()) win.flashFrame(false);
      }
    } catch (error) {
      this.reportError(error);
    }
  }

  reset(): void {
    this.setBadgeCount(0, { force: this.lastBadgeCount !== 0 });
    this.clearAttention();
  }
}

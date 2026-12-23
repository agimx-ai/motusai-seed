export type ConfirmQuitPhase = 'hidden' | 'armed' | 'quitting';

export type ConfirmQuitState = {
  visible: boolean;
  phase: ConfirmQuitPhase;
  confirmWindowMs: number;
  armedAt: number | null;
  sequence: number;
};

export type KeyboardInputLike = {
  type: string;
  key: string;
  code: string;
  meta: boolean;
  control: boolean;
  alt: boolean;
  shift: boolean;
  isAutoRepeat?: boolean;
};

export type ConfirmQuitControllerOptions = {
  enabled?: boolean;
  confirmWindowMs?: number;
  debounceMs?: number;
  now?: () => number;
  setTimeoutFn?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (timer: ReturnType<typeof setTimeout>) => void;
  onStateChange: (state: ConfirmQuitState) => void;
  onConfirmQuit: () => void;
};

export const DEFAULT_CONFIRM_QUIT_WINDOW_MS = 1500;
const DEFAULT_CONFIRM_QUIT_DEBOUNCE_MS = 100;

export function isCommandQKeyDown(input: KeyboardInputLike): boolean {
  if (input.type !== 'keyDown') return false;
  if (!input.meta || input.control || input.alt || input.shift) return false;
  const key = (input.key || '').toLowerCase();
  if (key === 'q') return true;
  if (!key || key === 'unidentified' || key === 'process' || !/^[a-z0-9]$/i.test(key)) {
    return input.code === 'KeyQ';
  }
  return false;
}

export function isEscapeKeyDown(input: Pick<KeyboardInputLike, 'type' | 'key' | 'code'>): boolean {
  return input.type === 'keyDown' && (input.key === 'Escape' || input.code === 'Escape');
}

export class ConfirmQuitController {
  private enabled: boolean;
  private readonly confirmWindowMs: number;
  private readonly debounceMs: number;
  private readonly now: () => number;
  private readonly setTimeoutFn: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (timer: ReturnType<typeof setTimeout>) => void;
  private readonly onStateChange: (state: ConfirmQuitState) => void;
  private readonly onConfirmQuit: () => void;

  private state: ConfirmQuitState;
  private armedAt = 0;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: ConfirmQuitControllerOptions) {
    this.enabled = options.enabled ?? true;
    this.confirmWindowMs = options.confirmWindowMs ?? DEFAULT_CONFIRM_QUIT_WINDOW_MS;
    this.debounceMs = options.debounceMs ?? DEFAULT_CONFIRM_QUIT_DEBOUNCE_MS;
    this.now = options.now ?? (() => Date.now());
    this.setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearTimeoutFn = options.clearTimeoutFn ?? ((timer) => clearTimeout(timer));
    this.onStateChange = options.onStateChange;
    this.onConfirmQuit = options.onConfirmQuit;
    this.state = {
      visible: false,
      phase: 'hidden',
      confirmWindowMs: this.confirmWindowMs,
      armedAt: null,
      sequence: 0,
    };
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getState(): ConfirmQuitState {
    return { ...this.state };
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.cancel();
    }
  }

  handleCommandQ(input?: { isAutoRepeat?: boolean }): void {
    if (this.disposed || this.state.phase === 'quitting') return;
    if (!this.enabled) {
      this.confirmQuit();
      return;
    }
    if (input?.isAutoRepeat) return;

    const now = this.now();
    if (this.state.phase === 'armed') {
      if (now - this.armedAt < this.debounceMs) return;
      this.confirmQuit();
      return;
    }

    this.clearTimer();
    this.armedAt = now;
    this.emitState({
      visible: true,
      phase: 'armed',
      confirmWindowMs: this.confirmWindowMs,
      armedAt: now,
      sequence: this.state.sequence + 1,
    });

    this.hideTimer = this.setTimeoutFn(() => {
      this.hideTimer = null;
      if (this.disposed || this.state.phase !== 'armed') return;
      this.armedAt = 0;
      this.emitState({
        ...this.state,
        visible: false,
        phase: 'hidden',
        armedAt: null,
      });
    }, this.confirmWindowMs);
  }

  cancel(): void {
    if (this.disposed || this.state.phase === 'quitting') return;
    this.clearTimer();
    this.armedAt = 0;
    if (this.state.phase === 'hidden' && !this.state.visible) return;
    this.emitState({
      ...this.state,
      visible: false,
      phase: 'hidden',
      armedAt: null,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.clearTimer();
  }

  private confirmQuit(): void {
    if (this.disposed || this.state.phase === 'quitting') return;
    this.clearTimer();
    this.armedAt = 0;
    this.emitState({
      ...this.state,
      visible: false,
      phase: 'quitting',
      armedAt: null,
      sequence: this.state.sequence + 1,
    });
    this.onConfirmQuit();
  }

  private clearTimer(): void {
    if (this.hideTimer) {
      this.clearTimeoutFn(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private emitState(next: ConfirmQuitState): void {
    this.state = next;
    this.onStateChange({ ...next });
  }
}

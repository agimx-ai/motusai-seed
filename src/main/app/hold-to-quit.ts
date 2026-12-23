export type HoldToQuitPhase = 'hidden' | 'holding' | 'hint' | 'quitting';
export type HoldToQuitMode = 'hold' | 'press-again';
export type HoldToQuitTriggerSource = 'input' | 'menu';

export type HoldToQuitState = {
  visible: boolean;
  phase: HoldToQuitPhase;
  mode: HoldToQuitMode;
  holdDurationMs: number;
  startedAt: number | null;
  sequence: number;
};

export type KeyRepeatTimings = {
  mode: HoldToQuitMode;
  holdDurationMs: number;
  initialRepeatGraceMs: number;
  repeatGapGraceMs: number;
  hintDurationMs: number;
  pressAgainHintMs: number;
  pressAgainDebounceMs: number;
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

export type HoldToQuitControllerOptions = {
  enabled?: boolean;
  timings?: Partial<KeyRepeatTimings>;
  readMacKeyRepeatDefaults?: () => { initialKeyRepeatTicks?: number; keyRepeatTicks?: number };
  now?: () => number;
  setTimeoutFn?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeoutFn?: (timer: ReturnType<typeof setTimeout>) => void;
  onStateChange: (state: HoldToQuitState) => void;
  onConfirmQuit: () => void;
};

const BASE_HOLD_DURATION_MS = 1000;
const DEFAULT_INITIAL_REPEAT_MS = 450;
const DEFAULT_KEY_REPEAT_MS = 90;
const HINT_DURATION_MS = 1200;
const PRESS_AGAIN_HINT_MS = 1600;
const PRESS_AGAIN_DEBOUNCE_MS = 120;
const KEY_REPEAT_DISABLED_THRESHOLD_TICKS = 1000;

export function resolveMacKeyRepeatTimings(defaults?: {
  initialKeyRepeatTicks?: number;
  keyRepeatTicks?: number;
}): KeyRepeatTimings {
  const rawInitial = defaults?.initialKeyRepeatTicks;
  const rawRepeat = defaults?.keyRepeatTicks;
  const initialTicks = typeof rawInitial === 'number' && Number.isFinite(rawInitial) ? rawInitial : 0;
  const repeatTicks = typeof rawRepeat === 'number' && Number.isFinite(rawRepeat) ? rawRepeat : 0;

  if (
    repeatTicks >= KEY_REPEAT_DISABLED_THRESHOLD_TICKS ||
    initialTicks >= KEY_REPEAT_DISABLED_THRESHOLD_TICKS
  ) {
    return {
      mode: 'press-again',
      holdDurationMs: BASE_HOLD_DURATION_MS,
      initialRepeatGraceMs: 600,
      repeatGapGraceMs: 250,
      hintDurationMs: HINT_DURATION_MS,
      pressAgainHintMs: PRESS_AGAIN_HINT_MS,
      pressAgainDebounceMs: PRESS_AGAIN_DEBOUNCE_MS,
    };
  }

  const initialRepeatMs =
    initialTicks > 0 ? Math.min(2000, Math.max(150, Math.round(initialTicks * 15))) : DEFAULT_INITIAL_REPEAT_MS;
  const keyRepeatMs =
    repeatTicks > 0 ? Math.min(1000, Math.max(15, Math.round(repeatTicks * 15))) : DEFAULT_KEY_REPEAT_MS;

  const initialRepeatGraceMs = Math.max(520, initialRepeatMs + 270);
  const repeatGapGraceMs = Math.max(200, Math.round(keyRepeatMs * 2.2) + 60);
  const holdDurationMs = Math.max(
    BASE_HOLD_DURATION_MS,
    initialRepeatGraceMs + Math.max(240, keyRepeatMs * 2 + 80),
  );

  return {
    mode: 'hold',
    holdDurationMs,
    initialRepeatGraceMs,
    repeatGapGraceMs,
    hintDurationMs: HINT_DURATION_MS,
    pressAgainHintMs: PRESS_AGAIN_HINT_MS,
    pressAgainDebounceMs: PRESS_AGAIN_DEBOUNCE_MS,
  };
}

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

export function isCommandQReleaseEvent(input: Pick<KeyboardInputLike, 'type' | 'key' | 'code' | 'meta'>): boolean {
  if (input.type !== 'keyUp') return false;
  const key = (input.key || '').toLowerCase();
  return (
    key === 'meta' ||
    input.code === 'MetaLeft' ||
    input.code === 'MetaRight' ||
    key === 'q' ||
    input.code === 'KeyQ' ||
    !input.meta
  );
}

export function shouldCancelHoldOnInput(input: KeyboardInputLike): 'release' | 'cancel' | null {
  if (isCommandQReleaseEvent(input)) return 'release';
  if (input.type !== 'keyDown') return null;
  if (isCommandQKeyDown(input)) return null;
  if (input.key === 'Meta' || input.code === 'MetaLeft' || input.code === 'MetaRight') return null;
  return 'cancel';
}

export class HoldToQuitController {
  private enabled: boolean;
  private readonly explicitTimings?: Partial<KeyRepeatTimings>;
  private readonly readMacKeyRepeatDefaults?: () => { initialKeyRepeatTicks?: number; keyRepeatTicks?: number };
  private readonly now: () => number;
  private readonly setTimeoutFn: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly clearTimeoutFn: (timer: ReturnType<typeof setTimeout>) => void;
  private readonly onStateChange: (state: HoldToQuitState) => void;
  private readonly onConfirmQuit: () => void;

  private state: HoldToQuitState = {
    visible: false,
    phase: 'hidden',
    mode: 'hold',
    holdDurationMs: BASE_HOLD_DURATION_MS,
    startedAt: null,
    sequence: 0,
  };
  private activeTimings: KeyRepeatTimings = resolveMacKeyRepeatTimings();
  private repeatConfirmed = false;
  private lastSource: HoldToQuitTriggerSource | null = null;
  private lastPressAt = 0;
  private holdEndsAt = 0;
  private heartbeatTimer: ReturnType<typeof setTimeout> | null = null;
  private completeTimer: ReturnType<typeof setTimeout> | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(options: HoldToQuitControllerOptions) {
    this.enabled = options.enabled ?? true;
    this.explicitTimings = options.timings;
    this.readMacKeyRepeatDefaults = options.readMacKeyRepeatDefaults;
    this.now = options.now ?? (() => Date.now());
    this.setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => setTimeout(cb, ms));
    this.clearTimeoutFn = options.clearTimeoutFn ?? ((timer) => clearTimeout(timer));
    this.onStateChange = options.onStateChange;
    this.onConfirmQuit = options.onConfirmQuit;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  getState(): HoldToQuitState {
    return { ...this.state };
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.cancel();
    }
  }

  handlePress(input: { source: HoldToQuitTriggerSource; isAutoRepeat?: boolean }): void {
    if (this.disposed || this.state.phase === 'quitting') return;
    if (!this.enabled) {
      this.confirmQuit();
      return;
    }

    const now = this.now();
    const isAutoRepeat = Boolean(input.isAutoRepeat);

    if (this.state.phase === 'hidden' || (!isAutoRepeat && input.source === 'input')) {
      this.activeTimings = this.resolveTimings();
    }

    if (this.activeTimings.mode === 'press-again') {
      if (isAutoRepeat) return;
      if (this.state.phase === 'hint' && now - this.lastPressAt >= this.activeTimings.pressAgainDebounceMs) {
        this.confirmQuit();
        return;
      }
      this.lastSource = input.source;
      this.lastPressAt = now;
      this.enterHint('press-again', this.activeTimings.pressAgainHintMs);
      return;
    }

    if (input.source === 'menu') {
      if (this.state.phase === 'holding') {
        this.recordRepeatHeartbeat(now);
        return;
      }
      if (
        this.state.phase === 'hint' &&
        this.lastSource === 'menu' &&
        now - this.lastPressAt >= this.activeTimings.pressAgainDebounceMs
      ) {
        this.confirmQuit();
        return;
      }
      this.startHold('menu', now, false);
      return;
    }

    if (isAutoRepeat) {
      if (this.state.phase === 'holding') {
        this.recordRepeatHeartbeat(now);
      } else {
        this.startHold('input', now, true);
      }
      return;
    }

    this.startHold('input', now, false);
  }

  handleRelease(): void {
    if (this.disposed || this.state.phase !== 'holding') return;
    this.clearHoldTimers();
    this.repeatConfirmed = false;
    this.enterHint('hold', this.activeTimings.hintDurationMs);
  }

  cancel(): void {
    if (this.disposed || this.state.phase === 'quitting') return;
    this.clearAllTimers();
    this.repeatConfirmed = false;
    this.lastSource = null;
    if (this.state.phase === 'hidden' && !this.state.visible) return;
    this.emitState({
      ...this.state,
      visible: false,
      phase: 'hidden',
      startedAt: null,
    });
  }

  dispose(): void {
    this.disposed = true;
    this.clearAllTimers();
  }

  private resolveTimings(): KeyRepeatTimings {
    const base = resolveMacKeyRepeatTimings(this.readMacKeyRepeatDefaults?.());
    return { ...base, ...this.explicitTimings };
  }

  private startHold(source: HoldToQuitTriggerSource, now: number, repeatAlreadyConfirmed: boolean): void {
    this.clearAllTimers();
    this.lastSource = source;
    this.lastPressAt = now;
    this.repeatConfirmed = repeatAlreadyConfirmed;
    const holdDurationMs = this.activeTimings.holdDurationMs;
    this.holdEndsAt = now + holdDurationMs;

    this.emitState({
      visible: true,
      phase: 'holding',
      mode: 'hold',
      holdDurationMs,
      startedAt: now,
      sequence: this.state.sequence + 1,
    });

    const initialGrace = repeatAlreadyConfirmed
      ? this.activeTimings.repeatGapGraceMs
      : this.activeTimings.initialRepeatGraceMs;

    this.heartbeatTimer = this.setTimeoutFn(() => {
      this.heartbeatTimer = null;
      if (this.disposed || this.state.phase !== 'holding') return;
      const fallbackToPressAgain = this.lastSource === 'menu' && !this.repeatConfirmed;
      this.clearHoldTimers();
      this.repeatConfirmed = false;
      this.enterHint(
        fallbackToPressAgain ? 'press-again' : 'hold',
        fallbackToPressAgain ? this.activeTimings.pressAgainHintMs : this.activeTimings.hintDurationMs,
      );
    }, initialGrace);

    this.completeTimer = this.setTimeoutFn(() => {
      this.completeTimer = null;
      if (this.disposed || this.state.phase !== 'holding') return;
      if (this.repeatConfirmed) {
        this.confirmQuit();
        return;
      }
      this.clearHoldTimers();
      this.enterHint(
        this.lastSource === 'menu' ? 'press-again' : 'hold',
        this.lastSource === 'menu' ? this.activeTimings.pressAgainHintMs : this.activeTimings.hintDurationMs,
      );
    }, holdDurationMs);
  }

  private recordRepeatHeartbeat(now: number): void {
    this.repeatConfirmed = true;
    this.lastPressAt = now;
    if (this.heartbeatTimer) {
      this.clearTimeoutFn(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (now >= this.holdEndsAt) {
      this.confirmQuit();
      return;
    }
    this.heartbeatTimer = this.setTimeoutFn(() => {
      this.heartbeatTimer = null;
      if (this.disposed || this.state.phase !== 'holding') return;
      this.clearHoldTimers();
      this.repeatConfirmed = false;
      this.enterHint('hold', this.activeTimings.hintDurationMs);
    }, this.activeTimings.repeatGapGraceMs);
  }

  private enterHint(mode: HoldToQuitMode, durationMs: number): void {
    this.clearHideTimer();
    this.emitState({
      visible: true,
      phase: 'hint',
      mode,
      holdDurationMs: this.activeTimings.holdDurationMs,
      startedAt: null,
      sequence: this.state.sequence + 1,
    });
    this.hideTimer = this.setTimeoutFn(() => {
      this.hideTimer = null;
      if (this.disposed || this.state.phase !== 'hint') return;
      this.lastSource = null;
      this.emitState({
        ...this.state,
        visible: false,
        phase: 'hidden',
        startedAt: null,
      });
    }, durationMs);
  }

  private confirmQuit(): void {
    if (this.disposed || this.state.phase === 'quitting') return;
    this.clearAllTimers();
    this.repeatConfirmed = false;
    this.emitState({
      ...this.state,
      visible: false,
      phase: 'quitting',
      startedAt: null,
      sequence: this.state.sequence + 1,
    });
    this.onConfirmQuit();
  }

  private clearHoldTimers(): void {
    if (this.heartbeatTimer) {
      this.clearTimeoutFn(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.completeTimer) {
      this.clearTimeoutFn(this.completeTimer);
      this.completeTimer = null;
    }
  }

  private clearHideTimer(): void {
    if (this.hideTimer) {
      this.clearTimeoutFn(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private clearAllTimers(): void {
    this.clearHoldTimers();
    this.clearHideTimer();
  }

  private emitState(next: HoldToQuitState): void {
    this.state = next;
    this.onStateChange({ ...next });
  }
}

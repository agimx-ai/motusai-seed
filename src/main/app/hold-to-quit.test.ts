import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HoldToQuitController,
  isCommandQKeyDown,
  isCommandQReleaseEvent,
  resolveMacKeyRepeatTimings,
  shouldCancelHoldOnInput,
  type HoldToQuitState,
} from './hold-to-quit';

describe('hold-to-quit keyboard matchers', () => {
  it('matches Cmd+Q across case and non-Latin layouts without hijacking AZERTY Cmd+A', () => {
    expect(
      isCommandQKeyDown({
        type: 'keyDown',
        key: 'q',
        code: 'KeyQ',
        meta: true,
        control: false,
        alt: false,
        shift: false,
      }),
    ).toBe(true);
    expect(
      isCommandQKeyDown({
        type: 'keyDown',
        key: 'Q',
        code: 'KeyQ',
        meta: true,
        control: false,
        alt: false,
        shift: false,
      }),
    ).toBe(true);
    expect(
      isCommandQKeyDown({
        type: 'keyDown',
        key: 'Process',
        code: 'KeyQ',
        meta: true,
        control: false,
        alt: false,
        shift: false,
      }),
    ).toBe(true);
    expect(
      isCommandQKeyDown({
        type: 'keyDown',
        key: 'й',
        code: 'KeyQ',
        meta: true,
        control: false,
        alt: false,
        shift: false,
      }),
    ).toBe(true);

    // French AZERTY Cmd+A uses physical KeyQ with logical key 'a' — must NOT trigger quit!
    expect(
      isCommandQKeyDown({
        type: 'keyDown',
        key: 'a',
        code: 'KeyQ',
        meta: true,
        control: false,
        alt: false,
        shift: false,
      }),
    ).toBe(false);

    // Extra modifiers like Cmd+Ctrl+Q (Lock Screen) or Cmd+Shift+Q (Log Out) must NOT match.
    expect(
      isCommandQKeyDown({
        type: 'keyDown',
        key: 'q',
        code: 'KeyQ',
        meta: true,
        control: true,
        alt: false,
        shift: false,
      }),
    ).toBe(false);
    expect(
      isCommandQKeyDown({
        type: 'keyDown',
        key: 'q',
        code: 'KeyQ',
        meta: true,
        control: false,
        alt: false,
        shift: true,
      }),
    ).toBe(false);
  });

  it('recognizes release and competing keydown cancellation events', () => {
    expect(isCommandQReleaseEvent({ type: 'keyUp', key: 'Meta', code: 'MetaLeft', meta: false })).toBe(true);
    expect(isCommandQReleaseEvent({ type: 'keyUp', key: 'q', code: 'KeyQ', meta: true })).toBe(true);
    expect(
      shouldCancelHoldOnInput({
        type: 'keyDown',
        key: 'w',
        code: 'KeyW',
        meta: true,
        control: false,
        alt: false,
        shift: false,
      }),
    ).toBe('cancel');
    expect(
      shouldCancelHoldOnInput({
        type: 'keyDown',
        key: 'Meta',
        code: 'MetaLeft',
        meta: true,
        control: false,
        alt: false,
        shift: false,
      }),
    ).toBeNull();
  });
});

describe('resolveMacKeyRepeatTimings', () => {
  it('computes adaptive hold timings and falls back to press-again when macOS key repeat is off', () => {
    const standard = resolveMacKeyRepeatTimings();
    expect(standard.mode).toBe('hold');
    expect(standard.holdDurationMs).toBe(1000);
    expect(standard.initialRepeatGraceMs).toBeLessThan(standard.holdDurationMs);

    const slow = resolveMacKeyRepeatTimings({ initialKeyRepeatTicks: 68, keyRepeatTicks: 6 });
    expect(slow.mode).toBe('hold');
    expect(slow.initialRepeatGraceMs).toBeGreaterThan(1020);
    expect(slow.holdDurationMs).toBeGreaterThan(slow.initialRepeatGraceMs);

    const disabled = resolveMacKeyRepeatTimings({ initialKeyRepeatTicks: 35, keyRepeatTicks: 300000 });
    expect(disabled.mode).toBe('press-again');
  });
});

describe('HoldToQuitController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T06:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows hint on short tap + release and auto-hides without quitting', () => {
    const states: HoldToQuitState[] = [];
    const onConfirmQuit = vi.fn();
    const controller = new HoldToQuitController({
      onStateChange: (state) => states.push(state),
      onConfirmQuit,
    });

    controller.handlePress({ source: 'input', isAutoRepeat: false });
    expect(controller.getState().phase).toBe('holding');
    expect(controller.getState().visible).toBe(true);

    vi.advanceTimersByTime(80);
    controller.handleRelease();
    expect(controller.getState().phase).toBe('hint');
    expect(controller.getState().visible).toBe(true);
    expect(onConfirmQuit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1200);
    expect(controller.getState().phase).toBe('hidden');
    expect(controller.getState().visible).toBe(false);
    expect(onConfirmQuit).not.toHaveBeenCalled();
    expect(states.map((item) => item.phase)).toEqual(['holding', 'hint', 'hidden']);
  });

  it('never quits when Q is released early while Cmd stays held (macOS swallowed keyUp)', () => {
    const onConfirmQuit = vi.fn();
    const controller = new HoldToQuitController({
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handlePress({ source: 'input', isAutoRepeat: false });
    vi.advanceTimersByTime(720);
    expect(controller.getState().phase).toBe('hint');

    vi.advanceTimersByTime(2000);
    expect(controller.getState().phase).toBe('hidden');
    expect(onConfirmQuit).not.toHaveBeenCalled();
  });

  it('quits cleanly once Cmd+Q is continuously held with repeat heartbeats for holdDurationMs', () => {
    const onConfirmQuit = vi.fn();
    const controller = new HoldToQuitController({
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handlePress({ source: 'input', isAutoRepeat: false });
    vi.advanceTimersByTime(375);
    controller.handlePress({ source: 'input', isAutoRepeat: true });
    for (let i = 0; i < 6; i += 1) {
      vi.advanceTimersByTime(90);
      controller.handlePress({ source: 'input', isAutoRepeat: true });
    }
    expect(onConfirmQuit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(100);
    expect(onConfirmQuit).toHaveBeenCalledTimes(1);
    expect(controller.getState().phase).toBe('quitting');
  });

  it('cancels quit if user stops holding mid-way after initial repeats started', () => {
    const onConfirmQuit = vi.fn();
    const controller = new HoldToQuitController({
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handlePress({ source: 'input', isAutoRepeat: false });
    vi.advanceTimersByTime(375);
    controller.handlePress({ source: 'input', isAutoRepeat: true });
    vi.advanceTimersByTime(90);
    controller.handlePress({ source: 'input', isAutoRepeat: true });

    // User stops holding Q while keeping Cmd held at t=465ms; repeat watchdog fires before 1000ms.
    vi.advanceTimersByTime(300);
    expect(controller.getState().phase).toBe('hint');
    vi.advanceTimersByTime(2000);
    expect(onConfirmQuit).not.toHaveBeenCalled();
  });

  it('does not quit on rapid double-tap in focused window hold mode', () => {
    const onConfirmQuit = vi.fn();
    const controller = new HoldToQuitController({
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handlePress({ source: 'input', isAutoRepeat: false });
    vi.advanceTimersByTime(80);
    controller.handleRelease();
    expect(controller.getState().phase).toBe('hint');

    vi.advanceTimersByTime(200);
    controller.handlePress({ source: 'input', isAutoRepeat: false });
    vi.advanceTimersByTime(80);
    controller.handleRelease();
    expect(onConfirmQuit).not.toHaveBeenCalled();
  });

  it('falls back to press-again when macOS key repeat is disabled', () => {
    const onConfirmQuit = vi.fn();
    const controller = new HoldToQuitController({
      readMacKeyRepeatDefaults: () => ({ keyRepeatTicks: 300000 }),
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handlePress({ source: 'input', isAutoRepeat: false });
    expect(controller.getState().phase).toBe('hint');
    expect(controller.getState().mode).toBe('press-again');
    expect(onConfirmQuit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(250);
    controller.handlePress({ source: 'input', isAutoRepeat: false });
    expect(onConfirmQuit).toHaveBeenCalledTimes(1);
  });

  it('supports menu-bar fallback press-again when no window is focused and menu repeats do not arrive', () => {
    const onConfirmQuit = vi.fn();
    const controller = new HoldToQuitController({
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handlePress({ source: 'menu', isAutoRepeat: false });
    vi.advanceTimersByTime(720);
    expect(controller.getState().phase).toBe('hint');
    expect(controller.getState().mode).toBe('press-again');

    vi.advanceTimersByTime(200);
    controller.handlePress({ source: 'menu', isAutoRepeat: false });
    expect(onConfirmQuit).toHaveBeenCalledTimes(1);
  });

  it('quits immediately when disabled', () => {
    const onConfirmQuit = vi.fn();
    const controller = new HoldToQuitController({
      enabled: false,
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handlePress({ source: 'input', isAutoRepeat: false });
    expect(onConfirmQuit).toHaveBeenCalledTimes(1);
  });
});

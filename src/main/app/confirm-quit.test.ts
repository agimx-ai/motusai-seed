import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConfirmQuitController,
  DEFAULT_CONFIRM_QUIT_WINDOW_MS,
  isCommandQKeyDown,
  isEscapeKeyDown,
  type ConfirmQuitState,
} from './confirm-quit';

describe('confirm-quit keyboard matchers', () => {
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

  it('recognizes Escape keydown for dismissing the confirmation HUD', () => {
    expect(isEscapeKeyDown({ type: 'keyDown', key: 'Escape', code: 'Escape' })).toBe(true);
    expect(isEscapeKeyDown({ type: 'keyUp', key: 'Escape', code: 'Escape' })).toBe(false);
  });
});

describe('ConfirmQuitController', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-23T06:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('arms on first Cmd+Q and auto-hides after window expires without quitting', () => {
    const states: ConfirmQuitState[] = [];
    const onConfirmQuit = vi.fn();
    const controller = new ConfirmQuitController({
      onStateChange: (state) => states.push(state),
      onConfirmQuit,
    });

    controller.handleCommandQ();
    expect(controller.getState().phase).toBe('armed');
    expect(controller.getState().visible).toBe(true);
    expect(onConfirmQuit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(DEFAULT_CONFIRM_QUIT_WINDOW_MS);
    expect(controller.getState().phase).toBe('hidden');
    expect(controller.getState().visible).toBe(false);
    expect(onConfirmQuit).not.toHaveBeenCalled();
    expect(states.map((item) => item.phase)).toEqual(['armed', 'hidden']);
  });

  it('quits on second Cmd+Q within confirmation window', () => {
    const onConfirmQuit = vi.fn();
    const controller = new ConfirmQuitController({
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handleCommandQ();
    vi.advanceTimersByTime(350);
    controller.handleCommandQ();
    expect(onConfirmQuit).toHaveBeenCalledTimes(1);
    expect(controller.getState().phase).toBe('quitting');
    expect(controller.getState().visible).toBe(false);
  });

  it('ignores auto-repeat events and hardware bounce inside debounce window', () => {
    const onConfirmQuit = vi.fn();
    const controller = new ConfirmQuitController({
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handleCommandQ({ isAutoRepeat: false });
    vi.advanceTimersByTime(50);
    controller.handleCommandQ({ isAutoRepeat: false }); // bounce < 100ms
    vi.advanceTimersByTime(300);
    controller.handleCommandQ({ isAutoRepeat: true }); // held auto-repeat must NOT confirm quit
    expect(onConfirmQuit).not.toHaveBeenCalled();
    expect(controller.getState().phase).toBe('armed');
  });

  it('cancels cleanly before second press and requires two presses again next time', () => {
    const onConfirmQuit = vi.fn();
    const controller = new ConfirmQuitController({
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handleCommandQ();
    controller.cancel();
    expect(controller.getState().phase).toBe('hidden');

    vi.advanceTimersByTime(200);
    controller.handleCommandQ();
    expect(controller.getState().phase).toBe('armed');
    expect(onConfirmQuit).not.toHaveBeenCalled();
  });

  it('ignores trailing Cmd+Q presses once quit has been confirmed', () => {
    const states: ConfirmQuitState[] = [];
    const onConfirmQuit = vi.fn();
    const controller = new ConfirmQuitController({
      onStateChange: (state) => states.push(state),
      onConfirmQuit,
    });

    controller.handleCommandQ();
    vi.advanceTimersByTime(200);
    controller.handleCommandQ();
    expect(onConfirmQuit).toHaveBeenCalledTimes(1);
    const countAfterQuit = states.length;

    vi.advanceTimersByTime(200);
    controller.handleCommandQ();
    controller.cancel();
    expect(onConfirmQuit).toHaveBeenCalledTimes(1);
    expect(states).toHaveLength(countAfterQuit);
  });

  it('quits immediately when disabled', () => {
    const onConfirmQuit = vi.fn();
    const controller = new ConfirmQuitController({
      enabled: false,
      onStateChange: () => undefined,
      onConfirmQuit,
    });

    controller.handleCommandQ();
    expect(onConfirmQuit).toHaveBeenCalledTimes(1);
  });
});

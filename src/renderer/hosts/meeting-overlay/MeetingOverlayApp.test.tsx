// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resolveMeetingOverlayVisualState,
  type MeetingOverlayState,
} from '../../../shared/meeting';
import { formatOverlayDuration, MeetingOverlayApp } from './MeetingOverlayApp';

function baseOverlayState(patch?: Partial<MeetingOverlayState>): MeetingOverlayState {
  return {
    visible: true,
    mode: 'pill',
    dockSide: 'right',
    theme: 'light',
    locale: 'zh-CN',
    meetingId: 'm-1',
    title: '周会',
    status: 'recording',
    transcriptionState: 'active',
    source: 'mixed',
    durationMs: 12_000,
    audioLevel: 0.3,
    readyPrompt: false,
    ...patch,
  };
}

afterEach(() => {
  cleanup();
  delete (window as unknown as { meetingOverlay?: unknown }).meetingOverlay;
});

describe('resolveMeetingOverlayVisualState', () => {
  it('maps live status and transcriptionState to the four visual states', () => {
    expect(resolveMeetingOverlayVisualState('recording', 'active')).toBe('recording');
    expect(resolveMeetingOverlayVisualState('recording', 'connecting')).toBe('recording');
    expect(resolveMeetingOverlayVisualState('recording', 'reconnecting')).toBe('reconnecting');
    expect(resolveMeetingOverlayVisualState('recording', 'unavailable')).toBe('disconnected');
    expect(resolveMeetingOverlayVisualState('paused', 'idle')).toBe('paused');
    expect(resolveMeetingOverlayVisualState('paused', 'unavailable')).toBe('paused');
  });

  it('formats overlay recording durations cleanly for sub-hour and multi-hour sessions', () => {
    expect(formatOverlayDuration(0)).toBe('00:00');
    expect(formatOverlayDuration(-1000)).toBe('00:00');
    expect(formatOverlayDuration(12_900)).toBe('00:12');
    expect(formatOverlayDuration(332_000)).toBe('05:32');
    expect(formatOverlayDuration(3_600_000)).toBe('1:00:00');
    expect(formatOverlayDuration(3_932_000)).toBe('1:05:32');
  });
});

describe('MeetingOverlayApp 4-state indicator', () => {
  it('reactively transitions across active, reconnecting, disconnected, and paused states in zh-CN and en-US', async () => {
    let listener: ((state: MeetingOverlayState) => void) | null = null;
    const initial = baseOverlayState();

    (window as unknown as { meetingOverlay: unknown }).meetingOverlay = {
      getState: vi.fn(async () => initial),
      subscribe: vi.fn((cb: (state: MeetingOverlayState) => void) => {
        listener = cb;
        return () => {
          listener = null;
        };
      }),
      subscribeAudioLevel: vi.fn(() => () => undefined),
      startReady: vi.fn(async () => undefined),
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      setMode: vi.fn(async () => initial),
      openMain: vi.fn(async () => undefined),
      dismissReady: vi.fn(async () => undefined),
    };

    const { container } = render(<MeetingOverlayApp />);

    await screen.findByText('面聊中');
    expect(screen.getByText('00:12')).toBeTruthy();
    expect(container.querySelector('[data-visual-state]')?.getAttribute('data-visual-state')).toBe('recording');

    act(() => {
      listener?.(baseOverlayState({ durationMs: 3_932_000, transcriptionState: 'reconnecting' }));
    });
    expect(screen.getByText('重连中')).toBeTruthy();
    expect(screen.getByText('1:05:32')).toBeTruthy();
    expect(container.querySelector('[data-visual-state]')?.getAttribute('data-visual-state')).toBe('reconnecting');

    act(() => {
      listener?.(baseOverlayState({ transcriptionState: 'unavailable' }));
    });
    expect(screen.getByText('已断开')).toBeTruthy();
    expect(container.querySelector('[data-visual-state]')?.getAttribute('data-visual-state')).toBe('disconnected');

    act(() => {
      listener?.(baseOverlayState({ status: 'paused', transcriptionState: 'idle' }));
    });
    expect(screen.getByText('已暂停')).toBeTruthy();
    expect(container.querySelector('[data-visual-state]')?.getAttribute('data-visual-state')).toBe('paused');

    act(() => {
      listener?.(baseOverlayState({ locale: 'en-US', transcriptionState: 'reconnecting' }));
    });
    expect(screen.getByText('Retrying')).toBeTruthy();

    act(() => {
      listener?.(baseOverlayState({ locale: 'en-US', transcriptionState: 'unavailable' }));
    });
    expect(screen.getByText('Offline')).toBeTruthy();
  });

  it('drags from anywhere including buttons when pointer moves past threshold and suppresses accidental button clicks', async () => {
    const pause = vi.fn(async () => undefined);
    const startDrag = vi.fn();
    const moveDrag = vi.fn();
    const endDrag = vi.fn();
    const initial = baseOverlayState();

    (window as unknown as { meetingOverlay: unknown }).meetingOverlay = {
      getState: vi.fn(async () => initial),
      subscribe: vi.fn(() => () => undefined),
      subscribeAudioLevel: vi.fn(() => () => undefined),
      startReady: vi.fn(async () => undefined),
      pause,
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      setMode: vi.fn(async () => initial),
      openMain: vi.fn(async () => undefined),
      dismissReady: vi.fn(async () => undefined),
      startDrag,
      moveDrag,
      endDrag,
    };

    render(<MeetingOverlayApp />);
    const pauseBtn = await screen.findByRole('button', { name: '暂停' });

    // Start pointer on Pause button and drag 24px left -> should drag, NOT pause
    fireEvent.pointerDown(pauseBtn, { button: 0, pointerId: 1, screenX: 1200, screenY: 80 });
    fireEvent.pointerMove(window, { pointerId: 1, screenX: 1190, screenY: 84 });
    fireEvent.pointerMove(window, { pointerId: 1, screenX: 1176, screenY: 92 });
    fireEvent.pointerUp(window, { pointerId: 1, screenX: 1176, screenY: 92 });
    fireEvent.click(pauseBtn);

    expect(startDrag).toHaveBeenCalledTimes(1);
    expect(startDrag).toHaveBeenCalledWith(-10, 4);
    expect(moveDrag).toHaveBeenCalledTimes(1);
    expect(endDrag).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();

    // Short click (< 4px jitter) on Pause button -> should NOT drag, SHOULD pause
    fireEvent.pointerDown(pauseBtn, { button: 0, pointerId: 2, screenX: 1176, screenY: 92 });
    fireEvent.pointerMove(window, { pointerId: 2, screenX: 1177, screenY: 93 });
    fireEvent.pointerUp(window, { pointerId: 2, screenX: 1177, screenY: 93 });
    fireEvent.click(pauseBtn);

    expect(startDrag).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('supports dragging the ready-prompt capsule without triggering startReady', async () => {
    const startReady = vi.fn(async () => undefined);
    const startDrag = vi.fn();
    const endDrag = vi.fn();
    const initial = baseOverlayState({ status: 'idle', readyPrompt: true });

    (window as unknown as { meetingOverlay: unknown }).meetingOverlay = {
      getState: vi.fn(async () => initial),
      subscribe: vi.fn(() => () => undefined),
      subscribeAudioLevel: vi.fn(() => () => undefined),
      startReady,
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      setMode: vi.fn(async () => initial),
      openMain: vi.fn(async () => undefined),
      dismissReady: vi.fn(async () => undefined),
      startDrag,
      moveDrag: vi.fn(),
      endDrag,
    };

    render(<MeetingOverlayApp />);
    const startBtn = await screen.findByRole('button', { name: '开始面聊' });

    fireEvent.pointerDown(startBtn, { button: 0, pointerId: 3, screenX: 1000, screenY: 100 });
    fireEvent.pointerMove(window, { pointerId: 3, screenX: 980, screenY: 120 });
    fireEvent.pointerUp(window, { pointerId: 3, screenX: 980, screenY: 120 });
    fireEvent.click(startBtn);

    expect(startDrag).toHaveBeenCalledWith(-20, 20);
    expect(endDrag).toHaveBeenCalledTimes(1);
    expect(startReady).not.toHaveBeenCalled();
  });

  it('keeps active drag alive if Windows drops pointer capture while primary mouse button is still pressed', async () => {
    const startDrag = vi.fn();
    const moveDrag = vi.fn();
    const endDrag = vi.fn();
    const initial = baseOverlayState();

    (window as unknown as { meetingOverlay: unknown }).meetingOverlay = {
      getState: vi.fn(async () => initial),
      subscribe: vi.fn(() => () => undefined),
      subscribeAudioLevel: vi.fn(() => () => undefined),
      startReady: vi.fn(async () => undefined),
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      setMode: vi.fn(async () => initial),
      openMain: vi.fn(async () => undefined),
      dismissReady: vi.fn(async () => undefined),
      startDrag,
      moveDrag,
      endDrag,
    };

    const { container } = render(<MeetingOverlayApp />);
    await screen.findByText('面聊中');
    const capsule = container.querySelector('[data-visual-state]') as HTMLElement;

    fireEvent.pointerDown(capsule, { button: 0, buttons: 1, pointerId: 9, pointerType: 'mouse', screenX: 900, screenY: 120 });
    fireEvent.pointerMove(window, { buttons: 1, pointerId: 9, pointerType: 'mouse', screenX: 880, screenY: 130 });
    expect(startDrag).toHaveBeenCalledTimes(1);

    // Simulate Win32 SetWindowPos dropping pointer capture mid-drag while left mouse button stays down
    fireEvent.lostPointerCapture(capsule, { buttons: 1, pointerId: 9, pointerType: 'mouse' });
    expect(endDrag).not.toHaveBeenCalled();

    // Drag continues until pointerup
    fireEvent.pointerMove(window, { buttons: 1, pointerId: 9, pointerType: 'mouse', screenX: 840, screenY: 160 });
    expect(moveDrag).toHaveBeenCalledTimes(1);

    fireEvent.pointerUp(window, { buttons: 0, pointerId: 9, pointerType: 'mouse', screenX: 840, screenY: 160 });
    expect(endDrag).toHaveBeenCalledTimes(1);
  });

  it('hides overlay content with CSS opacity-0 when state.visible is false', async () => {
    const initial = baseOverlayState({ visible: false });
    (window as unknown as { meetingOverlay: unknown }).meetingOverlay = {
      getState: vi.fn(async () => initial),
      subscribe: vi.fn(() => () => undefined),
      subscribeAudioLevel: vi.fn(() => () => undefined),
      startReady: vi.fn(async () => undefined),
      pause: vi.fn(async () => undefined),
      resume: vi.fn(async () => undefined),
      stop: vi.fn(async () => undefined),
      setMode: vi.fn(async () => initial),
      openMain: vi.fn(async () => undefined),
      dismissReady: vi.fn(async () => undefined),
    };

    const { container } = render(<MeetingOverlayApp />);
    await screen.findByText('面聊中');
    expect(container.firstElementChild?.className).toContain('opacity-0');
    expect(container.firstElementChild?.className).toContain('pointer-events-none');
  });
});

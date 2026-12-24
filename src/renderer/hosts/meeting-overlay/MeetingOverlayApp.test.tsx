// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resolveMeetingOverlayVisualState,
  type MeetingOverlayState,
} from '../../../shared/meeting';
import { MeetingOverlayApp } from './MeetingOverlayApp';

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
    expect(container.querySelector('[data-visual-state]')?.getAttribute('data-visual-state')).toBe('recording');

    act(() => {
      listener?.(baseOverlayState({ transcriptionState: 'reconnecting' }));
    });
    expect(screen.getByText('重连中')).toBeTruthy();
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
});

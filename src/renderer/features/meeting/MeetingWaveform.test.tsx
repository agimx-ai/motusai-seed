// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MeetingWaveformPlayer } from './MeetingWaveform';
import { getSpeakerColorSpec, MEETING_WAVEFORM_NEUTRAL } from './meeting-speaker-palette';

type RecordedGradient = {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  stops: Array<{ offset: number; color: string }>;
  addColorStop: (offset: number, color: string) => void;
};

const wsMocks = vi.hoisted(() => {
  const listeners = new Map<string, Array<(...args: any[]) => void>>();
  let latestCreateOptions: Record<string, any> | null = null;
  let createCount = 0;
  let currentWidth = 200;

  const setOptions = vi.fn();
  const destroy = vi.fn();
  const loadBlob = vi.fn(() => Promise.resolve());
  const setPlaybackRate = vi.fn();
  const renderProgress = vi.fn();

  const create = vi.fn((options: Record<string, any>) => {
    createCount += 1;
    latestCreateOptions = options;
    listeners.clear();
    return {
      on: (event: string, cb: (...args: any[]) => void) => {
        const list = listeners.get(event) ?? [];
        list.push(cb);
        listeners.set(event, list);
        return () => undefined;
      },
      loadBlob,
      setOptions,
      setPlaybackRate,
      getRenderer: () => ({
        getWidth: () => currentWidth,
        renderProgress,
      }),
      isPlaying: () => false,
      play: vi.fn(() => Promise.resolve()),
      pause: vi.fn(),
      playPause: vi.fn(() => Promise.resolve()),
      seekTo: vi.fn(),
      setTime: vi.fn(),
      destroy,
    };
  });

  return {
    create,
    setOptions,
    destroy,
    loadBlob,
    emit: (event: string, ...args: any[]) => {
      for (const cb of listeners.get(event) ?? []) {
        cb(...args);
      }
    },
    getLatestCreateOptions: () => latestCreateOptions,
    getCreateCount: () => createCount,
    setWidth: (w: number) => {
      currentWidth = w;
    },
    reset: () => {
      listeners.clear();
      latestCreateOptions = null;
      createCount = 0;
      currentWidth = 200;
      create.mockClear();
      setOptions.mockClear();
      destroy.mockClear();
      loadBlob.mockClear();
      setPlaybackRate.mockClear();
      renderProgress.mockClear();
    },
  };
});

vi.mock('wavesurfer.js', () => ({
  default: {
    create: wsMocks.create,
  },
}));

const SAMPLE_AUDIO_DATA_URL = 'data:audio/wav;base64,UklGRg==';

describe('MeetingWaveformPlayer speaker-colored waveform', () => {
  const originalGetContext = HTMLCanvasElement.prototype.getContext;
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    wsMocks.reset();
    document.documentElement.classList.remove('dark');
    delete document.documentElement.dataset.theme;

    globalThis.ResizeObserver = class MockResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as typeof ResizeObserver;

    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      createLinearGradient: (x0: number, y0: number, x1: number, y1: number) => {
        const stops: Array<{ offset: number; color: string }> = [];
        const grad: RecordedGradient = {
          x0,
          y0,
          x1,
          y1,
          stops,
          addColorStop(offset: number, color: string) {
            stops.push({ offset, color });
          },
        };
        return grad as unknown as CanvasGradient;
      },
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  });

  afterEach(() => {
    cleanup();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    globalThis.ResizeObserver = originalResizeObserver;
  });

  it('builds speaker-colored gradients on decode/ready and updates in place on speaker change and dark mode', async () => {
    const segments = [
      { speaker_index: 1, speaker_name: '说话人 1', start_ms: 0, end_ms: 40_000 },
      { speaker_index: 2, speaker_name: 'Yeuolir', start_ms: 60_000, end_ms: 100_000 },
    ];

    const { rerender } = render(
      <MeetingWaveformPlayer
        audioUrl={SAMPLE_AUDIO_DATA_URL}
        durationMs={100_000}
        segments={segments}
      />,
    );

    act(() => {
      wsMocks.emit('decode', 100);
      wsMocks.emit('ready', 100);
    });

    expect(wsMocks.setOptions).toHaveBeenCalled();
    const lightCall = wsMocks.setOptions.mock.calls.at(-1)?.[0] as {
      waveColor: RecordedGradient;
      progressColor: RecordedGradient;
    };
    const blue = getSpeakerColorSpec(1);
    const teal = getSpeakerColorSpec(2);

    expect(lightCall.waveColor.stops.map((s) => s.color)).toContain(blue.waveLight);
    expect(lightCall.waveColor.stops.map((s) => s.color)).toContain(MEETING_WAVEFORM_NEUTRAL.silenceLight.wave);
    expect(lightCall.waveColor.stops.map((s) => s.color)).toContain(teal.waveLight);

    expect(lightCall.progressColor.stops.map((s) => s.color)).toContain(blue.progressLight);
    expect(lightCall.progressColor.stops.map((s) => s.color)).toContain(
      MEETING_WAVEFORM_NEUTRAL.silenceLight.progress,
    );
    expect(lightCall.progressColor.stops.map((s) => s.color)).toContain(teal.progressLight);

    // Reassign second segment to speaker 3 without destroying/recreating WaveSurfer.
    wsMocks.setOptions.mockClear();
    rerender(
      <MeetingWaveformPlayer
        audioUrl={SAMPLE_AUDIO_DATA_URL}
        durationMs={100_000}
        segments={[
          segments[0]!,
          { speaker_index: 3, speaker_name: 'Alice', start_ms: 60_000, end_ms: 100_000 },
        ]}
      />,
    );

    expect(wsMocks.getCreateCount()).toBe(1);
    expect(wsMocks.destroy).not.toHaveBeenCalled();
    expect(wsMocks.setOptions).toHaveBeenCalledTimes(1);
    const violet = getSpeakerColorSpec(3);
    const updatedCall = wsMocks.setOptions.mock.calls[0]?.[0] as {
      waveColor: RecordedGradient;
      progressColor: RecordedGradient;
    };
    expect(updatedCall.waveColor.stops.map((s) => s.color)).toContain(violet.waveLight);
    expect(updatedCall.progressColor.stops.map((s) => s.color)).toContain(violet.progressLight);

    // Toggle dark mode -> MutationObserver updates gradients to dark palette.
    wsMocks.setOptions.mockClear();
    await act(async () => {
      document.documentElement.classList.add('dark');
      await Promise.resolve();
    });

    expect(wsMocks.setOptions).toHaveBeenCalledTimes(1);
    const darkCall = wsMocks.setOptions.mock.calls[0]?.[0] as {
      waveColor: RecordedGradient;
      progressColor: RecordedGradient;
    };
    expect(darkCall.waveColor.stops.map((s) => s.color)).toContain(blue.waveDark);
    expect(darkCall.progressColor.stops.map((s) => s.color)).toContain(blue.progressDark);
    expect(darkCall.waveColor.stops.map((s) => s.color)).toContain(violet.waveDark);
    expect(darkCall.progressColor.stops.map((s) => s.color)).toContain(violet.progressDark);
  });

  it('shows speaker badge in hover tooltip over speech and clock-only over silence', () => {
    const segments = [
      { speaker_index: 1, speaker_name: '说话人 1', start_ms: 0, end_ms: 30_000 },
      { speaker_index: 2, speaker_name: 'Yeuolir', start_ms: 60_000, end_ms: 100_000 },
    ];

    render(
      <MeetingWaveformPlayer
        audioUrl={SAMPLE_AUDIO_DATA_URL}
        durationMs={100_000}
        segments={segments}
      />,
    );

    act(() => {
      wsMocks.emit('ready', 100);
    });

    const slider = screen.getByRole('slider', { name: 'Audio playback position' });
    vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 36,
      right: 200,
      bottom: 36,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    // Hover at 20% -> 20s -> 说话人 1
    fireEvent.pointerMove(slider, { clientX: 40 });
    expect(screen.getByText('说话人 1')).toBeTruthy();
    expect(screen.getByText('00:20')).toBeTruthy();

    // Hover at 45% -> 45s -> silence gap
    fireEvent.pointerMove(slider, { clientX: 90 });
    expect(screen.queryByText('说话人 1')).toBeNull();
    expect(screen.queryByText('Yeuolir')).toBeNull();
    expect(screen.getByText('00:45')).toBeTruthy();

    // Hover at 75% -> 75s -> Yeuolir
    fireEvent.pointerMove(slider, { clientX: 150 });
    expect(screen.getByText('Yeuolir')).toBeTruthy();
    expect(screen.getByText('01:15')).toBeTruthy();
  });

  it('falls back to plain monochrome colors when no speaker segments are provided', () => {
    render(
      <MeetingWaveformPlayer
        audioUrl={SAMPLE_AUDIO_DATA_URL}
        durationMs={60_000}
        segments={[]}
      />,
    );

    const opts = wsMocks.getLatestCreateOptions();
    expect(opts?.waveColor).toBe(MEETING_WAVEFORM_NEUTRAL.monochromeLight.wave);
    expect(opts?.progressColor).toBe(MEETING_WAVEFORM_NEUTRAL.monochromeLight.progress);
  });
});

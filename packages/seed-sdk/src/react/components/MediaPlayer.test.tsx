// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MediaPlayer,
  MediaPlayerAudio,
  MediaPlayerControls,
  MediaPlayerControlsOverlay,
  MediaPlayerError,
  MediaPlayerFullscreen,
  MediaPlayerLoading,
  MediaPlayerPlay,
  MediaPlayerPlaybackSpeed,
  MediaPlayerSeek,
  MediaPlayerSeekBackward,
  MediaPlayerSeekForward,
  MediaPlayerTime,
  MediaPlayerVideo,
  MediaPlayerVolume,
} from './MediaPlayer';

afterEach(() => {
  cleanup();
});

function ensureJsdomMediaTracks() {
  for (const prop of ['textTracks', 'audioTracks', 'videoRenditions', 'remote'] as const) {
    const sample = document.createElement('video') as unknown as Record<string, { addEventListener?: unknown } | undefined>;
    const existing = sample[prop];
    if (existing && typeof existing.addEventListener !== 'function') {
      const cache = new WeakMap<object, EventTarget & { length: number }>();
      Object.defineProperty(HTMLMediaElement.prototype, prop, {
        configurable: true,
        get() {
          let list = cache.get(this);
          if (!list) {
            list = Object.assign(new EventTarget(), {
              length: 0,
              [Symbol.iterator]: function* () {},
            });
            cache.set(this, list);
          }
          return list;
        },
      });
    }
  }
}

describe('MediaPlayer', () => {
  it('renders video player without native controls and manages speed menu interactions', async () => {
    ensureJsdomMediaTracks();
    render(
      <MediaPlayer>
        <MediaPlayerVideo src="https://example.test/demo.mp4" aria-label="Demo video" />
        <MediaPlayerLoading />
        <MediaPlayerError />
        <MediaPlayerControlsOverlay />
        <MediaPlayerControls>
          <MediaPlayerSeek />
          <div className="seed-media-player-controls-row">
            <MediaPlayerPlay />
            <MediaPlayerSeekBackward />
            <MediaPlayerSeekForward />
            <MediaPlayerVolume />
            <MediaPlayerTime />
            <MediaPlayerPlaybackSpeed />
            <MediaPlayerFullscreen />
          </div>
        </MediaPlayerControls>
      </MediaPlayer>,
    );

    const player = document.querySelector('[data-slot="media-player"]');
    const video = document.querySelector<HTMLVideoElement>('video');
    expect(player).toBeTruthy();
    expect(video).toBeTruthy();
    expect(video?.hasAttribute('controls')).toBe(false);
    expect(video?.getAttribute('preload')).toBe('metadata');
    expect(screen.getAllByRole('button', { name: 'Play' })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Seek backward' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Seek forward' })).toBeTruthy();
    expect(screen.getByRole('slider', { name: 'Seek' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Fullscreen' })).toBeTruthy();

    // Loading spinner must not stay stuck while paused before playback starts
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector('[data-slot="media-player-loading"]')).toBeNull();

    // Open speed menu and select 1.5x
    const speedButton = screen.getByRole('button', { name: 'Playback speed' });
    fireEvent.click(speedButton);
    const option15 = screen.getByRole('menuitemradio', { name: '1.5x' });
    fireEvent.click(option15);
    expect(screen.queryByRole('menu')).toBeNull();
    await waitFor(() => {
      expect(video?.playbackRate).toBe(1.5);
    });

    // Escape closes speed menu
    fireEvent.click(speedButton);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('renders audio mode with theme-adaptive data-audio attribute', () => {
    render(
      <MediaPlayer>
        <MediaPlayerAudio src="https://example.test/sample.mp3" aria-label="Sample audio" />
        <MediaPlayerControls>
          <MediaPlayerSeek withTime />
          <MediaPlayerPlay />
          <MediaPlayerVolume />
        </MediaPlayerControls>
      </MediaPlayer>,
    );
    const player = document.querySelector('[data-slot="media-player"]');
    expect(player?.getAttribute('data-audio')).toBe('true');
    expect(document.querySelector('audio')?.hasAttribute('controls')).toBe(false);
  });

  it('shows MediaPlayerError on error and reloads on retry', () => {
    const loadSpy = vi.fn();
    render(
      <MediaPlayer>
        <MediaPlayerVideo src="https://example.test/broken.mp4" />
        <MediaPlayerError />
      </MediaPlayer>,
    );
    const video = document.querySelector<HTMLVideoElement>('video')!;
    video.load = loadSpy;
    fireEvent.error(video);
    expect(screen.getByRole('alert')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(loadSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('toggles fullscreen properly inside a plain div ShadowRoot', async () => {
    ensureJsdomMediaTracks();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const mount = document.createElement('div');
    shadow.appendChild(mount);

    let docFs: Element | null = null;
    let shadowFs: Element | null = null;
    const origDocFs = Object.getOwnPropertyDescriptor(Document.prototype, 'fullscreenElement');
    const origExitFs = Object.getOwnPropertyDescriptor(document, 'exitFullscreen');

    Object.defineProperty(document, 'fullscreenElement', {
      configurable: true,
      get: () => docFs,
    });
    Object.defineProperty(shadow, 'fullscreenElement', {
      configurable: true,
      get: () => shadowFs,
    });

    const exitFullscreen = vi.fn(() => {
      docFs = null;
      shadowFs = null;
      shadow.dispatchEvent(new Event('fullscreenchange'));
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      value: exitFullscreen,
    });

    const reactRoot = createRoot(mount);
    try {
      await act(async () => {
        reactRoot.render(
          <MediaPlayer>
            <MediaPlayerVideo src="https://example.test/demo.mp4" />
            <MediaPlayerControls>
              <MediaPlayerFullscreen />
            </MediaPlayerControls>
          </MediaPlayer>,
        );
      });

      const player = shadow.querySelector<HTMLDivElement>('[data-slot="media-player"]')!;
      const fsButton = shadow.querySelector<HTMLButtonElement>('[data-slot="media-player-fullscreen"]')!;
      expect(player).toBeTruthy();
      expect(fsButton.getAttribute('aria-label')).toBe('Fullscreen');

      const requestFullscreen = vi.fn(() => {
        docFs = host;
        shadowFs = player;
        shadow.dispatchEvent(new Event('fullscreenchange'));
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
      });
      Object.defineProperty(player, 'requestFullscreen', {
        configurable: true,
        value: requestFullscreen,
      });

      await act(async () => {
        fsButton.click();
      });

      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      expect(player.getAttribute('data-fullscreen')).toBe('true');
      expect(fsButton.getAttribute('aria-label')).toBe('Exit fullscreen');

      await act(async () => {
        fsButton.click();
      });

      expect(exitFullscreen).toHaveBeenCalledTimes(1);
      expect(player.getAttribute('data-fullscreen')).toBeNull();
      expect(fsButton.getAttribute('aria-label')).toBe('Fullscreen');
    } finally {
      await act(async () => {
        reactRoot.unmount();
      });
      host.remove();
      if (origDocFs) Object.defineProperty(document, 'fullscreenElement', origDocFs);
      else delete (document as unknown as Record<string, unknown>).fullscreenElement;
      if (origExitFs) Object.defineProperty(document, 'exitFullscreen', origExitFs);
      else delete (document as unknown as Record<string, unknown>).exitFullscreen;
    }
  });

  it('defers video src and keeps preload="none" until IntersectionObserver triggers when lazy is enabled', async () => {
    ensureJsdomMediaTracks();
    let ioCallback: IntersectionObserverCallback | undefined;
    const observe = vi.fn();
    const disconnect = vi.fn();
    class MockIntersectionObserver {
      constructor(callback: IntersectionObserverCallback) {
        ioCallback = callback;
      }
      observe(target: Element) {
        observe(target);
      }
      unobserve() {}
      disconnect() {
        disconnect();
      }
      takeRecords() {
        return [];
      }
    }
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
    try {
      render(
        <MediaPlayer>
          <MediaPlayerVideo src="https://example.test/lazy-demo.mp4" lazy />
          <MediaPlayerControls>
            <MediaPlayerPlay />
          </MediaPlayerControls>
        </MediaPlayer>,
      );

      const video = document.querySelector<HTMLVideoElement>('video')!;
      expect(observe).toHaveBeenCalledTimes(1);
      expect(video.hasAttribute('src')).toBe(false);
      expect(video.getAttribute('preload')).toBe('none');
      expect(video.getAttribute('data-lazy-pending')).toBe('true');

      // Non-intersecting entry keeps video dormant
      await act(async () => {
        ioCallback?.([{ isIntersecting: false, target: video } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
      });
      expect(video.hasAttribute('src')).toBe(false);
      expect(video.getAttribute('preload')).toBe('none');

      // Intersecting entry activates src and metadata preload
      await act(async () => {
        ioCallback?.([{ isIntersecting: true, target: video } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
      });
      expect(video.getAttribute('src')).toBe('https://example.test/lazy-demo.mp4');
      expect(video.getAttribute('preload')).toBe('metadata');
      expect(disconnect).toHaveBeenCalled();

      // Metadata loaded clears placeholder attribute
      fireEvent.loadedMetadata(video);
      expect(video.getAttribute('data-lazy-pending')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

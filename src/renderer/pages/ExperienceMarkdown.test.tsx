// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ExperienceTipArticle } from '../../shared/experience-tips';
import { SeedI18nProvider } from '../i18n';
import { ExperienceMarkdown } from './ExperienceMarkdown';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('opens approved Markdown images from the shadow root and restores focus on close', async () => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });

  const src = 'https://cloud.example.test/fixture.png?ticket=test';
  const secondSrc = 'https://cloud.example.test/second.png?ticket=test';
  const article: ExperienceTipArticle = {
    id: 'article',
    tip_id: 'tip',
    title: 'Fixture',
    author: 'Author',
    state: 'published',
    submitted_at: null,
    published_at: null,
    body: '![Approved](experience-image:fixture)\n\n![Second](experience-image:second)\n\n![External](https://other.example.test/image.png)',
    images: [{ id: 'fixture', url: src }, { id: 'second', url: secondSrc }],
  };
  const { container } = render(
    <SeedI18nProvider>
      <ExperienceMarkdown article={article} dark={false} onReadingMinutes={vi.fn()} onImageError={vi.fn()} />
    </SeedI18nProvider>,
  );
  const root = container.querySelector('.experience-article-body')?.shadowRoot;
  const image = await waitFor(() => {
    const candidate = root?.querySelector<HTMLImageElement>('img[aria-label="Preview Approved"]');
    expect(candidate).toBeTruthy();
    return candidate!;
  });
  expect(root?.querySelectorAll('img')).toHaveLength(2);
  expect(image.alt).toBe('Approved');
  Object.defineProperty(image, 'naturalWidth', { value: 800 });
  image.focus();
  fireEvent.keyDown(image, { key: 'Enter' });
  const dialog = screen.getByRole('dialog', { name: 'Image preview' });
  expect(dialog.querySelector('.yarl__slide_current img')?.getAttribute('src')).toBe(src);
  fireEvent.click(screen.getByRole('button', { name: 'Next image' }));
  await waitFor(() => expect(dialog.querySelector('.yarl__slide_current img')?.getAttribute('src')).toBe(secondSrc));
  fireEvent.keyDown(screen.getByRole('button', { name: 'Close preview' }), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(root?.activeElement).toBe(image);
});

it('renders approved experience videos as controlled video elements and strips unapproved videos', async () => {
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
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });

  const videoSrc = 'https://cloud.example.test/demo.mp4?ticket=test';
  const article: ExperienceTipArticle = {
    id: 'article-video',
    tip_id: 'tip-video',
    title: 'Video Fixture',
    author: 'Author',
    state: 'published',
    submitted_at: null,
    published_at: null,
    body: '![Demo clip](experience-video:vid-1)\n\n![Blocked clip](experience-video:vid-2)\n\n<video src="https://evil.example/x.mp4"></video>',
    images: [{ id: 'vid-1', url: videoSrc, mime_type: 'video/mp4' }],
  };
  const { container } = render(
    <SeedI18nProvider>
      <ExperienceMarkdown article={article} dark={false} onReadingMinutes={vi.fn()} onImageError={vi.fn()} />
    </SeedI18nProvider>,
  );
  const root = container.querySelector('.experience-article-body')?.shadowRoot;
  const video = await waitFor(() => {
    const candidate = root?.querySelector<HTMLVideoElement>('video');
    expect(candidate).toBeTruthy();
    return candidate!;
  });
  expect(root?.querySelectorAll('[data-slot="media-player"]')).toHaveLength(1);
  expect(root?.querySelectorAll('video')).toHaveLength(1);
  expect(video.getAttribute('src')).toBe(videoSrc);
  expect(video.hasAttribute('controls')).toBe(false);
  expect(video.getAttribute('preload')).toBe('metadata');
  expect(video.getAttribute('aria-label')).toBe('Demo clip');
  expect(root?.querySelector('[data-slot="media-player-play"]')).toBeTruthy();
  expect(root?.querySelector('[data-slot="media-player-seek-backward"]')).toBeTruthy();
  expect(root?.querySelector('[data-slot="media-player-seek-forward"]')).toBeTruthy();
  expect(root?.querySelector('[data-slot="media-player-seek"]')).toBeTruthy();
  expect(root?.querySelector('[data-slot="media-player-playback-speed"]')).toBeTruthy();
  expect(root?.querySelector('[data-slot="media-player-fullscreen"]')).toBeTruthy();
  expect(root?.querySelectorAll('img')).toHaveLength(0);
  fireEvent.click(video);
  expect(screen.queryByRole('dialog')).toBeNull();
});

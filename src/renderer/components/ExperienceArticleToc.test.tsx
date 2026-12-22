// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SeedI18nProvider } from '../i18n';
import {
  ExperienceArticleTocInline,
  ExperienceArticleTocRail,
  type ExperienceTocItem,
} from './ExperienceArticleToc';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeHeading(id: string, label: string, depth: number): ExperienceTocItem {
  const el = document.createElement(`h${depth}`);
  el.textContent = label;
  el.scrollIntoView = vi.fn();
  document.body.appendChild(el);
  return { id, label, depth, element: el };
}

it('hides TOC when fewer than two headings exist', async () => {
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });
  const onlyOne = [makeHeading('h-0', 'Overview', 2)];
  render(
    <SeedI18nProvider>
      <ExperienceArticleTocRail
        items={onlyOne}
        activeId="h-0"
        showBackToTop={false}
        onSelect={vi.fn()}
        onScrollToTop={vi.fn()}
      />
    </SeedI18nProvider>,
  );
  expect(screen.queryByRole('navigation')).toBeNull();
});

it('renders desktop rail and collapsible inline outline, marks active item, and invokes select', async () => {
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });
  const items = [
    makeHeading('h-0', 'Introduction', 2),
    makeHeading('h-1', 'Setup Steps', 2),
    makeHeading('h-2', 'Troubleshooting', 3),
  ];
  const onSelect = vi.fn();
  const onScrollToTop = vi.fn();
  const onToggleLike = vi.fn();
  const onJumpToComments = vi.fn();
  const onShare = vi.fn();

  render(
    <SeedI18nProvider>
      <ExperienceArticleTocRail
        items={items}
        activeId="h-1"
        showBackToTop
        onSelect={onSelect}
        onScrollToTop={onScrollToTop}
        actions={{
          liked: false,
          likeCount: 3,
          onToggleLike,
          commentCount: 2,
          onJumpToComments,
          shareCount: 1,
          onShare,
        }}
      />
      <ExperienceArticleTocInline items={items} activeId="h-1" onSelect={onSelect} />
    </SeedI18nProvider>,
  );

  const backToTop = await screen.findByRole('button', { name: 'Back to top' });
  const activeButton = screen.getByRole('button', { name: 'Setup Steps' });
  expect(activeButton.getAttribute('aria-current')).toBe('location');
  fireEvent.click(screen.getByRole('button', { name: 'Troubleshooting' }));
  expect(onSelect).toHaveBeenCalledWith(items[2]);

  fireEvent.click(backToTop);
  expect(onScrollToTop).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole('button', { name: /Like 3 likes/ }));
  expect(onToggleLike).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Team discussion' }));
  expect(onJumpToComments).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: 'Share 1' }));
  expect(onShare).toHaveBeenCalledTimes(1);

  const toggle = screen.getByRole('button', { name: /On this page/ });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.click(toggle);
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
});

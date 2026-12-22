// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { ExperienceTipArticle, ExperienceTipRead } from '../../shared/experience-tips';
import { SeedI18nProvider } from '../i18n';
import { ExperienceTipsPage } from './ExperienceTipsPage';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('hides scope filters for personal users without an organization', async () => {
  const readExperienceTips = vi.fn(async () => ({
    items: [
      {
        id: 'v1',
        tip_id: 'tip-public',
        title: 'Public Tip',
        author: 'Alice',
        visibility: 'public' as const,
        state: 'published' as const,
        submitted_at: null,
        published_at: '2026-01-01T00:00:00Z',
        view_count: 5,
        like_count: 1,
        liked: false,
      },
    ],
    next_cursor: null,
    organization: null,
  }));
  vi.stubGlobal('motusSeed', {
    readExperienceTips,
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });

  render(
    <SeedI18nProvider>
      <ExperienceTipsPage
        dark={false}
        actionsContainer={null}
        onRefreshCounts={vi.fn()}
        onViewActivity={vi.fn()}
        onArticleChange={vi.fn()}
        onArticleNavigate={vi.fn()}
      />
    </SeedI18nProvider>,
  );

  expect(await screen.findByText('Public Tip')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Tip scope' })).toBeNull();
});

it('shows scope tabs for organization members, badges org tips, and hides share on org articles', async () => {
  const orgId = '11111111-1111-4111-8111-111111111111';
  const orgArticle: ExperienceTipArticle = {
    id: 'v-org',
    tip_id: 'tip-org',
    title: 'Internal Playbook',
    author: 'Bob',
    visibility: 'organization',
    organization_name: 'Org Alpha',
    state: 'published',
    submitted_at: null,
    published_at: '2026-01-02T00:00:00Z',
    view_count: 3,
    like_count: 1,
    liked: false,
    body: 'Internal steps.',
    images: [],
  };
  const readExperienceTips = vi.fn(async (request: ExperienceTipRead) => {
    if (request.kind === 'article') return orgArticle;
    return {
      items: [orgArticle],
      next_cursor: null,
      organization: { id: orgId, name: 'Org Alpha' },
    };
  });
  vi.stubGlobal('motusSeed', {
    readExperienceTips,
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });

  const { rerender } = render(
    <SeedI18nProvider>
      <ExperienceTipsPage
        dark={false}
        actionsContainer={null}
        onRefreshCounts={vi.fn()}
        onViewActivity={vi.fn()}
        onArticleChange={vi.fn()}
        onArticleNavigate={vi.fn()}
      />
    </SeedI18nProvider>,
  );

  expect(await screen.findByText('Internal Playbook')).toBeTruthy();
  expect(screen.getByText('Org only')).toBeTruthy();
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Tip scope' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Organization' }));
  await waitFor(() =>
    expect(readExperienceTips).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'articles', sort: 'latest', scope: 'organization' }),
    ),
  );

  rerender(
    <SeedI18nProvider>
      <ExperienceTipsPage
        dark={false}
        actionsContainer={null}
        articleId="tip-org"
        onRefreshCounts={vi.fn()}
        onViewActivity={vi.fn()}
        onArticleChange={vi.fn()}
        onArticleNavigate={vi.fn()}
      />
    </SeedI18nProvider>,
  );

  expect(await screen.findByRole('heading', { name: 'Internal Playbook' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Share/ })).toBeNull();
});

it('renders channel filter chips, filters articles by tag, and opens linked feature', async () => {
  const tagId = '99999999-9999-4999-8999-999999999999';
  const meetingTag = {
    id: tagId,
    scope: 'public' as const,
    name: 'Meeting',
    slug: 'meeting',
    target: { type: 'builtin' as const, id: 'meeting' },
    pinned: true,
    tip_count: 1,
  };
  const readExperienceTips = vi.fn(async (request: ExperienceTipRead) => {
    if (request.kind === 'tags') {
      return { items: [meetingTag], feature_candidates: [] };
    }
    return {
      items: [
        {
          id: 'v-meeting',
          tip_id: 'tip-meeting',
          title: 'Meeting Notes Guide',
          author: 'Alice',
          visibility: 'public' as const,
          state: 'published' as const,
          submitted_at: null,
          published_at: '2026-01-03T00:00:00Z',
          view_count: 10,
          like_count: 2,
          liked: false,
          tags: [meetingTag],
        },
      ],
      next_cursor: null,
      organization: null,
    };
  });
  const onOpenFeature = vi.fn();
  vi.stubGlobal('motusSeed', {
    readExperienceTips,
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe: () => () => {},
  });

  render(
    <SeedI18nProvider>
      <ExperienceTipsPage
        dark={false}
        actionsContainer={null}
        onRefreshCounts={vi.fn()}
        onViewActivity={vi.fn()}
        onArticleChange={vi.fn()}
        onArticleNavigate={vi.fn()}
        onOpenFeature={onOpenFeature}
      />
    </SeedI18nProvider>,
  );

  expect(await screen.findByText('Meeting Notes Guide')).toBeTruthy();
  const meetingChip = await screen.findByRole('button', { name: 'Meeting' });
  fireEvent.click(meetingChip);
  await waitFor(() =>
    expect(readExperienceTips).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'articles', sort: 'latest', tagId }),
    ),
  );
  const openBtn = await screen.findByRole('button', { name: 'Open feature' });
  fireEvent.click(openBtn);
  expect(onOpenFeature).toHaveBeenCalledWith({ type: 'builtin', id: 'meeting' });

  // Clicking the active channel chip again clears the tag filter.
  fireEvent.click(meetingChip);
  await waitFor(() =>
    expect(meetingChip.getAttribute('aria-pressed')).toBe('false'),
  );
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import type { SeedEvent } from '../../shared/contracts';
import type { ExperienceTipRead, ExperienceTipSummary } from '../../shared/experience-tips';
import { useExperienceTipCounts } from '../hooks/use-experience-tip-counts';
import { SeedI18nProvider } from '../i18n';
import { SidebarNotificationBell } from '../layouts/SidebarNotificationBell';
import { ExperienceTipsPage } from './ExperienceTipsPage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('shows unread activity, clears each tab independently, and keeps checkpoints per account', async () => {
  const listeners = new Set<(event: SeedEvent) => void>();
  const emit = (event: SeedEvent) => act(() => listeners.forEach((listener) => listener(event)));
  const time = (second: number) => new Date(second * 1000).toISOString();
  let now = time(3);
  let publication = time(1);
  let review = time(2);
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  storage.set('seed.experienceTipActivitySeen:author', JSON.stringify({
    articlesSince: time(0), submissionsSince: time(0),
  }));
  const submittedAt = '2026-11-12T01:00:00.000Z';
  const publishedAt = '2026-11-12T02:00:00.000Z';
  const unlistedAt = '2026-11-12T03:00:00.000Z';
  const submissionDates = { author: 'Author', submitted_at: submittedAt, published_at: publishedAt };
  const submissions: ExperienceTipSummary[] = [
    {
      ...submissionDates,
      id: '1',
      tip_id: 'a',
      title: 'Stopped tip',
      state: 'published',
      unlisted: { at: unlistedAt, reason: 'Example feedback' },
    },
    { ...submissionDates, id: '2', tip_id: 'b', title: 'Published tip', state: 'published' },
    { ...submissionDates, id: '3', tip_id: 'c', title: 'Pending tip', state: 'pending' },
    {
      ...submissionDates,
      id: '4',
      tip_id: 'b',
      title: 'Older submission',
      state: 'returned',
      is_latest: false,
      review_notes: ['Earlier review feedback'],
    },
    {
      ...submissionDates,
      id: '5',
      tip_id: 'd',
      title: 'Latest returned submission',
      state: 'returned',
      is_latest: true,
      review_notes: ['Current review feedback'],
    },
  ];
  const readExperienceTips = vi.fn(async (request: ExperienceTipRead) => {
    if (request.kind === 'my-submissions') return { items: submissions, next_cursor: null };
    if (request.kind !== 'activity-counts') return { items: [], next_cursor: null };
    return {
      articles: request.articlesSince && request.articlesSince < publication ? 2 : 0,
      my_submissions: request.submissionsSince && request.submissionsSince < review ? 1 : 0,
      as_of: now,
    };
  });
  vi.stubGlobal('motusSeed', {
    readExperienceTips,
    snapshot: async () => ({ languagePreference: 'en-US', locale: 'en-US' }),
    subscribe(listener: (event: SeedEvent) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const showPluginUpdates = vi.fn();
  const showExperienceTips = vi.fn();
  function Fixture({ userId, showPage, pluginUpdateCount = 0 }: {
    userId: string;
    showPage?: boolean;
    pluginUpdateCount?: number;
  }) {
    const { counts, refreshCounts, markSeen } = useExperienceTipCounts(userId);
    return (
      <SeedI18nProvider>
        <SidebarNotificationBell
          pluginUpdateCount={pluginUpdateCount}
          experienceTipCount={counts && counts.articles + counts.my_submissions}
          onShowPluginUpdates={showPluginUpdates}
          onShowExperienceTips={showExperienceTips}
        />
        {showPage && (
          <ExperienceTipsPage key={userId} dark={false} actionsContainer={null} counts={counts}
            onRefreshCounts={refreshCounts} onViewActivity={markSeen} onArticleChange={vi.fn()} onArticleNavigate={vi.fn()} />
        )}
      </SeedI18nProvider>
    );
  }
  const { rerender } = render(<Fixture userId="author" />);
  const total = await screen.findByRole('button', { name: '3 notifications' });
  expect(total.querySelector('.bg-info.text-white')?.textContent).toBe('3');
  fireEvent.click(total);
  const tipsItem = await screen.findByRole('button', { name: /Experience tips/ });
  fireEvent.click(tipsItem);
  expect(showExperienceTips).toHaveBeenCalledOnce();
  rerender(<Fixture userId="author" pluginUpdateCount={2} />);
  fireEvent.click(screen.getByRole('button', { name: '5 notifications' }));
  const pluginsItem = await screen.findByRole('button', { name: /Plugin updates/ });
  fireEvent.click(pluginsItem);
  expect(showPluginUpdates).toHaveBeenCalledOnce();
  expect(showExperienceTips).toHaveBeenCalledOnce();
  rerender(<Fixture userId="author" showPage />);
  expect(screen.getByRole('tab', { name: 'Browse tips 2' }).querySelector('.bg-info.text-white')?.textContent).toBe('2');
  expect(screen.getByRole('tab', { name: 'My submissions 1' }).querySelector('.bg-info.text-white')?.textContent).toBe('1');
  expect(await screen.findByRole('button', { name: '1 notification' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: 'Browse tips' })).toBeTruthy();
  await userEvent.setup().click(screen.getByRole('tab', { name: 'My submissions 1' }));
  expect(await screen.findByRole('tab', { name: 'My submissions' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
  for (const [title, date, label] of [
    ['Stopped tip', unlistedAt, 'Stopped displaying'],
    ['Published tip', publishedAt, 'Published'],
    ['Pending tip', submittedAt, 'Submitted'],
  ]) {
    const row = (await screen.findByText(title)).closest('li')!;
    expect(row.querySelectorAll('time')).toHaveLength(1);
    expect(row.querySelector('time')?.dateTime).toBe(date);
    expect(row.querySelector('small')?.textContent).toContain(label);
    if (title === 'Stopped tip') expect(within(row).getByText('Reason: Example feedback')).toBeTruthy();
  }
  const disclosure = screen.getByText('Review feedback').closest('details')!;
  expect(disclosure.open).toBe(false);
  expect(screen.getByText('Current review feedback').closest('details')).toBeNull();
  fireEvent.click(within(disclosure).getByText('Review feedback'));
  expect(disclosure.open).toBe(true);
  expect(within(disclosure).getByText('Earlier review feedback')).toBeTruthy();

  rerender(<Fixture userId="author" />);
  now = time(5);
  review = time(4);
  emit({ type: 'experience.review.changed' });
  expect(await screen.findByRole('button', { name: '1 notification' })).toBeTruthy();
  publication = time(5);
  emit({ type: 'experience.articles.changed' });
  expect(await screen.findByRole('button', { name: '3 notifications' })).toBeTruthy();
  rerender(<Fixture userId="reader" />);
  expect(screen.getByRole('button', { name: 'Notifications' })).toBeTruthy();
  await waitFor(() => expect(storage.get('seed.experienceTipActivitySeen:reader')).toContain(now));
  rerender(<Fixture userId="author" />);
  expect(await screen.findByRole('button', { name: '3 notifications' })).toBeTruthy();
});

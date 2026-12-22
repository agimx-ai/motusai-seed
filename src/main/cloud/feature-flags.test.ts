import { describe, expect, it, vi } from 'vitest';
import { FeatureFlagsFeed } from './feature-flags';

describe('FeatureFlagsFeed', () => {
  it('stays closed when signed out and fetches authenticated flags when signed in', async () => {
    let currentUserId: string | undefined;
    let cache: string | undefined;
    const changed = vi.fn();
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://cloud.example.test/api/v1/distributions/motusai/feature-flags');
      expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer token-user-a');
      return new Response(
        JSON.stringify({
          evaluated_at: '2026-12-22T09:00:00.000Z',
          flags: { meeting: true },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const feed = new FeatureFlagsFeed({
      userId: () => currentUserId,
      accessToken: async () => (currentUserId ? `token-${currentUserId}` : undefined),
      eventsUrl: async () => 'wss://cloud.example.test/api/v1/distributions/motusai/events',
      readCache: async () => cache,
      writeCache: async (value) => {
        cache = value;
      },
      clearCache: async () => {
        cache = undefined;
      },
      changed,
      fetch: fetcher as unknown as typeof fetch,
    });

    await feed.refresh();
    expect(fetcher).not.toHaveBeenCalled();
    expect(feed.isEnabled('xiaohei')).toBe(false);
    expect(feed.isEnabled('meeting')).toBe(false);
    expect(feed.isEnabled('workmate')).toBe(false);

    currentUserId = 'user-a';
    await feed.refresh();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(feed.isEnabled('meeting')).toBe(true);
    expect(feed.isEnabled('xiaohei')).toBe(false);
    expect(feed.isEnabled('workmate')).toBe(false);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(cache).toContain('"ownerUserId":"user-a"');
  });

  it('isolates cached flags across accounts and clears immediately on sign-out', async () => {
    let currentUserId: string | undefined = 'user-b';
    let cache: string | undefined = JSON.stringify({
      ownerUserId: 'user-a',
      evaluatedAt: '2026-12-22T09:00:00.000Z',
      flags: { meeting: true },
    });
    const changed = vi.fn();
    const clearCache = vi.fn(async () => {
      cache = undefined;
    });

    const feed = new FeatureFlagsFeed({
      userId: () => currentUserId,
      accessToken: async () => 'token-user-b',
      eventsUrl: async () => 'https://cloud.example.test/api/v1/distributions/motusai/events',
      readCache: async () => cache,
      writeCache: async (value) => {
        cache = value;
      },
      clearCache,
      changed,
      fetch: vi.fn() as unknown as typeof fetch,
    });

    await feed.loadCache();
    expect(feed.isEnabled('meeting')).toBe(false);
    expect(clearCache).toHaveBeenCalledTimes(1);

    // Same account valid cache restores cleanly
    cache = JSON.stringify({
      ownerUserId: 'user-b',
      evaluatedAt: '2026-12-22T09:00:00.000Z',
      flags: { meeting: true },
    });
    await feed.loadCache();
    expect(feed.isEnabled('meeting')).toBe(true);

    // Sign out clears memory and persisted cache immediately
    currentUserId = undefined;
    await feed.clear();
    expect(feed.isEnabled('meeting')).toBe(false);
    expect(cache).toBeUndefined();
  });

  it('keeps last known good flags on transient network errors and ignores corrupted cache', async () => {
    let cache: string | undefined = '{not-json';
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            evaluated_at: '2026-12-22T09:00:00.000Z',
            flags: { meeting: true },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockRejectedValueOnce(new Error('offline'));

    const feed = new FeatureFlagsFeed({
      userId: () => 'user-a',
      accessToken: async () => 'token-a',
      eventsUrl: async () => 'https://cloud.example.test/api/v1/distributions/motusai/events',
      readCache: async () => cache,
      writeCache: async (value) => {
        cache = value;
      },
      clearCache: async () => {
        cache = undefined;
      },
      changed: vi.fn(),
      fetch: fetcher as unknown as typeof fetch,
    });

    await feed.loadCache();
    expect(feed.isEnabled('meeting')).toBe(false);

    await feed.refresh();
    expect(feed.isEnabled('meeting')).toBe(true);

    await feed.refresh();
    expect(feed.isEnabled('meeting')).toBe(true);
  });
});

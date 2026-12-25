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
    expect(feed.isResolved()).toBe(false);
    expect(feed.isEnabled('xiaohei')).toBe(false);
    expect(feed.isEnabled('meeting')).toBe(false);
    expect(feed.isEnabled('workmate')).toBe(false);
    expect(feed.isEnabled('delegate')).toBe(false);

    currentUserId = 'user-a';
    await feed.refresh();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(feed.isResolved()).toBe(true);
    expect(feed.isEnabled('meeting')).toBe(true);
    expect(feed.isEnabled('xiaohei')).toBe(false);
    expect(feed.isEnabled('workmate')).toBe(false);
    expect(feed.isEnabled('delegate')).toBe(false);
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
    expect(feed.isResolved()).toBe(false);
    expect(feed.isEnabled('meeting')).toBe(false);
    expect(clearCache).toHaveBeenCalledTimes(1);

    // Same account valid cache restores cleanly
    cache = JSON.stringify({
      ownerUserId: 'user-b',
      evaluatedAt: '2026-12-22T09:00:00.000Z',
      flags: { meeting: true },
    });
    await feed.loadCache();
    expect(feed.isResolved()).toBe(true);
    expect(feed.isEnabled('meeting')).toBe(true);

    // Sign out clears memory and persisted cache immediately
    currentUserId = undefined;
    await feed.clear();
    expect(feed.isResolved()).toBe(false);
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
    expect(feed.isResolved()).toBe(false);
    expect(feed.isEnabled('meeting')).toBe(false);

    await feed.refresh();
    expect(feed.isResolved()).toBe(true);
    expect(feed.isEnabled('meeting')).toBe(true);

    await feed.refresh();
    expect(feed.isResolved()).toBe(true);
    expect(feed.isEnabled('meeting')).toBe(true);
  });

  it('marks unresolved startups as resolved on missing cache, auth failure, and network errors so UI never hangs', async () => {
    const cases: Array<{
      name: string;
      token: string | undefined;
      fetchImpl: () => Promise<Response>;
    }> = [
      {
        name: 'missing token',
        token: undefined,
        fetchImpl: async () => new Response(null, { status: 200 }),
      },
      {
        name: '401 response',
        token: 'token-a',
        fetchImpl: async () => new Response(null, { status: 401 }),
      },
      {
        name: '403 response',
        token: 'token-a',
        fetchImpl: async () => new Response(null, { status: 403 }),
      },
      {
        name: 'network error',
        token: 'token-a',
        fetchImpl: async () => {
          throw new Error('network down');
        },
      },
    ];

    for (const testCase of cases) {
      const changed = vi.fn();
      const feed = new FeatureFlagsFeed({
        userId: () => 'user-a',
        accessToken: async () => testCase.token,
        eventsUrl: async () => 'https://cloud.example.test/api/v1/distributions/motusai/events',
        readCache: async () => undefined,
        writeCache: async () => undefined,
        clearCache: async () => undefined,
        changed,
        fetch: vi.fn(testCase.fetchImpl) as unknown as typeof fetch,
      });

      await feed.loadCache();
      expect(feed.isResolved(), testCase.name).toBe(false);

      await feed.refresh();
      expect(feed.isResolved(), testCase.name).toBe(true);
      expect(changed, testCase.name).toHaveBeenCalledTimes(2);

      // Re-failing after already resolved should not spam changed()
      await feed.refresh();
      expect(feed.isResolved(), testCase.name).toBe(true);
      expect(changed, testCase.name).toHaveBeenCalledTimes(2);
    }
  });

  it('notifies changed when valid cache restores all-default flags and when clear resets resolved state', async () => {
    let cache: string | undefined = JSON.stringify({
      ownerUserId: 'user-a',
      evaluatedAt: '2026-12-22T09:00:00.000Z',
      flags: { xiaohei: false, meeting: false, workmate: false, delegate: false },
    });
    const changed = vi.fn();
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
      changed,
      fetch: vi.fn() as unknown as typeof fetch,
    });

    await feed.loadCache();
    expect(feed.isResolved()).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);

    await feed.clear();
    expect(feed.isResolved()).toBe(false);
    expect(changed).toHaveBeenCalledTimes(2);
  });
});

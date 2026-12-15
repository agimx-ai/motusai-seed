import { describe, expect, it, vi } from 'vitest';
import { compareSeedVersions, selectUpgradeReleases, type SeedChangelogFeed } from '../../shared/changelog';
import { ChangelogInbox, validateChangelogExternalUrl } from './changelog';

function makeFeed(versions: string[]): SeedChangelogFeed {
  return {
    schema_version: 1,
    generated_at: '2026-12-15T10:00:00.000Z',
    changelog_url: 'https://motusseed.com/changelog',
    versions: versions.map((version) => ({
      version,
      anchor: `motusai-seed-${version.replace(/\./g, '')}`,
      url: `https://motusseed.com/changelog#motusai-seed-${version.replace(/\./g, '')}`,
      summary: { 'zh-CN': `摘要 ${version}`, 'en-US': `Summary ${version}` },
      items: {
        'zh-CN': [{ type: 'improved', title: '特性', text: `内容 ${version}` }],
        'en-US': [{ type: 'improved', title: 'Feature', text: `Details ${version}` }],
      },
      notes: { 'zh-CN': [], 'en-US': [] },
    })),
  };
}

describe('ChangelogInbox & version selection', () => {
  it('compares semantic versions and aggregates upgrade releases cleanly', () => {
    expect(compareSeedVersions('0.3.37', '0.3.44')).toBeLessThan(0);
    expect(compareSeedVersions('0.3.44', '0.3.44')).toBe(0);
    expect(compareSeedVersions('0.4.0-beta.1', '0.4.0')).toBeLessThan(0);

    const feed = makeFeed(['0.3.45', '0.3.44', '0.3.43', '0.3.38', '0.3.37']);
    const selected = selectUpgradeReleases(feed.versions, '0.3.37', '0.3.44');
    expect(selected.map((r) => r.version)).toEqual(['0.3.44', '0.3.43', '0.3.38']);
  });

  it('records current version silently on fresh installation without showing popup', async () => {
    let stored: string | null = null;
    const changed = vi.fn();
    const fetchSpy = vi.fn();
    const inbox = new ChangelogInbox({
      lastSeenVersion: () => stored,
      setLastSeenVersion: async (version) => {
        stored = version;
      },
      changed,
      fetch: fetchSpy as unknown as typeof fetch,
    });

    await inbox.checkOnStartup('0.3.44');
    expect(stored).toBe('0.3.44');
    expect(inbox.snapshot()).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it('aggregates releases between lastSeenVersion and currentVersion and persists on dismiss', async () => {
    let stored: string | null = '0.3.37';
    const changed = vi.fn();
    const feed = makeFeed(['0.3.45', '0.3.44', '0.3.43', '0.3.42', '0.3.37']);
    const inbox = new ChangelogInbox({
      websiteUrl: 'https://motusseed.com/docs',
      lastSeenVersion: () => stored,
      setLastSeenVersion: async (version) => {
        stored = version;
      },
      changed,
      fetch: (async () =>
        new Response(JSON.stringify(feed), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as unknown as typeof fetch,
    });

    await inbox.checkOnStartup('0.3.44');
    const state = inbox.snapshot();
    expect(state?.currentVersion).toBe('0.3.44');
    expect(state?.previousVersion).toBe('0.3.37');
    expect(state?.changelogUrl).toBe('https://motusseed.com/changelog');
    expect(state?.releases.map((r) => r.version)).toEqual(['0.3.44', '0.3.43', '0.3.42']);
    expect(changed).toHaveBeenCalledTimes(1);

    await inbox.dismiss();
    expect(stored).toBe('0.3.44');
    expect(inbox.snapshot()).toBeNull();
    expect(changed).toHaveBeenCalledTimes(2);
  });

  it('stays silent on startup when fetch fails offline, while validating external URLs', async () => {
    const stored = '0.3.40';
    const changed = vi.fn();
    const inbox = new ChangelogInbox({
      lastSeenVersion: () => stored,
      setLastSeenVersion: async () => undefined,
      changed,
      fetch: (async () => {
        throw new Error('network down');
      }) as unknown as typeof fetch,
    });

    await expect(inbox.checkOnStartup('0.3.44')).resolves.toBeUndefined();
    expect(inbox.snapshot()).toBeNull();
    expect(changed).not.toHaveBeenCalled();

    expect(
      validateChangelogExternalUrl('https://motusseed.com/changelog#motusai-seed-0344', 'https://motusseed.com'),
    ).toBe('https://motusseed.com/changelog#motusai-seed-0344');
    expect(validateChangelogExternalUrl('https://evil.example/changelog', 'https://motusseed.com')).toBe(
      'https://motusseed.com/changelog',
    );
    expect(validateChangelogExternalUrl('javascript:alert(1)', 'https://motusseed.com')).toBe(
      'https://motusseed.com/changelog',
    );
  });
});

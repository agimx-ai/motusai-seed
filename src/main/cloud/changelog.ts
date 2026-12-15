import {
  changelogFeedSchema,
  compareSeedVersions,
  selectUpgradeReleases,
  type SeedChangelogFeed,
  type SeedWhatsNewState,
} from '../../shared/changelog';

const DEFAULT_WEBSITE_ORIGIN = 'https://motusseed.com';
const CHANGELOG_FETCH_TIMEOUT_MS = 10_000;

export function resolveChangelogOrigin(overrideUrl?: string): string {
  const trimmed = overrideUrl?.trim();
  if (!trimmed) return DEFAULT_WEBSITE_ORIGIN;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return DEFAULT_WEBSITE_ORIGIN;
    }
    return url.origin;
  } catch {
    return DEFAULT_WEBSITE_ORIGIN;
  }
}

export function validateChangelogExternalUrl(rawUrl: string | undefined, origin: string): string {
  const resolvedOrigin = resolveChangelogOrigin(origin);
  const fallback = `${resolvedOrigin}/changelog`;
  const trimmed = rawUrl?.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) return fallback;
    if (parsed.origin !== resolvedOrigin) return fallback;
    if (!parsed.pathname.startsWith('/changelog')) return fallback;
    return parsed.href;
  } catch {
    return fallback;
  }
}

export class ChangelogInbox {
  private current: SeedWhatsNewState | null = null;
  private cachedFeed: SeedChangelogFeed | null = null;
  private activeVersion = '';
  private checkWork: Promise<void> | undefined;

  constructor(
    private readonly options: {
      websiteUrl?: string;
      lastSeenVersion: () => string | null;
      setLastSeenVersion: (version: string) => Promise<void>;
      changed: () => void;
      fetch?: typeof fetch;
    },
  ) {}

  getOrigin(): string {
    return resolveChangelogOrigin(this.options.websiteUrl);
  }

  snapshot(): SeedWhatsNewState | null {
    return this.current;
  }

  private async fetchFeed(): Promise<SeedChangelogFeed> {
    const origin = this.getOrigin();
    const response = await (this.options.fetch ?? fetch)(`${origin}/changelog.json`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(CHANGELOG_FETCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Changelog request failed (${response.status})`);
    }
    const parsed = changelogFeedSchema.parse(await response.json());
    this.cachedFeed = parsed;
    return parsed;
  }

  checkOnStartup(currentVersion: string): Promise<void> {
    this.activeVersion = currentVersion.trim();
    this.checkWork ??= this.runStartupCheck(this.activeVersion).finally(() => {
      this.checkWork = undefined;
    });
    return this.checkWork;
  }

  private async runStartupCheck(currentVersion: string): Promise<void> {
    if (!currentVersion) return;
    const lastSeen = this.options.lastSeenVersion()?.trim() || null;
    if (!lastSeen) {
      // Fresh installation: record current version silently without showing an upgrade modal.
      await this.options.setLastSeenVersion(currentVersion);
      return;
    }

    const cmp = compareSeedVersions(lastSeen, currentVersion);
    if (cmp >= 0) {
      if (cmp > 0) {
        // Downgrade or local build rollback: align stored marker silently.
        await this.options.setLastSeenVersion(currentVersion);
      }
      return;
    }

    try {
      const feed = await this.fetchFeed();
      const releases = selectUpgradeReleases(feed.versions, lastSeen, currentVersion);
      if (releases.length === 0) {
        return;
      }
      const origin = this.getOrigin();
      const changelogUrl = validateChangelogExternalUrl(feed.changelog_url, origin);
      this.current = {
        currentVersion,
        previousVersion: lastSeen,
        changelogUrl,
        releases: releases.map((release) => ({
          ...release,
          url: validateChangelogExternalUrl(release.url, origin),
        })),
      };
      this.options.changed();
    } catch {
      // Never block startup when offline or changelog endpoint is unreachable.
    }
  }

  async dismiss(version?: string): Promise<void> {
    const targetVersion = version?.trim() || this.current?.currentVersion || this.activeVersion;
    if (targetVersion) {
      await this.options.setLastSeenVersion(targetVersion);
    }
    if (this.current) {
      this.current = null;
      this.options.changed();
    }
  }

  async readAll(): Promise<SeedChangelogFeed> {
    const origin = this.getOrigin();
    try {
      const feed = await this.fetchFeed();
      return {
        ...feed,
        changelog_url: validateChangelogExternalUrl(feed.changelog_url, origin),
        versions: feed.versions.map((release) => ({
          ...release,
          url: validateChangelogExternalUrl(release.url, origin),
        })),
      };
    } catch (error) {
      if (this.cachedFeed) {
        return {
          ...this.cachedFeed,
          changelog_url: validateChangelogExternalUrl(this.cachedFeed.changelog_url, origin),
          versions: this.cachedFeed.versions.map((release) => ({
            ...release,
            url: validateChangelogExternalUrl(release.url, origin),
          })),
        };
      }
      throw error;
    }
  }
}

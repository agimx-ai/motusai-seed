import {
  cachedFeatureFlagsSchema,
  clientFeatureFlagsResponseSchema,
  defaultFeatureFlags,
  isFeatureFlagEnabled,
  mergeFeatureFlags,
  type FeatureFlagKey,
  type FeatureFlagValues,
} from '../../shared/feature-flags';

type FeatureFlagsFeedOptions = {
  userId: () => string | undefined;
  accessToken: () => Promise<string | undefined>;
  eventsUrl: () => Promise<string>;
  readCache: () => Promise<string | undefined>;
  writeCache: (value: string) => Promise<void>;
  clearCache: () => Promise<void>;
  changed: () => void;
  fetch?: typeof fetch;
};

function deriveFeatureFlagsUrl(eventsUrl: string): URL {
  const url = new URL(eventsUrl);
  if (!url.pathname.endsWith('/events') || url.username || url.password) {
    throw new Error('Invalid distribution events URL');
  }
  if (url.protocol === 'wss:') url.protocol = 'https:';
  else if (url.protocol === 'ws:') url.protocol = 'http:';
  else if (!['https:', 'http:'].includes(url.protocol)) {
    throw new Error('Invalid distribution protocol');
  }
  url.pathname = url.pathname.replace(/\/events$/, '/feature-flags');
  url.search = '';
  url.hash = '';
  return url;
}

function sameFlags(left: FeatureFlagValues, right: FeatureFlagValues): boolean {
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => left[key] === right[key]);
}

export class FeatureFlagsFeed {
  private flags: FeatureFlagValues = defaultFeatureFlags();
  private ownerUserId: string | null = null;
  private resolved = false;
  private loading: Promise<void> | undefined;
  private pending = false;

  constructor(private readonly options: FeatureFlagsFeedOptions) {}

  snapshot(): FeatureFlagValues {
    return { ...this.flags };
  }

  isResolved(): boolean {
    return this.resolved;
  }

  isEnabled(key: FeatureFlagKey): boolean {
    return isFeatureFlagEnabled(this.flags, key);
  }

  async loadCache(): Promise<void> {
    const activeUserId = this.options.userId();
    if (!activeUserId) {
      this.resetMemory();
      return;
    }
    try {
      const raw = await this.options.readCache();
      if (!raw) {
        this.resetMemory(activeUserId);
        return;
      }
      const cached = cachedFeatureFlagsSchema.parse(JSON.parse(raw));
      if (cached.ownerUserId !== activeUserId) {
        this.resetMemory(activeUserId);
        await this.options.clearCache().catch(() => undefined);
        return;
      }
      const next = mergeFeatureFlags(cached.flags);
      const changed = !sameFlags(this.flags, next) || this.ownerUserId !== activeUserId || !this.resolved;
      this.ownerUserId = activeUserId;
      this.flags = next;
      this.resolved = true;
      if (changed) this.options.changed();
    } catch {
      this.resetMemory(activeUserId);
      await this.options.clearCache().catch(() => undefined);
    }
  }

  async clear(): Promise<void> {
    this.pending = false;
    const hadState = this.ownerUserId !== null || this.resolved || !sameFlags(this.flags, defaultFeatureFlags());
    this.ownerUserId = null;
    this.flags = defaultFeatureFlags();
    this.resolved = false;
    await this.options.clearCache().catch(() => undefined);
    if (hadState) this.options.changed();
  }

  refresh(): Promise<void> {
    this.pending = true;
    this.loading ??= this.drain().finally(() => {
      this.loading = undefined;
    });
    return this.loading;
  }

  private resetMemory(nextOwner: string | null = null) {
    const defaults = defaultFeatureFlags();
    const changed = !sameFlags(this.flags, defaults) || this.ownerUserId !== nextOwner || this.resolved;
    this.ownerUserId = nextOwner;
    this.flags = defaults;
    this.resolved = false;
    if (changed) this.options.changed();
  }

  private async drain(): Promise<void> {
    while (this.pending) {
      this.pending = false;
      const activeUserId = this.options.userId();
      if (!activeUserId) {
        await this.clear();
        continue;
      }
      if (this.ownerUserId && this.ownerUserId !== activeUserId) {
        this.resetMemory(activeUserId);
      }
      try {
        const token = await this.options.accessToken();
        if (!token) {
          if (this.options.userId() === activeUserId && !this.resolved) {
            this.resolved = true;
            this.options.changed();
          }
          continue;
        }
        if (this.options.userId() !== activeUserId) continue;

        const url = deriveFeatureFlagsUrl(await this.options.eventsUrl());
        const response = await (this.options.fetch ?? fetch)(url, {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
          },
          cache: 'no-store',
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
        });
        if (response.status === 401 || response.status === 403) {
          if (this.options.userId() !== activeUserId) continue;
          if (!this.resolved) {
            this.resolved = true;
            this.options.changed();
          }
          continue;
        }
        if (!response.ok) throw new Error(`Feature flags request failed (${response.status})`);
        const payload = clientFeatureFlagsResponseSchema.parse(await response.json());
        if (this.options.userId() !== activeUserId) continue;

        const next = mergeFeatureFlags(payload.flags);
        await this.options.writeCache(
          JSON.stringify({
            ownerUserId: activeUserId,
            evaluatedAt: payload.evaluated_at,
            flags: payload.flags,
          }),
        );
        const changed = !sameFlags(this.flags, next) || this.ownerUserId !== activeUserId || !this.resolved;
        this.ownerUserId = activeUserId;
        this.flags = next;
        this.resolved = true;
        if (changed) this.options.changed();
      } catch {
        // Retain the last successfully validated flags for the same signed-in account.
        if (this.options.userId() === activeUserId && !this.resolved) {
          this.resolved = true;
          this.options.changed();
        }
      }
    }
  }
}

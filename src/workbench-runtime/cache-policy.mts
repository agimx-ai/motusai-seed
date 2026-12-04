import type { CachePolicy, DatasetQueryResult } from '@motus-ai/seed-sdk/workbench/contracts';

type CachedEntry = {
  result: DatasetQueryResult;
  expiresAt: number;
};

/**
 * Enforces business-cloud cache_policy at runtime:
 * - no_store: never cached in memory or disk across requests; always live fetch.
 * - ttl: bounded ephemeral in-memory cache that expires strictly at ttl_seconds and clears on logout/catalog change.
 * - allow_local: eligible for ephemeral cache and optional local materialization.
 */
export class DatasetCachePolicyEnforcer {
  private readonly memoryCache = new Map<string, CachedEntry>();

  private cacheKey(datasetId: string, queryKey: string): string {
    return `${datasetId}\0${queryKey}`;
  }

  get(datasetId: string, queryKey: string, policy: CachePolicy): DatasetQueryResult | null {
    if (policy.kind === 'no_store') return null;
    const key = this.cacheKey(datasetId, queryKey);
    const entry = this.memoryCache.get(key);
    if (!entry) return null;
    if (Date.now() >= entry.expiresAt) {
      this.memoryCache.delete(key);
      return null;
    }
    return { ...entry.result, source: 'ttl_cache' };
  }

  set(datasetId: string, queryKey: string, policy: CachePolicy, result: DatasetQueryResult): void {
    if (policy.kind === 'no_store') return;
    const ttlSeconds = policy.kind === 'ttl' ? (policy.ttl_seconds ?? 60) : 300;
    this.memoryCache.set(this.cacheKey(datasetId, queryKey), {
      result,
      expiresAt: Date.now() + ttlSeconds * 1000,
    });
  }

  assertLocalPersistenceAllowed(datasetId: string, policy: CachePolicy): void {
    if (policy.kind === 'no_store') {
      throw Object.assign(
        new Error(`Dataset "${datasetId}" is marked cache_policy="no_store" and must not be stored locally.`),
        { code: 'cache_policy_no_store_violation' },
      );
    }
  }

  invalidateDataset(datasetId: string): void {
    for (const key of this.memoryCache.keys()) {
      if (key.startsWith(`${datasetId}\0`)) this.memoryCache.delete(key);
    }
  }

  clearAll(): void {
    this.memoryCache.clear();
  }
}

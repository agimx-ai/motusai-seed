import { describe, expect, it, vi } from 'vitest';
import {
  classifyModelCatalogError,
  DEFAULT_MODEL_CATALOG_TTL_MS,
  ModelCatalogCoordinator,
  type RawModelCatalogFetch,
} from './model-catalog-coordinator';

function makeRaw(overrides: Partial<RawModelCatalogFetch> = {}): RawModelCatalogFetch {
  return {
    models: [],
    edgeProviders: new Map(),
    queriedEdgeProviders: 0,
    succeededEdgeProviders: 0,
    cloudFetchFailed: false,
    ...overrides,
  };
}

describe('ModelCatalogCoordinator', () => {
  it('classifies model catalog errors accurately', () => {
    expect(classifyModelCatalogError({ code: 'not_connected', message: 'Not connected' })).toBe('not_connected');
    expect(classifyModelCatalogError({ code: 'unauthorized', message: 'Expired' })).toBe('unauthorized');
    expect(classifyModelCatalogError({ status: 401, message: 'HTTP 401' })).toBe('unauthorized');
    expect(classifyModelCatalogError(new Error('Seed Edge request timed out.'))).toBe('network_error');
    expect(classifyModelCatalogError(new Error('connect EHOSTUNREACH 192.168.2.58'))).toBe('network_error');
    expect(classifyModelCatalogError(new Error('HTTP 502 Bad Gateway'))).toBe('upstream_error');
  });

  it('coalesces 10 concurrent fetches into a single upstream request', async () => {
    const coordinator = new ModelCatalogCoordinator();
    let resolveFetch!: (value: RawModelCatalogFetch) => void;
    const fetcher = vi.fn(
      () =>
        new Promise<RawModelCatalogFetch>((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const promises = Array.from({ length: 10 }, () =>
      coordinator.fetch({
        scopeKey: 'u1:org-a:edge',
        enterpriseMode: true,
        allowCache: true,
        fetcher,
      }),
    );

    expect(fetcher).toHaveBeenCalledTimes(1);
    resolveFetch(
      makeRaw({
        models: [{ model_id: 'edge:deepseek' }],
        edgeProviders: new Map([['edge:deepseek', 'com.motusai.seed.edge']]),
        queriedEdgeProviders: 1,
        succeededEdgeProviders: 1,
      }),
    );

    const results = await Promise.all(promises);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(results.every((r) => r.status === 'ready' && r.models.length === 1)).toBe(true);
  });

  it('serves cached ready/empty state within TTL when allowCache is true, and bypasses TTL when force is true', async () => {
    let nowMs = 1_000;
    const coordinator = new ModelCatalogCoordinator({
      ttlMs: DEFAULT_MODEL_CATALOG_TTL_MS,
      now: () => nowMs,
    });
    const fetcher = vi.fn(async () =>
      makeRaw({
        models: [{ model_id: 'edge:gpt' }],
        edgeProviders: new Map([['edge:gpt', 'com.motusai.seed.edge']]),
        queriedEdgeProviders: 1,
        succeededEdgeProviders: 1,
      }),
    );

    const first = await coordinator.fetch({
      scopeKey: 'u1:org-a:edge',
      enterpriseMode: true,
      allowCache: true,
      fetcher,
    });
    expect(first.status).toBe('ready');
    expect(fetcher).toHaveBeenCalledTimes(1);

    nowMs += 5_000;
    const cached = await coordinator.fetch({
      scopeKey: 'u1:org-a:edge',
      enterpriseMode: true,
      allowCache: true,
      fetcher,
    });
    expect(cached.status).toBe('ready');
    expect(fetcher).toHaveBeenCalledTimes(1);

    const forced = await coordinator.fetch({
      scopeKey: 'u1:org-a:edge',
      enterpriseMode: true,
      allowCache: true,
      force: true,
      fetcher,
    });
    expect(forced.status).toBe('ready');
    expect(fetcher).toHaveBeenCalledTimes(2);

    nowMs += DEFAULT_MODEL_CATALOG_TTL_MS + 1;
    await coordinator.fetch({
      scopeKey: 'u1:org-a:edge',
      enterpriseMode: true,
      allowCache: true,
      fetcher,
    });
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('marks enterprise provider_not_ready as loading without caching empty array', async () => {
    const coordinator = new ModelCatalogCoordinator();
    const fetcher = vi
      .fn<() => Promise<RawModelCatalogFetch>>()
      .mockResolvedValueOnce(makeRaw({ queriedEdgeProviders: 0, succeededEdgeProviders: 0 }))
      .mockResolvedValueOnce(
        makeRaw({
          models: [{ model_id: 'edge:ready' }],
          edgeProviders: new Map([['edge:ready', 'com.motusai.seed.edge']]),
          queriedEdgeProviders: 1,
          succeededEdgeProviders: 1,
        }),
      );

    const first = await coordinator.fetch({
      scopeKey: 'u1:org-a:edge',
      enterpriseMode: true,
      allowCache: true,
      fetcher,
    });
    expect(first.status).toBe('loading');
    expect(first.errorCode).toBe('provider_not_ready');
    expect(coordinator.getCurrentState('u1:org-a:edge')).toBeNull();

    const second = await coordinator.fetch({
      scopeKey: 'u1:org-a:edge',
      enterpriseMode: true,
      allowCache: true,
      fetcher,
    });
    expect(second.status).toBe('ready');
    expect(second.models).toHaveLength(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('preserves cached models as degraded on transient failure and clears on unauthenticated', async () => {
    const coordinator = new ModelCatalogCoordinator();
    const fetcher = vi
      .fn<() => Promise<RawModelCatalogFetch>>()
      .mockResolvedValueOnce(
        makeRaw({
          models: [{ model_id: 'edge:deepseek' }],
          edgeProviders: new Map([['edge:deepseek', 'com.motusai.seed.edge']]),
          queriedEdgeProviders: 1,
          succeededEdgeProviders: 1,
        }),
      )
      .mockResolvedValueOnce(
        makeRaw({
          queriedEdgeProviders: 1,
          succeededEdgeProviders: 0,
          lastError: new Error('HTTP 502 Bad Gateway'),
          providerPluginId: 'com.motusai.seed.edge',
        }),
      )
      .mockResolvedValueOnce(
        makeRaw({
          queriedEdgeProviders: 1,
          succeededEdgeProviders: 0,
          lastError: Object.assign(new Error('Not connected'), { code: 'not_connected' }),
          providerPluginId: 'com.motusai.seed.edge',
        }),
      );

    const ready = await coordinator.fetch({
      scopeKey: 'u1:org-a:edge',
      enterpriseMode: true,
      force: true,
      fetcher,
    });
    expect(ready.status).toBe('ready');

    const degraded = await coordinator.fetch({
      scopeKey: 'u1:org-a:edge',
      enterpriseMode: true,
      force: true,
      fetcher,
    });
    expect(degraded.status).toBe('degraded');
    expect(degraded.models).toEqual([{ model_id: 'edge:deepseek' }]);
    expect(degraded.edgeProviders.get('edge:deepseek')).toBe('com.motusai.seed.edge');

    const unauth = await coordinator.fetch({
      scopeKey: 'u1:org-a:edge',
      enterpriseMode: true,
      force: true,
      fetcher,
    });
    expect(unauth.status).toBe('unauthenticated');
    expect(unauth.errorCode).toBe('not_connected');
    expect(unauth.providerPluginId).toBe('com.motusai.seed.edge');
    expect(unauth.models).toEqual([]);
  });

  it('never leaks cached models across organization scope changes', async () => {
    const coordinator = new ModelCatalogCoordinator();
    const fetcher = vi
      .fn<() => Promise<RawModelCatalogFetch>>()
      .mockResolvedValueOnce(
        makeRaw({
          models: [{ model_id: 'edge:org-a-model' }],
          edgeProviders: new Map([['edge:org-a-model', 'edge-a']]),
          queriedEdgeProviders: 1,
          succeededEdgeProviders: 1,
        }),
      )
      .mockResolvedValueOnce(
        makeRaw({
          queriedEdgeProviders: 1,
          succeededEdgeProviders: 0,
          lastError: new Error('fetch failed'),
          providerPluginId: 'edge-b',
        }),
      );

    await coordinator.fetch({
      scopeKey: 'u1:org-a:edge',
      enterpriseMode: true,
      allowCache: true,
      fetcher,
    });

    const orgB = await coordinator.fetch({
      scopeKey: 'u1:org-b:edge',
      enterpriseMode: true,
      allowCache: true,
      fetcher,
    });
    expect(orgB.status).toBe('error');
    expect(orgB.errorCode).toBe('network_error');
    expect(orgB.models).toEqual([]);
    expect(orgB.edgeProviders.size).toBe(0);
  });
});

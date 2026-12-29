import type {
  BuiltinAgentModelCatalogErrorCode,
  BuiltinAgentModelCatalogState,
  BuiltinAgentModelCatalogStatus,
} from '../../shared/agent-runtime';

export const DEFAULT_MODEL_CATALOG_TTL_MS = 30_000;

export type RawModelCatalogFetch = {
  models: unknown[];
  edgeProviders: Map<string, string>;
  queriedEdgeProviders: number;
  succeededEdgeProviders: number;
  cloudFetchFailed: boolean;
  lastError?: unknown;
  providerPluginId?: string;
};

export type ModelCatalogFetchResult = {
  scopeKey: string;
  status: BuiltinAgentModelCatalogStatus;
  models: unknown[];
  edgeProviders: Map<string, string>;
  errorCode?: BuiltinAgentModelCatalogErrorCode;
  errorMessage?: string;
  providerPluginId?: string;
  updatedAt: number;
};

export function classifyModelCatalogError(error: unknown): BuiltinAgentModelCatalogErrorCode {
  if (!error) return 'upstream_error';
  const record = typeof error === 'object' ? (error as { code?: unknown; status?: unknown; message?: unknown; name?: unknown }) : {};
  const code = typeof record.code === 'string' ? record.code.trim().toLowerCase() : '';
  const name = typeof record.name === 'string' ? record.name.trim().toLowerCase() : '';
  const status = typeof record.status === 'number' && Number.isFinite(record.status) ? record.status : undefined;
  const message =
    error instanceof Error
      ? error.message
      : typeof record.message === 'string'
        ? record.message
        : typeof error === 'string'
          ? error
          : '';
  const combined = `${name} ${code} ${message}`;

  if (code === 'not_connected' || /not connected/i.test(message)) {
    return 'not_connected';
  }
  if (
    code === 'unauthorized' ||
    status === 401 ||
    /\b(?:401|invalid_grant|invalid_access_token|session expired)\b/i.test(combined)
  ) {
    return 'unauthorized';
  }
  if (
    code === 'network_error' ||
    name === 'timeouterror' ||
    name === 'aborterror' ||
    /\b(?:timed\s*out|timeout|fetch failed|ECONNREFUSED|EHOSTUNREACH|ENOTFOUND|ETIMEDOUT|ECONNRESET|ERR_NETWORK|ENETUNREACH)\b/i.test(
      combined,
    )
  ) {
    return 'network_error';
  }
  return 'upstream_error';
}

function errorMessageOf(error: unknown): string | undefined {
  if (!error) return undefined;
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const trimmed = raw.trim();
  return trimmed || undefined;
}

function cloneResult(state: ModelCatalogFetchResult): ModelCatalogFetchResult {
  return {
    ...state,
    models: [...state.models],
    edgeProviders: new Map(state.edgeProviders),
  };
}

export function toModelCatalogMeta(state: ModelCatalogFetchResult): BuiltinAgentModelCatalogState {
  return {
    status: state.status,
    scope_key: state.scopeKey,
    ...(state.errorCode ? { error_code: state.errorCode } : {}),
    ...(state.errorMessage ? { error_message: state.errorMessage } : {}),
    ...(state.providerPluginId ? { provider_plugin_id: state.providerPluginId } : {}),
    updated_at: state.updatedAt,
  };
}

export class ModelCatalogCoordinator {
  private readonly ttlMs: number;
  private readonly now: () => number;
  private state: ModelCatalogFetchResult | null = null;
  private inFlight: { scopeKey: string; promise: Promise<ModelCatalogFetchResult> } | null = null;

  constructor(options?: { ttlMs?: number; now?: () => number }) {
    this.ttlMs = Math.max(0, options?.ttlMs ?? DEFAULT_MODEL_CATALOG_TTL_MS);
    this.now = options?.now ?? (() => Date.now());
  }

  reset(): void {
    this.state = null;
    this.inFlight = null;
  }

  getCurrentState(scopeKey?: string): ModelCatalogFetchResult | null {
    if (!this.state) return null;
    if (scopeKey !== undefined && this.state.scopeKey !== scopeKey) return null;
    return cloneResult(this.state);
  }

  async fetch(input: {
    scopeKey: string;
    enterpriseMode: boolean;
    allowCache?: boolean;
    force?: boolean;
    fetcher: () => Promise<RawModelCatalogFetch>;
  }): Promise<ModelCatalogFetchResult> {
    const { scopeKey, enterpriseMode, allowCache = false, force = false, fetcher } = input;

    // Drop stale cache immediately when switching user / organization / mode scope.
    if (this.state && this.state.scopeKey !== scopeKey) {
      this.state = null;
    }

    const nowMs = this.now();
    if (
      allowCache &&
      !force &&
      this.state &&
      this.state.scopeKey === scopeKey &&
      (this.state.status === 'ready' || this.state.status === 'empty') &&
      nowMs - this.state.updatedAt < this.ttlMs
    ) {
      return cloneResult(this.state);
    }

    // Coalesce concurrent requests for the same scope into a single upstream fetch.
    if (this.inFlight && this.inFlight.scopeKey === scopeKey) {
      return cloneResult(await this.inFlight.promise);
    }

    const work = (async (): Promise<ModelCatalogFetchResult> => {
      let raw: RawModelCatalogFetch;
      try {
        raw = await fetcher();
      } catch (error) {
        raw = {
          models: [],
          edgeProviders: new Map(),
          queriedEdgeProviders: enterpriseMode ? 1 : 0,
          succeededEdgeProviders: 0,
          cloudFetchFailed: !enterpriseMode,
          lastError: error,
        };
      }

      // Discard result if scope changed while in flight (e.g. reset or switched org).
      if (this.inFlight?.scopeKey !== scopeKey) {
        return {
          scopeKey,
          status: 'loading',
          models: [],
          edgeProviders: new Map(),
          updatedAt: this.now(),
        };
      }

      const previousForScope = this.state && this.state.scopeKey === scopeKey ? this.state : null;
      const timestamp = this.now();

      // 1. Enterprise mode while Edge plugin has not published list_org_models yet:
      //    Never cache [] as authoritative empty.
      if (enterpriseMode && raw.queriedEdgeProviders === 0) {
        if (previousForScope && previousForScope.models.length > 0) {
          const degraded: ModelCatalogFetchResult = {
            scopeKey,
            status: 'degraded',
            models: [...previousForScope.models],
            edgeProviders: new Map(previousForScope.edgeProviders),
            errorCode: 'provider_not_ready',
            errorMessage: 'Enterprise data gateway plugin is initializing.',
            ...(raw.providerPluginId ? { providerPluginId: raw.providerPluginId } : {}),
            updatedAt: timestamp,
          };
          this.state = degraded;
          return cloneResult(degraded);
        }
        return {
          scopeKey,
          status: 'loading',
          models: [],
          edgeProviders: new Map(),
          errorCode: 'provider_not_ready',
          errorMessage: 'Enterprise data gateway plugin is initializing.',
          ...(raw.providerPluginId ? { providerPluginId: raw.providerPluginId } : {}),
          updatedAt: timestamp,
        };
      }

      // 2. Upstream fetch failed completely for this scope.
      const allEdgeFailed = raw.queriedEdgeProviders > 0 && raw.succeededEdgeProviders === 0;
      const fetchFailed = enterpriseMode ? allEdgeFailed : raw.cloudFetchFailed;
      if (fetchFailed) {
        const errorCode = classifyModelCatalogError(raw.lastError);
        const errorMessage = errorMessageOf(raw.lastError);
        if (errorCode === 'not_connected' || errorCode === 'unauthorized') {
          const unauth: ModelCatalogFetchResult = {
            scopeKey,
            status: 'unauthenticated',
            models: [],
            edgeProviders: new Map(),
            errorCode,
            ...(errorMessage ? { errorMessage } : {}),
            ...(raw.providerPluginId ? { providerPluginId: raw.providerPluginId } : {}),
            updatedAt: timestamp,
          };
          this.state = unauth;
          return cloneResult(unauth);
        }
        if (previousForScope && previousForScope.models.length > 0) {
          const degraded: ModelCatalogFetchResult = {
            scopeKey,
            status: 'degraded',
            models: [...previousForScope.models],
            edgeProviders: new Map(previousForScope.edgeProviders),
            errorCode,
            ...(errorMessage ? { errorMessage } : {}),
            ...(raw.providerPluginId ? { providerPluginId: raw.providerPluginId } : {}),
            updatedAt: timestamp,
          };
          this.state = degraded;
          return cloneResult(degraded);
        }
        const failed: ModelCatalogFetchResult = {
          scopeKey,
          status: 'error',
          models: [],
          edgeProviders: new Map(),
          errorCode,
          ...(errorMessage ? { errorMessage } : {}),
          ...(raw.providerPluginId ? { providerPluginId: raw.providerPluginId } : {}),
          updatedAt: timestamp,
        };
        this.state = failed;
        return cloneResult(failed);
      }

      // 3. Authoritative success (may be non-empty or empty).
      const resolved: ModelCatalogFetchResult = {
        scopeKey,
        status: raw.models.length > 0 ? 'ready' : 'empty',
        models: [...raw.models],
        edgeProviders: new Map(raw.edgeProviders),
        updatedAt: timestamp,
      };
      this.state = resolved;
      return cloneResult(resolved);
    })();

    this.inFlight = { scopeKey, promise: work };
    try {
      return await work;
    } finally {
      if (this.inFlight?.promise === work) {
        this.inFlight = null;
      }
    }
  }
}

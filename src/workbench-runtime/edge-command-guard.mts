const DEFAULT_AUTH_BREAKER_TTL_MS = 15_000;

export function isWorkbenchEdgeAuthError(error: unknown): boolean {
  if (error && typeof error === 'object') {
    const code = (error as { code?: unknown }).code;
    if (code === 'unauthorized' || code === 'not_connected') return true;
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /\b(?:unauthorized|not_connected)\b|session expired|not connected|未连接|会话已过期|请重新连接/i.test(message);
}

function extractErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string') {
    return (error as { code: string }).code;
  }
  return 'unauthorized';
}

export class EdgeCommandGuard {
  private authBreaker: { code: string; message: string; until: number } | null = null;
  private readonly inFlightQueries = new Map<string, Promise<unknown>>();

  constructor(private readonly authBreakerTtlMs = DEFAULT_AUTH_BREAKER_TTL_MS) {}

  resetAuthCircuit(): void {
    this.authBreaker = null;
  }

  getAuthBreakerState(now = Date.now()): { code: string; message: string; until: number } | null {
    if (!this.authBreaker) return null;
    if (now >= this.authBreaker.until) {
      this.authBreaker = null;
      return null;
    }
    return this.authBreaker;
  }

  async run<T>(
    params: {
      workbenchId?: string | null;
      command: Record<string, unknown>;
    },
    execute: () => Promise<T>,
  ): Promise<T> {
    const open = this.getAuthBreakerState();
    if (open) {
      throw Object.assign(new Error(open.message), { code: open.code });
    }

    const commandType = typeof params.command?.type === 'string' ? params.command.type : '';
    const dedupKey =
      commandType === 'items.query'
        ? `${params.workbenchId ?? ''}\0${JSON.stringify(params.command)}`
        : null;

    if (dedupKey) {
      const existing = this.inFlightQueries.get(dedupKey);
      if (existing) {
        return (await existing) as T;
      }
    }

    const work = (async () => {
      try {
        const result = await execute();
        this.authBreaker = null;
        return result;
      } catch (error) {
        if (isWorkbenchEdgeAuthError(error)) {
          const message =
            error instanceof Error && error.message.trim()
              ? error.message
              : 'Seed Edge session expired. Please reconnect.';
          this.authBreaker = {
            code: extractErrorCode(error),
            message,
            until: Date.now() + this.authBreakerTtlMs,
          };
        }
        throw error;
      }
    })();

    if (dedupKey) {
      this.inFlightQueries.set(dedupKey, work);
      void work
        .finally(() => {
          if (this.inFlightQueries.get(dedupKey) === work) {
            this.inFlightQueries.delete(dedupKey);
          }
        })
        .catch(() => undefined);
    }

    return await work;
  }
}

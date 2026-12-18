import type { ExtensionFactory, SettingsManager } from '@earendil-works/pi-coding-agent';

export interface CompactionPolicy {
  triggerTokens: number;
  keepRecentTokens: number;
  summaryReserveTokens: number;
  maxConsecutiveThresholdFailures?: number;
  thresholdFailureCooldownMs?: number;
  now?: () => number;
}

export const defaultCompactionPolicy: Readonly<CompactionPolicy> = {
  triggerTokens: 200_000,
  keepRecentTokens: 20_000,
  summaryReserveTokens: 16_384,
  maxConsecutiveThresholdFailures: 2,
  thresholdFailureCooldownMs: 5 * 60_000,
};

const responseReserveTokens = 16_384;

/** Configure Pi's native compaction without changing the model's real context window. */
export function createCompactionPolicyExtension(
  settings: SettingsManager,
  policy: Readonly<CompactionPolicy> = defaultCompactionPolicy,
): ExtensionFactory {
  return (pi) => {
    const maxFailures = policy.maxConsecutiveThresholdFailures ?? 2;
    const cooldownMs = policy.thresholdFailureCooldownMs ?? 5 * 60_000;
    const now = policy.now ?? Date.now;
    let consecutiveThresholdFailures = 0;
    let thresholdPausedUntil = 0;

    const resetFailureState = () => {
      consecutiveThresholdFailures = 0;
      thresholdPausedUntil = 0;
    };

    const configureThreshold = (contextWindow: number) => {
      settings.applyOverrides({
        compaction: {
          // Pi checks tokens > contextWindow - reserveTokens. Include the exact
          // trigger token, while retaining its response headroom on smaller models.
          reserveTokens: Math.max(responseReserveTokens, contextWindow - policy.triggerTokens + 1),
          keepRecentTokens: policy.keepRecentTokens,
        },
      });
    };
    pi.on('session_start', (_event, ctx) => {
      resetFailureState();
      configureThreshold(ctx.model?.contextWindow ?? 0);
    });
    pi.on('model_select', (event) => {
      resetFailureState();
      configureThreshold(event.model.contextWindow);
    });
    pi.on('session_compact', () => {
      resetFailureState();
    });
    pi.on('session_compact_failed', (event) => {
      if (event.reason !== 'threshold' || event.aborted) return;
      consecutiveThresholdFailures += 1;
      if (maxFailures > 0 && consecutiveThresholdFailures >= maxFailures) {
        thresholdPausedUntil = now() + cooldownMs;
      }
    });
    pi.on('session_before_compact', (event) => {
      if (event.reason === 'threshold' && thresholdPausedUntil > 0) {
        if (now() < thresholdPausedUntil) {
          return { cancel: true };
        }
        thresholdPausedUntil = 0;
        consecutiveThresholdFailures = Math.max(0, maxFailures - 1);
      }
      // Pi uses reserveTokens to budget summaries. Only replace the prepared request's settings;
      // the session keeps its independent threshold.
      event.preparation.settings = {
        ...event.preparation.settings,
        reserveTokens: policy.summaryReserveTokens,
      };
    });
  };
}

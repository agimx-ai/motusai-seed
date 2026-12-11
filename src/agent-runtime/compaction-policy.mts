import type { ExtensionFactory, SettingsManager } from '@earendil-works/pi-coding-agent';

export interface CompactionPolicy {
  triggerTokens: number;
  keepRecentTokens: number;
  summaryReserveTokens: number;
}

export const defaultCompactionPolicy: Readonly<CompactionPolicy> = {
  triggerTokens: 200_000,
  keepRecentTokens: 20_000,
  summaryReserveTokens: 16_384,
};

const responseReserveTokens = 16_384;

/** Configure Pi's native compaction without changing the model's real context window. */
export function createCompactionPolicyExtension(
  settings: SettingsManager,
  policy: Readonly<CompactionPolicy> = defaultCompactionPolicy,
): ExtensionFactory {
  return (pi) => {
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
    pi.on('session_start', (_event, ctx) => configureThreshold(ctx.model?.contextWindow ?? 0));
    pi.on('model_select', (event) => configureThreshold(event.model.contextWindow));
    pi.on('session_before_compact', (event) => {
      // Pi uses reserveTokens to budget summaries. Only replace the prepared request's settings;
      // the session keeps its independent threshold.
      event.preparation.settings = {
        ...event.preparation.settings,
        reserveTokens: policy.summaryReserveTokens,
      };
    });
  };
}

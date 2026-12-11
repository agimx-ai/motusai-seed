import { SettingsManager } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';
import { createCompactionPolicyExtension, defaultCompactionPolicy } from './compaction-policy.mjs';

describe('compaction policy extension', () => {
  it('configures reserveTokens on session_start and model_select while resetting summary budget on compact', () => {
    const settings = SettingsManager.inMemory({ compaction: { enabled: true } });
    const handlers = new Map<string, (event: any, ctx?: any) => void>();
    const pi = {
      on(event: string, handler: (event: any, ctx?: any) => void) {
        handlers.set(event, handler);
      },
    } as any;

    createCompactionPolicyExtension(settings)(pi);

    handlers.get('session_start')?.({}, { model: { contextWindow: 1_000_000 } });
    expect(settings.getCompactionSettings().reserveTokens).toBe(1_000_000 - defaultCompactionPolicy.triggerTokens + 1);
    expect(settings.getCompactionSettings().keepRecentTokens).toBe(defaultCompactionPolicy.keepRecentTokens);

    handlers.get('model_select')?.({ model: { contextWindow: 128_000 } });
    expect(settings.getCompactionSettings().reserveTokens).toBe(16_384);

    const compactEvent = { preparation: { settings: { reserveTokens: 900_000 } } };
    handlers.get('session_before_compact')?.(compactEvent);
    expect(compactEvent.preparation.settings.reserveTokens).toBe(defaultCompactionPolicy.summaryReserveTokens);
  });
});

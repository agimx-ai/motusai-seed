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

  it('circuit-breaks repeated threshold compaction failures while never blocking overflow or manual compactions', () => {
    const settings = SettingsManager.inMemory({ compaction: { enabled: true } });
    const handlers = new Map<string, (event: any, ctx?: any) => any>();
    const pi = {
      on(event: string, handler: (event: any, ctx?: any) => any) {
        handlers.set(event, handler);
      },
    } as any;
    let currentTime = 10_000;

    createCompactionPolicyExtension(settings, {
      ...defaultCompactionPolicy,
      maxConsecutiveThresholdFailures: 2,
      thresholdFailureCooldownMs: 300_000,
      now: () => currentTime,
    })(pi);

    handlers.get('session_start')?.({}, { model: { contextWindow: 128_000 } });

    // Aborted compaction does not count toward failure threshold
    handlers.get('session_compact_failed')?.({ reason: 'threshold', aborted: true });
    expect(handlers.get('session_before_compact')?.({
      reason: 'threshold',
      preparation: { settings: { reserveTokens: 16_384 } },
    })).toBeUndefined();

    // Two consecutive non-aborted threshold failures trigger cooldown
    handlers.get('session_compact_failed')?.({ reason: 'threshold', aborted: false, errorMessage: 'length' });
    expect(handlers.get('session_before_compact')?.({
      reason: 'threshold',
      preparation: { settings: { reserveTokens: 16_384 } },
    })).toBeUndefined();

    handlers.get('session_compact_failed')?.({ reason: 'threshold', aborted: false, errorMessage: 'length' });
    expect(handlers.get('session_before_compact')?.({
      reason: 'threshold',
      preparation: { settings: { reserveTokens: 16_384 } },
    })).toEqual({ cancel: true });

    // Overflow and manual compactions remain allowed during cooldown
    const overflowEvent = { reason: 'overflow', preparation: { settings: { reserveTokens: 16_384 } } };
    expect(handlers.get('session_before_compact')?.(overflowEvent)).toBeUndefined();
    expect(overflowEvent.preparation.settings.reserveTokens).toBe(defaultCompactionPolicy.summaryReserveTokens);

    const manualEvent = { reason: 'manual', preparation: { settings: { reserveTokens: 16_384 } } };
    expect(handlers.get('session_before_compact')?.(manualEvent)).toBeUndefined();

    // After cooldown expires, one probe is allowed and re-opens circuit if it fails again
    currentTime += 300_001;
    const probeEvent = { reason: 'threshold', preparation: { settings: { reserveTokens: 16_384 } } };
    expect(handlers.get('session_before_compact')?.(probeEvent)).toBeUndefined();
    handlers.get('session_compact_failed')?.({ reason: 'threshold', aborted: false, errorMessage: 'length' });
    expect(handlers.get('session_before_compact')?.({
      reason: 'threshold',
      preparation: { settings: { reserveTokens: 16_384 } },
    })).toEqual({ cancel: true });

    // Successful compaction or model switch resets failure tracking
    handlers.get('session_compact')?.({});
    expect(handlers.get('session_before_compact')?.({
      reason: 'threshold',
      preparation: { settings: { reserveTokens: 16_384 } },
    })).toBeUndefined();
  });
});

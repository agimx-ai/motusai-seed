import { describe, expect, it } from 'vitest';
import { defaultFeatureFlags, isFeatureFlagEnabled, mergeFeatureFlags } from '../../shared/feature-flags';
import { useFeatureFlag } from './useFeatureFlag';

describe('useFeatureFlag', () => {
  it('defaults to false when flags are absent or omitted', () => {
    expect(useFeatureFlag(undefined, 'xiaohei')).toBe(false);
    expect(useFeatureFlag(undefined, 'meeting')).toBe(false);
    expect(useFeatureFlag(null, 'workmate')).toBe(false);
    expect(useFeatureFlag(null, 'delegate')).toBe(false);
    expect(useFeatureFlag({}, 'meeting')).toBe(false);
    expect(useFeatureFlag({}, 'delegate')).toBe(false);
    expect(defaultFeatureFlags()).toEqual({ xiaohei: false, meeting: false, workmate: false, delegate: false });
  });

  it('reflects evaluated Cloud flag values independently per feature', () => {
    const flags = mergeFeatureFlags({ xiaohei: true, meeting: false, workmate: true, delegate: true });
    expect(useFeatureFlag(flags, 'xiaohei')).toBe(true);
    expect(useFeatureFlag(flags, 'meeting')).toBe(false);
    expect(useFeatureFlag(flags, 'workmate')).toBe(true);
    expect(useFeatureFlag(flags, 'delegate')).toBe(true);
    expect(isFeatureFlagEnabled(mergeFeatureFlags({ meeting: true }), 'meeting')).toBe(true);
    expect(isFeatureFlagEnabled(mergeFeatureFlags({ meeting: true }), 'xiaohei')).toBe(false);
    expect(isFeatureFlagEnabled(mergeFeatureFlags({ meeting: true }), 'workmate')).toBe(false);
    expect(isFeatureFlagEnabled(mergeFeatureFlags({ meeting: true }), 'delegate')).toBe(false);
  });
});

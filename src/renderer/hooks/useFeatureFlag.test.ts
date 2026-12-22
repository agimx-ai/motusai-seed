import { describe, expect, it } from 'vitest';
import { defaultFeatureFlags, isFeatureFlagEnabled, mergeFeatureFlags } from '../../shared/feature-flags';
import { useFeatureFlag } from './useFeatureFlag';

describe('useFeatureFlag', () => {
  it('defaults to false when flags are absent or omitted', () => {
    expect(useFeatureFlag(undefined, 'meeting')).toBe(false);
    expect(useFeatureFlag(null, 'meeting')).toBe(false);
    expect(useFeatureFlag({}, 'meeting')).toBe(false);
    expect(defaultFeatureFlags()).toEqual({ meeting: false });
  });

  it('reflects evaluated Cloud flag values', () => {
    expect(useFeatureFlag({ meeting: true }, 'meeting')).toBe(true);
    expect(useFeatureFlag({ meeting: false }, 'meeting')).toBe(false);
    expect(isFeatureFlagEnabled(mergeFeatureFlags({ meeting: true }), 'meeting')).toBe(true);
  });
});

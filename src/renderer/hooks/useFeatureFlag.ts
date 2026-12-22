import {
  isFeatureFlagEnabled,
  type FeatureFlagKey,
  type FeatureFlagValues,
} from '../../shared/feature-flags';

export function useFeatureFlag(
  flags: Readonly<FeatureFlagValues> | null | undefined,
  key: FeatureFlagKey,
): boolean {
  return isFeatureFlagEnabled(flags, key);
}

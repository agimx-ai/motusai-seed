import { z } from 'zod';
import featureFlagRegistry from './feature-flags-registry.json';

export type FeatureFlagRegistryEntry = (typeof featureFlagRegistry.flags)[number];
export type FeatureFlagKey = FeatureFlagRegistryEntry['key'];
export type FeatureFlagValues = Record<string, boolean>;

/**
 * Client-side feature flag defaults derived from `src/shared/feature-flags-registry.json`.
 * Flags default to fail-closed (`false`) until Cloud evaluates and enables them for the signed-in account.
 */
export const FEATURE_FLAG_DEFAULTS: Readonly<Record<FeatureFlagKey, boolean>> = Object.fromEntries(
  featureFlagRegistry.flags.map((entry) => [entry.key, entry.default_value]),
) as Record<FeatureFlagKey, boolean>;

export const featureFlagKeySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_.-]{1,63}$/)
  .max(64);

export const clientFeatureFlagsResponseSchema = z.object({
  evaluated_at: z.string().datetime(),
  flags: z.record(featureFlagKeySchema, z.boolean()),
});

export type ClientFeatureFlagsResponse = z.infer<typeof clientFeatureFlagsResponseSchema>;

export const cachedFeatureFlagsSchema = z.object({
  ownerUserId: z.string().min(1),
  evaluatedAt: z.string().datetime(),
  flags: z.record(featureFlagKeySchema, z.boolean()),
});

export type CachedFeatureFlags = z.infer<typeof cachedFeatureFlagsSchema>;

export function defaultFeatureFlags(): FeatureFlagValues {
  return { ...FEATURE_FLAG_DEFAULTS };
}

export function mergeFeatureFlags(remote?: Readonly<Record<string, boolean>> | null): FeatureFlagValues {
  if (!remote) return defaultFeatureFlags();
  return {
    ...FEATURE_FLAG_DEFAULTS,
    ...remote,
  };
}

export function isFeatureFlagEnabled(
  flags: Readonly<Record<string, boolean>> | null | undefined,
  key: FeatureFlagKey,
): boolean {
  if (flags && typeof flags[key] === 'boolean') return flags[key];
  return FEATURE_FLAG_DEFAULTS[key];
}

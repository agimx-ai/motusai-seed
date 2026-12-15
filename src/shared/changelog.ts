import { z } from 'zod';

export const changelogChangeTypeSchema = z.enum(['added', 'improved', 'fixed', 'changed']);

export const changelogItemSchema = z.object({
  type: changelogChangeTypeSchema,
  title: z.string().trim().min(1).max(120).optional(),
  text: z.string().trim().min(1).max(1200),
});

const localizedString = (max: number) =>
  z.object({
    'zh-CN': z.string().trim().max(max),
    'en-US': z.string().trim().max(max),
  });

const localizedItems = z.object({
  'zh-CN': z.array(changelogItemSchema).max(100),
  'en-US': z.array(changelogItemSchema).max(100),
});

const localizedNotes = z
  .object({
    'zh-CN': z.array(z.string().trim().min(1).max(800)).max(20),
    'en-US': z.array(z.string().trim().min(1).max(800)).max(20),
  })
  .default({ 'zh-CN': [], 'en-US': [] });

export const changelogVersionSchema = z.object({
  version: z.string().trim().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/),
  anchor: z.string().trim().min(1).max(160),
  url: z.url().max(2000),
  summary: localizedString(1000),
  items: localizedItems,
  notes: localizedNotes,
});

export const changelogFeedSchema = z.object({
  schema_version: z.literal(1),
  generated_at: z.string().trim().min(1).max(100),
  changelog_url: z.url().max(2000),
  versions: z.array(changelogVersionSchema).max(200),
});

export type SeedChangelogChangeType = z.infer<typeof changelogChangeTypeSchema>;
export type SeedChangelogItem = z.infer<typeof changelogItemSchema>;
export type SeedChangelogRelease = z.infer<typeof changelogVersionSchema>;
export type SeedChangelogFeed = z.infer<typeof changelogFeedSchema>;

export type SeedWhatsNewState = {
  currentVersion: string;
  previousVersion: string;
  changelogUrl: string;
  releases: SeedChangelogRelease[];
};

type ParsedSemver = {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
};

function parseSemver(raw: string): ParsedSemver | null {
  const match = raw.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

function compareIdentifiers(a: string, b: string): number {
  const aNum = /^\d+$/.test(a);
  const bNum = /^\d+$/.test(b);
  if (aNum && bNum) return Number(a) - Number(b);
  if (aNum) return -1;
  if (bNum) return 1;
  return a === b ? 0 : a < b ? -1 : 1;
}

/**
 * Compares two semantic version strings (`< 0` when a < b, `0` when equal, `> 0` when a > b).
 */
export function compareSeedVersions(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a === b ? 0 : a < b ? -1 : 1;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const max = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < max; i += 1) {
    if (i >= pa.prerelease.length) return -1;
    if (i >= pb.prerelease.length) return 1;
    const diff = compareIdentifiers(pa.prerelease[i]!, pb.prerelease[i]!);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Selects releases strictly newer than `previousVersion` and up to `currentVersion`, sorted newest-first.
 */
export function selectUpgradeReleases(
  releases: readonly SeedChangelogRelease[],
  previousVersion: string,
  currentVersion: string,
): SeedChangelogRelease[] {
  return releases
    .filter(
      (release) =>
        compareSeedVersions(release.version, previousVersion) > 0 &&
        compareSeedVersions(release.version, currentVersion) <= 0,
    )
    .sort((a, b) => compareSeedVersions(b.version, a.version));
}

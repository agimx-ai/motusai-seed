import { WORKBENCH_APP_ID_REGEX, type WorkbenchManifestAppEntry } from '@motus-ai/seed-sdk/workbench/contracts';

/**
 * Resolves a collision-safe workbench appId when creating or importing an app
 * inside an active organization scope.
 * - Imports matching the exact same organization keep `requestedId` (in-place update).
 * - Cross-organization imports, create collisions, or invalid IDs receive a fresh
 *   org-scoped or numeric-suffixed ID conforming to `WORKBENCH_APP_ID_REGEX` (max 48 chars).
 */
export function resolveScopedAppIdForCreateOrImport(
  requestedId: string,
  manifestApps: readonly WorkbenchManifestAppEntry[],
  scopeOrgId: string | null,
  mode: 'create' | 'import',
): string {
  const existing = manifestApps.find((item) => item.id === requestedId);
  if (!existing) return requestedId;

  const existingOrg = existing.organizationId?.trim() || null;
  const targetOrg = scopeOrgId?.trim() || null;
  if (mode === 'import' && existingOrg === targetOrg) {
    return requestedId;
  }

  const usedIds = new Set(manifestApps.map((item) => item.id));
  const normalizedBase = requestedId
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const base = /^[a-z]/.test(normalizedBase) ? normalizedBase : `app-${normalizedBase || 'workbench'}`;

  const withSuffix = (suffix: string): string | null => {
    const maxBaseLen = 48 - suffix.length;
    if (maxBaseLen < 1) return null;
    const prefix = base.slice(0, maxBaseLen).replace(/-+$/g, '');
    if (!prefix || !/^[a-z]/.test(prefix)) return null;
    const candidate = `${prefix}${suffix}`;
    return WORKBENCH_APP_ID_REGEX.test(candidate) ? candidate : null;
  };

  if (targetOrg) {
    const shortOrg = targetOrg.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 6);
    if (shortOrg) {
      const orgCandidate = withSuffix(`-${shortOrg}`);
      if (orgCandidate && !usedIds.has(orgCandidate)) return orgCandidate;
      for (let i = 2; i < 1000; i += 1) {
        const numberedOrgCandidate = withSuffix(`-${shortOrg}-${i}`);
        if (numberedOrgCandidate && !usedIds.has(numberedOrgCandidate)) return numberedOrgCandidate;
      }
    }
  }

  for (let i = 2; i < 1000; i += 1) {
    const candidate = withSuffix(`-${i}`);
    if (candidate && !usedIds.has(candidate)) return candidate;
  }
  throw new Error(`Unable to allocate unique workbench appId from ${requestedId}`);
}

/**
 * Returns `existingEntry` only when it belongs to the same organization scope
 * as the target publish operation so cloud bindings and folders never leak across orgs.
 */
export function selectSameOrgManifestEntry(
  existingEntry: WorkbenchManifestAppEntry | undefined,
  organizationIdOverride?: string | null,
): WorkbenchManifestAppEntry | undefined {
  if (!existingEntry) return undefined;
  const overrideOrg = organizationIdOverride?.trim() || '';
  const entryOrg = existingEntry.organizationId?.trim() || '';
  if (!overrideOrg || !entryOrg || overrideOrg === entryOrg) {
    return existingEntry;
  }
  return undefined;
}

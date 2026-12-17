import { describe, expect, it } from 'vitest';
import type { WorkbenchManifestAppEntry } from '@motus-ai/seed-sdk/workbench/contracts';
import { resolveScopedAppIdForCreateOrImport, selectSameOrgManifestEntry } from './scoped-app-id';

const ORG_AGIMX = 'ed8f512e-8aa9-4665-82e6-faa2ca9999a9';
const ORG_SINNO = '8478eda8-e333-4a7f-85ea-100f6eb30379';

function makeApp(overrides: Partial<WorkbenchManifestAppEntry>): WorkbenchManifestAppEntry {
  return {
    id: 'app-sinno-presched',
    name: 'AI 交互式预排产沙盘',
    description: '',
    icon: 'calendar',
    pinned: false,
    order: 0,
    updatedAt: '2026-12-12T00:00:00.000Z',
    ...overrides,
  };
}

describe('cross-org workbench appId isolation helpers', () => {
  it('keeps the original appId when re-importing into the same organization', () => {
    const apps = [makeApp({ id: 'app-sinno-presched', organizationId: ORG_AGIMX })];
    expect(resolveScopedAppIdForCreateOrImport('app-sinno-presched', apps, ORG_AGIMX, 'import')).toBe(
      'app-sinno-presched',
    );
  });

  it('allocates a distinct org-scoped appId when importing the same archive into another organization', () => {
    const apps = [makeApp({ id: 'app-sinno-presched', organizationId: ORG_AGIMX })];
    const nextId = resolveScopedAppIdForCreateOrImport('app-sinno-presched', apps, ORG_SINNO, 'import');
    expect(nextId).toBe('app-sinno-presched-8478ed');
    expect(nextId).not.toBe('app-sinno-presched');

    const withBoth = [
      ...apps,
      makeApp({ id: nextId, organizationId: ORG_SINNO }),
    ];
    const secondImportSameSinno = resolveScopedAppIdForCreateOrImport('app-sinno-presched', withBoth, ORG_SINNO, 'import');
    expect(secondImportSameSinno).toBe('app-sinno-presched-8478ed-2');
  });

  it('handles max-length (48-char) IDs without exceeding WORKBENCH_APP_ID_REGEX limit', () => {
    const longId = 'a'.repeat(48);
    const apps = [makeApp({ id: longId, organizationId: ORG_AGIMX })];
    const nextId = resolveScopedAppIdForCreateOrImport(longId, apps, ORG_SINNO, 'import');
    expect(nextId.length).toBeLessThanOrEqual(48);
    expect(nextId).toMatch(/^[a-z][a-z0-9-]{1,47}$/);
  });

  it('allocates a new appId on create collisions and blocks cross-org cloud binding inheritance', () => {
    const existingAgimx = makeApp({
      id: 'app-demo',
      organizationId: ORG_AGIMX,
      cloud: {
        workbenchId: 'wb-agimx-1',
        role: 'owner',
        permission: 'owner',
        dataAccess: 'read_write',
        headSeq: 3,
        isFork: false,
      },
    });
    const nextCreateId = resolveScopedAppIdForCreateOrImport('app-demo', [existingAgimx], ORG_SINNO, 'create');
    expect(nextCreateId).toBe('app-demo-8478ed');

    expect(selectSameOrgManifestEntry(existingAgimx, ORG_AGIMX)).toBe(existingAgimx);
    expect(selectSameOrgManifestEntry(existingAgimx, ORG_SINNO)).toBeUndefined();
  });

  it('supports same-org copy vs overwrite conflict strategies and blocks overwriting shared workbenches', () => {
    const ownedApp = makeApp({
      id: 'app-sinno-presched',
      organizationId: ORG_AGIMX,
      cloud: {
        workbenchId: 'wb-1',
        role: 'owner',
        permission: 'owner',
        dataAccess: 'read_write',
        headSeq: 2,
        isFork: false,
      },
    });
    const sharedApp = makeApp({
      id: 'app-shared-view',
      organizationId: ORG_AGIMX,
      cloud: {
        workbenchId: 'wb-2',
        role: 'shared',
        permission: 'view_only',
        dataAccess: 'read',
        headSeq: 1,
        isFork: false,
      },
    });

    // Explicit copy in the same org allocates a clean numeric suffix
    expect(resolveScopedAppIdForCreateOrImport('app-sinno-presched', [ownedApp], ORG_AGIMX, 'import', 'copy')).toBe(
      'app-sinno-presched-2',
    );
    expect(
      resolveScopedAppIdForCreateOrImport(
        'app-sinno-presched',
        [ownedApp, makeApp({ id: 'app-sinno-presched-2', organizationId: ORG_AGIMX })],
        ORG_AGIMX,
        'import',
        'copy',
      ),
    ).toBe('app-sinno-presched-3');

    // Overwrite on owned same-org app keeps the original ID
    expect(
      resolveScopedAppIdForCreateOrImport('app-sinno-presched', [ownedApp], ORG_AGIMX, 'import', 'overwrite'),
    ).toBe('app-sinno-presched');

    // Shared read-only app never allows in-place overwrite even if requested
    expect(resolveScopedAppIdForCreateOrImport('app-shared-view', [sharedApp], ORG_AGIMX, 'import', 'overwrite')).toBe(
      'app-shared-view-2',
    );
  });
});

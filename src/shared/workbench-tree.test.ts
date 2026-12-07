import { describe, expect, it } from 'vitest';
import type {
  WorkbenchManifestAppEntry,
  WorkbenchManifestFolderEntry,
} from '@motus-ai/seed-sdk/workbench/contracts';
import {
  buildWorkbenchSidebarTree,
  canCreateSubfolderUnder,
  canPlaceFolderUnder,
  computeWorkbenchDropReorder,
  deleteFolderReparenting,
  getFolderDepth,
  isFolderDescendant,
  validateFolderTree,
} from './workbench-tree';

function makeFolder(
  id: string,
  name: string,
  parentId?: string | null,
  order = 0,
): WorkbenchManifestFolderEntry {
  return {
    id,
    name,
    ...(parentId ? { parentId } : {}),
    order,
    updatedAt: '2026-12-07T00:00:00Z',
  };
}

function makeApp(
  id: string,
  name: string,
  opts?: Partial<WorkbenchManifestAppEntry>,
): WorkbenchManifestAppEntry {
  return {
    id,
    name,
    description: '',
    icon: 'layout-grid',
    pinned: false,
    order: 0,
    updatedAt: '2026-12-07T00:00:00Z',
    ...opts,
  };
}

describe('workbench-tree pure logic', () => {
  it('enforces max 5 folder nesting levels and prevents cycles', () => {
    const folders = [
      makeFolder('f1', 'L1', null, 0),
      makeFolder('f2', 'L2', 'f1', 0),
      makeFolder('f3', 'L3', 'f2', 0),
      makeFolder('f4', 'L4', 'f3', 0),
      makeFolder('f5', 'L5', 'f4', 0),
    ];

    expect(getFolderDepth(folders, 'f1')).toBe(0);
    expect(getFolderDepth(folders, 'f5')).toBe(4);
    expect(validateFolderTree(folders)).toBeNull();
    expect(canCreateSubfolderUnder(folders, 'f4')).toBe(true);
    expect(canCreateSubfolderUnder(folders, 'f5')).toBe(false);

    expect(isFolderDescendant(folders, 'f1', 'f5')).toBe(true);
    expect(isFolderDescendant(folders, 'f5', 'f1')).toBe(false);
    expect(canPlaceFolderUnder(folders, 'f2', 'f4')).toBe(false);
    expect(canPlaceFolderUnder(folders, 'f2', 'f2')).toBe(false);

    const otherRoot = makeFolder('other', 'Other', null, 1);
    const otherChild = makeFolder('other-child', 'Other Child', 'other', 0);
    const combined = [...folders, otherRoot, otherChild];
    // f3 subtree height is 2 (f3->f4->f5), placing under other-child (depth 1 -> newDepth 2): 2+2=4 < 5 => valid
    expect(canPlaceFolderUnder(combined, 'f3', 'other-child')).toBe(true);
    // f2 subtree height is 3, placing under other-child (newDepth 2): 2+3=5 => exceeds max 5
    expect(canPlaceFolderUnder(combined, 'f2', 'other-child')).toBe(false);
  });

  it('re-parents direct child folders and apps when deleting a non-empty folder', () => {
    const folders = [
      makeFolder('parent', 'Parent', null, 0),
      makeFolder('target', 'Target', 'parent', 0),
      makeFolder('child', 'Child Folder', 'target', 0),
    ];
    const apps = [
      makeApp('app-in-target', 'App in Target', { folderId: 'target', order: 0 }),
      makeApp('app-in-child', 'App in Child', { folderId: 'child', order: 0 }),
    ];

    const res = deleteFolderReparenting(folders, apps, 'target');
    expect(res.folders.map((f) => ({ id: f.id, parentId: f.parentId }))).toEqual([
      { id: 'parent', parentId: undefined },
      { id: 'child', parentId: 'parent' },
    ]);
    expect(res.apps.find((a) => a.id === 'app-in-target')?.folderId).toBe('parent');
    expect(res.apps.find((a) => a.id === 'app-in-child')?.folderId).toBe('child');

    // Deleting top-level folder moves direct children back to root
    const rootDelete = deleteFolderReparenting(res.folders, res.apps, 'parent');
    expect(rootDelete.folders.map((f) => f.id)).toEqual(['child']);
    expect(rootDelete.folders[0]?.parentId).toBeUndefined();
    expect(rootDelete.apps.find((a) => a.id === 'app-in-target')?.folderId).toBeUndefined();
  });

  it('keeps pinned apps at top globally and auto-expands matching ancestor folders on search', () => {
    const folders = [
      makeFolder('ops', 'Ops', null, 0),
      makeFolder('recon', 'Reconciliation', 'ops', 0),
      makeFolder('empty-f', 'Archive', null, 1),
    ];
    const apps = [
      makeApp('pinned-inside', 'Pinned Ops', { pinned: true, folderId: 'ops', updatedAt: '2026-12-01T00:00:00Z' }),
      makeApp('deep-match', 'Ledger Sync', { folderId: 'recon', updatedAt: '2026-12-02T00:00:00Z' }),
      makeApp('root-app', 'Timer', { updatedAt: '2026-12-03T00:00:00Z' }),
    ];

    const fullTree = buildWorkbenchSidebarTree({ folders, apps, sortMode: 'recent', searchQuery: '', locale: 'en' });
    expect(fullTree.pinnedApps.map((a) => a.id)).toEqual(['pinned-inside']);
    expect(fullTree.rootFolders.map((n) => n.folder.id)).toEqual(['ops', 'empty-f']);
    expect(fullTree.rootFolders[0]?.apps).toHaveLength(0);
    expect(fullTree.rootFolders[0]?.childFolders[0]?.apps.map((a) => a.id)).toEqual(['deep-match']);
    expect(fullTree.rootApps.map((a) => a.id)).toEqual(['root-app']);

    const searchTree = buildWorkbenchSidebarTree({
      folders,
      apps,
      sortMode: 'recent',
      searchQuery: 'ledger',
      locale: 'en',
    });
    expect(searchTree.pinnedApps).toHaveLength(0);
    expect(searchTree.rootApps).toHaveLength(0);
    expect(searchTree.rootFolders.map((n) => n.folder.id)).toEqual(['ops']);
    expect(searchTree.autoExpandedFolderIds.has('ops')).toBe(true);
    expect(searchTree.autoExpandedFolderIds.has('recon')).toBe(true);
  });

  it('computes drag-and-drop into folder, back to root, and manual sibling reorder from recent sort', () => {
    const folders = [makeFolder('f1', 'Finance', null, 0), makeFolder('f2', 'HR', null, 1)];
    const apps = [
      makeApp('a1', 'Newest App', { order: 0, updatedAt: '2026-12-07T03:00:00Z' }),
      makeApp('a2', 'Middle App', { order: 1, updatedAt: '2026-12-07T02:00:00Z' }),
      makeApp('a3', 'Oldest App', { order: 2, updatedAt: '2026-12-07T01:00:00Z' }),
      makeApp('a4', 'In Finance', { folderId: 'f1', order: 0 }),
    ];

    // Move a1 inside f1
    const moveIntoFolder = computeWorkbenchDropReorder({
      folders,
      apps,
      dragged: { kind: 'app', id: 'a1' },
      target: { kind: 'folder', id: 'f1', position: 'inside' },
      sortMode: 'recent',
      locale: 'en',
    });
    expect(moveIntoFolder?.expandFolderId).toBe('f1');
    expect(moveIntoFolder?.appUpdates).toEqual([
      { appId: 'a4', folderId: 'f1', order: 0 },
      { appId: 'a1', folderId: 'f1', order: 1 },
    ]);

    // Move a4 out to root
    const moveToRoot = computeWorkbenchDropReorder({
      folders,
      apps,
      dragged: { kind: 'app', id: 'a4' },
      target: { kind: 'root' },
      sortMode: 'recent',
      locale: 'en',
    });
    expect(moveToRoot?.appUpdates.find((u) => u.appId === 'a4')?.folderId).toBeNull();

    // Drag Oldest App before Newest App -> switches to manual order
    const reorderApps = computeWorkbenchDropReorder({
      folders,
      apps,
      dragged: { kind: 'app', id: 'a3' },
      target: { kind: 'app', id: 'a1', position: 'before' },
      sortMode: 'recent',
      locale: 'en',
    });
    expect(reorderApps?.switchToManual).toBe(true);
    expect(reorderApps?.appUpdates).toEqual([
      { appId: 'a3', folderId: null, order: 0 },
      { appId: 'a1', folderId: null, order: 1 },
      { appId: 'a2', folderId: null, order: 2 },
    ]);

    // Drag folder f2 before f1 -> switches to manual order
    const reorderFolders = computeWorkbenchDropReorder({
      folders,
      apps,
      dragged: { kind: 'folder', id: 'f2' },
      target: { kind: 'folder', id: 'f1', position: 'before' },
      sortMode: 'recent',
      locale: 'en',
    });
    expect(reorderFolders?.switchToManual).toBe(true);
    expect(reorderFolders?.folderUpdates).toEqual([
      { folderId: 'f2', parentId: null, order: 0 },
      { folderId: 'f1', parentId: null, order: 1 },
    ]);
  });
});

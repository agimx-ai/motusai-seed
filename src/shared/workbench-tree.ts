import type {
  WorkbenchManifestAppEntry,
  WorkbenchManifestFolderEntry,
} from '@motus-ai/seed-sdk/workbench/contracts';

export const WORKBENCH_MAX_FOLDER_DEPTH = 5;

export type WorkbenchSortMode = 'manual' | 'recent' | 'name';

export type WorkbenchDragItem = {
  kind: 'app' | 'folder';
  id: string;
};

export type WorkbenchDropTarget =
  | { kind: 'folder'; id: string; position: 'before' | 'inside' | 'after' }
  | { kind: 'app'; id: string; position: 'before' | 'after' }
  | { kind: 'root' };

export type WorkbenchTreeFolderNode = {
  folder: WorkbenchManifestFolderEntry;
  depth: number;
  childFolders: WorkbenchTreeFolderNode[];
  apps: WorkbenchManifestAppEntry[];
};

export type WorkbenchSidebarTree = {
  pinnedApps: WorkbenchManifestAppEntry[];
  rootFolders: WorkbenchTreeFolderNode[];
  rootApps: WorkbenchManifestAppEntry[];
  autoExpandedFolderIds: ReadonlySet<string>;
};

export type WorkbenchFolderOrderUpdate = {
  folderId: string;
  parentId: string | null;
  order: number;
};

export type WorkbenchAppOrderUpdate = {
  appId: string;
  folderId: string | null;
  order: number;
  pinned?: boolean;
};

export type WorkbenchReorderResult = {
  folderUpdates: WorkbenchFolderOrderUpdate[];
  appUpdates: WorkbenchAppOrderUpdate[];
  expandFolderId?: string;
  switchToManual?: boolean;
};

function buildFolderMap(folders: readonly WorkbenchManifestFolderEntry[]) {
  const byId = new Map<string, WorkbenchManifestFolderEntry>();
  for (const folder of folders) byId.set(folder.id, folder);
  return byId;
}

/**
 * Returns the 0-based nesting depth of `folderId` (root folders have depth 0).
 * Returns -1 when `folderId` does not exist or its ancestry forms a cycle.
 */
export function getFolderDepth(folders: readonly WorkbenchManifestFolderEntry[], folderId: string): number {
  const byId = buildFolderMap(folders);
  let current = byId.get(folderId);
  if (!current) return -1;
  const visited = new Set<string>();
  let depth = 0;
  while (current.parentId) {
    if (visited.has(current.id)) return -1;
    visited.add(current.id);
    const parent = byId.get(current.parentId);
    if (!parent) return depth;
    depth += 1;
    current = parent;
  }
  return depth;
}

/**
 * Returns the maximum distance in edges from `folderId` down to any descendant leaf folder (leaf = 0).
 */
export function getFolderSubtreeHeight(folders: readonly WorkbenchManifestFolderEntry[], folderId: string): number {
  const childrenByParent = new Map<string, string[]>();
  for (const folder of folders) {
    if (!folder.parentId) continue;
    const list = childrenByParent.get(folder.parentId) ?? [];
    list.push(folder.id);
    childrenByParent.set(folder.parentId, list);
  }
  const visited = new Set<string>();
  const walk = (id: string): number => {
    if (visited.has(id)) return 0;
    visited.add(id);
    const children = childrenByParent.get(id) ?? [];
    let maxChild = 0;
    for (const childId of children) {
      maxChild = Math.max(maxChild, 1 + walk(childId));
    }
    return maxChild;
  };
  return walk(folderId);
}

/**
 * Returns true if `candidateId` is a strict descendant of `ancestorId`.
 */
export function isFolderDescendant(
  folders: readonly WorkbenchManifestFolderEntry[],
  ancestorId: string,
  candidateId: string,
): boolean {
  if (ancestorId === candidateId) return false;
  const byId = buildFolderMap(folders);
  const visited = new Set<string>();
  let current = byId.get(candidateId);
  while (current?.parentId) {
    if (visited.has(current.id)) return false;
    visited.add(current.id);
    if (current.parentId === ancestorId) return true;
    current = byId.get(current.parentId);
  }
  return false;
}

export function canCreateSubfolderUnder(
  folders: readonly WorkbenchManifestFolderEntry[],
  parentId: string | null | undefined,
): boolean {
  if (!parentId) return true;
  const parentDepth = getFolderDepth(folders, parentId);
  return parentDepth >= 0 && parentDepth + 1 < WORKBENCH_MAX_FOLDER_DEPTH;
}

export function canPlaceFolderUnder(
  folders: readonly WorkbenchManifestFolderEntry[],
  folderId: string,
  targetParentId: string | null,
): boolean {
  const byId = buildFolderMap(folders);
  if (!byId.has(folderId)) return false;
  let newDepth = 0;
  if (targetParentId !== null) {
    if (targetParentId === folderId) return false;
    if (!byId.has(targetParentId)) return false;
    if (isFolderDescendant(folders, folderId, targetParentId)) return false;
    const parentDepth = getFolderDepth(folders, targetParentId);
    if (parentDepth < 0) return false;
    newDepth = parentDepth + 1;
  }
  const subtreeHeight = getFolderSubtreeHeight(folders, folderId);
  return newDepth + subtreeHeight < WORKBENCH_MAX_FOLDER_DEPTH;
}

export function validateFolderTree(folders: readonly WorkbenchManifestFolderEntry[]): string | null {
  const byId = buildFolderMap(folders);
  for (const folder of folders) {
    if (folder.parentId) {
      if (folder.parentId === folder.id) return `Folder "${folder.id}" cannot be its own parent.`;
      if (!byId.has(folder.parentId)) return `Parent folder not found: ${folder.parentId}`;
    }
    const depth = getFolderDepth(folders, folder.id);
    if (depth < 0) return `Circular folder reference detected near "${folder.id}".`;
    if (depth >= WORKBENCH_MAX_FOLDER_DEPTH) {
      return `Folder nesting cannot exceed ${WORKBENCH_MAX_FOLDER_DEPTH} levels.`;
    }
  }
  return null;
}

function compareFolders(
  a: WorkbenchManifestFolderEntry,
  b: WorkbenchManifestFolderEntry,
  sortMode: WorkbenchSortMode,
  locale: string,
): number {
  if (sortMode === 'name') {
    return a.name.localeCompare(b.name, locale) || a.order - b.order || a.id.localeCompare(b.id);
  }
  return a.order - b.order || a.name.localeCompare(b.name, locale) || a.id.localeCompare(b.id);
}

function compareApps(
  a: WorkbenchManifestAppEntry,
  b: WorkbenchManifestAppEntry,
  sortMode: WorkbenchSortMode,
  locale: string,
): number {
  if (sortMode === 'name') {
    return a.name.localeCompare(b.name, locale) || a.order - b.order || a.id.localeCompare(b.id);
  }
  if (sortMode === 'recent') {
    return (
      (b.updatedAt || '').localeCompare(a.updatedAt || '') ||
      a.order - b.order ||
      a.name.localeCompare(b.name, locale) ||
      a.id.localeCompare(b.id)
    );
  }
  return a.order - b.order || a.name.localeCompare(b.name, locale) || a.id.localeCompare(b.id);
}

/**
 * Deletes `folderId` while re-parenting its direct child folders and apps
 * to the deleted folder's parent (or root when it has no parent).
 */
export function deleteFolderReparenting(
  folders: readonly WorkbenchManifestFolderEntry[],
  apps: readonly WorkbenchManifestAppEntry[],
  folderId: string,
): { folders: WorkbenchManifestFolderEntry[]; apps: WorkbenchManifestAppEntry[] } {
  const target = folders.find((folder) => folder.id === folderId);
  if (!target) {
    return { folders: [...folders], apps: [...apps] };
  }
  const replacementParentId = target.parentId ?? null;
  const remainingFolders: WorkbenchManifestFolderEntry[] = folders
    .filter((folder) => folder.id !== folderId)
    .map((folder): WorkbenchManifestFolderEntry =>
      folder.parentId === folderId
        ? replacementParentId
          ? { ...folder, parentId: replacementParentId }
          : (() => {
              const { parentId: _removed, ...rest } = folder;
              return rest;
            })()
        : { ...folder },
    );

  // Normalize sibling folder orders in replacementParentId
  const parentSiblings = remainingFolders
    .filter((folder) => (folder.parentId ?? null) === replacementParentId)
    .sort((a, b) => compareFolders(a, b, 'manual', 'en'));
  const folderOrderById = new Map<string, number>();
  parentSiblings.forEach((folder, idx) => folderOrderById.set(folder.id, idx));
  const normalizedFolders = remainingFolders.map((folder) =>
    folderOrderById.has(folder.id) ? { ...folder, order: folderOrderById.get(folder.id)! } : folder,
  );

  const reparentedApps: WorkbenchManifestAppEntry[] = apps.map((app): WorkbenchManifestAppEntry => {
    if (app.folderId !== folderId) return { ...app };
    if (replacementParentId) return { ...app, folderId: replacementParentId };
    const { folderId: _removed, ...rest } = app;
    return rest;
  });

  // Normalize non-pinned app orders in replacementParentId
  const parentAppSiblings = reparentedApps
    .filter((app) => !app.pinned && (app.folderId ?? null) === replacementParentId)
    .sort((a, b) => compareApps(a, b, 'manual', 'en'));
  const appOrderById = new Map<string, number>();
  parentAppSiblings.forEach((app, idx) => appOrderById.set(app.id, idx));
  const normalizedApps = reparentedApps.map((app) =>
    appOrderById.has(app.id) ? { ...app, order: appOrderById.get(app.id)! } : app,
  );

  return { folders: normalizedFolders, apps: normalizedApps };
}

function normalizedEffectiveParentId(
  folder: WorkbenchManifestFolderEntry,
  folderById: ReadonlyMap<string, WorkbenchManifestFolderEntry>,
): string | null {
  if (!folder.parentId || !folderById.has(folder.parentId)) return null;
  const visited = new Set<string>([folder.id]);
  let cursor: WorkbenchManifestFolderEntry | undefined = folderById.get(folder.parentId);
  while (cursor) {
    if (visited.has(cursor.id)) return null;
    visited.add(cursor.id);
    if (!cursor.parentId || !folderById.has(cursor.parentId)) break;
    cursor = folderById.get(cursor.parentId);
  }
  return folder.parentId;
}

export function buildWorkbenchSidebarTree({
  folders,
  apps,
  sortMode,
  searchQuery,
  locale,
}: {
  folders: readonly WorkbenchManifestFolderEntry[];
  apps: readonly WorkbenchManifestAppEntry[];
  sortMode: WorkbenchSortMode;
  searchQuery: string;
  locale: string;
}): WorkbenchSidebarTree {
  const folderById = buildFolderMap(folders);
  const query = searchQuery.trim().toLowerCase();
  const matchesApp = (app: WorkbenchManifestAppEntry) =>
    !query || app.name.toLowerCase().includes(query) || app.id.toLowerCase().includes(query);
  const matchesFolder = (folder: WorkbenchManifestFolderEntry) =>
    !query || folder.name.toLowerCase().includes(query);

  const pinnedApps = apps
    .filter((app) => Boolean(app.pinned) && matchesApp(app))
    .sort((a, b) => compareApps(a, b, sortMode, locale));

  const foldersByParent = new Map<string | null, WorkbenchManifestFolderEntry[]>();
  for (const folder of folders) {
    const parentId = normalizedEffectiveParentId(folder, folderById);
    const bucket = foldersByParent.get(parentId) ?? [];
    bucket.push(folder);
    foldersByParent.set(parentId, bucket);
  }
  for (const bucket of foldersByParent.values()) {
    bucket.sort((a, b) => compareFolders(a, b, sortMode, locale));
  }

  const appsByFolder = new Map<string | null, WorkbenchManifestAppEntry[]>();
  for (const app of apps) {
    if (app.pinned) continue;
    const effectiveFolderId = app.folderId && folderById.has(app.folderId) ? app.folderId : null;
    const bucket = appsByFolder.get(effectiveFolderId) ?? [];
    bucket.push(app);
    appsByFolder.set(effectiveFolderId, bucket);
  }
  for (const bucket of appsByFolder.values()) {
    bucket.sort((a, b) => compareApps(a, b, sortMode, locale));
  }

  const autoExpandedFolderIds = new Set<string>();

  const buildNodes = (parentId: string | null, depth: number): WorkbenchTreeFolderNode[] => {
    const rawFolders = foldersByParent.get(parentId) ?? [];
    const nodes: WorkbenchTreeFolderNode[] = [];
    for (const folder of rawFolders) {
      const childFolders = buildNodes(folder.id, depth + 1);
      const allApps = appsByFolder.get(folder.id) ?? [];
      const matchingApps = allApps.filter(matchesApp);
      if (query) {
        const selfMatches = matchesFolder(folder);
        const hasDescendantMatches = childFolders.length > 0 || matchingApps.length > 0;
        if (!selfMatches && !hasDescendantMatches) continue;
        if (hasDescendantMatches) {
          autoExpandedFolderIds.add(folder.id);
        }
        nodes.push({
          folder,
          depth,
          childFolders,
          apps: matchingApps,
        });
      } else {
        nodes.push({
          folder,
          depth,
          childFolders,
          apps: allApps,
        });
      }
    }
    return nodes;
  };

  const rootFolders = buildNodes(null, 0);
  const rootApps = (appsByFolder.get(null) ?? []).filter(matchesApp);

  return {
    pinnedApps,
    rootFolders,
    rootApps,
    autoExpandedFolderIds,
  };
}

export function computeWorkbenchDropReorder({
  folders,
  apps,
  dragged,
  target,
  sortMode,
  locale,
}: {
  folders: readonly WorkbenchManifestFolderEntry[];
  apps: readonly WorkbenchManifestAppEntry[];
  dragged: WorkbenchDragItem;
  target: WorkbenchDropTarget;
  sortMode: WorkbenchSortMode;
  locale: string;
}): WorkbenchReorderResult | null {
  const folderById = buildFolderMap(folders);
  const effectiveFolderId = (app: WorkbenchManifestAppEntry): string | null =>
    app.folderId && folderById.has(app.folderId) ? app.folderId : null;
  const effectiveParentId = (folder: WorkbenchManifestFolderEntry): string | null =>
    normalizedEffectiveParentId(folder, folderById);

  const sortedSiblingFolders = (parentId: string | null) =>
    folders
      .filter((folder) => effectiveParentId(folder) === parentId)
      .sort((a, b) => compareFolders(a, b, sortMode, locale));

  const sortedSiblingApps = (folderId: string | null, pinnedOnly: boolean) =>
    apps
      .filter((app) => Boolean(app.pinned) === pinnedOnly && (pinnedOnly || effectiveFolderId(app) === folderId))
      .sort((a, b) => compareApps(a, b, sortMode, locale));

  if (dragged.kind === 'app') {
    const draggedApp = apps.find((app) => app.id === dragged.id);
    if (!draggedApp) return null;

    if (target.kind === 'folder') {
      if (target.position !== 'inside') return null;
      if (!folderById.has(target.id)) return null;
      if (!draggedApp.pinned && effectiveFolderId(draggedApp) === target.id) return null;
      const siblings = sortedSiblingApps(target.id, false).filter((app) => app.id !== dragged.id);
      const nextList = [...siblings, draggedApp];
      return {
        folderUpdates: [],
        appUpdates: nextList.map((app, index) => ({
          appId: app.id,
          folderId: target.id,
          order: index,
          ...(app.id === dragged.id && draggedApp.pinned ? { pinned: false } : {}),
        })),
        expandFolderId: target.id,
        switchToManual: false,
      };
    }

    if (target.kind === 'app') {
      if (target.id === dragged.id) return null;
      const targetApp = apps.find((app) => app.id === target.id);
      if (!targetApp) return null;

      if (targetApp.pinned) {
        const beforeList = sortedSiblingApps(null, true);
        const withoutDragged = beforeList.filter((app) => app.id !== dragged.id);
        const targetIndex = withoutDragged.findIndex((app) => app.id === target.id);
        if (targetIndex < 0) return null;
        const insertIndex = target.position === 'before' ? targetIndex : targetIndex + 1;
        const nextList = [
          ...withoutDragged.slice(0, insertIndex),
          draggedApp,
          ...withoutDragged.slice(insertIndex),
        ];
        if (
          draggedApp.pinned &&
          nextList.length === beforeList.length &&
          nextList.every((item, idx) => item.id === beforeList[idx]?.id)
        ) {
          return null;
        }
        return {
          folderUpdates: [],
          appUpdates: nextList.map((app, index) => ({
            appId: app.id,
            folderId: effectiveFolderId(app),
            order: index,
            ...(app.id === dragged.id && !draggedApp.pinned ? { pinned: true } : {}),
          })),
          switchToManual: true,
        };
      }

      const destFolderId = effectiveFolderId(targetApp);
      const beforeList = sortedSiblingApps(destFolderId, false);
      const withoutDragged = beforeList.filter((app) => app.id !== dragged.id);
      const targetIndex = withoutDragged.findIndex((app) => app.id === target.id);
      if (targetIndex < 0) return null;
      const insertIndex = target.position === 'before' ? targetIndex : targetIndex + 1;
      const nextList = [
        ...withoutDragged.slice(0, insertIndex),
        draggedApp,
        ...withoutDragged.slice(insertIndex),
      ];
      if (
        !draggedApp.pinned &&
        effectiveFolderId(draggedApp) === destFolderId &&
        nextList.length === beforeList.length &&
        nextList.every((item, idx) => item.id === beforeList[idx]?.id)
      ) {
        return null;
      }
      return {
        folderUpdates: [],
        appUpdates: nextList.map((app, index) => ({
          appId: app.id,
          folderId: destFolderId,
          order: index,
          ...(app.id === dragged.id && draggedApp.pinned ? { pinned: false } : {}),
        })),
        ...(destFolderId ? { expandFolderId: destFolderId } : {}),
        switchToManual: true,
      };
    }

    if (target.kind === 'root') {
      if (draggedApp.pinned || effectiveFolderId(draggedApp) === null) return null;
      const siblings = sortedSiblingApps(null, false).filter((app) => app.id !== dragged.id);
      const nextList = [...siblings, draggedApp];
      return {
        folderUpdates: [],
        appUpdates: nextList.map((app, index) => ({
          appId: app.id,
          folderId: null,
          order: index,
        })),
        switchToManual: false,
      };
    }

    return null;
  }

  // dragged.kind === 'folder'
  const draggedFolder = folderById.get(dragged.id);
  if (!draggedFolder) return null;

  if (target.kind === 'folder') {
    if (target.id === dragged.id) return null;
    const targetFolder = folderById.get(target.id);
    if (!targetFolder) return null;

    if (target.position === 'inside') {
      if (effectiveParentId(draggedFolder) === target.id) return null;
      if (!canPlaceFolderUnder(folders, dragged.id, target.id)) return null;
      const siblings = sortedSiblingFolders(target.id).filter((folder) => folder.id !== dragged.id);
      const nextList = [...siblings, draggedFolder];
      return {
        folderUpdates: nextList.map((folder, index) => ({
          folderId: folder.id,
          parentId: target.id,
          order: index,
        })),
        appUpdates: [],
        expandFolderId: target.id,
        switchToManual: false,
      };
    }

    const destParentId = effectiveParentId(targetFolder);
    if (!canPlaceFolderUnder(folders, dragged.id, destParentId)) return null;
    const beforeList = sortedSiblingFolders(destParentId);
    const withoutDragged = beforeList.filter((folder) => folder.id !== dragged.id);
    const targetIndex = withoutDragged.findIndex((folder) => folder.id === target.id);
    if (targetIndex < 0) return null;
    const insertIndex = target.position === 'before' ? targetIndex : targetIndex + 1;
    const nextList = [
      ...withoutDragged.slice(0, insertIndex),
      draggedFolder,
      ...withoutDragged.slice(insertIndex),
    ];
    if (
      effectiveParentId(draggedFolder) === destParentId &&
      nextList.length === beforeList.length &&
      nextList.every((item, idx) => item.id === beforeList[idx]?.id)
    ) {
      return null;
    }
    return {
      folderUpdates: nextList.map((folder, index) => ({
        folderId: folder.id,
        parentId: destParentId,
        order: index,
      })),
      appUpdates: [],
      ...(destParentId ? { expandFolderId: destParentId } : {}),
      switchToManual: true,
    };
  }

  if (target.kind === 'root') {
    if (effectiveParentId(draggedFolder) === null) return null;
    const siblings = sortedSiblingFolders(null).filter((folder) => folder.id !== dragged.id);
    const nextList = [...siblings, draggedFolder];
    return {
      folderUpdates: nextList.map((folder, index) => ({
        folderId: folder.id,
        parentId: null,
        order: index,
      })),
      appUpdates: [],
      switchToManual: false,
    };
  }

  return null;
}

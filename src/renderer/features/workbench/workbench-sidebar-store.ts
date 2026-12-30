import {
  normalizeWorkbenchBadgePayload,
  normalizeWorkbenchBadgeTone,
  type WorkbenchBadgeInput,
  type WorkbenchBadgeTone,
  type WorkbenchCopilotConfig,
  type WorkbenchManifestAppEntry,
  type WorkbenchManifestFolderEntry,
} from '@motus-ai/seed-sdk/workbench/contracts';
import type { WorkbenchAssistantProfile } from '../../../shared/agent-runtime';
import type { WorkbenchCloudBadgeItem } from '../../../shared/contracts';
import type { WorkbenchSnapshot } from '../../../shared/workbench';
import {
  deleteFolderReparenting,
  type WorkbenchAppOrderUpdate,
  type WorkbenchFolderOrderUpdate,
  type WorkbenchSortMode,
} from '../../../shared/workbench-tree';

type Listener = () => void;
type ActionListener = (action: WorkbenchSidebarAction) => void;

export type WorkbenchPopoverAnchor = {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  element?: HTMLElement | null;
};

export type WorkbenchSidebarAction =
  | { type: 'create' }
  | { type: 'templates' }
  | { type: 'import'; archivePath?: string }
  | { type: 'select'; appId: string; assistantProfile?: WorkbenchAssistantProfile; handoffPrompt?: string }
  | { type: 'enter-edit' }
  | { type: 'exit-edit' }
  | { type: 'toggle-builder' }
  | { type: 'cloud'; anchor?: WorkbenchPopoverAnchor }
  | { type: 'history'; anchor?: WorkbenchPopoverAnchor }
  | { type: 'workbench-theme'; anchor?: WorkbenchPopoverAnchor }
  | { type: 'rename' }
  | { type: 'toggle-pin' }
  | { type: 'export-seedapp' }
  | { type: 'properties' }
  | { type: 'reload'; appId?: string }
  | { type: 'stop'; appId?: string }
  | { type: 'toggle-background-run'; appId?: string }
  | { type: 'delete' };

export type WorkbenchAppBadgeSource = 'local' | 'cloud';

export type WorkbenchAppBadge = {
  count: number;
  dot: boolean;
  tone: WorkbenchBadgeTone;
  autoClearOnFocus: boolean;
  source?: WorkbenchAppBadgeSource;
  updatedAt?: string;
};

export function isPublishedCloudWorkbench(
  cloud?: WorkbenchManifestAppEntry['cloud'] | null,
): cloud is NonNullable<WorkbenchManifestAppEntry['cloud']> {
  return Boolean(cloud && !(cloud.status === 'draft' && cloud.headSeq === 0));
}

export type WorkbenchSidebarState = {
  scopeKey: string;
  apps: readonly WorkbenchManifestAppEntry[];
  folders: readonly WorkbenchManifestFolderEntry[];
  activeAppId: string;
  creatingNew: boolean;
  editMode: boolean;
  builderPanelOpen: boolean;
  runningAppIds: readonly string[];
  clarifyingAppIds: readonly string[];
  unbuiltAppIds: readonly string[];
  pendingAskAppIds: readonly string[];
  cloudDirtyAppIds: readonly string[];
  mountedAppIds: readonly string[];
  backgroundRunAppIds: readonly string[];
  badgesByAppId: Readonly<Record<string, WorkbenchAppBadge>>;
  copilotConfigsByAppId: Readonly<Record<string, WorkbenchCopilotConfig>>;
  loaded: boolean;
};

const EMPTY_STATE: WorkbenchSidebarState = {
  scopeKey: 'default',
  apps: [],
  folders: [],
  activeAppId: '',
  creatingNew: true,
  editMode: false,
  builderPanelOpen: true,
  runningAppIds: [],
  clarifyingAppIds: [],
  unbuiltAppIds: [],
  pendingAskAppIds: [],
  cloudDirtyAppIds: [],
  mountedAppIds: [],
  backgroundRunAppIds: [],
  badgesByAppId: {},
  copilotConfigsByAppId: {},
  loaded: false,
};

const EDITING_APPS_STORAGE_KEY = 'motusai.workbench.editingApps.v1';
const MOUNTED_APPS_STORAGE_KEY = 'motusai.workbench.mountedApps.v1';
const BACKGROUND_RUN_APPS_STORAGE_KEY = 'motusai.workbench.backgroundRunApps.v1';
const BADGES_STORAGE_KEY = 'motusai.workbench.badges.v1';
const COLLAPSED_FOLDERS_STORAGE_KEY = 'motusai.workbench.collapsedFolders.v1';
const SORT_MODE_STORAGE_KEY = 'motusai.workbench.sortMode.v1';

let currentScopeKey = 'default';
let scopeGeneration = 0;

function scopedStorageKey(baseKey: string): string {
  return currentScopeKey === 'default' ? baseKey : `${baseKey}:${currentScopeKey}`;
}

function getEditingStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    if (
      typeof localStorage.getItem !== 'function' ||
      typeof localStorage.setItem !== 'function' ||
      typeof localStorage.removeItem !== 'function'
    ) {
      return null;
    }
    return localStorage;
  } catch {
    return null;
  }
}

function readPersistedAppIdList(storageKey: string): string[] {
  const storage = getEditingStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const deduped: string[] = [];
    for (const item of parsed) {
      if (typeof item === 'string') {
        const trimmed = item.trim();
        if (trimmed && !deduped.includes(trimmed)) {
          deduped.push(trimmed);
        }
      }
    }
    return deduped;
  } catch {
    return [];
  }
}

function writePersistedAppIdList(storageKey: string, ids: Iterable<string>): void {
  const storage = getEditingStorage();
  if (!storage) return;
  try {
    const deduped: string[] = [];
    for (const id of ids) {
      if (id && !deduped.includes(id)) deduped.push(id);
    }
    if (deduped.length === 0) {
      storage.removeItem(storageKey);
    } else {
      storage.setItem(storageKey, JSON.stringify(deduped));
    }
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

function readPersistedEditingAppIds(): Set<string> {
  return new Set(readPersistedAppIdList(scopedStorageKey(EDITING_APPS_STORAGE_KEY)));
}

function writePersistedEditingAppIds(ids: ReadonlySet<string>): void {
  writePersistedAppIdList(scopedStorageKey(EDITING_APPS_STORAGE_KEY), ids);
}

function readPersistedBadges(): Record<string, WorkbenchAppBadge> {
  const storage = getEditingStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(scopedStorageKey(BADGES_STORAGE_KEY));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, WorkbenchAppBadge> = {};
    for (const [appId, entry] of Object.entries(parsed as Record<string, unknown>)) {
      const trimmedId = appId.trim();
      if (!trimmedId || !entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      const normalized = normalizeWorkbenchBadgePayload({
        count: typeof obj.count === 'number' ? obj.count : undefined,
        dot: typeof obj.dot === 'boolean' ? obj.dot : undefined,
        tone: typeof obj.tone === 'string' ? normalizeWorkbenchBadgeTone(obj.tone) : undefined,
        autoClearOnFocus: typeof obj.autoClearOnFocus === 'boolean' ? obj.autoClearOnFocus : undefined,
      });
      if (normalized.count === 0 && !normalized.dot) continue;
      const source: WorkbenchAppBadgeSource = obj.source === 'cloud' ? 'cloud' : 'local';
      const updatedAt =
        typeof obj.updatedAt === 'string' && obj.updatedAt.trim() && !Number.isNaN(Date.parse(obj.updatedAt))
          ? obj.updatedAt.trim()
          : undefined;
      out[trimmedId] = {
        ...normalized,
        source,
        ...(updatedAt ? { updatedAt } : {}),
      };
    }
    return out;
  } catch {
    return {};
  }
}

function writePersistedBadges(badges: Readonly<Record<string, WorkbenchAppBadge>>): void {
  const storage = getEditingStorage();
  if (!storage) return;
  const key = scopedStorageKey(BADGES_STORAGE_KEY);
  try {
    if (Object.keys(badges).length === 0) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, JSON.stringify(badges));
    }
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}

function parseBadgeTimestamp(iso?: string): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

const cloudBadgesByProvider = new Map<string, Map<string, WorkbenchCloudBadgeItem>>();

function mergeCloudBadgesIntoMap(
  currentBadges: Readonly<Record<string, WorkbenchAppBadge>>,
  apps: readonly WorkbenchManifestAppEntry[],
  mode: 'snapshot' | 'delta',
  providerPluginId: string | undefined,
  remoteBadges: readonly WorkbenchCloudBadgeItem[],
): { nextBadges: Record<string, WorkbenchAppBadge>; changed: boolean } {
  const providerKey = providerPluginId?.trim() || '*';
  let changed = false;
  const nextBadges: Record<string, WorkbenchAppBadge> = { ...currentBadges };
  const remoteByWorkbenchId = new Map<string, WorkbenchCloudBadgeItem>();
  for (const item of remoteBadges) {
    if (item && typeof item.workbench_id === 'string' && item.workbench_id.trim()) {
      remoteByWorkbenchId.set(item.workbench_id.trim(), item);
    }
  }

  for (const app of apps) {
    const cloudWbId = app.cloud?.workbenchId?.trim();
    if (!cloudWbId) continue;
    const appProvider = app.cloud?.providerPluginId?.trim();
    if (providerKey !== '*' && appProvider && appProvider !== providerKey) continue;

    const remote = remoteByWorkbenchId.get(cloudWbId);
    const existing = nextBadges[app.id];
    if (!remote) {
      if (mode === 'snapshot' && existing?.source === 'cloud') {
        delete nextBadges[app.id];
        changed = true;
      }
      continue;
    }

    const remoteNormalized = normalizeWorkbenchBadgePayload({
      count: remote.count,
      dot: remote.dot,
      tone: normalizeWorkbenchBadgeTone(remote.tone),
      autoClearOnFocus: remote.auto_clear_on_focus,
    });
    const remoteTs = parseBadgeTimestamp(remote.updated_at);
    const existingTs = parseBadgeTimestamp(existing?.updatedAt);
    const canOverwrite =
      !existing || existing.source === 'cloud' || (remoteTs > 0 && remoteTs >= existingTs);
    if (!canOverwrite) continue;

    if (remoteNormalized.count === 0 && !remoteNormalized.dot) {
      if (app.id in nextBadges) {
        delete nextBadges[app.id];
        changed = true;
      }
      continue;
    }

    if (
      existing &&
      existing.count === remoteNormalized.count &&
      existing.dot === remoteNormalized.dot &&
      existing.tone === remoteNormalized.tone &&
      existing.autoClearOnFocus === remoteNormalized.autoClearOnFocus &&
      existing.source === 'cloud' &&
      existing.updatedAt === remote.updated_at
    ) {
      continue;
    }

    nextBadges[app.id] = {
      ...remoteNormalized,
      source: 'cloud',
      updatedAt: remote.updated_at,
    };
    changed = true;
  }

  return { nextBadges, changed };
}

function requestCloudBadgesSync(): void {
  if (
    typeof window === 'undefined' ||
    typeof window.motusSeed?.subscribe !== 'function' ||
    typeof window.motusSeed?.workbenchCall !== 'function'
  ) {
    return;
  }
  const gen = scopeGeneration;
  void window.motusSeed
    .workbenchCall<{ entries?: Array<{ providerPluginId?: string; badges?: WorkbenchCloudBadgeItem[] }> }>({
      type: 'cloud.badges.list',
    })
    .then((res) => {
      if (gen !== scopeGeneration || !res || !Array.isArray(res.entries)) return;
      for (const entry of res.entries) {
        if (!Array.isArray(entry?.badges)) continue;
        workbenchSidebar.applyCloudBadges('snapshot', entry.badges, entry.providerPluginId);
      }
    })
    .catch(() => undefined);
}

const editingAppIds = readPersistedEditingAppIds();
let state: WorkbenchSidebarState = {
  ...EMPTY_STATE,
  backgroundRunAppIds: readPersistedAppIdList(scopedStorageKey(BACKGROUND_RUN_APPS_STORAGE_KEY)),
  badgesByAppId: readPersistedBadges(),
};
let lastSyncedBadgesSignature = '';

function syncSidebarBadgesToHost(
  scopeKey: string,
  badges: Readonly<Record<string, WorkbenchAppBadge>>,
): void {
  if (typeof window === 'undefined' || typeof window.motusSeed?.workbenchCall !== 'function') return;
  const entries = Object.entries(badges).sort(([a], [b]) => a.localeCompare(b));
  const payload: Record<string, { count: number; dot: boolean; tone: string; updatedAt?: string }> = {};
  for (const [appId, badge] of entries) {
    if (!badge || (badge.count <= 0 && !badge.dot)) continue;
    payload[appId] = {
      count: badge.count,
      dot: badge.dot,
      tone: badge.tone,
      ...(badge.updatedAt ? { updatedAt: badge.updatedAt } : {}),
    };
  }
  const hasAny = Object.keys(payload).length > 0;
  const signature = `${scopeKey}\0${JSON.stringify(payload)}`;
  if (!hasAny && !lastSyncedBadgesSignature) return;
  if (signature === lastSyncedBadgesSignature) return;
  lastSyncedBadgesSignature = signature;
  void window.motusSeed
    .workbenchCall<{ ok?: boolean; stale?: boolean }>({
      type: 'sidebar.badges.sync',
      scopeKey,
      badges: payload,
    })
    .then((res) => {
      if (res && res.ok === false && lastSyncedBadgesSignature === signature) {
        lastSyncedBadgesSignature = '';
      }
    })
    .catch(() => {
      if (lastSyncedBadgesSignature === signature) {
        lastSyncedBadgesSignature = '';
      }
    });
}
const runningProfileKeys = new Set<string>();
let runningPollTimer: ReturnType<typeof setInterval> | null = null;
let pollingRunning = false;
const listeners = new Set<Listener>();
const actionListeners = new Set<ActionListener>();
let pendingAction: WorkbenchSidebarAction | null = null;
let refreshPromise: Promise<void> | null = null;
let subscribedToHost = false;

const RUNNING_POLL_INTERVAL_MS = 4000;

function runningKey(profile: WorkbenchAssistantProfile, appId: string): string {
  return `${profile}:${appId}`;
}

function deriveRunningAppIds(): string[] {
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const key of runningProfileKeys) {
    const sep = key.indexOf(':');
    const appId = sep >= 0 ? key.slice(sep + 1) : '';
    if (!appId || seen.has(appId)) continue;
    seen.add(appId);
    ids.push(appId);
  }
  return ids;
}

function stopRunningPollTimer() {
  if (runningPollTimer !== null) {
    clearInterval(runningPollTimer);
    runningPollTimer = null;
  }
}

async function pollRunningEntries() {
  if (pollingRunning || runningProfileKeys.size === 0) return;
  const getSession = typeof window !== 'undefined' ? window.motusSeed?.workbenchBuildSession : undefined;
  if (typeof getSession !== 'function') return;

  pollingRunning = true;
  try {
    const keys = [...runningProfileKeys];
    await Promise.all(
      keys.map(async (key) => {
        const sep = key.indexOf(':');
        if (sep < 0) return;
        const profile = key.slice(0, sep) as WorkbenchAssistantProfile;
        const appId = key.slice(sep + 1);
        if (!appId || !runningProfileKeys.has(key)) return;
        const sess = await getSession({
          appId,
          ...(profile !== 'workbench-build' ? { profile } : {}),
        }).catch(() => null);
        if (!sess || !runningProfileKeys.has(key)) return;
        if (sess.run?.status !== 'running') {
          workbenchSidebar.setAppRunning(appId, false, profile);
        }
      }),
    );
  } finally {
    pollingRunning = false;
  }
}

function ensureRunningPollTimer() {
  if (runningProfileKeys.size === 0) {
    stopRunningPollTimer();
    return;
  }
  if (runningPollTimer !== null || typeof window === 'undefined') return;
  runningPollTimer = setInterval(() => {
    void pollRunningEntries();
  }, RUNNING_POLL_INTERVAL_MS);
}

function emit() {
  syncSidebarBadgesToHost(state.scopeKey, state.badgesByAppId);
  for (const listener of listeners) listener();
}

function ensureHostSubscription() {
  if (subscribedToHost || typeof window === 'undefined' || typeof window.motusSeed?.subscribe !== 'function') return;
  subscribedToHost = true;
  window.motusSeed.subscribe((event) => {
    if (event.type === 'workbench.badges.changed') {
      workbenchSidebar.applyCloudBadges(event.mode, event.badges, event.providerPluginId);
      return;
    }
    if (event.type === 'workbench.local_badge.changed') {
      if (event.badge) {
        workbenchSidebar.setAppBadge(
          event.appId,
          {
            count: event.badge.count,
            dot: event.badge.dot,
            tone: normalizeWorkbenchBadgeTone(event.badge.tone),
            autoClearOnFocus: event.badge.autoClearOnFocus ?? true,
          },
          { source: 'local', updatedAt: event.badge.updatedAt },
        );
      } else {
        workbenchSidebar.clearAppBadge(event.appId);
      }
      return;
    }
    if (event.type === 'workbench.run_started') {
      workbenchSidebar.setAppRunning(event.appId, true, event.profile);
      return;
    }
    if (event.type === 'workbench.bundle_published') {
      void workbenchSidebar.refresh();
      const targetAppId = event.bundle.appId;
      if (
        runningProfileKeys.has(runningKey('workbench-build', targetAppId)) &&
        typeof window.motusSeed?.workbenchBuildSession === 'function'
      ) {
        void window.motusSeed
          .workbenchBuildSession({ appId: targetAppId })
          .then((sess) => {
            if (sess.run?.status !== 'running') {
              workbenchSidebar.setAppRunning(targetAppId, false, 'workbench-build');
            }
          })
          .catch(() => undefined);
      }
    }
  });
  requestCloudBadgesSync();
}

export const workbenchSidebar = {
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    ensureHostSubscription();
    syncSidebarBadgesToHost(state.scopeKey, state.badgesByAppId);
    if (!state.loaded && typeof window !== 'undefined' && typeof window.motusSeed?.workbenchCall === 'function') {
      void workbenchSidebar.refresh();
    }
    return () => {
      listeners.delete(listener);
    };
  },

  snapshot(): WorkbenchSidebarState {
    return state;
  },

  syncFromSnapshot(snap: WorkbenchSnapshot | null): void {
    if (!snap) return;
    const apps = snap.manifest.apps ?? [];
    const folders = snap.manifest.folders ?? [];
    const activeAppId = snap.manifest.activeAppId || apps[0]?.id || '';
    const appsById = new Map(apps.map((app) => [app.id, app]));
    const existingIds = new Set(apps.map((app) => app.id));
    let pruned = false;
    for (const id of [...editingAppIds]) {
      if (!existingIds.has(id)) {
        editingAppIds.delete(id);
        pruned = true;
      }
    }
    if (pruned) {
      writePersistedEditingAppIds(editingAppIds);
    }
    const filteredMounted = state.mountedAppIds.filter((id) => existingIds.has(id));
    const filteredBackgroundRun = state.backgroundRunAppIds.filter((id) => existingIds.has(id));
    if (filteredBackgroundRun.length !== state.backgroundRunAppIds.length) {
      writePersistedAppIdList(scopedStorageKey(BACKGROUND_RUN_APPS_STORAGE_KEY), filteredBackgroundRun);
    }
    const nextUnbuiltAppIds =
      snap.unbuiltAppIds !== undefined
        ? snap.unbuiltAppIds.filter((id) => {
            const app = appsById.get(id);
            return Boolean(app && app.cloud?.role !== 'shared' && !snap.externalDebugSessions?.[id]);
          })
        : state.unbuiltAppIds.filter((id) => existingIds.has(id) && !snap.externalDebugSessions?.[id]);
    const unbuiltIdSet = snap.unbuiltAppIds !== undefined ? new Set(nextUnbuiltAppIds) : null;
    const filteredClarifying = state.clarifyingAppIds.filter(
      (id) => existingIds.has(id) && (unbuiltIdSet === null || unbuiltIdSet.has(id)),
    );
    const nextClarifyingAppIds = !state.loaded
      ? Array.from(new Set([...filteredClarifying, ...nextUnbuiltAppIds]))
      : filteredClarifying;
    const nextCloudDirtyAppIds =
      snap.cloudDirtyAppIds !== undefined
        ? [...snap.cloudDirtyAppIds]
        : state.cloudDirtyAppIds.filter((id) => existingIds.has(id));
    let badgesChanged = false;
    let nextBadges: Record<string, WorkbenchAppBadge> = {};
    for (const [id, badge] of Object.entries(state.badgesByAppId)) {
      if (existingIds.has(id)) nextBadges[id] = badge;
      else badgesChanged = true;
    }
    for (const [providerKey, badgeMap] of cloudBadgesByProvider.entries()) {
      const merged = mergeCloudBadgesIntoMap(
        nextBadges,
        apps,
        'snapshot',
        providerKey === '*' ? undefined : providerKey,
        Array.from(badgeMap.values()),
      );
      nextBadges = merged.nextBadges;
      if (merged.changed) badgesChanged = true;
    }
    if (badgesChanged) {
      writePersistedBadges(nextBadges);
    }
    state = {
      ...state,
      apps,
      folders,
      activeAppId,
      unbuiltAppIds: nextUnbuiltAppIds,
      clarifyingAppIds: nextClarifyingAppIds,
      ...(filteredMounted.length !== state.mountedAppIds.length ? { mountedAppIds: filteredMounted } : {}),
      ...(filteredBackgroundRun.length !== state.backgroundRunAppIds.length
        ? { backgroundRunAppIds: filteredBackgroundRun }
        : {}),
      ...(snap.pendingAskAppIds !== undefined ? { pendingAskAppIds: [...snap.pendingAskAppIds] } : {}),
      cloudDirtyAppIds: nextCloudDirtyAppIds,
      ...(badgesChanged ? { badgesByAppId: nextBadges } : {}),
      loaded: true,
    };
    emit();
  },

  readCollapsedFolderIds(): string[] {
    return readPersistedAppIdList(scopedStorageKey(COLLAPSED_FOLDERS_STORAGE_KEY));
  },

  writeCollapsedFolderIds(ids: Iterable<string>): void {
    writePersistedAppIdList(scopedStorageKey(COLLAPSED_FOLDERS_STORAGE_KEY), ids);
  },

  readSortMode(): WorkbenchSortMode {
    const storage = getEditingStorage();
    const raw = storage?.getItem(scopedStorageKey(SORT_MODE_STORAGE_KEY));
    return raw === 'manual' || raw === 'name' || raw === 'recent' ? raw : 'recent';
  },

  writeSortMode(mode: WorkbenchSortMode): void {
    const storage = getEditingStorage();
    if (!storage) return;
    try {
      storage.setItem(scopedStorageKey(SORT_MODE_STORAGE_KEY), mode);
    } catch {
      // Ignore storage quota or sandbox restrictions.
    }
  },

  async createFolder(name: string, parentId: string | null = null): Promise<WorkbenchManifestFolderEntry | null> {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const randomSuffix = Math.random().toString(36).slice(2, 6).replace(/[^a-z0-9]/g, '0') || '0000';
    const tempId = `folder-${Date.now().toString(36)}-${randomSuffix}`;
    const siblingOrder = state.folders
      .filter((folder) => (folder.parentId ?? null) === parentId)
      .reduce((max, folder) => Math.max(max, folder.order + 1), 0);
    const optimisticFolder: WorkbenchManifestFolderEntry = {
      id: tempId,
      name: trimmed,
      ...(parentId ? { parentId } : {}),
      order: siblingOrder,
      updatedAt: new Date().toISOString(),
    };
    const prevFolders = state.folders;
    state = { ...state, folders: [...state.folders, optimisticFolder] };
    emit();
    const call = typeof window !== 'undefined' ? window.motusSeed?.workbenchCall : undefined;
    if (typeof call !== 'function') return optimisticFolder;
    try {
      const res = await call<{ folder?: WorkbenchManifestFolderEntry; snapshot?: WorkbenchSnapshot }>({
        type: 'folder.create',
        name: trimmed,
        parentId,
        id: tempId,
      });
      if (res?.snapshot) {
        workbenchSidebar.syncFromSnapshot(res.snapshot);
      }
      return res?.folder ?? optimisticFolder;
    } catch (error) {
      state = { ...state, folders: prevFolders };
      emit();
      throw error;
    }
  },

  async updateFolder(
    folderId: string,
    patch: { name?: string; parentId?: string | null; order?: number },
  ): Promise<void> {
    const prevFolders = state.folders;
    const nextFolders = state.folders.map((folder) => {
      if (folder.id !== folderId) return folder;
      const updated = { ...folder, updatedAt: new Date().toISOString() };
      if (patch.name !== undefined) updated.name = patch.name.trim();
      if (patch.parentId !== undefined) {
        if (patch.parentId) updated.parentId = patch.parentId;
        else delete updated.parentId;
      }
      if (patch.order !== undefined) updated.order = patch.order;
      return updated;
    });
    state = { ...state, folders: nextFolders };
    emit();
    const call = typeof window !== 'undefined' ? window.motusSeed?.workbenchCall : undefined;
    if (typeof call !== 'function') return;
    try {
      const snapshot = await call<WorkbenchSnapshot>({ type: 'folder.update', folderId, ...patch });
      if (snapshot?.manifest) {
        workbenchSidebar.syncFromSnapshot(snapshot);
      }
    } catch (error) {
      state = { ...state, folders: prevFolders };
      emit();
      throw error;
    }
  },

  async deleteFolder(folderId: string): Promise<void> {
    const prevFolders = state.folders;
    const prevApps = state.apps;
    const next = deleteFolderReparenting(state.folders, state.apps, folderId);
    state = { ...state, folders: next.folders, apps: next.apps };
    emit();
    const call = typeof window !== 'undefined' ? window.motusSeed?.workbenchCall : undefined;
    if (typeof call !== 'function') return;
    try {
      const snapshot = await call<WorkbenchSnapshot>({ type: 'folder.delete', folderId });
      if (snapshot?.manifest) {
        workbenchSidebar.syncFromSnapshot(snapshot);
      }
    } catch (error) {
      state = { ...state, folders: prevFolders, apps: prevApps };
      emit();
      throw error;
    }
  },

  async moveAppToFolder(appId: string, folderId: string | null): Promise<void> {
    const prevApps = state.apps;
    const targetApp = state.apps.find((app) => app.id === appId);
    const shouldClearPinned = Boolean(targetApp?.pinned);
    const nextApps = state.apps.map((app) => {
      if (app.id !== appId) return app;
      const next = { ...app, ...(shouldClearPinned ? { pinned: false } : {}) };
      if (folderId) next.folderId = folderId;
      else delete next.folderId;
      return next;
    });
    state = { ...state, apps: nextApps };
    emit();
    const call = typeof window !== 'undefined' ? window.motusSeed?.workbenchCall : undefined;
    if (typeof call !== 'function') return;
    try {
      const snapshot = await call<WorkbenchSnapshot>({
        type: 'app.update',
        appId,
        folderId,
        ...(shouldClearPinned ? { pinned: false } : {}),
      });
      if (snapshot?.manifest) {
        workbenchSidebar.syncFromSnapshot(snapshot);
      }
    } catch (error) {
      state = { ...state, apps: prevApps };
      emit();
      throw error;
    }
  },

  async reorderTree(payload: {
    folderUpdates?: WorkbenchFolderOrderUpdate[];
    appUpdates?: WorkbenchAppOrderUpdate[];
  }): Promise<void> {
    const prevFolders = state.folders;
    const prevApps = state.apps;
    const folderUpdateMap = new Map((payload.folderUpdates ?? []).map((item) => [item.folderId, item]));
    const appUpdateMap = new Map((payload.appUpdates ?? []).map((item) => [item.appId, item]));
    const nextFolders = state.folders.map((folder) => {
      const update = folderUpdateMap.get(folder.id);
      if (!update) return folder;
      const next = { ...folder, order: update.order };
      if (update.parentId) next.parentId = update.parentId;
      else delete next.parentId;
      return next;
    });
    const nextApps = state.apps.map((app) => {
      const update = appUpdateMap.get(app.id);
      if (!update) return app;
      const next = {
        ...app,
        order: update.order,
        ...(update.pinned !== undefined ? { pinned: update.pinned } : {}),
      };
      if (update.folderId) next.folderId = update.folderId;
      else delete next.folderId;
      return next;
    });
    state = { ...state, folders: nextFolders, apps: nextApps };
    emit();
    const call = typeof window !== 'undefined' ? window.motusSeed?.workbenchCall : undefined;
    if (typeof call !== 'function') return;
    try {
      const snapshot = await call<WorkbenchSnapshot>({
        type: 'tree.reorder',
        folderUpdates: payload.folderUpdates,
        appUpdates: payload.appUpdates,
      });
      if (snapshot?.manifest) {
        workbenchSidebar.syncFromSnapshot(snapshot);
      }
    } catch (error) {
      state = { ...state, folders: prevFolders, apps: prevApps };
      emit();
      throw error;
    }
  },

  isAppEditing(appId: string): boolean {
    return Boolean(appId && editingAppIds.has(appId));
  },

  isAppRunningBuild(appId: string): boolean {
    return Boolean(appId && runningProfileKeys.has(runningKey('workbench-build', appId)));
  },

  isAppBackgroundRun(appId: string): boolean {
    return Boolean(appId && state.backgroundRunAppIds.includes(appId));
  },

  setAppBackgroundRun(appId: string, enabled: boolean): void {
    if (!appId) return;
    const exists = state.backgroundRunAppIds.includes(appId);
    if (enabled === exists) return;
    const nextIds = enabled
      ? [...state.backgroundRunAppIds, appId]
      : state.backgroundRunAppIds.filter((id) => id !== appId);
    writePersistedAppIdList(scopedStorageKey(BACKGROUND_RUN_APPS_STORAGE_KEY), nextIds);
    state = { ...state, backgroundRunAppIds: nextIds };
    emit();
  },

  toggleAppBackgroundRun(appId: string): boolean {
    if (!appId) return false;
    const nextEnabled = !workbenchSidebar.isAppBackgroundRun(appId);
    workbenchSidebar.setAppBackgroundRun(appId, nextEnabled);
    return nextEnabled;
  },

  setAppEditing(appId: string, editing: boolean): void {
    if (!appId) return;
    const exists = editingAppIds.has(appId);
    if (editing && !exists) {
      editingAppIds.add(appId);
      writePersistedEditingAppIds(editingAppIds);
    } else if (!editing && exists) {
      editingAppIds.delete(appId);
      writePersistedEditingAppIds(editingAppIds);
    }
  },

  setCreatingNew(creatingNew: boolean): void {
    if (state.creatingNew === creatingNew) return;
    state = { ...state, creatingNew };
    emit();
  },

  setEditMode(editMode: boolean): void {
    if (state.editMode === editMode) return;
    state = { ...state, editMode };
    emit();
  },

  setBuilderPanelOpen(builderPanelOpen: boolean): void {
    if (state.builderPanelOpen === builderPanelOpen) return;
    state = { ...state, builderPanelOpen };
    emit();
  },

  setAppRunning(
    appId: string,
    running: boolean,
    profile: WorkbenchAssistantProfile = 'workbench-build',
  ): void {
    if (!appId) return;
    const key = runningKey(profile, appId);
    const hasKey = runningProfileKeys.has(key);
    if (running) {
      if (!hasKey) {
        runningProfileKeys.add(key);
        const nextIds = deriveRunningAppIds();
        state = { ...state, runningAppIds: nextIds };
        emit();
      }
      ensureRunningPollTimer();
    } else if (hasKey) {
      runningProfileKeys.delete(key);
      if (runningProfileKeys.size === 0) {
        stopRunningPollTimer();
      }
      const nextIds = deriveRunningAppIds();
      state = { ...state, runningAppIds: nextIds };
      emit();
    }
  },

  setAppClarifying(appId: string, clarifying: boolean): void {
    if (!appId) return;
    const exists = state.clarifyingAppIds.includes(appId);
    if (clarifying && !exists) {
      state = { ...state, clarifyingAppIds: [...state.clarifyingAppIds, appId] };
      emit();
    } else if (!clarifying && exists) {
      state = { ...state, clarifyingAppIds: state.clarifyingAppIds.filter((id) => id !== appId) };
      emit();
    }
  },

  setAppPendingAsk(appId: string, pending: boolean): void {
    if (!appId) return;
    const exists = state.pendingAskAppIds.includes(appId);
    if (pending && !exists) {
      state = { ...state, pendingAskAppIds: [...state.pendingAskAppIds, appId] };
      emit();
    } else if (!pending && exists) {
      state = { ...state, pendingAskAppIds: state.pendingAskAppIds.filter((id) => id !== appId) };
      emit();
    }
  },

  setAppCloudDirty(appId: string, dirty: boolean): void {
    if (!appId) return;
    const exists = state.cloudDirtyAppIds.includes(appId);
    if (dirty && !exists) {
      state = { ...state, cloudDirtyAppIds: [...state.cloudDirtyAppIds, appId] };
      emit();
    } else if (!dirty && exists) {
      state = { ...state, cloudDirtyAppIds: state.cloudDirtyAppIds.filter((id) => id !== appId) };
      emit();
    }
  },

  setMountedAppIds(appIds: readonly string[]): void {
    const deduped: string[] = [];
    for (const id of appIds) {
      if (id && !deduped.includes(id)) deduped.push(id);
    }
    if (
      deduped.length === state.mountedAppIds.length &&
      deduped.every((id, index) => id === state.mountedAppIds[index])
    ) {
      return;
    }
    state = {
      ...state,
      mountedAppIds: deduped,
    };
    emit();
  },

  setAppBadge(
    appId: string,
    input: WorkbenchBadgeInput,
    meta?: { source?: WorkbenchAppBadgeSource; updatedAt?: string },
  ): void {
    if (!appId) return;
    const { count, dot, tone, autoClearOnFocus } = normalizeWorkbenchBadgePayload(input);
    if (count === 0 && !dot) {
      workbenchSidebar.clearAppBadge(appId);
      return;
    }
    const source: WorkbenchAppBadgeSource = meta?.source ?? 'local';
    const prev = state.badgesByAppId[appId];
    if (
      prev &&
      prev.count === count &&
      prev.dot === dot &&
      prev.tone === tone &&
      prev.autoClearOnFocus === autoClearOnFocus &&
      (prev.source ?? 'local') === source &&
      (!meta?.updatedAt || prev.updatedAt === meta.updatedAt)
    ) {
      return;
    }
    const updatedAt = meta?.updatedAt ?? new Date().toISOString();
    const nextBadges: Record<string, WorkbenchAppBadge> = {
      ...state.badgesByAppId,
      [appId]: { count, dot, tone, autoClearOnFocus, source, updatedAt },
    };
    writePersistedBadges(nextBadges);
    state = {
      ...state,
      badgesByAppId: nextBadges,
    };
    emit();
  },

  clearAppBadge(appId: string): void {
    if (!appId || !(appId in state.badgesByAppId)) return;
    const nextBadges = { ...state.badgesByAppId };
    delete nextBadges[appId];
    writePersistedBadges(nextBadges);
    state = { ...state, badgesByAppId: nextBadges };
    emit();
  },

  clearAppBadgeIfAutoClear(appId: string): void {
    if (!appId) return;
    const current = state.badgesByAppId[appId];
    if (!current?.autoClearOnFocus) return;
    workbenchSidebar.clearAppBadge(appId);
    if (current.source === 'cloud') {
      const app = state.apps.find((candidate) => candidate.id === appId);
      const cloudWbId = app?.cloud?.workbenchId?.trim();
      if (cloudWbId && typeof window !== 'undefined' && typeof window.motusSeed?.workbenchCall === 'function') {
        void window.motusSeed
          .workbenchCall({
            type: 'cloud.badges.clear',
            workbenchId: cloudWbId,
            ...(app?.cloud?.providerPluginId ? { providerPluginId: app.cloud.providerPluginId } : {}),
          })
          .catch(() => undefined);
      }
    }
  },

  applyCloudBadges(
    mode: 'snapshot' | 'delta',
    badges: readonly WorkbenchCloudBadgeItem[],
    providerPluginId?: string,
  ): void {
    const providerKey = providerPluginId?.trim() || '*';
    const existingMap = cloudBadgesByProvider.get(providerKey) ?? new Map<string, WorkbenchCloudBadgeItem>();
    const nextMap = mode === 'snapshot' ? new Map<string, WorkbenchCloudBadgeItem>() : new Map(existingMap);
    for (const item of badges) {
      if (!item || typeof item.workbench_id !== 'string' || !item.workbench_id.trim()) continue;
      const wbId = item.workbench_id.trim();
      if (item.count > 0 || item.dot) {
        nextMap.set(wbId, item);
      } else {
        nextMap.delete(wbId);
      }
    }
    cloudBadgesByProvider.set(providerKey, nextMap);

    const { nextBadges, changed } = mergeCloudBadgesIntoMap(
      state.badgesByAppId,
      state.apps,
      mode,
      providerPluginId,
      badges,
    );
    if (!changed) return;
    writePersistedBadges(nextBadges);
    state = {
      ...state,
      badgesByAppId: nextBadges,
    };
    emit();
  },

  setAppCopilotConfig(appId: string, config: WorkbenchCopilotConfig | null): void {
    if (!appId) return;
    if (!config) {
      workbenchSidebar.clearAppCopilotConfig(appId);
      return;
    }
    const prev = state.copilotConfigsByAppId[appId];
    if (prev && JSON.stringify(prev) === JSON.stringify(config)) {
      return;
    }
    state = {
      ...state,
      copilotConfigsByAppId: {
        ...state.copilotConfigsByAppId,
        [appId]: config,
      },
    };
    emit();
  },

  clearAppCopilotConfig(appId: string): void {
    if (!appId || !(appId in state.copilotConfigsByAppId)) return;
    const next = { ...state.copilotConfigsByAppId };
    delete next[appId];
    state = { ...state, copilotConfigsByAppId: next };
    emit();
  },

  readPersistedMountedAppIds(): string[] {
    return readPersistedAppIdList(scopedStorageKey(MOUNTED_APPS_STORAGE_KEY));
  },

  writePersistedMountedAppIds(ids: readonly string[]): void {
    writePersistedAppIdList(scopedStorageKey(MOUNTED_APPS_STORAGE_KEY), ids);
  },

  setScope(scopeKey: string): void {
    const normalized = scopeKey.trim() || 'default';
    if (normalized === currentScopeKey) return;
    currentScopeKey = normalized;
    scopeGeneration += 1;
    refreshPromise = null;
    runningProfileKeys.clear();
    cloudBadgesByProvider.clear();
    pollingRunning = false;
    stopRunningPollTimer();
    editingAppIds.clear();
    for (const id of readPersistedEditingAppIds()) {
      editingAppIds.add(id);
    }
    const persistedBg = readPersistedAppIdList(scopedStorageKey(BACKGROUND_RUN_APPS_STORAGE_KEY));
    const persistedBadges = readPersistedBadges();
    state = {
      ...EMPTY_STATE,
      scopeKey: currentScopeKey,
      backgroundRunAppIds: persistedBg,
      badgesByAppId: persistedBadges,
    };
    pendingAction = null;
    emit();
    if (typeof window !== 'undefined' && typeof window.motusSeed?.workbenchCall === 'function') {
      void workbenchSidebar.refresh();
      requestCloudBadgesSync();
    }
  },

  async refresh(): Promise<void> {
    if (typeof window === 'undefined' || typeof window.motusSeed?.workbenchCall !== 'function') return;
    if (refreshPromise) return refreshPromise;
    const gen = scopeGeneration;
    refreshPromise = window.motusSeed
      .workbenchCall<WorkbenchSnapshot>({ type: 'snapshot' })
      .then((snap) => {
        if (gen !== scopeGeneration) return;
        workbenchSidebar.syncFromSnapshot(snap);
      })
      .catch(() => {
        if (gen !== scopeGeneration) return;
        if (!state.loaded) {
          state = { ...state, loaded: true };
          emit();
        }
      })
      .finally(() => {
        if (gen === scopeGeneration) {
          refreshPromise = null;
        }
      });
    return refreshPromise;
  },

  dispatchAction(action: WorkbenchSidebarAction): void {
    if (action.type === 'create') {
      state = { ...state, creatingNew: true, editMode: false };
      emit();
    } else if (action.type === 'select') {
      const targetApp = state.apps.find((app) => app.id === action.appId);
      const isCenteredUnbuilt =
        state.unbuiltAppIds.includes(action.appId) && targetApp?.cloud?.role !== 'shared';
      if (action.assistantProfile === 'workbench-build') {
        workbenchSidebar.setAppEditing(action.appId, true);
      }
      const shouldEdit =
        action.assistantProfile === 'workbench-build'
          ? true
          : action.assistantProfile === 'workbench-copilot'
            ? false
            : editingAppIds.has(action.appId) ||
              runningProfileKeys.has(runningKey('workbench-build', action.appId)) ||
              state.clarifyingAppIds.includes(action.appId) ||
              isCenteredUnbuilt ||
              state.pendingAskAppIds.includes(action.appId);
      const nextClarifyingAppIds =
        action.assistantProfile !== 'workbench-copilot' &&
        isCenteredUnbuilt &&
        action.appId !== state.activeAppId &&
        !state.clarifyingAppIds.includes(action.appId)
          ? [...state.clarifyingAppIds, action.appId]
          : state.clarifyingAppIds;
      state = {
        ...state,
        creatingNew: false,
        activeAppId: action.appId,
        editMode: shouldEdit,
        clarifyingAppIds: nextClarifyingAppIds,
        ...(shouldEdit ? { builderPanelOpen: true } : {}),
      };
      emit();
    } else if (action.type === 'enter-edit') {
      if (state.activeAppId && !state.creatingNew) {
        workbenchSidebar.setAppEditing(state.activeAppId, true);
      }
      state = { ...state, editMode: true, builderPanelOpen: true };
      emit();
    } else if (action.type === 'exit-edit') {
      if (state.activeAppId) {
        workbenchSidebar.setAppEditing(state.activeAppId, false);
      }
      state = { ...state, editMode: false };
      emit();
    } else if (action.type === 'toggle-builder') {
      state = { ...state, builderPanelOpen: !state.builderPanelOpen };
      emit();
    }
    if (actionListeners.size === 0) {
      pendingAction = action;
      return;
    }
    for (const listener of actionListeners) listener(action);
  },

  onAction(listener: ActionListener): () => void {
    actionListeners.add(listener);
    if (pendingAction) {
      const queued = pendingAction;
      pendingAction = null;
      queueMicrotask(() => listener(queued));
    }
    return () => {
      actionListeners.delete(listener);
    };
  },

  /** Reset store for deterministic unit tests. */
  resetForTest(next?: Partial<WorkbenchSidebarState>, options?: { keepPersisted?: boolean }): void {
    const prevScopeKey = currentScopeKey;
    currentScopeKey = 'default';
    lastSyncedBadgesSignature = '';
    scopeGeneration += 1;
    refreshPromise = null;
    runningProfileKeys.clear();
    cloudBadgesByProvider.clear();
    pollingRunning = false;
    stopRunningPollTimer();
    editingAppIds.clear();
    if (options?.keepPersisted) {
      for (const id of readPersistedEditingAppIds()) {
        editingAppIds.add(id);
      }
    } else {
      const storage = getEditingStorage();
      const baseKeys = [
        EDITING_APPS_STORAGE_KEY,
        MOUNTED_APPS_STORAGE_KEY,
        BACKGROUND_RUN_APPS_STORAGE_KEY,
        BADGES_STORAGE_KEY,
        COLLAPSED_FOLDERS_STORAGE_KEY,
        SORT_MODE_STORAGE_KEY,
      ];
      for (const baseKey of baseKeys) {
        storage?.removeItem(baseKey);
        if (prevScopeKey !== 'default') {
          storage?.removeItem(`${baseKey}:${prevScopeKey}`);
        }
      }
    }
    if (next?.runningAppIds) {
      for (const appId of next.runningAppIds) {
        if (appId) runningProfileKeys.add(runningKey('workbench-build', appId));
      }
    }
    const persistedBg = options?.keepPersisted
      ? readPersistedAppIdList(scopedStorageKey(BACKGROUND_RUN_APPS_STORAGE_KEY))
      : [];
    const persistedBadges = options?.keepPersisted ? readPersistedBadges() : {};
    state = {
      ...EMPTY_STATE,
      ...(persistedBg.length > 0 ? { backgroundRunAppIds: persistedBg } : {}),
      ...(Object.keys(persistedBadges).length > 0 ? { badgesByAppId: persistedBadges } : {}),
      ...next,
    };
    pendingAction = null;
    lastSyncedBadgesSignature = '';
    emit();
  },
};

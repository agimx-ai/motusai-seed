import type { WorkbenchManifestAppEntry } from '@motus-ai/seed-sdk/workbench/contracts';
import type { WorkbenchAssistantProfile } from '../../../shared/agent-runtime';
import type { WorkbenchSnapshot } from '../../../shared/workbench';

type Listener = () => void;
type ActionListener = (action: WorkbenchSidebarAction) => void;

export type WorkbenchPopoverAnchor = {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
};

export type WorkbenchSidebarAction =
  | { type: 'create' }
  | { type: 'import' }
  | { type: 'select'; appId: string; assistantProfile?: WorkbenchAssistantProfile }
  | { type: 'enter-edit' }
  | { type: 'exit-edit' }
  | { type: 'toggle-builder' }
  | { type: 'cloud'; anchor?: WorkbenchPopoverAnchor }
  | { type: 'history'; anchor?: WorkbenchPopoverAnchor }
  | { type: 'rename' }
  | { type: 'toggle-pin' }
  | { type: 'export-seedapp' }
  | { type: 'reload'; appId?: string }
  | { type: 'stop'; appId?: string }
  | { type: 'delete' };

export type WorkbenchSidebarState = {
  apps: readonly WorkbenchManifestAppEntry[];
  activeAppId: string;
  creatingNew: boolean;
  editMode: boolean;
  builderPanelOpen: boolean;
  runningAppIds: readonly string[];
  clarifyingAppIds: readonly string[];
  pendingAskAppIds: readonly string[];
  mountedAppIds: readonly string[];
  loaded: boolean;
};

const EMPTY_STATE: WorkbenchSidebarState = {
  apps: [],
  activeAppId: '',
  creatingNew: true,
  editMode: false,
  builderPanelOpen: true,
  runningAppIds: [],
  clarifyingAppIds: [],
  pendingAskAppIds: [],
  mountedAppIds: [],
  loaded: false,
};

let state: WorkbenchSidebarState = EMPTY_STATE;
const EDITING_APPS_STORAGE_KEY = 'motusai.workbench.editingApps.v1';
const MOUNTED_APPS_STORAGE_KEY = 'motusai.workbench.mountedApps.v1';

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
  return new Set(readPersistedAppIdList(EDITING_APPS_STORAGE_KEY));
}

function writePersistedEditingAppIds(ids: ReadonlySet<string>): void {
  writePersistedAppIdList(EDITING_APPS_STORAGE_KEY, ids);
}

const editingAppIds = readPersistedEditingAppIds();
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
  for (const listener of listeners) listener();
}

function ensureHostSubscription() {
  if (subscribedToHost || typeof window === 'undefined' || typeof window.motusSeed?.subscribe !== 'function') return;
  subscribedToHost = true;
  window.motusSeed.subscribe((event) => {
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
}

export const workbenchSidebar = {
  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    ensureHostSubscription();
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
    const activeAppId = snap.manifest.activeAppId || apps[0]?.id || '';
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
    state = {
      ...state,
      apps,
      activeAppId,
      ...(filteredMounted.length !== state.mountedAppIds.length ? { mountedAppIds: filteredMounted } : {}),
      ...(snap.pendingAskAppIds !== undefined ? { pendingAskAppIds: [...snap.pendingAskAppIds] } : {}),
      loaded: true,
    };
    emit();
  },

  isAppEditing(appId: string): boolean {
    return Boolean(appId && editingAppIds.has(appId));
  },

  isAppRunningBuild(appId: string): boolean {
    return Boolean(appId && runningProfileKeys.has(runningKey('workbench-build', appId)));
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
    state = { ...state, mountedAppIds: deduped };
    emit();
  },

  readPersistedMountedAppIds(): string[] {
    return readPersistedAppIdList(MOUNTED_APPS_STORAGE_KEY);
  },

  writePersistedMountedAppIds(ids: readonly string[]): void {
    writePersistedAppIdList(MOUNTED_APPS_STORAGE_KEY, ids);
  },

  async refresh(): Promise<void> {
    if (typeof window === 'undefined' || typeof window.motusSeed?.workbenchCall !== 'function') return;
    if (refreshPromise) return refreshPromise;
    refreshPromise = window.motusSeed
      .workbenchCall<WorkbenchSnapshot>({ type: 'snapshot' })
      .then((snap) => {
        workbenchSidebar.syncFromSnapshot(snap);
      })
      .catch(() => {
        if (!state.loaded) {
          state = { ...state, loaded: true };
          emit();
        }
      })
      .finally(() => {
        refreshPromise = null;
      });
    return refreshPromise;
  },

  dispatchAction(action: WorkbenchSidebarAction): void {
    if (action.type === 'create') {
      state = { ...state, creatingNew: true, editMode: false };
      emit();
    } else if (action.type === 'select') {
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
              state.pendingAskAppIds.includes(action.appId);
      state = {
        ...state,
        creatingNew: false,
        activeAppId: action.appId,
        editMode: shouldEdit,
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
    runningProfileKeys.clear();
    pollingRunning = false;
    stopRunningPollTimer();
    editingAppIds.clear();
    if (options?.keepPersisted) {
      for (const id of readPersistedEditingAppIds()) {
        editingAppIds.add(id);
      }
    } else {
      const storage = getEditingStorage();
      storage?.removeItem(EDITING_APPS_STORAGE_KEY);
      storage?.removeItem(MOUNTED_APPS_STORAGE_KEY);
    }
    if (next?.runningAppIds) {
      for (const appId of next.runningAppIds) {
        if (appId) runningProfileKeys.add(runningKey('workbench-build', appId));
      }
    }
    state = { ...EMPTY_STATE, ...next };
    pendingAction = null;
    emit();
  },
};

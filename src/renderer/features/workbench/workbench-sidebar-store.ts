import type { WorkbenchManifestAppEntry } from '@motus-ai/workbench-sdk/contracts';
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
  | { type: 'select'; appId: string }
  | { type: 'enter-edit' }
  | { type: 'exit-edit' }
  | { type: 'toggle-builder' }
  | { type: 'cloud'; anchor?: WorkbenchPopoverAnchor }
  | { type: 'history'; anchor?: WorkbenchPopoverAnchor }
  | { type: 'rename' }
  | { type: 'toggle-pin' }
  | { type: 'delete' };

export type WorkbenchSidebarState = {
  apps: readonly WorkbenchManifestAppEntry[];
  activeAppId: string;
  creatingNew: boolean;
  editMode: boolean;
  builderPanelOpen: boolean;
  runningAppIds: readonly string[];
  clarifyingAppIds: readonly string[];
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
  loaded: false,
};

let state: WorkbenchSidebarState = EMPTY_STATE;
const listeners = new Set<Listener>();
const actionListeners = new Set<ActionListener>();
let pendingAction: WorkbenchSidebarAction | null = null;
let refreshPromise: Promise<void> | null = null;
let subscribedToHost = false;

function emit() {
  for (const listener of listeners) listener();
}

function ensureHostSubscription() {
  if (subscribedToHost || typeof window === 'undefined' || typeof window.motusSeed?.subscribe !== 'function') return;
  subscribedToHost = true;
  window.motusSeed.subscribe((event) => {
    if (event.type === 'workbench.bundle_published') {
      void workbenchSidebar.refresh();
      const targetAppId = event.bundle.appId;
      if (state.runningAppIds.includes(targetAppId) && typeof window.motusSeed?.workbenchBuildSession === 'function') {
        void window.motusSeed
          .workbenchBuildSession({ appId: targetAppId })
          .then((sess) => {
            if (sess.run?.status !== 'running') workbenchSidebar.setAppRunning(targetAppId, false);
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
    state = { ...state, apps, activeAppId, loaded: true };
    emit();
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

  setAppRunning(appId: string, running: boolean): void {
    if (!appId) return;
    const exists = state.runningAppIds.includes(appId);
    if (running && !exists) {
      state = { ...state, runningAppIds: [...state.runningAppIds, appId] };
      emit();
    } else if (!running && exists) {
      state = { ...state, runningAppIds: state.runningAppIds.filter((id) => id !== appId) };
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
      state = { ...state, creatingNew: true, editMode: true };
      emit();
    } else if (action.type === 'select') {
      state = { ...state, creatingNew: false, activeAppId: action.appId, editMode: false };
      emit();
    } else if (action.type === 'enter-edit') {
      state = { ...state, editMode: true, builderPanelOpen: true };
      emit();
    } else if (action.type === 'exit-edit') {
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
  resetForTest(next?: Partial<WorkbenchSidebarState>): void {
    state = { ...EMPTY_STATE, ...next };
    pendingAction = null;
    emit();
  },
};

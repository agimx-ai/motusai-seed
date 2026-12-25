// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workbenchSidebar } from './workbench-sidebar-store';

describe('workbenchSidebar profile-isolated running state', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    workbenchSidebar.resetForTest();
  });

  afterEach(() => {
    workbenchSidebar.resetForTest();
    vi.useRealTimers();
    delete (window as unknown as { motusSeed?: unknown }).motusSeed;
  });

  it('keeps workbench-build running indicator active when workbench-copilot reports idle for the same app', () => {
    workbenchSidebar.setAppRunning('app-a', true, 'workbench-build');
    expect(workbenchSidebar.snapshot().runningAppIds).toEqual(['app-a']);

    // Switching apps or exiting edit mode mounts copilot briefly and reports copilot idle
    workbenchSidebar.setAppRunning('app-a', false, 'workbench-copilot');
    expect(workbenchSidebar.snapshot().runningAppIds).toEqual(['app-a']);

    // Explicitly clearing workbench-build stops the spinner
    workbenchSidebar.setAppRunning('app-a', false, 'workbench-build');
    expect(workbenchSidebar.snapshot().runningAppIds).toEqual([]);
  });

  it('polls background running entries and clears runningAppIds once the backend session finishes', async () => {
    let runStatus: 'running' | 'completed' = 'running';
    const workbenchBuildSession = vi.fn(async () => ({
      context_id: 'workbench-build:app-a',
      session_id: 'sess-1',
      messages: [],
      run: {
        run_id: 'run-1',
        session_id: 'sess-1',
        status: runStatus,
        started_at: '2026-12-01T00:00:00Z',
      },
    }));
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchBuildSession },
    });

    workbenchSidebar.setAppRunning('app-a', true, 'workbench-build');
    expect(workbenchSidebar.snapshot().runningAppIds).toEqual(['app-a']);

    await vi.advanceTimersByTimeAsync(4000);
    expect(workbenchBuildSession).toHaveBeenCalledWith({ appId: 'app-a' });
    expect(workbenchSidebar.snapshot().runningAppIds).toEqual(['app-a']);

    runStatus = 'completed';
    await vi.advanceTimersByTimeAsync(4000);
    expect(workbenchSidebar.snapshot().runningAppIds).toEqual([]);

    // Timer stops completely once no entries are running
    const callsAfterFinish = workbenchBuildSession.mock.calls.length;
    await vi.advanceTimersByTimeAsync(8000);
    expect(workbenchBuildSession.mock.calls.length).toBe(callsAfterFinish);
  });

  it('restores and updates pendingAskAppIds from snapshot and setAppPendingAsk', () => {
    workbenchSidebar.syncFromSnapshot({
      ready: true,
      rootDir: '/tmp/wb',
      manifest: { schemaVersion: 1, workbenchApiVersion: 1, activeAppId: 'app-a', apps: [] },
      catalog: null,
      bundles: {},
      lastRuntimeErrors: {},
      pendingAskAppIds: ['app-a'],
    });
    expect(workbenchSidebar.snapshot().pendingAskAppIds).toEqual(['app-a']);

    workbenchSidebar.setAppPendingAsk('app-b', true);
    expect(workbenchSidebar.snapshot().pendingAskAppIds).toEqual(['app-a', 'app-b']);

    workbenchSidebar.setAppPendingAsk('app-a', false);
    expect(workbenchSidebar.snapshot().pendingAskAppIds).toEqual(['app-b']);
  });

  it('isolates persisted lists and in-memory state per organization scope and ignores stale refresh responses', async () => {
    const map = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
      key: (index: number) => Array.from(map.keys())[index] ?? null,
      removeItem: (key: string) => {
        map.delete(key);
      },
      setItem: (key: string, value: string) => {
        map.set(key, String(value));
      },
    } satisfies Storage);
    try {
      let resolveStaleSnapshot!: (snap: unknown) => void;
      const stalePromise = new Promise((resolve) => {
        resolveStaleSnapshot = resolve;
      });
      const defaultSnapshot = {
        ready: true,
        rootDir: '/tmp/wb-default',
        manifest: {
          schemaVersion: 1,
          workbenchApiVersion: 1,
          activeAppId: 'default-app',
          apps: [
            {
              id: 'default-app',
              name: '默认工作台',
              slug: 'default-app',
              icon: 'blocks',
              description: '',
              createdAt: '2026-12-11T00:00:00Z',
              updatedAt: '2026-12-11T00:00:00Z',
              order: 0,
              pinned: false,
              entryPath: 'src/App.tsx',
            },
          ],
        },
        catalog: null,
        bundles: {},
        lastRuntimeErrors: {},
        pendingAskAppIds: [],
      };
      const freshSnapshot = {
        ready: true,
        rootDir: '/tmp/wb-org-b',
        manifest: {
          schemaVersion: 1,
          workbenchApiVersion: 1,
          activeAppId: 'org-b-app',
          apps: [
            {
              id: 'org-b-app',
              name: '组织 B 工作台',
              slug: 'org-b-app',
              icon: 'blocks',
              description: '',
              createdAt: '2026-12-11T00:00:00Z',
              updatedAt: '2026-12-11T00:00:00Z',
              order: 0,
              pinned: false,
              entryPath: 'src/App.tsx',
            },
          ],
        },
        catalog: null,
        bundles: {},
        lastRuntimeErrors: {},
        pendingAskAppIds: [],
      };
      let callCount = 0;
      const workbenchCall = vi.fn(async (op?: { type?: string }) => {
        if (op?.type && op.type !== 'snapshot') return { ok: true, entries: [] };
        callCount += 1;
        if (callCount === 1) return stalePromise;
        if (callCount === 2) return freshSnapshot;
        return defaultSnapshot;
      });
      Object.defineProperty(window, 'motusSeed', {
        configurable: true,
        value: { workbenchCall },
      });

      // Populate state and persisted storage in default scope
      workbenchSidebar.setAppEditing('default-app', true);
      workbenchSidebar.setAppBackgroundRun('default-app', true);
      workbenchSidebar.writePersistedMountedAppIds(['default-app']);
      workbenchSidebar.writeCollapsedFolderIds(['folder-default']);
      workbenchSidebar.writeSortMode('name');
      workbenchSidebar.setAppBadge('default-app', { count: 3 });

      // Switch to Org A (triggers call #1 -> stalePromise) and populate isolated values
      workbenchSidebar.setScope('org:org-a');
      expect(workbenchSidebar.snapshot().scopeKey).toBe('org:org-a');
      expect(workbenchSidebar.snapshot().badgesByAppId).toEqual({});
      expect(workbenchSidebar.snapshot().backgroundRunAppIds).toEqual([]);
      expect(workbenchSidebar.isAppEditing('default-app')).toBe(false);
      expect(workbenchSidebar.readSortMode()).toBe('recent');
      expect(workbenchSidebar.readCollapsedFolderIds()).toEqual([]);

      workbenchSidebar.setAppEditing('org-a-app', true);
      workbenchSidebar.setAppBackgroundRun('org-a-app', true);
      workbenchSidebar.writePersistedMountedAppIds(['org-a-app']);
      workbenchSidebar.writeCollapsedFolderIds(['folder-org-a']);
      workbenchSidebar.writeSortMode('manual');

      // Re-use in-flight Org A refresh, then immediately switch to Org B (call #2 -> freshSnapshot) before Org A resolves
      const orgARefresh = workbenchSidebar.refresh();
      workbenchSidebar.setScope('org:org-b');
      expect(workbenchSidebar.snapshot().scopeKey).toBe('org:org-b');
      expect(workbenchSidebar.isAppEditing('org-a-app')).toBe(false);

      // Resolve stale Org A snapshot — it must NOT overwrite Org B
      resolveStaleSnapshot({
        ready: true,
        rootDir: '/tmp/wb-org-a',
        manifest: {
          schemaVersion: 1,
          workbenchApiVersion: 1,
          activeAppId: 'org-a-app',
          apps: [
            {
              id: 'org-a-app',
              name: '组织 A 工作台',
              slug: 'org-a-app',
              icon: 'blocks',
              description: '',
              createdAt: '2026-12-11T00:00:00Z',
              updatedAt: '2026-12-11T00:00:00Z',
              order: 0,
              pinned: false,
              entryPath: 'src/App.tsx',
            },
          ],
        },
        catalog: null,
        bundles: {},
        lastRuntimeErrors: {},
      });
      await orgARefresh;
      await Promise.resolve();
      await Promise.resolve();

      expect(workbenchSidebar.snapshot().apps.map((app) => app.id)).toEqual(['org-b-app']);
      expect(workbenchSidebar.snapshot().activeAppId).toBe('org-b-app');

      // Switching back to default (call #3 -> defaultSnapshot) restores default localStorage keys untouched
      workbenchSidebar.setScope('default');
      await Promise.resolve();
      await Promise.resolve();
      expect(workbenchSidebar.isAppEditing('default-app')).toBe(true);
      expect(workbenchSidebar.snapshot().backgroundRunAppIds).toEqual(['default-app']);
      expect(workbenchSidebar.readPersistedMountedAppIds()).toEqual(['default-app']);
      expect(workbenchSidebar.readCollapsedFolderIds()).toEqual(['folder-default']);
      expect(workbenchSidebar.readSortMode()).toBe('name');

      // Org A keys remain isolated in localStorage under ':org:org-a'
      expect(JSON.parse(localStorage.getItem('motusai.workbench.editingApps.v1:org:org-a') ?? '[]')).toEqual(['org-a-app']);
      expect(JSON.parse(localStorage.getItem('motusai.workbench.editingApps.v1') ?? '[]')).toEqual(['default-app']);
      workbenchSidebar.setScope('org:org-a');
      expect(workbenchSidebar.readSortMode()).toBe('manual');
      expect(workbenchSidebar.readCollapsedFolderIds()).toEqual(['folder-org-a']);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('persists badges per organization across unmount/reload, prunes deleted apps, and merges cloud badges with autoClearOnFocus', async () => {
    const map = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() {
        return map.size;
      },
      clear: () => map.clear(),
      getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
      key: (index: number) => Array.from(map.keys())[index] ?? null,
      removeItem: (key: string) => {
        map.delete(key);
      },
      setItem: (key: string, value: string) => {
        map.set(key, String(value));
      },
    } satisfies Storage);

    try {
      const workbenchCall = vi.fn(async (op: { type: string }) => {
        if (op.type === 'cloud.badges.list') {
          return { entries: [] };
        }
        if (op.type === 'snapshot') {
          return {
            ready: true,
            rootDir: '/tmp/wb',
            manifest: { schemaVersion: 1, workbenchApiVersion: 1, activeAppId: 'app-local', apps: [] },
            catalog: null,
            bundles: {},
            lastRuntimeErrors: {},
            pendingAskAppIds: [],
          };
        }
        return { ok: true };
      });
      let emitHostEvent: ((event: unknown) => void) | null = null;
      const subscribe = vi.fn((listener: (event: unknown) => void) => {
        emitHostEvent = listener;
        return () => {
          if (emitHostEvent === listener) emitHostEvent = null;
        };
      });
      Object.defineProperty(window, 'motusSeed', {
        configurable: true,
        value: { workbenchCall, subscribe },
      });

      const unsub = workbenchSidebar.subscribe(() => undefined);

      // Unmounting frame keeps local badge and writes to scoped localStorage
      workbenchSidebar.setMountedAppIds(['app-local']);
      workbenchSidebar.setAppBadge('app-local', { count: 4, tone: 'warning' });
      workbenchSidebar.setMountedAppIds([]);
      expect(workbenchSidebar.snapshot().badgesByAppId['app-local']?.count).toBe(4);
      expect(JSON.parse(localStorage.getItem('motusai.workbench.badges.v1') ?? '{}')['app-local']?.count).toBe(4);

      // Switching org isolates badges and restores them on switch back
      workbenchSidebar.setScope('org:org-x');
      expect(workbenchSidebar.snapshot().badgesByAppId).toEqual({});
      workbenchSidebar.setScope('default');
      expect(workbenchSidebar.snapshot().badgesByAppId['app-local']?.count).toBe(4);

      // Resetting with keepPersisted simulates cold client restart
      workbenchSidebar.resetForTest(undefined, { keepPersisted: true });
      expect(workbenchSidebar.snapshot().badgesByAppId['app-local']?.count).toBe(4);

      // Cloud badge arrives BEFORE manifest snapshot loads -> queued and applied once snapshot lands
      expect(emitHostEvent).toBeTruthy();
      emitHostEvent!({
        type: 'workbench.badges.changed',
        mode: 'snapshot',
        providerPluginId: 'provider.mock',
        badges: [
          {
            workbench_id: 'wb-cloud-1',
            count: 7,
            dot: false,
            tone: 'danger',
            auto_clear_on_focus: true,
            updated_at: '2026-12-14T10:00:00Z',
          },
        ],
      });

      workbenchSidebar.syncFromSnapshot({
        ready: true,
        rootDir: '/tmp/wb',
        manifest: {
          schemaVersion: 1,
          workbenchApiVersion: 1,
          activeAppId: 'app-cloud',
          apps: [
            {
              id: 'app-cloud',
              name: '云端审批台',
              icon: 'blocks',
              description: '',
              updatedAt: '2026-12-14T00:00:00Z',
              order: 0,
              pinned: false,
              cloud: {
                workbenchId: 'wb-cloud-1',
                role: 'shared',
                permission: 'view_only',
                dataAccess: 'read',
                headSeq: 1,
                isFork: false,
                providerPluginId: 'provider.mock',
              },
            },
          ],
        },
        catalog: null,
        bundles: {},
        lastRuntimeErrors: {},
      });

      // Deleted 'app-local' is pruned from state & localStorage; 'app-cloud' receives cloud badge
      expect(workbenchSidebar.snapshot().badgesByAppId['app-local']).toBeUndefined();
      expect(JSON.parse(localStorage.getItem('motusai.workbench.badges.v1') ?? '{}')['app-local']).toBeUndefined();
      expect(workbenchSidebar.snapshot().badgesByAppId['app-cloud']).toMatchObject({
        count: 7,
        tone: 'danger',
        autoClearOnFocus: true,
        source: 'cloud',
        updatedAt: '2026-12-14T10:00:00Z',
      });

      // autoClearOnFocus clears badge and calls cloud.badges.clear
      workbenchSidebar.clearAppBadgeIfAutoClear('app-cloud');
      expect(workbenchSidebar.snapshot().badgesByAppId['app-cloud']).toBeUndefined();
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.badges.clear',
        workbenchId: 'wb-cloud-1',
        providerPluginId: 'provider.mock',
      });

      unsub();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

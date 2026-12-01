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
});

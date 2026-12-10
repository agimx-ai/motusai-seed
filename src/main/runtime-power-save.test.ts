import { describe, expect, it, vi } from 'vitest';

const blockerState = {
  nextId: 1,
  started: new Set<number>(),
  startCalls: 0,
  stopCalls: 0,
};

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPreferredSystemLanguages: () => ['zh-CN'],
    getLocale: () => 'zh-CN',
    getVersion: () => '0.0.0-test',
  },
  BrowserWindow: class {},
  powerSaveBlocker: {
    start: vi.fn(() => {
      blockerState.startCalls += 1;
      const id = blockerState.nextId++;
      blockerState.started.add(id);
      return id;
    }),
    stop: vi.fn((id: number) => {
      blockerState.stopCalls += 1;
      blockerState.started.delete(id);
    }),
    isStarted: vi.fn((id: number) => blockerState.started.has(id)),
  },
  shell: {},
  ipcMain: {},
  session: { defaultSession: { protocol: { handle: vi.fn() } } },
}));
vi.mock('./app/updater', () => ({ SeedUpdater: class {} }));

import { SeedRuntime, shouldBlockSystemSleep } from './runtime';

describe('Task-scoped powerSaveBlocker management', () => {
  it('evaluates sleep blocking strictly based on setting and active work', () => {
    expect(shouldBlockSystemSleep(true, 0, 'idle', 0)).toBe(false);
    expect(shouldBlockSystemSleep(true, 0, 'paused', 0)).toBe(false);
    expect(shouldBlockSystemSleep(true, 0, 'failed', 0)).toBe(false);

    expect(shouldBlockSystemSleep(true, 1, 'idle', 0)).toBe(true);
    expect(shouldBlockSystemSleep(true, 0, 'recording', 0)).toBe(true);
    expect(shouldBlockSystemSleep(true, 0, 'starting', 0)).toBe(true);
    expect(shouldBlockSystemSleep(true, 0, 'stopping', 0)).toBe(true);
    expect(shouldBlockSystemSleep(true, 0, 'idle', 1)).toBe(true);

    expect(shouldBlockSystemSleep(false, 2, 'recording', 1)).toBe(false);
  });

  it('acquires blocker only while tasks, audio recording, or workbench builds are active and releases when idle or disabled', () => {
    blockerState.started.clear();
    blockerState.startCalls = 0;
    blockerState.stopCalls = 0;

    let enabled = true;
    let audioState: 'idle' | 'starting' | 'recording' | 'paused' | 'stopping' | 'failed' = 'idle';
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      activeTasks: new Set<string>(),
      activeAgentRuns: new Set<string>(),
      powerSaveBlockerId: null as number | null,
      store: {
        preventSystemSleep: () => enabled,
      },
      audioService: {
        snapshot: () => ({ state: audioState }),
      },
    }) as SeedRuntime & {
      activeTasks: Set<string>;
      activeAgentRuns: Set<string>;
      powerSaveBlockerId: number | null;
      syncPreventSystemSleep: () => void;
    };

    // Idle at startup even with preventSystemSleep = true -> no assertion held.
    runtime.syncPreventSystemSleep();
    expect(blockerState.started.size).toBe(0);
    expect(blockerState.startCalls).toBe(0);

    // Active plugin task -> assertion acquired.
    runtime.activeTasks.add('req-1');
    runtime.syncPreventSystemSleep();
    expect(blockerState.started.size).toBe(1);
    expect(blockerState.startCalls).toBe(1);

    // Task finished -> assertion released immediately.
    runtime.activeTasks.clear();
    runtime.syncPreventSystemSleep();
    expect(blockerState.started.size).toBe(0);
    expect(blockerState.stopCalls).toBe(1);

    // Audio recording -> assertion acquired, paused/idle -> released.
    audioState = 'recording';
    runtime.syncPreventSystemSleep();
    expect(blockerState.started.size).toBe(1);
    audioState = 'idle';
    runtime.syncPreventSystemSleep();
    expect(blockerState.started.size).toBe(0);

    // Workbench build run active -> acquired, setting turned off -> released immediately.
    runtime.activeAgentRuns.add('run-1');
    runtime.syncPreventSystemSleep();
    expect(blockerState.started.size).toBe(1);
    enabled = false;
    runtime.syncPreventSystemSleep();
    expect(blockerState.started.size).toBe(0);
  });
});

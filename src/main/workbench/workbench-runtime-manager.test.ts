import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const forkMock = vi.fn();

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '/mock/app',
    getVersion: () => '0.3.0',
  },
  utilityProcess: {
    fork: (...args: unknown[]) => forkMock(...args),
  },
}));

import { WorkbenchRuntimeManager } from './workbench-runtime-manager';

function createFakeChild() {
  const emitter = new EventEmitter() as EventEmitter & {
    postMessage: ReturnType<typeof vi.fn>;
    kill: ReturnType<typeof vi.fn>;
  };
  emitter.postMessage = vi.fn((command: { type?: string; requestId?: string; operation?: { type?: string } }) => {
    if (command.type === 'start') {
      queueMicrotask(() => emitter.emit('message', { type: 'ready' }));
      return;
    }
    if (command.type === 'stop') {
      queueMicrotask(() => emitter.emit('exit', 0));
      return;
    }
    if (command.type === 'call' && command.requestId && command.operation?.type === 'app.bundle') {
      queueMicrotask(() =>
        emitter.emit('message', {
          type: 'result',
          requestId: command.requestId,
          ok: true,
          result: { appId: 'app-1', bundleHash: 'hash-1', entryHtml: '<div />' },
        }),
      );
    }
  });
  emitter.kill = vi.fn(() => {
    queueMicrotask(() => emitter.emit('exit', 1));
  });
  return emitter;
}

describe('WorkbenchRuntimeManager scope isolation', () => {
  it('keeps default rootDir unchanged when scope is null and isolates per organization when set', async () => {
    forkMock.mockImplementation(() => createFakeChild());
    const dataPath = '/tmp/seed-user-data';
    const manager = new WorkbenchRuntimeManager(
      dataPath,
      () => 'zh-CN',
      async () => ({}),
      () => undefined,
    );

    expect(manager.getScope()).toBeNull();
    expect(manager.rootDir()).toBe(join(dataPath, 'workbench'));

    // Cache a bundle in default scope
    const defaultBundle = await manager.getBundle('app-1', 'published');
    expect(defaultBundle).toMatchObject({ appId: 'app-1', bundleHash: 'hash-1' });
    expect(manager.getCachedBundle('app-1')).toBeDefined();

    // Switch to Org A: rootDir moves to workbench-orgs/org-a, caches clear, previous worker stops cleanly
    const switched = await manager.setScope('org-a');
    expect(switched).toBe(true);
    expect(manager.getScope()).toBe('org-a');
    expect(manager.rootDir()).toBe(join(dataPath, 'workbench-orgs', 'org-a'));
    expect(manager.getCachedBundle('app-1')).toBeUndefined();

    // Same scope is a no-op
    expect(await manager.setScope('org-a')).toBe(false);

    // Calling in Org A boots a new worker with Org A rootDir
    await manager.getBundle('app-1', 'published');
    const orgAChild = forkMock.mock.results[1]?.value;
    expect(orgAChild.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'start',
        config: expect.objectContaining({ rootDir: join(dataPath, 'workbench-orgs', 'org-a') }),
      }),
    );

    // Unsafe characters are sanitized cleanly without escaping workbench-orgs
    await manager.setScope('org/../../bad');
    expect(manager.rootDir()).toBe(join(dataPath, 'workbench-orgs', 'org_.._.._bad'));

    // Invalid empty/dot segments reject
    await expect(manager.setScope('..')).rejects.toThrow('Invalid workbench organization scope.');

    // Switching back to null restores <dataPath>/workbench
    await manager.setScope(null);
    expect(manager.getScope()).toBeNull();
    expect(manager.rootDir()).toBe(join(dataPath, 'workbench'));
  });
});

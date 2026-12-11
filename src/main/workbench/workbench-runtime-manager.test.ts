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
  emitter.postMessage = vi.fn(
    (command: { type?: string; requestId?: string; operation?: { type?: string; organizationId?: string | null } }) => {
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
        return;
      }
      if (command.type === 'call' && command.requestId && command.operation?.type === 'scope.set') {
        queueMicrotask(() =>
          emitter.emit('message', {
            type: 'result',
            requestId: command.requestId,
            ok: true,
            result: { ready: true, scopeOrgId: command.operation?.organizationId ?? null },
          }),
        );
      }
    },
  );
  emitter.kill = vi.fn(() => {
    queueMicrotask(() => emitter.emit('exit', 1));
  });
  return emitter;
}

describe('WorkbenchRuntimeManager unified workbench scoping', () => {
  it('uses unified workbench rootDir, forwards live scope.set updates without restarting worker, and validates scope segments', async () => {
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

    const child = forkMock.mock.results[0]?.value;
    expect(child.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'start',
        config: expect.objectContaining({ rootDir: join(dataPath, 'workbench'), scopeOrgId: null }),
      }),
    );

    // Switch to Org A: rootDir remains unified <dataPath>/workbench and live worker receives scope.set
    const switched = await manager.setScope('org-a');
    expect(switched).toBe(true);
    expect(manager.getScope()).toBe('org-a');
    expect(manager.rootDir()).toBe(join(dataPath, 'workbench'));
    expect(child.postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'call',
        operation: { type: 'scope.set', organizationId: 'org-a' },
      }),
    );

    // Same scope is a no-op
    expect(await manager.setScope('org-a')).toBe(false);

    // Worker process was not needlessly forked a second time
    expect(forkMock).toHaveBeenCalledTimes(1);

    // Invalid empty/dot segments reject
    await expect(manager.setScope('..')).rejects.toThrow('Invalid workbench organization scope.');

    // Switching back to null keeps unified rootDir and dispatches scope.set(null)
    await manager.setScope(null);
    expect(manager.getScope()).toBeNull();
    expect(manager.rootDir()).toBe(join(dataPath, 'workbench'));
    expect(child.postMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'call',
        operation: { type: 'scope.set', organizationId: null },
      }),
    );
  });
});

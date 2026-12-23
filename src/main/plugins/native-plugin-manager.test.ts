import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NativePluginRuntimeSnapshot, SeedPluginRuntimeDefinition, WorkerCommand } from '../../shared/contracts';
import type { NativePluginCommand, NativePluginEvent } from '../../shared/native-plugin-process';

class FakeUtilityChild extends EventEmitter {
  readonly sentCommands: NativePluginCommand[] = [];
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  killed = false;

  postMessage(command: NativePluginCommand) {
    this.sentCommands.push(command);
  }

  kill() {
    this.killed = true;
    this.emit('exit', 0);
  }

  emitEvent(event: NativePluginEvent) {
    this.emit('message', event);
  }

  exitClean(code = 0) {
    this.emit('exit', code);
  }
}

const forkedChildren: FakeUtilityChild[] = [];

vi.mock('electron', () => ({
  utilityProcess: {
    fork: vi.fn(() => {
      const child = new FakeUtilityChild();
      forkedChildren.push(child);
      return child;
    }),
  },
}));

import { NativePluginManager, isLazyEligibleSnapshot } from './native-plugin-manager';
import { PluginRuntimeSnapshotCache, nativePluginSnapshotFingerprint } from './plugin-runtime-snapshot-cache';

function makePlugin(packageId = 'com.motusai.seed.test'): SeedPluginRuntimeDefinition {
  return {
    api_version: 2,
    has_service: true,
    resources: [],
    sdk_manifest: { id: packageId, version: '1.0.0', minSeedVersion: '0.1.0', name: packageId } as never,
    package_id: packageId,
    version: '1.0.0',
    publisher_type: 'official',
    runtime_kind: 'native-host',
    root_path: `/tmp/${packageId}`,
    entry_path: `/tmp/${packageId}/main.js`,
    sidecars: [],
    permissions: [],
    configuration_revision: 'rev-1',
    consumes: [],
    capabilities: [],
  };
}

function makeConfiguration(pluginDataRoot = '/tmp/plugin-data'): Extract<WorkerCommand, { type: 'configure' }> {
  return {
    type: 'configure',
    locale: 'zh-CN',
    pluginDataRoot,
    plugins: [],
    cloudUrl: '',
    accessToken: '',
  } as unknown as Extract<WorkerCommand, { type: 'configure' }>;
}

describe('PluginRuntimeSnapshotCache & NativePluginManager lazy lifecycle', () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    forkedChildren.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('persists and prunes cached snapshots by plugin fingerprint', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-snap-cache-'));
    tempDirs.push(dir);
    const plugin = makePlugin('com.motusai.seed.lazy');
    const fp = nativePluginSnapshotFingerprint(plugin, 'zh-CN');
    const snapshot: NativePluginRuntimeSnapshot = {
      capabilities: ['demo.cap'],
      connections: [],
    };

    const cache = new PluginRuntimeSnapshotCache(dir);
    cache.set(plugin.package_id, fp, snapshot);

    const reloaded = new PluginRuntimeSnapshotCache(dir);
    expect(reloaded.get(plugin.package_id, fp)).toEqual(snapshot);
    expect(reloaded.get(plugin.package_id, 'stale-fp')).toBeNull();

    expect(reloaded.prune(new Map())).toBe(true);
    expect(new PluginRuntimeSnapshotCache(dir).get(plugin.package_id, fp)).toBeNull();
  });

  it('skips startup spawn when cached snapshot is lazy-eligible, spawns single-flight on call, and reclaims on idle without dropping snapshot', async () => {
    vi.useFakeTimers();
    const snapshots: Array<{ packageId: string; snapshot: NativePluginRuntimeSnapshot | null }> = [];
    const failures: Array<{ packageId: string; event: string }> = [];
    const invokeBroker = vi.fn(async () => undefined);

    const manager = new NativePluginManager(
      'MotusAI Seed',
      invokeBroker,
      (packageId, snapshot) => snapshots.push({ packageId, snapshot }),
      (packageId, event) => failures.push({ packageId, event }),
      () => undefined,
      () => undefined,
      undefined,
      { idleTimeoutMs: 500 },
    );

    const plugin = makePlugin('com.motusai.seed.lazy');
    const cachedSnapshot: NativePluginRuntimeSnapshot = {
      capabilities: ['demo.run'],
      connections: [],
    };
    expect(isLazyEligibleSnapshot(cachedSnapshot)).toBe(true);

    // 1. Cold start with cached lazy-eligible snapshot: 0 processes spawned, snapshot emitted immediately.
    const started = await manager.start(plugin, makeConfiguration(), cachedSnapshot);
    expect(started).toEqual(cachedSnapshot);
    expect(forkedChildren).toHaveLength(0);
    expect(snapshots).toEqual([{ packageId: plugin.package_id, snapshot: cachedSnapshot }]);

    // 2. Concurrent calls trigger only one single-flight UtilityProcess fork.
    const callA = manager.call(plugin.package_id, { type: 'service-call', method: 'a', arguments: {} }, 'req-1');
    const callB = manager.call(plugin.package_id, { type: 'service-call', method: 'b', arguments: {} }, 'req-2');
    expect(forkedChildren).toHaveLength(1);
    const child1 = forkedChildren[0]!;
    expect(child1.sentCommands[0]?.type).toBe('start');

    child1.emitEvent({ type: 'ready', snapshot: cachedSnapshot });
    await vi.waitFor(() => {
      expect(child1.sentCommands.filter((cmd) => cmd.type === 'call')).toHaveLength(2);
    });
    child1.emitEvent({ type: 'result', requestId: 'req-1', ok: true, result: { res: 'A' } });
    child1.emitEvent({ type: 'result', requestId: 'req-2', ok: true, result: { res: 'B' } });
    expect(await Promise.all([callA, callB])).toEqual([{ res: 'A' }, { res: 'B' }]);

    // 3. After idleTimeoutMs with 0 pending calls, process is gracefully stopped; snapshot stays alive & 0 failures emitted.
    snapshots.length = 0;
    await vi.advanceTimersByTimeAsync(550);
    expect(child1.sentCommands.at(-1)).toEqual({ type: 'stop' });
    // Even if the stopping worker tears down capabilities in reverse order and emits seed.plugin-capabilities, host ignores it.
    child1.emitEvent({
      type: 'host.invoke',
      requestId: 'stop-caps-1',
      service: 'seed.plugin-capabilities',
      arguments: { definitions: [] },
    });
    await vi.waitFor(() => {
      expect(child1.sentCommands.at(-1)).toEqual({
        type: 'host.result',
        requestId: 'stop-caps-1',
        ok: true,
        result: null,
      });
    });
    expect(invokeBroker).not.toHaveBeenCalled();
    child1.exitClean(0);
    expect(failures).toEqual([]);
    expect(snapshots).toEqual([]);

    // 4. Subsequent call seamlessly re-spawns process on demand.
    const callC = manager.call(plugin.package_id, { type: 'service-call', method: 'c', arguments: {} }, 'req-3');
    expect(forkedChildren).toHaveLength(2);
    const child2 = forkedChildren[1]!;
    child2.emitEvent({ type: 'ready', snapshot: cachedSnapshot });
    await vi.waitFor(() => {
      expect(child2.sentCommands.filter((cmd) => cmd.type === 'call')).toHaveLength(1);
    });
    child2.emitEvent({ type: 'result', requestId: 'req-3', ok: true, result: { res: 'C' } });
    expect(await callC).toEqual({ res: 'C' });

    // 5. Explicit stop clears snapshot and stops process cleanly.
    const stopPromise = manager.stop(plugin.package_id);
    child2.exitClean(0);
    await stopPromise;
    expect(snapshots.at(-1)).toEqual({ packageId: plugin.package_id, snapshot: null });
  });

  it('never lazily skips or idle-reclaims plugins with persistent connections or localApi', async () => {
    vi.useFakeTimers();
    const manager = new NativePluginManager(
      'MotusAI Seed',
      async () => undefined,
      () => undefined,
      () => undefined,
      () => undefined,
      () => undefined,
      undefined,
      { idleTimeoutMs: 100 },
    );

    const persistentPlugin = makePlugin('com.motusai.seed.persistent');
    const persistentSnapshot: NativePluginRuntimeSnapshot = {
      capabilities: ['bot.connect'],
      connections: [{ id: 'bot-1', label: 'Bot', status: 'connected' } as never],
    };
    expect(isLazyEligibleSnapshot(persistentSnapshot)).toBe(false);

    const startPromise = manager.start(persistentPlugin, makeConfiguration(), persistentSnapshot);
    expect(forkedChildren).toHaveLength(1);
    const child = forkedChildren[0]!;
    child.emitEvent({ type: 'ready', snapshot: persistentSnapshot });
    expect(await startPromise).toEqual(persistentSnapshot);

    // Even after advancing past idleTimeoutMs, persistent plugin receives NO stop command.
    await vi.advanceTimersByTimeAsync(500);
    expect(child.sentCommands.some((cmd) => cmd.type === 'stop')).toBe(false);

    const localApiSnapshot: NativePluginRuntimeSnapshot = {
      capabilities: [],
      connections: [],
      localApi: { id: 'local', basePath: '/local' } as never,
    };
    expect(isLazyEligibleSnapshot(localApiSnapshot)).toBe(false);

    const eventSubscriberPlugin: SeedPluginRuntimeDefinition = {
      ...makePlugin('com.motusai.seed.event-subscriber'),
      consumes: [{ capability: 'recording', events: ['meeting.completed'] }],
    };
    const plainSnapshot: NativePluginRuntimeSnapshot = {
      capabilities: ['notes.export'],
      connections: [],
    };
    expect(isLazyEligibleSnapshot(plainSnapshot, eventSubscriberPlugin)).toBe(false);

    const subStart = manager.start(eventSubscriberPlugin, makeConfiguration(), plainSnapshot);
    expect(forkedChildren).toHaveLength(2);
    const subChild = forkedChildren[1]!;
    subChild.emitEvent({ type: 'ready', snapshot: plainSnapshot });
    expect(await subStart).toEqual(plainSnapshot);

    await vi.advanceTimersByTimeAsync(500);
    expect(subChild.sentCommands.some((cmd) => cmd.type === 'stop')).toBe(false);
  });
});

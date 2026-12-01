import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerCommand, WorkerEvent } from '../../shared/contracts';

const state = vi.hoisted(() => ({
  children: [] as Array<{
    messages: WorkerCommand[];
    emit(event: string, ...args: unknown[]): void;
  }>,
}));

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  class Child extends EventEmitter {
    messages: WorkerCommand[] = [];
    stdout = new EventEmitter();
    stderr = new EventEmitter();

    constructor() {
      super();
      state.children.push(this);
    }

    postMessage(message: WorkerCommand) {
      this.messages.push(message);
      if (message.type === 'shutdown')
        queueMicrotask(() =>
          this.emit('message', {
            type: 'host.invoke',
            requestId: 'shutdown-request',
            service: 'seed.native.stop',
            arguments: {},
          } satisfies WorkerEvent),
        );
      if (message.type === 'host.result' && message.requestId === 'shutdown-request') {
        queueMicrotask(() => this.emit('exit', 0));
      }
    }

    kill() {
      this.emit('exit', 9);
    }
  }

  return { utilityProcess: { fork: () => new Child() } };
});

import { ConnectorManager } from './connector-manager';

describe('ConnectorManager', () => {
  const configuration = {
    type: 'configure' as const, appVersion: '0.3.5', locale: 'en-US',
    backupRoot: '/isolated/backups', pluginDataRoot: '/isolated/data', plugins: [],
  };

  it('waits for the matching backend configuration acknowledgement', async () => {
    const manager = new ConnectorManager('Seed', () => {});
    const completed = vi.fn();
    const first = manager.configure(configuration).then(completed);
    const second = manager.configure(configuration).then(completed);
    const child = state.children[0]!;
    const [one, two] = child.messages as Array<Extract<WorkerCommand, { type: 'configure' }>>;
    await Promise.resolve();
    expect(completed).not.toHaveBeenCalled();
    child.emit('message', { type: 'configure.result', requestId: one!.requestId!, ok: true });
    await first;
    expect(completed).toHaveBeenCalledTimes(1);
    child.emit('message', { type: 'configure.result', requestId: two!.requestId!, ok: true });
    await second;
    expect(completed).toHaveBeenCalledTimes(2);
    child.emit('exit', 0);
  });

  it('rejects a failed configuration and can configure the next build', async () => {
    const manager = new ConnectorManager('Seed', () => {});
    const failed = manager.configure(configuration);
    const child = state.children[0]!;
    const one = child.messages[0] as Extract<WorkerCommand, { type: 'configure' }>;
    child.emit('message', { type: 'configure.result', requestId: one.requestId!, ok: false, error: 'Startup failed' });
    await expect(failed).rejects.toThrow('Startup failed');
    const recovered = manager.configure(configuration);
    const two = child.messages[1] as Extract<WorkerCommand, { type: 'configure' }>;
    child.emit('message', { type: 'configure.result', requestId: two.requestId!, ok: true });
    await expect(recovered).resolves.toBeUndefined();
    child.emit('exit', 0);
  });

  it('rejects pending page startup when the connector exits', async () => {
    const manager = new ConnectorManager('Seed', () => {});
    const pending = manager.configure(configuration);
    state.children[0]!.emit('exit', 7);
    await expect(pending).rejects.toThrow('本地连接器已退出');
  });

  it('forwards the caller trace with a plugin capability request', async () => {
    const manager = new ConnectorManager('Seed', (event) => {
      if (event.type === 'host.invoke') manager.send({ type: 'host.result', requestId: event.requestId, ok: true });
    });
    const trace = { trace_id: 'request-trace', span_id: 'broker-span' };
    const pending = manager.invokePluginCapability(
      'com.example.consumer',
      { capability: 'probe', method: 'echo', arguments: {} },
      [],
      undefined,
      trace,
    );
    const child = state.children[0]!;
    const command = child.messages.find((item) => item.type === 'plugin.capability.invoke')!;
    expect(command).toMatchObject({ trace });
    child.emit('message', {
      type: 'plugin.capability.result',
      requestId: command.requestId,
      ok: true,
      result: null,
    } satisfies WorkerEvent);
    await expect(pending).resolves.toBeNull();
    await manager.stop();
  });

  it('forwards cancellation to the capability router and waits for the provider terminal result', async () => {
    const manager = new ConnectorManager('Seed', (event) => {
      if (event.type === 'host.invoke') manager.send({ type: 'host.result', requestId: event.requestId, ok: true });
    });
    const controller = new AbortController();
    const pending = manager.invokePluginCapability(
      'com.example.consumer',
      { capability: 'probe', method: 'echo', arguments: {} },
      [],
      controller.signal,
    );
    const child = state.children[0];
    const command = child.messages.find((item) => item.type === 'plugin.capability.invoke')!;
    controller.abort();
    expect(child.messages.at(-1)).toEqual({ type: 'plugin.capability.cancel', requestId: command.requestId });
    child.emit('message', {
      type: 'plugin.capability.result',
      requestId: command.requestId,
      ok: false,
      error: 'Cancelled',
      errorCode: 'probe_cancelled',
    });
    await expect(pending).rejects.toMatchObject({ code: 'probe_cancelled' });
    await manager.stop();
  });
  beforeEach(() => {
    state.children.length = 0;
  });

  it.each([true, false])(
    'preserves error parameters and billing returned by the capability router (complete=%s)',
    async (complete) => {
      const manager = new ConnectorManager('Seed', (event) => {
        if (event.type === 'host.invoke')
          manager.send({ type: 'host.result', requestId: event.requestId, ok: true, result: null });
      });
      manager.start();
      const pending = manager.invokePluginCapability(
        'com.example.consumer',
        { capability: 'probe', method: 'echo', arguments: {} },
        [],
      );
      const command = state.children[0]!.messages.find((message) => message.type === 'plugin.capability.invoke')!;
      state.children[0]!.emit('message', {
        type: 'plugin.capability.result',
        requestId: command.requestId,
        ok: false,
        error: 'Failure: permission denied',
        errorCode: 'probe_failed',
        errorParams: { detail: 'permission denied' },
        errorBilling: { version: 1, complete, charges: [{ call_id: 'confirmed', charged_amount: 2 }] },
      } satisfies WorkerEvent);
      await expect(pending).rejects.toMatchObject({
        code: 'probe_failed',
        params: { detail: 'permission denied' },
        billing: { version: 1, complete, charges: [{ call_id: 'confirmed', charged_amount: 2 }] },
      });
      await manager.stop();
    },
  );

  it('keeps the closing child available for host responses without starting another connector', async () => {
    const onExit = vi.fn();
    let manager!: ConnectorManager;
    manager = new ConnectorManager(
      'Seed',
      (event) => {
        if (event.type !== 'host.invoke') return;
        manager.send({ type: 'host.result', requestId: event.requestId, ok: true, result: null });
      },
      onExit,
    );
    manager.start();

    await manager.stop();

    expect(state.children).toHaveLength(1);
    expect(state.children[0]!.messages.map((message) => message.type)).toEqual(['shutdown', 'host.result']);
    expect(onExit).not.toHaveBeenCalled();

    manager.send({ type: 'unconfigure' });
    expect(state.children).toHaveLength(1);
  });
});

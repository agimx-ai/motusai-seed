import { describe, expect, it, vi } from 'vitest';
import { createAgentClient } from './agent.js';

describe('seed-sdk agent client', () => {
  it('forwards operations through seed.agent host service', async () => {
    const invokeHost = vi.fn(async (service: string, args: Record<string, unknown>) => {
      if (args.operation === 'models.list') return { models: [{ id: 'm1', name: 'M1', provider: 'seed', is_default: true, thinking_levels: ['off'] }] };
      if (args.operation === 'sessions.open') return { context_id: args.context_id, session_id: 's1' };
      return { service, args };
    });
    const controller = new AbortController();
    const client = createAgentClient(invokeHost, controller.signal);

    const models = await client.models.list();
    expect(models.models).toHaveLength(1);
    expect(invokeHost).toHaveBeenCalledWith('seed.agent', { operation: 'models.list' });

    const opened = await client.sessions.open({ context_id: 'ctx-1', reset: true });
    expect(opened).toEqual({ context_id: 'ctx-1', session_id: 's1' });
    expect(invokeHost).toHaveBeenCalledWith('seed.agent', { operation: 'sessions.open', context_id: 'ctx-1', reset: true });

    await client.sessions.readResource({ context_id: 'ctx-1', path: 'out.txt' });
    expect(invokeHost).toHaveBeenCalledWith('seed.agent', {
      operation: 'sessions.read_resource',
      context_id: 'ctx-1',
      path: 'out.txt',
    });

    await client.runs.wait({ run_id: 'run-1', timeout_ms: 5000 });
    expect(invokeHost).toHaveBeenCalledWith('seed.agent', {
      operation: 'runs.wait',
      run_id: 'run-1',
      timeout_ms: 5000,
    });
  });

  it('aborts immediately when owner signal is aborted', async () => {
    const invokeHost = vi.fn();
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    const client = createAgentClient(invokeHost, controller.signal);
    await expect(client.skills.list()).rejects.toThrow('stopped');
    expect(invokeHost).not.toHaveBeenCalled();
  });

  it('rejects an in-flight wait immediately when caller signal aborts', async () => {
    const invokeHost = vi.fn(() => new Promise(() => {}));
    const owner = new AbortController();
    const caller = new AbortController();
    const client = createAgentClient(invokeHost, owner.signal);
    const pending = client.runs.wait({ run_id: 'run-1' }, caller.signal);
    caller.abort(new Error('caller cancelled'));
    await expect(pending).rejects.toThrow('caller cancelled');
  });
});

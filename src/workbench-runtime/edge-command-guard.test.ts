import { describe, expect, it, vi } from 'vitest';
import { EdgeCommandGuard } from './edge-command-guard.mjs';

describe('EdgeCommandGuard', () => {
  it('opens a short auth circuit breaker on unauthorized errors and resets cleanly', async () => {
    vi.useFakeTimers();
    try {
      const guard = new EdgeCommandGuard(15_000);
      const execute = vi.fn(async () => {
        throw Object.assign(new Error('Seed Edge session expired.'), { code: 'unauthorized' });
      });

      await expect(
        guard.run({ workbenchId: 'wb-1', command: { type: 'items.query', collection: 'orders' } }, execute),
      ).rejects.toMatchObject({ code: 'unauthorized' });
      expect(execute).toHaveBeenCalledTimes(1);

      // Calls within 15s short-circuit immediately without hitting host/plugin
      for (let i = 0; i < 5; i += 1) {
        await expect(
          guard.run({ workbenchId: 'wb-1', command: { type: 'items.query', collection: 'orders' } }, execute),
        ).rejects.toMatchObject({ code: 'unauthorized' });
      }
      expect(execute).toHaveBeenCalledTimes(1);

      // Explicit reset allows immediate recovery
      guard.resetAuthCircuit();
      const recover = vi.fn(async () => ({ rows: [{ id: '1' }] }));
      await expect(
        guard.run({ workbenchId: 'wb-1', command: { type: 'items.query', collection: 'orders' } }, recover),
      ).resolves.toEqual({ rows: [{ id: '1' }] });
      expect(recover).toHaveBeenCalledTimes(1);

      // TTL expiry also opens a probe window automatically
      await expect(
        guard.run({ workbenchId: 'wb-1', command: { type: 'items.query', collection: 'orders' } }, execute),
      ).rejects.toMatchObject({ code: 'unauthorized' });
      expect(execute).toHaveBeenCalledTimes(2);

      await vi.advanceTimersByTimeAsync(15_001);
      await expect(
        guard.run({ workbenchId: 'wb-1', command: { type: 'items.query', collection: 'orders' } }, recover),
      ).resolves.toEqual({ rows: [{ id: '1' }] });
      expect(recover).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('deduplicates concurrent identical items.query commands', async () => {
    const guard = new EdgeCommandGuard(15_000);
    let resolveQuery!: (v: unknown) => void;
    const execute = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveQuery = resolve;
        }),
    );

    const p1 = guard.run({ workbenchId: 'wb-1', command: { type: 'items.query', collection: 'orders', query: { page: 1 } } }, execute);
    const p2 = guard.run({ workbenchId: 'wb-1', command: { type: 'items.query', collection: 'orders', query: { page: 1 } } }, execute);
    expect(execute).toHaveBeenCalledTimes(1);

    resolveQuery({ rows: [{ id: 'r1' }] });
    await expect(Promise.all([p1, p2])).resolves.toEqual([
      { rows: [{ id: 'r1' }] },
      { rows: [{ id: 'r1' }] },
    ]);
  });
});

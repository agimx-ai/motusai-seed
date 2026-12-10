// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resetWorkbenchSdkRuntimeStateForTest,
  setWorkbenchBridgeTransport,
  useCloudCollection,
  useDatasetQuery,
  useItems,
  useTableMutation,
} from '../src/workbench/sdk.js';

describe('workbench SDK hooks resilience (stable refs, auth circuit breaker, dedup, visibility pause)', () => {
  beforeEach(() => {
    (window as Window & { __seedWorkbenchVisible?: boolean }).__seedWorkbenchVisible = true;
    resetWorkbenchSdkRuntimeStateForTest();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setWorkbenchBridgeTransport(null);
    (window as Window & { __seedWorkbenchVisible?: boolean }).__seedWorkbenchVisible = true;
    resetWorkbenchSdkRuntimeStateForTest();
  });

  it('keeps rows, data, and records referentially stable across rerenders when empty or failing', async () => {
    setWorkbenchBridgeTransport(async () => {
      throw new Error('upstream temporary failure');
    });

    const { result: itemsRes, rerender: rerenderItems } = renderHook(() => useItems('orders', { page: 1 }));
    const { result: dsRes, rerender: rerenderDs } = renderHook(() => useDatasetQuery('orders', { page: 1 }));
    const { result: colRes, rerender: rerenderCol } = renderHook(() => useCloudCollection('orders'));

    await waitFor(() => {
      expect(itemsRes.current.loading).toBe(false);
      expect(dsRes.current.loading).toBe(false);
      expect(colRes.current.loading).toBe(false);
    });

    const rowsA = itemsRes.current.rows;
    const dsRowsA = dsRes.current.rows;
    const dsDataA = dsRes.current.data;
    const colRecordsA = colRes.current.records;

    rerenderItems();
    rerenderDs();
    rerenderCol();

    expect(itemsRes.current.rows).toBe(rowsA);
    expect(dsRes.current.rows).toBe(dsRowsA);
    expect(dsRes.current.data).toBe(dsDataA);
    expect(colRes.current.records).toBe(colRecordsA);
  });

  it('opens shared circuit breaker on unauthorized errors and resets on successful manual refetch', async () => {
    let shouldFail = true;
    const transport = vi.fn(async () => {
      if (shouldFail) {
        throw Object.assign(new Error('Seed Edge session expired. Please reconnect.'), { code: 'unauthorized' });
      }
      return {
        collection: 'orders',
        kind: 'managed_collection',
        read_only: false,
        rows: [{ id: 'row-1' }],
        total: 1,
        has_more: false,
        next_cursor: null,
        page: 1,
        page_size: 20,
        fetched_at: new Date().toISOString(),
      };
    });
    setWorkbenchBridgeTransport(transport);

    const first = renderHook(() => useItems('orders', { page: 1 }));
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    expect(first.result.current.error).toContain('reconnect');
    expect(transport).toHaveBeenCalledTimes(1);

    // Subsequent auto-mounted hooks must hit the open circuit breaker without calling transport
    const second = renderHook(() => useItems('invoices', { page: 1 }));
    await waitFor(() => expect(second.result.current.loading).toBe(false));
    expect(second.result.current.error).toContain('reconnect');
    expect(transport).toHaveBeenCalledTimes(1);

    // Manual refetch probes recovery and resets circuit breaker when Edge reconnects
    shouldFail = false;
    await act(async () => {
      await first.result.current.refetch();
    });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(first.result.current.error).toBeNull();
    expect(first.result.current.rows).toEqual([{ id: 'row-1' }]);

    await act(async () => {
      await second.result.current.refetch();
    });
    expect(second.result.current.error).toBeNull();
  });

  it('deduplicates concurrent identical readItems calls and pauses polling while hidden', async () => {
    vi.useFakeTimers();
    let resolvePending: ((value: unknown) => void) | null = null;
    let callCount = 0;
    setWorkbenchBridgeTransport(
      () =>
        new Promise((resolve) => {
          callCount += 1;
          if (callCount === 1) {
            resolvePending = resolve;
          } else {
            setTimeout(() => {
              resolve({
                collection: 'orders',
                kind: 'managed_collection',
                read_only: false,
                rows: [{ id: `row-${callCount}` }],
                total: 1,
                has_more: false,
                next_cursor: null,
                page: 1,
                page_size: 20,
                fetched_at: new Date().toISOString(),
              });
            }, 10);
          }
        }),
    );

    const hookA = renderHook(() => useItems('orders', { page: 1 }, { refreshSeconds: 5 }));
    const hookB = renderHook(() => useItems('orders', { page: 1 }, { refreshSeconds: 5 }));

    expect(callCount).toBe(1);
    await act(async () => {
      resolvePending?.({
        collection: 'orders',
        kind: 'managed_collection',
        read_only: false,
        rows: [{ id: 'row-1' }],
        total: 1,
        has_more: false,
        next_cursor: null,
        page: 1,
        page_size: 20,
        fetched_at: new Date().toISOString(),
      });
    });

    expect(hookA.result.current.rows).toEqual([{ id: 'row-1' }]);
    expect(hookB.result.current.rows).toEqual([{ id: 'row-1' }]);

    // Hide the workbench frame and advance timers: polling must pause
    act(() => {
      (window as Window & { __seedWorkbenchVisible?: boolean }).__seedWorkbenchVisible = false;
      window.dispatchEvent(new CustomEvent('seed-workbench:visibility-change', { detail: { visible: false } }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(callCount).toBe(1);

    // Emit invalidation while hidden -> queued until visible again
    act(() => {
      window.postMessage({ channel: 'seed-workbench:data-invalidated', scope: 'collection', target: 'orders' }, '*');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(callCount).toBe(1);

    // Reveal frame again -> catches up once (deduplicated across both hooks)
    act(() => {
      (window as Window & { __seedWorkbenchVisible?: boolean }).__seedWorkbenchVisible = true;
      window.dispatchEvent(new CustomEvent('seed-workbench:visibility-change', { detail: { visible: true } }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(callCount).toBe(2);
  });

  it('keeps useTableMutation references stable and coalesces rapid sequential writes into a single collection refetch', async () => {
    vi.useFakeTimers();
    let queryCount = 0;
    let insertCount = 0;

    setWorkbenchBridgeTransport(async (request) => {
      if (request.type === 'edge.command' && request.command.type === 'items.query') {
        queryCount += 1;
        return {
          collection: 'role_scoring_configs',
          kind: 'managed_collection',
          read_only: false,
          rows: [],
          total: 0,
          has_more: false,
          next_cursor: null,
          page: 1,
          page_size: 20,
          fetched_at: new Date().toISOString(),
        };
      }
      if (request.type === 'edge.command' && request.command.type === 'items.create') {
        insertCount += 1;
        return {
          collection: 'role_scoring_configs',
          rows: [{ id: `cfg-${insertCount}` }],
          inserted: 1,
          updated: 0,
        };
      }
      throw new Error(`Unexpected request: ${JSON.stringify(request)}`);
    });

    const queryHook = renderHook(() => useItems('role_scoring_configs'));
    const mutHook = renderHook(() => useTableMutation<{ id: string }>('role_scoring_configs'));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(queryCount).toBe(1);

    const firstMut = mutHook.result.current;
    mutHook.rerender();
    expect(mutHook.result.current).toBe(firstMut);
    expect(mutHook.result.current.insert).toBe(firstMut.insert);

    await act(async () => {
      for (let i = 0; i < 5; i++) {
        await mutHook.result.current.insert({ id: `cfg-${i}` });
      }
    });
    expect(insertCount).toBe(5);
    expect(queryCount).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
    expect(queryCount).toBe(2);
    expect(queryHook.result.current.error).toBeNull();
  });
});

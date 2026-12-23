import { describe, expect, it, vi } from 'vitest';
import type { WorkbenchRuntimeOperation } from '../../../shared/workbench';
import { WorkbenchSnapshotTracker, buildInteractiveWebSnapshot } from './workbench-snapshot-capture';

describe('workbench-snapshot-capture', () => {
  it('captures full unfiltered collection/dataset rows even when initial view was filtered', async () => {
    const tracker = new WorkbenchSnapshotTracker();
    tracker.recordRpcSuccess(
      {
        type: 'edge.command',
        command: {
          type: 'items.query',
          collection: 'production_orders',
          query: { filters: [{ field: 'status', op: 'eq', value: '已延期' }] },
        },
      },
      {
        collection: 'production_orders',
        kind: 'managed_collection',
        rows: [{ id: 'o2', order_no: 'MO-26042', status: '已延期' }],
        total: 1,
      },
    );
    tracker.recordRpcSuccess(
      { type: 'user.current' },
      {
        id: 'u-1',
        displayName: 'Yeuolir',
        username: 'yeuolir',
        email: 'secret@example.com',
        phone: '13800000000',
        organization: { id: 'org-1', name: 'Agimx' },
      },
    );

    const workbenchCall = vi.fn(async (op: WorkbenchRuntimeOperation) => {
      if (op.type === 'edge.command' && (op.command as { type?: string }).type === 'items.query') {
        return {
          collection: 'production_orders',
          kind: 'managed_collection',
          rows: [
            { id: 'o1', order_no: 'MO-26041', status: '生产中' },
            { id: 'o2', order_no: 'MO-26042', status: '已延期' },
            { id: 'o3', order_no: 'MO-26045', status: '已完成' },
          ],
          total: 3,
          has_more: false,
          fetched_at: '2026-12-23T04:00:00.000Z',
        };
      }
      return {};
    });

    const { payload, theme } = await buildInteractiveWebSnapshot({
      appId: 'orders-app',
      bundle: {
        appId: 'orders-app',
        bundleHash: 'hash-1',
        bundleJs: 'export default function App() { return null; }',
        appCss: '.table {}',
        updatedAt: '2026-12-23T04:00:00.000Z',
      },
      tracker,
      style: {
        theme: 'light',
        locale: 'zh-CN',
        baseCss: ':root { --radius: 8px; }',
        tokens: { '--background': '#ffffff' },
        localPrefs: { view: 'table' },
      },
      workbenchCall,
    });

    expect(theme).toBe('light');
    expect(payload.version).toBe(1);
    expect(payload.bundle.bundle_hash).toBe('hash-1');
    expect(payload.style.base_css).toBe(':root { --radius: 8px; }');
    expect(payload.style.tokens).toEqual({ '--background': '#ffffff' });
    expect(payload.style.local_prefs).toEqual({ view: 'table' });
    expect(payload.data.collections?.production_orders?.rows).toHaveLength(3);
    // Strips sensitive fields like email and phone from current_user
    expect(payload.data.current_user).toEqual({
      id: 'u-1',
      displayName: 'Yeuolir',
      username: 'yeuolir',
      organization: { id: 'org-1', name: 'Agimx' },
    });
  });

  it('falls back to observed rows if unfiltered full collection fetch fails', async () => {
    const tracker = new WorkbenchSnapshotTracker();
    tracker.recordRpcSuccess(
      {
        type: 'edge.command',
        command: { type: 'items.query', collection: 'strict_ds', query: { filters: [{ field: 'plant', op: 'eq', value: 'A' }] } },
      },
      {
        collection: 'strict_ds',
        kind: 'external_dataset',
        rows: [{ id: 'r1', plant: 'A' }],
        total: 1,
      },
    );

    const workbenchCall = vi.fn(async () => {
      throw new Error('Mandatory filter required');
    });

    const { payload } = await buildInteractiveWebSnapshot({
      appId: 'strict-app',
      bundle: {
        appId: 'strict-app',
        bundleHash: 'h2',
        bundleJs: 'export default function App() {}',
        appCss: '',
        updatedAt: '2026-12-23T04:00:00.000Z',
      },
      tracker,
      style: { theme: 'dark' },
      workbenchCall,
    });

    expect(payload.data.collections?.strict_ds?.rows).toEqual([{ id: 'r1', plant: 'A' }]);
    expect(payload.data.collections?.strict_ds?.kind).toBe('external_dataset');
  });
});

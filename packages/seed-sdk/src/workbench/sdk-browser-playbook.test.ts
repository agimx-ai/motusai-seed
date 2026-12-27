// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetWorkbenchSdkRuntimeStateForTest,
  setWorkbenchBridgeTransport,
  useBrowserPlaybook,
} from './sdk';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('useBrowserPlaybook SDK hook (M-2)', () => {
  afterEach(() => {
    resetWorkbenchSdkRuntimeStateForTest();
    setWorkbenchBridgeTransport(null);
  });

  it('sends strict schema args, extracts outputs[k].rows, maps headers, and syncs to Edge collection', async () => {
    const transport = vi.fn(async (req: { type: string; capability?: string; method?: string; args?: Record<string, unknown>; command?: Record<string, unknown> }) => {
      if (req.type === 'seed.invoke' && req.capability === 'browser' && req.method === 'run_playbook') {
        return {
          ok: true,
          playbook_id: 'workbench:afu-shipments',
          playbook_name: 'AFU 发货抓取',
          run_mode: 'deterministic',
          steps_total: 4,
          steps_executed: 4,
          outputs: {
            shipments_table: {
              columns: ['发货单号', 'SKU编码', '数量'],
              row_count: 2,
              rows: [
                { 发货单号: 'SHIP-001', SKU编码: 'SKU-A', 数量: '12' },
                { 发货单号: 'SHIP-002', SKU编码: 'SKU-B', 数量: '8' },
              ],
            },
          },
          downloads: [],
          final_url: 'https://afu.example.test/shipments',
          final_title: '发货明细',
        };
      }
      if (req.type === 'edge.command' && req.command?.type === 'items.upsert_many') {
        return { rows: req.command.items ?? [], count: 2 };
      }
      throw new Error(`unexpected bridge call: ${JSON.stringify(req)}`);
    });
    setWorkbenchBridgeTransport(transport);

    type ShipmentRow = { shipment_no: string; sku: string; qty: number };
    let api!: ReturnType<typeof useBrowserPlaybook<ShipmentRow>>;
    function Probe() {
      api = useBrowserPlaybook<ShipmentRow>('workbench:afu-shipments', {
        defaultParams: { channel: 'all' },
        columnMap: { 发货单号: 'shipment_no', SKU编码: 'sku', 数量: 'qty' },
        mapRow: (row) => ({
          shipment_no: row.shipment_no ?? '',
          sku: row.sku ?? '',
          qty: Number(row.qty ?? 0),
        }),
        syncToCollection: 'shipments',
        upsertOn: ['shipment_no'],
      });
      return React.createElement('div', null, `${api.running ? 'running' : 'idle'}:${api.rows.length}`);
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });
      expect(host.textContent).toBe('idle:0');

      let runResult!: Awaited<ReturnType<typeof api.run>>;
      await act(async () => {
        runResult = await api.run({ month: '2026-12' });
      });

      expect(transport).toHaveBeenCalledWith({
        type: 'seed.invoke',
        capability: 'browser',
        method: 'run_playbook',
        args: {
          playbook_id: 'workbench:afu-shipments',
          params: { channel: 'all', month: '2026-12' },
        },
      });
      expect(transport).toHaveBeenCalledWith({
        type: 'edge.command',
        command: {
          type: 'items.upsert_many',
          collection: 'shipments',
          items: [
            { shipment_no: 'SHIP-001', sku: 'SKU-A', qty: 12 },
            { shipment_no: 'SHIP-002', sku: 'SKU-B', qty: 8 },
          ],
          upsert_on: ['shipment_no'],
        },
      });
      expect(runResult.ok).toBe(true);
      expect(runResult.outputKey).toBe('shipments_table');
      expect(runResult.columns).toEqual(['shipment_no', 'sku', 'qty']);
      expect(runResult.rows).toEqual([
        { shipment_no: 'SHIP-001', sku: 'SKU-A', qty: 12 },
        { shipment_no: 'SHIP-002', sku: 'SKU-B', qty: 8 },
      ]);
      expect(runResult.syncedCount).toBe(2);
      expect(api.rows).toHaveLength(2);
      expect(api.error).toBeNull();
      expect(api.lastRunAt).toBeTruthy();
      expect(host.textContent).toBe('idle:2');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('never swallows playbook failure (throws and sets error when ok=false)', async () => {
    const transport = vi.fn(async () => ({
      ok: false,
      playbook_id: 'workbench:afu-shipments',
      playbook_name: 'AFU 发货抓取',
      run_mode: 'deterministic',
      steps_total: 4,
      steps_executed: 2,
      outputs: {},
      downloads: [],
      final_url: 'https://afu.example.test/login',
      final_title: '登录',
      error: '站点需要人工登录接管',
    }));
    setWorkbenchBridgeTransport(transport);

    let api!: ReturnType<typeof useBrowserPlaybook>;
    function Probe() {
      api = useBrowserPlaybook('workbench:afu-shipments');
      return React.createElement('div', null, api.error || 'ok');
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });

      let thrown: Error | null = null;
      await act(async () => {
        try {
          await api.run();
        } catch (err) {
          thrown = err as Error;
        }
      });

      expect(thrown?.message).toBe('站点需要人工登录接管');
      expect(api.error).toBe('站点需要人工登录接管');
      expect(api.running).toBe(false);
      expect(host.textContent).toBe('站点需要人工登录接管');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

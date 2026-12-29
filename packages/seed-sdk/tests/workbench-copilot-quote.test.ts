import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WORKBENCH_COPILOT_REFERENCE_MAX_DATA_CHARS,
  WORKBENCH_COPILOT_REFERENCE_MAX_ITEMS,
  normalizeWorkbenchCopilotReference,
  normalizeWorkbenchCopilotReferences,
  type WorkbenchBridgeRequest,
} from '../src/workbench/contracts.js';
import {
  clearCopilotQuotes,
  openAssistant,
  openWorkbenchCopilot,
  quoteToCopilot,
  setWorkbenchBridgeTransport,
} from '../src/workbench/sdk.js';

describe('workbench copilot quote normalization & SDK bridge', () => {
  afterEach(() => {
    setWorkbenchBridgeTransport(null);
  });

  it('normalizes, deduplicates by id, clamps counts, and safely clones circular/oversized data', () => {
    const circular: Record<string, unknown> = { sku: '14010002', qty: 120n };
    circular.self = circular;

    const single = normalizeWorkbenchCopilotReference({
      id: '  sku:14010002  ',
      kind: ' SKU ',
      label: ' 阿芙11籽眼部精华油 ',
      summary: ' 现货 45 件 ',
      data: circular,
    });
    expect(single).toEqual({
      id: 'sku:14010002',
      kind: 'SKU',
      label: '阿芙11籽眼部精华油',
      summary: '现货 45 件',
      data: { sku: '14010002', qty: '120', self: '[Circular]' },
    });

    const huge = normalizeWorkbenchCopilotReference({
      label: 'Huge payload',
      data: { blob: 'x'.repeat(WORKBENCH_COPILOT_REFERENCE_MAX_DATA_CHARS + 500) },
    });
    expect(huge?.data).toMatchObject({ _truncated: true });
    expect((huge?.data as { preview: string }).preview.length).toBe(WORKBENCH_COPILOT_REFERENCE_MAX_DATA_CHARS);

    const deduped = normalizeWorkbenchCopilotReferences([
      { id: 'po:1', kind: '订单', label: '旧标题' },
      { label: '   ' }, // invalid empty label ignored
      { id: 'po:1', kind: '订单', label: '新标题', summary: '已更新' },
      ...Array.from({ length: WORKBENCH_COPILOT_REFERENCE_MAX_ITEMS + 5 }, (_, idx) => ({
        id: `extra:${idx}`,
        label: `项 ${idx}`,
      })),
    ]);
    expect(deduped.length).toBe(WORKBENCH_COPILOT_REFERENCE_MAX_ITEMS);
    expect(deduped[0]).toEqual({ id: 'po:1', kind: '订单', label: '新标题', summary: '已更新' });
  });

  it('sends ui.copilot_quote, ui.copilot_clear_quotes, openWorkbenchCopilot, and openAssistant through bridge', async () => {
    const calls: WorkbenchBridgeRequest[] = [];
    setWorkbenchBridgeTransport(async (req) => {
      calls.push(req);
      if (req.type === 'ui.copilot_quote') {
        return { ok: true, count: req.references.length };
      }
      return { ok: true };
    });

    const quoteRes = await quoteToCopilot(
      {
        id: 'sku:14010002',
        kind: 'SKU',
        label: '阿芙11籽眼部精华油',
        summary: '现货 45 件',
        data: { sku: '14010002', stock: 45 },
      },
      { prompt: '帮我分析缺货风险', autoSend: false, replace: false },
    );
    expect(quoteRes).toEqual({ ok: true, count: 1 });
    expect(calls[0]).toEqual({
      type: 'ui.copilot_quote',
      references: [
        {
          id: 'sku:14010002',
          kind: 'SKU',
          label: '阿芙11籽眼部精华油',
          summary: '现货 45 件',
          data: { sku: '14010002', stock: 45 },
        },
      ],
      prompt: '帮我分析缺货风险',
      autoSend: false,
      replace: false,
      open: true,
    });

    await expect(quoteToCopilot({ label: '   ' })).rejects.toThrow(/non-empty label/i);

    await clearCopilotQuotes('sku:14010002');
    expect(calls[1]).toEqual({
      type: 'ui.copilot_clear_quotes',
      ids: ['sku:14010002'],
    });

    await clearCopilotQuotes();
    expect(calls[2]).toEqual({
      type: 'ui.copilot_clear_quotes',
    });

    const openRes = await openWorkbenchCopilot({ prompt: '汇总今日异常' });
    expect(openRes).toEqual({ ok: true, count: 0 });
    expect(calls[3]).toEqual({
      type: 'ui.copilot_quote',
      references: [],
      open: true,
      prompt: '汇总今日异常',
    });

    await openAssistant({
      prompt: '查看这条记录',
      references: { id: 'row:9', kind: '记录', label: '异常单 #9' },
      autoSend: true,
    });
    expect(calls[4]).toEqual({
      type: 'ui.open_assistant',
      prompt: '查看这条记录',
      references: [{ id: 'row:9', kind: '记录', label: '异常单 #9' }],
      autoSend: true,
    });
  });
});

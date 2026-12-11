import { describe, expect, it } from 'vitest';
import { ToolCreditReceipts } from './tool-credit-receipts.mjs';

describe('ToolCreditReceipts', () => {
  it('attaches captured billing receipts onto errored tool_result events', async () => {
    const receipts = new ToolCreditReceipts();
    const handlers = new Map<string, (event: Record<string, unknown>) => unknown>();
    receipts.factory({
      on(eventName: string, handler: (event: Record<string, unknown>) => unknown) {
        handlers.set(eventName, handler);
      },
    } as never);

    receipts.capture('tc-err', {
      billing: {
        version: 1,
        complete: true,
        charges: [{ call_id: 'charge-1', charged_amount: 0.75 }],
      },
    });
    receipts.capture('tc-bad', {
      billing: {
        version: 1,
        complete: true,
        charges: [{ call_id: '', charged_amount: -5 }],
      },
    });

    const onToolResult = handlers.get('tool_result')!;
    expect(onToolResult({ toolCallId: 'tc-err', isError: true, details: { ok: false } })).toEqual({
      details: {
        ok: false,
        billing_receipt: {
          version: 1,
          complete: true,
          charges: [{ call_id: 'charge-1', charged_amount: 0.75 }],
        },
      },
    });
    expect(onToolResult({ toolCallId: 'tc-bad', isError: true, details: {} })).toBeUndefined();
  });
});

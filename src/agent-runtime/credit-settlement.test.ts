import { describe, expect, it } from 'vitest';
import type { AssistantMessage } from '@earendil-works/pi-ai';
import {
  attachCreditSettlement,
  creditAmountCents,
  settledModelCreditCents,
  TurnCreditSettlement,
} from './credit-settlement.mjs';

function makeAssistantMessage(overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    role: 'assistant',
    content: [{ type: 'text', text: 'Done' }],
    api: 'openai-completions',
    provider: 'seed',
    model: 'gpt-4o',
    usage: {
      input: 10,
      output: 5,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 15,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason: 'stop',
    timestamp: Date.now(),
    ...overrides,
  };
}

describe('credit-settlement', () => {
  it('validates and converts non-negative two-decimal amounts into cents', () => {
    expect(creditAmountCents(0)).toBe(0);
    expect(creditAmountCents(1.23)).toBe(123);
    expect(creditAmountCents(0.005)).toBeUndefined();
    expect(creditAmountCents(-1)).toBeUndefined();
    expect(creditAmountCents(Number.NaN)).toBeUndefined();
  });

  it('attaches settled billing diagnostics to Seed model responses and totals complete turns', () => {
    const assistant = makeAssistantMessage({
      content: [{ type: 'toolCall', id: 'tc-1', name: 'plugin__web_search', arguments: {} }],
      stopReason: 'toolUse',
    });
    attachCreditSettlement(assistant, { state: 'settled', call_id: 'model-1', charged_amount: 1.25 });
    expect(settledModelCreditCents(assistant)).toBe(125);

    const turn = new TurnCreditSettlement();
    turn.add(assistant);
    expect(turn.credits).toBeUndefined(); // tool still pending

    turn.add({
      role: 'toolResult',
      toolCallId: 'tc-1',
      toolName: 'plugin__web_search',
      content: [{ type: 'text', text: 'ok' }],
      isError: false,
      details: {
        billing_receipt: {
          version: 1,
          complete: true,
          charges: [{ call_id: 'tool-1', charged_amount: 0.5 }],
        },
      },
      timestamp: Date.now(),
    });
    expect(turn.credits).toBe(1.75);

    turn.addAuxiliary({ call_id: 'hint-1', charged_amount: 0.25 }, 'aux-1');
    expect(turn.credits).toBe(2);
  });

  it('ignores unbilled builtin tools while failing completeness when a plugin tool lacks a receipt', () => {
    const turnWithBuiltin = new TurnCreditSettlement();
    const m1 = makeAssistantMessage({
      content: [{ type: 'toolCall', id: 'tc-read', name: 'read_file', arguments: {} }],
    });
    attachCreditSettlement(m1, { state: 'settled', call_id: 'm1', charged_amount: 0.4 });
    turnWithBuiltin.add(m1);
    turnWithBuiltin.add({
      role: 'toolResult',
      toolCallId: 'tc-read',
      toolName: 'read_file',
      content: [{ type: 'text', text: 'ok' }],
      isError: false,
      timestamp: Date.now(),
    });
    expect(turnWithBuiltin.credits).toBe(0.4);

    const turnMissingReceipt = new TurnCreditSettlement();
    const m2 = makeAssistantMessage({
      content: [{ type: 'toolCall', id: 'tc-plug', name: 'plugin__search', arguments: {} }],
    });
    attachCreditSettlement(m2, { state: 'settled', call_id: 'm2', charged_amount: 0.4 });
    turnMissingReceipt.add(m2);
    turnMissingReceipt.add({
      role: 'toolResult',
      toolCallId: 'tc-plug',
      toolName: 'plugin__search',
      content: [{ type: 'text', text: 'ok' }],
      isError: false,
      timestamp: Date.now(),
    });
    expect(turnMissingReceipt.credits).toBeUndefined();
  });
});

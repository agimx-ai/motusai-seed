import type { ExtensionFactory } from '@earendil-works/pi-coding-agent';
import type { SeedBillingReceipt } from '@motus-ai/seed-sdk';
import { creditAmountCents } from './credit-settlement.mjs';

/** Bridge host error receipts into Pi's finalized tool result before persistence. */
export class ToolCreditReceipts {
  private readonly pending = new Map<string, SeedBillingReceipt>();

  readonly capture = (toolCallId: string, error: unknown): void => {
    const billing =
      error && typeof error === 'object' && 'billing' in error ? (error as { billing?: SeedBillingReceipt }).billing : undefined;
    if (
      billing?.version !== 1 ||
      typeof billing.complete !== 'boolean' ||
      !Array.isArray(billing.charges) ||
      billing.charges.length > 4096
    ) {
      return;
    }
    if (
      billing.charges.some(
        (charge) =>
          !charge ||
          typeof charge.call_id !== 'string' ||
          !charge.call_id ||
          charge.call_id.length > 256 ||
          creditAmountCents(charge.charged_amount) === undefined,
      )
    ) {
      return;
    }
    this.pending.set(toolCallId, {
      version: 1,
      complete: billing.complete,
      charges: billing.charges.map(({ call_id, charged_amount }) => ({ call_id, charged_amount })),
    });
  };

  readonly factory: ExtensionFactory = (pi) => {
    pi.on('tool_result', (event) => {
      const receipt = this.pending.get(event.toolCallId);
      this.pending.delete(event.toolCallId);
      if (!receipt || !event.isError) return;
      const details =
        event.details && typeof event.details === 'object' && !Array.isArray(event.details)
          ? (event.details as Record<string, unknown>)
          : {};
      return { details: { ...details, billing_receipt: receipt } };
    });
    pi.on('agent_end', () => this.pending.clear());
    pi.on('session_start', () => this.pending.clear());
    pi.on('session_shutdown', () => this.pending.clear());
  };
}

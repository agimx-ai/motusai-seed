import type { AgentMessage } from '@earendil-works/pi-agent-core';
import type { AssistantMessage } from '@earendil-works/pi-ai';

export const CREDIT_SETTLEMENT_DIAGNOSTIC = 'seed.credit_settlement';

export const BUILTIN_UNBILLED_TOOL_NAMES: ReadonlySet<string> = new Set([
  'ask_user',
  'request_work_mode',
  'get_current_time',
  'get_current_location',
  'search_memories',
  'save_memory',
  'delete_memory',
  'read_skill_resource',
  'skills_list',
  'skills_install',
  'skills_remove',
  'attachment_read',
  'tool_search',
  'load_plugin_tools',
  'start_new_conversation',
  'present_plan',
  'read',
  'bash',
  'edit',
  'write',
  'grep',
  'find',
  'ls',
  'read_file',
  'write_file',
  'edit_file',
  'list_files',
  'search_files',
]);

export function creditAmountCents(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) && Math.abs(value * 100 - cents) <= 1e-7 ? cents : undefined;
}

/** Persist billing metadata on pi-ai's message; do not overwrite its USD cost or token usage. */
export function attachCreditSettlement(message: AssistantMessage, billing: unknown): void {
  const value = billing && typeof billing === 'object' ? (billing as Record<string, unknown>) : undefined;
  const cents = value?.state === 'settled' ? creditAmountCents(value.charged_amount) : undefined;
  if (cents === undefined) return;
  message.diagnostics = [
    ...(message.diagnostics ?? []),
    {
      type: CREDIT_SETTLEMENT_DIAGNOSTIC,
      timestamp: Date.now(),
      details: {
        charged_amount: cents / 100,
        ...(typeof value?.call_id === 'string' ? { call_id: value.call_id } : {}),
      },
    },
  ];
}

export function settledModelCreditCents(message: AssistantMessage): number | undefined {
  const settlement = message.diagnostics?.filter((entry) => entry.type === CREDIT_SETTLEMENT_DIAGNOSTIC).at(-1);
  return creditAmountCents(settlement?.details?.charged_amount);
}

/** Read persisted pi-agent metadata only; never estimate prices or alter model content. */
export class TurnCreditSettlement {
  private cents = 0;
  private complete = true;
  private observed = false;
  private modelIndex = 0;
  private readonly charges = new Map<string, number>();
  private readonly pendingTools = new Set<string>();

  private addCharge(id: string, amount: unknown) {
    this.observed = true;
    const cents = creditAmountCents(amount);
    if (cents === undefined) {
      this.complete = false;
      return;
    }
    const previous = this.charges.get(id);
    if (previous !== undefined) {
      if (previous !== cents) this.complete = false;
      return;
    }
    this.charges.set(id, cents);
    this.cents += cents;
    if (!Number.isSafeInteger(this.cents)) this.complete = false;
  }

  add(message: AgentMessage) {
    if (message.role === 'assistant') {
      for (const content of message.content) {
        if (content.type === 'toolCall') this.pendingTools.add(content.id);
      }
      if (message.provider === 'seed') {
        const settlement = message.diagnostics?.filter((entry) => entry.type === CREDIT_SETTLEMENT_DIAGNOSTIC).at(-1);
        const callId =
          settlement?.details &&
          typeof settlement.details === 'object' &&
          !Array.isArray(settlement.details) &&
          typeof (settlement.details as { call_id?: unknown }).call_id === 'string'
            ? String((settlement.details as { call_id?: unknown }).call_id)
            : '';
        const chargedAmount =
          settlement?.details && typeof settlement.details === 'object' && !Array.isArray(settlement.details)
            ? (settlement.details as { charged_amount?: unknown }).charged_amount
            : undefined;
        this.addCharge(callId || `model:${this.modelIndex++}`, chargedAmount);
      }
    } else if (message.role === 'toolResult') {
      this.pendingTools.delete(message.toolCallId);
      const details =
        'details' in message && message.details && typeof message.details === 'object' && !Array.isArray(message.details)
          ? (message.details as Record<string, unknown>)
          : undefined;
      const receipt =
        details?.billing_receipt && typeof details.billing_receipt === 'object' && !Array.isArray(details.billing_receipt)
          ? (details.billing_receipt as {
              version?: unknown;
              complete?: unknown;
              charges?: unknown;
            })
          : undefined;
      if (!receipt) {
        if (!BUILTIN_UNBILLED_TOOL_NAMES.has(message.toolName)) this.complete = false;
        return;
      }
      this.observed = true;
      if (receipt.version !== 1 || receipt.complete !== true || !Array.isArray(receipt.charges)) {
        this.complete = false;
        return;
      }
      for (const item of receipt.charges) {
        const charge =
          item && typeof item === 'object' && !Array.isArray(item)
            ? (item as { call_id?: unknown; charged_amount?: unknown })
            : undefined;
        if (!charge || typeof charge.call_id !== 'string' || !charge.call_id) {
          this.complete = false;
          continue;
        }
        this.addCharge(charge.call_id, charge.charged_amount);
      }
    }
  }

  addAuxiliary(receipt: { call_id?: string; charged_amount?: number }, id: string) {
    this.addCharge(receipt.call_id || id, receipt.charged_amount);
  }

  get credits(): number | undefined {
    return this.observed && this.complete && this.pendingTools.size === 0 ? this.cents / 100 : undefined;
  }
}

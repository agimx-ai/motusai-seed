import { Check, Clock3, Loader2, RotateCcw, ShieldCheck, X } from 'lucide-react';
import type { WorkmateReceipt } from '../../../shared/workmate-contracts';

type MutationDiffItem = {
  field: string;
  label?: string;
  before: unknown;
  after: unknown;
};

type ParsedMutationProposal = {
  operation?: string;
  recordLabel?: string | null;
  collection?: string;
  changes?: MutationDiffItem[];
  functionSlug?: string;
  functionAction?: string;
  functionInput?: Record<string, unknown>;
  reason?: string;
};

const MAX_FUNCTION_INPUT_ENTRIES = 6;
const MAX_VALUE_CHARS = 120;

const STATUS_META: Record<
  WorkmateReceipt['status'],
  {
    label: string;
    verb: string;
    pillClass: string;
    iconWrapClass: string;
  }
> = {
  pending: {
    label: '待确认',
    verb: '待确认',
    pillClass: 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/18 dark:text-amber-300',
    iconWrapClass: 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/18 dark:text-amber-300',
  },
  accepted: {
    label: '已执行',
    verb: '确认执行',
    pillClass: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300',
    iconWrapClass: 'bg-emerald-500/12 text-emerald-700 dark:bg-emerald-500/18 dark:text-emerald-300',
  },
  deferred: {
    label: '已暂缓',
    verb: '暂缓处理',
    pillClass: 'bg-blue-500/12 text-blue-700 dark:bg-blue-500/18 dark:text-blue-300',
    iconWrapClass: 'bg-blue-500/12 text-blue-700 dark:bg-blue-500/18 dark:text-blue-300',
  },
  rejected: {
    label: '已拒绝',
    verb: '拒绝',
    pillClass: 'bg-black/[0.06] text-muted-foreground dark:bg-white/[0.09] dark:text-muted-foreground',
    iconWrapClass: 'bg-black/[0.06] text-muted-foreground dark:bg-white/[0.09] dark:text-muted-foreground',
  },
  revoked: {
    label: '已撤销',
    verb: '撤销',
    pillClass: 'bg-black/[0.06] text-muted-foreground dark:bg-white/[0.09] dark:text-muted-foreground',
    iconWrapClass: 'bg-black/[0.06] text-muted-foreground dark:bg-white/[0.09] dark:text-muted-foreground',
  },
};

function formatFieldValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '空';
  let text: string;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    text = String(value);
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return '空';
  return compact.length > MAX_VALUE_CHARS ? `${compact.slice(0, MAX_VALUE_CHARS - 1)}…` : compact;
}

function formatDecisionTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function normalizeForComparison(text?: string | null): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

function StatusIcon({ status }: { status: WorkmateReceipt['status'] }) {
  switch (status) {
    case 'accepted':
      return <Check size={12.5} strokeWidth={2.3} aria-hidden="true" />;
    case 'deferred':
      return <Clock3 size={12.5} strokeWidth={2} aria-hidden="true" />;
    case 'rejected':
      return <X size={12.5} strokeWidth={2.2} aria-hidden="true" />;
    case 'revoked':
      return <RotateCcw size={12} strokeWidth={2} aria-hidden="true" />;
    default:
      return <ShieldCheck size={12.5} strokeWidth={2} aria-hidden="true" />;
  }
}

export type WorkmateReceiptCardProps = {
  receipt: WorkmateReceipt;
  messageBody?: string;
  busy?: boolean;
  onDecide: (receipt: WorkmateReceipt, status: 'accepted' | 'deferred' | 'rejected') => Promise<void>;
  onRevoke: (receipt: WorkmateReceipt) => Promise<void>;
};

/**
 * Group-collaboration receipt card aligned with Seed's neutral approval-card grammar.
 *
 * - Always prioritizes deterministic structured fields (diff / function inputs) over raw chat prose.
 * - Never duplicates `messageBody` inside the card, even for legacy receipts whose `summary` stored `reply_text`.
 * - Pending cards surface clear decision controls (or responsible owner hint for non-deciders);
 *   terminal cards archive cleanly into a calm neutral surface while preserving the full change record for group readers.
 */
export function WorkmateReceiptCard({
  receipt,
  messageBody,
  busy = false,
  onDecide,
  onRevoke,
}: WorkmateReceiptCardProps) {
  const meta = STATUS_META[receipt.status];
  const isPending = receipt.status === 'pending';
  const isRejectedOrRevoked = receipt.status === 'rejected' || receipt.status === 'revoked';

  const payload = receipt.mutation_payload as Record<string, unknown> | undefined;
  const proposal: ParsedMutationProposal | null =
    payload?.mutation_proposal && typeof payload.mutation_proposal === 'object'
      ? (payload.mutation_proposal as ParsedMutationProposal)
      : null;

  const changes: MutationDiffItem[] = Array.isArray(proposal?.changes)
    ? proposal.changes
    : Array.isArray(payload?.changes)
      ? (payload.changes as MutationDiffItem[])
      : [];

  const isFunctionCall = proposal?.operation === 'function_call';
  const functionEntries =
    isFunctionCall && proposal?.functionInput && typeof proposal.functionInput === 'object'
      ? Object.entries(proposal.functionInput).slice(0, MAX_FUNCTION_INPUT_ENTRIES)
      : [];

  const hasStructuredBody = changes.length > 0 || isFunctionCall;

  // Only show plain summary text if there is no structured diff/function payload AND it doesn't duplicate the chat reply.
  const cleanSummary = receipt.summary?.trim() ?? '';
  const showFallbackSummary =
    !hasStructuredBody &&
    cleanSummary.length > 0 &&
    normalizeForComparison(cleanSummary) !== normalizeForComparison(messageBody);

  const decisionTime = formatDecisionTime(receipt.decided_at);
  const attributionLine = receipt.decided_by_name
    ? decisionTime
      ? `由 ${receipt.decided_by_name} 于 ${decisionTime} ${meta.verb}`
      : `由 ${receipt.decided_by_name} ${meta.verb}`
    : decisionTime
      ? `${decisionTime} ${meta.label}`
      : meta.label;

  const ownerHint =
    [receipt.workbench_org_name, receipt.assignee_name].filter(Boolean).join(' · ') ||
    receipt.workbench_title;

  return (
    <div
      data-slot="workmate-receipt-card"
      data-receipt-status={receipt.status}
      className={
        isPending
          ? 'mt-2 rounded-2xl border border-black/[0.09] bg-card p-3.5 text-foreground shadow-[0_1px_3px_rgba(0,0,0,0.04)] dark:border-white/[0.11]'
          : 'mt-2 rounded-2xl border border-border/75 bg-muted/20 p-3.5 text-foreground dark:bg-white/[0.025]'
      }
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className={`grid size-5 shrink-0 place-items-center rounded-[6px] ${meta.iconWrapClass}`}
          >
            <StatusIcon status={receipt.status} />
          </span>
          <span
            className={`min-w-0 text-[13px] font-semibold leading-snug ${
              isRejectedOrRevoked ? 'text-foreground/78' : 'text-foreground'
            }`}
          >
            {receipt.title}
          </span>
        </div>
        <span
          data-slot="workmate-receipt-status"
          className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium leading-4 ${meta.pillClass}`}
        >
          {meta.label}
        </span>
      </div>

      {/* Structured Change / Action Details */}
      {changes.length > 0 && (
        <div
          data-slot="workmate-receipt-diff"
          className="mt-2.5 rounded-xl bg-black/[0.03] px-3 py-2 text-[12px] dark:bg-white/[0.04]"
        >
          <dl className="m-0 space-y-1.5">
            {proposal?.recordLabel && (
              <div className="flex items-baseline gap-2.5">
                <dt className="w-16 shrink-0 text-[11.5px] text-muted-foreground">对象</dt>
                <dd className="m-0 min-w-0 flex-1 font-medium text-foreground">
                  {proposal.recordLabel}
                </dd>
              </div>
            )}
            {changes.map((item, idx) => (
              <div key={`${item.field}-${idx}`} className="flex items-baseline gap-2.5">
                <dt className="w-16 shrink-0 truncate text-[11.5px] text-muted-foreground">
                  {item.label || item.field}
                </dt>
                <dd className="m-0 flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <span className="text-muted-foreground line-through">
                    {formatFieldValue(item.before)}
                  </span>
                  <span aria-hidden="true" className="text-muted-foreground/70">
                    →
                  </span>
                  <span
                    className={
                      isRejectedOrRevoked
                        ? 'font-medium text-muted-foreground'
                        : 'font-medium text-foreground'
                    }
                  >
                    {formatFieldValue(item.after)}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {!changes.length && isFunctionCall && (
        <div
          data-slot="workmate-receipt-function"
          className="mt-2.5 rounded-xl bg-black/[0.03] px-3 py-2 text-[12px] dark:bg-white/[0.04]"
        >
          <dl className="m-0 space-y-1.5">
            <div className="flex items-baseline gap-2.5">
              <dt className="w-16 shrink-0 text-[11.5px] text-muted-foreground">操作</dt>
              <dd className="m-0 min-w-0 flex-1 font-medium text-foreground">
                {proposal?.functionAction || proposal?.functionSlug || receipt.workbench_title}
              </dd>
            </div>
            {functionEntries.map(([key, val]) => (
              <div key={key} className="flex items-baseline gap-2.5">
                <dt className="w-16 shrink-0 truncate text-[11.5px] text-muted-foreground">{key}</dt>
                <dd className="m-0 min-w-0 flex-1 break-words text-foreground/90">
                  {formatFieldValue(val)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {showFallbackSummary && (
        <p
          data-slot="workmate-receipt-summary"
          className="mt-2 mb-0 text-[12px] leading-relaxed text-muted-foreground"
        >
          {cleanSummary}
        </p>
      )}

      {/* Footer: Action Bar (Pending) OR Calm Group Audit Line (Terminal) */}
      {isPending ? (
        receipt.can_decide === false ? (
          <div className="mt-2.5 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
            <Clock3 size={12} className="shrink-0 text-amber-600 dark:text-amber-400" />
            <span>等待 {ownerHint} 确认执行</span>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 text-[11.5px] text-muted-foreground">
              {receipt.requester_name ? <span>由 {receipt.requester_name} 发起</span> : null}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDecide(receipt, 'rejected')}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
              >
                <X size={12} />
                拒绝
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDecide(receipt, 'deferred')}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-background px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-muted/70 disabled:pointer-events-none disabled:opacity-45"
              >
                <Clock3 size={12} />
                暂缓
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDecide(receipt, 'accepted')}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-foreground px-3 text-[12px] font-medium text-background transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-45"
              >
                {busy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                确认执行
              </button>
            </div>
          </div>
        )
      ) : (
        <div
          data-slot="workmate-receipt-audit"
          className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/50 pt-2 text-[11.5px] text-muted-foreground"
        >
          <span>{attributionLine}</span>
          {receipt.status === 'accepted' && receipt.can_decide !== false && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onRevoke(receipt)}
              className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] text-muted-foreground transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-45"
            >
              <RotateCcw size={11} />
              撤销
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkmateReceipt } from '../../../shared/workmate-contracts';
import { WorkmateReceiptCard } from './WorkmateReceiptCard';

function makeReceipt(overrides: Partial<WorkmateReceipt> = {}): WorkmateReceipt {
  return {
    id: 'rcpt-1',
    room_id: 'room-1',
    message_id: 'msg-1',
    workbench_id: 'wb-1',
    workbench_org_id: 'org-1',
    workbench_org_name: '华南工厂',
    workbench_title: '生产交期风险追踪',
    requester_user_id: 'u-req',
    requester_name: '陈经理',
    assignee_user_id: 'u-owner',
    assignee_name: '李厂长',
    can_decide: true,
    title: '调整 MO-26041 计划交期',
    summary:
      '先说明一点：**没有剩余天数**。| 字段 | 变更前 | 变更后 | |---|---|---| | 计划交期 | 2026-12-22 | 2026-12-26 |',
    actions: [],
    status: 'pending',
    decided_by_user_id: null,
    decided_by_name: '',
    decision_note: '',
    decided_at: null,
    source_signal_id: null,
    mutation_payload: {
      mutation_proposal: {
        operation: 'update',
        collection: 'orders',
        recordLabel: 'MO-26041',
        changes: [
          {
            field: 'planned_delivery_date',
            label: '计划交期',
            before: '2026-12-22',
            after: '2026-12-26',
          },
        ],
      },
    },
    created_at: '2026-12-21T08:30:00.000Z',
    updated_at: '2026-12-21T08:30:00.000Z',
    ...overrides,
  };
}

describe('WorkmateReceiptCard', () => {
  afterEach(() => cleanup());

  it('prioritizes structured diff, hides legacy duplicated markdown summary, and handles decision actions', () => {
    const onDecide = vi.fn().mockResolvedValue(undefined);
    const receipt = makeReceipt();

    const { container } = render(
      <WorkmateReceiptCard
        receipt={receipt}
        messageBody={receipt.summary}
        onDecide={onDecide}
        onRevoke={vi.fn()}
      />,
    );

    expect(screen.getByText('调整 MO-26041 计划交期')).toBeTruthy();
    expect(screen.getByText('待确认')).toBeTruthy();
    expect(screen.getByText('MO-26041')).toBeTruthy();
    expect(screen.getByText('计划交期')).toBeTruthy();
    expect(screen.getByText('2026-12-22')).toBeTruthy();
    expect(screen.getByText('2026-12-26')).toBeTruthy();
    expect(screen.getByText('由 陈经理 发起')).toBeTruthy();
    // Raw markdown summary must NOT be rendered when structured diff exists
    expect(container.querySelector('[data-slot="workmate-receipt-summary"]')).toBeNull();
    expect(screen.queryByText(/\|---\|---\|/)).toBeNull();
    // Neutral container border (no amber alarm border)
    const card = container.querySelector('[data-slot="workmate-receipt-card"]');
    expect(card?.className).not.toContain('border-amber');

    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));
    expect(onDecide).toHaveBeenCalledWith(receipt, 'accepted');
  });

  it('archives rejected receipts cleanly while preserving diff visibility for group readers', () => {
    const receipt = makeReceipt({
      status: 'rejected',
      decided_by_user_id: 'u-1',
      decided_by_name: 'Yeuolir',
      decided_at: '2026-12-21T08:36:00.000Z',
    });

    const { container } = render(
      <WorkmateReceiptCard
        receipt={receipt}
        onDecide={vi.fn()}
        onRevoke={vi.fn()}
      />,
    );

    const card = container.querySelector('[data-slot="workmate-receipt-card"]');
    expect(card?.getAttribute('data-receipt-status')).toBe('rejected');
    expect(card?.className).not.toContain('border-amber');
    // Group members can still read what was rejected
    expect(screen.getByText('MO-26041')).toBeTruthy();
    expect(screen.getByText('2026-12-26')).toBeTruthy();
    // Buttons are gone and audit line attributes the decision without duplicating status label
    expect(screen.queryByRole('button', { name: '确认执行' })).toBeNull();
    expect(screen.queryByRole('button', { name: '撤销' })).toBeNull();
    const audit = container.querySelector('[data-slot="workmate-receipt-audit"]');
    expect(audit?.textContent).toContain('由 Yeuolir');
    expect(audit?.textContent).toContain('拒绝');
  });

  it('shows responsible owner waiting message for non-deciders and revoke action only for authorized accepted receipts', () => {
    const onRevoke = vi.fn().mockResolvedValue(undefined);
    const nonDeciderReceipt = makeReceipt({ can_decide: false });

    const { rerender } = render(
      <WorkmateReceiptCard
        receipt={nonDeciderReceipt}
        onDecide={vi.fn()}
        onRevoke={onRevoke}
      />,
    );

    expect(screen.getByText('等待 华南工厂 · 李厂长 确认执行')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '确认执行' })).toBeNull();

    const acceptedReceipt = makeReceipt({
      status: 'accepted',
      can_decide: true,
      decided_by_name: '李厂长',
    });
    rerender(
      <WorkmateReceiptCard
        receipt={acceptedReceipt}
        onDecide={vi.fn()}
        onRevoke={onRevoke}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(onRevoke).toHaveBeenCalledWith(acceptedReceipt);
  });

  it('renders structured function_call parameters without duplicating chat reply', () => {
    const fnReceipt = makeReceipt({
      title: '同步交期至 ERP',
      mutation_payload: {
        mutation_proposal: {
          operation: 'function_call',
          functionSlug: 'wb_1.erp_sync',
          functionAction: 'expedite_order',
          functionInput: { order_no: 'MO-26041', reason: '客户加急' },
        },
      },
    });

    const { container } = render(
      <WorkmateReceiptCard
        receipt={fnReceipt}
        messageBody="已准备加急同步。"
        onDecide={vi.fn()}
        onRevoke={vi.fn()}
      />,
    );

    expect(container.querySelector('[data-slot="workmate-receipt-function"]')).toBeTruthy();
    expect(screen.getByText('expedite_order')).toBeTruthy();
    expect(screen.getByText('客户加急')).toBeTruthy();
    expect(container.querySelector('[data-slot="workmate-receipt-summary"]')).toBeNull();
  });
});

import { describe, expect, it } from 'vitest';
import type { WorkmateMessage } from '../../../shared/workmate-contracts';
import {
  formatWorkmateReplyPreview,
  resolveWorkmateReplyTarget,
  shouldGroupWorkmateMessage,
  splitTextWithWorkmateMentions,
} from './workmate-message-format';

function makeMsg(overrides: Partial<WorkmateMessage>): WorkmateMessage {
  return {
    id: overrides.id ?? 'msg-1',
    room_id: 'room-1',
    seq: overrides.seq ?? 1,
    client_msg_id: null,
    kind: overrides.kind ?? 'text',
    sender_kind: overrides.sender_kind ?? 'user',
    sender_id: overrides.sender_id ?? 'u-1',
    sender_name: overrides.sender_name ?? '张三',
    body: overrides.body ?? '你好',
    mentions: overrides.mentions ?? [],
    attachments: overrides.attachments ?? [],
    structured_payload: overrides.structured_payload ?? {},
    redaction_summary: overrides.redaction_summary ?? {},
    receipt_id: null,
    receipt: null,
    created_at: overrides.created_at ?? '2026-12-21T10:00:00.000Z',
  };
}

describe('workmate-message-format', () => {
  it('groups consecutive messages from the same sender within 3 minutes', () => {
    const first = makeMsg({ id: 'm1', created_at: '2026-12-21T10:00:00.000Z' });
    const second = makeMsg({ id: 'm2', created_at: '2026-12-21T10:02:30.000Z' });
    const later = makeMsg({ id: 'm3', created_at: '2026-12-21T10:06:00.000Z' });
    const otherSender = makeMsg({ id: 'm4', sender_id: 'u-2', created_at: '2026-12-21T10:01:00.000Z' });

    expect(shouldGroupWorkmateMessage(first, second)).toBe(true);
    expect(shouldGroupWorkmateMessage(first, second, true)).toBe(false);
    expect(shouldGroupWorkmateMessage(second, later)).toBe(false);
    expect(shouldGroupWorkmateMessage(first, otherSender)).toBe(false);
  });

  it('shows reply target only when another message intervened between trigger and agent reply', () => {
    const q1 = makeMsg({
      id: 'q1',
      sender_kind: 'user',
      sender_id: 'u-1',
      sender_name: '张三',
      body: '@生产交期风险追踪 查一下延期订单',
      mentions: [{ kind: 'workbench', id: 'wb-1', label: '生产交期风险追踪' }],
    });
    const directReply = makeMsg({
      id: 'a1',
      kind: 'workbench_reply',
      sender_kind: 'workbench',
      sender_id: 'wb-1',
      sender_name: '生产交期风险追踪',
      body: '暂无延期订单',
      structured_payload: { reply_to_message_id: 'q1' },
    });
    expect(resolveWorkmateReplyTarget([q1, directReply], 1)).toBeNull();

    const chatter = makeMsg({
      id: 'm-mid',
      sender_kind: 'user',
      sender_id: 'u-2',
      sender_name: '李四',
      body: '我这边也顺便看下库存',
    });
    expect(resolveWorkmateReplyTarget([q1, chatter, directReply], 2)?.id).toBe('q1');
  });

  it('falls back to matching @mention when reply_to_message_id is absent on older messages', () => {
    const q1 = makeMsg({
      id: 'q1',
      sender_kind: 'user',
      sender_id: 'u-1',
      sender_name: '张三',
      body: '@生产交期风险追踪 这是啥',
      mentions: [{ kind: 'workbench', id: 'wb-1', label: '生产交期风险追踪' }],
    });
    const mid = makeMsg({
      id: 'q2',
      sender_kind: 'user',
      sender_id: 'u-2',
      sender_name: '李四',
      body: '@物料追踪 查下库存',
      mentions: [{ kind: 'workbench', id: 'wb-2', label: '物料追踪' }],
    });
    const reply = makeMsg({
      id: 'a1',
      kind: 'workbench_reply',
      sender_kind: 'workbench',
      sender_id: 'wb-1',
      sender_name: '生产交期风险追踪',
      body: '这是一张简笔表情包',
    });
    expect(resolveWorkmateReplyTarget([q1, mid, reply], 2)?.id).toBe('q1');
  });

  it('highlights @mentions using structured mentions and known participant labels', () => {
    const segments = splitTextWithWorkmateMentions(
      '@生产交期风险追踪 请抄送 @张三 处理下',
      [{ kind: 'workbench', id: 'wb-1', label: '生产交期风险追踪' }],
      ['张三', '生产交期风险追踪'],
    );
    expect(segments).toEqual([
      { text: '@生产交期风险追踪', isMention: true },
      { text: ' 请抄送 ', isMention: false },
      { text: '@张三', isMention: true },
      { text: ' 处理下', isMention: false },
    ]);
  });

  it('formats compact reply preview for text and image-only messages', () => {
    expect(formatWorkmateReplyPreview(makeMsg({ body: '  第一行\n第二行  ' }))).toBe('第一行 第二行');
    expect(
      formatWorkmateReplyPreview(
        makeMsg({
          body: '',
          attachments: [
            {
              id: 'att-1',
              room_id: 'room-1',
              filename: 'a.png',
              mime_type: 'image/png',
              size_bytes: 123,
              kind: 'image',
              created_at: '2026-12-21T10:00:00.000Z',
            },
          ],
        }),
      ),
    ).toBe('[图片]');
  });
});

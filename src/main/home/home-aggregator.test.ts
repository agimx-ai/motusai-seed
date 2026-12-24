import { describe, expect, it } from 'vitest';
import type { BuiltinAgentMemoryEntry } from '../../shared/agent-runtime';
import { extractHomePreferenceRules, mergeHomeBriefingSources } from './home-aggregator';

describe('mergeHomeBriefingSources', () => {
  const now = new Date('2026-12-19T10:00:00.000Z');

  it('merges provider signals and meeting signals, isolates provider errors, and computes counts', () => {
    const result = mergeHomeBriefingSources({
      fallbackIdentity: { display_name: '本地用户', role_tier: 'specialist', source: 'local' },
      providerResults: [
        {
          provider_plugin_id: 'com.example.edge',
          provider_name: 'Edge',
          identity: {
            display_name: '张总',
            org_name: '示例工厂',
            role_tier: 'executive',
          },
          cards: [
            {
              id: 'sig-1',
              source_kind: 'provider',
              signal_key: 'delay',
              mode: 'decision',
              severity: 'urgent',
              title: '供应商延期冲突',
              summary: '影响两笔订单交期',
              source_label: '排产台',
              certainty: 'computed',
              collision_keys: ['PO-1'],
              updated_at: '2026-12-19T09:00:00.000Z',
            },
          ],
          collisions: [
            {
              cross_key: 'PO-1',
              workbench_ids: ['wb-1', 'wb-2'],
              workbench_names: ['排产台', '采购台'],
              signal_ids: ['sig-1', 'sig-2'],
              titles: ['供应商延期冲突', '采购确认延期'],
              highest_severity: 'urgent',
            },
          ],
        },
        {
          provider_plugin_id: 'com.example.broken',
          provider_name: 'BrokenProvider',
          error: 'timeout',
        },
      ],
      meetingSignals: [
        {
          id: 'meeting:m1:action:0',
          source_kind: 'meeting',
          signal_key: 'meeting_action_0',
          mode: 'action_queue',
          severity: 'normal',
          title: '整理周例会纪要',
          summary: '来自面聊',
          source_label: '面聊纪要',
          certainty: 'verified',
          updated_at: '2026-12-19T08:00:00.000Z',
        },
        {
          id: 'meeting:m1:action:1',
          source_kind: 'meeting',
          signal_key: 'meeting_action_1',
          mode: 'action_queue',
          severity: 'normal',
          title: '已忽略的待办',
          summary: '来自面聊',
          source_label: '面聊纪要',
          certainty: 'verified',
          updated_at: '2026-12-19T08:00:00.000Z',
        },
      ],
      dismissedLocalIds: new Set(['meeting:m1:action:1']),
      dispatchers: [],
      now,
    });

    expect(result.identity).toMatchObject({
      display_name: '张总',
      org_name: '示例工厂',
      role_tier: 'executive',
      source: 'provider',
    });
    expect(result.cards.map((c) => c.id)).toEqual(['sig-1', 'meeting:m1:action:0']);
    expect(result.collisions).toHaveLength(1);
    expect(result.provider_errors).toEqual([
      { provider_plugin_id: 'com.example.broken', provider_name: 'BrokenProvider', message: 'timeout' },
    ]);
    expect(result.counts).toMatchObject({
      total: 2,
      urgent: 1,
      decision: 1,
      action_queue: 1,
      verified: 1,
      collisions: 1,
    });
    expect(result.all_clear).toBe(false);
  });

  it('returns all_clear for personal users with zero active signals', () => {
    const result = mergeHomeBriefingSources({
      fallbackIdentity: { display_name: '个人用户', role_tier: 'specialist', source: 'local' },
      providerResults: [],
      meetingSignals: [],
      dispatchers: [],
      now,
    });
    expect(result.all_clear).toBe(true);
    expect(result.identity.source).toBe('local');
    expect(result.cards).toEqual([]);
  });

  it('surfaces pending Workmate receipts as directly actionable Home spotlight cards', () => {
    const result = mergeHomeBriefingSources({
      fallbackIdentity: { display_name: '陈经理', role_tier: 'manager', source: 'local' },
      providerResults: [],
      meetingSignals: [],
      workmateReceipts: [
        {
          id: 'rcpt-1',
          room_id: 'room-1',
          room_title: '交期协同群',
          message_id: 'msg-1',
          workbench_id: 'wb-1',
          workbench_org_id: 'org-1',
          workbench_title: '生产排产工作台',
          requester_user_id: 'u-1',
          requester_name: '张三',
          assignee_user_id: null,
          title: '生产排产工作台 待确认变更',
          summary: '确认 PO-2026-001 交期延后至 12月24日',
          actions: [],
          status: 'pending',
          decided_by_user_id: null,
          decided_by_name: '',
          decision_note: '',
          decided_at: null,
          source_signal_id: null,
          mutation_payload: {},
          created_at: '2026-12-19T09:00:00.000Z',
          updated_at: '2026-12-19T09:00:00.000Z',
        },
        {
          id: 'rcpt-2',
          room_id: 'room-1',
          message_id: 'msg-2',
          workbench_id: 'wb-1',
          workbench_org_id: 'org-1',
          workbench_title: '生产排产工作台',
          requester_user_id: 'u-1',
          requester_name: '张三',
          assignee_user_id: null,
          title: '已处理回执',
          summary: '不应再出现在待办中',
          actions: [],
          status: 'accepted',
          decided_by_user_id: 'u-2',
          decided_by_name: '陈经理',
          decision_note: '',
          decided_at: '2026-12-19T09:30:00.000Z',
          source_signal_id: null,
          mutation_payload: {},
          created_at: '2026-12-19T08:00:00.000Z',
          updated_at: '2026-12-19T09:30:00.000Z',
        },
      ],
      dispatchers: [],
      now,
    });

    expect(result.all_clear).toBe(false);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0]).toMatchObject({
      id: 'workmate-receipt:rcpt-1',
      source_kind: 'workmate',
      receipt_id: 'rcpt-1',
      room_id: 'room-1',
    });
    expect(result.cards[0]?.actions?.map((a) => a.kind)).toEqual([
      'receipt_accept',
      'receipt_defer',
      'receipt_reject',
      'open_workmate',
    ]);
  });

  it('applies confirmed preference rules to rank promoted cards higher and demote dismissed categories without demoting urgent alerts', () => {
    const memories: BuiltinAgentMemoryEntry[] = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        revision: 1,
        content: '降低面聊待办优先级',
        category: 'preference',
        layer: 'principle',
        status: 'confirmed',
        locked: false,
        created_at: '2026-12-19T00:00:00.000Z',
        updated_at: '2026-12-19T00:00:00.000Z',
        source: { kind: 'observer', pattern_key: 'signal.dismissed:meeting:action_item' },
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        revision: 1,
        content: '未确认的候选降权（不应生效）',
        category: 'preference',
        layer: 'principle',
        status: 'proposed',
        locked: false,
        created_at: '2026-12-19T00:00:00.000Z',
        updated_at: '2026-12-19T00:00:00.000Z',
        source: { kind: 'observer', pattern_key: 'signal.dismissed:automation:auto-1' },
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        revision: 1,
        content: '置顶交期工作台',
        category: 'preference',
        layer: 'principle',
        status: 'confirmed',
        locked: false,
        created_at: '2026-12-19T00:00:00.000Z',
        updated_at: '2026-12-19T00:00:00.000Z',
        source: { kind: 'observer', pattern_key: 'workbench.opened:wb-delivery' },
      },
    ];
    const rules = extractHomePreferenceRules(memories);
    expect(rules).toHaveLength(2);

    const result = mergeHomeBriefingSources({
      fallbackIdentity: { display_name: 'Yeuolir', role_tier: 'manager', source: 'local' },
      providerResults: [
        {
          provider_plugin_id: 'com.example.edge',
          provider_name: 'Edge',
          cards: [
            {
              id: 'sig-normal-promoted',
              source_kind: 'provider',
              workbench_id: 'wb-delivery',
              signal_key: 'delay',
              mode: 'execution',
              severity: 'normal',
              title: '交期风险波动',
              summary: '交付风险',
              source_label: '生产交期风险追踪',
              certainty: 'computed',
              updated_at: '2026-12-19T08:00:00.000Z',
            },
          ],
        },
      ],
      meetingSignals: [
        {
          id: 'meeting:m1:action:0',
          source_kind: 'meeting',
          signal_key: 'meeting_action',
          mode: 'action_queue',
          severity: 'normal',
          title: '较新的面聊待办',
          summary: '来自面聊',
          source_label: '面聊纪要',
          certainty: 'estimated',
          updated_at: '2026-12-19T09:50:00.000Z',
        },
        {
          id: 'meeting:m1:action:urgent',
          source_kind: 'meeting',
          signal_key: 'meeting_action',
          mode: 'action_queue',
          severity: 'urgent',
          title: '紧急客户升级',
          summary: '必须置顶不被降权',
          source_label: '面聊纪要',
          certainty: 'estimated',
          updated_at: '2026-12-19T07:00:00.000Z',
        },
      ],
      automationSignals: [
        {
          id: 'automation:1',
          source_kind: 'automation',
          task_id: 'auto-1',
          signal_key: 'automation:auto-1',
          mode: 'execution',
          severity: 'normal',
          title: '普通定时巡检',
          summary: '巡检结果',
          source_label: '小黑定时巡检',
          certainty: 'computed',
          updated_at: '2026-12-19T09:00:00.000Z',
        },
      ],
      preferenceRules: rules,
      dispatchers: [],
      now,
    });

    expect(result.cards.map((c) => c.id)).toEqual([
      'meeting:m1:action:urgent', // urgent never demoted
      'sig-normal-promoted',      // promoted by workbench.opened:wb-delivery
      'automation:1',             // proposed demote rule ignored -> stays normal
      'meeting:m1:action:0',      // confirmed demote pushes meeting card to bottom despite newer timestamp
    ]);
  });

  it('merges workbenchBadgeSignals, deduplicates against provider cards for the same workbench, and respects dismissals', () => {
    const result = mergeHomeBriefingSources({
      fallbackIdentity: { display_name: 'Yeuolir', role_tier: 'manager', source: 'local' },
      providerResults: [
        {
          provider_plugin_id: 'com.example.edge',
          provider_name: 'Edge',
          cards: [
            {
              id: 'provider-card-wb1',
              source_kind: 'provider',
              workbench_id: 'wb-1',
              signal_key: 'delay',
              mode: 'execution',
              severity: 'high',
              title: '排产台精细异常卡',
              summary: '已有详细业务卡',
              source_label: '排产台',
              certainty: 'verified',
              updated_at: '2026-12-19T09:00:00.000Z',
            },
          ],
        },
      ],
      meetingSignals: [],
      workbenchBadgeSignals: [
        {
          id: 'workbench-badge:wb-1:3:2026-12-19T09:00:00Z',
          source_kind: 'local',
          workbench_id: 'wb-1',
          workbench_name: '排产台',
          signal_key: 'workbench_badge:wb-1',
          mode: 'execution',
          severity: 'high',
          title: '排产台 有 3 条待处理异常',
          summary: '应被 provider 同工作台卡片去重',
          source_label: '排产台',
          certainty: 'verified',
          updated_at: '2026-12-19T09:00:00Z',
        },
        {
          id: 'workbench-badge:wb-2:5:2026-12-19T09:30:00Z',
          source_kind: 'local',
          workbench_id: 'wb-2',
          workbench_name: '客户回款与账期管理',
          signal_key: 'workbench_badge:wb-2',
          mode: 'execution',
          severity: 'urgent',
          title: '客户回款与账期管理 有 5 条待处理异常',
          summary: '待小黑巡检',
          source_label: '客户回款与账期管理',
          certainty: 'verified',
          updated_at: '2026-12-19T09:30:00Z',
        },
        {
          id: 'workbench-badge:wb-3:2:2026-12-19T08:00:00Z',
          source_kind: 'local',
          workbench_id: 'wb-3',
          workbench_name: '已忽略工作台',
          signal_key: 'workbench_badge:wb-3',
          mode: 'execution',
          severity: 'normal',
          title: '已忽略工作台 有 2 条待处理异常',
          summary: '已被用户忽略',
          source_label: '已忽略工作台',
          certainty: 'verified',
          updated_at: '2026-12-19T08:00:00Z',
        },
      ],
      dismissedLocalIds: new Set(['workbench-badge:wb-3:2:2026-12-19T08:00:00Z']),
      dispatchers: [],
      now,
    });

    expect(result.all_clear).toBe(false);
    expect(result.cards.map((c) => c.id)).toEqual([
      'workbench-badge:wb-2:5:2026-12-19T09:30:00Z',
      'provider-card-wb1',
    ]);
    expect(result.summary).toContain('1 个工作台有异常提醒');
  });
});

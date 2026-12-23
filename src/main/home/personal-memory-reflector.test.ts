import { describe, expect, it } from 'vitest';
import type { BuiltinAgentMemoryEntry } from '../../shared/agent-runtime';
import type { MeetingRecord } from '../../shared/meeting';
import { isStaleTemporaryFocusMemory } from '../../shared/home-memory-hygiene';
import { extractFocusEntities, reflectRecurringFocuses } from './personal-memory-reflector';

function makeEntry(overrides: Partial<BuiltinAgentMemoryEntry> & { id: string; content: string }): BuiltinAgentMemoryEntry {
  const now = '2026-12-23T08:00:00.000Z';
  return {
    revision: 1,
    category: 'fact',
    layer: 'recent',
    status: 'confirmed',
    locked: false,
    created_at: now,
    updated_at: now,
    source: { kind: 'conversation' },
    ...overrides,
  };
}

describe('personal-memory-reflector', () => {
  const now = new Date('2026-12-23T10:00:00.000Z');

  it('extracts concrete business entities while ignoring generic UI boilerplate', () => {
    const entities = extractFocusEntities(
      '帮我对比一下「华南新能源科技」和「小黑」在 MO-26042 上的进度，顺便同步给张平团队。',
    );
    expect(entities).toContain('华南新能源科技');
    expect(entities).toContain('MO-26042');
    expect(entities).toContain('张平团队');
    expect(entities).not.toContain('小黑');
  });

  it('synthesizes a proposed focus when an entity spans >= 3 distinct episodes or meetings and respects suppression & caps', () => {
    const entries: BuiltinAgentMemoryEntry[] = [
      makeEntry({
        id: 'ep-1',
        content: '查询工作台数据 · 查华南新能源科技回款 → 华南新能源科技有 2 笔临期回款。',
        updated_at: '2026-12-20T09:00:00.000Z',
      }),
      makeEntry({
        id: 'ep-2',
        content: '委派业务专家核查 · 对比华南新能源科技物料齐套 → 华南新能源科技仍缺 1 批电芯。',
        updated_at: '2026-12-21T14:00:00.000Z',
      }),
      // Single episode mentioning an entity 3 times must NOT count as 3 distinct sources
      makeEntry({
        id: 'ep-3',
        content: '广汽精密部件 广汽精密部件 广汽精密部件 今天只需要顺手看一眼。',
        updated_at: '2026-12-22T11:00:00.000Z',
      }),
    ];

    const meetings = [
      {
        id: 'm-1',
        title: '华南新能源科技交付周会',
        status: 'completed',
        created_at: '2026-12-22T09:00:00.000Z',
        updated_at: '2026-12-22T10:00:00.000Z',
        ended_at: '2026-12-22T10:00:00.000Z',
        summary: {
          overview: '确认华南新能源科技现场联调时间。',
          action_items: [{ text: '跟进华南新能源科技验收单', done: false }],
        },
      },
    ] as unknown as MeetingRecord[];

    const proposed = reflectRecurringFocuses({ entries, meetings, now });
    expect(proposed).toHaveLength(1);
    expect(proposed[0]).toMatchObject({
      pattern_key: 'focus:华南新能源科技',
      layer: 'principle',
      status: 'proposed',
      occurrences: 3,
    });
    expect(proposed[0]!.content).toContain('华南新能源科技');
    expect(proposed[0]!.content).toContain('对话与面聊');

    // Suppressed pattern is skipped cleanly
    const afterSuppress = reflectRecurringFocuses({
      entries,
      meetings,
      suppressedPatterns: new Set(['focus:华南新能源科技']),
      now,
    });
    expect(afterSuppress).toEqual([]);

    // Already remembered in confirmed long-term memory is skipped cleanly
    const withExistingLongTerm = reflectRecurringFocuses({
      entries: [
        ...entries,
        makeEntry({
          id: 'lt-1',
          layer: 'principle',
          category: 'preference',
          content: '长期重点关注华南新能源科技项目。',
        }),
      ],
      meetings,
      now,
    });
    expect(withExistingLongTerm).toEqual([]);
  });

  it('flags stale temporary focus memories after 14 inactive days unless still active in recent impressions', () => {
    const staleEntry = makeEntry({
      id: 'focus-old',
      layer: 'principle',
      category: 'preference',
      content: '近期多次跟进「华南新能源科技」，设为阶段性重点关注。',
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-01T08:00:00.000Z',
    });
    const durableRule = makeEntry({
      id: 'rule-durable',
      layer: 'principle',
      category: 'preference',
      content: '汇报先说结论，控制在三句话以内。',
      created_at: '2026-11-01T08:00:00.000Z',
      updated_at: '2026-11-01T08:00:00.000Z',
    });

    expect(isStaleTemporaryFocusMemory(staleEntry, [], now)).toBe(true);
    expect(isStaleTemporaryFocusMemory(durableRule, [], now)).toBe(false);

    // Still mentioned in active recent impression -> NOT stale
    const activeRecent = [
      makeEntry({
        id: 'ep-recent',
        layer: 'recent',
        content: '今天刚核对了「华南新能源科技」的回款节点。',
      }),
    ];
    expect(isStaleTemporaryFocusMemory(staleEntry, activeRecent, now)).toBe(false);
  });
});

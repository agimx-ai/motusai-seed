import { describe, expect, it } from 'vitest';
import {
  buildStableSignalPatternKey,
  consolidateBehaviorObservations,
  type BehaviorEventRecord,
} from './behavior-observer';
import type { BuiltinAgentMemoryEntry } from '../../shared/agent-runtime';

describe('consolidateBehaviorObservations', () => {
  const now = new Date('2026-12-19T12:00:00.000Z');

  it('proposes a principle when the same pattern occurs >= 3 times within 7 days', () => {
    const events: BehaviorEventRecord[] = [
      { id: '1', kind: 'signal.dismissed', pattern_key: 'dismiss:low_alert', label: '库存轻度预警', created_at: '2026-12-16T08:00:00.000Z' },
      { id: '2', kind: 'signal.dismissed', pattern_key: 'dismiss:low_alert', label: '库存轻度预警', created_at: '2026-12-17T08:00:00.000Z' },
      { id: '3', kind: 'signal.dismissed', pattern_key: 'dismiss:low_alert', label: '库存轻度预警', created_at: '2026-12-18T08:00:00.000Z' },
      { id: '4', kind: 'workbench.opened', pattern_key: 'wb:aps', label: '排产台', created_at: '2026-12-18T08:00:00.000Z' },
      { id: '5', kind: 'workbench.opened', pattern_key: 'wb:aps', label: '排产台', created_at: '2026-12-18T09:00:00.000Z' },
      { id: '6', kind: 'signal.dismissed', pattern_key: 'dismiss:old', label: '旧预警', created_at: '2026-12-01T08:00:00.000Z' },
      { id: '7', kind: 'signal.dismissed', pattern_key: 'dismiss:old', label: '旧预警', created_at: '2026-12-02T08:00:00.000Z' },
      { id: '8', kind: 'signal.dismissed', pattern_key: 'dismiss:old', label: '旧预警', created_at: '2026-12-03T08:00:00.000Z' },
    ];

    const candidates = consolidateBehaviorObservations(events, [], now);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      pattern_key: 'dismiss:low_alert',
      layer: 'principle',
      status: 'proposed',
      occurrences: 3,
    });
  });

  it('deduplicates against existing memory entries carrying the same pattern_key', () => {
    const events: BehaviorEventRecord[] = [
      { id: '1', kind: 'signal.dismissed', pattern_key: 'dismiss:low_alert', label: '库存轻度预警', created_at: '2026-12-16T08:00:00.000Z' },
      { id: '2', kind: 'signal.dismissed', pattern_key: 'dismiss:low_alert', label: '库存轻度预警', created_at: '2026-12-17T08:00:00.000Z' },
      { id: '3', kind: 'signal.dismissed', pattern_key: 'dismiss:low_alert', label: '库存轻度预警', created_at: '2026-12-18T08:00:00.000Z' },
    ];
    const existing: BuiltinAgentMemoryEntry[] = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        revision: 1,
        content: '已知规则',
        category: 'preference',
        layer: 'principle',
        status: 'confirmed',
        locked: false,
        created_at: '2026-12-18T00:00:00.000Z',
        updated_at: '2026-12-18T00:00:00.000Z',
        source: { kind: 'observer', pattern_key: 'dismiss:low_alert' },
      },
    ];
    expect(consolidateBehaviorObservations(events, existing, now)).toEqual([]);
  });

  it('builds stable category pattern keys across distinct signal instances', () => {
    expect(
      buildStableSignalPatternKey('signal.dismissed', {
        signal_id: 'meeting:abc:action:0',
        source_kind: 'meeting',
      }),
    ).toBe('signal.dismissed:meeting:action_item');
    expect(
      buildStableSignalPatternKey('signal.dismissed', {
        signal_id: 'meeting:xyz:action:3',
        source_kind: 'meeting',
      }),
    ).toBe('signal.dismissed:meeting:action_item');
    expect(
      buildStableSignalPatternKey('signal.dismissed', {
        signal_id: 'automation:uuid-1',
        source_kind: 'automation',
        task_id: 'task-42',
      }),
    ).toBe('signal.dismissed:automation:task-42');
    expect(
      buildStableSignalPatternKey('signal.resolved', {
        signal_id: 'sig-99',
        source_kind: 'provider',
        provider_plugin_id: 'com.example.edge',
        signal_key: 'overdue_order',
      }),
    ).toBe('signal.resolved:provider:com.example.edge:overdue_order');
  });
});

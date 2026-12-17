import { describe, expect, it } from 'vitest';
import {
  mergeUpstreamMetaJson,
  normalizeMetaForUpstreamCompare,
  planUpstreamSync,
  type UpstreamDiffPayload,
} from './upstream-sync.mjs';

function makeBaseDiff(overrides?: Partial<UpstreamDiffPayload>): UpstreamDiffPayload {
  return {
    sync_status: {
      upstream_title: 'EPL 排产',
      behind_count: 1,
      upstream_head_commit_id: 'commit-2',
      pending_commits: [{ seq: 2, author_name: '卢璐', message: '同步版本' }],
    },
    overlapping_files: [],
    file_comparisons: [],
    base_files: {},
    local_files: {},
    upstream_files: {},
    ...overrides,
  };
}

describe('workbench upstream-sync planner', () => {
  it('plans zero-conflict fast-forward updates and treats fork-renamed meta.json as non-conflicting', () => {
    const baseMeta = JSON.stringify({
      id: 'epl-planning',
      name: 'EPL 排产',
      datasets: ['epl_sap_snap_item'],
      dependencies: { dayjs: '^1.11.0' },
    });
    const localMeta = JSON.stringify({
      id: 'epl-planning-fork',
      name: 'EPL 排产 (Fork)',
      datasets: ['epl_sap_snap_item'],
      dependencies: { dayjs: '^1.11.0', lodash: '^4.17.21' },
    });
    const upstreamMeta = JSON.stringify({
      id: 'epl-planning',
      name: 'EPL 排产',
      datasets: ['epl_sap_snap_item', 'epl_sap_opensalesdata'],
      dependencies: { dayjs: '^1.11.0', xlsx: '^0.18.5' },
    });

    // Simulate Edge marking meta.json overlapping only because fork changed id/name,
    // while ignoring id/name leaves only local deps difference — let's test pure base equality first:
    const pureForkLocalMeta = JSON.stringify({
      name: 'EPL 排产 (Fork)',
      id: 'epl-planning-fork',
      dependencies: { dayjs: '^1.11.0' },
      datasets: ['epl_sap_snap_item'],
    });
    expect(normalizeMetaForUpstreamCompare(pureForkLocalMeta)).toBe(normalizeMetaForUpstreamCompare(baseMeta));

    const diff = makeBaseDiff({
      overlapping_files: ['meta.json'],
      file_comparisons: [
        { path: 'App.tsx', upstream_status: 'modified', local_status: 'unchanged', overlapping: false },
        { path: 'components/NewCard.tsx', upstream_status: 'added', local_status: 'unchanged', overlapping: false },
        { path: 'meta.json', upstream_status: 'modified', local_status: 'modified', overlapping: true },
        { path: 'src/unused.ts', upstream_status: 'deleted', local_status: 'unchanged', overlapping: false },
        { path: 'src/stay.ts', upstream_status: 'unchanged', local_status: 'unchanged', overlapping: false },
      ],
      base_files: {
        'App.tsx': 'old app',
        'meta.json': baseMeta,
        'src/unused.ts': 'bye',
      },
      local_files: {
        'App.tsx': 'old app',
        'meta.json': pureForkLocalMeta,
        'src/unused.ts': 'bye',
      },
      upstream_files: {
        'App.tsx': 'new app full content',
        'components/NewCard.tsx': 'export function NewCard() {}',
        'meta.json': upstreamMeta,
      },
    });

    const plan = planUpstreamSync({
      diff,
      localDiskFiles: {
        'App.tsx': 'old app',
        'meta.json': pureForkLocalMeta,
        'src/unused.ts': 'bye',
      },
      localAppId: 'epl-planning-fork',
      localAppName: 'EPL 排产 (Fork)',
    });

    expect(plan.conflictFiles).toEqual([]);
    expect(plan.autoDeleteFiles).toEqual(['src/unused.ts']);
    expect(plan.changedUpstreamPaths).toEqual([
      'App.tsx',
      'components/NewCard.tsx',
      'meta.json',
      'src/unused.ts',
    ]);
    expect(plan.autoApplyFiles['App.tsx']).toBe('new app full content');
    expect(plan.autoApplyFiles['components/NewCard.tsx']).toBe('export function NewCard() {}');

    const mergedMeta = JSON.parse(plan.autoApplyFiles['meta.json']!);
    expect(mergedMeta.id).toBe('epl-planning-fork');
    expect(mergedMeta.name).toBe('EPL 排产 (Fork)');
    expect(mergedMeta.datasets).toEqual(['epl_sap_snap_item', 'epl_sap_opensalesdata']);
    expect(mergedMeta.dependencies).toEqual({ dayjs: '^1.11.0', xlsx: '^0.18.5' });

    // Direct helper test: preserves local dependencies alongside upstream dependencies.
    const mergedWithLocalDeps = JSON.parse(
      mergeUpstreamMetaJson(localMeta, upstreamMeta, 'epl-planning-fork', 'Fallback'),
    );
    expect(mergedWithLocalDeps.dependencies).toEqual({
      dayjs: '^1.11.0',
      lodash: '^4.17.21',
      xlsx: '^0.18.5',
    });
  });

  it('protects unpushed local disk edits as local_unpushed conflicts while staging safe files', () => {
    const diff = makeBaseDiff({
      overlapping_files: ['App.tsx'],
      file_comparisons: [
        { path: 'App.tsx', upstream_status: 'modified', local_status: 'modified', overlapping: true },
        { path: 'components/LocalEdited.tsx', upstream_status: 'modified', local_status: 'unchanged', overlapping: false },
        { path: 'components/CleanAdded.tsx', upstream_status: 'added', local_status: 'unchanged', overlapping: false },
        { path: 'meta.json', upstream_status: 'deleted', local_status: 'unchanged', overlapping: false },
      ],
      local_files: {
        'App.tsx': 'local pushed',
        'components/LocalEdited.tsx': 'cloud baseline',
      },
      upstream_files: {
        'App.tsx': 'upstream app',
        'components/LocalEdited.tsx': 'upstream edited',
        'components/CleanAdded.tsx': 'clean added',
      },
    });

    const plan = planUpstreamSync({
      diff,
      localDiskFiles: {
        'App.tsx': 'local pushed',
        'components/LocalEdited.tsx': 'unpushed local staging change',
      },
      localAppId: 'my-fork',
    });

    expect(plan.autoApplyFiles).toEqual({
      'components/CleanAdded.tsx': 'clean added',
    });
    expect(plan.autoDeleteFiles).toEqual([]);
    expect(plan.conflictFiles).toEqual([
      {
        path: 'App.tsx',
        upstream_status: 'modified',
        local_status: 'modified',
        reason: 'overlapping',
      },
      {
        path: 'components/LocalEdited.tsx',
        upstream_status: 'modified',
        local_status: 'unchanged',
        reason: 'local_unpushed',
      },
    ]);
  });

  it('classifies unpushed local files that already equal upstream target state as alreadySyncedFiles instead of conflicts', () => {
    const upstreamMeta = JSON.stringify({
      id: 'epl-planning',
      name: 'EPL 排产',
      datasets: ['epl_sap_snap_item', 'seed_epl_result_versions'],
      dependencies: { xlsx: '^0.18.5' },
    });
    const localSyncedMeta = JSON.stringify({
      id: 'epl-planning-fork',
      name: 'EPL 排产 (Fork)',
      dependencies: { xlsx: '^0.18.5' },
      datasets: ['epl_sap_snap_item', 'seed_epl_result_versions'],
    });
    const diff = makeBaseDiff({
      file_comparisons: [
        { path: 'App.tsx', upstream_status: 'modified', local_status: 'unchanged', overlapping: false },
        { path: 'components/NewCard.tsx', upstream_status: 'added', local_status: 'unchanged', overlapping: false },
        { path: 'meta.json', upstream_status: 'modified', local_status: 'modified', overlapping: true },
        { path: 'src/removed.ts', upstream_status: 'deleted', local_status: 'unchanged', overlapping: false },
      ],
      local_files: {
        'App.tsx': 'old cloud app',
        'meta.json': JSON.stringify({ id: 'epl-planning-fork', name: 'EPL 排产 (Fork)', datasets: ['epl_sap_snap_item'] }),
        'src/removed.ts': 'still on cloud fork',
      },
      upstream_files: {
        'App.tsx': 'synced upstream app v2',
        'components/NewCard.tsx': 'export const NewCard = () => null;',
        'meta.json': upstreamMeta,
      },
    });

    const plan = planUpstreamSync({
      diff,
      localDiskFiles: {
        'App.tsx': 'synced upstream app v2',
        'components/NewCard.tsx': 'export const NewCard = () => null;',
        'meta.json': localSyncedMeta,
      },
      localAppId: 'epl-planning-fork',
      localAppName: 'EPL 排产 (Fork)',
    });

    expect(plan.conflictFiles).toEqual([]);
    expect(plan.autoApplyFiles).toEqual({});
    expect(plan.autoDeleteFiles).toEqual([]);
    expect(plan.alreadySyncedFiles).toEqual([
      'App.tsx',
      'components/NewCard.tsx',
      'meta.json',
      'src/removed.ts',
    ]);
  });

  it('ignores fork-local theme edits in upstream conflict detection and preserves fork theme during meta merge', () => {
    const baseMeta = JSON.stringify({
      id: 'epl-planning',
      name: 'EPL 排产',
      description: '旧描述',
      datasets: ['ds_a'],
      theme: { kind: 'plugin', pluginId: 'com.motusai.theme.studio', themeId: 'warm-paper' },
    });
    const forkLocalMeta = JSON.stringify({
      id: 'epl-planning-fork',
      name: 'EPL 排产 (Fork)',
      description: '旧描述',
      datasets: ['ds_a'],
      theme: { kind: 'plugin', pluginId: 'com.motusai.theme.studio', themeId: 'tokyo-night' },
    });
    const upstreamMeta = JSON.stringify({
      id: 'epl-planning',
      name: 'EPL 排产',
      description: '新描述',
      datasets: ['ds_a', 'ds_b'],
      theme: { kind: 'plugin', pluginId: 'com.motusai.theme.studio', themeId: 'sage-garden' },
    });

    expect(normalizeMetaForUpstreamCompare(baseMeta)).toBe(normalizeMetaForUpstreamCompare(forkLocalMeta));

    const plan = planUpstreamSync({
      diff: makeBaseDiff({
        overlapping_files: ['meta.json'],
        file_comparisons: [
          { path: 'meta.json', upstream_status: 'modified', local_status: 'modified', overlapping: true },
        ],
        base_files: { 'meta.json': baseMeta },
        local_files: { 'meta.json': forkLocalMeta },
        upstream_files: { 'meta.json': upstreamMeta },
      }),
      localDiskFiles: { 'meta.json': forkLocalMeta },
      localAppId: 'epl-planning-fork',
      localAppName: 'EPL 排产 (Fork)',
    });

    expect(plan.conflictFiles).toEqual([]);
    const mergedMeta = JSON.parse(plan.autoApplyFiles['meta.json']!) as Record<string, unknown>;
    expect(mergedMeta.id).toBe('epl-planning-fork');
    expect(mergedMeta.name).toBe('EPL 排产 (Fork)');
    expect(mergedMeta.description).toBe('新描述');
    expect(mergedMeta.datasets).toEqual(['ds_a', 'ds_b']);
    expect(mergedMeta.theme).toEqual({
      kind: 'plugin',
      pluginId: 'com.motusai.theme.studio',
      themeId: 'tokyo-night',
    });

    const explicitMerged = JSON.parse(
      mergeUpstreamMetaJson(forkLocalMeta, upstreamMeta, 'epl-planning-fork', 'EPL 排产 (Fork)'),
    ) as Record<string, unknown>;
    expect(explicitMerged.theme).toEqual({
      kind: 'plugin',
      pluginId: 'com.motusai.theme.studio',
      themeId: 'tokyo-night',
    });
  });
});

import { describe, expect, it } from 'vitest';
import {
  normalizeRemoteSharedFiles,
  shouldSyncSharedRemoteSnapshot,
} from './shared-sync-decision.mjs';
import { computeWorkbenchTreeHash } from './text-files.mjs';

const BASE_REMOTE_FILES = {
  'meta.json': JSON.stringify({
    id: 'remote-slug-id',
    name: '原工作台名称',
    description: '旧简介',
  }),
  'App.tsx': 'export default function App() { return <div>v1</div>; }',
};

describe('shared-sync-decision', () => {
  it('syncs when remote head_seq differs from local headSeq', () => {
    const normalized = normalizeRemoteSharedFiles(BASE_REMOTE_FILES, {
      localAppId: 'local-shared-app',
      title: '招聘简历库',
      description: '新版简介',
    });
    const localHash = computeWorkbenchTreeHash(normalized);

    const updatedRemote = {
      ...BASE_REMOTE_FILES,
      'App.tsx': 'export default function App() { return <div>v2</div>; }',
    };
    const decision = shouldSyncSharedRemoteSnapshot({
      role: 'shared',
      syncCode: true,
      localHeadSeq: 1,
      localTreeHash: localHash,
      remoteSeq: 2,
      remoteFiles: updatedRemote,
      localAppId: 'local-shared-app',
      title: '招聘简历库',
      description: '新版简介',
    });

    expect(decision.shouldSync).toBe(true);
    expect(decision.normalizedFiles['App.tsx']).toContain('v2');
    const meta = JSON.parse(decision.normalizedFiles['meta.json']!);
    expect(meta).toEqual({
      id: 'local-shared-app',
      name: '招聘简历库',
      description: '新版简介',
    });
  });

  it('syncs when head_seq already matched but localTreeHash drifted', () => {
    const updatedRemote = {
      ...BASE_REMOTE_FILES,
      'App.tsx': 'export default function App() { return <div>fixed</div>; }',
    };
    const decision = shouldSyncSharedRemoteSnapshot({
      role: 'shared',
      syncCode: true,
      localHeadSeq: 5,
      localTreeHash: 'stale-hash-from-earlier-metadata-only-refresh',
      remoteSeq: 5,
      remoteFiles: updatedRemote,
      localAppId: 'local-shared-app',
      title: '招聘简历库',
    });

    expect(decision.shouldSync).toBe(true);
  });

  it('skips sync when remote seq and normalized tree hash both match local', () => {
    const normalized = normalizeRemoteSharedFiles(BASE_REMOTE_FILES, {
      localAppId: 'local-shared-app',
      title: '招聘简历库',
    });
    const hash = computeWorkbenchTreeHash(normalized);

    const decision = shouldSyncSharedRemoteSnapshot({
      role: 'shared',
      syncCode: true,
      localHeadSeq: 3,
      localTreeHash: hash,
      remoteSeq: 3,
      remoteFiles: BASE_REMOTE_FILES,
      localAppId: 'local-shared-app',
      title: '招聘简历库',
    });

    expect(decision.shouldSync).toBe(false);
    expect(decision.remoteTreeHash).toBe(hash);
  });

  it('skips code sync for owner role', () => {
    const decision = shouldSyncSharedRemoteSnapshot({
      role: 'owner',
      syncCode: true,
      localHeadSeq: 1,
      localTreeHash: 'old-hash',
      remoteSeq: 2,
      remoteFiles: BASE_REMOTE_FILES,
      localAppId: 'my-own-app',
      title: '我的工作台',
    });

    expect(decision.shouldSync).toBe(false);
  });

  it('skips code sync when syncCode is explicitly false', () => {
    const decision = shouldSyncSharedRemoteSnapshot({
      role: 'shared',
      syncCode: false,
      localHeadSeq: 1,
      localTreeHash: 'old-hash',
      remoteSeq: 2,
      remoteFiles: BASE_REMOTE_FILES,
      localAppId: 'local-shared-app',
      title: '招聘简历库',
    });

    expect(decision.shouldSync).toBe(false);
  });

  it('skips code sync when remoteFiles snapshot is empty', () => {
    const decision = shouldSyncSharedRemoteSnapshot({
      role: 'shared',
      syncCode: true,
      localHeadSeq: 1,
      localTreeHash: 'old-hash',
      remoteSeq: 2,
      remoteFiles: {},
      localAppId: 'local-shared-app',
      title: '招聘简历库',
    });

    expect(decision.shouldSync).toBe(false);
  });

  it('syncs and normalizes meta.json.name when shared workbench title changes without bumping head_seq', () => {
    const prevNormalized = normalizeRemoteSharedFiles(BASE_REMOTE_FILES, {
      localAppId: 'local-shared-app',
      title: '旧排产名称',
      description: '旧简介',
    });
    const localHash = computeWorkbenchTreeHash(prevNormalized);

    const decision = shouldSyncSharedRemoteSnapshot({
      role: 'shared',
      syncCode: true,
      localHeadSeq: 4,
      localTreeHash: localHash,
      remoteSeq: 4,
      remoteFiles: BASE_REMOTE_FILES,
      localAppId: 'local-shared-app',
      title: '新排产名称',
      description: '旧简介',
    });

    expect(decision.shouldSync).toBe(true);
    expect(JSON.parse(decision.normalizedFiles['meta.json']!)).toMatchObject({
      id: 'local-shared-app',
      name: '新排产名称',
    });
  });
});

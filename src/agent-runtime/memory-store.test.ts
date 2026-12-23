import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BuiltinMemoryStore } from './memory-store.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe('builtin memory store', () => {
  it('persists entries, rejects credentials, and checks revisions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-builtin-memory-'));
    tempDirs.push(root);
    const file = join(root, 'memory', 'state.json');

    const store = new BuiltinMemoryStore(file);
    await store.initialize('manual');

    await expect(
      store.add({ content: 'api_key: sk-1234567890abcdef1234567890', source: { kind: 'management' } }),
    ).rejects.toThrow(/Secrets and credentials/);

    const entry = await store.add({
      content: 'Prefer concise Chinese summaries.',
      category: 'preference',
      source: { kind: 'conversation', session_id: 's1' },
    });
    expect(store.view().revision).toBe(1);
    expect(store.formatForSystemPrompt()).toContain('Prefer concise Chinese summaries.');

    const reloaded = new BuiltinMemoryStore(file);
    await reloaded.initialize('read_only');
    expect(reloaded.view().entries).toHaveLength(1);
    expect(reloaded.view().mode).toBe('read_only');

    await expect(reloaded.remove(entry.id, 0)).rejects.toMatchObject({ code: 'memory_revision_conflict' });
    const afterRemove = await reloaded.remove(entry.id, 1);
    expect(afterRemove.entries).toHaveLength(0);
    expect(afterRemove.revision).toBe(2);

    const token = reloaded.token();
    const saved = await reloaded.save(
      { content: '项目统一使用 TypeScript 严格模式。', category: 'convention' },
      { token, operation_id: 'op-save-1', source: { kind: 'conversation', session_id: 's2', run_id: 'r1' } },
    );
    expect(saved.revision).toBe(1);
    expect(reloaded.search('TypeScript').entries).toHaveLength(1);
    expect(reloaded.recall('TypeScript 规范').entries).toHaveLength(1);

    const removed = await reloaded.removeEntry(
      { id: saved.id, expected_revision: 1 },
      { token, operation_id: 'op-del-1', source: { kind: 'conversation', session_id: 's2', run_id: 'r1' } },
    );
    expect(removed).toEqual({ removed: true });
    expect(reloaded.list()).toHaveLength(0);
  });

  it('supports 3-layer entries, proposed-to-confirmed principles, and 7-day recent TTL', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-builtin-memory-v3-'));
    tempDirs.push(root);
    const file = join(root, 'memory', 'state.json');

    const store = new BuiltinMemoryStore(file);
    await store.initialize('manual');

    // Observer-proposed principle is hidden from system prompt until confirmed
    const afterPropose = await store.upsertEntry({
      content: '忽略常规低风险库存提醒。',
      category: 'preference',
      layer: 'principle',
      source: { kind: 'observer', pattern_key: 'dismiss:low_stock' },
    });
    expect(afterPropose.entries).toHaveLength(1);
    const proposed = afterPropose.entries[0]!;
    expect(proposed.status).toBe('proposed');
    expect(proposed.layer).toBe('principle');
    expect(store.formatForSystemPrompt()).toBe('');

    const afterConfirm = await store.confirm(proposed.id, afterPropose.revision);
    expect(afterConfirm.entries[0]?.status).toBe('confirmed');
    expect(store.formatForSystemPrompt()).toContain('忽略常规低风险库存提醒。');

    // Recent entry gets a default 7-day TTL and expired recent entries are pruned on read
    const afterRecent = await store.upsertEntry({
      content: '本周正在跟进 PO-2026 延期。',
      layer: 'recent',
      source: { kind: 'management' },
    });
    const recentEntry = afterRecent.entries.find((e) => e.layer === 'recent')!;
    expect(recentEntry.expires_at).toBeTruthy();

    await store.upsertEntry({
      content: '已过期的临时上下文。',
      layer: 'recent',
      expires_at: '2020-01-01T00:00:00.000Z',
      source: { kind: 'management' },
    });
    expect(store.view().entries.some((e) => e.content === '已过期的临时上下文。')).toBe(false);

    // Reject deletes an entry
    const afterReject = await store.reject(proposed.id, store.view().revision);
    expect(afterReject.entries.some((e) => e.id === proposed.id)).toBe(false);
  });

  it('filters proposed/expired entries from search/recall, prioritizes recent episodes, updates in place, and bounds recent count', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-builtin-memory-underwater-'));
    tempDirs.push(root);
    const file = join(root, 'memory', 'state.json');

    const store = new BuiltinMemoryStore(file);
    await store.initialize('manual');

    // Unconfirmed proposed principle must never leak into search or recall
    await store.upsertEntry({
      content: '候选规则：跳过例行库存通知',
      category: 'preference',
      layer: 'principle',
      status: 'proposed',
      source: { kind: 'observer', pattern_key: 'dismiss:inventory' },
    });
    // Expired recent entry must never leak into search or recall
    await store.upsertEntry({
      content: '过期的订单排查记录 MO-OLD',
      category: 'fact',
      layer: 'recent',
      expires_at: '2020-01-01T00:00:00.000Z',
      source: { kind: 'conversation', pattern_key: 'personal.episode:expired' },
    });
    expect(store.search('库存').entries).toHaveLength(0);
    expect(store.search('MO-OLD').entries).toHaveLength(0);
    expect(store.recall('库存 MO-OLD').entries).toHaveLength(0);

    // Recent episode with stable pattern_key updates in place and is always recalled even for zero-keyword follow-ups
    await store.upsertEntry({
      content: '[12-22 18:10] 查询交期风险 → 发现 MO-26042 逾期 2 天',
      category: 'fact',
      layer: 'recent',
      source: { kind: 'conversation', session_id: 'sess-1', pattern_key: 'personal.episode:sess-1' },
    });
    await store.upsertEntry({
      content: '[12-22 18:12] 查询交期风险 → MO-26042 确认由老张跟进',
      category: 'fact',
      layer: 'recent',
      source: { kind: 'conversation', session_id: 'sess-1', pattern_key: 'personal.episode:sess-1' },
    });
    const recentAfterUpdate = store.view().entries.filter((e) => e.layer === 'recent');
    expect(recentAfterUpdate).toHaveLength(1);
    expect(recentAfterUpdate[0]!.content).toContain('老张跟进');
    expect(recentAfterUpdate[0]!.revision).toBe(2);

    // Anaphoric prompt with zero lexical overlap still recalls the recent episode
    const recalled = store.recall('把刚才那个发给他');
    expect(recalled.entries.some((e) => e.content.includes('MO-26042'))).toBe(true);

    // Sliding cap bounds recent entries to 30
    for (let i = 0; i < 34; i += 1) {
      await store.upsertEntry({
        content: `近期事项 #${i}`,
        category: 'fact',
        layer: 'recent',
        source: { kind: 'conversation', pattern_key: `personal.episode:bulk-${i}` },
      });
    }
    const boundedRecent = store.view().entries.filter((e) => e.layer === 'recent');
    expect(boundedRecent.length).toBeLessThanOrEqual(30);
    expect(boundedRecent.some((e) => e.content === '近期事项 #33')).toBe(true);
  });

  it('supports editing an existing entry in place via upsertEntry with CAS revision checks', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-builtin-memory-edit-'));
    tempDirs.push(root);
    const file = join(root, 'memory', 'state.json');

    const store = new BuiltinMemoryStore(file);
    await store.initialize('manual');

    const created = await store.upsertEntry({
      content: '晚上九点半后不要主动打扰我。',
      category: 'preference',
      layer: 'principle',
      source: { kind: 'management' },
    });
    const entry = created.entries[0]!;
    expect(entry.layer).toBe('principle');

    await expect(
      store.upsertEntry({
        id: entry.id,
        expected_revision: 999,
        content: '晚上十点后不要主动打扰我。',
      }),
    ).rejects.toMatchObject({ code: 'memory_revision_conflict' });

    const edited = await store.upsertEntry({
      id: entry.id,
      expected_revision: created.revision,
      content: '晚上十点后不要主动打扰我。',
    });
    expect(edited.entries).toHaveLength(1);
    expect(edited.entries[0]!.id).toBe(entry.id);
    expect(edited.entries[0]!.content).toBe('晚上十点后不要主动打扰我。');
    expect(edited.entries[0]!.layer).toBe('principle');
    expect(edited.entries[0]!.revision).toBe(2);
  });

  it('persists sanitized attachment thumbnails on recent entries and preserves them across follow-up updates', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-builtin-memory-att-'));
    tempDirs.push(root);
    const file = join(root, 'memory', 'state.json');

    const store = new BuiltinMemoryStore(file);
    await store.initialize('manual');

    const thumbUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD=';
    await store.upsertEntry({
      content: '[附件：截屏.png、test.txt] 这两个是什么? → 已逐一说明。',
      category: 'fact',
      layer: 'recent',
      attachments: [
        { name: '截屏.png', kind: 'image', mime_type: 'image/png', thumbnail_data_url: thumbUrl },
        { name: 'test.txt', kind: 'file', mime_type: 'text/plain', thumbnail_data_url: thumbUrl },
        { name: 'bad.png', kind: 'image', thumbnail_data_url: 'javascript:alert(1)' },
      ],
      source: { kind: 'conversation', session_id: 'sess-att', pattern_key: 'personal.episode:sess-att' },
    });

    const loaded = new BuiltinMemoryStore(file);
    await loaded.initialize('manual');
    const saved = loaded.view().entries[0]!;
    expect(saved.attachments).toEqual([
      { name: '截屏.png', kind: 'image', mime_type: 'image/png', thumbnail_data_url: thumbUrl },
      { name: 'test.txt', kind: 'file', mime_type: 'text/plain' },
      { name: 'bad.png', kind: 'image' },
    ]);

    // Follow-up in same session without new attachments preserves existing thumbnails
    await loaded.upsertEntry({
      content: '帮我改一下刚才那张图的配置 → 已帮你调整好。',
      category: 'fact',
      layer: 'recent',
      source: { kind: 'conversation', session_id: 'sess-att', pattern_key: 'personal.episode:sess-att' },
    });
    const afterFollowUp = loaded.view().entries[0]!;
    expect(afterFollowUp.attachments?.[0]?.thumbnail_data_url).toBe(thumbUrl);

    // Backfilling attachments onto an existing entry preserves its original updated_at timestamp and scrubs secrets
    const originalUpdatedAt = afterFollowUp.updated_at;
    await new Promise((resolve) => setTimeout(resolve, 15));
    const backfilled = await loaded.upsertEntry({
      id: afterFollowUp.id,
      expected_revision: loaded.view().revision,
      content: afterFollowUp.content,
      attachments: [
        { name: '截屏.png', kind: 'image', mime_type: 'image/png', thumbnail_data_url: thumbUrl },
        {
          name: 'test.txt',
          kind: 'file',
          mime_type: 'text/plain',
          text_preview: '第一行\napi_key: sk-1234567890abcdef1234567890',
          local_path: '/tmp/test.txt',
        },
      ],
    });
    expect(backfilled.entries[0]!.updated_at).toBe(originalUpdatedAt);
    expect(backfilled.entries[0]!.attachments?.[1]?.text_preview).toBe('第一行\n[已脱敏]');
    expect(backfilled.entries[0]!.attachments?.[1]?.local_path).toBe('/tmp/test.txt');
  });
});

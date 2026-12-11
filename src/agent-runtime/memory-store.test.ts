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
});

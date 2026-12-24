import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GlobalMemoryExtension, memoryContextType } from './memory-extension.mjs';
import { BuiltinMemoryStore } from './memory-store.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('global memory extension', () => {
  it('verifies request_quote against current prompt, recalls entries cleanly, and disables all memory when shared', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-memory-ext-'));
    tempDirs.push(root);
    const store = new BuiltinMemoryStore(join(root, 'memory', 'state.json'));
    await store.initialize('manual');

    const ext = new GlobalMemoryExtension({
      store,
      mode: () => store.getMode(),
    });
    const byName = new Map(ext.tools.map((t) => [t.name, t]));
    const contextHandlers: Array<(event: any) => Promise<any>> = [];
    const beforeStartHandlers: Array<(event: any) => Promise<any>> = [];
    ext.factory({
      on(event: string, fn: any) {
        if (event === 'context') contextHandlers.push(fn);
        if (event === 'before_agent_start') beforeStartHandlers.push(fn);
      },
    } as any);

    ext.begin(await ext.token(), '以后请记住：我偏好简洁的中文表格总结。', {
      kind: 'conversation',
      session_id: 's1',
      run_id: 'r1',
    });

    await expect(
      byName.get('save_memory')!.execute(
        'tc-1',
        { content: '偏好中文表格', request_quote: '不在用户输入里的伪造引用', category: 'preference' },
        undefined,
        undefined,
        undefined as never,
      ),
    ).rejects.toThrow(/explicit current user request/);

    const saved = await byName.get('save_memory')!.execute(
      'tc-2',
      {
        content: '偏好简洁的中文表格总结',
        request_quote: '记住：我偏好简洁的中文表格总结',
        category: 'preference',
      },
      undefined,
      undefined,
      undefined as never,
    );
    expect(saved.details).toMatchObject({ saved: true, revision: 1 });

    const beforeRes = await beforeStartHandlers[0]!({ systemPrompt: 'BASE' });
    expect(beforeRes.systemPrompt).toContain('Global memory mode: manual.');

    const ctxRes = await contextHandlers[0]!({
      messages: [{ role: 'user', content: '总结一下', timestamp: 1 }],
    });
    expect(ctxRes.messages[0]).toMatchObject({
      role: 'custom',
      customType: memoryContextType,
    });
    expect(ctxRes.messages[0].content).toContain('偏好简洁的中文表格总结');

    // Shared context disables memory recall & search
    ext.begin(undefined, 'hello', { kind: 'conversation', session_id: 's2', run_id: 'r2' }, false);
    const sharedBefore = await beforeStartHandlers[0]!({ systemPrompt: 'BASE' });
    expect(sharedBefore).toBeUndefined();
    const sharedCtx = await contextHandlers[0]!({
      messages: [{ role: 'user', content: 'hi', timestamp: 2 }],
    });
    expect(sharedCtx.messages).toHaveLength(1);
    await expect(
      byName.get('search_memories')!.execute('tc-3', {}, undefined, undefined, undefined as never),
    ).rejects.toThrow(/disabled or unavailable/);
  });

  it('marks corrupt memory files unavailable instead of throwing or wiping existing data', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-memory-corrupt-'));
    tempDirs.push(root);
    const file = join(root, 'memory', 'state.json');
    await (await import('node:fs/promises')).mkdir(join(root, 'memory'), { recursive: true });
    await writeFile(file, '{corrupt json', 'utf8');

    const store = new BuiltinMemoryStore(file);
    await store.initialize('manual');
    expect(store.status().available).toBe(false);
    expect(store.formatForSystemPrompt()).toBe('');
  });

  it('strips UI-only attachment thumbnails from search_memories tool output and context recall', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-memory-ext-att-'));
    tempDirs.push(root);
    const store = new BuiltinMemoryStore(join(root, 'memory', 'state.json'));
    await store.initialize('manual');

    const thumbUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD=';
    await store.upsertEntry({
      content: '[附件：截屏.png] 这是什么？ → 这是定时任务面板。',
      category: 'fact',
      layer: 'recent',
      attachments: [{ name: '截屏.png', kind: 'image', thumbnail_data_url: thumbUrl }],
      source: { kind: 'conversation', session_id: 's-att', pattern_key: 'personal.episode:s-att' },
    });

    const ext = new GlobalMemoryExtension({
      store,
      mode: () => store.getMode(),
    });
    const searchTool = ext.tools.find((t) => t.name === 'search_memories')!;
    const contextHandlers: Array<(event: any) => Promise<any>> = [];
    ext.factory({
      on(event: string, fn: any) {
        if (event === 'context') contextHandlers.push(fn);
      },
    } as any);

    ext.begin(await ext.token(), '刚刚那张截图是什么？', {
      kind: 'conversation',
      session_id: 's-att-2',
      run_id: 'r-att-2',
    });

    const searchResult = await searchTool.execute('tc-att', { query: '截屏' }, undefined, undefined, undefined as never);
    const serializedToolResult = JSON.stringify(searchResult);
    expect(serializedToolResult).toContain('截屏.png');
    expect(serializedToolResult).not.toContain('thumbnail_data_url');
    expect(serializedToolResult).not.toContain('data:image/jpeg');

    const ctxRes = await contextHandlers[0]!({
      messages: [{ role: 'user', content: '刚刚那张截图是什么？', timestamp: 1 }],
    });
    const serializedCtx = JSON.stringify(ctxRes.messages);
    expect(serializedCtx).toContain('截屏.png');
    expect(serializedCtx).not.toContain('thumbnail_data_url');
    expect(serializedCtx).not.toContain('data:image/jpeg');
  });

  it('scopes context recall and search_memories to the active organization while sharing personal long-term entries', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-memory-ext-org-'));
    tempDirs.push(root);
    const store = new BuiltinMemoryStore(join(root, 'memory', 'state.json'));
    await store.initialize('manual');

    await store.upsertEntry({
      content: '回复时默认先给结论。',
      category: 'preference',
      layer: 'principle',
      organization_id: null,
    });
    await store.upsertEntry({
      content: 'AGIMX 工厂存在 2 笔逾期工单。',
      category: 'fact',
      layer: 'recent',
      organization_id: 'org-agimx',
    });
    await store.upsertEntry({
      content: 'VPN 节点巡检正常。',
      category: 'fact',
      layer: 'recent',
      organization_id: 'org-vpn',
    });

    const ext = new GlobalMemoryExtension({
      store,
      mode: () => store.getMode(),
    });
    const searchTool = ext.tools.find((t) => t.name === 'search_memories')!;
    const contextHandlers: Array<(event: any) => Promise<any>> = [];
    ext.factory({
      on(event: string, fn: any) {
        if (event === 'context') contextHandlers.push(fn);
      },
    } as any);

    ext.begin(
      await ext.token(),
      '之前有什么异常？',
      { kind: 'conversation', session_id: 's-vpn', run_id: 'r-vpn' },
      true,
      'org-vpn',
    );

    const ctxRes = await contextHandlers[0]!({
      messages: [{ role: 'user', content: '之前有什么异常？', timestamp: 1 }],
    });
    const serializedCtx = JSON.stringify(ctxRes.messages);
    expect(serializedCtx).toContain('回复时默认先给结论');
    expect(serializedCtx).toContain('VPN 节点巡检正常');
    expect(serializedCtx).not.toContain('AGIMX');

    const searchInVpn = await searchTool.execute(
      'tc-org',
      { query: 'AGIMX' },
      undefined,
      undefined,
      undefined as never,
    );
    expect((searchInVpn.details as { entries: unknown[] }).entries).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  DeferredCapabilityTools,
  deferredToolLoaderName,
  extractActivatedDeferredToolNamesFromMessages,
} from './deferred-tools.mjs';

describe('DeferredCapabilityTools (native Pi SDK tool_search + exposure="deferred")', () => {
  it('registers Pi native tool_search, discovers deferred tools via BM25, and enforces policy allowed bounds', async () => {
    const controller = new DeferredCapabilityTools();
    let registeredTool:
      | {
          name: string;
          defaultActive?: boolean;
          exposure?: string;
          execute: (
            id: string,
            args: { query: string; limit?: number },
            signal?: AbortSignal,
            onUpdate?: unknown,
            ctx?: unknown,
          ) => Promise<{ content: Array<{ type: string; text: string }>; details?: { loaded?: string[] } }>;
        }
      | undefined;
    let activeTools = ['read_file', deferredToolLoaderName];
    const allTools = [
      {
        name: 'read_file',
        description: 'Read local file',
        parameters: { type: 'object', properties: {} },
        exposure: 'direct',
      },
      {
        name: deferredToolLoaderName,
        description: 'Search deferred tools',
        parameters: { type: 'object', properties: { query: { type: 'string' } } },
        exposure: 'model-only',
      },
      {
        name: 'mail__search',
        description: 'Search mailbox messages (搜索邮件)',
        parameters: { type: 'object', properties: { q: { type: 'string' } } },
        exposure: 'deferred',
        namespace: { name: 'mail' },
      },
      {
        name: 'mail__send',
        description: 'Send email message (发送邮件)',
        parameters: { type: 'object', properties: { to: { type: 'string' } } },
        exposure: 'deferred',
        namespace: { name: 'mail' },
      },
    ];
    let onStart: (() => void) | undefined;

    const extension = controller.factory(() => [
      { name: 'mail__search', risk: 'read', deferLoading: true },
      { name: 'mail__send', risk: 'write', deferLoading: true },
    ]);
    extension({
      registerTool(tool: NonNullable<typeof registeredTool>) {
        registeredTool = tool;
      },
      on(event: string, handler: () => void) {
        if (event === 'session_start') onStart = handler;
      },
      getAllTools: () => allTools,
      getActiveTools: () => activeTools,
      setActiveTools: (names: string[]) => {
        activeTools = names;
      },
    } as never);

    expect(registeredTool?.name).toBe('tool_search');
    expect(registeredTool?.defaultActive).toBe(false);
    expect(registeredTool?.exposure).toBe('model-only');

    onStart?.();
    // Only read-only deferred tool allowed in this run (mail__send is policy-excluded)
    expect(controller.begin(['read_file', 'mail__search', deferredToolLoaderName])).toEqual([
      'read_file',
      deferredToolLoaderName,
    ]);
    // When no deferred tools are allowed, tool_search itself is hidden from the active set
    expect(controller.begin(['read_file', deferredToolLoaderName])).toEqual(['read_file']);

    // Re-begin with mail__search permitted, search in Chinese via BM25 -> activates mail__search only
    controller.begin(['read_file', 'mail__search', deferredToolLoaderName]);
    const loaded = await registeredTool!.execute('call-1', { query: '搜索邮件', limit: 5 });
    expect(loaded.details?.loaded).toEqual(['mail__search']);
    expect(activeTools).toEqual(['read_file', deferredToolLoaderName, 'mail__search']);

    // Policy-excluded tool (mail__send) cannot be discovered or activated even when queried explicitly
    const blocked = await registeredTool!.execute('call-2', { query: '发送邮件 send email', limit: 5 });
    expect(blocked.details?.loaded).toEqual([]);
    expect(activeTools).toEqual(['read_file', deferredToolLoaderName, 'mail__search']);
  });

  it('preserves deferred tools already discovered or called in prior turns of the same session', () => {
    const controller = new DeferredCapabilityTools();
    const extension = controller.factory(() => [
      { name: 'write_office_document', risk: 'write', deferLoading: true },
      { name: 'mail__send', risk: 'write', deferLoading: true },
    ]);
    extension({
      registerTool() {},
      on() {},
      getAllTools: () => [],
      getActiveTools: () => [],
      setActiveTools() {},
    } as never);

    const priorMessages = [
      {
        role: 'toolResult',
        toolName: deferredToolLoaderName,
        details: { loaded: ['write_office_document'] },
      },
      {
        role: 'assistant',
        content: [{ type: 'toolCall', name: 'write_office_document', arguments: {} }],
      },
      {
        role: 'assistant',
        content: [{ type: 'toolCall', name: 'mail__send', arguments: {} }],
      },
    ];
    const prior = extractActivatedDeferredToolNamesFromMessages(priorMessages);
    expect([...prior].sort()).toEqual(['mail__send', 'write_office_document']);

    // Follow-up turn retains write_office_document when allowed, while still blocking policy-disallowed mail__send
    const nextActive = controller.begin(
      ['read_file', 'write_office_document', deferredToolLoaderName],
      prior,
    );
    expect(nextActive).toEqual(['read_file', 'write_office_document', deferredToolLoaderName]);
  });
});

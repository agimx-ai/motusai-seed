import { describe, expect, it, vi } from 'vitest';
import {
  extractPersistedNextPrompt,
  nextPromptEntryType,
  NextPromptExtension,
  parseNextPrompt,
} from './next-prompt-extension.mjs';

describe('next-prompt-extension', () => {
  it('validates next prompt JSON payloads strictly', () => {
    expect(parseNextPrompt('{"prompt":"总结本周的改动清单"}')).toBe('总结本周的改动清单');
    expect(parseNextPrompt('{"prompt":null}')).toBeNull();
    expect(parseNextPrompt('{"prompt":"line1\\nline2"}')).toBeNull();
    expect(parseNextPrompt('{"prompt":"   "}')).toBeNull();
    expect(parseNextPrompt(`{"prompt":"${'x'.repeat(121)}"}`)).toBeNull();
    expect(parseNextPrompt('not-json')).toBeNull();
  });

  it('extracts persisted next prompt matching the latest user turn only', () => {
    const entries = [
      { type: 'message', id: 'u1', parentId: null, timestamp: 't1', message: { role: 'user', timestamp: 100 } },
      {
        type: 'custom',
        id: 'n1',
        parentId: 'u1',
        timestamp: 't2',
        customType: nextPromptEntryType,
        data: {
          user_timestamp: 100,
          suggestion: { run_id: 'r1', prompt: 'Old hint', execution_mode: 'agent' },
        },
      },
      { type: 'message', id: 'u2', parentId: 'n1', timestamp: 't3', message: { role: 'user', timestamp: 200 } },
    ] as never[];
    expect(extractPersistedNextPrompt(entries)).toBeNull();

    entries.push({
      type: 'custom',
      id: 'n2',
      parentId: 'u2',
      timestamp: 't4',
      customType: nextPromptEntryType,
      data: {
        user_timestamp: 200,
        suggestion: { run_id: 'r2', prompt: 'New hint', execution_mode: 'chat' },
      },
    } as never);
    expect(extractPersistedNextPrompt(entries)).toEqual({
      run_id: 'r2',
      prompt: 'New hint',
      execution_mode: 'chat',
    });
  });

  it('generates and persists a next prompt on agent_settled', async () => {
    const events: Array<{ runId: string; suggestion: unknown }> = [];
    const persisted: unknown[] = [];
    const ext = new NextPromptExtension({
      onChanged: (runId, suggestion) => events.push({ runId, suggestion }),
      persistEntry: async (_sessionId, entry) => {
        persisted.push(entry);
      },
    });
    const handlers = new Map<string, (event: unknown, ctx: unknown) => void>();
    const appended: unknown[] = [];
    const modelRuntime = {
      completeSimple: vi.fn(async () => ({
        role: 'assistant',
        provider: 'seed',
        stopReason: 'stop',
        content: [{ type: 'text', text: '{"prompt":"把这份总结写入项目索引"}' }],
        diagnostics: [{ type: 'seed.credit_settlement', timestamp: 1, details: { call_id: 'c1', charged_amount: 0.02 } }],
      })),
    };

    ext.factory(modelRuntime as never)({
      on(name: string, fn: (event: unknown, ctx: unknown) => void) {
        handlers.set(name, fn);
      },
      appendEntry(type: string, data: unknown) {
        appended.push({ type, data });
      },
    } as never);

    const ctx = {
      model: { id: 'm1' },
      signal: new AbortController().signal,
      hasPendingMessages: () => false,
      sessionManager: {
        getSessionId: () => 'sess-1',
        getBranch: () => [
          { type: 'message', message: { role: 'user', timestamp: 123, content: [{ type: 'text', text: 'hello' }] } },
          { type: 'message', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'done' }] } },
        ],
      },
    };
    handlers.get('session_start')?.({}, ctx);
    ext.begin('run-1', 'agent', 'hello');
    handlers.get('agent_settled')?.({}, ctx);

    await vi.waitFor(() => {
      expect(events).toEqual([
        {
          runId: 'run-1',
          suggestion: { run_id: 'run-1', prompt: '把这份总结写入项目索引', execution_mode: 'agent' },
        },
      ]);
    });
    expect(appended).toHaveLength(2);
    expect(appended[0]).toEqual({ type: nextPromptEntryType, data: null });
    expect(appended[1]).toMatchObject({
      type: nextPromptEntryType,
      data: {
        user_timestamp: 123,
        suggestion: { run_id: 'run-1', prompt: '把这份总结写入项目索引', execution_mode: 'agent' },
        billing: { call_id: 'c1', charged_amount: 0.02 },
      },
    });
    expect(persisted).toHaveLength(0);
  });
});

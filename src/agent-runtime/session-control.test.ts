import { describe, expect, it } from 'vitest';
import {
  newConversationEntryType,
  normalizeSessionControl,
  SessionControlExtension,
  sessionControlToolName,
} from './session-control.mjs';

describe('session-control', () => {
  it('validates session_control mode and gates start_new_conversation execution', async () => {
    expect(normalizeSessionControl(undefined)).toBe('manual');
    expect(normalizeSessionControl('manual')).toBe('manual');
    expect(normalizeSessionControl('agent')).toBe('agent');
    expect(() => normalizeSessionControl('auto')).toThrow(/manual or agent/);

    const controller = new SessionControlExtension();
    await expect(
      controller.tool.execute('tc-0', { initial_message: 'hi' }, undefined, undefined, undefined as never),
    ).rejects.toThrow(/not enabled/);

    controller.begin('agent');
    const res = await controller.tool.execute(
      'tc-1',
      { initial_message: 'Summarize my calendar' },
      undefined,
      undefined,
      undefined as never,
    );
    expect(controller.pending()).toMatchObject({ initial_message: 'Summarize my calendar' });
    expect((res.details as { session_id?: string }).session_id).toBe(controller.pending()?.session_id);

    const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
    controller.factory({
      on(name: string, fn: (event: unknown, ctx: unknown) => unknown) {
        handlers.set(name, fn);
      },
    } as never);

    expect(handlers.get('tool_call')?.({ toolName: 'read_file' }, {})).toMatchObject({ block: true });
    expect(handlers.get('tool_call')?.({ toolName: sessionControlToolName }, {})).toBeUndefined();

    const promptHook = handlers.get('before_agent_start')?.(
      { systemPrompt: 'Base prompt' },
      {
        sessionManager: {
          getBranch: () => [{ type: 'custom', customType: newConversationEntryType, data: { started: true } }],
        },
      },
    ) as { systemPrompt?: string } | undefined;
    expect(promptHook?.systemPrompt).toContain('fresh conversation');
  });
});

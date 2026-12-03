import { describe, expect, it, vi } from 'vitest';
import {
  WORKBENCH_PLAN_CONTEXT_CUSTOM_TYPE,
  WORKBENCH_PLAN_STATE_ENTRY_TYPE,
  WORKBENCH_WRITE_TOOL_NAMES,
  createWorkbenchPlanExtension,
  getWorkbenchExecutionToolNames,
  getWorkbenchPlanToolNames,
} from './workbench-plan-extension.mjs';

function createMockPi() {
  const handlers = new Map<string, Array<(event: any) => any>>();
  const setActiveTools = vi.fn();
  const appendEntry = vi.fn();
  const api = {
    on(eventName: string, handler: (event: any) => any) {
      const list = handlers.get(eventName) ?? [];
      list.push(handler);
      handlers.set(eventName, list);
    },
    setActiveTools,
    appendEntry,
  };
  const emit = (eventName: string, event: any) => {
    const list = handlers.get(eventName) ?? [];
    let lastResult: any;
    for (const handler of list) {
      const res = handler(event);
      if (res !== undefined) lastResult = res;
    }
    return lastResult;
  };
  return { api: api as any, emit, setActiveTools, appendEntry };
}

const ALL_TOOLS = [
  'workbench_inspect',
  'workbench_query_dataset',
  'ask_user',
  'present_plan',
  ...WORKBENCH_WRITE_TOOL_NAMES,
];

describe('workbench-plan-extension', () => {
  it('filters write tools in plan phase and hides present_plan in execution phase', () => {
    const planTools = getWorkbenchPlanToolNames(ALL_TOOLS);
    expect(planTools).toContain('workbench_inspect');
    expect(planTools).toContain('present_plan');
    expect(planTools).not.toContain('workbench_write_staging');
    expect(planTools).not.toContain('workbench_publish');
    expect(planTools).not.toContain('workbench_update_steps');

    const execTools = getWorkbenchExecutionToolNames(ALL_TOOLS);
    expect(execTools).toContain('workbench_write_staging');
    expect(execTools).toContain('workbench_update_steps');
    expect(execTools).not.toContain('present_plan');
  });

  it('registers no handlers in direct mode', () => {
    const { api, setActiveTools } = createMockPi();
    const factory = createWorkbenchPlanExtension({ mode: 'direct', allToolNames: ALL_TOOLS });
    factory(api);
    expect(setActiveTools).not.toHaveBeenCalled();
  });

  it('blocks write tools in plan mode until present_plan returns approved', () => {
    const { api, emit, setActiveTools, appendEntry } = createMockPi();
    const factory = createWorkbenchPlanExtension({ mode: 'plan', allToolNames: ALL_TOOLS });
    factory(api);

    emit('session_start', {});
    expect(setActiveTools).toHaveBeenLastCalledWith(getWorkbenchPlanToolNames(ALL_TOOLS));

    const startRes = emit('before_agent_start', { messageType: 'user' });
    expect(startRes?.message?.customType).toBe(WORKBENCH_PLAN_CONTEXT_CUSTOM_TYPE);
    expect(startRes?.message?.content).toContain('[PLAN MODE ACTIVE');
    expect(startRes?.message?.content).toContain('ask_user');

    const blockedWrite = emit('tool_call', { toolName: 'workbench_write_staging' });
    expect(blockedWrite).toEqual(
      expect.objectContaining({
        block: true,
      }),
    );

    const allowedRead = emit('tool_call', { toolName: 'workbench_inspect' });
    expect(allowedRead).toBeUndefined();

    // Revise decision keeps planning phase locked
    emit('tool_result', {
      toolName: 'present_plan',
      isError: false,
      details: { status: 'revise', note: '补充筛选栏' },
    });
    expect(emit('tool_call', { toolName: 'workbench_write_staging' })?.block).toBe(true);
    expect(appendEntry).not.toHaveBeenCalled();

    // Approved decision unlocks full execution tools and persists state
    emit('tool_result', {
      toolName: 'present_plan',
      isError: false,
      details: { status: 'approved' },
    });
    expect(setActiveTools).toHaveBeenLastCalledWith(getWorkbenchExecutionToolNames(ALL_TOOLS));
    expect(appendEntry).toHaveBeenCalledWith(
      WORKBENCH_PLAN_STATE_ENTRY_TYPE,
      expect.objectContaining({
        phase: 'executing',
        mode: 'plan',
      }),
    );

    expect(emit('tool_call', { toolName: 'workbench_write_staging' })).toBeUndefined();

    // Context handler prunes planning instruction custom messages once executing
    const pruned = emit('context', {
      messages: [
        { role: 'user', content: 'build app' },
        { role: 'custom', customType: WORKBENCH_PLAN_CONTEXT_CUSTOM_TYPE, content: 'stale' },
        { role: 'assistant', content: 'ok' },
      ],
    });
    expect(pruned?.messages).toHaveLength(2);
    expect(
      pruned?.messages.some(
        (m: any) => m?.customType === WORKBENCH_PLAN_CONTEXT_CUSTOM_TYPE,
      ),
    ).toBe(false);
  });
});

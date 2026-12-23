import { describe, expect, it, vi } from 'vitest';
import { buildPersonalAgentTools } from './personal-tools.mts';

describe('buildPersonalAgentTools', () => {
  it('exposes complete cross-workspace personal tools and gates write/external actions through approval', async () => {
    const invokePersonal = vi.fn(async (action: string, args: Record<string, unknown>) => ({
      ok: true,
      action,
      args,
    }));
    const approve = vi.fn(async () => ({ approved: true }));

    const tools = buildPersonalAgentTools(invokePersonal, { approve });
    const names = tools.map((t) => t.name);

    expect(names).toEqual(
      expect.arrayContaining([
        'personal_home_briefing',
        'personal_resolve_home_signal',
        'personal_list_workbenches',
        'personal_query_workbench',
        'personal_consult_workbench',
        'personal_open_workbench',
        'personal_list_workmate_rooms',
        'personal_read_workmate_room',
        'personal_send_workmate_message',
        'personal_decide_workmate_receipt',
        'personal_list_meetings',
        'personal_read_meeting',
        'personal_list_automations',
        'personal_create_automation',
        'personal_update_automation',
        'personal_delete_automation',
        'personal_get_proactive_policy',
        'personal_update_proactive_policy',
        'personal_recall_history',
      ]),
    );

    // Read-only query runs with ZERO approval gate
    const queryTool = tools.find((t) => t.name === 'personal_query_workbench')!;
    await queryTool.execute(
      'tc-1',
      { app_id: 'wb-1', mode: 'query_collection', collection: 'orders' },
      undefined,
      undefined,
      {} as never,
    );
    expect(approve).not.toHaveBeenCalled();
    expect(invokePersonal).toHaveBeenCalledWith(
      'workbench.query',
      { app_id: 'wb-1', mode: 'query_collection', collection: 'orders' },
      undefined,
    );

    // Sending external Workmate message requires explicit approval
    const sendTool = tools.find((t) => t.name === 'personal_send_workmate_message')!;
    await sendTool.execute(
      'tc-2',
      { room_id: 'room-1', body: '请核对 MO-26042 交期' },
      undefined,
      undefined,
      {} as never,
    );
    expect(approve).toHaveBeenCalledTimes(1);
    expect(approve).toHaveBeenCalledWith(
      expect.objectContaining({
        capability: 'personal_agent',
        method: 'workmate.send_message',
        risk: 'write',
      }),
    );
    expect(invokePersonal).toHaveBeenCalledWith(
      'workmate.send_message',
      { room_id: 'room-1', body: '请核对 MO-26042 交期' },
      undefined,
    );

    // Underwater history recall is read-only (zero approval gate)
    const recallTool = tools.find((t) => t.name === 'personal_recall_history')!;
    await recallTool.execute('tc-3', { query: 'MO-26042 交期', limit: 3 }, undefined, undefined, {} as never);
    expect(approve).toHaveBeenCalledTimes(1);
    expect(invokePersonal).toHaveBeenCalledWith(
      'history.recall',
      { query: 'MO-26042 交期', limit: 3 },
      undefined,
    );

    // Consulting a workbench copilot runs headlessly without approval gate
    const consultTool = tools.find((t) => t.name === 'personal_consult_workbench')!;
    await consultTool.execute(
      'tc-4',
      { app_id: 'wb-1', question: '统计本月各车间逾期订单数 Top 5' },
      undefined,
      undefined,
      {} as never,
    );
    expect(approve).toHaveBeenCalledTimes(1);
    expect(invokePersonal).toHaveBeenCalledWith(
      'workbench.consult',
      { app_id: 'wb-1', question: '统计本月各车间逾期订单数 Top 5' },
      undefined,
    );

    // Foreground handoff passes handoff_prompt cleanly
    const openTool = tools.find((t) => t.name === 'personal_open_workbench')!;
    await openTool.execute(
      'tc-5',
      { app_id: 'wb-1', handoff_prompt: '筛选出逾期订单并打开变更草稿' },
      undefined,
      undefined,
      {} as never,
    );
    expect(invokePersonal).toHaveBeenCalledWith(
      'workbench.open',
      { app_id: 'wb-1', handoff_prompt: '筛选出逾期订单并打开变更草稿' },
      undefined,
    );
  });
});

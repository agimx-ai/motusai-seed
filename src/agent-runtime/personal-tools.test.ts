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
        'workbench_build_delegate',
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

    // Building or modifying a workbench directly from Home routes via workbench.build_delegate
    const buildTool = tools.find((t) => t.name === 'workbench_build_delegate')!;
    await buildTool.execute(
      'tc-6',
      {
        mode: 'create',
        name: 'AFU 发货速览',
        prompt: '基于 AFU OEM 发货字段构建看板并绑定代劳剧本',
        playbook_ids: ['pb-afu-1'],
        open_ui: false,
      },
      undefined,
      undefined,
      {} as never,
    );
    expect(invokePersonal).toHaveBeenCalledWith(
      'workbench.build_delegate',
      {
        mode: 'create',
        name: 'AFU 发货速览',
        prompt: '基于 AFU OEM 发货字段构建看板并绑定代劳剧本',
        playbook_ids: ['pb-afu-1'],
        open_ui: false,
      },
      undefined,
    );
  });

  it('caps parallel personal_consult_workbench invocations per run to prevent token and CPU storms', async () => {
    const invokePersonal = vi.fn(async (_action: string, args: Record<string, unknown>) => ({
      app_id: args.app_id,
      answer: `ok:${String(args.app_id)}`,
    }));
    const tools = buildPersonalAgentTools(invokePersonal);
    const consultTool = tools.find((t) => t.name === 'personal_consult_workbench')!;

    const results = await Promise.all(
      ['wb-1', 'wb-2', 'wb-3', 'wb-4', 'wb-5', 'wb-6'].map((appId, idx) =>
        consultTool.execute(
          `tc-cap-${idx}`,
          { app_id: appId, question: '检查红点待办' },
          undefined,
          undefined,
          {} as never,
        ),
      ),
    );

    expect(invokePersonal).toHaveBeenCalledTimes(4);
    expect((results[3]?.details as { answer?: string }).answer).toBe('ok:wb-4');
    expect(results[4]?.details).toMatchObject({
      app_id: 'wb-5',
      skipped: true,
      reason: 'consult_limit_reached',
      limit: 4,
    });
    expect(results[5]?.details).toMatchObject({
      app_id: 'wb-6',
      skipped: true,
      reason: 'consult_limit_reached',
      limit: 4,
    });
  });

  it('caps personal_query_workbench invocations per run so agents cannot bypass consult budgets with unbounded queries', async () => {
    const invokePersonal = vi.fn(async (_action: string, args: Record<string, unknown>) => ({
      ok: true,
      app_id: args.app_id,
    }));
    const tools = buildPersonalAgentTools(invokePersonal, { maxQueriesPerRun: 3 });
    const queryTool = tools.find((t) => t.name === 'personal_query_workbench')!;

    const results = [];
    for (let i = 1; i <= 5; i++) {
      results.push(
        await queryTool.execute(
          `tc-q-${i}`,
          { app_id: `wb-${i}`, mode: 'inspect' },
          undefined,
          undefined,
          {} as never,
        ),
      );
    }

    expect(invokePersonal).toHaveBeenCalledTimes(3);
    expect(results[3]?.details).toMatchObject({
      app_id: 'wb-4',
      skipped: true,
      reason: 'query_limit_reached',
      limit: 3,
    });
    expect(results[4]?.details).toMatchObject({
      app_id: 'wb-5',
      skipped: true,
      reason: 'query_limit_reached',
      limit: 3,
    });
  });
});

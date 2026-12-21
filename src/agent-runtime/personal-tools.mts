import { defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { CapabilityApprovalInput } from './capability-approval.mts';

export type PersonalHostAction =
  | 'home.briefing'
  | 'workbench.list'
  | 'workbench.query'
  | 'workbench.open'
  | 'workmate.rooms'
  | 'workmate.room_detail'
  | 'workmate.send_message'
  | 'workmate.decide_receipt'
  | 'meeting.list'
  | 'meeting.read'
  | 'automation.list'
  | 'automation.create'
  | 'automation.update'
  | 'automation.delete';

export type PersonalHostInvoker = (
  action: PersonalHostAction,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<unknown>;

export type PersonalToolsOptions = {
  authId?: string;
  approve?: (req: CapabilityApprovalInput) => Promise<unknown>;
};

const MAX_OUTPUT_CHARS = 24_000;

function formatJsonResult(value: unknown) {
  const raw = JSON.stringify(value, null, 2) ?? 'null';
  const text = raw.length <= MAX_OUTPUT_CHARS ? raw : `${raw.slice(0, MAX_OUTPUT_CHARS)}\n...[truncated]`;
  return {
    content: [{ type: 'text' as const, text }],
    details: value,
  };
}

export function buildPersonalAgentTools(
  invokePersonal: PersonalHostInvoker,
  options: PersonalToolsOptions = {},
): ToolDefinition[] {
  const requireApproval = async (
    method: string,
    methodLabel: string,
    risk: 'write' | 'control',
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ) => {
    if (!options.approve) return;
    await options.approve({
      authorizationId: options.authId ?? 'personal-agent',
      capability: 'personal_agent',
      capabilityVersion: 1,
      capabilityLabel: '个人助理小黑',
      method,
      methodLabel,
      risk,
      arguments: args,
      ...(signal ? { signal } : {}),
    });
  };

  return [
    defineTool({
      name: 'personal_home_briefing',
      label: '读取今日简报',
      description:
        '获取「今日」总览的最新实时数据，包括用户组织岗位身份、待确认工作搭子回执、跨工作台硬碰撞、工作台异常信号、定时巡检简报与面聊待办。',
      parameters: Type.Object({}, { additionalProperties: false }),
      execute: async (_id, _params, signal) => {
        const res = await invokePersonal('home.briefing', {}, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_list_workbenches',
      label: '列出全部工作台',
      description:
        '列出用户当前可用的全部工作台（含 appId、名称、简介、绑定的云端工作台 ID、数据集与当前工作搭子状态），用于跨工作台路由查询或跳转。',
      parameters: Type.Object({}, { additionalProperties: false }),
      execute: async (_id, _params, signal) => {
        const res = await invokePersonal('workbench.list', {}, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_query_workbench',
      label: '跨工作台查询数据或云函数',
      description:
        '对指定工作台执行只读探查或实时数据查询：mode="inspect" 查看该工作台的集合/数据集/云函数清单；mode="query_collection" 查询业务表记录；mode="query_dataset" 查询绑定的企业只读数据集；mode="invoke_function" 调用只读云函数端点。',
      parameters: Type.Object({
        app_id: Type.String({ description: '目标工作台的 appId（可先调用 personal_list_workbenches 获取）。' }),
        mode: Type.Union([
          Type.Literal('inspect'),
          Type.Literal('query_collection'),
          Type.Literal('query_dataset'),
          Type.Literal('invoke_function'),
        ]),
        collection: Type.Optional(Type.String({ description: 'mode=query_collection 时的业务表 key。' })),
        dataset_id: Type.Optional(Type.String({ description: 'mode=query_dataset 时的企业数据集 ID。' })),
        search: Type.Optional(Type.String({ description: '可选关键词搜索。' })),
        filters: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown()))),
        page: Type.Optional(Type.Number()),
        page_size: Type.Optional(Type.Number()),
        function_key: Type.Optional(Type.String({ description: 'mode=invoke_function 时的云函数 key。' })),
        function_action: Type.Optional(Type.String({ description: '可选云函数端点 action 名称。' })),
        function_input: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('workbench.query', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_open_workbench',
      label: '打开指定工作台',
      description: '在 Seed 客户端中直接切换到指定工作台页面，方便用户查看或处理具体业务。',
      parameters: Type.Object({
        app_id: Type.String({ description: '要打开的工作台 appId。' }),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('workbench.open', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_list_workmate_rooms',
      label: '查看工作搭子群聊与待确认回执',
      description: '列出用户参与的工作搭子会话列表（含房间 ID、名称、参与者、接入的工作台与未读数）以及待确认回执列表。',
      parameters: Type.Object({
        q: Type.Optional(Type.String({ description: '可选群名或关键词筛选。' })),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('workmate.rooms', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_read_workmate_room',
      label: '读取工作搭子会话消息',
      description: '读取指定工作搭子群聊的最近消息、成员、已接入工作台与回执状态。',
      parameters: Type.Object({
        room_id: Type.String({ description: '工作搭子会话 room_id。' }),
        limit: Type.Optional(Type.Number({ description: '返回最近消息条数，默认 20。' })),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('workmate.room_detail', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_send_workmate_message',
      label: '发送工作搭子协同消息',
      description:
        '以当前用户身份向指定工作搭子群聊发送协同消息，可选 @ 提及群内工作台自动触发其 7x24 业务智能体响应。发送前会触发确认授权。',
      parameters: Type.Object({
        room_id: Type.String({ description: '目标工作搭子会话 room_id。' }),
        body: Type.String({ description: '要发送的消息正文。' }),
        mention_workbench_id: Type.Optional(
          Type.String({ description: '可选：同时 @ 提及群内某个已接入的工作台 workbench_id。' }),
        ),
        mention_workbench_title: Type.Optional(Type.String({ description: '被 @ 工作台的显示名称。' })),
      }),
      execute: async (_id, params, signal) => {
        const args = params as Record<string, unknown>;
        await requireApproval('workmate.send_message', '向工作搭子群聊发送消息', 'write', args, signal);
        const res = await invokePersonal('workmate.send_message', args, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_decide_workmate_receipt',
      label: '处理工作搭子回执',
      description: '对指定的待确认工作搭子回执执行确认（accepted）、暂缓（deferred）或拒绝（rejected）。执行前会触发确认授权。',
      parameters: Type.Object({
        receipt_id: Type.String({ description: '回执 ID。' }),
        status: Type.Union([Type.Literal('accepted'), Type.Literal('deferred'), Type.Literal('rejected')]),
        note: Type.Optional(Type.String({ description: '可选审批备注。' })),
      }),
      execute: async (_id, params, signal) => {
        const args = params as Record<string, unknown>;
        await requireApproval('workmate.decide_receipt', '确认/处理工作搭子回执', 'write', args, signal);
        const res = await invokePersonal('workmate.decide_receipt', args, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_list_meetings',
      label: '查看最近面聊记录',
      description: '列出最近的面聊录音与纪要摘要（含会议 ID、标题、时间、状态、是否已生成纪要）。',
      parameters: Type.Object({
        limit: Type.Optional(Type.Number({ description: '返回条数，默认 10。' })),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('meeting.list', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_read_meeting',
      label: '读取面聊纪要与逐字稿',
      description: '读取指定面聊的完整总结、行动项待办与关键发言记录。',
      parameters: Type.Object({
        meeting_id: Type.String({ description: '面聊记录 ID。' }),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('meeting.read', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_list_automations',
      label: '查看个人定时任务',
      description: '列出当前已配置的全部个人定时巡检、一次性提醒与心跳任务（含下次触发时间与上次执行结果）。',
      parameters: Type.Object({}, { additionalProperties: false }),
      execute: async (_id, _params, signal) => {
        const res = await invokePersonal('automation.list', {}, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_create_automation',
      label: '创建个人定时任务或提醒',
      description:
        '为用户创建一个持久化定时任务（周期 cron、一次性提醒 once、或低功耗主动心跳巡检 heartbeat）。创建相对时间任务前必须先调用 get_current_time 获取准确当前时间。',
      parameters: Type.Object({
        title: Type.String({ description: '简短清晰的任务标题（如「每周五交期延期巡检」）。' }),
        prompt: Type.String({ description: '到点触发时交给小黑执行的完整指令。' }),
        kind: Type.Union([Type.Literal('cron'), Type.Literal('once'), Type.Literal('heartbeat')]),
        cron_expr: Type.Optional(
          Type.String({ description: 'kind=cron/heartbeat 时的标准 5 段 Cron 表达式（如 "0 16 * * 5"）。' }),
        ),
        run_at: Type.Optional(
          Type.String({ description: 'kind=once 时的 ISO 8601 执行时间（含时区偏移，如 "2026-12-20T09:00:00+08:00"）。' }),
        ),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('automation.create', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_update_automation',
      label: '更新或启停定时任务',
      description: '修改定时任务的标题、指令、触发时间或启用/暂停状态。',
      parameters: Type.Object({
        task_id: Type.String({ description: '定时任务 ID。' }),
        title: Type.Optional(Type.String()),
        prompt: Type.Optional(Type.String()),
        cron_expr: Type.Optional(Type.String()),
        run_at: Type.Optional(Type.String()),
        enabled: Type.Optional(Type.Boolean()),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('automation.update', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_delete_automation',
      label: '删除个人定时任务',
      description: '永久删除指定的个人定时任务。',
      parameters: Type.Object({
        task_id: Type.String({ description: '要删除的定时任务 ID。' }),
      }),
      execute: async (_id, params, signal) => {
        const args = params as Record<string, unknown>;
        await requireApproval('automation.delete', '删除个人定时任务', 'write', args, signal);
        const res = await invokePersonal('automation.delete', args, signal);
        return formatJsonResult(res);
      },
    }),
  ];
}

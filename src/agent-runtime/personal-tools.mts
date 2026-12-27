import { defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { CapabilityApprovalInput } from './capability-approval.mts';

export type PersonalHostAction =
  | 'home.briefing'
  | 'home.resolve_signal'
  | 'workbench.list'
  | 'workbench.query'
  | 'workbench.consult'
  | 'workbench.open'
  | 'workbench.build_delegate'
  | 'browser_work.open'
  | 'workmate.rooms'
  | 'workmate.room_detail'
  | 'workmate.send_message'
  | 'workmate.decide_receipt'
  | 'meeting.list'
  | 'meeting.read'
  | 'automation.list'
  | 'automation.create'
  | 'automation.update'
  | 'automation.delete'
  | 'proactive.get_policy'
  | 'proactive.update_policy'
  | 'history.recall';

export type PersonalHostInvoker = (
  action: PersonalHostAction,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<unknown>;

export type PersonalToolsOptions = {
  authId?: string;
  approve?: (req: CapabilityApprovalInput) => Promise<unknown>;
  maxConsultsPerRun?: number;
  maxQueriesPerRun?: number;
};

const MAX_OUTPUT_CHARS = 24_000;
const DEFAULT_MAX_CONSULTS_PER_RUN = 4;
const DEFAULT_MAX_QUERIES_PER_RUN = 8;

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
  const maxConsultsPerRun = Math.max(1, Math.floor(options.maxConsultsPerRun ?? DEFAULT_MAX_CONSULTS_PER_RUN));
  const maxQueriesPerRun = Math.max(1, Math.floor(options.maxQueriesPerRun ?? DEFAULT_MAX_QUERIES_PER_RUN));
  let consultsDispatched = 0;
  let queriesDispatched = 0;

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
        '列出用户当前可用的全部工作台（含 app_id、名称、简介、绑定的云端工作台 ID、侧边栏红点/未读角标 badge 数量与级别，以及 badged_app_ids 快捷列表），用于跨工作台路由查询或筛选带角标的重点工作台。',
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
        '对指定工作台执行只读探查或实时数据查询：mode="inspect" 查看该工作台的集合/数据集/云函数清单；mode="query_collection" 查询业务表记录；mode="query_dataset" 查询绑定的企业只读数据集；mode="invoke_function" 调用只读云函数端点。单轮最多调用 8 次，拿到核心数据即可收口汇报，不要无休止逐表翻查。',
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
        if (queriesDispatched >= maxQueriesPerRun) {
          return formatJsonResult({
            app_id: params.app_id,
            skipped: true,
            reason: 'query_limit_reached',
            limit: maxQueriesPerRun,
            message: `已达到单轮最多直接探查/查询工作台数据 ${maxQueriesPerRun} 次的上限。请立即基于已查到的核心事实向用户汇总汇报，不要继续追加查询，可在结尾询问用户是否需要展开查看其余明细。`,
          });
        }
        queriesDispatched += 1;
        const res = await invokePersonal('workbench.query', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_consult_workbench',
      label: '委派工作台业务助手深入分析',
      description:
        '在后台静默委派指定工作台的专属业务助手（workbench-copilot）执行领域深度分析、复杂多表 SQL 聚合/统计口径计算、只读云函数调研或报表导出，无需切换用户当前屏幕，也完全兼容定时巡检。单轮对话最多委派 4 个工作台：请优先只针对带红点角标（badge 非空）或与用户问题最直接相关的 1–4 个工作台委派，避免无差别全量扫描所有工作台。',
      parameters: Type.Object({
        app_id: Type.String({ description: '目标工作台的 appId（可先调用 personal_list_workbenches 获取）。' }),
        question: Type.String({
          minLength: 2,
          maxLength: 2000,
          description: '交给该工作台业务助手的具体业务问题、口径要求或分析目标。',
        }),
      }),
      execute: async (_id, params, signal) => {
        if (consultsDispatched >= maxConsultsPerRun) {
          return formatJsonResult({
            app_id: params.app_id,
            skipped: true,
            reason: 'consult_limit_reached',
            limit: maxConsultsPerRun,
            message: `已达到单轮最多深入委派 ${maxConsultsPerRun} 个工作台业务助手的上限。请直接基于已获取的重点结论向用户汇报，不要改用 personal_query_workbench 继续遍历其余工作台，并在结尾询问是否需要继续展开其余工作台。`,
          });
        }
        consultsDispatched += 1;
        const res = await invokePersonal('workbench.consult', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_open_workbench',
      label: '打开指定工作台并可交棒给前台业务助手',
      description:
        '在 Seed 客户端中切换到指定工作台页面。当任务需要操作前端界面状态（例如切换页面筛选器、填充草稿表单待用户核对、打开弹窗交互）时，传入 handoff_prompt 自动展开该工作台前台业务助手并无缝交棒执行。',
      parameters: Type.Object({
        app_id: Type.String({ description: '要打开的工作台 appId。' }),
        handoff_prompt: Type.Optional(
          Type.String({
            maxLength: 1000,
            description: '可选：打开该工作台后自动交棒给前台业务助手执行的页面交互指令。',
          }),
        ),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('workbench.open', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'workbench_build_delegate',
      label: '委派工作台构建器新建或改建工作台',
      description:
        '直接从首页路由至工作台构建器（workbench-build）：支持新建微应用工作台（mode="create"）或对已有工作台进行功能升级/改建（mode="edit"）。会自动初始化目标工作台并立即启动真实的构建会话（可附带数据字段说明、绑定企业数据集或代劳剧本 ID）。当用户的核心需求只是建/改工作台时可设 open_ui=true 直接跳转实时构建画布；若本轮同时还要创建提醒或执行多任务编排，可设 open_ui=false 在后台启动构建以免打断首页收口。',
      parameters: Type.Object({
        mode: Type.Union([Type.Literal('create'), Type.Literal('edit')], {
          description: 'create 表示新建工作台，edit 表示改建/升级已有工作台。',
        }),
        prompt: Type.String({
          minLength: 4,
          maxLength: 6000,
          description:
            '交给工作台构建助手的详细需求规格（包括已核实的字段名、图表/表格交互要求、是否需建 Edge 托管表及要绑定的代劳剧本）。',
        }),
        app_id: Type.Optional(
          Type.String({
            description:
              'mode="edit" 时必填（目标工作台 app_id）；mode="create" 时可选自定义小写短横线 ID（如 afu-shipment-overview），留空自动生成。',
          }),
        ),
        name: Type.Optional(
          Type.String({
            maxLength: 80,
            description: 'mode="create" 时的新工作台中文或英文名称（如「AFU 发货速览」）。',
          }),
        ),
        description: Type.Optional(
          Type.String({
            maxLength: 400,
            description: '可选：新工作台用途简介。',
          }),
        ),
        icon: Type.Optional(
          Type.String({
            maxLength: 48,
            description: '可选：Lucide kebab-case 图标名（如 package、bar-chart-3、clipboard-list）。',
          }),
        ),
        datasets: Type.Optional(
          Type.Array(Type.String(), {
            maxItems: 16,
            description: '可选：预绑定的企业只读数据集 ID 列表。',
          }),
        ),
        playbook_ids: Type.Optional(
          Type.Array(Type.String(), {
            maxItems: 4,
            description: '可选：要交给构建助手固化联动的本机代劳剧本 ID 列表（来自 browser_list_playbooks / browser_save_playbook）。',
          }),
        ),
        open_ui: Type.Optional(
          Type.Boolean({
            description:
              '是否在客户端中立即切换到该工作台构建视图观看实时构建（单一建台指令建议 true；多任务编排建议 false 保持首页完成收口）。默认 false。',
          }),
        ),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('workbench.build_delegate', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_open_browser_work',
      label: '打开「代劳」内置浏览器页面',
      description:
        '当用户想直观查看网页代劳过程、或后台网页任务需要用户手动扫码登录/完成验证时，切换到「代劳」页面并可指定聚焦的标签页或打开网址。',
      parameters: Type.Object({
        tab_id: Type.Optional(Type.String({ description: '可选：要切换聚焦的代劳标签页 tab_id。' })),
        url: Type.Optional(Type.String({ maxLength: 2000, description: '可选：顺手打开的网页地址。' })),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('browser_work.open', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_resolve_home_signal',
      label: '销项归档首页待办或提醒卡片',
      description:
        '当用户通过首页卡片交代小黑处理某项待办（如面聊待办已转化为定时提醒或已发搭子群讨论、巡检卡片已处置完毕）后，调用此工具自动将该首页卡片标为已完成或已阅并刷新今日简报。',
      parameters: Type.Object({
        signal_id: Type.String({ description: '首页卡片的 signal_id（来自 personal_home_briefing 或卡片上下文）。' }),
        source_kind: Type.Union([
          Type.Literal('meeting'),
          Type.Literal('automation'),
          Type.Literal('local'),
          Type.Literal('provider'),
        ]),
        resolution: Type.Union([Type.Literal('completed'), Type.Literal('dismissed')]),
        provider_plugin_id: Type.Optional(Type.String({ description: 'source_kind=provider 时对应的插件 ID。' })),
        label: Type.Optional(Type.String({ description: '事项简短标题，用于行为偏好记录。' })),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('home.resolve_signal', params as Record<string, unknown>, signal);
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
        '为用户创建一个持久化定时任务（周期 cron、一次性提醒 once、或低功耗主动心跳巡检 heartbeat）。支持两种执行模式：① 传入 prompt 进行 AI 巡检/提醒；② 传入 playbook_id（可来自 browser_list_playbooks 的个人剧本或 workbench:<slug> 随包剧本）启动真正的「0 Token 后台静默代劳剧本巡检」，可选同时指定 target_workbench_id + target_collection 自动将抓取结果写入工作台 Edge 数据表、点亮工作台红点并在首页输出简报。创建相对时间任务前必须先调用 get_current_time 获取准确当前时间。',
      parameters: Type.Object({
        title: Type.String({ description: '简短清晰的任务标题（如「工作日 AFU 发货巡检」）。' }),
        prompt: Type.Optional(
          Type.String({ description: '到点触发时交给小黑执行的指令；若传入 playbook_id 则可省略或仅作补充说明。' }),
        ),
        kind: Type.Union([Type.Literal('cron'), Type.Literal('once'), Type.Literal('heartbeat')]),
        cron_expr: Type.Optional(
          Type.String({ description: 'kind=cron/heartbeat 时的标准 5 段 Cron 表达式（如 "0 9 * * 1-5"）。' }),
        ),
        run_at: Type.Optional(
          Type.String({ description: 'kind=once 时的 ISO 8601 执行时间（含时区偏移，如 "2026-12-20T09:00:00+08:00"）。' }),
        ),
        playbook_id: Type.Optional(
          Type.String({
            description:
              '可选：绑定代劳剧本 ID（个人剧本 pb_xxx 或工作台随包剧本 workbench:<slug>）启用后台静默 0 Token 确定性巡检。',
          }),
        ),
        playbook_name: Type.Optional(Type.String({ description: '可选：代劳剧本可读名称。' })),
        playbook_params: Type.Optional(
          Type.Record(Type.String(), Type.Unknown(), { description: '可选：运行代劳剧本时注入的输入参数键值。' }),
        ),
        target_workbench_id: Type.Optional(
          Type.String({ description: '可选：抓数后同步写入的目标工作台 app_id（同时支持自动点亮该工作台侧边栏红点）。' }),
        ),
        target_workbench_name: Type.Optional(Type.String({ description: '可选：目标工作台名称。' })),
        target_collection: Type.Optional(
          Type.String({ description: '可选：目标工作台内要写入的 Edge 集合名（需同时传 target_workbench_id）。' }),
        ),
        column_map: Type.Optional(
          Type.Record(Type.String(), Type.String(), {
            description: '可选：把抓取表格的中文列名映射为 Edge 集合英文字段名（如 {"订单号":"order_no"}）。',
          }),
        ),
        upsert_on: Type.Optional(
          Type.Array(Type.String(), { description: '可选：Edge 写入去重主键列名数组（如 ["order_no"]）。' }),
        ),
        notify_workbench_badge: Type.Optional(
          Type.Boolean({ description: '可选：数据更新或异常时是否点亮目标工作台侧边栏红点（默认 true）。' }),
        ),
        report_mode: Type.Optional(
          Type.Union([Type.Literal('always'), Type.Literal('on_change')], {
            description: '可选：首页简报策略，on_change 仅数据变化或异常时提醒（默认），always 每次均汇报。',
          }),
        ),
        alert_keywords: Type.Optional(
          Type.Array(Type.String(), { description: '可选：异常关键词列表，命中时立即升级为高优先告警并点亮红点。' }),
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
      description: '修改定时任务的标题、指令、触发时间、代劳剧本巡检配置或启用/暂停状态。',
      parameters: Type.Object({
        task_id: Type.String({ description: '定时任务 ID。' }),
        title: Type.Optional(Type.String()),
        prompt: Type.Optional(Type.String()),
        cron_expr: Type.Optional(Type.String()),
        run_at: Type.Optional(Type.String()),
        enabled: Type.Optional(Type.Boolean()),
        playbook_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
        playbook_name: Type.Optional(Type.String()),
        playbook_params: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
        target_workbench_id: Type.Optional(Type.String()),
        target_workbench_name: Type.Optional(Type.String()),
        target_collection: Type.Optional(Type.String()),
        column_map: Type.Optional(Type.Record(Type.String(), Type.String())),
        upsert_on: Type.Optional(Type.Array(Type.String())),
        notify_workbench_badge: Type.Optional(Type.Boolean()),
        report_mode: Type.Optional(Type.Union([Type.Literal('always'), Type.Literal('on_change')])),
        alert_keywords: Type.Optional(Type.Array(Type.String())),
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

    defineTool({
      name: 'personal_get_proactive_policy',
      label: '查看陪伴节奏与外发推送配置',
      description:
        '查看当前个人助理的主动陪伴节奏设置（工作日早报开关与时间、免打扰时段、同类巡检防打扰冷却、每日推送上限）以及当前客户端已发现的外部推送通道列表（例如企业微信/微信通知目标）。',
      parameters: Type.Object({}, { additionalProperties: false }),
      execute: async (_id, _params, signal) => {
        const res = await invokePersonal('proactive.get_policy', {}, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_update_proactive_policy',
      label: '调整陪伴节奏与外发推送偏好',
      description:
        '按用户明确要求更新主动陪伴节奏：开关或调整每日早报时间、设置免打扰时段、配置同类提醒冷却分钟数/每日推送上限、或绑定/取消已发现的外部推送通道 target_key（可先用 personal_get_proactive_policy 查看可用 target_key）。',
      parameters: Type.Object({
        quiet_hours_enabled: Type.Optional(Type.Boolean({ description: '是否启用免打扰时段。' })),
        quiet_hours_start: Type.Optional(Type.String({ description: '免打扰开始时间（24 小时制 HH:MM，如 "22:30"）。' })),
        quiet_hours_end: Type.Optional(Type.String({ description: '免打扰结束时间（24 小时制 HH:MM，如 "08:00"）。' })),
        urgent_breaks_quiet_hours: Type.Optional(Type.Boolean({ description: '紧急（urgent）事项是否允许突破免打扰。' })),
        cooldown_minutes: Type.Optional(Type.Number({ description: '同类巡检无变化时的静默冷却分钟数（0-1440）。' })),
        daily_push_cap: Type.Optional(Type.Number({ description: '每日主动外部推送条数上限（1-50）。' })),
        morning_briefing_enabled: Type.Optional(Type.Boolean({ description: '是否开启每日早报。' })),
        morning_briefing_time: Type.Optional(Type.String({ description: '早报触发时间（24 小时制 HH:MM，如 "08:30"）。' })),
        morning_briefing_weekdays_only: Type.Optional(Type.Boolean({ description: '是否仅工作日触发早报。' })),
        push_enabled_targets: Type.Optional(
          Type.Array(Type.String(), { description: '要启用的外部推送目标 target_key 列表。' }),
        ),
        push_min_severity: Type.Optional(
          Type.Union([Type.Literal('urgent'), Type.Literal('high'), Type.Literal('normal')]),
        ),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('proactive.update_policy', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),

    defineTool({
      name: 'personal_recall_history',
      label: '回溯过往对话与巡检记录',
      description:
        '在水下历史记录中检索当前用户之前与小黑的对话、分析数据与定时巡检结论。当用户提及“刚才那个”、“之前查的”、“上周聊过的”等上下文或需要核对过往详细单号/数字时调用；不传 query 则返回最近几次对话摘要。',
      parameters: Type.Object({
        query: Type.Optional(
          Type.String({
            maxLength: 200,
            description: '可选搜索关键词（支持中文多词，如“交期 逾期 客户”）；留空返回最近对话记录。',
          }),
        ),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 10, description: '返回最多条数，默认 5。' })),
      }),
      execute: async (_id, params, signal) => {
        const res = await invokePersonal('history.recall', params as Record<string, unknown>, signal);
        return formatJsonResult(res);
      },
    }),
  ];
}

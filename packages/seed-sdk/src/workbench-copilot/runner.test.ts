import { describe, expect, it, vi } from 'vitest';
import type { WorkbenchCopilotHostAdapter, WorkbenchCopilotLlmCaller } from './contracts.js';
import { createWorkbenchCopilotLlmCaller } from './llm.js';
import { formatWorkbenchCopilotSharedContext } from './prompt.js';
import { runWorkbenchCopilotTurn } from './runner.js';

function createMockAdapter(): WorkbenchCopilotHostAdapter {
  return {
    getContext: async () => ({
      workbenchId: 'wb-1',
      workbenchName: '生产交期风险追踪',
      description: '追踪华南工厂生产订单交期与延期风险',
      mode: 'workmate_org',
      caller: { name: 'Yeuolir', orgName: 'Agimx' },
      collections: [
        {
          key: 'production_orders',
          name: '生产订单',
          fields: [
            { name: 'order_no', type: 'string', label: '订单号' },
            { name: 'planned_delivery_date', type: 'date', label: '计划交期' },
            {
              name: 'status',
              type: 'enum',
              label: '状态',
              enumValues: ['生产中', '待发货', '已延期', '已完成'],
            },
          ],
        },
      ],
      copilotPersona: {
        name: '交期风控官',
        badge: '生管专属',
        instructions: '发现延期风险时，必须优先建议加急排产或调整交期。',
      },
      functions: [
        {
          slug: 'wb_1.erp_sync',
          name: 'ERP 排产联动',
          description: '向 ERP 同步订单加急或拉取物料齐套率',
          actions: [
            {
              name: 'check_material_readiness',
              description: '查询指定订单的物料齐套率（只读）',
              inputSchema: { type: 'object', properties: { order_no: { type: 'string' } } },
            },
            {
              name: 'expedite_order',
              description: '向 ERP 提交加急排产指令（写操作，需审批回执）',
              inputSchema: { type: 'object', properties: { order_no: { type: 'string' }, reason: { type: 'string' } } },
            },
          ],
        },
      ],
    }),
    queryCollection: vi.fn(async () => ({
      collection: 'production_orders',
      rows: [
        {
          id: 'row-2',
          order_no: 'MO-26042',
          planned_delivery_date: '2026-12-20',
          status: '已延期',
        },
      ],
      total: 1,
      page: 1,
      pageSize: 50,
      hasMore: false,
    })),
    prepareMutationProposal: vi.fn(async (input) => {
      if (input.operation === 'function_call') {
        return {
          operation: 'function_call',
          collection: input.functionSlug ?? 'function',
          functionSlug: input.functionSlug ?? null,
          functionAction: input.functionAction ?? null,
          functionInput: input.functionInput ?? null,
          summary: input.summary,
          changes: [
            {
              field: 'function',
              label: '执行函数',
              before: null,
              after: `${input.functionSlug}.${input.functionAction ?? 'default'}`,
            },
          ],
        };
      }
      return {
        operation: input.operation,
        collection: input.collection ?? 'production_orders',
        recordId: input.recordId ?? 'row-2',
        recordLabel: 'MO-26042',
        summary: input.summary,
        before: { planned_delivery_date: '2026-12-20' },
        after: { planned_delivery_date: '2026-12-24' },
        patch: input.patch ?? { planned_delivery_date: '2026-12-24' },
        changes: [
          {
            field: 'planned_delivery_date',
            label: '计划交期',
            before: '2026-12-20',
            after: '2026-12-24',
          },
        ],
      };
    }),
  };
}

describe('runWorkbenchCopilotTurn', () => {
  it('handles natural greeting without unnecessary tool calls', async () => {
    const adapter = createMockAdapter();
    const llmCaller: WorkbenchCopilotLlmCaller = vi.fn(async () => ({
      content: '你好！我是「生产交期风险追踪」业务助手，可以帮你实时查询订单进度、排查延期风险，也能在确认后调整计划交期。',
      toolCalls: [],
    }));

    const result = await runWorkbenchCopilotTurn({
      adapter,
      userMessage: '你好',
      llmCaller,
    });

    expect(result.kind).toBe('reply');
    expect(result.replyText).toContain('生产交期风险追踪');
    expect(result.toolCalls).toHaveLength(0);
    expect(adapter.queryCollection).not.toHaveBeenCalled();
  });

  it('executes multi-step read queries and grounds answer in real collection records', async () => {
    const adapter = createMockAdapter();
    let calls = 0;
    const llmCaller: WorkbenchCopilotLlmCaller = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return {
          content: '',
          toolCalls: [
            {
              id: 'call_1',
              name: 'query_collection_records',
              arguments: { collection: 'production_orders', search: 'MO-26042' },
            },
          ],
        };
      }
      return {
        content: '查询到订单 MO-26042 当前处于延期状态，原计划交期为 2026-12-20。',
        toolCalls: [],
      };
    });

    const result = await runWorkbenchCopilotTurn({
      adapter,
      userMessage: 'MO-26042 现在什么状态？',
      llmCaller,
    });

    expect(result.kind).toBe('reply');
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0]?.name).toBe('query_collection_records');
    expect(result.replyText).toContain('MO-26042');
  });

  it('produces a structured receipt_request with real before->after diff on mutations', async () => {
    const adapter = createMockAdapter();
    let calls = 0;
    const llmCaller: WorkbenchCopilotLlmCaller = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return {
          content: '',
          toolCalls: [
            {
              id: 'call_1',
              name: 'query_collection_records',
              arguments: { collection: 'production_orders', search: 'MO-26042' },
            },
          ],
        };
      }
      if (calls === 2) {
        return {
          content: '',
          toolCalls: [
            {
              id: 'call_2',
              name: 'propose_mutation_receipt',
              arguments: {
                operation: 'update',
                collection: 'production_orders',
                recordId: 'row-2',
                patch: { planned_delivery_date: '2026-12-24' },
                summary: '将 MO-26042 的计划交期调整为 2026-12-24',
              },
            },
          ],
        };
      }
      return {
        content: '已为您准备好回执：将 MO-26042 计划交期从 2026-12-20 调整为 2026-12-24，请点击确认执行。',
        toolCalls: [],
      };
    });

    const result = await runWorkbenchCopilotTurn({
      adapter,
      userMessage: '把 MO-26042 的计划交期改成 2026-12-24',
      llmCaller,
    });

    expect(result.kind).toBe('receipt_request');
    expect(result.mutationProposal?.recordId).toBe('row-2');
    expect(result.mutationProposal?.changes[0]).toMatchObject({
      field: 'planned_delivery_date',
      before: '2026-12-20',
      after: '2026-12-24',
    });
  });

  it('projects custom copilotPersona, field enumValues, and expanded cloud function actions into system prompt', async () => {
    const adapter = createMockAdapter();
    let capturedSystemPrompt = '';
    const llmCaller: WorkbenchCopilotLlmCaller = vi.fn(async ({ messages }) => {
      capturedSystemPrompt = messages[0]?.content ?? '';
      return {
        content: '我是交期风控官，随时为你服务。',
        toolCalls: [],
      };
    });

    await runWorkbenchCopilotTurn({
      adapter,
      userMessage: '介绍一下你的能力',
      llmCaller,
    });

    expect(capturedSystemPrompt).toContain('You are「交期风控官」');
    expect(capturedSystemPrompt).toContain('发现延期风险时，必须优先建议加急排产或调整交期。');
    expect(capturedSystemPrompt).toContain('enum:[生产中|待发货|已延期|已完成]');
    expect(capturedSystemPrompt).toContain('action `expedite_order`');
    expect(capturedSystemPrompt).toContain('"order_no"');
  });

  it('produces a structured receipt_request for mutating cloud function calls (operation=function_call)', async () => {
    const adapter = createMockAdapter();
    let calls = 0;
    const llmCaller: WorkbenchCopilotLlmCaller = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return {
          content: '',
          toolCalls: [
            {
              id: 'call_fn_1',
              name: 'propose_mutation_receipt',
              arguments: {
                operation: 'function_call',
                functionSlug: 'wb_1.erp_sync',
                functionAction: 'expedite_order',
                functionInput: { order_no: 'MO-26042', reason: '客户紧急催单' },
                summary: '向 ERP 提交 MO-26042 加急排产指令',
              },
            },
          ],
        };
      }
      return {
        content: '已为您准备好 ERP 加急排产回执，待工作台责任人确认后立即触发执行。',
        toolCalls: [],
      };
    });

    const result = await runWorkbenchCopilotTurn({
      adapter,
      userMessage: '帮我向 ERP 发起 MO-26042 加急排产',
      llmCaller,
    });

    expect(result.kind).toBe('receipt_request');
    expect(result.mutationProposal?.operation).toBe('function_call');
    expect(result.mutationProposal?.functionSlug).toBe('wb_1.erp_sync');
    expect(result.mutationProposal?.functionAction).toBe('expedite_order');
    expect(result.mutationProposal?.functionInput).toEqual({ order_no: 'MO-26042', reason: '客户紧急催单' });
  });

  it('distinguishes workbench owner vs external/colleague requester in shared context', () => {
    const externalCtx = formatWorkbenchCopilotSharedContext({
      workbenchId: 'wb-1',
      workbenchName: '生产交期风险追踪',
      mode: 'workmate_cross_org',
      owner: { userId: 'u-owner', name: '李厂长' },
      caller: { userId: 'u-ext', name: '陈经理', orgName: '华南新能源', isOwner: false },
    });
    expect(externalCtx).toContain('Workbench Owner (Approver): 李厂长');
    expect(externalCtx).toContain('Current Requester: 陈经理 @ 华南新能源 (NOT the owner — reply to this requester and route approval to 李厂长)');

    const ownerCtx = formatWorkbenchCopilotSharedContext({
      workbenchId: 'wb-1',
      workbenchName: '生产交期风险追踪',
      mode: 'workmate_org',
      owner: { userId: 'u-owner', name: 'Yeuolir' },
      caller: { userId: 'u-owner', name: 'Yeuolir', isOwner: true },
    });
    expect(ownerCtx).toContain('Current Requester: Yeuolir (this IS the workbench owner / approver)');
  });

  it('passes userImages into OpenAI image_url and Anthropic base64 image blocks', async () => {
    const sampleImage = { mimeType: 'image/jpg', dataBase64: 'AAAA', filename: 'note.jpg' };
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      // 1. OpenAI-compatible protocol
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: '看到了图片里的内容。' } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
      const openAiCaller = createWorkbenchCopilotLlmCaller({
        protocol: 'openai',
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'sk-test',
        modelId: 'gpt-4o',
      });
      const openAiRes = await runWorkbenchCopilotTurn({
        adapter: createMockAdapter(),
        userMessage: '处理这张图',
        userImages: [sampleImage],
        llmCaller: openAiCaller,
      });
      expect(openAiRes.replyText).toBe('看到了图片里的内容。');
      const openAiBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
      const openAiUserMsg = openAiBody.messages[openAiBody.messages.length - 1];
      expect(openAiUserMsg.content).toEqual([
        { type: 'text', text: '[Yeuolir] 处理这张图' },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } },
      ]);

      // 2. Anthropic protocol
      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: 'Anthropic 已识别图片。' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
      const anthropicCaller = createWorkbenchCopilotLlmCaller({
        protocol: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: 'sk-ant',
        modelId: 'claude-sonnet-4',
      });
      const anthropicRes = await runWorkbenchCopilotTurn({
        adapter: createMockAdapter(),
        userMessage: '处理这张图',
        userImages: [sampleImage],
        llmCaller: anthropicCaller,
      });
      expect(anthropicRes.replyText).toBe('Anthropic 已识别图片。');
      const anthropicBody = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body));
      const anthropicUserMsg = anthropicBody.messages[anthropicBody.messages.length - 1];
      expect(anthropicUserMsg.content).toEqual([
        {
          type: 'image',
          source: { type: 'base64', media_type: 'image/jpeg', data: 'AAAA' },
        },
        { type: 'text', text: '[Yeuolir] 处理这张图' },
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('hard-omits propose_mutation_receipt and injects read-only rules when ctx.readOnly is true', async () => {
    let seenTools: string[] = [];
    let seenPrompt = '';
    const baseAdapter = createMockAdapter();
    const readOnlyAdapter: WorkbenchCopilotHostAdapter = {
      ...baseAdapter,
      getContext: async () => ({
        ...(await baseAdapter.getContext()),
        readOnly: true,
      }),
    };

    const res = await runWorkbenchCopilotTurn({
      adapter: readOnlyAdapter,
      userMessage: '帮我把 MO-26041 改期到下周',
      llmCaller: async (req) => {
        seenTools = req.tools.map((t) => t.name);
        const sysMsg = req.messages.find((m) => m.role === 'system');
        seenPrompt = typeof sysMsg?.content === 'string' ? sysMsg.content : '';
        return {
          content: '当前搭子仅开放了查询权限，暂不支持发起数据变更，请联系工作台负责人处理。',
          toolCalls: [],
        };
      },
    });

    expect(seenTools).not.toContain('propose_mutation_receipt');
    expect(seenTools).toContain('query_collection_records');
    expect(seenPrompt).toContain('READ-ONLY ACCESS POLICY');
    expect(res.kind).toBe('reply');
  });
});

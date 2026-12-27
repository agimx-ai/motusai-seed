import { describe, expect, it, vi } from 'vitest';
import type { Api, Model } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import {
  BrowserAnnotationExtension,
  browserAnnotationMessageType,
  createBrowserContextHygieneExtension,
} from './browser-context-hygiene.mjs';
import {
  BrowserSubagentPool,
  buildAtomicBrowserTools,
  classifyBrowserActRisk,
  describeBrowserSubagentStep,
  resolveBrowserExecutorModel,
  type BrowserRefMeta,
} from './browser-subagent.mjs';
import { classifyCapabilityApproval } from './capability-approval.mjs';
import type { BrainConfig } from './model-settings.mjs';
import { filterToolsByPolicy, type DynamicAgentToolDescriptor } from './seed-tools.mjs';

function fakeModel(id: string, input: ('text' | 'image')[] = ['text', 'image'], reasoning = true): Model<Api> {
  return {
    id,
    name: id,
    provider: 'google',
    api: 'google-generative-ai',
    baseUrl: 'https://example.test',
    reasoning,
    input,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128_000,
    maxTokens: 8192,
  };
}

describe('resolveBrowserExecutorModel', () => {
  const proModel = fakeModel('gemini-2.5-pro', ['text', 'image'], true);
  const flashModel = fakeModel('gemini-2.5-flash', ['text', 'image'], true);
  const explicitFast = fakeModel('qwen3.5-flash', ['text', 'image'], false);

  const mockRuntime = {
    getModel: (_provider: string, id: string) => {
      if (id === 'gemini-2.5-pro') return proModel;
      if (id === 'gemini-2.5-flash') return flashModel;
      if (id === 'qwen3.5-flash') return explicitFast;
      return undefined;
    },
  } as unknown as ModelRuntime;

  const baseConfig: BrainConfig = {
    model_profiles: [
      { id: 'p-pro', provider: 'google', api_key: 'k1', base_url: '', model: 'gemini-2.5-pro' },
      { id: 'p-flash', provider: 'google', api_key: 'k2', base_url: '', model: 'gemini-2.5-flash' },
      { id: 'p-qwen', provider: 'google', api_key: 'k3', base_url: '', model: 'qwen3.5-flash' },
    ],
    default_model_profile_id: 'p-pro',
    dual_model_routing: { enabled: false, planner_model_profile_id: '', executor_model_profile_id: '' },
    system_prompt: '',
  };

  it('auto-selects a Flash fast vision model with minimal/off thinking level', () => {
    const res = resolveBrowserExecutorModel({
      config: baseConfig,
      modelRuntime: mockRuntime,
      fallbackModel: proModel,
      fallbackProfileId: 'p-pro',
    });
    expect(res.model.id).toBe('gemini-2.5-flash');
    expect(['off', 'minimal', 'low']).toContain(res.thinkingLevel);
    expect(res.supportsImageInput).toBe(true);
  });

  it('respects explicit browser_executor_model_profile_id over auto-detection', () => {
    const res = resolveBrowserExecutorModel({
      config: { ...baseConfig, browser_executor_model_profile_id: 'p-qwen' },
      modelRuntime: mockRuntime,
      fallbackModel: proModel,
      fallbackProfileId: 'p-pro',
    });
    expect(res.model.id).toBe('qwen3.5-flash');
    expect(res.thinkingLevel).toBe('off');
  });

  it('never auto-selects deepseek-flash or cross-provider text-only flash models when running on an org primary model', () => {
    const orgLuna: Model<Api> = {
      ...fakeModel('GPT-6-Luna', ['text', 'image'], true),
      provider: 'seed-edge',
      baseUrl: 'https://edge.company.local/v1',
    };
    const deepseekFlash: Model<Api> = {
      ...fakeModel('deepseek-flash', ['text'], false),
      provider: 'seed-edge',
      baseUrl: 'https://edge.company.local/v1',
    };
    const unrelatedFlash: Model<Api> = {
      ...fakeModel('gemini-2.5-flash', ['text', 'image'], true),
      provider: 'google',
      baseUrl: 'https://generativelanguage.googleapis.com',
    };
    const runtime = {
      getModel: (_provider: string, id: string) => {
        if (id === 'GPT-6-Luna') return orgLuna;
        if (id === 'deepseek-flash') return deepseekFlash;
        if (id === 'gemini-2.5-flash') return unrelatedFlash;
        return undefined;
      },
    } as unknown as ModelRuntime;

    const cfg: BrainConfig = {
      model_profiles: [
        { id: 'p-ds', provider: 'seed-edge', api_key: 'k1', base_url: 'https://edge.company.local/v1', model: 'deepseek-flash' },
        { id: 'p-gf', provider: 'google', api_key: 'k2', base_url: 'https://generativelanguage.googleapis.com', model: 'gemini-2.5-flash' },
        { id: 'p-luna', provider: 'seed-edge', api_key: 'k3', base_url: 'https://edge.company.local/v1', model: 'GPT-6-Luna' },
      ],
      default_model_profile_id: 'p-luna',
      dual_model_routing: { enabled: false, planner_model_profile_id: '', executor_model_profile_id: '' },
      system_prompt: '',
    };

    const res = resolveBrowserExecutorModel({
      config: cfg,
      modelRuntime: runtime,
      fallbackModel: orgLuna,
      fallbackProfileId: 'p-luna',
    });
    expect(res.model.id).toBe('GPT-6-Luna');
    expect(res.profileId).toBe('p-luna');
  });

  it('honors excludeProfileIds and forceFallback for degraded executor recovery', () => {
    const res = resolveBrowserExecutorModel({
      config: { ...baseConfig, browser_executor_model_profile_id: 'p-qwen' },
      modelRuntime: mockRuntime,
      fallbackModel: proModel,
      fallbackProfileId: 'p-pro',
      excludeProfileIds: new Set(['p-qwen']),
    });
    expect(res.model.id).toBe('gemini-2.5-flash');

    const forced = resolveBrowserExecutorModel({
      config: { ...baseConfig, browser_executor_model_profile_id: 'p-qwen' },
      modelRuntime: mockRuntime,
      fallbackModel: proModel,
      fallbackProfileId: 'p-pro',
      forceFallback: true,
    });
    expect(forced.model.id).toBe('gemini-2.5-pro');
  });
});

describe('browser-context-hygiene & annotations', () => {
  it('folds stale browser_snapshot and stale screenshots while keeping latest 2 turns', () => {
    let contextHandler: ((ev: { messages: unknown[] }) => { messages: unknown[] } | undefined) | undefined;
    const ext = createBrowserContextHygieneExtension(2);
    ext({
      on: (event: string, fn: unknown) => {
        if (event === 'context') contextHandler = fn as typeof contextHandler;
      },
    } as never);

    expect(contextHandler).toBeDefined();
    const messages = [
      {
        role: 'toolResult',
        toolName: 'browser_snapshot',
        content: [{ type: 'text', text: JSON.stringify({ url: 'https://a.com', title: 'Page A', element_count: 42 }) }],
      },
      {
        role: 'toolResult',
        toolName: 'browser_screenshot',
        content: [
          { type: 'text', text: 'Shot 1' },
          { type: 'image', data: 'AAAA', mimeType: 'image/jpeg' },
        ],
      },
      {
        role: 'toolResult',
        toolName: 'browser_snapshot',
        content: [{ type: 'text', text: JSON.stringify({ url: 'https://b.com', title: 'Page B', element_count: 10 }) }],
      },
      {
        role: 'toolResult',
        toolName: 'browser_screenshot',
        content: [{ type: 'image', data: 'BBBB', mimeType: 'image/jpeg' }],
      },
    ];

    const out = contextHandler!({ messages });
    expect(out).toBeDefined();
    const res = out!.messages as Array<{ content: Array<{ type: string; text?: string }> }>;
    // First 2 turns folded
    expect(res[0]!.content[0]!.text).toContain('Earlier browser_snapshot folded: Page A');
    expect(res[1]!.content[1]!.type).toBe('text');
    expect(res[1]!.content[1]!.text).toContain('omitted');
    // Latest 2 turns preserved verbatim
    expect(res[2]!.content[0]!.text).toContain('https://b.com');
    expect(res[3]!.content[0]!.type).toBe('image');
  });

  it('injects browser annotations once on before_agent_start and clears pending state', () => {
    let beforeStartHandler: (() => { message: { customType: string; content: string } } | undefined) | undefined;
    const ext = new BrowserAnnotationExtension();
    ext.factory({
      on: (event: string, fn: unknown) => {
        if (event === 'before_agent_start') beforeStartHandler = fn as typeof beforeStartHandler;
      },
    } as never);

    ext.begin([
      {
        id: 'ann_1',
        index: 1,
        tabId: 'tab_1',
        url: 'https://example.com',
        pageTitle: 'Example',
        cssSelector: '#submit',
        textExcerpt: 'Submit',
        rect: { x: 10, y: 20, width: 100, height: 36 },
        viewport: { width: 1280, height: 800 },
        comment: '帮我点击这里提交',
        createdAt: new Date().toISOString(),
      },
    ]);

    const first = beforeStartHandler!();
    expect(first?.message.customType).toBe(browserAnnotationMessageType);
    expect(first?.message.content).toContain('帮我点击这里提交');
    expect(beforeStartHandler!()).toBeUndefined();
  });

  it('excludes browser.only capabilities from general/personal tool policies', () => {
    const descriptors: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: 'builtin.browser',
        capability_id: 'browser',
        method: 'snapshot',
        tool_name: 'browser_snapshot',
        description: 'Snapshot',
        risk: 'read',
        annotations: { 'agent.tool': true, 'browser.only': true },
      },
      {
        provider_plugin_id: 'builtin.files',
        capability_id: 'files',
        method: 'read',
        tool_name: 'files_read',
        description: 'Read',
        risk: 'read',
        annotations: { 'agent.tool': true },
      },
    ];
    const filtered = filterToolsByPolicy(descriptors, 'default');
    expect(filtered.map((d) => d.tool_name)).toEqual(['files_read']);
  });
});

describe('classifyBrowserActRisk & describeBrowserSubagentStep', () => {
  it('classifies navigation clicks, scrolling, and search box typing as L0 read without confirmation', () => {
    expect(classifyBrowserActRisk({ action: 'scroll', delta_y: 400 }).risk).toBe('read');
    expect(classifyBrowserActRisk({ action: 'hover', ref: '@e1' }, { role: 'button', name: '菜单' }).risk).toBe('read');
    expect(classifyBrowserActRisk({ action: 'click', ref: '@e2' }, { role: 'link', name: '消息推送配置说明' }).risk).toBe('read');
    expect(classifyBrowserActRisk({ action: 'click', ref: '@e3' }, { role: 'button', name: '下一页' }).risk).toBe('read');
    expect(
      classifyBrowserActRisk({ action: 'fill', ref: '@e4', text: '机器人' }, { role: 'searchbox', name: '搜索文档' }).risk,
    ).toBe('read');
  });

  it('classifies form filling and uploads as L1 write, and irreversible submit/delete/pay clicks as L2 external_impact', () => {
    const formFill = classifyBrowserActRisk(
      { action: 'fill', ref: '@e5', text: '差旅报销' },
      { role: 'textbox', name: '报销事由' },
    );
    expect(formFill.risk).toBe('write');
    expect(formFill.annotations).toBeUndefined();

    const upload = classifyBrowserActRisk({ action: 'upload', file_paths: ['/tmp/invoice.pdf'] });
    expect(upload.risk).toBe('write');

    const submitClick = classifyBrowserActRisk(
      { action: 'click', ref: '@e9' },
      { role: 'button', name: '确认提交' },
    );
    expect(submitClick.risk).toBe('write');
    expect(submitClick.annotations?.['agent.external_impact']).toBe(true);
  });

  it('maps raw browser tool names into natural Chinese progress labels without leaking tool identifiers', () => {
    const refMeta = new Map<string, BrowserRefMeta>([
      ['@e10', { role: 'link', name: '消息推送配置说明' }],
      ['@e11', { role: 'textbox', name: '报销事由' }],
    ]);
    expect(describeBrowserSubagentStep('browser_snapshot')).toBe('查看当前页面内容');
    expect(describeBrowserSubagentStep('browser_navigate', { url: 'https://developer.work.weixin.qq.com/doc' })).toBe(
      '打开 developer.work.weixin.qq.com',
    );
    expect(describeBrowserSubagentStep('browser_act', { action: 'click', ref: '@e10' }, refMeta)).toBe(
      '点击「消息推送配置说明」',
    );
    expect(describeBrowserSubagentStep('browser_act', { action: 'fill', ref: '@e11' }, refMeta)).toBe(
      '在「报销事由」输入内容',
    );
    expect(describeBrowserSubagentStep('codemode')).toBe('批量执行网页操作');
  });

  it('signs L0 browser_act clicks/scrolls via agent.reversible approval token so connector verification succeeds without prompting', async () => {
    const fakeToken = {
      id: 'appr_l0_click',
      authorization_id: 'auth-browser',
      expires_at: Date.now() + 60_000,
    };
    const approve = vi.fn(async (req) => {
      const cls = classifyCapabilityApproval(req);
      expect(cls.riskTier).toBe('local_reversible');
      return fakeToken as never;
    });
    const invokeDynamicTool = vi.fn(async () => ({
      ok: true,
      tab_id: 'tab_1',
      url: 'https://www.zhipin.com/web/geek/job?query=%E5%89%8D%E7%AB%AF',
      title: '前端招聘',
      navigated: true,
    }));
    const refMeta = new Map<string, BrowserRefMeta>([
      ['@e8', { role: 'button', name: '搜索' }],
    ]);
    const tools = buildAtomicBrowserTools(
      {
        current: {
          cwd: '/tmp',
          dataPath: '/tmp',
          modelRuntime: {} as never,
          getConfig: () => ({
            model_profiles: [],
            default_model_profile_id: '',
            dual_model_routing: { enabled: false, planner_model_profile_id: '', executor_model_profile_id: '' },
            system_prompt: '',
          }),
          fallbackModel: fakeModel('gemini-2.5-flash'),
          fallbackProfileId: 'p1',
          defaultTabId: 'tab_1',
          authId: 'auth-browser',
          invokeDynamicTool,
          approve,
        },
      },
      refMeta,
    );

    const actTool = tools.find((t) => t.name === 'browser_act')!;
    await actTool.execute('call-click-search', { action: 'click', ref: '@e8' }, undefined, undefined, {} as never);

    expect(approve).toHaveBeenCalledTimes(1);
    expect(approve).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'act',
        risk: 'write',
        annotations: expect.objectContaining({ 'agent.reversible': true }),
      }),
    );
    expect(invokeDynamicTool).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'act',
        auth_id: 'auth-browser',
        approval: fakeToken,
      }),
    );
  });
});

describe('BrowserSubagentPool.createPlaybookTools', () => {
  it('lists playbooks, runs read playbooks directly, and gates external_impact playbooks behind unified approval', async () => {
    const pool = new BrowserSubagentPool();
    const invokeDynamicTool = vi.fn(async (req: { method: string; arguments: Record<string, unknown> }) => {
      if (req.method === 'list_playbooks') {
        return {
          playbooks: [
            {
              id: 'pb-read',
              name: '抓取日报表',
              description: '抓取 ERP 每日订单汇总',
              site_origin: 'https://erp.company.com',
              risk_level: 'read',
            },
            {
              id: 'pb-submit',
              name: '提交报销单',
              description: '自动填表并点击提交审批',
              site_origin: 'https://oa.company.com',
              risk_level: 'external_impact',
            },
          ],
        };
      }
      if (req.method === 'run_playbook') {
        return {
          ok: true,
          playbook_id: req.arguments.playbook_id,
          playbook_name: req.arguments.playbook_id === 'pb-read' ? '抓取日报表' : '提交报销单',
          run_mode: 'deterministic',
          outputs: { orders: { row_count: 3 } },
          downloads: [],
        };
      }
      return {};
    });

    const approve = vi.fn(async () => undefined);
    const tools = pool.createPlaybookTools({
      invokeDynamicTool,
      approve,
      authId: 'auth-test',
      getBrainConfig: () => ({
        model_profiles: [],
        default_model_profile_id: '',
        dual_model_routing: { enabled: false, planner_model_profile_id: '', executor_model_profile_id: '' },
        system_prompt: '',
      }),
      modelRuntime: {} as never,
      fallbackModel: fakeModel('gemini-2.5-flash'),
    });

    const listTool = tools.find((t) => t.name === 'browser_list_playbooks')!;
    const runTool = tools.find((t) => t.name === 'browser_run_playbook')!;
    expect(listTool).toBeDefined();
    expect(runTool).toBeDefined();

    // 1. List playbooks
    const listRes = await listTool.execute('call-1', {}, undefined, undefined, {} as never);
    expect((listRes.content[0] as { text: string }).text).toContain('抓取日报表');

    // 2. Run read-only playbook directly (no approval prompt)
    const readRes = await runTool.execute(
      'call-2',
      { playbook_id: 'pb-read', params: { month: '2026-12' } },
      undefined,
      undefined,
      {} as never,
    );
    expect(approve).not.toHaveBeenCalled();
    expect((readRes.content[0] as { text: string }).text).toContain('"ok": true');

    // 3. Run external_impact playbook -> MUST trigger unified approval
    await runTool.execute(
      'call-3',
      { playbook_id: 'pb-submit', params: { amount: '1200' } },
      undefined,
      undefined,
      {} as never,
    );
    expect(approve).toHaveBeenCalledTimes(1);
    expect(approve).toHaveBeenCalledWith(
      expect.objectContaining({
        capability: 'browser',
        method: 'run_playbook',
        risk: 'control',
        authorizationId: 'auth-test',
      }),
    );
  });

  it('lists and executes workbench-bundled playbooks (workbench:<slug>) by passing inline YAML even when personal library is empty', async () => {
    const pool = new BrowserSubagentPool();
    const bundledYaml = [
      'version: 1',
      'name: 同步 ERP 待发货订单',
      'site_origin: https://erp.company.com',
      'start_url: https://erp.company.com/orders',
      'risk_level: read',
      'steps:',
      '  - id: s1',
      '    action: navigate',
      '    url: https://erp.company.com/orders',
      '    intent: 打开订单页',
    ].join('\n');

    const invokeDynamicTool = vi.fn(async (req: { method: string; arguments: Record<string, unknown> }) => {
      if (req.method === 'list_playbooks') {
        return { playbooks: [] };
      }
      if (req.method === 'run_playbook') {
        return {
          ok: true,
          playbook_id: 'workbench:sync-erp',
          playbook_name: '同步 ERP 待发货订单',
          run_mode: 'deterministic',
          outputs: { orders_table: { row_count: 5 } },
          downloads: [],
        };
      }
      return {};
    });

    const approve = vi.fn(async () => undefined);
    const tools = pool.createPlaybookTools({
      cwd: '/tmp',
      dataPath: '/tmp',
      invokeDynamicTool,
      approve,
      authId: 'auth-wb',
      getConfig: () => ({
        model_profiles: [],
        default_model_profile_id: '',
        dual_model_routing: { enabled: false, planner_model_profile_id: '', executor_model_profile_id: '' },
        system_prompt: '',
      }),
      modelRuntime: {} as never,
      fallbackModel: fakeModel('gemini-2.5-flash'),
      fallbackProfileId: 'p1',
      loadWorkbenchPlaybooks: async () => [
        { slug: 'sync-erp', path: 'playbooks/sync-erp.yaml', yaml: bundledYaml },
      ],
    });

    const listTool = tools.find((t) => t.name === 'browser_list_playbooks')!;
    const runTool = tools.find((t) => t.name === 'browser_run_playbook')!;

    const listRes = await listTool.execute('wb-1', {}, undefined, undefined, {} as never);
    const listText = (listRes.content[0] as { text: string }).text;
    expect(listText).toContain('workbench:sync-erp');
    expect(listText).toContain('playbooks/sync-erp.yaml');

    const runRes = await runTool.execute(
      'wb-2',
      { playbook_id: 'workbench:sync-erp', params: { month: '2026-12' } },
      undefined,
      undefined,
      {} as never,
    );
    expect(approve).not.toHaveBeenCalled();
    expect(invokeDynamicTool).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'run_playbook',
        arguments: expect.objectContaining({
          playbook_id: 'workbench:sync-erp',
          yaml: bundledYaml,
          params: { month: '2026-12' },
        }),
      }),
    );
    expect((runRes.content[0] as { text: string }).text).toContain('"row_count": 5');
  });

  it('supports cross-workbench bundled playbooks (workbench:<slug> & workbench:<appId>:<slug>) and browser_save_playbook (H-2)', async () => {
    const pool = new BrowserSubagentPool();
    const yamlA = `version: 1\nname: AFU 发货采集 A\nsite_origin: https://afu.test\nstart_url: https://afu.test/a\nrisk_level: read\nsteps:\n  - id: s1\n    action: navigate\n    url: https://afu.test/a\n    intent: 打开 A\n`;
    const yamlB = `version: 1\nname: AFU 发货采集 B\nsite_origin: https://afu.test\nstart_url: https://afu.test/b\nrisk_level: read\nsteps:\n  - id: s1\n    action: navigate\n    url: https://afu.test/b\n    intent: 打开 B\n`;

    const invokeDynamicTool = vi.fn(async (req) => {
      // Simulate real Electron worker billed envelope `{ result, billing }` to ensure full unwrapping
      const wrap = (result: unknown) => ({
        result,
        billing: { version: 1, complete: true, charges: [] },
      });
      if (req.method === 'list_playbooks') return wrap({ playbooks: [{ id: 'pb_existing', name: '已有个人剧本' }] });
      if (req.method === 'run_playbook') {
        return wrap({
          ok: true,
          playbook_id: req.arguments.playbook_id,
          playbook_name: 'AFU 发货采集 B',
          outputs: { rows: { columns: ['单号'], row_count: 2, rows: [{ 单号: 'S-1' }, { 单号: 'S-2' }] } },
        });
      }
      if (req.method === 'save_playbook') {
        return wrap({
          ok: true,
          playbook: { id: 'pb_saved_1', name: 'AFU 发货采集 A', step_count: 1 },
          yaml: req.arguments.yaml,
        });
      }
      return wrap({});
    });

    const tools = pool.createPlaybookTools({
      cwd: '/tmp',
      dataPath: '/tmp',
      invokeDynamicTool,
      getConfig: () => ({
        model_profiles: [],
        default_model_profile_id: '',
        dual_model_routing: { enabled: false, planner_model_profile_id: '', executor_model_profile_id: '' },
        system_prompt: '',
      }),
      modelRuntime: {} as never,
      fallbackModel: fakeModel('gemini-2.5-flash'),
      fallbackProfileId: 'p1',
      loadWorkbenchPlaybooks: async () => [
        { slug: 'afu-shipment', path: 'playbooks/afu-shipment.yaml', yaml: yamlA, appId: 'app-a', workbenchName: '工作台 A' },
        { slug: 'afu-shipment', path: 'playbooks/afu-shipment.yaml', yaml: yamlB, appId: 'app-b', workbenchName: '工作台 B' },
      ],
    });

    const listTool = tools.find((t) => t.name === 'browser_list_playbooks')!;
    const runTool = tools.find((t) => t.name === 'browser_run_playbook')!;
    const saveTool = tools.find((t) => t.name === 'browser_save_playbook')!;
    expect(saveTool).toBeTruthy();

    const listRes = await listTool.execute('h2-1', {}, undefined, undefined, {} as never);
    const listText = (listRes.content[0] as { text: string }).text;
    expect(listText).toContain('workbench:app-a:afu-shipment');
    expect(listText).toContain('workbench:app-b:afu-shipment');

    await runTool.execute(
      'h2-2',
      { playbook_id: 'workbench:app-b:afu-shipment' },
      undefined,
      undefined,
      {} as never,
    );
    expect(invokeDynamicTool).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'run_playbook',
        arguments: expect.objectContaining({ yaml: yamlB }),
      }),
    );

    const saveRes = await saveTool.execute('h2-3', { yaml: yamlA }, undefined, undefined, {} as never);
    expect(invokeDynamicTool).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'save_playbook',
        arguments: { yaml: yamlA },
      }),
    );
    expect((saveRes.content[0] as { text: string }).text).toContain('pb_saved_1');
  });
});

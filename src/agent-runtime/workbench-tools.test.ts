import { describe, expect, it, vi } from 'vitest';
import * as lucideReact from 'lucide-react';
import {
  LUCIDE_CANONICAL_ICON_NAMES,
  WORKBENCH_REACT_DTS,
  WORKBENCH_SDK_DTS,
  WORKBENCH_UI_CATALOG_MD,
  WORKBENCH_UI_DTS,
  extractRuntimeSymbolDeclarations,
} from '@motus-ai/seed-sdk/workbench/runtime-docs';
import {
  buildInteractiveQuestionTool,
  buildPresentPlanTool,
  buildWorkbenchBuildTools,
  buildWorkbenchCopilotTools,
  buildWorkbenchUpdateStepsTool,
  formatDataCatalogForContext,
  formatUiCatalogForContext,
  formatWorkbenchCopilotContext,
  formatWorkbenchCopilotStaticContext,
  formatWorkbenchLiveContext,
  formatWorkbenchStaticContext,
  formatWorkbenchTurnState,
  normalizeAskUserParams,
  normalizeWorkbenchSteps,
} from './workbench-tools.mjs';

describe('workbench-build agent tools', () => {
  it('registers all 20 dedicated workbench tools and forwards structured host operations', async () => {
    const invoke = vi.fn(async (operation: Record<string, unknown>) => ({ ok: true, echoed: operation.type }));
    const tools = buildWorkbenchBuildTools(invoke);
    expect(tools.map((tool) => tool.name)).toEqual([
      'workbench_create_app',
      'workbench_inspect',
      'workbench_read_file',
      'workbench_sync_collection',
      'workbench_get_function',
      'workbench_sync_function',
      'workbench_delete_function',
      'workbench_test_function',
      'workbench_list_function_runs',
      'workbench_install_packages',
      'workbench_write_staging',
      'workbench_verify',
      'workbench_publish',
      'workbench_git_log',
      'workbench_git_diff',
      'workbench_git_revert',
      'workbench_list_local_file',
      'workbench_read_local_file',
      'workbench_preview_dataset',
      'workbench_inspect_page',
    ]);

    const getFnTool = tools.find((tool) => tool.name === 'workbench_get_function')!;
    await getFnTool.execute(
      'call-get-fn',
      { appId: 'quality-daily', key: 'on_approve' },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'function.get',
        appId: 'quality-daily',
        key: 'on_approve',
      },
      undefined,
    );

    const syncFnTool = tools.find((tool) => tool.name === 'workbench_sync_function')!;
    await syncFnTool.execute(
      'call-sync-fn',
      {
        appId: 'quality-daily',
        key: 'on_approve',
        name: '审批通知',
        entry_file: 'index.ts',
        source_files: { 'index.ts': 'export default {}' },
        execution_mode: 'sync',
      },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'function.sync',
        appId: 'quality-daily',
        key: 'on_approve',
        spec: {
          name: '审批通知',
          entry_file: 'index.ts',
          source_files: { 'index.ts': 'export default {}' },
          execution_mode: 'sync',
        },
      },
      undefined,
    );

    const writeEditsTool = tools.find((tool) => tool.name === 'workbench_write_staging')!;
    await writeEditsTool.execute(
      'call-edits',
      {
        appId: 'quality-daily',
        edits: [{ path: 'components/OverviewSection.tsx', oldText: 'React.ReactNode', newText: 'ReactNode' }],
      },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'staging.write',
        appId: 'quality-daily',
        edits: [{ path: 'components/OverviewSection.tsx', oldText: 'React.ReactNode', newText: 'ReactNode' }],
      },
      undefined,
    );

    const compactInvoke = vi.fn(async (op: Record<string, unknown>) => {
      if (op.type === 'function.sync') {
        return {
          function: { id: 'fn-1', key: 'wb_x.sched', name: 'S', current_version: 2, manifest_json: { endpoints: {} } },
          version: {
            id: 'v-2',
            version: 2,
            entry_file: 'index.ts',
            bundle_sha256: 'abc',
            source_files: { 'index.ts': 'huge '.repeat(3000) },
          },
          local_dir: 'functions/sched',
        };
      }
      if (op.type === 'function.runs') {
        return {
          runs: Array.from({ length: 8 }, (_, idx) => ({
            id: `run-${idx}`,
            version: 2,
            trigger_kind: 'endpoint',
            entry_name: 'batch',
            execution_mode: 'sync',
            status: 'succeeded',
            progress_pct: 100,
            progress_message: 'ok',
            duration_ms: 10,
            output_json: { big: 'z'.repeat(800) },
            logs_json: Array.from({ length: 15 }, (__v, j) => ({ level: 'info', message: `line-${j}` })),
          })),
        };
      }
      return { ok: true };
    });
    const compactTools = buildWorkbenchBuildTools(compactInvoke, { appId: 'quality-daily' });
    const compactSyncFnTool = compactTools.find((t) => t.name === 'workbench_sync_function')!;
    expect(compactSyncFnTool.description).toContain('defineEdgeExtension');
    expect(compactSyncFnTool.description).toContain('previousItem');
    const compactSyncRes = await compactSyncFnTool.execute(
      'c-sync',
      { key: 'sched', name: 'S', source_files: { 'index.ts': 'x' } },
      undefined,
      undefined,
      {} as never,
    );
    expect((compactSyncRes.content[0] as { text: string }).text).not.toContain('huge huge');
    expect((compactSyncRes.details as { local_dir?: string }).local_dir).toBe('functions/sched');

    const getFnSummaryTool = tools.find((tool) => tool.name === 'workbench_get_function')!;
    await getFnSummaryTool.execute(
      'call-get-fn',
      { appId: 'quality-daily', key: 'sched', summary_only: true },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenLastCalledWith(
      { type: 'function.get', appId: 'quality-daily', key: 'sched', summaryOnly: true },
      undefined,
    );

    const compactRunsRes = await compactTools
      .find((t) => t.name === 'workbench_list_function_runs')!
      .execute('c-runs', { key: 'sched' }, undefined, undefined, {} as never);
    expect((compactRunsRes.details as { runs: Array<{ logs: unknown[]; output: string }> }).runs).toHaveLength(5);
    expect((compactRunsRes.details as { runs: Array<{ logs: unknown[]; output: string }> }).runs[0]!.logs).toHaveLength(10);
    expect(String((compactRunsRes.details as { runs: Array<{ output: string }> }).runs[0]!.output)).toContain('chars)');

    const syncTool = tools.find((tool) => tool.name === 'workbench_sync_collection')!;
    await syncTool.execute(
      'call-sync',
      {
        appId: 'quality-daily',
        name: 'inspections',
        display_name: '质检台账',
        fields: [{ name: 'lot_no', type: 'string' }],
        dry_run: true,
      },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenCalledWith(
      {
        type: 'collection.sync',
        appId: 'quality-daily',
        spec: {
          name: 'inspections',
          display_name: '质检台账',
          fields: [{ name: 'lot_no', type: 'string' }],
          dry_run: true,
        },
      },
      undefined,
    );

    const previewTool = tools.find((tool) => tool.name === 'workbench_preview_dataset')!;
    await previewTool.execute(
      'call-preview',
      { datasetId: 'mes.work_orders', limit: 3 },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenCalledWith(
      { type: 'dataset.preview', datasetId: 'mes.work_orders', limit: 3 },
      undefined,
    );

    const createTool = tools.find((tool) => tool.name === 'workbench_create_app')!;
    const createResult = await createTool.execute(
      'call-1',
      { id: 'quality-daily', name: '质量日报', template: 'data-dashboard' },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenCalledWith(
      { type: 'app.create', id: 'quality-daily', name: '质量日报', template: 'data-dashboard' },
      undefined,
    );
    expect(createResult.details).toEqual({ ok: true, echoed: 'app.create' });

    const verifyTool = tools.find((tool) => tool.name === 'workbench_verify')!;
    await verifyTool.execute('call-2', { appId: 'quality-daily' }, undefined, undefined, {} as never);
    expect(invoke).toHaveBeenLastCalledWith(
      { type: 'app.verify', appId: 'quality-daily', target: 'staging', runTypecheck: true },
      undefined,
    );
  });

  it('formats live workbench context with DDL, masked samples, commits, runtime error, and catalogs', () => {
    const markdown = formatWorkbenchLiveContext({
      manifest: {
        activeAppId: 'quality-daily',
        apps: [{ id: 'quality-daily', name: '质量日报' }],
      },
      app: {
        appId: 'quality-daily',
        files: { 'App.tsx': 'export default function App() {}', 'schema.ts': 'export default {}' },
        ddl: ['CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT)'],
        samples: { notes: [{ id: '1', body: 'ok', phone: '138****8000' }] },
        commits: [{ oid: 'abcdef1234567890', message: 'feat(quality-daily): init\n\nbody' }],
        edgeCatalog: {
          managed_collections: [
            {
              key: 'wb_aaaa1111.orders',
              display_name: '采购订单',
              scope: 'workbench',
              owner_workbench_title: '工作台 A',
              is_current_workbench: false,
              read_only: false,
              fields: [{ name: 'order_no', type: 'string' }],
            },
            {
              key: 'wb_bbbb2222.planning_version',
              display_name: '排产版本',
              scope: 'workbench',
              owner_workbench_title: '上游工作台',
              is_current_workbench: true,
              inherited_from_upstream: true,
              read_only: false,
              fields: [{ name: 'version_code', type: 'string' }],
            },
            {
              key: 'plg_com_acme_hr_a1b2c3.candidates',
              display_name: '候选人台账',
              scope: 'plugin',
              owner_plugin_id: 'com.acme.hr',
              owner_plugin_name: '智能招聘助手',
              default_access: 'org_read_owner_write',
              read_only: false,
              fields: [{ name: 'candidate_name', type: 'string' }],
            },
          ],
          functions: [
            {
              key: 'org.notify',
              name: '通知群',
              description: '发送企微告警通知',
              scope: 'org',
              execution_mode: 'sync',
              expose_as_agent_tool: true,
              manifest_json: {
                endpoints: {
                  default: {
                    execution_mode: 'sync',
                    input_schema: {
                      required: ['message'],
                      properties: { message: { type: 'string' }, urgent: { type: 'boolean' } },
                    },
                    output_schema: {
                      required: ['sent'],
                      properties: { sent: { type: 'boolean' } },
                    },
                  },
                },
                hooks: [],
                schedules: {},
              },
            },
          ],
          catalog_functions: [
            {
              key: 'wb_aaaa1111.order_ext',
              name: '订单扩展包',
              description: '状态变更触发企微与每日汇总',
              scope: 'workbench',
              execution_mode: 'async',
              enabled: true,
              manifest_json: {
                endpoints: {},
                hooks: [{ name: 'on_order_change', collection: 'wb_aaaa1111.orders', events: ['update'] }],
                schedules: { daily_summary: { cron: '0 9 * * *' } },
              },
            },
          ],
        },
        lastRuntimeError: {
          message: 'TypeError: Cannot read properties of undefined',
          stack: 'at App.tsx:12',
          timestamp: '2026-11-26T00:00:00Z',
        },
      },
      dataCatalogMd: '# Enterprise Data Catalog\n## mes.work_orders',
      uiCatalogMd: '# UI Primitives\n- WorkbenchPage',
    });

    expect(markdown).toContain('quality-daily (质量日报)');
    expect(markdown).toContain('wb_aaaa1111.orders');
    expect(markdown).toContain('来自工作台「工作台 A」');
    expect(markdown).toContain('共享继承自「上游工作台」（短表名直连，禁止同名建表覆盖）');
    expect(markdown).toContain('plg_com_acme_hr_a1b2c3.candidates');
    expect(markdown).toContain('来自插件「智能招聘助手」（可跨工作台读写，禁止建同名表覆盖）');
    expect(markdown).toContain('order_no:string');
    expect(markdown).toContain('org.notify');
    expect(markdown).toContain('发送企微告警通知');
    expect(markdown).toContain('ep:default(sync in:{ message*:string, urgent:boolean } out:{ sent*:boolean })');
    expect(markdown).toContain('wb_aaaa1111.order_ext');
    expect(markdown).toContain('hook:wb_aaaa1111.orders[update]');
    expect(markdown).toContain('cron:daily_summary(0 9 * * *)');
    expect(markdown).toContain('workbench_get_function');
    expect(markdown).toContain('workbench_test_function');
    expect(markdown).toContain('CREATE TABLE notes');
    expect(markdown).toContain('138****8000');
    expect(markdown).toContain('abcdef1 feat(quality-daily): init');
    expect(markdown).toContain('Cannot read properties of undefined');
    expect(markdown).toContain('mes.work_orders');
    expect(markdown).toContain('WorkbenchPage');
  });

  it('returns native image content for local image or ZIP image reads only when model supports image input', async () => {
    const invoke = vi.fn(async () => ({
      kind: 'image',
      path: '/tmp/project.zip',
      name: 'project.zip',
      entryPath: 'assets/mockup.png',
      mimeType: 'image/png',
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      size: 68,
    }));

    const visionTools = buildWorkbenchBuildTools(invoke, { supportsImageInput: true });
    const visionRead = visionTools.find((tool) => tool.name === 'workbench_read_local_file')!;
    const visionRes = await visionRead.execute(
      'call-img-1',
      { path: '/tmp/project.zip', entryPath: 'assets/mockup.png' },
      undefined,
      undefined,
      {} as never,
    );
    expect(visionRes.content).toHaveLength(2);
    expect(visionRes.content[1]).toEqual({
      type: 'image',
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      mimeType: 'image/png',
    });

    const textTools = buildWorkbenchBuildTools(invoke, { supportsImageInput: false });
    const textRead = textTools.find((tool) => tool.name === 'workbench_read_local_file')!;
    const textRes = await textRead.execute(
      'call-img-2',
      { path: '/tmp/project.zip', entryPath: 'assets/mockup.png' },
      undefined,
      undefined,
      {} as never,
    );
    expect(textRes.content).toHaveLength(1);
    expect((textRes.content[0] as { text: string }).text).toContain('image_unsupported');
  });
});

describe('workbench-copilot agent tools', () => {
  it('exposes operational and query tools with zero code-mutation or publish tools', async () => {
    const invoke = vi.fn(async (operation: Record<string, unknown>) => ({ ok: true, echoed: operation.type }));
    const tools = buildWorkbenchCopilotTools(invoke, { appId: 'app-32n3d5a' });
    const names = tools.map((t) => t.name);

    expect(names).toEqual([
      'workbench_list_actions',
      'workbench_invoke_action',
      'workbench_preview_dataset',
      'workbench_query_dataset',
      'workbench_query_local_table',
      'workbench_mutate_local_table',
      'workbench_read_kv',
      'workbench_write_kv',
      'workbench_export_file',
      'workbench_list_local_file',
      'workbench_read_local_file',
      'workbench_inspect_page',
    ]);
    expect(names).not.toContain('workbench_write_staging');
    expect(names).not.toContain('workbench_publish');
    expect(names).not.toContain('workbench_create_app');
    expect(names).not.toContain('workbench_git_revert');

    const exportFile = tools.find((t) => t.name === 'workbench_export_file')!;
    await exportFile.execute(
      'call-export-1',
      { format: 'xlsx', filename: '销售报表.xlsx', datasetQuery: { datasetId: 'sales.daily' } },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenCalledWith(
      {
        type: 'export.file',
        appId: 'app-32n3d5a',
        format: 'xlsx',
        filename: '销售报表.xlsx',
        datasetQuery: { datasetId: 'sales.daily' },
      },
      undefined,
    );

    const invokeAction = tools.find((t) => t.name === 'workbench_invoke_action')!;
    await invokeAction.execute(
      'call-act-1',
      { action: 'batch_fill_demand', args: { items: [{ code: 'A1XH0347', qty: 120 }] } },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenCalledWith(
      {
        type: 'copilot.action.invoke',
        appId: 'app-32n3d5a',
        action: 'batch_fill_demand',
        args: { items: [{ code: 'A1XH0347', qty: 120 }] },
      },
      undefined,
    );

    const queryDataset = tools.find((t) => t.name === 'workbench_query_dataset')!;
    await queryDataset.execute(
      'call-ds-1',
      {
        datasetId: 'oms_channel_report_detail',
        select: ['channel_code', 'link_plan_qty'],
        filters: [{ field: 'deleted_at', op: 'is_null' }],
        search: { text: '精油', fields: ['channel_code'] },
        group_by: ['channel_code'],
        time_buckets: [{ field: 'biz_date', bucket: 'month', as: 'month_key' }],
        metrics: [
          { as: 'total_qty', fn: 'sum', field: 'link_plan_qty' },
          { as: 'sku_cnt', fn: 'count_distinct', field: 'sku_code' },
        ],
        having: [{ field: 'sku_cnt', op: 'gte', value: 2 }],
        bypass_cache: true,
        page_size: 300,
      },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'dataset.query',
        appId: 'app-32n3d5a',
        datasetId: 'oms_channel_report_detail',
        query: {
          select: ['channel_code', 'link_plan_qty'],
          filters: [{ field: 'deleted_at', op: 'is_null' }],
          search: { text: '精油', fields: ['channel_code'] },
          group_by: ['channel_code'],
          time_buckets: [{ field: 'biz_date', bucket: 'month', as: 'month_key' }],
          metrics: [
            { as: 'total_qty', fn: 'sum', field: 'link_plan_qty' },
            { as: 'sku_cnt', fn: 'count_distinct', field: 'sku_code' },
          ],
          having: [{ field: 'sku_cnt', op: 'gte', value: 2 }],
          bypass_cache: true,
          page_size: 300,
        },
      },
      undefined,
    );

    const joinArgs = {
      datasetId: 'epl_sap_snap_routing',
      joins: [
        {
          dataset: 'epl_sap_snap_item',
          as: 'item',
          type: 'inner',
          on: [
            { left_field: 'material', right_field: 'item' },
            { left_field: 'plant', right_field: 'plant' },
          ],
          filters: [{ field: 'tube_diameter', op: 'eq', value: 35 }],
        },
      ],
      group_by: ['work_center'],
      metrics: [{ as: 'sku_cnt', fn: 'count_distinct', field: 'material' }],
    };
    await queryDataset.execute('call-ds-join', joinArgs, undefined, undefined, {} as never);
    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'dataset.query',
        appId: 'app-32n3d5a',
        datasetId: 'epl_sap_snap_routing',
        query: {
          joins: joinArgs.joins,
          group_by: ['work_center'],
          metrics: [{ as: 'sku_cnt', fn: 'count_distinct', field: 'material' }],
        },
      },
      undefined,
    );
  });

  it('formats copilot runtime context with bound datasets, registered UI actions, and live context', () => {
    const markdown = formatWorkbenchCopilotContext({
      appId: 'app-32n3d5a',
      manifest: { apps: [{ id: 'app-32n3d5a', name: '渠道填报工作台' }] },
      app: {
        appId: 'app-32n3d5a',
        files: {
          'meta.json': JSON.stringify({
            description: '月度渠道填报',
            datasets: ['oms_channel_report_detail'],
          }),
        },
        ddl: [],
      },
      copilotState: {
        actions: [{ name: 'batch_fill_demand', description: '按编码批量填入草稿需求量' }],
        context: { filters: { month: '202611' } },
      },
      dataCatalogMd: '## oms_channel_report_detail',
    });

    expect(markdown).toContain('渠道填报工作台 (app-32n3d5a)');
    expect(markdown).toContain('oms_channel_report_detail');
    expect(markdown).toContain('`batch_fill_demand`');
    expect(markdown).toContain('"month": "202611"');
  });
});

describe('ask_user interactive question tool', () => {
  it('normalizes questions/options and forwards answered or skipped responses', async () => {
    const askUser = vi.fn(async (req) => ({
      question_id: 'q-req-1',
      answers: [
        {
          question_id: req.questions[0]!.id,
          question: req.questions[0]!.question,
          selected: ['按周统计（推荐）'],
          other_text: '含周末数据',
        },
      ],
    }));

    const tool = buildInteractiveQuestionTool(askUser);
    expect(tool.name).toBe('ask_user');

    const res = await tool.execute(
      'tc-ask-1',
      {
        title: ' 确认统计口径 ',
        questions: [
          {
            question: '请问按什么时间粒度汇总？ ',
            options: [{ label: '按周统计（推荐）' }, { label: '按月统计' }],
          },
        ],
      },
      undefined,
      undefined,
      {} as never,
    );

    expect(askUser).toHaveBeenCalledWith(
      {
        kind: 'questions',
        title: '确认统计口径',
        toolCallId: 'tc-ask-1',
        questions: [
          {
            id: 'q1',
            question: '请问按什么时间粒度汇总？',
            allow_other: true,
            options: [{ label: '按周统计（推荐）' }, { label: '按月统计' }],
          },
        ],
      },
      undefined,
    );
    expect(res.details).toEqual({
      status: 'answered',
      question_id: 'q-req-1',
      answers: [
        {
          question_id: 'q1',
          question: '请问按什么时间粒度汇总？',
          selected: ['按周统计（推荐）'],
          other_text: '含周末数据',
        },
      ],
    });

    await expect(
      tool.execute(
        'tc-ask-bad',
        {
          questions: [{ question: '单一选项？', options: [{ label: '仅此一项' }, { label: '   ' }] }],
        },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toThrow('at least 2 non-empty options');
  });

  it('caps both single-select and multi-select ask_user options to at most 3 non-empty choices', async () => {
    const normalized = normalizeAskUserParams({
      questions: [
        {
          id: 'single',
          question: '你想聚焦哪个方向？',
          options: [
            { label: '   ' },
            '选项一',
            { label: '选项二', description: '这段说明不应保留' },
            { label: '   ' },
            { label: '选项三' },
            { label: '选项四' },
            { label: '选项五' },
          ],
        },
        {
          id: 'multi',
          question: '需要包含哪些指标？',
          multi_select: true,
          options: [
            { label: '销售额' },
            { label: '退货率' },
            { label: '毛利率' },
            { label: '客单价' },
            { label: '复购率' },
          ],
        },
      ],
    });

    expect(normalized).toEqual({
      questions: [
        {
          id: 'single',
          question: '你想聚焦哪个方向？',
          allow_other: true,
          options: [{ label: '选项一' }, { label: '选项二' }, { label: '选项三' }],
        },
        {
          id: 'multi',
          question: '需要包含哪些指标？',
          multi_select: true,
          allow_other: true,
          options: [{ label: '销售额' }, { label: '退货率' }, { label: '毛利率' }],
        },
      ],
    });

    const askUser = vi.fn(async (req) => ({
      question_id: 'q-req-cap',
      answers: req.questions.map((q: { id: string; question: string; options: Array<{ label: string }> }) => ({
        question_id: q.id,
        question: q.question,
        selected: [q.options[0]!.label],
      })),
    }));
    const tool = buildInteractiveQuestionTool(askUser);
    const optionSchema = (
      tool.parameters as {
        properties: {
          questions: { items: { properties: { options: { maxItems?: number; items: { properties: Record<string, unknown> } } } } };
        };
      }
    ).properties.questions.items.properties.options;
    expect(optionSchema.maxItems).toBe(3);
    expect(optionSchema.items.properties.description).toBeUndefined();

    await tool.execute(
      'tc-ask-cap',
      {
        questions: [
          {
            question: '单项选择？',
            options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }, { label: 'D' }, { label: 'E' }],
          },
          {
            question: '多项选择？',
            multi_select: true,
            options: [{ label: '1' }, { label: '2' }, { label: '3' }, { label: '4' }],
          },
        ],
      },
      undefined,
      undefined,
      {} as never,
    );

    expect(askUser).toHaveBeenCalledWith(
      {
        kind: 'questions',
        toolCallId: 'tc-ask-cap',
        questions: [
          {
            id: 'q1',
            question: '单项选择？',
            allow_other: true,
            options: [{ label: 'A' }, { label: 'B' }, { label: 'C' }],
          },
          {
            id: 'q2',
            question: '多项选择？',
            multi_select: true,
            allow_other: true,
            options: [{ label: '1' }, { label: '2' }, { label: '3' }],
          },
        ],
      },
      undefined,
    );
  });

  it('normalizes present_plan and distinguishes approved vs revise decisions', async () => {
    const askPlan = vi
      .fn()
      .mockResolvedValueOnce({
        question_id: 'q-plan-1',
        answers: [
          {
            question_id: 'plan_decision',
            question: 'Proceed with this build plan?',
            selected: ['approve'],
          },
        ],
      })
      .mockResolvedValueOnce({
        question_id: 'q-plan-2',
        answers: [
          {
            question_id: 'plan_decision',
            question: 'Proceed with this build plan?',
            selected: ['revise'],
            other_text: '请增加按部门筛选',
          },
        ],
      });

    const tool = buildPresentPlanTool(askPlan);
    expect(tool.name).toBe('present_plan');

    const approvedRes = await tool.execute(
      'tc-plan-1',
      {
        title: '库存看板构建方案',
        summary: '分为顶部 KPI、筛选栏和明细表三部分。',
        steps: ['绑定库存主数据集', '搭建页面与筛选栏', '验证页面并发布'],
        plan_markdown: '### 页面结构\n- KPI 卡片\n- 筛选列表',
      },
      undefined,
      undefined,
      {} as never,
    );

    expect(askPlan).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'plan',
        title: '库存看板构建方案',
        toolCallId: 'tc-plan-1',
        plan_summary: '分为顶部 KPI、筛选栏和明细表三部分。',
        plan_steps: ['绑定库存主数据集', '搭建页面与筛选栏', '验证页面并发布'],
      }),
      undefined,
    );
    expect(approvedRes.details).toMatchObject({
      status: 'approved',
      question_id: 'q-plan-1',
    });

    const reviseRes = await tool.execute(
      'tc-plan-2',
      {
        title: '修改后的库存看板方案',
        summary: '补充筛选字段后的方案',
        plan_markdown: '### 变更说明\n新增部门维度筛选。',
      },
      undefined,
      undefined,
      {} as never,
    );
    expect(reviseRes.details).toMatchObject({
      status: 'revise',
      question_id: 'q-plan-2',
      feedback: '请增加按部门筛选',
    });
  });

  it('normalizes and records execution step checklists with workbench_update_steps', async () => {
    expect(
      normalizeWorkbenchSteps({
        steps: [
          { title: '  安装依赖  ', status: 'done' },
          { title: '', status: 'pending' },
          { title: '构建页面', status: 'invalid_status' },
        ],
      }),
    ).toEqual([
      { title: '安装依赖', status: 'done' },
      { title: '构建页面', status: 'pending' },
    ]);

    const stepsTool = buildWorkbenchUpdateStepsTool();
    expect(stepsTool.name).toBe('workbench_update_steps');

    const res = await stepsTool.execute(
      'tc-steps-1',
      {
        steps: [
          { title: '绑定企业数据集', status: 'done' },
          { title: '搭建页面与交互', status: 'in_progress' },
          { title: '验证并发布', status: 'pending' },
        ],
      },
      undefined,
      undefined,
      {} as never,
    );

    expect(res.details).toEqual({
      steps: [
        { title: '绑定企业数据集', status: 'done' },
        { title: '搭建页面与交互', status: 'in_progress' },
        { title: '验证并发布', status: 'pending' },
      ],
      completed: 1,
      total: 3,
    });
  });

  it('hard-locks workbench-build tools to bound appId, omits workbench_create_app, and blocks cross-app writes', async () => {
    const invoke = vi.fn(async (operation: Record<string, unknown>) => ({ ok: true, echoed: operation }));
    const tools = buildWorkbenchBuildTools(invoke, { appId: 'app-a' });
    const names = tools.map((t) => t.name);

    expect(names).not.toContain('workbench_create_app');
    expect(names).toHaveLength(19);

    // Defaults to bound appId when appId param is omitted
    const writeTool = tools.find((t) => t.name === 'workbench_write_staging')!;
    await writeTool.execute('c1', { files: { 'App.tsx': 'x' } }, undefined, undefined, {} as never);
    expect(invoke).toHaveBeenCalledWith(
      { type: 'staging.write', appId: 'app-a', files: { 'App.tsx': 'x' } },
      undefined,
    );

    invoke.mockClear();
    const restrictedTools = [
      { name: 'workbench_inspect', args: { appId: 'app-b' } },
      { name: 'workbench_get_function', args: { appId: 'app-b', key: 'f' } },
      { name: 'workbench_sync_function', args: { appId: 'app-b', key: 'f', name: 'F', source_files: { 'index.ts': 'export default {}' } } },
      { name: 'workbench_delete_function', args: { appId: 'app-b', key: 'f' } },
      { name: 'workbench_test_function', args: { appId: 'app-b', key: 'f', input: {} } },
      { name: 'workbench_list_function_runs', args: { appId: 'app-b', key: 'f' } },
      { name: 'workbench_install_packages', args: { appId: 'app-b', packages: ['echarts'] } },
      { name: 'workbench_write_staging', args: { appId: 'app-b', edits: [{ path: 'App.tsx', oldText: 'a', newText: 'b' }] } },
      { name: 'workbench_verify', args: { appId: 'app-b' } },
      { name: 'workbench_publish', args: { appId: 'app-b' } },
      { name: 'workbench_git_revert', args: { appId: 'app-b', oid: 'abc123' } },
      { name: 'workbench_inspect_page', args: { appId: 'app-b' } },
    ];
    for (const item of restrictedTools) {
      const tool = tools.find((t) => t.name === item.name)!;
      await expect(tool.execute(`err-${item.name}`, item.args as never, undefined, undefined, {} as never)).rejects.toMatchObject({
        code: 'workbench_app_scope_violation',
      });
    }
    expect(invoke).not.toHaveBeenCalled();

    // Hides unrelated installed workbench IDs when bound to a specific app
    const contextMd = formatWorkbenchLiveContext({
      manifest: {
        activeAppId: 'app-a',
        apps: [
          { id: 'app-a', name: '应用A' },
          { id: 'app-b', name: '敏感应用B' },
        ],
      },
      app: {
        appId: 'app-a',
        files: { 'App.tsx': '' },
        ddl: [],
        samples: {},
        commits: [],
      },
    });
    expect(contextMd).toContain('app-a (应用A)');
    expect(contextMd).not.toContain('app-b');
    expect(contextMd).not.toContain('敏感应用B');
  });

  it('hard-locks workbench-copilot tools against cross-app access via explicit appId override', async () => {
    const invoke = vi.fn(async (operation: Record<string, unknown>) => ({ ok: true, echoed: operation }));
    const tools = buildWorkbenchCopilotTools(invoke, { appId: 'app-a' });

    const crossAppCalls = [
      { name: 'workbench_invoke_action', args: { appId: 'app-b', action: 'reset' } },
      { name: 'workbench_mutate_local_table', args: { appId: 'app-b', op: 'delete', table: 't', id: '1' } },
      { name: 'workbench_write_kv', args: { appId: 'app-b', key: 'k', value: 1 } },
      { name: 'workbench_read_kv', args: { appId: 'app-b', key: 'k' } },
      { name: 'workbench_query_dataset', args: { appId: 'app-b', datasetId: 'ds' } },
      { name: 'workbench_inspect_page', args: { appId: 'app-b' } },
    ];
    for (const item of crossAppCalls) {
      const tool = tools.find((t) => t.name === item.name)!;
      await expect(tool.execute(`err-${item.name}`, item.args as never, undefined, undefined, {} as never)).rejects.toMatchObject({
        code: 'workbench_app_scope_violation',
      });
    }
    expect(invoke).not.toHaveBeenCalled();
  });

  it('injects full app-level AGENTS.md into both build and copilot contexts without truncation', () => {
    const longBody = '口径规则：所有填报量单位均以箱计算。\n' + 'x'.repeat(4200);
    const liveMd = formatWorkbenchLiveContext({
      manifest: { activeAppId: 'app-a', apps: [{ id: 'app-a', name: '填报工作台' }] },
      app: {
        appId: 'app-a',
        files: { 'App.tsx': 'export default function App() {}', 'AGENTS.md': longBody },
        ddl: [],
        samples: {},
        commits: [],
      },
    });
    expect(liveMd).toContain('### App-Specific Instructions (AGENTS.md)');
    expect(liveMd).toContain('所有填报量单位均以箱计算');
    expect(liveMd).toContain(longBody);
    expect(liveMd).not.toContain('...[truncated]');

    const copilotMd = formatWorkbenchCopilotContext({
      appId: 'app-a',
      manifest: { apps: [{ id: 'app-a', name: '填报工作台' }] },
      app: {
        appId: 'app-a',
        files: { 'AGENTS.md': '优先汇总渠道总计划量（link_plan_qty）。' },
        ddl: [],
      },
    });
    expect(copilotMd).toContain('### App-Specific Instructions (AGENTS.md)');
    expect(copilotMd).toContain('优先汇总渠道总计划量（link_plan_qty）。');

    const emptyMd = formatWorkbenchCopilotContext({
      appId: 'app-a',
      app: { appId: 'app-a', files: { 'App.tsx': '' }, ddl: [] },
    });
    expect(emptyMd).not.toContain('App-Specific Instructions');
  });

  it('preserves full catalog under limit and keeps all datasets and Entity Relations without truncation when compressed', () => {
    const buildDatasetSection = (index: number, fieldCount: number) => {
      const fields = Array.from({ length: fieldCount }, (_, f) =>
        `  - \`col_${index}_${f}\`（字段${f}，\`string\`）`,
      ).join('\n');
      return [
        `## 数据集_${index} (\`ds_${index}\`)`,
        `第 ${index} 张业务明细表`,
        '- 允许操作：read',
        '- 留存策略（cache_policy）：`no_store`（严禁落盘，仅允许 `useDatasetQuery` 实时内存读取）',
        `- 字段清单：\n${fields}`,
      ].join('\n');
    };

    const smallCatalog = [
      '# 业务数据目录（Data Catalog）',
      '',
      buildDatasetSection(1, 3),
      buildDatasetSection(2, 3),
      '## 数据集关联关系（Entity Relations）',
      '- `ds_2.parent_id` -> `ds_1.id`（N:1 · 所属主档）',
    ].join('\n\n');

    expect(formatDataCatalogForContext(smallCatalog, 12000)).toBe(smallCatalog);

    const largeDatasets = Array.from({ length: 12 }, (_, idx) => buildDatasetSection(idx + 1, 24));
    const largeCatalog = [
      '# 业务数据目录（Data Catalog）\n\n- 工厂/组织：MotusAI Seed Edge',
      ...largeDatasets,
      '## 数据集关联关系（Entity Relations）\n\n- `ds_12.parent_id` -> `ds_1.id`（N:1 · 跨表主键）',
    ].join('\n\n');

    // Level 1 compression (> 3500 chars, <= 7000 chars won't matter if level 1 fits under 2x)
    const compactL1 = formatDataCatalogForContext(largeCatalog, 4500);
    expect(compactL1).toContain('## 数据集_1 (`ds_1`)');
    expect(compactL1).toContain('## 数据集_12 (`ds_12`)');
    expect(compactL1).toContain('cache_policy');
    expect(compactL1).toContain('等 24 个');
    expect(compactL1).toContain('## 数据集关联关系（Entity Relations）');
    expect(compactL1).toContain('`ds_12.parent_id` -> `ds_1.id`');

    // Level 2 fallback when level 1 exceeds 2 * maxChars
    const compactL2 = formatDataCatalogForContext(largeCatalog, 600);
    expect(compactL2).toContain('## 数据集_1 (`ds_1`)');
    expect(compactL2).toContain('## 数据集_12 (`ds_12`)');
    expect(compactL2).toContain('- 字段数：24');
    expect(compactL2).toContain('## 数据集关联关系（Entity Relations）');
    expect(compactL2).toContain('`ds_12.parent_id` -> `ds_1.id`');

    const liveWithLargeCatalog = formatWorkbenchLiveContext({
      manifest: { apps: [] },
      dataCatalogMd: largeCatalog,
    });
    expect(liveWithLargeCatalog).toContain('### Authorized Data Catalog');
    expect(liveWithLargeCatalog).toContain('## 数据集_12 (`ds_12`)');
    expect(liveWithLargeCatalog).toContain('`ds_12.parent_id` -> `ds_1.id`');

    const copilotWithLargeCatalog = formatWorkbenchCopilotContext({
      appId: 'app-a',
      dataCatalogMd: largeCatalog,
    });
    expect(copilotWithLargeCatalog).toContain('### Authorized Data Catalog');
    expect(copilotWithLargeCatalog).toContain('## 数据集_12 (`ds_12`)');
    expect(copilotWithLargeCatalog).toContain('`ds_12.parent_id` -> `ds_1.id`');
  });

  it('separates session-invariant static context from per-turn dynamic state and forwards files filter on workbench_inspect', async () => {
    const inspection = {
      manifest: {
        activeAppId: 'quality-daily',
        apps: [{ id: 'quality-daily', name: '质量日报' }],
      },
      app: {
        appId: 'quality-daily',
        fileList: ['App.tsx', 'schema.ts'],
        files: { 'meta.json': JSON.stringify({ description: '日报工具', datasets: ['mes.work_orders'] }) },
        ddl: ['CREATE TABLE notes (id TEXT PRIMARY KEY)'],
        samples: {},
        commits: [{ oid: 'abcdef1234567890', message: 'feat: init' }],
        lastRuntimeError: {
          message: 'TypeError: x is not a function',
          timestamp: '2026-12-02T00:00:00Z',
        },
      },
      dataCatalogMd: '# Catalog',
      uiCatalogMd: `${'# UI\n'}${'- ComponentA\n'.repeat(220)}`,
    };

    const staticMd = formatWorkbenchStaticContext(inspection);
    expect(staticMd).toContain('- Active Target App ID: quality-daily');
    expect(staticMd).not.toContain('abcdef1');
    expect(staticMd).not.toContain('x is not a function');
    expect(staticMd).not.toContain('CREATE TABLE notes');
    expect(staticMd.length).toBeGreaterThan(2100);

    const turnState = formatWorkbenchTurnState(inspection, 'build');
    expect(turnState.startsWith('<workbench_turn_state>')).toBe(true);
    expect(turnState.endsWith('</workbench_turn_state>')).toBe(true);
    expect(turnState).toContain('quality-daily (质量日报)');
    expect(turnState).toContain('abcdef1 feat: init');
    expect(turnState).toContain('TypeError: x is not a function');

    const invoke = vi.fn(async () => ({ ok: true }));
    const tools = buildWorkbenchBuildTools(invoke, { appId: 'quality-daily' });
    const inspectTool = tools.find((tool) => tool.name === 'workbench_inspect')!;
    await inspectTool.execute('call-inspect-files', { files: ['App.tsx'] }, undefined, undefined, {} as never);
    expect(invoke).toHaveBeenCalledWith(
      { type: 'app.inspect', appId: 'quality-daily', files: ['App.tsx'] },
      undefined,
    );

    await inspectTool.execute(
      'call-inspect-symbols',
      { runtimeSymbols: ['DataTable', 'useItems'] },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenLastCalledWith(
      { type: 'app.inspect', appId: 'quality-daily', runtimeSymbols: ['DataTable', 'useItems'] },
      undefined,
    );

    await expect(
      inspectTool.execute(
        'call-inspect-cross-app',
        { appId: 'app-b', runtimeSymbols: ['DataTable'] },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toMatchObject({ code: 'workbench_app_scope_violation' });
  });

  it('keeps static UI catalog under budget, emits explicit truncation notice if exceeded, and extracts exact _runtime/*.d.ts declarations progressively', () => {
    // Budget guard on first-party static index
    expect(WORKBENCH_UI_CATALOG_MD.length).toBeLessThanOrEqual(4000);

    const normal = formatUiCatalogForContext(WORKBENCH_UI_CATALOG_MD);
    expect(normal).toContain(WORKBENCH_UI_CATALOG_MD.trim());
    expect(normal).toContain('workbench_inspect({ runtimeSymbols:');
    expect(normal).not.toContain('已截断');

    const oversized = `${'# UI Catalog\n'}${Array.from({ length: 180 }, (_, idx) => `- Component_${idx}: ${'x'.repeat(40)}`).join('\n')}`;
    const bounded = formatUiCatalogForContext(oversized, 6000);
    expect(bounded).toContain('[已截断：UI 目录仅展示前');
    expect(bounded).toContain('/181 行（省略');
    expect(bounded).toContain('includeUiCatalog: true');
    expect(bounded).toContain('runtimeSymbols');

    const dtsFiles = {
      'workbench-ui.d.ts': WORKBENCH_UI_DTS,
      'workbench-sdk.d.ts': WORKBENCH_SDK_DTS,
    };

    const dataTableLookup = extractRuntimeSymbolDeclarations(dtsFiles, ['DataTable']);
    expect(dataTableLookup.notFound).toEqual([]);
    const uiDecl = dataTableLookup.matched.find((item) => item.file === 'workbench-ui.d.ts')!;
    expect(uiDecl.symbols).toContain('DataTable');
    expect(uiDecl.symbols).toContain('ColumnDef');
    expect(uiDecl.symbols).toContain('DataTablePaginationConfig');

    const comboAndChartLookup = extractRuntimeSymbolDeclarations(dtsFiles, ['Combobox', 'BarChart']);
    const comboSymbols = comboAndChartLookup.matched.find((item) => item.file === 'workbench-ui.d.ts')!.symbols;
    expect(comboSymbols).toEqual(
      expect.arrayContaining(['Combobox', 'ComboboxProps', 'ComboboxOption', 'BarChart', 'BarChartProps', 'ChartSeries']),
    );

    const sdkLookup = extractRuntimeSymbolDeclarations(dtsFiles, ['useItems', 'useItemMutation', 'useFunction']);
    const sdkSymbols = sdkLookup.matched.find((item) => item.file === 'workbench-sdk.d.ts')!.symbols;
    expect(sdkSymbols).toEqual(
      expect.arrayContaining(['useItems', 'useItemMutation', 'useFunction', 'ItemsQuery', 'EdgeFilter']),
    );

    const compoundLookup = extractRuntimeSymbolDeclarations(dtsFiles, ['Select']);
    const selectSymbols = compoundLookup.matched[0]!.symbols;
    expect(selectSymbols).toEqual(expect.arrayContaining(['Select', 'SelectTrigger', 'SelectItem']));

    const alertLookup = extractRuntimeSymbolDeclarations(dtsFiles, ['Alert']);
    const alertSymbols = alertLookup.matched[0]!.symbols;
    expect(alertSymbols).toContain('Alert');
    expect(alertSymbols).not.toContain('AlertDialog');

    const unknownLookup = extractRuntimeSymbolDeclarations(dtsFiles, ['NonExistentDataGridWidget', 'DataTabl']);
    expect(unknownLookup.notFound).toEqual(['NonExistentDataGridWidget', 'DataTabl']);
    expect(unknownLookup.suggestions?.DataTabl).toContain('DataTable');

    const cappedLookup = extractRuntimeSymbolDeclarations(
      dtsFiles,
      ['DataTable', 'Combobox', 'BarChart', 'LineChart', 'PieChart', 'useItems'],
      400,
    );
    expect(cappedLookup.truncated).toBe(true);
    expect(cappedLookup.notice).toContain('400');
    expect(cappedLookup.notice).toContain('workbench_inspect');

    // Sync check: every declared Lucide icon (and its *Icon alias) must exist in the installed lucide-react runtime
    expect(LUCIDE_CANONICAL_ICON_NAMES.length).toBeGreaterThan(1500);
    for (const highFreq of ['RotateCcw', 'ArrowUpRight', 'ArrowDownRight', 'Minus', 'TrendingUp', 'Calendar', 'Package']) {
      expect(LUCIDE_CANONICAL_ICON_NAMES).toContain(highFreq);
    }
    const lucideExports = lucideReact as Record<string, unknown>;
    for (const iconName of LUCIDE_CANONICAL_ICON_NAMES) {
      expect(iconName in lucideExports).toBe(true);
      expect(`${iconName}Icon` in lucideExports).toBe(true);
    }

    const lucideLookup = extractRuntimeSymbolDeclarations(
      { ...dtsFiles, 'workbench-react.d.ts': WORKBENCH_REACT_DTS },
      ['RotateCcw', 'DataTable'],
    );
    expect(lucideLookup.notFound).toEqual([]);
    expect(lucideLookup.matched.find((m) => m.file === 'workbench-react.d.ts')?.symbols).toEqual(
      expect.arrayContaining(['RotateCcw', 'LucideIcon', 'LucideProps']),
    );
    expect(lucideLookup.matched.find((m) => m.file === 'workbench-ui.d.ts')?.symbols).toContain('DataTable');
  });

  it('supports summary, vision screenshot, and non-vision degradation for workbench_inspect_page without leaking base64 into details', async () => {
    const sampleSummary = {
      available: true,
      appId: 'app-vis',
      sections: [{ key: 'overview', title: '概览' }],
      health: { isBlank: false, hasHorizontalOverflow: false, consoleErrorCount: 0, rpcErrorCount: 0 },
      visual: { captured: true, width: 800, height: 600 },
    };
    const invoke = vi.fn(async (operation: Record<string, unknown>) => {
      if (operation.includeVisual) {
        return {
          summary: sampleSummary,
          screenshot: {
            data: '/9j/4AAQSkZJRgABAQAAAQABAAD/',
            mimeType: 'image/jpeg',
            width: 800,
            height: 600,
          },
        };
      }
      return {
        summary: {
          ...sampleSummary,
          visual: undefined,
        },
      };
    });

    const visionBuildTools = buildWorkbenchBuildTools(invoke, { appId: 'app-vis', supportsImageInput: true });
    const inspectToolVision = visionBuildTools.find((t) => t.name === 'workbench_inspect_page')!;

    // 1. Default summary mode
    const summaryRes = await inspectToolVision.execute('call-sum', {}, undefined, undefined, {} as never);
    expect(invoke).toHaveBeenCalledWith(
      { type: 'page.inspect', appId: 'app-vis', includeVisual: false },
      undefined,
    );
    expect(summaryRes.content).toHaveLength(1);

    // 2. Visual mode with vision-capable model returns image block in content but omits base64 from details
    const visualRes = await inspectToolVision.execute(
      'call-vis',
      { mode: 'visual', selector: '#kpi-row' },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenCalledWith(
      { type: 'page.inspect', appId: 'app-vis', includeVisual: true, selector: '#kpi-row' },
      undefined,
    );
    expect(visualRes.content).toHaveLength(2);
    expect(visualRes.content[1]).toEqual({
      type: 'image',
      data: '/9j/4AAQSkZJRgABAQAAAQABAAD/',
      mimeType: 'image/jpeg',
    });
    expect(JSON.stringify(visualRes.details)).not.toContain('/9j/4AAQ');

    // 3. Visual mode with non-vision model degrades cleanly to summary with model_unsupported marker
    const textCopilotTools = buildWorkbenchCopilotTools(invoke, { appId: 'app-vis', supportsImageInput: false });
    const inspectToolTextOnly = textCopilotTools.find((t) => t.name === 'workbench_inspect_page')!;
    const fallbackRes = await inspectToolTextOnly.execute('call-novis', { mode: 'visual' }, undefined, undefined, {} as never);
    expect(invoke).toHaveBeenLastCalledWith(
      { type: 'page.inspect', appId: 'app-vis', includeVisual: false },
      undefined,
    );
    expect(fallbackRes.content).toHaveLength(1);
    expect((fallbackRes.details as { visual?: { captured?: boolean; reason?: string } }).visual).toMatchObject({
      captured: false,
      reason: 'model_unsupported',
    });
  });

  it('uses level-3 1-line index for large enterprise catalogs while keeping bound datasets detailed and workbench_inspect details slim', async () => {
    const sections = Array.from({ length: 144 }, (_, idx) => {
      const id = idx < 8 ? `epl_sap_table_${idx}` : `other_dataset_${idx}`;
      const fields = Array.from({ length: 18 }, (__, f) => `  - \`col_${idx}_${f}\`（字段${f}，\`string\`）`).join('\n');
      return [
        `## 企业表_${idx} (\`${id}\`)`,
        `- 描述：企业第 ${idx} 张同步数据集`,
        '- 允许操作：read, aggregate',
        `- 字段清单：\n${fields}`,
      ].join('\n');
    });
    const rels = Array.from({ length: 120 }, (_, idx) =>
      idx === 0
        ? '- `epl_sap_table_1.order_id` -> `epl_sap_table_0.id`（N:1 · 主表关联）'
        : `- \`other_dataset_${idx}.ref_id\` -> \`other_dataset_${(idx + 1) % 140}.id\`（N:1 · 辅助关联）`,
    ).join('\n');

    const megaCatalog = [
      '# 业务数据目录（Data Catalog）',
      ...sections,
      `## 数据集关联关系（Entity Relations）\n\n${rels}`,
    ].join('\n\n');

    expect(megaCatalog.length).toBeGreaterThan(80_000);
    const compacted = formatDataCatalogForContext(megaCatalog, 12000, {
      priorityDatasetIds: ['epl_sap_table_0', 'epl_sap_table_1'],
    });

    expect(compacted.length).toBeLessThan(24_000);
    expect(compacted).toContain('### 当前工作台关联数据集详情（2 张）');
    expect(compacted).toContain('`col_0_0`');
    expect(compacted).toContain('`col_1_0`');
    expect(compacted).toContain('### 其他可用企业数据集索引（共 142 张');
    expect(compacted).toContain('`other_dataset_143` — 企业表_143');
    expect(compacted).toContain('`epl_sap_table_1.order_id` -> `epl_sap_table_0.id`');

    const invoke = vi.fn(async () => ({
      manifest: { activeAppId: 'epl-fork', apps: [{ id: 'epl-fork', name: 'EPL' }] },
      app: {
        appId: 'epl-fork',
        fileList: ['App.tsx', 'schema.ts'],
        files: { 'App.tsx': 'export default function App() {}' },
        edgeCatalog: {
          managed_collections: [{ key: 'wb_12345678.planning_version' }],
          functions: [],
          catalog_functions: [],
        },
      },
    }));
    const buildTools = buildWorkbenchBuildTools(invoke, { appId: 'epl-fork' });
    const inspectTool = buildTools.find((t) => t.name === 'workbench_inspect')!;
    const inspectRes = await inspectTool.execute('call-slim', {}, undefined, undefined, {} as never);
    expect(inspectRes.details).toEqual({
      app: { appId: 'epl-fork' },
      fileCount: 2,
      managedCollectionCount: 1,
      functionCount: 0,
      catalogFunctionCount: 0,
    });
    expect(JSON.stringify(inspectRes.details)).not.toContain('export default function App');
  });

  it('reads large source files without 24k truncation via workbench_read_file and keeps workbench_inspect valid JSON', async () => {
    const hugeLines = Array.from({ length: 700 }, (_, i) => `export const line_${i + 1} = "${'a'.repeat(50)}";`);
    const hugeContent = hugeLines.join('\n');
    expect(hugeContent.length).toBeGreaterThan(35_000);

    const invoke = vi.fn(async (op: Record<string, unknown>) => {
      if (op.type === 'app.read_file') {
        return {
          appId: 'epl-fork',
          path: 'App.tsx',
          source: 'upstream',
          totalLines: 1400,
          totalChars: 75_000,
          startLine: 1,
          endLine: 700,
          hasMore: true,
          nextStartLine: 701,
          lines: hugeLines,
        };
      }
      if (op.type === 'app.inspect') {
        return {
          app: {
            appId: 'epl-fork',
            fileList: ['App.tsx', 'meta.json'],
            files: {
              'meta.json': '{"id":"epl-fork"}',
              'App.tsx': 'x'.repeat(50_000),
            },
            stagingFiles: {},
          },
        };
      }
      return { ok: true };
    });

    const tools = buildWorkbenchBuildTools(invoke, { appId: 'epl-fork' });
    const readTool = tools.find((t) => t.name === 'workbench_read_file')!;
    const readRes = await readTool.execute(
      'call-read-huge',
      { path: 'App.tsx', source: 'upstream', startLine: 1, endLine: 700 },
      undefined,
      undefined,
      {} as never,
    );

    const textBlock = readRes.content[0];
    const readText = textBlock && 'text' in textBlock ? textBlock.text : '';
    expect(readText.length).toBeGreaterThan(35_000);
    expect(readText).not.toContain('[truncated]');
    expect(readText).toContain('File: App.tsx (source: upstream, lines 1-700 of 1400, 75000 chars)');
    expect(readText).toContain('startLine: 701');
    expect(readText).toContain('700 | export const line_700');
    expect(readRes.details).toEqual({
      appId: 'epl-fork',
      path: 'App.tsx',
      source: 'upstream',
      startLine: 1,
      endLine: 700,
      totalLines: 1400,
      totalChars: 75_000,
      hasMore: true,
    });

    const inspectTool = tools.find((t) => t.name === 'workbench_inspect')!;
    const inspectRes = await inspectTool.execute(
      'call-inspect-oversize',
      { files: ['App.tsx', 'meta.json'] },
      undefined,
      undefined,
      {} as never,
    );
    const inspectBlock = inspectRes.content[0];
    const inspectText = inspectBlock && 'text' in inspectBlock ? inspectBlock.text : '';
    const parsedInspect = JSON.parse(inspectText) as {
      app: { files: Record<string, string> };
    };
    expect(parsedInspect.app.files['meta.json']).toBe('{"id":"epl-fork"}');
    expect(parsedInspect.app.files['App.tsx']).toContain('workbench_read_file');

    const writeTool = tools.find((t) => t.name === 'workbench_write_staging')!;
    await writeTool.execute(
      'call-write-delete',
      { files: { 'App.tsx': 'updated' }, deleteFiles: ['src/old.ts'] },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'staging.write',
        appId: 'epl-fork',
        files: { 'App.tsx': 'updated' },
        deleteFiles: ['src/old.ts'],
      },
      undefined,
    );
  });

  it('injects custom copilot persona and bounded domain instructions from copilotState.copilot', () => {
    const oversizedInstructions = `保留热收缩炉已锁工单。${'X'.repeat(9_000)}TAIL_SHOULD_TRUNCATE`;
    const md = formatWorkbenchCopilotContext({
      appId: 'app-presched',
      manifest: { apps: [{ id: 'app-presched', name: '预排产沙盘' }] },
      app: { appId: 'app-presched', files: { 'meta.json': '{}' }, ddl: [] },
      copilotState: {
        actions: [{ name: 'sample.run', description: 'Run sample action' }],
        context: {},
        copilot: {
          name: '预排产策略助理',
          badge: '六维联审',
          instructions: oversizedInstructions,
        },
      },
    });
    expect(md).toContain('never expose internal action IDs, tool names, enum identifiers, or raw parameter keys');
    expect(md).toContain('- Custom Copilot Persona: 预排产策略助理 [六维联审]');
    expect(md).toContain('### Workbench Copilot Domain Instructions');
    expect(md).toContain('保留热收缩炉已锁工单。');
    expect(md).toContain('read-only enterprise dataset, and destructive confirmation rules remain strictly enforced');
    expect(md).not.toContain('TAIL_SHOULD_TRUNCATE');

    const plainMd = formatWorkbenchCopilotContext({
      appId: 'app-presched',
      copilotState: { actions: [], context: {}, copilot: null },
    });
    expect(plainMd).not.toContain('Custom Copilot Persona');
    expect(plainMd).not.toContain('Workbench Copilot Domain Instructions');
  });

  it('routes workbench_preview_dataset to edge.command items.query for managed collection keys and clamps limit 1..5', async () => {
    const invoke = vi.fn(async () => ({ rows: [{ id: '1', score: 96 }] }));
    const tools = buildWorkbenchBuildTools(invoke, { appId: 'e2e-app' });
    const previewTool = tools.find((t) => t.name === 'workbench_preview_dataset')!;

    await previewTool.execute(
      'call-preview-plg',
      {
        datasetId: 'plg_plugin_storage_pro_a3cff0.equipment_inspections',
        limit: 20,
        sort: [{ field: 'inspection_no', direction: 'desc' }],
      },
      undefined,
      undefined,
      {} as never,
    );

    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'edge.command',
        appId: 'e2e-app',
        command: {
          type: 'items.query',
          collection: 'plg_plugin_storage_pro_a3cff0.equipment_inspections',
          query: {
            limit: 5,
            include_total: true,
            sort: [{ field: 'inspection_no', dir: 'desc' }],
          },
        },
      },
      undefined,
    );

    await previewTool.execute(
      'call-preview-org',
      {
        datasetId: 'org.mold_machine_maps',
        limit: 3,
      },
      undefined,
      undefined,
      {} as never,
    );

    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'edge.command',
        appId: 'e2e-app',
        command: {
          type: 'items.query',
          collection: 'org.mold_machine_maps',
          query: {
            limit: 3,
            include_total: true,
          },
        },
      },
      undefined,
    );

    await previewTool.execute(
      'call-preview-ext',
      { datasetId: 'mes.work_orders', limit: 3 },
      undefined,
      undefined,
      {} as never,
    );

    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'dataset.preview',
        datasetId: 'mes.work_orders',
        limit: 3,
      },
      undefined,
    );
  });

  it('normalizes limit alias to page_size on workbench_query_dataset and documents join types', async () => {
    const invoke = vi.fn(async () => ({ rows: [], total: 0, has_more: false }));
    const tools = buildWorkbenchCopilotTools(invoke, { appId: 'epl-planning' });
    const queryTool = tools.find((t) => t.name === 'workbench_query_dataset')!;

    const joinsProp = (queryTool.parameters as unknown as { properties: Record<string, { items?: { properties?: Record<string, { description?: string }> } }> }).properties.joins;
    expect(joinsProp?.items?.properties?.type?.description).toContain('left');

    await queryTool.execute(
      'call-query-limit-alias',
      {
        datasetId: 'epl_sap_snap_routing',
        joins: [
          {
            dataset: 'epl_sap_snap_item',
            as: 'itm',
            type: 'inner',
            on: [{ left_field: 'item', right_field: 'item' }],
          },
        ],
        limit: 500,
      },
      undefined,
      undefined,
      {} as never,
    );

    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'dataset.query',
        appId: 'epl-planning',
        datasetId: 'epl_sap_snap_routing',
        query: {
          joins: [
            {
              dataset: 'epl_sap_snap_item',
              as: 'itm',
              type: 'inner',
              on: [{ left_field: 'item', right_field: 'item' }],
            },
          ],
          page_size: 500,
        },
      },
      undefined,
    );
  });

  it('serializes 250-row query results compactly without 24k truncation and safely caps >48k pages with valid JSON', async () => {
    const rows250 = Array.from({ length: 250 }, (_, idx) => ({
      plant: '3101',
      resource_id: `MC_${String(idx).padStart(3, '0')}`,
      'mc.mfg_proc': '0018',
      'mc.sheet_name': 'Heading',
      materials: String(idx + 1),
      routing_rows: String((idx + 1) * 2),
    }));
    const invoke250 = vi.fn(async () => ({
      dataset_id: 'epl_sap_snap_routing',
      rows: rows250,
      total: 250,
      has_more: false,
      page: 1,
      page_size: 500,
    }));
    const tools250 = buildWorkbenchCopilotTools(invoke250, { appId: 'epl-planning' });
    const query250 = tools250.find((t) => t.name === 'workbench_query_dataset')!;
    const res250 = await query250.execute(
      'call-250',
      { datasetId: 'epl_sap_snap_routing', page_size: 500 },
      undefined,
      undefined,
      {} as never,
    );
    const text250 = res250.content[0] && 'text' in res250.content[0] ? res250.content[0].text : '';
    expect(text250).not.toContain('...[truncated]');
    const parsed250 = JSON.parse(text250) as { rows: unknown[]; total: number; output_truncated?: boolean };
    expect(parsed250.rows).toHaveLength(250);
    expect(parsed250.total).toBe(250);
    expect(parsed250.output_truncated).toBeUndefined();

    const rows500Wide = Array.from({ length: 500 }, (_, idx) => ({
      plant: '3101',
      resource_id: `WIDE_${idx}`,
      description: 'X'.repeat(160),
    }));
    const invoke500 = vi.fn(async () => ({
      dataset_id: 'epl_sap_snap_routing',
      rows: rows500Wide,
      total: 500,
      has_more: false,
      page: 1,
      page_size: 500,
    }));
    const tools500 = buildWorkbenchCopilotTools(invoke500, { appId: 'epl-planning' });
    const query500 = tools500.find((t) => t.name === 'workbench_query_dataset')!;
    const res500 = await query500.execute(
      'call-500-wide',
      { datasetId: 'epl_sap_snap_routing', page_size: 500 },
      undefined,
      undefined,
      {} as never,
    );
    const text500 = res500.content[0] && 'text' in res500.content[0] ? res500.content[0].text : '';
    expect(text500).not.toContain('...[truncated]');
    expect(text500.length).toBeLessThanOrEqual(48_000);
    const parsed500 = JSON.parse(text500) as {
      rows: unknown[];
      total: number;
      has_more: boolean;
      output_truncated: boolean;
      returned_rows_in_output: number;
      omitted_rows_in_output: number;
      pagination_hint: string;
    };
    expect(parsed500.output_truncated).toBe(true);
    expect(parsed500.total).toBe(500);
    expect(parsed500.has_more).toBe(false);
    expect(parsed500.rows).toHaveLength(parsed500.returned_rows_in_output);
    expect(parsed500.returned_rows_in_output + parsed500.omitted_rows_in_output).toBe(500);
    expect(parsed500.pagination_hint).toContain('page_size');
  });

  it('allows read-only inspection only for whitelisted full_source references and blocks view_only & writes', async () => {
    const invoke = vi.fn(async (operation: Record<string, unknown>) => {
      if (operation.type === 'reference.read_file') {
        return {
          appId: operation.appId || operation.cloudWorkbenchId || 'ref',
          path: operation.path,
          source: 'reference',
          totalLines: 10,
          totalChars: 120,
          startLine: 1,
          endLine: 10,
          hasMore: false,
          nextStartLine: null,
          lines: ['export function App() { return null; }'],
        };
      }
      return { ok: true, echoed: operation.type };
    });

    const tools = buildWorkbenchBuildTools(invoke, {
      appId: 'fusion-app',
      referencedWorkbenches: [
        {
          refId: 'local:epl-plan',
          source: 'local',
          appId: 'epl-plan',
          name: 'EPL 排产',
          permission: 'owner',
          access: 'full_source',
        },
        {
          refId: 'cloud:wb-resume@com.motusai.seed.edge',
          source: 'cloud',
          cloudWorkbenchId: 'wb-resume',
          providerPluginId: 'com.motusai.seed.edge',
          name: '简历筛选库',
          permission: 'allow_fork',
          access: 'full_source',
        },
        {
          refId: 'cloud:wb-readonly@com.motusai.seed.edge',
          source: 'cloud',
          cloudWorkbenchId: 'wb-readonly',
          providerPluginId: 'com.motusai.seed.edge',
          name: '仅可用财务表',
          permission: 'view_only',
          access: 'data_and_api_only',
        },
      ],
    });

    const inspectTool = tools.find((t) => t.name === 'workbench_inspect')!;
    const readTool = tools.find((t) => t.name === 'workbench_read_file')!;
    const getFnTool = tools.find((t) => t.name === 'workbench_get_function')!;
    const writeTool = tools.find((t) => t.name === 'workbench_write_staging')!;

    await inspectTool.execute('c-ins-local', { appId: 'epl-plan', files: ['meta.json'] }, undefined, undefined, {} as never);
    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'reference.inspect',
        source: 'local',
        appId: 'epl-plan',
        includeSource: true,
        files: ['meta.json'],
      },
      undefined,
    );

    await readTool.execute('c-read-cloud', { appId: 'wb-resume', path: 'App.tsx', startLine: 1 }, undefined, undefined, {} as never);
    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'reference.read_file',
        source: 'cloud',
        cloudWorkbenchId: 'wb-resume',
        providerPluginId: 'com.motusai.seed.edge',
        path: 'App.tsx',
        startLine: 1,
      },
      undefined,
    );

    await getFnTool.execute('c-fn-cloud', { appId: 'wb-resume', key: 'wb_abc.sync' }, undefined, undefined, {} as never);
    expect(invoke).toHaveBeenLastCalledWith(
      {
        type: 'function.get',
        cloudWorkbenchId: 'wb-resume',
        providerPluginId: 'com.motusai.seed.edge',
        key: 'wb_abc.sync',
      },
      undefined,
    );

    await expect(
      readTool.execute('c-read-viewonly', { appId: 'wb-readonly', path: 'App.tsx' }, undefined, undefined, {} as never),
    ).rejects.toMatchObject({ code: 'reference_source_forbidden' });

    await expect(
      getFnTool.execute('c-fn-viewonly', { appId: 'wb-readonly', key: 'wb_ro.fn' }, undefined, undefined, {} as never),
    ).rejects.toMatchObject({ code: 'reference_source_forbidden' });

    await expect(
      readTool.execute('c-read-unlisted', { appId: 'other-secret-app', path: 'App.tsx' }, undefined, undefined, {} as never),
    ).rejects.toMatchObject({ code: 'workbench_app_scope_violation' });

    await expect(
      writeTool.execute(
        'c-write-ref',
        { appId: 'epl-plan', files: { 'App.tsx': 'export default function() {}' } },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toMatchObject({ code: 'workbench_app_scope_violation' });

    const catalogMd = [
      '### dataset_a',
      '- displayName: A',
      ...Array.from({ length: 120 }, (_, i) => `- extra_${i}: padding`),
      '### dataset_ref_extra',
      '- displayName: RefExtra',
    ].join('\n');
    const copilotCtx = formatWorkbenchCopilotStaticContext(
      { appId: 'fusion-app', dataCatalogMd: catalogMd },
      { extraPriorityDatasetIds: ['dataset_ref_extra'] },
    );
    expect(copilotCtx).toContain('dataset_ref_extra');

    const crossOrgInvoke = vi.fn(async (operation: Record<string, unknown>) => ({ ok: true, echoed: operation }));
    const copilotCrossTools = buildWorkbenchCopilotTools(crossOrgInvoke, {
      appId: 'current-app',
      referencedWorkbenches: [
        {
          refId: 'local:app-454h3ko',
          source: 'local',
          appId: 'app-454h3ko',
          providerPluginId: 'com.motusai.seed.edge.org-ed8f512e',
          name: '招聘简历库',
          permission: 'allow_fork',
          access: 'data_and_api_only',
          datasets: ['plg_resume_collector_62b487.resumes'],
          managedCollectionKeys: ['wb_6c24225c.notes'],
        },
      ],
    });
    expect(copilotCrossTools).toHaveLength(12);

    const previewCross = copilotCrossTools.find((t) => t.name === 'workbench_preview_dataset')!;
    await previewCross.execute('c-prev-x', { datasetId: 'plg_resume_collector_62b487.resumes' }, undefined, undefined, {} as never);
    expect(crossOrgInvoke).toHaveBeenLastCalledWith(
      {
        type: 'dataset.preview',
        appId: 'current-app',
        datasetId: 'plg_resume_collector_62b487.resumes',
        providerPluginId: 'com.motusai.seed.edge.org-ed8f512e',
      },
      undefined,
    );

    const queryCross = copilotCrossTools.find((t) => t.name === 'workbench_query_dataset')!;
    await queryCross.execute('c-qry-x', { datasetId: 'plg_resume_collector_62b487.resumes' }, undefined, undefined, {} as never);
    expect(crossOrgInvoke).toHaveBeenLastCalledWith(
      {
        type: 'dataset.query',
        appId: 'current-app',
        datasetId: 'plg_resume_collector_62b487.resumes',
        providerPluginId: 'com.motusai.seed.edge.org-ed8f512e',
        query: {},
      },
      undefined,
    );

    const localTableCross = copilotCrossTools.find((t) => t.name === 'workbench_query_local_table')!;
    await localTableCross.execute('c-tbl-x', { table: 'wb_6c24225c.notes' }, undefined, undefined, {} as never);
    expect(crossOrgInvoke).toHaveBeenLastCalledWith(
      {
        type: 'db.query',
        appId: 'current-app',
        table: 'wb_6c24225c.notes',
        providerPluginId: 'com.motusai.seed.edge.org-ed8f512e',
      },
      undefined,
    );

    // Passing whitelisted referenced appId to Copilot read-only data tools maps back to boundAppId + ref providerPluginId
    await previewCross.execute(
      'c-prev-ref-appid',
      { appId: 'app-454h3ko', datasetId: 'plg_resume_collector_62b487.resumes', limit: 3 },
      undefined,
      undefined,
      {} as never,
    );
    expect(crossOrgInvoke).toHaveBeenLastCalledWith(
      {
        type: 'dataset.preview',
        appId: 'current-app',
        datasetId: 'plg_resume_collector_62b487.resumes',
        providerPluginId: 'com.motusai.seed.edge.org-ed8f512e',
        limit: 3,
      },
      undefined,
    );

    // Passing unlisted foreign appId still throws workbench_app_scope_violation
    await expect(
      previewCross.execute(
        'c-prev-unlisted',
        { appId: 'unlisted-secret-app', datasetId: 'plg_resume_collector_62b487.resumes' },
        undefined,
        undefined,
        {} as never,
      ),
    ).rejects.toMatchObject({ code: 'workbench_app_scope_violation' });
  });

  it('omits live-page UI tools when buildWorkbenchCopilotTools runs in headless background consult mode', () => {
    const invoke = vi.fn(async () => ({ ok: true }));
    const interactiveNames = buildWorkbenchCopilotTools(invoke, { appId: 'wb-1' }).map((t) => t.name);
    const headlessNames = buildWorkbenchCopilotTools(invoke, { appId: 'wb-1', headless: true }).map((t) => t.name);

    expect(interactiveNames).toEqual(
      expect.arrayContaining(['workbench_list_actions', 'workbench_invoke_action', 'workbench_inspect_page']),
    );
    expect(headlessNames).not.toContain('workbench_list_actions');
    expect(headlessNames).not.toContain('workbench_invoke_action');
    expect(headlessNames).not.toContain('workbench_inspect_page');
    expect(headlessNames).toEqual(
      expect.arrayContaining(['workbench_preview_dataset', 'workbench_query_dataset', 'workbench_query_local_table']),
    );
  });
});

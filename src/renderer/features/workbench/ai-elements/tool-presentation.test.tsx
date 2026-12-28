// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../../i18n/resources';
import { ChainOfThought, type ChainOfThoughtStep } from './ChainOfThought';
import { MessageResponse, MessageToolbar, stripBlockedLocalFileLinks } from './Message';
import { WorkbenchAnsweredQuestionSummary } from '../WorkbenchQuestionCard';
import { extractExportedFileResult, WorkbenchExportFileCard } from '../WorkbenchExportFileCard';
import {
  PluginToolDisplayNamesProvider,
  formatWorkbenchToolTitle,
  getWorkbenchToolPresentation,
  summarizeWorkbenchToolOutcome,
} from './tool-presentation';

const BUILTIN_WORKBENCH_TOOLS = [
  'workbench_create_app',
  'workbench_inspect',
  'workbench_read_file',
  'workbench_inspect_page',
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
  'workbench_query_dataset',
  'workbench_list_actions',
  'workbench_invoke_action',
  'workbench_query_local_table',
  'workbench_mutate_local_table',
  'workbench_read_kv',
  'workbench_write_kv',
  'workbench_export_file',
  'workbench_sync_collection',
  'workbench_get_function',
  'workbench_sync_function',
  'workbench_delete_function',
  'workbench_test_function',
  'workbench_list_function_runs',
  'workbench_update_steps',
  'present_plan',
  'ask_user',
] as const;

afterEach(() => {
  cleanup();
});

describe('workbench tool presentation & i18n', () => {
  it('maps all 19 built-in tools to localized labels in zh-CN and en-US and falls back for unknown tools', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const en = i18next.createInstance();
    await en.init({ lng: 'en-US', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    for (const toolName of BUILTIN_WORKBENCH_TOOLS) {
      const pres = getWorkbenchToolPresentation(toolName);
      expect(pres.labelKey).toBeTruthy();

      const zhTitle = formatWorkbenchToolTitle(toolName, zh.t.bind(zh));
      const enTitle = formatWorkbenchToolTitle(toolName, en.t.bind(en));
      expect(zhTitle).not.toBe(toolName);
      expect(zhTitle).not.toBe(pres.labelKey);
      expect(enTitle).not.toBe(toolName);
      expect(enTitle).not.toBe(pres.labelKey);
    }

    expect(formatWorkbenchToolTitle('workbench_query_dataset', zh.t.bind(zh))).toBe('查询企业数据');
    expect(formatWorkbenchToolTitle('workbench_list_actions', zh.t.bind(zh))).toBe('查看页面可用操作');
    expect(formatWorkbenchToolTitle('workbench_query_dataset', en.t.bind(en))).toBe('Query enterprise data');
    expect(formatWorkbenchToolTitle('workbench_read_file', zh.t.bind(zh))).toBe('读取源码文件');
    expect(formatWorkbenchToolTitle('workbench_read_file', en.t.bind(en))).toBe('Read source file');
    expect(formatWorkbenchToolTitle('custom_erp_sync', zh.t.bind(zh))).toBe('custom_erp_sync');
    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_read_file',
        { path: 'App.tsx', startLine: 1, endLine: 400 },
        { path: 'App.tsx', startLine: 1, endLine: 400 },
        false,
        false,
        zh.t.bind(zh),
      ),
    ).toMatchObject({ target: 'App.tsx', badge: 'L1-400', failed: false });
  });

  it('keeps every tool registered in workbench-tools.mts localized in both zh-CN and en-US', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const en = i18next.createInstance();
    await en.init({ lng: 'en-US', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const workbenchToolsSource = readFileSync(
      resolve(process.cwd(), 'src/agent-runtime/workbench-tools.mts'),
      'utf8',
    );
    const definedNames = new Set<string>();
    for (const match of workbenchToolsSource.matchAll(
      /defineTool\(\{\s*name:\s*(?:'([a-z0-9_]+)'|"([a-z0-9_]+)"|(WORKBENCH_UPDATE_STEPS_TOOL_NAME))/g,
    )) {
      definedNames.add(match[1] || match[2] || 'workbench_update_steps');
    }

    expect(definedNames.size).toBeGreaterThanOrEqual(30);
    for (const toolName of definedNames) {
      const pres = getWorkbenchToolPresentation(toolName);
      expect(pres.labelKey, `Missing labelKey for ${toolName}`).toBeTruthy();

      const zhTitle = formatWorkbenchToolTitle(toolName, zh.t.bind(zh));
      const enTitle = formatWorkbenchToolTitle(toolName, en.t.bind(en));
      expect(zhTitle, `Unlocalized zh-CN title for ${toolName}`).not.toBe(toolName);
      expect(zhTitle).not.toBe(pres.labelKey);
      expect(enTitle, `Unlocalized en-US title for ${toolName}`).not.toBe(toolName);
      expect(enTitle).not.toBe(pres.labelKey);
    }
  });

  it('localizes and summarizes Edge collection & cloud function workbench tools cleanly', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const en = i18next.createInstance();
    await en.init({ lng: 'en-US', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    expect(formatWorkbenchToolTitle('workbench_sync_collection', zh.t.bind(zh))).toBe('同步云端业务表');
    expect(formatWorkbenchToolTitle('workbench_sync_function', zh.t.bind(zh))).toBe('部署云函数');
    expect(formatWorkbenchToolTitle('workbench_test_function', zh.t.bind(zh))).toBe('试运行云函数');
    expect(getWorkbenchToolPresentation('workbench_test_function').iconKey).toBe('icon:flask-conical');
    expect(getWorkbenchToolPresentation('browser_list_playbooks').iconKey).toBe('icon:scroll-text');
    expect(getWorkbenchToolPresentation('browser_run_playbook').iconKey).toBe('icon:scroll-text');
    expect(formatWorkbenchToolTitle('workbench_get_function', en.t.bind(en))).toBe('Read cloud function');
    expect(formatWorkbenchToolTitle('workbench_delete_function', en.t.bind(en))).toBe('Delete cloud function');
    expect(formatWorkbenchToolTitle('workbench_list_function_runs', en.t.bind(en))).toBe('View function runs');

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_sync_collection',
        { name: 'monthly_archive', display_name: '月报归档明细' },
        { collection: { name: 'monthly_archive', display_name: '月报归档明细' } },
        false,
        false,
        zh.t.bind(zh),
      ),
    ).toMatchObject({ target: '月报归档明细', badge: '', failed: false });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_sync_function',
        { key: 'export_monthly', name: '导出月报 Excel' },
        { function: { key: 'wb_1.export_monthly', name: '导出月报 Excel' }, version: { version: 3 } },
        false,
        false,
        zh.t.bind(zh),
        { developerMode: true },
      ),
    ).toMatchObject({ target: '导出月报 Excel', badge: 'v3', failed: false });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_test_function',
        { key: 'export_monthly', action: 'run' },
        { status: 'succeeded', duration_ms: 145 },
        false,
        false,
        zh.t.bind(zh),
      ),
    ).toMatchObject({ target: 'export_monthly.run', badge: '已通过', failed: false });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_test_function',
        { key: 'export_monthly' },
        { status: 'failed' },
        false,
        false,
        zh.t.bind(zh),
      ),
    ).toMatchObject({ target: 'export_monthly', badge: '未通过', failed: true });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_list_function_runs',
        { key: 'export_monthly' },
        { runs: [{ id: '1' }, { id: '2' }] },
        false,
        false,
        en.t.bind(en),
      ),
    ).toMatchObject({ target: 'export_monthly', badge: '2 runs', failed: false });
  });

  it('produces localized concise summaries for copilot tools in zh-CN and en-US', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const en = i18next.createInstance();
    await en.init({ lng: 'en-US', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_query_dataset',
        { datasetId: 'channel_demands' },
        { dataset_id: 'channel_demands', rows: [{ id: 1 }, { id: 2 }] },
        false,
        false,
        zh.t.bind(zh),
      ),
    ).toEqual({
      target: 'channel_demands',
      badge: '2 条',
      summary: 'channel_demands · 2 条',
      failed: false,
    });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_query_dataset',
        { datasetId: 'oms_channel_report_v1' },
        { dataset_id: 'oms_channel_report_v1', rows: [{ id: 1 }, { id: 2 }] },
        false,
        false,
        zh.t.bind(zh),
        { datasetDisplayNames: { oms_channel_report_v1: '渠道填报明细' } },
      ),
    ).toEqual({
      target: '渠道填报明细',
      badge: '2 条',
      summary: '渠道填报明细 · 2 条',
      failed: false,
    });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_list_actions',
        {},
        { actions: [{ name: 'setFilter' }, { name: 'saveDraft' }, { name: 'submit' }] },
        false,
        false,
        en.t.bind(en),
      ),
    ).toEqual({ target: '', badge: '3 actions', summary: '3 actions', failed: false });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_invoke_action',
        { action: 'saveDraft' },
        { ok: true },
        false,
        false,
        zh.t.bind(zh),
      ),
    ).toEqual({ target: 'saveDraft', badge: '', summary: 'saveDraft', failed: false });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_query_local_table',
        { table: 'drafts' },
        { rows: [{ id: 'a' }] },
        false,
        false,
        zh.t.bind(zh),
      ),
    ).toEqual({ target: 'drafts', badge: '1 条', summary: 'drafts · 1 条', failed: false });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_read_kv',
        { key: 'last_filter' },
        { value: '2026-11' },
        false,
        false,
        en.t.bind(en),
      ),
    ).toEqual({ target: 'last_filter', badge: '', summary: 'last_filter', failed: false });
  });

  it('renders single-line shimmer during thinking and hides thinking events once completed', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const en = i18next.createInstance();
    await en.init({ lng: 'en-US', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const pureThinkingSteps: ChainOfThoughtStep[] = [
      { kind: 'reasoning', id: 'r-only', text: '**Clarifying report quantities**', streaming: true },
    ];

    const { rerender, container } = render(
      <I18nextProvider i18n={en}>
        <ChainOfThought steps={pureThinkingSteps} isStreaming={true} startedAt={Date.now() - 12000} />
      </I18nextProvider>,
    );

    expect(screen.getByText(/Thinking for \d+s/)).toBeTruthy();
    expect(screen.queryByText(/Clarifying report quantities/)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();

    // Once pure thinking finishes without tool calls, nothing remains rendered.
    rerender(
      <I18nextProvider i18n={en}>
        <ChainOfThought
          steps={[{ kind: 'reasoning', id: 'r-only', text: '**Clarifying report quantities**', streaming: false }]}
          isStreaming={false}
          durationMs={12000}
        />
      </I18nextProvider>,
    );
    expect(container.innerHTML).toBe('');

    const mixedSteps: ChainOfThoughtStep[] = [
      { kind: 'reasoning', id: 'r-1', text: '先核对今天是否有新增或修改的渠道填报记录', streaming: false },
      { kind: 'reasoning', id: 'r-empty', text: '   ', streaming: false },
      {
        kind: 'tool',
        id: 'step-1',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-1',
          toolName: 'workbench_query_dataset',
          state: 'output-available',
          input: { datasetId: 'oms_channel_report_v1', filters: [{ field: 'updated_at', op: 'gte', value: '2026-11-28' }] },
          output: { dataset_id: 'oms_channel_report_v1', rows: [{ id: 1 }, { id: 2 }, { id: 3 }] },
        },
      },
      {
        kind: 'tool',
        id: 'step-2',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-2',
          toolName: 'workbench_query_dataset',
          state: 'output-available',
          input: { datasetId: 'oms_channel_report_v1', group_by: ['channel'] },
          output: { dataset_id: 'oms_channel_report_v1', rows: [{ channel: 'jd' }] },
        },
      },
      {
        kind: 'tool',
        id: 'step-3',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-3',
          toolName: 'workbench_query_dataset',
          state: 'output-available',
          input: { datasetId: 'oms_channel_report_v1' },
          output: { dataset_id: 'oms_channel_report_v1', rows: [] },
        },
      },
      {
        kind: 'tool',
        id: 'step-4',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-4',
          toolName: 'workbench_list_actions',
          state: 'output-available',
          input: {},
          output: { actions: [{ name: 'setMonth' }, { name: 'saveDraft' }] },
        },
      },
    ];

    render(
      <I18nextProvider i18n={zh}>
        <PluginToolDisplayNamesProvider developerMode={true}>
          <ChainOfThought
            steps={mixedSteps}
            durationMs={13000}
            datasetDisplayNames={{ oms_channel_report_v1: '渠道填报明细' }}
          />
        </PluginToolDisplayNamesProvider>
      </I18nextProvider>,
    );

    const toggle = screen.getByRole('button', { name: /用时 13s/ });
    fireEvent.click(toggle);

    // Completed timeline omits thinking events and only displays grouped tool steps.
    expect(screen.queryByText(/先核对今天/)).toBeNull();
    expect(screen.queryByText('查看思考过程')).toBeNull();

    // Consecutive 3 calls to the same dataset are merged with human display name & count badge
    const groupRow = screen.getByRole('button', { name: /查询企业数据.*渠道填报明细.*3 次/ });
    expect(screen.queryByText('oms_channel_report_v1')).toBeNull();
    expect(screen.queryByText('workbench_query_dataset')).toBeNull();

    // Expanding the group reveals individual sub-calls and row counts
    fireEvent.click(groupRow);
    expect(screen.getByText('#1')).toBeTruthy();
    expect(screen.getByText('updated_at')).toBeTruthy();
    expect(screen.getByText('3 条')).toBeTruthy();
    expect(screen.getByText('#2')).toBeTruthy();
    expect(screen.getByText('channel')).toBeTruthy();

    expect(screen.getByText('查看页面可用操作')).toBeTruthy();
    expect(screen.getByText('2 项操作')).toBeTruthy();
    expect(screen.queryByText('workbench_list_actions')).toBeNull();
  });

  it('resolves localized display_name for plugin and built-in capability tools via provider', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const en = i18next.createInstance();
    await en.init({ lng: 'en-US', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const pluginToolDisplayNames = {
      read_file: { en_US: 'Read File', zh_Hans: '读取文件' },
      capture_desktop_screenshot: { en_US: 'Capture Screenshot', zh_Hans: '截取桌面画面' },
      search_travel_hotels: { en_US: 'Search Hotels', zh_Hans: '搜索酒店' },
    };

    expect(
      formatWorkbenchToolTitle('read_file', zh.t.bind(zh), { locale: 'zh-CN', pluginToolDisplayNames }),
    ).toBe('读取文件');
    expect(
      formatWorkbenchToolTitle('search_travel_hotels', en.t.bind(en), { locale: 'en-US', pluginToolDisplayNames }),
    ).toBe('Search Hotels');
    expect(
      formatWorkbenchToolTitle('unknown_tool', zh.t.bind(zh), { locale: 'zh-CN', pluginToolDisplayNames }),
    ).toBe('unknown_tool');

    const steps: ChainOfThoughtStep[] = [
      {
        kind: 'tool',
        id: 'plugin-step-1',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-p1',
          toolName: 'capture_desktop_screenshot',
          state: 'output-available',
          input: {},
          output: { ok: true },
        },
      },
      {
        kind: 'tool',
        id: 'plugin-step-2',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-p2',
          toolName: 'read_file',
          state: 'output-available',
          input: { path: 'data.csv' },
          output: { content: '...' },
        },
      },
    ];

    render(
      <I18nextProvider i18n={zh}>
        <PluginToolDisplayNamesProvider displayNames={pluginToolDisplayNames}>
          <ChainOfThought steps={steps} durationMs={4000} />
        </PluginToolDisplayNamesProvider>
      </I18nextProvider>,
    );

    fireEvent.click(screen.getByRole('button'));

    expect(screen.getByText('截取桌面画面')).toBeTruthy();
    expect(screen.getByText('读取文件')).toBeTruthy();
    expect(screen.queryByText('capture_desktop_screenshot')).toBeNull();
    expect(screen.queryByText('read_file')).toBeNull();
  });

  it('summarizes symbol-only workbench_inspect calls only in developerMode and hides internals for business users', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const sampleInput = { runtimeSymbols: ['DataTable', 'Combobox', 'BarChart', 'useDatasetQuery'] };
    const sampleOutput = {
      runtimeDeclarations: {
        requested: ['DataTable', 'Combobox', 'BarChart', 'useDatasetQuery'],
        matched: [],
        notFound: [],
      },
    };

    expect(
      summarizeWorkbenchToolOutcome('workbench_inspect', sampleInput, sampleOutput, false, false, zh.t.bind(zh)),
    ).toEqual({
      target: '',
      badge: '',
      summary: '',
      failed: false,
    });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_inspect',
        sampleInput,
        sampleOutput,
        false,
        false,
        zh.t.bind(zh),
        { developerMode: true },
      ),
    ).toEqual({
      target: 'DataTable, Combobox, BarChart',
      badge: '+1',
      summary: 'DataTable, Combobox, BarChart · +1',
      failed: false,
    });
  });

  it('prioritizes plugin brand icons (Option 1), falls back to semantic or wrench icons, and formats dataset count badges', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const steps: ChainOfThoughtStep[] = [
      {
        kind: 'tool',
        id: 'edge-step-1',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-edge-1',
          toolName: 'seed_edge_catalog',
          state: 'output-available',
          input: {},
          output: { dataset_count: 4 },
        },
      },
      {
        kind: 'tool',
        id: 'semantic-only-step-2',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-semantic-2',
          toolName: 'semantic_db_tool',
          state: 'output-available',
          input: {},
          output: { ok: true },
        },
      },
      {
        kind: 'tool',
        id: 'unknown-step-3',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-unknown-3',
          toolName: 'mystery_fallback_tool',
          state: 'output-available',
          input: {},
          output: { ok: true },
        },
      },
    ];

    const { container } = render(
      <I18nextProvider i18n={zh}>
        <PluginToolDisplayNamesProvider
          displayNames={{
            seed_edge_catalog: { en_US: 'Fetch enterprise data catalog', zh_Hans: '获取企业数据目录' },
            semantic_db_tool: { en_US: 'Query semantic index', zh_Hans: '读取语义目录' },
          }}
          toolMeta={{
            seed_edge_catalog: { icon: 'database', pluginId: 'com.motusai.seed.edge' },
            semantic_db_tool: { icon: 'database', pluginId: 'com.example.noicon' },
          }}
          plugins={[
            { id: 'com.motusai.seed.edge', iconDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' },
          ]}
        >
          <ChainOfThought steps={steps} durationMs={3000} />
        </PluginToolDisplayNamesProvider>
      </I18nextProvider>,
    );

    fireEvent.click(screen.getByRole('button'));

    expect(screen.getByText('获取企业数据目录')).toBeTruthy();
    expect(screen.getByText('4 个数据源')).toBeTruthy();
    expect(screen.getByText('读取语义目录')).toBeTruthy();
    expect(screen.getByText('mystery_fallback_tool')).toBeTruthy();
    expect(screen.queryByText('seed_edge_catalog')).toBeNull();
    expect(screen.queryByText('semantic_db_tool')).toBeNull();

    const expandedList = container.querySelector('.border-l')!;
    expect(expandedList).toBeTruthy();
    // Edge has brand icon -> renders <img> (Option 1 takes precedence over semantic icon)
    expect(expandedList.querySelectorAll('img[src^="data:image/svg+xml"]')).toHaveLength(1);
    // Plugin without brand icon falls back to semantic database Lucide icon
    expect(expandedList.querySelectorAll('svg.lucide-database')).toHaveLength(1);
    // Unknown tool falls back to wrench icon
    expect(expandedList.querySelectorAll('svg.lucide-wrench')).toHaveLength(1);
  });

  it('hides source filenames, hashes, durations, local paths, and raw JSON drawers for factory/business users and collapses consecutive page updates', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const steps: ChainOfThoughtStep[] = [
      {
        kind: 'tool',
        id: 'read-local-1',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-local-1',
          toolName: 'workbench_read_local_file',
          state: 'output-available',
          input: { path: '/Users/factory/Desktop/11月排产表.xlsx' },
          output: { rows: [['SKU1', 100]] },
        },
      },
      {
        kind: 'tool',
        id: 'write-1',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-write-1',
          toolName: 'workbench_write_staging',
          state: 'output-available',
          input: { files: { 'meta.json': '{}', 'schema.ts': 'export {};' } },
          output: { written: ['meta.json', 'schema.ts'] },
        },
      },
      {
        kind: 'tool',
        id: 'write-2',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-write-2',
          toolName: 'workbench_write_staging',
          state: 'output-available',
          input: { files: { 'components/Chart.tsx': 'export function Chart() {}' } },
          output: { written: ['components/Chart.tsx'] },
        },
      },
      {
        kind: 'tool',
        id: 'write-3',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-write-3',
          toolName: 'workbench_write_staging',
          state: 'output-available',
          input: { files: { 'App.tsx': 'export default function App() {}' } },
          output: { written: ['App.tsx'] },
        },
      },
      {
        kind: 'tool',
        id: 'verify-1',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-verify-1',
          toolName: 'workbench_verify',
          state: 'output-available',
          input: {},
          output: { ok: true, durationMs: 115 },
        },
      },
      {
        kind: 'tool',
        id: 'publish-1',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-publish-1',
          toolName: 'workbench_publish',
          state: 'output-available',
          input: {},
          output: { published: true, bundleHash: 'ad65261deadbeef' },
        },
      },
    ];

    const { container } = render(
      <I18nextProvider i18n={zh}>
        <PluginToolDisplayNamesProvider developerMode={false}>
          <ChainOfThought
            steps={steps}
            isStreaming={false}
            // Historical persisted message with old startedAt and no durationMs must NOT compute "用时 2h"
            startedAt={Date.now() - 2 * 3600 * 1000}
          />
        </PluginToolDisplayNamesProvider>
      </I18nextProvider>,
    );

    // Consecutive 3 writes merged into 1 -> 4 visible steps total; no bogus "用时 2h"
    const headerBtn = screen.getByRole('button', { name: '已完成 4 个步骤' });
    expect(screen.queryByText(/2h/)).toBeNull();
    expect(screen.queryByText(/用时/)).toBeNull();

    fireEvent.click(headerBtn);

    expect(screen.getByText('读取文件内容')).toBeTruthy();
    expect(screen.getByText('11月排产表.xlsx')).toBeTruthy();
    expect(screen.queryByText(/\/Users\/factory\/Desktop/)).toBeNull();

    expect(screen.getAllByText('调整页面内容')).toHaveLength(1);
    expect(screen.queryByText(/meta\.json/)).toBeNull();
    expect(screen.queryByText(/schema\.ts/)).toBeNull();
    expect(screen.queryByText(/Chart\.tsx/)).toBeNull();
    expect(screen.queryByText(/App\.tsx/)).toBeNull();

    expect(screen.getByText('检查页面效果')).toBeTruthy();
    expect(screen.getByText('已通过')).toBeTruthy();
    expect(screen.queryByText(/115ms/)).toBeNull();

    expect(screen.getByText('应用最新更改')).toBeTruthy();
    expect(screen.getByText('已生效')).toBeTruthy();
    expect(screen.queryByText(/#ad65261/)).toBeNull();

    // No expandable step buttons / raw JSON drawers inside expanded list for non-developers
    const expandedList = container.querySelector('.border-l')!;
    expect(expandedList.querySelectorAll('button')).toHaveLength(0);
    expect(container.querySelector('pre')).toBeNull();
  });

  it('copies assistant response via Electron motusWindow.copyText even when navigator.clipboard fails', async () => {
    const origMotusWindow = window.motusWindow;
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const copyText = vi.fn(async () => undefined);
    const navWriteText = vi.fn(async () => {
      throw new Error('NotAllowedError');
    });

    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { ...(origMotusWindow ?? {}), copyText },
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: navWriteText },
    });

    try {
      render(
        <MessageToolbar
          from="assistant"
          timestamp={Date.now()}
          copyText="全渠道近90天销量合计 2,023,552 件"
          copyLabel="复制"
          copiedLabel="已复制"
        />,
      );

      const copyBtn = screen.getByRole('button', { name: '复制' });
      fireEvent.click(copyBtn);

      await waitFor(() => {
        expect(copyText).toHaveBeenCalledExactlyOnceWith('全渠道近90天销量合计 2,023,552 件');
        expect(screen.getByRole('button', { name: '已复制' })).toBeTruthy();
      });
      expect(navWriteText).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, 'motusWindow', {
        configurable: true,
        value: origMotusWindow,
      });
      if (origClipboard) {
        Object.defineProperty(navigator, 'clipboard', origClipboard);
      } else {
        delete (navigator as unknown as Record<string, unknown>).clipboard;
      }
    }
  });

  it('passes optional copyHtml as second argument to motusWindow.copyText when provided', async () => {
    const origMotusWindow = window.motusWindow;
    const copyText = vi.fn(async () => undefined);
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { ...(origMotusWindow ?? {}), copyText },
    });

    try {
      const html = '<p><span data-inline-entity="dataset" data-entity-id="scm_daily" data-entity-label="SCM 灌装日报表">@SCM 灌装日报表</span> 查询</p>';
      render(
        <MessageToolbar
          from="user"
          timestamp={Date.now()}
          copyText="@SCM 灌装日报表 查询"
          copyHtml={html}
          copyLabel="复制"
          copiedLabel="已复制"
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: '复制' }));

      await waitFor(() => {
        expect(copyText).toHaveBeenCalledExactlyOnceWith('@SCM 灌装日报表 查询', html);
      });
    } finally {
      Object.defineProperty(window, 'motusWindow', {
        configurable: true,
        value: origMotusWindow,
      });
    }
  });
});

describe('WorkbenchAnsweredQuestionSummary', () => {
  it('renders single answered question as a compact inline summary and expands details on click', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={zh}>
        <WorkbenchAnsweredQuestionSummary
          part={{
            type: 'dynamic-tool',
            toolCallId: 'ask-1',
            toolName: 'ask_user',
            state: 'output-available',
            input: { title: '想做什么工作台?' },
            output: {
              status: 'answered',
              answers: [
                {
                  question_id: 'q1',
                  question: '你好！你希望我把这个空白应用做成什么？',
                  selected: ['渠道库存分析'],
                },
              ],
            },
          }}
        />
      </I18nextProvider>,
    );

    const toggle = screen.getByRole('button', { name: /已确认.*渠道库存分析/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('你好！你希望我把这个空白应用做成什么？')).toBeNull();
    expect(screen.queryByText('想做什么工作台?')).toBeNull();
    expect(container.querySelector('.lucide-circle-help')).toBeNull();

    fireEvent.click(toggle);

    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('你好！你希望我把这个空白应用做成什么？')).toBeTruthy();
    const expandedChip = container.querySelector('.border-l span.bg-muted\\/70');
    expect(expandedChip?.textContent).toBe('渠道库存分析');
  });

  it('renders multi-question summary with count and preview and expands all items including other_text', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={zh}>
        <WorkbenchAnsweredQuestionSummary
          part={{
            type: 'dynamic-tool',
            toolCallId: 'ask-2',
            toolName: 'ask_user',
            state: 'output-available',
            input: { title: '确认统计口径' },
            output: {
              status: 'answered',
              answers: [
                {
                  question_id: 'q1',
                  question: '你想看哪个分析视角？',
                  selected: ['渠道库存分析'],
                },
                {
                  question_id: 'q2',
                  question: '统计周期怎么选？',
                  selected: ['按月汇总'],
                  other_text: '含近三个月对比',
                },
              ],
            },
          }}
        />
      </I18nextProvider>,
    );

    const toggle = screen.getByRole('button', { name: /已确认 2 项.*渠道库存分析、按月汇总 等/ });
    fireEvent.click(toggle);

    expect(screen.getByText('你想看哪个分析视角？')).toBeTruthy();
    expect(screen.getByText('统计周期怎么选？')).toBeTruthy();
    expect(screen.getByText('按月汇总')).toBeTruthy();
    expect(screen.getByText('补充：含近三个月对比')).toBeTruthy();
  });

  it('renders skipped and cancelled states as compact inline status rows without expand toggle', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { rerender } = render(
      <I18nextProvider i18n={zh}>
        <WorkbenchAnsweredQuestionSummary
          part={{
            type: 'dynamic-tool',
            toolCallId: 'ask-skip',
            toolName: 'ask_user',
            state: 'output-available',
            input: { title: '澄清问题' },
            output: { status: 'skipped', answers: [] },
          }}
        />
      </I18nextProvider>,
    );

    expect(screen.getByText('已按默认方案继续')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();

    rerender(
      <I18nextProvider i18n={zh}>
        <WorkbenchAnsweredQuestionSummary
          part={{
            type: 'dynamic-tool',
            toolCallId: 'ask-err',
            toolName: 'ask_user',
            state: 'output-error',
            input: { title: '澄清问题' },
            errorText: 'cancelled',
          }}
        />
      </I18nextProvider>,
    );

    expect(screen.getByText('已取消确认')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('ChainOfThought OS permission guidance', () => {
  it('displays deduplicated macOS permission banner with Settings action and error badge, and hides button on non-macOS', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const origMotusWindow = window.motusWindow;
    const openSystemPrivacySettings = vi.fn(async () => true);

    const permissionSteps: ChainOfThoughtStep[] = [
      {
        kind: 'tool',
        id: 'perm-1',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-p1',
          toolName: 'workbench_read_local_file',
          state: 'output-error',
          input: { path: '/Users/alice/Desktop/排产表.xlsx' },
          errorText: '[os_file_permission_denied:files_and_folders:desktop] macOS 拒绝访问桌面',
        },
      },
      {
        kind: 'tool',
        id: 'perm-2',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'call-p2',
          toolName: 'workbench_read_local_file',
          state: 'output-error',
          input: { path: '/Users/alice/Library/Mail/V10' },
          errorText: '[os_file_permission_denied:full_disk_access:protected] macOS 拒绝访问受保护系统目录',
        },
      },
    ];

    try {
      Object.defineProperty(window, 'motusWindow', {
        configurable: true,
        value: { ...(origMotusWindow ?? {}), platform: 'darwin', openSystemPrivacySettings },
      });

      const { rerender, container } = render(
        <I18nextProvider i18n={zh}>
          <ChainOfThought steps={permissionSteps} isStreaming={false} durationMs={1500} />
        </I18nextProvider>,
      );

      // Deduplicates multiple OS permission errors and prefers full_disk_access over files_and_folders.
      expect(container.querySelectorAll('[data-slot="os-permission-guidance"]')).toHaveLength(1);
      expect(screen.getByText('需要开启「完全磁盘访问权限」')).toBeTruthy();
      const openBtn = screen.getByRole('button', { name: '打开系统设置' });
      fireEvent.click(openBtn);
      await waitFor(() => {
        expect(openSystemPrivacySettings).toHaveBeenCalledExactlyOnceWith('full_disk_access');
      });

      // Expanding the timeline and grouped row reveals the concise error badge.
      fireEvent.click(screen.getByRole('button', { name: /用时 2s/ }));
      fireEvent.click(screen.getByRole('button', { name: /读取文件内容.*2 次/ }));
      expect(screen.getAllByText('无系统权限')).toHaveLength(2);

      // Non-macOS platform shows generic guidance without macOS Settings button.
      Object.defineProperty(window, 'motusWindow', {
        configurable: true,
        value: { ...(origMotusWindow ?? {}), platform: 'win32', openSystemPrivacySettings },
      });
      rerender(
        <I18nextProvider i18n={zh}>
          <ChainOfThought steps={[permissionSteps[0]!]} isStreaming={false} durationMs={1000} />
        </I18nextProvider>,
      );
      expect(screen.getByText('系统拒绝访问该本地文件')).toBeTruthy();
      expect(screen.queryByRole('button', { name: '打开系统设置' })).toBeNull();
    } finally {
      Object.defineProperty(window, 'motusWindow', {
        configurable: true,
        value: origMotusWindow,
      });
    }
  });

  it('summarizes workbench_export_file outcome and renders clickable WorkbenchExportFileCard open/reveal actions', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const part = {
      type: 'dynamic-tool' as const,
      toolCallId: 'exp-1',
      toolName: 'workbench_export_file',
      state: 'output-available' as const,
      input: { format: 'xlsx', filename: '销售周报' },
      output: {
        ok: true,
        fileName: '销售周报.xlsx',
        filePath: '/Users/demo/Downloads/销售周报.xlsx',
        format: 'xlsx',
        sizeBytes: 15360,
        rowCount: 128,
        sheetCount: 2,
      },
    };

    const outcome = summarizeWorkbenchToolOutcome(
      'workbench_export_file',
      part.input,
      part.output,
      false,
      false,
      zh.t.bind(zh),
    );
    expect(outcome.target).toBe('销售周报.xlsx');
    expect(outcome.badge).toBe('128 条');

    const extracted = extractExportedFileResult(part);
    expect(extracted?.fileName).toBe('销售周报.xlsx');

    const workbenchOpenExportedFile = vi.fn(async () => ({ ok: true as const }));
    const origMotusSeed = window.motusSeed;
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { ...(origMotusSeed ?? {}), workbenchOpenExportedFile },
    });

    try {
      render(
        <I18nextProvider i18n={zh}>
          <WorkbenchExportFileCard data={extracted!} />
        </I18nextProvider>,
      );

      expect(screen.getByText('销售周报.xlsx')).toBeTruthy();
      expect(screen.getByText(/XLSX · 2 个工作表 · 128 条 · 15\.0 KB/)).toBeTruthy();

      fireEvent.click(screen.getByText('销售周报.xlsx'));
      await waitFor(() => {
        expect(workbenchOpenExportedFile).toHaveBeenCalledWith({
          filePath: '/Users/demo/Downloads/销售周报.xlsx',
        });
      });

      fireEvent.click(screen.getByRole('button', { name: '打开文件' }));
      await waitFor(() => {
        expect(workbenchOpenExportedFile).toHaveBeenCalledWith({
          filePath: '/Users/demo/Downloads/销售周报.xlsx',
        });
      });

      fireEvent.click(screen.getByRole('button', { name: '显示位置' }));
      await waitFor(() => {
        expect(workbenchOpenExportedFile).toHaveBeenCalledWith({
          filePath: '/Users/demo/Downloads/销售周报.xlsx',
          reveal: true,
        });
      });
    } finally {
      Object.defineProperty(window, 'motusSeed', {
        configurable: true,
        value: origMotusSeed,
      });
    }
  });

  it('strips file:// and sandbox: Markdown links outside code blocks so [blocked] never leaks into export summaries', () => {
    const raw = [
      '两份文件已导出：',
      '- 下载 Excel：[Seed导出实测-渠道汇总.xlsx](file:///Users/test/Downloads/Seed.xlsx)',
      '- 下载 PDF：[Q4 报告](<file:///Users/test/Downloads/a b.pdf>)',
      '- 沙箱链接：[预览包](sandbox:/tmp/out.zip)',
      '- 正常网页：[MotusAI](https://motusseed.com)',
      '',
      '```md',
      '[keep-in-code](file:///tmp/example.txt)',
      '```',
    ].join('\n');

    const cleaned = stripBlockedLocalFileLinks(raw);
    expect(cleaned).toContain('下载 Excel：`Seed导出实测-渠道汇总.xlsx`');
    expect(cleaned).toContain('下载 PDF：`Q4 报告`');
    expect(cleaned).toContain('沙箱链接：`预览包`');
    expect(cleaned).toContain('[MotusAI](https://motusseed.com)');
    expect(cleaned).toContain('[keep-in-code](file:///tmp/example.txt)');
  });

  it('renders motusai-tool-image Markdown images inline via loadToolImage, retries on failure, and ignores non-whitelisted schemes', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const loadToolImage = vi
      .fn()
      .mockRejectedValueOnce(new Error('temporary error'))
      .mockResolvedValue({
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVQI12NgAAIAAAUAAeImBZsAAAAASUVORK5CYII=',
        mime_type: 'image/png',
        size: 67,
        name: 'screen.png',
      });

    render(
      <I18nextProvider i18n={zh}>
        <MessageResponse loadToolImage={loadToolImage}>
          {'关键结果截图如下：\n\n![屏幕截图](motusai-tool-image:call%2F1/0)\n\n![忽略](https://example.com/x.png)'}
        </MessageResponse>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('工具图片不可用')).toBeTruthy();
    });
    expect(loadToolImage).toHaveBeenCalledTimes(1);
    expect(loadToolImage.mock.calls[0]?.[0]).toBe('motusai-tool-image:call%2F1/0');

    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => {
      const img = screen.getByRole('img', { name: '屏幕截图' }) as HTMLImageElement;
      expect(img.src).toContain('data:image/png;base64,iVBORw0KGgo');
    });
    expect(loadToolImage).toHaveBeenCalledTimes(2);
  });

  it('summarizes workbench_inspect_page outcomes for runtime issues, visual capture, and section count', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const t = zh.t.bind(zh);

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_inspect_page',
        { mode: 'summary' },
        {
          health: { consoleErrorCount: 1, rpcErrorCount: 1, hasHorizontalOverflow: true },
          sections: [{ key: 'overview' }],
          visual: { captured: true },
        },
        false,
        false,
        t,
      ),
    ).toEqual({
      target: '',
      badge: '3 个待修复',
      summary: '3 个待修复',
      failed: true,
    });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_inspect_page',
        { mode: 'visual' },
        {
          health: { consoleErrorCount: 0, rpcErrorCount: 0 },
          sections: [{ key: 'overview' }, { key: 'table' }],
          visual: { captured: true },
        },
        false,
        false,
        t,
      ),
    ).toEqual({
      target: '',
      badge: '含画面截图',
      summary: '含画面截图',
      failed: false,
    });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_inspect_page',
        { mode: 'summary' },
        {
          health: { consoleErrorCount: 0, rpcErrorCount: 0 },
          sections: [{ key: 'overview' }, { key: 'filters' }, { key: 'table' }],
        },
        false,
        false,
        t,
      ),
    ).toEqual({
      target: '',
      badge: '3 个区域',
      summary: '3 个区域',
      failed: false,
    });
  });

  it('keeps completed header minimal without leading icons unless actively streaming or ending in a terminal error', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const selfHealedSteps: ChainOfThoughtStep[] = [
      {
        kind: 'tool',
        id: 'heal-1',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'c1',
          toolName: 'workbench_verify',
          state: 'output-available',
          input: {},
          output: { ok: false, issues: [{ message: 'type err' }] },
        },
      },
      {
        kind: 'tool',
        id: 'heal-2',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'c2',
          toolName: 'workbench_write_staging',
          state: 'output-available',
          input: { files: { 'App.tsx': '...' } },
          output: { written: ['App.tsx'] },
        },
      },
      {
        kind: 'tool',
        id: 'heal-3',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'c3',
          toolName: 'workbench_verify',
          state: 'output-available',
          input: {},
          output: { ok: true, durationMs: 105 },
        },
      },
      {
        kind: 'tool',
        id: 'heal-4',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'c4',
          toolName: 'workbench_publish',
          state: 'output-available',
          input: {},
          output: { published: true, bundleHash: 'c2c9e71abcdef' },
        },
      },
    ];

    const { container, rerender } = render(
      <I18nextProvider i18n={zh}>
        <ChainOfThought steps={selfHealedSteps} isStreaming={false} durationMs={55000} />
      </I18nextProvider>,
    );

    expect(container.querySelector('[data-slot="chain-header-error-icon"]')).toBeNull();
    expect(container.querySelector('[data-slot="chain-header-streaming-icon"]')).toBeNull();
    expect(container.querySelector('[data-slot="chain-header-icon-stack"]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /用时 55s/ }));
    expect(screen.getByText('1 个待修复')).toBeTruthy();

    // Retried tool call that threw output-error once but later succeeded must NOT show header error icon
    const retriedErrorSteps: ChainOfThoughtStep[] = [
      {
        kind: 'tool',
        id: 'retry-1',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'r1',
          toolName: 'workbench_query_dataset',
          state: 'output-error',
          input: { datasetId: 'ds_a' },
          errorText: 'timeout',
        },
      },
      {
        kind: 'tool',
        id: 'retry-2',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'r2',
          toolName: 'workbench_query_dataset',
          state: 'output-available',
          input: { datasetId: 'ds_a' },
          output: { rows: [{ id: 1 }] },
        },
      },
    ];
    rerender(
      <I18nextProvider i18n={zh}>
        <ChainOfThought steps={retriedErrorSteps} isStreaming={false} durationMs={19000} />
      </I18nextProvider>,
    );
    expect(container.querySelector('[data-slot="chain-header-error-icon"]')).toBeNull();
    expect(container.querySelector('[data-slot="chain-header-icon-stack"]')).toBeNull();

    // Terminal output-error MUST show header error icon
    const terminalErrorSteps: ChainOfThoughtStep[] = [
      retriedErrorSteps[1]!,
      {
        kind: 'tool',
        id: 'err-last',
        part: {
          type: 'dynamic-tool',
          toolCallId: 'e1',
          toolName: 'workbench_export_file',
          state: 'output-error',
          input: {},
          errorText: 'disk full',
        },
      },
    ];
    rerender(
      <I18nextProvider i18n={zh}>
        <ChainOfThought steps={terminalErrorSteps} isStreaming={false} durationMs={8000} />
      </I18nextProvider>,
    );
    expect(container.querySelector('[data-slot="chain-header-error-icon"]')).toBeTruthy();

    // Active streaming renders a clean leading streaming icon
    rerender(
      <I18nextProvider i18n={zh}>
        <ChainOfThought
          steps={[
            {
              kind: 'tool',
              id: 'stream-1',
              part: {
                type: 'dynamic-tool',
                toolCallId: 's1',
                toolName: 'workbench_query_dataset',
                state: 'input-available',
                input: { datasetId: 'ds_a' },
              },
            },
          ]}
          isStreaming={true}
          startedAt={Date.now() - 2000}
        />
      </I18nextProvider>,
    );
    expect(container.querySelector('[data-slot="chain-header-streaming-icon"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="chain-header-error-icon"]')).toBeNull();
  });
});

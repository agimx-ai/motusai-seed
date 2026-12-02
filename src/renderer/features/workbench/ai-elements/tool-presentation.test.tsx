// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it } from 'vitest';
import { seedI18nResources } from '../../../i18n/resources';
import { ChainOfThought, type ChainOfThoughtStep } from './ChainOfThought';
import {
  PluginToolDisplayNamesProvider,
  formatWorkbenchToolTitle,
  getWorkbenchToolPresentation,
  summarizeWorkbenchToolOutcome,
} from './tool-presentation';

const BUILTIN_WORKBENCH_TOOLS = [
  'workbench_create_app',
  'workbench_inspect',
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
    expect(formatWorkbenchToolTitle('custom_erp_sync', zh.t.bind(zh))).toBe('custom_erp_sync');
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
        <ChainOfThought
          steps={mixedSteps}
          durationMs={13000}
          datasetDisplayNames={{ oms_channel_report_v1: '渠道填报明细' }}
        />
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

  it('summarizes symbol-only workbench_inspect calls concisely without an app context', async () => {
    const zh = i18next.createInstance();
    await zh.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    expect(
      summarizeWorkbenchToolOutcome(
        'workbench_inspect',
        { runtimeSymbols: ['DataTable', 'Combobox', 'BarChart', 'useDatasetQuery'] },
        {
          runtimeDeclarations: {
            requested: ['DataTable', 'Combobox', 'BarChart', 'useDatasetQuery'],
            matched: [],
            notFound: [],
          },
        },
        false,
        false,
        zh.t.bind(zh),
      ),
    ).toEqual({
      target: 'DataTable, Combobox, BarChart',
      badge: '+1',
      summary: 'DataTable, Combobox, BarChart · +1',
      failed: false,
    });
  });
});

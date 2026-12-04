// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AuditEntry, SeedInstalledPlugin } from '../../shared/contracts';
import { SeedI18nProvider } from '../i18n';
import { ActivityActions, ActivityPage } from './ActivityPage';

beforeEach(() => {
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false;
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};
});

vi.mock('../components/InfiniteScrollTrigger', () => ({
  InfiniteScrollTrigger: ({
    hasMore,
    loading,
    onLoadMore,
  }: {
    hasMore: boolean;
    loading: boolean;
    onLoadMore: () => void;
  }) => (
    <button disabled={!hasMore || loading} onClick={onLoadMore}>
      加载下一页
    </button>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('combines type and status filters without filtering by operation impact', async () => {
  const entries: AuditEntry[] = [
    {
      id: 'a',
      timestamp: '2026-10-28T00:00:00Z',
      source: 'agent',
      operation: 'files.read_file',
      outcome: 'allowed',
      summary: '读取文件',
    },
  ];
  const queryAudit = vi.fn().mockResolvedValue({ items: entries, total: 1 });
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }),
    subscribe: () => () => {},
    queryAudit,
  });
  render(
    <SeedI18nProvider>
      <ActivityPage appName="Seed" entries={entries} />
    </SeedI18nProvider>,
  );
  const user = userEvent.setup();
  expect(screen.queryByRole('combobox', { name: '操作影响' })).toBeNull();
  await user.click(screen.getByRole('combobox', { name: '类型' }));
  expect(screen.queryByRole('option', { name: '全部影响' })).toBeNull();
  await user.click(screen.getByRole('option', { name: '能力调用' }));
  await user.click(screen.getByRole('tab', { name: '异常' }));
  await waitFor(() =>
    expect(queryAudit).toHaveBeenLastCalledWith({
      category: 'capabilities',
      status: 'attention',
      query: '',
      limit: 50,
    }),
  );
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '文件' } });
  await waitFor(() =>
    expect(queryAudit).toHaveBeenLastCalledWith({
      category: 'capabilities',
      status: 'attention',
      query: '文件',
      limit: 50,
    }),
  );
});

it('shows full day totals across pages and ignores a page returned after changing filters', async () => {
  const entry: AuditEntry = {
    id: 'first',
    timestamp: '2026-10-28T12:00:00Z',
    source: 'agent',
    operation: 'files.read_file',
    outcome: 'allowed',
    summary: '第一页记录',
  };
  let resolveOldPage!: (page: unknown) => void;
  const queryAudit = vi
    .fn()
    .mockResolvedValueOnce({ items: [entry], total: 123, dayCounts: { '2026-10-28': 123 }, nextCursor: 'page2' })
    .mockResolvedValueOnce({
      items: [entry, { ...entry, id: 'second', summary: '第二页记录' }],
      total: 123,
      dayCounts: { '2026-10-28': 123 },
      nextCursor: 'page3',
    })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOldPage = resolve;
        }),
    )
    .mockResolvedValueOnce({
      items: [{ ...entry, id: 'filtered', outcome: 'failed', summary: '异常记录' }],
      total: 7,
      dayCounts: { '2026-10-28': 7 },
    });
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }),
    subscribe: () => () => {},
    queryAudit,
  });
  render(
    <SeedI18nProvider>
      <ActivityPage entries={[entry]} appName="Seed" />
    </SeedI18nProvider>,
  );
  await screen.findByText('123');
  fireEvent.click(screen.getByRole('button', { name: '加载下一页' }));
  await screen.findByText('第二页记录');
  expect(screen.getAllByText('第一页记录')).toHaveLength(1);
  expect(screen.getByText('123')).toBeTruthy();
  expect(queryAudit).toHaveBeenNthCalledWith(2, expect.objectContaining({ cursor: 'page2' }));
  fireEvent.click(screen.getByRole('button', { name: '加载下一页' }));
  expect(queryAudit).toHaveBeenCalledTimes(3);
  await userEvent.setup().click(screen.getByRole('tab', { name: '异常' }));
  await screen.findByText('异常记录');
  await act(async () =>
    resolveOldPage({
      items: [{ ...entry, id: 'stale', summary: '过期记录' }],
      total: 123,
      dayCounts: { '2026-10-28': 123 },
      nextCursor: 'staleCursor',
    }),
  );
  expect(screen.queryByText('过期记录')).toBeNull();
  expect(screen.queryByText('123')).toBeNull();
  expect(screen.getByText('7')).toBeTruthy();
  expect((screen.getByRole('button', { name: '加载下一页' }) as HTMLButtonElement).disabled).toBe(true);
});

it('shows the original summary for failed historical records without a structured error', () => {
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }),
    subscribe: () => () => {},
    queryAudit: vi.fn().mockResolvedValue({ items: [], total: 0, dayCounts: {} }),
  });
  const entry: AuditEntry = {
    id: 'legacy-failure',
    timestamp: '2026-10-28T12:00:00Z',
    source: 'system',
    operation: 'plugin.runtime.start',
    outcome: 'failed',
    summary: '工作搭子启动失败：Cannot find module workmate-service',
  };
  render(
    <SeedI18nProvider>
      <ActivityPage entries={[entry]} appName="Seed" />
    </SeedI18nProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: '展开活动' }));
  expect(screen.getByText('原始摘要')).toBeTruthy();
  expect(screen.getByText(entry.summary)).toBeTruthy();
});

it('displays localized capability titles including built-in modules, collapses repeats, keeps failures separate, and gates technical details behind developerMode', async () => {
  const plugins: SeedInstalledPlugin[] = [
    {
      id: 'com.motusai.seed.edge',
      visibility: 'public',
      name: { en_US: 'MotusAI Seed Edge', zh_Hans: 'MotusAI Seed Edge' },
      description: { en_US: 'Enterprise data', zh_Hans: '企业数据' },
      labels: ['business'],
      version: '1.0.0',
      publisher: 'MotusAI',
      manifestDigest: 'sha256:edge',
      iconDataUrl: 'data:image/png;base64,EDGE_LIGHT',
      iconDarkDataUrl: 'data:image/png;base64,EDGE_DARK',
      capabilities: [
        {
          id: 'enterprise_data',
          version: 1,
          methods: [
            {
              name: 'query_dataset',
              risk: 'read',
              display_name: { en_US: 'Query enterprise dataset', zh_Hans: '查询企业数据集' },
              description: { en_US: 'Query an authorized dataset read-only', zh_Hans: '只读查询企业数据集' },
            },
          ],
        },
      ],
      permissions: [],
      source: 'installed',
      publisherType: 'official',
      status: 'ready',
      enabled: true,
    },
  ];
  const entries: AuditEntry[] = [
    {
      id: 'e1',
      timestamp: '2026-12-03T02:33:10Z',
      source: 'plugin',
      pluginId: 'com.motusai.seed.edge',
      recordKind: 'span',
      spanId: 's1',
      operation: 'enterprise_data.query_dataset',
      outcome: 'allowed',
      durationMs: 142,
      summary: 'Capability invocation completed.',
    },
    {
      id: 'e2',
      timestamp: '2026-12-03T02:33:05Z',
      source: 'plugin',
      pluginId: 'com.motusai.seed.edge',
      recordKind: 'span',
      spanId: 's2',
      operation: 'enterprise_data.query_dataset',
      outcome: 'allowed',
      durationMs: 98,
      summary: 'Capability invocation completed.',
    },
    {
      id: 'e3',
      timestamp: '2026-12-03T02:33:01Z',
      source: 'plugin',
      pluginId: 'com.motusai.seed.edge',
      recordKind: 'span',
      spanId: 's3',
      operation: 'enterprise_data.query_dataset',
      outcome: 'allowed',
      durationMs: 110,
      summary: 'Capability invocation completed.',
    },
    {
      id: 'e4',
      timestamp: '2026-12-03T02:31:00Z',
      source: 'plugin',
      pluginId: 'builtin.terminal',
      recordKind: 'span',
      spanId: 's4',
      operation: 'terminal.run_bash_command',
      outcome: 'failed',
      durationMs: 7,
      errorCode: 'workspace_required',
      errorMessage: '终端调用缺少 Agent 工作目录。',
      summary: 'builtin.terminal · terminal.run_bash_command',
      diagnosticDetails: {
        method_description_zh_hans: '执行 Bash 命令，可设置超时时间。',
      },
    },
  ];
  const agentToolDisplayNames = {
    run_bash_command: { en_US: 'Run Bash command', zh_Hans: '执行 Bash 命令' },
  };
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }),
    subscribe: () => () => {},
    queryAudit: vi.fn().mockResolvedValue({ items: entries, total: 4, dayCounts: { '2026-12-03': 4 } }),
  });

  const { container, rerender } = render(
    <SeedI18nProvider>
      <ActivityPage
        appName="Seed"
        entries={entries}
        plugins={plugins}
        agentToolDisplayNames={agentToolDisplayNames}
      />
    </SeedI18nProvider>,
  );

  // Regular user mode: localized Chinese titles everywhere, real icons, no raw IDs, and no technical details button
  expect(await screen.findByText('查询企业数据集')).toBeTruthy();
  const pluginImages = Array.from(container.querySelectorAll('img')).map((img) => img.getAttribute('src'));
  expect(pluginImages).toContain('data:image/png;base64,EDGE_LIGHT');
  expect(pluginImages).toContain('data:image/png;base64,EDGE_DARK');
  expect(container.querySelector('svg.lucide-terminal')).toBeTruthy();
  expect(container.querySelector('svg.lucide-zap')).toBeNull();
  expect(container.querySelector('svg.lucide-circle-alert')).toBeNull();
  expect(screen.getByText('失败')).toBeTruthy();
  expect(screen.queryByText('成功')).toBeNull();
  expect(screen.getByText('执行 Bash 命令')).toBeTruthy();
  expect(screen.getByText('终端')).toBeTruthy();
  expect(screen.getByText('×3')).toBeTruthy();
  expect(screen.queryByText('142ms')).toBeNull();
  expect(screen.queryByText('query_dataset')).toBeNull();
  expect(screen.queryByText('builtin.terminal')).toBeNull();
  expect(screen.queryByText('terminal.run_bash_command')).toBeNull();

  const expandButtons = screen.getAllByRole('button', { name: '展开活动' });
  fireEvent.click(expandButtons[0]!);
  expect(screen.getByText('只读查询企业数据集')).toBeTruthy();
  expect(screen.getAllByText('142ms').length).toBeGreaterThanOrEqual(1);
  expect(screen.getByText('共 3 次')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '诊断信息' })).toBeNull();
  expect(screen.queryByText('enterprise_data.query_dataset')).toBeNull();

  // Clicking the failed terminal row shows user-friendly 失败原因 and still hides technical details
  fireEvent.click(screen.getAllByRole('button', { name: '展开活动' })[0]!);
  expect(screen.getAllByText('失败原因').length).toBeGreaterThanOrEqual(1);

  // Developer mode reveals the collapsible Technical details section
  rerender(
    <SeedI18nProvider>
      <ActivityPage
        appName="Seed"
        entries={entries}
        plugins={plugins}
        agentToolDisplayNames={agentToolDisplayNames}
        developerMode
      />
    </SeedI18nProvider>,
  );
  const techButtons = await screen.findAllByRole('button', { name: '诊断信息' });
  fireEvent.click(techButtons[0]!);
  expect(screen.getByText('enterprise_data.query_dataset')).toBeTruthy();
});

it('uploads diagnostics with default range without recording checkbox and aligns copy button with uploadId', async () => {
  const copyText = vi.fn(async () => undefined);
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }),
    subscribe: () => () => {},
  });
  vi.stubGlobal('motusWindow', {
    platform: 'darwin',
    copyText,
  });

  const onUploadLogs = vi.fn(async () => ({
    uploadId: 'upload-ref-9999',
    status: 'completed' as const,
  }));

  render(
    <SeedI18nProvider>
      <ActivityActions
        uploading={false}
        uploadProgress={null}
        onClear={vi.fn()}
        onUploadLogs={onUploadLogs}
        onExportLogs={vi.fn(async () => false)}
        onCancelUploadLogs={vi.fn(async () => false)}
      />
    </SeedI18nProvider>,
  );

  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '更多活动操作' }));
  await user.click(screen.getByRole('menuitem', { name: '上传诊断包' }));

  expect(await screen.findByText('记录范围')).toBeTruthy();
  expect(screen.queryByRole('checkbox')).toBeNull();

  await user.click(screen.getByRole('button', { name: '上传诊断包' }));
  await waitFor(() =>
    expect(onUploadLogs).toHaveBeenCalledWith({
      days: 1,
    }),
  );

  const uploadIdNode = await screen.findByText('upload-ref-9999');
  const copyButton = screen.getByRole('button', { name: '复制单号' });
  expect(uploadIdNode.parentElement).toBe(copyButton.parentElement);
  await user.click(copyButton);
  await waitFor(() => expect(copyText).toHaveBeenCalledWith('upload-ref-9999'));
});

it('delegates diagnostic actions to external dialog handler when onOpenDiagnosticDialog is provided', async () => {
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }),
    subscribe: () => () => {},
  });
  vi.stubGlobal('motusWindow', {
    platform: 'darwin',
  });

  const onOpenDiagnosticDialog = vi.fn();

  render(
    <SeedI18nProvider>
      <ActivityActions
        uploading={false}
        uploadProgress={null}
        onClear={vi.fn()}
        onOpenDiagnosticDialog={onOpenDiagnosticDialog}
        onUploadLogs={vi.fn(async () => undefined)}
        onExportLogs={vi.fn(async () => false)}
        onCancelUploadLogs={vi.fn(async () => false)}
      />
    </SeedI18nProvider>,
  );

  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: '更多活动操作' }));
  await user.click(screen.getByRole('menuitem', { name: '上传诊断包' }));
  expect(onOpenDiagnosticDialog).toHaveBeenLastCalledWith('upload');
  expect(screen.queryByRole('dialog')).toBeNull();

  await user.click(screen.getByRole('button', { name: '更多活动操作' }));
  await user.click(screen.getByRole('menuitem', { name: '导出本地诊断包' }));
  expect(onOpenDiagnosticDialog).toHaveBeenLastCalledWith('export');
  expect(screen.queryByRole('dialog')).toBeNull();
});

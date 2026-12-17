// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DataCatalog, SeedAppImportInspection } from '@motus-ai/seed-sdk/workbench/contracts';
import type { SeedInstalledPlugin } from '../../../shared/contracts';
import { seedI18nResources } from '../../i18n/resources';
import { WorkbenchImportDialog } from './WorkbenchImportDialog';

afterEach(cleanup);

function fixture(
  overrides: Partial<SeedAppImportInspection> = {},
  locale = 'zh-CN',
  targetOrganizationName?: string | null,
  extraProps: {
    catalog?: DataCatalog | null;
    plugins?: readonly SeedInstalledPlugin[];
    inspecting?: boolean;
    inspection?: SeedAppImportInspection | null;
    fileName?: string | null;
    importing?: boolean;
    progress?: Parameters<typeof WorkbenchImportDialog>[0]['progress'];
  } = {},
) {
  const inspection: SeedAppImportInspection = {
    ok: true,
    meta: {
      id: 'review-app', name: 'AI 交互式预排产沙盘', description: '', icon: 'calendar',
      template: 'blank', workbenchApiVersion: 1, minSeedVersion: '0.4.0', datasets: [], capabilities: [],
    },
    requestedDatasets: [], requestedCapabilities: [], files: ['App.tsx'], rejectedFiles: ['notes.txt'], issues: [],
    ...overrides,
  };
  const i18n = i18next.createInstance();
  void i18n.init({ lng: locale, defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const page = (importing = extraProps.importing ?? false) => (
    <I18nextProvider i18n={i18n}>
      <WorkbenchImportDialog
        open
        inspection={extraProps.inspection !== undefined ? extraProps.inspection : inspection}
        inspecting={extraProps.inspecting}
        fileName={extraProps.fileName}
        importing={importing}
        progress={extraProps.progress}
        targetOrganizationName={targetOrganizationName}
        catalog={extraProps.catalog}
        plugins={extraProps.plugins}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </I18nextProvider>
  );
  return { ...render(page()), page, onConfirm, onCancel };
}

describe('WorkbenchImportDialog', () => {
  it('shows a compact confirmation without internal details and allows importing a valid file', () => {
    const { onConfirm } = fixture();
    const dialog = screen.getByRole('dialog', { name: 'AI 交互式预排产沙盘' });
    expect(screen.queryByText('导入工作台')).toBeNull();
    expect(screen.getByText('AI 交互式预排产沙盘')).toBeTruthy();
    expect(screen.getByText('未申请企业数据或本地插件权限。')).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/review-app|App.tsx|notes.txt|查看详情|Zero-Trust/);
    const confirm = screen.getByRole('button', { name: '导入' });
    expect(document.activeElement).toBe(confirm);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('shows requested access before authorization and omits empty permission groups', () => {
    fixture({ requestedDatasets: ['生产订单', '产线资源'] });
    expect(screen.getByText('生产订单')).toBeTruthy();
    expect(screen.getByText('产线资源')).toBeTruthy();
    expect(screen.getByText('企业数据集')).toBeTruthy();
    expect(screen.queryByText('本地插件能力')).toBeNull();
    expect(screen.queryByText('未申请企业数据或本地插件权限。')).toBeNull();
    expect(screen.getByRole('button', { name: '授权并导入' })).toBeTruthy();
  });

  it('shows local plugin permissions when requested without false missing badges before plugins load', () => {
    fixture({ requestedCapabilities: ['排产结果回写'] });
    expect(screen.getByText('排产结果回写')).toBeTruthy();
    expect(screen.getByText('本地插件能力')).toBeTruthy();
    expect(screen.queryByText('本机未安装')).toBeNull();
    expect(screen.getByRole('button', { name: '授权并导入' })).toBeTruthy();
  });

  it('blocks invalid imports with actionable copy even when metadata is unavailable', () => {
    const { onConfirm, onCancel } = fixture({
      ok: false, meta: undefined,
      issues: [{ stage: 'security', severity: 'error', message: 'Internal verifier detail' }],
    });
    expect(screen.getByText('工作台文件')).toBeTruthy();
    expect(screen.getByText('暂时无法导入')).toBeTruthy();
    expect(screen.getByText('请联系提供者获取新的工作台文件后重试。')).toBeTruthy();
    expect(screen.queryByText('Internal verifier detail')).toBeNull();
    expect(screen.queryByText('未申请企业数据或本地插件权限。')).toBeNull();
    const confirm = screen.getByRole('button', { name: '导入' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    const cancel = screen.getByRole('button', { name: '取消' });
    expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel);
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('prevents duplicate submission while importing and supports English', () => {
    const { rerender, page, onConfirm } = fixture({}, 'en-US');
    expect(screen.getByRole('dialog', { name: 'AI 交互式预排产沙盘' })).toBeTruthy();
    expect(screen.queryByText('Import workbench')).toBeNull();
    rerender(page(true));
    const confirm = screen.getByRole('button', { name: 'Importing…' }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('shows the active target organization banner when importing inside an organization workspace', () => {
    fixture({}, 'zh-CN', 'Sinno VPN');
    const orgNode = screen.getByText('将导入至组织：Sinno VPN');
    expect(orgNode.getAttribute('data-slot')).toBe('import-target-organization');
  });

  it('resolves table display chips from inspection/catalog and deduplicates localized plugin rows with status badges', () => {
    const plugins: SeedInstalledPlugin[] = [
      {
        id: 'com.epl.recruitment',
        visibility: 'organization',
        name: { zh_Hans: 'EPL 招聘工作台助手', en_US: 'EPL Recruitment Helper' },
        description: { en_US: '', zh_Hans: '' },
        labels: [],
        version: '1.0.0',
        publisher: 'EPL',
        manifestDigest: 'sha256:abc',
        capabilities: [
          { id: 'epl_recruitment_requirements', version: 1, methods: [] },
          { id: 'epl_recruitment_operations', version: 1, methods: [] },
        ],
        permissions: [],
        source: 'installed',
        publisherType: 'community',
        status: 'ready',
        enabled: true,
      },
      {
        id: 'com.motusai.disabled',
        visibility: 'organization',
        name: { zh_Hans: '未启用插件', en_US: 'Disabled Plugin' },
        description: { en_US: '', zh_Hans: '' },
        labels: [],
        version: '1.0.0',
        publisher: 'MotusAI',
        manifestDigest: 'sha256:def',
        capabilities: [{ id: 'disabled_cap', version: 1, methods: [] }],
        permissions: [],
        source: 'installed',
        publisherType: 'community',
        status: 'ready',
        enabled: false,
      },
    ];
    const catalog = {
      schema_version: 1,
      generated_at: '2026-12-17T00:00:00Z',
      datasets: [
        {
          dataset_id: 'erp.employees',
          display_name: '员工花名册',
          description: '',
          fields: [{ name: 'id', label: 'ID', type: 'string', filterable: true, sortable: true, nullable: false, masked: false }],
          operations: ['read'],
          cache_policy: { kind: 'no_store' },
          max_page_size: 100,
        },
      ],
    } satisfies DataCatalog;

    fixture(
      {
        requestedDatasets: ['plg_resume_collector_62b487.resumes', 'erp.employees', 'erp.employees', 'unknown.table'],
        datasetDisplayNames: { 'plg_resume_collector_62b487.resumes': '简历记录' },
        requestedCapabilities: [
          'epl_recruitment_requirements',
          'epl_recruitment_operations',
          'disabled_cap',
          'uninstalled_cap',
        ],
      },
      'zh-CN',
      null,
      { catalog, plugins },
    );

    const resumeChip = screen.getByText('简历记录').closest('[title]');
    expect(resumeChip?.getAttribute('title')).toBe('plg_resume_collector_62b487.resumes');
    expect(resumeChip?.tagName).toBe('SPAN');

    const employeeNodes = screen.getAllByText('员工花名册');
    expect(employeeNodes).toHaveLength(1);
    const employeeChip = employeeNodes[0]?.closest('[title]');
    expect(employeeChip?.getAttribute('title')).toBe('erp.employees');
    expect(employeeChip?.tagName).toBe('SPAN');

    const fallbackNode = screen.getByText('unknown.table').closest('code');
    expect(fallbackNode).toBeTruthy();

    const pluginLabel = screen.getByText('EPL 招聘工作台助手');
    expect(pluginLabel.getAttribute('title')).toBe('epl_recruitment_requirements, epl_recruitment_operations');
    expect(pluginLabel.tagName).toBe('SPAN');
    expect(screen.getByText('未启用插件')).toBeTruthy();
    expect(screen.getByText('uninstalled_cap').tagName).toBe('CODE');

    expect(screen.getByText('已就绪')).toBeTruthy();
    expect(screen.getByText('未启用')).toBeTruthy();
    expect(screen.getByText('本机未安装')).toBeTruthy();

    cleanup();
    fixture(
      {
        requestedDatasets: ['plg_resume_collector_62b487.resumes'],
        datasetDisplayNames: { 'plg_resume_collector_62b487.resumes': 'Resume Records' },
        requestedCapabilities: ['epl_recruitment_requirements', 'epl_recruitment_operations'],
      },
      'en-US',
      null,
      { catalog, plugins },
    );

    expect(screen.getByText('Resume Records')).toBeTruthy();
    expect(screen.getByText('EPL Recruitment Helper')).toBeTruthy();
    expect(screen.getAllByText('Ready').length).toBeGreaterThanOrEqual(1);
  });

  it('defaults to copy on same-org conflict, supports overwrite, disables overwrite for shared, and shows bundled collections & dataset statuses', () => {
    const { onConfirm } = fixture({
      conflict: {
        appId: 'review-app',
        name: 'AI 交互式预排产沙盘',
        role: 'owner',
        canOverwrite: true,
        hasCloudBinding: true,
      },
      bundledCollections: [{ slug: 'orders', displayName: '私有排产订单表', fieldCount: 6 }],
      requestedDatasets: ['org.molds', 'org.missing_ds'],
      datasetDisplayNames: { 'org.molds': '模具资源主表', 'org.missing_ds': '未同步企业表' },
      datasetStatuses: { 'org.molds': 'ready', 'org.missing_ds': 'missing' },
    });

    expect(screen.getByText('当前组织已存在同名工作台「AI 交互式预排产沙盘」')).toBeTruthy();
    expect(screen.getByText('将同步的私有业务表')).toBeTruthy();
    expect(screen.getByText('私有排产订单表')).toBeTruthy();
    expect(screen.getByText('6 个字段')).toBeTruthy();
    expect(screen.getByText('已就绪')).toBeTruthy();
    expect(screen.getByText('当前环境缺失')).toBeTruthy();

    const copyRadio = screen.getByRole('radio', { name: /另存为新工作台/ });
    const overwriteRadio = screen.getByRole('radio', { name: /覆盖更新现有工作台/ }) as HTMLButtonElement;
    expect(copyRadio.getAttribute('aria-checked')).toBe('true');
    expect(overwriteRadio.disabled).toBe(false);

    // Default confirm imports as copy
    fireEvent.click(screen.getByRole('button', { name: '导入为新工作台' }));
    expect(onConfirm).toHaveBeenLastCalledWith({ conflictStrategy: 'copy' });

    // Switch to overwrite
    fireEvent.click(overwriteRadio);
    expect(overwriteRadio.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '覆盖并导入' }));
    expect(onConfirm).toHaveBeenLastCalledWith({ conflictStrategy: 'overwrite' });

    // Shared read-only workbench disables overwrite
    cleanup();
    fixture(
      {
        conflict: {
          appId: 'review-app',
          name: 'Shared Board',
          role: 'shared',
          canOverwrite: false,
          hasCloudBinding: true,
        },
      },
      'en-US',
    );
    const enOverwrite = screen.getByRole('radio', { name: /Overwrite existing workbench/ }) as HTMLButtonElement;
    expect(enOverwrite.disabled).toBe(true);
    expect(
      screen.getByText('Shared read-only workbenches cannot be overwritten; import as a new copy instead.'),
    ).toBeTruthy();
  });

  it('shows inline staged progress bars while inspecting and importing', () => {
    fixture({}, 'zh-CN', null, {
      inspecting: true,
      inspection: null,
      fileName: 'EPL 排产.seedapp',
      progress: { operation: 'inspect', stage: 'extracting', percent: 25 },
    });
    expect(screen.getByText('EPL 排产')).toBeTruthy();
    expect(screen.getByText('正在解压并读取应用包…')).toBeTruthy();
    expect(screen.getByText('25%')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('25');
    expect((screen.getByRole('button', { name: '导入' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '关闭' }) as HTMLButtonElement).disabled).toBe(false);

    cleanup();
    fixture({}, 'zh-CN', null, {
      importing: true,
      progress: { operation: 'import', stage: 'syncing_collections', percent: 82, detail: '1/2' },
    });
    expect((screen.getByRole('button', { name: '正在导入…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/正在同步私有业务表结构…/)).toBeTruthy();
    expect(screen.getByText(/\(1\/2\)/)).toBeTruthy();
    expect(screen.getByText('82%')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('82');
    expect((screen.getByRole('button', { name: '取消' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '关闭' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

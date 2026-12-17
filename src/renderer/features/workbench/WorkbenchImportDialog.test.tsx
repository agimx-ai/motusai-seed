// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedAppImportInspection } from '@motus-ai/seed-sdk/workbench/contracts';
import { seedI18nResources } from '../../i18n/resources';
import { WorkbenchImportDialog } from './WorkbenchImportDialog';

afterEach(cleanup);

function fixture(
  overrides: Partial<SeedAppImportInspection> = {},
  locale = 'zh-CN',
  targetOrganizationName?: string | null,
  extraProps: {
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
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </I18nextProvider>
  );
  return { ...render(page()), page, onConfirm, onCancel };
}

describe('WorkbenchImportDialog', () => {
  it('shows a minimal confirmation with fallback hint when description is empty and allows importing', () => {
    const { onConfirm } = fixture();
    const dialog = screen.getByRole('dialog', { name: 'AI 交互式预排产沙盘' });
    expect(screen.queryByText('导入工作台')).toBeNull();
    expect(screen.getByText('AI 交互式预排产沙盘')).toBeTruthy();
    expect(screen.getByText('确认后将导入此工作台，完整信息与运行依赖可在「更多 → 属性」中查看。')).toBeTruthy();
    expect(dialog.textContent).not.toMatch(/review-app|App.tsx|notes.txt|查看详情|Zero-Trust/);
    const confirm = screen.getByRole('button', { name: '导入' });
    expect(document.activeElement).toBe(confirm);
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('shows workbench description when present and omits dataset/plugin/bundled-table lists even when requested', () => {
    fixture({
      meta: {
        id: 'recruitment-app',
        name: '招聘简历库',
        description: '团队招聘简历筛选与岗位管理工作台',
        icon: 'file-text',
        template: 'blank',
        workbenchApiVersion: 1,
        minSeedVersion: '0.4.0',
        datasets: ['plg_resume_collector_62b487.resumes'],
        capabilities: ['epl_recruitment_requirements'],
      },
      requestedDatasets: ['plg_resume_collector_62b487.resumes'],
      datasetDisplayNames: { 'plg_resume_collector_62b487.resumes': '简历记录' },
      requestedCapabilities: ['epl_recruitment_requirements'],
      bundledCollections: [{ slug: 'orders', displayName: '私有排产订单表', fieldCount: 6 }],
    });
    expect(screen.getByText('团队招聘简历筛选与岗位管理工作台')).toBeTruthy();
    expect(screen.queryByText('企业数据集')).toBeNull();
    expect(screen.queryByText('本地插件能力')).toBeNull();
    expect(screen.queryByText('将同步的私有业务表')).toBeNull();
    expect(screen.queryByText('plg_resume_collector_62b487.resumes')).toBeNull();
    expect(screen.queryByText('简历记录')).toBeNull();
    expect(screen.queryByText('epl_recruitment_requirements')).toBeNull();
    expect(screen.queryByText('私有排产订单表')).toBeNull();
    expect(screen.queryByRole('button', { name: '授权并导入' })).toBeNull();
    expect(screen.getByRole('button', { name: '导入' })).toBeTruthy();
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
    expect(
      screen.getByText('Ready to import this workbench. View full details and runtime dependencies anytime in More → Properties.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Import' })).toBeTruthy();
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

  it('defaults to copy on same-org conflict, supports overwrite, and disables overwrite for shared workbenches', () => {
    const { onConfirm } = fixture({
      conflict: {
        appId: 'review-app',
        name: 'AI 交互式预排产沙盘',
        role: 'owner',
        canOverwrite: true,
        hasCloudBinding: true,
      },
    });

    expect(screen.queryByText('当前组织已存在同名工作台「AI 交互式预排产沙盘」')).toBeNull();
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

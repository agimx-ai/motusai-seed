// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkbenchManifestAppEntry } from '@motus-ai/seed-sdk/workbench/contracts';
import type { WorkbenchAppTemplateStatus } from '../../../shared/workbench-templates';
import { WorkbenchTemplatePublishSubView } from './WorkbenchTemplatePublishSubView';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallbackOrOpts?: string | { defaultValue?: string }) =>
      typeof fallbackOrOpts === 'string' ? fallbackOrOpts : (fallbackOrOpts?.defaultValue ?? _key),
  }),
}));

const MOCK_APP: WorkbenchManifestAppEntry = {
  id: 'app-demo',
  name: '门店日报',
  description: '每日营收汇总',
  icon: 'layout-grid',
  pinned: false,
  order: 0,
  updatedAt: '2026-12-30T00:00:00Z',
};

const MOCK_STATUS: WorkbenchAppTemplateStatus = {
  edgeConnected: true,
  cloudConnected: true,
  canPublishOfficial: true,
  hasLocalCodeChanges: false,
  edgeTemplate: null,
  localTemplate: null,
  officialTemplate: null,
  sampleDataPreview: {
    tables: [
      {
        slug: 'daily_sales',
        displayName: '营收明细',
        storage: 'edge_collection',
        rowCount: 12,
        cappedRowCount: 12,
        truncated: false,
      },
    ],
    totalRows: 12,
    cappedTotalRows: 12,
    hasTruncated: false,
  },
};

describe('WorkbenchTemplatePublishSubView', () => {
  const workbenchTemplateCall = vi.fn();

  beforeEach(() => {
    workbenchTemplateCall.mockReset();
    workbenchTemplateCall.mockImplementation(async (op: { kind: string }) => {
      if (op.kind === 'capture_cover') {
        return {
          ok: true,
          base64: 'ZmFrZQ==',
          mimeType: 'image/jpeg',
          dataUrl: 'data:image/jpeg;base64,ZmFrZQ==',
        };
      }
      if (op.kind === 'publish') {
        return { id: 'tpl-1', version: 1 };
      }
      return { ok: true };
    });
    (window as unknown as { motusSeed?: Record<string, unknown> }).motusSeed = {
      workbenchTemplateCall,
    };
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as { motusSeed?: Record<string, unknown> }).motusSeed;
  });

  it('hides official curated target for normal users and shows it only for platform admin/developer', async () => {
    const { rerender } = render(
      <WorkbenchTemplatePublishSubView
        app={MOCK_APP}
        status={{ ...MOCK_STATUS, canPublishOfficial: false }}
        canPublishOfficial={false}
        teamDepartmentIds={[]}
        teamUserIds={[]}
        onOpenTeamScopePicker={vi.fn()}
        onPublishedOrRemoved={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    expect(screen.queryByText('官方精选')).toBeNull();
    expect(screen.getByText('我的模板')).toBeTruthy();
    expect(screen.getByText('企业团队')).toBeTruthy();

    rerender(
      <WorkbenchTemplatePublishSubView
        app={MOCK_APP}
        status={MOCK_STATUS}
        canPublishOfficial
        teamDepartmentIds={[]}
        teamUserIds={[]}
        onOpenTeamScopePicker={vi.fn()}
        onPublishedOrRemoved={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    expect(screen.getByText('官方精选')).toBeTruthy();
    expect(screen.queryByText('仅自己可见，自动同步企业云端')).toBeNull();

    // Toggle sample data switch and check table preview appears
    const sampleToggle = screen.getByRole('switch', { name: '附带示例数据' });
    fireEvent.click(sampleToggle);

    await waitFor(() => {
      expect(screen.getByText('营收明细')).toBeTruthy();
      expect(screen.getByText('12 条')).toBeTruthy();
    });

    // Select official target and publish
    fireEvent.click(screen.getByText('官方精选').closest('button')!);
    expect(screen.queryByText('发布至全平台官方模板库，所有登录用户可见')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '发布到官方精选' }));

    await waitFor(() => {
      expect(workbenchTemplateCall).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'publish',
          input: expect.objectContaining({
            appId: 'app-demo',
            target: 'official',
            includeSampleData: true,
          }),
        }),
      );
    });
  });

  it('supports appending multiple captures, setting any image as cover, and submitting ordered previewImages', async () => {
    let captureCount = 0;
    workbenchTemplateCall.mockImplementation(async (op: { kind: string }) => {
      if (op.kind === 'capture_cover') {
        captureCount += 1;
        const b64 = captureCount === 1 ? 'SU1HMQ==' : 'SU1HMg==';
        return {
          ok: true,
          base64: b64,
          mimeType: 'image/jpeg',
          dataUrl: `data:image/jpeg;base64,${b64}`,
        };
      }
      if (op.kind === 'publish') {
        return { id: 'tpl-multi', version: 1 };
      }
      return { ok: true };
    });

    render(
      <WorkbenchTemplatePublishSubView
        app={MOCK_APP}
        status={MOCK_STATUS}
        canPublishOfficial
        teamDepartmentIds={[]}
        teamUserIds={[]}
        onOpenTeamScopePicker={vi.fn()}
        onPublishedOrRemoved={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    // Wait for initial auto-capture (1/6)
    await waitFor(() => {
      expect(screen.getByText('1/6')).toBeTruthy();
    });

    // Append second capture (2/6) — active selection jumps to index 1
    fireEvent.click(screen.getByRole('button', { name: '截图' }));
    await waitFor(() => {
      expect(screen.getByText('2/6')).toBeTruthy();
    });

    // Promote second screenshot to cover (index 0)
    fireEvent.click(screen.getByRole('button', { name: '设为封面' }));
    fireEvent.click(screen.getByRole('button', { name: '发布到我的模板' }));

    await waitFor(() => {
      expect(workbenchTemplateCall).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'publish',
          input: expect.objectContaining({
            previewImages: [
              { kind: 'upload', base64: 'SU1HMg==', mimeType: 'image/jpeg' },
              { kind: 'upload', base64: 'SU1HMQ==', mimeType: 'image/jpeg' },
            ],
          }),
        }),
      );
    });
  });

  it('uses the scope picker directly for team visibility (including all-org) without a redundant org/custom tab bar', async () => {
    const onOpenTeamScopePicker = vi.fn();
    const { rerender } = render(
      <WorkbenchTemplatePublishSubView
        app={MOCK_APP}
        status={MOCK_STATUS}
        canPublishOfficial
        teamAllOrg={false}
        teamDepartmentIds={[]}
        teamUserIds={[]}
        onOpenTeamScopePicker={onOpenTeamScopePicker}
        onPublishedOrRemoved={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('企业团队').closest('button')!);
    expect(screen.queryByText('指定范围')).toBeNull();
    expect(screen.getByText('点击选择可见范围')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '发布到企业团队' }));
    expect(onOpenTeamScopePicker).toHaveBeenCalledTimes(1);

    rerender(
      <WorkbenchTemplatePublishSubView
        app={MOCK_APP}
        status={MOCK_STATUS}
        canPublishOfficial
        teamAllOrg
        teamDepartmentIds={[]}
        teamUserIds={[]}
        onOpenTeamScopePicker={onOpenTeamScopePicker}
        onPublishedOrRemoved={vi.fn()}
        onDone={vi.fn()}
      />,
    );

    expect(screen.getByText('企业全员')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '发布到企业团队' }));

    await waitFor(() => {
      expect(workbenchTemplateCall).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: 'publish',
          input: expect.objectContaining({
            target: 'team',
            visibility: 'org',
          }),
        }),
      );
    });
  });

  it('uses the unified ConfirmDialog modal instead of an inline box when unpublishing a template', async () => {
    const onPublishedOrRemoved = vi.fn().mockResolvedValue(undefined);
    const onDone = vi.fn();

    render(
      <WorkbenchTemplatePublishSubView
        app={MOCK_APP}
        status={{
          ...MOCK_STATUS,
          edgeTemplate: {
            id: 'tpl-edge-1',
            source: 'personal',
            visibility: 'private',
            title: '门店日报',
            description: '每日营收汇总',
            icon: 'layout-grid',
            featured: false,
            sortOrder: 0,
            version: 1,
            coverUrl: null,
            useCount: 2,
            includeSampleData: false,
            sampleRowCount: 0,
            manifestSummary: {
              collections: [],
              playbooks: [],
              functions: [],
              datasets: [],
              capabilities: [],
              includeSampleData: false,
              sampleRowCount: 0,
            },
            authorName: 'Tester',
            isOwner: true,
            createdAt: '2026-12-30T00:00:00Z',
            updatedAt: '2026-12-30T00:00:00Z',
          },
        }}
        canPublishOfficial={false}
        teamDepartmentIds={[]}
        teamUserIds={[]}
        onOpenTeamScopePicker={vi.fn()}
        onPublishedOrRemoved={onPublishedOrRemoved}
        onDone={onDone}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '下架我的模板' }));

    const alertDialog = await screen.findByRole('alertdialog');
    expect(alertDialog.textContent).toContain('确认下架「我的模板」？');
    expect(alertDialog.textContent).toContain('下架后模板库不再展示，原工作台和已创建的工作台均不受影响。');

    // Cancel closes the modal without unpublishing
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).toBeNull();
    });
    expect(workbenchTemplateCall).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'unpublish' }));

    // Reopen and confirm unpublish
    fireEvent.click(screen.getByRole('button', { name: '下架我的模板' }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: '确认下架' }));

    await waitFor(() => {
      expect(workbenchTemplateCall).toHaveBeenCalledWith({
        kind: 'unpublish',
        appId: 'app-demo',
        target: 'personal',
        templateId: 'tpl-edge-1',
      });
      expect(onPublishedOrRemoved).toHaveBeenCalledTimes(1);
      expect(onDone).toHaveBeenCalledTimes(1);
    });
  });

  it('supports selectively unpublishing one tier when both official and personal are published, and hydrates async status', async () => {
    const onPublishedOrRemoved = vi.fn().mockResolvedValue(undefined);
    const onDone = vi.fn();

    const dualStatus: WorkbenchAppTemplateStatus = {
      ...MOCK_STATUS,
      edgeTemplate: {
        id: 'tpl-personal-1',
        source: 'personal',
        visibility: 'private',
        title: '个人版日报',
        description: '仅自己用',
        icon: 'layout-grid',
        featured: false,
        sortOrder: 0,
        version: 2,
        coverUrl: null,
        useCount: 1,
        includeSampleData: false,
        sampleRowCount: 0,
        manifestSummary: {
          collections: [],
          playbooks: [],
          functions: [],
          datasets: [],
          capabilities: [],
          includeSampleData: false,
          sampleRowCount: 0,
        },
        authorName: 'Tester',
        isOwner: true,
        updatedAt: '2026-12-30T00:00:00Z',
      },
      officialTemplate: {
        id: 'tpl-official-1',
        source: 'official',
        visibility: 'official',
        title: '官方精选日报',
        description: '全平台可用',
        icon: 'layout-grid',
        featured: true,
        sortOrder: 10,
        version: 1,
        coverUrl: null,
        useCount: 12,
        includeSampleData: true,
        sampleRowCount: 5,
        manifestSummary: {
          collections: [],
          playbooks: [],
          functions: [],
          datasets: [],
          capabilities: [],
          includeSampleData: true,
          sampleRowCount: 5,
        },
        authorName: 'MotusAI 官方',
        isOwner: true,
        updatedAt: '2026-12-30T00:00:00Z',
      },
    };

    // Start with status=null (loading) then resolve asynchronously
    const { rerender } = render(
      <WorkbenchTemplatePublishSubView
        app={MOCK_APP}
        status={null}
        canPublishOfficial
        teamDepartmentIds={[]}
        teamUserIds={[]}
        onOpenTeamScopePicker={vi.fn()}
        onPublishedOrRemoved={onPublishedOrRemoved}
        onDone={onDone}
      />,
    );

    rerender(
      <WorkbenchTemplatePublishSubView
        app={MOCK_APP}
        status={dualStatus}
        canPublishOfficial
        teamDepartmentIds={[]}
        teamUserIds={[]}
        onOpenTeamScopePicker={vi.fn()}
        onPublishedOrRemoved={onPublishedOrRemoved}
        onDone={onDone}
      />,
    );

    // Automatically hydrated to official tab with official title and tier-specific buttons
    await waitFor(() => {
      expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('官方精选日报');
    });
    expect(screen.getAllByTitle('已上架')).toHaveLength(2);
    expect(screen.getByRole('button', { name: '更新官方精选（v2）' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '下架官方精选' })).toBeTruthy();

    // Switching to personal tab syncs personal title and shows personal action buttons
    fireEvent.click(screen.getByText('我的模板').closest('button')!);
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('个人版日报');
    expect(screen.getByRole('button', { name: '更新我的模板（v3）' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '下架我的模板' })).toBeTruthy();

    // Switch back to official and unpublish only official
    fireEvent.click(screen.getByText('官方精选').closest('button')!);
    fireEvent.click(screen.getByRole('button', { name: '下架官方精选' }));
    const alertDialog = await screen.findByRole('alertdialog');
    expect(alertDialog.textContent).toContain('确认下架「官方精选」？');
    expect(alertDialog.textContent).toContain('仅从当前层级下架，其他已上架层级、原工作台及已创建的工作台均不受影响。');

    fireEvent.click(screen.getByRole('button', { name: '确认下架' }));
    await waitFor(() => {
      expect(workbenchTemplateCall).toHaveBeenCalledWith({
        kind: 'unpublish',
        appId: 'app-demo',
        target: 'official',
        templateId: 'tpl-official-1',
      });
    });
    // Because personal tier is still published, stay in subview and switch to remaining tier instead of closing
    expect(onDone).not.toHaveBeenCalled();
  });
});

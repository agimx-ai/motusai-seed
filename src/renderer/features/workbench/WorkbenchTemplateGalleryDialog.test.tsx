// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  WorkbenchTemplateDetail,
  WorkbenchTemplateListResponse,
} from '../../../shared/workbench-templates';
import { WorkbenchTemplateGalleryDialog } from './WorkbenchTemplateGalleryDialog';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, fallbackOrOpts?: string | { defaultValue?: string }) =>
      typeof fallbackOrOpts === 'string' ? fallbackOrOpts : (fallbackOrOpts?.defaultValue ?? _key),
  }),
}));

const MOCK_LIST: WorkbenchTemplateListResponse = {
  cloudConnected: true,
  edgeConnected: true,
  templates: [
    {
      id: 'tpl-official-1',
      source: 'official',
      title: '项目进展 AI 总结',
      description: 'AI 智能总结任务进展，快速呈现关键节点。',
      icon: 'layout-grid',
      visibility: 'official',
      featured: true,
      sortOrder: 10,
      version: 2,
      coverUrl: null,
      includeSampleData: true,
      sampleRowCount: 6,
      manifestSummary: {
        collections: [{ slug: 'tasks', displayName: '任务表', fieldCount: 5, sampleRowCount: 6 }],
        playbooks: [],
        functions: [],
        datasets: [],
        capabilities: [],
        includeSampleData: true,
        sampleRowCount: 6,
      },
      authorName: 'MotusAI 官方',
      isOwner: false,
      useCount: 42,
      updatedAt: '2026-12-30T00:00:00Z',
    },
    {
      id: 'tpl-team-1',
      source: 'team',
      title: '华南产线排产看板',
      description: '车间接单与排产进度看板。',
      icon: 'layout-grid',
      visibility: 'org',
      featured: false,
      sortOrder: 100,
      version: 1,
      coverUrl: null,
      includeSampleData: false,
      sampleRowCount: 0,
      manifestSummary: {
        collections: [],
        playbooks: [],
        functions: [],
        datasets: ['erp_orders'],
        capabilities: [],
        includeSampleData: false,
        sampleRowCount: 0,
      },
      authorName: '张工',
      isOwner: false,
      useCount: 9,
      updatedAt: '2026-12-30T00:00:00Z',
    },
  ],
};

const MOCK_DETAIL: WorkbenchTemplateDetail = {
  ...MOCK_LIST.templates[0]!,
  dependencies: [],
};

describe('WorkbenchTemplateGalleryDialog', () => {
  const workbenchTemplateCall = vi.fn();

  beforeEach(() => {
    workbenchTemplateCall.mockReset();
    workbenchTemplateCall.mockImplementation(async (op: { kind: string }) => {
      if (op.kind === 'list') return MOCK_LIST;
      if (op.kind === 'detail') return MOCK_DETAIL;
      if (op.kind === 'instantiate') {
        return {
          appId: 'app-new-1',
          name: '项目进展 AI 总结',
          sampleRowCount: 6,
          missingDatasets: [],
          missingCapabilities: [],
        };
      }
      return {};
    });
    (window as unknown as { motusSeed?: Record<string, unknown> }).motusSeed = {
      workbenchTemplateCall,
    };
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as { motusSeed?: Record<string, unknown> }).motusSeed;
  });

  it('renders official and team sections, opens preview confirmation on click, and triggers instantiate with a single primary button', async () => {
    const onClose = vi.fn();
    const onInstantiated = vi.fn();

    render(
      <WorkbenchTemplateGalleryDialog
        open
        onClose={onClose}
        onStartBlank={vi.fn()}
        onImportSeedApp={vi.fn()}
        onInstantiated={onInstantiated}
      />,
    );

    const cardHeading = await screen.findByText('项目进展 AI 总结');
    expect(screen.getByText('华南产线排产看板')).toBeTruthy();

    fireEvent.click(cardHeading.closest('button')!);

    await waitFor(() => {
      expect(screen.getByText('模板包含内容')).toBeTruthy();
      expect(screen.getByText('任务表')).toBeTruthy();
      expect(screen.getByText('使用此模板')).toBeTruthy();
    });
    expect(screen.queryByText('使用并微调')).toBeNull();
    expect(screen.queryByText('使用并适配依赖')).toBeNull();

    fireEvent.click(screen.getByText('使用此模板').closest('button')!);

    await waitFor(() => {
      expect(onInstantiated).toHaveBeenCalledWith(
        expect.objectContaining({ appId: 'app-new-1', sampleRowCount: 6 }),
        'use',
      );
      expect(onClose).toHaveBeenCalled();
    });
  });

  it('hides empty structure box for zero-table templates and switches the single action to adapt mode when dependencies are missing', async () => {
    const onInstantiated = vi.fn();
    workbenchTemplateCall.mockImplementation(async (op: { kind: string }) => {
      if (op.kind === 'list') return MOCK_LIST;
      if (op.kind === 'detail') {
        return {
          ...MOCK_LIST.templates[1]!,
          dependencies: [{ kind: 'dataset', id: 'erp_orders', label: 'ERP 订单', status: 'missing' }],
        };
      }
      if (op.kind === 'instantiate') {
        return {
          appId: 'app-new-2',
          name: '华南产线排产看板',
          sampleRowCount: 0,
          missingDatasets: ['erp_orders'],
          missingCapabilities: [],
        };
      }
      return {};
    });

    render(
      <WorkbenchTemplateGalleryDialog
        open
        onClose={vi.fn()}
        onInstantiated={onInstantiated}
      />,
    );

    const teamCard = await screen.findByText('华南产线排产看板');
    fireEvent.click(teamCard.closest('button')!);

    await waitFor(() => {
      expect(screen.getByText('ERP 订单')).toBeTruthy();
    });
    expect(screen.queryByText('模板包含内容')).toBeNull();
    expect(screen.queryByText('使用此模板')).toBeNull();
    const adaptBtn = screen.getByText('使用并适配依赖').closest('button')!;
    fireEvent.click(adaptBtn);

    await waitFor(() => {
      expect(onInstantiated).toHaveBeenCalledWith(
        expect.objectContaining({ appId: 'app-new-2', missingDatasets: ['erp_orders'] }),
        'customize',
      );
    });
  });

  it('supports multi-image carousel navigation via arrows, thumbnails, and keyboard arrows', async () => {
    const multiUrls = [
      'data:image/png;base64,AAA',
      'data:image/png;base64,BBB',
      'data:image/png;base64,CCC',
    ];
    workbenchTemplateCall.mockImplementation(async (op: { kind: string }) => {
      if (op.kind === 'list') {
        return {
          ...MOCK_LIST,
          templates: [
            {
              ...MOCK_LIST.templates[0]!,
              coverUrl: multiUrls[0]!,
              previewUrls: multiUrls,
            },
          ],
        };
      }
      if (op.kind === 'detail') {
        return {
          ...MOCK_DETAIL,
          coverUrl: multiUrls[0]!,
          previewUrls: multiUrls,
        };
      }
      return {};
    });

    render(
      <WorkbenchTemplateGalleryDialog
        open
        onClose={vi.fn()}
        onInstantiated={vi.fn()}
      />,
    );

    const card = await screen.findByText('项目进展 AI 总结');
    const initialDialog = document.querySelector('[data-slot="dialog-content"]');
    const initialOverlay = document.querySelector('.seed-dialog-overlay');
    const initialCloseBtn = screen.getByRole('button', { name: '关闭' });
    fireEvent.click(card.closest('button')!);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '查看第 1 张预览图' }).getAttribute('aria-current')).toBe('true');
    });
    // Shared top bar preserves the exact close button node & dialog shell across gallery -> detail
    expect(screen.getByRole('button', { name: '关闭' })).toBe(initialCloseBtn);
    expect(document.querySelector('[data-slot="dialog-content"]')).toBe(initialDialog);

    fireEvent.click(screen.getByRole('button', { name: '下一张预览图' }));
    expect(screen.getByRole('button', { name: '查看第 2 张预览图' }).getAttribute('aria-current')).toBe('true');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('button', { name: '查看第 3 张预览图' }).getAttribute('aria-current')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '查看第 1 张预览图' }));
    expect(screen.getByRole('button', { name: '查看第 1 张预览图' }).getAttribute('aria-current')).toBe('true');

    // Detail preview renders uncropped via object-contain and opens fullscreen ImagePreview on click
    const firstSlideImg = screen.getByAltText('项目进展 AI 总结 (1/3)');
    expect(firstSlideImg.className).toContain('object-contain');
    fireEvent.click(firstSlideImg);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '关闭预览' })).toBeTruthy();
    });
    // Opening ImagePreview must NOT unmount/remount DialogOverlay or DialogContent
    expect(document.querySelector('.seed-dialog-overlay')).toBe(initialOverlay);
    expect(document.querySelector('[data-slot="dialog-content"]')).toBe(initialDialog);

    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '关闭预览' })).toBeNull();
    });
    // Closing ImagePreview keeps the template detail view open without remounting the dialog
    expect(screen.getByText('返回模板库')).toBeTruthy();
    expect(document.querySelector('.seed-dialog-overlay')).toBe(initialOverlay);
    expect(document.querySelector('[data-slot="dialog-content"]')).toBe(initialDialog);
  });

  it('allows withdrawing owned templates and staff-managed official templates directly from the gallery detail view', async () => {
    const ownedTeamItem = {
      ...MOCK_LIST.templates[1]!,
      isOwner: true,
    };
    const listWithOwned: WorkbenchTemplateListResponse = {
      ...MOCK_LIST,
      templates: [MOCK_LIST.templates[0]!, ownedTeamItem],
    };
    let removedIds = new Set<string>();
    const onTemplateRemoved = vi.fn();

    workbenchTemplateCall.mockImplementation(async (op: { kind: string; templateId?: string }) => {
      if (op.kind === 'list') {
        return {
          ...listWithOwned,
          templates: listWithOwned.templates.filter((item) => !removedIds.has(item.id)),
        };
      }
      if (op.kind === 'detail') {
        const found = listWithOwned.templates.find((item) => item.id === op.templateId)!;
        return { ...found, dependencies: [] };
      }
      if (op.kind === 'unpublish' && op.templateId) {
        removedIds.add(op.templateId);
        return { ok: true };
      }
      return {};
    });

    const { rerender } = render(
      <WorkbenchTemplateGalleryDialog
        open
        canPublishOfficial={false}
        onClose={vi.fn()}
        onTemplateRemoved={onTemplateRemoved}
        onInstantiated={vi.fn()}
      />,
    );

    // Non-staff opening official template must NOT see unpublish button
    const officialCard = await screen.findByText('项目进展 AI 总结');
    fireEvent.click(officialCard.closest('button')!);
    await screen.findByText('返回模板库');
    expect(screen.queryByRole('button', { name: '下架' })).toBeNull();

    // Go back and open owned team template -> unpublish button IS shown
    fireEvent.click(screen.getByText('返回模板库').closest('button')!);
    const ownedCard = await screen.findByText('华南产线排产看板');
    fireEvent.click(ownedCard.closest('button')!);
    await screen.findByRole('button', { name: '下架' });

    fireEvent.click(screen.getByRole('button', { name: '下架' }));
    const confirmModal = await screen.findByRole('alertdialog');
    expect(confirmModal.textContent).toContain('确认下架「华南产线排产看板」？');

    fireEvent.click(screen.getByRole('button', { name: '确认下架' }));
    await waitFor(() => {
      expect(workbenchTemplateCall).toHaveBeenCalledWith({
        kind: 'unpublish',
        target: 'team',
        templateId: 'tpl-team-1',
      });
    });
    await waitFor(() => {
      expect(screen.queryByText('华南产线排产看板')).toBeNull();
    });
    expect(onTemplateRemoved).toHaveBeenCalledTimes(1);

    // Platform staff CAN unpublish official templates from gallery
    rerender(
      <WorkbenchTemplateGalleryDialog
        open
        canPublishOfficial
        onClose={vi.fn()}
        onTemplateRemoved={onTemplateRemoved}
        onInstantiated={vi.fn()}
      />,
    );
    const officialCard2 = await screen.findByText('项目进展 AI 总结');
    fireEvent.click(officialCard2.closest('button')!);
    fireEvent.click(await screen.findByRole('button', { name: '下架' }));
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: '确认下架' }));
    await waitFor(() => {
      expect(workbenchTemplateCall).toHaveBeenCalledWith({
        kind: 'unpublish',
        target: 'official',
        templateId: 'tpl-official-1',
      });
    });
  });

  it('centers borderless empty state vertically inside the gallery scroll container while keeping scrollbar gutter', async () => {
    workbenchTemplateCall.mockImplementation(async (op: { kind: string }) => {
      if (op.kind === 'list') {
        return {
          cloudConnected: true,
          edgeConnected: true,
          templates: [],
        };
      }
      return {};
    });

    render(
      <WorkbenchTemplateGalleryDialog
        open
        onClose={vi.fn()}
        onInstantiated={vi.fn()}
      />,
    );

    const emptyHeading = await screen.findByText('暂无模板');
    const emptyRoot = emptyHeading.parentElement!;
    const scrollContainer = emptyRoot.parentElement!;

    expect(emptyRoot.className).toContain('flex-1');
    expect(emptyRoot.className).toContain('border-0');
    expect(emptyRoot.className).toContain('bg-transparent');
    expect(emptyRoot.querySelector('svg')).toBeNull();
    expect(scrollContainer.className).toContain('flex-col');
    expect(scrollContainer.className).toContain('overflow-y-scroll');
  });
});

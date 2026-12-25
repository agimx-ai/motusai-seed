// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWorkStateSnapshot } from '../../../shared/browser-work';
import { SeedI18nProvider } from '../../i18n';
import { BrowserPopoverOverlay } from './BrowserPopoverOverlay';

function buildState(overrides?: Partial<BrowserWorkStateSnapshot>): BrowserWorkStateSnapshot {
  return {
    mode: 'idle',
    tabs: [
      {
        id: 'tab-1',
        title: '企业微信',
        url: 'https://work.weixin.qq.com/',
        displayHost: 'work.weixin.qq.com',
        isLoading: false,
        canGoBack: false,
        canGoForward: false,
        zoomFactor: 1,
        devicePreset: 'desktop',
        active: true,
        isBlank: false,
      },
    ],
    activeTabId: 'tab-1',
    annotations: [],
    activeAnnotationId: null,
    annotationsHidden: false,
    bookmarks: [],
    credentialsCount: 0,
    activeOriginCredentials: [],
    pendingSavePrompt: null,
    handover: null,
    agentActivity: { runId: null, stepLabel: '', stepCount: 0, paused: false, status: 'idle' },
    recording: {
      active: false,
      paused: false,
      tabId: null,
      startUrl: '',
      siteOrigin: '',
      steps: [],
      snapshots: {},
      draftPlaybook: null,
      draftYaml: '',
      startedAt: null,
    },
    playbooks: [],
    pendingPlaybookHealUpdate: null,
    composer: {
      visible: true,
      expanded: false,
      activeSessionId: '',
      activeRunId: null,
      modelId: '',
      thinkingLevel: '',
      approvalMode: '',
    },
    popover: 'composer-options',
    popoverAnchor: { x: 760, y: 620, width: 28, height: 28 },
    omnibox: null,
    modalPanel: null,
    findInPage: { active: false, query: '', activeMatchOrdinal: 0, matches: 0 },
    downloads: [],
    settings: {
      homeUrl: '',
      autoPromptSavePassword: true,
      executorModelProfileId: '',
      defaultDevicePreset: 'desktop',
      glowPreset: 'aurora',
    },
    pagePlaceholderDataUrl: null,
    ...overrides,
  };
}

describe('BrowserPopoverOverlay composer-options', () => {
  const updateOptionsMock = vi.fn(async () => undefined);
  const closePopoverMock = vi.fn(async () => undefined);
  const updateAnnotationCommentMock = vi.fn(async () => undefined);
  const removeAnnotationMock = vi.fn(async () => undefined);
  const focusAnnotationMock = vi.fn(async () => undefined);
  const playbookRunMock = vi.fn(async () => ({ ok: true }));
  const playbookGetMock = vi.fn(async () => ({
    playbook: {
      id: 'pb-1',
      name: '月度报表抓取',
      steps: [
        { id: 's1', action: 'navigate', intent: '打开 OA 报表页' },
        { id: 's2', action: 'click', intent: '点击导出报表' },
      ],
    },
    yaml: 'version: 1\nname: 月度报表抓取\nsteps: []\n',
    snapshots: {
      s1: {
        step_id: 's1',
        data_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
        captured_at: '2026-12-25T00:00:00Z',
      },
      s2: {
        step_id: 's2',
        data_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
        rect: { x: 200, y: 120, width: 100, height: 36 },
        viewport: { width: 1000, height: 700 },
        captured_at: '2026-12-25T00:00:01Z',
      },
    },
  }));
  const playbookClearSnapshotsMock = vi.fn(async () => true);
  const playbookDeleteMock = vi.fn(async () => true);
  const healApplyMock = vi.fn(async () => null);
  const healDismissMock = vi.fn(async () => undefined);

  beforeEach(() => {
    updateOptionsMock.mockClear();
    closePopoverMock.mockClear();
    updateAnnotationCommentMock.mockClear();
    removeAnnotationMock.mockClear();
    focusAnnotationMock.mockClear();
    playbookRunMock.mockClear();
    playbookGetMock.mockClear();
    playbookClearSnapshotsMock.mockClear();
    playbookDeleteMock.mockClear();
    healApplyMock.mockClear();
    healDismissMock.mockClear();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        snapshot: vi.fn(async () => ({
          user: { id: 'u1' },
          themePreference: 'light',
          agentApprovalMode: 'request_approval',
        })),
        subscribe: vi.fn(() => () => undefined),
        browserWorkGetState: vi.fn(async () => buildState()),
        browserWorkClosePopover: closePopoverMock,
        browserWorkUpdateComposerOptions: updateOptionsMock,
        browserWorkUpdateAnnotationComment: updateAnnotationCommentMock,
        browserWorkRemoveAnnotation: removeAnnotationMock,
        browserWorkFocusAnnotation: focusAnnotationMock,
        browserWorkPlaybookRun: playbookRunMock,
        browserWorkPlaybookGet: playbookGetMock,
        browserWorkPlaybookClearSnapshots: playbookClearSnapshotsMock,
        browserWorkPlaybookDelete: playbookDeleteMock,
        browserWorkPlaybookHealApply: healApplyMock,
        browserWorkPlaybookHealDismiss: healDismissMock,
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [
            {
              id: 'm-luna',
              name: 'GPT-6-Luna',
              provider: 'openai',
              is_default: true,
              thinking_levels: ['off', 'low', 'medium', 'high'],
              default_thinking_level: 'medium',
            },
            {
              id: 'm-sol',
              name: 'GPT-6.1 Sol',
              provider: 'openai',
              is_default: false,
              thinking_levels: ['low', 'medium', 'high'],
              default_thinking_level: 'high',
            },
          ],
        })),
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('mounts the canonical SDK ModelPicker directly and propagates model and approval selections', async () => {
    const { container } = render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserPopoverOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    const dialog = await screen.findByRole('dialog', { name: '模型与操作权限' });
    expect(dialog.querySelector('[data-slot="model-picker"]')).not.toBeNull();

    // Open the real SDK ModelPicker and pick the second model
    const modelTrigger = await waitFor(() => {
      const btn = dialog.querySelector<HTMLButtonElement>('[data-slot="model-picker"] button');
      expect(btn).not.toBeNull();
      expect(btn?.textContent).toContain('GPT-6-Luna');
      return btn!;
    });
    fireEvent.click(modelTrigger);

    await screen.findByRole('option', { name: /GPT-6\.1 Sol/ });
    expect(document.querySelector('[data-slot="model-picker-frame"]')).not.toBeNull();

    // Clicking outside while ModelPicker is open closes only ModelPicker without closing the options card
    fireEvent.pointerDown(container);
    expect(closePopoverMock).not.toHaveBeenCalled();

    // Reopen ModelPicker and select the second model
    fireEvent.click(modelTrigger);
    const option = await screen.findByRole('option', { name: /GPT-6\.1 Sol/ });
    fireEvent.click(option);
    await waitFor(() => {
      expect(updateOptionsMock).toHaveBeenCalledWith({
        modelId: 'm-sol',
        thinkingLevel: 'medium',
      });
    });

    // Switch approval mode to full_access via Row 2
    fireEvent.click(screen.getByRole('button', { name: /请求确认/ }));
    fireEvent.click(screen.getByRole('button', { name: /完全访问/ }));
    expect(updateOptionsMock).toHaveBeenCalledWith({ approvalMode: 'full_access' });

    // Once ModelPicker is closed, clicking outside dismisses the options card cleanly
    await waitFor(() => {
      expect(document.querySelector('[data-slot="model-picker-frame"]')).toBeNull();
    });
    fireEvent.pointerDown(container);
    expect(closePopoverMock).toHaveBeenCalledTimes(1);
  });

  it('renders saved playbooks popover with inline parameter run, YAML preview, and two-step delete', async () => {
    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      buildState({
        popover: 'playbooks',
        popoverAnchor: { x: 900, y: 36, width: 28, height: 28 },
        playbooks: [
          {
            id: 'pb-1',
            name: '月度报表抓取',
            description: '打开 OA 导出月报',
            site_origin: 'https://oa.company.com',
            start_url: 'https://oa.company.com/reports',
            risk_level: 'read',
            inputs: [{ key: 'month', label: '查询月份', type: 'date', default: '2026-12' }],
            outputs: [{ key: 'report', kind: 'table', label: '报表数据' }],
            step_count: 4,
            snapshot_count: 2,
            updated_at: '2026-12-25T00:00:00Z',
          },
        ],
      }),
    );

    render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserPopoverOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    await screen.findByText('月度报表抓取');
    expect(screen.getByText(/oa\.company\.com/)).toBeTruthy();
    expect(screen.getByText(/2 张图/)).toBeTruthy();

    // Preview visual storyboard gallery & clear snapshots cleanly
    fireEvent.click(screen.getByRole('button', { name: '查看步骤分镜图' }));
    await screen.findByText('点击导出报表');
    fireEvent.click(screen.getByRole('button', { name: /清除截图/ }));
    expect(playbookClearSnapshotsMock).toHaveBeenCalledWith('pb-1');

    // Preview YAML
    fireEvent.click(screen.getByRole('button', { name: '查看 YAML 剧本' }));
    await screen.findByText(/pb-1\.yaml/);
    expect(playbookGetMock).toHaveBeenCalledWith('pb-1');

    // Click 运行 -> opens inline parameter form with default value, then execute
    fireEvent.click(screen.getByRole('button', { name: '运行' }));
    const paramInput = await screen.findByDisplayValue('2026-12');
    fireEvent.change(paramInput, { target: { value: '2027-01' } });
    fireEvent.click(screen.getByRole('button', { name: '立即执行' }));
    expect(playbookRunMock).toHaveBeenCalledWith({
      playbookId: 'pb-1',
      params: { month: '2027-01' },
    });

    // Two-step delete protection
    fireEvent.click(screen.getByRole('button', { name: '删除剧本' }));
    expect(playbookDeleteMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '确认删除剧本' }));
    expect(playbookDeleteMock).toHaveBeenCalledWith('pb-1');
  });

  it('reuses shared CanvasCommentPill and CanvasAnnotationsPreviewCard for browser annotations', async () => {
    const sampleAnnotation = {
      id: 'ann-1',
      index: 1,
      tabId: 'tab-1',
      url: 'https://work.weixin.qq.com/',
      pageTitle: '企业微信',
      mode: 'element' as const,
      label: '联系销售',
      tagName: 'button',
      cssSelector: 'button.sales',
      textExcerpt: '联系销售',
      rect: { x: 100, y: 120, width: 96, height: 36 },
      anchor: { x: 140, y: 132 },
      visible: true,
      viewport: { width: 1280, height: 800 },
      comment: '点这里看报价',
      createdAt: '2026-12-25T00:00:00Z',
    };

    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      buildState({
        popover: 'annotation-comment',
        popoverAnchor: { x: 340, y: 220, width: 1, height: 1 },
        activeAnnotationId: 'ann-1',
        annotations: [sampleAnnotation],
      }),
    );

    const first = render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserPopoverOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    const textarea = await screen.findByDisplayValue('点这里看报价');
    expect(screen.getByRole('button', { name: '语音评论' })).toBeTruthy();
    fireEvent.change(textarea, { target: { value: '帮我抓取这里的价格表' } });
    expect(updateAnnotationCommentMock).toHaveBeenCalledWith('ann-1', '帮我抓取这里的价格表');
    fireEvent.click(screen.getByRole('button', { name: '保存评论' }));
    expect(closePopoverMock).toHaveBeenCalledTimes(1);
    first.unmount();

    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      buildState({
        popover: 'annotations-preview',
        popoverAnchor: { x: 420, y: 620, width: 88, height: 28 },
        annotations: [sampleAnnotation],
      }),
    );

    render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserPopoverOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    await screen.findByText('联系销售');
    fireEvent.click(screen.getByRole('button', { name: /编辑注释 1/ }));
    expect(focusAnnotationMock).toHaveBeenCalledWith('ann-1');
    fireEvent.click(screen.getByRole('button', { name: /删除注释 1/ }));
    expect(removeAnnotationMock).toHaveBeenCalledWith('ann-1');
  });
});

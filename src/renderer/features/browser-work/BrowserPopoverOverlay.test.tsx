// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  const recordingStartMock = vi.fn(async () => ({ active: true }));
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
    recordingStartMock.mockClear();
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
        browserWorkRecordingStart: recordingStartMock,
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

  it('renders saved playbooks popover with storyboard preview, inline parameter run, and two-step delete without code viewer', async () => {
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

    // Primary 运行 button is anchored at the far right, after secondary icons
    const storyboardBtn = screen.getByRole('button', { name: '查看步骤分镜图' });
    const deleteBtn = screen.getByRole('button', { name: '删除剧本' });
    const runBtn = screen.getByRole('button', { name: '运行' });
    expect(
      storyboardBtn.compareDocumentPosition(runBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      deleteBtn.compareDocumentPosition(runBtn) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Preview visual storyboard gallery & clear snapshots cleanly
    fireEvent.click(storyboardBtn);
    await screen.findByText('点击导出报表');
    fireEvent.click(screen.getByRole('button', { name: /清除截图/ }));
    expect(playbookClearSnapshotsMock).toHaveBeenCalledWith('pb-1');

    // Code/YAML viewer button is removed
    expect(screen.queryByRole('button', { name: '查看 YAML 剧本' })).toBeNull();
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

    // Start recording directly from the unified playbooks popover header
    fireEvent.click(screen.getByRole('button', { name: '开始录制' }));
    expect(closePopoverMock).toHaveBeenCalled();
    expect(recordingStartMock).toHaveBeenCalledTimes(1);
  });

  it('shows primary start-recording CTA in empty playbooks popover and disables it on blank tabs', async () => {
    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      buildState({
        popover: 'playbooks',
        popoverAnchor: { x: 900, y: 36, width: 56, height: 28 },
        playbooks: [],
      }),
    );

    const view = render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserPopoverOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    const startBtn = await screen.findByRole('button', { name: '开始录制' });
    expect((startBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(startBtn);
    expect(closePopoverMock).toHaveBeenCalledTimes(1);
    expect(recordingStartMock).toHaveBeenCalledTimes(1);
    view.unmount();

    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      buildState({
        popover: 'playbooks',
        popoverAnchor: { x: 900, y: 36, width: 56, height: 28 },
        playbooks: [],
        tabs: [
          {
            id: 'tab-blank',
            title: '新标签页',
            url: 'about:blank',
            displayHost: '',
            isLoading: false,
            canGoBack: false,
            canGoForward: false,
            zoomFactor: 1,
            devicePreset: 'desktop',
            active: true,
            isBlank: true,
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

    const disabledStartBtn = await screen.findByRole('button', { name: '开始录制' });
    expect((disabledStartBtn as HTMLButtonElement).disabled).toBe(true);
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

  it('transitions cleanly from more-menu to find and omnibox popovers without hook-order crashes', async () => {
    const listeners = new Set<(ev: { type: string; state?: BrowserWorkStateSnapshot }) => void>();
    const findInPageMock = vi.fn(async () => undefined);
    const stopFindInPageMock = vi.fn(async () => undefined);
    const openPopoverMock = vi.fn(async () => undefined);

    (window.motusSeed.subscribe as ReturnType<typeof vi.fn>).mockImplementation(
      (cb: (ev: { type: string; state?: BrowserWorkStateSnapshot }) => void) => {
        listeners.add(cb);
        return () => {
          listeners.delete(cb);
        };
      },
    );
    const emit = (ev: { type: string; state?: BrowserWorkStateSnapshot }) => {
      for (const cb of listeners) cb(ev);
    };
    (window.motusSeed as Record<string, unknown>).browserWorkFindInPage = findInPageMock;
    (window.motusSeed as Record<string, unknown>).browserWorkStopFindInPage = stopFindInPageMock;
    (window.motusSeed as Record<string, unknown>).browserWorkOpenPopover = openPopoverMock;
    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      buildState({
        popover: 'more-menu',
        popoverAnchor: { x: 1180, y: 8, width: 28, height: 28 },
      }),
    );

    render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserPopoverOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    const findMenuItem = await screen.findByText('在页面中查找');
    fireEvent.click(findMenuItem);
    expect(openPopoverMock).toHaveBeenCalledWith(
      'find',
      expect.objectContaining({ width: 344, height: 84 }),
    );
    // Simulate synchronous popoverView shrink triggered by main process before state.popover updates to 'find'
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 344 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 84 });
    fireEvent(window, new Event('resize'));
    expect(closePopoverMock).not.toHaveBeenCalled();

    act(() => {
      emit({
        type: 'browser_work.changed',
        state: buildState({
          popover: 'find',
          popoverAnchor: null,
          findInPage: { active: true, query: '', activeMatchOrdinal: 0, matches: 0 },
        }),
      });
    });

    const findInput = await screen.findByPlaceholderText('在页面中查找...');
    fireEvent.change(findInput, { target: { value: '飞书' } });
    expect(findInPageMock).toHaveBeenCalledWith('飞书', true);

    act(() => {
      emit({
        type: 'browser_work.changed',
        state: buildState({
          popover: 'omnibox',
          popoverAnchor: null,
          omnibox: {
            query: 'feishu',
            activeIndex: 0,
            suggestions: [
              {
                id: 's1',
                title: '飞书官网',
                url: 'https://www.feishu.cn/',
                displayUrl: 'feishu.cn',
                source: 'history',
              },
            ],
          },
        }),
      });
    });

    await screen.findByText('飞书官网');

    act(() => {
      emit({
        type: 'browser_work.changed',
        state: buildState({ popover: null, popoverAnchor: null }),
      });
    });
  });

  it('disables page-only more-menu items on blank tabs', async () => {
    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      buildState({
        popover: 'more-menu',
        popoverAnchor: { x: 1180, y: 8, width: 28, height: 28 },
        tabs: [
          {
            id: 'tab-blank',
            title: '新标签页',
            url: 'about:blank',
            displayHost: '',
            isLoading: false,
            canGoBack: false,
            canGoForward: false,
            zoomFactor: 1,
            devicePreset: 'desktop',
            active: true,
            isBlank: true,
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

    const findItem = (await screen.findByRole('menuitem', { name: '在页面中查找' })) as HTMLButtonElement;
    const printItem = screen.getByRole('menuitem', { name: '打印' }) as HTMLButtonElement;
    const screenshotItem = screen.getByRole('menuitem', { name: '截取屏幕截图' }) as HTMLButtonElement;
    const settingsItem = screen.getByRole('menuitem', { name: '浏览器设置' }) as HTMLButtonElement;
    expect(findItem.disabled).toBe(true);
    expect(printItem.disabled).toBe(true);
    expect(screenshotItem.disabled).toBe(true);
    expect(settingsItem.disabled).toBe(false);
  });

  it('plays animated exit on main-driven popoverClosing and keeps new popover alive when cross-switching', async () => {
    const listeners = new Set<(ev: { type: string; state?: BrowserWorkStateSnapshot }) => void>();
    (window.motusSeed.subscribe as ReturnType<typeof vi.fn>).mockImplementation(
      (cb: (ev: { type: string; state?: BrowserWorkStateSnapshot }) => void) => {
        listeners.add(cb);
        return () => {
          listeners.delete(cb);
        };
      },
    );
    const emit = (ev: { type: string; state?: BrowserWorkStateSnapshot }) => {
      for (const cb of listeners) cb(ev);
    };
    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      buildState({
        popover: 'playbooks',
        popoverClosing: false,
        popoverAnchor: { x: 960, y: 8, width: 64, height: 28 },
        popoverViewportOffsetX: 220,
        popoverViewportOffsetY: 36,
      }),
    );

    render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserPopoverOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    await screen.findByRole('dialog', { name: '代劳剧本' });

    // 1. Cross-switch from playbooks -> vault: playbooks exits while vault opens and MUST NOT close vault
    act(() => {
      emit({
        type: 'browser_work.changed',
        state: buildState({
          popover: 'vault',
          popoverClosing: false,
          popoverAnchor: { x: 1040, y: 8, width: 28, height: 28 },
          popoverViewportOffsetX: 220,
          popoverViewportOffsetY: 36,
        }),
      });
    });

    await screen.findByRole('dialog', { name: '密码自动填充' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '代劳剧本' })).toBeNull();
    });
    expect(closePopoverMock).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: '密码自动填充' })).toBeTruthy();

    // 2. Main-driven popoverClosing (e.g. clicking the header trigger again or clicking outside on top bar)
    act(() => {
      emit({
        type: 'browser_work.changed',
        state: buildState({
          popover: 'vault',
          popoverClosing: true,
          popoverAnchor: { x: 1040, y: 8, width: 28, height: 28 },
          popoverViewportOffsetX: 220,
          popoverViewportOffsetY: 36,
        }),
      });
    });

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '密码自动填充' })).toBeNull();
      expect(closePopoverMock).toHaveBeenCalledTimes(1);
    });
  });
});

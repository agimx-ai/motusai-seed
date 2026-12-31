// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWorkStateSnapshot } from '../../../shared/browser-work';
import { SeedI18nProvider } from '../../i18n';
import { BrowserComposerOverlay } from './BrowserComposerOverlay';

function makeState(overrides?: Partial<BrowserWorkStateSnapshot>): BrowserWorkStateSnapshot {
  return {
    mode: 'idle',
    tabs: [
      {
        id: 'tab-1',
        title: 'OA 审批中心',
        url: 'https://oa.company.com/reports',
        displayHost: 'oa.company.com',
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
    popover: null,
    popoverAnchor: null,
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

describe('BrowserComposerOverlay teach-by-demonstration draft card & heal strip', () => {
  const savePlaybookMock = vi.fn(async () => ({ playbook: { id: 'pb-draft' }, yaml: '' }));
  const cancelRecordingMock = vi.fn(async () => undefined);
  const healApplyMock = vi.fn(async () => null);
  const healDismissMock = vi.fn(async () => undefined);
  const listeners = new Set<(ev: { type: string; state?: BrowserWorkStateSnapshot }) => void>();

  beforeEach(() => {
    savePlaybookMock.mockClear();
    cancelRecordingMock.mockClear();
    healApplyMock.mockClear();
    healDismissMock.mockClear();
    listeners.clear();

    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };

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
        subscribe: vi.fn((cb: (ev: { type: string; state?: BrowserWorkStateSnapshot }) => void) => {
          listeners.add(cb);
          return () => {
            listeners.delete(cb);
          };
        }),
        browserWorkGetState: vi.fn(async () =>
          makeState({
            mode: 'recording',
            recording: {
              active: true,
              paused: false,
              tabId: 'tab-1',
              startUrl: 'https://oa.company.com/reports',
              siteOrigin: 'https://oa.company.com',
              steps: [
                {
                  id: 'r1',
                  action: 'click',
                  intent: '点击「月度统计」',
                },
              ],
              snapshots: {},
              draftPlaybook: null,
              draftYaml: '',
              startedAt: '2026-12-25T05:00:00Z',
            },
          }),
        ),
        browserWorkSetComposerExpanded: vi.fn(async () => undefined),
        browserWorkSyncComposerBounds: vi.fn(async () => undefined),
        browserWorkFocusOverlay: vi.fn(async () => undefined),
        browserWorkRecordingCancel: cancelRecordingMock,
        browserWorkPlaybookOpenDraft: vi.fn(async () => ({})),
        browserWorkPlaybookSave: savePlaybookMock,
        browserWorkPlaybookRun: vi.fn(async () => ({ ok: true })),
        browserWorkPlaybookHealApply: healApplyMock,
        browserWorkPlaybookHealDismiss: healDismissMock,
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('hides bottom overlay during active recording and shows one-click heal banner when idle', async () => {
    render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserComposerOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    // 1. Active recording hides bottom chat input completely (controls live in header popover)
    await waitFor(() => {
      expect(screen.queryByPlaceholderText('告诉小黑要做什么')).toBeNull();
    });
    expect(screen.queryByRole('button', { name: /选区取数/ })).toBeNull();

    // 2. Idle state uses calm LiquidGlass 'pill' material, elevates to 'panel' on focus, with zero native title=
    for (const cb of listeners) {
      cb({
        type: 'browser_work.changed',
        state: makeState({ mode: 'idle' }),
      });
    }

    const input = await screen.findByPlaceholderText('告诉小黑要做什么');
    const surface = input.closest('[data-glass-variant]') as HTMLElement | null;
    expect(surface?.getAttribute('data-glass-variant')).toBe('pill');
    expect(surface?.getAttribute('data-focused')).toBe('false');
    expect(surface?.querySelector('button[title]')).toBeNull();

    fireEvent.focus(input);
    expect(surface?.getAttribute('data-glass-variant')).toBe('pill');
    expect(surface?.getAttribute('data-focused')).toBe('true');
    fireEvent.blur(input);
    expect(surface?.getAttribute('data-focused')).toBe('false');

    // 3. Emitting pendingPlaybookHealUpdate displays one-click update strip above idle composer
    for (const cb of listeners) {
      cb({
        type: 'browser_work.changed',
        state: makeState({
          mode: 'idle',
          pendingPlaybookHealUpdate: {
            id: 'pb_heal_1',
            playbook_id: 'pb-draft',
            playbook_name: '每月抓取 OA 审批报表',
            changes: [
              {
                step_id: 's4',
                intent: '点击查询订单',
                reason: '按钮已改名',
                previous_locator: { role: 'button', name: '查询订单' },
                updated_locator: { role: 'button', name: '立即查询', fallback_css: '#queryBtnV2' },
              },
            ],
            created_at: '2026-12-25T06:00:00Z',
          },
        }),
      });
    }

    await screen.findByText(/查询订单 → 立即查询/);
    fireEvent.click(screen.getByRole('button', { name: '更新剧本' }));
    expect(healApplyMock).toHaveBeenCalledWith('pb_heal_1');
  });

  it('reuses WorkbenchAttachmentTray for uploaded files and toggles fullscreen composer bounds on preview', async () => {
    const syncBoundsMock = window.motusSeed.browserWorkSyncComposerBounds as ReturnType<typeof vi.fn>;
    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      makeState({ mode: 'idle' }),
    );

    const { container } = render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserComposerOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    await screen.findByPlaceholderText('告诉小黑要做什么');

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).not.toBeNull();
    const noteFile = new File(['hello browser attachment'], 'notes.txt', { type: 'text/plain' });
    fireEvent.change(fileInput, { target: { files: [noteFile] } });

    const previewBtn = await screen.findByRole('button', { name: /预览 notes\.txt/ });
    expect(container.querySelector('[data-slot="workbench-attachment-strip"]')).not.toBeNull();
    expect(container.querySelector('[data-slot="workbench-attachment-card"]')).not.toBeNull();

    // Attaching a file keeps the restrained 'pill' LiquidGlass shadow (no clipped heavy 'panel' box)
    // and switches the input bar into stacked 2-row layout while syncing expanded height.
    const surface = container.querySelector('[data-glass-variant]') as HTMLElement | null;
    expect(surface?.getAttribute('data-glass-variant')).toBe('pill');
    const layoutEl = container.querySelector('[data-composer-layout]') as HTMLElement | null;
    expect(layoutEl?.getAttribute('data-composer-layout')).toBe('stacked');

    // Opening attachment preview expands composerView to fullscreen so PreviewDialog/ImagePreview is unclipped
    syncBoundsMock.mockClear();
    fireEvent.click(previewBtn);
    await screen.findByRole('dialog');
    await waitFor(() => {
      expect(syncBoundsMock).toHaveBeenCalledWith(expect.objectContaining({ fullscreen: true }));
    });

    // Closing preview restores normal compact composer bounds
    syncBoundsMock.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /关闭预览/ }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(syncBoundsMock).toHaveBeenCalledWith(
      expect.not.objectContaining({ fullscreen: true }),
    );

    // Removing the attachment removes the canonical card cleanly and restores single-line pill layout
    fireEvent.click(screen.getByRole('button', { name: /移除 notes\.txt/ }));
    await waitFor(() => {
      expect(container.querySelector('[data-slot="workbench-attachment-card"]')).toBeNull();
    });
    expect(container.querySelector('[data-composer-layout]')?.getAttribute('data-composer-layout')).toBe('inline');
  });

  it('morphs smoothly between single-line pill and auto-growing stacked card on multiline input without remounting textarea', async () => {
    const syncBoundsMock = window.motusSeed.browserWorkSyncComposerBounds as ReturnType<typeof vi.fn>;
    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      makeState({ mode: 'idle' }),
    );

    const { container } = render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserComposerOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    const textarea = (await screen.findByPlaceholderText('告诉小黑要做什么')) as HTMLTextAreaElement;
    const card = textarea.closest('[data-glass-variant]') as HTMLElement;
    let cardScrollHeight = 46;
    Object.defineProperty(card, 'scrollHeight', {
      configurable: true,
      get: () => cardScrollHeight,
    });
    let textareaScrollHeight = 32;
    Object.defineProperty(textarea, 'scrollHeight', {
      configurable: true,
      get: () => textareaScrollHeight,
    });

    // 1. Single-line typing stays inline pill
    fireEvent.change(textarea, { target: { value: '1111' } });
    expect(container.querySelector('[data-composer-layout]')?.getAttribute('data-composer-layout')).toBe('inline');
    expect(card.getAttribute('data-glass-variant')).toBe('pill');
    expect(textarea.style.overflowY).toBe('hidden');

    // 2. Multiline input (Shift+Enter -> '\n') switches to stacked 2-row card, keeps the SAME textarea node,
    //    auto-grows textarea height without scrollbar, and syncs expanded card height to main process
    syncBoundsMock.mockClear();
    textareaScrollHeight = 72;
    cardScrollHeight = 128;
    fireEvent.change(textarea, { target: { value: '1111\n2222\n3333' } });

    expect(container.querySelector('[data-composer-layout]')?.getAttribute('data-composer-layout')).toBe('stacked');
    expect(screen.getByPlaceholderText('告诉小黑要做什么')).toBe(textarea);
    expect(card.getAttribute('data-glass-variant')).toBe('pill');
    expect(textarea.style.height).toBe('72px');
    expect(textarea.style.overflowY).toBe('hidden');
    expect(syncBoundsMock).toHaveBeenCalledWith(
      expect.objectContaining({ height: 128 + 56 }),
    );

    // 3. Overflowing past max height enables vertical scrolling at the capped height
    textareaScrollHeight = 240;
    fireEvent.change(textarea, { target: { value: '1\n2\n3\n4\n5\n6\n7\n8\n9\n10' } });
    expect(textarea.style.height).toBe('168px');
    expect(textarea.style.overflowY).toBe('auto');

    // 4. Clearing back to single line collapses cleanly to inline pill
    textareaScrollHeight = 32;
    cardScrollHeight = 46;
    fireEvent.change(textarea, { target: { value: '1111' } });
    expect(container.querySelector('[data-composer-layout]')?.getAttribute('data-composer-layout')).toBe('inline');
    expect(textarea.style.height).toBe('32px');
    expect(textarea.style.overflowY).toBe('hidden');
  });

  it('shows one-click "一键存为 0 Token 剧本" action after AI exploration succeeds and flips to saved replay state (A-3)', async () => {
    const openDraftMock = window.motusSeed.browserWorkPlaybookOpenDraft as ReturnType<typeof vi.fn>;
    const draftPlaybook = {
      version: 1 as const,
      id: 'pb_exp_afu01',
      name: '工厂成品库存 · 采集数据',
      description: '由小黑自主探索提炼：在 192.168.2.58 上自动完成 4 步操作（0 Token 复用）',
      site_origin: 'http://192.168.2.58:18292',
      start_url: 'http://192.168.2.58:18292/workbench',
      risk_level: 'read' as const,
      inputs: [],
      outputs: [{ key: 'extracted_table', kind: 'table' as const, label: '抓取的网页表格' }],
      steps: [
        { id: 's1', action: 'navigate' as const, url: 'http://192.168.2.58:18292/workbench', intent: '打开 AFU' },
        { id: 's2', action: 'click' as const, locator: { role: 'menuitem', name: '工厂成品库存' }, intent: '点击菜单' },
        { id: 's3', action: 'wait_for' as const, wait_for_selector: 'table', intent: '等待表格' },
        { id: 's4', action: 'extract' as const, extract_mode: 'table' as const, extract_key: 'extracted_table', intent: '提取表格' },
      ],
      created_at: '2026-12-27T00:00:00Z',
      updated_at: '2026-12-27T00:00:00Z',
    };
    const draftYaml = 'version: 1\nname: 工厂成品库存 · 采集数据\n';

    (window.motusSeed.browserWorkGetState as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      makeState({
        mode: 'idle',
        composer: {
          visible: true,
          expanded: true,
          activeSessionId: 'sess-exp-1',
          activeRunId: null,
          modelId: '',
          thinkingLevel: '',
          approvalMode: '',
        },
      }),
    );
    (window.motusSeed as Record<string, unknown>).browserWorkAgentGetSession = vi.fn(async () => ({
      session_id: 'sess-exp-1',
      title: '探索 AFU 库存',
      messages: [
        {
          id: 'u1',
          role: 'user',
          text: '帮我打开工厂成品库存并读取前 3 条',
          created_at: '2026-12-27T00:00:00Z',
        },
        {
          id: 'a1',
          role: 'assistant',
          text: '',
          tool_calls: [
            {
              id: 'tc-browser-task-1',
              name: 'browser_task',
              input: { goal: '打开工厂成品库存并读取前 3 条' },
            },
          ],
          created_at: '2026-12-27T00:00:02Z',
        },
        {
          id: 't1',
          role: 'tool',
          tool_call_id: 'tc-browser-task-1',
          tool_name: 'browser_task',
          text: '[subagent_id=bsub_1 | model=gpt-6-luna | steps=3]\n已读取最新 3 条工厂成品库存记录。',
          tool_details: {
            subagent_id: 'bsub_1',
            step_count: 3,
            exploration_playbook_draft: {
              playbook: draftPlaybook,
              yaml: draftYaml,
              step_count: 4,
              source_goal: '打开工厂成品库存并读取前 3 条',
            },
          },
          tool_is_error: false,
          created_at: '2026-12-27T00:00:04Z',
        },
        {
          id: 'a2',
          role: 'assistant',
          text: '已读取到最新 3 条工厂成品库存记录。',
          created_at: '2026-12-27T00:00:05Z',
        },
      ],
    }));

    render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserComposerOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    const saveBtn = await screen.findByTestId('browser-save-exploration-playbook');
    expect(saveBtn.textContent).toContain('存为常用剧本');

    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(openDraftMock).toHaveBeenCalledWith({
        playbook: draftPlaybook,
        yaml: draftYaml,
      });
    });

    // Once saved in playbooks state, strip upgrades cleanly to saved state + "立即回放"
    for (const cb of listeners) {
      cb({
        type: 'browser_work.changed',
        state: makeState({
          mode: 'idle',
          composer: {
            visible: true,
            expanded: true,
            activeSessionId: 'sess-exp-1',
            activeRunId: null,
            modelId: '',
            thinkingLevel: '',
            approvalMode: '',
          },
          playbooks: [
            {
              id: 'pb_exp_afu01',
              name: '工厂成品库存 · 采集数据',
              description: draftPlaybook.description,
              site_origin: draftPlaybook.site_origin,
              start_url: draftPlaybook.start_url,
              risk_level: 'read',
              inputs: [],
              outputs: draftPlaybook.outputs,
              step_count: 4,
              updated_at: '2026-12-27T00:00:10Z',
            },
          ],
        }),
      });
    }

    await screen.findByText(/已存为代劳剧本/);
    expect(screen.getByRole('button', { name: '再跑一次' })).toBeTruthy();

    // Expanded card clamps itself inside the native WebContentsView (`max-h-full min-h-0`)
    // so small/restored windows shrink the scrollable reply body instead of clipping the top header.
    const card = document.querySelector('[data-beam]') as HTMLElement;
    expect(card.className).toContain('max-h-full');
    expect(card.className).toContain('min-h-0');
    const playbookBar = screen.getByTestId('browser-exploration-playbook-bar');
    expect(playbookBar.className).toContain('shrink-0');
    expect(playbookBar.className).not.toContain('emerald');
  });
});

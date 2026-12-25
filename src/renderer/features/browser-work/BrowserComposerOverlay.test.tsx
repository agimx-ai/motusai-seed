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
        browserWorkPlaybookSave: savePlaybookMock,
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
});

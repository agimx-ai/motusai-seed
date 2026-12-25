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

  it('hides bottom overlay during active recording and transitions to editable storyboard draft save card', async () => {
    render(
      <SeedI18nProvider>
        <TooltipProvider>
          <BrowserComposerOverlay />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    // 1. Active recording hides bottom chat input completely (controls live in right PPT sidebar)
    await waitFor(() => {
      expect(screen.queryByPlaceholderText(/告诉小黑在这个网页上帮你做什么/)).toBeNull();
    });
    expect(screen.queryByRole('button', { name: /选区取数/ })).toBeNull();

    // 2. Main emits distilled draftPlaybook -> renders Review & Save Card
    const draft = {
      version: 1 as const,
      id: 'pb-draft',
      name: 'OA 审批中心 自动化流程',
      description: '自动打开 OA 并抓取月度统计表',
      site_origin: 'https://oa.company.com',
      start_url: 'https://oa.company.com/reports',
      risk_level: 'read' as const,
      inputs: [{ key: 'month', label: '查询月份', type: 'date' as const, default: '2026-12' }],
      outputs: [{ key: 'report_table', kind: 'table' as const, label: '月度统计表' }],
      steps: [
        { id: 's1', action: 'navigate' as const, intent: '打开 OA 报表页', url: 'https://oa.company.com/reports' },
        { id: 's2', action: 'handover_login' as const, intent: '如遇密码登录则由用户接管' },
        { id: 's3', action: 'extract' as const, intent: '抓取月度统计表', extract_key: 'report_table', extract_mode: 'table' as const },
      ],
      created_at: '2026-12-25T05:00:00Z',
      updated_at: '2026-12-25T05:00:00Z',
    };
    for (const cb of listeners) {
      cb({
        type: 'browser_work.changed',
        state: makeState({
          mode: 'idle',
          composer: {
            visible: true,
            expanded: true,
            activeSessionId: '',
            activeRunId: null,
            modelId: '',
            thinkingLevel: '',
            approvalMode: '',
          },
          recording: {
            active: false,
            paused: false,
            tabId: 'tab-1',
            startUrl: draft.start_url,
            siteOrigin: draft.site_origin,
            steps: draft.steps,
            snapshots: {
              s1: {
                step_id: 's1',
                data_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
                captured_at: '2026-12-25T05:00:00Z',
              },
              s2: {
                step_id: 's2',
                redacted_reason: 'password',
                captured_at: '2026-12-25T05:00:01Z',
              },
              s3: {
                step_id: 's3',
                data_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
                rect: { x: 40, y: 120, width: 420, height: 180 },
                viewport: { width: 1000, height: 700 },
                captured_at: '2026-12-25T05:00:02Z',
              },
            },
            draftPlaybook: draft,
            draftYaml: 'version: 1\nname: OA 审批中心 自动化流程\nsteps: []\n',
            startedAt: '2026-12-25T05:00:00Z',
          },
        }),
      });
    }

    await screen.findByText('带我做一遍 · 确认保存代劳剧本');
    expect(screen.getByText('密码已脱敏隔离，回放时由你安全登录')).toBeTruthy();
    expect(screen.getByText('密码步骤已隐藏画面')).toBeTruthy();
    expect(screen.getByText(/随剧本保存步骤快照图/)).toBeTruthy();

    // Edit playbook name and save with snapshots included
    const nameInput = screen.getByDisplayValue('OA 审批中心 自动化流程');
    fireEvent.change(nameInput, { target: { value: '每月抓取 OA 审批报表' } });
    fireEvent.click(screen.getByRole('button', { name: '保存剧本' }));

    await waitFor(() => {
      expect(savePlaybookMock).toHaveBeenCalledWith({
        playbook: expect.objectContaining({
          id: 'pb-draft',
          name: '每月抓取 OA 审批报表',
        }),
        includeSnapshots: true,
      });
    });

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
});

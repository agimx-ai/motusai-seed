// @vitest-environment jsdom
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWorkStateSnapshot } from '../../../shared/browser-work';
import { seedI18nResources, type SeedLocale } from '../../i18n/resources';
import { BrowserWorkModals } from './BrowserWorkModals';

function createTestI18n(lng: SeedLocale = 'zh-CN') {
  const instance = i18next.createInstance();
  void instance.init({
    lng,
    defaultNS: 'app',
    resources: seedI18nResources,
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance;
}

function buildState(overrides?: Partial<BrowserWorkStateSnapshot>): BrowserWorkStateSnapshot {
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
      {
        id: 's3',
        action: 'extract' as const,
        intent: '抓取月度统计表',
        extract_key: 'report_table',
        extract_mode: 'table' as const,
      },
    ],
    created_at: '2026-12-25T05:00:00Z',
    updated_at: '2026-12-25T05:00:00Z',
  };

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
    modalPanel: 'save-playbook',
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

describe('BrowserWorkModals save-playbook dialog', () => {
  const savePlaybookMock = vi.fn(async () => ({ playbook: { id: 'pb-draft' }, yaml: '' }));
  const cancelRecordingMock = vi.fn(async () => ({ active: false }));

  beforeEach(() => {
    savePlaybookMock.mockClear();
    cancelRecordingMock.mockClear();
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        browserWorkPlaybookSave: savePlaybookMock,
        browserWorkRecordingCancel: cancelRecordingMock,
        browserWorkSetModalPanel: vi.fn(async () => undefined),
        browserWorkListCredentials: vi.fn(async () => []),
        browserWorkListHistory: vi.fn(async () => []),
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders centered SDK Dialog for saving playbook without YAML code editor and submits edited name', async () => {
    render(
      <I18nextProvider i18n={createTestI18n()}>
        <BrowserWorkModals state={buildState()} />
      </I18nextProvider>,
    );

    const dialog = await screen.findByRole('dialog', { name: '保存代劳剧本' });
    expect(dialog).toBeTruthy();
    expect(screen.getByText('只读抓取')).toBeTruthy();
    expect(screen.getByText('不记录密码，回放时由你手动登录')).toBeTruthy();
    expect(screen.getByText('密码步骤已隐藏画面')).toBeTruthy();
    expect(screen.getByText(/同时保存步骤截图/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /YAML/i })).toBeNull();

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
  });

  it('discards draft via browserWorkRecordingCancel when clicking discard button', async () => {
    render(
      <I18nextProvider i18n={createTestI18n()}>
        <BrowserWorkModals state={buildState()} />
      </I18nextProvider>,
    );

    await screen.findByRole('dialog', { name: '保存代劳剧本' });
    fireEvent.click(screen.getByRole('button', { name: '放弃' }));
    expect(cancelRecordingMock).toHaveBeenCalledTimes(1);
  });

  it('renders browser utility modals inside global SDK Dialog and closes on Escape', async () => {
    render(
      <I18nextProvider i18n={createTestI18n()}>
        <BrowserWorkModals state={buildState({ modalPanel: 'import-passwords' })} />
      </I18nextProvider>,
    );
    const dialog = await screen.findByRole('dialog', { name: '导入书签和密码' });
    expect(dialog).toBeTruthy();
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(window.motusSeed.browserWorkSetModalPanel).toHaveBeenCalledWith(null);
  });

  it('deduplicates repeated output kind pills while keeping distinct output types visible', async () => {
    const base = buildState();
    const draft = {
      ...base.recording.draftPlaybook!,
      outputs: [
        { key: 'extracted_table', kind: 'table' as const, label: '抓取的网页表格' },
        { key: 'extracted_table_2', kind: 'table' as const, label: '抓取的网页表格' },
        { key: 'downloaded_file', kind: 'file' as const, label: '导出文件' },
      ],
    };
    render(
      <I18nextProvider i18n={createTestI18n()}>
        <BrowserWorkModals
          state={{
            ...base,
            recording: { ...base.recording, draftPlaybook: draft },
          }}
        />
      </I18nextProvider>,
    );

    await screen.findByRole('dialog', { name: '保存代劳剧本' });
    expect(screen.getAllByText('输出 · 结构化表格')).toHaveLength(1);
    expect(screen.getAllByText('输出 · 下载文件')).toHaveLength(1);
  });

  it('renders English modal copy cleanly under en-US', async () => {
    render(
      <I18nextProvider i18n={createTestI18n('en-US')}>
        <BrowserWorkModals state={buildState({ modalPanel: 'clear-data' })} />
      </I18nextProvider>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Clear Browsing Data' });
    expect(dialog).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear data' })).toBeTruthy();
    expect(/[\u4e00-\u9fff]/.test(dialog.textContent || '')).toBe(false);
  });
});

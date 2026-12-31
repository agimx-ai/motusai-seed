// @vitest-environment jsdom
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserTabSnapshot, BrowserWorkStateSnapshot } from '../../../shared/browser-work';
import { seedI18nResources, type SeedLocale } from '../../i18n/resources';
import {
  BrowserTopBar,
  TAB_DIVIDER_WIDTH,
  TAB_INACTIVE_CLOSE_MIN_WIDTH,
  TAB_MAX_WIDTH,
  TAB_MIN_WIDTH,
  TAB_STRIP_RESERVED_WIDTH,
  computeUniformTabWidth,
} from './BrowserTopBar';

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

function makeTab(id: string, title: string, active = false): BrowserTabSnapshot {
  return {
    id,
    title,
    url: `https://example.com/${id}`,
    displayHost: 'example.com',
    isLoading: false,
    canGoBack: false,
    canGoForward: false,
    zoomFactor: 1,
    devicePreset: 'desktop',
    active,
    isBlank: false,
  };
}

function buildState(tabs: BrowserTabSnapshot[]): BrowserWorkStateSnapshot {
  const activeTab = tabs.find((t) => t.active) ?? tabs[0];
  return {
    mode: 'idle',
    tabs,
    activeTabId: activeTab?.id ?? null,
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
  };
}

describe('BrowserTopBar tab strip behavior', () => {
  const tabSwitchMock = vi.fn(async () => undefined);
  const tabCloseMock = vi.fn(async () => undefined);
  const tabCreateMock = vi.fn(async () => undefined);
  const syncOmniboxMock = vi.fn(async () => []);
  let observedTabAreaWidth = 620;
  let resizeObservers: Array<{ trigger: () => void }> = [];

  beforeEach(() => {
    observedTabAreaWidth = 620;
    resizeObservers = [];
    tabSwitchMock.mockClear();
    tabCloseMock.mockClear();
    tabCreateMock.mockClear();
    syncOmniboxMock.mockClear();

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        browserWorkTabSwitch: tabSwitchMock,
        browserWorkTabClose: tabCloseMock,
        browserWorkTabCreate: tabCreateMock,
        browserWorkSyncOmnibox: syncOmniboxMock,
        browserWorkOpenPopover: vi.fn(async () => undefined),
        browserWorkNavAction: vi.fn(async () => undefined),
      },
    });

    vi.stubGlobal(
      'ResizeObserver',
      class {
        private cb: ResizeObserverCallback;
        constructor(cb: ResizeObserverCallback) {
          this.cb = cb;
          resizeObservers.push({
            trigger: () => this.cb([], this as unknown as ResizeObserver),
          });
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );

    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.querySelector?.('[role="tablist"]')) {
        return {
          x: 0,
          y: 0,
          top: 0,
          left: 0,
          right: observedTabAreaWidth,
          bottom: 44,
          width: observedTabAreaWidth,
          height: 44,
          toJSON: () => ({}),
        };
      }
      return {
        x: 0,
        y: 0,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        width: 0,
        height: 0,
        toJSON: () => ({}),
      };
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('computes uniform deterministic tab width clamped between MIN and MAX', () => {
    expect(computeUniformTabWidth(3, 600)).toBe(TAB_MAX_WIDTH);
    expect(computeUniformTabWidth(4, 572)).toBe(Math.floor((572 - 3 * TAB_DIVIDER_WIDTH) / 4));
    expect(computeUniformTabWidth(12, 572)).toBe(TAB_MIN_WIDTH);
    expect(computeUniformTabWidth(0, 572)).toBe(TAB_MAX_WIDTH);
    expect(computeUniformTabWidth(4, 0)).toBe(TAB_MAX_WIDTH);
  });

  it('keeps every tab width identical regardless of title length changes or active tab switches', () => {
    observedTabAreaWidth = 760; // maxListWidth = 708 -> 4 tabs => 173px each
    const initialTabs = [
      makeTab('t1', '企业会员中心', true),
      makeTab('t2', '人才发现', false),
      makeTab('t3', 'BOSS直聘', false),
      makeTab('t4', '搜索人才', false),
    ];

    const i18n = createTestI18n('zh-CN');
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <BrowserTopBar state={buildState(initialTabs)} />
        </TooltipProvider>
      </I18nextProvider>,
    );

    const getWidths = () => screen.getAllByRole('tab').map((el) => el.style.width);
    const expectedWidth = `${computeUniformTabWidth(4, 760 - TAB_STRIP_RESERVED_WIDTH)}px`;
    expect(getWidths()).toEqual([expectedWidth, expectedWidth, expectedWidth, expectedWidth]);

    // Uses unified SDK Tooltip (no raw native HTML title attributes on tabs or close buttons)
    for (const tabEl of screen.getAllByRole('tab')) {
      expect(tabEl.getAttribute('title')).toBeNull();
      const closeBtn = tabEl.querySelector('button[aria-label="关闭标签页"]');
      expect(closeBtn?.getAttribute('title') ?? null).toBeNull();
    }

    // Flash background tab title from "人才发现" -> "【6条新消息】人才发现 - 前程无忧企业招聘"
    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <BrowserTopBar
            state={buildState([
              makeTab('t1', '企业会员中心', true),
              makeTab('t2', '【6条新消息】人才发现 - 前程无忧企业招聘', false),
              makeTab('t3', 'BOSS直聘', false),
              makeTab('t4', '搜索人才', false),
            ])}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );
    expect(getWidths()).toEqual([expectedWidth, expectedWidth, expectedWidth, expectedWidth]);

    // Flash to tiny "51" AND switch active tab to t2 -> still zero width change
    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <BrowserTopBar
            state={buildState([
              makeTab('t1', '企业会员中心', false),
              makeTab('t2', '51', true),
              makeTab('t3', 'BOSS直聘', false),
              makeTab('t4', '搜索人才', false),
            ])}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );
    expect(getWidths()).toEqual([expectedWidth, expectedWidth, expectedWidth, expectedWidth]);
  });

  it('hides close buttons completely on inactive tabs when narrow (< 96px) while keeping active tab closeable', () => {
    // 6 tabs in availableListWidth = 568 -> floor((568 - 25) / 6) = 90px (< TAB_INACTIVE_CLOSE_MIN_WIDTH = 96)
    observedTabAreaWidth = 620;
    const tabs = [
      makeTab('t1', 'Tab 1', true),
      makeTab('t2', 'Tab 2', false),
      makeTab('t3', 'Tab 3', false),
      makeTab('t4', 'Tab 4', false),
      makeTab('t5', 'Tab 5', false),
      makeTab('t6', 'Tab 6', false),
    ];

    render(
      <I18nextProvider i18n={createTestI18n('zh-CN')}>
        <TooltipProvider>
          <BrowserTopBar state={buildState(tabs)} />
        </TooltipProvider>
      </I18nextProvider>,
    );

    const renderedWidth = Number(screen.getByRole('tablist').getAttribute('data-tab-width'));
    expect(renderedWidth).toBeLessThan(TAB_INACTIVE_CLOSE_MIN_WIDTH);
    expect(renderedWidth).toBeGreaterThanOrEqual(TAB_MIN_WIDTH);

    // Only the single active tab has a close button; inactive narrow tabs render NO close button
    const closeButtons = screen.getAllByRole('button', { name: '关闭标签页' });
    expect(closeButtons).toHaveLength(1);
    expect(screen.getAllByRole('tab')[0].contains(closeButtons[0])).toBe(true);
    for (let i = 1; i < 6; i++) {
      expect(screen.getAllByRole('tab')[i].querySelector('button[aria-label="关闭标签页"]')).toBeNull();
    }
  });

  it('locks tab width on closing a non-last tab and releases on mouse leave or closing the last tab', () => {
    // 5 tabs in 620px -> maxListWidth = 568 -> floor((568 - 20) / 5) = 109px (>= 96px so inactive close exists)
    observedTabAreaWidth = 620;
    const tabs5 = [
      makeTab('t1', 'Tab 1', true),
      makeTab('t2', 'Tab 2', false),
      makeTab('t3', 'Tab 3', false),
      makeTab('t4', 'Tab 4', false),
      makeTab('t5', 'Tab 5', false),
    ];

    const i18n = createTestI18n('zh-CN');
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <BrowserTopBar state={buildState(tabs5)} />
        </TooltipProvider>
      </I18nextProvider>,
    );

    const tablist = screen.getByRole('tablist');
    const widthWith5 = computeUniformTabWidth(5, 620 - TAB_STRIP_RESERVED_WIDTH);
    const widthWith4 = computeUniformTabWidth(4, 620 - TAB_STRIP_RESERVED_WIDTH);
    expect(widthWith5).toBeLessThan(widthWith4);
    expect(tablist.getAttribute('data-tab-width')).toBe(String(widthWith5));

    // Close non-last tab t2 -> locks tab width at widthWith5
    const t2Close = screen.getAllByRole('tab')[1].querySelector('button[aria-label="关闭标签页"]') as HTMLButtonElement;
    fireEvent.click(t2Close);
    expect(tabCloseMock).toHaveBeenCalledWith('t2');

    // State updates to 4 tabs: width remains locked at widthWith5 so next tab slides under cursor
    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <BrowserTopBar state={buildState([tabs5[0], tabs5[2], tabs5[3], tabs5[4]])} />
        </TooltipProvider>
      </I18nextProvider>,
    );
    expect(tablist.getAttribute('data-width-locked')).toBe('true');
    expect(tablist.getAttribute('data-tab-width')).toBe(String(widthWith5));

    // Mouse leaves tab strip -> lock releases and tabs expand to natural 4-tab width
    fireEvent.mouseLeave(tablist);
    expect(tablist.getAttribute('data-width-locked')).toBe('false');
    expect(tablist.getAttribute('data-tab-width')).toBe(String(widthWith4));

    // Re-lock by closing non-last tab t3, then close last tab t5 -> last-tab close releases lock immediately
    const t3Close = screen.getAllByRole('tab')[1].querySelector('button[aria-label="关闭标签页"]') as HTMLButtonElement;
    fireEvent.click(t3Close);
    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <BrowserTopBar state={buildState([tabs5[0], tabs5[3], tabs5[4]])} />
        </TooltipProvider>
      </I18nextProvider>,
    );
    expect(tablist.getAttribute('data-width-locked')).toBe('true');

    const lastTabClose = screen.getAllByRole('tab')[2].querySelector('button[aria-label="关闭标签页"]') as HTMLButtonElement;
    fireEvent.click(lastTabClose);
    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <BrowserTopBar state={buildState([tabs5[0], tabs5[3]])} />
        </TooltipProvider>
      </I18nextProvider>,
    );
    expect(tablist.getAttribute('data-width-locked')).toBe('false');
    expect(tablist.getAttribute('data-tab-width')).toBe(String(TAB_MAX_WIDTH));
  });

  it('supports middle-click (auxclick button=1) to close a tab and ignores right-click', () => {
    const tabs = [makeTab('t1', 'Tab 1', true), makeTab('t2', 'Tab 2', false)];
    render(
      <I18nextProvider i18n={createTestI18n('zh-CN')}>
        <TooltipProvider>
          <BrowserTopBar state={buildState(tabs)} />
        </TooltipProvider>
      </I18nextProvider>,
    );

    const secondTab = screen.getAllByRole('tab')[1];
    fireEvent(secondTab, new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    expect(tabCloseMock).not.toHaveBeenCalled();

    fireEvent(secondTab, new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(tabCloseMock).toHaveBeenCalledWith('t2');

    // Window resize unlocks any active lock and recalculates width live
    observedTabAreaWidth = 420;
    act(() => {
      for (const ro of resizeObservers) ro.trigger();
    });
    expect(screen.getByRole('tablist').getAttribute('data-tab-width')).toBe(
      String(computeUniformTabWidth(2, 420 - TAB_STRIP_RESERVED_WIDTH)),
    );
  });

  it('renders localized English chrome labels under en-US with zero hardcoded Chinese strings', () => {
    const tabs = [makeTab('t1', '', true)];
    const { container } = render(
      <I18nextProvider i18n={createTestI18n('en-US')}>
        <TooltipProvider>
          <BrowserTopBar state={buildState(tabs)} />
        </TooltipProvider>
      </I18nextProvider>,
    );

    expect(screen.getByText('New Tab')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close tab' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New tab' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Delegate Playbooks' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Extensions' })).toBeTruthy();
    expect(screen.getByPlaceholderText('Search or enter URL')).toBeTruthy();
    expect(/[\u4e00-\u9fff]/.test(container.textContent || '')).toBe(false);
  });
});

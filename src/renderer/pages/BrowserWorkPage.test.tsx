// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserWorkStateSnapshot } from '../../shared/browser-work';
import { seedI18nResources } from '../i18n/resources';
import { BrowserWorkPage, hasOccludingFloatingOverlay } from './BrowserWorkPage';

function createTestI18n() {
  const instance = i18next.createInstance();
  void instance.init({
    lng: 'zh-CN',
    defaultNS: 'app',
    resources: seedI18nResources,
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance;
}

function buildState(): BrowserWorkStateSnapshot {
  return {
    mode: 'idle',
    tabs: [
      {
        id: 'tab-1',
        title: '百度一下，你就知道',
        url: 'https://www.baidu.com/',
        displayHost: 'baidu.com',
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
  };
}

function makeRect(x: number, y: number, width: number, height: number): DOMRect {
  return {
    x,
    y,
    top: y,
    left: x,
    right: x + width,
    bottom: y + height,
    width,
    height,
    toJSON: () => ({}),
  };
}

describe('BrowserWorkPage floating overlay occlusion detection', () => {
  const setModalOcclusionMock = vi.fn(async () => undefined);

  beforeEach(() => {
    setModalOcclusionMock.mockClear();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        browserWorkGetState: vi.fn(async () => buildState()),
        browserWorkSetHostVisibility: vi.fn(async () => undefined),
        browserWorkSetModalOcclusion: setModalOcclusionMock,
        browserWorkSyncPageBounds: vi.fn(),
        browserWorkSyncOmnibox: vi.fn(async () => []),
        subscribe: vi.fn(() => () => undefined),
      },
    });
  });

  afterEach(() => {
    cleanup();
    document.querySelectorAll('[data-test-overlay]').forEach((el) => el.remove());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('detects only visible overlays that intersect the WebContentsView canvas rect', () => {
    const canvas = document.createElement('div');
    canvas.getBoundingClientRect = () => makeRect(264, 88, 780, 620);

    // Account menu confined inside the left sidebar -> does NOT occlude canvas
    const sidebarMenu = document.createElement('div');
    sidebarMenu.setAttribute('role', 'menu');
    sidebarMenu.setAttribute('data-test-overlay', 'true');
    sidebarMenu.className = 'seed-account-menu';
    sidebarMenu.getBoundingClientRect = () => makeRect(12, 480, 236, 160);
    document.body.appendChild(sidebarMenu);
    expect(hasOccludingFloatingOverlay(canvas, null)).toBe(false);

    // Organization submenu extending over the right canvas -> DOES occlude canvas
    const orgSubmenu = document.createElement('div');
    orgSubmenu.setAttribute('role', 'menu');
    orgSubmenu.setAttribute('data-test-overlay', 'true');
    orgSubmenu.className = 'seed-account-menu';
    orgSubmenu.getBoundingClientRect = () => makeRect(252, 430, 200, 210);
    document.body.appendChild(orgSubmenu);
    expect(hasOccludingFloatingOverlay(canvas, null)).toBe(true);

    // Hidden/closed submenu does NOT occlude canvas
    orgSubmenu.setAttribute('data-state', 'closed');
    expect(hasOccludingFloatingOverlay(canvas, null)).toBe(false);
  });

  it('automatically toggles browserWorkSetModalOcclusion when a portal menu overlaps the canvas and later closes', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      if (this.getAttribute('data-test-overlay') === 'org-submenu') {
        const left = Number.parseFloat(this.style.left || '-9999');
        return makeRect(left, 430, 200, 210);
      }
      if (this.className.includes('flex-1 overflow-hidden') && !this.getAttribute('data-slot')) {
        return makeRect(264, 88, 780, 620);
      }
      return makeRect(0, 0, 0, 0);
    });

    render(
      <I18nextProvider i18n={createTestI18n()}>
        <TooltipProvider>
          <BrowserWorkPage active modalOccluded={false} />
        </TooltipProvider>
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(setModalOcclusionMock).toHaveBeenCalledWith(false);
    });

    // Mount org submenu off-screen first (exact Sidebar.tsx mount behavior), then position it over canvas
    const submenu = document.createElement('div');
    submenu.setAttribute('role', 'menu');
    submenu.setAttribute('data-test-overlay', 'org-submenu');
    submenu.style.left = '-9999px';
    act(() => {
      document.body.appendChild(submenu);
    });

    // Positioning submenu onto x=252 overlaps canvas (x=264..1044) -> triggers occlusion=true
    act(() => {
      submenu.style.left = '252px';
    });

    await waitFor(() => {
      expect(setModalOcclusionMock).toHaveBeenLastCalledWith(true);
    });

    // Closing submenu unmounts it -> restores occlusion=false
    act(() => {
      submenu.remove();
    });

    await waitFor(() => {
      expect(setModalOcclusionMock).toHaveBeenLastCalledWith(false);
    });
  });
});

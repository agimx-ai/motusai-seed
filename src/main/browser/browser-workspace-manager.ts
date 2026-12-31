import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import {
  app,
  BrowserWindow,
  clipboard,
  ClipboardItem,
  dialog,
  nativeImage,
  session,
  shell,
  WebContentsView,
  type DownloadItem,
  type Session,
  type WebContents,
} from 'electron';
import {
  computeDeviceViewportLayout,
  type BrowserActiveExtensionPopover,
  type BrowserAgentActivityState,
  type BrowserExtensionActionSummary,
  BrowserBookmarkImportResult,
  BrowserBookmarkItem,
  BrowserClearDataOptions,
  BrowserComposerBoundsSyncInput,
  BrowserComposerOptionsPatch,
  BrowserComposerUiState,
  BrowserCredentialSummary,
  BrowserCsvImportResult,
  BrowserDevicePreset,
  BrowserDownloadItem,
  BrowserElementAnnotation,
  BrowserFindInPageState,
  BrowserHandoverState,
  BrowserHistoryEntry,
  BrowserOmniboxState,
  BrowserOmniboxSuggestion,
  BrowserOverlayBounds,
  BrowserPageBoundsSyncInput,
  BrowserPlaybook,
  BrowserPlaybookHealProposal,
  BrowserPlaybookHealStepChange,
  BrowserPlaybookLocator,
  BrowserPlaybookRunDownload,
  BrowserPlaybookRunResult,
  BrowserPlaybookStep,
  BrowserPlaybookStepRect,
  BrowserPlaybookStepSnapshot,
  BrowserPlaybookSummary,
  BrowserPopoverKind,
  BrowserRecordingState,
  BrowserSessionDiagnosticEvent,
  BrowserSettingsState,
  BrowserTabSnapshot,
  BrowserWorkModalPanel,
  BrowserWorkMode,
  BrowserWorkStateSnapshot,
} from '../../shared/browser-work';
import type { BuiltinBrowserBridge } from '../builtin-capabilities/browser-capability';
import { BrowserAnnotationOverlay, type OverlayHostEvent } from './annotation-overlay';
import { buildAxPageSnapshot, type CachedRefTarget } from './ax-snapshot';
import { BrowserVaultStore } from './browser-vault';
import { CdpEngine, type BrowserActInput } from './cdp-engine';
import { normalizeHttpOrigin } from './csv-password-parser';
import {
  captureLongScreenshotOnTab,
  cropBitmapRect,
  type LongScreenshotInput,
  type LongScreenshotResult,
} from './long-screenshot';
import {
  BrowserMediaObserverStore,
  getHeaderValue,
  inspectTabMedia,
  saveControlledMediaToDisk,
} from './media-inspector';
import { runBrowserPlaybook, type PlaybookExecutionDriver } from './playbook-runner';
import {
  BrowserPlaybookStore,
  distillRecordedPlaybookWithSnapshots,
  parsePlaybookYaml,
  serializePlaybookYaml,
} from './playbook-store';
import { BrowserSessionDiagnosticsStore } from './session-diagnostics';

type ManagedTab = {
  id: string;
  view: WebContentsView;
  title: string;
  url: string;
  faviconUrl?: string;
  isLoading: boolean;
  zoomFactor: number;
  devicePreset: BrowserDevicePreset;
  deviceEmulationActive: boolean;
  lastEmulatedScale?: number;
  backgroundViewportEmulated?: boolean;
  hostedInHiddenRenderWindow?: boolean;
  backgroundLeaseTimer?: NodeJS.Timeout;
  backgroundLeaseExpiresAt?: number;
  pendingNavInitiator?: 'agent' | 'playbook' | 'user_or_page';
  isBlank: boolean;
  pendingLoadUrl?: string;
  createdAt: number;
  refMap: Map<string, CachedRefTarget>;
  closingByManager?: boolean;
  ephemeralBackground?: boolean;
};

const DEFAULT_BACKGROUND_TAB_LEASE_MS = 10 * 60_000;
const MAX_BACKGROUND_TAB_LEASE_MS = 30 * 60_000;
const HIDDEN_RENDER_IDLE_RELEASE_MS = 15_000;

const BACKGROUND_FALLBACK_BOUNDS: BrowserOverlayBounds = {
  x: 0,
  y: 0,
  width: 1280,
  height: 800,
};
const DUPLICATE_TAB_WINDOW_MS = 5_000;
const POPOVER_IDLE_PRESIZE_DEBOUNCE_MS = 180;
const GUEST_TAB_BACKGROUND_COLOR: Record<'light' | 'dark', string> = {
  light: '#ffffff',
  dark: '#070708',
};

type BrowserPageInsets = {
  left: number;
  top: number;
  right: number;
  bottom: number;
};

type PendingSaveSecret = {
  id: string;
  tabId: string;
  origin: string;
  url: string;
  label: string;
  username: string;
  password: string;
};

type PendingHandoverWaiter = {
  id: string;
  tabId: string;
  initialUrl: string;
  waitForUrlChange: boolean;
  resolve: (result: { resumed: boolean; reason: string; url: string; title: string }) => void;
  timer: NodeJS.Timeout;
};

const DEVICE_PRESETS: Record<
  BrowserDevicePreset,
  { screenPosition: 'desktop' | 'mobile'; screenSize: { width: number; height: number }; viewSize: { width: number; height: number }; deviceScaleFactor: number } | null
> = {
  desktop: null,
  mobile: {
    screenPosition: 'mobile',
    screenSize: { width: 390, height: 844 },
    viewSize: { width: 390, height: 844 },
    deviceScaleFactor: 2,
  },
  tablet: {
    screenPosition: 'mobile',
    screenSize: { width: 820, height: 1180 },
    viewSize: { width: 820, height: 1180 },
    deviceScaleFactor: 2,
  },
};

function displayHostForUrl(url: string): string {
  if (!url || url === 'about:blank') return '';
  try {
    const parsed = new URL(url);
    return parsed.hostname.replace(/^www\./i, '') || url;
  } catch {
    return url;
  }
}

function normalizeNavigableUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'about:blank';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(localhost|127\.0\.0\.1)(:\d+)?([/:?#].*)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/:?#].*)?$/.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://www.bing.com/search?q=${encodeURIComponent(trimmed)}`;
}

/**
 * Manages the multi-layer Electron 44 WebContentsView browser workspace for Delegate:
 * - Bottom layer: active tab guest WebContentsView (isolated persistent partition, zero preload)
 * - Middle layer: transparent composerOverlayView (Codex-style floating capsule & expanded chat card)
 * - Top layer: transparent popoverOverlayView (custom ··· menu, vault, device, find-in-page popovers)
 */
export class BrowserWorkspaceManager implements BuiltinBrowserBridge {
  private readonly cdp = new CdpEngine();
  private readonly overlay = new BrowserAnnotationOverlay(this.cdp);
  private vault: BrowserVaultStore;
  private playbookStore: BrowserPlaybookStore;
  private sessionDiagnostics: BrowserSessionDiagnosticsStore;
  private partitionScope = 'default';
  private guestSession: Session | null = null;
  private downloadsWired = new WeakSet<Session>();
  private diagnosticsWired = new WeakSet<Session>();
  private mediaWebRequestWired = new WeakSet<Session>();
  private hiddenRenderWindow: BrowserWindow | null = null;
  private hiddenRenderReleaseTimer: NodeJS.Timeout | null = null;
  private readonly mediaObserver: BrowserMediaObserverStore;
  private extensionActions: BrowserExtensionActionSummary[] = [];
  private activeExtensionPopover: BrowserActiveExtensionPopover | null = null;

  private readonly tabs = new Map<string, ManagedTab>();
  private tabOrder: string[] = [];
  private activeTabId: string | null = null;

  private composerView: WebContentsView | null = null;
  private popoverView: WebContentsView | null = null;
  private shieldView: WebContentsView | null = null;
  private shieldVisible = false;

  private hostVisible = false;
  private modalOccluded = false;
  private modalOcclusionSeq = 0;
  private pageBounds: BrowserOverlayBounds = { x: 0, y: 0, width: 0, height: 0 };
  private pageInsets: BrowserPageInsets | null = null;
  private composerBounds: BrowserOverlayBounds = { x: 0, y: 0, width: 620, height: 76 };
  private popoverBounds: BrowserOverlayBounds = { x: 0, y: 0, width: 260, height: 360 };
  private pagePlaceholderDataUrl: string | null = null;
  private resolvedTheme: 'light' | 'dark' = 'light';
  private boundWindow: BrowserWindow | null = null;
  private popoverIdlePreSizeTimer: NodeJS.Timeout | null = null;
  private readonly appliedViewBounds = new WeakMap<WebContentsView, BrowserOverlayBounds>();
  private readonly appliedViewVisible = new WeakMap<WebContentsView, boolean>();
  private readonly appliedBgThrottling = new WeakMap<Electron.WebContents, boolean>();

  private mode: BrowserWorkMode = 'idle';
  private glowWaveSeq = 0;
  private pendingGlowWaveTabId: string | null = null;
  private cursorSeq = 0;
  private pendingPreviewWaveOnModalClose = false;
  private readonly idleDebuggerDetachTimers = new Map<string, NodeJS.Timeout>();
  private disposing = false;
  private annotations: BrowserElementAnnotation[] = [];
  private activeAnnotationId: string | null = null;
  private annotationsHidden = false;
  private downloads: BrowserDownloadItem[] = [];
  private pendingSaveSecret: PendingSaveSecret | null = null;
  private handover: BrowserHandoverState | null = null;
  private handoverWaiter: PendingHandoverWaiter | null = null;
  private pauseWaiters: Array<() => void> = [];
  private activeCapabilityOps = 0;
  private readonly activeTabOps = new Map<string, number>();
  private readonly cancelledPlaybookRunIds = new Set<string>();
  private pendingActPopupCapture: { openedTab: ManagedTab | null } | null = null;

  private agentActivity: BrowserAgentActivityState = {
    runId: null,
    tabId: null,
    stepLabel: '',
    stepCount: 0,
    paused: false,
    status: 'idle',
  };
  private recording: BrowserRecordingState = {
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
  };
  private recordingStepSeq = 0;
  private draftSource: 'recording' | 'exploration' = 'recording';
  private pendingNavSnapshotStepId: string | null = null;
  private pendingNavSnapshotTimer: NodeJS.Timeout | null = null;
  private readonly inFlightSnapshotCaptures = new Set<Promise<void>>();
  private readonly claimedPlaybookDownloadIds = new Set<string>();
  private pendingPlaybookHealUpdate: BrowserPlaybookHealProposal | null = null;
  private composer: BrowserComposerUiState = {
    visible: true,
    expanded: false,
    activeSessionId: '',
    activeRunId: null,
    modelId: '',
    thinkingLevel: '',
    approvalMode: '',
  };
  private composerFullscreen = false;
  private popover: BrowserPopoverKind = null;
  private popoverClosing = false;
  private popoverCloseTimer: NodeJS.Timeout | null = null;
  private popoverAnchor: BrowserOverlayBounds | null = null;
  private lastTopHeaderOffsetY = 36;
  private lastClosedPopoverKind: BrowserPopoverKind = null;
  private lastPopoverClosedAt = 0;
  private omnibox: BrowserOmniboxState | null = null;
  private sessionTabsRestored = false;
  private persistTabsTimer: NodeJS.Timeout | null = null;
  private modalPanel: BrowserWorkModalPanel = null;
  private findInPage: BrowserFindInPageState = {
    active: false,
    query: '',
    activeMatchOrdinal: 0,
    matches: 0,
  };

  private readonly storageBaseRoot: string;

  constructor(
    private readonly getMainWindow: () => BrowserWindow | null,
    private readonly getOverlayPageUrl: (hashRoute: string) => string,
    private readonly preloadPath: string,
    storageBaseRoot: string,
    private readonly onStateChanged: (snapshot: BrowserWorkStateSnapshot) => void,
    private readonly onRequestOpenDelegateView?: (
      tabId: string,
      options?: { focusWindow?: boolean },
    ) => void,
  ) {
    this.storageBaseRoot = storageBaseRoot;
    this.vault = new BrowserVaultStore(join(this.storageBaseRoot, this.partitionScope));
    this.playbookStore = new BrowserPlaybookStore(join(this.storageBaseRoot, this.partitionScope));
    this.sessionDiagnostics = new BrowserSessionDiagnosticsStore(
      join(this.storageBaseRoot, this.partitionScope),
      this.partitionScope,
    );
    this.mediaObserver = new BrowserMediaObserverStore((tabId) => {
      if (!this.disposing && tabId === this.activeTabId) {
        this.emitState();
      }
    });
    this.composer.visible = true;
    this.ensureWindowListenersBound(this.getMainWindow());
  }

  setTheme(theme: 'light' | 'dark'): void {
    if (this.resolvedTheme === theme) return;
    this.resolvedTheme = theme;
    for (const tab of this.tabs.values()) {
      this.applyTabBackgroundColor(tab.view);
    }
  }

  private isViewAlive(view: WebContentsView | null | undefined): view is WebContentsView {
    if (!view) return false;
    const wc = (view as { webContents?: Electron.WebContents }).webContents;
    return Boolean(wc && typeof wc.isDestroyed === 'function' && !wc.isDestroyed());
  }

  private getLiveWebContents(view: WebContentsView | null | undefined): Electron.WebContents | null {
    return this.isViewAlive(view) ? view.webContents : null;
  }

  private applyTabBackgroundColor(view: WebContentsView): void {
    if (!this.isViewAlive(view)) return;
    if (typeof view.setBackgroundColor === 'function') {
      view.setBackgroundColor(GUEST_TAB_BACKGROUND_COLOR[this.resolvedTheme]);
    }
  }

  private boundsEqual(a: BrowserOverlayBounds | undefined, b: BrowserOverlayBounds): boolean {
    return Boolean(a && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
  }

  private applyViewBounds(view: WebContentsView, raw: BrowserOverlayBounds): boolean {
    if (!this.isViewAlive(view)) return false;
    const rounded = this.roundBounds(raw);
    if (this.boundsEqual(this.appliedViewBounds.get(view), rounded)) {
      return false;
    }
    view.setBounds(rounded);
    this.appliedViewBounds.set(view, rounded);
    return true;
  }

  private applyViewVisible(view: WebContentsView, visible: boolean): boolean {
    if (!this.isViewAlive(view)) return false;
    if (this.appliedViewVisible.get(view) === visible) {
      return false;
    }
    view.setVisible(visible);
    this.appliedViewVisible.set(view, visible);
    return true;
  }

  private clearPopoverIdlePreSizeTimer(): void {
    if (this.popoverIdlePreSizeTimer) {
      clearTimeout(this.popoverIdlePreSizeTimer);
      this.popoverIdlePreSizeTimer = null;
    }
  }

  private detachViewFromWindow(win: BrowserWindow, view: WebContentsView | null | undefined): void {
    if (!view) return;
    if (win.contentView.children.includes(view)) {
      try {
        win.contentView.removeChildView(view);
      } catch {
        // Ignore if already removed
      }
      this.appliedViewVisible.delete(view);
    }
  }

  private clearHiddenRenderReleaseTimer(): void {
    if (this.hiddenRenderReleaseTimer) {
      clearTimeout(this.hiddenRenderReleaseTimer);
      this.hiddenRenderReleaseTimer = null;
    }
  }

  private ensureHiddenRenderWindow(bounds: BrowserOverlayBounds): BrowserWindow | null {
    if (this.disposing || typeof BrowserWindow !== 'function') return null;
    const width = Math.max(320, Math.round(bounds.width || BACKGROUND_FALLBACK_BOUNDS.width));
    const height = Math.max(240, Math.round(bounds.height || BACKGROUND_FALLBACK_BOUNDS.height));
    if (!this.hiddenRenderWindow || this.hiddenRenderWindow.isDestroyed()) {
      const helper = new BrowserWindow({
        width,
        height,
        show: false,
        focusable: false,
        skipTaskbar: true,
        paintWhenInitiallyHidden: true,
        webPreferences: {
          backgroundThrottling: false,
        },
      });
      helper.on('closed', () => {
        if (this.hiddenRenderWindow === helper) {
          this.hiddenRenderWindow = null;
        }
      });
      this.hiddenRenderWindow = helper;
    } else {
      const cur = this.hiddenRenderWindow.getContentBounds();
      if (Math.abs(cur.width - width) > 2 || Math.abs(cur.height - height) > 2) {
        this.hiddenRenderWindow.setContentSize(width, height);
      }
    }
    return this.hiddenRenderWindow;
  }

  /**
   * Hosts a non-visible tab inside a dedicated hidden `paintWhenInitiallyHidden` BrowserWindow
   * with `view.setVisible(true)` so macOS/Windows Chromium compositors continue producing fresh
   * frames (for screenshots, Canvas redraws, and inner scroll containers) without stealing focus
   * or flashing UI — even when the user switches to Workbench or minimizes the main window.
   */
  private attachTabToHiddenRenderHost(tab: ManagedTab, bounds: BrowserOverlayBounds): boolean {
    if (!this.isViewAlive(tab.view)) return false;
    const helper = this.ensureHiddenRenderWindow(bounds);
    if (!helper || helper.isDestroyed()) return false;
    const mainWin = this.getMainWindow();
    if (mainWin && !mainWin.isDestroyed()) {
      this.detachViewFromWindow(mainWin, tab.view);
    }
    const alreadyAttached = helper.contentView.children.includes(tab.view);
    if (!alreadyAttached) {
      helper.contentView.addChildView(tab.view);
      this.appliedViewVisible.delete(tab.view);
    } else if (helper.contentView.children[helper.contentView.children.length - 1] !== tab.view) {
      // Raise target background tab to the top of the hidden render host so sibling hidden tabs never cover it.
      helper.contentView.addChildView(tab.view);
    }
    const width = Math.max(320, Math.round(bounds.width || BACKGROUND_FALLBACK_BOUNDS.width));
    const height = Math.max(240, Math.round(bounds.height || BACKGROUND_FALLBACK_BOUNDS.height));
    this.applyViewBounds(tab.view, { x: 0, y: 0, width, height });
    this.applyViewVisible(tab.view, true);
    tab.hostedInHiddenRenderWindow = true;
    return !alreadyAttached;
  }

  private detachTabFromHiddenRenderHost(tab: ManagedTab): void {
    if (!tab.hostedInHiddenRenderWindow && (!this.hiddenRenderWindow || this.hiddenRenderWindow.isDestroyed())) {
      tab.hostedInHiddenRenderWindow = false;
      return;
    }
    const helper = this.hiddenRenderWindow;
    if (helper && !helper.isDestroyed()) {
      this.detachViewFromWindow(helper, tab.view);
    }
    tab.hostedInHiddenRenderWindow = false;
  }

  private scheduleHiddenRenderIdleRelease(): void {
    this.clearHiddenRenderReleaseTimer();
    this.hiddenRenderReleaseTimer = setTimeout(() => {
      this.hiddenRenderReleaseTimer = null;
      if (this.activeCapabilityOps > 0 || this.agentActivity.status === 'running') return;
      for (const tab of this.tabs.values()) {
        if (!tab.hostedInHiddenRenderWindow || tab.backgroundLeaseTimer) continue;
        this.detachTabFromHiddenRenderHost(tab);
        this.applyViewVisible(tab.view, false);
      }
    }, HIDDEN_RENDER_IDLE_RELEASE_MS);
  }

  private clearBackgroundLease(tab: ManagedTab): void {
    if (tab.backgroundLeaseTimer) {
      clearTimeout(tab.backgroundLeaseTimer);
      tab.backgroundLeaseTimer = undefined;
    }
    tab.backgroundLeaseExpiresAt = undefined;
  }

  private setBackgroundLease(tab: ManagedTab, ttlMs: number): void {
    this.clearBackgroundLease(tab);
    const clamped = Math.max(10_000, Math.min(MAX_BACKGROUND_TAB_LEASE_MS, Math.round(ttlMs)));
    tab.backgroundLeaseExpiresAt = Date.now() + clamped;
    tab.backgroundLeaseTimer = setTimeout(() => {
      tab.backgroundLeaseTimer = undefined;
      tab.backgroundLeaseExpiresAt = undefined;
      if (tab.ephemeralBackground && this.tabs.get(tab.id) === tab) {
        this.disposeEphemeralTab(tab.id);
      }
    }, clamped);
  }

  private preSizeIdlePopoverView(win: BrowserWindow): void {
    if (!this.isViewAlive(this.popoverView) || !this.hostVisible || this.modalPanel || this.modalOccluded || this.popover !== null) return;
    // Keep popoverView pre-sized to the top-header popover area so opening a LiquidGlass
    // popover never triggers a frame-1 horizontal width jump.
    const full = this.getFullContentBounds(win);
    const idleOffsetX = this.computeTopHeaderOffsetX(win);
    const idleOffsetY = Math.min(this.lastTopHeaderOffsetY, Math.max(0, full.height - 120));
    this.applyViewBounds(this.popoverView, {
      x: idleOffsetX,
      y: idleOffsetY,
      width: Math.max(280, full.width - idleOffsetX),
      height: Math.max(120, full.height - idleOffsetY),
    });
  }

  private scheduleIdlePopoverPreSize(): void {
    this.clearPopoverIdlePreSizeTimer();
    this.popoverIdlePreSizeTimer = setTimeout(() => {
      this.popoverIdlePreSizeTimer = null;
      const win = this.getMainWindow();
      if (!win || win.isDestroyed() || !this.hostVisible || this.popover !== null) return;
      this.preSizeIdlePopoverView(win);
    }, POPOVER_IDLE_PRESIZE_DEBOUNCE_MS);
  }

  private getWindowContentSize(win: BrowserWindow): { width: number; height: number } {
    const contentViewBounds =
      typeof win.contentView?.getBounds === 'function' ? win.contentView.getBounds() : null;
    if (contentViewBounds && contentViewBounds.width > 0 && contentViewBounds.height > 0) {
      return { width: contentViewBounds.width, height: contentViewBounds.height };
    }
    const content = win.getContentBounds();
    return {
      width: Math.max(0, content.width),
      height: Math.max(0, content.height),
    };
  }

  private recomputePageBoundsFromInsets(win: BrowserWindow | null): boolean {
    if (!win || win.isDestroyed() || !this.pageInsets) return false;
    const content = this.getWindowContentSize(win);
    if (content.width <= 10 || content.height <= 10) return false;
    const next = this.roundBounds({
      x: this.pageInsets.left,
      y: this.pageInsets.top,
      width: Math.max(0, content.width - this.pageInsets.left - this.pageInsets.right),
      height: Math.max(0, content.height - this.pageInsets.top - this.pageInsets.bottom),
    });
    if (this.boundsEqual(this.pageBounds, next)) return false;
    this.pageBounds = next;
    return true;
  }

  private readonly handleWindowBoundsChanged = (): void => {
    if (!this.hostVisible) return;
    const win = this.getMainWindow();
    if (!win || win.isDestroyed()) return;
    const changed = this.recomputePageBoundsFromInsets(win);
    if (!changed && this.popover === null) return;
    this.syncZOrderAndVisibility({ deferHiddenPopoverResize: true });
    if (this.popover === null) {
      this.scheduleIdlePopoverPreSize();
    }
  };

  private readonly handleWindowResizedSettled = (): void => {
    if (!this.hostVisible) return;
    const win = this.getMainWindow();
    if (!win || win.isDestroyed()) return;
    this.recomputePageBoundsFromInsets(win);
    this.syncZOrderAndVisibility({ deferHiddenPopoverResize: false });
  };

  private readonly handleBoundWindowClosed = (): void => {
    this.detachWindowListeners();
  };

  private detachWindowListeners(): void {
    const win = this.boundWindow;
    this.boundWindow = null;
    if (!win || win.isDestroyed()) return;
    win.contentView?.off?.('bounds-changed', this.handleWindowBoundsChanged);
    win.off?.('resize', this.handleWindowBoundsChanged);
    win.off?.('maximize', this.handleWindowBoundsChanged);
    win.off?.('unmaximize', this.handleWindowBoundsChanged);
    win.off?.('enter-full-screen', this.handleWindowBoundsChanged);
    win.off?.('leave-full-screen', this.handleWindowBoundsChanged);
    win.off?.('resized', this.handleWindowResizedSettled);
    win.off?.('closed', this.handleBoundWindowClosed);
  }

  private ensureWindowListenersBound(win: BrowserWindow | null): void {
    if (!win || win.isDestroyed()) {
      this.detachWindowListeners();
      return;
    }
    if (this.boundWindow === win) return;
    this.detachWindowListeners();
    this.boundWindow = win;
    win.contentView?.on?.('bounds-changed', this.handleWindowBoundsChanged);
    win.on?.('resize', this.handleWindowBoundsChanged);
    win.on?.('maximize', this.handleWindowBoundsChanged);
    win.on?.('unmaximize', this.handleWindowBoundsChanged);
    win.on?.('enter-full-screen', this.handleWindowBoundsChanged);
    win.on?.('leave-full-screen', this.handleWindowBoundsChanged);
    win.on?.('resized', this.handleWindowResizedSettled);
    win.once?.('closed', this.handleBoundWindowClosed);
  }

  setScope(scopeKey: string): void {
    const clean = scopeKey.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 64) || 'default';
    if (clean === this.partitionScope) return;
    this.disposeTabsOnly();
    this.mediaObserver.clearAll();
    this.sessionTabsRestored = false;
    this.omnibox = null;
    this.partitionScope = clean;
    this.guestSession = null;
    this.vault = new BrowserVaultStore(join(this.storageBaseRoot, this.partitionScope));
    this.playbookStore = new BrowserPlaybookStore(join(this.storageBaseRoot, this.partitionScope));
    this.sessionDiagnostics = new BrowserSessionDiagnosticsStore(
      join(this.storageBaseRoot, this.partitionScope),
      this.partitionScope,
    );
    this.annotations = [];
    this.pendingSaveSecret = null;
    this.handover = null;
    this.pendingPlaybookHealUpdate = null;
    if (this.popover === 'recording') {
      this.popover = null;
      this.popoverAnchor = null;
    }
    if (this.modalPanel) {
      this.modalPanel = null;
      if (!this.modalOccluded) {
        this.pagePlaceholderDataUrl = null;
      }
    }
    this.resetRecordingState();
    this.syncZOrderAndVisibility();
    this.emitState();
  }

  private resetRecordingState(): void {
    this.recordingStepSeq = 0;
    this.pendingNavSnapshotStepId = null;
    if (this.pendingNavSnapshotTimer) {
      clearTimeout(this.pendingNavSnapshotTimer);
      this.pendingNavSnapshotTimer = null;
    }
    this.recording = {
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
    };
  }

  private ensureGuestSession(): Session {
    if (this.guestSession) return this.guestSession;
    const ses = session.fromPartition(`persist:seed-browser-${this.partitionScope}`);
    if (!this.downloadsWired.has(ses)) {
      this.downloadsWired.add(ses);
      ses.on('will-download', (_event, item: DownloadItem, webContents?: WebContents) => {
        this.trackDownload(item, webContents);
      });
    }
    if (!this.diagnosticsWired.has(ses) && ses.cookies && typeof ses.cookies.on === 'function') {
      this.diagnosticsWired.add(ses);
      ses.cookies.on('changed', (_event, cookie, cause, removed) => {
        this.sessionDiagnostics.recordCookieChange({
          domain: cookie?.domain,
          cookieName: cookie?.name || '',
          cause: String(cause || ''),
          removed: Boolean(removed),
          sessionCookie: Boolean(cookie?.session),
        });
      });
    }
    if (!this.mediaWebRequestWired.has(ses) && ses.webRequest && typeof ses.webRequest.onResponseStarted === 'function') {
      this.mediaWebRequestWired.add(ses);
      ses.webRequest.onResponseStarted((details) => {
        if (this.disposing || typeof details.webContentsId !== 'number') return;
        const tabId = this.findTabIdByWebContentsId(details.webContentsId);
        if (!tabId) return;
        const tab = this.tabs.get(tabId);
        const headers = details.responseHeaders as Record<string, string[] | string> | undefined;
        const contentLengthRaw = getHeaderValue(headers, 'content-length');
        const contentLength = contentLengthRaw ? Number(contentLengthRaw) : undefined;
        this.mediaObserver.recordNetworkResponse({
          tabId,
          url: details.url,
          statusCode: details.statusCode,
          mimeType: getHeaderValue(headers, 'content-type'),
          contentLength: Number.isFinite(contentLength) ? contentLength : undefined,
          contentRange: getHeaderValue(headers, 'content-range'),
          contentDisposition: getHeaderValue(headers, 'content-disposition'),
          resourceType: details.resourceType,
          pageUrl: tab?.url,
        });
      });
    }
    this.guestSession = ses;
    return ses;
  }

  private findTabIdByWebContentsId(webContentsId: number): string | undefined {
    for (const tab of this.tabs.values()) {
      const wc = this.getLiveWebContents(tab.view);
      if (wc && typeof wc.id === 'number' && wc.id === webContentsId) {
        return tab.id;
      }
    }
    return undefined;
  }

  private findTabIdByWebContents(webContents?: WebContents | null): string | undefined {
    if (!webContents) return undefined;
    const targetId = typeof webContents.id === 'number' ? webContents.id : undefined;
    for (const tab of this.tabs.values()) {
      const wc = this.getLiveWebContents(tab.view);
      if (!wc) continue;
      if (wc === webContents || (targetId !== undefined && typeof wc.id === 'number' && wc.id === targetId)) {
        return tab.id;
      }
    }
    return undefined;
  }

  private trackDownload(item: DownloadItem, webContents?: WebContents): void {
    const id = `dl_${randomUUID().slice(0, 10)}`;
    const sourceTabId = this.findTabIdByWebContents(webContents);
    const webContentsId = typeof webContents?.id === 'number' ? webContents.id : undefined;
    const rawName = basename(item.getFilename() || 'download').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_') || 'download';
    let savePath = item.getSavePath();
    if (!savePath) {
      const downloadsDir = join(this.storageBaseRoot, this.partitionScope, 'downloads');
      try {
        mkdirSync(downloadsDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
        savePath = join(downloadsDir, `${stamp}-${id.slice(-4)}-${rawName}`);
        item.setSavePath(savePath);
      } catch {
        // Fallback to default Electron behavior if custom download directory cannot be created
      }
    }
    const entry: BrowserDownloadItem = {
      id,
      filename: rawName,
      url: item.getURL(),
      savePath: savePath || item.getSavePath(),
      mimeType: item.getMimeType(),
      receivedBytes: item.getReceivedBytes(),
      totalBytes: item.getTotalBytes(),
      state: 'progressing',
      startedAt: new Date().toISOString(),
      ...(sourceTabId ? { tabId: sourceTabId } : {}),
      ...(webContentsId !== undefined ? { webContentsId } : {}),
    };
    this.downloads = [entry, ...this.downloads].slice(0, 100);
    this.emitState();

    item.on('updated', (_ev, state) => {
      entry.savePath = item.getSavePath() || entry.savePath;
      entry.receivedBytes = item.getReceivedBytes();
      entry.totalBytes = item.getTotalBytes();
      entry.state = state === 'interrupted' ? 'interrupted' : 'progressing';
      this.emitState();
    });
    item.once('done', (_ev, state) => {
      entry.savePath = item.getSavePath() || entry.savePath;
      entry.receivedBytes = item.getReceivedBytes();
      entry.totalBytes = item.getTotalBytes();
      entry.state = state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted';
      if (state === 'completed') {
        entry.completedAt = new Date().toISOString();
      }
      if (state === 'completed' && this.recording.active && !this.recording.paused) {
        const stepId = `r${++this.recordingStepSeq}`;
        this.appendRecordedStep({
          id: stepId,
          action: 'wait_download',
          intent: `等待下载文件「${entry.filename}」`,
          expect_download: 'downloaded_file',
        });
        const recTab = (this.recording.tabId ? this.tabs.get(this.recording.tabId) : null) ?? this.getActiveTab();
        if (recTab) {
          void this.captureRecordedStepSnapshot(recTab, stepId);
        }
      }
      this.emitState();
    });
  }

  private createOverlayView(hashRoute: string, initialBounds?: BrowserOverlayBounds): WebContentsView {
    const view = new WebContentsView({
      webPreferences: {
        preload: this.preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    view.setBackgroundColor('#00000000');
    if (initialBounds) {
      this.applyViewBounds(view, initialBounds);
    }
    this.applyViewVisible(view, false);
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    void view.webContents.loadURL(this.getOverlayPageUrl(hashRoute));
    return view;
  }

  private ensureOverlayViewsAttached(win: BrowserWindow): void {
    if (!this.isViewAlive(this.composerView)) {
      if (this.composerView && win.contentView.children.includes(this.composerView)) {
        try {
          win.contentView.removeChildView(this.composerView);
        } catch {
          // Ignore if already removed
        }
      }
      this.composerView = this.createOverlayView('/browser-overlay/composer');
    }
    if (!this.isViewAlive(this.popoverView)) {
      if (this.popoverView && win.contentView.children.includes(this.popoverView)) {
        try {
          win.contentView.removeChildView(this.popoverView);
        } catch {
          // Ignore if already removed
        }
      }
      const popoverView = this.createOverlayView('/browser-overlay/popover', this.getFullContentBounds(win));
      popoverView.webContents.once('did-finish-load', () => {
        if (this.popover !== null) {
          this.emitState();
        }
      });
      this.popoverView = popoverView;
    }
    const children = win.contentView.children;
    if (this.isViewAlive(this.composerView) && !children.includes(this.composerView)) {
      win.contentView.addChildView(this.composerView);
      this.appliedViewVisible.delete(this.composerView);
    }
    if (this.isViewAlive(this.popoverView) && !children.includes(this.popoverView)) {
      win.contentView.addChildView(this.popoverView);
      this.appliedViewVisible.delete(this.popoverView);
    }
  }

  private bringChildToFront(win: BrowserWindow, child: WebContentsView): void {
    if (!this.isViewAlive(child)) return;
    const children = win.contentView.children;
    if (children[children.length - 1] === child) return;
    if (children.includes(child)) {
      win.contentView.removeChildView(child);
    }
    win.contentView.addChildView(child);
    this.appliedViewVisible.delete(child);
  }

  private syncZOrderAndVisibility(options?: { deferHiddenPopoverResize?: boolean }): void {
    const win = this.getMainWindow();
    if (!win || win.isDestroyed()) return;
    this.ensureWindowListenersBound(win);

    const modalActive = Boolean(this.modalPanel || this.modalOccluded);
    const activeTab = this.getActiveTab();
    const shouldShowPage =
      this.hostVisible &&
      !modalActive &&
      Boolean(activeTab) &&
      !activeTab!.isBlank &&
      this.isViewAlive(activeTab!.view) &&
      this.pageBounds.width > 10 &&
      this.pageBounds.height > 10;

    let attachedNewPage = false;
    let activeTabBounds: BrowserOverlayBounds | null = null;
    for (const tab of this.tabs.values()) {
      const wc = this.getLiveWebContents(tab.view);
      if (!wc) continue;
      const isCurrent = tab.id === activeTab?.id && shouldShowPage;
      if (isCurrent) {
        if (tab.hostedInHiddenRenderWindow) {
          this.detachTabFromHiddenRenderHost(tab);
        }
        if (!win.contentView.children.includes(tab.view)) {
          win.contentView.addChildView(tab.view);
          this.appliedViewVisible.delete(tab.view);
          attachedNewPage = true;
        }
        const tabBounds = this.computeTabViewBounds(tab.devicePreset);
        activeTabBounds = tabBounds;
        this.applyViewBounds(tab.view, tabBounds);
        this.applyViewVisible(tab.view, true);
        if (tab.devicePreset !== 'desktop') {
          this.syncDeviceEmulationScale(tab);
        } else if (tab.backgroundViewportEmulated) {
          tab.backgroundViewportEmulated = false;
          if (!tab.deviceEmulationActive) {
            void this.cdp.clearLogicalViewport(wc);
          }
        }
      } else {
        const keepInHiddenRender =
          Boolean(tab.hostedInHiddenRenderWindow) &&
          (this.activeCapabilityOps > 0 || this.agentActivity.status === 'running' || Boolean(tab.backgroundLeaseTimer));
        if (keepInHiddenRender) {
          this.detachViewFromWindow(win, tab.view);
        } else {
          if (tab.hostedInHiddenRenderWindow) {
            this.detachTabFromHiddenRenderHost(tab);
          }
          this.applyViewVisible(tab.view, false);
          if (modalActive) {
            this.detachViewFromWindow(win, tab.view);
          }
        }
      }
    }

    if (this.hostVisible && !modalActive) {
      this.ensureOverlayViewsAttached(win);
    }

    // Strict Z-order: pageView (bottom) -> shieldView (when active tab is AI-locked) -> composerView -> popoverView (top).
    const shouldShowShield = shouldShowPage && this.isTabInputLocked(activeTab);
    let attachedOrElevatedShield = false;
    if (shouldShowShield && activeTabBounds) {
      if (!this.isViewAlive(this.shieldView)) {
        if (this.shieldView && win.contentView.children.includes(this.shieldView)) {
          try {
            win.contentView.removeChildView(this.shieldView);
          } catch {
            // Ignore if already removed
          }
        }
        this.shieldView = this.createOverlayView('/browser-overlay/shield', activeTabBounds);
      }
      if (this.isViewAlive(this.shieldView)) {
        if (!win.contentView.children.includes(this.shieldView)) {
          win.contentView.addChildView(this.shieldView);
          this.appliedViewVisible.delete(this.shieldView);
          attachedOrElevatedShield = true;
        } else if (attachedNewPage || !this.shieldVisible) {
          this.bringChildToFront(win, this.shieldView);
          attachedOrElevatedShield = true;
        }
        this.applyViewBounds(this.shieldView, activeTabBounds);
        this.applyViewVisible(this.shieldView, true);
        if (!this.shieldVisible) {
          this.shieldVisible = true;
          // Detach keyboard focus from the locked webpage so stray typing cannot reach inputs.
          const pageWc = this.getLiveWebContents(activeTab?.view);
          if (pageWc && typeof pageWc.isFocused === 'function' && pageWc.isFocused()) {
            const composerWc = this.getLiveWebContents(this.composerView);
            if (composerWc) composerWc.focus();
            else this.getLiveWebContents(this.shieldView)?.focus();
          }
        }
      }
    } else if (this.shieldView) {
      this.shieldVisible = false;
      if (this.isViewAlive(this.shieldView)) {
        this.applyViewVisible(this.shieldView, false);
      }
      if (modalActive) {
        this.detachViewFromWindow(win, this.shieldView);
      }
    } else {
      this.shieldVisible = false;
    }

    // When the composer opens a full-window attachment lightbox preview, elevate composerView on top.
    if (this.isViewAlive(this.composerView)) {
      const hasActiveComposerFlow =
        this.composer.expanded ||
        Boolean(this.composer.activeRunId) ||
        this.agentActivity.status !== 'idle';
      const showComposer =
        this.hostVisible &&
        !modalActive &&
        !this.recording.active &&
        this.composer.visible &&
        Boolean(activeTab) &&
        (!activeTab!.isBlank || hasActiveComposerFlow) &&
        this.isViewAlive(activeTab!.view) &&
        this.pageBounds.width > 200 &&
        this.pageBounds.height > 120;
      if (showComposer) {
        if (attachedNewPage || attachedOrElevatedShield || this.composerFullscreen) {
          this.bringChildToFront(win, this.composerView);
        }
        this.applyViewBounds(
          this.composerView,
          this.composerFullscreen ? this.getFullContentBounds(win) : this.computeClampedComposerBounds(),
        );
        this.applyViewVisible(this.composerView, true);
      } else {
        this.composerFullscreen = false;
        this.applyViewVisible(this.composerView, false);
        if (modalActive) {
          this.detachViewFromWindow(win, this.composerView);
        }
      }
    }

    if (this.isViewAlive(this.popoverView)) {
      const showPopover = this.hostVisible && !modalActive && this.popover !== null;
      if (showPopover) {
        if (!this.composerFullscreen && (attachedNewPage || attachedOrElevatedShield || this.popover !== null)) {
          this.bringChildToFront(win, this.popoverView);
        }
        this.clearPopoverIdlePreSizeTimer();
        if (this.popover === 'find' || this.popover === 'omnibox') {
          this.applyViewBounds(this.popoverView, this.popoverBounds);
        } else {
          const offsetX = this.computePopoverViewportOffsetX(win);
          const offsetY = this.computePopoverViewportOffsetY(win);
          const full = this.getFullContentBounds(win);
          this.applyViewBounds(this.popoverView, {
            x: offsetX,
            y: offsetY,
            width: Math.max(280, full.width - offsetX),
            height: Math.max(120, full.height - offsetY),
          });
        }
        this.applyViewVisible(this.popoverView, true);
      } else {
        this.clearPopoverCloseTimer();
        this.popoverClosing = false;
        if (this.hostVisible && !modalActive && !options?.deferHiddenPopoverResize) {
          this.clearPopoverIdlePreSizeTimer();
          this.preSizeIdlePopoverView(win);
        }
        this.applyViewVisible(this.popoverView, false);
        if (modalActive) {
          this.detachViewFromWindow(win, this.popoverView);
        }
      }
    }

    this.syncBackgroundThrottling();
  }

  private isTopHeaderPopover(kind: BrowserPopoverKind): boolean {
    return (
      kind === 'vault' ||
      kind === 'more-menu' ||
      kind === 'playbooks' ||
      kind === 'recording' ||
      kind === 'extensions' ||
      kind === 'extension-view'
    );
  }

  private isLiquidGlassPopover(kind: BrowserPopoverKind): boolean {
    return (
      kind === 'vault' ||
      kind === 'playbooks' ||
      kind === 'recording' ||
      kind === 'extensions' ||
      kind === 'extension-view'
    );
  }

  private clearPopoverCloseTimer(): void {
    if (this.popoverCloseTimer) {
      clearTimeout(this.popoverCloseTimer);
      this.popoverCloseTimer = null;
    }
  }

  private startAnimatedPopoverClose(): void {
    if (!this.popover) return;
    if (!this.isLiquidGlassPopover(this.popover)) {
      this.closePopover();
      return;
    }
    if (this.popoverClosing) return;
    this.popoverClosing = true;
    this.clearPopoverCloseTimer();
    this.popoverCloseTimer = setTimeout(() => {
      this.popoverCloseTimer = null;
      if (this.popoverClosing) {
        this.closePopover();
      }
    }, 240);
    this.emitState();
  }

  private computeTopHeaderOffsetX(win: BrowserWindow | null): number {
    if (!win || win.isDestroyed()) return 0;
    const content = this.getWindowContentSize(win);
    if (this.pageBounds.width <= 200 || this.pageBounds.x <= 0) return 0;
    return Math.max(0, Math.min(Math.round(this.pageBounds.x), Math.max(0, content.width - 360)));
  }

  private computePopoverViewportOffsetX(win: BrowserWindow | null): number {
    if (!this.isTopHeaderPopover(this.popover)) return 0;
    return this.computeTopHeaderOffsetX(win);
  }

  private computePopoverViewportOffsetY(win: BrowserWindow | null): number {
    if (!this.isTopHeaderPopover(this.popover) || !this.popoverAnchor || !win || win.isDestroyed()) {
      return 0;
    }
    const content = this.getWindowContentSize(win);
    const offsetY = Math.max(
      0,
      Math.min(
        Math.round(this.popoverAnchor.y + this.popoverAnchor.height),
        Math.max(0, content.height - 120),
      ),
    );
    this.lastTopHeaderOffsetY = offsetY;
    return offsetY;
  }

  private getFullContentBounds(win: BrowserWindow): BrowserOverlayBounds {
    const content = this.getWindowContentSize(win);
    return {
      x: 0,
      y: 0,
      width: Math.max(0, content.width),
      height: Math.max(0, content.height),
    };
  }

  private roundBounds(b: BrowserOverlayBounds): BrowserOverlayBounds {
    return {
      x: Math.max(0, Math.round(b.x)),
      y: Math.max(0, Math.round(b.y)),
      width: Math.max(0, Math.round(b.width)),
      height: Math.max(0, Math.round(b.height)),
    };
  }

  private computeClampedComposerBounds(): BrowserOverlayBounds {
    const padX = 8;
    // Leave an unobstructed 16px strip along the bottom edge of the guest WebContentsView
    // so native horizontal scrollbars remain directly clickable and draggable.
    const bottomClearance = 16;
    const isCardExpanded = this.composer.expanded;
    const maxWidth = Math.max(320, this.pageBounds.width - padX * 2);
    const desiredWidth = Math.min(isCardExpanded ? 704 : 644, maxWidth);
    const availableHeight = Math.max(82, this.pageBounds.height - bottomClearance);
    const maxHeight = Math.max(82, Math.round(availableHeight * (isCardExpanded ? 0.78 : 0.65)));
    const desiredHeight = Math.min(
      Math.max(82, this.composerBounds.height || (isCardExpanded ? 420 : 82)),
      maxHeight,
    );
    const x = this.pageBounds.x + Math.round((this.pageBounds.width - desiredWidth) / 2);
    const y = Math.max(
      this.pageBounds.y + 8,
      this.pageBounds.y + this.pageBounds.height - bottomClearance - desiredHeight,
    );
    return this.roundBounds({ x, y, width: desiredWidth, height: desiredHeight });
  }

  getActiveTab(): ManagedTab | null {
    if (this.activeTabId && this.tabs.has(this.activeTabId)) {
      return this.tabs.get(this.activeTabId)!;
    }
    const firstId = this.tabOrder[0];
    return firstId ? (this.tabs.get(firstId) ?? null) : null;
  }

  private persistSessionTabsNow(): void {
    if (this.persistTabsTimer) {
      clearTimeout(this.persistTabsTimer);
      this.persistTabsTimer = null;
    }
    const nonBlankTabs = this.tabOrder
      .map((id) => this.tabs.get(id))
      .filter((t): t is ManagedTab => Boolean(t && !t.isBlank && t.url && t.url !== 'about:blank'));
    const activeNonBlankIdx = nonBlankTabs.findIndex((t) => t.id === this.activeTabId);
    this.vault.saveSessionTabs({
      tabs: nonBlankTabs.map((t) => ({
        url: t.url,
        title: t.title,
        ...(t.faviconUrl ? { faviconUrl: t.faviconUrl } : {}),
      })),
      activeIndex: activeNonBlankIdx >= 0 ? activeNonBlankIdx : 0,
    });
  }

  private persistSessionTabsSoon(): void {
    if (this.persistTabsTimer) clearTimeout(this.persistTabsTimer);
    this.persistTabsTimer = setTimeout(() => {
      this.persistTabsTimer = null;
      this.persistSessionTabsNow();
    }, 300);
  }

  private ensureInitialTab(): ManagedTab {
    const existing = this.getActiveTab();
    if (existing) {
      if (this.isViewAlive(existing.view)) return existing;
      this.handleUnexpectedTabDestroyed(existing);
      const next = this.getActiveTab();
      if (next && this.isViewAlive(next.view)) return next;
    }

    if (!this.sessionTabsRestored) {
      this.sessionTabsRestored = true;
      const saved = this.vault.getSessionTabs();
      if (saved.tabs.length > 0) {
        const created: ManagedTab[] = [];
        for (let i = 0; i < saved.tabs.length; i += 1) {
          const entry = saved.tabs[i]!;
          const isActive = i === saved.activeIndex;
          created.push(
            this.createTabInternal(entry.url, isActive, {
              lazyLoad: !isActive,
              initialTitle: entry.title,
              initialFaviconUrl: entry.faviconUrl,
              skipPersist: true,
            }),
          );
        }
        const active = created[saved.activeIndex] ?? created[0]!;
        this.activeTabId = active.id;
        this.syncZOrderAndVisibility();
        this.emitState();
        return active;
      }
    }

    const homeUrl = this.vault.getSettings().homeUrl;
    return this.createTabInternal(homeUrl || undefined, true);
  }

  private createTabInternal(
    rawUrl?: string,
    activate = true,
    opts?: {
      lazyLoad?: boolean;
      initialTitle?: string;
      initialFaviconUrl?: string;
      skipPersist?: boolean;
      ephemeralBackground?: boolean;
    },
  ): ManagedTab {
    const ses = this.ensureGuestSession();
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
      },
    });
    this.applyTabBackgroundColor(view);
    this.applyViewVisible(view, false);

    const id = `tab_${randomUUID().slice(0, 10)}`;
    const hasUrl = Boolean(rawUrl?.trim() && rawUrl.trim() !== 'about:blank');
    const url = hasUrl ? normalizeNavigableUrl(rawUrl!) : 'about:blank';
    const lazyLoad = Boolean(opts?.lazyLoad && hasUrl);

    const tab: ManagedTab = {
      id,
      view,
      title: opts?.initialTitle?.trim() || (hasUrl ? displayHostForUrl(url) : '新标签页'),
      url,
      ...(opts?.initialFaviconUrl ? { faviconUrl: opts.initialFaviconUrl } : {}),
      isLoading: hasUrl && !lazyLoad,
      zoomFactor: 1,
      devicePreset: this.vault.getSettings().defaultDevicePreset,
      deviceEmulationActive: false,
      isBlank: !hasUrl,
      ...(lazyLoad ? { pendingLoadUrl: url } : {}),
      createdAt: Date.now(),
      refMap: new Map(),
      ...(opts?.ephemeralBackground ? { ephemeralBackground: true } : {}),
    };

    const wc = view.webContents;
    const keepAwake = this.activeCapabilityOps > 0 || this.agentActivity.status === 'running';
    if (typeof wc.setBackgroundThrottling === 'function') {
      wc.setBackgroundThrottling(!keepAwake);
      this.appliedBgThrottling.set(wc, !keepAwake);
    }
    wc.setWindowOpenHandler(({ url: nextUrl }) => {
      if (nextUrl && (nextUrl.startsWith('http://') || nextUrl.startsWith('https://'))) {
        const opened = this.openOrReuseRecentTab(nextUrl, true);
        if (this.pendingActPopupCapture) {
          this.pendingActPopupCapture.openedTab = opened;
        }
      }
      return { action: 'deny' };
    });

    wc.on('did-start-loading', () => {
      tab.isLoading = true;
      if (!tab.ephemeralBackground) this.emitState();
    });
    wc.on('did-stop-loading', () => {
      tab.isLoading = false;
      this.syncTabMetadata(tab);
      if (tab.ephemeralBackground) return;
      void this.syncOverlayForTab(tab);
      if (this.pendingNavSnapshotStepId && this.recording.active && tab.id === this.recording.tabId) {
        const pendingId = this.pendingNavSnapshotStepId;
        this.pendingNavSnapshotStepId = null;
        if (this.pendingNavSnapshotTimer) {
          clearTimeout(this.pendingNavSnapshotTimer);
          this.pendingNavSnapshotTimer = null;
        }
        void this.captureRecordedStepSnapshot(tab, pendingId);
      }
      this.emitState();
    });
    wc.on('will-redirect', (_ev, nextUrl) => {
      this.sessionDiagnostics.recordNavigation({
        tabId: tab.id,
        url: nextUrl,
        title: tab.title,
        eventType: 'redirect',
        initiator: tab.pendingNavInitiator ?? 'user_or_page',
      });
    });
    wc.on('did-navigate', (_ev, nextUrl) => {
      const prevUrl = tab.url;
      tab.pendingLoadUrl = undefined;
      tab.url = nextUrl;
      tab.isBlank = !nextUrl || nextUrl === 'about:blank';
      tab.refMap.clear();
      if (prevUrl && prevUrl !== nextUrl) {
        this.mediaObserver.clearTab(tab.id);
      }
      this.overlay.invalidate(wc);
      this.clearIdleDebuggerDetachTimer(tab.id);
      if (!this.hasActiveOverlayNeed(tab) && this.activeCapabilityOps === 0 && this.pendingGlowWaveTabId !== tab.id) {
        this.cdp.detach(wc);
      }
      this.syncTabMetadata(tab);
      const navInitiator = tab.pendingNavInitiator ?? 'user_or_page';
      tab.pendingNavInitiator = undefined;
      if (!tab.isBlank) {
        this.sessionDiagnostics.recordNavigation({
          tabId: tab.id,
          url: nextUrl,
          title: tab.title,
          eventType: 'navigate',
          initiator: navInitiator,
        });
      }
      if (tab.ephemeralBackground) return;
      if (!tab.isBlank) this.vault.recordVisit(tab.url, tab.title, tab.faviconUrl);
      if (this.recording.active && !this.recording.paused && tab.id === this.recording.tabId && !tab.isBlank) {
        const last = this.recording.steps[this.recording.steps.length - 1];
        if (nextUrl !== this.recording.startUrl && !(last?.action === 'navigate' && last.url === nextUrl)) {
          const stepId = `r${++this.recordingStepSeq}`;
          this.appendRecordedStep({
            id: stepId,
            action: 'navigate',
            url: nextUrl,
            intent: `跳转到 ${displayHostForUrl(nextUrl)}`,
            on_login_required: 'handover',
          });
          this.scheduleNavSnapshotCapture(tab, stepId);
        }
      }
      this.persistSessionTabsSoon();
      this.checkHandoverUrlAdvance(tab);
      this.syncZOrderAndVisibility();
      this.emitState();
    });
    wc.on('did-navigate-in-page', (_ev, nextUrl) => {
      tab.pendingLoadUrl = undefined;
      tab.url = nextUrl;
      tab.refMap.clear();
      this.syncTabMetadata(tab);
      const navInitiator = tab.pendingNavInitiator ?? 'user_or_page';
      tab.pendingNavInitiator = undefined;
      if (!tab.isBlank) {
        this.sessionDiagnostics.recordNavigation({
          tabId: tab.id,
          url: nextUrl,
          title: tab.title,
          eventType: 'in_page',
          initiator: navInitiator,
        });
      }
      if (tab.ephemeralBackground) return;
      if (!tab.isBlank) this.vault.recordVisit(tab.url, tab.title, tab.faviconUrl);
      if (this.recording.active && !this.recording.paused && tab.id === this.recording.tabId && !tab.isBlank) {
        const last = this.recording.steps[this.recording.steps.length - 1];
        if (nextUrl !== this.recording.startUrl && !(last?.action === 'navigate' && last.url === nextUrl)) {
          const stepId = `r${++this.recordingStepSeq}`;
          this.appendRecordedStep({
            id: stepId,
            action: 'navigate',
            url: nextUrl,
            intent: `跳转到 ${displayHostForUrl(nextUrl)}`,
            on_login_required: 'handover',
          });
          this.scheduleNavSnapshotCapture(tab, stepId);
        }
      }
      this.persistSessionTabsSoon();
      this.checkHandoverUrlAdvance(tab);
      this.emitState();
    });
    wc.on('page-title-updated', (_ev, title) => {
      if (title?.trim()) {
        tab.title = title.trim();
        if (tab.ephemeralBackground) return;
        if (!tab.isBlank) this.vault.recordVisit(tab.url, tab.title, tab.faviconUrl);
        this.persistSessionTabsSoon();
        this.emitState();
      }
    });
    wc.on('page-favicon-updated', (_ev, favicons) => {
      if (Array.isArray(favicons) && favicons[0]) {
        tab.faviconUrl = favicons[0];
        if (tab.ephemeralBackground) return;
        if (!tab.isBlank) this.vault.updateFavicon(tab.url, favicons[0]);
        this.persistSessionTabsSoon();
        this.emitState();
      }
    });
    wc.on('found-in-page', (_ev, result) => {
      if (tab.id !== this.activeTabId) return;
      this.findInPage = {
        ...this.findInPage,
        activeMatchOrdinal: result.activeMatchOrdinal,
        matches: result.matches,
      };
      this.emitState();
    });
    wc.on('focus', () => {
      if (this.popover !== null || this.omnibox !== null || this.findInPage.active) {
        if (this.findInPage.active) {
          if (!wc.isDestroyed()) {
            wc.stopFindInPage('clearSelection');
          }
          this.findInPage = { active: false, query: '', activeMatchOrdinal: 0, matches: 0 };
        }
        this.popover = null;
        this.popoverAnchor = null;
        this.omnibox = null;
        this.syncZOrderAndVisibility();
        this.emitState();
      }
    });
    wc.on('render-process-gone', (_ev, details) => {
      if (tab.closingByManager || this.disposing) return;
      tab.isLoading = false;
      this.sessionDiagnostics.recordLifecycle({
        kind: 'render_process_gone',
        tabId: tab.id,
        url: tab.url,
        reason: details?.reason || 'unknown',
      });
      this.emitState();
    });
    wc.once('destroyed', () => {
      this.handleUnexpectedTabDestroyed(tab);
    });

    this.tabs.set(id, tab);
    if (!tab.ephemeralBackground) {
      this.tabOrder.push(id);
      if (activate || !this.activeTabId) {
        this.activeTabId = id;
        this.popover = null;
        this.popoverAnchor = null;
        this.omnibox = null;
      }
    }

    if (hasUrl && !lazyLoad) {
      void wc.loadURL(url).catch(() => undefined);
    }
    if (tab.devicePreset !== 'desktop' && !tab.ephemeralBackground) {
      wc.once('dom-ready', () => {
        if (!wc.isDestroyed()) {
          this.applyDevicePresetToTab(tab, tab.devicePreset);
        }
      });
    }
    if (!opts?.skipPersist && !tab.ephemeralBackground) {
      this.persistSessionTabsSoon();
      this.syncZOrderAndVisibility();
      this.emitState();
    }
    return tab;
  }

  private disposeEphemeralTab(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab || !tab.ephemeralBackground) return;
    tab.closingByManager = true;
    this.clearBackgroundLease(tab);
    this.clearIdleDebuggerDetachTimer(tabId);
    this.detachTabFromHiddenRenderHost(tab);
    const win = this.getMainWindow();
    if (win && !win.isDestroyed()) {
      this.detachViewFromWindow(win, tab.view);
    }
    const wc = this.getLiveWebContents(tab.view);
    if (wc) {
      try {
        this.cdp.detach(wc);
      } catch {
        // Ignore detach errors
      }
      try {
        wc.close();
      } catch {
        // Ignore close errors
      }
    }
    this.tabs.delete(tabId);
    this.mediaObserver.clearTab(tabId);
    this.sessionDiagnostics.recordLifecycle({
      kind: 'tab_closed',
      tabId,
      url: tab.url,
      reason: 'ephemeral_disposed',
    });
  }

  private handleUnexpectedTabDestroyed(tab: ManagedTab): void {
    this.clearBackgroundLease(tab);
    this.clearIdleDebuggerDetachTimer(tab.id);
    this.detachTabFromHiddenRenderHost(tab);
    if (this.disposing || tab.closingByManager) return;
    if (this.tabs.get(tab.id) !== tab) return;
    this.sessionDiagnostics.recordLifecycle({
      kind: 'tab_closed',
      tabId: tab.id,
      url: tab.url,
      reason: 'destroyed',
    });

    const win = this.getMainWindow();
    const winAlive = Boolean(win && !win.isDestroyed());
    if (winAlive && win!.contentView.children.includes(tab.view)) {
      try {
        win!.contentView.removeChildView(tab.view);
      } catch {
        // Ignore if already removed by Electron on view destruction.
      }
    }

    if (this.recording.active && this.recording.tabId === tab.id) {
      if (this.mode === 'recording') this.mode = 'idle';
      if (this.popover === 'recording') {
        this.popover = null;
        this.popoverAnchor = null;
      }
      this.resetRecordingState();
    }
    if (this.handoverWaiter?.tabId === tab.id) {
      this.resumeHandover('tab_closed');
    } else if (this.handover?.tabId === tab.id) {
      this.handover = null;
      if (this.mode === 'waiting_user') {
        this.mode = this.agentActivity.runId ? 'agent_driving' : 'idle';
      }
    }
    if (this.pendingGlowWaveTabId === tab.id) {
      this.pendingGlowWaveTabId = null;
    }

    this.tabs.delete(tab.id);
    this.mediaObserver.clearTab(tab.id);
    const idx = this.tabOrder.indexOf(tab.id);
    this.tabOrder = this.tabOrder.filter((id) => id !== tab.id);
    this.annotations = this.annotations.filter((ann) => ann.tabId !== tab.id);
    if (this.activeTabId === tab.id) {
      this.activeTabId = this.tabOrder[Math.max(0, idx - 1)] ?? this.tabOrder[0] ?? null;
    }

    if (!winAlive) {
      return;
    }

    if (this.tabOrder.length === 0) {
      this.persistSessionTabsNow();
      this.createTabInternal(undefined, true);
      return;
    }

    const nextActive = this.getActiveTab();
    const nextWc = nextActive ? this.getLiveWebContents(nextActive.view) : null;
    if (nextActive?.pendingLoadUrl && nextWc) {
      const targetUrl = nextActive.pendingLoadUrl;
      nextActive.pendingLoadUrl = undefined;
      nextActive.isLoading = true;
      void nextWc.loadURL(targetUrl).catch(() => undefined);
    }
    this.persistSessionTabsNow();
    this.syncZOrderAndVisibility();
    this.emitState();
  }

  private syncTabMetadata(tab: ManagedTab): void {
    const wc = this.getLiveWebContents(tab.view);
    if (!wc) return;
    const currentUrl = wc.getURL();
    if (currentUrl) {
      tab.url = currentUrl;
      tab.isBlank = currentUrl === 'about:blank';
    }
    const currentTitle = wc.getTitle();
    if (currentTitle?.trim()) {
      tab.title = currentTitle.trim();
    } else if (!tab.isBlank) {
      tab.title = displayHostForUrl(tab.url) || '加载中...';
    } else {
      tab.title = '新标签页';
    }
  }

  private handleOverlayEvent(tab: ManagedTab, event: OverlayHostEvent): void {
    if (event.type === 'annotation.selected') {
      void this.recordAnnotationSelectionFromOverlay(tab, event.selection);
      return;
    }
    if (event.type === 'annotation.focus') {
      const target = this.annotations.find((item) => item.id === event.id && item.tabId === tab.id);
      if (!target) return;
      if (event.rect) target.rect = { ...event.rect };
      target.anchor = { ...event.anchor };
      if (this.popover === 'annotation-comment' && this.activeAnnotationId === target.id) {
        this.closePopover();
        return;
      }
      this.openAnnotationCommentPopover(target);
      return;
    }
    if (event.type === 'annotation.rects') {
      let dirty = false;
      for (const entry of event.rects) {
        const target = this.annotations.find((item) => item.id === entry.id && item.tabId === tab.id);
        if (!target) continue;
        target.rect = { ...entry.rect };
        if (entry.anchor) target.anchor = { ...entry.anchor };
        target.visible = entry.visible;
        dirty = true;
        if (this.popover === 'annotation-comment' && this.activeAnnotationId === target.id) {
          this.popoverAnchor = this.annotationPinWindowAnchor(target);
        }
      }
      if (dirty) this.emitState();
      return;
    }
    if (event.type === 'annotation.clear') {
      this.clearAnnotations();
      return;
    }
    if (event.type === 'annotation.exit') {
      this.toggleAnnotationMode(false);
      return;
    }
    if (event.type === 'recording.action') {
      this.handleRecordedOverlayAction(tab, event);
      return;
    }
    if (event.type === 'credentials.submitted') {
      if (!this.vault.getSettings().autoPromptSavePassword) return;
      const normalized = normalizeHttpOrigin(event.url);
      if (!normalized || !event.password) return;
      this.pendingSaveSecret = {
        id: `save_${randomUUID().slice(0, 8)}`,
        tabId: tab.id,
        origin: normalized.origin,
        url: normalized.url,
        label: tab.title || normalized.host,
        username: event.username,
        password: event.password,
      };
      this.emitState();
    }
  }

  private annotationPinWindowAnchor(annotation: BrowserElementAnnotation): BrowserOverlayBounds {
    const anchorX =
      annotation.anchor?.x ??
      annotation.rect.x + Math.min(28, Math.round(annotation.rect.width * 0.25));
    const anchorY =
      annotation.anchor?.y ??
      annotation.rect.y + Math.min(24, Math.round(annotation.rect.height * 0.35));
    return this.roundBounds({
      x: this.pageBounds.x + anchorX,
      y: this.pageBounds.y + anchorY,
      width: 1,
      height: 1,
    });
  }

  private openAnnotationCommentPopover(annotation: BrowserElementAnnotation): void {
    this.activeAnnotationId = annotation.id;
    this.popover = 'annotation-comment';
    this.omnibox = null;
    this.popoverAnchor = this.annotationPinWindowAnchor(annotation);
    this.syncZOrderAndVisibility();
    void this.syncOverlayForTab(this.getActiveTab());
    this.getLiveWebContents(this.popoverView)?.focus();
    this.emitState();
  }

  private async recordAnnotationSelectionFromOverlay(
    tab: ManagedTab,
    selection: Extract<OverlayHostEvent, { type: 'annotation.selected' }>['selection'],
  ): Promise<void> {
    const wc = this.getLiveWebContents(tab.view);
    if (!wc) return;
    const id = `ann_${randomUUID().slice(0, 10)}`;
    const index = this.annotations.length + 1;
    const annotation = this.overlay.buildAnnotationFromSelection(selection, {
      id,
      index,
      tabId: tab.id,
      url: tab.url,
      pageTitle: tab.title,
    });
    this.annotations = [...this.annotations, annotation];
    this.composer.visible = true;
    // Immediately pop open the shared frosted voice comment pill next to the pin (zero screenshot lag)
    this.openAnnotationCommentPopover(annotation);

    // Enrich with backendNodeId & cropped region screenshot asynchronously in the background
    void (async () => {
      try {
        const backendNodeId = annotation.cssSelector
          ? await this.overlay.resolveBackendNodeForSelector(wc, annotation.cssSelector)
          : undefined;
        let cropDataUrl: string | undefined;
        try {
          const shot = await this.cdp.captureScreenshot(wc, {
            clip: {
              x: Math.max(0, annotation.rect.x - 8),
              y: Math.max(0, annotation.rect.y - 8),
              width: Math.min(800, Math.max(24, annotation.rect.width + 16)),
              height: Math.min(600, Math.max(24, annotation.rect.height + 16)),
            },
          });
          cropDataUrl = `data:${shot.mimeType};base64,${shot.data}`;
        } catch {
          cropDataUrl = undefined;
        }
        const existing = this.annotations.find((item) => item.id === id);
        if (!existing) return;
        if (backendNodeId !== undefined) existing.backendNodeId = backendNodeId;
        if (cropDataUrl) existing.cropDataUrl = cropDataUrl;
      } catch {
        // Non-fatal metadata enrichment failure
      }
    })();
  }

  private isTabControlledByAgent(tab: ManagedTab | null): boolean {
    if (!tab) return false;
    if ((this.activeTabOps.get(tab.id) ?? 0) > 0) return true;
    if (this.agentActivity.status === 'running' || this.agentActivity.status === 'paused') {
      if (this.agentActivity.tabId) {
        return this.agentActivity.tabId === tab.id;
      }
      return tab.id === this.activeTabId;
    }
    return false;
  }

  private isTabInputLocked(tab: ManagedTab | null): boolean {
    if (!tab || tab.isBlank) return false;
    if (this.agentActivity.paused) return false;
    if (this.handover?.tabId === tab.id) return false;
    if ((this.activeTabOps.get(tab.id) ?? 0) > 0) return true;
    return this.mode === 'agent_driving' && this.isTabControlledByAgent(tab);
  }

  private resolveOverlayModeForTab(tab: ManagedTab): BrowserWorkMode {
    if (this.handover?.tabId === tab.id) return 'waiting_user';
    if (this.mode === 'annotating' || this.mode === 'recording') return this.mode;
    if (this.isTabControlledByAgent(tab)) {
      return this.agentActivity.paused ? 'waiting_user' : 'agent_driving';
    }
    return 'idle';
  }

  private withTabLock<T>(tabId: string, work: () => Promise<T>): Promise<T> {
    const prev = this.activeTabOps.get(tabId) ?? 0;
    this.activeTabOps.set(tabId, prev + 1);
    if (prev === 0 && tabId === this.activeTabId) {
      this.syncZOrderAndVisibility();
      void this.syncOverlayForTab(this.tabs.get(tabId) ?? null);
      this.emitState();
    }
    return work().finally(() => {
      const cur = (this.activeTabOps.get(tabId) ?? 1) - 1;
      if (cur <= 0) this.activeTabOps.delete(tabId);
      else this.activeTabOps.set(tabId, cur);
      if (cur <= 0 && !this.disposing && tabId === this.activeTabId) {
        this.syncZOrderAndVisibility();
        void this.syncOverlayForTab(this.tabs.get(tabId) ?? null);
        this.emitState();
      }
    });
  }

  private hasActiveOverlayNeed(tab: ManagedTab): boolean {
    if (tab.isBlank) return false;
    if (this.resolveOverlayModeForTab(tab) !== 'idle') return true;
    if (this.annotations.some((item) => item.tabId === tab.id)) return true;
    if (this.handover?.tabId === tab.id) return true;
    if (this.recording.active && this.recording.tabId === tab.id) return true;
    return false;
  }

  private clearIdleDebuggerDetachTimer(tabId: string): void {
    const existing = this.idleDebuggerDetachTimers.get(tabId);
    if (existing) {
      clearTimeout(existing);
      this.idleDebuggerDetachTimers.delete(tabId);
    }
  }

  private clearAllIdleDebuggerDetachTimers(): void {
    for (const timer of this.idleDebuggerDetachTimers.values()) {
      clearTimeout(timer);
    }
    this.idleDebuggerDetachTimers.clear();
  }

  private scheduleIdleDebuggerDetach(tab: ManagedTab, delayMs = 300): void {
    this.clearIdleDebuggerDetachTimer(tab.id);
    const timer = setTimeout(() => {
      this.idleDebuggerDetachTimers.delete(tab.id);
      if (this.disposing || this.tabs.get(tab.id) !== tab) return;
      if (this.activeCapabilityOps > 0 || this.hasActiveOverlayNeed(tab) || this.pendingGlowWaveTabId === tab.id) {
        return;
      }
      const wc = this.getLiveWebContents(tab.view);
      if (!wc) return;
      this.overlay.invalidate(wc);
      this.cdp.detach(wc);
    }, delayMs);
    this.idleDebuggerDetachTimers.set(tab.id, timer);
  }

  private scheduleIdleDebuggerDetachForAllTabs(delayMs = 500): void {
    for (const tab of this.tabs.values()) {
      const wc = this.getLiveWebContents(tab.view);
      if (!wc || !this.cdp.isAttached(wc)) continue;
      if (!this.hasActiveOverlayNeed(tab) && this.pendingGlowWaveTabId !== tab.id) {
        this.scheduleIdleDebuggerDetach(tab, delayMs);
      }
    }
  }

  private triggerGlowWaveForActiveTab(): void {
    const active = this.getActiveTab();
    if (!active || active.isBlank || !this.isViewAlive(active.view)) return;
    this.glowWaveSeq += 1;
    this.pendingGlowWaveTabId = active.id;
  }

  private async syncOverlayForTab(tab: ManagedTab | null): Promise<void> {
    if (!tab || tab.isBlank) return;
    const wc = this.getLiveWebContents(tab.view);
    if (!wc) return;

    const wantsGlowWave = this.pendingGlowWaveTabId === tab.id;
    const activeForTab = this.hasActiveOverlayNeed(tab);
    if (!activeForTab && !wantsGlowWave && !this.overlay.isInjected(wc)) {
      return;
    }

    this.clearIdleDebuggerDetachTimer(tab.id);
    if (wantsGlowWave) {
      this.pendingGlowWaveTabId = null;
    }

    const tabMode = this.resolveOverlayModeForTab(tab);
    await this.overlay.syncState(
      wc,
      {
        mode: tabMode,
        glowPreset: this.vault.getSettings().glowPreset,
        glowWaveSeq: wantsGlowWave ? this.glowWaveSeq : 0,
        annotations: this.annotations
          .filter((item) => item.tabId === tab.id)
          .map((item) => ({
            id: item.id,
            index: item.index,
            mode: item.mode === 'region' ? 'region' : 'element',
            selector: item.cssSelector,
            label: item.label || item.axName || item.cssSelector || '选区',
            comment: item.comment,
            rect: item.rect,
            ...(item.anchor ? { anchor: item.anchor } : {}),
          })),
        activeAnnotationId: this.activeAnnotationId,
        annotationsHidden: this.annotationsHidden,
        agentActivity: this.isTabControlledByAgent(tab)
          ? this.agentActivity
          : { runId: null, tabId: null, stepLabel: '', stepCount: 0, paused: false, status: 'idle', cursor: null },
        handover: this.handover && this.handover.tabId === tab.id ? this.handover : null,
        recording: this.recording.active
          ? {
              active: this.recording.active,
              paused: this.recording.paused,
              stepCount: this.recording.steps.length,
            }
          : undefined,
      },
      (event) => this.handleOverlayEvent(tab, event),
    );

    if (!this.hasActiveOverlayNeed(tab) && this.activeCapabilityOps === 0 && this.pendingGlowWaveTabId !== tab.id) {
      this.scheduleIdleDebuggerDetach(tab, wantsGlowWave ? 2600 : 250);
    }
  }

  private checkHandoverUrlAdvance(tab: ManagedTab): void {
    const waiter = this.handoverWaiter;
    if (!waiter || waiter.tabId !== tab.id || !waiter.waitForUrlChange) return;
    if (tab.url && tab.url !== waiter.initialUrl && !/(login|signin|passport|oauth|auth)/i.test(tab.url)) {
      this.resumeHandover('url_changed');
    }
  }

  // ---- UI & Window IPC APIs ----

  getState(): BrowserWorkStateSnapshot {
    this.ensureInitialTab();
    const activeTab = this.getActiveTab();
    const activeOriginCredentials =
      activeTab && !activeTab.isBlank ? this.vault.matchCredentialsForUrl(activeTab.url) : [];

    const tabs: BrowserTabSnapshot[] = this.tabOrder
      .map((id) => this.tabs.get(id))
      .filter((tab): tab is ManagedTab => Boolean(tab))
      .map((tab) => {
        const wc = this.getLiveWebContents(tab.view);
        const alive = Boolean(wc);
        return {
          id: tab.id,
          title: tab.title,
          url: tab.url,
          displayHost: displayHostForUrl(tab.url),
          ...(tab.faviconUrl ? { faviconUrl: tab.faviconUrl } : {}),
          isLoading: tab.isLoading,
          canGoBack: alive ? wc!.navigationHistory.canGoBack() : false,
          canGoForward: alive ? wc!.navigationHistory.canGoForward() : false,
          zoomFactor: tab.zoomFactor,
          devicePreset: tab.devicePreset,
          active: tab.id === activeTab?.id,
          isBlank: tab.isBlank,
          mediaCount: this.mediaObserver.getTabCount(tab.id),
          controlledByAgent: this.isTabControlledByAgent(tab),
          inputLocked: this.isTabInputLocked(tab),
        };
      });

    return {
      mode: this.mode,
      tabs,
      activeTabId: activeTab?.id ?? null,
      annotations: [...this.annotations],
      activeAnnotationId: this.activeAnnotationId,
      annotationsHidden: this.annotationsHidden,
      bookmarks: this.vault.listBookmarks(),
      credentialsCount: this.vault.listCredentials().length,
      activeOriginCredentials,
      pendingSavePrompt: this.pendingSaveSecret
        ? {
            id: this.pendingSaveSecret.id,
            tabId: this.pendingSaveSecret.tabId,
            origin: this.pendingSaveSecret.origin,
            url: this.pendingSaveSecret.url,
            label: this.pendingSaveSecret.label,
            username: this.pendingSaveSecret.username,
          }
        : null,
      handover: this.handover ? { ...this.handover } : null,
      agentActivity: { ...this.agentActivity },
      recording: {
        ...this.recording,
        steps: [...this.recording.steps],
        snapshots: { ...this.recording.snapshots },
      },
      playbooks: this.playbookStore.listSummaries(),
      pendingPlaybookHealUpdate: this.pendingPlaybookHealUpdate
        ? {
            ...this.pendingPlaybookHealUpdate,
            changes: [...this.pendingPlaybookHealUpdate.changes],
          }
        : null,
      composer: { ...this.composer },
      popover: this.popover,
      popoverClosing: this.popoverClosing,
      popoverAnchor: this.popoverAnchor ? { ...this.popoverAnchor } : null,
      popoverViewportOffsetX: this.computePopoverViewportOffsetX(this.getMainWindow()),
      popoverViewportOffsetY: this.computePopoverViewportOffsetY(this.getMainWindow()),
      omnibox: this.omnibox
        ? {
            query: this.omnibox.query,
            activeIndex: this.omnibox.activeIndex,
            suggestions: this.omnibox.suggestions.map((s) => ({ ...s })),
          }
        : null,
      modalPanel: this.modalPanel,
      findInPage: { ...this.findInPage },
      downloads: [...this.downloads],
      settings: this.vault.getSettings(),
      pagePlaceholderDataUrl: this.pagePlaceholderDataUrl,
      extensionActions: this.extensionActions.map((a) => ({ ...a })),
      activeExtensionPopover: this.activeExtensionPopover ? { ...this.activeExtensionPopover } : null,
    };
  }

  private emitState(): void {
    const snapshot = this.getState();
    this.onStateChanged(snapshot);
    this.broadcastHostEvent({ type: 'browser_work.changed', state: snapshot });
  }

  broadcastHostEvent(event: unknown): void {
    for (const view of [this.composerView, this.popoverView, this.shieldView]) {
      const wc = this.getLiveWebContents(view);
      if (wc) {
        wc.send('seed:event', event);
      }
    }
  }

  isHostVisible(): boolean {
    return this.hostVisible;
  }

  setHostVisibility(visible: boolean): void {
    this.hostVisible = visible;
    const win = this.getMainWindow();
    if (visible) {
      this.ensureWindowListenersBound(win);
      this.ensureInitialTab();
      this.recomputePageBoundsFromInsets(win);
    } else {
      this.clearPopoverIdlePreSizeTimer();
      this.popover = null;
      this.popoverAnchor = null;
      this.omnibox = null;
      this.activeAnnotationId = null;
      if (this.modalPanel) {
        if (this.modalPanel === 'save-playbook' && this.recording.draftPlaybook) {
          this.resetRecordingState();
        }
        this.modalPanel = null;
        if (!this.modalOccluded) {
          this.pagePlaceholderDataUrl = null;
        }
      }
    }
    this.syncZOrderAndVisibility();
    if (visible && this.pendingPreviewWaveOnModalClose) {
      this.pendingPreviewWaveOnModalClose = false;
      setTimeout(() => {
        if (!this.hostVisible) return;
        this.triggerGlowWaveForActiveTab();
        void this.syncOverlayForTab(this.getActiveTab());
        this.emitState();
      }, 160);
    }
    this.emitState();
  }

  syncPageBounds(bounds: BrowserPageBoundsSyncInput): void {
    const win = this.getMainWindow();
    this.ensureWindowListenersBound(win);

    const hasViewport =
      typeof bounds.viewportWidth === 'number' &&
      Number.isFinite(bounds.viewportWidth) &&
      bounds.viewportWidth > 10 &&
      typeof bounds.viewportHeight === 'number' &&
      Number.isFinite(bounds.viewportHeight) &&
      bounds.viewportHeight > 10;

    if (bounds.width > 10 && bounds.height > 10) {
      if (hasViewport) {
        this.pageInsets = {
          left: Math.max(0, bounds.x),
          top: Math.max(0, bounds.y),
          right: Math.max(0, bounds.viewportWidth! - (bounds.x + bounds.width)),
          bottom: Math.max(0, bounds.viewportHeight! - (bounds.y + bounds.height)),
        };
      } else if (win && !win.isDestroyed()) {
        const content = this.getWindowContentSize(win);
        if (
          content.width > 10 &&
          content.height > 10 &&
          bounds.x + bounds.width <= content.width + 2 &&
          bounds.y + bounds.height <= content.height + 2
        ) {
          this.pageInsets = {
            left: Math.max(0, bounds.x),
            top: Math.max(0, bounds.y),
            right: Math.max(0, content.width - (bounds.x + bounds.width)),
            bottom: Math.max(0, content.height - (bounds.y + bounds.height)),
          };
        }
      }
    }

    let nextBounds: BrowserOverlayBounds;
    if (this.pageInsets && win && !win.isDestroyed()) {
      const content = this.getWindowContentSize(win);
      if (content.width > 10 && content.height > 10) {
        nextBounds = this.roundBounds({
          x: this.pageInsets.left,
          y: this.pageInsets.top,
          width: Math.max(0, content.width - this.pageInsets.left - this.pageInsets.right),
          height: Math.max(0, content.height - this.pageInsets.top - this.pageInsets.bottom),
        });
      } else {
        nextBounds = this.roundBounds(bounds);
      }
    } else {
      nextBounds = this.roundBounds(bounds);
    }

    if (this.boundsEqual(this.pageBounds, nextBounds)) {
      return;
    }

    this.pageBounds = nextBounds;
    this.syncZOrderAndVisibility({ deferHiddenPopoverResize: true });
    if (this.popover === null && this.hostVisible) {
      this.scheduleIdlePopoverPreSize();
    }
  }

  syncComposerBounds(bounds: BrowserComposerBoundsSyncInput, visible?: boolean): void {
    const nextFullscreen = Boolean(bounds.fullscreen);
    const enteredFullscreen = nextFullscreen && !this.composerFullscreen;
    this.composerBounds = {
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
    };
    this.composerFullscreen = nextFullscreen;
    if (typeof visible === 'boolean') this.composer.visible = visible;
    if (nextFullscreen && this.popover !== null) {
      this.popover = null;
      this.popoverAnchor = null;
      this.omnibox = null;
      this.activeAnnotationId = null;
      this.emitState();
    }
    this.syncZOrderAndVisibility();
    if (enteredFullscreen) {
      this.getLiveWebContents(this.composerView)?.focus();
    }
  }

  async setModalOcclusion(occluded: boolean): Promise<void> {
    const seq = ++this.modalOcclusionSeq;
    if (this.modalOccluded === occluded) {
      if (!occluded && !this.modalPanel && this.pagePlaceholderDataUrl !== null) {
        this.pagePlaceholderDataUrl = null;
        this.emitState();
      }
      return;
    }
    if (occluded) {
      await this.capturePlaceholderBeforeHide();
      if (seq !== this.modalOcclusionSeq) {
        if (!this.modalPanel && !this.modalOccluded && this.pagePlaceholderDataUrl !== null) {
          this.pagePlaceholderDataUrl = null;
          this.emitState();
        }
        return;
      }
    } else if (!this.modalPanel) {
      this.pagePlaceholderDataUrl = null;
    }
    this.modalOccluded = occluded;
    if (occluded) {
      this.popover = null;
      this.popoverAnchor = null;
      this.omnibox = null;
    }
    this.emitState();
    this.syncZOrderAndVisibility();
  }

  async setModalPanel(panel: BrowserWorkModalPanel): Promise<void> {
    if (panel && !this.modalPanel && !this.modalOccluded) {
      await this.capturePlaceholderBeforeHide();
    } else if (!panel && !this.modalOccluded) {
      this.pagePlaceholderDataUrl = null;
    }
    if (!panel && this.modalPanel === 'save-playbook' && this.recording.draftPlaybook) {
      this.resetRecordingState();
    }
    this.modalPanel = panel;
    if (panel) {
      this.popover = null;
      this.popoverAnchor = null;
      this.omnibox = null;
    }
    this.syncZOrderAndVisibility();
    if (!panel && this.pendingPreviewWaveOnModalClose) {
      this.pendingPreviewWaveOnModalClose = false;
      this.triggerGlowWaveForActiveTab();
      void this.syncOverlayForTab(this.getActiveTab());
    }
    this.emitState();
  }

  private async capturePlaceholderBeforeHide(): Promise<void> {
    const active = this.getActiveTab();
    const wc = active && !active.isBlank ? this.getLiveWebContents(active.view) : null;
    if (!wc) {
      this.pagePlaceholderDataUrl = null;
      return;
    }
    try {
      const img = await wc.capturePage();
      if (typeof img.toJPEG === 'function') {
        this.pagePlaceholderDataUrl = `data:image/jpeg;base64,${img.toJPEG(82).toString('base64')}`;
      } else {
        this.pagePlaceholderDataUrl = img.toDataURL();
      }
    } catch {
      this.pagePlaceholderDataUrl = null;
    }
  }

  openPopover(kind: BrowserPopoverKind, anchorBounds?: BrowserOverlayBounds): void {
    // Only guard Radix DropdownMenu (`more-menu`) blur-close race; never block LiquidGlass popovers.
    if (
      this.popover === null &&
      kind === 'more-menu' &&
      this.lastClosedPopoverKind === 'more-menu' &&
      Date.now() - this.lastPopoverClosedAt < 250
    ) {
      this.lastClosedPopoverKind = null;
      return;
    }
    this.lastClosedPopoverKind = null;

    if (kind === null) {
      if (this.popover && this.isLiquidGlassPopover(this.popover)) {
        this.startAnimatedPopoverClose();
        return;
      }
      this.closePopover();
      return;
    }

    if (this.popover === kind) {
      if (this.popoverClosing) {
        this.clearPopoverCloseTimer();
        this.popoverClosing = false;
        if (anchorBounds) {
          this.popoverAnchor = this.roundBounds(anchorBounds);
        }
        this.syncZOrderAndVisibility();
        this.getLiveWebContents(this.popoverView)?.focus();
        this.emitState();
        return;
      }
      if (this.isLiquidGlassPopover(kind)) {
        this.startAnimatedPopoverClose();
        return;
      }
      this.closePopover();
      return;
    }

    this.clearPopoverCloseTimer();
    this.popoverClosing = false;
    this.popover = kind;
    if (kind !== 'omnibox') {
      this.omnibox = null;
    }
    if (kind !== 'annotation-comment') {
      this.activeAnnotationId = null;
    }
    if (kind !== 'extension-view') {
      this.activeExtensionPopover = null;
    }
    if (kind === 'find') {
      this.popoverAnchor = null;
      if (anchorBounds) {
        this.popoverBounds = this.clampPopoverBounds(anchorBounds);
      } else {
        const win = this.getMainWindow();
        const content = win && !win.isDestroyed() ? this.getWindowContentSize(win) : { width: 1280, height: 800 };
        this.popoverBounds = this.clampPopoverBounds({
          x: Math.max(16, content.width - 360),
          y: 88,
          width: 344,
          height: 72,
        });
      }
    } else if ((kind === 'composer-options' || kind === 'annotations-preview') && anchorBounds) {
      const comp = this.computeClampedComposerBounds();
      this.popoverAnchor = this.roundBounds({
        x: comp.x + anchorBounds.x,
        y: comp.y + anchorBounds.y,
        width: anchorBounds.width,
        height: anchorBounds.height,
      });
    } else {
      this.popoverAnchor = anchorBounds ? this.roundBounds(anchorBounds) : null;
    }
    this.syncZOrderAndVisibility();
    if (this.popover && this.popover !== 'omnibox') {
      this.getLiveWebContents(this.popoverView)?.focus();
    }
    this.emitState();
  }

  getOmniboxSuggestions(query?: string, limit = 8): BrowserOmniboxSuggestion[] {
    return this.vault.getOmniboxSuggestions(query, limit);
  }

  syncOmnibox(input: {
    open: boolean;
    query?: string;
    activeIndex?: number;
    anchorBounds?: BrowserOverlayBounds;
  }): BrowserOmniboxSuggestion[] {
    if (!input.open) {
      this.omnibox = null;
      if (this.popover === 'omnibox') {
        this.popover = null;
        this.popoverAnchor = null;
        this.syncZOrderAndVisibility();
      }
      this.emitState();
      return [];
    }

    const query = input.query ?? '';
    const suggestions = this.vault.getOmniboxSuggestions(query, 8);
    if (suggestions.length === 0) {
      this.omnibox = null;
      if (this.popover === 'omnibox') {
        this.popover = null;
        this.popoverAnchor = null;
        this.syncZOrderAndVisibility();
      }
      this.emitState();
      return [];
    }

    const activeIndex =
      typeof input.activeIndex === 'number'
        ? Math.max(-1, Math.min(suggestions.length - 1, input.activeIndex))
        : -1;
    this.omnibox = { query, activeIndex, suggestions };
    this.popover = 'omnibox';
    if (input.anchorBounds) {
      this.popoverAnchor = this.roundBounds(input.anchorBounds);
      const win = this.getMainWindow();
      const content = win && !win.isDestroyed() ? this.getWindowContentSize(win) : { width: 1280, height: 800 };
      const padX = 16;
      const padTop = 4;
      const padBottom = 24;
      const topY = input.anchorBounds.y + input.anchorBounds.height + 2;
      const maxCardHeight = Math.max(108, content.height - topY - padTop - padBottom - 8);
      const cardHeight = Math.min(suggestions.length * 36 + 14, maxCardHeight);
      this.popoverBounds = this.clampPopoverBounds({
        x: input.anchorBounds.x - padX,
        y: topY,
        width: input.anchorBounds.width + padX * 2,
        height: cardHeight + padTop + padBottom,
      });
    }
    this.syncZOrderAndVisibility();
    this.emitState();
    return suggestions;
  }

  private clampPopoverBounds(desired: BrowserOverlayBounds): BrowserOverlayBounds {
    const win = this.getMainWindow();
    const content = win && !win.isDestroyed() ? this.getWindowContentSize(win) : { width: 1280, height: 800 };
    const width = Math.min(desired.width, Math.max(200, content.width - 8));
    const height = Math.min(desired.height, Math.max(120, content.height - 24));
    const x = Math.max(4, Math.min(content.width - width - 4, desired.x));
    const y = Math.max(20, Math.min(content.height - height - 4, desired.y));
    return { x, y, width, height };
  }

  closePopover(): void {
    this.clearPopoverCloseTimer();
    if (
      this.popover === null &&
      !this.popoverClosing &&
      this.popoverAnchor === null &&
      this.omnibox === null &&
      this.activeAnnotationId === null
    ) {
      return;
    }
    const hadActiveAnnotation = this.activeAnnotationId !== null;
    const closedKind = this.popover;
    if (closedKind === 'more-menu') {
      this.lastClosedPopoverKind = closedKind;
      this.lastPopoverClosedAt = Date.now();
    }
    if (closedKind === 'find' && this.findInPage.active) {
      const active = this.getActiveTab();
      const wc = active ? this.getLiveWebContents(active.view) : null;
      if (wc) {
        wc.stopFindInPage('clearSelection');
      }
      this.findInPage = { active: false, query: '', activeMatchOrdinal: 0, matches: 0 };
    }
    this.popover = null;
    this.popoverClosing = false;
    this.popoverAnchor = null;
    this.activeExtensionPopover = null;
    this.omnibox = null;
    this.activeAnnotationId = null;
    this.syncZOrderAndVisibility();
    if (hadActiveAnnotation) {
      void this.syncOverlayForTab(this.getActiveTab());
    }
    this.emitState();
  }

  private resolveExtensionActionsWithPins(
    rawActions: readonly BrowserExtensionActionSummary[],
  ): BrowserExtensionActionSummary[] {
    const savedPins = this.vault.getSettings().pinnedExtensionKeys;
    const hasCustomPins = Array.isArray(savedPins);
    const pinSet = new Set(savedPins ?? []);
    return rawActions.map((item) => ({
      ...item,
      pinned: hasCustomPins ? pinSet.has(item.key) : Boolean(item.defaultPinned),
    }));
  }

  syncExtensionActions(rawActions: readonly BrowserExtensionActionSummary[]): void {
    const next = this.resolveExtensionActionsWithPins(rawActions);
    if (JSON.stringify(next) === JSON.stringify(this.extensionActions)) return;
    this.extensionActions = next;
    if (
      this.activeExtensionPopover &&
      !next.some((item) => item.key === this.activeExtensionPopover!.key)
    ) {
      this.activeExtensionPopover = null;
      if (this.popover === 'extension-view') {
        this.popover = null;
        this.popoverAnchor = null;
        this.syncZOrderAndVisibility();
      }
    }
    this.emitState();
  }

  toggleExtensionPin(actionKey: string): BrowserExtensionActionSummary[] {
    const key = actionKey.trim();
    if (!key) return this.extensionActions;
    const current = this.resolveExtensionActionsWithPins(this.extensionActions);
    const nextPinned = new Set(current.filter((a) => a.pinned).map((a) => a.key));
    if (nextPinned.has(key)) nextPinned.delete(key);
    else nextPinned.add(key);
    this.vault.updateSettings({ pinnedExtensionKeys: [...nextPinned] });
    this.extensionActions = this.resolveExtensionActionsWithPins(this.extensionActions);
    this.emitState();
    return this.extensionActions;
  }

  openExtensionPopover(actionKey: string, anchorBounds?: BrowserOverlayBounds): void {
    const target = this.extensionActions.find((item) => item.key === actionKey.trim());
    if (!target || !target.popoverView) return;
    if (
      this.popover === 'extension-view' &&
      !this.popoverClosing &&
      this.activeExtensionPopover?.key === target.key
    ) {
      this.startAnimatedPopoverClose();
      return;
    }
    const width = Math.max(300, Math.min(520, Math.round(target.popoverWidth ?? 380)));
    this.activeExtensionPopover = {
      key: target.key,
      pluginId: target.pluginId,
      actionId: target.actionId,
      title: target.title,
      ...(target.icon ? { icon: target.icon } : {}),
      ...(target.iconSources ? { iconSources: { ...target.iconSources } } : {}),
      viewType: target.popoverView,
      width,
    };
    this.clearPopoverCloseTimer();
    this.popoverClosing = false;
    this.popover = 'extension-view';
    this.omnibox = null;
    this.activeAnnotationId = null;
    this.popoverAnchor = anchorBounds ? this.roundBounds(anchorBounds) : this.popoverAnchor;
    this.syncZOrderAndVisibility();
    this.getLiveWebContents(this.popoverView)?.focus();
    this.emitState();
  }

  clearObservedMedia(tabId?: string): void {
    const targetId = tabId?.trim() || this.activeTabId || '';
    if (targetId) {
      this.mediaObserver.clearTab(targetId);
    } else {
      this.mediaObserver.clearAll();
    }
    this.emitState();
  }

  revealSavedDownload(savePath: string): boolean {
    const raw = (savePath || '').trim();
    if (!raw) return false;
    const downloadsRoot = resolve(join(this.storageBaseRoot, this.partitionScope, 'downloads'));
    const candidate = resolve(raw);
    const rel = relative(downloadsRoot, candidate);
    if (!rel || rel === '..' || rel.startsWith('..' + sep)) {
      return false;
    }
    shell.showItemInFolder(candidate);
    return true;
  }

  createTab(url?: string, activate = true): BrowserTabSnapshot {
    const effectiveUrl = url === undefined ? this.vault.getSettings().homeUrl || undefined : url;
    const tab = this.createTabInternal(effectiveUrl, activate);
    return this.getState().tabs.find((item) => item.id === tab.id)!;
  }

  switchTab(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    if (!this.isViewAlive(tab.view)) {
      this.handleUnexpectedTabDestroyed(tab);
      return;
    }
    this.activeTabId = tabId;
    this.popover = null;
    this.popoverAnchor = null;
    this.omnibox = null;
    this.activeAnnotationId = null;
    const wc = this.getLiveWebContents(tab.view);
    if (tab.pendingLoadUrl && wc) {
      const targetUrl = tab.pendingLoadUrl;
      tab.pendingLoadUrl = undefined;
      tab.isLoading = true;
      void wc.loadURL(targetUrl).catch(() => undefined);
    }
    this.persistSessionTabsSoon();
    this.stopFindInPage();
    this.syncZOrderAndVisibility();
    void this.syncOverlayForTab(this.getActiveTab());
    this.emitState();
  }

  closeTab(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    if (tab.ephemeralBackground) {
      this.disposeEphemeralTab(tabId);
      return;
    }
    tab.closingByManager = true;
    this.clearBackgroundLease(tab);
    this.clearIdleDebuggerDetachTimer(tabId);
    this.detachTabFromHiddenRenderHost(tab);
    if (this.pendingGlowWaveTabId === tabId) {
      this.pendingGlowWaveTabId = null;
    }
    if (this.handoverWaiter?.tabId === tabId) {
      const waiter = this.handoverWaiter;
      this.handoverWaiter = null;
      this.handover = null;
      clearTimeout(waiter.timer);
      waiter.resolve({ resumed: false, reason: 'tab_closed', url: tab.url, title: tab.title });
      if (this.mode === 'waiting_user') {
        this.mode = this.agentActivity.runId ? 'agent_driving' : 'idle';
      }
      if (this.agentActivity.status === 'waiting_user') {
        this.agentActivity = {
          ...this.agentActivity,
          status: this.agentActivity.runId ? (this.agentActivity.paused ? 'paused' : 'running') : 'idle',
        };
      }
    } else if (this.handover?.tabId === tabId) {
      this.handover = null;
      if (this.mode === 'waiting_user') {
        this.mode = this.agentActivity.runId ? 'agent_driving' : 'idle';
      }
    }
    if (this.agentActivity.tabId === tabId) {
      this.agentActivity = { ...this.agentActivity, tabId: null };
    }
    this.activeTabOps.delete(tabId);
    this.popover = null;
    this.popoverAnchor = null;
    this.omnibox = null;
    this.activeAnnotationId = null;
    const win = this.getMainWindow();
    if (win && !win.isDestroyed() && win.contentView.children.includes(tab.view)) {
      win.contentView.removeChildView(tab.view);
    }
    const wc = this.getLiveWebContents(tab.view);
    if (wc) {
      wc.close();
    }
    this.tabs.delete(tabId);
    this.mediaObserver.clearTab(tabId);
    this.sessionDiagnostics.recordLifecycle({
      kind: 'tab_closed',
      tabId,
      url: tab.url,
      reason: 'closed_by_manager',
    });
    const idx = this.tabOrder.indexOf(tabId);
    this.tabOrder = this.tabOrder.filter((id) => id !== tabId);
    this.annotations = this.annotations.filter((ann) => ann.tabId !== tabId);
    if (this.activeTabId === tabId) {
      this.activeTabId = this.tabOrder[Math.max(0, idx - 1)] ?? this.tabOrder[0] ?? null;
    }
    if (this.tabOrder.length === 0) {
      this.persistSessionTabsNow();
      this.createTabInternal(undefined, true);
    } else {
      const nextActive = this.getActiveTab();
      const nextWc = nextActive ? this.getLiveWebContents(nextActive.view) : null;
      if (nextActive?.pendingLoadUrl && nextWc) {
        const targetUrl = nextActive.pendingLoadUrl;
        nextActive.pendingLoadUrl = undefined;
        nextActive.isLoading = true;
        void nextWc.loadURL(targetUrl).catch(() => undefined);
      }
      this.persistSessionTabsSoon();
      this.syncZOrderAndVisibility();
      this.emitState();
    }
  }

  async navigate(input: {
    tabId?: string;
    url: string;
    activate?: boolean;
    initiator?: 'agent' | 'playbook' | 'user_or_page';
  }): Promise<void> {
    const explicitTabId = typeof input.tabId === 'string' && input.tabId.trim() ? input.tabId.trim() : '';
    let tab: ManagedTab;
    if (explicitTabId) {
      const matched = this.tabs.get(explicitTabId);
      if (!matched || !this.isViewAlive(matched.view)) {
        if (matched) this.handleUnexpectedTabDestroyed(matched);
        throw new Error(
          `TARGET_TAB_CLOSED: 指定的浏览器标签页（${explicitTabId}）不存在或已关闭，已中止导航以防误操作当前标签页。`,
        );
      }
      tab = matched;
    } else {
      tab = this.getActiveTab() ?? this.ensureInitialTab();
      if (!this.isViewAlive(tab.view)) {
        this.handleUnexpectedTabDestroyed(tab);
        tab = this.ensureInitialTab();
      }
    }
    const targetUrl = normalizeNavigableUrl(input.url);
    tab.pendingLoadUrl = undefined;
    tab.pendingNavInitiator = input.initiator ?? (explicitTabId ? 'agent' : 'user_or_page');
    tab.url = targetUrl;
    tab.isBlank = targetUrl === 'about:blank';
    tab.isLoading = !tab.isBlank;
    tab.title = tab.isBlank ? '新标签页' : displayHostForUrl(targetUrl);
    const shouldActivate = input.activate !== false && !tab.ephemeralBackground;
    if (shouldActivate) {
      this.activeTabId = tab.id;
      this.popover = null;
      this.popoverAnchor = null;
      this.omnibox = null;
      this.activeAnnotationId = null;
      this.persistSessionTabsSoon();
      this.syncZOrderAndVisibility();
      this.emitState();
    } else if (!tab.ephemeralBackground) {
      this.persistSessionTabsSoon();
      this.emitState();
    }
    const wc = this.getLiveWebContents(tab.view);
    if (!tab.isBlank && wc) {
      const currentUrl = wc.getURL();
      const isNavAborted = (err: unknown): boolean => {
        const rec = err as { code?: string; errno?: number; message?: string } | null;
        return (
          rec?.code === 'ERR_ABORTED' ||
          rec?.errno === -3 ||
          /ERR_ABORTED|\(-3\)/i.test(err instanceof Error ? err.message : String(err ?? ''))
        );
      };
      try {
        if (currentUrl && currentUrl === targetUrl) {
          wc.reload();
        } else {
          let loadTimer: ReturnType<typeof setTimeout> | null = null;
          try {
            await Promise.race([
              wc.loadURL(targetUrl),
              new Promise<never>((_resolve, reject) => {
                loadTimer = setTimeout(() => {
                  if (!wc.isDestroyed()) {
                    try {
                      wc.stop();
                    } catch {
                      // Ignore stop error on destroyed webContents
                    }
                  }
                  reject(new Error(`页面加载超时（22s）：${displayHostForUrl(targetUrl)} 响应缓慢或无法直连。`));
                }, 22_000);
              }),
            ]);
          } finally {
            if (loadTimer) clearTimeout(loadTimer);
          }
        }
      } catch (err) {
        if (!isNavAborted(err) || wc.isDestroyed()) {
          throw err;
        }
      }
    }
  }

  navAction(action: 'back' | 'forward' | 'reload' | 'stop', tabId?: string): void {
    const tab = (tabId ? this.tabs.get(tabId) : this.getActiveTab()) ?? null;
    const wc = tab ? this.getLiveWebContents(tab.view) : null;
    if (!tab || !wc) return;
    if (this.popover === 'omnibox') {
      this.popover = null;
      this.popoverAnchor = null;
      this.omnibox = null;
      this.syncZOrderAndVisibility();
      this.emitState();
    }
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (action === 'reload' && !tab.isBlank) wc.reload();
    else if (action === 'stop') wc.stop();
  }

  setZoom(action: 'in' | 'out' | 'reset', tabId?: string): number {
    const tab = (tabId ? this.tabs.get(tabId) : this.getActiveTab()) ?? null;
    const wc = tab ? this.getLiveWebContents(tab.view) : null;
    if (!tab || !wc) return 1;
    const next =
      action === 'reset'
        ? 1
        : Math.max(0.5, Math.min(2.5, Number((tab.zoomFactor + (action === 'in' ? 0.1 : -0.1)).toFixed(2))));
    tab.zoomFactor = next;
    wc.setZoomFactor(next);
    this.emitState();
    return next;
  }

  setDevicePreset(preset: BrowserDevicePreset, tabId?: string): void {
    const tab = (tabId ? this.tabs.get(tabId) : this.getActiveTab()) ?? null;
    if (!tab) return;
    this.applyDevicePresetToTab(tab, preset);
    this.syncZOrderAndVisibility();
    this.emitState();
  }

  private computeTabViewBounds(preset: BrowserDevicePreset): BrowserOverlayBounds {
    if (preset === 'desktop' || this.pageBounds.width <= 10 || this.pageBounds.height <= 10) {
      return this.roundBounds(this.pageBounds);
    }
    const layout = computeDeviceViewportLayout(this.pageBounds.width, this.pageBounds.height, preset);
    return this.roundBounds({
      x: this.pageBounds.x + layout.x,
      y: this.pageBounds.y + layout.y,
      width: layout.width,
      height: layout.height,
    });
  }

  private syncDeviceEmulationScale(tab: ManagedTab): void {
    if (tab.devicePreset === 'desktop' || !this.isViewAlive(tab.view)) return;
    const layout = computeDeviceViewportLayout(
      this.pageBounds.width,
      this.pageBounds.height,
      tab.devicePreset,
    );
    if (tab.deviceEmulationActive && tab.lastEmulatedScale === layout.scale) return;
    this.applyDevicePresetToTab(tab, tab.devicePreset);
  }

  private applyDevicePresetToTab(tab: ManagedTab, preset: BrowserDevicePreset): void {
    tab.devicePreset = preset;
    const wc = this.getLiveWebContents(tab.view);
    if (!wc) return;
    const cfg = DEVICE_PRESETS[preset];
    if (!cfg) {
      if (tab.deviceEmulationActive || tab.backgroundViewportEmulated) {
        if (tab.deviceEmulationActive) {
          wc.disableDeviceEmulation();
        }
        if (tab.backgroundViewportEmulated) {
          void this.cdp.clearLogicalViewport(wc);
        }
        tab.deviceEmulationActive = false;
        tab.lastEmulatedScale = undefined;
        tab.backgroundViewportEmulated = false;
      }
    } else {
      tab.backgroundViewportEmulated = false;
      const layout = computeDeviceViewportLayout(this.pageBounds.width, this.pageBounds.height, preset);
      wc.enableDeviceEmulation({
        screenPosition: cfg.screenPosition,
        screenSize: cfg.screenSize,
        viewPosition: { x: 0, y: 0 },
        deviceScaleFactor: cfg.deviceScaleFactor,
        viewSize: cfg.viewSize,
        scale: layout.scale,
      });
      tab.deviceEmulationActive = true;
      tab.lastEmulatedScale = layout.scale;
    }
  }

  findInPageQuery(query: string, forward = true): void {
    const tab = this.getActiveTab();
    const wc = tab && !tab.isBlank ? this.getLiveWebContents(tab.view) : null;
    if (!wc) return;
    const clean = query.trim();
    const isSameQuery = this.findInPage.active && this.findInPage.query === clean;
    this.findInPage = {
      ...this.findInPage,
      active: true,
      query: clean,
      ...(isSameQuery ? {} : { matches: 0, activeMatchOrdinal: 0 }),
    };
    if (!clean) {
      wc.stopFindInPage('clearSelection');
      this.findInPage.matches = 0;
      this.findInPage.activeMatchOrdinal = 0;
    } else {
      // Electron's FindInPageOptions.findNext is inverted: `true` begins a new search session,
      // `false` advances to the next/previous match within the existing session.
      wc.findInPage(clean, { forward, findNext: !isSameQuery });
    }
    this.emitState();
  }

  stopFindInPage(): void {
    const tab = this.getActiveTab();
    const wc = tab ? this.getLiveWebContents(tab.view) : null;
    if (wc) {
      wc.stopFindInPage('clearSelection');
    }
    this.findInPage = { active: false, query: '', activeMatchOrdinal: 0, matches: 0 };
    this.emitState();
  }

  printPage(tabId?: string): void {
    const tab = (tabId ? this.tabs.get(tabId) : this.getActiveTab()) ?? null;
    const wc = tab && !tab.isBlank ? this.getLiveWebContents(tab.view) : null;
    if (!wc) return;
    wc.print({ silent: false, printBackground: true });
  }

  async captureScreenshotToDisk(tabId?: string): Promise<{ dataUrl: string; savedPath?: string }> {
    const tab = (tabId ? this.tabs.get(tabId) : this.getActiveTab()) ?? null;
    const wc = tab && !tab.isBlank ? this.getLiveWebContents(tab.view) : null;
    if (!wc) {
      throw new Error('当前没有可截取的网页。');
    }
    const img = await wc.capturePage();
    const pngBuffer = img.toPNG();
    try {
      await clipboard.write([
        new ClipboardItem({
          'image/png': new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' }),
        }),
      ]);
    } catch {
      // Clipboard write is best-effort; still persist file to disk.
    }
    const dir = join(app.getPath('downloads'), 'MotusAI-Seed-Screenshots');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `screenshot-${Date.now()}.png`);
    writeFileSync(file, pngBuffer);
    return {
      dataUrl: img.toDataURL(),
      savedPath: file,
    };
  }

  setComposerExpanded(expanded: boolean): void {
    this.composer.expanded = expanded;
    if (expanded) this.composer.visible = true;
    this.syncZOrderAndVisibility();
    if (expanded) {
      this.getLiveWebContents(this.composerView)?.focus();
    }
    this.emitState();
  }

  updateComposerOptions(patch: BrowserComposerOptionsPatch): void {
    if (patch.modelId !== undefined) {
      this.composer.modelId = patch.modelId.trim();
    }
    if (patch.thinkingLevel !== undefined) {
      this.composer.thinkingLevel = patch.thinkingLevel.trim();
    }
    if (patch.approvalMode !== undefined) {
      this.composer.approvalMode = patch.approvalMode;
    }
    this.emitState();
  }

  setComposerSession(sessionId: string, runId?: string | null): void {
    this.composer.activeSessionId = sessionId;
    if (runId !== undefined) this.composer.activeRunId = runId;
    this.emitState();
  }

  focusOverlay(target: 'page' | 'composer' | 'popover'): void {
    if (!this.hostVisible || this.modalOccluded || this.modalPanel) {
      return;
    }
    if (target === 'composer') {
      this.getLiveWebContents(this.composerView)?.focus();
    } else if (target === 'popover') {
      this.getLiveWebContents(this.popoverView)?.focus();
    } else if (target === 'page') {
      const tab = this.getActiveTab();
      if (tab && !tab.isBlank) {
        this.getLiveWebContents(tab.view)?.focus();
      }
    }
  }

  toggleAnnotationMode(active?: boolean): void {
    if (this.mode === 'agent_driving' || this.mode === 'waiting_user' || this.mode === 'recording') {
      return; // Strict mutual exclusion with agent driving / handover / recording.
    }
    const next = typeof active === 'boolean' ? active : this.mode !== 'annotating';
    this.mode = next ? 'annotating' : 'idle';
    if (next) {
      this.popover = null;
      this.popoverAnchor = null;
      this.omnibox = null;
      this.activeAnnotationId = null;
    } else if (this.popover === 'annotation-comment') {
      this.popover = null;
      this.popoverAnchor = null;
      this.activeAnnotationId = null;
    }
    void this.syncOverlayForTab(this.getActiveTab());
    this.syncZOrderAndVisibility();
    this.emitState();
  }

  // ---- "带我做一遍" Recording & YAML Playbook Engine ----

  private appendRecordedStep(step: BrowserPlaybookStep): void {
    this.recording = {
      ...this.recording,
      steps: [...this.recording.steps, step],
    };
  }

  private scheduleNavSnapshotCapture(tab: ManagedTab, stepId: string): void {
    this.pendingNavSnapshotStepId = stepId;
    if (this.pendingNavSnapshotTimer) {
      clearTimeout(this.pendingNavSnapshotTimer);
    }
    this.pendingNavSnapshotTimer = setTimeout(() => {
      this.pendingNavSnapshotTimer = null;
      if (this.pendingNavSnapshotStepId === stepId) {
        this.pendingNavSnapshotStepId = null;
        void this.captureRecordedStepSnapshot(tab, stepId);
      }
    }, 450);
  }

  private captureRecordedStepSnapshot(
    tab: ManagedTab,
    stepId: string,
    meta?: {
      rect?: BrowserPlaybookStepRect;
      viewport?: { width: number; height: number };
    },
  ): Promise<void> {
    const wc = tab && !tab.isBlank ? this.getLiveWebContents(tab.view) : null;
    if (!wc) return Promise.resolve();
    const task = (async () => {
      try {
        const img = await wc.capturePage();
        if (img.isEmpty()) return;
        const size = img.getSize();
        const target = size.width > 640 ? img.resize({ width: 640, quality: 'good' }) : img;
        const jpegBuf = target.toJPEG(74);
        const dataUrl = `data:image/jpeg;base64,${jpegBuf.toString('base64')}`;
        const stillValid =
          (stepId === '__start__' && this.recording.active) ||
          this.recording.steps.some((s) => s.id === stepId);
        if (!stillValid) return;
        const snapshot: BrowserPlaybookStepSnapshot = {
          step_id: stepId,
          data_url: dataUrl,
          ...(meta?.rect ? { rect: meta.rect } : {}),
          ...(meta?.viewport ? { viewport: meta.viewport } : {}),
          captured_at: new Date().toISOString(),
        };
        this.recording = {
          ...this.recording,
          snapshots: {
            ...this.recording.snapshots,
            [stepId]: snapshot,
          },
        };
        this.emitState();
      } catch {
        // Non-fatal: recording continues cleanly even if page screenshot fails transiently
      }
    })();
    this.inFlightSnapshotCaptures.add(task);
    void task.finally(() => {
      this.inFlightSnapshotCaptures.delete(task);
    });
    return task;
  }

  private handleRecordedOverlayAction(
    tab: ManagedTab,
    event: Extract<OverlayHostEvent, { type: 'recording.action' }>,
  ): void {
    if (!this.recording.active || this.recording.paused) return;
    this.recording.tabId = tab.id;

    if (event.isPassword) {
      const last = this.recording.steps[this.recording.steps.length - 1];
      if (last?.action !== 'handover_login') {
        const stepId = `r${++this.recordingStepSeq}`;
        this.appendRecordedStep({
          id: stepId,
          action: 'handover_login',
          intent: '遇到密码登录步骤，暂停等待人工登录或安全填充',
        });
        this.recording = {
          ...this.recording,
          snapshots: {
            ...this.recording.snapshots,
            [stepId]: {
              step_id: stepId,
              redacted_reason: 'password',
              captured_at: new Date().toISOString(),
            },
          },
        };
        this.emitState();
      }
      return;
    }

    const label = (event.name || event.text || '').trim().slice(0, 48);
    const locator = {
      ...(event.role ? { role: event.role } : {}),
      ...(event.name ? { name: event.name } : {}),
      ...(event.text && event.text !== event.name ? { text: event.text } : {}),
      ...(event.cssSelector ? { fallback_css: event.cssSelector } : {}),
    };
    const stepId = `r${++this.recordingStepSeq}`;

    const intent =
      event.action === 'click'
        ? label
          ? `点击「${label}」`
          : '点击页面元素'
        : event.action === 'fill'
          ? label
            ? `在「${label}」输入内容`
            : '填写输入框'
          : event.action === 'select'
            ? label
              ? `选择「${label}」下拉项`
              : '选择下拉选项'
            : `按下 ${event.key || 'Enter'} 键`;

    // Live-coalesce duplicate change+blur fills and focus-click->fill on the exact same input field
    // so the live PPT storyboard sidebar stays crisp without duplicate cards.
    const prevStep = this.recording.steps[this.recording.steps.length - 1];
    const sameField =
      Boolean(prevStep && event.cssSelector && prevStep.locator?.fallback_css === event.cssSelector);
    if (sameField && prevStep && (event.action === 'fill' || event.action === 'select')) {
      if (prevStep.action === event.action && prevStep.value === event.value) {
        return;
      }
      if (prevStep.action === event.action || (event.action === 'fill' && prevStep.action === 'click')) {
        const mergedStep: BrowserPlaybookStep = {
          id: prevStep.id,
          action: event.action,
          intent,
          locator,
          ...(event.value !== undefined ? { value: event.value } : {}),
        };
        this.recording = {
          ...this.recording,
          steps: [...this.recording.steps.slice(0, -1), mergedStep],
        };
        void this.syncOverlayForTab(tab);
        this.emitState();
        void this.captureRecordedStepSnapshot(tab, prevStep.id, {
          rect: event.rect,
          viewport: event.viewport,
        });
        return;
      }
    }

    this.appendRecordedStep({
      id: stepId,
      action: event.action,
      intent,
      locator,
      ...(event.value !== undefined ? { value: event.value } : {}),
      ...(event.key ? { key: event.key } : {}),
    });
    void this.syncOverlayForTab(tab);
    this.emitState();
    void this.captureRecordedStepSnapshot(tab, stepId, {
      rect: event.rect,
      viewport: event.viewport,
    });
  }

  startRecording(): BrowserRecordingState {
    if (this.mode === 'agent_driving' || this.mode === 'waiting_user') {
      throw new Error('小黑正在执行任务中，请先结束后再开始「带我做一遍」。');
    }
    const tab = this.getActiveTab();
    if (!tab || tab.isBlank) {
      throw new Error('请先打开目标网页，再点击「带我做一遍」。');
    }
    this.mode = 'recording';
    this.popover = null;
    this.popoverAnchor = null;
    this.omnibox = null;
    this.recordingStepSeq = 0;
    this.pendingNavSnapshotStepId = null;
    if (this.pendingNavSnapshotTimer) {
      clearTimeout(this.pendingNavSnapshotTimer);
      this.pendingNavSnapshotTimer = null;
    }
    // Hide bottom chat composer during recording; controls & storyboard live in the right sidebar
    this.composer.expanded = false;
    let origin = '';
    try {
      origin = new URL(tab.url).origin;
    } catch {
      origin = '';
    }
    this.recording = {
      active: true,
      paused: false,
      tabId: tab.id,
      startUrl: tab.url,
      siteOrigin: origin,
      steps: [],
      snapshots: {},
      draftPlaybook: null,
      draftYaml: '',
      startedAt: new Date().toISOString(),
    };
    this.syncZOrderAndVisibility();
    void this.syncOverlayForTab(tab);
    this.emitState();
    // Capture cover snapshot for step 1 ("打开 ...")
    void this.captureRecordedStepSnapshot(tab, '__start__');
    return {
      ...this.recording,
      steps: [...this.recording.steps],
      snapshots: { ...this.recording.snapshots },
    };
  }

  setRecordingPaused(paused: boolean): BrowserRecordingState {
    if (!this.recording.active) return { ...this.recording };
    this.recording = { ...this.recording, paused };
    void this.syncOverlayForTab(this.getActiveTab());
    this.emitState();
    return {
      ...this.recording,
      steps: [...this.recording.steps],
      snapshots: { ...this.recording.snapshots },
    };
  }

  removeRecordedStep(stepId: string): BrowserRecordingState {
    if (!this.recording.active) return { ...this.recording };
    const nextSteps = this.recording.steps.filter((s) => s.id !== stepId);
    const nextSnapshots = { ...this.recording.snapshots };
    delete nextSnapshots[stepId];
    if (this.pendingNavSnapshotStepId === stepId) {
      this.pendingNavSnapshotStepId = null;
    }
    this.recording = {
      ...this.recording,
      steps: nextSteps,
      snapshots: nextSnapshots,
    };
    void this.syncOverlayForTab(this.getActiveTab());
    this.emitState();
    return {
      ...this.recording,
      steps: [...this.recording.steps],
      snapshots: { ...this.recording.snapshots },
    };
  }

  async stopRecording(): Promise<BrowserRecordingState> {
    if (!this.recording.active) return { ...this.recording };
    if (this.pendingNavSnapshotTimer) {
      clearTimeout(this.pendingNavSnapshotTimer);
      this.pendingNavSnapshotTimer = null;
    }
    this.pendingNavSnapshotStepId = null;
    if (this.inFlightSnapshotCaptures.size > 0) {
      await Promise.race([
        Promise.allSettled(Array.from(this.inFlightSnapshotCaptures)),
        new Promise<void>((resolve) => setTimeout(resolve, 400)),
      ]);
    }
    if (!this.recording.active) return { ...this.recording };
    const tab = (this.recording.tabId ? this.tabs.get(this.recording.tabId) : null) ?? this.getActiveTab();
    const { playbook: draft, snapshots: distilledSnapshots } = distillRecordedPlaybookWithSnapshots({
      startUrl: this.recording.startUrl || tab?.url || '',
      pageTitle: tab?.title,
      rawSteps: this.recording.steps,
      rawSnapshots: this.recording.snapshots,
    });
    const draftYaml = serializePlaybookYaml(draft);
    if (!this.modalPanel && !this.modalOccluded) {
      await this.capturePlaceholderBeforeHide();
    }
    this.mode = 'idle';
    this.draftSource = 'recording';
    this.recording = {
      ...this.recording,
      active: false,
      paused: false,
      snapshots: distilledSnapshots,
      draftPlaybook: draft,
      draftYaml,
    };
    this.popover = null;
    this.popoverAnchor = null;
    this.omnibox = null;
    this.composer.visible = true;
    this.composer.expanded = false;
    this.modalPanel = 'save-playbook';
    this.syncZOrderAndVisibility();
    const mainWin = this.getMainWindow();
    if (mainWin && !mainWin.isDestroyed() && !mainWin.webContents.isDestroyed()) {
      mainWin.webContents.focus();
    }
    void this.syncOverlayForTab(tab);
    this.emitState();
    return {
      ...this.recording,
      steps: [...this.recording.steps],
      snapshots: { ...this.recording.snapshots },
    };
  }

  cancelRecording(): BrowserRecordingState {
    if (this.mode === 'recording') {
      this.mode = 'idle';
    }
    if (this.popover === 'recording') {
      this.popover = null;
      this.popoverAnchor = null;
    }
    if (this.modalPanel === 'save-playbook') {
      this.modalPanel = null;
      if (!this.modalOccluded) {
        this.pagePlaceholderDataUrl = null;
      }
    }
    this.resetRecordingState();
    this.composer.expanded = false;
    this.syncZOrderAndVisibility();
    void this.syncOverlayForTab(this.getActiveTab());
    this.emitState();
    return { ...this.recording };
  }

  listPlaybooks(): BrowserPlaybookSummary[] {
    return this.playbookStore.listSummaries();
  }

  getPlaybook(id: string): {
    playbook: BrowserPlaybook;
    yaml: string;
    snapshots: Record<string, BrowserPlaybookStepSnapshot>;
  } | null {
    return this.playbookStore.get(id);
  }

  async openPlaybookDraftForSave(input: {
    playbook?: BrowserPlaybook;
    yaml?: string;
  }): Promise<BrowserRecordingState> {
    if (this.recording.active) {
      throw new Error('当前正在录制剧本，请先结束录制后再保存探索草稿。');
    }
    const rawYaml = typeof input.yaml === 'string' && input.yaml.trim() ? input.yaml.trim() : '';
    const draft = rawYaml
      ? parsePlaybookYaml(rawYaml, input.playbook?.id || undefined)
      : input.playbook
        ? parsePlaybookYaml(serializePlaybookYaml(input.playbook), input.playbook.id)
        : (() => {
            throw new Error('缺少可保存的探索剧本草稿。');
          })();
    const draftYaml = serializePlaybookYaml(draft);
    if (!this.modalPanel && !this.modalOccluded) {
      await this.capturePlaceholderBeforeHide();
    }
    this.mode = 'idle';
    this.draftSource = 'exploration';
    this.recording = {
      active: false,
      paused: false,
      tabId: this.activeTabId,
      startUrl: draft.start_url,
      siteOrigin: draft.site_origin,
      steps: draft.steps,
      snapshots: {},
      draftPlaybook: draft,
      draftYaml,
      startedAt: draft.created_at,
    };
    this.popover = null;
    this.popoverAnchor = null;
    this.omnibox = null;
    this.composer.visible = true;
    this.modalPanel = 'save-playbook';
    this.syncZOrderAndVisibility();
    const mainWin = this.getMainWindow();
    if (mainWin && !mainWin.isDestroyed() && !mainWin.webContents.isDestroyed()) {
      mainWin.webContents.focus();
    }
    void this.syncOverlayForTab(this.getActiveTab());
    this.emitState();
    return {
      ...this.recording,
      steps: [...this.recording.steps],
      snapshots: { ...this.recording.snapshots },
    };
  }

  savePlaybook(input: {
    playbook?: BrowserPlaybook;
    yaml?: string;
    includeSnapshots?: boolean;
  }): { playbook: BrowserPlaybook; yaml: string } {
    const snapshotsToPersist =
      this.recording.draftPlaybook
        ? input.includeSnapshots === false
          ? null
          : this.recording.snapshots
        : input.includeSnapshots === false
          ? null
          : undefined;
    const saved =
      typeof input.yaml === 'string' && input.yaml.trim()
        ? this.playbookStore.saveYaml(input.yaml, input.playbook?.id, snapshotsToPersist)
        : input.playbook
          ? this.playbookStore.save(input.playbook, snapshotsToPersist)
          : (() => {
              throw new Error('缺少要保存的剧本内容。');
            })();
    if (this.recording.draftPlaybook) {
      if (this.popover === 'recording') {
        this.popover = null;
        this.popoverAnchor = null;
      }
      if (this.modalPanel === 'save-playbook') {
        this.modalPanel = null;
        if (!this.modalOccluded) {
          this.pagePlaceholderDataUrl = null;
        }
      }
      const shouldCollapseComposer = this.draftSource !== 'exploration';
      this.resetRecordingState();
      this.draftSource = 'recording';
      if (shouldCollapseComposer) {
        this.composer.expanded = false;
      }
    }
    this.syncZOrderAndVisibility();
    this.emitState();
    return saved;
  }

  clearPlaybookSnapshots(id: string): boolean {
    const ok = this.playbookStore.clearSnapshots(id);
    if (ok) {
      this.emitState();
    }
    return ok;
  }

  deletePlaybook(id: string): boolean {
    const ok = this.playbookStore.delete(id);
    if (ok) {
      if (this.pendingPlaybookHealUpdate?.playbook_id === id) {
        this.pendingPlaybookHealUpdate = null;
      }
      this.emitState();
    }
    return ok;
  }

  proposePlaybookHealUpdate(input: {
    playbookId: string;
    changes: Array<{
      step_id: string;
      intent?: string;
      reason?: string;
      updated_locator: BrowserPlaybookLocator;
    }>;
  }): BrowserPlaybookHealProposal | null {
    const loaded = this.playbookStore.get(input.playbookId);
    if (!loaded) return null;
    const validChanges: BrowserPlaybookHealStepChange[] = [];
    for (const change of input.changes) {
      const step = loaded.playbook.steps.find((s) => s.id === change.step_id);
      if (!step || !change.updated_locator) continue;
      const loc = change.updated_locator;
      if (!loc.role && !loc.name && !loc.text && !loc.fallback_css) continue;
      const prev = step.locator;
      const same =
        (prev?.role || '') === (loc.role || '') &&
        (prev?.name || '') === (loc.name || '') &&
        (prev?.fallback_css || '') === (loc.fallback_css || '');
      if (same) continue;
      validChanges.push({
        step_id: step.id,
        intent: change.intent || step.intent,
        reason: change.reason || '页面元素定位发生变化',
        ...(prev ? { previous_locator: prev } : {}),
        updated_locator: {
          ...(loc.role ? { role: loc.role } : {}),
          ...(loc.name ? { name: loc.name } : {}),
          ...(loc.text ? { text: loc.text } : {}),
          ...(loc.fallback_css ? { fallback_css: loc.fallback_css } : {}),
        },
      });
    }
    if (validChanges.length === 0) return null;
    const proposal: BrowserPlaybookHealProposal = {
      id: `pb_heal_${randomUUID().slice(0, 8)}`,
      playbook_id: loaded.playbook.id,
      playbook_name: loaded.playbook.name,
      changes: validChanges,
      created_at: new Date().toISOString(),
    };
    this.pendingPlaybookHealUpdate = proposal;
    this.emitState();
    return proposal;
  }

  applyPlaybookHealUpdate(proposalId?: string): { playbook: BrowserPlaybook; yaml: string } | null {
    const proposal = this.pendingPlaybookHealUpdate;
    if (!proposal) return null;
    if (proposalId && proposal.id !== proposalId) return null;
    const saved = this.playbookStore.applyLocatorUpdates(
      proposal.playbook_id,
      proposal.changes.map((c) => ({ step_id: c.step_id, updated_locator: c.updated_locator })),
    );
    this.pendingPlaybookHealUpdate = null;
    this.emitState();
    return saved;
  }

  dismissPlaybookHealUpdate(): void {
    if (!this.pendingPlaybookHealUpdate) return;
    this.pendingPlaybookHealUpdate = null;
    this.emitState();
  }

  async extractStructuredDataFromTab(input: {
    tabId?: string;
    selector?: string;
    mode: 'auto' | 'table' | 'list' | 'text';
  }): Promise<unknown> {
    const tab = this.resolveTargetTab(input.tabId);
    const wc = !tab.isBlank ? this.getLiveWebContents(tab.view) : null;
    if (!wc) return null;
    const expr = `(() => {
      const collectDocs = (rootDoc) => {
        const docs = [];
        const seen = new Set();
        const visit = (doc) => {
          if (!doc || seen.has(doc)) return;
          seen.add(doc);
          docs.push(doc);
          let frames = [];
          try { frames = Array.from(doc.querySelectorAll('iframe, frame')); } catch { return; }
          for (const fr of frames) {
            try {
              const childDoc = fr.contentDocument;
              if (childDoc && childDoc.body) visit(childDoc);
            } catch {
              // Cross-origin iframe: skip safely
            }
          }
        };
        visit(rootDoc);
        return docs;
      };
      const allDocs = collectDocs(document);
      const selector = ${JSON.stringify(input.selector?.trim() || '')};
      let roots = [];
      if (selector) {
        for (const doc of allDocs) {
          try {
            const matched = doc.querySelector(selector);
            if (matched) { roots = [matched]; break; }
          } catch {}
        }
      }
      if (roots.length === 0) {
        roots = allDocs.map((doc) => doc.body).filter(Boolean);
      }
      if (roots.length === 0) return null;
      const mode = ${JSON.stringify(input.mode)};
      const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
      const findCompanionHeaderCells = (table) => {
        const container = table.closest('.ant-table-container, .ant-table, .el-table, .n-data-table, [class*="table-wrap"], [class*="table-container"]');
        if (!container) return null;
        const headerTables = Array.from(container.querySelectorAll('table')).filter((t) => t !== table);
        for (const ht of headerTables) {
          const thRows = Array.from(ht.querySelectorAll('thead tr, tr'));
          for (let i = thRows.length - 1; i >= 0; i--) {
            const ths = Array.from(thRows[i].querySelectorAll('th, [role="columnheader"]'));
            if (ths.length >= 2) {
              return ths.map((c, idx) => clean(c.innerText || c.textContent) || ('列' + (idx + 1)));
            }
          }
        }
        return null;
      };
      const parseTable = (table) => {
        const theadRows = Array.from(table.querySelectorAll(':scope > thead > tr, thead tr'));
        const tbodyRows = Array.from(table.querySelectorAll(':scope > tbody > tr, tbody tr')).filter(
          (tr) => !tr.classList.contains('ant-table-measure-row') && !tr.getAttribute('aria-hidden'),
        );
        let headerCells = [];
        let bodyRowEls = [];
        if (theadRows.length > 0 && tbodyRows.length > 0) {
          const lastHeadRow = theadRows[theadRows.length - 1];
          headerCells = Array.from(lastHeadRow.querySelectorAll('th, td, [role="columnheader"], [role="gridcell"]'))
            .map((c, i) => clean(c.innerText || c.textContent) || ('列' + (i + 1)));
          bodyRowEls = tbodyRows;
        } else if (theadRows.length === 0 && tbodyRows.length > 0) {
          const companion = findCompanionHeaderCells(table);
          if (companion && companion.length > 0) {
            headerCells = companion;
            bodyRowEls = tbodyRows;
          } else {
            if (tbodyRows.length < 2) return null;
            headerCells = Array.from(tbodyRows[0].querySelectorAll('th, td, [role="columnheader"], [role="gridcell"]'))
              .map((c, i) => clean(c.innerText || c.textContent) || ('列' + (i + 1)));
            bodyRowEls = tbodyRows.slice(1);
          }
        } else {
          const rowsEl = Array.from(table.querySelectorAll('tr, [role="row"]')).filter(
            (tr) => !tr.classList.contains('ant-table-measure-row') && !tr.getAttribute('aria-hidden'),
          );
          if (rowsEl.length < 2) return null;
          headerCells = Array.from(rowsEl[0].querySelectorAll('th, td, [role="columnheader"], [role="gridcell"]'))
            .map((c, i) => clean(c.innerText || c.textContent) || ('列' + (i + 1)));
          bodyRowEls = rowsEl.slice(1);
        }
        const dataRows = [];
        for (let r = 0; r < Math.min(bodyRowEls.length, 200); r++) {
          const cells = Array.from(bodyRowEls[r].querySelectorAll('td, th, [role="gridcell"]')).map((c) => clean(c.innerText || c.textContent));
          if (cells.length === 0 || cells.every((v) => !v)) continue;
          const obj = {};
          const width = Math.max(headerCells.length, cells.length);
          for (let c = 0; c < width; c++) {
            obj[headerCells[c] || ('列' + (c + 1))] = cells[c] ?? '';
          }
          dataRows.push(obj);
        }
        if (dataRows.length === 0) return null;
        const caption = clean(
          table.getAttribute('aria-label') ||
          (table.querySelector('caption') ? table.querySelector('caption').textContent : ''),
        );
        return { ...(caption ? { title: caption } : {}), columns: headerCells, row_count: dataRows.length, rows: dataRows };
      };
      const collectTables = () => {
        const found = [];
        for (const root of roots) {
          const nodes = [];
          if (root.matches && root.matches('table, [role="grid"]')) nodes.push(root);
          nodes.push(...Array.from(root.querySelectorAll('table, [role="grid"]')));
          for (const t of nodes) {
            const parsed = parseTable(t);
            if (parsed) found.push(parsed);
          }
        }
        return found.sort((a, b) => b.row_count - a.row_count);
      };
      const combinedText = (limit) =>
        roots
          .map((root) => clean(root.innerText || root.textContent))
          .filter(Boolean)
          .join('\\n')
          .slice(0, limit);
      if (mode === 'auto') {
        const allTables = collectTables().slice(0, 3);
        const text = combinedText(6000);
        if (allTables.length > 0) {
          return { primary_table: allTables[0], tables: allTables, ...(text ? { text } : {}) };
        }
        return text ? { text } : null;
      }
      if (mode === 'table') {
        const allTables = collectTables();
        if (allTables.length > 0) return allTables[0];
      }
      if (mode === 'list') {
        const items = [];
        for (const root of roots) {
          for (const el of Array.from(root.querySelectorAll('li, [role="listitem"]'))) {
            const t = clean(el.innerText || el.textContent);
            if (t) items.push(t);
            if (items.length >= 120) break;
          }
          if (items.length >= 120) break;
        }
        if (items.length > 0) return { item_count: items.length, items };
      }
      return { text: combinedText(12000) };
    })()`;
    const primary = await this.cdp.evaluateJson<unknown>(wc, expr);
    if (!this.cdp.hasCrossOriginChildFrames(wc)) {
      return primary;
    }
    // Cross-origin / OOPIF iframe penetration: run the same structured extractor inside cross-origin frames and merge
    const crossResults = await this.cdp.evaluateInCrossOriginFrames<unknown>(wc, expr);
    const allResults = [primary, ...crossResults.map((r) => r.value)].filter(
      (item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'),
    );
    if (allResults.length === 0) return primary;
    if (input.mode === 'table') {
      const tables = allResults
        .filter((r) => Array.isArray(r.rows) && r.rows.length > 0)
        .sort((a, b) => Number(b.row_count ?? 0) - Number(a.row_count ?? 0));
      if (tables.length > 0) return tables[0];
    }
    if (input.mode === 'auto') {
      const mergedTables: Array<Record<string, unknown>> = [];
      const texts: string[] = [];
      for (const r of allResults) {
        if (Array.isArray(r.tables)) {
          for (const t of r.tables) {
            if (t && typeof t === 'object') mergedTables.push(t as Record<string, unknown>);
          }
        } else if (Array.isArray(r.rows) && r.rows.length > 0) {
          mergedTables.push(r);
        }
        if (typeof r.text === 'string' && r.text.trim()) texts.push(r.text.trim());
      }
      mergedTables.sort((a, b) => Number(b.row_count ?? 0) - Number(a.row_count ?? 0));
      const topTables = mergedTables.slice(0, 3);
      const joinedText = texts.join('\n').slice(0, 6000);
      if (topTables.length > 0) {
        return { primary_table: topTables[0], tables: topTables, ...(joinedText ? { text: joinedText } : {}) };
      }
      return joinedText ? { text: joinedText } : primary;
    }
    if (input.mode === 'list') {
      const items: string[] = [];
      for (const r of allResults) {
        if (Array.isArray(r.items)) {
          for (const it of r.items) {
            if (typeof it === 'string' && it.trim()) items.push(it.trim());
            if (items.length >= 120) break;
          }
        }
        if (items.length >= 120) break;
      }
      if (items.length > 0) return { item_count: items.length, items };
    }
    const mergedText = allResults
      .map((r) => (typeof r.text === 'string' ? r.text.trim() : ''))
      .filter(Boolean)
      .join('\n')
      .slice(0, 12000);
    return mergedText ? { text: mergedText } : primary;
  }

  async runPlaybook(input: {
    playbookId?: string;
    yaml?: string;
    playbook?: BrowserPlaybook;
    params?: Record<string, unknown>;
    tabId?: string;
    callerPluginId?: string;
    silentBackground?: boolean;
    onLoginRequired?: 'handover' | 'fail';
    keepTabOpen?: boolean;
    tabTtlMs?: number;
    healStep?: PlaybookExecutionDriver['healStep'];
  }): Promise<BrowserPlaybookRunResult> {
    let playbook: BrowserPlaybook;
    let isPersistedLocal = false;
    if (typeof input.yaml === 'string' && input.yaml.trim()) {
      playbook = parsePlaybookYaml(input.yaml, input.playbookId || undefined);
    } else if (input.playbook) {
      playbook = parsePlaybookYaml(serializePlaybookYaml(input.playbook), input.playbook.id);
    } else if (typeof input.playbookId === 'string' && input.playbookId.trim()) {
      const loaded = this.playbookStore.get(input.playbookId.trim());
      if (!loaded) {
        throw new Error(`找不到 ID 为「${input.playbookId}」的代劳剧本。`);
      }
      playbook = loaded.playbook;
      isPersistedLocal = true;
    } else {
      throw new Error('run_playbook 需要提供 playbook_id 或 yaml 剧本内容。');
    }

    const silentBackground = input.silentBackground === true;
    const keepTabOpen = input.keepTabOpen === true;
    const isExternalPluginCaller =
      Boolean(input.callerPluginId) &&
      input.callerPluginId !== 'builtin.browser' &&
      input.callerPluginId !== 'builtin.workbench' &&
      input.callerPluginId !== 'builtin.agent';

    const runId = `pb_run_${randomUUID().slice(0, 8)}`;
    this.activeCapabilityOps += 1;
    let ephemeralTabId: string | undefined;
    let keepLeasedTab = false;
    if (silentBackground && !input.tabId) {
      const bgTab = this.createTabInternal(undefined, false, {
        skipPersist: true,
        ephemeralBackground: true,
      });
      ephemeralTabId = bgTab.id;
      this.ensureTabReadyForAutomation(bgTab, { requireActiveCompositor: true });
      this.syncBackgroundThrottling();
    } else if (!silentBackground) {
      this.setAgentRunState({
        runId,
        tabId: input.tabId || this.activeTabId || null,
        stepCount: 0,
        stepLabel: isExternalPluginCaller
          ? `插件驱动代劳剧本「${playbook.name}」`
          : `准备运行剧本「${playbook.name}」`,
        paused: false,
        status: 'running',
      });
    } else {
      this.syncBackgroundThrottling();
    }

    const effectiveTabId = input.tabId || ephemeralTabId;
    const lockedTabId = effectiveTabId || this.activeTabId || undefined;
    if (lockedTabId) {
      const prev = this.activeTabOps.get(lockedTabId) ?? 0;
      this.activeTabOps.set(lockedTabId, prev + 1);
      if (prev === 0 && lockedTabId === this.activeTabId) {
        this.syncZOrderAndVisibility();
        void this.syncOverlayForTab(this.tabs.get(lockedTabId) ?? null);
        this.emitState();
      }
    }

    try {
      const driver: PlaybookExecutionDriver = {
        invokeBrowserTool: async (method, args) => {
          if (this.cancelledPlaybookRunIds.has(runId)) {
            throw new Error('PLAYBOOK_CANCELLED: 代劳剧本已由用户停止。');
          }
          const res = await this.handleCapabilityInvokeInner(method, args, input.callerPluginId);
          if (this.cancelledPlaybookRunIds.has(runId)) {
            throw new Error('PLAYBOOK_CANCELLED: 代劳剧本已由用户停止。');
          }
          return res;
        },
        extractStructuredData: (req) => this.extractStructuredDataFromTab(req),
        listCompletedDownloadsSince: (sinceMs, filter) => {
          const targetTabId = filter?.tabId?.trim() || effectiveTabId || '';
          const matched: BrowserPlaybookRunDownload[] = [];
          for (const d of this.downloads) {
            if (d.state !== 'completed' || this.claimedPlaybookDownloadIds.has(d.id)) continue;
            const ts = Date.parse(d.completedAt || d.startedAt);
            if (!Number.isFinite(ts) || ts < sinceMs) continue;
            // Strict tab attribution: when a target tabId is known, NEVER pick up downloads from another tab.
            if (targetTabId && d.tabId && d.tabId !== targetTabId) continue;
            if (targetTabId && !d.tabId && this.tabs.size > 1) continue;
            this.claimedPlaybookDownloadIds.add(d.id);
            if (this.claimedPlaybookDownloadIds.size > 500) {
              const oldest = this.claimedPlaybookDownloadIds.values().next().value;
              if (oldest) this.claimedPlaybookDownloadIds.delete(oldest);
            }
            matched.push({
              filename: d.filename,
              save_path: d.savePath,
              mime_type: d.mimeType,
              url: d.url,
              ...(d.tabId ? { tab_id: d.tabId } : {}),
            });
          }
          return matched;
        },
        ...(!silentBackground
          ? {
              onProgress: ({ stepIndex, stepLabel }: { stepIndex: number; stepLabel: string }) => {
                this.setAgentRunState({ stepCount: stepIndex, stepLabel });
              },
            }
          : {}),
        ...(input.healStep ? { healStep: input.healStep } : {}),
      };
      const result = await runBrowserPlaybook(playbook, input.params, driver, {
        ...(effectiveTabId ? { tabId: effectiveTabId } : {}),
        ...(silentBackground ? { silentBackground: true } : {}),
        ...(input.onLoginRequired ? { onLoginRequired: input.onLoginRequired } : {}),
      });
      if (ephemeralTabId && keepTabOpen && this.tabs.has(ephemeralTabId)) {
        const leasedTab = this.tabs.get(ephemeralTabId);
        if (leasedTab) {
          keepLeasedTab = true;
          this.setBackgroundLease(leasedTab, input.tabTtlMs ?? DEFAULT_BACKGROUND_TAB_LEASE_MS);
        }
      }
      if (result.ok && isPersistedLocal) {
        this.playbookStore.recordRun(playbook.id);
        const locatorFixes = result.healed_steps
          .filter((h): h is typeof h & { updated_locator: BrowserPlaybookLocator } => Boolean(h.updated_locator))
          .map((h) => ({
            step_id: h.step_id,
            intent: h.intent,
            reason: h.reason,
            updated_locator: h.updated_locator,
          }));
        if (locatorFixes.length > 0) {
          this.proposePlaybookHealUpdate({ playbookId: playbook.id, changes: locatorFixes });
        } else {
          this.emitState();
        }
      }
      const returnedTabId = result.tab_id || (keepLeasedTab || input.tabId ? effectiveTabId : undefined);
      return {
        ...result,
        ...(returnedTabId ? { tab_id: returnedTabId } : {}),
      };
    } finally {
      this.cancelledPlaybookRunIds.delete(runId);
      if (lockedTabId) {
        const cur = (this.activeTabOps.get(lockedTabId) ?? 1) - 1;
        if (cur <= 0) this.activeTabOps.delete(lockedTabId);
        else this.activeTabOps.set(lockedTabId, cur);
      }
      if (ephemeralTabId && !keepLeasedTab) {
        this.disposeEphemeralTab(ephemeralTabId);
      }
      this.activeCapabilityOps = Math.max(0, this.activeCapabilityOps - 1);
      if (!silentBackground && this.agentActivity.runId === runId) {
        this.setAgentRunState({
          runId: null,
          tabId: null,
          stepLabel: '',
          paused: false,
          status: 'idle',
        });
      } else {
        this.syncBackgroundThrottling();
        this.syncZOrderAndVisibility();
        void this.syncOverlayForTab(this.getActiveTab());
        this.emitState();
      }
      if (this.activeCapabilityOps === 0) {
        this.scheduleHiddenRenderIdleRelease();
      }
    }
  }

  setAnnotationsHidden(hidden: boolean): void {
    this.annotationsHidden = hidden;
    void this.syncOverlayForTab(this.getActiveTab());
    this.emitState();
  }

  removeAnnotation(annotationId: string): void {
    this.annotations = this.annotations
      .filter((item) => item.id !== annotationId)
      .map((item, idx) => ({ ...item, index: idx + 1 }));
    if (this.activeAnnotationId === annotationId) {
      this.activeAnnotationId = null;
      if (this.popover === 'annotation-comment') {
        this.popover = null;
        this.popoverAnchor = null;
      }
    }
    if (this.annotations.length === 0 && this.popover === 'annotations-preview') {
      this.popover = null;
      this.popoverAnchor = null;
    }
    void this.syncOverlayForTab(this.getActiveTab());
    this.syncZOrderAndVisibility();
    this.emitState();
  }

  updateAnnotationComment(annotationId: string, comment: string): void {
    const target = this.annotations.find((item) => item.id === annotationId);
    if (!target) return;
    target.comment = comment;
    void this.syncOverlayForTab(this.getActiveTab());
    this.emitState();
  }

  async focusAnnotation(annotationId: string | null): Promise<void> {
    if (!annotationId) {
      if (this.activeAnnotationId !== null || this.popover === 'annotation-comment') {
        this.activeAnnotationId = null;
        if (this.popover === 'annotation-comment') {
          this.popover = null;
          this.popoverAnchor = null;
        }
        this.syncZOrderAndVisibility();
        void this.syncOverlayForTab(this.getActiveTab());
        this.emitState();
      }
      return;
    }
    const target = this.annotations.find((item) => item.id === annotationId);
    if (!target) return;
    if (target.tabId !== this.activeTabId && this.tabs.has(target.tabId)) {
      this.switchTab(target.tabId);
    }
    const tab = this.getActiveTab();
    const tabWc = tab && !tab.isBlank ? this.getLiveWebContents(tab.view) : null;
    if (tab && tabWc) {
      const focused = await this.overlay.focusSelection(tabWc, target.id, (ev) =>
        this.handleOverlayEvent(tab, ev),
      );
      if (focused?.rect) target.rect = { ...focused.rect };
      if (focused?.anchor) target.anchor = { ...focused.anchor };
    }
    this.openAnnotationCommentPopover(target);
  }

  clearAnnotations(): void {
    this.annotations = [];
    this.activeAnnotationId = null;
    if (this.popover === 'annotation-comment' || this.popover === 'annotations-preview') {
      this.popover = null;
      this.popoverAnchor = null;
    }
    void this.syncOverlayForTab(this.getActiveTab());
    this.syncZOrderAndVisibility();
    this.emitState();
  }

  consumeAnnotationsForSubmit(): BrowserElementAnnotation[] {
    const items = [...this.annotations];
    this.annotations = [];
    this.activeAnnotationId = null;
    if (this.popover === 'annotation-comment' || this.popover === 'annotations-preview') {
      this.popover = null;
      this.popoverAnchor = null;
    }
    if (this.mode === 'annotating') this.mode = 'idle';
    void this.syncOverlayForTab(this.getActiveTab());
    this.syncZOrderAndVisibility();
    this.emitState();
    return items;
  }

  sendAnnotationsToComposer(): void {
    this.mode = 'idle';
    this.composer.visible = true;
    void this.syncOverlayForTab(this.getActiveTab());
    this.syncZOrderAndVisibility();
    this.focusOverlay('composer');
    this.emitState();
  }

  setAgentRunState(patch: Partial<BrowserAgentActivityState>): void {
    const prevMode = this.mode;
    const prevRunId = this.agentActivity.runId;
    if (patch.runId && patch.runId !== prevRunId && this.handover) {
      this.resumeHandover('superseded');
    }
    this.agentActivity = { ...this.agentActivity, ...patch };
    if (this.agentActivity.status === 'running' || this.agentActivity.status === 'paused') {
      this.mode = this.handover ? 'waiting_user' : 'agent_driving';
      if (!this.agentActivity.tabId && this.activeTabId) {
        this.agentActivity = { ...this.agentActivity, tabId: this.activeTabId };
      }
      this.composer.visible = true;
    } else if (this.agentActivity.status === 'waiting_user') {
      this.mode = 'waiting_user';
      this.composer.visible = true;
    } else if (this.mode === 'agent_driving' || this.mode === 'waiting_user') {
      this.mode = 'idle';
      this.agentActivity = { ...this.agentActivity, tabId: null, cursor: null };
    }
    // Trigger one clean Lumno edge swell-in wave whenever a new agent run takes control
    if (
      this.mode === 'agent_driving' &&
      (prevMode !== 'agent_driving' || (patch.runId && patch.runId !== prevRunId))
    ) {
      this.triggerGlowWaveForActiveTab();
    }
    if (!this.agentActivity.paused) {
      const waiters = this.pauseWaiters.splice(0);
      for (const resume of waiters) resume();
    }
    this.syncBackgroundThrottling();
    this.syncZOrderAndVisibility();
    void this.syncOverlayForTab(this.getActiveTab());
    this.emitState();
  }

  private syncBackgroundThrottling(): void {
    const keepAllAwake = this.activeCapabilityOps > 0 || this.agentActivity.status === 'running';
    const activeTab = this.getActiveTab();
    const foregroundVisible =
      this.hostVisible && !this.modalOccluded && !this.modalPanel && Boolean(activeTab) && !activeTab!.isBlank;
    for (const tab of this.tabs.values()) {
      const wc = this.getLiveWebContents(tab.view);
      if (!wc) continue;
      if (typeof wc.setBackgroundThrottling !== 'function') continue;
      const shouldThrottle = !(keepAllAwake || (foregroundVisible && tab.id === activeTab?.id));
      if (this.appliedBgThrottling.get(wc) === shouldThrottle) continue;
      wc.setBackgroundThrottling(shouldThrottle);
      this.appliedBgThrottling.set(wc, shouldThrottle);
    }
  }

  private openOrReuseRecentTab(rawUrl: string, activate = true): ManagedTab {
    const normalized = normalizeNavigableUrl(rawUrl);
    const now = Date.now();
    for (const existing of this.tabs.values()) {
      if (this.isViewAlive(existing.view) && existing.url === normalized && now - existing.createdAt <= DUPLICATE_TAB_WINDOW_MS) {
        if (activate) {
          this.switchTab(existing.id);
        }
        return existing;
      }
    }
    return this.createTabInternal(normalized, activate);
  }

  /**
   * Ensures a tab has a valid non-zero logical viewport and an active compositor host
   * even when running invisibly in the background (e.g. triggered from Home or Workbench
   * before the user has ever opened the Delegate page, or after switching away from Delegate).
   */
  private ensureTabReadyForAutomation(
    tab: ManagedTab,
    options?: { requireActiveCompositor?: boolean },
  ): boolean {
    const wc = this.getLiveWebContents(tab.view);
    if (!wc) return false;
    const effectiveBounds =
      this.pageBounds.width > 10 && this.pageBounds.height > 10
        ? this.roundBounds(this.pageBounds)
        : BACKGROUND_FALLBACK_BOUNDS;
    const isHidden =
      !this.hostVisible ||
      tab.id !== this.activeTabId ||
      this.modalOccluded ||
      Boolean(this.modalPanel) ||
      tab.isBlank ||
      Boolean(tab.ephemeralBackground);
    let newlyHostedInHiddenWindow = false;

    if (isHidden && (options?.requireActiveCompositor || tab.ephemeralBackground)) {
      this.clearHiddenRenderReleaseTimer();
      newlyHostedInHiddenWindow = this.attachTabToHiddenRenderHost(tab, effectiveBounds);
      if (!tab.hostedInHiddenRenderWindow) {
        // Graceful fallback (e.g. headless unit-test mocks without BrowserWindow constructor)
        const win = this.getMainWindow();
        if (win && !win.isDestroyed()) {
          if (!win.contentView.children.includes(tab.view)) {
            win.contentView.addChildView(tab.view, 0);
            this.appliedViewVisible.delete(tab.view);
          }
          this.applyViewBounds(tab.view, effectiveBounds);
          this.applyViewVisible(tab.view, false);
        }
      }
    } else {
      const win = this.getMainWindow();
      if (win && !win.isDestroyed()) {
        if (!isHidden && tab.hostedInHiddenRenderWindow) {
          this.detachTabFromHiddenRenderHost(tab);
        }
        if (!tab.hostedInHiddenRenderWindow) {
          if (!win.contentView.children.includes(tab.view)) {
            win.contentView.addChildView(tab.view, 0);
            this.appliedViewVisible.delete(tab.view);
          }
          this.applyViewBounds(tab.view, effectiveBounds);
          if (isHidden) {
            this.applyViewVisible(tab.view, false);
          }
        }
      }
    }

    if (tab.pendingLoadUrl) {
      const targetUrl = tab.pendingLoadUrl;
      tab.pendingLoadUrl = undefined;
      tab.isLoading = true;
      void wc.loadURL(targetUrl).catch(() => undefined);
    }
    if (typeof wc.setBackgroundThrottling === 'function') {
      wc.setBackgroundThrottling(false);
      this.appliedBgThrottling.set(wc, false);
    }
    return newlyHostedInHiddenWindow;
  }

  setAgentPaused(paused: boolean): void {
    this.agentActivity = {
      ...this.agentActivity,
      paused,
      status: paused ? 'paused' : this.agentActivity.runId ? 'running' : 'idle',
    };
    if (!paused) {
      const waiters = this.pauseWaiters.splice(0);
      for (const resume of waiters) resume();
    }
    this.syncBackgroundThrottling();
    this.syncZOrderAndVisibility();
    void this.syncOverlayForTab(this.getActiveTab());
    if (paused && this.hostVisible) {
      // Hand keyboard/mouse focus directly back to the active webpage when the user clicks "Take over".
      const activeWc = this.getLiveWebContents(this.getActiveTab()?.view);
      if (activeWc) activeWc.focus();
    }
    this.emitState();
  }

  cancelPlaybookRun(runId: string): boolean {
    const cleanId = runId.trim();
    if (!cleanId) return false;
    this.cancelledPlaybookRunIds.add(cleanId);
    if (this.handoverWaiter) {
      this.resumeHandover('cancelled');
    }
    if (this.agentActivity.runId === cleanId) {
      this.agentActivity = {
        runId: null,
        tabId: null,
        stepLabel: '',
        stepCount: 0,
        paused: false,
        status: 'idle',
        cursor: null,
      };
      if (this.mode === 'agent_driving' || this.mode === 'waiting_user') {
        this.mode = 'idle';
      }
    }
    const waiters = this.pauseWaiters.splice(0);
    for (const resume of waiters) resume();
    this.syncBackgroundThrottling();
    this.syncZOrderAndVisibility();
    void this.syncOverlayForTab(this.getActiveTab());
    this.emitState();
    return true;
  }

  resumeHandover(reason = 'user_confirmed'): void {
    const waiter = this.handoverWaiter;
    this.handoverWaiter = null;
    this.handover = null;
    if (this.mode === 'waiting_user') {
      this.mode = this.agentActivity.runId ? 'agent_driving' : 'idle';
    }
    if (this.agentActivity.status === 'waiting_user') {
      this.agentActivity = {
        ...this.agentActivity,
        status: this.agentActivity.runId ? (this.agentActivity.paused ? 'paused' : 'running') : 'idle',
      };
    }
    if (waiter) {
      clearTimeout(waiter.timer);
      const tab = this.tabs.get(waiter.tabId) ?? this.getActiveTab();
      waiter.resolve({
        resumed: true,
        reason,
        url: tab?.url ?? '',
        title: tab?.title ?? '',
      });
    }
    this.syncZOrderAndVisibility();
    void this.syncOverlayForTab(this.getActiveTab());
    this.emitState();
  }

  // ---- Bookmarks / History / Vault / Settings ----

  listHistory(query?: string, limit?: number): BrowserHistoryEntry[] {
    return this.vault.listHistory(query, limit);
  }

  async clearData(options: BrowserClearDataOptions): Promise<void> {
    const ses = this.ensureGuestSession();
    if (options.cache) await ses.clearCache();
    const storages: Array<'cookies' | 'localstorage' | 'indexdb' | 'serviceworkers' | 'shadercache' | 'filesystem'> = [];
    if (options.cookies) storages.push('cookies');
    if (options.storage) storages.push('localstorage', 'indexdb', 'serviceworkers');
    if (storages.length > 0) {
      await ses.clearStorageData({ storages });
    }
    this.sessionDiagnostics.recordStorageCleared({
      storages,
      cache: options.cache,
      cookies: options.cookies,
      storage: options.storage,
    });
    if (options.downloads) {
      this.downloads = [];
      this.claimedPlaybookDownloadIds.clear();
    }
    this.vault.clearStoredData(options);
    this.emitState();
  }

  addBookmark(input: { title: string; url: string; faviconUrl?: string; folder?: string }): BrowserBookmarkItem {
    const item = this.vault.addBookmark(input);
    this.emitState();
    return item;
  }

  removeBookmark(id: string): void {
    this.vault.removeBookmark(id);
    this.emitState();
  }

  async importBookmarks(source: 'chrome' | 'edge'): Promise<BrowserBookmarkImportResult> {
    const res = await this.vault.importExternalBookmarks(source);
    this.emitState();
    return res;
  }

  listCredentials(): BrowserCredentialSummary[] {
    return this.vault.listCredentials();
  }

  saveCredential(input: {
    id?: string;
    url: string;
    label?: string;
    username: string;
    password: string;
  }): BrowserCredentialSummary {
    const summary = this.vault.saveCredential(input);
    this.emitState();
    return summary;
  }

  deleteCredential(id: string): void {
    this.vault.deleteCredential(id);
    this.emitState();
  }

  decideSavePrompt(save: boolean): void {
    const pending = this.pendingSaveSecret;
    this.pendingSaveSecret = null;
    if (save && pending) {
      this.vault.saveCredential({
        url: pending.url,
        label: pending.label,
        username: pending.username,
        password: pending.password,
      });
    }
    this.emitState();
  }

  async importPasswordsCsv(input: {
    filePath: string;
    deleteSourceAfterImport: boolean;
  }): Promise<BrowserCsvImportResult> {
    const res = await this.vault.importPasswordsCsvFile(input);
    this.emitState();
    return res;
  }

  async autofillManual(credentialId: string): Promise<{ ok: boolean }> {
    const tab = this.getActiveTab();
    const wc = tab && !tab.isBlank ? this.getLiveWebContents(tab.view) : null;
    if (!tab || !wc) throw new Error('当前没有打开目标网页。');
    const decrypted = this.vault.decryptCredentialForExactOrigin(credentialId, tab.url);
    try {
      const res = await this.cdp.autofillCredentials(wc, {
        username: decrypted.username,
        password: decrypted.password,
        submit: false,
      });
      return { ok: res.ok };
    } finally {
      if (this.activeCapabilityOps === 0 && !this.hasActiveOverlayNeed(tab) && this.pendingGlowWaveTabId !== tab.id) {
        this.scheduleIdleDebuggerDetach(tab, 400);
      }
    }
  }

  getSettings(): BrowserSettingsState {
    return this.vault.getSettings();
  }

  updateSettings(patch: Partial<BrowserSettingsState>): BrowserSettingsState {
    const prevGlow = this.vault.getSettings().glowPreset;
    const next = this.vault.updateSettings(patch);
    if (patch.glowPreset && patch.glowPreset !== prevGlow) {
      if (!this.hostVisible || this.modalPanel) {
        this.pendingPreviewWaveOnModalClose = true;
      } else {
        this.triggerGlowWaveForActiveTab();
        void this.syncOverlayForTab(this.getActiveTab());
      }
    }
    this.emitState();
    return next;
  }

  async pickCsvFile(): Promise<{ filePath: string | null }> {
    const win = this.getMainWindow();
    const res = win
      ? await dialog.showOpenDialog(win, {
          title: '选择浏览器导出的密码 CSV 文件',
          filters: [{ name: 'CSV 文件', extensions: ['csv'] }],
          properties: ['openFile'],
        })
      : await dialog.showOpenDialog({
          title: '选择浏览器导出的密码 CSV 文件',
          filters: [{ name: 'CSV 文件', extensions: ['csv'] }],
          properties: ['openFile'],
        });
    if (res.canceled || !res.filePaths[0]) return { filePath: null };
    return { filePath: res.filePaths[0] };
  }

  revealDownload(id: string): void {
    const found = this.downloads.find((item) => item.id === id);
    if (found?.savePath) shell.showItemInFolder(found.savePath);
  }

  openExternal(url?: string): void {
    const target = url || this.getActiveTab()?.url;
    if (target && (target.startsWith('http://') || target.startsWith('https://'))) {
      void shell.openExternal(target);
    }
  }

  // ---- BuiltinBrowserBridge (8 orthogonal capabilities for BrowserSubagent) ----

  private async waitIfPaused(): Promise<void> {
    if (!this.agentActivity.paused) return;
    await new Promise<void>((resolve) => {
      this.pauseWaiters.push(resolve);
    });
  }

  private resolveTargetTab(
    tabId?: string,
    options?: { requireActiveCompositor?: boolean },
  ): ManagedTab {
    const explicit = typeof tabId === 'string' && tabId.trim() ? tabId.trim() : '';
    if (explicit) {
      const matched = this.tabs.get(explicit);
      if (!matched || !this.isViewAlive(matched.view)) {
        if (matched) this.handleUnexpectedTabDestroyed(matched);
        throw new Error(
          `TARGET_TAB_CLOSED: 指定的浏览器标签页（${explicit}）不存在或已关闭，已中止操作以防误操作当前标签页。`,
        );
      }
      this.ensureTabReadyForAutomation(matched, options);
      return matched;
    }
    let tab = this.ensureInitialTab();
    if (!this.isViewAlive(tab.view)) {
      this.handleUnexpectedTabDestroyed(tab);
      tab = this.ensureInitialTab();
    }
    this.ensureTabReadyForAutomation(tab, options);
    return tab;
  }

  async handleCapabilityInvoke(
    method: string,
    args: Record<string, unknown>,
    callerPluginId?: string,
  ): Promise<unknown> {
    this.activeCapabilityOps += 1;
    this.syncBackgroundThrottling();
    try {
      return await this.handleCapabilityInvokeInner(method, args, callerPluginId);
    } finally {
      this.activeCapabilityOps = Math.max(0, this.activeCapabilityOps - 1);
      this.syncBackgroundThrottling();
      if (this.activeCapabilityOps === 0) {
        this.scheduleIdleDebuggerDetachForAllTabs(500);
        this.scheduleHiddenRenderIdleRelease();
      }
    }
  }

  private async handleCapabilityInvokeInner(
    method: string,
    args: Record<string, unknown>,
    callerPluginId?: string,
  ): Promise<unknown> {
    const bypassPause =
      method === 'open' ||
      method === 'diagnostics' ||
      method === 'list_playbooks' ||
      method === 'save_playbook' ||
      method === 'save_media' ||
      (method === 'read' && args.mode === 'media') ||
      (method === 'tabs' && String(args.action || 'list') === 'list');
    if (!bypassPause) {
      await this.waitIfPaused();
    }

    if (method === 'open') {
      const explicitTabId = typeof args.tab_id === 'string' && args.tab_id.trim() ? args.tab_id.trim() : undefined;
      const rawUrl = typeof args.url === 'string' && args.url.trim() ? args.url.trim() : undefined;
      const forceNewTab = args.new_tab === true;
      const focusWindow = args.focus_window !== false;

      if (rawUrl) {
        if (/^[a-z][a-z0-9+.-]*:/i.test(rawUrl) && !/^https?:\/\//i.test(rawUrl)) {
          throw new Error('browser.open 仅允许打开 http:// 或 https:// 协议网址。');
        }
        const parsed = new URL(normalizeNavigableUrl(rawUrl));
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('browser.open 仅允许打开 http:// 或 https:// 协议网址。');
        }
      }

      let tab: ManagedTab;
      if (explicitTabId) {
        tab = this.resolveTargetTab(explicitTabId);
        if (tab.ephemeralBackground) {
          tab.ephemeralBackground = false;
          this.clearBackgroundLease(tab);
          if (!this.tabOrder.includes(tab.id)) {
            this.tabOrder.push(tab.id);
          }
        }
        this.switchTab(tab.id);
        if (rawUrl) {
          await this.navigate({
            tabId: tab.id,
            url: rawUrl,
            activate: true,
            initiator: callerPluginId ? 'playbook' : 'agent',
          });
        }
      } else if (rawUrl) {
        if (forceNewTab) {
          tab = this.createTabInternal(rawUrl, true);
        } else {
          const current = this.getActiveTab();
          if (current && current.isBlank && this.isViewAlive(current.view)) {
            await this.navigate({
              tabId: current.id,
              url: rawUrl,
              activate: true,
              initiator: callerPluginId ? 'playbook' : 'agent',
            });
            tab = current;
          } else {
            tab = this.openOrReuseRecentTab(rawUrl, true);
          }
        }
      } else {
        tab = this.ensureInitialTab();
        this.switchTab(tab.id);
      }

      this.syncTabMetadata(tab);
      this.onRequestOpenDelegateView?.(tab.id, { focusWindow });
      return {
        ok: true,
        tab_id: tab.id,
        url: tab.url,
        title: tab.title,
        opened_view: Boolean(this.onRequestOpenDelegateView),
      };
    }

    if (method === 'tabs') {
      const action = String(args.action || 'list');
      let createdTabId: string | undefined;
      if (action === 'new') {
        const isBackground = args.background === true;
        const created =
          typeof args.url === 'string' && args.url.trim()
            ? isBackground
              ? this.createTabInternal(args.url, false)
              : this.openOrReuseRecentTab(args.url, true)
            : this.createTabInternal(undefined, !isBackground);
        createdTabId = created.id;
        if (!isBackground && this.agentActivity.status === 'running') {
          this.agentActivity = { ...this.agentActivity, tabId: created.id };
        }
        this.ensureTabReadyForAutomation(created, { requireActiveCompositor: isBackground });
        if (typeof args.url === 'string' && args.url.trim()) {
          await this.waitForLoadSettle(created, 10_000);
        }
      } else if (action === 'switch' && typeof args.tab_id === 'string') {
        this.switchTab(args.tab_id);
        if (this.agentActivity.status === 'running') {
          this.agentActivity = { ...this.agentActivity, tabId: args.tab_id };
        }
      } else if (action === 'close' && typeof args.tab_id === 'string') {
        this.closeTab(args.tab_id);
      }
      const state = this.getState();
      return {
        active_tab_id: state.activeTabId,
        ...(createdTabId ? { created_tab_id: createdTabId } : {}),
        tabs: state.tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, active: t.active })),
      };
    }

    if (method === 'navigate') {
      const explicitTabId = typeof args.tab_id === 'string' && args.tab_id.trim() ? args.tab_id.trim() : undefined;
      const tab = this.resolveTargetTab(explicitTabId);
      const action = String(args.action || (typeof args.url === 'string' ? 'goto' : 'wait'));
      const timeoutMs = typeof args.timeout_ms === 'number' ? args.timeout_ms : 15_000;

      if (action === 'goto' && typeof args.url === 'string') {
        if (!tab.ephemeralBackground) {
          this.setAgentRunState({ stepLabel: `打开 ${displayHostForUrl(args.url)}` });
        }
        await this.navigate({
          tabId: tab.id,
          url: args.url,
          activate: !explicitTabId || tab.id === this.activeTabId,
          initiator: callerPluginId ? 'playbook' : 'agent',
        });
        await this.waitForLoadSettle(tab, timeoutMs);
        await this.ensureTabViewportReady(tab);
      } else if (action === 'back') {
        this.navAction('back', tab.id);
        await this.waitForLoadSettle(tab, timeoutMs);
      } else if (action === 'forward') {
        this.navAction('forward', tab.id);
        await this.waitForLoadSettle(tab, timeoutMs);
      } else if (action === 'reload') {
        this.navAction('reload', tab.id);
        await this.waitForLoadSettle(tab, timeoutMs);
      }

      const required = args.required === true;
      if (typeof args.wait_for_text === 'string' && args.wait_for_text.trim()) {
        const targetText = args.wait_for_text.trim();
        const matched = await this.waitForPageCondition(
          tab,
          `(() => {
            const target = ${JSON.stringify(targetText)};
            const seen = new Set();
            const hasText = (doc) => {
              if (!doc || seen.has(doc)) return false;
              seen.add(doc);
              if ((doc.body?.innerText || '').includes(target)) return true;
              try {
                for (const fr of Array.from(doc.querySelectorAll('iframe, frame'))) {
                  try { if (fr.contentDocument && hasText(fr.contentDocument)) return true; } catch {}
                }
              } catch {}
              return false;
            };
            return hasText(document);
          })()`,
          timeoutMs,
        );
        if (required && !matched) {
          throw new Error(`等待页面出现文字「${targetText}」超时（${timeoutMs}ms）。`);
        }
      } else if (typeof args.wait_for_selector === 'string' && args.wait_for_selector.trim()) {
        const targetSelector = args.wait_for_selector.trim();
        const matched = await this.waitForPageCondition(
          tab,
          `(() => {
            const sel = ${JSON.stringify(targetSelector)};
            const seen = new Set();
            const hasSel = (doc) => {
              if (!doc || seen.has(doc)) return false;
              seen.add(doc);
              try { if (doc.querySelector(sel)) return true; } catch {}
              try {
                for (const fr of Array.from(doc.querySelectorAll('iframe, frame'))) {
                  try { if (fr.contentDocument && hasSel(fr.contentDocument)) return true; } catch {}
                }
              } catch {}
              return false;
            };
            return hasSel(document);
          })()`,
          timeoutMs,
        );
        if (required && !matched) {
          throw new Error(`等待页面元素「${targetSelector}」超时（${timeoutMs}ms）。`);
        }
      }

      this.syncTabMetadata(tab);
      return { tab_id: tab.id, url: tab.url, title: tab.title, loaded: !tab.isLoading };
    }

    if (method === 'snapshot') {
      const tab = this.resolveTargetTab(typeof args.tab_id === 'string' ? args.tab_id : undefined);
      if (tab.isBlank) {
        return {
          tab_id: tab.id,
          url: 'about:blank',
          title: '新标签页',
          viewport: { width: this.pageBounds.width || 1280, height: this.pageBounds.height || 800 },
          scroll: { x: 0, y: 0, max_y: 0 },
          is_login_page: false,
          available_credentials: [],
          element_count: 0,
          elements: [],
          text_excerpt: '',
        };
      }
      await this.ensureTabViewportReady(tab);
      const snapshotWc = this.getLiveWebContents(tab.view);
      if (!snapshotWc) throw new Error('目标浏览器标签页已关闭。');
      const creds = this.vault.matchCredentialsForUrl(tab.url).map((c) => ({
        id: c.id,
        label: c.label,
        username: c.username,
      }));
      const built = await buildAxPageSnapshot({
        tabId: tab.id,
        webContents: snapshotWc,
        cdp: this.cdp,
        availableCredentials: creds,
        includeOffscreen: args.include_offscreen === true,
        maxElements: typeof args.max_elements === 'number' ? args.max_elements : 120,
      });
      tab.refMap = built.refMap;
      return built.snapshot;
    }

    if (method === 'act') {
      const tab = this.resolveTargetTab(typeof args.tab_id === 'string' ? args.tab_id : undefined);
      if (tab.isBlank) throw new Error('当前标签页为空白页，请先调用 browser_navigate 打开目标网页。');
      return await this.withTabLock(tab.id, async () => {
        await this.ensureTabViewportReady(tab);
        const actWc = this.getLiveWebContents(tab.view);
        if (!actWc) throw new Error('目标浏览器标签页已关闭。');
        const actInput = args as unknown as BrowserActInput;
        const humanStepLabel =
          actInput.action === 'click' || actInput.action === 'double_click'
            ? '正在点击页面'
            : actInput.action === 'fill' || actInput.action === 'type'
              ? '正在填写内容'
              : actInput.action === 'select'
                ? '正在选择选项'
                : actInput.action === 'scroll'
                  ? '正在浏览页面'
                  : actInput.action === 'hover'
                    ? '正在定位元素'
                    : '正在操作页面';
        if (!tab.ephemeralBackground) {
          this.setAgentRunState({
            tabId: tab.id,
            stepCount: this.agentActivity.stepCount + 1,
            stepLabel: humanStepLabel,
          });
        }
        const popupCapture: { openedTab: ManagedTab | null } = { openedTab: null };
        this.pendingActPopupCapture = popupCapture;
        let res;
        try {
          res = await this.cdp.performAction(
            actWc,
            actInput,
            tab.refMap,
            async (cursorEvt) => {
              this.cursorSeq += 1;
              const label =
                cursorEvt.action === 'type'
                  ? '小黑 · 输入中'
                  : cursorEvt.action === 'scroll'
                    ? '小黑 · 浏览中'
                    : '小黑';
              this.agentActivity = {
                ...this.agentActivity,
                cursor: {
                  x: cursorEvt.x,
                  y: cursorEvt.y,
                  action: cursorEvt.action,
                  seq: this.cursorSeq,
                  label,
                },
              };
              await this.syncOverlayForTab(tab);
            },
          );
        } finally {
          if (this.pendingActPopupCapture === popupCapture) {
            this.pendingActPopupCapture = null;
          }
        }
        if (popupCapture.openedTab) {
          const opened = popupCapture.openedTab;
          if (!opened.ephemeralBackground && this.agentActivity.status === 'running') {
            this.agentActivity = { ...this.agentActivity, tabId: opened.id };
          }
          this.ensureTabReadyForAutomation(opened);
          await this.waitForLoadSettle(opened, 10_000);
          this.syncTabMetadata(opened);
          return {
            ...res,
            tab_id: opened.id,
            url: opened.url,
            title: opened.title,
            opened_tab_id: opened.id,
            opened_url: opened.url,
            opened_title: opened.title,
          };
        }
        if (res.navigated) {
          await this.waitForLoadSettle(tab, 8_000);
          tab.refMap.clear();
        }
        this.syncTabMetadata(tab);
        return {
          ...res,
          tab_id: tab.id,
          url: tab.url,
          title: tab.title,
        };
      });
    }

    if (method === 'screenshot') {
      const tab = this.resolveTargetTab(
        typeof args.tab_id === 'string' ? args.tab_id : undefined,
        { requireActiveCompositor: true },
      );
      if (tab.isBlank) throw new Error('当前标签页为空白页，无法截图。');
      await this.ensureTabViewportReady(tab, { waitForPaint: true });
      const shotWc = this.getLiveWebContents(tab.view);
      if (!shotWc) throw new Error('目标浏览器标签页已关闭。');
      let clip: { x: number; y: number; width: number; height: number } | undefined;
      if (typeof args.ref === 'string' && tab.refMap.has(args.ref.trim())) {
        clip = tab.refMap.get(args.ref.trim())?.rect;
      } else if (typeof args.selector === 'string' && args.selector.trim()) {
        const selRect = await this.cdp
          .evaluateJson<{ x: number; y: number; width: number; height: number } | null>(
            shotWc,
            `(() => {
              const el = document.querySelector(${JSON.stringify(args.selector.trim())});
              if (!el) return null;
              const r = el.getBoundingClientRect();
              const vw = Math.max(1, window.innerWidth || 1280);
              const vh = Math.max(1, window.innerHeight || 800);
              const x = Math.max(0, Math.min(vw - 1, Math.floor(r.left)));
              const y = Math.max(0, Math.min(vh - 1, Math.floor(r.top)));
              const w = Math.max(0, Math.min(vw, Math.ceil(r.right)) - x);
              const h = Math.max(0, Math.min(vh, Math.ceil(r.bottom)) - y);
              return w > 4 && h > 4 ? { x, y, width: w, height: h } : null;
            })()`,
          )
          .catch(() => null);
        if (selRect) clip = selRect;
      }
      const format: 'jpeg' | 'png' = args.format === 'png' ? 'png' : 'jpeg';
      const quality = typeof args.quality === 'number' ? args.quality : 82;
      const timeoutMs = typeof args.timeout_ms === 'number' ? args.timeout_ms : 12_000;
      const annotate = args.annotate_refs === true && tab.refMap.size > 0;
      if (annotate) {
        await this.overlay.showTempRefBadges(shotWc, tab.refMap, (ev) =>
          this.handleOverlayEvent(tab, ev),
        );
      }
      try {
        let shot = await this.cdp.captureScreenshot(shotWc, {
          format,
          quality,
          timeoutMs,
        });
        if (clip && typeof nativeImage?.createFromBuffer === 'function') {
          const vp = await this.cdp
            .evaluateJson<{ width: number; height: number }>(
              shotWc,
              `({ width: Math.max(1, window.innerWidth || 1280), height: Math.max(1, window.innerHeight || 800) })`,
            )
            .catch(() => null);
          if (vp && vp.width > 0 && vp.height > 0) {
            const img = nativeImage.createFromBuffer(Buffer.from(shot.data, 'base64'));
            const size = img.getSize();
            if (size.width > 0 && size.height > 0) {
              const cropped = cropBitmapRect(
                { width: size.width, height: size.height, bitmap: img.toBitmap() },
                clip,
                vp,
              );
              const outImg = nativeImage.createFromBitmap(cropped.bitmap, {
                width: cropped.width,
                height: cropped.height,
              });
              const encoded = format === 'png' ? outImg.toPNG() : outImg.toJPEG(quality);
              shot = { data: encoded.toString('base64'), mimeType: shot.mimeType };
            }
          }
        }
        return {
          tab_id: tab.id,
          url: tab.url,
          title: tab.title,
          mime_type: shot.mimeType,
          image_base64: shot.data,
          content: [
            { type: 'text', text: `Captured screenshot of ${tab.title || tab.url} (${tab.url})` },
            { type: 'image', data: shot.data, mimeType: shot.mimeType },
          ],
        };
      } catch (err) {
        this.sessionDiagnostics.recordLifecycle({
          kind: 'screenshot_error',
          tabId: tab.id,
          url: tab.url,
          reason: err instanceof Error ? err.message : String(err),
        });
        throw err;
      } finally {
        if (annotate) {
          await this.overlay.clearTempRefBadges(shotWc);
        }
      }
    }

    if (method === 'capture_long_screenshot') {
      const tab = this.resolveTargetTab(
        typeof args.tab_id === 'string' ? args.tab_id : undefined,
        { requireActiveCompositor: true },
      );
      if (tab.isBlank) throw new Error('当前标签页为空白页，无法长截图。');
      await this.ensureTabViewportReady(tab, { waitForPaint: true });
      const shotWc = this.getLiveWebContents(tab.view);
      if (!shotWc) throw new Error('目标浏览器标签页已关闭。');

      const longInput: LongScreenshotInput = {
        ...(typeof args.target === 'string' && args.target.trim() ? { target: args.target.trim() } : {}),
        ...(typeof args.scroll_container === 'string' && args.scroll_container.trim()
          ? { scroll_container: args.scroll_container.trim() }
          : {}),
        ...(typeof args.max_frames === 'number' ? { max_frames: args.max_frames } : {}),
        ...(typeof args.max_height === 'number' ? { max_height: args.max_height } : {}),
        ...(typeof args.step_px === 'number' ? { step_px: args.step_px } : {}),
        ...(typeof args.wait_ms === 'number' ? { wait_ms: args.wait_ms } : {}),
        ...(typeof args.timeout_ms === 'number' ? { timeout_ms: args.timeout_ms } : {}),
        ...(typeof args.frame_timeout_ms === 'number' ? { frame_timeout_ms: args.frame_timeout_ms } : {}),
        ...(typeof args.end_marker_text === 'string' && args.end_marker_text.trim()
          ? { end_marker_text: args.end_marker_text.trim() }
          : {}),
        ...(typeof args.end_marker_selector === 'string' && args.end_marker_selector.trim()
          ? { end_marker_selector: args.end_marker_selector.trim() }
          : {}),
        ...(args.format === 'png' || args.format === 'jpeg' ? { format: args.format } : {}),
        ...(typeof args.quality === 'number' ? { quality: args.quality } : {}),
        ...(args.include_base64 === true ? { include_base64: true } : {}),
      };

      const capturesDir = join(this.storageBaseRoot, this.partitionScope, 'captures');
      return await this.withTabLock(tab.id, async () => {
        try {
          const longResult: LongScreenshotResult = await captureLongScreenshotOnTab(
            {
              tabId: tab.id,
              getTabMeta: () => {
                this.syncTabMetadata(tab);
                return { url: tab.url, title: tab.title };
              },
              evaluateJson: <T>(expr: string) => {
                const liveWc = this.getLiveWebContents(tab.view);
                if (!liveWc) throw new Error('TARGET_TAB_CLOSED: 截图过程中目标标签页已关闭。');
                return this.cdp.evaluateJson<T>(liveWc, expr);
              },
              captureFrame: async ({ clip, format, quality, timeoutMs }) => {
                const liveWc = this.getLiveWebContents(tab.view);
                if (!liveWc) throw new Error('TARGET_TAB_CLOSED: 截图过程中目标标签页已关闭。');
                this.ensureTabReadyForAutomation(tab, { requireActiveCompositor: true });
                return await this.cdp.captureScreenshot(liveWc, {
                  ...(clip ? { clip } : {}),
                  format,
                  quality,
                  timeoutMs,
                });
              },
              dispatchWheel: async (x, y, deltaY) => {
                const liveWc = this.getLiveWebContents(tab.view);
                if (!liveWc) throw new Error('TARGET_TAB_CLOSED: 截图过程中目标标签页已关闭。');
                await this.cdp.performAction(
                  liveWc,
                  { action: 'scroll', x, y, delta_x: 0, delta_y: deltaY },
                  tab.refMap,
                );
              },
              capturesDir,
            },
            longInput,
          );
          return longResult;
        } catch (err) {
          this.sessionDiagnostics.recordLifecycle({
            kind: 'screenshot_error',
            tabId: tab.id,
            url: tab.url,
            reason: err instanceof Error ? err.message : String(err),
          });
          throw err;
        }
      });
    }

    if (method === 'diagnostics') {
      const domain = typeof args.domain === 'string' ? args.domain : undefined;
      const tabId = typeof args.tab_id === 'string' ? args.tab_id : undefined;
      const kind = typeof args.kind === 'string' ? (args.kind as BrowserSessionDiagnosticEvent['kind']) : undefined;
      const limit = typeof args.limit === 'number' ? args.limit : 80;
      const events = this.sessionDiagnostics.query({ domain, tabId, kind, limit });
      return {
        count: events.length,
        events,
      };
    }

    if (method === 'read') {
      const tab = this.resolveTargetTab(typeof args.tab_id === 'string' ? args.tab_id : undefined);
      if (tab.isBlank) {
        if (args.mode === 'media') {
          return {
            tab_id: tab.id,
            url: 'about:blank',
            title: '新标签页',
            content: '当前为空白标签页，无媒体资源。',
            media: {
              tab_id: tab.id,
              url: 'about:blank',
              title: '新标签页',
              drm_detected: false,
              dom_media: [],
              metadata: { og_videos: [], og_audios: [], json_ld_media: [] },
              resources: [],
              content: '当前为空白标签页，无媒体资源。',
            },
          };
        }
        return { tab_id: tab.id, url: 'about:blank', title: '新标签页', content: '' };
      }
      const readWc = this.getLiveWebContents(tab.view);
      if (!readWc) throw new Error('目标浏览器标签页已关闭。');
      if (args.mode === 'media') {
        this.syncTabMetadata(tab);
        const mediaResult = await inspectTabMedia({
          tabId: tab.id,
          pageUrl: tab.url,
          pageTitle: tab.title,
          selector: typeof args.selector === 'string' ? args.selector : undefined,
          inspectManifests: args.inspect_manifests !== false,
          observer: this.mediaObserver,
          evaluateJson: <T>(expr: string) => this.cdp.evaluateJson<T>(readWc, expr),
          guestSession: this.ensureGuestSession(),
        });
        return {
          tab_id: tab.id,
          url: mediaResult.url,
          title: mediaResult.title,
          content: mediaResult.content,
          media: mediaResult,
        };
      }
      const mode =
        args.mode === 'text' || args.mode === 'console' || args.mode === 'network' ? args.mode : 'markdown';
      const result = await this.cdp.readPageContent(readWc, {
        mode,
        selector: typeof args.selector === 'string' ? args.selector : undefined,
        maxChars: typeof args.max_chars === 'number' ? args.max_chars : 12_000,
      });
      return { tab_id: tab.id, ...result };
    }

    if (method === 'save_media') {
      const tab = this.resolveTargetTab(typeof args.tab_id === 'string' ? args.tab_id : undefined);
      if (tab.isBlank) throw new Error('当前标签页为空白页，无法保存媒体资源。');
      const liveWc = this.getLiveWebContents(tab.view);
      if (!liveWc) throw new Error('TARGET_TAB_CLOSED: 目标浏览器标签页已关闭。');
      this.syncTabMetadata(tab);

      const resourceId = typeof args.resource_id === 'string' ? args.resource_id.trim() : undefined;
      const url = typeof args.url === 'string' ? args.url.trim() : undefined;
      if (!resourceId && !url) {
        throw new Error('save_media 需要提供 resource_id 或 url。');
      }

      // If caller passed a direct DOM/metadata URL before calling read({ mode: "media" }), run one scan first.
      if (!this.mediaObserver.findResource(tab.id, { resourceId, url })) {
        await inspectTabMedia({
          tabId: tab.id,
          pageUrl: tab.url,
          pageTitle: tab.title,
          inspectManifests: true,
          observer: this.mediaObserver,
          evaluateJson: <T>(expr: string) => this.cdp.evaluateJson<T>(liveWc, expr),
          guestSession: this.ensureGuestSession(),
        }).catch(() => undefined);
      }

      const downloadsDir = join(this.storageBaseRoot, this.partitionScope, 'downloads');
      const saved = await saveControlledMediaToDisk({
        tabId: tab.id,
        pageUrl: tab.url,
        resourceId,
        url,
        filename: typeof args.filename === 'string' ? args.filename : undefined,
        maxBytes: typeof args.max_bytes === 'number' ? args.max_bytes : undefined,
        timeoutMs: typeof args.timeout_ms === 'number' ? args.timeout_ms : undefined,
        downloadsDir,
        observer: this.mediaObserver,
        guestSession: this.ensureGuestSession(),
      });

      const nowIso = new Date().toISOString();
      const record: BrowserDownloadItem = {
        id: `dl_${randomUUID().slice(0, 10)}`,
        filename: saved.filename,
        url: saved.url,
        savePath: saved.save_path,
        mimeType: saved.mime_type,
        receivedBytes: saved.bytes,
        totalBytes: saved.bytes,
        state: 'completed',
        startedAt: nowIso,
        completedAt: nowIso,
        tabId: tab.id,
        ...(typeof liveWc.id === 'number' ? { webContentsId: liveWc.id } : {}),
      };
      this.downloads.unshift(record);
      if (this.downloads.length > 50) this.downloads.pop();
      this.emitState();
      return saved;
    }

    if (method === 'autofill') {
      const tab = this.resolveTargetTab(typeof args.tab_id === 'string' ? args.tab_id : undefined);
      const autofillWc = this.getLiveWebContents(tab.view);
      if (!autofillWc) throw new Error('目标浏览器标签页已关闭。');
      const credentialId = typeof args.credential_id === 'string' ? args.credential_id.trim() : '';
      if (!credentialId) throw new Error('autofill 需要提供 credential_id。');
      const decrypted = this.vault.decryptCredentialForExactOrigin(credentialId, tab.url);
      this.setAgentRunState({ stepLabel: `安全填充 ${decrypted.label} 登录凭据` });
      return await this.cdp.autofillCredentials(autofillWc, {
        username: decrypted.username,
        password: decrypted.password,
        submit: args.submit === true,
      });
    }

    if (method === 'handover') {
      const tab = this.resolveTargetTab(typeof args.tab_id === 'string' ? args.tab_id : undefined);
      const reason =
        args.reason === 'captcha' ||
        args.reason === 'payment' ||
        args.reason === 'two_factor' ||
        args.reason === 'manual'
          ? args.reason
          : 'login';
      const message =
        typeof args.message === 'string' && args.message.trim()
          ? args.message.trim()
          : '请完成登录或验证，完成后我会自动继续。';
      const timeoutMs = typeof args.timeout_ms === 'number' ? args.timeout_ms : 300_000;
      const waitForUrlChange = args.wait_for_url_change !== false;

      if (this.handoverWaiter) {
        this.resumeHandover('superseded');
      }

      // If handover is triggered from a silent/ephemeral background tab, promote it into the visible
      // tab bar so the user can directly log in or solve CAPTCHA on the exact live session.
      if (tab.ephemeralBackground) {
        tab.ephemeralBackground = false;
        this.clearBackgroundLease(tab);
        if (!this.tabOrder.includes(tab.id)) {
          this.tabOrder.push(tab.id);
        }
      }

      const openView = args.open_view === true;
      const handoverId = `ho_${randomUUID().slice(0, 8)}`;
      this.handover = {
        id: handoverId,
        tabId: tab.id,
        reason,
        message,
        url: tab.url,
        createdAt: new Date().toISOString(),
      };
      this.sessionDiagnostics.recordLifecycle({
        kind: 'handover',
        tabId: tab.id,
        url: tab.url,
        reason,
      });
      this.activeTabId = tab.id;
      this.mode = 'waiting_user';
      this.composer.visible = true;
      this.composer.expanded = false;
      this.agentActivity = { ...this.agentActivity, tabId: tab.id, status: 'waiting_user', stepLabel: message };
      this.syncZOrderAndVisibility();
      await this.syncOverlayForTab(tab);
      this.emitState();
      if (openView) {
        this.onRequestOpenDelegateView?.(tab.id, { focusWindow: true });
      }
      if (this.hostVisible || openView) {
        this.getLiveWebContents(tab.view)?.focus();
      }

      return await new Promise((resolve) => {
        const timer = setTimeout(() => {
          this.handoverWaiter = null;
          this.handover = null;
          if (this.mode === 'waiting_user') this.mode = 'agent_driving';
          void this.syncOverlayForTab(tab);
          this.emitState();
          resolve({ resumed: false, reason: 'timeout', url: tab.url, title: tab.title });
        }, timeoutMs);
        this.handoverWaiter = {
          id: handoverId,
          tabId: tab.id,
          initialUrl: tab.url,
          waitForUrlChange,
          resolve,
          timer,
        };
      });
    }

    if (method === 'list_playbooks') {
      return { playbooks: this.listPlaybooks() };
    }

    if (method === 'run_playbook') {
      const playbookId = typeof args.playbook_id === 'string' ? args.playbook_id.trim() : '';
      const rawYaml = typeof args.yaml === 'string' ? args.yaml.trim() : '';
      if (!playbookId && !rawYaml) {
        throw new Error('run_playbook 需要提供 playbook_id（已保存剧本 ID）或 yaml（标准剧本内容）。');
      }
      const params =
        args.params && typeof args.params === 'object' && !Array.isArray(args.params)
          ? (args.params as Record<string, unknown>)
          : undefined;
      const silentBackground = args.background === true || args.silent_background === true;
      const onLoginRequired =
        args.on_login_required === 'handover' || args.on_login_required === 'fail'
          ? args.on_login_required
          : silentBackground
            ? 'handover'
            : undefined;
      const keepTabOpen = args.keep_tab_open === true;
      const tabTtlMs = typeof args.tab_ttl_ms === 'number' ? args.tab_ttl_ms : undefined;
      return await this.runPlaybook({
        ...(playbookId ? { playbookId } : {}),
        ...(rawYaml ? { yaml: rawYaml } : {}),
        params,
        ...(typeof args.tab_id === 'string' ? { tabId: args.tab_id } : {}),
        ...(silentBackground ? { silentBackground: true } : {}),
        ...(onLoginRequired ? { onLoginRequired } : {}),
        ...(keepTabOpen ? { keepTabOpen: true } : {}),
        ...(tabTtlMs !== undefined ? { tabTtlMs } : {}),
        ...(callerPluginId ? { callerPluginId } : {}),
      });
    }

    if (method === 'save_playbook') {
      const rawYaml = typeof args.yaml === 'string' ? args.yaml.trim() : '';
      if (!rawYaml) {
        throw new Error('save_playbook 需要提供有效的 YAML 剧本内容。');
      }
      const existingId = typeof args.id === 'string' && args.id.trim() ? args.id.trim() : undefined;
      const saved = this.savePlaybook({
        yaml: rawYaml,
        ...(existingId ? { playbook: { id: existingId } as BrowserPlaybook } : {}),
        includeSnapshots: false,
      });
      const summary = this.listPlaybooks().find((item) => item.id === saved.playbook.id) ?? {
        id: saved.playbook.id,
        name: saved.playbook.name,
        description: saved.playbook.description,
        site_origin: saved.playbook.site_origin,
        start_url: saved.playbook.start_url,
        risk_level: saved.playbook.risk_level,
        inputs: saved.playbook.inputs,
        outputs: saved.playbook.outputs,
        step_count: saved.playbook.steps.length,
        created_at: saved.playbook.created_at,
        updated_at: saved.playbook.updated_at,
        ...(saved.playbook.last_run_at ? { last_run_at: saved.playbook.last_run_at } : {}),
        run_count: saved.playbook.run_count,
      };
      return { ok: true, playbook: summary, yaml: saved.yaml };
    }

    if (method === 'propose_playbook_heal') {
      const playbookId = typeof args.playbook_id === 'string' ? args.playbook_id.trim() : '';
      const rawChanges = Array.isArray(args.changes) ? args.changes : [];
      if (!playbookId || rawChanges.length === 0) {
        return { proposed: false };
      }
      const changes = rawChanges
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          step_id: typeof item.step_id === 'string' ? item.step_id : '',
          ...(typeof item.intent === 'string' ? { intent: item.intent } : {}),
          ...(typeof item.reason === 'string' ? { reason: item.reason } : {}),
          updated_locator: (item.updated_locator && typeof item.updated_locator === 'object'
            ? item.updated_locator
            : {}) as BrowserPlaybookLocator,
        }))
        .filter((c) => Boolean(c.step_id));
      const proposal = this.proposePlaybookHealUpdate({ playbookId, changes });
      return { proposed: Boolean(proposal), proposal };
    }

    throw new Error(`Unsupported builtin.browser method: ${method}`);
  }

  private async ensureTabViewportReady(
    tab: ManagedTab,
    options?: { waitForPaint?: boolean },
  ): Promise<void> {
    const wc = !tab.isBlank ? this.getLiveWebContents(tab.view) : null;
    if (!wc) return;
    if (!tab.deviceEmulationActive) {
      const isHidden =
        !this.hostVisible ||
        tab.id !== this.activeTabId ||
        this.modalOccluded ||
        Boolean(this.modalPanel) ||
        Boolean(tab.ephemeralBackground);
      if (isHidden) {
        const w = this.pageBounds.width > 10 ? this.pageBounds.width : BACKGROUND_FALLBACK_BOUNDS.width;
        const h = this.pageBounds.height > 10 ? this.pageBounds.height : BACKGROUND_FALLBACK_BOUNDS.height;
        const applied = await this.cdp.ensureLogicalViewport(wc, w, h);
        if (applied) {
          tab.backgroundViewportEmulated = true;
        }
      }
    }
    if (options?.waitForPaint) {
      await this.cdp
        .evaluateJson<boolean>(
          wc,
          `new Promise((r) => {
            const t = setTimeout(() => r(true), 120);
            requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(t); r(true); }));
          })`,
        )
        .catch(() => undefined);
    }
  }

  private async waitForLoadSettle(tab: ManagedTab, timeoutMs: number): Promise<void> {
    const wc = this.getLiveWebContents(tab.view);
    if (!wc) return;
    if (!tab.isLoading) {
      await new Promise((r) => setTimeout(r, 180));
      return;
    }
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        if (!wc.isDestroyed()) {
          wc.removeListener('did-stop-loading', done);
          wc.removeListener('destroyed', done);
        }
        setTimeout(resolve, 220);
      };
      const timer = setTimeout(done, Math.max(500, timeoutMs));
      wc.once('did-stop-loading', done);
      wc.once('destroyed', done);
    });
  }

  private async waitForPageCondition(tab: ManagedTab, predicateExpr: string, timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + Math.max(500, timeoutMs);
    while (Date.now() < deadline) {
      const wc = this.getLiveWebContents(tab.view);
      if (!wc) return false;
      const matched = await this.cdp.evaluateJson<boolean>(wc, predicateExpr).catch(() => false);
      if (matched) return true;
      if (this.cdp.hasCrossOriginChildFrames(wc)) {
        const crossHits = await this.cdp.evaluateInCrossOriginFrames<boolean>(wc, predicateExpr, 1_500);
        if (crossHits.some((item) => item.value === true)) return true;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return false;
  }

  private disposeTabsOnly(): void {
    this.clearAllIdleDebuggerDetachTimers();
    this.clearHiddenRenderReleaseTimer();
    this.pendingGlowWaveTabId = null;
    const win = this.getMainWindow();
    for (const tab of this.tabs.values()) {
      tab.closingByManager = true;
      this.clearBackgroundLease(tab);
      this.detachTabFromHiddenRenderHost(tab);
      if (win && !win.isDestroyed() && win.contentView.children.includes(tab.view)) {
        try {
          win.contentView.removeChildView(tab.view);
        } catch {
          // Ignore if Electron already removed a destroyed view.
        }
      }
      const contents = this.getLiveWebContents(tab.view);
      if (contents) {
        contents.close();
      }
    }
    this.tabs.clear();
    this.tabOrder = [];
    this.activeTabId = null;
  }

  dispose(): void {
    this.disposing = true;
    this.persistSessionTabsNow();
    this.clearPopoverCloseTimer();
    this.clearPopoverIdlePreSizeTimer();
    this.clearHiddenRenderReleaseTimer();
    this.clearAllIdleDebuggerDetachTimers();
    this.detachWindowListeners();
    if (this.handoverWaiter) {
      clearTimeout(this.handoverWaiter.timer);
      this.handoverWaiter = null;
    }
    this.disposeTabsOnly();
    if (this.hiddenRenderWindow && !this.hiddenRenderWindow.isDestroyed()) {
      try {
        this.hiddenRenderWindow.destroy();
      } catch {
        // Ignore if already destroyed
      }
    }
    this.hiddenRenderWindow = null;
    const win = this.getMainWindow();
    for (const view of [this.composerView, this.popoverView, this.shieldView]) {
      if (!view) continue;
      if (win && !win.isDestroyed() && win.contentView.children.includes(view)) {
        try {
          win.contentView.removeChildView(view);
        } catch {
          // Ignore if already removed.
        }
      }
      const contents = this.getLiveWebContents(view);
      if (contents) {
        contents.close();
      }
    }
    this.composerView = null;
    this.popoverView = null;
    this.shieldView = null;
    this.shieldVisible = false;
  }
}

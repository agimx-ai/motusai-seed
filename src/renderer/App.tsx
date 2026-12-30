import { useCallback, useEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { LEGACY_AGENT_HARNESS_PLUGIN_ID } from '../shared/agent-runtime';
import type { SeedCatalogPage } from '../shared/contracts';
import { AppHeader } from './layouts/AppHeader';
import { DiagnosticPackageDialog, type DiagnosticPackageMode } from './components/DiagnosticPackageDialog';
import { ProfileEditDialog } from './components/ProfileEditDialog';
import { AnnouncementDialog } from './components/AnnouncementDialog';
import { WhatsNewDialog } from './components/WhatsNewDialog';
import { Sidebar } from './layouts/Sidebar';
import { AppLogo } from './components/AppBrand';
import { ShimmerIcon } from './components/Shimmer';
import { WindowNavigation } from './components/WindowNavigation';
import { clampSidebarWidth, defaultSidebarWidth, SidebarResizeHandle } from './components/SidebarResizeHandle';
import { Toaster, useReducedMotion } from '@motus-ai/seed-sdk/react';
import { WindowChrome } from './components/WindowChrome';
import { useSeed } from './hooks/use-seed';
import {
  isShortcutRecordingActive,
  matchesShortcut,
  useKeyboardShortcuts,
  type KeyboardEventLike,
} from './hooks/use-keyboard-shortcuts';
import { useFeatureFlag } from './hooks/useFeatureFlag';
import { useExperienceTipCounts } from './hooks/use-experience-tip-counts';
import { useReducedMotionPreference } from './hooks/use-reduced-motion';
import { useTheme } from './hooks/use-theme';
import type { View } from './lib/display';
import { initialHistory, navigationHistory, type AppPage } from './lib/navigation-history';
import { parseOrgPluginInstanceId } from '../shared/plugin-instance';
import { ExperienceTipsPage } from './pages/ExperienceTipsPage';
import { ActivityActions, ActivityPage } from './pages/ActivityPage';
import { LoginPage } from './pages/LoginPage';
import { HomePage } from './pages/HomePage';
import { WorkmatePage } from './pages/WorkmatePage';
import { WorkbenchPage } from './pages/WorkbenchPage';
import { MeetingPage, type InitialSharedMeetingTarget } from './pages/MeetingPage';
import type { MeetingListTab } from './features/meeting/MeetingHomeBar';
import { BrowserWorkPage } from './pages/BrowserWorkPage';
import { WorkbenchHomeSkeleton } from './features/workbench/WorkbenchHomeSkeleton';
import { PluginToolDisplayNamesProvider } from './features/workbench/ai-elements/tool-presentation';
import { PluginsPage } from './pages/PluginsPage';
import { SettingsPage } from './pages/SettingsPage';
import { NotificationSettingsPage } from './pages/NotificationSettingsPage';
import { ShortcutsPage } from './pages/ShortcutsPage';
import { AgentSettingsPage } from './pages/AgentSettingsPage';
import { BrowserSettingsPage } from './pages/BrowserSettingsPage';
import { ExternalAgentSettingsPage } from './pages/ExternalAgentSettingsPage';
import { PluginSettingsPage } from './pages/PluginSettingsPage';
import { UsagePage } from './pages/UsagePage';
import { countAvailablePluginUpdates } from '../shared/plugin-updates';
import { pluginDataCleanupFeedback } from './features/plugins/plugin-data-cleanup-feedback';
import type { PluginHeaderNavigation } from './features/plugins/plugin-navigation';
import { userFacingErrorMessage } from './lib/errors';
import { useSeedI18n } from './i18n';
import { pluginBrowserExtensions } from './features/plugins/plugin-browser-extensions';
import { usePluginFrontends } from './features/plugins/use-plugin-frontends';
import { useObsidianIntegration } from './features/plugins/use-obsidian-integration';
import { pluginSidebar } from './features/plugins/plugin-sidebar';
import { workbenchSidebar } from './features/workbench/workbench-sidebar-store';
import {
  registerHomeNavigateHandler,
  setHomePersonalActiveScope,
} from './features/home/home-personal-store';
import { PluginViewSurface } from './features/plugins/PluginViewSurface';

const previewStartupScreen = false;
const minimumStartupDurationMs = 1_200;
const featureFlagsGraceDurationMs = 2_000;
const sidebarWidthStorageKey = 'seed.sidebarWidth';

export default function App() {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const { snapshot, busy, run, logUploadProgress, cancelLogUpload, pluginInstallProgress, cancelPluginInstall } =
    useSeed();
  const obsidian = useObsidianIntegration(Boolean(snapshot?.user));
  const { counts: experienceTipCounts, refreshCounts: refreshExperienceTipCounts, markSeen: markExperienceTipActivitySeen } =
    useExperienceTipCounts(snapshot?.user?.id, snapshot?.activeOrganizationId);
  const themePreference = snapshot?.themePreference ?? 'system';
  const presentationThemePreference = !snapshot?.user ? 'system' : themePreference;
  const { resolvedTheme, themeRevision } = useTheme(presentationThemePreference, {
    bindings: snapshot?.user ? snapshot.themeBindings : undefined,
    plugins: snapshot?.user ? snapshot.plugins : undefined,
    onLoadError: (themeKey) => {
      toast.error(t('notifications.themeLoadFailed'), { id: `seed-theme-load-error-${themeKey}` });
    },
  });
  const [focusThemesSectionSeq, setFocusThemesSectionSeq] = useState(0);
  const { reducedMotionPreference, setReducedMotionPreference } = useReducedMotionPreference();
  const reducedMotion = useReducedMotion();
  const [history, dispatchHistory] = useReducer(navigationHistory, initialHistory);
  const page = history.pages[history.index]!;
  const { view, query: pluginQuery = '' } = page;
  const [workbenchMounted, setWorkbenchMounted] = useState(() => view === 'workbench');
  const [browserWorkMounted, setBrowserWorkMounted] = useState(() => view === 'browser-work');
  useEffect(() => {
    if (view === 'workbench') setWorkbenchMounted(true);
    if (view === 'browser-work') setBrowserWorkMounted(true);
  }, [view]);
  const pluginRoute = page.view === 'plugin-view' ? page.pluginRoute : undefined;
  const selectedPluginId = page.view === 'plugins' ? page.pluginId ?? '' : '';
  const pluginSettingsTarget = page.view === 'plugins' ? page.settingsTarget : undefined;
  const [profileEditing, setProfileEditing] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [diagnosticDialog, setDiagnosticDialog] = useState<{ open: boolean; mode: DiagnosticPackageMode }>({
    open: false,
    mode: 'upload',
  });
  const openDiagnosticDialog = useCallback(
    (mode: DiagnosticPackageMode) => {
      setDiagnosticDialog((current) => {
        if (current.open && (busy === 'upload-logs' || busy === 'export-logs')) {
          return current;
        }
        return { open: true, mode };
      });
    },
    [busy],
  );
  const [homeActions, setHomeActions] = useState<HTMLDivElement | null>(null);
  const [pendingHomeQuickAsk, setPendingHomeQuickAsk] = useState(false);
  const [canReturnFromPersonal, setCanReturnFromPersonal] = useState(false);
  const { bindings: shortcutBindings } = useKeyboardShortcuts(snapshot?.platform);
  const [workmateActions, setWorkmateActions] = useState<HTMLDivElement | null>(null);
  const [meetingActions, setMeetingActions] = useState<HTMLDivElement | null>(null);
  const [browserWorkHeader, setBrowserWorkHeader] = useState<HTMLDivElement | null>(null);
  const [experienceTipsActions, setExperienceTipsActions] = useState<HTMLDivElement | null>(null);
  const [experienceArticle, setExperienceArticle] = useState<{ onBack: () => void }>();
  const [meetingHeader, setMeetingHeader] = useState<
    { title: string; onBack: () => void } | undefined
  >(undefined);
  const [meetingInitialId, setMeetingInitialId] = useState<string | undefined>(undefined);
  const [meetingInitialShared, setMeetingInitialShared] = useState<InitialSharedMeetingTarget | undefined>(undefined);
  const [meetingInitialTab, setMeetingInitialTab] = useState<MeetingListTab | undefined>(undefined);
  const [cloudMeetingNotifications, setCloudMeetingNotifications] = useState<{
    unreadCount: number;
    firstUnreadMeetingId: string | null;
  }>({ unreadCount: 0, firstUnreadMeetingId: null });
  const [workmateHeader, setWorkmateHeader] = useState<
    { title: string; scope?: 'internal' | 'cross_org' } | undefined
  >(undefined);
  const [workmateInitialRoomId, setWorkmateInitialRoomId] = useState<string | undefined>(undefined);
  const xiaoheiEnabled = useFeatureFlag(snapshot?.featureFlags, 'xiaohei');
  const meetingEnabled = useFeatureFlag(snapshot?.featureFlags, 'meeting');
  const workmateEnabled = useFeatureFlag(snapshot?.featureFlags, 'workmate');
  const delegateEnabled = useFeatureFlag(snapshot?.featureFlags, 'delegate');
  const fallbackView: 'home' | 'workbench' = xiaoheiEnabled ? 'home' : 'workbench';
  const [minimumStartupElapsed, setMinimumStartupElapsed] = useState(false);
  const [featureFlagsGraceElapsed, setFeatureFlagsGraceElapsed] = useState(false);
  const featureFlagsReady = snapshot?.featureFlagsReady !== false;
  const waitingForInitialFeatureFlags = Boolean(
    snapshot?.user && !featureFlagsReady && !featureFlagsGraceElapsed,
  );
  const startupVisible =
    previewStartupScreen ||
    !minimumStartupElapsed ||
    !snapshot ||
    snapshot.startup.status === 'initializing' ||
    waitingForInitialFeatureFlags;
  const autoFallbackFromHomeRef = useRef(false);
  const workbenchUserInteractedRef = useRef(false);
  useEffect(() => {
    if (view !== 'meeting') setMeetingHeader(undefined);
    if (view !== 'workmate') setWorkmateHeader(undefined);
    window.motusWindow?.reportActiveView?.(view);
  }, [view]);
  useEffect(() => {
    if (view === 'home') {
      workbenchUserInteractedRef.current = false;
      if (xiaoheiEnabled) autoFallbackFromHomeRef.current = false;
      return;
    }
    if (view !== 'workbench' || history.pages.length > 1) {
      autoFallbackFromHomeRef.current = false;
    }
  }, [history.pages.length, view, xiaoheiEnabled]);
  useEffect(() => {
    if (!delegateEnabled && browserWorkMounted) {
      setBrowserWorkMounted(false);
    }
  }, [browserWorkMounted, delegateEnabled]);
  useEffect(() => {
    if (!snapshot?.user || startupVisible) return;
    if (
      (view === 'home' && !xiaoheiEnabled) ||
      (view === 'meeting' && !meetingEnabled) ||
      (view === 'workmate' && !workmateEnabled) ||
      ((view === 'browser-work' || view === 'browser-settings') && !delegateEnabled)
    ) {
      if (view === 'home' && !xiaoheiEnabled && history.pages.length === 1 && history.index === 0) {
        autoFallbackFromHomeRef.current = true;
        workbenchUserInteractedRef.current = false;
      }
      dispatchHistory({
        type: 'remove',
        matches: (entry) =>
          (entry.view === 'home' && !xiaoheiEnabled) ||
          (entry.view === 'meeting' && !meetingEnabled) ||
          (entry.view === 'workmate' && !workmateEnabled) ||
          ((entry.view === 'browser-work' || entry.view === 'browser-settings') && !delegateEnabled),
        fallback: { view: fallbackView },
      });
    }
  }, [
    delegateEnabled,
    fallbackView,
    history.index,
    history.pages.length,
    meetingEnabled,
    snapshot?.user,
    startupVisible,
    view,
    workmateEnabled,
    xiaoheiEnabled,
  ]);
  useEffect(() => {
    if (!snapshot?.user || startupVisible || !xiaoheiEnabled || !autoFallbackFromHomeRef.current) return;
    autoFallbackFromHomeRef.current = false;
    if (
      !workbenchUserInteractedRef.current &&
      view === 'workbench' &&
      history.pages.length === 1 &&
      history.index === 0
    ) {
      dispatchHistory({ type: 'reset', initial: { view: 'home' } });
    }
  }, [history.index, history.pages.length, snapshot?.user, startupVisible, view, xiaoheiEnabled]);
  const navigateToTip = useCallback((tipId?: string) => {
    dispatchHistory(tipId ? { type: 'open', page: { view: 'experience-tips', tipId } } : { type: 'back-to-tips' });
  }, []);
  const navigateToTipsFilter = useCallback(
    (filter: { tagId?: string; featureTarget?: import('../shared/experience-tips').ExperienceTagTarget } | null) => {
      dispatchHistory({
        type: 'open',
        page: {
          view: 'experience-tips',
          ...(filter?.tagId ? { tagId: filter.tagId } : {}),
          ...(filter?.featureTarget ? { featureTarget: filter.featureTarget } : {}),
        },
      });
    },
    [],
  );
  const openExperienceFeature = useCallback(
    async (target: import('../shared/experience-tips').ExperienceTagTarget) => {
      if (target.type === 'plugin') {
        if (target.id === LEGACY_AGENT_HARNESS_PLUGIN_ID) {
          dispatchHistory({ type: 'open', page: { view: 'agent-settings' } });
          return;
        }
        dispatchHistory({ type: 'open', page: { view: 'plugins', pluginId: target.id, query: '' } });
        return;
      }
      if (target.type === 'workbench') {
        if (window.motusSeed) {
          try {
            const snap = (await window.motusSeed.workbenchCall({ type: 'snapshot' })) as {
              manifest?: { apps?: Array<{ id: string; cloud?: { workbenchId?: string } | null }> };
              apps?: Array<{ id: string; cloud?: { workbenchId?: string } | null }>;
            };
            const apps = snap.manifest?.apps ?? snap.apps ?? [];
            const matched = apps.find((app) => app.id === target.id || app.cloud?.workbenchId === target.id);
            if (matched) {
              setWorkbenchMounted(true);
              dispatchHistory({ type: 'open', page: { view: 'workbench' } });
              window.dispatchEvent(new CustomEvent('seed:workbench:select-app', { detail: { appId: matched.id } }));
              return;
            }
            const opened = await window.motusSeed.workbenchCall<{ appId: string }>({
              type: 'cloud.open_shared',
              workbenchId: target.id,
            });
            if (opened?.appId) {
              setWorkbenchMounted(true);
              dispatchHistory({ type: 'open', page: { view: 'workbench' } });
              window.dispatchEvent(new CustomEvent('seed:workbench:select-app', { detail: { appId: opened.appId } }));
              return;
            }
          } catch {
            // Fall back to opening the workbench view.
          }
        }
        setWorkbenchMounted(true);
        dispatchHistory({ type: 'open', page: { view: 'workbench' } });
        return;
      }
      if (target.id === 'meeting' && meetingEnabled) {
        dispatchHistory({ type: 'open', page: { view: 'meeting' } });
      } else if (target.id === 'workbench') {
        setWorkbenchMounted(true);
        dispatchHistory({ type: 'open', page: { view: 'workbench' } });
      } else if (target.id === 'plugins') {
        dispatchHistory({ type: 'open', page: { view: 'plugins', query: '' } });
      } else if (target.id === 'xiaohei' && xiaoheiEnabled) {
        dispatchHistory({ type: 'open', page: { view: 'home' } });
      } else if (target.id === 'workmate' && workmateEnabled) {
        dispatchHistory({ type: 'open', page: { view: 'workmate' } });
      } else if (target.id === 'delegate' && delegateEnabled) {
        dispatchHistory({ type: 'open', page: { view: 'browser-work' } });
      } else if (target.id === 'obsidian') {
        dispatchHistory({ type: 'open', page: { view: 'plugins', query: 'obsidian' } });
      }
    },
    [delegateEnabled, meetingEnabled, workmateEnabled, xiaoheiEnabled],
  );
  const [pluginSearchResults, setPluginSearchResults] = useState<{
    query: string;
    page: SeedCatalogPage;
    error?: string;
  }>();
  const [pluginSearchLoading, setPluginSearchLoading] = useState(false);
  const currentPluginQuery = useRef('');
  currentPluginQuery.current = pluginQuery.trim();
  const [pluginNavigation, setPluginNavigation] = useState<PluginHeaderNavigation>();
  const navigationEntries = useSyncExternalStore(pluginSidebar.subscribe, pluginSidebar.snapshot);
  const navigationUser = useRef<string | null>(null);
  useEffect(() => {
    if (!snapshot) return;
    const user = snapshot.user?.id ?? null;
    if (navigationUser.current !== null && navigationUser.current !== user) {
      workbenchUserInteractedRef.current = false;
      autoFallbackFromHomeRef.current = Boolean(user && fallbackView === 'workbench' && !xiaoheiEnabled);
      dispatchHistory({ type: 'reset', initial: { view: fallbackView } });
    }
    navigationUser.current = user;
  }, [fallbackView, snapshot, xiaoheiEnabled]);

  const activeOrganizationIdSnapshot = snapshot?.activeOrganizationId ?? null;
  const workbenchOrgResolving = Boolean(
    snapshot?.user &&
      !activeOrganizationIdSnapshot &&
      snapshot.installedPluginsStatus === 'loading' &&
      snapshot.pluginCatalogStatus !== 'error',
  );
  const switchingOrganization = busy === 'switch-organization';
  const workbenchTransitioning = workbenchOrgResolving || switchingOrganization;
  const workbenchScopeKey = activeOrganizationIdSnapshot ? `org:${activeOrganizationIdSnapshot}` : 'default';
  const previousActiveOrgIdRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (workbenchTransitioning) return;
    workbenchSidebar.setScope(workbenchScopeKey);
  }, [workbenchTransitioning, workbenchScopeKey]);
  useEffect(() => {
    const previousOrgId = previousActiveOrgIdRef.current;
    previousActiveOrgIdRef.current = activeOrganizationIdSnapshot;
    if (previousOrgId === undefined || previousOrgId === activeOrganizationIdSnapshot) return;
    const isStaleOrgPluginPage = (entry: AppPage) => {
      if (entry.view !== 'plugins' || !entry.pluginId) return false;
      const parsed = parseOrgPluginInstanceId(entry.pluginId);
      return Boolean(parsed && parsed.organizationId !== activeOrganizationIdSnapshot);
    };
    if (isStaleOrgPluginPage(page)) {
      dispatchHistory({ type: 'open', page: { view: 'plugins', query: '' } });
    }
    dispatchHistory({ type: 'remove', matches: isStaleOrgPluginPage });
  }, [activeOrganizationIdSnapshot, page]);

  usePluginFrontends(snapshot);
  useEffect(() => pluginSidebar.onOpen((route) => {
    dispatchHistory({ type: 'open', page: { view: 'plugin-view', pluginRoute: route } });
  }), []);
  useEffect(() => pluginSidebar.onOpenSettings((pluginId, target) => {
    dispatchHistory({ type: 'open', page: { view: 'plugins', pluginId, settingsTarget: target, query: '' } });
  }), []);
  useEffect(() => pluginSidebar.onOpenWorkbench(async (workbenchId) => {
    if (!window.motusSeed) return false;
    let res: { appId: string } | undefined;
    try {
      res = await window.motusSeed.workbenchCall<{ appId: string }>({
        type: 'cloud.open_shared',
        workbenchId,
      });
    } catch (error) {
      throw new Error(userFacingErrorMessage(error));
    }
    if (!res?.appId) return false;
    await workbenchSidebar.refresh();
    dispatchHistory({ type: 'open', page: { view: 'workbench' } });
    workbenchSidebar.dispatchAction({ type: 'select', appId: res.appId });
    return true;
  }), []);
  useEffect(() => pluginSidebar.onOpenMeeting(async (meetingId) => {
    if (!meetingEnabled) return false;
    setMeetingInitialId(undefined);
    setMeetingInitialShared({ provider: 'edge', remoteId: meetingId });
    dispatchHistory({ type: 'open', page: { view: 'meeting' } });
    return true;
  }), [meetingEnabled]);
  useEffect(() => {
    const onOpenSharedMeeting = (event: Event) => {
      if (!meetingEnabled) return;
      const detail = (event as CustomEvent<{ provider?: 'edge' | 'cloud'; meetingId?: string }>).detail;
      const meetingId = typeof detail?.meetingId === 'string' ? detail.meetingId.trim() : '';
      if (!meetingId) return;
      const provider = detail?.provider === 'cloud' ? 'cloud' : 'edge';
      setMeetingInitialId(undefined);
      setMeetingInitialShared({ provider, remoteId: meetingId });
      dispatchHistory({ type: 'open', page: { view: 'meeting' } });
    };
    window.addEventListener('seed:open-shared-meeting', onOpenSharedMeeting);
    return () => window.removeEventListener('seed:open-shared-meeting', onOpenSharedMeeting);
  }, [meetingEnabled]);

  const refreshCloudMeetingNotifications = useCallback(async () => {
    if (!snapshot?.user || !meetingEnabled || !window.motusSeed?.meetingCloud) {
      setCloudMeetingNotifications({ unreadCount: 0, firstUnreadMeetingId: null });
      return;
    }
    try {
      const res = await window.motusSeed.meetingCloud<{
        items?: Array<{ id: string; meeting_id: string; read_at: string | null }>;
        unread_count?: number;
      }>({ type: 'notifications.list', limit: 20 });
      const unreadItems = (Array.isArray(res?.items) ? res.items : []).filter((item) => !item.read_at);
      setCloudMeetingNotifications({
        unreadCount: Number(res?.unread_count ?? unreadItems.length),
        firstUnreadMeetingId: unreadItems.length === 1 ? unreadItems[0]!.meeting_id : null,
      });
    } catch {
      // Ignore offline/network errors
    }
  }, [meetingEnabled, snapshot?.user?.id]);

  useEffect(() => {
    void refreshCloudMeetingNotifications();
  }, [refreshCloudMeetingNotifications]);

  useEffect(() => {
    if (!window.motusSeed || !snapshot?.user || !meetingEnabled) return;
    return window.motusSeed.subscribe((event) => {
      if (event.type === 'meeting.shared.changed') {
        void refreshCloudMeetingNotifications();
      }
    });
  }, [meetingEnabled, refreshCloudMeetingNotifications, snapshot?.user?.id]);
  useEffect(() => pluginSidebar.onRemove((key) => {
    dispatchHistory({ type: 'remove', matches: (page) => page.view === 'plugin-view' && page.pluginRoute.key === key });
  }), []);

  useEffect(() => {
    if (!window.motusSeed) return;
    return window.motusSeed.subscribe((event) => {
      if (event.type === 'home.changed' || event.type === 'workbench.bundle_published') {
        void workbenchSidebar.refresh();
      } else if (event.type === 'home.navigate') {
        const target = event.target;
        if (target.destination === 'workbench') {
          void workbenchSidebar.refresh().finally(() => {
            dispatchHistory({ type: 'open', page: { view: 'workbench' } });
            if (target.appId) {
              const effectiveProfile =
                target.profile ?? (target.handoffPrompt?.trim() ? ('workbench-copilot' as const) : undefined);
              workbenchSidebar.dispatchAction({
                type: 'select',
                appId: target.appId,
                ...(effectiveProfile ? { assistantProfile: effectiveProfile } : {}),
                ...(target.handoffPrompt?.trim() ? { handoffPrompt: target.handoffPrompt.trim() } : {}),
              });
            }
          });
        } else if (target.destination === 'workmate') {
          if (target.roomId) setWorkmateInitialRoomId(target.roomId);
          dispatchHistory({ type: 'open', page: { view: 'workmate' } });
        } else if (target.destination === 'meeting') {
          if (target.meetingId) setMeetingInitialId(target.meetingId);
          dispatchHistory({ type: 'open', page: { view: 'meeting' } });
        } else if (target.destination === 'browser-work') {
          if (target.tabId) {
            void window.motusSeed.browserWorkTabSwitch(target.tabId);
          }
          dispatchHistory({ type: 'open', page: { view: 'browser-work' } });
        }
      }
    });
  }, []);

  useEffect(() => {
    setPluginNavigation(undefined);
  }, [view, pluginRoute, selectedPluginId, pluginSettingsTarget]);
  const currentNavigationEntry = navigationEntries.find((entry) => entry.key === pluginRoute?.key);
  const routePluginEnabled = snapshot?.plugins.some((plugin) => plugin.id === pluginRoute?.pluginId && plugin.enabled && plugin.status === 'ready');
  useEffect(() => {
    if (pluginRoute && snapshot && !routePluginEnabled) {
      dispatchHistory({ type: 'remove', matches: (page) => page.view === 'plugin-view' && page.pluginRoute.pluginId === pluginRoute.pluginId });
    }
  }, [pluginRoute, snapshot, routePluginEnabled]);
  const updatingAllPlugins = snapshot?.pluginUpdates?.running ?? false;
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    try {
      const saved = Number(window.localStorage.getItem(sidebarWidthStorageKey) ?? defaultSidebarWidth);
      return Number.isFinite(saved) ? clampSidebarWidth(saved) : defaultSidebarWidth;
    } catch {
      return defaultSidebarWidth;
    }
  });
  const pluginSearchRef = useRef<HTMLInputElement>(null);
  const handledNavigationId = useRef('');
  const notifiedLowDiskSession = useRef('');
  const [meetingLive, setMeetingLive] = useState<{ status: 'recording' | 'paused'; durationMs: number } | null>(null);
  const isMac = window.motusWindow.platform === 'darwin';
  const isWindows = window.motusWindow.platform === 'win32';

  useEffect(() => {
    if (!xiaoheiEnabled) {
      registerHomeNavigateHandler(null);
      return;
    }
    registerHomeNavigateHandler(() => {
      dispatchHistory({ type: 'open', page: { view: 'home' } });
    });
    return () => registerHomeNavigateHandler(null);
  }, [xiaoheiEnabled]);

  useEffect(() => {
    const scopeKey = `${snapshot?.user?.id ?? 'anon'}:${snapshot?.activeOrganizationId ?? ''}`;
    setHomePersonalActiveScope(scopeKey);
  }, [snapshot?.activeOrganizationId, snapshot?.user?.id]);

  useEffect(() => {
    if (!meetingEnabled) {
      setMeetingLive(null);
      return;
    }
    const api = window.motusSeed;
    if (!api) return;
    const applySnap = (snap: { activeMeeting: { meeting: { status: string; duration_ms: number } } | null } | null) => {
      const m = snap?.activeMeeting?.meeting;
      if (m && (m.status === 'recording' || m.status === 'paused')) {
        setMeetingLive({ status: m.status, durationMs: m.duration_ms });
      } else {
        setMeetingLive(null);
      }
    };
    void api.meetingSnapshot().then(applySnap).catch(() => undefined);
    return api.subscribe((event) => {
      if (event.type === 'meeting.live') applySnap(event.snapshot);
    });
  }, [meetingEnabled]);

  useEffect(() => {
    const api = window.motusSeed;
    if (!api || !delegateEnabled) return undefined;
    return api.subscribe((event) => {
      if (event.type === 'browser_work.open_settings') {
        dispatchHistory({ type: 'open', page: { view: 'browser-settings' } });
      } else if (event.type === 'browser_work.open_plugins') {
        dispatchHistory({ type: 'open', page: { view: 'plugins', query: '' } });
      } else if (event.type === 'browser_work.trigger_extension') {
        pluginBrowserExtensions.triggerAction(event.actionKey);
      }
    });
  }, [delegateEnabled]);

  useEffect(() => {
    if (resizingSidebar) return;
    try {
      window.localStorage.setItem(sidebarWidthStorageKey, String(sidebarWidth));
    } catch {
      // The current session can still resize the sidebar when storage is unavailable.
    }
  }, [resizingSidebar, sidebarWidth]);

  useEffect(() => {
    const startupTimer = window.setTimeout(() => setMinimumStartupElapsed(true), minimumStartupDurationMs);
    const flagsGraceTimer = window.setTimeout(
      () => setFeatureFlagsGraceElapsed(true),
      featureFlagsGraceDurationMs,
    );
    return () => {
      window.clearTimeout(startupTimer);
      window.clearTimeout(flagsGraceTimer);
    };
  }, []);

  useEffect(() => {
    const request = snapshot?.navigationRequest;
    if (!request || request.id === handledNavigationId.current) return;
    if (request.destination === 'diagnostics') {
      handledNavigationId.current = request.id;
      openDiagnosticDialog(request.action);
      return;
    }
    const isLegacyAgentHarnessTarget =
      request.destination === 'plugins' &&
      (request.pluginId === LEGACY_AGENT_HARNESS_PLUGIN_ID ||
        (!request.pluginId && request.query === LEGACY_AGENT_HARNESS_PLUGIN_ID));
    if (
      (request.destination === 'home' ||
        request.destination === 'agent-settings' ||
        isLegacyAgentHarnessTarget ||
        request.destination === 'experience-tips' ||
        request.destination === 'shortcuts' ||
        request.destination === 'activity' ||
        request.destination === 'workbench' ||
        request.destination === 'workmate' ||
        request.destination === 'meeting' ||
        request.destination === 'browser-work') &&
      !snapshot?.user
    ) {
      return;
    }
    handledNavigationId.current = request.id;
    if (request.destination === 'home') {
      if (xiaoheiEnabled) dispatchHistory({ type: 'open', page: { view: 'home' } });
    } else if (request.destination === 'agent-settings' || isLegacyAgentHarnessTarget) {
      dispatchHistory({ type: 'open', page: { view: 'agent-settings' } });
    } else if (request.destination === 'plugins') {
      dispatchHistory({ type: 'open', page: { view: 'plugins', pluginId: request.pluginId || undefined, query: request.query || '' } });
      if (!request.pluginId) window.setTimeout(() => pluginSearchRef.current?.focus(), 0);
    } else if (request.destination === 'meeting') {
      if (meetingEnabled) {
        if (request.meetingId && request.provider) {
          setMeetingInitialId(undefined);
          setMeetingInitialShared({ provider: request.provider, remoteId: request.meetingId });
        } else if (request.meetingId) {
          setMeetingInitialShared(undefined);
          setMeetingInitialId(request.meetingId);
        }
        dispatchHistory({ type: 'open', page: { view: 'meeting' } });
      }
    } else if (request.destination === 'workmate') {
      if (workmateEnabled) {
        if (request.roomId) setWorkmateInitialRoomId(request.roomId);
        dispatchHistory({ type: 'open', page: { view: 'workmate' } });
      }
    } else if (request.destination === 'workbench') {
      dispatchHistory({ type: 'open', page: { view: 'workbench' } });
      if (request.importArchivePath) {
        workbenchSidebar.dispatchAction({ type: 'import', archivePath: request.importArchivePath });
      } else if (request.create) {
        workbenchSidebar.dispatchAction({ type: 'create' });
      } else if (request.appId) {
        workbenchSidebar.dispatchAction({
          type: 'select',
          appId: request.appId,
          ...(request.profile ? { assistantProfile: request.profile } : {}),
        });
      }
    } else if (request.destination === 'shortcuts') {
      dispatchHistory({ type: 'open', page: { view: 'shortcuts' } });
    } else if (request.destination === 'activity') {
      dispatchHistory({ type: 'open', page: { view: 'activity' } });
    } else if (request.destination === 'browser-work') {
      if (delegateEnabled) {
        if (request.tabId) {
          void window.motusSeed.browserWorkTabSwitch(request.tabId);
        }
        dispatchHistory({ type: 'open', page: { view: 'browser-work' } });
      }
    } else {
      navigateToTip(request.tipId);
    }
  }, [delegateEnabled, meetingEnabled, navigateToTip, openDiagnosticDialog, snapshot?.navigationRequest, snapshot?.user, workmateEnabled, xiaoheiEnabled]);

  useEffect(() => {
    const query = pluginQuery.trim();
    if (!query || !window.motusSeed) {
      setPluginSearchResults(undefined);
      setPluginSearchLoading(false);
      return;
    }
    let active = true;
    setPluginSearchLoading(true);
    const timer = window.setTimeout(() => {
      void window.motusSeed
        .searchPluginCatalog(query)
        .then((plugins) => {
          if (active) setPluginSearchResults({ query, page: plugins });
        })
        .catch((reason) => {
          if (active) setPluginSearchResults({ query, page: { items: [] }, error: userFacingErrorMessage(reason) });
        })
        .finally(() => {
          if (active) setPluginSearchLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [pluginQuery, snapshot?.activeOrganizationId]);

  useEffect(() => {
    const audio = snapshot?.audio;
    if (!audio?.lowDiskSpace) {
      if (!audio || audio.state === 'idle') notifiedLowDiskSession.current = '';
      return;
    }
    const key = audio.sessionId || 'active';
    if (notifiedLowDiskSession.current === key) return;
    notifiedLowDiskSession.current = key;
    toast.warning(t('notifications.audioLowDiskSpace'), { id: 'seed-audio-low-disk-space' });
  }, [snapshot?.audio, t]);

  useEffect(() => {
    if (view !== 'home') {
      setCanReturnFromPersonal(false);
      setPendingHomeQuickAsk(false);
    }
  }, [view]);

  const modalOverlayOpen =
    profileEditing ||
    diagnosticDialog.open ||
    changelogOpen ||
    Boolean(snapshot?.whatsNew) ||
    Boolean(snapshot?.announcements?.length);

  useEffect(() => {
    if (startupVisible || !snapshot?.user || !xiaoheiEnabled || modalOverlayOpen) return;
    if (!shortcutBindings.openPersonalAgent || view === 'home') return;

    const handleOpenPersonalAgent = (eventLike: KeyboardEventLike, prevent?: () => void) => {
      if (isShortcutRecordingActive() || eventLike.repeat) return;
      if (!matchesShortcut(eventLike, shortcutBindings.openPersonalAgent, snapshot.platform)) return;
      prevent?.();
      setCanReturnFromPersonal(true);
      setPendingHomeQuickAsk(true);
      dispatchHistory({ type: 'open', page: { view: 'home' } });
    };

    const onKeyDown = (event: KeyboardEvent) => {
      handleOpenPersonalAgent(event, () => {
        event.preventDefault();
        event.stopPropagation();
      });
    };

    const onIframeShortcut = (event: Event) => {
      const detail = (event as CustomEvent<KeyboardEventLike>).detail;
      if (detail && typeof detail.key === 'string') {
        handleOpenPersonalAgent(detail);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('seed:workbench-shortcut-keydown', onIframeShortcut);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('seed:workbench-shortcut-keydown', onIframeShortcut);
    };
  }, [
    modalOverlayOpen,
    shortcutBindings.openPersonalAgent,
    snapshot?.platform,
    snapshot?.user,
    startupVisible,
    view,
    xiaoheiEnabled,
  ]);

  const globalToaster = (
    <Toaster
      theme={resolvedTheme}
      contentInsetLeft={snapshot?.startup.status === 'ready' && snapshot.user && !sidebarCollapsed ? sidebarWidth : 0}
    />
  );
  const diagnosticPackageDialog = (
    <DiagnosticPackageDialog
      open={diagnosticDialog.open}
      mode={diagnosticDialog.mode}
      uploading={busy === 'upload-logs'}
      exporting={busy === 'export-logs'}
      uploadProgress={logUploadProgress}
      onClose={() => setDiagnosticDialog((current) => ({ ...current, open: false }))}
      onUploadLogs={(range) =>
        run('upload-logs', (api) => api.uploadLogs(range), t('notifications.logsUploaded'))
      }
      onExportLogs={(range) =>
        run('export-logs', (api) => api.exportLogs(range), t('notifications.logsExported'))
      }
      onCancelUploadLogs={cancelLogUpload}
    />
  );
  if (startupVisible)
    return (
      <>
        <main className="relative grid h-full seed-full-motion:animate-[fade_.3s_ease_both] place-content-center justify-items-center bg-[var(--startup-surface)] text-foreground">
          <WindowChrome />
          <div className="seed-full-motion:animate-[seedWake_.8s_cubic-bezier(.2,.8,.2,1)_both]">
            <ShimmerIcon baseClassName="opacity-55" delay={0} overlayClassName="brightness-0 invert opacity-90">
              <AppLogo />
            </ShimmerIcon>
          </div>
        </main>
        {globalToaster}
      </>
    );

  if (!snapshot.user)
    return (
      <>
        <LoginPage
          appName={snapshot.appName}
          status={snapshot.auth.status}
          error={snapshot.auth.error ? userFacingErrorMessage(snapshot.auth.error) : undefined}
          busy={Boolean(busy)}
          cancelling={busy === 'cancel-sign-in'}
          onSignIn={() => void run('sign-in', (api) => api.signIn())}
          onCancel={() => void run('cancel-sign-in', (api) => api.cancelSignIn())}
        />
        {globalToaster}
        {diagnosticPackageDialog}
      </>
    );

  const catalogById = new Map(snapshot.catalogPlugins.map((plugin) => [plugin.id, plugin]));
  const plugins = snapshot.plugins.map((plugin) => {
    const catalog = catalogById.get(plugin.id);
    if (plugin.status !== 'incompatible' || !catalog) return plugin;
    return {
      ...plugin,
      name: catalog.name,
      iconDataUrl: catalog.iconUrl ?? plugin.iconDataUrl,
      iconDarkDataUrl: catalog.iconUrl ? catalog.iconDarkUrl : plugin.iconDarkDataUrl,
    };
  });
  const isPlatformStaff = snapshot.user?.role === 'admin' || snapshot.user?.role === 'developer';
  const activeOrganization =
    snapshot.activeOrganization ??
    (snapshot.activeOrganizationId
      ? (snapshot.catalogOrganizations?.find((org) => org.id === snapshot.activeOrganizationId) ?? {
          id: snapshot.activeOrganizationId,
          name: snapshot.activeOrganizationId,
        })
      : null);
  const searchQuery = pluginQuery.trim();
  const currentSearch = pluginSearchResults?.query === searchQuery ? pluginSearchResults : undefined;
  const catalogPlugins = searchQuery ? (currentSearch?.page.items ?? []) : (snapshot.catalogPlugins ?? []);
  const catalogLoading = searchQuery
    ? !currentSearch || (pluginSearchLoading && !currentSearch.page.items.length)
    : snapshot.pluginCatalogStatus === 'loading';
  const rawCatalogError = searchQuery ? currentSearch?.error : snapshot.pluginCatalogError;
  const catalogError = rawCatalogError ? userFacingErrorMessage(rawCatalogError) : undefined;
  const pluginUpdateCount = countAvailablePluginUpdates(plugins, snapshot.catalogPlugins ?? []);
  const updateAllPlugins = async () => {
    if (
      updatingAllPlugins ||
      busy ||
      Object.values(pluginInstallProgress).some((progress) => progress.phase !== 'completed')
    )
      return;
    await run('plugin-update-all', (api) => api.updateAllPlugins());
  };
  const selectedPlugin =
    plugins.find((plugin) => plugin.id === selectedPluginId) ??
    catalogPlugins.find((plugin) => plugin.id === selectedPluginId);
  const refreshPlugins = async (announce: boolean) => {
    const refreshed = await run(
      'plugin-catalog-refresh',
      (api) => api.refreshPluginCatalog(),
      announce ? t('notifications.catalogRefreshed') : undefined,
    );
    const query = pluginQuery.trim();
    if (!refreshed || !query || !window.motusSeed) return;
    setPluginSearchLoading(true);
    try {
      const page = await window.motusSeed.searchPluginCatalog(query);
      if (currentPluginQuery.current === query) setPluginSearchResults({ query, page });
    } catch (reason) {
      if (currentPluginQuery.current === query)
        setPluginSearchResults({ query, page: { items: [] }, error: userFacingErrorMessage(reason) });
    } finally {
      if (currentPluginQuery.current === query) setPluginSearchLoading(false);
    }
  };
  const loadMoreCatalog = async () => {
    if (!window.motusSeed) return;
    const query = pluginQuery.trim();
    if (!query) {
      await run('plugin-catalog-load-more', (api) => api.loadMorePluginCatalog());
      return;
    }
    const cursor = currentSearch?.page.nextCursor;
    if (!cursor || pluginSearchLoading) return;
    setPluginSearchLoading(true);
    try {
      const page = await window.motusSeed.searchPluginCatalog(query, cursor);
      if (currentPluginQuery.current !== query) return;
      setPluginSearchResults((current) =>
        current?.query === query
          ? {
              query,
              page: {
                items: [...current.page.items, ...page.items],
                ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
              },
            }
          : current,
      );
    } catch (reason) {
      if (currentPluginQuery.current === query)
        toast.error(userFacingErrorMessage(reason), { id: 'seed-plugin-search-more-error' });
    } finally {
      if (currentPluginQuery.current === query) setPluginSearchLoading(false);
    }
  };
  const backToPlugins = () => dispatchHistory({ type: 'open', page: { view: 'plugins' } });
  const isHistoryPageAvailable = (candidate: AppPage) => {
    if (candidate.view === 'home') return xiaoheiEnabled;
    if (candidate.view === 'meeting') return meetingEnabled;
    if (candidate.view === 'workmate') return workmateEnabled;
    if (candidate.view === 'browser-work' || candidate.view === 'browser-settings') return delegateEnabled;
    if (candidate.view !== 'plugin-view') return true;
    const route = candidate.pluginRoute;
    const pluginReady = snapshot.plugins.some(
      (plugin) => plugin.id === route.pluginId && plugin.enabled && plugin.status === 'ready',
    );
    return pluginReady && navigationEntries.some((entry) => entry.key === route.key);
  };
  const backFromSettings = () =>
    dispatchHistory({
      type: 'exit-settings',
      fallback: { view: fallbackView },
      available: isHistoryPageAvailable,
    });
  const returnFromPersonalAgent = () => {
    setCanReturnFromPersonal(false);
    dispatchHistory({
      type: 'step',
      direction: -1,
      available: isHistoryPageAvailable,
    });
  };
  const navigate = (view: Exclude<View, 'plugin-view'>) => dispatchHistory({ type: 'open', page: { view } });
  const windowNavigation = isWindows ? null : (
    <WindowNavigation
      className={isMac
        ? 'absolute left-[84px] top-[8px] z-[70]'
        : 'absolute left-2 top-[8px] z-[70] col-start-2 col-end-3'}
      showSidebarToggle={isMac || sidebarCollapsed}
      collapsed={sidebarCollapsed}
      onToggle={() => setSidebarCollapsed((collapsed) => !collapsed)}
    />
  );

  const routePlugin = view === 'plugin-view' ? plugins.find((plugin) => plugin.id === pluginRoute?.pluginId) : undefined;
  const resolvedPluginPageTitle = currentNavigationEntry?.title ?? pluginRoute?.title;
  const appHeader = (
    <AppHeader
      sidebarCollapsed={sidebarCollapsed}
      view={view}
      selectedPlugin={view === 'plugin-view' ? routePlugin : selectedPlugin}
      pluginNavigation={pluginNavigation}
      pageTitle={resolvedPluginPageTitle}
      refreshing={busy === 'plugin-catalog-refresh'}
      workbenchLoading={workbenchTransitioning}
      enterpriseCloudActive={Boolean(snapshot?.enterpriseCloudActive)}
      onBackToPlugins={backToPlugins}
      onRefreshPlugins={() => void refreshPlugins(true)}
      onEditProfile={() => setProfileEditing(true)}
      onAddCredits={() => void run('open-personal-wallet', (api) => api.openPersonalWallet())}
      homeActionsRef={setHomeActions}
      workmateActionsRef={setWorkmateActions}
      meetingActionsRef={setMeetingActions}
      browserWorkHeaderRef={setBrowserWorkHeader}
      experienceTipsActionsRef={setExperienceTipsActions}
      experienceArticle={experienceArticle}
      meetingHeader={meetingHeader}
      workmateHeader={workmateHeader}
      activityActions={
        view === 'activity' ? (
          <ActivityActions
            uploading={busy === 'upload-logs'}
            exporting={busy === 'export-logs'}
            uploadProgress={logUploadProgress}
            onClear={() => void run('clear-audit', (api) => api.clearAudit(), t('notifications.activityCleared'))}
            onOpenDiagnosticDialog={openDiagnosticDialog}
            onUploadLogs={(range) =>
              run('upload-logs', (api) => api.uploadLogs(range), t('notifications.logsUploaded'))
            }
            onExportLogs={(range) =>
              run('export-logs', (api) => api.exportLogs(range), t('notifications.logsExported'))
            }
            onCancelUploadLogs={cancelLogUpload}
          />
        ) : undefined
      }
    />
  );

  // Disable sidebar CSS transition while dragging, under reduced motion, or when native
  // WebContentsView-backed Delegate (`browser-work`) is active so native view bounds never
  // lag behind a 240ms renderer CSS animation.
  const disableSidebarTransition = resizingSidebar || reducedMotion || view === 'browser-work';

  return (
    <>
      <div
        className={`seed-app-shell relative grid h-full text-foreground ${resizingSidebar ? 'select-none' : ''}`}
        data-sidebar-transition={disableSidebarTransition ? 'instant' : undefined}
        style={{
          gridTemplateColumns: sidebarCollapsed ? '0px minmax(0,1fr)' : `${sidebarWidth}px minmax(0,1fr)`,
          transition: disableSidebarTransition
            ? 'none'
            : 'grid-template-columns 240ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <WindowChrome
          shellMenu={
            isWindows
              ? {
                  sidebarCollapsed,
                  onToggleSidebar: () => setSidebarCollapsed((collapsed) => !collapsed),
                  appName: snapshot.appName,
                  appVersion: snapshot.appVersion,
                  architecture: snapshot.architecture,
                  onNavigate: navigate,
                  onOpenDiagnostic: openDiagnosticDialog,
                }
              : undefined
          }
        />
        <Sidebar
          collapsed={sidebarCollapsed}
          resizing={resizingSidebar || view === 'browser-work'}
          width={sidebarWidth}
          view={view}
          selectedNavigationKey={pluginRoute?.key}
          snapshot={snapshot}
          resolvedTheme={resolvedTheme}
          loggingOut={busy === 'logout'}
          pluginUpdateCount={pluginUpdateCount + Number(obsidian.updateAvailable)}
          experienceTipCount={experienceTipCounts ? experienceTipCounts.articles + experienceTipCounts.my_submissions : undefined}
          meetingShareCount={cloudMeetingNotifications.unreadCount}
          onNavigate={navigate}
          onBackFromSettings={backFromSettings}
          onOpenPlugin={(entry) => pluginSidebar.open(entry.key)}
          onShowPluginUpdates={() => dispatchHistory({ type: 'open', page: { view: 'plugins', query: '' } })}
          onShowSharedMeetings={() => {
            if (cloudMeetingNotifications.firstUnreadMeetingId) {
              setMeetingInitialId(undefined);
              setMeetingInitialShared({
                provider: 'cloud',
                remoteId: cloudMeetingNotifications.firstUnreadMeetingId,
              });
            } else {
              setMeetingInitialTab('shared');
            }
            dispatchHistory({ type: 'open', page: { view: 'meeting' } });
            setCloudMeetingNotifications({ unreadCount: 0, firstUnreadMeetingId: null });
            void window.motusSeed?.meetingCloud?.({ type: 'notifications.mark_read' }).catch(() => undefined);
          }}
          activeOrganization={activeOrganization}
          organizations={isPlatformStaff ? snapshot.catalogOrganizations : undefined}
          switchingOrganization={switchingOrganization}
          workbenchLoading={workbenchTransitioning}
          xiaoheiEnabled={xiaoheiEnabled}
          meetingEnabled={meetingEnabled}
          workmateEnabled={workmateEnabled}
          delegateEnabled={delegateEnabled}
          meetingLive={meetingLive}
          onSelectOrganization={(organizationId) => {
            if (switchingOrganization) return;
            const targetOrg = snapshot.catalogOrganizations?.find((org) => org.id === organizationId);
            const targetName = targetOrg?.name ?? organizationId;
            void run(
              'switch-organization',
              async (api) => {
                await api.setActiveOrganization(organizationId);
                workbenchSidebar.setScope(`org:${organizationId}`);
                await workbenchSidebar.refresh();
              },
              targetOrg ? t('nav.organizationSwitched', { name: targetOrg.name }) : t('notifications.settingUpdated'),
              {
                loadingMessage: t('nav.switchingOrganization', { name: targetName }),
                toastId: 'seed-switch-organization',
              },
            );
          }}
          onLogout={() => void run('logout', (api) => api.logout())}
          onDownloadUpdate={() => void run('update-download', (api) => api.downloadUpdate())}
          onInstallUpdate={() => void run('update-install', (api) => api.installUpdate())}
          onOpenPersonalWallet={() => void run('open-personal-wallet', (api) => api.openPersonalWallet())}
          onToggle={() => setSidebarCollapsed(true)}
        />
        {!sidebarCollapsed && <SidebarResizeHandle width={sidebarWidth} onResize={setSidebarWidth} onDragChange={setResizingSidebar} />}
        <section
          className={`seed-page-frame col-start-2 grid min-h-0 min-w-0 ${isWindows ? 'grid-rows-[minmax(0,1fr)]' : 'grid-rows-[44px_minmax(0,1fr)]'} pr-2 pb-2 ${sidebarCollapsed ? 'pl-2' : 'pl-0'}`}
          style={{
            transition: disableSidebarTransition
              ? 'none'
              : 'padding-left 240ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          {!isWindows && appHeader}
          <div
            className="seed-inset-canvas relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-[12px] border border-[var(--seed-canvas-border)] bg-[var(--seed-canvas-bg)] shadow-[var(--seed-canvas-shadow)]"
            onPointerDownCapture={() => {
              if (view === 'workbench') workbenchUserInteractedRef.current = true;
            }}
            onKeyDownCapture={() => {
              if (view === 'workbench') workbenchUserInteractedRef.current = true;
            }}
          >
            {isWindows && appHeader}
            {view === 'workbench' && workbenchTransitioning && (
              <main
                data-slot="workbench-org-resolving"
                className="relative z-10 flex flex-1 min-h-0 min-w-0 flex-col bg-[var(--seed-canvas-bg)]"
              >
                <WorkbenchHomeSkeleton label={t('workbench.loading')} />
              </main>
            )}
            {workbenchMounted && !workbenchTransitioning && (
              <div
                data-slot="workbench-view-host"
                data-state={view === 'workbench' ? 'active' : 'hidden'}
                role={view === 'workbench' ? 'main' : undefined}
                aria-hidden={view !== 'workbench' || undefined}
                inert={view !== 'workbench' ? true : undefined}
                className={
                  view === 'workbench'
                    ? 'relative z-10 flex flex-1 flex-col min-h-0 min-w-0 overflow-hidden'
                    : 'pointer-events-none opacity-0 [contain:strict] absolute inset-0 z-0 overflow-hidden'
                }
              >
                <PluginToolDisplayNamesProvider
                  displayNames={snapshot.agentToolDisplayNames}
                  toolMeta={snapshot.agentToolMeta}
                  plugins={snapshot.plugins}
                  developerMode={snapshot.pluginDevelopmentEnabled}
                >
                  <WorkbenchPage
                    key={`${snapshot.user.id}:${workbenchScopeKey}`}
                    resolvedTheme={resolvedTheme}
                    themeRevision={themeRevision}
                    plugins={plugins}
                    activeOrganizationName={activeOrganization?.name ?? null}
                    defaultApprovalMode={snapshot.agentApprovalMode ?? 'request_approval'}
                    workmateEnabled={workmateEnabled}
                    canPublishOfficialTemplates={isPlatformStaff}
                    onOpenWorkbenchThemes={() => {
                      setFocusThemesSectionSeq((seq) => seq + 1);
                      dispatchHistory({ type: 'open', page: { view: 'plugins', query: '' } });
                    }}
                    onNavigateApp={(input) => {
                      if (input.target === 'home') {
                        if (xiaoheiEnabled) dispatchHistory({ type: 'open', page: { view: 'home' } });
                      } else if (input.target === 'meeting') {
                        if (meetingEnabled) dispatchHistory({ type: 'open', page: { view: 'meeting' } });
                      } else if (input.target === 'plugin' && input.pluginId) {
                        dispatchHistory({
                          type: 'open',
                          page: { view: 'plugins', pluginId: input.pluginId, query: '' },
                        });
                      } else if (input.target === 'workbench') {
                        dispatchHistory({ type: 'open', page: { view: 'workbench' } });
                        if (input.appId) {
                          workbenchSidebar.dispatchAction({ type: 'select', appId: input.appId });
                        }
                      }
                    }}
                    active={view === 'workbench'}
                  />
                </PluginToolDisplayNamesProvider>
              </div>
            )}
            {browserWorkMounted && delegateEnabled && (
              <div
                data-slot="browser-work-view-host"
                data-state={view === 'browser-work' ? 'active' : 'hidden'}
                role={view === 'browser-work' ? 'main' : undefined}
                aria-hidden={view !== 'browser-work' || undefined}
                inert={view !== 'browser-work' ? true : undefined}
                className={
                  view === 'browser-work'
                    ? 'relative z-10 flex flex-1 flex-col min-h-0 min-w-0 overflow-hidden'
                    : 'pointer-events-none opacity-0 [contain:strict] absolute inset-0 z-0 overflow-hidden'
                }
              >
                <BrowserWorkPage
                  active={view === 'browser-work'}
                  headerContainer={browserWorkHeader}
                  modalOccluded={Boolean(profileEditing || changelogOpen || diagnosticDialog.open)}
                />
              </div>
            )}
            {view === 'home' && xiaoheiEnabled && (
              <main className="relative z-10 flex flex-1 min-h-0 min-w-0 overflow-hidden bg-[var(--seed-canvas-bg)]">
                <PluginToolDisplayNamesProvider
                  displayNames={snapshot.agentToolDisplayNames}
                  toolMeta={snapshot.agentToolMeta}
                  plugins={snapshot.plugins}
                  developerMode={snapshot.pluginDevelopmentEnabled}
                >
                  <HomePage
                    snapshot={snapshot}
                    resolvedTheme={resolvedTheme}
                    actionsContainer={homeActions}
                    autoOpenTyping={pendingHomeQuickAsk}
                    onAutoOpenTypingHandled={() => setPendingHomeQuickAsk(false)}
                    onReturnToPreviousView={canReturnFromPersonal ? returnFromPersonalAgent : undefined}
                    onOpenWorkbench={(appId, handoffPrompt, profile) => {
                      dispatchHistory({ type: 'open', page: { view: 'workbench' } });
                      if (appId) {
                        const effectiveProfile =
                          profile ?? (handoffPrompt?.trim() ? ('workbench-copilot' as const) : undefined);
                        workbenchSidebar.dispatchAction({
                          type: 'select',
                          appId,
                          ...(effectiveProfile ? { assistantProfile: effectiveProfile } : {}),
                          ...(handoffPrompt?.trim() ? { handoffPrompt: handoffPrompt.trim() } : {}),
                        });
                      }
                    }}
                    onOpenWorkmate={(roomId) => {
                      if (!workmateEnabled) return;
                      if (roomId) setWorkmateInitialRoomId(roomId);
                      dispatchHistory({ type: 'open', page: { view: 'workmate' } });
                    }}
                    onOpenMeeting={(meetingId) => {
                      if (!meetingEnabled) return;
                      if (meetingId) setMeetingInitialId(meetingId);
                      dispatchHistory({ type: 'open', page: { view: 'meeting' } });
                    }}
                    onOpenBrowserWork={
                      delegateEnabled
                        ? (tabId) => {
                            if (tabId) {
                              void window.motusSeed.browserWorkTabSwitch(tabId);
                            }
                            dispatchHistory({ type: 'open', page: { view: 'browser-work' } });
                          }
                        : undefined
                    }
                  />
                </PluginToolDisplayNamesProvider>
              </main>
            )}
            {view === 'workmate' && workmateEnabled && (
              <main className="relative z-10 flex flex-1 min-h-0 min-w-0 overflow-hidden bg-[var(--seed-canvas-bg)]">
                <WorkmatePage
                  snapshot={snapshot}
                  resolvedTheme={resolvedTheme}
                  actionsContainer={workmateActions}
                  onHeaderChange={setWorkmateHeader}
                  initialRoomId={workmateInitialRoomId}
                  onClearInitialRoomId={() => setWorkmateInitialRoomId(undefined)}
                />
              </main>
            )}
            {view === 'meeting' && meetingEnabled && (
              <main className="relative z-10 flex flex-1 min-h-0 min-w-0 overflow-hidden bg-[var(--seed-canvas-bg)]">
                <MeetingPage
                  actionsContainer={meetingActions}
                  onHeaderChange={setMeetingHeader}
                  initialMeetingId={meetingInitialId}
                  onClearInitialMeetingId={() => setMeetingInitialId(undefined)}
                  initialSharedMeeting={meetingInitialShared}
                  onClearInitialSharedMeeting={() => setMeetingInitialShared(undefined)}
                  initialTab={meetingInitialTab}
                  onClearInitialTab={() => setMeetingInitialTab(undefined)}
                  onOpenPlugin={(pluginId) =>
                    dispatchHistory({
                      type: 'open',
                      page: { view: 'plugins', ...(pluginId ? { pluginId } : {}), query: '' },
                    })
                  }
                />
              </main>
            )}
            {view !== 'workbench' && view !== 'meeting' && view !== 'home' && view !== 'workmate' && view !== 'browser-work' && (
              <main
                className={`relative z-10 flex-1 min-h-0 min-w-0 overflow-auto scroll-pb-6 bg-[var(--seed-canvas-bg)] px-8 max-[980px]:px-6 ${
                  view === 'plugin-view' ? 'py-5' : 'pt-0 pb-5'
                }`}
              >
                {view === 'plugin-view' && pluginRoute && routePluginEnabled && (
                  <PluginViewSurface pluginId={pluginRoute.pluginId} target={pluginRoute} onNavigationChange={setPluginNavigation} />
                )}
            {view === 'plugins' && (
              <PluginsPage
                appName={snapshot.appName}
                plugins={plugins}
                connections={snapshot.connections}
                catalogPlugins={catalogPlugins}
                catalogLabels={snapshot.catalogPlugins.flatMap((plugin) => plugin.labels)}
                catalogOrganizations={snapshot.catalogPlugins.flatMap((plugin) =>
                  plugin.visibility === 'organization' && plugin.organization ? [plugin.organization] : [],
                )}
                installedLoading={
                  snapshot.installedPluginsStatus === 'loading' && snapshot.pluginCatalogStatus !== 'error'
                }
                installedError={
                  snapshot.installedPluginsStatus === 'error' ||
                  (snapshot.installedPluginsStatus === 'loading' && snapshot.pluginCatalogStatus === 'error')
                }
                catalogLoading={catalogLoading}
                catalogError={catalogError}
                selectedPlugin={selectedPlugin}
                settingsTarget={pluginSettingsTarget}
                pluginNavigation={pluginNavigation}
                onNavigationChange={setPluginNavigation}
                query={pluginQuery}
                searchRef={pluginSearchRef}
                busy={busy}
                updateCount={pluginUpdateCount}
                updatesBusy={updatingAllPlugins}
                onUpdateAll={() => void updateAllPlugins()}
                obsidian={obsidian}
                installProgress={pluginInstallProgress}
                hasMore={searchQuery ? Boolean(currentSearch?.page.nextCursor) : Boolean(snapshot.catalogNextCursor)}
                loadingMore={pluginQuery.trim() ? pluginSearchLoading : busy === 'plugin-catalog-load-more'}
                onQueryChange={(query) => dispatchHistory({ type: 'search', query })}
                onLoadMore={() => void loadMoreCatalog()}
                onSelectPlugin={(id) => dispatchHistory({ type: 'open', page: { view: 'plugins', pluginId: id } })}
                onInstall={(id, version) =>
                  void run(
                    `plugin-install-${id}`,
                    (api) => api.installPlugin(id, version),
                    t('notifications.pluginInstalled'),
                  )
                }
                onCancelInstall={(id) => void cancelPluginInstall(id)}
                onUninstall={(id) =>
                  void run(
                    `plugin-uninstall-${id}`,
                    (api) => api.uninstallPlugin(id),
                    t('notifications.pluginUninstalled'),
                  )
                }
                focusThemesSectionSeq={focusThemesSectionSeq}
                themeBindings={snapshot.themeBindings}
                resolvedTheme={resolvedTheme}
                onApplyThemeBinding={(target, selection, switchAppearance) =>
                  void run(
                    'theme-binding',
                    (api) => api.setThemeBinding(target, selection, switchAppearance),
                    t('notifications.themeApplied'),
                  )
                }
                onResetThemes={() =>
                  void run('theme-reset', (api) => api.resetThemes(), t('notifications.themeReset'))
                }
                onOpenPluginTips={(pluginId) =>
                  navigateToTipsFilter({ featureTarget: { type: 'plugin', id: pluginId } })
                }
              />
            )}
            {view === 'activity' && (
              <ActivityPage
                entries={snapshot.audit}
                appName={snapshot.appName}
                plugins={plugins}
                agentToolDisplayNames={snapshot.agentToolDisplayNames}
                agentToolMeta={snapshot.agentToolMeta}
                catalogPlugins={snapshot.catalogPlugins}
                developerMode={snapshot.pluginDevelopmentEnabled}
              />
            )}
            {view === 'experience-tips' && (
              <ExperienceTipsPage
                key={`${snapshot.user.id}:${snapshot.activeOrganizationId ?? ''}`}
                dark={resolvedTheme === 'dark'}
                actionsContainer={experienceTipsActions}
                counts={experienceTipCounts}
                onRefreshCounts={refreshExperienceTipCounts}
                onViewActivity={markExperienceTipActivitySeen}
                onArticleChange={setExperienceArticle}
                articleId={page.view === 'experience-tips' ? page.tipId : undefined}
                tagId={page.view === 'experience-tips' ? page.tagId : undefined}
                featureTarget={page.view === 'experience-tips' ? page.featureTarget : undefined}
                onFilterChange={navigateToTipsFilter}
                onOpenFeature={(target) => void openExperienceFeature(target)}
                onArticleNavigate={navigateToTip}
                currentUserAvatarUrl={snapshot.user.avatarDataUrl}
              />
            )}
            {view === 'agent-settings' && (
              <AgentSettingsPage
                resolvedTheme={resolvedTheme}
                delegateEnabled={delegateEnabled}
                builtinTerminalEnabled={snapshot.builtinTerminalEnabled}
                builtinTerminalBusy={busy === 'builtin-terminal'}
                onBuiltinTerminalChange={() =>
                  void run(
                    'builtin-terminal',
                    (api) => api.setBuiltinTerminalEnabled(!snapshot.builtinTerminalEnabled),
                    t('notifications.settingUpdated'),
                  )
                }
                agentApprovalMode={snapshot.agentApprovalMode ?? 'request_approval'}
                agentApprovalModeBusy={busy === 'agent-approval-mode'}
                onAgentApprovalModeChange={(mode) =>
                  void run(
                    'agent-approval-mode',
                    (api) => api.setAgentApprovalMode(mode),
                    t('notifications.settingUpdated'),
                  )
                }
              />
            )}
            {view === 'browser-settings' && delegateEnabled && <BrowserSettingsPage />}
            {view === 'external-agent-settings' && (
              <ExternalAgentSettingsPage
                workbenchMcpEnabled={Boolean(snapshot.workbenchMcpEnabled)}
                workbenchMcpBusy={busy === 'workbench-mcp'}
                onWorkbenchMcpChange={() =>
                  void run(
                    'workbench-mcp',
                    (api) => api.setWorkbenchMcpEnabled(!snapshot.workbenchMcpEnabled),
                    t('notifications.settingUpdated'),
                  )
                }
              />
            )}
            {view === 'plugin-settings' && (
              <PluginSettingsPage
                catalog={snapshot.catalogPlugins}
                busy={Boolean(busy)}
                autoUpdatePlugins={snapshot.autoUpdatePlugins}
                pluginDevelopmentEnabled={snapshot.pluginDevelopmentEnabled}
                onPluginDevelopmentChange={() =>
                  void run('plugin-development', (api) =>
                    api.setPluginDevelopmentEnabled(!snapshot.pluginDevelopmentEnabled),
                  )
                }
                onAutoUpdatePluginsChange={() =>
                  void run('plugin-auto-update', (api) => api.setAutoUpdatePlugins(!snapshot.autoUpdatePlugins))
                }
                onListOrphanedPluginData={() => run('plugin-data-scan', (api) => api.listOrphanedPluginData())}
                onResetOrphanedPluginData={async (ids) => {
                  const result = await run('plugin-data-reset', (api) => api.resetOrphanedPluginData(ids));
                  if (!result) return false;
                  const feedback = pluginDataCleanupFeedback(result);
                  toast[feedback.tone](t(feedback.key), { id: 'seed-plugin-data-reset-result' });
                  return true;
                }}
              />
            )}
            {view === 'settings' && (
              <SettingsPage
                snapshot={snapshot}
                themePreference={themePreference}
                themeBindings={snapshot.themeBindings}
                onThemeBindingChange={(target, selection) =>
                  void run(
                    `theme-binding-${target}`,
                    (api) => api.setThemeBinding(target, selection),
                    t('notifications.settingUpdated'),
                  )
                }
                onResetThemes={() =>
                  void run('theme-reset', (api) => api.resetThemes(), t('notifications.themeReset'))
                }
                reducedMotionPreference={reducedMotionPreference}
                onReducedMotionChange={setReducedMotionPreference}
                resolvedTheme={resolvedTheme}
                onThemeChange={(preference) =>
                  void run(
                    'theme-preference',
                    (api) => api.setThemePreference(preference),
                    t('notifications.settingUpdated'),
                  )
                }
                onPreventSystemSleepChange={() =>
                  void run(
                    'prevent-system-sleep',
                    (api) => api.setPreventSystemSleep(!snapshot.preventSystemSleep),
                    t('notifications.settingUpdated'),
                  )
                }
                onTelemetryChange={() =>
                  void run(
                    'telemetry-enabled',
                    (api) => api.setTelemetryEnabled(!snapshot.telemetryEnabled),
                    t('notifications.settingUpdated'),
                  )
                }
                onLaunchAtLoginChange={() =>
                  void run(
                    'login-item',
                    (api) => api.setLaunchAtLogin(!snapshot.launchAtLogin),
                    t('notifications.settingUpdated'),
                  )
                }
                onCheckForUpdates={() =>
                  void run('update-check', (api) => api.checkForUpdates(), t('settings.updateCurrent'))
                }
                onDownloadUpdate={() => void run('update-download', (api) => api.downloadUpdate())}
                onInstallUpdate={() => void run('update-install', (api) => api.installUpdate())}
                onOpenChangelog={() => setChangelogOpen(true)}
              />
            )}
            {view === 'notifications' && (
              <NotificationSettingsPage
                preferences={snapshot.notifications}
                systemNotificationsEnabled={snapshot.systemNotificationsEnabled}
                xiaoheiEnabled={xiaoheiEnabled}
                workmateEnabled={workmateEnabled}
                delegateEnabled={delegateEnabled}
                busy={busy === 'system-notifications' || busy === 'notification-preferences'}
                onUpdatePreferences={(patch) =>
                  void run('notification-preferences', (api) => api.setNotificationPreferences(patch))
                }
                onSystemNotificationsChange={() =>
                  void run('system-notifications', (api) =>
                    api.setSystemNotificationsEnabled(!snapshot.systemNotificationsEnabled),
                  )
                }
              />
            )}
            {view === 'shortcuts' && (
              <ShortcutsPage platform={snapshot.platform} xiaoheiEnabled={xiaoheiEnabled} />
            )}
            {view === 'usage' && <UsagePage plugins={plugins} user={snapshot.user} />}
              </main>
            )}
          </div>
        </section>
        {windowNavigation}
      </div>
      {globalToaster}
      {diagnosticPackageDialog}
      {profileEditing && <ProfileEditDialog user={snapshot.user} onClose={() => setProfileEditing(false)} />}
      {!profileEditing && (Boolean(snapshot.whatsNew) || changelogOpen) && (
        <WhatsNewDialog
          open
          mode={snapshot.whatsNew && !changelogOpen ? 'upgrade' : 'history'}
          whatsNew={snapshot.whatsNew}
          currentVersion={snapshot.appVersion}
          locale={locale}
          onClose={() => setChangelogOpen(false)}
          onDismissUpgrade={(version) => void window.motusSeed?.dismissWhatsNew?.(version)}
          onReadChangelog={() => window.motusSeed.readChangelog()}
          onOpenUrl={(url) => void window.motusSeed?.openChangelogUrl?.(url)}
        />
      )}
      {!!snapshot.announcements?.length && !profileEditing && !snapshot.whatsNew && !changelogOpen && (
        <AnnouncementDialog announcements={snapshot.announcements} locale={locale} />
      )}
    </>
  );
}

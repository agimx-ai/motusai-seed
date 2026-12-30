import {
  AlertTriangle,
  CopyPlus,
  Crosshair,
  Database,
  Loader2,
  Plug,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { Button, DialogContent, DialogDescription, DialogRoot, DialogTitle, Input, Tooltip, useReducedMotion } from '@motus-ai/seed-sdk/react';
import {
  WORKBENCH_COPILOT_REFERENCE_MAX_ITEMS,
  type NormalizedWorkbenchCopilotReference,
  type SeedAppImportInspection,
  type WorkbenchAppMeta,
  type WorkbenchGitCommit,
  type WorkbenchThemeBinding,
} from '@motus-ai/seed-sdk/workbench/contracts';
import type { BuiltinAgentApprovalMode, WorkbenchAssistantProfile } from '../../shared/agent-runtime';
import type { SeedInstalledPlugin, WorkbenchBuildAttachment } from '../../shared/contracts';
import type {
  WorkbenchExternalDebugSession,
  WorkbenchPublishedBundle,
  WorkbenchRuntimeErrorReport,
  WorkbenchSeedAppProgress,
  WorkbenchSeedAppProgressStage,
  WorkbenchSnapshot,
  WorkbenchVerifyPublishResponse,
  WorkbenchWebSnapshotPayload,
} from '../../shared/workbench';
import { getLiquidGlassFloatingStyle } from '../components/LiquidGlass';
import { WorkbenchCopilotAvatar } from '../features/workbench/WorkbenchAssistantIcon';
import {
  WorkbenchAssistantPanel,
  type CopilotCorner,
  type WorkbenchPendingDraft,
  type WorkbenchPendingPrompt,
} from '../features/workbench/WorkbenchAssistantPanel';
import { WorkbenchCloudModal } from '../features/workbench/WorkbenchCloudModal';
import { WorkbenchTemplateGalleryDialog } from '../features/workbench/WorkbenchTemplateGalleryDialog';
import { SeedAppProgressBar } from '../features/workbench/SeedAppProgressBar';
import { WorkbenchImportDialog } from '../features/workbench/WorkbenchImportDialog';
import { WorkbenchPropertiesDialog } from '../features/workbench/WorkbenchPropertiesDialog';
import { WorkbenchHistoryPopover } from '../features/workbench/WorkbenchHistoryPopover';
import { WorkbenchThemePopover } from '../features/workbench/WorkbenchThemePopover';
import { WorkbenchGeneratingCanvas } from '../features/workbench/WorkbenchGeneratingCanvas';
import { WorkbenchHomeSkeleton } from '../features/workbench/WorkbenchHomeSkeleton';
import { WorkbenchNewHero } from '../features/workbench/WorkbenchNewHero';
import {
  WorkbenchPreviewStage,
  type WorkbenchPreviewDevice,
  type WorkbenchPreviewOrientation,
  type WorkbenchPreviewZoom,
} from '../features/workbench/WorkbenchPreviewStage';
import { WorkbenchSandboxFrame } from '../features/workbench/WorkbenchSandboxFrame';
import {
  buildAdaptiveAiCursors,
  encodePromptWithCanvasSelections,
  type WorkbenchCanvasAiActivity,
  type WorkbenchCanvasRect,
  type WorkbenchCanvasSelection,
} from '../features/workbench/workbench-canvas-context';
import type { WorkbenchAgentActivityEvent } from '../features/workbench/workbench-chat-transport';
import {
  assistantScopeKey,
  clearAppComposerState,
  writeAssistantBuildMode,
  writeAssistantModel,
  writeAssistantThinking,
  writeComposerDraft,
} from '../features/workbench/workbench-composer-store';
import {
  buildWorkbenchMentionCandidates,
  deriveWorkbenchInitialAppName,
  type CloudWorkbenchMentionSummary,
} from '../features/workbench/workbench-mentions';
import {
  isPublishedCloudWorkbench,
  workbenchSidebar,
  type WorkbenchPopoverAnchor,
} from '../features/workbench/workbench-sidebar-store';
import {
  formatShortcutTooltip,
  isShortcutRecordingActive,
  matchesShortcut,
  useKeyboardShortcuts,
  type KeyboardEventLike,
} from '../hooks/use-keyboard-shortcuts';
import { userFacingErrorMessage } from '../lib/errors';

type WorkbenchPageProps = {
  resolvedTheme: 'light' | 'dark';
  themeRevision?: number;
  plugins?: readonly SeedInstalledPlugin[];
  activeOrganizationName?: string | null;
  defaultApprovalMode?: BuiltinAgentApprovalMode;
  workmateEnabled?: boolean;
  canPublishOfficialTemplates?: boolean;
  onOpenWorkbenchThemes?: () => void;
  onNavigateApp?: (input: {
    target: 'home' | 'workbench' | 'meeting' | 'plugin';
    appId?: string;
    pluginId?: string;
    view?: string;
    params?: Record<string, unknown>;
  }) => void;
  onOpenAssistant?: (input: { prompt?: string; context?: Record<string, unknown> }) => void;
  active?: boolean;
};

const EMPTY_CANVAS_SELECTIONS: readonly WorkbenchCanvasSelection[] = [];

const BUILDER_PANEL_STORAGE_KEY = 'seed.workbench.builderPanelWidth.v1';
const COPILOT_DOCK_STORAGE_KEY = 'seed.workbench.copilotDockMode.v1';
const COPILOT_CORNER_STORAGE_KEY = 'seed.workbench.copilotCorner.v1';
const COPILOT_PANEL_WIDTH_STORAGE_KEY = 'seed.workbench.copilotPanelWidth.v1';
const EDIT_VIEWPORT_STORAGE_KEY = 'motusai.workbench.editViewport.v1';
const BUILDER_PANEL_DEFAULT_WIDTH = 360;

type WorkbenchEditViewportState = {
  device: WorkbenchPreviewDevice;
  zoom: WorkbenchPreviewZoom;
  orientation: WorkbenchPreviewOrientation;
};

const DEFAULT_EDIT_VIEWPORT: WorkbenchEditViewportState = {
  device: 'desktop',
  zoom: 'auto',
  orientation: 'portrait',
};

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    if (
      typeof localStorage.getItem !== 'function' ||
      typeof localStorage.setItem !== 'function' ||
      typeof localStorage.removeItem !== 'function'
    ) {
      return null;
    }
    return localStorage;
  } catch {
    return null;
  }
}

function isValidPreviewDevice(v: unknown): v is WorkbenchPreviewDevice {
  return v === 'desktop' || v === 'tablet' || v === 'mobile';
}

function isValidPreviewZoom(v: unknown): v is WorkbenchPreviewZoom {
  return v === 'auto' || (typeof v === 'number' && Number.isFinite(v) && v >= 0.25 && v <= 2);
}

function isValidPreviewOrientation(v: unknown): v is WorkbenchPreviewOrientation {
  return v === 'portrait' || v === 'landscape';
}

function isDefaultEditViewport(entry: WorkbenchEditViewportState): boolean {
  return (
    entry.device === DEFAULT_EDIT_VIEWPORT.device &&
    entry.zoom === DEFAULT_EDIT_VIEWPORT.zoom &&
    entry.orientation === DEFAULT_EDIT_VIEWPORT.orientation
  );
}

function readStoredEditViewports(): Record<string, WorkbenchEditViewportState> {
  const storage = getSafeLocalStorage();
  if (!storage) return {};
  try {
    const raw = storage.getItem(EDIT_VIEWPORT_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const next: Record<string, WorkbenchEditViewportState> = {};
    for (const [appId, val] of Object.entries(parsed)) {
      if (!appId || !val || typeof val !== 'object' || Array.isArray(val)) continue;
      const rec = val as Record<string, unknown>;
      const entry: WorkbenchEditViewportState = {
        device: isValidPreviewDevice(rec.device) ? rec.device : DEFAULT_EDIT_VIEWPORT.device,
        zoom: isValidPreviewZoom(rec.zoom) ? rec.zoom : DEFAULT_EDIT_VIEWPORT.zoom,
        orientation: isValidPreviewOrientation(rec.orientation) ? rec.orientation : DEFAULT_EDIT_VIEWPORT.orientation,
      };
      if (!isDefaultEditViewport(entry)) {
        next[appId] = entry;
      }
    }
    return next;
  } catch {
    return {};
  }
}

function writeStoredEditViewports(map: Record<string, WorkbenchEditViewportState>): void {
  const storage = getSafeLocalStorage();
  if (!storage) return;
  try {
    const keys = Object.keys(map);
    if (keys.length === 0) {
      storage.removeItem(EDIT_VIEWPORT_STORAGE_KEY);
    } else {
      storage.setItem(EDIT_VIEWPORT_STORAGE_KEY, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
}
const BUILDER_PANEL_MIN_WIDTH = 300;
const BUILDER_PANEL_MAX_WIDTH = 560;
const STAGE_MIN_WIDTH = 360;

function clampBuilderPanelWidth(width: number, splitContainerWidth?: number): number {
  const safeMax =
    splitContainerWidth && splitContainerWidth > 0
      ? Math.min(BUILDER_PANEL_MAX_WIDTH, Math.max(BUILDER_PANEL_MIN_WIDTH, Math.floor(splitContainerWidth - STAGE_MIN_WIDTH)))
      : BUILDER_PANEL_MAX_WIDTH;
  return Math.max(BUILDER_PANEL_MIN_WIDTH, Math.min(safeMax, Math.round(width)));
}

function readStoredPanelWidth(storageKey: string): number {
  try {
    const saved = Number(window.localStorage.getItem(storageKey) ?? BUILDER_PANEL_DEFAULT_WIDTH);
    return Number.isFinite(saved) ? clampBuilderPanelWidth(saved) : BUILDER_PANEL_DEFAULT_WIDTH;
  } catch {
    return BUILDER_PANEL_DEFAULT_WIDTH;
  }
}

function readStoredCopilotCorner(): CopilotCorner {
  try {
    const raw = window.localStorage.getItem(COPILOT_CORNER_STORAGE_KEY);
    if (raw === 'top-left' || raw === 'top-right' || raw === 'bottom-left' || raw === 'bottom-right') {
      return raw;
    }
  } catch {
    // Ignore storage failures.
  }
  return 'bottom-right';
}

function readStoredCopilotDocked(): boolean {
  try {
    return window.localStorage.getItem(COPILOT_DOCK_STORAGE_KEY) === 'docked';
  } catch {
    return false;
  }
}

function beginPanelWidthDrag(
  startEvent: React.PointerEvent<HTMLDivElement>,
  containerEl: HTMLDivElement | null,
  currentWidth: number,
  setWidth: (width: number) => void,
  setResizing: (active: boolean) => void,
): void {
  if (startEvent.button !== 0) return;
  startEvent.preventDefault();
  const startX = startEvent.clientX;
  const containerWidth = containerEl?.clientWidth;
  const startWidth = clampBuilderPanelWidth(currentWidth, containerWidth);
  setResizing(true);

  const handleMove = (event: PointerEvent) => {
    const currentContainerWidth = containerEl?.clientWidth ?? containerWidth;
    const deltaX = startX - event.clientX;
    setWidth(clampBuilderPanelWidth(startWidth + deltaX, currentContainerWidth));
  };

  const finish = () => {
    setResizing(false);
    window.removeEventListener('pointermove', handleMove);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
  };

  window.addEventListener('pointermove', handleMove);
  window.addEventListener('pointerup', finish);
  window.addEventListener('pointercancel', finish);
}

function deriveInitialAppName(prompt: string, fallback = '新微应用'): string {
  return deriveWorkbenchInitialAppName(prompt, fallback);
}

function resolvePendingAskLayout(
  appId: string,
  snap: WorkbenchSnapshot | null,
): 'centered' | 'docked' | null {
  if (!appId || !snap?.pendingAskAppIds?.includes(appId)) return null;
  return snap.unbuiltAppIds?.includes(appId) ? 'centered' : 'docked';
}

function isCenteredUnbuiltApp(appId: string, snap: WorkbenchSnapshot | null): boolean {
  if (!appId || !snap?.unbuiltAppIds?.includes(appId)) return false;
  if (snap.externalDebugSessions?.[appId]) return false;
  const entry = snap.manifest.apps.find((app) => app.id === appId);
  if (entry?.cloud?.role === 'shared') return false;
  return true;
}

/** 未开启后台运行的工作台切走后进入静音冻结宽限期，超时后自动卸载释放内存。 */
export const WORKBENCH_IDLE_GRACE_MS = 60_000;
/** 宽限期内同时保留的普通静音工作台上限，防止频繁连切导致内存激增。 */
export const MAX_GRACE_SUSPENDED_APPS = 3;

/**
 * 按最近使用时间裁剪超出宽限期上限的普通挂起工作台，保持保留项原有 DOM 顺序不变以避免 iframe 重载。
 * 当前可见、显式开启后台运行或受保护的工作台不占用宽限期名额，也不参与淘汰。
 */
export function pruneGraceSuspendedApps(
  ids: readonly string[],
  activeId: string,
  keptIds: ReadonlySet<string>,
  lastUsedOrder: ReadonlyMap<string, number>,
  maxGraceSuspended = MAX_GRACE_SUSPENDED_APPS,
): string[] {
  const deduped: string[] = [];
  for (const id of ids) {
    if (id && !deduped.includes(id)) deduped.push(id);
  }
  const evictable = deduped
    .filter((id) => id !== activeId && !keptIds.has(id))
    .sort((a, b) => (lastUsedOrder.get(a) ?? 0) - (lastUsedOrder.get(b) ?? 0));

  if (evictable.length <= maxGraceSuspended) return deduped;

  const next = [...deduped];
  while (evictable.length > maxGraceSuspended) {
    const victim = evictable.shift()!;
    const idx = next.indexOf(victim);
    if (idx >= 0) next.splice(idx, 1);
  }
  return next;
}

export function WorkbenchPage({
  resolvedTheme,
  themeRevision = 0,
  plugins,
  activeOrganizationName = null,
  defaultApprovalMode = 'request_approval',
  workmateEnabled = true,
  canPublishOfficialTemplates = false,
  onOpenWorkbenchThemes,
  onNavigateApp,
  onOpenAssistant,
  active = true,
}: WorkbenchPageProps) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const sidebarState = useSyncExternalStore(workbenchSidebar.subscribe, workbenchSidebar.snapshot);
  const backgroundRunAppIds = sidebarState.backgroundRunAppIds;
  const backgroundRunSet = useMemo(() => new Set(backgroundRunAppIds), [backgroundRunAppIds]);
  const [snapshot, setSnapshot] = useState<WorkbenchSnapshot | null>(null);
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const [cloudMentionWorkbenches, setCloudMentionWorkbenches] = useState<{
    owned: CloudWorkbenchMentionSummary[];
    shared: CloudWorkbenchMentionSummary[];
    providerPluginId?: string;
    loading: boolean;
  }>({ owned: [], shared: [], loading: false });
  const cloudMentionSeqRef = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bundlesByAppId, setBundlesByAppId] = useState<Record<string, WorkbenchPublishedBundle>>({});
  const bundleLoadSeqByAppRef = useRef<Record<string, number>>({});
  const deletingAppIdsRef = useRef<Set<string>>(new Set());
  const [mountedAppIds, setMountedAppIds] = useState<string[]>([]);
  const mountedAppIdsRef = useRef<string[]>([]);
  const lastUsedOrderRef = useRef<Map<string, number>>(new Map());
  const lastUsedSeqRef = useRef(0);
  const mountedAppsHydratedRef = useRef(false);
  const pendingRestoreIdsRef = useRef<string[]>([]);
  const suppressedRestoreIdsRef = useRef<Set<string>>(new Set());
  const restoreTimersRef = useRef<number[]>([]);
  const idleUnloadTimersRef = useRef<Map<string, number>>(new Map());
  const currentVisibleAppIdRef = useRef('');
  const [frameReloadNonceByAppId, setFrameReloadNonceByAppId] = useState<Record<string, number>>({});
  const failedCapabilityAppIdsRef = useRef<Set<string>>(new Set());
  const [runtimeErrorsByAppId, setRuntimeErrorsByAppId] = useState<Record<string, WorkbenchRuntimeErrorReport>>({});
  const [externalDebugSessions, setExternalDebugSessions] = useState<Record<string, WorkbenchExternalDebugSession>>({});
  const externalDebugSessionsRef = useRef<Record<string, WorkbenchExternalDebugSession>>({});
  const userBuilderOverrideByAppRef = useRef<Record<string, boolean>>({});
  const [stoppingExternalDebug, setStoppingExternalDebug] = useState(false);
  const [applyingDraft, setApplyingDraft] = useState(false);

  const resolveExternalBuilderOpen = useCallback((targetAppId: string): boolean => {
    if (!targetAppId) return true;
    const override = userBuilderOverrideByAppRef.current[targetAppId];
    if (override !== undefined) return override;
    if (workbenchSidebar.isAppRunningBuild(targetAppId)) return true;
    if (externalDebugSessionsRef.current[targetAppId]) return false;
    return true;
  }, []);

  const touchAppLastUsed = useCallback((id: string) => {
    if (!id) return;
    lastUsedSeqRef.current += 1;
    lastUsedOrderRef.current.set(id, lastUsedSeqRef.current);
  }, []);

  const collectProtectedAppIds = useCallback((ids: readonly string[]): Set<string> => {
    const clarifying = new Set(workbenchSidebar.snapshot().clarifyingAppIds);
    const protectedSet = new Set<string>();
    for (const id of ids) {
      if (
        workbenchSidebar.isAppEditing(id) ||
        workbenchSidebar.isAppRunningBuild(id) ||
        clarifying.has(id) ||
        Boolean(externalDebugSessionsRef.current[id])
      ) {
        protectedSet.add(id);
      }
    }
    return protectedSet;
  }, []);

  const collectKeptAppIds = useCallback(
    (ids: readonly string[]): Set<string> => {
      const kept = collectProtectedAppIds(ids);
      for (const id of workbenchSidebar.snapshot().backgroundRunAppIds) {
        kept.add(id);
      }
      return kept;
    },
    [collectProtectedAppIds],
  );

  const clearIdleUnloadTimer = useCallback((id: string) => {
    const timer = idleUnloadTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      idleUnloadTimersRef.current.delete(id);
    }
  }, []);

  const persistRunningAppIds = useCallback((mounted: readonly string[]) => {
    if (!mountedAppsHydratedRef.current) return;
    const combined: string[] = [];
    for (const id of [...mounted, ...pendingRestoreIdsRef.current]) {
      if (
        id &&
        workbenchSidebar.isAppBackgroundRun(id) &&
        !suppressedRestoreIdsRef.current.has(id) &&
        !combined.includes(id)
      ) {
        combined.push(id);
      }
    }
    workbenchSidebar.writePersistedMountedAppIds(combined);
  }, []);

  const loadBundleForAppRef = useRef<
    (
      appId: string,
      source?: 'published' | 'staging',
      options?: { fallbackToPublished?: boolean },
    ) => Promise<WorkbenchPublishedBundle | null>
  >(async () => null);

  // Full-canvas New Workbench hero mode & initial Stitch wireframe build transition
  const [creatingNew, setCreatingNew] = useState(() => workbenchSidebar.snapshot().creatingNew);
  const [editMode, setEditMode] = useState(() => workbenchSidebar.snapshot().editMode);
  const [scaffolding, setScaffolding] = useState(false);
  const [initialBuild, setInitialBuild] = useState<{
    appId: string;
    prompt: string;
    stageRevealed: boolean;
  } | null>(null);
  const initialBuildRef = useRef(initialBuild);
  initialBuildRef.current = initialBuild;

  const [importDraft, setImportDraft] = useState<{
    archivePath: string;
    fileName: string;
    inspection: SeedAppImportInspection | null;
  } | null>(null);
  const [inspectingSeedApp, setInspectingSeedApp] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<WorkbenchSeedAppProgress | null>(null);
  const [exportProgress, setExportProgress] = useState<{
    appId: string;
    appName: string;
    stage: WorkbenchSeedAppProgressStage;
    percent: number;
    detail?: string;
  } | null>(null);
  const exportingSeedAppRef = useRef(false);
  const [renameDraft, setRenameDraft] = useState<{ appId: string; name: string } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [deleteConfirmDraft, setDeleteConfirmDraft] = useState<{
    appId: string;
    name: string;
  } | null>(null);
  const [deletingApp, setDeletingApp] = useState(false);
  const [legacySqliteBanner, setLegacySqliteBanner] = useState<{
    appId: string;
    tables: Array<{ name: string; rowCount: number }>;
    totalRows: number;
  } | null>(null);
  const [migratingLegacySqlite, setMigratingLegacySqlite] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [themeAnchor, setThemeAnchor] = useState<WorkbenchPopoverAnchor | null>(null);
  const [templateGalleryOpen, setTemplateGalleryOpen] = useState(false);
  const [clearSampleConfirmOpen, setClearSampleConfirmOpen] = useState(false);
  const [clearingSampleData, setClearingSampleData] = useState(false);
  const [dismissingSampleBanner, setDismissingSampleBanner] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyAnchor, setHistoryAnchor] = useState<WorkbenchPopoverAnchor | null>(null);
  const [historyAppId, setHistoryAppId] = useState<string>('');
  const historyOpenRef = useRef(historyOpen);
  historyOpenRef.current = historyOpen;
  const historyAppIdRef = useRef(historyAppId);
  historyAppIdRef.current = historyAppId;
  const historyRequestSeqRef = useRef(0);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [cloudAnchor, setCloudAnchor] = useState<WorkbenchPopoverAnchor | null>(null);
  const webSnapshotCapturersRef = useRef(
    new Map<string, () => Promise<{ payload: WorkbenchWebSnapshotPayload; theme: 'light' | 'dark' }>>(),
  );
  const handleRegisterWebSnapshotCapture = useCallback(
    (
      targetAppId: string,
      capture: (() => Promise<{ payload: WorkbenchWebSnapshotPayload; theme: 'light' | 'dark' }>) | null,
    ) => {
      if (capture) webSnapshotCapturersRef.current.set(targetAppId, capture);
      else webSnapshotCapturersRef.current.delete(targetAppId);
    },
    [],
  );
  const handleCaptureWebSnapshot = useCallback(async (targetAppId: string) => {
    const capture = webSnapshotCapturersRef.current.get(targetAppId);
    if (!capture) {
      throw new Error(t('workbench.cloud.snapshotFrameNotReady', '当前工作台页面尚未就绪，请先打开页面后重试'));
    }
    return await capture();
  }, [t]);
  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [propertiesMeta, setPropertiesMeta] = useState<WorkbenchAppMeta | null>(null);
  const [propertiesDatasetDisplayNames, setPropertiesDatasetDisplayNames] = useState<Record<string, string>>({});
  const [propertiesMetaLoading, setPropertiesMetaLoading] = useState(false);
  const [propertiesCloudRefreshing, setPropertiesCloudRefreshing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{
    is_fork: boolean;
    upstream_alive: boolean;
    upstream_title: string | null;
    upstream_owner_display_name?: string | null;
    upstream_owner_username?: string | null;
    forked_from_commit_seq?: number | null;
    ahead_count: number;
    behind_count: number;
    upstream_head_commit_id: string | null;
    pending_commits: Array<{ id: string; seq: number; author_name: string; message: string }>;
  } | null>(null);
  const [adoptingUpstream, setAdoptingUpstream] = useState(false);
  const [pendingAdoptedUpstreamCommitId, setPendingAdoptedUpstreamCommitId] = useState<string | null>(null);
  const [commits, setCommits] = useState<WorkbenchGitCommit[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [restoreDataMap, setRestoreDataMap] = useState<Record<string, boolean>>({});
  const [revertingOid, setRevertingOid] = useState<string | null>(null);

  // Floating/Docked Copilot overlay (Use Mode), Docked Builder panel & Device Stage (Edit Mode)
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [copilotDocked, setCopilotDocked] = useState<boolean>(readStoredCopilotDocked);
  const [copilotCorner, setCopilotCorner] = useState<CopilotCorner>(readStoredCopilotCorner);
  const [copilotPanelWidth, setCopilotPanelWidth] = useState(() => readStoredPanelWidth(COPILOT_PANEL_WIDTH_STORAGE_KEY));
  const [resizingCopilotPanel, setResizingCopilotPanel] = useState(false);
  const [builderPanelOpen, setBuilderPanelOpen] = useState(() => workbenchSidebar.snapshot().builderPanelOpen);
  const [builderExitMounted, setBuilderExitMounted] = useState(false);
  const [copilotExitMounted, setCopilotExitMounted] = useState(false);
  const [builderPanelWidth, setBuilderPanelWidth] = useState(() => readStoredPanelWidth(BUILDER_PANEL_STORAGE_KEY));
  const [resizingBuilderPanel, setResizingBuilderPanel] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const [editViewports, setEditViewports] = useState<Record<string, WorkbenchEditViewportState>>(readStoredEditViewports);
  const [stageScale, setStageScale] = useState(1);
  const [pendingPrompt, setPendingPrompt] = useState<WorkbenchPendingPrompt | null>(null);
  const [pendingCopilotDraft, setPendingCopilotDraft] = useState<WorkbenchPendingDraft | null>(null);
  const [voiceTriggerSeq, setVoiceTriggerSeq] = useState(0);
  const { bindings: shortcutBindings } = useKeyboardShortcuts();
  const [selectMode, setSelectMode] = useState(false);
  const [canvasSelections, setCanvasSelections] = useState<WorkbenchCanvasSelection[]>([]);
  const canvasSelectionsRef = useRef<WorkbenchCanvasSelection[]>(canvasSelections);
  canvasSelectionsRef.current = canvasSelections;
  const [activeSelectionId, setActiveSelectionId] = useState<string | null>(null);
  const [focusSelectionReq, setFocusSelectionReq] = useState<{ id: string; seq: number } | null>(null);
  const [aiActivity, setAiActivity] = useState<WorkbenchCanvasAiActivity | null>(null);
  const [livePreviewMountedAppId, setLivePreviewMountedAppId] = useState<string | null>(null);
  const activeRunTargetRef = useRef<WorkbenchCanvasSelection | null>(null);
  const selectionSeqRef = useRef(0);
  const focusSeqRef = useRef(0);
  const scaffoldingAppIdRef = useRef<string | null>(null);
  const scaffoldBundleHashRef = useRef<{ appId: string; hash: string } | null>(null);
  const activitySeqRef = useRef(0);

  useEffect(() => {
    if (resizingBuilderPanel) return;
    try {
      window.localStorage.setItem(BUILDER_PANEL_STORAGE_KEY, String(builderPanelWidth));
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }, [builderPanelWidth, resizingBuilderPanel]);

  useEffect(() => {
    try {
      window.localStorage.setItem(COPILOT_DOCK_STORAGE_KEY, copilotDocked ? 'docked' : 'floating');
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }, [copilotDocked]);

  useEffect(() => {
    try {
      window.localStorage.setItem(COPILOT_CORNER_STORAGE_KEY, copilotCorner);
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }, [copilotCorner]);

  useEffect(() => {
    if (resizingCopilotPanel) return;
    try {
      window.localStorage.setItem(COPILOT_PANEL_WIDTH_STORAGE_KEY, String(copilotPanelWidth));
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }, [copilotPanelWidth, resizingCopilotPanel]);

  const startBuilderPanelResize = useCallback(
    (startEvent: React.PointerEvent<HTMLDivElement>) => {
      beginPanelWidthDrag(
        startEvent,
        splitContainerRef.current,
        builderPanelWidth,
        setBuilderPanelWidth,
        setResizingBuilderPanel,
      );
    },
    [builderPanelWidth],
  );

  const startCopilotPanelResize = useCallback(
    (startEvent: React.PointerEvent<HTMLDivElement>) => {
      beginPanelWidthDrag(
        startEvent,
        splitContainerRef.current,
        copilotPanelWidth,
        setCopilotPanelWidth,
        setResizingCopilotPanel,
      );
    },
    [copilotPanelWidth],
  );

  const activeAppIdRef = useRef('');
  const selectingAppIdRef = useRef<string | null>(null);
  const initialSnapshotAppliedRef = useRef(false);
  const pendingAskCheckSeqRef = useRef(0);
  const lastCheckedPendingAskAppRef = useRef('');
  const lastDrawerLayoutRef = useRef<{
    appId: string;
    state: 'centered' | 'open' | 'closed';
    animated: boolean;
  }>({
    appId: '',
    state: 'closed',
    animated: false,
  });

  const activeAppId = snapshot?.manifest.activeAppId || snapshot?.manifest.apps[0]?.id || '';
  activeAppIdRef.current = selectingAppIdRef.current ?? scaffoldingAppIdRef.current ?? activeAppId;

  const pluginCapabilitySignature = useMemo(() => {
    if (!plugins?.length) return '';
    return plugins
      .filter((plugin) => plugin.status === 'ready' && plugin.enabled)
      .map((plugin) => {
        const caps = (plugin.capabilities ?? [])
          .map((cap) => cap.id)
          .sort()
          .join(',');
        return `${plugin.id}@${plugin.version}:${caps}`;
      })
      .sort()
      .join('|');
  }, [plugins]);
  const prevPluginCapabilitySignatureRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevPluginCapabilitySignatureRef.current === null) {
      prevPluginCapabilitySignatureRef.current = pluginCapabilitySignature;
      return;
    }
    if (prevPluginCapabilitySignatureRef.current === pluginCapabilitySignature) return;
    prevPluginCapabilitySignatureRef.current = pluginCapabilitySignature;
    if (failedCapabilityAppIdsRef.current.size === 0) return;
    const toReload = mountedAppIdsRef.current.filter((id) => failedCapabilityAppIdsRef.current.has(id));
    if (toReload.length === 0) return;
    for (const id of toReload) failedCapabilityAppIdsRef.current.delete(id);
    setFrameReloadNonceByAppId((prev) => {
      const next = { ...prev };
      for (const id of toReload) {
        next[id] = (next[id] ?? 0) + 1;
      }
      return next;
    });
  }, [pluginCapabilitySignature]);

  const wasWorkbenchActiveRef = useRef(active);
  useEffect(() => {
    const wasActive = wasWorkbenchActiveRef.current;
    wasWorkbenchActiveRef.current = active;
    if (!active || !activeAppId) return;
    if (!failedCapabilityAppIdsRef.current.has(activeAppId)) return;
    if (!wasActive || mountedAppIdsRef.current.includes(activeAppId)) {
      failedCapabilityAppIdsRef.current.delete(activeAppId);
      setFrameReloadNonceByAppId((prev) => ({
        ...prev,
        [activeAppId]: (prev[activeAppId] ?? 0) + 1,
      }));
    }
  }, [active, activeAppId]);

  const handleCapabilityRpcState = useCallback(({ appId: targetAppId, failed }: { appId: string; failed: boolean }) => {
    if (!targetAppId) return;
    if (failed) {
      failedCapabilityAppIdsRef.current.add(targetAppId);
    } else {
      failedCapabilityAppIdsRef.current.delete(targetAppId);
    }
  }, []);

  const activeEditViewport = (activeAppId && editViewports[activeAppId]) || DEFAULT_EDIT_VIEWPORT;
  const previewDevice = activeEditViewport.device;
  const previewZoom = activeEditViewport.zoom;
  const previewOrientation = activeEditViewport.orientation;

  const updateActiveEditViewport = useCallback((patch: Partial<WorkbenchEditViewportState>) => {
    setEditViewports((prev) => {
      const targetId = activeAppIdRef.current;
      if (!targetId) return prev;
      const current = prev[targetId] ?? DEFAULT_EDIT_VIEWPORT;
      const nextEntry: WorkbenchEditViewportState = { ...current, ...patch };
      if (
        nextEntry.device === current.device &&
        nextEntry.zoom === current.zoom &&
        nextEntry.orientation === current.orientation
      ) {
        return prev;
      }
      const nextMap = { ...prev };
      if (isDefaultEditViewport(nextEntry)) {
        delete nextMap[targetId];
      } else {
        nextMap[targetId] = nextEntry;
      }
      writeStoredEditViewports(nextMap);
      return nextMap;
    });
  }, []);

  const handlePreviewDeviceChange = useCallback(
    (device: WorkbenchPreviewDevice) => {
      updateActiveEditViewport({ device });
    },
    [updateActiveEditViewport],
  );
  const handlePreviewZoomChange = useCallback(
    (zoom: WorkbenchPreviewZoom) => {
      updateActiveEditViewport({ zoom });
    },
    [updateActiveEditViewport],
  );
  const handlePreviewOrientationChange = useCallback(
    (orientation: WorkbenchPreviewOrientation) => {
      updateActiveEditViewport({ orientation });
    },
    [updateActiveEditViewport],
  );
  const activeApp = snapshot?.manifest.apps.find((app) => app.id === activeAppId);
  const heroWorkbenchCandidates = useMemo(
    () =>
      buildWorkbenchMentionCandidates({
        localApps: snapshot?.manifest.apps ?? [],
        cloudOwned: cloudMentionWorkbenches.owned,
        cloudShared: cloudMentionWorkbenches.shared,
        cloudProviderPluginId: cloudMentionWorkbenches.providerPluginId,
      }),
    [
      cloudMentionWorkbenches.owned,
      cloudMentionWorkbenches.providerPluginId,
      cloudMentionWorkbenches.shared,
      snapshot?.manifest.apps,
    ],
  );
  const assistantWorkbenchCandidates = useMemo(
    () =>
      buildWorkbenchMentionCandidates({
        localApps: snapshot?.manifest.apps ?? [],
        cloudOwned: cloudMentionWorkbenches.owned,
        cloudShared: cloudMentionWorkbenches.shared,
        cloudProviderPluginId: cloudMentionWorkbenches.providerPluginId,
        excludeAppId: activeAppId,
      }),
    [
      activeAppId,
      cloudMentionWorkbenches.owned,
      cloudMentionWorkbenches.providerPluginId,
      cloudMentionWorkbenches.shared,
      snapshot?.manifest.apps,
    ],
  );
  const effectivePendingAdoptedUpstreamCommitId =
    pendingAdoptedUpstreamCommitId ?? activeApp?.cloud?.pendingAdoptedUpstreamCommitId ?? null;
  const runtimeError = activeAppId ? (runtimeErrorsByAppId[activeAppId] ?? null) : null;
  const activeInitialBuild =
    initialBuild && (initialBuild.appId === activeAppId || scaffoldingAppIdRef.current === initialBuild.appId)
      ? initialBuild
      : null;

  const checkAndRestorePendingQuestionForApp = useCallback(
    async (appId: string, snap: WorkbenchSnapshot | null) => {
      if (!appId || typeof window.motusSeed?.workbenchBuildSession !== 'function') return;
      const seq = ++pendingAskCheckSeqRef.current;
      try {
        const session = await window.motusSeed.workbenchBuildSession({ appId });
        if (pendingAskCheckSeqRef.current !== seq) return;
        if (activeAppIdRef.current !== appId || workbenchSidebar.snapshot().creatingNew) return;
        const hasPendingAsk = Boolean(
          session?.pending_question || (session?.run?.status === 'running' && session?.run?.pending_question),
        );
        if (!hasPendingAsk) return;

        const isUnbuilt = Boolean(snap?.unbuiltAppIds?.includes(appId));
        if (isUnbuilt) {
          setInitialBuild({ appId, prompt: '', stageRevealed: false });
          workbenchSidebar.setAppClarifying(appId, true);
        } else {
          setInitialBuild(null);
          workbenchSidebar.setAppClarifying(appId, false);
        }
        setEditMode(true);
        workbenchSidebar.setEditMode(true);
        setBuilderPanelOpen(true);
      } catch {
        // Ignore transient session checks during startup or unconfigured models.
      }
    },
    [],
  );

  const refreshSnapshot = useCallback(async () => {
    setLoadError(null);
    try {
      const next = await window.motusSeed.workbenchCall<WorkbenchSnapshot>({ type: 'snapshot' });
      const pendingSelectId = selectingAppIdRef.current;
      const resolvedSnapshot =
        pendingSelectId && next.manifest.activeAppId !== pendingSelectId
          ? { ...next, manifest: { ...next.manifest, activeAppId: pendingSelectId } }
          : next;
      workbenchSidebar.syncFromSnapshot(resolvedSnapshot);
      const nextExternalSessions = resolvedSnapshot.externalDebugSessions ?? {};
      externalDebugSessionsRef.current = nextExternalSessions;
      setExternalDebugSessions(nextExternalSessions);
      for (const appId of Object.keys(userBuilderOverrideByAppRef.current)) {
        if (!nextExternalSessions[appId]) {
          delete userBuilderOverrideByAppRef.current[appId];
        }
      }
      const existingIds = new Set((resolvedSnapshot.manifest.apps ?? []).map((app) => app.id));
      pendingRestoreIdsRef.current = pendingRestoreIdsRef.current.filter((id) => existingIds.has(id));
      setMountedAppIds((prev) => {
        const filtered = prev.filter((id) => existingIds.has(id));
        return filtered.length === prev.length ? prev : filtered;
      });
      setBundlesByAppId((prev) => {
        let changed = false;
        const nextMap: Record<string, WorkbenchPublishedBundle> = {};
        for (const [id, val] of Object.entries(prev)) {
          if (existingIds.has(id)) {
            nextMap[id] = val;
          } else {
            changed = true;
          }
        }
        return changed ? nextMap : prev;
      });
      setFrameReloadNonceByAppId((prev) => {
        let changed = false;
        const nextMap: Record<string, number> = {};
        for (const [id, val] of Object.entries(prev)) {
          if (existingIds.has(id)) {
            nextMap[id] = val;
          } else {
            changed = true;
          }
        }
        return changed ? nextMap : prev;
      });
      for (const id of Object.keys(bundleLoadSeqByAppRef.current)) {
        if (!existingIds.has(id)) {
          delete bundleLoadSeqByAppRef.current[id];
        }
      }
      setRuntimeErrorsByAppId((prev) => {
        const snapshotErrors = resolvedSnapshot.lastRuntimeErrors ?? {};
        const nextMap: Record<string, WorkbenchRuntimeErrorReport> = {};
        let changed = false;
        for (const id of existingIds) {
          const fromPrev = prev[id];
          const fromSnap = snapshotErrors[id];
          if (fromSnap && (!fromPrev || fromSnap.timestamp > fromPrev.timestamp)) {
            nextMap[id] = fromSnap;
            if (!fromPrev || fromPrev.message !== fromSnap.message || fromPrev.timestamp !== fromSnap.timestamp) {
              changed = true;
            }
          } else if (fromPrev) {
            nextMap[id] = fromPrev;
          }
        }
        for (const prevId of Object.keys(prev)) {
          if (!existingIds.has(prevId)) {
            changed = true;
          }
        }
        return changed ? nextMap : prev;
      });
      setEditViewports((prev) => {
        let changed = false;
        const nextMap: Record<string, WorkbenchEditViewportState> = {};
        for (const [id, val] of Object.entries(prev)) {
          if (existingIds.has(id)) {
            nextMap[id] = val;
          } else {
            changed = true;
          }
        }
        if (!changed) return prev;
        writeStoredEditViewports(nextMap);
        return nextMap;
      });
      if (!initialSnapshotAppliedRef.current) {
        initialSnapshotAppliedRef.current = true;
        const firstAppId = resolvedSnapshot.manifest.activeAppId || resolvedSnapshot.manifest.apps[0]?.id || '';
        if (!pendingSelectId && !workbenchSidebar.snapshot().creatingNew && firstAppId) {
          const initialLayout =
            resolvedSnapshot.pendingAskAppIds !== undefined
              ? resolvePendingAskLayout(firstAppId, resolvedSnapshot)
              : null;
          const isUnbuiltCentered = isCenteredUnbuiltApp(firstAppId, resolvedSnapshot);
          if (initialLayout === 'centered' || isUnbuiltCentered) {
            if (resolvedSnapshot.pendingAskAppIds !== undefined) {
              lastCheckedPendingAskAppRef.current = firstAppId;
            }
            activeAppIdRef.current = firstAppId;
            setInitialBuild({ appId: firstAppId, prompt: '', stageRevealed: false });
            workbenchSidebar.setAppClarifying(firstAppId, true);
            setEditMode(true);
            workbenchSidebar.setEditMode(true);
            setBuilderPanelOpen(true);
          } else if (
            initialLayout === 'docked' ||
            workbenchSidebar.isAppEditing(firstAppId) ||
            workbenchSidebar.isAppRunningBuild(firstAppId)
          ) {
            if (resolvedSnapshot.pendingAskAppIds !== undefined) {
              lastCheckedPendingAskAppRef.current = firstAppId;
            }
            activeAppIdRef.current = firstAppId;
            setInitialBuild(null);
            workbenchSidebar.setAppClarifying(firstAppId, false);
            setEditMode(true);
            workbenchSidebar.setEditMode(true);
            const openBuilder = resolveExternalBuilderOpen(firstAppId);
            setBuilderPanelOpen(openBuilder);
            workbenchSidebar.setBuilderPanelOpen(openBuilder);
          } else if (resolvedSnapshot.pendingAskAppIds !== undefined) {
            lastCheckedPendingAskAppRef.current = firstAppId;
          }
        }
      }
      if (!mountedAppsHydratedRef.current) {
        mountedAppsHydratedRef.current = true;
        const unbuiltSet = new Set(resolvedSnapshot.unbuiltAppIds ?? []);
        const clarifyingSet = new Set(workbenchSidebar.snapshot().clarifyingAppIds);
        const restoredBgSet = new Set(workbenchSidebar.snapshot().backgroundRunAppIds);
        const savedIds = workbenchSidebar.readPersistedMountedAppIds();
        const validRestorableIds = savedIds.filter(
          (id) =>
            existingIds.has(id) &&
            restoredBgSet.has(id) &&
            !unbuiltSet.has(id) &&
            !clarifyingSet.has(id) &&
            !suppressedRestoreIdsRef.current.has(id),
        );
        const alreadyMounted = new Set(mountedAppIdsRef.current);
        const toRestore = validRestorableIds.filter((id) => !alreadyMounted.has(id));
        pendingRestoreIdsRef.current = [...toRestore];
        if (validRestorableIds.length !== savedIds.length) {
          persistRunningAppIds(mountedAppIdsRef.current);
        }
        toRestore.forEach((restoreId, idx) => {
          const timer = window.setTimeout(() => {
            restoreTimersRef.current = restoreTimersRef.current.filter((tId) => tId !== timer);
            pendingRestoreIdsRef.current = pendingRestoreIdsRef.current.filter((id) => id !== restoreId);
            if (suppressedRestoreIdsRef.current.has(restoreId)) return;
            touchAppLastUsed(restoreId);
            setMountedAppIds((prev) => {
              const nextIds = prev.includes(restoreId) ? prev : [...prev, restoreId];
              return pruneGraceSuspendedApps(
                nextIds,
                currentVisibleAppIdRef.current || activeAppIdRef.current,
                collectKeptAppIds(nextIds),
                lastUsedOrderRef.current,
              );
            });
            const source: 'published' | 'staging' = workbenchSidebar.isAppEditing(restoreId) ? 'staging' : 'published';
            void loadBundleForAppRef.current(
              restoreId,
              source,
              source === 'staging' ? { fallbackToPublished: true } : undefined,
            );
          }, 60 + idx * 120);
          restoreTimersRef.current.push(timer);
        });
      }
      snapshotRef.current = resolvedSnapshot;
      setSnapshot(resolvedSnapshot);
      return resolvedSnapshot;
    } catch (error) {
      setLoadError(userFacingErrorMessage(error));
      return null;
    } finally {
      setLoading(false);
    }
  }, [persistRunningAppIds]);

  const loadCloudMentionWorkbenches = useCallback(async () => {
    const api = window.motusSeed?.workbenchCall;
    if (typeof api !== 'function') return;
    const seq = ++cloudMentionSeqRef.current;
    setCloudMentionWorkbenches((prev) => ({ ...prev, loading: true }));
    try {
      const res = await api<{
        owned?: CloudWorkbenchMentionSummary[];
        shared_with_me?: CloudWorkbenchMentionSummary[];
        provider_plugin_id?: string;
      }>({ type: 'cloud.list' });
      if (cloudMentionSeqRef.current !== seq) return;
      setCloudMentionWorkbenches({
        owned: Array.isArray(res?.owned) ? res.owned : [],
        shared: Array.isArray(res?.shared_with_me) ? res.shared_with_me : [],
        ...(typeof res?.provider_plugin_id === 'string' && res.provider_plugin_id
          ? { providerPluginId: res.provider_plugin_id }
          : {}),
        loading: false,
      });
    } catch {
      if (cloudMentionSeqRef.current !== seq) return;
      setCloudMentionWorkbenches((prev) => ({ ...prev, loading: false }));
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    void loadCloudMentionWorkbenches();
  }, [active, loadCloudMentionWorkbenches]);

  const loadBundleForApp = useCallback(
    async (
      appId: string,
      source: 'published' | 'staging' = 'published',
      options?: { fallbackToPublished?: boolean },
    ): Promise<WorkbenchPublishedBundle | null> => {
      if (!appId || deletingAppIdsRef.current.has(appId)) {
        return null;
      }
      const seq = (bundleLoadSeqByAppRef.current[appId] ?? 0) + 1;
      bundleLoadSeqByAppRef.current[appId] = seq;
      try {
        const bundle = await window.motusSeed.workbenchCall<WorkbenchPublishedBundle | null>({
          type: 'app.bundle',
          appId,
          source,
        });
        if (deletingAppIdsRef.current.has(appId) || bundleLoadSeqByAppRef.current[appId] !== seq) {
          return null;
        }
        if (!bundle) {
          if (source === 'staging' && options?.fallbackToPublished) {
            return await loadBundleForApp(appId, 'published');
          }
          return null;
        }
        const resolved = { ...bundle, source };
        setBundlesByAppId((prev) => {
          const existing = prev[appId];
          if (
            existing &&
            existing.appId === resolved.appId &&
            existing.bundleHash === resolved.bundleHash &&
            existing.source === resolved.source
          ) {
            return prev;
          }
          return { ...prev, [appId]: resolved };
        });
        return resolved;
      } catch (error) {
        if (deletingAppIdsRef.current.has(appId) || bundleLoadSeqByAppRef.current[appId] !== seq) {
          return null;
        }
        if (source === 'staging' && options?.fallbackToPublished) {
          return await loadBundleForApp(appId, 'published');
        }
        const rawMsg = error instanceof Error ? error.message : String(error ?? '');
        const errCode = error && typeof error === 'object' ? (error as { code?: unknown }).code : undefined;
        const isBundleUnavailable =
          errCode === 'workbench_bundle_unavailable' || /Compiled bundle unavailable for app:/i.test(rawMsg);
        if (isBundleUnavailable) {
          const existingApp = snapshotRef.current?.manifest.apps.find((app) => app.id === appId);
          if (!existingApp) {
            return null;
          }
          if (source !== 'staging') {
            toast.error(
              t('workbench.actions.toastBundleUnavailable', {
                name: existingApp.name || appId,
                defaultValue: `工作台「${existingApp.name || appId}」缺少可运行的构建产物，请进入编辑重新构建或删除`,
              }),
            );
          }
          return null;
        }
        if (source !== 'staging') {
          toast.error(userFacingErrorMessage(error));
        }
        return null;
      }
    },
    [t],
  );
  loadBundleForAppRef.current = loadBundleForApp;

  useEffect(() => {
    void refreshSnapshot();
  }, [refreshSnapshot]);

  useEffect(() => {
    if (!activeAppId || creatingNew || deletingAppIdsRef.current.has(activeAppId)) {
      return;
    }
    const snapErr = snapshot?.lastRuntimeErrors?.[activeAppId];
    if (snapErr) {
      setRuntimeErrorsByAppId((prev) => {
        const existing = prev[activeAppId];
        if (existing && existing.timestamp >= snapErr.timestamp) return prev;
        return { ...prev, [activeAppId]: snapErr };
      });
    }
    const source = workbenchSidebar.snapshot().editMode ? 'staging' : 'published';
    void loadBundleForApp(activeAppId, source, source === 'staging' ? { fallbackToPublished: true } : undefined);
  }, [activeAppId, creatingNew, loadBundleForApp]);

  useEffect(() => {
    if (creatingNew || !activeAppId || !snapshot || initialBuild) return;
    if (snapshot.pendingAskAppIds !== undefined) return;
    if (selectingAppIdRef.current && selectingAppIdRef.current !== activeAppId) return;
    if (lastCheckedPendingAskAppRef.current === activeAppId) return;
    lastCheckedPendingAskAppRef.current = activeAppId;
    void checkAndRestorePendingQuestionForApp(activeAppId, snapshot);
  }, [activeAppId, checkAndRestorePendingQuestionForApp, creatingNew, initialBuild, snapshot]);

  const revealBuildStage = useCallback(
    (targetAppId: string, options?: { openBuilderPanel?: boolean }) => {
      if (!targetAppId) return;
      setInitialBuild((prev) => {
        const next =
          prev && prev.appId === targetAppId && !prev.stageRevealed ? { ...prev, stageRevealed: true } : prev;
        initialBuildRef.current = next;
        return next;
      });
      workbenchSidebar.setAppClarifying(targetAppId, false);
      workbenchSidebar.setAppEditing(targetAppId, true);
      setEditMode(true);
      workbenchSidebar.setEditMode(true);
      const shouldOpen = options?.openBuilderPanel ?? resolveExternalBuilderOpen(targetAppId);
      setBuilderPanelOpen(shouldOpen);
      workbenchSidebar.setBuilderPanelOpen(shouldOpen);
    },
    [resolveExternalBuilderOpen],
  );

  // Listen to atomic HMR publish & non-destructive staged live-preview HMR events from Main process
  useEffect(() => {
    if (!window.motusSeed) return;
    return window.motusSeed.subscribe((event) => {
      if (event.type === 'workbench.bundle_published') {
        void refreshSnapshot();
        setRuntimeErrorsByAppId((prev) => {
          if (!(event.bundle.appId in prev)) return prev;
          const next = { ...prev };
          delete next[event.bundle.appId];
          return next;
        });
        if (event.bundle.appId === activeAppId || event.bundle.appId === initialBuild?.appId) {
          // Ignore the blank template scaffold publish triggered by app.create (even if its async event arrives after loadBundleForApp) so centered clarification / Stage 1 stays clean until real UI publishes
          const isInitialScaffoldPublish =
            scaffoldingAppIdRef.current === event.bundle.appId ||
            (scaffoldBundleHashRef.current?.appId === event.bundle.appId &&
              scaffoldBundleHashRef.current?.hash === event.bundle.bundleHash);
          if (!isInitialScaffoldPublish) {
            scaffoldBundleHashRef.current = null;
            setLivePreviewMountedAppId(null);
            const shouldRevealStage =
              initialBuild?.appId === event.bundle.appId ||
              workbenchSidebar.isAppEditing(event.bundle.appId) ||
              workbenchSidebar.isAppRunningBuild(event.bundle.appId) ||
              workbenchSidebar.snapshot().clarifyingAppIds.includes(event.bundle.appId);
            if (shouldRevealStage) {
              revealBuildStage(event.bundle.appId);
            }
            setInitialBuild((prev) => (prev && prev.appId === event.bundle.appId ? null : prev));
          }
          void loadBundleForApp(event.bundle.appId, 'published');
        } else if (mountedAppIdsRef.current.includes(event.bundle.appId)) {
          void loadBundleForApp(event.bundle.appId, 'published');
        }
        return;
      }
      if (event.type === 'workbench.bundle_preview') {
        if (event.bundle.appId === activeAppId || event.bundle.appId === initialBuild?.appId) {
          revealBuildStage(event.bundle.appId);
          void loadBundleForApp(event.bundle.appId, 'staging');
        } else if (
          mountedAppIdsRef.current.includes(event.bundle.appId) &&
          workbenchSidebar.isAppEditing(event.bundle.appId)
        ) {
          void loadBundleForApp(event.bundle.appId, 'staging');
        }
        return;
      }
      if (event.type === 'workbench.seedapp_progress') {
        if (event.progress.operation === 'pack') {
          setExportProgress((prev) =>
            prev && (!event.progress.appId || prev.appId === event.progress.appId)
              ? {
                  ...prev,
                  stage: event.progress.stage,
                  percent: event.progress.percent,
                  detail: event.progress.detail,
                }
              : prev,
          );
        } else {
          setImportProgress(event.progress);
        }
        return;
      }
      if (event.type === 'workbench.external_debug_changed') {
        const wasActive = Boolean(externalDebugSessionsRef.current[event.appId]);
        const nextMap = { ...externalDebugSessionsRef.current };
        if (event.session) {
          nextMap[event.appId] = event.session;
        } else {
          delete nextMap[event.appId];
          delete userBuilderOverrideByAppRef.current[event.appId];
        }
        externalDebugSessionsRef.current = nextMap;
        setExternalDebugSessions(nextMap);

        if (
          !wasActive &&
          event.session &&
          event.appId === activeAppId &&
          userBuilderOverrideByAppRef.current[event.appId] === undefined &&
          !workbenchSidebar.isAppRunningBuild(event.appId)
        ) {
          setBuilderPanelOpen(false);
          workbenchSidebar.setBuilderPanelOpen(false);
        } else if (!event.session && event.appId === activeAppId && !workbenchSidebar.isAppEditing(event.appId)) {
          void loadBundleForApp(event.appId, 'published');
        }
      }
    });
  }, [activeAppId, initialBuild?.appId, loadBundleForApp, refreshSnapshot, revealBuildStage]);

  // Clear canvas selection / cursor state when switching apps
  useEffect(() => {
    setSelectMode(false);
    setCanvasSelections([]);
    setActiveSelectionId(null);
    setAiActivity(null);
    setLivePreviewMountedAppId(null);
    activeRunTargetRef.current = null;
    setSyncStatus(null);
    setPendingAdoptedUpstreamCommitId(null);
    setPropertiesOpen(false);
    setPropertiesMeta(null);
    setPropertiesMetaLoading(false);
    setPropertiesCloudRefreshing(false);
  }, [activeAppId]);

  const refreshSyncStatus = useCallback(async () => {
    if (!activeApp?.cloud?.isFork) {
      setSyncStatus(null);
      return;
    }
    try {
      const status = await window.motusSeed.workbenchCall<{
        is_fork: boolean;
        upstream_alive: boolean;
        upstream_title: string | null;
        upstream_owner_display_name?: string | null;
        upstream_owner_username?: string | null;
        forked_from_commit_seq?: number | null;
        ahead_count: number;
        behind_count: number;
        upstream_head_commit_id: string | null;
        pending_commits: Array<{ id: string; seq: number; author_name: string; message: string }>;
      }>({ type: 'cloud.sync_status', appId: activeApp.id });
      setSyncStatus(status);
    } catch {
      setSyncStatus(null);
    }
  }, [activeApp?.cloud?.isFork, activeApp?.id]);

  useEffect(() => {
    void refreshSyncStatus();
  }, [refreshSyncStatus]);

  const lastSharedSyncAtRef = useRef<Record<string, number>>({});

  const syncSharedWorkbench = useCallback(
    async (
      targetAppId: string,
      options?: { notifyOnUpdate?: boolean; reloadFrame?: boolean },
    ): Promise<{ updated?: boolean; codeUpdated?: boolean; headSeq?: number } | null> => {
      if (!targetAppId || !window.motusSeed) return null;
      lastSharedSyncAtRef.current[targetAppId] = Date.now();
      try {
        const res = await window.motusSeed.workbenchCall<{
          updated?: boolean;
          codeUpdated?: boolean;
          headSeq?: number;
        }>({
          type: 'cloud.refresh_access',
          appId: targetAppId,
          syncCode: true,
        });
        if (res?.updated) {
          await refreshSnapshot();
        }
        if (res?.codeUpdated) {
          if (options?.reloadFrame !== false) {
            setFrameReloadNonceByAppId((prev) => ({
              ...prev,
              [targetAppId]: (prev[targetAppId] ?? 0) + 1,
            }));
            await loadBundleForApp(targetAppId, 'published');
          }
          if (options?.notifyOnUpdate) {
            const appName = snapshot?.manifest.apps.find((app) => app.id === targetAppId)?.name || targetAppId;
            toast.success(
              t('workbench.cloud.toastSharedUpdated', {
                name: appName,
                seq: res.headSeq ?? '',
                defaultValue: `已自动同步「${appName}」的最新版本（#${res.headSeq ?? ''}）`,
              }),
            );
          }
        }
        return res ?? null;
      } catch {
        return null;
      }
    },
    [loadBundleForApp, refreshSnapshot, snapshot?.manifest.apps, t],
  );

  useEffect(() => {
    if (!active || activeApp?.cloud?.role !== 'shared') return;
    const targetAppId = activeApp.id;
    let cancelled = false;
    void syncSharedWorkbench(targetAppId, { notifyOnUpdate: true, reloadFrame: true }).then((res) => {
      if (cancelled) return res;
      return res;
    });
    return () => {
      cancelled = true;
    };
  }, [active, activeApp?.id, activeApp?.cloud?.role, activeApp?.cloud?.workbenchId, syncSharedWorkbench]);

  useEffect(() => {
    if (!active || activeApp?.cloud?.role !== 'shared' || !activeApp?.id) return;
    const targetAppId = activeApp.id;
    const onFocus = () => {
      const last = lastSharedSyncAtRef.current[targetAppId] ?? 0;
      if (Date.now() - last < 5000) return;
      void syncSharedWorkbench(targetAppId, { notifyOnUpdate: true, reloadFrame: true });
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [active, activeApp?.id, activeApp?.cloud?.role, activeApp?.cloud?.workbenchId, syncSharedWorkbench]);

  useEffect(() => {
    if (!propertiesOpen || !activeApp?.id || !window.motusSeed) {
      return;
    }
    let cancelled = false;
    const targetAppId = activeApp.id;
    const hasCloud = isPublishedCloudWorkbench(activeApp.cloud);
    const isFork = Boolean(activeApp.cloud?.isFork);
    setPropertiesMetaLoading(true);
    void window.motusSeed
      .workbenchCall<{
        app?: {
          meta?: WorkbenchAppMeta | null;
          edgeCatalog?: {
            managed_collections?: Array<{ key?: unknown; display_name?: unknown }>;
          } | null;
        } | null;
      }>({
        type: 'app.inspect',
        appId: targetAppId,
        files: [],
        includeCatalog: true,
      })
      .then((res) => {
        if (cancelled) return;
        setPropertiesMeta(res?.app?.meta ?? null);
        const displayNames: Record<string, string> = {};
        for (const col of res?.app?.edgeCatalog?.managed_collections ?? []) {
          if (typeof col?.key === 'string' && typeof col?.display_name === 'string' && col.display_name.trim()) {
            displayNames[col.key] = col.display_name.trim();
          }
        }
        setPropertiesDatasetDisplayNames(displayNames);
      })
      .catch(() => {
        if (!cancelled) {
          setPropertiesMeta(null);
          setPropertiesDatasetDisplayNames({});
        }
      })
      .finally(() => {
        if (!cancelled) setPropertiesMetaLoading(false);
      });

    if (hasCloud) {
      setPropertiesCloudRefreshing(true);
      void window.motusSeed
        .workbenchCall<{ updated?: boolean }>({
          type: 'cloud.refresh_access',
          appId: targetAppId,
          includeOwner: true,
          syncCode: false,
        })
        .then((res) => {
          if (!cancelled && res?.updated) {
            void refreshSnapshot();
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled) setPropertiesCloudRefreshing(false);
        });
      if (isFork) {
        void refreshSyncStatus();
      }
    }

    return () => {
      cancelled = true;
    };
  }, [propertiesOpen, activeApp?.id, isPublishedCloudWorkbench(activeApp?.cloud), Boolean(activeApp?.cloud?.isFork)]);

  // Escape closes active comment capsule / select mode / modals / drawers / floating copilot
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (activeSelectionId) setActiveSelectionId(null);
      else if (selectMode) setSelectMode(false);
      else if (renameDraft) setRenameDraft(null);
      else if (propertiesOpen) setPropertiesOpen(false);
      else if (themeOpen) setThemeOpen(false);
      else if (cloudOpen) setCloudOpen(false);
      else if (importDraft) setImportDraft(null);
      else if (historyOpen) setHistoryOpen(false);
      else if (!editMode && !initialBuild && copilotOpen) setCopilotOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, activeSelectionId, cloudOpen, copilotOpen, editMode, historyOpen, importDraft, initialBuild, propertiesOpen, renameDraft, selectMode, themeOpen]);

  const handleSelectApp = useCallback(
    async (
      appId: string,
      assistantProfile?: WorkbenchAssistantProfile,
      handoffPrompt?: string,
    ) => {
      const normalizedHandoff = handoffPrompt?.trim() || '';
      const effectiveProfile: WorkbenchAssistantProfile | undefined =
        assistantProfile ?? (normalizedHandoff ? 'workbench-copilot' : undefined);
      suppressedRestoreIdsRef.current.delete(appId);
      const isClarifyingDraft = workbenchSidebar.snapshot().clarifyingAppIds.includes(appId);
      const shouldRestoreEdit =
        workbenchSidebar.isAppEditing(appId) || workbenchSidebar.isAppRunningBuild(appId);
      const optimisticLayout = resolvePendingAskLayout(appId, snapshot);
      const alreadyRevealedSameApp = Boolean(
        initialBuildRef.current &&
          initialBuildRef.current.appId === appId &&
          initialBuildRef.current.stageRevealed,
      );
      const isUnbuiltCentered = !alreadyRevealedSameApp && isCenteredUnbuiltApp(appId, snapshot);
      pendingAskCheckSeqRef.current += 1;
      selectingAppIdRef.current = appId;
      lastCheckedPendingAskAppRef.current = appId;
      activeAppIdRef.current = appId;
      setCreatingNew(false);
      setSelectMode(false);
      setCanvasSelections([]);
      canvasSelectionsRef.current = [];
      setActiveSelectionId(null);
      setPendingCopilotDraft(null);
      setCopilotOpen(false);
      setHistoryOpen(false);
      setThemeOpen(false);
      setRenameDraft(null);
      setBuilderExitMounted(false);
      setCopilotExitMounted(false);
      workbenchSidebar.setCreatingNew(false);
      setSnapshot((prev) =>
        prev ? { ...prev, manifest: { ...prev.manifest, activeAppId: appId } } : prev,
      );
      if (effectiveProfile === 'workbench-build') {
        if (isClarifyingDraft || isUnbuiltCentered || optimisticLayout === 'centered') {
          setInitialBuild({ appId, prompt: '', stageRevealed: false });
          workbenchSidebar.setAppClarifying(appId, true);
        } else {
          setInitialBuild(null);
          workbenchSidebar.setAppClarifying(appId, false);
        }
        workbenchSidebar.setAppEditing(appId, true);
        setEditMode(true);
        workbenchSidebar.setEditMode(true);
        setBuilderPanelOpen(true);
      } else if (effectiveProfile === 'workbench-copilot') {
        setInitialBuild(null);
        workbenchSidebar.setAppClarifying(appId, false);
        setEditMode(false);
        workbenchSidebar.setEditMode(false);
        setCopilotOpen(true);
      } else if (isClarifyingDraft || isUnbuiltCentered || optimisticLayout === 'centered') {
        setInitialBuild({ appId, prompt: '', stageRevealed: false });
        workbenchSidebar.setAppClarifying(appId, true);
        setEditMode(true);
        workbenchSidebar.setEditMode(true);
        setBuilderPanelOpen(true);
      } else if (optimisticLayout === 'docked' || shouldRestoreEdit) {
        setInitialBuild(null);
        workbenchSidebar.setAppClarifying(appId, false);
        setEditMode(true);
        workbenchSidebar.setEditMode(true);
        const openBuilder = resolveExternalBuilderOpen(appId);
        setBuilderPanelOpen(openBuilder);
        workbenchSidebar.setBuilderPanelOpen(openBuilder);
      } else {
        setInitialBuild(null);
        setEditMode(false);
        workbenchSidebar.setEditMode(false);
      }
      try {
        await window.motusSeed.workbenchCall({ type: 'app.select', appId });
        const nextSnap = await refreshSnapshot();
        if (activeAppIdRef.current === appId && !workbenchSidebar.snapshot().creatingNew) {
          const nextStillUnrevealed = !(
            initialBuildRef.current?.appId === appId && initialBuildRef.current.stageRevealed
          );
          const nextIsUnbuiltCentered = nextStillUnrevealed && isCenteredUnbuiltApp(appId, nextSnap);
          if (effectiveProfile === 'workbench-copilot') {
            setInitialBuild(null);
            workbenchSidebar.setAppClarifying(appId, false);
            setEditMode(false);
            workbenchSidebar.setEditMode(false);
            setCopilotOpen(true);
            if (normalizedHandoff) {
              setPendingPrompt({
                id: `handoff-${Date.now()}`,
                text: normalizedHandoff,
              });
            }
          } else if (nextIsUnbuiltCentered) {
            setInitialBuild((prev) =>
              prev && prev.appId === appId && !prev.stageRevealed
                ? prev
                : { appId, prompt: '', stageRevealed: false },
            );
            workbenchSidebar.setAppClarifying(appId, true);
            setEditMode(true);
            workbenchSidebar.setEditMode(true);
            setBuilderPanelOpen(true);
          } else if (nextSnap?.pendingAskAppIds !== undefined) {
            const nextLayout = resolvePendingAskLayout(appId, nextSnap);
            if (nextLayout === 'centered') {
              setInitialBuild({ appId, prompt: '', stageRevealed: false });
              workbenchSidebar.setAppClarifying(appId, true);
              setEditMode(true);
              workbenchSidebar.setEditMode(true);
              setBuilderPanelOpen(true);
            } else if (nextLayout === 'docked') {
              setInitialBuild(null);
              workbenchSidebar.setAppClarifying(appId, false);
              setEditMode(true);
              workbenchSidebar.setEditMode(true);
              setBuilderPanelOpen(true);
            } else if (
              assistantProfile !== 'workbench-build' &&
              (optimisticLayout !== null || isUnbuiltCentered) &&
              !workbenchSidebar.snapshot().clarifyingAppIds.includes(appId)
            ) {
              setInitialBuild(null);
              if (!workbenchSidebar.isAppEditing(appId) && !workbenchSidebar.isAppRunningBuild(appId)) {
                setEditMode(false);
                workbenchSidebar.setEditMode(false);
              }
            } else if (assistantProfile === 'workbench-build' && isUnbuiltCentered) {
              setInitialBuild(null);
            }
          } else {
            if (isUnbuiltCentered && nextSnap?.unbuiltAppIds !== undefined) {
              setInitialBuild((prev) => (prev?.appId === appId ? null : prev));
              if (
                assistantProfile !== 'workbench-build' &&
                !workbenchSidebar.snapshot().clarifyingAppIds.includes(appId) &&
                !workbenchSidebar.isAppEditing(appId) &&
                !workbenchSidebar.isAppRunningBuild(appId)
              ) {
                setEditMode(false);
                workbenchSidebar.setEditMode(false);
              }
            }
            if (assistantProfile !== 'workbench-build') {
              await checkAndRestorePendingQuestionForApp(appId, nextSnap);
            }
          }
          if (assistantProfile === 'workbench-build' && !nextIsUnbuiltCentered) {
            void loadBundleForApp(appId, 'staging', { fallbackToPublished: true });
          }
        }
      } catch (error) {
        toast.error(userFacingErrorMessage(error));
      } finally {
        if (selectingAppIdRef.current === appId) {
          selectingAppIdRef.current = null;
        }
      }
    },
    [checkAndRestorePendingQuestionForApp, loadBundleForApp, refreshSnapshot, snapshot],
  );

  const handleInspectSeedAppArchive = useCallback(async (archivePath: string) => {
    const normalizedPath = archivePath.trim();
    if (!normalizedPath) return;
    const fileName = normalizedPath.split(/[\\/]/).pop() || '';
    setImportDraft({ archivePath: normalizedPath, fileName, inspection: null });
    setInspectingSeedApp(true);
    setImportProgress({ operation: 'inspect', stage: 'extracting', percent: 15 });
    try {
      const inspection = await window.motusSeed.workbenchCall<SeedAppImportInspection>({
        type: 'seedapp.inspect',
        archivePath: normalizedPath,
      });
      setImportDraft({ archivePath: normalizedPath, fileName, inspection });
    } catch (error) {
      setImportDraft(null);
      toast.error(userFacingErrorMessage(error));
    } finally {
      setInspectingSeedApp(false);
      setImportProgress(null);
    }
  }, []);

  const handlePickAndInspectSeedApp = useCallback(async () => {
    try {
      const archivePath = await window.motusSeed.workbenchPickSeedAppFile();
      if (!archivePath) return;
      await handleInspectSeedAppArchive(archivePath);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    }
  }, [handleInspectSeedAppArchive]);

  const loadHistoryCommits = useCallback(
    async (targetAppId: string, options?: { clearPrevious?: boolean }) => {
      if (!targetAppId) return;
      const requestSeq = ++historyRequestSeqRef.current;
      if (options?.clearPrevious) {
        setCommits([]);
        setRestoreDataMap({});
      }
      setLoadingHistory(true);
      try {
        const result = await window.motusSeed.workbenchCall<WorkbenchGitCommit[] | { commits: WorkbenchGitCommit[] }>({
          type: 'git.log',
          appId: targetAppId,
          limit: 30,
        });
        if (historyRequestSeqRef.current !== requestSeq) return;
        setCommits(Array.isArray(result) ? result : (result?.commits ?? []));
      } catch (error) {
        if (historyRequestSeqRef.current !== requestSeq) return;
        toast.error(userFacingErrorMessage(error));
      } finally {
        if (historyRequestSeqRef.current === requestSeq) {
          setLoadingHistory(false);
        }
      }
    },
    [],
  );

  const openHistoryPopover = useCallback(
    async (targetAppId = activeAppId, anchor?: WorkbenchPopoverAnchor | null) => {
      if (!targetAppId) return;
      const switchedApp = historyAppIdRef.current !== targetAppId;
      setCloudOpen(false);
      historyAppIdRef.current = targetAppId;
      setHistoryAppId(targetAppId);
      setHistoryAnchor(anchor ?? null);
      setHistoryOpen(true);
      await loadHistoryCommits(targetAppId, { clearPrevious: switchedApp });
    },
    [activeAppId, loadHistoryCommits],
  );

  useEffect(() => {
    historyRequestSeqRef.current += 1;
    historyAppIdRef.current = '';
    setHistoryOpen(false);
    setCommits([]);
    setRestoreDataMap({});
    setHistoryAppId('');
    setLoadingHistory(false);
  }, [activeAppId]);

  const handleTogglePinApp = useCallback(async () => {
    if (!activeApp) return;
    const nextPinned = !activeApp.pinned;
    try {
      await window.motusSeed.workbenchCall({ type: 'app.update', appId: activeApp.id, pinned: nextPinned });
      await refreshSnapshot();
      toast.success(
        nextPinned
          ? t('workbench.actions.toastPinned', '已置顶工作台')
          : t('workbench.actions.toastUnpinned', '已取消置顶'),
      );
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    }
  }, [activeApp, refreshSnapshot, t]);

  const handleExportSeedApp = useCallback(async () => {
    if (!activeApp || exportingSeedAppRef.current) return;
    if (activeApp.cloud?.role === 'shared' && activeApp.cloud.permission === 'view_only') {
      toast.info(t('workbench.cloud.exportForbiddenViewOnly', '该工作台仅支持查看，暂不支持导出应用包'));
      return;
    }
    try {
      const outputFile = await window.motusSeed.workbenchSaveSeedAppFile?.(`${activeApp.name || activeApp.id}.seedapp`);
      if (!outputFile) return;
      exportingSeedAppRef.current = true;
      setExportProgress({
        appId: activeApp.id,
        appName: activeApp.name || activeApp.id,
        stage: 'collecting',
        percent: 12,
      });
      await window.motusSeed.workbenchCall({
        type: 'seedapp.pack',
        appId: activeApp.id,
        outputFile,
      });
      toast.success(
        t('workbench.actions.toastExported', {
          name: activeApp.name,
          defaultValue: `已导出应用包「${activeApp.name}」`,
        }),
      );
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      exportingSeedAppRef.current = false;
      setExportProgress(null);
    }
  }, [activeApp, t]);

  const handleConfirmRename = async () => {
    if (!renameDraft || renaming) return;
    const trimmed = renameDraft.name.trim();
    if (!trimmed) {
      toast.error(t('workbench.actions.toastNameEmpty', '工作台名称不能为空'));
      return;
    }
    if (trimmed.length > 80) {
      toast.error(t('workbench.actions.toastNameTooLong', '工作台名称不能超过 80 个字符'));
      return;
    }
    if (activeApp && activeApp.id === renameDraft.appId && trimmed === activeApp.name) {
      setRenameDraft(null);
      return;
    }
    setRenaming(true);
    try {
      await window.motusSeed.workbenchCall({ type: 'app.update', appId: renameDraft.appId, name: trimmed });
      await refreshSnapshot();
      toast.success(t('workbench.actions.toastRenamed', '已重命名工作台'));
      setRenameDraft(null);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setRenaming(false);
    }
  };

  const evictMountedApp = useCallback(
    (id: string) => {
      if (!id) return;
      clearIdleUnloadTimer(id);
      delete bundleLoadSeqByAppRef.current[id];
      lastUsedOrderRef.current.delete(id);
      const remaining = mountedAppIdsRef.current.filter((item) => item !== id);
      mountedAppIdsRef.current = remaining;
      setMountedAppIds((prev) => prev.filter((item) => item !== id));
      persistRunningAppIds(remaining);
      setBundlesByAppId((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setRuntimeErrorsByAppId((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setFrameReloadNonceByAppId((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    [clearIdleUnloadTimer, persistRunningAppIds],
  );

  const executeDeleteApp = useCallback(
    async (deletedId: string, deletedName: string, dropManagedCollections?: boolean) => {
      const wasInitialBuild = initialBuild?.appId === deletedId;
      deletingAppIdsRef.current.add(deletedId);
      delete bundleLoadSeqByAppRef.current[deletedId];
      try {
        await window.motusSeed.workbenchCall({
          type: 'app.delete',
          appId: deletedId,
          ...(dropManagedCollections !== undefined ? { dropManagedCollections } : {}),
        });
        suppressedRestoreIdsRef.current.add(deletedId);
        pendingRestoreIdsRef.current = pendingRestoreIdsRef.current.filter((id) => id !== deletedId);
        clearAppComposerState(deletedId);
        workbenchSidebar.setAppClarifying(deletedId, false);
        workbenchSidebar.setAppEditing(deletedId, false);
        workbenchSidebar.setAppBackgroundRun(deletedId, false);
        setEditViewports((prev) => {
          if (!(deletedId in prev)) return prev;
          const nextMap = { ...prev };
          delete nextMap[deletedId];
          writeStoredEditViewports(nextMap);
          return nextMap;
        });
        setInitialBuild((prev) => (prev?.appId === deletedId ? null : prev));
        if (wasInitialBuild) {
          setEditMode(false);
          workbenchSidebar.setEditMode(false);
          setCreatingNew(true);
          workbenchSidebar.setCreatingNew(true);
        }
        await refreshSnapshot();
        evictMountedApp(deletedId);
        toast.success(
          t('workbench.actions.toastDeleted', {
            name: deletedName,
            defaultValue: `已删除微应用「${deletedName}」`,
          }),
        );
      } catch (error) {
        toast.error(userFacingErrorMessage(error));
      } finally {
        deletingAppIdsRef.current.delete(deletedId);
      }
    },
    [evictMountedApp, initialBuild?.appId, refreshSnapshot, t],
  );

  const handleDeleteApp = useCallback(async () => {
    if (!activeApp) return;
    if (activeApp.cloud?.workbenchId && activeApp.cloud.role === 'owner') {
      setDeleteConfirmDraft({
        appId: activeApp.id,
        name: activeApp.name,
      });
      return;
    }
    if (!window.confirm(t('workbench.deleteConfirm', { name: activeApp.name }))) return;
    await executeDeleteApp(activeApp.id, activeApp.name, false);
  }, [activeApp, executeDeleteApp, t]);

  const handleReloadApp = useCallback(
    async (targetAppId?: string) => {
      const id = targetAppId || activeAppId;
      if (!id) return;
      suppressedRestoreIdsRef.current.delete(id);
      const targetEntry = snapshot?.manifest.apps.find((app) => app.id === id);
      const appName = targetEntry?.name || id;
      const syncRes =
        targetEntry?.cloud?.role === 'shared'
          ? await syncSharedWorkbench(id, { notifyOnUpdate: false, reloadFrame: false })
          : null;
      setRuntimeErrorsByAppId((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
      setFrameReloadNonceByAppId((prev) => ({
        ...prev,
        [id]: (prev[id] ?? 0) + 1,
      }));
      if (id === activeAppId && !creatingNew) {
        setMountedAppIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      }
      const preferStaging =
        id === activeAppId ? workbenchSidebar.snapshot().editMode : workbenchSidebar.isAppEditing(id);
      const source: 'published' | 'staging' = preferStaging ? 'staging' : 'published';
      await loadBundleForApp(id, source, source === 'staging' ? { fallbackToPublished: true } : undefined);
      if (syncRes?.codeUpdated && syncRes.headSeq) {
        toast.success(
          t('workbench.actions.toastReloadedWithUpdate', {
            name: appName,
            seq: syncRes.headSeq,
            defaultValue: `已更新至 #${syncRes.headSeq} 并重新加载「${appName}」`,
          }),
        );
      } else {
        toast.success(
          t('workbench.actions.toastReloaded', {
            name: appName,
            defaultValue: `已重新加载「${appName}」`,
          }),
        );
      }
    },
    [activeAppId, creatingNew, loadBundleForApp, snapshot?.manifest.apps, syncSharedWorkbench, t],
  );

  const handleStopApp = useCallback(
    (targetAppId?: string) => {
      const id = targetAppId || activeAppId;
      if (!id) return;
      const appName = snapshot?.manifest.apps.find((app) => app.id === id)?.name || id;
      suppressedRestoreIdsRef.current.add(id);
      pendingRestoreIdsRef.current = pendingRestoreIdsRef.current.filter((item) => item !== id);
      const remaining = mountedAppIdsRef.current.filter((item) => item !== id);
      if (workbenchSidebar.isAppBackgroundRun(id)) {
        workbenchSidebar.setAppBackgroundRun(id, false);
      }
      evictMountedApp(id);

      if (id === activeAppId && !creatingNew) {
        if (remaining.length > 0) {
          void handleSelectApp(remaining[remaining.length - 1]!);
        } else {
          pendingAskCheckSeqRef.current += 1;
          selectingAppIdRef.current = null;
          setInitialBuild(null);
          setEditMode(false);
          workbenchSidebar.setEditMode(false);
          setCreatingNew(true);
          workbenchSidebar.setCreatingNew(true);
        }
      }
      toast.success(
        t('workbench.actions.toastStopped', {
          name: appName,
          defaultValue: `已停止「${appName}」运行`,
        }),
      );
    },
    [activeAppId, creatingNew, evictMountedApp, handleSelectApp, snapshot?.manifest.apps, t],
  );

  const handleToggleBackgroundRun = useCallback(
    (targetAppId?: string) => {
      const id = targetAppId || activeAppId;
      if (!id) return;
      const appName = snapshot?.manifest.apps.find((app) => app.id === id)?.name || id;
      const enabled = workbenchSidebar.toggleAppBackgroundRun(id);
      if (enabled) {
        clearIdleUnloadTimer(id);
        suppressedRestoreIdsRef.current.delete(id);
        persistRunningAppIds(mountedAppIdsRef.current);
        toast.success(
          t('workbench.actions.toastBackgroundRunEnabled', {
            name: appName,
            defaultValue: `已开启「${appName}」后台运行`,
          }),
        );
        return;
      }
      persistRunningAppIds(mountedAppIdsRef.current);
      if (id !== currentVisibleAppIdRef.current && !collectProtectedAppIds([id]).has(id)) {
        evictMountedApp(id);
      }
      toast.success(
        t('workbench.actions.toastBackgroundRunDisabled', {
          name: appName,
          defaultValue: `已关闭「${appName}」后台运行`,
        }),
      );
    },
    [activeAppId, clearIdleUnloadTimer, collectProtectedAppIds, evictMountedApp, persistRunningAppIds, snapshot?.manifest.apps, t],
  );

  const enterEditMode = useCallback(() => {
    if (activeApp?.cloud?.role === 'shared') {
      if (activeApp.cloud.permission === 'allow_fork') {
        toast.info(t('workbench.cloud.editRequiresCopy', '该工作台由同事分享，请先复制为我的工作台后再编辑'));
        setHistoryOpen(false);
        setThemeOpen(false);
        setPropertiesOpen(false);
        setCloudOpen(true);
      } else {
        toast.info(t('workbench.cloud.editForbiddenShared', '该工作台由同事分享，暂不支持编辑'));
      }
      return;
    }
    setBuilderExitMounted(false);
    if (copilotDocked && copilotOpen && !reducedMotion) {
      setCopilotExitMounted(true);
    }
    setEditMode(true);
    setSelectMode(false);
    setCanvasSelections([]);
    canvasSelectionsRef.current = [];
    setActiveSelectionId(null);
    setPendingCopilotDraft(null);
    setBuilderPanelOpen(true);
    workbenchSidebar.setBuilderPanelOpen(true);
    workbenchSidebar.setEditMode(true);
    if (activeAppId) {
      if (externalDebugSessionsRef.current[activeAppId]) {
        userBuilderOverrideByAppRef.current[activeAppId] = true;
      }
      workbenchSidebar.setAppEditing(activeAppId, true);
      void loadBundleForApp(activeAppId, 'staging');
    }
  }, [activeApp?.cloud?.permission, activeApp?.cloud?.role, activeAppId, copilotDocked, copilotOpen, loadBundleForApp, reducedMotion, t]);

  const exitEditMode = useCallback(() => {
    pendingAskCheckSeqRef.current += 1;
    setCopilotExitMounted(false);
    if (builderPanelOpen && !reducedMotion) {
      setBuilderExitMounted(true);
    }
    setEditMode(false);
    setSelectMode(false);
    setCanvasSelections([]);
    canvasSelectionsRef.current = [];
    setActiveSelectionId(null);
    setPendingCopilotDraft(null);
    setHistoryOpen(false);
    setRenameDraft(null);
    setCopilotOpen(false);
    workbenchSidebar.setEditMode(false);
    if (activeAppId) {
      setInitialBuild((prev) => {
        const next = prev && prev.appId === activeAppId ? null : prev;
        initialBuildRef.current = next;
        return next;
      });
      workbenchSidebar.setAppClarifying(activeAppId, false);
      if (externalDebugSessionsRef.current[activeAppId]) {
        delete userBuilderOverrideByAppRef.current[activeAppId];
        void window.motusSeed?.workbenchCall({ type: 'dev.close_workspace', appId: activeAppId }).catch(() => undefined);
      }
      workbenchSidebar.setAppEditing(activeAppId, false);
      void loadBundleForApp(activeAppId, 'published');
    }
  }, [activeAppId, builderPanelOpen, loadBundleForApp, reducedMotion]);

  useEffect(() => {
    if (editMode && activeApp?.cloud?.role === 'shared') {
      exitEditMode();
    }
  }, [activeApp?.cloud?.role, editMode, exitEditMode]);

  const isEditStageActive = editMode || Boolean(activeInitialBuild);

  useEffect(() => {
    if (!builderExitMounted) return;
    if (isEditStageActive || creatingNew || reducedMotion) {
      setBuilderExitMounted(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setBuilderExitMounted(false);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [builderExitMounted, creatingNew, isEditStageActive, reducedMotion]);

  useEffect(() => {
    if (!copilotExitMounted) return;
    if (!isEditStageActive || !copilotDocked || creatingNew || reducedMotion) {
      setCopilotExitMounted(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setCopilotExitMounted(false);
    }, 320);
    return () => window.clearTimeout(timer);
  }, [copilotDocked, copilotExitMounted, creatingNew, isEditStageActive, reducedMotion]);

  useEffect(() => {
    setBuilderExitMounted(false);
    setCopilotExitMounted(false);
  }, [activeAppId]);

  // Respond to left sidebar & AppHeader actions
  useEffect(() => {
    return workbenchSidebar.onAction((action) => {
      if (action.type === 'create') {
        pendingAskCheckSeqRef.current += 1;
        selectingAppIdRef.current = null;
        setInitialBuild(null);
        setCopilotOpen(false);
        setSelectMode(false);
        setCanvasSelections([]);
        setActiveSelectionId(null);
        setBuilderExitMounted(false);
        setCopilotExitMounted(false);
        setEditMode(false);
        workbenchSidebar.setEditMode(false);
        setCreatingNew(true);
        workbenchSidebar.setCreatingNew(true);
      } else if (action.type === 'templates') {
        setCloudOpen(false);
        setHistoryOpen(false);
        setThemeOpen(false);
        setTemplateGalleryOpen(true);
      } else if (action.type === 'import') {
        if (action.archivePath) {
          void handleInspectSeedAppArchive(action.archivePath);
        } else {
          void handlePickAndInspectSeedApp();
        }
      } else if (action.type === 'select') {
        void handleSelectApp(action.appId, action.assistantProfile, action.handoffPrompt);
      } else if (action.type === 'enter-edit') {
        enterEditMode();
      } else if (action.type === 'exit-edit') {
        exitEditMode();
      } else if (action.type === 'toggle-builder') {
        const nextOpen = workbenchSidebar.snapshot().builderPanelOpen;
        if (activeAppId && externalDebugSessionsRef.current[activeAppId]) {
          userBuilderOverrideByAppRef.current[activeAppId] = nextOpen;
        }
        setBuilderPanelOpen(nextOpen);
      } else if (action.type === 'cloud') {
        if (action.anchor) setCloudAnchor(action.anchor);
        setHistoryOpen(false);
        setThemeOpen(false);
        setCloudOpen((prev) => !prev);
      } else if (action.type === 'history') {
        setThemeOpen(false);
        if (historyOpenRef.current) {
          setHistoryOpen(false);
        } else {
          void openHistoryPopover(activeAppId, action.anchor);
        }
      } else if (action.type === 'workbench-theme') {
        if (action.anchor) setThemeAnchor(action.anchor);
        setHistoryOpen(false);
        setCloudOpen(false);
        setThemeOpen((prev) => !prev);
      } else if (action.type === 'rename') {
        if (activeApp) {
          setRenameDraft({ appId: activeApp.id, name: activeApp.name });
        }
      } else if (action.type === 'toggle-pin') {
        void handleTogglePinApp();
      } else if (action.type === 'export-seedapp') {
        void handleExportSeedApp();
      } else if (action.type === 'properties') {
        setHistoryOpen(false);
        setThemeOpen(false);
        setCloudOpen(false);
        setPropertiesMetaLoading(true);
        if (isPublishedCloudWorkbench(activeApp?.cloud)) {
          setPropertiesCloudRefreshing(true);
        }
        setPropertiesOpen(true);
      } else if (action.type === 'reload') {
        void handleReloadApp(action.appId);
      } else if (action.type === 'stop') {
        handleStopApp(action.appId);
      } else if (action.type === 'toggle-background-run') {
        handleToggleBackgroundRun(action.appId);
      } else if (action.type === 'delete') {
        void handleDeleteApp();
      }
    });
  }, [activeApp, activeAppId, enterEditMode, exitEditMode, handleDeleteApp, handleExportSeedApp, handleInspectSeedAppArchive, handlePickAndInspectSeedApp, handleReloadApp, handleSelectApp, handleStopApp, handleToggleBackgroundRun, handleTogglePinApp, openHistoryPopover]);

  const isBuildProfile = editMode || Boolean(activeInitialBuild);
  const syncedBuilderPanelOpen = isBuildProfile && (builderPanelOpen || Boolean(pendingPrompt));
  useEffect(() => {
    if (isBuildProfile) {
      workbenchSidebar.setBuilderPanelOpen(syncedBuilderPanelOpen);
    }
  }, [isBuildProfile, syncedBuilderPanelOpen]);

  const handleToggleSelectMode = useCallback(() => {
    if (!selectMode) {
      setActiveSelectionId(null);
    }
    setSelectMode((prev) => !prev);
  }, [selectMode]);

  // Global in-app shortcuts (including events forwarded from sandboxed workbench iframe)
  useEffect(() => {
    if (loading || !active) return;
    const isHeroView = !activeInitialBuild && (creatingNew || !snapshot?.manifest.apps.length);
    const isCenteredClarify = Boolean(
      activeInitialBuild &&
        activeInitialBuild.appId === (activeInitialBuild.appId || activeAppId) &&
        !activeInitialBuild.stageRevealed,
    );
    const isGeneratingCanvas = Boolean(
      activeInitialBuild &&
        activeInitialBuild.stageRevealed &&
        activeInitialBuild.appId === (activeAppId || activeInitialBuild.appId) &&
        livePreviewMountedAppId !== activeInitialBuild.appId,
    );
    const handleShortcutEvent = (eventLike: KeyboardEventLike, prevent?: () => void) => {
      if (isShortcutRecordingActive() || eventLike.repeat) return;
      if (matchesShortcut(eventLike, shortcutBindings.voiceInput)) {
        prevent?.();
        setVoiceTriggerSeq((prev) => prev + 1);
        return;
      }
      if (isHeroView || isCenteredClarify) return;
      if (matchesShortcut(eventLike, shortcutBindings.toggleEditMode)) {
        if (!activeInitialBuild && activeApp) {
          prevent?.();
          if (editMode) exitEditMode();
          else enterEditMode();
        }
        return;
      }
      if (matchesShortcut(eventLike, shortcutBindings.toggleAssistant)) {
        prevent?.();
        if (editMode || Boolean(activeInitialBuild)) {
          setBuilderPanelOpen((prev) => {
            const next = !prev;
            if (activeAppId && externalDebugSessionsRef.current[activeAppId]) {
              userBuilderOverrideByAppRef.current[activeAppId] = next;
            }
            return next;
          });
        } else {
          setCopilotOpen((prev) => !prev);
        }
        return;
      }
      if (matchesShortcut(eventLike, shortcutBindings.toggleElementPicker)) {
        if ((editMode || Boolean(activeInitialBuild)) && !isGeneratingCanvas) {
          prevent?.();
          handleToggleSelectMode();
        }
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      handleShortcutEvent(event, () => {
        event.preventDefault();
        event.stopPropagation();
      });
    };
    const onIframeShortcut = (event: Event) => {
      const detail = (event as CustomEvent<KeyboardEventLike>).detail;
      if (detail && typeof detail.key === 'string') {
        handleShortcutEvent(detail);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('seed:workbench-shortcut-keydown', onIframeShortcut);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('seed:workbench-shortcut-keydown', onIframeShortcut);
    };
  }, [
    active,
    activeApp,
    activeAppId,
    creatingNew,
    editMode,
    enterEditMode,
    exitEditMode,
    handleToggleSelectMode,
    initialBuild,
    livePreviewMountedAppId,
    loading,
    shortcutBindings,
    snapshot?.manifest.apps.length,
  ]);

  const handleStartFromHero = async (input: {
    prompt: string;
    stylePrompt?: string;
    workbenchTheme?: WorkbenchThemeBinding;
    buildMode?: 'direct' | 'plan';
    attachments?: WorkbenchBuildAttachment[];
    model?: string;
    thinking?: string;
  }) => {
    if (scaffolding) return;
    setScaffolding(true);
    const suffix = `${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 4)}`;
    const appId = `app-${suffix}`;
    if (input.model) {
      writeAssistantModel('workbench-build', appId, input.model);
    }
    if (input.thinking) {
      writeAssistantThinking('workbench-build', appId, input.thinking);
    }
    if (input.buildMode) {
      writeAssistantBuildMode('workbench-build', appId, input.buildMode);
    }
    const name = deriveInitialAppName(
      input.prompt,
      t('workbench.actions.defaultAppName', '新微应用'),
    );

    // Start in Centered Clarification mode; reveal canvas stage only once real building starts
    pendingAskCheckSeqRef.current += 1;
    selectingAppIdRef.current = null;
    lastCheckedPendingAskAppRef.current = appId;
    activeAppIdRef.current = appId;
    scaffoldingAppIdRef.current = appId;
    setInitialBuild({ appId, prompt: input.prompt, stageRevealed: false });
    workbenchSidebar.setAppClarifying(appId, true);
    setLivePreviewMountedAppId(null);
    setCreatingNew(false);
    workbenchSidebar.setCreatingNew(false);
    setEditMode(true);
    workbenchSidebar.setAppEditing(appId, true);
    workbenchSidebar.setEditMode(true);
    setBuilderPanelOpen(true);
    setRuntimeErrorsByAppId((prev) => {
      if (!(appId in prev)) return prev;
      const next = { ...prev };
      delete next[appId];
      return next;
    });
    activitySeqRef.current += 1;
    setAiActivity({
      active: true,
      phase: 'thinking',
      label: t('workbench.canvas.cursorCreating'),
      seq: activitySeqRef.current,
    });

    try {
      const mentionedDatasetAttachments = (input.attachments ?? []).filter(
        (item): item is Extract<WorkbenchBuildAttachment, { kind: 'dataset' }> => item.kind === 'dataset',
      );
      const mentionedExternalDatasets = mentionedDatasetAttachments.filter(
        (item) => item.sourceKind !== 'managed_collection',
      );
      const mentionedDatasets = mentionedExternalDatasets.map((item) => item.datasetId);
      const mentionedDatasetProviders = Object.fromEntries(
        mentionedExternalDatasets
          .filter((item) => Boolean(item.providerPluginId))
          .map((item) => [item.datasetId, item.providerPluginId!]),
      );
      await window.motusSeed.workbenchCall({
        type: 'app.create',
        id: appId,
        name,
        description: '',
        template: 'blank',
        ...(mentionedDatasets.length > 0 ? { datasets: mentionedDatasets } : {}),
        ...(Object.keys(mentionedDatasetProviders).length > 0
          ? { datasetProviders: mentionedDatasetProviders }
          : {}),
        ...(input.workbenchTheme && input.workbenchTheme.kind !== 'follow-app'
          ? { theme: input.workbenchTheme }
          : {}),
      });
      await refreshSnapshot();
      if (initialBuildRef.current?.appId === appId && !initialBuildRef.current.stageRevealed) {
        workbenchSidebar.setAppClarifying(appId, true);
      }
      const initialBundle = await loadBundleForApp(appId);
      if (initialBundle?.bundleHash) {
        scaffoldBundleHashRef.current = { appId, hash: initialBundle.bundleHash };
      }
      scaffoldingAppIdRef.current = null;
      setPendingPrompt({
        id: `hero-${Date.now()}`,
        text: input.prompt,
        ...(input.buildMode ? { buildMode: input.buildMode } : {}),
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
        ...(input.stylePrompt?.trim() ? { stylePrompt: input.stylePrompt.trim() } : {}),
        ...(input.model ? { model: input.model } : {}),
        ...(input.thinking ? { thinking: input.thinking } : {}),
        autoOpen: false,
      });
    } catch (error) {
      scaffoldingAppIdRef.current = null;
      scaffoldBundleHashRef.current = null;
      clearAppComposerState(appId);
      setInitialBuild(null);
      workbenchSidebar.setAppClarifying(appId, false);
      setAiActivity(null);
      setCreatingNew(true);
      workbenchSidebar.setCreatingNew(true);
      toast.error(userFacingErrorMessage(error));
    } finally {
      scaffoldingAppIdRef.current = null;
      setScaffolding(false);
    }
  };

  const handleConfirmImport = async (options?: { conflictStrategy?: 'copy' | 'overwrite' }) => {
    const inspection = importDraft?.inspection;
    if (!importDraft || !inspection?.ok) return;
    setImporting(true);
    setImportProgress({ operation: 'import', stage: 'extracting', percent: 10 });
    try {
      const result = await window.motusSeed.workbenchCall<{
        appId?: string;
        verify?: { appId?: string };
        syncedCollections?: string[];
        collectionSyncWarnings?: string[];
        functionSyncWarnings?: string[];
      }>({
        type: 'seedapp.import',
        archivePath: importDraft.archivePath,
        approvedDatasets: inspection.requestedDatasets,
        approvedCapabilities: inspection.requestedCapabilities,
        ...(options?.conflictStrategy ? { conflictStrategy: options.conflictStrategy } : {}),
      });
      const importedAppId = result.appId || result.verify?.appId || inspection.meta?.id || '';
      const importedName = inspection.meta?.name || importedAppId;
      const syncWarnings = [...(result.collectionSyncWarnings ?? []), ...(result.functionSyncWarnings ?? [])];
      setImportDraft(null);
      setCreatingNew(false);
      workbenchSidebar.setCreatingNew(false);
      await refreshSnapshot();
      if (importedAppId) {
        await loadBundleForApp(importedAppId);
      }
      toast.success(
        t('workbench.actions.toastImported', {
          name: importedName,
          defaultValue: `已安全导入微应用「${importedName}」`,
        }),
      );
      if (syncWarnings.length > 0) {
        toast.warning(
          t('workbench.actions.toastImportPartialSyncWarning', {
            count: syncWarnings.length,
            defaultValue: `微应用已导入，但有 ${syncWarnings.length} 项云端表结构或函数未完成自动同步，请确认云端服务连接后重试发布。`,
          }),
        );
      }
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const handleRollback = async (oid: string) => {
    const targetId = historyAppId || activeAppId;
    if (!targetId) return;
    setRevertingOid(oid);
    try {
      await window.motusSeed.workbenchCall({
        type: 'git.revert',
        appId: targetId,
        oid,
        restoreData: Boolean(restoreDataMap[oid]),
      });
      toast.success(t('workbench.historyDrawer.rolledBack'));
      setHistoryOpen(false);
      setRuntimeErrorsByAppId((prev) => {
        if (!(targetId in prev)) return prev;
        const next = { ...prev };
        delete next[targetId];
        return next;
      });
      await refreshSnapshot();
      await loadBundleForApp(targetId);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setRevertingOid(null);
    }
  };

  const handleRequestAutoFix = (
    targetAppId: string,
    inlineError?: { message: string; stack?: string; source?: string },
  ) => {
    const fallbackError = runtimeErrorsByAppId[targetAppId] ?? null;
    const message = inlineError?.message?.trim() || fallbackError?.message?.trim() || '请检查最近一次运行错误';
    const stackText = inlineError?.stack?.trim() || fallbackError?.stack?.trim() || '';
    if (inlineError?.message?.trim()) {
      setRuntimeErrorsByAppId((prev) => ({
        ...prev,
        [targetAppId]: {
          appId: targetAppId,
          message: inlineError.message.trim(),
          ...(inlineError.stack ? { stack: inlineError.stack } : {}),
          timestamp: new Date().toISOString(),
        },
      }));
    }
    const stackSnippet = stackText
      ? `\n\n错误堆栈摘要：\n\`\`\`\n${stackText.split('\n').slice(0, 6).join('\n')}\n\`\`\``
      : '';
    setEditMode(true);
    workbenchSidebar.setAppEditing(targetAppId, true);
    workbenchSidebar.setEditMode(true);
    if (externalDebugSessionsRef.current[targetAppId]) {
      userBuilderOverrideByAppRef.current[targetAppId] = true;
    }
    setBuilderPanelOpen(true);
    setPendingPrompt({
      id: `autofix-${Date.now()}`,
      text: `当前微应用（${targetAppId}）在沙箱运行时报错：${message}。${stackSnippet}\n请调用 workbench_inspect 检查对应源码并修复该错误，然后通过 workbench_verify 和 workbench_publish 重新发布。`,
      autoOpen: true,
    });
  };

  const handleAdoptUpstreamWithAgent = async () => {
    if (!activeApp?.cloud?.isFork || adoptingUpstream) return;
    setAdoptingUpstream(true);
    try {
      const result = await window.motusSeed.workbenchCall<{
        mode: 'fast_forward' | 'already_synced' | 'needs_ai_merge';
        published: boolean;
        alreadySyncedFiles?: string[];
        appliedFiles: string[];
        deletedFiles: string[];
        conflictFiles: Array<{
          path: string;
          upstream_status: string;
          local_status: string;
          reason: 'overlapping' | 'local_unpushed';
        }>;
        file_comparisons: Array<{
          path: string;
          upstream_status: string;
          local_status: string;
          overlapping: boolean;
        }>;
        sync_status: {
          upstream_title: string | null;
          behind_count: number;
          upstream_head_commit_id: string | null;
          pending_commits: Array<{ seq: number; author_name: string; message: string }>;
        };
        upstreamHeadCommitId: string | null;
        verifyIssues?: string[];
      }>({ type: 'cloud.prepare_upstream_sync', appId: activeApp.id });

      setPendingAdoptedUpstreamCommitId(result.upstreamHeadCommitId);
      workbenchSidebar.setAppCloudDirty(activeApp.id, true);

      if (result.mode === 'already_synced') {
        await refreshSnapshot();
        toast.success(
          t(
            'workbench.cloud.toastUpstreamAlreadySynced',
            '本地已包含原工作台的最新更新，可在右上角点击「发布更新」同步到云端',
          ),
        );
        return;
      }

      if (result.mode === 'fast_forward' && result.published) {
        await refreshSnapshot();
        setLivePreviewMountedAppId(null);
        await loadBundleForApp(activeApp.id, 'published');
        toast.success(
          t('workbench.cloud.toastUpstreamFastForwarded', {
            count: result.appliedFiles.length + result.deletedFiles.length,
            defaultValue: `已无冲突同步原工作台的 ${result.appliedFiles.length + result.deletedFiles.length} 项文件变更，可在右上角点击发布同步到云端`,
          }),
        );
        return;
      }

      const commitListText = result.sync_status.pending_commits
        .map((c) => `- #${c.seq} (${c.author_name || '原作者'}): ${c.message}`)
        .join('\n');
      const changedUpstreamPaths = result.file_comparisons
        .filter((f) => f.upstream_status !== 'unchanged')
        .map(
          (f) =>
            `- ${f.path}（上游: ${f.upstream_status}，本地: ${f.local_status}${f.overlapping ? '，⚠️ 双方均有改动' : ''}）`,
        )
        .join('\n');
      const conflictLines = result.conflictFiles
        .map(
          (f) =>
            `- ${f.path}（${f.reason === 'local_unpushed' ? '本地有未发布修改' : '双方同时修改'}，上游: ${f.upstream_status}，本地: ${f.local_status}）`,
        )
        .join('\n');
      const autoAppliedSummary =
        result.appliedFiles.length > 0 || result.deletedFiles.length > 0
          ? `系统已将 ${result.appliedFiles.length} 个无冲突更新文件写入 .staging${
              result.deletedFiles.length > 0 ? `，并移除 ${result.deletedFiles.length} 个上游已删除文件` : ''
            }。完整上游源码与共同祖先快照已就绪，可直接用 workbench_read_file 读取。`
          : '完整上游源码与共同祖先快照已就绪，可直接用 workbench_read_file 读取（无截断）。';
      const verifyIssueBlock =
        result.verifyIssues && result.verifyIssues.length > 0
          ? ['', '【自动校验发现的问题（需一并修复）】', ...result.verifyIssues.map((msg) => `- ${msg}`)]
          : [];

      setEditMode(true);
      workbenchSidebar.setAppEditing(activeApp.id, true);
      workbenchSidebar.setEditMode(true);
      if (externalDebugSessionsRef.current[activeApp.id]) {
        userBuilderOverrideByAppRef.current[activeApp.id] = true;
      }
      setBuilderPanelOpen(true);
      setPendingPrompt({
        id: `adopt-upstream-${Date.now()}`,
        autoOpen: true,
        text: [
          `上游工作台「${result.sync_status.upstream_title || '原工作台'}」新增了 ${result.sync_status.behind_count} 条提交。请结合完整源码完成语义化融合（不要猜测或覆盖我的本地定制）：`,
          '',
          autoAppliedSummary,
          '',
          '【上游新增提交】',
          commitListText || '- （无详细提交摘要）',
          '',
          '【上游变更文件总览】',
          changedUpstreamPaths || '- （无文件差异）',
          ...(conflictLines ? ['', '【需重点融合的文件】', conflictLines] : []),
          ...verifyIssueBlock,
          '',
          '【执行步骤】',
          '1. 对每个需融合或关联的文件，调用 workbench_read_file 完整读取：',
          '   - 本地当前版本：workbench_read_file({ path, source: "staging", startLine, endLine })',
          '   - 上游最新版本：workbench_read_file({ path, source: "upstream", startLine, endLine })',
          '   - 共同祖先版本（如有）：workbench_read_file({ path, source: "upstream_base", startLine, endLine })',
          '2. 保留我在本地新增或定制的所有功能、文案与布局，将上游的新功能与修复自然融合进当前微应用（注意保留 meta.json 中的本地 app id 与 name）；',
          '3. 通过 workbench_write_staging 写入 .staging，调用 workbench_verify 和 workbench_publish 完成本地发布，并用中文简要说明采纳的变更与保留的本地定制。',
        ].join('\n'),
      });
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setAdoptingUpstream(false);
    }
  };

  const handleDismissUpstreamSync = async () => {
    if (!activeApp?.cloud?.isFork) return;
    try {
      await window.motusSeed.workbenchCall({ type: 'cloud.dismiss_sync', appId: activeApp.id });
      toast.success(t('workbench.cloud.toastUpstreamDismissed', '已忽略原工作台的本次更新提醒'));
      await refreshSyncStatus();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    }
  };

  const handleAssistantRunFinished = useCallback(
    (finishedProfile?: 'workbench-build' | 'workbench-copilot') => {
      if (finishedProfile === 'workbench-copilot') {
        return;
      }
      void refreshSnapshot().then(async (next) => {
        const targetId = next?.manifest.activeAppId || initialBuild?.appId || activeAppId;
        setLivePreviewMountedAppId(null);
        if (targetId) {
          const staged = await loadBundleForApp(targetId, 'staging');
          if (!staged) {
            await loadBundleForApp(targetId, 'published');
          }
        }
        setInitialBuild((prev) => (prev && prev.appId === targetId && prev.stageRevealed ? null : prev));
      });
    },
    [activeAppId, initialBuild?.appId, loadBundleForApp, refreshSnapshot],
  );

  const handleElementSelected = useCallback((selection: WorkbenchCanvasSelection) => {
    const isEditing = editMode || Boolean(initialBuild);
    setCanvasSelections((prev) => {
      let next: WorkbenchCanvasSelection[];
      if (selection.selector) {
        const existing = prev.find(
          (item) => item.mode === selection.mode && item.selector === selection.selector,
        );
        if (existing?.id) {
          if (isEditing) setActiveSelectionId(existing.id);
          next = prev.map((item) =>
            item.id === existing.id
              ? {
                  ...item,
                  rect: selection.rect,
                  ...(selection.anchor ? { anchor: selection.anchor } : {}),
                  visible: true,
                }
              : item,
          );
          canvasSelectionsRef.current = next;
          return next;
        }
      }
      const nextId = `sel-${++selectionSeqRef.current}-${Date.now().toString(36)}`;
      if (isEditing) {
        setActiveSelectionId(nextId);
      } else {
        setActiveSelectionId(null);
      }
      next = [...prev, { ...selection, id: nextId, visible: true }];
      canvasSelectionsRef.current = next;
      return next;
    });
  }, [editMode, initialBuild]);

  const handleUpdateSelectionComment = useCallback((id: string, comment: string) => {
    setCanvasSelections((prev) => {
      const next = prev.map((item) => (item.id === id ? { ...item, comment } : item));
      canvasSelectionsRef.current = next;
      return next;
    });
  }, []);

  const handleRemoveSelection = useCallback((id: string) => {
    setCanvasSelections((prev) => {
      const next = prev.filter((item) => item.id !== id);
      canvasSelectionsRef.current = next;
      return next;
    });
    setActiveSelectionId((prev) => (prev === id ? null : prev));
  }, []);

  const handleClearSelections = useCallback(() => {
    canvasSelectionsRef.current = [];
    setCanvasSelections([]);
    setActiveSelectionId(null);
  }, []);

  const handleFocusSelection = useCallback((id: string) => {
    setActiveSelectionId(id);
    setFocusSelectionReq({ id, seq: ++focusSeqRef.current });
  }, []);

  const handleCopilotQuote = useCallback(
    (input: {
      appId: string;
      references: NormalizedWorkbenchCopilotReference[];
      prompt?: string;
      autoSend?: boolean;
      replace?: boolean;
      open?: boolean;
    }): { ok: boolean; count?: number } => {
      const targetId = activeAppIdRef.current || activeAppId;
      if (!input.appId || input.appId !== targetId) {
        return { ok: false };
      }
      const isEditingNow = editMode || Boolean(initialBuild);
      if (isEditingNow) {
        toast.info(
          t(
            'workbench.assistant.quoteInEditModeHint',
            '当前处于编辑模式，退出编辑后即可自动唤起业务助手并附带该引用。',
          ),
        );
        return { ok: true, count: 0 };
      }

      const incomingItems: WorkbenchCanvasSelection[] = input.references.map((ref) => ({
        id: ref.id,
        mode: 'entity',
        label: ref.label,
        selector: '',
        tagName: ref.kind || 'entity',
        textSnippet: ref.summary || ref.label,
        className: '',
        rect: { x: 0, y: 0, width: 0, height: 0, viewportWidth: 0, viewportHeight: 0 },
        htmlSnippet: '',
        visible: false,
        ...(ref.kind ? { entityKind: ref.kind } : {}),
        ...(ref.summary ? { entitySummary: ref.summary } : {}),
        ...(ref.data !== undefined ? { entityData: ref.data } : {}),
        ...(ref.source ? { entitySource: ref.source } : {}),
      }));

      let next: WorkbenchCanvasSelection[];
      if (input.replace) {
        next = incomingItems.slice(0, WORKBENCH_COPILOT_REFERENCE_MAX_ITEMS);
      } else {
        const merged = [...canvasSelectionsRef.current];
        for (const item of incomingItems) {
          const existingIdx = merged.findIndex(
            (existing) => existing.mode === 'entity' && existing.id === item.id,
          );
          if (existingIdx >= 0) {
            merged[existingIdx] = item;
          } else {
            merged.push(item);
          }
        }
        next = merged.slice(-WORKBENCH_COPILOT_REFERENCE_MAX_ITEMS);
      }

      const shouldOpen = input.open !== false;
      if (shouldOpen) {
        setCopilotOpen(true);
      }

      if (input.autoSend) {
        const effectivePrompt =
          input.prompt?.trim() ||
          t('workbench.assistant.defaultPromptReferenceCopilot', '请结合我引用的内容分析关键信息并给出建议。');
        const encoded = encodePromptWithCanvasSelections(effectivePrompt, next, 'copilot');
        canvasSelectionsRef.current = [];
        setCanvasSelections([]);
        setActiveSelectionId(null);
        setSelectMode(false);
        setPendingCopilotDraft(null);
        setPendingPrompt({
          id: `copilot-quote-${Date.now()}-${++selectionSeqRef.current}`,
          text: encoded,
          autoOpen: shouldOpen,
        });
        return { ok: true, count: next.length };
      }

      canvasSelectionsRef.current = next;
      setCanvasSelections(next);
      setActiveSelectionId(null);
      if (shouldOpen || input.prompt?.trim()) {
        setPendingCopilotDraft({
          id: `copilot-draft-${Date.now()}-${++selectionSeqRef.current}`,
          ...(input.prompt?.trim() ? { text: input.prompt.trim() } : {}),
          focus: shouldOpen,
        });
      }
      return { ok: true, count: next.length };
    },
    [activeAppId, editMode, initialBuild, t],
  );

  const handleCopilotClearQuotes = useCallback(
    (input: { appId: string; ids?: string[] }) => {
      const targetId = activeAppIdRef.current || activeAppId;
      if (!input.appId || input.appId !== targetId) return;
      if (!input.ids || input.ids.length === 0) {
        canvasSelectionsRef.current = [];
        setCanvasSelections([]);
        setActiveSelectionId(null);
        return;
      }
      const removeSet = new Set(input.ids);
      setCanvasSelections((prev) => {
        const next = prev.filter((item) => !item.id || !removeSet.has(item.id));
        canvasSelectionsRef.current = next;
        return next;
      });
      setActiveSelectionId((prev) => (prev && removeSet.has(prev) ? null : prev));
    },
    [activeAppId],
  );

  const handleSandboxOpenAssistant = useCallback(
    (input: {
      appId?: string;
      prompt?: string;
      context?: Record<string, unknown>;
      references?: NormalizedWorkbenchCopilotReference[];
      autoSend?: boolean;
      replace?: boolean;
    }) => {
      if (onOpenAssistant) {
        onOpenAssistant({
          ...(input.prompt ? { prompt: input.prompt } : {}),
          ...(input.context ? { context: input.context } : {}),
        });
        return;
      }
      const targetAppId = input.appId || activeAppIdRef.current || activeAppId;
      if (!targetAppId) return;
      const refs: NormalizedWorkbenchCopilotReference[] =
        input.references && input.references.length > 0
          ? input.references
          : input.context && Object.keys(input.context).length > 0
            ? [
                {
                  id: `ctx:${targetAppId}`,
                  kind: t('workbench.assistant.referenceKindContext', '上下文'),
                  label: activeApp?.name || t('workbench.assistant.referenceKindDefault', '对象'),
                  data: input.context,
                },
              ]
            : [];
      handleCopilotQuote({
        appId: targetAppId,
        references: refs,
        ...(input.prompt ? { prompt: input.prompt } : {}),
        ...(input.autoSend !== undefined ? { autoSend: input.autoSend } : {}),
        ...(input.replace !== undefined ? { replace: input.replace } : {}),
        open: true,
      });
    },
    [activeApp?.name, activeAppId, handleCopilotQuote, onOpenAssistant, t],
  );

  useEffect(() => {
    if (!editMode && !initialBuild && !copilotOpen) {
      setSelectMode(false);
      setActiveSelectionId(null);
    }
  }, [copilotOpen, editMode, initialBuild]);

  const handleSelectionsRectsChange = useCallback(
    (updates: Array<{ id: string; rect: WorkbenchCanvasRect; visible: boolean }>) => {
      if (updates.length === 0) return;
      const updateMap = new Map(updates.map((u) => [u.id, u]));
      setCanvasSelections((prev) =>
        prev.map((item) => {
          if (!item.id) return item;
          const next = updateMap.get(item.id);
          if (!next) return item;
          const dx = next.rect.x - item.rect.x;
          const dy = next.rect.y - item.rect.y;
          return {
            ...item,
            rect: next.rect,
            visible: next.visible,
            ...(item.anchor
              ? {
                  anchor: {
                    x: item.anchor.x + dx,
                    y: item.anchor.y + dy,
                  },
                }
              : {}),
          };
        }),
      );
    },
    [],
  );

  const handleSubmitWithSelections = useCallback(
    (selections: readonly WorkbenchCanvasSelection[]) => {
      activeRunTargetRef.current = editMode || Boolean(initialBuild) ? (selections[0] ?? null) : null;
      canvasSelectionsRef.current = [];
      setSelectMode(false);
      setCanvasSelections([]);
      setActiveSelectionId(null);
    },
    [editMode, initialBuild],
  );

  const handleAgentActivity = useCallback(
    (event: WorkbenchAgentActivityEvent) => {
      const currentTargetId = activeAppId || initialBuild?.appId || '';
      if (event.appId !== currentTargetId && event.appId !== initialBuild?.appId) return;
      if (event.phase === 'idle') {
        activeRunTargetRef.current = null;
        setAiActivity({ active: false, phase: 'idle', label: '' });
        return;
      }

      if (
        event.phase === 'edit' ||
        event.phase === 'verify' ||
        event.phase === 'publish' ||
        Boolean(event.previewReady)
      ) {
        revealBuildStage(event.appId);
      }

      const isCreating = Boolean(initialBuild && initialBuild.appId === event.appId);
      const target = activeRunTargetRef.current;
      const targetName = target?.label;

      let label = isCreating ? t('workbench.canvas.cursorCreating') : t('workbench.canvas.cursorThinking');
      if (event.phase === 'inspect') {
        label = targetName
          ? t('workbench.canvas.cursorInspectTarget', { target: targetName })
          : t('workbench.canvas.cursorInspect');
      } else if (event.phase === 'edit') {
        const fileHint = event.activeFile || event.files?.[0];
        label = targetName
          ? t('workbench.canvas.cursorEditTarget', { target: targetName })
          : fileHint
            ? t('workbench.canvas.cursorEditFile', { file: fileHint })
            : t('workbench.canvas.cursorEdit');
      } else if (event.phase === 'verify') {
        label = t('workbench.canvas.cursorVerify');
      } else if (event.phase === 'publish') {
        label = t('workbench.canvas.cursorPublish');
      } else if (event.phase === 'done') {
        label = t('workbench.canvas.cursorDone');
      }

      const cursors = buildAdaptiveAiCursors({
        phase: event.phase,
        primaryLabel: label,
        selection: target,
        files: event.files,
        hintText: event.hintText,
      });

      activitySeqRef.current += 1;
      setAiActivity({
        active: event.phase !== 'done',
        phase: event.phase,
        label,
        ...(target?.selector ? { targetSelector: target.selector } : {}),
        ...(target?.rect ? { targetRect: target.rect } : {}),
        ...(event.hintText ? { hintText: event.hintText } : {}),
        cursors,
        seq: activitySeqRef.current,
      });

      if (event.previewReady && event.appId === currentTargetId) {
        void loadBundleForApp(event.appId, 'staging');
      }

      if (event.phase === 'done') {
        activeRunTargetRef.current = null;
      }
    },
    [activeAppId, initialBuild, loadBundleForApp, revealBuildStage, t],
  );

  const derivedEffectiveAppId = activeInitialBuild?.appId || activeAppId || '';
  const derivedIsEditStage = editMode || Boolean(activeInitialBuild);
  const derivedIsCenteredClarify = Boolean(
    activeInitialBuild && activeInitialBuild.appId === derivedEffectiveAppId && !activeInitialBuild.stageRevealed,
  );
  const derivedShowBuildRightPanel =
    derivedIsEditStage && (derivedIsCenteredClarify || builderPanelOpen || Boolean(pendingPrompt));
  const drawerState: 'centered' | 'open' | 'closed' = derivedIsCenteredClarify
    ? 'centered'
    : derivedShowBuildRightPanel
      ? 'open'
      : 'closed';
  const isSameAppLayoutTransition = Boolean(
    !loading && derivedEffectiveAppId && lastDrawerLayoutRef.current.appId === derivedEffectiveAppId,
  );
  const drawerLayoutAnimated = Boolean(
    isSameAppLayoutTransition &&
      !derivedIsCenteredClarify &&
      !resizingBuilderPanel &&
      !reducedMotion &&
      (lastDrawerLayoutRef.current.state !== drawerState || lastDrawerLayoutRef.current.animated),
  );
  const animateDrawerHorizontal = drawerLayoutAnimated;
  const animateStagePane = Boolean(drawerLayoutAnimated && !resizingCopilotPanel);

  const derivedApps = snapshot?.manifest.apps ?? [];
  const derivedShowHero = !activeInitialBuild && (creatingNew || derivedApps.length === 0);
  const shouldMountActive = Boolean(active && !loading && !derivedShowHero && !derivedIsCenteredClarify && activeAppId);
  const currentVisibleAppId = shouldMountActive ? activeAppId : '';
  currentVisibleAppIdRef.current = currentVisibleAppId;
  const rawMountedAppIds =
    shouldMountActive && !mountedAppIds.includes(activeAppId) ? [...mountedAppIds, activeAppId] : mountedAppIds;
  const keptMountedSet = useMemo(() => collectKeptAppIds(rawMountedAppIds), [backgroundRunAppIds, collectKeptAppIds, rawMountedAppIds]);
  const renderMountedAppIds = pruneGraceSuspendedApps(
    rawMountedAppIds,
    currentVisibleAppId,
    keptMountedSet,
    lastUsedOrderRef.current,
  );
  mountedAppIdsRef.current = renderMountedAppIds;
  const reportedRunningAppIds = useMemo(
    () => renderMountedAppIds.filter((id) => id === currentVisibleAppId || keptMountedSet.has(id)),
    [currentVisibleAppId, keptMountedSet, renderMountedAppIds],
  );

  useEffect(() => {
    if (!shouldMountActive || !activeAppId) return;
    touchAppLastUsed(activeAppId);
    setMountedAppIds((prev) => {
      const nextIds = prev.includes(activeAppId) ? prev : [...prev, activeAppId];
      return pruneGraceSuspendedApps(
        nextIds,
        currentVisibleAppId || activeAppId,
        collectKeptAppIds(nextIds),
        lastUsedOrderRef.current,
      );
    });
  }, [shouldMountActive, activeAppId, currentVisibleAppId, backgroundRunAppIds, touchAppLastUsed, collectKeptAppIds]);

  useEffect(() => {
    if (!shouldMountActive || !activeAppId || deletingAppIdsRef.current.has(activeAppId) || bundlesByAppId[activeAppId]) return;
    const source = workbenchSidebar.snapshot().editMode || workbenchSidebar.isAppEditing(activeAppId) ? 'staging' : 'published';
    void loadBundleForApp(activeAppId, source, source === 'staging' ? { fallbackToPublished: true } : undefined);
  }, [shouldMountActive, activeAppId, bundlesByAppId, loadBundleForApp]);

  useEffect(() => {
    const activeTimerSet = new Set(renderMountedAppIds);
    for (const [id, timer] of idleUnloadTimersRef.current) {
      if (!activeTimerSet.has(id) || id === currentVisibleAppId || keptMountedSet.has(id)) {
        window.clearTimeout(timer);
        idleUnloadTimersRef.current.delete(id);
      }
    }
    for (const id of renderMountedAppIds) {
      if (id === currentVisibleAppId || keptMountedSet.has(id)) continue;
      if (idleUnloadTimersRef.current.has(id)) continue;
      const timer = window.setTimeout(() => {
        idleUnloadTimersRef.current.delete(id);
        evictMountedApp(id);
      }, WORKBENCH_IDLE_GRACE_MS);
      idleUnloadTimersRef.current.set(id, timer);
    }
  }, [currentVisibleAppId, evictMountedApp, keptMountedSet, renderMountedAppIds]);

  useEffect(() => {
    workbenchSidebar.setMountedAppIds(reportedRunningAppIds);
    persistRunningAppIds(renderMountedAppIds);
  }, [persistRunningAppIds, renderMountedAppIds, reportedRunningAppIds]);

  useEffect(() => {
    if (!activeAppId || creatingNew) {
      setLegacySqliteBanner(null);
      return;
    }
    let cancelled = false;
    void window.motusSeed
      .workbenchCall<{
        hasLegacySqlite?: boolean;
        tables?: Array<{ name: string; rowCount: number }>;
        totalRows?: number;
      }>({
        type: 'migration.inspect_legacy_sqlite',
        appId: activeAppId,
      })
      .then((res) => {
        if (cancelled) return;
        if (res?.hasLegacySqlite && Array.isArray(res.tables) && res.tables.length > 0) {
          setLegacySqliteBanner({
            appId: activeAppId,
            tables: res.tables.map((tbl) => ({ name: tbl.name, rowCount: Number(tbl.rowCount ?? 0) })),
            totalRows: Number(res.totalRows ?? 0),
          });
        } else {
          setLegacySqliteBanner(null);
        }
      })
      .catch(() => {
        if (!cancelled) setLegacySqliteBanner(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeAppId, creatingNew]);

  const handleMigrateLegacySqlite = useCallback(async () => {
    if (!legacySqliteBanner || migratingLegacySqlite) return;
    setMigratingLegacySqlite(true);
    try {
      const res = await window.motusSeed.workbenchCall<{
        migrated?: boolean;
        tablesMigrated?: number;
        rowsMigrated?: number;
      }>({
        type: 'migration.run_legacy_sqlite',
        appId: legacySqliteBanner.appId,
      });
      setLegacySqliteBanner(null);
      await refreshSnapshot();
      toast.success(
        t('workbench.migration.toastSuccess', {
          tables: res?.tablesMigrated ?? legacySqliteBanner.tables.length,
          rows: res?.rowsMigrated ?? legacySqliteBanner.totalRows,
          defaultValue: `已将 ${res?.tablesMigrated ?? legacySqliteBanner.tables.length} 张本地旧表（${res?.rowsMigrated ?? legacySqliteBanner.totalRows} 条记录）迁移至 Edge 业务表`,
        }),
      );
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setMigratingLegacySqlite(false);
    }
  }, [legacySqliteBanner, migratingLegacySqlite, refreshSnapshot, t]);

  const handleStopExternalDebug = useCallback(async () => {
    if (!activeApp || !window.motusSeed) return;
    setStoppingExternalDebug(true);
    try {
      await window.motusSeed.workbenchCall({ type: 'dev.close_workspace', appId: activeApp.id });
      delete userBuilderOverrideByAppRef.current[activeApp.id];
      if (!builderPanelOpen && !workbenchSidebar.isAppRunningBuild(activeApp.id)) {
        setEditMode(false);
        workbenchSidebar.setEditMode(false);
        workbenchSidebar.setAppEditing(activeApp.id, false);
      }
      if (!workbenchSidebar.isAppEditing(activeApp.id)) {
        await loadBundleForApp(activeApp.id, 'published');
      }
    } finally {
      setStoppingExternalDebug(false);
    }
  }, [activeApp, builderPanelOpen, loadBundleForApp]);

  const handleApplyStagingDraft = useCallback(async () => {
    if (!activeApp || !window.motusSeed || applyingDraft) return;
    setApplyingDraft(true);
    try {
      const res = await window.motusSeed.workbenchCall<WorkbenchVerifyPublishResponse>({
        type: 'app.publish',
        appId: activeApp.id,
        commitMessage: 'chore: apply staging draft',
      });
      if (!res?.published) {
        const detail =
          res?.verify?.issues?.map((issue) => issue.message).filter(Boolean).join('；') ||
          t('workbench.errors.publishFailed', '请先修复工作台校验问题');
        toast.error(
          t('workbench.externalDebug.applyDraftFailed', {
            detail,
            defaultValue: `草稿校验未通过：${detail}`,
          }),
        );
        return;
      }
      delete userBuilderOverrideByAppRef.current[activeApp.id];
      await refreshSnapshot();
      if (!builderPanelOpen && !workbenchSidebar.isAppRunningBuild(activeApp.id)) {
        setEditMode(false);
        workbenchSidebar.setEditMode(false);
        workbenchSidebar.setAppEditing(activeApp.id, false);
      }
      await loadBundleForApp(activeApp.id, 'published');
      toast.success(t('workbench.externalDebug.applyDraftSuccess', '草稿已应用到本地工作台'));
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setApplyingDraft(false);
    }
  }, [activeApp, applyingDraft, builderPanelOpen, loadBundleForApp, refreshSnapshot, t]);

  const handleBuilderPanelOpenChange = useCallback(
    (open: boolean) => {
      const targetId = activeInitialBuild?.appId || activeAppId || '';
      if (targetId && externalDebugSessionsRef.current[targetId]) {
        userBuilderOverrideByAppRef.current[targetId] = open;
      } else if (targetId) {
        delete userBuilderOverrideByAppRef.current[targetId];
      }
      setBuilderPanelOpen(open);
    },
    [activeAppId, activeInitialBuild?.appId],
  );

  useEffect(() => {
    return () => {
      for (const timer of restoreTimersRef.current) {
        window.clearTimeout(timer);
      }
      restoreTimersRef.current = [];
      for (const timer of idleUnloadTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      idleUnloadTimersRef.current.clear();
      pendingRestoreIdsRef.current = [];
      workbenchSidebar.setMountedAppIds([]);
    };
  }, []);

  useLayoutEffect(() => {
    if (loading || !derivedEffectiveAppId) return;
    lastDrawerLayoutRef.current = {
      appId: derivedEffectiveAppId,
      state: drawerState,
      animated: drawerLayoutAnimated,
    };
  }, [derivedEffectiveAppId, drawerLayoutAnimated, drawerState, loading]);

  if (loading) {
    return <WorkbenchHomeSkeleton label={t('workbench.loading')} />;
  }

  if (loadError && !snapshot) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <p className="text-sm text-danger">{loadError}</p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void refreshSnapshot();
          }}
          className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm text-foreground hover:bg-muted"
        >
          {t('workbench.retry')}
        </button>
      </div>
    );
  }

  const apps = snapshot?.manifest.apps ?? [];
  const effectiveAppId = activeInitialBuild?.appId || activeAppId || '';
  const isEditStage = editMode || Boolean(activeInitialBuild);
  const showHero = !activeInitialBuild && (creatingNew || apps.length === 0);
  const isCenteredClarify = Boolean(
    activeInitialBuild && activeInitialBuild.appId === effectiveAppId && !activeInitialBuild.stageRevealed,
  );
  const showGeneratingCanvas = Boolean(
    activeInitialBuild &&
      activeInitialBuild.stageRevealed &&
      activeInitialBuild.appId === effectiveAppId &&
      livePreviewMountedAppId !== activeInitialBuild.appId,
  );

  const activeExternalDebug = activeApp ? externalDebugSessions[activeApp.id] : undefined;
  const externalDebugSourceLabel =
    activeExternalDebug?.source.label?.trim() ||
    activeExternalDebug?.source.id?.trim() ||
    t('workbench.externalDebug.defaultSource', '外部工具');
  const hasUnappliedStagingDraft = Boolean(
    activeApp &&
      !activeExternalDebug &&
      snapshot?.stagedDraftAppIds?.includes(activeApp.id) &&
      !activeInitialBuild &&
      !workbenchSidebar.isAppRunningBuild(activeApp.id),
  );

  const externalDebugDescription = activeExternalDebug?.watching
    ? t('workbench.externalDebug.bannerWatching', {
        source: externalDebugSourceLabel,
        defaultValue: `${externalDebugSourceLabel} 正在调试草稿 · 实时热更新中`,
      })
    : t('workbench.externalDebug.bannerPreviewing', {
        source: externalDebugSourceLabel,
        defaultValue: `${externalDebugSourceLabel} 正在预览草稿`,
      });
  const externalDebugToolbar = activeExternalDebug && activeApp ? (
    <div className="flex h-7 min-w-0 max-w-full items-center gap-2 rounded-lg border border-border/75 bg-muted/45 px-2 text-[11.5px]">
      <div className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
        <Tooltip content={externalDebugDescription} side="bottom">
          <span className="inline-flex shrink-0" role="img" aria-label={externalDebugDescription}>
            <Plug
              size={14}
              className={`text-emerald-600 dark:text-emerald-400 ${activeExternalDebug.watching && !reducedMotion ? 'motion-safe:animate-pulse' : ''}`}
              aria-hidden="true"
            />
          </span>
        </Tooltip>
        <span className="hidden truncate font-medium @[460px]/debug-status:inline">
          {externalDebugDescription}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
        <button
          type="button"
          className="shrink-0 cursor-pointer rounded-sm text-[11.5px] text-foreground hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 disabled:cursor-default disabled:opacity-50"
          disabled={applyingDraft || stoppingExternalDebug}
          aria-busy={applyingDraft || undefined}
          onClick={() => void handleApplyStagingDraft()}
        >
          {t('workbench.externalDebug.applyDraft', '应用草稿')}
        </button>
        <button
          type="button"
          className="shrink-0 cursor-pointer rounded-sm text-[11.5px] text-danger transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger/30 disabled:cursor-default disabled:opacity-50"
          disabled={stoppingExternalDebug || applyingDraft}
          aria-busy={stoppingExternalDebug || undefined}
          onClick={() => void handleStopExternalDebug()}
        >
          {t('workbench.externalDebug.stopButton', '结束调试')}
        </button>
      </div>
    </div>
  ) : null;

  const sharedBanners = (
    <>
      {hasUnappliedStagingDraft && activeApp && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/[0.08] px-3.5 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-foreground">
            <Plug size={14} className="shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            <span className="truncate font-medium">
              {t('workbench.externalDebug.unpublishedDraftBanner', '当前工作台有未应用的草稿修改，应用后退出编辑也会保留')}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {!isEditStage && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => enterEditMode()}
              >
                <span>{t('workbench.externalDebug.viewDraft', '查看草稿')}</span>
              </Button>
            )}
            <Button
              size="xs"
              disabled={applyingDraft}
              onClick={() => void handleApplyStagingDraft()}
            >
              {applyingDraft ? <Loader2 size={12} className="animate-spin" /> : null}
              <span>{t('workbench.externalDebug.applyDraft', '应用草稿')}</span>
            </Button>
          </div>
        </div>
      )}
      {activeApp?.sampleSeed &&
        !activeApp.sampleSeed.dismissed &&
        (() => {
          const totalSeedRows = Object.values(activeApp.sampleSeed.collections ?? {}).reduce(
            (sum, col) => sum + (col.rowIds?.length ?? 0),
            0,
          );
          if (totalSeedRows <= 0) return null;
          return (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-info-border bg-info-soft px-3.5 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2 text-foreground">
                <Database size={14} className="shrink-0 text-info" />
                <span className="truncate">
                  {t('workbench.templates.sampleDataBannerText', {
                    title: activeApp.sampleSeed.templateTitle,
                    count: totalSeedRows,
                    defaultValue: `当前包含模板「${activeApp.sampleSeed.templateTitle}」自带的示例数据（共 ${totalSeedRows} 条）`,
                  })}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  disabled={clearingSampleData || dismissingSampleBanner}
                  onClick={() => setClearSampleConfirmOpen(true)}
                >
                  {clearingSampleData ? <Loader2 size={12} className="animate-spin" /> : null}
                  <span>{t('workbench.templates.clearSampleAction', '一键清空示例数据')}</span>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={clearingSampleData || dismissingSampleBanner}
                  onClick={async () => {
                    if (!window.motusSeed?.workbenchTemplateCall) return;
                    setDismissingSampleBanner(true);
                    try {
                      await window.motusSeed.workbenchTemplateCall({
                        kind: 'dismiss_sample_banner',
                        appId: activeApp.id,
                      });
                      await refreshSnapshot();
                    } catch (err) {
                      toast.error(userFacingErrorMessage(err));
                    } finally {
                      setDismissingSampleBanner(false);
                    }
                  }}
                >
                  {t('workbench.templates.keepAndDismiss', '保留并关闭')}
                </Button>
              </div>
            </div>
          );
        })()}

      {legacySqliteBanner && activeApp && legacySqliteBanner.appId === activeApp.id && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-500/25 bg-amber-500/10 px-3.5 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-foreground">
            <Database size={14} className="shrink-0 text-amber-600 dark:text-amber-400" />
            <span className="truncate">
              {t('workbench.migration.legacySqliteBanner', {
                tables: legacySqliteBanner.tables.length,
                rows: legacySqliteBanner.totalRows,
                defaultValue: `检测到旧版工作台本地数据（${legacySqliteBanner.tables.length} 张表 · ${legacySqliteBanner.totalRows} 条记录），本地 SQLite 写入已停用，请一键迁移到 Edge 云端业务表。`,
              })}
            </span>
          </div>
          <Button
            size="xs"
            disabled={migratingLegacySqlite}
            onClick={() => void handleMigrateLegacySqlite()}
          >
            {migratingLegacySqlite ? <Loader2 size={12} className="animate-spin" /> : null}
            <span>{t('workbench.migration.migrateButton', '迁移到 Edge 业务表')}</span>
          </Button>
        </div>
      )}

      {activeApp?.cloud?.isFork &&
        syncStatus &&
        syncStatus.behind_count > 0 &&
        !(
          effectivePendingAdoptedUpstreamCommitId &&
          syncStatus.upstream_head_commit_id === effectivePendingAdoptedUpstreamCommitId
        ) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/60 px-3.5 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-foreground">
            <CopyPlus size={14} className="shrink-0 text-primary" />
            <span className="truncate">
              {t('workbench.cloud.bannerUpstreamUpdates', {
                title: syncStatus.upstream_title || t('workbench.cloud.defaultOriginalTitle', '原工作台'),
                count: syncStatus.behind_count,
                defaultValue: `原工作台「${syncStatus.upstream_title || '原工作台'}」有 ${syncStatus.behind_count} 项新更新，可让 AI 助手帮你查看并按需合并`,
              })}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              size="xs"
              disabled={adoptingUpstream}
              onClick={() => void handleAdoptUpstreamWithAgent()}
            >
              {adoptingUpstream ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
              <span>{t('workbench.cloud.bannerSyncUpdates', '同步更新')}</span>
            </Button>
            <Button
              variant="outline"
              size="xs"
              onClick={() => void handleDismissUpstreamSync()}
            >
              {t('workbench.cloud.bannerDismiss', '忽略')}
            </Button>
          </div>
        </div>
      )}

      {runtimeError && activeApp && runtimeError.appId === activeApp.id && (
        <div className="flex items-center justify-between gap-2 border-b border-danger/30 bg-danger/10 px-3 py-2 text-xs">
          <div className="flex min-w-0 items-center gap-2 text-danger">
            <AlertTriangle size={14} className="shrink-0" />
            <span className="truncate font-medium">
              {t('workbench.builder.runtimeErrorPrefix')}: {runtimeError.message}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleRequestAutoFix(activeApp.id)}
            className="shrink-0 rounded-md bg-danger px-2.5 py-1 text-xs font-medium text-white hover:opacity-90"
          >
            {t('workbench.builder.autoFix')}
          </button>
        </div>
      )}
    </>
  );

  const voiceShortcutLabel = formatShortcutTooltip(shortcutBindings.voiceInput);

  const sandboxViewportContent = (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {renderMountedAppIds.map((mountedId) => {
        const isCurrentApp = mountedId === activeAppId && !showHero && !isCenteredClarify;
        const isFrameActive = active && isCurrentApp;
        return (
          <div
            key={mountedId}
            data-workbench-frame-app-id={mountedId}
            data-workbench-frame-active={isCurrentApp ? 'true' : 'false'}
            aria-hidden={!isCurrentApp || undefined}
            inert={!isCurrentApp ? true : undefined}
            className={
              isCurrentApp
                ? 'relative z-10 flex h-full min-h-0 w-full flex-1 flex-col'
                : 'pointer-events-none opacity-0 [contain:strict] absolute inset-0 z-0 flex h-full min-h-0 w-full flex-col'
            }
          >
            <WorkbenchSandboxFrame
              key={`${mountedId}:${frameReloadNonceByAppId[mountedId] ?? 0}`}
              appId={mountedId}
              active={isFrameActive}
              keepRunningInBackground={backgroundRunSet.has(mountedId)}
              bundle={bundlesByAppId[mountedId] ?? null}
              resolvedTheme={resolvedTheme}
              themeRevision={themeRevision}
              workbenchTheme={snapshot?.manifest.apps.find((app) => app.id === mountedId)?.theme}
              plugins={plugins}
              selectMode={isFrameActive && (isEditStage || copilotOpen) ? selectMode : false}
              canvasSelections={
                isFrameActive && (isEditStage || copilotOpen) ? canvasSelections : EMPTY_CANVAS_SELECTIONS
              }
              activeSelectionId={isFrameActive && (isEditStage || copilotOpen) ? activeSelectionId : null}
              commentOverlayVariant={isEditStage ? 'annotation' : 'reference'}
              focusRequest={isFrameActive ? focusSelectionReq : null}
              previewScale={stageScale}
              voiceShortcutLabel={voiceShortcutLabel}
              aiActivity={isFrameActive && !showGeneratingCanvas ? aiActivity : null}
              onElementSelected={handleElementSelected}
              onSelectModeChange={setSelectMode}
              onSelectionCleared={handleClearSelections}
              onActiveSelectionChange={setActiveSelectionId}
              onUpdateSelectionComment={handleUpdateSelectionComment}
              onRemoveSelection={handleRemoveSelection}
              onSelectionsRectsChange={handleSelectionsRectsChange}
              onBundleMounted={({ appId: mountedAppId, source }) => {
                if (source === 'staging' && mountedAppId === effectiveAppId) {
                  setLivePreviewMountedAppId(mountedAppId);
                }
              }}
              onCapabilityRpcState={handleCapabilityRpcState}
              onRegisterWebSnapshotCapture={handleRegisterWebSnapshotCapture}
              onNavigateApp={onNavigateApp}
              onOpenAssistant={handleSandboxOpenAssistant}
              onCopilotQuote={handleCopilotQuote}
              onCopilotClearQuotes={handleCopilotClearQuotes}
              onRuntimeError={(err) =>
                setRuntimeErrorsByAppId((prev) => ({
                  ...prev,
                  [err.appId]: { ...err, timestamp: new Date().toISOString() },
                }))
              }
              onRequestAutoFix={handleRequestAutoFix}
              onRequestRollback={(targetAppId) => void openHistoryPopover(targetAppId)}
            />
          </div>
        );
      })}

      <AnimatePresence>
        {showGeneratingCanvas && activeInitialBuild && (
          <div className="absolute inset-0 z-20 flex flex-col">
            <WorkbenchGeneratingCanvas aiActivity={aiActivity} resolvedTheme={resolvedTheme} active={active} />
          </div>
        )}
      </AnimatePresence>

      {!isEditStage && copilotOpen && selectMode && (
        <div
          data-slot="copilot-select-mode-banner"
          className="pointer-events-none absolute inset-x-0 top-3 z-30 flex justify-center px-3"
        >
          <div className="pointer-events-auto inline-flex max-w-full items-center gap-2 rounded-full border border-[#007aff]/25 bg-background/92 py-1 pr-1.5 pl-3 text-[12px] text-foreground shadow-lg backdrop-blur-xl dark:border-[#0a84ff]/35 dark:bg-[#1e2026]/92">
            <Crosshair size={13} className="shrink-0 text-[#007aff] dark:text-[#60a5fa]" />
            <span className="truncate text-muted-foreground">
              {t('workbench.canvas.copilotSelectModeBanner', '点击元素或拖拽框选引用 · Esc 退出')}
            </span>
            <button
              type="button"
              onClick={() => setSelectMode(false)}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full bg-[#007aff] px-2.5 py-0.5 text-[11.5px] font-medium text-white transition-opacity hover:opacity-90 dark:bg-[#0a84ff]"
            >
              <span>{t('workbench.preview.exitSelectArea', '退出圈选')}</span>
              {canvasSelections.length > 0 && (
                <span className="rounded-full bg-white/25 px-1.5 text-[10.5px] tabular-nums">
                  {canvasSelections.length}
                </span>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const showBuildRightPanel =
    isEditStage && (isCenteredClarify || builderPanelOpen || Boolean(pendingPrompt));
  const splitContainerWidth = splitContainerRef.current?.clientWidth;
  const maxBuilderPanelWidth =
    splitContainerWidth && splitContainerWidth > 0
      ? Math.min(BUILDER_PANEL_MAX_WIDTH, Math.max(BUILDER_PANEL_MIN_WIDTH, Math.floor(splitContainerWidth - STAGE_MIN_WIDTH)))
      : BUILDER_PANEL_MAX_WIDTH;
  const effectiveBuilderPanelWidth = clampBuilderPanelWidth(builderPanelWidth, splitContainerWidth);
  const BUILDER_PANEL_SEPARATOR_WIDTH = 4;
  const builderDrawerTotalWidth = effectiveBuilderPanelWidth + BUILDER_PANEL_SEPARATOR_WIDTH;

  const maxCopilotPanelWidth = maxBuilderPanelWidth;
  const effectiveCopilotPanelWidth = clampBuilderPanelWidth(copilotPanelWidth, splitContainerWidth);
  const copilotDrawerTotalWidth = effectiveCopilotPanelWidth + BUILDER_PANEL_SEPARATOR_WIDTH;
  const copilotCornerPosClass =
    copilotCorner === 'top-left'
      ? 'top-4 left-4'
      : copilotCorner === 'top-right'
        ? 'top-4 right-4'
        : copilotCorner === 'bottom-left'
          ? 'bottom-4 left-4'
          : 'bottom-4 right-4';
  const isCopilotLeftCorner = copilotCorner === 'top-left' || copilotCorner === 'bottom-left';
  const showCopilotRightPanel = !isEditStage && copilotDocked && copilotOpen;

  return (
    <LayoutGroup id="workbench-composer">
      <div
        data-workbench-layout={showHero || isCenteredClarify ? undefined : 'framed'}
        className="relative flex h-full min-h-0 flex-col"
      >
        {(resizingBuilderPanel || resizingCopilotPanel) && (
          <div className="fixed inset-0 z-50 cursor-col-resize select-none" aria-hidden="true" />
        )}
        {showHero && (
          <div className="relative z-20 flex h-full min-h-0 flex-1 flex-col bg-[var(--seed-canvas-bg)]">
            <WorkbenchNewHero
              busy={scaffolding}
              resolvedTheme={resolvedTheme}
              plugins={plugins}
              workbenches={heroWorkbenchCandidates}
              workbenchesLoading={cloudMentionWorkbenches.loading}
              onRefreshWorkbenches={() => void loadCloudMentionWorkbenches()}
              voiceShortcutLabel={voiceShortcutLabel}
              voiceTriggerSeq={voiceTriggerSeq}
              onSubmitPrompt={(input) => void handleStartFromHero(input)}
              onImportSeedAppArchive={(archivePath) => void handleInspectSeedAppArchive(archivePath)}
            />
          </div>
        )}
        <div
          ref={splitContainerRef}
          aria-hidden={showHero || undefined}
          inert={showHero ? true : undefined}
          className={
            showHero
              ? 'pointer-events-none opacity-0 [contain:strict] absolute inset-0 z-0 flex min-h-0 flex-1 overflow-hidden'
              : 'relative z-10 flex min-h-0 flex-1 overflow-hidden'
          }
        >
            <div
              data-slot="workbench-stage-pane"
              data-state={isCenteredClarify ? 'hidden' : 'open'}
              aria-hidden={isCenteredClarify || undefined}
              inert={isCenteredClarify ? true : undefined}
              className={
                isCenteredClarify
                  ? 'pointer-events-none flex min-w-0 flex-1 overflow-hidden'
                  : 'relative flex min-w-0 flex-1'
              }
              style={{
                opacity: isCenteredClarify ? 0 : 1,
                transform: isCenteredClarify ? 'translate3d(-16px, 0, 0)' : undefined,
                transition: animateStagePane
                  ? 'opacity 240ms ease-out 60ms, transform 320ms cubic-bezier(0.22, 1, 0.36, 1)'
                  : 'none',
              }}
            >
              <WorkbenchPreviewStage
                editChrome={isEditStage}
                device={isEditStage ? previewDevice : 'desktop'}
                onDeviceChange={handlePreviewDeviceChange}
                zoom={isEditStage ? previewZoom : 'auto'}
                onZoomChange={handlePreviewZoomChange}
                orientation={isEditStage ? previewOrientation : 'portrait'}
                onOrientationChange={handlePreviewOrientationChange}
                selectMode={isEditStage ? selectMode : false}
                selectionCount={isEditStage ? canvasSelections.length : 0}
                onToggleSelectMode={
                  isEditStage && !showGeneratingCanvas ? handleToggleSelectMode : undefined
                }
                onScaleChange={setStageScale}
                toolbarStatus={externalDebugToolbar}
                banners={sharedBanners}
              >
                {sandboxViewportContent}
              </WorkbenchPreviewStage>

              {!isCenteredClarify && !isEditStage && copilotDocked && !copilotOpen && (() => {
                const activeCopilotConfig = activeAppId
                  ? (sidebarState.copilotConfigsByAppId[activeAppId] ?? null)
                  : null;
                return (
                  <div className={`pointer-events-auto absolute ${copilotCornerPosClass} z-30`}>
                    <Tooltip
                      content={
                        activeCopilotConfig?.name
                          ? t('workbench.actions.expandNamedCopilot', {
                              name: activeCopilotConfig.name,
                              defaultValue: `展开${activeCopilotConfig.name}`,
                            })
                          : t('workbench.actions.expandCopilot', '展开业务助手')
                      }
                      shortcut={formatShortcutTooltip(shortcutBindings.toggleAssistant)}
                      side={isCopilotLeftCorner ? 'right' : 'left'}
                    >
                      <button
                        type="button"
                        onClick={() => setCopilotOpen(true)}
                        aria-label={
                          activeCopilotConfig?.name
                            ? t('workbench.actions.openNamedCopilotAria', {
                                name: activeCopilotConfig.name,
                                defaultValue: `打开${activeCopilotConfig.name}`,
                              })
                            : t('workbench.actions.openCopilotAria', '打开工作台业务助手')
                        }
                        style={getLiquidGlassFloatingStyle(resolvedTheme === 'dark' ? 'dark' : 'light', 'launcher')}
                        className="grid h-10 w-10 cursor-pointer place-items-center rounded-full text-foreground transition-[transform,background-color] hover:scale-[1.04] hover:bg-black/[0.04] dark:hover:bg-white/[0.08]"
                      >
                        <WorkbenchCopilotAvatar
                          icon={activeCopilotConfig?.icon}
                          size={18}
                          className="h-[19px] w-[19px] text-foreground"
                        />
                      </button>
                    </Tooltip>
                  </div>
                );
              })()}
            </div>

            <div
              data-slot="workbench-builder-drawer"
              data-state={drawerState}
              aria-hidden={!isCenteredClarify && !showBuildRightPanel}
              inert={!isCenteredClarify && !showBuildRightPanel ? true : undefined}
              className={
                isCenteredClarify || showBuildRightPanel
                  ? 'flex h-full min-h-0 shrink-0 overflow-hidden'
                  : 'pointer-events-none flex h-full min-h-0 shrink-0 overflow-hidden'
              }
              style={{
                width: isCenteredClarify
                  ? '100%'
                  : showBuildRightPanel
                    ? `${builderDrawerTotalWidth}px`
                    : '0px',
                transition: animateDrawerHorizontal
                  ? 'width 300ms cubic-bezier(0.22, 1, 0.36, 1)'
                  : 'none',
              }}
            >
              <div
                data-slot="workbench-builder-drawer-inner"
                className="flex h-full min-h-0 shrink-0"
                style={{
                  width: isCenteredClarify ? '100%' : `${builderDrawerTotalWidth}px`,
                  opacity: isCenteredClarify || showBuildRightPanel ? 1 : 0,
                  transform: isCenteredClarify || showBuildRightPanel ? 'translate3d(0, 0, 0)' : 'translate3d(20px, 0, 0)',
                  transition: animateDrawerHorizontal
                    ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out'
                    : 'none',
                }}
              >
                {!isCenteredClarify && (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={t('workbench.actions.resizeBuilderAria', '调整构建助手面板宽度')}
                    aria-valuemin={BUILDER_PANEL_MIN_WIDTH}
                    aria-valuemax={maxBuilderPanelWidth}
                    aria-valuenow={effectiveBuilderPanelWidth}
                    tabIndex={0}
                    onPointerDown={startBuilderPanelResize}
                    onDoubleClick={() => setBuilderPanelWidth(BUILDER_PANEL_DEFAULT_WIDTH)}
                    onKeyDown={(event) => {
                      if (event.key === 'ArrowLeft') {
                        event.preventDefault();
                        setBuilderPanelWidth((prev) => clampBuilderPanelWidth(prev + 16, splitContainerRef.current?.clientWidth));
                      } else if (event.key === 'ArrowRight') {
                        event.preventDefault();
                        setBuilderPanelWidth((prev) => clampBuilderPanelWidth(prev - 16, splitContainerRef.current?.clientWidth));
                      } else if (event.key === 'Home') {
                        event.preventDefault();
                        setBuilderPanelWidth(BUILDER_PANEL_DEFAULT_WIDTH);
                      }
                    }}
                    title={t('workbench.actions.resizePanelTitle', '拖动调整面板宽度（双击恢复默认）')}
                    className={`relative z-10 w-1 shrink-0 touch-none cursor-col-resize select-none outline-none before:absolute before:inset-y-0 before:-inset-x-1 after:pointer-events-none after:absolute after:inset-y-3 after:left-1/2 after:w-px after:-translate-x-1/2 after:rounded-full after:transition-colors ${
                      resizingBuilderPanel
                        ? 'after:bg-input'
                        : 'hover:after:bg-input focus-visible:after:bg-input'
                    }`}
                  />
                )}
                {!showHero && (isEditStage || builderExitMounted) && (
                  <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
                    <WorkbenchAssistantPanel
                      appId={effectiveAppId}
                      appName={activeApp?.name}
                      profile="workbench-build"
                      presentation={isCenteredClarify ? 'centered' : 'docked'}
                      resolvedTheme={resolvedTheme}
                      open={isEditStage && showBuildRightPanel}
                      onOpenChange={handleBuilderPanelOpenChange}
                      canvasSelections={canvasSelections}
                      activeSelectionId={activeSelectionId}
                      onFocusSelection={handleFocusSelection}
                      onRemoveSelection={handleRemoveSelection}
                      onClearSelections={handleClearSelections}
                      onSubmitWithSelections={handleSubmitWithSelections}
                      onAgentActivity={handleAgentActivity}
                      aiActivity={aiActivity}
                      pendingPrompt={isEditStage ? pendingPrompt : null}
                      onPendingPromptConsumed={() => setPendingPrompt(null)}
                      onRunFinished={handleAssistantRunFinished}
                      voiceShortcutLabel={voiceShortcutLabel}
                      voiceTriggerSeq={voiceTriggerSeq}
                      scaffolding={scaffolding}
                      workbenches={assistantWorkbenchCandidates}
                      workbenchesLoading={cloudMentionWorkbenches.loading}
                      onRefreshWorkbenches={() => void loadCloudMentionWorkbenches()}
                    />
                  </div>
                )}
              </div>
            </div>

            {!isCenteredClarify && (
              <div
                data-slot="workbench-copilot-slot"
                data-dock-mode={copilotDocked ? 'docked' : 'floating'}
                aria-hidden={copilotDocked && !showCopilotRightPanel ? true : undefined}
                inert={copilotDocked && !showCopilotRightPanel ? true : undefined}
                className={
                  copilotDocked
                    ? showCopilotRightPanel
                      ? 'flex h-full min-h-0 shrink-0 overflow-hidden'
                      : 'pointer-events-none flex h-full min-h-0 shrink-0 overflow-hidden'
                    : 'pointer-events-none absolute inset-0 z-30'
                }
                style={
                  copilotDocked
                    ? {
                        width: showCopilotRightPanel ? `${copilotDrawerTotalWidth}px` : '0px',
                        transition:
                          resizingCopilotPanel || reducedMotion
                            ? 'none'
                            : 'width 300ms cubic-bezier(0.22, 1, 0.36, 1)',
                      }
                    : undefined
                }
              >
                <div
                  className={copilotDocked ? 'flex h-full min-h-0 shrink-0' : 'h-full w-full'}
                  style={
                    copilotDocked
                      ? {
                          width: `${copilotDrawerTotalWidth}px`,
                          opacity: showCopilotRightPanel ? 1 : 0,
                          transform: showCopilotRightPanel ? 'translate3d(0, 0, 0)' : 'translate3d(20px, 0, 0)',
                          transition:
                            resizingCopilotPanel || reducedMotion
                              ? 'none'
                              : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out',
                        }
                      : undefined
                  }
                >
                  {copilotDocked && (
                    <div
                      key="copilot-separator"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={t('workbench.actions.resizeCopilotAria', '调整业务助手面板宽度')}
                      aria-valuemin={BUILDER_PANEL_MIN_WIDTH}
                      aria-valuemax={maxCopilotPanelWidth}
                      aria-valuenow={effectiveCopilotPanelWidth}
                      tabIndex={0}
                      onPointerDown={startCopilotPanelResize}
                      onDoubleClick={() => setCopilotPanelWidth(BUILDER_PANEL_DEFAULT_WIDTH)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowLeft') {
                          event.preventDefault();
                          setCopilotPanelWidth((prev) =>
                            clampBuilderPanelWidth(prev + 16, splitContainerRef.current?.clientWidth),
                          );
                        } else if (event.key === 'ArrowRight') {
                          event.preventDefault();
                          setCopilotPanelWidth((prev) =>
                            clampBuilderPanelWidth(prev - 16, splitContainerRef.current?.clientWidth),
                          );
                        } else if (event.key === 'Home') {
                          event.preventDefault();
                          setCopilotPanelWidth(BUILDER_PANEL_DEFAULT_WIDTH);
                        }
                      }}
                      title={t('workbench.actions.resizePanelTitle', '拖动调整面板宽度（双击恢复默认）')}
                      className={`relative z-10 w-1 shrink-0 touch-none cursor-col-resize select-none outline-none before:absolute before:inset-y-0 before:-inset-x-1 after:pointer-events-none after:absolute after:inset-y-3 after:left-1/2 after:w-px after:-translate-x-1/2 after:rounded-full after:transition-colors ${
                        resizingCopilotPanel
                          ? 'after:bg-input'
                          : 'hover:after:bg-input focus-visible:after:bg-input'
                      }`}
                    />
                  )}
                  {!showHero && (!isEditStage || copilotExitMounted) && (
                    <div
                      key="copilot-panel-wrap"
                      className={copilotDocked ? 'flex h-full min-h-0 min-w-0 flex-1 flex-col' : 'h-full w-full'}
                    >
                      <WorkbenchAssistantPanel
                        key="workbench-copilot-panel"
                        appId={effectiveAppId}
                        appName={activeApp?.name}
                        profile="workbench-copilot"
                        presentation={copilotDocked ? 'docked' : 'floating'}
                        resolvedTheme={resolvedTheme}
                        open={!isEditStage && copilotOpen}
                        onOpenChange={setCopilotOpen}
                        copilotCorner={copilotCorner}
                        onCopilotCornerChange={setCopilotCorner}
                        onToggleCopilotDock={() => {
                          setCopilotDocked((prev) => !prev);
                          setCopilotOpen(true);
                        }}
                        canvasSelections={!isEditStage ? canvasSelections : EMPTY_CANVAS_SELECTIONS}
                        activeSelectionId={!isEditStage ? activeSelectionId : null}
                        selectMode={!isEditStage && copilotOpen && selectMode}
                        onToggleSelectMode={!isEditStage ? handleToggleSelectMode : undefined}
                        onFocusSelection={handleFocusSelection}
                        onRemoveSelection={handleRemoveSelection}
                        onClearSelections={handleClearSelections}
                        onSubmitWithSelections={handleSubmitWithSelections}
                        onAgentActivity={handleAgentActivity}
                        aiActivity={aiActivity}
                        pendingPrompt={!isEditStage ? pendingPrompt : null}
                        onPendingPromptConsumed={() => setPendingPrompt(null)}
                        pendingDraft={!isEditStage ? pendingCopilotDraft : null}
                        onPendingDraftConsumed={(id) =>
                          setPendingCopilotDraft((prev) => (prev && prev.id === id ? null : prev))
                        }
                        onRunFinished={handleAssistantRunFinished}
                        voiceShortcutLabel={voiceShortcutLabel}
                        voiceTriggerSeq={voiceTriggerSeq}
                        defaultApprovalMode={defaultApprovalMode}
                        scaffolding={scaffolding}
                        workbenches={assistantWorkbenchCandidates}
                        workbenchesLoading={cloudMentionWorkbenches.loading}
                        onRefreshWorkbenches={() => void loadCloudMentionWorkbenches()}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

      <WorkbenchCloudModal
        open={active && cloudOpen}
        anchor={cloudAnchor}
        onClose={() => setCloudOpen(false)}
        activeApp={showHero ? undefined : activeApp}
        organizationName={activeOrganizationName}
        workmateEnabled={workmateEnabled}
        canPublishOfficialTemplates={canPublishOfficialTemplates}
        pendingAdoptedUpstreamCommitId={showHero ? null : effectivePendingAdoptedUpstreamCommitId}
        onAdoptedCommitPushed={() => setPendingAdoptedUpstreamCommitId(null)}
        onCaptureWebSnapshot={handleCaptureWebSnapshot}
        onCloudChanged={async (openedAppId) => {
          setCreatingNew(false);
          workbenchSidebar.setCreatingNew(false);
          const next = await refreshSnapshot();
          const targetId = openedAppId || next?.manifest.activeAppId || activeAppId;
          if (targetId) await loadBundleForApp(targetId);
          await refreshSyncStatus();
        }}
      />

      <WorkbenchTemplateGalleryDialog
        open={active && templateGalleryOpen}
        canPublishOfficial={canPublishOfficialTemplates}
        onClose={() => setTemplateGalleryOpen(false)}
        onTemplateRemoved={async () => {
          await refreshSnapshot();
        }}
        onStartBlank={() => {
          setCreatingNew(true);
          workbenchSidebar.setCreatingNew(true);
        }}
        onImportSeedApp={() => {
          void handlePickAndInspectSeedApp();
        }}
        onInstantiated={async (result, mode) => {
          setCreatingNew(false);
          workbenchSidebar.setCreatingNew(false);
          await refreshSnapshot();
          await handleSelectApp(result.appId);
          if (mode === 'customize') {
            if (result.missingDatasets.length > 0 || result.missingCapabilities.length > 0) {
              const parts: string[] = [];
              if (result.missingDatasets.length > 0) {
                parts.push(`不可用的企业数据集：${result.missingDatasets.join('、')}`);
              }
              if (result.missingCapabilities.length > 0) {
                parts.push(`未就绪的插件能力：${result.missingCapabilities.join('、')}`);
              }
              const draftScope = assistantScopeKey('workbench-build', result.appId, workbenchSidebar.snapshot().scopeKey);
              writeComposerDraft(draftScope, {
                text: `这个工作台基于模板创建，当前检测到${parts.join('；')}。请帮我检查并替换为我当前可用的数据源或独立私有表，并调整相关界面。`,
                selectedDatasets: [],
                attachments: [],
              });
            }
            enterEditMode();
            setBuilderPanelOpen(true);
            workbenchSidebar.setBuilderPanelOpen(true);
          }
          toast.success(
            result.sampleRowCount > 0
              ? t('workbench.templates.createdWithSampleToast', {
                  name: result.name,
                  count: result.sampleRowCount,
                  defaultValue: `已创建工作台「${result.name}」（含 ${result.sampleRowCount} 条示例数据，可随时一键清空）`,
                })
              : t('workbench.templates.createdToast', {
                  name: result.name,
                  defaultValue: `已基于模板创建工作台「${result.name}」`,
                }),
          );
        }}
      />

      {clearSampleConfirmOpen && activeApp?.sampleSeed && (
        <DialogRoot
          open
          onOpenChange={(nextOpen) => {
            if (!nextOpen && !clearingSampleData) setClearSampleConfirmOpen(false);
          }}
        >
          <DialogContent
            hideClose
            className="max-w-sm gap-0 bg-card p-5"
            onEscapeKeyDown={(event) => {
              if (clearingSampleData) event.preventDefault();
            }}
            onPointerDownOutside={(event) => {
              if (clearingSampleData) event.preventDefault();
            }}
          >
            <DialogTitle className="m-0 text-sm font-semibold text-foreground">
              {t('workbench.templates.clearSampleConfirmTitle', '清空模板示例数据')}
            </DialogTitle>
            <DialogDescription className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {t('workbench.templates.clearSampleConfirmDesc', {
                count: Object.values(activeApp.sampleSeed.collections ?? {}).reduce(
                  (sum, col) => sum + (col.rowIds?.length ?? 0),
                  0,
                ),
                defaultValue:
                  '将精准删除模板自带的示例记录，你后续自行新增的业务数据将被完整保留，且表结构不受影响。',
              })}
            </DialogDescription>
            <div className="mt-4 flex items-center justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={clearingSampleData}
                onClick={() => setClearSampleConfirmOpen(false)}
              >
                {t('common.cancel', '取消')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="xs"
                disabled={clearingSampleData}
                onClick={async () => {
                  if (!window.motusSeed?.workbenchTemplateCall) return;
                  setClearingSampleData(true);
                  try {
                    const res = await window.motusSeed.workbenchTemplateCall<{
                      ok: boolean;
                      deletedCount: number;
                    }>({
                      kind: 'clear_sample_data',
                      appId: activeApp.id,
                    });
                    setClearSampleConfirmOpen(false);
                    await refreshSnapshot();
                    setFrameReloadNonceByAppId((prev) => ({
                      ...prev,
                      [activeApp.id]: (prev[activeApp.id] ?? 0) + 1,
                    }));
                    toast.success(
                      t('workbench.templates.clearedSampleToast', {
                        count: res.deletedCount,
                        defaultValue: `已清空 ${res.deletedCount} 条模板示例数据`,
                      }),
                    );
                  } catch (err) {
                    toast.error(userFacingErrorMessage(err) || t('workbench.templates.clearSampleFailed', '清空示例数据失败'));
                  } finally {
                    setClearingSampleData(false);
                  }
                }}
              >
                {clearingSampleData && <Loader2 size={12} className="animate-spin" />}
                <span>{t('workbench.templates.confirmClearSample', '确认清空')}</span>
              </Button>
            </div>
          </DialogContent>
        </DialogRoot>
      )}

      {/* Rename Workbench App Modal */}
      {renameDraft && (
        <DialogRoot open onOpenChange={(open) => { if (!open && !renaming) setRenameDraft(null); }}>
          <DialogContent
            hideClose
            aria-describedby={undefined}
            className="max-w-sm gap-0 bg-card p-5"
            onEscapeKeyDown={(event) => { if (renaming) event.preventDefault(); }}
            onPointerDownOutside={(event) => { if (renaming) event.preventDefault(); }}
          >
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void handleConfirmRename();
              }}
            >
              <div className="flex items-center justify-between">
                <DialogTitle className="m-0 text-sm font-semibold text-foreground">
                  {t('workbench.actions.renameTitle', '重命名工作台名称')}
                </DialogTitle>
                <button
                  type="button"
                  disabled={renaming}
                  onClick={() => setRenameDraft(null)}
                  aria-label={t('workbench.actions.close', '关闭')}
                  className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                >
                  <X size={15} />
                </button>
              </div>
              <div className="mt-3">
                <Input
                  type="text"
                  autoFocus
                  maxLength={80}
                  disabled={renaming}
                  value={renameDraft.name}
                  onChange={(event) =>
                    setRenameDraft((prev) => (prev ? { ...prev, name: event.target.value } : null))
                  }
                  placeholder={t('workbench.actions.renamePlaceholder', '输入工作台名称')}
                />
              </div>
              <div className="mt-4 flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-[33px] rounded-[9px] px-[15px]"
                  disabled={renaming}
                  onClick={() => setRenameDraft(null)}
                >
                  {t('workbench.actions.cancel', '取消')}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  className="h-[33px] rounded-[9px] px-[15px]"
                  disabled={renaming || !renameDraft.name.trim()}
                >
                  {renaming
                    ? t('workbench.actions.saving', '保存中…')
                    : t('workbench.actions.save', '保存')}
                </Button>
              </div>
            </form>
          </DialogContent>
        </DialogRoot>
      )}

      {/* Delete Cloud/Draft Workbench Confirmation Modal */}
      {deleteConfirmDraft && (
        <DialogRoot open onOpenChange={(open) => { if (!open && !deletingApp) setDeleteConfirmDraft(null); }}>
          <DialogContent
            hideClose
            className="max-w-md gap-0 bg-card p-5"
            onEscapeKeyDown={(event) => { if (deletingApp) event.preventDefault(); }}
            onPointerDownOutside={(event) => event.preventDefault()}
          >
            <div className="flex items-center justify-between">
              <DialogTitle className="m-0 text-sm font-semibold text-foreground">
                {t('workbench.deleteConfirmTitle', '删除工作台')}
              </DialogTitle>
              <button
                type="button"
                onClick={() => setDeleteConfirmDraft(null)}
                disabled={deletingApp}
                aria-label={t('workbench.actions.close', '关闭')}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
              >
                <X size={15} />
              </button>
            </div>
            <DialogDescription className="mt-2 text-xs text-muted-foreground">
              {t('workbench.deleteCloudConfirm', { name: deleteConfirmDraft.name })}
            </DialogDescription>
            <div className="mt-4 flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-[33px] rounded-[9px] px-[15px]"
                disabled={deletingApp}
                onClick={() => setDeleteConfirmDraft(null)}
              >
                {t('workbench.actions.cancel', '取消')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                className="h-[33px] rounded-[9px] px-[15px]"
                disabled={deletingApp}
                onClick={() => {
                  const target = deleteConfirmDraft;
                  if (!target) return;
                  setDeletingApp(true);
                  void executeDeleteApp(target.appId, target.name, true).finally(() => {
                    setDeletingApp(false);
                    setDeleteConfirmDraft(null);
                  });
                }}
              >
                {deletingApp ? <Loader2 size={12} className="animate-spin" /> : null}
                <span>{t('workbench.actions.deleteConfirmButton', '确认删除')}</span>
              </Button>
            </div>
          </DialogContent>
        </DialogRoot>
      )}

      {importDraft && (
        <WorkbenchImportDialog
          open={active}
          inspection={importDraft.inspection}
          inspecting={inspectingSeedApp}
          fileName={importDraft.fileName}
          importing={importing}
          progress={importProgress}
          targetOrganizationName={activeOrganizationName}
          onCancel={() => {
            if (!importing) setImportDraft(null);
          }}
          onConfirm={(options) => void handleConfirmImport(options)}
        />
      )}

      {exportProgress && active && (
        <div
          data-slot="workbench-export-progress"
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-40 w-[min(360px,calc(100vw-32px))] -translate-x-1/2 rounded-[14px] border border-border/80 bg-card/95 px-4 py-3 shadow-lg backdrop-blur-md"
        >
          <div className="mb-2 truncate text-xs font-semibold text-foreground">
            {t('workbench.actions.exportingTitle', {
              name: exportProgress.appName,
              defaultValue: `正在导出「${exportProgress.appName}」`,
            })}
          </div>
          <SeedAppProgressBar
            stage={exportProgress.stage}
            percent={exportProgress.percent}
            detail={exportProgress.detail}
          />
        </div>
      )}

      <WorkbenchPropertiesDialog
        open={Boolean(propertiesOpen && active && !showHero && activeApp)}
        onClose={() => {
          setPropertiesOpen(false);
          setPropertiesMetaLoading(false);
          setPropertiesCloudRefreshing(false);
          setPropertiesDatasetDisplayNames({});
        }}
        app={showHero ? undefined : activeApp}
        meta={propertiesMeta}
        metaLoading={propertiesMetaLoading}
        cloudRefreshing={propertiesCloudRefreshing}
        organizationName={activeOrganizationName}
        clearingSampleData={clearingSampleData}
        onClearSampleData={() => {
          setPropertiesOpen(false);
          setClearSampleConfirmOpen(true);
        }}
        catalog={snapshot?.catalog}
        datasetDisplayNames={propertiesDatasetDisplayNames}
        plugins={plugins}
        syncStatus={syncStatus}
        onAdoptUpstream={() => {
          setPropertiesOpen(false);
          void handleAdoptUpstreamWithAgent();
        }}
      />

      <WorkbenchHistoryPopover
        open={historyOpen}
        anchor={historyAnchor}
        loading={loadingHistory}
        commits={commits}
        restoreDataMap={restoreDataMap}
        revertingOid={revertingOid}
        onClose={() => setHistoryOpen(false)}
        onRefresh={() => void loadHistoryCommits(historyAppId || activeAppId)}
        onToggleRestoreData={(oid, checked) =>
          setRestoreDataMap((prev) => ({ ...prev, [oid]: checked }))
        }
        onRollback={(oid) => void handleRollback(oid)}
      />

      <WorkbenchThemePopover
        open={Boolean(themeOpen && activeApp)}
        anchor={themeAnchor}
        activeBinding={activeApp?.theme}
        resolvedTheme={resolvedTheme}
        plugins={plugins}
        onBrowseThemes={onOpenWorkbenchThemes}
        onClose={() => setThemeOpen(false)}
        onSelectTheme={async (binding) => {
          if (!activeApp) return;
          try {
            await window.motusSeed.workbenchCall({
              type: 'app.update',
              appId: activeApp.id,
              theme: binding,
            });
            await refreshSnapshot();
          } catch (error) {
            toast.error(userFacingErrorMessage(error));
            throw error;
          }
        }}
      />
    </div>
    </LayoutGroup>
  );
}

import type { BuiltinAgentApprovalMode } from './agent-runtime';
import type {
  BrowserPlaybookHealProposal,
  BrowserPlaybookSummary,
  BrowserRecordingState,
} from './browser-playbook';

export type {
  BrowserPlaybook,
  BrowserPlaybookHealProposal,
  BrowserPlaybookHealStepChange,
  BrowserPlaybookInputParam,
  BrowserPlaybookLocator,
  BrowserPlaybookOutputSpec,
  BrowserPlaybookRiskLevel,
  BrowserPlaybookRunDownload,
  BrowserPlaybookRunResult,
  BrowserPlaybookSnapshotsFile,
  BrowserPlaybookStep,
  BrowserPlaybookStepAction,
  BrowserPlaybookStepRect,
  BrowserPlaybookStepSnapshot,
  BrowserPlaybookSummary,
  BrowserRecordingState,
} from './browser-playbook';

export type BrowserWorkMode = 'idle' | 'annotating' | 'recording' | 'agent_driving' | 'waiting_user';

export type BrowserDevicePreset = 'desktop' | 'mobile' | 'tablet';

export type BrowserGlowPreset = 'aurora' | 'halo' | 'frost' | 'spark';

export type BrowserAgentCursorState = {
  x: number;
  y: number;
  action: 'thinking' | 'move' | 'click' | 'type' | 'scroll';
  seq: number;
  label?: string;
};

export type BrowserPopoverKind =
  | 'more-menu'
  | 'vault'
  | 'device'
  | 'find'
  | 'composer-options'
  | 'omnibox'
  | 'playbooks'
  | 'recording'
  | 'annotation-comment'
  | 'annotations-preview'
  | 'extensions'
  | 'extension-view'
  | null;

export type BrowserOmniboxSuggestion = {
  id: string;
  url: string;
  displayUrl: string;
  title: string;
  faviconUrl?: string;
  source: 'history' | 'bookmark';
  visitCount?: number;
  visitedAt?: string;
};

export type BrowserOmniboxState = {
  query: string;
  activeIndex: number;
  suggestions: BrowserOmniboxSuggestion[];
};

export type BrowserPersistedTabEntry = {
  url: string;
  title: string;
  faviconUrl?: string;
};

export type BrowserPersistedTabsState = {
  tabs: BrowserPersistedTabEntry[];
  activeIndex: number;
};

export type BrowserOverlayBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type BrowserPageBoundsSyncInput = BrowserOverlayBounds & {
  viewportWidth?: number;
  viewportHeight?: number;
};

export type BrowserComposerBoundsSyncInput = BrowserOverlayBounds & {
  fullscreen?: boolean;
};

export type BrowserTabSnapshot = {
  id: string;
  title: string;
  url: string;
  displayHost: string;
  faviconUrl?: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  zoomFactor: number;
  devicePreset: BrowserDevicePreset;
  active: boolean;
  isBlank: boolean;
  mediaCount?: number;
  /** True while an AI agent run or playbook is actively controlling this tab. */
  controlledByAgent?: boolean;
  /** True while manual user pointer/keyboard input on this tab is locked behind the AI input shield. */
  inputLocked?: boolean;
};

export type BrowserElementRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type BrowserElementAnnotation = {
  id: string;
  index: number;
  tabId: string;
  url: string;
  pageTitle: string;
  mode?: 'element' | 'region';
  label?: string;
  tagName?: string;
  cssSelector: string;
  axRole?: string;
  axName?: string;
  textExcerpt: string;
  rect: BrowserElementRect;
  anchor?: { x: number; y: number };
  visible?: boolean;
  childSummary?: string[];
  viewport: { width: number; height: number };
  comment: string;
  cropDataUrl?: string;
  backendNodeId?: number;
  createdAt: string;
};

export type BrowserBookmarkItem = {
  id: string;
  title: string;
  url: string;
  faviconUrl?: string;
  folder?: string;
  source: 'manual' | 'chrome' | 'edge';
  createdAt: string;
};

export type BrowserHistoryEntry = {
  id: string;
  url: string;
  title: string;
  faviconUrl?: string;
  visitedAt: string;
  visitCount: number;
};

export type BrowserDownloadItem = {
  id: string;
  filename: string;
  url: string;
  savePath: string;
  mimeType: string;
  receivedBytes: number;
  totalBytes: number;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  startedAt: string;
  completedAt?: string;
  tabId?: string;
  webContentsId?: number;
};

export type BrowserSessionPageKind = 'login' | 'captcha' | 'home' | 'app' | 'unknown';

/** Sanitized session/login diagnostic event; never stores cookie values, query strings, headers, or page text. */
export type BrowserSessionDiagnosticEvent = {
  at: string;
  partition_hash: string;
  kind:
    | 'cookie_change'
    | 'navigation'
    | 'redirect'
    | 'storage_cleared'
    | 'handover'
    | 'tab_closed'
    | 'render_process_gone'
    | 'screenshot_error';
  tab_id?: string;
  origin?: string;
  domain?: string;
  pathname?: string;
  initiator?: 'agent' | 'playbook' | 'user_or_page';
  page_kind?: BrowserSessionPageKind;
  page_transition?: string;
  cookie_name_hash?: string;
  auth_related?: boolean;
  cookie_removed?: boolean;
  cookie_cause?: string;
  session_cookie?: boolean;
  reason?: string;
  detail?: string;
};

/** Safe credential metadata exposed to UI and agent; never contains plaintext password. */
export type BrowserCredentialSummary = {
  id: string;
  origin: string;
  url: string;
  label: string;
  username: string;
  createdAt: string;
  updatedAt: string;
};

export type BrowserPendingSaveCredentialPrompt = {
  id: string;
  tabId: string;
  origin: string;
  url: string;
  label: string;
  username: string;
};

export type BrowserHandoverState = {
  id: string;
  tabId: string;
  reason: 'login' | 'captcha' | 'payment' | 'two_factor' | 'manual';
  message: string;
  url: string;
  createdAt: string;
};

export type BrowserAgentActivityState = {
  runId: string | null;
  tabId?: string | null;
  stepLabel: string;
  stepCount: number;
  paused: boolean;
  status: 'idle' | 'running' | 'waiting_user' | 'paused';
  cursor?: BrowserAgentCursorState | null;
};

export type BrowserComposerOptionsPatch = {
  modelId?: string;
  thinkingLevel?: string;
  approvalMode?: BuiltinAgentApprovalMode | '';
};

export type BrowserComposerUiState = {
  visible: boolean;
  expanded: boolean;
  activeSessionId: string;
  activeRunId: string | null;
  modelId: string;
  thinkingLevel: string;
  approvalMode: BuiltinAgentApprovalMode | '';
};

export type BrowserExtensionActionSummary = {
  key: string;
  pluginId: string;
  actionId: string;
  title: string;
  description?: string;
  icon?: string;
  iconSources?: { light: string; dark?: string };
  popoverView?: string;
  popoverWidth?: number;
  badge?: number | string;
  pinned: boolean;
  defaultPinned?: boolean;
  order?: number;
};

export type BrowserActiveExtensionPopover = {
  key: string;
  pluginId: string;
  actionId: string;
  title: string;
  icon?: string;
  iconSources?: { light: string; dark?: string };
  viewType: string;
  width: number;
};

export type BrowserDomMediaElement = {
  tag: 'video' | 'audio';
  current_src: string;
  src?: string;
  sources: Array<{ src: string; type?: string; label?: string }>;
  tracks: Array<{ kind: string; label?: string; srclang?: string; src?: string }>;
  poster?: string;
  width?: number;
  height?: number;
  duration: number | null;
  current_time: number;
  ready_state: number;
  paused: boolean;
  muted: boolean;
  is_blob: boolean;
  drm_protected: boolean;
  audio_track_count?: number;
  video_track_count?: number;
  text_track_count: number;
};

export type BrowserPageMediaMetadata = {
  title?: string;
  poster?: string;
  og_videos: Array<{ url: string; mime_type?: string; width?: number; height?: number }>;
  og_audios: Array<{ url: string; mime_type?: string }>;
  json_ld_media: Array<{
    type: string;
    name?: string;
    content_url?: string;
    embed_url?: string;
    encoding_format?: string;
    duration?: string;
    thumbnail_url?: string;
  }>;
};

export type BrowserObservedMediaKind = 'video' | 'audio' | 'manifest_hls' | 'manifest_dash' | 'media';

export type BrowserObservedMediaResource = {
  resource_id: string;
  url: string;
  kind: BrowserObservedMediaKind;
  format: string;
  mime_type: string;
  filename_hint?: string;
  content_length?: number;
  is_partial_range: boolean;
  request_count: number;
  drm_protected: boolean;
  source: 'network' | 'dom' | 'metadata' | 'manifest_variant';
  width?: number;
  height?: number;
  bandwidth?: number;
  codecs?: string;
  language?: string;
  label?: string;
  parent_resource_id?: string;
  page_url?: string;
  observed_at: string;
};

export type BrowserMediaInspectResult = {
  tab_id: string;
  url: string;
  title: string;
  drm_detected: boolean;
  dom_media: BrowserDomMediaElement[];
  metadata: BrowserPageMediaMetadata;
  resources: BrowserObservedMediaResource[];
  content: string;
};

export type BrowserSaveMediaResult = {
  ok: true;
  tab_id: string;
  resource_id: string;
  url: string;
  save_path: string;
  filename: string;
  mime_type: string;
  bytes: number;
  duration_ms: number;
  assembled_segments?: number;
};

export type BrowserSettingsState = {
  homeUrl: string;
  autoPromptSavePassword: boolean;
  executorModelProfileId: string;
  defaultDevicePreset: BrowserDevicePreset;
  glowPreset: BrowserGlowPreset;
  pinnedExtensionKeys?: string[];
};

export type BrowserFindInPageState = {
  active: boolean;
  query: string;
  activeMatchOrdinal: number;
  matches: number;
};

export type BrowserWorkModalPanel =
  | 'import-bookmarks'
  | 'import-passwords'
  | 'passwords'
  | 'downloads'
  | 'history'
  | 'clear-data'
  | 'save-playbook'
  | null;

export type BrowserWorkStateSnapshot = {
  mode: BrowserWorkMode;
  tabs: BrowserTabSnapshot[];
  activeTabId: string | null;
  annotations: BrowserElementAnnotation[];
  activeAnnotationId: string | null;
  annotationsHidden: boolean;
  bookmarks: BrowserBookmarkItem[];
  credentialsCount: number;
  activeOriginCredentials: BrowserCredentialSummary[];
  pendingSavePrompt: BrowserPendingSaveCredentialPrompt | null;
  handover: BrowserHandoverState | null;
  agentActivity: BrowserAgentActivityState;
  recording: BrowserRecordingState;
  playbooks: BrowserPlaybookSummary[];
  pendingPlaybookHealUpdate: BrowserPlaybookHealProposal | null;
  composer: BrowserComposerUiState;
  popover: BrowserPopoverKind;
  popoverClosing?: boolean;
  popoverAnchor: BrowserOverlayBounds | null;
  popoverViewportOffsetX?: number;
  popoverViewportOffsetY?: number;
  omnibox: BrowserOmniboxState | null;
  modalPanel: BrowserWorkModalPanel;
  findInPage: BrowserFindInPageState;
  downloads: BrowserDownloadItem[];
  settings: BrowserSettingsState;
  pagePlaceholderDataUrl: string | null;
  extensionActions?: BrowserExtensionActionSummary[];
  activeExtensionPopover?: BrowserActiveExtensionPopover | null;
};

export type BrowserBookmarkImportResult = {
  source: 'chrome' | 'edge';
  importedCount: number;
  skippedCount: number;
  totalBookmarks: number;
};

export type BrowserCsvImportResult = {
  importedCount: number;
  updatedCount: number;
  skippedCount: number;
  deletedSourceFile: boolean;
  totalCredentials: number;
};

export type BrowserClearDataOptions = {
  cookies?: boolean;
  cache?: boolean;
  storage?: boolean;
  history?: boolean;
  downloads?: boolean;
};

export type BrowserSnapshotElement = {
  ref: string;
  role: string;
  name: string;
  value?: string;
  description?: string;
  disabled?: boolean;
  checked?: boolean;
  focused?: boolean;
  tag?: string;
  inputType?: string;
  rect?: BrowserElementRect;
};

export type BrowserPageSnapshotResult = {
  tab_id: string;
  url: string;
  title: string;
  viewport: { width: number; height: number };
  scroll: { x: number; y: number; max_y: number };
  is_login_page: boolean;
  available_credentials: Array<{ id: string; label: string; username: string }>;
  element_count: number;
  elements: BrowserSnapshotElement[];
  text_excerpt: string;
};

export const BROWSER_DEVICE_PRESET_SIZES: Record<
  Exclude<BrowserDevicePreset, 'desktop'>,
  { width: number; height: number; deviceScaleFactor: number; label: string }
> = {
  mobile: { width: 390, height: 844, deviceScaleFactor: 2, label: '手机视口' },
  tablet: { width: 820, height: 1180, deviceScaleFactor: 2, label: '平板视口' },
};

export type BrowserDeviceViewportLayout = {
  x: number;
  y: number;
  width: number;
  height: number;
  deviceWidth: number;
  deviceHeight: number;
  scale: number;
};

/**
 * Shared layout calculation used by both BrowserWorkPage (gray stage + centered framed device
 * bezel) and BrowserWorkspaceManager (WebContentsView bounds + Chromium device emulation scale)
 * so the rendered webpage sits pixel-locked inside the centered device frame without clipping.
 */
export function computeDeviceViewportLayout(
  stageWidth: number,
  stageHeight: number,
  preset: BrowserDevicePreset,
): BrowserDeviceViewportLayout {
  if (preset === 'desktop' || stageWidth <= 0 || stageHeight <= 0) {
    return {
      x: 0,
      y: 0,
      width: Math.max(0, Math.round(stageWidth)),
      height: Math.max(0, Math.round(stageHeight)),
      deviceWidth: Math.max(0, Math.round(stageWidth)),
      deviceHeight: Math.max(0, Math.round(stageHeight)),
      scale: 1,
    };
  }
  const spec = BROWSER_DEVICE_PRESET_SIZES[preset];
  const padX = Math.min(48, Math.max(16, Math.round(stageWidth * 0.04)));
  const padTop = 20;
  // Reserve comfortable bottom clearance so the floating composer capsule never overlaps the simulated screen.
  const padBottom = stageHeight >= 460 ? 80 : 20;
  const availW = Math.max(120, stageWidth - padX * 2);
  const availH = Math.max(120, stageHeight - padTop - padBottom);
  const rawScale = Math.min(1, availW / spec.width, availH / spec.height);
  const scale = Number(Math.max(0.25, rawScale).toFixed(4));
  const width = Math.max(120, Math.round(spec.width * scale));
  const height = Math.max(120, Math.round(spec.height * scale));
  const x = Math.max(0, Math.round((stageWidth - width) / 2));
  const y = Math.max(padTop, Math.round(padTop + Math.max(0, availH - height) / 2));
  return {
    x,
    y,
    width,
    height,
    deviceWidth: spec.width,
    deviceHeight: spec.height,
    scale,
  };
}

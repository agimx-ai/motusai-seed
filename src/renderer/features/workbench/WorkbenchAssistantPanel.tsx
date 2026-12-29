import { useChat } from '@ai-sdk/react';
import type { DynamicToolUIPart } from 'ai';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  Clock3,
  CornerDownRight,
  Crosshair,
  FileText,
  History,
  Loader2,
  Minimize2,
  Pencil,
  PictureInPicture2,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AnimatePresence, animate, motion, useMotionValue } from 'motion/react';
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ClipboardEvent,
  type DragEvent,
  type ReactNode,
  type SubmitEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  cn,
  ModelPicker,
  Tooltip,
  resolvePreferredThinkingLevel,
  useReducedMotion,
} from '@motus-ai/seed-sdk/react';
import { WorkbenchAssistantIcon, WorkbenchCopilotAvatar } from './WorkbenchAssistantIcon';
import {
  DUAL_MODEL_VIRTUAL_PROFILE_ID,
  DUAL_MODEL_VIRTUAL_PROVIDER,
  type BuiltinAgentApprovalMode,
  type BuiltinAgentModelCatalogState,
  type BuiltinAgentModelSummary,
  type BuiltinAgentPendingQuestion,
  type BuiltinAgentQuestionResponseItem,
  type BuiltinAgentSessionSummary,
  type WorkbenchAssistantProfile,
  type WorkbenchBuildMode,
} from '../../../shared/agent-runtime';
import type {
  WorkbenchBuildAttachment,
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
  WorkbenchMentionSourceItem,
} from '../../../shared/contracts';
import { DEFAULT_POPOVER_RADIUS, getLiquidGlassFloatingStyle } from '../../components/LiquidGlass';
import {
  PromptComposer,
  type PromptRichEditorHandle,
  type PromptRichMentionMatch,
} from '../../components/PromptComposer';
import { InlineDatasetBadge } from '../../components/PromptRichEditor';
import { ShimmerText } from '../../components/Shimmer';
import { OverflowFadeLabel } from '../../components/OverflowFadeLabel';
import {
  buildAgentCapabilityLabels,
  buildAgentPickerModels,
  buildAgentThinkingLabels,
} from '../../components/agent-model-picker';
import { formatShortcutTooltip, useKeyboardShortcuts } from '../../hooks/use-keyboard-shortcuts';
import { timeAgo } from '../../lib/display';
import { userFacingErrorMessage } from '../../lib/errors';
import {
  attachmentsToFileUIParts,
  isFileDragEvent,
  modelSupportsImageInput,
  parsePromptAttachmentsDisplay,
  readWorkbenchAttachmentsFromFiles,
  resolveActiveAgentModel,
  type WorkbenchAttachmentDraft,
} from './workbench-attachments';
import {
  MAX_WORKBENCH_APP_MENTIONS,
  MAX_WORKBENCH_DATASET_MENTIONS,
  MAX_WORKBENCH_RESOURCE_MENTIONS,
  datasetItemToAttachment,
  extractInlineDatasetIds,
  extractInlineResourceRefIds,
  extractInlineWorkbenchRefIds,
  filterDatasetsForMention,
  formatDatasetTooltip,
  formatInlineDatasetHtml,
  formatInlineDatasetPlainText,
  formatInlineDatasetRef,
  formatInlineResourceRef,
  formatResourceTooltip,
  formatWorkbenchTooltip,
  hasInlineDatasetToken,
  parseInlineDatasetRef,
  parseInlineDatasetTokens,
  parseInlineResourceRef,
  parsePluginMentionTab,
  resolveMentionProviders,
  resourceItemToAttachment,
  workbenchCandidateToAttachment,
  type WorkbenchMentionCandidate,
} from './workbench-mentions';
import { useWorkbenchMentionSources } from './use-workbench-mention-sources';
import { WorkbenchAttachmentTray } from './WorkbenchAttachmentTray';
import {
  extractExportedFileResult,
  WorkbenchExportFileCard,
  type ExportedFileCardData,
} from './WorkbenchExportFileCard';
import {
  extractActionPresentation,
  WorkbenchActionPresentationCard,
  type ExtractedActionPresentation,
} from './WorkbenchActionPresentationCard';
import {
  WorkbenchMentionPopover,
  computeVisibleMentionItems,
  type WorkbenchMentionTab,
} from './WorkbenchMentionPopover';
import { WorkbenchBuildModeToggle } from './WorkbenchBuildModeToggle';
import { WorkbenchSlashCommandPopover } from './WorkbenchSlashCommandPopover';
import { WorkbenchAnsweredPlanSummary, WorkbenchPlanCard, WorkbenchPlanDocument } from './WorkbenchPlanCard';
import { WorkbenchAnsweredQuestionSummary, WorkbenchQuestionCard } from './WorkbenchQuestionCard';
import {
  WorkbenchCapabilityApprovalCard,
  type CapabilityApprovalDecision,
} from './WorkbenchCapabilityApprovalCard';
import { WorkbenchApprovalModeSelector } from './WorkbenchApprovalModeSelector';
import {
  matchWorkbenchSlashQuery,
  parseWorkbenchSlashCommand,
  type WorkbenchSlashCommandItem,
} from './workbench-build-mode';
import {
  ChainOfThought,
  Conversation,
  ConversationContent,
  ConversationFooter,
  ConversationScrollButton,
  Message,
  MessageContent,
  MessageResponse,
  MessageToolbar,
  useConversationFooterHeight,
  type ChainOfThoughtStep,
} from './ai-elements';
import {
  buildNextStepCacheKey,
  buildNextStepSuggestionRequest,
  clearAppNextStepSuggestions,
  extractLastConversationPair,
  getCachedNextStepSuggestion,
  sanitizeNextStepSuggestion,
  setCachedNextStepSuggestion,
} from './workbench-next-suggestion';
import {
  CanvasAnnotationsPreviewCard,
  CanvasAnnotationsSummaryPill,
} from '../../components/CanvasAnnotationsTray';
import {
  encodePromptWithCanvasSelections,
  parsePromptCanvasSelection,
  type WorkbenchCanvasAiActivity,
  type WorkbenchCanvasSelection,
} from './workbench-canvas-context';
import {
  ElectronWorkbenchChatTransport,
  sessionMessagesToUIMessages,
  type WorkbenchAgentActivityEvent,
  type WorkbenchPendingCapabilityApproval,
  type WorkbenchUIMessage,
} from './workbench-chat-transport';
import {
  assistantScopeKey,
  clearComposerDraft,
  clearQueuedMessages,
  loadQueuedMessages,
  readAssistantBuildMode,
  readAssistantModel,
  readAssistantThinking,
  readComposerDraft,
  saveQueuedMessages,
  writeAssistantBuildMode,
  writeAssistantModel,
  writeAssistantThinking,
  writeComposerDraft,
  type WorkbenchQueuedMessage,
} from './workbench-composer-store';
import { workbenchSidebar } from './workbench-sidebar-store';

export const COPILOT_LAUNCHER_SIZE = 40;
export const COPILOT_CORNER_INSET = 16;
export const COPILOT_HEADER_ICON_ONLY_THRESHOLD = 396;

export type CopilotCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
export type CopilotDockMode = 'floating' | 'docked';

function CopilotDockRightIcon({ size = 14 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M10 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6" />
      <rect x="14" y="4" width="8" height="16" rx="2" />
    </svg>
  );
}

function computeCopilotCornerAnchorStyle(corner: CopilotCorner, inset = COPILOT_CORNER_INSET) {
  const isLeft = corner === 'top-left' || corner === 'bottom-left';
  const isTop = corner === 'top-left' || corner === 'top-right';
  return {
    top: isTop ? inset : 'auto',
    bottom: isTop ? 'auto' : inset,
    left: isLeft ? inset : 'auto',
    right: isLeft ? 'auto' : inset,
  } as const;
}

/**
 * Computes responsive pixel bounds for the floating copilot drawer so Motion can spring-morph
 * directly from the 40x40 circular launcher to the full card without CSS calc/min discontinuities.
 */
export function computeCopilotCardSize(
  viewportWidth: number,
  viewportHeight: number,
): { width: number; height: number } {
  const safeW = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
  const safeH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  return {
    width: Math.max(280, Math.min(420, Math.round(safeW - 32))),
    height: Math.max(320, Math.min(560, Math.round(safeH - 120))),
  };
}

/**
 * Resolves the top-left coordinates (relative to the floating host box) for a snapped corner.
 */
export function computeCopilotCornerPosition(
  corner: CopilotCorner,
  containerWidth: number,
  containerHeight: number,
  surfaceWidth: number,
  surfaceHeight: number,
  inset = COPILOT_CORNER_INSET,
): { x: number; y: number } {
  const safeW = Math.max(surfaceWidth + inset * 2, Math.round(containerWidth));
  const safeH = Math.max(surfaceHeight + inset * 2, Math.round(containerHeight));
  const isLeft = corner === 'top-left' || corner === 'bottom-left';
  const isTop = corner === 'top-left' || corner === 'top-right';
  return {
    x: isLeft ? inset : Math.max(inset, safeW - inset - surfaceWidth),
    y: isTop ? inset : Math.max(inset, safeH - inset - surfaceHeight),
  };
}

/**
 * Clamps free drag coordinates cleanly inside the workbench stage bounds.
 */
export function clampCopilotDragPosition(
  x: number,
  y: number,
  containerWidth: number,
  containerHeight: number,
  surfaceWidth: number,
  surfaceHeight: number,
  inset = 8,
): { x: number; y: number } {
  const maxX = Math.max(inset, containerWidth - surfaceWidth - inset);
  const maxY = Math.max(inset, containerHeight - surfaceHeight - inset);
  return {
    x: Math.max(inset, Math.min(maxX, Math.round(x))),
    y: Math.max(inset, Math.min(maxY, Math.round(y))),
  };
}

/**
 * Chooses the nearest corner using position plus fling velocity projection (Mac PiP feel).
 */
export function resolveNearestCopilotCorner(
  centerX: number,
  centerY: number,
  containerWidth: number,
  containerHeight: number,
  velocityX = 0,
  velocityY = 0,
): CopilotCorner {
  const projectedX = centerX + velocityX * 0.12;
  const projectedY = centerY + velocityY * 0.12;
  const horizontal = projectedX < containerWidth / 2 ? 'left' : 'right';
  const vertical = projectedY < containerHeight / 2 ? 'top' : 'bottom';
  return `${vertical}-${horizontal}` as CopilotCorner;
}

export type WorkbenchPendingPrompt = {
  id: string;
  text: string;
  buildMode?: WorkbenchBuildMode;
  model?: string;
  thinking?: string;
  attachments?: WorkbenchBuildAttachment[];
  stylePrompt?: string;
  /** Open the glassmorphic conversation popover automatically (defaults to false for Hero creation so canvas stays unobstructed). */
  autoOpen?: boolean;
};

export type WorkbenchPendingDraft = {
  id: string;
  text?: string;
  focus?: boolean;
};

type WorkbenchAssistantPanelProps = {
  appId: string;
  appName?: string;
  profile?: WorkbenchAssistantProfile;
  presentation?: 'docked' | 'centered' | 'floating';
  resolvedTheme?: 'light' | 'dark';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  copilotCorner?: CopilotCorner;
  onCopilotCornerChange?: (corner: CopilotCorner) => void;
  onToggleCopilotDock?: () => void;
  canvasSelections?: readonly WorkbenchCanvasSelection[];
  activeSelectionId?: string | null;
  selectMode?: boolean;
  onToggleSelectMode?: () => void;
  onFocusSelection?: (id: string) => void;
  onRemoveSelection?: (id: string) => void;
  onClearSelections?: () => void;
  onSubmitWithSelections?: (selections: WorkbenchCanvasSelection[]) => void;
  onAgentActivity?: (event: WorkbenchAgentActivityEvent) => void;
  aiActivity?: WorkbenchCanvasAiActivity | null;
  pendingPrompt?: WorkbenchPendingPrompt | null;
  onPendingPromptConsumed?: (id: string) => void;
  pendingDraft?: WorkbenchPendingDraft | null;
  onPendingDraftConsumed?: (id: string) => void;
  onRunFinished?: (profile: WorkbenchAssistantProfile) => void;
  voiceShortcutLabel?: string;
  voiceTriggerSeq?: number;
  defaultApprovalMode?: BuiltinAgentApprovalMode;
  /** True while the initial app is being scaffolded/created before `appId` is ready to run chat. */
  scaffolding?: boolean;
  workbenches?: WorkbenchMentionCandidate[];
  workbenchesLoading?: boolean;
  onRefreshWorkbenches?: () => void;
};

function FloatingLiveStepPill({ label }: { label: string }) {
  const footerHeight = useConversationFooterHeight();
  return (
    <div
      data-slot="workbench-live-step-pill"
      style={footerHeight > 0 ? { bottom: `${footerHeight + 8}px` } : undefined}
      className="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center px-3"
    >
      <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-[#007aff]/25 bg-[color-mix(in_srgb,var(--background)_84%,#007aff_16%)] px-3 py-1 text-[11.5px] font-medium text-foreground shadow-sm backdrop-blur-md dark:border-[#0a84ff]/30 dark:bg-[color-mix(in_srgb,var(--background)_82%,#0a84ff_18%)]">
        <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[#007aff] dark:bg-[#0a84ff]" />
        <span className="truncate">{label}</span>
      </div>
    </div>
  );
}

export function WorkbenchAssistantPanel({
  appId,
  appName,
  profile = 'workbench-build',
  presentation,
  resolvedTheme = 'light',
  open,
  onOpenChange,
  copilotCorner = 'bottom-right',
  onCopilotCornerChange,
  onToggleCopilotDock,
  canvasSelections = [],
  activeSelectionId = null,
  selectMode = false,
  onToggleSelectMode,
  onFocusSelection,
  onRemoveSelection,
  onClearSelections,
  onSubmitWithSelections,
  onAgentActivity,
  aiActivity = null,
  pendingPrompt,
  onPendingPromptConsumed,
  pendingDraft,
  onPendingDraftConsumed,
  onRunFinished,
  voiceShortcutLabel,
  voiceTriggerSeq = 0,
  defaultApprovalMode = 'request_approval',
  scaffolding = false,
  workbenches,
  workbenchesLoading = false,
  onRefreshWorkbenches,
}: WorkbenchAssistantPanelProps) {
  const isCopilot = profile === 'workbench-copilot';
  const resolvedPresentation = presentation ?? (isCopilot ? 'floating' : 'docked');
  const isFloatingCopilot = isCopilot && resolvedPresentation === 'floating';
  const isDockedCopilot = isCopilot && resolvedPresentation === 'docked';
  const isCenteredBuild = !isCopilot && resolvedPresentation === 'centered';
  const scopeKey = appId ? assistantScopeKey(profile, appId) : '';
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'zh-CN';
  const tRef = useRef(t);
  tRef.current = t;
  const reducedMotion = useReducedMotion();
  const { bindings: shortcutBindings } = useKeyboardShortcuts();
  const sidebarState = useSyncExternalStore(workbenchSidebar.subscribe, workbenchSidebar.snapshot);
  const orgScope =
    sidebarState.scopeKey && sidebarState.scopeKey !== 'default' ? sidebarState.scopeKey : '';
  const orgScopeRef = useRef(orgScope);
  orgScopeRef.current = orgScope;
  const copilotConfig =
    isCopilot && appId ? (sidebarState.copilotConfigsByAppId[appId] ?? null) : null;
  const copilotTitle =
    copilotConfig?.name ||
    (appId === 'seed-home' && appName ? appName : t('workbench.assistant.copilotTitle', '业务助手'));
  const copilotAriaLabel =
    copilotConfig?.name ||
    (appId === 'seed-home' && appName ? appName : t('workbench.assistant.copilotAria', '工作台业务助手'));
  const initialDraft = useMemo(() => (scopeKey ? readComposerDraft(scopeKey) : { text: '', selectedDatasets: [], attachments: [] }), []);
  const initialModel = useMemo(() => (appId ? readAssistantModel(profile, appId, orgScope) : ''), []);
  const initialThinking = useMemo(() => (appId ? readAssistantThinking(profile, appId, orgScope) : ''), []);
  const initialBuildMode = useMemo<WorkbenchBuildMode>(
    () => (!isCopilot && appId ? readAssistantBuildMode(profile, appId, orgScope) : 'direct'),
    [],
  );
  const [hydratedScopeKey, setHydratedScopeKey] = useState(scopeKey);
  const [hydratedOrgScope, setHydratedOrgScope] = useState(orgScope);
  const [input, setInput] = useState(initialDraft.text);
  const [buildMode, setBuildMode] = useState<WorkbenchBuildMode>(initialBuildMode);
  const [models, setModels] = useState<BuiltinAgentModelSummary[]>([]);
  const [modelCatalogState, setModelCatalogState] = useState<BuiltinAgentModelCatalogState>({
    status: 'loading',
  });
  const [retryingModels, setRetryingModels] = useState(false);
  const [dualRoutingEnabled, setDualRoutingEnabled] = useState(false);
  const [selectedModel, setSelectedModel] = useState(initialModel);
  const [selectedThinking, setSelectedThinking] = useState(initialThinking);
  const [resetting, setResetting] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState('');
  const activeSessionIdRef = useRef(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySessions, setHistorySessions] = useState<BuiltinAgentSessionSummary[]>([]);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const historyPopoverRef = useRef<HTMLDivElement>(null);
  const [attachments, setAttachments] = useState<WorkbenchAttachmentDraft[]>(initialDraft.attachments);
  const [knownDatasetsById, setKnownDatasetsById] = useState<Record<string, WorkbenchDatasetCatalogItem>>(() => {
    const map: Record<string, WorkbenchDatasetCatalogItem> = {};
    for (const d of initialDraft.selectedDatasets) {
      if (d.providerPluginId) {
        map[formatInlineDatasetRef(d.datasetId, d.providerPluginId)] = d;
      }
      if (!map[d.datasetId]) map[d.datasetId] = d;
    }
    return map;
  });
  const [annotationsHovered, setAnnotationsHovered] = useState(false);
  const [annotationsPinned, setAnnotationsPinned] = useState(false);
  const annotationsPreviewOpen = annotationsHovered || annotationsPinned;
  const annotationsCloseTimerRef = useRef<number | null>(null);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionMatch, setMentionMatch] = useState<PromptRichMentionMatch | null>(null);
  const [mentionProviderId, setMentionProviderId] = useState<string | null>(null);
  const [mentionTab, setMentionTab] = useState<WorkbenchMentionTab>('all');
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [knownWorkbenchesByRefId, setKnownWorkbenchesByRefId] = useState<
    Record<string, WorkbenchMentionCandidate>
  >({});
  const mentionWasOpenRef = useRef(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [slashDismissedQuery, setSlashDismissedQuery] = useState<string | null>(null);
  const [datasetCatalog, setDatasetCatalog] = useState<WorkbenchDatasetCatalogResult | null>(null);
  const [datasetLoading, setDatasetLoading] = useState(false);
  const autoFetchedCatalogRef = useRef(false);
  const [dragActive, setDragActive] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<BuiltinAgentPendingQuestion | null>(null);
  const [answeringQuestion, setAnsweringQuestion] = useState(false);
  const [pendingCapabilityApproval, setPendingCapabilityApproval] =
    useState<WorkbenchPendingCapabilityApproval | null>(null);
  const [respondingApproval, setRespondingApproval] = useState(false);
  const [approvalOverridesBySession, setApprovalOverridesBySession] = useState<
    Record<string, BuiltinAgentApprovalMode>
  >({});
  const [nextStepSuggestion, setNextStepSuggestion] = useState('');
  const [queuedMessages, setQueuedMessages] = useState<WorkbenchQueuedMessage[]>(() =>
    scopeKey ? loadQueuedMessages(scopeKey) : [],
  );
  const [pendingSteers, setPendingSteers] = useState<string[]>([]);
  const [deliveredSteers, setDeliveredSteers] = useState<string[]>([]);
  const [steeringSubmitting, setSteeringSubmitting] = useState(false);
  const [reconcilingSteers, setReconcilingSteers] = useState(false);
  const reconcilingSteersRef = useRef(false);
  const userStoppedRunRef = useRef(false);
  const wasBusyRef = useRef(false);
  const deliveredSteersCountRef = useRef(0);
  deliveredSteersCountRef.current = deliveredSteers.length;
  const [copilotCardSize, setCopilotCardSize] = useState(() =>
    typeof window !== 'undefined'
      ? computeCopilotCardSize(window.innerWidth, window.innerHeight)
      : computeCopilotCardSize(1280, 800),
  );
  const floatingHostRef = useRef<HTMLDivElement>(null);
  const copilotHeaderRef = useRef<HTMLDivElement>(null);
  const [copilotHeaderWidth, setCopilotHeaderWidth] = useState<number | null>(null);
  const [localCorner, setLocalCorner] = useState<CopilotCorner>(copilotCorner);
  const effectiveCorner = onCopilotCornerChange ? copilotCorner : localCorner;
  const [dragState, setDragState] = useState<{
    previewCorner: CopilotCorner;
  } | null>(null);
  const surfaceMotionX = useMotionValue(0);
  const surfaceMotionY = useMotionValue(0);
  const activeSnapAnimRef = useRef<{
    stopX: () => void;
    stopY: () => void;
  } | null>(null);
  const pendingSnapRef = useRef<{
    corner: CopilotCorner;
    offsetX: number;
    offsetY: number;
    fallbackX: number;
    fallbackY: number;
  } | null>(null);
  const pointerDragRef = useRef<{
    moved: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    startSnappedX: number;
    startSnappedY: number;
    surfaceWidth: number;
    surfaceHeight: number;
    containerWidth: number;
    containerHeight: number;
    lastClientX: number;
    lastClientY: number;
    lastTime: number;
    vx: number;
    vy: number;
  } | null>(null);
  const suppressLauncherClickRef = useRef(false);
  const activeDragCleanupRef = useRef<(() => void) | null>(null);
  const onCopilotCornerChangeRef = useRef(onCopilotCornerChange);
  onCopilotCornerChangeRef.current = onCopilotCornerChange;

  useEffect(() => {
    return () => {
      activeDragCleanupRef.current?.();
      activeSnapAnimRef.current?.stopX();
      activeSnapAnimRef.current?.stopY();
      activeSnapAnimRef.current = null;
    };
  }, []);

  useEffect(() => {
    setLocalCorner(copilotCorner);
  }, [copilotCorner]);

  useLayoutEffect(() => {
    if (!isFloatingCopilot) {
      activeSnapAnimRef.current?.stopX();
      activeSnapAnimRef.current?.stopY();
      activeSnapAnimRef.current = null;
      pendingSnapRef.current = null;
      surfaceMotionX.set(0);
      surfaceMotionY.set(0);
      return;
    }
    if (dragState) return;
    const pending = pendingSnapRef.current;
    if (!pending) return;
    pendingSnapRef.current = null;
    activeSnapAnimRef.current?.stopX();
    activeSnapAnimRef.current?.stopY();
    activeSnapAnimRef.current = null;

    const fromX = effectiveCorner === pending.corner ? pending.offsetX : pending.fallbackX;
    const fromY = effectiveCorner === pending.corner ? pending.offsetY : pending.fallbackY;
    if (reducedMotion || (Math.abs(fromX) < 0.5 && Math.abs(fromY) < 0.5)) {
      surfaceMotionX.set(0);
      surfaceMotionY.set(0);
      return;
    }
    surfaceMotionX.set(fromX);
    surfaceMotionY.set(fromY);
    const snapTransition = { type: 'spring' as const, stiffness: 460, damping: 36, mass: 0.85 };
    const ctrlX = animate(surfaceMotionX, 0, snapTransition);
    const ctrlY = animate(surfaceMotionY, 0, snapTransition);
    activeSnapAnimRef.current = {
      stopX: () => ctrlX.stop(),
      stopY: () => ctrlY.stop(),
    };
  }, [isFloatingCopilot, dragState, effectiveCorner, reducedMotion, surfaceMotionX, surfaceMotionY]);

  useLayoutEffect(() => {
    if (!isFloatingCopilot || !open || typeof window === 'undefined') return;
    const syncSizes = () => {
      const el = floatingHostRef.current;
      const hostW = el && el.clientWidth > 0 ? Math.round(el.clientWidth) : window.innerWidth;
      const hostH = el && el.clientHeight > 0 ? Math.round(el.clientHeight) : window.innerHeight;
      const nextCard = computeCopilotCardSize(hostW, hostH);
      setCopilotCardSize((prev) => (prev.width === nextCard.width && prev.height === nextCard.height ? prev : nextCard));
    };
    syncSizes();
    const el = floatingHostRef.current;
    let observer: ResizeObserver | undefined;
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(syncSizes);
      observer.observe(el);
    }
    window.addEventListener('resize', syncSizes);
    return () => {
      window.removeEventListener('resize', syncSizes);
      observer?.disconnect();
    };
  }, [isFloatingCopilot, open]);

  useLayoutEffect(() => {
    if (!isCopilot || !open) {
      setCopilotHeaderWidth(null);
      return;
    }
    const el = copilotHeaderRef.current;
    if (!el) {
      setCopilotHeaderWidth(null);
      return;
    }
    const syncHeaderWidth = () => {
      const nextW = el.getBoundingClientRect().width;
      setCopilotHeaderWidth((prev) => {
        const normalized = nextW > 0 ? nextW : null;
        return prev === normalized ? prev : normalized;
      });
    };
    syncHeaderWidth();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(syncHeaderWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isCopilot, open, isDockedCopilot]);

  const editorRef = useRef<PromptRichEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const appIdRef = useRef(appId);
  appIdRef.current = appId;
  const appNameRef = useRef(appName);
  appNameRef.current = appName;
  const profileRef = useRef<WorkbenchAssistantProfile>(profile);
  profileRef.current = profile;
  const buildModeRef = useRef<WorkbenchBuildMode>(buildMode);
  buildModeRef.current = buildMode;
  const approvalScopeKey = isCopilot && appId ? `${appId}:${activeSessionId || 'current'}` : '';
  const effectiveApprovalMode: BuiltinAgentApprovalMode =
    (approvalScopeKey ? approvalOverridesBySession[approvalScopeKey] : undefined) ?? defaultApprovalMode;
  const approvalModeRef = useRef<BuiltinAgentApprovalMode | undefined>(undefined);
  approvalModeRef.current = isCopilot ? effectiveApprovalMode : undefined;
  const handleSelectConversationApprovalMode = (nextMode: BuiltinAgentApprovalMode) => {
    if (!approvalScopeKey) return;
    setApprovalOverridesBySession((prev) => {
      if (nextMode === defaultApprovalMode) {
        if (!(approvalScopeKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[approvalScopeKey];
        return copy;
      }
      if (prev[approvalScopeKey] === nextMode) return prev;
      return { ...prev, [approvalScopeKey]: nextMode };
    });
  };
  const modelRef = useRef(selectedModel);
  modelRef.current = selectedModel;
  const thinkingRef = useRef(selectedThinking);
  thinkingRef.current = selectedThinking;
  const suggestionReqSeqRef = useRef(0);
  const lastTurnKeyRef = useRef('');
  const onRunFinishedRef = useRef(onRunFinished);
  onRunFinishedRef.current = onRunFinished;
  const onAgentActivityRef = useRef(onAgentActivity);
  onAgentActivityRef.current = onAgentActivity;

  const transport = useMemo(
    () =>
      new ElectronWorkbenchChatTransport({
        getAppId: () => appIdRef.current,
        getProfile: () => profileRef.current,
        getBuildMode: () => (profileRef.current === 'workbench-build' ? buildModeRef.current : undefined),
        getApprovalMode: () => (profileRef.current === 'workbench-copilot' ? approvalModeRef.current : undefined),
        getModel: () => modelRef.current || undefined,
        getThinking: () => thinkingRef.current || undefined,
        translate: (key, defaultValue) => tRef.current(key, defaultValue),
        onRunStatusChange: (targetAppId, running, targetProfile) =>
          workbenchSidebar.setAppRunning(targetAppId, running, targetProfile),
        onRunFinished: (_finishedAppId, finishedProfile) => onRunFinishedRef.current?.(finishedProfile),
        onAgentActivity: (event) => onAgentActivityRef.current?.(event),
        onSteeringEvent: (event) => {
          if (event.appId !== appIdRef.current || event.profile !== profileRef.current) return;
          const cleanSteerText = (raw: string) => {
            const trimmed = raw.trim();
            if (!trimmed) return '';
            return parsePromptCanvasSelection(trimmed).text || trimmed;
          };
          if (event.kind === 'queue_updated') {
            setPendingSteers((event.pendingSteering ?? []).map(cleanSteerText).filter(Boolean));
          } else if (event.kind === 'delivered') {
            const deliveredText = cleanSteerText(event.deliveredText ?? '');
            setPendingSteers((prev) => {
              if (!prev.length) return prev;
              const idx = deliveredText ? prev.indexOf(deliveredText) : 0;
              const next = [...prev];
              next.splice(idx >= 0 ? idx : 0, 1);
              return next;
            });
            if (deliveredText) {
              setDeliveredSteers((prev) => [...prev, deliveredText]);
            }
          }
        },
        onPendingQuestionChange: (targetAppId, targetProfile, question) => {
          if (targetProfile === 'workbench-build') {
            workbenchSidebar.setAppPendingAsk(targetAppId, Boolean(question));
          }
          if (targetAppId === appIdRef.current && targetProfile === profileRef.current) {
            setPendingQuestion(question);
          }
        },
        onPendingCapabilityApprovalChange: (targetAppId, targetProfile, pending) => {
          if (targetAppId === appIdRef.current && targetProfile === profileRef.current) {
            setPendingCapabilityApproval(pending);
          }
        },
      }),
    [],
  );

  const { messages, setMessages, sendMessage, resumeStream, status, stop, error, clearError } =
    useChat<WorkbenchUIMessage>({
      id: `${profile}:${appId || 'global'}`,
      transport,
      onError: (err) => {
        toast.error(userFacingErrorMessage(err));
      },
    });
  const setMessagesRef = useRef(setMessages);
  setMessagesRef.current = setMessages;
  const resumeStreamRef = useRef(resumeStream);
  resumeStreamRef.current = resumeStream;

  const busy = scaffolding || status === 'submitted' || status === 'streaming';
  const statusRef = useRef(status);
  statusRef.current = status;
  const [copilotVoiceTriggerSeq, setCopilotVoiceTriggerSeq] = useState(0);
  const pendingCopilotVoiceOpenRef = useRef(false);
  const visibleModels = useMemo(
    () => (isCopilot ? models.filter((m) => m.provider !== DUAL_MODEL_VIRTUAL_PROVIDER) : models),
    [isCopilot, models],
  );
  const activeModel = resolveActiveAgentModel(visibleModels, selectedModel);
  const supportsVision = modelSupportsImageInput(activeModel);
  const builderPickerModels = useMemo(
    () =>
      buildAgentPickerModels(visibleModels, {
        resolvedTheme,
        visionTagLabel: t('workbench.hero.visionModelTag'),
        textOnlyTagLabel: t('workbench.hero.textOnlyModelTag'),
        thinkingTagLabel: t('workbench.thinking.capabilityTag'),
        capabilityLabels: buildAgentCapabilityLabels(t),
      }),
    [visibleModels, resolvedTheme, t],
  );
  const thinkingLabels = useMemo(() => buildAgentThinkingLabels(t), [t]);
  const hasImageAttachments = attachments.some((item) => item.attachment.kind === 'image');
  const imageBlockedByModel = hasImageAttachments && !supportsVision;
  const referencedDatasetIds = useMemo(() => extractInlineDatasetIds(input), [input]);
  const selectedDatasetIds = useMemo(() => new Set(referencedDatasetIds), [referencedDatasetIds]);
  const selectedDatasets = useMemo(
    () =>
      referencedDatasetIds.flatMap((id) => {
        const item = knownDatasetsById[id] ?? knownDatasetsById[parseInlineDatasetRef(id).datasetId];
        return item ? [item] : [];
      }),
    [knownDatasetsById, referencedDatasetIds],
  );
  useEffect(() => {
    if (!workbenches?.length) return;
    setKnownWorkbenchesByRefId((prev) => {
      const next = { ...prev };
      for (const wb of workbenches) {
        next[wb.refId] = wb;
        if (wb.appId) next[wb.appId] = wb;
      }
      return next;
    });
  }, [workbenches]);
  const referencedWorkbenchIds = useMemo(() => extractInlineWorkbenchRefIds(input), [input]);
  const selectedWorkbenchIds = useMemo(() => new Set(referencedWorkbenchIds), [referencedWorkbenchIds]);
  const selectedWorkbenches = useMemo(
    () =>
      referencedWorkbenchIds.flatMap((refId) => {
        const item = knownWorkbenchesByRefId[refId];
        return item ? [item] : [];
      }),
    [knownWorkbenchesByRefId, referencedWorkbenchIds],
  );
  const activePluginMentionSourceKey = parsePluginMentionTab(mentionTab);
  const {
    mentionSources,
    mentionSourcesLoading,
    knownResourcesByRefId,
    hierarchyState,
    loadMentionSources,
    toggleFolderExpanded,
    setFolderExpanded,
    registerKnownResource,
  } = useWorkbenchMentionSources({
    open: mentionOpen,
    query: mentionMatch?.query ?? '',
    activeSourceKey: activePluginMentionSourceKey,
  });
  const referencedResourceRefIds = useMemo(() => extractInlineResourceRefIds(input), [input]);
  const selectedResourceRefIds = useMemo(() => new Set(referencedResourceRefIds), [referencedResourceRefIds]);
  const selectedResources = useMemo(
    () =>
      referencedResourceRefIds.flatMap((refId) => {
        const known = knownResourcesByRefId[refId];
        if (known) return [known];
        const parsed = parseInlineResourceRef(refId);
        const providerPluginId = parsed.sourceKey.split('/')[0] || '';
        if (!parsed.sourceKey || !parsed.itemId || !providerPluginId) return [];
        return [
          {
            sourceKey: parsed.sourceKey,
            providerPluginId,
            providerName: providerPluginId,
            tabLabel: providerPluginId,
            itemId: parsed.itemId,
            label: parsed.itemId,
          },
        ];
      }),
    [knownResourcesByRefId, referencedResourceRefIds],
  );
  const mentionProviders = useMemo(() => resolveMentionProviders(datasetCatalog), [datasetCatalog]);
  const activeMentionProviderId =
    mentionProviders.length > 1 &&
    mentionProviderId &&
    mentionProviders.some((provider) => provider.pluginId === mentionProviderId)
      ? mentionProviderId
      : null;
  const filteredDatasets = useMemo(
    () =>
      filterDatasetsForMention(
        datasetCatalog?.datasets ?? [],
        mentionMatch?.query ?? '',
        activeMentionProviderId,
      ),
    [activeMentionProviderId, datasetCatalog?.datasets, mentionMatch?.query],
  );
  const visibleMentionState = useMemo(
    () =>
      computeVisibleMentionItems({
        activeTab: workbenches !== undefined || mentionSources.length > 0 ? mentionTab : 'datasets',
        query: mentionMatch?.query ?? '',
        workbenches,
        datasets: datasetCatalog?.status === 'ready' ? filteredDatasets : [],
        mentionSources,
        hierarchyState,
      }),
    [
      datasetCatalog?.status,
      filteredDatasets,
      hierarchyState,
      mentionMatch?.query,
      mentionSources,
      mentionTab,
      workbenches,
    ],
  );
  const slashMatch = useMemo(
    () => (!isCopilot && !mentionOpen ? matchWorkbenchSlashQuery(input) : null),
    [input, isCopilot, mentionOpen],
  );
  const slashOpen = Boolean(
    slashMatch && slashMatch.items.length > 0 && slashDismissedQuery !== slashMatch.query,
  );
  const safeSlashActiveIndex = slashMatch && slashMatch.items.length > 0
    ? Math.min(slashActiveIndex, slashMatch.items.length - 1)
    : 0;

  const handleSelectBuildMode = useCallback(
    (nextMode: WorkbenchBuildMode) => {
      const resolved: WorkbenchBuildMode = !isCopilot && nextMode === 'plan' ? 'plan' : 'direct';
      buildModeRef.current = resolved;
      setBuildMode(resolved);
      if (appId && !isCopilot) {
        writeAssistantBuildMode(profile, appId, resolved);
      }
    },
    [appId, isCopilot, profile],
  );

  const handleSelectSlashCommand = useCallback(
    (item: WorkbenchSlashCommandItem) => {
      handleSelectBuildMode(item.mode);
      setInput('');
      setSlashDismissedQuery(null);
      setSlashActiveIndex(0);
      requestAnimationFrame(() => {
        editorRef.current?.focus('end');
      });
    },
    [handleSelectBuildMode],
  );

  const loadDatasetCatalog = useCallback(async (refresh = false) => {
    const api = window.motusSeed?.workbenchListDatasets;
    if (!api) return;
    setDatasetLoading(true);
    try {
      const result = await api({ refresh });
      setDatasetCatalog(result);
      if (result.datasets?.length) {
        setKnownDatasetsById((prev) => {
          const next = { ...prev };
          for (const item of result.datasets) {
            if (item.providerPluginId) {
              next[formatInlineDatasetRef(item.datasetId, item.providerPluginId)] = item;
            }
            if (!next[item.datasetId]) {
              next[item.datasetId] = item;
            }
          }
          return next;
        });
      }
    } catch (err) {
      setDatasetCatalog({
        status: 'error',
        datasets: [],
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDatasetLoading(false);
    }
  }, []);

  const hasDatasetToolCalls = useMemo(
    () =>
      messages.some((msg) =>
        msg.parts.some(
          (part) =>
            (part.type === 'dynamic-tool' &&
              (part.toolName === 'workbench_query_dataset' || part.toolName === 'workbench_preview_dataset')) ||
            (part.type === 'text' && hasInlineDatasetToken(part.text)),
        ),
      ),
    [messages],
  );

  useEffect(() => {
    if (!hasDatasetToolCalls || datasetCatalog || datasetLoading || autoFetchedCatalogRef.current) {
      return;
    }
    autoFetchedCatalogRef.current = true;
    void loadDatasetCatalog(false);
  }, [hasDatasetToolCalls, datasetCatalog, datasetLoading, loadDatasetCatalog]);

  const datasetDisplayNames = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [id, item] of Object.entries(knownDatasetsById)) {
      if (item.displayName) map[id] = item.displayName;
    }
    return map;
  }, [knownDatasetsById]);

  const handleMentionMatch = useCallback(
    (match: PromptRichMentionMatch | null) => {
      if (match) {
        const opening = !mentionWasOpenRef.current;
        mentionWasOpenRef.current = true;
        setMentionMatch(match);
        setMentionActiveIndex(0);
        setMentionOpen(true);
        if ((opening || !datasetCatalog) && !datasetLoading) {
          void loadDatasetCatalog(false);
        }
      } else {
        mentionWasOpenRef.current = false;
        setMentionMatch((prev) => {
          if (prev) {
            setMentionOpen(false);
            setMentionProviderId(null);
            setMentionTab('all');
          }
          return null;
        });
      }
    },
    [datasetCatalog, datasetLoading, loadDatasetCatalog],
  );

  const handleSelectDataset = useCallback(
    (item: WorkbenchDatasetCatalogItem) => {
      const entityId =
        mentionProviders.length > 1 && item.providerPluginId
          ? formatInlineDatasetRef(item.datasetId, item.providerPluginId)
          : item.datasetId;
      if (
        !referencedDatasetIds.includes(entityId) &&
        referencedDatasetIds.length >= MAX_WORKBENCH_DATASET_MENTIONS
      ) {
        toast.warning(
          t('workbench.mention.maxSelectedWarning', { max: MAX_WORKBENCH_DATASET_MENTIONS }),
        );
        return;
      }
      setKnownDatasetsById((prev) => ({
        ...prev,
        [entityId]: item,
        ...(!prev[item.datasetId] ? { [item.datasetId]: item } : {}),
      }));
      editorRef.current?.insertInlineEntity(
        { kind: 'dataset', id: entityId, label: item.displayName },
        mentionMatch,
      );
      mentionWasOpenRef.current = false;
      setMentionMatch(null);
      setMentionOpen(false);
      setMentionProviderId(null);
      setMentionTab('all');
    },
    [mentionMatch, mentionProviders.length, referencedDatasetIds, t],
  );

  const handleSelectWorkbench = useCallback(
    (item: WorkbenchMentionCandidate) => {
      if (
        !referencedWorkbenchIds.includes(item.refId) &&
        referencedWorkbenchIds.length >= MAX_WORKBENCH_APP_MENTIONS
      ) {
        toast.warning(
          t('workbench.mention.maxWorkbenchesWarning', {
            max: MAX_WORKBENCH_APP_MENTIONS,
            defaultValue: `单次最多可同时引用 ${MAX_WORKBENCH_APP_MENTIONS} 个工作台`,
          }),
        );
        return;
      }
      setKnownWorkbenchesByRefId((prev) => ({
        ...prev,
        [item.refId]: item,
        ...(item.appId ? { [item.appId]: item } : {}),
      }));
      editorRef.current?.insertInlineEntity(
        { kind: 'workbench', id: item.refId, label: item.name },
        mentionMatch,
      );
      mentionWasOpenRef.current = false;
      setMentionMatch(null);
      setMentionOpen(false);
      setMentionProviderId(null);
      setMentionTab('all');
    },
    [mentionMatch, referencedWorkbenchIds, t],
  );

  const handleSelectResource = useCallback(
    (item: WorkbenchMentionSourceItem) => {
      const refId = formatInlineResourceRef(item.sourceKey, item.itemId);
      if (
        !referencedResourceRefIds.includes(refId) &&
        referencedResourceRefIds.length >= MAX_WORKBENCH_RESOURCE_MENTIONS
      ) {
        toast.warning(
          t('workbench.mention.maxResourcesWarning', {
            max: MAX_WORKBENCH_RESOURCE_MENTIONS,
            defaultValue: `单次最多可同时引用 ${MAX_WORKBENCH_RESOURCE_MENTIONS} 条外部资料`,
          }),
        );
        return;
      }
      registerKnownResource(item);
      editorRef.current?.insertInlineEntity(
        { kind: 'resource', id: refId, label: item.label },
        mentionMatch,
      );
      mentionWasOpenRef.current = false;
      setMentionMatch(null);
      setMentionOpen(false);
      setMentionProviderId(null);
      setMentionTab('all');
    },
    [mentionMatch, referencedResourceRefIds, registerKnownResource, t],
  );

  const getEntityTooltip = useCallback(
    (kind: 'dataset' | 'workbench' | 'user' | 'resource', id: string) => {
      if (kind === 'workbench') {
        const wb = knownWorkbenchesByRefId[id];
        return wb ? formatWorkbenchTooltip(wb, isCopilot ? 'copilot' : 'build', t) : id;
      }
      if (kind === 'resource') {
        const res = knownResourcesByRefId[id];
        return res ? formatResourceTooltip(res) : parseInlineResourceRef(id).itemId;
      }
      if (kind === 'user') return id;
      const item = knownDatasetsById[id] ?? knownDatasetsById[parseInlineDatasetRef(id).datasetId];
      return item ? formatDatasetTooltip(item, t) : parseInlineDatasetRef(id).datasetId;
    },
    [isCopilot, knownDatasetsById, knownResourcesByRefId, knownWorkbenchesByRefId, t],
  );

  const toolImageCacheRef = useRef(
    new Map<string, Promise<{ data: string; mime_type: string; size: number; name?: string }>>(),
  );
  const loadToolImage = useCallback(
    (uri: string) => {
      const reader = window.motusSeed?.workbenchReadSessionImage;
      if (typeof reader !== 'function' || !activeSessionId) {
        return Promise.reject(new Error('Session image reader unavailable.'));
      }
      const cacheKey = `${appId ?? ''}:${profile}:${activeSessionId}:${uri}`;
      let pending = toolImageCacheRef.current.get(cacheKey);
      if (!pending) {
        pending = reader({
          ...(appId ? { appId } : {}),
          profile,
          sessionId: activeSessionId,
          uri,
        }).catch((err) => {
          toolImageCacheRef.current.delete(cacheKey);
          throw err;
        });
        toolImageCacheRef.current.set(cacheKey, pending);
      }
      return pending;
    },
    [activeSessionId, appId, profile],
  );

  // Keep main editor focus untouched while user is typing in an active inline comment capsule.
  useEffect(() => {
    if (open && canvasSelections.length > 0 && !activeSelectionId) {
      editorRef.current?.focus('end');
    }
  }, [activeSelectionId, canvasSelections.length, open]);

  const consumedDraftRef = useRef('');
  useEffect(() => {
    if (!pendingDraft || !open || pendingDraft.id === consumedDraftRef.current) return;
    consumedDraftRef.current = pendingDraft.id;
    if (typeof pendingDraft.text === 'string' && pendingDraft.text.trim()) {
      setInput(pendingDraft.text);
    }
    onPendingDraftConsumed?.(pendingDraft.id);
    if (pendingDraft.focus !== false) {
      const timer = window.setTimeout(() => {
        editorRef.current?.focus('end');
      }, 60);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [onPendingDraftConsumed, open, pendingDraft]);

  const consumedPromptRef = useRef('');
  const pendingPromptDispatchRef = useRef(false);
  const loadSessionHistory = useCallback(
    async (
      targetAppId: string,
      targetProfile: WorkbenchAssistantProfile,
      options?: { reset?: boolean; sessionId?: string },
    ) => {
      const reset = options?.reset ?? false;
      const sessionId = options?.sessionId;
      if (!targetAppId) return;
      if (
        !reset &&
        !sessionId &&
        (pendingPromptDispatchRef.current ||
          statusRef.current === 'submitted' ||
          statusRef.current === 'streaming' ||
          transport.hasActiveRun(targetAppId, targetProfile))
      ) {
        return;
      }
      try {
        const session = await window.motusSeed.workbenchBuildSession({
          appId: targetAppId,
          ...(targetProfile !== 'workbench-build' ? { profile: targetProfile } : {}),
          ...(sessionId ? { sessionId } : {}),
          ...(reset ? { reset: true } : {}),
        });
        if (appIdRef.current !== targetAppId || profileRef.current !== targetProfile) return;
        if (
          !reset &&
          !sessionId &&
          (pendingPromptDispatchRef.current ||
            statusRef.current === 'submitted' ||
            statusRef.current === 'streaming' ||
            transport.hasActiveRun(targetAppId, targetProfile))
        ) {
          return;
        }
        const nextSessionId = session.session_id || '';
        const prevSessionId = activeSessionIdRef.current;
        if (targetProfile === 'workbench-copilot' && nextSessionId && !prevSessionId && !reset) {
          const draftKey = `${targetAppId}:current`;
          const targetKey = `${targetAppId}:${nextSessionId}`;
          setApprovalOverridesBySession((prev) => {
            if (!(draftKey in prev)) return prev;
            const copy = { ...prev };
            const draftMode = copy[draftKey]!;
            delete copy[draftKey];
            if (!(targetKey in copy)) copy[targetKey] = draftMode;
            return copy;
          });
        }
        setActiveSessionId(nextSessionId);
        const uiMessages = sessionMessagesToUIMessages(session.messages);
        const isRunning = !reset && session.run?.status === 'running';
        const restoredPendingQuestion = !reset && !isRunning ? (session.pending_question ?? null) : null;
        // resumeStream() replays the entire active run from cursor=0 as a new assistant message (`wb-run-${runId}`),
        // so drop any trailing partial assistant turn already persisted for this in-flight run to avoid duplicate tool pills.
        if (isRunning && uiMessages.at(-1)?.role === 'assistant') {
          uiMessages.pop();
        }
        setMessagesRef.current(uiMessages);
        const resolvedPending = isRunning ? (session.run?.pending_question ?? null) : restoredPendingQuestion;
        setPendingQuestion(resolvedPending);
        setPendingCapabilityApproval(
          isRunning && session.run?.pending_capability_approval
            ? { runId: session.run.run_id, approval: session.run.pending_capability_approval }
            : null,
        );
        if (targetProfile === 'workbench-build') {
          workbenchSidebar.setAppPendingAsk(targetAppId, Boolean(resolvedPending));
        }
        if (isRunning) {
          workbenchSidebar.setAppRunning(targetAppId, true, targetProfile);
          void resumeStreamRef.current();
        } else {
          workbenchSidebar.setAppRunning(targetAppId, false, targetProfile);
        }
      } catch {
        // Ignore transient session load issues when no model is configured yet.
      }
    },
    [transport],
  );

  useEffect(() => {
    setMentionOpen(false);
    setHistoryOpen(false);
    setHistorySessions([]);
    setPendingQuestion(null);
    setPendingCapabilityApproval(null);
    if (isCopilot && appId) {
      const oldSessionKey = `${appId}:${activeSessionId || 'current'}`;
      const fallbackDraftKey = `${appId}:current`;
      setApprovalOverridesBySession((prev) => {
        if (!(oldSessionKey in prev) && !(fallbackDraftKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[oldSessionKey];
        delete copy[fallbackDraftKey];
        return copy;
      });
    }
    void loadSessionHistory(appId, profile);
  }, [appId, isCopilot, loadSessionHistory, profile]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.motusSeed?.subscribe !== 'function') return;
    return window.motusSeed.subscribe((event) => {
      if (event.type !== 'workbench.run_started') return;
      if (event.appId !== appIdRef.current || event.profile !== profileRef.current) return;
      if (!transport.hasActiveRun(event.appId, event.profile)) {
        void loadSessionHistory(event.appId, event.profile, { sessionId: event.sessionId });
      }
    });
  }, [loadSessionHistory, transport]);

  useEffect(() => {
    if (!open) setHistoryOpen(false);
  }, [open]);

  useEffect(() => {
    if (!historyOpen) return;
    const closeOnOutsidePress = (event: PointerEvent) => {
      if (!historyPopoverRef.current?.contains(event.target as Node)) {
        setHistoryOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setHistoryOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutsidePress);
    window.addEventListener('keydown', closeOnEscape, true);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePress);
      window.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [historyOpen]);

  const lastVoiceTriggerRef = useRef(voiceTriggerSeq);
  useEffect(() => {
    if (voiceTriggerSeq === lastVoiceTriggerRef.current) return;
    lastVoiceTriggerRef.current = voiceTriggerSeq;
    if (!isCopilot || busy || !appId) return;
    if (!open) {
      pendingCopilotVoiceOpenRef.current = true;
      onOpenChange(true);
      return;
    }
    setCopilotVoiceTriggerSeq((seq) => seq + 1);
  }, [appId, busy, isCopilot, onOpenChange, open, voiceTriggerSeq]);

  useEffect(() => {
    if (!isCopilot || !open || !pendingCopilotVoiceOpenRef.current) return;
    pendingCopilotVoiceOpenRef.current = false;
    setCopilotVoiceTriggerSeq((seq) => seq + 1);
  }, [isCopilot, open]);

  useEffect(() => {
    if (hydratedScopeKey === scopeKey && hydratedOrgScope === orgScope) return;
    if (scopeKey) {
      const nextDraft = readComposerDraft(scopeKey);
      setInput(nextDraft.text);
      setAttachments(nextDraft.attachments);
      if (nextDraft.selectedDatasets.length > 0) {
        setKnownDatasetsById((prev) => {
          const next = { ...prev };
          for (const d of nextDraft.selectedDatasets) {
            next[d.datasetId] = d;
          }
          return next;
        });
      }
      const storedModel = readAssistantModel(profile, appId, orgScope);
      const nextModel =
        storedModel ||
        (!isCopilot && dualRoutingEnabled && visibleModels.some((m) => m.id === DUAL_MODEL_VIRTUAL_PROFILE_ID)
          ? DUAL_MODEL_VIRTUAL_PROFILE_ID
          : '');
      modelRef.current = nextModel;
      setSelectedModel(nextModel);
      const nextThinking = readAssistantThinking(profile, appId, orgScope);
      thinkingRef.current = nextThinking;
      setSelectedThinking(nextThinking);
      const nextBuildMode = !isCopilot ? readAssistantBuildMode(profile, appId, orgScope) : 'direct';
      buildModeRef.current = nextBuildMode;
      setBuildMode(nextBuildMode);
    } else {
      setInput('');
      setAttachments([]);
      modelRef.current = '';
      setSelectedModel('');
      thinkingRef.current = '';
      setSelectedThinking('');
      buildModeRef.current = 'direct';
      setBuildMode('direct');
    }
    setMentionOpen(false);
    setMentionMatch(null);
    setPendingSteers([]);
    setDeliveredSteers([]);
    reconcilingSteersRef.current = false;
    setReconcilingSteers(false);
    userStoppedRunRef.current = false;
    setQueuedMessages(scopeKey ? loadQueuedMessages(scopeKey) : []);
    setHydratedScopeKey(scopeKey);
    setHydratedOrgScope(orgScope);
  }, [appId, hydratedOrgScope, hydratedScopeKey, orgScope, profile, scopeKey]);

  useEffect(() => {
    if (!scopeKey || hydratedScopeKey !== scopeKey) return;
    writeComposerDraft(scopeKey, {
      text: input,
      selectedDatasets,
      attachments,
    });
  }, [attachments, hydratedScopeKey, input, scopeKey, selectedDatasets]);

  useEffect(() => {
    if (!scopeKey || hydratedScopeKey !== scopeKey) return;
    saveQueuedMessages(scopeKey, queuedMessages);
  }, [hydratedScopeKey, queuedMessages, scopeKey]);

  const syncCopilotModelToEdge = useCallback(
    (modelSelectionId: string, thinkingLevel?: string) => {
      if (profile !== 'workbench-copilot' || !appId || appId === 'seed-home') return;
      if (typeof window.motusSeed?.workbenchCall !== 'function') return;
      const matched = visibleModels.find((m) => m.id === modelSelectionId);
      const resolvedModelKey = (matched?.model || modelSelectionId || '').trim() || null;
      void window.motusSeed
        .workbenchCall({
          type: 'cloud.copilot_model',
          appId,
          copilotModelId: resolvedModelKey,
          ...(thinkingLevel !== undefined ? { copilotThinking: thinkingLevel || null } : {}),
        })
        ?.catch(() => undefined);
    },
    [appId, profile, visibleModels],
  );

  const handleSelectModel = useCallback(
    (nextValue: string) => {
      const normalized = nextValue === '__default__' ? '' : nextValue;
      modelRef.current = normalized;
      setSelectedModel(normalized);
      if (appId) {
        writeAssistantModel(profile, appId, normalized, orgScope);
      }
      syncCopilotModelToEdge(normalized, thinkingRef.current);
    },
    [appId, orgScope, profile, syncCopilotModelToEdge],
  );

  const handleSelectThinking = useCallback(
    (level: string) => {
      thinkingRef.current = level;
      setSelectedThinking(level);
      syncCopilotModelToEdge(modelRef.current || activeModel?.id || '', level);
      if (appId) {
        writeAssistantThinking(profile, appId, level, orgScope);
      }
    },
    [activeModel?.id, appId, orgScope, profile, syncCopilotModelToEdge],
  );

  const syncAgentSettings = useCallback((dualEnabledJustActivated = false, forceRefresh = false) => {
    if (forceRefresh) {
      setRetryingModels(true);
    }
    const callPromise = forceRefresh
      ? window.motusSeed.agentSettingsSnapshot({ forceRefresh: true })
      : window.motusSeed.agentSettingsSnapshot();
    void callPromise
      .then((snap) => {
        const nextModels = snap.models ?? [];
        const dualEnabled = Boolean(snap.dual_model_routing?.enabled);
        setModels(nextModels);
        setDualRoutingEnabled(dualEnabled);
        setModelCatalogState(
          snap.model_catalog ?? {
            status: nextModels.length > 0 ? 'ready' : 'empty',
          },
        );
        const scopedModels =
          profileRef.current === 'workbench-copilot'
            ? nextModels.filter((m) => m.provider !== DUAL_MODEL_VIRTUAL_PROVIDER)
            : nextModels;
        if (scopedModels.length > 0) {
          const currentModel = modelRef.current;
          const hasVirtual = scopedModels.some((m) => m.id === DUAL_MODEL_VIRTUAL_PROFILE_ID);
          let resolvedId = currentModel;
          if (dualEnabledJustActivated && profileRef.current !== 'workbench-copilot' && dualEnabled && hasVirtual) {
            if (appIdRef.current) {
              writeAssistantModel(profileRef.current, appIdRef.current, '', orgScopeRef.current);
            }
            resolvedId = DUAL_MODEL_VIRTUAL_PROFILE_ID;
          } else if (currentModel && !scopedModels.some((m) => m.id === currentModel)) {
            if (appIdRef.current) {
              writeAssistantModel(profileRef.current, appIdRef.current, '', orgScopeRef.current);
            }
            resolvedId = '';
          } else if (!currentModel && profileRef.current !== 'workbench-copilot' && dualEnabled && hasVirtual) {
            resolvedId = DUAL_MODEL_VIRTUAL_PROFILE_ID;
          }
          modelRef.current = resolvedId;
          setSelectedModel(resolvedId);
          const resolvedMeta = resolveActiveAgentModel(scopedModels, resolvedId);
          const currentThinking = thinkingRef.current;
          const validThinking = resolvePreferredThinkingLevel(
            resolvedMeta?.thinking_levels,
            currentThinking,
            resolvedMeta?.default_thinking_level,
          );
          if (validThinking !== currentThinking) {
            thinkingRef.current = validThinking;
            if (appIdRef.current) {
              writeAssistantThinking(profileRef.current, appIdRef.current, validThinking, orgScopeRef.current);
            }
          }
          setSelectedThinking(validThinking);
        }
      })
      .catch(() => {
        setModelCatalogState((prev) =>
          prev.status === 'ready' || prev.status === 'degraded'
            ? prev
            : { status: 'error', error_code: 'network_error' },
        );
      })
      .finally(() => {
        if (forceRefresh) {
          setRetryingModels(false);
        }
      });
  }, []);

  useEffect(() => {
    syncAgentSettings(false);
    let lastFocusRefreshAt = Date.now();
    const onSettingsUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ dualEnabledJustActivated?: boolean }>).detail;
      lastFocusRefreshAt = Date.now();
      syncAgentSettings(Boolean(detail?.dualEnabledJustActivated));
    };
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefreshAt < 3000) return;
      lastFocusRefreshAt = now;
      syncAgentSettings(false);
    };
    window.addEventListener('seed:agent-settings-updated', onSettingsUpdated);
    window.addEventListener('focus', onFocus);
    const unsubscribe =
      typeof window.motusSeed?.subscribe === 'function'
        ? window.motusSeed.subscribe((event) => {
            if (event.type === 'org.models.changed') {
              lastFocusRefreshAt = Date.now();
              syncAgentSettings(false);
            }
          })
        : undefined;
    return () => {
      window.removeEventListener('seed:agent-settings-updated', onSettingsUpdated);
      window.removeEventListener('focus', onFocus);
      unsubscribe?.();
    };
  }, [syncAgentSettings]);

  // Consume external one-click prompts (e.g. from New Workbench hero, Auto-fix, or Adopt Upstream)
  useEffect(() => {
    if (!pendingPrompt || !appId || scaffolding || pendingPrompt.id === consumedPromptRef.current || status === 'submitted' || status === 'streaming') {
      return;
    }
    consumedPromptRef.current = pendingPrompt.id;
    pendingPromptDispatchRef.current = true;
    if (pendingPrompt.model) {
      modelRef.current = pendingPrompt.model;
      setSelectedModel(pendingPrompt.model);
      writeAssistantModel(profile, appId, pendingPrompt.model, orgScope);
    }
    if (pendingPrompt.thinking) {
      thinkingRef.current = pendingPrompt.thinking;
      setSelectedThinking(pendingPrompt.thinking);
      writeAssistantThinking(profile, appId, pendingPrompt.thinking, orgScope);
    }
    if (pendingPrompt.autoOpen) {
      onOpenChange(true);
    }
    onPendingPromptConsumed?.(pendingPrompt.id);
    clearError();
    const effectiveBuildMode = !isCopilot ? pendingPrompt.buildMode : undefined;
    if (!isCopilot && pendingPrompt.buildMode) {
      const resolvedMode: WorkbenchBuildMode = pendingPrompt.buildMode === 'plan' ? 'plan' : 'direct';
      buildModeRef.current = resolvedMode;
      setBuildMode(resolvedMode);
      writeAssistantBuildMode(profile, appId, resolvedMode);
    }
    const resolvedOutgoingBuildMode: WorkbenchBuildMode | undefined = !isCopilot
      ? effectiveBuildMode === 'plan'
        ? 'plan'
        : 'direct'
      : undefined;
    const hasExtras = Boolean(
      pendingPrompt.attachments?.length ||
      pendingPrompt.stylePrompt?.trim() ||
      resolvedOutgoingBuildMode !== undefined,
    );
    const fileParts = attachmentsToFileUIParts(pendingPrompt.attachments);
    void Promise.resolve(
      sendMessage(
        { text: pendingPrompt.text, metadata: { createdAt: Date.now() }, ...(fileParts.length ? { files: fileParts } : {}) },
        hasExtras
          ? {
              body: {
                ...(pendingPrompt.attachments?.length ? { attachments: pendingPrompt.attachments } : {}),
                ...(pendingPrompt.stylePrompt?.trim() ? { stylePrompt: pendingPrompt.stylePrompt.trim() } : {}),
                ...(resolvedOutgoingBuildMode !== undefined ? { buildMode: resolvedOutgoingBuildMode } : {}),
              },
            }
          : undefined,
      ),
    ).finally(() => {
      pendingPromptDispatchRef.current = false;
    });
  }, [appId, clearError, onOpenChange, onPendingPromptConsumed, pendingPrompt, scaffolding, sendMessage, status]);

  const appendFiles = async (fileList: FileList | File[]) => {
    const { items, warnings } = await readWorkbenchAttachmentsFromFiles(fileList, {
      allowImages: supportsVision,
      modelName: activeModel?.name || activeModel?.id,
      t,
    });
    for (const msg of warnings) toast.warning(msg);
    if (items.length > 0) {
      setAttachments((prev) => [...prev, ...items]);
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLFormElement>) => {
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      void appendFiles(files);
    }
  };

  const dragDisabled = scaffolding || Boolean(pendingQuestion || pendingCapabilityApproval);

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    if (dragDisabled || !isFileDragEvent(event.dataTransfer)) return;
    event.preventDefault();
    setDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (dragDisabled || !isFileDragEvent(event.dataTransfer)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && event.currentTarget.contains(nextTarget)) return;
    setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!isFileDragEvent(event.dataTransfer)) return;
    event.preventDefault();
    setDragActive(false);
    if (dragDisabled) return;
    if (event.dataTransfer?.files?.length) {
      void appendFiles(event.dataTransfer.files);
    }
  };

  useEffect(() => {
    if (pendingQuestion || pendingCapabilityApproval || (isCopilot && !isDockedCopilot && !open)) {
      setDragActive(false);
    }
  }, [isCopilot, isDockedCopilot, open, pendingCapabilityApproval, pendingQuestion]);

  useEffect(() => {
    if (!dragActive) return;
    const clearDrag = () => setDragActive(false);
    window.addEventListener('dragend', clearDrag);
    window.addEventListener('blur', clearDrag);
    return () => {
      window.removeEventListener('dragend', clearDrag);
      window.removeEventListener('blur', clearDrag);
    };
  }, [dragActive]);

  const handleReset = async () => {
    if (busy || resetting || !appId) return;
    setResetting(true);
    setHistoryOpen(false);
    setPendingQuestion(null);
    setPendingCapabilityApproval(null);
    if (isCopilot && appId) {
      const oldSessionKey = `${appId}:${activeSessionId || 'current'}`;
      const fallbackDraftKey = `${appId}:current`;
      setApprovalOverridesBySession((prev) => {
        if (!(oldSessionKey in prev) && !(fallbackDraftKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[oldSessionKey];
        delete copy[fallbackDraftKey];
        return copy;
      });
    }
    setPendingSteers([]);
    setDeliveredSteers([]);
    setQueuedMessages([]);
    if (scopeKey) clearQueuedMessages(scopeKey);
    userStoppedRunRef.current = false;
    if (profile === 'workbench-build') {
      workbenchSidebar.setAppPendingAsk(appId, false);
    }
    suggestionReqSeqRef.current += 1;
    setNextStepSuggestion('');
    clearAppNextStepSuggestions(appId, profile);
    clearError();
    try {
      await loadSessionHistory(appId, profile, { reset: true });
    } finally {
      setResetting(false);
    }
  };

  const refreshHistorySessions = async (targetAppId = appId) => {
    if (!targetAppId || !window.motusSeed.workbenchListSessions) {
      setHistorySessions([]);
      return;
    }
    setHistoryLoading(true);
    try {
      const result = await window.motusSeed.workbenchListSessions({
        appId: targetAppId,
        profile: 'workbench-copilot',
        limit: 20,
      });
      if (appIdRef.current !== targetAppId || !isCopilot) return;
      setActiveSessionId(result.active_session_id || '');
      setHistorySessions(result.sessions);
    } catch {
      if (appIdRef.current === targetAppId) setHistorySessions([]);
    } finally {
      if (appIdRef.current === targetAppId) setHistoryLoading(false);
    }
  };

  const handleToggleHistory = () => {
    if (!isCopilot || busy || resetting || !appId) return;
    const next = !historyOpen;
    setHistoryOpen(next);
    if (next) {
      void refreshHistorySessions(appId);
    }
  };

  const handleSelectHistorySession = async (sessionId: string) => {
    if (!isCopilot || busy || resetting || !appId) return;
    setHistoryOpen(false);
    setPendingQuestion(null);
    setPendingCapabilityApproval(null);
    if (isCopilot && appId) {
      const oldSessionKey = `${appId}:${activeSessionId || 'current'}`;
      const fallbackDraftKey = `${appId}:current`;
      setApprovalOverridesBySession((prev) => {
        if (!(oldSessionKey in prev) && !(fallbackDraftKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[oldSessionKey];
        delete copy[fallbackDraftKey];
        return copy;
      });
    }
    setPendingSteers([]);
    setDeliveredSteers([]);
    userStoppedRunRef.current = false;
    suggestionReqSeqRef.current += 1;
    setNextStepSuggestion('');
    clearAppNextStepSuggestions(appId, profile);
    clearError();
    await loadSessionHistory(appId, 'workbench-copilot', { sessionId });
  };

  const handleDeleteHistorySession = async (sessionId: string) => {
    if (!isCopilot || !appId || !window.motusSeed.workbenchDeleteSession) return;
    if (deletingSessionId) return;
    setDeletingSessionId(sessionId);
    try {
      const res = await window.motusSeed.workbenchDeleteSession({
        appId,
        profile: 'workbench-copilot',
        sessionId,
      });
      if (appIdRef.current !== appId) return;
      if (res.deleted) {
        if (sessionId === activeSessionId || res.active_session_id !== activeSessionId) {
          setPendingQuestion(null);
          setPendingCapabilityApproval(null);
          suggestionReqSeqRef.current += 1;
          setNextStepSuggestion('');
          clearError();
          await loadSessionHistory(appId, 'workbench-copilot', { sessionId: res.active_session_id });
        }
        await refreshHistorySessions(appId);
      }
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setDeletingSessionId(null);
    }
  };

  const submitQuestionResponse = async (
    answers: BuiltinAgentQuestionResponseItem[],
    skipped = false,
  ) => {
    if (!pendingQuestion || answeringQuestion) return;
    setAnsweringQuestion(true);
    const targetAppId = appId;
    const targetProfile = profile;
    try {
      const res = await window.motusSeed.workbenchBuildAnswerQuestion({
        runId: pendingQuestion.run_id,
        questionId: pendingQuestion.question_id,
        answers,
        ...(skipped ? { skipped: true } : {}),
        ...(selectedModel ? { model: selectedModel } : {}),
        ...(selectedThinking ? { thinking: selectedThinking } : {}),
        ...(targetProfile === 'workbench-copilot' && approvalModeRef.current
          ? { approvalMode: approvalModeRef.current }
          : {}),
      });
      setPendingQuestion(null);
      if (targetProfile === 'workbench-build') {
        workbenchSidebar.setAppPendingAsk(targetAppId, false);
      }
      if (res?.resumed_run_id) {
        const refreshed = await window.motusSeed
          .workbenchBuildSession({
            appId: targetAppId,
            ...(targetProfile !== 'workbench-build' ? { profile: targetProfile } : {}),
          })
          .catch(() => null);
        if (appIdRef.current === targetAppId && profileRef.current === targetProfile) {
          if (refreshed?.messages) {
            setMessages(sessionMessagesToUIMessages(refreshed.messages));
          }
          const stillRunning = !refreshed || refreshed.run?.status === 'running';
          workbenchSidebar.setAppRunning(targetAppId, stillRunning, targetProfile);
          if (stillRunning) {
            void resumeStream();
          }
        }
      }
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setAnsweringQuestion(false);
    }
  };

  const handleSubmitQuestion = async (answers: BuiltinAgentQuestionResponseItem[]) => {
    await submitQuestionResponse(answers, false);
  };

  const handleSkipQuestion = async () => {
    await submitQuestionResponse([], true);
  };

  const handleRespondCapabilityApproval = async (decision: CapabilityApprovalDecision) => {
    if (!pendingCapabilityApproval || respondingApproval) return;
    setRespondingApproval(true);
    try {
      await window.motusSeed.workbenchBuildRespondCapabilityApproval({
        runId: pendingCapabilityApproval.runId,
        approvalId: pendingCapabilityApproval.approval.id,
        allowed: decision.allowed,
        ...(decision.allowForRun !== undefined ? { allowForRun: decision.allowForRun } : {}),
        ...(decision.feedback !== undefined ? { feedback: decision.feedback } : {}),
      });
      setPendingCapabilityApproval(null);
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setRespondingApproval(false);
    }
  };

  const closeAnnotationsPreview = useCallback(() => {
    if (annotationsCloseTimerRef.current !== null) {
      window.clearTimeout(annotationsCloseTimerRef.current);
      annotationsCloseTimerRef.current = null;
    }
    setAnnotationsHovered(false);
    setAnnotationsPinned(false);
  }, []);

  useEffect(() => {
    if (canvasSelections.length === 0 || !open) {
      closeAnnotationsPreview();
    }
  }, [canvasSelections.length, closeAnnotationsPreview, open]);

  useEffect(() => {
    return () => {
      if (annotationsCloseTimerRef.current !== null) {
        window.clearTimeout(annotationsCloseTimerRef.current);
      }
    };
  }, []);

  const openAnnotationsPreview = () => {
    if (annotationsCloseTimerRef.current !== null) {
      window.clearTimeout(annotationsCloseTimerRef.current);
      annotationsCloseTimerRef.current = null;
    }
    setAnnotationsHovered(true);
  };

  const scheduleCloseAnnotationsPreview = () => {
    if (annotationsCloseTimerRef.current !== null) {
      window.clearTimeout(annotationsCloseTimerRef.current);
    }
    annotationsCloseTimerRef.current = window.setTimeout(() => {
      annotationsCloseTimerRef.current = null;
      setAnnotationsHovered(false);
    }, 140);
  };

  const toggleAnnotationsPreview = () => {
    if (annotationsCloseTimerRef.current !== null) {
      window.clearTimeout(annotationsCloseTimerRef.current);
      annotationsCloseTimerRef.current = null;
    }
    setAnnotationsPinned((prev) => {
      const next = !prev;
      if (!next) setAnnotationsHovered(false);
      return next;
    });
  };

  const hasCommentedSelections = canvasSelections.some((item) => Boolean(item.comment?.trim()));
  const hasSendableSelections = isCopilot ? canvasSelections.length > 0 : hasCommentedSelections;

  const buildOutgoingItem = (text: string): WorkbenchQueuedMessage | null => {
    const parsed = !isCopilot ? parseWorkbenchSlashCommand(text) : { cleanText: text };
    if (
      !isCopilot &&
      parsed.modeOverride &&
      !parsed.cleanText.trim() &&
      attachments.length === 0 &&
      selectedDatasets.length === 0 &&
      selectedWorkbenches.length === 0 &&
      selectedResources.length === 0 &&
      !hasSendableSelections
    ) {
      handleSelectBuildMode(parsed.modeOverride);
      setInput('');
      return null;
    }
    const effectiveBuildMode = !isCopilot ? (parsed.modeOverride ?? buildMode) : undefined;
    const trimmed = parsed.cleanText.trim();
    if (
      (!trimmed &&
        attachments.length === 0 &&
        selectedDatasets.length === 0 &&
        selectedWorkbenches.length === 0 &&
        selectedResources.length === 0 &&
        !hasSendableSelections) ||
      !appId
    ) {
      return null;
    }
    if (imageBlockedByModel) {
      toast.warning(
        t('workbench.hero.imageUnsupportedWarning', {
          model: activeModel?.name || activeModel?.id || t('workbench.builder.defaultModel'),
        }),
      );
      return null;
    }
    const rawPrompt =
      trimmed ||
      (selectedWorkbenches.length > 0
        ? isCopilot
          ? t('workbench.assistant.defaultPromptWorkbenchCopilot', '请结合我引用的工作台数据和能力分析并协助处理。')
          : t('workbench.assistant.defaultPromptWorkbenchBuilder', '请参考并融合我引用的工作台来更新当前工作台。')
        : selectedDatasets.length > 0
          ? isCopilot
            ? t('workbench.assistant.defaultPromptDatasetCopilot', '请结合我引用的企业数据集分析关键指标并回答。')
            : t('workbench.assistant.defaultPromptDatasetBuilder', '请结合我引用的真实企业数据集来更新当前工作台。')
          : selectedResources.length > 0
            ? isCopilot
              ? t('workbench.assistant.defaultPromptResourceCopilot', '请结合我引用的外部资料内容分析并回答。')
              : t('workbench.assistant.defaultPromptResourceBuilder', '请参考我引用的外部资料内容来更新当前工作台。')
            : attachments.length > 0
              ? isCopilot
                ? t('workbench.assistant.defaultPromptAttachmentCopilot', '请读取我上传的文件内容，并在当前工作台中按需协助查数或填报。')
                : t('workbench.assistant.defaultPromptAttachmentBuilder', '请参考我上传的附件来调整当前工作台。')
              : isCopilot && canvasSelections.length > 0 && !hasCommentedSelections
                ? t('workbench.assistant.defaultPromptReferenceCopilot', '请结合我引用的内容分析关键信息并给出建议。')
                : '');
    const encoded = encodePromptWithCanvasSelections(
      rawPrompt,
      canvasSelections,
      isCopilot ? 'copilot' : 'builder',
    );
    const outgoingAttachments: WorkbenchBuildAttachment[] = [
      ...attachments.map((item) => item.attachment),
      ...selectedDatasets.map(datasetItemToAttachment),
      ...selectedWorkbenches.map(workbenchCandidateToAttachment),
      ...selectedResources.map(resourceItemToAttachment),
    ];
    const previewText =
      trimmed ||
      selectedWorkbenches[0]?.name ||
      selectedDatasets[0]?.displayName ||
      selectedResources[0]?.label ||
      attachments[0]?.attachment.name ||
      canvasSelections[0]?.label ||
      rawPrompt;

    const captured: WorkbenchQueuedMessage = {
      id: `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      rawText: text,
      encodedText: encoded,
      previewText,
      ...(effectiveBuildMode && effectiveBuildMode !== 'direct' ? { buildMode: effectiveBuildMode } : {}),
      attachments: outgoingAttachments,
      draftAttachments: [...attachments],
      selectedDatasets: [...selectedDatasets],
      canvasSelections: [...canvasSelections],
      createdAt: Date.now(),
    };

    onSubmitWithSelections?.([...canvasSelections]);
    suggestionReqSeqRef.current += 1;
    setNextStepSuggestion('');
    if (scopeKey) clearComposerDraft(scopeKey);
    setInput('');
    setAttachments([]);
    setMentionOpen(false);
    setMentionMatch(null);
    clearError();
    return captured;
  };

  const dispatchOutgoingItem = useCallback(
    (item: WorkbenchQueuedMessage) => {
      userStoppedRunRef.current = false;
      const fileParts = attachmentsToFileUIParts(item.attachments);
      const hasBody = Boolean(item.attachments.length > 0 || (item.buildMode && item.buildMode !== 'direct'));
      void sendMessage(
        { text: item.encodedText, metadata: { createdAt: Date.now() }, ...(fileParts.length ? { files: fileParts } : {}) },
        hasBody
          ? {
              body: {
                ...(item.attachments.length > 0 ? { attachments: item.attachments } : {}),
                ...(item.buildMode && item.buildMode !== 'direct' ? { buildMode: item.buildMode } : {}),
              },
            }
          : undefined,
      );
    },
    [sendMessage],
  );

  const steerOutgoingItem = useCallback(
    async (item: WorkbenchQueuedMessage, restoreToQueueOnFailure = false) => {
      const targetAppId = appIdRef.current;
      const targetProfile = profileRef.current;
      const activeRunId = targetAppId ? transport.getActiveRunId(targetAppId, targetProfile) : undefined;
      const steerFn = window.motusSeed?.workbenchBuildSteer;
      if (!activeRunId || typeof steerFn !== 'function') {
        dispatchOutgoingItem(item);
        return;
      }
      setSteeringSubmitting(true);
      setPendingSteers((prev) => (prev.includes(item.previewText) ? prev : [...prev, item.previewText]));
      try {
        await steerFn({
          runId: activeRunId,
          text: item.encodedText,
          ...(item.attachments.length > 0 ? { attachments: item.attachments } : {}),
        });
      } catch (err) {
        setPendingSteers((prev) => {
          const idx = prev.indexOf(item.previewText);
          if (idx < 0) return prev;
          const next = [...prev];
          next.splice(idx, 1);
          return next;
        });
        const errCode = err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
        const errMsg = err instanceof Error ? err.message : String(err);
        if (errCode === 'agent_run_not_running' || errCode === 'agent_run_not_found' || /not active|not running/i.test(errMsg)) {
          dispatchOutgoingItem(item);
          return;
        }
        toast.error(userFacingErrorMessage(err));
        if (restoreToQueueOnFailure) {
          setQueuedMessages((prev) => [item, ...prev]);
        }
      } finally {
        setSteeringSubmitting(false);
      }
    },
    [dispatchOutgoingItem, transport],
  );

  const handleSubmitText = (text: string) => {
    if (busy) return;
    const item = buildOutgoingItem(text);
    if (!item) return;
    dispatchOutgoingItem(item);
  };

  const handleQueueCurrentInput = () => {
    const item = buildOutgoingItem(input);
    if (!item) return;
    setQueuedMessages((prev) => [...prev, item]);
  };

  const handleSteerCurrentInput = () => {
    if (steeringSubmitting) return;
    const item = buildOutgoingItem(input);
    if (!item) return;
    if (!busy) {
      dispatchOutgoingItem(item);
      return;
    }
    void steerOutgoingItem(item, true);
  };

  const handleEditQueuedItem = (id: string) => {
    const target = queuedMessages.find((item) => item.id === id);
    if (!target) return;
    if (!busy && queuedMessages.length > 1) {
      userStoppedRunRef.current = true;
    }
    setQueuedMessages((prev) => prev.filter((item) => item.id !== id));
    setInput(target.rawText);
    if (target.draftAttachments.length > 0) {
      setAttachments(target.draftAttachments);
    }
    if (target.selectedDatasets.length > 0) {
      setKnownDatasetsById((prev) => {
        const next = { ...prev };
        for (const ds of target.selectedDatasets) {
          next[ds.datasetId] = ds;
        }
        return next;
      });
    }
    requestAnimationFrame(() => {
      editorRef.current?.focus('end');
    });
  };

  const handleRemoveQueuedItem = (id: string) => {
    setQueuedMessages((prev) => prev.filter((item) => item.id !== id));
  };

  const handleSteerQueuedItem = (id: string) => {
    if (steeringSubmitting) return;
    const target = queuedMessages.find((item) => item.id === id);
    if (!target) return;
    setQueuedMessages((prev) => prev.filter((item) => item.id !== id));
    if (!busy) {
      dispatchOutgoingItem(target);
      return;
    }
    void steerOutgoingItem(target, true);
  };

  const handleSendQueuedItemNow = (id: string) => {
    if (busy) return;
    const target = queuedMessages.find((item) => item.id === id);
    if (!target) return;
    setQueuedMessages((prev) => prev.filter((item) => item.id !== id));
    dispatchOutgoingItem(target);
  };

  useEffect(() => {
    const prevBusy = wasBusyRef.current;
    wasBusyRef.current = busy;
    if (!prevBusy || busy) return;

    const hadDeliveredSteers = deliveredSteersCountRef.current > 0;
    setPendingSteers([]);
    setDeliveredSteers([]);

    if (hadDeliveredSteers && appId && !userStoppedRunRef.current && !scaffolding) {
      reconcilingSteersRef.current = true;
      setReconcilingSteers(true);
      const targetAppId = appId;
      const targetProfile = profile;
      void loadSessionHistory(targetAppId, targetProfile).finally(() => {
        if (appIdRef.current === targetAppId && profileRef.current === targetProfile) {
          reconcilingSteersRef.current = false;
          setReconcilingSteers(false);
        }
      });
    }
  }, [appId, busy, loadSessionHistory, profile, scaffolding]);

  useEffect(() => {
    if (
      busy ||
      scaffolding ||
      reconcilingSteers ||
      reconcilingSteersRef.current ||
      Boolean(pendingQuestion || pendingCapabilityApproval) ||
      Boolean(error) ||
      userStoppedRunRef.current ||
      !appId ||
      queuedMessages.length === 0
    ) {
      return;
    }
    const [nextItem, ...rest] = queuedMessages;
    if (!nextItem) return;
    setQueuedMessages(rest);
    dispatchOutgoingItem(nextItem);
  }, [
    appId,
    busy,
    dispatchOutgoingItem,
    error,
    pendingCapabilityApproval,
    pendingQuestion,
    queuedMessages,
    reconcilingSteers,
    scaffolding,
  ]);

  const handleStopRun = () => {
    userStoppedRunRef.current = true;
    const currentPending = pendingQuestion;
    setPendingQuestion(null);
    setPendingCapabilityApproval(null);
    if (appId && profile === 'workbench-build') {
      workbenchSidebar.setAppPendingAsk(appId, false);
    }
    if (currentPending?.run_id.startsWith('resumed:')) {
      const targetAppId = appId;
      const targetProfile = profile;
      void window.motusSeed
        .workbenchBuildCancel(currentPending.run_id)
        .then(() => {
          if (appIdRef.current === targetAppId && profileRef.current === targetProfile) {
            return loadSessionHistory(targetAppId, targetProfile);
          }
        })
        .catch(() => undefined);
      return;
    }
    if (appId) void transport.cancelActiveRun(appId, profile);
    void stop();
  };

  const canSendCurrentDraft =
    Boolean(
      input.trim() ||
        attachments.length > 0 ||
        selectedDatasets.length > 0 ||
        selectedWorkbenches.length > 0 ||
        selectedResources.length > 0 ||
        hasSendableSelections,
    ) &&
    Boolean(appId) &&
    !imageBlockedByModel;

  const handleFormSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) {
      if (canSendCurrentDraft) {
        handleQueueCurrentInput();
        return;
      }
      handleStopRun();
      return;
    }
    handleSubmitText(input);
  };

  const lastConversationPair = useMemo(() => extractLastConversationPair(messages), [messages]);
  const lastTurnKey = lastConversationPair?.turnKey ?? '';
  lastTurnKeyRef.current = lastTurnKey;

  useEffect(() => {
    const reqSeq = ++suggestionReqSeqRef.current;
    if (!open || !appId || busy || scaffolding || Boolean(pendingQuestion || pendingCapabilityApproval) || !lastConversationPair) {
      setNextStepSuggestion('');
      return;
    }
    const cacheKey = buildNextStepCacheKey(appId, profile, lastConversationPair.turnKey);
    const cached = getCachedNextStepSuggestion(cacheKey);
    if (cached !== undefined) {
      setNextStepSuggestion(cached ?? '');
      return;
    }
    const runAI = window.motusSeed?.workbenchRunAI;
    if (typeof runAI !== 'function') {
      setNextStepSuggestion('');
      return;
    }

    setNextStepSuggestion('');
    const targetAppId = appId;
    const targetProfile = profile;
    const pair = lastConversationPair;
    const timer = window.setTimeout(() => {
      void runAI(
        buildNextStepSuggestionRequest({
          profile: targetProfile,
          appName: appNameRef.current,
          pair,
          model: modelRef.current || undefined,
        }),
      )
        .then((res) => {
          const raw =
            res?.object && typeof res.object === 'object' && 'suggestion' in res.object
              ? (res.object as { suggestion?: unknown }).suggestion
              : '';
          const cleaned = sanitizeNextStepSuggestion(raw);
          setCachedNextStepSuggestion(cacheKey, cleaned || null);
          if (
            suggestionReqSeqRef.current === reqSeq &&
            appIdRef.current === targetAppId &&
            profileRef.current === targetProfile &&
            lastTurnKeyRef.current === pair.turnKey
          ) {
            setNextStepSuggestion(cleaned);
          }
        })
        .catch(() => {
          if (
            suggestionReqSeqRef.current === reqSeq &&
            appIdRef.current === targetAppId &&
            profileRef.current === targetProfile &&
            lastTurnKeyRef.current === pair.turnKey
          ) {
            setNextStepSuggestion('');
          }
        });
    }, 350);

    return () => {
      window.clearTimeout(timer);
    };
  }, [appId, busy, lastConversationPair, open, pendingCapabilityApproval, pendingQuestion, profile, scaffolding]);

  const activeGhostSuggestion =
    nextStepSuggestion &&
    !input &&
    !busy &&
    !pendingQuestion &&
    !pendingCapabilityApproval &&
    !mentionOpen &&
    canvasSelections.length === 0
      ? nextStepSuggestion
      : '';

  const stickKey = `${messages.length}:${messages.at(-1)?.parts.length ?? 0}:${
    messages
      .at(-1)
      ?.parts.map((p) => (p.type === 'text' || p.type === 'reasoning' ? p.text.length : p.type))
      .join(',') ?? ''
  }`;

  const liveStepLabel = pendingQuestion
    ? ''
    : aiActivity?.label?.trim() ||
      (busy
        ? isCopilot
          ? t('workbench.assistant.copilotWorking', '业务助手正在处理…')
          : t('workbench.canvas.cursorThinking')
        : '');
  const showFloatingLiveStep = !isCopilot && !pendingQuestion && busy && Boolean(liveStepLabel);

  const hasText = input.trim().length > 0;
  const placeholder = isCopilot
    ? canvasSelections.length === 1
      ? t('workbench.canvas.copilotPlaceholderSelected', {
          label: canvasSelections[0]!.label,
          defaultValue: `针对「${canvasSelections[0]!.label}」提问…`,
        })
      : canvasSelections.length > 1
        ? t('workbench.canvas.copilotPlaceholderMultiSelected', {
            count: canvasSelections.length,
            defaultValue: `针对已引用的 ${canvasSelections.length} 项内容提问…`,
          })
        : copilotConfig?.placeholder || t('workbench.canvas.copilotPlaceholder')
    : canvasSelections.length === 1
      ? t('workbench.canvas.placeholderSelected', { label: canvasSelections[0]!.label })
      : canvasSelections.length > 1
        ? t('workbench.canvas.placeholderMultiSelected', { count: canvasSelections.length })
        : t('workbench.canvas.pillPlaceholder');

  const attachFilesLabel = t('workbench.hero.attachFiles');

  const hiddenFileInput = (
    <input
      ref={fileInputRef}
      type="file"
      multiple
      onChange={(event) => {
        if (event.target.files?.length) void appendFiles(event.target.files);
        event.target.value = '';
      }}
      className="hidden"
      aria-hidden="true"
    />
  );

  const effectiveCopilotHeaderWidth =
    copilotHeaderWidth && copilotHeaderWidth > 0
      ? copilotHeaderWidth
      : isDockedCopilot
        ? 360
        : copilotCardSize.width;
  const hasCustomCopilotIdentity = Boolean(copilotConfig?.name?.trim() || copilotConfig?.badge?.trim());
  const copilotModelIconOnly =
    isCopilot &&
    effectiveCopilotHeaderWidth < (hasCustomCopilotIdentity ? 480 : COPILOT_HEADER_ICON_ONLY_THRESHOLD);

  const headerModelAndReset = (
    <>
      {visibleModels.length > 0 ? (
        <ModelPicker
          models={builderPickerModels}
          value={activeModel?.id ?? ''}
          onChange={handleSelectModel}
          disabled={busy}
          searchable={visibleModels.length >= 6}
          size="sm"
          iconOnly={copilotModelIconOnly}
          surfaceVariant={isDockedCopilot ? 'solid' : 'glass'}
          appearance={resolvedTheme === 'dark' ? 'dark' : 'light'}
          thinkingValue={selectedThinking}
          onThinkingChange={handleSelectThinking}
          thinkingLabels={thinkingLabels}
          ariaLabelPrefix={t('workbench.builder.defaultModel')}
          className={copilotModelIconOnly ? 'shrink-0' : 'min-w-0 shrink'}
          triggerClassName={
            copilotModelIconOnly
              ? isDockedCopilot
                ? 'h-7 w-7 justify-center gap-0 p-0 text-muted-foreground hover:bg-muted hover:text-foreground'
                : 'h-7 w-7 justify-center gap-0 p-0 text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
              : isDockedCopilot
                ? 'h-7 max-w-[144px] min-w-0 gap-1.5 px-2 text-[12px] text-muted-foreground hover:bg-muted/80 hover:text-foreground'
                : 'h-7 max-w-[144px] min-w-0 gap-1.5 px-2 text-[12px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
          }
        />
      ) : modelCatalogState.status === 'loading' || modelCatalogState.status === 'idle' || retryingModels ? (
        <span
          data-testid="assistant-model-status-loading"
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-border/70 bg-background/70 px-2 text-[11.5px] text-muted-foreground"
        >
          <Loader2 size={12} className="shrink-0 animate-spin" aria-hidden="true" />
          <span className="truncate">{t('workbench.assistant.modelsLoading', '加载模型…')}</span>
        </span>
      ) : modelCatalogState.status === 'unauthenticated' ? (
        <button
          type="button"
          data-testid="assistant-model-status-unauthenticated"
          onClick={() => {
            const pluginId = modelCatalogState.provider_plugin_id;
            void window.motusSeed?.requestNavigation?.({
              destination: 'plugins',
              ...(pluginId ? { pluginId } : {}),
            });
          }}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 text-[11.5px] text-amber-700 transition-colors hover:bg-amber-500/15 dark:text-amber-300"
        >
          <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{t('workbench.assistant.modelsConnectGateway', '连接数据网关')}</span>
        </button>
      ) : modelCatalogState.status === 'error' || modelCatalogState.status === 'degraded' ? (
        <button
          type="button"
          data-testid="assistant-model-status-error"
          onClick={() => syncAgentSettings(false, true)}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 text-[11.5px] text-amber-700 transition-colors hover:bg-amber-500/15 dark:text-amber-300"
        >
          <RotateCcw size={12} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{t('workbench.assistant.modelsRetry', '模型加载失败 · 重试')}</span>
        </button>
      ) : (
        <button
          type="button"
          data-testid="assistant-model-status-empty"
          onClick={() => {
            void window.motusSeed?.requestNavigation?.({ destination: 'agent-settings' });
          }}
          className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-border/75 bg-background/70 px-2 text-[11.5px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <AlertTriangle size={12} className="shrink-0" aria-hidden="true" />
          <span className="truncate">{t('workbench.assistant.modelsEmpty', '暂无可用模型')}</span>
        </button>
      )}
      {isCopilot && (
        <div ref={historyPopoverRef} className="relative shrink-0">
          <Tooltip content={historyOpen ? undefined : t('workbench.copilot.history')} side="bottom">
            <button
              type="button"
              onClick={handleToggleHistory}
              disabled={busy || resetting}
              aria-label={t('workbench.copilot.history')}
              aria-expanded={historyOpen}
              className={`grid h-7 w-7 cursor-pointer place-items-center rounded-full transition-colors disabled:opacity-40 ${
                historyOpen
                  ? 'bg-muted text-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <History size={13} />
            </button>
          </Tooltip>
          {historyOpen && (
            <div
              role="dialog"
              aria-label={t('workbench.copilot.history')}
              style={
                isDockedCopilot
                  ? undefined
                  : getLiquidGlassFloatingStyle(resolvedTheme === 'dark' ? 'dark' : 'light', 'panel')
              }
              className={
                isDockedCopilot
                  ? 'absolute top-[calc(100%+6px)] right-0 z-40 w-[272px] max-w-[calc(100vw-3rem)] overflow-hidden rounded-xl border border-border/90 bg-popover/98 p-1 shadow-[var(--overlay-shadow)] backdrop-blur-xl'
                  : 'absolute top-[calc(100%+6px)] right-0 z-40 w-[272px] max-w-[calc(100vw-3rem)] overflow-hidden rounded-[18px] p-1'
              }
            >
              <div className="px-2.5 py-1.5 text-[11px] font-medium text-muted-foreground">
                {t('workbench.copilot.history')}
              </div>
              <div className="max-h-[260px] overflow-y-auto overflow-x-hidden overscroll-contain">
                {historyLoading ? (
                  <div className="flex items-center justify-center gap-1.5 py-6 text-[12px] text-muted-foreground">
                    <Loader2 size={13} className="animate-spin" />
                    <span>{t('workbench.copilot.historyLoading')}</span>
                  </div>
                ) : historySessions.length === 0 ? (
                  <div className="py-6 text-center text-[12px] text-muted-foreground">
                    {t('workbench.copilot.historyEmpty')}
                  </div>
                ) : (
                  <div className="flex min-w-0 flex-col gap-0.5">
                    {historySessions.map((item) => {
                      const isActive = item.is_active || item.session_id === activeSessionId;
                      return (
                        <div
                          key={item.session_id}
                          className={`group flex min-w-0 items-center gap-1 rounded-lg pr-1 transition-colors ${
                            isActive ? 'bg-accent/70 text-foreground' : 'text-foreground/90 hover:bg-muted/70'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void handleSelectHistorySession(item.session_id)}
                            className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-left"
                          >
                            <span className="mt-0.5 grid h-3.5 w-3.5 shrink-0 place-items-center text-foreground">
                              {isActive && <Check size={12} strokeWidth={2.2} />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <OverflowFadeLabel
                                text={item.title || t('workbench.copilot.untitledSession')}
                                className="text-[12.5px] font-medium leading-4"
                              />
                              <span className="mt-0.5 flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap text-[11px] leading-4 text-muted-foreground">
                                <span>{timeAgo(item.updated_at, locale)}</span>
                                <span>·</span>
                                <span>{t('workbench.copilot.messageCount', { count: item.message_count })}</span>
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={item.is_running || deletingSessionId === item.session_id}
                            onClick={(event) => {
                              event.stopPropagation();
                              void handleDeleteHistorySession(item.session_id);
                            }}
                            aria-label={t('workbench.copilot.deleteSession')}
                            title={t('workbench.copilot.deleteSession')}
                            className="grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground/75 opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100 hover:bg-muted hover:text-destructive disabled:pointer-events-none disabled:opacity-30"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
      <Tooltip content={t('workbench.builder.reset')} side="bottom">
        <button
          type="button"
          onClick={() => void handleReset()}
          disabled={busy || resetting}
          aria-label={t('workbench.builder.reset')}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
        >
          <RotateCcw size={13} />
        </button>
      </Tooltip>
    </>
  );

  const activeLocale = i18n.resolvedLanguage || i18n.language || 'zh-CN';
  const copyMessageLabel = t('workbench.assistant.copyMessage', '复制消息');
  const copiedMessageLabel = t('workbench.assistant.copiedMessage', '已复制');
  let lastAssistantIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'assistant') {
      lastAssistantIndex = i;
      break;
    }
  }

  const renderConversationBody = (floatingFooter?: ReactNode) => (
            <Conversation
              resetKey={`${appId}:${profile}:${activeSessionId || 'current'}`}
              stickKey={stickKey}
            >
              <ConversationContent
                className={cn(
                  isCenteredBuild && 'px-4 pt-6 pb-4 [scrollbar-gutter:stable_both-edges]',
                  showFloatingLiveStep && 'pb-11',
                )}
              >
                <div
                  className={
                    isCenteredBuild
                      ? 'mx-auto flex w-full max-w-[clamp(560px,62cqi,740px)] flex-col gap-3.5 px-2'
                      : 'contents'
                  }
                >
                  {isCopilot &&
                    copilotConfig?.starterPrompts &&
                    copilotConfig.starterPrompts.length > 0 &&
                    messages.length === 0 &&
                    !busy &&
                    !pendingQuestion && (
                      <div
                        data-slot="workbench-copilot-starters"
                        className="flex flex-col gap-2 py-1"
                      >
                        <div className="text-[11.5px] font-medium text-muted-foreground">
                          {t('workbench.assistant.starterPromptsLabel', '常用指令')}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {copilotConfig.starterPrompts.map((starter, idx) => (
                            <button
                              key={`${starter.label}-${idx}`}
                              type="button"
                              onClick={() => handleSubmitText(starter.prompt)}
                              title={starter.prompt}
                              className="inline-flex max-w-full cursor-pointer items-center rounded-lg border border-black/[0.08] bg-black/[0.03] px-2.5 py-1.5 text-left text-[11.5px] font-medium text-foreground transition-colors hover:bg-black/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 dark:border-white/[0.12] dark:bg-white/[0.06] dark:hover:bg-white/[0.12]"
                            >
                              <span className="truncate">{starter.label}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                  {messages.map((message, messageIndex) => {
                    const isLast = messageIndex === messages.length - 1;
                    const isStreamingThisMessage = busy && isLast && message.role === 'assistant';
                    const role = message.role === 'user' ? 'user' : 'assistant';

                    if (role === 'user') {
                      const rawText = message.parts
                        .map((p) => (p.type === 'text' ? p.text : ''))
                        .join('')
                        .trim();
                      const imageParts = message.parts.filter(
                        (p) => p.type === 'file' && typeof p.mediaType === 'string' && p.mediaType.startsWith('image/') && p.url,
                      );
                      if (!rawText && imageParts.length === 0) return null;
                      const parsed = parsePromptCanvasSelection(rawText);
                      const cleanedAttachments = parsePromptAttachmentsDisplay(parsed.text);
                      return (
                        <Message key={message.id} from="user">
                          {parsed.selectionItems && parsed.selectionItems.length > 0 && (
                            <div className="flex max-w-[90%] flex-wrap justify-end gap-1">
                              {parsed.selectionItems.map((item) => {
                                const isEntity = item.mode === 'entity';
                                const displayLabel =
                                  isEntity && item.kind ? `${item.kind} · ${item.label}` : item.label;
                                const detailText = item.comment || item.summary || '';
                                const showIndexPrefix = !isEntity || parsed.selectionItems!.length > 1;
                                return (
                                  <span
                                    key={`${message.id}-sel-${item.index}`}
                                    data-slot={isEntity ? 'workbench-bubble-entity-ref' : 'workbench-bubble-canvas-ref'}
                                    title={detailText ? `${displayLabel}：${detailText}` : displayLabel}
                                    className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#007aff]/25 bg-[#007aff]/10 px-2 py-0.5 text-[10.5px] font-medium text-[#007aff] dark:text-[#0a84ff]"
                                  >
                                    {isEntity ? (
                                      <Sparkles size={10} className="shrink-0" />
                                    ) : (
                                      <Crosshair size={10} className="shrink-0" />
                                    )}
                                    <span className="truncate">
                                      {showIndexPrefix ? `#${item.index} ` : ''}
                                      {displayLabel}
                                      {item.comment ? `：${item.comment}` : ''}
                                    </span>
                                  </span>
                                );
                              })}
                            </div>
                          )}
                          {imageParts.length > 0 && (
                            <div className="flex max-w-[86%] flex-wrap justify-end gap-1.5">
                              {imageParts.map((part, idx) =>
                                part.type === 'file' ? (
                                  <img
                                    key={`${message.id}-img-${idx}`}
                                    src={part.url}
                                    alt={part.filename || 'reference'}
                                    className="h-14 w-14 rounded-lg border border-border/70 object-cover shadow-xs"
                                  />
                                ) : null,
                              )}
                            </div>
                          )}
                          {cleanedAttachments.attachedFileNames.length > 0 && imageParts.length === 0 && (
                            <div className="flex max-w-[86%] flex-wrap justify-end gap-1">
                              {cleanedAttachments.attachedFileNames.map((name, idx) => (
                                <span
                                  key={`${message.id}-att-${idx}`}
                                  className="inline-flex items-center gap-1 rounded-full border border-border bg-muted/70 px-2 py-0.5 text-[10.5px] text-muted-foreground"
                                >
                                  <FileText size={10} className="shrink-0" />
                                  <span className="max-w-[140px] truncate">{name}</span>
                                </span>
                              ))}
                            </div>
                          )}
                          {cleanedAttachments.text && (
                            <MessageContent from="user">
                              {parseInlineDatasetTokens(cleanedAttachments.text).map((seg, idx) =>
                                seg.type === 'entity' ? (
                                  <InlineDatasetBadge
                                    key={`${message.id}-ds-${idx}`}
                                    kind={seg.entity.kind}
                                    id={seg.entity.id}
                                    label={seg.entity.label}
                                    title={getEntityTooltip(seg.entity.kind, seg.entity.id)}
                                  />
                                ) : (
                                  <Fragment key={`${message.id}-txt-${idx}`}>{seg.text}</Fragment>
                                ),
                              )}
                            </MessageContent>
                          )}
                          <MessageToolbar
                            from="user"
                            timestamp={message.metadata?.createdAt}
                            copyText={formatInlineDatasetPlainText(cleanedAttachments.text || rawText)}
                            copyHtml={formatInlineDatasetHtml(cleanedAttachments.text || rawText)}
                            copyLabel={copyMessageLabel}
                            copiedLabel={copiedMessageLabel}
                            locale={activeLocale}
                          />
                        </Message>
                      );
                    }

                    type InteractionCard =
                      | { kind: 'question'; id: string; part: DynamicToolUIPart }
                      | { kind: 'plan'; id: string; part: DynamicToolUIPart };
                    type ArtifactCard =
                      | { kind: 'export-file'; id: string; data: ExportedFileCardData }
                      | { kind: 'action-presentation'; id: string; data: ExtractedActionPresentation };
                    type FinalTextSegment = { id: string; text: string; streaming: boolean };

                    let lastProcessPartIndex = -1;
                    message.parts.forEach((part, partIndex) => {
                      if (part.type === 'reasoning' || part.type === 'dynamic-tool') {
                        lastProcessPartIndex = partIndex;
                      }
                    });

                    const interactionCards: InteractionCard[] = [];
                    const chainSteps: ChainOfThoughtStep[] = [];
                    const artifactCards: ArtifactCard[] = [];
                    const finalTextParts: FinalTextSegment[] = [];
                    let initialPlanSteps: string[] | undefined;

                    message.parts.forEach((part, partIndex) => {
                      const isLastPart = partIndex === message.parts.length - 1;
                      if (part.type === 'dynamic-tool' && part.toolName === 'present_plan') {
                        if (part.state !== 'input-streaming' && part.state !== 'input-available') {
                          interactionCards.push({
                            kind: 'plan',
                            id: part.toolCallId || `plan-${partIndex}`,
                            part,
                          });
                          if (part.state === 'output-available') {
                            const planInput = part.input as { steps?: unknown } | undefined;
                            const planOutput = part.output as { status?: unknown; approved?: unknown } | undefined;
                            if (
                              (planOutput?.status === 'approved' || planOutput?.approved === true) &&
                              Array.isArray(planInput?.steps)
                            ) {
                              const filtered = planInput.steps.filter(
                                (item): item is string => typeof item === 'string' && item.trim().length > 0,
                              );
                              if (filtered.length > 0) initialPlanSteps = filtered;
                            }
                          }
                        }
                      } else if (part.type === 'dynamic-tool' && part.toolName === 'ask_user') {
                        if (part.state !== 'input-streaming' && part.state !== 'input-available') {
                          interactionCards.push({
                            kind: 'question',
                            id: part.toolCallId || `q-${partIndex}`,
                            part,
                          });
                        }
                      } else if (part.type === 'reasoning' || part.type === 'dynamic-tool') {
                        chainSteps.push(
                          part.type === 'reasoning'
                            ? {
                                kind: 'reasoning',
                                id: `r-${partIndex}`,
                                text: part.text,
                                streaming: part.state === 'streaming' || (isStreamingThisMessage && isLastPart),
                              }
                            : {
                                kind: 'tool',
                                id: part.toolCallId || `t-${partIndex}`,
                                part,
                              },
                        );
                        if (part.type === 'dynamic-tool') {
                          const exported = extractExportedFileResult(part);
                          if (exported) {
                            artifactCards.push({
                              kind: 'export-file',
                              id: `export-${part.toolCallId || partIndex}`,
                              data: exported,
                            });
                          }
                          const presentation = extractActionPresentation(part);
                          if (presentation) {
                            artifactCards.push({
                              kind: 'action-presentation',
                              id: `action-pres-${part.toolCallId || partIndex}`,
                              data: presentation,
                            });
                          }
                        }
                      } else if (part.type === 'text' && part.text.trim()) {
                        if (partIndex < lastProcessPartIndex) {
                          chainSteps.push({
                            kind: 'note',
                            id: `note-${partIndex}`,
                            text: part.text.trim(),
                          });
                        } else {
                          finalTextParts.push({
                            id: `text-${partIndex}`,
                            text: part.text,
                            streaming: isStreamingThisMessage && isLastPart,
                          });
                        }
                      }
                    });

                    const hasChainContent = chainSteps.length > 0;
                    if (!interactionCards.length && !hasChainContent && !artifactCards.length && !finalTextParts.length) {
                      return null;
                    }

                    const chainStreaming = isStreamingThisMessage && finalTextParts.length === 0;
                    const assistantCopyText = (
                      finalTextParts.length > 0
                        ? finalTextParts.map((seg) => seg.text.trim())
                        : message.parts.map((part) => (part.type === 'text' ? part.text.trim() : ''))
                    )
                      .filter(Boolean)
                      .join('\n\n');
                    const isLatestAssistant = messageIndex === lastAssistantIndex;

                    return (
                      <Message key={message.id} from="assistant">
                        <MessageContent from="assistant">
                          {interactionCards.map((card) =>
                            card.kind === 'question' ? (
                              <WorkbenchAnsweredQuestionSummary key={card.id} part={card.part} />
                            ) : (
                              <WorkbenchAnsweredPlanSummary key={card.id} part={card.part} />
                            ),
                          )}
                          {hasChainContent && (
                            <ChainOfThought
                              steps={chainSteps}
                              isStreaming={chainStreaming}
                              isPaused={isStreamingThisMessage && Boolean(pendingQuestion || pendingCapabilityApproval)}
                              startedAt={message.metadata?.startedAt}
                              durationMs={message.metadata?.durationMs}
                              pausedMs={message.metadata?.pausedMs}
                              pausedAt={message.metadata?.pausedAt}
                              datasetDisplayNames={datasetDisplayNames}
                              initialPlanSteps={initialPlanSteps}
                            />
                          )}
                          {artifactCards.map((card) =>
                            card.kind === 'export-file' ? (
                              <WorkbenchExportFileCard key={card.id} data={card.data} />
                            ) : (
                              <WorkbenchActionPresentationCard key={card.id} data={card.data} appId={appId} />
                            ),
                          )}
                          {finalTextParts.map((seg) => (
                            <MessageResponse key={seg.id} streaming={seg.streaming} loadToolImage={loadToolImage}>
                              {seg.text}
                            </MessageResponse>
                          ))}
                        </MessageContent>
                        {!isStreamingThisMessage && (
                          <MessageToolbar
                            from="assistant"
                            timestamp={message.metadata?.completedAt ?? message.metadata?.startedAt}
                            copyText={assistantCopyText}
                            alwaysVisible={isLatestAssistant}
                            copyLabel={copyMessageLabel}
                            copiedLabel={copiedMessageLabel}
                            locale={activeLocale}
                          />
                        )}
                      </Message>
                    );
                  })}

                {pendingQuestion?.kind === 'plan' && (
                  <WorkbenchPlanDocument
                    question={pendingQuestion}
                    compact={!isCenteredBuild}
                  />
                )}

                {deliveredSteers.length > 0 && (
                  <div data-slot="steering-delivered-list" className="space-y-1">
                    {deliveredSteers.map((steerText, idx) => (
                      <div
                        key={`delivered-steer-${idx}`}
                        className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-muted/65 px-2 py-1 text-[11.5px] text-muted-foreground"
                      >
                        <CornerDownRight size={12} className="shrink-0 text-primary" />
                        <span className="shrink-0 font-medium text-foreground/85">
                          {t('workbench.assistant.steeringDelivered', '已插话引导')}
                        </span>
                        <span className="min-w-0 truncate">{steerText}</span>
                      </div>
                    ))}
                  </div>
                )}

                {status === 'submitted' && (
                  <div className="inline-flex items-center self-start py-0.5 text-[12px] text-muted-foreground">
                    {reducedMotion ? (
                      <span>{t('workbench.builder.reasoningStreaming')}</span>
                    ) : (
                      <ShimmerText
                        text={t('workbench.builder.reasoningStreaming')}
                        color="var(--muted-foreground)"
                        shineColor="var(--foreground)"
                        speed={1.8}
                        delay={0.3}
                      />
                    )}
                  </div>
                )}

                {error && (
                  <div className="flex items-start gap-2 rounded-xl border border-danger/30 bg-danger/10 p-2.5 text-xs text-danger">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1 break-words">{userFacingErrorMessage(error)}</div>
                  </div>
                )}
                </div>
              </ConversationContent>
              <ConversationScrollButton
                label={t('workbench.builder.scrollToBottom')}
                bottomOffset={showFloatingLiveStep ? 36 : 0}
                className={showFloatingLiveStep && !floatingFooter ? 'bottom-11' : undefined}
              />
              {showFloatingLiveStep && <FloatingLiveStepPill label={liveStepLabel} />}
              {floatingFooter}
            </Conversation>
  );

  const hasAttachmentTrayContent = attachments.length > 0 || imageBlockedByModel;
  const renderAttachmentTray = (traySize: 'md' | 'sm', trayClassName?: string) => (
    <WorkbenchAttachmentTray
      attachments={attachments}
      onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
      imageBlockedWarning={
        imageBlockedByModel
          ? {
              message: t('workbench.hero.imageUnsupportedWarning', {
                model: activeModel?.name || activeModel?.id || t('workbench.builder.defaultModel'),
              }),
              actionLabel: t('workbench.hero.removeImages'),
              onRemoveImages: () =>
                setAttachments((prev) => prev.filter((item) => item.attachment.kind !== 'image')),
            }
          : null
      }
      size={traySize}
      className={trayClassName}
    />
  );

  const hasQueueOrSteerItems = pendingSteers.length > 0 || queuedMessages.length > 0;
  const steerShortcutTooltip =
    typeof window !== 'undefined' && window.motusWindow?.platform === 'darwin'
      ? t('workbench.assistant.steerNowTooltip', '立即插话引导当前任务（⌘Enter）')
      : t('workbench.assistant.steerNowTooltipWin', '立即插话引导当前任务（Ctrl+Enter）');

  const steerRightAction =
    busy && canSendCurrentDraft ? (
      <Tooltip content={steerShortcutTooltip}>
        <button
          type="button"
          disabled={steeringSubmitting}
          onClick={handleSteerCurrentInput}
          className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-muted/65 px-2 text-[11px] font-medium text-foreground/90 transition-colors hover:bg-muted disabled:opacity-45"
        >
          <CornerDownRight size={11} />
          <span>{t('workbench.assistant.steerNow', '插话')}</span>
        </button>
      </Tooltip>
    ) : undefined;

  const renderMessageQueueBar = (wrapperClassName?: string) => {
    if (!hasQueueOrSteerItems) return null;
    return (
      <div
        data-slot="workbench-message-queue"
        className={`rounded-[13px] border border-black/[0.08] bg-muted/45 px-2.5 py-2 text-[12px] dark:border-white/[0.08] dark:bg-white/[0.04] ${wrapperClassName ?? ''}`}
      >
        {pendingSteers.length > 0 && (
          <div className={queuedMessages.length > 0 ? 'mb-1.5 space-y-1 border-b border-border/60 pb-1.5' : 'space-y-1'}>
            {pendingSteers.map((steerText, idx) => (
              <div key={`pending-steer-${idx}`} className="flex items-center gap-1.5 text-[11.5px]">
                <CornerDownRight size={12} className="shrink-0 text-primary" />
                <span className="shrink-0 font-medium text-foreground/85">
                  {t('workbench.assistant.steeringPending', '即将插话')}
                </span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{steerText}</span>
              </div>
            ))}
          </div>
        )}

        {queuedMessages.length > 0 && (
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <Clock3 size={11} className="shrink-0" />
              <span>
                {t('workbench.assistant.queueCount', {
                  count: queuedMessages.length,
                  defaultValue: `排队中 · ${queuedMessages.length} 条`,
                })}
              </span>
            </div>
            <div className="space-y-1">
              {queuedMessages.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center gap-1.5 rounded-lg bg-background/80 px-2 py-1 text-[11.5px] shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:bg-white/[0.04]"
                >
                  <span className="min-w-0 flex-1 truncate text-foreground">{item.previewText}</span>
                  {item.attachments.length > 0 && (
                    <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground">
                      +{item.attachments.length}
                    </span>
                  )}
                  <div className="flex shrink-0 items-center gap-0.5">
                    {busy ? (
                      <button
                        type="button"
                        disabled={steeringSubmitting}
                        onClick={() => handleSteerQueuedItem(item.id)}
                        className="inline-flex h-5 cursor-pointer items-center gap-0.5 rounded-full bg-muted px-1.5 text-[10.5px] font-medium text-foreground/90 transition-colors hover:bg-muted/80 disabled:opacity-45"
                      >
                        <CornerDownRight size={10} />
                        <span>{t('workbench.assistant.steerNow', '插话')}</span>
                      </button>
                    ) : (
                      <Tooltip content={t('workbench.assistant.sendQueuedNow', '立即发送')}>
                        <button
                          type="button"
                          onClick={() => handleSendQueuedItemNow(item.id)}
                          aria-label={t('workbench.assistant.sendQueuedNow', '立即发送')}
                          className="grid h-5 w-5 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <ArrowUp size={11.5} />
                        </button>
                      </Tooltip>
                    )}
                    <Tooltip content={t('workbench.assistant.editQueued', '放回输入框编辑')}>
                      <button
                        type="button"
                        onClick={() => handleEditQueuedItem(item.id)}
                        aria-label={t('workbench.assistant.editQueued', '放回输入框编辑')}
                        className="grid h-5 w-5 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <Pencil size={11} />
                      </button>
                    </Tooltip>
                    <Tooltip content={t('workbench.assistant.removeQueued', '移出队列')}>
                      <button
                        type="button"
                        onClick={() => handleRemoveQueuedItem(item.id)}
                        aria-label={t('workbench.assistant.removeQueued', '移出队列')}
                        className="grid h-5 w-5 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-destructive"
                      >
                        <X size={11.5} />
                      </button>
                    </Tooltip>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const handleComposerKeyDown = (event: KeyboardEvent) => {
    if (mentionOpen) {
      const flatItems = visibleMentionState.flatItems;
      if (event.key === 'Escape') {
        event.preventDefault();
        mentionWasOpenRef.current = false;
        setMentionOpen(false);
        setMentionMatch(null);
        setMentionProviderId(null);
        setMentionTab('all');
        return;
      }
      if (event.key === 'ArrowDown' && flatItems.length > 0) {
        event.preventDefault();
        setMentionActiveIndex((prev) => (prev + 1) % flatItems.length);
        return;
      }
      if (event.key === 'ArrowUp' && flatItems.length > 0) {
        event.preventDefault();
        setMentionActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
        return;
      }
      if (event.key === 'ArrowRight' && !(mentionMatch?.query ?? '') && flatItems.length > 0) {
        const candidate = flatItems[mentionActiveIndex];
        if (candidate?.kind === 'resource-folder' && !candidate.expanded) {
          event.preventDefault();
          setFolderExpanded(candidate.sourceKey, candidate.item.itemId, true);
          return;
        }
      }
      if (event.key === 'ArrowLeft' && !(mentionMatch?.query ?? '') && flatItems.length > 0) {
        const candidate = flatItems[mentionActiveIndex];
        if (candidate?.kind === 'resource-folder' && candidate.expanded) {
          event.preventDefault();
          setFolderExpanded(candidate.sourceKey, candidate.item.itemId, false);
          return;
        }
        if (
          (candidate?.kind === 'resource-folder' || candidate?.kind === 'resource') &&
          candidate.parentFolderId
        ) {
          const parentIdx = flatItems.findIndex(
            (entry) =>
              entry.kind === 'resource-folder' && entry.item.itemId === candidate.parentFolderId,
          );
          if (parentIdx >= 0) {
            event.preventDefault();
            setMentionActiveIndex(parentIdx);
            return;
          }
        }
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.isComposing) {
        const candidate = flatItems[mentionActiveIndex];
        if (candidate) {
          event.preventDefault();
          if (candidate.kind === 'workbench') {
            handleSelectWorkbench(candidate.item);
          } else if (candidate.kind === 'resource-folder') {
            toggleFolderExpanded(candidate.sourceKey, candidate.item.itemId);
          } else if (candidate.kind === 'resource') {
            handleSelectResource(candidate.item);
          } else {
            handleSelectDataset(candidate.item);
          }
          return;
        }
      }
    }
    if (slashOpen && slashMatch) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setSlashDismissedQuery(slashMatch.query);
        return;
      }
      if (event.key === 'ArrowDown' && slashMatch.items.length > 0) {
        event.preventDefault();
        setSlashActiveIndex((prev) => (prev + 1) % slashMatch.items.length);
        return;
      }
      if (event.key === 'ArrowUp' && slashMatch.items.length > 0) {
        event.preventDefault();
        setSlashActiveIndex((prev) => (prev - 1 + slashMatch.items.length) % slashMatch.items.length);
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.isComposing) {
        const candidate = slashMatch.items[safeSlashActiveIndex] ?? slashMatch.items[0];
        if (candidate) {
          event.preventDefault();
          handleSelectSlashCommand(candidate);
          return;
        }
      }
    }
    if (
      event.key === 'Tab' &&
      !event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.isComposing &&
      !busy &&
      !input &&
      activeGhostSuggestion
    ) {
      event.preventDefault();
      const accepted = activeGhostSuggestion;
      if (appId && lastTurnKey) {
        setCachedNextStepSuggestion(buildNextStepCacheKey(appId, profile, lastTurnKey), null);
      }
      setNextStepSuggestion('');
      setInput(accepted);
      requestAnimationFrame(() => {
        editorRef.current?.focus('end');
      });
      return;
    }
    if (event.key === 'Escape' && !mentionOpen && !input && activeGhostSuggestion) {
      event.preventDefault();
      if (appId && lastTurnKey) {
        setCachedNextStepSuggestion(buildNextStepCacheKey(appId, profile, lastTurnKey), null);
      }
      setNextStepSuggestion('');
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      if (busy) {
        if (event.metaKey || event.ctrlKey) {
          handleSteerCurrentInput();
        } else {
          handleQueueCurrentInput();
        }
        return;
      }
      handleSubmitText(input);
    }
  };

  const mentionPopoverEl = (
    <div className="text-foreground">
      <WorkbenchMentionPopover
        open={mentionOpen}
        query={mentionMatch?.query ?? ''}
        catalog={datasetCatalog}
        loading={datasetLoading}
        selectedDatasetIds={selectedDatasetIds}
        selectedProviderId={activeMentionProviderId}
        onSelectedProviderChange={(next) => {
          setMentionProviderId(next);
          setMentionActiveIndex(0);
        }}
        workbenches={workbenches}
        workbenchesLoading={workbenchesLoading}
        selectedWorkbenchIds={selectedWorkbenchIds}
        onSelectWorkbench={handleSelectWorkbench}
        mentionSources={mentionSources}
        mentionSourcesLoading={mentionSourcesLoading}
        hierarchyState={hierarchyState}
        selectedResourceRefIds={selectedResourceRefIds}
        onSelectResource={handleSelectResource}
        onToggleResourceFolder={toggleFolderExpanded}
        mentionMode={isCopilot ? 'copilot' : 'build'}
        activeTab={mentionTab}
        onActiveTabChange={(tab) => {
          setMentionTab(tab);
          setMentionActiveIndex(0);
        }}
        activeIndex={mentionActiveIndex}
        onActiveIndexChange={setMentionActiveIndex}
        onSelect={handleSelectDataset}
        onRefresh={() => {
          void loadDatasetCatalog(true);
          void loadMentionSources({ refresh: true, query: mentionMatch?.query ?? '' });
          onRefreshWorkbenches?.();
        }}
        onClose={() => {
          mentionWasOpenRef.current = false;
          setMentionOpen(false);
          setMentionMatch(null);
          setMentionProviderId(null);
          setMentionTab('all');
        }}
        placement="top"
        horizontalInsetClass={isFloatingCopilot ? 'left-2.5 right-2.5' : undefined}
      />
      {!isCopilot && (
        <WorkbenchSlashCommandPopover
          open={slashOpen}
          items={slashMatch?.items ?? []}
          activeMode={buildMode}
          activeIndex={safeSlashActiveIndex}
          onActiveIndexChange={setSlashActiveIndex}
          onSelect={handleSelectSlashCommand}
          onClose={() => setSlashDismissedQuery(slashMatch?.query ?? '/')}
          placement="top"
        />
      )}
    </div>
  );

  const startSurfaceDrag = (event: ReactPointerEvent<HTMLElement>, isLauncher: boolean) => {
    if (!isFloatingCopilot || event.button !== 0) return;
    if (!isLauncher) {
      const target = event.target as HTMLElement | null;
      if (target && !event.currentTarget.contains(target)) {
        return;
      }
      if (
        target?.closest(
          'button, input, textarea, select, [role="button"], [role="combobox"], [role="option"], [role="listbox"], [role="menuitem"], [role="slider"], a',
        )
      ) {
        return;
      }
    }
    activeDragCleanupRef.current?.();
    activeSnapAnimRef.current?.stopX();
    activeSnapAnimRef.current?.stopY();
    activeSnapAnimRef.current = null;
    pendingSnapRef.current = null;
    const captureEl = event.currentTarget;
    try {
      captureEl.setPointerCapture?.(event.pointerId);
    } catch {
      // Ignore synthetic pointer events without an active pointer ID.
    }

    const el = floatingHostRef.current;
    const fallbackW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const fallbackH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const containerWidth = el && el.clientWidth > 0 ? Math.round(el.clientWidth) : fallbackW;
    const containerHeight = el && el.clientHeight > 0 ? Math.round(el.clientHeight) : fallbackH;
    const surfaceWidth = open ? copilotCardSize.width : COPILOT_LAUNCHER_SIZE;
    const surfaceHeight = open ? copilotCardSize.height : COPILOT_LAUNCHER_SIZE;
    const startSnapped = computeCopilotCornerPosition(
      effectiveCorner,
      containerWidth,
      containerHeight,
      surfaceWidth,
      surfaceHeight,
    );
    const originX = startSnapped.x + surfaceMotionX.get();
    const originY = startSnapped.y + surfaceMotionY.get();
    const now = performance.now();

    pointerDragRef.current = {
      moved: false,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX,
      originY,
      startSnappedX: startSnapped.x,
      startSnappedY: startSnapped.y,
      surfaceWidth,
      surfaceHeight,
      containerWidth,
      containerHeight,
      lastClientX: event.clientX,
      lastClientY: event.clientY,
      lastTime: now,
      vx: 0,
      vy: 0,
    };

    const cleanup = () => {
      pointerDragRef.current = null;
      activeDragCleanupRef.current = null;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleFinish);
      window.removeEventListener('pointercancel', handleFinish);
      window.removeEventListener('blur', handleBlur);
      try {
        if (captureEl.hasPointerCapture?.(event.pointerId)) {
          captureEl.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore if element is already unmounted or capture was lost.
      }
    };

    const handleMove = (moveEvent: PointerEvent) => {
      const drag = pointerDragRef.current;
      if (!drag || moveEvent.pointerId !== drag.pointerId) return;
      const dx = moveEvent.clientX - drag.startClientX;
      const dy = moveEvent.clientY - drag.startClientY;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      moveEvent.preventDefault();

      const moveNow = performance.now();
      const dtSec = Math.max(0.008, (moveNow - drag.lastTime) / 1000);
      drag.vx = (moveEvent.clientX - drag.lastClientX) / dtSec;
      drag.vy = (moveEvent.clientY - drag.lastClientY) / dtSec;
      drag.lastClientX = moveEvent.clientX;
      drag.lastClientY = moveEvent.clientY;
      drag.lastTime = moveNow;

      const clamped = clampCopilotDragPosition(
        drag.originX + dx,
        drag.originY + dy,
        drag.containerWidth,
        drag.containerHeight,
        drag.surfaceWidth,
        drag.surfaceHeight,
      );
      const previewCorner = resolveNearestCopilotCorner(
        clamped.x + drag.surfaceWidth / 2,
        clamped.y + drag.surfaceHeight / 2,
        drag.containerWidth,
        drag.containerHeight,
        drag.vx,
        drag.vy,
      );
      surfaceMotionX.set(clamped.x - drag.startSnappedX);
      surfaceMotionY.set(clamped.y - drag.startSnappedY);
      setDragState((prev) => (prev?.previewCorner === previewCorner ? prev : { previewCorner }));
    };

    const handleFinish = (endEvent: PointerEvent) => {
      const drag = pointerDragRef.current;
      if (!drag || endEvent.pointerId !== drag.pointerId) return;
      cleanup();

      if (!drag.moved) {
        setDragState(null);
        return;
      }

      if (isLauncher) {
        suppressLauncherClickRef.current = true;
        window.setTimeout(() => {
          suppressLauncherClickRef.current = false;
        }, 0);
      }

      const dx = endEvent.clientX - drag.startClientX;
      const dy = endEvent.clientY - drag.startClientY;
      const clamped = clampCopilotDragPosition(
        drag.originX + dx,
        drag.originY + dy,
        drag.containerWidth,
        drag.containerHeight,
        drag.surfaceWidth,
        drag.surfaceHeight,
      );
      const finalCorner = resolveNearestCopilotCorner(
        clamped.x + drag.surfaceWidth / 2,
        clamped.y + drag.surfaceHeight / 2,
        drag.containerWidth,
        drag.containerHeight,
        drag.vx,
        drag.vy,
      );
      const endSnapped = computeCopilotCornerPosition(
        finalCorner,
        drag.containerWidth,
        drag.containerHeight,
        drag.surfaceWidth,
        drag.surfaceHeight,
      );
      pendingSnapRef.current = {
        corner: finalCorner,
        offsetX: clamped.x - endSnapped.x,
        offsetY: clamped.y - endSnapped.y,
        fallbackX: clamped.x - drag.startSnappedX,
        fallbackY: clamped.y - drag.startSnappedY,
      };
      setLocalCorner(finalCorner);
      onCopilotCornerChangeRef.current?.(finalCorner);
      setDragState(null);
    };

    const handleBlur = () => {
      cleanup();
      pendingSnapRef.current = null;
      surfaceMotionX.set(0);
      surfaceMotionY.set(0);
      setDragState(null);
    };

    activeDragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleFinish);
    window.addEventListener('pointercancel', handleFinish);
    window.addEventListener('blur', handleBlur);
  };

  const panelDragProps = {
    onDragEnter: handleDragEnter,
    onDragOver: handleDragOver,
    onDragLeave: handleDragLeave,
    onDrop: handleDrop,
  };

  const dropOverlay =
    dragActive && !dragDisabled ? (
      <div
        data-slot="workbench-drop-overlay"
        aria-hidden="true"
        className="pointer-events-none absolute inset-2.5 z-40 flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#007aff]/45 bg-background/80 px-4 text-center backdrop-blur-[2px] dark:border-[#0a84ff]/55"
      >
        <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#007aff]/25 bg-[#007aff]/10 text-[#007aff] dark:border-[#0a84ff]/30 dark:text-[#4da3ff]">
          <Upload size={18} />
        </div>
        <p className="m-0 text-[13px] font-medium text-foreground">{t('workbench.hero.dropFiles')}</p>
        <p className="m-0 max-w-[260px] text-[11.5px] text-muted-foreground">{attachFilesLabel}</p>
      </div>
    ) : null;

  // Use Mode (`workbench-copilot`): Floating (Magnetic 4-Corner Drag + Container Transform) OR Docked Right Split
  if (isCopilot) {
    const dockToggleButton = onToggleCopilotDock ? (
      <Tooltip
        content={
          isDockedCopilot
            ? t('workbench.assistant.dockToFloating', '转为悬浮窗')
            : t('workbench.assistant.dockToSide', '停靠到右侧')
        }
        side="bottom"
      >
        <button
          type="button"
          onClick={onToggleCopilotDock}
          aria-label={
            isDockedCopilot
              ? t('workbench.assistant.dockToFloating', '转为悬浮窗')
              : t('workbench.assistant.dockToSide', '停靠到右侧')
          }
          className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {isDockedCopilot ? <PictureInPicture2 size={14} /> : <CopilotDockRightIcon size={14} />}
        </button>
      </Tooltip>
    ) : null;

    const copilotFooterInner = (
          <AnimatePresence mode="wait" initial={false}>
            {pendingQuestion ? (
              <motion.div
                key={`copilot-question-${pendingQuestion.question_id}`}
                initial={reducedMotion ? false : { opacity: 0, y: 10, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reducedMotion ? undefined : { opacity: 0, y: 6, scale: 0.99 }}
                transition={reducedMotion ? { duration: 0 } : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className={isDockedCopilot ? '' : 'px-3 py-2.5'}
              >
                {pendingQuestion.kind === 'plan' ? (
                  <WorkbenchPlanCard
                    question={pendingQuestion}
                    compact
                    submitting={answeringQuestion}
                    onSubmit={(answers) => void handleSubmitQuestion(answers)}
                    onDismiss={handleStopRun}
                  />
                ) : (
                  <WorkbenchQuestionCard
                    question={pendingQuestion}
                    compact
                    submitting={answeringQuestion}
                    onSubmit={(answers) => void handleSubmitQuestion(answers)}
                    onSkip={() => void handleSkipQuestion()}
                    onStop={handleStopRun}
                  />
                )}
              </motion.div>
            ) : pendingCapabilityApproval ? (
              <motion.div
                key={`copilot-approval-${pendingCapabilityApproval.approval.id}`}
                initial={reducedMotion ? false : { opacity: 0, y: 10, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reducedMotion ? undefined : { opacity: 0, y: 6, scale: 0.99 }}
                transition={reducedMotion ? { duration: 0 } : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                className={isDockedCopilot ? '' : 'px-3 py-2.5'}
              >
                <WorkbenchCapabilityApprovalCard
                  approval={pendingCapabilityApproval.approval}
                  compact
                  submitting={respondingApproval}
                  resolvedTheme={resolvedTheme}
                  onRespond={(decision) => void handleRespondCapabilityApproval(decision)}
                  onStop={handleStopRun}
                />
              </motion.div>
            ) : (
              <motion.div
                key="copilot-composer"
                initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? undefined : { opacity: 0, y: 4 }}
                transition={{ duration: reducedMotion ? 0 : 0.14, ease: 'easeOut' }}
                className="relative"
              >
                {renderMessageQueueBar(isDockedCopilot ? 'mb-2' : 'mx-2.5 mt-2 mb-1')}
                <PromptComposer
                  compact
                  variant={isDockedCopilot ? 'card' : 'embedded'}
                  value={input}
                  onChange={setInput}
                  onMentionMatch={handleMentionMatch}
                  getEntityTooltip={getEntityTooltip}
                  onKeyDown={handleComposerKeyDown}
                  editorRef={editorRef}
                  placeholder={placeholder}
                  ghostSuggestion={activeGhostSuggestion || undefined}
                  maxHeight={isDockedCopilot ? 160 : 120}
                  expandedMaxHeight={
                    isDockedCopilot ? undefined : Math.max(160, Math.min(280, copilotCardSize.height - 190))
                  }
                  disabled={scaffolding}
                  resolvedTheme={resolvedTheme}
                  voiceDisabled={!appId || scaffolding}
                  voiceShortcutLabel={voiceShortcutLabel}
                  voiceTriggerSeq={copilotVoiceTriggerSeq}
                  voiceResetKey={`${appId}:${profile}`}
                  onSubmit={handleFormSubmit}
                  onPaste={handlePaste}
                  dragActive={dragActive}
                  onAttachClick={() => fileInputRef.current?.click()}
                  attachLabel={attachFilesLabel}
                  attachDisabled={scaffolding}
                  leftActions={
                    <>
                      {onToggleSelectMode && (
                        <Tooltip
                          content={
                            selectMode
                              ? t('workbench.assistant.exitSelectReference', '退出圈选引用')
                              : t('workbench.assistant.selectReference', '圈选页面内容引用')
                          }
                          shortcut={selectMode ? 'Esc' : undefined}
                        >
                          <button
                            type="button"
                            data-slot="copilot-select-reference-trigger"
                            aria-pressed={selectMode}
                            aria-label={
                              selectMode
                                ? t('workbench.assistant.exitSelectReference', '退出圈选引用')
                                : t('workbench.assistant.selectReference', '圈选页面内容引用')
                            }
                            disabled={scaffolding || !appId}
                            onClick={onToggleSelectMode}
                            className={cn(
                              'grid size-7 shrink-0 cursor-pointer place-items-center rounded-full transition-colors disabled:pointer-events-none disabled:opacity-40',
                              selectMode
                                ? 'bg-[#007aff]/14 text-[#007aff] hover:bg-[#007aff]/20 dark:bg-[#0a84ff]/20 dark:text-[#60a5fa] dark:hover:bg-[#0a84ff]/28'
                                : 'text-black/45 hover:bg-black/[0.05] hover:text-black/75 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80',
                            )}
                          >
                            <Crosshair className="size-4" strokeWidth={1.85} />
                          </button>
                        </Tooltip>
                      )}
                      <WorkbenchApprovalModeSelector
                        value={effectiveApprovalMode}
                        defaultMode={defaultApprovalMode}
                        disabled={scaffolding}
                        onChange={handleSelectConversationApprovalMode}
                      />
                    </>
                  }
                  rightActions={steerRightAction}
                  streaming={busy}
                  allowSubmitWhileStreaming
                  onStop={handleStopRun}
                  submitDisabled={
                    (!hasText &&
                      attachments.length === 0 &&
                      selectedDatasets.length === 0 &&
                      selectedWorkbenches.length === 0 &&
                      selectedResources.length === 0 &&
                      !hasSendableSelections) ||
                    !appId ||
                    imageBlockedByModel
                  }
                  submitLabel={t('workbench.builder.send')}
                  streamingSubmitLabel={t('workbench.assistant.queueSendHint', '排队发送（Enter），等本轮完成后自动执行')}
                  stopLabel={t('workbench.builder.stop')}
                  hiddenInputs={hiddenFileInput}
                  headerSlot={
                    hasAttachmentTrayContent || canvasSelections.length > 0 ? (
                      <div className="flex flex-col gap-1.5">
                        {renderAttachmentTray('sm', 'px-0.5 pt-0 pb-0.5')}
                        {canvasSelections.length > 0 && (
                          <div className="flex items-center px-1.5 pt-0.5">
                            <CanvasAnnotationsSummaryPill
                              count={canvasSelections.length}
                              variant="reference"
                              singleLabel={canvasSelections[0]?.label}
                              singleKind={
                                canvasSelections[0]?.mode === 'entity'
                                  ? canvasSelections[0]?.entityKind
                                  : undefined
                              }
                              onMouseEnter={openAnnotationsPreview}
                              onMouseLeave={scheduleCloseAnnotationsPreview}
                              onClick={toggleAnnotationsPreview}
                              onClearAll={
                                onClearSelections
                                  ? () => {
                                      closeAnnotationsPreview();
                                      onClearSelections();
                                    }
                                  : undefined
                              }
                            />
                          </div>
                        )}
                      </div>
                    ) : undefined
                  }
                  overlaySlot={
                    <>
                      {mentionPopoverEl}
                      {canvasSelections.length > 0 && annotationsPreviewOpen && (
                        <CanvasAnnotationsPreviewCard
                          variant="reference"
                          items={canvasSelections.map((sel, idx) => ({
                            id: sel.id,
                            key: sel.id || `${sel.selector}-${idx}`,
                            index: idx + 1,
                            label: sel.label,
                            tagName: sel.tagName,
                            mode: sel.mode,
                            kind: sel.entityKind,
                            summary: sel.entitySummary,
                            comment: sel.comment,
                          }))}
                          onMouseEnter={openAnnotationsPreview}
                          onMouseLeave={scheduleCloseAnnotationsPreview}
                          onFocusItem={
                            onFocusSelection
                              ? (id) => {
                                  closeAnnotationsPreview();
                                  onFocusSelection(id);
                                }
                              : undefined
                          }
                          onRemoveItem={
                            onRemoveSelection || onClearSelections
                              ? (id) => {
                                  if (id && onRemoveSelection) onRemoveSelection(id);
                                  else onClearSelections?.();
                                }
                              : undefined
                          }
                          className={
                            isDockedCopilot
                              ? 'absolute bottom-full left-0 z-40 mb-2'
                              : 'absolute right-2.5 bottom-full left-2.5 z-40 mb-2 w-auto max-w-[360px]'
                          }
                        />
                      )}
                    </>
                  }
                />
              </motion.div>
            )}
          </AnimatePresence>
    );

    const copilotCardContent = (
      <>
        {/* Integrated Header */}
        <div
          ref={copilotHeaderRef}
          draggable={!isDockedCopilot ? false : undefined}
          onDragStart={!isDockedCopilot ? (event) => event.preventDefault() : undefined}
          onPointerDown={!isDockedCopilot ? (event) => startSurfaceDrag(event, false) : undefined}
          className={
            isDockedCopilot
              ? 'flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] pr-2 pl-3.5 dark:border-white/[0.08]'
              : 'flex shrink-0 cursor-grab touch-none items-center justify-between gap-2 border-b border-black/[0.06] px-3.5 py-2.5 select-none active:cursor-grabbing dark:border-white/[0.08]'
          }
        >
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <WorkbenchCopilotAvatar
              icon={copilotConfig?.icon}
              size={15}
              className="h-[15px] w-[15px] shrink-0 text-foreground"
            />
            <span className="truncate text-[13px] font-medium text-foreground" title={copilotTitle}>
              {copilotTitle}
            </span>
            {copilotConfig?.badge && (
              <span
                data-slot="workbench-copilot-badge"
                className="max-w-[76px] shrink-0 truncate rounded-md bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground dark:bg-white/[0.1]"
                title={copilotConfig.badge}
              >
                {copilotConfig.badge}
              </span>
            )}
            {busy && !pendingQuestion && (
              pendingCapabilityApproval ? (
                <span
                  aria-hidden="true"
                  data-slot="workbench-copilot-approval-dot"
                  className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
                />
              ) : (
                <Loader2 size={12} className="shrink-0 animate-spin text-emerald-600 dark:text-emerald-400" />
              )
            )}
          </div>
          <div className="flex min-w-0 items-center gap-0.5">
            {headerModelAndReset}
            {dockToggleButton}
            <Tooltip content={t('workbench.assistant.collapse', '收起')} side="bottom">
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                aria-label={t('workbench.assistant.collapse', '收起')}
                className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Minimize2 size={14} />
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Scrollable Conversation Area */}
        {isDockedCopilot
          ? renderConversationBody(
              <ConversationFooter
                fadeColor="var(--seed-canvas-bg)"
                className="px-3 pb-3"
                cornerMaskTop={16}
              >
                {copilotFooterInner}
              </ConversationFooter>,
            )
          : (
              <>
                {renderConversationBody()}
                {/* Integrated Footer Slot: Question Card OR Composer (mutually exclusive) */}
                <div className="relative shrink-0 border-t border-black/[0.06] bg-white/[0.34] dark:border-white/[0.08] dark:bg-white/[0.03]">
                  {copilotFooterInner}
                </div>
              </>
            )}
        {dropOverlay}
      </>
    );

    if (isDockedCopilot) {
      return (
        <aside
          aria-label={copilotAriaLabel}
          data-presentation="docked"
          {...panelDragProps}
          className="relative flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[12px] border border-[var(--seed-canvas-border)] bg-[var(--seed-canvas-bg)] shadow-[var(--seed-canvas-shadow)]"
        >
          {copilotCardContent}
        </aside>
      );
    }

    const surfaceTargetWidth = open ? copilotCardSize.width : COPILOT_LAUNCHER_SIZE;
    const surfaceTargetHeight = open ? copilotCardSize.height : COPILOT_LAUNCHER_SIZE;
    const surfaceBorderRadius = open ? DEFAULT_POPOVER_RADIUS : COPILOT_LAUNCHER_SIZE / 2;
    const glassAppearance = resolvedTheme === 'dark' ? 'dark' : 'light';
    const floatingSurfaceGlassStyle = getLiquidGlassFloatingStyle(
      glassAppearance,
      open ? 'panel' : 'launcher',
      { accentRing: open && dragActive },
    );
    const isLeftCorner = effectiveCorner === 'top-left' || effectiveCorner === 'bottom-left';
    const isTopCorner = effectiveCorner === 'top-left' || effectiveCorner === 'top-right';
    const cornerOrigin = `${isTopCorner ? 'top' : 'bottom'} ${isLeftCorner ? 'left' : 'right'}`;
    const cardAnchorClasses = `${isTopCorner ? 'top-0' : 'bottom-0'} ${isLeftCorner ? 'left-0' : 'right-0'}`;
    const cornerAnchorStyle = computeCopilotCornerAnchorStyle(effectiveCorner);
    const previewAnchorStyle = dragState ? computeCopilotCornerAnchorStyle(dragState.previewCorner) : null;

    const surfaceTransition =
      dragState || reducedMotion
        ? { duration: 0 }
        : open
          ? { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.9 }
          : { type: 'spring' as const, stiffness: 480, damping: 38, mass: 0.85 };

    return (
      <div ref={floatingHostRef} className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
        {dragState && (
          <div
            data-slot="workbench-copilot-drag-shield"
            className="pointer-events-auto fixed inset-0 z-40 cursor-grabbing select-none"
            aria-hidden="true"
          />
        )}
        {previewAnchorStyle && (
          <div
            aria-hidden="true"
            data-slot="workbench-copilot-snap-preview"
            data-corner={dragState?.previewCorner}
            style={{
              ...previewAnchorStyle,
              width: surfaceTargetWidth,
              height: surfaceTargetHeight,
              borderRadius: surfaceBorderRadius,
            }}
            className="pointer-events-none absolute border-2 border-dashed border-[#007aff]/45 bg-[#007aff]/[0.06] transition-all duration-150 ease-out dark:border-[#0a84ff]/50 dark:bg-[#0a84ff]/[0.08]"
          />
        )}
        <motion.div
          data-slot="workbench-copilot-surface"
          data-state={open ? 'open' : 'closed'}
          data-corner={effectiveCorner}
          initial={false}
          animate={{
            width: surfaceTargetWidth,
            height: surfaceTargetHeight,
            borderRadius: surfaceBorderRadius,
            scale: 1,
          }}
          whileHover={!open && !dragState && !reducedMotion ? { scale: 1.05 } : undefined}
          whileTap={!open && !dragState && !reducedMotion ? { scale: 0.96 } : undefined}
          transition={surfaceTransition}
          style={{
            position: 'absolute',
            ...cornerAnchorStyle,
            x: surfaceMotionX,
            y: surfaceMotionY,
            transformOrigin: cornerOrigin,
            ...floatingSurfaceGlassStyle,
          }}
          className="pointer-events-auto relative z-50 overflow-hidden transition-[box-shadow,background] duration-200"
        >
          <AnimatePresence initial={false}>
            {open ? (
              <motion.aside
                key="workbench-copilot-card"
                aria-label={copilotAriaLabel}
                data-presentation="floating"
                {...panelDragProps}
                initial={reducedMotion ? false : { opacity: 0, scale: 0.97 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={reducedMotion ? undefined : { opacity: 0, scale: 0.97 }}
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : open
                      ? { delay: 0.05, duration: 0.18, ease: [0.22, 1, 0.36, 1] }
                      : { duration: 0.1, ease: [0.4, 0, 1, 1] }
                }
                style={{
                  width: copilotCardSize.width,
                  height: copilotCardSize.height,
                  transformOrigin: cornerOrigin,
                }}
                className={`absolute ${cardAnchorClasses} flex flex-col`}
              >
                {copilotCardContent}
              </motion.aside>
            ) : (
              <motion.div
                key="workbench-copilot-launcher"
                initial={reducedMotion ? false : { opacity: 0, scale: 0.78 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={reducedMotion ? undefined : { opacity: 0, scale: 0.72 }}
                transition={
                  reducedMotion
                    ? { duration: 0 }
                    : open
                      ? { duration: 0.09, ease: [0.4, 0, 1, 1] }
                      : { delay: 0.09, duration: 0.15, ease: [0.22, 1, 0.36, 1] }
                }
                className="absolute inset-0 flex items-center justify-center"
              >
                <Tooltip
                  content={
                    pendingCapabilityApproval
                      ? t('workbench.approval.launcherTooltip', '业务助手等待你审批操作')
                      : busy
                        ? t('workbench.assistant.copilotBusy', '业务助手处理中')
                        : copilotConfig?.name
                          ? t('workbench.assistant.copilotNamedLauncherTooltip', {
                              name: copilotConfig.name,
                              defaultValue: `${copilotConfig.name}（可拖拽靠角）`,
                            })
                          : t('workbench.assistant.copilotLauncherTooltip', '工作台业务助手（可拖拽靠角）')
                  }
                  shortcut={formatShortcutTooltip(shortcutBindings.toggleAssistant)}
                  side={isLeftCorner ? 'right' : 'left'}
                >
                  <button
                    type="button"
                    draggable={false}
                    onDragStart={(event) => event.preventDefault()}
                    onPointerDown={(event) => startSurfaceDrag(event, true)}
                    onClick={() => {
                      if (suppressLauncherClickRef.current) return;
                      onOpenChange(true);
                    }}
                    aria-label={
                      copilotConfig?.name
                        ? t('workbench.actions.openNamedCopilotAria', {
                            name: copilotConfig.name,
                            defaultValue: `打开${copilotConfig.name}`,
                          })
                        : t('workbench.actions.openCopilotAria', '打开工作台业务助手')
                    }
                    className={`grid h-full w-full touch-none select-none place-items-center text-foreground transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.08] ${
                      dragState ? 'cursor-grabbing' : 'cursor-pointer'
                    }`}
                  >
                    {busy && !pendingQuestion && !pendingCapabilityApproval ? (
                      <Loader2 size={16} className="animate-spin text-foreground" />
                    ) : (
                      <WorkbenchCopilotAvatar
                        icon={copilotConfig?.icon}
                        size={18}
                        className="h-[19px] w-[19px] text-foreground"
                      />
                    )}
                  </button>
                </Tooltip>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
        {!open && (busy || Boolean(pendingCapabilityApproval)) && (
          <motion.div
            aria-hidden="true"
            style={{
              position: 'absolute',
              ...cornerAnchorStyle,
              x: surfaceMotionX,
              y: surfaceMotionY,
              width: COPILOT_LAUNCHER_SIZE,
              height: COPILOT_LAUNCHER_SIZE,
            }}
            className="pointer-events-none absolute z-50"
          >
            <span
              className={`absolute top-0.5 right-0.5 h-2 w-2 rounded-full ring-2 ring-white/85 dark:ring-[#24262c] ${
                pendingCapabilityApproval ? 'bg-amber-500' : 'bg-emerald-500'
              }`}
            />
          </motion.div>
        )}
      </div>
    );
  }

  // Edit Mode (`workbench-build`): Centered Clarification OR Docked Right Studio Builder Panel
  return (
    <motion.aside
      aria-label={t('workbench.builder.title')}
      data-presentation={presentation}
      {...panelDragProps}
      initial={isCenteredBuild && !reducedMotion ? { opacity: 0, y: 8 } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={reducedMotion ? { duration: 0 } : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      className={
        isCenteredBuild
          ? 'relative @container flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent'
          : 'relative flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[12px] border border-[var(--seed-canvas-border)] bg-[var(--seed-canvas-bg)] shadow-[var(--seed-canvas-shadow)]'
      }
    >
      {dropOverlay}
      {/* Compact Studio Header (44px aligned with Preview Stage toolbar when docked) */}
      {!isCenteredBuild && (
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] pr-2 pl-3.5 dark:border-white/[0.08]">
          <div className="flex min-w-0 items-center gap-2">
            <WorkbenchAssistantIcon className="h-[15px] w-[15px] shrink-0 text-foreground" />
            <span className="truncate text-[13px] font-medium text-foreground">
              {t('workbench.assistant.builderTitle', '构建助手')}
            </span>
            {busy && !pendingQuestion && <Loader2 size={12} className="shrink-0 animate-spin text-[#007aff] dark:text-[#0a84ff]" />}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <Tooltip content={t('workbench.builder.reset')} side="bottom">
              <button
                type="button"
                onClick={() => void handleReset()}
                disabled={busy || resetting}
                aria-label={t('workbench.builder.reset')}
                className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              >
                <RotateCcw size={13} />
              </button>
            </Tooltip>
          </div>
        </div>
      )}

      {/* Persistent Scrollable Conversation & Thinking Stream with Floating Rounded Composer */}
      {renderConversationBody(
        <ConversationFooter
          fadeColor="var(--seed-canvas-bg)"
          className={isCenteredBuild ? 'px-6 pb-5' : 'px-3 pb-3'}
          innerClassName={
            isCenteredBuild ? 'mx-auto w-full max-w-[clamp(560px,62cqi,740px)]' : 'w-full'
          }
          cornerMaskTop={isCenteredBuild ? 18 : 16}
        >
          <AnimatePresence mode="wait" initial={false}>
            {pendingQuestion ? (
              <motion.div
                key={`build-question-${pendingQuestion.question_id}`}
                initial={reducedMotion ? false : { opacity: 0, y: 10, scale: 0.99 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={reducedMotion ? undefined : { opacity: 0, y: 6, scale: 0.99 }}
                transition={reducedMotion ? { duration: 0 } : { duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
              >
                {pendingQuestion.kind === 'plan' ? (
                  <WorkbenchPlanCard
                    question={pendingQuestion}
                    compact={!isCenteredBuild}
                    submitting={answeringQuestion}
                    onSubmit={(answers) => void handleSubmitQuestion(answers)}
                    onDismiss={handleStopRun}
                  />
                ) : (
                  <WorkbenchQuestionCard
                    question={pendingQuestion}
                    compact={!isCenteredBuild}
                    submitting={answeringQuestion}
                    onSubmit={(answers) => void handleSubmitQuestion(answers)}
                    onSkip={() => void handleSkipQuestion()}
                    onStop={handleStopRun}
                  />
                )}
              </motion.div>
            ) : (
              <motion.div
                key="build-composer"
                initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? undefined : { opacity: 0, y: 4 }}
                transition={{ duration: reducedMotion ? 0 : 0.14, ease: 'easeOut' }}
              >
                {renderMessageQueueBar('mb-2')}

                <PromptComposer
                  compact={!isCenteredBuild}
          value={input}
          onChange={(val) => {
            setInput(val);
            setSlashDismissedQuery(null);
            setSlashActiveIndex(0);
          }}
          onMentionMatch={handleMentionMatch}
          getEntityTooltip={getEntityTooltip}
          onKeyDown={handleComposerKeyDown}
          editorRef={editorRef}
          placeholder={placeholder}
          ghostSuggestion={activeGhostSuggestion || undefined}
          disabled={scaffolding}
          resolvedTheme={resolvedTheme}
          voiceDisabled={!appId || scaffolding}
          voiceShortcutLabel={voiceShortcutLabel}
          voiceTriggerSeq={voiceTriggerSeq}
          voiceResetKey={`${appId}:${profile}`}
          onSubmit={handleFormSubmit}
          onPaste={handlePaste}
          dragActive={dragActive}
          onAttachClick={() => fileInputRef.current?.click()}
          attachLabel={attachFilesLabel}
          attachDisabled={scaffolding}
          models={visibleModels.length > 0 ? builderPickerModels : undefined}
          modelValue={activeModel?.id ?? ''}
          onModelChange={handleSelectModel}
          modelDisabled={busy || scaffolding}
          modelPickerSize={isCenteredBuild ? 'md' : 'sm'}
          modelAriaLabelPrefix={t('workbench.builder.defaultModel')}
          thinkingValue={selectedThinking}
          onThinkingChange={handleSelectThinking}
          thinkingLabels={thinkingLabels}
          rightActions={
            steerRightAction || (
              <WorkbenchBuildModeToggle
                value={buildMode}
                onChange={handleSelectBuildMode}
                disabled={busy || scaffolding}
              />
            )
          }
          streaming={busy}
          allowSubmitWhileStreaming
          onStop={handleStopRun}
          submitDisabled={
            (!hasText &&
              attachments.length === 0 &&
              selectedDatasets.length === 0 &&
              selectedWorkbenches.length === 0 &&
              selectedResources.length === 0 &&
              !hasSendableSelections) ||
            !appId ||
            imageBlockedByModel
          }
          submitLabel={t('workbench.builder.send')}
          streamingSubmitLabel={t('workbench.assistant.queueSendHint', '排队发送（Enter），等本轮完成后自动执行')}
          stopLabel={t('workbench.builder.stop')}
          hiddenInputs={hiddenFileInput}
          headerSlot={
            hasAttachmentTrayContent || canvasSelections.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                {renderAttachmentTray(isCenteredBuild ? 'md' : 'sm', 'px-0.5 pt-0 pb-0.5')}
                {canvasSelections.length > 0 && (
                  <div className="flex items-center px-2 pt-1">
                    <CanvasAnnotationsSummaryPill
                      count={canvasSelections.length}
                      onMouseEnter={openAnnotationsPreview}
                      onMouseLeave={scheduleCloseAnnotationsPreview}
                      onClick={toggleAnnotationsPreview}
                      onClearAll={
                        onClearSelections
                          ? () => {
                              closeAnnotationsPreview();
                              onClearSelections();
                            }
                          : undefined
                      }
                    />
                  </div>
                )}
              </div>
            ) : undefined
          }
          overlaySlot={
            <>
              {mentionPopoverEl}
              {canvasSelections.length > 0 && annotationsPreviewOpen && (
                <CanvasAnnotationsPreviewCard
                  items={canvasSelections.map((sel, idx) => ({
                    id: sel.id,
                    key: sel.id || `${sel.selector}-${idx}`,
                    index: idx + 1,
                    label: sel.label,
                    tagName: sel.tagName,
                    mode: sel.mode,
                    comment: sel.comment,
                  }))}
                  onMouseEnter={openAnnotationsPreview}
                  onMouseLeave={scheduleCloseAnnotationsPreview}
                  onFocusItem={
                    onFocusSelection
                      ? (id) => {
                          closeAnnotationsPreview();
                          onFocusSelection(id);
                        }
                      : undefined
                  }
                  onRemoveItem={
                    onRemoveSelection || onClearSelections
                      ? (id) => {
                          if (id && onRemoveSelection) onRemoveSelection(id);
                          else onClearSelections?.();
                        }
                      : undefined
                  }
                  className="absolute bottom-full left-0 z-40 mb-2"
                />
              )}
            </>
          }
        />
              </motion.div>
            )}
          </AnimatePresence>
        </ConversationFooter>,
      )}
    </motion.aside>
  );
}

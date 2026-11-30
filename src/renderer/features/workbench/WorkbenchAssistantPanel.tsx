import { useChat } from '@ai-sdk/react';
import type { DynamicToolUIPart } from 'ai';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  Crosshair,
  Database,
  FileArchive,
  FileSpreadsheet,
  FileText,
  History,
  Loader2,
  MessageSquareText,
  Mic,
  Minus,
  PanelRight,
  Pencil,
  PictureInPicture2,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  Tooltip,
  useReducedMotion,
} from '@motus-ai/seed-sdk/react';
import { WorkbenchAssistantIcon } from './WorkbenchAssistantIcon';
import type {
  BuiltinAgentModelSummary,
  BuiltinAgentPendingQuestion,
  BuiltinAgentQuestionResponseItem,
  BuiltinAgentSessionSummary,
  WorkbenchAssistantProfile,
} from '../../../shared/agent-runtime';
import type {
  WorkbenchBuildAttachment,
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
} from '../../../shared/contracts';
import { DEFAULT_POPOVER_RADIUS, getLiquidGlassFloatingStyle } from '../../components/LiquidGlass';
import { ModelPicker, resolvePreferredThinkingLevel } from '../../components/ModelPicker';
import { PromptComposer } from '../../components/PromptComposer';
import {
  DEFAULT_AGENT_MODEL_PICKER_ID,
  buildAgentCapabilityLabels,
  buildAgentPickerModels,
  buildAgentThinkingLabels,
} from '../../components/agent-model-picker';
import { formatShortcutTooltip, useKeyboardShortcuts } from '../../hooks/use-keyboard-shortcuts';
import { timeAgo } from '../../lib/display';
import { userFacingErrorMessage } from '../../lib/errors';
import {
  MAX_WORKBENCH_ATTACHMENTS,
  WORKBENCH_ATTACHMENT_ACCEPT,
  WORKBENCH_TEXT_ATTACHMENT_ACCEPT,
  attachmentsToFileUIParts,
  modelSupportsImageInput,
  parsePromptAttachmentsDisplay,
  readWorkbenchAttachmentsFromFiles,
  resolveActiveAgentModel,
  type WorkbenchAttachmentDraft,
} from './workbench-attachments';
import {
  MAX_WORKBENCH_DATASET_MENTIONS,
  applyMentionSelection,
  datasetItemToAttachment,
  detectActiveMention,
  filterDatasetsByQuery,
  formatDatasetTooltip,
  type ActiveMentionMatch,
} from './workbench-mentions';
import { WorkbenchMentionPopover } from './WorkbenchMentionPopover';
import { WorkbenchAnsweredQuestionSummary, WorkbenchQuestionCard } from './WorkbenchQuestionCard';
import {
  ChainOfThought,
  Conversation,
  ConversationContent,
  ConversationScrollButton,
  Message,
  MessageContent,
  MessageResponse,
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
  encodePromptWithCanvasSelections,
  parsePromptCanvasSelection,
  type WorkbenchCanvasAiActivity,
  type WorkbenchCanvasSelection,
} from './workbench-canvas-context';
import {
  ElectronWorkbenchChatTransport,
  sessionMessagesToUIMessages,
  type WorkbenchAgentActivityEvent,
  type WorkbenchUIMessage,
} from './workbench-chat-transport';
import { WorkbenchVoiceBeam } from './WorkbenchVoiceBeam';
import {
  appendVoiceTranscript,
  formatVoiceDuration,
  useWorkbenchVoice,
} from './use-workbench-voice';
import {
  assistantScopeKey,
  clearComposerDraft,
  readAssistantModel,
  readAssistantThinking,
  readComposerDraft,
  writeAssistantModel,
  writeAssistantThinking,
  writeComposerDraft,
} from './workbench-composer-store';
import { workbenchSidebar } from './workbench-sidebar-store';

export const COPILOT_LAUNCHER_SIZE = 40;
export const COPILOT_CORNER_INSET = 16;

export type CopilotCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';
export type CopilotDockMode = 'floating' | 'docked';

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
  model?: string;
  thinking?: string;
  attachments?: WorkbenchBuildAttachment[];
  stylePrompt?: string;
  /** Open the glassmorphic conversation popover automatically (defaults to false for Hero creation so canvas stays unobstructed). */
  autoOpen?: boolean;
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
  onFocusSelection?: (id: string) => void;
  onRemoveSelection?: (id: string) => void;
  onClearSelections?: () => void;
  onSubmitWithSelections?: (selections: WorkbenchCanvasSelection[]) => void;
  onAgentActivity?: (event: WorkbenchAgentActivityEvent) => void;
  aiActivity?: WorkbenchCanvasAiActivity | null;
  pendingPrompt?: WorkbenchPendingPrompt | null;
  onPendingPromptConsumed?: (id: string) => void;
  onRunFinished?: (profile: WorkbenchAssistantProfile) => void;
  voiceShortcutLabel?: string;
  voiceTriggerSeq?: number;
  /** True while the initial app is being scaffolded/created before `appId` is ready to run chat. */
  scaffolding?: boolean;
};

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
  onFocusSelection,
  onRemoveSelection,
  onClearSelections,
  onSubmitWithSelections,
  onAgentActivity,
  aiActivity = null,
  pendingPrompt,
  onPendingPromptConsumed,
  onRunFinished,
  voiceShortcutLabel,
  voiceTriggerSeq = 0,
  scaffolding = false,
}: WorkbenchAssistantPanelProps) {
  const isCopilot = profile === 'workbench-copilot';
  const resolvedPresentation = presentation ?? (isCopilot ? 'floating' : 'docked');
  const isFloatingCopilot = isCopilot && resolvedPresentation === 'floating';
  const isDockedCopilot = isCopilot && resolvedPresentation === 'docked';
  const isCenteredBuild = !isCopilot && resolvedPresentation === 'centered';
  const scopeKey = appId ? assistantScopeKey(profile, appId) : '';
  const { t, i18n } = useTranslation();
  const locale = i18n.language || 'zh-CN';
  const reducedMotion = useReducedMotion();
  const { bindings: shortcutBindings } = useKeyboardShortcuts();
  const initialDraft = useMemo(() => (scopeKey ? readComposerDraft(scopeKey) : { text: '', selectedDatasets: [], attachments: [] }), []);
  const initialModel = useMemo(() => (appId ? readAssistantModel(profile, appId) : ''), []);
  const initialThinking = useMemo(() => (appId ? readAssistantThinking(profile, appId) : ''), []);
  const [hydratedScopeKey, setHydratedScopeKey] = useState(scopeKey);
  const [input, setInput] = useState(initialDraft.text);
  const [models, setModels] = useState<BuiltinAgentModelSummary[]>([]);
  const [selectedModel, setSelectedModel] = useState(initialModel);
  const [selectedThinking, setSelectedThinking] = useState(initialThinking);
  const [resetting, setResetting] = useState(false);
  const [activeSessionId, setActiveSessionId] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySessions, setHistorySessions] = useState<BuiltinAgentSessionSummary[]>([]);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const historyPopoverRef = useRef<HTMLDivElement>(null);
  const [attachments, setAttachments] = useState<WorkbenchAttachmentDraft[]>(initialDraft.attachments);
  const [selectedDatasets, setSelectedDatasets] = useState<WorkbenchDatasetCatalogItem[]>(initialDraft.selectedDatasets);
  const [annotationsPreviewOpen, setAnnotationsPreviewOpen] = useState(false);
  const annotationsCloseTimerRef = useRef<number | null>(null);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionMatch, setMentionMatch] = useState<ActiveMentionMatch | null>(null);
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [datasetCatalog, setDatasetCatalog] = useState<WorkbenchDatasetCatalogResult | null>(null);
  const [datasetLoading, setDatasetLoading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<BuiltinAgentPendingQuestion | null>(null);
  const [answeringQuestion, setAnsweringQuestion] = useState(false);
  const [nextStepSuggestion, setNextStepSuggestion] = useState('');
  const [copilotCardSize, setCopilotCardSize] = useState(() =>
    typeof window !== 'undefined'
      ? computeCopilotCardSize(window.innerWidth, window.innerHeight)
      : computeCopilotCardSize(1280, 800),
  );
  const floatingHostRef = useRef<HTMLDivElement>(null);
  const [floatingHostSize, setFloatingHostSize] = useState(() =>
    typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 },
  );
  const [localCorner, setLocalCorner] = useState<CopilotCorner>(copilotCorner);
  const effectiveCorner = onCopilotCornerChange ? copilotCorner : localCorner;
  const [dragState, setDragState] = useState<{
    x: number;
    y: number;
    previewCorner: CopilotCorner;
  } | null>(null);
  const pointerDragRef = useRef<{
    moved: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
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
  const onCopilotCornerChangeRef = useRef(onCopilotCornerChange);
  onCopilotCornerChangeRef.current = onCopilotCornerChange;

  useEffect(() => {
    setLocalCorner(copilotCorner);
  }, [copilotCorner]);

  useEffect(() => {
    if (!isFloatingCopilot || typeof window === 'undefined') return;
    const syncSizes = () => {
      const el = floatingHostRef.current;
      const hostW = el && el.clientWidth > 0 ? Math.round(el.clientWidth) : window.innerWidth;
      const hostH = el && el.clientHeight > 0 ? Math.round(el.clientHeight) : window.innerHeight;
      setFloatingHostSize((prev) => (prev.width === hostW && prev.height === hostH ? prev : { width: hostW, height: hostH }));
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
  }, [isFloatingCopilot]);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const appIdRef = useRef(appId);
  appIdRef.current = appId;
  const appNameRef = useRef(appName);
  appNameRef.current = appName;
  const profileRef = useRef<WorkbenchAssistantProfile>(profile);
  profileRef.current = profile;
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
        getModel: () => modelRef.current || undefined,
        getThinking: () => thinkingRef.current || undefined,
        onRunStatusChange: (targetAppId, running) => workbenchSidebar.setAppRunning(targetAppId, running),
        onRunFinished: (_finishedAppId, finishedProfile) => onRunFinishedRef.current?.(finishedProfile),
        onAgentActivity: (event) => onAgentActivityRef.current?.(event),
        onPendingQuestionChange: (targetAppId, targetProfile, question) => {
          if (targetAppId === appIdRef.current && targetProfile === profileRef.current) {
            setPendingQuestion(question);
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

  const busy = scaffolding || status === 'submitted' || status === 'streaming';
  const statusRef = useRef(status);
  statusRef.current = status;
  const voice = useWorkbenchVoice({
    onTranscript: (text) => {
      setInput((prev) => appendVoiceTranscript(prev, text));
      requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      });
    },
  });
  const isVoiceListening = voice.state === 'starting' || voice.state === 'listening';
  const isVoiceTranscribing = voice.state === 'transcribing';
  const isVoiceMode = isVoiceListening || isVoiceTranscribing;
  const activeModel = resolveActiveAgentModel(models, selectedModel);
  const supportsVision = modelSupportsImageInput(activeModel);
  const builderPickerModels = useMemo(
    () =>
      buildAgentPickerModels(models, {
        resolvedTheme,
        defaultModelLabel: t('workbench.builder.defaultModel'),
        visionTagLabel: t('workbench.hero.visionModelTag'),
        textOnlyTagLabel: t('workbench.hero.textOnlyModelTag'),
        thinkingTagLabel: t('workbench.thinking.capabilityTag'),
        capabilityLabels: buildAgentCapabilityLabels(t),
      }),
    [models, resolvedTheme, t],
  );
  const thinkingLabels = useMemo(() => buildAgentThinkingLabels(t), [t]);
  const hasImageAttachments = attachments.some((item) => item.attachment.kind === 'image');
  const imageBlockedByModel = hasImageAttachments && !supportsVision;
  const selectedDatasetIds = useMemo(
    () => new Set(selectedDatasets.map((d) => d.datasetId)),
    [selectedDatasets],
  );
  const filteredDatasets = useMemo(
    () => filterDatasetsByQuery(datasetCatalog?.datasets ?? [], mentionMatch?.query ?? ''),
    [datasetCatalog?.datasets, mentionMatch?.query],
  );

  const loadDatasetCatalog = useCallback(async (refresh = false) => {
    const api = window.motusSeed?.workbenchListDatasets;
    if (!api) return;
    setDatasetLoading(true);
    try {
      const result = await api({ refresh });
      setDatasetCatalog(result);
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

  const syncMentionFromText = useCallback(
    (nextValue: string, caretIndex: number) => {
      const match = detectActiveMention(nextValue, caretIndex);
      if (match) {
        setMentionMatch(match);
        setMentionActiveIndex(0);
        setMentionOpen(true);
        if (!datasetCatalog && !datasetLoading) {
          void loadDatasetCatalog(false);
        }
      } else {
        setMentionMatch((prev) => {
          if (prev) setMentionOpen(false);
          return null;
        });
      }
    },
    [datasetCatalog, datasetLoading, loadDatasetCatalog],
  );

  const handleSelectDataset = useCallback(
    (item: WorkbenchDatasetCatalogItem) => {
      const fromTyping = mentionMatch !== null;
      if (fromTyping) {
        const applied = applyMentionSelection(input, mentionMatch);
        setInput(applied.nextText);
        setMentionMatch(null);
        setMentionOpen(false);
        setSelectedDatasets((prev) => {
          if (prev.some((d) => d.datasetId === item.datasetId)) return prev;
          if (prev.length >= MAX_WORKBENCH_DATASET_MENTIONS) {
            toast.warning(t('workbench.mention.maxSelectedWarning', { max: MAX_WORKBENCH_DATASET_MENTIONS }));
            return prev;
          }
          return [...prev, item];
        });
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(applied.nextCaret, applied.nextCaret);
          }
        });
      } else {
        setSelectedDatasets((prev) => {
          if (prev.some((d) => d.datasetId === item.datasetId)) {
            return prev.filter((d) => d.datasetId !== item.datasetId);
          }
          if (prev.length >= MAX_WORKBENCH_DATASET_MENTIONS) {
            toast.warning(t('workbench.mention.maxSelectedWarning', { max: MAX_WORKBENCH_DATASET_MENTIONS }));
            return prev;
          }
          return [...prev, item];
        });
      }
    },
    [input, mentionMatch, t],
  );

  // Auto-grow single-line pill textarea up to 112px
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 112)}px`;
  }, [input]);

  // Keep main textarea focus untouched while user is typing in an active inline comment capsule.
  useEffect(() => {
    if (canvasSelections.length > 0 && !activeSelectionId) {
      textareaRef.current?.focus();
    }
  }, [activeSelectionId, canvasSelections.length]);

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
        (statusRef.current === 'submitted' || statusRef.current === 'streaming') &&
        transport.hasActiveRun(targetAppId, targetProfile)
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
        if (!reset && !sessionId && transport.hasActiveRun(targetAppId, targetProfile)) {
          return;
        }
        setActiveSessionId(session.session_id);
        const uiMessages = sessionMessagesToUIMessages(session.messages);
        const isRunning = !reset && session.run?.status === 'running';
        // resumeStream() replays the entire active run from cursor=0 as a new assistant message (`wb-run-${runId}`),
        // so drop any trailing partial assistant turn already persisted for this in-flight run to avoid duplicate tool pills.
        if (isRunning && uiMessages.at(-1)?.role === 'assistant') {
          uiMessages.pop();
        }
        setMessages(uiMessages);
        setPendingQuestion(isRunning ? (session.run?.pending_question ?? null) : null);
        if (isRunning) {
          workbenchSidebar.setAppRunning(targetAppId, true);
          void resumeStream();
        } else {
          workbenchSidebar.setAppRunning(targetAppId, false);
        }
      } catch {
        // Ignore transient session load issues when no model is configured yet.
      }
    },
    [resumeStream, setMessages, transport],
  );

  useEffect(() => {
    setMentionOpen(false);
    setHistoryOpen(false);
    setHistorySessions([]);
    setPendingQuestion(null);
    if (isCopilot) {
      void voice.cancel();
    }
    void loadSessionHistory(appId, profile);
  }, [appId, isCopilot, loadSessionHistory, profile]);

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
      onOpenChange(true);
      void voice.start();
      return;
    }
    voice.toggle();
  }, [appId, busy, isCopilot, onOpenChange, open, voice, voiceTriggerSeq]);

  useEffect(() => {
    if (!isCopilot || !isVoiceListening) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        void voice.cancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isCopilot, isVoiceListening, voice]);

  useEffect(() => {
    if (hydratedScopeKey === scopeKey) return;
    if (scopeKey) {
      const nextDraft = readComposerDraft(scopeKey);
      setInput(nextDraft.text);
      setAttachments(nextDraft.attachments);
      setSelectedDatasets(nextDraft.selectedDatasets);
      const nextModel = readAssistantModel(profile, appId);
      modelRef.current = nextModel;
      setSelectedModel(nextModel);
      const nextThinking = readAssistantThinking(profile, appId);
      thinkingRef.current = nextThinking;
      setSelectedThinking(nextThinking);
    } else {
      setInput('');
      setAttachments([]);
      setSelectedDatasets([]);
      modelRef.current = '';
      setSelectedModel('');
      thinkingRef.current = '';
      setSelectedThinking('');
    }
    setMentionOpen(false);
    setMentionMatch(null);
    setHydratedScopeKey(scopeKey);
  }, [appId, hydratedScopeKey, profile, scopeKey]);

  useEffect(() => {
    if (!scopeKey || hydratedScopeKey !== scopeKey) return;
    writeComposerDraft(scopeKey, {
      text: input,
      selectedDatasets,
      attachments,
    });
  }, [attachments, hydratedScopeKey, input, scopeKey, selectedDatasets]);

  const handleSelectModel = useCallback(
    (nextValue: string) => {
      const normalized =
        nextValue === DEFAULT_AGENT_MODEL_PICKER_ID || nextValue === '__default__' ? '' : nextValue;
      modelRef.current = normalized;
      setSelectedModel(normalized);
      if (appId) {
        writeAssistantModel(profile, appId, normalized);
      }
    },
    [appId, profile],
  );

  const handleSelectThinking = useCallback(
    (level: string) => {
      thinkingRef.current = level;
      setSelectedThinking(level);
      if (appId) {
        writeAssistantThinking(profile, appId, level);
      }
    },
    [appId, profile],
  );

  useEffect(() => {
    void window.motusSeed
      .agentSettingsSnapshot()
      .then((snap) => {
        const nextModels = snap.models ?? [];
        setModels(nextModels);
        if (nextModels.length > 0) {
          let resolvedId = '';
          setSelectedModel((curr) => {
            if (curr && !nextModels.some((m) => m.id === curr)) {
              modelRef.current = '';
              if (appIdRef.current) {
                writeAssistantModel(profileRef.current, appIdRef.current, '');
              }
              resolvedId = '';
              return '';
            }
            resolvedId = curr;
            return curr;
          });
          const resolvedMeta = resolveActiveAgentModel(nextModels, resolvedId);
          setSelectedThinking((curr) => {
            const valid = resolvePreferredThinkingLevel(
              resolvedMeta?.thinking_levels,
              curr,
              resolvedMeta?.default_thinking_level,
            );
            if (valid !== curr) {
              thinkingRef.current = valid;
              if (appIdRef.current) {
                writeAssistantThinking(profileRef.current, appIdRef.current, valid);
              }
            }
            return valid;
          });
        }
      })
      .catch(() => undefined);
  }, []);

  // Consume external one-click prompts (e.g. from New Workbench hero, Auto-fix, or Adopt Upstream)
  const consumedPromptRef = useRef('');
  useEffect(() => {
    if (!pendingPrompt || !appId || scaffolding || pendingPrompt.id === consumedPromptRef.current || status === 'submitted' || status === 'streaming') {
      return;
    }
    consumedPromptRef.current = pendingPrompt.id;
    if (pendingPrompt.model) {
      modelRef.current = pendingPrompt.model;
      setSelectedModel(pendingPrompt.model);
      writeAssistantModel(profile, appId, pendingPrompt.model);
    }
    if (pendingPrompt.thinking) {
      thinkingRef.current = pendingPrompt.thinking;
      setSelectedThinking(pendingPrompt.thinking);
      writeAssistantThinking(profile, appId, pendingPrompt.thinking);
    }
    if (pendingPrompt.autoOpen) {
      onOpenChange(true);
    }
    onPendingPromptConsumed?.(pendingPrompt.id);
    clearError();
    const hasExtras = Boolean(pendingPrompt.attachments?.length || pendingPrompt.stylePrompt?.trim());
    const fileParts = attachmentsToFileUIParts(pendingPrompt.attachments);
    void sendMessage(
      { text: pendingPrompt.text, ...(fileParts.length ? { files: fileParts } : {}) },
      hasExtras
        ? {
            body: {
              ...(pendingPrompt.attachments?.length ? { attachments: pendingPrompt.attachments } : {}),
              ...(pendingPrompt.stylePrompt?.trim() ? { stylePrompt: pendingPrompt.stylePrompt.trim() } : {}),
            },
          }
        : undefined,
    );
  }, [appId, clearError, onOpenChange, onPendingPromptConsumed, pendingPrompt, scaffolding, sendMessage, status]);

  const appendFiles = async (fileList: FileList | File[]) => {
    const { items, warnings } = await readWorkbenchAttachmentsFromFiles(fileList, attachments.length, {
      allowImages: supportsVision,
      modelName: activeModel?.name || activeModel?.id,
    });
    for (const msg of warnings) toast.warning(msg);
    if (items.length > 0) {
      setAttachments((prev) => [...prev, ...items].slice(0, MAX_WORKBENCH_ATTACHMENTS));
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLFormElement>) => {
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      void appendFiles(files);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLFormElement>) => {
    if (busy) return;
    if (event.dataTransfer?.types?.includes('Files')) {
      event.preventDefault();
      setDragActive(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLFormElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node)) {
      setDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLFormElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (busy) return;
    if (event.dataTransfer?.files?.length) {
      void appendFiles(event.dataTransfer.files);
    }
  };

  const handleReset = async () => {
    if (busy || resetting || !appId) return;
    setResetting(true);
    setHistoryOpen(false);
    setPendingQuestion(null);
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

  const handleSubmitQuestion = async (answers: BuiltinAgentQuestionResponseItem[]) => {
    if (!pendingQuestion || answeringQuestion) return;
    setAnsweringQuestion(true);
    try {
      await window.motusSeed.workbenchBuildAnswerQuestion({
        runId: pendingQuestion.run_id,
        questionId: pendingQuestion.question_id,
        answers,
      });
      setPendingQuestion(null);
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setAnsweringQuestion(false);
    }
  };

  const handleSkipQuestion = async () => {
    if (!pendingQuestion || answeringQuestion) return;
    setAnsweringQuestion(true);
    try {
      await window.motusSeed.workbenchBuildAnswerQuestion({
        runId: pendingQuestion.run_id,
        questionId: pendingQuestion.question_id,
        answers: [],
        skipped: true,
      });
      setPendingQuestion(null);
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    } finally {
      setAnsweringQuestion(false);
    }
  };

  useEffect(() => {
    if (canvasSelections.length === 0) {
      setAnnotationsPreviewOpen(false);
    }
  }, [canvasSelections.length]);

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
    setAnnotationsPreviewOpen(true);
  };

  const scheduleCloseAnnotationsPreview = () => {
    if (annotationsCloseTimerRef.current !== null) {
      window.clearTimeout(annotationsCloseTimerRef.current);
    }
    annotationsCloseTimerRef.current = window.setTimeout(() => {
      annotationsCloseTimerRef.current = null;
      setAnnotationsPreviewOpen(false);
    }, 140);
  };

  const hasCommentedSelections = !isCopilot && canvasSelections.some((item) => Boolean(item.comment?.trim()));

  const handleSubmitText = (text: string) => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0 && selectedDatasets.length === 0 && !hasCommentedSelections) || busy || !appId) {
      return;
    }
    if (imageBlockedByModel) {
      toast.warning(
        t('workbench.hero.imageUnsupportedWarning', {
          model: activeModel?.name || activeModel?.id || t('workbench.builder.defaultModel'),
        }),
      );
      return;
    }
    const rawPrompt =
      trimmed ||
      (selectedDatasets.length > 0
        ? isCopilot
          ? '请结合我引用的企业数据集分析关键指标并回答。'
          : '请结合我引用的真实企业数据集来更新当前工作台。'
        : attachments.length > 0
          ? isCopilot
            ? '请读取我上传的文件内容，并在当前工作台中按需协助查数或填报。'
            : '请参考我上传的附件来调整当前工作台。'
          : '');
    const encoded = isCopilot ? rawPrompt : encodePromptWithCanvasSelections(rawPrompt, canvasSelections);
    const outgoingAttachments: WorkbenchBuildAttachment[] = [
      ...attachments.map((item) => item.attachment),
      ...selectedDatasets.map(datasetItemToAttachment),
    ];
    const fileParts = attachmentsToFileUIParts(outgoingAttachments);
    if (!isCopilot) onSubmitWithSelections?.([...canvasSelections]);
    suggestionReqSeqRef.current += 1;
    setNextStepSuggestion('');
    if (scopeKey) clearComposerDraft(scopeKey);
    setInput('');
    setAttachments([]);
    setSelectedDatasets([]);
    setMentionOpen(false);
    setMentionMatch(null);
    clearError();
    void sendMessage(
      { text: encoded, ...(fileParts.length ? { files: fileParts } : {}) },
      outgoingAttachments.length > 0 ? { body: { attachments: outgoingAttachments } } : undefined,
    );
  };

  const handleStopRun = () => {
    setPendingQuestion(null);
    if (appId) void transport.cancelActiveRun(appId, profile);
    void stop();
  };

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) {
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
    if (!open || !appId || busy || scaffolding || Boolean(pendingQuestion) || !lastConversationPair) {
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
  }, [appId, busy, lastConversationPair, open, pendingQuestion, profile, scaffolding]);

  const activeGhostSuggestion =
    nextStepSuggestion &&
    !input &&
    !busy &&
    !pendingQuestion &&
    !mentionOpen &&
    !isVoiceMode &&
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
      (busy ? (isCopilot ? '业务助手正在处理…' : t('workbench.canvas.cursorThinking')) : '');

  const hasText = input.trim().length > 0;
  const placeholder = isCopilot
    ? t('workbench.canvas.copilotPlaceholder')
    : canvasSelections.length === 1
      ? t('workbench.canvas.placeholderSelected', { label: canvasSelections[0]!.label })
      : canvasSelections.length > 1
        ? t('workbench.canvas.placeholderMultiSelected', { count: canvasSelections.length })
        : t('workbench.canvas.pillPlaceholder');

  const attachFilesLabel = supportsVision ? t('workbench.hero.attachFiles') : t('workbench.hero.attachTextFiles');

  const hiddenFileInput = (
    <input
      ref={fileInputRef}
      type="file"
      multiple
      accept={supportsVision ? WORKBENCH_ATTACHMENT_ACCEPT : WORKBENCH_TEXT_ATTACHMENT_ACCEPT}
      onChange={(event) => {
        if (event.target.files?.length) void appendFiles(event.target.files);
        event.target.value = '';
      }}
      className="hidden"
      aria-hidden="true"
    />
  );

  const headerModelAndReset = (
    <>
      {models.length > 0 && (
        <ModelPicker
          models={builderPickerModels}
          value={selectedModel || DEFAULT_AGENT_MODEL_PICKER_ID}
          onChange={handleSelectModel}
          disabled={busy}
          searchable={models.length >= 6}
          size="sm"
          surfaceVariant={isDockedCopilot ? 'solid' : 'glass'}
          appearance={resolvedTheme === 'dark' ? 'dark' : 'light'}
          thinkingValue={selectedThinking}
          onThinkingChange={handleSelectThinking}
          thinkingLabels={thinkingLabels}
          ariaLabelPrefix={t('workbench.builder.defaultModel')}
          triggerClassName={
            isDockedCopilot
              ? 'h-7 max-w-[168px] gap-1.5 px-2 text-[12px] text-muted-foreground hover:bg-muted/80 hover:text-foreground'
              : 'h-7 max-w-[168px] gap-1.5 px-2 text-[12px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
          }
        />
      )}
      {isCopilot && (
        <div ref={historyPopoverRef} className="relative">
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
              <div className="max-h-[260px] overflow-y-auto">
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
                  <div className="grid gap-0.5">
                    {historySessions.map((item) => {
                      const isActive = item.is_active || item.session_id === activeSessionId;
                      return (
                        <div
                          key={item.session_id}
                          className={`group flex items-center gap-1 rounded-lg pr-1 transition-colors ${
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
                              <span className="block truncate text-[12.5px] font-medium leading-4">
                                {item.title || t('workbench.copilot.untitledSession')}
                              </span>
                              <span className="mt-0.5 flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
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
          className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
        >
          <RotateCcw size={13} />
        </button>
      </Tooltip>
    </>
  );

  const conversationBody = (

            <Conversation stickKey={stickKey}>
              <ConversationContent className={isCenteredBuild ? 'px-0 py-0' : undefined}>
                <div
                  className={
                    isCenteredBuild
                      ? 'mx-auto flex w-full max-w-[clamp(560px,62cqi,740px)] flex-col gap-3.5 px-6 pt-6 pb-4'
                      : 'contents'
                  }
                >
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
                              {parsed.selectionItems.map((item) => (
                                <span
                                  key={`${message.id}-sel-${item.index}`}
                                  title={item.comment ? `${item.label}：${item.comment}` : item.label}
                                  className="inline-flex max-w-full items-center gap-1 rounded-full border border-[#007aff]/25 bg-[#007aff]/10 px-2 py-0.5 text-[10.5px] font-medium text-[#007aff] dark:text-[#0a84ff]"
                                >
                                  <Crosshair size={10} className="shrink-0" />
                                  <span className="truncate">
                                    #{item.index} {item.label}
                                    {item.comment ? `：${item.comment}` : ''}
                                  </span>
                                </span>
                              ))}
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
                            <MessageContent from="user">{cleanedAttachments.text}</MessageContent>
                          )}
                        </Message>
                      );
                    }

                    type RenderSegment =
                      | { kind: 'chain'; id: string; steps: ChainOfThoughtStep[]; streaming: boolean }
                      | { kind: 'question'; id: string; part: DynamicToolUIPart }
                      | { kind: 'text'; id: string; text: string; streaming: boolean };
                    const segments: RenderSegment[] = [];

                    message.parts.forEach((part, partIndex) => {
                      const isLastPart = partIndex === message.parts.length - 1;
                      if (part.type === 'dynamic-tool' && part.toolName === 'ask_user') {
                        if (part.state !== 'input-streaming' && part.state !== 'input-available') {
                          segments.push({
                            kind: 'question',
                            id: part.toolCallId || `q-${partIndex}`,
                            part,
                          });
                        }
                      } else if (part.type === 'reasoning' || part.type === 'dynamic-tool') {
                        const step: ChainOfThoughtStep =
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
                              };
                        const prev = segments.at(-1);
                        if (prev && prev.kind === 'chain') {
                          prev.steps.push(step);
                          if (isStreamingThisMessage && isLastPart) prev.streaming = true;
                        } else {
                          segments.push({
                            kind: 'chain',
                            id: `chain-${partIndex}`,
                            steps: [step],
                            streaming: isStreamingThisMessage && isLastPart,
                          });
                        }
                      } else if (part.type === 'text' && part.text.trim()) {
                        segments.push({
                          kind: 'text',
                          id: `text-${partIndex}`,
                          text: part.text,
                          streaming: isStreamingThisMessage && isLastPart,
                        });
                      }
                    });

                    if (!segments.length) return null;

                    const lastChainId = [...segments].reverse().find((s) => s.kind === 'chain')?.id;

                    return (
                      <Message key={message.id} from="assistant">
                        <MessageContent from="assistant">
                          {segments.map((seg) =>
                            seg.kind === 'chain' ? (
                              <ChainOfThought
                                key={seg.id}
                                steps={seg.steps}
                                isStreaming={seg.streaming}
                                startedAt={seg.id === lastChainId ? message.metadata?.startedAt : undefined}
                                durationMs={seg.id === lastChainId ? message.metadata?.durationMs : undefined}
                              />
                            ) : seg.kind === 'question' ? (
                              <WorkbenchAnsweredQuestionSummary key={seg.id} part={seg.part} />
                            ) : (
                              <MessageResponse key={seg.id} streaming={seg.streaming}>
                                {seg.text}
                              </MessageResponse>
                            ),
                          )}
                        </MessageContent>
                      </Message>
                    );
                  })}

                {status === 'submitted' && (
                  <div className="inline-flex items-center gap-1.5 self-start rounded-full border border-border bg-muted/50 px-2.5 py-1 text-[11px] text-muted-foreground">
                    <Loader2 size={11} className="animate-spin text-[#007aff] dark:text-[#0a84ff]" />
                    <span>{t('workbench.builder.thinking')}</span>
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
              <ConversationScrollButton label={t('workbench.builder.scrollToBottom')} />
            </Conversation>
  );

  const attachmentChipsContent = (
    <>
      {selectedDatasets.map((ds) => (
        <div
          key={ds.datasetId}
          title={formatDatasetTooltip(ds)}
          className="inline-flex max-w-[210px] items-center gap-1.5 rounded-full border border-[#007aff]/30 bg-card/95 py-0.5 pr-1.5 pl-2 text-[11px] font-medium text-[#0066d6] shadow-sm backdrop-blur-md dark:border-[#0a84ff]/35 dark:text-[#66b0ff]"
        >
          <Database size={11} className="shrink-0 text-[#007aff] dark:text-[#0a84ff]" />
          <span className="min-w-0 truncate">{ds.displayName}</span>
          <button
            type="button"
            onClick={() => setSelectedDatasets((prev) => prev.filter((item) => item.datasetId !== ds.datasetId))}
            aria-label={`移除 ${ds.displayName}`}
            className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X size={10} />
          </button>
        </div>
      ))}
      {attachments.map((item) => {
        const format = item.attachment.kind === 'staged_file' ? item.attachment.format : null;
        const chipTitle = item.attachment.kind === 'staged_file' ? item.attachment.summary : item.attachment.name;
        return (
          <div
            key={item.id}
            title={chipTitle}
            className="inline-flex max-w-[190px] items-center gap-1.5 rounded-full border border-border bg-card/95 py-0.5 pr-1.5 pl-1 text-[11px] font-medium text-foreground shadow-sm backdrop-blur-md"
          >
            {item.attachment.kind === 'image' && item.previewUrl ? (
              <img
                src={item.previewUrl}
                alt={item.attachment.name}
                className="h-5 w-5 shrink-0 rounded-full border border-border/60 object-cover"
              />
            ) : (
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground">
                {format === 'zip' ? (
                  <FileArchive size={11} />
                ) : format === 'xlsx' ? (
                  <FileSpreadsheet size={11} />
                ) : (
                  <FileText size={11} />
                )}
              </span>
            )}
            <span className="min-w-0 truncate">{item.attachment.name}</span>
            <button
              type="button"
              onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== item.id))}
              aria-label={`移除 ${item.attachment.name}`}
              className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X size={10} />
            </button>
          </div>
        );
      })}
      {imageBlockedByModel && (
        <div className="inline-flex max-w-[min(560px,calc(100%-1rem))] items-center gap-1.5 rounded-full border border-amber-500/35 bg-card/95 px-3 py-1 text-[11px] font-medium text-amber-700 shadow-sm backdrop-blur-md dark:text-amber-300">
          <AlertTriangle size={12} className="shrink-0" />
          <span className="truncate">
            {t('workbench.hero.imageUnsupportedWarning', {
              model: activeModel?.name || activeModel?.id || t('workbench.builder.defaultModel'),
            })}
          </span>
          <button
            type="button"
            onClick={() => setAttachments((prev) => prev.filter((item) => item.attachment.kind !== 'image'))}
            className="shrink-0 underline underline-offset-2"
          >
            {t('workbench.hero.removeImages')}
          </button>
        </div>
      )}
    </>
  );

  const handleComposerKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (mentionOpen) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMentionOpen(false);
        setMentionMatch(null);
        return;
      }
      if (event.key === 'ArrowDown' && filteredDatasets.length > 0) {
        event.preventDefault();
        setMentionActiveIndex((prev) => (prev + 1) % filteredDatasets.length);
        return;
      }
      if (event.key === 'ArrowUp' && filteredDatasets.length > 0) {
        event.preventDefault();
        setMentionActiveIndex((prev) => (prev - 1 + filteredDatasets.length) % filteredDatasets.length);
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.nativeEvent.isComposing) {
        const candidate = filteredDatasets[mentionActiveIndex];
        if (candidate) {
          event.preventDefault();
          handleSelectDataset(candidate);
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
      !event.nativeEvent.isComposing &&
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
        const el = textareaRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(accepted.length, accepted.length);
        }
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
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (!busy) handleSubmitText(input);
    }
  };

  const composerTextarea = (
    <textarea
      ref={textareaRef}
      rows={1}
      value={input}
      disabled={scaffolding}
      onChange={(event) => {
        const val = event.target.value;
        setInput(val);
        syncMentionFromText(val, event.target.selectionStart ?? val.length);
      }}
      onClick={(event) => {
        const el = event.currentTarget;
        syncMentionFromText(el.value, el.selectionStart ?? el.value.length);
      }}
      onKeyDown={handleComposerKeyDown}
      placeholder={activeGhostSuggestion ? '' : placeholder}
      className={
        isCopilot
          ? 'max-h-24 w-full min-w-0 resize-none bg-transparent py-1.5 text-[13px] leading-5 text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-50'
          : 'max-h-28 w-full resize-none bg-transparent py-1 text-[13px] leading-5 text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-50'
      }
    />
  );

  const mentionPopoverEl = (
    <div className="text-foreground">
      <WorkbenchMentionPopover
        open={mentionOpen}
        query={mentionMatch?.query ?? ''}
        catalog={datasetCatalog}
        loading={datasetLoading}
        selectedDatasetIds={selectedDatasetIds}
        activeIndex={mentionActiveIndex}
        onActiveIndexChange={setMentionActiveIndex}
        onSelect={handleSelectDataset}
        onRefresh={() => void loadDatasetCatalog(true)}
        onClose={() => {
          setMentionOpen(false);
          setMentionMatch(null);
        }}
        placement="top"
      />
    </div>
  );

  const startSurfaceDrag = (event: ReactPointerEvent<HTMLElement>, isLauncher: boolean) => {
    if (!isFloatingCopilot || event.button !== 0) return;
    if (!isLauncher) {
      const target = event.target as HTMLElement | null;
      if (target?.closest('button, input, textarea, select, [role="button"], [role="combobox"], a')) {
        return;
      }
    }
    const el = floatingHostRef.current;
    const containerWidth = el && el.clientWidth > 0 ? Math.round(el.clientWidth) : floatingHostSize.width;
    const containerHeight = el && el.clientHeight > 0 ? Math.round(el.clientHeight) : floatingHostSize.height;
    const surfaceWidth = open ? copilotCardSize.width : COPILOT_LAUNCHER_SIZE;
    const surfaceHeight = open ? copilotCardSize.height : COPILOT_LAUNCHER_SIZE;
    const startSnapped = computeCopilotCornerPosition(
      effectiveCorner,
      containerWidth,
      containerHeight,
      surfaceWidth,
      surfaceHeight,
    );
    const originX = dragState ? dragState.x : startSnapped.x;
    const originY = dragState ? dragState.y : startSnapped.y;
    const now = performance.now();

    pointerDragRef.current = {
      moved: false,
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX,
      originY,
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

    const handleMove = (moveEvent: PointerEvent) => {
      const drag = pointerDragRef.current;
      if (!drag || moveEvent.pointerId !== drag.pointerId) return;
      const dx = moveEvent.clientX - drag.startClientX;
      const dy = moveEvent.clientY - drag.startClientY;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;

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
      setDragState({ x: clamped.x, y: clamped.y, previewCorner });
    };

    const handleFinish = (endEvent: PointerEvent) => {
      const drag = pointerDragRef.current;
      if (!drag || endEvent.pointerId !== drag.pointerId) return;
      pointerDragRef.current = null;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleFinish);
      window.removeEventListener('pointercancel', handleFinish);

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
      setLocalCorner(finalCorner);
      onCopilotCornerChangeRef.current?.(finalCorner);
      setDragState(null);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleFinish);
    window.addEventListener('pointercancel', handleFinish);
  };

  // Use Mode (`workbench-copilot`): Floating (Magnetic 4-Corner Drag + Container Transform) OR Docked Right Split
  if (isCopilot) {
    const dockToggleButton = onToggleCopilotDock ? (
      <Tooltip content={isDockedCopilot ? '转为悬浮窗' : '停靠到右侧'} side="bottom">
        <button
          type="button"
          onClick={onToggleCopilotDock}
          aria-label={isDockedCopilot ? '转为悬浮窗' : '停靠到右侧'}
          className="grid h-7 w-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          {isDockedCopilot ? <PictureInPicture2 size={14} /> : <PanelRight size={14} />}
        </button>
      </Tooltip>
    ) : null;

    const copilotCardContent = (
      <>
        {/* Integrated Header */}
        <div
          onPointerDown={!isDockedCopilot ? (event) => startSurfaceDrag(event, false) : undefined}
          className={
            isDockedCopilot
              ? 'flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] pr-2 pl-3.5 dark:border-white/[0.08]'
              : 'flex shrink-0 cursor-grab items-center justify-between gap-2 border-b border-black/[0.06] px-3.5 py-2.5 select-none active:cursor-grabbing dark:border-white/[0.08]'
          }
        >
          <div className="flex min-w-0 items-center gap-2">
            <WorkbenchAssistantIcon className="h-[15px] w-[15px] shrink-0 text-foreground" />
            <span className="truncate text-[13px] font-medium text-foreground">
              业务助手
            </span>
            {busy && !pendingQuestion && (
              <Loader2 size={12} className="shrink-0 animate-spin text-emerald-600 dark:text-emerald-400" />
            )}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {headerModelAndReset}
            {dockToggleButton}
            <Tooltip content="收起" side="bottom">
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                aria-label="收起"
                className="grid h-7 w-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Minus size={15} />
              </button>
            </Tooltip>
          </div>
        </div>

        {/* Scrollable Conversation Area */}
        {conversationBody}

        {/* Integrated Footer Slot: Question Card OR Composer (mutually exclusive) */}
        <div
          className={
            isDockedCopilot
              ? 'relative shrink-0 p-2.5'
              : 'relative shrink-0 border-t border-black/[0.06] bg-white/[0.34] dark:border-white/[0.08] dark:bg-white/[0.03]'
          }
        >
          <AnimatePresence mode="wait" initial={false}>
            {pendingQuestion ? (
              <motion.div
                key={`copilot-question-${pendingQuestion.question_id}`}
                initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? undefined : { opacity: 0, y: 4 }}
                transition={{ duration: reducedMotion ? 0 : 0.14, ease: 'easeOut' }}
                className={isDockedCopilot ? '' : 'p-2.5'}
              >
                <WorkbenchQuestionCard
                  question={pendingQuestion}
                  compact
                  submitting={answeringQuestion}
                  onSubmit={(answers) => void handleSubmitQuestion(answers)}
                  onSkip={() => void handleSkipQuestion()}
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
                {mentionPopoverEl}
                <WorkbenchVoiceBeam
                  active={isVoiceListening}
                  processing={isVoiceTranscribing}
                  levelRef={voice.levelRef}
                  theme={resolvedTheme}
                  reducedMotion={reducedMotion}
                  type="default"
                >
                  <form
                    onSubmit={handleFormSubmit}
                    onPaste={handlePaste}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    className={`relative transition-colors ${
                      isDockedCopilot
                        ? 'rounded-xl border border-border/80 bg-background/85 px-2.5 py-2 shadow-2xs'
                        : 'px-2.5 py-2'
                    } ${dragActive ? 'bg-[#007aff]/[0.05]' : ''}`}
                  >
                    {hiddenFileInput}
                    {(attachments.length > 0 || selectedDatasets.length > 0 || imageBlockedByModel) && (
                      <div className="mb-1.5 flex flex-wrap items-center gap-1">{attachmentChipsContent}</div>
                    )}

                    <div className="flex items-center gap-1.5">
                      <div className="flex shrink-0 items-center">
                        <Tooltip content={attachFilesLabel}>
                          <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={busy}
                            aria-label={attachFilesLabel}
                            className="grid h-8 w-8 cursor-pointer place-items-center rounded-full text-foreground/75 transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                          >
                            <Plus size={16} strokeWidth={2} />
                          </button>
                        </Tooltip>
                      </div>

                      {isVoiceMode ? (
                        <>
                          <div className="flex min-w-0 flex-1 items-center justify-between gap-2 py-1.5 leading-5">
                            <span className="truncate text-[13px] text-muted-foreground">
                              {isVoiceTranscribing
                                ? '正在识别语音…'
                                : voice.state === 'starting'
                                  ? '正在打开麦克风…'
                                  : 'Listening...'}
                            </span>
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground/80">
                              {formatVoiceDuration(voice.durationSec)}
                            </span>
                          </div>

                          <Tooltip content="完成语音输入" shortcut={voiceShortcutLabel}>
                            <button
                              type="button"
                              disabled={isVoiceTranscribing || voice.state === 'starting'}
                              onClick={() => void voice.stop()}
                              aria-label="完成语音输入"
                              className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full bg-foreground text-background shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50"
                            >
                              {isVoiceTranscribing || voice.state === 'starting' ? (
                                <Loader2 size={14} className="animate-spin" />
                              ) : (
                                <Mic size={15} />
                              )}
                            </button>
                          </Tooltip>
                          <Tooltip content="取消语音输入" shortcut="Esc">
                            <button
                              type="button"
                              onClick={() => void voice.cancel()}
                              aria-label="取消语音输入"
                              className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full bg-muted text-foreground/80 transition-colors hover:bg-muted/80 hover:text-foreground"
                            >
                              <X size={14} />
                            </button>
                          </Tooltip>
                        </>
                      ) : (
                        <>
                          <div className="relative flex min-w-0 flex-1 items-center">
                            {composerTextarea}
                            {activeGhostSuggestion && !scaffolding && (
                              <div
                                data-slot="copilot-composer-ghost"
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 flex items-center gap-1.5 overflow-hidden py-1.5 select-none"
                              >
                                <span className="min-w-0 truncate text-[13px] leading-5 text-foreground/40">
                                  {activeGhostSuggestion}
                                </span>
                                <kbd className="shrink-0 rounded-[5px] border border-black/[0.12] bg-black/[0.04] px-1.5 py-[1px] font-sans text-[10px] font-medium leading-[14px] text-foreground/50 dark:border-white/[0.14] dark:bg-white/[0.07]">
                                  Tab
                                </kbd>
                              </div>
                            )}
                          </div>

                          {!busy && (
                            <Tooltip content="语音输入" shortcut={voiceShortcutLabel}>
                              <button
                                type="button"
                                disabled={!appId}
                                onClick={() => void voice.start()}
                                aria-label="语音输入"
                                className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                              >
                                <Mic size={15} />
                              </button>
                            </Tooltip>
                          )}

                          {busy ? (
                            <Tooltip content={t('workbench.builder.stop')}>
                              <button
                                type="submit"
                                aria-label={t('workbench.builder.stop')}
                                className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full bg-foreground text-background shadow-xs transition-opacity hover:opacity-90"
                              >
                                <Square size={11} fill="currentColor" strokeWidth={0} />
                              </button>
                            </Tooltip>
                          ) : (
                            <Tooltip
                              content={
                                (!hasText && attachments.length === 0 && selectedDatasets.length === 0) ||
                                !appId ||
                                imageBlockedByModel
                                  ? undefined
                                  : t('workbench.builder.send')
                              }
                            >
                              <button
                                type="submit"
                                disabled={(!hasText && attachments.length === 0 && selectedDatasets.length === 0) || !appId || imageBlockedByModel}
                                aria-label={t('workbench.builder.send')}
                                className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition-all ${
                                  (hasText || attachments.length > 0 || selectedDatasets.length > 0) && appId && !imageBlockedByModel
                                    ? 'cursor-pointer bg-foreground text-background shadow-xs hover:opacity-90'
                                    : 'bg-muted text-muted-foreground/60'
                                }`}
                              >
                                <ArrowUp size={15} strokeWidth={2.3} />
                              </button>
                            </Tooltip>
                          )}
                        </>
                      )}
                    </div>
                  </form>
                </WorkbenchVoiceBeam>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </>
    );

    if (isDockedCopilot) {
      return (
        <aside
          aria-label="工作台业务助手"
          data-presentation="docked"
          className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[12px] border border-[var(--seed-canvas-border)] bg-[var(--seed-canvas-bg)] shadow-[var(--seed-canvas-shadow)]"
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
    const snappedPosition = computeCopilotCornerPosition(
      effectiveCorner,
      floatingHostSize.width,
      floatingHostSize.height,
      surfaceTargetWidth,
      surfaceTargetHeight,
    );
    const surfaceX = dragState ? dragState.x : snappedPosition.x;
    const surfaceY = dragState ? dragState.y : snappedPosition.y;
    const previewPosition = dragState
      ? computeCopilotCornerPosition(
          dragState.previewCorner,
          floatingHostSize.width,
          floatingHostSize.height,
          surfaceTargetWidth,
          surfaceTargetHeight,
        )
      : null;

    const surfaceTransition = dragState
      ? { duration: 0 }
      : reducedMotion
        ? { duration: 0 }
        : open
          ? { type: 'spring' as const, stiffness: 420, damping: 34, mass: 0.9 }
          : { type: 'spring' as const, stiffness: 480, damping: 38, mass: 0.85 };

    return (
      <div ref={floatingHostRef} className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
        {dragState && (
          <div className="fixed inset-0 z-40 cursor-grabbing select-none" aria-hidden="true" />
        )}
        {previewPosition && (
          <div
            aria-hidden="true"
            data-slot="workbench-copilot-snap-preview"
            data-corner={dragState?.previewCorner}
            style={{
              width: surfaceTargetWidth,
              height: surfaceTargetHeight,
              borderRadius: surfaceBorderRadius,
              transform: `translate3d(${previewPosition.x}px, ${previewPosition.y}px, 0)`,
            }}
            className="pointer-events-none absolute top-0 left-0 border-2 border-dashed border-[#007aff]/45 bg-[#007aff]/[0.06] transition-transform duration-150 ease-out dark:border-[#0a84ff]/50 dark:bg-[#0a84ff]/[0.08]"
          />
        )}
        <motion.div
          data-slot="workbench-copilot-surface"
          data-state={open ? 'open' : 'closed'}
          data-corner={effectiveCorner}
          initial={false}
          animate={{
            x: surfaceX,
            y: surfaceY,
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
            top: 0,
            left: 0,
            transformOrigin: cornerOrigin,
            ...floatingSurfaceGlassStyle,
          }}
          className="pointer-events-auto relative z-50 overflow-hidden transition-[box-shadow,background] duration-200"
        >
          <AnimatePresence initial={false}>
            {open ? (
              <motion.aside
                key="workbench-copilot-card"
                aria-label="工作台业务助手"
                data-presentation="floating"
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
                  content={busy ? '业务助手处理中' : '工作台业务助手（可拖拽靠角）'}
                  shortcut={formatShortcutTooltip(shortcutBindings.toggleAssistant)}
                  side={isLeftCorner ? 'right' : 'left'}
                >
                  <button
                    type="button"
                    onPointerDown={(event) => startSurfaceDrag(event, true)}
                    onClick={() => {
                      if (suppressLauncherClickRef.current) return;
                      onOpenChange(true);
                    }}
                    aria-label="打开工作台业务助手"
                    className="grid h-full w-full cursor-pointer place-items-center text-foreground transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.08]"
                  >
                    {busy ? (
                      <Loader2 size={16} className="animate-spin text-foreground" />
                    ) : (
                      <WorkbenchAssistantIcon className="h-[19px] w-[19px] text-foreground" />
                    )}
                  </button>
                </Tooltip>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
        {!open && busy && (
          <div
            aria-hidden="true"
            style={{
              left: surfaceX,
              top: surfaceY,
              width: COPILOT_LAUNCHER_SIZE,
              height: COPILOT_LAUNCHER_SIZE,
            }}
            className="pointer-events-none absolute z-50"
          >
            <span className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-white/85 dark:ring-[#24262c]" />
          </div>
        )}
      </div>
    );
  }

  // Edit Mode (`workbench-build`): Centered Clarification OR Docked Right Studio Builder Panel
  return (
    <aside
      aria-label={t('workbench.builder.title')}
      data-presentation={presentation}
      className={
        isCenteredBuild
          ? '@container flex h-full min-h-0 w-full flex-col overflow-hidden bg-transparent'
          : 'flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[12px] border border-[var(--seed-canvas-border)] bg-[var(--seed-canvas-bg)] shadow-[var(--seed-canvas-shadow)]'
      }
    >
      {/* Compact Studio Header (44px aligned with Preview Stage toolbar when docked) */}
      {!isCenteredBuild && (
        <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] pr-2 pl-3.5 dark:border-white/[0.08]">
          <div className="flex min-w-0 items-center gap-2">
            <WorkbenchAssistantIcon className="h-[15px] w-[15px] shrink-0 text-foreground" />
            <span className="truncate text-[13px] font-medium text-foreground">
              构建助手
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

      {/* Persistent Scrollable Conversation & Thinking Stream */}
      {conversationBody}

      {/* Bottom Footer Slot: Question Card OR Composer (mutually exclusive) */}
      <div className={isCenteredBuild ? 'shrink-0 px-6 pt-2 pb-5' : 'shrink-0 p-2.5'}>
        <div className={isCenteredBuild ? 'mx-auto w-full max-w-[clamp(560px,62cqi,740px)]' : 'contents'}>
          <AnimatePresence mode="wait" initial={false}>
            {pendingQuestion ? (
              <motion.div
                key={`build-question-${pendingQuestion.question_id}`}
                initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? undefined : { opacity: 0, y: 4 }}
                transition={{ duration: reducedMotion ? 0 : 0.14, ease: 'easeOut' }}
              >
                <WorkbenchQuestionCard
                  question={pendingQuestion}
                  compact={!isCenteredBuild}
                  submitting={answeringQuestion}
                  onSubmit={(answers) => void handleSubmitQuestion(answers)}
                  onSkip={() => void handleSkipQuestion()}
                  onStop={handleStopRun}
                />
              </motion.div>
            ) : (
              <motion.div
                key="build-composer"
                initial={reducedMotion ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? undefined : { opacity: 0, y: 4 }}
                transition={{ duration: reducedMotion ? 0 : 0.14, ease: 'easeOut' }}
              >
                {busy && liveStepLabel && (
                  <div className="mb-2 flex justify-center">
                    <div className="inline-flex max-w-full items-center gap-2 rounded-full border border-[#007aff]/20 bg-[#007aff]/[0.06] px-3 py-1 text-[11.5px] font-medium text-foreground dark:border-[#0a84ff]/25 dark:bg-[#0a84ff]/10">
                      <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[#007aff] dark:bg-[#0a84ff]" />
                      <span className="truncate">{liveStepLabel}</span>
                    </div>
                  </div>
                )}

                {(attachments.length > 0 || selectedDatasets.length > 0 || imageBlockedByModel) && (
                  <div className="mb-2 flex flex-wrap items-center gap-1.5">{attachmentChipsContent}</div>
                )}

                <PromptComposer
                  compact={!isCenteredBuild}
          value={input}
          onChange={(val, caretIndex) => {
            setInput(val);
            syncMentionFromText(val, caretIndex);
          }}
          onTextareaClick={(caretIndex) => syncMentionFromText(input, caretIndex)}
          onKeyDown={handleComposerKeyDown}
          textareaRef={textareaRef}
          placeholder={placeholder}
          ghostSuggestion={activeGhostSuggestion || undefined}
          rows={isCenteredBuild ? 2 : 1}
          disabled={scaffolding}
          resolvedTheme={resolvedTheme}
          voiceDisabled={!appId || scaffolding}
          voiceShortcutLabel={voiceShortcutLabel}
          voiceTriggerSeq={voiceTriggerSeq}
          voiceResetKey={`${appId}:${profile}`}
          onSubmit={handleFormSubmit}
          onPaste={handlePaste}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          dragActive={dragActive}
          onAttachClick={() => fileInputRef.current?.click()}
          attachLabel={attachFilesLabel}
          attachDisabled={busy}
          models={models.length > 0 ? builderPickerModels : undefined}
          modelValue={selectedModel || DEFAULT_AGENT_MODEL_PICKER_ID}
          onModelChange={handleSelectModel}
          modelDisabled={busy || scaffolding}
          modelPickerSize={isCenteredBuild ? 'md' : 'sm'}
          modelAriaLabelPrefix={t('workbench.builder.defaultModel')}
          thinkingValue={selectedThinking}
          onThinkingChange={handleSelectThinking}
          thinkingLabels={thinkingLabels}
          streaming={busy}
          submitDisabled={
            (!hasText && attachments.length === 0 && selectedDatasets.length === 0 && !hasCommentedSelections) ||
            !appId ||
            imageBlockedByModel
          }
          submitLabel={t('workbench.builder.send')}
          stopLabel={t('workbench.builder.stop')}
          hiddenInputs={hiddenFileInput}
          headerSlot={
            canvasSelections.length > 0 ? (
              <div className="flex items-center px-2 pt-1.5">
                <div
                  onMouseEnter={openAnnotationsPreview}
                  onMouseLeave={scheduleCloseAnnotationsPreview}
                  className="group/ann inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/55 py-1 pr-1.5 pl-2.5 text-[12px] font-medium text-foreground transition-colors hover:border-border/90 hover:bg-muted"
                >
                  <button
                    type="button"
                    onClick={() => setAnnotationsPreviewOpen((prev) => !prev)}
                    className="flex cursor-pointer items-center gap-1.5 text-left focus:outline-none"
                  >
                    <MessageSquareText size={13} className="shrink-0 text-muted-foreground" />
                    <span className="tabular-nums">{canvasSelections.length} 条注释</span>
                  </button>
                  {onClearSelections && (
                    <Tooltip content="清空全部注释">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          setAnnotationsPreviewOpen(false);
                          onClearSelections();
                        }}
                        aria-label="清空注释"
                        className="grid h-4 w-4 cursor-pointer place-items-center rounded-full bg-foreground/80 text-background transition-opacity hover:opacity-90"
                      >
                        <X size={10} strokeWidth={2.5} />
                      </button>
                    </Tooltip>
                  )}
                </div>
              </div>
            ) : undefined
          }
          overlaySlot={
            <>
              {mentionPopoverEl}
              {canvasSelections.length > 0 && annotationsPreviewOpen && (
                <div
                  role="region"
                  aria-label="选区注释预览"
                  onMouseEnter={openAnnotationsPreview}
                  onMouseLeave={scheduleCloseAnnotationsPreview}
                  className="absolute bottom-full left-0 z-40 mb-2 w-full max-w-[360px] overflow-hidden rounded-xl border border-border bg-popover/98 text-popover-foreground shadow-xl backdrop-blur-xl"
                >
                  <div className="max-h-[260px] divide-y divide-border/75 overflow-y-auto">
                    {canvasSelections.map((sel, idx) => {
                      const key = sel.id || `${sel.selector}-${idx}`;
                      const index = idx + 1;
                      const commentText = sel.comment?.trim();
                      return (
                        <div key={key} className="px-3 py-2.5 transition-colors hover:bg-muted/45">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className="grid h-4 w-4 shrink-0 place-items-center rounded bg-[#2b92ff]/15 text-[10px] font-semibold text-[#007aff] tabular-nums dark:text-[#60a5fa]">
                                {index}
                              </span>
                              <span className="shrink-0 rounded border border-border/80 bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                                {sel.tagName || (sel.mode === 'region' ? 'region' : 'el')}
                              </span>
                              <span className="truncate text-[12px] font-medium text-foreground">{sel.label}</span>
                            </div>
                            <div className="flex shrink-0 items-center gap-0.5">
                              {onFocusSelection && sel.id && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAnnotationsPreviewOpen(false);
                                    onFocusSelection(sel.id!);
                                  }}
                                  title="跳转并编辑注释"
                                  aria-label={`编辑注释 ${index}`}
                                  className="grid h-6 w-6 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                                >
                                  <Pencil size={12.5} />
                                </button>
                              )}
                              {(onRemoveSelection || onClearSelections) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (sel.id && onRemoveSelection) onRemoveSelection(sel.id);
                                    else onClearSelections?.();
                                  }}
                                  title="删除注释"
                                  aria-label={`删除注释 ${index}`}
                                  className="grid h-6 w-6 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                                >
                                  <Trash2 size={12.5} />
                                </button>
                              )}
                            </div>
                          </div>
                          <p
                            className={`mt-1.5 whitespace-pre-wrap break-words text-[12px] leading-snug ${
                              commentText ? 'text-foreground' : 'italic text-muted-foreground/70'
                            }`}
                          >
                            {commentText || '未添加评论'}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          }
        />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </aside>
  );
}

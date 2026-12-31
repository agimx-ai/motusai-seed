import { useChat } from '@ai-sdk/react';
import type { DynamicToolUIPart } from 'ai';
import {
  ArrowUp,
  Check,
  Hand,
  Loader2,
  Mic,
  Paperclip,
  Play,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { Button, Tooltip } from '@motus-ai/seed-sdk/react';
import type { BrowserExplorationPlaybookDraft } from '../../../shared/browser-exploration-playbook';
import type { BuiltinAgentQuestionResponseItem } from '../../../shared/agent-runtime';
import type { BrowserWorkStateSnapshot } from '../../../shared/browser-work';
import type {
  SeedAgentToolMeta,
  SeedInstalledPlugin,
  SeedThemeBindings,
  SeedThemePreference,
} from '../../../shared/contracts';
import type { SeedLocalizedText } from '../../../shared/plugin-manifest';
import { CanvasAnnotationsSummaryPill } from '../../components/CanvasAnnotationsTray';
import { getLiquidGlassFloatingStyle } from '../../components/LiquidGlass';
import { ShimmerText } from '../../components/Shimmer';
import {
  isShortcutRecordingActive,
  matchesShortcut,
  useKeyboardShortcuts,
} from '../../hooks/use-keyboard-shortcuts';
import { useReducedMotion } from '../../hooks/use-reduced-motion';
import { useTheme } from '../../hooks/use-theme';
import {
  ChainOfThought,
  Conversation,
  ConversationContent,
  ConversationScrollButton,
  MessageResponse,
  type ChainOfThoughtStep,
} from '../workbench/ai-elements';
import { PluginToolDisplayNamesProvider } from '../workbench/ai-elements/tool-presentation';
import { useTextareaVoiceDictation } from '../workbench/use-workbench-voice';
import { WorkbenchAttachmentTray } from '../workbench/WorkbenchAttachmentTray';
import { WorkbenchVoiceBeam } from '../workbench/WorkbenchVoiceBeam';
import {
  attachmentsToFileUIParts,
  parsePromptAttachmentsDisplay,
  readWorkbenchAttachmentsFromFiles,
  type WorkbenchAttachmentDraft,
} from '../workbench/workbench-attachments';
import {
  WorkbenchCapabilityApprovalCard,
  type CapabilityApprovalDecision,
} from '../workbench/WorkbenchCapabilityApprovalCard';
import { WorkbenchQuestionCard } from '../workbench/WorkbenchQuestionCard';
import {
  browserSessionMessagesToUIMessages,
  ElectronBrowserChatTransport,
  type BrowserPendingApproval,
  type BrowserPendingQuestion,
  type BrowserUIMessage,
} from './browser-chat-transport';

function extractChainSteps(msg: BrowserUIMessage, isLiveMessage: boolean): ChainOfThoughtStep[] {
  const steps: ChainOfThoughtStep[] = [];
  for (let i = 0; i < msg.parts.length; i += 1) {
    const part = msg.parts[i];
    if (!part) continue;
    if (part.type === 'reasoning' && typeof part.text === 'string' && part.text.trim()) {
      steps.push({
        kind: 'reasoning',
        id: `${msg.id}-r-${i}`,
        text: part.text,
        streaming: isLiveMessage && part.state === 'streaming',
      });
    } else if (part.type === 'dynamic-tool') {
      steps.push({
        kind: 'tool',
        id: `${msg.id}-t-${part.toolCallId || i}`,
        part: part as DynamicToolUIPart,
      });
    }
  }
  return steps;
}

function extractExplorationPlaybookDraft(
  msg: BrowserUIMessage | null,
): BrowserExplorationPlaybookDraft | null {
  if (!msg) return null;
  for (let i = msg.parts.length - 1; i >= 0; i -= 1) {
    const part = msg.parts[i];
    if (!part || part.type !== 'dynamic-tool') continue;
    const toolPart = part as DynamicToolUIPart;
    if (toolPart.toolName !== 'browser_task' || toolPart.state !== 'output-available') continue;
    const output = toolPart.output;
    if (!output || typeof output !== 'object' || Array.isArray(output)) continue;
    const draft = (output as { exploration_playbook_draft?: unknown }).exploration_playbook_draft;
    if (!draft || typeof draft !== 'object') continue;
    const rec = draft as Partial<BrowserExplorationPlaybookDraft>;
    if (rec.playbook && Array.isArray(rec.playbook.steps) && rec.playbook.steps.length > 0 && typeof rec.yaml === 'string') {
      return rec as BrowserExplorationPlaybookDraft;
    }
  }
  return null;
}

function extractMessageText(msg: BrowserUIMessage): string {
  return msg.parts
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
}

const SINGLE_LINE_TEXTAREA_HEIGHT = 32;
const INLINE_WRAP_THRESHOLD = 38;
const STACKED_MAX_TEXTAREA_HEIGHT = 168;
const INLINE_COLLAPSE_HYSTERESIS_PX = 28;
const REPLY_BODY_MAX_HEIGHT = 340;
const COMPOSER_PILL_PAD_X = 48; // px-6 (24px each side) clears 'pill' shadow
const COMPOSER_PILL_PAD_Y = 56; // pt-9 (36px top tooltips) + pb-5 (20px bottom shadow clearance)
const COMPOSER_CARD_PAD_X = 64; // px-8 (32px each side) clears 'launcher' shadow
const COMPOSER_CARD_PAD_Y = 68; // pt-9 (36px top tooltips) + pb-8 (32px bottom shadow clearance)

function BrowserComposerOverlayInner({
  resolvedTheme,
}: {
  resolvedTheme: 'light' | 'dark';
}) {
  const { t } = useTranslation();
  const tRef = useRef(t);
  tRef.current = t;
  const reducedMotion = useReducedMotion();
  const { bindings: shortcutBindings } = useKeyboardShortcuts(window.motusWindow?.platform ?? 'darwin');
  const [state, setState] = useState<BrowserWorkStateSnapshot | null>(null);
  const [localExpanded, setLocalExpanded] = useState(false);
  const [inputText, setInputText] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [liveStepLabel, setLiveStepLabel] = useState('');
  const [pendingApproval, setPendingApproval] = useState<BrowserPendingApproval | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<BrowserPendingQuestion | null>(null);
  const [submittingAction, setSubmittingAction] = useState(false);
  const [attachments, setAttachments] = useState<WorkbenchAttachmentDraft[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState('');
  const [attachmentPreviewOpen, setAttachmentPreviewOpen] = useState(false);
  const [wrappedMultiline, setWrappedMultiline] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [applyingHeal, setApplyingHeal] = useState(false);
  const [openingDraftSave, setOpeningDraftSave] = useState(false);

  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const inputTextRef = useRef(inputText);
  inputTextRef.current = inputText;
  const attachmentPreviewOpenRef = useRef(attachmentPreviewOpen);
  attachmentPreviewOpenRef.current = attachmentPreviewOpen;
  const isExpandedCardRef = useRef(false);
  const inlineTextareaWidthRef = useRef(0);
  const cardRef = useRef<HTMLDivElement>(null);
  const replyBodyRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const singleLineMeasureRef = useRef<HTMLSpanElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const optionsBtnRef = useRef<HTMLButtonElement>(null);
  const initializedRef = useRef(false);
  const suppressAutoExpandRef = useRef(false);
  const prevRunningRef = useRef(false);
  const lastMainExpandedRef = useRef<boolean | null>(null);

  const { voice, markManualEdit } = useTextareaVoiceDictation({
    textareaRef,
    valueRef: inputTextRef,
    onValueChange: setInputText,
  });
  const isVoiceListening = voice.state === 'starting' || voice.state === 'listening';
  const isVoiceTranscribing = voice.state === 'transcribing';
  const isVoiceActive = isVoiceListening || isVoiceTranscribing;

  const setComposerExpanded = useCallback((next: boolean) => {
    setLocalExpanded(next);
    void window.motusSeed.browserWorkSetComposerExpanded(next);
  }, []);

  const syncStateFromMain = useCallback((next: BrowserWorkStateSnapshot) => {
    setState(next);
    if (lastMainExpandedRef.current !== next.composer.expanded) {
      lastMainExpandedRef.current = next.composer.expanded;
      setLocalExpanded(next.composer.expanded);
    }
  }, []);

  const transport = useMemo(
    () =>
      new ElectronBrowserChatTransport({
        getSessionId: () => sessionIdRef.current,
        getLabels: () => ({
          analyzingPage: tRef.current('browserWork.composer.analyzingPage'),
          continuingTask: tRef.current('browserWork.composer.continuingTask'),
          toolErrorFallback: tRef.current('browserWork.composer.toolErrorFallback'),
          taskErrorFallback: tRef.current('browserWork.composer.taskErrorFallback'),
        }),
        onSessionResolved: (resolvedId) => {
          sessionIdRef.current = resolvedId;
          setSessionId(resolvedId);
        },
        onRunStatusChange: (running) => {
          if (!running) {
            setLiveStepLabel('');
            if (!suppressAutoExpandRef.current) {
              setComposerExpanded(true);
            }
            suppressAutoExpandRef.current = false;
          }
        },
        onStepsChange: (_steps, latestLabel) => {
          setLiveStepLabel(latestLabel);
        },
        onPendingApprovalChange: (pending) => {
          setPendingApproval(pending);
          setSubmittingAction(false);
          if (pending) {
            setComposerExpanded(true);
          }
        },
        onPendingQuestionChange: (pending) => {
          setPendingQuestion(pending);
          setSubmittingAction(false);
          if (pending) {
            setComposerExpanded(true);
          }
        },
      }),
    [setComposerExpanded],
  );

  const {
    messages,
    setMessages,
    sendMessage,
    stop,
    resumeStream,
    status,
    error: chatError,
    clearError,
  } = useChat<BrowserUIMessage>({
    id: 'browser-work-chat',
    transport,
  });

  const isRunning =
    status === 'submitted' ||
    status === 'streaming' ||
    Boolean(state?.composer.activeRunId) ||
    state?.agentActivity?.status === 'running' ||
    state?.agentActivity?.status === 'paused';
  const isPaused = Boolean(state?.agentActivity?.paused);
  const awaitingUserAction = Boolean(pendingApproval || pendingQuestion);
  const annotations = state?.annotations ?? [];
  const isRecordingActive = Boolean(state?.recording?.active);
  const healProposal = state?.pendingPlaybookHealUpdate ?? null;

  // Derive the single latest turn (identical in spirit to Home Personal Agent's single reply card).
  const latestUserMsg = useMemo(() => [...messages].reverse().find((m) => m.role === 'user') ?? null, [messages]);
  const latestAssistantMsg = useMemo(() => {
    const lastUserIdx = latestUserMsg ? messages.lastIndexOf(latestUserMsg) : -1;
    for (let i = messages.length - 1; i > lastUserIdx; i -= 1) {
      if (messages[i]?.role === 'assistant') return messages[i]!;
    }
    return null;
  }, [messages, latestUserMsg]);

  const latestPrompt = useMemo(() => {
    if (!latestUserMsg) return { text: '', attachedFileNames: [] as string[] };
    const raw = extractMessageText(latestUserMsg);
    const parsed = parsePromptAttachmentsDisplay(raw);
    return { text: parsed.text || raw, attachedFileNames: parsed.attachedFileNames };
  }, [latestUserMsg]);

  const latestReplyText = useMemo(
    () => (latestAssistantMsg ? extractMessageText(latestAssistantMsg) : ''),
    [latestAssistantMsg],
  );
  const latestChainSteps = useMemo(
    () => (latestAssistantMsg ? extractChainSteps(latestAssistantMsg, isRunning) : []),
    [latestAssistantMsg, isRunning],
  );
  const latestExplorationDraft = useMemo(
    () => extractExplorationPlaybookDraft(latestAssistantMsg),
    [latestAssistantMsg],
  );
  const savedExplorationPlaybook = useMemo(() => {
    const draftId = latestExplorationDraft?.playbook.id;
    if (!draftId) return null;
    return state?.playbooks.find((pb) => pb.id === draftId) ?? null;
  }, [latestExplorationDraft?.playbook.id, state?.playbooks]);

  const hasResultCardContent = Boolean(latestReplyText || chatError || awaitingUserAction);
  const showHandoverCapsule =
    Boolean(state?.handover) &&
    (!state?.handover?.tabId || state.handover.tabId === state.activeTabId) &&
    !awaitingUserAction;
  const showRunningCapsule =
    isRunning && !isRecordingActive && !showHandoverCapsule && !awaitingUserAction;
  const showReplyCard =
    !isRecordingActive &&
    !showRunningCapsule &&
    !showHandoverCapsule &&
    (awaitingUserAction || (localExpanded && hasResultCardContent));

  const surfaceMode = isRecordingActive
    ? 'recording'
    : showHandoverCapsule
      ? 'handover'
      : showRunningCapsule
        ? 'running'
        : showReplyCard
          ? 'reply'
          : 'idle';

  // Reuse Home Personal Agent's exact CSS beam (`home-composer-beam.css`):
  // active strictly while actively working (voice uses only WorkbenchVoiceBeam with no duplicate CSS spin).
  const beamId = resolvedTheme === 'dark' ? 'home-composer-dark' : 'home-composer-light';
  const beamActive = showRunningCapsule && !isPaused && !isVoiceActive;
  const showHealBanner =
    Boolean(healProposal) &&
    !isRecordingActive &&
    !showRunningCapsule &&
    !showHandoverCapsule &&
    !awaitingUserAction;
  const isExpandedCard = showReplyCard;
  isExpandedCardRef.current = isExpandedCard;
  const hasVisibleAttachments =
    attachments.length > 0 &&
    !isRecordingActive &&
    !showRunningCapsule &&
    !showHandoverCapsule &&
    !awaitingUserAction;
  const hasAttachmentRow =
    !isRecordingActive &&
    !showRunningCapsule &&
    !showHandoverCapsule &&
    !awaitingUserAction &&
    (annotations.length > 0 || attachments.length > 0 || Boolean(attachmentNotice));
  const isInputBarVisible =
    !isRecordingActive &&
    !showHandoverCapsule &&
    !showRunningCapsule &&
    !awaitingUserAction;
  const hasExplicitNewline = inputText.includes('\n');
  const isMultilineInput = hasExplicitNewline || wrappedMultiline;
  const isStackedComposer = isInputBarVisible && (isMultilineInput || hasAttachmentRow);
  const isStackedSurface = showHealBanner || hasVisibleAttachments || isStackedComposer;
  const beamRadius = isExpandedCard ? '18px' : isStackedSurface ? '22px' : '23px';
  const optionsPopoverOpen = state?.popover === 'composer-options';
  const isFullAccess = state?.composer.approvalMode === 'full_access';
  const floatingGlassVariant = isExpandedCard ? 'launcher' : 'pill';
  const isFocusedGlass =
    !isExpandedCard &&
    (inputFocused ||
      optionsPopoverOpen ||
      dragOver ||
      showRunningCapsule ||
      showHandoverCapsule ||
      isVoiceActive);
  const floatingGlassStyle = useMemo(
    () =>
      getLiquidGlassFloatingStyle(resolvedTheme, floatingGlassVariant, {
        accentRing: dragOver,
      }),
    [dragOver, floatingGlassVariant, resolvedTheme],
  );

  const syncBoundsToMain = useCallback((fullscreenOverride?: boolean) => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const expanded = isExpandedCardRef.current;
    const padX = expanded ? COMPOSER_CARD_PAD_X : COMPOSER_PILL_PAD_X;
    const padY = expanded ? COMPOSER_CARD_PAD_Y : COMPOSER_PILL_PAD_Y;
    // Use the max of layout rect, offsetHeight, and scrollHeight so animations or transient
    // viewport clamping never under-report the card's true height to the native WebContentsView.
    // When the card itself is viewport-clamped (`max-h-full`), add back any height deficit from
    // the clamped reply scroll region (up to REPLY_BODY_MAX_HEIGHT) so expanding the host window
    // or transitioning from compact pill -> expanded card immediately receives full desired height.
    const baseCardHeight = Math.max(Math.ceil(rect.height), el.offsetHeight, el.scrollHeight);
    let replyDeficit = 0;
    const replyBodyEl = replyBodyRef.current;
    if (replyBodyEl) {
      const scrollViewport = replyBodyEl.querySelector<HTMLElement>('.overflow-y-auto');
      const innerContent = scrollViewport?.firstElementChild as HTMLElement | null;
      const naturalReplyHeight = scrollViewport
        ? Math.max(scrollViewport.scrollHeight, innerContent?.scrollHeight ?? 0)
        : replyBodyEl.scrollHeight;
      const desiredReplyHeight = Math.min(REPLY_BODY_MAX_HEIGHT, Math.ceil(naturalReplyHeight));
      const renderedReplyHeight = Math.ceil(replyBodyEl.getBoundingClientRect().height);
      if (desiredReplyHeight > renderedReplyHeight) {
        replyDeficit = desiredReplyHeight - renderedReplyHeight;
      }
    }
    const measuredHeight = baseCardHeight + replyDeficit;
    const measuredWidth = Math.max(Math.ceil(rect.width), el.offsetWidth);
    const height = Math.max(46 + padY, measuredHeight + padY);
    const width = Math.max(360, measuredWidth + padX);
    const fullscreen = fullscreenOverride ?? attachmentPreviewOpenRef.current;
    void window.motusSeed.browserWorkSyncComposerBounds({
      x: 0,
      y: 0,
      width,
      height,
      ...(fullscreen ? { fullscreen: true } : {}),
    });
  }, []);

  const handleAttachmentPreviewOpenChange = useCallback(
    (open: boolean) => {
      attachmentPreviewOpenRef.current = open;
      setAttachmentPreviewOpen(open);
      syncBoundsToMain(open);
    },
    [syncBoundsToMain],
  );

  const loadSessionDetail = useCallback(
    async (targetSessionId: string) => {
      const detail = await window.motusSeed.browserWorkAgentGetSession(targetSessionId);
      if (!detail) return;
      sessionIdRef.current = detail.session_id;
      setSessionId(detail.session_id);
      setLiveStepLabel('');
      setMessages(browserSessionMessagesToUIMessages(detail.messages));
    },
    [setMessages],
  );

  // Hydrate initial state, restore active session turn, and reconnect live run on mount.
  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';

    if (!initializedRef.current) {
      initializedRef.current = true;
      void window.motusSeed
        .browserWorkGetState()
        .then(async (s) => {
          syncStateFromMain(s);
          if (s.composer.activeSessionId) {
            await loadSessionDetail(s.composer.activeSessionId);
          }
          if (s.composer.activeRunId) {
            void resumeStream();
          }
        })
        .catch(() => undefined);
    }

    const unsub = window.motusSeed.subscribe((ev) => {
      if (ev.type === 'browser_work.changed') {
        syncStateFromMain(ev.state);
      }
    });
    return () => unsub();
  }, [loadSessionDetail, resumeStream, syncStateFromMain]);

  useEffect(() => {
    if (prevRunningRef.current && !isRunning) {
      if (!suppressAutoExpandRef.current && hasResultCardContent) {
        setComposerExpanded(true);
      }
      suppressAutoExpandRef.current = false;
    }
    prevRunningRef.current = isRunning;
  }, [hasResultCardContent, isRunning, setComposerExpanded]);

  useEffect(() => {
    if (awaitingUserAction && !localExpanded) {
      setComposerExpanded(true);
    }
  }, [awaitingUserAction, localExpanded, setComposerExpanded]);

  useLayoutEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea || !isInputBarVisible) return;

    if (!isStackedComposer) {
      if (textarea.clientWidth > 100) {
        inlineTextareaWidthRef.current = textarea.clientWidth;
      }
      if (!inputText) {
        textarea.style.minHeight = '';
        textarea.style.height = `${SINGLE_LINE_TEXTAREA_HEIGHT}px`;
        textarea.style.overflowY = 'hidden';
        return;
      }
      textarea.style.minHeight = '0px';
      textarea.style.height = '0px';
      const naturalHeight = textarea.scrollHeight;
      textarea.style.minHeight = '';
      textarea.style.height = `${SINGLE_LINE_TEXTAREA_HEIGHT}px`;
      textarea.style.overflowY = 'hidden';
      if (naturalHeight > INLINE_WRAP_THRESHOLD) {
        setWrappedMultiline(true);
      }
      return;
    }

    if (wrappedMultiline) {
      if (!inputText) {
        setWrappedMultiline(false);
        return;
      }
      if (!hasExplicitNewline) {
        const measuredTextWidth = singleLineMeasureRef.current?.offsetWidth ?? 0;
        const inlineInnerWidth = Math.max(200, (inlineTextareaWidthRef.current || 430) - 12);
        if (measuredTextWidth > 0 && measuredTextWidth < inlineInnerWidth - INLINE_COLLAPSE_HYSTERESIS_PX) {
          setWrappedMultiline(false);
          return;
        }
      }
    }

    const minH = isMultilineInput ? (hasAttachmentRow ? 46 : 52) : 30;
    textarea.style.minHeight = '0px';
    textarea.style.height = '0px';
    const naturalHeight = textarea.scrollHeight;
    textarea.style.minHeight = '';
    const nextHeight =
      naturalHeight > 0
        ? Math.min(STACKED_MAX_TEXTAREA_HEIGHT, Math.max(minH, naturalHeight))
        : minH;
    textarea.style.height = `${nextHeight}px`;
    textarea.style.overflowY = naturalHeight > STACKED_MAX_TEXTAREA_HEIGHT ? 'auto' : 'hidden';

    if (wrappedMultiline && !hasExplicitNewline && (singleLineMeasureRef.current?.offsetWidth ?? 0) === 0 && naturalHeight > 0 && naturalHeight <= INLINE_WRAP_THRESHOLD) {
      setWrappedMultiline(false);
    }
  }, [
    hasAttachmentRow,
    hasExplicitNewline,
    inputText,
    isInputBarVisible,
    isMultilineInput,
    isStackedComposer,
    wrappedMultiline,
  ]);

  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => syncBoundsToMain());
    ro.observe(el);
    const onResize = () => syncBoundsToMain();
    window.addEventListener('resize', onResize);
    syncBoundsToMain();
    const raf = requestAnimationFrame(() => syncBoundsToMain());
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', onResize);
      ro.disconnect();
    };
  }, [
    syncBoundsToMain,
    surfaceMode,
    isExpandedCard,
    isStackedComposer,
    isVoiceActive,
    inputText,
    annotations.length,
    attachments.length,
    attachmentNotice,
    attachmentPreviewOpen,
    latestReplyText.length,
    pendingApproval,
    pendingQuestion,
    chatError,
    showHealBanner,
    healProposal?.id,
    latestExplorationDraft?.playbook.id,
    savedExplorationPlaybook?.id,
    state?.activeTabId,
    state?.composer.visible,
  ]);

  const handleStop = useCallback(() => {
    suppressAutoExpandRef.current = true;
    void stop();
    void transport.cancelActiveRun();
    const cancelRunId = state?.composer.activeRunId || state?.agentActivity?.runId;
    if (cancelRunId) {
      void window.motusSeed.browserWorkAgentCancel(cancelRunId);
    }
    setPendingApproval(null);
    setPendingQuestion(null);
    setLiveStepLabel('');
    setComposerExpanded(false);
    void window.motusSeed.browserWorkFocusOverlay('page');
  }, [setComposerExpanded, state?.agentActivity?.runId, state?.composer.activeRunId, stop, transport]);

  const handleDismissCard = useCallback(() => {
    suppressAutoExpandRef.current = true;
    if (isRunning) handleStop();
    sessionIdRef.current = '';
    setSessionId('');
    setMessages([]);
    setLiveStepLabel('');
    setPendingApproval(null);
    setPendingQuestion(null);
    setAttachments([]);
    setAttachmentNotice('');
    setWrappedMultiline(false);
    clearError();
    setComposerExpanded(false);
    void window.motusSeed.browserWorkFocusOverlay('page');
  }, [clearError, handleStop, isRunning, setComposerExpanded, setMessages]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isShortcutRecordingActive()) return;
      if (e.key === 'Escape') {
        if (isVoiceListening) {
          e.preventDefault();
          if (voice.state === 'listening') {
            void voice.stop();
          } else {
            void voice.cancel();
          }
          return;
        }
        if (showReplyCard) {
          if (document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) {
            return;
          }
          e.preventDefault();
          handleDismissCard();
        }
        return;
      }
      if (
        shortcutBindings.voiceInput &&
        !e.repeat &&
        !isRecordingActive &&
        !showRunningCapsule &&
        !showHandoverCapsule &&
        !awaitingUserAction &&
        matchesShortcut(e, shortcutBindings.voiceInput, window.motusWindow?.platform ?? 'darwin')
      ) {
        e.preventDefault();
        voice.toggle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    awaitingUserAction,
    handleDismissCard,
    isRecordingActive,
    isVoiceListening,
    shortcutBindings.voiceInput,
    showHandoverCapsule,
    showReplyCard,
    showRunningCapsule,
    voice,
  ]);

  const handleToggleOptionsPopover = useCallback(() => {
    const rect = optionsBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    void window.motusSeed.browserWorkOpenPopover('composer-options', {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
    });
  }, []);

  const annotationsPillRef = useRef<HTMLDivElement>(null);
  const handleToggleAnnotationsPreview = useCallback(() => {
    const rect = annotationsPillRef.current?.getBoundingClientRect();
    if (!rect) return;
    void window.motusSeed.browserWorkOpenPopover('annotations-preview', {
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
    });
  }, []);

  const handleFilesSelected = useCallback(async (fileList: FileList | File[]) => {
    if (!fileList || fileList.length === 0) return;
    setAttachmentNotice('');
    try {
      const { items, warnings } = await readWorkbenchAttachmentsFromFiles(fileList, { allowImages: true });
      if (items.length > 0) {
        setAttachments((prev) => [...prev, ...items].slice(0, 12));
      }
      if (warnings.length > 0) {
        setAttachmentNotice(warnings[0] || '');
      }
    } catch {
      setAttachmentNotice(t('browserWork.composer.attachmentReadError'));
    }
  }, [t]);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      event.stopPropagation();
      setDragOver(false);
      if (event.dataTransfer?.files?.length) {
        void handleFilesSelected(event.dataTransfer.files);
      }
    },
    [handleFilesSelected],
  );

  const handleSubmit = async () => {
    if (isRunning) return;
    if (voice.state === 'listening') {
      await voice.stop();
    } else if (voice.state === 'starting') {
      await voice.cancel();
    } else if (voice.state === 'transcribing') {
      return;
    }
    const trimmed = inputTextRef.current.trim();
    const annotationsCount = annotations.length;
    const currentAttachments = attachments;
    if (!trimmed && annotationsCount === 0 && currentAttachments.length === 0) return;

    suppressAutoExpandRef.current = false;
    clearError();
    setAttachmentNotice('');
    markManualEdit();
    inputTextRef.current = '';
    setInputText('');
    setWrappedMultiline(false);
    setAttachments([]);
    setLiveStepLabel(t('browserWork.composer.analyzingPage'));
    setComposerExpanded(false);

    const displayPrompt =
      trimmed ||
      (annotationsCount > 0
        ? t('browserWork.composer.annotationsOnlyPrompt', { count: annotationsCount })
        : t('browserWork.composer.attachmentsOnlyPrompt', { count: currentAttachments.length }));

    const outgoingAttachments = currentAttachments.map((item) => item.attachment);
    const fileParts = attachmentsToFileUIParts(outgoingAttachments);
    await sendMessage(
      fileParts.length > 0 ? { text: displayPrompt, files: fileParts } : { text: displayPrompt },
      {
        body: {
          rawPrompt: trimmed,
          attachments: outgoingAttachments,
          useAnnotations: true,
        },
      },
    );
  };

  const handleTogglePause = () => {
    void window.motusSeed.browserWorkSetAgentPaused(!isPaused);
  };

  const handleApprovalRespond = (decision: CapabilityApprovalDecision) => {
    if (!pendingApproval || submittingAction) return;
    setSubmittingAction(true);
    const { runId, approval } = pendingApproval;
    void window.motusSeed
      .browserWorkAgentResolveApproval({
        runId,
        approvalId: approval.id,
        allowed: decision.allowed,
        ...(decision.allowForRun ? { allowForRun: true } : {}),
        ...(decision.feedback ? { feedback: decision.feedback } : {}),
      })
      .finally(() => {
        setPendingApproval(null);
        setSubmittingAction(false);
        setComposerExpanded(false);
      });
  };

  const handleQuestionSubmit = (answers: BuiltinAgentQuestionResponseItem[]) => {
    if (!pendingQuestion || submittingAction) return;
    setSubmittingAction(true);
    const { runId, question } = pendingQuestion;
    void window.motusSeed
      .browserWorkAgentAnswerQuestion({
        runId,
        questionId: question.question_id,
        answers,
      })
      .finally(() => {
        setPendingQuestion(null);
        setSubmittingAction(false);
        setComposerExpanded(false);
      });
  };

  const handleQuestionSkip = () => {
    if (!pendingQuestion || submittingAction) return;
    setSubmittingAction(true);
    const { runId, question } = pendingQuestion;
    void window.motusSeed
      .browserWorkAgentAnswerQuestion({
        runId,
        questionId: question.question_id,
        answers: [],
        skipped: true,
      })
      .finally(() => {
        setPendingQuestion(null);
        setSubmittingAction(false);
        setComposerExpanded(false);
      });
  };

  // Route http(s) links clicked inside rendered Markdown straight into a new 「代劳」 tab.
  const handleMarkdownLinkClick = (event: MouseEvent<HTMLDivElement>) => {
    const el = event.target instanceof HTMLElement ? event.target : null;
    if (!el) return;
    const anchor = el.closest('a[href]');
    const titledSpan = el.closest('span[title^="http://"], span[title^="https://"]');
    const href = anchor?.getAttribute('href')?.trim() || titledSpan?.getAttribute('title')?.trim() || '';
    if (href.startsWith('http://') || href.startsWith('https://')) {
      event.preventDefault();
      event.stopPropagation();
      void window.motusSeed.browserWorkTabCreate(href, true);
    }
  };

  const activeHeadline = isPaused
    ? t('browserWork.composer.pausedHeadline')
    : liveStepLabel ||
      state?.agentActivity?.stepLabel ||
      t('browserWork.composer.processingTask');

  const latestMeta = latestAssistantMsg?.metadata;

  const cardSurface = (
    <div
      key={surfaceMode}
      ref={cardRef}
      data-beam={beamId}
      data-glass-variant={floatingGlassVariant}
      data-focused={isFocusedGlass ? 'true' : 'false'}
      {...(beamActive ? { 'data-active': '' } : {})}
      style={{ ...floatingGlassStyle, ['--home-composer-radius' as string]: beamRadius }}
      onMouseDown={() => void window.motusSeed.browserWorkFocusOverlay('composer')}
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragOver) setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragOver(false);
        }
      }}
      onDrop={handleDrop}
      className={`home-slot-panel-enter relative flex max-h-full min-h-0 w-full flex-col text-foreground ${
        isExpandedCard
          ? 'max-w-[640px] rounded-[18px]'
          : isStackedSurface
            ? 'max-w-[596px] rounded-[22px]'
            : 'max-w-[596px] rounded-[23px]'
      } ${attachmentPreviewOpen ? 'invisible pointer-events-none' : ''}`}
    >
      {/* Subtle GPU-interpolated focus veil (avoids instant snapping of CSS linear-gradient/shadow counts) */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 z-[1] rounded-[inherit] bg-white/30 ring-1 ring-inset ring-black/[0.09] dark:bg-white/[0.06] dark:ring-white/[0.15] ${
          reducedMotion ? '' : 'transition-opacity duration-200 ease-out'
        } ${isFocusedGlass ? 'opacity-100' : 'opacity-0'}`}
      />
      <div data-beam-bloom="" aria-hidden="true" />

        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleFilesSelected(e.target.files);
            }
            e.target.value = '';
          }}
        />

        {/* Single-Turn Reply / Approval / Question Card (matches Home Personal Agent aesthetic) */}
        {showReplyCard && (
          <>
            {/* Minimal Prompt Header + Single × Dismiss Button */}
            <div className="relative z-[2] flex shrink-0 items-start justify-between gap-3 border-b border-black/[0.06] bg-black/[0.025] px-4 py-2.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
              <div className="min-w-0 flex-1">
                <p className="m-0 line-clamp-2 text-[12.5px] leading-relaxed text-muted-foreground">
                  {latestPrompt.text
                    ? t('browserWork.composer.quotedPrompt', { text: latestPrompt.text })
                    : t('browserWork.composer.brandTitle')}
                </p>
                {latestPrompt.attachedFileNames.length > 0 && (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {latestPrompt.attachedFileNames.map((name, idx) => (
                      <span
                        key={`${name}-${idx}`}
                        className="inline-flex max-w-[180px] items-center gap-1 rounded-md bg-black/[0.045] px-1.5 py-0.5 text-[10.5px] text-muted-foreground dark:bg-white/[0.08]"
                      >
                        <Paperclip size={9.5} className="shrink-0 opacity-75" />
                        <span className="truncate">{name}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <Tooltip content={t('browserWork.composer.closeEsc')} side="top">
                <button
                  type="button"
                  aria-label={t('browserWork.common.close')}
                  onClick={handleDismissCard}
                  className="-mr-1 -mt-0.5 grid size-[26px] shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.10]"
                >
                  <X size={14} />
                </button>
              </Tooltip>
            </div>

            {/* Reply Body (hidden when purely awaiting approval/question with no text yet) */}
            {(!awaitingUserAction || Boolean(latestReplyText || chatError)) && (
              <div
                ref={replyBodyRef}
                onClick={handleMarkdownLinkClick}
                className="relative z-[2] flex max-h-[340px] min-h-0 shrink flex-col [&_span[title^='http']]:cursor-pointer"
              >
                <Conversation className="min-h-0 flex-1">
                  <ConversationContent className="space-y-2 px-4 py-3 text-[13.5px]">
                    {latestChainSteps.length > 0 && (
                      <ChainOfThought
                        steps={latestChainSteps}
                        isStreaming={false}
                        startedAt={latestMeta?.startedAt}
                        durationMs={latestMeta?.durationMs}
                        pausedMs={latestMeta?.pausedMs}
                        pausedAt={latestMeta?.pausedAt ?? null}
                      />
                    )}
                    {latestReplyText && <MessageResponse streaming={false}>{latestReplyText}</MessageResponse>}
                    {chatError && (
                      <div className="rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive">
                        {chatError.message || t('browserWork.composer.runErrorFallback')}
                      </div>
                    )}
                  </ConversationContent>
                  <ConversationScrollButton />
                </Conversation>
              </div>
            )}

            {/* Embedded Human-First Approval Card */}
            {pendingApproval && (
              <div
                className={`relative z-[2] min-h-0 shrink overflow-y-auto ${
                  latestReplyText || chatError
                    ? 'border-t border-border/60 bg-muted/15 dark:bg-white/[0.02]'
                    : ''
                }`}
              >
                <WorkbenchCapabilityApprovalCard
                  approval={pendingApproval.approval}
                  embedded
                  compact
                  submitting={submittingAction}
                  resolvedTheme={resolvedTheme}
                  onRespond={handleApprovalRespond}
                  onStop={handleStop}
                />
              </div>
            )}

            {/* Embedded Interactive Clarification Question Card */}
            {!pendingApproval && pendingQuestion && (
              <div
                className={`relative z-[2] min-h-0 shrink overflow-y-auto ${latestReplyText || chatError ? 'border-t border-border/60' : ''}`}
              >
                <WorkbenchQuestionCard
                  question={pendingQuestion.question}
                  compact
                  submitting={submittingAction}
                  onSubmit={handleQuestionSubmit}
                  onSkip={handleQuestionSkip}
                  onStop={handleStop}
                />
              </div>
            )}

            {/* A-3: Exploration -> 0-Token Playbook Promotion Strip */}
            {!awaitingUserAction && !isRunning && !chatError && latestExplorationDraft && (
              <div
                data-testid="browser-exploration-playbook-bar"
                className="relative z-[2] flex shrink-0 items-center justify-between gap-2.5 border-t border-black/[0.06] px-4 py-2 text-[12px] dark:border-white/[0.08]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {savedExplorationPlaybook ? (
                    <Check size={13.5} className="shrink-0 text-success" />
                  ) : (
                    <Sparkles size={13.5} className="shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {savedExplorationPlaybook ? (
                      <>
                        {t('browserWork.composer.savedAsPlaybook')}
                        <span className="ml-1 font-medium text-foreground">
                          {t('browserWork.composer.quotedName', {
                            name: savedExplorationPlaybook.name,
                          })}
                        </span>
                      </>
                    ) : (
                      t('browserWork.composer.rememberStepsPrompt', {
                        count: latestExplorationDraft.playbook.steps.length,
                      })
                    )}
                  </span>
                </div>
                {savedExplorationPlaybook ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      void window.motusSeed.browserWorkPlaybookRun({
                        playbookId: savedExplorationPlaybook.id,
                      });
                    }}
                    className="h-7 px-2.5 text-[11.5px]"
                  >
                    <Play size={10} className="fill-current" />
                    <span>{t('browserWork.composer.runAgain')}</span>
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    data-testid="browser-save-exploration-playbook"
                    disabled={openingDraftSave}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={() => {
                      setOpeningDraftSave(true);
                      void window.motusSeed
                        .browserWorkPlaybookOpenDraft({
                          playbook: latestExplorationDraft.playbook,
                          yaml: latestExplorationDraft.yaml,
                        })
                        .catch((err) => {
                          toast.error(
                            err instanceof Error
                              ? err.message
                              : t('browserWork.composer.openSaveDraftFailed'),
                          );
                        })
                        .finally(() => setOpeningDraftSave(false));
                    }}
                    className="h-7 px-2.5 text-[11.5px]"
                  >
                    {openingDraftSave && <Loader2 size={11} className="animate-spin" />}
                    <span>{t('browserWork.composer.saveAsPlaybook')}</span>
                  </Button>
                )}
              </div>
            )}
          </>
        )}

        {/* Gentle Self-Healing Locator Update Strip (one-click write-back into saved YAML playbook) */}
        {showHealBanner && healProposal && (
          <div className="relative z-[2] flex shrink-0 items-center justify-between gap-2.5 rounded-t-[17px] border-b border-black/[0.06] px-3.5 py-2 text-[12px] dark:border-white/[0.08]">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Sparkles size={13.5} className="shrink-0 text-muted-foreground" />
              <Tooltip
                content={t('browserWork.composer.healBannerTooltip', {
                  name: healProposal.playbook_name,
                })}
                side="top"
              >
                <div className="min-w-0 flex-1 truncate text-muted-foreground">
                  <span className="font-medium text-foreground">
                    {t('browserWork.composer.quotedName', { name: healProposal.playbook_name })}
                  </span>
                  <span>
                    {(() => {
                      const first = healProposal.changes[0];
                      const prevLabel = first?.previous_locator?.name || first?.previous_locator?.fallback_css;
                      const nextLabel = first?.updated_locator?.name || first?.updated_locator?.fallback_css;
                      if (prevLabel && nextLabel && prevLabel !== nextLabel) {
                        return t('browserWork.composer.healLocatorChanged', {
                          prev: prevLabel,
                          next: nextLabel,
                        });
                      }
                      return t('browserWork.composer.healChangesCount', {
                        count: healProposal.changes.length,
                      });
                    })()}
                  </span>
                </div>
              </Tooltip>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={applyingHeal}
                onClick={() => void window.motusSeed.browserWorkPlaybookHealDismiss()}
                className="h-7 px-2 text-[11.5px] text-muted-foreground hover:text-foreground"
              >
                {t('browserWork.composer.healDismissShort')}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={applyingHeal}
                onClick={() => {
                  setApplyingHeal(true);
                  void window.motusSeed
                    .browserWorkPlaybookHealApply(healProposal.id)
                    .finally(() => setApplyingHeal(false));
                }}
                className="h-7 px-2.5 text-[11.5px]"
              >
                {applyingHeal && <Loader2 size={11} className="animate-spin" />}
                <span>{t('browserWork.composer.healApplyShort')}</span>
              </Button>
            </div>
          </div>
        )}

        {/* Attached Annotation & Local File Tray (reuses canonical WorkbenchAttachmentTray) */}
        {hasAttachmentRow && (
          <div
            className={`relative z-[2] flex shrink-0 flex-col gap-2 px-3.5 pb-0.5 ${
              attachments.length > 0 ? 'pt-3' : 'pt-2.5'
            } ${showReplyCard || showHealBanner ? 'border-t border-black/[0.06] dark:border-white/[0.08]' : ''}`}
          >
              {attachments.length > 0 && (
                <WorkbenchAttachmentTray
                  attachments={attachments}
                  onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
                  onPreviewOpenChange={handleAttachmentPreviewOpenChange}
                  size="sm"
                />
              )}
              {(annotations.length > 0 || attachmentNotice) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {annotations.length > 0 && (
                    <CanvasAnnotationsSummaryPill
                      ref={annotationsPillRef}
                      count={annotations.length}
                      onClick={handleToggleAnnotationsPreview}
                      onClearAll={() => void window.motusSeed.browserWorkClearAnnotations()}
                    />
                  )}
                  {attachmentNotice && (
                    <span className="text-[11.5px] text-amber-600 dark:text-amber-400">{attachmentNotice}</span>
                  )}
                </div>
              )}
            </div>
          )}

        {/* Bottom Control Bar: Handover Capsule / Running Capsule / Follow-up & Idle Input */}
        {isRecordingActive ? null : showHandoverCapsule && state?.handover ? (
          <div className="relative z-[2] flex min-h-[46px] shrink-0 items-center gap-2.5 py-[7px] pr-[7px] pl-4">
            <span className="inline-flex size-[7px] shrink-0 rounded-full bg-amber-500" />
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
              {state.handover.message || t('browserWork.composer.handoverDefaultMessage')}
            </span>
            <button
              type="button"
              onClick={() => void window.motusSeed.browserWorkResumeHandover()}
              className="inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full bg-amber-500 px-3.5 text-[12px] font-medium text-zinc-950 transition-colors hover:bg-amber-400"
            >
              {t('browserWork.composer.handoverResume')}
            </button>
            <Tooltip content={t('browserWork.composer.stopAndTakeover')} side="top">
              <button
                type="button"
                aria-label={t('browserWork.composer.stopAndTakeover')}
                onClick={handleStop}
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90"
              >
                <Square size={10.5} className="fill-current" />
              </button>
            </Tooltip>
          </div>
        ) : showRunningCapsule ? (
          <div className="relative z-[2] flex min-h-[46px] shrink-0 items-center gap-2 py-[7px] pr-[7px] pl-4">
            <span
              aria-hidden="true"
              className={`size-[7px] shrink-0 rounded-full ${
                isPaused
                  ? 'bg-amber-500'
                  : reducedMotion
                    ? 'bg-foreground/55'
                    : 'animate-pulse bg-foreground/55'
              }`}
            />
            <div className="flex min-w-0 flex-1 items-center overflow-hidden text-[13px] font-medium leading-[20px]">
              {!isPaused && !reducedMotion ? (
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={activeHeadline}
                    initial={{ opacity: 0, y: 2 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -2 }}
                    transition={{ duration: 0.16, ease: 'easeOut' }}
                    className="flex min-w-0 flex-1 items-center"
                  >
                    <ShimmerText
                      text={activeHeadline}
                      color="var(--muted-foreground)"
                      shineColor="var(--foreground)"
                      speed={1.8}
                      delay={0.3}
                      className="min-w-0 truncate leading-[20px]"
                    />
                  </motion.span>
                </AnimatePresence>
              ) : (
                <span className="block min-w-0 truncate leading-[20px] text-foreground/90">{activeHeadline}</span>
              )}
            </div>
            <Tooltip
              content={
                isPaused ? t('browserWork.composer.handBackRun') : t('browserWork.composer.takeOverRun')
              }
              side="top"
            >
              <button
                type="button"
                aria-label={
                  isPaused ? t('browserWork.composer.handBackRun') : t('browserWork.composer.takeOverRun')
                }
                onClick={handleTogglePause}
                className={
                  isPaused
                    ? 'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-amber-500 px-3.5 text-[12px] font-medium text-zinc-950 transition-colors hover:bg-amber-400'
                    : 'inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 text-[12px] font-medium text-primary-foreground transition-opacity hover:opacity-90'
                }
              >
                {isPaused ? <Play size={11} className="fill-current" /> : <Hand size={12} />}
                <span>
                  {isPaused
                    ? t('browserWork.composer.handBackShort')
                    : t('browserWork.composer.takeOverActionShort')}
                </span>
              </button>
            </Tooltip>
            <Tooltip content={t('browserWork.composer.stopTask')} side="top">
              <button
                type="button"
                aria-label={t('browserWork.composer.stopTask')}
                onClick={handleStop}
                className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-black/[0.06] text-foreground/80 transition-colors hover:bg-black/[0.11] hover:text-foreground dark:bg-white/[0.10] dark:hover:bg-white/[0.18]"
              >
                <Square size={10} className="fill-current" />
              </button>
            </Tooltip>
          </div>
        ) : !awaitingUserAction ? (
          <div
            data-composer-layout={isStackedComposer ? 'stacked' : 'inline'}
            className={`relative z-[2] grid shrink-0 grid-cols-[auto_1fr_auto] items-center gap-x-1 p-[7px] ${
              isStackedComposer ? 'gap-y-1.5' : 'min-h-[46px]'
            } ${showReplyCard && !hasAttachmentRow ? 'border-t border-black/[0.06] dark:border-white/[0.08]' : ''}`}
          >
            <div
              className={`flex items-center ${
                isStackedComposer ? 'col-start-1 row-start-2' : 'col-start-1 row-start-1'
              }`}
            >
              <Tooltip content={t('browserWork.composer.attachTooltip')} side="top">
                <button
                  type="button"
                  aria-label={t('browserWork.composer.attachAria')}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.10]"
                >
                  <Paperclip size={15} strokeWidth={1.85} />
                </button>
              </Tooltip>
            </div>

            <textarea
              ref={textareaRef}
              rows={1}
              value={inputText}
              placeholder={
                showReplyCard
                  ? t('browserWork.composer.placeholderFollowUp')
                  : annotations.length > 0
                    ? t('browserWork.composer.placeholderAnnotations')
                    : attachments.length > 0
                      ? t('browserWork.composer.placeholderAttachments')
                      : t('browserWork.composer.placeholderDefault')
              }
              onFocus={() => setInputFocused(true)}
              onBlur={() => setInputFocused(false)}
              onChange={(e) => {
                markManualEdit();
                setInputText(e.target.value);
              }}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData?.files ?? []);
                if (files.length > 0) {
                  e.preventDefault();
                  void handleFilesSelected(files);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              className={`min-w-0 resize-none bg-transparent text-[13.5px] leading-[20px] text-foreground outline-none placeholder:text-muted-foreground/75 ${
                isStackedComposer
                  ? `col-span-3 row-start-1 w-full px-[9px] [scrollbar-width:thin] ${
                      hasAttachmentRow ? 'pt-1 pb-0.5' : 'pt-2 pb-1'
                    }`
                  : 'col-start-2 row-start-1 h-[32px] min-h-[32px] overflow-hidden px-1.5 py-[6px]'
              }`}
            />

            <div
              className={`flex items-center gap-1 ${
                isStackedComposer ? 'col-start-3 row-start-2 justify-self-end' : 'col-start-3 row-start-1'
              }`}
            >
              <Tooltip
                content={optionsPopoverOpen ? '' : t('browserWork.composer.optionsTooltip')}
                side="top"
              >
                <button
                  ref={optionsBtnRef}
                  type="button"
                  aria-label={t('browserWork.composer.optionsTooltip')}
                  aria-haspopup="menu"
                  aria-expanded={optionsPopoverOpen}
                  onClick={handleToggleOptionsPopover}
                  className={`relative inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors ${
                    optionsPopoverOpen
                      ? 'bg-black/[0.07] text-foreground dark:bg-white/[0.12]'
                      : 'text-muted-foreground hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.10]'
                  }`}
                >
                  <SlidersHorizontal size={14.5} strokeWidth={1.85} />
                  {isFullAccess && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-amber-500"
                    />
                  )}
                </button>
              </Tooltip>

              <Tooltip
                content={
                  isVoiceActive
                    ? t('browserWork.composer.voiceStop')
                    : t('browserWork.composer.voiceStart')
                }
                side="top"
              >
                <button
                  type="button"
                  disabled={isVoiceTranscribing}
                  aria-pressed={isVoiceListening}
                  aria-label={
                    isVoiceActive
                      ? t('browserWork.composer.voiceStop')
                      : t('browserWork.composer.voiceStart')
                  }
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (voice.state === 'idle') {
                      const el = textareaRef.current;
                      if (el && document.activeElement !== el) {
                        el.focus();
                        el.setSelectionRange(el.value.length, el.value.length);
                      }
                    }
                    voice.toggle();
                  }}
                  className={`inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors disabled:opacity-45 ${
                    isVoiceListening
                      ? 'bg-rose-500/12 text-rose-600 hover:bg-rose-500/20 dark:bg-rose-500/20 dark:text-rose-400 dark:hover:bg-rose-500/28'
                      : 'text-muted-foreground hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.10]'
                  }`}
                >
                  {voice.state === 'starting' || isVoiceTranscribing ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : voice.state === 'listening' ? (
                    <Square size={10} className="fill-current" strokeWidth={0} />
                  ) : (
                    <Mic size={15} strokeWidth={1.85} />
                  )}
                </button>
              </Tooltip>

              <Tooltip content={t('browserWork.composer.send')} side="top">
                <span className="inline-flex shrink-0">
                  <button
                    type="button"
                    aria-label={t('browserWork.composer.send')}
                    disabled={
                      !inputText.trim() &&
                      !voice.interimText.trim() &&
                      annotations.length === 0 &&
                      attachments.length === 0
                    }
                    onClick={() => void handleSubmit()}
                    className="inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-all hover:opacity-88 active:scale-95 disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <ArrowUp size={15} strokeWidth={2.2} />
                  </button>
                </span>
              </Tooltip>
            </div>
          </div>
        ) : null}
    </div>
  );

  if (isRecordingActive) {
    return null;
  }

  return (
    <div
      className={`flex h-screen w-screen items-end justify-center bg-transparent pt-9 ${
        isExpandedCard ? 'px-8 pb-8' : 'px-6 pb-5'
      }`}
    >
      {wrappedMultiline && !hasExplicitNewline && inputText && (
        <span
          ref={singleLineMeasureRef}
          aria-hidden="true"
          className="pointer-events-none invisible fixed -top-[9999px] left-0 whitespace-pre text-[13.5px] leading-[20px]"
        >
          {inputText}
        </span>
      )}
      {isVoiceActive ? (
        <WorkbenchVoiceBeam
          active={isVoiceListening}
          processing={isVoiceTranscribing}
          levelRef={voice.levelRef}
          theme={resolvedTheme}
          reducedMotion={reducedMotion}
          type="pill"
          roundedClassName={
            isExpandedCard ? 'rounded-[18px]' : isStackedSurface ? 'rounded-[22px]' : 'rounded-[23px]'
          }
          className={`flex max-h-full min-h-0 flex-col ${isExpandedCard ? 'w-full max-w-[640px]' : 'w-full max-w-[596px]'}`}
        >
          {cardSurface}
        </WorkbenchVoiceBeam>
      ) : (
        cardSurface
      )}
    </div>
  );
}

/**
 * Rendered inside the middle transparent WebContentsView (`#/browser-overlay/composer`).
 * Mirrors Home Personal Agent's calm single-card philosophy & shared animations (`data-beam`,
 * `.home-slot-panel-enter`, `ShimmerText`): compact pill while idle/running/handover,
 * and one clean single-turn Markdown reply/approval card on completion (`×` or `Esc` to dismiss).
 */
export function BrowserComposerOverlay() {
  const [themePreference, setThemePreference] = useState<SeedThemePreference>('system');
  const [themeBindings, setThemeBindings] = useState<SeedThemeBindings | undefined>(undefined);
  const [toolDisplayNames, setToolDisplayNames] = useState<Record<string, SeedLocalizedText> | undefined>(undefined);
  const [toolMeta, setToolMeta] = useState<Record<string, SeedAgentToolMeta> | undefined>(undefined);
  const [plugins, setPlugins] = useState<SeedInstalledPlugin[] | undefined>(undefined);
  const { resolvedTheme } = useTheme(themePreference, { bindings: themeBindings, plugins });

  useEffect(() => {
    const applySnapshot = (snap?: {
      themePreference?: SeedThemePreference;
      themeBindings?: SeedThemeBindings;
      agentToolDisplayNames?: Record<string, SeedLocalizedText>;
      agentToolMeta?: Record<string, SeedAgentToolMeta>;
      plugins?: SeedInstalledPlugin[];
    }) => {
      if (!snap) return;
      if (snap.themePreference) setThemePreference(snap.themePreference);
      if (snap.themeBindings !== undefined) setThemeBindings(snap.themeBindings);
      if (snap.agentToolDisplayNames) setToolDisplayNames(snap.agentToolDisplayNames);
      if (snap.agentToolMeta) setToolMeta(snap.agentToolMeta);
      if (snap.plugins) setPlugins(snap.plugins);
    };

    void window.motusSeed.snapshot().then(applySnapshot).catch(() => undefined);
    const unsub = window.motusSeed.subscribe((ev) => {
      if (ev.type === 'snapshot.changed') {
        applySnapshot(ev.snapshot);
      }
    });
    return () => unsub();
  }, []);

  return (
    <PluginToolDisplayNamesProvider
      displayNames={toolDisplayNames}
      toolMeta={toolMeta}
      plugins={plugins}
    >
      <BrowserComposerOverlayInner resolvedTheme={resolvedTheme} />
    </PluginToolDisplayNamesProvider>
  );
}

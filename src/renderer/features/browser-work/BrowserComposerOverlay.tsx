import { useChat } from '@ai-sdk/react';
import type { DynamicToolUIPart } from 'ai';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  FileText,
  Loader2,
  Mic,
  Paperclip,
  Pause,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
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
import { ShimmerText } from '../../components/Shimmer';
import {
  isShortcutRecordingActive,
  matchesShortcut,
  useKeyboardShortcuts,
} from '../../hooks/use-keyboard-shortcuts';
import { useReducedMotion } from '../../hooks/use-reduced-motion';
import { useTheme } from '../../hooks/use-theme';
import { LiveVoiceWave } from '../home/HomePersonalInline';
import {
  ChainOfThought,
  Conversation,
  ConversationContent,
  ConversationScrollButton,
  MessageResponse,
  type ChainOfThoughtStep,
} from '../workbench/ai-elements';
import { PluginToolDisplayNamesProvider } from '../workbench/ai-elements/tool-presentation';
import {
  appendVoiceTranscript,
  formatVoiceDuration,
  useWorkbenchVoice,
} from '../workbench/use-workbench-voice';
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
import { PlaybookStepThumbnail } from './PlaybookStepThumbnail';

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

function extractMessageText(msg: BrowserUIMessage): string {
  return msg.parts
    .filter((p): p is { type: 'text'; text: string } => p.type === 'text' && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
}

function BrowserComposerOverlayInner({
  resolvedTheme,
}: {
  resolvedTheme: 'light' | 'dark';
}) {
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
  const [dragOver, setDragOver] = useState(false);
  const [draftName, setDraftName] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftYamlText, setDraftYamlText] = useState('');
  const [yamlEdited, setYamlEdited] = useState(false);
  const [showYamlEditor, setShowYamlEditor] = useState(false);
  const [saveWithSnapshots, setSaveWithSnapshots] = useState(true);
  const [previewDraftStepId, setPreviewDraftStepId] = useState<string | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [applyingHeal, setApplyingHeal] = useState(false);
  const lastDraftIdRef = useRef<string | null>(null);

  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;
  const inputTextRef = useRef(inputText);
  inputTextRef.current = inputText;
  const cardRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const optionsBtnRef = useRef<HTMLButtonElement>(null);
  const initializedRef = useRef(false);
  const suppressAutoExpandRef = useRef(false);
  const prevRunningRef = useRef(false);
  const lastMainExpandedRef = useRef<boolean | null>(null);

  const voice = useWorkbenchVoice({
    onTranscript: (text) => {
      setInputText(appendVoiceTranscript(inputTextRef.current, text));
      requestAnimationFrame(() => {
        textareaRef.current?.focus();
      });
    },
  });
  const isVoiceListening = voice.state === 'starting' || voice.state === 'listening';
  const isVoiceTranscribing = voice.state === 'transcribing';
  const isVoiceMode = isVoiceListening || isVoiceTranscribing;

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
    const nextDraft = !next.recording?.active ? (next.recording?.draftPlaybook ?? null) : null;
    const nextDraftId = nextDraft?.id ?? null;
    if (nextDraftId !== lastDraftIdRef.current) {
      lastDraftIdRef.current = nextDraftId;
      if (nextDraft) {
        setDraftName(nextDraft.name);
        setDraftDesc(nextDraft.description || '');
        setDraftYamlText(next.recording?.draftYaml || '');
        setYamlEdited(false);
        setShowYamlEditor(false);
        setSaveWithSnapshots(true);
        setPreviewDraftStepId(null);
        setSavingDraft(false);
        setDraftError('');
      }
    }
  }, []);

  const transport = useMemo(
    () =>
      new ElectronBrowserChatTransport({
        getSessionId: () => sessionIdRef.current,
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
    state?.agentActivity?.status === 'running';
  const isPaused = Boolean(state?.agentActivity?.paused);
  const awaitingUserAction = Boolean(pendingApproval || pendingQuestion);
  const annotations = state?.annotations ?? [];
  const isRecordingActive = Boolean(state?.recording?.active);
  const draftPlaybook = !isRecordingActive ? (state?.recording?.draftPlaybook ?? null) : null;
  const showPlaybookDraftCard = Boolean(draftPlaybook);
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

  const hasResultCardContent = Boolean(latestReplyText || chatError || awaitingUserAction);
  const showHandoverCapsule = Boolean(state?.handover) && !awaitingUserAction;
  const showRunningCapsule =
    isRunning && !isRecordingActive && !showPlaybookDraftCard && !showHandoverCapsule && !awaitingUserAction;
  const showReplyCard =
    !isRecordingActive &&
    !showPlaybookDraftCard &&
    !showRunningCapsule &&
    !showHandoverCapsule &&
    (awaitingUserAction || (localExpanded && hasResultCardContent));

  const surfaceMode = isRecordingActive
    ? 'recording'
    : showPlaybookDraftCard
      ? 'playbook-draft'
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
  const beamActive = showRunningCapsule && !isPaused && !isVoiceMode;
  const showHealBanner =
    Boolean(healProposal) &&
    !isRecordingActive &&
    !showPlaybookDraftCard &&
    !showRunningCapsule &&
    !showHandoverCapsule &&
    !awaitingUserAction;
  const isExpandedCard = showReplyCard || showPlaybookDraftCard;
  const beamRadius = isExpandedCard || showHealBanner ? '18px' : '24px';
  const optionsPopoverOpen = state?.popover === 'composer-options';
  const isFullAccess = state?.composer.approvalMode === 'full_access';

  const syncBoundsToMain = useCallback(() => {
    const el = cardRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const height = Math.max(96, Math.ceil(rect.height) + 48);
    const width = Math.max(360, Math.ceil(rect.width) + 48);
    void window.motusSeed.browserWorkSyncComposerBounds({ x: 0, y: 0, width, height });
  }, []);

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

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => syncBoundsToMain());
    ro.observe(el);
    syncBoundsToMain();
    const raf = requestAnimationFrame(() => syncBoundsToMain());
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [
    syncBoundsToMain,
    surfaceMode,
    annotations.length,
    attachments.length,
    latestReplyText.length,
    pendingApproval,
    pendingQuestion,
    chatError,
    state?.recording?.steps.length,
    showYamlEditor,
    showPlaybookDraftCard,
    previewDraftStepId,
    showHealBanner,
    healProposal?.id,
  ]);

  const handleStop = useCallback(() => {
    suppressAutoExpandRef.current = true;
    void stop();
    void transport.cancelActiveRun();
    if (state?.composer.activeRunId) {
      void window.motusSeed.browserWorkAgentCancel(state.composer.activeRunId);
    }
    setPendingApproval(null);
    setPendingQuestion(null);
    setLiveStepLabel('');
    setComposerExpanded(false);
    void window.motusSeed.browserWorkFocusOverlay('page');
  }, [setComposerExpanded, state?.composer.activeRunId, stop, transport]);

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
    clearError();
    setComposerExpanded(false);
    void window.motusSeed.browserWorkFocusOverlay('page');
  }, [clearError, handleStop, isRunning, setComposerExpanded, setMessages]);

  const handleSavePlaybookDraft = useCallback(async () => {
    if (!draftPlaybook || savingDraft) return;
    const trimmedName = draftName.trim();
    if (!trimmedName && !yamlEdited) {
      setDraftError('请先给剧本起一个容易辨认的名字。');
      return;
    }
    setSavingDraft(true);
    setDraftError('');
    try {
      if (yamlEdited) {
        await window.motusSeed.browserWorkPlaybookSave({
          playbook: { ...draftPlaybook, name: trimmedName || draftPlaybook.name },
          yaml: draftYamlText,
          includeSnapshots: saveWithSnapshots,
        });
      } else {
        await window.motusSeed.browserWorkPlaybookSave({
          playbook: {
            ...draftPlaybook,
            name: trimmedName,
            description: draftDesc.trim() || draftPlaybook.description,
          },
          includeSnapshots: saveWithSnapshots,
        });
      }
      void window.motusSeed.browserWorkFocusOverlay('page');
    } catch (err) {
      setDraftError(err instanceof Error ? err.message : '保存剧本失败，请检查 YAML 格式。');
    } finally {
      setSavingDraft(false);
    }
  }, [draftDesc, draftName, draftPlaybook, draftYamlText, saveWithSnapshots, savingDraft, yamlEdited]);

  const handleDiscardPlaybookDraft = useCallback(() => {
    void window.motusSeed.browserWorkRecordingCancel();
    void window.motusSeed.browserWorkFocusOverlay('page');
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isShortcutRecordingActive()) return;
      if (e.key === 'Escape') {
        if (isVoiceListening) {
          e.preventDefault();
          void voice.cancel();
          return;
        }
        if (showPlaybookDraftCard) {
          e.preventDefault();
          handleDiscardPlaybookDraft();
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
        !showPlaybookDraftCard &&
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
    handleDiscardPlaybookDraft,
    handleDismissCard,
    isRecordingActive,
    isVoiceListening,
    shortcutBindings.voiceInput,
    showHandoverCapsule,
    showPlaybookDraftCard,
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
      setAttachmentNotice('读取附件失败，请重试。');
    }
  }, []);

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
    const trimmed = inputText.trim();
    const annotationsCount = annotations.length;
    const currentAttachments = attachments;
    if ((!trimmed && annotationsCount === 0 && currentAttachments.length === 0) || isRunning) return;

    suppressAutoExpandRef.current = false;
    clearError();
    setAttachmentNotice('');
    setInputText('');
    setAttachments([]);
    setLiveStepLabel('正在分析页面…');
    setComposerExpanded(false);

    const displayPrompt =
      trimmed ||
      (annotationsCount > 0
        ? `已附加 ${annotationsCount} 条页面批注，请按批注要求处理当前网页。`
        : `请结合我上传的 ${currentAttachments.length} 个文件在当前网页协助处理。`);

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

  // Route http(s) links clicked inside rendered Markdown straight into a new 「跑腿」 tab.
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
    ? '已暂停，你可以先操作页面'
    : liveStepLabel || state?.agentActivity?.stepLabel || '正在处理网页任务…';

  const latestMeta = latestAssistantMsg?.metadata;

  const cardSurface = (
    <div
      key={surfaceMode}
      ref={cardRef}
      data-beam={beamId}
      {...(beamActive ? { 'data-active': '' } : {})}
      style={{ ['--home-composer-radius' as string]: beamRadius }}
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
      className={`home-slot-panel-enter relative flex w-full flex-col border bg-card text-foreground transition-colors dark:bg-[#14171d] ${
        dragOver
          ? 'border-blue-500 ring-2 ring-blue-500/25'
          : isExpandedCard
            ? 'border-border/80'
            : isRecordingActive
              ? 'border-red-500/35 dark:border-red-400/35'
              : 'border-black/[0.1] focus-within:border-black/[0.2] dark:border-white/[0.12] dark:focus-within:border-white/[0.24]'
      } ${
        isExpandedCard
          ? 'max-w-[656px] rounded-[18px] shadow-[0_12px_32px_rgba(0,0,0,0.14),0_2px_6px_rgba(0,0,0,0.06)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.55)]'
          : showHealBanner
            ? 'max-w-[596px] rounded-[18px] shadow-[0_8px_26px_rgba(0,0,0,0.11),0_1px_4px_rgba(0,0,0,0.05)] dark:shadow-[0_12px_30px_rgba(0,0,0,0.55)]'
            : 'max-w-[596px] rounded-[24px] shadow-[0_6px_22px_rgba(0,0,0,0.09),0_1px_4px_rgba(0,0,0,0.05)] dark:shadow-[0_10px_28px_rgba(0,0,0,0.55)]'
      }`}
    >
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

        {/* Teach-by-Demonstration: Distilled YAML Playbook Review & Save Card */}
        {showPlaybookDraftCard && draftPlaybook && (
          <>
            <div className="relative z-[2] flex shrink-0 items-center justify-between gap-3 border-b border-border/65 bg-muted/30 px-4 py-2.5 dark:bg-white/[0.025]">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex size-2 shrink-0 rounded-full bg-emerald-500" />
                <span className="truncate text-[13px] font-semibold text-foreground">
                  带我做一遍 · 确认保存跑腿剧本
                </span>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                    draftPlaybook.risk_level === 'external_impact'
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      : draftPlaybook.risk_level === 'write'
                        ? 'bg-blue-500/12 text-blue-700 dark:text-blue-300'
                        : 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  }`}
                >
                  {draftPlaybook.risk_level === 'external_impact'
                    ? '含提交/发送'
                    : draftPlaybook.risk_level === 'write'
                      ? '含页面写入'
                      : '只读抓取'}
                </span>
              </div>
              <button
                type="button"
                title="放弃此次录制 (Esc)"
                aria-label="放弃"
                onClick={handleDiscardPlaybookDraft}
                className="-mr-1 grid size-[26px] shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X size={14} />
              </button>
            </div>

            <div className="relative z-[2] max-h-[430px] space-y-2.5 overflow-y-auto px-4 py-3 text-[13px]">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-[11.5px] font-medium text-muted-foreground">剧本名称</span>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="例如：每日抓取 ERP 待发货订单"
                    className="h-8 rounded-lg border border-input/80 bg-background px-2.5 text-[13px] text-foreground outline-none focus:border-foreground/40"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-[11.5px] font-medium text-muted-foreground">用途说明（供小黑与工作台识别）</span>
                  <input
                    type="text"
                    value={draftDesc}
                    onChange={(e) => setDraftDesc(e.target.value)}
                    placeholder="简述这个流程做什么、产出什么数据"
                    className="h-8 rounded-lg border border-input/80 bg-background px-2.5 text-[13px] text-foreground outline-none focus:border-foreground/40"
                  />
                </label>
              </div>

              {(draftPlaybook.inputs.length > 0 ||
                draftPlaybook.outputs.length > 0 ||
                draftPlaybook.steps.some((s) => s.action === 'handover_login')) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {draftPlaybook.inputs.map((param) => (
                    <span
                      key={param.key}
                      className="inline-flex items-center gap-1 rounded-full border border-border/75 bg-muted/60 px-2 py-0.5 text-[11px] text-foreground/85"
                    >
                      <span className="text-muted-foreground">参数</span>
                      <code className="font-mono text-[10.5px]">{`{{${param.key}}}`}</code>
                    </span>
                  ))}
                  {draftPlaybook.outputs.map((out) => (
                    <span
                      key={out.key}
                      className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-700 dark:text-emerald-300"
                    >
                      <span>输出 · {out.kind === 'file' ? '下载文件' : out.kind === 'table' ? '结构化表格' : '文本/回执'}</span>
                    </span>
                  ))}
                  {draftPlaybook.steps.some((s) => s.action === 'handover_login') && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-blue-500/25 bg-blue-500/10 px-2 py-0.5 text-[11px] text-blue-700 dark:text-blue-300">
                      <ShieldCheck size={11.5} />
                      <span>密码已脱敏隔离，回放时由你安全登录</span>
                    </span>
                  )}
                </div>
              )}

              <div className="rounded-xl border border-border/65 bg-muted/25 px-3 py-2.5">
                <div className="mb-2 flex items-center justify-between gap-2 text-[11.5px] font-medium text-muted-foreground">
                  <span>已提纯自动化步骤（共 {draftPlaybook.steps.length} 步）</span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowYamlEditor((prev) => !prev);
                      setPreviewDraftStepId(null);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] text-foreground/75 transition-colors hover:text-foreground"
                  >
                    <Code2 size={12} />
                    <span>{showYamlEditor ? '收起 YAML' : '查看 / 编辑 YAML'}</span>
                    {showYamlEditor ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                  </button>
                </div>
                {!showYamlEditor ? (
                  (() => {
                    const draftSnapshots = state?.recording?.snapshots ?? {};
                    const hasAnySnapshot = Object.values(draftSnapshots).some(
                      (s) => Boolean(s.data_url || s.redacted_reason),
                    );
                    const zoomedStep = previewDraftStepId
                      ? draftPlaybook.steps.find((s) => s.id === previewDraftStepId) ?? null
                      : null;
                    return (
                      <div className="space-y-2">
                        {zoomedStep && (
                          <div className="rounded-xl border border-border/75 bg-background p-2">
                            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11.5px]">
                              <span className="truncate font-medium text-foreground">
                                {zoomedStep.intent}
                              </span>
                              <button
                                type="button"
                                onClick={() => setPreviewDraftStepId(null)}
                                className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                              >
                                <X size={12} />
                              </button>
                            </div>
                            <PlaybookStepThumbnail
                              step={zoomedStep}
                              snapshot={draftSnapshots[zoomedStep.id]}
                              size="lg"
                            />
                          </div>
                        )}
                        {hasAnySnapshot ? (
                          <div className="flex gap-2 overflow-x-auto pb-1">
                            {draftPlaybook.steps.map((step, idx) => {
                              const snap = draftSnapshots[step.id];
                              const activeZoom = previewDraftStepId === step.id;
                              return (
                                <button
                                  key={step.id}
                                  type="button"
                                  onClick={() =>
                                    setPreviewDraftStepId((prev) => (prev === step.id ? null : step.id))
                                  }
                                  className={`flex w-[144px] shrink-0 cursor-pointer flex-col gap-1.5 rounded-xl border bg-background p-1.5 text-left transition-all ${
                                    activeZoom
                                      ? 'border-foreground/45 ring-1 ring-foreground/20'
                                      : 'border-border/70 hover:border-foreground/25'
                                  }`}
                                >
                                  <PlaybookStepThumbnail step={step} snapshot={snap} size="sm" />
                                  <div className="flex items-start gap-1 px-0.5">
                                    <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums text-muted-foreground">
                                      {String(idx + 1).padStart(2, '0')}
                                    </span>
                                    <span
                                      className="line-clamp-2 min-w-0 flex-1 text-[11px] leading-snug text-foreground/90"
                                      title={step.intent}
                                    >
                                      {step.intent}
                                    </span>
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <ol className="m-0 max-h-[140px] space-y-1 overflow-y-auto p-0 text-[12px]">
                            {draftPlaybook.steps.map((step, idx) => (
                              <li key={step.id} className="flex items-start gap-2 text-foreground/90">
                                <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-[10px] font-semibold tabular-nums text-foreground/75">
                                  {idx + 1}
                                </span>
                                <span className="min-w-0 flex-1 leading-snug">{step.intent}</span>
                              </li>
                            ))}
                          </ol>
                        )}
                        {hasAnySnapshot && (
                          <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-[11.5px] text-muted-foreground select-none">
                            <input
                              type="checkbox"
                              checked={saveWithSnapshots}
                              onChange={(e) => setSaveWithSnapshots(e.target.checked)}
                              className="size-3.5 rounded border-border accent-foreground"
                            />
                            <span>
                              随剧本保存步骤快照图（独立伴生文件，随时可一键清除）
                            </span>
                          </label>
                        )}
                      </div>
                    );
                  })()
                ) : (
                  <textarea
                    value={draftYamlText}
                    onChange={(e) => {
                      setDraftYamlText(e.target.value);
                      setYamlEdited(true);
                    }}
                    spellCheck={false}
                    rows={10}
                    className="w-full resize-y rounded-lg border border-input/75 bg-background p-2.5 font-mono text-[11.5px] leading-relaxed text-foreground outline-none focus:border-foreground/40"
                  />
                )}
              </div>

              {draftError && (
                <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[12px] text-destructive">
                  {draftError}
                </div>
              )}
            </div>

            <div className="relative z-[2] flex items-center justify-between gap-2 border-t border-border/60 px-4 py-2.5">
              <span className="truncate text-[11.5px] text-muted-foreground">
                保存后可在跑腿首页一键运行，或在工作台通过 @ 引用
              </span>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={savingDraft}
                  onClick={handleDiscardPlaybookDraft}
                  className="inline-flex h-8 cursor-pointer items-center rounded-full border border-border/80 px-3.5 text-[12.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                >
                  放弃
                </button>
                <button
                  type="button"
                  disabled={savingDraft}
                  onClick={() => void handleSavePlaybookDraft()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 text-[12.5px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
                >
                  {savingDraft && <Loader2 size={12.5} className="animate-spin" />}
                  <span>保存剧本</span>
                </button>
              </div>
            </div>
          </>
        )}

        {/* Single-Turn Reply / Approval / Question Card (matches Home Personal Agent aesthetic) */}
        {showReplyCard && (
          <>
            {/* Minimal Prompt Header + Single × Dismiss Button */}
            <div className="relative z-[2] flex shrink-0 items-start justify-between gap-3 border-b border-border/65 bg-muted/30 px-4 py-2.5 dark:bg-white/[0.025]">
              <div className="min-w-0 flex-1">
                <p className="m-0 line-clamp-2 text-[12.5px] leading-relaxed text-muted-foreground">
                  {latestPrompt.text ? `「${latestPrompt.text}」` : '小黑跑腿'}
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
              <button
                type="button"
                title="关闭 (Esc)"
                aria-label="关闭"
                onClick={handleDismissCard}
                className="-mr-1 -mt-0.5 grid size-[26px] shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X size={14} />
              </button>
            </div>

            {/* Reply Body (hidden when purely awaiting approval/question with no text yet) */}
            {(!awaitingUserAction || Boolean(latestReplyText || chatError)) && (
              <div
                onClick={handleMarkdownLinkClick}
                className="relative z-[2] flex max-h-[340px] min-h-0 flex-col [&_span[title^='http']]:cursor-pointer"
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
                        {chatError.message || '执行遇到问题，请重试。'}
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
                className={`relative z-[2] ${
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
              <div className={`relative z-[2] ${latestReplyText || chatError ? 'border-t border-border/60' : ''}`}>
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
          </>
        )}

        {/* Gentle Self-Healing Locator Update Strip (one-click write-back into saved YAML playbook) */}
        {showHealBanner && healProposal && (
          <div className="relative z-[2] flex items-center justify-between gap-2.5 rounded-t-[17px] border-b border-border/60 bg-blue-500/[0.06] px-3.5 py-2 text-[12px] dark:bg-blue-400/[0.09]">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Sparkles size={13.5} className="shrink-0 text-blue-600 dark:text-blue-400" />
              <div
                className="min-w-0 flex-1 truncate text-foreground/90"
                title={`「${healProposal.playbook_name}」检测到页面改版并已自动绕过，点击右侧按钮将新定位写回剧本`}
              >
                <span className="font-medium">「{healProposal.playbook_name}」</span>
                <span className="text-muted-foreground">
                  {(() => {
                    const first = healProposal.changes[0];
                    const prevLabel = first?.previous_locator?.name || first?.previous_locator?.fallback_css;
                    const nextLabel = first?.updated_locator?.name || first?.updated_locator?.fallback_css;
                    if (prevLabel && nextLabel && prevLabel !== nextLabel) {
                      return ` 定位已变（${prevLabel} → ${nextLabel}）`;
                    }
                    return ` 有 ${healProposal.changes.length} 处定位已自愈，可写回剧本`;
                  })()}
                </span>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={applyingHeal}
                onClick={() => void window.motusSeed.browserWorkPlaybookHealDismiss()}
                className="inline-flex h-6.5 cursor-pointer items-center rounded-full px-2.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.08]"
              >
                暂不
              </button>
              <button
                type="button"
                disabled={applyingHeal}
                onClick={() => {
                  setApplyingHeal(true);
                  void window.motusSeed
                    .browserWorkPlaybookHealApply(healProposal.id)
                    .finally(() => setApplyingHeal(false));
                }}
                className="inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-full bg-foreground px-3 text-[11.5px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {applyingHeal && <Loader2 size={11} className="animate-spin" />}
                <span>更新剧本</span>
              </button>
            </div>
          </div>
        )}

        {/* Attached Annotation & Local File Pills Strip */}
        {!isRecordingActive &&
          !showPlaybookDraftCard &&
          !showRunningCapsule &&
          !showHandoverCapsule &&
          !awaitingUserAction &&
          (annotations.length > 0 || attachments.length > 0 || attachmentNotice) && (
            <div className="relative z-[2] flex flex-wrap items-center gap-1.5 border-t border-border/50 px-3.5 pt-2.5 pb-1">
              {annotations.length > 0 && (
                <CanvasAnnotationsSummaryPill
                  ref={annotationsPillRef}
                  count={annotations.length}
                  onClick={handleToggleAnnotationsPreview}
                  onClearAll={() => void window.motusSeed.browserWorkClearAnnotations()}
                />
              )}
              {attachments.map((item) => (
                <span
                  key={item.id}
                  className="inline-flex max-w-[220px] items-center gap-1.5 rounded-full border border-border/75 bg-muted/65 px-2.5 py-1 text-[12px] text-foreground"
                >
                  {item.previewUrl ? (
                    <img src={item.previewUrl} alt="" className="h-4 w-4 shrink-0 rounded object-cover" />
                  ) : (
                    <FileText size={12} className="shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate">{item.attachment.name}</span>
                  <button
                    type="button"
                    aria-label="移除附件"
                    onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== item.id))}
                    className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full hover:bg-foreground/10"
                  >
                    <X size={10.5} />
                  </button>
                </span>
              ))}
              {attachmentNotice && (
                <span className="text-[11.5px] text-amber-600 dark:text-amber-400">{attachmentNotice}</span>
              )}
            </div>
          )}

        {/* Bottom Control Bar: Handover Capsule / Running Capsule / Follow-up & Idle Input */}
        {isRecordingActive || showPlaybookDraftCard ? null : showHandoverCapsule && state?.handover ? (
          <div className="relative z-[2] flex min-h-[46px] items-center gap-2.5 px-4 py-2">
            <span className="inline-flex size-[7px] shrink-0 rounded-full bg-amber-500" />
            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
              {state.handover.message || '请完成登录或验证，完成后将自动继续'}
            </span>
            <button
              type="button"
              onClick={() => void window.motusSeed.browserWorkResumeHandover()}
              className="inline-flex h-7 shrink-0 items-center rounded-full bg-amber-500 px-3 text-[12px] font-medium text-zinc-950 transition-colors hover:bg-amber-400"
            >
              我已完成，继续
            </button>
            <button
              type="button"
              title="停止并接管"
              aria-label="停止并接管"
              onClick={handleStop}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90"
            >
              <Square size={10.5} className="fill-current" />
            </button>
          </div>
        ) : showRunningCapsule ? (
          <div className="relative z-[2] flex min-h-[46px] items-center gap-2.5 px-4 py-2">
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
            <div className="min-w-0 flex-1 overflow-hidden text-[13px] font-medium leading-snug">
              {!isPaused && !reducedMotion ? (
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span
                    key={activeHeadline}
                    initial={{ opacity: 0, y: 2 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -2 }}
                    transition={{ duration: 0.16, ease: 'easeOut' }}
                    className="block truncate"
                  >
                    <ShimmerText
                      text={activeHeadline}
                      color="var(--muted-foreground)"
                      shineColor="var(--foreground)"
                      speed={1.8}
                      delay={0.3}
                      className="truncate"
                    />
                  </motion.span>
                </AnimatePresence>
              ) : (
                <span className="block truncate text-foreground/90">{activeHeadline}</span>
              )}
            </div>
            <button
              type="button"
              title={isPaused ? '继续执行' : '暂停执行'}
              aria-label={isPaused ? '继续执行' : '暂停执行'}
              onClick={handleTogglePause}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-border/75 bg-muted/50 px-2.5 text-[12px] font-medium text-foreground/80 transition-colors hover:bg-muted hover:text-foreground"
            >
              {isPaused ? <Play size={11} className="fill-current" /> : <Pause size={11} />}
              <span>{isPaused ? '继续' : '暂停'}</span>
            </button>
            <button
              type="button"
              title="停止并接管网页"
              aria-label="停止并接管网页"
              onClick={handleStop}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full bg-foreground px-3 text-[12px] font-medium text-background transition-opacity hover:opacity-90"
            >
              <Square size={9.5} className="fill-current" />
              <span>接管</span>
            </button>
          </div>
        ) : !awaitingUserAction ? (
          isVoiceMode ? (
            <div
              className={`relative z-[2] flex min-h-[46px] items-center gap-2.5 px-4 py-2 ${
                showReplyCard ? 'border-t border-border/60' : ''
              }`}
            >
              {isVoiceListening && <LiveVoiceWave levelRef={voice.levelRef} active={isVoiceListening} />}
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                {isVoiceTranscribing
                  ? '正在识别语音…'
                  : voice.state === 'starting'
                    ? '正在打开麦克风…'
                    : '正在聆听，说完点右侧确认…'}
              </span>
              <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-muted-foreground">
                {formatVoiceDuration(voice.durationSec)}
              </span>
              <button
                type="button"
                title="取消语音输入 (Esc)"
                aria-label="取消语音输入"
                onClick={() => void voice.cancel()}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <X size={14} strokeWidth={2} />
              </button>
              <button
                type="button"
                title="完成语音输入"
                aria-label="完成语音输入"
                disabled={isVoiceTranscribing || voice.state === 'starting'}
                onClick={() => void voice.stop()}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-88 disabled:opacity-45"
              >
                {isVoiceTranscribing || voice.state === 'starting' ? (
                  <Loader2 size={13.5} className="animate-spin" />
                ) : (
                  <Check size={14} strokeWidth={2.3} />
                )}
              </button>
            </div>
          ) : (
            <div
              className={`relative z-[2] flex min-h-[46px] items-center gap-1.5 px-3.5 py-2 ${
                showReplyCard ? 'border-t border-border/60' : ''
              }`}
            >
              <button
                type="button"
                title="上传本地文件或图片"
                aria-label="上传本地文件或图片"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Paperclip size={15} strokeWidth={1.9} />
              </button>

              <textarea
                ref={textareaRef}
                rows={1}
                value={inputText}
                placeholder={
                  showReplyCard
                    ? '继续追问或交代下一步…'
                    : annotations.length > 0
                      ? '结合批注告诉小黑怎么处理…'
                      : attachments.length > 0
                        ? '告诉小黑怎么用这些文件处理当前网页…'
                        : '告诉小黑在这个网页上帮你做什么…'
                }
                onChange={(e) => setInputText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSubmit();
                  }
                }}
                className="max-h-24 min-w-0 flex-1 resize-none bg-transparent px-1 py-1 text-[13.5px] leading-snug text-foreground outline-none placeholder:text-muted-foreground/75"
              />

              <button
                ref={optionsBtnRef}
                type="button"
                title="模型与操作权限"
                aria-label="模型与操作权限"
                aria-haspopup="menu"
                aria-expanded={optionsPopoverOpen}
                onClick={handleToggleOptionsPopover}
                className={`relative inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition-colors ${
                  optionsPopoverOpen
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <SlidersHorizontal size={14.5} strokeWidth={1.85} />
                {isFullAccess && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 size-1.5 rounded-full bg-amber-500"
                  />
                )}
              </button>

              <button
                type="button"
                title="语音输入"
                aria-label="语音输入"
                onClick={() => void voice.start()}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <Mic size={15} strokeWidth={1.85} />
              </button>

              <button
                type="button"
                title="发送给小黑"
                aria-label="发送给小黑"
                disabled={!inputText.trim() && annotations.length === 0 && attachments.length === 0}
                onClick={() => void handleSubmit()}
                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-all hover:opacity-88 active:scale-95 disabled:opacity-30"
              >
                <ArrowUp size={15} strokeWidth={2.2} />
              </button>
            </div>
          )
        ) : null}
    </div>
  );

  if (isRecordingActive) {
    return null;
  }

  return (
    <div className="flex h-screen w-screen items-end justify-center bg-transparent px-6 pt-6 pb-6">
      {isVoiceMode ? (
        <WorkbenchVoiceBeam
          active={isVoiceListening}
          processing={isVoiceTranscribing}
          levelRef={voice.levelRef}
          theme={resolvedTheme}
          reducedMotion={reducedMotion}
          type="pill"
          roundedClassName={isExpandedCard ? 'rounded-[18px]' : 'rounded-[24px]'}
          className={isExpandedCard ? 'w-full max-w-[656px]' : 'w-full max-w-[596px]'}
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

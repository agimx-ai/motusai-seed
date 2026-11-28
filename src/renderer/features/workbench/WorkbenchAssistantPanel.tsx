import { useChat } from '@ai-sdk/react';
import {
  AlertTriangle,
  ArrowUp,
  Bot,
  Brain,
  ChevronDown,
  Crosshair,
  Database,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Minus,
  Paperclip,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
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
} from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useReducedMotion,
} from '@motus-ai/seed-sdk/react';
import type { BuiltinAgentModelSummary, WorkbenchAssistantProfile } from '../../../shared/agent-runtime';
import type {
  WorkbenchBuildAttachment,
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
} from '../../../shared/contracts';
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
import {
  ChainOfThought,
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
  Message,
  MessageContent,
  MessageResponse,
  Suggestions,
  type ChainOfThoughtStep,
} from './ai-elements';
import { WORKBENCH_COMPOSER_SPRING } from './WorkbenchNewHero';
import {
  encodePromptWithCanvasSelection,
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
import { workbenchSidebar } from './workbench-sidebar-store';

export type WorkbenchPendingPrompt = {
  id: string;
  text: string;
  model?: string;
  attachments?: WorkbenchBuildAttachment[];
  stylePrompt?: string;
  /** Open the glassmorphic conversation popover automatically (defaults to false for Hero creation so canvas stays unobstructed). */
  autoOpen?: boolean;
};

type WorkbenchAssistantPanelProps = {
  appId: string;
  appName?: string;
  profile?: WorkbenchAssistantProfile;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectMode?: boolean;
  onToggleSelectMode?: () => void;
  canvasSelection?: WorkbenchCanvasSelection | null;
  onClearSelection?: () => void;
  onSubmitWithSelection?: (selection: WorkbenchCanvasSelection | null) => void;
  onAgentActivity?: (event: WorkbenchAgentActivityEvent) => void;
  aiActivity?: WorkbenchCanvasAiActivity | null;
  pendingPrompt?: WorkbenchPendingPrompt | null;
  onPendingPromptConsumed?: (id: string) => void;
  onRunFinished?: (profile: WorkbenchAssistantProfile) => void;
  /** True while the initial app is being scaffolded/created before `appId` is ready to run chat. */
  scaffolding?: boolean;
};

export function WorkbenchAssistantPanel({
  appId,
  appName,
  profile = 'workbench-build',
  open,
  onOpenChange,
  selectMode = false,
  onToggleSelectMode,
  canvasSelection = null,
  onClearSelection,
  onSubmitWithSelection,
  onAgentActivity,
  aiActivity = null,
  pendingPrompt,
  onPendingPromptConsumed,
  onRunFinished,
  scaffolding = false,
}: WorkbenchAssistantPanelProps) {
  const isCopilot = profile === 'workbench-copilot';
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const [input, setInput] = useState('');
  const [models, setModels] = useState<BuiltinAgentModelSummary[]>([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [resetting, setResetting] = useState(false);
  const [plusMenuOpen, setPlusMenuOpen] = useState(false);
  const [attachments, setAttachments] = useState<WorkbenchAttachmentDraft[]>([]);
  const [selectedDatasets, setSelectedDatasets] = useState<WorkbenchDatasetCatalogItem[]>([]);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionMatch, setMentionMatch] = useState<ActiveMentionMatch | null>(null);
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [datasetCatalog, setDatasetCatalog] = useState<WorkbenchDatasetCatalogResult | null>(null);
  const [datasetLoading, setDatasetLoading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const plusMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const appIdRef = useRef(appId);
  appIdRef.current = appId;
  const profileRef = useRef<WorkbenchAssistantProfile>(profile);
  profileRef.current = profile;
  const modelRef = useRef(selectedModel);
  modelRef.current = selectedModel;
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
        onRunStatusChange: (targetAppId, running) => workbenchSidebar.setAppRunning(targetAppId, running),
        onRunFinished: (_finishedAppId, finishedProfile) => onRunFinishedRef.current?.(finishedProfile),
        onAgentActivity: (event) => onAgentActivityRef.current?.(event),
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
  const activeModel = resolveActiveAgentModel(models, selectedModel);
  const supportsVision = modelSupportsImageInput(activeModel);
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

  // Focus pill input when a canvas element gets selected
  useEffect(() => {
    if (canvasSelection) {
      textareaRef.current?.focus();
    }
  }, [canvasSelection]);

  // Close + menu on outside click / Escape
  useEffect(() => {
    if (!plusMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!plusMenuRef.current?.contains(event.target as Node)) setPlusMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPlusMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [plusMenuOpen]);

  const loadSessionHistory = useCallback(
    async (targetAppId: string, targetProfile: WorkbenchAssistantProfile, reset = false) => {
      if (!targetAppId) return;
      try {
        const session = await window.motusSeed.workbenchBuildSession({
          appId: targetAppId,
          ...(targetProfile !== 'workbench-build' ? { profile: targetProfile } : {}),
          ...(reset ? { reset: true } : {}),
        });
        if (appIdRef.current !== targetAppId || profileRef.current !== targetProfile) return;
        setMessages(sessionMessagesToUIMessages(session.messages));
        if (!reset && session.run?.status === 'running') {
          workbenchSidebar.setAppRunning(targetAppId, true);
          void resumeStream();
        } else {
          workbenchSidebar.setAppRunning(targetAppId, false);
        }
      } catch {
        // Ignore transient session load issues when no model is configured yet.
      }
    },
    [resumeStream, setMessages],
  );

  useEffect(() => {
    setPlusMenuOpen(false);
    setMentionOpen(false);
    void loadSessionHistory(appId, profile);
  }, [appId, loadSessionHistory, profile]);

  useEffect(() => {
    void window.motusSeed
      .agentSettingsSnapshot()
      .then((snap) => setModels(snap.models ?? []))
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
    setPlusMenuOpen(false);
    clearError();
    try {
      await loadSessionHistory(appId, profile, true);
    } finally {
      setResetting(false);
    }
  };

  const handleSubmitText = (text: string) => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0 && selectedDatasets.length === 0) || busy || !appId) return;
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
        : isCopilot
          ? '请读取我上传的文件内容，并在当前工作台中按需协助查数或填报。'
          : '请参考我上传的附件来调整当前工作台。');
    const encoded = isCopilot ? rawPrompt : encodePromptWithCanvasSelection(rawPrompt, canvasSelection);
    const outgoingAttachments: WorkbenchBuildAttachment[] = [
      ...attachments.map((item) => item.attachment),
      ...selectedDatasets.map(datasetItemToAttachment),
    ];
    const fileParts = attachmentsToFileUIParts(outgoingAttachments);
    if (!isCopilot) onSubmitWithSelection?.(canvasSelection ?? null);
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

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) {
      if (appId) void transport.cancelActiveRun(appId, profile);
      void stop();
      return;
    }
    handleSubmitText(input);
  };

  const suggestions = isCopilot
    ? [
        '汇总当前工作台核心指标与关键明细',
        '排查当前数据中的异常波动或偏差 ≥30% 项',
        '帮我核对并总结目前未保存的草稿变更',
      ]
    : [
        t('workbench.builder.suggestions.dashboard'),
        t('workbench.builder.suggestions.filter'),
        t('workbench.builder.suggestions.form'),
      ];

  const stickKey = `${messages.length}:${messages.at(-1)?.parts.length ?? 0}:${
    messages
      .at(-1)
      ?.parts.map((p) => (p.type === 'text' || p.type === 'reasoning' ? p.text.length : p.type))
      .join(',') ?? ''
  }`;

  const liveStepLabel =
    aiActivity?.label?.trim() ||
    (busy ? (isCopilot ? '业务助手正在处理…' : t('workbench.canvas.cursorThinking')) : '');

  const hasText = input.trim().length > 0;
  const placeholder = isCopilot
    ? '提问查数，或拖入 Excel / 文档让我代填…'
    : canvasSelection
      ? t('workbench.canvas.placeholderSelected', { label: canvasSelection.label })
      : t('workbench.canvas.pillPlaceholder');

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
        <Select
          value={selectedModel || '__default__'}
          onValueChange={(val) => setSelectedModel(val === '__default__' ? '' : val)}
          disabled={busy}
        >
          <SelectTrigger
            size="sm"
            aria-label={t('workbench.builder.defaultModel')}
            className="h-7 w-auto max-w-[160px] rounded-full border-transparent bg-transparent px-2 text-[11px] text-muted-foreground shadow-none hover:bg-muted/70 hover:text-foreground"
          >
            <SelectValue placeholder={t('workbench.builder.defaultModel')}>
              {selectedModel ? activeModel?.name || activeModel?.id : t('workbench.builder.defaultModel')}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__default__">{t('workbench.builder.defaultModel')}</SelectItem>
            {models.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="truncate">{m.name || m.id}</span>
                  {modelSupportsImageInput(m) ? (
                    <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      <ImageIcon size={10} />
                      {t('workbench.hero.visionModelTag')}
                    </span>
                  ) : (
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                      {t('workbench.hero.textOnlyModelTag')}
                    </span>
                  )}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      <button
        type="button"
        onClick={() => void handleReset()}
        disabled={busy || resetting}
        title={t('workbench.builder.reset')}
        aria-label={t('workbench.builder.reset')}
        className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
      >
        <RotateCcw size={13} />
      </button>
    </>
  );

  const conversationBody = (

            <Conversation stickKey={stickKey}>
              <ConversationContent>
                {messages.length === 0 ? (
                  <ConversationEmptyState
                    icon={<Sparkles size={16} />}
                    title={isCopilot ? '工作台业务助手已就绪' : t('workbench.builder.emptyTitle')}
                    description={
                      isCopilot
                        ? '可直接提问查数、聚合统计，或拖入 Excel/CSV/文档让我代为筛选或填入草稿。'
                        : t('workbench.builder.emptyHint')
                    }
                  >
                    <Suggestions items={suggestions} onSelect={handleSubmitText} disabled={busy} />
                  </ConversationEmptyState>
                ) : (
                  messages.map((message, messageIndex) => {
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
                          {parsed.selectionLabel && (
                            <span className="inline-flex max-w-[85%] items-center gap-1 rounded-full border border-[#007aff]/25 bg-[#007aff]/10 px-2 py-0.5 text-[10.5px] font-medium text-[#007aff] dark:text-[#0a84ff]">
                              <Crosshair size={10} className="shrink-0" />
                              <span className="truncate">{parsed.selectionLabel}</span>
                            </span>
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
                      | { kind: 'text'; id: string; text: string; streaming: boolean };
                    const segments: RenderSegment[] = [];

                    message.parts.forEach((part, partIndex) => {
                      const isLastPart = partIndex === message.parts.length - 1;
                      if (part.type === 'reasoning' || part.type === 'dynamic-tool') {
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
                            ) : (
                              <MessageResponse key={seg.id} streaming={seg.streaming}>
                                {seg.text}
                              </MessageResponse>
                            ),
                          )}
                        </MessageContent>
                      </Message>
                    );
                  })
                )}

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
              </ConversationContent>
              <ConversationScrollButton label={t('workbench.builder.scrollToBottom')} />
            </Conversation>
  );

  const attachmentChipsContent = (
    <>
      {!isCopilot && canvasSelection && (
        <div className="inline-flex max-w-[min(560px,calc(100%-1rem))] items-center gap-1.5 rounded-full border border-[#007aff]/30 bg-card/95 px-3 py-1 text-[11.5px] font-medium text-[#007aff] shadow-sm backdrop-blur-md dark:border-[#0a84ff]/35 dark:text-[#0a84ff]">
          <Crosshair size={12} className="shrink-0" />
          <span className="truncate">{canvasSelection.label}</span>
          {onClearSelection && (
            <button
              type="button"
              onClick={onClearSelection}
              className="ml-0.5 rounded-full p-0.5 text-[#007aff]/80 transition-colors hover:bg-[#007aff]/15 hover:text-[#007aff] dark:text-[#0a84ff]"
              aria-label="Clear selection"
            >
              <X size={11} />
            </button>
          )}
        </div>
      )}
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

  const plusMenuPopover = plusMenuOpen ? (
    <div className="absolute bottom-11 left-0 z-40 w-56 rounded-xl border border-border bg-card/98 p-1.5 shadow-xl backdrop-blur-xl">
      <button
        type="button"
        onClick={() => {
          setPlusMenuOpen(false);
          fileInputRef.current?.click();
        }}
        disabled={busy}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-40"
      >
        <Paperclip size={13} />
        <span>{supportsVision ? t('workbench.hero.attachFiles') : t('workbench.hero.attachTextFiles')}</span>
      </button>
      <button
        type="button"
        onClick={() => {
          setPlusMenuOpen(false);
          setMentionMatch(null);
          setMentionActiveIndex(0);
          setMentionOpen(true);
          if (!datasetCatalog && !datasetLoading) void loadDatasetCatalog(false);
          textareaRef.current?.focus();
        }}
        disabled={busy}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-40"
      >
        <Database size={13} />
        <span>{t('workbench.mention.pickDataset')}</span>
      </button>
      <div className="my-1 border-t border-border" />
      {models.length > 0 && (
        <div className="px-2 py-1.5">
          <div className="mb-1 text-[10.5px] font-medium text-muted-foreground">{t('workbench.builder.defaultModel')}</div>
          <Select
            value={selectedModel || '__default__'}
            onValueChange={(val) => {
              setSelectedModel(val === '__default__' ? '' : val);
              setPlusMenuOpen(false);
            }}
            disabled={busy}
          >
            <SelectTrigger size="sm" className="h-8 w-full text-xs">
              <SelectValue placeholder={t('workbench.builder.defaultModel')}>
                {selectedModel ? activeModel?.name || activeModel?.id : t('workbench.builder.defaultModel')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default__">{t('workbench.builder.defaultModel')}</SelectItem>
              {models.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  <span className="flex w-full items-center justify-between gap-2">
                    <span className="truncate">{m.name || m.id}</span>
                    {modelSupportsImageInput(m) ? (
                      <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        <ImageIcon size={10} />
                        {t('workbench.hero.visionModelTag')}
                      </span>
                    ) : (
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {t('workbench.hero.textOnlyModelTag')}
                      </span>
                    )}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {models.length > 0 && <div className="my-1 border-t border-border" />}
      <button
        type="button"
        onClick={() => void handleReset()}
        disabled={busy || resetting}
        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted disabled:opacity-40"
      >
        <RotateCcw size={13} />
        <span>{t('workbench.builder.reset')}</span>
      </button>
    </div>
  ) : null;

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
      onKeyDown={(event) => {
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
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault();
          if (!busy) handleSubmitText(input);
        }
      }}
      placeholder={placeholder}
      className={
        isCopilot
          ? 'max-h-24 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-[13px] leading-5 text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-50'
          : 'max-h-28 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-[13.5px] leading-5 text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-50'
      }
    />
  );

  const mentionPopoverEl = (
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
  );

  // Use Mode (`workbench-copilot`): Bottom-Right Circular Launcher (Closed) <-> Integrated Corner Card (Open)
  if (isCopilot) {
    return (
      <div
        className={
          open
            ? 'pointer-events-none absolute right-4 bottom-4 z-30 flex flex-col items-end'
            : 'pointer-events-none absolute right-5 bottom-5 z-30 flex items-center justify-end'
        }
      >
        <AnimatePresence mode="wait" initial={false}>
          {open ? (
            <motion.aside
              key="workbench-copilot-card"
              aria-label="工作台业务助手"
              initial={reducedMotion ? false : { opacity: 0, y: 12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={reducedMotion ? undefined : { opacity: 0, y: 10, scale: 0.96 }}
              transition={{ duration: reducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
              style={{ transformOrigin: 'bottom right' }}
              className={`pointer-events-auto relative flex h-[min(560px,calc(100vh-120px))] w-[min(420px,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl border bg-card/95 shadow-[0_24px_64px_-16px_rgba(0,0,0,0.34)] backdrop-blur-xl transition-colors dark:bg-card/94 ${
                dragActive ? 'border-[#007aff]/60' : 'border-border/85'
              }`}
            >
              {/* Integrated Corner Header */}
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/65 px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2">
                  <MessageCircle size={14} className="shrink-0 text-muted-foreground" />
                  <span className="truncate text-[13px] font-medium text-foreground">
                    {appName || '工作台业务助手'}
                  </span>
                  <span className="shrink-0 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                    业务助手
                  </span>
                  {busy && (
                    <Loader2 size={12} className="shrink-0 animate-spin text-emerald-600 dark:text-emerald-400" />
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  {headerModelAndReset}
                  <button
                    type="button"
                    onClick={() => onOpenChange(false)}
                    title="收起"
                    aria-label="收起"
                    className="grid h-7 w-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <Minus size={15} />
                  </button>
                </div>
              </div>

              {/* Scrollable Conversation Area */}
              {conversationBody}

              {/* Integrated Footer Composer */}
              <form
                onSubmit={handleFormSubmit}
                onPaste={handlePaste}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`relative shrink-0 border-t border-border/65 bg-background/35 px-2.5 py-2 transition-colors ${
                  dragActive ? 'bg-[#007aff]/[0.05]' : ''
                }`}
              >
                {hiddenFileInput}
                {(attachments.length > 0 || selectedDatasets.length > 0 || imageBlockedByModel) && (
                  <div className="mb-1.5 flex flex-wrap items-center gap-1">{attachmentChipsContent}</div>
                )}

                <div className="flex items-center gap-1.5">
                  <div className="relative flex shrink-0 items-center" ref={plusMenuRef}>
                    <button
                      type="button"
                      onClick={() => setPlusMenuOpen((prev) => !prev)}
                      disabled={busy}
                      aria-label={t('workbench.hero.moreOptions')}
                      aria-expanded={plusMenuOpen}
                      className="grid h-8 w-8 cursor-pointer place-items-center rounded-full text-foreground/75 transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                    >
                      <Plus size={16} strokeWidth={2} />
                    </button>
                    {plusMenuPopover}
                  </div>

                  {composerTextarea}

                  {busy ? (
                    <button
                      type="submit"
                      title={t('workbench.builder.stop')}
                      aria-label={t('workbench.builder.stop')}
                      className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full bg-foreground text-background shadow-xs transition-opacity hover:opacity-90"
                    >
                      <Square size={11} fill="currentColor" strokeWidth={0} />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={(!hasText && attachments.length === 0 && selectedDatasets.length === 0) || !appId || imageBlockedByModel}
                      title={t('workbench.builder.send')}
                      aria-label={t('workbench.builder.send')}
                      className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition-all ${
                        (hasText || attachments.length > 0 || selectedDatasets.length > 0) && appId && !imageBlockedByModel
                          ? 'cursor-pointer bg-foreground text-background shadow-xs hover:opacity-90'
                          : 'bg-muted text-muted-foreground/60'
                      }`}
                    >
                      <ArrowUp size={15} strokeWidth={2.3} />
                    </button>
                  )}
                </div>

                {mentionPopoverEl}
              </form>
            </motion.aside>
          ) : (
            <motion.button
              key="workbench-copilot-launcher"
              type="button"
              onClick={() => onOpenChange(true)}
              aria-label="打开工作台业务助手"
              title={busy ? '业务助手处理中' : '打开工作台业务助手'}
              initial={reducedMotion ? false : { opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reducedMotion ? undefined : { opacity: 0, scale: 0.9 }}
              transition={{ duration: reducedMotion ? 0 : 0.15 }}
              className="pointer-events-auto relative grid h-10 w-10 cursor-pointer place-items-center rounded-full border border-border/85 bg-card/95 text-foreground shadow-[0_10px_28px_-6px_rgba(0,0,0,0.28)] backdrop-blur-xl transition-transform hover:scale-[1.04] hover:bg-muted/80 dark:bg-card/92"
            >
              {busy ? <Loader2 size={16} className="animate-spin text-foreground" /> : <MessageCircle size={17} strokeWidth={1.8} />}
              {busy && (
                <span
                  aria-hidden="true"
                  className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-emerald-500 ring-2 ring-card"
                />
              )}
            </motion.button>
          )}
        </AnimatePresence>
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-4 z-30 flex flex-col items-center px-4">
      {/* Upward Frosted-Glass Conversation & Thinking Popover */}
      <AnimatePresence>
        {open && (
          <motion.aside
            key="workbench-glass-popover"
            aria-label={t('workbench.builder.title')}
            initial={reducedMotion ? false : { opacity: 0, y: 14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-auto mb-2.5 flex max-h-[min(430px,calc(100vh-215px))] w-full max-w-[620px] flex-col overflow-hidden rounded-2xl border border-border/80 bg-card/88 shadow-[0_24px_60px_-16px_rgba(0,0,0,0.24)] backdrop-blur-xl dark:bg-card/85"
          >
            {/* Compact Frosted Header */}
            <div className="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <Bot size={14} className="shrink-0 text-[#007aff] dark:text-[#0a84ff]" />
                <span className="truncate text-[13px] font-medium text-foreground">
                  {appName || t('workbench.builder.title')}
                </span>
                <span className="shrink-0 rounded-full bg-[#007aff]/10 px-2 py-0.5 text-[10px] font-medium text-[#007aff] dark:text-[#0a84ff]">
                  构建助手
                </span>
                {busy && <Loader2 size={12} className="shrink-0 animate-spin text-[#007aff] dark:text-[#0a84ff]" />}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {headerModelAndReset}
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  title={t('workbench.hideAiBuilder')}
                  aria-label={t('workbench.hideAiBuilder')}
                  className="grid h-7 w-7 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <ChevronDown size={15} />
                </button>
              </div>
            </div>

            {conversationBody}
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Lightweight Live Step Strip OR Selected Canvas Element Chip (directly above the floating pill) */}
      <AnimatePresence>
        {!open && busy && liveStepLabel && (
          <motion.button
            key="workbench-live-step-strip"
            type="button"
            onClick={() => onOpenChange(true)}
            initial={reducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: 4 }}
            transition={{ duration: reducedMotion ? 0 : 0.18 }}
            className="pointer-events-auto mb-2 inline-flex max-w-[min(560px,calc(100%-1rem))] items-center gap-2 rounded-full border border-[#007aff]/25 bg-card/90 px-3.5 py-1 text-[11.5px] font-medium text-foreground shadow-[0_8px_24px_-8px_rgba(0,122,255,0.22)] backdrop-blur-md transition-colors hover:border-[#007aff]/50 dark:border-[#0a84ff]/30"
          >
            <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-[#007aff] dark:bg-[#0a84ff]" />
            <span className="truncate">{liveStepLabel}</span>
            <span className="shrink-0 text-[10.5px] text-muted-foreground">{t('workbench.canvas.viewSteps')}</span>
          </motion.button>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {(canvasSelection || attachments.length > 0 || selectedDatasets.length > 0) && (
          <motion.div
            key="workbench-selection-chip"
            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: 4 }}
            transition={{ duration: reducedMotion ? 0 : 0.15 }}
            className="pointer-events-auto mb-2 flex w-full max-w-[620px] flex-wrap items-center justify-center gap-1.5"
          >
            {attachmentChipsContent}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom-Center ChatGPT-Style Floating Pill Composer (shares layoutId with Hero Card) */}
      <motion.form
        layoutId={reducedMotion ? undefined : 'workbench-composer-shell'}
        transition={WORKBENCH_COMPOSER_SPRING}
        onSubmit={handleFormSubmit}
        onPaste={handlePaste}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`pointer-events-auto relative flex w-full max-w-[620px] items-center gap-1.5 rounded-[28px] border bg-card/95 py-1.5 pr-2 pl-2.5 shadow-[0_12px_36px_-10px_rgba(0,0,0,0.18)] backdrop-blur-xl transition-colors dark:bg-card/92 ${
          dragActive ? 'border-[#007aff]/60 bg-[#007aff]/[0.04] dark:border-[#0a84ff]/60' : 'border-border/90'
        }`}
      >
        {hiddenFileInput}
        {/* Left: + menu & #007aff element picker */}
        <div className="relative flex shrink-0 items-center gap-0.5" ref={plusMenuRef}>
          <button
            type="button"
            onClick={() => setPlusMenuOpen((prev) => !prev)}
            disabled={busy}
            aria-label={t('workbench.hero.moreOptions')}
            aria-expanded={plusMenuOpen}
            className="grid h-8 w-8 place-items-center rounded-full text-foreground/80 transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            <Plus size={17} strokeWidth={2} />
          </button>

          {onToggleSelectMode && (
            <button
              type="button"
              onClick={onToggleSelectMode}
              disabled={busy}
              title={t('workbench.canvas.selectElement')}
              aria-label={t('workbench.canvas.selectElement')}
              aria-pressed={selectMode}
              className={`grid h-8 w-8 place-items-center rounded-full transition-colors disabled:opacity-40 ${
                selectMode
                  ? 'bg-[#007aff] text-white shadow-xs dark:bg-[#0a84ff]'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Crosshair size={15} />
            </button>
          )}

          {plusMenuPopover}
        </div>

        {/* Center: Clean Single-Line Auto-Growing Input */}
        {composerTextarea}

        {/* Right: Thinking/Conversation Toggle + Circular Action Button */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onOpenChange(!open)}
            aria-expanded={open}
            aria-label={t('workbench.aiBuilder')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors ${
              open
                ? 'bg-secondary text-foreground'
                : busy
                  ? 'bg-[#007aff]/10 text-[#007aff] hover:bg-[#007aff]/15 dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            {busy ? (
              <Loader2 size={13} className="animate-spin text-[#007aff] dark:text-[#0a84ff]" />
            ) : (
              <Brain size={14} />
            )}
            <span>{t('workbench.canvas.thinkingToggle')}</span>
          </button>

          {busy ? (
            <button
              type="submit"
              title={t('workbench.builder.stop')}
              aria-label={t('workbench.builder.stop')}
              className="grid h-9 w-9 place-items-center rounded-full bg-[#007aff] text-white shadow-xs transition-opacity hover:opacity-90 dark:bg-[#0a84ff]"
            >
              <Square size={12} fill="currentColor" strokeWidth={0} />
            </button>
          ) : (
            <button
              type="submit"
              disabled={(!hasText && attachments.length === 0 && selectedDatasets.length === 0) || !appId || imageBlockedByModel}
              title={t('workbench.builder.send')}
              aria-label={t('workbench.builder.send')}
              className={`grid h-9 w-9 place-items-center rounded-full transition-all ${
                (hasText || attachments.length > 0 || selectedDatasets.length > 0) && appId && !imageBlockedByModel
                  ? 'bg-[#007aff] text-white shadow-xs hover:opacity-90 dark:bg-[#0a84ff]'
                  : 'bg-muted text-muted-foreground/60'
              }`}
            >
              <ArrowUp size={16} strokeWidth={2.3} />
            </button>
          )}
        </div>

        {mentionPopoverEl}
      </motion.form>
    </div>
  );
}

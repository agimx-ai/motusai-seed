import { useChat } from '@ai-sdk/react';
import { AlertTriangle, Bot, Crosshair, Loader2, Minus, RotateCcw, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import type { BuiltinAgentModelSummary } from '../../../shared/agent-runtime';
import { userFacingErrorMessage } from '../../lib/errors';
import {
  ChainOfThought,
  Conversation,
  ConversationContent,
  ConversationEmptyState,
  ConversationScrollButton,
  Message,
  MessageContent,
  MessageResponse,
  PromptInput,
  Suggestions,
  type ChainOfThoughtStep,
} from './ai-elements';
import {
  encodePromptWithCanvasSelection,
  parsePromptCanvasSelection,
  type WorkbenchCanvasSelection,
} from './workbench-canvas-context';
import {
  ElectronWorkbenchChatTransport,
  sessionMessagesToUIMessages,
  type WorkbenchAgentActivityEvent,
  type WorkbenchUIMessage,
} from './workbench-chat-transport';
import { workbenchSidebar } from './workbench-sidebar-store';

type WorkbenchAssistantPanelProps = {
  appId: string;
  appName?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selectMode?: boolean;
  onToggleSelectMode?: () => void;
  canvasSelection?: WorkbenchCanvasSelection | null;
  onClearSelection?: () => void;
  onSubmitWithSelection?: (selection: WorkbenchCanvasSelection | null) => void;
  onAgentActivity?: (event: WorkbenchAgentActivityEvent) => void;
  pendingPrompt?: { id: string; text: string; model?: string } | null;
  onPendingPromptConsumed?: (id: string) => void;
  onRunFinished?: () => void;
};

export function WorkbenchAssistantPanel({
  appId,
  appName,
  open,
  onOpenChange,
  selectMode = false,
  onToggleSelectMode,
  canvasSelection = null,
  onClearSelection,
  onSubmitWithSelection,
  onAgentActivity,
  pendingPrompt,
  onPendingPromptConsumed,
  onRunFinished,
}: WorkbenchAssistantPanelProps) {
  const { t } = useTranslation();
  const [input, setInput] = useState('');
  const [models, setModels] = useState<BuiltinAgentModelSummary[]>([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [resetting, setResetting] = useState(false);

  const appIdRef = useRef(appId);
  appIdRef.current = appId;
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
        getModel: () => modelRef.current || undefined,
        onRunStatusChange: (targetAppId, running) => workbenchSidebar.setAppRunning(targetAppId, running),
        onRunFinished: () => onRunFinishedRef.current?.(),
        onAgentActivity: (event) => onAgentActivityRef.current?.(event),
      }),
    [],
  );

  const { messages, setMessages, sendMessage, resumeStream, status, stop, error, clearError } =
    useChat<WorkbenchUIMessage>({
      id: `workbench:${appId || 'global'}`,
      transport,
      onError: (err) => {
        toast.error(userFacingErrorMessage(err));
      },
    });

  const busy = status === 'submitted' || status === 'streaming';

  const loadSessionHistory = useCallback(
    async (targetAppId: string, reset = false) => {
      try {
        const session = await window.motusSeed.workbenchBuildSession({
          ...(targetAppId ? { appId: targetAppId } : {}),
          ...(reset ? { reset: true } : {}),
        });
        if (appIdRef.current !== targetAppId) return;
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
    void loadSessionHistory(appId);
  }, [appId, loadSessionHistory]);

  useEffect(() => {
    void window.motusSeed
      .agentSettingsSnapshot()
      .then((snap) => setModels(snap.models ?? []))
      .catch(() => undefined);
  }, []);

  // Consume external one-click prompts (e.g. from New Workbench hero or Auto-fix)
  const consumedPromptRef = useRef('');
  useEffect(() => {
    if (!pendingPrompt || pendingPrompt.id === consumedPromptRef.current || busy) return;
    consumedPromptRef.current = pendingPrompt.id;
    if (pendingPrompt.model) {
      modelRef.current = pendingPrompt.model;
      setSelectedModel(pendingPrompt.model);
    }
    onOpenChange(true);
    onPendingPromptConsumed?.(pendingPrompt.id);
    clearError();
    void sendMessage({ text: pendingPrompt.text });
  }, [busy, clearError, onOpenChange, onPendingPromptConsumed, pendingPrompt, sendMessage]);

  const handleReset = async () => {
    if (busy || resetting) return;
    setResetting(true);
    clearError();
    try {
      await loadSessionHistory(appId, true);
    } finally {
      setResetting(false);
    }
  };

  const handleSubmit = (text: string) => {
    if (!text.trim() || busy) return;
    const encoded = encodePromptWithCanvasSelection(text, canvasSelection);
    onSubmitWithSelection?.(canvasSelection ?? null);
    setInput('');
    clearError();
    void sendMessage({ text: encoded });
  };

  const suggestions = [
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

  if (!open) {
    return (
      <div className="absolute right-4 bottom-4 z-30 flex items-center gap-2">
        {onToggleSelectMode && (
          <button
            type="button"
            onClick={onToggleSelectMode}
            title={t('workbench.canvas.selectElement')}
            aria-label={t('workbench.canvas.selectElement')}
            aria-pressed={selectMode}
            className={`grid h-10 w-10 place-items-center rounded-full border shadow-[0_12px_32px_-8px_rgba(0,0,0,0.24)] backdrop-blur-md transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
              selectMode
                ? 'border-accent bg-accent text-accent-foreground'
                : 'border-border bg-card/95 text-foreground hover:border-accent/50 hover:bg-card'
            }`}
          >
            <Crosshair size={15} />
          </button>
        )}
        <button
          type="button"
          onClick={() => onOpenChange(true)}
          aria-label={t('workbench.aiBuilder')}
          className="inline-flex h-10 items-center gap-2 rounded-full border border-border bg-card/95 px-3.5 text-xs font-medium text-foreground shadow-[0_12px_32px_-8px_rgba(0,0,0,0.24)] backdrop-blur-md transition-all hover:border-accent/50 hover:bg-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          {busy ? (
            <Loader2 size={14} className="animate-spin text-accent" />
          ) : (
            <Sparkles size={14} className="text-accent" />
          )}
          <span>{t('workbench.aiBuilder')}</span>
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label={t('workbench.builder.title')}
      className="absolute right-4 bottom-4 z-30 flex h-[min(560px,calc(100%-2rem))] w-[400px] max-w-[calc(100%-2rem)] flex-col overflow-hidden rounded-2xl border border-border bg-card/98 shadow-[0_20px_54px_-14px_rgba(0,0,0,0.28)] backdrop-blur-md"
    >
      {/* Floating Header (matches Codex floating chat overlay) */}
      <div className="flex items-center justify-between gap-2 border-b border-border/50 px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <Bot size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate text-[13px] font-medium text-foreground">
            {appName || t('workbench.builder.title')}
          </span>
          {busy && <Loader2 size={12} className="shrink-0 animate-spin text-accent" />}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={() => void handleReset()}
            disabled={busy || resetting}
            title={t('workbench.builder.reset')}
            aria-label={t('workbench.builder.reset')}
            className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
          >
            <RotateCcw size={13} />
          </button>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            title={t('workbench.hideAiBuilder')}
            aria-label={t('workbench.hideAiBuilder')}
            className="grid h-7 w-7 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <Minus size={14} />
          </button>
        </div>
      </div>

      <Conversation stickKey={stickKey}>
        <ConversationContent>
          {messages.length === 0 ? (
            <ConversationEmptyState
              icon={<Sparkles size={16} />}
              title={t('workbench.builder.emptyTitle')}
              description={t('workbench.builder.emptyHint')}
            >
              <Suggestions items={suggestions} onSelect={handleSubmit} disabled={busy} />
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
                if (!rawText) return null;
                const parsed = parsePromptCanvasSelection(rawText);
                return (
                  <Message key={message.id} from="user">
                    {parsed.selectionLabel && (
                      <span className="inline-flex max-w-[85%] items-center gap-1 rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5 text-[10.5px] font-medium text-accent">
                        <Crosshair size={10} className="shrink-0" />
                        <span className="truncate">{parsed.selectionLabel}</span>
                      </span>
                    )}
                    <MessageContent from="user">{parsed.text}</MessageContent>
                  </Message>
                );
              }

              // Group consecutive reasoning & dynamic-tool parts into clean ChainOfThought blocks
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
              <Loader2 size={11} className="animate-spin text-accent" />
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

      <PromptInput
        value={input}
        onChange={setInput}
        onSubmit={handleSubmit}
        onStop={() => {
          void transport.cancelActiveRun(appId);
          void stop();
        }}
        status={status}
        placeholder={
          canvasSelection
            ? t('workbench.canvas.placeholderSelected', { label: canvasSelection.label })
            : t('workbench.builder.placeholder')
        }
        sendLabel={t('workbench.builder.send')}
        stopLabel={t('workbench.builder.stop')}
        models={models}
        selectedModel={selectedModel}
        onSelectModel={setSelectedModel}
        defaultModelLabel={t('workbench.builder.defaultModel')}
        selectMode={selectMode}
        onToggleSelectMode={onToggleSelectMode}
        selectModeLabel={t('workbench.canvas.selectElement')}
        canvasSelection={canvasSelection}
        onClearSelection={onClearSelection}
      />
    </aside>
  );
}

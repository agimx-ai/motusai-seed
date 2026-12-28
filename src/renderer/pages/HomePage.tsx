import { AlertTriangle, Brain, Clock3, Volume2, VolumeX } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import type { Look } from '@motus-ai/seed-sdk/companion';
import { Tooltip } from '@motus-ai/seed-sdk/react';
import type { SeedSnapshot } from '../../shared/contracts';
import type { BrowserHandoverState } from '../../shared/browser-work';
import type {
  HomeBriefingSnapshot,
  HomeSignalAction,
  HomeSignalCard,
} from '../../shared/home-contracts';
import { SeedlingMascot } from '../components/SeedlingMascot';
import type { LiquidGlassAnchor } from '../components/LiquidGlass';
import { AutomationsDrawer } from '../features/home/AutomationsDrawer';
import { HomeAttachedFilesSnapshot } from '../features/home/HomeAttachedFilesSnapshot';
import {
  containsMarkdownTable,
  HomeComposerBeamPill,
  HomeInlineReplyCard,
  useHomePersonalAgent,
} from '../features/home/HomePersonalInline';
import { HomeStackedCarousel } from '../features/home/HomeStackedCarousel';
import { MemoryDrawer, parseRecentEpisodeContent } from '../features/home/MemoryDrawer';
import type { BuiltinAgentMemoryEntry } from '../../shared/agent-runtime';
import { usePersonalSpeech } from '../features/home/use-personal-speech';
import { useTextareaVoiceDictation, useWorkbenchVoice } from '../features/workbench/use-workbench-voice';
import {
  isFileDragEvent,
  modelSupportsImageInput,
  readWorkbenchAttachmentsFromFiles,
  resolveActiveAgentModel,
  type WorkbenchAttachmentDraft,
} from '../features/workbench/workbench-attachments';
import {
  isShortcutRecordingActive,
  matchesShortcut,
  useKeyboardShortcuts,
} from '../hooks/use-keyboard-shortcuts';
import { useReducedMotion } from '../hooks/use-reduced-motion';
import type { CompanionVisualState } from '../lib/companion';

type HomeInteractionMode = 'idle' | 'voice' | 'typing' | 'thinking' | 'reply';

const HOLD_THRESHOLD_MS = 220;

function snapshotHeaderAnchor(el: HTMLElement | null | undefined): LiquidGlassAnchor | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
    element: el,
  };
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== 'function') return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(el.closest('button, a, [role="button"], [role="dialog"]'));
}

function formatTimeAwareGreeting(name: string, locale: string, now = new Date()): string {
  const hour = now.getHours();
  const isEn = locale.toLowerCase().startsWith('en');
  if (isEn) {
    const prefix = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
    return name ? `${prefix}, ${name}` : prefix;
  }
  const prefix =
    hour >= 5 && hour < 11
      ? '早上好'
      : hour >= 11 && hour < 14
        ? '中午好'
        : hour >= 14 && hour < 18
          ? '下午好'
          : '晚上好';
  return name ? `${prefix}，${name}` : prefix;
}

function formatNextRunHint(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hhmm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (sameDay) return `今天 ${hhmm}`;
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hhmm}`;
}

export function HomePage({
  snapshot,
  resolvedTheme,
  actionsContainer,
  autoOpenTyping = false,
  onAutoOpenTypingHandled,
  onReturnToPreviousView,
  onOpenWorkbench,
  onOpenWorkmate,
  onOpenMeeting,
  onOpenBrowserWork,
}: {
  snapshot: SeedSnapshot;
  resolvedTheme: 'light' | 'dark';
  actionsContainer?: HTMLDivElement | null;
  autoOpenTyping?: boolean;
  onAutoOpenTypingHandled?: () => void;
  onReturnToPreviousView?: () => void;
  onOpenWorkbench: (
    appId?: string,
    handoffPrompt?: string,
    profile?: 'workbench-build' | 'workbench-copilot',
  ) => void;
  onOpenWorkmate: (roomId?: string) => void;
  onOpenMeeting: (meetingId?: string) => void;
  onOpenBrowserWork?: (tabId?: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const reducedMotion = useReducedMotion();
  const { bindings: shortcutBindings } = useKeyboardShortcuts(snapshot.platform);

  const [briefing, setBriefing] = useState<HomeBriefingSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [memoryAnchor, setMemoryAnchor] = useState<LiquidGlassAnchor | null>(null);
  const [automationsOpen, setAutomationsOpen] = useState(false);
  const [automationsAnchor, setAutomationsAnchor] = useState<LiquidGlassAnchor | null>(null);
  const [proposedMemoryCount, setProposedMemoryCount] = useState(0);
  const [enabledAutomationCount, setEnabledAutomationCount] = useState(0);
  const [runningAutomationCount, setRunningAutomationCount] = useState(0);
  const [nextAutomationHint, setNextAutomationHint] = useState<string | null>(null);
  const [busyCardId, setBusyCardId] = useState<string | null>(null);
  const [expandedCardIds, setExpandedCardIds] = useState<Record<string, boolean>>({});
  const [browserHandover, setBrowserHandover] = useState<BrowserHandoverState | null>(null);

  const personalScopeKey = `${snapshot.user?.id ?? 'anon'}:${snapshot.activeOrganizationId ?? ''}`;

  // Transient overlay input modes ('voice' | 'typing'); active thinking/reply state lives in home-personal-store so view switches never drop progress
  const [transientMode, setTransientMode] = useState<'voice' | 'typing' | null>(null);
  const [commandInput, setCommandInput] = useState('');
  const commandInputRef = useRef('');
  commandInputRef.current = commandInput;
  const [continueFollowUp, setContinueFollowUp] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const autoOpenTypingHandledRef = useRef(false);

  // Staged local files / screenshots held at Bloub's upper-left shoulder
  const [attachedFiles, setAttachedFiles] = useState<WorkbenchAttachmentDraft[]>([]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const attachedFilesRef = useRef<WorkbenchAttachmentDraft[]>([]);
  attachedFilesRef.current = attachedFiles;
  const dragDepthRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeModelInfoRef = useRef<{ allowImages: boolean; modelName?: string }>({ allowImages: true });

  // Hold-to-talk vs tap-to-type gesture refs
  const pressActiveRef = useRef(false);
  const pressStartRef = useRef(0);
  const holdTimerRef = useRef<number | null>(null);
  const continueFollowUpRef = useRef(false);
  continueFollowUpRef.current = continueFollowUp;
  const lastPromptSourceRef = useRef<'voice' | 'text'>('text');
  const voiceReplyEnabledRef = useRef(true);

  const loadBriefing = useCallback(
    async (silent = false, options?: { forceRefresh?: boolean }): Promise<HomeBriefingSnapshot | null> => {
      if (!silent) setLoading(true);
      try {
        const [next, settingsSnap, autoSnap] = await Promise.all([
          options?.forceRefresh
            ? window.motusSeed.homeBriefing({ forceRefresh: true })
            : window.motusSeed.homeBriefing(),
          window.motusSeed.agentSettingsSnapshot().catch(() => null),
          window.motusSeed.homeAutomationsList().catch(() => null),
        ]);
        setBriefing(next);
        if (settingsSnap?.memory) {
          setProposedMemoryCount(
            settingsSnap.memory.entries.filter((e) => e.status === 'proposed').length,
          );
        }
        if (Array.isArray(settingsSnap?.models) && settingsSnap.models.length > 0) {
          const activeModel = resolveActiveAgentModel(settingsSnap.models, '');
          activeModelInfoRef.current = {
            allowImages: modelSupportsImageInput(activeModel),
            modelName: activeModel?.name,
          };
        }
        if (autoSnap?.tasks) {
          const enabledTasks = autoSnap.tasks.filter((item) => item.enabled);
          setEnabledAutomationCount(enabledTasks.length);
          setRunningAutomationCount(autoSnap.tasks.filter((item) => item.last_status === 'running').length);
          const upcoming = enabledTasks
            .map((item) => item.next_run_at)
            .filter((iso): iso is string => typeof iso === 'string' && Number.isFinite(Date.parse(iso)))
            .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
          setNextAutomationHint(formatNextRunHint(upcoming));
        }
        return next;
      } catch {
        // Keep last good state on transient error
        return null;
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    setTransientMode(null);
    setMemoryOpen(false);
    setAutomationsOpen(false);
    void loadBriefing(false);
  }, [loadBriefing, snapshot.activeOrganizationId]);

  // Live sync whenever Workmate receipts, scheduled tasks, background browser handovers, or Personal Agent navigation happen
  useEffect(() => {
    if (!onOpenBrowserWork) {
      setBrowserHandover(null);
    } else {
      void window.motusSeed
        .browserWorkGetState?.()
        .then((s) => setBrowserHandover(s?.handover ?? null))
        .catch(() => undefined);
    }
    return window.motusSeed.subscribe((event) => {
      if (event.type === 'workmate.changed' || event.type === 'home.changed') {
        void loadBriefing(true);
      } else if (event.type === 'browser_work.changed') {
        setBrowserHandover(onOpenBrowserWork ? (event.state.handover ?? null) : null);
      }
    });
  }, [loadBriefing, onOpenBrowserWork]);

  const speech = usePersonalSpeech();
  voiceReplyEnabledRef.current = speech.voiceReplyEnabled;

  const personal = useHomePersonalAgent({
    scopeKey: personalScopeKey,
    onOutcomeMutated: () => void loadBriefing(true),
    onTurnStarted: (turnId) => {
      if (voiceReplyEnabledRef.current && lastPromptSourceRef.current === 'voice') {
        speech.beginStreamingTurn(turnId);
      }
    },
    onAssistantDelta: (turnId, delta) => {
      if (voiceReplyEnabledRef.current && lastPromptSourceRef.current === 'voice') {
        speech.pushStreamingDelta(turnId, delta);
      }
    },
    onAssistantMessage: (turnId, text, stopReason) => {
      if (voiceReplyEnabledRef.current && lastPromptSourceRef.current === 'voice') {
        speech.commitStreamingMessage(turnId, text, stopReason);
      }
    },
    onTurnFinished: (turnId) => {
      if (voiceReplyEnabledRef.current && lastPromptSourceRef.current === 'voice') {
        speech.finishStreamingTurn(turnId);
      }
    },
  });

  const appendFilesFromList = useCallback(
    async (files: FileList | File[]) => {
      if (!files || files.length === 0) return;
      const { items, warnings } = await readWorkbenchAttachmentsFromFiles(files, {
        allowImages: activeModelInfoRef.current.allowImages,
        modelName: activeModelInfoRef.current.modelName,
        t,
      });
      for (const msg of warnings) {
        toast.warning(msg);
      }
      if (items.length === 0) return;
      setAttachedFiles((prev) => {
        const seen = new Set(
          prev.map((d) => {
            const pathKey = 'path' in d.attachment && d.attachment.path ? d.attachment.path : d.attachment.name;
            return `${pathKey}:${d.attachment.size ?? 0}`;
          }),
        );
        const next = [...prev];
        for (const item of items) {
          const pathKey =
            'path' in item.attachment && item.attachment.path ? item.attachment.path : item.attachment.name;
          const sig = `${pathKey}:${item.attachment.size ?? 0}`;
          if (seen.has(sig)) continue;
          seen.add(sig);
          next.push(item);
        }
        return next.slice(0, 12);
      });
    },
    [t],
  );

  const handleFileInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files;
      if (files && files.length > 0) {
        void appendFilesFromList(files);
      }
      event.target.value = '';
    },
    [appendFilesFromList],
  );

  const handleStageDragEnter = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!isFileDragEvent(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  }, []);

  const handleStageDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!isFileDragEvent(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    if (!isDraggingFiles) setIsDraggingFiles(true);
  }, [isDraggingFiles]);

  const handleStageDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!isFileDragEvent(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  }, []);

  const handleStageDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      if (!isFileDragEvent(event.dataTransfer)) return;
      event.preventDefault();
      event.stopPropagation();
      dragDepthRef.current = 0;
      setIsDraggingFiles(false);
      const files = event.dataTransfer?.files;
      if (files && files.length > 0) {
        void appendFilesFromList(files);
      }
    },
    [appendFilesFromList],
  );

  const mode: HomeInteractionMode = transientMode ?? personal.persistedMode;

  // Global Cmd/Ctrl+V screenshot or file paste onto Home stage
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      if (memoryOpen || automationsOpen) return;
      const files = event.clipboardData?.files;
      if (!files || files.length === 0) return;
      event.preventDefault();
      void appendFilesFromList(files);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [appendFilesFromList, automationsOpen, memoryOpen]);

  const dispatchPersonalPrompt = useCallback(
    (
      text: string,
      continueSession = false,
      displayText?: string,
      source: 'voice' | 'text' = 'text',
    ) => {
      const clean = text.trim();
      const staged = attachedFilesRef.current;
      if (!clean && staged.length === 0) return;
      speech.stop();
      lastPromptSourceRef.current = source;
      setContinueFollowUp(false);
      setCommandInput('');
      if (staged.length > 0) {
        setAttachedFiles([]);
      }
      setTransientMode(null);
      void personal.runPrompt(
        clean,
        continueSession,
        displayText,
        staged.length > 0 ? staged.map((d) => d.attachment) : undefined,
        staged.length > 0 ? staged.map((d) => d.attachment.name) : undefined,
      );
    },
    [personal, speech],
  );

  const voice = useWorkbenchVoice({
    onTranscript: (text) => {
      dispatchPersonalPrompt(text, continueFollowUpRef.current, undefined, 'voice');
    },
  });

  const { voice: typingVoice, markManualEdit: markTypingManualEdit } = useTextareaVoiceDictation({
    textareaRef: inputRef,
    valueRef: commandInputRef,
    onValueChange: setCommandInput,
  });

  const latestTurn = personal.turns[personal.turns.length - 1];

  // If voice stopped with no speech or failed while in voice mode, return gracefully to previous view
  const prevVoiceStateRef = useRef(voice.state);
  useEffect(() => {
    const prev = prevVoiceStateRef.current;
    prevVoiceStateRef.current = voice.state;
    if (
      transientMode === 'voice' &&
      (prev === 'starting' || prev === 'listening' || prev === 'transcribing') &&
      voice.state === 'idle'
    ) {
      setTransientMode(null);
      setContinueFollowUp(false);
    }
  }, [transientMode, voice.state]);

  const handleOpenMemoryEpisode = useCallback(
    async (entry: BuiltinAgentMemoryEntry) => {
      speech.stop();
      setTransientMode(null);
      setMemoryOpen(false);
      const parsed = parseRecentEpisodeContent(entry.content, entry.attachments);
      const attachedNames = (parsed.attachments ?? []).map((att) => att.name).filter(Boolean);
      const sessionId = entry.source?.session_id;

      if (sessionId) {
        const cached = personal.getCachedTurnBySession(sessionId);
        if (cached && cached.reply.trim()) {
          personal.restoreTurn(cached, sessionId);
          return;
        }
        try {
          const full = await window.motusSeed.homePersonalSession?.(sessionId);
          if (full && full.reply.trim()) {
            personal.restoreTurn(
              {
                id: `memory-${entry.id}`,
                prompt: full.prompt || parsed.prompt || '历史对话',
                ...(parsed.prompt ? { displayPrompt: parsed.prompt } : {}),
                ...(attachedNames.length > 0 ? { attachedNames } : {}),
                reply: full.reply,
              },
              full.session_id,
            );
            return;
          }
        } catch {
          // Fall back to the stored episodic digest below
        }
      }

      personal.restoreTurn(
        {
          id: `memory-${entry.id}`,
          prompt: parsed.prompt || '近期印象',
          ...(attachedNames.length > 0 ? { attachedNames } : {}),
          reply: parsed.reply,
        },
        sessionId,
      );
    },
    [personal, speech],
  );

  const dismissToHome = useCallback(() => {
    speech.stop();
    if (holdTimerRef.current) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    pressActiveRef.current = false;
    void voice.cancel();
    void typingVoice.cancel();
    markTypingManualEdit();
    personal.reset();
    commandInputRef.current = '';
    setCommandInput('');
    setContinueFollowUp(false);
    setTransientMode(null);
  }, [markTypingManualEdit, personal, speech, typingVoice, voice]);

  const startVoiceMode = useCallback(
    (asFollowUp = false) => {
      if (voice.state !== 'idle') return;
      speech.stop();
      void typingVoice.cancel();
      markTypingManualEdit();
      if (personal.running) {
        personal.stop();
      }
      if (!asFollowUp) {
        personal.reset();
      }
      setContinueFollowUp(asFollowUp);
      setTransientMode('voice');
      void voice.start();
    },
    [markTypingManualEdit, personal, speech, typingVoice, voice],
  );

  const openTypingMode = useCallback(
    (asFollowUp = false) => {
      speech.stop();
      if (personal.running) {
        personal.stop();
      }
      void voice.cancel();
      void typingVoice.cancel();
      markTypingManualEdit();
      if (!asFollowUp) {
        personal.reset();
      }
      setContinueFollowUp(asFollowUp);
      commandInputRef.current = '';
      setCommandInput('');
      setTransientMode('typing');
      window.setTimeout(() => inputRef.current?.focus(), 24);
    },
    [markTypingManualEdit, personal, speech, typingVoice, voice],
  );

  const beginHoldOrTap = useCallback(
    (asFollowUp = false) => {
      if (pressActiveRef.current) return;
      // Zero-latency voice barge-in: silence active TTS immediately on key/pointer down
      // without waiting for the 220ms hold-vs-tap threshold.
      if (speech.state !== 'idle') {
        speech.stop();
      }
      pressActiveRef.current = true;
      pressStartRef.current = Date.now();
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = window.setTimeout(() => {
        if (pressActiveRef.current) {
          startVoiceMode(asFollowUp);
        }
      }, HOLD_THRESHOLD_MS);
    },
    [speech, startVoiceMode],
  );

  const endHoldOrTap = useCallback(
    (asFollowUp = false) => {
      if (!pressActiveRef.current) return;
      pressActiveRef.current = false;
      if (holdTimerRef.current) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      const elapsed = Date.now() - pressStartRef.current;
      if (elapsed < HOLD_THRESHOLD_MS) {
        openTypingMode(asFollowUp);
      } else if (voice.state === 'listening') {
        void voice.stop();
      } else if (voice.state === 'starting') {
        void voice.cancel();
      }
    },
    [openTypingMode, voice],
  );

  // Clean up hold timer on unmount
  useEffect(() => {
    return () => {
      if (holdTimerRef.current) window.clearTimeout(holdTimerRef.current);
    };
  }, []);

  // Cross-app quick-ask entry (e.g. Mod+K from Workbench / Meeting / Workmate)
  useEffect(() => {
    if (!autoOpenTyping) {
      autoOpenTypingHandledRef.current = false;
      return;
    }
    if (autoOpenTypingHandledRef.current) return;
    autoOpenTypingHandledRef.current = true;
    setMemoryOpen(false);
    setAutomationsOpen(false);
    openTypingMode(mode === 'reply');
    onAutoOpenTypingHandled?.();
  }, [autoOpenTyping, mode, onAutoOpenTypingHandled, openTypingMode]);

  // Today-scoped keyboard interactions:
  // - Configured openPersonalAgent shortcut (default Mod+K): opens typing pill (or bounces back to previous page when empty)
  // - Esc: cleanly returns to Today briefing
  // - Hold Space (>=220ms): voice dispatch; Tap Space (<220ms): inline typing pill
  // - Configured voiceInput shortcut from Settings: toggles Today voice dispatch
  // - Configured toggleAssistant shortcut from Settings: toggles inline typing pill
  useEffect(() => {
    const drawersOpen = memoryOpen || automationsOpen;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isShortcutRecordingActive()) return;

      if (
        shortcutBindings.openPersonalAgent &&
        !event.repeat &&
        matchesShortcut(event, shortcutBindings.openPersonalAgent, snapshot.platform)
      ) {
        event.preventDefault();
        if (drawersOpen) {
          setMemoryOpen(false);
          setAutomationsOpen(false);
          openTypingMode(mode === 'reply');
        } else if (mode === 'typing') {
          const canBounceBack =
            Boolean(onReturnToPreviousView) &&
            !continueFollowUpRef.current &&
            !commandInputRef.current.trim() &&
            attachedFilesRef.current.length === 0;
          dismissToHome();
          if (canBounceBack) {
            onReturnToPreviousView?.();
          }
        } else {
          openTypingMode(mode === 'reply');
        }
        return;
      }

      if (drawersOpen) return;

      if (event.key === 'Escape') {
        // Yield to any open modal dialog, dropdown menu, or inline approval revision input
        if (
          document.querySelector(
            '[role="dialog"], [role="alertdialog"], [role="menu"], [data-slot="workbench-capability-approval-card"] [data-slot="input"]',
          )
        ) {
          return;
        }
        // Two-stage Esc during finished voice playback:
        // 1st Esc mutes speech while keeping the reply card readable; 2nd Esc returns to Home.
        if (mode === 'reply' && !personal.running && speech.state !== 'idle') {
          event.preventDefault();
          speech.stop();
          return;
        }
        if (mode === 'typing' && typingVoice.state !== 'idle') {
          event.preventDefault();
          if (typingVoice.state === 'listening') {
            void typingVoice.stop();
          } else {
            void typingVoice.cancel();
          }
          return;
        }
        if (mode !== 'idle') {
          event.preventDefault();
          dismissToHome();
        } else if (attachedFilesRef.current.length > 0) {
          event.preventDefault();
          setAttachedFiles([]);
        }
        return;
      }

      if (
        shortcutBindings.toggleAssistant &&
        !event.repeat &&
        matchesShortcut(event, shortcutBindings.toggleAssistant, snapshot.platform)
      ) {
        event.preventDefault();
        if (mode === 'typing') {
          dismissToHome();
        } else {
          openTypingMode(mode === 'reply');
        }
        return;
      }

      if (
        shortcutBindings.voiceInput &&
        !event.repeat &&
        matchesShortcut(event, shortcutBindings.voiceInput, snapshot.platform)
      ) {
        event.preventDefault();
        if (mode === 'typing') {
          typingVoice.toggle();
        } else if (voice.state === 'idle') {
          startVoiceMode(mode === 'reply');
        } else if (voice.state === 'listening') {
          void voice.stop();
        } else if (voice.state === 'starting') {
          void voice.cancel();
        }
        return;
      }

      if (
        event.code === 'Space' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !isInteractiveTarget(event.target)
      ) {
        event.preventDefault();
        if (!event.repeat) {
          beginHoldOrTap(mode === 'reply');
        }
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (drawersOpen || event.defaultPrevented || isShortcutRecordingActive()) return;
      if (event.code === 'Space' && pressActiveRef.current) {
        event.preventDefault();
        endHoldOrTap(mode === 'reply');
      }
    };

    const onBlur = () => {
      if (pressActiveRef.current) {
        pressActiveRef.current = false;
        if (holdTimerRef.current) {
          window.clearTimeout(holdTimerRef.current);
          holdTimerRef.current = null;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    automationsOpen,
    beginHoldOrTap,
    dismissToHome,
    endHoldOrTap,
    memoryOpen,
    mode,
    onReturnToPreviousView,
    openTypingMode,
    personal.running,
    shortcutBindings.openPersonalAgent,
    shortcutBindings.toggleAssistant,
    shortcutBindings.voiceInput,
    snapshot.platform,
    speech,
    startVoiceMode,
    typingVoice,
    voice,
  ]);

  const handleTypingInputChange = useCallback(
    (val: string) => {
      markTypingManualEdit();
      commandInputRef.current = val;
      setCommandInput(val);
    },
    [markTypingManualEdit],
  );

  const handleToggleTypingVoice = useCallback(() => {
    speech.stop();
    if (typingVoice.state === 'idle') {
      const el = inputRef.current;
      if (el && document.activeElement !== el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }
    typingVoice.toggle();
  }, [speech, typingVoice]);

  const handleTypingSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (typingVoice.state === 'listening') {
      await typingVoice.stop();
    } else if (typingVoice.state === 'starting') {
      await typingVoice.cancel();
    } else if (typingVoice.state === 'transcribing') {
      return;
    }
    const textToSend = commandInputRef.current;
    if (!textToSend.trim() && attachedFilesRef.current.length === 0) return;
    markTypingManualEdit();
    dispatchPersonalPrompt(textToSend, continueFollowUp);
  };

  // Drive native Bloub BotEngine strictly from Personal Agent's own interaction state
  // (decoupled from unrelated background plugin tasks from the legacy status overview page)
  const awaitingDecision = Boolean(
    personal.pendingApproval || (personal.pendingQuestion && personal.pendingQuestion.questions.length > 0),
  );
  const mascotState: CompanionVisualState = useMemo(() => {
    if (mode === 'voice') {
      return voice.state === 'transcribing' ? 'processing' : 'listening';
    }
    if (mode === 'typing') {
      return typingVoice.state === 'transcribing' ? 'processing' : 'listening';
    }
    if (mode === 'reply' && awaitingDecision) {
      return 'waiting';
    }
    if (mode === 'thinking' || (mode === 'reply' && personal.running)) {
      return 'working';
    }
    if (briefing && briefing.counts.urgent > 0) {
      return 'waiting';
    }
    return 'idle';
  }, [awaitingDecision, briefing, mode, personal.running, typingVoice.state, voice.state]);

  // Glance up-left toward the floating file snapshot held at Bloub's upper-left shoulder
  const mascotLook: Look | null = useMemo(() => {
    if ((isDraggingFiles || attachedFiles.length > 0) && (mode === 'idle' || mode === 'typing')) {
      return { yaw: -28, pitch: 26, mix: 0.9, spin: 0, wander: 0.22 };
    }
    return null;
  }, [attachedFiles.length, isDraggingFiles, mode]);

  const greetingName =
    snapshot.user?.displayName || snapshot.user?.username || briefing?.identity.display_name || '';

  const heroSubtitle = useMemo(() => {
    if (isDraggingFiles) {
      return '松手交给小黑看…';
    }
    if (mode === 'voice') {
      if (voice.state === 'transcribing') return '正在识别语音指令…';
      return '小黑正在听，松手发给小黑…';
    }
    if (mode === 'typing') {
      return attachedFiles.length > 0
        ? '直接输入想问的事，或直接回车让小黑提炼重点。'
        : '直接输入想问或交办的事，回车发给小黑。';
    }
    if (mode === 'thinking') {
      return '正在帮你看最新情况…';
    }
    if (mode === 'reply') {
      if (personal.pendingApproval) return '需要你确认外部写操作 · 请在下方拍板。';
      if (personal.pendingQuestion && personal.pendingQuestion.questions.length > 0) {
        return '小黑需要你做个决定 · 请在下方选择处理方式。';
      }
      if (speech.state === 'speaking') {
        return personal.running
          ? '小黑边想边说 · 按住 Space 可随时插话。'
          : '小黑正在播报 · 按住 Space 随时插话，按 Esc 静音。';
      }
      return personal.running
        ? '稍等片刻 · 按 Esc 可随时返回。'
        : '已记在心里 · 按 Esc 返回。';
    }
    if (attachedFiles.length === 1) {
      const rawName = attachedFiles[0]!.attachment.name;
      const shortName =
        rawName.length > 20 ? `${rawName.slice(0, 12)}…${rawName.slice(-6)}` : rawName;
      return `小黑接住了「${shortName}」· 按住 Space 语音问，短按打字`;
    }
    if (attachedFiles.length > 1) {
      return `小黑接住了 ${attachedFiles.length} 个文件 · 按住 Space 语音问，短按打字`;
    }
    if (loading) return t('home.loadingBriefing');
    return briefing?.summary || t('home.allClearDesc');
  }, [
    attachedFiles,
    briefing?.summary,
    isDraggingFiles,
    loading,
    mode,
    personal.pendingApproval,
    personal.pendingQuestion,
    personal.running,
    speech.state,
    t,
    voice.state,
  ]);

  const handleSignalAction = async (
    card: HomeSignalCard,
    action: HomeSignalAction,
    optionId?: string,
  ) => {
    if (action.kind === 'open_workbench') {
      const appId = card.deep_link?.appId ?? card.workbench_id;
      void window.motusSeed.homeRecordEvent({
        kind: 'workbench.opened',
        pattern_key: `workbench.opened:${appId ?? card.workbench_name ?? card.id}`,
        label: card.workbench_name || card.source_label || card.title,
      });
      onOpenWorkbench(appId);
      return;
    }

    if (action.kind === 'open_workmate') {
      onOpenWorkmate(card.room_id ?? card.deep_link?.roomId);
      return;
    }

    if (action.kind === 'open_meeting') {
      onOpenMeeting(card.deep_link?.meetingId);
      return;
    }

    if (action.kind === 'open_assistant') {
      const payload = action.payload ?? {};
      if (card.source_kind === 'meeting' && typeof payload.meeting_id === 'string') {
        const meetingTitle =
          typeof payload.meeting_title === 'string' ? payload.meeting_title : '最近面聊';
        dispatchPersonalPrompt(
          [
            `跟进这条来自面聊「${meetingTitle}」的待办：「${card.title}」。`,
            `先安静核对一下原面聊（meeting_id=${payload.meeting_id}）、相关工作台和搭子群情况，消化完用 2～3 句自然大白话告诉我关键现状和你的推荐想法，再通过 ask_user 给 2～3 个最省心的落地选项（正文里不要重复列选项）；等我拍板办妥后顺手把首页这条待办销项（signal_id=${card.id}，source_kind=meeting）。`,
          ].join('\n'),
          false,
          `跟进面聊「${meetingTitle}」待办：${card.title}`,
        );
        return;
      }
      if (typeof payload.workbench_app_id === 'string' && payload.workbench_app_id.trim()) {
        const wbName =
          typeof payload.workbench_name === 'string' && payload.workbench_name.trim()
            ? payload.workbench_name.trim()
            : card.workbench_name || card.source_label || card.title;
        const badgeCount =
          typeof payload.badge_count === 'number' && payload.badge_count > 0
            ? payload.badge_count
            : null;
        dispatchPersonalPrompt(
          [
            `巡检并核对工作台「${wbName}」（app_id=${payload.workbench_app_id.trim()}）当前${badgeCount ? `有 ${badgeCount} 条未读异常提醒` : '亮起的新异常提醒'}。`,
            `请优先直接调用 personal_query_workbench 查询该工作台的最新明细和关键风险，把最需要拍板或优先处理的重点用自然语言直接汇报给我；如需后续跟进或确认销项，可参考 signal_id=${card.id}，source_kind=${card.source_kind}。`,
          ].join('\n'),
          false,
          badgeCount ? `巡检「${wbName}」的 ${badgeCount} 条异常提醒` : `巡检「${wbName}」的最新提醒`,
        );
        return;
      }
      dispatchPersonalPrompt(
        `帮我看看「${card.title}」这件事的影响并说说你的处理建议。${card.summary ? `\n背景：${card.summary}` : ''}\n（如需处理完销项：signal_id=${card.id}，source_kind=${card.source_kind}）`,
        false,
        `分析并跟进：${card.title}`,
      );
      return;
    }

    if (
      card.receipt_id &&
      (action.kind === 'receipt_accept' ||
        action.kind === 'receipt_defer' ||
        action.kind === 'receipt_reject')
    ) {
      const status =
        action.kind === 'receipt_accept'
          ? 'accepted'
          : action.kind === 'receipt_defer'
            ? 'deferred'
            : 'rejected';
      setBusyCardId(card.id);
      try {
        await window.motusSeed.workmateDecideReceipt(card.receipt_id, { status });
        toast.success(
          status === 'accepted'
            ? '已确认回执，已同步至搭子并下发执行'
            : status === 'deferred'
              ? '已标记暂缓处理，已同步至搭子'
              : '已拒绝该回执，已同步至搭子',
        );
        await loadBriefing(true);
      } catch (err) {
        toast.error(err instanceof Error ? err.message : t('home.actionFailed'));
      } finally {
        setBusyCardId(null);
      }
      return;
    }

    setBusyCardId(card.id);
    try {
      await window.motusSeed.homeSignalAction({
        signal_id: card.id,
        source_kind: card.source_kind,
        ...(card.provider_plugin_id ? { provider_plugin_id: card.provider_plugin_id } : {}),
        ...(card.signal_key ? { signal_key: card.signal_key } : {}),
        ...(card.source_label ? { source_label: card.source_label } : {}),
        ...(card.task_id ? { task_id: card.task_id } : {}),
        ...(card.workbench_id ? { workbench_id: card.workbench_id } : {}),
        action_id: action.id,
        ...(optionId ? { option_id: optionId } : {}),
        label: card.title,
      });
      toast.success(
        action.id === 'dismiss'
          ? t('home.signalDismissed')
          : action.id === 'run_missed_task'
            ? '已补执行该提醒并刷新简报'
            : t('home.signalResolved'),
      );
      await loadBriefing(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('home.actionFailed'));
    } finally {
      setBusyCardId(null);
    }
  };

  const cards = briefing?.cards ?? [];
  const hasCollisions = Boolean(briefing && briefing.collisions.length > 0);
  const hasProviderErrors = Boolean(briefing && briefing.provider_errors.length > 0);
  const isQuietCenter = mode === 'idle' && cards.length === 0 && !hasCollisions && !hasProviderErrors;
  const voiceStatusText =
    voice.state === 'starting'
      ? '正在启动麦克风…'
      : voice.state === 'transcribing'
        ? '正在识别语音…'
        : '正在聆听，松开即可发送…';

  const automationTooltip =
    runningAutomationCount > 0
      ? `正在巡检 ${runningAutomationCount} 项提醒`
      : nextAutomationHint
        ? `下次提醒 ${nextAutomationHint}`
        : '提醒、早报与免打扰';

  const headerUtilityActions = (
    <>
      <Tooltip
        content={speech.voiceReplyEnabled ? '语音提问自动朗读' : '语音回复已静音'}
        side="bottom"
      >
        <button
          type="button"
          aria-pressed={speech.voiceReplyEnabled}
          aria-label={speech.voiceReplyEnabled ? '关闭语音自动回复' : '开启语音自动回复'}
          onClick={() => {
            const next = !speech.voiceReplyEnabled;
            speech.setVoiceReplyEnabled(next);
            if (!next) speech.stop();
          }}
          className={`relative inline-flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-xs transition-colors ${
            speech.state === 'speaking'
              ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
              : speech.voiceReplyEnabled
                ? 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
                : 'text-muted-foreground/60 hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
          }`}
        >
          {speech.voiceReplyEnabled ? (
            <Volume2 size={13.5} strokeWidth={1.8} className={speech.state === 'speaking' ? 'animate-pulse' : ''} />
          ) : (
            <VolumeX size={13.5} strokeWidth={1.8} />
          )}
          <span>{speech.voiceReplyEnabled ? '播报' : '静音'}</span>
        </button>
      </Tooltip>

      <Tooltip content={automationTooltip} side="bottom">
        <button
          type="button"
          aria-expanded={automationsOpen}
          onClick={(event) => {
            if (automationsOpen) {
              setAutomationsOpen(false);
            } else {
              setMemoryOpen(false);
              setAutomationsAnchor(snapshotHeaderAnchor(event.currentTarget));
              setAutomationsOpen(true);
            }
          }}
          className={`relative inline-flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-xs transition-colors ${
            automationsOpen
              ? 'bg-black/[0.07] text-foreground dark:bg-white/[0.12]'
              : 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
          }`}
        >
          <Clock3 size={13.5} strokeWidth={1.8} />
          <span>提醒与节奏</span>
          {runningAutomationCount > 0 && (
            <span
              aria-label="后台巡检运行中"
              className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500"
            />
          )}
          {enabledAutomationCount > 0 && (
            <span className="rounded-full bg-foreground/10 px-1.5 py-0.2 font-mono text-[10px] font-medium text-foreground">
              {enabledAutomationCount}
            </span>
          )}
        </button>
      </Tooltip>

      <Tooltip content={t('home.memoryButton')} side="bottom">
        <button
          type="button"
          aria-expanded={memoryOpen}
          onClick={(event) => {
            if (memoryOpen) {
              setMemoryOpen(false);
            } else {
              setAutomationsOpen(false);
              setMemoryAnchor(snapshotHeaderAnchor(event.currentTarget));
              setMemoryOpen(true);
            }
          }}
          className={`relative inline-flex h-7 items-center gap-1.5 rounded-[8px] px-2 text-xs transition-colors ${
            memoryOpen
              ? 'bg-black/[0.07] text-foreground dark:bg-white/[0.12]'
              : 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
          }`}
        >
          <Brain size={13.5} strokeWidth={1.8} />
          <span>{t('home.memoryButton')}</span>
          {proposedMemoryCount > 0 && (
            <span
              aria-label={`${proposedMemoryCount} 条待确认记忆`}
              className="h-1.5 w-1.5 rounded-full bg-amber-500"
            />
          )}
        </button>
      </Tooltip>
    </>
  );

  const isReplyMode = mode === 'reply';
  const hasTableReply =
    isReplyMode && containsMarkdownTable(latestTurn?.reply || latestTurn?.liveNote || '');
  const isSpeakingAloud = isReplyMode && speech.state === 'speaking';
  const showBottomWhisper =
    mode === 'idle' || (isReplyMode && !awaitingDecision && (!personal.running || isSpeakingAloud));

  return (
    <div
      onDragEnter={handleStageDragEnter}
      onDragOver={handleStageDragOver}
      onDragLeave={handleStageDragLeave}
      onDrop={handleStageDrop}
      className={`relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden rounded-[12px] transition-[box-shadow,background-color] duration-200 ${
        isDraggingFiles
          ? 'bg-foreground/[0.015] shadow-[inset_0_0_0_1.5px_rgba(15,23,42,0.18)] dark:bg-white/[0.02] dark:shadow-[inset_0_0_0_1.5px_rgba(255,255,255,0.24)]'
          : ''
      }`}
    >
      {actionsContainer ? createPortal(headerUtilityActions, actionsContainer) : null}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={handleFileInputChange}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      />

      {/* Borderless Calm Personal Agent Stage: single scroll container (locked viewport in reply mode so only the card body scrolls) */}
      <div
        className={`relative flex min-h-0 min-w-0 flex-1 flex-col ${
          isReplyMode
            ? 'h-full overflow-hidden'
            : 'overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable]'
        }`}
      >
        {/* Breathing Optical Center when Quiet -> Smooth Spring Rise when Cards / Interaction Active */}
        <div
          data-testid="home-stage-inner"
          className={`home-stage-inner mx-auto flex w-full flex-1 flex-col items-center px-6 transition-[max-width] duration-200 max-[900px]:px-5 ${
            hasTableReply ? 'max-w-[820px]' : 'max-w-[680px]'
          } ${
            isReplyMode ? (awaitingDecision ? 'is-reply-stage h-full min-h-0 pb-5' : 'is-reply-stage h-full min-h-0 pb-14') : 'pb-20'
          } ${isQuietCenter ? 'is-quiet-center' : ''}`}
        >
          {/* Bloub Hero Anchor + Upper-Left Floating File Snapshot */}
          <section className="flex shrink-0 flex-col items-center text-center">
            <div className="relative mb-1 inline-flex items-center justify-center">
              <HomeAttachedFilesSnapshot
                attachments={attachedFiles}
                isDraggingFiles={isDraggingFiles}
                reducedMotion={reducedMotion}
                onRemove={(id) => setAttachedFiles((prev) => prev.filter((item) => item.id !== id))}
                onClearAll={() => setAttachedFiles([])}
                onPickMore={() => fileInputRef.current?.click()}
              />
              <Tooltip content="按住说话，短按打字">
                <div
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    beginHoldOrTap(mode === 'reply');
                  }}
                  onPointerUp={() => endHoldOrTap(mode === 'reply')}
                  onPointerLeave={() => {
                    if (pressActiveRef.current && Date.now() - pressStartRef.current >= HOLD_THRESHOLD_MS) {
                      endHoldOrTap(mode === 'reply');
                    }
                  }}
                  className="inline-flex cursor-pointer items-center justify-center transition-transform duration-200 hover:scale-[1.03] active:scale-[0.97] [&_.seedling-mascot-button]:[--bloub-size:128px]"
                >
                  <SeedlingMascot
                    state={mascotState}
                    look={mascotLook}
                    label={t('home.mascotLabel')}
                    disableClickInteraction
                  />
                </div>
              </Tooltip>
            </div>

            <h1 className="m-0 text-[24px] font-semibold tracking-[-0.025em] text-foreground">
              {formatTimeAwareGreeting(greetingName, i18n.language)}
            </h1>

            <p className="mt-1.5 min-h-[22px] max-w-lg text-[13.5px] leading-relaxed text-muted-foreground transition-opacity">
              {heroSubtitle}
            </p>

            {browserHandover && onOpenBrowserWork && (
              <div className="home-slot-panel-enter mt-3 inline-flex max-w-lg items-center gap-2.5 rounded-full border border-amber-500/35 bg-amber-500/10 py-1.5 pr-1.5 pl-3.5 text-[12.5px] text-amber-800 dark:border-amber-400/35 dark:bg-amber-400/12 dark:text-amber-200">
                <span className="size-2 shrink-0 animate-pulse rounded-full bg-amber-500" />
                <span className="min-w-0 truncate">
                  {browserHandover.message || '后台网页任务需要你完成登录或验证'}
                </span>
                <button
                  type="button"
                  onClick={() => onOpenBrowserWork(browserHandover.tabId)}
                  className="shrink-0 cursor-pointer rounded-full bg-amber-500 px-3 py-1 text-[11.5px] font-medium text-zinc-950 transition-colors hover:bg-amber-400"
                >
                  前往代劳处理
                </button>
              </div>
            )}
          </section>

          {/* MUTUALLY EXCLUSIVE LOWER SLOT: Idle Briefing Carousel vs Voice/Typing/Thinking Pill vs Inline Reply */}
          <div
            className={`home-stage-slot w-full ${
              isReplyMode ? 'mt-4 flex min-h-0 flex-1 flex-col' : 'mt-6'
            }`}
          >
            {mode === 'idle' && (
              <div className="home-slot-panel-enter w-full space-y-5">
                {briefing && briefing.provider_errors.length > 0 && (
                  <div className="rounded-xl bg-amber-500/8 px-4 py-2.5 text-center text-[12.5px] text-amber-700 dark:text-amber-300">
                    {t('home.providerErrorBanner', {
                      names: briefing.provider_errors.map((e) => e.provider_name).join('、'),
                    })}
                  </div>
                )}

                {hasCollisions && briefing && (
                  <section className="rounded-2xl border border-red-500/25 bg-red-500/[0.03] px-5 py-4">
                    <div className="mb-2.5 flex items-center gap-2 text-[13px] font-medium text-red-600 dark:text-red-400">
                      <AlertTriangle size={14} />
                      <span>{t('home.collisionsTitle', { count: briefing.collisions.length })}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {briefing.collisions.map((collision) => (
                        <div
                          key={collision.cross_key}
                          className="rounded-lg border border-red-500/20 bg-background/90 px-2.5 py-1 text-[12px]"
                        >
                          <span className="font-mono font-medium text-foreground">
                            {collision.cross_key}
                          </span>
                          <span className="mx-1.5 text-muted-foreground">·</span>
                          <span className="text-muted-foreground">
                            {collision.workbench_names.join(' × ')}
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                )}

                {/* Expandable Stacked Card Carousel (renders empty whitespace when 0 cards) */}
                {cards.length > 0 && (
                  <HomeStackedCarousel
                    cards={cards}
                    busyCardId={busyCardId}
                    expandedCardIds={expandedCardIds}
                    onToggleCardDetail={(cardId) =>
                      setExpandedCardIds((prev) => ({ ...prev, [cardId]: !prev[cardId] }))
                    }
                    onSignalAction={(card, action, optionId) =>
                      void handleSignalAction(card, action, optionId)
                    }
                    resolvedTheme={resolvedTheme}
                    keyboardNavEnabled={!memoryOpen && !automationsOpen}
                  />
                )}
              </div>
            )}

            {(mode === 'voice' || mode === 'typing' || mode === 'thinking') && (
              <div className="home-slot-panel-enter w-full">
                <HomeComposerBeamPill
                  mode={mode}
                  resolvedTheme={resolvedTheme}
                  reducedMotion={reducedMotion}
                  voiceState={mode === 'typing' ? typingVoice.state : voice.state}
                  voiceConfirmedText={mode === 'typing' ? typingVoice.confirmedText : voice.confirmedText}
                  voiceInterimText={mode === 'typing' ? typingVoice.interimText : voice.interimText}
                  levelRef={mode === 'typing' ? typingVoice.levelRef : voice.levelRef}
                  statusText={
                    mode === 'thinking'
                      ? '正在帮你看最新情况…'
                      : voiceStatusText
                  }
                  inputValue={commandInput}
                  hasAttachments={attachedFiles.length > 0}
                  onInputChange={handleTypingInputChange}
                  onPickFiles={() => fileInputRef.current?.click()}
                  onToggleTypingVoice={handleToggleTypingVoice}
                  onSubmitText={(e) => void handleTypingSubmit(e)}
                  onDismiss={dismissToHome}
                  inputRef={inputRef}
                />
              </div>
            )}

            {mode === 'reply' && (
              <div className="home-slot-panel-enter flex min-h-0 w-full flex-1 flex-col">
                <HomeInlineReplyCard
                  turns={personal.turns}
                  running={personal.running}
                  resolvedTheme={resolvedTheme}
                  pendingApproval={personal.pendingApproval}
                  pendingQuestion={personal.pendingQuestion}
                  busyAction={personal.busyAction}
                  speechState={
                    latestTurn && speech.activeTurnId === latestTurn.id ? speech.state : 'idle'
                  }
                  speechAnalyserRef={speech.analyserRef}
                  onToggleSpeech={() => {
                    if (!latestTurn?.reply) return;
                    if (speech.activeTurnId === latestTurn.id && speech.state !== 'idle') {
                      speech.stop();
                    } else {
                      void speech.speak(latestTurn.reply, latestTurn.id, { manual: true });
                    }
                  }}
                  onStop={() => {
                    speech.stop();
                    personal.stop();
                  }}
                  onDismiss={dismissToHome}
                  onResolveApproval={(decision) => void personal.resolveApproval(decision)}
                  onAnswerQuestion={(qId, qText, answer) =>
                    void personal.answerQuestion(qId, qText, answer)
                  }
                />
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Unified Bottom-Anchored Shortcut Whisper (consistent across idle & reply follow-up) */}
      <button
        type="button"
        title={isReplyMode ? '按住语音追问，短按打字追问' : '按住说话，短按打字'}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          beginHoldOrTap(isReplyMode);
        }}
        onPointerUp={() => endHoldOrTap(isReplyMode)}
        onPointerLeave={() => {
          if (pressActiveRef.current && Date.now() - pressStartRef.current >= HOLD_THRESHOLD_MS) {
            endHoldOrTap(isReplyMode);
          }
        }}
        className={`absolute bottom-[16px] left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-background/85 px-3 py-1 text-[11.5px] text-muted-foreground backdrop-blur-md transition-all duration-200 hover:bg-muted/80 hover:opacity-100 ${
          showBottomWhisper ? 'cursor-pointer opacity-75' : 'pointer-events-none opacity-0'
        }`}
      >
        <span>按住</span>
        <kbd className="inline-flex items-center rounded-[5px] border border-border/80 bg-muted/70 px-1.5 py-[1.5px] font-mono text-[10.5px] text-muted-foreground">
          Space
        </kbd>
        <span>
          {isSpeakingAloud
            ? '随时插话 · 短按打字'
            : isReplyMode
              ? '语音追问 · 短按打字'
              : '说话 · 短按打字'}
        </span>
      </button>

      {/* Persistent Personal Automations Liquid Glass Popover (croner) */}
      <AutomationsDrawer
        open={automationsOpen}
        anchor={automationsAnchor}
        onClose={() => setAutomationsOpen(false)}
        onChanged={() => void loadBriefing(true)}
      />

      {/* 4-Layer Personal Memory Liquid Glass Popover */}
      <MemoryDrawer
        open={memoryOpen}
        anchor={memoryAnchor}
        organizationId={snapshot.activeOrganizationId ?? null}
        onOpenEpisode={(entry) => void handleOpenMemoryEpisode(entry)}
        onClose={() => {
          setMemoryOpen(false);
          void loadBriefing(true);
        }}
      />
    </div>
  );
}

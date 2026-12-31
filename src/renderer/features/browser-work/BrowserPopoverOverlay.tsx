import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleDot,
  Download,
  Eraser,
  Globe,
  History,
  icons as lucideIcons,
  Images,
  KeyRound,
  Loader2,
  Lock,
  Minus,
  Monitor,
  Pin,
  Play,
  Plus,
  Printer,
  Puzzle,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Tablet,
  Trash2,
  Upload,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  Button,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  ModelPicker,
  resolvePreferredThinkingLevel,
  Tooltip,
} from '@motus-ai/seed-sdk/react';
import {
  buildAgentCapabilityLabels,
  buildAgentPickerModels,
  buildAgentThinkingLabels,
} from '../../components/agent-model-picker';
import { CanvasAnnotationsPreviewCard } from '../../components/CanvasAnnotationsTray';
import { CanvasCommentPill } from '../../components/CanvasCommentPill';
import { useReducedMotion } from '../../hooks/use-reduced-motion';
import { useTheme } from '../../hooks/use-theme';
import {
  getLiquidGlassFloatingStyle,
  LiquidGlassPopover,
  LiquidGlassSection,
  useResolvedGlassAppearance,
  type LiquidGlassAnchor,
} from '../../components/LiquidGlass';
import {
  DUAL_MODEL_VIRTUAL_PROFILE_ID,
  type BuiltinAgentApprovalMode,
  type BuiltinAgentModelSummary,
} from '../../../shared/agent-runtime';
import type {
  SeedInstalledPlugin,
  SeedThemeBindings,
  SeedThemePreference,
} from '../../../shared/contracts';
import type {
  BrowserDevicePreset,
  BrowserExtensionActionSummary,
  BrowserPlaybook,
  BrowserPlaybookStep,
  BrowserPlaybookStepSnapshot,
  BrowserWorkStateSnapshot,
} from '../../../shared/browser-work';
import { userFacingErrorMessage } from '../../lib/errors';
import { mountPluginPopoverDom } from '../plugins/plugin-dom-host';
import { resolveActiveAgentModel } from '../workbench/workbench-attachments';
import { PlaybookStepThumbnail } from './PlaybookStepThumbnail';
import {
  BrowserRecordingPopoverBody,
  buildRecordingStoryboardSlides,
} from './BrowserRecordingSidebar';

const COMPOSER_APPROVAL_OPTIONS: Array<{
  value: BuiltinAgentApprovalMode;
  labelKey: string;
  descKey: string;
  icon: typeof Lock;
  iconClass: string;
}> = [
  {
    value: 'request_approval',
    labelKey: 'browserWork.approval.requestApprovalLabel',
    descKey: 'browserWork.approval.requestApprovalDesc',
    icon: Lock,
    iconClass: 'text-foreground/75',
  },
  {
    value: 'auto_write',
    labelKey: 'browserWork.approval.autoWriteLabel',
    descKey: 'browserWork.approval.autoWriteDesc',
    icon: Shield,
    iconClass: 'text-[#007aff] dark:text-[#60a5fa]',
  },
  {
    value: 'full_access',
    labelKey: 'browserWork.approval.fullAccessLabel',
    descKey: 'browserWork.approval.fullAccessDesc',
    icon: ShieldAlert,
    iconClass: 'text-[#c2410c] dark:text-amber-400',
  },
];

const DEVICE_PRESETS: Array<{
  id: BrowserDevicePreset;
  labelKey: string;
  descKey: string;
  icon: typeof Monitor;
}> = [
  {
    id: 'desktop',
    labelKey: 'browserWork.device.desktopLabel',
    descKey: 'browserWork.device.desktopDesc',
    icon: Monitor,
  },
  {
    id: 'mobile',
    labelKey: 'browserWork.device.mobileLabel',
    descKey: 'browserWork.device.mobileDesc',
    icon: Smartphone,
  },
  {
    id: 'tablet',
    labelKey: 'browserWork.device.tabletLabel',
    descKey: 'browserWork.device.tabletDesc',
    icon: Tablet,
  },
];

function OmniboxFavicon({ url }: { url?: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url && failedUrl !== url) {
    return (
      <img
        src={url}
        alt=""
        onError={() => setFailedUrl(url)}
        className="h-4 w-4 shrink-0 rounded-[4px] object-contain"
      />
    );
  }
  return <Globe size={14} strokeWidth={1.8} className="shrink-0 text-muted-foreground/70" aria-hidden="true" />;
}

function PopoverExtensionIcon({
  icon,
  iconSources,
  resolvedTheme,
  size = 15,
}: {
  icon?: string;
  iconSources?: { light: string; dark?: string };
  resolvedTheme: 'light' | 'dark';
  size?: number;
}) {
  const src = iconSources
    ? resolvedTheme === 'dark'
      ? iconSources.dark || iconSources.light
      : iconSources.light
    : undefined;
  if (src) {
    return (
      <img
        src={src}
        alt=""
        style={{ width: size, height: size }}
        className="shrink-0 rounded-[4px] object-contain"
      />
    );
  }
  if (icon) {
    const pascal = icon.replace(/(^|-)([a-z])/g, (_m, _d, ch: string) => ch.toUpperCase());
    const IconComp = lucideIcons[pascal as keyof typeof lucideIcons];
    if (IconComp) {
      return <IconComp size={size} strokeWidth={1.85} className="shrink-0 text-foreground/80" aria-hidden="true" />;
    }
  }
  return <Puzzle size={size} strokeWidth={1.85} className="shrink-0 text-foreground/75" aria-hidden="true" />;
}

function BrowserExtensionPopoverBody({
  pluginId,
  viewType,
}: {
  pluginId: string;
  viewType: string;
}) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    setLoading(true);
    setErrorMsg(null);
    return mountPluginPopoverDom(
      pluginId,
      viewType,
      el,
      (err) => setErrorMsg(userFacingErrorMessage(err)),
      (nextLoading) => setLoading(nextLoading),
    );
  }, [pluginId, viewType]);

  return (
    <div className="relative min-h-[120px] max-h-[520px] overflow-y-auto">
      {loading && !errorMsg && (
        <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-muted-foreground">
          <Loader2 size={14} className="animate-spin" aria-hidden="true" />
          <span>{t('browserWork.extensions.loadingView')}</span>
        </div>
      )}
      {errorMsg && (
        <div className="px-3.5 py-4 text-[12px] leading-relaxed text-destructive">
          {errorMsg}
        </div>
      )}
      <div ref={containerRef} className={loading && !errorMsg ? 'hidden' : 'block'} />
    </div>
  );
}

/**
 * Rendered inside the top-most transparent WebContentsView (`#/browser-overlay/popover`).
 * Directly mounts the client's unified `LiquidGlassPopover` (`vault`) and SDK `DropdownMenu`
 * (`more-menu`) anchored to the trigger button coordinates reported by the main window.
 */
export function BrowserPopoverOverlay() {
  const { t } = useTranslation();
  const [state, setState] = useState<BrowserWorkStateSnapshot | null>(null);
  const [themePreference, setThemePreference] = useState<SeedThemePreference>('system');
  const [themeBindings, setThemeBindings] = useState<SeedThemeBindings | undefined>(undefined);
  const [plugins, setPlugins] = useState<SeedInstalledPlugin[] | undefined>(undefined);
  const [hasUser, setHasUser] = useState(false);
  const { resolvedTheme } = useTheme(hasUser ? themePreference : 'system', {
    bindings: hasUser ? themeBindings : undefined,
    plugins,
  });
  const glassAppearance = useResolvedGlassAppearance();
  const reducedMotion = useReducedMotion();
  const floatingGlassPillStyle = useMemo(
    () => getLiquidGlassFloatingStyle(glassAppearance, 'pill'),
    [glassAppearance],
  );
  const floatingGlassPanelStyle = useMemo(
    () => getLiquidGlassFloatingStyle(glassAppearance, 'panel'),
    [glassAppearance],
  );
  const [subMenu, setSubMenu] = useState<'root' | 'device'>('root');
  const [optionsSubMenu, setOptionsSubMenu] = useState<'root' | 'approval'>('root');
  const [agentModels, setAgentModels] = useState<BuiltinAgentModelSummary[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [defaultApprovalMode, setDefaultApprovalMode] =
    useState<BuiltinAgentApprovalMode>('request_approval');
  const [findQuery, setFindQuery] = useState('');
  const [storyboardPlaybookId, setStoryboardPlaybookId] = useState<string | null>(null);
  const [storyboardDetail, setStoryboardDetail] = useState<{
    playbook: BrowserPlaybook;
    snapshots: Record<string, BrowserPlaybookStepSnapshot>;
  } | null>(null);
  const [lightboxPreview, setLightboxPreview] = useState<{
    indexLabel: string;
    step: BrowserPlaybookStep;
    snapshot?: BrowserPlaybookStepSnapshot;
  } | null>(null);
  const [paramRunPlaybookId, setParamRunPlaybookId] = useState<string | null>(null);
  const [paramDrafts, setParamDrafts] = useState<Record<string, string>>({});
  const [confirmDeletePlaybookId, setConfirmDeletePlaybookId] = useState<string | null>(null);
  const [recordingPreviewIndex, setRecordingPreviewIndex] = useState<number | null>(null);
  const [exitingPopover, setExitingPopover] = useState<
    'recording' | 'playbooks' | 'vault' | 'extensions' | 'extension-view' | null
  >(null);
  const exitingPopoverRef = useRef<
    'recording' | 'playbooks' | 'vault' | 'extensions' | 'extension-view' | null
  >(null);
  const stateRef = useRef<BrowserWorkStateSnapshot | null>(null);
  stateRef.current = state;
  const exitFallbackTimerRef = useRef<number | null>(null);
  const optionsCardRef = useRef<HTMLDivElement>(null);
  const omniboxListRef = useRef<HTMLDivElement>(null);
  const pendingPopoverSwitchRef = useRef<BrowserWorkStateSnapshot['popover']>(null);
  const annotationVoiceActiveRef = useRef(false);
  const agentModelsCountRef = useRef(0);
  agentModelsCountRef.current = agentModels.length;

  const close = useCallback(() => {
    if (exitFallbackTimerRef.current) {
      window.clearTimeout(exitFallbackTimerRef.current);
      exitFallbackTimerRef.current = null;
    }
    exitingPopoverRef.current = null;
    setExitingPopover(null);
    setSubMenu('root');
    setOptionsSubMenu('root');
    setStoryboardPlaybookId(null);
    setStoryboardDetail(null);
    setLightboxPreview(null);
    setParamRunPlaybookId(null);
    setConfirmDeletePlaybookId(null);
    setRecordingPreviewIndex(null);
    void window.motusSeed.browserWorkClosePopover();
  }, []);

  const requestAnimatedClose = useCallback(
    (kind: 'recording' | 'playbooks' | 'vault' | 'extensions' | 'extension-view') => {
      if (reducedMotion) {
        close();
        return;
      }
      if (exitingPopoverRef.current === kind) return;
      exitingPopoverRef.current = kind;
      setExitingPopover(kind);
      void window.motusSeed.browserWorkOpenPopover?.(null);
      if (exitFallbackTimerRef.current) {
        window.clearTimeout(exitFallbackTimerRef.current);
      }
      exitFallbackTimerRef.current = window.setTimeout(() => {
        exitFallbackTimerRef.current = null;
        if (exitingPopoverRef.current === kind) {
          close();
        }
      }, 240);
    },
    [close, reducedMotion],
  );

  const handleGlassExitComplete = useCallback(
    (kind: 'recording' | 'playbooks' | 'vault' | 'extensions' | 'extension-view') => {
      const isMainClosingThis =
        stateRef.current?.popover === kind && Boolean(stateRef.current?.popoverClosing);
      if (exitingPopoverRef.current !== kind && !isMainClosingThis) return;
      close();
    },
    [close],
  );

  useEffect(() => {
    if (
      pendingPopoverSwitchRef.current &&
      (state?.popover === pendingPopoverSwitchRef.current || state?.popover === null)
    ) {
      pendingPopoverSwitchRef.current = null;
    }
    if (state?.popoverClosing) return;
    if (exitFallbackTimerRef.current) {
      window.clearTimeout(exitFallbackTimerRef.current);
      exitFallbackTimerRef.current = null;
    }
    exitingPopoverRef.current = null;
    setExitingPopover(null);
  }, [state?.popover, state?.popoverClosing]);

  useEffect(() => {
    return () => {
      if (exitFallbackTimerRef.current) {
        window.clearTimeout(exitFallbackTimerRef.current);
        exitFallbackTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    const applySnapshot = (snap?: {
      user?: unknown;
      themePreference?: SeedThemePreference;
      themeBindings?: SeedThemeBindings;
      plugins?: SeedInstalledPlugin[];
      agentApprovalMode?: BuiltinAgentApprovalMode;
    }) => {
      if (!snap) return;
      if ('user' in snap) setHasUser(Boolean(snap.user));
      if (snap.themePreference) setThemePreference(snap.themePreference);
      if (snap.themeBindings !== undefined) setThemeBindings(snap.themeBindings);
      if (snap.plugins) setPlugins(snap.plugins);
      if (snap.agentApprovalMode) setDefaultApprovalMode(snap.agentApprovalMode);
    };
    void window.motusSeed.snapshot().then(applySnapshot).catch(() => undefined);
    void window.motusSeed.browserWorkGetState().then((s) => {
      setState(s);
      setFindQuery(s.findInPage.query);
    });
    const unsub = window.motusSeed.subscribe((ev) => {
      if (ev.type === 'snapshot.changed') {
        applySnapshot(ev.snapshot);
      } else if (ev.type === 'browser_work.changed') {
        setState(ev.state);
        if (ev.state.popover === null) {
          setSubMenu('root');
          setOptionsSubMenu('root');
        }
        if (ev.state.popover !== 'find' && !ev.state.findInPage.active) {
          setFindQuery('');
        }
      }
    });
    return () => {
      unsub();
    };
  }, []);

  const loadAgentModels = useCallback(() => {
    if (agentModelsCountRef.current === 0) {
      setModelsLoading(true);
    }
    void window.motusSeed
      .agentSettingsSnapshot()
      .then((snap) => {
        const list = (snap.models ?? []).filter((m) => m.id !== DUAL_MODEL_VIRTUAL_PROFILE_ID);
        setAgentModels(list);
      })
      .catch(() => undefined)
      .finally(() => setModelsLoading(false));
  }, []);

  useEffect(() => {
    loadAgentModels();
  }, [loadAgentModels]);

  useEffect(() => {
    if (state?.popover !== 'composer-options') return;
    setOptionsSubMenu('root');
    loadAgentModels();
  }, [loadAgentModels, state?.popover]);

  useEffect(() => {
    if (state?.popover !== 'composer-options') return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (optionsCardRef.current?.contains(target)) return;
      if (
        target.closest('[data-slot="model-picker-frame"], [data-slot="model-picker-detail-card"]') ||
        document.querySelector('[data-slot="model-picker-frame"]')
      ) {
        return;
      }
      close();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (document.querySelector('[data-slot="model-picker-frame"]')) {
        return;
      }
      event.preventDefault();
      if (optionsSubMenu === 'approval') {
        setOptionsSubMenu('root');
      } else {
        close();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [close, optionsSubMenu, state?.popover]);

  useEffect(() => {
    if (!lightboxPreview && recordingPreviewIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (lightboxPreview) {
          setLightboxPreview(null);
        } else if (recordingPreviewIndex !== null) {
          setRecordingPreviewIndex(null);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightboxPreview, recordingPreviewIndex]);

  useEffect(() => {
    if (state?.popover !== 'find') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setFindQuery('');
        void window.motusSeed.browserWorkStopFindInPage();
        void window.motusSeed.browserWorkClosePopover();
        void window.motusSeed.browserWorkFocusOverlay('page');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state?.popover]);

  useEffect(() => {
    if (state?.popover !== 'annotations-preview') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [close, state?.popover]);

  useEffect(() => {
    if (
      state?.popover !== 'more-menu' &&
      state?.popover !== 'composer-options' &&
      state?.popover !== 'annotations-preview'
    ) {
      return;
    }
    let openedW = 0;
    let openedH = 0;
    const rafId = requestAnimationFrame(() => {
      openedW = window.innerWidth;
      openedH = window.innerHeight;
    });
    const handleResize = () => {
      if (pendingPopoverSwitchRef.current) return;
      if (openedW === 0 || openedH === 0) {
        openedW = window.innerWidth;
        openedH = window.innerHeight;
        return;
      }
      if (window.innerWidth !== openedW || window.innerHeight !== openedH) {
        close();
      }
    };
    window.addEventListener('resize', handleResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
    };
  }, [close, state?.popover]);

  const viewportOffsetX = state?.popoverViewportOffsetX ?? 0;
  const viewportOffsetY = state?.popoverViewportOffsetY ?? 0;

  const liquidAnchor = useMemo<LiquidGlassAnchor | null>(() => {
    const a = state?.popoverAnchor;
    if (!a) return null;
    const adjustedX = a.x - viewportOffsetX;
    const adjustedY = a.y - viewportOffsetY;
    // Leave 2px extra headroom below the clipped top edge of popoverView so the caret apex and
    // spring overshoot (`y: -2`) never get sliced flat at `y = 0`.
    const topClipHeadroom = viewportOffsetY > 0 ? 2 : 0;
    return {
      top: adjustedY + topClipHeadroom,
      left: adjustedX,
      right: adjustedX + a.width,
      bottom: adjustedY + a.height + topClipHeadroom,
      width: a.width,
      height: a.height,
    };
  }, [state?.popoverAnchor, viewportOffsetX, viewportOffsetY]);

  const anchorBoxStyle: CSSProperties = state?.popoverAnchor
    ? {
        left: state.popoverAnchor.x - viewportOffsetX,
        top: state.popoverAnchor.y - viewportOffsetY,
        width: state.popoverAnchor.width,
        height: state.popoverAnchor.height,
      }
    : { left: -9999, top: -9999, width: 0, height: 0 };

  const activeTab = state?.tabs.find((t) => t.active) ?? state?.tabs[0] ?? null;
  const zoomPct = Math.round((activeTab?.zoomFactor ?? 1) * 100);
  const canStartRecording = Boolean(
    activeTab &&
      !activeTab.isBlank &&
      state &&
      state.mode !== 'recording' &&
      state.mode !== 'agent_driving' &&
      state.mode !== 'waiting_user' &&
      state.mode !== 'annotating',
  );
  const startRecordingTooltip = !activeTab || activeTab.isBlank
    ? t('browserWork.playbooks.startRecordingTooltipNeedPage')
    : state?.mode === 'agent_driving' || state?.mode === 'waiting_user'
      ? t('browserWork.playbooks.startRecordingTooltipWaitTask')
      : state?.mode === 'annotating'
        ? t('browserWork.playbooks.startRecordingTooltipExitAnnotate')
        : t('browserWork.playbooks.startRecordingTooltipReady');
  const handleStartRecording = () => {
    if (!canStartRecording) return;
    close();
    void window.motusSeed.browserWorkRecordingStart();
  };

  const selectedModelId = state?.composer.modelId || '';
  const activeAgentModel = useMemo(
    () => resolveActiveAgentModel(agentModels, selectedModelId),
    [agentModels, selectedModelId],
  );
  const activeThinkingLevel = useMemo(
    () =>
      resolvePreferredThinkingLevel(
        activeAgentModel?.thinking_levels,
        state?.composer.thinkingLevel || undefined,
        activeAgentModel?.default_thinking_level,
      ),
    [activeAgentModel, state?.composer.thinkingLevel],
  );
  const pickerModels = useMemo(
    () =>
      buildAgentPickerModels(agentModels, {
        resolvedTheme,
        visionTagLabel: t('workbench.hero.visionModelTag'),
        textOnlyTagLabel: t('workbench.hero.textOnlyModelTag'),
        thinkingTagLabel: t('workbench.thinking.capabilityTag'),
        capabilityLabels: buildAgentCapabilityLabels(t),
      }),
    [agentModels, resolvedTheme, t],
  );
  const thinkingLabels = useMemo(() => buildAgentThinkingLabels(t), [t]);
  const activeApprovalMode: BuiltinAgentApprovalMode =
    state?.composer.approvalMode || defaultApprovalMode;
  const activeApprovalOption =
    COMPOSER_APPROVAL_OPTIONS.find((item) => item.value === activeApprovalMode) ??
    COMPOSER_APPROVAL_OPTIONS[0]!;
  const ActiveApprovalIcon = activeApprovalOption.icon;

  const optionsCardStyle = useMemo<CSSProperties>(() => {
    const a = state?.popoverAnchor;
    if (!a) return { right: 24, bottom: 92 };
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const right = Math.max(12, Math.min(winW - 296, winW - (a.x + a.width)));
    const bottom = Math.max(16, winH - a.y + 14);
    return { right, bottom };
  }, [state?.popoverAnchor]);

  const activeAnnotation = useMemo(() => {
    if (!state?.activeAnnotationId) return null;
    const idx = state.annotations.findIndex((item) => item.id === state.activeAnnotationId);
    if (idx < 0) return null;
    return { item: state.annotations[idx]!, index: idx + 1 };
  }, [state?.activeAnnotationId, state?.annotations]);

  const annotationCommentPositionStyle = useMemo<CSSProperties>(() => {
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const a = state?.popoverAnchor;
    const pinX = Math.max(18, Math.min(winW - 18, a?.x ?? Math.round(winW / 2)));
    const pinY = Math.max(18, Math.min(winH - 18, a?.y ?? Math.round(winH / 2)));
    const estPillW = 310;
    const estPillH = 54;
    const openLeft = pinX + estPillW + 24 > winW && pinX > estPillW + 20;
    const clampedTop = Math.max(10 + estPillH / 2, Math.min(winH - 10 - estPillH / 2, pinY));
    return {
      top: clampedTop,
      ...(openLeft ? { right: Math.max(12, winW - pinX + 18) } : { left: Math.max(12, pinX + 18) }),
      transform: 'translateY(-50%)',
    };
  }, [state?.popoverAnchor]);

  const annotationsPreviewPositionStyle = useMemo<CSSProperties>(() => {
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 800;
    const a = state?.popoverAnchor;
    if (!a) return { left: 24, bottom: 92 };
    const left = Math.max(12, Math.min(winW - 372, a.x));
    const bottom = Math.max(16, winH - a.y + 8);
    return { left, bottom };
  }, [state?.popoverAnchor]);

  const openModal = (panel: BrowserWorkStateSnapshot['modalPanel']) => {
    setSubMenu('root');
    void window.motusSeed.browserWorkClosePopover();
    void window.motusSeed.browserWorkSetModalPanel(panel);
  };

  useEffect(() => {
    if (state?.popover !== 'recording' && recordingPreviewIndex !== null) {
      setRecordingPreviewIndex(null);
    }
  }, [state?.popover, recordingPreviewIndex]);

  useEffect(() => {
    if (state?.popover !== 'omnibox') return;
    const idx = state.omnibox?.activeIndex ?? -1;
    if (idx < 0) return;
    const el = omniboxListRef.current?.querySelectorAll<HTMLElement>('[role="option"]')[idx];
    el?.scrollIntoView?.({ block: 'nearest' });
  }, [state?.popover, state?.omnibox?.activeIndex]);

  const recordingSlides = useMemo(
    () =>
      state?.recording?.active
        ? buildRecordingStoryboardSlides(state.recording, activeTab?.title, t)
        : [],
    [state?.recording, activeTab?.title, t],
  );
  const recordingPreviewSlide =
    recordingPreviewIndex !== null ? (recordingSlides[recordingPreviewIndex] ?? null) : null;

  if (state?.popover === 'omnibox') {
    const suggestions = state.omnibox?.suggestions ?? [];
    const activeIndex = state.omnibox?.activeIndex ?? -1;
    if (suggestions.length === 0) return null;
    return (
      <div className="px-4 pt-1 pb-6">
        <div
          style={floatingGlassPanelStyle}
          className="overflow-hidden rounded-[14px] text-popover-foreground"
        >
          <div
            ref={omniboxListRef}
            role="listbox"
            aria-label={t('browserWork.startPage.suggestionsAria')}
            className="max-h-[calc(100vh-28px)] space-y-0.5 overflow-y-auto overscroll-contain p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {suggestions.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                onMouseDown={(e) => {
                  e.preventDefault();
                  void window.motusSeed.browserWorkNavigate({ url: item.url });
                }}
                className={`flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 py-1.5 text-left text-[13px] leading-5 transition-colors outline-none select-none ${
                  idx === activeIndex
                    ? 'bg-black/[0.055] dark:bg-white/[0.10]'
                    : 'hover:bg-black/[0.055] dark:hover:bg-white/[0.10]'
                }`}
              >
                <OmniboxFavicon url={item.faviconUrl} />
                <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
                  <span className="max-w-[58%] shrink-0 truncate font-normal text-foreground">
                    {item.title}
                  </span>
                  <span className="shrink-0 text-muted-foreground/55">—</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground/75">
                    {item.displayUrl}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (state?.popover === 'find') {
    return (
      <div className="p-3">
        <div
          style={floatingGlassPillStyle}
          className="flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] text-popover-foreground"
        >
          <Search size={14} strokeWidth={1.8} className="shrink-0 text-muted-foreground" />
          <input
            autoFocus
            type="text"
            value={findQuery}
            placeholder={t('browserWork.menu.findPlaceholder')}
            onChange={(e) => {
              const next = e.target.value;
              setFindQuery(next);
              void window.motusSeed.browserWorkFindInPage(next, true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void window.motusSeed.browserWorkFindInPage(findQuery, !e.shiftKey);
              }
            }}
            className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
          />
          {findQuery && (
            <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">
              {state.findInPage.matches > 0
                ? `${state.findInPage.activeMatchOrdinal}/${state.findInPage.matches}`
                : '0/0'}
            </span>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('browserWork.menu.prevMatch')}
            onClick={() => void window.motusSeed.browserWorkFindInPage(findQuery, false)}
            className="size-6 rounded-full text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft size={14} strokeWidth={1.8} />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('browserWork.menu.nextMatch')}
            onClick={() => void window.motusSeed.browserWorkFindInPage(findQuery, true)}
            className="size-6 rounded-full text-muted-foreground hover:text-foreground"
          >
            <ChevronRight size={14} strokeWidth={1.8} />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t('browserWork.menu.closeFind')}
            onClick={() => {
              setFindQuery('');
              void window.motusSeed.browserWorkStopFindInPage();
              close();
            }}
            className="size-6 rounded-full text-muted-foreground hover:text-foreground"
          >
            <X size={13.5} strokeWidth={1.8} />
          </Button>
        </div>
      </div>
    );
  }

  return (
    <>
      <LiquidGlassPopover
        open={
          state?.popover === 'recording' &&
          !state?.popoverClosing &&
          exitingPopover !== 'recording' &&
          Boolean(state?.recording?.active) &&
          Boolean(liquidAnchor)
        }
        anchor={state?.popover === 'recording' ? liquidAnchor : null}
        align="right"
        width={recordingPreviewSlide ? 520 : 348}
        closeOnResize={false}
        onClose={() => requestAnimatedClose('recording')}
        onExitComplete={() => handleGlassExitComplete('recording')}
        ariaLabel={t('browserWork.recording.popoverAria')}
        headerLeft={
          recordingPreviewSlide ? (
            <button
              type="button"
              onClick={() => setRecordingPreviewIndex(null)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <ChevronLeft size={15} />
              <span className="tabular-nums">
                {t('browserWork.recording.stepIndexOfTotal', {
                  current: recordingPreviewSlide.indexLabel,
                  total: String(recordingSlides.length).padStart(2, '0'),
                })}
              </span>
            </button>
          ) : (
            <>
              <span
                aria-hidden="true"
                className={`size-2 shrink-0 rounded-full ${
                  state?.recording?.paused ? 'bg-amber-500' : 'animate-pulse bg-red-500'
                }`}
              />
              <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
                {state?.recording?.paused
                  ? t('browserWork.recording.statusPaused')
                  : t('browserWork.recording.statusRecording')}
              </span>
            </>
          )
        }
        headerRight={
          recordingPreviewSlide && recordingPreviewIndex !== null ? (
            <div className="flex items-center gap-0.5">
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={recordingPreviewIndex <= 0}
                aria-label={t('browserWork.recording.prevStep')}
                onClick={() =>
                  setRecordingPreviewIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : prev))
                }
                className="size-6 rounded-md text-muted-foreground hover:text-foreground"
              >
                <ChevronLeft size={14} />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={recordingPreviewIndex >= recordingSlides.length - 1}
                aria-label={t('browserWork.recording.nextStep')}
                onClick={() =>
                  setRecordingPreviewIndex((prev) =>
                    prev !== null && prev < recordingSlides.length - 1 ? prev + 1 : prev,
                  )
                }
                className="size-6 rounded-md text-muted-foreground hover:text-foreground"
              >
                <ChevronRight size={14} />
              </Button>
            </div>
          ) : (
            <span className="shrink-0 rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground dark:bg-white/[0.10]">
              {t('browserWork.recording.stepCount', { count: recordingSlides.length })}
            </span>
          )
        }
        bodyClassName="p-0"
      >
        {state?.recording && (
          <BrowserRecordingPopoverBody
            recording={state.recording}
            pageTitle={activeTab?.title}
            previewSlideIndex={recordingPreviewIndex}
            onPreviewSlide={setRecordingPreviewIndex}
            onActionClose={close}
          />
        )}
      </LiquidGlassPopover>

      <LiquidGlassPopover
        open={
          state?.popover === 'playbooks' &&
          !state?.popoverClosing &&
          exitingPopover !== 'playbooks' &&
          Boolean(liquidAnchor)
        }
        anchor={state?.popover === 'playbooks' ? liquidAnchor : null}
        align="right"
        width={lightboxPreview ? 520 : 348}
        closeOnResize={false}
        onClose={() => requestAnimatedClose('playbooks')}
        onExitComplete={() => handleGlassExitComplete('playbooks')}
        ariaLabel={t('browserWork.playbooks.title')}
        headerLeft={
          lightboxPreview ? (
            <button
              type="button"
              onClick={() => setLightboxPreview(null)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <ChevronLeft size={15} />
              <span className="tabular-nums">
                {t('browserWork.playbooks.stepLabel', { index: lightboxPreview.indexLabel })}
              </span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
              <span>{t('browserWork.playbooks.title')}</span>
              {(state?.playbooks.length ?? 0) > 0 && (
                <span className="rounded-full bg-black/[0.06] px-1.5 text-[10px] font-medium tabular-nums text-foreground dark:bg-white/[0.12]">
                  {state?.playbooks.length}
                </span>
              )}
            </span>
          )
        }
        headerRight={
          !lightboxPreview && (state?.playbooks.length ?? 0) > 0 ? (
            <Tooltip content={startRecordingTooltip} side="bottom">
              <span className="inline-flex shrink-0">
                <button
                  type="button"
                  disabled={!canStartRecording}
                  onClick={handleStartRecording}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-white/[0.08]"
                >
                  <CircleDot size={12.5} strokeWidth={1.85} aria-hidden="true" />
                  <span>{t('browserWork.playbooks.startRecording')}</span>
                </button>
              </span>
            </Tooltip>
          ) : undefined
        }
        bodyClassName="p-0"
      >
        <div className="max-h-[74vh] space-y-2.5 overflow-y-auto p-3.5 text-xs [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {lightboxPreview ? (
            <div className="space-y-2.5">
              <div className="text-[12.5px] font-medium text-foreground">{lightboxPreview.step.intent}</div>
              <PlaybookStepThumbnail
                step={lightboxPreview.step}
                snapshot={lightboxPreview.snapshot}
                size="lg"
              />
            </div>
          ) : !state || state.playbooks.length === 0 ? (
            /* Empty State — Direct Floating Layout on Liquid Glass (matches Workbench Publish popover) */
            <div className="space-y-3 px-0.5 py-0.5">
              <div className="flex items-start gap-2.5">
                <ScrollText size={16} strokeWidth={1.8} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-foreground">
                    {t('browserWork.playbooks.emptyTitle')}
                  </div>
                  <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                    {!activeTab || activeTab.isBlank
                      ? t('browserWork.playbooks.emptyDescNeedPage')
                      : t('browserWork.playbooks.emptyDescReady')}
                  </p>
                </div>
              </div>
              <Tooltip content={startRecordingTooltip} side="bottom">
                <span className="block w-full">
                  <Button
                    type="button"
                    size="default"
                    disabled={!canStartRecording}
                    onClick={handleStartRecording}
                    className="w-full"
                  >
                    <CircleDot size={14} strokeWidth={1.85} aria-hidden="true" />
                    <span>{t('browserWork.playbooks.startRecording')}</span>
                  </Button>
                </span>
              </Tooltip>
            </div>
          ) : (
            <>
              {state.pendingPlaybookHealUpdate && (
                <LiquidGlassSection className="space-y-2 p-3 text-[12px]">
                  <div className="flex items-start gap-2">
                    <Sparkles size={13.5} className="mt-0.5 shrink-0 text-foreground/75" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-foreground">
                        {t('browserWork.playbooks.healTitle', {
                          name: state.pendingPlaybookHealUpdate.playbook_name,
                        })}
                      </div>
                      <div className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                        {t('browserWork.playbooks.healDesc')}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-1.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => void window.motusSeed.browserWorkPlaybookHealDismiss()}
                      className="h-6 rounded-md px-2 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      {t('browserWork.playbooks.healDismiss')}
                    </Button>
                    <button
                      type="button"
                      onClick={() =>
                        void window.motusSeed.browserWorkPlaybookHealApply(
                          state.pendingPlaybookHealUpdate?.id,
                        )
                      }
                      className="inline-flex h-[24px] shrink-0 cursor-pointer items-center rounded-[6px] bg-white/90 px-2 text-[11.5px] font-medium leading-none text-[#007aff] shadow-[0_1px_1.5px_rgba(10,10,12,0.06)] transition-colors hover:bg-white dark:bg-white/[0.12] dark:text-[#0a84ff] dark:hover:bg-white/[0.18]"
                    >
                      {t('browserWork.playbooks.healApply')}
                    </button>
                  </div>
                </LiquidGlassSection>
              )}
              <LiquidGlassSection divided padded={false} className="overflow-hidden">
                {state.playbooks.map((pb) => {
                  const host = (() => {
                    try {
                      return new URL(pb.site_origin).host || pb.site_origin;
                    } catch {
                      return pb.site_origin;
                    }
                  })();
                  const isStoryboardOpen = storyboardPlaybookId === pb.id;
                  const isParamOpen = paramRunPlaybookId === pb.id;
                  const isConfirmDelete = confirmDeletePlaybookId === pb.id;
                  const showSecondaryActions = isStoryboardOpen || isConfirmDelete;
                  const toggleStoryboard = () => {
                    if (isStoryboardOpen) {
                      setStoryboardPlaybookId(null);
                      setStoryboardDetail(null);
                      return;
                    }
                    setParamRunPlaybookId(null);
                    setConfirmDeletePlaybookId(null);
                    setStoryboardPlaybookId(pb.id);
                    setStoryboardDetail(null);
                    void window.motusSeed
                      .browserWorkPlaybookGet(pb.id)
                      .then((res) => {
                        if (res?.playbook) {
                          setStoryboardDetail({
                            playbook: res.playbook,
                            snapshots: res.snapshots ?? {},
                          });
                        }
                      })
                      .catch(() => setStoryboardDetail(null));
                  };
                  return (
                    <div
                      key={pb.id}
                      className="group/playbook px-3 py-2.5 text-[12px] transition-colors hover:bg-black/[0.025] dark:hover:bg-white/[0.04]"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={toggleStoryboard}
                          className="min-w-0 flex-1 cursor-pointer rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/30"
                        >
                          <div className="truncate font-medium text-foreground">{pb.name}</div>
                          <div className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-muted-foreground">
                            {host && <span className="truncate">{host}</span>}
                            <span className="shrink-0">
                              {t('browserWork.playbooks.stepCountShort', { count: pb.step_count })}
                            </span>
                            {pb.snapshot_count && pb.snapshot_count > 0 && (
                              <span className="shrink-0">
                                {t('browserWork.playbooks.snapshotCountShort', {
                                  count: pb.snapshot_count,
                                })}
                              </span>
                            )}
                            {pb.inputs.length > 0 && (
                              <span className="shrink-0">
                                {t('browserWork.playbooks.inputCountShort', {
                                  count: pb.inputs.length,
                                })}
                              </span>
                            )}
                          </div>
                        </button>
                        <div className="flex shrink-0 items-center gap-1">
                          <div
                            className={`flex items-center gap-0.5 overflow-hidden transition-[max-width,opacity] duration-150 motion-reduce:transition-none ${
                              showSecondaryActions
                                ? 'max-w-[132px] opacity-100'
                                : 'pointer-events-none max-w-0 opacity-0 group-hover/playbook:pointer-events-auto group-hover/playbook:max-w-[132px] group-hover/playbook:opacity-100 group-focus-within/playbook:pointer-events-auto group-focus-within/playbook:max-w-[132px] group-focus-within/playbook:opacity-100'
                            }`}
                          >
                            <Tooltip content={t('browserWork.playbooks.viewStoryboard')} side="top">
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={t('browserWork.playbooks.viewStoryboard')}
                                onClick={toggleStoryboard}
                                className={`size-6 shrink-0 rounded-md ${
                                  isStoryboardOpen
                                    ? 'bg-black/[0.08] text-foreground dark:bg-white/[0.14]'
                                    : 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
                                }`}
                              >
                                <Images size={13} aria-hidden="true" />
                              </Button>
                            </Tooltip>
                            <Tooltip
                              content={
                                isConfirmDelete
                                  ? t('browserWork.playbooks.confirmDeleteTooltip')
                                  : t('browserWork.playbooks.deletePlaybook')
                              }
                              side="top"
                            >
                              <Button
                                variant="ghost"
                                size={isConfirmDelete ? 'xs' : 'icon-xs'}
                                aria-label={
                                  isConfirmDelete
                                    ? t('browserWork.playbooks.confirmDeleteAria')
                                    : t('browserWork.playbooks.deletePlaybook')
                                }
                                onClick={() => {
                                  if (!isConfirmDelete) {
                                    setConfirmDeletePlaybookId(pb.id);
                                    return;
                                  }
                                  setConfirmDeletePlaybookId(null);
                                  void window.motusSeed.browserWorkPlaybookDelete(pb.id);
                                }}
                                className={`shrink-0 rounded-md ${
                                  isConfirmDelete
                                    ? 'h-6 bg-destructive/15 px-2 text-[11px] font-medium text-destructive hover:bg-destructive/20 hover:text-destructive'
                                    : 'size-6 text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
                                }`}
                              >
                                {isConfirmDelete ? (
                                  t('browserWork.playbooks.confirmDeleteButton')
                                ) : (
                                  <Trash2 size={13} aria-hidden="true" />
                                )}
                              </Button>
                            </Tooltip>
                          </div>
                          <Tooltip content={t('browserWork.playbooks.runPlaybookTooltip')} side="top">
                            <button
                              type="button"
                              onClick={() => {
                                if (pb.inputs.length > 0 && !isParamOpen) {
                                  const defaults: Record<string, string> = {};
                                  for (const inp of pb.inputs) {
                                    defaults[inp.key] = inp.default || '';
                                  }
                                  setParamDrafts(defaults);
                                  setParamRunPlaybookId(pb.id);
                                  setStoryboardPlaybookId(null);
                                  setConfirmDeletePlaybookId(null);
                                  return;
                                }
                                close();
                                void window.motusSeed.browserWorkPlaybookRun({
                                  playbookId: pb.id,
                                  ...(isParamOpen ? { params: paramDrafts } : {}),
                                });
                              }}
                              className={`inline-flex h-[24px] shrink-0 cursor-pointer items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium leading-none shadow-[0_1px_1.5px_rgba(10,10,12,0.06)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/30 ${
                                isParamOpen
                                  ? 'bg-[#007aff] text-white hover:bg-[#007aff]/90 dark:bg-[#0a84ff] dark:hover:bg-[#0a84ff]/90'
                                  : 'bg-white/90 text-[#007aff] hover:bg-white dark:bg-white/[0.12] dark:text-[#0a84ff] dark:hover:bg-white/[0.18]'
                              }`}
                            >
                              <Play size={10} className="fill-current" aria-hidden="true" />
                              <span>{t('browserWork.playbooks.runButton')}</span>
                            </button>
                          </Tooltip>
                        </div>
                      </div>

                      {isParamOpen && pb.inputs.length > 0 && (
                        <div className="mt-2.5 space-y-2 rounded-[10px] bg-black/[0.04] p-2.5 dark:bg-white/[0.06]">
                          {pb.inputs.map((inp) => (
                            <label key={inp.key} className="flex flex-col gap-1">
                              <span className="text-[11px] font-medium text-muted-foreground">
                                {inp.label}
                              </span>
                              <Input
                                size="xs"
                                type="text"
                                value={paramDrafts[inp.key] ?? ''}
                                placeholder={
                                  inp.default ||
                                  t('browserWork.playbooks.paramPlaceholder', { label: inp.label })
                                }
                                onChange={(e) =>
                                  setParamDrafts((prev) => ({ ...prev, [inp.key]: e.target.value }))
                                }
                              />
                            </label>
                          ))}
                          <div className="flex items-center justify-end gap-1.5 pt-0.5">
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => setParamRunPlaybookId(null)}
                              className="h-6 rounded-md px-2 text-[11px] text-muted-foreground hover:text-foreground"
                            >
                              {t('browserWork.common.cancel')}
                            </Button>
                            <button
                              type="button"
                              onClick={() => {
                                const params = { ...paramDrafts };
                                close();
                                void window.motusSeed.browserWorkPlaybookRun({
                                  playbookId: pb.id,
                                  params,
                                });
                              }}
                              className="inline-flex h-[24px] shrink-0 cursor-pointer items-center rounded-[6px] bg-white/90 px-2.5 text-[11.5px] font-medium leading-none text-[#007aff] shadow-[0_1px_1.5px_rgba(10,10,12,0.06)] transition-colors hover:bg-white dark:bg-white/[0.12] dark:text-[#0a84ff] dark:hover:bg-white/[0.18]"
                            >
                              {t('browserWork.playbooks.runNow')}
                            </button>
                          </div>
                        </div>
                      )}

                      {isStoryboardOpen && (
                        <div className="mt-2.5 rounded-[10px] bg-black/[0.04] p-2.5 dark:bg-white/[0.06]">
                          {!storyboardDetail ? (
                            <div className="py-4 text-center text-[11.5px] text-muted-foreground">
                              {t('browserWork.playbooks.loadingStoryboard')}
                            </div>
                          ) : (
                            <>
                              <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                                <span>
                                  {Object.keys(storyboardDetail.snapshots).length > 0
                                    ? t('browserWork.playbooks.storyboardSummaryWithImages', {
                                        steps: storyboardDetail.playbook.steps.length,
                                        images: Object.keys(storyboardDetail.snapshots).length,
                                      })
                                    : t('browserWork.playbooks.storyboardSummaryTextOnly', {
                                        steps: storyboardDetail.playbook.steps.length,
                                      })}
                                </span>
                                {Object.keys(storyboardDetail.snapshots).length > 0 && (
                                  <Button
                                    variant="ghost"
                                    size="xs"
                                    onClick={() => {
                                      void window.motusSeed
                                        .browserWorkPlaybookClearSnapshots(pb.id)
                                        .then(() => {
                                          setStoryboardDetail((prev) =>
                                            prev ? { ...prev, snapshots: {} } : null,
                                          );
                                        });
                                    }}
                                    className="h-6 gap-1 rounded-md px-2 text-[11px] text-muted-foreground hover:text-destructive"
                                  >
                                    <Eraser size={11} aria-hidden="true" />
                                    <span>{t('browserWork.playbooks.clearSnapshots')}</span>
                                  </Button>
                                )}
                              </div>
                              <div className="grid max-h-[220px] grid-cols-2 gap-2 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                                {storyboardDetail.playbook.steps.map((step, idx) => {
                                  const snap = storyboardDetail.snapshots[step.id];
                                  const indexLabel = String(idx + 1).padStart(2, '0');
                                  return (
                                    <button
                                      key={step.id}
                                      type="button"
                                      onClick={() =>
                                        setLightboxPreview({ indexLabel, step, snapshot: snap })
                                      }
                                      className="flex cursor-pointer flex-col gap-1 rounded-lg bg-black/[0.035] p-1.5 text-left transition-colors hover:bg-black/[0.065] dark:bg-white/[0.05] dark:hover:bg-white/[0.09]"
                                    >
                                      <PlaybookStepThumbnail step={step} snapshot={snap} size="sm" />
                                      <div className="flex items-start gap-1">
                                        <span className="shrink-0 font-mono text-[9.5px] font-semibold tabular-nums text-muted-foreground">
                                          {indexLabel}
                                        </span>
                                        <span className="line-clamp-2 min-w-0 flex-1 text-[10.5px] leading-snug text-foreground/90">
                                          {step.intent}
                                        </span>
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </LiquidGlassSection>
            </>
          )}
        </div>
      </LiquidGlassPopover>

      <LiquidGlassPopover
        open={
          state?.popover === 'vault' &&
          !state?.popoverClosing &&
          exitingPopover !== 'vault' &&
          Boolean(liquidAnchor)
        }
        anchor={state?.popover === 'vault' ? liquidAnchor : null}
        align="right"
        width={348}
        closeOnResize={false}
        onClose={() => requestAnimatedClose('vault')}
        onExitComplete={() => handleGlassExitComplete('vault')}
        ariaLabel={t('browserWork.vault.title')}
        headerLeft={
          <span className="text-[13px] font-semibold text-foreground">
            {t('browserWork.vault.title')}
          </span>
        }
        bodyClassName="p-0"
      >
        <div className="max-h-[74vh] space-y-2.5 overflow-y-auto p-3.5 text-xs [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {state && state.activeOriginCredentials.length > 0 ? (
            <LiquidGlassSection divided padded={false} className="overflow-hidden">
              {state.activeOriginCredentials.map((cred) => (
                <button
                  key={cred.id}
                  type="button"
                  onClick={() => {
                    close();
                    void window.motusSeed.browserWorkAutofillManual(cred.id);
                  }}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-medium text-foreground">
                      {cred.username || cred.label}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground">{cred.origin}</div>
                  </div>
                  <span className="inline-flex h-[22px] shrink-0 items-center rounded-[6px] bg-white/90 px-2 text-[11px] font-medium leading-none text-[#007aff] shadow-[0_1px_1.5px_rgba(10,10,12,0.06)] dark:bg-white/[0.12] dark:text-[#0a84ff]">
                    {t('browserWork.vault.autofill')}
                  </span>
                </button>
              ))}
            </LiquidGlassSection>
          ) : (
            <div className="px-1 py-0.5 text-[11.5px] leading-relaxed text-muted-foreground">
              {t('browserWork.vault.emptyCurrentSite')}
            </div>
          )}

          <LiquidGlassSection padded={false} className="overflow-hidden">
            <button
              type="button"
              onClick={() => openModal('passwords')}
              className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-[12px] text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <KeyRound size={14} strokeWidth={1.8} className="shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="flex-1 truncate">{t('browserWork.vault.manageAll')}</span>
              <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                {state?.credentialsCount ?? 0}
              </span>
            </button>
          </LiquidGlassSection>
        </div>
      </LiquidGlassPopover>

      <DropdownMenuRoot
        open={state?.popover === 'more-menu' && Boolean(state.popoverAnchor)}
        onOpenChange={(nextOpen) => {
          if (pendingPopoverSwitchRef.current) return;
          if (!nextOpen && state?.popover === 'more-menu') {
            close();
          }
        }}
      >
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            style={anchorBoxStyle}
            className="pointer-events-none fixed"
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          side="bottom"
          sideOffset={6}
          className="min-w-[124px]"
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          {subMenu === 'device' ? (
            <>
              <DropdownMenuItem
                keepOpen
                icon={<ChevronLeft size={14} strokeWidth={1.8} />}
                onSelect={() => setSubMenu('root')}
                className="text-[12px] font-medium text-muted-foreground hover:text-foreground"
              >
                {t('browserWork.menu.backToMenu')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {DEVICE_PRESETS.map((preset) => {
                const Icon = preset.icon;
                const active = (activeTab?.devicePreset ?? 'desktop') === preset.id;
                return (
                  <DropdownMenuItem
                    key={preset.id}
                    icon={<Icon size={14} strokeWidth={1.8} />}
                    onSelect={() => void window.motusSeed.browserWorkSetDevicePreset(preset.id, activeTab?.id)}
                  >
                    <span className="flex w-full items-center justify-between gap-2">
                      <span className="min-w-0 flex-1">
                        <span className="block leading-tight">{t(preset.labelKey)}</span>
                        <span className="block text-[11px] leading-tight text-muted-foreground">
                          {t(preset.descKey)}
                        </span>
                      </span>
                      {active && (
                        <Check size={14} strokeWidth={2} className="shrink-0 text-foreground" aria-hidden="true" />
                      )}
                    </span>
                  </DropdownMenuItem>
                );
              })}
            </>
          ) : (
            <>
              <DropdownMenuItem
                keepOpen
                disabled={!activeTab || activeTab.isBlank}
                icon={<Search size={14} strokeWidth={1.8} />}
                onSelect={() => {
                  setSubMenu('root');
                  pendingPopoverSwitchRef.current = 'find';
                  void window.motusSeed.browserWorkOpenPopover('find', {
                    x: Math.max(16, window.innerWidth - 360),
                    y: 88,
                    width: 344,
                    height: 84,
                  });
                }}
              >
                {t('browserWork.menu.findInPage')}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!activeTab || activeTab.isBlank}
                icon={<Printer size={14} strokeWidth={1.8} />}
                onSelect={() => void window.motusSeed.browserWorkPrint(activeTab?.id)}
              >
                {t('browserWork.menu.print')}
              </DropdownMenuItem>

              <div
                className={`flex min-h-8 items-center justify-between gap-3 rounded-[9px] px-2.5 py-1 text-[13px] leading-5 text-popover-foreground select-none ${
                  !activeTab || activeTab.isBlank ? 'opacity-50' : ''
                }`}
              >
                <span className="flex items-center gap-2">
                  <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
                    <ZoomIn size={14} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span>{t('browserWork.menu.zoom')}</span>
                </span>
                <div className="flex items-center gap-1">
                  <div className="flex items-center rounded-lg bg-black/[0.045] p-0.5 dark:bg-white/[0.08]">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      disabled={!activeTab || activeTab.isBlank}
                      aria-label={t('browserWork.menu.zoomOut')}
                      onClick={() => void window.motusSeed.browserWorkSetZoom('out', activeTab?.id)}
                      className="size-5 rounded-md"
                    >
                      <Minus size={12} strokeWidth={2} />
                    </Button>
                    <span className="min-w-[40px] text-center text-[11.5px] font-medium tabular-nums text-foreground">
                      {zoomPct}%
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      disabled={!activeTab || activeTab.isBlank}
                      aria-label={t('browserWork.menu.zoomIn')}
                      onClick={() => void window.motusSeed.browserWorkSetZoom('in', activeTab?.id)}
                      className="size-5 rounded-md"
                    >
                      <Plus size={12} strokeWidth={2} />
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    disabled={!activeTab || activeTab.isBlank}
                    aria-label={t('browserWork.menu.zoomReset')}
                    onClick={() => void window.motusSeed.browserWorkSetZoom('reset', activeTab?.id)}
                    className="size-6 rounded-md text-muted-foreground hover:text-foreground"
                  >
                    <RotateCcw size={12} strokeWidth={1.8} />
                  </Button>
                </div>
              </div>

              <DropdownMenuSeparator />

              <DropdownMenuItem
                keepOpen
                disabled={!activeTab || activeTab.isBlank}
                icon={<Smartphone size={14} strokeWidth={1.8} />}
                onSelect={() => setSubMenu('device')}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="truncate">{t('browserWork.menu.deviceToolbar')}</span>
                  <ChevronRight
                    size={13}
                    strokeWidth={1.8}
                    className="shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={!activeTab || activeTab.isBlank}
                icon={<Camera size={14} strokeWidth={1.8} />}
                onSelect={() =>
                  void window.motusSeed
                    .browserWorkCaptureScreenshot(activeTab?.id)
                    .catch(() => undefined)
                }
              >
                {t('browserWork.menu.captureScreenshot')}
              </DropdownMenuItem>

              <DropdownMenuSeparator />

              <DropdownMenuItem
                icon={<Upload size={14} strokeWidth={1.8} />}
                onSelect={() => openModal('import-passwords')}
              >
                {t('browserWork.menu.importBookmarksAndPasswords')}
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<KeyRound size={14} strokeWidth={1.8} />}
                onSelect={() => openModal('passwords')}
              >
                {t('browserWork.menu.passwordsAndAutofill')}
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<Download size={14} strokeWidth={1.8} />}
                shortcut={state && state.downloads.length > 0 ? String(state.downloads.length) : undefined}
                onSelect={() => openModal('downloads')}
              >
                {t('browserWork.menu.downloads')}
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<History size={14} strokeWidth={1.8} />}
                onSelect={() => openModal('history')}
              >
                {t('browserWork.menu.history')}
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<Trash2 size={14} strokeWidth={1.8} />}
                onSelect={() => openModal('clear-data')}
              >
                {t('browserWork.menu.clearBrowsingData')}
              </DropdownMenuItem>

              <DropdownMenuSeparator />

              <DropdownMenuItem
                icon={<Settings size={14} strokeWidth={1.8} />}
                onSelect={() => {
                  setSubMenu('root');
                  void window.motusSeed.browserWorkClosePopover();
                  void window.motusSeed.browserWorkOpenSettings();
                }}
              >
                {t('browserWork.menu.browserSettings')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenuRoot>

      {/* Compact Floating Options Card directly above the bottom capsule's SlidersHorizontal button,
          reusing the canonical SDK <ModelPicker> directly (no custom model list). */}
      {state?.popover === 'composer-options' && (
        <motion.div
          ref={optionsCardRef}
          role="dialog"
          aria-label={t('browserWork.approval.dialogAria')}
          initial={reducedMotion ? false : { opacity: 0, y: 6, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={
            reducedMotion
              ? { duration: 0 }
              : { type: 'spring', stiffness: 460, damping: 32, mass: 0.78 }
          }
          style={{ ...floatingGlassPanelStyle, ...optionsCardStyle }}
          className="fixed z-[100] w-[280px] max-w-[calc(100vw-24px)] rounded-[14px] p-1.5 text-popover-foreground"
        >
          {optionsSubMenu === 'approval' ? (
            <div className="flex flex-col">
              <button
                type="button"
                onClick={() => setOptionsSubMenu('root')}
                className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-[12px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.055] hover:text-foreground dark:hover:bg-white/[0.10]"
              >
                <ChevronLeft size={14} strokeWidth={1.8} />
                <span>{t('browserWork.approval.backToOptions')}</span>
              </button>
              <div className="mx-1.5 my-1 h-px bg-black/[0.08] dark:bg-white/[0.10]" />
              {COMPOSER_APPROVAL_OPTIONS.map((opt) => {
                const OptIcon = opt.icon;
                const active = activeApprovalMode === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      void window.motusSeed.browserWorkUpdateComposerOptions({
                        approvalMode: opt.value,
                      });
                      setOptionsSubMenu('root');
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 py-2 text-left text-[13px] text-popover-foreground transition-colors hover:bg-black/[0.055] dark:hover:bg-white/[0.10]"
                  >
                    <OptIcon size={15} strokeWidth={1.85} className={`shrink-0 ${opt.iconClass}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium leading-tight text-foreground">
                        {t(opt.labelKey)}
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-tight text-muted-foreground">
                        {t(opt.descKey)}
                      </span>
                    </span>
                    {active && (
                      <Check size={14} strokeWidth={2} className="shrink-0 text-foreground" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              <ModelPicker
                models={pickerModels}
                value={activeAgentModel?.id}
                loading={modelsLoading}
                size="form"
                surfaceVariant="glass"
                appearance={resolvedTheme}
                thinkingValue={activeThinkingLevel}
                thinkingLabels={thinkingLabels}
                className="w-full"
                triggerClassName="h-9 w-full rounded-[9px] border-0 bg-transparent px-2.5 text-[13px] font-medium text-foreground shadow-none hover:bg-black/[0.055] dark:hover:bg-white/[0.10]"
                onSelectionChange={(modelId, thinkingLevel) => {
                  void window.motusSeed.browserWorkUpdateComposerOptions({
                    modelId,
                    thinkingLevel,
                  });
                }}
                onChange={(modelId) => {
                  const m = agentModels.find((item) => item.id === modelId);
                  const nextThinking = resolvePreferredThinkingLevel(
                    m?.thinking_levels,
                    state?.composer.thinkingLevel || undefined,
                    m?.default_thinking_level,
                  );
                  void window.motusSeed.browserWorkUpdateComposerOptions({
                    modelId,
                    thinkingLevel: nextThinking,
                  });
                }}
                onThinkingChange={(thinkingLevel) => {
                  void window.motusSeed.browserWorkUpdateComposerOptions({
                    modelId: activeAgentModel?.id || '',
                    thinkingLevel,
                  });
                }}
              />
              <button
                type="button"
                onClick={() => setOptionsSubMenu('approval')}
                className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-[9px] px-2.5 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-black/[0.055] dark:hover:bg-white/[0.10]"
              >
                <span className="grid size-4 shrink-0 place-items-center">
                  <ActiveApprovalIcon size={15} strokeWidth={1.85} className={activeApprovalOption.iconClass} />
                </span>
                <span className="min-w-0 flex-1 truncate">{t(activeApprovalOption.labelKey)}</span>
                <ChevronRight size={14} strokeWidth={1.8} className="shrink-0 opacity-45" aria-hidden="true" />
              </button>
            </div>
          )}
        </motion.div>
      )}

      {/* Shared Workbench Frosted Voice Comment Pill anchored next to the active teardrop pin */}
      {state?.popover === 'annotation-comment' && activeAnnotation && (
        <div className="fixed inset-0 z-[100]">
          <div
            data-canvas-comment-backdrop="true"
            aria-hidden="true"
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              if (!annotationVoiceActiveRef.current) {
                void window.motusSeed.browserWorkUpdateAnnotationComment(
                  activeAnnotation.item.id,
                  (activeAnnotation.item.comment ?? '').trim(),
                );
                close();
              }
            }}
            className="fixed inset-0 z-0"
          />
          <div className="fixed z-30" style={annotationCommentPositionStyle}>
            <CanvasCommentPill
              selectionId={activeAnnotation.item.id}
              index={activeAnnotation.index}
              label={
                activeAnnotation.item.label ||
                activeAnnotation.item.axName ||
                activeAnnotation.item.cssSelector ||
                t('browserWork.common.selection')
              }
              comment={activeAnnotation.item.comment ?? ''}
              resolvedTheme={resolvedTheme}
              onChangeComment={(next) =>
                void window.motusSeed.browserWorkUpdateAnnotationComment(activeAnnotation.item.id, next)
              }
              onSaveAndClose={(trimmed) => {
                void window.motusSeed.browserWorkUpdateAnnotationComment(activeAnnotation.item.id, trimmed);
                close();
              }}
              onCancel={close}
              onRemove={() => void window.motusSeed.browserWorkRemoveAnnotation(activeAnnotation.item.id)}
              onVoiceActiveChange={(active) => {
                annotationVoiceActiveRef.current = active;
              }}
            />
          </div>
        </div>
      )}

      {/* Delegate Extensions Center Popover (Liquid Glass) */}
      <LiquidGlassPopover
        open={
          state?.popover === 'extensions' &&
          !state?.popoverClosing &&
          exitingPopover !== 'extensions' &&
          Boolean(liquidAnchor)
        }
        anchor={state?.popover === 'extensions' ? liquidAnchor : null}
        align="right"
        width={324}
        radius={14}
        caretWidth={18}
        caretHeight={7}
        caretEdgeClearance={0}
        viewportEdgeInset={6}
        closeOnResize={false}
        onClose={() => requestAnimatedClose('extensions')}
        onExitComplete={() => handleGlassExitComplete('extensions')}
        ariaLabel={t('browserWork.extensions.title')}
        headerLeft={
          <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
            <span>{t('browserWork.extensions.title')}</span>
            {(state?.extensionActions?.length ?? 0) > 0 && (
              <span className="rounded-full bg-black/[0.06] px-1.5 text-[10px] font-medium tabular-nums text-foreground dark:bg-white/[0.12]">
                {state?.extensionActions?.length}
              </span>
            )}
          </span>
        }
        bodyClassName="space-y-2.5 p-2.5"
      >
        {(state?.extensionActions?.length ?? 0) === 0 ? (
          <LiquidGlassSection className="py-5 text-center">
            <div className="mx-auto mb-2 flex size-9 items-center justify-center rounded-full bg-black/[0.05] text-muted-foreground dark:bg-white/[0.08]">
              <Puzzle size={17} strokeWidth={1.7} aria-hidden="true" />
            </div>
            <div className="text-[12.5px] font-medium text-foreground">
              {t('browserWork.extensions.empty')}
            </div>
          </LiquidGlassSection>
        ) : (
          <LiquidGlassSection divided padded={false} className="overflow-hidden">
            {(state?.extensionActions ?? []).map((ext: BrowserExtensionActionSummary) => (
              <div
                key={ext.key}
                className="flex items-center gap-2 px-2.5 py-2 transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.05]"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (ext.popoverView) {
                      void window.motusSeed.browserWorkOpenExtensionPopover(
                        ext.key,
                        state?.popoverAnchor ?? undefined,
                      );
                    } else {
                      void window.motusSeed.browserWorkTriggerExtensionAction(ext.key);
                    }
                  }}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                >
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-black/[0.045] dark:bg-white/[0.08]">
                    <PopoverExtensionIcon
                      icon={ext.icon}
                      iconSources={ext.iconSources}
                      resolvedTheme={resolvedTheme}
                      size={15}
                    />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-medium text-foreground">{ext.title}</span>
                      {ext.badge !== undefined && (
                        <span className="shrink-0 rounded-full bg-primary/12 px-1.5 py-px text-[10px] font-semibold tabular-nums text-primary">
                          {ext.badge}
                        </span>
                      )}
                    </span>
                    {ext.description && (
                      <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                        {ext.description}
                      </span>
                    )}
                  </span>
                </button>
                <Tooltip
                  content={
                    ext.pinned
                      ? t('browserWork.extensions.unpinFromBar')
                      : t('browserWork.extensions.pinToBar')
                  }
                  side="top"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={
                      ext.pinned
                        ? t('browserWork.extensions.unpinItemAria', { title: ext.title })
                        : t('browserWork.extensions.pinItemAria', { title: ext.title })
                    }
                    onClick={() => void window.motusSeed.browserWorkToggleExtensionPin(ext.key)}
                    className={`size-7 shrink-0 rounded-md ${
                      ext.pinned
                        ? 'bg-primary/12 text-primary hover:bg-primary/18'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Pin size={13.5} strokeWidth={1.9} className={ext.pinned ? 'fill-current' : ''} aria-hidden="true" />
                  </Button>
                </Tooltip>
              </div>
            ))}
          </LiquidGlassSection>
        )}
        <LiquidGlassSection padded={false} className="overflow-hidden">
          <button
            type="button"
            onClick={() => void window.motusSeed.browserWorkOpenExtensionsManager()}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-[12px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.035] hover:text-foreground dark:hover:bg-white/[0.06]"
          >
            <Settings size={13.5} strokeWidth={1.8} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span>{t('browserWork.extensions.manage')}</span>
          </button>
        </LiquidGlassSection>
      </LiquidGlassPopover>

      {/* Active Plugin Browser-Action Popover (Liquid Glass + scoped direct DOM mount) */}
      <LiquidGlassPopover
        open={
          state?.popover === 'extension-view' &&
          !state?.popoverClosing &&
          exitingPopover !== 'extension-view' &&
          Boolean(state?.activeExtensionPopover) &&
          Boolean(liquidAnchor)
        }
        anchor={state?.popover === 'extension-view' ? liquidAnchor : null}
        align="right"
        width={state?.activeExtensionPopover?.width ?? 380}
        radius={14}
        caretWidth={18}
        caretHeight={7}
        caretEdgeClearance={0}
        viewportEdgeInset={6}
        closeOnResize={false}
        onClose={() => requestAnimatedClose('extension-view')}
        onExitComplete={() => handleGlassExitComplete('extension-view')}
        ariaLabel={
          state?.activeExtensionPopover?.title || t('browserWork.extensions.panelFallback')
        }
        headerLeft={
          <span className="inline-flex min-w-0 items-center gap-2 text-[13px] font-semibold text-foreground">
            <PopoverExtensionIcon
              icon={state?.activeExtensionPopover?.icon}
              iconSources={state?.activeExtensionPopover?.iconSources}
              resolvedTheme={resolvedTheme}
              size={15}
            />
            <span className="truncate">{state?.activeExtensionPopover?.title}</span>
          </span>
        }
        bodyClassName="p-0"
      >
        {state?.activeExtensionPopover && (
          <BrowserExtensionPopoverBody
            key={`${state.activeExtensionPopover.pluginId}:${state.activeExtensionPopover.viewType}`}
            pluginId={state.activeExtensionPopover.pluginId}
            viewType={state.activeExtensionPopover.viewType}
          />
        )}
      </LiquidGlassPopover>

      {/* Shared Workbench Annotation Preview Card anchored above the bottom annotations summary pill */}
      {state?.popover === 'annotations-preview' && state.annotations.length > 0 && (
        <div className="fixed inset-0 z-[100]">
          <div
            aria-hidden="true"
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              close();
            }}
            className="fixed inset-0 z-0"
          />
          <div className="fixed z-30 w-[360px] max-w-[calc(100vw-24px)]" style={annotationsPreviewPositionStyle}>
            <CanvasAnnotationsPreviewCard
              items={state.annotations.map((ann, idx) => ({
                id: ann.id,
                key: ann.id,
                index: idx + 1,
                label:
                  ann.label || ann.axName || ann.cssSelector || t('browserWork.common.selection'),
                tagName: ann.tagName || ann.axRole || (ann.mode === 'region' ? 'region' : 'el'),
                mode: ann.mode === 'region' ? 'region' : 'element',
                comment: ann.comment,
              }))}
              onFocusItem={(id) => {
                void window.motusSeed.browserWorkFocusAnnotation(id);
              }}
              onRemoveItem={(id) => {
                if (id) void window.motusSeed.browserWorkRemoveAnnotation(id);
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}

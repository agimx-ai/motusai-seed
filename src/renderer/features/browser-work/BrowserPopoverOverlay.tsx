import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Eraser,
  Globe,
  History,
  Images,
  KeyRound,
  Lock,
  Minus,
  Monitor,
  Play,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  Smartphone,
  Sparkles,
  SquareMousePointer,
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
  ModelPicker,
  resolvePreferredThinkingLevel,
} from '@motus-ai/seed-sdk/react';
import {
  buildAgentCapabilityLabels,
  buildAgentPickerModels,
  buildAgentThinkingLabels,
} from '../../components/agent-model-picker';
import { CanvasAnnotationsPreviewCard } from '../../components/CanvasAnnotationsTray';
import { CanvasCommentPill } from '../../components/CanvasCommentPill';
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
  BrowserPlaybook,
  BrowserPlaybookStep,
  BrowserPlaybookStepSnapshot,
  BrowserWorkStateSnapshot,
} from '../../../shared/browser-work';
import { resolveActiveAgentModel } from '../workbench/workbench-attachments';
import { PlaybookStepThumbnail } from './PlaybookStepThumbnail';
import {
  BrowserRecordingPopoverBody,
  buildRecordingStoryboardSlides,
} from './BrowserRecordingSidebar';

const COMPOSER_APPROVAL_OPTIONS: Array<{
  value: BuiltinAgentApprovalMode;
  label: string;
  desc: string;
  icon: typeof Lock;
  iconClass: string;
}> = [
  {
    value: 'request_approval',
    label: '请求确认',
    desc: '填表与关键外部提交前先询问你',
    icon: Lock,
    iconClass: 'text-foreground/75',
  },
  {
    value: 'auto_write',
    label: '智能自动',
    desc: '填表等常规写入自动办，最终提交仍确认',
    icon: Shield,
    iconClass: 'text-[#007aff] dark:text-[#60a5fa]',
  },
  {
    value: 'full_access',
    label: '完全访问',
    desc: '所有网页操作直接执行，不再弹出确认',
    icon: ShieldAlert,
    iconClass: 'text-[#c2410c] dark:text-amber-400',
  },
];

const DEVICE_PRESETS: Array<{
  id: BrowserDevicePreset;
  label: string;
  desc: string;
  icon: typeof Monitor;
}> = [
  { id: 'desktop', label: '桌面视图', desc: '自适应窗口宽度', icon: Monitor },
  { id: 'mobile', label: '手机视口', desc: '390 × 844 (2x)', icon: Smartphone },
  { id: 'tablet', label: '平板视口', desc: '820 × 1180 (2x)', icon: Tablet },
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
  const [expandedPlaybookId, setExpandedPlaybookId] = useState<string | null>(null);
  const [expandedPlaybookYaml, setExpandedPlaybookYaml] = useState<string>('');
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
  const [copiedPlaybookId, setCopiedPlaybookId] = useState<string | null>(null);
  const [paramRunPlaybookId, setParamRunPlaybookId] = useState<string | null>(null);
  const [paramDrafts, setParamDrafts] = useState<Record<string, string>>({});
  const [confirmDeletePlaybookId, setConfirmDeletePlaybookId] = useState<string | null>(null);
  const [recordingPreviewIndex, setRecordingPreviewIndex] = useState<number | null>(null);
  const optionsCardRef = useRef<HTMLDivElement>(null);
  const omniboxListRef = useRef<HTMLDivElement>(null);
  const annotationVoiceActiveRef = useRef(false);
  const agentModelsCountRef = useRef(0);
  agentModelsCountRef.current = agentModels.length;

  const close = useCallback(() => {
    setSubMenu('root');
    setOptionsSubMenu('root');
    setExpandedPlaybookId(null);
    setExpandedPlaybookYaml('');
    setStoryboardPlaybookId(null);
    setStoryboardDetail(null);
    setLightboxPreview(null);
    setParamRunPlaybookId(null);
    setConfirmDeletePlaybookId(null);
    setRecordingPreviewIndex(null);
    void window.motusSeed.browserWorkClosePopover();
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
    if (!lightboxPreview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLightboxPreview(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightboxPreview]);

  useEffect(() => {
    if (state?.popover !== 'find') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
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
    let openedW = window.innerWidth;
    let openedH = window.innerHeight;
    const handleResize = () => {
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
    return () => window.removeEventListener('resize', handleResize);
  }, [close, state?.popover]);

  const liquidAnchor = useMemo<LiquidGlassAnchor | null>(() => {
    const a = state?.popoverAnchor;
    if (!a) return null;
    return {
      top: a.y,
      left: a.x,
      right: a.x + a.width,
      bottom: a.y + a.height,
      width: a.width,
      height: a.height,
    };
  }, [state?.popoverAnchor]);

  const anchorBoxStyle: CSSProperties = state?.popoverAnchor
    ? {
        left: state.popoverAnchor.x,
        top: state.popoverAnchor.y,
        width: state.popoverAnchor.width,
        height: state.popoverAnchor.height,
      }
    : { left: -9999, top: -9999, width: 0, height: 0 };

  const activeTab = state?.tabs.find((t) => t.active) ?? state?.tabs[0] ?? null;
  const zoomPct = Math.round((activeTab?.zoomFactor ?? 1) * 100);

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
    el?.scrollIntoView({ block: 'nearest' });
  }, [state?.popover, state?.omnibox?.activeIndex]);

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
            aria-label="浏览记录与快捷建议"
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
            placeholder="在页面中查找..."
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
            aria-label="上一个匹配"
            onClick={() => void window.motusSeed.browserWorkFindInPage(findQuery, false)}
            className="size-6 rounded-full text-muted-foreground hover:text-foreground"
          >
            <ChevronLeft size={14} strokeWidth={1.8} />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="下一个匹配"
            onClick={() => void window.motusSeed.browserWorkFindInPage(findQuery, true)}
            className="size-6 rounded-full text-muted-foreground hover:text-foreground"
          >
            <ChevronRight size={14} strokeWidth={1.8} />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="关闭查找"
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

  const recordingSlides = useMemo(
    () =>
      state?.recording?.active
        ? buildRecordingStoryboardSlides(state.recording, activeTab?.title)
        : [],
    [state?.recording, activeTab?.title],
  );
  const recordingPreviewSlide =
    recordingPreviewIndex !== null ? (recordingSlides[recordingPreviewIndex] ?? null) : null;

  return (
    <>
      <LiquidGlassPopover
        open={state?.popover === 'recording' && Boolean(state?.recording?.active) && Boolean(liquidAnchor)}
        anchor={liquidAnchor}
        align="right"
        width={recordingPreviewSlide ? 520 : 340}
        closeOnResize={false}
        onClose={close}
        ariaLabel="录制步骤"
        headerLeft={
          recordingPreviewSlide ? (
            <button
              type="button"
              onClick={() => setRecordingPreviewIndex(null)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <ChevronLeft size={15} />
              <span className="tabular-nums">
                步骤 {recordingPreviewSlide.indexLabel} / {String(recordingSlides.length).padStart(2, '0')}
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
                {state?.recording?.paused ? '录制已暂停' : '正在录制步骤'}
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
                aria-label="上一步"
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
                aria-label="下一步"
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
              共 {recordingSlides.length} 步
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
        open={state?.popover === 'playbooks' && Boolean(liquidAnchor)}
        anchor={liquidAnchor}
        align="right"
        width={376}
        closeOnResize={false}
        onClose={close}
        ariaLabel="代劳剧本"
        headerLeft={
          <>
            <SquareMousePointer size={14} strokeWidth={1.8} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
              代劳剧本
            </span>
            <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">
              {state?.playbooks.length ?? 0}
            </span>
          </>
        }
        bodyClassName="space-y-2.5 p-3"
      >
        {state?.pendingPlaybookHealUpdate && (
          <div className="rounded-xl border border-blue-500/25 bg-blue-500/[0.08] px-3 py-2.5 text-[12px] dark:border-blue-400/25 dark:bg-blue-400/[0.10]">
            <div className="flex items-start gap-2">
              <Sparkles size={13.5} className="mt-0.5 shrink-0 text-blue-600 dark:text-blue-400" />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-foreground">
                  「{state.pendingPlaybookHealUpdate.playbook_name}」检测到页面改版
                </div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">
                  刚才已语义自愈跑通，可一键把新按钮定位写回 YAML，下次继续 0 Token 极速运行。
                </div>
              </div>
            </div>
            <div className="mt-2 flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={() => void window.motusSeed.browserWorkPlaybookHealDismiss()}
                className="h-6 cursor-pointer rounded-full px-2.5 text-[11px] text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
              >
                暂不更新
              </button>
              <button
                type="button"
                onClick={() =>
                  void window.motusSeed.browserWorkPlaybookHealApply(
                    state.pendingPlaybookHealUpdate?.id,
                  )
                }
                className="h-6 cursor-pointer rounded-full bg-foreground px-3 text-[11px] font-medium text-background hover:opacity-88"
              >
                一键更新定位
              </button>
            </div>
          </div>
        )}
        <LiquidGlassSection divided padded={false} className="max-h-[400px] overflow-y-auto">
          {state && state.playbooks.length > 0 ? (
            state.playbooks.map((pb) => {
              const host = (() => {
                try {
                  return new URL(pb.site_origin).host || pb.site_origin;
                } catch {
                  return pb.site_origin;
                }
              })();
              const isYamlOpen = expandedPlaybookId === pb.id;
              const isStoryboardOpen = storyboardPlaybookId === pb.id;
              const isParamOpen = paramRunPlaybookId === pb.id;
              const isConfirmDelete = confirmDeletePlaybookId === pb.id;
              return (
                <div key={pb.id} className="px-3 py-2.5 text-[12.5px]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-foreground">{pb.name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                        {host && <span className="truncate">{host}</span>}
                        <span>· {pb.step_count} 步</span>
                        {pb.snapshot_count && pb.snapshot_count > 0 && (
                          <span>· {pb.snapshot_count} 张图</span>
                        )}
                        {pb.inputs.length > 0 && <span>· {pb.inputs.length} 个参数</span>}
                        {pb.outputs.length > 0 && (
                          <span className="rounded bg-emerald-500/12 px-1 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                            可取数
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        title="运行此剧本"
                        onClick={() => {
                          if (pb.inputs.length > 0 && !isParamOpen) {
                            const defaults: Record<string, string> = {};
                            for (const inp of pb.inputs) {
                              defaults[inp.key] = inp.default || '';
                            }
                            setParamDrafts(defaults);
                            setParamRunPlaybookId(pb.id);
                            setExpandedPlaybookId(null);
                            setStoryboardPlaybookId(null);
                            return;
                          }
                          close();
                          void window.motusSeed.browserWorkPlaybookRun({
                            playbookId: pb.id,
                            ...(isParamOpen ? { params: paramDrafts } : {}),
                          });
                        }}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-foreground px-2.5 text-[11.5px] font-medium text-background transition-opacity hover:opacity-88"
                      >
                        <Play size={10.5} className="fill-current" />
                        <span>运行</span>
                      </button>
                      <button
                        type="button"
                        title="查看步骤分镜图"
                        aria-label="查看步骤分镜图"
                        onClick={() => {
                          if (isStoryboardOpen) {
                            setStoryboardPlaybookId(null);
                            setStoryboardDetail(null);
                            return;
                          }
                          setParamRunPlaybookId(null);
                          setExpandedPlaybookId(null);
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
                        }}
                        className={`inline-flex size-7 cursor-pointer items-center justify-center rounded-full transition-colors ${
                          isStoryboardOpen
                            ? 'bg-black/[0.08] text-foreground dark:bg-white/[0.14]'
                            : 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
                        }`}
                      >
                        <Images size={13} />
                      </button>
                      <button
                        type="button"
                        title="查看 YAML 剧本"
                        aria-label="查看 YAML 剧本"
                        onClick={() => {
                          if (isYamlOpen) {
                            setExpandedPlaybookId(null);
                            setExpandedPlaybookYaml('');
                            return;
                          }
                          setParamRunPlaybookId(null);
                          setStoryboardPlaybookId(null);
                          setExpandedPlaybookId(pb.id);
                          setExpandedPlaybookYaml('加载中…');
                          void window.motusSeed
                            .browserWorkPlaybookGet(pb.id)
                            .then((res) => setExpandedPlaybookYaml(res?.yaml || ''))
                            .catch(() => setExpandedPlaybookYaml(''));
                        }}
                        className={`inline-flex size-7 cursor-pointer items-center justify-center rounded-full transition-colors ${
                          isYamlOpen
                            ? 'bg-black/[0.08] text-foreground dark:bg-white/[0.14]'
                            : 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
                        }`}
                      >
                        <Code2 size={13} />
                      </button>
                      <button
                        type="button"
                        title={isConfirmDelete ? '再次点击确认删除' : '删除剧本'}
                        aria-label={isConfirmDelete ? '确认删除剧本' : '删除剧本'}
                        onClick={() => {
                          if (!isConfirmDelete) {
                            setConfirmDeletePlaybookId(pb.id);
                            return;
                          }
                          setConfirmDeletePlaybookId(null);
                          void window.motusSeed.browserWorkPlaybookDelete(pb.id);
                        }}
                        className={`inline-flex h-7 cursor-pointer items-center justify-center rounded-full px-1.5 transition-colors ${
                          isConfirmDelete
                            ? 'bg-destructive/15 text-[11px] font-medium text-destructive'
                            : 'w-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
                        }`}
                      >
                        {isConfirmDelete ? '确认删除' : <Trash2 size={13} />}
                      </button>
                    </div>
                  </div>

                  {isParamOpen && pb.inputs.length > 0 && (
                    <div className="mt-2.5 space-y-2 rounded-xl border border-border/65 bg-background/70 p-2.5">
                      {pb.inputs.map((inp) => (
                        <label key={inp.key} className="flex flex-col gap-1">
                          <span className="text-[11px] font-medium text-muted-foreground">
                            {inp.label}
                          </span>
                          <input
                            type="text"
                            value={paramDrafts[inp.key] ?? ''}
                            placeholder={inp.default || `输入 ${inp.label}`}
                            onChange={(e) =>
                              setParamDrafts((prev) => ({ ...prev, [inp.key]: e.target.value }))
                            }
                            className="h-7 rounded-lg border border-input/80 bg-background px-2 text-[12px] text-foreground outline-none focus:border-foreground/40"
                          />
                        </label>
                      ))}
                      <div className="flex items-center justify-end gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => setParamRunPlaybookId(null)}
                          className="h-6 cursor-pointer rounded-full px-2.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                        >
                          取消
                        </button>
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
                          className="h-6 cursor-pointer rounded-full bg-foreground px-3 text-[11px] font-medium text-background hover:opacity-88"
                        >
                          立即执行
                        </button>
                      </div>
                    </div>
                  )}

                  {isStoryboardOpen && (
                    <div className="mt-2.5 rounded-xl border border-border/65 bg-background/85 p-2.5">
                      {!storyboardDetail ? (
                        <div className="py-4 text-center text-[11.5px] text-muted-foreground">
                          正在加载步骤分镜…
                        </div>
                      ) : (
                        <>
                          <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                            <span>
                              步骤分镜（{storyboardDetail.playbook.steps.length} 步
                              {Object.keys(storyboardDetail.snapshots).length > 0
                                ? ` · ${Object.keys(storyboardDetail.snapshots).length} 张图`
                                : ' · 纯文本流程'}
                              ）
                            </span>
                            {Object.keys(storyboardDetail.snapshots).length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  void window.motusSeed
                                    .browserWorkPlaybookClearSnapshots(pb.id)
                                    .then(() => {
                                      setStoryboardDetail((prev) =>
                                        prev ? { ...prev, snapshots: {} } : null,
                                      );
                                    });
                                }}
                                className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-destructive"
                              >
                                <Eraser size={11} />
                                <span>清除截图</span>
                              </button>
                            )}
                          </div>
                          <div className="grid max-h-[220px] grid-cols-2 gap-2 overflow-y-auto pr-0.5">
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
                                  className="flex cursor-pointer flex-col gap-1 rounded-lg border border-border/65 bg-card p-1.5 text-left transition-colors hover:border-foreground/25"
                                >
                                  <PlaybookStepThumbnail step={step} snapshot={snap} size="sm" />
                                  <div className="flex items-start gap-1">
                                    <span className="shrink-0 font-mono text-[9.5px] font-semibold tabular-nums text-muted-foreground">
                                      {indexLabel}
                                    </span>
                                    <span
                                      className="line-clamp-2 min-w-0 flex-1 text-[10.5px] leading-snug text-foreground/90"
                                      title={step.intent}
                                    >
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

                  {isYamlOpen && (
                    <div className="mt-2.5 rounded-xl border border-border/65 bg-background/80 p-2">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span className="font-mono">{pb.id}.yaml</span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(expandedPlaybookYaml);
                            setCopiedPlaybookId(pb.id);
                            window.setTimeout(() => setCopiedPlaybookId(null), 1600);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 text-foreground/75 hover:text-foreground"
                        >
                          {copiedPlaybookId === pb.id ? <Check size={11.5} /> : <Copy size={11.5} />}
                          <span>{copiedPlaybookId === pb.id ? '已复制' : '复制 YAML'}</span>
                        </button>
                      </div>
                      <pre className="m-0 max-h-[160px] overflow-auto whitespace-pre-wrap break-all font-mono text-[10.5px] leading-relaxed text-foreground/85">
                        {expandedPlaybookYaml}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })
          ) : (
            <div className="px-3 py-4 text-center text-[12px] leading-relaxed text-muted-foreground">
              还没有保存的代劳剧本。打开任意网页后点击右上角「带我做一遍」即可录制。
            </div>
          )}
        </LiquidGlassSection>
        <div className="px-1 text-[11px] leading-relaxed text-muted-foreground">
          保存后的剧本可在代劳首页一键运行，也可在任意工作台输入框敲 <code className="rounded bg-black/[0.06] px-1 dark:bg-white/[0.1]">@</code> 直接引用。
        </div>
      </LiquidGlassPopover>

      {lightboxPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`步骤 ${lightboxPreview.indexLabel} 快照放大预览`}
          className="seed-preview-backdrop fixed inset-0 z-[100] flex items-center justify-center bg-black/55 p-6 backdrop-blur-xs"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setLightboxPreview(null);
          }}
        >
          <div className="w-full max-w-[740px] overflow-hidden rounded-2xl border border-border/80 bg-card shadow-2xl dark:bg-[#14171d]">
            <div className="flex items-center justify-between gap-3 border-b border-border/65 px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="rounded-md bg-foreground/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-foreground">
                  {lightboxPreview.indexLabel}
                </span>
                <span className="truncate text-[13px] font-semibold text-foreground">
                  {lightboxPreview.step.intent}
                </span>
              </div>
              <button
                type="button"
                aria-label="关闭大图预览"
                onClick={() => setLightboxPreview(null)}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X size={15} />
              </button>
            </div>
            <div className="p-4">
              <PlaybookStepThumbnail
                step={lightboxPreview.step}
                snapshot={lightboxPreview.snapshot}
                size="lg"
              />
            </div>
          </div>
        </div>
      )}

      <LiquidGlassPopover
        open={state?.popover === 'vault' && Boolean(liquidAnchor)}
        anchor={liquidAnchor}
        align="right"
        width={320}
        closeOnResize={false}
        onClose={close}
        ariaLabel="密码与书签"
        headerLeft={
          <>
            <KeyRound size={14} strokeWidth={1.8} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
              密码与书签
            </span>
          </>
        }
        bodyClassName="space-y-2.5 p-3"
      >
        <LiquidGlassSection divided padded={false} className="overflow-hidden">
          {state && state.activeOriginCredentials.length > 0 ? (
            state.activeOriginCredentials.map((cred) => (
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
                  <div className="truncate text-[12.5px] font-medium text-foreground">
                    {cred.username || cred.label}
                  </div>
                  <div className="truncate text-[11px] text-muted-foreground">{cred.origin}</div>
                </div>
                <span className="shrink-0 rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] font-medium text-foreground dark:bg-white/[0.12]">
                  自动填充
                </span>
              </button>
            ))
          ) : (
            <div className="px-3 py-3 text-[12px] leading-relaxed text-muted-foreground">
              当前网站暂无已保存密码。登录后会自动询问记住，或通过下方 CSV 批量导入。
            </div>
          )}
        </LiquidGlassSection>

        <LiquidGlassSection divided padded={false} className="overflow-hidden">
          <button
            type="button"
            onClick={() => openModal('passwords')}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-[12.5px] text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <KeyRound size={14} strokeWidth={1.8} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="flex-1 truncate">管理全部已保存密码</span>
            <span className="shrink-0 text-[11.5px] tabular-nums text-muted-foreground">
              {state?.credentialsCount ?? 0}
            </span>
          </button>
          <button
            type="button"
            onClick={() => openModal('import-passwords')}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-[12.5px] text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <Upload size={14} strokeWidth={1.8} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">导入浏览器密码 CSV...</span>
          </button>
          <button
            type="button"
            onClick={() => openModal('import-bookmarks')}
            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2.5 text-left text-[12.5px] text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
          >
            <Download size={14} strokeWidth={1.8} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">导入 Chrome / Edge 书签...</span>
          </button>
        </LiquidGlassSection>
      </LiquidGlassPopover>

      <DropdownMenuRoot
        open={state?.popover === 'more-menu' && Boolean(state.popoverAnchor)}
        onOpenChange={(nextOpen) => {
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
                返回菜单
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
                        <span className="block leading-tight">{preset.label}</span>
                        <span className="block text-[11px] leading-tight text-muted-foreground">
                          {preset.desc}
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
                icon={<Search size={14} strokeWidth={1.8} />}
                onSelect={() => {
                  setSubMenu('root');
                  void window.motusSeed.browserWorkOpenPopover('find', {
                    x: Math.max(16, window.innerWidth - 360),
                    y: 88,
                    width: 344,
                    height: 72,
                  });
                }}
              >
                在页面中查找
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<Printer size={14} strokeWidth={1.8} />}
                onSelect={() => void window.motusSeed.browserWorkPrint(activeTab?.id)}
              >
                打印
              </DropdownMenuItem>

              <div className="flex min-h-8 items-center justify-between gap-3 rounded-[9px] px-2.5 py-1 text-[13px] leading-5 text-popover-foreground select-none">
                <span className="flex items-center gap-2">
                  <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
                    <ZoomIn size={14} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                  <span>缩放</span>
                </span>
                <div className="flex items-center gap-1">
                  <div className="flex items-center rounded-lg bg-black/[0.045] p-0.5 dark:bg-white/[0.08]">
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label="缩小"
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
                      aria-label="放大"
                      onClick={() => void window.motusSeed.browserWorkSetZoom('in', activeTab?.id)}
                      className="size-5 rounded-md"
                    >
                      <Plus size={12} strokeWidth={2} />
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="重置缩放"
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
                icon={<Smartphone size={14} strokeWidth={1.8} />}
                onSelect={() => setSubMenu('device')}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="truncate">设备工具栏</span>
                  <ChevronRight
                    size={13}
                    strokeWidth={1.8}
                    className="shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<Camera size={14} strokeWidth={1.8} />}
                onSelect={() => void window.motusSeed.browserWorkCaptureScreenshot(activeTab?.id)}
              >
                截取屏幕截图
              </DropdownMenuItem>

              <DropdownMenuSeparator />

              <DropdownMenuItem
                icon={<Upload size={14} strokeWidth={1.8} />}
                onSelect={() => openModal('import-passwords')}
              >
                导入书签和密码 CSV...
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<KeyRound size={14} strokeWidth={1.8} />}
                onSelect={() => openModal('passwords')}
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="truncate">密码和自动填充</span>
                  <ChevronRight
                    size={13}
                    strokeWidth={1.8}
                    className="shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<Download size={14} strokeWidth={1.8} />}
                shortcut={state && state.downloads.length > 0 ? String(state.downloads.length) : undefined}
                onSelect={() => openModal('downloads')}
              >
                下载
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<History size={14} strokeWidth={1.8} />}
                onSelect={() => openModal('history')}
              >
                历史记录
              </DropdownMenuItem>
              <DropdownMenuItem
                icon={<Trash2 size={14} strokeWidth={1.8} />}
                onSelect={() => openModal('clear-data')}
              >
                清除浏览数据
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
                浏览器设置
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenuRoot>

      {/* Compact Floating Options Card directly above the bottom capsule's SlidersHorizontal button,
          reusing the canonical SDK <ModelPicker> directly (no custom model list). */}
      {state?.popover === 'composer-options' && (
        <div
          ref={optionsCardRef}
          role="dialog"
          aria-label="模型与操作权限"
          style={{ ...floatingGlassPanelStyle, ...optionsCardStyle }}
          className="home-slot-panel-enter fixed z-[100] w-[280px] max-w-[calc(100vw-24px)] rounded-[18px] p-1.5 text-popover-foreground"
        >
          {optionsSubMenu === 'approval' ? (
            <div className="flex flex-col">
              <button
                type="button"
                onClick={() => setOptionsSubMenu('root')}
                className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left text-[12px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.055] hover:text-foreground dark:hover:bg-white/[0.10]"
              >
                <ChevronLeft size={14} strokeWidth={1.8} />
                <span>返回选项</span>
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
                    className="flex w-full cursor-pointer items-center gap-2.5 rounded-[11px] px-2.5 py-2 text-left text-[13px] text-popover-foreground transition-colors hover:bg-black/[0.055] dark:hover:bg-white/[0.10]"
                  >
                    <OptIcon size={15} strokeWidth={1.85} className={`shrink-0 ${opt.iconClass}`} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium leading-tight text-foreground">{opt.label}</span>
                      <span className="mt-0.5 block text-[11px] leading-tight text-muted-foreground">
                        {opt.desc}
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
                triggerClassName="h-9 w-full rounded-[11px] border-0 bg-transparent px-2.5 text-[13.5px] font-medium text-foreground shadow-none hover:bg-black/[0.055] dark:hover:bg-white/[0.10]"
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
                className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-[11px] px-2.5 text-left text-[13.5px] font-medium text-foreground transition-colors hover:bg-black/[0.055] dark:hover:bg-white/[0.10]"
              >
                <span className="grid size-4 shrink-0 place-items-center">
                  <ActiveApprovalIcon size={15} strokeWidth={1.85} className={activeApprovalOption.iconClass} />
                </span>
                <span className="min-w-0 flex-1 truncate">{activeApprovalOption.label}</span>
                <ChevronRight size={14} strokeWidth={1.8} className="shrink-0 opacity-45" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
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
                '选区'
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

      {/* Shared Workbench Annotation Preview Card anchored above the bottom "N 条注释" pill */}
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
                label: ann.label || ann.axName || ann.cssSelector || '选区',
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

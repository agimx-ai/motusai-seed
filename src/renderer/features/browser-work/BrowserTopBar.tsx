import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type WheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  icons as lucideIcons,
  KeyRound,
  MoreHorizontal,
  Plus,
  Puzzle,
  RotateCw,
  ScanSearch,
  ScrollText,
  Star,
  X,
} from 'lucide-react';
import { Button, Input, Tooltip } from '@motus-ai/seed-sdk/react';
import type { BrowserExtensionActionSummary, BrowserWorkStateSnapshot } from '../../../shared/browser-work';
import { HeaderActionButton } from '../../components/HeaderActionButton';
import { buildRecordingStoryboardSlides } from './BrowserRecordingSidebar';

function ExtensionActionIcon({
  action,
  size = 14,
}: {
  action: Pick<BrowserExtensionActionSummary, 'icon' | 'iconSources'>;
  size?: number;
}) {
  const isDark =
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const assetSrc = action.iconSources
    ? isDark
      ? action.iconSources.dark || action.iconSources.light
      : action.iconSources.light
    : undefined;
  if (assetSrc) {
    return (
      <img
        src={assetSrc}
        alt=""
        style={{ width: size, height: size }}
        className="shrink-0 rounded-[3px] object-contain"
      />
    );
  }
  if (action.icon) {
    const pascal = action.icon.replace(/(^|-)([a-z])/g, (_m, _d, ch: string) => ch.toUpperCase());
    const IconComp = lucideIcons[pascal as keyof typeof lucideIcons];
    if (IconComp) {
      return <IconComp size={size} strokeWidth={1.85} className="shrink-0" aria-hidden="true" />;
    }
  }
  return <Puzzle size={size} strokeWidth={1.85} className="shrink-0" aria-hidden="true" />;
}

function TabFavicon({ url, host, isBlank }: { url?: string; host: string; isBlank: boolean }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url && failedUrl !== url) {
    return (
      <img
        src={url}
        alt=""
        onError={() => setFailedUrl(url)}
        className="h-3.5 w-3.5 shrink-0 rounded-[3px] object-contain"
      />
    );
  }
  if (isBlank || !host) {
    return <Globe size={13} strokeWidth={1.8} className="shrink-0 text-foreground/45" />;
  }
  return (
    <span className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-[9px] font-semibold text-foreground/65">
      {host.slice(0, 1).toUpperCase()}
    </span>
  );
}

export const TAB_MAX_WIDTH = 180;
export const TAB_MIN_WIDTH = 76;
export const TAB_INACTIVE_CLOSE_MIN_WIDTH = 96;
export const TAB_DIVIDER_WIDTH = 5;
export const TAB_STRIP_RESERVED_WIDTH = 52;

export function computeUniformTabWidth(tabCount: number, availableListWidth: number): number {
  if (tabCount <= 0 || availableListWidth <= 0) return TAB_MAX_WIDTH;
  const dividersWidth = Math.max(0, tabCount - 1) * TAB_DIVIDER_WIDTH;
  const raw = (availableListWidth - dividersWidth) / tabCount;
  return Math.max(TAB_MIN_WIDTH, Math.min(TAB_MAX_WIDTH, Math.floor(raw)));
}

export function BrowserTopBar({
  state,
  active = true,
  headerContainer,
}: {
  state: BrowserWorkStateSnapshot;
  active?: boolean;
  headerContainer?: HTMLDivElement | null;
}) {
  const { t } = useTranslation();
  const activeTab = state.tabs.find((t) => t.active) ?? state.tabs[0] ?? null;
  const isBlankTab = !activeTab || activeTab.isBlank;
  const showAddressRow = !isBlankTab;
  const hasSecondaryChrome =
    !headerContainer ||
    showAddressRow ||
    Boolean(state.pendingSavePrompt) ||
    Boolean(activeTab && activeTab.devicePreset !== 'desktop');
  const [urlFocused, setUrlFocused] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [omniboxActiveIndex, setOmniboxActiveIndex] = useState(-1);
  const [omniboxCount, setOmniboxCount] = useState(0);
  const [compactBar, setCompactBar] = useState(false);
  const [hoveredTabId, setHoveredTabId] = useState<string | null>(null);
  const [tabAreaWidth, setTabAreaWidth] = useState(0);
  const [lockedTabWidth, setLockedTabWidth] = useState<number | null>(null);
  const [animateTabWidth, setAnimateTabWidth] = useState(false);
  const [tabOverflow, setTabOverflow] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });
  const barRef = useRef<HTMLDivElement>(null);
  const tabAreaRef = useRef<HTMLDivElement>(null);
  const tabListRef = useRef<HTMLDivElement>(null);
  const activeTabElRef = useRef<HTMLDivElement | null>(null);
  const prevTabCountRef = useRef(state.tabs.length);
  const widthAnimTimerRef = useRef<number | null>(null);
  const urlFormRef = useRef<HTMLFormElement>(null);
  const urlInputRef = useRef<HTMLInputElement>(null);
  const blurCloseTimerRef = useRef<number | null>(null);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const vaultBtnRef = useRef<HTMLButtonElement>(null);
  const playbooksBtnRef = useRef<HTMLButtonElement>(null);
  const extensionsBtnRef = useRef<HTMLButtonElement>(null);
  const extensionsGroupRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!urlFocused) {
      setUrlDraft(activeTab && !activeTab.isBlank ? activeTab.url : '');
    }
  }, [activeTab?.id, activeTab?.url, activeTab?.isBlank, urlFocused]);

  const syncAddressOmnibox = (open: boolean, query = urlDraft, activeIndex = omniboxActiveIndex) => {
    if (!open || !urlFormRef.current) {
      setOmniboxCount(0);
      setOmniboxActiveIndex(-1);
      void window.motusSeed.browserWorkSyncOmnibox({ open: false });
      return;
    }
    const rect = urlFormRef.current.getBoundingClientRect();
    void window.motusSeed
      .browserWorkSyncOmnibox({
        open: true,
        query,
        activeIndex,
        anchorBounds: {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
      })
      .then((items) => {
        setOmniboxCount(items.length);
      })
      .catch(() => {
        setOmniboxCount(0);
      });
  };

  useEffect(() => {
    if (!showAddressRow) {
      if (blurCloseTimerRef.current) {
        window.clearTimeout(blurCloseTimerRef.current);
        blurCloseTimerRef.current = null;
      }
      setUrlFocused(false);
      setOmniboxCount(0);
      setOmniboxActiveIndex(-1);
    }
  }, [activeTab?.id, showAddressRow]);

  useEffect(() => {
    return () => {
      if (blurCloseTimerRef.current) window.clearTimeout(blurCloseTimerRef.current);
      void window.motusSeed.browserWorkSyncOmnibox({ open: false });
    };
  }, []);

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 800;
      setCompactBar(width < 660);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasSecondaryChrome]);

  const isBookmarked = Boolean(
    activeTab && !activeTab.isBlank && state.bookmarks.some((b) => b.url === activeTab.url),
  );

  const recordingStepCount = state.recording?.active
    ? buildRecordingStoryboardSlides(state.recording, activeTab?.title, t).length
    : 0;

  const openAnchoredPopover = (
    kind: 'more-menu' | 'vault' | 'playbooks' | 'recording' | 'extensions',
    btn: HTMLButtonElement | null,
  ) => {
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    void window.motusSeed.browserWorkOpenPopover(kind, {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  };

  const isTopHeaderPopoverOpen =
    active &&
    !state.popoverClosing &&
    (state.popover === 'playbooks' ||
      state.popover === 'recording' ||
      state.popover === 'vault' ||
      state.popover === 'more-menu' ||
      state.popover === 'extensions' ||
      state.popover === 'extension-view');

  // Mirror Workbench's single-click outside dismiss: clicks anywhere on the unobstructed top bar
  // or left sidebar (outside our popover trigger buttons) smoothly close the open popover without
  // swallowing the user's click, and Escape works even while focus stays in the main window.
  useEffect(() => {
    if (!isTopHeaderPopoverOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (
        target &&
        (playbooksBtnRef.current?.contains(target) ||
          vaultBtnRef.current?.contains(target) ||
          moreBtnRef.current?.contains(target) ||
          extensionsGroupRef.current?.contains(target))
      ) {
        return;
      }
      void window.motusSeed.browserWorkOpenPopover(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      void window.motusSeed.browserWorkOpenPopover(null);
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isTopHeaderPopoverOpen]);

  const handleSubmitUrl = (event: React.FormEvent) => {
    event.preventDefault();
    const highlighted =
      omniboxActiveIndex >= 0 ? state.omnibox?.suggestions[omniboxActiveIndex]?.url : undefined;
    const target = (highlighted || urlDraft).trim();
    if (!target) return;
    setUrlFocused(false);
    syncAddressOmnibox(false);
    urlInputRef.current?.blur();
    void window.motusSeed.browserWorkNavigate({ tabId: activeTab?.id, url: target });
  };

  const handleUrlKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      setUrlFocused(false);
      syncAddressOmnibox(false);
      urlInputRef.current?.blur();
      return;
    }
    if (omniboxCount <= 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      const next = (omniboxActiveIndex + 1) % omniboxCount;
      setOmniboxActiveIndex(next);
      syncAddressOmnibox(true, urlDraft, next);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      const next = omniboxActiveIndex <= 0 ? omniboxCount - 1 : omniboxActiveIndex - 1;
      setOmniboxActiveIndex(next);
      syncAddressOmnibox(true, urlDraft, next);
    }
  };

  const handleToggleBookmark = () => {
    if (!activeTab || activeTab.isBlank) return;
    const existing = state.bookmarks.find((b) => b.url === activeTab.url);
    if (existing) {
      void window.motusSeed.browserWorkBookmarkRemove(existing.id);
    } else {
      void window.motusSeed.browserWorkBookmarkAdd({
        title: activeTab.title,
        url: activeTab.url,
        ...(activeTab.faviconUrl ? { faviconUrl: activeTab.faviconUrl } : {}),
      });
    }
  };

  const maxTabListWidth =
    tabAreaWidth > 0 ? Math.max(TAB_MIN_WIDTH, tabAreaWidth - TAB_STRIP_RESERVED_WIDTH) : 0;
  const naturalTabWidth = computeUniformTabWidth(state.tabs.length, maxTabListWidth);
  const effectiveTabWidth =
    lockedTabWidth !== null ? Math.min(lockedTabWidth, naturalTabWidth) : naturalTabWidth;
  const showInactiveClose = effectiveTabWidth >= TAB_INACTIVE_CLOSE_MIN_WIDTH;

  const triggerTabWidthTransition = useCallback(() => {
    setAnimateTabWidth(true);
    if (widthAnimTimerRef.current !== null) {
      window.clearTimeout(widthAnimTimerRef.current);
    }
    widthAnimTimerRef.current = window.setTimeout(() => {
      widthAnimTimerRef.current = null;
      setAnimateTabWidth(false);
    }, 180);
  }, []);

  const releaseTabWidthLock = useCallback(
    (animate = true) => {
      setLockedTabWidth((prev) => {
        if (prev !== null && animate) {
          triggerTabWidthTransition();
        }
        return null;
      });
    },
    [triggerTabWidthTransition],
  );

  useEffect(() => {
    return () => {
      if (widthAnimTimerRef.current !== null) {
        window.clearTimeout(widthAnimTimerRef.current);
        widthAnimTimerRef.current = null;
      }
    };
  }, []);

  useLayoutEffect(() => {
    const el = tabAreaRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.floor(el.getBoundingClientRect().width || el.clientWidth);
      setTabAreaWidth((prev) => {
        if (prev !== next && prev > 0) {
          // Window or chrome resized: track live width without stale lock or rubbery lag
          setLockedTabWidth(null);
        }
        return prev === next ? prev : next;
      });
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, headerContainer]);

  useEffect(() => {
    const prevCount = prevTabCountRef.current;
    const nextCount = state.tabs.length;
    prevTabCountRef.current = nextCount;
    if (nextCount <= 1 || nextCount > prevCount) {
      releaseTabWidthLock(false);
    } else if (lockedTabWidth !== null && naturalTabWidth < lockedTabWidth) {
      setLockedTabWidth(null);
    }
  }, [state.tabs.length, lockedTabWidth, naturalTabWidth, releaseTabWidthLock]);

  const handleCloseTab = useCallback(
    (tabId: string, idx: number) => {
      const isLastTab = idx >= state.tabs.length - 1;
      if (isLastTab || state.tabs.length <= 1) {
        releaseTabWidthLock(true);
      } else if (effectiveTabWidth < TAB_MAX_WIDTH) {
        setLockedTabWidth((prev) => (prev !== null ? Math.min(prev, effectiveTabWidth) : effectiveTabWidth));
      }
      void window.motusSeed.browserWorkTabClose(tabId);
    },
    [effectiveTabWidth, releaseTabWidthLock, state.tabs.length],
  );

  const handleCreateTab = useCallback(() => {
    releaseTabWidthLock(false);
    void window.motusSeed.browserWorkTabCreate();
  }, [releaseTabWidthLock]);

  const syncTabOverflow = useCallback(() => {
    const el = tabListRef.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setTabOverflow((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    const el = tabListRef.current;
    if (!el) return;
    syncTabOverflow();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncTabOverflow);
    ro.observe(el);
    return () => ro.disconnect();
  }, [syncTabOverflow, active, headerContainer]);

  useEffect(() => {
    syncTabOverflow();
  }, [syncTabOverflow, state.tabs.length, activeTab?.id, effectiveTabWidth, maxTabListWidth]);

  useEffect(() => {
    activeTabElRef.current?.scrollIntoView?.({
      behavior: 'smooth',
      inline: 'nearest',
      block: 'nearest',
    });
  }, [activeTab?.id]);

  const handleTabListWheel = (event: WheelEvent<HTMLDivElement>) => {
    const el = tabListRef.current;
    if (!el || el.scrollWidth <= el.clientWidth) return;
    if (Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      event.preventDefault();
      el.scrollLeft += event.deltaY;
    }
  };

  const tabListMaskStyle: CSSProperties | undefined =
    tabOverflow.left && tabOverflow.right
      ? {
          maskImage: 'linear-gradient(to right, transparent, black 14px, black calc(100% - 14px), transparent)',
          WebkitMaskImage: 'linear-gradient(to right, transparent, black 14px, black calc(100% - 14px), transparent)',
        }
      : tabOverflow.left
        ? {
            maskImage: 'linear-gradient(to right, transparent, black 14px)',
            WebkitMaskImage: 'linear-gradient(to right, transparent, black 14px)',
          }
        : tabOverflow.right
          ? {
              maskImage: 'linear-gradient(to right, black calc(100% - 14px), transparent)',
              WebkitMaskImage: 'linear-gradient(to right, black calc(100% - 14px), transparent)',
            }
          : undefined;

  const tabStrip = (
    <div
      className={`flex min-w-0 flex-1 items-center gap-1 select-none ${
        headerContainer ? 'h-[44px] pr-1' : 'h-[38px] px-2.5'
      }`}
    >
      <div ref={tabAreaRef} className="flex h-full min-w-0 flex-1 items-center gap-1">
        <div
          ref={tabListRef}
          role="tablist"
          data-tab-width={effectiveTabWidth}
          data-width-locked={lockedTabWidth !== null ? 'true' : 'false'}
          onScroll={syncTabOverflow}
          onWheel={handleTabListWheel}
          onMouseLeave={() => {
            setHoveredTabId(null);
            releaseTabWidthLock(true);
          }}
          style={{
            ...tabListMaskStyle,
            ...(maxTabListWidth > 0 ? { maxWidth: `${maxTabListWidth}px` } : {}),
          }}
          className="flex min-w-0 shrink items-center overflow-x-auto py-1 [-webkit-app-region:no-drag] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {state.tabs.map((tab, idx) => {
            const prevTab = idx > 0 ? state.tabs[idx - 1] : null;
            const hideDivider = Boolean(
              prevTab &&
                (prevTab.active || tab.active || hoveredTabId === prevTab.id || hoveredTabId === tab.id),
            );
            const displayTitle = tab.title || t('browserWork.tabs.newTabTitle');
            const reserveCloseSlot = tab.active || showInactiveClose;
            return (
              <Fragment key={tab.id}>
                {idx > 0 && (
                  <span
                    aria-hidden="true"
                    className={`mx-0.5 h-3.5 w-px shrink-0 bg-border/80 transition-opacity duration-150 ${
                      hideDivider ? 'opacity-0' : 'opacity-100'
                    }`}
                  />
                )}
                <div
                  ref={tab.active ? activeTabElRef : undefined}
                  role="tab"
                  aria-selected={tab.active}
                  style={{ width: `${effectiveTabWidth}px` }}
                  onMouseEnter={() => setHoveredTabId(tab.id)}
                  onMouseLeave={() => setHoveredTabId((prev) => (prev === tab.id ? null : prev))}
                  onMouseDown={(e) => {
                    if (e.button === 1) e.preventDefault();
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      handleCloseTab(tab.id, idx);
                    }
                  }}
                  onClick={() => void window.motusSeed.browserWorkTabSwitch(tab.id)}
                  className={`group relative flex h-[28px] shrink-0 grow-0 cursor-pointer items-center gap-1.5 rounded-full text-[12.5px] ${
                    animateTabWidth
                      ? 'transition-[color,background-color,width] duration-150 ease-out motion-reduce:transition-colors'
                      : 'transition-colors'
                  } ${reserveCloseSlot ? 'pr-1.5 pl-2.5' : 'px-2.5'} ${
                    tab.active
                      ? 'bg-black/[0.06] font-medium text-foreground dark:bg-white/[0.11]'
                      : 'text-foreground/70 hover:bg-black/[0.045] hover:text-foreground dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <Tooltip
                    content={displayTitle}
                    side="bottom"
                    delayMs={450}
                    className="max-w-[300px] truncate"
                  >
                    <span className="flex h-full min-w-0 flex-1 items-center gap-1.5">
                      <TabFavicon url={tab.faviconUrl} host={tab.displayHost} isBlank={tab.isBlank} />
                      {tab.controlledByAgent ? (
                        <span
                          aria-hidden="true"
                          className={`inline-block size-1.5 shrink-0 rounded-full ${
                            tab.inputLocked ? 'animate-pulse bg-primary' : 'bg-amber-500'
                          }`}
                        />
                      ) : null}
                      <span
                        className="min-w-0 flex-1 overflow-hidden whitespace-nowrap"
                        style={{
                          maskImage: 'linear-gradient(to right, black calc(100% - 12px), transparent)',
                          WebkitMaskImage: 'linear-gradient(to right, black calc(100% - 12px), transparent)',
                        }}
                      >
                        {displayTitle}
                      </span>
                    </span>
                  </Tooltip>
                  {tab.active ? (
                    <Tooltip content={t('browserWork.tabs.closeTab')} side="bottom">
                      <button
                        type="button"
                        aria-label={t('browserWork.tabs.closeTab')}
                        onMouseDown={(e) => {
                          if (e.button === 1) e.preventDefault();
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCloseTab(tab.id, idx);
                        }}
                        className="inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full opacity-65 transition-opacity hover:bg-black/[0.08] hover:opacity-100 dark:hover:bg-white/[0.14]"
                      >
                        <X size={11} strokeWidth={2} />
                      </button>
                    </Tooltip>
                  ) : showInactiveClose ? (
                    <Tooltip content={t('browserWork.tabs.closeTab')} side="bottom">
                      <button
                        type="button"
                        aria-label={t('browserWork.tabs.closeTab')}
                        tabIndex={-1}
                        onMouseDown={(e) => {
                          if (e.button === 1) e.preventDefault();
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          handleCloseTab(tab.id, idx);
                        }}
                        className="pointer-events-none inline-flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-foreground/55 opacity-0 transition-[color,background-color,opacity] duration-100 group-hover:pointer-events-auto group-hover:opacity-100 hover:bg-black/[0.08] hover:text-foreground dark:hover:bg-white/[0.14]"
                      >
                        <X size={11} strokeWidth={2} />
                      </button>
                    </Tooltip>
                  ) : null}
                </div>
              </Fragment>
            );
          })}
        </div>
        <div
          className="shrink-0 [-webkit-app-region:no-drag]"
          onMouseEnter={() => releaseTabWidthLock(true)}
        >
          <Tooltip content={t('browserWork.tabs.newTab')} side="bottom">
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('browserWork.tabs.newTab')}
              onClick={handleCreateTab}
              className="shrink-0 rounded-full text-muted-foreground hover:text-foreground"
            >
              <Plus size={15} strokeWidth={1.8} />
            </Button>
          </Tooltip>
        </div>

        {/* Flexible empty drag spacer so macOS window stays draggable from the top header */}
        <div
          className="h-full min-w-[16px] flex-1"
          onMouseEnter={() => releaseTabWidthLock(true)}
        />
      </div>

      <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
        {(() => {
          const isRecording = state.mode === 'recording';
          const hasPlaybooks = state.playbooks.length > 0;
          const isPopoverOpen =
            !state.popoverClosing && (state.popover === 'playbooks' || state.popover === 'recording');
          const tooltipText = isPopoverOpen
            ? ''
            : isRecording
              ? t('browserWork.toolbar.recordingTooltip')
              : hasPlaybooks
                ? t('browserWork.toolbar.playbooksSavedTooltip', { count: state.playbooks.length })
                : t('browserWork.toolbar.playbooksEmptyTooltip');
          const ariaLabel = isRecording
            ? state.recording.paused
              ? t('browserWork.toolbar.recordingPausedAria', { count: recordingStepCount })
              : t('browserWork.toolbar.recordingAria', { count: recordingStepCount })
            : hasPlaybooks
              ? t('browserWork.toolbar.playbooksAriaCount', { count: state.playbooks.length })
              : t('browserWork.toolbar.playbooksAria');
          return (
            <Tooltip content={tooltipText} side="bottom">
              <Button
                ref={playbooksBtnRef}
                type="button"
                variant="ghost"
                size="xs"
                aria-label={ariaLabel}
                aria-haspopup="dialog"
                aria-expanded={isPopoverOpen}
                onClick={(e) => {
                  e.currentTarget.blur();
                  openAnchoredPopover(isRecording ? 'recording' : 'playbooks', playbooksBtnRef.current);
                }}
                className={
                  isRecording || hasPlaybooks
                    ? 'h-7 gap-1.5 rounded-[8px] border border-black/[0.08] bg-white px-2.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(10,10,12,0.04)] hover:bg-white/90 dark:border-white/[0.12] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]'
                    : isPopoverOpen
                      ? 'h-7 gap-1.5 rounded-[8px] bg-black/[0.06] px-2 text-xs text-foreground dark:bg-white/[0.12]'
                      : 'h-7 gap-1.5 rounded-[8px] px-2 text-xs text-muted-foreground hover:text-foreground'
                }
              >
                {isRecording ? (
                  <>
                    <span
                      aria-hidden="true"
                      className={`size-1.5 shrink-0 rounded-full ${
                        state.recording.paused ? 'bg-amber-500' : 'animate-pulse bg-red-500'
                      }`}
                    />
                    <span>
                      {state.recording.paused
                        ? t('browserWork.toolbar.recordingPausedLabel')
                        : t('browserWork.toolbar.recordingLabel')}
                    </span>
                    <span className="rounded-full bg-black/[0.06] px-1.5 py-0.2 text-[10.5px] font-medium tabular-nums text-muted-foreground dark:bg-white/[0.12]">
                      {recordingStepCount}
                    </span>
                  </>
                ) : (
                  <>
                    <ScrollText
                      size={14}
                      strokeWidth={hasPlaybooks ? 1.9 : 1.8}
                      aria-hidden="true"
                    />
                    <span>{t('browserWork.toolbar.playbooksLabel')}</span>
                    {hasPlaybooks && (
                      <span className="rounded-full bg-black/[0.06] px-1.5 py-0.2 text-[10.5px] font-medium tabular-nums text-muted-foreground dark:bg-white/[0.12]">
                        {state.playbooks.length}
                      </span>
                    )}
                  </>
                )}
              </Button>
            </Tooltip>
          );
        })()}
        <span
          aria-hidden="true"
          className="mx-0.5 h-3.5 w-px bg-black/[0.08] dark:bg-white/[0.12]"
        />
        {state.activeOriginCredentials.length > 0 && (
          <Tooltip
            content={
              state.popover === 'vault' && !state.popoverClosing ? '' : t('browserWork.toolbar.vault')
            }
            side="bottom"
          >
            <HeaderActionButton
              ref={vaultBtnRef}
              compact
              aria-label={t('browserWork.toolbar.vault')}
              aria-haspopup="dialog"
              aria-expanded={state.popover === 'vault' && !state.popoverClosing}
              onClick={(e) => {
                e.currentTarget.blur();
                openAnchoredPopover('vault', vaultBtnRef.current);
              }}
              className={`relative ${
                state.popover === 'vault' && !state.popoverClosing
                  ? 'bg-black/[0.06] text-foreground dark:bg-white/[0.12]'
                  : ''
              }`}
            >
              <KeyRound size={14.5} strokeWidth={1.8} aria-hidden="true" />
              <span className="absolute -top-0.5 -right-0.5 inline-flex h-3.5 min-w-[14px] items-center justify-center rounded-full bg-foreground px-1 text-[9.5px] font-semibold text-background">
                {state.activeOriginCredentials.length}
              </span>
            </HeaderActionButton>
          </Tooltip>
        )}
        <Tooltip
          content={
            state.popover === 'more-menu' && !state.popoverClosing
              ? ''
              : t('browserWork.toolbar.moreOptions')
          }
          side="bottom"
        >
          <HeaderActionButton
            ref={moreBtnRef}
            compact
            aria-label={t('browserWork.toolbar.moreOptions')}
            aria-haspopup="menu"
            aria-expanded={state.popover === 'more-menu' && !state.popoverClosing}
            onClick={(e) => {
              e.currentTarget.blur();
              openAnchoredPopover('more-menu', moreBtnRef.current);
            }}
            className={
              state.popover === 'more-menu' && !state.popoverClosing
                ? 'bg-black/[0.06] text-foreground dark:bg-white/[0.12]'
                : undefined
            }
          >
            <MoreHorizontal size={15} strokeWidth={1.8} aria-hidden="true" />
          </HeaderActionButton>
        </Tooltip>
      </div>
    </div>
  );

  return (
    <>
      {active && headerContainer ? createPortal(tabStrip, headerContainer) : null}
      {hasSecondaryChrome && (
        <div ref={barRef} className="shrink-0 select-none border-b border-border/60 bg-background/95 backdrop-blur-md">
          {!headerContainer && tabStrip}

          {/* Address & Controls Row — shown only once a webpage is open (hidden on clean blank start page) */}
          {showAddressRow && (
            <div className={`flex items-center justify-between gap-2 px-1.5 ${headerContainer ? 'h-[44px]' : 'h-[44px] pb-1'}`}>
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {/* Nav pill with divider between → and ↻ */}
            <div className="flex h-8 shrink-0 items-center rounded-full border border-input/80 bg-background px-0.5 dark:bg-input/25">
              <Tooltip content={t('browserWork.toolbar.back')} side="top">
                <span className="inline-flex">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    disabled={!activeTab?.canGoBack}
                    aria-label={t('browserWork.toolbar.back')}
                    onClick={() => void window.motusSeed.browserWorkNavAction('back', activeTab?.id)}
                    className="rounded-full text-muted-foreground hover:text-foreground"
                  >
                    <ArrowLeft size={13.5} strokeWidth={1.85} />
                  </Button>
                </span>
              </Tooltip>
              <Tooltip content={t('browserWork.toolbar.forward')} side="top">
                <span className="inline-flex">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    disabled={!activeTab?.canGoForward}
                    aria-label={t('browserWork.toolbar.forward')}
                    onClick={() => void window.motusSeed.browserWorkNavAction('forward', activeTab?.id)}
                    className="rounded-full text-muted-foreground hover:text-foreground"
                  >
                    <ArrowRight size={13.5} strokeWidth={1.85} />
                  </Button>
                </span>
              </Tooltip>
              <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
              <Tooltip
                content={
                  activeTab?.isLoading
                    ? t('browserWork.toolbar.stopLoading')
                    : t('browserWork.toolbar.reload')
                }
                side="top"
              >
                <span className="inline-flex">
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    disabled={!activeTab || activeTab.isBlank}
                    aria-label={
                      activeTab?.isLoading
                        ? t('browserWork.toolbar.stopLoading')
                        : t('browserWork.toolbar.reload')
                    }
                    onClick={() =>
                      void window.motusSeed.browserWorkNavAction(activeTab?.isLoading ? 'stop' : 'reload', activeTab?.id)
                    }
                    className="rounded-full text-muted-foreground hover:text-foreground"
                  >
                    <RotateCw size={13} strokeWidth={1.85} className={activeTab?.isLoading ? 'animate-spin' : ''} />
                  </Button>
                </span>
              </Tooltip>
            </div>

            {/* Responsive Element Picker / Annotate Pill */}
            <Tooltip
              content={
                state.mode === 'annotating'
                  ? t('browserWork.toolbar.exitAnnotateTooltip')
                  : t('browserWork.toolbar.annotateTooltip')
              }
              side="top"
            >
              <span className="inline-flex shrink-0">
                <Button
                  variant={state.mode === 'annotating' ? 'default' : 'outline'}
                  size="sm"
                  disabled={
                    !activeTab ||
                    activeTab.isBlank ||
                    state.mode === 'agent_driving' ||
                    state.mode === 'waiting_user' ||
                    state.mode === 'recording'
                  }
                  onClick={() => void window.motusSeed.browserWorkToggleAnnotationMode()}
                  className={`rounded-full shadow-none ${compactBar ? 'w-8 px-0' : 'px-3'} ${
                    state.mode === 'annotating'
                      ? ''
                      : 'border-input/80 text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <ScanSearch size={14} strokeWidth={1.85} />
                  {!compactBar && (
                    <span>
                      {state.mode === 'annotating'
                        ? t('browserWork.toolbar.exitAnnotate')
                        : t('browserWork.toolbar.annotate')}
                    </span>
                  )}
                </Button>
              </span>
            </Tooltip>

            {/* Full-width URL input pill using unified SDK Input */}
            <form ref={urlFormRef} onSubmit={handleSubmitUrl} className="group/url relative flex min-w-0 flex-1 items-center">
              <Input
                ref={urlInputRef}
                size="sm"
                type="text"
                value={urlFocused ? urlDraft : activeTab?.displayHost || ''}
                placeholder={t('browserWork.toolbar.addressPlaceholder')}
                onFocus={() => {
                  if (blurCloseTimerRef.current) {
                    window.clearTimeout(blurCloseTimerRef.current);
                    blurCloseTimerRef.current = null;
                  }
                  const initial = activeTab && !activeTab.isBlank ? activeTab.url : '';
                  setUrlFocused(true);
                  setUrlDraft(initial);
                  setOmniboxActiveIndex(-1);
                  requestAnimationFrame(() => {
                    urlInputRef.current?.select();
                    syncAddressOmnibox(true, '', -1);
                  });
                }}
                onBlur={() => {
                  setUrlFocused(false);
                  blurCloseTimerRef.current = window.setTimeout(() => {
                    blurCloseTimerRef.current = null;
                    syncAddressOmnibox(false);
                  }, 140);
                }}
                onChange={(e) => {
                  const next = e.target.value;
                  setUrlDraft(next);
                  setOmniboxActiveIndex(-1);
                  syncAddressOmnibox(true, next, -1);
                }}
                onKeyDown={handleUrlKeyDown}
                className={`h-8 rounded-full border-input/80 text-[13px] shadow-none ${
                  urlFocused ? 'px-3.5 text-left' : 'px-8 text-center font-medium'
                }`}
              />
              {activeTab && !activeTab.isBlank && !urlFocused && (
                <Tooltip
                  content={
                    isBookmarked
                      ? t('browserWork.toolbar.removeBookmark')
                      : t('browserWork.toolbar.addBookmark')
                  }
                  side="top"
                >
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={
                      isBookmarked
                        ? t('browserWork.toolbar.removeBookmark')
                        : t('browserWork.toolbar.addBookmark')
                    }
                    onClick={handleToggleBookmark}
                    className={`absolute right-1.5 size-6 rounded-full transition-opacity hover:text-amber-500 ${
                      isBookmarked
                        ? 'text-amber-500 opacity-100'
                        : 'text-muted-foreground opacity-0 group-hover/url:opacity-100'
                    }`}
                  >
                    <Star size={12.5} strokeWidth={1.9} className={isBookmarked ? 'fill-amber-400 text-amber-500' : ''} />
                  </Button>
                </Tooltip>
              )}
            </form>

            {/* Delegate Extensions: pinned extension icons + Extensions puzzle menu */}
            <div ref={extensionsGroupRef} className="flex shrink-0 items-center gap-1">
              {(state.extensionActions ?? [])
                .filter((item) => item.pinned)
                .map((ext) => {
                  const isActivePopover =
                    state.popover === 'extension-view' &&
                    !state.popoverClosing &&
                    state.activeExtensionPopover?.key === ext.key;
                  return (
                    <Tooltip
                      key={ext.key}
                      content={isActivePopover ? '' : ext.title}
                      side="top"
                    >
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={ext.title}
                        aria-expanded={isActivePopover}
                        onClick={(e) => {
                          e.currentTarget.blur();
                          const rect = e.currentTarget.getBoundingClientRect();
                          if (ext.popoverView) {
                            void window.motusSeed.browserWorkOpenExtensionPopover(ext.key, {
                              x: Math.round(rect.left),
                              y: Math.round(rect.top),
                              width: Math.round(rect.width),
                              height: Math.round(rect.height),
                            });
                          } else {
                            void window.motusSeed.browserWorkTriggerExtensionAction(ext.key);
                          }
                        }}
                        className={`relative size-8 rounded-full border border-input/80 shadow-none ${
                          isActivePopover
                            ? 'bg-black/[0.08] text-foreground dark:bg-white/[0.14]'
                            : 'bg-background text-muted-foreground hover:text-foreground dark:bg-input/25'
                        }`}
                      >
                        <ExtensionActionIcon action={ext} size={14.5} />
                        {ext.badge !== undefined && (
                          <span className="pointer-events-none absolute -right-0.5 -top-0.5 flex h-[15px] min-w-[15px] items-center justify-center rounded-full bg-primary px-1 text-[9.5px] font-semibold leading-none tabular-nums text-primary-foreground shadow-xs">
                            {ext.badge}
                          </span>
                        )}
                      </Button>
                    </Tooltip>
                  );
                })}
              <Tooltip
                content={
                  state.popover === 'extensions' && !state.popoverClosing
                    ? ''
                    : t('browserWork.toolbar.extensions')
                }
                side="top"
              >
                <Button
                  ref={extensionsBtnRef}
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t('browserWork.toolbar.extensions')}
                  aria-haspopup="dialog"
                  aria-expanded={state.popover === 'extensions' && !state.popoverClosing}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    openAnchoredPopover('extensions', extensionsBtnRef.current);
                  }}
                  className={`relative size-8 rounded-full border border-input/80 shadow-none ${
                    state.popover === 'extensions' && !state.popoverClosing
                      ? 'bg-black/[0.08] text-foreground dark:bg-white/[0.14]'
                      : 'bg-background text-muted-foreground hover:text-foreground dark:bg-input/25'
                  }`}
                >
                  <Puzzle size={14.5} strokeWidth={1.85} aria-hidden="true" />
                  {(state.extensionActions ?? []).some((a) => !a.pinned && a.badge !== undefined) && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute right-1 top-1 size-1.5 rounded-full bg-primary"
                    />
                  )}
                </Button>
              </Tooltip>
            </div>
          </div>
            </div>
          )}

      {/* Subtle Save Password Prompt Banner (zero plaintext exposed to renderer) */}
      {state.pendingSavePrompt && (
        <div className="flex items-center justify-between gap-3 border-t border-border/60 bg-muted/50 px-3.5 py-2 text-[12.5px]">
          <div className="flex min-w-0 items-center gap-2 text-foreground">
            <KeyRound size={14} className="shrink-0 text-muted-foreground" />
            <span className="truncate">
              {t('browserWork.toolbar.savePasswordPromptPrefix')}
              <strong>{state.pendingSavePrompt.label}</strong>
              {t('browserWork.toolbar.savePasswordPromptSuffix', {
                account:
                  state.pendingSavePrompt.username || t('browserWork.toolbar.enteredAccount'),
              })}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => void window.motusSeed.browserWorkDecideSavePrompt(false)}
              className="rounded-full text-muted-foreground hover:text-foreground"
            >
              {t('browserWork.toolbar.savePasswordDecline')}
            </Button>
            <Button
              variant="default"
              size="xs"
              onClick={() => void window.motusSeed.browserWorkDecideSavePrompt(true)}
              className="rounded-full"
            >
              {t('browserWork.toolbar.savePasswordConfirm')}
            </Button>
          </div>
        </div>
      )}
        </div>
      )}
    </>
  );
}

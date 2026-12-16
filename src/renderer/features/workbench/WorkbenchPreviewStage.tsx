import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  useReducedMotion,
} from '@motus-ai/seed-sdk/react';
import {
  Crosshair,
  Monitor,
  RotateCw,
  Smartphone,
  Tablet,
} from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { formatShortcutTooltip, useKeyboardShortcuts } from '../../hooks/use-keyboard-shortcuts';
import {
  DEVICE_BEZEL_METRICS,
  WorkbenchDeviceBezel,
  type WorkbenchPreviewOrientation,
} from './WorkbenchDeviceBezel';

export type WorkbenchPreviewDevice = 'desktop' | 'tablet' | 'mobile';
export type WorkbenchPreviewZoom = 'auto' | number;
export type { WorkbenchPreviewOrientation };

export const PREVIEW_ZOOM_PRESETS = [50, 75, 100, 125, 150] as const;

export type StageViewportMetrics = {
  logicalWidth: number;
  logicalHeight: number;
  scale: number;
  visualWidth: number;
  visualHeight: number;
  bezelInset: number;
  outerLogicalWidth: number;
  outerLogicalHeight: number;
  outerVisualWidth: number;
  outerVisualHeight: number;
};

const DESKTOP_LOGICAL_MIN_WIDTH = 1120;
const TABLET_PORTRAIT_WIDTH = 768;
const TABLET_PORTRAIT_HEIGHT = 1024;
const MOBILE_PORTRAIT_WIDTH = 390;
const MOBILE_PORTRAIT_HEIGHT = 844;
const BEZEL_BUTTON_BLEED_MARGIN = 6;

/**
 * Computes Chromium-native zoom metrics so narrowing the editor stage keeps crisp Retina
 * text/borders without bitmap downscaling blur, and fits Space Black device bezels cleanly.
 */
export function computeStageViewportMetrics(
  device: WorkbenchPreviewDevice,
  stageWidth: number,
  stageHeight: number,
  zoom: WorkbenchPreviewZoom = 'auto',
  orientation: WorkbenchPreviewOrientation = 'portrait',
  options?: { allowDesktopAutoScale?: boolean },
): StageViewportMetrics {
  const safeW = Math.max(240, Math.floor(stageWidth));
  const safeH = Math.max(240, Math.floor(stageHeight));
  const allowDesktopAutoScale = options?.allowDesktopAutoScale ?? true;
  const manualScale =
    typeof zoom === 'number' && Number.isFinite(zoom)
      ? Math.max(0.25, Math.min(2, zoom))
      : null;

  if (device === 'desktop') {
    const logicalWidth =
      !allowDesktopAutoScale && manualScale === null
        ? safeW
        : Math.max(DESKTOP_LOGICAL_MIN_WIDTH, safeW);
    const scale = manualScale ?? (safeW < logicalWidth ? safeW / logicalWidth : 1);
    const logicalHeight =
      scale === 1 ? safeH : Math.max(320, Math.round(safeH / scale));
    const visualWidth = Math.floor(logicalWidth * scale);
    const visualHeight = Math.floor(logicalHeight * scale);
    return {
      logicalWidth,
      logicalHeight,
      scale,
      visualWidth,
      visualHeight,
      bezelInset: 0,
      outerLogicalWidth: logicalWidth,
      outerLogicalHeight: logicalHeight,
      outerVisualWidth: visualWidth,
      outerVisualHeight: visualHeight,
    };
  }

  const bezelInset = DEVICE_BEZEL_METRICS[device].bezelInset;
  const baseWidth = device === 'tablet' ? TABLET_PORTRAIT_WIDTH : MOBILE_PORTRAIT_WIDTH;
  const baseHeight = device === 'tablet' ? TABLET_PORTRAIT_HEIGHT : MOBILE_PORTRAIT_HEIGHT;
  const logicalWidth = orientation === 'landscape' ? baseHeight : baseWidth;
  const logicalHeight = orientation === 'landscape' ? baseWidth : baseHeight;
  const outerLogicalWidth = logicalWidth + bezelInset * 2;
  const outerLogicalHeight = logicalHeight + bezelInset * 2;

  const autoFitScale = Math.min(
    1,
    Math.max(
      0.1,
      Math.min(
        (safeW - BEZEL_BUTTON_BLEED_MARGIN) / outerLogicalWidth,
        (safeH - BEZEL_BUTTON_BLEED_MARGIN) / outerLogicalHeight,
      ),
    ),
  );
  const scale = manualScale ?? autoFitScale;
  const visualWidth = Math.floor(logicalWidth * scale);
  const visualHeight = Math.floor(logicalHeight * scale);
  const outerVisualWidth = Math.floor(outerLogicalWidth * scale);
  const outerVisualHeight = Math.floor(outerLogicalHeight * scale);

  return {
    logicalWidth,
    logicalHeight,
    scale,
    visualWidth,
    visualHeight,
    bezelInset,
    outerLogicalWidth,
    outerLogicalHeight,
    outerVisualWidth,
    outerVisualHeight,
  };
}

type WorkbenchPreviewStageProps = {
  editChrome?: boolean;
  device: WorkbenchPreviewDevice;
  onDeviceChange: (device: WorkbenchPreviewDevice) => void;
  zoom?: WorkbenchPreviewZoom;
  onZoomChange?: (zoom: WorkbenchPreviewZoom) => void;
  orientation?: WorkbenchPreviewOrientation;
  onOrientationChange?: (orientation: WorkbenchPreviewOrientation) => void;
  selectMode?: boolean;
  selectionCount?: number;
  onToggleSelectMode?: () => void;
  onScaleChange?: (scale: number) => void;
  toolbarStatus?: ReactNode;
  banners?: ReactNode;
  children: ReactNode;
};

const DEVICE_OPTIONS: Array<{
  id: WorkbenchPreviewDevice;
  labelKey: string;
  fallbackLabel: string;
  Icon: typeof Monitor;
}> = [
  { id: 'desktop', labelKey: 'workbench.preview.deviceDesktop', fallbackLabel: '桌面', Icon: Monitor },
  { id: 'tablet', labelKey: 'workbench.preview.deviceTablet', fallbackLabel: '平板', Icon: Tablet },
  { id: 'mobile', labelKey: 'workbench.preview.deviceMobile', fallbackLabel: '手机', Icon: Smartphone },
];

export function WorkbenchPreviewStage({
  editChrome = true,
  device,
  onDeviceChange,
  zoom: zoomProp,
  onZoomChange,
  orientation: orientationProp,
  onOrientationChange,
  selectMode = false,
  selectionCount = 0,
  onToggleSelectMode,
  onScaleChange,
  toolbarStatus,
  banners,
  children,
}: WorkbenchPreviewStageProps) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const { bindings: shortcutBindings } = useKeyboardShortcuts();
  const stageBodyRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const zoomLabelRef = useRef<HTMLSpanElement>(null);
  const [innerZoom, setInnerZoom] = useState<WorkbenchPreviewZoom>('auto');
  const [innerOrientation, setInnerOrientation] = useState<WorkbenchPreviewOrientation>('portrait');
  const zoom = zoomProp ?? innerZoom;
  const orientation = orientationProp ?? innerOrientation;
  const setZoom = (next: WorkbenchPreviewZoom) => {
    if (zoomProp === undefined) setInnerZoom(next);
    onZoomChange?.(next);
  };
  const setOrientation = (next: WorkbenchPreviewOrientation) => {
    if (orientationProp === undefined) setInnerOrientation(next);
    onOrientationChange?.(next);
  };
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });
  const latestStageSizeRef = useRef<{ width: number; height: number } | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onScaleChangeRef = useRef(onScaleChange);
  onScaleChangeRef.current = onScaleChange;

  const effectiveDevice: WorkbenchPreviewDevice = editChrome ? device : 'desktop';
  const effectiveZoom: WorkbenchPreviewZoom = editChrome ? zoom : 'auto';
  const allowDesktopAutoScale = editChrome;
  const isManualZoom = effectiveZoom !== 'auto';
  const isHardwareBezel = effectiveDevice !== 'desktop';
  const isFramedViewport = isHardwareBezel || isManualZoom;
  const needsDynamicScaling = isFramedViewport || allowDesktopAutoScale;

  useLayoutEffect(() => {
    const el = stageBodyRef.current;
    if (!el) return;

    if (!needsDynamicScaling) {
      if (settleTimerRef.current) {
        clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      latestStageSizeRef.current = null;
      if (frameRef.current) {
        frameRef.current.style.width = '';
        frameRef.current.style.height = '';
      }
      if (viewportRef.current) {
        viewportRef.current.style.width = '100%';
        viewportRef.current.style.height = '100%';
        viewportRef.current.style.transform = '';
        viewportRef.current.style.transformOrigin = '';
        viewportRef.current.style.removeProperty('zoom');
      }
      if (zoomLabelRef.current) {
        zoomLabelRef.current.textContent = '100%';
      }
      onScaleChangeRef.current?.(1);
      return;
    }

    const applyMetricsToDom = (nextMetrics: StageViewportMetrics, useGpuTransform: boolean) => {
      if (isHardwareBezel) {
        if (frameRef.current) {
          frameRef.current.style.width = `${nextMetrics.outerVisualWidth}px`;
          frameRef.current.style.height = `${nextMetrics.outerVisualHeight}px`;
        }
        if (viewportRef.current) {
          viewportRef.current.style.width = `${nextMetrics.outerLogicalWidth}px`;
          viewportRef.current.style.height = `${nextMetrics.outerLogicalHeight}px`;
          if (useGpuTransform && nextMetrics.scale !== 1) {
            viewportRef.current.style.setProperty('zoom', '1');
            viewportRef.current.style.transform = `scale(${nextMetrics.scale})`;
            viewportRef.current.style.transformOrigin = '0 0';
          } else {
            viewportRef.current.style.transform = '';
            viewportRef.current.style.transformOrigin = '';
            viewportRef.current.style.setProperty('zoom', String(nextMetrics.scale));
          }
        }
      } else {
        if (frameRef.current) {
          if (isFramedViewport) {
            frameRef.current.style.width = `${nextMetrics.visualWidth}px`;
            frameRef.current.style.height = `${nextMetrics.visualHeight}px`;
          } else {
            frameRef.current.style.width = '';
            frameRef.current.style.height = '';
          }
        }
        if (viewportRef.current) {
          if (!isFramedViewport && nextMetrics.scale === 1) {
            viewportRef.current.style.width = '100%';
            viewportRef.current.style.height = '100%';
            viewportRef.current.style.transform = '';
            viewportRef.current.style.transformOrigin = '';
            viewportRef.current.style.removeProperty('zoom');
          } else {
            viewportRef.current.style.width = `${nextMetrics.logicalWidth}px`;
            viewportRef.current.style.height = `${nextMetrics.logicalHeight}px`;
            if (useGpuTransform && nextMetrics.scale !== 1) {
              viewportRef.current.style.setProperty('zoom', '1');
              viewportRef.current.style.transform = `scale(${nextMetrics.scale})`;
              viewportRef.current.style.transformOrigin = '0 0';
            } else {
              viewportRef.current.style.transform = '';
              viewportRef.current.style.transformOrigin = '';
              viewportRef.current.style.setProperty('zoom', String(nextMetrics.scale));
            }
          }
        }
      }
      if (zoomLabelRef.current) {
        zoomLabelRef.current.textContent = `${Math.round(nextMetrics.scale * 100)}%`;
      }
    };

    const commitSize = (width: number, height: number, immediateReactCommit: boolean) => {
      const prev = latestStageSizeRef.current;
      if (prev && prev.width === width && prev.height === height && !immediateReactCommit) {
        return;
      }
      latestStageSizeRef.current = { width, height };
      const nextMetrics = computeStageViewportMetrics(
        effectiveDevice,
        width,
        height,
        effectiveZoom,
        orientation,
        { allowDesktopAutoScale },
      );
      applyMetricsToDom(nextMetrics, !immediateReactCommit);

      if (immediateReactCommit) {
        if (settleTimerRef.current) {
          clearTimeout(settleTimerRef.current);
          settleTimerRef.current = null;
        }
        setStageSize((curr) => (curr.width === width && curr.height === height ? curr : { width, height }));
        onScaleChangeRef.current?.(nextMetrics.scale);
        return;
      }

      if (settleTimerRef.current) {
        clearTimeout(settleTimerRef.current);
      }
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null;
        const settled = latestStageSizeRef.current;
        if (!settled) return;
        const settledMetrics = computeStageViewportMetrics(
          effectiveDevice,
          settled.width,
          settled.height,
          effectiveZoom,
          orientation,
          { allowDesktopAutoScale },
        );
        applyMetricsToDom(settledMetrics, false);
        setStageSize((curr) => (curr.width === settled.width && curr.height === settled.height ? curr : settled));
        onScaleChangeRef.current?.(settledMetrics.scale);
      }, 120);
    };

    const style = window.getComputedStyle(el);
    const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    const initialW = Math.max(240, Math.floor(el.clientWidth - padX));
    const initialH = Math.max(240, Math.floor(el.clientHeight - padY));
    commitSize(initialW, initialH, true);

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const rawW = entry?.contentRect ? entry.contentRect.width : el.clientWidth - padX;
      const rawH = entry?.contentRect ? entry.contentRect.height : el.clientHeight - padY;
      const width = Math.max(240, Math.floor(rawW));
      const height = Math.max(240, Math.floor(rawH));
      commitSize(width, height, false);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (settleTimerRef.current) {
        clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
    };
  }, [effectiveDevice, effectiveZoom, orientation, allowDesktopAutoScale, isHardwareBezel, isFramedViewport, needsDynamicScaling]);

  const activeStageSize = latestStageSizeRef.current ?? stageSize;
  const metrics = computeStageViewportMetrics(
    effectiveDevice,
    activeStageSize.width,
    activeStageSize.height,
    effectiveZoom,
    orientation,
    { allowDesktopAutoScale },
  );
  const zoomPercent = Math.round(metrics.scale * 100);
  const zoomSelectValue = effectiveZoom === 'auto' ? 'auto' : String(zoomPercent);
  const selectToggleLabel = selectMode
    ? t('workbench.preview.exitSelectArea', '退出圈选')
    : t('workbench.preview.selectArea', '圈选区域');
  const selectToggleAria = selectMode
    ? t('workbench.preview.exitSelectArea', '退出圈选')
    : t('workbench.canvas.selectElement');
  const showToolbar = editChrome || Boolean(toolbarStatus);

  return (
    <div
      data-slot="workbench-preview-stage"
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[12px] border border-[var(--seed-canvas-border)] bg-[var(--seed-canvas-bg)] shadow-[var(--seed-canvas-shadow)]"
    >
      {/* Keep active toolbar status accessible outside edit mode without changing viewport scaling. */}
      <div
        data-slot="workbench-stage-toolbar"
        data-state={showToolbar ? 'open' : 'closed'}
        aria-hidden={!showToolbar || undefined}
        inert={!showToolbar ? true : undefined}
        style={{
          height: showToolbar ? '44px' : '0px',
          opacity: showToolbar ? 1 : 0,
          transition: reducedMotion
            ? 'none'
            : 'height 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease-out',
        }}
        className="@container shrink-0 overflow-hidden"
      >
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] bg-[var(--seed-canvas-bg)] px-3 dark:border-white/[0.08]">
        <div hidden={!editChrome} className={editChrome ? 'flex shrink-0 items-center gap-2' : 'hidden'}>
          <div
            role="group"
            aria-label={t('workbench.preview.deviceAria', '预览设备')}
            className="inline-flex h-7 shrink-0 items-center rounded-lg border border-border/75 bg-muted/55 p-0.5"
          >
            {DEVICE_OPTIONS.map(({ id, labelKey, fallbackLabel, Icon }) => {
              const active = device === id;
              const label = t(labelKey, fallbackLabel);
              return (
                <Tooltip key={id} content={label} side="bottom">
                  <button
                    type="button"
                    onClick={() => {
                      if (id === device) return;
                      setZoom('auto');
                      setOrientation('portrait');
                      onDeviceChange(id);
                    }}
                    aria-label={label}
                    aria-pressed={active}
                    className={`inline-flex h-full shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-[6px] px-2 text-[11.5px] font-medium transition-colors ${
                      active
                        ? 'bg-background text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    <Icon size={12.5} className="shrink-0" />
                    <span className={selectMode ? 'hidden @[760px]:inline' : 'hidden @[480px]:inline'}>
                      {label}
                    </span>
                  </button>
                </Tooltip>
              );
            })}
          </div>
          <Select
            value={zoomSelectValue}
            onValueChange={(nextValue) => {
              if (nextValue === 'auto') {
                setZoom('auto');
                return;
              }
              const parsed = Number(nextValue);
              if (Number.isFinite(parsed) && parsed > 0) {
                setZoom(parsed / 100);
              }
            }}
          >
            <SelectTrigger
              size="sm"
              aria-label={t('workbench.preview.scaleAria', '预览缩放比例')}
              className="h-7 w-auto gap-1 rounded-lg border border-border/75 bg-muted/45 px-2 font-mono text-[11.5px] tabular-nums text-muted-foreground shadow-none hover:bg-muted hover:text-foreground"
            >
              <SelectValue>
                <span ref={zoomLabelRef}>{zoomPercent}%</span>
              </SelectValue>
            </SelectTrigger>
            <SelectContent align="start">
              <SelectItem value="auto">{t('workbench.preview.scaleAuto', '自适应')}</SelectItem>
              {PREVIEW_ZOOM_PRESETS.map((pct) => (
                <SelectItem key={pct} value={String(pct)}>
                  {pct}%
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {isHardwareBezel && (
            <Tooltip
              content={
                orientation === 'portrait'
                  ? t('workbench.preview.toLandscape', '切换为横屏')
                  : t('workbench.preview.toPortrait', '切换为竖屏')
              }
              side="bottom"
            >
              <button
                type="button"
                onClick={() => setOrientation(orientation === 'portrait' ? 'landscape' : 'portrait')}
                aria-label={t('workbench.preview.orientationAria', '切换横竖屏')}
                aria-pressed={orientation === 'landscape'}
                className={`grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-lg border transition-colors ${
                  orientation === 'landscape'
                    ? 'border-[#007aff]/35 bg-[#007aff]/10 text-[#007aff] dark:border-[#0a84ff]/40 dark:text-[#60a5fa]'
                    : 'border-border/75 bg-muted/45 text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <RotateCw size={13} />
              </button>
            </Tooltip>
          )}
        </div>

        {toolbarStatus && <div className="@container/debug-status flex min-w-0 flex-1 items-center">{toolbarStatus}</div>}

        <div hidden={!editChrome} className={editChrome ? 'flex min-w-0 shrink-0 items-center justify-end gap-1.5' : 'hidden'}>
          {selectMode && (
            <div className="hidden min-w-0 items-center rounded-full border border-[#007aff]/30 bg-[#007aff]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#007aff] @[580px]:inline-flex dark:border-[#0a84ff]/35 dark:text-[#60a5fa]">
              <span className="truncate">{t('workbench.canvas.selectModeBanner')}</span>
            </div>
          )}

          {onToggleSelectMode && (
            <Tooltip
              content={selectToggleAria}
              shortcut={formatShortcutTooltip(shortcutBindings.toggleElementPicker)}
              side="bottom"
            >
              <button
                type="button"
                onClick={onToggleSelectMode}
                aria-label={selectToggleAria}
                aria-pressed={selectMode}
                className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border px-2 text-[11.5px] font-medium transition-colors ${
                  selectMode
                    ? 'border-[#007aff] bg-[#007aff] text-white dark:border-[#0a84ff] dark:bg-[#0a84ff]'
                    : 'border-border/80 bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Crosshair size={13} className="shrink-0" />
                <span className="hidden @[360px]:inline">{selectToggleLabel}</span>
                {selectionCount > 0 && (
                  <span className="rounded-full bg-current/15 px-1.5 text-[10px] font-semibold tabular-nums">
                    {selectionCount}
                  </span>
                )}
              </button>
            </Tooltip>
          )}
        </div>
      </div>
      </div>

      {banners}

      {/* Studio Backdrop & Edge-to-Edge Desktop or Framed Hardware Bezel Viewport */}
      <div
        ref={stageBodyRef}
        className={
          isFramedViewport
            ? `relative flex min-h-0 flex-1 bg-[#f6f6f7]/80 p-3 dark:bg-[#111114]/70 ${
                isManualZoom ? 'overflow-auto' : 'items-center justify-center overflow-hidden'
              }`
            : 'relative flex min-h-0 flex-1 overflow-hidden bg-background p-0'
        }
        style={
          isFramedViewport
            ? {
                backgroundImage:
                  'radial-gradient(circle, color-mix(in oklab, var(--border) 55%, transparent) 1px, transparent 1px)',
                backgroundSize: '18px 18px',
              }
            : undefined
        }
      >
        <div
          ref={frameRef}
          data-workbench-stage-frame={effectiveDevice}
          className={
            isHardwareBezel
              ? `${isManualZoom ? 'm-auto ' : ''}relative shrink-0 overflow-visible`
              : isFramedViewport
                ? 'relative m-auto shrink-0 overflow-hidden rounded-xl border border-border/85 bg-background shadow-[0_14px_40px_-14px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_48px_-14px_rgba(0,0,0,0.55)]'
                : 'relative h-full w-full shrink-0 overflow-hidden bg-background'
          }
          style={
            isHardwareBezel
              ? {
                  width: `${metrics.outerVisualWidth}px`,
                  height: `${metrics.outerVisualHeight}px`,
                }
              : isFramedViewport
                ? {
                    width: `${metrics.visualWidth}px`,
                    height: `${metrics.visualHeight}px`,
                  }
                : undefined
          }
        >
          <div
            ref={viewportRef}
            className="flex flex-col"
            style={
              isHardwareBezel
                ? {
                    width: `${metrics.outerLogicalWidth}px`,
                    height: `${metrics.outerLogicalHeight}px`,
                    zoom: metrics.scale,
                  }
                : !isFramedViewport && metrics.scale === 1
                  ? { width: '100%', height: '100%' }
                  : {
                      width: `${metrics.logicalWidth}px`,
                      height: `${metrics.logicalHeight}px`,
                      zoom: metrics.scale,
                    }
            }
          >
            <WorkbenchDeviceBezel
              device={effectiveDevice}
              orientation={orientation}
              screenWidth={metrics.logicalWidth}
              screenHeight={metrics.logicalHeight}
            >
              {children}
            </WorkbenchDeviceBezel>
          </div>
        </div>
      </div>
    </div>
  );
}

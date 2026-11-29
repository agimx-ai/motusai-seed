import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@motus-ai/seed-sdk/react';
import {
  Crosshair,
  Monitor,
  PanelRightOpen,
  RotateCw,
  Smartphone,
  Tablet,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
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
): StageViewportMetrics {
  const safeW = Math.max(240, Math.floor(stageWidth));
  const safeH = Math.max(240, Math.floor(stageHeight));
  const manualScale =
    typeof zoom === 'number' && Number.isFinite(zoom)
      ? Math.max(0.25, Math.min(2, zoom))
      : null;

  if (device === 'desktop') {
    const logicalWidth = Math.max(DESKTOP_LOGICAL_MIN_WIDTH, safeW);
    const scale = manualScale ?? (safeW < logicalWidth ? safeW / logicalWidth : 1);
    const logicalHeight = Math.max(320, Math.round(safeH / scale));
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
  device: WorkbenchPreviewDevice;
  onDeviceChange: (device: WorkbenchPreviewDevice) => void;
  selectMode?: boolean;
  selectionCount?: number;
  onToggleSelectMode?: () => void;
  onScaleChange?: (scale: number) => void;
  builderOpen: boolean;
  onOpenBuilder: () => void;
  banners?: ReactNode;
  children: ReactNode;
};

const DEVICE_OPTIONS: Array<{
  id: WorkbenchPreviewDevice;
  label: string;
  Icon: typeof Monitor;
}> = [
  { id: 'desktop', label: '桌面', Icon: Monitor },
  { id: 'tablet', label: '平板', Icon: Tablet },
  { id: 'mobile', label: '手机', Icon: Smartphone },
];

export function WorkbenchPreviewStage({
  device,
  onDeviceChange,
  selectMode = false,
  selectionCount = 0,
  onToggleSelectMode,
  onScaleChange,
  builderOpen,
  onOpenBuilder,
  banners,
  children,
}: WorkbenchPreviewStageProps) {
  const { t } = useTranslation();
  const stageBodyRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<WorkbenchPreviewZoom>('auto');
  const [orientation, setOrientation] = useState<WorkbenchPreviewOrientation>('portrait');
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });

  useEffect(() => {
    const el = stageBodyRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    const measure = () => {
      const style = window.getComputedStyle(el);
      const padX = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
      const padY = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
      const width = Math.max(240, Math.floor(el.clientWidth - padX));
      const height = Math.max(240, Math.floor(el.clientHeight - padY));
      setStageSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [device, zoom, orientation]);

  const metrics = computeStageViewportMetrics(device, stageSize.width, stageSize.height, zoom, orientation);

  useEffect(() => {
    onScaleChange?.(metrics.scale);
  }, [metrics.scale, onScaleChange]);
  const zoomPercent = Math.round(metrics.scale * 100);
  const zoomSelectValue = zoom === 'auto' ? 'auto' : String(zoomPercent);
  const isManualZoom = zoom !== 'auto';
  const isHardwareBezel = device !== 'desktop';
  const isFramedViewport = isHardwareBezel || isManualZoom;

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[12px] border border-[var(--seed-canvas-border)] bg-[var(--seed-canvas-bg)] shadow-[var(--seed-canvas-shadow)]">
      {/* Slim Studio Stage Toolbar (44px aligned with Builder Panel header) */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] bg-[var(--seed-canvas-bg)] px-3 dark:border-white/[0.08]">
        <div className="flex min-w-0 items-center gap-2">
          <div
            role="group"
            aria-label="预览设备"
            className="inline-flex h-7 items-center rounded-lg border border-border/75 bg-muted/55 p-0.5"
          >
            {DEVICE_OPTIONS.map(({ id, label, Icon }) => {
              const active = device === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setZoom('auto');
                    setOrientation('portrait');
                    onDeviceChange(id);
                  }}
                  aria-pressed={active}
                  title={label}
                  className={`inline-flex h-full cursor-pointer items-center gap-1 rounded-[6px] px-2 text-[11.5px] font-medium transition-colors ${
                    active
                      ? 'bg-background text-foreground shadow-2xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <Icon size={12.5} />
                  <span className="hidden sm:inline">{label}</span>
                </button>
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
              aria-label="预览缩放比例"
              className="h-7 w-auto gap-1 rounded-lg border border-border/75 bg-muted/45 px-2 font-mono text-[11.5px] tabular-nums text-muted-foreground shadow-none hover:bg-muted hover:text-foreground"
            >
              <SelectValue>{zoomPercent}%</SelectValue>
            </SelectTrigger>
            <SelectContent align="start">
              <SelectItem value="auto">自适应</SelectItem>
              {PREVIEW_ZOOM_PRESETS.map((pct) => (
                <SelectItem key={pct} value={String(pct)}>
                  {pct}%
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {isHardwareBezel && (
            <button
              type="button"
              onClick={() => setOrientation((prev) => (prev === 'portrait' ? 'landscape' : 'portrait'))}
              aria-label="切换横竖屏"
              aria-pressed={orientation === 'landscape'}
              title={orientation === 'portrait' ? '切换为横屏' : '切换为竖屏'}
              className={`grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-lg border transition-colors ${
                orientation === 'landscape'
                  ? 'border-[#007aff]/35 bg-[#007aff]/10 text-[#007aff] dark:border-[#0a84ff]/40 dark:text-[#60a5fa]'
                  : 'border-border/75 bg-muted/45 text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <RotateCw size={13} />
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {selectMode && (
            <div className="hidden items-center gap-1.5 rounded-full border border-[#007aff]/30 bg-[#007aff]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#007aff] md:inline-flex dark:border-[#0a84ff]/35 dark:text-[#60a5fa]">
              <span>{t('workbench.canvas.selectModeBanner')}</span>
              {onToggleSelectMode && (
                <button
                  type="button"
                  onClick={onToggleSelectMode}
                  className="rounded-full p-0.5 hover:bg-[#007aff]/15"
                  aria-label={t('workbench.importModal.cancel')}
                >
                  <X size={11} />
                </button>
              )}
            </div>
          )}

          {onToggleSelectMode && (
            <button
              type="button"
              onClick={onToggleSelectMode}
              title={t('workbench.canvas.selectElement')}
              aria-label={t('workbench.canvas.selectElement')}
              aria-pressed={selectMode}
              className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border px-2 text-[11.5px] font-medium transition-colors ${
                selectMode
                  ? 'border-[#007aff] bg-[#007aff] text-white dark:border-[#0a84ff] dark:bg-[#0a84ff]'
                  : 'border-border/80 bg-background text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              <Crosshair size={13} />
              <span className="hidden lg:inline">圈选区域</span>
              {selectionCount > 0 && (
                <span className="rounded-full bg-current/15 px-1.5 text-[10px] font-semibold tabular-nums">
                  {selectionCount}
                </span>
              )}
            </button>
          )}

          {!builderOpen && (
            <button
              type="button"
              onClick={onOpenBuilder}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-border/80 bg-background px-2.5 text-[11.5px] font-medium text-foreground transition-colors hover:bg-muted"
            >
              <PanelRightOpen size={13} />
              <span>构建助手</span>
            </button>
          )}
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
        {isHardwareBezel ? (
          <div
            data-workbench-stage-frame={device}
            className={`${isManualZoom ? 'm-auto ' : ''}relative shrink-0 overflow-visible`}
            style={{
              width: `${metrics.outerVisualWidth}px`,
              height: `${metrics.outerVisualHeight}px`,
            }}
          >
            <div
              style={{
                width: `${metrics.outerLogicalWidth}px`,
                height: `${metrics.outerLogicalHeight}px`,
                zoom: metrics.scale,
              }}
            >
              <WorkbenchDeviceBezel
                device={device}
                orientation={orientation}
                screenWidth={metrics.logicalWidth}
                screenHeight={metrics.logicalHeight}
              >
                <div
                  data-workbench-stage-viewport={device}
                  className="flex h-full w-full flex-col"
                >
                  {children}
                </div>
              </WorkbenchDeviceBezel>
            </div>
          </div>
        ) : (
          <div
            data-workbench-stage-frame={device}
            className={
              isFramedViewport
                ? 'relative m-auto shrink-0 overflow-hidden rounded-xl border border-border/85 bg-background shadow-[0_14px_40px_-14px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_48px_-14px_rgba(0,0,0,0.55)]'
                : 'relative h-full w-full shrink-0 overflow-hidden bg-background'
            }
            style={
              isFramedViewport
                ? {
                    width: `${metrics.visualWidth}px`,
                    height: `${metrics.visualHeight}px`,
                  }
                : undefined
            }
          >
            <div
              data-workbench-stage-viewport={device}
              className="flex flex-col"
              style={{
                width: `${metrics.logicalWidth}px`,
                height: `${metrics.logicalHeight}px`,
                zoom: metrics.scale,
              }}
            >
              {children}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

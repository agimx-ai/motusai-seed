import {
  Crosshair,
  Monitor,
  PanelRightOpen,
  Smartphone,
  Tablet,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export type WorkbenchPreviewDevice = 'desktop' | 'tablet' | 'mobile';

export type StageViewportMetrics = {
  logicalWidth: number;
  logicalHeight: number;
  scale: number;
  visualWidth: number;
  visualHeight: number;
};

const DESKTOP_LOGICAL_MIN_WIDTH = 1120;
const TABLET_LOGICAL_WIDTH = 768;
const MOBILE_LOGICAL_WIDTH = 390;
const MOBILE_LOGICAL_HEIGHT = 844;

/**
 * Computes Chromium-native zoom metrics so narrowing the editor stage keeps crisp Retina
 * text/borders without bitmap downscaling blur or unexpected mobile reflow.
 */
export function computeStageViewportMetrics(
  device: WorkbenchPreviewDevice,
  stageWidth: number,
  stageHeight: number,
): StageViewportMetrics {
  const safeW = Math.max(240, Math.floor(stageWidth));
  const safeH = Math.max(240, Math.floor(stageHeight));

  if (device === 'desktop') {
    const logicalWidth = Math.max(DESKTOP_LOGICAL_MIN_WIDTH, safeW);
    const scale = safeW < logicalWidth ? safeW / logicalWidth : 1;
    const logicalHeight = Math.max(320, Math.round(safeH / scale));
    const visualWidth = Math.floor(logicalWidth * scale);
    const visualHeight = Math.floor(logicalHeight * scale);
    return { logicalWidth, logicalHeight, scale, visualWidth, visualHeight };
  }

  if (device === 'tablet') {
    const logicalWidth = TABLET_LOGICAL_WIDTH;
    const scale = Math.min(1, safeW / logicalWidth);
    const logicalHeight = Math.max(320, Math.round(safeH / scale));
    const visualWidth = Math.floor(logicalWidth * scale);
    const visualHeight = Math.floor(logicalHeight * scale);
    return { logicalWidth, logicalHeight, scale, visualWidth, visualHeight };
  }

  const logicalWidth = MOBILE_LOGICAL_WIDTH;
  const logicalHeight = MOBILE_LOGICAL_HEIGHT;
  const scale = Math.min(1, safeW / logicalWidth, safeH / logicalHeight);
  const visualWidth = Math.floor(logicalWidth * scale);
  const visualHeight = Math.floor(logicalHeight * scale);
  return { logicalWidth, logicalHeight, scale, visualWidth, visualHeight };
}

type WorkbenchPreviewStageProps = {
  device: WorkbenchPreviewDevice;
  onDeviceChange: (device: WorkbenchPreviewDevice) => void;
  selectMode?: boolean;
  onToggleSelectMode?: () => void;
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
  onToggleSelectMode,
  builderOpen,
  onOpenBuilder,
  banners,
  children,
}: WorkbenchPreviewStageProps) {
  const { t } = useTranslation();
  const stageBodyRef = useRef<HTMLDivElement>(null);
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
  }, []);

  const metrics = computeStageViewportMetrics(device, stageSize.width, stageSize.height);
  const zoomPercent = Math.round(metrics.scale * 100);
  const sizeBadge =
    device === 'mobile'
      ? `${metrics.logicalWidth}×${metrics.logicalHeight} · ${zoomPercent}%`
      : `${metrics.logicalWidth}px · ${zoomPercent}%`;

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
      {/* Slim Studio Stage Toolbar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/75 bg-card/90 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <div
            role="group"
            aria-label="预览设备"
            className="inline-flex items-center rounded-lg border border-border/75 bg-muted/55 p-0.5"
          >
            {DEVICE_OPTIONS.map(({ id, label, Icon }) => {
              const active = device === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onDeviceChange(id)}
                  aria-pressed={active}
                  title={label}
                  className={`inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors ${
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
          <span className="hidden rounded-md bg-muted/65 px-2 py-0.5 font-mono text-[11px] tabular-nums text-muted-foreground md:inline-block">
            {sizeBadge}
          </span>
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

      {/* Studio Backdrop & Scaled Device Viewport Frame */}
      <div
        ref={stageBodyRef}
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-muted/45 p-3 dark:bg-muted/20"
        style={{
          backgroundImage:
            'radial-gradient(circle, color-mix(in oklab, var(--border) 55%, transparent) 1px, transparent 1px)',
          backgroundSize: '18px 18px',
        }}
      >
        <div
          data-workbench-stage-frame={device}
          className={`relative shrink-0 overflow-hidden border border-border/85 bg-background shadow-[0_14px_40px_-14px_rgba(15,23,42,0.22)] dark:shadow-[0_18px_48px_-14px_rgba(0,0,0,0.55)] ${
            device === 'mobile' ? 'rounded-[28px]' : 'rounded-xl'
          }`}
          style={{
            width: `${metrics.visualWidth}px`,
            height: `${metrics.visualHeight}px`,
          }}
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
      </div>
    </div>
  );
}

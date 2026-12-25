import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Monitor, Smartphone, Tablet, X } from 'lucide-react';
import { toast } from '@motus-ai/seed-sdk';
import {
  BROWSER_DEVICE_PRESET_SIZES,
  computeDeviceViewportLayout,
  type BrowserDevicePreset,
  type BrowserWorkStateSnapshot,
} from '../../shared/browser-work';
import { BrowserBlankStartPage } from '../features/browser-work/BrowserBlankStartPage';
import { BrowserTopBar } from '../features/browser-work/BrowserTopBar';
import { BrowserWorkModals } from '../features/browser-work/BrowserWorkModals';

export function BrowserWorkPage({
  active,
  headerContainer,
  modalOccluded = false,
}: {
  active: boolean;
  headerContainer?: HTMLDivElement | null;
  modalOccluded?: boolean;
}) {
  const [state, setState] = useState<BrowserWorkStateSnapshot | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 0, height: 0 });
  const canvasSlotRef = useRef<HTMLDivElement>(null);
  const lastSentBoundsKeyRef = useRef<string>('');

  const activeTab = state?.tabs.find((t) => t.active) ?? state?.tabs[0] ?? null;
  const isDeviceMode = Boolean(
    activeTab && !activeTab.isBlank && activeTab.devicePreset !== 'desktop',
  );
  const hasSavePrompt = Boolean(state?.pendingSavePrompt);
  const deviceLayout = useMemo(
    () =>
      isDeviceMode && activeTab
        ? computeDeviceViewportLayout(stageSize.width, stageSize.height, activeTab.devicePreset)
        : null,
    [activeTab, isDeviceMode, stageSize.height, stageSize.width],
  );

  const syncBounds = useCallback(
    (force = false) => {
      const el = canvasSlotRef.current;
      if (!el || !active) return;
      const rect = el.getBoundingClientRect();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      if (isDeviceMode) {
        setStageSize((prev) =>
          prev.width === Math.round(rect.width) && prev.height === Math.round(rect.height)
            ? prev
            : { width: Math.round(rect.width), height: Math.round(rect.height) },
        );
      }
      if (rect.width <= 0 || rect.height <= 0) return;
      const key = `${Math.round(rect.left)}:${Math.round(rect.top)}:${Math.round(rect.width)}:${Math.round(rect.height)}:${Math.round(viewportWidth)}:${Math.round(viewportHeight)}`;
      if (!force && lastSentBoundsKeyRef.current === key) return;
      lastSentBoundsKeyRef.current = key;
      window.motusSeed.browserWorkSyncPageBounds({
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        viewportWidth,
        viewportHeight,
      });
    },
    [active, isDeviceMode],
  );

  useEffect(() => {
    void window.motusSeed.browserWorkGetState().then(setState).catch(() => undefined);
    const unsub = window.motusSeed.subscribe((ev) => {
      if (ev.type === 'browser_work.changed') {
        setState(ev.state);
      } else if (ev.type === 'browser_work.toast') {
        if (ev.tone === 'error') {
          toast.error(ev.message);
        } else {
          toast.success(ev.message);
        }
      }
    });
    return () => unsub();
  }, []);

  useLayoutEffect(() => {
    void window.motusSeed.browserWorkSetHostVisibility(active);
  }, [active]);

  useLayoutEffect(() => {
    lastSentBoundsKeyRef.current = '';
    if (!active) return undefined;
    syncBounds(true);
    const raf = requestAnimationFrame(() => syncBounds());
    return () => cancelAnimationFrame(raf);
  }, [active, headerContainer, isDeviceMode, activeTab?.isBlank, hasSavePrompt, syncBounds]);

  useEffect(() => {
    void window.motusSeed.browserWorkSetModalOcclusion(modalOccluded);
  }, [modalOccluded]);

  useEffect(() => {
    const el = canvasSlotRef.current;
    if (!el) return;
    const handleSync = () => syncBounds();
    const ro = new ResizeObserver(handleSync);
    ro.observe(el);
    window.addEventListener('resize', handleSync);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', handleSync);
    };
  }, [syncBounds]);

  const handleSelectDevice = (preset: BrowserDevicePreset) => {
    if (!activeTab) return;
    void window.motusSeed.browserWorkSetDevicePreset(preset, activeTab.id);
  };

  const activeDeviceSpec =
    isDeviceMode && activeTab && activeTab.devicePreset !== 'desktop'
      ? BROWSER_DEVICE_PRESET_SIZES[activeTab.devicePreset]
      : null;

  return (
    <div
      data-slot="browser-work-page"
      className="relative flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden bg-background"
    >
      {state && (
        <BrowserTopBar
          state={state}
          active={active}
          headerContainer={headerContainer}
        />
      )}

      {isDeviceMode && activeTab && activeDeviceSpec && deviceLayout && (
        <div
          data-slot="browser-device-toolbar"
          className="flex h-9 shrink-0 items-center justify-between gap-3 border-b border-border/75 bg-[#f4f5f7] px-3 text-[12px] text-muted-foreground select-none dark:bg-[#19191c]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <div className="inline-flex items-center rounded-lg bg-black/[0.05] p-0.5 dark:bg-white/[0.08]">
              <button
                type="button"
                onClick={() => handleSelectDevice('mobile')}
                className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors ${
                  activeTab.devicePreset === 'mobile'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Smartphone size={12.5} strokeWidth={1.85} aria-hidden="true" />
                <span>手机</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectDevice('tablet')}
                className={`inline-flex h-6 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors ${
                  activeTab.devicePreset === 'tablet'
                    ? 'bg-background text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <Tablet size={12.5} strokeWidth={1.85} aria-hidden="true" />
                <span>平板</span>
              </button>
            </div>
            <span className="h-3.5 w-px bg-border/80" aria-hidden="true" />
            <span className="font-mono text-[11.5px] tabular-nums text-foreground/85">
              {activeDeviceSpec.width} × {activeDeviceSpec.height}
            </span>
            <span className="hidden text-[11.5px] tabular-nums text-muted-foreground sm:inline">
              · 适合窗口 ({Math.round(deviceLayout.scale * 100)}%)
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => void window.motusSeed.browserWorkOpenExternal(activeTab.url)}
              className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.10]"
            >
              <ExternalLink size={12} strokeWidth={1.85} aria-hidden="true" />
              <span>外部打开</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectDevice('desktop')}
              className="inline-flex h-6.5 shrink-0 cursor-pointer items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-foreground/85 transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.10]"
            >
              <Monitor size={12.5} strokeWidth={1.85} aria-hidden="true" />
              <span>返回桌面</span>
              <X size={12} strokeWidth={1.85} className="ml-0.5 opacity-70" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Full-width WebContentsView host slot (or Chrome-style centered matte stage in mobile/tablet device mode) */}
      <div
        ref={canvasSlotRef}
        className={`relative min-h-0 min-w-0 flex-1 overflow-hidden ${
          isDeviceMode
            ? 'bg-[#e9ecef] dark:bg-[#131316]'
            : 'bg-background'
        }`}
      >
        {state && activeTab?.isBlank && <BrowserBlankStartPage playbooks={state.playbooks} />}

        {isDeviceMode && deviceLayout && deviceLayout.width > 0 && deviceLayout.height > 0 && (
          <div
            data-slot="browser-device-frame"
            aria-hidden="true"
            style={{
              left: deviceLayout.x,
              top: deviceLayout.y,
              width: deviceLayout.width,
              height: deviceLayout.height,
            }}
            className="pointer-events-none absolute overflow-hidden rounded-[6px] bg-white ring-1 ring-black/[0.10] shadow-[0_14px_38px_-10px_rgba(15,23,42,0.22),0_4px_12px_-2px_rgba(15,23,42,0.08)] dark:bg-[#1c1c1e] dark:ring-white/[0.14] dark:shadow-[0_18px_46px_-10px_rgba(0,0,0,0.65)]"
          >
            {state &&
              (state.modalPanel || modalOccluded) &&
              state.pagePlaceholderDataUrl && (
                <img
                  src={state.pagePlaceholderDataUrl}
                  alt=""
                  className="h-full w-full object-cover object-top select-none"
                />
              )}
          </div>
        )}

        {state &&
          !activeTab?.isBlank &&
          !isDeviceMode &&
          (state.modalPanel || modalOccluded) &&
          state.pagePlaceholderDataUrl && (
            <img
              src={state.pagePlaceholderDataUrl}
              alt=""
              className="h-full w-full object-cover object-top select-none"
            />
          )}
      </div>

      {state && <BrowserWorkModals state={state} />}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrowserWorkStateSnapshot } from '../../shared/browser-work';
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
  const canvasSlotRef = useRef<HTMLDivElement>(null);

  const activeTab = state?.tabs.find((t) => t.active) ?? state?.tabs[0] ?? null;

  const syncBounds = useCallback(() => {
    const el = canvasSlotRef.current;
    if (!el || !active) return;
    const rect = el.getBoundingClientRect();
    void window.motusSeed.browserWorkSyncPageBounds({
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
    });
  }, [active]);

  useEffect(() => {
    void window.motusSeed.browserWorkGetState().then(setState).catch(() => undefined);
    const unsub = window.motusSeed.subscribe((ev) => {
      if (ev.type === 'browser_work.changed') {
        setState(ev.state);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    void window.motusSeed.browserWorkSetHostVisibility(active);
    if (active) {
      const raf = requestAnimationFrame(() => syncBounds());
      return () => cancelAnimationFrame(raf);
    }
    return undefined;
  }, [active, headerContainer, syncBounds]);

  useEffect(() => {
    void window.motusSeed.browserWorkSetModalOcclusion(modalOccluded);
  }, [modalOccluded]);

  useEffect(() => {
    const el = canvasSlotRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => syncBounds());
    ro.observe(el);
    window.addEventListener('resize', syncBounds);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncBounds);
    };
  }, [syncBounds]);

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

      {/* Full-width WebContentsView host slot (recording steps open in top-header LiquidGlassPopover) */}
      <div ref={canvasSlotRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
        {state && activeTab?.isBlank && <BrowserBlankStartPage playbooks={state.playbooks} />}
        {state &&
          !activeTab?.isBlank &&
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

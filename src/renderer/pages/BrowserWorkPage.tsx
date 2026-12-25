import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { BrowserWorkStateSnapshot } from '../../shared/browser-work';
import { BrowserBlankStartPage } from '../features/browser-work/BrowserBlankStartPage';
import {
  BrowserRecordingSidebar,
  buildRecordingStoryboardSlides,
} from '../features/browser-work/BrowserRecordingSidebar';
import { BrowserTopBar } from '../features/browser-work/BrowserTopBar';
import { BrowserWorkModals } from '../features/browser-work/BrowserWorkModals';
import { PlaybookStepThumbnail } from '../features/browser-work/PlaybookStepThumbnail';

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
  const [lightboxSlideIndex, setLightboxSlideIndex] = useState<number | null>(null);
  const canvasSlotRef = useRef<HTMLDivElement>(null);

  const activeTab = state?.tabs.find((t) => t.active) ?? state?.tabs[0] ?? null;
  const showRecordingSidebar = Boolean(state?.recording?.active && activeTab && !activeTab.isBlank);
  const recordingSlides = useMemo(
    () => (state?.recording?.active ? buildRecordingStoryboardSlides(state.recording, activeTab?.title) : []),
    [state?.recording, activeTab?.title],
  );
  const lightboxSlide =
    lightboxSlideIndex !== null ? (recordingSlides[lightboxSlideIndex] ?? null) : null;
  const effectiveModalOccluded = modalOccluded || Boolean(lightboxSlide);

  useEffect(() => {
    if (!showRecordingSidebar && lightboxSlideIndex !== null) {
      setLightboxSlideIndex(null);
    } else if (lightboxSlideIndex !== null && lightboxSlideIndex >= recordingSlides.length) {
      setLightboxSlideIndex(recordingSlides.length > 0 ? recordingSlides.length - 1 : null);
    }
  }, [showRecordingSidebar, lightboxSlideIndex, recordingSlides.length]);

  useEffect(() => {
    if (!lightboxSlide) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setLightboxSlideIndex(null);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setLightboxSlideIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : prev));
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        setLightboxSlideIndex((prev) =>
          prev !== null && prev < recordingSlides.length - 1 ? prev + 1 : prev,
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxSlide, recordingSlides.length]);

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
    void window.motusSeed.browserWorkSetModalOcclusion(effectiveModalOccluded);
  }, [effectiveModalOccluded]);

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

      {/* Main Split Workspace: Left WebContentsView Canvas + Optional Right PPT Recording Storyboard */}
      <div className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden">
        <div ref={canvasSlotRef} className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-background">
          {state && activeTab?.isBlank && <BrowserBlankStartPage playbooks={state.playbooks} />}
          {state &&
            !activeTab?.isBlank &&
            (state.modalPanel || effectiveModalOccluded) &&
            state.pagePlaceholderDataUrl && (
              <img
                src={state.pagePlaceholderDataUrl}
                alt=""
                className="h-full w-full object-cover object-top select-none"
              />
            )}
        </div>

        {showRecordingSidebar && state && (
          <BrowserRecordingSidebar
            recording={state.recording}
            pageTitle={activeTab?.title}
            onPreviewSlide={(idx) => setLightboxSlideIndex(idx)}
          />
        )}
      </div>

      {/* Step Snapshot Lightbox Modal (renders cleanly above placeholder when WebContentsView is occluded) */}
      {lightboxSlide && lightboxSlideIndex !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`步骤 ${lightboxSlide.indexLabel} 快照预览`}
          className="absolute inset-0 z-40 flex items-center justify-center bg-black/55 p-6 backdrop-blur-xs"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setLightboxSlideIndex(null);
          }}
        >
          <div className="flex w-full max-w-[780px] flex-col overflow-hidden rounded-2xl border border-border/80 bg-card shadow-2xl dark:bg-[#14171d]">
            <div className="flex items-center justify-between gap-3 border-b border-border/65 px-4 py-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="rounded-md bg-foreground/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-foreground">
                  {lightboxSlide.indexLabel} / {String(recordingSlides.length).padStart(2, '0')}
                </span>
                <span className="truncate text-[13px] font-semibold text-foreground">
                  {lightboxSlide.step.intent}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={lightboxSlideIndex <= 0}
                  aria-label="上一步"
                  onClick={() => setLightboxSlideIndex((prev) => (prev !== null && prev > 0 ? prev - 1 : prev))}
                  className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35"
                >
                  <ChevronLeft size={15} />
                </button>
                <button
                  type="button"
                  disabled={lightboxSlideIndex >= recordingSlides.length - 1}
                  aria-label="下一步"
                  onClick={() =>
                    setLightboxSlideIndex((prev) =>
                      prev !== null && prev < recordingSlides.length - 1 ? prev + 1 : prev,
                    )
                  }
                  className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-35"
                >
                  <ChevronRight size={15} />
                </button>
                <button
                  type="button"
                  aria-label="关闭预览"
                  onClick={() => setLightboxSlideIndex(null)}
                  className="ml-1 inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X size={15} />
                </button>
              </div>
            </div>
            <div className="p-4">
              <PlaybookStepThumbnail
                step={lightboxSlide.step}
                snapshot={lightboxSlide.snapshot}
                size="lg"
              />
            </div>
          </div>
        </div>
      )}

      {state && <BrowserWorkModals state={state} />}
    </div>
  );
}

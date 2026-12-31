import type { TFunction } from 'i18next';
import { motion } from 'motion/react';
import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleStop, Expand, Pause, Play, Trash2 } from 'lucide-react';
import { Button, Tooltip } from '@motus-ai/seed-sdk/react';
import type {
  BrowserPlaybookStep,
  BrowserPlaybookStepSnapshot,
  BrowserRecordingState,
} from '../../../shared/browser-work';
import {
  DEFAULT_POPOVER_RADIUS,
  getLiquidGlassFloatingStyle,
  LiquidGlassSection,
  useResolvedGlassAppearance,
} from '../../components/LiquidGlass';
import { useReducedMotion } from '../../hooks/use-reduced-motion';
import { getStepActionLabel, PlaybookStepThumbnail } from './PlaybookStepThumbnail';

export type RecordingStoryboardSlide = {
  id: string;
  indexLabel: string;
  removable: boolean;
  step: BrowserPlaybookStep;
  snapshot?: BrowserPlaybookStepSnapshot;
};

function displayHost(url: string, t: TFunction): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url || t('browserWork.common.currentPage');
  }
}

export function buildRecordingStoryboardSlides(
  recording: BrowserRecordingState,
  pageTitle: string | undefined,
  t: TFunction,
): RecordingStoryboardSlide[] {
  const slides: RecordingStoryboardSlide[] = [];
  const hasInitialNavigate = recording.steps[0]?.action === 'navigate';

  if (recording.startUrl && !hasInitialNavigate) {
    const startLabel = pageTitle?.trim()
      ? pageTitle.trim().replace(/\s*[-–—|].*$/, '').slice(0, 22)
      : displayHost(recording.startUrl, t);
    slides.push({
      id: '__start__',
      indexLabel: '01',
      removable: false,
      step: {
        id: '__start__',
        action: 'navigate',
        url: recording.startUrl,
        intent: t('browserWork.stepActions.openStartIntent', { target: startLabel }),
      },
      snapshot: recording.snapshots['__start__'],
    });
  }

  for (const step of recording.steps) {
    const idx = slides.length + 1;
    slides.push({
      id: step.id,
      indexLabel: String(idx).padStart(2, '0'),
      removable: true,
      step,
      snapshot: recording.snapshots[step.id],
    });
  }
  return slides;
}

export function BrowserRecordingPopoverBody({
  recording,
  pageTitle,
  previewSlideIndex = null,
  onPreviewSlide,
  onActionClose,
  filmstripClassName,
}: {
  recording: BrowserRecordingState;
  pageTitle?: string;
  previewSlideIndex?: number | null;
  onPreviewSlide?: (slideIndex: number | null) => void;
  onActionClose?: () => void;
  filmstripClassName?: string;
}) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement>(null);
  const prevStepCountRef = useRef(0);

  const slides = useMemo(
    () => buildRecordingStoryboardSlides(recording, pageTitle, t),
    [recording, pageTitle, t],
  );

  const previewSlide = previewSlideIndex !== null ? (slides[previewSlideIndex] ?? null) : null;

  // Smoothly auto-scroll filmstrip to the latest captured slide whenever a new step arrives.
  useEffect(() => {
    if (previewSlide) {
      prevStepCountRef.current = recording.steps.length;
      return;
    }
    if (recording.steps.length > prevStepCountRef.current) {
      const el = scrollRef.current;
      if (el) {
        requestAnimationFrame(() => {
          if (typeof el.scrollTo === 'function') {
            el.scrollTo({
              top: el.scrollHeight,
              behavior: reducedMotion ? 'auto' : 'smooth',
            });
          } else {
            el.scrollTop = el.scrollHeight;
          }
        });
      }
    }
    prevStepCountRef.current = recording.steps.length;
  }, [recording.steps.length, reducedMotion, previewSlide]);

  if (previewSlide) {
    return (
      <div className="space-y-2.5 p-3">
        <div className="text-[12.5px] font-medium text-foreground">{previewSlide.step.intent}</div>
        <PlaybookStepThumbnail
          step={previewSlide.step}
          snapshot={previewSlide.snapshot}
          size="lg"
        />
        {(previewSlide.step.action === 'fill' || previewSlide.step.action === 'select') &&
          previewSlide.step.value && (
            <LiquidGlassSection padded={false} className="px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
              {t('browserWork.recording.contentPrefix')}
              <span className="text-foreground/90">{previewSlide.step.value}</span>
            </LiquidGlassSection>
          )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        className={
          filmstripClassName ??
          'max-h-[min(420px,calc(100vh-196px))] space-y-2 overflow-y-auto overscroll-contain p-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'
        }
      >
        {slides.map((slide, idx) => {
          const isLatest = idx === slides.length - 1;
          return (
            <div key={slide.id} data-slot="recording-slide-card">
              <LiquidGlassSection
                padded={false}
                className={`group p-1.5 transition-all ${
                  isLatest && recording.steps.length > 0
                    ? 'ring-1 ring-black/[0.12] dark:ring-white/[0.18]'
                    : 'hover:bg-black/[0.045] dark:hover:bg-white/[0.08]'
                }`}
              >
                {/* Slide Title Row */}
                <div className="mb-1.5 flex items-center gap-1.5 px-0.5">
                  <span className="shrink-0 font-mono text-[10.5px] font-semibold tabular-nums text-muted-foreground">
                    {slide.indexLabel}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-foreground/90">
                    {slide.step.intent}
                  </span>
                  {slide.removable ? (
                    <div className="relative flex shrink-0 items-center justify-end">
                      <span className="rounded bg-black/[0.05] px-1 py-0.5 text-[9.5px] font-medium text-muted-foreground transition-opacity group-hover:opacity-0 dark:bg-white/[0.08]">
                        {getStepActionLabel(slide.step.action, t)}
                      </span>
                      <Tooltip content={t('browserWork.recording.removeStepTooltip')} side="left">
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t('browserWork.recording.removeStepAria', { index: slide.indexLabel })}
                          onClick={(e) => {
                            e.stopPropagation();
                            void window.motusSeed.browserWorkRecordingRemoveStep(slide.step.id);
                          }}
                          className="absolute right-0 size-5 rounded-md text-muted-foreground/75 opacity-0 transition-all group-hover:opacity-100 hover:bg-destructive/12 hover:text-destructive focus:opacity-100"
                        >
                          <Trash2 size={11.5} />
                        </Button>
                      </Tooltip>
                    </div>
                  ) : (
                    <span className="shrink-0 rounded bg-black/[0.05] px-1 py-0.5 text-[9.5px] font-medium text-muted-foreground dark:bg-white/[0.08]">
                      {getStepActionLabel(slide.step.action, t)}
                    </span>
                  )}
                </div>

                {/* Slide 16:10 Snapshot Frame (Click to Zoom) */}
                <button
                  type="button"
                  aria-label={t('browserWork.recording.zoomStepAria', {
                    index: slide.indexLabel,
                    intent: slide.step.intent,
                  })}
                  onClick={() => onPreviewSlide?.(idx)}
                  className="group/thumb relative block w-full cursor-pointer rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <PlaybookStepThumbnail step={slide.step} snapshot={slide.snapshot} size="md" />
                  {slide.snapshot?.data_url && (
                    <span className="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex size-5 items-center justify-center rounded-md bg-black/55 text-white opacity-0 backdrop-blur-xs transition-opacity group-hover/thumb:opacity-100">
                      <Expand size={10.5} />
                    </span>
                  )}
                </button>

                {/* Parameter preview pill for typed inputs */}
                {(slide.step.action === 'fill' || slide.step.action === 'select') && slide.step.value && (
                  <div className="mt-1.5 truncate rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10.5px] text-muted-foreground dark:bg-white/[0.08]">
                    {t('browserWork.recording.contentPrefix')}
                    <span className="text-foreground/85">{slide.step.value}</span>
                  </div>
                )}
              </LiquidGlassSection>
            </div>
          );
        })}

        {recording.steps.length === 0 && (
          <LiquidGlassSection className="text-center text-[11.5px] leading-relaxed text-muted-foreground">
            {t('browserWork.recording.emptyHint')}
          </LiquidGlassSection>
        )}
      </div>

      {/* Unified Liquid Glass Footer Controls */}
      <div className="shrink-0 space-y-2 border-t border-black/[0.06] p-2.5 dark:border-white/[0.08]">
        <div className="grid grid-cols-2 gap-1.5">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void window.motusSeed.browserWorkRecordingSetPaused(!recording.paused)}
            className="h-8 rounded-full border-black/[0.09] bg-black/[0.03] px-2 text-[12px] text-foreground/85 shadow-none hover:bg-black/[0.06] hover:text-foreground dark:border-white/[0.12] dark:bg-white/[0.06] dark:hover:bg-white/[0.10]"
          >
            {recording.paused ? (
              <>
                <Play size={11.5} className="fill-current" />
                <span>{t('browserWork.recording.resume')}</span>
              </>
            ) : (
              <>
                <Pause size={11.5} />
                <span>{t('browserWork.recording.pause')}</span>
              </>
            )}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              onActionClose?.();
              void window.motusSeed.browserWorkRecordingCancel();
            }}
            className="h-8 rounded-full border-black/[0.09] bg-black/[0.03] px-2 text-[12px] text-muted-foreground shadow-none hover:bg-black/[0.06] hover:text-foreground dark:border-white/[0.12] dark:bg-white/[0.06] dark:hover:bg-white/[0.10]"
          >
            {t('browserWork.common.cancel')}
          </Button>
        </div>

        <Button
          variant="default"
          size="sm"
          onClick={() => {
            onActionClose?.();
            void window.motusSeed.browserWorkRecordingStop();
          }}
          className="h-8.5 w-full rounded-full px-3 text-[12px] shadow-none"
        >
          <CircleStop size={13.5} strokeWidth={1.9} aria-hidden="true" />
          <span>{t('browserWork.recording.finishAndSave')}</span>
        </Button>
      </div>
    </div>
  );
}

export function BrowserRecordingSidebar({
  recording,
  pageTitle,
  onPreviewSlide,
}: {
  recording: BrowserRecordingState;
  pageTitle?: string;
  onPreviewSlide?: (slideIndex: number) => void;
}) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const glassAppearance = useResolvedGlassAppearance();
  const floatingGlassPanelStyle = useMemo(
    () => getLiquidGlassFloatingStyle(glassAppearance, 'panel'),
    [glassAppearance],
  );

  const slideCount = useMemo(
    () => buildRecordingStoryboardSlides(recording, pageTitle, t).length,
    [recording, pageTitle, t],
  );

  return (
    <div className="flex h-full w-[268px] shrink-0 p-2.5 pl-1.5 select-none">
      <motion.aside
        data-slot="browser-recording-sidebar"
        aria-label={t('browserWork.recording.sidebarAria')}
        initial={reducedMotion ? false : { opacity: 0, x: 18, scale: 0.98 }}
        animate={{ opacity: 1, x: 0, scale: 1 }}
        transition={
          reducedMotion
            ? { duration: 0 }
            : { type: 'spring', stiffness: 420, damping: 34, mass: 0.85 }
        }
        style={{ ...floatingGlassPanelStyle, borderRadius: DEFAULT_POPOVER_RADIUS }}
        className="flex h-full min-h-0 w-full flex-col overflow-hidden text-foreground"
      >
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-black/[0.06] px-3.5 py-2.5 dark:border-white/[0.08]">
          <div className="flex min-w-0 items-center gap-2">
            <span
              aria-hidden="true"
              className={`size-2 shrink-0 rounded-full ${
                recording.paused
                  ? 'bg-amber-500'
                  : reducedMotion
                    ? 'bg-red-500'
                    : 'animate-pulse bg-red-500'
              }`}
            />
            <span className="truncate text-[12.5px] font-semibold tracking-tight text-foreground">
              {recording.paused
                ? t('browserWork.recording.statusPaused')
                : t('browserWork.recording.statusRecording')}
            </span>
          </div>
          <span className="shrink-0 rounded-full bg-black/[0.055] px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground dark:bg-white/[0.09]">
            {t('browserWork.recording.stepCount', { count: slideCount })}
          </span>
        </div>

        <BrowserRecordingPopoverBody
          recording={recording}
          pageTitle={pageTitle}
          onPreviewSlide={(idx) => {
            if (idx !== null) onPreviewSlide?.(idx);
          }}
          filmstripClassName="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        />
      </motion.aside>
    </div>
  );
}

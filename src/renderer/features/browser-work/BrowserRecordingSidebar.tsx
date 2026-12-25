import { useEffect, useMemo, useRef } from 'react';
import { Expand, Pause, Play, Square, Trash2 } from 'lucide-react';
import type {
  BrowserPlaybookStep,
  BrowserPlaybookStepSnapshot,
  BrowserRecordingState,
} from '../../../shared/browser-work';
import { useReducedMotion } from '../../hooks/use-reduced-motion';
import { getStepActionLabel, PlaybookStepThumbnail } from './PlaybookStepThumbnail';

export type RecordingStoryboardSlide = {
  id: string;
  indexLabel: string;
  removable: boolean;
  step: BrowserPlaybookStep;
  snapshot?: BrowserPlaybookStepSnapshot;
};

function displayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url || '当前网页';
  }
}

export function buildRecordingStoryboardSlides(
  recording: BrowserRecordingState,
  pageTitle?: string,
): RecordingStoryboardSlide[] {
  const slides: RecordingStoryboardSlide[] = [];
  const hasInitialNavigate = recording.steps[0]?.action === 'navigate';

  if (recording.startUrl && !hasInitialNavigate) {
    const startLabel = pageTitle?.trim()
      ? pageTitle.trim().replace(/\s*[-–—|].*$/, '').slice(0, 22)
      : displayHost(recording.startUrl);
    slides.push({
      id: '__start__',
      indexLabel: '01',
      removable: false,
      step: {
        id: '__start__',
        action: 'navigate',
        url: recording.startUrl,
        intent: `打开 ${startLabel}`,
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

export function BrowserRecordingSidebar({
  recording,
  pageTitle,
  onPreviewSlide,
}: {
  recording: BrowserRecordingState;
  pageTitle?: string;
  onPreviewSlide?: (slideIndex: number) => void;
}) {
  const reducedMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement>(null);
  const prevStepCountRef = useRef(0);

  const slides = useMemo(
    () => buildRecordingStoryboardSlides(recording, pageTitle),
    [recording, pageTitle],
  );

  // Smoothly auto-scroll filmstrip to the latest captured slide whenever a new step arrives.
  useEffect(() => {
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
  }, [recording.steps.length, reducedMotion]);

  return (
    <aside
      data-slot="browser-recording-sidebar"
      aria-label="带我做一遍步骤分镜"
      className="flex h-full w-[252px] shrink-0 flex-col border-l border-border/70 bg-muted/20 text-foreground select-none dark:bg-[#111318]"
    >
      {/* Panel Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/65 bg-background/80 px-3 py-2.5 dark:bg-[#14171d]">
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
            {recording.paused ? '录制已暂停' : '正在录制步骤'}
          </span>
        </div>
        <span className="shrink-0 rounded-full bg-black/[0.055] px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground dark:bg-white/[0.09]">
          共 {slides.length} 步
        </span>
      </div>

      {/* PPT-Style Numbered Visual Storyboard Filmstrip */}
      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-2.5 overflow-y-auto overscroll-contain px-2.5 py-2.5"
      >
        {slides.map((slide, idx) => {
          const isLatest = idx === slides.length - 1;
          return (
            <div
              key={slide.id}
              data-slot="recording-slide-card"
              className={`group rounded-xl border bg-card p-1.5 transition-all dark:bg-[#171a21] ${
                isLatest && recording.steps.length > 0
                  ? 'border-foreground/25 shadow-[0_2px_10px_rgba(0,0,0,0.06)] dark:border-white/20'
                  : 'border-border/70 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:border-foreground/20'
              }`}
            >
              {/* Slide Title Row */}
              <div className="mb-1.5 flex items-center gap-1.5 px-0.5">
                <span className="shrink-0 font-mono text-[10.5px] font-semibold tabular-nums text-muted-foreground">
                  {slide.indexLabel}
                </span>
                <span
                  className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-foreground/90"
                  title={slide.step.intent}
                >
                  {slide.step.intent}
                </span>
                {slide.removable ? (
                  <div className="relative flex shrink-0 items-center justify-end">
                    <span className="rounded bg-muted px-1 py-0.5 text-[9.5px] font-medium text-muted-foreground transition-opacity group-hover:opacity-0">
                      {getStepActionLabel(slide.step.action)}
                    </span>
                    <button
                      type="button"
                      title="移除此步骤"
                      aria-label={`移除步骤 ${slide.indexLabel}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void window.motusSeed.browserWorkRecordingRemoveStep(slide.step.id);
                      }}
                      className="absolute right-0 inline-flex size-5 cursor-pointer items-center justify-center rounded-md text-muted-foreground/75 opacity-0 transition-all group-hover:opacity-100 hover:bg-destructive/12 hover:text-destructive focus:opacity-100"
                    >
                      <Trash2 size={11.5} />
                    </button>
                  </div>
                ) : (
                  <span className="shrink-0 rounded bg-muted px-1 py-0.5 text-[9.5px] font-medium text-muted-foreground">
                    {getStepActionLabel(slide.step.action)}
                  </span>
                )}
              </div>

              {/* Slide 16:10 Snapshot Frame (Click to Zoom) */}
              <button
                type="button"
                aria-label={`放大预览步骤 ${slide.indexLabel}：${slide.step.intent}`}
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
                <div className="mt-1.5 truncate rounded-md bg-muted/60 px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  内容：<span className="text-foreground/85">{slide.step.value}</span>
                </div>
              )}
            </div>
          );
        })}

        {recording.steps.length === 0 && (
          <div className="rounded-xl border border-dashed border-border/75 bg-background/55 px-3 py-3 text-center text-[11.5px] leading-relaxed text-muted-foreground">
            像平时一样操作左侧网页，每点击或输入一步都会自动新增一张分镜快照。
          </div>
        )}
      </div>

      {/* Unified Minimal Footer Controls */}
      <div className="shrink-0 space-y-2 border-t border-border/65 bg-background/95 p-2.5 dark:bg-[#14171d]">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => void window.motusSeed.browserWorkRecordingSetPaused(!recording.paused)}
            className="inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border/80 bg-muted/45 px-2 text-[12px] font-medium text-foreground/85 transition-colors hover:bg-muted hover:text-foreground"
          >
            {recording.paused ? (
              <>
                <Play size={11.5} className="fill-current" />
                <span>继续记录</span>
              </>
            ) : (
              <>
                <Pause size={11.5} />
                <span>暂停记录</span>
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => void window.motusSeed.browserWorkRecordingCancel()}
            className="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-border/80 px-2 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            取消
          </button>
        </div>

        <button
          type="button"
          onClick={() => void window.motusSeed.browserWorkRecordingStop()}
          className="inline-flex h-8.5 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-foreground px-3 text-[12px] font-medium text-background transition-opacity hover:opacity-90"
        >
          <Square size={9.5} className="fill-current" />
          <span>结束并生成剧本</span>
        </button>
      </div>
    </aside>
  );
}

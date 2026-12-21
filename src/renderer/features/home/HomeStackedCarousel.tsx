import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock3,
  MessagesSquare,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EffectCards } from 'swiper/modules';
import { Swiper, SwiperSlide } from 'swiper/react';
import type { Swiper as SwiperInstance } from 'swiper/types';
import 'swiper/css';
import 'swiper/css/effect-cards';
import { MarkdownContent } from '@motus-ai/seed-sdk/react';
import type { HomeSignalAction, HomeSignalCard } from '../../../shared/home-contracts';
import { useReducedMotion } from '../../hooks/use-reduced-motion';

const SEVERITY_DOT: Record<HomeSignalCard['severity'], string> = {
  urgent: 'bg-red-500',
  high: 'bg-amber-500',
  normal: 'bg-blue-500',
  info: 'bg-muted-foreground/50',
};

type CardRole = 'front' | 'back' | 'expanded';

function cardSurfaceClass(
  card: HomeSignalCard,
  role: CardRole,
  theme: 'light' | 'dark',
): string {
  if (role === 'back') {
    return theme === 'dark'
      ? 'border-white/[0.13] bg-[#171a22] shadow-[0_10px_24px_-12px_rgba(0,0,0,0.62)]'
      : 'border-black/[0.11] bg-[#f8fafc] shadow-[0_8px_20px_-10px_rgba(15,23,42,0.13),0_1px_2px_rgba(15,23,42,0.05)]';
  }

  const baseShadow =
    role === 'front'
      ? theme === 'dark'
        ? 'shadow-[0_18px_40px_-14px_rgba(0,0,0,0.72),0_0_0_1px_rgba(255,255,255,0.06)]'
        : 'shadow-[0_14px_32px_-14px_rgba(15,23,42,0.16),0_1px_3px_rgba(15,23,42,0.06)]'
      : theme === 'dark'
        ? 'shadow-[0_8px_24px_-14px_rgba(0,0,0,0.55)]'
        : 'shadow-[0_1px_2px_rgba(15,23,42,0.04),0_8px_22px_-12px_rgba(15,23,42,0.08)]';

  if (card.severity === 'urgent') {
    return `${baseShadow} border-red-500/35 ${
      theme === 'dark'
        ? 'bg-[#12141a] bg-[linear-gradient(180deg,rgba(239,68,68,0.09),transparent_65%)]'
        : 'bg-white bg-[linear-gradient(180deg,rgba(239,68,68,0.055),transparent_65%)]'
    }`;
  }
  if (card.severity === 'high') {
    return `${baseShadow} border-amber-500/35 ${
      theme === 'dark'
        ? 'bg-[#12141a] bg-[linear-gradient(180deg,rgba(245,158,11,0.08),transparent_65%)]'
        : 'bg-white bg-[linear-gradient(180deg,rgba(245,158,11,0.055),transparent_65%)]'
    }`;
  }
  return `${baseShadow} border-border/80 ${theme === 'dark' ? 'bg-[#12141a]' : 'bg-white'}`;
}

function SignalCardArticle({
  card,
  role,
  expandedZIndex,
  resolvedTheme,
  isBusy,
  isDetailOpen,
  onToggleCardDetail,
  onSignalAction,
  onSelectBackCard,
}: {
  card: HomeSignalCard;
  role: CardRole;
  expandedZIndex?: number;
  resolvedTheme: 'light' | 'dark';
  isBusy: boolean;
  isDetailOpen: boolean;
  onToggleCardDetail: (cardId: string) => void;
  onSignalAction: (card: HomeSignalCard, action: HomeSignalAction, optionId?: string) => void;
  onSelectBackCard?: () => void;
}) {
  const { t } = useTranslation();
  const isReceipt = card.source_kind === 'workmate' && Boolean(card.receipt_id);
  const isAutomation = card.source_kind === 'automation';
  const isBack = role === 'back';

  return (
    <article
      data-card-id={card.id}
      data-card-role={role}
      onClick={isBack ? onSelectBackCard : undefined}
      style={expandedZIndex !== undefined ? { position: 'relative', zIndex: expandedZIndex } : undefined}
      className={`flex w-full flex-col rounded-[18px] border px-[18px] py-4 transition-[border-color,background-color,box-shadow] duration-200 ${
        role === 'expanded' ? '' : 'h-full min-h-[148px]'
      } ${isBack ? 'cursor-pointer select-none' : ''} ${cardSurfaceClass(card, role, resolvedTheme)}`}
    >
      <div className={isBack ? 'pointer-events-none flex flex-1 flex-col' : 'flex flex-1 flex-col'}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
              <span className={`size-[7px] shrink-0 rounded-full ${SEVERITY_DOT[card.severity]}`} />
              {isReceipt && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] font-medium text-amber-700 dark:text-amber-300">
                  <MessagesSquare size={11} />
                  搭子待确认回执
                </span>
              )}
              {isAutomation && (
                <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/13 px-2 py-0.5 text-[10.5px] font-medium text-blue-600 dark:text-blue-400">
                  <Clock3 size={11} />
                  定时巡检结果
                </span>
              )}
              <span className="font-medium text-foreground/75">{card.source_label}</span>
              {card.certainty === 'verified' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10.5px] font-medium text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck size={11} />
                  {t('home.certainty.verified')}
                </span>
              )}
              {card.owner_name && <span>· {card.owner_name}</span>}
            </div>

            <h2 className="m-0 text-[14.5px] font-semibold leading-snug text-foreground">
              {card.title}
            </h2>

            {card.summary && !isDetailOpen && (
              <p className="m-0 text-[13px] leading-relaxed text-muted-foreground">
                {card.summary}
              </p>
            )}

            {card.detail_markdown && isDetailOpen && (
              <div
                data-no-drag
                className="mt-2 max-w-none rounded-xl bg-muted/35 p-3 text-[13px] leading-relaxed text-foreground select-text [&_.seed-markdown>*:first-child]:mt-0 [&_.seed-markdown>*:last-child]:mb-0"
              >
                <MarkdownContent>{card.detail_markdown}</MarkdownContent>
              </div>
            )}
          </div>

          {card.detail_markdown && (
            <button
              type="button"
              onClick={() => onToggleCardDetail(card.id)}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg px-2 text-[11.5px] text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {isDetailOpen ? (
                <>
                  收起详情
                  <ChevronUp size={13} />
                </>
              ) : (
                <>
                  展开全文
                  <ChevronDown size={13} />
                </>
              )}
            </button>
          )}
        </div>

        {/* Deltas */}
        {card.deltas && card.deltas.length > 0 && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {card.deltas.map((d) => (
              <span
                key={d.key}
                className="inline-flex items-center gap-1 rounded-md bg-muted/65 px-2 py-0.5 font-mono text-[11.5px] text-foreground/85"
              >
                <span>{d.key}:</span>
                <span>{d.previous}</span>
                <ArrowRight size={10} className="opacity-60" />
                <span className="font-semibold">{d.current}</span>
                <span
                  className={
                    d.delta > 0
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-emerald-600 dark:text-emerald-400'
                  }
                >
                  ({d.delta > 0 ? `+${d.delta}` : d.delta})
                </span>
              </span>
            ))}
          </div>
        )}

        {/* Decision Options */}
        {card.options && card.options.length > 0 && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {card.options.map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={isBusy}
                onClick={() =>
                  onSignalAction(
                    card,
                    { id: 'select_option', label: opt.label, kind: 'resolve' },
                    opt.id,
                  )
                }
                className={`rounded-xl border px-3 py-2 text-left transition-colors hover:bg-muted/60 disabled:opacity-50 ${
                  opt.recommended
                    ? 'border-foreground/30 bg-background'
                    : 'border-border/60 bg-background/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-medium text-foreground">{opt.label}</span>
                  {opt.recommended && (
                    <span className="rounded-full bg-foreground px-1.5 py-0.5 text-[10px] font-medium text-background">
                      {t('home.recommended')}
                    </span>
                  )}
                </div>
                {opt.trade_off && (
                  <p className="mt-1 mb-0 text-[11.5px] text-muted-foreground">{opt.trade_off}</p>
                )}
              </button>
            ))}
          </div>
        )}

        {/* Action Row pinned cleanly at card bottom */}
        {card.actions && card.actions.length > 0 && (
          <div className="mt-auto flex flex-wrap items-center gap-2 pt-3">
            {card.actions.map((action) => (
              <button
                key={action.id}
                type="button"
                disabled={isBusy}
                onClick={() => onSignalAction(card, action)}
                className={`inline-flex h-[30px] items-center gap-1.5 rounded-[9px] px-3 text-[12px] font-medium transition-opacity disabled:opacity-50 ${
                  action.primary
                    ? 'bg-foreground text-background hover:opacity-88'
                    : action.kind === 'receipt_reject'
                      ? 'border border-red-500/30 bg-background text-red-600 hover:bg-red-500/8 dark:text-red-400'
                      : 'border border-border/80 bg-background text-foreground hover:bg-muted/70'
                }`}
              >
                {action.kind === 'receipt_accept' && <Check size={12} />}
                {action.kind === 'receipt_defer' && <Clock3 size={12} />}
                {action.kind === 'receipt_reject' && <X size={12} />}
                {action.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

type SwiperWithTouchInternals = SwiperInstance & {
  touchEventsData?: {
    isTouched?: boolean;
    startTranslate?: number;
  };
  slidesGrid?: number[];
};

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function HomeStackedCarousel({
  cards,
  busyCardId,
  expandedCardIds,
  onToggleCardDetail,
  onSignalAction,
  resolvedTheme,
  keyboardNavEnabled,
}: {
  cards: HomeSignalCard[];
  busyCardId: string | null;
  expandedCardIds: Record<string, boolean>;
  onToggleCardDetail: (cardId: string) => void;
  onSignalAction: (card: HomeSignalCard, action: HomeSignalAction, optionId?: string) => void;
  resolvedTheme: 'light' | 'dark';
  keyboardNavEnabled: boolean;
}) {
  const reducedMotion = useReducedMotion();
  const [activeIndex, setActiveIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const flipRectsRef = useRef<Map<string, DOMRect> | null>(null);
  const swiperRef = useRef<SwiperInstance | null>(null);
  const animRafRef = useRef<number | null>(null);
  const animTargetRef = useRef<number | null>(null);

  const n = cards.length;
  const safeIndex = n > 0 ? Math.min(Math.max(activeIndex, 0), n - 1) : 0;
  const atStart = safeIndex <= 0;
  const atEnd = safeIndex >= n - 1;

  const cancelClickArc = useCallback((settleToPending: boolean, preserveTouch = false) => {
    const hadActiveAnim = animRafRef.current !== null || animTargetRef.current !== null;
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    const pending = animTargetRef.current;
    animTargetRef.current = null;
    if (!hadActiveAnim) return;

    const swiper = swiperRef.current as SwiperWithTouchInternals | null;
    if (!preserveTouch && swiper?.touchEventsData) {
      swiper.touchEventsData.isTouched = false;
    }
    if (settleToPending && pending !== null && swiper && !swiper.destroyed) {
      swiper.slideTo(pending, 0, false);
    }
  }, []);

  // Drive Swiper EffectCards along the exact same touch-progress arc as manual dragging
  const goToSlide = useCallback(
    (targetIdx: number) => {
      const clamped = Math.min(Math.max(targetIdx, 0), Math.max(0, n - 1));
      const swiper = swiperRef.current as SwiperWithTouchInternals | null;
      if (!swiper || swiper.destroyed) {
        setActiveIndex(clamped);
        return;
      }

      cancelClickArc(true);

      const fromIdx = swiper.activeIndex;
      if (clamped === fromIdx) {
        setActiveIndex(clamped);
        return;
      }

      const grid = swiper.slidesGrid ?? [];
      const fromTranslate = -(grid[fromIdx] ?? 0);
      const toTranslate = -(grid[clamped] ?? 0);

      // Instant fallback for reduced motion, non-adjacent jump, or zero-width test DOM
      if (
        reducedMotion ||
        Math.abs(clamped - fromIdx) !== 1 ||
        fromTranslate === toTranslate ||
        !swiper.touchEventsData
      ) {
        setActiveIndex(clamped);
        swiper.slideTo(clamped, reducedMotion ? 0 : 380);
        return;
      }

      setActiveIndex(clamped);
      animTargetRef.current = clamped;

      const durationMs = 420;
      const startTime = performance.now();
      swiper.touchEventsData.startTranslate = fromTranslate;
      swiper.touchEventsData.isTouched = true;

      const tick = (now: number) => {
        if (!swiper || swiper.destroyed) {
          animRafRef.current = null;
          animTargetRef.current = null;
          return;
        }
        const rawT = Math.min(1, (now - startTime) / durationMs);
        const eased = easeInOutCubic(rawT);
        const currentTranslate = fromTranslate + (toTranslate - fromTranslate) * eased;

        swiper.setTransition(0);
        swiper.setTranslate(currentTranslate);

        if (rawT < 1) {
          animRafRef.current = window.requestAnimationFrame(tick);
        } else {
          animRafRef.current = null;
          animTargetRef.current = null;
          if (swiper.touchEventsData) {
            swiper.touchEventsData.isTouched = false;
          }
          swiper.slideTo(clamped, 0);
        }
      };

      animRafRef.current = window.requestAnimationFrame(tick);
    },
    [cancelClickArc, n, reducedMotion],
  );

  useEffect(() => () => cancelClickArc(false), [cancelClickArc]);

  useEffect(() => {
    if (n <= 1 && expanded) {
      setExpanded(false);
    }
    if (n > 0 && activeIndex >= n) {
      cancelClickArc(false);
      setActiveIndex(0);
      swiperRef.current?.slideTo(0, 0);
    }
  }, [n, activeIndex, expanded, cancelClickArc]);

  // Keyboard ArrowLeft / ArrowRight uses the same smooth card-arc helper
  useEffect(() => {
    if (!keyboardNavEnabled || expanded || n <= 1) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'ArrowRight' && !atEnd) {
        event.preventDefault();
        goToSlide(safeIndex + 1);
      } else if (event.key === 'ArrowLeft' && !atStart) {
        event.preventDefault();
        goToSlide(safeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [atEnd, atStart, expanded, goToSlide, keyboardNavEnabled, n, safeIndex]);

  const handleToggleExpanded = useCallback(() => {
    cancelClickArc(true);
    const container = stageContainerRef.current;
    if (container && !reducedMotion) {
      const rects = new Map<string, DOMRect>();
      container.querySelectorAll<HTMLElement>('article[data-card-id]').forEach((el) => {
        const id = el.dataset.cardId;
        if (id) {
          rects.set(id, el.getBoundingClientRect());
        }
      });
      flipRectsRef.current = rects;
    } else {
      flipRectsRef.current = null;
    }
    setExpanded((v) => !v);
  }, [cancelClickArc, reducedMotion]);

  // FLIP animation runs in parent useLayoutEffect (after child <Swiper> mountSwiper & before paint)
  useLayoutEffect(() => {
    const firstRects = flipRectsRef.current;
    flipRectsRef.current = null;
    const container = stageContainerRef.current;
    if (!firstRects || !container || reducedMotion) return;

    const articles = Array.from(container.querySelectorAll<HTMLElement>('article[data-card-id]'));
    articles.forEach((el, idx) => {
      if (typeof el.animate !== 'function') return;
      const id = el.dataset.cardId;
      if (!id) return;
      const first = firstRects.get(id);
      if (!first || (first.width === 0 && first.height === 0)) return;

      el.getAnimations?.().forEach((anim) => anim.cancel());
      const last = el.getBoundingClientRect();
      if (last.width === 0 && last.height === 0) return;

      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;

      el.animate(
        [
          { transform: `translate3d(${dx}px, ${dy}px, 0)` },
          { transform: 'translate3d(0px, 0px, 0)' },
        ],
        {
          duration: expanded ? 440 : 400,
          delay: expanded ? Math.min(idx, 5) * 24 : Math.min(idx, 4) * 14,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'backwards',
        },
      );
    });
  }, [expanded, reducedMotion]);

  if (n === 0) return null;

  return (
    <section className="w-full" aria-label="今日待办与信号卡片">
      {/* Toolbar: Expand/Collapse pill + Deck navigation */}
      {n > 1 && (
        <div className="mb-2.5 flex min-h-7 items-center justify-between px-0.5">
          <button
            type="button"
            onClick={handleToggleExpanded}
            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border/80 bg-card px-3 text-[12px] font-medium text-muted-foreground shadow-[0_1px_2px_rgba(15,23,42,0.04)] transition-all hover:border-foreground/25 hover:bg-muted/60 hover:text-foreground active:scale-95"
          >
            {expanded ? '收起' : `展开 ${n}`}
          </button>

          <div
            className={`inline-flex items-center gap-1.5 transition-all duration-200 ${
              expanded ? 'pointer-events-none translate-x-1.5 opacity-0' : 'opacity-100'
            }`}
          >
            <button
              type="button"
              aria-label="上一张"
              disabled={atStart}
              onClick={() => {
                if (!atStart) goToSlide(safeIndex - 1);
              }}
              className="grid size-7 place-items-center rounded-full border border-border/80 bg-card text-muted-foreground transition-all hover:border-foreground/25 hover:bg-muted/60 hover:text-foreground active:scale-90 disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronLeft size={14} />
            </button>
            <span className="min-w-[34px] text-center font-mono text-[11.5px] text-muted-foreground">
              {safeIndex + 1} / {n}
            </span>
            <button
              type="button"
              aria-label="下一张"
              disabled={atEnd}
              onClick={() => {
                if (!atEnd) goToSlide(safeIndex + 1);
              }}
              className="grid size-7 place-items-center rounded-full border border-border/80 bg-card text-muted-foreground transition-all hover:border-foreground/25 hover:bg-muted/60 hover:text-foreground active:scale-90 disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}

      <div ref={stageContainerRef} className="w-full">
        {expanded ? (
          <div className="space-y-3">
            {cards.map((card, idx) => (
              <SignalCardArticle
                key={card.id}
                card={card}
                role="expanded"
                expandedZIndex={Math.max(1, 40 - idx)}
                resolvedTheme={resolvedTheme}
                isBusy={busyCardId === card.id}
                isDetailOpen={Boolean(expandedCardIds[card.id])}
                onToggleCardDetail={onToggleCardDetail}
                onSignalAction={onSignalAction}
              />
            ))}
          </div>
        ) : (
          <div className="px-2">
            <Swiper
              effect="cards"
              modules={[EffectCards]}
              grabCursor={n > 1}
              speed={reducedMotion ? 0 : 380}
              initialSlide={safeIndex}
              noSwiping
              noSwipingSelector="button, a, input, textarea, [data-no-drag]"
              cardsEffect={{
                perSlideOffset: 8,
                perSlideRotate: 1.5,
                rotate: true,
                slideShadows: false,
              }}
              onSwiper={(instance) => {
                swiperRef.current = instance;
              }}
              onTouchStart={() => {
                cancelClickArc(false, true);
              }}
              onSlideChange={(instance) => {
                if (animTargetRef.current === null) {
                  setActiveIndex(instance.activeIndex);
                }
              }}
              className="w-full !overflow-visible"
            >
              {cards.map((card, idx) => (
                <SwiperSlide
                  key={card.id}
                  className="!h-auto !overflow-visible flex rounded-[18px]"
                >
                  {({ isActive }) => (
                    <SignalCardArticle
                      card={card}
                      role={isActive ? 'front' : 'back'}
                      resolvedTheme={resolvedTheme}
                      isBusy={busyCardId === card.id}
                      isDetailOpen={Boolean(expandedCardIds[card.id])}
                      onToggleCardDetail={onToggleCardDetail}
                      onSignalAction={onSignalAction}
                      onSelectBackCard={() => goToSlide(idx)}
                    />
                  )}
                </SwiperSlide>
              ))}
            </Swiper>
          </div>
        )}
      </div>
    </section>
  );
}

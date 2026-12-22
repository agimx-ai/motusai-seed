import { prefersReducedMotion } from '@motus-ai/seed-sdk';
import { cn } from '@motus-ai/seed-sdk/react';
import { ArrowUp, ChevronDown, Forward, List, MessageSquare, ThumbsUp } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSeedI18n } from '../i18n';

export interface ExperienceTocItem {
  id: string;
  label: string;
  depth: number;
  element: HTMLElement;
}

function findScrollContainer(element: HTMLElement | null): HTMLElement | Window {
  let current = element?.parentElement ?? null;
  while (current) {
    const style = window.getComputedStyle(current);
    if (/(auto|scroll|overlay)/.test(style.overflowY)) return current;
    current = current.parentElement;
  }
  return window;
}

function scrollContainerTop(container: HTMLElement | Window): number {
  return container instanceof Window ? 0 : container.getBoundingClientRect().top;
}

function isScrolledToBottom(container: HTMLElement | Window): boolean {
  if (container instanceof Window) {
    return window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 24;
  }
  return container.scrollTop + container.clientHeight >= container.scrollHeight - 24;
}

function getScrollOffset(container: HTMLElement | Window): number {
  return container instanceof Window ? window.scrollY : container.scrollTop;
}

export function useArticleScrollSpy(items: readonly ExperienceTocItem[], anchorElement: HTMLElement | null) {
  const [activeId, setActiveId] = useState<string>(() => items[0]?.id ?? '');
  const [showBackToTop, setShowBackToTop] = useState(false);
  const scrollContainerRef = useRef<HTMLElement | Window>(window);

  useEffect(() => {
    if (!items.length) {
      setActiveId('');
      setShowBackToTop(false);
      return;
    }

    const container = findScrollContainer(anchorElement ?? items[0]?.element ?? null);
    scrollContainerRef.current = container;
    let frame = 0;

    const compute = () => {
      frame = 0;
      const topEdge = scrollContainerTop(container);
      const offset = getScrollOffset(container);
      setShowBackToTop(offset > 240);

      if (offset > 0 && isScrolledToBottom(container)) {
        setActiveId(items[items.length - 1]!.id);
        return;
      }

      const threshold = topEdge + 112;
      let current = items[0]!.id;
      for (const item of items) {
        if (!item.element.isConnected) continue;
        if (item.element.getBoundingClientRect().top <= threshold) {
          current = item.id;
        } else {
          break;
        }
      }
      setActiveId(current);
    };

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(compute);
    };

    compute();
    container.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      container.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [items, anchorElement]);

  const scrollToItem = useCallback((item: ExperienceTocItem) => {
    setActiveId(item.id);
    if (!item.element.isConnected) return;
    item.element.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    });
  }, []);

  const scrollToTop = useCallback(() => {
    const container = scrollContainerRef.current;
    const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
    if (container instanceof Window) {
      window.scrollTo({ top: 0, behavior });
    } else {
      container.scrollTo({ top: 0, behavior });
    }
  }, []);

  return { activeId, showBackToTop, scrollToItem, scrollToTop };
}

function TocOutlineList({
  items,
  activeId,
  minDepth,
  onSelect,
}: {
  items: readonly ExperienceTocItem[];
  activeId: string;
  minDepth: number;
  onSelect: (item: ExperienceTocItem) => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const linkRefs = useRef(new Map<string, HTMLButtonElement>());
  const [indicator, setIndicator] = useState<{ top: number; height: number } | null>(null);

  const measureIndicator = useCallback(() => {
    const list = listRef.current;
    const activeButton = activeId ? linkRefs.current.get(activeId) : undefined;
    if (!list || !activeButton) {
      setIndicator(null);
      return;
    }
    setIndicator({
      top: activeButton.offsetTop,
      height: activeButton.offsetHeight,
    });
  }, [activeId]);

  useLayoutEffect(() => {
    measureIndicator();
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureIndicator);
    observer.observe(list);
    return () => observer.disconnect();
  }, [measureIndicator, items]);

  return (
    <ul
      ref={listRef}
      className="relative m-0 flex list-none flex-col border-l border-border p-0"
    >
      {indicator && (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -left-px w-0.5 rounded-full bg-foreground',
            !prefersReducedMotion() && 'transition-[transform,height] duration-200 ease-out',
          )}
          style={{
            transform: `translateY(${indicator.top}px)`,
            height: `${indicator.height}px`,
          }}
        />
      )}
      {items.map((item) => {
        const level = Math.max(0, Math.min(2, item.depth - minDepth));
        const active = item.id === activeId;
        return (
          <li key={item.id} className="m-0 p-0">
            <button
              ref={(node) => {
                if (node) linkRefs.current.set(item.id, node);
                else linkRefs.current.delete(item.id);
              }}
              type="button"
              aria-current={active ? 'location' : undefined}
              className={cn(
                'block w-full cursor-pointer border-0 bg-transparent py-1.5 pr-2 text-left text-[13px] leading-snug transition-colors focus-visible:outline-none focus-visible:text-foreground',
                level === 0 ? 'pl-3.5' : level === 1 ? 'pl-6' : 'pl-8',
                active
                  ? 'font-medium text-foreground'
                  : 'text-muted-foreground hover:text-foreground',
              )}
              onClick={() => onSelect(item)}
            >
              <span className="line-clamp-2 break-words">{item.label}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export interface ExperienceTocQuickActions {
  liked?: boolean;
  likeCount?: number;
  liking?: boolean;
  onToggleLike?: () => void;
  commentCount?: number;
  onJumpToComments?: () => void;
  shareCount?: number;
  onShare?: () => void;
}

export function ExperienceArticleTocRail({
  items,
  activeId,
  showBackToTop,
  onSelect,
  onScrollToTop,
  actions,
  className,
}: {
  items: readonly ExperienceTocItem[];
  activeId: string;
  showBackToTop: boolean;
  onSelect: (item: ExperienceTocItem) => void;
  onScrollToTop: () => void;
  actions?: ExperienceTocQuickActions;
  className?: string;
}) {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const minDepth = useMemo(() => Math.min(...items.map((item) => item.depth)), [items]);

  if (items.length < 2) return null;

  const hasActions = Boolean(
    actions?.onToggleLike || actions?.onJumpToComments || actions?.onShare || showBackToTop,
  );
  const compact = new Intl.NumberFormat(locale, { notation: 'compact' });

  return (
    <aside className={cn('sticky top-6 hidden self-start min-w-0 min-[1080px]:block', className)}>
      <nav
        aria-label={t('experienceTips.toc.title')}
        className="max-h-[calc(100vh-8rem)] overflow-y-auto pr-1"
      >
        <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <List className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{t('experienceTips.toc.title')}</span>
        </div>
        <TocOutlineList items={items} activeId={activeId} minDepth={minDepth} onSelect={onSelect} />
        {hasActions && (
          <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-border pt-3">
            {actions?.onToggleLike && (
              <button
                type="button"
                aria-pressed={Boolean(actions.liked)}
                aria-disabled={actions.liking || undefined}
                aria-label={
                  actions.likeCount !== undefined
                    ? `${t(actions.liked ? 'experienceTips.liked' : 'experienceTips.like')} ${t('experienceTips.likeCount', { count: actions.likeCount })}`
                    : t('experienceTips.like')
                }
                title={t(actions.liked ? 'experienceTips.liked' : 'experienceTips.like')}
                className={cn(
                  'inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs tabular-nums transition-colors focus-visible:outline-none',
                  actions.liked
                    ? 'border-foreground/20 bg-foreground/8 font-medium text-foreground'
                    : 'border-border bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground',
                )}
                onClick={actions.onToggleLike}
              >
                <ThumbsUp
                  className={cn('size-3.5 shrink-0', actions.liked && 'fill-current')}
                  aria-hidden="true"
                />
                {actions.likeCount !== undefined && <span>{compact.format(actions.likeCount)}</span>}
              </button>
            )}
            {actions?.onJumpToComments && (
              <button
                type="button"
                aria-label={t('experienceTips.comments.title')}
                title={t('experienceTips.comments.title')}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-transparent px-2.5 text-xs tabular-nums text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none"
                onClick={actions.onJumpToComments}
              >
                <MessageSquare className="size-3.5 shrink-0" aria-hidden="true" />
                {actions.commentCount !== undefined && <span>{compact.format(actions.commentCount)}</span>}
              </button>
            )}
            {actions?.onShare && (
              <button
                type="button"
                aria-label={
                  actions.shareCount === undefined
                    ? t('experienceTips.share')
                    : t('experienceTips.shareWithCount', { count: actions.shareCount })
                }
                title={t('experienceTips.share')}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-transparent px-2.5 text-xs tabular-nums text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none"
                onClick={actions.onShare}
              >
                <Forward className="size-3.5 shrink-0" aria-hidden="true" />
                {actions.shareCount !== undefined && <span>{compact.format(actions.shareCount)}</span>}
              </button>
            )}
            {showBackToTop && (
              <button
                type="button"
                aria-label={t('experienceTips.toc.scrollToTop')}
                title={t('experienceTips.toc.scrollToTop')}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full border border-border bg-transparent text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none"
                onClick={onScrollToTop}
              >
                <ArrowUp className="size-3.5 shrink-0" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </nav>
    </aside>
  );
}

export function ExperienceArticleTocInline({
  items,
  activeId,
  onSelect,
}: {
  items: readonly ExperienceTocItem[];
  activeId: string;
  onSelect: (item: ExperienceTocItem) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const minDepth = useMemo(() => Math.min(...items.map((item) => item.depth)), [items]);
  const activeLabel = items.find((item) => item.id === activeId)?.label;

  if (items.length < 2) return null;

  return (
    <nav
      aria-label={t('experienceTips.toc.title')}
      className="mb-5 rounded-xl border border-border bg-card/60 min-[1080px]:hidden"
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center gap-2 border-0 bg-transparent px-3.5 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none"
        onClick={() => setOpen((value) => !value)}
      >
        <List className="size-3.5 shrink-0" aria-hidden="true" />
        <span className="shrink-0 font-medium text-foreground">{t('experienceTips.toc.title')}</span>
        {activeLabel && !open && (
          <span className="min-w-0 flex-1 truncate text-muted-foreground">· {activeLabel}</span>
        )}
        <span className={cn('ml-auto shrink-0 text-[11px] tabular-nums text-muted-foreground', activeLabel && !open && 'ml-1')}>
          {t('experienceTips.toc.sections', { count: items.length })}
        </span>
        <ChevronDown className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>
      {open && (
        <div className="border-t border-border px-3.5 py-2.5">
          <TocOutlineList
            items={items}
            activeId={activeId}
            minDepth={minDepth}
            onSelect={(item) => {
              onSelect(item);
              setOpen(false);
            }}
          />
        </div>
      )}
    </nav>
  );
}

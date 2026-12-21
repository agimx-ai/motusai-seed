import { ArrowDown } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from '@motus-ai/seed-sdk/react';

const NEAR_BOTTOM_THRESHOLD = 32;
const OVERFLOW_THRESHOLD = 8;

type ConversationContextValue = {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  contentRef: React.RefObject<HTMLDivElement | null>;
  setFooterNode: (node: HTMLDivElement | null) => void;
  footerHeight: number;
  isAtBottom: boolean;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
};

const ConversationContext = createContext<ConversationContextValue | null>(null);

export function useConversationFooterHeight(): number {
  return useContext(ConversationContext)?.footerHeight ?? 0;
}

export function Conversation({
  children,
  className = '',
  stickKey,
  resetKey,
}: {
  children: ReactNode;
  className?: string;
  stickKey?: string | number;
  resetKey?: string | number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const [footerNode, setFooterNode] = useState<HTMLDivElement | null>(null);
  const [footerHeight, setFooterHeight] = useState(0);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const stickyRef = useRef(true);
  const smoothTargetRef = useRef(false);
  const smoothTimerRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);

  const clearSmoothTimer = useCallback(() => {
    if (smoothTimerRef.current !== null) {
      window.clearTimeout(smoothTimerRef.current);
      smoothTimerRef.current = null;
    }
  }, []);

  const syncIndicator = useCallback((el: HTMLDivElement) => {
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isOverflowing = el.scrollHeight > el.clientHeight + OVERFLOW_THRESHOLD;
    if (!isOverflowing) {
      stickyRef.current = true;
      smoothTargetRef.current = false;
      setIsAtBottom(true);
      return;
    }
    setIsAtBottom(stickyRef.current || smoothTargetRef.current || distance <= NEAR_BOTTOM_THRESHOLD);
  }, []);

  const snapToBottom = useCallback((el: HTMLDivElement) => {
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
    setIsAtBottom(true);
  }, []);

  const followBottomIfPinned = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (stickyRef.current) {
      if (smoothTargetRef.current && typeof el.scrollTo === 'function') {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        setIsAtBottom(true);
      } else {
        snapToBottom(el);
      }
    } else {
      syncIndicator(el);
    }
  }, [snapToBottom, syncIndicator]);

  const scrollToBottom = useCallback(
    (behavior: ScrollBehavior = 'smooth') => {
      const el = scrollRef.current;
      if (!el) return;
      clearSmoothTimer();
      stickyRef.current = true;
      setIsAtBottom(true);
      if (behavior === 'smooth' && typeof el.scrollTo === 'function') {
        smoothTargetRef.current = true;
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
        smoothTimerRef.current = window.setTimeout(() => {
          smoothTargetRef.current = false;
          smoothTimerRef.current = null;
          if (stickyRef.current && scrollRef.current) {
            snapToBottom(scrollRef.current);
          }
        }, 650);
      } else {
        smoothTargetRef.current = false;
        snapToBottom(el);
      }
    },
    [clearSmoothTimer, snapToBottom],
  );

  // Re-pin and jump to bottom when switching rooms/sessions or sending a message
  useLayoutEffect(() => {
    clearSmoothTimer();
    stickyRef.current = true;
    smoothTargetRef.current = false;
    setIsAtBottom(true);
    const el = scrollRef.current;
    if (el) {
      snapToBottom(el);
    }
  }, [clearSmoothTimer, resetKey, snapToBottom]);

  // Follow new messages, streaming chunks, and status updates while pinned
  useLayoutEffect(() => {
    followBottomIfPinned();
  }, [followBottomIfPinned, stickKey]);

  // Track floating footer height so content paddingBottom and scroll button never collide with it
  useLayoutEffect(() => {
    if (!footerNode) {
      setFooterHeight(0);
      return;
    }
    const measure = () => {
      const next = Math.ceil(footerNode.getBoundingClientRect().height || footerNode.offsetHeight || 0);
      setFooterHeight((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(footerNode);
    return () => ro.disconnect();
  }, [footerNode]);

  // Follow async height growth (images, Markdown tables, receipts) & viewport/composer resize
  useEffect(() => {
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      followBottomIfPinned();
    });
    ro.observe(scrollEl);
    if (contentEl) {
      ro.observe(contentEl);
    }
    return () => ro.disconnect();
  }, [followBottomIfPinned]);

  // Yield control immediately on upward wheel/scroll; re-pin when user reaches bottom
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const onWheel = (event: WheelEvent) => {
      if (event.deltaY < 0) {
        const isOverflowing = el.scrollHeight > el.clientHeight + OVERFLOW_THRESHOLD;
        if (!isOverflowing) return;
        stickyRef.current = false;
        smoothTargetRef.current = false;
        clearSmoothTimer();
        const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
        if (distance > NEAR_BOTTOM_THRESHOLD) {
          setIsAtBottom(false);
        }
      }
    };

    const onScroll = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      const isOverflowing = el.scrollHeight > el.clientHeight + OVERFLOW_THRESHOLD;

      if (!isOverflowing) {
        stickyRef.current = true;
        smoothTargetRef.current = false;
        clearSmoothTimer();
        lastScrollTopRef.current = el.scrollTop;
        setIsAtBottom(true);
        return;
      }

      const scrolledUp = el.scrollTop < lastScrollTopRef.current - 1;
      if (scrolledUp && distance > 4) {
        stickyRef.current = false;
        smoothTargetRef.current = false;
        clearSmoothTimer();
      } else if (distance <= NEAR_BOTTOM_THRESHOLD) {
        stickyRef.current = true;
        smoothTargetRef.current = false;
        clearSmoothTimer();
      }

      lastScrollTopRef.current = el.scrollTop;
      setIsAtBottom(
        stickyRef.current || smoothTargetRef.current || distance <= NEAR_BOTTOM_THRESHOLD,
      );
    };

    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', onScroll);
    };
  }, [clearSmoothTimer]);

  useEffect(() => () => clearSmoothTimer(), [clearSmoothTimer]);

  return (
    <ConversationContext.Provider
      value={{ scrollRef, contentRef, setFooterNode, footerHeight, isAtBottom, scrollToBottom }}
    >
      <div className={`relative flex min-h-0 flex-1 flex-col overflow-hidden ${className}`}>
        {children}
      </div>
    </ConversationContext.Provider>
  );
}

export function ConversationContent({
  children,
  className = '',
  contentClassName = '',
}: {
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}) {
  const ctx = useContext(ConversationContext);
  const extraBottomPadding = ctx && ctx.footerHeight > 0 ? ctx.footerHeight + 12 : undefined;
  return (
    <div
      ref={ctx?.scrollRef}
      className={cn('flex min-h-0 flex-1 select-text flex-col overflow-y-auto px-3 py-3', className)}
    >
      <div
        ref={ctx?.contentRef}
        className={cn('flex min-h-full w-full shrink-0 flex-col gap-3', contentClassName)}
        style={extraBottomPadding ? { paddingBottom: extraBottomPadding } : undefined}
      >
        {children}
      </div>
    </div>
  );
}

export function ConversationFooter({
  children,
  className = '',
  innerClassName = '',
  fadeColor = 'var(--background)',
  cornerMaskTop = 18,
}: {
  children: ReactNode;
  className?: string;
  innerClassName?: string;
  fadeColor?: string;
  /** Offset (px from top of footer) where the solid lower mask begins — leaves top rounded corners open. */
  cornerMaskTop?: number;
}) {
  const ctx = useContext(ConversationContext);
  return (
    <div
      ref={ctx?.setFooterNode}
      data-slot="conversation-footer"
      className={cn('pointer-events-none absolute inset-x-0 bottom-0 z-20', className)}
    >
      {/* Keep top rounded corners unmasked so scrolling text passes naturally behind the corner radius, then mask cleanly below */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0"
        style={{
          top: `${cornerMaskTop}px`,
          background: `linear-gradient(to bottom, transparent 0px, ${fadeColor} 12px, ${fadeColor} 100%)`,
        }}
      />
      <div className={cn('pointer-events-auto relative', innerClassName)}>{children}</div>
    </div>
  );
}

export function ConversationEmptyState({
  icon,
  title,
  description,
  children,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="my-auto flex flex-col items-center justify-center gap-2 px-3 py-6 text-center">
      {icon ? (
        <div className="grid h-9 w-9 place-items-center rounded-xl border border-black/[0.06] bg-black/[0.03] text-muted-foreground dark:border-white/[0.08] dark:bg-white/[0.05]">
          {icon}
        </div>
      ) : null}
      <div className="text-[13px] font-medium text-foreground">{title}</div>
      {description ? <p className="m-0 max-w-[250px] text-[12px] leading-relaxed text-muted-foreground/85">{description}</p> : null}
      {children ? <div className="mt-2 w-full">{children}</div> : null}
    </div>
  );
}

export function ConversationScrollButton({
  label = 'Scroll to bottom',
  className,
  bottomOffset = 0,
}: {
  label?: string;
  className?: string;
  bottomOffset?: number;
}) {
  const ctx = useContext(ConversationContext);
  if (!ctx || ctx.isAtBottom) return null;
  const computedBottom = ctx.footerHeight > 0 ? ctx.footerHeight + 10 + bottomOffset : undefined;
  return (
    <button
      type="button"
      onClick={() => ctx.scrollToBottom('smooth')}
      aria-label={label}
      style={computedBottom !== undefined ? { bottom: `${computedBottom}px` } : undefined}
      className={cn(
        'absolute bottom-3 left-1/2 z-30 grid h-7 w-7 -translate-x-1/2 place-items-center rounded-full border border-border bg-card text-foreground shadow-md transition-opacity hover:bg-muted',
        className,
      )}
    >
      <ArrowDown size={13} />
    </button>
  );
}

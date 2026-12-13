import { ArrowDown } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cn } from '@motus-ai/seed-sdk/react';

type ConversationContextValue = {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  isAtBottom: boolean;
  scrollToBottom: (behavior?: ScrollBehavior) => void;
};

const ConversationContext = createContext<ConversationContextValue | null>(null);

export function Conversation({
  children,
  className = '',
  stickKey,
}: {
  children: ReactNode;
  className?: string;
  stickKey?: string | number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [isAtBottom, setIsAtBottom] = useState(true);
  const stickyRef = useRef(true);

  const checkAtBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 48;
    stickyRef.current = nearBottom;
    setIsAtBottom(nearBottom);
  }, []);

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'smooth') => {
    const el = scrollRef.current;
    if (!el) return;
    stickyRef.current = true;
    setIsAtBottom(true);
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onScroll = () => checkAtBottom();
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [checkAtBottom]);

  useEffect(() => {
    if (stickyRef.current && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [stickKey]);

  return (
    <ConversationContext.Provider value={{ scrollRef, isAtBottom, scrollToBottom }}>
      <div className={`relative flex min-h-0 flex-1 flex-col overflow-hidden ${className}`}>
        {children}
      </div>
    </ConversationContext.Provider>
  );
}

export function ConversationContent({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const ctx = useContext(ConversationContext);
  return (
    <div
      ref={ctx?.scrollRef}
      className={cn('flex min-h-0 flex-1 select-text flex-col gap-3 overflow-y-auto px-3 py-3', className)}
    >
      {children}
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
}: {
  label?: string;
  className?: string;
}) {
  const ctx = useContext(ConversationContext);
  if (!ctx || ctx.isAtBottom) return null;
  return (
    <button
      type="button"
      onClick={() => ctx.scrollToBottom('smooth')}
      aria-label={label}
      className={cn(
        'absolute bottom-3 left-1/2 z-10 grid h-7 w-7 -translate-x-1/2 place-items-center rounded-full border border-border bg-card text-foreground shadow-md transition-opacity hover:bg-muted',
        className,
      )}
    >
      <ArrowDown size={13} />
    </button>
  );
}

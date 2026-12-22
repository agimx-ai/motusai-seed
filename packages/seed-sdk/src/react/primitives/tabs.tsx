import * as RadixTabs from '@radix-ui/react-tabs';
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { cn } from './utils';

export type TabsListSize = 'default' | 'sm' | 'xs';
export type TabsListVariant = 'segmented' | 'ghost';

type TabsListContextValue = {
  size: TabsListSize;
  variant: TabsListVariant;
  hasIndicator: boolean;
};

const TabsListContext = createContext<TabsListContextValue>({
  size: 'default',
  variant: 'segmented',
  hasIndicator: false,
});

export function Tabs({ className, ...rest }: ComponentProps<typeof RadixTabs.Root>) {
  return <RadixTabs.Root data-slot="tabs" className={cn('flex flex-col gap-3', className)} {...rest} />;
}

export function TabsList({
  className,
  size = 'default',
  variant = 'segmented',
  ref,
  children,
  ...rest
}: ComponentProps<typeof RadixTabs.List> & { size?: TabsListSize; variant?: TabsListVariant }) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const [indicator, setIndicator] = useState({ left: 0, width: 0, active: false });
  const [animateReady, setAnimateReady] = useState(false);

  const mergedRef = useCallback(
    (node: HTMLDivElement | null) => {
      listRef.current = node;
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );

  useLayoutEffect(() => {
    const listEl = listRef.current;
    if (!listEl) return;

    let observedTrigger: HTMLElement | null = null;
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measure()) : null;

    const measure = () => {
      const activeEl = listEl.querySelector<HTMLElement>(
        '[data-slot="tabs-trigger"][data-state="active"]',
      );
      if (resizeObserver && activeEl !== observedTrigger) {
        if (observedTrigger) resizeObserver.unobserve(observedTrigger);
        observedTrigger = activeEl;
        if (observedTrigger) resizeObserver.observe(observedTrigger);
      }
      if (!activeEl) {
        setIndicator((prev) => (prev.active ? { left: 0, width: 0, active: false } : prev));
        return;
      }
      const nextLeft = activeEl.offsetLeft;
      const nextWidth = activeEl.offsetWidth;
      if (nextWidth <= 0) {
        setIndicator((prev) => (prev.active ? { left: 0, width: 0, active: false } : prev));
        return;
      }
      setIndicator((prev) =>
        prev.active && prev.left === nextLeft && prev.width === nextWidth
          ? prev
          : { left: nextLeft, width: nextWidth, active: true },
      );
    };

    measure();
    const rafId =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => setAnimateReady(true))
        : undefined;

    const mutationObserver = new MutationObserver(measure);
    mutationObserver.observe(listEl, {
      attributes: true,
      attributeFilter: ['data-state'],
      childList: true,
      subtree: true,
    });
    resizeObserver?.observe(listEl);

    return () => {
      if (rafId !== undefined && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      mutationObserver.disconnect();
      resizeObserver?.disconnect();
    };
  }, []);

  const sizeClass =
    variant === 'ghost'
      ? size === 'xs'
        ? 'h-7'
        : size === 'sm'
          ? 'h-8'
          : 'h-9'
      : size === 'xs'
        ? 'h-7 rounded-[8px] p-0.5'
        : size === 'sm'
          ? 'h-8 rounded-[9px] p-0.5'
          : 'h-9 rounded-[10px] p-[3px]';

  const variantClass =
    variant === 'ghost'
      ? 'bg-transparent p-0'
      : 'bg-muted/80 ring-1 ring-inset ring-black/[0.04] dark:bg-white/[0.07] dark:ring-white/[0.06]';

  const indicatorRadius = size === 'default' ? 'rounded-[7px]' : 'rounded-[6px]';
  const indicatorInset =
    variant === 'ghost' ? 'inset-y-0' : size === 'default' ? 'inset-y-[3px]' : 'inset-y-0.5';
  const indicatorSurface =
    variant === 'ghost'
      ? 'bg-foreground/[0.06] dark:bg-white/[0.09]'
      : 'bg-background shadow-[0_1px_2px_rgba(15,23,42,0.08),0_0_0_0.5px_rgba(15,23,42,0.04)] dark:bg-card dark:shadow-[0_1px_2px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.06)]';

  return (
    <TabsListContext.Provider value={{ size, variant, hasIndicator: indicator.active }}>
      <RadixTabs.List
        ref={mergedRef}
        data-slot="tabs-list"
        data-variant={variant}
        className={cn(
          'relative inline-flex w-fit items-center gap-0.5 text-muted-foreground',
          variantClass,
          sizeClass,
          className,
        )}
        {...rest}
      >
        {indicator.active && (
          <span
            aria-hidden="true"
            data-slot="tabs-indicator"
            style={{
              width: indicator.width,
              transform: `translate3d(${indicator.left}px, 0, 0)`,
            }}
            className={cn(
              'pointer-events-none absolute left-0',
              indicatorInset,
              indicatorRadius,
              indicatorSurface,
              animateReady
                ? 'transition-[transform,width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] seed-sdk-reduced-motion:transition-none'
                : 'transition-none',
            )}
          />
        )}
        {children}
      </RadixTabs.List>
    </TabsListContext.Provider>
  );
}

export function TabsTrigger({
  className,
  size,
  ...rest
}: ComponentProps<typeof RadixTabs.Trigger> & { size?: TabsListSize }) {
  const { size: inheritedSize, variant, hasIndicator } = useContext(TabsListContext);
  const resolvedSize = size ?? inheritedSize;
  const sizeClass =
    resolvedSize === 'xs'
      ? 'rounded-[6px] px-2 text-xs leading-4'
      : resolvedSize === 'sm'
        ? 'rounded-[6px] px-2.5 text-xs leading-4'
        : 'rounded-[7px] px-3 text-[13px] leading-5';
  const fallbackActiveClass = !hasIndicator
    ? variant === 'ghost'
      ? 'data-[state=active]:bg-foreground/[0.06] dark:data-[state=active]:bg-white/[0.09]'
      : 'data-[state=active]:bg-background data-[state=active]:shadow-xs dark:data-[state=active]:bg-card'
    : undefined;

  return (
    <RadixTabs.Trigger
      data-slot="tabs-trigger"
      className={cn(
        'relative z-10 inline-flex h-full cursor-pointer items-center justify-center gap-1.5 font-medium whitespace-nowrap transition-colors outline-none',
        sizeClass,
        'hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/20',
        'disabled:pointer-events-none disabled:opacity-50',
        'data-[state=active]:text-foreground',
        fallbackActiveClass,
        className,
      )}
      {...rest}
    />
  );
}

export function TabsContent({ className, ...rest }: ComponentProps<typeof RadixTabs.Content>) {
  return <RadixTabs.Content data-slot="tabs-content" className={cn('outline-none', className)} {...rest} />;
}

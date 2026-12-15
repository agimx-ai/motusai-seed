import * as RadixPopover from '@radix-ui/react-popover';
import {
  createContext,
  forwardRef,
  Fragment,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ComponentPropsWithoutRef,
  type ReactNode,
  type Ref,
  type RefObject,
} from 'react';
import { usePluginStyleScope } from '../style-scope';
import { cn } from './utils';

type DropdownMenuContextValue = {
  close: () => void;
  triggerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
};

const DropdownMenuContext = createContext<DropdownMenuContextValue | null>(null);

function mergeRefs<T>(...refs: Array<Ref<T> | undefined>) {
  return (node: T | null) => {
    for (const ref of refs) {
      if (!ref) continue;
      if (typeof ref === 'function') {
        ref(node);
      } else {
        (ref as { current: T | null }).current = node;
      }
    }
  };
}

export type DropdownMenuItemOption = {
  key?: string;
  label: ReactNode;
  icon?: ReactNode;
  shortcut?: string;
  destructive?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  onSelect?: () => void;
};

export function DropdownMenuRoot({
  open,
  defaultOpen,
  onOpenChange,
  children,
}: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(Boolean(defaultOpen));
  const isControlled = open !== undefined;
  const resolvedOpen = isControlled ? open : uncontrolledOpen;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const triggerRef = useRef<HTMLElement | null>(null);
  const contentRef = useRef<HTMLElement | null>(null);

  const setOpen = (next: boolean) => {
    if (!isControlled) setUncontrolledOpen(next);
    onOpenChangeRef.current?.(next);
  };

  const close = () => setOpen(false);

  useEffect(() => {
    if (!resolvedOpen) return;
    const closeMenu = () => {
      if (!isControlled) setUncontrolledOpen(false);
      onOpenChangeRef.current?.(false);
    };
    const handleDocumentPointerDown = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (contentRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      closeMenu();
    };
    document.addEventListener('pointerdown', handleDocumentPointerDown, true);
    window.addEventListener('blur', closeMenu);
    return () => {
      document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
      window.removeEventListener('blur', closeMenu);
    };
  }, [resolvedOpen, isControlled]);

  return (
    <DropdownMenuContext.Provider value={{ close, triggerRef, contentRef }}>
      <RadixPopover.Root open={resolvedOpen} onOpenChange={setOpen}>
        {children}
      </RadixPopover.Root>
    </DropdownMenuContext.Provider>
  );
}

export const DropdownMenuTrigger = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<typeof RadixPopover.Trigger>
>(function DropdownMenuTrigger(props, forwardedRef) {
  const menuCtx = useContext(DropdownMenuContext);
  return (
    <RadixPopover.Trigger
      {...props}
      ref={mergeRefs(forwardedRef, menuCtx?.triggerRef as Ref<HTMLButtonElement> | undefined)}
    />
  );
});

export const DropdownMenuContent = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<typeof RadixPopover.Content>
>(function DropdownMenuContent(
  { className, align = 'end', side = 'bottom', sideOffset = 6, ...props },
  forwardedRef,
) {
  const scope = usePluginStyleScope();
  const menuCtx = useContext(DropdownMenuContext);
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        role="menu"
        data-slot="dropdown-menu-content"
        data-plugin-view-portal={scope}
        align={align}
        side={side}
        sideOffset={sideOffset}
        className={cn(
          'z-50 min-w-[168px] rounded-[14px] p-1.5 text-popover-foreground outline-none',
          'backdrop-blur-[24px] backdrop-saturate-[1.85] dark:backdrop-saturate-[1.75]',
          'bg-[linear-gradient(180deg,rgba(255,255,255,0.88)_0%,rgba(250,252,255,0.80)_52%,rgba(255,255,255,0.86)_100%)]',
          'dark:bg-[linear-gradient(180deg,rgba(36,38,44,0.88)_0%,rgba(26,28,34,0.80)_55%,rgba(32,34,40,0.86)_100%)]',
          'shadow-[inset_0_1px_0_rgba(255,255,255,0.94),inset_0_0_0_1px_rgba(255,255,255,0.52),0_0_0_0.5px_rgba(15,23,42,0.11),0_14px_34px_-8px_rgba(15,23,42,0.16),0_4px_12px_-2px_rgba(15,23,42,0.06)]',
          'dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.16),inset_0_0_0_1px_rgba(255,255,255,0.07),0_0_0_0.5px_rgba(255,255,255,0.18),0_18px_42px_-8px_rgba(0,0,0,0.52),0_4px_14px_-2px_rgba(0,0,0,0.30)]',
          className,
        )}
        {...props}
        ref={mergeRefs(forwardedRef, menuCtx?.contentRef as Ref<HTMLDivElement> | undefined)}
      />
    </RadixPopover.Portal>
  );
});

export function DropdownMenuLabel({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dropdown-menu-label"
      className={cn('px-2.5 py-1 text-[11px] font-medium text-muted-foreground', className)}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      role="separator"
      className={cn('mx-1.5 my-1 h-px bg-black/[0.08] dark:bg-white/[0.10]', className)}
      {...props}
    />
  );
}

export function DropdownMenuItem({
  icon,
  shortcut,
  destructive = false,
  disabled = false,
  keepOpen = false,
  onSelect,
  onClick,
  className,
  children,
  ...rest
}: Omit<ComponentProps<'button'>, 'onSelect'> & {
  icon?: ReactNode;
  shortcut?: string;
  destructive?: boolean;
  keepOpen?: boolean;
  onSelect?: () => void;
}) {
  const menuCtx = useContext(DropdownMenuContext);

  return (
    <button
      type="button"
      role="menuitem"
      data-slot="dropdown-menu-item"
      disabled={disabled}
      onClick={(e) => {
        onClick?.(e);
        if (disabled) return;
        onSelect?.();
        if (!keepOpen) {
          menuCtx?.close();
        }
      }}
      className={cn(
        'flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-[13px] leading-5 transition-colors outline-none select-none',
        'disabled:pointer-events-none disabled:opacity-50',
        destructive
          ? 'text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10'
          : 'text-popover-foreground hover:bg-black/[0.055] focus-visible:bg-black/[0.055] dark:hover:bg-white/[0.10] dark:focus-visible:bg-white/[0.10]',
        className,
      )}
      {...rest}
    >
      {icon && <span className="inline-flex size-3.5 shrink-0 items-center justify-center">{icon}</span>}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {shortcut && <span className="ml-auto text-[11px] tabular-nums text-muted-foreground">{shortcut}</span>}
    </button>
  );
}

export type DropdownMenuProps = {
  trigger?: ReactNode;
  items?: DropdownMenuItemOption[];
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  className?: string;
  children?: ReactNode;
};

/**
 * DropdownMenu supporting both declarative `trigger` + `items` props and composable children.
 */
export function DropdownMenu({
  trigger,
  items,
  align = 'end',
  side = 'bottom',
  open,
  onOpenChange,
  className,
  children,
}: DropdownMenuProps) {
  if (items !== undefined && trigger !== undefined) {
    return (
      <DropdownMenuRoot open={open} onOpenChange={onOpenChange}>
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
        <DropdownMenuContent align={align} side={side} className={className}>
          {items.map((item, idx) => (
            <Fragment key={item.key ?? String(idx)}>
              {item.separatorBefore && idx > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem
                icon={item.icon}
                shortcut={item.shortcut}
                destructive={item.destructive}
                disabled={item.disabled}
                onSelect={item.onSelect}
              >
                {item.label}
              </DropdownMenuItem>
            </Fragment>
          ))}
        </DropdownMenuContent>
      </DropdownMenuRoot>
    );
  }

  return (
    <DropdownMenuRoot open={open} onOpenChange={onOpenChange}>
      {children}
    </DropdownMenuRoot>
  );
}

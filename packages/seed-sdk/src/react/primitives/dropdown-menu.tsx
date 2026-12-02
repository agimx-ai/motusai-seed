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
          'z-50 min-w-[168px] rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg outline-none',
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
  return <div role="separator" className={cn('-mx-1 my-1 h-px bg-border', className)} {...props} />;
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
        'flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] leading-5 transition-colors outline-none select-none',
        'disabled:pointer-events-none disabled:opacity-50',
        destructive
          ? 'text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10'
          : 'text-popover-foreground hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground',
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

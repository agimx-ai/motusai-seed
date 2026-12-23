import * as RadixSelect from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import type { ComponentProps } from 'react';
import { usePluginStyleScope } from '../style-scope';
import { cn } from './utils';

export const Select = RadixSelect.Root;
export const SelectGroup = RadixSelect.Group;
export const SelectValue = RadixSelect.Value;

export function SelectTrigger({
  className,
  size = 'default',
  children,
  ...rest
}: ComponentProps<typeof RadixSelect.Trigger> & { size?: 'default' | 'sm' | 'xs' }) {
  const sizeClass =
    size === 'xs'
      ? 'h-7 px-2 text-xs leading-4'
      : size === 'sm'
        ? 'h-8 px-2.5 text-xs leading-4'
        : 'h-9 px-3 text-[13px] leading-5';
  return (
    <RadixSelect.Trigger
      data-slot="select-trigger"
      className={cn(
        'inline-flex w-fit max-w-full cursor-pointer items-center justify-between gap-2 whitespace-nowrap rounded-md border border-input bg-background text-left text-foreground shadow-xs transition-[color,background-color,border-color,box-shadow] outline-none',
        'hover:bg-accent/50 focus-visible:border-foreground/30 disabled:cursor-not-allowed disabled:opacity-50',
        'data-[placeholder]:text-muted-foreground dark:bg-input/25',
        sizeClass,
        className,
      )}
      {...rest}
    >
      <span className="min-w-0 truncate">{children}</span>
      <RadixSelect.Icon asChild>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </RadixSelect.Icon>
    </RadixSelect.Trigger>
  );
}

export function SelectContent({
  className,
  children,
  position = 'popper',
  ...rest
}: ComponentProps<typeof RadixSelect.Content>) {
  const scope = usePluginStyleScope();
  return (
    <RadixSelect.Portal>
      <RadixSelect.Content
        data-slot="select-content"
        data-plugin-view-portal={scope}
        position={position}
        sideOffset={4}
        className={cn(
          'z-[60] max-h-72 min-w-[8rem] overflow-hidden rounded-[12px] border border-border/80 bg-popover/95 text-popover-foreground shadow-[0_16px_40px_-8px_rgba(15,23,42,0.16),0_4px_12px_-4px_rgba(15,23,42,0.08)] backdrop-blur-md dark:shadow-[0_20px_48px_-8px_rgba(0,0,0,0.6)]',
          position === 'popper' && 'min-w-[var(--radix-select-trigger-width)]',
          className,
        )}
        {...rest}
      >
        <RadixSelect.Viewport className="p-1">{children}</RadixSelect.Viewport>
      </RadixSelect.Content>
    </RadixSelect.Portal>
  );
}

export function SelectLabel({ className, ...rest }: ComponentProps<typeof RadixSelect.Label>) {
  return (
    <RadixSelect.Label
      data-slot="select-label"
      className={cn('px-2.5 py-1 text-[11px] font-medium text-muted-foreground', className)}
      {...rest}
    />
  );
}

export function SelectItem({ className, children, ...rest }: ComponentProps<typeof RadixSelect.Item>) {
  return (
    <RadixSelect.Item
      data-slot="select-item"
      className={cn(
        'relative flex min-h-8 w-full cursor-pointer items-center rounded-md py-1.5 pr-8 pl-2.5 text-[13px] leading-5 outline-none select-none',
        'focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50',
        className,
      )}
      {...rest}
    >
      <span className="absolute right-2 flex size-3.5 items-center justify-center">
        <RadixSelect.ItemIndicator>
          <Check className="size-3.5 text-primary" />
        </RadixSelect.ItemIndicator>
      </span>
      <RadixSelect.ItemText>{children}</RadixSelect.ItemText>
    </RadixSelect.Item>
  );
}

export function SelectSeparator({ className, ...rest }: ComponentProps<typeof RadixSelect.Separator>) {
  return <RadixSelect.Separator className={cn('-mx-1 my-1 h-px bg-border', className)} {...rest} />;
}

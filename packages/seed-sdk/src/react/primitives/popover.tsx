import * as RadixPopover from '@radix-ui/react-popover';
import type { ComponentProps } from 'react';
import { usePluginStyleScope } from '../style-scope';
import { cn } from './utils';

export const Popover = RadixPopover.Root;
export const PopoverTrigger = RadixPopover.Trigger;
export const PopoverAnchor = RadixPopover.Anchor;
export const PopoverClose = RadixPopover.Close;

export function PopoverContent({
  className,
  align = 'center',
  sideOffset = 6,
  ...props
}: ComponentProps<typeof RadixPopover.Content>) {
  const scope = usePluginStyleScope();
  return (
    <RadixPopover.Portal>
      <RadixPopover.Content
        data-slot="popover-content"
        data-plugin-view-portal={scope}
        align={align}
        sideOffset={sideOffset}
        className={cn(
          'z-[60] w-72 rounded-[14px] border border-border/80 bg-popover/95 p-3 text-popover-foreground shadow-[0_16px_40px_-8px_rgba(15,23,42,0.16),0_4px_12px_-4px_rgba(15,23,42,0.08)] backdrop-blur-md outline-none dark:shadow-[0_20px_48px_-8px_rgba(0,0,0,0.6)]',
          className,
        )}
        {...props}
      />
    </RadixPopover.Portal>
  );
}

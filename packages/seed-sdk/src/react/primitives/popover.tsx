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
          'z-50 w-72 rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg outline-none',
          className,
        )}
        {...props}
      />
    </RadixPopover.Portal>
  );
}

import * as RadixTooltip from '@radix-ui/react-tooltip';
import type { ComponentProps, ReactNode } from 'react';
import { usePluginStyleScope } from '../style-scope';
import { cn } from './utils';

export const TooltipProvider = RadixTooltip.Provider;
export const TooltipRoot = RadixTooltip.Root;
export const TooltipTrigger = RadixTooltip.Trigger;

export function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: ComponentProps<typeof RadixTooltip.Content>) {
  const scope = usePluginStyleScope();
  return (
    <RadixTooltip.Portal>
      <RadixTooltip.Content
        data-slot="tooltip-content"
        data-plugin-view-portal={scope}
        sideOffset={sideOffset}
        className={cn(
          'z-50 max-w-xs rounded-lg border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md',
          className,
        )}
        {...props}
      />
    </RadixTooltip.Portal>
  );
}

/**
 * Convenience Tooltip backed by Radix Tooltip (self-wrapped in a lightweight Provider so it works
 * everywhere in Seed, Plugins, and Workbench iframes without requiring a global provider).
 */
export function Tooltip({
  content,
  children,
  delayMs = 200,
  side = 'top',
  className,
}: {
  content: ReactNode;
  children: ReactNode;
  delayMs?: number;
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
}) {
  if (content === null || content === undefined || content === false || content === '') {
    return <>{children}</>;
  }
  return (
    <RadixTooltip.Provider delayDuration={delayMs}>
      <RadixTooltip.Root>
        <RadixTooltip.Trigger asChild>
          <span className="inline-flex items-center">{children}</span>
        </RadixTooltip.Trigger>
        <TooltipContent side={side} className={className}>
          {content}
        </TooltipContent>
      </RadixTooltip.Root>
    </RadixTooltip.Provider>
  );
}

import * as RadixTooltip from '@radix-ui/react-tooltip';
import { createContext, isValidElement, useContext, type ComponentProps, type ReactNode } from 'react';
import { usePluginStyleScope } from '../style-scope';
import { cn } from './utils';

const TooltipProviderContext = createContext(false);

export function TooltipProvider({
  delayDuration = 350,
  skipDelayDuration = 280,
  disableHoverableContent = true,
  children,
  ...props
}: ComponentProps<typeof RadixTooltip.Provider>) {
  return (
    <TooltipProviderContext.Provider value={true}>
      <RadixTooltip.Provider
        delayDuration={delayDuration}
        skipDelayDuration={skipDelayDuration}
        disableHoverableContent={disableHoverableContent}
        {...props}
      >
        {children}
      </RadixTooltip.Provider>
    </TooltipProviderContext.Provider>
  );
}

export const TooltipRoot = RadixTooltip.Root;
export const TooltipTrigger = RadixTooltip.Trigger;

export function TooltipContent({
  className,
  sideOffset = 5,
  collisionPadding = 8,
  ...props
}: ComponentProps<typeof RadixTooltip.Content>) {
  const scope = usePluginStyleScope();
  return (
    <RadixTooltip.Portal>
      <RadixTooltip.Content
        data-slot="tooltip-content"
        data-plugin-view-portal={scope}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'seed-tooltip-content pointer-events-none z-[120] max-w-xs select-none rounded-full px-2.5 py-1 text-[12px] font-medium leading-[1.35]',
          className,
        )}
        {...props}
      />
    </RadixTooltip.Portal>
  );
}

function formatTooltipShortcut(shortcut?: string | readonly string[]): string {
  if (!shortcut) return '';
  if (typeof shortcut === 'string') return shortcut.trim();
  const tokens = shortcut.map((part) => part.trim()).filter(Boolean);
  if (tokens.length === 0) return '';
  return tokens.every((part) => part.length === 1) ? tokens.join('') : tokens.join(' ');
}

/**
 * Convenience Tooltip backed by Radix Tooltip.
 * Shares timing & instant sibling switching when inside a root <TooltipProvider>,
 * and falls back to a scoped Provider for standalone plugin/test mounts.
 */
export function Tooltip({
  content,
  shortcut,
  children,
  delayMs,
  side = 'top',
  className,
}: {
  content: ReactNode;
  shortcut?: string | readonly string[];
  children: ReactNode;
  delayMs?: number;
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
}) {
  const hasProvider = useContext(TooltipProviderContext);
  if (content === null || content === undefined || content === false || content === '') {
    return <>{children}</>;
  }
  const shortcutText = formatTooltipShortcut(shortcut);
  const triggerChild = isValidElement(children) ? (
    children
  ) : (
    <span className="inline-flex items-center">{children}</span>
  );
  const root = (
    <RadixTooltip.Root delayDuration={delayMs} disableHoverableContent>
      <RadixTooltip.Trigger asChild>{triggerChild}</RadixTooltip.Trigger>
      <TooltipContent
        side={side}
        className={cn(shortcutText && 'inline-flex items-center gap-1.5 py-1 pl-2.5 pr-1.5', className)}
      >
        {shortcutText ? (
          <>
            <span>{content}</span>
            <kbd data-slot="tooltip-kbd" className="seed-tooltip-kbd">
              {shortcutText}
            </kbd>
          </>
        ) : (
          content
        )}
      </TooltipContent>
    </RadixTooltip.Root>
  );
  if (hasProvider) return root;
  return <TooltipProvider delayDuration={delayMs ?? 350}>{root}</TooltipProvider>;
}

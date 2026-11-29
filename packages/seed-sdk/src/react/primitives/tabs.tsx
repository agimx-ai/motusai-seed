import * as RadixTabs from '@radix-ui/react-tabs';
import type { ComponentProps } from 'react';
import { cn } from './utils';

export function Tabs({ className, ...rest }: ComponentProps<typeof RadixTabs.Root>) {
  return <RadixTabs.Root data-slot="tabs" className={cn('flex flex-col gap-3', className)} {...rest} />;
}

export function TabsList({
  className,
  size = 'default',
  ...rest
}: ComponentProps<typeof RadixTabs.List> & { size?: 'default' | 'sm' }) {
  return (
    <RadixTabs.List
      data-slot="tabs-list"
      className={cn(
        'inline-flex w-fit items-center rounded-lg bg-muted text-muted-foreground',
        size === 'sm' ? 'h-8 p-0.5' : 'h-9 p-1',
        className,
      )}
      {...rest}
    />
  );
}

export function TabsTrigger({
  className,
  size = 'default',
  ...rest
}: ComponentProps<typeof RadixTabs.Trigger> & { size?: 'default' | 'sm' }) {
  return (
    <RadixTabs.Trigger
      data-slot="tabs-trigger"
      className={cn(
        'inline-flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-all outline-none',
        size === 'sm' ? 'px-2.5 text-xs leading-4' : 'px-3 text-[13px] leading-5',
        'disabled:pointer-events-none disabled:opacity-50',
        'data-[state=active]:bg-background data-[state=active]:text-foreground data-[state=active]:shadow-xs',
        className,
      )}
      {...rest}
    />
  );
}

export function TabsContent({ className, ...rest }: ComponentProps<typeof RadixTabs.Content>) {
  return <RadixTabs.Content data-slot="tabs-content" className={cn('outline-none', className)} {...rest} />;
}

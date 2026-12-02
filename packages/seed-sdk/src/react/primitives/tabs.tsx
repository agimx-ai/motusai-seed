import * as RadixTabs from '@radix-ui/react-tabs';
import { createContext, useContext, type ComponentProps } from 'react';
import { cn } from './utils';

export type TabsListSize = 'default' | 'sm' | 'xs';

const TabsListSizeContext = createContext<TabsListSize>('default');

export function Tabs({ className, ...rest }: ComponentProps<typeof RadixTabs.Root>) {
  return <RadixTabs.Root data-slot="tabs" className={cn('flex flex-col gap-3', className)} {...rest} />;
}

export function TabsList({
  className,
  size = 'default',
  ...rest
}: ComponentProps<typeof RadixTabs.List> & { size?: TabsListSize }) {
  const sizeClass =
    size === 'xs' ? 'h-7 p-0.5' : size === 'sm' ? 'h-8 p-0.5' : 'h-9 p-[3px]';
  return (
    <TabsListSizeContext.Provider value={size}>
      <RadixTabs.List
        data-slot="tabs-list"
        className={cn(
          'inline-flex w-fit items-center gap-0.5 rounded-md border border-input bg-background text-muted-foreground shadow-xs dark:bg-input/25',
          sizeClass,
          className,
        )}
        {...rest}
      />
    </TabsListSizeContext.Provider>
  );
}

export function TabsTrigger({
  className,
  size,
  ...rest
}: ComponentProps<typeof RadixTabs.Trigger> & { size?: TabsListSize }) {
  const inheritedSize = useContext(TabsListSizeContext);
  const resolvedSize = size ?? inheritedSize;
  const sizeClass =
    resolvedSize === 'xs'
      ? 'px-2 text-xs leading-4'
      : resolvedSize === 'sm'
        ? 'px-2.5 text-xs leading-4'
        : 'px-3 text-[13px] leading-5';
  return (
    <RadixTabs.Trigger
      data-slot="tabs-trigger"
      className={cn(
        'inline-flex h-full cursor-pointer items-center justify-center gap-1.5 rounded-sm font-medium whitespace-nowrap transition-all outline-none',
        sizeClass,
        'hover:text-foreground focus-visible:ring-2 focus-visible:ring-foreground/20',
        'disabled:pointer-events-none disabled:opacity-50',
        'data-[state=active]:bg-foreground/[0.07] data-[state=active]:text-foreground dark:data-[state=active]:bg-foreground/[0.12]',
        className,
      )}
      {...rest}
    />
  );
}

export function TabsContent({ className, ...rest }: ComponentProps<typeof RadixTabs.Content>) {
  return <RadixTabs.Content data-slot="tabs-content" className={cn('outline-none', className)} {...rest} />;
}

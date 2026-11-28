import type { ReactNode } from 'react';
import { cn } from '../primitives/utils';

export function SplitExplorer({
  sidebarWidth = '296px',
  className,
  children,
}: {
  sidebarWidth?: '296px' | '340px';
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'grid overflow-hidden rounded-xl border border-border bg-card shadow-xs lg:h-[calc(100vh-6.75rem)] lg:min-h-[560px]',
        sidebarWidth === '340px' ? 'lg:grid-cols-[340px_1fr]' : 'lg:grid-cols-[296px_1fr]',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SplitExplorerSidebar({
  header,
  children,
  className,
}: {
  header?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <aside className={cn('flex min-h-0 flex-col border-b border-border bg-muted/15 lg:border-r lg:border-b-0', className)}>
      {header && <div className="space-y-2 border-b border-border bg-card/80 p-3">{header}</div>}
      <div className="max-h-72 flex-1 divide-y divide-border/50 overflow-y-auto lg:max-h-none">{children}</div>
    </aside>
  );
}

export function SplitExplorerItem({
  active,
  onClick,
  children,
  className,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex w-full cursor-pointer flex-col gap-1 border-l-2 px-3.5 py-2.5 text-left transition-colors',
        active
          ? 'border-l-primary bg-accent/80 text-accent-foreground'
          : 'border-l-transparent hover:bg-muted/50',
        className,
      )}
    >
      {children}
    </button>
  );
}

export function SplitExplorerMain({
  toolbar,
  children,
  className,
  bodyClassName,
}: {
  toolbar?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn('flex min-h-0 min-w-0 flex-col bg-background', className)}>
      {toolbar && (
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-card/40 px-4 py-2.5">
          {toolbar}
        </div>
      )}
      <div className={cn('min-h-0 flex-1 overflow-auto', bodyClassName)}>{children}</div>
    </section>
  );
}

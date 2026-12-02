import type { ComponentProps } from 'react';
import { cn } from './utils';

export function Table({
  className,
  containerClassName,
  bordered = true,
  ...rest
}: ComponentProps<'table'> & { containerClassName?: string; bordered?: boolean }) {
  return (
    <div
      data-slot="table-container"
      data-bordered={bordered ? 'true' : 'false'}
      className={cn('relative w-full overflow-auto', bordered && 'rounded-lg border border-border', containerClassName)}
    >
      <table data-slot="table" className={cn('w-full caption-bottom text-xs', className)} {...rest} />
    </div>
  );
}

export function TableHeader({
  className,
  sticky = false,
  ...rest
}: ComponentProps<'thead'> & { sticky?: boolean }) {
  return (
    <thead
      data-slot="table-header"
      className={cn(
        'border-b border-border bg-muted/50',
        sticky && 'sticky top-0 z-10 bg-muted/80 backdrop-blur-xs',
        className,
      )}
      {...rest}
    />
  );
}

export function TableBody({ className, ...rest }: ComponentProps<'tbody'>) {
  return <tbody data-slot="table-body" className={cn('divide-y divide-border/60', className)} {...rest} />;
}

export function TableRow({ className, ...rest }: ComponentProps<'tr'>) {
  return (
    <tr
      data-slot="table-row"
      className={cn('transition-colors hover:bg-muted/35 data-[state=selected]:bg-muted', className)}
      {...rest}
    />
  );
}

export function TableHead({ className, ...rest }: ComponentProps<'th'>) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        'h-10 px-3.5 text-left align-middle text-xs font-medium whitespace-nowrap text-foreground',
        className,
      )}
      {...rest}
    />
  );
}

export function TableCell({ className, ...rest }: ComponentProps<'td'>) {
  return <td data-slot="table-cell" className={cn('px-3.5 py-2.5 align-middle text-xs', className)} {...rest} />;
}

import type { ComponentProps } from 'react';
import { cn } from './utils';

export function Skeleton({ className, ...rest }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      className={cn('animate-pulse seed-reduced-motion:animate-none rounded-lg bg-muted/60', className)}
      {...rest}
    />
  );
}

import type { ComponentProps } from 'react';
import { cn } from './utils';

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'flex min-h-[76px] w-full rounded-md border border-input bg-background px-3 py-2 text-[13px] leading-5 text-foreground shadow-xs transition-[color,background-color,border-color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-foreground/30 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/25',
        className,
      )}
      {...props}
    />
  );
}

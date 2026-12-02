import type { ComponentProps } from 'react';
import { cn } from './utils';

export type InputProps = Omit<ComponentProps<'input'>, 'size'> & {
  size?: 'default' | 'sm' | 'xs';
  htmlSize?: number;
};

export function Input({ className, type, size = 'default', htmlSize, ...props }: InputProps) {
  const sizeClass =
    size === 'xs'
      ? 'h-7 px-2 py-0.5 text-xs leading-4'
      : size === 'sm'
        ? 'h-8 px-2.5 py-1 text-xs leading-4'
        : 'h-9 px-3 py-1.5 text-[13px] leading-5';
  return (
    <input
      type={type}
      size={htmlSize}
      data-slot="input"
      className={cn(
        'flex w-full min-w-0 rounded-md border border-input bg-background text-foreground shadow-xs transition-[color,background-color,border-color,box-shadow] outline-none placeholder:text-muted-foreground focus-visible:border-foreground/30 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/25',
        sizeClass,
        className,
      )}
      {...props}
    />
  );
}

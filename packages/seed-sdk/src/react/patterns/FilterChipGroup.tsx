import type { ReactNode } from 'react';
import { cn } from '../primitives/utils';

export type FilterChipOption<T extends string = string> = {
  value: T;
  label: ReactNode;
  title?: string;
  mono?: boolean;
};

export function FilterChipGroup<T extends string = string>({
  options,
  value,
  onChange,
  mode = 'single',
  tone = 'primary',
  size = 'default',
  className,
}:
  | {
      options: Array<FilterChipOption<T>>;
      value: T;
      onChange: (next: T) => void;
      mode?: 'single';
      tone?: 'primary' | 'danger';
      size?: 'default' | 'sm' | 'xs';
      className?: string;
    }
  | {
      options: Array<FilterChipOption<T>>;
      value: T[];
      onChange: (next: T[]) => void;
      mode: 'multiple';
      tone?: 'primary' | 'danger';
      size?: 'default' | 'sm' | 'xs';
      className?: string;
    }) {
  const isSelected = (opt: T) => (mode === 'multiple' ? (value as T[]).includes(opt) : value === opt);

  const handleToggle = (opt: T) => {
    if (mode === 'multiple') {
      const current = value as T[];
      const next = current.includes(opt) ? current.filter((v) => v !== opt) : [...current, opt];
      (onChange as (next: T[]) => void)(next);
    } else {
      (onChange as (next: T) => void)(opt);
    }
  };

  if (mode === 'single' && tone === 'primary') {
    const containerSize =
      size === 'xs'
        ? 'min-h-7 p-0.5'
        : size === 'sm'
          ? 'min-h-8 p-0.5'
          : 'min-h-9 p-[3px]';
    const itemSize =
      size === 'xs'
        ? 'h-[22px] px-2 text-xs leading-4 gap-1'
        : size === 'sm'
          ? 'h-[26px] px-2.5 text-xs leading-4 gap-1.5'
          : 'h-[28px] px-3 text-[13px] leading-5 gap-1.5';

    return (
      <div
        role="group"
        data-slot="filter-chip-group"
        className={cn(
          'inline-flex flex-wrap items-center gap-0.5 rounded-md border border-input bg-background text-muted-foreground shadow-xs dark:bg-input/25',
          containerSize,
          className,
        )}
      >
        {options.map((opt) => {
          const active = isSelected(opt.value);
          return (
            <button
              key={opt.value}
              type="button"
              title={opt.title}
              aria-pressed={active}
              onClick={() => handleToggle(opt.value)}
              className={cn(
                'inline-flex cursor-pointer items-center justify-center rounded-sm font-medium whitespace-nowrap transition-all outline-none',
                'focus-visible:ring-2 focus-visible:ring-foreground/20',
                itemSize,
                opt.mono && 'font-mono',
                active
                  ? 'bg-foreground/[0.07] text-foreground dark:bg-foreground/[0.12]'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    );
  }

  const sizeClass =
    size === 'xs'
      ? 'h-7 px-2.5 text-xs leading-4 gap-1'
      : size === 'sm'
        ? 'h-8 px-3 text-xs leading-4 gap-1.5'
        : 'h-9 px-3.5 text-[13px] leading-5 gap-1.5';

  return (
    <div
      role="group"
      data-slot="filter-chip-group"
      className={cn('flex flex-wrap items-center gap-1.5', className)}
    >
      {options.map((opt) => {
        const active = isSelected(opt.value);
        return (
          <button
            key={opt.value}
            type="button"
            title={opt.title}
            aria-pressed={active}
            onClick={() => handleToggle(opt.value)}
            className={cn(
              'inline-flex cursor-pointer items-center justify-center rounded-md border font-medium whitespace-nowrap shadow-xs transition-colors outline-none',
              'focus-visible:border-foreground/30',
              sizeClass,
              opt.mono && 'font-mono',
              active
                ? tone === 'danger'
                  ? 'border-destructive/40 bg-destructive/10 text-destructive'
                  : 'border-primary bg-primary text-primary-foreground hover:bg-primary/90'
                : 'border-input bg-background text-foreground hover:bg-accent hover:text-accent-foreground dark:bg-input/25 dark:hover:bg-accent',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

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

  const sizeClass =
    size === 'xs'
      ? 'h-7 px-2 text-xs leading-4 gap-1'
      : size === 'sm'
        ? 'h-8 px-2.5 text-xs leading-4 gap-1.5'
        : 'h-9 px-3 text-[13px] leading-5 gap-1.5';

  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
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
              'inline-flex cursor-pointer items-center justify-center rounded-md border font-medium transition-colors outline-none',
              sizeClass,
              opt.mono && 'font-mono',
              active
                ? tone === 'danger'
                  ? 'border-destructive/40 bg-destructive/10 text-destructive'
                  : 'border-primary bg-primary text-primary-foreground'
                : 'border-input bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

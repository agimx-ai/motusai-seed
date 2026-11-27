import { Search, X } from 'lucide-react';
import { forwardRef, type CompositionEventHandler, type ReactNode } from 'react';
import { Input } from '../primitives/input';
import { cn } from '../primitives/utils';

export type SearchInputProps = {
  value: string;
  onChange?: (value: string) => void;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  ariaLabel?: string;
  label?: string;
  clearLabel?: string;
  leading?: ReactNode;
  maxLength?: number;
  onCompositionStart?: CompositionEventHandler<HTMLInputElement>;
  onCompositionEnd?: CompositionEventHandler<HTMLInputElement>;
};

export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  {
    value,
    onChange,
    onValueChange,
    placeholder = '搜索…',
    className,
    inputClassName,
    ariaLabel,
    label,
    clearLabel = '清空搜索',
    leading,
    maxLength,
    onCompositionStart,
    onCompositionEnd,
  },
  ref,
) {
  const emit = (next: string) => {
    onChange?.(next);
    onValueChange?.(next);
  };

  if (leading) {
    return (
      <div
        className={cn(
          'flex h-9 w-full items-center gap-2 rounded-md border border-input bg-transparent px-2.5 text-sm shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30',
          className,
        )}
      >
        {leading}
        <Search size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          ref={ref}
          type="search"
          value={value}
          maxLength={maxLength}
          aria-label={ariaLabel ?? label ?? placeholder}
          onChange={(e) => emit(e.target.value)}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          placeholder={placeholder}
          className={cn(
            'h-full min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden',
            inputClassName,
          )}
        />
        {value && (
          <button
            type="button"
            onClick={() => emit('')}
            aria-label={clearLabel}
            className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:text-foreground"
          >
            <X size={12} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={cn('relative', className)}>
      <Search
        size={13}
        className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        ref={ref}
        type="search"
        value={value}
        maxLength={maxLength}
        aria-label={ariaLabel ?? label ?? placeholder}
        onChange={(e) => emit(e.target.value)}
        onCompositionStart={onCompositionStart}
        onCompositionEnd={onCompositionEnd}
        placeholder={placeholder}
        className={cn(
          'h-8 pr-7 pl-8 text-xs [&::-webkit-search-cancel-button]:hidden',
          inputClassName,
        )}
      />
      {value && (
        <button
          type="button"
          onClick={() => emit('')}
          aria-label={clearLabel}
          className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
});

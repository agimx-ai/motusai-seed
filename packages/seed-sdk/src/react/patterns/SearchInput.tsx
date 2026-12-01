import { Search, X } from 'lucide-react';
import { forwardRef, type CompositionEventHandler, type ReactNode } from 'react';
import { Input } from '../primitives/input';
import { cn } from '../primitives/utils';
import { useSeedUiI18n } from '../i18n/index';

export type SearchInputProps = {
  value: string;
  onChange?: (value: string) => void;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  size?: 'default' | 'sm' | 'xs';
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
    placeholder,
    size = 'default',
    className,
    inputClassName,
    ariaLabel,
    label,
    clearLabel,
    leading,
    maxLength,
    onCompositionStart,
    onCompositionEnd,
  },
  ref,
) {
  const { t } = useSeedUiI18n();
  const resolvedPlaceholder = placeholder ?? t('searchInput.placeholder');
  const resolvedClearLabel = clearLabel ?? t('searchInput.clearAria');
  const emit = (next: string) => {
    onChange?.(next);
    onValueChange?.(next);
  };

  const iconSize = size === 'xs' ? 12 : size === 'sm' ? 13 : 14;
  const leadingContainerSize =
    size === 'xs'
      ? 'h-7 gap-1.5 px-2'
      : size === 'sm'
        ? 'h-8 gap-1.5 px-2.5'
        : 'h-9 gap-2 px-3';
  const leadingInputSize = size === 'default' ? 'text-[13px] leading-5' : 'text-xs leading-4';
  const standaloneIconPos = size === 'xs' ? 'left-2' : size === 'sm' ? 'left-2.5' : 'left-3';
  const standaloneInputPad = size === 'xs' ? 'pl-7 pr-6' : size === 'sm' ? 'pl-8 pr-7' : 'pl-9 pr-8';
  const standaloneClearPos = size === 'xs' || size === 'sm' ? 'right-1.5' : 'right-2';

  if (leading) {
    return (
      <div
        className={cn(
          'flex w-full items-center rounded-md border border-input bg-background text-foreground shadow-xs transition-[color,background-color,border-color,box-shadow] dark:bg-input/25',
          leadingContainerSize,
          className,
        )}
      >
        {leading}
        <Search size={iconSize} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          ref={ref}
          type="search"
          value={value}
          maxLength={maxLength}
          aria-label={ariaLabel ?? label ?? resolvedPlaceholder}
          onChange={(e) => emit(e.target.value)}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          placeholder={resolvedPlaceholder}
          className={cn(
            'h-full min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden',
            leadingInputSize,
            inputClassName,
          )}
        />
        {value && (
          <button
            type="button"
            onClick={() => emit('')}
            aria-label={resolvedClearLabel}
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
        size={iconSize}
        className={cn(
          'pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground',
          standaloneIconPos,
        )}
        aria-hidden="true"
      />
      <Input
        ref={ref}
        type="search"
        size={size}
        value={value}
        maxLength={maxLength}
        aria-label={ariaLabel ?? label ?? resolvedPlaceholder}
        onChange={(e) => emit(e.target.value)}
        onCompositionStart={onCompositionStart}
        onCompositionEnd={onCompositionEnd}
        placeholder={resolvedPlaceholder}
        className={cn(
          standaloneInputPad,
          '[&::-webkit-search-cancel-button]:hidden',
          inputClassName,
        )}
      />
      {value && (
        <button
          type="button"
          onClick={() => emit('')}
          aria-label={resolvedClearLabel}
          className={cn(
            'absolute top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-muted-foreground hover:text-foreground',
            standaloneClearPos,
          )}
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
});

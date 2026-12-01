import { Check, ChevronsUpDown, Search, X } from 'lucide-react';
import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { cn } from './utils';
import { useSeedUiI18n } from '../i18n/index';

export type ComboboxOption = {
  value: string;
  label: string;
  description?: string;
  keywords?: string[];
  disabled?: boolean;
  group?: string;
};

type ComboboxCommonProps = {
  options: ComboboxOption[];
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  clearable?: boolean;
  disabled?: boolean;
  maxDisplayTags?: number;
  size?: 'default' | 'sm' | 'xs';
  className?: string;
  contentClassName?: string;
};

export type ComboboxSingleProps = ComboboxCommonProps & {
  multiple?: false;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
};

export type ComboboxMultipleProps = ComboboxCommonProps & {
  multiple: true;
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (value: string[]) => void;
};

export type ComboboxProps = ComboboxSingleProps | ComboboxMultipleProps;

/**
 * Searchable single- or multi-select Combobox built on Radix Popover with keyboard navigation.
 */
export function Combobox(props: ComboboxProps) {
  const { t } = useSeedUiI18n();
  const {
    options,
    multiple = false,
    placeholder = t('combobox.placeholder'),
    searchPlaceholder = t('combobox.searchPlaceholder'),
    emptyText = t('combobox.emptyText'),
    clearable = false,
    disabled = false,
    maxDisplayTags = 2,
    size = 'default',
    className,
    contentClassName,
  } = props;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [uncontrolledSingle, setUncontrolledSingle] = useState<string>(() =>
    !props.multiple && typeof props.defaultValue === 'string' ? props.defaultValue : '',
  );
  const [uncontrolledMulti, setUncontrolledMulti] = useState<string[]>(() =>
    props.multiple && Array.isArray(props.defaultValue) ? props.defaultValue : [],
  );
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedValues = useMemo<string[]>(() => {
    if (props.multiple) {
      return props.value !== undefined ? props.value : uncontrolledMulti;
    }
    const singleVal = props.value !== undefined ? props.value : uncontrolledSingle;
    return singleVal ? [singleVal] : [];
  }, [props.multiple, props.value, uncontrolledMulti, uncontrolledSingle]);

  const selectedSet = useMemo(() => new Set(selectedValues), [selectedValues]);

  const optionMap = useMemo(() => {
    const map = new Map<string, ComboboxOption>();
    for (const option of options) {
      map.set(option.value, option);
    }
    return map;
  }, [options]);

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      if (opt.label.toLowerCase().includes(q)) return true;
      if (opt.value.toLowerCase().includes(q)) return true;
      if (opt.description && opt.description.toLowerCase().includes(q)) return true;
      if (opt.keywords?.some((kw) => kw.toLowerCase().includes(q))) return true;
      return false;
    });
  }, [options, query]);

  const groupedSections = useMemo(() => {
    const sections: Array<{ group: string | null; items: Array<{ option: ComboboxOption; flatIndex: number }> }> = [];
    const byGroup = new Map<string, Array<{ option: ComboboxOption; flatIndex: number }>>();
    const ungrouped: Array<{ option: ComboboxOption; flatIndex: number }> = [];

    filteredOptions.forEach((option, flatIndex) => {
      if (option.group) {
        const list = byGroup.get(option.group) ?? [];
        list.push({ option, flatIndex });
        byGroup.set(option.group, list);
      } else {
        ungrouped.push({ option, flatIndex });
      }
    });

    if (ungrouped.length > 0) {
      sections.push({ group: null, items: ungrouped });
    }
    for (const [group, items] of byGroup.entries()) {
      sections.push({ group, items });
    }
    return sections;
  }, [filteredOptions]);

  const commitSingle = (nextVal: string) => {
    if (props.multiple) return;
    if (props.value === undefined) {
      setUncontrolledSingle(nextVal);
    }
    props.onValueChange?.(nextVal);
  };

  const commitMulti = (nextVals: string[]) => {
    if (!props.multiple) return;
    if (props.value === undefined) {
      setUncontrolledMulti(nextVals);
    }
    props.onValueChange?.(nextVals);
  };

  const handleSelectOption = (opt: ComboboxOption) => {
    if (opt.disabled) return;
    if (multiple) {
      const exists = selectedSet.has(opt.value);
      const next = exists
        ? selectedValues.filter((v) => v !== opt.value)
        : [...selectedValues, opt.value];
      commitMulti(next);
    } else {
      const next = clearable && selectedSet.has(opt.value) ? '' : opt.value;
      commitSingle(next);
      setOpen(false);
    }
  };

  const handleClearAll = () => {
    if (disabled) return;
    if (multiple) {
      commitMulti([]);
    } else {
      commitSingle('');
    }
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (disabled) return;
    setOpen(nextOpen);
    if (nextOpen) {
      setQuery('');
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (filteredOptions.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filteredOptions.length);
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (filteredOptions.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filteredOptions.length) % filteredOptions.length);
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const target = filteredOptions[activeIndex];
      if (target && !target.disabled) {
        handleSelectOption(target);
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
    }
  };

  const selectedOptions = selectedValues.map((val) => optionMap.get(val) ?? { value: val, label: val });
  const visibleTags = selectedOptions.slice(0, maxDisplayTags);
  const overflowCount = Math.max(0, selectedOptions.length - visibleTags.length);

  const triggerSizeClass =
    size === 'xs'
      ? 'min-h-7 px-2 py-0.5 text-xs leading-4'
      : size === 'sm'
        ? 'min-h-8 px-2.5 py-1 text-xs leading-4'
        : 'min-h-9 px-3 py-1.5 text-[13px] leading-5';

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          data-slot="combobox-trigger"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-background text-left text-foreground shadow-xs transition-[color,background-color,border-color,box-shadow] outline-none',
            'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
            'disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/25',
            triggerSizeClass,
            className,
          )}
        >
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            {selectedOptions.length === 0 ? (
              <span className="truncate text-muted-foreground">{placeholder}</span>
            ) : multiple ? (
              <>
                {visibleTags.map((opt) => (
                  <span
                    key={opt.value}
                    className="inline-flex max-w-[140px] items-center gap-1 rounded bg-secondary px-1.5 py-0.5 text-[11px] font-medium text-secondary-foreground"
                  >
                    <span className="truncate">{opt.label}</span>
                  </span>
                ))}
                {overflowCount > 0 && (
                  <span className="inline-flex items-center rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                    +{overflowCount}
                  </span>
                )}
              </>
            ) : (
              <span className="truncate text-foreground">{selectedOptions[0]?.label}</span>
            )}
          </span>
          <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
            {clearable && selectedValues.length > 0 && !disabled && (
              <span
                role="button"
                tabIndex={-1}
                aria-label={t('combobox.clearSelectionAria')}
                onClick={(e) => {
                  e.stopPropagation();
                  handleClearAll();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    e.stopPropagation();
                    handleClearAll();
                  }
                }}
                className="inline-flex size-4 items-center justify-center rounded-sm hover:bg-accent hover:text-foreground"
              >
                <X className="size-3" />
              </span>
            )}
            <ChevronsUpDown className="size-3.5 shrink-0 opacity-70" />
          </span>
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        sideOffset={4}
        className={cn('w-[var(--radix-popover-trigger-width)] min-w-[220px] p-0', contentClassName)}
      >
        <div className="flex items-center gap-1.5 border-b border-border px-2.5 py-2">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleSearchKeyDown}
            placeholder={searchPlaceholder}
            className="w-full min-w-0 bg-transparent text-[13px] leading-5 text-foreground outline-none placeholder:text-muted-foreground"
          />
          {query && (
            <button
              type="button"
              aria-label={t('combobox.clearSearchAria')}
              onClick={() => {
                setQuery('');
                setActiveIndex(0);
                inputRef.current?.focus();
              }}
              className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" />
            </button>
          )}
        </div>

        <div role="listbox" aria-multiselectable={multiple || undefined} className="max-h-60 overflow-y-auto p-1">
          {filteredOptions.length === 0 ? (
            <div className="px-2.5 py-6 text-center text-xs text-muted-foreground">{emptyText}</div>
          ) : (
            groupedSections.map((section) => (
              <div key={section.group ?? '__default__'}>
                {section.group && (
                  <div className="px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                    {section.group}
                  </div>
                )}
                {section.items.map(({ option, flatIndex }) => {
                  const isSelected = selectedSet.has(option.value);
                  const isHighlighted = flatIndex === activeIndex;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={option.disabled}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => handleSelectOption(option)}
                      className={cn(
                        'flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-[13px] leading-5 transition-colors outline-none select-none',
                        'disabled:pointer-events-none disabled:opacity-50',
                        isHighlighted ? 'bg-accent text-accent-foreground' : 'text-popover-foreground hover:bg-accent/60',
                      )}
                    >
                      {multiple ? (
                        <span
                          className={cn(
                            'inline-flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border',
                            isSelected
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-input bg-background',
                          )}
                        >
                          {isSelected && <Check className="size-2.5" strokeWidth={2.75} />}
                        </span>
                      ) : (
                        <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
                          {isSelected && <Check className="size-3.5 text-primary" />}
                        </span>
                      )}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate font-medium">{option.label}</span>
                        {option.description && (
                          <span className="truncate text-[11px] text-muted-foreground">{option.description}</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {multiple && selectedValues.length > 0 && (
          <div className="flex items-center justify-between border-t border-border px-2.5 py-1.5 text-[11px] text-muted-foreground">
            <span className="tabular-nums">
              {t('combobox.selectedCount', { count: selectedValues.length })}
            </span>
            <button
              type="button"
              onClick={handleClearAll}
              className="cursor-pointer font-medium text-foreground hover:underline"
            >
              {t('combobox.clear')}
            </button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { cn } from './utils';
import { useSeedUiI18n } from '../i18n/index';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatDateValue(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function parseDateValue(value?: string | null): { year: number; month: number; day: number } | null {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(year, month - 1, day);
  if (check.getFullYear() !== year || check.getMonth() !== month - 1 || check.getDate() !== day) {
    return null;
  }
  return { year, month, day };
}

export function formatMonthValue(
  year: number,
  month: number,
  format: 'YYYY-MM' | 'YYYYMM' = 'YYYY-MM',
): string {
  return format === 'YYYYMM' ? `${year}${pad2(month)}` : `${year}-${pad2(month)}`;
}

export function parseMonthValue(value?: string | null): { year: number; month: number } | null {
  if (!value) return null;
  const trimmed = value.trim();
  const dashMatch = /^(\d{4})-(\d{2})$/.exec(trimmed);
  const compactMatch = /^(\d{4})(\d{2})$/.exec(trimmed);
  const match = dashMatch ?? compactMatch;
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return { year, month };
}

export type CalendarDayCell = {
  year: number;
  month: number;
  day: number;
  inMonth: boolean;
  value: string;
};

/**
 * Builds a Monday-first 6x7 (42-cell) calendar grid for the given year & 1-indexed month.
 */
export function buildCalendarDays(year: number, month: number): CalendarDayCell[] {
  const firstOfMonth = new Date(year, month - 1, 1);
  // Monday=0 .. Sunday=6
  const startOffset = (firstOfMonth.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const prevMonthDate = new Date(year, month - 1, 0);
  const prevYear = prevMonthDate.getFullYear();
  const prevMonth = prevMonthDate.getMonth() + 1;
  const daysInPrevMonth = prevMonthDate.getDate();

  const nextMonthDate = new Date(year, month, 1);
  const nextYear = nextMonthDate.getFullYear();
  const nextMonth = nextMonthDate.getMonth() + 1;

  const cells: CalendarDayCell[] = [];
  for (let i = startOffset - 1; i >= 0; i -= 1) {
    const day = daysInPrevMonth - i;
    cells.push({
      year: prevYear,
      month: prevMonth,
      day,
      inMonth: false,
      value: formatDateValue(prevYear, prevMonth, day),
    });
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({
      year,
      month,
      day,
      inMonth: true,
      value: formatDateValue(year, month, day),
    });
  }
  let trailingDay = 1;
  while (cells.length < 42) {
    cells.push({
      year: nextYear,
      month: nextMonth,
      day: trailingDay,
      inMonth: false,
      value: formatDateValue(nextYear, nextMonth, trailingDay),
    });
    trailingDay += 1;
  }
  return cells;
}

export type DatePickerProps = {
  value?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  min?: string;
  max?: string;
  clearable?: boolean;
  disabled?: boolean;
  size?: 'default' | 'sm' | 'xs';
  ariaLabel?: string;
  className?: string;
};

/**
 * DatePicker outputting normalized `YYYY-MM-DD` strings in a Studio Admin Popover calendar.
 */
export function DatePicker({
  value,
  onValueChange,
  placeholder,
  min,
  max,
  clearable = true,
  disabled = false,
  size = 'default',
  ariaLabel,
  className,
}: DatePickerProps) {
  const { t, tList } = useSeedUiI18n();
  const resolvedPlaceholder = placeholder ?? t('datePicker.placeholder');
  const weekdayLabels = tList('datePicker.weekdays');
  const monthLabels = tList('monthPicker.months');
  const now = new Date();
  const todayStr = formatDateValue(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const parsed = parseDateValue(value);

  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(parsed?.year ?? now.getFullYear());
  const [viewMonth, setViewMonth] = useState(parsed?.month ?? now.getMonth() + 1);

  const cells = useMemo(() => buildCalendarDays(viewYear, viewMonth), [viewYear, viewMonth]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (disabled) return;
    if (nextOpen) {
      const target = parseDateValue(value);
      setViewYear(target?.year ?? now.getFullYear());
      setViewMonth(target?.month ?? now.getMonth() + 1);
    }
    setOpen(nextOpen);
  };

  const shiftMonth = (delta: number) => {
    const nextDate = new Date(viewYear, viewMonth - 1 + delta, 1);
    setViewYear(nextDate.getFullYear());
    setViewMonth(nextDate.getMonth() + 1);
  };

  const isDisabledDay = (dateStr: string) => {
    if (min && dateStr < min) return true;
    if (max && dateStr > max) return true;
    return false;
  };

  const handleSelectDay = (dateStr: string) => {
    if (isDisabledDay(dateStr)) return;
    onValueChange?.(dateStr);
    setOpen(false);
  };

  const triggerSizeClass =
    size === 'xs'
      ? 'h-7 px-2 text-xs leading-4'
      : size === 'sm'
        ? 'h-8 px-2.5 text-xs leading-4'
        : 'h-9 px-3 text-[13px] leading-5';

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="date-picker-trigger"
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-background text-left text-foreground shadow-xs transition-[color,background-color,border-color,box-shadow] outline-none',
            'hover:bg-accent/50 focus-visible:border-foreground/30',
            'disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/25',
            triggerSizeClass,
            className,
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Calendar className="size-3.5 shrink-0 text-muted-foreground" />
            <span className={cn('truncate tabular-nums', value ? 'text-foreground' : 'text-muted-foreground')}>
              {value || resolvedPlaceholder}
            </span>
          </span>
          {clearable && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label={t('datePicker.clearAria')}
              onClick={(e) => {
                e.stopPropagation();
                onValueChange?.('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onValueChange?.('');
                }
              }}
              className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" />
            </span>
          )}
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" sideOffset={4} className="w-[272px] p-3">
        <div className="mb-2 flex items-center justify-between">
          <button
            type="button"
            aria-label={t('datePicker.prevMonthAria')}
            onClick={() => shiftMonth(-1)}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronLeft className="size-4" />
          </button>
          <span className="text-xs font-semibold tabular-nums text-foreground">
            {t('datePicker.monthHeader', {
              year: viewYear,
              month: viewMonth,
              monthName: monthLabels[viewMonth - 1] ?? String(viewMonth),
            })}
          </span>
          <button
            type="button"
            aria-label={t('datePicker.nextMonthAria')}
            onClick={() => shiftMonth(1)}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>

        <div className="mb-1 grid grid-cols-7 text-center">
          {weekdayLabels.map((wd) => (
            <span key={wd} className="py-1 text-[11px] font-medium text-muted-foreground">
              {wd}
            </span>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-0.5">
          {cells.map((cell) => {
            const isSelected = value === cell.value;
            const isToday = todayStr === cell.value;
            const dayDisabled = isDisabledDay(cell.value);
            return (
              <button
                key={cell.value}
                type="button"
                disabled={dayDisabled}
                onClick={() => handleSelectDay(cell.value)}
                className={cn(
                  'inline-flex h-8 w-full cursor-pointer items-center justify-center rounded-md text-xs tabular-nums transition-colors outline-none',
                  'disabled:pointer-events-none disabled:opacity-35',
                  isSelected
                    ? 'bg-primary font-semibold text-primary-foreground'
                    : cell.inMonth
                      ? 'text-foreground hover:bg-accent hover:text-accent-foreground'
                      : 'text-muted-foreground/50 hover:bg-accent/60',
                  !isSelected && isToday && 'ring-1 ring-primary/50 font-medium',
                )}
              >
                {cell.day}
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 flex items-center justify-between border-t border-border pt-2 text-[11px]">
          <button
            type="button"
            disabled={isDisabledDay(todayStr)}
            onClick={() => handleSelectDay(todayStr)}
            className="cursor-pointer font-medium text-primary hover:underline disabled:pointer-events-none disabled:opacity-40"
          >
            {t('datePicker.today')}
          </button>
          {clearable && (
            <button
              type="button"
              onClick={() => {
                onValueChange?.('');
                setOpen(false);
              }}
              className="cursor-pointer text-muted-foreground hover:text-foreground"
            >
              {t('datePicker.clear')}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

export type MonthPickerProps = {
  value?: string;
  onValueChange?: (value: string) => void;
  valueFormat?: 'YYYY-MM' | 'YYYYMM';
  placeholder?: string;
  min?: string;
  max?: string;
  clearable?: boolean;
  disabled?: boolean;
  size?: 'default' | 'sm' | 'xs';
  className?: string;
};

/**
 * MonthPicker displaying localized year/month while preserving `YYYY-MM` or `YYYYMM` dataset value formats.
 */
export function MonthPicker({
  value,
  onValueChange,
  valueFormat = 'YYYY-MM',
  placeholder,
  min,
  max,
  clearable = true,
  disabled = false,
  size = 'default',
  className,
}: MonthPickerProps) {
  const { t, tList } = useSeedUiI18n();
  const resolvedPlaceholder = placeholder ?? t('monthPicker.placeholder');
  const monthLabels = tList('monthPicker.months');
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const parsed = parseMonthValue(value);

  const [open, setOpen] = useState(false);
  const [viewYear, setViewYear] = useState(parsed?.year ?? currentYear);

  const normalizedMin = useMemo(() => {
    const p = parseMonthValue(min);
    return p ? formatMonthValue(p.year, p.month, 'YYYY-MM') : undefined;
  }, [min]);

  const normalizedMax = useMemo(() => {
    const p = parseMonthValue(max);
    return p ? formatMonthValue(p.year, p.month, 'YYYY-MM') : undefined;
  }, [max]);

  const isDisabledMonth = (year: number, month: number) => {
    const comparable = formatMonthValue(year, month, 'YYYY-MM');
    if (normalizedMin && comparable < normalizedMin) return true;
    if (normalizedMax && comparable > normalizedMax) return true;
    return false;
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (disabled) return;
    if (nextOpen) {
      const target = parseMonthValue(value);
      setViewYear(target?.year ?? currentYear);
    }
    setOpen(nextOpen);
  };

  const handleSelectMonth = (year: number, month: number) => {
    if (isDisabledMonth(year, month)) return;
    onValueChange?.(formatMonthValue(year, month, valueFormat));
    setOpen(false);
  };

  const displayLabel = parsed
    ? t('monthPicker.selectedLabel', {
        year: parsed.year,
        month: parsed.month,
        monthPadded: pad2(parsed.month),
        monthName: monthLabels[parsed.month - 1] ?? String(parsed.month),
      })
    : '';
  const triggerSizeClass =
    size === 'xs'
      ? 'h-7 px-2 text-xs leading-4'
      : size === 'sm'
        ? 'h-8 px-2.5 text-xs leading-4'
        : 'h-9 px-3 text-[13px] leading-5';

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-slot="month-picker-trigger"
          disabled={disabled}
          className={cn(
            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-background text-left text-foreground shadow-xs transition-[color,background-color,border-color,box-shadow] outline-none',
            'hover:bg-accent/50 focus-visible:border-foreground/30',
            'disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/25',
            triggerSizeClass,
            className,
          )}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Calendar className="size-3.5 shrink-0 text-muted-foreground" />
            <span className={cn('truncate tabular-nums', displayLabel ? 'text-foreground' : 'text-muted-foreground')}>
              {displayLabel || resolvedPlaceholder}
            </span>
          </span>
          {clearable && value && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label={t('monthPicker.clearAria')}
              onClick={(e) => {
                e.stopPropagation();
                onValueChange?.('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  onValueChange?.('');
                }
              }}
              className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="size-3" />
            </span>
          )}
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" sideOffset={4} className="w-[244px] p-3">
        <div className="mb-2.5 flex items-center justify-between">
          <button
            type="button"
            aria-label={t('monthPicker.prevYearAria')}
            onClick={() => setViewYear((y) => y - 1)}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronLeft className="size-4" />
          </button>
          <span className="text-xs font-semibold tabular-nums text-foreground">
            {t('monthPicker.yearLabel', { year: viewYear })}
          </span>
          <button
            type="button"
            aria-label={t('monthPicker.nextYearAria')}
            onClick={() => setViewYear((y) => y + 1)}
            className="inline-flex size-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {monthLabels.map((label, idx) => {
            const month = idx + 1;
            const isSelected = parsed?.year === viewYear && parsed?.month === month;
            const isCurrentMonth = viewYear === currentYear && month === currentMonth;
            const monthDisabled = isDisabledMonth(viewYear, month);
            return (
              <button
                key={label}
                type="button"
                disabled={monthDisabled}
                onClick={() => handleSelectMonth(viewYear, month)}
                className={cn(
                  'inline-flex h-8 cursor-pointer items-center justify-center rounded-md text-xs tabular-nums transition-colors outline-none',
                  'disabled:pointer-events-none disabled:opacity-35',
                  isSelected
                    ? 'bg-primary font-semibold text-primary-foreground'
                    : 'text-foreground hover:bg-accent hover:text-accent-foreground',
                  !isSelected && isCurrentMonth && 'ring-1 ring-primary/50 font-medium',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="mt-2.5 flex items-center justify-between border-t border-border pt-2 text-[11px]">
          <button
            type="button"
            disabled={isDisabledMonth(currentYear, currentMonth)}
            onClick={() => handleSelectMonth(currentYear, currentMonth)}
            className="cursor-pointer font-medium text-primary hover:underline disabled:pointer-events-none disabled:opacity-40"
          >
            {t('monthPicker.thisMonth')}
          </button>
          {clearable && (
            <button
              type="button"
              onClick={() => {
                onValueChange?.('');
                setOpen(false);
              }}
              className="cursor-pointer text-muted-foreground hover:text-foreground"
            >
              {t('monthPicker.clear')}
            </button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

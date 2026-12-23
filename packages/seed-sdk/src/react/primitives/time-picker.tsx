import { Clock } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useSeedUiI18n } from '../i18n/index';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { cn } from './utils';

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = Array.from({ length: 60 }, (_, i) => i);

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatTimeValue(hour: number, minute: number): string {
  const safeHour = Math.max(0, Math.min(23, Math.trunc(hour)));
  const safeMinute = Math.max(0, Math.min(59, Math.trunc(minute)));
  return `${pad2(safeHour)}:${pad2(safeMinute)}`;
}

export function parseTimeValue(value?: string | null): { hour: number; minute: number } | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

export type TimePickerProps = {
  value?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  size?: 'default' | 'sm' | 'xs';
  ariaLabel?: string;
  className?: string;
};

/**
 * Monochrome 24-hour TimePicker outputting normalized `HH:mm` strings in a Popover.
 */
export function TimePicker({
  value,
  onValueChange,
  placeholder,
  disabled = false,
  size = 'default',
  ariaLabel,
  className,
}: TimePickerProps) {
  const { t } = useSeedUiI18n();
  const resolvedPlaceholder = placeholder ?? t('timePicker.placeholder');
  const parsed = parseTimeValue(value);
  const [open, setOpen] = useState(false);

  const hourColRef = useRef<HTMLDivElement | null>(null);
  const minuteColRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    const now = new Date();
    const targetHour = parsed?.hour ?? now.getHours();
    const targetMinute = parsed?.minute ?? now.getMinutes();

    const centerActive = (col: HTMLDivElement | null, selector: string) => {
      if (!col) return;
      const activeBtn = col.querySelector<HTMLButtonElement>(selector);
      if (!activeBtn) return;
      col.scrollTop = Math.max(0, activeBtn.offsetTop - col.clientHeight / 2 + activeBtn.offsetHeight / 2);
    };

    centerActive(hourColRef.current, `[data-hour="${targetHour}"]`);
    centerActive(minuteColRef.current, `[data-minute="${targetMinute}"]`);
  }, [open]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (disabled) return;
    setOpen(nextOpen);
  };

  const handleSelectHour = (hour: number) => {
    const nextMinute = parsed?.minute ?? 0;
    onValueChange?.(formatTimeValue(hour, nextMinute));
  };

  const handleSelectMinute = (minute: number) => {
    const nextHour = parsed?.hour ?? 0;
    onValueChange?.(formatTimeValue(nextHour, minute));
  };

  const handleSelectNow = () => {
    const now = new Date();
    onValueChange?.(formatTimeValue(now.getHours(), now.getMinutes()));
  };

  const displayValue = parsed ? formatTimeValue(parsed.hour, parsed.minute) : '';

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
          data-slot="time-picker-trigger"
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
          <span className="flex min-w-0 items-center gap-1.5">
            <Clock className="size-3.5 shrink-0 text-muted-foreground" />
            <span
              className={cn(
                'truncate tabular-nums',
                displayValue ? 'text-foreground' : 'text-muted-foreground',
              )}
            >
              {displayValue || resolvedPlaceholder}
            </span>
          </span>
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" sideOffset={4} className="w-[184px] p-2">
        <div className="mb-1 grid grid-cols-2 text-center text-[11px] font-medium text-muted-foreground">
          <span>{t('timePicker.hourLabel')}</span>
          <span>{t('timePicker.minuteLabel')}</span>
        </div>

        <div className="grid grid-cols-2 divide-x divide-border/50">
          <div
            ref={hourColRef}
            role="group"
            aria-label={t('timePicker.hourLabel')}
            className="h-[196px] space-y-0.5 overflow-y-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {HOURS.map((hour) => {
              const isSelected = parsed?.hour === hour;
              return (
                <button
                  key={hour}
                  type="button"
                  data-hour={hour}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectHour(hour)}
                  className={cn(
                    'flex h-7 w-full cursor-pointer items-center justify-center rounded-[7px] text-[12px] tabular-nums transition-colors outline-none',
                    isSelected
                      ? 'bg-primary font-semibold text-primary-foreground'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {pad2(hour)}
                </button>
              );
            })}
          </div>

          <div
            ref={minuteColRef}
            role="group"
            aria-label={t('timePicker.minuteLabel')}
            className="h-[196px] space-y-0.5 overflow-y-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {MINUTES.map((minute) => {
              const isSelected = parsed?.minute === minute;
              return (
                <button
                  key={minute}
                  type="button"
                  data-minute={minute}
                  aria-pressed={isSelected}
                  onClick={() => handleSelectMinute(minute)}
                  className={cn(
                    'flex h-7 w-full cursor-pointer items-center justify-center rounded-[7px] text-[12px] tabular-nums transition-colors outline-none',
                    isSelected
                      ? 'bg-primary font-semibold text-primary-foreground'
                      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                  )}
                >
                  {pad2(minute)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-1.5 flex items-center justify-between border-t border-border/60 px-1 pt-1.5 text-[11px]">
          <button
            type="button"
            onClick={handleSelectNow}
            className="cursor-pointer font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            {t('timePicker.now')}
          </button>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="cursor-pointer font-medium text-foreground transition-opacity hover:opacity-80"
          >
            {t('timePicker.done')}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

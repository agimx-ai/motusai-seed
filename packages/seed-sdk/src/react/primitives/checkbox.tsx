import { Check, Minus } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { cn } from './utils';

export type CheckboxProps = {
  checked?: boolean | 'indeterminate';
  defaultChecked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  disabled?: boolean;
  label?: ReactNode;
  description?: ReactNode;
  id?: string;
  ariaLabel?: string;
  'aria-label'?: string;
  className?: string;
};

/**
 * Accessible tri-state Checkbox aligned with Studio Admin / shadcn New York v4 tokens.
 */
export function Checkbox({
  checked,
  defaultChecked = false,
  onCheckedChange,
  disabled = false,
  label,
  description,
  id,
  ariaLabel,
  'aria-label': ariaLabelProp,
  className,
}: CheckboxProps) {
  const autoId = useId();
  const controlId = id ?? autoId;
  const [uncontrolledChecked, setUncontrolledChecked] = useState<boolean>(defaultChecked);
  const isControlled = checked !== undefined;
  const currentState: boolean | 'indeterminate' = isControlled ? checked : uncontrolledChecked;
  const isChecked = currentState === true;
  const isIndeterminate = currentState === 'indeterminate';
  const isActive = isChecked || isIndeterminate;

  const handleToggle = () => {
    if (disabled) return;
    const nextChecked = isIndeterminate ? true : !isChecked;
    if (!isControlled) {
      setUncontrolledChecked(nextChecked);
    }
    onCheckedChange?.(nextChecked);
  };

  const resolvedAriaLabel = ariaLabelProp ?? ariaLabel ?? (typeof label === 'string' ? label : undefined);

  const button = (
    <button
      id={controlId}
      type="button"
      role="checkbox"
      data-slot="checkbox"
      data-state={isIndeterminate ? 'indeterminate' : isChecked ? 'checked' : 'unchecked'}
      aria-checked={isIndeterminate ? 'mixed' : isChecked}
      aria-label={resolvedAriaLabel}
      disabled={disabled}
      onClick={handleToggle}
      className={cn(
        'inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border shadow-xs transition-[color,background-color,border-color,box-shadow] outline-none',
        'focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50',
        'disabled:cursor-not-allowed disabled:opacity-50',
        isActive
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-input bg-background text-transparent hover:border-primary/60 dark:bg-input/30',
        !label && !description && className,
      )}
    >
      {isIndeterminate ? (
        <Minus className="size-3" strokeWidth={2.75} />
      ) : isChecked ? (
        <Check className="size-3" strokeWidth={2.75} />
      ) : null}
    </button>
  );

  if (!label && !description) {
    return button;
  }

  return (
    <div className={cn('inline-flex items-start gap-2', disabled && 'cursor-not-allowed opacity-60', className)}>
      <span className="mt-0.5 inline-flex">{button}</span>
      <label
        htmlFor={controlId}
        className={cn('flex flex-col gap-0.5 select-none', disabled ? 'cursor-not-allowed' : 'cursor-pointer')}
      >
        {label !== undefined && <span className="text-xs leading-snug font-medium text-foreground">{label}</span>}
        {description !== undefined && <span className="text-[11px] leading-snug text-muted-foreground">{description}</span>}
      </label>
    </div>
  );
}

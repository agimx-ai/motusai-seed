import * as RadixSwitch from '@radix-ui/react-switch';
import type { ComponentProps } from 'react';
import { cn } from './utils';

export type SwitchProps = ComponentProps<typeof RadixSwitch.Root> & {
  ariaLabel?: string;
};

export function Switch({ className, ariaLabel, 'aria-label': ariaLabelAttr, ...rest }: SwitchProps) {
  return (
    <RadixSwitch.Root
      data-slot="switch"
      aria-label={ariaLabelAttr ?? ariaLabel}
      className={cn(
        'peer inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors outline-none',
        'focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50',
        'data-[state=checked]:bg-primary data-[state=unchecked]:bg-input',
        className,
      )}
      {...rest}
    >
      <RadixSwitch.Thumb
        data-slot="switch-thumb"
        className={cn(
          'pointer-events-none block size-4 rounded-full bg-background shadow-sm transition-transform',
          'data-[state=checked]:translate-x-4 data-[state=unchecked]:translate-x-0',
        )}
      />
    </RadixSwitch.Root>
  );
}

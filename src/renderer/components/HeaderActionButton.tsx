import { RotateCw } from 'lucide-react';
import { forwardRef, type ComponentProps } from 'react';
import { Button, cn } from '@motus-ai/seed-sdk/react';

export const HeaderActionButton = forwardRef<
  HTMLButtonElement,
  ComponentProps<typeof Button> & { compact?: boolean }
>(function HeaderActionButton({ className, compact = false, variant = 'ghost', ...props }, ref) {
  const isWindows = window.motusWindow.platform === 'win32';
  return (
    <Button
      ref={ref}
      variant={variant}
      size="icon"
      className={cn(
        'text-muted-foreground hover:text-foreground [-webkit-app-region:no-drag]',
        compact ? 'size-7' : isWindows ? 'size-8' : 'size-9',
        className,
      )}
      {...props}
    />
  );
});

export const HeaderRefreshButton = forwardRef<
  HTMLButtonElement,
  Omit<ComponentProps<typeof HeaderActionButton>, 'children'> & {
    label: string;
    refreshing: boolean;
  }
>(function HeaderRefreshButton({ label, refreshing, onClick, ...props }, ref) {
  return (
    <HeaderActionButton
      ref={ref}
      aria-label={label}
      disabled={refreshing}
      onClick={onClick}
      {...props}
    >
      <RotateCw size={18} className={refreshing ? 'seed-full-motion:animate-spin' : undefined} aria-hidden="true" />
    </HeaderActionButton>
  );
});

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

export function HeaderRefreshButton({
  label,
  refreshing,
  onClick,
}: {
  label: string;
  refreshing: boolean;
  onClick: () => void;
}) {
  return (
    <HeaderActionButton aria-label={label} disabled={refreshing} onClick={onClick}>
      <RotateCw size={18} className={refreshing ? 'seed-full-motion:animate-spin' : undefined} aria-hidden="true" />
    </HeaderActionButton>
  );
}

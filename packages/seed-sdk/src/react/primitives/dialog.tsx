import * as RadixDialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { useSeedUiI18n } from '../i18n/index';
import { usePluginStyleScope } from '../style-scope';
import { cn } from './utils';

export const DialogRoot = RadixDialog.Root;
export const DialogTrigger = RadixDialog.Trigger;
export const DialogClose = RadixDialog.Close;

export function DialogHeader({ className, ...rest }: ComponentProps<'div'>) {
  return <div data-slot="dialog-header" className={cn('flex flex-col gap-1.5 text-left', className)} {...rest} />;
}

export function DialogFooter({ className, ...rest }: ComponentProps<'div'>) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn('flex flex-col-reverse gap-2 sm:flex-row sm:justify-end', className)}
      {...rest}
    />
  );
}

export function DialogTitle({ className, ...rest }: ComponentProps<typeof RadixDialog.Title>) {
  return (
    <RadixDialog.Title
      data-slot="dialog-title"
      className={cn('text-base font-semibold tracking-tight text-foreground', className)}
      {...rest}
    />
  );
}

export function DialogDescription({ className, ...rest }: ComponentProps<typeof RadixDialog.Description>) {
  return (
    <RadixDialog.Description
      data-slot="dialog-description"
      className={cn('text-xs text-muted-foreground', className)}
      {...rest}
    />
  );
}

export function DialogContent({
  className,
  children,
  hideClose = false,
  ...rest
}: ComponentProps<typeof RadixDialog.Content> & { hideClose?: boolean }) {
  const scope = usePluginStyleScope();
  const { t } = useSeedUiI18n();
  return (
    <RadixDialog.Portal>
      <RadixDialog.Overlay
        data-plugin-view-portal={scope}
        className="seed-dialog-overlay fixed inset-0 z-50"
      />
      <RadixDialog.Content
        data-slot="dialog-content"
        data-plugin-view-portal={scope}
        className={cn(
          'seed-dialog-content fixed top-1/2 left-1/2 z-50 flex max-h-[88vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[18px] bg-card text-foreground outline-none',
          className,
        )}
        {...rest}
      >
        {children}
        {!hideClose && (
          <RadixDialog.Close
            aria-label={t('dialog.closeAria')}
            className="absolute top-4 right-4 grid size-7 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground"
          >
            <X size={15} />
          </RadixDialog.Close>
        )}
      </RadixDialog.Content>
    </RadixDialog.Portal>
  );
}

/**
 * Convenience modal wrapper backed by Radix Dialog (focus trap, Escape, ARIA).
 */
export function Dialog({
  open,
  onOpenChange,
  onClose,
  title,
  description,
  widthClass = 'max-w-lg',
  footer,
  hideClose = false,
  children,
}: {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  onClose?: () => void;
  title?: ReactNode;
  description?: ReactNode;
  widthClass?: string;
  footer?: ReactNode;
  hideClose?: boolean;
  children: ReactNode;
}) {
  const handleOpenChange = (next: boolean) => {
    onOpenChange?.(next);
    if (!next) onClose?.();
  };

  return (
    <RadixDialog.Root open={open} onOpenChange={handleOpenChange}>
      <DialogContent className={widthClass} hideClose={hideClose}>
        {title !== undefined && (
          <div className="px-5 pt-5 pr-12 pb-3">
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription className="mt-1">{description}</DialogDescription>}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-1">{children}</div>
        {footer && (
          <div className="flex items-center justify-end gap-2 px-5 pt-4 pb-5">{footer}</div>
        )}
      </DialogContent>
    </RadixDialog.Root>
  );
}

import * as RadixDialog from '@radix-ui/react-dialog';
import { AlertTriangle, Info, Loader2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSeedUiI18n } from '../i18n/index';
import { usePluginStyleScope } from '../style-scope';
import { Button } from './button';
import { cn } from './utils';

export type AlertDialogProps = {
  open: boolean;
  onOpenChange?: (open: boolean) => void;
  onClose?: () => void;
  title: ReactNode;
  description?: ReactNode;
  confirmText?: string;
  cancelText?: string;
  variant?: 'default' | 'destructive';
  loading?: boolean;
  onConfirm?: () => void | Promise<void>;
  children?: ReactNode;
  className?: string;
};

/**
 * Confirmation modal using `role="alertdialog"`, focus trapping, and async-safe loading guard.
 */
export function AlertDialog({
  open,
  onOpenChange,
  onClose,
  title,
  description,
  confirmText,
  cancelText,
  variant = 'default',
  loading = false,
  onConfirm,
  children,
  className,
}: AlertDialogProps) {
  const scope = usePluginStyleScope();
  const { t } = useSeedUiI18n();
  const resolvedConfirmText = confirmText ?? t('alertDialog.confirm');
  const resolvedCancelText = cancelText ?? t('alertDialog.cancel');
  const [pending, setPending] = useState(false);
  const busy = loading || pending;

  const closeDialog = () => {
    if (busy) return;
    onOpenChange?.(false);
    onClose?.();
  };

  const handleOpenChange = (next: boolean) => {
    if (!next && busy) return;
    onOpenChange?.(next);
    if (!next) onClose?.();
  };

  const handleConfirm = async () => {
    if (busy) return;
    if (!onConfirm) {
      closeDialog();
      return;
    }
    const result = onConfirm();
    if (result && typeof (result as Promise<unknown>).then === 'function') {
      setPending(true);
      try {
        await result;
        onOpenChange?.(false);
        onClose?.();
      } finally {
        setPending(false);
      }
      return;
    }
    onOpenChange?.(false);
    onClose?.();
  };

  return (
    <RadixDialog.Root open={open} onOpenChange={handleOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay
          data-plugin-view-portal={scope}
          className="seed-dialog-overlay fixed inset-0 z-50"
        />
        <RadixDialog.Content
          role="alertdialog"
          data-slot="alert-dialog-content"
          data-plugin-view-portal={scope}
          onEscapeKeyDown={(e) => {
            if (busy) e.preventDefault();
          }}
          onPointerDownOutside={(e) => {
            if (busy) e.preventDefault();
          }}
          className={cn(
            'seed-dialog-content fixed top-1/2 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-[420px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[18px] bg-card text-foreground outline-none',
            className,
          )}
        >
          <div className="flex items-start gap-3.5 px-5 pt-5 pb-2">
            <span
              className={cn(
                'mt-0.5 inline-flex size-9 shrink-0 items-center justify-center rounded-[10px]',
                variant === 'destructive'
                  ? 'bg-destructive/10 text-destructive'
                  : 'bg-muted/80 text-foreground',
              )}
              aria-hidden="true"
            >
              {variant === 'destructive' ? <AlertTriangle className="size-4" /> : <Info className="size-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <RadixDialog.Title className="text-[15px] leading-snug font-semibold tracking-tight text-foreground">
                {title}
              </RadixDialog.Title>
              {description && (
                <RadixDialog.Description className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
                  {description}
                </RadixDialog.Description>
              )}
              {children && <div className="mt-3 text-xs text-foreground">{children}</div>}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 px-5 pt-4 pb-5">
            <Button
              variant="outline"
              size="sm"
              className="h-[33px] rounded-[9px] px-[15px]"
              disabled={busy}
              onClick={closeDialog}
            >
              {resolvedCancelText}
            </Button>
            <Button
              variant={variant === 'destructive' ? 'destructive' : 'default'}
              size="sm"
              className="h-[33px] rounded-[9px] px-[15px]"
              disabled={busy}
              onClick={handleConfirm}
            >
              {busy && <Loader2 className="size-3.5 animate-spin" />}
              {resolvedConfirmText}
            </Button>
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

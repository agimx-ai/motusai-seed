import { Loader2, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
} from '@motus-ai/seed-sdk/react';

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  icon?: ReactNode;
  description?: string;
  confirmLabel: string;
  cancelLabel: string;
  tone?: 'primary' | 'danger';
  busy?: boolean;
  confirmDisabled?: boolean;
  busyActionLabel?: string;
  busyActionDisabled?: boolean;
  hideCancel?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
  onBusyAction?: () => void;
};

export function ConfirmDialog({
  open,
  title,
  icon,
  description,
  confirmLabel,
  cancelLabel,
  tone = 'primary',
  busy = false,
  confirmDisabled = false,
  busyActionLabel,
  busyActionDisabled = false,
  hideCancel = false,
  children,
  onConfirm,
  onCancel,
  onBusyAction,
}: ConfirmDialogProps) {
  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
    >
      <DialogContent
        role="alertdialog"
        hideClose
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
        className="max-w-[400px] gap-0 p-5"
      >
        <div className={description ? 'flex items-start gap-3' : 'flex items-center gap-3'}>
          {icon != null ? (
            <span className="shrink-0" aria-hidden="true">
              {icon}
            </span>
          ) : (
            <span
              className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-muted/80 text-foreground"
              aria-hidden="true"
            >
              <ShieldCheck size={17} strokeWidth={1.8} />
            </span>
          )}
          <div className={description ? 'min-w-0 pt-0.5' : 'min-w-0'}>
            <DialogTitle className="text-[15px]">{title}</DialogTitle>
            {description && (
              <DialogDescription className="mt-1 text-xs leading-5">{description}</DialogDescription>
            )}
          </div>
        </div>
        {children && (
          <div className="mt-4 rounded-[12px] border border-border/60 bg-muted/35 px-3.5 py-3 text-xs leading-5">{children}</div>
        )}
        <div className="mt-5 flex justify-end gap-2">
          {busy && onBusyAction ? (
            <Button
              variant="destructive"
              size="sm"
              className="h-[33px] rounded-[9px] px-[15px]"
              disabled={busyActionDisabled}
              onClick={onBusyAction}
            >
              {busyActionLabel || cancelLabel}
            </Button>
          ) : (
            <>
              {!hideCancel && (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-[33px] rounded-[9px] px-[15px]"
                  disabled={busy}
                  onClick={onCancel}
                >
                  {cancelLabel}
                </Button>
              )}
              <Button
                variant={tone === 'danger' ? 'destructive' : 'default'}
                size="sm"
                className="h-[33px] rounded-[9px] px-[15px]"
                disabled={busy || confirmDisabled}
                onClick={onConfirm}
              >
                {busy && <Loader2 size={13} className="animate-spin" />}
                <span>{confirmLabel}</span>
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </DialogRoot>
  );
}

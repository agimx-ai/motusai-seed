import { Check, Copy, FileArchive } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@motus-ai/seed-sdk/react';
import type { TerminalLogUploadProgress, TerminalLogUploadRange } from '../../shared/contracts';
import { ConfirmDialog } from './ConfirmDialog';

export type DiagnosticPackageMode = 'upload' | 'export';

function defaultUploadRange(): TerminalLogUploadRange {
  return { days: 1 };
}

function formatBytes(value: number) {
  if (value < 1_024) return `${value} B`;
  if (value < 1_048_576) return `${(value / 1_024).toFixed(1)} KB`;
  return `${(value / 1_048_576).toFixed(1)} MB`;
}

/**
 * Shared dialog for uploading or exporting Seed diagnostic packages.
 */
export function DiagnosticPackageDialog({
  open,
  mode,
  uploading,
  exporting = false,
  uploadProgress,
  onClose,
  onUploadLogs,
  onExportLogs,
  onCancelUploadLogs,
}: {
  open: boolean;
  mode: DiagnosticPackageMode;
  uploading: boolean;
  exporting?: boolean;
  uploadProgress: TerminalLogUploadProgress | null;
  onClose: () => void;
  onUploadLogs: (range: TerminalLogUploadRange) => Promise<unknown>;
  onExportLogs?: (range: TerminalLogUploadRange) => Promise<unknown>;
  onCancelUploadLogs: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [uploadRange, setUploadRange] = useState<TerminalLogUploadRange>(defaultUploadRange);
  const [completedUploadId, setCompletedUploadId] = useState<string | null>(null);
  const [copiedUploadId, setCopiedUploadId] = useState(false);
  const [cancellingUpload, setCancellingUpload] = useState(false);
  const prevOpenRef = useRef(open);
  const prevModeRef = useRef(mode);
  const dialogBusy = mode === 'upload' ? uploading : exporting;
  const uploadRangeOptions: Array<{ value: '1' | '3' | '7'; label: string }> = ([1, 3, 7] as const).map((days) => ({
    value: String(days) as '1' | '3' | '7',
    label: t('activity.uploadRangeDays', { count: days }),
  }));

  useEffect(() => {
    const opening = open && !prevOpenRef.current;
    const modeChangedWhileOpen = open && prevModeRef.current !== mode;
    prevOpenRef.current = open;
    prevModeRef.current = mode;
    if ((opening || modeChangedWhileOpen) && !dialogBusy) {
      setUploadRange(defaultUploadRange());
      setCompletedUploadId(null);
      setCopiedUploadId(false);
      setCancellingUpload(false);
    }
  }, [dialogBusy, mode, open]);

  const handleCopyUploadId = async () => {
    if (!completedUploadId) return;
    try {
      if (typeof window.motusWindow?.copyText === 'function') {
        await window.motusWindow.copyText(completedUploadId);
      } else {
        await navigator.clipboard.writeText(completedUploadId);
      }
      setCopiedUploadId(true);
      setTimeout(() => setCopiedUploadId(false), 1800);
    } catch {
      toast.error(t('common.copyFailed', '复制失败'));
    }
  };

  const closeDialog = () => {
    setCompletedUploadId(null);
    onClose();
  };

  return (
    <ConfirmDialog
      busy={dialogBusy}
      busyActionDisabled={
        mode === 'upload' &&
        (cancellingUpload || uploadProgress?.phase === 'completing' || uploadProgress?.phase === 'completed')
      }
      busyActionLabel={
        uploadProgress?.phase === 'completing' || uploadProgress?.phase === 'completed'
          ? t('activity.completingUpload')
          : cancellingUpload
            ? t('activity.cancellingUpload')
            : t('activity.cancelUpload')
      }
      cancelLabel={t('common.cancel')}
      hideCancel={Boolean(completedUploadId)}
      confirmLabel={
        completedUploadId
          ? t('activity.done')
          : mode === 'export'
            ? t('activity.exportLogs')
            : t('activity.uploadLogs')
      }
      description={
        completedUploadId
          ? t('activity.uploadCompletedDescription')
          : mode === 'export'
            ? t('activity.exportLogsDescription')
            : t('activity.uploadLogsDescription')
      }
      onCancel={closeDialog}
      onBusyAction={
        mode === 'upload'
          ? () => {
              setCancellingUpload(true);
              void onCancelUploadLogs().then((cancelled) => {
                if (!cancelled) setCancellingUpload(false);
              });
            }
          : undefined
      }
      onConfirm={() => {
        if (completedUploadId) {
          closeDialog();
          return;
        }
        if (mode === 'export' && onExportLogs) {
          void onExportLogs(uploadRange).finally(() => {
            onClose();
          });
          return;
        }
        void onUploadLogs(uploadRange)
          .then((result) => {
            const uploadId =
              result && typeof result === 'object' && typeof (result as { uploadId?: unknown }).uploadId === 'string'
                ? (result as { uploadId: string }).uploadId
                : null;
            if (uploadId) {
              setCompletedUploadId(uploadId);
            } else {
              onClose();
            }
          })
          .catch(() => {
            onClose();
          })
          .finally(() => {
            setCancellingUpload(false);
          });
      }}
      open={open}
      title={
        completedUploadId
          ? t('activity.uploadCompletedTitle')
          : mode === 'export'
            ? t('activity.exportLogsTitle')
            : t('activity.uploadLogsTitle')
      }
      icon={
        <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-muted text-foreground">
          {completedUploadId ? (
            <Check size={17} strokeWidth={1.8} />
          ) : (
            <FileArchive size={17} strokeWidth={1.8} />
          )}
        </span>
      }
    >
      {completedUploadId ? (
        <div className="space-y-1.5">
          <div className="text-[11px] text-muted-foreground">{t('activity.uploadIdLabel')}</div>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 flex-1 truncate font-mono text-[12px] font-medium text-foreground select-all">
              {completedUploadId}
            </div>
            <Button className="shrink-0" type="button" variant="outline" size="sm" onClick={() => void handleCopyUploadId()}>
              {copiedUploadId ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedUploadId ? t('activity.uploadIdCopied') : t('activity.copyUploadId')}</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          <div className="flex items-center justify-between gap-4">
            <span className="text-muted-foreground">{t('activity.uploadRange')}</span>
            <Select
              disabled={dialogBusy}
              value={String(uploadRange.days) as '1' | '3' | '7'}
              onValueChange={(days) => setUploadRange((prev) => ({ ...prev, days: Number(days) as 1 | 3 | 7 }))}
            >
              <SelectTrigger size="sm" aria-label={t('activity.uploadRange')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                {uploadRangeOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {mode === 'upload' && uploading && (
            <div aria-live="polite" className="grid gap-1.5">
              <div className="flex items-center justify-between text-muted-foreground">
                <span>
                  {t(`activity.uploadPhase.${uploadProgress?.phase || 'preparing'}`)}
                  {uploadProgress?.total
                    ? ` · ${formatBytes(uploadProgress.transferred)} / ${formatBytes(uploadProgress.total)}`
                    : ''}
                </span>
                <span className="tabular-nums text-foreground">{uploadProgress?.percent ?? 0}%</span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-border/70">
                <div
                  className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
                  style={{ width: `${uploadProgress?.percent ?? 0}%` }}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </ConfirmDialog>
  );
}

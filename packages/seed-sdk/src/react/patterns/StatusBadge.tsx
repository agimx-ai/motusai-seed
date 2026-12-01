import { CircleAlert, CircleCheck, CircleX, Clock, Info, Loader } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '../primitives/badge';
import { cn } from '../primitives/utils';
import { useSeedUiI18n } from '../i18n/index';

export type SemanticStatus =
  | 'connected'
  | 'failed'
  | 'untested'
  | 'readonly'
  | 'ok'
  | 'denied'
  | 'error'
  | 'active'
  | 'disabled'
  | 'published'
  | 'available'
  | 'planned'
  | 'pending'
  | 'info'
  | 'success'
  | 'warning'
  | 'danger'
  | 'neutral';

type StatusTone = 'plain' | 'info' | 'success' | 'warning' | 'error' | 'clock' | 'pending';

const STATUS_MAP: Record<SemanticStatus, { labelKey: string; tone: StatusTone }> = {
  connected: { labelKey: 'statusBadge.connected', tone: 'success' },
  failed: { labelKey: 'statusBadge.failed', tone: 'error' },
  untested: { labelKey: 'statusBadge.untested', tone: 'clock' },
  readonly: { labelKey: 'statusBadge.readonly', tone: 'plain' },
  ok: { labelKey: 'statusBadge.ok', tone: 'success' },
  denied: { labelKey: 'statusBadge.denied', tone: 'warning' },
  error: { labelKey: 'statusBadge.error', tone: 'error' },
  active: { labelKey: 'statusBadge.active', tone: 'success' },
  disabled: { labelKey: 'statusBadge.disabled', tone: 'error' },
  published: { labelKey: 'statusBadge.published', tone: 'success' },
  available: { labelKey: 'statusBadge.available', tone: 'success' },
  planned: { labelKey: 'statusBadge.planned', tone: 'clock' },
  pending: { labelKey: 'statusBadge.pending', tone: 'pending' },
  info: { labelKey: 'statusBadge.info', tone: 'info' },
  success: { labelKey: 'statusBadge.success', tone: 'success' },
  warning: { labelKey: 'statusBadge.warning', tone: 'warning' },
  danger: { labelKey: 'statusBadge.danger', tone: 'error' },
  neutral: { labelKey: 'statusBadge.neutral', tone: 'plain' },
};

function renderToneIcon(tone: StatusTone) {
  switch (tone) {
    case 'success':
      return <CircleCheck className="size-3.5 shrink-0 fill-emerald-500 text-white dark:fill-emerald-400 dark:text-background" />;
    case 'info':
      return <Info className="size-3.5 shrink-0 text-sky-500 dark:text-sky-400" />;
    case 'warning':
      return <CircleAlert className="size-3.5 shrink-0 text-amber-500 dark:text-amber-400" />;
    case 'error':
      return <CircleX className="size-3.5 shrink-0 fill-red-500 text-white dark:fill-red-400 dark:text-background" />;
    case 'clock':
      return <Clock className="size-3.5 shrink-0 text-muted-foreground" />;
    case 'pending':
      return <Loader className="size-3.5 shrink-0 animate-spin text-muted-foreground" />;
    case 'plain':
    default:
      return null;
  }
}

/**
 * Studio Admin signature status pill:
 * neutral outline capsule + muted foreground text + semantic color only on the leading icon.
 */
export function StatusBadge({
  status = 'neutral',
  label,
  children,
  title,
  className,
}: {
  status?: SemanticStatus;
  label?: ReactNode;
  children?: ReactNode;
  title?: string;
  className?: string;
}) {
  const { t } = useSeedUiI18n();
  const cfg = STATUS_MAP[status] ?? STATUS_MAP.neutral;
  return (
    <Badge
      variant="outline"
      title={title}
      className={cn(
        'gap-1.5 rounded-full border-border bg-background px-2.5 py-0.5 font-normal text-muted-foreground shadow-none',
        className,
      )}
    >
      {renderToneIcon(cfg.tone)}
      <span>{children ?? label ?? t(cfg.labelKey)}</span>
    </Badge>
  );
}

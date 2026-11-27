import { CircleAlert, CircleCheck, CircleX, Clock, Info, Loader } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '../primitives/badge';
import { cn } from '../primitives/utils';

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

const STATUS_MAP: Record<SemanticStatus, { label: string; tone: StatusTone }> = {
  connected: { label: '已连通', tone: 'success' },
  failed: { label: '连接失败', tone: 'error' },
  untested: { label: '未测试', tone: 'clock' },
  readonly: { label: '只读保护', tone: 'plain' },
  ok: { label: '通过', tone: 'success' },
  denied: { label: '已拦截', tone: 'warning' },
  error: { label: '异常', tone: 'error' },
  active: { label: '启用', tone: 'success' },
  disabled: { label: '已停用', tone: 'error' },
  published: { label: '已发布', tone: 'success' },
  available: { label: '可用', tone: 'success' },
  planned: { label: '规划中', tone: 'clock' },
  pending: { label: '处理中', tone: 'pending' },
  info: { label: '进行中', tone: 'info' },
  success: { label: '正常', tone: 'success' },
  warning: { label: '注意', tone: 'warning' },
  danger: { label: '异常', tone: 'error' },
  neutral: { label: '未配置', tone: 'plain' },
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
      <span>{children ?? label ?? cfg.label}</span>
    </Badge>
  );
}

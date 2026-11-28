import type { AriaRole, ReactNode } from 'react';
import { cn } from '../primitives/utils';

export function EmptyState({
  icon,
  title,
  description,
  action,
  role,
  className,
}: {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  role?: AriaRole;
  className?: string;
}) {
  return (
    <div
      role={role}
      className={cn(
        'flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/20 px-6 py-12 text-center',
        className,
      )}
    >
      {icon && (
        <div className="mb-3 grid size-10 place-items-center rounded-lg border border-border bg-background text-muted-foreground">
          {icon}
        </div>
      )}
      <div className="text-sm font-medium text-foreground">{title}</div>
      {description && <p className="mt-1 max-w-md text-xs text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

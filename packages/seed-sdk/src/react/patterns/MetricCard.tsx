import type { ReactNode } from 'react';
import { Card, CardAction, CardDescription, CardFooter, CardHeader, CardTitle } from '../primitives/card';
import { cn } from '../primitives/utils';

export function MetricCard({
  label,
  value,
  badge,
  footerTitle,
  footerSubtitle,
  className,
}: {
  label: string;
  value: ReactNode;
  badge?: ReactNode;
  footerTitle?: ReactNode;
  footerSubtitle?: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn('bg-gradient-to-t from-primary/[0.03] to-card', className)}>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        <CardTitle className="text-3xl font-semibold tabular-nums">{value}</CardTitle>
        {badge && <CardAction>{badge}</CardAction>}
      </CardHeader>
      {(footerTitle || footerSubtitle) && (
        <CardFooter className="flex-col items-start gap-0.5">
          {footerTitle && <div className="font-medium text-foreground">{footerTitle}</div>}
          {footerSubtitle && <div>{footerSubtitle}</div>}
        </CardFooter>
      )}
    </Card>
  );
}

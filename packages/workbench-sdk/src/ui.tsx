import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

export function WorkbenchPage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('mx-auto flex w-full max-w-[1280px] flex-col gap-5 px-6 py-5 text-foreground', className)}>
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  badge,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="m-0 text-[20px] font-semibold tracking-tight text-foreground">{title}</h1>
          {badge}
        </div>
        {description && <p className="m-0 text-[13px] text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('space-y-3', className)}>
      {(title || description || actions) && (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            {title && <h2 className="m-0 text-[15px] font-medium text-foreground">{title}</h2>}
            {description && <p className="m-0 mt-0.5 text-[12px] text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function Card({
  children,
  className,
  padded = true,
}: {
  children: ReactNode;
  className?: string;
  padded?: boolean;
}) {
  return (
    <div className={cx('rounded-xl border border-border bg-card text-foreground', padded && 'p-4', className)}>
      {children}
    </div>
  );
}

export function StatGrid({ children, columns = 4 }: { children: ReactNode; columns?: 2 | 3 | 4 }) {
  const grid =
    columns === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : columns === 3
        ? 'grid-cols-1 sm:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4';
  return <div className={cx('grid gap-3', grid)}>{children}</div>;
}

export function MetricCard({
  label,
  value,
  delta,
  tone = 'neutral',
  hint,
}: {
  label: string;
  value: string | number;
  delta?: string;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
  hint?: string;
}) {
  const deltaClass =
    tone === 'positive'
      ? 'text-emerald-600 dark:text-emerald-400'
      : tone === 'warning'
        ? 'text-amber-600 dark:text-amber-400'
        : tone === 'danger'
          ? 'text-danger'
          : 'text-muted-foreground';
  return (
    <Card className="space-y-1.5">
      <div className="text-[12px] font-medium text-muted-foreground">{label}</div>
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-[24px] font-semibold tabular-nums tracking-tight text-foreground">{value}</div>
        {delta && <span className={cx('text-[12px] font-medium', deltaClass)}>{delta}</span>}
      </div>
      {hint && <div className="text-[11px] text-muted-foreground">{hint}</div>}
    </Card>
  );
}

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode;
  tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger';
  className?: string;
}) {
  const styles =
    tone === 'accent'
      ? 'bg-accent/15 text-accent border-accent/30'
      : tone === 'success'
        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
        : tone === 'warning'
          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30'
          : tone === 'danger'
            ? 'bg-danger/15 text-danger border-danger/30'
            : 'bg-muted text-muted-foreground border-border';
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4',
        styles,
        className,
      )}
    >
      {children}
    </span>
  );
}

export function StatusDot({ tone = 'neutral' }: { tone?: 'neutral' | 'success' | 'warning' | 'danger' }) {
  const color =
    tone === 'success'
      ? 'bg-emerald-500'
      : tone === 'warning'
        ? 'bg-amber-500'
        : tone === 'danger'
          ? 'bg-danger'
          : 'bg-muted-foreground';
  return <span className={cx('inline-block h-2 w-2 rounded-full', color)} aria-hidden="true" />;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}) {
  const variants = {
    primary: 'bg-accent text-accent-foreground border-transparent hover:opacity-90',
    secondary: 'bg-card text-foreground border-border hover:bg-muted',
    ghost: 'bg-transparent text-muted-foreground border-transparent hover:bg-muted hover:text-foreground',
    danger: 'bg-danger/10 text-danger border-danger/30 hover:bg-danger/20',
  };
  const sizes = {
    sm: 'h-7 px-2.5 text-[12px] rounded-lg',
    md: 'h-8 px-3 text-[13px] rounded-lg',
  };
  return (
    <button
      type="button"
      {...props}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 border font-medium transition disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
    />
  );
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      {...props}
      className={cx(
        'h-8 w-full rounded-lg border border-border bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none',
        className,
      )}
    />
  );
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={cx(
        'w-full rounded-lg border border-border bg-background px-2.5 py-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:border-accent focus:outline-none',
        className,
      )}
    />
  );
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cx(
        'h-8 rounded-lg border border-border bg-background px-2.5 text-[13px] text-foreground focus:border-accent focus:outline-none',
        className,
      )}
    />
  );
}

export function FormField({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="grid gap-1 text-[12px]">
      <span className="font-medium text-foreground">{label}</span>
      {children}
      {error ? (
        <span className="text-[11px] text-danger">{error}</span>
      ) : hint ? (
        <span className="text-[11px] text-muted-foreground">{hint}</span>
      ) : null}
    </label>
  );
}

export function FilterBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3', className)}>
      {children}
    </div>
  );
}

export function Tabs({
  items,
  value,
  onChange,
}: {
  items: Array<{ id: string; label: string; badge?: string | number }>;
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-border bg-muted/40 p-1" role="tablist">
      {items.map((item) => {
        const active = item.id === value;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.id)}
            className={cx(
              'inline-flex h-7 items-center gap-1.5 rounded-lg px-3 text-[12px] font-medium transition',
              active ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            <span>{item.label}</span>
            {item.badge !== undefined && <span className="text-[11px] opacity-75">{item.badge}</span>}
          </button>
        );
      })}
    </div>
  );
}

export type DataTableColumn<TRow> = {
  key: string;
  header: string;
  align?: 'left' | 'right';
  render?: (row: TRow) => ReactNode;
};

export function DataTable<TRow extends Record<string, unknown>>({
  columns,
  rows,
  rowKey,
  onRowClick,
  empty,
}: {
  columns: Array<DataTableColumn<TRow>>;
  rows: TRow[];
  rowKey?: (row: TRow, index: number) => string;
  onRowClick?: (row: TRow) => void;
  empty?: ReactNode;
}) {
  if (!rows.length) {
    return (
      <Card>
        {empty ?? <EmptyState title="暂无数据" description="当前筛选条件下没有可展示的记录。" />}
      </Card>
    );
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card">
      <table className="w-full border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-border bg-muted/40 text-[12px] text-muted-foreground">
            {columns.map((column) => (
              <th
                key={column.key}
                className={cx('px-3.5 py-2.5 font-medium', column.align === 'right' && 'text-right')}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr
              key={rowKey ? rowKey(row, index) : String(row.id ?? index)}
              onClick={onRowClick ? () => onRowClick(row) : undefined}
              className={cx(
                'border-b border-border last:border-b-0',
                onRowClick && 'cursor-pointer hover:bg-muted/40',
              )}
            >
              {columns.map((column) => (
                <td
                  key={column.key}
                  className={cx('px-3.5 py-2.5 align-middle text-foreground', column.align === 'right' && 'text-right tabular-nums')}
                >
                  {column.render ? column.render(row) : String(row[column.key] ?? '—')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
      <div className="text-[14px] font-medium text-foreground">{title}</div>
      {description && <p className="m-0 max-w-md text-[12px] text-muted-foreground">{description}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Alert({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  title?: string;
  children: ReactNode;
}) {
  const styles =
    tone === 'danger'
      ? 'border-danger/30 bg-danger/10 text-danger'
      : tone === 'warning'
        ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
        : tone === 'success'
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : 'border-border bg-muted/50 text-foreground';
  return (
    <div role="status" className={cx('rounded-xl border px-3.5 py-2.5 text-[12px] leading-5', styles)}>
      {title && <div className="font-medium">{title}</div>}
      <div>{children}</div>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-lg bg-muted', className ?? 'h-5 w-full')} />;
}

export function Dialog({
  open,
  title,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-lg rounded-2xl border border-border bg-card p-5 shadow-xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="m-0 text-[15px] font-semibold text-foreground">{title}</h3>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">
            ×
          </Button>
        </div>
        <div className="space-y-3">{children}</div>
        {footer && <div className="mt-4 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/35" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex h-full w-full max-w-md flex-col border-l border-border bg-card p-5 shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
          <h3 className="m-0 text-[15px] font-semibold text-foreground">{title}</h3>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close">
            ×
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-auto space-y-4">{children}</div>
      </aside>
    </div>
  );
}

export function SplitPane({
  sidebar,
  main,
  sidebarWidth = 280,
}: {
  sidebar: ReactNode;
  main: ReactNode;
  sidebarWidth?: number;
}) {
  return (
    <div className="grid gap-4 lg:grid-cols-[var(--split-w)_minmax(0,1fr)]" style={{ ['--split-w' as string]: `${sidebarWidth}px` }}>
      <div className="min-w-0">{sidebar}</div>
      <div className="min-w-0">{main}</div>
    </div>
  );
}

export function KeyValueList({ items }: { items: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="m-0 divide-y divide-border text-[13px]">
      {items.map((item) => (
        <div key={item.label} className="flex items-start justify-between gap-3 py-2">
          <dt className="shrink-0 text-muted-foreground">{item.label}</dt>
          <dd className="m-0 text-right font-medium text-foreground">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SimpleBarChart({
  data,
  unit = '',
}: {
  data: Array<{ label: string; value: number; tone?: 'accent' | 'warning' | 'danger' | 'success' }>;
  unit?: string;
}) {
  const max = Math.max(1, ...data.map((item) => item.value));
  return (
    <div className="space-y-2.5">
      {data.map((item) => {
        const pct = Math.max(2, Math.round((item.value / max) * 100));
        const barColor =
          item.tone === 'danger'
            ? 'bg-danger'
            : item.tone === 'warning'
              ? 'bg-amber-500'
              : item.tone === 'success'
                ? 'bg-emerald-500'
                : 'bg-accent';
        return (
          <div key={item.label} className="space-y-1">
            <div className="flex items-center justify-between text-[12px]">
              <span className="truncate text-foreground">{item.label}</span>
              <span className="tabular-nums text-muted-foreground">
                {item.value}
                {unit}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div className={cx('h-full rounded-full transition-all', barColor)} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

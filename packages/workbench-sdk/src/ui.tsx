import { Children, isValidElement, type ButtonHTMLAttributes, type ComponentProps, type ReactNode, type SelectHTMLAttributes } from 'react';
import {
  AlertDialog,
  Badge as PrimitiveBadge,
  Button as PrimitiveButton,
  Card as PrimitiveCard,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  Combobox,
  DatePicker,
  Dialog as PrimitiveDialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  MonthPicker,
  Pagination,
  Popover,
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  Select as PrimitiveSelect,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Separator,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs as PrimitiveTabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
  badgeVariants,
  buttonVariants,
  cn,
  type AlertDialogProps,
  type BadgeVariant,
  type ButtonProps as PrimitiveButtonProps,
  type CheckboxProps,
  type ComboboxMultipleProps,
  type ComboboxOption,
  type ComboboxProps,
  type ComboboxSingleProps,
  type DatePickerProps,
  type DropdownMenuItemOption,
  type DropdownMenuProps,
  type InputProps,
  type MonthPickerProps,
  type PaginationProps,
  type SwitchProps,
} from '@motus-ai/seed-sdk/primitives';
import {
  BarChart,
  DataTable as StudioDataTable,
  EditorWorkspace,
  EmptyState,
  FilterChipGroup,
  FormSection,
  HealthBar,
  LineChart,
  MetricCard as StudioMetricCard,
  PageHeader as StudioPageHeader,
  PieChart,
  SearchInput,
  SplitExplorer,
  SplitExplorerItem,
  SplitExplorerMain,
  SplitExplorerSidebar,
  StatusBadge,
  type BarChartProps,
  type ChartSeries,
  type ColumnDef,
  type DataTablePaginationConfig,
  type FilterChipOption,
  type HealthBarData,
  type LineChartProps,
  type PieChartDatum,
  type PieChartProps,
  type SemanticStatus,
} from '@motus-ai/seed-sdk/patterns';

// =============================================================================
// Authoritative shadcn/ui New York v4 Primitives & Studio Admin Composite Layer
// =============================================================================

export {
  AlertDialog,
  BarChart,
  badgeVariants,
  buttonVariants,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  cn,
  Combobox,
  DatePicker,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogRoot,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Input,
  Label,
  LineChart,
  MonthPicker,
  Pagination,
  PieChart,
  Popover,
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Separator,
  Skeleton,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
  EditorWorkspace,
  EmptyState,
  FilterChipGroup,
  FormSection,
  HealthBar,
  SearchInput,
  SplitExplorer,
  SplitExplorerItem,
  SplitExplorerMain,
  SplitExplorerSidebar,
  StatusBadge,
  type AlertDialogProps,
  type BadgeVariant,
  type BarChartProps,
  type ChartSeries,
  type CheckboxProps,
  type ColumnDef,
  type ComboboxMultipleProps,
  type ComboboxOption,
  type ComboboxProps,
  type ComboboxSingleProps,
  type DataTablePaginationConfig,
  type DatePickerProps,
  type DropdownMenuItemOption,
  type DropdownMenuProps,
  type FilterChipOption,
  type HealthBarData,
  type InputProps,
  type LineChartProps,
  type MonthPickerProps,
  type PaginationProps,
  type PieChartDatum,
  type PieChartProps,
  type SemanticStatus,
  type SwitchProps,
};

// =============================================================================
// Studio-Styled Components with Seamless Support for Existing Saved Micro-Apps
// =============================================================================

export type ButtonProps = Omit<PrimitiveButtonProps, 'variant' | 'size'> & {
  variant?: PrimitiveButtonProps['variant'] | 'primary' | 'danger';
  size?: PrimitiveButtonProps['size'] | 'md';
};

export function Button({ variant = 'default', size = 'default', ...props }: ButtonProps) {
  const mappedVariant: PrimitiveButtonProps['variant'] =
    variant === 'primary' ? 'default' : variant === 'danger' ? 'destructive' : variant;
  const mappedSize: PrimitiveButtonProps['size'] = size === 'md' ? 'default' : size;
  return <PrimitiveButton variant={mappedVariant} size={mappedSize} {...props} />;
}

export function Badge({
  tone,
  variant,
  className,
  ...props
}: ComponentProps<typeof PrimitiveBadge> & {
  tone?: 'neutral' | 'accent' | 'primary' | 'success' | 'warning' | 'danger' | 'destructive' | 'info';
}) {
  if (tone && !variant) {
    const toneClass =
      tone === 'accent' || tone === 'primary'
        ? 'border-primary/20 bg-primary/10 text-primary'
        : tone === 'success'
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
          : tone === 'warning'
            ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            : tone === 'danger' || tone === 'destructive'
              ? 'border-destructive/30 bg-destructive/10 text-destructive'
              : tone === 'info'
                ? 'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300'
                : 'border-border bg-secondary text-secondary-foreground';
    return <PrimitiveBadge variant="outline" className={cn(toneClass, className)} {...props} />;
  }
  return <PrimitiveBadge variant={variant} className={className} {...props} />;
}

export function StatusDot({
  tone = 'neutral',
  className,
}: {
  tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'destructive' | 'info';
  className?: string;
}) {
  const color =
    tone === 'success'
      ? 'bg-emerald-500'
      : tone === 'warning'
        ? 'bg-amber-500'
        : tone === 'danger' || tone === 'destructive'
          ? 'bg-destructive'
          : tone === 'info'
            ? 'bg-blue-500'
            : 'bg-muted-foreground';
  return <span className={cn('inline-block size-2 rounded-full', color, className)} aria-hidden="true" />;
}

const CARD_SLOTS = new Set<unknown>([CardHeader, CardContent, CardFooter]);

export function Card({
  padded,
  className,
  children,
  ...props
}: ComponentProps<typeof PrimitiveCard> & { padded?: boolean }) {
  const hasStructuredSlots = Children.toArray(children).some(
    (child) => isValidElement(child) && CARD_SLOTS.has(child.type),
  );
  if (padded === false) {
    return (
      <PrimitiveCard className={cn('gap-0 py-0', className)} {...props}>
        {children}
      </PrimitiveCard>
    );
  }
  if (padded === true || !hasStructuredSlots) {
    return (
      <PrimitiveCard className={cn('gap-4 p-5', className)} {...props}>
        {children}
      </PrimitiveCard>
    );
  }
  return (
    <PrimitiveCard className={className} {...props}>
      {children}
    </PrimitiveCard>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  badge,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  badge?: ReactNode;
  className?: string;
}) {
  return (
    <StudioPageHeader
      title={
        badge ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{title}</span>
            {badge}
          </span>
        ) : (
          title
        )
      }
      description={description}
      actions={actions}
      className={className}
    />
  );
}

export function MetricCard({
  label,
  value,
  badge,
  footerTitle,
  footerSubtitle,
  description,
  hint,
  delta,
  tone = 'neutral',
  className,
}: {
  label: string;
  value: ReactNode;
  badge?: ReactNode;
  footerTitle?: ReactNode;
  footerSubtitle?: ReactNode;
  description?: ReactNode;
  hint?: ReactNode;
  delta?: ReactNode;
  tone?: 'neutral' | 'positive' | 'warning' | 'danger';
  className?: string;
}) {
  const deltaClass =
    tone === 'positive'
      ? 'text-emerald-600 dark:text-emerald-400'
      : tone === 'warning'
        ? 'text-amber-600 dark:text-amber-400'
        : tone === 'danger'
          ? 'text-destructive'
          : 'text-muted-foreground';
  const resolvedBadge =
    badge ?? (delta ? <span className={cn('text-xs font-medium', deltaClass)}>{delta}</span> : undefined);
  return (
    <StudioMetricCard
      label={label}
      value={value}
      badge={resolvedBadge}
      footerTitle={footerTitle}
      footerSubtitle={footerSubtitle ?? description ?? hint}
      className={className}
    />
  );
}

export type DialogProps = Omit<ComponentProps<typeof PrimitiveDialog>, 'children'> & {
  children?: ReactNode;
  className?: string;
};

/**
 * Unified dialog wrapper delegating to `@motus-ai/seed-sdk` `PrimitiveDialog`
 * so legacy `className` callers keep full header/body/footer padding and borders.
 */
export function Dialog({ className, widthClass, children, ...rest }: DialogProps) {
  return (
    <PrimitiveDialog {...rest} widthClass={cn(widthClass ?? 'max-w-lg', className)}>
      {children}
    </PrimitiveDialog>
  );
}

export function Drawer({
  open,
  title,
  description,
  onClose,
  onOpenChange,
  footer,
  children,
  className,
}: {
  open: boolean;
  title?: ReactNode;
  description?: ReactNode;
  onClose?: () => void;
  onOpenChange?: (open: boolean) => void;
  footer?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        onOpenChange?.(next);
        if (!next) onClose?.();
      }}
    >
      <DialogContent
        className={cn(
          'top-0 right-0 bottom-0 left-auto flex h-full w-full max-w-md translate-x-0 translate-y-0 flex-col gap-0 rounded-none border-y-0 border-r-0 border-l p-0 shadow-2xl',
          className,
        )}
      >
        {(title || description) && (
          <DialogHeader className="border-b border-border px-5 py-4 pr-11">
            {title && <DialogTitle>{title}</DialogTitle>}
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
        )}
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <DialogFooter className="border-t border-border px-5 py-3">{footer}</DialogFooter>}
      </DialogContent>
    </DialogRoot>
  );
}

type NativeSelectProps = SelectHTMLAttributes<HTMLSelectElement>;

export function Select(props: ComponentProps<typeof PrimitiveSelect> | NativeSelectProps) {
  const hasNativeOptions = Children.toArray(props.children).some(
    (child) => isValidElement(child) && (child.type === 'option' || child.type === 'optgroup'),
  );
  if ('onChange' in props || hasNativeOptions) {
    const { className, children, ...rest } = props as NativeSelectProps;
    return (
      <select
        {...rest}
        className={cn(
          'flex h-9 items-center rounded-md border border-input bg-background px-3 py-1.5 text-[13px] leading-5 text-foreground shadow-xs transition-[color,background-color,border-color,box-shadow] outline-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/25',
          className,
        )}
      >
        {children}
      </select>
    );
  }
  return <PrimitiveSelect {...(props as ComponentProps<typeof PrimitiveSelect>)} />;
}

type LegacyTabsProps = {
  items: Array<{ id: string; label: ReactNode; badge?: ReactNode }>;
  value: string;
  onChange: (id: string) => void;
  className?: string;
};

export function Tabs(props: ComponentProps<typeof PrimitiveTabs> | LegacyTabsProps) {
  if ('items' in props && Array.isArray(props.items)) {
    const { items, value, onChange, className } = props;
    return (
      <PrimitiveTabs value={value} onValueChange={onChange} className={className}>
        <TabsList>
          {items.map((item) => (
            <TabsTrigger key={item.id} value={item.id} className="gap-1.5">
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span className="text-[11px] tabular-nums text-muted-foreground">{item.badge}</span>
              )}
            </TabsTrigger>
          ))}
        </TabsList>
      </PrimitiveTabs>
    );
  }
  return <PrimitiveTabs {...(props as ComponentProps<typeof PrimitiveTabs>)} />;
}

export type DataTableColumn<TRow> = {
  key: string;
  header: ReactNode;
  align?: 'left' | 'right';
  render?: (row: TRow) => ReactNode;
};

type LegacyDataTableProps<TRow> = {
  columns: Array<DataTableColumn<TRow>>;
  rows: TRow[];
  rowKey?: (row: TRow, index: number) => string;
  onRowClick?: (row: TRow) => void;
  empty?: ReactNode;
  pagination?: boolean | DataTablePaginationConfig;
  className?: string;
};

type ModernDataTableProps<TRow> = ComponentProps<typeof StudioDataTable<TRow>>;

export function DataTable<TRow extends Record<string, unknown>>(
  props: ModernDataTableProps<TRow> | LegacyDataTableProps<TRow>,
) {
  if ('rows' in props && Array.isArray(props.rows)) {
    const { columns, rows, rowKey, onRowClick, empty, pagination, className } = props;
    if (rows.length === 0 && empty && typeof empty !== 'string') {
      return <div className={className}>{empty}</div>;
    }
    const tanstackColumns: ColumnDef<TRow, unknown>[] = columns.map((col) => ({
      id: col.key,
      accessorFn: (row) => row[col.key],
      header: () => (
        <span className={col.align === 'right' ? 'block text-right' : undefined}>{col.header}</span>
      ),
      cell: ({ row }) => {
        const content = col.render ? col.render(row.original) : (row.original[col.key] as ReactNode);
        return col.align === 'right' ? <div className="text-right">{content}</div> : content;
      },
    }));
    const table = (
      <StudioDataTable
        columns={tanstackColumns}
        data={rows}
        pagination={pagination}
        getRowId={rowKey}
        onRowClick={onRowClick}
        emptyText={typeof empty === 'string' ? empty : undefined}
      />
    );
    return className ? <div className={className}>{table}</div> : table;
  }
  return <StudioDataTable {...(props as ModernDataTableProps<TRow>)} />;
}

export function SplitPane({
  sidebar,
  main,
  sidebarWidth = 280,
  className,
}: {
  sidebar: ReactNode;
  main: ReactNode;
  sidebarWidth?: number;
  className?: string;
}) {
  return (
    <div
      className={cn('grid gap-4 md:grid-cols-[var(--split-w)_minmax(0,1fr)]', className)}
      style={{ ['--split-w' as string]: `${sidebarWidth}px` }}
    >
      <div className="min-w-0">{sidebar}</div>
      <div className="min-w-0">{main}</div>
    </div>
  );
}

// =============================================================================
// Workbench Layout & Lightweight Analytical Helpers (built on Studio tokens)
// =============================================================================

export function WorkbenchPage({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('mx-auto flex w-full max-w-[1280px] flex-col gap-5 px-6 py-5 text-foreground', className)}>
      {children}
    </div>
  );
}

export function Section({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('space-y-3', className)}>
      {(title || description || actions) && (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            {title && <h2 className="m-0 text-sm font-semibold tracking-tight text-foreground">{title}</h2>}
            {description && <p className="m-0 mt-0.5 text-xs text-muted-foreground">{description}</p>}
          </div>
          {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function StatGrid({
  children,
  columns = 4,
  className,
}: {
  children: ReactNode;
  columns?: 2 | 3 | 4;
  className?: string;
}) {
  const grid =
    columns === 2
      ? 'grid-cols-1 sm:grid-cols-2'
      : columns === 3
        ? 'grid-cols-1 sm:grid-cols-3'
        : 'grid-cols-2 sm:grid-cols-4';
  return <div className={cn('grid gap-3', grid, className)}>{children}</div>;
}

export function FilterBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-2.5', className)}>
      {children}
    </div>
  );
}

export function FormField({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-col gap-1.5 [&>[data-slot=select-trigger]]:w-full', className)}>
      <Label>{label}</Label>
      {children}
      {error ? (
        <span className="text-[11px] text-destructive">{error}</span>
      ) : hint ? (
        <span className="text-[11px] text-muted-foreground">{hint}</span>
      ) : null}
    </div>
  );
}

export function Alert({
  tone = 'info',
  title,
  children,
  className,
}: {
  tone?: 'info' | 'warning' | 'destructive' | 'danger' | 'success';
  title?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const styles =
    tone === 'destructive' || tone === 'danger'
      ? 'border-destructive/30 bg-destructive/10 text-destructive'
      : tone === 'warning'
        ? 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300'
        : tone === 'success'
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
          : 'border-border bg-muted/40 text-foreground';
  return (
    <div role="alert" className={cn('rounded-lg border px-3.5 py-2.5 text-xs', styles, className)}>
      {title && <div className="mb-0.5 font-semibold">{title}</div>}
      <div>{children}</div>
    </div>
  );
}

export function KeyValueList({
  items,
  className,
}: {
  items: Array<{ label: ReactNode; value: ReactNode }>;
  className?: string;
}) {
  return (
    <dl className={cn('m-0 grid grid-cols-1 gap-2 sm:grid-cols-2', className)}>
      {items.map((item, idx) => (
        <div key={idx} className="rounded-lg border border-border bg-muted/20 px-3 py-2">
          <dt className="text-[11px] text-muted-foreground">{item.label}</dt>
          <dd className="m-0 mt-0.5 text-xs font-medium text-foreground">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SimpleBarChart({
  data,
  unit = '',
  className,
}: {
  data: Array<{
    label: string;
    value: number;
    tone?: 'primary' | 'accent' | 'warning' | 'destructive' | 'danger' | 'success';
  }>;
  unit?: string;
  className?: string;
}) {
  const max = Math.max(1, ...data.map((item) => item.value));
  return (
    <div className={cn('space-y-2.5', className)}>
      {data.map((item) => {
        const pct = Math.max(2, Math.round((item.value / max) * 100));
        const fill =
          item.tone === 'warning'
            ? 'bg-amber-500'
            : item.tone === 'destructive' || item.tone === 'danger'
              ? 'bg-destructive'
              : item.tone === 'success'
                ? 'bg-emerald-500'
                : 'bg-primary';
        return (
          <div key={item.label} className="space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-foreground">{item.label}</span>
              <span className="font-medium tabular-nums text-muted-foreground">
                {item.value}
                {unit}
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
              <div className={cn('h-full rounded-full transition-all', fill)} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export type { ButtonHTMLAttributes };

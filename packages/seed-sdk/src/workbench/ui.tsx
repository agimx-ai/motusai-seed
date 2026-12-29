import {
  Children,
  isValidElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ComponentProps,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { Download, Loader2, Maximize2, Sparkles } from 'lucide-react';
import {
  normalizePreviewActions,
  normalizePreviewBadges,
  type PreviewAssetAction,
  type PreviewAssetBadge,
  type PreviewAssetInput,
  type PreviewAssetMetaItem,
  type WorkbenchCopilotReferenceInput,
  type WorkbenchOrgDepartment,
  type WorkbenchOrgMember,
} from './contracts.js';
import {
  AssetPreviewCanvas,
  FormatFileIcon,
  hasPreviewFormatControls,
  PreviewFormatControls,
  usePreviewControllerState,
} from './preview/AssetPreviewCanvas.js';
import { detectPreviewFormat, formatFileSize, triggerBlobDownload } from './preview/detect.js';
import {
  configurePreviewEngineLoaders,
  type DocxPreviewEngine,
  type PdfJsEngine,
  type XlsxEngine,
} from './preview/engine-loaders.js';
import {
  previewAsset,
  quoteToCopilot,
  useAsset,
  useLocale,
  useModels,
  useOrgDirectory,
  type AssetRef,
  type SeedAgentModel,
} from './sdk.js';
import {
  ModelPicker as HostModelPicker,
  resolvePreferredThinkingLevel,
  type ModelPickerProps as HostModelPickerProps,
  type ModelPickerThinkingLabels,
  type PickerModel,
} from '../react/components/ModelPicker.js';
import { buildAgentPickerModels } from '../react/components/agent-model-picker.js';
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
} from '../react/primitives/index.js';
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
} from '../react/patterns/index.js';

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
        data-dialog-motion="drawer"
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

export type AssetPreviewProps = {
  source: PreviewAssetInput | null | undefined;
  title?: string;
  subtitle?: string;
  badges?: PreviewAssetBadge[];
  metadata?: PreviewAssetMetaItem[];
  allowDownload?: boolean;
  watermark?: string;
  initialPage?: number;
  initialSheet?: string;
  actions?: PreviewAssetAction[];
  onAction?: (actionId: string) => void | Promise<void>;
  showExpandButton?: boolean;
  height?: number | string;
  className?: string;
};

let sandboxLoadersConfigured = false;
let sandboxCMapBaseUrl: string | undefined;

function ensureSandboxPreviewRuntimeConfigured(): string | undefined {
  if (sandboxLoadersConfigured) return sandboxCMapBaseUrl;
  sandboxLoadersConfigured = true;
  try {
    const baseUrl = (globalThis as { __seedWorkbenchSandboxBaseUrl?: unknown }).__seedWorkbenchSandboxBaseUrl;
    if (typeof baseUrl === 'string' && baseUrl.length > 0) {
      const pdfChunkUrl = new URL('./workbench-preview-pdf.js', baseUrl).href;
      const docxChunkUrl = new URL('./workbench-preview-docx.js', baseUrl).href;
      const xlsxChunkUrl = new URL('./workbench-preview-xlsx.js', baseUrl).href;
      sandboxCMapBaseUrl = new URL('./pdf-cmaps/', baseUrl).href;
      configurePreviewEngineLoaders({
        loadPdf: async () =>
          (await import(/* @vite-ignore */ pdfChunkUrl)) as { pdfjs: PdfJsEngine; pdfjsWorker?: unknown },
        loadDocx: async () => (await import(/* @vite-ignore */ docxChunkUrl)) as DocxPreviewEngine,
        loadXlsx: async () => (await import(/* @vite-ignore */ xlsxChunkUrl)) as XlsxEngine,
      });
    }
  } catch {
    // Non-sandbox bundled environments resolve dependencies directly.
  }
  return sandboxCMapBaseUrl;
}

function sourceCacheKey(source: PreviewAssetInput | null | undefined): string {
  if (!source) return '';
  if (source.kind === 'file') return `file:${source.fileId}`;
  if (source.kind === 'blob') {
    const size =
      source.blob instanceof Blob
        ? source.blob.size
        : source.blob instanceof ArrayBuffer || source.blob instanceof Uint8Array
          ? source.blob.byteLength
          : 0;
    return `blob:${source.filename}:${size}:${source.mimeType ?? ''}`;
  }
  return `dataset:${source.datasetId}:${source.recordId}:${source.field}`;
}

export function AssetPreview({
  source,
  title,
  subtitle,
  badges,
  metadata,
  allowDownload,
  watermark,
  initialPage,
  initialSheet,
  actions,
  onAction,
  showExpandButton = true,
  height = 520,
  className,
}: AssetPreviewProps) {
  const locale = useLocale();
  const isZh = locale.toLowerCase().startsWith('zh');
  const cMapUrl = ensureSandboxPreviewRuntimeConfigured();

  const remoteAssetRef: AssetRef | null = useMemo(() => {
    if (!source || source.kind === 'blob') return null;
    if (source.kind === 'file') return { kind: 'file', fileId: source.fileId };
    return { kind: 'dataset', datasetId: source.datasetId, recordId: source.recordId, field: source.field };
  }, [source?.kind, (source as { fileId?: string })?.fileId, (source as { datasetId?: string })?.datasetId, (source as { recordId?: string | number })?.recordId, (source as { field?: string })?.field]);

  const remoteAsset = useAsset(remoteAssetRef, { enabled: Boolean(remoteAssetRef) });

  const [blobData, setBlobData] = useState<{
    data: ArrayBuffer;
    filename: string;
    mimeType: string;
    size: number;
  } | null>(null);
  const [blobError, setBlobError] = useState<string | null>(null);
  const [blobLoading, setBlobLoading] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(640);
  const srcKey = sourceCacheKey(source);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const next = el.clientWidth;
      if (next > 0) setContainerWidth(next);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Decode in-memory blob payload or remoteAsset.blob into ArrayBuffer
  useEffect(() => {
    let cancelled = false;
    setBlobError(null);

    if (!source) {
      setBlobData(null);
      setBlobLoading(false);
      return;
    }

    if (source.kind === 'blob') {
      setBlobLoading(true);
      void (async () => {
        try {
          const raw = source.blob;
          let buffer: ArrayBuffer;
          let mimeType = source.mimeType ?? '';
          if (raw instanceof Blob) {
            buffer = await raw.arrayBuffer();
            if (!mimeType && raw.type) mimeType = raw.type;
          } else if (raw instanceof ArrayBuffer) {
            buffer = raw.slice(0);
          } else if (raw instanceof Uint8Array) {
            buffer = new Uint8Array(raw).slice().buffer;
          } else {
            throw new Error('Unsupported binary source for AssetPreview.');
          }
          if (!cancelled) {
            setBlobData({
              data: buffer,
              filename: source.filename || 'attachment.bin',
              mimeType: mimeType || 'application/octet-stream',
              size: buffer.byteLength,
            });
            setBlobLoading(false);
          }
        } catch (cause) {
          if (!cancelled) {
            setBlobError(cause instanceof Error ? cause.message : String(cause));
            setBlobLoading(false);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    if (!remoteAsset.blob) {
      setBlobData(null);
      setBlobLoading(false);
      return;
    }

    setBlobLoading(true);
    void remoteAsset.blob
      .arrayBuffer()
      .then((buffer) => {
        if (cancelled) return;
        setBlobData({
          data: buffer,
          filename: remoteAsset.filename || source.filename || 'attachment',
          mimeType: remoteAsset.mimeType || source.mimeType || 'application/octet-stream',
          size: remoteAsset.size || buffer.byteLength,
        });
        setBlobLoading(false);
      })
      .catch((cause) => {
        if (cancelled) return;
        setBlobError(cause instanceof Error ? cause.message : String(cause));
        setBlobLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [srcKey, source, remoteAsset.blob, remoteAsset.filename, remoteAsset.mimeType, remoteAsset.size]);

  const effectiveFilename =
    blobData?.filename ?? source?.filename ?? remoteAsset.filename ?? 'attachment';
  const effectiveMimeType =
    blobData?.mimeType ?? source?.mimeType ?? remoteAsset.mimeType ?? '';
  const effectiveTitle = title ?? source?.title ?? effectiveFilename;
  const effectiveSubtitle = subtitle ?? source?.subtitle;
  const effectiveAllowDownload = allowDownload ?? source?.allowDownload ?? true;
  const effectiveWatermark = watermark ?? source?.watermark;
  const effectiveInitialPage = initialPage ?? source?.initialPage;
  const effectiveInitialSheet = initialSheet ?? source?.initialSheet;
  const effectiveBadges = useMemo(
    () => normalizePreviewBadges(badges ?? source?.badges),
    [badges, source?.badges],
  );
  const effectiveActions = useMemo(
    () => normalizePreviewActions(actions ?? source?.actions),
    [actions, source?.actions],
  );

  const format = detectPreviewFormat(effectiveMimeType, effectiveFilename);
  const controller = usePreviewControllerState(format, effectiveInitialPage);
  const controllerResetRef = useRef(controller.resetForItem);
  controllerResetRef.current = controller.resetForItem;

  useEffect(() => {
    controllerResetRef.current(effectiveInitialPage);
  }, [srcKey, effectiveInitialPage]);

  const loading = Boolean(remoteAssetRef && remoteAsset.loading) || blobLoading;
  const error = (remoteAssetRef ? remoteAsset.error : null) ?? blobError;

  const resolvedHeight = typeof height === 'number' ? `${height}px` : height;

  const handleActionClick = async (actionId: string) => {
    if (!onAction || busyActionId) return;
    setBusyActionId(actionId);
    try {
      await onAction(actionId);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleExpand = async () => {
    if (!source) return;
    await previewAsset(source, {
      title: effectiveTitle,
      subtitle: effectiveSubtitle,
      badges: effectiveBadges,
      metadata: metadata ?? source.metadata,
      allowDownload: effectiveAllowDownload,
      watermark: effectiveWatermark,
      initialPage: effectiveInitialPage,
      initialSheet: effectiveInitialSheet,
      actions: effectiveActions,
      ...(onAction
        ? {
            onAction: async (actionId) => {
              await onAction(actionId);
            },
          }
        : {}),
    });
  };

  const showControls = Boolean(blobData && hasPreviewFormatControls(format));
  const showSubToolbar = showControls && containerWidth < 840;
  const compactControls = containerWidth < 500;

  return (
    <div
      ref={rootRef}
      data-slot="workbench-asset-preview"
      className={cn(
        'flex w-full flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs',
        className,
      )}
      style={{ height: resolvedHeight }}
    >
      {/* Inline Header Row 1 */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/25 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <FormatFileIcon format={format} className="h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-xs font-semibold text-foreground">{effectiveTitle}</span>
              {effectiveBadges.slice(0, 3).map((b, i) => (
                <PrimitiveBadge
                  key={i}
                  variant={
                    b.tone === 'danger'
                      ? 'destructive'
                      : b.tone === 'neutral'
                        ? 'secondary'
                        : 'outline'
                  }
                  className="shrink-0 text-[10px]"
                >
                  {b.label}
                </PrimitiveBadge>
              ))}
            </div>
            {(effectiveSubtitle || blobData) && (
              <div className="truncate text-[11px] text-muted-foreground">
                {effectiveSubtitle ? `${effectiveSubtitle}${blobData ? ' · ' : ''}` : ''}
                {blobData ? formatFileSize(blobData.size) : ''}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {!showSubToolbar && showControls && <PreviewFormatControls controller={controller} locale={locale} />}

          {effectiveActions.map((act) => {
            const busy = busyActionId === act.id;
            return (
              <PrimitiveButton
                key={act.id}
                type="button"
                size="xs"
                variant={
                  act.variant === 'primary'
                    ? 'default'
                    : act.variant === 'destructive'
                      ? 'destructive'
                      : 'outline'
                }
                disabled={Boolean(act.disabled) || Boolean(busyActionId)}
                onClick={() => void handleActionClick(act.id)}
              >
                {busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                {act.label}
              </PrimitiveButton>
            );
          })}

          {effectiveAllowDownload && blobData && (
            <PrimitiveButton
              type="button"
              size="icon-xs"
              variant="outline"
              aria-label={isZh ? '下载' : 'Download'}
              title={isZh ? '下载附件' : 'Download'}
              onClick={() => triggerBlobDownload(blobData.data, blobData.filename, blobData.mimeType)}
            >
              <Download className="h-3.5 w-3.5" />
            </PrimitiveButton>
          )}

          {showExpandButton && source && (
            <PrimitiveButton
              type="button"
              size="icon-xs"
              variant="outline"
              aria-label={isZh ? '放大预览' : 'Expand preview'}
              title={isZh ? '在全屏窗口中预览' : 'Open fullscreen preview'}
              onClick={() => void handleExpand()}
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </PrimitiveButton>
          )}
        </div>
      </div>

      {/* Inline Header Row 2 (slim viewer toolbar when narrow) */}
      {showSubToolbar && (
        <div
          data-slot="workbench-asset-preview-controls"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-muted/15 px-3 py-1.5"
        >
          <PreviewFormatControls controller={controller} locale={locale} compact={compactControls} />
        </div>
      )}

      {/* Canvas */}
      <AssetPreviewCanvas
        data={blobData?.data ?? null}
        mimeType={effectiveMimeType}
        filename={effectiveFilename}
        size={blobData?.size ?? 0}
        loading={loading}
        error={error}
        onRetry={remoteAssetRef ? () => void remoteAsset.refetch() : undefined}
        allowDownload={effectiveAllowDownload}
        watermark={effectiveWatermark}
        initialPage={effectiveInitialPage}
        initialSheet={effectiveInitialSheet}
        cMapUrl={cMapUrl}
        locale={locale}
        controller={controller}
      />
    </div>
  );
}

type MemberPickerCommonProps = {
  /** Optional explicit member list; when omitted, automatically loads from `useOrgDirectory()`. */
  members?: WorkbenchOrgMember[];
  /** Optional department filter matching department id, name, fullPath (including sub-departments), or member.department. */
  department?: string;
  /** Optional predicate to further restrict selectable members (e.g., by role). */
  filterMember?: (member: WorkbenchOrgMember) => boolean;
  /** Append "(我)" / "(Me)" next to the current user's name when known. Defaults to true. */
  highlightCurrentUser?: boolean;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  clearable?: boolean;
  disabled?: boolean;
  maxDisplayTags?: number;
  size?: 'default' | 'sm' | 'xs';
  className?: string;
  contentClassName?: string;
};

export type MemberPickerSingleProps = MemberPickerCommonProps & {
  multiple?: false;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string, member: WorkbenchOrgMember | null) => void;
};

export type MemberPickerMultipleProps = MemberPickerCommonProps & {
  multiple: true;
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (value: string[], members: WorkbenchOrgMember[]) => void;
};

export type MemberPickerProps = MemberPickerSingleProps | MemberPickerMultipleProps;

function memberMatchesDepartment(
  member: WorkbenchOrgMember,
  departmentQuery: string,
  departments: WorkbenchOrgDepartment[],
): boolean {
  const needle = departmentQuery.trim().toLowerCase();
  if (!needle) return true;
  if (member.department.trim().toLowerCase() === needle) return true;
  const matchedFullPaths = new Set<string>();
  const matchedDeptIds = new Set<string>();
  for (const dept of departments) {
    const idMatch = dept.id.toLowerCase() === needle;
    const nameMatch = dept.name.toLowerCase() === needle;
    const pathMatch = dept.fullPath.toLowerCase() === needle;
    if (idMatch || nameMatch || pathMatch) {
      matchedDeptIds.add(dept.id);
      matchedFullPaths.add(dept.fullPath.toLowerCase());
    }
  }
  for (const dept of departments) {
    const deptPath = dept.fullPath.toLowerCase();
    const inSubtree =
      matchedDeptIds.has(dept.id) ||
      Array.from(matchedFullPaths).some((root) => deptPath === root || deptPath.startsWith(`${root}/`));
    if (inSubtree && dept.members.some((item) => item.id === member.id)) {
      return true;
    }
  }
  return false;
}

/** Unified organization member picker bound to Edge `user_ref` IDs; wraps `Combobox` and `useOrgDirectory`. */
export function MemberPicker(props: MemberPickerProps) {
  const locale = useLocale();
  const isZh = locale.toLowerCase().startsWith('zh');
  const {
    members: explicitMembers,
    department,
    filterMember,
    highlightCurrentUser = true,
    placeholder = isZh ? '选择成员' : 'Select member',
    searchPlaceholder = isZh ? '搜索姓名、账号或部门…' : 'Search name, username, or department…',
    emptyText = isZh ? '暂无可选组织成员' : 'No organization members available',
    clearable = true,
    disabled = false,
    maxDisplayTags = 2,
    size = 'default',
    className,
    contentClassName,
  } = props;

  const org = useOrgDirectory({ enabled: explicitMembers === undefined });
  const sourceMembers = explicitMembers ?? org.members;
  const currentUserId = explicitMembers === undefined ? org.directory?.currentUserId : undefined;

  const filteredMembers = useMemo(() => {
    const deptNeedle = department?.trim() ?? '';
    return sourceMembers.filter((member) => {
      if (deptNeedle && !memberMatchesDepartment(member, deptNeedle, org.departments)) {
        return false;
      }
      if (filterMember && !filterMember(member)) {
        return false;
      }
      return true;
    });
  }, [sourceMembers, department, org.departments, filterMember]);

  const memberMap = useMemo(() => {
    const map = new Map<string, WorkbenchOrgMember>();
    for (const member of sourceMembers) {
      map.set(member.id, member);
    }
    return map;
  }, [sourceMembers]);

  const selectedIds = useMemo<string[]>(() => {
    if (props.multiple) {
      return Array.isArray(props.value) ? props.value : [];
    }
    return props.value ? [props.value] : [];
  }, [props.multiple, props.value]);

  const options = useMemo<ComboboxOption[]>(() => {
    const base: ComboboxOption[] = filteredMembers.map((member) => {
      const isMe = Boolean(highlightCurrentUser && currentUserId && member.id === currentUserId);
      const label = isMe ? `${member.displayName} (${isZh ? '我' : 'Me'})` : member.displayName;
      const descParts = [member.department, member.username ? `@${member.username}` : ''].filter(Boolean);
      return {
        value: member.id,
        label,
        ...(descParts.length > 0 ? { description: descParts.join(' · ') } : {}),
        ...(member.department ? { group: member.department } : {}),
        keywords: [member.id, member.displayName, member.username, member.department, member.role].filter(Boolean),
      };
    });
    const present = new Set(base.map((opt) => opt.value));
    for (const id of selectedIds) {
      if (!id || present.has(id)) continue;
      const known = memberMap.get(id);
      base.push(
        known
          ? {
              value: known.id,
              label: known.displayName,
              ...(known.department ? { description: known.department } : {}),
              keywords: [known.id, known.displayName, known.username, known.department].filter(Boolean),
            }
          : { value: id, label: id },
      );
      present.add(id);
    }
    return base;
  }, [filteredMembers, highlightCurrentUser, currentUserId, isZh, selectedIds, memberMap]);

  const effectiveEmptyText =
    explicitMembers === undefined && org.loading ? (isZh ? '正在加载成员…' : 'Loading members…') : emptyText;

  if (props.multiple) {
    return (
      <Combobox
        multiple
        options={options}
        value={props.value}
        defaultValue={props.defaultValue}
        onValueChange={(values) => {
          const matched = values.map((id) => memberMap.get(id)).filter((m): m is WorkbenchOrgMember => Boolean(m));
          props.onValueChange?.(values, matched);
        }}
        placeholder={placeholder}
        searchPlaceholder={searchPlaceholder}
        emptyText={effectiveEmptyText}
        clearable={clearable}
        disabled={disabled}
        maxDisplayTags={maxDisplayTags}
        size={size}
        className={className}
        contentClassName={contentClassName}
      />
    );
  }

  return (
    <Combobox
      options={options}
      value={props.value}
      defaultValue={props.defaultValue}
      onValueChange={(value) => {
        props.onValueChange?.(value, value ? (memberMap.get(value) ?? null) : null);
      }}
      placeholder={placeholder}
      searchPlaceholder={searchPlaceholder}
      emptyText={effectiveEmptyText}
      clearable={clearable}
      disabled={disabled}
      maxDisplayTags={maxDisplayTags}
      size={size}
      className={className}
      contentClassName={contentClassName}
    />
  );
}

export type CopilotQuoteButtonProps = Omit<PrimitiveButtonProps, 'onClick'> & {
  /** Single business object or list of objects to attach to the host Workbench Copilot. */
  reference: WorkbenchCopilotReferenceInput | WorkbenchCopilotReferenceInput[];
  /** Optional draft prompt pre-filled in Copilot (or sent immediately when `autoSend` is true). */
  prompt?: string;
  /** Automatically send the message after attaching the reference(s). Defaults to false. */
  autoSend?: boolean;
  /** Replace existing attached references instead of appending/updating. Defaults to false. */
  replace?: boolean;
  /** Automatically expand the host Copilot drawer. Defaults to true. */
  open?: boolean;
  /** Tooltip text (defaults to "引用到业务助手" / "Quote to Copilot"). */
  tooltip?: string;
  /** Stop click propagation so parent row/card click handlers are not triggered. Defaults to true. */
  stopPropagation?: boolean;
  /** Optional callback after the host acknowledges the reference. */
  onQuoted?: (result: { ok: boolean; count?: number }) => void;
  /** Optional error callback if quoting fails. */
  onQuoteError?: (error: Error) => void;
};

/**
 * Compact drop-in trigger button for table rows, cards, and charts that pushes a structured
 * business object into the host Workbench Copilot's unified reference tray.
 */
export function CopilotQuoteButton({
  reference,
  prompt,
  autoSend,
  replace,
  open = true,
  tooltip,
  stopPropagation = true,
  onQuoted,
  onQuoteError,
  variant = 'ghost',
  size,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: CopilotQuoteButtonProps) {
  const locale = useLocale();
  const isZh = locale.toLowerCase().startsWith('zh');
  const [quoting, setQuoting] = useState(false);
  const resolvedTooltip = tooltip ?? (isZh ? '引用到业务助手' : 'Quote to Copilot');
  const hasLabel = Boolean(children);
  const resolvedSize = size ?? (hasLabel ? 'xs' : 'icon-xs');

  const button = (
    <PrimitiveButton
      type={type}
      variant={variant}
      size={resolvedSize}
      disabled={disabled || quoting}
      aria-label={rest['aria-label'] ?? resolvedTooltip}
      className={cn(
        hasLabel ? 'gap-1.5 text-muted-foreground hover:text-foreground' : 'text-muted-foreground hover:text-foreground',
        className,
      )}
      onClick={(event) => {
        if (stopPropagation) {
          event.stopPropagation();
        }
        if (quoting) return;
        setQuoting(true);
        void quoteToCopilot(reference, {
          ...(prompt ? { prompt } : {}),
          ...(autoSend !== undefined ? { autoSend } : {}),
          ...(replace !== undefined ? { replace } : {}),
          open,
        })
          .then((result) => {
            onQuoted?.(result);
          })
          .catch((cause) => {
            const err = cause instanceof Error ? cause : new Error(String(cause));
            onQuoteError?.(err);
          })
          .finally(() => {
            setQuoting(false);
          });
      }}
      {...rest}
    >
      {quoting ? (
        <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
      ) : (
        <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
      )}
      {children}
    </PrimitiveButton>
  );

  if (!resolvedTooltip) return button;
  return <Tooltip content={resolvedTooltip}>{button}</Tooltip>;
}

// =============================================================================
// Host-Identical Model & Thinking Level Picker (reuses @motus-ai/seed-sdk/react)
// =============================================================================

export { resolvePreferredThinkingLevel };
export type { ModelPickerThinkingLabels, PickerModel };

export type ModelPickerProps = Omit<HostModelPickerProps, 'models'> & {
  /** Optional explicit model list; omit to auto-load via `useModels()`. */
  models?: readonly SeedAgentModel[];
  /** Restrict choices to vision-capable models (`input_modalities` includes `'image'`). */
  requireVision?: boolean;
  /** Optional custom model filter predicate. */
  filterModel?: (model: SeedAgentModel) => boolean;
};

function readDocumentThemeAppearance(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'light';
  const root = document.documentElement;
  if (root.classList.contains('dark') || root.getAttribute('data-theme') === 'dark') {
    return 'dark';
  }
  return 'light';
}

const EN_THINKING_LABELS: ModelPickerThinkingLabels = {
  label: 'Thinking level',
  default: 'Default',
  unselected: 'Not selected',
  unsupported: 'This model does not support adjusting thinking level',
  levels: {
    off: 'Off',
    minimal: 'Minimal',
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    xhigh: 'Extra high',
    max: 'Max',
  },
};

/**
 * Host-identical model & thinking-level selector for Workbench micro-apps.
 * Automatically loads authorized models via `useModels()`, tracks light/dark theme,
 * renders organization groups, vision/thinking badges, hover details, and thinking slider.
 */
export function ModelPicker({
  models: explicitModels,
  requireVision = false,
  filterModel,
  appearance: explicitAppearance,
  loading: explicitLoading,
  thinkingLabels: explicitThinkingLabels,
  placeholder,
  unavailableText,
  loadingText,
  searchPlaceholder,
  emptyText,
  ariaLabelPrefix,
  ...rest
}: ModelPickerProps) {
  const locale = useLocale();
  const isEn = locale.toLowerCase().startsWith('en');
  const { models: fetchedModels, loading: fetchedLoading } = useModels({
    enabled: !explicitModels,
  });
  const [detectedAppearance, setDetectedAppearance] = useState<'light' | 'dark'>(
    () => explicitAppearance ?? readDocumentThemeAppearance(),
  );

  useEffect(() => {
    if (explicitAppearance) {
      setDetectedAppearance(explicitAppearance);
      return;
    }
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return;
    const sync = () => setDetectedAppearance(readDocumentThemeAppearance());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    return () => observer.disconnect();
  }, [explicitAppearance]);

  const resolvedAppearance = explicitAppearance ?? detectedAppearance;
  const rawModels = explicitModels ?? fetchedModels;

  const pickerModels = useMemo(() => {
    const filtered = rawModels.filter((model) => {
      if (requireVision && !(Array.isArray(model.input_modalities) && model.input_modalities.includes('image'))) {
        return false;
      }
      if (filterModel && !filterModel(model)) {
        return false;
      }
      return true;
    });
    return buildAgentPickerModels(filtered, {
      locale,
      resolvedTheme: resolvedAppearance,
    });
  }, [rawModels, requireVision, filterModel, locale, resolvedAppearance]);

  return (
    <HostModelPicker
      models={pickerModels}
      loading={explicitLoading ?? (!explicitModels && fetchedLoading)}
      appearance={resolvedAppearance}
      thinkingLabels={explicitThinkingLabels ?? (isEn ? EN_THINKING_LABELS : undefined)}
      placeholder={placeholder ?? (isEn ? 'Select model' : '选择模型')}
      unavailableText={unavailableText ?? (isEn ? 'Model unavailable' : '模型不可用')}
      loadingText={loadingText ?? (isEn ? 'Loading models…' : '正在加载列表…')}
      searchPlaceholder={searchPlaceholder ?? (isEn ? 'Search models…' : '搜索模型…')}
      emptyText={emptyText ?? (isEn ? 'No matching models' : '未找到匹配的模型')}
      ariaLabelPrefix={ariaLabelPrefix ?? (isEn ? 'Model' : '模型')}
      {...rest}
    />
  );
}

export type { ButtonHTMLAttributes };

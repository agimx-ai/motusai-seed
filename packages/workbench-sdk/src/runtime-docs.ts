import type { DataCatalog } from './contracts.js';

export const WORKBENCH_GITIGNORE = `# Managed by MotusAI Seed Workbench. Do not track local databases or build outputs.
**/*.sqlite
**/*.sqlite-*
**/dist/**
**/.staging/**
.staging/
.data-backups/
node_modules/
`;

export const WORKBENCH_AGENTS_MD = `# MotusAI Seed 个人工作台微应用开发规范

## 目录约定
- \`_runtime/\`：平台托管契约（**严格只读**），包含 SDK 类型、UI 组件清单、已授权 Seed 插件能力与本厂业务 Data Catalog。
- \`apps/<appId>/\`：单个微应用目录，包含 \`meta.json\`、\`schema.ts\`、\`App.tsx\`，以及推荐按模块拆分的 \`components/*.tsx\` 子组件（例如 \`components/MetricsSection.tsx\`、\`components/ProgressSection.tsx\`、\`components/TaskTableSection.tsx\`；仅在 \`cache_policy != no_store\` 时允许 \`sync.ts\`）。

## 强制铁律
1. **永远从脚手架起步**：新建微应用必须先调用 \`workbench_create_app\`，再写入 \`.staging/<appId>/\` 做增量修改。
2. **分阶段模块化渐进构建（强制）**：每次调用 \`workbench_write_staging\` 都会自动触发实时沙箱预览 HMR（不污染 Git）。从空白骨架新建应用时，如果上下文已包含空白骨架信息可直接跳过多余的 \`workbench_inspect\`，**禁止**把整页一次性塞进单个大 \`App.tsx\`，必须分 2～3 次调用 \`workbench_write_staging\`：
   - **第 1 阶段（快速出首屏）**：写入 \`meta.json\`、\`schema.ts\`、轻量 \`App.tsx\`（\`WorkbenchPage\` + 按需放置紧凑 \`PageHeader\`——宿主顶栏已展示工作台名称，仅在需要页面级主操作、状态标签或简短操作说明时使用 + 引入 \`components/*.tsx\`）、第 1 个真实业务模块（如 \`components/MetricsSection.tsx\`，桌面端优先紧凑单行 \`grid-cols-2 lg:grid-cols-4\`，用 \`<section data-section="metrics" data-section-title="核心指标">\` 包裹），以及其余 \`components/*.tsx\` 的简洁占位（每个同样带 \`data-section\` 与 \`data-section-title\` 中文标题），让真实界面在几秒内立刻渲染出来；
   - **第 2～3 阶段（逐块热更新）**：分次用真实交互组件替换剩余 \`components/*.tsx\`（保留相同的 \`data-section\` 与 \`data-section-title\`，每次 1～2 个模块），让画布自动聚焦并逐块原地丝滑生长；
   - **修改已有应用**：仅修改受影响的 \`components/*.tsx\` 或文件，不重写无关模块。
3. **仅使用白名单依赖**：只能 \`import\` \`react\`、\`react-dom\`、\`lucide-react\`、\`zod\`、\`@workbench/sdk\`、\`@workbench/ui\`；严禁引用 \`node:*\`、本地文件系统或未声明的第三方包。
4. **外部数据源永久只读 + 协作数据分流**：厂内业务数据集（\`useDatasetQuery\`）**永久只读**，严禁假设可以修改或删除外部业务表。个人私有状态存入本地 SQLite（\`schema.ts\` + \`useTableQuery\`/\`useTableMutation\`）；需要团队实时共享/多人协同编辑的备注、进度或标注记录，使用 \`useCloudCollection(collection)\` 写入 Edge 独立协作数据空间。
5. **严格遵守 \`cache_policy\`**：凡在 \`_runtime/data-catalog.md\` 标记为 \`no_store\` 的数据集，只能通过 \`useDatasetQuery\` 实时内存查询展示，**严禁**写入 \`data.sqlite\` 或在 \`sync.ts\` 中引用。
6. **旗舰级视觉规格与 Studio Admin 规范**：
   - **满宽呼吸感布局**：顶层始终使用 \`<WorkbenchPage>\` 占满画布宽度（严禁自己再套 \`max-w-3xl\` / \`max-w-4xl\` 窄居中容器）；沙箱默认桌面宽度约 \`740–960px\`，4 列指标必须使用 \`<StatGrid columns={4}>\` 或 \`grid-cols-2 sm:grid-cols-4\`（用 \`sm:\` 而非 \`md:\` / \`lg:\`），确保桌面端始终一行 4 列紧凑平铺，不折成占满首屏的 2×2 大方块。
   - **按场景与风格预设自适应**：严格遵循用户选定的视觉风格预设，禁止给每个工作台硬塞装饰性的深蓝紫渐变大横幅或口号文案；仅在用户选择了 \`流光玻璃 (Glass Aura)\` 或明确要求汇报/展示型总览看板时才使用聚焦摘要横幅。填报、台账、审批、库存明细等高频操作型工作台应直接从紧凑 4 列核心指标卡、筛选栏与业务数据主区起手，把首屏空间还给业务数据；纯汇报看板可在首屏下半区配合 \`BarChart\` / \`LineChart\` / \`PieChart\` 与交互切换控件。
   - **强主题一致**：只使用 \`@workbench/ui\` 提供的 shadcn/ui 原语与 Studio Admin 复合组件，以及 OKLCH 语义令牌（\`bg-background\` / \`bg-card\` / \`bg-primary\` / \`text-primary-foreground\` / \`bg-secondary\` / \`bg-muted\` / \`text-foreground\` / \`text-muted-foreground\` / \`border-border\` / \`text-destructive\`），同时保证亮色与深色模式都具备高对比度和层次感。禁止手写裸 \`<table>\`、原生 \`<select>\`、裸 \`<input type="checkbox">\`、原生 \`<input type="date">\`/\`<input type="month">\` 或手搓 \`<div>\` 柱状图——优先使用 \`Checkbox\`、\`Combobox\`、\`DatePicker\`/\`MonthPicker\`、\`DropdownMenu\`、\`AlertDialog\`、\`Pagination\` 与 \`BarChart\`/\`LineChart\`/\`PieChart\`，并用 Tailwind 自由组合领域布局；状态标签统一使用 \`StatusBadge\` 或克制 \`Badge variant="outline"\`。全部交互控件遵循统一三档尺寸体系（\`default\` 为 \`h-9\` 36px / 13px，\`sm\` 为 \`h-8\` 32px / 12px，\`xs\` 为 \`h-7\` 28px / 12px），同一行或工具栏内的并排按钮、输入框、下拉选择器须保持相同 \`size\`，避免临时覆写不一致的 \`h-*\` 或 \`text-*\`。
7. **为使用态业务助手暴露语义化动作与上下文**：凡是包含筛选、表单录入、批量填报、状态切换或保存草稿的微应用，请从 \`@workbench/sdk\` 引入 \`useWorkbenchAction\` 与 \`useWorkbenchContext\`，把当前关键筛选/汇总上下文和核心操作暴露给运行态助手，让人机共享同一套校验与页面刷新逻辑。
8. **校验闭环**：每次修改后必须通过 \`workbench_verify\` 才能 \`workbench_publish\`；遇到编译、类型或合规错误先读精确报错行号自动修复。
`;

export const WORKBENCH_REACT_DTS = `// Built-in ambient declarations for Workbench React 19 / JSX / lucide-react / zod typechecking.
declare namespace JSX {
  type Element = any;
  interface IntrinsicAttributes {
    key?: string | number | null;
  }
  interface IntrinsicElements {
    [elemName: string]: any;
  }
  interface ElementAttributesProperty {
    props: {};
  }
  interface ElementChildrenAttribute {
    children: {};
  }
}

declare module 'react' {
  export type ReactNode = any;
  export type ReactElement<P = any> = any;
  export type FC<P = {}> = (props: P) => ReactNode;
  export type CSSProperties = Record<string, string | number | undefined>;
  export type ChangeEvent<T = Element> = { target: T & { value: string; checked?: boolean }; currentTarget: T };
  export type FormEvent<T = Element> = { preventDefault(): void; stopPropagation(): void; currentTarget: T };
  export type KeyboardEvent<T = Element> = { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; preventDefault(): void; currentTarget: T };
  export type MouseEvent<T = Element> = { preventDefault(): void; stopPropagation(): void; currentTarget: T };
  export type HTMLAttributes<T = any> = {
    className?: string;
    style?: CSSProperties;
    id?: string;
    title?: string;
    children?: ReactNode;
    onClick?: (event: MouseEvent<T>) => void;
    onSubmit?: (event: FormEvent<T>) => void;
    onKeyDown?: (event: KeyboardEvent<T>) => void;
    [key: string]: any;
  };
  export type ButtonHTMLAttributes<T = any> = HTMLAttributes<T> & {
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
  };
  export type InputHTMLAttributes<T = any> = HTMLAttributes<T> & {
    type?: string;
    value?: string | number | readonly string[];
    defaultValue?: string | number | readonly string[];
    checked?: boolean;
    defaultChecked?: boolean;
    placeholder?: string;
    disabled?: boolean;
    required?: boolean;
    onChange?: (event: ChangeEvent<T>) => void;
  };
  export type SelectHTMLAttributes<T = any> = HTMLAttributes<T> & {
    value?: string | number | readonly string[];
    defaultValue?: string | number | readonly string[];
    disabled?: boolean;
    onChange?: (event: ChangeEvent<T>) => void;
  };
  export type TextareaHTMLAttributes<T = any> = HTMLAttributes<T> & {
    value?: string | number | readonly string[];
    defaultValue?: string | number | readonly string[];
    placeholder?: string;
    rows?: number;
    disabled?: boolean;
    onChange?: (event: ChangeEvent<T>) => void;
  };
  export type RefObject<T> = { current: T | null };
  export type MutableRefObject<T> = { current: T };
  export type Dispatch<A> = (value: A) => void;
  export type SetStateAction<S> = S | ((prevState: S) => S);

  export function useState<S>(initialState: S | (() => S)): [S, Dispatch<SetStateAction<S>>];
  export function useState<S = undefined>(): [S | undefined, Dispatch<SetStateAction<S | undefined>>];
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useLayoutEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void;
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T;
  export function useCallback<T extends (...args: any[]) => any>(callback: T, deps: readonly unknown[]): T;
  export function useRef<T>(initialValue: T): MutableRefObject<T>;
  export function useRef<T>(initialValue: T | null): RefObject<T>;
  export function useReducer<S, A>(reducer: (state: S, action: A) => S, initialState: S): [S, Dispatch<A>];
  export function useId(): string;
  export const Fragment: FC<{ children?: ReactNode }>;
  const React: Record<string, any>;
  export default React;
}

declare module 'react/jsx-runtime' {
  export const Fragment: any;
  export function jsx(type: any, props: any, key?: any): any;
  export function jsxs(type: any, props: any, key?: any): any;
}

declare module 'lucide-react' {
  import type { FC } from 'react';
  export type LucideProps = { size?: number | string; strokeWidth?: number | string; className?: string; color?: string; 'aria-hidden'?: boolean | 'true' | 'false'; [key: string]: any };
  export type LucideIcon = FC<LucideProps>;
  const icons: Record<string, LucideIcon>;
  export { icons };
  export const Plus: LucideIcon;
  export const Search: LucideIcon;
  export const RefreshCw: LucideIcon;
  export const Trash2: LucideIcon;
  export const Edit: LucideIcon;
  export const Pencil: LucideIcon;
  export const Check: LucideIcon;
  export const X: LucideIcon;
  export const ChevronRight: LucideIcon;
  export const ChevronDown: LucideIcon;
  export const AlertTriangle: LucideIcon;
  export const CheckCircle2: LucideIcon;
  export const Clock: LucideIcon;
  export const Filter: LucideIcon;
  export const Download: LucideIcon;
  export const Upload: LucideIcon;
  export const Sparkles: LucideIcon;
  export const Mail: LucideIcon;
  export const Lock: LucideIcon;
  export const User: LucideIcon;
  export const Shield: LucideIcon;
  export const ArrowRight: LucideIcon;
  export const BarChart3: LucideIcon;
  export const Layers: LucideIcon;
  export const FileText: LucideIcon;
  export const Settings: LucideIcon;
}

declare module 'zod' {
  export const z: any;
  export default z;
}
`;

export const WORKBENCH_SDK_DTS = `declare module '@workbench/sdk' {
  export type TableQueryOptions = {
    where?: Record<string, unknown>;
    orderBy?: string;
    desc?: boolean;
    limit?: number;
    enabled?: boolean;
  };
  export function useTableQuery<TRow extends Record<string, unknown> = Record<string, unknown>>(
    table: string,
    options?: TableQueryOptions,
  ): { rows: TRow[]; loading: boolean; error: string | null; refetch: () => Promise<void> };
  export function useTableMutation<TRow extends Record<string, unknown> = Record<string, unknown>>(
    table: string,
  ): {
    insert: (row: Partial<TRow>) => Promise<{ row: TRow }>;
    update: (id: string | number, patch: Partial<TRow>) => Promise<{ row: TRow }>;
    remove: (id: string | number) => Promise<{ deleted: boolean }>;
    busy: boolean;
    error: string | null;
  };
  export type DatasetFilter = {
    field: string;
    op: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'contains' | 'between';
    value: unknown;
  };
  export type DatasetQuery = {
    filters?: DatasetFilter[];
    select?: string[];
    group_by?: string[];
    metrics?: Array<{ as: string; fn: 'count' | 'sum' | 'avg' | 'min' | 'max'; field?: string }>;
    sort?: Array<{ field: string; direction?: 'asc' | 'desc' }>;
    page?: number;
    page_size?: number;
  };
  export function useDatasetQuery<TRow extends Record<string, unknown> = Record<string, unknown>>(
    datasetId: string,
    query?: DatasetQuery,
    options?: { enabled?: boolean; refreshSeconds?: number },
  ): {
    data: { rows: TRow[]; total: number; page: number; page_size: number; fetched_at: string } | null;
    rows: TRow[];
    total: number;
    loading: boolean;
    error: string | null;
    refetch: () => Promise<void>;
  };
  export type CloudDataRecord<TData = Record<string, unknown>> = {
    id: string;
    collection: string;
    record_key: string;
    data: TData;
    version: number;
    space_revision: number;
    updated_by_name?: string;
    updated_at?: string;
  };
  export function useCloudCollection<TData extends Record<string, unknown> = Record<string, unknown>>(
    collection: string,
    options?: { enabled?: boolean; refreshSeconds?: number; limit?: number },
  ): {
    records: Array<CloudDataRecord<TData>>;
    revision: number;
    dataAccess: 'read' | 'read_write';
    loading: boolean;
    busy: boolean;
    error: string | null;
    refetch: () => Promise<void>;
    upsert: (recordKey: string, data: TData, expectedVersion?: number) => Promise<{ record: CloudDataRecord<TData>; revision: number }>;
    remove: (recordKey: string) => Promise<{ ok: boolean; revision: number }>;
  };
  export function useSeedCapability(): {
    invoke: <T = unknown>(capability: string, method: string, args?: Record<string, unknown>) => Promise<T>;
    busy: boolean;
  };
  export function useWorkbenchAI(): {
    generateObject: <T = unknown>(input: {
      prompt: string;
      systemPrompt?: string;
      jsonSchema: Record<string, unknown>;
      model?: string;
    }) => Promise<{ object: T; raw_text: string }>;
    busy: boolean;
  };
  export function useKvState<T>(key: string, initialValue: T): [T, (next: T) => void, boolean];
  export function useWorkbenchContext(key: string, value: unknown): void;
  export function useWorkbenchAction<
    TArgs extends Record<string, unknown> = Record<string, unknown>,
    TResult = unknown,
  >(spec: {
    name: string;
    description: string;
    parameters?: Record<string, unknown>;
    handler: (args: TArgs) => TResult | Promise<TResult>;
  }): void;
  export const toast: {
    info: (message: string) => void;
    success: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
  };
}
`;

export const WORKBENCH_UI_DTS = `declare module '@workbench/ui' {
  import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react';
  export function cn(...inputs: unknown[]): string;

  // shadcn/ui New York v4 Primitives
  export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: 'default' | 'destructive' | 'outline' | 'secondary' | 'ghost' | 'link';
    size?: 'default' | 'sm' | 'xs' | 'lg' | 'icon' | 'icon-sm';
    asChild?: boolean;
  };
  export function Button(props: ButtonProps): ReactNode;
  export type BadgeVariant = 'default' | 'secondary' | 'outline' | 'success' | 'warning' | 'destructive';
  export function Badge(props: HTMLAttributes<HTMLSpanElement> & { variant?: BadgeVariant }): ReactNode;
  export type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> & {
    size?: 'default' | 'sm' | 'xs';
    htmlSize?: number;
  };
  export function Input(props: InputProps): ReactNode;
  export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>): ReactNode;
  export function Label(props: HTMLAttributes<HTMLLabelElement> & { htmlFor?: string }): ReactNode;
  export function Card(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardHeader(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardTitle(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardDescription(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardAction(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardContent(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function CardFooter(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function Separator(props: { orientation?: 'horizontal' | 'vertical'; className?: string }): ReactNode;
  export function Skeleton(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function Switch(props: { checked?: boolean; defaultChecked?: boolean; onCheckedChange?: (checked: boolean) => void; disabled?: boolean; ariaLabel?: string; className?: string }): ReactNode;
  export type CheckboxProps = {
    checked?: boolean | 'indeterminate';
    defaultChecked?: boolean;
    onCheckedChange?: (checked: boolean) => void;
    disabled?: boolean;
    label?: ReactNode;
    description?: ReactNode;
    id?: string;
    ariaLabel?: string;
    'aria-label'?: string;
    className?: string;
  };
  export function Checkbox(props: CheckboxProps): ReactNode;

  // Searchable Combobox (single & multiple)
  export type ComboboxOption = {
    value: string;
    label: string;
    description?: string;
    keywords?: string[];
    disabled?: boolean;
    group?: string;
  };
  export type ComboboxProps = {
    options: ComboboxOption[];
    multiple?: boolean;
    value?: string | string[];
    defaultValue?: string | string[];
    onValueChange?: (value: any) => void;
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
  export function Combobox(props: ComboboxProps): ReactNode;

  // Date & Month Pickers
  export type DatePickerProps = {
    value?: string;
    onValueChange?: (value: string) => void;
    placeholder?: string;
    min?: string;
    max?: string;
    clearable?: boolean;
    disabled?: boolean;
    size?: 'default' | 'sm' | 'xs';
    className?: string;
  };
  export function DatePicker(props: DatePickerProps): ReactNode;
  export type MonthPickerProps = {
    value?: string;
    onValueChange?: (value: string) => void;
    valueFormat?: 'YYYY-MM' | 'YYYYMM';
    placeholder?: string;
    min?: string;
    max?: string;
    clearable?: boolean;
    disabled?: boolean;
    size?: 'default' | 'sm' | 'xs';
    className?: string;
  };
  export function MonthPicker(props: MonthPickerProps): ReactNode;

  // DropdownMenu (declarative items or composable subcomponents)
  export type DropdownMenuItemOption = {
    key?: string;
    label: ReactNode;
    icon?: ReactNode;
    shortcut?: string;
    destructive?: boolean;
    disabled?: boolean;
    separatorBefore?: boolean;
    onSelect?: () => void;
  };
  export type DropdownMenuProps = {
    trigger?: ReactNode;
    items?: DropdownMenuItemOption[];
    align?: 'start' | 'center' | 'end';
    side?: 'top' | 'right' | 'bottom' | 'left';
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    className?: string;
    children?: ReactNode;
  };
  export function DropdownMenu(props: DropdownMenuProps): ReactNode;
  export function DropdownMenuRoot(props: { open?: boolean; defaultOpen?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }): ReactNode;
  export function DropdownMenuTrigger(props: { asChild?: boolean; children: ReactNode }): ReactNode;
  export function DropdownMenuContent(props: { align?: 'start' | 'center' | 'end'; side?: 'top' | 'right' | 'bottom' | 'left'; sideOffset?: number; className?: string; children: ReactNode }): ReactNode;
  export function DropdownMenuItem(props: { icon?: ReactNode; shortcut?: string; destructive?: boolean; disabled?: boolean; keepOpen?: boolean; onSelect?: () => void; className?: string; children: ReactNode }): ReactNode;
  export function DropdownMenuLabel(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function DropdownMenuSeparator(props: HTMLAttributes<HTMLDivElement>): ReactNode;

  // AlertDialog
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
  export function AlertDialog(props: AlertDialogProps): ReactNode;

  // Radix Select (never use raw <select>, and never pass empty string to SelectItem value)
  export function Select(props: { value?: string; defaultValue?: string; onValueChange?: (value: string) => void; disabled?: boolean; children: ReactNode }): ReactNode;
  export function SelectGroup(props: { children: ReactNode }): ReactNode;
  export function SelectValue(props: { placeholder?: string }): ReactNode;
  export function SelectTrigger(props: { size?: 'default' | 'sm' | 'xs'; className?: string; children: ReactNode }): ReactNode;
  export function SelectContent(props: { className?: string; children: ReactNode }): ReactNode;
  export function SelectLabel(props: { className?: string; children: ReactNode }): ReactNode;
  export function SelectItem(props: { value: string; disabled?: boolean; className?: string; children: ReactNode }): ReactNode;
  export function SelectSeparator(props: { className?: string }): ReactNode;

  // Radix Tabs
  export function Tabs(props: { value?: string; defaultValue?: string; onValueChange?: (value: string) => void; className?: string; children: ReactNode }): ReactNode;
  export function TabsList(props: { size?: 'default' | 'sm'; className?: string; children: ReactNode }): ReactNode;
  export function TabsTrigger(props: { value: string; size?: 'default' | 'sm'; disabled?: boolean; className?: string; children: ReactNode }): ReactNode;
  export function TabsContent(props: { value: string; className?: string; children: ReactNode }): ReactNode;

  // Radix Dialog
  export function Dialog(props: { open: boolean; onOpenChange?: (open: boolean) => void; onClose?: () => void; title?: ReactNode; description?: ReactNode; widthClass?: string; footer?: ReactNode; hideClose?: boolean; children: ReactNode }): ReactNode;
  export function DialogRoot(props: { open?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }): ReactNode;
  export function DialogTrigger(props: { asChild?: boolean; children: ReactNode }): ReactNode;
  export function DialogContent(props: { className?: string; hideClose?: boolean; children: ReactNode }): ReactNode;
  export function DialogHeader(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function DialogFooter(props: HTMLAttributes<HTMLDivElement>): ReactNode;
  export function DialogTitle(props: HTMLAttributes<HTMLHeadingElement>): ReactNode;
  export function DialogDescription(props: HTMLAttributes<HTMLParagraphElement>): ReactNode;
  export function DialogClose(props: { asChild?: boolean; children: ReactNode }): ReactNode;

  // Radix Popover & Tooltip
  export function Popover(props: { open?: boolean; onOpenChange?: (open: boolean) => void; children: ReactNode }): ReactNode;
  export function PopoverTrigger(props: { asChild?: boolean; children: ReactNode }): ReactNode;
  export function PopoverContent(props: { align?: 'start' | 'center' | 'end'; sideOffset?: number; className?: string; children: ReactNode }): ReactNode;
  export function Tooltip(props: { content: ReactNode; children: ReactNode; delayMs?: number; side?: 'top' | 'right' | 'bottom' | 'left'; className?: string }): ReactNode;

  // Table Primitives
  export function Table(props: HTMLAttributes<HTMLTableElement> & { containerClassName?: string; bordered?: boolean }): ReactNode;
  export function TableHeader(props: HTMLAttributes<HTMLTableSectionElement> & { sticky?: boolean }): ReactNode;
  export function TableBody(props: HTMLAttributes<HTMLTableSectionElement>): ReactNode;
  export function TableRow(props: HTMLAttributes<HTMLTableRowElement>): ReactNode;
  export function TableHead(props: HTMLAttributes<HTMLTableCellElement>): ReactNode;
  export function TableCell(props: HTMLAttributes<HTMLTableCellElement>): ReactNode;

  // Studio Admin Composite Layer
  export type PaginationProps = {
    page: number;
    pageSize: number;
    total: number;
    onPageChange: (page: number) => void;
    onPageSizeChange?: (pageSize: number) => void;
    pageSizeOptions?: number[];
    showQuickJumper?: boolean;
    summary?: ReactNode;
    disabled?: boolean;
    className?: string;
  };
  export function Pagination(props: PaginationProps): ReactNode;
  export type DataTablePaginationConfig = {
    mode?: 'client' | 'server';
    page?: number;
    pageSize?: number;
    total?: number;
    pageSizeOptions?: number[];
    showQuickJumper?: boolean;
    summary?: ReactNode;
    onPageChange?: (page: number) => void;
    onPageSizeChange?: (pageSize: number) => void;
  };
  export type ColumnDef<TData, TValue = unknown> = {
    id?: string;
    accessorKey?: keyof TData & string | string;
    accessorFn?: (row: TData, index: number) => TValue;
    header?: ReactNode | ((ctx: any) => ReactNode);
    cell?: (ctx: { row: { original: TData; index: number }; getValue: () => TValue }) => ReactNode;
    enableSorting?: boolean;
    meta?: { headClassName?: string; cellClassName?: string };
  };
  export function DataTable<TData>(props: {
    columns: ColumnDef<TData, any>[];
    data: TData[];
    emptyText?: string;
    stickyHeader?: boolean;
    bordered?: boolean;
    sortable?: boolean;
    pagination?: boolean | DataTablePaginationConfig;
    containerClassName?: string;
    onRowClick?: (row: TData) => void;
    getRowId?: (row: TData, index: number) => string;
  }): ReactNode;
  export function PageHeader(props: { title: ReactNode; description?: ReactNode; actions?: ReactNode; badge?: ReactNode; className?: string }): ReactNode;
  export function MetricCard(props: { label: string; value: ReactNode; badge?: ReactNode; footerTitle?: ReactNode; footerSubtitle?: ReactNode; className?: string }): ReactNode;
  export type SemanticStatus = 'connected' | 'failed' | 'untested' | 'readonly' | 'ok' | 'denied' | 'error' | 'active' | 'disabled' | 'published' | 'available' | 'planned' | 'pending' | 'success' | 'warning' | 'danger' | 'neutral';
  export function StatusBadge(props: { status?: SemanticStatus; label?: ReactNode; children?: ReactNode; title?: string; className?: string }): ReactNode;
  export function SearchInput(props: { value: string; onChange: (value: string) => void; placeholder?: string; size?: 'default' | 'sm' | 'xs'; className?: string; inputClassName?: string }): ReactNode;
  export type FilterChipOption<T extends string = string> = { value: T; label: ReactNode; title?: string; mono?: boolean };
  export function FilterChipGroup<T extends string = string>(props: { options: Array<FilterChipOption<T>>; value: T | T[]; onChange: (next: any) => void; mode?: 'single' | 'multiple'; tone?: 'primary' | 'danger'; size?: 'default' | 'sm' | 'xs'; className?: string }): ReactNode;
  export type HealthBarData = { score: number | null; sample_count: number; ok_count: number; latest_ok: boolean | null; latest_latency_ms: number | null; avg_latency_ms: number | null; last_checked_at: string | null; last_error: string | null };
  export function HealthBar(props: { health?: HealthBarData | null; segments?: number; className?: string }): ReactNode;
  export function EmptyState(props: { icon?: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }): ReactNode;
  export function SplitExplorer(props: { sidebarWidth?: '296px' | '340px'; className?: string; children: ReactNode }): ReactNode;
  export function SplitExplorerSidebar(props: { header?: ReactNode; className?: string; children: ReactNode }): ReactNode;
  export function SplitExplorerItem(props: { active: boolean; onClick: () => void; className?: string; children: ReactNode }): ReactNode;
  export function SplitExplorerMain(props: { toolbar?: ReactNode; className?: string; bodyClassName?: string; children: ReactNode }): ReactNode;
  export function EditorWorkspace(props: { left: ReactNode; actions?: ReactNode; className?: string; bodyClassName?: string; children: ReactNode }): ReactNode;
  export function FormSection(props: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string; children: ReactNode }): ReactNode;

  // Workbench Layout & Analytical Helpers
  export function WorkbenchPage(props: { children: ReactNode; className?: string }): ReactNode;
  export function Section(props: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }): ReactNode;
  export function StatGrid(props: { children: ReactNode; columns?: 2 | 3 | 4; className?: string }): ReactNode;
  export function FilterBar(props: { children: ReactNode; className?: string }): ReactNode;
  export function FormField(props: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }): ReactNode;
  export function Alert(props: { tone?: 'info' | 'warning' | 'destructive' | 'success'; title?: ReactNode; children: ReactNode; className?: string }): ReactNode;
  export function KeyValueList(props: { items: Array<{ label: ReactNode; value: ReactNode }>; className?: string }): ReactNode;
  export function SimpleBarChart(props: { data: Array<{ label: string; value: number; tone?: 'primary' | 'warning' | 'destructive' | 'success' }>; unit?: string; className?: string }): ReactNode;

  // Responsive SVG Charts (BarChart, LineChart / Area, PieChart / Donut)
  export type ChartSeries = { key: string; label: string; color?: string };
  export type BarChartProps<TDatum extends Record<string, unknown> = Record<string, unknown>> = {
    data: TDatum[];
    xKey: string;
    series: ChartSeries[];
    stacked?: boolean;
    height?: number;
    unit?: string;
    valueFormatter?: (value: number) => string;
    showLegend?: boolean;
    showValues?: boolean;
    emptyText?: string;
    onSelectDatum?: (datum: TDatum, seriesKey: string, index: number) => void;
    className?: string;
  };
  export function BarChart<TDatum extends Record<string, unknown> = Record<string, unknown>>(props: BarChartProps<TDatum>): ReactNode;
  export type LineChartProps<TDatum extends Record<string, unknown> = Record<string, unknown>> = {
    data: TDatum[];
    xKey: string;
    series: ChartSeries[];
    area?: boolean;
    smooth?: boolean;
    showDots?: boolean;
    height?: number;
    unit?: string;
    valueFormatter?: (value: number) => string;
    showLegend?: boolean;
    emptyText?: string;
    onSelectDatum?: (datum: TDatum, seriesKey: string, index: number) => void;
    className?: string;
  };
  export function LineChart<TDatum extends Record<string, unknown> = Record<string, unknown>>(props: LineChartProps<TDatum>): ReactNode;
  export type PieChartDatum = { label: string; value: number; color?: string };
  export type PieChartProps = {
    data: PieChartDatum[];
    donut?: boolean;
    centerLabel?: ReactNode;
    centerValue?: ReactNode;
    height?: number;
    unit?: string;
    valueFormatter?: (value: number) => string;
    showLegend?: boolean;
    emptyText?: string;
    onSelectSlice?: (slice: { label: string; value: number; ratio: number }, index: number) => void;
    className?: string;
  };
  export function PieChart(props: PieChartProps): ReactNode;
}
`;

export const WORKBENCH_UI_CATALOG_MD = `# @workbench/ui 组件目录（Studio Admin + shadcn/ui New York v4）

所有组件已绑定 Studio Admin OKLCH 亮/暗主题令牌，严禁手写裸 \`<table>\`、原生 \`<select>\`、原生 \`<input type="checkbox">\` / \`date\` / \`month\`：

- **shadcn/ui 原语**：\`Button\`（\`default\`/\`outline\`/\`secondary\`/\`ghost\`/\`destructive\`/\`link\`）、\`Badge\`、\`Input\`、\`Textarea\`、\`Label\`、\`Checkbox\`（支持 \`indeterminate\` 与 \`label\`）、\`Combobox\`（可搜索单选 / \`multiple\` 多选）、\`DatePicker\`（\`YYYY-MM-DD\`）、\`MonthPicker\`（支持 \`valueFormat="YYYYMM"\` 与 \`YYYY-MM\`）、\`Select\` / \`SelectTrigger\` / \`SelectValue\` / \`SelectContent\` / \`SelectItem\`、\`DropdownMenu\`（支持声明式 \`items\` 与 \`destructive\`）、\`Switch\`、\`Tabs\` / \`TabsList\` / \`TabsTrigger\` / \`TabsContent\`、\`Card\` / \`CardHeader\` / \`CardTitle\` / \`CardDescription\` / \`CardContent\` / \`CardFooter\`、\`Dialog\`、\`AlertDialog\`（二次确认 / \`variant="destructive"\`）、\`Popover\`、\`Tooltip\`、\`Separator\`、\`Skeleton\`
- **Studio Admin 复合组件**：\`PageHeader\`、\`MetricCard\`、\`DataTable\`（支持 \`sortable\` / \`stickyHeader\` / \`pagination\` / \`ColumnDef\`）、\`Pagination\`（统一紧凑分页条，支持每页条数切换、省略号页码、跳页及 \`summary\` 汇总槽位）、\`StatusBadge\`（白底描边克制胶囊）、\`SearchInput\`、\`FilterChipGroup\`、\`HealthBar\`、\`EmptyState\`、\`SplitExplorer\`（双栏 Master-Detail）、\`EditorWorkspace\` + \`FormSection\`
- **工作台图表与布局**：\`BarChart\`（多系列分组 / \`stacked\` 堆叠柱状图）、\`LineChart\`（多系列折线 / \`area\` 渐变面积图）、\`PieChart\`（环形 \`donut\` / 饼图与图例）、\`SimpleBarChart\`、\`WorkbenchPage\`、\`Section\`、\`StatGrid\`、\`FilterBar\`、\`FormField\`、\`Alert\`、\`KeyValueList\`
`;

export function formatDataCatalogMarkdown(catalog: DataCatalog | null): string {
  if (!catalog || !catalog.datasets.length) {
    return `# 业务数据目录（Data Catalog）\n\n当前尚未接入工厂业务内网数据集。可使用本地 SQLite（\`schema.ts\` + \`useTableQuery\`/\`useTableMutation\`）存储个人数据。\n`;
  }
  const header = [
    '# 业务数据目录（Data Catalog）',
    '',
    catalog.factory_name ? `- 工厂/组织：${catalog.factory_name}` : '',
    `- 更新时间：${catalog.generated_at}`,
    '',
  ]
    .filter(Boolean)
    .join('\n');

  const sections = catalog.datasets.map((dataset) => {
    const cacheText =
      dataset.cache_policy.kind === 'no_store'
        ? '`no_store`（严禁落盘，仅允许 `useDatasetQuery` 实时内存读取）'
        : dataset.cache_policy.kind === 'ttl'
          ? `\`ttl\`（受控临时缓存 ${dataset.cache_policy.ttl_seconds}s）`
          : '`allow_local`（允许按需物化到本地 SQLite）';
    const fields = dataset.fields
      .map(
        (field) =>
          `  - \`${field.name}\`（${field.label}，\`${field.type}\`${field.enum_values?.length ? `，枚举: ${field.enum_values.join('/')}` : ''}${field.filterable ? '，可筛选' : ''}${field.masked ? '，已脱敏' : ''}）`,
      )
      .join('\n');
    return [
      `## ${dataset.display_name} (\`${dataset.dataset_id}\`)`,
      dataset.description ? `${dataset.description}` : '',
      `- 允许操作：${dataset.operations.join(', ')}`,
      `- 留存策略（cache_policy）：${cacheText}`,
      `- 字段清单：\n${fields}`,
    ]
      .filter(Boolean)
      .join('\n');
  });

  const relations = catalog.relations ?? [];
  if (relations.length === 0) {
    return `${header}\n${sections.join('\n\n')}\n`;
  }

  const cardinalityText = (cardinality: string) =>
    cardinality === 'one_to_many' ? '1:N' : cardinality === 'one_to_one' ? '1:1' : 'N:1';

  const relationLines = relations.map((rel) => {
    const meta = [cardinalityText(rel.cardinality), rel.label?.trim()].filter(Boolean).join(' · ');
    const note = rel.description?.trim() ? ` — ${rel.description.trim()}` : '';
    return `- \`${rel.from_dataset_id}.${rel.from_field}\` -> \`${rel.to_dataset_id}.${rel.to_field}\`${meta ? `（${meta}）` : ''}${note}`;
  });

  const relationSection = [
    '## 数据集关联关系（Entity Relations）',
    '> 多表联动时请严格按下列关联键分别查询并按主键/关联字段使用 `in` 筛选或内存 Map 拼装；遇到 `1:N` / `N:1` 主从明细关系时，汇总主表金额/数量严禁按明细行重复累加。',
    '',
    ...relationLines,
  ].join('\n');

  return `${header}\n${sections.join('\n\n')}\n\n${relationSection}\n`;
}

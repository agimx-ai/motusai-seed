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
- \`apps/<appId>/\`：单个微应用目录，固定包含 \`meta.json\`、\`schema.ts\`、\`App.tsx\`（以及仅在 \`cache_policy != no_store\` 时允许的 \`sync.ts\`）。

## 强制铁律
1. **永远从脚手架起步**：新建微应用必须先调用 \`workbench_create_app\`，再写入 \`.staging/<appId>/\` 做增量修改。
2. **仅使用白名单依赖**：只能 \`import\` \`react\`、\`react-dom\`、\`lucide-react\`、\`zod\`、\`@workbench/sdk\`、\`@workbench/ui\`；严禁引用 \`node:*\`、本地文件系统或未声明的第三方包。
3. **外部数据源永久只读 + 协作数据分流**：厂内业务数据集（\`useDatasetQuery\`）**永久只读**，严禁假设可以修改或删除外部业务表。个人私有状态存入本地 SQLite（\`schema.ts\` + \`useTableQuery\`/\`useTableMutation\`）；需要团队实时共享/多人协同编辑的备注、进度或标注记录，使用 \`useCloudCollection(collection)\` 写入 Edge 独立协作数据空间。
4. **严格遵守 \`cache_policy\`**：凡在 \`_runtime/data-catalog.md\` 标记为 \`no_store\` 的数据集，只能通过 \`useDatasetQuery\` 实时内存查询展示，**严禁**写入 \`data.sqlite\` 或在 \`sync.ts\` 中引用。
5. **强主题一致、语言直出**：只使用 \`@workbench/ui\` 组件和底座语义色（\`bg-background\` / \`bg-card\` / \`text-foreground\` / \`text-muted-foreground\` / \`border-border\` / \`bg-accent\` / \`text-danger\`），禁止硬编码孤立浅/深色值。
6. **校验闭环**：每次修改后必须通过 \`workbench_verify\` 才能 \`workbench_publish\`；遇到编译、类型或合规错误先读精确报错行号自动修复。
`;

export const WORKBENCH_REACT_DTS = `// Built-in ambient declarations for Workbench React 19 / JSX / lucide-react / zod typechecking.
declare namespace JSX {
  type Element = any;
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
  export const toast: {
    info: (message: string) => void;
    success: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
  };
}
`;

export const WORKBENCH_UI_DTS = `declare module '@workbench/ui' {
  import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
  export function WorkbenchPage(props: { children: ReactNode; className?: string }): ReactNode;
  export function PageHeader(props: { title: string; description?: string; actions?: ReactNode; badge?: ReactNode }): ReactNode;
  export function Section(props: { title?: string; description?: string; actions?: ReactNode; children: ReactNode; className?: string }): ReactNode;
  export function Card(props: { children: ReactNode; className?: string; padded?: boolean }): ReactNode;
  export function StatGrid(props: { children: ReactNode; columns?: 2 | 3 | 4 }): ReactNode;
  export function MetricCard(props: { label: string; value: string | number; delta?: string; tone?: 'neutral' | 'positive' | 'warning' | 'danger'; hint?: string }): ReactNode;
  export function Badge(props: { children: ReactNode; tone?: 'neutral' | 'accent' | 'success' | 'warning' | 'danger'; className?: string }): ReactNode;
  export function StatusDot(props: { tone?: 'neutral' | 'success' | 'warning' | 'danger' }): ReactNode;
  export function Button(props: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' }): ReactNode;
  export function Input(props: InputHTMLAttributes<HTMLInputElement>): ReactNode;
  export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>): ReactNode;
  export function Select(props: SelectHTMLAttributes<HTMLSelectElement>): ReactNode;
  export function FormField(props: { label: string; hint?: string; error?: string; children: ReactNode }): ReactNode;
  export function FilterBar(props: { children: ReactNode; className?: string }): ReactNode;
  export function Tabs(props: { items: Array<{ id: string; label: string; badge?: string | number }>; value: string; onChange: (id: string) => void }): ReactNode;
  export type DataTableColumn<TRow> = { key: string; header: string; align?: 'left' | 'right'; render?: (row: TRow) => ReactNode };
  export function DataTable<TRow extends Record<string, unknown>>(props: { columns: Array<DataTableColumn<TRow>>; rows: TRow[]; rowKey?: (row: TRow, index: number) => string; onRowClick?: (row: TRow) => void; empty?: ReactNode }): ReactNode;
  export function EmptyState(props: { title: string; description?: string; action?: ReactNode }): ReactNode;
  export function Alert(props: { tone?: 'info' | 'warning' | 'danger' | 'success'; title?: string; children: ReactNode }): ReactNode;
  export function Skeleton(props: { className?: string }): ReactNode;
  export function Dialog(props: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }): ReactNode;
  export function Drawer(props: { open: boolean; title: string; onClose: () => void; children: ReactNode }): ReactNode;
  export function SplitPane(props: { sidebar: ReactNode; main: ReactNode; sidebarWidth?: number }): ReactNode;
  export function KeyValueList(props: { items: Array<{ label: string; value: ReactNode }> }): ReactNode;
  export function SimpleBarChart(props: { data: Array<{ label: string; value: number; tone?: 'accent' | 'warning' | 'danger' | 'success' }>; unit?: string }): ReactNode;
}
`;

export const WORKBENCH_UI_CATALOG_MD = `# @workbench/ui 组件目录

所有组件已绑定 Seed 亮/暗主题令牌，请优先组合以下原语构建页面：

- **页面结构**：\`WorkbenchPage\` → \`PageHeader\` → \`FilterBar\` → \`StatGrid\`(\`MetricCard\`) → \`Section\`(\`Card\` / \`DataTable\` / \`SimpleBarChart\` / \`SplitPane\`)
- **交互与表单**：\`Button\`（\`primary\`/\`secondary\`/\`ghost\`/\`danger\`）、\`Input\`、\`Textarea\`、\`Select\`、\`FormField\`、\`Tabs\`、\`Dialog\`、\`Drawer\`
- **状态与信息**：\`Badge\`、\`StatusDot\`、\`Alert\`、\`EmptyState\`、\`Skeleton\`、\`KeyValueList\`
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

  return `${header}\n${sections.join('\n\n')}\n`;
}

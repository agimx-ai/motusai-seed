import {
  WORKBENCH_API_VERSION,
  WorkbenchAppMetaSchema,
  type DataCatalog,
  type WorkbenchAppMeta,
  type WorkbenchTemplateId,
  type WorkbenchThemeBinding,
} from './contracts.js';

export type CreateAppTemplateInput = {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  template?: WorkbenchTemplateId;
  datasets?: string[];
  datasetProviders?: Record<string, string>;
  capabilities?: string[];
  minSeedVersion?: string;
  refreshSeconds?: number;
  theme?: WorkbenchThemeBinding;
  catalog?: DataCatalog | null;
};

export type GeneratedAppFiles = {
  meta: WorkbenchAppMeta;
  files: Record<string, string>;
};

function defaultIconForTemplate(template: WorkbenchTemplateId): string {
  if (template === 'data-dashboard') return 'bar-chart-3';
  if (template === 'crud-table') return 'table-2';
  if (template === 'split-workspace') return 'columns-2';
  return 'layout-grid';
}

function buildWorkbenchI18nFiles(
  zhCN: Record<string, unknown>,
  enUS: Record<string, unknown>,
): Record<string, string> {
  const i18nTs = `import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { getLocale, onLocaleChange } from '@workbench/sdk';
import enUS from './locales/en-US.json';
import zhCN from './locales/zh-CN.json';

export const i18n = i18next.createInstance();

void i18n.use(initReactI18next).init({
  initAsync: false,
  lng: getLocale(),
  fallbackLng: 'zh-CN',
  interpolation: { escapeValue: false },
  returnNull: false,
  resources: {
    'zh-CN': { translation: zhCN },
    'en-US': { translation: enUS },
  },
});

onLocaleChange((next) => {
  if (i18n.language !== next) {
    void i18n.changeLanguage(next);
  }
});

export default i18n;
`;
  return {
    'i18n.ts': i18nTs,
    'locales/zh-CN.json': `${JSON.stringify(zhCN, null, 2)}\n`,
    'locales/en-US.json': `${JSON.stringify(enUS, null, 2)}\n`,
  };
}

function dashboardTemplate(meta: WorkbenchAppMeta): Record<string, string> {
  const primaryDataset = meta.datasets[0] ?? '';
  const schemaTs = `export const schema = {
  tables: [
    {
      name: 'notes',
      columns: [
        { name: 'id', type: 'text', primaryKey: true },
        { name: 'external_key', type: 'text' },
        { name: 'note', type: 'text' },
        { name: 'status', type: 'text', defaultValue: 'open' },
        { name: 'updated_at', type: 'text' },
      ],
      indexes: [['external_key']],
    },
  ],
} as const;
`;

  const i18nFiles = buildWorkbenchI18nFiles(
    {
      app: {
        description: meta.description || '实时业务指标与个人跟进看板',
        datasetBadge: '数据集: {{dataset}}',
        localModeBadge: '本地模式',
        refresh: '刷新',
        addNote: '添加备注',
        searchPlaceholder: '按关键词筛选记录...',
        recordCount: '{{count}} 条记录',
        toastSaved: '已保存个人跟进备注',
      },
      metrics: {
        visibleRecords: '当前展示记录',
        visibleRecordsHint: '随筛选条件实时更新',
        pendingFollowups: '个人待跟进',
        pending: '待处理',
        cleared: '已清零',
        totalNotes: '历史备注总数',
      },
      sections: {
        distribution: '状态分布',
        details: '明细数据',
        detailsDesc: '点击任意行记录仅属于自己的本地跟进备注',
      },
      chart: {
        currentRecords: '当前记录',
        pendingNotes: '待跟进备注',
        archivedNotes: '已归档备注',
      },
      columns: {
        id: '编号',
        title: '内容',
        status: '状态',
        updatedAt: '更新时间',
        defaultStatus: '正常',
      },
      dialog: {
        title: '跟进备注',
        description: '存储在 Seed Edge 托管业务表中，与网页及企微/钉钉端实时同步',
        cancel: '取消',
        save: '保存备注',
        keyLabel: '关联标识',
        noteLabel: '备注内容',
        notePlaceholder: '记录异常原因、处理进展或下次复核要点...',
      },
    },
    {
      app: {
        description: meta.description || 'Live operational metrics and personal follow-up dashboard',
        datasetBadge: 'Dataset: {{dataset}}',
        localModeBadge: 'Local mode',
        refresh: 'Refresh',
        addNote: 'Add note',
        searchPlaceholder: 'Filter records by keyword...',
        recordCount: '{{count}} records',
        toastSaved: 'Saved personal follow-up note',
      },
      metrics: {
        visibleRecords: 'Visible records',
        visibleRecordsHint: 'Updates live with active filters',
        pendingFollowups: 'Pending follow-ups',
        pending: 'Pending',
        cleared: 'Cleared',
        totalNotes: 'Total notes',
      },
      sections: {
        distribution: 'Status distribution',
        details: 'Record details',
        detailsDesc: 'Click any row to attach a private local follow-up note',
      },
      chart: {
        currentRecords: 'Visible records',
        pendingNotes: 'Open notes',
        archivedNotes: 'Archived notes',
      },
      columns: {
        id: 'ID',
        title: 'Summary',
        status: 'Status',
        updatedAt: 'Updated at',
        defaultStatus: 'Healthy',
      },
      dialog: {
        title: 'Follow-up note',
        description: 'Stored in Edge Managed Collections and synced across clients',
        cancel: 'Cancel',
        save: 'Save note',
        keyLabel: 'Reference key',
        noteLabel: 'Note',
        notePlaceholder: 'Record root cause, progress, or next review checkpoints...',
      },
    },
  );

  const appTsx = `import { useMemo, useState } from 'react';
import { RefreshCw, Plus } from 'lucide-react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import {
  useItemMutation,
  useItems,
  toast,
} from '@workbench/sdk';
import {
  Badge,
  Button,
  Card,
  CardContent,
  DataTable,
  Dialog,
  FilterBar,
  FormField,
  Input,
  MetricCard,
  PageHeader,
  SearchInput,
  Section,
  SimpleBarChart,
  StatGrid,
  StatusBadge,
  Textarea,
  WorkbenchPage,
  type ColumnDef,
} from '@workbench/ui';
import i18n from './i18n';

type NoteRow = {
  id: string;
  external_key: string;
  note: string;
  status: string;
  updated_at: string;
};

type DisplayRow = Record<string, unknown>;

function DashboardContent() {
  const { t } = useTranslation();
  const [keyword, setKeyword] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState('');
  ${
    primaryDataset
      ? `const dataset = useItems<DisplayRow>(${JSON.stringify(primaryDataset)}, { page: 1, page_size: 50 });`
      : `const dataset = { rows: [] as DisplayRow[], total: 0, loading: false, error: null as string | null, refetch: async () => undefined };`
  }
  const notes = useItems<NoteRow>('notes', { sort: [{ field: 'updated_at', dir: 'desc' }], limit: 100 });
  const noteMutation = useItemMutation<NoteRow>('notes');

  const rows = useMemo(() => {
    const source: DisplayRow[] = dataset.rows.length
      ? dataset.rows
      : notes.rows.map((item) => ({
          id: item.external_key || item.id,
          title: item.note,
          status: item.status,
          updated_at: item.updated_at,
        }));
    const needle = keyword.trim().toLowerCase();
    if (!needle) return source;
    return source.filter((row) => JSON.stringify(row).toLowerCase().includes(needle));
  }, [dataset.rows, notes.rows, keyword]);

  const openCount = notes.rows.filter((item) => item.status === 'open').length;

  const columns: ColumnDef<DisplayRow>[] = [
    { accessorKey: 'id', header: t('columns.id') },
    {
      id: 'title',
      header: t('columns.title'),
      cell: ({ row }) => String(row.original.title ?? row.original.name ?? row.original.note ?? '—'),
    },
    {
      id: 'status',
      header: t('columns.status'),
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.status === 'open' ? 'warning' : 'ok'}
          label={row.original.status ? String(row.original.status) : t('columns.defaultStatus')}
        />
      ),
    },
    { accessorKey: 'updated_at', header: t('columns.updatedAt') },
  ];

  const saveNote = async () => {
    const text = draftNote.trim();
    if (!text) return;
    await noteMutation.create({
      id: \`note-\${Date.now()}\`,
      external_key: selectedKey || \`item-\${Date.now()}\`,
      note: text,
      status: 'open',
      updated_at: new Date().toISOString(),
    });
    setDraftNote('');
    setSelectedKey(null);
    await notes.refetch();
    toast.success(t('app.toastSaved'));
  };

  return (
    <WorkbenchPage>
      <PageHeader
        title={${JSON.stringify(meta.name)}}
        description={t('app.description')}
        badge={
          <Badge variant="outline">
            ${primaryDataset ? `{t('app.datasetBadge', { dataset: ${JSON.stringify(primaryDataset)} })}` : `{t('app.localModeBadge')}`}
          </Badge>
        }
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => void Promise.all([dataset.refetch(), notes.refetch()])}>
              <RefreshCw size={14} /> {t('app.refresh')}
            </Button>
            <Button size="sm" onClick={() => setSelectedKey('new')}>
              <Plus size={14} /> {t('app.addNote')}
            </Button>
          </>
        }
      />

      <FilterBar>
        <SearchInput
          value={keyword}
          onChange={setKeyword}
          placeholder={t('app.searchPlaceholder')}
          className="min-w-[220px] flex-1"
        />
        <Badge variant="outline" className="rounded-full text-muted-foreground">
          {t('app.recordCount', { count: rows.length })}
        </Badge>
      </FilterBar>

      <StatGrid columns={3}>
        <MetricCard label={t('metrics.visibleRecords')} value={rows.length} footerSubtitle={t('metrics.visibleRecordsHint')} />
        <MetricCard
          label={t('metrics.pendingFollowups')}
          value={openCount}
          badge={
            <StatusBadge
              status={openCount > 0 ? 'warning' : 'ok'}
              label={openCount > 0 ? t('metrics.pending') : t('metrics.cleared')}
            />
          }
        />
        <MetricCard label={t('metrics.totalNotes')} value={notes.rows.length} />
      </StatGrid>

      <Section title={t('sections.distribution')}>
        <Card>
          <CardContent>
            <SimpleBarChart
              data={[
                { label: t('chart.currentRecords'), value: rows.length, tone: 'primary' },
                { label: t('chart.pendingNotes'), value: openCount, tone: 'warning' },
                { label: t('chart.archivedNotes'), value: Math.max(0, notes.rows.length - openCount), tone: 'success' },
              ]}
            />
          </CardContent>
        </Card>
      </Section>

      <Section title={t('sections.details')} description={t('sections.detailsDesc')}>
        <DataTable
          sortable
          data={rows}
          columns={columns}
          onRowClick={(row) => setSelectedKey(String(row.id ?? row.external_key ?? 'record'))}
        />
      </Section>

      <Dialog
        open={selectedKey !== null}
        title={t('dialog.title')}
        description={t('dialog.description')}
        onOpenChange={(open) => {
          if (!open) setSelectedKey(null);
        }}
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setSelectedKey(null)}>
              {t('dialog.cancel')}
            </Button>
            <Button size="sm" disabled={noteMutation.busy || !draftNote.trim()} onClick={() => void saveNote()}>
              {t('dialog.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <FormField label={t('dialog.keyLabel')}>
            <Input value={selectedKey ?? ''} onChange={(event) => setSelectedKey(event.target.value)} />
          </FormField>
          <FormField label={t('dialog.noteLabel')}>
            <Textarea
              rows={4}
              placeholder={t('dialog.notePlaceholder')}
              value={draftNote}
              onChange={(event) => setDraftNote(event.target.value)}
            />
          </FormField>
        </div>
      </Dialog>
    </WorkbenchPage>
  );
}

export default function App() {
  return (
    <I18nextProvider i18n={i18n}>
      <DashboardContent />
    </I18nextProvider>
  );
}
`;

  return { 'schema.ts': schemaTs, ...i18nFiles, 'App.tsx': appTsx };
}

function crudTableTemplate(meta: WorkbenchAppMeta): Record<string, string> {
  const schemaTs = `export const schema = {
  tables: [
    {
      name: 'records',
      columns: [
        { name: 'id', type: 'text', primaryKey: true },
        { name: 'title', type: 'text' },
        { name: 'category', type: 'text', defaultValue: 'general' },
        { name: 'status', type: 'text', defaultValue: 'in_progress' },
        { name: 'remark', type: 'text', nullable: true },
        { name: 'updated_at', type: 'text' },
      ],
    },
  ],
} as const;
`;

  const i18nFiles = buildWorkbenchI18nFiles(
    {
      app: {
        description: meta.description || '本地结构化台账与快速录入',
        newRecord: '新建记录',
        searchPlaceholder: '搜索标题、分类或备注...',
        count: '{{count}} 条',
        toastCreated: '已新增记录',
        toastDeleted: '已删除记录',
        defaultCategory: '常规',
      },
      columns: {
        title: '标题',
        category: '分类',
        status: '状态',
        remark: '备注',
        actions: '操作',
      },
      status: {
        in_progress: '进行中',
        pending_confirm: '待确认',
        completed: '已完成',
      },
      dialog: {
        title: '新建台账记录',
        cancel: '取消',
        save: '保存',
        fieldTitle: '标题',
        titlePlaceholder: '输入记录标题',
        fieldCategory: '分类',
        fieldStatus: '状态',
        statusPlaceholder: '选择状态',
        fieldRemark: '备注',
      },
    },
    {
      app: {
        description: meta.description || 'Local structured ledger and quick entry',
        newRecord: 'New record',
        searchPlaceholder: 'Search title, category, or remark...',
        count: '{{count}} items',
        toastCreated: 'Created record',
        toastDeleted: 'Deleted record',
        defaultCategory: 'General',
      },
      columns: {
        title: 'Title',
        category: 'Category',
        status: 'Status',
        remark: 'Remark',
        actions: 'Actions',
      },
      status: {
        in_progress: 'In progress',
        pending_confirm: 'Needs review',
        completed: 'Completed',
      },
      dialog: {
        title: 'New ledger record',
        cancel: 'Cancel',
        save: 'Save',
        fieldTitle: 'Title',
        titlePlaceholder: 'Enter record title',
        fieldCategory: 'Category',
        fieldStatus: 'Status',
        statusPlaceholder: 'Select status',
        fieldRemark: 'Remark',
      },
    },
  );

  const appTsx = `import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { useItemMutation, useItems, toast } from '@workbench/sdk';
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  FilterBar,
  FormField,
  Input,
  PageHeader,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Textarea,
  WorkbenchPage,
  type ColumnDef,
} from '@workbench/ui';
import i18n from './i18n';

type RecordRow = {
  id: string;
  title: string;
  category: string;
  status: string;
  remark?: string;
  updated_at: string;
};

function CrudTableContent() {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('general');
  const [status, setStatus] = useState('in_progress');
  const [remark, setRemark] = useState('');

  const query = useItems<RecordRow>('records', { sort: [{ field: 'updated_at', dir: 'desc' }], limit: 200 });
  const mutation = useItemMutation<RecordRow>('records');

  const resolveStatusLabel = (raw: string) => {
    if (raw === 'completed' || raw === '已完成') return t('status.completed');
    if (raw === 'pending_confirm' || raw === '待确认') return t('status.pending_confirm');
    if (raw === 'in_progress' || raw === '进行中') return t('status.in_progress');
    return raw;
  };

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return query.rows;
    return query.rows.filter((row) =>
      [row.title, row.category, row.status, row.remark ?? ''].join(' ').toLowerCase().includes(needle),
    );
  }, [query.rows, search]);

  const createRecord = async () => {
    if (!title.trim()) return;
    await mutation.create({
      id: \`rec-\${Date.now()}\`,
      title: title.trim(),
      category: category === 'general' ? t('app.defaultCategory') : category,
      status,
      remark: remark.trim(),
      updated_at: new Date().toISOString(),
    });
    setTitle('');
    setRemark('');
    setDialogOpen(false);
    await query.refetch();
    toast.success(t('app.toastCreated'));
  };

  const removeRecord = async (id: string) => {
    await mutation.remove(id);
    await query.refetch();
    toast.info(t('app.toastDeleted'));
  };

  const columns: ColumnDef<RecordRow>[] = [
    { accessorKey: 'title', header: t('columns.title') },
    { accessorKey: 'category', header: t('columns.category') },
    {
      accessorKey: 'status',
      header: t('columns.status'),
      cell: ({ row }) => {
        const s = row.original.status;
        const semantic = s === 'completed' || s === '已完成' ? 'ok' : s === 'pending_confirm' || s === '待确认' ? 'warning' : 'pending';
        return <StatusBadge status={semantic} label={resolveStatusLabel(s)} />;
      },
    },
    { accessorKey: 'remark', header: t('columns.remark') },
    {
      id: 'actions',
      header: t('columns.actions'),
      enableSorting: false,
      meta: { headClassName: 'text-right', cellClassName: 'text-right' },
      cell: ({ row }) => (
        <Button variant="ghost" size="icon-sm" onClick={() => void removeRecord(row.original.id)}>
          <Trash2 size={13} />
        </Button>
      ),
    },
  ];

  return (
    <WorkbenchPage>
      <PageHeader
        title={${JSON.stringify(meta.name)}}
        description={t('app.description')}
        actions={
          <Button size="sm" onClick={() => setDialogOpen(true)}>
            <Plus size={14} /> {t('app.newRecord')}
          </Button>
        }
      />
      <FilterBar>
        <SearchInput
          placeholder={t('app.searchPlaceholder')}
          value={search}
          onChange={setSearch}
          className="min-w-[220px] flex-1"
        />
        <Badge variant="outline" className="rounded-full text-muted-foreground">
          {t('app.count', { count: filtered.length })}
        </Badge>
      </FilterBar>
      <DataTable sortable data={filtered} columns={columns} />
      <Dialog
        open={dialogOpen}
        title={t('dialog.title')}
        onOpenChange={setDialogOpen}
        footer={
          <>
            <Button variant="outline" size="sm" onClick={() => setDialogOpen(false)}>
              {t('dialog.cancel')}
            </Button>
            <Button size="sm" disabled={mutation.busy || !title.trim()} onClick={() => void createRecord()}>
              {t('dialog.save')}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <FormField label={t('dialog.fieldTitle')}>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('dialog.titlePlaceholder')} />
          </FormField>
          <div className="grid grid-cols-2 gap-3">
            <FormField label={t('dialog.fieldCategory')}>
              <Input
                value={category === 'general' ? t('app.defaultCategory') : category}
                onChange={(e) => setCategory(e.target.value)}
              />
            </FormField>
            <FormField label={t('dialog.fieldStatus')}>
              <Select value={status} onValueChange={setStatus}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder={t('dialog.statusPlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="in_progress">{t('status.in_progress')}</SelectItem>
                  <SelectItem value="pending_confirm">{t('status.pending_confirm')}</SelectItem>
                  <SelectItem value="completed">{t('status.completed')}</SelectItem>
                </SelectContent>
              </Select>
            </FormField>
          </div>
          <FormField label={t('dialog.fieldRemark')}>
            <Textarea rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} />
          </FormField>
        </div>
      </Dialog>
    </WorkbenchPage>
  );
}

export default function App() {
  return (
    <I18nextProvider i18n={i18n}>
      <CrudTableContent />
    </I18nextProvider>
  );
}
`;
  return { 'schema.ts': schemaTs, ...i18nFiles, 'App.tsx': appTsx };
}

function splitWorkspaceTemplate(meta: WorkbenchAppMeta): Record<string, string> {
  const schemaTs = `export const schema = {
  tables: [
    {
      name: 'items',
      columns: [
        { name: 'id', type: 'text', primaryKey: true },
        { name: 'title', type: 'text' },
        { name: 'summary', type: 'text', nullable: true },
        { name: 'status', type: 'text', defaultValue: 'open' },
        { name: 'updated_at', type: 'text' },
      ],
    },
  ],
} as const;
`;

  const i18nFiles = buildWorkbenchI18nFiles(
    {
      app: {
        description: meta.description || '双栏事项跟进与复盘工作区',
        newItemPlaceholder: '新增事项...',
        emptyList: '暂无事项',
        saveChanges: '保存更改',
        summaryLabel: '跟进记录',
        summaryPlaceholder: '填写背景、关键数据与后续动作...',
        emptyTitle: '选择一个事项',
        emptyDescription: '从左侧列表选择或新建事项开始跟进。',
        toastCreated: '已创建事项',
        toastUpdated: '已更新详情',
      },
    },
    {
      app: {
        description: meta.description || 'Split-pane tracking and review workspace',
        newItemPlaceholder: 'Add item...',
        emptyList: 'No items yet',
        saveChanges: 'Save changes',
        summaryLabel: 'Follow-up notes',
        summaryPlaceholder: 'Enter context, key metrics, and next actions...',
        emptyTitle: 'Select an item',
        emptyDescription: 'Choose an item from the left list or create a new one to get started.',
        toastCreated: 'Created item',
        toastUpdated: 'Updated details',
      },
    },
  );

  const appTsx = `import { useState } from 'react';
import { Plus } from 'lucide-react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { useItemMutation, useItems, toast } from '@workbench/sdk';
import {
  Button,
  EmptyState,
  FormField,
  Input,
  PageHeader,
  SplitExplorer,
  SplitExplorerItem,
  SplitExplorerMain,
  SplitExplorerSidebar,
  StatusBadge,
  Textarea,
  WorkbenchPage,
} from '@workbench/ui';
import i18n from './i18n';

type WorkItem = { id: string; title: string; summary?: string; status: string; updated_at: string };

function SplitWorkspaceContent() {
  const { t } = useTranslation();
  const query = useItems<WorkItem>('items', { sort: [{ field: 'updated_at', dir: 'desc' }], limit: 100 });
  const mutation = useItemMutation<WorkItem>('items');
  const [selectedId, setSelectedId] = useState<string>('');
  const [newTitle, setNewTitle] = useState('');
  const [summaryDraft, setSummaryDraft] = useState('');

  const selected = query.rows.find((item) => item.id === selectedId) ?? query.rows[0];

  const addItem = async () => {
    if (!newTitle.trim()) return;
    const id = \`item-\${Date.now()}\`;
    await mutation.create({ id, title: newTitle.trim(), summary: '', status: 'open', updated_at: new Date().toISOString() });
    setNewTitle('');
    setSelectedId(id);
    await query.refetch();
    toast.success(t('app.toastCreated'));
  };

  const saveSummary = async () => {
    if (!selected) return;
    await mutation.update(selected.id, { summary: summaryDraft, updated_at: new Date().toISOString() });
    await query.refetch();
    toast.success(t('app.toastUpdated'));
  };

  return (
    <WorkbenchPage>
      <PageHeader
        title={${JSON.stringify(meta.name)}}
        description={t('app.description')}
      />
      <SplitExplorer>
        <SplitExplorerSidebar
          header={
            <div className="flex gap-2">
              <Input
                placeholder={t('app.newItemPlaceholder')}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void addItem();
                }}
              />
              <Button size="icon" onClick={() => void addItem()}>
                <Plus size={14} />
              </Button>
            </div>
          }
        >
          {query.rows.map((item) => (
            <SplitExplorerItem
              key={item.id}
              active={selected?.id === item.id}
              onClick={() => {
                setSelectedId(item.id);
                setSummaryDraft(item.summary ?? '');
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-xs font-medium text-foreground">{item.title}</span>
                <StatusBadge status={item.status === 'done' ? 'ok' : 'pending'} label={item.status} />
              </div>
            </SplitExplorerItem>
          ))}
          {!query.rows.length && (
            <p className="m-0 py-8 text-center text-xs text-muted-foreground">{t('app.emptyList')}</p>
          )}
        </SplitExplorerSidebar>
        <SplitExplorerMain
          toolbar={
            selected ? (
              <>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">{selected.title}</span>
                  <StatusBadge status={selected.status === 'done' ? 'ok' : 'pending'} label={selected.status} />
                </div>
                <Button size="sm" disabled={mutation.busy} onClick={() => void saveSummary()}>
                  {t('app.saveChanges')}
                </Button>
              </>
            ) : undefined
          }
          bodyClassName="p-5"
        >
          {selected ? (
            <FormField label={t('app.summaryLabel')}>
              <Textarea
                rows={10}
                value={summaryDraft || selected.summary || ''}
                onChange={(e) => setSummaryDraft(e.target.value)}
                placeholder={t('app.summaryPlaceholder')}
              />
            </FormField>
          ) : (
            <EmptyState title={t('app.emptyTitle')} description={t('app.emptyDescription')} />
          )}
        </SplitExplorerMain>
      </SplitExplorer>
    </WorkbenchPage>
  );
}

export default function App() {
  return (
    <I18nextProvider i18n={i18n}>
      <SplitWorkspaceContent />
    </I18nextProvider>
  );
}
`;
  return { 'schema.ts': schemaTs, ...i18nFiles, 'App.tsx': appTsx };
}

function blankTemplate(meta: WorkbenchAppMeta): Record<string, string> {
  const schemaTs = `export const schema = {
  tables: [],
} as const;
`;
  const i18nFiles = buildWorkbenchI18nFiles(
    { app: { title: meta.name } },
    { app: { title: meta.name } },
  );
  const appTsx = `import { I18nextProvider } from 'react-i18next';
import { WorkbenchPage } from '@workbench/ui';
import i18n from './i18n';

export default function App() {
  return (
    <I18nextProvider i18n={i18n}>
      <WorkbenchPage>
        <div className="min-h-full" />
      </WorkbenchPage>
    </I18nextProvider>
  );
}
`;
  return { 'schema.ts': schemaTs, ...i18nFiles, 'App.tsx': appTsx };
}

export function generateWorkbenchAppFiles(input: CreateAppTemplateInput): GeneratedAppFiles {
  const template: WorkbenchTemplateId = input.template ?? 'blank';
  const meta = WorkbenchAppMetaSchema.parse({
    id: input.id,
    name: input.name,
    description: input.description ?? '',
    icon: input.icon || defaultIconForTemplate(template),
    template,
    workbenchApiVersion: WORKBENCH_API_VERSION,
    minSeedVersion: input.minSeedVersion ?? '0.4.0',
    datasets: input.datasets ?? [],
    ...(input.datasetProviders && Object.keys(input.datasetProviders).length
      ? { datasetProviders: input.datasetProviders }
      : {}),
    capabilities: input.capabilities ?? [],
    ...(input.refreshSeconds !== undefined ? { refreshSeconds: input.refreshSeconds } : {}),
    ...(input.theme && input.theme.kind !== 'follow-app' ? { theme: input.theme } : {}),
  });

  if (input.catalog && meta.datasets.length) {
    const allowed = new Set(input.catalog.datasets.map((dataset) => dataset.dataset_id));
    const unauthorized = meta.datasets.filter((id) => !allowed.has(id));
    if (unauthorized.length) {
      throw new Error(`Requested datasets are not in the authorized Data Catalog: ${unauthorized.join(', ')}`);
    }
  }

  const templateFiles =
    template === 'data-dashboard'
      ? dashboardTemplate(meta)
      : template === 'crud-table'
        ? crudTableTemplate(meta)
        : template === 'split-workspace'
          ? splitWorkspaceTemplate(meta)
          : blankTemplate(meta);

  return {
    meta,
    files: {
      'meta.json': `${JSON.stringify(meta, null, 2)}\n`,
      ...templateFiles,
    },
  };
}

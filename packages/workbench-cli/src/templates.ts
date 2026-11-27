import {
  WORKBENCH_API_VERSION,
  WorkbenchAppMetaSchema,
  type DataCatalog,
  type WorkbenchAppMeta,
  type WorkbenchTemplateId,
} from '@motus-ai/workbench-sdk/contracts';

export type CreateAppTemplateInput = {
  id: string;
  name: string;
  description?: string;
  icon?: string;
  template?: WorkbenchTemplateId;
  datasets?: string[];
  capabilities?: string[];
  minSeedVersion?: string;
  refreshSeconds?: number;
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

  const appTsx = `import { useMemo, useState } from 'react';
import { RefreshCw, Plus } from 'lucide-react';
import {
  ${primaryDataset ? 'useDatasetQuery, ' : ''}useTableMutation,
  useTableQuery,
  toast,
} from '@workbench/sdk';
import {
  Badge,
  Button,
  Card,
  DataTable,
  Drawer,
  FilterBar,
  FormField,
  Input,
  MetricCard,
  PageHeader,
  Section,
  SimpleBarChart,
  StatGrid,
  Textarea,
  WorkbenchPage,
} from '@workbench/ui';

type NoteRow = {
  id: string;
  external_key: string;
  note: string;
  status: string;
  updated_at: string;
};

export default function App() {
  const [keyword, setKeyword] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState('');
  ${
    primaryDataset
      ? `const dataset = useDatasetQuery<Record<string, unknown>>(${JSON.stringify(primaryDataset)}, { page: 1, page_size: 50 });`
      : `const dataset = { rows: [] as Array<Record<string, unknown>>, total: 0, loading: false, error: null as string | null, refetch: async () => undefined };`
  }
  const notes = useTableQuery<NoteRow>('notes', { orderBy: 'updated_at', desc: true, limit: 100 });
  const noteMutation = useTableMutation<NoteRow>('notes');

  const rows = useMemo(() => {
    const source = dataset.rows.length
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

  const saveNote = async () => {
    const text = draftNote.trim();
    if (!text) return;
    await noteMutation.insert({
      id: \`note-\${Date.now()}\`,
      external_key: selectedKey || \`item-\${Date.now()}\`,
      note: text,
      status: 'open',
      updated_at: new Date().toISOString(),
    });
    setDraftNote('');
    setSelectedKey(null);
    await notes.refetch();
    toast.success('已保存个人跟进备注');
  };

  return (
    <WorkbenchPage>
      <PageHeader
        title={${JSON.stringify(meta.name)}}
        description={${JSON.stringify(meta.description || '实时业务指标与个人跟进看板')}}
        badge={<Badge tone="accent">${primaryDataset ? `数据集: ${primaryDataset}` : '本地模式'}</Badge>}
        actions={
          <>
            <Button onClick={() => void Promise.all([dataset.refetch(), notes.refetch()])}>
              <RefreshCw size={14} /> 刷新
            </Button>
            <Button variant="primary" onClick={() => setSelectedKey('new')}>
              <Plus size={14} /> 添加备注
            </Button>
          </>
        }
      />

      <FilterBar>
        <div className="min-w-[220px] flex-1">
          <Input
            placeholder="按关键词筛选记录..."
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
          />
        </div>
        <Badge>{rows.length} 条记录</Badge>
      </FilterBar>

      <StatGrid columns={3}>
        <MetricCard label="当前展示记录" value={rows.length} hint="随筛选条件实时更新" />
        <MetricCard label="个人待跟进" value={openCount} tone={openCount > 0 ? 'warning' : 'positive'} />
        <MetricCard label="历史备注总数" value={notes.rows.length} />
      </StatGrid>

      <Section title="状态分布">
        <Card>
          <SimpleBarChart
            data={[
              { label: '当前记录', value: rows.length, tone: 'accent' },
              { label: '待跟进备注', value: openCount, tone: 'warning' },
              { label: '已归档备注', value: Math.max(0, notes.rows.length - openCount), tone: 'success' },
            ]}
          />
        </Card>
      </Section>

      <Section title="明细数据" description="点击任意行打开右侧抽屉，添加仅属于自己的本地跟进备注">
        <DataTable
          rows={rows}
          onRowClick={(row) => setSelectedKey(String(row.id ?? row.external_key ?? 'record'))}
          columns={[
            { key: 'id', header: '编号' },
            { key: 'title', header: '内容', render: (row) => String(row.title ?? row.name ?? row.note ?? '—') },
            {
              key: 'status',
              header: '状态',
              render: (row) => <Badge tone={row.status === 'open' ? 'warning' : 'neutral'}>{String(row.status ?? '正常')}</Badge>,
            },
            { key: 'updated_at', header: '更新时间' },
          ]}
        />
      </Section>

      <Drawer open={selectedKey !== null} title="个人跟进备注" onClose={() => setSelectedKey(null)}>
        <FormField label="关联标识">
          <Input value={selectedKey ?? ''} onChange={(event) => setSelectedKey(event.target.value)} />
        </FormField>
        <FormField label="备注内容" hint="仅保存在本机 data.sqlite，不会覆盖工厂主数据">
          <Textarea
            rows={4}
            placeholder="记录异常原因、处理进展或下次复核要点..."
            value={draftNote}
            onChange={(event) => setDraftNote(event.target.value)}
          />
        </FormField>
        <div className="flex justify-end gap-2">
          <Button onClick={() => setSelectedKey(null)}>取消</Button>
          <Button variant="primary" disabled={noteMutation.busy || !draftNote.trim()} onClick={() => void saveNote()}>
            保存备注
          </Button>
        </div>
      </Drawer>
    </WorkbenchPage>
  );
}
`;

  return { 'schema.ts': schemaTs, 'App.tsx': appTsx };
}

function crudTableTemplate(meta: WorkbenchAppMeta): Record<string, string> {
  const schemaTs = `export const schema = {
  tables: [
    {
      name: 'records',
      columns: [
        { name: 'id', type: 'text', primaryKey: true },
        { name: 'title', type: 'text' },
        { name: 'category', type: 'text', defaultValue: '默认' },
        { name: 'status', type: 'text', defaultValue: '进行中' },
        { name: 'remark', type: 'text', nullable: true },
        { name: 'updated_at', type: 'text' },
      ],
    },
  ],
} as const;
`;

  const appTsx = `import { useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTableMutation, useTableQuery, toast } from '@workbench/sdk';
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  FilterBar,
  FormField,
  Input,
  PageHeader,
  Select,
  Textarea,
  WorkbenchPage,
} from '@workbench/ui';

type RecordRow = {
  id: string;
  title: string;
  category: string;
  status: string;
  remark?: string;
  updated_at: string;
};

export default function App() {
  const [search, setSearch] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('常规');
  const [status, setStatus] = useState('进行中');
  const [remark, setRemark] = useState('');

  const query = useTableQuery<RecordRow>('records', { orderBy: 'updated_at', desc: true, limit: 200 });
  const mutation = useTableMutation<RecordRow>('records');

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return query.rows;
    return query.rows.filter((row) =>
      [row.title, row.category, row.status, row.remark ?? ''].join(' ').toLowerCase().includes(needle),
    );
  }, [query.rows, search]);

  const createRecord = async () => {
    if (!title.trim()) return;
    await mutation.insert({
      id: \`rec-\${Date.now()}\`,
      title: title.trim(),
      category,
      status,
      remark: remark.trim(),
      updated_at: new Date().toISOString(),
    });
    setTitle('');
    setRemark('');
    setDialogOpen(false);
    await query.refetch();
    toast.success('已新增记录');
  };

  const removeRecord = async (id: string) => {
    await mutation.remove(id);
    await query.refetch();
    toast.info('已删除记录');
  };

  return (
    <WorkbenchPage>
      <PageHeader
        title={${JSON.stringify(meta.name)}}
        description={${JSON.stringify(meta.description || '本地结构化台账与快速录入')}}
        actions={
          <Button variant="primary" onClick={() => setDialogOpen(true)}>
            <Plus size={14} /> 新建记录
          </Button>
        }
      />
      <FilterBar>
        <div className="min-w-[220px] flex-1">
          <Input placeholder="搜索标题、分类或备注..." value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Badge>{filtered.length} 条</Badge>
      </FilterBar>
      <DataTable
        rows={filtered}
        columns={[
          { key: 'title', header: '标题' },
          { key: 'category', header: '分类' },
          {
            key: 'status',
            header: '状态',
            render: (row) => <Badge tone={row.status === '已完成' ? 'success' : 'accent'}>{row.status}</Badge>,
          },
          { key: 'remark', header: '备注' },
          {
            key: 'actions',
            header: '操作',
            align: 'right',
            render: (row) => (
              <Button variant="ghost" size="sm" onClick={() => void removeRecord(row.id)}>
                <Trash2 size={13} />
              </Button>
            ),
          },
        ]}
      />
      <Dialog
        open={dialogOpen}
        title="新建台账记录"
        onClose={() => setDialogOpen(false)}
        footer={
          <>
            <Button onClick={() => setDialogOpen(false)}>取消</Button>
            <Button variant="primary" disabled={mutation.busy || !title.trim()} onClick={() => void createRecord()}>
              保存
            </Button>
          </>
        }
      >
        <FormField label="标题">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="输入记录标题" />
        </FormField>
        <div className="grid grid-cols-2 gap-3">
          <FormField label="分类">
            <Input value={category} onChange={(e) => setCategory(e.target.value)} />
          </FormField>
          <FormField label="状态">
            <Select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="进行中">进行中</option>
              <option value="待确认">待确认</option>
              <option value="已完成">已完成</option>
            </Select>
          </FormField>
        </div>
        <FormField label="备注">
          <Textarea rows={3} value={remark} onChange={(e) => setRemark(e.target.value)} />
        </FormField>
      </Dialog>
    </WorkbenchPage>
  );
}
`;
  return { 'schema.ts': schemaTs, 'App.tsx': appTsx };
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

  const appTsx = `import { useState } from 'react';
import { Plus } from 'lucide-react';
import { useTableMutation, useTableQuery, toast } from '@workbench/sdk';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FormField,
  Input,
  PageHeader,
  SplitPane,
  Textarea,
  WorkbenchPage,
} from '@workbench/ui';

type WorkItem = { id: string; title: string; summary?: string; status: string; updated_at: string };

export default function App() {
  const query = useTableQuery<WorkItem>('items', { orderBy: 'updated_at', desc: true, limit: 100 });
  const mutation = useTableMutation<WorkItem>('items');
  const [selectedId, setSelectedId] = useState<string>('');
  const [newTitle, setNewTitle] = useState('');
  const [summaryDraft, setSummaryDraft] = useState('');

  const selected = query.rows.find((item) => item.id === selectedId) ?? query.rows[0];

  const addItem = async () => {
    if (!newTitle.trim()) return;
    const id = \`item-\${Date.now()}\`;
    await mutation.insert({ id, title: newTitle.trim(), summary: '', status: 'open', updated_at: new Date().toISOString() });
    setNewTitle('');
    setSelectedId(id);
    await query.refetch();
    toast.success('已创建事项');
  };

  const saveSummary = async () => {
    if (!selected) return;
    await mutation.update(selected.id, { summary: summaryDraft, updated_at: new Date().toISOString() });
    await query.refetch();
    toast.success('已更新详情');
  };

  return (
    <WorkbenchPage>
      <PageHeader
        title={${JSON.stringify(meta.name)}}
        description={${JSON.stringify(meta.description || '双栏事项跟进与复盘工作区')}}
      />
      <SplitPane
        sidebar={
          <Card className="space-y-3">
            <div className="flex gap-2">
              <Input
                placeholder="新增事项..."
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void addItem();
                }}
              />
              <Button variant="primary" onClick={() => void addItem()}>
                <Plus size={14} />
              </Button>
            </div>
            <div className="space-y-1">
              {query.rows.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(item.id);
                    setSummaryDraft(item.summary ?? '');
                  }}
                  className={\`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] transition \${
                    selected?.id === item.id ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/60'
                  }\`}
                >
                  <span className="truncate">{item.title}</span>
                  <Badge tone={item.status === 'done' ? 'success' : 'neutral'}>{item.status}</Badge>
                </button>
              ))}
              {!query.rows.length && <p className="m-0 py-4 text-center text-[12px] text-muted-foreground">暂无事项</p>}
            </div>
          </Card>
        }
        main={
          <Card>
            {selected ? (
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="m-0 text-[16px] font-semibold text-foreground">{selected.title}</h2>
                  <Badge tone={selected.status === 'done' ? 'success' : 'accent'}>{selected.status}</Badge>
                </div>
                <FormField label="跟进记录">
                  <Textarea
                    rows={8}
                    value={summaryDraft || selected.summary || ''}
                    onChange={(e) => setSummaryDraft(e.target.value)}
                    placeholder="填写背景、关键数据与后续动作..."
                  />
                </FormField>
                <div className="flex justify-end gap-2">
                  <Button variant="primary" disabled={mutation.busy} onClick={() => void saveSummary()}>
                    保存更改
                  </Button>
                </div>
              </div>
            ) : (
              <EmptyState title="选择一个事项" description="从左侧列表选择或新建事项开始跟进。" />
            )}
          </Card>
        }
      />
    </WorkbenchPage>
  );
}
`;
  return { 'schema.ts': schemaTs, 'App.tsx': appTsx };
}

function blankTemplate(meta: WorkbenchAppMeta): Record<string, string> {
  const schemaTs = `export const schema = {
  tables: [],
} as const;
`;
  const appTsx = `import { Card, PageHeader, WorkbenchPage } from '@workbench/ui';

export default function App() {
  return (
    <WorkbenchPage>
      <PageHeader
        title={${JSON.stringify(meta.name)}}
        description={${JSON.stringify(meta.description || '空白个人微应用骨架')}}
      />
      <Card>
        <p className="m-0 text-[13px] text-muted-foreground">
          在右侧对话中描述你的业务场景与数据需求，内置 Agent 将在此微应用上增量构建界面与交互。
        </p>
      </Card>
    </WorkbenchPage>
  );
}
`;
  return { 'schema.ts': schemaTs, 'App.tsx': appTsx };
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
    capabilities: input.capabilities ?? [],
    ...(input.refreshSeconds !== undefined ? { refreshSeconds: input.refreshSeconds } : {}),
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

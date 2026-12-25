// @vitest-environment jsdom
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  WorkbenchDatasetCatalogResult,
  WorkbenchMentionSourceResult,
} from '../../../shared/contracts';
import { seedI18nResources } from '../../i18n/resources';
import { WorkbenchMentionPopover, type WorkbenchMentionTab } from './WorkbenchMentionPopover';
import {
  hierarchyNodeCacheKey,
  type WorkbenchMentionHierarchyState,
} from './use-workbench-mention-sources';
import {
  formatInlineResourceRef,
  toPluginMentionTab,
  type WorkbenchMentionCandidate,
} from './workbench-mentions';

function buildCatalog(): WorkbenchDatasetCatalogResult {
  return {
    status: 'ready',
    factoryName: 'MotusAI Seed Edge',
    datasets: [
      {
        datasetId: 'oms_bom_detail',
        displayName: 'TC子件BOM明细',
        description: '成品与子件 SKU 的层阶用量关联表',
        sourceKind: 'sql_db',
        cachePolicy: { kind: 'ttl', ttl_seconds: 300 },
        operations: ['read'],
        providerPluginId: 'com.motusai.seed.edge',
        fields: Array.from({ length: 11 }, (_, idx) => ({
          name: `field_${idx}`,
          label: idx === 0 ? '明细ID' : idx === 1 ? 'BOM主档ID' : `字段${idx + 1}`,
          type: 'string',
        })),
        relations: [
          {
            from_dataset_id: 'oms_bom_detail',
            from_field: 'header_id',
            to_dataset_id: 'oms_bom_header',
            to_field: 'id',
            cardinality: 'many_to_one',
            label: '所属组套主档',
          },
        ],
      },
      {
        datasetId: 'afu_product_category',
        displayName: '产品类目',
        description: '三级类目树与归属品牌维度',
        sourceKind: 'rest_api',
        cachePolicy: { kind: 'no_store' },
        operations: ['read'],
        providerPluginId: 'com.motusai.seed.edge',
        fields: [
          { name: 'id', label: '主键ID', type: 'string' },
          { name: 'code', label: '类目编码', type: 'string' },
        ],
      },
    ],
  };
}

async function createTestI18n() {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: 'zh-CN',
    defaultNS: 'app',
    fallbackLng: 'zh-CN',
    resources: seedI18nResources,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

describe('WorkbenchMentionPopover', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders a compact monochrome single-line list without side cards or inline cache badges', async () => {
    const i18n = await createTestI18n();
    const onActiveIndexChange = vi.fn();
    const onSelect = vi.fn();
    const onRefresh = vi.fn();
    const onClose = vi.fn();

    render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={buildCatalog()}
            loading={false}
            selectedDatasetIds={new Set(['oms_bom_detail'])}
            activeIndex={0}
            onActiveIndexChange={onActiveIndexChange}
            onSelect={onSelect}
            onRefresh={onRefresh}
            onClose={onClose}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    const panel = document.querySelector('[data-slot="mention-popover-panel"]') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.textContent).toContain('MotusAI Seed Edge');
    expect(panel.textContent).not.toContain('企业真实数据集');
    expect(panel.textContent).not.toContain('Esc 关闭');
    expect(document.querySelector('[data-slot="mention-popover-detail-card"]')).toBeNull();

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toContain('TC子件BOM明细');
    expect(options[0]?.textContent).not.toContain('11 个字段');
    expect(options[0]?.textContent).not.toContain('oms_bom_detail');
    expect(options[0]?.textContent).not.toContain('TTL 缓存');

    const title = options[0]?.getAttribute('title') ?? '';
    expect(title).toContain('oms_bom_detail');
    expect(title).toContain('明细ID(field_0)');
    expect(title).toContain('oms_bom_header');

    fireEvent.mouseEnter(options[1]!);
    expect(onActiveIndexChange).toHaveBeenCalledWith(1);

    fireEvent.click(options[1]!);
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ datasetId: 'afu_product_category' }));

    fireEvent.click(screen.getByRole('button', { name: '刷新目录' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows branded provider display name for single connector and supports multi-provider grouping and filtering', async () => {
    const i18n = await createTestI18n();
    const onActiveIndexChange = vi.fn();
    const onSelect = vi.fn();
    const onRefresh = vi.fn();
    const onClose = vi.fn();

    const singleProviderCatalog: WorkbenchDatasetCatalogResult = {
      status: 'ready',
      factoryName: 'MotusAI Seed Edge',
      providers: [
        {
          pluginId: 'com.motusai.seed.edge.org-sinno',
          displayName: 'Sinno 数据网关',
          organizationId: 'sinno',
          organizationName: 'Sinno',
          datasetCount: 1,
        },
      ],
      datasets: [
        {
          datasetId: 'erp_bom',
          displayName: 'ERP BOM信息',
          description: 'BOM 明细',
          cachePolicy: { kind: 'no_store' },
          operations: ['read'],
          providerPluginId: 'com.motusai.seed.edge.org-sinno',
          providerName: 'Sinno 数据网关',
          providerOrganizationName: 'Sinno',
          fields: [{ name: 'id', label: '主键', type: 'string' }],
        },
      ],
    };

    const view = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={false}
            query=""
            catalog={singleProviderCatalog}
            loading={false}
            selectedDatasetIds={new Set()}
            activeIndex={0}
            onActiveIndexChange={onActiveIndexChange}
            onSelect={onSelect}
            onRefresh={onRefresh}
            onClose={onClose}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    expect(document.querySelector('[data-slot="mention-popover-panel"]')).toBeNull();

    view.rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={singleProviderCatalog}
            loading={false}
            selectedDatasetIds={new Set()}
            activeIndex={0}
            onActiveIndexChange={onActiveIndexChange}
            onSelect={onSelect}
            onRefresh={onRefresh}
            onClose={onClose}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    const panel = document.querySelector('[data-slot="mention-popover-panel"]') as HTMLElement;
    expect(panel.textContent).toContain('Sinno 数据网关');
    expect(panel.textContent).not.toContain('MotusAI Seed Edge');
    expect(document.querySelector('[data-slot="mention-provider-tabs"]')).toBeNull();

    const multiProviderCatalog: WorkbenchDatasetCatalogResult = {
      status: 'ready',
      factoryName: 'MotusAI Seed Edge',
      providers: [
        {
          pluginId: 'com.motusai.seed.edge.org-agimx',
          displayName: 'MotusAI Seed Edge',
          organizationId: 'agimx',
          organizationName: 'Agimx',
          datasetCount: 1,
        },
        {
          pluginId: 'com.motusai.seed.edge.org-sinno',
          displayName: 'Sinno 数据网关',
          organizationId: 'sinno',
          organizationName: 'Sinno',
          datasetCount: 1,
        },
      ],
      datasets: [
        {
          datasetId: 'sales_order',
          displayName: 'B2B销售数据',
          description: 'Agimx 销售',
          cachePolicy: { kind: 'no_store' },
          operations: ['read'],
          providerPluginId: 'com.motusai.seed.edge.org-agimx',
          providerName: 'MotusAI Seed Edge',
          providerOrganizationName: 'Agimx',
          fields: [{ name: 'id', label: '主键', type: 'string' }],
        },
        {
          datasetId: 'sales_order',
          displayName: 'ERP BOM信息',
          description: 'Sinno BOM',
          cachePolicy: { kind: 'no_store' },
          operations: ['read'],
          providerPluginId: 'com.motusai.seed.edge.org-sinno',
          providerName: 'Sinno 数据网关',
          providerOrganizationName: 'Sinno',
          fields: [{ name: 'id', label: '主键', type: 'string' }],
        },
      ],
    };

    view.rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={multiProviderCatalog}
            loading={false}
            selectedDatasetIds={new Set()}
            activeIndex={0}
            onActiveIndexChange={onActiveIndexChange}
            onSelect={onSelect}
            onRefresh={onRefresh}
            onClose={onClose}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    expect(document.querySelector('[data-slot="mention-provider-tabs"]')).not.toBeNull();
    expect(document.querySelectorAll('[data-slot="mention-provider-group-header"]')).toHaveLength(2);
    expect(screen.getAllByRole('option')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Sinno 数据网关' }));
    expect(document.querySelectorAll('[data-slot="mention-provider-group-header"]')).toHaveLength(0);
    const sinnoOptions = screen.getAllByRole('option');
    expect(sinnoOptions).toHaveLength(1);
    expect(sinnoOptions[0]?.textContent).toContain('ERP BOM信息');

    // Switch back to All and verify scoped selection only marks the exact provider option with identical datasetId
    fireEvent.click(screen.getByRole('button', { name: '全部' }));
    view.rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={multiProviderCatalog}
            loading={false}
            selectedDatasetIds={new Set(['sales_order@com.motusai.seed.edge.org-sinno'])}
            activeIndex={0}
            onActiveIndexChange={onActiveIndexChange}
            onSelect={onSelect}
            onRefresh={onRefresh}
            onClose={onClose}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );
    const allOptions = screen.getAllByRole('option');
    expect(allOptions).toHaveLength(2);
    expect(allOptions[0]?.getAttribute('aria-selected')).toBe('false');
    expect(allOptions[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('renders org-shared badge for managed_collection catalog items', async () => {
    const i18n = await createTestI18n();
    const orgCatalog: WorkbenchDatasetCatalogResult = {
      status: 'ready',
      factoryName: 'EPL 数据网关',
      datasets: [
        {
          datasetId: 'org.mold_machine_maps',
          displayName: '模具-机台适用表',
          description: 'org.mold_machine_maps',
          sourceKind: 'managed_collection',
          collectionScope: 'org',
          managedOperations: ['read', 'aggregate', 'create', 'update', 'delete'],
          cachePolicy: { kind: 'no_store' },
          operations: ['read', 'aggregate'],
          providerPluginId: 'com.motusai.seed.edge.org-epl',
          providerName: 'EPL 数据网关',
          fields: [{ name: 'mold_code', label: '模具编码', type: 'string' }],
        },
        {
          datasetId: 'epl_sap_machine_list',
          displayName: 'EPL SAP · 机台清单',
          description: '外部机台清单',
          sourceKind: 'sql_db',
          cachePolicy: { kind: 'no_store' },
          operations: ['read'],
          providerPluginId: 'com.motusai.seed.edge.org-epl',
          providerName: 'EPL 数据网关',
          fields: [{ name: 'machine_no', label: '机台号', type: 'string' }],
        },
      ],
    };

    render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={orgCatalog}
            loading={false}
            selectedDatasetIds={new Set()}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toContain('模具-机台适用表');
    expect(options[0]?.textContent).toContain('企业共享');
    expect(options[0]?.querySelector('[data-slot="mention-item-icon-table"]')).not.toBeNull();
    expect(options[1]?.textContent).toContain('EPL SAP · 机台清单');
    expect(options[1]?.querySelector('[data-slot="mention-item-icon-database"]')).not.toBeNull();
  });

  it('shows 全部/工作台/数据表 tabs, caps empty-query workbenches at 5 with View All toggle, and filters both sections', () => {
    const i18n = i18next.createInstance();
    void i18n.init({
      lng: 'zh-CN',
      fallbackLng: 'zh-CN',
      resources: seedI18nResources,
      defaultNS: 'app',
    });

    const workbenches: WorkbenchMentionCandidate[] = Array.from({ length: 7 }, (_, i) => ({
      refId: `local:wb-${i + 1}`,
      source: 'local',
      appId: `wb-${i + 1}`,
      name: `工作台 ${i + 1}`,
      description: i === 6 ? '采购审批专属助手' : '业务应用',
      permission: i % 3 === 0 ? 'owner' : i % 3 === 1 ? 'allow_fork' : 'view_only',
    }));

    const onTabChange = vi.fn();
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={buildCatalog()}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={workbenches}
            selectedWorkbenchIds={new Set()}
            onSelectWorkbench={vi.fn()}
            activeTab="all"
            onActiveTabChange={onTabChange}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    expect(screen.getByRole('button', { name: '全部' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '工作台' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '数据表' })).toBeTruthy();

    // Empty query in 'all' tab caps workbenches at 5 + shows View All + 2 datasets = 7 options
    expect(screen.getAllByRole('option')).toHaveLength(7);
    const viewAllBtn = screen.getByRole('button', { name: /查看全部 7 个工作台/ });
    fireEvent.click(viewAllBtn);
    expect(onTabChange).toHaveBeenCalledWith('workbenches');

    // Searching filters workbenches without the 5-item cap
    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query="采购"
            catalog={buildCatalog()}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={workbenches}
            selectedWorkbenchIds={new Set()}
            onSelectWorkbench={vi.fn()}
            activeTab="all"
            onActiveTabChange={onTabChange}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );
    expect(screen.getAllByRole('option').map((el) => el.textContent)).toEqual([
      expect.stringContaining('工作台 7'),
    ]);

    // Workbenches tab renders all 7 workbenches
    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={buildCatalog()}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={workbenches}
            selectedWorkbenchIds={new Set()}
            onSelectWorkbench={vi.fn()}
            activeTab={'workbenches' as WorkbenchMentionTab}
            onActiveTabChange={onTabChange}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );
    expect(screen.getAllByRole('option')).toHaveLength(7);
  });

  it('reserves a consistent trailing check-mark slot across all visible rows only when at least one item is selected', () => {
    const i18n = i18next.createInstance();
    void i18n.init({
      lng: 'zh-CN',
      fallbackLng: 'zh-CN',
      resources: seedI18nResources,
      defaultNS: 'app',
    });
    const workbenches: WorkbenchMentionCandidate[] = [
      {
        source: 'local',
        refId: 'app-1',
        appId: 'app-1',
        name: '工作台 A',
        description: '',
        permission: 'owner',
      },
      {
        source: 'local',
        refId: 'app-2',
        appId: 'app-2',
        name: '工作台 B',
        description: '',
        permission: 'owner',
      },
    ];

    const { container, rerender } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={buildCatalog()}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={workbenches}
            selectedWorkbenchIds={new Set()}
            onSelectWorkbench={vi.fn()}
            activeTab="all"
            onActiveTabChange={vi.fn()}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    expect(container.querySelectorAll('[data-slot="mention-item-check-slot"]')).toHaveLength(0);

    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={buildCatalog()}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={workbenches}
            selectedWorkbenchIds={new Set(['app-2'])}
            onSelectWorkbench={vi.fn()}
            activeTab="all"
            onActiveTabChange={vi.fn()}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    // 2 workbenches + 2 datasets all reserve the fixed check slot so badges align vertically
    const slots = container.querySelectorAll('[data-slot="mention-item-check-slot"]');
    expect(slots).toHaveLength(4);
    expect(slots[0]?.querySelector('svg')).toBeNull();
    expect(slots[1]?.querySelector('svg')).toBeTruthy();
  });

  it('renders plugin mention source tabs, previews items in all tab, supports dedicated tab and unconfigured state', async () => {
    const i18n = await createTestI18n();
    const sourceKey = 'com.motusai.seed.obsidian-notes/obsidian_notes/mention_list_notes';
    const pluginTab = toPluginMentionTab(sourceKey);
    const mentionSources: WorkbenchMentionSourceResult[] = [
      {
        source: {
          sourceKey,
          providerPluginId: 'com.motusai.seed.obsidian-notes',
          providerName: 'Obsidian 笔记',
          capability: 'obsidian_notes',
          listMethod: 'mention_list_notes',
          resolveMethod: 'mention_resolve_note',
          tabLabel: 'Obsidian',
          supportsSearch: true,
        },
        status: 'ready',
        items: Array.from({ length: 6 }, (_, idx) => ({
          sourceKey,
          providerPluginId: 'com.motusai.seed.obsidian-notes',
          providerName: 'Obsidian 笔记',
          tabLabel: 'Obsidian',
          itemId: `notes/note-${idx + 1}.md`,
          label: `笔记 ${idx + 1}`,
          subtitle: '01 Projects',
          badge: '12-24',
        })),
      },
    ];

    const onTabChange = vi.fn();
    const onSelectResource = vi.fn();
    const noProviderCatalog: WorkbenchDatasetCatalogResult = {
      status: 'no_provider',
      datasets: [],
    };

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={noProviderCatalog}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={[]}
            selectedWorkbenchIds={new Set()}
            onSelectWorkbench={vi.fn()}
            mentionSources={mentionSources}
            selectedResourceRefIds={new Set([formatInlineResourceRef(sourceKey, 'notes/note-2.md')])}
            onSelectResource={onSelectResource}
            activeTab="all"
            onActiveTabChange={onTabChange}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    // Plugin tab appears dynamically next to 全部 / 工作台 / 数据表
    expect(screen.getByRole('button', { name: 'Obsidian' })).toBeTruthy();

    // All tab caps preview at 5 items, shows "View all" jump button, and suppresses redundant no_provider banner
    const allTabOptions = screen.getAllByRole('option');
    expect(allTabOptions).toHaveLength(5);
    expect(allTabOptions[1]?.getAttribute('aria-selected')).toBe('true');
    expect(document.body.textContent).not.toContain('未连接企业数据源');

    fireEvent.click(allTabOptions[0]!);
    expect(onSelectResource).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'notes/note-1.md' }));

    fireEvent.click(screen.getByRole('button', { name: /查看全部 6 条\s*Obsidian/ }));
    expect(onTabChange).toHaveBeenCalledWith(pluginTab);

    // Switching to dedicated plugin tab renders all 6 notes
    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={noProviderCatalog}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={[]}
            selectedWorkbenchIds={new Set()}
            onSelectWorkbench={vi.fn()}
            mentionSources={mentionSources}
            selectedResourceRefIds={new Set()}
            onSelectResource={onSelectResource}
            activeTab={pluginTab}
            onActiveTabChange={onTabChange}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );
    expect(screen.getAllByRole('option')).toHaveLength(6);

    // Unconfigured plugin source shows friendly status message cleanly
    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={noProviderCatalog}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={[]}
            selectedWorkbenchIds={new Set()}
            onSelectWorkbench={vi.fn()}
            mentionSources={[
              {
                ...mentionSources[0]!,
                status: 'unconfigured',
                items: [],
                message: '请先在「Obsidian 笔记」插件设置中选择目标笔记库。',
              },
            ]}
            selectedResourceRefIds={new Set()}
            onSelectResource={onSelectResource}
            activeTab={pluginTab}
            onActiveTabChange={onTabChange}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );
    expect(screen.queryAllByRole('option')).toHaveLength(0);
    expect(document.body.textContent).toContain('请先在「Obsidian 笔记」插件设置中选择目标笔记库。');
  });

  it('renders an inline collapsible folder tree in hierarchical plugin tab and falls back to flat search on query', async () => {
    const i18n = await createTestI18n();
    const sourceKey = 'com.motusai.seed.obsidian-notes/obsidian_notes/mention_list_notes';
    const pluginTab = toPluginMentionTab(sourceKey);
    const mentionSources: WorkbenchMentionSourceResult[] = [
      {
        source: {
          sourceKey,
          providerPluginId: 'com.motusai.seed.obsidian-notes',
          providerName: 'Obsidian 笔记',
          capability: 'obsidian_notes',
          listMethod: 'mention_list_notes',
          resolveMethod: 'mention_resolve_note',
          tabLabel: 'Obsidian',
          supportsSearch: true,
          supportsHierarchy: true,
        },
        status: 'ready',
        items: [
          {
            sourceKey,
            providerPluginId: 'com.motusai.seed.obsidian-notes',
            providerName: 'Obsidian 笔记',
            tabLabel: 'Obsidian',
            itemId: '工作资料/周报-2026-12-14.md',
            label: '周报-2026-12-14',
            subtitle: '工作资料',
            badge: '12-14',
          },
        ],
      },
    ];

    const hierarchyState: WorkbenchMentionHierarchyState = {
      childrenByNodeKey: {
        [hierarchyNodeCacheKey(sourceKey, '')]: [
          {
            sourceKey,
            providerPluginId: 'com.motusai.seed.obsidian-notes',
            providerName: 'Obsidian 笔记',
            tabLabel: 'Obsidian',
            itemId: '工作资料',
            itemKind: 'folder',
            hasChildren: true,
            label: '工作资料',
          },
          {
            sourceKey,
            providerPluginId: 'com.motusai.seed.obsidian-notes',
            providerName: 'Obsidian 笔记',
            tabLabel: 'Obsidian',
            itemId: '空目录',
            itemKind: 'folder',
            hasChildren: true,
            label: '空目录',
          },
          {
            sourceKey,
            providerPluginId: 'com.motusai.seed.obsidian-notes',
            providerName: 'Obsidian 笔记',
            tabLabel: 'Obsidian',
            itemId: '根目录笔记.md',
            label: '根目录笔记',
            subtitle: 'Obsidian Vault',
            badge: '12-21',
          },
        ],
        [hierarchyNodeCacheKey(sourceKey, '工作资料')]: [
          {
            sourceKey,
            providerPluginId: 'com.motusai.seed.obsidian-notes',
            providerName: 'Obsidian 笔记',
            tabLabel: 'Obsidian',
            itemId: '工作资料/周报-2026-12-14.md',
            label: '周报-2026-12-14',
            subtitle: '工作资料',
            badge: '12-14',
          },
        ],
        [hierarchyNodeCacheKey(sourceKey, '空目录')]: [],
      },
      loadingNodeKeys: new Set(),
      expandedFolderIdsBySource: {
        [sourceKey]: new Set(['工作资料', '空目录']),
      },
    };

    const onToggleResourceFolder = vi.fn();
    const onSelectResource = vi.fn();
    const noProviderCatalog: WorkbenchDatasetCatalogResult = { status: 'no_provider', datasets: [] };

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={noProviderCatalog}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={[]}
            mentionSources={mentionSources}
            hierarchyState={hierarchyState}
            selectedResourceRefIds={
              new Set([formatInlineResourceRef(sourceKey, '工作资料/周报-2026-12-14.md')])
            }
            onSelectResource={onSelectResource}
            onToggleResourceFolder={onToggleResourceFolder}
            activeTab={pluginTab}
            onActiveTabChange={vi.fn()}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    expect(document.querySelector('[data-slot="mention-resource-tree"]')).not.toBeNull();
    const options = screen.getAllByRole('option');
    // 2 folders + 1 nested file + 1 root file = 4 interactive options (empty-folder label is non-option)
    expect(options).toHaveLength(4);
    expect(options[0]?.getAttribute('aria-expanded')).toBe('true');
    expect(options[1]?.textContent).toContain('周报-2026-12-14');
    expect(options[1]?.getAttribute('aria-selected')).toBe('true');
    expect(document.querySelector('[data-slot="mention-tree-empty-folder"]')?.textContent).toContain(
      '空文件夹',
    );

    fireEvent.click(options[0]!);
    expect(onToggleResourceFolder).toHaveBeenCalledWith(sourceKey, '工作资料');

    fireEvent.click(options[1]!);
    expect(onSelectResource).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: '工作资料/周报-2026-12-14.md' }),
    );

    // Non-empty query switches back from tree view to flat full-vault search results
    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query="周报"
            catalog={noProviderCatalog}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={[]}
            mentionSources={mentionSources}
            hierarchyState={hierarchyState}
            selectedResourceRefIds={new Set()}
            onSelectResource={onSelectResource}
            onToggleResourceFolder={onToggleResourceFolder}
            activeTab={pluginTab}
            onActiveTabChange={vi.fn()}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );
    expect(document.querySelector('[data-slot="mention-resource-tree"]')).toBeNull();
    expect(screen.getAllByRole('option')).toHaveLength(1);
    expect(screen.getAllByRole('option')[0]?.textContent).toContain('工作资料');
  });

  it('renders built-in Delegate Playbooks mention tab with dedicated icon and selection callback', async () => {
    const i18n = await createTestI18n();
    const sourceKey = 'builtin.browser/browser/playbooks';
    const onSelectResource = vi.fn();
    const mentionSources: WorkbenchMentionSourceResult[] = [
      {
        source: {
          sourceKey,
          providerPluginId: 'builtin.browser',
          providerName: '代劳浏览器',
          capability: 'browser',
          listMethod: 'list_playbooks',
          resolveMethod: 'get_playbook',
          tabLabel: '代劳剧本',
          supportsSearch: true,
        },
        status: 'ready',
        items: [
          {
            sourceKey,
            providerPluginId: 'builtin.browser',
            providerName: '代劳浏览器',
            tabLabel: '代劳剧本',
            itemId: 'pb-erp-orders',
            label: '抓取每日待发货订单',
            subtitle: 'erp.company.com',
            badge: '4 步',
          },
        ],
      },
    ];

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchMentionPopover
            open={true}
            query=""
            catalog={{ status: 'no_provider', datasets: [], fetchedAt: '2026-12-25T00:00:00Z' }}
            loading={false}
            selectedDatasetIds={new Set()}
            workbenches={[]}
            mentionSources={mentionSources}
            selectedResourceRefIds={new Set()}
            onSelectResource={onSelectResource}
            activeTab={toPluginMentionTab(sourceKey)}
            onActiveTabChange={vi.fn()}
            activeIndex={0}
            onActiveIndexChange={vi.fn()}
            onSelect={vi.fn()}
            onRefresh={vi.fn()}
            onClose={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    expect(screen.getByRole('button', { name: /代劳剧本/ })).toBeTruthy();
    expect(container.querySelector('[data-slot="mention-item-icon-playbook"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('option', { name: /抓取每日待发货订单/ }));
    expect(onSelectResource).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceKey,
        itemId: 'pb-erp-orders',
        label: '抓取每日待发货订单',
      }),
    );
  });
});

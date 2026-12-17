// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { WorkbenchDatasetCatalogItem } from '../../../shared/contracts';
import { workbenchAttachmentSchema } from '../../../shared/validation';
import { buildPromptAttachmentsPayload } from '../../../agent-runtime/session-engine.mjs';
import { parsePromptAttachmentsDisplay } from './workbench-attachments';
import {
  datasetItemToAttachment,
  detectActiveMention,
  extractInlineDatasetIds,
  filterDatasetsByQuery,
  formatInlineDatasetHtml,
  formatInlineDatasetPlainText,
  formatInlineDatasetRef,
  formatInlineDatasetToken,
  hasInlineDatasetToken,
  parseInlineDatasetHtml,
  parseInlineDatasetRef,
  parseInlineDatasetTokens,
  stripInlineDatasetTokens,
} from './workbench-mentions';

const SAMPLE_DATASETS: WorkbenchDatasetCatalogItem[] = [
  {
    datasetId: 'mes.work_orders',
    displayName: '生产工单台账',
    description: '车间工单排产与完工进度',
    sourceKind: 'sql_db',
    cachePolicy: { kind: 'no_store' },
    operations: ['read', 'aggregate'],
    providerPluginId: 'com.motusai.seed.edge',
    fields: [
      { name: 'order_no', label: '工单号', type: 'string', filterable: true },
      { name: 'line_name', label: '产线', type: 'enum', enum_values: ['A线', 'B线'], filterable: true },
      { name: 'yield_rate', label: '良率', type: 'number', sortable: true },
    ],
    relations: [
      {
        from_dataset_id: 'mes.work_orders',
        from_field: 'sku_code',
        to_dataset_id: 'erp.inventory_balance',
        to_field: 'sku_code',
        cardinality: 'many_to_one',
        label: '对应物料库存',
      },
    ],
  },
  {
    datasetId: 'erp.inventory_balance',
    displayName: '物料库存结存',
    description: '实时仓库安全库存与在途量',
    sourceKind: 'rest_api',
    cachePolicy: { kind: 'ttl', ttl_seconds: 300 },
    operations: ['read'],
    providerPluginId: 'com.motusai.seed.edge',
    fields: [
      { name: 'sku_code', label: '物料编码', type: 'string' },
      { name: 'stock_qty', label: '当前库存', type: 'number' },
    ],
  },
];

describe('workbench @ mention helpers', () => {
  it('detects @ mentions cleanly at start, after whitespace, or after punctuation while ignoring email addresses', () => {
    expect(detectActiveMention('@', 1)).toEqual({ startIndex: 0, endIndex: 1, query: '' });
    expect(detectActiveMention('@工单', 3)).toEqual({ startIndex: 0, endIndex: 3, query: '工单' });
    expect(detectActiveMention('查看 @inventory 情况', 13)).toEqual({
      startIndex: 3,
      endIndex: 13,
      query: 'inventory',
    });
    expect(detectActiveMention('结合，@work_orders做看板', 15)).toEqual({
      startIndex: 3,
      endIndex: 15,
      query: 'work_orders',
    });

    // Email address should not trigger mention popover
    expect(detectActiveMention('user@example.com', 16)).toBeNull();
    // Space ends the active mention query
    expect(detectActiveMention('@工单 然后统计', 8)).toBeNull();
  });

  it('formats, parses, deduplicates in order, and renders plain text for inline dataset tokens', () => {
    const tokenHeader = formatInlineDatasetToken('oms_bom_header', 'TC组套主档');
    const tokenDetail = formatInlineDatasetToken('oms_bom_detail', 'TC子件[BOM]明细');
    expect(tokenHeader).toBe('@[TC组套主档](dataset:oms_bom_header)');
    expect(tokenDetail).toBe('@[TC子件(BOM)明细](dataset:oms_bom_detail)');

    const sentence = `帮我把 ${tokenHeader} 和 ${tokenDetail} 关联起来，按 ${tokenHeader} 统计`;
    expect(hasInlineDatasetToken(sentence)).toBe(true);
    expect(extractInlineDatasetIds(sentence)).toEqual(['oms_bom_header', 'oms_bom_detail']);
    expect(formatInlineDatasetPlainText(sentence)).toBe(
      '帮我把 @TC组套主档 和 @TC子件(BOM)明细 关联起来，按 @TC组套主档 统计',
    );
    expect(stripInlineDatasetTokens('@[供应商主数据](dataset:supplier_master) 这个表的关联关系是啥')).toBe(
      '供应商主数据 这个表的关联关系是啥',
    );

    const segments = parseInlineDatasetTokens(sentence);
    expect(segments[0]).toEqual({ type: 'text', text: '帮我把 ' });
    expect(segments[1]).toEqual({
      type: 'entity',
      entity: { kind: 'dataset', id: 'oms_bom_header', label: 'TC组套主档' },
    });
    expect(segments[2]).toEqual({ type: 'text', text: ' 和 ' });
    expect(segments[3]).toEqual({
      type: 'entity',
      entity: { kind: 'dataset', id: 'oms_bom_detail', label: 'TC子件(BOM)明细' },
    });
  });

  it('filters datasets by Chinese displayName, datasetId, description, or field labels', () => {
    expect(filterDatasetsByQuery(SAMPLE_DATASETS, '')).toHaveLength(2);
    expect(filterDatasetsByQuery(SAMPLE_DATASETS, '工单').map((d) => d.datasetId)).toEqual(['mes.work_orders']);
    expect(filterDatasetsByQuery(SAMPLE_DATASETS, 'erp.inventory').map((d) => d.datasetId)).toEqual([
      'erp.inventory_balance',
    ]);
    expect(filterDatasetsByQuery(SAMPLE_DATASETS, '良率').map((d) => d.datasetId)).toEqual(['mes.work_orders']);
  });

  it('converts catalog item to structured WorkbenchBuildAttachment dataset payload', () => {
    const attachment = datasetItemToAttachment(SAMPLE_DATASETS[0]!);
    expect(attachment).toMatchObject({
      kind: 'dataset',
      datasetId: 'mes.work_orders',
      displayName: '生产工单台账',
      sourceKind: 'sql_db',
      cachePolicy: { kind: 'no_store' },
      operations: ['read', 'aggregate'],
    });
    expect(attachment.fields).toHaveLength(3);
    expect(attachment.relations).toEqual([
      expect.objectContaining({
        from_dataset_id: 'mes.work_orders',
        to_dataset_id: 'erp.inventory_balance',
        label: '对应物料库存',
      }),
    ]);
    expect(workbenchAttachmentSchema.parse(attachment)).toEqual(attachment);
  });

  it('encodes/parses org-scoped inline dataset refs and preserves provider metadata on attachments', () => {
    const scopedRef = formatInlineDatasetRef('sales_order', 'com.motusai.seed.edge.org-sinno');
    expect(scopedRef).toBe('sales_order@com.motusai.seed.edge.org-sinno');
    expect(parseInlineDatasetRef(scopedRef)).toEqual({
      datasetId: 'sales_order',
      providerPluginId: 'com.motusai.seed.edge.org-sinno',
    });
    expect(parseInlineDatasetRef('sales_order')).toEqual({ datasetId: 'sales_order' });

    const token = formatInlineDatasetToken('sales_order', '中研销售', 'com.motusai.seed.edge.org-sinno');
    expect(token).toBe('@[中研销售](dataset:sales_order@com.motusai.seed.edge.org-sinno)');
    expect(extractInlineDatasetIds(token)).toEqual([scopedRef]);
    // Idempotent when called with an already-scoped datasetId (e.g. from PromptRichEditor renderText/serializeParagraph)
    expect(formatInlineDatasetToken(scopedRef, '中研销售')).toBe(token);

    const attachment = datasetItemToAttachment({
      ...SAMPLE_DATASETS[0]!,
      datasetId: 'sales_order',
      displayName: '中研销售',
      providerPluginId: 'com.motusai.seed.edge.org-sinno',
      providerName: 'Sinno 数据网关',
    });
    expect(attachment).toMatchObject({
      kind: 'dataset',
      datasetId: 'sales_order',
      providerPluginId: 'com.motusai.seed.edge.org-sinno',
      providerName: 'Sinno 数据网关',
    });
    expect(workbenchAttachmentSchema.parse(attachment)).toEqual(attachment);
  });

  it('serializes and parses structured inline dataset HTML round-trips for clipboard copy/paste', () => {
    expect(formatInlineDatasetHtml('纯文本不包含表引用')).toBeUndefined();
    expect(parseInlineDatasetHtml('<p>普通段落</p>')).toBeNull();

    const source =
      '@[SCM 灌装日报表](dataset:scm_filling_daily) 帮我查一下 <MO5905A159>\n\n再对比 @[销售 & 出货](dataset:sales_out)';
    const html = formatInlineDatasetHtml(source);
    expect(html).toBeDefined();
    expect(html).toContain('data-inline-entity="dataset"');
    expect(html).toContain('data-entity-id="scm_filling_daily"');
    expect(html).toContain('&lt;MO5905A159&gt;');
    expect(html).toContain('&amp; 出货');
    expect(parseInlineDatasetHtml(html!)).toBe(source);

    // Chromium clipboard wrapper with empty <p><br></p> and pretty whitespace between blocks
    const chromiumHtml = `<!--StartFragment-->\n<p><span data-inline-entity="dataset" data-entity-id="scm_filling_daily" data-entity-label="SCM 灌装日报表">@SCM 灌装日报表</span> 查询</p>\n<p><br></p>\n<p>第二段</p><!--EndFragment-->`;
    expect(parseInlineDatasetHtml(chromiumHtml)).toBe(
      '@[SCM 灌装日报表](dataset:scm_filling_daily) 查询\n\n第二段',
    );
  });

  it('validates org-shared managed collection attachments and formats prompt/display payload', () => {
    const attachment = datasetItemToAttachment({
      ...SAMPLE_DATASETS[0]!,
      datasetId: 'org.mold_machine_maps',
      displayName: '模具-机台适用表',
      sourceKind: 'managed_collection',
      collectionScope: 'org',
      operations: ['read', 'aggregate'],
      managedOperations: ['read', 'aggregate', 'create', 'update', 'delete'],
      providerPluginId: 'com.motusai.seed.edge',
      providerName: 'EPL 数据网关',
    });

    expect(workbenchAttachmentSchema.parse(attachment)).toEqual(attachment);

    const payload = buildPromptAttachmentsPayload(
      '按这张企业共享表查询并更新机台模具映射',
      [attachment],
      '',
      true,
    );
    expect(payload.effectiveText).toContain(
      '[Referenced enterprise shared collections (Edge Managed Collections) — read/write via useItems(key) & useItemMutation(key) from @workbench/sdk (NEVER useDatasetQuery; NEVER add org.*/plg_*/wb_* keys to meta.json datasets), and inspect samples with workbench_preview_dataset]',
    );
    expect(payload.effectiveText).toContain('collection_key="org.mold_machine_maps"');
    expect(payload.effectiveText).toContain('operations=[read,aggregate,create,update,delete]');
    expect(payload.effectiveText).not.toContain(
      '[Referenced live enterprise datasets — bind via useDatasetQuery',
    );

    const parsed = parsePromptAttachmentsDisplay(payload.effectiveText);
    expect(parsed.text).toBe('按这张企业共享表查询并更新机台模具映射');
    expect(parsed.attachedFileNames).toEqual(['模具-机台适用表']);
  });

  it('ranks displayName/datasetId exact & prefix hits before description hits while keeping provider groups contiguous', () => {
    const base = SAMPLE_DATASETS[0]!;
    const datasets: WorkbenchDatasetCatalogItem[] = [
      {
        ...base,
        providerPluginId: 'com.motusai.seed.edge.org-a',
        datasetId: 'bom_notes',
        displayName: 'BOM 物料关系',
        description: '包含 AI 推理备注与字段',
      },
      {
        ...base,
        providerPluginId: 'com.motusai.seed.edge.org-b',
        datasetId: 'org.b_ai_items',
        displayName: 'AI 质检记录',
        description: '企业 B 质检',
      },
      {
        ...base,
        providerPluginId: 'com.motusai.seed.edge.org-a',
        datasetId: 'daily_ai_summary',
        displayName: '每日 AI 汇总',
        description: '摘要表',
      },
      {
        ...base,
        providerPluginId: 'com.motusai.seed.edge.org-a',
        datasetId: 'org.ai_model_configs',
        displayName: 'AI 模型配置',
        description: '模型配置',
        sourceKind: 'managed_collection',
        collectionScope: 'org',
      },
    ];

    const filtered = filterDatasetsByQuery(datasets, 'ai');
    expect(filtered.map((d) => d.datasetId)).toEqual([
      'org.ai_model_configs',
      'daily_ai_summary',
      'bom_notes',
      'org.b_ai_items',
    ]);
  });
});

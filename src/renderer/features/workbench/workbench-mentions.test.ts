import { describe, expect, it } from 'vitest';
import type { WorkbenchDatasetCatalogItem } from '../../../shared/contracts';
import {
  applyMentionSelection,
  datasetItemToAttachment,
  detectActiveMention,
  filterDatasetsByQuery,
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

  it('clears the @query token without leaving awkward double spaces', () => {
    const text = '请基于 @工单 做一个趋势看板';
    const match = detectActiveMention(text, 7)!;
    const result = applyMentionSelection(text, match);
    expect(result).toEqual({
      nextText: '请基于 做一个趋势看板',
      nextCaret: 4,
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
  });
});

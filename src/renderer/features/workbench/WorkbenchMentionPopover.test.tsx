// @vitest-environment jsdom
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkbenchDatasetCatalogResult } from '../../../shared/contracts';
import { seedI18nResources } from '../../i18n/resources';
import { WorkbenchMentionPopover } from './WorkbenchMentionPopover';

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
});

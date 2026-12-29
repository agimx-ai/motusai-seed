// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CanvasAnnotationsPreviewCard,
  CanvasAnnotationsSummaryPill,
  type CanvasAnnotationTrayItem,
} from './CanvasAnnotationsTray';

describe('CanvasAnnotationsTray unified annotation & reference modes', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders single reference inline kind/label and multi-reference count pill cleanly', () => {
    const onClearAll = vi.fn();
    const { rerender } = render(
      <CanvasAnnotationsSummaryPill
        count={1}
        variant="reference"
        singleKind="SKU"
        singleLabel="阿芙11籽眼部精华油"
        onClearAll={onClearAll}
      />,
    );

    expect(screen.getByText('SKU')).toBeTruthy();
    expect(screen.getByText('阿芙11籽眼部精华油')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '清空引用' }));
    expect(onClearAll).toHaveBeenCalledTimes(1);

    rerender(
      <CanvasAnnotationsSummaryPill
        count={3}
        variant="reference"
        singleKind="SKU"
        singleLabel="阿芙11籽眼部精华油"
      />,
    );
    expect(screen.getByText('3 条引用')).toBeTruthy();
  });

  it('renders entity references with kind + summary and omits canvas focus button, while keeping focus button for DOM items', () => {
    const onFocusItem = vi.fn();
    const onRemoveItem = vi.fn();
    const items: CanvasAnnotationTrayItem[] = [
      {
        id: 'sku:14010002',
        key: 'sku:14010002',
        index: 1,
        mode: 'entity',
        kind: 'SKU',
        label: '阿芙11籽眼部精华油',
        summary: '现货 45 件 · 周转 8 天',
      },
      {
        id: 'sel-2',
        key: 'sel-2',
        index: 2,
        mode: 'element',
        tagName: 'section',
        label: '销售趋势',
      },
    ];

    render(
      <CanvasAnnotationsPreviewCard
        variant="reference"
        items={items}
        onFocusItem={onFocusItem}
        onRemoveItem={onRemoveItem}
      />,
    );

    expect(screen.getByText('SKU')).toBeTruthy();
    expect(screen.getByText('阿芙11籽眼部精华油')).toBeTruthy();
    expect(screen.getByText('现货 45 件 · 周转 8 天')).toBeTruthy();
    expect(screen.queryByText('未添加评论')).toBeNull();

    // Only the DOM element item should have a locate/note button, not the entity item.
    expect(screen.queryByRole('button', { name: '定位并补充引用 1' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '定位并补充引用 2' }));
    expect(onFocusItem).toHaveBeenCalledWith('sel-2');

    fireEvent.click(screen.getByRole('button', { name: '移除引用 1' }));
    expect(onRemoveItem).toHaveBeenCalledWith('sku:14010002');
  });
});

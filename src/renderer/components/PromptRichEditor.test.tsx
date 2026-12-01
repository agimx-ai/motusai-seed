// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractInlineDatasetIds } from '../features/workbench/workbench-mentions';
import {
  PromptRichEditor,
  type PromptRichEditorHandle,
  type PromptRichMentionMatch,
} from './PromptRichEditor';

if (typeof Element !== 'undefined' && !Element.prototype.getClientRects) {
  Element.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
}
if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
}
if (typeof Range !== 'undefined' && !Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () =>
    ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) }) as DOMRect;
}

describe('PromptRichEditor inline atomic entities', () => {
  afterEach(() => {
    cleanup();
  });

  it('inserts inline dataset entities in exact sentence order and preserves appearance order for the Agent', () => {
    const editorRef = createRef<PromptRichEditorHandle>();
    const onChange = vi.fn();
    const matches: Array<PromptRichMentionMatch | null> = [];

    const { rerender } = render(
      <PromptRichEditor
        ref={editorRef}
        value="帮我把 @TC组"
        onChange={onChange}
        onMentionMatch={(m) => matches.push(m)}
        getEntityTooltip={(_kind, id) => `tooltip:${id}`}
      />,
    );

    act(() => {
      editorRef.current?.insertInlineEntity(
        { kind: 'dataset', id: 'oms_bom_header', label: 'TC组套主档' },
        { from: 5, to: 9 },
      );
    });

    const firstSerialized = onChange.mock.calls.at(-1)?.[0] as string;
    expect(firstSerialized).toBe('帮我把 @[TC组套主档](dataset:oms_bom_header) ');

    const textbox = screen.getByRole('textbox');
    const firstChip = textbox.querySelector('[data-inline-entity="dataset"][data-entity-id="oms_bom_header"]');
    expect(firstChip?.textContent).toBe('TC组套主档');
    expect(firstChip?.getAttribute('contenteditable')).toBe('false');
    expect(firstChip?.getAttribute('title')).toBe('tooltip:oms_bom_header');

    // Continue typing after the first inline entity and insert a second entity
    rerender(
      <PromptRichEditor
        ref={editorRef}
        value={`${firstSerialized}和 @BOM`}
        onChange={onChange}
        onMentionMatch={(m) => matches.push(m)}
      />,
    );

    act(() => {
      // "帮我把 " (1 + 4 = 5) + entity(nodeSize 1) + " 和 @BOM" -> end of doc is length before </p>
      const rawDocText = firstSerialized;
      expect(rawDocText).toBeTruthy();
      editorRef.current?.focus('end');
      editorRef.current?.insertInlineEntity(
        { kind: 'dataset', id: 'oms_bom_detail', label: 'TC子件BOM明细' },
        { from: 9, to: 13 },
      );
    });

    const secondSerialized = onChange.mock.calls.at(-1)?.[0] as string;
    rerender(
      <PromptRichEditor
        ref={editorRef}
        value={`${secondSerialized}关联起来，按主档统计明细数`}
        onChange={onChange}
      />,
    );

    const finalValue = `${secondSerialized}关联起来，按主档统计明细数`;
    expect(finalValue).toBe(
      '帮我把 @[TC组套主档](dataset:oms_bom_header) 和 @[TC子件BOM明细](dataset:oms_bom_detail) 关联起来，按主档统计明细数',
    );
    expect(extractInlineDatasetIds(finalValue)).toEqual(['oms_bom_header', 'oms_bom_detail']);
  });

  it('hydrates inline chips from external value sync and deletes an inline entity atomically', () => {
    const editorRef = createRef<PromptRichEditorHandle>();
    const onChange = vi.fn();

    render(
      <PromptRichEditor
        ref={editorRef}
        value="统计 @[产品类目](dataset:afu_product_category) 数量"
        onChange={onChange}
      />,
    );

    const textbox = screen.getByRole('textbox');
    expect(textbox.querySelectorAll('[data-inline-entity="dataset"]')).toHaveLength(1);
    expect(textbox.textContent).toBe('统计 产品类目 数量');

    // Submit / Esc key forwarding respects preventDefault()
    const keySpy = vi.fn((event: KeyboardEvent) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
      }
    });
    cleanup();

    render(
      <PromptRichEditor
        ref={editorRef}
        value="统计 @[产品类目](dataset:afu_product_category)"
        onChange={onChange}
        onKeyDown={keySpy}
      />,
    );
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    expect(keySpy).toHaveBeenCalledTimes(1);

    // Atomic Backspace deletion: pressing Backspace right after the entity removes the whole chip
    onChange.mockClear();
    act(() => {
      editorRef.current?.focus('end');
    });
    const el = screen.getByRole('textbox');
    expect(el.querySelectorAll('[data-inline-entity="dataset"]')).toHaveLength(1);
    fireEvent.keyDown(el, { key: 'Backspace', code: 'Backspace', keyCode: 8 });
    expect(onChange).toHaveBeenCalledWith('统计 ');
    expect(el.querySelectorAll('[data-inline-entity="dataset"]')).toHaveLength(0);
  });
});

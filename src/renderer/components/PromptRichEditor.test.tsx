// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractInlineDatasetIds,
  formatInlineDatasetHtml,
} from '../features/workbench/workbench-mentions';
import {
  InlineDatasetBadge,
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

  it('aligns inline label text on native baseline and parses pasted entity tokens & HTML spans', () => {
    const editorRef = createRef<PromptRichEditorHandle>();
    const onChange = vi.fn();

    render(
      <div>
        <PromptRichEditor
          ref={editorRef}
          value="帮我做过 @[销售订单头](dataset:oms_sales_order_header)"
          onChange={onChange}
        />
        <InlineDatasetBadge id="oms_sales_order_header" label="销售订单头" />
      </div>,
    );

    const textbox = screen.getByRole('textbox');
    const editorChip = textbox.querySelector('[data-inline-entity="dataset"]') as HTMLElement | null;
    expect(editorChip?.className).toContain('inline');
    expect(editorChip?.className).toContain('whitespace-normal');
    expect(editorChip?.className).toContain('break-words');
    expect(editorChip?.className).not.toContain('whitespace-nowrap');
    expect(editorChip?.className).not.toContain('inline-flex');
    expect(editorChip?.className).not.toContain('align-[-0.18em]');
    expect(editorChip?.className).toContain('text-[#007aff]');
    expect(editorChip?.firstElementChild?.className).toContain('align-middle');
    expect(editorChip?.firstElementChild?.className).toContain('-top-[1px]');
    expect(editorChip?.firstElementChild?.className).toContain('bg-[#007aff]');

    const bubbleChips = document.querySelectorAll('[data-inline-entity="dataset"]');
    const badgeChip = bubbleChips[bubbleChips.length - 1] as HTMLElement | undefined;
    expect(badgeChip?.getAttribute('data-entity-id')).toBe('oms_sales_order_header');
    expect(badgeChip?.getAttribute('data-entity-label')).toBe('销售订单头');
    expect(badgeChip?.className).toContain('inline');
    expect(badgeChip?.className).toContain('whitespace-normal');
    expect(badgeChip?.className).toContain('break-words');
    expect(badgeChip?.className).not.toContain('whitespace-nowrap');
    expect(badgeChip?.className).toContain('text-[#007aff]');
    expect(badgeChip?.className).not.toContain('inline-flex');
    expect(badgeChip?.firstElementChild?.className).toContain('align-middle');
    expect(badgeChip?.firstElementChild?.className).toContain('-top-[1px]');
    expect(badgeChip?.firstElementChild?.className).toContain('bg-[#007aff]');

    // Pasting plain text containing dataset tokens (multi-line) parses into real atomic inline chips
    onChange.mockClear();
    cleanup();
    render(<PromptRichEditor ref={editorRef} value="" onChange={onChange} />);
    const pasteTarget = screen.getByRole('textbox');

    const plainClipboard = {
      files: [],
      getData: (type: string) =>
        type === 'text/plain'
          ? '帮我做过 @[销售订单头](dataset:oms_sales_order_header) 哈哈哈\n关联 @[TC子件BOM明细](dataset:oms_bom_detail)'
          : '',
    };
    fireEvent.paste(pasteTarget, { clipboardData: plainClipboard });

    expect(pasteTarget.querySelectorAll('[data-inline-entity="dataset"]')).toHaveLength(2);
    expect(onChange).toHaveBeenCalledWith(
      '帮我做过 @[销售订单头](dataset:oms_sales_order_header) 哈哈哈\n关联 @[TC子件BOM明细](dataset:oms_bom_detail)',
    );

    // Pasting copied user message (text/plain displays @Label while text/html preserves dataset entity metadata)
    onChange.mockClear();
    cleanup();
    render(<PromptRichEditor ref={editorRef} value="" onChange={onChange} />);
    const htmlPasteTarget = screen.getByRole('textbox');
    const copiedSource =
      '@[SCM 灌装日报表](dataset:scm_filling_daily) 帮我查一下这个制令单号MO5905A159的日期和预开工日是什么时候';
    const copiedHtml = formatInlineDatasetHtml(copiedSource)!;
    const htmlClipboard = {
      files: [],
      getData: (type: string) =>
        type === 'text/plain'
          ? '@SCM 灌装日报表 帮我查一下这个制令单号MO5905A159的日期和预开工日是什么时候'
          : type === 'text/html'
            ? copiedHtml
            : '',
    };
    fireEvent.paste(htmlPasteTarget, { clipboardData: htmlClipboard });

    const pastedChip = htmlPasteTarget.querySelector(
      '[data-inline-entity="dataset"][data-entity-id="scm_filling_daily"]',
    );
    expect(pastedChip).toBeTruthy();
    expect(pastedChip?.getAttribute('data-entity-label')).toBe('SCM 灌装日报表');
    expect(onChange).toHaveBeenCalledWith(copiedSource);
  });

  it('renders and round-trips mixed @workbench (indigo) and @dataset (blue) inline chips', () => {
    const onChange = vi.fn();
    const mixedValue = '融合 @[招聘简历库](workbench:local:resume-lib) 与 @[排产表](dataset:epl_loadchart)';
    const editorRef = createRef<PromptRichEditorHandle>();

    render(<PromptRichEditor ref={editorRef} value={mixedValue} onChange={onChange} />);
    const textbox = screen.getByRole('textbox');

    const wbChip = textbox.querySelector('[data-inline-entity="workbench"][data-entity-id="local:resume-lib"]');
    const dsChip = textbox.querySelector('[data-inline-entity="dataset"][data-entity-id="epl_loadchart"]');
    expect(wbChip?.textContent).toBe('招聘简历库');
    expect(dsChip?.textContent).toBe('排产表');

    // Paste HTML with both workbench and dataset chips
    cleanup();
    onChange.mockClear();
    render(<PromptRichEditor ref={editorRef} value="" onChange={onChange} />);
    const htmlPasteTarget = screen.getByRole('textbox');
    const htmlPayload = formatInlineDatasetHtml(mixedValue)!;
    fireEvent.paste(htmlPasteTarget, {
      clipboardData: {
        files: [],
        getData: (type: string) =>
          type === 'text/html' ? htmlPayload : type === 'text/plain' ? '融合 @招聘简历库 与 @排产表' : '',
      },
    });
    expect(htmlPasteTarget.querySelectorAll('[data-inline-entity="workbench"]')).toHaveLength(1);
    expect(htmlPasteTarget.querySelectorAll('[data-inline-entity="dataset"]')).toHaveLength(1);
    expect(onChange).toHaveBeenCalledWith(mixedValue);
  });

  it('inserts, serializes, and round-trips @resource inline entities without downgrading them to dataset', () => {
    const editorRef = createRef<PromptRichEditorHandle>();
    const onChange = vi.fn();

    render(<PromptRichEditor ref={editorRef} value="@图片" onChange={onChange} />);

    const refId =
      'com.motusai.seed.obsidian-notes%2Fobsidian_notes%2Fmention_list_notes::notes%2F%E5%9B%BE%E7%89%87%E5%BC%95%E7%94%A8%E9%AA%8C%E6%94%B6.md';
    act(() => {
      editorRef.current?.insertInlineEntity(
        { kind: 'resource', id: refId, label: '图片引用验收' },
        { from: 1, to: 4 },
      );
    });

    const serialized = onChange.mock.calls.at(-1)?.[0] as string;
    expect(serialized).toBe(`@[图片引用验收](resource:${refId}) `);
    expect(serialized).not.toContain('(dataset:');

    const textbox = screen.getByRole('textbox');
    const resChip = textbox.querySelector(
      `[data-inline-entity="resource"][data-entity-id="${refId}"]`,
    ) as HTMLElement | null;
    expect(resChip).not.toBeNull();
    expect(resChip?.textContent).toBe('图片引用验收');
    expect(resChip?.className).toContain('text-[#6d28d9]');
  });
});

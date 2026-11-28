import { describe, expect, it } from 'vitest';
import {
  encodePromptWithCanvasSelection,
  encodePromptWithCanvasSelections,
  parsePromptCanvasSelection,
  type WorkbenchCanvasSelection,
} from './workbench-canvas-context';

function makeSelection(overrides: Partial<WorkbenchCanvasSelection> = {}): WorkbenchCanvasSelection {
  return {
    id: 'sel-1',
    mode: 'element',
    label: '筛选条件',
    selector: 'section.filters',
    tagName: 'section',
    textSnippet: '筛选条件',
    className: 'rounded-xl',
    rect: {
      x: 24,
      y: 80,
      width: 480,
      height: 120,
      viewportWidth: 1200,
      viewportHeight: 800,
    },
    htmlSnippet: '<section>筛选条件</section>',
    ...overrides,
  };
}

describe('workbench-canvas-context multi-selection & comment encoding', () => {
  it('keeps legacy compact encoding when encoding a single uncommented selection', () => {
    const sel = makeSelection();
    const encoded = encodePromptWithCanvasSelection('把字体放大一点', sel);
    expect(encoded).toContain('[画布选区上下文]');
    expect(encoded).not.toContain('"items"');

    const parsed = parsePromptCanvasSelection(encoded);
    expect(parsed.text).toBe('把字体放大一点');
    expect(parsed.selectionLabel).toBe('筛选条件');
    expect(parsed.selectionMode).toBe('element');
    expect(parsed.selectionItems).toEqual([
      {
        index: 1,
        label: '筛选条件',
        mode: 'element',
        tagName: 'section',
      },
    ]);
  });

  it('encodes and parses multiple commented selections even when main prompt is empty', () => {
    const selections = [
      makeSelection({ id: 'sel-1', label: '需求月份', selector: '#month', comment: '默认选中本月' }),
      makeSelection({
        id: 'sel-2',
        mode: 'region',
        label: '明细表格',
        selector: '',
        tagName: 'region',
        comment: '增加导出按钮',
      }),
    ];
    const encoded = encodePromptWithCanvasSelections('', selections);
    expect(encoded).toContain('"items"');
    expect(encoded).toContain('"comment":"默认选中本月"');
    expect(encoded).toContain('"comment":"增加导出按钮"');

    const parsed = parsePromptCanvasSelection(encoded);
    expect(parsed.text).toBe('');
    expect(parsed.selectionItems).toEqual([
      { index: 1, label: '需求月份', comment: '默认选中本月', mode: 'element', tagName: 'section' },
      { index: 2, label: '明细表格', comment: '增加导出按钮', mode: 'region', tagName: 'region' },
    ]);
  });
});

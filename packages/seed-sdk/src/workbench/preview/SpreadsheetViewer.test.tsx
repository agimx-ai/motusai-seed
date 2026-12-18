// @vitest-environment jsdom
import * as XLSX from '@e965/xlsx';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SpreadsheetViewer } from './SpreadsheetViewer';

describe('SpreadsheetViewer', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders multi-sheet xlsx workbooks with merged cells and search filtering', async () => {
    const wb = XLSX.utils.book_new();
    const ws1 = XLSX.utils.aoa_to_sheet([
      ['项目分组', '', '金额'],
      ['研发部', 'Q1 预算', 12000],
      ['市场部', 'Q2 推广', 8500],
    ]);
    ws1['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
    XLSX.utils.book_append_sheet(wb, ws1, '费用明细');

    const ws2 = XLSX.utils.aoa_to_sheet([
      ['供应商', '状态'],
      ['华创科技', '已准入'],
    ]);
    XLSX.utils.book_append_sheet(wb, ws2, '供应商库');

    const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const { rerender } = render(
      <SpreadsheetViewer
        data={out}
        filename="budget.xlsx"
        mimeType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        searchQuery=""
        locale="zh-CN"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('研发部')).toBeTruthy();
    });

    const mergedCell = screen.getByText('项目分组').closest('td');
    expect(mergedCell?.getAttribute('colspan')).toBe('2');

    // Switch sheet tab
    fireEvent.click(screen.getByRole('tab', { name: '供应商库' }));
    await waitFor(() => {
      expect(screen.getByText('华创科技')).toBeTruthy();
    });

    // Apply search filter
    rerender(
      <SpreadsheetViewer
        data={out}
        filename="budget.xlsx"
        mimeType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        initialSheet="费用明细"
        searchQuery="市场"
        locale="zh-CN"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('市场部')).toBeTruthy();
    });
    expect(screen.queryByText('研发部')).toBeNull();
  });

  it('decodes GBK CSV files via TextDecoder fallback without mojibake', async () => {
    // "物料,数量\n弹簧,10" in GBK: 物(CE EF) 料(C1 CF) , 数(CA FD) 量(C1 BF)
    const gbkCsv = new Uint8Array([0xce, 0xef, 0xc1, 0xcf, 0x2c, 0xca, 0xfd, 0xc1, 0xbf, 0x0a, 0x31, 0x30, 0x30, 0x2c, 0x32]);
    render(
      <SpreadsheetViewer
        data={gbkCsv}
        filename="bom.csv"
        mimeType="text/csv"
        searchQuery=""
        locale="zh-CN"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('物料')).toBeTruthy();
      expect(screen.getByText('数量')).toBeTruthy();
    });
  });
});

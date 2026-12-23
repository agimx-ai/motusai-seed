// @vitest-environment jsdom
import * as XLSX from '@e965/xlsx';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkbenchAssetPreviewModal } from './WorkbenchAssetPreviewModal';

async function waitForAssertion(fn: () => void, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (true) {
    try {
      fn();
      return;
    } catch (err) {
      if (Date.now() - start >= timeoutMs) throw err;
      await new Promise((r) => setTimeout(r, 20));
    }
  }
}

describe('SDK WorkbenchAssetPreviewModal polish checks', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;
  let createObjectUrlSpy: ReturnType<typeof vi.spyOn> | null = null;
  let revokeObjectUrlSpy: ReturnType<typeof vi.spyOn> | null = null;

  beforeEach(() => {
    createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-preview');
    revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container?.remove();
    container = null;
    createObjectUrlSpy?.mockRestore();
    revokeObjectUrlSpy?.mockRestore();
    createObjectUrlSpy = null;
    revokeObjectUrlSpy = null;
  });

  it('shows friendly file type with raw MIME tooltip, deduplicates identical subtitle filename, and applies surface-aware watermark', async () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([
      ['项目', '金额'],
      ['办公改造', 128600],
    ]);
    XLSX.utils.book_append_sheet(wb, ws, '总览');
    const xlsxBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const docxFakeBytes = new TextEncoder().encode('placeholder-docx-bytes').buffer;
    const imgBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer;

    const resolveAsset = vi.fn(async (item: { filename?: string }) => {
      if (item.filename === '保密协议.pdf') {
        return {
          data: new TextEncoder().encode('%PDF-1.4').buffer,
          mimeType: 'application/pdf',
          filename: '保密协议.pdf',
          size: 1024,
        };
      }
      if (item.filename === '供应商准入.docx') {
        return {
          data: docxFakeBytes,
          mimeType: docxMime,
          filename: '供应商准入.docx',
          size: 2048,
        };
      }
      if (item.filename === '签章.png') {
        return {
          data: imgBytes,
          mimeType: 'image/png',
          filename: '签章.png',
          size: 512,
        };
      }
      return {
        data: xlsxBuf,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: '报价单.xlsx',
        size: xlsxBuf.byteLength,
      };
    });

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    act(() => {
      root!.render(
        <WorkbenchAssetPreviewModal
          open
          session={{
            sessionId: 'sdk-prv-polish',
            items: [
              {
                kind: 'file',
                fileId: 'f-xlsx',
                filename: '报价单.xlsx',
                title: '报价单.xlsx',
                subtitle: 'QTE-01 · 林予安',
              },
              {
                kind: 'file',
                fileId: 'f-docx',
                filename: '供应商准入.docx',
                title: '准入规范说明书',
                subtitle: 'SUP-02 · 林予安',
              },
              {
                kind: 'file',
                fileId: 'f-pdf',
                filename: '保密协议.pdf',
                title: '保密协议.pdf',
              },
              {
                kind: 'file',
                fileId: 'f-png',
                filename: '签章.png',
                title: '签章.png',
              },
            ],
            initialIndex: 0,
            watermark: '内部审阅',
          }}
          resolveAsset={resolveAsset}
          onClose={vi.fn()}
          locale="zh-CN"
        />,
      );
    });

    await waitForAssertion(() => {
      expect(document.body.textContent).toContain('办公改造');
    });

    // Item 0: title === filename -> subtitle should not repeat "报价单.xlsx"
    const header = document.querySelector('[data-slot="workbench-asset-preview-modal"] header');
    expect(header?.textContent).toContain('QTE-01 · 林予安');
    expect(header?.textContent?.match(/报价单\.xlsx/g)?.length).toBe(1);

    // Spreadsheet uses adaptive watermark surface
    const wmSpreadsheet = document.querySelector('[data-slot="preview-watermark"]');
    expect(wmSpreadsheet?.getAttribute('data-surface')).toBe('adaptive');

    // Open details drawer and verify friendly format + raw MIME tooltip
    const infoBtn = document.querySelector('[aria-label="附件信息"]') as HTMLButtonElement | null;
    expect(infoBtn).toBeTruthy();
    act(() => {
      infoBtn!.click();
    });

    await waitForAssertion(() => {
      const panel = document.querySelector('[data-slot="preview-metadata-panel"]');
      expect(panel?.textContent).toContain('Excel 表格 (.xlsx)');
      const ddWithMime = Array.from(panel?.querySelectorAll('dd') ?? []).find(
        (el) => el.textContent === 'Excel 表格 (.xlsx)',
      );
      expect(ddWithMime?.getAttribute('title')).toBe(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      );
    });

    // Item 0 (first): previous arrow is hidden, next arrow is shown
    expect(document.querySelector('[aria-label="上一个附件"]')).toBeNull();

    // Switch to item 1 (DOCX with custom title !== filename) -> subtitle keeps filename, watermark uses light-paper
    const nextBtn = document.querySelector('[aria-label="下一个附件"]') as HTMLButtonElement | null;
    expect(nextBtn).toBeTruthy();
    act(() => {
      nextBtn!.click();
    });

    await waitForAssertion(() => {
      // Middle item: both previous and next arrows are shown
      expect(document.querySelector('[aria-label="上一个附件"]')).toBeTruthy();
      expect(document.querySelector('[aria-label="下一个附件"]')).toBeTruthy();
      const panel = document.querySelector('[data-slot="preview-metadata-panel"]');
      expect(panel?.textContent).toContain('Word 文档 (.docx)');
      const ddDocx = Array.from(panel?.querySelectorAll('dd') ?? []).find(
        (el) => el.textContent === 'Word 文档 (.docx)',
      );
      expect(ddDocx?.getAttribute('title')).toBe(docxMime);
      const updatedHeader = document.querySelector('[data-slot="workbench-asset-preview-modal"] header');
      expect(updatedHeader?.textContent).toContain('准入规范说明书');
      expect(updatedHeader?.textContent).toContain('供应商准入.docx');
      expect(document.querySelector('[data-slot="preview-watermark"]')?.getAttribute('data-surface')).toBe(
        'light-paper',
      );
    });

    // Switch to PDF (item 2) -> light-paper surface
    act(() => {
      (document.querySelector('[aria-label="下一个附件"]') as HTMLButtonElement | null)!.click();
    });
    await waitForAssertion(() => {
      expect(document.querySelector('[data-slot="preview-watermark"]')?.getAttribute('data-surface')).toBe(
        'light-paper',
      );
    });

    // Switch to PNG (item 3, last) -> media surface, next arrow is hidden
    act(() => {
      (document.querySelector('[aria-label="下一个附件"]') as HTMLButtonElement | null)!.click();
    });
    await waitForAssertion(() => {
      expect(document.querySelector('[data-slot="preview-watermark"]')?.getAttribute('data-surface')).toBe('media');
      expect(document.querySelector('[aria-label="上一个附件"]')).toBeTruthy();
      expect(document.querySelector('[aria-label="下一个附件"]')).toBeNull();
      expect(document.querySelector('[data-slot="image-preview"] img')?.getAttribute('src')).toBe('blob:mock-preview');
    });
  });
});

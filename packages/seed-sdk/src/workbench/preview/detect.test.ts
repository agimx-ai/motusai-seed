import { describe, expect, it } from 'vitest';
import {
  decodeTextSmart,
  detectPreviewFormat,
  formatFileSize,
  formatFriendlyFileType,
} from './detect';

describe('preview format detection and helpers', () => {
  it('identifies supported document, spreadsheet, media, code, and fallback formats', () => {
    expect(detectPreviewFormat('application/pdf', 'nda.pdf')).toBe('pdf');
    expect(detectPreviewFormat('application/octet-stream', 'contract.PDF')).toBe('pdf');
    expect(
      detectPreviewFormat(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'agreement.docx',
      ),
    ).toBe('docx');
    expect(detectPreviewFormat('application/msword', 'legacy.doc')).toBe('unsupported');
    expect(
      detectPreviewFormat(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'sheet.xlsx',
      ),
    ).toBe('spreadsheet');
    expect(detectPreviewFormat('application/octet-stream', 'data.xls')).toBe('spreadsheet');
    expect(detectPreviewFormat('text/csv', 'export.csv')).toBe('spreadsheet');
    expect(detectPreviewFormat('image/png', 'photo.png')).toBe('image');
    expect(detectPreviewFormat('audio/mpeg', 'voice.mp3')).toBe('audio');
    expect(detectPreviewFormat('video/mp4', 'demo.mp4')).toBe('video');
    expect(detectPreviewFormat('text/markdown', 'README.md')).toBe('markdown');
    expect(detectPreviewFormat('application/json', 'config.json')).toBe('json');
    expect(detectPreviewFormat('text/plain', 'worker.ts')).toBe('code');
    expect(detectPreviewFormat('text/plain', 'notes.txt')).toBe('text');
    expect(detectPreviewFormat('application/zip', 'archive.zip')).toBe('unsupported');
  });

  it('decodes UTF-8 and falls back to GB18030 for legacy Chinese CSV/text bytes', () => {
    const utf8Bytes = new TextEncoder().encode('供应商标准模板,状态\n中研,已通过');
    expect(decodeTextSmart(utf8Bytes)).toContain('供应商标准模板');

    // GBK bytes for "中文" (0xD6 0xD0 0xCE 0xC4)
    const gbkBytes = new Uint8Array([0xd6, 0xd0, 0xce, 0xc4]);
    expect(decodeTextSmart(gbkBytes)).toBe('中文');
  });

  it('formats byte counts cleanly', () => {
    expect(formatFileSize(512)).toBe('512 B');
    expect(formatFileSize(1536)).toBe('1.50 KB');
    expect(formatFileSize(2 * 1024 * 1024)).toBe('2.00 MB');
  });

  it('formats human-readable bilingual file types from extension and MIME', () => {
    expect(formatFriendlyFileType('application/pdf', 'nda.pdf', 'zh-CN')).toBe('PDF 文档 (.pdf)');
    expect(formatFriendlyFileType('application/pdf', 'nda.pdf', 'en-US')).toBe('PDF Document (.pdf)');
    expect(
      formatFriendlyFileType(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'guide.docx',
        'zh-CN',
      ),
    ).toBe('Word 文档 (.docx)');
    expect(
      formatFriendlyFileType(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'quote.xlsx',
        'zh-CN',
      ),
    ).toBe('Excel 表格 (.xlsx)');
    expect(formatFriendlyFileType('text/csv', 'export.csv', 'en-US')).toBe('CSV Table (.csv)');
    expect(formatFriendlyFileType('image/png', 'stamp.png', 'zh-CN')).toBe('PNG 图片 (.png)');
    expect(formatFriendlyFileType('application/octet-stream', 'archive.dwg', 'zh-CN')).toBe('DWG 文件 (.dwg)');
    expect(formatFriendlyFileType('application/octet-stream', 'archive.dwg', 'en-US')).toBe('DWG File (.dwg)');
  });
});

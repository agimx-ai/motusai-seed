import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import unzipper from 'unzipper';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkbenchLocalFileReader } from '../workbench-attachments';
import { assertSafeExportedFilePath, exportWorkbenchFile } from './workbench-exporter';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('workbench pure-TS multi-format exporter', () => {
  it('exports multi-sheet .xlsx workbooks from Markdown and round-trips cleanly via WorkbenchLocalFileReader', async () => {
    const outDir = await makeTempDir('seed-export-xlsx-');
    const md = [
      '# 渠道月报',
      '',
      '## 华东渠道',
      '| SKU | 销量 | 达成率 |',
      '| --- | --- | --- |',
      '| A1001 | 120 | 95.5% |',
      '| 00789 | 88 | 82% |',
      '',
      '## 华南渠道',
      '| 门店 | 销售额 |',
      '| --- | --- |',
      '| 深圳旗舰 | 45600.5 |',
    ].join('\n');

    const res = await exportWorkbenchFile(
      { format: 'xlsx', filename: '渠道销量对比', markdown: md },
      { outputDir: outDir },
    );

    expect(res.ok).toBe(true);
    expect(res.fileName).toBe('渠道销量对比.xlsx');
    expect(res.sheetCount).toBe(2);
    expect(res.rowCount).toBe(3);
    expect(res.sizeBytes).toBeGreaterThan(500);

    // Round-trip via WorkbenchLocalFileReader (read ZIP + parse OOXML)
    const localFiles = new WorkbenchLocalFileReader();
    const listInfo = await localFiles.list({ path: res.filePath });
    expect(listInfo.kind).toBe('file');
    expect(listInfo.format).toBe('xlsx');
    if (listInfo.kind === 'file') {
      expect(listInfo.sheets?.map((s) => s.name)).toEqual(['华东渠道', '华南渠道']);
    }

    const sheet1 = await localFiles.read({ path: res.filePath, sheet: '华东渠道' });
    expect(sheet1.kind).toBe('xlsx');
    if (sheet1.kind === 'xlsx') {
      expect(sheet1.headers).toEqual(['SKU', '销量', '达成率']);
      expect(sheet1.rows).toEqual([
        { SKU: 'A1001', 销量: '120', 达成率: '0.955' },
        { SKU: '00789', 销量: '88', 达成率: '0.82' },
      ]);
    }

    const sheet2 = await localFiles.read({ path: res.filePath, sheet: '华南渠道' });
    expect(sheet2.kind).toBe('xlsx');
    if (sheet2.kind === 'xlsx') {
      expect(sheet2.headers).toEqual(['门店', '销售额']);
      expect(sheet2.rows).toEqual([{ 门店: '深圳旗舰', 销售额: '45600.5' }]);
    }
  });

  it('paginates enterprise datasetQuery across multiple pages and enforces maxRows truncation flag', async () => {
    const outDir = await makeTempDir('seed-export-dataset-');
    const queryDataset = vi.fn(async (_datasetId: string, query: Record<string, unknown>) => {
      const page = Number(query.page ?? 1);
      if (page === 1) {
        return { rows: [{ id: 1, name: 'SKU-1' }, { id: 2, name: 'SKU-2' }], has_more: true };
      }
      if (page === 2) {
        return { rows: [{ id: 3, name: 'SKU-3' }, { id: 4, name: 'SKU-4' }], has_more: true };
      }
      return { rows: [{ id: 5, name: 'SKU-5' }], has_more: false };
    });

    const fullRes = await exportWorkbenchFile(
      {
        format: 'csv',
        filename: '全量明细.csv',
        datasetQuery: { datasetId: 'sales.daily', select: ['id', 'name'] },
      },
      { outputDir: outDir, queryDataset },
    );

    expect(queryDataset).toHaveBeenCalledTimes(3);
    expect(fullRes.rowCount).toBe(5);
    expect(fullRes.truncated).toBeUndefined();
    const csvBuf = await readFile(fullRes.filePath);
    expect(csvBuf.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf])); // UTF-8 BOM
    expect(csvBuf.toString('utf8')).toContain('SKU-5');

    // Truncated when capped by maxRows
    const cappedRes = await exportWorkbenchFile(
      {
        format: 'json',
        filename: '截断测试',
        datasetQuery: { datasetId: 'sales.daily', maxRows: 2 },
      },
      { outputDir: outDir, queryDataset },
    );
    expect(cappedRes.rowCount).toBe(2);
    expect(cappedRes.truncated).toBe(true);
    expect(JSON.parse(await readFile(cappedRes.filePath, 'utf8'))).toHaveLength(2);
  });

  it('exports valid .docx, .pptx, .jsonl, .html, .md, and .txt files', async () => {
    const outDir = await makeTempDir('seed-export-docs-');
    const markdown = [
      '# Q4 业务复盘',
      '',
      '核心指标 **同比增长 28%**，详情见下表：',
      '',
      '- 华东区表现领先',
      '- 线上转化率稳步提升',
      '',
      '| 区域 | GMV |',
      '| --- | --- |',
      '| 华东 | 1800000 |',
      '',
      '```sql',
      'SELECT region, SUM(gmv) FROM orders GROUP BY region;',
      '```',
      '',
      '---',
      '',
      '## 下季度规划',
      '> 聚焦核心爆款备货',
    ].join('\n');

    // DOCX round-trip
    const docxRes = await exportWorkbenchFile(
      { format: 'docx', filename: '复盘报告.docx', markdown },
      { outputDir: outDir },
    );
    const localFiles = new WorkbenchLocalFileReader();
    const docxRead = await localFiles.read({ path: docxRes.filePath });
    expect(docxRead.kind).toBe('text');
    if (docxRead.kind === 'text') {
      expect(docxRead.format).toBe('docx');
      expect(docxRead.content).toContain('Q4 业务复盘');
      expect(docxRead.content).toContain('同比增长 28%');
      expect(docxRead.content).toContain('1800000');
      expect(docxRead.content).toContain('聚焦核心爆款备货');
    }

    // PPTX structure check
    const pptxRes = await exportWorkbenchFile(
      { format: 'pptx', filename: '汇报幻灯片', title: 'Q4 汇报', markdown },
      { outputDir: outDir },
    );
    const pptArchive = await unzipper.Open.buffer(await readFile(pptxRes.filePath));
    const entryNames = pptArchive.files.map((f) => f.path);
    expect(entryNames).toContain('ppt/presentation.xml');
    expect(entryNames).toContain('ppt/slides/slide1.xml');
    expect(entryNames).toContain('ppt/slides/slide2.xml');
    const slide1Xml = await pptArchive.files.find((f) => f.path === 'ppt/slides/slide1.xml')!.buffer();
    expect(slide1Xml.toString('utf8')).toContain('<a:tbl>');

    // HTML / JSONL / MD / TXT
    const htmlRes = await exportWorkbenchFile({ format: 'html', filename: 'report.html', markdown }, { outputDir: outDir });
    const htmlContent = await readFile(htmlRes.filePath, 'utf8');
    expect(htmlContent).toContain("Content-Security-Policy");
    expect(htmlContent).toContain('<table>');

    const jsonlRes = await exportWorkbenchFile({ format: 'jsonl', filename: 'rows.jsonl', markdown }, { outputDir: outDir });
    expect(await readFile(jsonlRes.filePath, 'utf8')).toBe('{"区域":"华东","GMV":"1800000"}\n');

    const mdRes = await exportWorkbenchFile({ format: 'md', filename: 'note', markdown }, { outputDir: outDir });
    expect(mdRes.fileName).toBe('note.md');
    const txtRes = await exportWorkbenchFile({ format: 'txt', filename: 'plain', content: 'Hello Seed' }, { outputDir: outDir });
    expect(txtRes.fileName).toBe('plain.txt');
  });

  it('allocates collision-free filenames and invokes visual renderer for pdf/png while blocking unsafe open targets', async () => {
    const outDir = await makeTempDir('seed-export-visual-');
    const renderVisual = vi.fn(async (_html: string, fmt: 'pdf' | 'png') =>
      Buffer.from(fmt === 'pdf' ? '%PDF-1.4\n' : 'PNGDATA'),
    );

    const first = await exportWorkbenchFile(
      { format: 'pdf', filename: '月报', title: '一月总结', markdown: '## 概览\n\n完成目标。' },
      { outputDir: outDir, renderVisual },
    );
    const second = await exportWorkbenchFile(
      { format: 'pdf', filename: '月报.pdf', title: '一月总结', markdown: '## 概览\n\n补充版本。' },
      { outputDir: outDir, renderVisual },
    );
    const png = await exportWorkbenchFile(
      { format: 'png', filename: '长图', markdown: '| A | B |\n|---|---|\n| 1 | 2 |' },
      { outputDir: outDir, renderVisual },
    );

    expect(first.fileName).toBe('月报.pdf');
    expect(second.fileName).toBe('月报 (2).pdf');
    expect(png.fileName).toBe('长图.png');
    expect(renderVisual).toHaveBeenCalledTimes(3);

    // Path safety checks for open/reveal
    expect(assertSafeExportedFilePath(first.filePath, outDir)).toBe(first.filePath);
    expect(() => assertSafeExportedFilePath(join(outDir, '..', 'escape.pdf'), outDir)).toThrow();
    expect(() => assertSafeExportedFilePath(join(outDir, 'evil.sh'), outDir)).toThrow();
  });

  it('clamps oversized datasetQuery.maxRows without failing and formats validation errors cleanly', async () => {
    const outDir = await makeTempDir('seed-export-clamp-');
    const queryDataset = vi.fn(async () => ({
      rows: [{ sku: 'S1', qty: 250 }],
      has_more: false,
    }));

    const res = await exportWorkbenchFile(
      {
        format: 'xlsx',
        filename: '大上限兼容.xlsx',
        datasetQuery: { datasetId: 'inv.all', maxRows: 500_000 },
      },
      { outputDir: outDir, queryDataset },
    );
    expect(res.ok).toBe(true);
    expect(res.rowCount).toBe(1);
    expect(queryDataset).toHaveBeenCalledWith('inv.all', { page: 1, page_size: 500 });

    await expect(
      exportWorkbenchFile(
        {
          format: 'xlsx',
          filename: '',
        },
        { outputDir: outDir },
      ),
    ).rejects.toThrow(/^导出参数无效：filename:/);
  });

  it('paginates via next_cursor without skipping rows when server caps page_size below 500', async () => {
    const outDir = await makeTempDir('seed-export-cursor-');
    const allRows = Array.from({ length: 550 }, (_, idx) => ({ id: idx + 1, code: `SKU-${idx + 1}` }));
    const calls: Array<Record<string, unknown>> = [];

    const queryDataset = vi.fn(async (_datasetId: string, query: Record<string, unknown>) => {
      calls.push(query);
      const serverMax = 200;
      const requested = Number(query.page_size ?? 50);
      const limit = Math.min(serverMax, requested);
      let offset = 0;
      if (typeof query.cursor === 'string' && query.cursor) {
        const decoded = JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')) as { offset: number };
        offset = decoded.offset;
      } else {
        const page = Number(query.page ?? 1);
        offset = (page - 1) * limit;
      }
      const rows = allRows.slice(offset, offset + limit);
      const hasMore = offset + rows.length < allRows.length;
      return {
        rows,
        has_more: hasMore,
        ...(hasMore
          ? { next_cursor: Buffer.from(JSON.stringify({ offset: offset + rows.length }), 'utf8').toString('base64url') }
          : {}),
      };
    });

    const res = await exportWorkbenchFile(
      {
        format: 'json',
        filename: '全量550.json',
        datasetQuery: {
          datasetId: 'epl_sap_snap_item',
          joins: [
            {
              dataset: 'epl_sap_snap_routing',
              as: 'routing',
              on: [{ left_field: 'item', right_field: 'material' }],
            },
          ],
          maxRows: 1000,
        },
      },
      { outputDir: outDir, queryDataset },
    );

    expect(res.ok).toBe(true);
    expect(res.rowCount).toBe(550);
    expect(res.truncated).toBeFalsy();
    const exported = JSON.parse(await readFile(res.filePath, 'utf8')) as Array<{ id: number }>;
    expect(exported).toHaveLength(550);
    expect(exported.map((r) => r.id)).toEqual(allRows.map((r) => r.id));
    // Page 2+ use cursor instead of page so server max_page_size=200 does not jump offset by 500
    expect(calls[1]).toHaveProperty('cursor');
    expect(calls[1]).not.toHaveProperty('page');
    expect(calls[0]).toHaveProperty('joins');
  });

  it('aligns page_size to server batch length when next_cursor is absent so page-based pagination loses zero rows', async () => {
    const outDir = await makeTempDir('seed-export-nocursor-');
    const allRows = Array.from({ length: 550 }, (_, idx) => ({ id: idx + 1 }));

    const queryDataset = vi.fn(async (_datasetId: string, query: Record<string, unknown>) => {
      const serverMax = 200;
      const limit = Math.min(serverMax, Number(query.page_size ?? 50));
      const page = Number(query.page ?? 1);
      const offset = (page - 1) * limit;
      const rows = allRows.slice(offset, offset + limit);
      return {
        rows,
        has_more: offset + rows.length < allRows.length,
      };
    });

    const res = await exportWorkbenchFile(
      {
        format: 'json',
        filename: '自适应分页550.json',
        datasetQuery: { datasetId: 'items.all', maxRows: 1000 },
      },
      { outputDir: outDir, queryDataset },
    );

    expect(res.rowCount).toBe(550);
    const exported = JSON.parse(await readFile(res.filePath, 'utf8')) as Array<{ id: number }>;
    expect(exported.map((r) => r.id)).toEqual(allRows.map((r) => r.id));
  });
});

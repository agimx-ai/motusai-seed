import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { deflateSync } from 'node:zlib';
import * as archiverModule from 'archiver';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkbenchAttachmentStore } from './workbench-attachments';

async function buildZipBuffer(entries: Array<{ path: string; body: Buffer | string }>): Promise<Buffer> {
  const output = new PassThrough();
  const chunks: Buffer[] = [];
  output.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
  const completed = new Promise<Buffer>((resolve, reject) => {
    output.on('end', () => resolve(Buffer.concat(chunks)));
    output.on('error', reject);
  });
  const ZipArchive = (
    archiverModule as unknown as {
      ZipArchive: new (options: unknown) => import('stream').Transform & {
        append(body: Buffer, options: { name: string; date: Date }): void;
        finalize(): Promise<void>;
      };
    }
  ).ZipArchive;
  const archive = new ZipArchive({ zlib: { level: 6 } });
  archive.on('error', (error) => output.destroy(error));
  archive.pipe(output);
  for (const entry of entries) {
    archive.append(typeof entry.body === 'string' ? Buffer.from(entry.body, 'utf8') : entry.body, {
      name: entry.path,
      date: new Date('2026-01-01T00:00:00Z'),
    });
  }
  await archive.finalize();
  return await completed;
}

function buildMinimalFlatePdf(textContent: string): Buffer {
  const contentStream = `BT\n/F1 12 Tf\n72 720 Td\n(${textContent}) Tj\nET`;
  const compressed = deflateSync(Buffer.from(contentStream, 'latin1'));
  const parts: Buffer[] = [
    Buffer.from('%PDF-1.4\n', 'latin1'),
    Buffer.from('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n', 'latin1'),
    Buffer.from('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n', 'latin1'),
    Buffer.from(
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n',
      'latin1',
    ),
    Buffer.from(`4 0 obj\n<< /Length ${compressed.byteLength} /Filter /FlateDecode >>\nstream\n`, 'latin1'),
    compressed,
    Buffer.from('\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1'),
  ];
  return Buffer.concat(parts);
}

describe('WorkbenchAttachmentStore', () => {
  const createdRoots: string[] = [];

  afterEach(async () => {
    await Promise.all(createdRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function createStore() {
    const dir = await mkdtemp(join(tmpdir(), 'seed-wb-att-'));
    createdRoots.push(dir);
    return { dir, store: new WorkbenchAttachmentStore(join(dir, 'staged')) };
  }

  it('stages a ZIP archive, skips ignored directories, reads paginated code and embedded PNG images, and rejects Zip Slip', async () => {
    const { dir, store } = await createStore();
    const tinyPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    );
    const zipBytes = await buildZipBuffer([
      { path: 'node_modules/pkg/index.js', body: 'ignored' },
      { path: 'src/App.tsx', body: 'line1\nline2\nline3\nline4' },
      { path: 'assets/mockup.png', body: tinyPng },
    ]);
    const zipPath = join(dir, 'project.zip');
    await writeFile(zipPath, zipBytes);

    const staged = await store.stage({ filePath: zipPath });
    expect(staged.format).toBe('zip');
    expect(staged.summary).toContain('2 readable files');

    const listed = await store.list({ attachmentId: staged.attachmentId });
    expect(listed.entries?.map((item) => item.path)).toEqual(['src/App.tsx', 'assets/mockup.png']);

    const codeSlice = await store.read({
      attachmentId: staged.attachmentId,
      path: 'src/App.tsx',
      offset: 1,
      limit: 2,
    });
    expect(codeSlice).toMatchObject({
      kind: 'text',
      path: 'src/App.tsx',
      totalLines: 4,
      offset: 1,
      returnedLines: 2,
      truncated: true,
      content: 'line2\nline3',
    });

    const imgResult = await store.read({
      attachmentId: staged.attachmentId,
      path: 'assets/mockup.png',
    });
    expect(imgResult).toMatchObject({
      kind: 'image',
      path: 'assets/mockup.png',
      mimeType: 'image/png',
    });

    const baseZip = await buildZipBuffer([{ path: 'aa/bb.txt', body: 'pwned' }]);
    // Patch filename in-place (exact same byte length) to construct a genuine Zip Slip payload.
    const evilZip = Buffer.from(baseZip);
    const placeholder = Buffer.from('aa/bb.txt', 'ascii');
    const traversal = Buffer.from('../bb.txt', 'ascii');
    let offset = 0;
    while ((offset = evilZip.indexOf(placeholder, offset)) !== -1) {
      traversal.copy(evilZip, offset);
      offset += traversal.length;
    }
    await expect(
      store.stage({
        name: 'evil.zip',
        dataBase64: evilZip.toString('base64'),
      }),
    ).rejects.toThrow(/unsafe traversal path/i);
  });

  it('stages and paginates a real .xlsx OOXML workbook using sharedStrings and worksheet refs', async () => {
    const { store } = await createStore();
    const xlsxBytes = await buildZipBuffer([
      {
        path: 'xl/workbook.xml',
        body: '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Orders" sheetId="1" r:id="rId1"/></sheets></workbook>',
      },
      {
        path: 'xl/_rels/workbook.xml.rels',
        body: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      },
      {
        path: 'xl/sharedStrings.xml',
        body: '<sst><si><t>Order ID</t></si><si><t>Customer</t></si><si><t>Acme &amp; Co</t></si><si><t>Beta Ltd</t></si><si><t>Gamma Inc</t></si></sst>',
      },
      {
        path: 'xl/worksheets/sheet1.xml',
        body: [
          '<worksheet><sheetData>',
          '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Amount</t></is></c></row>',
          '<row r="2"><c r="A2" t="inlineStr"><is><t>ORD-101</t></is></c><c r="B2" t="s"><v>2</v></c><c r="C2"><v>1250</v></c></row>',
          '<row r="3"><c r="A3" t="inlineStr"><is><t>ORD-102</t></is></c><c r="B3" t="s"><v>3</v></c><c r="C3"><v>890</v></c></row>',
          '<row r="4"><c r="A4" t="inlineStr"><is><t>ORD-103</t></is></c><c r="B4" t="s"><v>4</v></c><c r="C4"><v>430</v></c></row>',
          '</sheetData></worksheet>',
        ].join(''),
      },
    ]);

    const staged = await store.stage({
      name: 'orders.xlsx',
      dataBase64: xlsxBytes.toString('base64'),
    });
    expect(staged.format).toBe('xlsx');
    expect(staged.summary).toContain('Orders (3 rows');

    const listed = await store.list({ attachmentId: staged.attachmentId });
    expect(listed.sheets).toEqual([
      { name: 'Orders', headers: ['Order ID', 'Customer', 'Amount'], totalRows: 3 },
    ]);

    const page = await store.read({
      attachmentId: staged.attachmentId,
      sheet: 'Orders',
      offset: 1,
      limit: 2,
    });
    expect(page).toMatchObject({
      kind: 'xlsx',
      sheet: 'Orders',
      totalRows: 3,
      offset: 1,
      returnedRows: 2,
      truncated: false,
      rows: [
        { 'Order ID': 'ORD-102', Customer: 'Beta Ltd', Amount: '890' },
        { 'Order ID': 'ORD-103', Customer: 'Gamma Inc', Amount: '430' },
      ],
    });
  });

  it('stages and extracts paragraphs and tables from a .docx OOXML document', async () => {
    const { store } = await createStore();
    const docxBytes = await buildZipBuffer([
      {
        path: 'word/document.xml',
        body: [
          '<w:document><w:body>',
          '<w:p><w:r><w:t>Product Spec</w:t></w:r></w:p>',
          '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Metric</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Target</w:t></w:r></w:p></w:tc></w:tr>',
          '<w:tr><w:tc><w:p><w:r><w:t>Yield</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>99.5%</w:t></w:r></w:p></w:tc></w:tr></w:tbl>',
          '</w:body></w:document>',
        ].join(''),
      },
    ]);

    const staged = await store.stage({
      name: 'spec.docx',
      dataBase64: docxBytes.toString('base64'),
    });
    expect(staged.format).toBe('docx');

    const content = await store.read({ attachmentId: staged.attachmentId });
    expect(content).toMatchObject({
      kind: 'text',
      content: 'Product Spec\n| Metric | Target |\n| Yield | 99.5% |',
    });
  });

  it('stages a FlateDecode .pdf, extracts text, and reports graceful fallback on scanned PDFs', async () => {
    const { store } = await createStore();
    const pdfBytes = buildMinimalFlatePdf('Hello Workbench PDF');
    const staged = await store.stage({
      name: 'brief.pdf',
      dataBase64: pdfBytes.toString('base64'),
    });
    expect(staged.format).toBe('pdf');
    expect(staged.summary).toContain('1 pages');

    const readRes = await store.read({ attachmentId: staged.attachmentId });
    expect(readRes).toMatchObject({
      kind: 'text',
      content: 'Hello Workbench PDF',
    });

    const scannedPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF\n',
      'latin1',
    );
    const scannedStaged = await store.stage({
      name: 'scan.pdf',
      dataBase64: scannedPdf.toString('base64'),
    });
    expect(scannedStaged.summary).toContain('no extractable text layer');
  });

  it('stages large text/code files and reads bounded line windows', async () => {
    const { store } = await createStore();
    const lines = Array.from({ length: 500 }, (_, i) => `export const row_${i} = ${i};`);
    const source = lines.join('\n');
    const staged = await store.stage({
      name: 'large-schema.ts',
      dataBase64: Buffer.from(source, 'utf8').toString('base64'),
    });
    expect(staged.format).toBe('text');
    expect(staged.summary).toContain('500 lines');

    const slice = await store.read({
      attachmentId: staged.attachmentId,
      offset: 250,
      limit: 3,
    });
    expect(slice).toMatchObject({
      kind: 'text',
      totalLines: 500,
      offset: 250,
      returnedLines: 3,
      truncated: true,
      content: 'export const row_250 = 250;\nexport const row_251 = 251;\nexport const row_252 = 252;',
    });
  });
});

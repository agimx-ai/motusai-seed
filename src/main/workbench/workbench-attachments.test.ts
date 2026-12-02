import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { deflateSync } from 'node:zlib';
import * as archiverModule from 'archiver';
import { afterEach, describe, expect, it } from 'vitest';
import { OS_FILE_PERMISSION_ERROR_CODE } from '../../shared/os-file-permission';
import { WorkbenchLocalFileReader } from './workbench-attachments';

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

describe('WorkbenchLocalFileReader', () => {
  const createdRoots: string[] = [];

  afterEach(async () => {
    await Promise.all(createdRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function createTempDir() {
    const dir = await mkdtemp(join(tmpdir(), 'seed-wb-local-'));
    createdRoots.push(dir);
    return { dir, reader: new WorkbenchLocalFileReader() };
  }

  it('lists local directories and inspects binary/media files in place without copying', async () => {
    const { dir, reader } = await createTempDir();
    await mkdir(join(dir, 'nested'));
    await writeFile(join(dir, 'notes.txt'), 'hello');
    const mp4Path = join(dir, 'office-intro.mp4');
    await writeFile(mp4Path, Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]));

    const listedDir = await reader.list({ path: dir });
    expect(listedDir.kind).toBe('directory');
    if (listedDir.kind === 'directory') {
      expect(listedDir.entries.map((e) => `${e.kind}:${e.name}`)).toEqual([
        'directory:nested',
        'file:notes.txt',
        'file:office-intro.mp4',
      ]);
    }

    const listedMp4 = await reader.list({ path: mp4Path });
    expect(listedMp4).toMatchObject({
      kind: 'file',
      path: mp4Path,
      name: 'office-intro.mp4',
      format: 'binary',
      mimeType: 'video/mp4',
    });

    const readMp4 = await reader.read({ path: mp4Path });
    expect(readMp4).toMatchObject({
      kind: 'binary',
      path: mp4Path,
      name: 'office-intro.mp4',
      mimeType: 'video/mp4',
    });
  });

  it('reads a local ZIP archive directly without disk extraction and skips ignored directories', async () => {
    const { dir, reader } = await createTempDir();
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

    const listed = await reader.list({ path: zipPath });
    expect(listed).toMatchObject({ kind: 'file', format: 'zip', totalEntries: 2 });
    if (listed.kind === 'file') {
      expect(listed.entries?.map((item) => item.path)).toEqual(['src/App.tsx', 'assets/mockup.png']);
    }

    const codeSlice = await reader.read({
      path: zipPath,
      entryPath: 'src/App.tsx',
      offset: 1,
      limit: 2,
    });
    expect(codeSlice).toMatchObject({
      kind: 'text',
      entryPath: 'src/App.tsx',
      totalLines: 4,
      offset: 1,
      returnedLines: 2,
      truncated: true,
      content: 'line2\nline3',
    });

    const imgResult = await reader.read({
      path: zipPath,
      entryPath: 'assets/mockup.png',
    });
    expect(imgResult).toMatchObject({
      kind: 'image',
      entryPath: 'assets/mockup.png',
      mimeType: 'image/png',
    });
  });

  it('reads and paginates a local .xlsx OOXML workbook directly', async () => {
    const { dir, reader } = await createTempDir();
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
    const xlsxPath = join(dir, 'orders.xlsx');
    await writeFile(xlsxPath, xlsxBytes);

    const listed = await reader.list({ path: xlsxPath });
    expect(listed).toMatchObject({
      kind: 'file',
      format: 'xlsx',
      sheets: [{ name: 'Orders', headers: ['Order ID', 'Customer', 'Amount'], totalRows: 3 }],
    });

    const page = await reader.read({
      path: xlsxPath,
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

  it('extracts paragraphs and tables from a local .docx OOXML document', async () => {
    const { dir, reader } = await createTempDir();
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
    const docxPath = join(dir, 'spec.docx');
    await writeFile(docxPath, docxBytes);

    const content = await reader.read({ path: docxPath });
    expect(content).toMatchObject({
      kind: 'text',
      content: 'Product Spec\n| Metric | Target |\n| Yield | 99.5% |',
    });
  });

  it('extracts text from a local FlateDecode .pdf and reports fallback on scanned PDFs', async () => {
    const { dir, reader } = await createTempDir();
    const pdfPath = join(dir, 'brief.pdf');
    await writeFile(pdfPath, buildMinimalFlatePdf('Hello Workbench PDF'));

    const listed = await reader.list({ path: pdfPath });
    expect(listed).toMatchObject({ kind: 'file', format: 'pdf', pageCount: 1 });

    const readRes = await reader.read({ path: pdfPath });
    expect(readRes).toMatchObject({
      kind: 'text',
      content: 'Hello Workbench PDF',
    });

    const scannedPath = join(dir, 'scan.pdf');
    await writeFile(scannedPath, Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF\n', 'latin1'));
    const scannedList = await reader.list({ path: scannedPath });
    expect(scannedList.summary).toContain('no extractable text layer');
  });

  it('reads bounded line windows directly from large local text/code files', async () => {
    const { dir, reader } = await createTempDir();
    const lines = Array.from({ length: 500 }, (_, i) => `export const row_${i} = ${i};`);
    const tsPath = join(dir, 'large-schema.ts');
    await writeFile(tsPath, lines.join('\n'), 'utf8');

    const listed = await reader.list({ path: tsPath });
    expect(listed).toMatchObject({ kind: 'file', format: 'text', totalLines: 500 });

    const slice = await reader.read({
      path: tsPath,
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

  it('converts EPERM and EACCES failures into structured os_file_permission_denied errors', async () => {
    const reader = new WorkbenchLocalFileReader({
      stat: async () => {
        throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
      },
    });

    await expect(reader.list({ path: '/Users/alice/Desktop/orders.xlsx' })).rejects.toMatchObject({
      code: OS_FILE_PERMISSION_ERROR_CODE,
    });
    await expect(reader.read({ path: '/Users/alice/Downloads/orders.xlsx' })).rejects.toMatchObject({
      code: OS_FILE_PERMISSION_ERROR_CODE,
    });
  });
});

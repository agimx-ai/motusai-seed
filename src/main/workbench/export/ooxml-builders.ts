import { PassThrough } from 'node:stream';
import * as archiverModule from 'archiver';
import {
  parseMarkdownBlocks,
  plainTextFromRuns,
  splitMarkdownSlides,
  xmlEscape,
  type ExportSheet,
  type InlineRun,
  type MarkdownBlock,
} from './markdown-ast';

export type ZipEntryInput = {
  name: string;
  content: string | Buffer;
};

type ZipArchiveInstance = import('node:stream').Transform & {
  append(source: Buffer, data: { name: string }): unknown;
  finalize(): Promise<void> | unknown;
};

function createZipArchive(): ZipArchiveInstance {
  const raw = archiverModule as unknown as {
    ZipArchive?: new (options?: archiverModule.ArchiverOptions) => ZipArchiveInstance;
    default?: unknown;
    create?: (format: 'zip', options?: archiverModule.ArchiverOptions) => ZipArchiveInstance;
  };
  if (typeof raw.ZipArchive === 'function') {
    return new raw.ZipArchive({ zlib: { level: 6 } });
  }
  const directFn =
    typeof raw === 'function'
      ? (raw as unknown as (format: 'zip', options?: archiverModule.ArchiverOptions) => ZipArchiveInstance)
      : typeof raw.default === 'function'
        ? (raw.default as (format: 'zip', options?: archiverModule.ArchiverOptions) => ZipArchiveInstance)
        : raw.create;
  if (typeof directFn === 'function') {
    return directFn('zip', { zlib: { level: 6 } });
  }
  throw new Error('archiver zip factory is unavailable.');
}

export async function buildZipBuffer(entries: readonly ZipEntryInput[]): Promise<Buffer> {
  return await new Promise<Buffer>((resolve, reject) => {
    const archive = createZipArchive();
    const stream = new PassThrough();
    const chunks: Buffer[] = [];

    stream.on('data', (chunk: Buffer | Uint8Array) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
    archive.on('error', reject);

    archive.pipe(stream);
    for (const entry of entries) {
      const payload = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, 'utf8');
      archive.append(payload, { name: entry.name });
    }
    void archive.finalize();
  });
}

function columnIndexToLetters(index: number): string {
  let n = index;
  let result = '';
  while (n >= 0) {
    result = String.fromCharCode((n % 26) + 65) + result;
    n = Math.floor(n / 26) - 1;
  }
  return result;
}

function sanitizeSheetName(raw: string, used: Set<string>, fallbackIndex: number): string {
  let base = raw
    .replace(/[:\\/?*[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) base = `Sheet${fallbackIndex}`;
  base = base.slice(0, 31).trim() || `Sheet${fallbackIndex}`;
  let candidate = base;
  let suffix = 2;
  while (used.has(candidate.toLowerCase())) {
    const tag = ` (${suffix++})`;
    candidate = `${base.slice(0, Math.max(1, 31 - tag.length))}${tag}`;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function visualCharLength(str: string): number {
  let len = 0;
  for (const ch of str) {
    len += ch.charCodeAt(0) > 255 ? 2 : 1;
  }
  return len;
}

type ParsedXlsxCell =
  | { kind: 'empty' }
  | { kind: 'number'; value: number; isPercent?: boolean }
  | { kind: 'boolean'; value: boolean }
  | { kind: 'string'; value: string };

function parseXlsxCellValue(raw: unknown): ParsedXlsxCell {
  if (raw === null || raw === undefined || raw === '') return { kind: 'empty' };
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? { kind: 'number', value: raw } : { kind: 'empty' };
  }
  if (typeof raw === 'boolean') {
    return { kind: 'boolean', value: raw };
  }
  if (raw instanceof Date) {
    return { kind: 'string', value: raw.toISOString() };
  }
  if (typeof raw === 'object') {
    return { kind: 'string', value: JSON.stringify(raw) };
  }
  const str = String(raw);
  const trimmed = str.trim();
  if (!trimmed) return { kind: 'empty' };
  // Detect percentage like "42.5%" or "-3%"
  const pctMatch = /^(-?\d+(?:\.\d+)?)\s*%$/.exec(trimmed);
  if (pctMatch) {
    const num = Number(pctMatch[1]);
    if (Number.isFinite(num)) {
      return { kind: 'number', value: num / 100, isPercent: true };
    }
  }
  // Preserve IDs with leading zeros like "00123" as string!
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num) && Math.abs(num) <= Number.MAX_SAFE_INTEGER) {
      return { kind: 'number', value: num };
    }
  }
  return { kind: 'string', value: str };
}

/** Builds a standards-compliant OOXML `.xlsx` archive readable by Excel, WPS, Numbers, and WorkbenchLocalFileService. */
export async function buildXlsxBuffer(inputSheets: readonly ExportSheet[]): Promise<Buffer> {
  const sheets = inputSheets.length > 0 ? inputSheets : [{ name: 'Sheet1', columns: ['Info'], rows: [['No data']] }];
  const usedNames = new Set<string>();
  const sheetNames = sheets.map((sheet, idx) => sanitizeSheetName(sheet.name, usedNames, idx + 1));

  const sharedStrings: string[] = [];
  const sharedStringIndex = new Map<string, number>();
  const internString = (text: string): number => {
    const normalized = String(text);
    const existing = sharedStringIndex.get(normalized);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(normalized);
    sharedStringIndex.set(normalized, idx);
    return idx;
  };

  const sheetXmls = sheets.map((sheet) => {
    const columns = sheet.columns.length > 0 ? sheet.columns : ['Column 1'];
    const colWidths = columns.map((col) => Math.max(10, Math.min(48, visualCharLength(String(col)) + 4)));
    const rowXmls: string[] = [];

    // Header row (style s="1": bold + subtle fill + border)
    const headerCells = columns.map((col, colIdx) => {
      const ref = `${columnIndexToLetters(colIdx)}1`;
      const sIdx = internString(col);
      return `<c r="${ref}" t="s" s="1"><v>${sIdx}</v></c>`;
    });
    rowXmls.push(`<row r="1" ht="24" customHeight="1">${headerCells.join('')}</row>`);

    // Data rows
    for (let rIdx = 0; rIdx < sheet.rows.length; rIdx++) {
      const rowNum = rIdx + 2;
      const row = sheet.rows[rIdx] ?? [];
      const cellsXml: string[] = [];
      for (let cIdx = 0; cIdx < columns.length; cIdx++) {
        const ref = `${columnIndexToLetters(cIdx)}${rowNum}`;
        const parsed = parseXlsxCellValue(row[cIdx]);
        if (parsed.kind === 'empty') continue;
        if (parsed.kind === 'number') {
          const dispLen = parsed.isPercent ? String(Math.round(parsed.value * 1000) / 10).length + 2 : String(parsed.value).length;
          colWidths[cIdx] = Math.min(48, Math.max(colWidths[cIdx]!, dispLen + 3));
          cellsXml.push(`<c r="${ref}" s="${parsed.isPercent ? 3 : 2}"><v>${parsed.value}</v></c>`);
        } else if (parsed.kind === 'boolean') {
          cellsXml.push(`<c r="${ref}" t="b" s="2"><v>${parsed.value ? 1 : 0}</v></c>`);
        } else {
          colWidths[cIdx] = Math.min(48, Math.max(colWidths[cIdx]!, visualCharLength(parsed.value) + 3));
          const sIdx = internString(parsed.value);
          cellsXml.push(`<c r="${ref}" t="s" s="2"><v>${sIdx}</v></c>`);
        }
      }
      rowXmls.push(`<row r="${rowNum}" ht="20" customHeight="1">${cellsXml.join('')}</row>`);
    }

    const colsDef = colWidths
      .map((width, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${width.toFixed(1)}" customWidth="1"/>`)
      .join('');

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews>
    <sheetView workbookViewId="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView>
  </sheetViews>
  <sheetFormatPr defaultRowHeight="20"/>
  <cols>${colsDef}</cols>
  <sheetData>${rowXmls.join('')}</sheetData>
</worksheet>`;
  });

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  ${sheetXmls
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheetNames
      .map((name, idx) => `<sheet name="${xmlEscape(name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`)
      .join('\n    ')}
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${sheetXmls
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`,
    )
    .join('\n  ')}
  <Relationship Id="rId${sheetXmls.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId${sheetXmls.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="PingFang SC"/><color rgb="FF1F2937"/></font>
    <font><b/><sz val="11"/><name val="PingFang SC"/><color rgb="FF111827"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF3F4F6"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFE5E7EB"/></left>
      <right style="thin"><color rgb="FFE5E7EB"/></right>
      <top style="thin"><color rgb="FFE5E7EB"/></top>
      <bottom style="thin"><color rgb="FFD1D5DB"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="4">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="10" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
  </cellXfs>
</styleSheet>`;

  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sharedStrings.length}" uniqueCount="${sharedStrings.length}">
  ${sharedStrings.map((str) => `<si><t xml:space="preserve">${xmlEscape(str)}</t></si>`).join('')}
</sst>`;

  const entries: ZipEntryInput[] = [
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'xl/workbook.xml', content: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', content: workbookRelsXml },
    { name: 'xl/styles.xml', content: stylesXml },
    { name: 'xl/sharedStrings.xml', content: sharedStringsXml },
    ...sheetXmls.map((xml, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      content: xml,
    })),
  ];
  return await buildZipBuffer(entries);
}

function renderDocxRuns(runs: readonly InlineRun[], forceBold = false): string {
  if (runs.length === 0) return '<w:r><w:t xml:space="preserve"></w:t></w:r>';
  return runs
    .map((run) => {
      const props: string[] = [];
      if (forceBold || run.bold) props.push('<w:b/>');
      if (run.italic) props.push('<w:i/>');
      if (run.code) {
        props.push('<w:rFonts w:ascii="Menlo" w:hAnsi="Menlo"/>');
        props.push('<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>');
      }
      if (run.link) {
        props.push('<w:color w:val="2563EB"/><w:u w:val="single"/>');
      }
      const rPr = props.length > 0 ? `<w:rPr>${props.join('')}</w:rPr>` : '';
      return `<w:r>${rPr}<w:t xml:space="preserve">${xmlEscape(run.text)}</w:t></w:r>`;
    })
    .join('');
}

function renderDocxBlock(block: MarkdownBlock): string {
  switch (block.type) {
    case 'heading': {
      const styleId = `Heading${Math.min(4, Math.max(1, block.level))}`;
      return `<w:p><w:pPr><w:pStyle w:val="${styleId}"/></w:pPr>${renderDocxRuns(block.runs, true)}</w:p>`;
    }
    case 'paragraph':
      return `<w:p><w:pPr><w:spacing w:after="140" w:line="320" w:lineRule="auto"/></w:pPr>${renderDocxRuns(block.runs)}</w:p>`;
    case 'list':
      return block.items
        .map(
          (item, idx) =>
            `<w:p><w:pPr><w:ind w:left="420" w:hanging="240"/><w:spacing w:after="80"/></w:pPr><w:r><w:t xml:space="preserve">${block.ordered ? `${idx + 1}. ` : '• '}</w:t></w:r>${renderDocxRuns(item.runs)}</w:p>`,
        )
        .join('');
    case 'blockquote':
      return block.lines
        .map(
          (line) =>
            `<w:p><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="12" w:color="3B82F6"/></w:pBdr><w:ind w:left="360"/><w:spacing w:after="80"/></w:pPr><w:r><w:rPr><w:color w:val="4B5563"/></w:rPr><w:t xml:space="preserve">${xmlEscape(line.text)}</w:t></w:r></w:p>`,
        )
        .join('');
    case 'code': {
      const codeLines = block.code.split('\n');
      return codeLines
        .map(
          (line, idx) =>
            `<w:p><w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:ind w:left="200" w:right="200"/><w:spacing w:before="${idx === 0 ? 80 : 0}" w:after="${idx === codeLines.length - 1 ? 140 : 40}"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Menlo" w:hAnsi="Menlo"/><w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">${xmlEscape(line)}</w:t></w:r></w:p>`,
        )
        .join('');
    }
    case 'hr':
      return `<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="E5E7EB"/></w:pBdr><w:spacing w:before="120" w:after="160"/></w:pPr></w:p>`;
    case 'table': {
      const colCount = Math.max(1, block.headers.length);
      const colWidthDxa = Math.max(1200, Math.floor(9000 / colCount));
      const headerCells = block.headers
        .map(
          (hdr) =>
            `<w:tc><w:tcPr><w:tcW w:w="${colWidthDxa}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/></w:tcPr><w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${xmlEscape(hdr)}</w:t></w:r></w:p></w:tc>`,
        )
        .join('');
      const bodyRows = block.rows
        .map((row) => {
          const cells = Array.from({ length: colCount }, (_, idx) => {
            const val = row[idx] ?? '';
            return `<w:tc><w:tcPr><w:tcW w:w="${colWidthDxa}" w:type="dxa"/></w:tcPr><w:p><w:r><w:t xml:space="preserve">${xmlEscape(val)}</w:t></w:r></w:p></w:tc>`;
          }).join('');
          return `<w:tr>${cells}</w:tr>`;
        })
        .join('');
      return `<w:tbl><w:tblPr><w:tblW w:w="${colWidthDxa * colCount}" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D1D5DB"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/></w:tblBorders><w:tblCellMar><w:top w:w="90" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tr>${headerCells}</w:tr>${bodyRows}</w:tbl><w:p/>`;
    }
  }
}

/** Builds a clean OOXML `.docx` document from Markdown with headings, lists, code, blockquotes, and tables. */
export async function buildDocxBuffer(markdown: string, options?: { title?: string }): Promise<Buffer> {
  const blocks = parseMarkdownBlocks(markdown);
  const bodyBlocks: string[] = [];
  const hasH1 = blocks.some((b) => b.type === 'heading' && b.level === 1);
  if (options?.title?.trim() && !hasH1) {
    bodyBlocks.push(
      `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">${xmlEscape(options.title.trim())}</w:t></w:r></w:p>`,
    );
  }
  for (const block of blocks) {
    bodyBlocks.push(renderDocxBlock(block));
  }
  if (bodyBlocks.length === 0) {
    bodyBlocks.push('<w:p><w:r><w:t></w:t></w:r></w:p>');
  }

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyBlocks.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="PingFang SC" w:eastAsia="PingFang SC" w:hAnsi="PingFang SC"/><w:sz w:val="21"/><w:color w:val="1F2937"/></w:rPr></w:rPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="160"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:color w:val="111827"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="220" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="30"/><w:color w:val="111827"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="180" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:color w:val="1F2937"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="140" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="23"/><w:color w:val="374151"/></w:rPr></w:style>
</w:styles>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  return await buildZipBuffer([
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'word/document.xml', content: documentXml },
    { name: 'word/styles.xml', content: stylesXml },
    { name: 'word/_rels/document.xml.rels', content: docRelsXml },
  ]);
}

function buildPptTextBoxXml(options: {
  id: number;
  name: string;
  x: number;
  y: number;
  cx: number;
  cy: number;
  paragraphsXml: string;
}): string {
  return `<p:sp>
    <p:nvSpPr><p:cNvPr id="${options.id}" name="${xmlEscape(options.name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="${options.x}" y="${options.y}"/><a:ext cx="${options.cx}" cy="${options.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr>
    <p:txBody><a:bodyPr wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720"/><a:lstStyle/>${options.paragraphsXml}</p:txBody>
  </p:sp>`;
}

function buildPptTableShapeXml(id: number, headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const colCount = Math.max(1, headers.length);
  const totalWidth = 10972800; // ~12 in
  const colWidth = Math.floor(totalWidth / colCount);
  const maxRows = rows.slice(0, 14);
  const rowHeight = 420000;
  const totalHeight = (maxRows.length + 1) * rowHeight;

  const makeCell = (text: string, header: boolean) => `
    <a:tc>
      <a:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="${header ? 1400 : 1200}" b="${header ? 1 : 0}" dirty="0"><a:solidFill><a:srgbClr val="${header ? '111827' : '374151'}"/></a:solidFill></a:rPr><a:t>${xmlEscape(text)}</a:t></a:r></a:p></a:txBody>
      <a:tcPr><a:solidFill><a:srgbClr val="${header ? 'F3F4F6' : 'FFFFFF'}"/></a:solidFill></a:tcPr>
    </a:tc>`;

  const gridCols = Array.from({ length: colCount }, () => `<a:gridCol w="${colWidth}"/>`).join('');
  const headerTr = `<a:tr h="${rowHeight}">${headers.map((h) => makeCell(h, true)).join('')}</a:tr>`;
  const bodyTrs = maxRows
    .map((r) => `<a:tr h="${rowHeight}">${Array.from({ length: colCount }, (_, i) => makeCell(r[i] ?? '', false)).join('')}</a:tr>`)
    .join('');

  return `<p:graphicFrame>
    <p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>
    <p:xfrm><a:off x="609600" y="1550000"/><a:ext cx="${totalWidth}" cy="${Math.min(4800000, totalHeight)}"/></p:xfrm>
    <a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${gridCols}</a:tblGrid>${headerTr}${bodyTrs}</a:tbl></a:graphicData></a:graphic>
  </p:graphicFrame>`;
}

/** Builds a clean 16:9 widescreen OOXML `.pptx` presentation from Markdown slides (`---` or headings). */
export async function buildPptxBuffer(markdown: string, options?: { title?: string }): Promise<Buffer> {
  const slides = splitMarkdownSlides(markdown, options?.title);

  const slideXmls = slides.map((slide) => {
    const shapes: string[] = [];
    let shapeId = 2;

    if (slide.isCover) {
      shapes.push(
        buildPptTextBoxXml({
          id: shapeId++,
          name: 'CoverTitle',
          x: 914400,
          y: 2200000,
          cx: 10363200,
          cy: 1200000,
          paragraphsXml: `<a:p><a:pPr algn="l"/><a:r><a:rPr lang="zh-CN" sz="3600" b="1" dirty="0"><a:solidFill><a:srgbClr val="111827"/></a:solidFill></a:rPr><a:t>${xmlEscape(slide.title)}</a:t></a:r></a:p>`,
        }),
      );
      if (slide.subtitle) {
        shapes.push(
          buildPptTextBoxXml({
            id: shapeId++,
            name: 'CoverSubtitle',
            x: 914400,
            y: 3450000,
            cx: 10363200,
            cy: 900000,
            paragraphsXml: `<a:p><a:pPr algn="l"/><a:r><a:rPr lang="zh-CN" sz="1800" dirty="0"><a:solidFill><a:srgbClr val="6B7280"/></a:solidFill></a:rPr><a:t>${xmlEscape(slide.subtitle)}</a:t></a:r></a:p>`,
          }),
        );
      }
    } else {
      shapes.push(
        buildPptTextBoxXml({
          id: shapeId++,
          name: 'SlideTitle',
          x: 609600,
          y: 457200,
          cx: 10972800,
          cy: 800000,
          paragraphsXml: `<a:p><a:r><a:rPr lang="zh-CN" sz="2800" b="1" dirty="0"><a:solidFill><a:srgbClr val="111827"/></a:solidFill></a:rPr><a:t>${xmlEscape(slide.title)}</a:t></a:r></a:p>`,
        }),
      );

      const firstTable = slide.blocks.find((b): b is Extract<MarkdownBlock, { type: 'table' }> => b.type === 'table');
      const textParas: string[] = [];
      for (const b of slide.blocks) {
        if (b.type === 'table') continue;
        if (b.type === 'heading') {
          textParas.push(
            `<a:p><a:pPr spcBef="12000"/><a:r><a:rPr lang="zh-CN" sz="2000" b="1" dirty="0"><a:solidFill><a:srgbClr val="1F2937"/></a:solidFill></a:rPr><a:t>${xmlEscape(b.text)}</a:t></a:r></a:p>`,
          );
        } else if (b.type === 'paragraph') {
          textParas.push(
            `<a:p><a:pPr spcBef="8000"/><a:r><a:rPr lang="zh-CN" sz="1700" dirty="0"><a:solidFill><a:srgbClr val="374151"/></a:solidFill></a:rPr><a:t>${xmlEscape(b.text)}</a:t></a:r></a:p>`,
          );
        } else if (b.type === 'list') {
          b.items.forEach((item, idx) => {
            const prefix = b.ordered ? `${idx + 1}. ` : '• ';
            textParas.push(
              `<a:p><a:pPr spcBef="6000"/><a:r><a:rPr lang="zh-CN" sz="1650" dirty="0"><a:solidFill><a:srgbClr val="374151"/></a:solidFill></a:rPr><a:t>${xmlEscape(`${prefix}${plainTextFromRuns(item.runs)}`)}</a:t></a:r></a:p>`,
            );
          });
        } else if (b.type === 'blockquote') {
          b.lines.forEach((line) => {
            textParas.push(
              `<a:p><a:pPr spcBef="6000"/><a:r><a:rPr lang="zh-CN" sz="1600" i="1" dirty="0"><a:solidFill><a:srgbClr val="4B5563"/></a:solidFill></a:rPr><a:t>${xmlEscape(`▎ ${line.text}`)}</a:t></a:r></a:p>`,
            );
          });
        } else if (b.type === 'code') {
          textParas.push(
            `<a:p><a:pPr spcBef="8000"/><a:r><a:rPr lang="en-US" sz="1300" dirty="0"><a:solidFill><a:srgbClr val="1F2937"/></a:solidFill></a:rPr><a:t>${xmlEscape(b.code)}</a:t></a:r></a:p>`,
          );
        }
      }

      if (textParas.length > 0) {
        shapes.push(
          buildPptTextBoxXml({
            id: shapeId++,
            name: 'SlideBody',
            x: 609600,
            y: 1400000,
            cx: 10972800,
            cy: firstTable ? 1400000 : 4900000,
            paragraphsXml: textParas.join(''),
          }),
        );
      }

      if (firstTable) {
        shapes.push(buildPptTableShapeXml(shapeId++, firstTable.headers, firstTable.rows));
      }
    }

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${shapes.join('\n      ')}
    </p:spTree>
  </p:cSld>
</p:sld>`;
  });

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
  ${slideXmls
    .map(
      (_, idx) =>
        `<Override PartName="/ppt/slides/slide${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
    )
    .join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`;

  const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst>
    ${slideXmls.map((_, idx) => `<p:sldId id="${256 + idx}" r:id="rId${idx + 3}"/>`).join('\n    ')}
  </p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`;

  const presentationRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
  ${slideXmls
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 3}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${idx + 1}.xml"/>`,
    )
    .join('\n  ')}
</Relationships>`;

  const slideRelXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
</Relationships>`;

  const slideMasterXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`;

  const slideMasterRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`;

  const slideLayoutXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
</p:sldLayout>`;

  const slideLayoutRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

  const themeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Seed Clean">
  <a:themeElements>
    <a:clrScheme name="Seed Clean">
      <a:dk1><a:srgbClr val="111827"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="374151"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2>
      <a:accent1><a:srgbClr val="007AFF"/></a:accent1><a:accent2><a:srgbClr val="10B981"/></a:accent2>
      <a:accent3><a:srgbClr val="F59E0B"/></a:accent3><a:accent4><a:srgbClr val="6366F1"/></a:accent4>
      <a:accent5><a:srgbClr val="EC4899"/></a:accent5><a:accent6><a:srgbClr val="14B8A6"/></a:accent6>
      <a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Seed Clean">
      <a:majorFont><a:latin typeface="PingFang SC"/><a:ea typeface="PingFang SC"/><a:cs typeface="PingFang SC"/></a:majorFont>
      <a:minorFont><a:latin typeface="PingFang SC"/><a:ea typeface="PingFang SC"/><a:cs typeface="PingFang SC"/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Seed Clean"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>`;

  const entries: ZipEntryInput[] = [
    { name: '[Content_Types].xml', content: contentTypesXml },
    { name: '_rels/.rels', content: rootRelsXml },
    { name: 'ppt/presentation.xml', content: presentationXml },
    { name: 'ppt/_rels/presentation.xml.rels', content: presentationRelsXml },
    { name: 'ppt/slideMasters/slideMaster1.xml', content: slideMasterXml },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', content: slideMasterRelsXml },
    { name: 'ppt/slideLayouts/slideLayout1.xml', content: slideLayoutXml },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', content: slideLayoutRelsXml },
    { name: 'ppt/theme/theme1.xml', content: themeXml },
    ...slideXmls.flatMap((xml, idx) => [
      { name: `ppt/slides/slide${idx + 1}.xml`, content: xml },
      { name: `ppt/slides/_rels/slide${idx + 1}.xml.rels`, content: slideRelXml },
    ]),
  ];
  return await buildZipBuffer(entries);
}

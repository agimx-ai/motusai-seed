import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, posix, resolve, sep } from 'node:path';
import { inflateSync } from 'node:zlib';
import * as unzipper from 'unzipper';
import type { WorkbenchStagedAttachmentFormat } from '../shared/agent-runtime';
import type { WorkbenchStageAttachmentInput, WorkbenchStagedAttachment } from '../shared/contracts';

const ATTACHMENT_ID_RE = /^[a-zA-Z0-9_-]{8,80}$/;

export const WORKBENCH_ATTACHMENT_MAX_STAGE_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 200;
const MAX_ZIP_EXTRACTED_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_IMAGE_BYTES = 4 * 1024 * 1024;
const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 200;
const DEFAULT_READ_LINES = 200;
const MAX_READ_LINES = 400;
const MAX_READ_CHARS = 32_000;
const DEFAULT_XLSX_ROWS = 50;
const MAX_XLSX_ROWS = 100;
const MAX_STORED_ATTACHMENTS = 40;
const ATTACHMENT_TTL_MS = 24 * 60 * 60 * 1000;

const IGNORED_ZIP_SEGMENTS = new Set([
  'node_modules',
  '.git',
  '__MACOSX',
  '.DS_Store',
  'dist',
  '.next',
  '.turbo',
]);

const TEXT_EXTENSIONS = new Set([
  '.svg',
  '.csv',
  '.tsv',
  '.json',
  '.jsonl',
  '.md',
  '.markdown',
  '.txt',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.less',
  '.xml',
  '.yaml',
  '.yml',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.sql',
  '.sh',
  '.bash',
  '.zsh',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.swift',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.rb',
  '.php',
  '.toml',
  '.ini',
  '.conf',
  '.env',
  '.prisma',
  '.graphql',
  '.vue',
  '.svelte',
  '.log',
]);

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

type ZipManifestEntry = {
  path: string;
  size: number;
  kind: 'text' | 'image' | 'binary';
};

type ParsedWorkbookSheet = {
  name: string;
  headers: string[];
  totalRows: number;
  rows: string[][];
};

type StagedAttachmentMeta = {
  schemaVersion: 1;
  attachmentId: string;
  name: string;
  mimeType: string;
  size: number;
  format: WorkbenchStagedAttachmentFormat;
  summary: string;
  createdAt: string;
  totalEntries?: number;
  truncatedEntries?: boolean;
  entries?: ZipManifestEntry[];
  sheets?: Array<{ name: string; headers: string[]; totalRows: number }>;
  totalLines?: number;
  totalChars?: number;
  pageCount?: number;
  scannedOrUnreadable?: boolean;
};

export type WorkbenchListAttachmentResult = {
  attachmentId: string;
  name: string;
  format: WorkbenchStagedAttachmentFormat;
  summary: string;
  totalEntries?: number;
  truncated?: boolean;
  entries?: ZipManifestEntry[];
  sheets?: Array<{ name: string; headers: string[]; totalRows: number }>;
  totalLines?: number;
  totalChars?: number;
  pageCount?: number;
  scannedOrUnreadable?: boolean;
};

export type WorkbenchReadAttachmentResult =
  | {
      kind: 'image';
      attachmentId: string;
      path: string;
      mimeType: string;
      data: string;
      size: number;
    }
  | {
      kind: 'text';
      attachmentId: string;
      name: string;
      format: WorkbenchStagedAttachmentFormat;
      path?: string;
      totalLines: number;
      offset: number;
      returnedLines: number;
      truncated: boolean;
      content: string;
    }
  | {
      kind: 'xlsx';
      attachmentId: string;
      name: string;
      sheet: string;
      availableSheets: string[];
      headers: string[];
      totalRows: number;
      offset: number;
      returnedRows: number;
      truncated: boolean;
      rows: Array<Record<string, string>>;
    }
  | {
      kind: 'binary';
      attachmentId: string;
      name: string;
      path?: string;
      size: number;
      note: string;
    };

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseXmlAttributes(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(rawAttrs)) !== null) {
    if (match[1]) attrs[match[1]] = decodeXmlEntities(match[2] ?? '');
  }
  return attrs;
}

function columnLettersToIndex(letters: string): number {
  let index = 0;
  for (let i = 0; i < letters.length; i += 1) {
    const code = letters.charCodeAt(i) - 64;
    if (code >= 1 && code <= 26) index = index * 26 + code;
  }
  return Math.max(0, index - 1);
}

function normalizeZipEntryPath(rawPath: string): string | null {
  if (!rawPath || rawPath.includes('\0') || rawPath.includes('\\')) return null;
  if (rawPath.startsWith('/') || /^[a-zA-Z]:/.test(rawPath)) return null;
  const cleaned = posix.normalize(rawPath).replace(/^\.\//, '');
  if (!cleaned || cleaned === '.' || cleaned === '..' || cleaned.startsWith('../')) return null;
  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === '..' || IGNORED_ZIP_SEGMENTS.has(seg))) {
    return null;
  }
  return segments.join('/');
}

function isZipEntrySymlink(entry: unzipper.File): boolean {
  const raw = entry as unknown as { type?: string; vars?: { externalFileAttributes?: number } };
  if (raw.type === 'SymbolicLink') return true;
  const externalAttrs = raw.vars?.externalFileAttributes;
  if (typeof externalAttrs === 'number') {
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) return true;
  }
  return false;
}

function classifyZipEntryKind(filePath: string, sample: Buffer): 'text' | 'image' | 'binary' {
  const ext = extname(filePath).toLowerCase();
  if (ext in IMAGE_MIME_BY_EXT) return 'image';
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  const inspectLen = Math.min(sample.byteLength, 4096);
  for (let i = 0; i < inspectLen; i += 1) {
    if (sample[i] === 0) return 'binary';
  }
  return 'text';
}

function guessMimeType(fileName: string, provided?: string): string {
  const trimmed = provided?.trim();
  if (trimmed) return trimmed;
  const ext = extname(fileName).toLowerCase();
  if (ext in IMAGE_MIME_BY_EXT) return IMAGE_MIME_BY_EXT[ext]!;
  if (ext === '.zip') return 'application/zip';
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (ext === '.docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.json') return 'application/json';
  if (ext === '.csv') return 'text/csv; charset=utf-8';
  if (ext === '.md' || ext === '.markdown') return 'text/markdown; charset=utf-8';
  if (TEXT_EXTENSIONS.has(ext)) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

function detectFormat(fileName: string, mimeType: string, bytes: Buffer): WorkbenchStagedAttachmentFormat {
  const ext = extname(fileName).toLowerCase();
  const mime = mimeType.toLowerCase();
  if (ext === '.xlsx' || mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    return 'xlsx';
  }
  if (ext === '.docx' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return 'docx';
  }
  if (ext === '.zip' || mime === 'application/zip' || mime === 'application/x-zip-compressed') {
    return 'zip';
  }
  if (ext === '.pdf' || mime === 'application/pdf') {
    return 'pdf';
  }
  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith('text/') || mime === 'application/json') {
    return 'text';
  }
  const inspectLen = Math.min(bytes.byteLength, 4096);
  for (let i = 0; i < inspectLen; i += 1) {
    if (bytes[i] === 0) return 'binary';
  }
  return 'text';
}

function parseSharedStringsXml(xml: string): string[] {
  const result: string[] = [];
  const siRe = /<si(?:\s[^>]*)?>([\s\S]*?)<\/si>/g;
  let siMatch: RegExpExecArray | null;
  while ((siMatch = siRe.exec(xml)) !== null) {
    const inner = siMatch[1] ?? '';
    const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    let tMatch: RegExpExecArray | null;
    let combined = '';
    while ((tMatch = tRe.exec(inner)) !== null) {
      combined += decodeXmlEntities(tMatch[1] ?? '');
    }
    result.push(combined);
  }
  return result;
}

function parseWorksheetRows(xml: string, sharedStrings: string[]): { headers: string[]; rows: string[][] } {
  const matrix: string[][] = [];
  const rowRe = /<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g;
  let rowMatch: RegExpExecArray | null;
  let maxCols = 0;

  while ((rowMatch = rowRe.exec(xml)) !== null) {
    const rowBody = rowMatch[1] ?? '';
    const cells: string[] = [];
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch: RegExpExecArray | null;
    let sequentialCol = 0;

    while ((cellMatch = cellRe.exec(rowBody)) !== null) {
      const attrs = parseXmlAttributes(cellMatch[1] ?? '');
      const body = cellMatch[2] ?? '';
      const refMatch = attrs.r ? /^([A-Z]+)\d+$/i.exec(attrs.r) : null;
      const colIdx = refMatch ? columnLettersToIndex(refMatch[1]!.toUpperCase()) : sequentialCol;
      sequentialCol = colIdx + 1;
      if (colIdx + 1 > maxCols) maxCols = colIdx + 1;

      const cellType = attrs.t ?? '';
      let value = '';
      if (cellType === 'inlineStr') {
        const tRe = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
        let tMatch: RegExpExecArray | null;
        while ((tMatch = tRe.exec(body)) !== null) {
          value += decodeXmlEntities(tMatch[1] ?? '');
        }
      } else {
        const vMatch = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(body);
        const rawV = vMatch ? decodeXmlEntities(vMatch[1] ?? '') : '';
        if (cellType === 's') {
          const idx = Number.parseInt(rawV, 10);
          value = Number.isFinite(idx) && idx >= 0 && idx < sharedStrings.length ? (sharedStrings[idx] ?? '') : '';
        } else if (cellType === 'b') {
          value = rawV === '1' ? 'TRUE' : 'FALSE';
        } else {
          value = rawV;
        }
      }
      cells[colIdx] = value;
    }

    if (cells.some((c) => c !== undefined && c !== '')) {
      matrix.push(cells);
    }
  }

  if (matrix.length === 0) return { headers: [], rows: [] };
  const normalized = matrix.map((row) =>
    Array.from({ length: maxCols }, (_, idx) => (row[idx] ?? '').trim()),
  );
  const rawHeaders = normalized[0] ?? [];
  const headers = rawHeaders.map((cell, idx) => cell || `column_${idx + 1}`);
  return {
    headers,
    rows: normalized.slice(1),
  };
}

async function parseXlsxWorkbook(bytes: Buffer): Promise<ParsedWorkbookSheet[]> {
  const archive = await unzipper.Open.buffer(bytes);
  const fileMap = new Map<string, unzipper.File>();
  for (const entry of archive.files) {
    if (entry.type === 'Directory') continue;
    fileMap.set(entry.path.replace(/^\/+/, ''), entry);
  }

  const readArchiveText = async (path: string): Promise<string | null> => {
    const entry = fileMap.get(path);
    if (!entry) return null;
    const buf = await entry.buffer();
    return buf.toString('utf8');
  };

  const sharedStringsXml = await readArchiveText('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsXml ? parseSharedStringsXml(sharedStringsXml) : [];

  const relsXml = (await readArchiveText('xl/_rels/workbook.xml.rels')) ?? '';
  const relTargets = new Map<string, string>();
  const relRe = /<Relationship\b([^>]*?)\/?>/g;
  let relMatch: RegExpExecArray | null;
  while ((relMatch = relRe.exec(relsXml)) !== null) {
    const attrs = parseXmlAttributes(relMatch[1] ?? '');
    if (attrs.Id && attrs.Target) {
      const cleanedTarget = attrs.Target.replace(/^\/+/, '');
      relTargets.set(attrs.Id, cleanedTarget.startsWith('xl/') ? cleanedTarget : `xl/${cleanedTarget}`);
    }
  }

  const workbookXml = (await readArchiveText('xl/workbook.xml')) ?? '';
  const targets: Array<{ name: string; path: string }> = [];
  const sheetRe = /<sheet\b([^>]*?)\/?>/g;
  let sheetMatch: RegExpExecArray | null;
  while ((sheetMatch = sheetRe.exec(workbookXml)) !== null) {
    const attrs = parseXmlAttributes(sheetMatch[1] ?? '');
    const name = attrs.name?.trim() || `Sheet${targets.length + 1}`;
    const rid = attrs['r:id'] ?? '';
    const resolved = rid ? relTargets.get(rid) : undefined;
    if (resolved && fileMap.has(resolved)) {
      targets.push({ name, path: resolved });
    }
  }

  if (targets.length === 0) {
    const fallbackPaths = [...fileMap.keys()]
      .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const [idx, path] of fallbackPaths.entries()) {
      targets.push({ name: `Sheet${idx + 1}`, path });
    }
  }

  const parsedSheets: ParsedWorkbookSheet[] = [];
  for (const target of targets) {
    const xml = await readArchiveText(target.path);
    if (!xml) continue;
    const { headers, rows } = parseWorksheetRows(xml, sharedStrings);
    parsedSheets.push({
      name: target.name,
      headers,
      totalRows: rows.length,
      rows,
    });
  }

  if (parsedSheets.length === 0) {
    throw new Error('Unable to find readable worksheets in .xlsx file.');
  }
  return parsedSheets;
}

function extractParagraphText(paragraphXml: string): string {
  const normalized = paragraphXml
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n');
  const tRe = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g;
  let tMatch: RegExpExecArray | null;
  let out = '';
  while ((tMatch = tRe.exec(normalized)) !== null) {
    out += decodeXmlEntities(tMatch[1] ?? '');
  }
  return out.trim();
}

async function parseDocxText(bytes: Buffer): Promise<string> {
  const archive = await unzipper.Open.buffer(bytes);
  const docEntry = archive.files.find((entry) => entry.path.replace(/^\/+/, '') === 'word/document.xml');
  if (!docEntry) {
    throw new Error('Missing word/document.xml inside .docx archive.');
  }
  const xml = (await docEntry.buffer()).toString('utf8');
  const bodyMatch = /<w:body\b[^>]*>([\s\S]*?)<\/w:body>/.exec(xml);
  const bodyXml = bodyMatch ? bodyMatch[1]! : xml;

  const lines: string[] = [];
  const tokenRe = /<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>|<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  let tokenMatch: RegExpExecArray | null;
  while ((tokenMatch = tokenRe.exec(bodyXml)) !== null) {
    const block = tokenMatch[0];
    if (block.startsWith('<w:tbl')) {
      const trRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/g;
      let trMatch: RegExpExecArray | null;
      while ((trMatch = trRe.exec(block)) !== null) {
        const cells: string[] = [];
        const tcRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/g;
        let tcMatch: RegExpExecArray | null;
        while ((tcMatch = tcRe.exec(trMatch[1] ?? '')) !== null) {
          const cellParagraphs: string[] = [];
          const pRe = /<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g;
          let pMatch: RegExpExecArray | null;
          while ((pMatch = pRe.exec(tcMatch[1] ?? '')) !== null) {
            const pText = extractParagraphText(pMatch[0]);
            if (pText) cellParagraphs.push(pText);
          }
          cells.push(cellParagraphs.join(' '));
        }
        if (cells.some(Boolean)) {
          lines.push(`| ${cells.join(' | ')} |`);
        }
      }
    } else {
      const text = extractParagraphText(block);
      if (text) lines.push(text);
    }
  }
  return lines.join('\n');
}

function decodePdfLiteralString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i += 1;
    if (i >= raw.length) break;
    const esc = raw[i]!;
    if (esc === 'n') out += '\n';
    else if (esc === 'r') out += '\r';
    else if (esc === 't') out += '\t';
    else if (esc === 'b') out += '\b';
    else if (esc === 'f') out += '\f';
    else if (esc === '(' || esc === ')' || esc === '\\') out += esc;
    else if (esc === '\r' || esc === '\n') {
      if (esc === '\r' && raw[i + 1] === '\n') i += 1;
    } else if (esc >= '0' && esc <= '7') {
      let oct = esc;
      for (let j = 0; j < 2 && i + 1 < raw.length; j += 1) {
        const next = raw[i + 1]!;
        if (next >= '0' && next <= '7') {
          oct += next;
          i += 1;
        } else {
          break;
        }
      }
      out += String.fromCharCode(Number.parseInt(oct, 8));
    } else {
      out += esc;
    }
  }
  return out;
}

function decodePdfHexString(hex: string): string {
  const cleaned = hex.replace(/\s+/g, '');
  if (!cleaned) return '';
  const padded = cleaned.length % 2 === 1 ? `${cleaned}0` : cleaned;
  const bytes = Buffer.from(padded, 'hex');
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.byteLength; i += 2) {
      const code = (bytes[i]! << 8) | bytes[i + 1]!;
      if (code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) {
        out += String.fromCharCode(code);
      }
    }
    return out;
  }
  return bytes.toString('latin1');
}

function extractTextFromPdfContentStream(content: string): string[] {
  const lines: string[] = [];
  const btRe = /\bBT\b([\s\S]*?)\bET\b/g;
  let btMatch: RegExpExecArray | null;
  while ((btMatch = btRe.exec(content)) !== null) {
    const block = btMatch[1] ?? '';
    let currentLine = '';
    const flushLine = () => {
      const cleaned = currentLine.replace(/\s+/g, ' ').trim();
      if (cleaned) lines.push(cleaned);
      currentLine = '';
    };

    let i = 0;
    while (i < block.length) {
      const ch = block[i]!;
      if (ch === '(') {
        let depth = 1;
        let j = i + 1;
        while (j < block.length && depth > 0) {
          const c = block[j]!;
          if (c === '\\') {
            j += 2;
            continue;
          }
          if (c === '(') depth += 1;
          else if (c === ')') depth -= 1;
          j += 1;
        }
        const literal = decodePdfLiteralString(block.slice(i + 1, Math.max(i + 1, j - 1)));
        currentLine += literal;
        i = j;
        continue;
      }
      if (ch === '<' && block[i + 1] !== '<') {
        const end = block.indexOf('>', i + 1);
        if (end > i) {
          currentLine += decodePdfHexString(block.slice(i + 1, end));
          i = end + 1;
          continue;
        }
      }
      if (
        ch === 'T' &&
        (block[i + 1] === '*' || block[i + 1] === 'd' || block[i + 1] === 'D' || block[i + 1] === 'm')
      ) {
        const prev = i > 0 ? block[i - 1]! : ' ';
        const next = block[i + 2] ?? ' ';
        if (/\s/.test(prev) && /\s/.test(next)) {
          flushLine();
          i += 2;
          continue;
        }
      }
      i += 1;
    }
    flushLine();
  }
  return lines;
}

function parsePdfText(bytes: Buffer): { pageCount: number; text: string; scannedOrUnreadable: boolean } {
  const raw = bytes.toString('latin1');
  const pageMatches = raw.match(/\/Type\s*\/Page\b(?!s)/g);
  const pageCount = Math.max(1, pageMatches?.length ?? 1);

  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  const extractedLines: string[] = [];
  let streamMatch: RegExpExecArray | null;
  while ((streamMatch = streamRe.exec(raw)) !== null) {
    const startIdx = streamMatch.index;
    const dictLookback = raw.slice(Math.max(0, startIdx - 512), startIdx);
    if (/\/(?:DCTDecode|JPXDecode|CCITTFaxDecode)\b/.test(dictLookback)) {
      continue;
    }
    const bodyRaw = streamMatch[1] ?? '';
    const isFlate = /\/FlateDecode\b/.test(dictLookback);
    let content = bodyRaw;
    if (isFlate) {
      const payloadBuf = Buffer.from(bodyRaw, 'latin1');
      try {
        content = inflateSync(payloadBuf).toString('latin1');
      } catch {
        try {
          content = inflateSync(payloadBuf, { finishFlush: 4 }).toString('latin1');
        } catch {
          continue;
        }
      }
    }
    if (content.includes('BT') && content.includes('ET')) {
      extractedLines.push(...extractTextFromPdfContentStream(content));
    }
  }

  const text = extractedLines.join('\n').trim();
  if (!text) {
    return {
      pageCount,
      scannedOrUnreadable: true,
      text: [
        `No extractable text layer was found in this PDF (~${pageCount} page(s)).`,
        'It may be a scanned/image-only PDF or use custom encoded fonts.',
        'If this PDF contains visual designs or scanned tables, please export key pages as PNG/JPG images and attach them with a vision-capable model.',
      ].join('\n'),
    };
  }
  return {
    pageCount,
    scannedOrUnreadable: false,
    text,
  };
}

export class WorkbenchAttachmentStore {
  constructor(private readonly rootDir: string) {}

  private attachmentDir(attachmentId: string): string {
    if (!ATTACHMENT_ID_RE.test(attachmentId)) {
      throw new Error(`Invalid attachmentId: ${attachmentId}`);
    }
    return join(this.rootDir, attachmentId);
  }

  private async pruneOldAttachments(): Promise<void> {
    try {
      const entries = await readdir(this.rootDir, { withFileTypes: true });
      const now = Date.now();
      const dirs: Array<{ name: string; mtimeMs: number }> = [];
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const info = await stat(join(this.rootDir, entry.name)).catch(() => null);
        if (!info) continue;
        if (now - info.mtimeMs > ATTACHMENT_TTL_MS) {
          await rm(join(this.rootDir, entry.name), { recursive: true, force: true }).catch(() => undefined);
          continue;
        }
        dirs.push({ name: entry.name, mtimeMs: info.mtimeMs });
      }
      if (dirs.length > MAX_STORED_ATTACHMENTS) {
        dirs.sort((a, b) => a.mtimeMs - b.mtimeMs);
        const overflow = dirs.slice(0, dirs.length - MAX_STORED_ATTACHMENTS);
        for (const item of overflow) {
          await rm(join(this.rootDir, item.name), { recursive: true, force: true }).catch(() => undefined);
        }
      }
    } catch {
      // Best-effort cleanup never blocks staging.
    }
  }

  async stage(input: WorkbenchStageAttachmentInput): Promise<WorkbenchStagedAttachment> {
    let name: string;
    let bytes: Buffer;
    let mimeType: string;

    if ('filePath' in input) {
      const resolvedPath = resolve(input.filePath);
      const info = await stat(resolvedPath);
      if (!info.isFile()) {
        throw new Error(`Attachment path is not a regular file: ${resolvedPath}`);
      }
      if (info.size > WORKBENCH_ATTACHMENT_MAX_STAGE_BYTES) {
        throw new Error(`Attachment exceeds maximum size of 25 MiB: ${basename(resolvedPath)}`);
      }
      bytes = await readFile(resolvedPath);
      name = (input.name?.trim() || basename(resolvedPath) || 'attachment').slice(0, 200);
      mimeType = guessMimeType(name, input.mimeType);
    } else {
      bytes = Buffer.from(input.dataBase64, 'base64');
      if (bytes.byteLength > WORKBENCH_ATTACHMENT_MAX_STAGE_BYTES) {
        throw new Error(`Attachment exceeds maximum size of 25 MiB: ${input.name}`);
      }
      name = (input.name.trim() || 'attachment').slice(0, 200);
      mimeType = guessMimeType(name, input.mimeType);
    }

    await mkdir(this.rootDir, { recursive: true });
    await this.pruneOldAttachments();

    const attachmentId = `att_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const dir = this.attachmentDir(attachmentId);
    await mkdir(dir, { recursive: true });

    const format = detectFormat(name, mimeType, bytes);
    const meta: StagedAttachmentMeta = {
      schemaVersion: 1,
      attachmentId,
      name,
      mimeType,
      size: bytes.byteLength,
      format,
      summary: `${format.toUpperCase()} attachment (${bytes.byteLength} bytes)`,
      createdAt: new Date().toISOString(),
    };

    try {
      if (format === 'zip') {
        const archive = await unzipper.Open.buffer(bytes);
        const filesRoot = join(dir, 'files');
        await mkdir(filesRoot, { recursive: true });
        const resolvedFilesRoot = resolve(filesRoot);

        const entries: ZipManifestEntry[] = [];
        let totalExtractedBytes = 0;
        let truncatedEntries = false;

        for (const entry of archive.files) {
          if (entry.type === 'Directory') continue;
          if (isZipEntrySymlink(entry)) {
            throw new Error(`ZIP archive contains a symbolic link entry: ${entry.path}`);
          }
          const rawNormalized = posix.normalize(entry.path.replace(/\\/g, '/'));
          if (rawNormalized.startsWith('/') || rawNormalized.startsWith('..') || rawNormalized.includes('/../')) {
            throw new Error(`ZIP archive contains unsafe traversal path: ${entry.path}`);
          }
          const relPath = normalizeZipEntryPath(entry.path);
          if (!relPath) continue;

          if (entries.length >= MAX_ZIP_ENTRIES) {
            truncatedEntries = true;
            break;
          }

          const content = await entry.buffer();
          totalExtractedBytes += content.byteLength;
          if (totalExtractedBytes > MAX_ZIP_EXTRACTED_BYTES) {
            truncatedEntries = true;
            break;
          }

          const destPath = resolve(resolvedFilesRoot, relPath);
          if (destPath !== resolvedFilesRoot && !destPath.startsWith(`${resolvedFilesRoot}${sep}`)) {
            throw new Error(`ZIP entry escapes extraction root: ${entry.path}`);
          }
          await mkdir(dirname(destPath), { recursive: true });
          await writeFile(destPath, content);

          entries.push({
            path: relPath,
            size: content.byteLength,
            kind: classifyZipEntryKind(relPath, content),
          });
        }

        meta.entries = entries;
        meta.totalEntries = entries.length;
        meta.truncatedEntries = truncatedEntries;
        const previewPaths = entries.slice(0, 6).map((item) => item.path).join(', ');
        meta.summary = `ZIP archive with ${entries.length}${truncatedEntries ? '+' : ''} readable files${previewPaths ? ` (${previewPaths})` : ''}`.slice(0, 1800);
      } else if (format === 'xlsx') {
        const sheets = await parseXlsxWorkbook(bytes);
        await writeFile(join(dir, 'sheets.json'), JSON.stringify(sheets), 'utf8');
        meta.sheets = sheets.map((s) => ({
          name: s.name,
          headers: s.headers,
          totalRows: s.totalRows,
        }));
        const sheetSummaries = sheets
          .slice(0, 6)
          .map((s) => `${s.name} (${s.totalRows} rows${s.headers.length ? `, cols: ${s.headers.slice(0, 8).join(', ')}` : ''})`)
          .join('; ');
        meta.summary = `Excel workbook with ${sheets.length} sheet(s): ${sheetSummaries}`.slice(0, 1800);
      } else if (format === 'docx') {
        const text = await parseDocxText(bytes);
        await writeFile(join(dir, 'extracted.txt'), text, 'utf8');
        const lines = text ? text.split('\n') : [];
        meta.totalLines = lines.length;
        meta.totalChars = text.length;
        const snippet = lines.slice(0, 3).join(' ').slice(0, 180);
        meta.summary = `Word document (${lines.length} lines, ${text.length} chars)${snippet ? `. Preview: "${snippet}"` : ''}`.slice(0, 1800);
      } else if (format === 'pdf') {
        const parsedPdf = parsePdfText(bytes);
        await writeFile(join(dir, 'extracted.txt'), parsedPdf.text, 'utf8');
        const lines = parsedPdf.text ? parsedPdf.text.split('\n') : [];
        meta.pageCount = parsedPdf.pageCount;
        meta.scannedOrUnreadable = parsedPdf.scannedOrUnreadable;
        meta.totalLines = lines.length;
        meta.totalChars = parsedPdf.text.length;
        meta.summary = parsedPdf.scannedOrUnreadable
          ? `PDF document (~${parsedPdf.pageCount} pages, no extractable text layer — likely scanned)`
          : `PDF document (~${parsedPdf.pageCount} pages, ${lines.length} lines extracted)`;
      } else if (format === 'text') {
        const text = bytes.toString('utf8');
        await writeFile(join(dir, 'extracted.txt'), text, 'utf8');
        const lines = text ? text.split('\n') : [];
        meta.totalLines = lines.length;
        meta.totalChars = text.length;
        meta.summary = `Text/source file (${lines.length} lines, ${text.length} chars)`;
      } else {
        meta.summary = `Binary file (${bytes.byteLength} bytes), unsupported for text inspection`;
      }
    } catch (error) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }

    await writeFile(join(dir, 'meta.json'), `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
    return {
      kind: 'staged_file',
      attachmentId: meta.attachmentId,
      name: meta.name,
      mimeType: meta.mimeType,
      size: meta.size,
      format: meta.format,
      summary: meta.summary,
    };
  }

  private async loadMeta(attachmentId: string): Promise<StagedAttachmentMeta> {
    const dir = this.attachmentDir(attachmentId);
    const raw = await readFile(join(dir, 'meta.json'), 'utf8');
    return JSON.parse(raw) as StagedAttachmentMeta;
  }

  async list(input: {
    attachmentId: string;
    path?: string;
    limit?: number;
  }): Promise<WorkbenchListAttachmentResult> {
    const meta = await this.loadMeta(input.attachmentId);
    if (meta.format === 'zip') {
      const limit = clampInt(input.limit, DEFAULT_LIST_LIMIT, 1, MAX_LIST_LIMIT);
      const prefix = input.path?.trim().replace(/^\/+|\/+$/g, '') ?? '';
      const allEntries = meta.entries ?? [];
      const filtered = prefix
        ? allEntries.filter((entry) => entry.path === prefix || entry.path.startsWith(`${prefix}/`))
        : allEntries;
      const sliced = filtered.slice(0, limit);
      return {
        attachmentId: meta.attachmentId,
        name: meta.name,
        format: meta.format,
        summary: meta.summary,
        totalEntries: filtered.length,
        truncated: Boolean(meta.truncatedEntries) || filtered.length > sliced.length,
        entries: sliced,
      };
    }

    if (meta.format === 'xlsx') {
      return {
        attachmentId: meta.attachmentId,
        name: meta.name,
        format: meta.format,
        summary: meta.summary,
        sheets: meta.sheets ?? [],
      };
    }

    return {
      attachmentId: meta.attachmentId,
      name: meta.name,
      format: meta.format,
      summary: meta.summary,
      ...(meta.totalLines !== undefined ? { totalLines: meta.totalLines } : {}),
      ...(meta.totalChars !== undefined ? { totalChars: meta.totalChars } : {}),
      ...(meta.pageCount !== undefined ? { pageCount: meta.pageCount } : {}),
      ...(meta.scannedOrUnreadable !== undefined ? { scannedOrUnreadable: meta.scannedOrUnreadable } : {}),
    };
  }

  private sliceTextLines(
    raw: string,
    offset?: number,
    limit?: number,
  ): { totalLines: number; offset: number; returnedLines: number; truncated: boolean; content: string } {
    const lines = raw === '' ? [] : raw.split('\n');
    const safeOffset = clampInt(offset, 0, 0, Math.max(0, lines.length));
    const safeLimit = clampInt(limit, DEFAULT_READ_LINES, 1, MAX_READ_LINES);
    const sliced = lines.slice(safeOffset, safeOffset + safeLimit);
    let content = sliced.join('\n');
    let charTruncated = false;
    if (content.length > MAX_READ_CHARS) {
      content = `${content.slice(0, MAX_READ_CHARS)}\n...[truncated at ${MAX_READ_CHARS} chars]`;
      charTruncated = true;
    }
    return {
      totalLines: lines.length,
      offset: safeOffset,
      returnedLines: sliced.length,
      truncated: charTruncated || safeOffset + sliced.length < lines.length,
      content,
    };
  }

  async read(input: {
    attachmentId: string;
    path?: string;
    sheet?: string;
    offset?: number;
    limit?: number;
  }): Promise<WorkbenchReadAttachmentResult> {
    const meta = await this.loadMeta(input.attachmentId);
    const dir = this.attachmentDir(meta.attachmentId);

    if (meta.format === 'zip') {
      const requestedPath = normalizeZipEntryPath(input.path?.trim() ?? '');
      if (!requestedPath) {
        throw new Error('Reading a ZIP attachment requires a valid relative "path" parameter.');
      }
      const entry = (meta.entries ?? []).find((item) => item.path === requestedPath);
      if (!entry) {
        throw new Error(`Entry "${requestedPath}" was not found in ZIP attachment ${meta.name}.`);
      }
      const filesRoot = resolve(dir, 'files');
      const targetPath = resolve(filesRoot, entry.path);
      if (targetPath !== filesRoot && !targetPath.startsWith(`${filesRoot}${sep}`)) {
        throw new Error(`ZIP entry escapes sandbox root: ${entry.path}`);
      }
      if (entry.kind === 'image') {
        const ext = extname(entry.path).toLowerCase();
        const mimeType = IMAGE_MIME_BY_EXT[ext] ?? 'image/png';
        if (entry.size > MAX_ZIP_IMAGE_BYTES) {
          return {
            kind: 'binary',
            attachmentId: meta.attachmentId,
            name: meta.name,
            path: entry.path,
            size: entry.size,
            note: `Image exceeds 4 MiB preview cap (${entry.size} bytes).`,
          };
        }
        const buf = await readFile(targetPath);
        return {
          kind: 'image',
          attachmentId: meta.attachmentId,
          path: entry.path,
          mimeType,
          data: buf.toString('base64'),
          size: buf.byteLength,
        };
      }
      if (entry.kind === 'binary') {
        return {
          kind: 'binary',
          attachmentId: meta.attachmentId,
          name: meta.name,
          path: entry.path,
          size: entry.size,
          note: 'Binary file inside ZIP cannot be read as text.',
        };
      }
      const raw = await readFile(targetPath, 'utf8');
      return {
        kind: 'text',
        attachmentId: meta.attachmentId,
        name: meta.name,
        format: meta.format,
        path: entry.path,
        ...this.sliceTextLines(raw, input.offset, input.limit),
      };
    }

    if (meta.format === 'xlsx') {
      const sheets = JSON.parse(await readFile(join(dir, 'sheets.json'), 'utf8')) as ParsedWorkbookSheet[];
      const availableSheets = sheets.map((s) => s.name);
      const selected = input.sheet?.trim()
        ? sheets.find((s) => s.name === input.sheet!.trim())
        : sheets[0];
      if (!selected) {
        throw new Error(
          `Sheet "${input.sheet}" not found in "${meta.name}". Available sheets: ${availableSheets.join(', ')}`,
        );
      }
      const safeOffset = clampInt(input.offset, 0, 0, Math.max(0, selected.totalRows));
      const safeLimit = clampInt(input.limit, DEFAULT_XLSX_ROWS, 1, MAX_XLSX_ROWS);
      const slicedRows = selected.rows.slice(safeOffset, safeOffset + safeLimit);
      const uniqueHeaders: string[] = [];
      const seenHeaders = new Map<string, number>();
      for (const h of selected.headers) {
        const count = seenHeaders.get(h) ?? 0;
        seenHeaders.set(h, count + 1);
        uniqueHeaders.push(count === 0 ? h : `${h}_${count + 1}`);
      }
      const rowObjects = slicedRows.map((row) => {
        const record: Record<string, string> = {};
        for (let idx = 0; idx < uniqueHeaders.length; idx += 1) {
          record[uniqueHeaders[idx]!] = row[idx] ?? '';
        }
        return record;
      });
      return {
        kind: 'xlsx',
        attachmentId: meta.attachmentId,
        name: meta.name,
        sheet: selected.name,
        availableSheets,
        headers: uniqueHeaders,
        totalRows: selected.totalRows,
        offset: safeOffset,
        returnedRows: rowObjects.length,
        truncated: safeOffset + rowObjects.length < selected.totalRows,
        rows: rowObjects,
      };
    }

    if (meta.format === 'binary') {
      return {
        kind: 'binary',
        attachmentId: meta.attachmentId,
        name: meta.name,
        size: meta.size,
        note: 'Binary file format is not directly readable as text.',
      };
    }

    const raw = await readFile(join(dir, 'extracted.txt'), 'utf8');
    return {
      kind: 'text',
      attachmentId: meta.attachmentId,
      name: meta.name,
      format: meta.format,
      ...this.sliceTextLines(raw, input.offset, input.limit),
    };
  }
}

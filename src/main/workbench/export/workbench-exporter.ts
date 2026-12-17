import fs from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import { buildStyledHtml } from './html-builder';
import { extractMarkdownTables, sheetsToMarkdown, type ExportSheet } from './markdown-ast';
import { buildDocxBuffer, buildPptxBuffer, buildXlsxBuffer } from './ooxml-builders';

export const WORKBENCH_EXPORT_FORMATS = [
  'xlsx',
  'csv',
  'json',
  'jsonl',
  'docx',
  'pptx',
  'pdf',
  'png',
  'html',
  'md',
  'txt',
] as const;

export type WorkbenchExportFormat = (typeof WORKBENCH_EXPORT_FORMATS)[number];

export const ALLOWED_EXPORT_EXTENSIONS = new Set<string>(
  WORKBENCH_EXPORT_FORMATS.map((fmt) => `.${fmt}`),
);

const DEFAULT_MAX_DATASET_ROWS = 5_000;
const HARD_MAX_DATASET_ROWS = 100_000;

export const ExportDatasetQuerySchema = z.object({
  datasetId: z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/),
  select: z.array(z.string().min(1).max(128)).max(100).optional(),
  filters: z.array(z.record(z.string(), z.unknown())).max(32).optional(),
  search: z
    .object({
      text: z.string().min(1).max(200),
      fields: z.array(z.string().min(1).max(128)).max(24).optional(),
    })
    .optional(),
  joins: z.array(z.record(z.string(), z.unknown())).max(3).optional(),
  group_by: z.array(z.string().min(1).max(128)).max(16).optional(),
  time_buckets: z.array(z.record(z.string(), z.unknown())).max(4).optional(),
  metrics: z.array(z.record(z.string(), z.unknown())).max(24).optional(),
  having: z.array(z.record(z.string(), z.unknown())).max(16).optional(),
  sort: z
    .array(
      z.object({
        field: z.string().min(1).max(128),
        direction: z.enum(['asc', 'desc']).optional(),
      }),
    )
    .max(6)
    .optional(),
  maxRows: z.number().int().min(1).optional(),
});

export const ExportLocalTableSchema = z.object({
  table: z.string().min(1).max(128),
  where: z.record(z.string(), z.unknown()).optional(),
  orderBy: z.string().min(1).max(128).optional(),
  desc: z.boolean().optional(),
  limit: z.number().int().min(1).optional(),
});

export const ExportSheetSpecSchema = z.object({
  name: z.string().min(1).max(64),
  columns: z.array(z.string()).optional(),
  rows: z.array(z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())])).optional(),
  datasetQuery: ExportDatasetQuerySchema.optional(),
  localTable: ExportLocalTableSchema.optional(),
});

export const WorkbenchExportInputSchema = z.object({
  appId: z.string().min(1).max(64).optional(),
  format: z.enum(WORKBENCH_EXPORT_FORMATS),
  filename: z.string().min(1).max(180),
  title: z.string().max(240).optional(),
  markdown: z.string().optional(),
  content: z.string().optional(),
  columns: z.array(z.string()).optional(),
  rows: z.array(z.union([z.array(z.unknown()), z.record(z.string(), z.unknown())])).optional(),
  datasetQuery: ExportDatasetQuerySchema.optional(),
  localTable: ExportLocalTableSchema.optional(),
  sheets: z.array(ExportSheetSpecSchema).max(20).optional(),
});

export type WorkbenchExportInput = z.infer<typeof WorkbenchExportInputSchema>;
export type ExportDatasetQuerySpec = z.infer<typeof ExportDatasetQuerySchema>;
export type ExportLocalTableSpec = z.infer<typeof ExportLocalTableSchema>;
export type ExportSheetSpec = z.infer<typeof ExportSheetSpecSchema>;

export function parseWorkbenchExportInput(raw: unknown): WorkbenchExportInput {
  const parsed = WorkbenchExportInputSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }
  const detail = parsed.error.issues
    .slice(0, 4)
    .map((iss) => `${iss.path.join('.') || 'input'}: ${iss.message}`)
    .join('；');
  throw new Error(`导出参数无效：${detail}`);
}

export type WorkbenchExportResult = {
  ok: true;
  fileName: string;
  filePath: string;
  directory: string;
  format: WorkbenchExportFormat;
  sizeBytes: number;
  rowCount?: number;
  sheetCount?: number;
  truncated?: boolean;
};

export type ExportDatasetPageResult = {
  rows: Array<Record<string, unknown>>;
  has_more?: boolean;
  next_cursor?: string | null;
  total?: number | null;
};

export type WorkbenchExportDeps = {
  outputDir: string;
  queryDataset?: (datasetId: string, query: Record<string, unknown>) => Promise<ExportDatasetPageResult>;
  queryLocalTable?: (spec: ExportLocalTableSpec) => Promise<{ rows: Array<Record<string, unknown>> }>;
  renderVisual?: (html: string, format: 'pdf' | 'png') => Promise<Buffer>;
};

export function assertSafeExportedFilePath(filePath: string, allowedDir: string): string {
  const resolvedRoot = resolve(allowedDir);
  const resolvedTarget = resolve(filePath);
  if (!resolvedTarget.startsWith(`${resolvedRoot}${sep}`)) {
    throw new Error('仅允许打开导出目录内的文件。');
  }
  const ext = extname(resolvedTarget).toLowerCase();
  if (!ALLOWED_EXPORT_EXTENSIONS.has(ext)) {
    throw new Error(`不支持打开该文件类型：${ext || '(无扩展名)'}`);
  }
  return resolvedTarget;
}

function sanitizeFilename(rawName: string, format: WorkbenchExportFormat): { stem: string; ext: string } {
  const ext = `.${format}`;
  const stripped = String(rawName ?? '')
    .replace(/[/\\:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  const withoutExt = stripped.toLowerCase().endsWith(ext)
    ? stripped.slice(0, -ext.length).trim()
    : stripped;
  const stem = withoutExt.slice(0, 120) || 'export';
  return { stem, ext };
}

function allocateUniqueFilePath(outputDir: string, rawFilename: string, format: WorkbenchExportFormat): {
  fileName: string;
  filePath: string;
} {
  const { stem, ext } = sanitizeFilename(rawFilename, format);
  let candidateName = `${stem}${ext}`;
  let candidatePath = join(outputDir, candidateName);
  let counter = 2;
  while (fs.existsSync(candidatePath) && counter < 10_000) {
    candidateName = `${stem} (${counter++})${ext}`;
    candidatePath = join(outputDir, candidateName);
  }
  return { fileName: candidateName, filePath: candidatePath };
}

function normalizeRowsToSheet(
  name: string,
  explicitColumns: readonly string[] | undefined,
  rawRows: readonly (unknown[] | Record<string, unknown>)[],
): ExportSheet {
  if (explicitColumns && explicitColumns.length > 0) {
    const columns = [...explicitColumns];
    const rows = rawRows.map((row) =>
      Array.isArray(row) ? columns.map((_, idx) => row[idx] ?? '') : columns.map((col) => row[col] ?? ''),
    );
    return { name, columns, rows };
  }

  const colSet = new Set<string>();
  for (const row of rawRows) {
    if (!Array.isArray(row) && row && typeof row === 'object') {
      for (const key of Object.keys(row)) {
        colSet.add(key);
      }
    }
  }
  if (colSet.size > 0) {
    const columns = [...colSet];
    const rows = rawRows.map((row) =>
      Array.isArray(row) ? columns.map((_, idx) => row[idx] ?? '') : columns.map((col) => row[col] ?? ''),
    );
    return { name, columns, rows };
  }

  const maxLen = rawRows.reduce((max, row) => (Array.isArray(row) ? Math.max(max, row.length) : max), 0);
  const columns = Array.from({ length: Math.max(1, maxLen) }, (_, idx) => `Column ${idx + 1}`);
  const rows = rawRows.map((row) => (Array.isArray(row) ? columns.map((_, idx) => row[idx] ?? '') : ['']));
  return { name, columns, rows };
}

async function fetchPaginatedDatasetSheet(
  name: string,
  spec: ExportDatasetQuerySpec,
  explicitColumns: readonly string[] | undefined,
  queryDataset: NonNullable<WorkbenchExportDeps['queryDataset']>,
): Promise<{ sheet: ExportSheet; truncated: boolean }> {
  const maxRows = Math.min(HARD_MAX_DATASET_ROWS, spec.maxRows ?? DEFAULT_MAX_DATASET_ROWS);
  const collected: Array<Record<string, unknown>> = [];
  let page = 1;
  let effectivePageSize = 500;
  let cursor: string | undefined;
  const seenCursors = new Set<string>();
  let truncated = false;
  let iterations = 0;

  while (collected.length < maxRows) {
    iterations += 1;
    if (iterations > 1_000) {
      truncated = true;
      break;
    }
    const remaining = maxRows - collected.length;
    const pageSize = Math.min(effectivePageSize, Math.max(1, remaining));
    const { datasetId, maxRows: _omit, ...restQuery } = spec;
    const res = await queryDataset(
      datasetId,
      cursor
        ? { ...restQuery, cursor, page_size: pageSize }
        : { ...restQuery, page, page_size: pageSize },
    );
    const batch = Array.isArray(res.rows) ? res.rows : [];
    if (batch.length === 0) break;
    collected.push(...batch.slice(0, remaining));
    if (collected.length >= maxRows && (res.has_more || batch.length > remaining)) {
      truncated = true;
      break;
    }
    if (res.has_more === false) {
      break;
    }
    if (typeof res.next_cursor === 'string' && res.next_cursor) {
      if (seenCursors.has(res.next_cursor)) {
        truncated = true;
        break;
      }
      seenCursors.add(res.next_cursor);
      cursor = res.next_cursor;
      if (batch.length < pageSize) {
        effectivePageSize = Math.min(effectivePageSize, batch.length);
      }
      continue;
    }
    if (res.has_more === undefined && batch.length < pageSize) {
      break;
    }
    if (res.has_more === true && batch.length < pageSize) {
      // Server capped the effective page size (e.g. max_page_size = 200 < 500) without returning next_cursor;
      // align subsequent page_size to batch.length so page-based offset stays contiguous without skipping rows.
      if (page === 1) {
        effectivePageSize = batch.length;
      } else {
        // Cannot safely align mid-stream without next_cursor if page 1 wasn't aligned
        truncated = true;
        break;
      }
    }
    page += 1;
  }

  return {
    sheet: normalizeRowsToSheet(name, explicitColumns ?? spec.select, collected),
    truncated,
  };
}

function sheetToRowObjects(sheet: ExportSheet): Array<Record<string, unknown>> {
  return sheet.rows.map((row) => {
    const obj: Record<string, unknown> = {};
    sheet.columns.forEach((col, idx) => {
      obj[col] = row[idx] ?? null;
    });
    return obj;
  });
}

function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function buildCsvBuffer(sheets: readonly ExportSheet[]): Buffer {
  const sheet = sheets[0] ?? { name: 'Sheet1', columns: [], rows: [] };
  const lines: string[] = [];
  if (sheet.columns.length > 0) {
    lines.push(sheet.columns.map(escapeCsvCell).join(','));
  }
  for (const row of sheet.rows) {
    lines.push(sheet.columns.map((_, idx) => escapeCsvCell(row[idx])).join(','));
  }
  // Prefix UTF-8 BOM so Microsoft Excel & WPS decode CJK headers cleanly on double-click
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8');
}

async function resolveSheets(
  input: WorkbenchExportInput,
  deps: WorkbenchExportDeps,
): Promise<{ sheets: ExportSheet[]; truncated: boolean }> {
  let truncated = false;
  if (input.sheets && input.sheets.length > 0) {
    const sheets: ExportSheet[] = [];
    for (const spec of input.sheets) {
      if (spec.datasetQuery) {
        if (!deps.queryDataset) {
          throw new Error('当前上下文不支持直接导出企业数据集。');
        }
        const fetched = await fetchPaginatedDatasetSheet(spec.name, spec.datasetQuery, spec.columns, deps.queryDataset);
        sheets.push(fetched.sheet);
        if (fetched.truncated) truncated = true;
      } else if (spec.localTable) {
        if (!deps.queryLocalTable) {
          throw new Error('当前上下文不支持直接导出本地数据表。');
        }
        const res = await deps.queryLocalTable(spec.localTable);
        sheets.push(normalizeRowsToSheet(spec.name, spec.columns, res.rows));
      } else {
        sheets.push(normalizeRowsToSheet(spec.name, spec.columns, spec.rows ?? []));
      }
    }
    return { sheets, truncated };
  }

  if (input.datasetQuery) {
    if (!deps.queryDataset) {
      throw new Error('当前上下文不支持直接导出企业数据集。');
    }
    const fetched = await fetchPaginatedDatasetSheet(
      input.title?.trim() || input.datasetQuery.datasetId,
      input.datasetQuery,
      input.columns,
      deps.queryDataset,
    );
    return { sheets: [fetched.sheet], truncated: fetched.truncated };
  }

  if (input.localTable) {
    if (!deps.queryLocalTable) {
      throw new Error('当前上下文不支持直接导出本地数据表。');
    }
    const res = await deps.queryLocalTable(input.localTable);
    return {
      sheets: [normalizeRowsToSheet(input.title?.trim() || input.localTable.table, input.columns, res.rows)],
      truncated: false,
    };
  }

  if (input.rows && input.rows.length > 0) {
    return {
      sheets: [normalizeRowsToSheet(input.title?.trim() || 'Sheet1', input.columns, input.rows)],
      truncated: false,
    };
  }

  const md = input.markdown ?? input.content ?? '';
  if (md.trim()) {
    const extracted = extractMarkdownTables(md);
    if (extracted.length > 0) {
      return { sheets: extracted, truncated: false };
    }
  }

  return { sheets: [], truncated: false };
}

/**
 * Exports Markdown documents, structured sheets, or paginated datasets directly into user-ready
 * local files (`xlsx`, `csv`, `json`, `jsonl`, `docx`, `pptx`, `pdf`, `png`, `html`, `md`, `txt`).
 */
export async function exportWorkbenchFile(
  rawInput: WorkbenchExportInput,
  deps: WorkbenchExportDeps,
): Promise<WorkbenchExportResult> {
  const input = parseWorkbenchExportInput(rawInput);
  await mkdir(deps.outputDir, { recursive: true });
  const { fileName, filePath } = allocateUniqueFilePath(deps.outputDir, input.filename, input.format);

  const { sheets, truncated } = await resolveSheets(input, deps);
  const rawMarkdown = input.markdown ?? input.content ?? '';
  const effectiveMarkdown =
    rawMarkdown.trim() || (sheets.length > 0 ? sheetsToMarkdown(sheets, input.title) : input.title?.trim() || '');

  let bytes: Buffer;
  let rowCount: number | undefined;
  let sheetCount: number | undefined;

  switch (input.format) {
    case 'xlsx': {
      bytes = await buildXlsxBuffer(sheets);
      sheetCount = Math.max(1, sheets.length);
      rowCount = sheets.reduce((sum, s) => sum + s.rows.length, 0);
      break;
    }
    case 'csv': {
      if (sheets.length === 0) {
        throw new Error('导出 CSV 需要提供 rows、datasetQuery 或包含 Markdown 表格的内容。');
      }
      bytes = buildCsvBuffer(sheets);
      sheetCount = 1;
      rowCount = sheets[0]!.rows.length;
      break;
    }
    case 'json': {
      let payload: unknown;
      if (sheets.length === 1) {
        const objs = sheetToRowObjects(sheets[0]!);
        payload = objs;
        rowCount = objs.length;
      } else if (sheets.length > 1) {
        const obj: Record<string, Array<Record<string, unknown>>> = {};
        let total = 0;
        for (const sheet of sheets) {
          const rows = sheetToRowObjects(sheet);
          obj[sheet.name] = rows;
          total += rows.length;
        }
        payload = obj;
        sheetCount = sheets.length;
        rowCount = total;
      } else if (rawMarkdown.trim().startsWith('{') || rawMarkdown.trim().startsWith('[')) {
        try {
          payload = JSON.parse(rawMarkdown);
        } catch {
          payload = { title: input.title ?? null, content: rawMarkdown };
        }
      } else {
        payload = { title: input.title ?? null, content: rawMarkdown };
      }
      bytes = Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, 'utf8');
      break;
    }
    case 'jsonl': {
      if (sheets.length > 0) {
        const objs = sheets.flatMap(sheetToRowObjects);
        rowCount = objs.length;
        bytes = Buffer.from(
          objs.length > 0 ? `${objs.map((item) => JSON.stringify(item)).join('\n')}\n` : '',
          'utf8',
        );
      } else {
        const lines = rawMarkdown
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        rowCount = lines.length;
        bytes = Buffer.from(lines.map((line) => JSON.stringify({ line })).join('\n') + (lines.length ? '\n' : ''), 'utf8');
      }
      break;
    }
    case 'docx': {
      bytes = await buildDocxBuffer(effectiveMarkdown, { title: input.title });
      break;
    }
    case 'pptx': {
      bytes = await buildPptxBuffer(effectiveMarkdown, { title: input.title });
      break;
    }
    case 'html': {
      const html = buildStyledHtml({
        markdown: rawMarkdown.trim() ? rawMarkdown : undefined,
        sheets: sheets.length > 0 ? sheets : undefined,
        title: input.title,
      });
      bytes = Buffer.from(html, 'utf8');
      break;
    }
    case 'pdf':
    case 'png': {
      if (!deps.renderVisual) {
        throw new Error(`当前运行环境不支持导出 ${input.format.toUpperCase()} 文件。`);
      }
      const html = buildStyledHtml({
        markdown: rawMarkdown.trim() ? rawMarkdown : undefined,
        sheets: sheets.length > 0 ? sheets : undefined,
        title: input.title,
      });
      bytes = await deps.renderVisual(html, input.format);
      break;
    }
    case 'md':
    case 'txt': {
      const text = effectiveMarkdown.endsWith('\n') ? effectiveMarkdown : `${effectiveMarkdown}\n`;
      bytes = Buffer.from(text, 'utf8');
      break;
    }
  }

  await writeFile(filePath, bytes);

  return {
    ok: true,
    fileName,
    filePath,
    directory: deps.outputDir,
    format: input.format,
    sizeBytes: bytes.byteLength,
    ...(rowCount !== undefined ? { rowCount } : {}),
    ...(sheetCount !== undefined ? { sheetCount } : {}),
    ...(truncated ? { truncated: true } : {}),
  };
}

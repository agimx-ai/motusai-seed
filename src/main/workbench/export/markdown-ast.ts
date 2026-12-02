export type InlineRun = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  link?: string;
};

export type MarkdownBlock =
  | { type: 'heading'; level: number; runs: InlineRun[]; text: string }
  | { type: 'paragraph'; runs: InlineRun[]; text: string }
  | { type: 'list'; ordered: boolean; items: Array<{ runs: InlineRun[]; text: string }> }
  | { type: 'blockquote'; lines: Array<{ runs: InlineRun[]; text: string }> }
  | { type: 'code'; language: string; code: string }
  | { type: 'table'; headers: string[]; rows: string[][] }
  | { type: 'hr' };

export type ExportSheet = {
  name: string;
  columns: string[];
  rows: unknown[][];
};

export type ExportSlide = {
  title: string;
  subtitle?: string;
  blocks: MarkdownBlock[];
  isCover?: boolean;
};

/** Strips illegal XML 1.0 control characters and escapes special XML entities. */
export function xmlEscape(input: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = String(input ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '');
  return cleaned
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function htmlEscape(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function plainTextFromRuns(runs: readonly InlineRun[]): string {
  return runs.map((run) => run.text).join('');
}

export function parseInlineRuns(text: string): InlineRun[] {
  const input = String(text ?? '');
  if (!input) return [];

  const runs: InlineRun[] = [];
  const tokenRe = /(`[^`\n]+`|\*\*[^*\n]+?\*\*|__[^_\n]+?__|\*[^*\n]+?\*|_[^_\n]+?_|\[[^\]]+\]\([^)\s]+(?:\s+"[^"]*")?\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(input)) !== null) {
    if (match.index > lastIndex) {
      runs.push({ text: input.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      runs.push({ text: token.slice(1, -1), code: true });
    } else if ((token.startsWith('**') && token.endsWith('**')) || (token.startsWith('__') && token.endsWith('__'))) {
      runs.push({ text: token.slice(2, -2), bold: true });
    } else if ((token.startsWith('*') && token.endsWith('*')) || (token.startsWith('_') && token.endsWith('_'))) {
      runs.push({ text: token.slice(1, -1), italic: true });
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)\s]+)/.exec(token);
      if (linkMatch) {
        runs.push({ text: linkMatch[1] ?? token, link: linkMatch[2] });
      } else {
        runs.push({ text: token });
      }
    } else {
      runs.push({ text: token });
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < input.length) {
    runs.push({ text: input.slice(lastIndex) });
  }
  return runs;
}

function splitTableCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!;
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|') && !trimmed.includes('-')) return false;
  const cells = splitTableCells(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s+/g, '')));
}

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = String(markdown ?? '').replace(/\r\n/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^(```+|~~~+)\s*([a-zA-Z0-9_+-]*)/.exec(trimmed);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1]![0]!;
      const fenceLen = fenceMatch[1]!.length;
      const language = fenceMatch[2] ?? '';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length) {
        const inner = lines[i]!;
        const closeMatch = new RegExp(`^\\s*${fenceChar === '`' ? '`' : '~'}{${fenceLen},}\\s*$`).test(inner);
        if (closeMatch) {
          i += 1;
          break;
        }
        codeLines.push(inner);
        i += 1;
      }
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      continue;
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const rawText = headingMatch[2]!;
      const runs = parseInlineRuns(rawText);
      blocks.push({ type: 'heading', level, runs, text: plainTextFromRuns(runs) });
      i += 1;
      continue;
    }

    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!)) {
      const headers = splitTableCells(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i]!.trim();
        if (!rowLine || !rowLine.includes('|')) break;
        const cells = splitTableCells(rowLine);
        const normalized = Array.from({ length: headers.length }, (_, idx) => cells[idx] ?? '');
        rows.push(normalized);
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: Array<{ runs: InlineRun[]; text: string }> = [];
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        const content = lines[i]!.trim().replace(/^>\s?/, '');
        const runs = parseInlineRuns(content);
        quoteLines.push({ runs, text: plainTextFromRuns(runs) });
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    // Ordered or Unordered list
    const bulletMatch = /^\s*[-*+]\s+(.+)$/.exec(line);
    const orderedMatch = /^\s*\d+[.)]\s+(.+)$/.exec(line);
    if (bulletMatch || orderedMatch) {
      const ordered = Boolean(orderedMatch);
      const itemRe = ordered ? /^\s*\d+[.)]\s+(.+)$/ : /^\s*[-*+]\s+(.+)$/;
      const items: Array<{ runs: InlineRun[]; text: string }> = [];
      while (i < lines.length) {
        const m = itemRe.exec(lines[i]!);
        if (!m) break;
        const runs = parseInlineRuns(m[1]!.trim());
        items.push({ runs, text: plainTextFromRuns(runs) });
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Paragraph (accumulate contiguous plain lines)
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length) {
      const next = lines[i]!;
      const nextTrimmed = next.trim();
      if (
        !nextTrimmed ||
        /^(```+|~~~+)/.test(nextTrimmed) ||
        /^(#{1,6})\s+/.test(nextTrimmed) ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(nextTrimmed) ||
        nextTrimmed.startsWith('>') ||
        /^\s*[-*+]\s+/.test(next) ||
        /^\s*\d+[.)]\s+/.test(next) ||
        (nextTrimmed.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!))
      ) {
        break;
      }
      paraLines.push(nextTrimmed);
      i += 1;
    }
    const joined = paraLines.join(' ');
    const runs = parseInlineRuns(joined);
    blocks.push({ type: 'paragraph', runs, text: plainTextFromRuns(runs) });
  }

  return blocks;
}

export function extractMarkdownTables(markdown: string): ExportSheet[] {
  const blocks = parseMarkdownBlocks(markdown);
  const sheets: ExportSheet[] = [];
  let lastHeading = '';
  let index = 1;

  for (const block of blocks) {
    if (block.type === 'heading') {
      lastHeading = block.text.trim();
      continue;
    }
    if (block.type === 'table') {
      sheets.push({
        name: lastHeading || `Sheet${index}`,
        columns: block.headers,
        rows: block.rows,
      });
      index += 1;
      lastHeading = '';
    }
  }
  return sheets;
}

export function splitMarkdownSlides(markdown: string, fallbackTitle?: string): ExportSlide[] {
  const blocks = parseMarkdownBlocks(markdown);
  if (blocks.length === 0) {
    return [{ title: fallbackTitle || 'Presentation', blocks: [], isCover: true }];
  }

  const hasHr = blocks.some((b) => b.type === 'hr');
  const rawChunks: MarkdownBlock[][] = [];
  let current: MarkdownBlock[] = [];

  for (const block of blocks) {
    if (hasHr) {
      if (block.type === 'hr') {
        if (current.length > 0) rawChunks.push(current);
        current = [];
        continue;
      }
      current.push(block);
    } else if ((block.type === 'heading' && block.level <= 2) && current.length > 0) {
      rawChunks.push(current);
      current = [block];
    } else {
      current.push(block);
    }
  }
  if (current.length > 0) rawChunks.push(current);

  return rawChunks.map((chunk, idx) => {
    const first = chunk[0];
    let title = idx === 0 && fallbackTitle ? fallbackTitle : `Slide ${idx + 1}`;
    let rest = chunk;
    if (first && first.type === 'heading') {
      title = first.text;
      rest = chunk.slice(1);
    }
    const isCover = idx === 0 && (rest.length === 0 || (rest.length === 1 && rest[0]!.type === 'paragraph'));
    const subtitle = isCover && rest[0]?.type === 'paragraph' ? rest[0].text : undefined;
    return {
      title,
      ...(subtitle ? { subtitle } : {}),
      blocks: isCover ? [] : rest,
      ...(isCover ? { isCover: true } : {}),
    };
  });
}

function escapeMdTableCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function sheetsToMarkdown(sheets: readonly ExportSheet[], title?: string): string {
  const sections: string[] = [];
  if (title?.trim()) {
    sections.push(`# ${title.trim()}`);
  }
  for (const sheet of sheets) {
    if (sheets.length > 1 || sheet.name !== 'Sheet1') {
      sections.push(`## ${sheet.name}`);
    }
    const cols = sheet.columns.length > 0 ? sheet.columns : ['Value'];
    const headerRow = `| ${cols.map(escapeMdTableCell).join(' | ')} |`;
    const sepRow = `| ${cols.map(() => '---').join(' | ')} |`;
    const bodyRows = sheet.rows.map((row) => `| ${cols.map((_, idx) => escapeMdTableCell(row[idx])).join(' | ')} |`);
    sections.push([headerRow, sepRow, ...bodyRows].join('\n'));
  }
  return sections.join('\n\n');
}

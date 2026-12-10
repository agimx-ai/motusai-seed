export type WorkbenchFileSliceResult = {
  totalLines: number;
  totalChars: number;
  startLine: number;
  endLine: number;
  hasMore: boolean;
  nextStartLine: number | null;
  lines: string[];
};

const DEFAULT_MAX_LINES = 800;
const HARD_MAX_LINES = 800;
const DEFAULT_MAX_BYTES = 48_000;

/**
 * Counts lines and character length after normalizing CRLF line endings.
 */
export function countTextFileStats(content: string): { lines: number; chars: number } {
  const normalized = content.replace(/\r\n/g, '\n');
  if (!normalized) {
    return { lines: 0, chars: 0 };
  }
  return {
    lines: normalized.split('\n').length,
    chars: normalized.length,
  };
}

/**
 * Slices a UTF-8 file by 1-based inclusive line numbers and a byte ceiling on whole-line boundaries,
 * returning explicit pagination metadata so callers can read arbitrarily large files without silent truncation.
 */
export function sliceFileLines(
  rawContent: string,
  options?: {
    startLine?: number;
    endLine?: number;
    maxLines?: number;
    maxBytes?: number;
  },
): WorkbenchFileSliceResult {
  const normalized = rawContent.replace(/\r\n/g, '\n');
  if (!normalized) {
    const startLine = Math.max(1, Math.floor(options?.startLine ?? 1));
    return {
      totalLines: 0,
      totalChars: 0,
      startLine,
      endLine: startLine - 1,
      hasMore: false,
      nextStartLine: null,
      lines: [],
    };
  }

  const allLines = normalized.split('\n');
  const totalLines = allLines.length;
  const totalChars = normalized.length;

  const rawMaxLines = options?.maxLines ?? DEFAULT_MAX_LINES;
  const maxLines = Math.min(HARD_MAX_LINES, Math.max(1, Math.floor(rawMaxLines)));
  const maxBytes = Math.max(1, Math.floor(options?.maxBytes ?? DEFAULT_MAX_BYTES));

  const startLine = Math.max(1, Math.floor(options?.startLine ?? 1));
  if (startLine > totalLines) {
    return {
      totalLines,
      totalChars,
      startLine,
      endLine: startLine - 1,
      hasMore: false,
      nextStartLine: null,
      lines: [],
    };
  }

  const maxAllowedEnd = Math.min(totalLines, startLine + maxLines - 1);
  const requestedEnd =
    options?.endLine !== undefined
      ? Math.min(maxAllowedEnd, Math.max(startLine, Math.floor(options.endLine)))
      : maxAllowedEnd;

  const collected: string[] = [];
  let bytesUsed = 0;
  for (let idx = startLine - 1; idx < requestedEnd; idx += 1) {
    const line = allLines[idx] ?? '';
    const lineBytes = Buffer.byteLength(line, 'utf8') + (collected.length > 0 ? 1 : 0);
    if (collected.length > 0 && bytesUsed + lineBytes > maxBytes) {
      break;
    }
    collected.push(line);
    bytesUsed += lineBytes;
  }

  const actualEndLine = startLine + collected.length - 1;
  const hasMore = actualEndLine < totalLines;
  return {
    totalLines,
    totalChars,
    startLine,
    endLine: actualEndLine,
    hasMore,
    nextStartLine: hasMore ? actualEndLine + 1 : null,
    lines: collected,
  };
}

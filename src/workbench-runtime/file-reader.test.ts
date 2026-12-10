import { describe, expect, it } from 'vitest';
import { countTextFileStats, sliceFileLines } from './file-reader.mjs';

describe('workbench file-reader', () => {
  it('reconstructs a multi-thousand-line file verbatim via line pagination without truncation', () => {
    const originalLines = Array.from({ length: 1850 }, (_, i) => `const row_${i + 1} = "line_${i + 1}_payload";`);
    const content = originalLines.join('\n');

    const stats = countTextFileStats(content);
    expect(stats).toEqual({ lines: 1850, chars: content.length });

    const collected: string[] = [];
    let nextStart: number | null = 1;
    let calls = 0;
    while (nextStart !== null) {
      calls += 1;
      const slice = sliceFileLines(content, { startLine: nextStart, maxLines: 800, maxBytes: 48_000 });
      collected.push(...slice.lines);
      nextStart = slice.nextStartLine;
      if (slice.hasMore) {
        expect(slice.nextStartLine).toBe(slice.endLine + 1);
      } else {
        expect(slice.nextStartLine).toBeNull();
        expect(slice.endLine).toBe(1850);
      }
    }

    expect(calls).toBe(3);
    expect(collected.join('\n')).toBe(content);
  });

  it('splits on whole-line boundaries when byte budget is reached and advances even on oversized single lines', () => {
    const bigLine = 'x'.repeat(30_000);
    const smallLine = 'const tail = true;';
    const twoLines = `${bigLine}\n${smallLine}`;

    const first = sliceFileLines(twoLines, { startLine: 1, maxBytes: 1000 });
    expect(first.lines).toEqual([bigLine]);
    expect(first.startLine).toBe(1);
    expect(first.endLine).toBe(1);
    expect(first.hasMore).toBe(true);
    expect(first.nextStartLine).toBe(2);

    const second = sliceFileLines(twoLines, { startLine: first.nextStartLine!, maxBytes: 1000 });
    expect(second.lines).toEqual([smallLine]);
    expect(second.hasMore).toBe(false);
    expect(second.nextStartLine).toBeNull();

    const multi = ['alpha-1234', 'beta-1234', 'gamma-1234'].join('\n');
    const bounded = sliceFileLines(multi, { startLine: 1, maxBytes: 20 });
    expect(bounded.lines).toEqual(['alpha-1234', 'beta-1234']);
    expect(bounded.endLine).toBe(2);
    expect(bounded.hasMore).toBe(true);
    expect(bounded.nextStartLine).toBe(3);
  });

  it('handles CRLF normalization, empty files, and out-of-range startLine cleanly', () => {
    const empty = sliceFileLines('');
    expect(empty).toEqual({
      totalLines: 0,
      totalChars: 0,
      startLine: 1,
      endLine: 0,
      hasMore: false,
      nextStartLine: null,
      lines: [],
    });

    const crlf = 'line1\r\nline2\r\nline3';
    const slice = sliceFileLines(crlf, { startLine: 2, endLine: 3 });
    expect(slice.lines).toEqual(['line2', 'line3']);
    expect(slice.totalLines).toBe(3);
    expect(slice.hasMore).toBe(false);

    const pastEnd = sliceFileLines(crlf, { startLine: 10 });
    expect(pastEnd).toEqual({
      totalLines: 3,
      totalChars: 'line1\nline2\nline3'.length,
      startLine: 10,
      endLine: 9,
      hasMore: false,
      nextStartLine: null,
      lines: [],
    });
  });
});

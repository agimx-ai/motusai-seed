import { describe, expect, it } from 'vitest';
import { formatCommitTimestamp } from './WorkbenchHistoryPopover';

describe('formatCommitTimestamp', () => {
  const fixedNow = new Date('2026-11-29T14:30:00+08:00');

  it('normalizes millisecond timestamps without inflating to year 58879', () => {
    const msTimestamp = new Date('2026-04-06T19:16:40+08:00').getTime();
    const formatted = formatCommitTimestamp(msTimestamp, 'zh-CN', fixedNow);

    expect(formatted).not.toContain('58879');
    expect(formatted).toContain('04/06');
    expect(formatted).toContain('19:16');
  });

  it('formats Unix second timestamps consistently with milliseconds', () => {
    const secTimestamp = Math.floor(new Date('2026-04-06T19:16:40+08:00').getTime() / 1000);
    const msTimestamp = secTimestamp * 1000;

    expect(formatCommitTimestamp(secTimestamp, 'zh-CN', fixedNow)).toBe(
      formatCommitTimestamp(msTimestamp, 'zh-CN', fixedNow),
    );
  });

  it('includes the year for commits from a different year and respects en-US locale', () => {
    const priorYearMs = new Date('2025-12-15T08:05:00').getTime();
    const formattedEn = formatCommitTimestamp(priorYearMs, 'en-US', fixedNow);

    expect(formattedEn).toContain('2025');
    expect(formattedEn).toContain('12/15/2025');
  });

  it('returns placeholder dash for invalid, zero, or negative timestamps', () => {
    expect(formatCommitTimestamp(0, 'zh-CN', fixedNow)).toBe('—');
    expect(formatCommitTimestamp(-100, 'en-US', fixedNow)).toBe('—');
    expect(formatCommitTimestamp(Number.NaN, 'zh-CN', fixedNow)).toBe('—');
    expect(formatCommitTimestamp(Number.POSITIVE_INFINITY, 'zh-CN', fixedNow)).toBe('—');
  });
});

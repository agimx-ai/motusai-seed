import { describe, expect, it } from 'vitest';
import {
  buildWaveformColorRuns,
  findSpeakerAtTime,
  getSpeakerBadgeClass,
  getSpeakerColorSlot,
  getSpeakerColorSpec,
  getSpeakerTooltipDotColor,
  getSpeakerWaveformColor,
  MEETING_SPEAKER_PALETTE,
  MEETING_WAVEFORM_NEUTRAL,
  normalizeSpeakerIntervals,
  resolveWaveformBarSpeakers,
} from './meeting-speaker-palette';

describe('meeting-speaker-palette', () => {
  it('maps 1-based speaker indices cyclically across the 5-color palette and guards invalid indices', () => {
    expect(getSpeakerColorSlot(1)).toBe(0);
    expect(getSpeakerColorSlot(2)).toBe(1);
    expect(getSpeakerColorSlot(5)).toBe(4);
    expect(getSpeakerColorSlot(6)).toBe(0);
    expect(getSpeakerColorSlot(0)).toBe(0);
    expect(getSpeakerColorSlot(-3)).toBe(0);
    expect(getSpeakerColorSlot(Number.NaN)).toBe(0);

    expect(getSpeakerBadgeClass(1)).toContain('text-blue-600');
    expect(getSpeakerBadgeClass(2)).toContain('text-teal-600');
    expect(getSpeakerBadgeClass(3)).toContain('text-violet-600');
    expect(getSpeakerBadgeClass(4)).toContain('text-amber-600');
    expect(getSpeakerBadgeClass(5)).toContain('text-rose-600');
  });

  it('uses opaque hex colors for all unplayed/played speaker bars and flips tooltip dot contrast by theme', () => {
    const hexRe = /^#[0-9A-F]{6}$/i;
    for (let i = 1; i <= MEETING_SPEAKER_PALETTE.length; i += 1) {
      const spec = getSpeakerColorSpec(i);
      expect(spec.waveLight).toMatch(hexRe);
      expect(spec.progressLight).toMatch(hexRe);
      expect(spec.waveDark).toMatch(hexRe);
      expect(spec.progressDark).toMatch(hexRe);
      expect(getSpeakerWaveformColor(i, false, false)).toBe(spec.waveLight);
      expect(getSpeakerWaveformColor(i, false, true)).toBe(spec.progressLight);
      expect(getSpeakerWaveformColor(i, true, false)).toBe(spec.waveDark);
      expect(getSpeakerWaveformColor(i, true, true)).toBe(spec.progressDark);
      // Light theme has dark bg-foreground tooltip -> bright dot; dark theme has light bg-foreground -> deep dot.
      expect(getSpeakerTooltipDotColor(i, false)).toBe(spec.tooltipDotOnDark);
      expect(getSpeakerTooltipDotColor(i, true)).toBe(spec.tooltipDotOnLight);
    }

    expect(getSpeakerWaveformColor(null, false, false)).toBe(MEETING_WAVEFORM_NEUTRAL.silenceLight.wave);
    expect(getSpeakerWaveformColor(null, false, true)).toBe(MEETING_WAVEFORM_NEUTRAL.silenceLight.progress);
    expect(getSpeakerWaveformColor(null, true, false)).toBe(MEETING_WAVEFORM_NEUTRAL.silenceDark.wave);
    expect(getSpeakerWaveformColor(null, true, true)).toBe(MEETING_WAVEFORM_NEUTRAL.silenceDark.progress);
  });

  it('normalizes unsorted segments, clamps to totalMs, and caps zero-length end_ms before next speaker', () => {
    const intervals = normalizeSpeakerIntervals(
      [
        { speaker_index: 2, speaker_name: 'Yeuolir', start_ms: 5000, end_ms: 12000 },
        { speaker_index: 1, speaker_name: '说话人 1', start_ms: 4600, end_ms: 4600 },
        { speaker_index: 3, speaker_name: 'Alice', start_ms: 15000, end_ms: 16000 },
      ],
      10000,
    );

    expect(intervals).toEqual([
      { speakerIndex: 1, speakerName: '说话人 1', startMs: 4600, endMs: 5000 },
      { speakerIndex: 2, speakerName: 'Yeuolir', startMs: 5000, endMs: 10000 },
    ]);
  });

  it('resolves per-bar dominant speaker with silence gaps, handoffs, and nested overlaps', () => {
    // 10 bars across 40px (barWidth=2, barGap=2 => step=4px), 10_000ms total => 1000ms per bar.
    const intervals = normalizeSpeakerIntervals(
      [
        // Bar 0-1: Speaker 1 (0..2200ms); bar 2 split: 200ms S1 vs 800ms S2 -> S2 wins!
        { speaker_index: 1, speaker_name: 'S1', start_ms: 0, end_ms: 2200 },
        { speaker_index: 2, speaker_name: 'S2', start_ms: 2200, end_ms: 4000 },
        // Bar 4-5: silence (4000..6000ms) -> null
        // Bar 6-9: nested overlap — S3 talks 6000..10000, S1 briefly interjects 7000..7300 -> S3 still wins bar 7 (1000ms > 300ms)
        { speaker_index: 3, speaker_name: 'S3', start_ms: 6000, end_ms: 10000 },
        { speaker_index: 1, speaker_name: 'S1', start_ms: 7000, end_ms: 7300 },
      ],
      10000,
    );

    const barSpeakers = resolveWaveformBarSpeakers(intervals, 10000, 40, 2, 2);
    expect(barSpeakers).toEqual([1, 1, 2, 2, null, null, 3, 3, 3, 3]);
  });

  it('places gradient run boundaries strictly at bar-gap midpoints so no bar is split across two colors', () => {
    const barWidthPx = 4; // 2px @ 2x DPR
    const barGapPx = 4; // 2px @ 2x DPR
    const barStepPx = barWidthPx + barGapPx; // 8px
    const barSpeakers = [1, 1, 2, null, 3, 3];
    const canvasWidthPx = barSpeakers.length * barStepPx; // 48px

    const runs = buildWaveformColorRuns(barSpeakers, canvasWidthPx, barWidthPx, barGapPx);
    expect(runs).toHaveLength(4);
    expect(runs[0]).toEqual({ speakerIndex: 1, startRatio: 0, endRatio: 14 / 48 });
    expect(runs[1]).toEqual({ speakerIndex: 2, startRatio: 14 / 48, endRatio: 22 / 48 });
    expect(runs[2]).toEqual({ speakerIndex: null, startRatio: 22 / 48, endRatio: 30 / 48 });
    expect(runs[3]).toEqual({ speakerIndex: 3, startRatio: 30 / 48, endRatio: 1 });

    // Verify every single bar [k*step, k*step + barWidth] lies strictly inside its matching run.
    for (let k = 0; k < barSpeakers.length; k += 1) {
      const barStartRatio = (k * barStepPx) / canvasWidthPx;
      const barEndRatio = (k * barStepPx + barWidthPx) / canvasWidthPx;
      const matchingRun = runs.find((r) => barStartRatio >= r.startRatio && barEndRatio <= r.endRatio);
      expect(matchingRun?.speakerIndex).toBe(barSpeakers[k]);
    }
  });

  it('finds active speaker at hover timestamp and returns null during silence', () => {
    const intervals = normalizeSpeakerIntervals(
      [
        { speaker_index: 1, speaker_name: '说话人 1', start_ms: 1000, end_ms: 4000 },
        { speaker_index: 2, speaker_name: 'Yeuolir', start_ms: 3500, end_ms: 6000 },
        { speaker_index: 1, speaker_name: '说话人 1', start_ms: 8000, end_ms: 9500 },
      ],
      10000,
    );

    expect(findSpeakerAtTime(intervals, 500)).toBeNull();
    expect(findSpeakerAtTime(intervals, 2000)).toEqual({ speakerIndex: 1, speakerName: '说话人 1' });
    // During overlap [3500, 4000], prefers the speaker who most recently started speaking.
    expect(findSpeakerAtTime(intervals, 3800)).toEqual({ speakerIndex: 2, speakerName: 'Yeuolir' });
    expect(findSpeakerAtTime(intervals, 7000)).toBeNull();
    expect(findSpeakerAtTime(intervals, 8500)).toEqual({ speakerIndex: 1, speakerName: '说话人 1' });
  });
});

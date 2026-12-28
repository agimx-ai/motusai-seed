export type MeetingSpeakerColorSpec = {
  /** Badge Tailwind utility classes matching the transcript speaker pills. */
  badgeClass: string;
  /** Opaque unplayed waveform bar color on light floating glass (alpha = 1 for WaveSurfer source-in). */
  waveLight: string;
  /** Opaque played waveform bar color on light floating glass. */
  progressLight: string;
  /** Opaque unplayed waveform bar color on dark floating glass (alpha = 1 for WaveSurfer source-in). */
  waveDark: string;
  /** Opaque played waveform bar color on dark floating glass. */
  progressDark: string;
  /** Speaker dot color inside the dark tooltip pill (light theme). */
  tooltipDotOnDark: string;
  /** Speaker dot color inside the light tooltip pill (dark theme). */
  tooltipDotOnLight: string;
};

export const MEETING_SPEAKER_PALETTE: readonly MeetingSpeakerColorSpec[] = [
  {
    badgeClass: 'bg-blue-500/15 text-blue-600 dark:bg-blue-400/20 dark:text-blue-300',
    waveLight: '#93C5FD',
    progressLight: '#2563EB',
    waveDark: '#3A577D',
    progressDark: '#60A5FA',
    tooltipDotOnDark: '#60A5FA',
    tooltipDotOnLight: '#2563EB',
  },
  {
    badgeClass: 'bg-teal-500/15 text-teal-600 dark:bg-teal-400/20 dark:text-teal-300',
    waveLight: '#7DDCD0',
    progressLight: '#0D9488',
    waveDark: '#256965',
    progressDark: '#2DD4BF',
    tooltipDotOnDark: '#2DD4BF',
    tooltipDotOnLight: '#0D9488',
  },
  {
    badgeClass: 'bg-violet-500/15 text-violet-600 dark:bg-violet-400/20 dark:text-violet-300',
    waveLight: '#C4B5FD',
    progressLight: '#7C3AED',
    waveDark: '#564C7D',
    progressDark: '#A78BFA',
    tooltipDotOnDark: '#A78BFA',
    tooltipDotOnLight: '#7C3AED',
  },
  {
    badgeClass: 'bg-amber-500/15 text-amber-600 dark:bg-amber-400/20 dark:text-amber-300',
    waveLight: '#FBD87F',
    progressLight: '#D97706',
    waveDark: '#786127',
    progressDark: '#FBBF24',
    tooltipDotOnDark: '#FBBF24',
    tooltipDotOnLight: '#D97706',
  },
  {
    badgeClass: 'bg-rose-500/15 text-rose-600 dark:bg-rose-400/20 dark:text-rose-300',
    waveLight: '#FDB4BF',
    progressLight: '#E11D48',
    waveDark: '#78424D',
    progressDark: '#FB7185',
    tooltipDotOnDark: '#FB7185',
    tooltipDotOnLight: '#E11D48',
  },
] as const;

export const MEETING_WAVEFORM_NEUTRAL = {
  /** Fallback monochrome colors when there are no speaker segments at all. */
  monochromeLight: {
    wave: 'rgba(24, 24, 27, 0.20)',
    progress: '#18181B',
  },
  monochromeDark: {
    wave: 'rgba(255, 255, 255, 0.22)',
    progress: '#F4F4F5',
  },
  /** Opaque silence colors inside a speaker-colored waveform (alpha = 1 for WaveSurfer source-in). */
  silenceLight: {
    wave: '#D4D4D8',
    progress: '#52525B',
  },
  silenceDark: {
    wave: '#52525B',
    progress: '#A1A1AA',
  },
} as const;

export function getSpeakerColorSlot(speakerIndex: number): number {
  const normalized = Number.isFinite(speakerIndex) ? Math.max(1, Math.trunc(speakerIndex)) : 1;
  return (normalized - 1) % MEETING_SPEAKER_PALETTE.length;
}

export function getSpeakerColorSpec(speakerIndex: number): MeetingSpeakerColorSpec {
  return MEETING_SPEAKER_PALETTE[getSpeakerColorSlot(speakerIndex)]!;
}

export function getSpeakerBadgeClass(speakerIndex: number): string {
  return getSpeakerColorSpec(speakerIndex).badgeClass;
}

export function getSpeakerWaveformColor(
  speakerIndex: number | null,
  dark: boolean,
  played: boolean,
): string {
  if (speakerIndex === null) {
    if (dark) {
      return played ? MEETING_WAVEFORM_NEUTRAL.silenceDark.progress : MEETING_WAVEFORM_NEUTRAL.silenceDark.wave;
    }
    return played ? MEETING_WAVEFORM_NEUTRAL.silenceLight.progress : MEETING_WAVEFORM_NEUTRAL.silenceLight.wave;
  }
  const spec = getSpeakerColorSpec(speakerIndex);
  if (dark) {
    return played ? spec.progressDark : spec.waveDark;
  }
  return played ? spec.progressLight : spec.waveLight;
}

export function getSpeakerTooltipDotColor(speakerIndex: number, dark: boolean): string {
  const spec = getSpeakerColorSpec(speakerIndex);
  // Tooltip background uses `bg-foreground`: dark pill in light mode, light pill in dark mode.
  return dark ? spec.tooltipDotOnLight : spec.tooltipDotOnDark;
}

export type MeetingWaveformSegmentInput = {
  speaker_index: number;
  speaker_name: string;
  start_ms: number;
  end_ms: number;
};

export type NormalizedSpeakerInterval = {
  speakerIndex: number;
  speakerName: string;
  startMs: number;
  endMs: number;
};

export type WaveformColorRun = {
  speakerIndex: number | null;
  startRatio: number;
  endRatio: number;
};

const FALLBACK_SEGMENT_DURATION_MS = 1000;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Normalizes transcript segments into sorted, bounded [startMs, endMs] intervals within [0, totalMs].
 * Handles missing/zero-length end_ms safely without spilling into the next speaker's segment.
 */
export function normalizeSpeakerIntervals(
  segments: readonly MeetingWaveformSegmentInput[] | undefined,
  totalMs: number,
): NormalizedSpeakerInterval[] {
  if (!segments || segments.length === 0 || !Number.isFinite(totalMs) || totalMs <= 0) {
    return [];
  }

  const valid = segments
    .filter((seg) => Number.isFinite(seg.start_ms) && seg.start_ms < totalMs)
    .map((seg, order) => ({ seg, order }))
    .sort((a, b) => a.seg.start_ms - b.seg.start_ms || a.order - b.order);

  const intervals: NormalizedSpeakerInterval[] = [];
  for (let i = 0; i < valid.length; i += 1) {
    const { seg } = valid[i]!;
    const startMs = Math.max(0, Math.min(totalMs, seg.start_ms));
    let endMs: number;
    if (Number.isFinite(seg.end_ms) && seg.end_ms > startMs) {
      endMs = Math.min(totalMs, seg.end_ms);
    } else {
      const nextStart = valid[i + 1]?.seg.start_ms;
      const fallbackCap =
        nextStart !== undefined && Number.isFinite(nextStart) && nextStart > startMs
          ? Math.min(nextStart, startMs + FALLBACK_SEGMENT_DURATION_MS)
          : startMs + FALLBACK_SEGMENT_DURATION_MS;
      endMs = Math.min(totalMs, fallbackCap);
    }

    if (endMs <= startMs) continue;

    intervals.push({
      speakerIndex: Number.isFinite(seg.speaker_index) ? Math.max(1, Math.trunc(seg.speaker_index)) : 1,
      speakerName: seg.speaker_name,
      startMs,
      endMs,
    });
  }

  return intervals;
}

/**
 * Resolves the dominant speaker for each rendered waveform bar based on speaking overlap duration.
 * Returns `null` for bars with no overlapping speech (silence/gaps).
 */
export function resolveWaveformBarSpeakers(
  intervals: readonly NormalizedSpeakerInterval[],
  totalMs: number,
  canvasWidthPx: number,
  barWidthPx: number,
  barGapPx: number,
): Array<number | null> {
  if (!Number.isFinite(canvasWidthPx) || canvasWidthPx <= 0 || !Number.isFinite(totalMs) || totalMs <= 0) {
    return [];
  }

  const barStepPx = Math.max(1, barWidthPx + barGapPx);
  const barCount = Math.max(1, Math.ceil(canvasWidthPx / barStepPx));
  const result: Array<number | null> = new Array(barCount).fill(null);

  if (intervals.length === 0) {
    return result;
  }

  let firstActiveIdx = 0;
  const overlapBySpeaker = new Map<number, number>();

  for (let barIndex = 0; barIndex < barCount; barIndex += 1) {
    const slotStartPx = barIndex * barStepPx;
    const slotEndPx = Math.min(canvasWidthPx, slotStartPx + barStepPx);
    const barStartMs = (slotStartPx / canvasWidthPx) * totalMs;
    const barEndMs = (slotEndPx / canvasWidthPx) * totalMs;

    while (firstActiveIdx < intervals.length && intervals[firstActiveIdx]!.endMs <= barStartMs) {
      firstActiveIdx += 1;
    }

    overlapBySpeaker.clear();
    let bestSpeaker: number | null = null;
    let bestOverlap = 0;

    for (let i = firstActiveIdx; i < intervals.length; i += 1) {
      const interval = intervals[i]!;
      if (interval.startMs >= barEndMs) break;
      if (interval.endMs <= barStartMs) continue;

      const overlap = Math.min(interval.endMs, barEndMs) - Math.max(interval.startMs, barStartMs);
      if (overlap <= 0) continue;

      const nextOverlap = (overlapBySpeaker.get(interval.speakerIndex) ?? 0) + overlap;
      overlapBySpeaker.set(interval.speakerIndex, nextOverlap);
      if (nextOverlap > bestOverlap) {
        bestOverlap = nextOverlap;
        bestSpeaker = interval.speakerIndex;
      }
    }

    result[barIndex] = bestSpeaker;
  }

  return result;
}

/**
 * Merges consecutive bars with the same speaker into horizontal gradient runs whose boundaries
 * land cleanly at the midpoint of the gap between adjacent bars (zero split-color bars).
 */
export function buildWaveformColorRuns(
  barSpeakers: readonly (number | null)[],
  canvasWidthPx: number,
  barWidthPx: number,
  barGapPx: number,
): WaveformColorRun[] {
  if (barSpeakers.length === 0 || !Number.isFinite(canvasWidthPx) || canvasWidthPx <= 0) {
    return [];
  }

  const barStepPx = Math.max(1, barWidthPx + barGapPx);
  const runs: WaveformColorRun[] = [];
  let runStartBar = 0;
  let currentSpeaker = barSpeakers[0] ?? null;

  const pushRun = (startBar: number, endBar: number, speakerIndex: number | null) => {
    const startPx = startBar === 0 ? 0 : startBar * barStepPx - barGapPx / 2;
    const endPx = endBar >= barSpeakers.length ? canvasWidthPx : endBar * barStepPx - barGapPx / 2;
    const startRatio = clamp01(startPx / canvasWidthPx);
    const endRatio = Math.max(startRatio, clamp01(endPx / canvasWidthPx));
    runs.push({ speakerIndex, startRatio, endRatio });
  };

  for (let i = 1; i < barSpeakers.length; i += 1) {
    const speaker = barSpeakers[i] ?? null;
    if (speaker !== currentSpeaker) {
      pushRun(runStartBar, i, currentSpeaker);
      runStartBar = i;
      currentSpeaker = speaker;
    }
  }
  pushRun(runStartBar, barSpeakers.length, currentSpeaker);

  return runs;
}

/**
 * Finds the active speaker at a specific playback/hover timestamp, or null during silence.
 * If segments overlap at `timeMs`, returns the speaker who most recently took the floor.
 */
export function findSpeakerAtTime(
  intervals: readonly NormalizedSpeakerInterval[],
  timeMs: number,
): { speakerIndex: number; speakerName: string } | null {
  if (intervals.length === 0 || !Number.isFinite(timeMs) || timeMs < 0) {
    return null;
  }

  let match: NormalizedSpeakerInterval | null = null;
  for (let i = 0; i < intervals.length; i += 1) {
    const interval = intervals[i]!;
    if (interval.startMs > timeMs) break;
    if (timeMs >= interval.startMs && timeMs <= interval.endMs) {
      match = interval;
    }
  }

  return match ? { speakerIndex: match.speakerIndex, speakerName: match.speakerName } : null;
}

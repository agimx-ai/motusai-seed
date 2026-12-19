import type {
  MeetingDetail,
  MeetingExportPayload,
  MeetingExportRecord,
  MeetingSegment,
} from '../../shared/meeting';

const SUMMARY_START = '<!-- seed:summary:start -->';
const SUMMARY_END = '<!-- seed:summary:end -->';
const TRANSCRIPT_START = '<!-- seed:transcript:start -->';
const TRANSCRIPT_END = '<!-- seed:transcript:end -->';

function sanitizeFileName(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 72);
  return cleaned || '未命名面聊';
}

function formatDatePrefix(iso: string): string {
  const date = new Date(iso);
  const valid = Number.isNaN(date.getTime()) ? new Date() : date;
  const yyyy = valid.getFullYear();
  const mm = String(valid.getMonth() + 1).padStart(2, '0');
  const dd = String(valid.getDate()).padStart(2, '0');
  const hh = String(valid.getHours()).padStart(2, '0');
  const min = String(valid.getMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}-${min}`;
}

export function formatTimestampMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function renderSummaryInner(detail: MeetingDetail): string {
  const summary = detail.meeting.summary;
  if (!summary) {
    return '## 纪要总结\n\n_暂无总结，可在 Seed 客户端点击「生成总结」更新本区块。_';
  }
  const lines: string[] = ['## 纪要总结', ''];
  if (summary.overview.trim()) {
    lines.push(summary.overview.trim(), '');
  }
  for (const topic of summary.topics) {
    if (!topic.heading.trim()) continue;
    lines.push(`### ${topic.heading.trim()}`, '');
    for (const item of topic.items) {
      const label = item.label.trim();
      const body = item.detail.trim();
      if (label && body) lines.push(`- **${label}**：${body}`);
      else if (body || label) lines.push(`- ${label || body}`);
    }
    lines.push('');
  }
  if (summary.action_items.length > 0) {
    lines.push('### 待办事项', '');
    for (const action of summary.action_items) {
      const check = action.done ? 'x' : ' ';
      const owner = action.owner?.trim() ? ` _(${action.owner.trim()})_` : '';
      lines.push(`- [${check}] ${action.text.trim()}${owner}`);
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

function renderTranscriptInner(segments: MeetingSegment[]): string {
  if (segments.length === 0) {
    return '## 逐字转写\n\n_（暂无转写内容）_';
  }
  const lines: string[] = ['## 逐字转写', ''];
  for (const seg of segments) {
    const time = formatTimestampMs(seg.start_ms);
    lines.push(`**${seg.speaker_name}** · \`${time}\`  `);
    lines.push(seg.text.trim());
    if (seg.translated_text?.trim()) {
      lines.push(`> ${seg.translated_text.trim()}`);
    }
    lines.push('');
  }
  return lines.join('\n').trimEnd();
}

/** Builds a clean, generic Markdown representation of a meeting record. */
export function buildMeetingMarkdown(detail: MeetingDetail): string {
  const title = detail.meeting.title.trim() || '未命名面聊';
  const durationStr = formatTimestampMs(detail.meeting.duration_ms);
  const yamlTitle = title.replace(/"/g, '\\"');
  return [
    '---',
    `title: "${yamlTitle}"`,
    `seed_meeting_id: "${detail.meeting.id}"`,
    `created_at: "${detail.meeting.created_at}"`,
    `source: "${detail.meeting.source}"`,
    `duration: "${durationStr}"`,
    '---',
    '',
    `# ${title}`,
    '',
    SUMMARY_START,
    renderSummaryInner(detail),
    SUMMARY_END,
    '',
    TRANSCRIPT_START,
    renderTranscriptInner(detail.segments),
    TRANSCRIPT_END,
    '',
  ].join('\n');
}

export function defaultMeetingExportFilename(detail: MeetingDetail): string {
  return `${formatDatePrefix(detail.meeting.created_at)} ${sanitizeFileName(detail.meeting.title)}.md`;
}

/** Builds the canonical read-only export payload shared by `meeting.exporter` plugins and `recording.get`. */
export function buildMeetingExportPayload(
  detail: MeetingDetail,
  previousExport?: MeetingExportRecord | null,
): MeetingExportPayload {
  return {
    meeting_id: detail.meeting.id,
    title: detail.meeting.title,
    source: detail.meeting.source,
    language: detail.meeting.language,
    translation_language: detail.meeting.translation_language,
    duration_ms: detail.meeting.duration_ms,
    created_at: detail.meeting.created_at,
    updated_at: detail.meeting.updated_at,
    ended_at: detail.meeting.ended_at,
    audio_file_path: detail.meeting.audio_file_path,
    summary: detail.meeting.summary,
    segments: detail.segments,
    markdown: buildMeetingMarkdown(detail),
    ...(previousExport ? { previous_export: previousExport } : {}),
  };
}

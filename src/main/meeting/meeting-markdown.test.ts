import { describe, expect, it } from 'vitest';
import type { MeetingDetail, MeetingExportRecord } from '../../shared/meeting';
import {
  buildMeetingExportPayload,
  buildMeetingMarkdown,
  defaultMeetingExportFilename,
  formatTimestampMs,
} from './meeting-markdown';

function makeDetail(overrides: Partial<MeetingDetail['meeting']> = {}): MeetingDetail {
  return {
    meeting: {
      id: 'm-123456',
      title: '产品/设计周会: Q4?',
      source: 'mixed',
      status: 'completed',
      language: 'zh',
      translation_language: 'en',
      keep_audio: true,
      origin: 'desktop',
      audio_file_path: '/tmp/audio.wav',
      duration_ms: 3_723_000,
      summary: {
        title: '产品/设计周会: Q4?',
        overview: '明确 Q4 重点迭代节奏与插件化转存方向。',
        topics: [
          {
            heading: '转存架构',
            items: [{ label: '结论', detail: '采用插件化注解与生命周期事件。' }],
          },
        ],
        action_items: [{ text: '发布转存插件规范', owner: 'Kelvin', done: true }],
        generated_at: '2026-12-19T03:00:00.000Z',
      },
      exports: [],
      error_message: null,
      created_at: '2026-12-19T02:00:00.000Z',
      updated_at: '2026-12-19T03:02:03.000Z',
      ended_at: '2026-12-19T03:02:03.000Z',
      ...overrides,
    },
    segments: [
      {
        id: 's-1',
        meeting_id: 'm-123456',
        seq: 1,
        speaker_index: 1,
        speaker_user_id: null,
        speaker_name: 'Alice',
        start_ms: 65_000,
        end_ms: 70_000,
        text: '我们先确认方案 A。',
        translated_text: 'Let us confirm Option A first.',
        is_final: true,
      },
    ],
    suggestions: [],
  };
}

describe('meeting-markdown', () => {
  it('formats durations with and without hours', () => {
    expect(formatTimestampMs(65_000)).toBe('01:05');
    expect(formatTimestampMs(3_723_000)).toBe('01:02:03');
  });

  it('builds generic Markdown with frontmatter, summary, action items, and transcript', () => {
    const md = buildMeetingMarkdown(makeDetail());
    expect(md).toContain('seed_meeting_id: "m-123456"');
    expect(md).toContain('<!-- seed:summary:start -->');
    expect(md).toContain('<!-- seed:transcript:start -->');
    expect(md).toContain('### 转存架构');
    expect(md).toContain('- [x] 发布转存插件规范 _(Kelvin)_');
    expect(md).toContain('**Alice** · `01:05`');
    expect(md).toContain('> Let us confirm Option A first.');
    expect(md.toLowerCase()).not.toContain('obsidian');
  });

  it('sanitizes filename and builds canonical export payload including previous_export', () => {
    const detail = makeDetail();
    const filename = defaultMeetingExportFilename(detail);
    expect(filename).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}-\d{2} 产品 设计周会 Q4\.md$/);

    const prev: MeetingExportRecord = {
      meeting_id: 'm-123456',
      target_key: 'com.example.docs/export/push',
      provider_plugin_id: 'com.example.docs',
      capability: 'export',
      method: 'push',
      target_label: 'Docs',
      status: 'succeeded',
      external_id: 'doc-99',
      external_url: 'https://docs.example.com/doc-99',
      local_path: null,
      error_message: null,
      exported_at: '2026-12-19T03:05:00.000Z',
    };
    const payload = buildMeetingExportPayload(detail, prev);
    expect(payload.meeting_id).toBe('m-123456');
    expect(payload.markdown).toContain('seed_meeting_id: "m-123456"');
    expect(payload.previous_export).toEqual(prev);
  });
});

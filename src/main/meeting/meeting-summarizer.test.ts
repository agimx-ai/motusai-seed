import { describe, expect, it, vi } from 'vitest';
import type { MeetingDetail } from '../../shared/meeting';
import { generateMeetingSummary } from './meeting-summarizer';

const sampleMeeting: MeetingDetail = {
  meeting: {
    id: 'm-1',
    title: '2027 业务策略沟通',
    source: 'microphone',
    status: 'completed',
    language: 'zh',
    translation_language: '',
    keep_audio: true,
    origin: 'desktop',
    audio_file_path: null,
    duration_ms: 667_000,
    summary: null,
    exports: [],
    error_message: null,
    created_at: '2026-12-18T03:00:00.000Z',
    updated_at: '2026-12-18T03:11:07.000Z',
    ended_at: '2026-12-18T03:11:07.000Z',
  },
  segments: [
    {
      id: 's-1',
      meeting_id: 'm-1',
      seq: 1,
      speaker_index: 1,
      speaker_user_id: null,
      speaker_name: 'Kelvin',
      start_ms: 380_000,
      end_ms: 395_000,
      text: '优先聚焦高门槛流程控制项目，采购选用汇川 PLC，并利用 AI 辅助自动化代码编写。',
      translated_text: null,
      is_final: true,
    },
  ],
  suggestions: [],
};

describe('meeting-summarizer', () => {
  it('synthesizes transcript into validated structured MeetingSummary', async () => {
    const generator = vi.fn(async () => ({
      object: {
        title: '2027 年重点项目与业务策略',
        overview: '聚焦高门槛流程控制与汇川 PLC 选型，拒接不规范总包。',
        topics: [
          {
            heading: '2027 年重点项目与业务策略',
            items: [
              { label: '采购选型方向', detail: '优先选用汇川 PLC 产品' },
              { label: '项目风控', detail: '主动拒绝不靠谱总包项目' },
            ],
          },
        ],
        action_items: [{ text: '整理汇川 PLC 报价清单', owner: 'Kelvin', done: false }],
      },
      raw_text: '',
    }));

    const summary = await generateMeetingSummary(sampleMeeting, generator, 'zh-CN');
    expect(generator).toHaveBeenCalledTimes(1);
    const callArg = generator.mock.calls[0]?.[0] as { prompt: string };
    expect(callArg.prompt).not.toContain('Handwritten Notes');
    expect(callArg.prompt).toContain('Kelvin: 优先聚焦高门槛流程控制项目');
    expect(summary.topics[0]?.items).toHaveLength(2);
    expect(summary.action_items[0]?.owner).toBe('Kelvin');
  });

  it('returns fallback empty summary cleanly when meeting has no transcript', async () => {
    const generator = vi.fn();
    const emptyDetail: MeetingDetail = {
      ...sampleMeeting,
      segments: [],
    };
    const summary = await generateMeetingSummary(emptyDetail, generator, 'zh-CN');
    expect(generator).not.toHaveBeenCalled();
    expect(summary.overview).toContain('暂无');
  });
});

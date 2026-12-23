import { describe, expect, it } from 'vitest';
import { buildPersonalEpisodeDigest } from './personal-episode-digest';

describe('buildPersonalEpisodeDigest', () => {
  it('ignores trivial greetings and silent heartbeat replies', () => {
    expect(buildPersonalEpisodeDigest({ prompt: '你好', reply: '你好！有什么可以帮你？' })).toBeNull();
    expect(buildPersonalEpisodeDigest({ prompt: 'ok', reply: '好的' })).toBeNull();
    expect(
      buildPersonalEpisodeDigest({
        prompt: '检查交期风险',
        reply: 'HEARTBEAT_OK',
        toolNames: ['personal_query_workbench'],
      }),
    ).toBeNull();
  });

  it('builds concise timestamped episodic digests with tool labels and secret scrubbing', () => {
    const digest = buildPersonalEpisodeDigest({
      prompt: '帮我查一下生产交期风险追踪里有没有逾期订单',
      reply: '## 排查结果\n发现 **2 笔逾期订单**（MO-26042、MO-26045），顺便注意不要记录 api_key: sk-1234567890abcdef1234567890。',
      toolNames: ['personal_query_workbench', 'personal_send_workmate_message'],
      now: new Date(2026, 11, 22, 18, 30),
    });

    expect(digest).toBeTruthy();
    expect(digest).toContain('[12-22 18:30 · 查询工作台数据、发送搭子消息]');
    expect(digest).toContain('MO-26042');
    expect(digest).not.toContain('sk-1234567890abcdef1234567890');
    expect(digest).toContain('[已脱敏]');
    expect(digest!.length).toBeLessThanOrEqual(230);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildMemoryAttachments,
  buildPersonalEpisodeDigest,
  extractMemoryAttachmentsFromSessionMessages,
} from './personal-episode-digest';

describe('buildPersonalEpisodeDigest', () => {
  it('ignores trivial greetings, voice ASR stutters, pure meta-recall queries, and silent heartbeats', () => {
    expect(buildPersonalEpisodeDigest({ prompt: '你好', reply: '你好！有什么可以帮你？' })).toBeNull();
    expect(
      buildPersonalEpisodeDigest({
        prompt: '你你好。',
        reply: '你好，我在。有什么想让我看的，或者需要我处理的事情吗？',
      }),
    ).toBeNull();
    expect(buildPersonalEpisodeDigest({ prompt: '喂喂，听得到吗？', reply: '我在，能听到。' })).toBeNull();
    expect(buildPersonalEpisodeDigest({ prompt: '哈哈哈。', reply: '哈哈，那就当你在笑了。' })).toBeNull();
    expect(buildPersonalEpisodeDigest({ prompt: 'ok', reply: '好的' })).toBeNull();
    expect(
      buildPersonalEpisodeDigest({
        prompt: '刚刚问了什么？',
        reply: '你上一条问的是为什么那三条面聊待办还挂着。',
        toolNames: ['personal_recall_history'],
      }),
    ).toBeNull();
    expect(
      buildPersonalEpisodeDigest({
        prompt: '再说一遍',
        reply: '好的，我再说一遍……',
      }),
    ).toBeNull();
    expect(
      buildPersonalEpisodeDigest({
        prompt: '检查交期风险',
        reply: 'HEARTBEAT_OK',
        toolNames: ['personal_query_workbench'],
      }),
    ).toBeNull();
  });

  it('builds clean human-readable episodic digests with tool labels and secret scrubbing', () => {
    const digest = buildPersonalEpisodeDigest({
      prompt: '帮我查一下生产交期风险追踪里有没有逾期订单',
      reply:
        '## 排查结果\n发现 **2 笔逾期订单**（MO-26042、MO-26045），顺便注意不要记录 api_key: sk-1234567890abcdef1234567890。',
      toolNames: ['personal_query_workbench', 'personal_send_workmate_message'],
      now: new Date(2026, 11, 22, 18, 30),
    });

    expect(digest).toBeTruthy();
    expect(digest).toContain('查询工作台数据、发送搭子消息 · ');
    expect(digest).not.toMatch(/^\[\d{2}-\d{2}/);
    expect(digest).toContain('MO-26042');
    expect(digest).not.toContain('sk-1234567890abcdef1234567890');
    expect(digest).toContain('[已脱敏]');
    expect(digest!.length).toBeLessThanOrEqual(280);
  });

  it('keeps substantive follow-up actions that also recall prior context', () => {
    const digest = buildPersonalEpisodeDigest({
      prompt: '把刚才查的华南新能源风险发到销售群里提醒一下',
      reply: '已经把华南新能源科技的回款和联调风险发到群里了。',
      toolNames: ['personal_recall_history', 'personal_send_workmate_message'],
    });

    expect(digest).toBeTruthy();
    expect(digest).toContain('华南新能源');
  });

  it('builds structured memory attachments with thumbnails for images and clean intact attachment prefixes in digests', () => {
    const built = buildMemoryAttachments(
      [
        {
          kind: 'image',
          name: '截屏2026-12-23 10.22.12.png',
          mimeType: 'image/png',
          data: 'ZmFrZQ==',
          size: 1200,
        },
        {
          kind: 'text',
          name: 'test.txt',
          mimeType: 'text/plain',
          content: 'hello',
          size: 5,
        },
      ],
      () => 'data:image/jpeg;base64,dGh1bWI=',
    );

    expect(built).toEqual([
      {
        name: '截屏2026-12-23 10.22.12.png',
        kind: 'image',
        mime_type: 'image/png',
        thumbnail_data_url: 'data:image/jpeg;base64,dGh1bWI=',
      },
      {
        name: 'test.txt',
        kind: 'file',
        mime_type: 'text/plain',
        text_preview: 'hello',
      },
    ]);

    const digest = buildPersonalEpisodeDigest({
      prompt: '看下',
      reply: '截图是定时任务面板，test.txt 是一份测试文本。',
      attachmentNames: built.map((item) => item.name),
    });
    expect(digest).toBe('[附件：截屏2026-12-23 10.22.12.png、test.txt] 看下 → 截图是定时任务面板，test.txt 是一份测试文本。');
  });

  it('hydrates thumbnails and text previews for legacy recent memories from persisted session messages', () => {
    const hydrated = extractMemoryAttachmentsFromSessionMessages(
      [
        {
          role: 'user',
          text: [
            '这两个是什么?',
            '',
            '[Attached reference files]',
            '<attached_file name="test.txt" path="/tmp/test.txt">',
            '第一行内容',
            '第二行内容',
            '</attached_file>',
          ].join('\n'),
          images: [{ mime_type: 'image/png', data: 'ZmFrZQ==' }],
        },
        {
          role: 'assistant',
          text: '我逐个说明一下。',
        },
      ],
      '查看定时任务 · [附件：截屏2026-12-23 10.22.12.png、test.txt] 这两个是什么? → 我逐个说明一下。',
      undefined,
      () => 'data:image/jpeg;base64,aHlkcmF0ZWQ=',
    );

    expect(hydrated).toEqual([
      {
        name: '截屏2026-12-23 10.22.12.png',
        kind: 'image',
        mime_type: 'image/png',
        thumbnail_data_url: 'data:image/jpeg;base64,aHlkcmF0ZWQ=',
      },
      {
        name: 'test.txt',
        kind: 'file',
        text_preview: '第一行内容\n第二行内容',
        local_path: '/tmp/test.txt',
      },
    ]);

    // Also hydrates text preview for local_file text attachments (e.g. text/plain from Downloads)
    const localHydrated = extractMemoryAttachmentsFromSessionMessages(
      [
        {
          role: 'user',
          text: [
            '这两个是什么?',
            '',
            '[Attached local files]',
            '- path="/Users/demo/Downloads/test.txt" name="test.txt" mime="text/plain" size=42',
          ].join('\n'),
        },
      ],
      '[附件：test.txt] 这两个是什么? → 已说明。',
      undefined,
      undefined,
      (filePath) => (filePath === '/Users/demo/Downloads/test.txt' ? '这是本地文本文件内容' : undefined),
    );
    expect(localHydrated).toEqual([
      {
        name: 'test.txt',
        kind: 'file',
        mime_type: 'text/plain',
        text_preview: '这是本地文本文件内容',
        local_path: '/Users/demo/Downloads/test.txt',
      },
    ]);
  });
});

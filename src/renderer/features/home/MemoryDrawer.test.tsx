// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuiltinAgentMemoryView } from '../../../shared/agent-runtime';
import { MemoryDrawer, parseRecentEpisodeContent } from './MemoryDrawer';

const TRANSLATIONS: Record<string, string> = {
  'home.memoryTitle': '透明记忆',
  'home.memoryTabLongTerm': '长期记住',
  'home.memoryTabIdentity': '关于我',
  'home.memoryTabPrinciple': '偏好原则',
  'home.memoryTabRecent': '近期印象',
  'home.memoryPendingSection': '小黑发现 {{count}} 条习惯 · 确认后生效',
  'home.memoryConfirm': '记住',
  'home.memoryReject': '忽略',
  'home.memoryConfirmed': '已记住这条习惯',
  'home.memoryDismissed': '已忽略该建议',
  'home.memoryEdit': '修改记忆',
  'home.memoryEditSave': '保存',
  'home.memoryEditCancel': '取消',
  'home.memoryUpdated': '已更新记忆',
  'home.memoryUpdateFailed': '更新失败',
  'home.memoryDelete': '忘掉这条记忆',
  'home.memoryDeleteRecent': '忘掉这条印象',
  'home.memoryEmptyLongTermTitle': '小黑还没有记下长期偏好',
  'home.memoryEmptyLongTermHint': '平时直接对小黑说「记住……」，它会把对你的了解透明留在这里。',
  'home.memoryEmptyRecentTitle': '最近 7 天暂无重要印象',
  'home.memoryEmptyRecentHint': '聊完重要事项后，小黑会自动记住要点，7 天后自然淡忘。',
  'home.memoryLocked': '已锁定',
  'home.memoryStaleFocus': '超过 14 天未提及',
  'home.memoryKeepFocus': '仍在关注',
  'home.memoryFocusKept': '已续期该关注项',
  'home.memoryExpiresInDays': '{{days}} 天后遗忘',
  'home.memoryExpiresSoon': '即将遗忘',
  'home.memoryQuickAdd': '补充',
  'home.memoryInputPlaceholder': '补充一条希望小黑记住的事或偏好…',
  'home.memoryAdd': '记住',
  'home.memoryAdded': '小黑已记住',
  'home.memoryAddFailed': '保存失败',
  'home.loading': '加载中…',
  'workbench.attachment.previewAria': '附件预览: {{name}}',
  'workbench.attachment.closePreviewAria': '关闭预览',
  'workbench.attachment.imageLoadFailed': '无法加载图片预览',
};

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'zh-CN' },
    t: (key: string, params?: Record<string, unknown>) => {
      let text = TRANSLATIONS[key] ?? (typeof params?.defaultValue === 'string' ? params.defaultValue : key);
      if (params && typeof params === 'object') {
        for (const [k, v] of Object.entries(params)) {
          if (k === 'defaultValue') continue;
          text = text.replace(`{{${k}}}`, String(v));
        }
      }
      return text;
    },
  }),
}));

vi.mock('@motus-ai/seed-sdk', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('MemoryDrawer', () => {
  const nowIso = new Date().toISOString();
  const futureIso = new Date(Date.now() + 6 * 86_400_000).toISOString();

  const initialMemory: BuiltinAgentMemoryView = {
    mode: 'manual',
    revision: 3,
    entries: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        revision: 1,
        content: '汇报先给结论，控制在三句话以内。',
        category: 'preference',
        layer: 'principle',
        status: 'confirmed',
        locked: false,
        created_at: nowIso,
        updated_at: nowIso,
        source: { kind: 'conversation' },
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        revision: 1,
        content: '周报类提醒默认忽略。',
        category: 'preference',
        layer: 'principle',
        status: 'proposed',
        locked: false,
        created_at: nowIso,
        updated_at: nowIso,
        source: { kind: 'observer', pattern_key: 'dismiss:weekly' },
      },
      {
        id: '33333333-3333-4333-8333-333333333333',
        revision: 1,
        content: '[12-23 09:50 · 查询工作台数据] 查华南新能源回款 → 华南新能源有 2 笔临期回款需今日跟进。',
        category: 'fact',
        layer: 'recent',
        status: 'confirmed',
        expires_at: futureIso,
        locked: false,
        created_at: nowIso,
        updated_at: nowIso,
        source: { kind: 'conversation', pattern_key: 'personal.episode:s1' },
      },
    ],
  };

  let upsertMock: ReturnType<typeof vi.fn>;
  let removeMock: ReturnType<typeof vi.fn>;
  let confirmMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    upsertMock = vi.fn(async (input: { id?: string; content: string; layer?: string; category?: string }) => {
      if (input.id) {
        return {
          ...initialMemory,
          revision: initialMemory.revision + 1,
          entries: initialMemory.entries.map((entry) =>
            entry.id === input.id ? { ...entry, content: input.content, revision: entry.revision + 1 } : entry,
          ),
        };
      }
      return {
        ...initialMemory,
        revision: initialMemory.revision + 1,
        entries: [
          ...initialMemory.entries,
          {
            id: '44444444-4444-4444-8444-444444444444',
            revision: 1,
            content: input.content,
            category: (input.category ?? 'preference') as 'fact' | 'preference',
            layer: (input.layer ?? 'principle') as 'identity' | 'principle',
            status: 'confirmed' as const,
            locked: false,
            created_at: nowIso,
            updated_at: nowIso,
            source: { kind: 'management' as const },
          },
        ],
      };
    });
    removeMock = vi.fn(async (id: string) => ({
      ...initialMemory,
      revision: initialMemory.revision + 1,
      entries: initialMemory.entries.filter((entry) => entry.id !== id),
    }));
    confirmMock = vi.fn(async (id: string) => ({
      ...initialMemory,
      revision: initialMemory.revision + 1,
      entries: initialMemory.entries.map((entry) =>
        entry.id === id ? { ...entry, status: 'confirmed' as const } : entry,
      ),
    }));

    (window as unknown as { motusSeed: Record<string, unknown> }).motusSeed = {
      agentSettingsSnapshot: vi.fn(async () => ({ memory: initialMemory })),
      agentUpsertMemory: upsertMock,
      agentRemoveMemory: removeMock,
      agentConfirmMemory: confirmMock,
      agentRejectMemory: removeMock,
    };
  });

  afterEach(() => {
    cleanup();
  });

  it('defaults to long-term memories without recent clutter, hides manual form until toggled, and never duplicates proposed entries', async () => {
    render(<MemoryDrawer open onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('汇报先给结论，控制在三句话以内。')).toBeTruthy();
    });

    // Proposed habit renders ONCE (only in the amber confirmation card)
    expect(screen.getAllByText('周报类提醒默认忽略。')).toHaveLength(1);
    expect(screen.getByText('小黑发现 1 条习惯 · 确认后生效')).toBeTruthy();

    // Recent episodic memory is NOT mixed into the default long-term tab
    expect(screen.queryByText(/华南新能源有 2 笔临期回款/)).toBeNull();

    // No permanent bottom add form or manual consolidate button
    expect(screen.queryByPlaceholderText('补充一条希望小黑记住的事或偏好…')).toBeNull();
    expect(screen.queryByText('整理习惯')).toBeNull();
  });

  it('supports inline editing long-term memory and quick-add with automatic layer inference', async () => {
    const onClose = vi.fn();
    render(<MemoryDrawer open onClose={onClose} />);

    await waitFor(() => {
      expect(screen.getByText('汇报先给结论，控制在三句话以内。')).toBeTruthy();
    });

    // Inline edit flow
    fireEvent.click(screen.getByLabelText('修改记忆'));
    const textarea = screen.getByDisplayValue('汇报先给结论，控制在三句话以内。');
    fireEvent.change(textarea, { target: { value: '汇报先给结论，不超过两句话。' } });
    fireEvent.click(screen.getByText('保存'));

    await waitFor(() => {
      expect(upsertMock).toHaveBeenCalledWith({
        id: '11111111-1111-4111-8111-111111111111',
        expected_revision: 3,
        content: '汇报先给结论，不超过两句话。',
      });
    });

    // Collapsible quick-add infers identity for "我负责..."
    fireEvent.click(screen.getByText('补充'));
    const input = screen.getByPlaceholderText('补充一条希望小黑记住的事或偏好…');
    fireEvent.change(input, { target: { value: '我负责华南区大客户交付。' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(upsertMock).toHaveBeenLastCalledWith({
        content: '我负责华南区大客户交付。',
        layer: 'identity',
        category: 'fact',
        status: 'confirmed',
      });
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('parses and renders recent impressions cleanly without raw bracket timestamps', async () => {
    expect(parseRecentEpisodeContent('[12-23 09:50 · 查询工作台数据] 查回款 → 有 2 笔逾期')).toEqual({
      actionTag: '查询工作台数据',
      prompt: '查回款',
      reply: '有 2 笔逾期',
    });
    expect(parseRecentEpisodeContent('委派业务专家核查 · 对比两个客户 → 先盯华南新能源')).toEqual({
      actionTag: '委派业务专家核查',
      prompt: '对比两个客户',
      reply: '先盯华南新能源',
    });

    render(<MemoryDrawer open onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('汇报先给结论，控制在三句话以内。')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('近期印象'));
    await waitFor(() => {
      expect(screen.getByText('查华南新能源回款')).toBeTruthy();
      expect(screen.getByText('华南新能源有 2 笔临期回款需今日跟进。')).toBeTruthy();
      expect(screen.getByText('查询工作台数据')).toBeTruthy();
    });
    expect(screen.queryByText(/\[12-23/)).toBeNull();
  });

  it('shows stale temporary focus hint and lets user renew it in one click', async () => {
    const oldIso = new Date(Date.now() - 20 * 86_400_000).toISOString();
    const staleView: BuiltinAgentMemoryView = {
      mode: 'manual',
      revision: 5,
      entries: [
        {
          id: '55555555-5555-4555-8555-555555555555',
          revision: 1,
          content: '近期重点跟进「精工机电」交付排期。',
          category: 'preference',
          layer: 'principle',
          status: 'confirmed',
          locked: false,
          created_at: oldIso,
          updated_at: oldIso,
          source: { kind: 'observer', pattern_key: 'focus:精工机电' },
        },
      ],
    };
    (window as unknown as { motusSeed: Record<string, unknown> }).motusSeed = {
      agentSettingsSnapshot: vi.fn(async () => ({ memory: staleView })),
      agentUpsertMemory: upsertMock,
      agentRemoveMemory: removeMock,
      agentConfirmMemory: confirmMock,
      agentRejectMemory: removeMock,
    };

    render(<MemoryDrawer open onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('超过 14 天未提及')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('仍在关注'));
    await waitFor(() => {
      expect(upsertMock).toHaveBeenCalledWith({
        id: '55555555-5555-4555-8555-555555555555',
        expected_revision: 5,
        content: '近期重点跟进「精工机电」交付排期。',
      });
    });
  });

  it('strips raw [附件：…] prefix, renders image thumbnails with lightbox preview and file chips, and supports legacy attachment entries', async () => {
    const thumbUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD=';

    // Legacy entry without stored attachments still strips bracket prefix and classifies by extension
    expect(
      parseRecentEpisodeContent(
        '[附件：截屏2026-12-23 10.22.12.png、test.txt] 这两个是什么? → 截图是定时任务面板，test.txt 是说明文件。',
      ),
    ).toEqual({
      prompt: '这两个是什么?',
      reply: '截图是定时任务面板，test.txt 是说明文件。',
      attachments: [
        { name: '截屏2026-12-23 10.22.12.png', kind: 'image' },
        { name: 'test.txt', kind: 'file' },
      ],
    });

    const attachmentMemory: BuiltinAgentMemoryView = {
      mode: 'manual',
      revision: 6,
      entries: [
        {
          id: '66666666-6666-4666-8666-666666666666',
          revision: 1,
          content: '[附件：截屏2026-12-23 10.22.12.png、test.txt] 这两个是什么? → 截图是定时任务面板，test.txt 是说明文件。',
          category: 'fact',
          layer: 'recent',
          status: 'confirmed',
          expires_at: futureIso,
          attachments: [
            {
              name: '截屏2026-12-23 10.22.12.png',
              kind: 'image',
              mime_type: 'image/png',
              thumbnail_data_url: thumbUrl,
            },
            {
              name: 'test.txt',
              kind: 'file',
              mime_type: 'text/plain',
              text_preview: '这是 test.txt 里的正文内容',
              local_path: '/Users/demo/test.txt',
            },
            {
              name: 'brief.pdf',
              kind: 'file',
              mime_type: 'application/pdf',
              local_path: '/Users/demo/brief.pdf',
            },
          ],
          locked: false,
          created_at: nowIso,
          updated_at: nowIso,
          source: { kind: 'conversation', pattern_key: 'personal.episode:s-att' },
        },
      ],
    };

    (window as unknown as { motusSeed: Record<string, unknown> }).motusSeed = {
      agentSettingsSnapshot: vi.fn(async () => ({ memory: attachmentMemory })),
      agentUpsertMemory: upsertMock,
      agentRemoveMemory: removeMock,
      agentConfirmMemory: confirmMock,
      agentRejectMemory: removeMock,
    };

    const onClose = vi.fn();
    render(<MemoryDrawer open onClose={onClose} />);

    fireEvent.click(await screen.findByText('近期印象'));

    // Prompt is clean without raw [附件：…] text
    await waitFor(() => {
      expect(screen.getByText('这两个是什么?')).toBeTruthy();
    });
    expect(screen.queryByText(/\[附件：/)).toBeNull();

    // Image renders clickable thumbnail and file renders clickable icon chip
    const thumbBtn = screen.getByRole('button', { name: '附件预览: 截屏2026-12-23 10.22.12.png' });
    const thumbImg = thumbBtn.querySelector('img');
    expect(thumbImg?.getAttribute('src')).toBe(thumbUrl);
    const fileBtn = screen.getByRole('button', { name: '附件预览: test.txt' });
    expect(fileBtn.textContent).toContain('test.txt');

    // Clicking thumbnail opens SDK ImagePreview lightbox; closing lightbox keeps MemoryDrawer open
    fireEvent.click(thumbBtn);
    const closeBtn = await screen.findByRole('button', { name: '关闭预览' });
    fireEvent.click(closeBtn);
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '关闭预览' })).toBeNull();
    });
    expect(onClose).not.toHaveBeenCalled();

    // Clicking file chip opens SDK PreviewDialog with file text excerpt; closing keeps MemoryDrawer open
    fireEvent.click(fileBtn);
    expect(await screen.findByText('这是 test.txt 里的正文内容')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
    await waitFor(() => {
      expect(screen.queryByText('这是 test.txt 里的正文内容')).toBeNull();
    });
    expect(onClose).not.toHaveBeenCalled();

    // Clicking binary file without text_preview shows path once in body without duplicating header
    const pdfBtn = screen.getByRole('button', { name: '附件预览: brief.pdf' });
    fireEvent.click(pdfBtn);
    expect(await screen.findByText('文件路径')).toBeTruthy();
    expect(screen.getAllByText('/Users/demo/brief.pdf')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
    expect(onClose).not.toHaveBeenCalled();
  });
});

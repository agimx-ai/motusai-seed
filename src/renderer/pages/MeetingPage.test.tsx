// @vitest-environment jsdom
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingDetail, MeetingLiveSnapshot } from '../../shared/meeting';
import { SeedI18nProvider } from '../i18n';
import { MeetingPage } from './MeetingPage';

function buildMeetingDetail(id: string, title: string): MeetingDetail {
  const now = new Date().toISOString();
  return {
    meeting: {
      id,
      title,
      status: 'completed',
      source: 'mixed',
      language: 'auto',
      translation_language: '',
      keep_audio: false,
      origin: 'desktop',
      audio_file_path: null,
      duration_ms: 167_000,
      exports: [],
      error_message: null,
      created_at: now,
      updated_at: now,
      ended_at: now,
      summary: {
        title,
        overview: '讨论了组织拆分时的单据归属方案。',
        topics: [
          {
            heading: '组织拆分',
            items: [{ label: '账号调整', detail: '组织拆分时同步调整账号归属' }],
          },
        ],
        action_items: [{ text: '明确告知相关人员单据移转到哪个组织', done: false }],
        generated_at: now,
      },
    },
    segments: [
      {
        id: 'seg-1',
        meeting_id: id,
        seq: 1,
        speaker_index: 1,
        speaker_user_id: null,
        speaker_name: '说话人 1',
        start_ms: 0,
        end_ms: 4000,
        text: '组织拆分时要明确告知相关人员单据移转到哪个组织。',
        translated_text: null,
        is_final: true,
      },
    ],
    suggestions: [],
  };
}

describe('MeetingPage deep-link initialMeetingId', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const liveSnap: MeetingLiveSnapshot = {
      activeMeeting: null,
      partialText: '',
      partialSpeakerIndex: 1,
      lowDiskWarning: false,
      summarizing: false,
      settings: { preferredExportTarget: 'markdown', defaultSource: 'mixed' },
      exporters: [],
      voiceprint: { ready: false, localCount: 0, members: [], hasOwnVoiceprint: false },
    } as unknown as MeetingLiveSnapshot;

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        snapshot: vi.fn(async () => ({ locale: 'zh-CN' })),
        meetingSnapshot: vi.fn(async () => liveSnap),
        meetingList: vi.fn(async () => []),
        meetingGet: vi.fn(async (id: string) =>
          id === 'meeting-0949' ? buildMeetingDetail('meeting-0949', '面聊记录 09:49') : null,
        ),
        meetingReadAudio: vi.fn(async () => null),
        subscribe: vi.fn(() => () => {}),
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('automatically opens the target meeting detail when navigated with initialMeetingId', async () => {
    const onHeaderChange = vi.fn();
    const onClearSpy = vi.fn();

    function Host() {
      const [initialMeetingId, setInitialMeetingId] = useState<string | undefined>('meeting-0949');
      return (
        <SeedI18nProvider>
          <TooltipProvider>
            <MeetingPage
              initialMeetingId={initialMeetingId}
              onHeaderChange={onHeaderChange}
              onClearInitialMeetingId={() => {
                onClearSpy();
                setInitialMeetingId(undefined);
              }}
            />
          </TooltipProvider>
        </SeedI18nProvider>
      );
    }

    render(<Host />);

    await waitFor(() => {
      expect(onClearSpy).toHaveBeenCalledTimes(1);
      expect(window.motusSeed.meetingGet).toHaveBeenCalledWith('meeting-0949');
      expect(onHeaderChange).toHaveBeenCalledWith(
        expect.objectContaining({ title: expect.stringMatching(/^面聊记录 今天 \d{2}:\d{2}$/) }),
      );
      expect(screen.getByText(/组织拆分时要明确告知相关人员单据移转到哪个组织/)).toBeTruthy();
    });
  });

  it('formats raw gateway JSON error_message into product-facing copy in the meeting recorder pane', async () => {
    const rawGatewayError =
      'Connection error.: { "error": { "message": "Unknown parameter: \'reasoning\'.", "type": "invalid_request_error", "param": "reasoning", "code": "unknown_parameter" } } (validation_error)';
    const detail = buildMeetingDetail('meeting-err', '面聊记录 11:59');
    detail.meeting.error_message = rawGatewayError;
    (window.motusSeed.meetingGet as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => detail);

    render(
      <SeedI18nProvider>
        <TooltipProvider>
          <MeetingPage initialMeetingId="meeting-err" />
        </TooltipProvider>
      </SeedI18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('模型网关不支持参数「reasoning」，请联系管理员在模型配置中调整')).toBeTruthy();
    });
    expect(screen.queryByText(/Connection error/)).toBeNull();
  });

  it('portals import and start actions into the window header and renders full-width search + SDK tabs in list view', async () => {
    const actionsHost = document.createElement('div');
    document.body.appendChild(actionsHost);
    try {
      render(
        <SeedI18nProvider>
          <TooltipProvider>
            <MeetingPage actionsContainer={actionsHost} />
          </TooltipProvider>
        </SeedI18nProvider>,
      );

      await waitFor(() => {
        expect(actionsHost.textContent).toContain('导入音频');
        expect(actionsHost.textContent).toContain('开始面聊');
      });
      expect(screen.getByRole('tab', { name: '我的记录' })).toBeTruthy();
      expect(screen.getByRole('tab', { name: '与我共享' })).toBeTruthy();
      expect(screen.getByPlaceholderText('搜索面聊、笔记或转写…')).toBeTruthy();
    } finally {
      actionsHost.remove();
    }
  });
});

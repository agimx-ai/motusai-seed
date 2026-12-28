// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingRecord } from '../../../shared/meeting';
import { SeedI18nProvider } from '../../i18n';
import {
  formatMeetingDisplayTitle,
  formatMeetingDuration,
  formatMeetingListTime,
  formatMeetingListTitle,
  resolveMeetingDayGroup,
} from './meeting-format';
import { MeetingHistoryList } from './MeetingHistoryList';

function buildMeeting(id: string, title: string, status: MeetingRecord['status'] = 'completed'): MeetingRecord {
  const now = new Date().toISOString();
  return {
    id,
    title,
    status,
    source: 'mixed',
    language: 'auto',
    translation_language: '',
    duration_ms: 12_000,
    keep_audio: true,
    origin: 'desktop',
    audio_file_path: null,
    summary: null,
    exports: [],
    created_at: now,
    updated_at: now,
    ended_at: status === 'completed' ? now : null,
    error_message: null,
  };
}

describe('MeetingHistoryList grouped cards and multi-select batch delete', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        snapshot: vi.fn(async () => ({ locale: 'zh-CN' })),
        subscribe: vi.fn(() => () => {}),
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('groups items in rounded cards, excludes live items from selection, supports Shift range select, select all, Escape, and confirmed batch delete', async () => {
    const onSelect = vi.fn();
    const onBatchDelete = vi.fn(async () => {});
    const items = [
      buildMeeting('live-1', '正在进行的会议', 'recording'),
      buildMeeting('m-1', '试录 1'),
      buildMeeting('m-2', '试录 2'),
      buildMeeting('m-3', '试录 3'),
    ];

    render(
      <SeedI18nProvider>
        <MeetingHistoryList
          items={items}
          query=""
          onSelect={onSelect}
          onDelete={vi.fn(async () => {})}
          onBatchDelete={onBatchDelete}
          onOpenExternalUrl={vi.fn()}
          onRevealFile={vi.fn()}
          onImportAudioFile={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    // Date group header renders outside a rounded bordered card container
    const heading = await screen.findByText('今天');
    const card = heading.nextElementSibling as HTMLElement;
    expect(card.className).toContain('border');
    expect(card.className).toContain('rounded-[var(--radius-card)]');

    // Live meeting has no checkbox
    expect(screen.queryByRole('checkbox', { name: '选择「正在进行的会议」' })).toBeNull();

    // Selecting first non-live item enters selection mode and reveals the bottom pill toolbar
    fireEvent.click(screen.getByRole('checkbox', { name: '选择「试录 1」' }));
    expect(screen.getByText('已选 1 项')).toBeTruthy();

    // Shift-clicking third item selects the entire range (m-1, m-2, m-3)
    fireEvent.click(screen.getByRole('checkbox', { name: '选择「试录 3」' }), { shiftKey: true });
    expect(screen.getByText('已选 3 项')).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: '选择「试录 2」' }).getAttribute('aria-checked')).toBe('true');

    // Clicking a live item still opens it even while in selection mode
    fireEvent.click(screen.getByText('正在进行的会议'));
    expect(onSelect).toHaveBeenCalledWith('live-1');

    // Clicking a completed row toggles selection instead of opening
    fireEvent.click(screen.getByText('试录 2'));
    expect(screen.getByText('已选 2 项')).toBeTruthy();
    expect(onSelect).toHaveBeenCalledTimes(1);

    // Select all selects only the 3 non-live items, then toggle back clears selection
    fireEvent.click(screen.getByRole('button', { name: '全选' }));
    expect(screen.getByText('已选 3 项')).toBeTruthy();
    expect(screen.getByRole('button', { name: '取消全选' })).toBeTruthy();

    // Pressing Escape exits selection mode
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByText('已选 3 项')).toBeNull();

    // Re-select two items and trigger batch delete through ConfirmDialog
    fireEvent.click(screen.getByRole('checkbox', { name: '选择「试录 1」' }));
    fireEvent.click(screen.getByRole('checkbox', { name: '选择「试录 3」' }));
    fireEvent.click(screen.getByRole('button', { name: '删除 (2)' }));

    expect(await screen.findByText('删除选中的 2 条面聊记录？')).toBeTruthy();
    const dialog = screen.getByRole('alertdialog');
    const confirmBtn = dialog.querySelector('button:last-child') as HTMLButtonElement;
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onBatchDelete).toHaveBeenCalledWith(['m-1', 'm-3']);
    });
    expect(screen.queryByText('已选 2 项')).toBeNull();
  });

  it('groups older items by exact day, avoids duplicating time on default titles, and keeps duration flush-right', async () => {
    expect(formatMeetingDuration(7_000, 'zh-CN')).toBe('7秒');
    expect(formatMeetingDuration(60_000, 'zh-CN')).toBe('1分钟');
    expect(formatMeetingDuration(100_000, 'zh-CN')).toBe('1分40秒');
    expect(formatMeetingDuration(4_500_000, 'zh-CN')).toBe('1小时15分');
    expect(formatMeetingDuration(100_000, 'en-US')).toBe('1m 40s');
    expect(formatMeetingDuration(7_000, 'en-US')).toBe('7s');

    const refNow = new Date(2026, 11, 28, 13, 30, 0);
    const sameYearIso = new Date(2026, 11, 24, 14, 8, 0).toISOString();
    const prevYearIso = new Date(2025, 11, 24, 14, 8, 0).toISOString();
    expect(formatMeetingListTime(sameYearIso, { includeDate: false, now: refNow })).toBe('14:08');
    expect(formatMeetingListTime(sameYearIso, { includeDate: true, now: refNow })).toBe('12-24 14:08');
    expect(formatMeetingListTime(prevYearIso, { includeDate: true, now: refNow })).toBe('2025-12-24 14:08');
    expect(
      resolveMeetingDayGroup(sameYearIso, 'zh-CN', { today: '今天', yesterday: '昨天', earlier: '更早' }, refNow),
    ).toEqual({ key: '2026-12-24', label: '12月24日 周四' });
    expect(
      resolveMeetingDayGroup(prevYearIso, 'zh-CN', { today: '今天', yesterday: '昨天', earlier: '更早' }, refNow),
    ).toEqual({ key: '2025-12-24', label: '2025年12月24日 周三' });

    const todayIso = new Date(2026, 11, 28, 14, 59, 0).toISOString();
    const yesterdayIso = new Date(2026, 11, 27, 9, 30, 0).toISOString();
    const titleLabels = { today: '今天', yesterday: '昨天', untitled: '未命名面聊' };
    expect(formatMeetingDisplayTitle('面聊记录 14:59', todayIso, 'zh-CN', titleLabels, refNow)).toBe(
      '面聊记录 今天 14:59',
    );
    expect(formatMeetingDisplayTitle('面聊记录 12-27 09:30', yesterdayIso, 'zh-CN', titleLabels, refNow)).toBe(
      '面聊记录 昨天 09:30',
    );
    expect(formatMeetingDisplayTitle('面聊记录 14:08', sameYearIso, 'zh-CN', titleLabels, refNow)).toBe(
      '面聊记录 12-24 周四 14:08',
    );
    expect(formatMeetingDisplayTitle('面聊记录 14:08', prevYearIso, 'zh-CN', titleLabels, refNow)).toBe(
      '面聊记录 2025-12-24 周三 14:08',
    );
    expect(
      formatMeetingDisplayTitle('Meeting 14:08', sameYearIso, 'en-US', {
        today: 'Today',
        yesterday: 'Yesterday',
        untitled: 'Untitled Meeting',
      }, refNow),
    ).toBe('Meeting 12-24 Thu 14:08');
    expect(formatMeetingDisplayTitle('自定义议题标题', sameYearIso, 'zh-CN', titleLabels, refNow)).toBe(
      '自定义议题标题',
    );

    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000);
    threeDaysAgo.setHours(14, 8, 0, 0);
    const recentTitledItem: MeetingRecord = {
      ...buildMeeting('m-old-titled', '三天前的评审'),
      duration_ms: 100_000,
      created_at: threeDaysAgo.toISOString(),
      updated_at: threeDaysAgo.toISOString(),
    };
    const recentDefaultItem: MeetingRecord = {
      ...buildMeeting('m-old-default', '面聊记录 14:08'),
      duration_ms: 7_000,
      created_at: threeDaysAgo.toISOString(),
      updated_at: threeDaysAgo.toISOString(),
    };

    render(
      <SeedI18nProvider>
        <MeetingHistoryList
          items={[buildMeeting('m-today', '今天的沟通'), recentTitledItem, recentDefaultItem]}
          query=""
          onSelect={vi.fn()}
          onDelete={vi.fn(async () => {})}
          onOpenExternalUrl={vi.fn()}
          onRevealFile={vi.fn()}
          onImportAudioFile={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    const expectedDayLabel = resolveMeetingDayGroup(threeDaysAgo.toISOString(), 'zh-CN', {
      today: '今天',
      yesterday: '昨天',
      earlier: '更早',
    }).label;
    expect(await screen.findByText(expectedDayLabel)).toBeTruthy();
    expect(formatMeetingListTitle('面聊记录 12-24 周四 14:08', sameYearIso, 'zh-CN', '未命名面聊')).toEqual({
      text: '面聊记录 14:08',
      isFallback: true,
    });
    const titledBtn = screen.getByRole('button', { name: '三天前的评审' });
    expect(titledBtn.className).toContain('font-medium');
    expect(titledBtn.className).toContain('text-foreground');
    const fallbackBtn = screen.getByRole('button', { name: '面聊记录 14:08' });
    expect(fallbackBtn.className).toContain('font-medium');
    expect(fallbackBtn.className).toContain('text-foreground');
    expect(screen.getByText('12秒')).toBeTruthy();
    expect(screen.getByText('1分40秒')).toBeTruthy();
    expect(screen.getByText('7秒')).toBeTruthy();
    // Only the titled 14:08 item renders 14:08 on the secondary line; default fallback title does not duplicate it
    expect(screen.getAllByText('14:08')).toHaveLength(1);
  });

  it('uses the unified global ConfirmDialog for single-row delete', async () => {
    const onDelete = vi.fn(async () => {});

    render(
      <SeedI18nProvider>
        <MeetingHistoryList
          items={[buildMeeting('m-single', '产品评审会')]}
          query=""
          onSelect={vi.fn()}
          onDelete={onDelete}
          onOpenExternalUrl={vi.fn()}
          onRevealFile={vi.fn()}
          onImportAudioFile={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    const deleteBtn = await screen.findByRole('button', { name: '删除' });
    fireEvent.click(deleteBtn);

    expect(await screen.findByText('删除「产品评审会」？')).toBeTruthy();
    const dialog = screen.getByRole('alertdialog');
    const confirmBtn = dialog.querySelector('button:last-child') as HTMLButtonElement;
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith('m-single');
    });
  });

  it('renders the real plugin icon on neutral export pills instead of a hardcoded green checkmark', async () => {
    const exportedMeeting: MeetingRecord = {
      ...buildMeeting('m-exported', '指标评审'),
      exports: [
        {
          meeting_id: 'm-exported',
          target_key: 'com.motusai.seed.obsidian/meeting_export/sync',
          provider_plugin_id: 'com.motusai.seed.obsidian',
          capability: 'meeting_export',
          method: 'sync',
          target_label: 'Obsidian',
          status: 'succeeded',
          external_id: 'note-1',
          external_url: 'obsidian://open?vault=demo&file=note-1',
          local_path: null,
          error_message: null,
          exported_at: new Date().toISOString(),
        },
      ],
    };

    render(
      <SeedI18nProvider>
        <MeetingHistoryList
          items={[exportedMeeting]}
          exporters={[
            {
              target_key: 'com.motusai.seed.obsidian/meeting_export/sync',
              provider_plugin_id: 'com.motusai.seed.obsidian',
              provider_name: 'Obsidian',
              provider_icon_data_url: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
              capability: 'meeting_export',
              method: 'sync',
              label: 'Obsidian',
              supports_auto: true,
            },
          ]}
          query=""
          onSelect={vi.fn()}
          onDelete={vi.fn(async () => {})}
          onOpenExternalUrl={vi.fn()}
          onRevealFile={vi.fn()}
          onImportAudioFile={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    const exportBtn = (await screen.findByText('Obsidian')).closest('button') as HTMLButtonElement;
    expect(exportBtn.className).not.toContain('emerald');
    const iconImg = exportBtn.querySelector('img') as HTMLImageElement | null;
    expect(iconImg).not.toBeNull();
    expect(iconImg?.getAttribute('src')).toBe('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=');
  });
});

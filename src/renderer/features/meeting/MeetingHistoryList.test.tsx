// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MeetingRecord } from '../../../shared/meeting';
import { SeedI18nProvider } from '../../i18n';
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
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeedSnapshot } from '../../shared/contracts';
import type { HomeBriefingSnapshot } from '../../shared/home-contracts';
import { SeedI18nProvider } from '../i18n';
import { HomePage } from './HomePage';

function buildSnapshot(): SeedSnapshot {
  return {
    appName: 'MotusAI 小黑',
    appVersion: '0.2.8',
    platform: 'darwin',
    architecture: 'arm64',
    user: { displayName: 'Yeuolir', username: 'yeuolir' },
    mascot: { state: 'idle', activeTaskCount: 0 },
    audio: { state: 'idle' },
  } as unknown as SeedSnapshot;
}

function buildBriefing(cardCount: number): HomeBriefingSnapshot {
  const cards = Array.from({ length: cardCount }, (_, i) => ({
    id: `card-${i + 1}`,
    source_kind: i === 0 ? 'workmate' : 'automation',
    source_label: i === 0 ? '华南生产交期协同群' : '小黑定时巡检',
    severity: i === 0 ? 'high' : 'normal',
    title: `测试卡片标题 ${i + 1}`,
    summary: `测试卡片摘要 ${i + 1}`,
    certainty: 'verified',
    actions: [{ id: 'open', label: `处理 ${i + 1}`, kind: 'open_workbench', primary: true }],
  })) as HomeBriefingSnapshot['cards'];

  return {
    generated_at: new Date().toISOString(),
    identity: { display_name: 'Yeuolir', org_name: 'Agimx' },
    summary: cardCount === 0 ? '' : `今日有 ${cardCount} 项值得留意，已按优先级整理在下方。`,
    all_clear: cardCount === 0,
    counts: { total: cardCount, urgent: 0, high: cardCount > 0 ? 1 : 0 },
    cards,
    collisions: [],
    dispatchers: [],
    provider_errors: [],
  } as unknown as HomeBriefingSnapshot;
}

describe('HomePage (Today-only Bloub + Stacked Carousel + Mutually Exclusive Inline Slot)', () => {
  const mockRun = vi.fn();
  const mockPoll = vi.fn();
  const mockCancel = vi.fn();
  const mockVoiceStart = vi.fn();
  const mockVoiceStop = vi.fn();
  const mockVoiceCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockRun.mockResolvedValue({ session_id: 'sess-1', run_id: 'run-1' });
    mockPoll.mockResolvedValue({
      next_cursor: 2,
      run: { status: 'completed' },
      events: [{ type: 'assistant.message', payload: { text: '已核对 2 笔延期订单：MO-26042 与 MO-26045。' } }],
    });
    mockCancel.mockResolvedValue({ ok: true });
    mockVoiceStart.mockResolvedValue({ sessionId: 'voice-1' });
    mockVoiceStop.mockResolvedValue({ text: '帮我查一下延期订单', durationMs: 1200 });
    mockVoiceCancel.mockResolvedValue({ ok: true });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        snapshot: vi.fn(async () => buildSnapshot()),
        homeBriefing: vi.fn(async () => buildBriefing(3)),
        agentSettingsSnapshot: vi.fn(async () => ({ memory: { entries: [] } })),
        homeAutomationsList: vi.fn(async () => ({ tasks: [] })),
        homeRecordEvent: vi.fn(async () => ({ ok: true })),
        homePersonalRun: mockRun,
        homePersonalPoll: mockPoll,
        homePersonalCancel: mockCancel,
        homePersonalResolveApproval: vi.fn(async () => ({ ok: true })),
        homePersonalAnswerQuestion: vi.fn(async () => ({ ok: true })),
        workbenchVoiceStart: mockVoiceStart,
        workbenchVoiceStop: mockVoiceStop,
        workbenchVoiceCancel: mockVoiceCancel,
        subscribe: vi.fn(() => () => {}),
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders Expandable Stacked Card Carousel and expands/collapses cleanly', async () => {
    render(
      <SeedI18nProvider>
        <HomePage
          snapshot={buildSnapshot()}
          resolvedTheme="light"
          onOpenWorkbench={vi.fn()}
          onOpenWorkmate={vi.fn()}
          onOpenMeeting={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('展开 3')).toBeTruthy();
    });
    expect(screen.getByText('1 / 3')).toBeTruthy();
    expect(screen.getByText('测试卡片标题 1')).toBeTruthy();

    // Non-looping bounds: prev disabled at start, next disabled at end
    const prevBtn = screen.getByLabelText('上一张') as HTMLButtonElement;
    const nextBtn = screen.getByLabelText('下一张') as HTMLButtonElement;
    expect(prevBtn.disabled).toBe(true);
    expect(nextBtn.disabled).toBe(false);

    fireEvent.click(nextBtn);
    expect(screen.getByText('2 / 3')).toBeTruthy();
    expect(prevBtn.disabled).toBe(false);
    expect(nextBtn.disabled).toBe(false);

    fireEvent.click(nextBtn);
    expect(screen.getByText('3 / 3')).toBeTruthy();
    expect(nextBtn.disabled).toBe(true);

    fireEvent.click(prevBtn);
    expect(screen.getByText('2 / 3')).toBeTruthy();

    // Expand to list
    fireEvent.click(screen.getByText('展开 3'));
    expect(screen.getByText('收起')).toBeTruthy();

    // Collapse back to stack
    fireEvent.click(screen.getByText('收起'));
    expect(screen.getByText('展开 3')).toBeTruthy();
  });

  it('mutually excludes briefing cards during inline typing and inline reply, then restores on Esc', async () => {
    render(
      <SeedI18nProvider>
        <HomePage
          snapshot={buildSnapshot()}
          resolvedTheme="light"
          onOpenWorkbench={vi.fn()}
          onOpenWorkmate={vi.fn()}
          onOpenMeeting={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('展开 3')).toBeTruthy();
    });

    // Tap Space -> enters typing mode, hiding stacked cards cleanly
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    fireEvent.keyUp(window, { code: 'Space', key: ' ' });

    const input = await screen.findByPlaceholderText('交代一件事给小黑，回车执行（Esc 取消）…');
    expect(screen.queryByText('展开 3')).toBeNull();

    // Submit prompt -> runs personal agent and displays inline reply card
    fireEvent.change(input, { target: { value: '查延期订单' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(mockRun).toHaveBeenCalledWith({ prompt: '查延期订单' });
      expect(screen.getByText(/MO-26042/)).toBeTruthy();
    });

    // Follow-up uses the unified bottom Space whisper (no detached footer buttons) while preserving sessionId
    expect(screen.queryByText('打字追问')).toBeNull();
    expect(screen.queryByText('语音追问')).toBeNull();
    const followUpWhisper = screen.getByTitle('按住语音追问，短按打字追问');

    mockPoll.mockResolvedValueOnce({
      next_cursor: 2,
      run: { status: 'completed' },
      events: [{ type: 'assistant.message', payload: { text: '已向华南群发出催办提醒。' } }],
    });
    await act(async () => {
      fireEvent.pointerDown(followUpWhisper, { button: 0 });
      fireEvent.pointerUp(followUpWhisper);
    });
    const followInput = await screen.findByPlaceholderText('交代一件事给小黑，回车执行（Esc 取消）…');
    fireEvent.change(followInput, { target: { value: '去群里催一下' } });
    fireEvent.submit(followInput.closest('form')!);

    await waitFor(() => {
      expect(mockRun).toHaveBeenLastCalledWith({ prompt: '去群里催一下', sessionId: 'sess-1' });
      expect(screen.getByText(/已向华南群发出催办提醒/)).toBeTruthy();
    });
    expect(screen.queryByText(/MO-26042/)).toBeNull();

    // Press Esc -> returns to Today briefing stack
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    await waitFor(() => {
      expect(screen.getByText('展开 3')).toBeTruthy();
    });
  });

  it('renders clean empty whitespace without duplicate quiet text when 0 cards', async () => {
    (window.motusSeed.homeBriefing as ReturnType<typeof vi.fn>).mockResolvedValueOnce(
      buildBriefing(0),
    );
    render(
      <SeedI18nProvider>
        <HomePage
          snapshot={buildSnapshot()}
          resolvedTheme="light"
          onOpenWorkbench={vi.fn()}
          onOpenWorkmate={vi.fn()}
          onOpenMeeting={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/你好，Yeuolir/)).toBeTruthy();
    });
    expect(screen.queryByText('今日清朗，无需打扰。')).toBeNull();
    expect(screen.queryByLabelText('今日待办与信号卡片')).toBeNull();
  });

  it('uses a single reply scroll container with sticky-to-bottom tracking and upward-scroll override', async () => {
    const mockRun = window.motusSeed.homePersonalRun as ReturnType<typeof vi.fn>;
    const mockPoll = window.motusSeed.homePersonalPoll as ReturnType<typeof vi.fn>;

    mockRun.mockResolvedValue({ run_id: 'run-stream', session_id: 'sess-stream' });
    mockPoll
      .mockResolvedValueOnce({
        next_cursor: 1,
        run: { status: 'running' },
        events: [{ type: 'assistant.delta', payload: { text: '第一段内容\n' } }],
      })
      .mockResolvedValueOnce({
        next_cursor: 2,
        run: { status: 'completed' },
        events: [{ type: 'assistant.delta', payload: { text: '第二段追加内容' } }],
      });

    const { container } = render(
      <SeedI18nProvider>
        <HomePage
          snapshot={buildSnapshot()}
          resolvedTheme="light"
          onOpenWorkbench={vi.fn()}
          onOpenWorkmate={vi.fn()}
          onOpenMeeting={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('展开 3')).toBeTruthy();
    });

    // Open typing pill via Space tap and submit
    await act(async () => {
      fireEvent.keyDown(window, { code: 'Space' });
      fireEvent.keyUp(window, { code: 'Space' });
    });
    const input = await screen.findByPlaceholderText('交代一件事给小黑，回车执行（Esc 取消）…');
    fireEvent.change(input, { target: { value: '详细说说' } });
    fireEvent.submit(input.closest('form')!);

    const scrollEl = await screen.findByTestId('home-reply-scroll');
    // Outer stage should be locked (overflow-hidden) so there is never a second scrollbar in reply mode
    const outerStage = container.querySelector('.home-stage-inner')?.parentElement;
    expect(outerStage?.className).toContain('overflow-hidden');
    expect(outerStage?.className).not.toContain('overflow-y-auto');

    // Simulate long overflowing content inside the reply card
    let scrollHeight = 800;
    Object.defineProperty(scrollEl, 'clientHeight', { configurable: true, get: () => 300 });
    Object.defineProperty(scrollEl, 'scrollHeight', { configurable: true, get: () => scrollHeight });

    // Start pinned at bottom, then user scrolls up -> yields immediately and reveals scroll-to-bottom button
    scrollEl.scrollTop = 500;
    fireEvent.scroll(scrollEl);
    scrollEl.scrollTop = 120;
    fireEvent.scroll(scrollEl);

    const scrollDownBtn = await screen.findByRole('button', { name: '回到底部' });
    expect(scrollDownBtn).toBeTruthy();

    // Clicking scroll-to-bottom re-pins and jumps to latest bottom
    scrollHeight = 960;
    fireEvent.click(scrollDownBtn);
    expect(scrollEl.scrollTop).toBe(960);
    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
  });
});

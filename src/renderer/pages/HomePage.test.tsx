// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeedSnapshot } from '../../shared/contracts';
import type { HomeBriefingSnapshot } from '../../shared/home-contracts';
import { resetKeyboardShortcuts, updateKeyboardShortcut } from '../hooks/use-keyboard-shortcuts';
import { resetHomePersonalStoreForTests } from '../features/home/home-personal-store';
import { SeedI18nProvider } from '../i18n';
import { HomePage } from './HomePage';

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key) {
      return data.has(key) ? data.get(key)! : null;
    },
    key(index) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

function buildSnapshot(): SeedSnapshot {
  return {
    appName: 'MotusAI 小黑',
    appVersion: '0.2.8',
    platform: 'darwin',
    architecture: 'arm64',
    user: { displayName: 'Yeuolir', username: 'yeuolir' },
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
    resetHomePersonalStoreForTests();
    vi.stubGlobal('localStorage', createMemoryStorage());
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
        homeAutomationsList: vi.fn(async () => ({ tasks: [], runs: [] })),
        homeProactiveState: vi.fn(async () => ({
          policy: {
            quiet_hours_enabled: true,
            quiet_hours_start: '22:00',
            quiet_hours_end: '08:00',
            urgent_breaks_quiet_hours: true,
            cooldown_minutes: 240,
            daily_push_cap: 6,
            morning_briefing_enabled: false,
            morning_briefing_time: '08:45',
            morning_briefing_weekdays_only: true,
            push_enabled_targets: [],
            push_min_severity: 'high',
            updated_at: new Date().toISOString(),
          },
          targets: [],
          pushes_sent_today: 0,
          deferred_push_count: 0,
          in_quiet_hours: false,
        })),
        homeProactiveUpdatePolicy: vi.fn(async () => ({
          policy: {
            quiet_hours_enabled: true,
            quiet_hours_start: '22:00',
            quiet_hours_end: '08:00',
            urgent_breaks_quiet_hours: true,
            cooldown_minutes: 240,
            daily_push_cap: 6,
            morning_briefing_enabled: true,
            morning_briefing_time: '08:45',
            morning_briefing_weekdays_only: true,
            push_enabled_targets: [],
            push_min_severity: 'high',
            updated_at: new Date().toISOString(),
          },
          targets: [],
          pushes_sent_today: 0,
          deferred_push_count: 0,
          in_quiet_hours: false,
        })),
        homeRecordEvent: vi.fn(async () => ({ ok: true })),
        homePersonalRun: mockRun,
        homePersonalPoll: mockPoll,
        homePersonalCancel: mockCancel,
        homePersonalSession: vi.fn(async () => null),
        homePersonalResolveApproval: vi.fn(async () => ({ ok: true })),
        homePersonalSpeak: vi.fn(async (input: { streamId?: string; text: string }) => ({
          streamId: input.streamId || 'speech-1',
          spokenText: input.text,
        })),
        homePersonalSpeakEnqueue: vi.fn(async (input: { streamId: string; text: string }) => ({
          streamId: input.streamId,
          seq: 0,
          queuedText: input.text,
        })),
        homePersonalSpeakFinish: vi.fn(async () => ({ ok: true })),
        homePersonalSpeakStop: vi.fn(async () => ({ ok: true })),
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
    resetHomePersonalStoreForTests();
    resetKeyboardShortcuts('darwin');
    vi.unstubAllGlobals();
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

    const input = await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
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
    const followInput = await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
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
      expect(screen.getByText(/(你好|早上好|中午好|下午好|晚上好)，Yeuolir/)).toBeTruthy();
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
    const input = await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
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

  it('pins ask_user questions outside the scrollable body with left-aligned options and free-text custom answer', async () => {
    const mockRun = window.motusSeed.homePersonalRun as ReturnType<typeof vi.fn>;
    const mockPoll = window.motusSeed.homePersonalPoll as ReturnType<typeof vi.fn>;
    const mockAnswer = window.motusSeed.homePersonalAnswerQuestion as ReturnType<typeof vi.fn>;

    mockRun.mockResolvedValue({ run_id: 'run-ask', session_id: 'sess-ask' });
    mockPoll
      .mockResolvedValueOnce({
        next_cursor: 2,
        run: {
          status: 'running',
          pending_question: {
            question_id: 'q-batch-1',
            questions: [
              {
                id: 'q-1',
                question: '这项迁移待办你希望怎么处理？',
                allow_other: true,
                options: [
                  { label: '设明早 10:00 提醒确认方案' },
                  { label: '先让项目台核查卡点' },
                ],
              },
            ],
          },
        },
        events: [{ type: 'assistant.message', payload: { text: '已核对原面聊记录和关联项目。' } }],
      })
      .mockImplementationOnce(() => new Promise(() => {}));
    mockAnswer.mockResolvedValue({ ok: true });

    render(
      <SeedI18nProvider>
        <HomePage
          snapshot={buildSnapshot()}
          resolvedTheme="dark"
          onOpenWorkbench={vi.fn()}
          onOpenWorkmate={vi.fn()}
          onOpenMeeting={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('展开 3')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.keyDown(window, { code: 'Space' });
      fireEvent.keyUp(window, { code: 'Space' });
    });
    const input = await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
    fireEvent.change(input, { target: { value: '帮我跟进迁移待办' } });
    fireEvent.submit(input.closest('form')!);

    const questionTitle = await screen.findByText('这项迁移待办你希望怎么处理？');
    const scrollBody = screen.getByTestId('home-reply-scroll');
    // Pinned question dock must live outside the scrollable markdown body so options are never clipped by scroll
    expect(scrollBody.contains(questionTitle)).toBe(false);
    expect(screen.getByText('小黑需要你做个决定 · 请在下方选择处理方式。')).toBeTruthy();

    // Free-text custom answer works cleanly
    const customInput = screen.getByPlaceholderText('或直接输入你的决定，回车确认…');
    fireEvent.change(customInput, { target: { value: '推迟到周五下午讨论' } });
    fireEvent.submit(customInput.closest('form')!);

    await waitFor(() => {
      expect(mockAnswer).toHaveBeenCalledWith({
        runId: 'run-ask',
        questionId: 'q-batch-1',
        answers: [
          {
            question_id: 'q-1',
            question: '这项迁移待办你希望怎么处理？',
            selected: [],
            other_text: '推迟到周五下午讨论',
          },
        ],
      });
    });
  });

  it('shows Agent-generated live narration during tool calls and renders pure prose without workflow step traces on completion', async () => {
    const mockRun = window.motusSeed.homePersonalRun as ReturnType<typeof vi.fn>;
    const mockPoll = window.motusSeed.homePersonalPoll as ReturnType<typeof vi.fn>;

    let resolveSecondPoll!: (value: unknown) => void;
    const secondPollPromise = new Promise((resolve) => {
      resolveSecondPoll = resolve;
    });

    mockRun.mockResolvedValue({ run_id: 'run-narrate', session_id: 'sess-narrate' });
    mockPoll
      .mockResolvedValueOnce({
        next_cursor: 3,
        run: { status: 'running' },
        events: [
          { type: 'assistant.started', payload: {} },
          {
            type: 'assistant.message',
            payload: {
              text: '好，我先帮你把华南新能源和广汽精密的回款、物料对照一遍。',
              stop_reason: 'toolUse',
            },
          },
          {
            type: 'tool.started',
            payload: { tool_call_id: 'tc-1', tool_name: 'personal_consult_workbench' },
          },
        ],
      })
      .mockImplementationOnce(() => secondPollPromise);

    render(
      <SeedI18nProvider>
        <HomePage
          snapshot={buildSnapshot()}
          resolvedTheme="dark"
          onOpenWorkbench={vi.fn()}
          onOpenWorkmate={vi.fn()}
          onOpenMeeting={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('展开 3')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.keyDown(window, { code: 'Space' });
      fireEvent.keyUp(window, { code: 'Space' });
    });
    const input = await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
    fireEvent.change(input, { target: { value: '对比两家客户风险' } });
    fireEvent.submit(input.closest('form')!);

    // While tool executes: Agent's own live spoken narration is shown, with zero hardcoded workflow jargon
    const ambient = await screen.findByTestId('home-ambient-presence');
    expect(ambient.textContent).toContain('好，我先帮你把华南新能源和广汽精密的回款、物料对照一遍。');
    expect(screen.queryByText(/委派工作台业务助手/)).toBeNull();
    expect(screen.queryByText(/正在整理结果/)).toBeNull();

    // When final reply arrives: narration cleanly gives way to pure final prose without concatenation or step badges
    await act(async () => {
      resolveSecondPoll({
        next_cursor: 6,
        run: { status: 'completed' },
        events: [
          { type: 'tool.completed', payload: { tool_call_id: 'tc-1', is_error: false } },
          { type: 'assistant.started', payload: {} },
          { type: 'assistant.delta', payload: { delta: '建议先盯华南新能源，三项都在亮红灯。' } },
          {
            type: 'assistant.message',
            payload: { text: '建议先盯华南新能源，三项都在亮红灯。', stop_reason: 'stop' },
          },
        ],
      });
    });

    await waitFor(() => {
      expect(screen.getByText('建议先盯华南新能源，三项都在亮红灯。')).toBeTruthy();
    });
    expect(screen.queryByTestId('home-ambient-presence')).toBeNull();
    expect(screen.queryByText(/好，我先帮你把华南新能源/)).toBeNull();
    expect(screen.queryByText(/已核对/)).toBeNull();

    // Mode 1: Typed prompt stays quiet (no automatic TTS), while clicking the speaker icon triggers TTS on demand
    const mockSpeak = window.motusSeed.homePersonalSpeak as ReturnType<typeof vi.fn>;
    expect(mockSpeak).not.toHaveBeenCalled();
    const speakBtn = screen.getByRole('button', { name: '朗读这条回复' });
    fireEvent.click(speakBtn);
    await waitFor(() => {
      expect(mockSpeak).toHaveBeenCalledWith(
        expect.objectContaining({ text: '建议先盯华南新能源，三项都在亮红灯。' }),
      );
    });
  });

  it('renders structured stage progress bar and browser substatus during multi-step research and clears it on completion (R-1)', async () => {
    const mockRun = window.motusSeed.homePersonalRun as ReturnType<typeof vi.fn>;
    const mockPoll = window.motusSeed.homePersonalPoll as ReturnType<typeof vi.fn>;

    let resolveSecondPoll!: (value: unknown) => void;
    const secondPollPromise = new Promise((resolve) => {
      resolveSecondPoll = resolve;
    });

    mockRun.mockResolvedValue({ run_id: 'run-r1', session_id: 'sess-r1' });
    mockPoll
      .mockResolvedValueOnce({
        next_cursor: 5,
        run: { status: 'running' },
        events: [
          { type: 'assistant.started', payload: {} },
          {
            type: 'assistant.message',
            payload: {
              text: '我并行查一下 5069-L320ER 的规格和端子附件，再直接核对官网文档。',
              stop_reason: 'toolUse',
            },
          },
          {
            type: 'tool.started',
            payload: {
              tool_call_id: 'ws-1',
              tool_name: 'web_search',
              input: { query: '5069-L320ER 5069-TD002' },
            },
          },
          {
            type: 'tool.completed',
            payload: { tool_call_id: 'ws-1', is_error: false },
          },
          {
            type: 'tool.started',
            payload: {
              tool_call_id: 'bt-1',
              tool_name: 'browser_task',
              input: { url: 'https://www.rockwellautomation.com/5069-L320ER' },
            },
          },
          {
            type: 'browser_subagent.progress',
            payload: { phase: 'step', label: '正在核验 5069-ECR 随箱清单' },
          },
        ],
      })
      .mockImplementationOnce(() => secondPollPromise);

    render(
      <SeedI18nProvider>
        <HomePage
          snapshot={buildSnapshot()}
          resolvedTheme="dark"
          onOpenWorkbench={vi.fn()}
          onOpenWorkmate={vi.fn()}
          onOpenMeeting={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('展开 3')).toBeTruthy();
    });

    await act(async () => {
      fireEvent.keyDown(window, { code: 'Space' });
      fireEvent.keyUp(window, { code: 'Space' });
    });
    const input = await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
    fireEvent.change(input, { target: { value: '帮我核对 5069-L320ER 选型' } });
    fireEvent.submit(input.closest('form')!);

    const progress = await screen.findByTestId('home-research-progress');
    expect(progress.textContent).toContain('检索网络资料');
    expect(progress.textContent).toContain('5069-L320ER 5069-TD002');
    expect(progress.textContent).toContain('实查网页规格');
    expect(progress.textContent).toContain('正在核验 5069-ECR 随箱清单');
    expect(screen.getByTestId('home-progress-count').textContent).toContain('1/2 步');
    expect(progress.querySelector('[role="progressbar"]')).toBeTruthy();

    await act(async () => {
      resolveSecondPoll({
        next_cursor: 8,
        run: { status: 'completed' },
        events: [
          { type: 'tool.completed', payload: { tool_call_id: 'bt-1', is_error: false } },
          { type: 'assistant.started', payload: {} },
          {
            type: 'assistant.message',
            payload: { text: '已核实：`5069-L320ER` 随箱附带 `5069-ECR`。', stop_reason: 'stop' },
          },
        ],
      });
    });

    await waitFor(() => {
      expect(screen.getByText(/随箱附带/)).toBeTruthy();
    });
    expect(screen.queryByTestId('home-research-progress')).toBeNull();
    expect(screen.queryByTestId('home-ambient-presence')).toBeNull();
  });

  it('enqueues first clause to MiMo TTS live during streaming assistant.delta on voice prompts before run completes', async () => {
    const mockRun = window.motusSeed.homePersonalRun as ReturnType<typeof vi.fn>;
    const mockPoll = window.motusSeed.homePersonalPoll as ReturnType<typeof vi.fn>;
    const mockEnqueue = window.motusSeed.homePersonalSpeakEnqueue as ReturnType<typeof vi.fn>;
    const mockFinish = window.motusSeed.homePersonalSpeakFinish as ReturnType<typeof vi.fn>;

    let releaseFinalPoll!: (value: unknown) => void;
    const secondPoll = new Promise((resolve) => {
      releaseFinalPoll = resolve;
    });

    mockRun.mockResolvedValue({ run_id: 'run-voice-stream', session_id: 'sess-voice' });
    mockPoll
      .mockResolvedValueOnce({
        next_cursor: 2,
        run: { status: 'running' },
        events: [
          { type: 'assistant.started', payload: {} },
          { type: 'assistant.delta', payload: { delta: '先盯华南新能源科技，它的回款和物料都卡住了。' } },
        ],
      })
      .mockImplementationOnce(() => secondPoll);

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

    // Simulate hold-Space voice prompt (> 220ms hold -> stop voice -> onTranscript fires)
    vi.useFakeTimers();
    try {
      fireEvent.keyDown(window, { code: 'Space', key: ' ' });
      await act(async () => {
        vi.advanceTimersByTime(260);
      });
      fireEvent.keyUp(window, { code: 'Space', key: ' ' });
    } finally {
      vi.useRealTimers();
    }

    // First clause MUST enqueue to MiMo TTS WHILE run is STILL 'running' (without waiting for completion!)
    await waitFor(() => {
      expect(mockEnqueue).toHaveBeenCalledWith(
        expect.objectContaining({ text: '先盯华南新能源科技，' }),
      );
    });
    expect(mockFinish).not.toHaveBeenCalled();

    // Now finish the run -> trailing clause flushes and session finishes cleanly
    await act(async () => {
      releaseFinalPoll({
        next_cursor: 4,
        run: { status: 'completed' },
        events: [
          { type: 'assistant.delta', payload: { delta: '今天先联系李明。' } },
          {
            type: 'assistant.message',
            payload: {
              text: '先盯华南新能源科技，它的回款和物料都卡住了。今天先联系李明。',
              stop_reason: 'stop',
            },
          },
        ],
      });
    });

    await waitFor(() => {
      expect(mockFinish).toHaveBeenCalledTimes(1);
    });
  });

  it('supports two-stage Esc mute during finished speech and 0ms speech barge-in on Space keydown', async () => {
    const mockRun = window.motusSeed.homePersonalRun as ReturnType<typeof vi.fn>;
    const mockPoll = window.motusSeed.homePersonalPoll as ReturnType<typeof vi.fn>;
    const mockSpeakStop = window.motusSeed.homePersonalSpeakStop as ReturnType<typeof vi.fn>;

    mockRun.mockResolvedValue({ run_id: 'run-esc-speech', session_id: 'sess-esc-speech' });
    mockPoll.mockResolvedValueOnce({
      next_cursor: 1,
      run: { status: 'completed' },
      events: [
        {
          type: 'assistant.message',
          payload: { text: '今天先盯华南新能源，回款和联调卡在一起了。', stop_reason: 'stop' },
        },
      ],
    });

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

    // Submit typed prompt -> click speaker button -> speech enters loading/active state
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    fireEvent.keyUp(window, { code: 'Space', key: ' ' });
    const input = await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
    fireEvent.change(input, { target: { value: '先盯哪单' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(screen.getByText(/今天先盯华南新能源/)).toBeTruthy();
    });

    // Start speaking via speaker button
    fireEvent.click(screen.getByRole('button', { name: '朗读这条回复' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '停止朗读' })).toBeTruthy();
    });

    // 1st Esc stops speech ONLY while keeping the reply card readable
    mockSpeakStop.mockClear();
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(mockSpeakStop).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/今天先盯华南新能源/)).toBeTruthy();
    expect(screen.queryByText('展开 3')).toBeNull();

    // Start speaking again -> pressing Space down silences speech IMMEDIATELY (0ms, before 220ms hold)
    fireEvent.click(screen.getByRole('button', { name: '朗读这条回复' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '停止朗读' })).toBeTruthy();
    });
    mockSpeakStop.mockClear();
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    expect(mockSpeakStop).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(window, { code: 'Space', key: ' ' });

    // Dismiss typing pill back to Today briefing stack
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    await waitFor(() => {
      expect(screen.getByText('展开 3')).toBeTruthy();
    });
  });

  it('catches dropped files onto Bloub upper-left snapshot, submits attachments with prompt, and clears on Esc in idle', async () => {
    const mockRun = window.motusSeed.homePersonalRun as ReturnType<typeof vi.fn>;
    const mockPoll = window.motusSeed.homePersonalPoll as ReturnType<typeof vi.fn>;

    mockRun.mockResolvedValue({ run_id: 'run-file', session_id: 'sess-file' });
    mockPoll.mockResolvedValueOnce({
      next_cursor: 1,
      run: { status: 'completed' },
      events: [
        {
          type: 'assistant.message',
          payload: { text: '这份报价单里有 1 处单价合计异常。', stop_reason: 'stop' },
        },
      ],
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

    const stage = container.firstElementChild as HTMLElement;
    const csvFile = new File(['客户,金额\n华南新能源,120000'], '报价单.csv', { type: 'text/csv' });
    Object.defineProperty(csvFile, 'text', {
      value: async () => '客户,金额\n华南新能源,120000',
    });

    await act(async () => {
      fireEvent.drop(stage, {
        dataTransfer: {
          types: ['Files'],
          files: [csvFile],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('home-attached-files-snapshot')).toBeTruthy();
      expect(screen.getByText(/小黑接住了「报价单\.csv」/)).toBeTruthy();
    });

    // Drop a second file -> fanned multi-file stack with +1 badge
    const mdFile = new File(['# 交付说明\n重点关注验收节点'], '交付说明.md', { type: 'text/markdown' });
    Object.defineProperty(mdFile, 'text', {
      value: async () => '# 交付说明\n重点关注验收节点',
    });
    await act(async () => {
      fireEvent.drop(stage, {
        dataTransfer: {
          types: ['Files'],
          files: [mdFile],
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText('+1')).toBeTruthy();
      expect(screen.getByText(/小黑接住了 2 个文件/)).toBeTruthy();
    });

    // Tap Space -> submit with empty text allowed when files are attached
    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    fireEvent.keyUp(window, { code: 'Space', key: ' ' });
    const input = await screen.findByPlaceholderText('想让小黑怎么看这份文件？直接回车提炼重点…');
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => {
      expect(mockRun).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: '',
          attachments: expect.arrayContaining([
            expect.objectContaining({ kind: 'text', name: '报价单.csv' }),
            expect.objectContaining({ kind: 'text', name: '交付说明.md' }),
          ]),
        }),
      );
      expect(screen.getByText(/这份报价单里有 1 处单价合计异常/)).toBeTruthy();
    });

    // Shoulder snapshot cleared after submit while reply card header shows attached filename chips
    expect(screen.queryByTestId('home-attached-files-snapshot')).toBeNull();
    expect(screen.getByText('报价单.csv')).toBeTruthy();
    expect(screen.getByText('交付说明.md')).toBeTruthy();

    // Return to idle, drop again, press Esc in idle -> releases held file cleanly
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    await act(async () => {
      fireEvent.drop(stage, {
        dataTransfer: {
          types: ['Files'],
          files: [csvFile],
        },
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('home-attached-files-snapshot')).toBeTruthy();
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByTestId('home-attached-files-snapshot')).toBeNull();
  });

  it('honors configurable openPersonalAgent (with round-trip return) and toggleAssistant shortcuts instead of hardcoded Cmd+J', async () => {
    const onAutoOpenTypingHandled = vi.fn();
    const onReturnToPreviousView = vi.fn();

    render(
      <SeedI18nProvider>
        <HomePage
          snapshot={buildSnapshot()}
          resolvedTheme="light"
          autoOpenTyping
          onAutoOpenTypingHandled={onAutoOpenTypingHandled}
          onReturnToPreviousView={onReturnToPreviousView}
          onOpenWorkbench={vi.fn()}
          onOpenWorkmate={vi.fn()}
          onOpenMeeting={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    // Cross-page jump auto-opens typing pill and notifies parent once
    await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
    expect(onAutoOpenTypingHandled).toHaveBeenCalledTimes(1);

    // Pressing openPersonalAgent (default Mod+K) again while input is empty bounces back to previous view
    await act(async () => {
      fireEvent.keyDown(window, { key: 'k', code: 'KeyK', metaKey: true });
    });
    expect(onReturnToPreviousView).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(screen.getByText('展开 3')).toBeTruthy();
    });

    // Clearing toggleAssistant in Settings stops Cmd+J from opening typing mode (zero hardcoding)
    await act(async () => {
      updateKeyboardShortcut('toggleAssistant', null, 'darwin');
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'j', code: 'KeyJ', metaKey: true });
    });
    expect(screen.queryByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…')).toBeNull();

    // Remapping toggleAssistant to Mod+L makes Mod+L toggle typing mode cleanly
    await act(async () => {
      updateKeyboardShortcut('toggleAssistant', 'Mod+L', 'darwin');
    });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'l', code: 'KeyL', metaKey: true });
    });
    expect(await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…')).toBeTruthy();

    // Custom openPersonalAgent (Mod+P) closes typing mode when user already typed draft text without bouncing back
    await act(async () => {
      updateKeyboardShortcut('openPersonalAgent', 'Mod+P', 'darwin');
    });
    const input = screen.getByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
    fireEvent.change(input, { target: { value: '草稿内容' } });
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p', code: 'KeyP', metaKey: true });
    });
    expect(onReturnToPreviousView).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getByText('展开 3')).toBeTruthy();
    });
  });

  it('activates border beam on inline reply card only while actively running and turns it off once completed', async () => {
    const mockRun = window.motusSeed.homePersonalRun as ReturnType<typeof vi.fn>;
    const mockPoll = window.motusSeed.homePersonalPoll as ReturnType<typeof vi.fn>;
    let releaseFinish!: () => void;
    const finishGate = new Promise<void>((resolve) => {
      releaseFinish = resolve;
    });

    mockRun.mockResolvedValue({ run_id: 'run-beam', session_id: 'sess-beam' });
    mockPoll
      .mockResolvedValueOnce({
        next_cursor: 1,
        run: { status: 'running' },
        events: [{ type: 'assistant.delta', payload: { delta: '正在整理排产数据…' } }],
      })
      .mockImplementationOnce(async () => {
        await finishGate;
        return {
          next_cursor: 2,
          run: { status: 'completed' },
          events: [{ type: 'assistant.message', payload: { text: '排产盘点已完成。', stop_reason: 'stop' } }],
        };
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

    fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    fireEvent.keyUp(window, { code: 'Space', key: ' ' });
    const input = await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
    // Typing pill aligns with PromptComposer: calm border with no spinning CSS beam
    const typingPill = input.closest('[data-beam]');
    expect(typingPill).toBeTruthy();
    expect(typingPill?.hasAttribute('data-active')).toBe(false);

    fireEvent.change(input, { target: { value: '帮我看一下生产排产' } });
    fireEvent.submit(input.closest('form')!);

    // While running, the inline reply card has data-active=""
    await waitFor(() => {
      const card = container.querySelector('article[data-beam]');
      expect(card).toBeTruthy();
      expect(card?.hasAttribute('data-active')).toBe(true);
    });

    // Once completed, data-active is removed so beam stops spinning and GPU rests
    releaseFinish();
    await waitFor(() => {
      expect(screen.getByText('排产盘点已完成。')).toBeTruthy();
      const card = container.querySelector('article[data-beam]');
      expect(card?.hasAttribute('data-active')).toBe(false);
    });
  });

  it('preserves active reply across unmount/remount and lets user reopen full conversation from Memory -> Recent impressions', async () => {
    const actionsHost = document.createElement('div');
    document.body.appendChild(actionsHost);
    (window.motusSeed.agentSettingsSnapshot as ReturnType<typeof vi.fn>).mockResolvedValue({
      memory: {
        mode: 'manual',
        revision: 1,
        entries: [
          {
            id: 'mem-recent-1',
            revision: 1,
            content: '核对本周延期订单 → 已核对 2 笔延期订单：MO-26042 与 MO-26045。',
            category: 'fact',
            layer: 'recent',
            status: 'confirmed',
            locked: false,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            source: { kind: 'conversation', session_id: 'sess-1', pattern_key: 'personal.episode:sess-1' },
          },
        ],
      },
    });
    (window.motusSeed.homePersonalSession as ReturnType<typeof vi.fn>).mockResolvedValue({
      session_id: 'sess-1',
      prompt: '核对本周延期订单',
      reply: '已核对 2 笔延期订单：MO-26042 与 MO-26045（完整版）。',
    });

    try {
      const { unmount } = render(
        <SeedI18nProvider>
          <HomePage
            snapshot={buildSnapshot()}
            resolvedTheme="light"
            actionsContainer={actionsHost}
            onOpenWorkbench={vi.fn()}
            onOpenWorkmate={vi.fn()}
            onOpenMeeting={vi.fn()}
          />
        </SeedI18nProvider>,
      );

      await waitFor(() => {
        expect(screen.getByText('展开 3')).toBeTruthy();
      });

      // Header stays clean with only 3 controls (no redundant 巡检 or separate 近期 button)
      expect(screen.queryByRole('button', { name: '立即巡检' })).toBeNull();
      expect(screen.queryByRole('button', { name: /^近期/ })).toBeNull();

      fireEvent.keyDown(window, { code: 'Space', key: ' ' });
      fireEvent.keyUp(window, { code: 'Space', key: ' ' });
      const input = await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
      fireEvent.change(input, { target: { value: '核对本周延期订单' } });
      fireEvent.submit(input.closest('form')!);

      await waitFor(() => {
        expect(screen.getByText(/MO-26042/)).toBeTruthy();
      });

      // Unmount (simulate switching to Workbench) and remount HomePage
      unmount();

      render(
        <SeedI18nProvider>
          <HomePage
            snapshot={buildSnapshot()}
            resolvedTheme="light"
            actionsContainer={actionsHost}
            onOpenWorkbench={vi.fn()}
            onOpenWorkmate={vi.fn()}
            onOpenMeeting={vi.fn()}
          />
        </SeedI18nProvider>,
      );

      // Completed reply survives remount immediately
      expect(await screen.findByText(/MO-26042/)).toBeTruthy();

      // Dismiss to idle, then reopen via Memory -> Recent impressions -> 「查看对话」
      fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => {
        expect(screen.getByText('展开 3')).toBeTruthy();
      });

      const memBtn = screen.getByRole('button', { name: /记忆/ });
      fireEvent.click(memBtn);
      const recentTab = await screen.findByRole('button', { name: /近期印象/ });
      fireEvent.click(recentTab);
      const openConvBtn = await screen.findByRole('button', { name: /查看对话/ });
      fireEvent.click(openConvBtn);

      expect(await screen.findByText(/MO-26042/)).toBeTruthy();
    } finally {
      actionsHost.remove();
    }
  });

  it('widens reply stage for Markdown tables with safe bottom padding while keeping header concise without manual refresh button', async () => {
    const actionsHost = document.createElement('div');
    document.body.appendChild(actionsHost);
    mockPoll.mockResolvedValue({
      next_cursor: 2,
      run: { status: 'completed' },
      events: [
        {
          type: 'assistant.message',
          payload: {
            text: [
              '以下是今日延期明细：',
              '',
              '| 单号 | 客户 | 延期天数 | 状态 |',
              '| --- | --- | ---: | --- |',
              '| MO-26042 | 华南电子 | 3 | 阻塞 |',
              '| MO-26045 | 联科智造 | 2 | 预警 |',
            ].join('\n'),
          },
        },
      ],
    });

    try {
      render(
        <SeedI18nProvider>
          <HomePage
            snapshot={buildSnapshot()}
            resolvedTheme="light"
            actionsContainer={actionsHost}
            onOpenWorkbench={vi.fn()}
            onOpenWorkmate={vi.fn()}
            onOpenMeeting={vi.fn()}
          />
        </SeedI18nProvider>,
      );

      await waitFor(() => {
        expect(screen.getByText('展开 3')).toBeTruthy();
      });

      expect(screen.queryByRole('button', { name: '立即巡检' })).toBeNull();

      // Normal idle stage uses 680px max width
      expect(screen.getByTestId('home-stage-inner').className).toContain('max-w-[680px]');

      // Ask a question whose answer contains a Markdown table -> widens to 820px and keeps pb-11 clearance
      fireEvent.keyDown(window, { code: 'Space', key: ' ' });
      fireEvent.keyUp(window, { code: 'Space', key: ' ' });
      const input = await screen.findByPlaceholderText('想问什么或交代什么，直接说（Esc 取消）…');
      fireEvent.change(input, { target: { value: '列一下延期明细表' } });
      fireEvent.submit(input.closest('form')!);

      await waitFor(() => {
        expect(screen.getByText(/华南电子/)).toBeTruthy();
      });

      expect(screen.getByTestId('home-stage-inner').className).toContain('max-w-[820px]');
      const scrollHost = screen.getByTestId('home-reply-scroll');
      // Short / non-overflowing replies stay compact (pb-4) instead of leaving dead bottom whitespace
      expect(scrollHost.firstElementChild?.className).toContain('pb-4');
      expect(scrollHost.firstElementChild?.className).not.toContain('pb-12');

      // When the reply actually overflows the card height, reserve pb-12 clearance for the floating scroll-down button
      Object.defineProperty(scrollHost, 'scrollHeight', { configurable: true, value: 640 });
      Object.defineProperty(scrollHost, 'clientHeight', { configurable: true, value: 320 });
      fireEvent.scroll(scrollHost);
      await waitFor(() => {
        expect(scrollHost.firstElementChild?.className).toContain('pb-12');
      });
    } finally {
      actionsHost.remove();
    }
  });

  it('streams confirmed and interim voice transcript live inside the Home voice pill before sending', async () => {
    const listeners = new Set<(event: Record<string, unknown>) => void>();
    (window.motusSeed.subscribe as ReturnType<typeof vi.fn>).mockImplementation(
      (fn: (event: Record<string, unknown>) => void) => {
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      },
    );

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

    // Trigger voice via configured shortcut (default Alt+Space on darwin)
    fireEvent.keyDown(window, { code: 'Space', key: ' ', altKey: true });
    await waitFor(() => expect(mockVoiceStart).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('正在聆听，松开即可发送…')).toBeTruthy();

    act(() => {
      for (const listener of listeners) {
        listener({
          type: 'workbench.voice_transcript',
          sessionId: 'voice-1',
          text: '帮我查一下延期订单',
          confirmedText: '帮我查一下',
          delta: '帮我查一下',
          interimText: '延期订单',
        });
      }
    });

    const liveBox = container.querySelector('[data-slot="home-voice-live-transcript"]');
    expect(liveBox?.textContent).toBe('帮我查一下延期订单');
    expect(screen.queryByText('正在聆听，松开即可发送…')).toBeNull();

    // Pressing shortcut again stops voice and dispatches prompt
    fireEvent.keyDown(window, { code: 'Space', key: ' ', altKey: true });
    await waitFor(() => expect(mockVoiceStop).toHaveBeenCalledWith('voice-1'));
    await waitFor(() => expect(mockRun).toHaveBeenCalled());
  });

  it('offers a clickable microphone button inside the expanded Home typing pill for live dictation', async () => {
    const listeners = new Set<(event: Record<string, unknown>) => void>();
    (window.motusSeed.subscribe as ReturnType<typeof vi.fn>).mockImplementation(
      (fn: (event: Record<string, unknown>) => void) => {
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      },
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
      expect(screen.getByText('展开 3')).toBeTruthy();
    });

    // Click the bottom whisper to enter typing mode (pure mouse flow)
    const whisper = screen.getByTitle('按住说话，短按打字');
    await act(async () => {
      fireEvent.pointerDown(whisper, { button: 0 });
      fireEvent.pointerUp(whisper);
    });

    const input = (await screen.findByPlaceholderText(
      '想问什么或交代什么，直接说（Esc 取消）…',
    )) as HTMLInputElement;
    const micBtn = screen.getByRole('button', { name: '语音输入' });
    expect(micBtn).toBeTruthy();

    // Type a prefix, then click microphone to append live streaming dictation
    fireEvent.change(input, { target: { value: '请先' } });
    fireEvent.click(micBtn);
    await waitFor(() => expect(mockVoiceStart).toHaveBeenCalledTimes(1));

    const stopMicBtn = await screen.findByRole('button', { name: '停止语音输入' });
    expect(stopMicBtn.getAttribute('aria-pressed')).toBe('true');

    act(() => {
      for (const listener of listeners) {
        listener({
          type: 'workbench.voice_transcript',
          sessionId: 'voice-1',
          text: '帮我查一下延期订单',
          confirmedText: '帮我查一下',
          delta: '帮我查一下',
          interimText: '延期订单',
        });
      }
    });

    await waitFor(() => {
      expect(input.value).toBe('请先帮我查一下延期订单');
    });

    // Clicking stop finalizes dictation while staying in typing pill ready to send
    fireEvent.click(stopMicBtn);
    await waitFor(() => expect(mockVoiceStop).toHaveBeenCalledWith('voice-1'));
    await waitFor(() => {
      expect(input.value).toBe('请先帮我查一下延期订单');
    });

    // Submit sends the combined text to Home Personal Agent
    fireEvent.submit(input.closest('form')!);
    await waitFor(() => {
      expect(mockRun).toHaveBeenCalledWith({ prompt: '请先帮我查一下延期订单' });
    });
  });
});

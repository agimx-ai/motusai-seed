import { describe, expect, it, vi } from 'vitest';
import type { UIMessageChunk } from 'ai';
import type { BuiltinAgentSessionMessage } from '../../../shared/agent-runtime';
import { formatElapsedDuration } from './ai-elements/ChainOfThought';
import {
  buildAdaptiveAiCursors,
  encodePromptWithCanvasSelection,
  parsePromptCanvasSelection,
} from './workbench-canvas-context';
import {
  ElectronWorkbenchChatTransport,
  sessionMessagesToUIMessages,
  type WorkbenchAgentActivityEvent,
  type WorkbenchChatTransportApi,
  type WorkbenchMessageMetadata,
  type WorkbenchUIMessage,
} from './workbench-chat-transport';
import { parsePromptAttachmentsDisplay } from './workbench-attachments';

async function readAllChunks(stream: ReadableStream<UIMessageChunk>): Promise<UIMessageChunk[]> {
  const reader = stream.getReader();
  const chunks: UIMessageChunk[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  return chunks;
}

describe('ElectronWorkbenchChatTransport', () => {
  it('streams reasoning, tool execution, and text deltas as canonical AI SDK UIMessageChunks', async () => {
    let pollStep = 0;
    const api: WorkbenchChatTransportApi = {
      workbenchBuildSubmit: vi.fn(async () => ({
        run_id: 'run-1',
        session_id: 'sess-1',
        status: 'running' as const,
      })),
      workbenchBuildPoll: vi.fn(async () => {
        pollStep += 1;
        if (pollStep === 1) {
          return {
            run: {
              run_id: 'run-1',
              context_id: 'workbench:demo',
              session_id: 'sess-1',
              owner_id: 'builtin.workbench',
              profile: 'workbench-build' as const,
              status: 'running' as const,
              started_at: '2026-11-26T00:00:00Z',
            },
            events: [
              {
                cursor: 1,
                run_id: 'run-1',
                session_id: 'sess-1',
                type: 'assistant.reasoning' as const,
                created_at: '2026-11-26T00:00:01Z',
                payload: { delta: 'Planning login layout' },
              },
              {
                cursor: 2,
                run_id: 'run-1',
                session_id: 'sess-1',
                type: 'tool.started' as const,
                created_at: '2026-11-26T00:00:02Z',
                payload: { tool_call_id: 'tc-1', tool_name: 'workbench_verify', input: { appId: 'demo' } },
              },
              {
                cursor: 3,
                run_id: 'run-1',
                session_id: 'sess-1',
                type: 'tool.completed' as const,
                created_at: '2026-11-26T00:00:03Z',
                payload: { tool_call_id: 'tc-1', tool_name: 'workbench_verify', is_error: false, output: { ok: true, durationMs: 42 } },
              },
            ],
            next_cursor: 3,
          };
        }
        return {
          run: {
            run_id: 'run-1',
            context_id: 'workbench:demo',
            session_id: 'sess-1',
            owner_id: 'builtin.workbench',
            profile: 'workbench-build' as const,
            status: 'completed' as const,
            started_at: '2026-11-26T00:00:00Z',
            completed_at: '2026-11-26T00:00:04Z',
          },
          events: [
            {
              cursor: 4,
              run_id: 'run-1',
              session_id: 'sess-1',
              type: 'assistant.delta' as const,
              created_at: '2026-11-26T00:00:04Z',
              payload: { delta: '已完成**登录页面**发布。' },
            },
          ],
          next_cursor: 4,
        };
      }),
      workbenchBuildCancel: vi.fn(async () => ({
        run_id: 'run-1',
        context_id: 'workbench:demo',
        session_id: 'sess-1',
        owner_id: 'builtin.workbench',
        profile: 'workbench-build' as const,
        status: 'cancelled' as const,
        started_at: '2026-11-26T00:00:00Z',
      })),
      workbenchBuildSession: vi.fn(async () => ({
        context_id: 'workbench:demo',
        session_id: 'sess-1',
        messages: [],
      })),
    };

    const onRunFinished = vi.fn();
    const activities: WorkbenchAgentActivityEvent[] = [];
    const transport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'demo',
      getModel: () => 'openai/gpt-5',
      getThinking: () => 'high',
      onRunFinished,
      onAgentActivity: (evt) => activities.push(evt),
      api,
    });

    const userMsg: WorkbenchUIMessage = {
      id: 'u-1',
      role: 'user',
      parts: [{ type: 'text', text: '做一个登录页面' }],
    };

    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'workbench:demo',
      messageId: undefined,
      messages: [userMsg],
      abortSignal: undefined,
    });

    const chunks = await readAllChunks(stream);
    expect(api.workbenchBuildSubmit).toHaveBeenCalledWith({
      appId: 'demo',
      text: '做一个登录页面',
      model: 'openai/gpt-5',
      thinking: 'high',
    });
    expect(chunks.map((c) => c.type)).toEqual([
      'start',
      'start-step',
      'message-metadata',
      'reasoning-start',
      'reasoning-delta',
      'reasoning-end',
      'tool-input-available',
      'tool-output-available',
      'text-start',
      'text-delta',
      'text-end',
      'finish-step',
      'finish',
    ]);
    const finishChunk = chunks.at(-1);
    expect(finishChunk).toMatchObject({
      type: 'finish',
      messageMetadata: {
        startedAt: Date.parse('2026-11-26T00:00:00Z'),
        durationMs: 4000,
      },
    });
    expect(onRunFinished).toHaveBeenCalledTimes(1);
    expect(activities.map((a) => a.phase)).toEqual(['thinking', 'thinking', 'verify', 'done']);
  });

  it('converts persisted Pi session messages with tool calls and tool results into structured UIMessages', () => {
    const history: BuiltinAgentSessionMessage[] = [
      { id: 'm1', role: 'user', text: '做一个登录页面', created_at: '2026-11-26T00:00:00Z' },
      {
        id: 'm2',
        role: 'assistant',
        text: '',
        reasoning: '需要创建双栏卡片',
        tool_calls: [{ id: 'tc-1', name: 'workbench_verify', input: { appId: 'test' } }],
        created_at: '2026-11-26T00:00:01Z',
      },
      {
        id: 'm3',
        role: 'tool',
        tool_name: 'workbench_verify',
        tool_call_id: 'tc-1',
        tool_is_error: false,
        text: '{"ok":true,"durationMs":88}',
        created_at: '2026-11-26T00:00:02Z',
      },
      {
        id: 'm4',
        role: 'assistant',
        text: '已完成发布。',
        created_at: '2026-11-26T00:00:03Z',
      },
    ];

    const uiMessages = sessionMessagesToUIMessages(history);
    expect(uiMessages).toHaveLength(2);
    expect(uiMessages[0]).toMatchObject({
      role: 'user',
      parts: [{ type: 'text', text: '做一个登录页面' }],
      metadata: { createdAt: Date.parse('2026-11-26T00:00:00Z') },
    });
    expect(uiMessages[1]?.role).toBe('assistant');
    expect(uiMessages[1]?.parts).toEqual([
      { type: 'reasoning', text: '需要创建双栏卡片', state: 'done' },
      {
        type: 'dynamic-tool',
        toolName: 'workbench_verify',
        toolCallId: 'tc-1',
        state: 'output-available',
        input: { appId: 'test' },
        output: { ok: true, durationMs: 88 },
      },
      { type: 'text', text: '已完成发布。' },
    ]);
    expect(uiMessages[1]?.metadata).toEqual({
      startedAt: Date.parse('2026-11-26T00:00:00Z'),
      completedAt: Date.parse('2026-11-26T00:00:03Z'),
      durationMs: 3000,
    });
  });

  it('excludes ask_user human wait time and >10m sleep gaps when computing persisted session durations', () => {
    const history: BuiltinAgentSessionMessage[] = [
      { id: 'u1', role: 'user', text: '做个生产日报', created_at: '2026-12-01T08:00:00Z' },
      {
        id: 'a1',
        role: 'assistant',
        text: '',
        tool_calls: [{ id: 'ask-1', name: 'ask_user', input: { questions: [] } }],
        created_at: '2026-12-01T08:00:03Z',
      },
      {
        id: 't1',
        role: 'tool',
        tool_name: 'ask_user',
        tool_call_id: 'ask-1',
        tool_is_error: false,
        text: '{"status":"answered"}',
        // User answered 1h 56m later
        created_at: '2026-12-01T09:56:03Z',
      },
      {
        id: 'a2',
        role: 'assistant',
        text: '',
        tool_calls: [{ id: 'write-1', name: 'workbench_write_staging', input: { files: { 'App.tsx': '' } } }],
        created_at: '2026-12-01T09:56:13Z',
      },
      {
        id: 't2',
        role: 'tool',
        tool_name: 'workbench_write_staging',
        tool_call_id: 'write-1',
        tool_is_error: false,
        text: '{"written":["App.tsx"]}',
        // Sleep gap (>10 minutes) between steps
        created_at: '2026-12-01T11:56:13Z',
      },
      {
        id: 'a3',
        role: 'assistant',
        text: '页面已完成。',
        created_at: '2026-12-01T11:56:18Z',
      },
    ];

    const uiMessages = sessionMessagesToUIMessages(history);
    expect(uiMessages).toHaveLength(2);
    // Active work = 3s (initial ask) + 10s (post-answer generate) + 5s (final reply) = 18s
    expect(uiMessages[1]?.metadata?.durationMs).toBe(18_000);
  });

  it('computes independent non-cumulative per-chain durations in persisted multi-segment replies', () => {
    const history: BuiltinAgentSessionMessage[] = [
      { id: 'u1', role: 'user', text: '帮我写一个番茄时钟', created_at: '2026-12-03T10:00:00Z' },
      {
        id: 'a1',
        role: 'assistant',
        text: '',
        reasoning: '先搭建第一版骨架',
        tool_calls: [{ id: 'tc-1', name: 'workbench_write_staging', input: { files: { 'App.tsx': '' } } }],
        created_at: '2026-12-03T10:00:10Z',
      },
      {
        id: 't1',
        role: 'tool',
        tool_name: 'workbench_write_staging',
        tool_call_id: 'tc-1',
        tool_is_error: false,
        text: '{"written":["App.tsx"]}',
        created_at: '2026-12-03T10:01:40Z',
      },
      {
        id: 'a2',
        role: 'assistant',
        text: '明白，我来搭建极简风格的番茄时钟。先做第一版骨架和 KPI 概览。',
        created_at: '2026-12-03T10:01:49Z',
      },
      {
        id: 'a3',
        role: 'assistant',
        text: '',
        tool_calls: [{ id: 'tc-2', name: 'workbench_verify', input: { appId: 'pomodoro' } }],
        created_at: '2026-12-03T10:02:00Z',
      },
      {
        id: 't2',
        role: 'tool',
        tool_name: 'workbench_verify',
        tool_call_id: 'tc-2',
        tool_is_error: false,
        text: '{"ok":true}',
        created_at: '2026-12-03T10:04:30Z',
      },
      {
        id: 'a4',
        role: 'assistant',
        text: '番茄时钟已经完成并发布。',
        created_at: '2026-12-03T10:04:42Z',
      },
    ];

    const uiMessages = sessionMessagesToUIMessages(history);
    expect(uiMessages).toHaveLength(2);
    // Single-turn unified elapsed active duration: 10:00:00 -> 10:04:42 = 282s (4m 42s)
    expect(uiMessages[1]?.metadata).toEqual({
      startedAt: Date.parse('2026-12-03T10:00:00Z'),
      completedAt: Date.parse('2026-12-03T10:04:42Z'),
      durationMs: 282_000,
    });
  });

  it('tracks unified single-turn duration and excludes human wait across live multi-segment streams', async () => {
    const startIso = '2026-12-03T10:00:00.000Z';
    const seg1ToolEndIso = '2026-12-03T10:01:40.000Z';
    const seg1TextEndIso = '2026-12-03T10:01:49.000Z';
    const askPauseIso = '2026-12-03T10:01:55.000Z';
    const askResumeIso = '2026-12-03T10:02:55.000Z';
    const seg2StartIso = '2026-12-03T10:03:00.000Z';
    const endIso = '2026-12-03T10:05:42.000Z';

    const transport = new ElectronWorkbenchChatTransport({
      api: {
        workbenchBuildSubmit: vi.fn().mockResolvedValue({ run_id: 'run-multi-1' }),
        workbenchBuildPoll: vi.fn().mockResolvedValue({
          run: {
            run_id: 'run-multi-1',
            context_id: 'workbench-build:pomodoro',
            status: 'completed',
            started_at: startIso,
            completed_at: endIso,
            pending_question: null,
          },
          next_cursor: 9,
          events: [
            {
              seq: 1,
              run_id: 'run-multi-1',
              type: 'tool.started',
              created_at: startIso,
              payload: { tool_call_id: 'tc-1', tool_name: 'workbench_write_staging', input: {} },
            },
            {
              seq: 2,
              run_id: 'run-multi-1',
              type: 'tool.completed',
              created_at: seg1ToolEndIso,
              payload: { tool_call_id: 'tc-1', tool_name: 'workbench_write_staging', is_error: false, output: { written: ['App.tsx'] } },
            },
            {
              seq: 3,
              run_id: 'run-multi-1',
              type: 'assistant.delta',
              created_at: seg1TextEndIso,
              payload: { delta: '阶段一完成。' },
            },
            {
              seq: 4,
              run_id: 'run-multi-1',
              type: 'tool.started',
              created_at: askPauseIso,
              payload: { tool_call_id: 'ask-1', tool_name: 'ask_user', input: { questions: [] } },
            },
            {
              seq: 5,
              run_id: 'run-multi-1',
              type: 'question.asked',
              created_at: askPauseIso,
              payload: { question: { question_id: 'q1', questions: [] } },
            },
            {
              seq: 6,
              run_id: 'run-multi-1',
              type: 'question.answered',
              created_at: askResumeIso,
              payload: {},
            },
            {
              seq: 7,
              run_id: 'run-multi-1',
              type: 'tool.started',
              created_at: seg2StartIso,
              payload: { tool_call_id: 'tc-2', tool_name: 'workbench_verify', input: {} },
            },
            {
              seq: 8,
              run_id: 'run-multi-1',
              type: 'tool.completed',
              created_at: endIso,
              payload: { tool_call_id: 'tc-2', tool_name: 'workbench_verify', is_error: false, output: { ok: true } },
            },
            {
              seq: 9,
              run_id: 'run-multi-1',
              type: 'assistant.delta',
              created_at: endIso,
              payload: { delta: '全部完成。' },
            },
          ],
        }),
        workbenchBuildCancel: vi.fn(),
        workbenchBuildSession: vi.fn(),
      },
      getAppId: () => 'pomodoro',
      getProfile: () => 'workbench-build',
    });

    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'chat-multi-1',
      messageId: undefined,
      abortSignal: undefined,
      messages: [
        { id: 'u1', role: 'user', parts: [{ type: 'text', text: '做个番茄时钟' }] },
      ],
    });

    const chunks = await readAllChunks(stream);
    const pausedChunk = chunks.find(
      (chunk) =>
        chunk.type === 'message-metadata' &&
        typeof (chunk as { messageMetadata?: WorkbenchMessageMetadata }).messageMetadata?.pausedAt === 'number',
    ) as { messageMetadata?: WorkbenchMessageMetadata } | undefined;
    expect(pausedChunk?.messageMetadata).toEqual({
      startedAt: Date.parse(startIso),
      pausedAt: Date.parse(askPauseIso),
    });

    const resumedChunk = chunks.find(
      (chunk) =>
        chunk.type === 'message-metadata' &&
        Boolean((chunk as { messageMetadata?: WorkbenchMessageMetadata }).messageMetadata?.pausedMs) &&
        (chunk as { messageMetadata?: WorkbenchMessageMetadata }).messageMetadata?.pausedAt === null,
    ) as { messageMetadata?: WorkbenchMessageMetadata } | undefined;

    expect(resumedChunk?.messageMetadata).toEqual({
      startedAt: Date.parse(startIso),
      pausedMs: 60_000,
      pausedAt: null,
    });

    const finishChunk = chunks.at(-1) as { type: string; messageMetadata?: WorkbenchMessageMetadata };
    expect(finishChunk.type).toBe('finish');
    // Wait time = 60s (10:01:55 -> 10:02:55) excluded:
    // total active = 342s - 60s = 282s
    expect(finishChunk.messageMetadata).toEqual({
      startedAt: Date.parse(startIso),
      completedAt: Date.parse(endIso),
      durationMs: 282_000,
      pausedMs: 60_000,
      pausedAt: null,
    });
  });

  it('formats elapsed durations cleanly for seconds and minutes', () => {
    expect(formatElapsedDuration(400)).toBe('1s');
    expect(formatElapsedDuration(21_000)).toBe('21s');
    expect(formatElapsedDuration(120_000)).toBe('2m');
    expect(formatElapsedDuration(72_000)).toBe('1m 12s');
  });

  it('encodes and decodes canvas selection context cleanly without polluting user prompt text', () => {
    const encoded = encodePromptWithCanvasSelection('把这个按钮改成渐变蓝色', {
      mode: 'element',
      label: '立即登录',
      selector: 'form > button:nth-of-type(1)',
      tagName: 'button',
      textSnippet: '立即登录',
      className: 'rounded-lg bg-accent',
      rect: { x: 100, y: 200, width: 140, height: 40, viewportWidth: 800, viewportHeight: 600 },
      htmlSnippet: '<button class="rounded-lg bg-accent">立即登录</button>',
      nearbyHeading: '欢迎登录',
    });

    expect(encoded).toContain('[画布选区上下文]');
    expect(encoded).toContain('欢迎登录');
    const parsed = parsePromptCanvasSelection(encoded);
    expect(parsed).toEqual({
      text: '把这个按钮改成渐变蓝色',
      selectionLabel: '立即登录',
      selectionMode: 'element',
      selectionTagName: 'button',
      selectionItems: [
        {
          index: 1,
          label: '立即登录',
          mode: 'element',
          tagName: 'button',
        },
      ],
    });

    expect(parsePromptCanvasSelection('普通指令')).toEqual({ text: '普通指令' });
  });

  it('forwards image/text attachments and selected visual style directive via workbenchBuildSubmit', async () => {
    const api: WorkbenchChatTransportApi = {
      workbenchBuildSubmit: vi.fn(async () => ({
        run_id: 'run-att',
        session_id: 'sess-att',
        status: 'running' as const,
      })),
      workbenchBuildPoll: vi.fn(async () => ({
        run: {
          run_id: 'run-att',
          context_id: 'workbench:demo',
          session_id: 'sess-att',
          owner_id: 'builtin.workbench',
          profile: 'workbench-build' as const,
          status: 'completed' as const,
          started_at: '2026-11-28T00:00:00Z',
          completed_at: '2026-11-28T00:00:01Z',
        },
        events: [],
        next_cursor: 0,
      })),
      workbenchBuildCancel: vi.fn(async () => ({
        run_id: 'run-att',
        context_id: 'workbench:demo',
        session_id: 'sess-att',
        owner_id: 'builtin.workbench',
        profile: 'workbench-build' as const,
        status: 'cancelled' as const,
        started_at: '2026-11-28T00:00:00Z',
      })),
      workbenchBuildSession: vi.fn(async () => ({
        context_id: 'workbench:demo',
        session_id: 'sess-att',
        messages: [],
      })),
    };

    const transport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'demo',
      api,
    });

    const attachments = [
      { kind: 'image' as const, name: 'ref.png', mimeType: 'image/png' as const, data: 'AAAA', size: 4 },
      { kind: 'text' as const, name: 'data.csv', mimeType: 'text/csv', content: 'a,b\n1,2', size: 7 },
    ];
    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'workbench:demo',
      messageId: undefined,
      messages: [{ id: 'u-att', role: 'user', parts: [{ type: 'text', text: '按参考图搭一个看板' }] }],
      abortSignal: undefined,
      body: {
        attachments,
        stylePrompt: '[Selected Site Visual Style: Glass Aura]',
      },
    });
    await readAllChunks(stream);

    expect(api.workbenchBuildSubmit).toHaveBeenCalledWith({
      appId: 'demo',
      text: '按参考图搭一个看板',
      attachments,
      stylePrompt: '[Selected Site Visual Style: Glass Aura]',
    });
  });

  it('keeps backend run alive when UI stream aborts on app switch, reconnects on return, and cancels only on explicit stop', async () => {
    const runningState = {
      run_id: 'run-bg-1',
      context_id: 'workbench:demo',
      session_id: 'sess-1',
      owner_id: 'builtin.workbench',
      profile: 'workbench-build' as const,
      status: 'running' as const,
      started_at: '2026-11-26T00:00:00Z',
    };
    let pollCalls = 0;
    const releaseRef: { fn?: () => void } = {};
    const api: WorkbenchChatTransportApi = {
      workbenchBuildSubmit: vi.fn(async () => ({
        run_id: 'run-bg-1',
        session_id: 'sess-1',
        status: 'running' as const,
      })),
      workbenchBuildPoll: vi.fn(async () => {
        pollCalls += 1;
        if (pollCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseRef.fn = resolve;
          });
          return { run: runningState, events: [], next_cursor: 0 };
        }
        return {
          run: { ...runningState, status: 'completed' as const, completed_at: '2026-11-26T00:00:05Z' },
          events: [
            {
              cursor: 1,
              run_id: 'run-bg-1',
              session_id: 'sess-1',
              type: 'assistant.delta' as const,
              created_at: '2026-11-26T00:00:05Z',
              payload: { delta: '后台构建已完成' },
            },
          ],
          next_cursor: 1,
        };
      }),
      workbenchBuildCancel: vi.fn(async () => ({ ...runningState, status: 'cancelled' as const })),
      workbenchBuildSession: vi.fn(async () => ({
        context_id: 'workbench:demo',
        session_id: 'sess-1',
        messages: [],
        run: runningState,
      })),
    };

    const statusEvents: Array<[string, boolean]> = [];
    const transport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'demo',
      onRunStatusChange: (id, running) => statusEvents.push([id, running]),
      api,
    });

    // 1. Start stream then abort it (simulates switching to another workbench app)
    const ac = new AbortController();
    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'workbench:demo',
      messageId: undefined,
      messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: '构建看板' }] }],
      abortSignal: ac.signal,
    });
    const reader = stream.getReader();
    await reader.read(); // 'start'
    ac.abort();
    releaseRef.fn?.();
    while (!(await reader.read()).done) {
      // Drain already-queued chunks before stream close
    }

    // Backend MUST NOT be cancelled on navigation/app-switch abort!
    expect(api.workbenchBuildCancel).not.toHaveBeenCalled();
    expect(statusEvents).toEqual([['demo', true]]);

    // 2. Switching back reconnects to the still-running background task and streams completion
    const resumed = await transport.reconnectToStream();
    expect(resumed).not.toBeNull();
    const resumedChunks = await readAllChunks(resumed!);
    expect(resumedChunks.some((c) => c.type === 'text-delta' && c.delta === '后台构建已完成')).toBe(true);
    expect(statusEvents.at(-1)).toEqual(['demo', false]);

    // 3. Explicit Stop cancels the backend run
    await transport.cancelActiveRun('demo');
    expect(api.workbenchBuildCancel).toHaveBeenCalledWith('run-bg-1');
  });

  it('tracks real streamed files from workbench_write_staging tool.delta and propagates previewReady', async () => {
    const baseRun = {
      run_id: 'run-stage-1',
      context_id: 'workbench:sales',
      session_id: 'sess-stage',
      owner_id: 'builtin.workbench',
      profile: 'workbench-build' as const,
      status: 'completed' as const,
      started_at: '2026-11-27T08:00:00Z',
      completed_at: '2026-11-27T08:00:08Z',
    };
    const api: WorkbenchChatTransportApi = {
      workbenchBuildSubmit: vi.fn(async () => ({
        run_id: 'run-stage-1',
        session_id: 'sess-stage',
        status: 'running' as const,
      })),
      workbenchBuildPoll: vi.fn(async () => ({
        run: baseRun,
        next_cursor: 3,
        events: [
          {
            cursor: 1,
            run_id: 'run-stage-1',
            session_id: 'sess-stage',
            type: 'tool.delta' as const,
            created_at: '2026-11-27T08:00:02Z',
            payload: {
              tool_call_id: 'tc-write',
              tool_name: 'workbench_write_staging',
              delta: '{"appId":"sales","files":{"App.tsx":"export default function App(){}"',
            },
          },
          {
            cursor: 2,
            run_id: 'run-stage-1',
            session_id: 'sess-stage',
            type: 'tool.delta' as const,
            created_at: '2026-11-27T08:00:04Z',
            payload: {
              tool_call_id: 'tc-write',
              tool_name: 'workbench_write_staging',
              delta: ',"components/MetricsSection.tsx":"export function MetricsSection(){}"}}',
            },
          },
          {
            cursor: 3,
            run_id: 'run-stage-1',
            session_id: 'sess-stage',
            type: 'tool.completed' as const,
            created_at: '2026-11-27T08:00:06Z',
            payload: {
              tool_call_id: 'tc-write',
              tool_name: 'workbench_write_staging',
              is_error: false,
              output: { written: ['App.tsx', 'components/MetricsSection.tsx'], previewReady: true, previewBundleHash: 'abc123' },
            },
          },
        ],
      })),
      workbenchBuildCancel: vi.fn(async () => baseRun),
      workbenchBuildSession: vi.fn(async () => ({
        context_id: 'workbench:sales',
        session_id: 'sess-stage',
        messages: [],
      })),
    };

    const activities: WorkbenchAgentActivityEvent[] = [];
    const transport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'sales',
      onAgentActivity: (evt) => activities.push(evt),
      api,
    });

    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'workbench:sales',
      messageId: undefined,
      messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: '做个销售看板' }] }],
      abortSignal: undefined,
    });
    await readAllChunks(stream);

    expect(activities).toContainEqual(
      expect.objectContaining({ phase: 'edit', activeFile: 'App.tsx', files: ['App.tsx'] }),
    );
    expect(activities).toContainEqual(
      expect.objectContaining({
        phase: 'edit',
        activeFile: 'components/MetricsSection.tsx',
        files: ['App.tsx', 'components/MetricsSection.tsx'],
      }),
    );
    expect(activities).toContainEqual(
      expect.objectContaining({
        phase: 'edit',
        previewReady: true,
        previewBundleHash: 'abc123',
      }),
    );
  });

  it('derives 1 cursor for single-file edits and up to 3 color-coded adaptive cursors for multi-file edits', () => {
    const single = buildAdaptiveAiCursors({
      phase: 'edit',
      primaryLabel: 'AI · 正在编辑 App.tsx…',
      files: ['App.tsx'],
    });
    expect(single).toHaveLength(1);
    expect(single[0]?.color).toBe('#007aff');

    const multi = buildAdaptiveAiCursors({
      phase: 'edit',
      primaryLabel: 'AI · 正在编辑…',
      files: ['schema.ts', 'components/MetricsSection.tsx', 'components/TableSection.tsx', 'components/Extra.tsx'],
    });
    expect(multi).toHaveLength(3);
    expect(multi.map((c) => c.color)).toEqual(['#007aff', '#8b5cf6', '#0ea5e9']);
    expect(multi[0]?.label).toBe('AI · 数据模型');
    expect(multi[0]?.hintText).toBeUndefined();
    expect(multi[1]?.label).toBe('AI · 核心指标');
    expect(multi[2]?.label).toBe('AI · 任务台账');
  });

  it('converts persisted user image attachments into AI SDK file parts on session reload', () => {
    const history: BuiltinAgentSessionMessage[] = [
      {
        id: 'u-img-1',
        role: 'user',
        text: '请按参考图重构页面',
        created_at: '2026-11-28T00:00:00Z',
        images: [{ mime_type: 'image/png', data: 'aGVsbG8=' }],
      },
    ];
    const uiMessages = sessionMessagesToUIMessages(history);
    expect(uiMessages).toHaveLength(1);
    expect(uiMessages[0]?.parts).toEqual([
      { type: 'file', mediaType: 'image/png', url: 'data:image/png;base64,aGVsbG8=' },
      { type: 'text', text: '请按参考图重构页面' },
    ]);
  });

  it('strips local file manifest and legacy staged attachment manifest from user display prompt', () => {
    const parsedLocal = parsePromptAttachmentsDisplay(
      [
        '帮我分析视频和表格',
        '',
        '[Attached local files — read directly from disk via workbench_list_local_file / workbench_read_local_file or local tools]',
        '- path="/Users/test/office-intro.mp4" name="office-intro.mp4" mime="video/mp4" size=10485760',
        '- path="/Users/test/orders.xlsx" name="orders.xlsx" mime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" size=2048',
      ].join('\n'),
    );
    expect(parsedLocal.text).toBe('帮我分析视频和表格');
    expect(parsedLocal.attachedFileNames).toEqual(['office-intro.mp4', 'orders.xlsx']);

    const parsedLegacy = parsePromptAttachmentsDisplay(
      [
        '帮我做一个订单看板',
        '',
        '[Attached workspace files — call workbench_list_attachment / workbench_read_attachment on demand]',
        '- attachment_id="att_12345678" name="orders.xlsx" format="xlsx" size=2048: Excel workbook with 1 sheet(s)',
        '- attachment_id="att_98765432" name="project.zip" format="zip" size=4096: ZIP archive with 5 readable files',
      ].join('\n'),
    );
    expect(parsedLegacy.text).toBe('帮我做一个订单看板');
    expect(parsedLegacy.attachedFileNames).toEqual(['orders.xlsx', 'project.zip']);

    const parsedTurnAndVision = parsePromptAttachmentsDisplay(
      [
        '是这个框挡住了',
        '',
        '[Attached inline vision images: 1 image(s) already embedded directly in this message. Inspect them directly using vision — do NOT call workbench_list_local_file or workbench_read_local_file for them.]',
        '',
        '<workbench_turn_state>',
        '- Active App: app-k4f3ada (TC子件BOM明细)',
        '### Recent Git Commits',
        '- 7297774 fix: remove search icon',
        '</workbench_turn_state>',
      ].join('\n'),
    );
    expect(parsedTurnAndVision.text).toBe('是这个框挡住了');
    expect(parsedTurnAndVision.attachedFileNames).toEqual([]);
  });

  it('strips referenced live enterprise datasets block from user display prompt without duplicating inline tokens', () => {
    const legacyParsed = parsePromptAttachmentsDisplay(
      [
        '做一个工单看板',
        '',
        '[Referenced live enterprise datasets — bind via useDatasetQuery, declare in meta.json datasets, and inspect samples with workbench_preview_dataset]',
        '- dataset_id="mes.work_orders" name="生产工单台账" source="sql_db" cache_policy="no_store" operations=[read,aggregate]',
        '  fields: order_no (工单号: string [filter])',
      ].join('\n'),
    );
    expect(legacyParsed.text).toBe('做一个工单看板');
    expect(legacyParsed.attachedFileNames).toEqual(['生产工单台账']);

    const inlineParsed = parsePromptAttachmentsDisplay(
      [
        '帮我把 @[TC组套主档](dataset:oms_bom_header) 和 @[TC子件BOM明细](dataset:oms_bom_detail) 关联起来',
        '',
        '[Referenced live enterprise datasets — bind via useDatasetQuery, declare in meta.json datasets, and inspect samples with workbench_preview_dataset]',
        '- dataset_id="oms_bom_header" name="TC组套主档" source="sql_db" cache_policy="no_store" operations=[read]',
        '- dataset_id="oms_bom_detail" name="TC子件BOM明细" source="sql_db" cache_policy="no_store" operations=[read]',
      ].join('\n'),
    );
    expect(inlineParsed.text).toBe(
      '帮我把 @[TC组套主档](dataset:oms_bom_header) 和 @[TC子件BOM明细](dataset:oms_bom_detail) 关联起来',
    );
    expect(inlineParsed.attachedFileNames).toEqual([]);

    const sharedParsed = parsePromptAttachmentsDisplay(
      [
        '关联模具表',
        '',
        '[Referenced enterprise shared collections (Edge Managed Collections) — read/write via useItems(key) & useItemMutation(key) from @workbench/sdk (NEVER useDatasetQuery; NEVER add org.*/plg_*/wb_* keys to meta.json datasets), and inspect samples with workbench_preview_dataset]',
        '- collection_key="org.mold_machine_maps" name="模具-机台适用表" source="managed_collection" scope="org" cache_policy="no_store" operations=[read,aggregate,create,update,delete]',
      ].join('\n'),
    );
    expect(sharedParsed.text).toBe('关联模具表');
    expect(sharedParsed.attachedFileNames).toEqual(['模具-机台适用表']);
  });

  it('forwards workbench-copilot profile cleanly and suppresses canvas build draw overlays', async () => {
    const api: WorkbenchChatTransportApi = {
      workbenchBuildSubmit: vi.fn(async () => ({
        run_id: 'run-cop-1',
        session_id: 'sess-cop-1',
        status: 'running' as const,
      })),
      workbenchBuildPoll: vi.fn(async () => ({
        run: {
          run_id: 'run-cop-1',
          context_id: 'workbench-copilot:app-32n3d5a',
          session_id: 'sess-cop-1',
          owner_id: 'builtin.workbench',
          profile: 'workbench-copilot' as const,
          status: 'completed' as const,
          started_at: '2026-11-28T00:00:00Z',
          completed_at: '2026-11-28T00:00:01Z',
        },
        events: [
          {
            cursor: 1,
            run_id: 'run-cop-1',
            session_id: 'sess-cop-1',
            type: 'tool.started' as const,
            created_at: '2026-11-28T00:00:00Z',
            payload: { tool_call_id: 'tc-cop-1', tool_name: 'workbench_invoke_action', input: { action: 'batch_fill_demand' } },
          },
          {
            cursor: 2,
            run_id: 'run-cop-1',
            session_id: 'sess-cop-1',
            type: 'assistant.delta' as const,
            created_at: '2026-11-28T00:00:01Z',
            payload: { delta: '已按 Excel 填入 3 条草稿。' },
          },
        ],
        next_cursor: 2,
      })),
      workbenchBuildCancel: vi.fn(async () => ({
        run_id: 'run-cop-1',
        context_id: 'workbench-copilot:app-32n3d5a',
        session_id: 'sess-cop-1',
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot' as const,
        status: 'cancelled' as const,
        started_at: '2026-11-28T00:00:00Z',
      })),
      workbenchBuildSession: vi.fn(async () => ({
        context_id: 'workbench-copilot:app-32n3d5a',
        session_id: 'sess-cop-1',
        messages: [],
      })),
    };

    const onAgentActivity = vi.fn();
    const onRunFinished = vi.fn();
    const transport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'app-32n3d5a',
      getProfile: () => 'workbench-copilot',
      onAgentActivity,
      onRunFinished,
      api,
    });

    const userMsg: WorkbenchUIMessage = {
      id: 'u-cop-1',
      role: 'user',
      parts: [{ type: 'text', text: '帮我按附件填入草稿' }],
    };

    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'workbench-copilot:app-32n3d5a',
      messageId: undefined,
      messages: [userMsg],
      abortSignal: undefined,
    });
    await readAllChunks(stream);

    expect(api.workbenchBuildSubmit).toHaveBeenCalledWith({
      appId: 'app-32n3d5a',
      profile: 'workbench-copilot',
      text: '帮我按附件填入草稿',
    });
    expect(onAgentActivity).not.toHaveBeenCalled();
    expect(onRunFinished).toHaveBeenCalledWith('app-32n3d5a', 'workbench-copilot');
  });

  it('forwards question.asked and question.answered events to onPendingQuestionChange', async () => {
    const sampleQuestion = {
      question_id: 'q-run-1',
      run_id: 'run-q-1',
      tool_call_id: 'tc-ask-1',
      title: '确认工作台展示维度',
      questions: [
        {
          id: 'q1',
          question: '优先展示哪个周期？',
          options: [{ label: '近 7 天（推荐）' }, { label: '近 30 天' }],
        },
      ],
      created_at: '2026-11-28T00:00:00Z',
    };

    const api: WorkbenchChatTransportApi = {
      workbenchBuildSubmit: vi.fn(async () => ({
        run_id: 'run-q-1',
        session_id: 'sess-q-1',
        status: 'running' as const,
      })),
      workbenchBuildPoll: vi
        .fn()
        .mockResolvedValueOnce({
          run: {
            run_id: 'run-q-1',
            context_id: 'workbench-build:app-32n3d5a',
            session_id: 'sess-q-1',
            owner_id: 'builtin.workbench',
            profile: 'workbench-build' as const,
            status: 'running' as const,
            started_at: '2026-11-28T00:00:00Z',
            pending_question: sampleQuestion,
          },
          events: [
            {
              cursor: 1,
              run_id: 'run-q-1',
              session_id: 'sess-q-1',
              type: 'question.asked' as const,
              created_at: '2026-11-28T00:00:00Z',
              payload: { question: sampleQuestion },
            },
          ],
          next_cursor: 1,
        })
        .mockResolvedValueOnce({
          run: {
            run_id: 'run-q-1',
            context_id: 'workbench-build:app-32n3d5a',
            session_id: 'sess-q-1',
            owner_id: 'builtin.workbench',
            profile: 'workbench-build' as const,
            status: 'completed' as const,
            started_at: '2026-11-28T00:00:00Z',
            completed_at: '2026-11-28T00:00:02Z',
          },
          events: [
            {
              cursor: 2,
              run_id: 'run-q-1',
              session_id: 'sess-q-1',
              type: 'question.answered' as const,
              created_at: '2026-11-28T00:00:01Z',
              payload: { question_id: 'q-run-1', answers: [], skipped: false },
            },
          ],
          next_cursor: 2,
        }),
      workbenchBuildCancel: vi.fn(async () => ({
        run_id: 'run-q-1',
        context_id: 'workbench-build:app-32n3d5a',
        session_id: 'sess-q-1',
        owner_id: 'builtin.workbench',
        profile: 'workbench-build' as const,
        status: 'cancelled' as const,
        started_at: '2026-11-28T00:00:00Z',
      })),
      workbenchBuildSession: vi.fn(async () => ({
        context_id: 'workbench-build:app-32n3d5a',
        session_id: 'sess-q-1',
        messages: [],
      })),
    };

    const onPendingQuestionChange = vi.fn();
    const onAgentActivity = vi.fn();
    const transport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'app-32n3d5a',
      getProfile: () => 'workbench-build',
      onPendingQuestionChange,
      onAgentActivity,
      api,
    });

    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'workbench-build:app-32n3d5a',
      messageId: undefined,
      messages: [{ id: 'u-q-1', role: 'user', parts: [{ type: 'text', text: '做个看板' }] }],
      abortSignal: undefined,
    });
    await readAllChunks(stream);

    expect(onPendingQuestionChange).toHaveBeenNthCalledWith(1, 'app-32n3d5a', 'workbench-build', sampleQuestion);
    expect(onPendingQuestionChange).toHaveBeenNthCalledWith(2, 'app-32n3d5a', 'workbench-build', null);
    expect(onAgentActivity.mock.calls.some((call) => call[0]?.phase === 'idle')).toBe(true);
  });

  it('detaches cleanly on reader.cancel() without abortSignal and leaves background running status intact', async () => {
    const releaseRef: { fn?: () => void } = {};
    const runningState = {
      run_id: 'run-cancel-detach',
      session_id: 'sess-1',
      context_id: 'workbench-build:demo',
      owner_id: 'builtin.workbench',
      profile: 'workbench-build' as const,
      status: 'running' as const,
      started_at: '2026-11-28T00:00:00Z',
    };
    const api = {
      workbenchBuildSubmit: vi.fn(async () => ({
        run_id: 'run-cancel-detach',
        session_id: 'sess-1',
        status: 'running' as const,
      })),
      workbenchBuildPoll: vi.fn(async ({ after = 0 }: { after?: number }) => {
        if (after === 0) {
          return { run: runningState, events: [], next_cursor: 1 };
        }
        await new Promise<void>((resolve) => {
          releaseRef.fn = resolve;
        });
        return {
          run: { ...runningState, status: 'completed' as const, completed_at: '2026-11-28T00:00:05Z' },
          events: [],
          next_cursor: 2,
        };
      }),
      workbenchBuildCancel: vi.fn(async () => ({ ...runningState, status: 'cancelled' as const })),
      workbenchBuildSession: vi.fn(async () => ({
        context_id: 'workbench-build:demo',
        session_id: 'sess-1',
        messages: [],
        run: runningState,
      })),
    };

    const statusEvents: Array<[string, boolean, string]> = [];
    const transport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'demo',
      getProfile: () => 'workbench-build',
      onRunStatusChange: (id, running, profile) => statusEvents.push([id, running, profile]),
      api,
    });

    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'workbench-build:demo',
      messageId: undefined,
      messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: '继续构建' }] }],
      abortSignal: undefined,
    });
    const reader = stream.getReader();
    await reader.read(); // 'start'
    await reader.cancel();
    releaseRef.fn?.();
    await Promise.resolve();
    await Promise.resolve();

    expect(api.workbenchBuildCancel).not.toHaveBeenCalled();
    expect(statusEvents).toEqual([['demo', true, 'workbench-build']]);
  });

  it('forwards queue.updated and steering.delivered events and exposes getActiveRunId', async () => {
    const runningState = {
      run_id: 'run-steer-stream',
      session_id: 'sess-1',
      context_id: 'workbench-build:demo',
      owner_id: 'builtin.workbench',
      profile: 'workbench-build' as const,
      status: 'running' as const,
      started_at: '2026-12-02T00:00:00Z',
    };
    const api = {
      workbenchBuildSubmit: vi.fn(async () => ({
        run_id: 'run-steer-stream',
        session_id: 'sess-1',
        status: 'running' as const,
      })),
      workbenchBuildPoll: vi.fn(async ({ after = 0 }: { after?: number }) => {
        if (after === 0) {
          return {
            run: runningState,
            events: [
              {
                cursor: 1,
                run_id: 'run-steer-stream',
                session_id: 'sess-1',
                type: 'queue.updated' as const,
                created_at: '2026-12-02T00:00:01Z',
                payload: { steering: ['补充条件：按月汇总'], follow_up: [] },
              },
              {
                cursor: 2,
                run_id: 'run-steer-stream',
                session_id: 'sess-1',
                type: 'steering.delivered' as const,
                created_at: '2026-12-02T00:00:02Z',
                payload: { text: '补充条件：按月汇总' },
              },
            ],
            next_cursor: 2,
          };
        }
        return {
          run: { ...runningState, status: 'completed' as const, completed_at: '2026-12-02T00:00:03Z' },
          events: [
            {
              cursor: 3,
              run_id: 'run-steer-stream',
              session_id: 'sess-1',
              type: 'assistant.delta' as const,
              created_at: '2026-12-02T00:00:03Z',
              payload: { delta: '已按月汇总完成。' },
            },
            {
              cursor: 4,
              run_id: 'run-steer-stream',
              session_id: 'sess-1',
              type: 'run.completed' as const,
              created_at: '2026-12-02T00:00:03Z',
              payload: {},
            },
          ],
          next_cursor: 4,
        };
      }),
      workbenchBuildCancel: vi.fn(),
      workbenchBuildSession: vi.fn(),
    };

    const steeringEvents: unknown[] = [];
    let observedActiveRunId: string | undefined;
    const transport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'demo',
      getProfile: () => 'workbench-build',
      onSteeringEvent: (evt) => {
        steeringEvents.push(evt);
        observedActiveRunId = transport.getActiveRunId('demo', 'workbench-build');
      },
      api,
    });

    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'workbench-build:demo',
      messageId: undefined,
      messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: '做个销量分析' }] }],
      abortSignal: undefined,
    });
    const reader = stream.getReader();
    while (!(await reader.read()).done) {
      // Drain chunks until completion
    }

    expect(observedActiveRunId).toBe('run-steer-stream');
    expect(transport.getActiveRunId('demo', 'workbench-build')).toBeUndefined();
    expect(steeringEvents).toEqual([
      {
        appId: 'demo',
        profile: 'workbench-build',
        kind: 'queue_updated',
        pendingSteering: ['补充条件：按月汇总'],
      },
      {
        appId: 'demo',
        profile: 'workbench-build',
        kind: 'delivered',
        deliveredText: '补充条件：按月汇总',
      },
    ]);
  });

  it('forwards buildMode to workbenchBuildSubmit and tracks unified duration across present_plan', async () => {
    const startIso = '2026-04-01T10:00:00.000Z';
    const planIso = '2026-04-01T10:00:20.000Z';
    const planEndIso = '2026-04-01T10:00:21.000Z';
    const execIso = '2026-04-01T10:00:50.000Z';

    const workbenchBuildSubmit = vi.fn().mockResolvedValue({ run_id: 'run-plan-1' });
    const phases: string[] = [];

    const transport = new ElectronWorkbenchChatTransport({
      api: {
        workbenchBuildSubmit,
        workbenchBuildPoll: vi.fn().mockResolvedValue({
          run: {
            run_id: 'run-plan-1',
            context_id: 'workbench-build:demo',
            status: 'completed',
            started_at: startIso,
            completed_at: execIso,
            pending_question: null,
          },
          next_cursor: 7,
          events: [
            { seq: 1, run_id: 'run-plan-1', type: 'run.started', created_at: startIso, payload: {} },
            {
              seq: 2,
              run_id: 'run-plan-1',
              type: 'tool.started',
              created_at: startIso,
              payload: { tool_call_id: 'tc-read', tool_name: 'workbench_inspect', input: {} },
            },
            {
              seq: 3,
              run_id: 'run-plan-1',
              type: 'tool.completed',
              created_at: planIso,
              payload: { tool_call_id: 'tc-read', tool_name: 'workbench_inspect', is_error: false, output: {} },
            },
            {
              seq: 4,
              run_id: 'run-plan-1',
              type: 'tool.started',
              created_at: planIso,
              payload: { tool_call_id: 'tc-plan', tool_name: 'present_plan', input: { title: '方案' } },
            },
            {
              seq: 5,
              run_id: 'run-plan-1',
              type: 'tool.completed',
              created_at: planEndIso,
              payload: {
                tool_call_id: 'tc-plan',
                tool_name: 'present_plan',
                is_error: false,
                output: { status: 'approved' },
              },
            },
            {
              seq: 6,
              run_id: 'run-plan-1',
              type: 'tool.started',
              created_at: planEndIso,
              payload: { tool_call_id: 'tc-write', tool_name: 'workbench_write_staging', input: {} },
            },
            {
              seq: 7,
              run_id: 'run-plan-1',
              type: 'tool.completed',
              created_at: execIso,
              payload: { tool_call_id: 'tc-write', tool_name: 'workbench_write_staging', is_error: false, output: {} },
            },
          ],
        }),
        workbenchBuildCancel: vi.fn(),
        workbenchBuildSession: vi.fn(),
      },
      getAppId: () => 'demo',
      getProfile: () => 'workbench-build',
      getBuildMode: () => 'plan',
      onAgentActivity: (evt) => {
        phases.push(`${evt.toolName}:${evt.phase}`);
      },
    });

    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'workbench-build:demo',
      messageId: undefined,
      abortSignal: undefined,
      messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: '做个审批页' }] }],
    });

    const chunks = await readAllChunks(stream);
    expect(workbenchBuildSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        appId: 'demo',
        buildMode: 'plan',
        text: '做个审批页',
      }),
    );
    expect(phases).toEqual([
      'undefined:thinking',
      'workbench_inspect:inspect',
      'present_plan:idle',
      'workbench_write_staging:edit',
      'undefined:done',
    ]);
    const finish = chunks.at(-1) as { type: string; messageMetadata?: WorkbenchMessageMetadata };
    expect(finish.type).toBe('finish');
    expect(finish.messageMetadata).toEqual({
      startedAt: Date.parse(startIso),
      completedAt: Date.parse(execIso),
      durationMs: 50_000,
      pausedAt: null,
    });
  });

  it('forwards approval.changed events and pauses active elapsed timer during pending_capability_approval', async () => {
    const sampleApproval = {
      id: '2cc7ec41-e00a-41dd-8de7-21193f013ead',
      provider_plugin_id: 'com.motusai.seed.email',
      capability: 'email',
      capability_version: 1,
      capability_label: '企业邮箱',
      method: 'send',
      method_label: 'send',
      display_name: { en_US: 'Send Email', zh_Hans: '发送邮件' },
      risk: 'write' as const,
      arguments: { to: 'lead@example.com' },
    };
    const startIso = '2026-12-14T00:00:00.000Z';
    const pauseIso = '2026-12-14T00:00:05.000Z';
    const resumeIso = '2026-12-14T00:01:05.000Z';
    const endIso = '2026-12-14T00:01:15.000Z';

    const api: WorkbenchChatTransportApi = {
      workbenchBuildSubmit: vi.fn(async () => ({
        run_id: 'run-app-1',
        session_id: 'sess-app-1',
        status: 'running' as const,
      })),
      workbenchBuildPoll: vi
        .fn()
        .mockResolvedValueOnce({
          run: {
            run_id: 'run-app-1',
            context_id: 'workbench-copilot:app-1',
            session_id: 'sess-app-1',
            owner_id: 'builtin.workbench',
            profile: 'workbench-copilot' as const,
            status: 'running' as const,
            started_at: startIso,
            pending_capability_approval: sampleApproval,
          },
          events: [
            {
              cursor: 1,
              run_id: 'run-app-1',
              session_id: 'sess-app-1',
              type: 'approval.changed' as const,
              created_at: pauseIso,
              payload: { approval: sampleApproval },
            },
          ],
          next_cursor: 1,
        })
        .mockResolvedValueOnce({
          run: {
            run_id: 'run-app-1',
            context_id: 'workbench-copilot:app-1',
            session_id: 'sess-app-1',
            owner_id: 'builtin.workbench',
            profile: 'workbench-copilot' as const,
            status: 'completed' as const,
            started_at: startIso,
            completed_at: endIso,
            pending_capability_approval: null,
          },
          events: [
            {
              cursor: 2,
              run_id: 'run-app-1',
              session_id: 'sess-app-1',
              type: 'approval.changed' as const,
              created_at: resumeIso,
              payload: { approval: null },
            },
            {
              cursor: 3,
              run_id: 'run-app-1',
              session_id: 'sess-app-1',
              type: 'assistant.delta' as const,
              created_at: endIso,
              payload: { delta: '已发送邮件。' },
            },
          ],
          next_cursor: 3,
        }),
      workbenchBuildCancel: vi.fn(),
      workbenchBuildSession: vi.fn(),
    };

    const approvals: Array<unknown> = [];
    const transport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'app-1',
      getProfile: () => 'workbench-copilot',
      onPendingCapabilityApprovalChange: (_appId, _profile, pending) => {
        approvals.push(pending);
      },
      api,
    });

    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'workbench-copilot:app-1',
      messageId: undefined,
      abortSignal: undefined,
      messages: [{ id: 'u-1', role: 'user', parts: [{ type: 'text', text: '发邮件通知厂长' }] }],
    });

    const chunks = await readAllChunks(stream);
    expect(approvals).toEqual([{ runId: 'run-app-1', approval: sampleApproval }, null]);
    const finish = chunks.at(-1) as { type: string; messageMetadata?: WorkbenchMessageMetadata };
    expect(finish.type).toBe('finish');
    expect(finish.messageMetadata).toEqual({
      startedAt: Date.parse(startIso),
      completedAt: Date.parse(endIso),
      durationMs: 15_000,
      pausedMs: 60_000,
      pausedAt: null,
    });
  });

  it('forwards approvalMode on workbenchBuildSubmit for workbench-copilot and omits it for workbench-build', async () => {
    const submitSpy = vi.fn(async () => ({
      run_id: 'run-mode-1',
      session_id: 'sess-mode-1',
      status: 'running' as const,
    }));
    const api = {
      workbenchBuildSubmit: submitSpy,
      workbenchBuildPoll: vi.fn(async () => ({
        run: {
          run_id: 'run-mode-1',
          context_id: 'workbench-copilot:app-1',
          session_id: 'sess-mode-1',
          owner_id: 'builtin.workbench',
          profile: 'workbench-copilot' as const,
          status: 'completed' as const,
          started_at: new Date().toISOString(),
        },
        events: [],
        next_cursor: 0,
      })),
      workbenchBuildCancel: vi.fn(),
      workbenchBuildSession: vi.fn(),
    };

    const copilotTransport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'app-1',
      getProfile: () => 'workbench-copilot',
      getApprovalMode: () => 'auto_write',
      api,
    });
    await readAllChunks(
      await copilotTransport.sendMessages({
        trigger: 'submit-message',
        chatId: 'workbench-copilot:app-1',
        messageId: undefined,
        abortSignal: undefined,
        messages: [{ id: 'u-1', role: 'user', parts: [{ type: 'text', text: '批量写入记录' }] }],
      }),
    );
    expect(submitSpy).toHaveBeenCalledWith({
      appId: 'app-1',
      profile: 'workbench-copilot',
      approvalMode: 'auto_write',
      text: '批量写入记录',
    });

    submitSpy.mockClear();
    const buildTransport = new ElectronWorkbenchChatTransport({
      getAppId: () => 'app-1',
      getProfile: () => 'workbench-build',
      getApprovalMode: () => 'full_access',
      api,
    });
    await readAllChunks(
      await buildTransport.sendMessages({
        trigger: 'submit-message',
        chatId: 'workbench-build:app-1',
        messageId: undefined,
        abortSignal: undefined,
        messages: [{ id: 'u-2', role: 'user', parts: [{ type: 'text', text: '调整布局' }] }],
      }),
    );
    expect(submitSpy).toHaveBeenCalledWith({
      appId: 'app-1',
      text: '调整布局',
    });
  });
});

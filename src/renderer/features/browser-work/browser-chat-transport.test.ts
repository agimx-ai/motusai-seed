import { describe, expect, it, vi } from 'vitest';
import {
  appendHumanBrowserStep,
  ElectronBrowserChatTransport,
  type BrowserChatTransportApi,
  type BrowserHumanStep,
} from './browser-chat-transport';

async function collectChunks<T>(stream: ReadableStream<T>): Promise<T[]> {
  const reader = stream.getReader();
  const out: T[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    out.push(value);
  }
  return out;
}

describe('ElectronBrowserChatTransport', () => {
  it('merges consecutive identical human steps into a single counted row', () => {
    let steps: BrowserHumanStep[] = [];
    steps = appendHumanBrowserStep(steps, '查看当前页面内容', 'running');
    steps = appendHumanBrowserStep(steps, '查看当前页面内容', 'running');
    steps = appendHumanBrowserStep(steps, '点击「接口文档」', 'running');
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({ label: '查看当前页面内容', status: 'ok', count: 2 });
    expect(steps[1]).toMatchObject({ label: '点击「接口文档」', status: 'running', count: 1 });
  });

  it('streams assistant Markdown deltas, tool updates, approvals, and questions into AI SDK UIMessageChunks', async () => {
    let pollCalls = 0;
    const api: BrowserChatTransportApi = {
      browserWorkAgentRun: vi.fn(async () => ({
        run_id: 'run_1',
        session_id: 'sess_1',
        status: 'running' as const,
      })),
      browserWorkAgentPoll: vi.fn(async () => {
        pollCalls += 1;
        if (pollCalls === 1) {
          return {
            run: {
              run_id: 'run_1',
              context_id: 'browser-work:main',
              owner_id: 'builtin.browser-work',
              profile: 'browser-work' as const,
              session_id: 'sess_1',
              status: 'running' as const,
              started_at: '2026-12-25T04:00:00.000Z',
              pending_capability_approval: {
                id: 'appr_1',
                capability: 'browser',
                capability_version: 1,
                capability_label: '代劳浏览器',
                method: 'act',
                method_label: '点击「确认提交」',
                risk: 'write' as const,
                risk_tier: 'external' as const,
                allow_for_run_eligible: false,
                arguments: { action: 'click', target: '确认提交' },
              },
            },
            events: [
              {
                cursor: 1,
                run_id: 'run_1',
                session_id: 'sess_1',
                created_at: '2026-12-25T04:00:01.000Z',
                type: 'browser_subagent.progress' as const,
                payload: { phase: 'step', label: '点击「接口文档」' },
              },
            ],
            next_cursor: 1,
          };
        }
        return {
          run: {
            run_id: 'run_1',
            context_id: 'browser-work:main',
            owner_id: 'builtin.browser-work',
            profile: 'browser-work' as const,
            session_id: 'sess_1',
            status: 'completed' as const,
            started_at: '2026-12-25T04:00:00.000Z',
            completed_at: '2026-12-25T04:00:04.000Z',
          },
          events: [
            {
              cursor: 2,
              run_id: 'run_1',
              session_id: 'sess_1',
              created_at: '2026-12-25T04:00:03.000Z',
              type: 'assistant.delta' as const,
              payload: { delta: '**消息推送配置说明**\n\n[打开官方文档](https://developer.work.weixin.qq.com/document/path/91770)' },
            },
          ],
          next_cursor: 2,
        };
      }),
      browserWorkAgentCancel: vi.fn(async () => ({
        run_id: 'run_1',
        context_id: 'browser-work:main',
        owner_id: 'builtin.browser-work',
        profile: 'browser-work' as const,
        session_id: 'sess_1',
        status: 'cancelled' as const,
        started_at: '2026-12-25T04:00:00.000Z',
      })),
      browserWorkGetState: vi.fn(async () => ({
        composer: { visible: true, expanded: false, activeSessionId: 'sess_1', activeRunId: null },
        agentActivity: { runId: null, stepLabel: '', stepCount: 0, paused: false, status: 'idle' },
      })) as unknown as BrowserChatTransportApi['browserWorkGetState'],
    };

    const approvalEvents: Array<string | null> = [];
    const stepLabels: string[] = [];
    const transport = new ElectronBrowserChatTransport({
      api,
      getSessionId: () => '',
      onPendingApprovalChange: (pending) => approvalEvents.push(pending?.approval.id ?? null),
      onStepsChange: (_steps, label) => {
        if (label) stepLabels.push(label);
      },
    });

    const stream = await transport.sendMessages({
      trigger: 'submit-message',
      chatId: 'browser-work-chat',
      messageId: undefined,
      messages: [
        {
          id: 'u1',
          role: 'user',
          parts: [{ type: 'text', text: '帮我找机器人文档' }],
        },
      ],
      abortSignal: undefined,
    });

    const chunks = await collectChunks(stream);
    const textDeltas = chunks
      .filter((c): c is { type: 'text-delta'; id: string; delta: string } => c.type === 'text-delta')
      .map((c) => c.delta)
      .join('');

    expect(textDeltas).toContain('**消息推送配置说明**');
    expect(textDeltas).toContain('https://developer.work.weixin.qq.com/document/path/91770');
    expect(approvalEvents).toEqual(['appr_1', null]);
    expect(stepLabels).toContain('点击「接口文档」');
    expect(chunks.some((c) => c.type === 'finish')).toBe(true);
  });

  it('reconnects seamlessly to an active run after view switch or overlay reload', async () => {
    const api: BrowserChatTransportApi = {
      browserWorkAgentRun: vi.fn(),
      browserWorkAgentPoll: vi.fn(async () => ({
        run: {
          run_id: 'run_resume',
          context_id: 'browser-work:main',
          owner_id: 'builtin.browser-work',
          profile: 'browser-work' as const,
          session_id: 'sess_resume',
          status: 'completed' as const,
          started_at: '2026-12-25T04:00:00.000Z',
          completed_at: '2026-12-25T04:00:02.000Z',
        },
        events: [
          {
            cursor: 1,
            run_id: 'run_resume',
            session_id: 'sess_resume',
            created_at: '2026-12-25T04:00:02.000Z',
            type: 'assistant.message' as const,
            payload: { text: '已恢复并完成任务。' },
          },
        ],
        next_cursor: 1,
      })),
      browserWorkAgentCancel: vi.fn(),
      browserWorkGetState: vi.fn(async () => ({
        composer: {
          visible: true,
          expanded: false,
          activeSessionId: 'sess_resume',
          activeRunId: 'run_resume',
        },
        agentActivity: { runId: 'run_resume', stepLabel: '点击「文档」', stepCount: 2, paused: false, status: 'running' },
      })) as unknown as BrowserChatTransportApi['browserWorkGetState'],
    };

    const transport = new ElectronBrowserChatTransport({
      api,
      getSessionId: () => 'sess_resume',
    });

    const resumed = await transport.reconnectToStream();
    expect(resumed).not.toBeNull();
    const chunks = await collectChunks(resumed!);
    const textDeltas = chunks
      .filter((c): c is { type: 'text-delta'; id: string; delta: string } => c.type === 'text-delta')
      .map((c) => c.delta)
      .join('');
    expect(textDeltas).toBe('已恢复并完成任务。');
  });
});

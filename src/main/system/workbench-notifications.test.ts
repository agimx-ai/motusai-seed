import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { Notification } from 'electron';
import type { BuiltinAgentRunState } from '../../shared/agent-runtime';
import type { SeedLocale, SeedNotificationPreferences } from '../../shared/contracts';
import {
  formatNotificationSummary,
  WorkbenchNotifications,
  type WorkbenchNotificationPayload,
  type WorkbenchNotificationTarget,
} from './workbench-notifications';

class FakeNotification extends EventEmitter {
  show = vi.fn();
  close = vi.fn();
  constructor(readonly options: WorkbenchNotificationPayload) {
    super();
  }
}

function makeHarness(overrides?: {
  preferences?: Partial<SeedNotificationPreferences>;
  locale?: SeedLocale;
  focused?: boolean;
  supported?: boolean;
  appName?: string;
  withReply?: boolean;
}) {
  const created: FakeNotification[] = [];
  const activated: WorkbenchNotificationTarget[] = [];
  const replies: Array<{ target: WorkbenchNotificationTarget; text: string; sessionId: string }> = [];
  const badgeCounts: number[] = [];
  let attentionCount = 0;
  let prefs: SeedNotificationPreferences = {
    assistantCompletion: 'unfocused',
    assistantQuestion: true,
    homeReminders: 'always',
    workmateMessages: 'all',
    workmateReceipts: true,
    browserHandover: true,
    badgeEnabled: true,
    sound: 'default',
    ...overrides?.preferences,
  };
  let locale: SeedLocale = overrides?.locale ?? 'zh-CN';
  let focused = overrides?.focused ?? false;
  let supported = overrides?.supported ?? true;

  const service = new WorkbenchNotifications({
    getPreferences: () => prefs,
    getLocale: () => locale,
    isWindowFocused: () => focused,
    resolveAppName: vi.fn(async (appId: string) =>
      overrides && 'appName' in overrides ? overrides.appName : `App-${appId}`,
    ),
    activate: (target) => activated.push(target),
    ...(overrides?.withReply
      ? {
          reply: vi.fn(async (target: WorkbenchNotificationTarget, text: string, sessionId: string) => {
            replies.push({ target, text, sessionId });
          }),
        }
      : {}),
    isSupported: () => supported,
    setBadgeCount: (count) => badgeCounts.push(count),
    requestAttention: () => {
      attentionCount += 1;
    },
    createNotification: (options) => {
      const notification = new FakeNotification(options);
      created.push(notification);
      return notification as unknown as Notification;
    },
  });

  return {
    service,
    created,
    activated,
    replies,
    badgeCounts,
    getAttentionCount: () => attentionCount,
    setPrefs: (next: Partial<SeedNotificationPreferences>) => {
      prefs = { ...prefs, ...next };
    },
    setLocale: (next: SeedLocale) => {
      locale = next;
    },
    setFocused: (next: boolean) => {
      focused = next;
    },
    setSupported: (next: boolean) => {
      supported = next;
    },
  };
}

function makeRun(overrides?: Partial<BuiltinAgentRunState>): BuiltinAgentRunState {
  return {
    run_id: 'run-1',
    context_id: 'workbench-build:app-1',
    session_id: 'sess-1',
    owner_id: 'builtin.workbench',
    profile: 'workbench-build',
    status: 'completed',
    started_at: '2026-12-02T00:00:00.000Z',
    completed_at: '2026-12-02T00:00:05.000Z',
    ...overrides,
  };
}

describe('formatNotificationSummary', () => {
  it('cleans Markdown formatting into concise plain prose', () => {
    const raw = [
      '## 排查结果',
      '',
      '- **原因**：在 `App.tsx` 中增加了 [路由处理](https://example.com)',
      '> 补充说明',
      '```ts',
      'const ok = true;',
      '```',
    ].join('\n');

    expect(formatNotificationSummary(raw, '已完成处理')).toBe(
      '排查结果 原因：在 App.tsx 中增加了 路由处理 补充说明 const ok = true;',
    );
    expect(formatNotificationSummary('   \n  ', '已完成处理')).toBe('已完成处理');
  });
});

describe('WorkbenchNotifications', () => {
  it('respects assistantCompletion modes with concise titles, real summaries, and inline reply options', async () => {
    const h = makeHarness({ focused: true, withReply: true });

    h.setPrefs({ assistantCompletion: 'never' });
    await h.service.handleRunChanged('builtin.workbench', makeRun({ run_id: 'run-never' }));
    expect(h.created).toHaveLength(0);

    h.setPrefs({ assistantCompletion: 'unfocused' });
    await h.service.handleRunChanged('builtin.workbench', makeRun({ run_id: 'run-unfocused-skip' }));
    expect(h.created).toHaveLength(0);

    h.setFocused(false);
    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({ run_id: 'run-unfocused-send', summary: '**已完成**列表筛选与导出功能。' }),
    );
    expect(h.created).toHaveLength(1);
    expect(h.created[0]!.options).toEqual({
      title: 'App-app-1 · 构建助手',
      body: '已完成列表筛选与导出功能。',
      silent: false,
      hasReply: true,
      replyPlaceholder: '回复消息…',
    });

    h.setFocused(true);
    h.setLocale('en-US');
    h.setPrefs({ assistantCompletion: 'always', sound: 'silent' });
    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({
        run_id: 'run-always-copilot',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-2',
      }),
    );
    expect(h.created).toHaveLength(2);
    expect(h.created[1]!.options).toEqual({
      title: 'App-app-2 · Assistant',
      body: 'Finished',
      silent: true,
      hasReply: true,
      replyPlaceholder: 'Reply...',
    });
  });

  it('sends failure notifications without inline reply and ignores cancelled runs', async () => {
    const h = makeHarness({ focused: false, withReply: true });

    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({
        run_id: 'run-failed-1',
        status: 'failed',
        error: 'Build failed:\n  syntax error on line 42',
      }),
    );
    expect(h.created).toHaveLength(1);
    expect(h.created[0]!.options).toEqual({
      title: 'App-app-1 · 构建助手执行失败',
      body: 'Build failed: syntax error on line 42',
      silent: false,
    });
    expect(h.created[0]!.options.hasReply).toBeUndefined();

    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({
        run_id: 'run-cancelled-1',
        status: 'cancelled',
      }),
    );
    expect(h.created).toHaveLength(1);

    h.setPrefs({ assistantCompletion: 'never' });
    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({
        run_id: 'run-failed-never',
        status: 'failed',
        error: 'ignored',
      }),
    );
    expect(h.created).toHaveLength(1);
  });

  it('sends pending_question notifications only when enabled and unfocused, without inline reply', async () => {
    const h = makeHarness({ focused: false, locale: 'en-US', withReply: true });
    const questionRun = makeRun({
      run_id: 'run-q-1',
      status: 'running',
      completed_at: undefined,
      pending_question: {
        question_id: 'q-1',
        run_id: 'run-q-1',
        title: 'Choose layout style',
        questions: [{ id: '1', question: 'Compact or spacious?', options: [{ label: 'Compact' }] }],
        created_at: '2026-12-02T00:00:02.000Z',
      },
    });

    await h.service.handleRunChanged('builtin.workbench', questionRun);
    await h.service.handleRunChanged('builtin.workbench', questionRun);
    expect(h.created).toHaveLength(1);
    expect(h.created[0]!.options).toEqual({
      title: 'App-app-1 · Builder needs your input',
      body: 'Choose layout style',
      silent: false,
    });
    expect(h.created[0]!.options.hasReply).toBeUndefined();

    h.setFocused(true);
    await h.service.handleRunChanged('builtin.workbench', {
      ...questionRun,
      pending_question: { ...questionRun.pending_question!, question_id: 'q-2' },
    });
    expect(h.created).toHaveLength(1);

    h.setFocused(false);
    h.setPrefs({ assistantQuestion: false });
    await h.service.handleRunChanged('builtin.workbench', {
      ...questionRun,
      pending_question: { ...questionRun.pending_question!, question_id: 'q-3' },
    });
    expect(h.created).toHaveLength(1);
  });

  it('routes both legacy and event-object inline reply payloads and ignores blank replies', async () => {
    const h = makeHarness({ focused: false, withReply: true });

    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({
        run_id: 'run-reply-1',
        session_id: 'sess-reply-1',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-10',
        summary: '第一轮分析完成',
      }),
    );
    h.created[0]!.emit('reply', {}, '  把列表改成按时间倒序  ');
    expect(h.replies).toEqual([
      {
        target: { destination: 'workbench', appId: 'app-10', profile: 'workbench-copilot' },
        text: '把列表改成按时间倒序',
        sessionId: 'sess-reply-1',
      },
    ]);

    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({
        run_id: 'run-reply-2',
        session_id: 'sess-reply-2',
        profile: 'workbench-build',
        context_id: 'workbench-build:app-11',
        summary: '构建完成',
      }),
    );
    h.created[1]!.emit('reply', { reply: '补充导出 CSV' });
    expect(h.replies).toHaveLength(2);
    expect(h.replies[1]).toEqual({
      target: { destination: 'workbench', appId: 'app-11', profile: 'workbench-build' },
      text: '补充导出 CSV',
      sessionId: 'sess-reply-2',
    });

    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({ run_id: 'run-reply-blank', context_id: 'workbench-build:app-12', summary: 'done' }),
    );
    h.created[2]!.emit('reply', {}, '   ');
    expect(h.replies).toHaveLength(2);
  });

  it('ignores non-workbench owners and non-workbench profiles', async () => {
    const h = makeHarness({ focused: false });
    await h.service.handleRunChanged('other.owner', makeRun({ run_id: 'r-other' }));
    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({ run_id: 'r-general', profile: 'general', context_id: 'general:1' }),
    );
    expect(h.created).toHaveLength(0);
  });

  it('activates the target workbench app and profile on notification click and clears active notifications', async () => {
    const h = makeHarness({ focused: false });
    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({
        run_id: 'run-click',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-42',
      }),
    );
    expect(h.created).toHaveLength(1);
    h.created[0]!.emit('click');
    expect(h.activated).toEqual([
      { destination: 'workbench', appId: 'app-42', profile: 'workbench-copilot' },
    ]);

    await h.service.handleRunChanged('builtin.workbench', makeRun({ run_id: 'run-clear' }));
    expect(h.created).toHaveLength(2);
    h.service.clear();
    expect(h.created[1]!.close).toHaveBeenCalledOnce();
    expect(h.badgeCounts.at(-1)).toBe(0);
  });

  it('increments unread badge and requests attention only for unfocused pending_question events and clears on focus', async () => {
    const h = makeHarness({ focused: false, supported: false });
    const q1 = makeRun({
      run_id: 'run-badge-1',
      context_id: 'workbench-build:app-1',
      status: 'running',
      completed_at: undefined,
      pending_question: {
        question_id: 'bq-1',
        run_id: 'run-badge-1',
        title: '确认字段',
        questions: [{ id: '1', question: '请选择', options: [{ label: 'A' }] }],
        created_at: '2026-12-02T00:00:02.000Z',
      },
    });
    const q2 = makeRun({
      run_id: 'run-badge-2',
      profile: 'workbench-copilot',
      context_id: 'workbench-copilot:app-2',
      status: 'running',
      completed_at: undefined,
      pending_question: {
        question_id: 'bq-2',
        run_id: 'run-badge-2',
        title: '继续分析吗',
        questions: [{ id: '1', question: '是否继续', options: [{ label: '是' }] }],
        created_at: '2026-12-02T00:00:03.000Z',
      },
    });

    await h.service.handleRunChanged('builtin.workbench', q1);
    await h.service.handleRunChanged('builtin.workbench', q1);
    await h.service.handleRunChanged('builtin.workbench', q2);
    expect(h.badgeCounts).toEqual([1, 2]);
    // Still triggers attention when Notification.isSupported() is false, deduplicated by question_id
    expect(h.getAttentionCount()).toBe(2);

    // Focusing Seed clears unread badge immediately and prevents duplicate 0 writes
    h.setFocused(true);
    h.service.clearUnread();
    h.service.clearUnread();
    expect(h.badgeCounts).toEqual([1, 2, 0]);

    // Focused window receives new question: does NOT increment badge or trigger bounce
    await h.service.handleRunChanged('builtin.workbench', {
      ...q1,
      pending_question: { ...q1.pending_question!, question_id: 'bq-focused' },
    });
    expect(h.badgeCounts).toEqual([1, 2, 0]);
    expect(h.getAttentionCount()).toBe(2);

    // Unfocused with assistantQuestion disabled: neither badge nor attention fires
    h.setFocused(false);
    h.setPrefs({ assistantQuestion: false });
    await h.service.handleRunChanged('builtin.workbench', {
      ...q1,
      pending_question: { ...q1.pending_question!, question_id: 'bq-muted' },
    });
    expect(h.badgeCounts).toEqual([1, 2, 0]);
    expect(h.getAttentionCount()).toBe(2);

    // Re-enabled while unfocused counts cleanly from 1 after previous clearUnread()
    h.setPrefs({ assistantQuestion: true });
    await h.service.handleRunChanged('builtin.workbench', {
      ...q1,
      pending_question: { ...q1.pending_question!, question_id: 'bq-resumed' },
    });
    expect(h.badgeCounts).toEqual([1, 2, 0, 1]);
    expect(h.getAttentionCount()).toBe(3);

    h.service.clear();
    expect(h.badgeCounts.at(-1)).toBe(0);
  });

  it('increments unread badge without bounce for unfocused completion/failure notifications and skips badge when focused', async () => {
    const h = makeHarness({ focused: false, preferences: { assistantCompletion: 'unfocused' } });

    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({ run_id: 'run-done-unfocused', context_id: 'workbench-build:app-1', status: 'completed' }),
    );
    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({ run_id: 'run-fail-unfocused', context_id: 'workbench-build:app-2', status: 'failed', error: 'timeout' }),
    );
    expect(h.badgeCounts).toEqual([1, 2]);
    expect(h.getAttentionCount()).toBe(0);
    expect(h.created).toHaveLength(2);

    // Focused + assistantCompletion === 'always': shows OS notification, does NOT increment badge
    h.setFocused(true);
    h.service.clearUnread();
    h.setPrefs({ assistantCompletion: 'always' });
    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({ run_id: 'run-done-focused', context_id: 'workbench-build:app-3', status: 'completed' }),
    );
    expect(h.created).toHaveLength(3);
    expect(h.badgeCounts).toEqual([1, 2, 0]);
    expect(h.getAttentionCount()).toBe(0);

    // Unfocused + assistantCompletion === 'never': neither notification nor badge fires
    h.setFocused(false);
    h.setPrefs({ assistantCompletion: 'never' });
    await h.service.handleRunChanged(
      'builtin.workbench',
      makeRun({ run_id: 'run-done-never', context_id: 'workbench-build:app-4', status: 'completed' }),
    );
    expect(h.created).toHaveLength(3);
    expect(h.badgeCounts).toEqual([1, 2, 0]);
  });

  it('dispatches deduplicated unfocused OS notification and badge for pending_capability_approval', async () => {
    const h = makeHarness({ focused: false });
    const approvalRun = makeRun({
      run_id: 'run-approval-1',
      profile: 'workbench-copilot',
      context_id: 'workbench-copilot:app-1',
      status: 'running',
      completed_at: undefined,
      pending_capability_approval: {
        id: 'app-req-1',
        provider_plugin_id: 'com.motusai.seed.email',
        capability: 'email',
        capability_version: 1,
        capability_label: '企业邮箱',
        method: 'send',
        method_label: 'send',
        display_name: { en_US: 'Send Email', zh_Hans: '发送邮件' },
        risk: 'write',
        arguments: { to: 'boss@example.com' },
      },
    });

    await h.service.handleRunChanged('builtin.workbench', approvalRun);
    await h.service.handleRunChanged('builtin.workbench', approvalRun);
    expect(h.created).toHaveLength(1);
    expect(h.created[0]!.options).toMatchObject({
      title: 'App-app-1 · 业务助手等待你审批操作',
      body: '企业邮箱 · 发送邮件',
    });
    expect(h.badgeCounts).toEqual([1]);
    expect(h.getAttentionCount()).toBe(1);
  });
});

import { EventEmitter } from 'node:events';
import type { Notification } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import type { BrowserHandoverState } from '../../shared/browser-work';
import type {
  SeedAppNavigationTarget,
  SeedLocale,
  SeedNotificationPreferences,
} from '../../shared/contracts';
import type { HomeSignalCard } from '../../shared/home-contracts';
import type { WorkmateRoom } from '../../shared/workmate-contracts';
import { AppNotifications, type AppNotificationPayload } from './app-notifications';

class FakeNotification extends EventEmitter {
  readonly show = vi.fn();
  readonly close = vi.fn();
  constructor(readonly options: AppNotificationPayload) {
    super();
  }
}

function makeRoom(overrides: Partial<WorkmateRoom> = {}): WorkmateRoom {
  return {
    id: overrides.id ?? 'room-1',
    scope: 'internal',
    title: overrides.title ?? '生产交期风险追踪',
    subtitle: '',
    org_id: 'org-1',
    last_seq: overrides.last_seq ?? 1,
    last_read_seq: overrides.last_read_seq ?? 1,
    unread_count: overrides.unread_count ?? 0,
    pending_receipt_count: overrides.pending_receipt_count ?? 0,
    last_message_preview: overrides.last_message_preview ?? '你好',
    last_message_at: '2026-12-21T10:00:00.000Z',
    members: [],
    created_at: '2026-12-21T09:00:00.000Z',
    updated_at: '2026-12-21T10:00:00.000Z',
  };
}

function makeCard(overrides: Partial<HomeSignalCard> = {}): HomeSignalCard {
  return {
    id: overrides.id ?? 'automation:card-1',
    source_kind: 'automation',
    signal_key: 'automation:task-1',
    mode: 'execution',
    severity: 'normal',
    title: overrides.title ?? '开会提醒（5 分钟后）',
    summary: overrides.summary ?? '⏰ 小黑提醒：您 16:26 设置的提醒到点了，该去开会了。',
    detail_markdown: overrides.detail_markdown ?? '该去开会了',
    source_label: '小黑定时巡检',
    certainty: 'computed',
    actions: [],
    updated_at: '2026-12-21T10:00:00.000Z',
  };
}

function createHarness(overrides?: {
  preferences?: Partial<SeedNotificationPreferences>;
  locale?: SeedLocale;
  focused?: boolean;
  userName?: string;
  checkMention?: (room: WorkmateRoom, sinceSeq: number) => Promise<boolean>;
}) {
  const created: FakeNotification[] = [];
  const activated: SeedAppNavigationTarget[] = [];
  const badgeCounts: number[] = [];
  let bounceCount = 0;
  let focused = overrides?.focused ?? false;
  let locale: SeedLocale = overrides?.locale ?? 'zh-CN';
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

  const service = new AppNotifications({
    getPreferences: () => prefs,
    getLocale: () => locale,
    isWindowFocused: () => focused,
    getCurrentUserName: () => overrides?.userName ?? 'Yeuolir',
    checkRoomMentionsCurrentUser: overrides?.checkMention,
    activate: (target) => activated.push(target),
    setBadgeCount: (count) => badgeCounts.push(count),
    requestAttention: () => {
      bounceCount += 1;
    },
    isSupported: () => true,
    createNotification: (payload) => {
      const n = new FakeNotification(payload);
      created.push(n);
      return n as unknown as Notification;
    },
  });

  return {
    service,
    created,
    activated,
    badgeCounts,
    getBounceCount: () => bounceCount,
    setFocused: (next: boolean) => {
      focused = next;
    },
    setLocale: (next: SeedLocale) => {
      locale = next;
    },
    setPrefs: (patch: Partial<SeedNotificationPreferences>) => {
      prefs = { ...prefs, ...patch };
      service.syncPreferences();
    },
  };
}

describe('AppNotifications', () => {
  it('aggregates badge counts across home, workmate, and assistant and honors badgeEnabled', async () => {
    const h = createHarness();
    h.service.setHomeUnread(2);
    expect(h.badgeCounts.at(-1)).toBe(2);

    h.service.setAssistantUnread(1);
    expect(h.badgeCounts.at(-1)).toBe(3);

    await h.service.syncWorkmateRooms([
      makeRoom({ id: 'r1', unread_count: 2, pending_receipt_count: 1 }),
    ]);
    expect(h.badgeCounts.at(-1)).toBe(6);

    // Turning badge off clears Dock badge immediately; turning back on restores total
    h.setPrefs({ badgeEnabled: false });
    expect(h.badgeCounts.at(-1)).toBe(0);

    h.setPrefs({ badgeEnabled: true });
    expect(h.badgeCounts.at(-1)).toBe(6);

    // Clearing assistant unread on window focus preserves home + workmate counts
    h.service.setAssistantUnread(0);
    expect(h.badgeCounts.at(-1)).toBe(5);
  });

  it('sends Home reminder notification, bounces Dock when unfocused, and navigates to home on click', () => {
    const h = createHarness({ focused: false });
    h.service.notifyHomeReminder(makeCard(), 1);

    expect(h.created).toHaveLength(1);
    expect(h.created[0]?.options.title).toBe('小黑提醒 · 开会提醒（5 分钟后）');
    expect(h.created[0]?.options.silent).toBe(false);
    expect(h.getBounceCount()).toBe(1);
    expect(h.badgeCounts.at(-1)).toBe(1);

    h.created[0]?.emit('click');
    expect(h.activated).toEqual([{ destination: 'home', signalId: 'automation:card-1' }]);

    // Focused with homeReminders='always' still sends OS banner, but does NOT bounce Dock
    h.setFocused(true);
    h.service.notifyHomeReminder(makeCard({ id: 'automation:card-2', title: '小黑每日早报' }), 2);
    expect(h.created).toHaveLength(2);
    expect(h.created[1]?.options.title).toBe('小黑每日早报');
    expect(h.getBounceCount()).toBe(1);

    // Focused with homeReminders='unfocused' skips OS banner
    h.setPrefs({ homeReminders: 'unfocused' });
    h.service.notifyHomeReminder(makeCard({ id: 'automation:card-3' }), 3);
    expect(h.created).toHaveLength(2);
  });

  it('seeds Workmate baseline silently on startup, then notifies on new messages and bounces on receipts', async () => {
    const h = createHarness({ focused: false });

    // Initial load: updates badge without popping historical notifications
    await h.service.syncWorkmateRooms([
      makeRoom({ id: 'r1', last_seq: 5, unread_count: 2, pending_receipt_count: 0 }),
    ]);
    expect(h.created).toHaveLength(0);
    expect(h.badgeCounts.at(-1)).toBe(2);

    // New message arrives while unfocused -> OS notification without Dock bounce
    await h.service.syncWorkmateRooms([
      makeRoom({
        id: 'r1',
        last_seq: 6,
        unread_count: 3,
        pending_receipt_count: 0,
        last_message_preview: '张三: 帮我看一下 MO-26041',
      }),
    ]);
    expect(h.created).toHaveLength(1);
    expect(h.created[0]?.options.title).toBe('生产交期风险追踪');
    expect(h.created[0]?.options.body).toContain('帮我看一下 MO-26041');
    expect(h.getBounceCount()).toBe(0);

    // Click navigates straight to the target Workmate room
    h.created[0]?.emit('click');
    expect(h.activated).toEqual([{ destination: 'workmate', roomId: 'r1' }]);

    // New pending confirmation receipt -> OS notification WITH Dock bounce
    await h.service.syncWorkmateRooms([
      makeRoom({
        id: 'r1',
        last_seq: 7,
        unread_count: 4,
        pending_receipt_count: 1,
        last_message_preview: '生产交期风险追踪: 已发起变更回执',
      }),
    ]);
    expect(h.created).toHaveLength(2);
    expect(h.created[1]?.options.title).toBe('待确认回执 · 生产交期风险追踪');
    expect(h.getBounceCount()).toBe(1);
  });

  it('respects workmateMessages="mentions_only" and resets state cleanly on sign-out', async () => {
    const checkMention = vi.fn(async () => false);
    const h = createHarness({
      focused: false,
      preferences: { workmateMessages: 'mentions_only' },
      checkMention,
    });

    await h.service.syncWorkmateRooms([makeRoom({ id: 'r1', last_seq: 1, unread_count: 0 })]);

    // Non-mention message is skipped
    await h.service.syncWorkmateRooms([
      makeRoom({ id: 'r1', last_seq: 2, unread_count: 1, last_message_preview: '李四: 大家好' }),
    ]);
    expect(checkMention).toHaveBeenCalledOnce();
    expect(h.created).toHaveLength(0);

    // Direct @mention triggers notification
    await h.service.syncWorkmateRooms([
      makeRoom({
        id: 'r1',
        last_seq: 3,
        unread_count: 2,
        last_message_preview: '李四: @Yeuolir 确认下交期',
      }),
    ]);
    expect(h.created).toHaveLength(1);

    h.service.resetWorkmateState();
    expect(h.badgeCounts.at(-1)).toBe(0);
  });

  it('notifies and bounces Dock on Delegate browser handover, navigates to target tab on click, and clears on resolve', () => {
    const h = createHarness({ focused: false });
    const handover: BrowserHandoverState = {
      id: 'ho_login_1',
      tabId: 'tab_afu_1',
      reason: 'login',
      message: '运行「AFU 发货抓取」需要先完成网页登录，登录后将自动继续。',
      url: 'http://192.168.2.58:18292/login',
      createdAt: '2026-12-28T03:00:00.000Z',
    };

    // Unfocused window -> fires OS notification, bounces Dock, increments badge
    h.service.syncBrowserHandover(handover, { isDelegateVisible: false });
    expect(h.created).toHaveLength(1);
    expect(h.created[0]?.options.title).toBe('代劳需人工接管 · 网页登录');
    expect(h.created[0]?.options.body).toContain('需要先完成网页登录');
    expect(h.created[0]?.options.silent).toBe(false);
    expect(h.getBounceCount()).toBe(1);
    expect(h.badgeCounts.at(-1)).toBe(1);

    // Repeated state broadcasts for the same handover id do not duplicate notifications
    h.service.syncBrowserHandover(handover, { isDelegateVisible: false });
    expect(h.created).toHaveLength(1);

    // Clicking notification activates main window and navigates straight to Delegate target tab
    h.created[0]?.emit('click');
    expect(h.activated).toEqual([{ destination: 'browser-work', tabId: 'tab_afu_1' }]);

    // Resolving handover clears badge cleanly
    h.service.syncBrowserHandover(null, { isDelegateVisible: true });
    expect(h.badgeCounts.at(-1)).toBe(0);

    // Focused window while user is on another view (e.g. Home/Workbench) -> notifies WITHOUT Dock bounce
    h.setFocused(true);
    const captchaHandover: BrowserHandoverState = {
      ...handover,
      id: 'ho_captcha_2',
      reason: 'captcha',
      message: '请完成滑块验证后继续。',
    };
    h.service.syncBrowserHandover(captchaHandover, { isDelegateVisible: false });
    expect(h.created).toHaveLength(2);
    expect(h.created[1]?.options.title).toBe('代劳需人工接管 · 安全验证');
    expect(h.getBounceCount()).toBe(1);
    expect(h.badgeCounts.at(-1)).toBe(1);

    // Completing handover automatically closes lingering active OS notification
    h.service.syncBrowserHandover(null, { isDelegateVisible: true });
    expect(h.created[1]?.close).toHaveBeenCalledTimes(1);
    expect(h.badgeCounts.at(-1)).toBe(0);

    // Focused AND actively looking at Delegate page -> suppresses redundant OS banner while keeping badge synced
    h.service.syncBrowserHandover(
      { ...handover, id: 'ho_viewing_3', reason: 'two_factor' },
      { isDelegateVisible: true },
    );
    expect(h.created).toHaveLength(2);
    expect(h.badgeCounts.at(-1)).toBe(1);

    // Preference opt-out suppresses OS banners even when unfocused
    h.setFocused(false);
    h.setPrefs({ browserHandover: false });
    h.service.syncBrowserHandover(
      { ...handover, id: 'ho_disabled_4', reason: 'payment' },
      { isDelegateVisible: false },
    );
    expect(h.created).toHaveLength(2);
  });
});

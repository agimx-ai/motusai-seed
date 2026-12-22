import { Notification } from 'electron';
import type { SeedAppNavigationTarget, SeedLocale, SeedNotificationPreferences } from '../../shared/contracts';
import type { HomeSignalCard } from '../../shared/home-contracts';
import type { WorkmateRoom } from '../../shared/workmate-contracts';
import { formatNotificationSummary } from './workbench-notifications';

export type AppNotificationPayload = {
  title: string;
  body: string;
  silent: boolean;
};

export type AppNotificationsDeps = {
  getPreferences: () => SeedNotificationPreferences;
  getLocale: () => SeedLocale;
  isWindowFocused: () => boolean;
  getCurrentUserName?: () => string | undefined;
  checkRoomMentionsCurrentUser?: (room: WorkmateRoom, sinceSeq: number) => Promise<boolean>;
  activate: (target: SeedAppNavigationTarget) => void;
  setBadgeCount: (count: number) => void;
  requestAttention: () => void;
  onError?: (message: string) => void;
  isSupported?: () => boolean;
  createNotification?: (options: AppNotificationPayload) => Notification;
};

type WorkmateRoomBaseline = {
  lastSeq: number;
  pendingReceiptCount: number;
};

const MAX_DEDUP_IDS = 500;
const MAX_BODY_LENGTH = 140;

function rememberBounded(set: Set<string>, id: string): void {
  if (set.has(id)) return;
  if (set.size >= MAX_DEDUP_IDS) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(id);
}

/**
 * Coordinates OS native notifications, Dock bounce, and unified Dock / taskbar
 * badge counts across:
 * 1) Xiaohei (Home) scheduled reminders & proactive patrol cards
 * 2) Workmate IM new messages & pending confirmation receipts
 * 3) Workbench assistant unfocused unread counts (forwarded from WorkbenchNotifications)
 */
export class AppNotifications {
  private readonly active = new Set<Notification>();
  private readonly notifiedHomeCards = new Set<string>();
  private readonly workmateBaselines = new Map<string, WorkmateRoomBaseline>();
  private workmateBaselineInitialized = false;
  private assistantUnread = 0;
  private homeUnread = 0;
  private workmateUnread = 0;
  private disposed = false;

  constructor(private readonly deps: AppNotificationsDeps) {}

  private supported(): boolean {
    return this.deps.isSupported ? this.deps.isSupported() : Notification.isSupported();
  }

  private syncBadge(): void {
    if (this.disposed) return;
    const prefs = this.deps.getPreferences();
    if (!prefs.badgeEnabled) {
      this.deps.setBadgeCount(0);
      return;
    }
    const total =
      Math.max(0, Math.floor(this.assistantUnread)) +
      Math.max(0, Math.floor(this.homeUnread)) +
      Math.max(0, Math.floor(this.workmateUnread));
    this.deps.setBadgeCount(total);
  }

  setAssistantUnread(count: number): void {
    this.assistantUnread = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    this.syncBadge();
  }

  setHomeUnread(count: number): void {
    this.homeUnread = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    this.syncBadge();
  }

  setWorkmateUnread(count: number): void {
    this.workmateUnread = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
    this.syncBadge();
  }

  syncPreferences(): void {
    this.syncBadge();
  }

  resetWorkmateState(): void {
    this.workmateBaselines.clear();
    this.workmateBaselineInitialized = false;
    this.workmateUnread = 0;
    this.syncBadge();
  }

  private show(payload: AppNotificationPayload, target: SeedAppNavigationTarget): void {
    if (this.disposed || !this.supported()) return;
    let notification: Notification;
    try {
      notification = this.deps.createNotification
        ? this.deps.createNotification(payload)
        : new Notification(payload);
    } catch (error) {
      this.deps.onError?.(error instanceof Error ? error.message : String(error));
      return;
    }

    this.active.add(notification);
    const cleanup = () => {
      notification.removeAllListeners();
      this.active.delete(notification);
    };

    notification.on('click', () => {
      if (this.disposed) return;
      this.deps.activate(target);
      cleanup();
    });
    notification.on('close', cleanup);
    notification.on('failed', (_event, reason) => {
      this.deps.onError?.(String(reason));
      cleanup();
    });

    try {
      notification.show();
    } catch (error) {
      this.deps.onError?.(error instanceof Error ? error.message : String(error));
      cleanup();
    }
  }

  /**
   * Fires when PersonalScheduler surfaces a new non-silent reminder or patrol card.
   */
  notifyHomeReminder(card: HomeSignalCard, activeCardCount?: number): void {
    if (this.disposed) return;
    if (activeCardCount !== undefined) {
      this.homeUnread = Math.max(0, Math.floor(activeCardCount));
      this.syncBadge();
    }

    const prefs = this.deps.getPreferences();
    const focused = this.deps.isWindowFocused();
    if (prefs.homeReminders === 'never') return;
    if (prefs.homeReminders === 'unfocused' && focused) return;
    if (this.notifiedHomeCards.has(card.id)) return;
    rememberBounded(this.notifiedHomeCards, card.id);

    if (!focused) {
      this.deps.requestAttention();
    }

    const locale = this.deps.getLocale();
    const cleanTitle = card.title.trim();
    const title =
      locale === 'en-US'
        ? cleanTitle
          ? /^hey\b/i.test(cleanTitle)
            ? cleanTitle
            : `Hey · ${cleanTitle}`
          : 'Hey Reminder'
        : cleanTitle
          ? cleanTitle.startsWith('小黑')
            ? cleanTitle
            : `小黑提醒 · ${cleanTitle}`
          : '小黑定时提醒';
    const fallbackBody =
      locale === 'en-US' ? 'A scheduled reminder needs your attention' : '你有一条新的定时提醒待查看';
    const body = formatNotificationSummary(card.summary || card.detail_markdown, fallbackBody, MAX_BODY_LENGTH);

    this.show(
      {
        title,
        body,
        silent: prefs.sound === 'silent',
      },
      { destination: 'home', signalId: card.id },
    );
  }

  /**
   * Synchronizes Workmate room list into the unified badge count and emits native
   * notifications / Dock bounce for newly arrived messages or confirmation receipts.
   */
  async syncWorkmateRooms(rooms: readonly WorkmateRoom[]): Promise<void> {
    if (this.disposed) return;

    const totalWorkmateUnread = rooms.reduce(
      (sum, room) =>
        sum +
        Math.max(0, Number(room.unread_count) || 0) +
        Math.max(0, Number(room.pending_receipt_count) || 0),
      0,
    );
    this.workmateUnread = totalWorkmateUnread;
    this.syncBadge();

    if (!this.workmateBaselineInitialized) {
      this.workmateBaselineInitialized = true;
      for (const room of rooms) {
        this.workmateBaselines.set(room.id, {
          lastSeq: room.last_seq,
          pendingReceiptCount: room.pending_receipt_count,
        });
      }
      return;
    }

    const prefs = this.deps.getPreferences();
    const focused = this.deps.isWindowFocused();
    const locale = this.deps.getLocale();
    const seenIds = new Set<string>();
    const pendingNotifications: Array<{
      room: WorkmateRoom;
      kind: 'receipt' | 'message';
      prevSeq: number;
    }> = [];

    for (const room of rooms) {
      seenIds.add(room.id);
      const prev = this.workmateBaselines.get(room.id);
      const prevSeq = prev?.lastSeq ?? 0;
      const prevPending = prev?.pendingReceiptCount ?? 0;

      this.workmateBaselines.set(room.id, {
        lastSeq: room.last_seq,
        pendingReceiptCount: room.pending_receipt_count,
      });

      const hasNewReceipt = room.pending_receipt_count > prevPending;
      const hasNewUnreadMessage = room.unread_count > 0 && room.last_seq > prevSeq;

      if (hasNewReceipt) {
        pendingNotifications.push({ room, kind: 'receipt', prevSeq });
      } else if (hasNewUnreadMessage) {
        pendingNotifications.push({ room, kind: 'message', prevSeq });
      }
    }

    for (const id of Array.from(this.workmateBaselines.keys())) {
      if (!seenIds.has(id)) this.workmateBaselines.delete(id);
    }

    if (focused || pendingNotifications.length === 0) return;

    const silent = prefs.sound === 'silent';
    let bounced = false;

    for (const entry of pendingNotifications) {
      if (this.disposed) return;
      const { room, kind, prevSeq } = entry;

      if (kind === 'receipt') {
        if (!prefs.workmateReceipts) continue;
        if (!bounced) {
          bounced = true;
          this.deps.requestAttention();
        }
        const title =
          locale === 'en-US'
            ? `Confirmation needed · ${room.title}`
            : `待确认回执 · ${room.title}`;
        const fallbackBody =
          locale === 'en-US'
            ? 'An agent submitted an action awaiting your confirmation'
            : '有新的待确认变更回执，点击前往处理';
        const body = formatNotificationSummary(room.last_message_preview, fallbackBody, MAX_BODY_LENGTH);
        this.show({ title, body, silent }, { destination: 'workmate', roomId: room.id });
        continue;
      }

      if (prefs.workmateMessages === 'never') continue;

      if (prefs.workmateMessages === 'mentions_only') {
        let mentioned = false;
        const userName = this.deps.getCurrentUserName?.()?.trim();
        if (userName && room.last_message_preview.includes(`@${userName}`)) {
          mentioned = true;
        } else if (this.deps.checkRoomMentionsCurrentUser) {
          try {
            mentioned = await this.deps.checkRoomMentionsCurrentUser(room, prevSeq);
          } catch {
            mentioned = false;
          }
        }
        if (!mentioned) continue;
      }

      const title = room.title.trim() || (locale === 'en-US' ? 'Workmate' : '搭子');
      const fallbackBody = locale === 'en-US' ? 'New message' : '收到一条新消息';
      const body = formatNotificationSummary(room.last_message_preview, fallbackBody, MAX_BODY_LENGTH);
      this.show({ title, body, silent }, { destination: 'workmate', roomId: room.id });
    }
  }

  clear(): void {
    this.disposed = true;
    this.notifiedHomeCards.clear();
    this.workmateBaselines.clear();
    this.workmateBaselineInitialized = false;
    this.assistantUnread = 0;
    this.homeUnread = 0;
    this.workmateUnread = 0;
    this.deps.setBadgeCount(0);
    for (const notification of this.active) {
      notification.removeAllListeners();
      notification.close();
    }
    this.active.clear();
  }
}

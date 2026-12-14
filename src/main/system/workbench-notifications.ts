import { Notification } from 'electron';
import type { BuiltinAgentRunState, WorkbenchAssistantProfile } from '../../shared/agent-runtime';
import type { SeedAppNavigationTarget, SeedLocale, SeedNotificationPreferences } from '../../shared/contracts';

export type WorkbenchNotificationTarget = Extract<SeedAppNavigationTarget, { destination: 'workbench' }>;

export type WorkbenchNotificationPayload = {
  title: string;
  body: string;
  silent: boolean;
  hasReply?: boolean;
  replyPlaceholder?: string;
};

export type WorkbenchNotificationDeps = {
  getPreferences: () => SeedNotificationPreferences;
  getLocale: () => SeedLocale;
  isWindowFocused: () => boolean;
  resolveAppName: (appId: string) => Promise<string | undefined>;
  activate: (target: WorkbenchNotificationTarget) => void;
  reply?: (target: WorkbenchNotificationTarget, text: string, sessionId: string) => void | Promise<void>;
  onError?: (message: string) => void;
  isSupported?: () => boolean;
  createNotification?: (options: WorkbenchNotificationPayload) => Notification;
  setBadgeCount?: (count: number) => void;
  requestAttention?: () => void;
};

const MAX_DEDUP_IDS = 500;
const MAX_BODY_LENGTH = 120;
const MAX_SUMMARY_LENGTH = 200;

function rememberBounded(set: Set<string>, id: string) {
  if (set.has(id)) return;
  if (set.size >= MAX_DEDUP_IDS) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) set.delete(oldest);
  }
  set.add(id);
}

function formatSingleLine(value: string | undefined, fallback: string, maxLength = MAX_BODY_LENGTH): string {
  const normalized = value?.replace(/\s+/g, ' ').trim();
  if (!normalized) return fallback;
  if (normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, maxLength - 1)}…`;
}

export function formatNotificationSummary(
  raw: string | undefined,
  fallback: string,
  maxLength = MAX_SUMMARY_LENGTH,
): string {
  if (!raw?.trim()) return fallback;
  let cleaned = raw
    // Strip fenced code block markers while preserving readable content inside
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, (_match, inner: string) => ` ${inner} `)
    .replace(/```+/g, '')
    // Convert images ![alt](url) -> alt and links [label](url) -> label
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    // Strip inline code backticks
    .replace(/`([^`]+)`/g, '$1');

  cleaned = cleaned
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || /^[-*_]{3,}$/.test(trimmed)) return '';
      return trimmed
        .replace(/^#{1,6}\s+/, '')
        .replace(/^>\s?/, '')
        .replace(/^(?:[-*+]|\d+\.)\s+/, '');
    })
    .filter(Boolean)
    .join(' ')
    // Strip bold/italic/strikethrough delimiters while avoiding snake_case identifiers
    .replace(/(\*\*|__|~~)(.*?)\1/g, '$2')
    .replace(/(^|\s)([*_])(?=\S)(.*?)(?<=\S)\2(?=\s|$|[.,!?;:，。！？；：])/g, '$1$3');

  return formatSingleLine(cleaned, fallback, maxLength);
}

function parseWorkbenchAppId(contextId: string, profile: WorkbenchAssistantProfile): string | undefined {
  const prefix = `${profile}:`;
  const raw = contextId.startsWith(prefix) ? contextId.slice(prefix.length).trim() : '';
  if (!raw || raw === 'global') return undefined;
  return raw;
}

function profileLabel(profile: WorkbenchAssistantProfile, locale: SeedLocale): string {
  if (locale === 'en-US') {
    return profile === 'workbench-build' ? 'Builder' : 'Assistant';
  }
  return profile === 'workbench-build' ? '构建助手' : '业务助手';
}

/**
 * Dispatches native OS notifications for Workbench assistant runs (completion, failure,
 * and interactive question prompts) and routes clicks / inline replies back to the target app.
 */
export class WorkbenchNotifications {
  private readonly notifiedRuns = new Set<string>();
  private readonly notifiedQuestions = new Set<string>();
  private readonly badgedRuns = new Set<string>();
  private readonly badgedQuestions = new Set<string>();
  private readonly active = new Set<Notification>();
  private unreadCount = 0;
  private cleared = false;

  constructor(private readonly deps: WorkbenchNotificationDeps) {}

  private incrementUnread(): void {
    if (this.cleared) return;
    this.unreadCount += 1;
    this.deps.setBadgeCount?.(this.unreadCount);
  }

  clearUnread(): void {
    if (this.unreadCount === 0) return;
    this.unreadCount = 0;
    this.deps.setBadgeCount?.(0);
  }

  private supported(): boolean {
    return this.deps.isSupported ? this.deps.isSupported() : Notification.isSupported();
  }

  private async resolveAppNameBestEffort(appId: string | undefined): Promise<string | undefined> {
    if (!appId) return undefined;
    try {
      const name = await this.deps.resolveAppName(appId);
      const trimmed = name?.trim();
      return trimmed || undefined;
    } catch {
      return undefined;
    }
  }

  private show(
    message: WorkbenchNotificationPayload,
    target: WorkbenchNotificationTarget,
    sessionId: string,
  ) {
    if (this.cleared) return;
    const options: WorkbenchNotificationPayload = {
      title: message.title,
      body: message.body,
      silent: message.silent,
      ...(message.hasReply
        ? {
            hasReply: true,
            ...(message.replyPlaceholder ? { replyPlaceholder: message.replyPlaceholder } : {}),
          }
        : {}),
    };
    let notification: Notification;
    try {
      notification = this.deps.createNotification
        ? this.deps.createNotification(options)
        : new Notification(options);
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
      if (this.cleared) return;
      this.deps.activate(target);
      cleanup();
    });
    if (options.hasReply && this.deps.reply) {
      notification.on('reply', (event, legacyReply) => {
        if (this.cleared) return;
        const eventReply = (event as { reply?: unknown } | undefined)?.reply;
        const rawText =
          typeof legacyReply === 'string' && legacyReply
            ? legacyReply
            : typeof eventReply === 'string'
              ? eventReply
              : '';
        const trimmed = rawText.trim();
        cleanup();
        if (!trimmed) return;
        void Promise.resolve(this.deps.reply?.(target, trimmed, sessionId)).catch((error: unknown) => {
          this.deps.onError?.(error instanceof Error ? error.message : String(error));
        });
      });
    }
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

  async handleRunChanged(ownerId: string, run: BuiltinAgentRunState): Promise<void> {
    if (this.cleared || ownerId !== 'builtin.workbench') return;
    if (run.profile !== 'workbench-build' && run.profile !== 'workbench-copilot') return;

    const profile: WorkbenchAssistantProfile = run.profile;
    const appId = parseWorkbenchAppId(run.context_id, profile);
    const target: WorkbenchNotificationTarget = {
      destination: 'workbench',
      ...(appId ? { appId } : {}),
      profile,
    };

    if (run.status === 'completed' || run.status === 'failed') {
      const prefs = this.deps.getPreferences();
      const focused = this.deps.isWindowFocused();
      if (prefs.assistantCompletion === 'never') return;
      if (prefs.assistantCompletion === 'unfocused' && focused) return;

      if (!focused && !this.badgedRuns.has(run.run_id)) {
        rememberBounded(this.badgedRuns, run.run_id);
        this.incrementUnread();
      }
      if (this.notifiedRuns.has(run.run_id)) return;
      if (!this.supported()) return;

      rememberBounded(this.notifiedRuns, run.run_id);
      const appName = await this.resolveAppNameBestEffort(appId);
      if (this.cleared) return;

      const locale = this.deps.getLocale();
      const role = profileLabel(profile, locale);
      const silent = prefs.sound === 'silent';

      if (run.status === 'completed') {
        const title = appName ? `${appName} · ${role}` : role;
        const fallbackBody = locale === 'en-US' ? 'Finished' : '已完成处理';
        const body = formatNotificationSummary(run.summary, fallbackBody, MAX_SUMMARY_LENGTH);
        const canReply = Boolean(this.deps.reply && appId);
        this.show(
          {
            title,
            body,
            silent,
            ...(canReply
              ? {
                  hasReply: true,
                  replyPlaceholder: locale === 'en-US' ? 'Reply...' : '回复消息…',
                }
              : {}),
          },
          target,
          run.session_id,
        );
        return;
      }

      const title =
        locale === 'en-US'
          ? appName
            ? `${appName} · ${role} failed`
            : `${role} failed`
          : appName
            ? `${appName} · ${role}执行失败`
            : `${role}执行失败`;
      const fallbackBody =
        locale === 'en-US' ? 'Click to open the workspace and view details' : '点击返回工作台查看详情';
      const body = formatSingleLine(run.error, fallbackBody);
      this.show({ title, body, silent }, target, run.session_id);
      return;
    }

    if (run.status === 'running' && run.pending_question) {
      const question = run.pending_question;
      const prefs = this.deps.getPreferences();
      const focused = this.deps.isWindowFocused();
      if (!prefs.assistantQuestion || focused) return;

      if (!this.badgedQuestions.has(question.question_id)) {
        rememberBounded(this.badgedQuestions, question.question_id);
        this.incrementUnread();
        this.deps.requestAttention?.();
      }
      if (this.notifiedQuestions.has(question.question_id)) return;
      if (!this.supported()) return;

      rememberBounded(this.notifiedQuestions, question.question_id);
      const appName = await this.resolveAppNameBestEffort(appId);
      if (this.cleared) return;

      const locale = this.deps.getLocale();
      const role = profileLabel(profile, locale);
      const silent = prefs.sound === 'silent';
      const title =
        locale === 'en-US'
          ? appName
            ? `${appName} · ${role} needs your input`
            : `${role} needs your input`
          : appName
            ? `${appName} · ${role}等待你确认`
            : `${role}等待你确认`;
      const fallbackBody = locale === 'en-US' ? 'Click to open the workspace and answer' : '点击返回工作台回答问题';
      const detail = question.title || question.questions[0]?.question;
      const body = formatSingleLine(detail, fallbackBody);
      this.show({ title, body, silent }, target, run.session_id);
      return;
    }

    if (run.status === 'running' && run.pending_capability_approval) {
      const approval = run.pending_capability_approval;
      const prefs = this.deps.getPreferences();
      const focused = this.deps.isWindowFocused();
      if (!prefs.assistantQuestion || focused) return;

      const dedupeKey = `approval:${approval.id}`;
      if (!this.badgedQuestions.has(dedupeKey)) {
        rememberBounded(this.badgedQuestions, dedupeKey);
        this.incrementUnread();
        this.deps.requestAttention?.();
      }
      if (this.notifiedQuestions.has(dedupeKey)) return;
      if (!this.supported()) return;

      rememberBounded(this.notifiedQuestions, dedupeKey);
      const appName = await this.resolveAppNameBestEffort(appId);
      if (this.cleared) return;

      const locale = this.deps.getLocale();
      const role = profileLabel(profile, locale);
      const silent = prefs.sound === 'silent';
      const title =
        locale === 'en-US'
          ? appName
            ? `${appName} · ${role} needs approval`
            : `${role} needs approval`
          : appName
            ? `${appName} · ${role}等待你审批操作`
            : `${role}等待你审批操作`;
      const localizedAction =
        locale === 'en-US'
          ? approval.display_name?.en_US || approval.method_label
          : approval.display_name?.zh_Hans || approval.method_label;
      const fallbackBody =
        locale === 'en-US' ? 'Click to open the workspace and review' : '点击返回工作台确认授权';
      const detail =
        localizedAction && approval.capability_label
          ? `${approval.capability_label} · ${localizedAction}`
          : localizedAction || approval.capability_label;
      const body = formatSingleLine(detail, fallbackBody);
      this.show({ title, body, silent }, target, run.session_id);
    }
  }

  clear() {
    this.cleared = true;
    this.notifiedRuns.clear();
    this.notifiedQuestions.clear();
    this.badgedRuns.clear();
    this.badgedQuestions.clear();
    this.unreadCount = 0;
    this.deps.setBadgeCount?.(0);
    for (const notification of this.active) {
      notification.removeAllListeners();
      notification.close();
    }
    this.active.clear();
  }
}

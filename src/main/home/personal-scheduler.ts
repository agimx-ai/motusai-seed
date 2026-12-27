import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { Cron } from 'croner';
import type {
  HomeSignalAction,
  HomeSignalCard,
  HomeSignalSeverity,
  PersonalAutomationCreateInput,
  PersonalAutomationKind,
  PersonalAutomationLastStatus,
  PersonalAutomationPlaybookConfig,
  PersonalAutomationRun,
  PersonalAutomationTask,
  PersonalAutomationUpdateInput,
  PersonalProactivePolicy,
  PersonalProactivePolicyPatch,
} from '../../shared/home-contracts';

export type PersonalTaskExecutionResult = {
  text: string;
  severity?: HomeSignalSeverity;
  workbench_id?: string;
  workbench_name?: string;
  source_label?: string;
  deep_link?: HomeSignalCard['deep_link'];
  actions?: HomeSignalAction[];
  data_fingerprint?: string;
};

export type PersonalTaskRunContext = {
  delayedFrom?: string | null;
};

export type PersonalTaskExecutor = (
  task: PersonalAutomationTask,
  context?: PersonalTaskRunContext,
) => Promise<PersonalTaskExecutionResult>;

export type PersonalSchedulerOptions = {
  dbPath: string;
  executeTask: PersonalTaskExecutor;
  onChanged?: () => void;
  onCardSurfaced?: (card: HomeSignalCard) => void;
  onFlushDeferredPushes?: () => void;
};

export const ONCE_CATCHUP_WINDOW_MS = 24 * 60 * 60 * 1000;
export const CRON_CATCHUP_WINDOW_MS = 4 * 60 * 60 * 1000;
export const MORNING_BRIEFING_TASK_ID = 'builtin:morning-briefing';
const DISMISSED_SIGNAL_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const MORNING_BRIEFING_DEFAULT_PROMPT = [
  '请帮我汇总今天的晨间简报：先看一眼首页待办、未完成的面聊截止事项、以及各工作台里最紧迫的逾期或阻塞风险；如果我接入了邮箱、日程或笔记插件，也顺手扫一眼今天临近的日程与未读重要邮件。',
  '把最值得我今天优先盯的 2～4 件事用自然简明的口语整理出来；如果今天确实清朗无异常，只回复 HEARTBEAT_OK。',
].join('\n');

export function createDefaultProactivePolicy(now = new Date()): PersonalProactivePolicy {
  return {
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
    updated_at: now.toISOString(),
  };
}

function parseMinutesOfDay(hhmm: string, fallbackMinutes: number): number {
  const match = TIME_HHMM_RE.exec(hhmm.trim());
  if (!match) return fallbackMinutes;
  return Number.parseInt(match[1]!, 10) * 60 + Number.parseInt(match[2]!, 10);
}

export function validateTimeHHMM(hhmm: string, label: string): string {
  const clean = hhmm.trim();
  if (!TIME_HHMM_RE.test(clean)) {
    throw new Error(`${label}必须使用 24 小时制 HH:MM 格式（例如 08:45 或 22:00）。`);
  }
  return clean;
}

export function buildMorningBriefingCron(timeHHMM: string, weekdaysOnly: boolean): string {
  const clean = validateTimeHHMM(timeHHMM, '早报时间');
  const [hh, mm] = clean.split(':').map((part) => Number.parseInt(part, 10));
  return `${mm} ${hh} * * ${weekdaysOnly ? '1-5' : '*'}`;
}

export function isWithinQuietHours(policy: PersonalProactivePolicy, now = new Date()): boolean {
  if (!policy.quiet_hours_enabled) return false;
  const startMin = parseMinutesOfDay(policy.quiet_hours_start, 22 * 60);
  const endMin = parseMinutesOfDay(policy.quiet_hours_end, 8 * 60);
  if (startMin === endMin) return false;
  const currentMin = now.getHours() * 60 + now.getMinutes();
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  return currentMin >= startMin || currentMin < endMin;
}

export function computeQuietHoursEndTime(policy: PersonalProactivePolicy, now = new Date()): Date {
  const endMin = parseMinutesOfDay(policy.quiet_hours_end, 8 * 60);
  const endHour = Math.floor(endMin / 60);
  const endMinute = endMin % 60;
  const candidate = new Date(now.getTime());
  candidate.setHours(endHour, endMinute, 0, 0);
  if (candidate.getTime() <= now.getTime()) {
    candidate.setDate(candidate.getDate() + 1);
  }
  return candidate;
}

export function computeCardFingerprint(taskId: string | undefined, title: string, rawText: string): string {
  const normalized = rawText
    .replace(/\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}(:\d{2})?/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return createHash('sha256')
    .update(`${taskId ?? ''}|${title.trim().toLowerCase()}|${normalized}`)
    .digest('hex')
    .slice(0, 32);
}

function localDateKey(now = new Date()): string {
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

const HEARTBEAT_OK_RE = /^HEARTBEAT_OK\b[\s.。!！]*$/i;

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

export function isSilentHeartbeatReply(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (HEARTBEAT_OK_RE.test(trimmed)) return true;
  if (trimmed.length <= 40 && /\bHEARTBEAT_OK\b/i.test(trimmed)) return true;
  return false;
}

function summarizeReply(text: string): string {
  const cleaned = text
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= 220) return cleaned;
  return `${cleaned.slice(0, 217)}...`;
}

function inferSeverity(text: string, explicit?: HomeSignalSeverity): HomeSignalSeverity {
  if (explicit) return explicit;
  if (/(紧急|严重|红线|逾期|阻塞|失败|告警|urgent|critical)/i.test(text)) return 'high';
  return 'normal';
}

function normalizePlaybookConfig(
  raw: PersonalAutomationPlaybookConfig | null | undefined,
): PersonalAutomationPlaybookConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const playbookId = typeof raw.playbook_id === 'string' ? raw.playbook_id.trim() : '';
  if (!playbookId) return null;
  const targetWbId =
    typeof raw.target_workbench_id === 'string' && raw.target_workbench_id.trim()
      ? raw.target_workbench_id.trim()
      : undefined;
  const targetWbName =
    typeof raw.target_workbench_name === 'string' && raw.target_workbench_name.trim()
      ? raw.target_workbench_name.trim()
      : undefined;
  const targetCollection =
    typeof raw.target_collection === 'string' && raw.target_collection.trim()
      ? raw.target_collection.trim()
      : undefined;
  const columnMap =
    raw.column_map && typeof raw.column_map === 'object' && !Array.isArray(raw.column_map)
      ? Object.fromEntries(
          Object.entries(raw.column_map)
            .filter(([k, v]) => k.trim().length > 0 && typeof v === 'string' && v.trim().length > 0)
            .map(([k, v]) => [k.trim(), v.trim()]),
        )
      : undefined;
  const upsertOn = Array.isArray(raw.upsert_on)
    ? raw.upsert_on.map((v) => String(v).trim()).filter(Boolean)
    : undefined;
  const alertKeywords = Array.isArray(raw.alert_keywords)
    ? raw.alert_keywords.map((v) => String(v).trim()).filter(Boolean).slice(0, 20)
    : undefined;
  return {
    playbook_id: playbookId,
    ...(typeof raw.playbook_name === 'string' && raw.playbook_name.trim()
      ? { playbook_name: raw.playbook_name.trim() }
      : {}),
    ...(raw.params && typeof raw.params === 'object' && !Array.isArray(raw.params) ? { params: raw.params } : {}),
    ...(targetWbId ? { target_workbench_id: targetWbId } : {}),
    ...(targetWbName ? { target_workbench_name: targetWbName } : {}),
    ...(targetCollection ? { target_collection: targetCollection } : {}),
    ...(columnMap && Object.keys(columnMap).length > 0 ? { column_map: columnMap } : {}),
    ...(upsertOn && upsertOn.length > 0 ? { upsert_on: upsertOn } : {}),
    ...(typeof raw.notify_workbench_badge === 'boolean'
      ? { notify_workbench_badge: raw.notify_workbench_badge }
      : {}),
    ...(raw.report_mode === 'always' || raw.report_mode === 'on_change'
      ? { report_mode: raw.report_mode }
      : {}),
    ...(alertKeywords && alertKeywords.length > 0 ? { alert_keywords: alertKeywords } : {}),
  };
}

function defaultPlaybookPrompt(config: PersonalAutomationPlaybookConfig): string {
  const label = config.playbook_name || config.playbook_id;
  if (config.target_workbench_name || config.target_workbench_id) {
    return `后台静默 0 Token 运行代劳剧本「${label}」，并同步更新工作台「${config.target_workbench_name || config.target_workbench_id}」。`;
  }
  return `后台静默 0 Token 运行代劳剧本「${label}」巡检最新网页数据。`;
}

function validateSchedule(kind: PersonalAutomationKind, cronExpr: string | null, runAt: string | null): Date | null {
  if (kind === 'once') {
    if (!runAt) throw new Error('一次性定时任务必须提供执行时间（run_at）。');
    const target = new Date(runAt);
    if (Number.isNaN(target.getTime())) {
      throw new Error(`无效的执行时间格式：${runAt}`);
    }
    return target;
  }
  const expr = (cronExpr ?? '').trim();
  if (!expr) {
    throw new Error('周期定时任务必须提供标准 5 段 Cron 表达式（例如 "0 9 * * 1-5"）。');
  }
  const probe = new Cron(expr, { paused: true });
  const next = probe.nextRun();
  probe.stop();
  return next ?? null;
}

/**
 * Persistent Personal Agent automation & proactive heartbeat engine.
 *
 * - Stores recurring (`cron`), one-shot (`once`), and proactive (`heartbeat`) tasks plus
 *   surfaced briefing cards in local SQLite (`personal-automations.db`) so restarts never lose state.
 * - Uses `croner` for reliable timezone-aware scheduling with overrun protection.
 * - Enforces OpenClaw's `HEARTBEAT_OK` zero-noise rule: if a background check finds nothing
 *   requiring attention, it exits silently without cluttering the「今日」briefing.
 */
export class PersonalScheduler {
  private readonly db: Database.Database;
  private readonly jobs = new Map<string, Cron>();
  private readonly runningTaskIds = new Set<string>();
  private deferredFlushTimer: ReturnType<typeof setInterval> | null = null;
  private reconcileInFlight: Promise<{
    caughtUpTaskIds: string[];
    missedConfirmTaskIds: string[];
  }> | null = null;
  private started = false;
  private disposed = false;

  constructor(private readonly options: PersonalSchedulerOptions) {
    mkdirSync(dirname(options.dbPath), { recursive: true });
    this.db = new Database(options.dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS personal_tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        prompt TEXT NOT NULL,
        kind TEXT NOT NULL,
        cron_expr TEXT,
        run_at TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_run_at TEXT,
        last_status TEXT NOT NULL DEFAULT 'idle',
        last_summary TEXT,
        last_error TEXT,
        next_run_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS personal_task_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        started_at TEXT NOT NULL,
        finished_at TEXT,
        status TEXT NOT NULL,
        summary TEXT,
        surfaced_card_id TEXT,
        error TEXT
      );
      CREATE TABLE IF NOT EXISTS personal_briefing_items (
        id TEXT PRIMARY KEY,
        task_id TEXT,
        severity TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        detail_markdown TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        card_kind TEXT NOT NULL DEFAULT 'result',
        meta_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS home_dismissed_signals (
        signal_id TEXT PRIMARY KEY,
        source_kind TEXT NOT NULL,
        dismissed_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS personal_proactive_policy (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS personal_deferred_pushes (
        id TEXT PRIMARY KEY,
        card_id TEXT NOT NULL,
        task_id TEXT,
        severity TEXT NOT NULL,
        card_json TEXT NOT NULL,
        deliver_after TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS personal_push_log (
        id TEXT PRIMARY KEY,
        date_key TEXT NOT NULL,
        card_id TEXT NOT NULL,
        target_key TEXT NOT NULL,
        delivery_id TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_personal_push_delivery_id
        ON personal_push_log (delivery_id);
    `);
    this.ensureSchemaMigrations();
  }

  private ensureSchemaMigrations(): void {
    const columns = this.db
      .prepare('PRAGMA table_info(personal_briefing_items)')
      .all() as Array<{ name?: string }>;
    const names = new Set(columns.map((c) => c.name));
    if (!names.has('card_kind')) {
      this.db.exec("ALTER TABLE personal_briefing_items ADD COLUMN card_kind TEXT NOT NULL DEFAULT 'result'");
    }
    if (!names.has('meta_json')) {
      this.db.exec('ALTER TABLE personal_briefing_items ADD COLUMN meta_json TEXT');
    }
    if (!names.has('content_hash')) {
      this.db.exec('ALTER TABLE personal_briefing_items ADD COLUMN content_hash TEXT');
    }
    const taskColumns = this.db
      .prepare('PRAGMA table_info(personal_tasks)')
      .all() as Array<{ name?: string }>;
    const taskNames = new Set(taskColumns.map((c) => c.name));
    if (!taskNames.has('playbook_config_json')) {
      this.db.exec('ALTER TABLE personal_tasks ADD COLUMN playbook_config_json TEXT');
    }
    if (!taskNames.has('last_data_fingerprint')) {
      this.db.exec('ALTER TABLE personal_tasks ADD COLUMN last_data_fingerprint TEXT');
    }
  }

  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    // Recover any stale `running` state left behind by an abrupt crash or quit
    const nowIso = new Date().toISOString();
    this.db
      .prepare("UPDATE personal_tasks SET last_status = 'idle', updated_at = ? WHERE last_status = 'running'")
      .run(nowIso);
    this.db
      .prepare(
        "UPDATE personal_task_runs SET status = 'error', finished_at = ?, error = COALESCE(error, '进程重启导致中断') WHERE status = 'running'",
      )
      .run(nowIso);
    // Synchronously arm all future tasks before async catch-up reconciliation
    for (const task of this.listTasks()) {
      if (task.enabled) {
        this.armTask(task);
      }
    }
    if (this.options.onFlushDeferredPushes && !this.deferredFlushTimer) {
      this.deferredFlushTimer = setInterval(() => {
        if (this.disposed || !this.started) return;
        if (this.countDueDeferredPushes() > 0) {
          this.options.onFlushDeferredPushes?.();
        }
      }, 60_000);
      this.deferredFlushTimer.unref?.();
    }
    void this.reconcileSchedules();
  }

  /**
   * Re-arms all cron jobs (recovering from OS sleep/wake clock drift) and catches up missed tasks:
   * - `once` missed <= 24h: immediately catches up and labels the card as delayed.
   * - `once` missed > 24h: disables the task and surfaces a confirmation card so the user decides.
   * - `cron` (non-heartbeat) missed within 4h window: executes once if not yet run for the latest slot.
   */
  async reconcileSchedules(now = new Date()): Promise<{
    caughtUpTaskIds: string[];
    missedConfirmTaskIds: string[];
  }> {
    if (!this.started || this.disposed) {
      return { caughtUpTaskIds: [], missedConfirmTaskIds: [] };
    }
    if (this.reconcileInFlight) {
      return await this.reconcileInFlight;
    }
    const work = this.runReconcileSchedules(now).finally(() => {
      if (this.reconcileInFlight === work) {
        this.reconcileInFlight = null;
      }
    });
    this.reconcileInFlight = work;
    return await work;
  }

  private async runReconcileSchedules(now: Date): Promise<{
    caughtUpTaskIds: string[];
    missedConfirmTaskIds: string[];
  }> {
    const nowMs = now.getTime();
    const caughtUpTaskIds: string[] = [];
    const missedConfirmTaskIds: string[] = [];

    for (const task of this.listTasks()) {
      if (this.disposed || !this.started) break;
      if (!task.enabled) continue;

      if (task.kind === 'once') {
        const runAtMs = task.run_at ? Date.parse(task.run_at) : Number.NaN;
        if (!Number.isFinite(runAtMs)) continue;
        if (runAtMs > nowMs) {
          this.armTask(task);
          continue;
        }
        const lagMs = nowMs - runAtMs;
        if (lagMs <= ONCE_CATCHUP_WINDOW_MS) {
          caughtUpTaskIds.push(task.id);
          await this.runTaskNow(task.id, { delayedFrom: task.run_at });
        } else {
          missedConfirmTaskIds.push(task.id);
          this.surfaceMissedOnceConfirmation(task, now);
        }
        continue;
      }

      // Re-arm recurring cron/heartbeat job to eliminate OS sleep timer drift
      this.armTask(task);

      if (task.kind === 'cron' && task.cron_expr?.trim()) {
        const expected = this.findMissedCronSlot(task, nowMs);
        if (expected) {
          caughtUpTaskIds.push(task.id);
          await this.runTaskNow(task.id, { delayedFrom: expected.toISOString() });
        }
      }
    }

    if (this.options.onFlushDeferredPushes && this.countDueDeferredPushes(now) > 0) {
      this.options.onFlushDeferredPushes();
    }
    return { caughtUpTaskIds, missedConfirmTaskIds };
  }

  private findMissedCronSlot(task: PersonalAutomationTask, nowMs: number): Date | null {
    const expr = task.cron_expr?.trim();
    if (!expr) return null;
    try {
      const windowStartMs = nowMs - CRON_CATCHUP_WINDOW_MS;
      const probe = new Cron(expr, { paused: true });
      let cursor = new Date(windowStartMs);
      let latestSlot: Date | null = null;
      for (let i = 0; i < 250; i += 1) {
        const next = probe.nextRun(cursor);
        if (!next || next.getTime() > nowMs) break;
        latestSlot = next;
        cursor = new Date(next.getTime() + 1000);
      }
      probe.stop();
      if (!latestSlot) return null;
      const slotMs = latestSlot.getTime();
      const createdMs = Date.parse(task.created_at);
      if (Number.isFinite(createdMs) && createdMs > slotMs) return null;
      const lastRunMs = task.last_run_at ? Date.parse(task.last_run_at) : Number.NaN;
      if (Number.isFinite(lastRunMs) && lastRunMs >= slotMs) return null;
      return latestSlot;
    } catch {
      return null;
    }
  }

  private surfaceMissedOnceConfirmation(task: PersonalAutomationTask, now = new Date()): void {
    this.disarmTask(task.id);
    const nowIso = now.toISOString();
    const scheduledLabel = task.run_at ? formatShortTime(task.run_at) : '原定时间';
    const cardId = `automation:missed:${randomUUID()}`;
    const title = `错过的提醒：${task.title}`;
    const summary = `原定于 ${scheduledLabel} 触发（已超过 24 小时未自动执行），是否现在补执行？`;
    const detailMarkdown = [
      `**原定触发时间**：${scheduledLabel}`,
      '',
      '**任务指令**：',
      task.prompt,
    ].join('\n');

    this.db
      .prepare("UPDATE personal_briefing_items SET status = 'resolved', updated_at = ? WHERE task_id = ? AND status = 'active'")
      .run(nowIso, task.id);
    this.db
      .prepare(
        `INSERT INTO personal_briefing_items
         (id, task_id, severity, title, summary, detail_markdown, status, card_kind, meta_json, created_at, updated_at)
         VALUES (?, ?, 'normal', ?, ?, ?, 'active', 'missed_once', ?, ?, ?)`,
      )
      .run(
        cardId,
        task.id,
        title,
        summary,
        detailMarkdown,
        JSON.stringify({ delayed_from: task.run_at }),
        nowIso,
        nowIso,
      );
    this.db
      .prepare("UPDATE personal_tasks SET enabled = 0, next_run_at = NULL, last_summary = ?, updated_at = ? WHERE id = ?")
      .run(`错过原定时间（${scheduledLabel}），已生成确认提醒卡`, nowIso, task.id);

    const card: HomeSignalCard = {
      id: cardId,
      source_kind: 'automation',
      task_id: task.id,
      signal_key: `automation:${task.id}`,
      mode: 'decision',
      severity: 'normal',
      title,
      summary,
      detail_markdown: detailMarkdown,
      source_label: '错过的定时提醒',
      certainty: 'computed',
      actions: [
        {
          id: 'run_missed_task',
          label: '立即补执行',
          kind: 'resolve',
          primary: true,
          payload: { task_id: task.id },
        },
        { id: 'dismiss', label: '忽略', kind: 'dismiss' },
      ],
      updated_at: nowIso,
    };

    this.options.onChanged?.();
    this.options.onCardSurfaced?.(card);
  }

  stop(): void {
    if (this.deferredFlushTimer) {
      clearInterval(this.deferredFlushTimer);
      this.deferredFlushTimer = null;
    }
    for (const job of this.jobs.values()) {
      try {
        job.stop();
      } catch {
        // Ignore stop errors
      }
    }
    this.jobs.clear();
    this.started = false;
  }

  dispose(): void {
    this.stop();
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.db.close();
    } catch {
      // Ignore close error
    }
  }

  private mapTaskRow(row: Record<string, unknown>): PersonalAutomationTask {
    const id = String(row.id);
    const liveJob = this.jobs.get(id);
    const liveNext = liveJob?.nextRun()?.toISOString() ?? null;
    let playbookConfig: PersonalAutomationPlaybookConfig | null = null;
    if (typeof row.playbook_config_json === 'string' && row.playbook_config_json.trim()) {
      try {
        playbookConfig = normalizePlaybookConfig(
          JSON.parse(row.playbook_config_json) as PersonalAutomationPlaybookConfig,
        );
      } catch {
        playbookConfig = null;
      }
    }
    return {
      id,
      title: String(row.title),
      prompt: String(row.prompt),
      kind: (row.kind === 'once' || row.kind === 'heartbeat' ? row.kind : 'cron') as PersonalAutomationKind,
      cron_expr: typeof row.cron_expr === 'string' ? row.cron_expr : null,
      run_at: typeof row.run_at === 'string' ? row.run_at : null,
      enabled: Number(row.enabled) === 1,
      ...(playbookConfig ? { playbook_config: playbookConfig } : { playbook_config: null }),
      last_run_at: typeof row.last_run_at === 'string' ? row.last_run_at : null,
      last_status: String(row.last_status || 'idle') as PersonalAutomationLastStatus,
      last_summary: typeof row.last_summary === 'string' ? row.last_summary : null,
      last_error: typeof row.last_error === 'string' ? row.last_error : null,
      next_run_at: liveNext ?? (typeof row.next_run_at === 'string' ? row.next_run_at : null),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
  }

  getTaskDataFingerprint(taskId: string): string | null {
    const row = this.db
      .prepare('SELECT last_data_fingerprint FROM personal_tasks WHERE id = ?')
      .get(taskId) as { last_data_fingerprint?: unknown } | undefined;
    return typeof row?.last_data_fingerprint === 'string' && row.last_data_fingerprint.trim()
      ? row.last_data_fingerprint.trim()
      : null;
  }

  setTaskDataFingerprint(taskId: string, fingerprint: string | null): void {
    this.db
      .prepare('UPDATE personal_tasks SET last_data_fingerprint = ? WHERE id = ?')
      .run(fingerprint, taskId);
  }

  private disarmTask(taskId: string): void {
    const existing = this.jobs.get(taskId);
    if (existing) {
      try {
        existing.stop();
      } catch {
        // Ignore
      }
      this.jobs.delete(taskId);
    }
  }

  private armTask(task: PersonalAutomationTask): void {
    this.disarmTask(task.id);
    if (!this.started || this.disposed || !task.enabled) return;

    const targetSpec: string | Date | null =
      task.kind === 'once'
        ? task.run_at
          ? new Date(task.run_at)
          : null
        : task.cron_expr?.trim() || null;

    if (!targetSpec) return;
    if (targetSpec instanceof Date && targetSpec.getTime() <= Date.now()) {
      return;
    }

    try {
      const job = new Cron(
        targetSpec,
        {
          protect: true,
          catch: () => {
            // Errors are persisted inside runTaskNow
          },
        },
        () => {
          void this.runTaskNow(task.id);
        },
      );
      this.jobs.set(task.id, job);
      const nextIso = job.nextRun()?.toISOString() ?? null;
      this.db
        .prepare('UPDATE personal_tasks SET next_run_at = ? WHERE id = ?')
        .run(nextIso, task.id);
    } catch {
      // Invalid schedule should not crash scheduler startup
    }
  }

  listTasks(): PersonalAutomationTask[] {
    const rows = this.db
      .prepare('SELECT * FROM personal_tasks ORDER BY enabled DESC, updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((row) => this.mapTaskRow(row));
  }

  getTask(taskId: string): PersonalAutomationTask | null {
    const row = this.db
      .prepare('SELECT * FROM personal_tasks WHERE id = ?')
      .get(taskId) as Record<string, unknown> | undefined;
    return row ? this.mapTaskRow(row) : null;
  }

  listRuns(taskId?: string, limit = 20): PersonalAutomationRun[] {
    const rows = (
      taskId
        ? this.db
            .prepare('SELECT * FROM personal_task_runs WHERE task_id = ? ORDER BY started_at DESC LIMIT ?')
            .all(taskId, limit)
        : this.db
            .prepare(
              `SELECT r.* FROM personal_task_runs r
               INNER JOIN personal_tasks t ON t.id = r.task_id
               ORDER BY r.started_at DESC LIMIT ?`,
            )
            .all(limit)
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      task_id: String(r.task_id),
      started_at: String(r.started_at),
      finished_at: typeof r.finished_at === 'string' ? r.finished_at : null,
      status: String(r.status) as PersonalAutomationRun['status'],
      summary: typeof r.summary === 'string' ? r.summary : null,
      surfaced_card_id: typeof r.surfaced_card_id === 'string' ? r.surfaced_card_id : null,
      error: typeof r.error === 'string' ? r.error : null,
    }));
  }

  createTask(input: PersonalAutomationCreateInput): PersonalAutomationTask {
    const title = input.title.trim();
    const playbookConfig = normalizePlaybookConfig(input.playbook_config);
    const rawPrompt = (input.prompt ?? '').trim();
    const prompt = rawPrompt || (playbookConfig ? defaultPlaybookPrompt(playbookConfig) : '');
    if (!title) throw new Error('定时任务标题不能为空。');
    if (!prompt) throw new Error('定时任务指令内容不能为空。');

    const kind: PersonalAutomationKind = input.kind;
    const cronExpr = kind === 'once' ? null : (input.cron_expr ?? '').trim() || null;
    const runAt = kind === 'once' ? (input.run_at ?? '').trim() || null : null;
    const nextRun = validateSchedule(kind, cronExpr, runAt);

    const id = randomUUID();
    const nowIso = new Date().toISOString();
    const enabled = input.enabled !== false;

    this.db
      .prepare(
        `INSERT INTO personal_tasks
         (id, title, prompt, kind, cron_expr, run_at, enabled, playbook_config_json, last_status, next_run_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?, ?)`,
      )
      .run(
        id,
        title,
        prompt,
        kind,
        cronExpr,
        runAt,
        enabled ? 1 : 0,
        playbookConfig ? JSON.stringify(playbookConfig) : null,
        nextRun ? nextRun.toISOString() : null,
        nowIso,
        nowIso,
      );

    const created = this.getTask(id)!;
    if (created.enabled) {
      this.armTask(created);
    }
    this.options.onChanged?.();
    return this.getTask(id)!;
  }

  updateTask(taskId: string, patch: PersonalAutomationUpdateInput): PersonalAutomationTask {
    const existing = this.getTask(taskId);
    if (!existing) throw new Error('未找到指定的定时任务。');

    const nextPlaybookConfig =
      patch.playbook_config !== undefined
        ? normalizePlaybookConfig(patch.playbook_config)
        : existing.playbook_config ?? null;
    const nextTitle = patch.title !== undefined ? patch.title.trim() : existing.title;
    const rawNextPrompt = patch.prompt !== undefined ? patch.prompt.trim() : existing.prompt;
    const nextPrompt = rawNextPrompt || (nextPlaybookConfig ? defaultPlaybookPrompt(nextPlaybookConfig) : '');
    if (!nextTitle) throw new Error('定时任务标题不能为空。');
    if (!nextPrompt) throw new Error('定时任务指令内容不能为空。');

    const nextKind = patch.kind ?? existing.kind;
    const nextCron =
      nextKind === 'once'
        ? null
        : patch.cron_expr !== undefined
          ? (patch.cron_expr ?? '').trim() || null
          : existing.cron_expr;
    const nextRunAtStr =
      nextKind === 'once'
        ? patch.run_at !== undefined
          ? (patch.run_at ?? '').trim() || null
          : existing.run_at
        : null;
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;

    const nextRunDate = validateSchedule(nextKind, nextCron, nextRunAtStr);
    const nowIso = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE personal_tasks
         SET title = ?, prompt = ?, kind = ?, cron_expr = ?, run_at = ?, enabled = ?, playbook_config_json = ?, next_run_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextTitle,
        nextPrompt,
        nextKind,
        nextCron,
        nextRunAtStr,
        nextEnabled ? 1 : 0,
        nextPlaybookConfig ? JSON.stringify(nextPlaybookConfig) : null,
        nextEnabled && nextRunDate ? nextRunDate.toISOString() : null,
        nowIso,
        taskId,
      );

    const updated = this.getTask(taskId)!;
    if (updated.enabled) {
      this.armTask(updated);
    } else {
      this.disarmTask(taskId);
    }
    this.options.onChanged?.();
    return this.getTask(taskId)!;
  }

  deleteTask(taskId: string): { ok: true } {
    this.disarmTask(taskId);
    this.db.prepare('DELETE FROM personal_tasks WHERE id = ?').run(taskId);
    this.db.prepare('DELETE FROM personal_task_runs WHERE task_id = ?').run(taskId);
    this.db.prepare("UPDATE personal_briefing_items SET status = 'dismissed' WHERE task_id = ?").run(taskId);
    this.options.onChanged?.();
    return { ok: true };
  }

  async runTaskNow(taskId: string, context?: PersonalTaskRunContext): Promise<PersonalAutomationRun> {
    const task = this.getTask(taskId);
    if (!task) throw new Error('未找到指定的定时任务。');
    if (this.runningTaskIds.has(task.id)) {
      const existingRun = this.listRuns(task.id, 1)[0];
      if (existingRun) return existingRun;
    }
    this.runningTaskIds.add(task.id);

    const runId = randomUUID();
    const startedAt = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO personal_task_runs (id, task_id, started_at, status)
         VALUES (?, ?, ?, 'running')`,
      )
      .run(runId, task.id, startedAt);
    this.db
      .prepare("UPDATE personal_tasks SET last_run_at = ?, last_status = 'running', last_error = NULL, updated_at = ? WHERE id = ?")
      .run(startedAt, startedAt, task.id);
    this.options.onChanged?.();

    try {
      const outcome = await this.options.executeTask(task, context);
      const finishedAt = new Date().toISOString();
      if (typeof outcome.data_fingerprint === 'string' && outcome.data_fingerprint.trim()) {
        this.setTaskDataFingerprint(task.id, outcome.data_fingerprint.trim());
      }
      const silent = isSilentHeartbeatReply(outcome.text);

      let surfacedCardId: string | null = null;
      let surfacedCard: HomeSignalCard | null = null;
      let summary = '静默通过（无需打扰）';
      let status: PersonalAutomationRun['status'] = silent ? 'heartbeat_ok' : 'ok';

      if (!silent) {
        const policy = this.getProactivePolicy();
        const contentHash = computeCardFingerprint(task.id, task.title, outcome.text);
        const canCooldown =
          !context?.delayedFrom &&
          task.id !== MORNING_BRIEFING_TASK_ID &&
          policy.cooldown_minutes > 0;
        const existingActive = canCooldown
          ? (this.db
              .prepare(
                `SELECT id, content_hash, updated_at FROM personal_briefing_items
                 WHERE task_id = ? AND status = 'active' AND card_kind = 'result'
                 ORDER BY updated_at DESC LIMIT 1`,
              )
              .get(task.id) as { id?: string; content_hash?: string | null; updated_at?: string } | undefined)
          : undefined;
        const existingAgeMs =
          existingActive?.updated_at ? Date.now() - Date.parse(existingActive.updated_at) : Number.POSITIVE_INFINITY;
        const suppressedByCooldown =
          Boolean(existingActive?.id) &&
          existingActive?.content_hash === contentHash &&
          Number.isFinite(existingAgeMs) &&
          existingAgeMs >= 0 &&
          existingAgeMs < policy.cooldown_minutes * 60_000;

        if (suppressedByCooldown && existingActive?.id) {
          this.db
            .prepare('UPDATE personal_briefing_items SET updated_at = ? WHERE id = ?')
            .run(finishedAt, existingActive.id);
          status = 'heartbeat_ok';
          summary = '巡检结果无变化（冷却期内保持静默）';
        } else {
          const delayedTag = context?.delayedFrom ? `延迟触发（原定 ${formatShortTime(context.delayedFrom)}）· ` : '';
          summary = `${delayedTag}${summarizeReply(outcome.text)}`;
          const detailMarkdown = context?.delayedFrom
            ? `> 延迟触发（原定 ${formatShortTime(context.delayedFrom)}，设备恢复在线后自动补发）\n\n${outcome.text.trim()}`
            : outcome.text.trim();
          surfacedCardId = `automation:${randomUUID()}`;
          const severity = inferSeverity(outcome.text, outcome.severity);
          const resolvedSourceLabel =
            outcome.source_label ||
            (task.id === MORNING_BRIEFING_TASK_ID
              ? '小黑每日早报'
              : context?.delayedFrom
                ? '延迟触发 · 小黑定时'
                : '小黑定时巡检');
          const resolvedActions: HomeSignalAction[] =
            outcome.actions && outcome.actions.length > 0
              ? outcome.actions
              : [
                  { id: 'ask_assistant', label: '深入追问小黑', kind: 'open_assistant', primary: true },
                  { id: 'dismiss', label: '标为已阅', kind: 'dismiss' },
                ];
          const cardMeta: Record<string, unknown> = {
            ...(context?.delayedFrom ? { delayed_from: context.delayedFrom } : {}),
            ...(outcome.workbench_id ? { workbench_id: outcome.workbench_id } : {}),
            ...(outcome.workbench_name ? { workbench_name: outcome.workbench_name } : {}),
            ...(outcome.source_label ? { source_label: outcome.source_label } : {}),
            ...(outcome.deep_link ? { deep_link: outcome.deep_link } : {}),
            ...(outcome.actions && outcome.actions.length > 0 ? { actions: outcome.actions } : {}),
          };
          // Supersede previous active card from the same recurring task to prevent card pile-up
          this.db
            .prepare("UPDATE personal_briefing_items SET status = 'resolved', updated_at = ? WHERE task_id = ? AND status = 'active'")
            .run(finishedAt, task.id);
          this.db
            .prepare(
              `INSERT INTO personal_briefing_items
               (id, task_id, severity, title, summary, detail_markdown, status, card_kind, meta_json, content_hash, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, 'active', 'result', ?, ?, ?, ?)`,
            )
            .run(
              surfacedCardId,
              task.id,
              severity,
              task.title,
              summary,
              detailMarkdown,
              Object.keys(cardMeta).length > 0 ? JSON.stringify(cardMeta) : null,
              contentHash,
              finishedAt,
              finishedAt,
            );
          surfacedCard = {
            id: surfacedCardId,
            source_kind: 'automation',
            task_id: task.id,
            ...(outcome.workbench_id ? { workbench_id: outcome.workbench_id } : {}),
            ...(outcome.workbench_name ? { workbench_name: outcome.workbench_name } : {}),
            ...(outcome.deep_link ? { deep_link: outcome.deep_link } : {}),
            signal_key: `automation:${task.id}`,
            mode: 'execution',
            severity,
            title: task.title,
            summary,
            detail_markdown: detailMarkdown,
            source_label: resolvedSourceLabel,
            certainty: 'computed',
            actions: resolvedActions,
            updated_at: finishedAt,
          };
        }
      }

      // One-shot tasks auto-disable after completing
      const nextEnabled = task.kind === 'once' ? 0 : task.enabled ? 1 : 0;
      if (task.kind === 'once') {
        this.disarmTask(task.id);
      }
      const nextRunAt =
        nextEnabled === 1 ? (this.jobs.get(task.id)?.nextRun()?.toISOString() ?? null) : null;

      this.db
        .prepare(
          `UPDATE personal_task_runs
           SET finished_at = ?, status = ?, summary = ?, surfaced_card_id = ?
           WHERE id = ?`,
        )
        .run(finishedAt, status, summary, surfacedCardId, runId);
      this.db
        .prepare(
          `UPDATE personal_tasks
           SET enabled = ?, last_run_at = ?, last_status = ?, last_summary = ?, last_error = NULL, next_run_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(nextEnabled, finishedAt, status, summary, nextRunAt, finishedAt, task.id);

      this.options.onChanged?.();
      if (surfacedCard) {
        this.options.onCardSurfaced?.(surfacedCard);
      }
      return {
        id: runId,
        task_id: task.id,
        started_at: startedAt,
        finished_at: finishedAt,
        status,
        summary,
        surfaced_card_id: surfacedCardId,
        error: null,
      };
    } catch (err) {
      const finishedAt = new Date().toISOString();
      const message = err instanceof Error ? err.message : String(err);
      this.db
        .prepare(
          `UPDATE personal_task_runs
           SET finished_at = ?, status = 'error', error = ?
           WHERE id = ?`,
        )
        .run(finishedAt, message, runId);
      this.db
        .prepare(
          `UPDATE personal_tasks
           SET last_run_at = ?, last_status = 'error', last_error = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(finishedAt, message, finishedAt, task.id);
      this.options.onChanged?.();
      return {
        id: runId,
        task_id: task.id,
        started_at: startedAt,
        finished_at: finishedAt,
        status: 'error',
        summary: null,
        surfaced_card_id: null,
        error: message,
      };
    } finally {
      this.runningTaskIds.delete(task.id);
    }
  }

  listActiveBriefingCards(limit = 10): HomeSignalCard[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM personal_briefing_items
         WHERE status = 'active'
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(limit) as Array<Record<string, unknown>>;

    return rows.map((row) => {
      const cardKind = typeof row.card_kind === 'string' ? row.card_kind : 'result';
      const taskId = typeof row.task_id === 'string' ? row.task_id : undefined;
      let delayedFrom: string | null = null;
      let metaWorkbenchId: string | undefined;
      let metaWorkbenchName: string | undefined;
      let metaSourceLabel: string | undefined;
      let metaDeepLink: HomeSignalCard['deep_link'] | undefined;
      let metaActions: HomeSignalAction[] | undefined;
      if (typeof row.meta_json === 'string' && row.meta_json) {
        try {
          const parsed = JSON.parse(row.meta_json) as {
            delayed_from?: unknown;
            workbench_id?: unknown;
            workbench_name?: unknown;
            source_label?: unknown;
            deep_link?: HomeSignalCard['deep_link'];
            actions?: HomeSignalAction[];
          };
          if (typeof parsed.delayed_from === 'string') delayedFrom = parsed.delayed_from;
          if (typeof parsed.workbench_id === 'string' && parsed.workbench_id) metaWorkbenchId = parsed.workbench_id;
          if (typeof parsed.workbench_name === 'string' && parsed.workbench_name) {
            metaWorkbenchName = parsed.workbench_name;
          }
          if (typeof parsed.source_label === 'string' && parsed.source_label) metaSourceLabel = parsed.source_label;
          if (parsed.deep_link && typeof parsed.deep_link === 'object') metaDeepLink = parsed.deep_link;
          if (Array.isArray(parsed.actions) && parsed.actions.length > 0) metaActions = parsed.actions;
        } catch {
          // Ignore invalid metadata
        }
      }

      if (cardKind === 'missed_once') {
        return {
          id: String(row.id),
          source_kind: 'automation',
          task_id: taskId,
          signal_key: `automation:${String(taskId ?? row.id)}`,
          mode: 'decision',
          severity: (row.severity as HomeSignalSeverity) || 'normal',
          title: String(row.title),
          summary: String(row.summary),
          detail_markdown: String(row.detail_markdown),
          source_label: '错过的定时提醒',
          certainty: 'computed',
          actions: [
            {
              id: 'run_missed_task',
              label: '立即补执行',
              kind: 'resolve',
              primary: true,
              ...(taskId ? { payload: { task_id: taskId } } : {}),
            },
            { id: 'dismiss', label: '忽略', kind: 'dismiss' },
          ],
          updated_at: String(row.updated_at),
        };
      }

      return {
        id: String(row.id),
        source_kind: 'automation',
        task_id: taskId,
        ...(metaWorkbenchId ? { workbench_id: metaWorkbenchId } : {}),
        ...(metaWorkbenchName ? { workbench_name: metaWorkbenchName } : {}),
        ...(metaDeepLink ? { deep_link: metaDeepLink } : {}),
        signal_key: `automation:${String(taskId ?? row.id)}`,
        mode: 'execution',
        severity: (row.severity as HomeSignalSeverity) || 'normal',
        title: String(row.title),
        summary: String(row.summary),
        detail_markdown: String(row.detail_markdown),
        source_label: metaSourceLabel || (delayedFrom ? '延迟触发 · 小黑定时' : '小黑定时巡检'),
        certainty: 'computed',
        actions:
          metaActions && metaActions.length > 0
            ? metaActions
            : [
                { id: 'ask_assistant', label: '深入追问小黑', kind: 'open_assistant', primary: true },
                { id: 'dismiss', label: '标为已阅', kind: 'dismiss' },
              ],
        updated_at: String(row.updated_at),
      };
    });
  }

  getBriefingCardTaskId(cardId: string): string | null {
    const row = this.db
      .prepare('SELECT task_id FROM personal_briefing_items WHERE id = ?')
      .get(cardId) as { task_id?: unknown } | undefined;
    return typeof row?.task_id === 'string' && row.task_id ? row.task_id : null;
  }

  countActiveBriefingCards(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM personal_briefing_items WHERE status = 'active'")
      .get() as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  }

  dismissBriefingCard(cardId: string): boolean {
    const res = this.db
      .prepare("UPDATE personal_briefing_items SET status = 'dismissed', updated_at = ? WHERE id = ?")
      .run(new Date().toISOString(), cardId);
    if (res.changes > 0) {
      this.options.onChanged?.();
      return true;
    }
    return false;
  }

  markLocalSignalDismissed(signalId: string, sourceKind = 'local', now = new Date()): void {
    const cleanId = signalId.trim();
    if (!cleanId) return;
    this.db
      .prepare(
        `INSERT INTO home_dismissed_signals (signal_id, source_kind, dismissed_at)
         VALUES (?, ?, ?)
         ON CONFLICT(signal_id) DO UPDATE SET source_kind = excluded.source_kind, dismissed_at = excluded.dismissed_at`,
      )
      .run(cleanId, sourceKind, now.toISOString());
    this.options.onChanged?.();
  }

  listDismissedLocalSignalIds(now = new Date()): Set<string> {
    const cutoffIso = new Date(now.getTime() - DISMISSED_SIGNAL_RETENTION_MS).toISOString();
    this.db.prepare('DELETE FROM home_dismissed_signals WHERE dismissed_at < ?').run(cutoffIso);
    const rows = this.db
      .prepare('SELECT signal_id FROM home_dismissed_signals')
      .all() as Array<{ signal_id?: unknown }>;
    const ids = new Set<string>();
    for (const row of rows) {
      if (typeof row.signal_id === 'string' && row.signal_id) ids.add(row.signal_id);
    }
    return ids;
  }

  getProactivePolicy(now = new Date()): PersonalProactivePolicy {
    const defaults = createDefaultProactivePolicy(now);
    const row = this.db
      .prepare('SELECT json, updated_at FROM personal_proactive_policy WHERE id = 1')
      .get() as { json?: string; updated_at?: string } | undefined;
    if (!row?.json) return defaults;
    try {
      const parsed = JSON.parse(row.json) as Partial<PersonalProactivePolicy>;
      return {
        quiet_hours_enabled:
          typeof parsed.quiet_hours_enabled === 'boolean'
            ? parsed.quiet_hours_enabled
            : defaults.quiet_hours_enabled,
        quiet_hours_start:
          typeof parsed.quiet_hours_start === 'string' && TIME_HHMM_RE.test(parsed.quiet_hours_start)
            ? parsed.quiet_hours_start
            : defaults.quiet_hours_start,
        quiet_hours_end:
          typeof parsed.quiet_hours_end === 'string' && TIME_HHMM_RE.test(parsed.quiet_hours_end)
            ? parsed.quiet_hours_end
            : defaults.quiet_hours_end,
        urgent_breaks_quiet_hours:
          typeof parsed.urgent_breaks_quiet_hours === 'boolean'
            ? parsed.urgent_breaks_quiet_hours
            : defaults.urgent_breaks_quiet_hours,
        cooldown_minutes:
          typeof parsed.cooldown_minutes === 'number' && Number.isFinite(parsed.cooldown_minutes)
            ? Math.max(0, Math.min(1440, Math.round(parsed.cooldown_minutes)))
            : defaults.cooldown_minutes,
        daily_push_cap:
          typeof parsed.daily_push_cap === 'number' && Number.isFinite(parsed.daily_push_cap)
            ? Math.max(1, Math.min(50, Math.round(parsed.daily_push_cap)))
            : defaults.daily_push_cap,
        morning_briefing_enabled:
          typeof parsed.morning_briefing_enabled === 'boolean'
            ? parsed.morning_briefing_enabled
            : defaults.morning_briefing_enabled,
        morning_briefing_time:
          typeof parsed.morning_briefing_time === 'string' && TIME_HHMM_RE.test(parsed.morning_briefing_time)
            ? parsed.morning_briefing_time
            : defaults.morning_briefing_time,
        morning_briefing_weekdays_only:
          typeof parsed.morning_briefing_weekdays_only === 'boolean'
            ? parsed.morning_briefing_weekdays_only
            : defaults.morning_briefing_weekdays_only,
        push_enabled_targets: Array.isArray(parsed.push_enabled_targets)
          ? [...new Set(parsed.push_enabled_targets.filter((v): v is string => typeof v === 'string' && v.trim().length > 0))]
          : defaults.push_enabled_targets,
        push_min_severity:
          parsed.push_min_severity === 'urgent' ||
          parsed.push_min_severity === 'high' ||
          parsed.push_min_severity === 'normal'
            ? parsed.push_min_severity
            : defaults.push_min_severity,
        updated_at: typeof row.updated_at === 'string' ? row.updated_at : defaults.updated_at,
      };
    } catch {
      return defaults;
    }
  }

  updateProactivePolicy(patch: PersonalProactivePolicyPatch, now = new Date()): PersonalProactivePolicy {
    const current = this.getProactivePolicy(now);
    const next: PersonalProactivePolicy = {
      quiet_hours_enabled:
        patch.quiet_hours_enabled !== undefined ? Boolean(patch.quiet_hours_enabled) : current.quiet_hours_enabled,
      quiet_hours_start:
        patch.quiet_hours_start !== undefined
          ? validateTimeHHMM(patch.quiet_hours_start, '免打扰开始时间')
          : current.quiet_hours_start,
      quiet_hours_end:
        patch.quiet_hours_end !== undefined
          ? validateTimeHHMM(patch.quiet_hours_end, '免打扰结束时间')
          : current.quiet_hours_end,
      urgent_breaks_quiet_hours:
        patch.urgent_breaks_quiet_hours !== undefined
          ? Boolean(patch.urgent_breaks_quiet_hours)
          : current.urgent_breaks_quiet_hours,
      cooldown_minutes:
        patch.cooldown_minutes !== undefined
          ? Math.max(0, Math.min(1440, Math.round(patch.cooldown_minutes)))
          : current.cooldown_minutes,
      daily_push_cap:
        patch.daily_push_cap !== undefined
          ? Math.max(1, Math.min(50, Math.round(patch.daily_push_cap)))
          : current.daily_push_cap,
      morning_briefing_enabled:
        patch.morning_briefing_enabled !== undefined
          ? Boolean(patch.morning_briefing_enabled)
          : current.morning_briefing_enabled,
      morning_briefing_time:
        patch.morning_briefing_time !== undefined
          ? validateTimeHHMM(patch.morning_briefing_time, '早报时间')
          : current.morning_briefing_time,
      morning_briefing_weekdays_only:
        patch.morning_briefing_weekdays_only !== undefined
          ? Boolean(patch.morning_briefing_weekdays_only)
          : current.morning_briefing_weekdays_only,
      push_enabled_targets:
        patch.push_enabled_targets !== undefined
          ? [...new Set(patch.push_enabled_targets.map((v) => v.trim()).filter(Boolean))]
          : current.push_enabled_targets,
      push_min_severity:
        patch.push_min_severity !== undefined ? patch.push_min_severity : current.push_min_severity,
      updated_at: now.toISOString(),
    };

    this.db
      .prepare(
        `INSERT INTO personal_proactive_policy (id, json, updated_at)
         VALUES (1, ?, ?)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
      )
      .run(JSON.stringify(next), next.updated_at);

    this.syncMorningBriefingTask(next, now);
    this.options.onChanged?.();
    return next;
  }

  private syncMorningBriefingTask(policy: PersonalProactivePolicy, now = new Date()): void {
    const cronExpr = buildMorningBriefingCron(
      policy.morning_briefing_time,
      policy.morning_briefing_weekdays_only,
    );
    const existing = this.getTask(MORNING_BRIEFING_TASK_ID);
    const nowIso = now.toISOString();

    if (!policy.morning_briefing_enabled) {
      if (existing && existing.enabled) {
        this.disarmTask(MORNING_BRIEFING_TASK_ID);
        this.db
          .prepare('UPDATE personal_tasks SET enabled = 0, next_run_at = NULL, updated_at = ? WHERE id = ?')
          .run(nowIso, MORNING_BRIEFING_TASK_ID);
      }
      return;
    }

    const nextRun = validateSchedule('cron', cronExpr, null);
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO personal_tasks
           (id, title, prompt, kind, cron_expr, run_at, enabled, last_status, next_run_at, created_at, updated_at)
           VALUES (?, ?, ?, 'cron', ?, NULL, 1, 'idle', ?, ?, ?)`,
        )
        .run(
          MORNING_BRIEFING_TASK_ID,
          '每日早报',
          MORNING_BRIEFING_DEFAULT_PROMPT,
          cronExpr,
          nextRun ? nextRun.toISOString() : null,
          nowIso,
          nowIso,
        );
    } else {
      this.db
        .prepare(
          `UPDATE personal_tasks
           SET cron_expr = ?, enabled = 1, next_run_at = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(cronExpr, nextRun ? nextRun.toISOString() : null, nowIso, MORNING_BRIEFING_TASK_ID);
    }
    const task = this.getTask(MORNING_BRIEFING_TASK_ID);
    if (task?.enabled) {
      this.armTask(task);
    }
  }

  enqueueDeferredPush(card: HomeSignalCard, deliverAfter: Date, now = new Date()): void {
    const nowIso = now.toISOString();
    this.db
      .prepare(
        `INSERT INTO personal_deferred_pushes
         (id, card_id, task_id, severity, card_json, deliver_after, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      )
      .run(
        randomUUID(),
        card.id,
        card.task_id ?? null,
        card.severity,
        JSON.stringify(card),
        deliverAfter.toISOString(),
        nowIso,
        nowIso,
      );
  }

  countPendingDeferredPushes(): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM personal_deferred_pushes WHERE status = 'pending'")
      .get() as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  }

  countDueDeferredPushes(now = new Date()): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM personal_deferred_pushes WHERE status = 'pending' AND deliver_after <= ?")
      .get(now.toISOString()) as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  }

  claimDueDeferredPushes(now = new Date()): Array<{ id: string; card: HomeSignalCard }> {
    const nowIso = now.toISOString();
    const rows = this.db
      .prepare(
        `SELECT id, card_id, card_json FROM personal_deferred_pushes
         WHERE status = 'pending' AND deliver_after <= ?
         ORDER BY created_at ASC`,
      )
      .all(nowIso) as Array<{ id: string; card_id: string; card_json: string }>;

    const claimed: Array<{ id: string; card: HomeSignalCard }> = [];
    for (const row of rows) {
      // Skip if user already resolved/dismissed the card before quiet hours ended
      const cardRow = this.db
        .prepare('SELECT status FROM personal_briefing_items WHERE id = ?')
        .get(row.card_id) as { status?: string } | undefined;
      if (cardRow && cardRow.status !== 'active') {
        this.markDeferredPushResult(row.id, 'skipped', now);
        continue;
      }
      try {
        const card = JSON.parse(row.card_json) as HomeSignalCard;
        claimed.push({ id: row.id, card });
      } catch {
        this.markDeferredPushResult(row.id, 'skipped', now);
      }
    }
    return claimed;
  }

  markDeferredPushResult(id: string, status: 'sent' | 'skipped', now = new Date()): void {
    this.db
      .prepare('UPDATE personal_deferred_pushes SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, now.toISOString(), id);
  }

  countPushesSentToday(now = new Date()): number {
    const row = this.db
      .prepare("SELECT COUNT(*) AS count FROM personal_push_log WHERE date_key = ? AND status = 'sent'")
      .get(localDateKey(now)) as { count?: number } | undefined;
    return Number(row?.count ?? 0);
  }

  hasPushBeenDelivered(deliveryId: string): boolean {
    const row = this.db
      .prepare("SELECT 1 AS hit FROM personal_push_log WHERE delivery_id = ? AND status = 'sent' LIMIT 1")
      .get(deliveryId) as { hit?: number } | undefined;
    return Boolean(row?.hit);
  }

  recordPushDelivery(entry: {
    cardId: string;
    targetKey: string;
    deliveryId: string;
    status: 'sent' | 'failed';
    now?: Date;
  }): void {
    const at = entry.now ?? new Date();
    this.db
      .prepare(
        `INSERT INTO personal_push_log (id, date_key, card_id, target_key, delivery_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(delivery_id) DO UPDATE SET status = excluded.status, created_at = excluded.created_at`,
      )
      .run(
        randomUUID(),
        localDateKey(at),
        entry.cardId,
        entry.targetKey,
        entry.deliveryId,
        entry.status,
        at.toISOString(),
      );
  }
}

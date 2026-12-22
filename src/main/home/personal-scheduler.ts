import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { Cron } from 'croner';
import type {
  HomeSignalCard,
  HomeSignalSeverity,
  PersonalAutomationCreateInput,
  PersonalAutomationKind,
  PersonalAutomationLastStatus,
  PersonalAutomationRun,
  PersonalAutomationTask,
  PersonalAutomationUpdateInput,
} from '../../shared/home-contracts';

export type PersonalTaskExecutionResult = {
  text: string;
  severity?: HomeSignalSeverity;
};

export type PersonalTaskExecutor = (task: PersonalAutomationTask) => Promise<PersonalTaskExecutionResult>;

export type PersonalSchedulerOptions = {
  dbPath: string;
  executeTask: PersonalTaskExecutor;
  onChanged?: () => void;
  onCardSurfaced?: (card: HomeSignalCard) => void;
};

const HEARTBEAT_OK_RE = /^HEARTBEAT_OK\b[\s.。!！]*$/i;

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
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  }

  start(): void {
    if (this.started || this.disposed) return;
    this.started = true;
    for (const task of this.listTasks()) {
      if (task.enabled) {
        this.armTask(task);
      }
    }
  }

  stop(): void {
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
    return {
      id,
      title: String(row.title),
      prompt: String(row.prompt),
      kind: (row.kind === 'once' || row.kind === 'heartbeat' ? row.kind : 'cron') as PersonalAutomationKind,
      cron_expr: typeof row.cron_expr === 'string' ? row.cron_expr : null,
      run_at: typeof row.run_at === 'string' ? row.run_at : null,
      enabled: Number(row.enabled) === 1,
      last_run_at: typeof row.last_run_at === 'string' ? row.last_run_at : null,
      last_status: String(row.last_status || 'idle') as PersonalAutomationLastStatus,
      last_summary: typeof row.last_summary === 'string' ? row.last_summary : null,
      last_error: typeof row.last_error === 'string' ? row.last_error : null,
      next_run_at: liveNext ?? (typeof row.next_run_at === 'string' ? row.next_run_at : null),
      created_at: String(row.created_at),
      updated_at: String(row.updated_at),
    };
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
            .prepare('SELECT * FROM personal_task_runs ORDER BY started_at DESC LIMIT ?')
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
    const prompt = input.prompt.trim();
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
         (id, title, prompt, kind, cron_expr, run_at, enabled, last_status, next_run_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?, ?)`,
      )
      .run(
        id,
        title,
        prompt,
        kind,
        cronExpr,
        runAt,
        enabled ? 1 : 0,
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

    const nextTitle = patch.title !== undefined ? patch.title.trim() : existing.title;
    const nextPrompt = patch.prompt !== undefined ? patch.prompt.trim() : existing.prompt;
    if (!nextTitle) throw new Error('定时任务标题不能为空。');
    if (!nextPrompt) throw new Error('定时任务指令内容不能为空。');

    const nextCron =
      existing.kind === 'once'
        ? null
        : patch.cron_expr !== undefined
          ? (patch.cron_expr ?? '').trim() || null
          : existing.cron_expr;
    const nextRunAtStr =
      existing.kind === 'once'
        ? patch.run_at !== undefined
          ? (patch.run_at ?? '').trim() || null
          : existing.run_at
        : null;
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;

    const nextRunDate = validateSchedule(existing.kind, nextCron, nextRunAtStr);
    const nowIso = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE personal_tasks
         SET title = ?, prompt = ?, cron_expr = ?, run_at = ?, enabled = ?, next_run_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        nextTitle,
        nextPrompt,
        nextCron,
        nextRunAtStr,
        nextEnabled ? 1 : 0,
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
    this.db.prepare("UPDATE personal_briefing_items SET status = 'dismissed' WHERE task_id = ?").run(taskId);
    this.options.onChanged?.();
    return { ok: true };
  }

  async runTaskNow(taskId: string): Promise<PersonalAutomationRun> {
    const task = this.getTask(taskId);
    if (!task) throw new Error('未找到指定的定时任务。');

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
      const outcome = await this.options.executeTask(task);
      const finishedAt = new Date().toISOString();
      const silent = isSilentHeartbeatReply(outcome.text);

      let surfacedCardId: string | null = null;
      let surfacedCard: HomeSignalCard | null = null;
      let summary = '静默通过（无需打扰）';
      const status: PersonalAutomationRun['status'] = silent ? 'heartbeat_ok' : 'ok';

      if (!silent) {
        summary = summarizeReply(outcome.text);
        surfacedCardId = `automation:${randomUUID()}`;
        const severity = inferSeverity(outcome.text, outcome.severity);
        // Supersede previous active card from the same recurring task to prevent card pile-up
        this.db
          .prepare("UPDATE personal_briefing_items SET status = 'resolved', updated_at = ? WHERE task_id = ? AND status = 'active'")
          .run(finishedAt, task.id);
        this.db
          .prepare(
            `INSERT INTO personal_briefing_items
             (id, task_id, severity, title, summary, detail_markdown, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
          )
          .run(
            surfacedCardId,
            task.id,
            severity,
            task.title,
            summary,
            outcome.text.trim(),
            finishedAt,
            finishedAt,
          );
        surfacedCard = {
          id: surfacedCardId,
          source_kind: 'automation',
          task_id: task.id,
          signal_key: `automation:${task.id}`,
          mode: 'execution',
          severity,
          title: task.title,
          summary,
          detail_markdown: outcome.text.trim(),
          source_label: '小黑定时巡检',
          certainty: 'computed',
          actions: [
            { id: 'ask_assistant', label: '深入追问小黑', kind: 'open_assistant', primary: true },
            { id: 'dismiss', label: '标为已阅', kind: 'dismiss' },
          ],
          updated_at: finishedAt,
        };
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

    return rows.map((row) => ({
      id: String(row.id),
      source_kind: 'automation',
      task_id: typeof row.task_id === 'string' ? row.task_id : undefined,
      signal_key: `automation:${String(row.task_id ?? row.id)}`,
      mode: 'execution',
      severity: (row.severity as HomeSignalSeverity) || 'normal',
      title: String(row.title),
      summary: String(row.summary),
      detail_markdown: String(row.detail_markdown),
      source_label: '小黑定时巡检',
      certainty: 'computed',
      actions: [
        { id: 'ask_assistant', label: '深入追问小黑', kind: 'open_assistant', primary: true },
        { id: 'dismiss', label: '标为已阅', kind: 'dismiss' },
      ],
      updated_at: String(row.updated_at),
    }));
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
}

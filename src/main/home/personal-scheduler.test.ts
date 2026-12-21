import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PersonalScheduler, isSilentHeartbeatReply } from './personal-scheduler';

const tempDirs: string[] = [];

function createTempDbPath(): string {
  const dir = mkdtempSync(join(tmpdir(), 'seed-personal-scheduler-'));
  tempDirs.push(dir);
  return join(dir, 'personal-automations.db');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('PersonalScheduler (croner + SQLite + HEARTBEAT_OK)', () => {
  it('recognizes silent HEARTBEAT_OK replies cleanly', () => {
    expect(isSilentHeartbeatReply('HEARTBEAT_OK')).toBe(true);
    expect(isSilentHeartbeatReply('  heartbeat_ok.  ')).toBe(true);
    expect(isSilentHeartbeatReply('发现 2 笔延期订单：MO-26042、MO-26045')).toBe(false);
  });

  it('persists cron tasks across restarts, suppresses HEARTBEAT_OK noise, and surfaces actionable briefing cards', async () => {
    const dbPath = createTempDbPath();
    let mode: 'silent' | 'alert' = 'silent';
    const onChanged = vi.fn();

    const scheduler1 = new PersonalScheduler({
      dbPath,
      executeTask: async () => ({
        text:
          mode === 'silent'
            ? 'HEARTBEAT_OK'
            : '发现 **1 笔高风险延期订单**：MO-26042 交期逾期 3 天，请尽快确认改期。',
      }),
      onChanged,
    });
    scheduler1.start();

    const task = scheduler1.createTask({
      title: '生产交期风险心跳',
      prompt: '巡检延期订单；无异常回复 HEARTBEAT_OK',
      kind: 'heartbeat',
      cron_expr: '0 */2 * * *',
    });
    expect(task.enabled).toBe(true);
    expect(task.next_run_at).toBeTruthy();

    // Run 1: silent heartbeat -> zero briefing cards created
    const run1 = await scheduler1.runTaskNow(task.id);
    expect(run1.status).toBe('heartbeat_ok');
    expect(run1.surfaced_card_id).toBeNull();
    expect(scheduler1.listActiveBriefingCards()).toHaveLength(0);

    // Run 2: actionable alert -> surfaces card with high severity
    mode = 'alert';
    const run2 = await scheduler1.runTaskNow(task.id);
    expect(run2.status).toBe('ok');
    expect(run2.surfaced_card_id).toBeTruthy();
    const cards = scheduler1.listActiveBriefingCards();
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      source_kind: 'automation',
      severity: 'high',
      title: '生产交期风险心跳',
    });

    scheduler1.dispose();

    // Restart with a fresh instance pointing at the same SQLite DB -> state & card survive!
    const scheduler2 = new PersonalScheduler({
      dbPath,
      executeTask: async () => ({ text: 'HEARTBEAT_OK' }),
    });
    expect(scheduler2.listTasks()).toHaveLength(1);
    expect(scheduler2.listActiveBriefingCards()).toHaveLength(1);

    // Dismissing the card hides it from active briefing
    expect(scheduler2.dismissBriefingCard(cards[0]!.id)).toBe(true);
    expect(scheduler2.listActiveBriefingCards()).toHaveLength(0);

    scheduler2.dispose();
  });

  it('auto-disables one-shot tasks after execution', async () => {
    const dbPath = createTempDbPath();
    const scheduler = new PersonalScheduler({
      dbPath,
      executeTask: async () => ({ text: '提醒：今天 10:00 确认 MO-26042 交期回执。' }),
    });
    const futureIso = new Date(Date.now() + 3_600_000).toISOString();
    const onceTask = scheduler.createTask({
      title: 'MO-26042 交期确认提醒',
      prompt: '提醒我确认 MO-26042',
      kind: 'once',
      run_at: futureIso,
    });
    expect(onceTask.enabled).toBe(true);

    const run = await scheduler.runTaskNow(onceTask.id);
    expect(run.status).toBe('ok');
    expect(scheduler.getTask(onceTask.id)?.enabled).toBe(false);
    scheduler.dispose();
  });
});

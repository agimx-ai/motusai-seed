import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildMorningBriefingCron,
  computeQuietHoursEndTime,
  createDefaultProactivePolicy,
  isSilentHeartbeatReply,
  isWithinQuietHours,
  MORNING_BRIEFING_TASK_ID,
  PersonalScheduler,
} from './personal-scheduler';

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

  it('catches up once tasks missed within 24h and surfaces confirmation cards for tasks missed >24h', async () => {
    const dbPath = createTempDbPath();
    const executedIds: string[] = [];
    const surfacedCards: string[] = [];

    const scheduler = new PersonalScheduler({
      dbPath,
      executeTask: async (task) => {
        executedIds.push(task.id);
        return { text: `补发提醒：${task.title}` };
      },
      onCardSurfaced: (card) => {
        surfacedCards.push(card.id);
      },
    });

    const recentMissedIso = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const staleMissedIso = new Date(Date.now() - 30 * 60 * 60 * 1000).toISOString();

    const recentTask = scheduler.createTask({
      title: '给客户回电话',
      prompt: '提醒我给客户回电话',
      kind: 'once',
      run_at: recentMissedIso,
    });
    const staleTask = scheduler.createTask({
      title: '昨天早会纪要汇总',
      prompt: '发送昨天早会纪要',
      kind: 'once',
      run_at: staleMissedIso,
    });

    // Manually mark started via start() and await explicit reconcileSchedules
    scheduler.start();
    await scheduler.reconcileSchedules();

    // Recent (<24h) task executed automatically with delayed tag
    expect(executedIds).toEqual([recentTask.id]);
    expect(scheduler.getTask(recentTask.id)?.enabled).toBe(false);

    // Stale (>24h) task was NOT auto-executed, disabled, and turned into a missed confirmation card
    expect(scheduler.getTask(staleTask.id)?.enabled).toBe(false);

    const cards = scheduler.listActiveBriefingCards();
    expect(cards).toHaveLength(2);
    const delayedCard = cards.find((c) => c.task_id === recentTask.id)!;
    expect(delayedCard.source_label).toContain('延迟触发');
    expect(delayedCard.summary).toContain('延迟触发');

    const missedCard = cards.find((c) => c.task_id === staleTask.id)!;
    expect(missedCard.title).toContain('错过的提醒');
    expect(missedCard.actions?.some((a) => a.id === 'run_missed_task')).toBe(true);
    expect(scheduler.getBriefingCardTaskId(missedCard.id)).toBe(staleTask.id);
    expect(surfacedCards.length).toBeGreaterThanOrEqual(2);

    scheduler.dispose();
  });

  it('catches up missed recurring cron slots on wake without double-running freshly created tasks', async () => {
    const dbPath = createTempDbPath();
    const executedIds: string[] = [];
    const scheduler = new PersonalScheduler({
      dbPath,
      executeTask: async (task) => {
        executedIds.push(task.id);
        return { text: '巡检完成：发现 1 项需关注。' };
      },
    });

    const cronTask = scheduler.createTask({
      title: '每小时交期巡检',
      prompt: '检查交期',
      kind: 'cron',
      cron_expr: '0 * * * *',
    });

    scheduler.start();
    await scheduler.reconcileSchedules(new Date());
    // Created just now -> must NOT falsely catch up an older slot
    expect(executedIds).toHaveLength(0);

    // Simulate waking up 2 hours later without having run the skipped hourly slot
    const twoHoursLater = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const result = await scheduler.reconcileSchedules(twoHoursLater);
    expect(result.caughtUpTaskIds).toContain(cronTask.id);
    expect(executedIds).toEqual([cronTask.id]);

    scheduler.dispose();
  });

  it('persists dismissed local home signals across restarts and prunes expired entries', () => {
    const dbPath = createTempDbPath();
    const scheduler1 = new PersonalScheduler({
      dbPath,
      executeTask: async () => ({ text: 'HEARTBEAT_OK' }),
    });
    const now = new Date('2026-12-22T12:00:00.000Z');
    scheduler1.markLocalSignalDismissed('meeting:m1:action:0', 'meeting', now);
    scheduler1.markLocalSignalDismissed(
      'meeting:m-old:action:0',
      'meeting',
      new Date('2026-10-01T00:00:00.000Z'),
    );
    scheduler1.dispose();

    const scheduler2 = new PersonalScheduler({
      dbPath,
      executeTask: async () => ({ text: 'HEARTBEAT_OK' }),
    });
    const dismissed = scheduler2.listDismissedLocalSignalIds(now);
    expect(dismissed.has('meeting:m1:action:0')).toBe(true);
    expect(dismissed.has('meeting:m-old:action:0')).toBe(false);
    scheduler2.dispose();
  });

  it('evaluates overnight and daytime quiet hours accurately and manages morning briefing policy across restarts', () => {
    const policy = createDefaultProactivePolicy();
    expect(isWithinQuietHours(policy, new Date(2026, 11, 22, 23, 15))).toBe(true);
    expect(isWithinQuietHours(policy, new Date(2026, 11, 23, 7, 45))).toBe(true);
    expect(isWithinQuietHours(policy, new Date(2026, 11, 23, 8, 0))).toBe(false);
    expect(isWithinQuietHours(policy, new Date(2026, 11, 23, 14, 0))).toBe(false);

    const endFromNight = computeQuietHoursEndTime(policy, new Date(2026, 11, 22, 23, 15));
    expect(endFromNight.getDate()).toBe(23);
    expect(endFromNight.getHours()).toBe(8);
    expect(endFromNight.getMinutes()).toBe(0);

    const daytimePolicy = { ...policy, quiet_hours_start: '12:00', quiet_hours_end: '14:00' };
    expect(isWithinQuietHours(daytimePolicy, new Date(2026, 11, 22, 12, 30))).toBe(true);
    expect(isWithinQuietHours(daytimePolicy, new Date(2026, 11, 22, 15, 0))).toBe(false);

    expect(buildMorningBriefingCron('08:30', true)).toBe('30 8 * * 1-5');
    expect(buildMorningBriefingCron('09:05', false)).toBe('5 9 * * *');

    const dbPath = createTempDbPath();
    const s1 = new PersonalScheduler({ dbPath, executeTask: async () => ({ text: 'HEARTBEAT_OK' }) });
    const updated = s1.updateProactivePolicy({
      morning_briefing_enabled: true,
      morning_briefing_time: '08:30',
      morning_briefing_weekdays_only: true,
      quiet_hours_start: '22:30',
      push_enabled_targets: ['notification_delivery:wecom:u1'],
    });
    expect(updated.morning_briefing_enabled).toBe(true);
    const morningTask = s1.getTask(MORNING_BRIEFING_TASK_ID);
    expect(morningTask).toMatchObject({
      id: MORNING_BRIEFING_TASK_ID,
      title: '每日早报',
      cron_expr: '30 8 * * 1-5',
      enabled: true,
    });
    s1.dispose();

    const s2 = new PersonalScheduler({ dbPath, executeTask: async () => ({ text: 'HEARTBEAT_OK' }) });
    expect(s2.getProactivePolicy()).toMatchObject({
      morning_briefing_enabled: true,
      morning_briefing_time: '08:30',
      quiet_hours_start: '22:30',
      push_enabled_targets: ['notification_delivery:wecom:u1'],
    });
    s2.updateProactivePolicy({ morning_briefing_enabled: false });
    expect(s2.getTask(MORNING_BRIEFING_TASK_ID)?.enabled).toBe(false);
    s2.dispose();
  });

  it('suppresses unchanged duplicate alerts within cooldown and manages deferred quiet-hours pushes + daily idempotency', async () => {
    const dbPath = createTempDbPath();
    const surfaced: string[] = [];
    const scheduler = new PersonalScheduler({
      dbPath,
      executeTask: async () => ({ text: '紧急告警：MO-26042 缺料阻塞产线，请尽快联系精工机电。' }),
      onCardSurfaced: (card) => surfaced.push(card.id),
    });

    const task = scheduler.createTask({
      title: '物料齐套监控',
      prompt: '检查物料齐套',
      kind: 'heartbeat',
      cron_expr: '0 */2 * * *',
    });

    const r1 = await scheduler.runTaskNow(task.id);
    expect(r1.status).toBe('ok');
    expect(surfaced).toHaveLength(1);

    // Second run with identical alert inside 4h cooldown -> stays silent, zero duplicate alert
    const r2 = await scheduler.runTaskNow(task.id);
    expect(r2.status).toBe('heartbeat_ok');
    expect(r2.summary).toContain('冷却期内保持静默');
    expect(surfaced).toHaveLength(1);

    // Deferred quiet-hours queue: skips cards dismissed before morning, delivers active ones
    const activeCard = scheduler.listActiveBriefingCards()[0]!;
    const deliverAt = new Date('2026-12-23T08:00:00.000Z');
    scheduler.enqueueDeferredPush(activeCard, deliverAt, new Date('2026-12-22T23:00:00.000Z'));
    expect(scheduler.countPendingDeferredPushes()).toBe(1);
    expect(scheduler.claimDueDeferredPushes(new Date('2026-12-23T07:59:00.000Z'))).toHaveLength(0);

    const claimed = scheduler.claimDueDeferredPushes(new Date('2026-12-23T08:01:00.000Z'));
    expect(claimed).toHaveLength(1);
    expect(claimed[0]!.card.id).toBe(activeCard.id);
    scheduler.markDeferredPushResult(claimed[0]!.id, 'sent');
    expect(scheduler.countPendingDeferredPushes()).toBe(0);

    // Dismissed card should be skipped automatically when morning arrives
    scheduler.enqueueDeferredPush(activeCard, deliverAt, new Date('2026-12-22T23:30:00.000Z'));
    scheduler.dismissBriefingCard(activeCard.id);
    expect(scheduler.claimDueDeferredPushes(new Date('2026-12-23T08:01:00.000Z'))).toHaveLength(0);
    expect(scheduler.countPendingDeferredPushes()).toBe(0);

    // Push delivery log tracks daily count & delivery_id idempotency
    const day = new Date(2026, 11, 23, 9, 0);
    expect(scheduler.hasPushBeenDelivered('xiaohei-abc')).toBe(false);
    scheduler.recordPushDelivery({
      cardId: activeCard.id,
      targetKey: 'notification_delivery:wecom:u1',
      deliveryId: 'xiaohei-abc',
      status: 'sent',
      now: day,
    });
    expect(scheduler.hasPushBeenDelivered('xiaohei-abc')).toBe(true);
    expect(scheduler.countPushesSentToday(day)).toBe(1);

    // Updating task kind + deleting task removes its run history cleanly so no orphan runs leak
    const switched = scheduler.updateTask(task.id, {
      kind: 'cron',
      cron_expr: '0 17 * * 5',
      title: '周五下午盘点',
    });
    expect(switched.kind).toBe('cron');
    expect(switched.cron_expr).toBe('0 17 * * 5');
    expect(scheduler.listRuns().length).toBeGreaterThan(0);

    scheduler.deleteTask(task.id);
    expect(scheduler.listRuns()).toHaveLength(0);

    scheduler.dispose();
  });

  it('persists playbook_config, data_fingerprint, and workbench deep_link briefing metadata across restarts (M-4)', async () => {
    const dbPath = createTempDbPath();
    const s1 = new PersonalScheduler({
      dbPath,
      executeTask: async (task) => ({
        text: `「${task.playbook_config?.playbook_name}」已完成 0 Token 抓数，共 3 条。`,
        severity: 'normal',
        workbench_id: task.playbook_config?.target_workbench_id,
        workbench_name: task.playbook_config?.target_workbench_name,
        source_label: '代劳巡检（0 Token）· AFU 发货速览',
        deep_link: { target: 'workbench', appId: task.playbook_config?.target_workbench_id },
        data_fingerprint: 'fp_orders_v1',
      }),
    });

    const created = s1.createTask({
      title: 'AFU 发货 0-Token 巡检',
      kind: 'cron',
      cron_expr: '0 9 * * 1-5',
      playbook_config: {
        playbook_id: 'workbench:afu-shipments',
        playbook_name: 'AFU 发货采集',
        target_workbench_id: 'afu-overview',
        target_workbench_name: 'AFU 发货速览',
        target_collection: 'shipments',
        notify_workbench_badge: true,
        report_mode: 'on_change',
      },
    });
    expect(created.playbook_config?.playbook_id).toBe('workbench:afu-shipments');
    expect(created.prompt).toContain('AFU 发货采集');

    const run = await s1.runTaskNow(created.id);
    expect(run.status).toBe('ok');
    expect(s1.getTaskDataFingerprint(created.id)).toBe('fp_orders_v1');
    s1.dispose();

    // Reload from SQLite and confirm full persistence
    const s2 = new PersonalScheduler({ dbPath, executeTask: async () => ({ text: 'HEARTBEAT_OK' }) });
    const reloaded = s2.getTask(created.id);
    expect(reloaded?.playbook_config).toMatchObject({
      playbook_id: 'workbench:afu-shipments',
      target_workbench_id: 'afu-overview',
      target_collection: 'shipments',
      notify_workbench_badge: true,
    });
    expect(s2.getTaskDataFingerprint(created.id)).toBe('fp_orders_v1');
    const cards = s2.listActiveBriefingCards();
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      workbench_id: 'afu-overview',
      workbench_name: 'AFU 发货速览',
      source_label: '代劳巡检（0 Token）· AFU 发货速览',
      deep_link: { target: 'workbench', appId: 'afu-overview' },
    });
    s2.dispose();
  });
});

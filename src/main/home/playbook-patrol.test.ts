import { describe, expect, it } from 'vitest';
import type { BrowserPlaybookRunResult } from '../../shared/browser-playbook';
import type { PersonalAutomationPlaybookConfig, PersonalAutomationTask } from '../../shared/home-contracts';
import { buildPlaybookPatrolOutcome, extractPlaybookPatrolPayload } from './playbook-patrol';

function makeTask(config: PersonalAutomationPlaybookConfig): PersonalAutomationTask {
  const now = new Date().toISOString();
  return {
    id: 'task-patrol-1',
    title: 'AFU 发货后台巡检',
    prompt: '运行代劳剧本后台巡检',
    kind: 'cron',
    cron_expr: '0 9 * * 1-5',
    run_at: null,
    enabled: true,
    playbook_config: config,
    last_run_at: null,
    last_status: 'idle',
    last_summary: null,
    last_error: null,
    next_run_at: null,
    created_at: now,
    updated_at: now,
  };
}

function makeRunResult(overrides: Partial<BrowserPlaybookRunResult> = {}): BrowserPlaybookRunResult {
  return {
    ok: true,
    playbook_id: 'workbench:afu-shipments',
    playbook_name: 'AFU 发货采集',
    run_mode: 'deterministic',
    steps_total: 3,
    steps_executed: 3,
    healed_steps: [],
    outputs: {
      orders_table: {
        rows: [
          { 订单号: 'AFU-001', 客户: '华南仓', 状态: '正常' },
          { 订单号: 'AFU-002', 客户: '华东仓', 状态: '延迟' },
        ],
      },
    },
    downloads: [],
    final_url: 'http://192.168.2.58:18292/workbench',
    final_title: 'AFU Agent OS',
    ...overrides,
  };
}

describe('playbook-patrol (M-4)', () => {
  it('maps columns, emits Home briefing + sidebar badge on first run, and stays silent HEARTBEAT_OK when unchanged', () => {
    const config: PersonalAutomationPlaybookConfig = {
      playbook_id: 'workbench:afu-shipments',
      playbook_name: 'AFU 发货采集',
      target_workbench_id: 'afu-overview',
      target_workbench_name: 'AFU 发货速览',
      target_collection: 'shipments',
      column_map: { 订单号: 'order_no', 客户: 'customer', 状态: 'status' },
      report_mode: 'on_change',
      notify_workbench_badge: true,
    };
    const task = makeTask(config);
    const runResult = makeRunResult();

    const payload = extractPlaybookPatrolPayload(runResult, config);
    expect(payload.rows).toEqual([
      { order_no: 'AFU-001', customer: '华南仓', status: '正常' },
      { order_no: 'AFU-002', customer: '华东仓', status: '延迟' },
    ]);

    // First run -> changed -> surfaces briefing card + workbench red dot badge
    const first = buildPlaybookPatrolOutcome({
      task,
      config,
      runResult,
      payload,
      rowsWritten: 2,
      previousFingerprint: null,
    });
    expect(first.text).toContain('0 Token 后台静默抓取');
    expect(first.text).toContain('AFU 发货速览');
    expect(first.workbench_id).toBe('afu-overview');
    expect(first.deep_link).toEqual({ target: 'workbench', appId: 'afu-overview' });
    expect(first.badge).toEqual({
      appId: 'afu-overview',
      count: 2,
      dot: true,
      tone: 'info',
    });

    // Second run with identical data -> stays silent HEARTBEAT_OK & no badge noise
    const second = buildPlaybookPatrolOutcome({
      task,
      config,
      runResult,
      payload,
      rowsWritten: 2,
      previousFingerprint: payload.dataFingerprint,
    });
    expect(second.text).toBe('HEARTBEAT_OK');
    expect(second.badge).toBeNull();
  });

  it('escalates severity to high + danger badge when alert_keywords match even if fingerprint unchanged', () => {
    const config: PersonalAutomationPlaybookConfig = {
      playbook_id: 'pb_orders',
      target_workbench_id: 'afu-overview',
      target_workbench_name: 'AFU 发货速览',
      report_mode: 'on_change',
      alert_keywords: ['延迟', '缺货'],
    };
    const runResult = makeRunResult();
    const payload = extractPlaybookPatrolPayload(runResult, config);
    expect(payload.matchedKeywords).toEqual(['延迟']);

    const outcome = buildPlaybookPatrolOutcome({
      task: makeTask(config),
      config,
      runResult,
      payload,
      rowsWritten: 0,
      previousFingerprint: payload.dataFingerprint,
    });
    expect(outcome.severity).toBe('high');
    expect(outcome.text).toContain('命中关注关键词');
    expect(outcome.badge).toEqual({
      appId: 'afu-overview',
      count: 2,
      dot: true,
      tone: 'danger',
    });
  });

  it('surfaces a polite non-blocking login-required briefing when unattended background run hits a login page', () => {
    const config: PersonalAutomationPlaybookConfig = {
      playbook_id: 'pb_erp',
      playbook_name: 'ERP 发货单',
      target_workbench_id: 'erp-wb',
      target_workbench_name: 'ERP 看板',
    };
    const runResult = makeRunResult({
      ok: false,
      outputs: {},
      error: 'LOGIN_REQUIRED: 运行「ERP 发货单」需要先完成网页登录，请打开「代劳」完成后再试。',
    });
    const payload = extractPlaybookPatrolPayload(runResult, config);
    const outcome = buildPlaybookPatrolOutcome({
      task: makeTask(config),
      config,
      runResult,
      payload,
      rowsWritten: 0,
      previousFingerprint: null,
    });
    expect(outcome.loginRequired).toBe(true);
    expect(outcome.severity).toBe('high');
    expect(outcome.source_label).toBe('代劳巡检 · 需重新登录');
    expect(outcome.badge).toEqual({
      appId: 'erp-wb',
      count: 1,
      dot: true,
      tone: 'warning',
    });
  });
});

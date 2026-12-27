// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  PersonalAutomationRun,
  PersonalAutomationTask,
  PersonalProactiveStateSnapshot,
} from '../../../shared/home-contracts';
import {
  AutomationsDrawer,
  buildSchedulePayload,
  formatTaskScheduleHuman,
  parseTaskToScheduleDraft,
} from './AutomationsDrawer';

vi.mock('@motus-ai/seed-sdk', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe('AutomationsDrawer schedule helpers', () => {
  it('converts human schedules to cron/heartbeat/once payloads and formats them back cleanly', () => {
    expect(
      buildSchedulePayload({
        frequency: 'weekdays',
        time: '09:30',
        weekday: 5,
        intervalHours: 2,
        runAtLocal: '2026-12-25T10:00',
        customCron: null,
      }),
    ).toEqual({ kind: 'cron', cron_expr: '30 9 * * 1-5', run_at: null });

    expect(
      buildSchedulePayload({
        frequency: 'weekly',
        time: '16:00',
        weekday: 5,
        intervalHours: 2,
        runAtLocal: '2026-12-25T10:00',
        customCron: null,
      }),
    ).toEqual({ kind: 'cron', cron_expr: '0 16 * * 5', run_at: null });

    expect(
      buildSchedulePayload({
        frequency: 'interval',
        time: '09:00',
        weekday: 5,
        intervalHours: 4,
        runAtLocal: '2026-12-25T10:00',
        customCron: null,
      }),
    ).toEqual({ kind: 'heartbeat', cron_expr: '0 */4 * * *', run_at: null });

    expect(formatTaskScheduleHuman({ kind: 'cron', cron_expr: '0 9 * * 1-5', run_at: null })).toBe('工作日 09:00');
    expect(formatTaskScheduleHuman({ kind: 'cron', cron_expr: '0 16 * * 5', run_at: null })).toBe('每周五 16:00');
    expect(formatTaskScheduleHuman({ kind: 'heartbeat', cron_expr: '0 */2 * * *', run_at: null })).toBe('每隔 2 小时');
    expect(formatTaskScheduleHuman({ kind: 'cron', cron_expr: '30 8 1 * *', run_at: null })).toBe('每月 1 日 08:30');

    const parsed = parseTaskToScheduleDraft({
      id: 't1',
      title: '周五汇总',
      prompt: '查订单',
      kind: 'cron',
      cron_expr: '0 16 * * 5',
      run_at: null,
      enabled: true,
      last_run_at: null,
      last_status: 'idle',
      last_summary: null,
      last_error: null,
      next_run_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    expect(parsed.frequency).toBe('weekly');
    expect(parsed.weekday).toBe(5);
    expect(parsed.time).toBe('16:00');
  });
});

describe('AutomationsDrawer UI', () => {
  const baseProactive: PersonalProactiveStateSnapshot = {
    policy: {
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
      updated_at: new Date().toISOString(),
    },
    targets: [],
    pushes_sent_today: 0,
    deferred_push_count: 0,
    in_quiet_hours: false,
  };

  let createMock: ReturnType<typeof vi.fn>;
  let updateMock: ReturnType<typeof vi.fn>;
  let updatePolicyMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    if (!HTMLElement.prototype.hasPointerCapture) {
      HTMLElement.prototype.hasPointerCapture = () => false;
    }
    if (!HTMLElement.prototype.releasePointerCapture) {
      HTMLElement.prototype.releasePointerCapture = () => {};
    }
    if (!HTMLElement.prototype.scrollIntoView) {
      HTMLElement.prototype.scrollIntoView = () => {};
    }
    createMock = vi.fn(async () => ({}));
    updateMock = vi.fn(async () => ({}));
    updatePolicyMock = vi.fn(async (patch) => ({
      ...baseProactive,
      policy: { ...baseProactive.policy, ...patch },
    }));
  });

  afterEach(() => {
    cleanup();
  });

  function installMock(tasks: PersonalAutomationTask[], runs: PersonalAutomationRun[], proactive = baseProactive) {
    (window as unknown as { motusSeed: Record<string, unknown> }).motusSeed = {
      homeAutomationsList: vi.fn(async () => ({ tasks, runs })),
      homeProactiveState: vi.fn(async () => proactive),
      homeAutomationsCreate: createMock,
      homeAutomationsUpdate: updateMock,
      homeAutomationsDelete: vi.fn(async () => ({ ok: true })),
      homeAutomationsRunNow: vi.fn(async () => ({ status: 'heartbeat_ok' })),
      homeProactiveUpdatePolicy: updatePolicyMock,
      subscribe: vi.fn(() => () => {}),
    };
  }

  it('hides orphaned runs from deleted tasks, removes refresh button and Cron/HEARTBEAT_OK jargon, and fixes cancel label', async () => {
    installMock(
      [],
      [
        {
          id: 'orphan-run',
          task_id: 'deleted-task-id',
          started_at: new Date().toISOString(),
          finished_at: new Date().toISOString(),
          status: 'error',
          summary: '测试拦截残留',
          surfaced_card_id: null,
          error: null,
        },
      ],
    );

    render(<AutomationsDrawer open onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('还没有个人定时任务')).toBeTruthy();
    });

    // Orphaned deleted-task runs must not show
    expect(screen.queryByText('已删除任务')).toBeNull();
    expect(screen.queryByText('最近执行记录')).toBeNull();
    // Manual refresh icon removed
    expect(screen.queryByLabelText('刷新定时任务')).toBeNull();

    // Open create form -> button flips cleanly to "取消" (never "+ 收起"), and shows human controls only
    fireEvent.click(screen.getByText('新建'));
    expect(screen.queryByText('收起')).toBeNull();
    expect(screen.getByText('取消', { selector: 'button span' })).toBeTruthy();
    expect(screen.queryByText(/Cron/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/HEARTBEAT_OK/)).toBeNull();

    fireEvent.change(screen.getByPlaceholderText(/任务名称/), { target: { value: '每周五查延期' } });
    fireEvent.click(screen.getByLabelText('执行频率'));
    fireEvent.click(await screen.findByRole('option', { name: '每周' }));
    expect(screen.getByRole('button', { name: '周五' })).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/到点让小黑做什么/), { target: { value: '查一下逾期订单' } });
    fireEvent.click(screen.getByText('保存任务'));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledWith({
        title: '每周五查延期',
        prompt: '查一下逾期订单',
        kind: 'cron',
        cron_expr: '0 9 * * 5',
        run_at: null,
      });
    });
  });

  it('collapses disabled morning briefing, replaces native checkbox & hides severity pills when no external push targets exist', async () => {
    installMock([], [], baseProactive);

    render(<AutomationsDrawer open onClose={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText('陪伴节奏与推送')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('陪伴节奏与推送'));

    await waitFor(() => {
      expect(screen.getByText('每日早报')).toBeTruthy();
    });

    // Morning briefing is OFF -> time & weekday buttons are hidden
    expect(screen.queryByLabelText('每日早报时间')).toBeNull();
    expect(screen.queryByText('仅工作日')).toBeNull();

    // Quiet hours has unified switch instead of native checkbox or "(Urgent)" text, and hides static cooldown telemetry
    expect(screen.getByRole('switch', { name: '紧急事项仍可提醒' })).toBeTruthy();
    expect(screen.queryByText(/Urgent/)).toBeNull();
    expect(screen.queryByText(/同类冷却/)).toBeNull();

    // External push has no targets -> severity pills are hidden
    expect(screen.queryByText('高优先+')).toBeNull();

    // Turning ON morning briefing reveals schedule controls
    fireEvent.click(screen.getByRole('switch', { name: '开启每日早报' }));
    await waitFor(() => {
      expect(screen.getByLabelText('每日早报时间')).toBeTruthy();
      expect(screen.getByText('仅工作日')).toBeTruthy();
    });
  });

  it('renders existing task with human schedule and supports editing in place', async () => {
    const task: PersonalAutomationTask = {
      id: 'task-1',
      title: '周五查延期',
      prompt: '查一下有没有逾期交期订单',
      kind: 'cron',
      cron_expr: '0 16 * * 5',
      run_at: null,
      enabled: true,
      last_run_at: null,
      last_status: 'heartbeat_ok',
      last_summary: null,
      last_error: null,
      next_run_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    installMock([task], []);

    render(<AutomationsDrawer open onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('每周五 16:00')).toBeTruthy();
      expect(screen.getByText('无异常')).toBeTruthy();
    });
    expect(screen.queryByText('0 16 * * 5')).toBeNull();

    fireEvent.click(screen.getByLabelText('编辑任务'));
    expect(screen.getByText('修改任务')).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue('周五查延期'), { target: { value: '周五下午查延期' } });
    fireEvent.click(screen.getByText('保存修改'));

    await waitFor(() => {
      expect(updateMock).toHaveBeenCalledWith('task-1', {
        title: '周五下午查延期',
        prompt: '查一下有没有逾期交期订单',
        kind: 'cron',
        cron_expr: '0 16 * * 5',
        run_at: null,
      });
    });
  });

  it('uses SDK TimePicker and DatePicker instead of native time/datetime-local inputs across both tabs', async () => {
    installMock([], [], {
      ...baseProactive,
      policy: { ...baseProactive.policy, morning_briefing_enabled: true },
    });

    const { container } = render(<AutomationsDrawer open onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('还没有个人定时任务')).toBeTruthy();
    });

    // Tasks tab create form: no native time or datetime-local inputs
    fireEvent.click(screen.getByText('新建'));
    expect(container.querySelector('input[type="time"]')).toBeNull();
    expect(container.querySelector('input[type="datetime-local"]')).toBeNull();

    // Clicking the execution time trigger opens the monochrome TimePicker popover
    const execTimeTrigger = screen.getByLabelText('执行时间');
    fireEvent.click(execTimeTrigger);

    await waitFor(() => {
      expect(screen.getByRole('group', { name: '时' })).toBeTruthy();
      expect(screen.getByRole('group', { name: '分' })).toBeTruthy();
    });

    // Select 14:30 without closing the outer drawer
    const hourGroup = screen.getByRole('group', { name: '时' });
    const minuteGroup = screen.getByRole('group', { name: '分' });
    fireEvent.click(hourGroup.querySelector('button[data-hour="14"]')!);
    fireEvent.click(minuteGroup.querySelector('button[data-minute="30"]')!);
    fireEvent.click(screen.getByRole('button', { name: '完成' }));

    expect(execTimeTrigger.textContent).toContain('14:30');

    // Submit and verify expected cron payload
    fireEvent.change(screen.getByPlaceholderText(/任务名称/), { target: { value: '下午巡检' } });
    fireEvent.change(screen.getByPlaceholderText(/到点让小黑做什么/), { target: { value: '检查订单' } });
    fireEvent.click(screen.getByText('保存任务'));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledWith({
        title: '下午巡检',
        prompt: '检查订单',
        kind: 'cron',
        cron_expr: '30 14 * * 1-5',
        run_at: null,
      });
    });

    // Switching to "仅一次" renders both DatePicker and TimePicker triggers
    fireEvent.click(screen.getByText('新建'));
    fireEvent.click(screen.getByLabelText('执行频率'));
    fireEvent.click(await screen.findByRole('option', { name: '仅一次' }));
    expect(container.querySelector('input[type="datetime-local"]')).toBeNull();
    expect(screen.getByLabelText('提醒日期')).toBeTruthy();
    expect(screen.getByLabelText('提醒时间')).toBeTruthy();

    // Rhythm tab also has zero native time inputs
    fireEvent.click(screen.getByText('陪伴节奏与推送'));
    await waitFor(() => {
      expect(screen.getByLabelText('每日早报时间')).toBeTruthy();
      expect(screen.getByLabelText('免打扰开始时间')).toBeTruthy();
      expect(screen.getByLabelText('免打扰结束时间')).toBeTruthy();
    });
    expect(container.querySelector('input[type="time"]')).toBeNull();
    expect(container.querySelector('input[type="datetime-local"]')).toBeNull();
  });

  it('creates a 0-Token Delegate Playbook scheduled patrol with workbench target and renders badge (M-4)', async () => {
    (window as unknown as { motusSeed: Record<string, unknown> }).motusSeed = {
      homeAutomationsList: vi.fn(async () => ({
        tasks: [
          {
            id: 'pb-task-1',
            title: 'AFU 发货 0-Token 巡检',
            prompt: '运行代劳剧本后台巡检',
            kind: 'cron',
            cron_expr: '0 9 * * 1-5',
            run_at: null,
            enabled: true,
            playbook_config: {
              playbook_id: 'pb_afu_1',
              playbook_name: 'AFU 发货单采集',
              target_workbench_id: 'afu-wb',
              target_workbench_name: 'AFU 发货速览',
              target_collection: 'shipments',
              notify_workbench_badge: true,
              report_mode: 'on_change',
            },
            last_run_at: null,
            last_status: 'idle',
            last_summary: null,
            last_error: null,
            next_run_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ],
        runs: [],
        available_playbooks: [
          {
            id: 'pb_afu_1',
            name: 'AFU 发货单采集',
            source: 'personal',
            site_origin: 'http://192.168.2.58:18292',
          },
        ],
        available_workbenches: [
          {
            id: 'afu-wb',
            name: 'AFU 发货速览',
            collections: ['shipments'],
          },
        ],
      })),
      homeProactiveState: vi.fn(async () => baseProactive),
      homeAutomationsCreate: createMock,
      homeAutomationsUpdate: updateMock,
      homeAutomationsDelete: vi.fn(async () => ({ ok: true })),
      homeAutomationsRunNow: vi.fn(async () => ({ status: 'ok' })),
      homeProactiveUpdatePolicy: updatePolicyMock,
      subscribe: vi.fn(() => () => {}),
    };

    render(<AutomationsDrawer open onClose={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('AFU 发货 0-Token 巡检')).toBeTruthy();
      expect(screen.getByText('0 Token 剧本')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('新建'));
    fireEvent.click(screen.getByRole('button', { name: '代劳剧本 · 0 Token' }));

    fireEvent.change(screen.getByPlaceholderText(/任务名称/), {
      target: { value: '每日同步 AFU 发货' },
    });
    fireEvent.click(screen.getByLabelText('目标工作台'));
    fireEvent.click(await screen.findByRole('option', { name: 'AFU 发货速览' }));
    fireEvent.click(screen.getByText('保存任务'));

    await waitFor(() => {
      expect(createMock).toHaveBeenCalledWith(
        expect.objectContaining({
          title: '每日同步 AFU 发货',
          kind: 'cron',
          cron_expr: '0 9 * * 1-5',
          playbook_config: expect.objectContaining({
            playbook_id: 'pb_afu_1',
            playbook_name: 'AFU 发货单采集',
            target_workbench_id: 'afu-wb',
            target_workbench_name: 'AFU 发货速览',
            target_collection: 'shipments',
            notify_workbench_badge: true,
            report_mode: 'on_change',
          }),
        }),
      );
    });
  });
});

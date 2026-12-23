import { BellRing, Clock3, Moon, Play, Plus, RefreshCw, Send, Sparkles, Sun, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { toast } from '@motus-ai/seed-sdk';
import type {
  PersonalAutomationKind,
  PersonalAutomationRun,
  PersonalAutomationTask,
  PersonalProactivePolicyPatch,
  PersonalProactiveStateSnapshot,
} from '../../../shared/home-contracts';
import {
  LiquidGlassPopover,
  LiquidGlassSection,
  type LiquidGlassAnchor,
} from '../../components/LiquidGlass';

const CRON_PRESETS: Array<{ label: string; kind: PersonalAutomationKind; cron: string }> = [
  { label: '工作日 9:00', kind: 'cron', cron: '0 9 * * 1-5' },
  { label: '周五 16:00', kind: 'cron', cron: '0 16 * * 5' },
  { label: '每 2h 心跳', kind: 'heartbeat', cron: '0 */2 * * *' },
];

const KIND_LABELS: Record<PersonalAutomationKind, string> = {
  cron: '周期巡检',
  once: '一次性提醒',
  heartbeat: '静默心跳',
};

function formatTimeShort(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function statusPill(status: PersonalAutomationTask['last_status']) {
  switch (status) {
    case 'running':
      return { text: '运行中', cls: 'bg-blue-500/12 text-blue-600 dark:text-blue-400' };
    case 'ok':
      return { text: '已推送简报', cls: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400' };
    case 'heartbeat_ok':
      return { text: '静默通过', cls: 'bg-black/[0.06] text-muted-foreground dark:bg-white/[0.09]' };
    case 'error':
      return { text: '执行异常', cls: 'bg-red-500/12 text-red-600 dark:text-red-400' };
    default:
      return { text: '待触发', cls: 'bg-black/[0.05] text-muted-foreground dark:bg-white/[0.08]' };
  }
}

export function AutomationsDrawer({
  open,
  anchor,
  onClose,
  onChanged,
}: {
  open: boolean;
  anchor?: LiquidGlassAnchor | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  const [tasks, setTasks] = useState<PersonalAutomationTask[]>([]);
  const [runs, setRuns] = useState<PersonalAutomationRun[]>([]);
  const [proactive, setProactive] = useState<PersonalProactiveStateSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<'tasks' | 'rhythm'>('tasks');
  const [loading, setLoading] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<PersonalAutomationKind>('cron');
  const [cronExpr, setCronExpr] = useState('0 9 * * 1-5');
  const [runAt, setRunAt] = useState('');
  const [prompt, setPrompt] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [res, proactiveSnap] = await Promise.all([
        window.motusSeed.homeAutomationsList(),
        window.motusSeed.homeProactiveState().catch(() => null),
      ]);
      setTasks(res.tasks);
      setRuns(res.runs);
      if (proactiveSnap) setProactive(proactiveSnap);
    } catch {
      // Keep last good state
    } finally {
      setLoading(false);
    }
  }, []);

  const updateProactive = useCallback(
    async (patch: PersonalProactivePolicyPatch, successMsg?: string) => {
      setSavingPolicy(true);
      try {
        const next = await window.motusSeed.homeProactiveUpdatePolicy(patch);
        setProactive(next);
        const listRes = await window.motusSeed.homeAutomationsList().catch(() => null);
        if (listRes) {
          setTasks(listRes.tasks);
          setRuns(listRes.runs);
        }
        if (successMsg) toast.success(successMsg);
        onChanged?.();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '保存节奏设置失败');
      } finally {
        setSavingPolicy(false);
      }
    },
    [onChanged],
  );

  useEffect(() => {
    if (open) void loadData();
  }, [open, loadData]);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !prompt.trim()) return;
    setSaving(true);
    try {
      const runAtIso =
        kind === 'once' && runAt.trim() ? new Date(runAt).toISOString() : null;
      await window.motusSeed.homeAutomationsCreate({
        title: title.trim(),
        prompt: prompt.trim(),
        kind,
        cron_expr: kind === 'once' ? null : cronExpr.trim(),
        run_at: runAtIso,
      });
      toast.success('已创建个人定时任务');
      setTitle('');
      setPrompt('');
      setShowForm(false);
      await loadData();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '创建定时任务失败');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (task: PersonalAutomationTask) => {
    try {
      await window.motusSeed.homeAutomationsUpdate(task.id, { enabled: !task.enabled });
      await loadData();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '更新状态失败');
    }
  };

  const handleDelete = async (task: PersonalAutomationTask) => {
    try {
      await window.motusSeed.homeAutomationsDelete(task.id);
      toast.success(`已删除「${task.title}」`);
      await loadData();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除任务失败');
    }
  };

  const handleRunNow = async (task: PersonalAutomationTask) => {
    setRunningId(task.id);
    try {
      const run = await window.motusSeed.homeAutomationsRunNow(task.id);
      if (run.status === 'heartbeat_ok') {
        toast.success('巡检完成：无异常，保持静默（HEARTBEAT_OK）');
      } else if (run.status === 'ok') {
        toast.success('执行完成，结果已推送至「小黑」简报');
      } else if (run.status === 'error') {
        toast.error(run.error || '任务执行失败');
      }
      await loadData();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '立即运行失败');
    } finally {
      setRunningId(null);
    }
  };

  return (
    <LiquidGlassPopover
      open={open}
      anchor={anchor}
      width={412}
      onClose={onClose}
      ariaLabel="定时任务与心跳"
      headerLeft={
        <>
          <Clock3 size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
            定时任务
          </span>
          {tasks.length > 0 && (
            <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground dark:bg-white/[0.1]">
              {tasks.length}
            </span>
          )}
        </>
      }
      headerRight={
        <div className="flex items-center gap-1">
          {activeTab === 'tasks' && (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors ${
                showForm
                  ? 'bg-foreground text-background'
                  : 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
              }`}
            >
              <Plus size={12} />
              <span>{showForm ? '收起' : '新建'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadData()}
            aria-label="刷新定时任务"
            className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.08]"
          >
            <RefreshCw size={12.5} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
      }
      bodyClassName="p-0"
    >
      <div className="border-b border-black/[0.06] px-3 py-2 dark:border-white/[0.08]">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-black/[0.04] p-0.5 text-[11.5px] dark:bg-white/[0.06]">
          <button
            type="button"
            onClick={() => setActiveTab('tasks')}
            className={`rounded-md py-1 font-medium transition-colors ${
              activeTab === 'tasks'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            巡检与提醒
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('rhythm');
              setShowForm(false);
            }}
            className={`inline-flex items-center justify-center gap-1 rounded-md py-1 font-medium transition-colors ${
              activeTab === 'rhythm'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <span>陪伴节奏与推送</span>
            {proactive?.in_quiet_hours && (
              <span className="size-1.5 rounded-full bg-indigo-500" title="当前处于免打扰时段" />
            )}
          </button>
        </div>
      </div>

      {activeTab === 'rhythm' ? (
        <div className="max-h-[min(500px,calc(100vh-140px))] space-y-2.5 overflow-y-auto p-3 text-xs">
          {!proactive ? (
            <LiquidGlassSection className="py-7 text-center text-[12.5px] text-muted-foreground">
              正在读取陪伴节奏配置…
            </LiquidGlassSection>
          ) : (
            <>
              {/* Morning Briefing */}
              <LiquidGlassSection className="space-y-2.5 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                      <Sun size={13} className="text-amber-500" />
                      <span>每日早报</span>
                    </div>
                    <p className="mt-0.5 mb-0 text-[11px] leading-relaxed text-muted-foreground">
                      汇总今日待办、面聊截止、工作台风险及已连外部邮箱/日程，清朗时保持静默。
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label="开启每日早报"
                    aria-checked={proactive.policy.morning_briefing_enabled}
                    disabled={savingPolicy}
                    onClick={() =>
                      void updateProactive(
                        { morning_briefing_enabled: !proactive.policy.morning_briefing_enabled },
                        !proactive.policy.morning_briefing_enabled ? '已开启每日早报' : '已关闭每日早报',
                      )
                    }
                    className={`relative mt-0.5 inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                      proactive.policy.morning_briefing_enabled ? 'bg-foreground' : 'bg-muted-foreground/30'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-background transition-transform ${
                        proactive.policy.morning_briefing_enabled ? 'translate-x-[15px]' : 'translate-x-[2px]'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-black/[0.06] pt-2 dark:border-white/[0.08]">
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span>时间</span>
                    <input
                      type="time"
                      value={proactive.policy.morning_briefing_time}
                      disabled={savingPolicy}
                      onChange={(e) => {
                        if (e.target.value) {
                          void updateProactive({ morning_briefing_time: e.target.value });
                        }
                      }}
                      className="rounded-md border border-black/[0.08] bg-white/80 px-1.5 py-0.5 font-mono text-[11.5px] text-foreground outline-none dark:border-white/[0.12] dark:bg-white/[0.06]"
                    />
                  </label>
                  <div className="flex items-center gap-1">
                    {[
                      { label: '仅工作日', value: true },
                      { label: '每天', value: false },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        disabled={savingPolicy}
                        onClick={() => void updateProactive({ morning_briefing_weekdays_only: opt.value })}
                        className={`rounded-md px-2 py-0.5 text-[11px] transition-colors ${
                          proactive.policy.morning_briefing_weekdays_only === opt.value
                            ? 'bg-foreground text-background'
                            : 'bg-black/[0.05] text-muted-foreground hover:text-foreground dark:bg-white/[0.08]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </LiquidGlassSection>

              {/* Quiet Hours & Anti-Fatigue */}
              <LiquidGlassSection className="space-y-2.5 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                      <Moon size={13} className="text-indigo-500" />
                      <span>免打扰时段</span>
                      {proactive.in_quiet_hours && (
                        <span className="rounded-full bg-indigo-500/12 px-1.5 py-0.2 text-[10px] font-medium text-indigo-600 dark:text-indigo-400">
                          免打扰中
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 mb-0 text-[11px] leading-relaxed text-muted-foreground">
                      免打扰期间不弹桌面与外部消息，次日结束时顺延送达（如已处理则自动取消）。
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-label="开启免打扰时段"
                    aria-checked={proactive.policy.quiet_hours_enabled}
                    disabled={savingPolicy}
                    onClick={() =>
                      void updateProactive({ quiet_hours_enabled: !proactive.policy.quiet_hours_enabled })
                    }
                    className={`relative mt-0.5 inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                      proactive.policy.quiet_hours_enabled ? 'bg-foreground' : 'bg-muted-foreground/30'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-background transition-transform ${
                        proactive.policy.quiet_hours_enabled ? 'translate-x-[15px]' : 'translate-x-[2px]'
                      }`}
                    />
                  </button>
                </div>

                {proactive.policy.quiet_hours_enabled && (
                  <div className="space-y-2 border-t border-black/[0.06] pt-2 dark:border-white/[0.08]">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                      <input
                        type="time"
                        aria-label="免打扰开始时间"
                        value={proactive.policy.quiet_hours_start}
                        disabled={savingPolicy}
                        onChange={(e) => {
                          if (e.target.value) void updateProactive({ quiet_hours_start: e.target.value });
                        }}
                        className="rounded-md border border-black/[0.08] bg-white/80 px-1.5 py-0.5 font-mono text-[11.5px] text-foreground outline-none dark:border-white/[0.12] dark:bg-white/[0.06]"
                      />
                      <span>至次日</span>
                      <input
                        type="time"
                        aria-label="免打扰结束时间"
                        value={proactive.policy.quiet_hours_end}
                        disabled={savingPolicy}
                        onChange={(e) => {
                          if (e.target.value) void updateProactive({ quiet_hours_end: e.target.value });
                        }}
                        className="rounded-md border border-black/[0.08] bg-white/80 px-1.5 py-0.5 font-mono text-[11.5px] text-foreground outline-none dark:border-white/[0.12] dark:bg-white/[0.06]"
                      />
                    </div>
                    <label className="flex cursor-pointer items-center gap-2 text-[11px] text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={proactive.policy.urgent_breaks_quiet_hours}
                        disabled={savingPolicy}
                        onChange={(e) =>
                          void updateProactive({ urgent_breaks_quiet_hours: e.target.checked })
                        }
                        className="rounded"
                      />
                      <span>紧急（Urgent）事项允许突破免打扰</span>
                    </label>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-2 text-[11px] text-muted-foreground dark:border-white/[0.08]">
                  <span className="inline-flex items-center gap-1">
                    <BellRing size={11.5} />
                    同类冷却 {Math.round(proactive.policy.cooldown_minutes / 60)}h · 日上限 {proactive.policy.daily_push_cap} 条
                  </span>
                  <span className="font-mono text-[10.5px]">
                    今日已推 {proactive.pushes_sent_today}
                    {proactive.deferred_push_count > 0 ? ` · 延后 ${proactive.deferred_push_count}` : ''}
                  </span>
                </div>
              </LiquidGlassSection>

              {/* External Push Targets */}
              <LiquidGlassSection className="space-y-2 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                    <Send size={12.5} className="text-emerald-600 dark:text-emerald-400" />
                    <span>同步推送到手机 / 外部通道</span>
                  </div>
                  <div className="flex items-center gap-1">
                    {(
                      [
                        { id: 'urgent', label: '仅紧急' },
                        { id: 'high', label: '高优先+' },
                        { id: 'normal', label: '全部' },
                      ] as const
                    ).map((lvl) => (
                      <button
                        key={lvl.id}
                        type="button"
                        disabled={savingPolicy}
                        onClick={() => void updateProactive({ push_min_severity: lvl.id })}
                        className={`rounded-md px-1.5 py-0.5 text-[10px] transition-colors ${
                          proactive.policy.push_min_severity === lvl.id
                            ? 'bg-foreground text-background'
                            : 'bg-black/[0.05] text-muted-foreground hover:text-foreground dark:bg-white/[0.08]'
                        }`}
                      >
                        {lvl.label}
                      </button>
                    ))}
                  </div>
                </div>

                {proactive.targets.length === 0 ? (
                  <p className="m-0 text-[11px] leading-relaxed text-muted-foreground">
                    暂未发现已绑定的外部推送插件。在「插件」中连接企业微信、微信或其他支持通知投递的插件后，会自动出现在这里。
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {proactive.targets.map((target) => {
                      const checked = proactive.policy.push_enabled_targets.includes(target.target_key);
                      return (
                        <div
                          key={target.target_key}
                          className="flex items-center justify-between gap-2 rounded-lg bg-black/[0.03] px-2.5 py-2 dark:bg-white/[0.04]"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12px] font-medium text-foreground">
                              {target.label}
                            </div>
                            <div className="truncate text-[10.5px] text-muted-foreground">
                              {target.available ? '已就绪 · 可接收高优先提醒与早报' : target.reason || '当前不可用'}
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-label={`同步推送至 ${target.label}`}
                            aria-checked={checked}
                            disabled={savingPolicy || !target.available}
                            onClick={() => {
                              const nextTargets = checked
                                ? proactive.policy.push_enabled_targets.filter((k) => k !== target.target_key)
                                : [...proactive.policy.push_enabled_targets, target.target_key];
                              void updateProactive({ push_enabled_targets: nextTargets });
                            }}
                            className={`relative inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${
                              checked ? 'bg-foreground' : 'bg-muted-foreground/30'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 transform rounded-full bg-background transition-transform ${
                                checked ? 'translate-x-[15px]' : 'translate-x-[2px]'
                              }`}
                            />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </LiquidGlassSection>
            </>
          )}
        </div>
      ) : (
      <div className="max-h-[min(500px,calc(100vh-140px))] space-y-2.5 overflow-y-auto p-3 text-xs">
        {showForm && (
          <LiquidGlassSection className="p-3">
            <form onSubmit={(e) => void handleCreate(e)} className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="text-[12px] font-semibold text-foreground">新建巡检或提醒</span>
                <div className="flex flex-wrap gap-1">
                  {CRON_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        setKind(preset.kind);
                        setCronExpr(preset.cron);
                      }}
                      className="rounded-md bg-black/[0.04] px-1.5 py-0.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-black/[0.08] hover:text-foreground dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="任务名称，例如：每周五延期订单汇总"
                className="w-full rounded-lg border border-black/[0.08] bg-white/80 px-2.5 py-1.5 text-[12.5px] text-foreground outline-none dark:border-white/[0.12] dark:bg-white/[0.06]"
                required
              />

              <div className="grid grid-cols-2 gap-2">
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as PersonalAutomationKind)}
                  className="rounded-lg border border-black/[0.08] bg-white/80 px-2 py-1.5 text-[12px] text-foreground outline-none dark:border-white/[0.12] dark:bg-white/[0.06]"
                >
                  <option value="cron">周期巡检（Cron）</option>
                  <option value="heartbeat">低功耗静默心跳</option>
                  <option value="once">一次性提醒</option>
                </select>
                {kind === 'once' ? (
                  <input
                    type="datetime-local"
                    value={runAt}
                    onChange={(e) => setRunAt(e.target.value)}
                    className="rounded-lg border border-black/[0.08] bg-white/80 px-2 py-1.5 text-[12px] text-foreground outline-none dark:border-white/[0.12] dark:bg-white/[0.06]"
                    required
                  />
                ) : (
                  <input
                    type="text"
                    value={cronExpr}
                    onChange={(e) => setCronExpr(e.target.value)}
                    placeholder="0 9 * * 1-5"
                    className="rounded-lg border border-black/[0.08] bg-white/80 px-2 py-1.5 font-mono text-[12px] text-foreground outline-none dark:border-white/[0.12] dark:bg-white/[0.06]"
                    required
                  />
                )}
              </div>

              <textarea
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="到点交给小黑执行的指令，无异常可回复 HEARTBEAT_OK 静默通过…"
                className="w-full resize-none rounded-lg border border-black/[0.08] bg-white/80 px-2.5 py-1.5 text-[12px] leading-relaxed text-foreground outline-none dark:border-white/[0.12] dark:bg-white/[0.06]"
                required
              />

              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="h-7 rounded-lg px-2.5 text-[11.5px] text-muted-foreground hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="h-7 rounded-lg bg-foreground px-3 text-[11.5px] font-medium text-background hover:opacity-90 disabled:opacity-50"
                >
                  {saving ? '保存中…' : '保存任务'}
                </button>
              </div>
            </form>
          </LiquidGlassSection>
        )}

        {loading && tasks.length === 0 ? (
          <LiquidGlassSection className="py-7 text-center text-[12.5px] text-muted-foreground">
            正在加载定时任务…
          </LiquidGlassSection>
        ) : tasks.length === 0 ? (
          <LiquidGlassSection className="px-4 py-7 text-center">
            <Sparkles size={18} className="mx-auto mb-2 text-muted-foreground/70" />
            <p className="m-0 text-[13px] font-medium text-foreground">还没有个人定时任务</p>
            <p className="mt-1 mb-0 text-[11.5px] leading-relaxed text-muted-foreground">
              点右上角「新建」，或直接按住 Space 对小黑说：
              <br />
              “每周五下午 4 点帮我巡检所有延期订单”
            </p>
          </LiquidGlassSection>
        ) : (
          <div className="space-y-2">
            {tasks.map((task) => {
              const pill = statusPill(task.last_status);
              const isRunning = runningId === task.id || task.last_status === 'running';
              return (
                <LiquidGlassSection
                  key={task.id}
                  className={`p-3 transition-opacity ${task.enabled ? '' : 'opacity-65'}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground dark:bg-white/[0.09]">
                          {KIND_LABELS[task.kind]}
                        </span>
                        <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${pill.cls}`}>
                          {pill.text}
                        </span>
                      </div>
                      <h3 className="mt-1.5 mb-0 text-[13px] font-semibold text-foreground">
                        {task.title}
                      </h3>
                      <p className="mt-0.5 mb-0 line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground">
                        {task.prompt}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={task.enabled}
                      onClick={() => void handleToggle(task)}
                      className={`relative mt-0.5 inline-flex h-[18px] w-8 shrink-0 items-center rounded-full transition-colors ${
                        task.enabled ? 'bg-foreground' : 'bg-muted-foreground/30'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-background transition-transform ${
                          task.enabled ? 'translate-x-[15px]' : 'translate-x-[2px]'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-2 text-[11px] text-muted-foreground dark:border-white/[0.08]">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="truncate">
                        计划：
                        <span className="font-mono text-foreground/85">
                          {task.kind === 'once' ? formatTimeShort(task.run_at) : task.cron_expr}
                        </span>
                        {task.enabled && task.next_run_at && (
                          <span className="ml-2">下次：{formatTimeShort(task.next_run_at)}</span>
                        )}
                      </div>
                      {task.last_summary && (
                        <div className="line-clamp-1 text-[10.5px]">上次：{task.last_summary}</div>
                      )}
                      {task.last_error && (
                        <div className="line-clamp-1 text-[10.5px] text-red-600 dark:text-red-400">
                          错误：{task.last_error}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={isRunning}
                        onClick={() => void handleRunNow(task)}
                        className="inline-flex h-6 items-center gap-1 rounded-md border border-black/[0.08] bg-white/70 px-2 text-[11px] font-medium text-foreground transition-colors hover:bg-white disabled:opacity-50 dark:border-white/[0.12] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
                      >
                        {isRunning ? <RefreshCw size={10} className="animate-spin" /> : <Play size={10} />}
                        {isRunning ? '执行中' : '运行'}
                      </button>
                      <button
                        type="button"
                        aria-label="删除任务"
                        onClick={() => void handleDelete(task)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-red-500/10 hover:text-red-600"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                </LiquidGlassSection>
              );
            })}
          </div>
        )}

        {runs.length > 0 && (
          <LiquidGlassSection className="p-2.5">
            <div className="mb-1.5 px-1 text-[11px] font-medium text-muted-foreground">最近执行记录</div>
            <div className="space-y-1">
              {runs.slice(0, 5).map((run) => {
                const taskName = tasks.find((t) => t.id === run.task_id)?.title || '已删除任务';
                return (
                  <div
                    key={run.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-black/[0.03] px-2.5 py-1.5 text-[11px] dark:bg-white/[0.04]"
                  >
                    <div className="min-w-0 flex-1 truncate">
                      <span className="font-medium text-foreground">{taskName}</span>
                      {run.summary && (
                        <span className="ml-1.5 text-muted-foreground">· {run.summary}</span>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {formatTimeShort(run.started_at)}
                    </span>
                  </div>
                );
              })}
            </div>
          </LiquidGlassSection>
        )}
      </div>
      )}
    </LiquidGlassPopover>
  );
}

import { Clock3, Moon, Pencil, Play, Plus, RefreshCw, ScrollText, Send, Sparkles, Sun, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { toast } from '@motus-ai/seed-sdk';
import {
  Checkbox,
  DatePicker,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  TimePicker,
} from '@motus-ai/seed-sdk/react';
import type {
  HomeAutomationPlaybookOption,
  HomeAutomationWorkbenchOption,
  PersonalAutomationKind,
  PersonalAutomationPlaybookConfig,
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

export type ScheduleFrequency = 'weekdays' | 'daily' | 'weekly' | 'interval' | 'once';

export type ScheduleDraft = {
  frequency: ScheduleFrequency;
  time: string; // HH:mm
  weekday: number; // 1 (Mon) .. 6 (Sat), 0 (Sun)
  intervalHours: number; // 1 | 2 | 4 | 6
  runAtLocal: string; // YYYY-MM-DDTHH:mm
  customCron: string | null;
};

const WEEKDAY_OPTIONS: Array<{ value: number; short: string; label: string }> = [
  { value: 1, short: '一', label: '周一' },
  { value: 2, short: '二', label: '周二' },
  { value: 3, short: '三', label: '周三' },
  { value: 4, short: '四', label: '周四' },
  { value: 5, short: '五', label: '周五' },
  { value: 6, short: '六', label: '周六' },
  { value: 0, short: '日', label: '周日' },
];

const SCHEDULE_FIELD_CLASS =
  'rounded-lg border-black/[0.08] bg-white/85 dark:border-white/[0.12] dark:bg-white/[0.06]';

const FREQUENCY_OPTIONS: Array<{ id: ScheduleFrequency; label: string }> = [
  { id: 'weekdays', label: '工作日' },
  { id: 'daily', label: '每天' },
  { id: 'weekly', label: '每周' },
  { id: 'interval', label: '每隔几小时' },
  { id: 'once', label: '仅一次' },
];

const INTERVAL_OPTIONS = [1, 2, 4, 6];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toDatetimeLocalValue(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function defaultRunAtLocal(): string {
  const next = new Date();
  next.setMinutes(0, 0, 0);
  next.setHours(next.getHours() + 1);
  return toDatetimeLocalValue(next);
}

function splitDatetimeLocal(value: string): { date: string; time: string } {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value.trim());
  if (match) {
    return { date: match[1]!, time: match[2]! };
  }
  const fallback = defaultRunAtLocal();
  const [date = '', time = '09:00'] = fallback.split('T');
  return { date, time };
}

function createDefaultDraft(): ScheduleDraft {
  return {
    frequency: 'weekdays',
    time: '09:00',
    weekday: 5,
    intervalHours: 2,
    runAtLocal: defaultRunAtLocal(),
    customCron: null,
  };
}

export function buildSchedulePayload(draft: ScheduleDraft): {
  kind: PersonalAutomationKind;
  cron_expr: string | null;
  run_at: string | null;
} {
  if (draft.frequency === 'once') {
    const parsedMs = Date.parse(draft.runAtLocal);
    if (!Number.isFinite(parsedMs)) {
      throw new Error('请选择有效的提醒时间');
    }
    return { kind: 'once', cron_expr: null, run_at: new Date(parsedMs).toISOString() };
  }
  if (draft.frequency === 'interval') {
    const hours = Math.max(1, Math.min(12, Math.round(draft.intervalHours || 2)));
    return { kind: 'heartbeat', cron_expr: `0 */${hours} * * *`, run_at: null };
  }
  if (draft.customCron) {
    return { kind: 'cron', cron_expr: draft.customCron, run_at: null };
  }
  const [hRaw = '9', mRaw = '0'] = draft.time.split(':');
  const hour = Math.max(0, Math.min(23, Number.parseInt(hRaw, 10) || 0));
  const minute = Math.max(0, Math.min(59, Number.parseInt(mRaw, 10) || 0));
  if (draft.frequency === 'daily') {
    return { kind: 'cron', cron_expr: `${minute} ${hour} * * *`, run_at: null };
  }
  if (draft.frequency === 'weekly') {
    const dow = draft.weekday === 7 ? 0 : draft.weekday;
    return { kind: 'cron', cron_expr: `${minute} ${hour} * * ${dow}`, run_at: null };
  }
  return { kind: 'cron', cron_expr: `${minute} ${hour} * * 1-5`, run_at: null };
}

export function parseTaskToScheduleDraft(task: PersonalAutomationTask): ScheduleDraft {
  const base = createDefaultDraft();
  if (task.kind === 'once') {
    const parsed = task.run_at ? new Date(task.run_at) : null;
    return {
      ...base,
      frequency: 'once',
      runAtLocal: parsed && !Number.isNaN(parsed.getTime()) ? toDatetimeLocalValue(parsed) : base.runAtLocal,
    };
  }
  const expr = (task.cron_expr ?? '').trim();
  const parts = expr.split(/\s+/);
  if (parts.length === 5) {
    const [min, hour, dom, mon, dow] = parts;
    const intervalHourMatch = /^\*\/(\d+)$/.exec(hour!);
    if ((min === '0' || min === '00') && intervalHourMatch && dom === '*' && mon === '*' && dow === '*') {
      const h = Number.parseInt(intervalHourMatch[1]!, 10);
      if (Number.isFinite(h) && h >= 1 && h <= 12) {
        return { ...base, frequency: 'interval', intervalHours: h };
      }
    }
    if (/^\d{1,2}$/.test(min!) && /^\d{1,2}$/.test(hour!) && dom === '*' && mon === '*') {
      const hhmm = `${pad2(Number.parseInt(hour!, 10))}:${pad2(Number.parseInt(min!, 10))}`;
      if (dow === '*') {
        return { ...base, frequency: 'daily', time: hhmm };
      }
      if (dow === '1-5') {
        return { ...base, frequency: 'weekdays', time: hhmm };
      }
      if (/^[0-7]$/.test(dow!)) {
        const dayNum = Number.parseInt(dow!, 10) % 7;
        return { ...base, frequency: 'weekly', weekday: dayNum, time: hhmm };
      }
    }
  }
  return { ...base, frequency: 'weekdays', customCron: expr || null };
}

export function formatTaskScheduleHuman(task: Pick<PersonalAutomationTask, 'kind' | 'cron_expr' | 'run_at'>): string {
  if (task.kind === 'once') {
    return formatTimeShort(task.run_at);
  }
  const expr = (task.cron_expr ?? '').trim();
  const parts = expr.split(/\s+/);
  if (parts.length === 5) {
    const [min, hour, dom, mon, dow] = parts;
    const everyMin = /^\*\/(\d+)$/.exec(min!);
    if (everyMin && hour === '*' && dom === '*' && mon === '*' && dow === '*') {
      return `每隔 ${everyMin[1]} 分钟`;
    }
    const everyHour = /^\*\/(\d+)$/.exec(hour!);
    if ((min === '0' || min === '00') && everyHour && dom === '*' && mon === '*' && dow === '*') {
      return `每隔 ${everyHour[1]} 小时`;
    }
    if (/^\d{1,2}$/.test(min!) && /^\d{1,2}$/.test(hour!) && mon === '*') {
      const hhmm = `${pad2(Number.parseInt(hour!, 10))}:${pad2(Number.parseInt(min!, 10))}`;
      if (dom === '*') {
        if (dow === '*') return `每天 ${hhmm}`;
        if (dow === '1-5') return `工作日 ${hhmm}`;
        if (dow === '0,6' || dow === '6,0' || dow === '6-7') return `周末 ${hhmm}`;
        if (/^[0-7]$/.test(dow!)) {
          const dayNum = Number.parseInt(dow!, 10) % 7;
          const label = WEEKDAY_OPTIONS.find((item) => item.value === dayNum)?.label ?? '每周';
          return `每${label} ${hhmm}`;
        }
      }
      if (/^\d{1,2}$/.test(dom!) && dow === '*') {
        return `每月 ${dom} 日 ${hhmm}`;
      }
    }
  }
  return '自定义计划';
}

function formatTimeShort(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const targetStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((targetStart - todayStart) / 86_400_000);
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (dayDiff === 0) return `今天 ${hhmm}`;
  if (dayDiff === 1) return `明天 ${hhmm}`;
  if (dayDiff === -1) return `昨天 ${hhmm}`;
  return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${hhmm}`;
}

function statusPill(status: PersonalAutomationTask['last_status']) {
  switch (status) {
    case 'running':
      return { text: '运行中', cls: 'bg-blue-500/12 text-blue-600 dark:text-blue-400' };
    case 'ok':
      return { text: '已提醒', cls: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400' };
    case 'heartbeat_ok':
      return { text: '无异常', cls: 'bg-black/[0.05] text-muted-foreground dark:bg-white/[0.08]' };
    case 'error':
      return { text: '执行异常', cls: 'bg-red-500/12 text-red-600 dark:text-red-400' };
    default:
      return null;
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
  const [availablePlaybooks, setAvailablePlaybooks] = useState<HomeAutomationPlaybookOption[]>([]);
  const [availableWorkbenches, setAvailableWorkbenches] = useState<HomeAutomationWorkbenchOption[]>([]);
  const [proactive, setProactive] = useState<PersonalProactiveStateSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<'tasks' | 'rhythm'>('tasks');
  const [loading, setLoading] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);

  // Create / Edit state
  const [showForm, setShowForm] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingHadPlaybookConfig, setEditingHadPlaybookConfig] = useState(false);
  const [taskMode, setTaskMode] = useState<'prompt' | 'playbook'>('prompt');
  const [title, setTitle] = useState('');
  const [prompt, setPrompt] = useState('');
  const [selectedPlaybookId, setSelectedPlaybookId] = useState('');
  const [playbookParams, setPlaybookParams] = useState<Record<string, string>>({});
  const [targetWorkbenchId, setTargetWorkbenchId] = useState('');
  const [targetCollection, setTargetCollection] = useState('');
  const [notifyWorkbenchBadge, setNotifyWorkbenchBadge] = useState(true);
  const [reportMode, setReportMode] = useState<'on_change' | 'always'>('on_change');
  const [schedule, setSchedule] = useState<ScheduleDraft>(createDefaultDraft);
  const [saving, setSaving] = useState(false);

  const selectedPlaybookOption = useMemo(
    () => availablePlaybooks.find((pb) => pb.id === selectedPlaybookId) ?? null,
    [availablePlaybooks, selectedPlaybookId],
  );
  const selectedWorkbenchOption = useMemo(
    () => availableWorkbenches.find((wb) => wb.id === targetWorkbenchId) ?? null,
    [availableWorkbenches, targetWorkbenchId],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [res, proactiveSnap] = await Promise.all([
        window.motusSeed.homeAutomationsList(),
        window.motusSeed.homeProactiveState().catch(() => null),
      ]);
      setTasks(res.tasks);
      setRuns(res.runs);
      if (Array.isArray(res.available_playbooks)) {
        setAvailablePlaybooks(res.available_playbooks);
      }
      if (Array.isArray(res.available_workbenches)) {
        setAvailableWorkbenches(res.available_workbenches);
      }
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
    if (!open) {
      setShowForm(false);
      setEditingTaskId(null);
      return;
    }
    void loadData();
    if (typeof window.motusSeed?.subscribe !== 'function') return;
    return window.motusSeed.subscribe((event) => {
      if (event.type === 'home.changed') {
        void loadData();
      }
    });
  }, [open, loadData]);

  const closeForm = () => {
    setShowForm(false);
    setEditingTaskId(null);
    setEditingHadPlaybookConfig(false);
    setTaskMode('prompt');
    setTitle('');
    setPrompt('');
    setSelectedPlaybookId('');
    setPlaybookParams({});
    setTargetWorkbenchId('');
    setTargetCollection('');
    setNotifyWorkbenchBadge(true);
    setReportMode('on_change');
    setSchedule(createDefaultDraft());
  };

  const openCreateForm = () => {
    setEditingTaskId(null);
    setEditingHadPlaybookConfig(false);
    setTaskMode('prompt');
    setTitle('');
    setPrompt('');
    setSelectedPlaybookId(availablePlaybooks[0]?.id ?? '');
    setPlaybookParams({});
    setTargetWorkbenchId('');
    setTargetCollection('');
    setNotifyWorkbenchBadge(true);
    setReportMode('on_change');
    setSchedule(createDefaultDraft());
    setActiveTab('tasks');
    setShowForm(true);
  };

  const openEditForm = (task: PersonalAutomationTask) => {
    setEditingTaskId(task.id);
    setEditingHadPlaybookConfig(Boolean(task.playbook_config?.playbook_id));
    setTitle(task.title);
    setPrompt(task.prompt);
    if (task.playbook_config?.playbook_id) {
      setTaskMode('playbook');
      setSelectedPlaybookId(task.playbook_config.playbook_id);
      const rawParams = task.playbook_config.params ?? {};
      setPlaybookParams(
        Object.fromEntries(Object.entries(rawParams).map(([k, v]) => [k, String(v ?? '')])),
      );
      setTargetWorkbenchId(task.playbook_config.target_workbench_id ?? '');
      setTargetCollection(task.playbook_config.target_collection ?? '');
      setNotifyWorkbenchBadge(task.playbook_config.notify_workbench_badge !== false);
      setReportMode(task.playbook_config.report_mode === 'always' ? 'always' : 'on_change');
    } else {
      setTaskMode('prompt');
      setSelectedPlaybookId(availablePlaybooks[0]?.id ?? '');
      setPlaybookParams({});
      setTargetWorkbenchId('');
      setTargetCollection('');
      setNotifyWorkbenchBadge(true);
      setReportMode('on_change');
    }
    setSchedule(parseTaskToScheduleDraft(task));
    setActiveTab('tasks');
    setShowForm(true);
  };

  const handleSubmitForm = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    if (taskMode === 'prompt' && !prompt.trim()) return;
    if (taskMode === 'playbook' && !selectedPlaybookId.trim()) return;
    setSaving(true);
    try {
      const payload = buildSchedulePayload(schedule);
      const cleanParams = Object.fromEntries(
        Object.entries(playbookParams)
          .map(([k, v]) => [k, v.trim()])
          .filter(([, v]) => v.length > 0),
      );
      const playbookConfig: PersonalAutomationPlaybookConfig | null =
        taskMode === 'playbook'
          ? {
              playbook_id: selectedPlaybookId.trim(),
              ...(selectedPlaybookOption?.name ? { playbook_name: selectedPlaybookOption.name } : {}),
              ...(Object.keys(cleanParams).length > 0 ? { params: cleanParams } : {}),
              ...(targetWorkbenchId.trim() ? { target_workbench_id: targetWorkbenchId.trim() } : {}),
              ...(selectedWorkbenchOption?.name
                ? { target_workbench_name: selectedWorkbenchOption.name }
                : {}),
              ...(targetWorkbenchId.trim() && targetCollection.trim()
                ? { target_collection: targetCollection.trim() }
                : {}),
              notify_workbench_badge: notifyWorkbenchBadge,
              report_mode: reportMode,
            }
          : null;
      if (editingTaskId) {
        await window.motusSeed.homeAutomationsUpdate(editingTaskId, {
          title: title.trim(),
          prompt: taskMode === 'prompt' ? prompt.trim() : '',
          kind: payload.kind,
          cron_expr: payload.cron_expr,
          run_at: payload.run_at,
          ...(playbookConfig !== null || editingHadPlaybookConfig
            ? { playbook_config: playbookConfig }
            : {}),
        });
        toast.success('已更新定时任务');
      } else {
        await window.motusSeed.homeAutomationsCreate({
          title: title.trim(),
          ...(taskMode === 'prompt' ? { prompt: prompt.trim() } : {}),
          kind: payload.kind,
          cron_expr: payload.cron_expr,
          run_at: payload.run_at,
          ...(playbookConfig ? { playbook_config: playbookConfig } : {}),
        });
        toast.success(taskMode === 'playbook' ? '已创建定时剧本巡检' : '已创建个人定时任务');
      }
      closeForm();
      await loadData();
      onChanged?.();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : editingTaskId ? '更新定时任务失败' : '创建定时任务失败');
    } finally {
      setSaving(false);
    }
  };

  const handleFormKeyDown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeForm();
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
      if (editingTaskId === task.id) closeForm();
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
        toast.success('巡检完成，一切正常，已保持静默');
      } else if (run.status === 'ok') {
        toast.success('执行完成，结果已推送到首页');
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

  // Show only recent runs belonging to live tasks (never surface orphaned "已删除任务" rows)
  const liveRuns = useMemo(() => {
    const taskTitleById = new Map(tasks.map((item) => [item.id, item.title]));
    return runs
      .filter((run) => taskTitleById.has(run.task_id))
      .slice(0, 5)
      .map((run) => ({
        run,
        taskTitle: taskTitleById.get(run.task_id)!,
      }));
  }, [runs, tasks]);

  const quietCrossesMidnight = proactive
    ? proactive.policy.quiet_hours_start >= proactive.policy.quiet_hours_end
    : true;

  return (
    <LiquidGlassPopover
      open={open}
      anchor={anchor}
      width={408}
      onClose={onClose}
      ariaLabel="提醒与节奏"
      headerLeft={
        <>
          <Clock3 size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
            提醒与节奏
          </span>
        </>
      }
      headerRight={
        activeTab === 'tasks' ? (
          <button
            type="button"
            onClick={() => (showForm ? closeForm() : openCreateForm())}
            aria-expanded={showForm}
            className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium transition-colors ${
              showForm
                ? 'bg-black/[0.07] text-foreground dark:bg-white/[0.12]'
                : 'text-muted-foreground hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]'
            }`}
          >
            {showForm ? <X size={11.5} /> : <Plus size={12} />}
            <span>{showForm ? '取消' : '新建'}</span>
          </button>
        ) : null
      }
      bodyClassName="p-0"
    >
      <div className="border-b border-black/[0.06] px-3 py-2 dark:border-white/[0.08]">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-black/[0.04] p-0.5 text-[11.5px] dark:bg-white/[0.06]">
          <button
            type="button"
            onClick={() => setActiveTab('tasks')}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1 font-medium transition-colors ${
              activeTab === 'tasks'
                ? 'bg-background text-foreground shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <span>巡检与提醒</span>
            {tasks.length > 0 && (
              <span className="text-[10.5px] font-normal text-muted-foreground">{tasks.length}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('rhythm');
              closeForm();
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-md py-1 font-medium transition-colors ${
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
              {/* Morning Briefing (collapses schedule controls when disabled) */}
              <LiquidGlassSection className="space-y-2.5 p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                      <Sun size={13} className="text-amber-500" />
                      <span>每日早报</span>
                    </div>
                    <p className="mt-0.5 mb-0 text-[11px] leading-relaxed text-muted-foreground">
                      汇总今日待办、面聊截止、工作台风险及已连外部邮箱/日程，无重要事项时保持静默。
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

                {proactive.policy.morning_briefing_enabled && (
                  <div className="flex items-center justify-between gap-2 border-t border-black/[0.06] pt-2 dark:border-white/[0.08]">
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
                    <TimePicker
                      size="xs"
                      ariaLabel="每日早报时间"
                      value={proactive.policy.morning_briefing_time}
                      disabled={savingPolicy}
                      onValueChange={(next) => {
                        if (next) {
                          void updateProactive({ morning_briefing_time: next });
                        }
                      }}
                      className="w-[88px] shrink-0 rounded-lg border-black/[0.08] bg-white/85 dark:border-white/[0.12] dark:bg-white/[0.06]"
                    />
                  </div>
                )}
              </LiquidGlassSection>

              {/* Quiet Hours */}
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
                      免打扰期间不弹桌面与外部消息，结束时自动顺延送达（如已处理则自动取消）。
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
                  <div className="space-y-2.5 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.08]">
                    <div className="flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="text-foreground/85">生效时段</span>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <TimePicker
                          size="xs"
                          ariaLabel="免打扰开始时间"
                          value={proactive.policy.quiet_hours_start}
                          disabled={savingPolicy}
                          onValueChange={(next) => {
                            if (next) void updateProactive({ quiet_hours_start: next });
                          }}
                          className="w-[88px] shrink-0 rounded-lg border-black/[0.08] bg-white/85 dark:border-white/[0.12] dark:bg-white/[0.06]"
                        />
                        <span>{quietCrossesMidnight ? '至次日' : '至'}</span>
                        <TimePicker
                          size="xs"
                          ariaLabel="免打扰结束时间"
                          value={proactive.policy.quiet_hours_end}
                          disabled={savingPolicy}
                          onValueChange={(next) => {
                            if (next) void updateProactive({ quiet_hours_end: next });
                          }}
                          className="w-[88px] shrink-0 rounded-lg border-black/[0.08] bg-white/85 dark:border-white/[0.12] dark:bg-white/[0.06]"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-foreground/85">
                      <span>紧急事项仍可提醒</span>
                      <button
                        type="button"
                        role="switch"
                        aria-label="紧急事项仍可提醒"
                        aria-checked={proactive.policy.urgent_breaks_quiet_hours}
                        disabled={savingPolicy}
                        onClick={() =>
                          void updateProactive({
                            urgent_breaks_quiet_hours: !proactive.policy.urgent_breaks_quiet_hours,
                          })
                        }
                        className={`relative inline-flex h-[16px] w-7 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
                          proactive.policy.urgent_breaks_quiet_hours ? 'bg-foreground' : 'bg-muted-foreground/30'
                        }`}
                      >
                        <span
                          className={`inline-block h-3 w-3 transform rounded-full bg-background transition-transform ${
                            proactive.policy.urgent_breaks_quiet_hours ? 'translate-x-[13px]' : 'translate-x-[2px]'
                          }`}
                        />
                      </button>
                    </div>

                    {proactive.deferred_push_count > 0 && (
                      <p className="m-0 rounded-lg bg-indigo-500/8 px-2.5 py-1.5 text-[11px] text-indigo-700 dark:text-indigo-300">
                        已暂存 {proactive.deferred_push_count} 条提醒，将在 {proactive.policy.quiet_hours_end} 顺延送达
                      </p>
                    )}
                  </div>
                )}
              </LiquidGlassSection>

              {/* External Push Targets (severity filter shown only when targets exist) */}
              <LiquidGlassSection className="space-y-2 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
                    <Send size={12.5} className="text-emerald-600 dark:text-emerald-400" />
                    <span>同步推送到手机 / 外部通道</span>
                  </div>
                  {proactive.targets.length > 0 && (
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
                  )}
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
              <form onSubmit={(e) => void handleSubmitForm(e)} className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <span className="text-[12px] font-semibold text-foreground">
                    {editingTaskId ? '修改任务' : '新建提醒或巡检'}
                  </span>
                  <div className="inline-flex rounded-lg bg-black/[0.045] p-0.5 text-[11px] dark:bg-white/[0.07]">
                    <button
                      type="button"
                      onClick={() => setTaskMode('prompt')}
                      className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                        taskMode === 'prompt'
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      小黑巡检
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTaskMode('playbook');
                        if (!selectedPlaybookId && availablePlaybooks[0]) {
                          setSelectedPlaybookId(availablePlaybooks[0].id);
                        }
                      }}
                      className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                        taskMode === 'playbook'
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      代劳剧本
                    </button>
                  </div>
                </div>

                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={handleFormKeyDown}
                  placeholder="任务名称，例如：每周五查延期订单"
                  className="w-full rounded-lg border border-black/[0.08] bg-white/85 px-2.5 py-1.5 text-[12.5px] text-foreground outline-none focus:border-foreground/30 dark:border-white/[0.12] dark:bg-white/[0.06]"
                  required
                />

                {/* Compact single-row schedule selector (zero Cron jargon) */}
                {schedule.customCron ? (
                  <div className="flex items-center justify-between gap-2 rounded-lg bg-black/[0.03] px-2.5 py-1.5 text-[11px] text-muted-foreground dark:bg-white/[0.05]">
                    <span>保留原计划：{formatTaskScheduleHuman({ kind: 'cron', cron_expr: schedule.customCron, run_at: null })}</span>
                    <button
                      type="button"
                      onClick={() => setSchedule((prev) => ({ ...prev, customCron: null }))}
                      className="text-foreground underline-offset-2 hover:underline"
                    >
                      改时间
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <Select
                        value={schedule.frequency}
                        onValueChange={(next) =>
                          setSchedule((prev) => ({
                            ...prev,
                            frequency: next as ScheduleFrequency,
                            customCron: null,
                          }))
                        }
                      >
                        <SelectTrigger
                          size="xs"
                          aria-label="执行频率"
                          className={`${SCHEDULE_FIELD_CLASS} ${
                            schedule.frequency === 'once' ? 'w-[86px] shrink-0' : 'min-w-0 flex-1'
                          }`}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {FREQUENCY_OPTIONS.map((opt) => (
                            <SelectItem key={opt.id} value={opt.id} className="min-h-7 py-1 text-xs">
                              {opt.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>

                      {schedule.frequency === 'once' ? (
                        (() => {
                          const { date, time } = splitDatetimeLocal(schedule.runAtLocal);
                          return (
                            <>
                              <DatePicker
                                size="xs"
                                clearable={false}
                                ariaLabel="提醒日期"
                                value={date}
                                onValueChange={(nextDate) => {
                                  if (!nextDate) return;
                                  setSchedule((prev) => ({
                                    ...prev,
                                    runAtLocal: `${nextDate}T${splitDatetimeLocal(prev.runAtLocal).time}`,
                                  }));
                                }}
                                className={`min-w-0 flex-1 ${SCHEDULE_FIELD_CLASS}`}
                              />
                              <TimePicker
                                size="xs"
                                ariaLabel="提醒时间"
                                value={time}
                                onValueChange={(nextTime) => {
                                  if (!nextTime) return;
                                  setSchedule((prev) => ({
                                    ...prev,
                                    runAtLocal: `${splitDatetimeLocal(prev.runAtLocal).date}T${nextTime}`,
                                  }));
                                }}
                                className={`w-[84px] shrink-0 ${SCHEDULE_FIELD_CLASS}`}
                              />
                            </>
                          );
                        })()
                      ) : schedule.frequency === 'interval' ? (
                        <Select
                          value={String(schedule.intervalHours)}
                          onValueChange={(next) =>
                            setSchedule((prev) => ({
                              ...prev,
                              intervalHours: Number.parseInt(next, 10) || 2,
                            }))
                          }
                        >
                          <SelectTrigger
                            size="xs"
                            aria-label="执行间隔"
                            className={`min-w-0 flex-1 ${SCHEDULE_FIELD_CLASS}`}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {INTERVAL_OPTIONS.map((hours) => (
                              <SelectItem key={hours} value={String(hours)} className="min-h-7 py-1 text-xs">
                                每 {hours} 小时
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      ) : (
                        <TimePicker
                          size="xs"
                          ariaLabel="执行时间"
                          value={schedule.time}
                          onValueChange={(next) => {
                            if (next) setSchedule((prev) => ({ ...prev, time: next }));
                          }}
                          className={`min-w-0 flex-1 ${SCHEDULE_FIELD_CLASS}`}
                        />
                      )}
                    </div>

                    {schedule.frequency === 'weekly' && (
                      <div className="grid grid-cols-7 gap-1">
                        {WEEKDAY_OPTIONS.map((day) => (
                          <button
                            key={day.value}
                            type="button"
                            aria-label={day.label}
                            onClick={() => setSchedule((prev) => ({ ...prev, weekday: day.value }))}
                            className={`h-7 w-full rounded-lg text-[11.5px] font-medium transition-colors ${
                              schedule.weekday === day.value
                                ? 'bg-foreground text-background'
                                : 'bg-black/[0.045] text-muted-foreground hover:text-foreground dark:bg-white/[0.08]'
                            }`}
                          >
                            {day.short}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {taskMode === 'playbook' ? (
                  <div className="space-y-2 rounded-lg bg-black/[0.025] p-2.5 dark:bg-white/[0.04]">
                    {availablePlaybooks.length === 0 ? (
                      <p className="m-0 text-[11px] leading-relaxed text-muted-foreground">
                        暂无可用代劳剧本。先去「代劳」带小黑做一遍，或让小黑跑完后点「存为常用剧本」，即可在这里按计划自动运行。
                      </p>
                    ) : (
                      <>
                        <div className="space-y-1">
                          <span className="text-[11px] font-medium text-muted-foreground">选择代劳剧本</span>
                          <Select
                            value={selectedPlaybookId}
                            onValueChange={(nextId) => {
                              setSelectedPlaybookId(nextId);
                              const chosen = availablePlaybooks.find((pb) => pb.id === nextId);
                              if (chosen) {
                                if (!title.trim()) {
                                  setTitle(`定时巡检 · ${chosen.name}`);
                                }
                                const defaults: Record<string, string> = {};
                                for (const inp of chosen.inputs ?? []) {
                                  defaults[inp.key] = inp.default ?? '';
                                }
                                setPlaybookParams(defaults);
                              }
                            }}
                          >
                            <SelectTrigger size="xs" aria-label="选择代劳剧本" className={`w-full ${SCHEDULE_FIELD_CLASS}`}>
                              <SelectValue placeholder="选择一个代劳剧本" />
                            </SelectTrigger>
                            <SelectContent>
                              {availablePlaybooks.map((pb) => (
                                <SelectItem key={pb.id} value={pb.id} className="min-h-7 py-1 text-xs">
                                  {pb.name}
                                  {pb.source === 'workbench' && pb.workbench_name ? `（${pb.workbench_name}）` : ''}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>

                        {selectedPlaybookOption?.inputs && selectedPlaybookOption.inputs.length > 0 && (
                          <div className="space-y-1.5">
                            {selectedPlaybookOption.inputs.map((inp) => (
                              <label key={inp.key} className="flex flex-col gap-0.5">
                                <span className="text-[10.5px] text-muted-foreground">{inp.label}</span>
                                <input
                                  type="text"
                                  value={playbookParams[inp.key] ?? ''}
                                  placeholder={inp.default || `输入 ${inp.label}`}
                                  onChange={(e) =>
                                    setPlaybookParams((prev) => ({ ...prev, [inp.key]: e.target.value }))
                                  }
                                  className="w-full rounded-md border border-black/[0.08] bg-white/85 px-2 py-1 text-[11.5px] text-foreground outline-none focus:border-foreground/30 dark:border-white/[0.12] dark:bg-white/[0.06]"
                                />
                              </label>
                            ))}
                          </div>
                        )}

                        {availableWorkbenches.length > 0 && (
                          <div className="space-y-1.5 pt-0.5">
                            <span className="text-[11px] font-medium text-muted-foreground">
                              同步写入工作台（可选）
                            </span>
                            <div className="flex items-center gap-1.5">
                              <Select
                                value={targetWorkbenchId || '__none__'}
                                onValueChange={(nextWbId) => {
                                  const clean = nextWbId === '__none__' ? '' : nextWbId;
                                  setTargetWorkbenchId(clean);
                                  const wb = availableWorkbenches.find((item) => item.id === clean);
                                  setTargetCollection(wb?.collections[0] ?? '');
                                }}
                              >
                                <SelectTrigger
                                  size="xs"
                                  aria-label="目标工作台"
                                  className={`min-w-0 flex-1 ${SCHEDULE_FIELD_CLASS}`}
                                >
                                  <SelectValue placeholder="仅首页简报，不写工作台" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="__none__" className="min-h-7 py-1 text-xs">
                                    仅首页简报
                                  </SelectItem>
                                  {availableWorkbenches.map((wb) => (
                                    <SelectItem key={wb.id} value={wb.id} className="min-h-7 py-1 text-xs">
                                      {wb.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {targetWorkbenchId && selectedWorkbenchOption && (
                                selectedWorkbenchOption.collections.length > 0 ? (
                                  <Select
                                    value={targetCollection || '__none__'}
                                    onValueChange={(nextCol) =>
                                      setTargetCollection(nextCol === '__none__' ? '' : nextCol)
                                    }
                                  >
                                    <SelectTrigger
                                      size="xs"
                                      aria-label="目标数据表"
                                      className={`w-[126px] shrink-0 ${SCHEDULE_FIELD_CLASS}`}
                                    >
                                      <SelectValue placeholder="选择数据表" />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="__none__" className="min-h-7 py-1 text-xs">
                                        不写入数据表
                                      </SelectItem>
                                      {selectedWorkbenchOption.collections.map((col) => (
                                        <SelectItem key={col} value={col} className="min-h-7 py-1 text-xs">
                                          {col}
                                        </SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                ) : (
                                  <input
                                    type="text"
                                    value={targetCollection}
                                    onChange={(e) => setTargetCollection(e.target.value)}
                                    placeholder="数据表名（选填）"
                                    className="w-[126px] shrink-0 rounded-lg border border-black/[0.08] bg-white/85 px-2 py-1 text-[11.5px] text-foreground outline-none focus:border-foreground/30 dark:border-white/[0.12] dark:bg-white/[0.06]"
                                  />
                                )
                              )}
                            </div>
                            {targetWorkbenchId && (
                              <Checkbox
                                checked={notifyWorkbenchBadge}
                                onCheckedChange={(checked) => setNotifyWorkbenchBadge(Boolean(checked))}
                                label="抓到更新或异常时自动点亮工作台红点"
                              />
                            )}
                          </div>
                        )}

                        <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
                          <span className="text-muted-foreground">首页简报策略</span>
                          <div className="flex items-center gap-1">
                            {(
                              [
                                { id: 'on_change', label: '有变化才提醒' },
                                { id: 'always', label: '每次简报' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setReportMode(opt.id)}
                                className={`rounded-md px-2 py-0.5 text-[10.5px] transition-colors ${
                                  reportMode === opt.id
                                    ? 'bg-foreground text-background'
                                    : 'bg-black/[0.05] text-muted-foreground hover:text-foreground dark:bg-white/[0.08]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <textarea
                    rows={3}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    onKeyDown={handleFormKeyDown}
                    placeholder="到点让小黑做什么？例如：帮我查一下延期订单，有异常就提醒我，没事保持安静"
                    className="w-full resize-none rounded-lg border border-black/[0.08] bg-white/85 px-2.5 py-1.5 text-[12px] leading-relaxed text-foreground outline-none focus:border-foreground/30 dark:border-white/[0.12] dark:bg-white/[0.06]"
                    required
                  />
                )}

                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={closeForm}
                    className="h-7 rounded-lg px-2.5 text-[11.5px] text-muted-foreground hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={
                      saving ||
                      !title.trim() ||
                      (taskMode === 'prompt' ? !prompt.trim() : !selectedPlaybookId.trim())
                    }
                    className="h-7 rounded-lg bg-foreground px-3 text-[11.5px] font-medium text-background hover:opacity-90 disabled:opacity-40"
                  >
                    {saving ? '保存中…' : editingTaskId ? '保存修改' : '保存任务'}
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
            <LiquidGlassSection className="px-4 py-8 text-center">
              <Sparkles size={18} className="mx-auto mb-2 text-muted-foreground/70" />
              <p className="m-0 text-[13px] font-medium text-foreground">还没有个人定时任务</p>
              <p className="mt-1.5 mb-0 text-[11.5px] leading-relaxed text-muted-foreground">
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
                const scheduleText = formatTaskScheduleHuman(task);
                return (
                  <LiquidGlassSection
                    key={task.id}
                    className={`group p-3 transition-opacity ${task.enabled ? '' : 'opacity-65'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground dark:bg-white/[0.09]">
                            {scheduleText}
                          </span>
                          {task.playbook_config?.playbook_id && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                              <ScrollText size={9.5} />
                              <span>代劳剧本</span>
                            </span>
                          )}
                          {pill && (
                            <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-medium ${pill.cls}`}>
                              {pill.text}
                            </span>
                          )}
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
                        aria-label={`开关 ${task.title}`}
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
                        {task.enabled && task.next_run_at && (
                          <div className="truncate">下次 {formatTimeShort(task.next_run_at)}</div>
                        )}
                        {task.last_summary && (
                          <div className="line-clamp-1 text-[10.5px]">上次：{task.last_summary}</div>
                        )}
                        {task.last_error && (
                          <div className="line-clamp-1 text-[10.5px] text-red-600 dark:text-red-400">
                            异常：{task.last_error}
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
                          {isRunning ? (
                            <RefreshCw size={10} className="animate-spin" />
                          ) : (
                            <Play size={10} className="fill-current" />
                          )}
                          {isRunning ? '执行中' : '运行'}
                        </button>
                        <button
                          type="button"
                          aria-label="编辑任务"
                          onClick={() => openEditForm(task)}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                        >
                          <Pencil size={11.5} />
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

          {liveRuns.length > 0 && (
            <LiquidGlassSection className="p-2.5">
              <div className="mb-1.5 px-1 text-[11px] font-medium text-muted-foreground">最近执行记录</div>
              <div className="space-y-1">
                {liveRuns.map(({ run, taskTitle }) => (
                  <div
                    key={run.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-black/[0.03] px-2.5 py-1.5 text-[11px] dark:bg-white/[0.04]"
                  >
                    <div className="min-w-0 flex-1 truncate">
                      <span className="font-medium text-foreground">{taskTitle}</span>
                      {run.summary && (
                        <span className="ml-1.5 text-muted-foreground">· {run.summary}</span>
                      )}
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {formatTimeShort(run.started_at)}
                    </span>
                  </div>
                ))}
              </div>
            </LiquidGlassSection>
          )}
        </div>
      )}
    </LiquidGlassPopover>
  );
}

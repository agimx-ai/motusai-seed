export type HomeRoleTier = 'executive' | 'manager' | 'specialist';
export type HomeSignalMode = 'decision' | 'execution' | 'action_queue';
export type HomeSignalSeverity = 'urgent' | 'high' | 'normal' | 'info';
export type HomeSignalCertainty = 'computed' | 'estimated' | 'verified';

export type HomeSignalDelta = {
  key: string;
  previous: number;
  current: number;
  delta: number;
};

export type HomeSignalOption = {
  id: string;
  label: string;
  trade_off: string;
  recommended?: boolean;
};

export type HomeSignalAction = {
  id: string;
  label: string;
  kind:
    | 'open_workbench'
    | 'open_meeting'
    | 'open_workmate'
    | 'receipt_accept'
    | 'receipt_defer'
    | 'receipt_reject'
    | 'resolve'
    | 'dismiss'
    | 'acknowledge'
    | 'open_assistant';
  primary?: boolean;
  payload?: Record<string, unknown>;
};

export type HomeSignalCard = {
  id: string;
  source_kind: 'provider' | 'meeting' | 'workmate' | 'automation' | 'local';
  provider_plugin_id?: string;
  provider_name?: string;
  workbench_id?: string;
  workbench_name?: string;
  receipt_id?: string;
  room_id?: string;
  task_id?: string;
  detail_markdown?: string;
  signal_key: string;
  mode: HomeSignalMode;
  severity: HomeSignalSeverity;
  title: string;
  summary: string;
  source_label: string;
  owner_name?: string;
  due_at?: string | null;
  certainty: HomeSignalCertainty;
  cross_keys?: string[];
  collision_keys?: string[];
  deltas?: HomeSignalDelta[];
  options?: HomeSignalOption[];
  actions?: HomeSignalAction[];
  deep_link?: {
    target?: 'home' | 'workbench' | 'meeting' | 'workmate' | 'plugin';
    appId?: string;
    meetingId?: string;
    roomId?: string;
    pluginId?: string;
    view?: string;
    params?: Record<string, unknown>;
  };
  updated_at: string;
};

export type HomeCollision = {
  cross_key: string;
  workbench_ids: string[];
  workbench_names: string[];
  signal_ids: string[];
  titles: string[];
  highest_severity: HomeSignalSeverity;
};

export type HomeIdentity = {
  display_name: string;
  department?: string;
  position?: string;
  role_tier: HomeRoleTier;
  responsibility_summary?: string;
  org_name?: string;
  source: 'provider' | 'local';
};

export type HomeDispatcherTarget = {
  target_key: string;
  provider_plugin_id: string;
  provider_name: string;
  capability: string;
  method: string;
  label: string;
};

export type HomeProviderError = {
  provider_plugin_id: string;
  provider_name: string;
  message: string;
};

export type HomeBriefingSnapshot = {
  generated_at: string;
  identity: HomeIdentity;
  all_clear: boolean;
  summary: string;
  counts: {
    total: number;
    urgent: number;
    high: number;
    decision: number;
    execution: number;
    action_queue: number;
    verified: number;
    collisions: number;
  };
  collisions: HomeCollision[];
  cards: HomeSignalCard[];
  dispatchers: HomeDispatcherTarget[];
  provider_errors: HomeProviderError[];
};

export type HomeSignalActionInput = {
  signal_id: string;
  source_kind: HomeSignalCard['source_kind'];
  provider_plugin_id?: string;
  signal_key?: string;
  source_label?: string;
  task_id?: string;
  workbench_id?: string;
  action_id: string;
  option_id?: string;
  note?: string;
  label?: string;
};

export type HomeDispatchInput = {
  target_key?: string;
  title: string;
  subtitle?: string;
  body?: string;
  scope?: 'internal' | 'cross_org';
  source_signal_id?: string;
  source_workbench_id?: string;
  structured_payload?: Record<string, unknown>;
};

export type HomeBehaviorEventInput = {
  kind: 'signal.dismissed' | 'signal.resolved' | 'signal.action' | 'workbench.opened' | 'home.chat_prompt';
  pattern_key: string;
  label: string;
  metadata?: Record<string, unknown>;
};

export type PersonalAutomationKind = 'cron' | 'once' | 'heartbeat';
export type PersonalAutomationLastStatus = 'idle' | 'running' | 'ok' | 'heartbeat_ok' | 'error';

export type PersonalAutomationPlaybookConfig = {
  playbook_id: string;
  playbook_name?: string;
  params?: Record<string, unknown>;
  target_workbench_id?: string;
  target_workbench_name?: string;
  target_collection?: string;
  column_map?: Record<string, string>;
  upsert_on?: string[];
  notify_workbench_badge?: boolean;
  report_mode?: 'always' | 'on_change';
  alert_keywords?: string[];
};

export type PersonalAutomationTask = {
  id: string;
  title: string;
  prompt: string;
  kind: PersonalAutomationKind;
  cron_expr: string | null;
  run_at: string | null;
  enabled: boolean;
  playbook_config?: PersonalAutomationPlaybookConfig | null;
  last_run_at: string | null;
  last_status: PersonalAutomationLastStatus;
  last_summary: string | null;
  last_error: string | null;
  next_run_at: string | null;
  created_at: string;
  updated_at: string;
};

export type PersonalAutomationRun = {
  id: string;
  task_id: string;
  started_at: string;
  finished_at: string | null;
  status: 'running' | 'ok' | 'heartbeat_ok' | 'error';
  summary: string | null;
  surfaced_card_id: string | null;
  error: string | null;
};

export type PersonalAutomationCreateInput = {
  title: string;
  prompt?: string;
  kind: PersonalAutomationKind;
  cron_expr?: string | null;
  run_at?: string | null;
  enabled?: boolean;
  playbook_config?: PersonalAutomationPlaybookConfig | null;
};

export type HomeAutomationPlaybookOption = {
  id: string;
  name: string;
  source: 'personal' | 'workbench';
  site_origin?: string;
  workbench_name?: string;
  inputs?: Array<{ key: string; label: string; default?: string }>;
};

export type HomeAutomationWorkbenchOption = {
  id: string;
  name: string;
  collections: string[];
};

export type PersonalAutomationUpdateInput = {
  title?: string;
  prompt?: string;
  kind?: PersonalAutomationKind;
  cron_expr?: string | null;
  run_at?: string | null;
  enabled?: boolean;
  playbook_config?: PersonalAutomationPlaybookConfig | null;
};

export type PersonalPushChannelTarget = {
  target_key: string;
  kind: 'notification_delivery' | 'home_notifier';
  plugin_id: string;
  plugin_name: string;
  capability: string;
  method: string;
  target_id?: string;
  label: string;
  available: boolean;
  reason?: string;
};

export type PersonalProactivePolicy = {
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  urgent_breaks_quiet_hours: boolean;
  cooldown_minutes: number;
  daily_push_cap: number;
  morning_briefing_enabled: boolean;
  morning_briefing_time: string;
  morning_briefing_weekdays_only: boolean;
  push_enabled_targets: string[];
  push_min_severity: 'urgent' | 'high' | 'normal';
  updated_at: string;
};

export type PersonalProactivePolicyPatch = Partial<
  Omit<PersonalProactivePolicy, 'updated_at'>
>;

export type PersonalProactiveStateSnapshot = {
  policy: PersonalProactivePolicy;
  targets: PersonalPushChannelTarget[];
  pushes_sent_today: number;
  deferred_push_count: number;
  in_quiet_hours: boolean;
};

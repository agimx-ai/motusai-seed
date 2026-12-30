export type BrowserPlaybookRiskLevel = 'read' | 'write' | 'external_impact';

export type BrowserPlaybookLocator = {
  role?: string;
  name?: string;
  text?: string;
  fallback_css?: string;
};

export type BrowserPlaybookInputParam = {
  key: string;
  label: string;
  type: 'string' | 'number' | 'date';
  default?: string;
  example?: string;
};

export type BrowserPlaybookOutputSpec = {
  key: string;
  kind: 'table' | 'file' | 'receipt';
  label: string;
  accept?: string[];
};

export type BrowserPlaybookStepAction =
  | 'navigate'
  | 'click'
  | 'fill'
  | 'select'
  | 'press_key'
  | 'scroll'
  | 'wait_for'
  | 'extract'
  | 'capture_long_screenshot'
  | 'save_media'
  | 'wait_download'
  | 'handover_login';

export type BrowserPlaybookStep = {
  id: string;
  action: BrowserPlaybookStepAction;
  intent: string;
  url?: string;
  locator?: BrowserPlaybookLocator;
  value?: string;
  key?: string;
  target?: string;
  scroll_container?: string;
  delta_x?: number;
  delta_y?: number;
  max_frames?: number;
  max_height?: number;
  step_px?: number;
  end_marker_text?: string;
  end_marker_selector?: string;
  output_key?: string;
  format?: 'jpeg' | 'png';
  quality?: number;
  wait_for_selector?: string;
  wait_for_text?: string;
  wait_ms?: number;
  timeout_ms?: number;
  extract_key?: string;
  extract_mode?: 'table' | 'list' | 'text';
  media_kind?: 'video' | 'audio' | 'any';
  prefer?: 'largest' | 'latest' | 'highest_resolution';
  max_bytes?: number;
  expect_download?: string;
  on_login_required?: 'handover' | 'fail';
};

export type BrowserPlaybook = {
  version: 1;
  id: string;
  name: string;
  description: string;
  site_origin: string;
  start_url: string;
  risk_level: BrowserPlaybookRiskLevel;
  inputs: BrowserPlaybookInputParam[];
  outputs: BrowserPlaybookOutputSpec[];
  steps: BrowserPlaybookStep[];
  created_at: string;
  updated_at: string;
  last_run_at?: string;
  run_count?: number;
};

export type BrowserPlaybookStepRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type BrowserPlaybookStepSnapshot = {
  step_id: string;
  /** Compact JPEG data URL (~640px wide) for visual storyboard review; omitted when redacted. */
  data_url?: string;
  /** Target element rect in viewport coordinates at capture time (for click/input highlight box). */
  rect?: BrowserPlaybookStepRect;
  /** Page viewport dimensions at capture time for accurate percentage highlight placement. */
  viewport?: { width: number; height: number };
  /** Present when screenshot was intentionally omitted for privacy (e.g. password field). */
  redacted_reason?: 'password';
  captured_at: string;
};

export type BrowserPlaybookSnapshotsFile = {
  version: 1;
  playbook_id: string;
  updated_at: string;
  snapshots: Record<string, BrowserPlaybookStepSnapshot>;
};

export type BrowserPlaybookSummary = {
  id: string;
  name: string;
  description: string;
  site_origin: string;
  start_url: string;
  risk_level: BrowserPlaybookRiskLevel;
  inputs: BrowserPlaybookInputParam[];
  outputs: BrowserPlaybookOutputSpec[];
  step_count: number;
  snapshot_count?: number;
  updated_at: string;
  last_run_at?: string;
  run_count?: number;
};

export type BrowserRecordingState = {
  active: boolean;
  paused: boolean;
  tabId: string | null;
  startUrl: string;
  siteOrigin: string;
  steps: BrowserPlaybookStep[];
  snapshots: Record<string, BrowserPlaybookStepSnapshot>;
  draftPlaybook: BrowserPlaybook | null;
  draftYaml: string;
  startedAt: string | null;
};

export type BrowserPlaybookRunDownload = {
  filename: string;
  save_path: string;
  mime_type: string;
  url: string;
  tab_id?: string;
};

export type BrowserPlaybookHealStepChange = {
  step_id: string;
  intent: string;
  reason: string;
  previous_locator?: BrowserPlaybookLocator;
  updated_locator: BrowserPlaybookLocator;
};

export type BrowserPlaybookHealProposal = {
  id: string;
  playbook_id: string;
  playbook_name: string;
  changes: BrowserPlaybookHealStepChange[];
  created_at: string;
};

export type BrowserPlaybookRunResult = {
  ok: boolean;
  playbook_id: string;
  playbook_name: string;
  run_mode: 'deterministic' | 'healed';
  steps_total: number;
  steps_executed: number;
  healed_steps: Array<{
    step_id: string;
    intent: string;
    reason: string;
    updated_locator?: BrowserPlaybookLocator;
  }>;
  failed_step?: {
    step_id: string;
    action: BrowserPlaybookStepAction;
    intent: string;
    locator?: BrowserPlaybookLocator;
  };
  outputs: Record<string, unknown>;
  downloads: BrowserPlaybookRunDownload[];
  tab_id?: string;
  final_url: string;
  final_title: string;
  error?: string;
};

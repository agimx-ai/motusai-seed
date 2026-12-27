import { createHash } from 'node:crypto';
import type { BrowserPlaybookRunResult } from '../../shared/browser-playbook';
import type {
  HomeSignalAction,
  HomeSignalCard,
  HomeSignalSeverity,
  PersonalAutomationPlaybookConfig,
  PersonalAutomationTask,
} from '../../shared/home-contracts';

export type PlaybookPatrolExtractedPayload = {
  rows: Array<Record<string, unknown>>;
  rawRowCount: number;
  textExcerpt: string;
  dataFingerprint: string;
  matchedKeywords: string[];
};

export type PlaybookPatrolOutcome = {
  text: string;
  severity?: HomeSignalSeverity;
  workbench_id?: string;
  workbench_name?: string;
  source_label?: string;
  deep_link?: HomeSignalCard['deep_link'];
  actions?: HomeSignalAction[];
  badge?: {
    appId: string;
    count: number;
    dot: boolean;
    tone: 'danger' | 'warning' | 'info' | 'neutral';
  } | null;
  dataFingerprint?: string;
  rowsWritten?: number;
  loginRequired?: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function extractRawRowsFromValue(value: unknown): Array<Record<string, unknown>> {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.filter(isRecord);
  }
  if (!isRecord(value)) return [];
  if (isRecord(value.primary_table) && Array.isArray(value.primary_table.rows)) {
    return value.primary_table.rows.filter(isRecord);
  }
  if (Array.isArray(value.rows)) {
    return value.rows.filter(isRecord);
  }
  if (Array.isArray(value.tables) && value.tables.length > 0) {
    const first = value.tables[0];
    if (isRecord(first) && Array.isArray(first.rows)) {
      return first.rows.filter(isRecord);
    }
  }
  if (Array.isArray(value.items)) {
    return value.items.filter(isRecord);
  }
  return [];
}

function extractTextFromValue(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (!isRecord(value)) return '';
  if (typeof value.text === 'string' && value.text.trim()) return value.text.trim();
  if (Array.isArray(value.items)) {
    const strings = value.items.filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    if (strings.length > 0) return strings.slice(0, 20).join('\n');
  }
  return '';
}

function mapRowWithColumnMap(
  rawRow: Record<string, unknown>,
  columnMap?: Record<string, string>,
): Record<string, unknown> {
  if (!columnMap || Object.keys(columnMap).length === 0) {
    return { ...rawRow };
  }
  const mapped: Record<string, unknown> = {};
  for (const [srcCol, destField] of Object.entries(columnMap)) {
    const cleanDest = destField.trim();
    if (!cleanDest) continue;
    if (srcCol in rawRow) {
      mapped[cleanDest] = rawRow[srcCol];
    }
  }
  return Object.keys(mapped).length > 0 ? mapped : { ...rawRow };
}

/**
 * Extracts structured rows & readable excerpt from a `BrowserPlaybookRunResult`,
 * applies optional `column_map`, computes a deterministic content fingerprint, and
 * detects configured alert keywords.
 */
export function extractPlaybookPatrolPayload(
  result: BrowserPlaybookRunResult,
  config: PersonalAutomationPlaybookConfig,
): PlaybookPatrolExtractedPayload {
  const outputs = isRecord(result.outputs) ? result.outputs : {};
  let rawRows: Array<Record<string, unknown>> = [];
  const textParts: string[] = [];

  for (const val of Object.values(outputs)) {
    if (rawRows.length === 0) {
      const candidate = extractRawRowsFromValue(val);
      if (candidate.length > 0) rawRows = candidate;
    }
    const text = extractTextFromValue(val);
    if (text) textParts.push(text);
  }

  const rows = rawRows.map((row) => mapRowWithColumnMap(row, config.column_map));
  const textExcerpt = textParts.join('\n').slice(0, 2_000);

  const searchable = `${JSON.stringify(rows)}\n${textExcerpt}`.toLowerCase();
  const matchedKeywords = (config.alert_keywords ?? [])
    .map((k) => k.trim())
    .filter((k) => k.length > 0 && searchable.includes(k.toLowerCase()));

  const fingerprintSeed =
    rows.length > 0
      ? JSON.stringify(rows.slice(0, 200))
      : textExcerpt || `${result.final_url}|${result.steps_executed}`;
  const dataFingerprint = createHash('sha256').update(fingerprintSeed).digest('hex').slice(0, 24);

  return {
    rows,
    rawRowCount: rawRows.length,
    textExcerpt,
    dataFingerprint,
    matchedKeywords,
  };
}

function formatRowPreviewLine(row: Record<string, unknown>, index: number): string {
  const pairs = Object.entries(row)
    .filter(([k, v]) => k !== 'id' && v !== undefined && v !== null && String(v).trim() !== '')
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${String(v).replace(/\s+/g, ' ').trim().slice(0, 40)}`);
  return `${index + 1}. ${pairs.join(' · ') || JSON.stringify(row).slice(0, 100)}`;
}

/**
 * Formats the zero-token patrol execution result into either:
 * - `HEARTBEAT_OK` (when `report_mode === 'on_change'`, no alert keywords matched, and fingerprint is unchanged), OR
 * - a concise Markdown Home briefing card + optional workbench sidebar badge update.
 */
export function buildPlaybookPatrolOutcome(input: {
  task: PersonalAutomationTask;
  config: PersonalAutomationPlaybookConfig;
  runResult: BrowserPlaybookRunResult;
  payload: PlaybookPatrolExtractedPayload;
  rowsWritten: number;
  writeError?: string | null;
  previousFingerprint?: string | null;
}): PlaybookPatrolOutcome {
  const { config, runResult, payload, rowsWritten, writeError, previousFingerprint } = input;
  const playbookLabel = config.playbook_name?.trim() || runResult.playbook_name || config.playbook_id;
  const targetWbId = config.target_workbench_id?.trim() || undefined;
  const targetWbName = config.target_workbench_name?.trim() || targetWbId;
  const reportMode = config.report_mode ?? 'on_change';
  const changed = !previousFingerprint || previousFingerprint !== payload.dataFingerprint;
  const hasAlerts = payload.matchedKeywords.length > 0;
  const shouldNotifyBadge = Boolean(targetWbId && config.notify_workbench_badge !== false);

  if (!runResult.ok) {
    const errText = runResult.error || '代劳剧本执行失败。';
    const isLoginErr = /LOGIN_REQUIRED|登录|login/i.test(errText);
    const md = isLoginErr
      ? `后台静默巡检「${playbookLabel}」检测到目标网页需要重新登录（已避免弹窗打断），请前往「代劳」完成登录后再重新运行。`
      : `后台 0 Token 巡检「${playbookLabel}」执行未完成：${errText}`;
    return {
      text: md,
      severity: 'high',
      source_label: isLoginErr ? '代劳巡检 · 需重新登录' : '代劳定时巡检（0 Token）',
      ...(targetWbId ? { workbench_id: targetWbId, workbench_name: targetWbName } : {}),
      ...(targetWbId ? { deep_link: { target: 'workbench', appId: targetWbId } } : {}),
      actions: [
        ...(targetWbId
          ? [{ id: 'open_workbench', label: '打开工作台', kind: 'open_workbench' as const, primary: !isLoginErr }]
          : []),
        { id: 'ask_assistant', label: isLoginErr ? '交给小黑处理' : '深入追问小黑', kind: 'open_assistant', primary: isLoginErr || !targetWbId },
        { id: 'dismiss', label: '标为已阅', kind: 'dismiss' },
      ],
      badge: shouldNotifyBadge
        ? { appId: targetWbId!, count: 1, dot: true, tone: 'warning' }
        : null,
      dataFingerprint: payload.dataFingerprint,
      rowsWritten,
      loginRequired: isLoginErr,
    };
  }

  if (reportMode === 'on_change' && !changed && !hasAlerts && !writeError) {
    return {
      text: 'HEARTBEAT_OK',
      dataFingerprint: payload.dataFingerprint,
      rowsWritten,
      badge: null,
    };
  }

  const lines: string[] = [];
  const summaryParts: string[] = [`「${playbookLabel}」已完成 0 Token 后台静默抓取`];
  if (payload.rows.length > 0) {
    summaryParts.push(`共获取 **${payload.rows.length}** 条记录`);
  }
  if (rowsWritten > 0 && config.target_collection) {
    summaryParts.push(`已同步写入 **${targetWbName}**（${config.target_collection}）`);
  }
  lines.push(`${summaryParts.join('，')}。`);

  if (hasAlerts) {
    lines.push('');
    lines.push(`**命中关注关键词**：${payload.matchedKeywords.join('、')}`);
  }
  if (writeError) {
    lines.push('');
    lines.push(`> 写入工作台数据表时遇到异常：${writeError}`);
  }
  if (payload.rows.length > 0) {
    lines.push('');
    lines.push('**最新数据预览**：');
    for (let i = 0; i < Math.min(3, payload.rows.length); i += 1) {
      lines.push(formatRowPreviewLine(payload.rows[i]!, i));
    }
  } else if (payload.textExcerpt) {
    lines.push('');
    lines.push(payload.textExcerpt.slice(0, 320));
  }

  const severity: HomeSignalSeverity = hasAlerts || Boolean(writeError) ? 'high' : 'normal';
  const badgeCount = Math.max(1, Math.min(99, payload.rows.length || 1));

  return {
    text: lines.join('\n'),
    severity,
    source_label: targetWbName ? `代劳巡检（0 Token）· ${targetWbName}` : '代劳定时巡检（0 Token）',
    ...(targetWbId ? { workbench_id: targetWbId, workbench_name: targetWbName } : {}),
    ...(targetWbId ? { deep_link: { target: 'workbench', appId: targetWbId } } : {}),
    actions: [
      ...(targetWbId
        ? [{ id: 'open_workbench', label: `打开「${targetWbName}」`, kind: 'open_workbench' as const, primary: true }]
        : []),
      { id: 'ask_assistant', label: '深入追问小黑', kind: 'open_assistant', primary: !targetWbId },
      { id: 'dismiss', label: '标为已阅', kind: 'dismiss' },
    ],
    badge:
      shouldNotifyBadge && (changed || hasAlerts || Boolean(writeError) || reportMode === 'always')
        ? {
            appId: targetWbId!,
            count: badgeCount,
            dot: true,
            tone: hasAlerts || writeError ? 'danger' : 'info',
          }
        : null,
    dataFingerprint: payload.dataFingerprint,
    rowsWritten,
  };
}

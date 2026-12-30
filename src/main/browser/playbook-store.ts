import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type {
  BrowserPlaybook,
  BrowserPlaybookInputParam,
  BrowserPlaybookLocator,
  BrowserPlaybookOutputSpec,
  BrowserPlaybookRiskLevel,
  BrowserPlaybookSnapshotsFile,
  BrowserPlaybookStep,
  BrowserPlaybookStepSnapshot,
  BrowserPlaybookSummary,
} from '../../shared/browser-playbook';

const EXTERNAL_IMPACT_CLICK_RE =
  /(提交|确认提交|确认发送|发送|发布|删除|移除|清空|支付|付款|结算|转账|下单|审批通过|驳回|同意|拒绝|submit|send|publish|delete|remove|pay|checkout|transfer|approve|reject)/i;

const DATE_YYYY_MM_RE = /^\d{4}[-/年]\d{1,2}月?$/;
const DATE_YYYY_MM_DD_RE = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/;

const MAX_PLAYBOOK_YAML_BYTES = 128 * 1024;
const MAX_PLAYBOOK_SNAPSHOTS_BYTES = 768 * 1024;
const MAX_SINGLE_SNAPSHOT_DATA_URL_CHARS = 180_000;
const SAFE_SNAPSHOT_DATA_URL_RE = /^data:image\/(?:jpeg|jpg|webp|png);base64,[A-Za-z0-9+/=]+$/;
const MAX_PLAYBOOK_STEPS = 60;
const ALLOWED_PLAYBOOK_ACTIONS = new Set<BrowserPlaybookStep['action']>([
  'navigate',
  'click',
  'fill',
  'select',
  'press_key',
  'scroll',
  'wait_for',
  'extract',
  'capture_long_screenshot',
  'save_media',
  'wait_download',
  'handover_login',
]);
const FORBIDDEN_URI_SCHEME_RE = /^\s*(?:javascript|data|file|chrome|chrome-extension|about|vbscript|blob)\s*:/i;
const PASSWORD_HINT_RE = /(?:type\s*=\s*["']?password|密码|口令|\bpassword\b|\bpasswd\b|\bpwd\b)/i;

export function assertSafePlaybookUrlTemplate(rawUrl: string, fieldLabel: string): void {
  const trimmed = rawUrl.trim();
  if (!trimmed) return;
  if (FORBIDDEN_URI_SCHEME_RE.test(trimmed)) {
    throw new Error(`YAML 剧本 ${fieldLabel} 包含不允许的协议（仅支持 http:// 或 https://）。`);
  }
  if (trimmed.startsWith('{{')) {
    return;
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    throw new Error(`YAML 剧本 ${fieldLabel} 必须以 http:// 或 https:// 开头。`);
  }
}

export function assertSafeResolvedPlaybookUrl(resolvedUrl: string): void {
  const trimmed = resolvedUrl.trim();
  if (!trimmed || FORBIDDEN_URI_SCHEME_RE.test(trimmed) || !/^https?:\/\//i.test(trimmed)) {
    throw new Error(`剧本导航目标地址不安全（仅允许 http:// 或 https://）：${trimmed.slice(0, 80)}`);
  }
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

function displayHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url || '网页';
  }
}

function sameLocator(
  a?: BrowserPlaybookStep['locator'],
  b?: BrowserPlaybookStep['locator'],
): boolean {
  if (!a || !b) return false;
  if (a.fallback_css && b.fallback_css && a.fallback_css === b.fallback_css) return true;
  return Boolean(a.role && a.name && a.role === b.role && a.name === b.name);
}

function inferParamKeyAndType(
  step: BrowserPlaybookStep,
  value: string,
  usedKeys: Set<string>,
): { key: string; label: string; type: 'string' | 'number' | 'date' } {
  const hint = `${step.locator?.name || ''} ${step.locator?.text || ''} ${step.intent || ''}`;
  let baseKey = 'input';
  let type: 'string' | 'number' | 'date' = 'string';

  if (DATE_YYYY_MM_RE.test(value.trim())) {
    baseKey = 'month';
    type = 'date';
  } else if (DATE_YYYY_MM_DD_RE.test(value.trim())) {
    baseKey = 'date';
    type = 'date';
  } else if (/^\d+(\.\d+)?$/.test(value.trim()) && value.trim().length <= 12) {
    baseKey = /页|page/i.test(hint) ? 'page' : /金额|amount|price/i.test(hint) ? 'amount' : 'value';
    type = 'number';
  } else if (/搜索|查询|关键词|search|query/i.test(hint)) {
    baseKey = 'keyword';
  } else if (/月|month/i.test(hint)) {
    baseKey = 'month';
  } else if (/日|日期|date|时间/i.test(hint)) {
    baseKey = 'date';
  } else if (/姓名|名称|name|客户|公司/i.test(hint)) {
    baseKey = 'name';
  } else if (/单号|编号|code|id/i.test(hint)) {
    baseKey = 'code';
  }

  let key = baseKey;
  let seq = 2;
  while (usedKeys.has(key)) {
    key = `${baseKey}_${seq}`;
    seq += 1;
  }
  usedKeys.add(key);

  const label =
    step.locator?.name?.trim() ||
    (baseKey === 'keyword'
      ? '搜索关键词'
      : baseKey === 'month'
        ? '月份'
        : baseKey === 'date'
          ? '日期'
          : '输入内容');
  return { key, label: label.slice(0, 24), type };
}

export function inferPlaybookRiskLevel(steps: readonly BrowserPlaybookStep[]): BrowserPlaybookRiskLevel {
  let hasWrite = false;
  for (const step of steps) {
    if (step.action === 'click') {
      const text = `${step.locator?.name || ''} ${step.locator?.text || ''} ${step.intent || ''}`;
      if (EXTERNAL_IMPACT_CLICK_RE.test(text)) {
        return 'external_impact';
      }
    } else if (step.action === 'fill' || step.action === 'select') {
      hasWrite = true;
    }
  }
  return hasWrite ? 'write' : 'read';
}

export function sanitizePlaybookSnapshots(
  rawSnapshots: Record<string, BrowserPlaybookStepSnapshot> | null | undefined,
  allowedStepIds?: ReadonlySet<string>,
): Record<string, BrowserPlaybookStepSnapshot> {
  if (!rawSnapshots || typeof rawSnapshots !== 'object') return {};
  const out: Record<string, BrowserPlaybookStepSnapshot> = {};
  for (const [key, item] of Object.entries(rawSnapshots)) {
    if (!item || typeof item !== 'object') continue;
    const stepId = typeof item.step_id === 'string' && item.step_id.trim() ? item.step_id.trim() : key.trim();
    if (!stepId || (allowedStepIds && !allowedStepIds.has(stepId))) continue;
    const capturedAt = typeof item.captured_at === 'string' && item.captured_at ? item.captured_at : new Date().toISOString();
    if (item.redacted_reason === 'password') {
      out[stepId] = {
        step_id: stepId,
        redacted_reason: 'password',
        captured_at: capturedAt,
      };
      continue;
    }
    const validDataUrl =
      typeof item.data_url === 'string' &&
      item.data_url.length <= MAX_SINGLE_SNAPSHOT_DATA_URL_CHARS &&
      SAFE_SNAPSHOT_DATA_URL_RE.test(item.data_url)
        ? item.data_url
        : undefined;
    if (!validDataUrl) continue;
    const rect =
      item.rect &&
      typeof item.rect.x === 'number' &&
      typeof item.rect.y === 'number' &&
      typeof item.rect.width === 'number' &&
      typeof item.rect.height === 'number' &&
      Number.isFinite(item.rect.x) &&
      Number.isFinite(item.rect.y) &&
      Number.isFinite(item.rect.width) &&
      Number.isFinite(item.rect.height)
        ? {
            x: Math.round(item.rect.x),
            y: Math.round(item.rect.y),
            width: Math.max(0, Math.round(item.rect.width)),
            height: Math.max(0, Math.round(item.rect.height)),
          }
        : undefined;
    const viewport =
      item.viewport &&
      typeof item.viewport.width === 'number' &&
      typeof item.viewport.height === 'number' &&
      item.viewport.width > 0 &&
      item.viewport.height > 0 &&
      Number.isFinite(item.viewport.width) &&
      Number.isFinite(item.viewport.height)
        ? {
            width: Math.round(item.viewport.width),
            height: Math.round(item.viewport.height),
          }
        : undefined;
    out[stepId] = {
      step_id: stepId,
      data_url: validDataUrl,
      ...(rect ? { rect } : {}),
      ...(viewport ? { viewport } : {}),
      captured_at: capturedAt,
    };
  }
  return out;
}

/**
 * Cleans and distills raw user recording steps (and remaps captured step thumbnails)
 * into a reusable, parameterized YAML Playbook + matching sidecar snapshot map:
 * - merges consecutive edits on the same input field
 * - drops focus-only click right before typing into the same field
 * - auto-extracts concrete typed values into runtime `{{param}}` variables
 * - infers structured outputs (`table` / `file` / `receipt`) and risk tier
 */
export function distillRecordedPlaybookWithSnapshots(input: {
  startUrl: string;
  pageTitle?: string;
  rawSteps: readonly BrowserPlaybookStep[];
  rawSnapshots?: Record<string, BrowserPlaybookStepSnapshot>;
  existingId?: string;
}): {
  playbook: BrowserPlaybook;
  snapshots: Record<string, BrowserPlaybookStepSnapshot>;
} {
  const cleaned: Array<{ step: BrowserPlaybookStep; sourceIds: string[] }> = [];

  for (const raw of input.rawSteps) {
    const step: BrowserPlaybookStep = {
      ...raw,
      ...(raw.locator ? { locator: { ...raw.locator } } : {}),
    };
    const prevEntry = cleaned[cleaned.length - 1];
    const prev = prevEntry?.step;

    // Drop duplicate consecutive navigations to the exact same URL
    if (step.action === 'navigate' && prev?.action === 'navigate' && prev.url === step.url) {
      continue;
    }

    // Coalesce consecutive fills/selects targeting the same field
    if (
      (step.action === 'fill' || step.action === 'select') &&
      prev &&
      prevEntry &&
      prev.action === step.action &&
      sameLocator(prev.locator, step.locator)
    ) {
      cleaned[cleaned.length - 1] = {
        step: {
          ...prev,
          value: step.value,
          intent: step.intent || prev.intent,
        },
        sourceIds: [...prevEntry.sourceIds, raw.id],
      };
      continue;
    }

    // Drop redundant focus click immediately preceding fill on the exact same field
    if (
      step.action === 'fill' &&
      prev?.action === 'click' &&
      prevEntry &&
      sameLocator(prev.locator, step.locator)
    ) {
      cleaned[cleaned.length - 1] = {
        step,
        sourceIds: [...prevEntry.sourceIds, raw.id],
      };
      continue;
    }

    // Attach download expectation onto the preceding click when a download triggers right after clicking
    if (step.action === 'wait_download' && prev?.action === 'click' && prevEntry && !prev.expect_download) {
      cleaned[cleaned.length - 1] = {
        step: {
          ...prev,
          expect_download: step.expect_download || 'downloaded_file',
        },
        // Keep the click's snapshot ahead of wait_download so we preserve the clicked button highlight
        sourceIds: [raw.id, ...prevEntry.sourceIds],
      };
      continue;
    }

    cleaned.push({ step, sourceIds: [raw.id] });
  }

  // Ensure workflow begins with explicit navigation to start_url
  const firstStep = cleaned[0]?.step;
  if (input.startUrl && (!firstStep || firstStep.action !== 'navigate')) {
    cleaned.unshift({
      step: {
        id: 's0',
        action: 'navigate',
        url: input.startUrl,
        intent: `打开 ${input.pageTitle?.trim() || displayHost(input.startUrl)}`,
        on_login_required: 'handover',
      },
      sourceIds: ['__start__'],
    });
  }

  // Parameterize concrete fill/select values & collect output specifications
  const inputs: BrowserPlaybookInputParam[] = [];
  const outputs: BrowserPlaybookOutputSpec[] = [];
  const usedParamKeys = new Set<string>();
  const usedOutputKeys = new Set<string>();
  const rawSnapshots = input.rawSnapshots ?? {};
  const mappedSnapshots: Record<string, BrowserPlaybookStepSnapshot> = {};

  const finalSteps: BrowserPlaybookStep[] = cleaned.map(({ step, sourceIds }, idx) => {
    const stepId = `s${idx + 1}`;
    const normalized: BrowserPlaybookStep = {
      ...step,
      id: stepId,
    };

    if (normalized.action === 'handover_login') {
      mappedSnapshots[stepId] = {
        step_id: stepId,
        redacted_reason: 'password',
        captured_at: new Date().toISOString(),
      };
    } else {
      for (let i = sourceIds.length - 1; i >= 0; i -= 1) {
        const candidate = rawSnapshots[sourceIds[i]!];
        if (!candidate) continue;
        if (candidate.redacted_reason === 'password') {
          mappedSnapshots[stepId] = {
            step_id: stepId,
            redacted_reason: 'password',
            captured_at: candidate.captured_at,
          };
          break;
        }
        if (candidate.data_url) {
          mappedSnapshots[stepId] = {
            ...candidate,
            step_id: stepId,
          };
          break;
        }
      }
    }

    if (
      (normalized.action === 'fill' || normalized.action === 'select') &&
      typeof normalized.value === 'string' &&
      normalized.value.trim() &&
      !/^\{\{[^}]+\}\}$/.test(normalized.value.trim())
    ) {
      const original = normalized.value.trim();
      const inferred = inferParamKeyAndType(normalized, original, usedParamKeys);
      inputs.push({
        key: inferred.key,
        label: inferred.label,
        type: inferred.type,
        default: original,
        example: original,
      });
      normalized.value = `{{${inferred.key}}}`;
    }

    if (normalized.action === 'extract') {
      let outKey = normalized.extract_key || 'extracted_data';
      let seq = 2;
      while (usedOutputKeys.has(outKey)) {
        outKey = `extracted_data_${seq}`;
        seq += 1;
      }
      usedOutputKeys.add(outKey);
      normalized.extract_key = outKey;
      outputs.push({
        key: outKey,
        kind: 'table',
        label: normalized.locator?.name?.trim() || '抓取的网页数据',
      });
    }

    if (normalized.expect_download || normalized.action === 'wait_download') {
      let dlKey = normalized.expect_download || 'downloaded_file';
      let seq = 2;
      while (usedOutputKeys.has(dlKey)) {
        dlKey = `downloaded_file_${seq}`;
        seq += 1;
      }
      usedOutputKeys.add(dlKey);
      normalized.expect_download = dlKey;
      outputs.push({
        key: dlKey,
        kind: 'file',
        label: '导出的文件',
      });
    }

    return normalized;
  });

  if (outputs.length === 0) {
    outputs.push({
      key: 'result',
      kind: 'receipt',
      label: '执行结果摘要',
    });
  }

  const nowIso = new Date().toISOString();
  const host = displayHost(input.startUrl);
  const titleHint = input.pageTitle?.trim().replace(/\s*[-–—|].*$/, '').slice(0, 18) || host;
  const suffix = outputs.some((o) => o.kind === 'file')
    ? '导出数据'
    : outputs.some((o) => o.kind === 'table')
      ? '采集数据'
      : '自动化流程';

  const playbook: BrowserPlaybook = {
    version: 1,
    id: input.existingId || `pb_${randomUUID().slice(0, 8)}`,
    name: `${titleHint} · ${suffix}`,
    description: `在 ${host} 上自动完成 ${finalSteps.length} 步操作`,
    site_origin: safeOrigin(input.startUrl),
    start_url: input.startUrl,
    risk_level: inferPlaybookRiskLevel(finalSteps),
    inputs,
    outputs,
    steps: finalSteps,
    created_at: nowIso,
    updated_at: nowIso,
    run_count: 0,
  };

  return {
    playbook,
    snapshots: sanitizePlaybookSnapshots(
      mappedSnapshots,
      new Set(finalSteps.map((s) => s.id)),
    ),
  };
}

export function distillRecordedPlaybook(input: {
  startUrl: string;
  pageTitle?: string;
  rawSteps: readonly BrowserPlaybookStep[];
  existingId?: string;
}): BrowserPlaybook {
  return distillRecordedPlaybookWithSnapshots(input).playbook;
}

export function serializePlaybookYaml(playbook: BrowserPlaybook): string {
  return stringifyYaml(playbook, { lineWidth: 100 });
}

export function parsePlaybookYaml(rawYaml: string, fallbackId?: string): BrowserPlaybook {
  if (typeof rawYaml !== 'string' || !rawYaml.trim()) {
    throw new Error('YAML 剧本内容不能为空。');
  }
  if (Buffer.byteLength(rawYaml, 'utf8') > MAX_PLAYBOOK_YAML_BYTES) {
    throw new Error('YAML 剧本内容超过 128 KB 上限。');
  }
  const parsed = parseYaml(rawYaml) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('YAML 剧本格式无效，请检查语法。');
  }
  const name = typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : '未命名代劳剧本';
  const startUrl = typeof parsed.start_url === 'string' ? parsed.start_url.trim() : '';
  if (startUrl) {
    assertSafePlaybookUrlTemplate(startUrl, 'start_url');
  }
  const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
  if (rawSteps.length > MAX_PLAYBOOK_STEPS) {
    throw new Error(`YAML 剧本步骤数量超过上限（最多 ${MAX_PLAYBOOK_STEPS} 步）。`);
  }
  const steps: BrowserPlaybookStep[] = rawSteps
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item, idx) => {
      const rawAction = String(item.action || '').trim() as BrowserPlaybookStep['action'];
      if (!ALLOWED_PLAYBOOK_ACTIONS.has(rawAction)) {
        throw new Error(`YAML 剧本第 ${idx + 1} 步包含不支持的动作类型「${rawAction || '空'}」。`);
      }
      const loc = item.locator && typeof item.locator === 'object' ? (item.locator as Record<string, unknown>) : null;
      const stepUrl = typeof item.url === 'string' ? item.url.trim() : undefined;
      if (stepUrl) {
        assertSafePlaybookUrlTemplate(stepUrl, `steps[${idx + 1}].url`);
      }
      const stepValue = typeof item.value === 'string' ? item.value : undefined;
      if (rawAction === 'fill' && stepValue && stepValue.trim()) {
        const hint = [
          typeof item.intent === 'string' ? item.intent : '',
          typeof loc?.name === 'string' ? loc.name : '',
          typeof loc?.fallback_css === 'string' ? loc.fallback_css : '',
        ].join(' ');
        if (PASSWORD_HINT_RE.test(hint)) {
          throw new Error(
            `YAML 剧本第 ${idx + 1} 步禁止向密码字段直接填写内容，请改用 handover_login 步骤由用户安全登录。`,
          );
        }
      }
      const waitForSelector =
        typeof item.wait_for_selector === 'string' && item.wait_for_selector.trim()
          ? item.wait_for_selector.trim()
          : rawAction === 'wait_for' && typeof item.selector === 'string' && item.selector.trim()
            ? item.selector.trim()
            : undefined;
      const waitForText =
        typeof item.wait_for_text === 'string' && item.wait_for_text.trim()
          ? item.wait_for_text.trim()
          : rawAction === 'wait_for' && typeof item.text === 'string' && item.text.trim()
            ? item.text.trim()
            : undefined;
      const waitMs =
        typeof item.wait_ms === 'number' && Number.isFinite(item.wait_ms) && item.wait_ms > 0
          ? Math.min(30_000, Math.max(50, Math.round(item.wait_ms)))
          : undefined;
      const timeoutMs =
        typeof item.timeout_ms === 'number' && Number.isFinite(item.timeout_ms) && item.timeout_ms > 0
          ? Math.min(180_000, Math.max(500, Math.round(item.timeout_ms)))
          : undefined;
      const target =
        typeof item.target === 'string' && item.target.trim()
          ? item.target.trim()
          : undefined;
      const scrollContainer =
        typeof item.scroll_container === 'string' && item.scroll_container.trim()
          ? item.scroll_container.trim()
          : undefined;
      const deltaX =
        typeof item.delta_x === 'number' && Number.isFinite(item.delta_x)
          ? Math.max(-4_000, Math.min(4_000, Math.round(item.delta_x)))
          : undefined;
      const deltaY =
        typeof item.delta_y === 'number' && Number.isFinite(item.delta_y)
          ? Math.max(-8_000, Math.min(8_000, Math.round(item.delta_y)))
          : undefined;
      const maxFrames =
        typeof item.max_frames === 'number' && Number.isFinite(item.max_frames) && item.max_frames > 0
          ? Math.max(1, Math.min(60, Math.round(item.max_frames)))
          : undefined;
      const maxHeight =
        typeof item.max_height === 'number' && Number.isFinite(item.max_height) && item.max_height > 0
          ? Math.max(400, Math.min(40_000, Math.round(item.max_height)))
          : undefined;
      const stepPx =
        typeof item.step_px === 'number' && Number.isFinite(item.step_px) && item.step_px >= 40
          ? Math.max(40, Math.min(2_400, Math.round(item.step_px)))
          : undefined;
      const endMarkerText =
        typeof item.end_marker_text === 'string' && item.end_marker_text.trim()
          ? item.end_marker_text.trim()
          : undefined;
      const endMarkerSelector =
        typeof item.end_marker_selector === 'string' && item.end_marker_selector.trim()
          ? item.end_marker_selector.trim()
          : undefined;
      const outputKey =
        typeof item.output_key === 'string' && item.output_key.trim()
          ? item.output_key.trim()
          : undefined;
      const format =
        item.format === 'png' || item.format === 'jpeg' ? item.format : undefined;
      const quality =
        typeof item.quality === 'number' && Number.isFinite(item.quality)
          ? Math.max(40, Math.min(100, Math.round(item.quality)))
          : undefined;
      const mediaKind =
        item.media_kind === 'video' || item.media_kind === 'audio' || item.media_kind === 'any'
          ? item.media_kind
          : undefined;
      const prefer =
        item.prefer === 'largest' || item.prefer === 'latest' || item.prefer === 'highest_resolution'
          ? item.prefer
          : undefined;
      const maxBytes =
        typeof item.max_bytes === 'number' && Number.isFinite(item.max_bytes) && item.max_bytes >= 1024
          ? Math.max(1024, Math.min(500 * 1024 * 1024, Math.round(item.max_bytes)))
          : undefined;
      return {
        id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `s${idx + 1}`,
        action: rawAction,
        intent: typeof item.intent === 'string' ? item.intent.trim() : `步骤 ${idx + 1}`,
        ...(stepUrl ? { url: stepUrl } : {}),
        ...(loc
          ? {
              locator: {
                ...(typeof loc.role === 'string' ? { role: loc.role } : {}),
                ...(typeof loc.name === 'string' ? { name: loc.name } : {}),
                ...(typeof loc.text === 'string' ? { text: loc.text } : {}),
                ...(typeof loc.fallback_css === 'string' ? { fallback_css: loc.fallback_css } : {}),
              },
            }
          : {}),
        ...(stepValue !== undefined ? { value: stepValue } : {}),
        ...(typeof item.key === 'string' ? { key: item.key } : {}),
        ...(target ? { target } : {}),
        ...(scrollContainer ? { scroll_container: scrollContainer } : {}),
        ...(deltaX !== undefined ? { delta_x: deltaX } : {}),
        ...(deltaY !== undefined ? { delta_y: deltaY } : {}),
        ...(maxFrames !== undefined ? { max_frames: maxFrames } : {}),
        ...(maxHeight !== undefined ? { max_height: maxHeight } : {}),
        ...(stepPx !== undefined ? { step_px: stepPx } : {}),
        ...(endMarkerText ? { end_marker_text: endMarkerText } : {}),
        ...(endMarkerSelector ? { end_marker_selector: endMarkerSelector } : {}),
        ...(outputKey ? { output_key: outputKey } : {}),
        ...(format ? { format } : {}),
        ...(quality !== undefined ? { quality } : {}),
        ...(waitForSelector ? { wait_for_selector: waitForSelector } : {}),
        ...(waitForText ? { wait_for_text: waitForText } : {}),
        ...(waitMs !== undefined ? { wait_ms: waitMs } : {}),
        ...(timeoutMs !== undefined ? { timeout_ms: timeoutMs } : {}),
        ...(typeof item.extract_key === 'string' ? { extract_key: item.extract_key } : {}),
        ...(item.extract_mode === 'table' || item.extract_mode === 'list' || item.extract_mode === 'text'
          ? { extract_mode: item.extract_mode }
          : {}),
        ...(mediaKind ? { media_kind: mediaKind } : {}),
        ...(prefer ? { prefer } : {}),
        ...(maxBytes !== undefined ? { max_bytes: maxBytes } : {}),
        ...(typeof item.expect_download === 'string' ? { expect_download: item.expect_download } : {}),
        ...(item.on_login_required === 'handover' || item.on_login_required === 'fail'
          ? { on_login_required: item.on_login_required }
          : {}),
      };
    });

  if (steps.length === 0) {
    throw new Error('YAML 剧本至少需要包含一个执行步骤（steps）。');
  }

  const inputs: BrowserPlaybookInputParam[] = Array.isArray(parsed.inputs)
    ? parsed.inputs
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && typeof x.key === 'string'))
        .map((x) => ({
          key: String(x.key).trim(),
          label: typeof x.label === 'string' && x.label.trim() ? x.label.trim() : String(x.key).trim(),
          type: x.type === 'number' || x.type === 'date' ? x.type : 'string',
          ...(typeof x.default === 'string' ? { default: x.default } : {}),
          ...(typeof x.example === 'string' ? { example: x.example } : {}),
        }))
    : [];

  const outputs: BrowserPlaybookOutputSpec[] = Array.isArray(parsed.outputs)
    ? parsed.outputs
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object' && typeof x.key === 'string'))
        .map((x) => ({
          key: String(x.key).trim(),
          kind: x.kind === 'table' || x.kind === 'file' ? x.kind : 'receipt',
          label: typeof x.label === 'string' && x.label.trim() ? x.label.trim() : String(x.key).trim(),
          ...(Array.isArray(x.accept) ? { accept: x.accept.map(String) } : {}),
        }))
    : [{ key: 'result', kind: 'receipt', label: '执行结果摘要' }];

  const nowIso = new Date().toISOString();
  const id =
    typeof parsed.id === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(parsed.id.trim())
      ? parsed.id.trim()
      : fallbackId || `pb_${randomUUID().slice(0, 8)}`;

  const riskLevel =
    parsed.risk_level === 'read' || parsed.risk_level === 'write' || parsed.risk_level === 'external_impact'
      ? parsed.risk_level
      : inferPlaybookRiskLevel(steps);

  return {
    version: 1,
    id,
    name,
    description: typeof parsed.description === 'string' ? parsed.description.trim() : '',
    site_origin: typeof parsed.site_origin === 'string' && parsed.site_origin.trim()
      ? parsed.site_origin.trim()
      : safeOrigin(startUrl),
    start_url: startUrl,
    risk_level: riskLevel,
    inputs,
    outputs,
    steps,
    created_at: typeof parsed.created_at === 'string' ? parsed.created_at : nowIso,
    updated_at: nowIso,
    ...(typeof parsed.last_run_at === 'string' ? { last_run_at: parsed.last_run_at } : {}),
    ...(typeof parsed.run_count === 'number' ? { run_count: parsed.run_count } : {}),
  };
}

export function toPlaybookSummary(playbook: BrowserPlaybook, snapshotCount?: number): BrowserPlaybookSummary {
  return {
    id: playbook.id,
    name: playbook.name,
    description: playbook.description,
    site_origin: playbook.site_origin,
    start_url: playbook.start_url,
    risk_level: playbook.risk_level,
    inputs: playbook.inputs,
    outputs: playbook.outputs,
    step_count: playbook.steps.length,
    ...(typeof snapshotCount === 'number' && snapshotCount > 0 ? { snapshot_count: snapshotCount } : {}),
    updated_at: playbook.updated_at,
    ...(playbook.last_run_at ? { last_run_at: playbook.last_run_at } : {}),
    ...(typeof playbook.run_count === 'number' ? { run_count: playbook.run_count } : {}),
  };
}

export function applyPlaybookLocatorUpdates(
  playbook: BrowserPlaybook,
  updates: ReadonlyArray<{ step_id: string; updated_locator: BrowserPlaybookLocator }>,
): BrowserPlaybook {
  const byStepId = new Map<string, BrowserPlaybookLocator>();
  for (const item of updates) {
    if (!item?.step_id || !item.updated_locator) continue;
    const loc = item.updated_locator;
    if (!loc.role && !loc.name && !loc.text && !loc.fallback_css) continue;
    byStepId.set(item.step_id, {
      ...(loc.role ? { role: loc.role } : {}),
      ...(loc.name ? { name: loc.name } : {}),
      ...(loc.text ? { text: loc.text } : {}),
      ...(loc.fallback_css ? { fallback_css: loc.fallback_css } : {}),
    });
  }
  if (byStepId.size === 0) return playbook;
  return {
    ...playbook,
    steps: playbook.steps.map((step) => {
      const nextLocator = byStepId.get(step.id);
      if (!nextLocator) return step;
      return {
        ...step,
        locator: nextLocator,
      };
    }),
    updated_at: new Date().toISOString(),
  };
}

export class BrowserPlaybookStore {
  private readonly dir: string;

  constructor(scopeRootDir: string) {
    this.dir = join(scopeRootDir, 'playbooks');
  }

  private ensureDir(): void {
    if (!existsSync(this.dir)) {
      mkdirSync(this.dir, { recursive: true });
    }
  }

  private filePathFor(id: string): string {
    const clean = id.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!clean) throw new Error('无效的剧本 ID。');
    return join(this.dir, `${clean}.yaml`);
  }

  private snapshotsFilePathFor(id: string): string {
    const clean = id.replace(/[^a-zA-Z0-9_-]/g, '');
    if (!clean) throw new Error('无效的剧本 ID。');
    return join(this.dir, `${clean}.snapshots.json`);
  }

  getSnapshots(id: string): Record<string, BrowserPlaybookStepSnapshot> {
    try {
      const file = this.snapshotsFilePathFor(id);
      if (!existsSync(file)) return {};
      const raw = readFileSync(file, 'utf8');
      if (Buffer.byteLength(raw, 'utf8') > MAX_PLAYBOOK_SNAPSHOTS_BYTES) return {};
      const parsed = JSON.parse(raw) as Partial<BrowserPlaybookSnapshotsFile> | null;
      if (!parsed || typeof parsed !== 'object' || parsed.version !== 1 || !parsed.snapshots) {
        return {};
      }
      return sanitizePlaybookSnapshots(parsed.snapshots);
    } catch {
      return {};
    }
  }

  saveSnapshots(
    id: string,
    rawSnapshots: Record<string, BrowserPlaybookStepSnapshot>,
    allowedStepIds?: ReadonlySet<string>,
  ): Record<string, BrowserPlaybookStepSnapshot> {
    this.ensureDir();
    const sanitized = sanitizePlaybookSnapshots(rawSnapshots, allowedStepIds);
    const file = this.snapshotsFilePathFor(id);
    const entries = Object.entries(sanitized);
    if (entries.length === 0) {
      if (existsSync(file)) unlinkSync(file);
      return {};
    }
    const kept: Record<string, BrowserPlaybookStepSnapshot> = {};
    let budgetBytes = MAX_PLAYBOOK_SNAPSHOTS_BYTES - 512;
    for (const [stepId, snap] of entries) {
      const entryBytes = Buffer.byteLength(JSON.stringify([stepId, snap]), 'utf8') + 16;
      if (entryBytes <= budgetBytes) {
        kept[stepId] = snap;
        budgetBytes -= entryBytes;
      } else if (snap.redacted_reason === 'password') {
        kept[stepId] = snap;
      }
    }
    const payload: BrowserPlaybookSnapshotsFile = {
      version: 1,
      playbook_id: id,
      updated_at: new Date().toISOString(),
      snapshots: kept,
    };
    writeFileSync(file, JSON.stringify(payload), 'utf8');
    return kept;
  }

  clearSnapshots(id: string): boolean {
    const file = this.snapshotsFilePathFor(id);
    if (!existsSync(file)) return false;
    unlinkSync(file);
    return true;
  }

  list(): BrowserPlaybook[] {
    if (!existsSync(this.dir)) return [];
    const results: BrowserPlaybook[] = [];
    for (const file of readdirSync(this.dir)) {
      if (!file.endsWith('.yaml') && !file.endsWith('.yml')) continue;
      try {
        const raw = readFileSync(join(this.dir, file), 'utf8');
        results.push(parsePlaybookYaml(raw, file.replace(/\.ya?ml$/i, '')));
      } catch {
        // Isolate malformed playbook files so a single corrupted YAML never breaks the list.
      }
    }
    return results.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  }

  listSummaries(): BrowserPlaybookSummary[] {
    return this.list().map((pb) => {
      const snaps = this.getSnapshots(pb.id);
      const count = Object.values(snaps).filter((s) => Boolean(s.data_url || s.redacted_reason)).length;
      return toPlaybookSummary(pb, count);
    });
  }

  get(id: string): {
    playbook: BrowserPlaybook;
    yaml: string;
    snapshots: Record<string, BrowserPlaybookStepSnapshot>;
  } | null {
    const file = this.filePathFor(id);
    if (!existsSync(file)) return null;
    const yaml = readFileSync(file, 'utf8');
    const playbook = parsePlaybookYaml(yaml, id);
    const snapshots = this.getSnapshots(playbook.id);
    return { playbook, yaml, snapshots };
  }

  save(
    playbook: BrowserPlaybook,
    snapshots?: Record<string, BrowserPlaybookStepSnapshot> | null,
  ): { playbook: BrowserPlaybook; yaml: string } {
    this.ensureDir();
    const updated: BrowserPlaybook = {
      ...playbook,
      version: 1,
      updated_at: new Date().toISOString(),
    };
    const yaml = serializePlaybookYaml(updated);
    writeFileSync(this.filePathFor(updated.id), yaml, 'utf8');
    if (snapshots === null) {
      this.clearSnapshots(updated.id);
    } else if (snapshots !== undefined) {
      this.saveSnapshots(updated.id, snapshots, new Set(updated.steps.map((s) => s.id)));
    }
    return { playbook: updated, yaml };
  }

  saveYaml(
    rawYaml: string,
    fallbackId?: string,
    snapshots?: Record<string, BrowserPlaybookStepSnapshot> | null,
  ): { playbook: BrowserPlaybook; yaml: string } {
    const parsed = parsePlaybookYaml(rawYaml, fallbackId);
    return this.save(parsed, snapshots);
  }

  recordRun(id: string): void {
    const existing = this.get(id);
    if (!existing) return;
    this.save({
      ...existing.playbook,
      last_run_at: new Date().toISOString(),
      run_count: (existing.playbook.run_count ?? 0) + 1,
    });
  }

  applyLocatorUpdates(
    id: string,
    updates: ReadonlyArray<{ step_id: string; updated_locator: BrowserPlaybookLocator }>,
  ): { playbook: BrowserPlaybook; yaml: string } | null {
    const existing = this.get(id);
    if (!existing) return null;
    const updated = applyPlaybookLocatorUpdates(existing.playbook, updates);
    return this.save(updated);
  }

  delete(id: string): boolean {
    const file = this.filePathFor(id);
    if (!existsSync(file)) return false;
    unlinkSync(file);
    this.clearSnapshots(id);
    return true;
  }
}

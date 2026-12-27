import { stringify as stringifyYaml } from 'yaml';
import type {
  BrowserPlaybook,
  BrowserPlaybookInputParam,
  BrowserPlaybookLocator,
  BrowserPlaybookOutputSpec,
  BrowserPlaybookRiskLevel,
  BrowserPlaybookStep,
} from './browser-playbook';

export type BrowserExplorationTraceStep = {
  action: 'navigate' | 'click' | 'fill' | 'select' | 'press_key' | 'wait_for' | 'extract' | 'handover_login';
  intent?: string;
  url?: string;
  locator?: BrowserPlaybookLocator;
  value?: string;
  key?: string;
  wait_for_selector?: string;
  wait_for_text?: string;
  wait_ms?: number;
  timeout_ms?: number;
  extract_key?: string;
  extract_mode?: 'table' | 'list' | 'text';
  is_password?: boolean;
};

export type BrowserExplorationPlaybookDraft = {
  playbook: BrowserPlaybook;
  yaml: string;
  step_count: number;
  source_goal: string;
};

const EXTERNAL_IMPACT_CLICK_RE =
  /(提交|确认提交|确认发送|发送|发布|删除|移除|清空|支付|付款|结算|转账|下单|审批通过|驳回|同意|拒绝|\b(?:submit|send|publish|delete|remove|pay|checkout|transfer|approve|reject)\b)/i;
const PASSWORD_HINT_RE = /(?:type\s*=\s*["']?password|密码|口令|\bpassword\b|\bpasswd\b|\bpwd\b)/i;
const DATE_YYYY_MM_RE = /^\d{4}[-/年]\d{1,2}月?$/;
const DATE_YYYY_MM_DD_RE = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/;

function isSafeHttpUrl(rawUrl?: string): rawUrl is string {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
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
    return '网页';
  }
}

function sameLocator(a?: BrowserPlaybookLocator, b?: BrowserPlaybookLocator): boolean {
  if (!a || !b) return false;
  if (a.fallback_css && b.fallback_css && a.fallback_css === b.fallback_css) return true;
  return Boolean(a.role && a.name && a.role === b.role && a.name === b.name);
}

function sanitizeLocator(loc?: BrowserPlaybookLocator): BrowserPlaybookLocator | undefined {
  if (!loc) return undefined;
  const out: BrowserPlaybookLocator = {};
  if (typeof loc.role === 'string' && loc.role.trim()) out.role = loc.role.trim();
  if (typeof loc.name === 'string' && loc.name.trim()) out.name = loc.name.trim().slice(0, 120);
  if (typeof loc.text === 'string' && loc.text.trim()) out.text = loc.text.trim().slice(0, 120);
  if (typeof loc.fallback_css === 'string' && loc.fallback_css.trim()) {
    out.fallback_css = loc.fallback_css.trim().slice(0, 200);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function looksLikePasswordStep(step: BrowserExplorationTraceStep): boolean {
  if (step.is_password) return true;
  const hint = `${step.locator?.name || ''} ${step.locator?.text || ''} ${step.locator?.fallback_css || ''} ${step.intent || ''}`;
  return PASSWORD_HINT_RE.test(hint);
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

function inferRiskLevel(steps: readonly BrowserPlaybookStep[]): BrowserPlaybookRiskLevel {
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

function buildSmartPlaybookName(
  goal: string,
  pageTitle: string | undefined,
  startUrl: string,
  steps: readonly BrowserPlaybookStep[],
  hasTable: boolean,
): string {
  const titleHint = (pageTitle ?? '')
    .trim()
    .replace(/\s*[-–—|].*$/, '')
    .replace(/https?:\/\/\S+/g, '')
    .trim()
    .slice(0, 18);
  const host = displayHost(startUrl);

  // Prefer crisp human action target from the distilled steps (e.g. clicked menu/button name)
  const meaningfulClickName = [...steps]
    .reverse()
    .find((s) => s.action === 'click' && s.locator?.name?.trim())
    ?.locator?.name?.trim()
    .slice(0, 16);

  if (meaningfulClickName && titleHint && !titleHint.includes(meaningfulClickName)) {
    const combined = `${titleHint} · ${meaningfulClickName}`;
    return combined.length <= 28 ? combined : `${meaningfulClickName} · ${hasTable ? '采集数据' : '自动化流程'}`;
  }
  if (meaningfulClickName) {
    return `${meaningfulClickName} · ${hasTable ? '采集数据' : '自动化流程'}`;
  }

  // Strip coordinator boilerplate framing like "在已打开的「...」(http://...) 页面中..."
  const cleanGoal = goal
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[（(]\s*[)）]/g, '')
    .replace(/^请(?:帮我|直接|先)?/, '')
    .replace(/^在(?:已打开的|当前)?[^，,。\n]{0,36}(?:页面中?|网页中?)[，,\s]*/, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/[。！!？?].*$/, '')
    .trim();

  if (cleanGoal.length >= 4 && cleanGoal.length <= 24) {
    return cleanGoal;
  }
  if (cleanGoal.length > 24) {
    return `${cleanGoal.slice(0, 22).trim()}…`;
  }
  const base = titleHint || host;
  return hasTable ? `${base} · 采集数据` : `${base} · 自动化流程`;
}

function serializeDraftYaml(playbook: BrowserPlaybook): string {
  const doc: Record<string, unknown> = {
    version: 1,
    name: playbook.name,
    description: playbook.description,
    site_origin: playbook.site_origin,
    start_url: playbook.start_url,
    risk_level: playbook.risk_level,
    ...(playbook.inputs.length > 0 ? { inputs: playbook.inputs } : {}),
    ...(playbook.outputs.length > 0 ? { outputs: playbook.outputs } : {}),
    steps: playbook.steps,
  };
  return stringifyYaml(doc, { lineWidth: 100 });
}

/**
 * Distills an AI autonomous exploration trace from `browser_task` into a sanitized,
 * parameterized, 0-Token replayable YAML Playbook draft.
 *
 * Returns `null` if the trace lacks meaningful replayable browser actions or a safe HTTP(S) origin.
 */
export function distillExplorationToPlaybook(input: {
  goal: string;
  startUrl?: string;
  pageTitle?: string;
  steps: readonly BrowserExplorationTraceStep[];
  idFactory?: () => string;
}): BrowserExplorationPlaybookDraft | null {
  const firstNavUrl = input.steps.find((s) => s.action === 'navigate' && isSafeHttpUrl(s.url))?.url;
  const resolvedStartUrl = isSafeHttpUrl(input.startUrl) ? input.startUrl.trim() : firstNavUrl?.trim() ?? '';
  if (!isSafeHttpUrl(resolvedStartUrl)) {
    return null;
  }

  const normalizedSteps: BrowserPlaybookStep[] = [];
  for (const raw of input.steps) {
    if (raw.action === 'navigate') {
      if (!isSafeHttpUrl(raw.url)) continue;
      const prev = normalizedSteps[normalizedSteps.length - 1];
      if (prev?.action === 'navigate' && prev.url === raw.url.trim()) continue;
      normalizedSteps.push({
        id: 'tmp',
        action: 'navigate',
        url: raw.url.trim(),
        intent: raw.intent?.trim() || `打开 ${displayHost(raw.url.trim())}`,
        on_login_required: 'handover',
      });
      continue;
    }

    if (raw.action === 'handover_login') {
      const prev = normalizedSteps[normalizedSteps.length - 1];
      if (prev?.action === 'handover_login') continue;
      normalizedSteps.push({
        id: 'tmp',
        action: 'handover_login',
        intent: raw.intent?.trim() || '等待你完成网页登录或验证',
        on_login_required: 'handover',
      });
      continue;
    }

    if (raw.action === 'fill' && looksLikePasswordStep(raw)) {
      const prev = normalizedSteps[normalizedSteps.length - 1];
      if (prev?.action !== 'handover_login') {
        normalizedSteps.push({
          id: 'tmp',
          action: 'handover_login',
          intent: '等待你完成登录（不保存密码）',
          on_login_required: 'handover',
        });
      }
      continue;
    }

    if (raw.action === 'click') {
      const locator = sanitizeLocator(raw.locator);
      if (!locator) continue;
      // If the subagent re-clicked the exact same menu/button after already extracting data on this page,
      // skip the redundant retry click so the distilled 0-Token playbook stays crisp.
      const alreadyClickedSameAndExtracted = (() => {
        const lastClickIdx = normalizedSteps.map((s) => s.action).lastIndexOf('click');
        if (lastClickIdx < 0) return false;
        const lastClick = normalizedSteps[lastClickIdx]!;
        if (!sameLocator(lastClick.locator, locator)) return false;
        const tail = normalizedSteps.slice(lastClickIdx + 1);
        return tail.some((s) => s.action === 'extract') && !tail.some((s) => s.action === 'navigate');
      })();
      if (alreadyClickedSameAndExtracted) continue;
      normalizedSteps.push({
        id: 'tmp',
        action: 'click',
        locator,
        intent: raw.intent?.trim() || (locator.name ? `点击「${locator.name}」` : '点击页面元素'),
      });
      continue;
    }

    if (raw.action === 'fill' || raw.action === 'select') {
      const locator = sanitizeLocator(raw.locator);
      if (!locator) continue;
      const prev = normalizedSteps[normalizedSteps.length - 1];
      const nextStep: BrowserPlaybookStep = {
        id: 'tmp',
        action: raw.action,
        locator,
        value: typeof raw.value === 'string' ? raw.value : '',
        intent:
          raw.intent?.trim() ||
          (raw.action === 'select'
            ? locator.name
              ? `选择「${locator.name}」`
              : '选择下拉选项'
            : locator.name
              ? `填写「${locator.name}」`
              : '填写表单内容'),
      };
      if (prev && prev.action === raw.action && sameLocator(prev.locator, locator)) {
        normalizedSteps[normalizedSteps.length - 1] = { ...prev, value: nextStep.value, intent: nextStep.intent };
        continue;
      }
      if (raw.action === 'fill' && prev?.action === 'click' && sameLocator(prev.locator, locator)) {
        normalizedSteps[normalizedSteps.length - 1] = nextStep;
        continue;
      }
      normalizedSteps.push(nextStep);
      continue;
    }

    if (raw.action === 'press_key') {
      const key = typeof raw.key === 'string' ? raw.key.trim() : '';
      if (!key) continue;
      normalizedSteps.push({
        id: 'tmp',
        action: 'press_key',
        key,
        intent: raw.intent?.trim() || `按下 ${key} 键`,
      });
      continue;
    }

    if (raw.action === 'wait_for') {
      const waitSel = typeof raw.wait_for_selector === 'string' ? raw.wait_for_selector.trim() : '';
      const waitText = typeof raw.wait_for_text === 'string' ? raw.wait_for_text.trim() : '';
      const waitMs = typeof raw.wait_ms === 'number' && raw.wait_ms > 0 ? Math.min(15_000, Math.round(raw.wait_ms)) : undefined;
      if (!waitSel && !waitText && !waitMs) continue;
      const prev = normalizedSteps[normalizedSteps.length - 1];
      if (
        prev?.action === 'wait_for' &&
        (prev.wait_for_selector || '') === waitSel &&
        (prev.wait_for_text || '') === waitText
      ) {
        continue;
      }
      normalizedSteps.push({
        id: 'tmp',
        action: 'wait_for',
        ...(waitSel ? { wait_for_selector: waitSel } : {}),
        ...(waitText ? { wait_for_text: waitText } : {}),
        ...(waitMs ? { wait_ms: waitMs } : {}),
        ...(typeof raw.timeout_ms === 'number' && raw.timeout_ms > 0
          ? { timeout_ms: Math.min(20_000, Math.round(raw.timeout_ms)) }
          : { timeout_ms: 8_000 }),
        intent:
          raw.intent?.trim() ||
          (waitText ? `等待页面出现「${waitText.slice(0, 20)}」` : waitSel ? '等待目标区域加载完成' : '等待页面渲染稳定'),
      });
      continue;
    }

    if (raw.action === 'extract') {
      const mode = raw.extract_mode === 'table' || raw.extract_mode === 'list' ? raw.extract_mode : 'text';
      const locator = sanitizeLocator(raw.locator);
      // Look past trailing wait_for steps to find if we already extracted on this exact page state
      let lastNonWaitIdx = normalizedSteps.length - 1;
      while (lastNonWaitIdx >= 0 && normalizedSteps[lastNonWaitIdx]?.action === 'wait_for') {
        lastNonWaitIdx -= 1;
      }
      const prevNonWait = lastNonWaitIdx >= 0 ? normalizedSteps[lastNonWaitIdx] : undefined;
      if (prevNonWait?.action === 'extract') {
        const modeRank = (m?: string) => (m === 'table' ? 3 : m === 'list' ? 2 : 1);
        // Drop redundant trailing wait_for steps inserted between repeated reads on the same page
        normalizedSteps.splice(lastNonWaitIdx + 1);
        if (
          modeRank(mode) > modeRank(prevNonWait.extract_mode) ||
          (modeRank(mode) === modeRank(prevNonWait.extract_mode) && locator && !prevNonWait.locator)
        ) {
          normalizedSteps[lastNonWaitIdx] = {
            ...prevNonWait,
            ...(locator ? { locator } : {}),
            extract_mode: mode,
            extract_key: raw.extract_key?.trim() || (mode === 'table' ? 'extracted_table' : 'page_content'),
            intent: raw.intent?.trim() || (mode === 'table' ? '提取页面结构化表格数据' : '提取页面正文数据'),
          };
        }
        continue;
      }
      const prev = normalizedSteps[normalizedSteps.length - 1];
      // If we just navigated or clicked a menu/button without an explicit wait_for, inject a SPA settle step
      if (prev && (prev.action === 'click' || prev.action === 'navigate' || prev.action === 'select')) {
        normalizedSteps.push({
          id: 'tmp',
          action: 'wait_for',
          ...(mode === 'table' ? { wait_for_selector: locator?.fallback_css || 'table', timeout_ms: 8_000 } : { wait_ms: 800 }),
          intent: mode === 'table' ? '等待页面数据表格加载完成' : '等待页面内容渲染完成',
        });
      }
      normalizedSteps.push({
        id: 'tmp',
        action: 'extract',
        ...(locator ? { locator } : {}),
        extract_mode: mode,
        extract_key: raw.extract_key?.trim() || (mode === 'table' ? 'extracted_table' : 'page_content'),
        intent: raw.intent?.trim() || (mode === 'table' ? '提取页面结构化表格数据' : '提取页面正文数据'),
      });
    }
  }

  // Must include at least one substantive interaction or extraction beyond mere page opening.
  const hasMeaningfulAction = normalizedSteps.some(
    (s) => s.action === 'click' || s.action === 'fill' || s.action === 'select' || s.action === 'extract',
  );
  if (!hasMeaningfulAction) {
    return null;
  }

  if (normalizedSteps[0]?.action !== 'navigate') {
    normalizedSteps.unshift({
      id: 'tmp',
      action: 'navigate',
      url: resolvedStartUrl,
      intent: `打开 ${input.pageTitle?.trim() || displayHost(resolvedStartUrl)}`,
      on_login_required: 'handover',
    });
  }

  // Cap overly long exploration traces gracefully
  const cappedSteps = normalizedSteps.slice(0, 40);

  const inputs: BrowserPlaybookInputParam[] = [];
  const outputs: BrowserPlaybookOutputSpec[] = [];
  const usedParamKeys = new Set<string>();
  const usedOutputKeys = new Set<string>();

  const finalSteps: BrowserPlaybookStep[] = cappedSteps.map((step, idx) => {
    const normalized: BrowserPlaybookStep = { ...step, id: `s${idx + 1}` };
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
      let outKey = normalized.extract_key || (normalized.extract_mode === 'table' ? 'extracted_table' : 'page_content');
      let seq = 2;
      while (usedOutputKeys.has(outKey)) {
        outKey = `${outKey}_${seq}`;
        seq += 1;
      }
      usedOutputKeys.add(outKey);
      normalized.extract_key = outKey;
      outputs.push({
        key: outKey,
        kind: normalized.extract_mode === 'table' ? 'table' : 'receipt',
        label: normalized.extract_mode === 'table' ? '抓取的网页表格' : '抓取的网页信息',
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
  const host = displayHost(resolvedStartUrl);
  const hasTable = outputs.some((o) => o.kind === 'table');
  const id = input.idFactory ? input.idFactory() : `pb_exp_${Math.random().toString(36).slice(2, 10)}`;

  const playbook: BrowserPlaybook = {
    version: 1,
    id,
    name: buildSmartPlaybookName(input.goal, input.pageTitle, resolvedStartUrl, finalSteps, hasTable),
    description: `由小黑自主探索提炼：在 ${host} 上自动完成 ${finalSteps.length} 步操作（0 Token 复用）`,
    site_origin: safeOrigin(resolvedStartUrl),
    start_url: resolvedStartUrl,
    risk_level: inferRiskLevel(finalSteps),
    inputs,
    outputs,
    steps: finalSteps,
    created_at: nowIso,
    updated_at: nowIso,
    run_count: 0,
  };

  return {
    playbook,
    yaml: serializeDraftYaml(playbook),
    step_count: finalSteps.length,
    source_goal: input.goal.trim().slice(0, 200),
  };
}

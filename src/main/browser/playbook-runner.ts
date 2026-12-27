import type {
  BrowserPlaybook,
  BrowserPlaybookLocator,
  BrowserPlaybookRunDownload,
  BrowserPlaybookRunResult,
  BrowserPlaybookStep,
} from '../../shared/browser-playbook';
import type { BrowserPageSnapshotResult, BrowserSnapshotElement } from '../../shared/browser-work';
import { assertSafeResolvedPlaybookUrl } from './playbook-store';

export type PlaybookExecutionDriver = {
  invokeBrowserTool(method: string, args: Record<string, unknown>): Promise<unknown>;
  extractStructuredData(input: {
    tabId?: string;
    selector?: string;
    mode: 'auto' | 'table' | 'list' | 'text';
  }): Promise<unknown>;
  listCompletedDownloadsSince(sinceMs: number): BrowserPlaybookRunDownload[];
  onProgress?: (info: { stepIndex: number; totalSteps: number; stepLabel: string }) => void;
  healStep?: (input: {
    tabId?: string;
    playbook: BrowserPlaybook;
    step: BrowserPlaybookStep;
    resolvedValue?: string;
    failureReason: string;
  }) => Promise<{ healed: boolean; note?: string; tabId?: string; updatedLocator?: BrowserPlaybookLocator }>;
};

export function interpolateTemplate(
  template: string | undefined,
  params: Record<string, string>,
): string {
  if (!template) return '';
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key: string) => {
    const val = params[key];
    return val !== undefined ? val : '';
  });
}

export function resolvePlaybookParams(
  playbook: BrowserPlaybook,
  rawParams?: Record<string, unknown>,
): Record<string, string> {
  const resolved: Record<string, string> = {};
  for (const spec of playbook.inputs) {
    const candidate = rawParams?.[spec.key];
    if (candidate !== undefined && candidate !== null && String(candidate).trim() !== '') {
      resolved[spec.key] = String(candidate);
    } else if (spec.default !== undefined) {
      resolved[spec.key] = spec.default;
    } else {
      resolved[spec.key] = '';
    }
  }
  if (rawParams) {
    for (const [key, value] of Object.entries(rawParams)) {
      if (!(key in resolved) && value !== undefined && value !== null) {
        resolved[key] = String(value);
      }
    }
  }
  return resolved;
}

/**
 * Matches a semantic locator against a live Accessibility Tree snapshot,
 * preferring exact (role + name), then exact name/text, then substring match.
 */
export function matchSnapshotElement(
  elements: readonly BrowserSnapshotElement[],
  locator: BrowserPlaybookLocator,
): BrowserSnapshotElement | null {
  const wantRole = locator.role?.trim().toLowerCase() || '';
  const wantName = (locator.name || locator.text || '').trim().toLowerCase();

  if (wantRole && wantName) {
    const exactBoth = elements.find(
      (el) =>
        el.role.toLowerCase() === wantRole &&
        el.name.trim().toLowerCase() === wantName,
    );
    if (exactBoth) return exactBoth;
  }

  if (wantName) {
    const exactName = elements.find((el) => el.name.trim().toLowerCase() === wantName);
    if (exactName) return exactName;
  }

  if (wantRole && wantName) {
    const partialBoth = elements.find(
      (el) =>
        el.role.toLowerCase() === wantRole &&
        el.name.trim().toLowerCase().includes(wantName),
    );
    if (partialBoth) return partialBoth;
  }

  if (wantName) {
    const partialName = elements.find((el) => el.name.trim().toLowerCase().includes(wantName));
    if (partialName) return partialName;
  }

  return null;
}

async function waitForNewDownloads(
  driver: PlaybookExecutionDriver,
  sinceMs: number,
  timeoutMs = 12_000,
): Promise<BrowserPlaybookRunDownload[]> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const items = driver.listCompletedDownloadsSince(sinceMs);
    if (items.length > 0) return items;
    await new Promise((r) => setTimeout(r, 350));
  }
  return driver.listCompletedDownloadsSince(sinceMs);
}

function hasMeaningfulExtractedData(
  data: unknown,
  mode: 'auto' | 'table' | 'list' | 'text',
): boolean {
  if (!data || typeof data !== 'object') return false;
  const rec = data as Record<string, unknown>;
  if (mode === 'table') {
    return Array.isArray(rec.rows) && rec.rows.length > 0;
  }
  if (mode === 'list') {
    return Array.isArray(rec.items) && rec.items.length > 0;
  }
  if (mode === 'auto') {
    if (Array.isArray(rec.tables) && rec.tables.length > 0) return true;
    if (Array.isArray(rec.rows) && rec.rows.length > 0) return true;
    return typeof rec.text === 'string' && rec.text.trim().length > 40;
  }
  return typeof rec.text === 'string' && rec.text.trim().length > 0;
}

async function waitForSemanticLocator(
  driver: PlaybookExecutionDriver,
  locator: BrowserPlaybookLocator,
  tabId: string | undefined,
  timeoutMs: number,
): Promise<{ matchedRef?: string; tabId?: string }> {
  const deadline = Date.now() + Math.max(0, timeoutMs);
  let resolvedTabId = tabId;
  for (let attempt = 0; ; attempt += 1) {
    const snap = (await driver.invokeBrowserTool('snapshot', {
      ...(resolvedTabId ? { tab_id: resolvedTabId } : {}),
      max_elements: 160,
    })) as BrowserPageSnapshotResult;
    if (snap?.tab_id) resolvedTabId = snap.tab_id;
    const match = matchSnapshotElement(snap?.elements ?? [], locator);
    if (match) {
      return { matchedRef: match.ref, tabId: resolvedTabId };
    }
    if (Date.now() >= deadline) {
      return { tabId: resolvedTabId };
    }
    await new Promise((r) => setTimeout(r, attempt === 0 ? 350 : 450));
  }
}

/**
 * Hybrid Playbook Runner:
 * Runs saved YAML playbooks along the 0-token deterministic CDP fast lane first,
 * seamlessly invoking AI semantic self-healing (`driver.healStep`) ONLY when a step
 * cannot be located or fails due to page redesign / unexpected dialogs.
 */
export async function runBrowserPlaybook(
  playbook: BrowserPlaybook,
  rawParams: Record<string, unknown> | undefined,
  driver: PlaybookExecutionDriver,
  options?: { tabId?: string; silentBackground?: boolean },
): Promise<BrowserPlaybookRunResult> {
  const params = resolvePlaybookParams(playbook, rawParams);
  const outputs: Record<string, unknown> = {};
  const downloads: BrowserPlaybookRunDownload[] = [];
  const healedSteps: Array<{
    step_id: string;
    intent: string;
    reason: string;
    updated_locator?: BrowserPlaybookLocator;
  }> = [];

  let activeTabId = options?.tabId;
  let finalUrl = playbook.start_url;
  let finalTitle = playbook.name;
  let stepsExecuted = 0;

  for (let i = 0; i < playbook.steps.length; i += 1) {
    const step = playbook.steps[i]!;
    const resolvedValue = interpolateTemplate(step.value, params);
    const resolvedUrl = interpolateTemplate(step.url, params);
    const stepLabel = step.intent || `执行第 ${i + 1}/${playbook.steps.length} 步`;
    driver.onProgress?.({
      stepIndex: i + 1,
      totalSteps: playbook.steps.length,
      stepLabel: `代劳剧本 (${i + 1}/${playbook.steps.length}) · ${stepLabel}`,
    });

    const stepStartMs = Date.now();
    try {
      if (step.action === 'navigate') {
        const targetUrl = resolvedUrl || playbook.start_url;
        assertSafeResolvedPlaybookUrl(targetUrl);
        const waitForText = interpolateTemplate(step.wait_for_text, params).trim();
        const waitForSelector = interpolateTemplate(step.wait_for_selector, params).trim();
        const navRes = (await driver.invokeBrowserTool('navigate', {
          action: 'goto',
          url: targetUrl,
          ...(activeTabId ? { tab_id: activeTabId } : {}),
          ...(waitForText ? { wait_for_text: waitForText } : {}),
          ...(waitForSelector ? { wait_for_selector: waitForSelector } : {}),
          ...(step.timeout_ms ? { timeout_ms: step.timeout_ms } : {}),
        })) as { tab_id?: string; url?: string; title?: string };
        if (navRes?.tab_id) activeTabId = navRes.tab_id;
        if (navRes?.url) finalUrl = navRes.url;
        if (navRes?.title) finalTitle = navRes.title;

        if (step.on_login_required === 'handover' || step.on_login_required === 'fail') {
          const snap = (await driver.invokeBrowserTool('snapshot', {
            ...(activeTabId ? { tab_id: activeTabId } : {}),
            max_elements: 60,
          })) as BrowserPageSnapshotResult;
          if (snap?.is_login_page) {
            if (options?.silentBackground || step.on_login_required === 'fail') {
              throw new Error(
                `LOGIN_REQUIRED: 运行「${playbook.name}」需要先完成网页登录，请打开「代劳」完成后再试。`,
              );
            }
            await driver.invokeBrowserTool('handover', {
              ...(activeTabId ? { tab_id: activeTabId } : {}),
              reason: 'login',
              message: `运行「${playbook.name}」需要先完成网页登录，登录后将自动继续。`,
              wait_for_url_change: true,
            });
          }
        }
      } else if (step.action === 'wait_for') {
        const waitForText = interpolateTemplate(
          step.wait_for_text || step.locator?.text || (step.locator?.role ? '' : step.value),
          params,
        ).trim();
        const waitForSelector = interpolateTemplate(
          step.wait_for_selector || step.locator?.fallback_css,
          params,
        ).trim();
        const timeoutMs = step.timeout_ms ?? 10_000;

        if (waitForText || waitForSelector) {
          const waitRes = (await driver.invokeBrowserTool('navigate', {
            action: 'wait',
            ...(activeTabId ? { tab_id: activeTabId } : {}),
            ...(waitForText ? { wait_for_text: waitForText } : {}),
            ...(waitForSelector ? { wait_for_selector: waitForSelector } : {}),
            timeout_ms: timeoutMs,
            required: true,
          })) as { tab_id?: string; url?: string; title?: string };
          if (waitRes?.tab_id) activeTabId = waitRes.tab_id;
          if (waitRes?.url) finalUrl = waitRes.url;
          if (waitRes?.title) finalTitle = waitRes.title;
        } else if (step.locator && (step.locator.role || step.locator.name || step.locator.text)) {
          const found = await waitForSemanticLocator(driver, step.locator, activeTabId, timeoutMs);
          if (found.tabId) activeTabId = found.tabId;
          if (!found.matchedRef) {
            throw new Error(
              `等待页面元素超时（${step.locator.name || step.locator.text || step.locator.role}）。`,
            );
          }
        } else if (step.wait_ms && step.wait_ms > 0) {
          await new Promise((r) => setTimeout(r, Math.min(30_000, step.wait_ms!)));
        } else {
          // Default SPA settle pause when no explicit selector/text is specified
          await new Promise((r) => setTimeout(r, 1_200));
        }
      } else if (step.action === 'handover_login') {
        const snap = (await driver.invokeBrowserTool('snapshot', {
          ...(activeTabId ? { tab_id: activeTabId } : {}),
          max_elements: 60,
        })) as BrowserPageSnapshotResult;
        if (snap?.is_login_page) {
          if (options?.silentBackground) {
            throw new Error(
              `LOGIN_REQUIRED: 运行「${playbook.name}」需要先完成网页登录，请打开「代劳」完成后再试。`,
            );
          }
          await driver.invokeBrowserTool('handover', {
            ...(activeTabId ? { tab_id: activeTabId } : {}),
            reason: 'login',
            message: step.intent || `请完成登录，完成后将继续运行「${playbook.name}」。`,
            wait_for_url_change: true,
          });
        }
      } else if (step.action === 'extract') {
        const extractMode = step.extract_mode || 'table';
        const extractDeadline = Date.now() + (step.timeout_ms ?? 3_500);
        let extracted: unknown = null;
        for (let attempt = 0; ; attempt += 1) {
          extracted = await driver.extractStructuredData({
            ...(activeTabId ? { tabId: activeTabId } : {}),
            ...(step.locator?.fallback_css ? { selector: step.locator.fallback_css } : {}),
            mode: extractMode,
          });
          if (hasMeaningfulExtractedData(extracted, extractMode) || Date.now() >= extractDeadline) {
            break;
          }
          await new Promise((r) => setTimeout(r, attempt === 0 ? 300 : 380));
        }
        outputs[step.extract_key || 'extracted_data'] = extracted;
      } else if (step.action === 'wait_download') {
        const found = await waitForNewDownloads(driver, stepStartMs - 1_500);
        if (found.length > 0) {
          downloads.push(...found);
          outputs[step.expect_download || 'downloaded_file'] =
            found.length === 1 ? found[0] : found;
        }
      } else if (
        step.action === 'click' ||
        step.action === 'fill' ||
        step.action === 'select' ||
        step.action === 'press_key'
      ) {
        let matchedRef: string | undefined;
        if (step.locator && (step.locator.role || step.locator.name || step.locator.text)) {
          // B-4: Retry semantic matching briefly for SPA async-rendered menus/buttons
          const retryBudgetMs = step.timeout_ms ?? (step.locator.fallback_css ? 1_200 : 2_800);
          const found = await waitForSemanticLocator(driver, step.locator, activeTabId, retryBudgetMs);
          if (found.tabId) activeTabId = found.tabId;
          matchedRef = found.matchedRef;
        }

        if (
          step.action !== 'press_key' &&
          !matchedRef &&
          !step.locator?.fallback_css
        ) {
          const targetDesc = step.locator?.name || step.locator?.text || step.locator?.role || step.intent;
          throw new Error(`未在页面中找到目标元素「${targetDesc}」（等待 SPA 渲染后仍未出现）。`);
        }

        const actArgs: Record<string, unknown> = {
          ...(activeTabId ? { tab_id: activeTabId } : {}),
          action: step.action,
          ...(matchedRef ? { ref: matchedRef } : {}),
          ...(!matchedRef && step.locator?.fallback_css ? { selector: step.locator.fallback_css } : {}),
          ...(step.action === 'fill' ? { text: resolvedValue, clear_first: true } : {}),
          ...(step.action === 'select' ? { value: resolvedValue } : {}),
          ...(step.action === 'press_key' ? { key: step.key || 'Enter' } : {}),
        };
        const actRes = (await driver.invokeBrowserTool('act', actArgs)) as {
          tab_id?: string;
          opened_tab_id?: string;
          url?: string;
          title?: string;
        };
        if (actRes?.opened_tab_id) activeTabId = actRes.opened_tab_id;
        else if (actRes?.tab_id) activeTabId = actRes.tab_id;
        if (actRes?.url) finalUrl = actRes.url;
        if (actRes?.title) finalTitle = actRes.title;

        if (step.expect_download) {
          const found = await waitForNewDownloads(driver, stepStartMs - 500);
          if (found.length > 0) {
            downloads.push(...found);
            outputs[step.expect_download] = found.length === 1 ? found[0] : found;
          }
        }
      }

      stepsExecuted += 1;
    } catch (err) {
      const failureReason = err instanceof Error ? err.message : String(err);
      if (driver.healStep) {
        const healed = await driver.healStep({
          ...(activeTabId ? { tabId: activeTabId } : {}),
          playbook,
          step,
          resolvedValue,
          failureReason,
        });
        if (healed.healed) {
          if (healed.tabId) activeTabId = healed.tabId;
          healedSteps.push({
            step_id: step.id,
            intent: step.intent,
            reason: failureReason,
            ...(healed.updatedLocator ? { updated_locator: healed.updatedLocator } : {}),
          });
          stepsExecuted += 1;
          continue;
        }
      }
      return {
        ok: false,
        playbook_id: playbook.id,
        playbook_name: playbook.name,
        run_mode: healedSteps.length > 0 ? 'healed' : 'deterministic',
        steps_total: playbook.steps.length,
        steps_executed: stepsExecuted,
        healed_steps: healedSteps,
        failed_step: {
          step_id: step.id,
          action: step.action,
          intent: step.intent,
          ...(step.locator ? { locator: step.locator } : {}),
        },
        outputs,
        downloads,
        final_url: finalUrl,
        final_title: finalTitle,
        error: `第 ${i + 1} 步「${stepLabel}」执行失败：${failureReason}`,
      };
    }
  }

  if (Object.keys(outputs).length === 0) {
    // Zero-token automatic final-page extraction: capture primary tables & readable text
    // so users never have to manually mark an "extract region" during Teach-by-Demonstration.
    let autoExtracted: Record<string, unknown> | null = null;
    try {
      const raw = await driver.extractStructuredData({
        ...(activeTabId ? { tabId: activeTabId } : {}),
        mode: 'auto',
      });
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        autoExtracted = raw as Record<string, unknown>;
      }
    } catch {
      autoExtracted = null;
    }

    if (autoExtracted?.primary_table) {
      outputs.page_table = autoExtracted.primary_table;
      if (Array.isArray(autoExtracted.tables) && autoExtracted.tables.length > 1) {
        outputs.page_tables = autoExtracted.tables;
      }
    }

    outputs.result = {
      status: 'completed',
      url: finalUrl,
      title: finalTitle,
      steps_executed: stepsExecuted,
      ...(typeof autoExtracted?.text === 'string' && autoExtracted.text.trim()
        ? { text: autoExtracted.text }
        : {}),
    };
  }

  return {
    ok: true,
    playbook_id: playbook.id,
    playbook_name: playbook.name,
    run_mode: healedSteps.length > 0 ? 'healed' : 'deterministic',
    steps_total: playbook.steps.length,
    steps_executed: stepsExecuted,
    healed_steps: healedSteps,
    outputs,
    downloads,
    final_url: finalUrl,
    final_title: finalTitle,
  };
}

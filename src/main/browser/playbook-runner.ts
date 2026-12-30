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
  listCompletedDownloadsSince(
    sinceMs: number,
    filter?: { tabId?: string },
  ): BrowserPlaybookRunDownload[];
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
  options?: { tabId?: string; timeoutMs?: number },
): Promise<BrowserPlaybookRunDownload[]> {
  const timeoutMs = Math.max(1_000, Math.min(120_000, Math.round(options?.timeoutMs ?? 12_000)));
  const deadline = Date.now() + timeoutMs;
  const filter = options?.tabId ? { tabId: options.tabId } : undefined;
  while (Date.now() < deadline) {
    const items = driver.listCompletedDownloadsSince(sinceMs, filter);
    if (items.length > 0) return items;
    await new Promise((r) => setTimeout(r, 300));
  }
  return driver.listCompletedDownloadsSince(sinceMs, filter);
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
  options?: {
    tabId?: string;
    silentBackground?: boolean;
    onLoginRequired?: 'handover' | 'fail';
  },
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

  const shouldFailOnLogin = (stepPolicy?: 'handover' | 'fail'): boolean => {
    if (stepPolicy === 'fail') return true;
    if (options?.onLoginRequired === 'fail') return true;
    if (options?.onLoginRequired === 'handover') return false;
    return Boolean(options?.silentBackground);
  };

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
            if (shouldFailOnLogin(step.on_login_required)) {
              throw new Error(
                `LOGIN_REQUIRED: 运行「${playbook.name}」需要先完成网页登录，请打开「代劳」完成后再试。`,
              );
            }
            const handoverRes = (await driver.invokeBrowserTool('handover', {
              ...(activeTabId ? { tab_id: activeTabId } : {}),
              reason: 'login',
              message: `运行「${playbook.name}」需要先完成网页登录，登录后将自动继续。`,
              wait_for_url_change: true,
            })) as { resumed?: boolean; reason?: string };
            if (handoverRes && handoverRes.resumed === false) {
              throw new Error(
                `HANDOVER_ABORTED: 等待人工登录接管未完成（${handoverRes.reason || 'cancelled'}）。`,
              );
            }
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
          if (shouldFailOnLogin(step.on_login_required)) {
            throw new Error(
              `LOGIN_REQUIRED: 运行「${playbook.name}」需要先完成网页登录，请打开「代劳」完成后再试。`,
            );
          }
          const handoverRes = (await driver.invokeBrowserTool('handover', {
            ...(activeTabId ? { tab_id: activeTabId } : {}),
            reason: 'login',
            message: step.intent || `请完成登录，完成后将继续运行「${playbook.name}」。`,
            wait_for_url_change: true,
          })) as { resumed?: boolean; reason?: string };
          if (handoverRes && handoverRes.resumed === false) {
            throw new Error(
              `HANDOVER_ABORTED: 等待人工登录接管未完成（${handoverRes.reason || 'cancelled'}）。`,
            );
          }
        }
      } else if (step.action === 'scroll') {
        const scrollSelector = interpolateTemplate(
          step.scroll_container || step.target || step.locator?.fallback_css,
          params,
        ).trim();
        const actRes = (await driver.invokeBrowserTool('act', {
          ...(activeTabId ? { tab_id: activeTabId } : {}),
          action: 'scroll',
          ...(scrollSelector ? { selector: scrollSelector } : {}),
          delta_x: step.delta_x ?? 0,
          delta_y: step.delta_y ?? 480,
        })) as { tab_id?: string; url?: string; title?: string };
        if (actRes?.tab_id) activeTabId = actRes.tab_id;
        if (actRes?.url) finalUrl = actRes.url;
        if (actRes?.title) finalTitle = actRes.title;
        if (step.wait_ms && step.wait_ms > 0) {
          await new Promise((r) => setTimeout(r, Math.min(10_000, step.wait_ms!)));
        }
      } else if (step.action === 'capture_long_screenshot') {
        const resolvedTarget = interpolateTemplate(step.target || step.locator?.fallback_css, params).trim();
        const resolvedContainer = interpolateTemplate(step.scroll_container, params).trim();
        const resolvedEndText = interpolateTemplate(step.end_marker_text, params).trim();
        const resolvedEndSel = interpolateTemplate(step.end_marker_selector, params).trim();
        const shotRes = (await driver.invokeBrowserTool('capture_long_screenshot', {
          ...(activeTabId ? { tab_id: activeTabId } : {}),
          ...(resolvedTarget ? { target: resolvedTarget } : {}),
          ...(resolvedContainer ? { scroll_container: resolvedContainer } : {}),
          ...(step.max_frames !== undefined ? { max_frames: step.max_frames } : {}),
          ...(step.max_height !== undefined ? { max_height: step.max_height } : {}),
          ...(step.step_px !== undefined ? { step_px: step.step_px } : {}),
          ...(step.wait_ms !== undefined ? { wait_ms: step.wait_ms } : {}),
          ...(step.timeout_ms !== undefined ? { timeout_ms: step.timeout_ms } : {}),
          ...(resolvedEndText ? { end_marker_text: resolvedEndText } : {}),
          ...(resolvedEndSel ? { end_marker_selector: resolvedEndSel } : {}),
          ...(step.format ? { format: step.format } : {}),
          ...(step.quality !== undefined ? { quality: step.quality } : {}),
        })) as { tab_id?: string; url?: string; title?: string };
        if (shotRes?.tab_id) activeTabId = shotRes.tab_id;
        if (shotRes?.url) finalUrl = shotRes.url;
        if (shotRes?.title) finalTitle = shotRes.title;
        outputs[step.output_key || step.extract_key || 'long_screenshot'] = shotRes;
      } else if (step.action === 'save_media') {
        const mediaKind = step.media_kind || 'video';
        const prefer = step.prefer || 'largest';
        const waitBudgetMs = Math.min(30_000, Math.max(0, step.wait_ms ?? 3_500));
        const deadline = Date.now() + waitBudgetMs;

        type CandidateMedia = {
          resource_id: string;
          url: string;
          kind: string;
          format?: string;
          content_length?: number;
          width?: number;
          height?: number;
          bandwidth?: number;
          drm_protected?: boolean;
        };
        const matchesKind = (r: CandidateMedia): boolean => {
          if (r.drm_protected) return false;
          if (mediaKind === 'audio') return r.kind === 'audio';
          if (mediaKind === 'video') return r.kind === 'video' || r.kind === 'manifest_hls' || r.kind === 'media';
          return r.kind !== 'manifest_dash';
        };
        const containerRank = (r: CandidateMedia): number => {
          if (mediaKind === 'audio') return 0;
          const fmt = (r.format || '').toLowerCase();
          if (r.kind === 'video' && (fmt === 'mp4' || fmt === 'webm' || fmt === 'mov')) return 3;
          if (r.kind === 'video' || r.kind === 'media') return 2;
          if (r.kind === 'manifest_hls') return 1;
          return 0;
        };

        let chosen: CandidateMedia | null = null;
        while (true) {
          const readRes = (await driver.invokeBrowserTool('read', {
            ...(activeTabId ? { tab_id: activeTabId } : {}),
            mode: 'media',
            inspect_manifests: true,
          })) as { tab_id?: string; media?: { drm_detected?: boolean; resources?: CandidateMedia[] } };
          if (readRes?.tab_id) activeTabId = readRes.tab_id;
          const pool = (readRes?.media?.resources ?? []).filter(matchesKind);
          if (pool.length > 0) {
            if (prefer === 'latest') {
              chosen = pool[0]!;
            } else if (prefer === 'highest_resolution') {
              chosen = [...pool].sort((a, b) => {
                const rankDiff = containerRank(b) - containerRank(a);
                if (rankDiff !== 0) return rankDiff;
                const areaA = (a.width ?? 0) * (a.height ?? 0);
                const areaB = (b.width ?? 0) * (b.height ?? 0);
                if (areaB !== areaA) return areaB - areaA;
                if ((b.bandwidth ?? 0) !== (a.bandwidth ?? 0)) return (b.bandwidth ?? 0) - (a.bandwidth ?? 0);
                return (b.content_length ?? 0) - (a.content_length ?? 0);
              })[0]!;
            } else {
              chosen = [...pool].sort((a, b) => {
                const rankDiff = containerRank(b) - containerRank(a);
                if (rankDiff !== 0) return rankDiff;
                const sizeDiff = (b.content_length ?? 0) - (a.content_length ?? 0);
                if (sizeDiff !== 0) return sizeDiff;
                return (b.bandwidth ?? 0) - (a.bandwidth ?? 0);
              })[0]!;
            }
            break;
          }
          if (Date.now() >= deadline) {
            if (readRes?.media?.drm_detected) {
              throw new Error('MEDIA_DRM_PROTECTED: 页面仅检测到受 DRM 保护的媒体流，无法受控下载。');
            }
            throw new Error(`MEDIA_NOT_FOUND: 在 ${waitBudgetMs}ms 内未捕获到可下载的 ${mediaKind} 媒体资源。`);
          }
          await new Promise((r) => setTimeout(r, 350));
        }

        const saved = (await driver.invokeBrowserTool('save_media', {
          ...(activeTabId ? { tab_id: activeTabId } : {}),
          resource_id: chosen.resource_id,
          ...(step.max_bytes !== undefined ? { max_bytes: step.max_bytes } : {}),
          ...(step.timeout_ms !== undefined ? { timeout_ms: step.timeout_ms } : {}),
        })) as {
          ok?: boolean;
          tab_id?: string;
          filename?: string;
          save_path?: string;
          mime_type?: string;
          url?: string;
          bytes?: number;
        };
        if (saved?.tab_id) activeTabId = saved.tab_id;
        outputs[step.output_key || step.extract_key || 'saved_media'] = saved;
        if (saved?.save_path && saved?.filename) {
          downloads.push({
            filename: saved.filename,
            save_path: saved.save_path,
            mime_type: saved.mime_type || 'application/octet-stream',
            url: saved.url || chosen.url,
            ...(activeTabId ? { tab_id: activeTabId } : {}),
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
        const dlTimeoutMs = step.timeout_ms ?? 15_000;
        const found = await waitForNewDownloads(driver, stepStartMs - 1_500, {
          tabId: activeTabId,
          timeoutMs: dlTimeoutMs,
        });
        if (found.length === 0) {
          throw new Error(`DOWNLOAD_TIMEOUT: 在指定标签页等待下载完成超时（${dlTimeoutMs}ms），未检测到新下载文件。`);
        }
        downloads.push(...found);
        outputs[step.expect_download || step.output_key || 'downloaded_file'] =
          found.length === 1 ? found[0] : found;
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
          const dlTimeoutMs = step.timeout_ms ?? 15_000;
          const found = await waitForNewDownloads(driver, stepStartMs - 500, {
            tabId: activeTabId,
            timeoutMs: dlTimeoutMs,
          });
          if (found.length === 0) {
            throw new Error(`DOWNLOAD_TIMEOUT: 触发下载后在指定标签页超时（${dlTimeoutMs}ms），未检测到新下载文件。`);
          }
          downloads.push(...found);
          outputs[step.expect_download] = found.length === 1 ? found[0] : found;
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
        ...(activeTabId ? { tab_id: activeTabId } : {}),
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
    ...(activeTabId ? { tab_id: activeTabId } : {}),
    final_url: finalUrl,
    final_title: finalTitle,
  };
}

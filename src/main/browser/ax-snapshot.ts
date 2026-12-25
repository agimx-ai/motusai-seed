import type { WebContents } from 'electron';
import type { BrowserPageSnapshotResult, BrowserSnapshotElement } from '../../shared/browser-work';
import type { CdpEngine } from './cdp-engine';

type RawAxValue = { value?: unknown };
type RawAxProperty = { name: string; value?: RawAxValue };
type RawAxNode = {
  nodeId: string;
  ignored?: boolean;
  role?: RawAxValue;
  name?: RawAxValue;
  value?: RawAxValue;
  description?: RawAxValue;
  properties?: RawAxProperty[];
  backendDOMNodeId?: number;
};

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'slider',
  'spinbutton',
  'tab',
  'menuitem',
  'menuitemcheckbox',
  'menuitemradio',
  'treeitem',
  'gridcell',
  'summary',
]);

const LANDMARK_CONTEXT_ROLES = new Set(['heading', 'dialog', 'alertdialog', 'alert', 'status']);

export type CachedRefTarget = {
  ref: string;
  backendDOMNodeId: number;
  role: string;
  name: string;
  rect?: { x: number; y: number; width: number; height: number };
};

export type SnapshotBuildOutput = {
  snapshot: BrowserPageSnapshotResult;
  refMap: Map<string, CachedRefTarget>;
};

function readAxProp(node: RawAxNode, propName: string): unknown {
  const found = node.properties?.find((prop) => prop.name === propName);
  return found?.value?.value;
}

function asTrimmedString(value: unknown, maxLen = 140): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

/**
 * Extracts a compact, token-efficient interactive accessibility snapshot (@e1, @e2...)
 * plus DOM layout bounds and login-page detection via in-process CDP.
 */
export async function buildAxPageSnapshot(options: {
  tabId: string;
  webContents: WebContents;
  cdp: CdpEngine;
  availableCredentials: Array<{ id: string; label: string; username: string }>;
  includeOffscreen?: boolean;
  maxElements?: number;
}): Promise<SnapshotBuildOutput> {
  const { tabId, webContents, cdp, availableCredentials } = options;
  const maxElements = Math.max(10, Math.min(300, options.maxElements ?? 120));
  const includeOffscreen = options.includeOffscreen ?? false;

  await cdp.ensureAttached(webContents);

  const [axResult, pageMeta] = await Promise.all([
    cdp.sendCommand<{ nodes?: RawAxNode[] }>(webContents, 'Accessibility.getFullAXTree', {
      depth: 12,
    }),
    cdp.evaluateJson<{
      url: string;
      title: string;
      viewport: { width: number; height: number };
      scroll: { x: number; y: number; max_y: number };
      isLoginPage: boolean;
      textExcerpt: string;
    }>(
      webContents,
      `(() => {
        const vw = window.innerWidth || 0;
        const vh = window.innerHeight || 0;
        const maxY = Math.max(0, (document.documentElement?.scrollHeight || 0) - vh);
        const visiblePasswordInputs = Array.from(document.querySelectorAll('input[type="password"]')).filter((el) => {
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
        });
        const hrefLower = (window.location.href || '').toLowerCase();
        const titleLower = (document.title || '').toLowerCase();
        const bodyText = (document.body?.innerText || '').replace(/\\s+/g, ' ').trim();
        const qrHint = /扫码登录|微信扫码|钉钉扫码|飞书扫码|二维码登录|scan qr|sign in|log in/i.test(bodyText.slice(0, 1200));
        const urlLoginHint = /(login|signin|sign-in|passport|oauth|sso|auth\\b)/i.test(hrefLower) || /(登录|sign in|log in)/i.test(titleLower);
        const isLoginPage = visiblePasswordInputs.length > 0 || (urlLoginHint && qrHint);
        return {
          url: window.location.href || '',
          title: document.title || '',
          viewport: { width: Math.round(vw), height: Math.round(vh) },
          scroll: { x: Math.round(window.scrollX || 0), y: Math.round(window.scrollY || 0), max_y: Math.round(maxY) },
          isLoginPage,
          textExcerpt: bodyText.slice(0, 1800),
        };
      })()`,
    ),
  ]);

  const rawNodes = Array.isArray(axResult?.nodes) ? axResult.nodes : [];
  const candidateNodes: Array<{
    node: RawAxNode;
    role: string;
    name: string;
    value?: string;
    description?: string;
    disabled?: boolean;
    checked?: boolean;
    focused?: boolean;
  }> = [];

  for (const node of rawNodes) {
    if (node.ignored || !node.backendDOMNodeId) continue;
    const role = asTrimmedString(node.role?.value, 40).toLowerCase();
    if (!role) continue;
    const isInteractive = INTERACTIVE_ROLES.has(role);
    const isContext = LANDMARK_CONTEXT_ROLES.has(role);
    if (!isInteractive && !isContext) continue;

    const name = asTrimmedString(node.name?.value, 140);
    const value = asTrimmedString(node.value?.value, 120) || undefined;
    const description = asTrimmedString(node.description?.value, 120) || undefined;
    if (!isInteractive && !name) continue;
    if (role === 'gridcell' && !name && !value) continue;

    const disabled = readAxProp(node, 'disabled') === true ? true : undefined;
    const checkedRaw = readAxProp(node, 'checked');
    const checked = checkedRaw === 'true' || checkedRaw === true ? true : checkedRaw === 'false' || checkedRaw === false ? false : undefined;
    const focused = readAxProp(node, 'focused') === true ? true : undefined;

    candidateNodes.push({
      node,
      role,
      name,
      ...(value ? { value } : {}),
      ...(description ? { description } : {}),
      ...(disabled ? { disabled } : {}),
      ...(checked !== undefined ? { checked } : {}),
      ...(focused ? { focused } : {}),
    });
  }

  const refMap = new Map<string, CachedRefTarget>();
  const elements: BrowserSnapshotElement[] = [];
  const vw = pageMeta.viewport.width || 1280;
  const vh = pageMeta.viewport.height || 800;

  let refCounter = 0;
  for (const item of candidateNodes) {
    if (elements.length >= maxElements) break;
    const backendNodeId = item.node.backendDOMNodeId!;
    let rect: { x: number; y: number; width: number; height: number } | undefined;

    try {
      const box = await cdp.sendCommand<{ model?: { border?: number[] } }>(webContents, 'DOM.getBoxModel', {
        backendNodeId,
      });
      const border = box?.model?.border;
      if (Array.isArray(border) && border.length >= 8) {
        const xs = [border[0]!, border[2]!, border[4]!, border[6]!];
        const ys = [border[1]!, border[3]!, border[5]!, border[7]!];
        const minX = Math.min(...xs);
        const maxX = Math.max(...xs);
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        const width = Math.round(maxX - minX);
        const height = Math.round(maxY - minY);
        if (width <= 0 || height <= 0) continue;
        rect = { x: Math.round(minX), y: Math.round(minY), width, height };
        if (!includeOffscreen) {
          const inVerticalRange = rect.y + rect.height >= -120 && rect.y <= vh + 240;
          const inHorizontalRange = rect.x + rect.width >= -60 && rect.x <= vw + 60;
          if (!inVerticalRange || !inHorizontalRange) continue;
        }
      } else if (INTERACTIVE_ROLES.has(item.role)) {
        continue;
      }
    } catch {
      if (INTERACTIVE_ROLES.has(item.role)) continue;
    }

    refCounter += 1;
    const ref = `@e${refCounter}`;
    refMap.set(ref, {
      ref,
      backendDOMNodeId: backendNodeId,
      role: item.role,
      name: item.name,
      ...(rect ? { rect } : {}),
    });
    elements.push({
      ref,
      role: item.role,
      name: item.name,
      ...(item.value ? { value: item.value } : {}),
      ...(item.description ? { description: item.description } : {}),
      ...(item.disabled ? { disabled: true } : {}),
      ...(item.checked !== undefined ? { checked: item.checked } : {}),
      ...(item.focused ? { focused: true } : {}),
      ...(rect ? { rect } : {}),
    });
  }

  return {
    snapshot: {
      tab_id: tabId,
      url: pageMeta.url || webContents.getURL(),
      title: pageMeta.title || webContents.getTitle(),
      viewport: pageMeta.viewport,
      scroll: pageMeta.scroll,
      is_login_page: pageMeta.isLoginPage,
      available_credentials: availableCredentials,
      element_count: elements.length,
      elements,
      text_excerpt: pageMeta.textExcerpt,
    },
    refMap,
  };
}

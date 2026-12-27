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

type FrameTreeNode = {
  frame?: { id?: string; url?: string; name?: string };
  childFrames?: FrameTreeNode[];
};

function collectChildFrameIds(tree?: FrameTreeNode, out: string[] = []): string[] {
  if (!tree?.childFrames) return out;
  for (const child of tree.childFrames) {
    const id = child?.frame?.id;
    if (id && out.length < 12) {
      out.push(id);
    }
    if (child?.childFrames) {
      collectChildFrameIds(child, out);
    }
  }
  return out;
}

export type CachedRefTarget = {
  ref: string;
  backendDOMNodeId: number;
  role: string;
  name: string;
  frameId?: string;
  directPoint?: { x: number; y: number };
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

  const [axResult, frameTreeRes, pageMeta] = await Promise.all([
    cdp.sendCommand<{ nodes?: RawAxNode[] }>(webContents, 'Accessibility.getFullAXTree', {
      depth: 12,
    }),
    cdp
      .sendCommand<{ frameTree?: FrameTreeNode }>(webContents, 'Page.getFrameTree')
      .catch(() => ({ frameTree: undefined })),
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
        const docs = [];
        const seen = new Set();
        const collectDocs = (doc, label) => {
          if (!doc || seen.has(doc)) return;
          seen.add(doc);
          docs.push({ doc, label });
          let frames = [];
          try { frames = Array.from(doc.querySelectorAll('iframe, frame')); } catch { return; }
          for (const fr of frames) {
            try {
              const childDoc = fr.contentDocument;
              if (!childDoc || !childDoc.body) continue;
              const frLabel = (fr.getAttribute('title') || fr.getAttribute('name') || childDoc.title || '').trim();
              collectDocs(childDoc, frLabel || 'iframe');
            } catch {
              // Cross-origin iframe: skip safely
            }
          }
        };
        collectDocs(document, '');
        const visiblePasswordInputs = [];
        const textParts = [];
        for (const item of docs) {
          const doc = item.doc;
          const win = doc.defaultView || window;
          for (const el of Array.from(doc.querySelectorAll('input[type="password"]'))) {
            const rect = el.getBoundingClientRect();
            const style = win.getComputedStyle(el);
            if (rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden' && style.display !== 'none') {
              visiblePasswordInputs.push(el);
            }
          }
          const txt = (doc.body?.innerText || '').replace(/\\s+/g, ' ').trim();
          if (txt) {
            textParts.push(item.label ? ('[iframe: ' + item.label + '] ' + txt) : txt);
          }
        }
        const hrefLower = (window.location.href || '').toLowerCase();
        const titleLower = (document.title || '').toLowerCase();
        const bodyText = textParts.join('\\n');
        const qrHint = /扫码登录|微信扫码|钉钉扫码|飞书扫码|二维码登录|scan qr|sign in|log in/i.test(bodyText.slice(0, 1600));
        const urlLoginHint = /(login|signin|sign-in|passport|oauth|sso|auth\\b)/i.test(hrefLower) || /(登录|sign in|log in)/i.test(titleLower);
        const isLoginPage = visiblePasswordInputs.length > 0 || (urlLoginHint && qrHint);
        return {
          url: window.location.href || '',
          title: document.title || '',
          viewport: { width: Math.round(vw), height: Math.round(vh) },
          scroll: { x: Math.round(window.scrollX || 0), y: Math.round(window.scrollY || 0), max_y: Math.round(maxY) },
          isLoginPage,
          textExcerpt: bodyText.slice(0, 3200),
        };
      })()`,
    ),
  ]);

  const childFrameIds = collectChildFrameIds(frameTreeRes?.frameTree);
  const childAxResults = await Promise.all(
    childFrameIds.map(async (frameId) => {
      try {
        const res = await cdp.sendCommand<{ nodes?: RawAxNode[] }>(
          webContents,
          'Accessibility.getFullAXTree',
          { depth: 12, frameId },
        );
        return { frameId, nodes: Array.isArray(res?.nodes) ? res.nodes : [] };
      } catch {
        return { frameId, nodes: [] as RawAxNode[] };
      }
    }),
  );

  type CandidateItem = {
    node: RawAxNode;
    frameId?: string;
    role: string;
    name: string;
    value?: string;
    description?: string;
    disabled?: boolean;
    checked?: boolean;
    focused?: boolean;
  };

  const collectCandidates = (rawNodes: RawAxNode[], frameId?: string): CandidateItem[] => {
    const out: CandidateItem[] = [];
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
      const checked =
        checkedRaw === 'true' || checkedRaw === true
          ? true
          : checkedRaw === 'false' || checkedRaw === false
            ? false
            : undefined;
      const focused = readAxProp(node, 'focused') === true ? true : undefined;

      out.push({
        node,
        ...(frameId ? { frameId } : {}),
        role,
        name,
        ...(value ? { value } : {}),
        ...(description ? { description } : {}),
        ...(disabled ? { disabled } : {}),
        ...(checked !== undefined ? { checked } : {}),
        ...(focused ? { focused } : {}),
      });
    }
    return out;
  };

  const mainCandidates = collectCandidates(Array.isArray(axResult?.nodes) ? axResult.nodes : []);
  const childCandidates = childAxResults.flatMap((entry) => collectCandidates(entry.nodes, entry.frameId));
  // Balance element quota so a dense outer sidebar/nav shell never starves interactive nodes inside an iframe
  const mainQuota =
    childCandidates.length > 0 ? Math.max(30, Math.floor(maxElements * 0.6)) : maxElements;
  const candidateNodes: CandidateItem[] = [
    ...mainCandidates.slice(0, mainQuota),
    ...childCandidates,
    ...mainCandidates.slice(mainQuota),
  ];
  const seenBackendIds = new Set<number>();

  const refMap = new Map<string, CachedRefTarget>();
  const elements: BrowserSnapshotElement[] = [];
  const vw = pageMeta.viewport.width || 1280;
  const vh = pageMeta.viewport.height || 800;

  // Deduplicate candidate nodes up front and query DOM.getBoxModel in parallel batches (5-10x faster snapshots)
  const uniqueCandidates: CandidateItem[] = [];
  for (const item of candidateNodes) {
    const backendNodeId = item.node.backendDOMNodeId!;
    if (seenBackendIds.has(backendNodeId)) continue;
    seenBackendIds.add(backendNodeId);
    uniqueCandidates.push(item);
    if (uniqueCandidates.length >= maxElements * 2) break;
  }

  let refCounter = 0;
  const BOX_BATCH_SIZE = 24;
  for (let start = 0; start < uniqueCandidates.length && elements.length < maxElements; start += BOX_BATCH_SIZE) {
    const batch = uniqueCandidates.slice(start, start + BOX_BATCH_SIZE);
    const resolvedBatch = await Promise.all(
      batch.map(async (item) => {
        const backendNodeId = item.node.backendDOMNodeId!;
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
            if (width <= 0 || height <= 0) return null;
            const rect = { x: Math.round(minX), y: Math.round(minY), width, height };
            if (!includeOffscreen && !item.frameId) {
              const inVerticalRange = rect.y + rect.height >= -120 && rect.y <= vh + 240;
              const inHorizontalRange = rect.x + rect.width >= -60 && rect.x <= vw + 60;
              if (!inVerticalRange || !inHorizontalRange) return null;
            }
            return { item, backendNodeId, rect };
          }
          if (INTERACTIVE_ROLES.has(item.role)) return null;
          return { item, backendNodeId, rect: undefined };
        } catch {
          if (INTERACTIVE_ROLES.has(item.role)) return null;
          return { item, backendNodeId, rect: undefined };
        }
      }),
    );

    for (const hit of resolvedBatch) {
      if (!hit || elements.length >= maxElements) continue;
      refCounter += 1;
      const ref = `@e${refCounter}`;
      refMap.set(ref, {
        ref,
        backendDOMNodeId: hit.backendNodeId,
        role: hit.item.role,
        name: hit.item.name,
        ...(hit.item.frameId ? { frameId: hit.item.frameId } : {}),
        ...(hit.rect ? { rect: hit.rect } : {}),
      });
      elements.push({
        ref,
        role: hit.item.role,
        name: hit.item.name,
        ...(hit.item.value ? { value: hit.item.value } : {}),
        ...(hit.item.description ? { description: hit.item.description } : {}),
        ...(hit.item.disabled ? { disabled: true } : {}),
        ...(hit.item.checked !== undefined ? { checked: hit.item.checked } : {}),
        ...(hit.item.focused ? { focused: true } : {}),
        ...(hit.rect ? { rect: hit.rect } : {}),
      });
    }
  }

  // Cross-origin / OOPIF iframe penetration via Electron WebFrameMain (zero cost when no cross-origin frames exist)
  let mergedTextExcerpt = pageMeta.textExcerpt;
  let mergedIsLoginPage = pageMeta.isLoginPage;
  if (cdp.hasCrossOriginChildFrames(webContents)) {
    const [iframeRects, crossFrames] = await Promise.all([
      cdp.getIframeRectsInMainFrame(webContents),
      cdp.evaluateInCrossOriginFrames<{
        text: string;
        hasPassword: boolean;
        elements: Array<{
          role: string;
          name: string;
          value?: string;
          rect: { x: number; y: number; width: number; height: number };
        }>;
      }>(
        webContents,
        `(() => {
          const clean = (s) => String(s || '').replace(/\\s+/g, ' ').trim();
          const hasPassword = Array.from(document.querySelectorAll('input[type="password"]')).some((el) => {
            const r = el.getBoundingClientRect();
            const st = window.getComputedStyle(el);
            return r.width > 0 && r.height > 0 && st.display !== 'none' && st.visibility !== 'hidden';
          });
          const text = clean(document.body?.innerText || '').slice(0, 2000);
          const els = [];
          const selector = 'button, a[href], input, select, textarea, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="textbox"], [role="combobox"], [role="checkbox"]';
          for (const el of Array.from(document.querySelectorAll(selector))) {
            if (els.length >= 40) break;
            const r = el.getBoundingClientRect();
            if (r.width <= 0 || r.height <= 0) continue;
            const st = window.getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden') continue;
            const tag = (el.tagName || '').toLowerCase();
            const roleAttr = clean(el.getAttribute('role') || '').toLowerCase();
            const role = roleAttr || (
              tag === 'button' ? 'button' :
              tag === 'a' ? 'link' :
              tag === 'select' ? 'combobox' :
              tag === 'textarea' ? 'textbox' :
              tag === 'input' ? (el.type === 'checkbox' ? 'checkbox' : el.type === 'submit' || el.type === 'button' ? 'button' : 'textbox') :
              'button'
            );
            const name = clean(el.getAttribute('aria-label') || el.placeholder || el.title || el.innerText || el.textContent).slice(0, 120);
            const val = 'value' in el && el.type !== 'password' ? clean(el.value).slice(0, 80) : '';
            if (!name && !val && role !== 'textbox') continue;
            els.push({
              role,
              name,
              ...(val ? { value: val } : {}),
              rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
            });
          }
          return { text, hasPassword, elements: els };
        })()`,
      ),
    ]);

    const extraTextParts: string[] = [];
    for (const cf of crossFrames) {
      if (!cf.value) continue;
      if (cf.value.hasPassword) mergedIsLoginPage = true;
      if (cf.value.text) {
        const label = cf.name || cf.origin || 'cross-origin-iframe';
        extraTextParts.push(`[iframe: ${label}] ${cf.value.text}`);
      }
      const hostRect =
        iframeRects.find((ir) => ir.src && cf.url && (ir.src === cf.url || cf.url.startsWith(ir.src) || ir.src.startsWith(cf.origin))) ||
        iframeRects.find((ir) => ir.name && cf.name && ir.name === cf.name) ||
        iframeRects[0];
      const offX = hostRect?.x ?? 0;
      const offY = hostRect?.y ?? 0;

      for (const el of cf.value.elements || []) {
        if (elements.length >= maxElements) break;
        const absRect = {
          x: Math.round(offX + el.rect.x),
          y: Math.round(offY + el.rect.y),
          width: el.rect.width,
          height: el.rect.height,
        };
        const directPoint = {
          x: Math.round(absRect.x + absRect.width / 2),
          y: Math.round(absRect.y + absRect.height / 2),
        };
        refCounter += 1;
        const ref = `@e${refCounter}`;
        refMap.set(ref, {
          ref,
          backendDOMNodeId: 0,
          role: el.role,
          name: el.name,
          frameId: `oopif:${cf.url}`,
          directPoint,
          rect: absRect,
        });
        elements.push({
          ref,
          role: el.role,
          name: el.name,
          ...(el.value ? { value: el.value } : {}),
          rect: absRect,
        });
      }
    }
    if (extraTextParts.length > 0) {
      mergedTextExcerpt = `${mergedTextExcerpt}\n${extraTextParts.join('\n')}`.trim().slice(0, 4200);
    }
  }

  return {
    snapshot: {
      tab_id: tabId,
      url: pageMeta.url || webContents.getURL(),
      title: pageMeta.title || webContents.getTitle(),
      viewport: pageMeta.viewport,
      scroll: pageMeta.scroll,
      is_login_page: mergedIsLoginPage,
      available_credentials: availableCredentials,
      element_count: elements.length,
      elements,
      text_excerpt: mergedTextExcerpt,
    },
    refMap,
  };
}

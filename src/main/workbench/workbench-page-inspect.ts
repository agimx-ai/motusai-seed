import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow } from 'electron';

export type WorkbenchPageInspectRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type WorkbenchPageRpcError = {
  type: string;
  target?: string;
  message: string;
  at: string;
};

export type WorkbenchPageConsoleEntry = {
  source: 'console' | 'error' | 'unhandledrejection' | 'error-boundary';
  message: string;
  stack?: string;
  at: string;
};

export type WorkbenchPageInspectSection = {
  key: string;
  title: string;
  inViewport: boolean;
  rect: WorkbenchPageInspectRect;
  textSnippet: string;
  isPlaceholderStub: boolean;
};

export type WorkbenchPageInspectTable = {
  nearbyHeading?: string;
  headers: string[];
  visibleRowCount: number;
  sampleRows: string[][];
};

export type WorkbenchPageInspectChart = {
  tag: 'canvas' | 'svg';
  width: number;
  height: number;
  inViewport: boolean;
  label?: string;
};

export type WorkbenchPageInspectDialog = {
  title: string;
  textSnippet: string;
};

export type WorkbenchPageInspectFocusedElement = {
  found: boolean;
  selector: string;
  tagName?: string;
  inViewport?: boolean;
  scrolledToTarget?: boolean;
  rect?: WorkbenchPageInspectRect;
  textSnippet?: string;
  htmlSnippet?: string;
};

export type WorkbenchPageInspectHealth = {
  hasErrorBoundary: boolean;
  isBlank: boolean;
  hasHorizontalOverflow: boolean;
  overflowPx: number;
  zeroSizedVisuals: Array<{ tag: string; selector?: string; label?: string }>;
  consoleErrorCount: number;
  consoleWarnCount: number;
  uncaughtErrorCount: number;
  rpcErrorCount: number;
};

export type WorkbenchPageInspectSnapshot = {
  appId: string;
  bundleSource: 'published' | 'staging';
  bundleHash: string;
  theme: 'light' | 'dark';
  locale: string;
  viewport: {
    width: number;
    height: number;
    scrollX: number;
    scrollY: number;
    scrollWidth: number;
    scrollHeight: number;
  };
  health: Omit<WorkbenchPageInspectHealth, 'rpcErrorCount'> & { rpcErrorCount?: number };
  headings: Array<{ level: string; text: string; inViewport: boolean }>;
  activeTabs: string[];
  openDialogs: WorkbenchPageInspectDialog[];
  sections: WorkbenchPageInspectSection[];
  tables: WorkbenchPageInspectTable[];
  charts: WorkbenchPageInspectChart[];
  emptyStates: string[];
  visibleTextExcerpt: string;
  focusedElement?: WorkbenchPageInspectFocusedElement;
  consoleErrors: WorkbenchPageConsoleEntry[];
  consoleWarnings: WorkbenchPageConsoleEntry[];
};

export type WorkbenchPageVisualMirror = {
  lang: string;
  htmlClass: string;
  htmlStyle: string;
  bgColor: string;
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  scrolledToTarget?: boolean;
  headStyles: string[];
  rootHtml: string;
  portalHtmls: string[];
};

export type WorkbenchPageInspectFramePayload = {
  snapshot: WorkbenchPageInspectSnapshot;
  visualMirror?: WorkbenchPageVisualMirror | null;
  frameRect?: WorkbenchPageInspectRect | null;
  occludedByFloatingAssistant?: boolean;
  rpcErrors?: WorkbenchPageRpcError[];
};

export type WorkbenchPageInspectVisualMeta = {
  captured: boolean;
  reason?: 'window_unavailable' | 'frame_not_visible' | 'capture_empty' | 'model_unsupported' | 'not_requested';
  width?: number;
  height?: number;
  occludedByFloatingAssistant?: boolean;
  message?: string;
};

export type WorkbenchPageInspectSummary = {
  available: true;
  appId: string;
  bundleSource: 'published' | 'staging';
  bundleHash: string;
  theme: 'light' | 'dark';
  locale: string;
  viewport: WorkbenchPageInspectSnapshot['viewport'];
  health: WorkbenchPageInspectHealth;
  headings: WorkbenchPageInspectSnapshot['headings'];
  activeTabs: string[];
  openDialogs: WorkbenchPageInspectDialog[];
  sections: WorkbenchPageInspectSection[];
  tables: WorkbenchPageInspectTable[];
  charts: WorkbenchPageInspectChart[];
  emptyStates: string[];
  visibleTextExcerpt: string;
  focusedElement?: WorkbenchPageInspectFocusedElement;
  consoleErrors: WorkbenchPageConsoleEntry[];
  consoleWarnings: WorkbenchPageConsoleEntry[];
  rpcErrors: WorkbenchPageRpcError[];
  liveContext?: string;
  visual?: WorkbenchPageInspectVisualMeta;
};

const MAX_RPC_ERRORS = 10;
const MAX_CONSOLE_ERRORS = 10;
const MAX_CONSOLE_WARNINGS = 5;
const MAX_LIVE_CONTEXT_CHARS = 1500;
const MAX_VISIBLE_TEXT_CHARS = 1800;
const MIN_CAPTURE_PX = 16;

function truncateString(value: unknown, maxLen: number): string {
  const str = typeof value === 'string' ? value : '';
  return str.length > maxLen ? `${str.slice(0, maxLen)}…` : str;
}

/**
 * Converts a renderer CSS-pixel sandbox iframe rectangle into clipped window content
 * capture coordinates scaled by the active zoomFactor.
 */
export function computeSandboxCaptureRect(
  frameRect: WorkbenchPageInspectRect | null | undefined,
  contentSize: readonly [number, number] | null | undefined,
  zoomFactor?: number,
): WorkbenchPageInspectRect | null {
  if (!frameRect || !contentSize) return null;
  const contentWidth = Math.floor(Number(contentSize[0]));
  const contentHeight = Math.floor(Number(contentSize[1]));
  if (!Number.isFinite(contentWidth) || !Number.isFinite(contentHeight) || contentWidth < MIN_CAPTURE_PX || contentHeight < MIN_CAPTURE_PX) {
    return null;
  }

  const rawX = Number(frameRect.x);
  const rawY = Number(frameRect.y);
  const rawW = Number(frameRect.width);
  const rawH = Number(frameRect.height);
  if (![rawX, rawY, rawW, rawH].every(Number.isFinite) || rawW <= 0 || rawH <= 0) {
    return null;
  }

  const scale = typeof zoomFactor === 'number' && Number.isFinite(zoomFactor) && zoomFactor > 0 ? zoomFactor : 1;
  const left = Math.floor(rawX * scale);
  const top = Math.floor(rawY * scale);
  const right = Math.ceil((rawX + rawW) * scale);
  const bottom = Math.ceil((rawY + rawH) * scale);

  const clippedX = Math.max(0, Math.min(contentWidth, left));
  const clippedY = Math.max(0, Math.min(contentHeight, top));
  const clippedRight = Math.max(clippedX, Math.min(contentWidth, right));
  const clippedBottom = Math.max(clippedY, Math.min(contentHeight, bottom));

  const width = clippedRight - clippedX;
  const height = clippedBottom - clippedY;
  if (width < MIN_CAPTURE_PX || height < MIN_CAPTURE_PX) {
    return null;
  }

  return {
    x: clippedX,
    y: clippedY,
    width,
    height,
  };
}

/**
 * Normalizes and combines the sandbox DOM/runtime snapshot with host-collected RPC errors,
 * bounded `useWorkbenchContext` JSON, and optional visual capture metadata.
 */
export function buildWorkbenchPageInspectSummary(
  payload: WorkbenchPageInspectFramePayload,
  extras?: {
    liveContext?: Record<string, unknown> | null;
    visual?: WorkbenchPageInspectVisualMeta;
  },
): WorkbenchPageInspectSummary {
  const snapshot = payload.snapshot;
  const rpcErrors = Array.isArray(payload.rpcErrors)
    ? payload.rpcErrors.slice(-MAX_RPC_ERRORS).map((err) => ({
        type: truncateString(err?.type || 'unknown', 64),
        ...(typeof err?.target === 'string' && err.target ? { target: truncateString(err.target, 128) } : {}),
        message: truncateString(err?.message || '', 300),
        at: truncateString(err?.at || '', 64),
      }))
    : [];

  const consoleErrors = Array.isArray(snapshot.consoleErrors)
    ? snapshot.consoleErrors.slice(-MAX_CONSOLE_ERRORS).map((entry) => ({
        source: entry.source ?? 'console',
        message: truncateString(entry.message, 400),
        ...(typeof entry.stack === 'string' && entry.stack ? { stack: truncateString(entry.stack, 400) } : {}),
        at: truncateString(entry.at, 64),
      }))
    : [];

  const consoleWarnings = Array.isArray(snapshot.consoleWarnings)
    ? snapshot.consoleWarnings.slice(-MAX_CONSOLE_WARNINGS).map((entry) => ({
        source: entry.source ?? 'console',
        message: truncateString(entry.message, 300),
        at: truncateString(entry.at, 64),
      }))
    : [];

  const health: WorkbenchPageInspectHealth = {
    hasErrorBoundary: Boolean(snapshot.health?.hasErrorBoundary),
    isBlank: Boolean(snapshot.health?.isBlank),
    hasHorizontalOverflow: Boolean(snapshot.health?.hasHorizontalOverflow),
    overflowPx: Math.max(0, Math.round(Number(snapshot.health?.overflowPx) || 0)),
    zeroSizedVisuals: Array.isArray(snapshot.health?.zeroSizedVisuals)
      ? snapshot.health.zeroSizedVisuals.slice(0, 8)
      : [],
    consoleErrorCount: Math.max(0, Number(snapshot.health?.consoleErrorCount) || 0),
    consoleWarnCount: Math.max(0, Number(snapshot.health?.consoleWarnCount) || 0),
    uncaughtErrorCount: Math.max(0, Number(snapshot.health?.uncaughtErrorCount) || 0),
    rpcErrorCount: rpcErrors.length,
  };

  let liveContextText: string | undefined;
  if (extras?.liveContext && typeof extras.liveContext === 'object' && Object.keys(extras.liveContext).length > 0) {
    try {
      const serialized = JSON.stringify(extras.liveContext);
      if (serialized && serialized !== '{}') {
        liveContextText = truncateString(serialized, MAX_LIVE_CONTEXT_CHARS);
      }
    } catch {
      // Ignore unserializable context
    }
  }

  const visual = extras?.visual
    ? {
        ...extras.visual,
        ...(extras.visual.occludedByFloatingAssistant === undefined &&
        payload.occludedByFloatingAssistant !== undefined
          ? { occludedByFloatingAssistant: Boolean(payload.occludedByFloatingAssistant) }
          : {}),
      }
    : undefined;

  return {
    available: true,
    appId: snapshot.appId,
    bundleSource: snapshot.bundleSource === 'staging' ? 'staging' : 'published',
    bundleHash: snapshot.bundleHash,
    theme: snapshot.theme === 'dark' ? 'dark' : 'light',
    locale: snapshot.locale || 'zh-CN',
    viewport: snapshot.viewport,
    health,
    headings: Array.isArray(snapshot.headings) ? snapshot.headings.slice(0, 12) : [],
    activeTabs: Array.isArray(snapshot.activeTabs) ? snapshot.activeTabs.slice(0, 6) : [],
    openDialogs: Array.isArray(snapshot.openDialogs) ? snapshot.openDialogs.slice(0, 3) : [],
    sections: Array.isArray(snapshot.sections)
      ? snapshot.sections.slice(0, 10).map((s) => ({
          ...s,
          title: truncateString(s.title, 100),
          textSnippet: truncateString(s.textSnippet, 260),
        }))
      : [],
    tables: Array.isArray(snapshot.tables) ? snapshot.tables.slice(0, 5) : [],
    charts: Array.isArray(snapshot.charts) ? snapshot.charts.slice(0, 6) : [],
    emptyStates: Array.isArray(snapshot.emptyStates) ? snapshot.emptyStates.slice(0, 5) : [],
    visibleTextExcerpt: truncateString(snapshot.visibleTextExcerpt, MAX_VISIBLE_TEXT_CHARS),
    ...(snapshot.focusedElement ? { focusedElement: snapshot.focusedElement } : {}),
    consoleErrors,
    consoleWarnings,
    rpcErrors,
    ...(liveContextText ? { liveContext: liveContextText } : {}),
    ...(visual ? { visual } : {}),
  };
}

const DEFAULT_MIRROR_CAPTURE_TIMEOUT_MS = 8_000;
const MIRROR_HTML_CSP =
  "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

function escapeHtmlAttr(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function stripScriptTags(rawHtml: string): string {
  return String(rawHtml || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<script\b[^>]*>/gi, '');
}

function sanitizeInlineStyleText(css: string): string {
  return String(css || '').replace(/<\/style/gi, '<\\/style');
}

/**
 * Builds a strict static, script-free self-contained HTML snapshot from a serialized
 * workbench sandbox DOM mirror for off-screen capture.
 */
export function buildWorkbenchMirrorHtml(mirror: WorkbenchPageVisualMirror, baseCss: string): string {
  const htmlClass = escapeHtmlAttr(mirror.htmlClass || '');
  const htmlStyle = escapeHtmlAttr(mirror.htmlStyle || '');
  const lang = escapeHtmlAttr(mirror.lang || 'zh-CN');
  const isDark = /\bdark\b/.test(mirror.htmlClass || '');
  const rawBg = typeof mirror.bgColor === 'string' ? mirror.bgColor.trim() : '';
  const safeBgColor =
    rawBg && !/[<>;\n\r]/.test(rawBg) ? rawBg : isDark ? '#09090b' : '#ffffff';

  const headStyleBlocks = Array.isArray(mirror.headStyles)
    ? mirror.headStyles.map((css) => `<style>${sanitizeInlineStyleText(css)}</style>`).join('\n  ')
    : '';
  const rootHtml = stripScriptTags(mirror.rootHtml || '<div id="root"></div>');
  const portalHtml = Array.isArray(mirror.portalHtmls)
    ? mirror.portalHtmls.map(stripScriptTags).join('\n  ')
    : '';
  const sx = Math.max(0, Math.round(Number(mirror.scrollX) || 0));
  const sy = Math.max(0, Math.round(Number(mirror.scrollY) || 0));
  const scrollOffsetCss =
    sx > 0 || sy > 0
      ? `\n    html, body { overflow: hidden; }\n    #root { transform: translate3d(-${sx}px, -${sy}px, 0); }`
      : '';

  return [
    '<!doctype html>',
    `<html lang="${lang}" class="${htmlClass}" style="${htmlStyle}">`,
    '<head>',
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    `  <meta http-equiv="Content-Security-Policy" content="${MIRROR_HTML_CSP}" />`,
    `  <style>${sanitizeInlineStyleText(baseCss)}</style>`,
    ...(headStyleBlocks ? [`  ${headStyleBlocks}`] : []),
    `  <style>
    html, body { background: ${safeBgColor}; margin: 0; }
    #root { padding-bottom: 84px; }${scrollOffsetCss}
    *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
  </style>`,
    '</head>',
    `<body style="background:${escapeHtmlAttr(safeBgColor)};min-height:100vh;">`,
    `  ${rootHtml}`,
    ...(portalHtml ? [`  ${portalHtml}`] : []),
    '</body>',
    '</html>',
  ].join('\n');
}

export type MirrorCaptureImage = {
  isEmpty(): boolean;
  getSize(): { width: number; height: number };
  resize(options: { width?: number; height?: number; quality?: 'good' | 'better' | 'best' }): MirrorCaptureImage;
  toJPEG(quality: number): Buffer;
};

export type MirrorRenderWindow = {
  loadFile(filePath: string): Promise<void>;
  isDestroyed(): boolean;
  destroy(): void;
  webContents: {
    executeJavaScript(code: string): Promise<unknown>;
    capturePage(): Promise<MirrorCaptureImage>;
    once(event: 'render-process-gone', listener: (event: unknown, details: { reason: string }) => void): unknown;
    once(
      event: 'did-fail-load',
      listener: (event: unknown, errorCode: number, errorDescription: string) => void,
    ): unknown;
    removeListener(event: 'render-process-gone' | 'did-fail-load', listener: (...args: any[]) => void): unknown;
  };
};

export type CapturedMirrorScreenshot = {
  data: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
};

/**
 * Renders the static sandbox DOM mirror inside a hidden, non-focusable `BrowserWindow`
 * without altering or flickering the visible main window, and returns a compressed JPEG.
 */
export async function captureWorkbenchMirrorWithElectron(
  mirror: WorkbenchPageVisualMirror,
  options?: {
    baseCss?: string;
    timeoutMs?: number;
    createWindow?: (bounds: { width: number; height: number; backgroundColor: string }) => MirrorRenderWindow;
  },
): Promise<CapturedMirrorScreenshot | null> {
  const timeoutMs = Math.max(50, options?.timeoutMs ?? DEFAULT_MIRROR_CAPTURE_TIMEOUT_MS);
  const captureWidth = Math.max(320, Math.min(1600, Math.round(Number(mirror.width) || 1024)));
  const captureHeight = Math.max(320, Math.min(1400, Math.round(Number(mirror.height) || 768)));
  const isDark = /\bdark\b/.test(mirror.htmlClass || '');
  const backgroundColor = isDark ? '#09090b' : '#ffffff';

  const html = buildWorkbenchMirrorHtml(mirror, options?.baseCss ?? '');
  const tempPath = join(tmpdir(), `seed-wb-inspect-${randomUUID()}.html`);
  await writeFile(tempPath, html, 'utf8');

  const win = (
    options?.createWindow ??
    ((bounds) =>
      new BrowserWindow({
        show: false,
        focusable: false,
        skipTaskbar: true,
        frame: false,
        useContentSize: true,
        width: bounds.width,
        height: bounds.height,
        backgroundColor: bounds.backgroundColor,
        webPreferences: {
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          backgroundThrottling: false,
        },
      }))
  )({ width: captureWidth, height: captureHeight, backgroundColor });

  let timer: NodeJS.Timeout | null = null;
  let onRenderGone: ((event: unknown, details: { reason: string }) => void) | null = null;
  let onFailLoad: ((event: unknown, errorCode: number, errorDescription: string) => void) | null = null;

  const guardPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      try {
        if (!win.isDestroyed()) win.destroy();
      } catch {}
      reject(new Error('Offscreen mirror capture timed out.'));
    }, timeoutMs);
    timer.unref?.();

    onRenderGone = (_event, details) => {
      reject(new Error(`Offscreen mirror render process gone (${details?.reason || 'unknown'}).`));
    };
    win.webContents.once('render-process-gone', onRenderGone);

    onFailLoad = (_event, errorCode, errorDescription) => {
      if (errorCode === -3) return;
      reject(new Error(`Offscreen mirror load failed (${errorDescription || errorCode}).`));
    };
    win.webContents.once('did-fail-load', onFailLoad);
  });

  const renderWork = async (): Promise<CapturedMirrorScreenshot | null> => {
    await win.loadFile(tempPath);
    await win.webContents
      .executeJavaScript(`(() => {
        document.querySelectorAll('[data-wb-st]').forEach((el) => {
          const v = Number(el.getAttribute('data-wb-st'));
          if (Number.isFinite(v) && v > 0) el.scrollTop = v;
        });
        document.querySelectorAll('[data-wb-sl]').forEach((el) => {
          const v = Number(el.getAttribute('data-wb-sl'));
          if (Number.isFinite(v) && v > 0) el.scrollLeft = v;
        });
      })()`)
      .catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 60));

    let image = await win.webContents.capturePage();
    if (image.isEmpty()) return null;
    if (image.getSize().width > 1280) {
      image = image.resize({ width: 1280, quality: 'good' });
    }
    const finalSize = image.getSize();
    const jpeg = image.toJPEG(82);
    return {
      data: jpeg.toString('base64'),
      mimeType: 'image/jpeg',
      width: finalSize.width,
      height: finalSize.height,
    };
  };

  try {
    return await Promise.race([renderWork(), guardPromise]);
  } finally {
    if (timer) clearTimeout(timer);
    if (onRenderGone) win.webContents.removeListener('render-process-gone', onRenderGone);
    if (onFailLoad) win.webContents.removeListener('did-fail-load', onFailLoad);
    if (!win.isDestroyed()) {
      win.destroy();
    }
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
}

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

export type WorkbenchPageInspectFramePayload = {
  snapshot: WorkbenchPageInspectSnapshot;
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
        ...(payload.occludedByFloatingAssistant !== undefined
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

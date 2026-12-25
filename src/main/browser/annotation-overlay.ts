import type { WebContents } from 'electron';
import type {
  BrowserAgentActivityState,
  BrowserElementAnnotation,
  BrowserGlowPreset,
  BrowserHandoverState,
  BrowserWorkMode,
} from '../../shared/browser-work';
import {
  CANVAS_SELECTION_CSS,
  CANVAS_SELECTION_ENGINE_JS,
} from '../../shared/canvas-selection-engine.js';
import type { CachedRefTarget } from './ax-snapshot';
import type { CdpEngine } from './cdp-engine';

const OVERLAY_BINDING_NAME = '__motusaiSeedOverlayEmit';
const OVERLAY_WORLD_NAME = 'motusai-seed-overlay';

export type OverlaySelectionPayload = {
  mode: 'element' | 'region';
  label: string;
  selector: string;
  tagName: string;
  axRole?: string;
  axName?: string;
  textSnippet: string;
  rect: { x: number; y: number; width: number; height: number; viewportWidth?: number; viewportHeight?: number };
  anchor: { x: number; y: number };
  childSummary?: string[];
};

export type OverlayHostEvent =
  | {
      type: 'annotation.selected';
      selection: OverlaySelectionPayload;
    }
  | {
      type: 'annotation.focus';
      id: string;
      anchor: { x: number; y: number };
      rect?: { x: number; y: number; width: number; height: number };
    }
  | {
      type: 'annotation.rects';
      rects: Array<{
        id: string;
        rect: { x: number; y: number; width: number; height: number };
        anchor?: { x: number; y: number };
        visible: boolean;
      }>;
    }
  | { type: 'annotation.clear' }
  | { type: 'annotation.exit' }
  | {
      type: 'credentials.submitted';
      url: string;
      username: string;
      password: string;
    }
  | {
      type: 'recording.action';
      action: 'click' | 'fill' | 'select' | 'press_key';
      role?: string;
      name?: string;
      text?: string;
      cssSelector: string;
      value?: string;
      key?: string;
      isPassword?: boolean;
      rect?: { x: number; y: number; width: number; height: number };
      viewport?: { width: number; height: number };
    };

export type OverlaySyncState = {
  mode: BrowserWorkMode;
  glowPreset: BrowserGlowPreset;
  glowWaveSeq: number;
  annotations: Array<{
    id: string;
    index: number;
    mode: 'element' | 'region';
    selector: string;
    label: string;
    comment: string;
    rect: { x: number; y: number; width: number; height: number };
    anchor?: { x: number; y: number };
  }>;
  activeAnnotationId: string | null;
  annotationsHidden: boolean;
  agentActivity: BrowserAgentActivityState;
  handover: BrowserHandoverState | null;
  recording?: {
    active: boolean;
    paused: boolean;
    stepCount: number;
  };
};

/**
 * Isolated-world Closed Shadow DOM overlay injected via CDP into guest web pages.
 * Reuses the exact shared canvas selection & highlight engine (`canvas-selection-engine.ts`)
 * used by Workbench for element picking, marquee region selection, blue outlines, and teardrop pins,
 * while rendering Lumno 4-ring takeover glow, collaborative AI cursor, and isolated form/recording hooks.
 * Comment editing & annotation summaries are rendered by shared React components in `BrowserPopoverOverlay`
 * and `BrowserComposerOverlay` (zero duplicated comment popup or top bar in Shadow DOM).
 */
export class BrowserAnnotationOverlay {
  private readonly contextIds = new WeakMap<WebContents, number>();

  constructor(private readonly cdp: CdpEngine) {}

  async ensureInjected(
    webContents: WebContents,
    onEvent: (event: OverlayHostEvent) => void,
  ): Promise<number> {
    await this.cdp.ensureAttached(webContents);
    this.cdp.registerBindingHandler(webContents, OVERLAY_BINDING_NAME, (rawPayload) => {
      try {
        const parsed = JSON.parse(rawPayload) as OverlayHostEvent;
        if (parsed && typeof parsed.type === 'string') {
          onEvent(parsed);
        }
      } catch {
        // Ignore malformed payloads.
      }
    });

    const existingContextId = this.contextIds.get(webContents);
    if (existingContextId !== undefined) {
      const alive = await this.cdp
        .evaluateJson<boolean>(webContents, `Boolean(window.__motusaiSeedOverlayController)`, existingContextId)
        .catch(() => false);
      if (alive) return existingContextId;
    }

    const contextId = await this.cdp.createIsolatedWorld(webContents, OVERLAY_WORLD_NAME);
    this.contextIds.set(webContents, contextId);
    await this.cdp.sendCommand(webContents, 'Runtime.addBinding', {
      name: OVERLAY_BINDING_NAME,
      executionContextId: contextId,
    });
    await this.cdp.evaluateJson(webContents, OVERLAY_BOOTSTRAP_SCRIPT, contextId);
    return contextId;
  }

  isInjected(webContents: WebContents | null | undefined): boolean {
    if (!webContents || webContents.isDestroyed()) return false;
    return this.contextIds.has(webContents);
  }

  invalidate(webContents: WebContents | null | undefined): void {
    if (!webContents) return;
    this.contextIds.delete(webContents);
  }

  async syncState(
    webContents: WebContents,
    state: OverlaySyncState,
    onEvent: (event: OverlayHostEvent) => void,
  ): Promise<void> {
    if (!webContents || webContents.isDestroyed()) return;
    const url = webContents.getURL();
    if (!url || (!url.startsWith('http://') && !url.startsWith('https://'))) return;
    try {
      const contextId = await this.ensureInjected(webContents, onEvent);
      await this.cdp.evaluateJson(
        webContents,
        `window.__motusaiSeedOverlayController?.update(${JSON.stringify(state)})`,
        contextId,
      );
    } catch {
      this.contextIds.delete(webContents);
    }
  }

  async focusSelection(
    webContents: WebContents,
    annotationId: string,
    onEvent: (event: OverlayHostEvent) => void,
  ): Promise<{ rect?: { x: number; y: number; width: number; height: number }; anchor?: { x: number; y: number } } | null> {
    if (!webContents || webContents.isDestroyed()) return null;
    try {
      const contextId = await this.ensureInjected(webContents, onEvent);
      return await this.cdp.evaluateJson<{
        rect?: { x: number; y: number; width: number; height: number };
        anchor?: { x: number; y: number };
      } | null>(
        webContents,
        `window.__motusaiSeedOverlayController?.focusSelection(${JSON.stringify(annotationId)}) ?? null`,
        contextId,
      );
    } catch {
      return null;
    }
  }

  async showTempRefBadges(
    webContents: WebContents,
    refs: ReadonlyMap<string, CachedRefTarget>,
    onEvent: (event: OverlayHostEvent) => void,
  ): Promise<void> {
    if (!webContents || webContents.isDestroyed()) return;
    const items = Array.from(refs.values())
      .filter((item) => item.rect)
      .slice(0, 80)
      .map((item) => ({ ref: item.ref, rect: item.rect! }));
    try {
      const contextId = await this.ensureInjected(webContents, onEvent);
      await this.cdp.evaluateJson(
        webContents,
        `window.__motusaiSeedOverlayController?.setRefBadges(${JSON.stringify(items)})`,
        contextId,
      );
    } catch {
      // Ignore if page cannot be annotated.
    }
  }

  async clearTempRefBadges(webContents: WebContents): Promise<void> {
    if (!webContents || webContents.isDestroyed()) return;
    const contextId = this.contextIds.get(webContents);
    if (contextId === undefined) return;
    await this.cdp
      .evaluateJson(webContents, `window.__motusaiSeedOverlayController?.setRefBadges([])`, contextId)
      .catch(() => undefined);
  }

  async resolveBackendNodeForSelector(webContents: WebContents, cssSelector: string): Promise<number | undefined> {
    if (!cssSelector) return undefined;
    try {
      const doc = await this.cdp.sendCommand<{ root?: { nodeId?: number } }>(webContents, 'DOM.getDocument', {
        depth: 0,
      });
      if (!doc.root?.nodeId) return undefined;
      const queried = await this.cdp.sendCommand<{ nodeId?: number }>(webContents, 'DOM.querySelector', {
        nodeId: doc.root.nodeId,
        selector: cssSelector,
      });
      if (!queried.nodeId) return undefined;
      const described = await this.cdp.sendCommand<{ node?: { backendNodeId?: number } }>(
        webContents,
        'DOM.describeNode',
        { nodeId: queried.nodeId },
      );
      return described.node?.backendNodeId;
    } catch {
      return undefined;
    }
  }

  buildAnnotationFromSelection(
    selection: OverlaySelectionPayload,
    meta: { id: string; index: number; tabId: string; url: string; pageTitle: string },
  ): BrowserElementAnnotation {
    const vw = Math.max(1, Math.round(selection.rect.viewportWidth || 1280));
    const vh = Math.max(1, Math.round(selection.rect.viewportHeight || 800));
    return {
      id: meta.id,
      index: meta.index,
      tabId: meta.tabId,
      url: meta.url,
      pageTitle: meta.pageTitle,
      mode: selection.mode === 'region' ? 'region' : 'element',
      label: selection.label || selection.tagName || '选区',
      tagName: selection.tagName || (selection.mode === 'region' ? 'region' : 'el'),
      cssSelector: selection.selector || '',
      ...(selection.axRole ? { axRole: selection.axRole } : {}),
      ...(selection.axName ? { axName: selection.axName } : {}),
      textExcerpt: selection.textSnippet || '',
      rect: {
        x: Math.round(selection.rect.x),
        y: Math.round(selection.rect.y),
        width: Math.round(selection.rect.width),
        height: Math.round(selection.rect.height),
      },
      anchor: {
        x: Math.round(selection.anchor.x),
        y: Math.round(selection.anchor.y),
      },
      visible: true,
      ...(selection.childSummary?.length ? { childSummary: selection.childSummary } : {}),
      viewport: { width: vw, height: vh },
      comment: '',
      createdAt: new Date().toISOString(),
    };
  }
}

const OVERLAY_BOOTSTRAP_SCRIPT = `(() => {
  if (window.__motusaiSeedOverlayController) return true;

  const emit = (payload) => {
    try {
      window.${OVERLAY_BINDING_NAME}(JSON.stringify(payload));
    } catch {}
  };

  // Lumno 4-ring palettes (Dark = screen light emission, Light = subtle page tint)
  const GLOW_PALETTES = {
    aurora: {
      dark: [[80, 140, 255], [160, 110, 255], [255, 110, 180], [255, 190, 140]],
      light: [[110, 150, 255], [180, 130, 255], [255, 130, 190], [255, 180, 120]],
      cursor: '#0d99ff',
    },
    halo: {
      dark: [[255, 150, 60], [255, 190, 70], [255, 225, 120], [255, 245, 210]],
      light: [[255, 140, 50], [255, 175, 60], [245, 200, 80], [255, 225, 150]],
      cursor: '#f59e0b',
    },
    frost: {
      dark: [[80, 220, 175], [70, 195, 225], [180, 240, 150], [235, 255, 245]],
      light: [[40, 190, 150], [50, 170, 210], [140, 210, 90], [180, 235, 215]],
      cursor: '#10b981',
    },
    spark: {
      dark: [[140, 100, 255], [200, 130, 255], [255, 200, 110], [255, 235, 170]],
      light: [[130, 95, 240], [185, 125, 245], [245, 185, 80], [250, 215, 120]],
      cursor: '#8b5cf6',
    },
  };

  const detectDarkPage = () => {
    const parseBg = (el) => {
      if (!el) return null;
      const bg = getComputedStyle(el).backgroundColor;
      const m = bg && bg.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/);
      if (!m) return null;
      const a = m[4] === undefined ? 1 : parseFloat(m[4]);
      if (a < 0.08) return null;
      return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
    };
    const rgb = parseBg(document.body) || parseBg(document.documentElement);
    if (rgb) {
      const luma = (0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]) / 255;
      return luma < 0.45;
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  };

  const host = document.createElement('div');
  host.setAttribute('data-motusai-seed-overlay', '1');
  host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  (document.documentElement || document.body).appendChild(host);
  const shadow = host.attachShadow({ mode: 'closed' });

  const style = document.createElement('style');
  style.textContent = \`
    :host { --wb-select: #007aff; --wb-select-fg: #ffffff; }
    * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif; }
    .lumno-canvas {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100vh;
      pointer-events: none;
      display: block;
    }
    .ai-cursor {
      position: fixed;
      top: 0;
      left: 0;
      pointer-events: none;
      z-index: 4;
      opacity: 0;
      will-change: transform, opacity;
      transition: transform 340ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease;
    }
    .ai-cursor.visible { opacity: 1; }
    .ai-cursor-arrow {
      display: block;
      width: 30px;
      height: 30px;
      overflow: visible;
      filter: drop-shadow(0 3px 8px rgba(0, 0, 0, 0.22));
      transform-origin: 6px 5px;
      transition: transform 140ms cubic-bezier(0.22, 1, 0.36, 1);
    }
    .ai-cursor.pressing .ai-cursor-arrow {
      transform: scale(0.86);
    }
    .ai-cursor-pill {
      position: absolute;
      top: 25px;
      left: 22px;
      display: inline-flex;
      align-items: center;
      height: 26px;
      padding: 0 11px;
      border-radius: 4px 10px 10px 10px;
      color: #ffffff;
      font-size: 13px;
      font-weight: 600;
      letter-spacing: 0.01em;
      line-height: 1;
      white-space: nowrap;
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.18);
    }
    .ai-cursor-ripple {
      position: fixed;
      top: 0;
      left: 0;
      width: 14px;
      height: 14px;
      margin-left: -7px;
      margin-top: -7px;
      border-radius: 999px;
      pointer-events: none;
      z-index: 3;
      border: 2px solid var(--ripple-color, #2b8cff);
      background: color-mix(in srgb, var(--ripple-color, #2b8cff) 24%, transparent);
      animation: seedCursorRipple 480ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }
    @keyframes seedCursorRipple {
      0% { transform: scale(0.6); opacity: 0.9; }
      100% { transform: scale(3.2); opacity: 0; }
    }
    ${CANVAS_SELECTION_CSS}
    .ref-badge { position: fixed; pointer-events: none; background: #111827; color: #fde047; font-size: 10px; font-weight: 700; padding: 1px 4px; border-radius: 4px; border: 1px solid #facc15; line-height: 1.2; }
  \`;
  shadow.appendChild(style);

  // 1. Borderless Lumno edge swell-in canvas
  const waveCanvas = document.createElement('canvas');
  waveCanvas.className = 'lumno-canvas';
  shadow.appendChild(waveCanvas);
  const waveCtx = waveCanvas.getContext('2d');

  // 2. Collaborative AI cursor ("小黑" pointer)
  const rippleLayer = document.createElement('div');
  shadow.appendChild(rippleLayer);

  const aiCursorEl = document.createElement('div');
  aiCursorEl.className = 'ai-cursor';
  aiCursorEl.innerHTML = \`
    <svg class="ai-cursor-arrow" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M5.6 7.4C4.9 5.5 6.8 3.9 8.7 4.7L24.5 11.4C26.6 12.3 26.5 15.3 24.3 16.0L18.4 17.9C17.8 18.1 17.3 18.6 17.1 19.2L15.1 25.2C14.3 27.4 11.2 27.4 10.4 25.2L5.6 7.4Z"
            fill="currentColor" stroke="#ffffff" stroke-width="4.8" stroke-linejoin="round" stroke-linecap="round" paint-order="stroke fill" />
    </svg>
    <div class="ai-cursor-pill">小黑</div>
  \`;
  const aiCursorArrow = aiCursorEl.querySelector('.ai-cursor-arrow');
  const aiCursorPill = aiCursorEl.querySelector('.ai-cursor-pill');
  shadow.appendChild(aiCursorEl);

  // 3. Shared Workbench-identical canvas selection overlay containers
  const selectedBoxesHost = document.createElement('div');
  shadow.appendChild(selectedBoxesHost);

  const hoverBox = document.createElement('div');
  hoverBox.id = 'wb-hover-box';
  hoverBox.className = 'wb-ov-box wb-hover-box';
  const hoverTag = document.createElement('span');
  hoverTag.className = 'wb-ov-tag';
  hoverBox.appendChild(hoverTag);
  shadow.appendChild(hoverBox);

  const marqueeBox = document.createElement('div');
  marqueeBox.id = 'wb-marquee-box';
  marqueeBox.className = 'wb-ov-box wb-marquee-box';
  shadow.appendChild(marqueeBox);

  const pinsHost = document.createElement('div');
  shadow.appendChild(pinsHost);

  const badgesLayer = document.createElement('div');
  shadow.appendChild(badgesLayer);

  let currentState = {
    mode: 'idle',
    glowPreset: 'aurora',
    glowWaveSeq: 0,
    annotations: [],
    activeAnnotationId: null,
    annotationsHidden: false,
    agentActivity: { runId: null, stepLabel: '', stepCount: 0, paused: false, status: 'idle', cursor: null },
    handover: null,
  };

  let cursorStyleEl = null;
  const setPageSelectCursor = (enabled) => {
    if (enabled) {
      if (!cursorStyleEl) {
        cursorStyleEl = document.createElement('style');
        cursorStyleEl.setAttribute('data-motusai-select-cursor', '1');
        cursorStyleEl.textContent = 'html, html * { cursor: crosshair !important; user-select: none !important; }';
        (document.head || document.documentElement).appendChild(cursorStyleEl);
      }
    } else if (cursorStyleEl) {
      cursorStyleEl.remove();
      cursorStyleEl = null;
    }
  };

  ${CANVAS_SELECTION_ENGINE_JS}

  const selectionEngine = createCanvasSelectionEngine({
    getScopeRoot: () => document.body || document.documentElement,
    isIgnoredElement: (el) => el === host || Boolean(host.contains(el)),
    hoverBox,
    hoverTag,
    marqueeBox,
    selectedBoxesHost,
    pinsHost,
    toggleDocumentSelectClass: setPageSelectCursor,
    shouldIgnoreEvent: (e) => Boolean(e.composedPath && e.composedPath().includes(host)),
    onElementSelected: (selection) => {
      emit({ type: 'annotation.selected', selection });
    },
    onSelectModeChanged: (enabled) => {
      if (!enabled) emit({ type: 'annotation.exit' });
    },
    onSelectionCleared: () => {
      emit({ type: 'annotation.clear' });
    },
    onSelectionsRects: (rects) => {
      emit({ type: 'annotation.rects', rects });
    },
    onPinClick: (id, anchor, rect) => {
      emit({ type: 'annotation.focus', id, anchor, rect });
    },
  });

  // Lumno wave animation state
  let lastWaveSeq = -1;
  let waveRafId = 0;

  const resizeWaveCanvas = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    if (waveCanvas.width !== Math.round(w * dpr) || waveCanvas.height !== Math.round(h * dpr)) {
      waveCanvas.width = Math.round(w * dpr);
      waveCanvas.height = Math.round(h * dpr);
    }
    return { w, h, dpr };
  };

  const clearWaveCanvas = () => {
    if (waveRafId) {
      cancelAnimationFrame(waveRafId);
      waveRafId = 0;
    }
    if (waveCtx) {
      waveCtx.setTransform(1, 0, 0, 1, 0, 0);
      waveCtx.clearRect(0, 0, waveCanvas.width, waveCanvas.height);
    }
  };

  const drawEdgeGlowSpot = (ctx, cx, cy, rx, ry, rgb, alpha) => {
    if (alpha <= 0.002) return;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / Math.max(1, rx));
    const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
    grad.addColorStop(0, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + alpha.toFixed(4) + ')');
    grad.addColorStop(0.52, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',' + (alpha * 0.42).toFixed(4) + ')');
    grad.addColorStop(1, 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const triggerLumnoWave = (presetName) => {
    if (!waveCtx) return;
    clearWaveCanvas();
    const palette = GLOW_PALETTES[presetName] || GLOW_PALETTES.aurora;
    const isDark = detectDarkPage();
    const colors = isDark ? palette.dark : palette.light;
    const startTs = performance.now();
    const duration = 2200;

    const frame = (now) => {
      const u = Math.min(1, (now - startTs) / duration);
      const { w, h, dpr } = resizeWaveCanvas();
      waveCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      waveCtx.clearRect(0, 0, w, h);

      const fadeIn = Math.min(1, u / 0.16);
      const fadeOut = u > 0.62 ? Math.max(0, 1 - (u - 0.62) / 0.38) : 1;
      const env = fadeIn * fadeIn * (3 - 2 * fadeIn) * fadeOut * fadeOut;

      if (env > 0.003) {
        waveCtx.globalCompositeOperation = isDark ? 'screen' : 'source-over';
        const baseAlpha = isDark ? 0.46 : 0.24;
        const maxEdge = Math.max(w, h);
        const swell = Math.sin(u * Math.PI);
        const radiusBase = maxEdge * (0.14 + 0.18 * swell);

        const spots = [
          { cx: w * (0.12 + 0.32 * u), cy: -h * 0.04, rx: radiusBase * 1.35, ry: h * (0.16 + 0.12 * swell), color: colors[0] },
          { cx: w * (0.88 - 0.28 * u), cy: -h * 0.03, rx: radiusBase * 1.25, ry: h * (0.15 + 0.11 * swell), color: colors[1] },
          { cx: w * 1.03, cy: h * (0.18 + 0.56 * u), rx: w * (0.14 + 0.1 * swell), ry: radiusBase * 1.2, color: colors[2] },
          { cx: w * (0.85 - 0.55 * u), cy: h * 1.03, rx: radiusBase * 1.35, ry: h * (0.16 + 0.12 * swell), color: colors[3] },
          { cx: -w * 0.03, cy: h * (0.82 - 0.56 * u), rx: w * (0.14 + 0.1 * swell), ry: radiusBase * 1.2, color: colors[1] },
          { cx: w * (0.2 + 0.48 * u), cy: h * 1.04, rx: radiusBase * 1.2, ry: h * (0.14 + 0.1 * swell), color: colors[0] },
        ];

        for (const spot of spots) {
          drawEdgeGlowSpot(waveCtx, spot.cx, spot.cy, spot.rx, spot.ry, spot.color, baseAlpha * env);
        }

        // Preserve clean luminous interior center
        waveCtx.save();
        waveCtx.globalCompositeOperation = 'destination-out';
        const innerRx = w * 0.44;
        const innerRy = h * 0.42;
        waveCtx.translate(w / 2, h / 2);
        waveCtx.scale(1, innerRy / Math.max(1, innerRx));
        const maskGrad = waveCtx.createRadialGradient(0, 0, innerRx * 0.35, 0, 0, innerRx);
        maskGrad.addColorStop(0, 'rgba(0,0,0,0.92)');
        maskGrad.addColorStop(0.7, 'rgba(0,0,0,0.45)');
        maskGrad.addColorStop(1, 'rgba(0,0,0,0)');
        waveCtx.fillStyle = maskGrad;
        waveCtx.beginPath();
        waveCtx.arc(0, 0, innerRx, 0, Math.PI * 2);
        waveCtx.fill();
        waveCtx.restore();
      }

      if (u < 1) {
        waveRafId = requestAnimationFrame(frame);
      } else {
        clearWaveCanvas();
      }
    };

    waveRafId = requestAnimationFrame(frame);
  };

  // Collaborative AI cursor controller
  let lastCursorSeq = -1;
  let cursorInitialized = false;
  let pressTimer = 0;

  const spawnClickRipple = (x, y, color) => {
    const rip = document.createElement('div');
    rip.className = 'ai-cursor-ripple';
    rip.style.left = x + 'px';
    rip.style.top = y + 'px';
    rip.style.setProperty('--ripple-color', color);
    rippleLayer.appendChild(rip);
    setTimeout(() => rip.remove(), 520);
  };

  const renderAiCursor = () => {
    const palette = GLOW_PALETTES[currentState.glowPreset] || GLOW_PALETTES.aurora;
    aiCursorArrow.style.color = palette.cursor;
    aiCursorPill.style.background = palette.cursor;

    const active = currentState.mode === 'agent_driving';
    if (!active) {
      aiCursorEl.classList.remove('visible', 'pressing');
      cursorInitialized = false;
      return;
    }

    const cursor = currentState.agentActivity && currentState.agentActivity.cursor;
    const vw = window.innerWidth || 1000;
    const vh = window.innerHeight || 700;
    let tx = Math.round(vw * 0.58);
    let ty = Math.round(vh * 0.48);

    if (cursor && typeof cursor.x === 'number' && typeof cursor.y === 'number') {
      tx = Math.max(8, Math.min(vw - 24, cursor.x));
      ty = Math.max(8, Math.min(vh - 24, cursor.y));
    }

    if (!cursorInitialized) {
      const prevTransition = aiCursorEl.style.transition;
      aiCursorEl.style.transition = 'none';
      aiCursorEl.style.transform = 'translate3d(' + Math.round(vw * 0.52) + 'px,' + Math.round(vh - 70) + 'px,0)';
      void aiCursorEl.offsetWidth;
      aiCursorEl.style.transition = prevTransition;
      cursorInitialized = true;
    }

    aiCursorEl.classList.add('visible');
    aiCursorEl.style.transform = 'translate3d(' + (tx - 6) + 'px,' + (ty - 5) + 'px,0)';
    aiCursorPill.textContent = (cursor && cursor.label) ? cursor.label : '小黑';

    if (cursor && cursor.seq !== lastCursorSeq) {
      lastCursorSeq = cursor.seq;
      if (cursor.action === 'click' || cursor.action === 'type') {
        clearTimeout(pressTimer);
        aiCursorEl.classList.add('pressing');
        spawnClickRipple(tx, ty, palette.cursor);
        pressTimer = setTimeout(() => aiCursorEl.classList.remove('pressing'), 180);
      }
    }
  };

  const isPasswordField = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const tag = el.tagName;
    if (tag !== 'INPUT') return false;
    const type = String(el.type || '').toLowerCase();
    const ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
    const name = String(el.getAttribute('name') || '').toLowerCase();
    return type === 'password' || ac.includes('password') || /(^|[_-])(pass|pwd|password)($|[_-])/.test(name);
  };

  const inferSemanticRole = (el) => {
    const explicit = el.getAttribute && el.getAttribute('role');
    if (explicit) return explicit.toLowerCase();
    const tag = (el.tagName || '').toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      const t = String(el.type || 'text').toLowerCase();
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      if (t === 'submit' || t === 'button') return 'button';
      return 'textbox';
    }
    return tag;
  };

  const normalizeLabelText = (raw, maxLen = 48) => {
    const cleaned = String(raw || '')
      .replace(/[\\r\\n\\t]+/g, '\\n')
      .split('\\n')
      .map((line) => line.replace(/\\s+/g, ' ').trim())
      .filter((line) => line.length > 0);
    if (cleaned.length === 0) return '';
    return cleaned[0].slice(0, maxLen);
  };

  const inferSemanticName = (el) => {
    if (!el || el.nodeType !== 1) return '';
    const aria = (el.getAttribute('aria-label') || '').trim();
    if (aria) return normalizeLabelText(aria, 60);
    const labelledBy = (el.getAttribute('aria-labelledby') || '').trim();
    if (labelledBy) {
      const parts = labelledBy
        .split(/\\s+/)
        .map((id) => {
          const refEl = document.getElementById(id);
          return refEl ? (refEl.innerText || refEl.textContent || '').trim() : '';
        })
        .filter(Boolean);
      if (parts.length > 0) return normalizeLabelText(parts.join(' '), 60);
    }
    if (el.id) {
      try {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        const lblText = (lbl && lbl.innerText ? lbl.innerText : '').trim();
        if (lblText) return normalizeLabelText(lblText, 60);
      } catch {}
    }
    const parentLabel = el.closest && el.closest('label');
    if (parentLabel && parentLabel !== el) {
      const parentLabelText = normalizeLabelText(parentLabel.innerText || parentLabel.textContent || '', 60);
      if (parentLabelText) return parentLabelText;
    }
    const placeholder = (el.getAttribute('placeholder') || '').trim();
    if (placeholder) return normalizeLabelText(placeholder, 60);
    const title = (el.getAttribute('title') || '').trim();
    if (title) return normalizeLabelText(title, 60);
    const alt = (el.getAttribute('alt') || '').trim();
    if (alt) return normalizeLabelText(alt, 60);
    if (el.tagName === 'INPUT') {
      const t = String(el.type || '').toLowerCase();
      if ((t === 'button' || t === 'submit' || t === 'reset') && el.value) {
        return normalizeLabelText(el.value, 60);
      }
    }
    const heading = el.querySelector && el.querySelector('h1, h2, h3, h4, h5, h6');
    if (heading) {
      const hText = normalizeLabelText(heading.innerText || heading.textContent || '', 48);
      if (hText) return hText;
    }
    const directText = normalizeLabelText(el.innerText || el.textContent || '', 48);
    if (directText) return directText;
    const innerImg = el.querySelector && el.querySelector('img[alt]:not([alt=""])');
    if (innerImg) {
      const imgAlt = normalizeLabelText(innerImg.getAttribute('alt') || '', 48);
      if (imgAlt) return imgAlt;
    }
    const innerAria = el.querySelector && el.querySelector('[aria-label]:not([aria-label=""])');
    if (innerAria) {
      const ia = normalizeLabelText(innerAria.getAttribute('aria-label') || '', 48);
      if (ia) return ia;
    }
    const svgTitle = el.querySelector && el.querySelector('svg title');
    if (svgTitle) {
      const st = normalizeLabelText(svgTitle.textContent || '', 48);
      if (st) return st;
    }
    return '';
  };

  const resolveRecordingTarget = (rawTarget) => {
    const semantic = rawTarget.closest(
      'button, a, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], input, select, textarea, label, summary',
    );
    if (semantic) return semantic;
    // Walk up a few levels for clickable cards / icon wrappers (CSS cursor:pointer inherits!)
    const maxW = (window.innerWidth || 1280) * 0.85;
    const maxH = (window.innerHeight || 800) * 0.65;
    const hasHeadingOrText = (el) => {
      if (!el || el.nodeType !== 1) return false;
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'svg' || tag === 'path' || tag === 'rect' || tag === 'circle' || tag === 'g') return false;
      if (el.querySelector && el.querySelector('h1, h2, h3, h4, h5, h6')) return true;
      return Boolean(normalizeLabelText(el.innerText || '', 48));
    };
    let cur = rawTarget;
    let bestCard = null;
    let bestNamed = inferSemanticName(rawTarget) ? rawTarget : null;
    for (let depth = 0; depth < 4 && cur && cur.parentElement && cur.parentElement !== document.body; depth++) {
      const parent = cur.parentElement;
      const r = parent.getBoundingClientRect ? parent.getBoundingClientRect() : null;
      if (!r || r.width > maxW || r.height > maxH || (r.width < 1 && r.height < 1)) break;
      const headingCount = parent.querySelectorAll ? parent.querySelectorAll('h1, h2, h3, h4, h5, h6').length : 0;
      if (headingCount > 1) break;
      const style = window.getComputedStyle ? window.getComputedStyle(parent) : null;
      const looksInteractive =
        (style && style.cursor === 'pointer') ||
        parent.hasAttribute('tabindex') ||
        parent.hasAttribute('onclick');
      const name = inferSemanticName(parent);
      if (looksInteractive && name) {
        if (!bestCard || (!hasHeadingOrText(bestCard) && hasHeadingOrText(parent))) {
          bestCard = parent;
        }
      }
      if (!bestNamed && name) bestNamed = parent;
      cur = parent;
    }
    return bestCard || bestNamed || rawTarget;
  };

  const captureElementBounds = (el) => {
    if (!el || !el.getBoundingClientRect) return {};
    const r = el.getBoundingClientRect();
    return {
      rect: {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      },
      viewport: {
        width: Math.max(1, Math.round(window.innerWidth || 1280)),
        height: Math.max(1, Math.round(window.innerHeight || 800)),
      },
    };
  };

  // Recording mode ("带我做一遍") click handler
  window.addEventListener('click', (e) => {
    if (e.composedPath && e.composedPath().includes(host)) return;
    if (
      currentState.mode !== 'recording' ||
      !currentState.recording ||
      !currentState.recording.active ||
      currentState.recording.paused
    ) {
      return;
    }
    const rawTarget = e.target && e.target.nodeType === 1 ? e.target : document.elementFromPoint(e.clientX, e.clientY);
    if (!rawTarget || rawTarget === host || rawTarget === document.documentElement || rawTarget === document.body) return;

    const target = resolveRecordingTarget(rawTarget);
    const targetRect = target.getBoundingClientRect ? target.getBoundingClientRect() : null;
    if (
      (target.tagName === 'A' && target.hasAttribute('download') && !e.isTrusted) ||
      (targetRect && targetRect.width < 1 && targetRect.height < 1)
    ) {
      return;
    }
    const semanticName = inferSemanticName(target);
    const rawText = normalizeLabelText(target.innerText || target.textContent || '', 60);
    emit({
      type: 'recording.action',
      action: 'click',
      role: inferSemanticRole(target),
      name: semanticName,
      text: rawText,
      cssSelector: selectionEngine.computeCssSelector(target),
      isPassword: isPasswordField(target),
      ...captureElementBounds(target),
    });
  }, true);

  const emitRecordedFieldValue = (el) => {
    if (
      currentState.mode !== 'recording' ||
      !currentState.recording ||
      !currentState.recording.active ||
      currentState.recording.paused
    ) {
      return;
    }
    if (!el || el.nodeType !== 1) return;
    const tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') return;
    if (tag === 'INPUT' && ['button', 'submit', 'reset', 'hidden', 'file', 'checkbox', 'radio'].includes(String(el.type || '').toLowerCase())) {
      return;
    }
    const pwd = isPasswordField(el);
    if (tag === 'SELECT') {
      const opt = el.options && el.selectedIndex >= 0 ? el.options[el.selectedIndex] : null;
      const val = opt ? (opt.text || opt.value || '').trim() : String(el.value || '');
      emit({
        type: 'recording.action',
        action: 'select',
        role: 'combobox',
        name: inferSemanticName(el),
        cssSelector: selectionEngine.computeCssSelector(el),
        value: val,
        ...captureElementBounds(el),
      });
      return;
    }
    const val = pwd ? '' : String(el.value || '');
    if (!pwd && !val.trim()) return;
    emit({
      type: 'recording.action',
      action: 'fill',
      role: inferSemanticRole(el),
      name: inferSemanticName(el),
      cssSelector: selectionEngine.computeCssSelector(el),
      value: val,
      isPassword: pwd,
      ...captureElementBounds(el),
    });
  };

  document.addEventListener('change', (e) => {
    if (e.composedPath && e.composedPath().includes(host)) return;
    emitRecordedFieldValue(e.target);
  }, true);

  document.addEventListener('blur', (e) => {
    if (e.composedPath && e.composedPath().includes(host)) return;
    emitRecordedFieldValue(e.target);
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.composedPath && e.composedPath().includes(host)) return;
    if (e.key === 'Escape' && !e.isComposing) {
      if (selectionEngine.handleEscapeKey()) {
        e.preventDefault();
        return;
      }
    }
    if (
      e.key === 'Enter' &&
      !e.isComposing &&
      currentState.mode === 'recording' &&
      currentState.recording &&
      currentState.recording.active &&
      !currentState.recording.paused
    ) {
      const el = e.target;
      if (el && el.nodeType === 1 && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA')) {
        emitRecordedFieldValue(el);
        emit({
          type: 'recording.action',
          action: 'press_key',
          role: inferSemanticRole(el),
          name: inferSemanticName(el),
          cssSelector: selectionEngine.computeCssSelector(el),
          key: 'Enter',
          ...captureElementBounds(el),
        });
      }
    }
  }, true);

  window.addEventListener('resize', () => { resizeWaveCanvas(); }, { passive: true });

  // Detect manual login form submission in isolated world so Main can offer "Save password" safely.
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!form || form.tagName !== 'FORM') return;
    const passEl = form.querySelector('input[type="password"]');
    if (!passEl || !passEl.value) return;
    const userEl = form.querySelector('input[type="email"], input[type="tel"], input[type="text"], input:not([type])');
    const username = (userEl && userEl.value ? userEl.value : '').trim();
    const password = String(passEl.value || '');
    if (!password) return;
    emit({
      type: 'credentials.submitted',
      url: window.location.href,
      username,
      password,
    });
  }, true);

  window.__motusaiSeedOverlayController = {
    update(nextState) {
      currentState = nextState;

      selectionEngine.setSelectMode(currentState.mode === 'annotating');
      selectionEngine.syncSelections(
        currentState.annotations || [],
        currentState.activeAnnotationId || null,
        Boolean(currentState.annotationsHidden),
      );

      if (typeof currentState.glowWaveSeq === 'number' && currentState.glowWaveSeq > 0 && currentState.glowWaveSeq !== lastWaveSeq) {
        lastWaveSeq = currentState.glowWaveSeq;
        triggerLumnoWave(currentState.glowPreset || 'aurora');
      }

      renderAiCursor();
    },
    focusSelection(annotationId) {
      return selectionEngine.focusSelection(annotationId);
    },
    setRefBadges(items) {
      badgesLayer.innerHTML = '';
      if (!Array.isArray(items)) return;
      for (const item of items) {
        if (!item?.rect) continue;
        const badge = document.createElement('div');
        badge.className = 'ref-badge';
        badge.textContent = item.ref;
        badge.style.left = Math.max(0, item.rect.x) + 'px';
        badge.style.top = Math.max(0, item.rect.y) + 'px';
        badgesLayer.appendChild(badge);
      }
    },
  };
  return true;
})()`;

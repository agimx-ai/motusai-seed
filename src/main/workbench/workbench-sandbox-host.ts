import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, type Session } from 'electron';
import type { WorkbenchPublishedBundle } from '../../shared/workbench';
import { WORKBENCH_DRAW_ENGINE_CSS, WORKBENCH_DRAW_ENGINE_SCRIPT } from './workbench-draw-engine.js';
import { WORKBENCH_SANDBOX_CSP, WORKBENCH_SANDBOX_IMPORTMAP_JSON } from './workbench-sandbox-csp.js';

const ALLOWED_RUNTIME_FILES = new Set([
  'react.js',
  'react-jsx-runtime.js',
  'react-dom.js',
  'react-dom-client.js',
  'lucide-react.js',
  'zod.js',
  'i18next.js',
  'react-i18next.js',
  'workbench-sdk.js',
  'workbench-ui.js',
  'base.css',
]);

/**
 * Normalize section mount-state text by collapsing whitespace and masking volatile
 * numbers/dates/amounts so unchanged sections with async data updates do not re-trigger drawing.
 */
export function normalizeSectionSignatureText(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\d[\d,.:/%-]*/g, '#')
    .slice(0, 220);
}

/**
 * Compare current synchronous mount-state section signatures against the previous mount
 * signatures and return only newly added or structurally changed section keys.
 */
export function diffSectionFingerprints(
  prevMap: ReadonlyMap<string, string>,
  nextEntries: ReadonlyArray<{ key: string; signature: string }>,
): string[] {
  const changed: string[] = [];
  for (const entry of nextEntries) {
    const prevSig = prevMap.get(entry.key);
    if (prevSig === undefined || prevSig !== entry.signature) {
      changed.push(entry.key);
    }
  }
  return changed;
}

export function getWorkbenchSandboxIndexHtml(): string {
  return SANDBOX_INDEX_HTML;
}

export function getWorkbenchSandboxBootstrapJs(): string {
  return SANDBOX_BOOTSTRAP_JS;
}

const SANDBOX_INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="${WORKBENCH_SANDBOX_CSP}" />
  <meta name="referrer" content="no-referrer" />
  <title>MotusAI Seed Workbench Sandbox</title>
  <link rel="stylesheet" href="seed-workbench://sandbox/runtime/base.css" />
  <style id="workbench-host-tokens"></style>
  <style id="workbench-theme-css"></style>
  <style id="workbench-app-css"></style>
  <style id="seed-workbench-overlay-css">
    :root {
      --wb-select: #007aff;
      --wb-select-fg: #ffffff;
      --wb-scrollbar-idle: rgba(15, 23, 42, 0.18);
      --wb-scrollbar: rgba(15, 23, 42, 0.26);
      --wb-scrollbar-hover: rgba(15, 23, 42, 0.42);
      --wb-scrollbar-active: rgba(15, 23, 42, 0.56);
    }
    :root.dark,
    :root[data-theme='dark'] {
      --wb-select: #0a84ff;
      --wb-select-fg: #ffffff;
      --wb-scrollbar-idle: rgba(255, 255, 255, 0.22);
      --wb-scrollbar: rgba(255, 255, 255, 0.28);
      --wb-scrollbar-hover: rgba(255, 255, 255, 0.42);
      --wb-scrollbar-active: rgba(255, 255, 255, 0.56);
    }
    *::-webkit-scrollbar {
      width: 12px;
      height: 12px;
    }
    *::-webkit-scrollbar-button {
      display: none;
      width: 0;
      height: 0;
    }
    *::-webkit-scrollbar-track,
    *::-webkit-scrollbar-corner {
      background: transparent;
    }
    *::-webkit-scrollbar-thumb {
      min-width: 36px;
      min-height: 36px;
      border: 3px solid transparent;
      border-radius: 999px;
      background-color: var(--wb-scrollbar-idle);
      background-clip: content-box;
    }
    *:hover::-webkit-scrollbar-thumb {
      background-color: var(--wb-scrollbar);
    }
    *::-webkit-scrollbar-thumb:hover {
      background-color: var(--wb-scrollbar-hover);
    }
    *::-webkit-scrollbar-thumb:active {
      background-color: var(--wb-scrollbar-active);
    }
    #root {
      padding-bottom: 84px;
    }
    #seed-workbench-overlay {
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483640;
      overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    html.wb-select-mode,
    html.wb-select-mode * {
      cursor: crosshair !important;
      user-select: none !important;
    }
    .wb-ov-box {
      position: fixed;
      top: 0;
      left: 0;
      pointer-events: none;
      border-radius: 8px;
      opacity: 0;
      box-sizing: border-box;
      transition:
        transform 110ms cubic-bezier(0.22, 1, 0.36, 1),
        width 110ms cubic-bezier(0.22, 1, 0.36, 1),
        height 110ms cubic-bezier(0.22, 1, 0.36, 1),
        opacity 140ms ease;
    }
    #wb-hover-box {
      border: 1.5px solid var(--wb-select, #007aff);
      background: color-mix(in srgb, var(--wb-select, #007aff) 8%, transparent);
    }
    .wb-selected-item {
      border: 2px solid var(--wb-select, #007aff);
      background: color-mix(in srgb, var(--wb-select, #007aff) 6%, transparent);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--wb-select, #007aff) 14%, transparent);
    }
    .wb-selected-item.wb-selected-active {
      background: color-mix(in srgb, var(--wb-select, #007aff) 10%, transparent);
      box-shadow: 0 0 0 4px color-mix(in srgb, var(--wb-select, #007aff) 24%, transparent);
    }
    .wb-corner-dot {
      position: absolute;
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #ffffff;
      border: 1.5px solid var(--wb-select, #007aff);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18);
    }
    .wb-corner-dot.tl { top: -4px; left: -4px; }
    .wb-corner-dot.tr { top: -4px; right: -4px; }
    .wb-corner-dot.bl { bottom: -4px; left: -4px; }
    .wb-corner-dot.br { bottom: -4px; right: -4px; }

    #wb-marquee-box {
      border: 1.5px dashed var(--wb-select, #007aff);
      background: color-mix(in srgb, var(--wb-select, #007aff) 11%, transparent);
      transition: none;
    }
    .wb-ov-tag {
      position: absolute;
      left: 0;
      top: -24px;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      max-width: 240px;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--wb-select, #007aff);
      color: var(--wb-select-fg, #ffffff);
      font-size: 11px;
      font-weight: 500;
      line-height: 1.35;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      box-shadow: 0 4px 12px rgba(0, 122, 255, 0.28);
    }
    .wb-ov-tag.inside-top {
      top: 6px;
      left: 6px;
    }
    .wb-ai-spotlight {
      border: 1.5px solid color-mix(in srgb, var(--wb-cursor-color, var(--wb-select, #007aff)) 85%, transparent);
      background: color-mix(in srgb, var(--wb-cursor-color, var(--wb-select, #007aff)) 7%, transparent);
      box-shadow: 0 0 0 4px color-mix(in srgb, var(--wb-cursor-color, var(--wb-select, #007aff)) 15%, transparent);
      overflow: hidden;
      transition:
        transform 520ms cubic-bezier(0.22, 1, 0.36, 1),
        width 520ms cubic-bezier(0.22, 1, 0.36, 1),
        height 520ms cubic-bezier(0.22, 1, 0.36, 1),
        opacity 240ms ease,
        border-color 240ms ease,
        box-shadow 240ms ease;
    }
    .wb-ai-spotlight::after {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(
        110deg,
        transparent 25%,
        color-mix(in srgb, var(--wb-cursor-color, var(--wb-select, #007aff)) 20%, transparent) 50%,
        transparent 75%
      );
      transform: translateX(-100%);
      animation: wb-shimmer 1.7s ease-in-out infinite;
    }
    .wb-ai-spotlight.wb-done {
      border-color: #10b981;
      background: rgba(16, 185, 129, 0.08);
      box-shadow: 0 0 0 5px rgba(16, 185, 129, 0.18);
    }
    .wb-ai-spotlight.wb-done::after {
      animation: none;
      opacity: 0;
    }
    @keyframes wb-shimmer {
      0% { transform: translateX(-100%); }
      100% { transform: translateX(100%); }
    }
    .wb-ai-cursor {
      position: fixed;
      top: 0;
      left: 0;
      opacity: 0;
      pointer-events: none;
      will-change: transform, opacity;
      transition:
        transform 640ms cubic-bezier(0.22, 1, 0.36, 1),
        opacity 220ms ease;
    }
    .wb-ai-cursor-inner {
      position: relative;
      display: inline-flex;
      align-items: flex-start;
    }
    .wb-ai-cursor svg {
      width: 22px;
      height: 22px;
      filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.24));
      transform: translate(-2px, -2px);
    }
    .wb-ai-badge {
      margin-left: 4px;
      margin-top: 14px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 240px;
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--wb-cursor-color, var(--wb-select, #007aff));
      color: var(--wb-select-fg, #ffffff);
      font-size: 11.5px;
      font-weight: 500;
      line-height: 1.2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      box-shadow: 0 8px 22px -4px rgba(0, 0, 0, 0.26);
      transition: background-color 220ms ease;
    }
    .wb-ai-badge.wb-done {
      background: #10b981;
      color: #ffffff;
    }
    .wb-ai-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: currentColor;
      flex-shrink: 0;
      animation: wb-pulse 1.2s ease-in-out infinite;
    }
    .wb-ai-badge.wb-done .wb-ai-dot {
      animation: none;
    }
    @keyframes wb-pulse {
      0%, 100% { opacity: 0.35; transform: scale(0.85); }
      50% { opacity: 1; transform: scale(1.15); }
    }
    .wb-ai-ripple {
      position: fixed;
      top: 0;
      left: 0;
      width: 26px;
      height: 26px;
      margin-left: -13px;
      margin-top: -13px;
      border-radius: 999px;
      border: 2px solid var(--wb-cursor-color, var(--wb-select, #007aff));
      opacity: 0;
      pointer-events: none;
    }
    .wb-ai-ripple.wb-ring {
      animation: wb-ripple-ring 560ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    @keyframes wb-ripple-ring {
      0% { opacity: 0.78; transform: translate(var(--rx), var(--ry)) scale(0.35); }
      100% { opacity: 0; transform: translate(var(--rx), var(--ry)) scale(1.85); }
    }
    @keyframes wb-section-grow {
      0% {
        opacity: 0.25;
        transform: translateY(10px);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--wb-select, #007aff) 38%, transparent);
      }
      60% {
        opacity: 1;
        transform: translateY(0);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--wb-select, #007aff) 18%, transparent);
      }
      100% {
        opacity: 1;
        transform: translateY(0);
        box-shadow: 0 0 0 0 transparent;
      }
    }
    .wb-section-enter {
      border-radius: 12px;
      animation: wb-section-grow 520ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    @media (prefers-reduced-motion: reduce) {
      .wb-ov-box,
      .wb-ai-spotlight,
      .wb-ai-cursor {
        transition-duration: 1ms !important;
      }
      .wb-ai-spotlight::after,
      .wb-ai-dot,
      .wb-ai-ripple.wb-ring,
      .wb-section-enter {
        animation: none !important;
      }
    }
    ${WORKBENCH_DRAW_ENGINE_CSS}
  </style>
  <script type="importmap">${WORKBENCH_SANDBOX_IMPORTMAP_JSON}</script>
</head>
<body>
  <div id="root"></div>
  <div id="wb-draw-stage" aria-hidden="true">
    <svg id="wb-draw-svg" xmlns="http://www.w3.org/2000/svg"></svg>
    <div id="wb-draw-pens"></div>
  </div>
  <div id="seed-workbench-overlay" aria-hidden="true">
    <div id="wb-ai-spotlights"></div>
    <div id="wb-hover-box" class="wb-ov-box"><span id="wb-hover-tag" class="wb-ov-tag"></span></div>
    <div id="wb-selected-boxes"></div>
    <div id="wb-marquee-box" class="wb-ov-box"></div>
    <div id="wb-ai-cursors"></div>
  </div>
  <script type="module" src="seed-workbench://sandbox/bootstrap.js"></script>
</body>
</html>
`;

const SANDBOX_BOOTSTRAP_JS = `
    import React from 'react';
    import { flushSync } from 'react-dom';
    import { createRoot } from 'react-dom/client';

    class WorkbenchErrorBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { error: null };
      }
      static getDerivedStateFromError(error) {
        return { error };
      }
      componentDidUpdate(prevProps) {
        if (this.state.error && (prevProps.bundleHash !== this.props.bundleHash || prevProps.appId !== this.props.appId)) {
          this.setState({ error: null });
        }
      }
      componentDidCatch(error) {
        recordConsoleError('error-boundary', error?.message || String(error), error?.stack || '');
        window.parent.postMessage({
          channel: 'seed-workbench:runtime-error',
          appId: this.props.appId,
          source: this.props.source || 'published',
          message: error?.message || String(error),
          stack: error?.stack || '',
        }, '*');
      }
      render() {
        if (this.state.error) {
          return React.createElement('div', {
            'data-wb-error-boundary': 'true',
            style: { padding: '24px', maxWidth: '640px', margin: '32px auto', border: '1px solid var(--border)', borderRadius: '12px', background: 'var(--card)' }
          },
            React.createElement('h3', { style: { margin: '0 0 8px', fontSize: '15px', color: 'var(--danger)' } }, '微应用渲染出错'),
            React.createElement('pre', { style: { margin: '0 0 16px', fontSize: '12px', whiteSpace: 'pre-wrap', color: 'var(--muted-foreground)' } }, String(this.state.error?.message || this.state.error)),
            React.createElement('div', { style: { display: 'flex', gap: '8px' } },
              React.createElement('button', {
                type: 'button',
                onClick: () =>
                  window.parent.postMessage(
                    {
                      channel: 'seed-workbench:action',
                      action: 'auto-fix',
                      appId: this.props.appId,
                      source: this.props.source || 'published',
                      error: {
                        message: String(this.state.error?.message || this.state.error || ''),
                        stack: String(this.state.error?.stack || ''),
                      },
                    },
                    '*',
                  ),
                style: { padding: '6px 12px', borderRadius: '8px', border: 'none', background: 'var(--primary)', color: 'var(--primary-foreground)', cursor: 'pointer', fontSize: '12px' }
              }, '让 Agent 自动修复'),
              React.createElement('button', {
                type: 'button',
                onClick: () => window.parent.postMessage({ channel: 'seed-workbench:action', action: 'rollback', appId: this.props.appId }, '*'),
                style: { padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--border)', background: 'transparent', color: 'var(--foreground)', cursor: 'pointer', fontSize: '12px' }
              }, '回滚上一版本')
            )
          );
        }
        return this.props.children;
      }
    }

    const rootEl = document.getElementById('root');
    const root = createRoot(rootEl);
    let activeAppId = '';
    let activeBundleHash = '';
    let activeBundleSource = 'published';
    let hostVisible = true;
    window.__seedWorkbenchVisible = true;

    const recentConsoleErrors = [];
    const recentConsoleWarnings = [];
    let uncaughtErrorCount = 0;

    function formatConsoleArg(arg) {
      if (arg instanceof Error) return arg.message || String(arg);
      if (typeof arg === 'string') return arg;
      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    }

    function pushRuntimeLog(target, entry, maxLen) {
      target.push(entry);
      if (target.length > maxLen) target.splice(0, target.length - maxLen);
    }

    function recordConsoleError(source, message, stack) {
      const text = String(message || '').replace(/\\s+/g, ' ').trim().slice(0, 400);
      if (!text) return;
      if (source !== 'console') uncaughtErrorCount += 1;
      pushRuntimeLog(
        recentConsoleErrors,
        {
          source,
          message: text,
          ...(stack ? { stack: String(stack).slice(0, 400) } : {}),
          at: new Date().toISOString(),
        },
        20,
      );
    }

    function resetRuntimeTelemetry() {
      recentConsoleErrors.length = 0;
      recentConsoleWarnings.length = 0;
      uncaughtErrorCount = 0;
    }

    const origConsoleError = console.error.bind(console);
    console.error = (...args) => {
      recordConsoleError('console', args.map(formatConsoleArg).join(' '));
      return origConsoleError(...args);
    };

    const origConsoleWarn = console.warn.bind(console);
    console.warn = (...args) => {
      const text = args.map(formatConsoleArg).join(' ').replace(/\\s+/g, ' ').trim().slice(0, 300);
      if (text) {
        pushRuntimeLog(
          recentConsoleWarnings,
          { source: 'console', message: text, at: new Date().toISOString() },
          10,
        );
      }
      return origConsoleWarn(...args);
    };

    // =========================================================================
    // Visual Canvas Inspector (Element Pick + Drag Region) & Adaptive Multi-Cursor AI
    // =========================================================================
    const overlayEl = document.getElementById('seed-workbench-overlay');
    const hoverBox = document.getElementById('wb-hover-box');
    const hoverTag = document.getElementById('wb-hover-tag');
    const selectedBoxesHost = document.getElementById('wb-selected-boxes');
    const marqueeBox = document.getElementById('wb-marquee-box');
    const aiSpotlightsHost = document.getElementById('wb-ai-spotlights');
    const aiCursorsHost = document.getElementById('wb-ai-cursors');
    const drawStageEl = document.getElementById('wb-draw-stage');
    const drawSvgEl = document.getElementById('wb-draw-svg');
    const drawPensEl = document.getElementById('wb-draw-pens');

    ${WORKBENCH_DRAW_ENGINE_SCRIPT}

    function hideStaticAiSlots() {
      for (const slot of aiSlots) hideAiSlot(slot);
    }

    const drawEngine = createWorkbenchDrawEngine({
      rootEl,
      stageEl: drawStageEl,
      svgEl: drawSvgEl,
      pensHostEl: drawPensEl,
      onBeforeStart: () => {
        hideStaticAiSlots();
      },
      onAllDone: () => {
        if (aiActivity?.phase === 'done') {
          if (!userScrolledManually && lastAutoScrolledEl) {
            try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch {}
          }
          renderAllAiCursors(aiActivity, true, false);
          window.setTimeout(() => {
            if (aiActivity?.phase === 'done') renderAllAiCursors(aiActivity, false, false);
          }, 420);
          clearAiTimers();
          aiDoneTimer = window.setTimeout(() => {
            hideAiOverlay();
            lastChangedSectionEls = [];
          }, 1700);
        } else if (aiActivity?.active) {
          renderAllAiCursors(aiActivity, false, false);
        }
      },
    });

    const AI_CURSOR_COLORS = ['#007aff', '#8b5cf6', '#0ea5e9'];
    const AI_CURSOR_DARK_COLORS = ['#0a84ff', '#a78bfa', '#38bdf8'];
    const MAX_AI_CURSORS = 3;

    // Pre-create a lightweight 3-slot cursor + spotlight + ripple pool for zero DOM thrash
    const aiSlots = Array.from({ length: MAX_AI_CURSORS }, (_, idx) => {
      const spotlight = document.createElement('div');
      spotlight.className = 'wb-ov-box wb-ai-spotlight';
      aiSpotlightsHost?.appendChild(spotlight);

      const ripple = document.createElement('div');
      ripple.className = 'wb-ai-ripple';
      aiCursorsHost?.appendChild(ripple);

      const cursor = document.createElement('div');
      cursor.className = 'wb-ai-cursor';
      cursor.setAttribute('data-wb-cursor-slot', String(idx));
      cursor.innerHTML =
        '<div class="wb-ai-cursor-inner">' +
        '<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<path d="M4.5 3.5L19.5 11.2L12.6 13.4L9.8 20.2L4.5 3.5Z" fill="var(--wb-cursor-color, #007aff)" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>' +
        '</svg>' +
        '<div class="wb-ai-badge"><span class="wb-ai-dot"></span><span class="wb-ai-badge-text">AI</span></div>' +
        '</div>';
      aiCursorsHost?.appendChild(cursor);

      return {
        spotlight,
        ripple,
        cursor,
        badge: cursor.querySelector('.wb-ai-badge'),
        badgeText: cursor.querySelector('.wb-ai-badge-text'),
        path: cursor.querySelector('path'),
      };
    });

    let selectMode = false;
    let hoveredElement = null;
    let selectedStates = []; // [{ id, mode, selector, rect, baseRect, scrollOrigin, label, anchor }]
    let activeSelectionId = null;
    const selectedBoxMap = new Map();
    let dragOrigin = null;
    let isDraggingMarquee = false;
    let suppressClickUntil = 0;
    let selectionSyncRaf = 0;

    let aiActivity = { active: false, phase: 'idle', label: '' };
    let aiDoneTimer = null;
    let aiLastSeq = -1;
    let userScrolledManually = false;
    let lastAutoScrolledEl = null;
    let lastChangedSectionEls = [];
    const sectionFingerprints = new Map();
    let hostShortcuts = [];
    let hostPlatform = '';

    function resolveIframePlatform() {
      if (hostPlatform === 'darwin' || hostPlatform === 'win32' || hostPlatform === 'linux') {
        return hostPlatform;
      }
      const ua = (navigator.platform || '') + ' ' + (navigator.userAgent || '');
      if (/Mac|iPhone|iPad|iPod/i.test(ua)) return 'darwin';
      if (/Win/i.test(ua)) return 'win32';
      return 'linux';
    }

    function normalizeIframeShortcutEvent(event) {
      const MODIFIER_KEYS = new Set([
        'Shift', 'ShiftLeft', 'ShiftRight',
        'Control', 'ControlLeft', 'ControlRight',
        'Alt', 'AltLeft', 'AltRight',
        'Meta', 'MetaLeft', 'MetaRight',
        'OS', 'CapsLock', 'NumLock', 'ScrollLock',
      ]);
      const PUNCT = {
        Comma: ',', Period: '.', Slash: '/', Backslash: '\\\\',
        Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
        Minus: '-', Equal: '=', Backquote: '\`',
        Enter: 'Enter', Backspace: 'Backspace', Delete: 'Delete', Tab: 'Tab',
        ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
      };
      const code = event.code || '';
      if (MODIFIER_KEYS.has(event.key) || MODIFIER_KEYS.has(code)) return null;
      let base = '';
      if (code === 'Space' || event.key === ' ' || event.key === 'Spacebar') base = 'Space';
      else if (/^Key[A-Z]$/.test(code)) base = code.slice(3);
      else if (/^Digit[0-9]$/.test(code)) base = code.slice(5);
      else if (/^Numpad[0-9]$/.test(code)) base = code.slice(6);
      else if (/^F([1-9]|1[0-2])$/.test(code)) base = code;
      else if (PUNCT[code]) base = PUNCT[code];
      else if (event.key && event.key.length === 1) base = event.key.toUpperCase();
      if (!base) return null;
      const isMac = resolveIframePlatform() === 'darwin';
      const mod = isMac ? Boolean(event.metaKey) : Boolean(event.ctrlKey);
      const ctrl = isMac ? Boolean(event.ctrlKey) : false;
      const alt = Boolean(event.altKey);
      const superMod = isMac ? false : Boolean(event.metaKey);
      const shift = Boolean(event.shiftKey);
      if (!mod && !ctrl && !alt && !superMod && !/^F([1-9]|1[0-2])$/.test(base)) return null;
      const parts = [];
      if (mod) parts.push('Mod');
      if (ctrl) parts.push('Ctrl');
      if (alt) parts.push('Alt');
      if (superMod) parts.push('Super');
      if (shift) parts.push('Shift');
      parts.push(base);
      return parts.join('+');
    }

    // Respect user scroll intent: the moment the user scrolls manually, stop auto-following
    window.addEventListener('wheel', () => {
      if (aiActivity.active) userScrolledManually = true;
    }, { passive: true });
    window.addEventListener('touchmove', () => {
      if (aiActivity.active) userScrolledManually = true;
    }, { passive: true });
    window.addEventListener('keydown', (e) => {
      if (aiActivity.active && ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Space', 'Home', 'End'].includes(e.key)) {
        userScrolledManually = true;
      }
    });

    function clampRect(rect) {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const x = Math.max(0, Math.min(vw, rect.left ?? rect.x ?? 0));
      const y = Math.max(0, Math.min(vh, rect.top ?? rect.y ?? 0));
      const w = Math.max(4, Math.min(vw - x, rect.width ?? 0));
      const h = Math.max(4, Math.min(vh - y, rect.height ?? 0));
      return { x, y, width: w, height: h, viewportWidth: vw, viewportHeight: vh };
    }

    function positionBox(boxEl, tagEl, rect, tagText) {
      if (!boxEl || !rect || rect.width < 2 || rect.height < 2) {
        if (boxEl) boxEl.style.opacity = '0';
        return;
      }
      boxEl.style.transform = \`translate3d(\${Math.round(rect.x)}px, \${Math.round(rect.y)}px, 0)\`;
      boxEl.style.width = \`\${Math.round(rect.width)}px\`;
      boxEl.style.height = \`\${Math.round(rect.height)}px\`;
      boxEl.style.opacity = '1';
      if (tagEl && typeof tagText === 'string') {
        tagEl.textContent = tagText;
        tagEl.classList.toggle('inside-top', rect.y < 30);
      }
    }

    function hideBox(boxEl) {
      if (boxEl) boxEl.style.opacity = '0';
    }

    function isInspectableElement(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el === document.documentElement || el === document.body || el === rootEl) return false;
      if (overlayEl && overlayEl.contains(el)) return false;
      if (!rootEl || !rootEl.contains(el)) return false;
      const r = el.getBoundingClientRect();
      if (r.width < 6 || r.height < 6) return false;
      return true;
    }

    function computeCssSelector(el) {
      if (!el || el.nodeType !== 1) return '';
      if (el.id) return '#' + CSS.escape(el.id);
      const testId = el.getAttribute('data-testid');
      if (testId) return \`[data-testid="\${testId.replace(/"/g, '\\\\"')}"]\`;
      const parts = [];
      let cur = el;
      while (cur && cur.nodeType === 1 && cur !== rootEl && cur !== document.body && parts.length < 6) {
        const tag = cur.tagName.toLowerCase();
        if (cur.id) {
          parts.unshift('#' + CSS.escape(cur.id));
          break;
        }
        const parent = cur.parentElement;
        if (!parent) {
          parts.unshift(tag);
          break;
        }
        const sameTagSiblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (sameTagSiblings.length > 1) {
          const idx = sameTagSiblings.indexOf(cur) + 1;
          parts.unshift(\`\${tag}:nth-of-type(\${idx})\`);
        } else {
          parts.unshift(tag);
        }
        cur = parent;
      }
      return parts.join(' > ');
    }

    function cleanText(text, maxLen = 120) {
      return String(text || '').replace(/\\s+/g, ' ').trim().slice(0, maxLen);
    }

    function findNearbyHeading(el) {
      let cur = el;
      for (let depth = 0; cur && cur !== rootEl && depth < 5; depth++) {
        const heading = cur.querySelector?.('h1, h2, h3, h4');
        if (heading && heading !== el) {
          const t = cleanText(heading.textContent, 48);
          if (t) return t;
        }
        let sib = cur.previousElementSibling;
        while (sib) {
          if (/^H[1-4]$/.test(sib.tagName)) {
            const t = cleanText(sib.textContent, 48);
            if (t) return t;
          }
          sib = sib.previousElementSibling;
        }
        cur = cur.parentElement;
      }
      return undefined;
    }

    function describeElementLabel(el) {
      const aria = cleanText(el.getAttribute('aria-label'), 28);
      if (aria) return aria;
      const placeholder = cleanText(el.getAttribute('placeholder'), 28);
      if (placeholder) return placeholder;
      const directText = cleanText(el.innerText || el.textContent, 28);
      if (directText) return directText;
      const heading = el.querySelector?.('h1, h2, h3, h4');
      if (heading) {
        const hText = cleanText(heading.textContent, 28);
        if (hText) return hText;
      }
      return el.tagName.toLowerCase();
    }

    function sanitizeHtmlSnippet(el) {
      try {
        const clone = el.cloneNode(true);
        clone.querySelectorAll?.('svg').forEach((s) => {
          s.innerHTML = '';
        });
        const raw = (clone.outerHTML || '').replace(/\\s+/g, ' ').trim();
        return raw.length > 360 ? raw.slice(0, 360) + '…' : raw;
      } catch {
        return '';
      }
    }

    function buildElementSelection(el) {
      const rect = clampRect(el.getBoundingClientRect());
      const tagName = el.tagName.toLowerCase();
      const label = describeElementLabel(el);
      const className = typeof el.className === 'string' ? cleanText(el.className, 160) : '';
      return {
        mode: 'element',
        label,
        selector: computeCssSelector(el),
        tagName,
        textSnippet: cleanText(el.innerText || el.textContent, 120),
        className,
        rect,
        htmlSnippet: sanitizeHtmlSnippet(el),
        nearbyHeading: findNearbyHeading(el),
      };
    }

    function buildRegionSelection(x1, y1, x2, y2) {
      const left = Math.min(x1, x2);
      const top = Math.min(y1, y2);
      const width = Math.abs(x2 - x1);
      const height = Math.abs(y2 - y1);
      const rect = clampRect({ left, top, width, height });
      const right = left + width;
      const bottom = top + height;

      const candidates = rootEl
        ? Array.from(rootEl.querySelectorAll('h1, h2, h3, h4, button, a, input, select, textarea, table, form, section, article, [role="button"], [role="region"]'))
        : [];
      const inside = [];
      for (const el of candidates) {
        if (!isInspectableElement(el)) continue;
        const r = el.getBoundingClientRect();
        const overlapX = Math.max(0, Math.min(right, r.right) - Math.max(left, r.left));
        const overlapY = Math.max(0, Math.min(bottom, r.bottom) - Math.max(top, r.top));
        if (overlapX * overlapY > Math.min(r.width * r.height, width * height) * 0.2) {
          const desc = \`\${el.tagName.toLowerCase()}: \${describeElementLabel(el)}\`;
          if (!inside.includes(desc)) inside.push(desc);
          if (inside.length >= 8) break;
        }
      }
      const label = inside.length
        ? \`区域 · \${inside[0].split(': ')[1] || inside[0]}\`
        : \`画布区域 (\${Math.round(rect.width)}×\${Math.round(rect.height)})\`;
      return {
        mode: 'region',
        label,
        selector: '',
        tagName: 'region',
        textSnippet: inside.join(' | ').slice(0, 140),
        className: '',
        rect,
        htmlSnippet: '',
        childSummary: inside,
      };
    }

    function ensureSelectedBoxEl(id) {
      let box = selectedBoxMap.get(id);
      if (!box && selectedBoxesHost) {
        box = document.createElement('div');
        box.className = 'wb-ov-box wb-selected-item';
        selectedBoxesHost.appendChild(box);
        selectedBoxMap.set(id, box);
      }
      return box;
    }

    function computeStateLiveRect(state) {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      if (state.mode === 'element' && state.selector) {
        try {
          const el = rootEl?.querySelector(state.selector);
          if (el && isInspectableElement(el)) {
            const raw = el.getBoundingClientRect();
            const visible = raw.width >= 2 && raw.height >= 2 && raw.bottom > 4 && raw.top < vh - 4 && raw.right > 4 && raw.left < vw - 4;
            const rect = clampRect(raw);
            state.rect = rect;
            return { rect, visible };
          }
        } catch {
          // Fall back to scroll-adjusted rect
        }
      }
      if (state.baseRect && state.scrollOrigin) {
        const dx = state.scrollOrigin.x - window.scrollX;
        const dy = state.scrollOrigin.y - window.scrollY;
        const shiftedLeft = state.baseRect.x + dx;
        const shiftedTop = state.baseRect.y + dy;
        const visible =
          shiftedTop + state.baseRect.height > 4 &&
          shiftedTop < vh - 4 &&
          shiftedLeft + state.baseRect.width > 4 &&
          shiftedLeft < vw - 4;
        const rect = clampRect({
          left: shiftedLeft,
          top: shiftedTop,
          width: state.baseRect.width,
          height: state.baseRect.height,
        });
        state.rect = rect;
        return { rect, visible };
      }
      return { rect: state.rect, visible: Boolean(state.rect) };
    }

    function refreshSelectedOverlay(notifyHost = false) {
      const activeIds = new Set();
      const updatedRects = [];
      for (const state of selectedStates) {
        if (!state || !state.id) continue;
        activeIds.add(state.id);
        const box = ensureSelectedBoxEl(state.id);
        const { rect, visible } = computeStateLiveRect(state);
        if (box) {
          box.classList.toggle('wb-selected-active', state.id === activeSelectionId);
          if (visible && rect) {
            positionBox(box, null, rect);
          } else {
            hideBox(box);
          }
        }
        if (notifyHost && rect) {
          updatedRects.push({ id: state.id, rect, visible });
        }
      }
      for (const [id, box] of selectedBoxMap.entries()) {
        if (!activeIds.has(id)) {
          box.remove();
          selectedBoxMap.delete(id);
        }
      }
      if (notifyHost && updatedRects.length > 0) {
        window.parent.postMessage({ channel: 'seed-workbench:selections-rects', rects: updatedRects }, '*');
      }
    }

    function scheduleSelectedOverlaySync() {
      if (selectedStates.length === 0 || selectionSyncRaf) return;
      selectionSyncRaf = window.requestAnimationFrame(() => {
        selectionSyncRaf = 0;
        refreshSelectedOverlay(true);
      });
    }

    window.addEventListener('scroll', scheduleSelectedOverlaySync, true);
    window.addEventListener('resize', scheduleSelectedOverlaySync);

    function setSelectMode(enabled) {
      selectMode = Boolean(enabled);
      document.documentElement.classList.toggle('wb-select-mode', selectMode);
      if (!selectMode) {
        hoveredElement = null;
        dragOrigin = null;
        isDraggingMarquee = false;
        hideBox(hoverBox);
        hideBox(marqueeBox);
      }
    }

    function pickElementAt(clientX, clientY) {
      const els = document.elementsFromPoint(clientX, clientY);
      for (const el of els) {
        if (isInspectableElement(el)) return el;
      }
      return null;
    }

    window.addEventListener('pointermove', (event) => {
      if (!selectMode) return;
      if (dragOrigin) {
        const dx = event.clientX - dragOrigin.x;
        const dy = event.clientY - dragOrigin.y;
        if (Math.hypot(dx, dy) > 8) {
          isDraggingMarquee = true;
          hideBox(hoverBox);
          const rect = clampRect({
            left: Math.min(dragOrigin.x, event.clientX),
            top: Math.min(dragOrigin.y, event.clientY),
            width: Math.abs(dx),
            height: Math.abs(dy),
          });
          positionBox(marqueeBox, null, rect);
          return;
        }
      }
      const el = pickElementAt(event.clientX, event.clientY);
      hoveredElement = el;
      if (el) {
        const rect = clampRect(el.getBoundingClientRect());
        const tag = el.tagName.toLowerCase();
        const label = describeElementLabel(el);
        positionBox(hoverBox, hoverTag, rect, label === tag ? tag : \`\${tag} · \${label}\`);
      } else {
        hideBox(hoverBox);
      }
    }, true);

    window.addEventListener('pointerdown', (event) => {
      if (!selectMode || event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      dragOrigin = { x: event.clientX, y: event.clientY };
      isDraggingMarquee = false;
    }, true);

    window.addEventListener('pointerup', (event) => {
      if (!selectMode || !dragOrigin) return;
      event.preventDefault();
      event.stopPropagation();
      suppressClickUntil = Date.now() + 250;
      const origin = dragOrigin;
      const dragged = isDraggingMarquee;
      dragOrigin = null;
      isDraggingMarquee = false;
      hideBox(marqueeBox);
      hideBox(hoverBox);

      let selection = null;
      if (dragged && Math.abs(event.clientX - origin.x) >= 16 && Math.abs(event.clientY - origin.y) >= 16) {
        selection = buildRegionSelection(origin.x, origin.y, event.clientX, event.clientY);
        selection.anchor = {
          x: Math.round(selection.rect.x + Math.min(selection.rect.width - 12, Math.max(16, selection.rect.width * 0.25))),
          y: Math.round(selection.rect.y + Math.min(selection.rect.height - 12, Math.max(16, selection.rect.height * 0.35))),
        };
      } else {
        const el = pickElementAt(event.clientX, event.clientY) || hoveredElement;
        if (el) {
          selection = buildElementSelection(el);
          selection.anchor = { x: Math.round(event.clientX), y: Math.round(event.clientY) };
        }
      }

      if (selection) {
        window.parent.postMessage({ channel: 'seed-workbench:element-selected', selection }, '*');
      }
    }, true);

    window.addEventListener('click', (event) => {
      if (selectMode || Date.now() < suppressClickUntil) {
        event.preventDefault();
        event.stopPropagation();
      }
    }, true);

    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if (selectMode) {
          setSelectMode(false);
          window.parent.postMessage({ channel: 'seed-workbench:select-mode-changed', enabled: false }, '*');
          return;
        } else if (!activeSelectionId && selectedStates.length > 0) {
          window.parent.postMessage({ channel: 'seed-workbench:selection-cleared' }, '*');
          return;
        }
      }
      if (!event.repeat && hostShortcuts.length > 0) {
        const normalized = normalizeIframeShortcutEvent(event);
        if (normalized && hostShortcuts.includes(normalized)) {
          event.preventDefault();
          event.stopPropagation();
          window.parent.postMessage({
            channel: 'seed-workbench:shortcut',
            key: event.key,
            code: event.code,
            metaKey: event.metaKey,
            ctrlKey: event.ctrlKey,
            altKey: event.altKey,
            shiftKey: event.shiftKey,
            repeat: event.repeat,
          }, '*');
        }
      }
    });

    // =========================================================================
    // Live AI Ghost Cursor & Spotlight Choreography
    // =========================================================================
    function collectCanvasLandmarks(includeOffscreen = false) {
      if (!rootEl) return [];
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const maxArea = vw * vh * 0.72;
      const sectionNodes = Array.from(rootEl.querySelectorAll('[data-section]'));
      const otherNodes = Array.from(
        rootEl.querySelectorAll('header, section, article, form, table, button, h1, h2, h3, [class*="card"], [class*="rounded-xl"], [class*="rounded-2xl"]')
      );
      const seen = new Set();
      const nodes = [...sectionNodes, ...otherNodes].filter((el) => {
        if (seen.has(el)) return false;
        seen.add(el);
        return true;
      });
      const picked = [];
      for (const el of nodes) {
        if (!isInspectableElement(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 36 || r.height < 22) continue;
        if (r.width * r.height > maxArea) continue;
        if (!includeOffscreen && (r.bottom < 0 || r.top > vh)) continue;
        picked.push(el);
        if (picked.length >= 48) break;
      }
      return picked;
    }

    const SECTION_STEM_CN = [
      [/overview|banner|hero/, '核心概览'],
      [/metric|kpi|stat|summary/, '核心指标'],
      [/portfolio|project|progress/, '项目进度'],
      [/milestone|timeline|roadmap/, '关键里程碑'],
      [/deliver|release|ship/, '交付进度'],
      [/activity|feed|recent|log|event/, '近期动态'],
      [/task|todo|ledger|table|list/, '任务台账'],
      [/risk|alert|issue|bug/, '风险预警'],
      [/chart|trend|analytic/, '趋势分析'],
      [/filter|toolbar|search/, '筛选工具栏'],
      [/form|editor|create/, '表单区'],
      [/detail|preview/, '详情区'],
    ];

    function translateSectionName(raw) {
      const lower = String(raw || '').toLowerCase();
      for (const [pattern, cn] of SECTION_STEM_CN) {
        if (pattern.test(lower)) return cn;
      }
      return '';
    }

    function extractReadableSectionLabel(el, fallbackLabel) {
      if (!el) return fallbackLabel || 'AI';
      // Preserve explicit user-target or done labels (e.g. "AI · 已完成更新 ✓", "AI · 正在修改「按钮」…")
      if (fallbackLabel && (fallbackLabel.includes('✓') || fallbackLabel.includes('「'))) {
        return fallbackLabel;
      }
      const isCodeyFallback =
        !fallbackLabel ||
        /AI\s*·\s*[A-Za-z][A-Za-z0-9_./-]+/.test(fallbackLabel) ||
        fallbackLabel.includes('.tsx') ||
        fallbackLabel.includes('.ts');
      if (!isCodeyFallback) return fallbackLabel;

      const explicitTitle = el.getAttribute('data-section-title') || el.getAttribute('aria-label') || '';
      if (explicitTitle.trim().length >= 2 && explicitTitle.trim().length <= 16) {
        return \`AI · \${explicitTitle.trim()}\`;
      }
      const heading = el.querySelector('h1, h2, h3, [data-slot="card-title"], legend, caption');
      const headingText = (heading?.innerText || '').trim().split(/\\n/)[0]?.trim() || '';
      if (headingText.length >= 2 && headingText.length <= 16) {
        return \`AI · \${headingText}\`;
      }
      // Extract real Chinese section name from Stage 1 stub text like "正在构建「项目进度」…"
      const stubMatch = (el.innerText || '').match(/「([^」]{2,14})」/);
      if (stubMatch?.[1]) {
        return \`AI · 正在构建「\${stubMatch[1]}」\`;
      }
      const mapped = translateSectionName(el.getAttribute('data-section') || fallbackLabel);
      if (mapped) return \`AI · \${mapped}\`;
      return fallbackLabel || 'AI';
    }

    function maybeAutoScrollToElement(el) {
      if (!el || userScrolledManually || selectMode) return false;
      if (lastAutoScrolledEl === el) return false;
      const r = el.getBoundingClientRect();
      const vh = Math.max(1, window.innerHeight);
      // Scroll smoothly ONLY if the real target element is clipped/below the fold or above viewport
      const isOutOfView = r.top > vh - 150 || r.bottom < 72 || (r.bottom > vh - 86 && r.top > 110);
      if (isOutOfView) {
        lastAutoScrolledEl = el;
        try {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return true;
        } catch {
          return false;
        }
      }
      return false;
    }

    function collectTrackableBlocks() {
      if (!rootEl) return [];
      const explicit = Array.from(rootEl.querySelectorAll('[data-section]'));
      if (explicit.length > 0) return explicit;
      const topChild = rootEl.firstElementChild;
      if (topChild && topChild.children && topChild.children.length > 1) {
        return Array.from(topChild.children);
      }
      return Array.from(rootEl.children);
    }

    function normalizeSectionSignatureText(raw) {
      return String(raw || '')
        .trim()
        .replace(/\\s+/g, ' ')
        .replace(/\\d[\\d,.:/%-]*/g, '#')
        .slice(0, 220);
    }

    function computeSectionMountSignature(el) {
      if (!el) return '';
      const rawText = (el.innerText || el.textContent || '').trim();
      if (rawText.includes('正在构建')) {
        return 'stub:' + normalizeSectionSignatureText(rawText).slice(0, 120);
      }
      const explicitTitle = (el.getAttribute('data-section-title') || '').trim();
      const headings = Array.from(el.querySelectorAll('h1, h2, h3, [data-slot="card-title"], legend, caption'))
        .slice(0, 6)
        .map((node) => normalizeSectionSignatureText(node.innerText || node.textContent || ''))
        .filter(Boolean)
        .join('|');
      const controlCounts =
        'b' + el.querySelectorAll('button').length +
        ':i' + el.querySelectorAll('input,select,textarea').length +
        ':t' + el.querySelectorAll('table').length +
        ':s' + el.querySelectorAll('svg').length;
      const directShape = Array.from(el.children || [])
        .slice(0, 8)
        .map((c) => c.tagName + ':' + (c.children ? c.children.length : 0))
        .join(',');
      const normText = normalizeSectionSignatureText(rawText);
      return ['real', explicitTitle, headings, controlCounts, directShape, normText].join('::');
    }

    function collectSectionMountEntries() {
      const entries = [];
      if (!rootEl) return entries;
      const nodes = collectTrackableBlocks();
      nodes.forEach((el, idx) => {
        const key = el.getAttribute('data-section') || \`idx-\${idx}\`;
        entries.push({ key, el, signature: computeSectionMountSignature(el) });
      });
      return entries;
    }

    function detectChangedSectionEntries(prevMap, nextEntries) {
      const changed = [];
      for (const entry of nextEntries) {
        const prevSig = prevMap.get(entry.key);
        if (prevSig === undefined || prevSig !== entry.signature) {
          changed.push(entry.el);
        }
      }
      return changed;
    }

    function matchElementByHintText(hintText, excludedElements) {
      if (!hintText || !rootEl) return null;
      const raw = String(hintText).toLowerCase();
      // Extract meaningful 2+ char CJK sequences or 3+ char Latin words
      const tokens = [];
      const matches = raw.match(/[\\u4e00-\\u9fff]{2,8}|[a-z0-9_-]{3,20}/g) || [];
      for (const m of matches) {
        if (['帮我', '把这', '改成', '修改', '一下', '这个', '当前', '页面', '工作台', '应用', '请把', '调整', 'section', 'component'].includes(m)) continue;
        tokens.push(m);
      }
      if (!tokens.length) return null;

      let bestEl = null;
      let bestScore = 0;
      // Search including offscreen [data-section] elements so auto-scroll can smoothly follow below-the-fold HMR updates!
      const landmarks = collectCanvasLandmarks(true);
      for (const el of landmarks) {
        if (excludedElements && excludedElements.has(el)) continue;
        const dataSec = (el.getAttribute('data-section') || '').toLowerCase();
        const hay = ((el.innerText || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('placeholder') || '') + ' ' + dataSec + ' ' + (el.tagName || '')).toLowerCase();
        if (!hay.trim()) continue;
        let score = 0;
        for (const tok of tokens) {
          if (dataSec && (dataSec === tok || dataSec.includes(tok) || tok.includes(dataSec))) {
            score += tok.length * 3;
          } else if (hay.includes(tok)) {
            score += tok.length;
          }
        }
        if (score > bestScore) {
          bestScore = score;
          bestEl = el;
        }
      }
      return bestScore >= 2 ? bestEl : null;
    }

    function triggerSlotRipple(slot, x, y, accentColor) {
      if (!slot?.ripple) return;
      slot.ripple.style.setProperty('--wb-cursor-color', accentColor);
      slot.ripple.style.setProperty('--rx', \`\${Math.round(x)}px\`);
      slot.ripple.style.setProperty('--ry', \`\${Math.round(y)}px\`);
      slot.ripple.classList.remove('wb-ring');
      void slot.ripple.offsetWidth;
      slot.ripple.classList.add('wb-ring');
    }

    function positionAiSlot(slot, rect, label, accentColor, isDone, withRipple, slotIndex) {
      if (!slot || !rect || rect.width <= 4 || rect.height <= 4) {
        hideAiSlot(slot);
        return;
      }
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);

      slot.spotlight.style.setProperty('--wb-cursor-color', accentColor);
      slot.cursor.style.setProperty('--wb-cursor-color', accentColor);
      if (slot.path) slot.path.setAttribute('fill', isDone ? '#10b981' : accentColor);

      positionBox(slot.spotlight, null, rect);
      slot.spotlight.classList.toggle('wb-done', Boolean(isDone));

      const xBias = slotIndex === 0 ? 0.68 : slotIndex === 1 ? 0.36 : 0.56;
      const rawX = rect.x + Math.min(rect.width * xBias, rect.width - 14);
      const rawY = rect.y + Math.min(rect.height * 0.52, rect.height - 10);
      const x = Math.max(24, Math.min(vw - 190, rawX));
      const y = Math.max(24, Math.min(vh - 64, rawY));

      slot.cursor.style.transform = \`translate3d(\${Math.round(x)}px, \${Math.round(y)}px, 0)\`;
      slot.cursor.style.opacity = '1';
      slot.badge?.classList.toggle('wb-done', Boolean(isDone));
      if (slot.badgeText) slot.badgeText.textContent = label || 'AI';
      if (withRipple) triggerSlotRipple(slot, x, y, isDone ? '#10b981' : accentColor);
    }

    function hideAiSlot(slot) {
      if (!slot) return;
      slot.cursor.style.opacity = '0';
      hideBox(slot.spotlight);
      slot.spotlight.classList.remove('wb-done');
      slot.badge?.classList.remove('wb-done');
    }

    function normalizeAiCursors(activity) {
      const isDark = document.documentElement.classList.contains('dark');
      const isDone = activity.phase === 'done';
      if (Array.isArray(activity.cursors) && activity.cursors.length > 0) {
        return activity.cursors.slice(0, MAX_AI_CURSORS).map((c, idx) => ({
          id: c.id || \`cursor-\${idx}\`,
          label: isDone ? (c.done === false ? c.label : (activity.label || '已完成更新 ✓')) : (c.label || activity.label || 'AI'),
          color: (isDark ? c.darkColor : c.color) || (isDark ? AI_CURSOR_DARK_COLORS[idx] : AI_CURSOR_COLORS[idx]),
          targetSelector: c.targetSelector || (idx === 0 ? activity.targetSelector : undefined),
          targetRect: c.targetRect || (idx === 0 ? activity.targetRect : undefined),
          hintText: c.hintText || (idx === 0 ? activity.hintText : undefined),
          done: Boolean(isDone || c.done),
        }));
      }
      return [{
        id: 'primary',
        label: isDone ? (activity.label || '已完成更新 ✓') : (activity.label || 'AI'),
        color: isDark ? AI_CURSOR_DARK_COLORS[0] : AI_CURSOR_COLORS[0],
        targetSelector: activity.targetSelector,
        targetRect: activity.targetRect,
        hintText: activity.hintText,
        done: isDone,
      }];
    }

    function resolveCursorTarget(cursorSpec, slotIndex, usedElements) {
      const primarySelection = selectedStates[0] || null;
      // 1. Explicit or user-selected element selector (100% real DOM target)
      const selector = cursorSpec.targetSelector || (slotIndex === 0 && primarySelection?.mode === 'element' ? primarySelection.selector : '');
      if (selector && rootEl) {
        try {
          const el = rootEl.querySelector(selector);
          if (el && isInspectableElement(el) && !usedElements.has(el)) {
            usedElements.add(el);
            return { el, rect: clampRect(el.getBoundingClientRect()) };
          }
        } catch {
          // Ignore invalid selector
        }
      }
      // 2. Explicit or user-selected region rect (100% real selection box)
      if (cursorSpec.targetRect && cursorSpec.targetRect.width > 4) {
        return { el: null, rect: clampRect(cursorSpec.targetRect) };
      }
      if (slotIndex === 0 && primarySelection?.rect && primarySelection.rect.width > 4) {
        return { el: null, rect: clampRect(primarySelection.rect) };
      }
      // 3. Real DOM match by [data-section] / file / element text (including offscreen sections for auto-scroll)
      const hinted = matchElementByHintText(cursorSpec.hintText, usedElements);
      if (hinted) {
        usedElements.add(hinted);
        return { el: hinted, rect: clampRect(hinted.getBoundingClientRect()) };
      }
      // 4. Real newly-changed [data-section] element detected directly from the latest staging HMR diff
      const changedCandidate = lastChangedSectionEls.find(
        (el) => el && el.isConnected && isInspectableElement(el) && !usedElements.has(el),
      );
      if (changedCandidate) {
        usedElements.add(changedCandidate);
        return { el: changedCandidate, rect: clampRect(changedCandidate.getBoundingClientRect()) };
      }
      return null;
    }

    function renderAllAiCursors(activity, withRipple, allowAutoScroll = false) {
      if (drawEngine.isActive()) {
        hideStaticAiSlots();
        return;
      }
      const specs = normalizeAiCursors(activity);
      const usedElements = new Set();
      let scrolledThisPass = false;
      for (let i = 0; i < aiSlots.length; i++) {
        const slot = aiSlots[i];
        const spec = specs[i];
        if (!spec) {
          hideAiSlot(slot);
          continue;
        }
        const resolved = resolveCursorTarget(spec, i, usedElements);
        if (!resolved) {
          hideAiSlot(slot);
          continue;
        }
        if (allowAutoScroll && !scrolledThisPass && resolved.el) {
          if (maybeAutoScrollToElement(resolved.el)) {
            scrolledThisPass = true;
            window.setTimeout(() => {
              if (aiActivity.active || aiActivity.phase === 'done') {
                renderAllAiCursors(aiActivity, false, false);
              }
            }, 380);
          }
        }
        const freshRect = resolved.el ? clampRect(resolved.el.getBoundingClientRect()) : resolved.rect;
        // Skip painting a spotlight/cursor if the element is completely outside the viewport after scroll check
        const rawBounds = resolved.el?.getBoundingClientRect();
        if (rawBounds && (rawBounds.bottom < 8 || rawBounds.top > window.innerHeight - 8)) {
          hideAiSlot(slot);
          continue;
        }
        const readableLabel = extractReadableSectionLabel(resolved.el, spec.label);
        positionAiSlot(slot, freshRect, readableLabel, spec.color, spec.done, withRipple, i);
      }
    }

    function clearAiTimers() {
      if (aiDoneTimer) {
        window.clearTimeout(aiDoneTimer);
        aiDoneTimer = null;
      }
    }

    function hideAiOverlay() {
      clearAiTimers();
      drawEngine.finishAll();
      for (const slot of aiSlots) hideAiSlot(slot);
    }

    function applyAiActivity(next) {
      const prevPhase = aiActivity?.phase;
      aiActivity = next || { active: false, phase: 'idle', label: '' };
      clearAiTimers();

      if (aiActivity.phase === 'thinking' && prevPhase !== 'thinking') {
        userScrolledManually = false;
        lastAutoScrolledEl = null;
      }

      if (!aiActivity.active && aiActivity.phase !== 'done') {
        hideAiOverlay();
        return;
      }

      const seqChanged = typeof aiActivity.seq === 'number' && aiActivity.seq !== aiLastSeq;
      if (seqChanged) aiLastSeq = aiActivity.seq;

      if (aiActivity.phase === 'done') {
        // Let any in-flight real-DOM pen drawing wave finish gracefully; onAllDone will show the emerald completion badge.
        if (drawEngine.isActive()) {
          return;
        }
        if (!userScrolledManually && lastAutoScrolledEl) {
          try {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          } catch {
            // Ignore scroll errors
          }
        }
        renderAllAiCursors(aiActivity, true, false);
        window.setTimeout(() => {
          if (aiActivity.phase === 'done') renderAllAiCursors(aiActivity, false, false);
        }, 420);
        aiDoneTimer = window.setTimeout(() => {
          hideAiOverlay();
          lastChangedSectionEls = [];
        }, 1900);
        return;
      }

      renderAllAiCursors(aiActivity, seqChanged, seqChanged);
    }

    window.addEventListener('scroll', () => {
      if (!hostVisible) return;
      refreshSelectedOverlay();
      if (aiActivity.active) {
        renderAllAiCursors(aiActivity, false);
      }
    }, true);

    window.addEventListener('resize', () => {
      if (!hostVisible) return;
      refreshSelectedOverlay();
      if (aiActivity.active) {
        renderAllAiCursors(aiActivity, false);
      }
    });

    window.addEventListener('pointerdown', () => {
      if (!hostVisible) return;
      window.parent.postMessage({ channel: 'seed-workbench:pointerdown' }, '*');
    }, true);

    function applyTheme(theme, tokens, themeCss) {
      const normalized = theme === 'dark' ? 'dark' : 'light';
      document.documentElement.classList.toggle('dark', normalized === 'dark');
      document.documentElement.dataset.theme = normalized;
      document.documentElement.style.colorScheme = normalized;
      const hostTokensEl = document.getElementById('workbench-host-tokens');
      if (hostTokensEl) {
        const declarations = [];
        if (tokens && typeof tokens === 'object') {
          for (const [k, v] of Object.entries(tokens)) {
            if (typeof k === 'string' && /^--[a-zA-Z0-9_-]+$/.test(k) && typeof v === 'string') {
              const safeVal = v.replace(/[{}<>]/g, '').trim();
              if (safeVal) declarations.push(\`\${k}: \${safeVal};\`);
            }
          }
        }
        hostTokensEl.textContent = declarations.length ? \`:root { \${declarations.join(' ')} }\` : '';
      }
      if (typeof themeCss === 'string') {
        const themeCssEl = document.getElementById('workbench-theme-css');
        if (themeCssEl) themeCssEl.textContent = themeCss;
      }
    }

    function applyLocale(locale) {
      const next = typeof locale === 'string' && locale.trim() ? locale.trim() : 'zh-CN';
      if (document.documentElement.getAttribute('lang') !== next) {
        document.documentElement.setAttribute('lang', next);
      }
      window.dispatchEvent(new CustomEvent('seed-workbench:locale-change', { detail: { locale: next } }));
    }

    function applyVisibility(visible) {
      const next = Boolean(visible);
      if (hostVisible === next) return;
      hostVisible = next;
      window.__seedWorkbenchVisible = next;
      if (!next) {
        drawEngine.finishAll();
        hideAiOverlay();
      }
      window.dispatchEvent(new CustomEvent('seed-workbench:visibility-change', { detail: { visible: next } }));
    }

    async function mountBundle(appId, bundleHash, cssText, source = 'published') {
      const normalizedSource = source === 'staging' ? 'staging' : 'published';
      const switchedApp = Boolean(activeAppId && activeAppId !== appId);
      if (!switchedApp && activeAppId === appId && activeBundleHash === bundleHash) {
        if (activeBundleSource === normalizedSource) {
          return;
        }
        if (activeBundleSource === 'staging' && normalizedSource === 'published') {
          activeBundleSource = 'published';
          const styleEl = document.getElementById('workbench-app-css');
          if (styleEl && typeof cssText === 'string') styleEl.textContent = cssText;
          window.parent.postMessage({ channel: 'seed-workbench:mounted', appId, bundleHash, source: 'published' }, '*');
          return;
        }
      }
      if (switchedApp || activeBundleHash !== bundleHash) {
        resetRuntimeTelemetry();
      }
      activeAppId = appId;
      activeBundleSource = normalizedSource;
      if (switchedApp) {
        activeBundleHash = '';
        selectedStates = [];
        activeSelectionId = null;
        refreshSelectedOverlay(false);
        setSelectMode(false);
        hideAiOverlay();
        userScrolledManually = false;
        lastAutoScrolledEl = null;
        lastChangedSectionEls = [];
        sectionFingerprints.clear();
      }
      try {
        const mod = await import(\`seed-workbench://sandbox/apps/\${encodeURIComponent(appId)}/bundle.js?v=\${encodeURIComponent(bundleHash)}&source=\${normalizedSource}\`);
        const AppComponent = mod.default;
        if (typeof AppComponent !== 'function') throw new Error('App.tsx must export a default React component.');
        const styleEl = document.getElementById('workbench-app-css');
        if (styleEl && typeof cssText === 'string') styleEl.textContent = cssText;
        drawEngine.finishAll();
        // Flush synchronously when available so changed sections can be measured & masked before first composite paint
        const renderTree = React.createElement(WorkbenchErrorBoundary, { key: appId, appId, bundleHash, source: normalizedSource },
          React.createElement(AppComponent)
        );
        try {
          if (typeof flushSync === 'function') {
            flushSync(() => { root.render(renderTree); });
          } else {
            root.render(renderTree);
          }
        } catch {
          root.render(renderTree);
        }
        activeBundleHash = bundleHash;
        window.parent.postMessage({ channel: 'seed-workbench:mounted', appId, bundleHash, source: normalizedSource }, '*');

        const nextEntries = collectSectionMountEntries();
        let startedRealDrawing = false;
        if (normalizedSource === 'staging') {
          const prevSigs = Array.from(sectionFingerprints.values());
          const isFirstStructuredMount =
            sectionFingerprints.size === 0 ||
            prevSigs.every((sig) => !sig || sig.startsWith('stub:') || sig.includes('空白画布') || sig.includes('空白个人微应用骨架') || sig.includes('开始描述'));
          const changed = detectChangedSectionEntries(sectionFingerprints, nextEntries);
          if (changed.length > 0) {
            const realChanged = changed.filter((el) => !(el.innerText || '').includes('正在构建'));
            const stubChanged = changed.filter((el) => (el.innerText || '').includes('正在构建'));
            const pool = realChanged.length > 0 ? realChanged : changed;
            // Always draw in natural top-to-bottom reading order; keep cursor focus pool ordered for latest lower section
            lastChangedSectionEls = isFirstStructuredMount ? pool : [...pool].reverse();
            if (isFirstStructuredMount) {
              if (!userScrolledManually) {
                try { window.scrollTo({ top: 0, behavior: 'instant' }); } catch {}
              }
            } else {
              const primaryChanged = pool[pool.length - 1];
              if (primaryChanged) {
                lastAutoScrolledEl = null;
                maybeAutoScrollToElement(primaryChanged);
              }
            }
            if (realChanged.length > 0) {
              startedRealDrawing = drawEngine.animateSections(pool, undefined, stubChanged);
            }
          }
        }
        sectionFingerprints.clear();
        for (const entry of nextEntries) {
          sectionFingerprints.set(entry.key, entry.signature);
        }

        window.requestAnimationFrame(() => {
          refreshSelectedOverlay();
          if (!startedRealDrawing && (aiActivity.active || aiActivity.phase === 'done')) {
            renderAllAiCursors(aiActivity, true, false);
            window.setTimeout(() => {
              if (!drawEngine.isActive() && (aiActivity.active || aiActivity.phase === 'done')) {
                renderAllAiCursors(aiActivity, false, false);
              }
            }, 380);
          }
        });
      } catch (error) {
        activeBundleHash = '';
        recordConsoleError('error', error?.message || String(error), error?.stack || '');
        window.parent.postMessage({
          channel: 'seed-workbench:runtime-error',
          appId,
          source: normalizedSource,
          message: error?.message || String(error),
          stack: error?.stack || '',
        }, '*');
        if (normalizedSource !== 'staging') {
          root.render(
            React.createElement('div', { 'data-wb-error-boundary': 'true', style: { padding: '24px', color: 'var(--danger)', fontSize: '13px' } },
              '加载微应用失败：' + (error?.message || String(error))
            )
          );
        }
      }
    }

    window.addEventListener('error', (event) => {
      const rawMsg = typeof event.message === 'string' ? event.message : '';
      if (/^ResizeObserver loop (completed with undelivered notifications|limit exceeded)/i.test(rawMsg)) {
        event.stopImmediatePropagation?.();
        return;
      }
      recordConsoleError('error', rawMsg || 'Uncaught sandbox error', event.error?.stack || '');
      if (!activeAppId) return;
      window.parent.postMessage({
        channel: 'seed-workbench:runtime-error',
        appId: activeAppId,
        source: activeBundleSource,
        message: rawMsg || 'Uncaught sandbox error',
        stack: event.error?.stack || '',
      }, '*');
    });

    window.addEventListener('unhandledrejection', (event) => {
      const reason = event?.reason;
      const message =
        reason instanceof Error
          ? reason.message || String(reason)
          : typeof reason === 'string'
            ? reason
            : 'Unhandled promise rejection';
      const stack = reason instanceof Error && typeof reason.stack === 'string' ? reason.stack : '';
      recordConsoleError('unhandledrejection', message, stack);
    });

    function isNodeExcludedFromPageInspect(el) {
      if (!el || el.nodeType !== 1) return true;
      if (overlayEl && (overlayEl === el || overlayEl.contains(el))) return true;
      if (drawStageEl && (drawStageEl === el || drawStageEl.contains(el))) return true;
      return false;
    }

    function isElementDisplayed(el) {
      if (isNodeExcludedFromPageInspect(el)) return false;
      try {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        if (parseFloat(style.opacity || '1') <= 0.01) return false;
      } catch {
        // Ignore computed style failure
      }
      return true;
    }

    function roundInspectRect(r) {
      return {
        x: Math.round(r.left ?? r.x ?? 0),
        y: Math.round(r.top ?? r.y ?? 0),
        width: Math.round(r.width ?? 0),
        height: Math.round(r.height ?? 0),
      };
    }

    function isRectWithinViewport(r, vw, vh) {
      return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw;
    }

    function syncCloneForVisualMirror(orig, clone) {
      if (!orig || !clone || orig.nodeType !== 1 || clone.nodeType !== 1) return;
      try {
        const attrs = Array.from(clone.attributes || []);
        for (const attr of attrs) {
          const name = attr.name.toLowerCase();
          if (name.startsWith('on')) {
            clone.removeAttribute(attr.name);
          } else if ((name === 'href' || name === 'src') && /^\\s*javascript:/i.test(attr.value || '')) {
            clone.removeAttribute(attr.name);
          }
        }
      } catch {}

      const tag = orig.tagName;
      if (tag === 'INPUT') {
        try {
          clone.setAttribute('value', orig.value || '');
          if (orig.type === 'checkbox' || orig.type === 'radio') {
            if (orig.checked) clone.setAttribute('checked', '');
            else clone.removeAttribute('checked');
          }
        } catch {}
      } else if (tag === 'TEXTAREA') {
        try {
          clone.textContent = orig.value || '';
        } catch {}
      } else if (tag === 'SELECT') {
        try {
          const origOpts = orig.options || [];
          const cloneOpts = clone.options || [];
          for (let i = 0; i < origOpts.length && i < cloneOpts.length; i++) {
            if (origOpts[i].selected) cloneOpts[i].setAttribute('selected', '');
            else cloneOpts[i].removeAttribute('selected');
          }
        } catch {}
      } else if (tag === 'CANVAS') {
        try {
          const r = orig.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && typeof orig.toDataURL === 'function') {
            const dataUrl = orig.toDataURL('image/png');
            if (dataUrl && dataUrl.startsWith('data:image/')) {
              const img = document.createElement('img');
              const cls = clone.getAttribute('class');
              if (cls) img.setAttribute('class', cls);
              const inlineStyle = clone.getAttribute('style') || '';
              if (inlineStyle) img.setAttribute('style', inlineStyle);
              img.style.width = Math.round(r.width) + 'px';
              img.style.height = Math.round(r.height) + 'px';
              img.src = dataUrl;
              const ariaLabel = clone.getAttribute('aria-label');
              if (ariaLabel) img.setAttribute('alt', ariaLabel);
              if (clone.parentNode) {
                clone.parentNode.replaceChild(img, clone);
              }
              return;
            }
          }
        } catch {}
      }

      if (orig.scrollTop > 0) clone.setAttribute('data-wb-st', String(Math.round(orig.scrollTop)));
      if (orig.scrollLeft > 0) clone.setAttribute('data-wb-sl', String(Math.round(orig.scrollLeft)));

      const origChildren = orig.children || [];
      const cloneChildren = clone.children || [];
      for (let i = 0; i < origChildren.length && i < cloneChildren.length; i++) {
        syncCloneForVisualMirror(origChildren[i], cloneChildren[i]);
      }
    }

    function cloneElementForVisualMirror(el) {
      if (!el || el.nodeType !== 1) return '';
      try {
        const clone = el.cloneNode(true);
        syncCloneForVisualMirror(el, clone);
        clone.querySelectorAll?.('script, style, link, #seed-workbench-overlay, #wb-draw-stage').forEach((n) => n.remove());
        return clone.outerHTML || '';
      } catch {
        return '';
      }
    }

    function serializeSandboxVisualMirror(selector) {
      try {
        const docEl = document.documentElement;
        const vw = Math.max(1, Math.round(window.innerWidth || docEl?.clientWidth || 1024));
        const vh = Math.max(1, Math.round(window.innerHeight || docEl?.clientHeight || 768));
        let scrollX = Math.round(window.scrollX || 0);
        let scrollY = Math.round(window.scrollY || 0);
        let scrolledToTarget = false;

        if (typeof selector === 'string' && selector.trim()) {
          let targetEl = null;
          try {
            targetEl = rootEl?.querySelector(selector.trim()) || document.body.querySelector(selector.trim());
          } catch {
            targetEl = null;
          }
          if (targetEl && !isNodeExcludedFromPageInspect(targetEl)) {
            const r = targetEl.getBoundingClientRect();
            const isOutside = r.top < 0 || r.bottom > vh || r.left < 0 || r.right > vw;
            if (isOutside) {
              const maxScrollX = Math.max(0, (docEl?.scrollWidth || vw) - vw);
              const maxScrollY = Math.max(0, (docEl?.scrollHeight || vh) - vh);
              scrollX = Math.max(0, Math.min(maxScrollX, Math.round(scrollX + r.left + r.width / 2 - vw / 2)));
              scrollY = Math.max(0, Math.min(maxScrollY, Math.round(scrollY + r.top + r.height / 2 - vh / 2)));
              scrolledToTarget = true;
            }
          }
        }

        const htmlClass = docEl?.className || '';
        const htmlStyle = docEl?.getAttribute('style') || '';
        const lang = docEl?.getAttribute('lang') || 'zh-CN';
        const isDark = docEl?.classList?.contains('dark');
        let bgColor = '';
        try {
          const bodyBg = document.body ? window.getComputedStyle(document.body).backgroundColor : '';
          const docBg = docEl ? window.getComputedStyle(docEl).backgroundColor : '';
          const valid = (c) => c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent';
          bgColor = valid(bodyBg) ? bodyBg : valid(docBg) ? docBg : '';
        } catch {}
        if (!bgColor) bgColor = isDark ? '#09090b' : '#ffffff';

        const headStyles = [];
        for (const el of Array.from(document.head?.querySelectorAll('style') || [])) {
          if (el.id === 'seed-workbench-overlay-css') continue;
          const text = el.textContent || '';
          if (text.trim()) headStyles.push(text);
        }

        const rootHtml = rootEl ? cloneElementForVisualMirror(rootEl) : '<div id="root"></div>';
        const portalHtmls = [];
        for (const child of Array.from(document.body?.children || [])) {
          if (!child || child === rootEl || isNodeExcludedFromPageInspect(child)) continue;
          const t = child.tagName;
          if (t === 'SCRIPT' || t === 'STYLE' || t === 'LINK') continue;
          if (!isElementDisplayed(child)) continue;
          const r = child.getBoundingClientRect();
          if (r.width < 2 || r.height < 2) continue;
          const html = cloneElementForVisualMirror(child);
          if (html) portalHtmls.push(html);
        }

        const totalBytes =
          headStyles.reduce((acc, s) => acc + s.length, 0) +
          rootHtml.length +
          portalHtmls.reduce((acc, s) => acc + s.length, 0);
        if (totalBytes > 4_000_000) {
          return null;
        }

        return {
          lang,
          htmlClass,
          htmlStyle,
          bgColor,
          width: vw,
          height: vh,
          scrollX,
          scrollY,
          scrolledToTarget,
          headStyles,
          rootHtml,
          portalHtmls,
        };
      } catch {
        return null;
      }
    }

    function collectPageInspectionSnapshot(selector, scrolledToTarget = false) {
      const docEl = document.documentElement;
      const vw = Math.max(1, window.innerWidth || docEl?.clientWidth || 1);
      const vh = Math.max(1, window.innerHeight || docEl?.clientHeight || 1);
      const clientWidth = Math.max(1, docEl?.clientWidth || vw);
      const scrollWidth = Math.max(clientWidth, docEl?.scrollWidth || vw);
      const scrollHeight = Math.max(vh, docEl?.scrollHeight || vh);
      const overflowPx = Math.max(0, Math.round(scrollWidth - clientWidth));
      const hasHorizontalOverflow = overflowPx > 1;
      const hasErrorBoundary = Boolean(rootEl?.querySelector('[data-wb-error-boundary="true"]'));

      const visibleTextExcerpt = cleanText(rootEl ? (rootEl.innerText || rootEl.textContent) : '', 1800);
      const interactiveOrMediaCount = rootEl
        ? rootEl.querySelectorAll('canvas, svg, img, table, input, button').length
        : 0;
      const isBlank =
        !hasErrorBoundary &&
        (!rootEl || rootEl.childElementCount === 0 || (!visibleTextExcerpt && interactiveOrMediaCount === 0));

      const zeroSizedVisuals = [];
      const charts = [];
      if (rootEl) {
        const visualNodes = Array.from(rootEl.querySelectorAll('canvas, svg'));
        for (const el of visualNodes) {
          if (isNodeExcludedFromPageInspect(el)) continue;
          let style = null;
          try {
            style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
          } catch {}
          const tag = el.tagName.toLowerCase();
          const r = el.getBoundingClientRect();
          const ariaLabel = cleanText(
            el.getAttribute('aria-label') || el.closest('[data-section-title]')?.getAttribute('data-section-title'),
            60,
          );
          const isChartCandidate =
            tag === 'canvas' ||
            el.classList?.contains('recharts-surface') ||
            Boolean(el.closest('[class*="chart" i], [data-chart], [data-section*="chart" i], [role="img"]')) ||
            Boolean(el.getAttribute('aria-label'));

          if ((r.width < 1 || r.height < 1) && isChartCandidate && zeroSizedVisuals.length < 8) {
            zeroSizedVisuals.push({
              tag,
              selector: computeCssSelector(el),
              ...(ariaLabel ? { label: ariaLabel } : {}),
            });
          } else if (
            (tag === 'canvas' && r.width >= 20 && r.height >= 20) ||
            (tag === 'svg' && r.width >= 80 && r.height >= 60)
          ) {
            if (charts.length < 6) {
              charts.push({
                tag,
                width: Math.round(r.width),
                height: Math.round(r.height),
                inViewport: isRectWithinViewport(r, vw, vh),
                ...(ariaLabel || findNearbyHeading(el) ? { label: ariaLabel || findNearbyHeading(el) } : {}),
              });
            }
          }
        }
      }

      const headings = [];
      if (rootEl) {
        for (const el of Array.from(rootEl.querySelectorAll('h1, h2, h3'))) {
          if (!isElementDisplayed(el)) continue;
          const text = cleanText(el.innerText || el.textContent, 80);
          if (!text) continue;
          const r = el.getBoundingClientRect();
          headings.push({
            level: el.tagName.toLowerCase(),
            text,
            inViewport: isRectWithinViewport(r, vw, vh),
          });
          if (headings.length >= 12) break;
        }
      }

      const activeTabs = [];
      if (rootEl) {
        for (const el of Array.from(
          rootEl.querySelectorAll('[role="tab"][aria-selected="true"], [data-state="active"][role="tab"], button[aria-selected="true"]'),
        )) {
          if (!isElementDisplayed(el)) continue;
          const text = cleanText(el.innerText || el.textContent, 40);
          if (text && !activeTabs.includes(text)) activeTabs.push(text);
          if (activeTabs.length >= 6) break;
        }
      }

      const openDialogs = [];
      for (const el of Array.from(document.body.querySelectorAll('[role="dialog"], [role="alertdialog"]'))) {
        if (!isElementDisplayed(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) continue;
        const titleEl = el.querySelector('h1, h2, h3, [data-slot="dialog-title"], [data-slot="alert-dialog-title"]');
        const title = cleanText(titleEl?.textContent || el.getAttribute('aria-label') || 'Dialog', 80);
        const textSnippet = cleanText(el.innerText || el.textContent, 240);
        openDialogs.push({ title, textSnippet });
        if (openDialogs.length >= 3) break;
      }

      const sections = [];
      const trackableBlocks = collectTrackableBlocks();
      for (let idx = 0; idx < trackableBlocks.length && sections.length < 10; idx++) {
        const el = trackableBlocks[idx];
        if (!isElementDisplayed(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        const rawText = cleanText(el.innerText || el.textContent, 260);
        const title =
          cleanText(el.getAttribute('data-section-title'), 80) ||
          cleanText(el.querySelector('h1, h2, h3, [data-slot="card-title"], legend, caption')?.textContent, 80) ||
          cleanText(el.getAttribute('data-section'), 60) ||
          \`section-\${idx + 1}\`;
        sections.push({
          key: el.getAttribute('data-section') || \`idx-\${idx}\`,
          title,
          inViewport: isRectWithinViewport(r, vw, vh),
          rect: roundInspectRect(r),
          textSnippet: rawText,
          isPlaceholderStub: rawText.includes('正在构建'),
        });
      }

      const tables = [];
      for (const table of Array.from(document.body.querySelectorAll('table'))) {
        if (!isElementDisplayed(table)) continue;
        const r = table.getBoundingClientRect();
        if (r.width < 10 || r.height < 10) continue;
        const theadThs = Array.from(table.querySelectorAll('thead th'));
        const fallbackHeaderRow = theadThs.length === 0 ? table.querySelector('tr') : null;
        const headerEls = theadThs.length > 0 ? theadThs : Array.from(fallbackHeaderRow?.querySelectorAll('th') || []);
        const headers = headerEls
          .slice(0, 12)
          .map((cell) => cleanText(cell.innerText || cell.textContent, 40));
        const tbodyRows = Array.from(table.querySelectorAll('tbody tr'));
        const allRows = tbodyRows.length > 0 ? tbodyRows : Array.from(table.querySelectorAll('tr')).slice(headerEls.length > 0 ? 1 : 0);
        const sampleRows = allRows.slice(0, 3).map((row) =>
          Array.from(row.querySelectorAll('td, th'))
            .slice(0, 12)
            .map((cell) => cleanText(cell.innerText || cell.textContent, 40)),
        );
        const nearbyHeading = findNearbyHeading(table);
        tables.push({
          ...(nearbyHeading ? { nearbyHeading } : {}),
          headers,
          visibleRowCount: allRows.length,
          sampleRows,
        });
        if (tables.length >= 5) break;
      }

      const emptyStates = [];
      if (rootEl) {
        const emptyPattern = /暂无数据|暂无记录|没有匹配|暂无内容|No data|No results|Empty/i;
        for (const el of Array.from(
          rootEl.querySelectorAll('[data-empty], [data-slot="empty"], [class*="empty" i], p, div'),
        )) {
          if (!isElementDisplayed(el)) continue;
          if (el.children.length > 3) continue;
          const text = cleanText(el.innerText || el.textContent, 120);
          if (!text) continue;
          const hasEmptyAttr = el.hasAttribute('data-empty') || el.getAttribute('data-slot') === 'empty';
          if (hasEmptyAttr || emptyPattern.test(text)) {
            if (!emptyStates.includes(text)) emptyStates.push(text);
            if (emptyStates.length >= 5) break;
          }
        }
      }

      let focusedElement;
      if (typeof selector === 'string' && selector.trim()) {
        const targetSelector = selector.trim();
        let targetEl = null;
        try {
          targetEl = rootEl?.querySelector(targetSelector) || document.body.querySelector(targetSelector);
        } catch {
          targetEl = null;
        }
        if (targetEl && !isNodeExcludedFromPageInspect(targetEl)) {
          const r = targetEl.getBoundingClientRect();
          focusedElement = {
            found: true,
            selector: targetSelector,
            tagName: targetEl.tagName.toLowerCase(),
            inViewport: Boolean(scrolledToTarget) || isRectWithinViewport(r, vw, vh),
            ...(scrolledToTarget ? { scrolledToTarget: true } : {}),
            rect: roundInspectRect(r),
            textSnippet: cleanText(targetEl.innerText || targetEl.textContent, 240),
            htmlSnippet: sanitizeHtmlSnippet(targetEl),
          };
        } else {
          focusedElement = {
            found: false,
            selector: targetSelector,
          };
        }
      }

      return {
        appId: activeAppId,
        bundleSource: activeBundleSource === 'staging' ? 'staging' : 'published',
        bundleHash: activeBundleHash,
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        locale: document.documentElement.getAttribute('lang') || 'zh-CN',
        viewport: {
          width: vw,
          height: vh,
          scrollX: Math.round(window.scrollX || 0),
          scrollY: Math.round(window.scrollY || 0),
          scrollWidth: Math.round(scrollWidth),
          scrollHeight: Math.round(scrollHeight),
        },
        health: {
          hasErrorBoundary,
          isBlank,
          hasHorizontalOverflow,
          overflowPx,
          zeroSizedVisuals,
          consoleErrorCount: recentConsoleErrors.length,
          consoleWarnCount: recentConsoleWarnings.length,
          uncaughtErrorCount,
        },
        headings,
        activeTabs,
        openDialogs,
        sections,
        tables,
        charts,
        emptyStates,
        visibleTextExcerpt,
        ...(focusedElement ? { focusedElement } : {}),
        consoleErrors: recentConsoleErrors.slice(-10),
        consoleWarnings: recentConsoleWarnings.slice(-5),
      };
    }

    window.addEventListener('message', (event) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.channel === 'seed-workbench:theme') {
        applyTheme(data.theme, data.tokens, data.themeCss);
      } else if (data.channel === 'seed-workbench:locale') {
        applyLocale(data.locale);
      } else if (data.channel === 'seed-workbench:visibility') {
        applyVisibility(data.visible);
      } else if (data.channel === 'seed-workbench:load') {
        void mountBundle(data.appId, data.bundleHash, data.appCss, data.source);
      } else if (data.channel === 'seed-workbench:select-mode') {
        setSelectMode(Boolean(data.enabled));
      } else if (data.channel === 'seed-workbench:sync-selections') {
        const prevMap = new Map(selectedStates.map((s) => [s.id, s]));
        const nextList = Array.isArray(data.selections) ? data.selections : [];
        selectedStates = nextList
          .filter((item) => item && typeof item.id === 'string')
          .map((item) => {
            const existing = prevMap.get(item.id);
            return {
              id: item.id,
              mode: item.mode === 'region' ? 'region' : 'element',
              selector: typeof item.selector === 'string' ? item.selector : '',
              label: typeof item.label === 'string' ? item.label : '',
              rect: item.rect,
              baseRect: existing?.baseRect ?? item.rect,
              scrollOrigin: existing?.scrollOrigin ?? { x: window.scrollX, y: window.scrollY },
            };
          });
        activeSelectionId = typeof data.activeId === 'string' ? data.activeId : null;
        refreshSelectedOverlay(false);
      } else if (data.channel === 'seed-workbench:focus-selection') {
        const targetId = typeof data.id === 'string' ? data.id : '';
        const target = selectedStates.find((item) => item.id === targetId);
        if (target) {
          activeSelectionId = target.id;
          let scrolled = false;
          if (target.mode === 'element' && target.selector) {
            try {
              const el = rootEl?.querySelector(target.selector);
              if (el) {
                el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
                scrolled = true;
              }
            } catch {
              // Ignore selector parse issues and fall back to rect scrolling
            }
          }
          if (!scrolled && target.baseRect && target.scrollOrigin) {
            const targetTop = Math.max(0, target.scrollOrigin.y + target.baseRect.y - Math.round(window.innerHeight * 0.35));
            try {
              window.scrollTo({ top: targetTop, behavior: 'smooth' });
            } catch {
              window.scrollTo(0, targetTop);
            }
          }
          refreshSelectedOverlay(true);
          window.setTimeout(() => refreshSelectedOverlay(true), 180);
          window.setTimeout(() => refreshSelectedOverlay(true), 420);
        }
      } else if (data.channel === 'seed-workbench:clear-selection') {
        selectedStates = [];
        activeSelectionId = null;
        refreshSelectedOverlay(false);
      } else if (data.channel === 'seed-workbench:ai-activity') {
        applyAiActivity(data.activity);
      } else if (data.channel === 'seed-workbench:shortcuts') {
        if (typeof data.platform === 'string') hostPlatform = data.platform;
        hostShortcuts = Array.isArray(data.shortcuts)
          ? data.shortcuts.filter((item) => typeof item === 'string')
          : [];
      } else if (data.channel === 'seed-workbench:page-inspect-request' && typeof data.requestId === 'string') {
        const requestId = data.requestId;
        const selector = typeof data.selector === 'string' && data.selector.trim() ? data.selector.trim() : undefined;
        const includeVisual = Boolean(data.includeVisual);
        try {
          const visualMirror = includeVisual ? serializeSandboxVisualMirror(selector) : null;
          const snapshot = collectPageInspectionSnapshot(selector, Boolean(visualMirror?.scrolledToTarget));
          window.parent.postMessage(
            {
              channel: 'seed-workbench:page-inspect-result',
              requestId,
              ok: true,
              snapshot,
              ...(visualMirror ? { visualMirror } : {}),
            },
            '*',
          );
        } catch (error) {
          window.parent.postMessage(
            {
              channel: 'seed-workbench:page-inspect-result',
              requestId,
              ok: false,
              error: error?.message || String(error),
            },
            '*',
          );
        }
      }
    });

    window.parent.postMessage({ channel: 'seed-workbench:ready' }, '*');
`;

function sandboxRuntimeDir(): string {
  return join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'dist', 'workbench-sandbox');
}

export function registerWorkbenchSandboxProtocol(
  targetSession: Session,
  getBundle: (appId: string, source: 'published' | 'staging') => Promise<WorkbenchPublishedBundle | null>,
): void {
  targetSession.protocol.handle('seed-workbench', async (request) => {
    let parsed: URL;
    try {
      parsed = new URL(request.url);
    } catch {
      return new Response('Bad Request', { status: 400 });
    }
    if (parsed.hostname !== 'sandbox') return new Response('Not Found', { status: 404 });

    if (parsed.pathname === '/' || parsed.pathname === '/index.html') {
      return new Response(SANDBOX_INDEX_HTML, {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': WORKBENCH_SANDBOX_CSP,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (parsed.pathname === '/bootstrap.js') {
      return new Response(SANDBOX_BOOTSTRAP_JS, {
        status: 200,
        headers: {
          'Content-Type': 'text/javascript; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (parsed.pathname.startsWith('/runtime/')) {
      const file = parsed.pathname.slice('/runtime/'.length);
      if (!ALLOWED_RUNTIME_FILES.has(file)) return new Response('Not Found', { status: 404 });
      try {
        const body = await readFile(join(sandboxRuntimeDir(), file));
        return new Response(body, {
          status: 200,
          headers: {
            'Content-Type': file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
          },
        });
      } catch {
        return new Response('Workbench runtime asset missing. Run build:workbench-runtime.', { status: 500 });
      }
    }

    const appMatch = /^\/apps\/([a-z][a-z0-9-]{1,47})\/(bundle\.js|app\.css)$/.exec(parsed.pathname);
    if (appMatch) {
      const [, appId, asset] = appMatch;
      const source = parsed.searchParams.get('source') === 'staging' ? 'staging' : 'published';
      const bundle = await getBundle(appId!, source).catch(() => null);
      if (!bundle) return new Response('App bundle not found', { status: 404 });
      return new Response(asset === 'bundle.js' ? bundle.bundleJs : bundle.appCss, {
        status: 200,
        headers: {
          'Content-Type': asset === 'bundle.js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'no-store',
        },
      });
    }

    return new Response('Not Found', { status: 404 });
  });
}

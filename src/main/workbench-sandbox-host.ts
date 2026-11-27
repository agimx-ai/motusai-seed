import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { app, type Session } from 'electron';
import type { WorkbenchPublishedBundle } from '../shared/workbench';

const ALLOWED_RUNTIME_FILES = new Set([
  'react.js',
  'react-jsx-runtime.js',
  'react-dom.js',
  'react-dom-client.js',
  'lucide-react.js',
  'zod.js',
  'workbench-sdk.js',
  'workbench-ui.js',
  'base.css',
]);

const SANDBOX_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'";

const SANDBOX_INDEX_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>MotusAI Seed Workbench Sandbox</title>
  <link rel="stylesheet" href="seed-workbench://sandbox/runtime/base.css" />
  <style id="workbench-app-css"></style>
  <style id="seed-workbench-overlay-css">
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
      border: 1.5px solid var(--accent, #2563eb);
      background: color-mix(in srgb, var(--accent, #2563eb) 8%, transparent);
    }
    #wb-selected-box {
      border: 2px solid var(--accent, #2563eb);
      background: color-mix(in srgb, var(--accent, #2563eb) 7%, transparent);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent, #2563eb) 16%, transparent);
    }
    .wb-corner-dot {
      position: absolute;
      width: 7px;
      height: 7px;
      border-radius: 999px;
      background: #ffffff;
      border: 1.5px solid var(--accent, #2563eb);
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.18);
    }
    .wb-corner-dot.tl { top: -4px; left: -4px; }
    .wb-corner-dot.tr { top: -4px; right: -4px; }
    .wb-corner-dot.bl { bottom: -4px; left: -4px; }
    .wb-corner-dot.br { bottom: -4px; right: -4px; }

    #wb-marquee-box {
      border: 1.5px dashed var(--accent, #2563eb);
      background: color-mix(in srgb, var(--accent, #2563eb) 11%, transparent);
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
      background: var(--accent, #2563eb);
      color: var(--accent-foreground, #ffffff);
      font-size: 11px;
      font-weight: 500;
      line-height: 1.35;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.16);
    }
    .wb-ov-tag.inside-top {
      top: 6px;
      left: 6px;
    }
    #wb-ai-spotlight {
      border: 1.5px solid color-mix(in srgb, var(--accent, #2563eb) 80%, transparent);
      background: color-mix(in srgb, var(--accent, #2563eb) 6%, transparent);
      box-shadow: 0 0 0 4px color-mix(in srgb, var(--accent, #2563eb) 12%, transparent);
      overflow: hidden;
      transition:
        transform 520ms cubic-bezier(0.22, 1, 0.36, 1),
        width 520ms cubic-bezier(0.22, 1, 0.36, 1),
        height 520ms cubic-bezier(0.22, 1, 0.36, 1),
        opacity 240ms ease,
        border-color 240ms ease,
        box-shadow 240ms ease;
    }
    #wb-ai-spotlight::after {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(
        110deg,
        transparent 25%,
        color-mix(in srgb, var(--accent, #2563eb) 18%, transparent) 50%,
        transparent 75%
      );
      transform: translateX(-100%);
      animation: wb-shimmer 1.7s ease-in-out infinite;
    }
    #wb-ai-spotlight.wb-done {
      border-color: #10b981;
      background: rgba(16, 185, 129, 0.08);
      box-shadow: 0 0 0 5px rgba(16, 185, 129, 0.18);
    }
    #wb-ai-spotlight.wb-done::after {
      animation: none;
      opacity: 0;
    }
    @keyframes wb-shimmer {
      0% { transform: translateX(-100%); }
      100% { transform: translateX(100%); }
    }
    #wb-ai-cursor {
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
    #wb-ai-cursor-inner {
      position: relative;
      display: inline-flex;
      align-items: flex-start;
    }
    #wb-ai-cursor svg {
      width: 22px;
      height: 22px;
      filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.24));
      transform: translate(-2px, -2px);
    }
    #wb-ai-badge {
      margin-left: 4px;
      margin-top: 14px;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 240px;
      padding: 4px 10px;
      border-radius: 999px;
      background: var(--accent, #2563eb);
      color: var(--accent-foreground, #ffffff);
      font-size: 11.5px;
      font-weight: 500;
      line-height: 1.2;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      box-shadow: 0 8px 22px -4px rgba(0, 0, 0, 0.26);
      transition: background-color 220ms ease;
    }
    #wb-ai-badge.wb-done {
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
    #wb-ai-badge.wb-done .wb-ai-dot {
      animation: none;
    }
    @keyframes wb-pulse {
      0%, 100% { opacity: 0.35; transform: scale(0.85); }
      50% { opacity: 1; transform: scale(1.15); }
    }
    #wb-ai-ripple {
      position: fixed;
      top: 0;
      left: 0;
      width: 26px;
      height: 26px;
      margin-left: -13px;
      margin-top: -13px;
      border-radius: 999px;
      border: 2px solid var(--accent, #2563eb);
      opacity: 0;
      pointer-events: none;
    }
    #wb-ai-ripple.wb-ring {
      animation: wb-ripple-ring 560ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    @keyframes wb-ripple-ring {
      0% { opacity: 0.78; transform: translate(var(--rx), var(--ry)) scale(0.35); }
      100% { opacity: 0; transform: translate(var(--rx), var(--ry)) scale(1.85); }
    }
    @media (prefers-reduced-motion: reduce) {
      .wb-ov-box,
      #wb-ai-spotlight,
      #wb-ai-cursor {
        transition-duration: 1ms !important;
      }
      #wb-ai-spotlight::after,
      .wb-ai-dot,
      #wb-ai-ripple.wb-ring {
        animation: none !important;
      }
    }
  </style>
  <script type="importmap">
  {
    "imports": {
      "react": "seed-workbench://sandbox/runtime/react.js",
      "react/jsx-runtime": "seed-workbench://sandbox/runtime/react-jsx-runtime.js",
      "react-dom": "seed-workbench://sandbox/runtime/react-dom.js",
      "react-dom/client": "seed-workbench://sandbox/runtime/react-dom-client.js",
      "lucide-react": "seed-workbench://sandbox/runtime/lucide-react.js",
      "zod": "seed-workbench://sandbox/runtime/zod.js",
      "@workbench/sdk": "seed-workbench://sandbox/runtime/workbench-sdk.js",
      "@workbench/ui": "seed-workbench://sandbox/runtime/workbench-ui.js"
    }
  }
  </script>
</head>
<body>
  <div id="root"></div>
  <div id="seed-workbench-overlay" aria-hidden="true">
    <div id="wb-ai-spotlight" class="wb-ov-box"></div>
    <div id="wb-hover-box" class="wb-ov-box"><span id="wb-hover-tag" class="wb-ov-tag"></span></div>
    <div id="wb-selected-box" class="wb-ov-box">
      <span id="wb-selected-tag" class="wb-ov-tag"></span>
      <span class="wb-corner-dot tl"></span>
      <span class="wb-corner-dot tr"></span>
      <span class="wb-corner-dot bl"></span>
      <span class="wb-corner-dot br"></span>
    </div>
    <div id="wb-marquee-box" class="wb-ov-box"></div>
    <div id="wb-ai-ripple"></div>
    <div id="wb-ai-cursor">
      <div id="wb-ai-cursor-inner">
        <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M4.5 3.5L19.5 11.2L12.6 13.4L9.8 20.2L4.5 3.5Z" fill="var(--accent, #2563eb)" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/>
        </svg>
        <div id="wb-ai-badge">
          <span class="wb-ai-dot"></span>
          <span id="wb-ai-badge-text">AI</span>
        </div>
      </div>
    </div>
  </div>
  <script type="module">
    import React from 'react';
    import { createRoot } from 'react-dom/client';

    class WorkbenchErrorBoundary extends React.Component {
      constructor(props) {
        super(props);
        this.state = { error: null };
      }
      static getDerivedStateFromError(error) {
        return { error };
      }
      componentDidCatch(error) {
        window.parent.postMessage({
          channel: 'seed-workbench:runtime-error',
          appId: this.props.appId,
          message: error?.message || String(error),
          stack: error?.stack || '',
        }, '*');
      }
      render() {
        if (this.state.error) {
          return React.createElement('div', {
            style: { padding: '24px', maxWidth: '640px', margin: '32px auto', border: '1px solid var(--border)', borderRadius: '12px', background: 'var(--card)' }
          },
            React.createElement('h3', { style: { margin: '0 0 8px', fontSize: '15px', color: 'var(--danger)' } }, '微应用渲染出错'),
            React.createElement('pre', { style: { margin: '0 0 16px', fontSize: '12px', whiteSpace: 'pre-wrap', color: 'var(--muted-foreground)' } }, String(this.state.error?.message || this.state.error)),
            React.createElement('div', { style: { display: 'flex', gap: '8px' } },
              React.createElement('button', {
                type: 'button',
                onClick: () => window.parent.postMessage({ channel: 'seed-workbench:action', action: 'auto-fix', appId: this.props.appId }, '*'),
                style: { padding: '6px 12px', borderRadius: '8px', border: 'none', background: 'var(--accent)', color: 'var(--accent-foreground)', cursor: 'pointer', fontSize: '12px' }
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

    // =========================================================================
    // Visual Canvas Inspector (Element Pick + Drag Region) & Live AI Cursor
    // =========================================================================
    const overlayEl = document.getElementById('seed-workbench-overlay');
    const hoverBox = document.getElementById('wb-hover-box');
    const hoverTag = document.getElementById('wb-hover-tag');
    const selectedBox = document.getElementById('wb-selected-box');
    const selectedTag = document.getElementById('wb-selected-tag');
    const marqueeBox = document.getElementById('wb-marquee-box');
    const aiSpotlight = document.getElementById('wb-ai-spotlight');
    const aiCursor = document.getElementById('wb-ai-cursor');
    const aiBadge = document.getElementById('wb-ai-badge');
    const aiBadgeText = document.getElementById('wb-ai-badge-text');
    const aiRipple = document.getElementById('wb-ai-ripple');

    let selectMode = false;
    let hoveredElement = null;
    let selectedState = null; // { mode: 'element' | 'region', selector, rect, label }
    let dragOrigin = null;
    let isDraggingMarquee = false;
    let suppressClickUntil = 0;

    let aiActivity = { active: false, phase: 'idle', label: '' };
    let aiWanderTimer = null;
    let aiDoneTimer = null;
    let aiLandmarkIndex = 0;
    let aiLastSeq = -1;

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

    function refreshSelectedOverlay() {
      if (!selectedState) {
        hideBox(selectedBox);
        return;
      }
      if (selectedState.mode === 'element' && selectedState.selector) {
        try {
          const el = rootEl?.querySelector(selectedState.selector);
          if (el && isInspectableElement(el)) {
            const rect = clampRect(el.getBoundingClientRect());
            selectedState.rect = rect;
            positionBox(selectedBox, selectedTag, rect, \`◎ \${selectedState.label}\`);
            return;
          }
        } catch {
          // Fall back to stored rect
        }
      }
      if (selectedState.rect) {
        positionBox(selectedBox, selectedTag, selectedState.rect, \`▢ \${selectedState.label}\`);
      }
    }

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
      } else {
        const el = pickElementAt(event.clientX, event.clientY) || hoveredElement;
        if (el) selection = buildElementSelection(el);
      }

      if (selection) {
        selectedState = {
          mode: selection.mode,
          selector: selection.selector,
          rect: selection.rect,
          label: selection.label,
        };
        refreshSelectedOverlay();
        setSelectMode(false);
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
        } else if (selectedState) {
          selectedState = null;
          hideBox(selectedBox);
          window.parent.postMessage({ channel: 'seed-workbench:selection-cleared' }, '*');
        }
      }
    });

    // =========================================================================
    // Live AI Ghost Cursor & Spotlight Choreography
    // =========================================================================
    function collectCanvasLandmarks() {
      if (!rootEl) return [];
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const maxArea = vw * vh * 0.72;
      const nodes = Array.from(
        rootEl.querySelectorAll('header, section, article, form, table, button, h1, h2, h3, [class*="card"], [class*="rounded-xl"], [class*="rounded-2xl"]')
      );
      const picked = [];
      for (const el of nodes) {
        if (!isInspectableElement(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width < 36 || r.height < 22) continue;
        if (r.width * r.height > maxArea) continue;
        if (r.bottom < 0 || r.top > vh) continue;
        picked.push(el);
        if (picked.length >= 16) break;
      }
      return picked;
    }

    function matchElementByHintText(hintText) {
      if (!hintText || !rootEl) return null;
      const raw = String(hintText).toLowerCase();
      // Extract meaningful 2+ char CJK sequences or 3+ char Latin words
      const tokens = [];
      const matches = raw.match(/[\\u4e00-\\u9fff]{2,8}|[a-z0-9_-]{3,20}/g) || [];
      for (const m of matches) {
        if (['帮我', '把这', '改成', '修改', '一下', '这个', '当前', '页面', '工作台', '应用', '请把', '调整'].includes(m)) continue;
        tokens.push(m);
      }
      if (!tokens.length) return null;

      let bestEl = null;
      let bestScore = 0;
      const landmarks = collectCanvasLandmarks();
      for (const el of landmarks) {
        const hay = ((el.innerText || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('placeholder') || '')).toLowerCase();
        if (!hay.trim()) continue;
        let score = 0;
        for (const tok of tokens) {
          if (hay.includes(tok)) {
            score += tok.length;
          }
        }
        // Prefer more specific elements when scores tie
        if (score > bestScore) {
          bestScore = score;
          bestEl = el;
        }
      }
      return bestScore >= 2 ? bestEl : null;
    }

    function triggerCursorRipple(x, y) {
      if (!aiRipple) return;
      aiRipple.style.setProperty('--rx', \`\${Math.round(x)}px\`);
      aiRipple.style.setProperty('--ry', \`\${Math.round(y)}px\`);
      aiRipple.classList.remove('wb-ring');
      void aiRipple.offsetWidth;
      aiRipple.classList.add('wb-ring');
    }

    function moveAiCursorToRect(rect, label, isDone, withRipple) {
      if (!aiCursor || !aiBadge || !aiBadgeText) return;
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);

      if (rect && rect.width > 4 && rect.height > 4) {
        positionBox(aiSpotlight, null, rect);
        aiSpotlight?.classList.toggle('wb-done', Boolean(isDone));
      } else {
        hideBox(aiSpotlight);
      }

      // Place pointer gracefully on the target region while keeping the badge inside viewport
      const rawX = rect ? rect.x + Math.min(rect.width * 0.68, rect.width - 14) : vw * 0.42;
      const rawY = rect ? rect.y + Math.min(rect.height * 0.52, rect.height - 10) : vh * 0.36;
      const x = Math.max(24, Math.min(vw - 190, rawX));
      const y = Math.max(24, Math.min(vh - 64, rawY));

      aiCursor.style.transform = \`translate3d(\${Math.round(x)}px, \${Math.round(y)}px, 0)\`;
      aiCursor.style.opacity = '1';
      aiBadge.classList.toggle('wb-done', Boolean(isDone));
      aiBadgeText.textContent = label || 'AI';
      if (withRipple) triggerCursorRipple(x, y);
    }

    function resolveAiTargetRect(activity, stepOffset = 0) {
      // 1. User-selected element selector takes top priority
      const selector = activity.targetSelector || (selectedState?.mode === 'element' ? selectedState.selector : '');
      if (selector && rootEl) {
        try {
          const el = rootEl.querySelector(selector);
          if (el && isInspectableElement(el)) return clampRect(el.getBoundingClientRect());
        } catch {
          // Ignore invalid selector
        }
      }
      // 2. User-selected region rect
      if (activity.targetRect && activity.targetRect.width > 4) {
        return clampRect(activity.targetRect);
      }
      if (selectedState?.rect && selectedState.rect.width > 4) {
        return clampRect(selectedState.rect);
      }
      // 3. Semantic hint matching from prompt / code
      const hinted = matchElementByHintText(activity.hintText);
      if (hinted) {
        return clampRect(hinted.getBoundingClientRect());
      }
      // 4. Glide across real visible landmarks on the canvas
      const landmarks = collectCanvasLandmarks();
      if (landmarks.length > 0) {
        const idx = (aiLandmarkIndex + stepOffset) % landmarks.length;
        return clampRect(landmarks[idx].getBoundingClientRect());
      }
      return null;
    }

    function clearAiTimers() {
      if (aiWanderTimer) {
        window.clearInterval(aiWanderTimer);
        aiWanderTimer = null;
      }
      if (aiDoneTimer) {
        window.clearTimeout(aiDoneTimer);
        aiDoneTimer = null;
      }
    }

    function hideAiOverlay() {
      clearAiTimers();
      if (aiCursor) aiCursor.style.opacity = '0';
      hideBox(aiSpotlight);
      aiSpotlight?.classList.remove('wb-done');
      aiBadge?.classList.remove('wb-done');
    }

    function applyAiActivity(next) {
      aiActivity = next || { active: false, phase: 'idle', label: '' };
      clearAiTimers();

      if (!aiActivity.active && aiActivity.phase !== 'done') {
        hideAiOverlay();
        return;
      }

      const seqChanged = typeof aiActivity.seq === 'number' && aiActivity.seq !== aiLastSeq;
      if (seqChanged) aiLastSeq = aiActivity.seq;

      if (aiActivity.phase === 'done') {
        const rect = resolveAiTargetRect(aiActivity, 0);
        moveAiCursorToRect(rect, aiActivity.label || '已完成更新 ✓', true, true);
        aiDoneTimer = window.setTimeout(() => {
          hideAiOverlay();
        }, 2100);
        return;
      }

      const rect = resolveAiTargetRect(aiActivity, 0);
      moveAiCursorToRect(rect, aiActivity.label, false, seqChanged);

      // Gentle autonomous exploration across real canvas blocks when no fixed selection is locked
      const hasPinnedTarget = Boolean(aiActivity.targetSelector || aiActivity.targetRect || selectedState);
      if (!hasPinnedTarget && (aiActivity.phase === 'inspect' || aiActivity.phase === 'thinking' || aiActivity.phase === 'edit')) {
        aiWanderTimer = window.setInterval(() => {
          aiLandmarkIndex += 1;
          const nextRect = resolveAiTargetRect(aiActivity, 0);
          moveAiCursorToRect(nextRect, aiActivity.label, false, aiActivity.phase === 'edit');
        }, 1650);
      }
    }

    window.addEventListener('scroll', () => {
      refreshSelectedOverlay();
      if (aiActivity.active) {
        const rect = resolveAiTargetRect(aiActivity, 0);
        if (rect) moveAiCursorToRect(rect, aiActivity.label, aiActivity.phase === 'done', false);
      }
    }, true);

    window.addEventListener('resize', () => {
      refreshSelectedOverlay();
      if (aiActivity.active) {
        const rect = resolveAiTargetRect(aiActivity, 0);
        if (rect) moveAiCursorToRect(rect, aiActivity.label, aiActivity.phase === 'done', false);
      }
    });

    function applyTheme(theme, tokens) {
      document.documentElement.classList.toggle('dark', theme === 'dark');
      if (tokens && typeof tokens === 'object') {
        for (const [k, v] of Object.entries(tokens)) {
          if (typeof k === 'string' && k.startsWith('--') && typeof v === 'string') {
            document.documentElement.style.setProperty(k, v);
          }
        }
      }
    }

    async function mountBundle(appId, bundleHash, cssText) {
      const switchedApp = activeAppId && activeAppId !== appId;
      activeAppId = appId;
      if (switchedApp) {
        selectedState = null;
        hideBox(selectedBox);
        setSelectMode(false);
        hideAiOverlay();
      }
      const styleEl = document.getElementById('workbench-app-css');
      if (styleEl && typeof cssText === 'string') styleEl.textContent = cssText;
      try {
        const mod = await import(\`seed-workbench://sandbox/apps/\${encodeURIComponent(appId)}/bundle.js?v=\${encodeURIComponent(bundleHash)}\`);
        const AppComponent = mod.default;
        if (typeof AppComponent !== 'function') throw new Error('App.tsx must export a default React component.');
        root.render(
          React.createElement(WorkbenchErrorBoundary, { key: \`\${appId}:\${bundleHash}\`, appId },
            React.createElement(AppComponent)
          )
        );
        window.parent.postMessage({ channel: 'seed-workbench:mounted', appId, bundleHash }, '*');
        // Re-lock selected overlay / updated flash on the freshly mounted DOM
        window.requestAnimationFrame(() => {
          refreshSelectedOverlay();
          if (aiActivity.active || aiActivity.phase === 'done') {
            const rect = resolveAiTargetRect(aiActivity, 0);
            moveAiCursorToRect(rect, aiActivity.label, aiActivity.phase === 'done', true);
          }
        });
      } catch (error) {
        window.parent.postMessage({
          channel: 'seed-workbench:runtime-error',
          appId,
          message: error?.message || String(error),
          stack: error?.stack || '',
        }, '*');
        root.render(
          React.createElement('div', { style: { padding: '24px', color: 'var(--danger)', fontSize: '13px' } },
            '加载微应用失败：' + (error?.message || String(error))
          )
        );
      }
    }

    window.addEventListener('error', (event) => {
      if (!activeAppId) return;
      window.parent.postMessage({
        channel: 'seed-workbench:runtime-error',
        appId: activeAppId,
        message: event.message || 'Uncaught sandbox error',
        stack: event.error?.stack || '',
      }, '*');
    });

    window.addEventListener('message', (event) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.channel === 'seed-workbench:theme') {
        applyTheme(data.theme, data.tokens);
      } else if (data.channel === 'seed-workbench:load') {
        void mountBundle(data.appId, data.bundleHash, data.appCss);
      } else if (data.channel === 'seed-workbench:select-mode') {
        setSelectMode(Boolean(data.enabled));
      } else if (data.channel === 'seed-workbench:clear-selection') {
        selectedState = null;
        hideBox(selectedBox);
      } else if (data.channel === 'seed-workbench:ai-activity') {
        applyAiActivity(data.activity);
      }
    });

    window.parent.postMessage({ channel: 'seed-workbench:ready' }, '*');
  </script>
</body>
</html>
`;

function sandboxRuntimeDir(): string {
  return join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'dist', 'workbench-sandbox');
}

export function registerWorkbenchSandboxProtocol(
  targetSession: Session,
  getBundle: (appId: string) => Promise<WorkbenchPublishedBundle | null>,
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
          'Content-Security-Policy': SANDBOX_CSP,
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
      const bundle = await getBundle(appId!).catch(() => null);
      if (!bundle) return new Response('App bundle not found', { status: 404 });
      return new Response(asset === 'bundle.js' ? bundle.bundleJs : bundle.appCss, {
        status: 200,
        headers: {
          'Content-Type': asset === 'bundle.js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      });
    }

    return new Response('Not Found', { status: 404 });
  });
}

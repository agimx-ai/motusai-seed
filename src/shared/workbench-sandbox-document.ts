import { WORKBENCH_DRAW_ENGINE_CSS } from './workbench-draw-engine-css.js';

export const WORKBENCH_SANDBOX_ORIGIN = 'seed-workbench://sandbox';

export const WORKBENCH_SANDBOX_IMPORTMAP_JSON = JSON.stringify(
  {
    imports: {
      react: 'seed-workbench://sandbox/runtime/react.js',
      'react/jsx-runtime': 'seed-workbench://sandbox/runtime/react-jsx-runtime.js',
      'react-dom': 'seed-workbench://sandbox/runtime/react-dom.js',
      'react-dom/client': 'seed-workbench://sandbox/runtime/react-dom-client.js',
      'lucide-react': 'seed-workbench://sandbox/runtime/lucide-react.js',
      zod: 'seed-workbench://sandbox/runtime/zod.js',
      i18next: 'seed-workbench://sandbox/runtime/i18next.js',
      'react-i18next': 'seed-workbench://sandbox/runtime/react-i18next.js',
      '@workbench/sdk': 'seed-workbench://sandbox/runtime/workbench-sdk.js',
      '@workbench/ui': 'seed-workbench://sandbox/runtime/workbench-ui.js',
    },
  },
  null,
  2,
);

/** Precomputed SHA-256 hash of `WORKBENCH_SANDBOX_IMPORTMAP_JSON`; verified at main-process startup/import. */
export const WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH = 'sha256-txWKKUNxEnHP88gCKt9w4mjPk2QPoszDVDvHvEuNlQI=';

export const WORKBENCH_SANDBOX_CSP = [
  "default-src 'none'",
  `script-src 'self' seed-workbench://sandbox '${WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH}' https: http: blob: 'unsafe-eval' 'wasm-unsafe-eval'`,
  "style-src 'self' seed-workbench://sandbox 'unsafe-inline' https: http: blob: data:",
  "img-src 'self' seed-workbench://sandbox data: blob: https: http:",
  "media-src 'self' seed-workbench://sandbox data: blob: https: http:",
  "font-src 'self' seed-workbench://sandbox data: blob: https: http:",
  "connect-src 'self' seed-workbench://sandbox https: http: ws: wss: data: blob:",
  "frame-src 'self' seed-workbench://sandbox https: http: data: blob:",
  "worker-src 'self' seed-workbench://sandbox blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

export const WORKBENCH_SANDBOX_INDEX_HTML = `<!doctype html>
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

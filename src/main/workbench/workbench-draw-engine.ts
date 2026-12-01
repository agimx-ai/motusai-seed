export type DrawRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type CornerRadii = {
  tl: number;
  tr: number;
  br: number;
  bl: number;
};

export type PenStepDurations = {
  outerMs: number;
  innerShapeMs: number;
  innerTextMs: number;
  innerChartMs: number;
  glideMs: number;
};

/**
 * Parses a CSS border-radius token (`"12px"`, `"50%"`, `"9999px"`) and clamps it
 * cleanly against half the smaller box axis so corner arcs never overlap.
 */
export function parseCornerRadius(raw: string | null | undefined, maxAxis: number): number {
  const safeMax = Math.max(0, maxAxis);
  if (!raw || safeMax === 0) return 0;
  const trimmed = String(raw).trim();
  const firstToken = trimmed.split(/\s+/)[0] || '';
  if (firstToken.endsWith('%')) {
    const pct = Number.parseFloat(firstToken);
    if (!Number.isFinite(pct) || pct <= 0) return 0;
    return Math.min(safeMax, (pct / 100) * safeMax * 2);
  }
  const px = Number.parseFloat(firstToken);
  if (!Number.isFinite(px) || px <= 0) return 0;
  return Math.min(safeMax, px);
}

/**
 * Builds a clockwise closed SVG path for a rounded rectangle, pill, or circle.
 * Starts at the end of the top-left corner arc `(x + tl, y)` so the pen visibly
 * strokes top edge -> TR corner -> right edge -> BR corner -> bottom edge ->
 * BL corner -> left edge -> TL corner back to the origin.
 */
export function buildRoundedRectSvgPath(rect: DrawRect, radii: CornerRadii): string {
  const x = Math.round(rect.x * 10) / 10;
  const y = Math.round(rect.y * 10) / 10;
  const w = Math.max(2, Math.round(rect.width * 10) / 10);
  const h = Math.max(2, Math.round(rect.height * 10) / 10);
  const maxR = Math.min(w / 2, h / 2);
  const tl = Math.min(maxR, Math.max(0, Math.round(radii.tl * 10) / 10));
  const tr = Math.min(maxR, Math.max(0, Math.round(radii.tr * 10) / 10));
  const br = Math.min(maxR, Math.max(0, Math.round(radii.br * 10) / 10));
  const bl = Math.min(maxR, Math.max(0, Math.round(radii.bl * 10) / 10));

  const r1 = (n: number) => Math.round(n * 10) / 10;
  const parts: string[] = [`M ${r1(x + tl)} ${y}`, `L ${r1(x + w - tr)} ${y}`];
  if (tr > 0) parts.push(`A ${tr} ${tr} 0 0 1 ${r1(x + w)} ${r1(y + tr)}`);
  parts.push(`L ${r1(x + w)} ${r1(y + h - br)}`);
  if (br > 0) parts.push(`A ${br} ${br} 0 0 1 ${r1(x + w - br)} ${r1(y + h)}`);
  parts.push(`L ${r1(x + bl)} ${r1(y + h)}`);
  if (bl > 0) parts.push(`A ${bl} ${bl} 0 0 1 ${x} ${r1(y + h - bl)}`);
  parts.push(`L ${x} ${r1(y + tl)}`);
  if (tl > 0) parts.push(`A ${tl} ${tl} 0 0 1 ${r1(x + tl)} ${y}`);
  parts.push('Z');
  return parts.join(' ');
}

/**
 * Splits a wave of visual card/block units across 1 pen (single unit) or
 * up to `maxPens` collaborative pens (2+ units), keeping spatial order natural.
 */
export function partitionUnitsForPens<T>(units: readonly T[], maxPens = 2): T[][] {
  if (units.length === 0) return [];
  const penCount = units.length === 1 ? 1 : Math.min(Math.max(1, maxPens), units.length);
  const buckets: T[][] = Array.from({ length: penCount }, () => []);
  units.forEach((unit, idx) => {
    buckets[idx % penCount]!.push(unit);
  });
  return buckets;
}

/**
 * Computes crisp, non-blocking per-step stroke durations scaled smoothly to the
 * wave's card & element density so drawing stays both legible and fast (< ~2s).
 */
export function computeStepDurations(
  cardCount: number,
  atomCount: number,
  budgetMs = 1750,
): PenStepDurations {
  const safeCards = Math.max(1, cardCount);
  const safeAtoms = Math.max(1, atomCount);
  const perPenCards = safeCards > 1 ? Math.ceil(safeCards / 2) : 1;
  const perPenAtoms = safeCards > 1 ? Math.ceil(safeAtoms / 2) : safeAtoms;

  const rawTotal = perPenCards * 260 + perPenAtoms * 95 + perPenCards * 70;
  const scale = rawTotal > budgetMs ? Math.max(0.46, budgetMs / rawTotal) : 1;

  const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(val)));
  return {
    outerMs: clamp(255 * scale, 145, 290),
    innerShapeMs: clamp(115 * scale, 58, 140),
    innerTextMs: clamp(82 * scale, 42, 105),
    innerChartMs: clamp(160 * scale, 85, 200),
    glideMs: clamp(72 * scale, 36, 90),
  };
}

export const WORKBENCH_DRAW_ENGINE_CSS = `
  body {
    position: relative;
    min-height: 100%;
  }
  #wb-draw-stage {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 2147483639;
    overflow: visible;
  }
  #wb-draw-svg {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }
  #wb-draw-pens {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  [data-wb-draw-shell='pending'] {
    opacity: 0 !important;
    transition: none !important;
  }
  [data-wb-draw-shell='revealing'] {
    opacity: 1;
    transition: opacity 200ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  [data-wb-draw-stub='pending'] {
    opacity: 0 !important;
    transition: none !important;
  }
  [data-wb-draw-stub='revealing'] {
    opacity: 1;
    transition: opacity 280ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  [data-wb-draw-atom='pending'],
  [data-wb-draw-atom='pending'] > td,
  [data-wb-draw-atom='pending'] > th {
    opacity: 0 !important;
    border-color: transparent !important;
    transition: none !important;
  }
  [data-wb-draw-atom='drawing'] {
    opacity: 1 !important;
    transition: none !important;
  }
  [data-wb-draw-atom='revealing'] {
    opacity: 1;
    transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1);
  }
  .wb-draw-stroke-glow {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.24;
    transition: opacity 220ms ease;
  }
  .wb-draw-stroke-core {
    fill: none;
    stroke-linecap: round;
    stroke-linejoin: round;
    opacity: 0.94;
    transition: opacity 220ms ease;
  }
  .wb-draw-stroke-fading {
    opacity: 0 !important;
  }
  .wb-draw-pen {
    position: absolute;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
    opacity: 0;
    pointer-events: none;
    will-change: transform, opacity;
    transition: opacity 160ms ease;
  }
  .wb-draw-pen-nib {
    position: absolute;
    top: 0;
    left: 0;
    width: 18px;
    height: 18px;
    transform-origin: 1.5px 16.5px;
    transform: translate(-1.5px, -16.5px);
    filter: drop-shadow(0 2px 5px rgba(0, 0, 0, 0.22));
  }
  .wb-draw-pen-spark {
    position: absolute;
    top: -3px;
    left: -3px;
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: #ffffff;
    box-shadow:
      0 0 0 1.5px var(--wb-pen-color, #007aff),
      0 0 10px 2px var(--wb-pen-color, #007aff);
    opacity: 0;
    transform: scale(0.7);
    transition: opacity 110ms ease, transform 110ms ease;
  }
  .wb-draw-pen[data-writing='true'] .wb-draw-pen-spark {
    opacity: 1;
    transform: scale(1);
  }
  .wb-draw-pen-badge {
    position: absolute;
    top: 12px;
    left: 12px;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    max-width: 164px;
    padding: 2.5px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--card, #ffffff) 82%, transparent);
    color: var(--foreground, #171717);
    backdrop-filter: blur(10px) saturate(1.25);
    -webkit-backdrop-filter: blur(10px) saturate(1.25);
    font-size: 10.5px;
    font-weight: 500;
    line-height: 1.2;
    letter-spacing: 0.01em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    box-shadow: 0 6px 18px -6px rgba(0, 0, 0, 0.16);
    border: 1px solid color-mix(in srgb, var(--wb-pen-color, #007aff) 30%, var(--border, rgba(0, 0, 0, 0.1)));
    transition: transform 160ms ease;
  }
  .wb-draw-pen.flip-left .wb-draw-pen-badge {
    left: auto;
    right: 12px;
  }
  .wb-draw-pen-dot {
    width: 5px;
    height: 5px;
    border-radius: 999px;
    background: var(--wb-pen-color, #007aff);
    box-shadow: 0 0 6px color-mix(in srgb, var(--wb-pen-color, #007aff) 65%, transparent);
    flex-shrink: 0;
    animation: wb-pulse 1.1s ease-in-out infinite;
  }
  @media (prefers-reduced-motion: reduce) {
    #wb-draw-stage {
      display: none !important;
    }
    [data-wb-draw-shell],
    [data-wb-draw-stub],
    [data-wb-draw-atom] {
      opacity: 1 !important;
      clip-path: none !important;
      transition: none !important;
    }
  }
`;

/**
 * Browser-side script evaluated inside the isolated sandbox iframe (`type="module"`).
 * Uses strict `Element.getBoundingClientRect()`, `getComputedStyle()`, `Range`, and
 * `SVGGeometryElement.getPointAtLength()` so every drawn perimeter, chart stroke,
 * progress bar, badge, and text sweep matches real mounted DOM 1:1.
 */
export const WORKBENCH_DRAW_ENGINE_SCRIPT = `
function createWorkbenchDrawEngine(opts) {
  var rootEl = opts.rootEl;
  var stageEl = opts.stageEl;
  var svgEl = opts.svgEl;
  var pensHostEl = opts.pensHostEl;
  var onBeforeStart = opts.onBeforeStart || function () {};
  var onAllDone = opts.onAllDone || function () {};

  var SVG_NS = 'http://www.w3.org/2000/svg';
  var PEN_LIGHT_COLORS = ['#007aff', '#8b5cf6'];
  var PEN_DARK_COLORS = ['#0a84ff', '#a78bfa'];

  var activeRun = null;
  var trackedShells = new Set();
  var trackedAtoms = new Set();
  var trackedStubs = new Set();
  var activeStrokes = [];
  var penPool = [];

  function prefersReducedMotion() {
    return typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function isDarkTheme() {
    return document.documentElement.classList.contains('dark') ||
      document.documentElement.getAttribute('data-theme') === 'dark';
  }

  function parseRadius(raw, maxAxis) {
    var safeMax = Math.max(0, maxAxis || 0);
    if (!raw || !safeMax) return 0;
    var token = String(raw).trim().split(/\\s+/)[0] || '';
    if (token.endsWith('%')) {
      var pct = parseFloat(token);
      return Number.isFinite(pct) && pct > 0 ? Math.min(safeMax, (pct / 100) * safeMax * 2) : 0;
    }
    var px = parseFloat(token);
    return Number.isFinite(px) && px > 0 ? Math.min(safeMax, px) : 0;
  }

  function roundedRectPath(rect, radii) {
    var x = Math.round(rect.x * 10) / 10;
    var y = Math.round(rect.y * 10) / 10;
    var w = Math.max(2, Math.round(rect.width * 10) / 10);
    var h = Math.max(2, Math.round(rect.height * 10) / 10);
    var maxR = Math.min(w / 2, h / 2);
    var tl = Math.min(maxR, Math.max(0, Math.round((radii.tl || 0) * 10) / 10));
    var tr = Math.min(maxR, Math.max(0, Math.round((radii.tr || 0) * 10) / 10));
    var br = Math.min(maxR, Math.max(0, Math.round((radii.br || 0) * 10) / 10));
    var bl = Math.min(maxR, Math.max(0, Math.round((radii.bl || 0) * 10) / 10));
    var r1 = function (n) { return Math.round(n * 10) / 10; };
    var parts = ['M ' + r1(x + tl) + ' ' + y, 'L ' + r1(x + w - tr) + ' ' + y];
    if (tr > 0) parts.push('A ' + tr + ' ' + tr + ' 0 0 1 ' + r1(x + w) + ' ' + r1(y + tr));
    parts.push('L ' + r1(x + w) + ' ' + r1(y + h - br));
    if (br > 0) parts.push('A ' + br + ' ' + br + ' 0 0 1 ' + r1(x + w - br) + ' ' + r1(y + h));
    parts.push('L ' + r1(x + bl) + ' ' + r1(y + h));
    if (bl > 0) parts.push('A ' + bl + ' ' + bl + ' 0 0 1 ' + x + ' ' + r1(y + h - bl));
    parts.push('L ' + x + ' ' + r1(y + tl));
    if (tl > 0) parts.push('A ' + tl + ' ' + tl + ' 0 0 1 ' + r1(x + tl) + ' ' + y);
    parts.push('Z');
    return parts.join(' ');
  }

  function hasAlpha(colorStr) {
    if (!colorStr || colorStr === 'transparent' || colorStr === 'none') return false;
    var m = colorStr.match(/rgba?\\([^)]+\\)/i);
    if (!m) return true;
    var parts = m[0].replace(/rgba?\\(|\\)/gi, '').split(/[,/]/);
    if (parts.length >= 4) {
      var a = parseFloat(parts[3]);
      return Number.isFinite(a) ? a > 0.02 : true;
    }
    return true;
  }

  function hasVisibleBorder(style) {
    var widths = [
      parseFloat(style.borderTopWidth) || 0,
      parseFloat(style.borderRightWidth) || 0,
      parseFloat(style.borderBottomWidth) || 0,
      parseFloat(style.borderLeftWidth) || 0,
    ];
    if (Math.max.apply(null, widths) < 0.5) return false;
    return hasAlpha(style.borderTopColor) || hasAlpha(style.borderLeftColor);
  }

  function hasVisibleSurface(style) {
    if (hasVisibleBorder(style)) return true;
    if (style.boxShadow && style.boxShadow !== 'none') return true;
    var bg = style.backgroundColor;
    var bgImg = style.backgroundImage;
    return hasAlpha(bg) || (bgImg && bgImg !== 'none');
  }

  function docRectOf(el) {
    var r = el.getBoundingClientRect();
    var sx = window.scrollX || 0;
    var sy = window.scrollY || 0;
    return {
      x: r.left + sx,
      y: r.top + sy,
      width: r.width,
      height: r.height,
      viewTop: r.top,
      viewBottom: r.bottom,
    };
  }

  function radiiOf(el, rect) {
    var style = window.getComputedStyle(el);
    var maxAxis = Math.min(rect.width / 2, rect.height / 2);
    return {
      tl: parseRadius(style.borderTopLeftRadius, maxAxis),
      tr: parseRadius(style.borderTopRightRadius, maxAxis),
      br: parseRadius(style.borderBottomRightRadius, maxAxis),
      bl: parseRadius(style.borderBottomLeftRadius, maxAxis),
    };
  }

  function textInkRect(el, fallbackRect) {
    try {
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
      var range = document.createRange();
      var first = null;
      var last = null;
      var node;
      while ((node = walker.nextNode())) {
        if (node.nodeValue && node.nodeValue.trim().length > 0) {
          if (!first) first = node;
          last = node;
        }
      }
      if (!first || !last) return fallbackRect;
      range.setStart(first, 0);
      range.setEnd(last, last.nodeValue.length);
      var rr = range.getBoundingClientRect();
      if (!rr || rr.width < 2 || rr.height < 2) return fallbackRect;
      var sx = window.scrollX || 0;
      var sy = window.scrollY || 0;
      return {
        x: rr.left + sx,
        y: rr.top + sy,
        width: rr.width,
        height: rr.height,
      };
    } catch (_e) {
      return fallbackRect;
    }
  }

  function hasDirectTextContent(el) {
    for (var i = 0; i < el.childNodes.length; i++) {
      var n = el.childNodes[i];
      if (n.nodeType === 3 && n.nodeValue && n.nodeValue.trim().length > 0) {
        return true;
      }
    }
    return false;
  }

  function isStyledLeafShape(el, rect, style) {
    var tag = el.tagName ? el.tagName.toLowerCase() : '';
    if (tag === 'button' || tag === 'input' || tag === 'select' || tag === 'textarea') return true;
    if (el.getAttribute && el.getAttribute('role') === 'button') return true;
    if (rect.width >= 14 && rect.height >= 14 && rect.width <= 360 && rect.height <= 96 && hasVisibleSurface(style)) {
      return true;
    }
    return false;
  }

  function collectSvgChartAtoms(svgNode, outAtoms) {
    var geomSelectors = 'path, polyline, polygon, circle, ellipse, rect, line';
    var children = svgNode.querySelectorAll(geomSelectors);
    var sx = window.scrollX || 0;
    var sy = window.scrollY || 0;
    var picked = 0;
    for (var i = 0; i < children.length && picked < 14; i++) {
      var child = children[i];
      if (typeof child.getTotalLength !== 'function') continue;
      var cRect = child.getBoundingClientRect();
      if (cRect.width < 2 && cRect.height < 2) continue;
      var len = 0;
      try {
        len = child.getTotalLength();
      } catch (_e) {
        len = 0;
      }
      if (!Number.isFinite(len) || len < 4) continue;
      var cStyle = window.getComputedStyle(child);
      var stroke = cStyle.stroke && cStyle.stroke !== 'none' ? cStyle.stroke : null;
      var fill = cStyle.fill && cStyle.fill !== 'none' ? cStyle.fill : null;
      if (!stroke && !fill) continue;
      var ctm = null;
      try {
        ctm = child.getScreenCTM();
      } catch (_e2) {
        ctm = null;
      }
      if (!ctm) continue;
      outAtoms.push({
        kind: 'svg-geom',
        el: child,
        svgHost: svgNode,
        ctm: ctm,
        scrollX: sx,
        scrollY: sy,
        len: len,
        stroke: stroke,
        fill: fill,
        rect: {
          x: cRect.left + sx,
          y: cRect.top + sy,
          width: cRect.width,
          height: cRect.height,
        },
      });
      picked++;
    }
    // If no individual vector primitives were extracted cleanly, treat the whole svg box
    if (picked === 0) {
      var r = docRectOf(svgNode);
      outAtoms.push({
        kind: 'shape',
        el: svgNode,
        rect: r,
        radii: radiiOf(svgNode, r),
        alsoRevealChildren: false,
      });
    }
  }

  function collectUnitAtoms(unitEl) {
    var atoms = [];
    var rowCount = 0;

    function visit(node, depth) {
      if (!node || node.nodeType !== 1 || depth > 8 || atoms.length >= 42) return;
      var style = window.getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return;
      var tag = node.tagName ? node.tagName.toLowerCase() : '';
      var r = docRectOf(node);
      if (r.width < 2 || r.height < 2) return;

      // 1. Real SVG charts / large icons
      if (tag === 'svg') {
        if (r.width >= 34 || r.height >= 26) {
          collectSvgChartAtoms(node, atoms);
        } else {
          atoms.push({
            kind: 'shape',
            el: node,
            rect: r,
            radii: { tl: 4, tr: 4, br: 4, bl: 4 },
            fastFade: true,
          });
        }
        return;
      }

      // 2. Slim progress bars / horizontal dividers
      var isProgress =
        (node.getAttribute && node.getAttribute('role') === 'progressbar') ||
        (r.height >= 2 && r.height <= 16 && r.width > r.height * 3.5 && node.childElementCount === 0 && hasAlpha(style.backgroundColor) && !hasDirectTextContent(node));
      if (isProgress) {
        atoms.push({ kind: 'bar', el: node, rect: r });
        return;
      }

      // 3. Table rows & list rows
      if (tag === 'tr' || (node.getAttribute && node.getAttribute('role') === 'row')) {
        rowCount++;
        atoms.push({
          kind: 'row',
          el: node,
          rect: r,
          cascadeOnly: rowCount > 5,
        });
        return;
      }

      // 4. Nested styled shapes (badges, buttons, icon circles, mini-cards, inputs)
      if (node !== unitEl && isStyledLeafShape(node, r, style)) {
        atoms.push({
          kind: 'shape',
          el: node,
          rect: r,
          radii: radiiOf(node, r),
        });
        return;
      }

      // 5. Text leaf or inline text wrapper
      var hasChildrenEl = node.children && node.children.length > 0;
      if (!hasChildrenEl && hasDirectTextContent(node)) {
        atoms.push({
          kind: 'text',
          el: node,
          rect: textInkRect(node, r),
          elRect: r,
        });
        return;
      }

      // Container with mixed direct text + inline elements (e.g. "76% 19/25")
      if (hasDirectTextContent(node) && r.height <= 42) {
        atoms.push({
          kind: 'text',
          el: node,
          rect: textInkRect(node, r),
          elRect: r,
        });
        return;
      }

      for (var i = 0; i < node.children.length; i++) {
        visit(node.children[i], depth + 1);
      }
    }

    visit(unitEl, 0);
    return atoms;
  }

  function findSectionUnits(sectionEl) {
    var found = [];
    var seen = new Set();

    function markUnit(el) {
      if (!el || seen.has(el)) return;
      // Skip if any ancestor inside sectionEl is already a unit
      var cur = el.parentElement;
      while (cur && cur !== sectionEl) {
        if (seen.has(cur)) return;
        cur = cur.parentElement;
      }
      seen.add(el);
      found.push(el);
    }

    var explicitCards = sectionEl.querySelectorAll('[data-slot="card"], table, form, article');
    for (var i = 0; i < explicitCards.length; i++) {
      var c = explicitCards[i];
      var cr = c.getBoundingClientRect();
      if (cr.width >= 60 && cr.height >= 36) {
        markUnit(c);
      }
    }

    // Also inspect direct grid/flex card siblings that may not carry [data-slot="card"]
    var containerCandidates = sectionEl.querySelectorAll('div, section');
    for (var j = 0; j < containerCandidates.length && found.length < 10; j++) {
      var cand = containerCandidates[j];
      if (seen.has(cand)) continue;
      // Skip if it already contains an explicit card we picked
      var hasPickedDescendant = false;
      for (var k = 0; k < found.length; k++) {
        if (cand.contains(found[k])) {
          hasPickedDescendant = true;
          break;
        }
      }
      if (hasPickedDescendant) continue;
      var r = cand.getBoundingClientRect();
      if (r.width < 90 || r.height < 48) continue;
      var style = window.getComputedStyle(cand);
      if (hasVisibleSurface(style) && cand.innerText && cand.innerText.trim().length > 0) {
        markUnit(cand);
      }
    }

    // If the section itself is a styled block (e.g., Hero Banner) or had no card sub-blocks, use sectionEl
    var secRect = sectionEl.getBoundingClientRect();
    if (found.length === 0 && secRect.width >= 60 && secRect.height >= 24) {
      found.push(sectionEl);
    } else if (found.length > 0) {
      // Check for loose section header block sitting above cards inside sectionEl
      var firstChild = sectionEl.firstElementChild;
      if (firstChild && !seen.has(firstChild)) {
        var containsAny = false;
        for (var m = 0; m < found.length; m++) {
          if (firstChild.contains(found[m]) || firstChild === found[m]) {
            containsAny = true;
            break;
          }
        }
        var fRect = firstChild.getBoundingClientRect();
        if (!containsAny && fRect.width >= 60 && fRect.height >= 20 && firstChild.innerText && firstChild.innerText.trim()) {
          found.unshift(firstChild);
        }
      }
    }

    return found.slice(0, 8);
  }

  function labelForElement(el) {
    if (!el) return 'AI · 绘制';
    var explicit = (el.getAttribute && (el.getAttribute('data-section-title') || el.getAttribute('aria-label'))) || '';
    if (explicit.trim().length >= 2 && explicit.trim().length <= 16) return 'AI · ' + explicit.trim();
    var candidates = el.querySelectorAll
      ? el.querySelectorAll('h1, h2, h3, [data-slot="card-description"], [data-slot="card-title"], span, p')
      : [];
    for (var i = 0; i < candidates.length; i++) {
      var cand = candidates[i];
      var t = cand && cand.innerText ? cand.innerText.trim().split(/\\n/)[0].trim() : '';
      if (t.length >= 2 && t.length <= 14 && !/^[\\d.,+%\\s-]+$/.test(t)) {
        return 'AI · ' + t;
      }
    }
    return 'AI · 绘制组件';
  }

  function prepareWavePlan(sectionEls) {
    var units = [];
    for (var i = 0; i < sectionEls.length; i++) {
      var sec = sectionEls[i];
      if (!sec || !sec.isConnected) continue;
      if (sec.innerText && sec.innerText.indexOf('正在构建') !== -1) continue;
      var secUnits = findSectionUnits(sec);
      for (var j = 0; j < secUnits.length; j++) {
        var uEl = secUnits[j];
        var rect = docRectOf(uEl);
        if (rect.width < 24 || rect.height < 18) continue;
        var style = window.getComputedStyle(uEl);
        var hasBorderOrSurface = hasVisibleSurface(style);
        var atoms = collectUnitAtoms(uEl);
        units.push({
          el: uEl,
          sectionEl: sec,
          rect: rect,
          radii: radiiOf(uEl, rect),
          drawOuter: hasBorderOrSurface,
          label: labelForElement(uEl),
          atoms: atoms,
        });
      }
    }
    return units;
  }

  function maskPlanBeforePaint(units) {
    for (var i = 0; i < units.length; i++) {
      var u = units[i];
      if (u.drawOuter) {
        u.el.setAttribute('data-wb-draw-shell', 'pending');
        trackedShells.add(u.el);
      }
      for (var j = 0; j < u.atoms.length; j++) {
        var a = u.atoms[j];
        a.el.setAttribute('data-wb-draw-atom', 'pending');
        trackedAtoms.add(a.el);
      }
    }
  }

  function syncStageBounds() {
    if (!stageEl || !svgEl) return;
    var h = Math.max(
      document.documentElement.scrollHeight || 0,
      document.body.scrollHeight || 0,
      window.innerHeight || 0,
    );
    var w = Math.max(document.documentElement.scrollWidth || 0, window.innerWidth || 0);
    stageEl.style.height = h + 'px';
    svgEl.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
  }

  function getOrCreatePen(slotIdx, color) {
    var pen = penPool[slotIdx];
    if (!pen) {
      var el = document.createElement('div');
      el.className = 'wb-draw-pen';
      el.innerHTML =
        '<span class="wb-draw-pen-spark"></span>' +
        '<svg class="wb-draw-pen-nib" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
        '<path d="M3 21L7.8 19.6L19.4 8C20.3 7.1 20.3 5.7 19.4 4.8L19.2 4.6C18.3 3.7 16.9 3.7 16 4.6L4.4 16.2L3 21Z" fill="var(--wb-pen-color, #007aff)" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round"/>' +
        '<path d="M14.2 6.4L17.6 9.8" stroke="#ffffff" stroke-width="1.3" stroke-linecap="round"/>' +
        '</svg>' +
        '<span class="wb-draw-pen-badge"><span class="wb-draw-pen-dot"></span><span class="wb-draw-pen-text">AI</span></span>';
      pensHostEl.appendChild(el);
      pen = {
        el: el,
        nibEl: el.querySelector('.wb-draw-pen-nib'),
        textEl: el.querySelector('.wb-draw-pen-text'),
        x: 0,
        y: 0,
        tilt: 0,
      };
      penPool[slotIdx] = pen;
    }
    pen.tilt = 0;
    pen.el.style.setProperty('--wb-pen-color', color);
    pen.el.style.opacity = '1';
    return pen;
  }

  function movePen(pen, x, y, writing, label) {
    if (!pen || !pen.el) return;
    var dx = x - (pen.x || x);
    pen.x = x;
    pen.y = y;
    var targetTilt = writing ? Math.max(-10, Math.min(10, dx * 0.65)) : 0;
    pen.tilt = (pen.tilt || 0) * 0.72 + targetTilt * 0.28;
    pen.el.style.transform = 'translate3d(' + x.toFixed(1) + 'px, ' + y.toFixed(1) + 'px, 0)';
    if (pen.nibEl) {
      pen.nibEl.style.transform = 'translate(-1.5px, -16.5px) rotate(' + pen.tilt.toFixed(1) + 'deg)';
    }
    pen.el.setAttribute('data-writing', writing ? 'true' : 'false');
    var vw = window.innerWidth || 900;
    pen.el.classList.toggle('flip-left', x > vw - 175);
    if (label && pen.textEl && pen.textEl.textContent !== label) {
      pen.textEl.textContent = label;
    }
  }

  function createSvgStrokePair(d, color, width, extraTransform) {
    var glow = document.createElementNS(SVG_NS, 'path');
    glow.setAttribute('d', d);
    glow.setAttribute('class', 'wb-draw-stroke-glow');
    glow.setAttribute('stroke', color);
    glow.setAttribute('stroke-width', String(width + 2.1));

    var core = document.createElementNS(SVG_NS, 'path');
    core.setAttribute('d', d);
    core.setAttribute('class', 'wb-draw-stroke-core');
    core.setAttribute('stroke', color);
    core.setAttribute('stroke-width', String(width));

    if (extraTransform) {
      glow.setAttribute('transform', extraTransform);
      core.setAttribute('transform', extraTransform);
    }

    svgEl.appendChild(glow);
    svgEl.appendChild(core);
    var totalLen = 0;
    try {
      totalLen = core.getTotalLength();
    } catch (_e) {
      totalLen = 100;
    }
    totalLen = Math.max(1, totalLen);
    var dash = String(totalLen + 1);
    glow.style.strokeDasharray = dash;
    glow.style.strokeDashoffset = dash;
    core.style.strokeDasharray = dash;
    core.style.strokeDashoffset = dash;
    activeStrokes.push(glow, core);
    return { glow: glow, core: core, totalLen: totalLen };
  }

  function fadeOutStroke(pair) {
    if (!pair) return;
    pair.glow.classList.add('wb-draw-stroke-fading');
    pair.core.classList.add('wb-draw-stroke-fading');
    window.setTimeout(function () {
      pair.glow.remove();
      pair.core.remove();
    }, 240);
  }

  function revealAtomClean(el) {
    if (!el) return;
    el.setAttribute('data-wb-draw-atom', 'revealing');
    el.style.clipPath = '';
    window.setTimeout(function () {
      if (el.getAttribute('data-wb-draw-atom') === 'revealing') {
        el.removeAttribute('data-wb-draw-atom');
      }
      trackedAtoms.delete(el);
    }, 180);
  }

  function revealShellClean(el) {
    if (!el) return;
    el.setAttribute('data-wb-draw-shell', 'revealing');
    window.setTimeout(function () {
      if (el.getAttribute('data-wb-draw-shell') === 'revealing') {
        el.removeAttribute('data-wb-draw-shell');
      }
      trackedShells.delete(el);
    }, 230);
  }

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function easeInOutQuad(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  function buildQueueForPen(units, durations, color) {
    var steps = [];
    for (var i = 0; i < units.length; i++) {
      var u = units[i];
      var outerStartPt = {
        x: u.rect.x + Math.min(u.radii.tl, u.rect.width / 2),
        y: u.rect.y,
      };
      // Smooth lift-glide to this unit
      steps.push({
        kind: 'glide',
        toX: outerStartPt.x,
        toY: outerStartPt.y,
        durationMs: i === 0 ? 45 : durations.glideMs,
        label: u.label,
        color: color,
      });

      if (u.drawOuter) {
        steps.push({
          kind: 'outer-stroke',
          unit: u,
          pathD: roundedRectPath(u.rect, u.radii),
          durationMs: durations.outerMs,
          label: u.label,
          color: color,
        });
      }

      for (var j = 0; j < u.atoms.length; j++) {
        var atom = u.atoms[j];
        if (atom.cascadeOnly) {
          steps.push({
            kind: 'instant-reveal',
            atom: atom,
            durationMs: 22,
          });
          continue;
        }
        if (atom.kind === 'shape') {
          if (atom.fastFade || (atom.rect.width < 22 && atom.rect.height < 22)) {
            steps.push({
              kind: 'shape-stroke',
              atom: atom,
              pathD: roundedRectPath(atom.rect, atom.radii),
              durationMs: Math.max(45, Math.round(durations.innerShapeMs * 0.6)),
              label: u.label,
              color: color,
            });
          } else {
            steps.push({
              kind: 'glide',
              toX: atom.rect.x + Math.min(atom.radii.tl || 0, atom.rect.width / 2),
              toY: atom.rect.y,
              durationMs: Math.max(24, Math.round(durations.glideMs * 0.65)),
              label: u.label,
              color: color,
            });
            steps.push({
              kind: 'shape-stroke',
              atom: atom,
              pathD: roundedRectPath(atom.rect, atom.radii),
              durationMs: durations.innerShapeMs,
              label: u.label,
              color: color,
            });
          }
        } else if (atom.kind === 'bar') {
          var midY = atom.rect.y + atom.rect.height / 2;
          steps.push({
            kind: 'glide',
            toX: atom.rect.x,
            toY: midY,
            durationMs: Math.max(24, Math.round(durations.glideMs * 0.65)),
            label: u.label,
            color: color,
          });
          steps.push({
            kind: 'bar-sweep',
            atom: atom,
            midY: midY,
            durationMs: durations.innerShapeMs,
            label: u.label,
            color: color,
          });
        } else if (atom.kind === 'svg-geom') {
          steps.push({
            kind: 'svg-geom-stroke',
            atom: atom,
            durationMs: Math.max(60, Math.round(durations.innerChartMs * 0.65)),
            label: u.label,
            color: color,
          });
        } else if (atom.kind === 'row') {
          var rowMidY = atom.rect.y + atom.rect.height / 2;
          steps.push({
            kind: 'glide',
            toX: atom.rect.x + 6,
            toY: rowMidY,
            durationMs: 24,
            label: u.label,
            color: color,
          });
          steps.push({
            kind: 'text-sweep',
            atom: atom,
            midY: rowMidY,
            durationMs: Math.max(40, Math.round(durations.innerTextMs * 0.85)),
            label: u.label,
            color: color,
          });
        } else if (atom.kind === 'text') {
          var tMidY = atom.rect.y + atom.rect.height * 0.6;
          steps.push({
            kind: 'glide',
            toX: atom.rect.x,
            toY: tMidY,
            durationMs: Math.max(22, Math.round(durations.glideMs * 0.55)),
            label: u.label,
            color: color,
          });
          steps.push({
            kind: 'text-sweep',
            atom: atom,
            midY: tMidY,
            durationMs: durations.innerTextMs,
            label: u.label,
            color: color,
          });
        }
      }
    }
    return steps;
  }

  function revealStubsClean() {
    trackedStubs.forEach(function (el) {
      el.setAttribute('data-wb-draw-stub', 'revealing');
      window.setTimeout(function () {
        if (el.getAttribute('data-wb-draw-stub') === 'revealing') {
          el.removeAttribute('data-wb-draw-stub');
        }
        trackedStubs.delete(el);
      }, 320);
    });
  }

  function finishAll() {
    if (activeRun && activeRun.rafId) {
      window.cancelAnimationFrame(activeRun.rafId);
    }
    activeRun = null;
    trackedShells.forEach(function (el) {
      el.removeAttribute('data-wb-draw-shell');
    });
    trackedShells.clear();
    trackedAtoms.forEach(function (el) {
      el.style.clipPath = '';
      el.removeAttribute('data-wb-draw-atom');
    });
    trackedAtoms.clear();
    trackedStubs.forEach(function (el) {
      el.removeAttribute('data-wb-draw-stub');
    });
    trackedStubs.clear();
    for (var i = 0; i < activeStrokes.length; i++) {
      activeStrokes[i].remove();
    }
    activeStrokes = [];
    for (var j = 0; j < penPool.length; j++) {
      if (penPool[j] && penPool[j].el) {
        penPool[j].el.style.opacity = '0';
        penPool[j].el.setAttribute('data-writing', 'false');
      }
    }
  }

  function animateSections(sectionEls, cb, extraStubEls) {
    finishAll();
    if (!rootEl || !stageEl || !svgEl || !pensHostEl || !sectionEls || !sectionEls.length) {
      if (cb) cb();
      onAllDone();
      return false;
    }
    if (prefersReducedMotion()) {
      if (cb) cb();
      onAllDone();
      return false;
    }

    var units = prepareWavePlan(sectionEls);
    if (!units.length) {
      if (cb) cb();
      onAllDone();
      return false;
    }

    // Mask shells, inner atoms, and deferred stub cards BEFORE browser next composite frame -> zero flicker!
    maskPlanBeforePaint(units);
    if (extraStubEls && extraStubEls.length) {
      for (var s = 0; s < extraStubEls.length; s++) {
        var stubEl = extraStubEls[s];
        if (stubEl && stubEl.isConnected) {
          stubEl.setAttribute('data-wb-draw-stub', 'pending');
          trackedStubs.add(stubEl);
        }
      }
    }
    syncStageBounds();
    onBeforeStart();

    var totalAtoms = 0;
    for (var i = 0; i < units.length; i++) totalAtoms += units[i].atoms.length;
    var durations = (function () {
      var penCount = units.length === 1 ? 1 : 2;
      var perPenCards = Math.ceil(units.length / penCount);
      var perPenAtoms = Math.ceil(totalAtoms / penCount);
      var budget = 1750;
      var raw = perPenCards * 260 + perPenAtoms * 95 + perPenCards * 70;
      var scale = raw > budget ? Math.max(0.46, budget / raw) : 1;
      var clamp = function (v, lo, hi) { return Math.max(lo, Math.min(hi, Math.round(v))); };
      return {
        outerMs: clamp(255 * scale, 145, 290),
        innerShapeMs: clamp(115 * scale, 58, 140),
        innerTextMs: clamp(82 * scale, 42, 105),
        innerChartMs: clamp(160 * scale, 85, 200),
        glideMs: clamp(72 * scale, 36, 90),
      };
    })();

    var penColors = isDarkTheme() ? PEN_DARK_COLORS : PEN_LIGHT_COLORS;
    var buckets = units.length === 1 ? [units] : [[], []];
    if (units.length > 1) {
      units.forEach(function (u, idx) {
        buckets[idx % 2].push(u);
      });
    }

    var tracks = buckets.map(function (bucket, idx) {
      var color = penColors[idx % penColors.length];
      var pen = getOrCreatePen(idx, color);
      var firstRect = bucket[0].rect;
      pen.x = firstRect.x;
      pen.y = firstRect.y;
      movePen(pen, pen.x, pen.y, false, bucket[0].label);
      return {
        idx: idx,
        color: color,
        pen: pen,
        steps: buildQueueForPen(bucket, durations, color),
        stepIndex: 0,
        stepStartTs: 0,
        activePair: null,
        fromX: pen.x,
        fromY: pen.y,
        shellRevealed: false,
      };
    });

    var runToken = { rafId: 0, cancelled: false };
    activeRun = runToken;

    function tick(now) {
      if (runToken.cancelled || activeRun !== runToken) return;
      var allFinished = true;

      for (var t = 0; t < tracks.length; t++) {
        var tr = tracks[t];
        if (tr.stepIndex >= tr.steps.length) {
          tr.pen.el.style.opacity = '0';
          continue;
        }
        allFinished = false;
        var step = tr.steps[tr.stepIndex];
        if (!tr.stepStartTs) {
          tr.stepStartTs = now;
          tr.fromX = tr.pen.x;
          tr.fromY = tr.pen.y;
          tr.shellRevealed = false;
          if (step.kind === 'outer-stroke' || step.kind === 'shape-stroke') {
            tr.activePair = createSvgStrokePair(step.pathD, step.color, step.kind === 'outer-stroke' ? 1.4 : 1.15);
          } else if (step.kind === 'svg-geom-stroke') {
            var geomD = step.atom.el.getAttribute('d');
            if (!geomD && step.atom.el.tagName.toLowerCase() === 'rect') {
              var rx = parseFloat(step.atom.el.getAttribute('x')) || 0;
              var ry = parseFloat(step.atom.el.getAttribute('y')) || 0;
              var rw = parseFloat(step.atom.el.getAttribute('width')) || 0;
              var rh = parseFloat(step.atom.el.getAttribute('height')) || 0;
              var rrx = parseFloat(step.atom.el.getAttribute('rx')) || 0;
              geomD = roundedRectPath({ x: rx, y: ry, width: rw, height: rh }, { tl: rrx, tr: rrx, br: rrx, bl: rrx });
            } else if (!geomD && step.atom.el.tagName.toLowerCase() === 'circle') {
              var cx = parseFloat(step.atom.el.getAttribute('cx')) || 0;
              var cy = parseFloat(step.atom.el.getAttribute('cy')) || 0;
              var cr = parseFloat(step.atom.el.getAttribute('r')) || 0;
              geomD = roundedRectPath({ x: cx - cr, y: cy - cr, width: cr * 2, height: cr * 2 }, { tl: cr, tr: cr, br: cr, bl: cr });
            } else if (!geomD && step.atom.el.tagName.toLowerCase() === 'line') {
              geomD = 'M ' + (step.atom.el.getAttribute('x1') || 0) + ' ' + (step.atom.el.getAttribute('y1') || 0) +
                ' L ' + (step.atom.el.getAttribute('x2') || 0) + ' ' + (step.atom.el.getAttribute('y2') || 0);
            }
            if (geomD) {
              var m = step.atom.ctm;
              var xform = 'translate(' + step.atom.scrollX + ', ' + step.atom.scrollY + ') matrix(' +
                m.a + ', ' + m.b + ', ' + m.c + ', ' + m.d + ', ' + m.e + ', ' + m.f + ')';
              tr.activePair = createSvgStrokePair(geomD, step.atom.stroke || step.color, 1.5, xform);
            } else {
              tr.activePair = createSvgStrokePair(roundedRectPath(step.atom.rect, { tl: 4, tr: 4, br: 4, bl: 4 }), step.color, 1.3);
            }
          } else if (step.kind === 'bar-sweep') {
            tr.activePair = createSvgStrokePair(
              'M ' + step.atom.rect.x.toFixed(1) + ' ' + step.midY.toFixed(1) +
              ' L ' + (step.atom.rect.x + step.atom.rect.width).toFixed(1) + ' ' + step.midY.toFixed(1),
              step.color,
              1.6
            );
          } else if (step.kind === 'instant-reveal') {
            revealAtomClean(step.atom.el);
          }
        }

        var rawP = Math.min(1, Math.max(0, (now - tr.stepStartTs) / Math.max(1, step.durationMs)));
        var p = step.kind === 'glide' ? easeInOutQuad(rawP) : easeOutCubic(rawP);

        if (step.kind === 'glide') {
          var gx = tr.fromX + (step.toX - tr.fromX) * p;
          var gy = tr.fromY + (step.toY - tr.fromY) * p;
          movePen(tr.pen, gx, gy, false, step.label);
        } else if (step.kind === 'outer-stroke' || step.kind === 'shape-stroke') {
          var pair = tr.activePair;
          var drawn = pair.totalLen * p;
          var offset = String(Math.max(0, pair.totalLen - drawn));
          pair.glow.style.strokeDashoffset = offset;
          pair.core.style.strokeDashoffset = offset;
          try {
            var pt = pair.core.getPointAtLength(Math.min(pair.totalLen, drawn));
            movePen(tr.pen, pt.x, pt.y, true, step.label);
          } catch (_e3) {}
          if (!tr.shellRevealed && rawP >= 0.85) {
            tr.shellRevealed = true;
            if (step.kind === 'outer-stroke') {
              revealShellClean(step.unit.el);
            } else {
              revealAtomClean(step.atom.el);
            }
          }
        } else if (step.kind === 'svg-geom-stroke') {
          var gPair = tr.activePair;
          var gDrawn = gPair.totalLen * p;
          var gOff = String(Math.max(0, gPair.totalLen - gDrawn));
          gPair.glow.style.strokeDashoffset = gOff;
          gPair.core.style.strokeDashoffset = gOff;
          try {
            var localPt = step.atom.el.getPointAtLength(Math.min(step.atom.len, step.atom.len * p));
            var mapped = localPt.matrixTransform(step.atom.ctm);
            movePen(tr.pen, mapped.x + step.atom.scrollX, mapped.y + step.atom.scrollY, true, step.label);
          } catch (_e4) {}
          if (!tr.shellRevealed && rawP >= 0.72) {
            tr.shellRevealed = true;
            revealAtomClean(step.atom.el);
          }
        } else if (step.kind === 'bar-sweep') {
          var bPair = tr.activePair;
          var bDrawn = bPair.totalLen * p;
          var bOff = String(Math.max(0, bPair.totalLen - bDrawn));
          bPair.glow.style.strokeDashoffset = bOff;
          bPair.core.style.strokeDashoffset = bOff;
          var bx = step.atom.rect.x + step.atom.rect.width * p;
          movePen(tr.pen, bx, step.midY, true, step.label);
          step.atom.el.setAttribute('data-wb-draw-atom', 'drawing');
          step.atom.el.style.clipPath = 'inset(0 ' + ((1 - p) * 100).toFixed(1) + '% 0 0)';
        } else if (step.kind === 'text-sweep') {
          var txStart = step.atom.rect.x;
          var txWidth = Math.max(8, step.atom.rect.width);
          var tx = txStart + txWidth * p;
          movePen(tr.pen, tx, step.midY, true, step.label);
          step.atom.el.setAttribute('data-wb-draw-atom', 'drawing');
          var elLeft = (step.atom.elRect && step.atom.elRect.x) || txStart;
          var elWidth = Math.max(txWidth, (step.atom.elRect && step.atom.elRect.width) || txWidth);
          var revealRight = (tx - elLeft) + 1.5;
          var rightInset = Math.max(0, elWidth - revealRight);
          step.atom.el.style.clipPath = 'inset(-4px ' + rightInset.toFixed(1) + 'px -4px -2px)';
        }

        if (rawP >= 1) {
          if (step.kind === 'outer-stroke') {
            if (!tr.shellRevealed) revealShellClean(step.unit.el);
            fadeOutStroke(tr.activePair);
          } else if (step.kind === 'shape-stroke' || step.kind === 'svg-geom-stroke') {
            if (!tr.shellRevealed) revealAtomClean(step.atom.el);
            fadeOutStroke(tr.activePair);
          } else if (step.kind === 'bar-sweep') {
            fadeOutStroke(tr.activePair);
            revealAtomClean(step.atom.el);
          } else if (step.kind === 'text-sweep') {
            revealAtomClean(step.atom.el);
          }
          tr.activePair = null;
          tr.stepIndex++;
          tr.stepStartTs = 0;
        }
      }

      if (allFinished) {
        activeRun = null;
        trackedShells.forEach(function (el) { el.removeAttribute('data-wb-draw-shell'); });
        trackedShells.clear();
        trackedAtoms.forEach(function (el) {
          el.style.clipPath = '';
          el.removeAttribute('data-wb-draw-atom');
        });
        trackedAtoms.clear();
        revealStubsClean();
        if (cb) cb();
        onAllDone();
        return;
      }

      runToken.rafId = window.requestAnimationFrame(tick);
    }

    runToken.rafId = window.requestAnimationFrame(tick);
    return true;
  }

  return {
    animateSections: animateSections,
    finishAll: finishAll,
    isActive: function () { return Boolean(activeRun); },
  };
}
`;

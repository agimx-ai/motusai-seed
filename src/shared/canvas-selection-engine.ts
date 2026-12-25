/**
 * Shared in-page canvas element & marquee-region selection CSS and JS engine.
 * Used identically by:
 * - Workbench sandbox iframe (`workbench-sandbox-document.ts` + `workbench-sandbox-host.ts`, via `postMessage`)
 * - Delegate ("代劳") built-in browser (`annotation-overlay.ts` Closed Shadow DOM, via CDP `Runtime.addBinding`)
 */

export const CANVAS_SELECTION_CSS = `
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
    #wb-hover-box,
    .wb-hover-box {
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

    #wb-marquee-box,
    .wb-marquee-box {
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
    .wb-teardrop-pin {
      position: fixed;
      top: 0;
      left: 0;
      display: grid;
      place-items: center;
      width: 28px;
      height: 28px;
      padding: 0;
      margin: 0;
      border: 2px solid #ffffff;
      border-radius: 9999px 9999px 9999px 4px;
      background: #2b92ff;
      color: #ffffff;
      font-size: 11px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      line-height: 1;
      cursor: pointer;
      pointer-events: auto;
      box-shadow: 0 6px 18px -3px rgba(43, 146, 255, 0.58);
      transform: translate(-50%, -50%);
      transition: transform 140ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 140ms ease;
      z-index: 6;
    }
    .wb-teardrop-pin:hover {
      transform: translate(-50%, -50%) scale(1.06);
    }
    .wb-teardrop-pin.wb-pin-active {
      transform: translate(-50%, -50%) scale(1.12);
      box-shadow: 0 0 0 3px rgba(43, 146, 255, 0.35), 0 6px 18px -3px rgba(43, 146, 255, 0.58);
      z-index: 8;
    }
`;

/**
 * Pure browser JS factory string shared verbatim by Workbench sandbox and Delegate overlay.
 * Defines `createCanvasSelectionEngine(opts)` in the enclosing IIFE/module scope.
 */
export const CANVAS_SELECTION_ENGINE_JS = `
    function createCanvasSelectionEngine(opts) {
      const getScopeRoot = opts.getScopeRoot;
      const isIgnoredElement = opts.isIgnoredElement;
      const hoverBox = opts.hoverBox;
      const hoverTag = opts.hoverTag || null;
      const marqueeBox = opts.marqueeBox;
      const selectedBoxesHost = opts.selectedBoxesHost;
      const pinsHost = opts.pinsHost || null;
      const onElementSelected = opts.onElementSelected;
      const onSelectModeChanged = opts.onSelectModeChanged;
      const onSelectionCleared = opts.onSelectionCleared;
      const onSelectionsRects = opts.onSelectionsRects;
      const onPinClick = opts.onPinClick || null;
      const toggleDocumentSelectClass = opts.toggleDocumentSelectClass || ((enabled) => {
        document.documentElement.classList.toggle('wb-select-mode', enabled);
      });
      const shouldIgnoreEvent = opts.shouldIgnoreEvent || null;

      let selectMode = false;
      let hoveredElement = null;
      let selectedStates = [];
      let activeSelectionId = null;
      let annotationsHidden = false;
      const selectedBoxMap = new Map();
      const pinMap = new Map();
      let dragOrigin = null;
      let isDraggingMarquee = false;
      let suppressClickUntil = 0;
      let selectionSyncRaf = 0;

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
        const scope = getScopeRoot();
        if (el === document.documentElement || el === document.body || el === scope) return false;
        if (isIgnoredElement && isIgnoredElement(el)) return false;
        if (scope && !scope.contains(el)) return false;
        const r = el.getBoundingClientRect();
        if (r.width < 6 || r.height < 6) return false;
        return true;
      }

      function computeCssSelector(el) {
        if (!el || el.nodeType !== 1) return '';
        const scope = getScopeRoot();
        if (el.id) return '#' + CSS.escape(el.id);
        const testId = el.getAttribute('data-testid');
        if (testId) return \`[data-testid="\${testId.replace(/"/g, '\\\\"')}"]\`;
        const parts = [];
        let cur = el;
        while (cur && cur.nodeType === 1 && cur !== scope && cur !== document.body && parts.length < 6) {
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
        const scope = getScopeRoot();
        let cur = el;
        for (let depth = 0; cur && cur !== scope && depth < 5; depth++) {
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
          axRole: el.getAttribute('role') || tagName,
          axName: cleanText(el.getAttribute('aria-label') || el.innerText || el.textContent, 120),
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

        const scope = getScopeRoot();
        const candidates = scope
          ? Array.from(scope.querySelectorAll('h1, h2, h3, h4, button, a, input, select, textarea, table, form, section, article, [role="button"], [role="region"]'))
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
          axRole: 'region',
          axName: label,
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

      function ensurePinEl(id) {
        if (!pinsHost) return null;
        let pin = pinMap.get(id);
        if (!pin) {
          pin = document.createElement('button');
          pin.type = 'button';
          pin.className = 'wb-teardrop-pin';
          pin.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            e.stopPropagation();
          });
          pin.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const state = selectedStates.find((s) => s.id === id);
            if (!state || !onPinClick) return;
            const live = computeStateLiveRect(state);
            const anchor = computePinAnchor(state, live.rect);
            onPinClick(id, anchor, live.rect);
          });
          pinsHost.appendChild(pin);
          pinMap.set(id, pin);
        }
        return pin;
      }

      function computeStateLiveRect(state) {
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        const scope = getScopeRoot();
        if (state.mode === 'element' && state.selector) {
          try {
            const el = (scope || document).querySelector(state.selector);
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

      function computePinAnchor(state, rect) {
        const vw = Math.max(1, window.innerWidth);
        const vh = Math.max(1, window.innerHeight);
        const r = rect || state.rect;
        if (!r) return { x: 24, y: 24 };
        let ax;
        let ay;
        if (typeof state.anchorRelX === 'number' && typeof state.anchorRelY === 'number') {
          ax = r.x + r.width * state.anchorRelX;
          ay = r.y + r.height * state.anchorRelY;
        } else if (state.anchor && typeof state.anchor.x === 'number' && typeof state.anchor.y === 'number') {
          ax = state.anchor.x;
          ay = state.anchor.y;
        } else {
          ax = r.x + Math.min(28, r.width * 0.25);
          ay = r.y + Math.min(24, r.height * 0.35);
        }
        return {
          x: Math.round(Math.max(18, Math.min(vw - 18, ax))),
          y: Math.round(Math.max(18, Math.min(vh - 18, ay))),
        };
      }

      function refreshSelectedOverlay(notifyHost = false) {
        const activeIds = new Set();
        const updatedRects = [];
        for (let idx = 0; idx < selectedStates.length; idx += 1) {
          const state = selectedStates[idx];
          if (!state || !state.id) continue;
          activeIds.add(state.id);
          const box = ensureSelectedBoxEl(state.id);
          const pin = ensurePinEl(state.id);
          const { rect, visible } = computeStateLiveRect(state);
          const isActive = state.id === activeSelectionId;
          const showVisual = !annotationsHidden && visible && Boolean(rect);
          if (box) {
            box.classList.toggle('wb-selected-active', isActive);
            if (showVisual && rect) {
              positionBox(box, null, rect);
            } else {
              hideBox(box);
            }
          }
          if (pin) {
            if (showVisual && rect) {
              const anchor = computePinAnchor(state, rect);
              pin.style.display = 'grid';
              pin.style.left = anchor.x + 'px';
              pin.style.top = anchor.y + 'px';
              pin.textContent = String(state.index || idx + 1);
              pin.classList.toggle('wb-pin-active', isActive);
              const titleLabel = state.label || state.selector || '选区';
              pin.title = state.comment ? \`\${titleLabel}：\${state.comment}\` : \`\${titleLabel} · 点击添加评论\`;
              pin.setAttribute('aria-label', pin.title);
            } else {
              pin.style.display = 'none';
            }
          }
          if (notifyHost && rect) {
            const anchor = computePinAnchor(state, rect);
            updatedRects.push({ id: state.id, rect, anchor, visible });
          }
        }
        for (const [id, box] of selectedBoxMap.entries()) {
          if (!activeIds.has(id)) {
            box.remove();
            selectedBoxMap.delete(id);
          }
        }
        for (const [id, pin] of pinMap.entries()) {
          if (!activeIds.has(id)) {
            pin.remove();
            pinMap.delete(id);
          }
        }
        if (notifyHost && updatedRects.length > 0 && onSelectionsRects) {
          onSelectionsRects(updatedRects);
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
        toggleDocumentSelectClass(selectMode);
        if (!selectMode) {
          hoveredElement = null;
          dragOrigin = null;
          isDraggingMarquee = false;
          hideBox(hoverBox);
          hideBox(marqueeBox);
        }
      }

      function syncSelections(list, activeId, hidden = false) {
        const prevMap = new Map(selectedStates.map((s) => [s.id, s]));
        const nextList = Array.isArray(list) ? list : [];
        annotationsHidden = Boolean(hidden);
        selectedStates = nextList
          .filter((item) => item && typeof item.id === 'string')
          .map((item, idx) => {
            const existing = prevMap.get(item.id);
            const rect = item.rect || existing?.rect;
            const anchor = item.anchor || existing?.anchor;
            let anchorRelX = existing?.anchorRelX;
            let anchorRelY = existing?.anchorRelY;
            if (anchorRelX === undefined && anchor && rect && rect.width > 0 && rect.height > 0) {
              anchorRelX = Math.max(0, Math.min(1, (anchor.x - rect.x) / rect.width));
              anchorRelY = Math.max(0, Math.min(1, (anchor.y - rect.y) / rect.height));
            }
            return {
              id: item.id,
              index: typeof item.index === 'number' ? item.index : idx + 1,
              mode: item.mode === 'region' ? 'region' : 'element',
              selector: typeof item.selector === 'string' ? item.selector : '',
              label: typeof item.label === 'string' ? item.label : '',
              comment: typeof item.comment === 'string' ? item.comment : '',
              rect,
              anchor,
              anchorRelX,
              anchorRelY,
              baseRect: existing?.baseRect ?? rect,
              scrollOrigin: existing?.scrollOrigin ?? { x: window.scrollX, y: window.scrollY },
            };
          });
        activeSelectionId = typeof activeId === 'string' ? activeId : null;
        refreshSelectedOverlay(false);
      }

      function focusSelection(targetId) {
        const target = selectedStates.find((item) => item.id === targetId);
        if (!target) return null;
        activeSelectionId = target.id;
        let scrolled = false;
        const scope = getScopeRoot();
        if (target.mode === 'element' && target.selector) {
          try {
            const el = (scope || document).querySelector(target.selector);
            if (el) {
              el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
              scrolled = true;
            }
          } catch {
            // Fall back to rect scrolling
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
        const live = computeStateLiveRect(target);
        return {
          rect: live.rect,
          anchor: computePinAnchor(target, live.rect),
        };
      }

      function clearSelections() {
        selectedStates = [];
        activeSelectionId = null;
        refreshSelectedOverlay(false);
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
        if (shouldIgnoreEvent && shouldIgnoreEvent(event)) {
          hideBox(hoverBox);
          return;
        }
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
        if (shouldIgnoreEvent && shouldIgnoreEvent(event)) return;
        event.preventDefault();
        event.stopPropagation();
        dragOrigin = { x: event.clientX, y: event.clientY };
        isDraggingMarquee = false;
      }, true);

      window.addEventListener('pointerup', (event) => {
        if (!selectMode || !dragOrigin) return;
        if (shouldIgnoreEvent && shouldIgnoreEvent(event)) {
          dragOrigin = null;
          isDraggingMarquee = false;
          hideBox(marqueeBox);
          return;
        }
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

        if (selection && onElementSelected) {
          onElementSelected(selection);
        }
      }, true);

      window.addEventListener('click', (event) => {
        if (shouldIgnoreEvent && shouldIgnoreEvent(event)) return;
        if (selectMode || Date.now() < suppressClickUntil) {
          event.preventDefault();
          event.stopPropagation();
        }
      }, true);

      function handleEscapeKey() {
        if (selectMode) {
          setSelectMode(false);
          if (onSelectModeChanged) onSelectModeChanged(false);
          return true;
        }
        if (!activeSelectionId && selectedStates.length > 0) {
          if (onSelectionCleared) onSelectionCleared();
          return true;
        }
        return false;
      }

      return {
        clampRect,
        positionBox,
        hideBox,
        isInspectableElement,
        computeCssSelector,
        cleanText,
        describeElementLabel,
        buildElementSelection,
        buildRegionSelection,
        setSelectMode,
        isSelectMode: () => selectMode,
        syncSelections,
        focusSelection,
        clearSelections,
        refreshSelectedOverlay,
        getSelectedStates: () => selectedStates,
        getActiveSelectionId: () => activeSelectionId,
        handleEscapeKey,
      };
    }
`;

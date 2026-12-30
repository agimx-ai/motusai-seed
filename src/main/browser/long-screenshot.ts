import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { nativeImage } from 'electron';

export const MAX_SKIA_IMAGE_HEIGHT = 32_000;
export const DEFAULT_LONG_SCREENSHOT_MAX_FRAMES = 20;
export const DEFAULT_LONG_SCREENSHOT_MAX_HEIGHT_CSS = 24_000;
export const DEFAULT_LONG_SCREENSHOT_WAIT_MS = 280;
export const DEFAULT_LONG_SCREENSHOT_TIMEOUT_MS = 45_000;
export const DEFAULT_SINGLE_FRAME_TIMEOUT_MS = 10_000;

export type DecodedBitmapFrame = {
  width: number;
  height: number;
  bitmap: Buffer;
};

/**
 * Crops a viewport-relative CSS rectangle from a full-viewport BGRA bitmap frame.
 * Avoids Chromium CDP `Page.captureScreenshot({ clip })` document-origin coordinate bugs
 * on scrolled surfaces and HiDPI displays.
 */
export function cropBitmapRect(
  frame: DecodedBitmapFrame,
  rect: { x: number; y: number; width: number; height: number },
  viewport: { width: number; height: number },
): DecodedBitmapFrame {
  if (
    frame.width <= 0 ||
    frame.height <= 0 ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    (rect.x <= 1 &&
      rect.y <= 1 &&
      rect.width >= viewport.width - 2 &&
      rect.height >= viewport.height - 2)
  ) {
    return frame;
  }

  const scaleX = frame.width / viewport.width;
  const scaleY = frame.height / viewport.height;
  const px = Math.max(0, Math.min(frame.width - 1, Math.round(rect.x * scaleX)));
  const py = Math.max(0, Math.min(frame.height - 1, Math.round(rect.y * scaleY)));
  const pw = Math.max(1, Math.min(frame.width - px, Math.round(rect.width * scaleX)));
  const ph = Math.max(1, Math.min(frame.height - py, Math.round(rect.height * scaleY)));

  if (px === 0 && py === 0 && pw === frame.width && ph === frame.height) {
    return frame;
  }

  const srcStride = frame.width * 4;
  const dstStride = pw * 4;
  const out = Buffer.allocUnsafe(dstStride * ph);
  for (let row = 0; row < ph; row += 1) {
    const srcStart = (py + row) * srcStride + px * 4;
    frame.bitmap.copy(out, row * dstStride, srcStart, srcStart + dstStride);
  }
  return { width: pw, height: ph, bitmap: out };
}

export type LongScreenshotFrameMeta = {
  frame_index: number;
  scroll_top_before: number;
  scroll_top_after: number;
  actual_delta_css: number;
  capture_ms: number;
  frame_changed: boolean;
  diff_score: number;
};

export type LongScreenshotInput = {
  target?: string;
  scroll_container?: string;
  max_frames?: number;
  max_height?: number;
  step_px?: number;
  wait_ms?: number;
  timeout_ms?: number;
  frame_timeout_ms?: number;
  end_marker_text?: string;
  end_marker_selector?: string;
  format?: 'jpeg' | 'png';
  quality?: number;
  include_base64?: boolean;
};

export type LongScreenshotResult = {
  ok: true;
  tab_id: string;
  url: string;
  title: string;
  save_path: string;
  mime_type: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  css_width: number;
  css_height: number;
  frames_captured: number;
  reached_end: boolean;
  stop_reason: 'reached_bottom' | 'end_marker' | 'max_frames' | 'max_height' | 'scroll_stalled' | 'single_frame';
  truncated_reason?: 'max_frames' | 'max_height' | 'scroll_stalled';
  displacements: LongScreenshotFrameMeta[];
  total_duration_ms: number;
  image_base64?: string;
};

/**
 * Fast sampled Mean Absolute Difference (0..255) across two BGRA bitmaps of matching dimensions.
 * Returns 255 if dimensions differ; ~0 indicates identical/stale compositor frame.
 */
export function computeBitmapDiffScore(a: DecodedBitmapFrame, b: DecodedBitmapFrame): number {
  if (a.width !== b.width || a.height !== b.height || a.bitmap.length !== b.bitmap.length) {
    return 255;
  }
  const totalPixels = a.width * a.height;
  if (totalPixels === 0) return 0;
  const pixelStride = Math.max(1, Math.floor(totalPixels / 4_000));
  let sumDiff = 0;
  let samples = 0;
  for (let p = 0; p < totalPixels; p += pixelStride) {
    const off = p * 4;
    sumDiff +=
      Math.abs(a.bitmap[off]! - b.bitmap[off]!) +
      Math.abs(a.bitmap[off + 1]! - b.bitmap[off + 1]!) +
      Math.abs(a.bitmap[off + 2]! - b.bitmap[off + 2]!);
    samples += 3;
  }
  return samples > 0 ? sumDiff / samples : 0;
}

/**
 * Estimates vertical pixel displacement (`dy > 0`) between two consecutive same-size BGRA frames
 * when scrolling opaque Canvas / virtualized views that do not expose DOM `scrollTop`.
 * Picks a high-detail band near the bottom of `prev` and locates its exact shifted position in `curr`.
 * Returns `null` when no confident match is found (caller falls back to configured `stepCss`).
 */
export function estimateVerticalPixelDisplacement(
  prev: DecodedBitmapFrame,
  curr: DecodedBitmapFrame,
  maxShiftPx?: number,
): number | null {
  if (prev.width !== curr.width || prev.height !== curr.height || prev.width < 32 || prev.height < 64) {
    return null;
  }
  const w = prev.width;
  const h = prev.height;
  const stride = w * 4;
  const bandH = Math.min(36, Math.max(12, Math.floor(h * 0.06)));
  const xStart = Math.floor(w * 0.08);
  const xEnd = Math.max(xStart + 16, Math.floor(w * 0.8));
  const xStep = Math.max(1, Math.floor((xEnd - xStart) / 28));
  const rowStep = Math.max(1, Math.floor(bandH / 8));

  // Pick the candidate bottom band with highest visual detail (avoid blank padding)
  const candidates = [
    Math.floor(h * 0.84) - bandH,
    Math.floor(h * 0.74) - bandH,
    Math.floor(h * 0.64) - bandH,
  ].filter((y) => y >= 16 && y + bandH <= h - 8);

  let refY = candidates[0] ?? Math.floor(h * 0.75);
  let bestVariance = -1;
  for (const cy of candidates) {
    let minLuma = 255;
    let maxLuma = 0;
    let edgeSum = 0;
    for (let r = 0; r < bandH; r += rowStep) {
      let prevLuma = -1;
      for (let x = xStart; x < xEnd; x += xStep) {
        const off = (cy + r) * stride + x * 4;
        const luma = (prev.bitmap[off]! + prev.bitmap[off + 1]! + prev.bitmap[off + 2]!) / 3;
        if (luma < minLuma) minLuma = luma;
        if (luma > maxLuma) maxLuma = luma;
        if (prevLuma >= 0) edgeSum += Math.abs(luma - prevLuma);
        prevLuma = luma;
      }
    }
    const score = edgeSum + (maxLuma - minLuma) * 2;
    if (score > bestVariance) {
      bestVariance = score;
      refY = cy;
    }
  }
  if (bestVariance < 120) return null;

  const limitShift = Math.min(refY, Math.max(16, Math.round(maxShiftPx ?? h * 0.92)));
  const minCandY = Math.max(0, refY - limitShift);
  const maxCandY = refY - 6;
  if (maxCandY <= minCandY) return null;

  const bandMad = (candY: number): number => {
    let sum = 0;
    let n = 0;
    for (let r = 0; r < bandH; r += rowStep) {
      const pRow = (refY + r) * stride;
      const cRow = (candY + r) * stride;
      for (let x = xStart; x < xEnd; x += xStep) {
        const pOff = pRow + x * 4;
        const cOff = cRow + x * 4;
        sum +=
          Math.abs(prev.bitmap[pOff]! - curr.bitmap[cOff]!) +
          Math.abs(prev.bitmap[pOff + 1]! - curr.bitmap[cOff + 1]!) +
          Math.abs(prev.bitmap[pOff + 2]! - curr.bitmap[cOff + 2]!);
        n += 3;
      }
    }
    return n > 0 ? sum / n : 255;
  };

  let bestY = -1;
  let bestMad = 255;
  for (let y = minCandY; y <= maxCandY; y += 2) {
    const d = bandMad(y);
    if (d < bestMad) {
      bestMad = d;
      bestY = y;
    }
  }
  if (bestY < 0) return null;

  // Fine 1px refinement around best coarse candidate
  for (let y = Math.max(minCandY, bestY - 2); y <= Math.min(maxCandY, bestY + 2); y += 1) {
    const d = bandMad(y);
    if (d < bestMad) {
      bestMad = d;
      bestY = y;
    }
  }

  // Require strong pixel agreement to accept estimated displacement
  if (bestMad > 8.5) return null;
  const shift = refY - bestY;
  return shift >= 6 ? shift : null;
}

export type StitchableFrame = {
  bitmap: DecodedBitmapFrame;
  /** CSS pixels actually scrolled since the previous frame (0 for frame 0). */
  actualDeltaCss: number;
  /** CSS height of the captured clip region. */
  clipHeightCss: number;
};

/**
 * Stitches sequential vertically-scrolled BGRA bitmap frames into a single seamless tall bitmap,
 * cropping the exact overlap rows derived from DOM `actualDeltaCss * pixelRatio` so zero lines
 * are duplicated or dropped.
 */
export function stitchVerticalBitmapFrames(
  frames: readonly StitchableFrame[],
  maxOutputHeightPx = MAX_SKIA_IMAGE_HEIGHT,
): {
  width: number;
  height: number;
  bitmap: Buffer;
  truncatedByMaxHeight: boolean;
} {
  if (frames.length === 0) {
    throw new Error('LONG_SCREENSHOT_EMPTY: 未采集到任何有效图像帧。');
  }

  const first = frames[0]!.bitmap;
  const baseWidth = first.width;
  if (baseWidth <= 0 || first.height <= 0) {
    throw new Error('LONG_SCREENSHOT_EMPTY: 首帧截图尺寸为空，无法拼接。');
  }

  const safeMaxHeight = Math.max(first.height, Math.min(MAX_SKIA_IMAGE_HEIGHT, Math.round(maxOutputHeightPx)));
  const rowStride = baseWidth * 4;
  const strips: Array<{ buf: Buffer; rows: number }> = [];
  let totalRows = 0;
  let truncatedByMaxHeight = false;

  for (let i = 0; i < frames.length; i += 1) {
    const item = frames[i]!;
    const frame = item.bitmap;
    if (frame.width !== baseWidth || frame.height <= 0) {
      continue;
    }

    let startRow = 0;
    if (i > 0) {
      const ratio = item.clipHeightCss > 0 ? frame.height / item.clipHeightCss : 1;
      const keepRows = Math.max(1, Math.min(frame.height, Math.round(item.actualDeltaCss * ratio)));
      startRow = Math.max(0, frame.height - keepRows);
    }

    let rowsToCopy = frame.height - startRow;
    if (rowsToCopy <= 0) continue;

    if (totalRows + rowsToCopy > safeMaxHeight) {
      rowsToCopy = Math.max(0, safeMaxHeight - totalRows);
      truncatedByMaxHeight = true;
    }
    if (rowsToCopy <= 0) break;

    const sliceStart = startRow * rowStride;
    const sliceEnd = (startRow + rowsToCopy) * rowStride;
    strips.push({
      buf: frame.bitmap.subarray(sliceStart, sliceEnd),
      rows: rowsToCopy,
    });
    totalRows += rowsToCopy;
    if (truncatedByMaxHeight) break;
  }

  const stitched = Buffer.allocUnsafe(rowStride * totalRows);
  let offset = 0;
  for (const strip of strips) {
    strip.buf.copy(stitched, offset);
    offset += strip.buf.length;
  }

  return {
    width: baseWidth,
    height: totalRows,
    bitmap: stitched,
    truncatedByMaxHeight,
  };
}

export type LongScreenshotPageGeometry = {
  found: boolean;
  error?: string;
  isWindowScroll: boolean;
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
  clip: { x: number; y: number; width: number; height: number };
  viewport: { width: number; height: number; dpr: number };
  endMarkerMatched: boolean;
};

export type LongScreenshotDriver = {
  tabId: string;
  getTabMeta: () => { url: string; title: string };
  evaluateJson: <T>(expression: string) => Promise<T>;
  captureFrame: (options: {
    clip?: { x: number; y: number; width: number; height: number };
    format: 'jpeg' | 'png';
    quality: number;
    timeoutMs: number;
  }) => Promise<{ data: string; mimeType: 'image/jpeg' | 'image/png' }>;
  dispatchWheel?: (x: number, y: number, deltaY: number) => Promise<void>;
  decodeFrame?: (base64: string) => DecodedBitmapFrame;
  encodeBitmap?: (bitmap: Buffer, width: number, height: number, format: 'jpeg' | 'png', quality: number) => Buffer;
  capturesDir: string;
};

function defaultDecodeFrame(base64: string): DecodedBitmapFrame {
  const img = nativeImage.createFromBuffer(Buffer.from(base64, 'base64'));
  const size = img.getSize();
  const bitmap = img.toBitmap();
  return { width: size.width, height: size.height, bitmap };
}

function defaultEncodeBitmap(
  bitmap: Buffer,
  width: number,
  height: number,
  format: 'jpeg' | 'png',
  quality: number,
): Buffer {
  const img = nativeImage.createFromBitmap(bitmap, { width, height });
  return format === 'png' ? img.toPNG() : img.toJPEG(quality);
}

function buildInspectGeometryExpr(input: {
  target?: string;
  scrollContainer?: string;
  endMarkerText?: string;
  endMarkerSelector?: string;
}): string {
  return `(() => {
    const targetSel = ${JSON.stringify(input.target || '')};
    const scrollSel = ${JSON.stringify(input.scrollContainer || '')};
    const endText = ${JSON.stringify(input.endMarkerText || '')};
    const endSel = ${JSON.stringify(input.endMarkerSelector || '')};
    const vw = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1280);
    const vh = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 800);
    const dpr = Math.max(1, window.devicePixelRatio || 1);

    const isScrollableEl = (el) => {
      if (!el || el === document.body || el === document.documentElement) return false;
      const st = window.getComputedStyle(el);
      const oy = st.overflowY || st.overflow || '';
      return (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && el.scrollHeight > el.clientHeight + 4;
    };

    const targetEl = targetSel ? document.querySelector(targetSel) : null;
    if (targetSel && !targetEl) {
      return { found: false, error: '未找到目标截图元素：' + targetSel };
    }

    let scroller = scrollSel ? document.querySelector(scrollSel) : null;
    if (scrollSel && !scroller) {
      return { found: false, error: '未找到滚动容器元素：' + scrollSel };
    }
    if (!scroller && targetEl) {
      if (isScrollableEl(targetEl)) {
        scroller = targetEl;
      } else {
        // Check scrollable descendant or nearest scrollable ancestor
        const desc = Array.from(targetEl.querySelectorAll('*')).find((el) => isScrollableEl(el));
        if (desc) scroller = desc;
        else {
          let p = targetEl.parentElement;
          while (p && p !== document.body && p !== document.documentElement) {
            if (isScrollableEl(p)) { scroller = p; break; }
            p = p.parentElement;
          }
        }
      }
    }

    const isWindowScroll = !scroller || scroller === document.body || scroller === document.documentElement;
    const docEl = document.scrollingElement || document.documentElement || document.body;
    const scrollTop = isWindowScroll ? (window.scrollY || docEl.scrollTop || 0) : scroller.scrollTop;
    const scrollHeight = isWindowScroll ? (docEl.scrollHeight || vh) : scroller.scrollHeight;
    const clientHeight = isWindowScroll ? vh : scroller.clientHeight;

    let clip = { x: 0, y: 0, width: vw, height: vh };
    const clipEl = targetEl || (!isWindowScroll ? scroller : null);
    if (clipEl) {
      const r = clipEl.getBoundingClientRect();
      const cs = window.getComputedStyle(clipEl);
      const bl = parseFloat(cs.borderLeftWidth) || 0;
      const bt = parseFloat(cs.borderTopWidth) || 0;
      const br = parseFloat(cs.borderRightWidth) || 0;
      const bb = parseFloat(cs.borderBottomWidth) || 0;
      // Inset by CSS borders so static container borders never repeat across stitched scroll seams
      const innerLeft = r.left + bl;
      const innerTop = r.top + bt;
      const innerRight = r.right - br;
      const innerBottom = r.bottom - bb;
      const x = Math.max(0, Math.min(vw - 1, Math.ceil(innerLeft)));
      const y = Math.max(0, Math.min(vh - 1, Math.ceil(innerTop)));
      const right = Math.max(x + 1, Math.min(vw, Math.floor(innerRight)));
      const bottom = Math.max(y + 1, Math.min(vh, Math.floor(innerBottom)));
      if (right - x >= 8 && bottom - y >= 8) {
        clip = { x, y, width: right - x, height: bottom - y };
      }
    }

    let endMarkerMatched = false;
    const scope = targetEl || scroller || document.body;
    if (endSel) {
      try {
        const hit = (scope || document).querySelector(endSel) || document.querySelector(endSel);
        if (hit) {
          const hr = hit.getBoundingClientRect();
          if (hr.width > 0 && hr.height > 0 && hr.top < vh && hr.bottom > 0) {
            endMarkerMatched = true;
          }
        }
      } catch {}
    }
    if (!endMarkerMatched && endText && scope) {
      const txt = scope.innerText || '';
      if (txt.includes(endText)) endMarkerMatched = true;
    }

    return {
      found: true,
      isWindowScroll,
      scrollTop: Math.round(scrollTop),
      scrollHeight: Math.round(scrollHeight),
      clientHeight: Math.round(clientHeight),
      clip,
      viewport: { width: vw, height: vh, dpr },
      endMarkerMatched,
    };
  })()`;
}

function buildScrollByExpr(input: {
  target?: string;
  scrollContainer?: string;
  nextScrollTop: number;
  waitMs: number;
}): string {
  return `new Promise((resolve) => {
    const targetSel = ${JSON.stringify(input.target || '')};
    const scrollSel = ${JSON.stringify(input.scrollContainer || '')};
    const nextTop = ${Math.max(0, Math.round(input.nextScrollTop))};
    const waitMs = ${Math.max(0, Math.round(input.waitMs))};

    const isScrollableEl = (el) => {
      if (!el || el === document.body || el === document.documentElement) return false;
      const st = window.getComputedStyle(el);
      const oy = st.overflowY || st.overflow || '';
      return (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && el.scrollHeight > el.clientHeight + 4;
    };

    const targetEl = targetSel ? document.querySelector(targetSel) : null;
    let scroller = scrollSel ? document.querySelector(scrollSel) : null;
    if (!scroller && targetEl) {
      if (isScrollableEl(targetEl)) scroller = targetEl;
      else {
        const desc = Array.from(targetEl.querySelectorAll('*')).find((el) => isScrollableEl(el));
        if (desc) scroller = desc;
        else {
          let p = targetEl.parentElement;
          while (p && p !== document.body && p !== document.documentElement) {
            if (isScrollableEl(p)) { scroller = p; break; }
            p = p.parentElement;
          }
        }
      }
    }

    const isWindowScroll = !scroller || scroller === document.body || scroller === document.documentElement;
    const docEl = document.scrollingElement || document.documentElement || document.body;
    const before = isWindowScroll ? (window.scrollY || docEl.scrollTop || 0) : scroller.scrollTop;

    if (isWindowScroll) {
      window.scrollTo({ top: nextTop, left: window.scrollX || 0, behavior: 'instant' });
      if (Math.abs((window.scrollY || docEl.scrollTop || 0) - nextTop) > 2) {
        docEl.scrollTop = nextTop;
      }
    } else {
      scroller.scrollTop = nextTop;
      try {
        scroller.dispatchEvent(new Event('scroll', { bubbles: false }));
      } catch {}
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      const after = isWindowScroll ? (window.scrollY || docEl.scrollTop || 0) : scroller.scrollTop;
      const scrollHeight = isWindowScroll ? (docEl.scrollHeight || window.innerHeight || 800) : scroller.scrollHeight;
      const clientHeight = isWindowScroll ? (window.innerHeight || 800) : scroller.clientHeight;
      resolve({
        scrollTopBefore: Math.round(before),
        scrollTopAfter: Math.round(after),
        actualDelta: Math.round(after - before),
        scrollHeight: Math.round(scrollHeight),
        clientHeight: Math.round(clientHeight),
      });
    };

    const waitAfterPaint = () => {
      if (waitMs > 0) setTimeout(finish, waitMs);
      else finish();
    };
    const rafFallback = setTimeout(waitAfterPaint, 160);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        clearTimeout(rafFallback);
        waitAfterPaint();
      });
    });
  })`;
}

/**
 * Captures a complete vertically-stitched screenshot of a page, inner scrollable container,
 * or Canvas-redrawn viewport with explicit frame/height/timeout caps, actual scroll displacement
 * tracking, and stale-frame detection.
 */
export async function captureLongScreenshotOnTab(
  driver: LongScreenshotDriver,
  rawInput: LongScreenshotInput = {},
): Promise<LongScreenshotResult> {
  const startedAt = Date.now();
  const maxFrames = Math.max(1, Math.min(60, Math.round(rawInput.max_frames ?? DEFAULT_LONG_SCREENSHOT_MAX_FRAMES)));
  const maxHeightCss = Math.max(
    400,
    Math.min(40_000, Math.round(rawInput.max_height ?? DEFAULT_LONG_SCREENSHOT_MAX_HEIGHT_CSS)),
  );
  const waitMs = Math.max(0, Math.min(5_000, Math.round(rawInput.wait_ms ?? DEFAULT_LONG_SCREENSHOT_WAIT_MS)));
  const totalTimeoutMs = Math.max(
    3_000,
    Math.min(180_000, Math.round(rawInput.timeout_ms ?? DEFAULT_LONG_SCREENSHOT_TIMEOUT_MS)),
  );
  const frameTimeoutMs = Math.max(
    2_000,
    Math.min(30_000, Math.round(rawInput.frame_timeout_ms ?? DEFAULT_SINGLE_FRAME_TIMEOUT_MS)),
  );
  const format: 'jpeg' | 'png' = rawInput.format === 'png' ? 'png' : 'jpeg';
  const quality = Math.max(40, Math.min(100, Math.round(rawInput.quality ?? 85)));
  const deadline = startedAt + totalTimeoutMs;

  const decodeFrame = driver.decodeFrame ?? defaultDecodeFrame;
  const encodeBitmap = driver.encodeBitmap ?? defaultEncodeBitmap;

  const inspectExpr = buildInspectGeometryExpr({
    target: rawInput.target,
    scrollContainer: rawInput.scroll_container,
    endMarkerText: rawInput.end_marker_text,
    endMarkerSelector: rawInput.end_marker_selector,
  });

  const initialGeo = await driver.evaluateJson<LongScreenshotPageGeometry>(inspectExpr);
  if (!initialGeo || !initialGeo.found) {
    throw new Error(`LONG_SCREENSHOT_TARGET_NOT_FOUND: ${initialGeo?.error || '无法定位目标截图区域。'}`);
  }

  const clip = initialGeo.clip;
  const stepCss =
    typeof rawInput.step_px === 'number' && Number.isFinite(rawInput.step_px) && rawInput.step_px >= 40
      ? Math.min(clip.height, Math.round(rawInput.step_px))
      : Math.max(120, Math.round(clip.height * 0.8));

  const frames: StitchableFrame[] = [];
  const displacements: LongScreenshotFrameMeta[] = [];

  const ensureWithinDeadline = () => {
    if (Date.now() > deadline) {
      throw new Error(
        `LONG_SCREENSHOT_TIMEOUT: 长截图总耗时超出上限（${totalTimeoutMs}ms，已采集 ${frames.length} 帧）。`,
      );
    }
  };

  // Capture frame 0 at current position (capture full live viewport without CDP `clip`
  // so scrolled surfaces never hit Chromium's document-origin clip bug, then crop in-memory)
  ensureWithinDeadline();
  const f0Start = Date.now();
  const shot0 = await driver.captureFrame({
    format,
    quality,
    timeoutMs: Math.min(frameTimeoutMs, Math.max(1_500, deadline - Date.now())),
  });
  const decoded0 = cropBitmapRect(decodeFrame(shot0.data), clip, initialGeo.viewport);
  if (decoded0.width <= 0 || decoded0.height <= 0) {
    throw new Error('LONG_SCREENSHOT_BLANK_FRAME: 首帧截图返回空白画面。');
  }
  frames.push({ bitmap: decoded0, actualDeltaCss: 0, clipHeightCss: clip.height });
  displacements.push({
    frame_index: 0,
    scroll_top_before: initialGeo.scrollTop,
    scroll_top_after: initialGeo.scrollTop,
    actual_delta_css: 0,
    capture_ms: Date.now() - f0Start,
    frame_changed: true,
    diff_score: 255,
  });

  let currentScrollTop = initialGeo.scrollTop;
  let currentScrollHeight = initialGeo.scrollHeight;
  let currentClientHeight = initialGeo.clientHeight;
  let cumulativeCssHeight = clip.height;
  let reachedEnd = false;
  let stopReason: LongScreenshotResult['stop_reason'] = 'single_frame';
  let truncatedReason: LongScreenshotResult['truncated_reason'];

  const isScrollable = currentScrollHeight > currentClientHeight + 4;
  if (initialGeo.endMarkerMatched) {
    reachedEnd = true;
    stopReason = 'end_marker';
  } else if (!isScrollable && !driver.dispatchWheel) {
    reachedEnd = true;
    stopReason = 'reached_bottom';
  } else if (maxFrames === 1) {
    reachedEnd = !isScrollable || currentScrollTop + currentClientHeight >= currentScrollHeight - 2;
    stopReason = reachedEnd ? 'reached_bottom' : 'max_frames';
    if (!reachedEnd) truncatedReason = 'max_frames';
  } else {
    while (frames.length < maxFrames) {
      ensureWithinDeadline();

      if (cumulativeCssHeight >= maxHeightCss) {
        reachedEnd = false;
        stopReason = 'max_height';
        truncatedReason = 'max_height';
        break;
      }

      const maxPossibleScrollTop = Math.max(0, currentScrollHeight - currentClientHeight);
      if (currentScrollHeight > currentClientHeight + 4 && currentScrollTop >= maxPossibleScrollTop - 2) {
        reachedEnd = true;
        stopReason = 'reached_bottom';
        break;
      }

      const desiredNextTop = currentScrollTop + stepCss;
      const scrollRes = await driver.evaluateJson<{
        scrollTopBefore: number;
        scrollTopAfter: number;
        actualDelta: number;
        scrollHeight: number;
        clientHeight: number;
      }>(
        buildScrollByExpr({
          target: rawInput.target,
          scrollContainer: rawInput.scroll_container,
          nextScrollTop: desiredNextTop,
          waitMs,
        }),
      );

      let actualDelta = scrollRes?.actualDelta ?? 0;
      let nextTop = scrollRes?.scrollTopAfter ?? currentScrollTop;
      currentScrollHeight = scrollRes?.scrollHeight ?? currentScrollHeight;
      currentClientHeight = scrollRes?.clientHeight ?? currentClientHeight;

      // Support virtualized/Canvas-only scrollers that listen to wheel events without native scrollTop growth
      let usedWheelFallback = false;
      if (actualDelta <= 0 && driver.dispatchWheel) {
        const atDomBottom =
          currentScrollHeight > currentClientHeight + 4 &&
          nextTop + currentClientHeight >= currentScrollHeight - 2;
        if (!atDomBottom) {
          usedWheelFallback = true;
          const centerX = clip.x + Math.round(clip.width / 2);
          const centerY = clip.y + Math.round(clip.height / 2);
          await driver.dispatchWheel(centerX, centerY, stepCss);
          if (waitMs > 0) {
            await new Promise((r) => setTimeout(r, waitMs));
          }
          const postWheelGeo = await driver.evaluateJson<LongScreenshotPageGeometry>(inspectExpr);
          if (postWheelGeo?.found) {
            actualDelta = postWheelGeo.scrollTop - currentScrollTop;
            nextTop = postWheelGeo.scrollTop;
            currentScrollHeight = postWheelGeo.scrollHeight;
            currentClientHeight = postWheelGeo.clientHeight;
          }
        }
      }

      if (actualDelta <= 0 && !usedWheelFallback) {
        const atBottom =
          currentScrollHeight <= currentClientHeight + 4 ||
          nextTop + currentClientHeight >= currentScrollHeight - 2;
        reachedEnd = atBottom;
        stopReason = atBottom ? 'reached_bottom' : 'scroll_stalled';
        if (!atBottom) truncatedReason = 'scroll_stalled';
        break;
      }

      ensureWithinDeadline();
      const frameStart = Date.now();
      let shot = await driver.captureFrame({
        format,
        quality,
        timeoutMs: Math.min(frameTimeoutMs, Math.max(1_500, deadline - Date.now())),
      });
      let decoded = cropBitmapRect(decodeFrame(shot.data), clip, initialGeo.viewport);
      const prevDecoded = frames[frames.length - 1]!.bitmap;
      let diffScore = computeBitmapDiffScore(prevDecoded, decoded);
      let frameChanged = diffScore >= 0.4;

      // If DOM scroll moved meaningfully but pixels didn't change yet, wait once and re-capture
      if (!frameChanged && actualDelta >= 20) {
        await new Promise((r) => setTimeout(r, Math.max(180, Math.min(600, waitMs))));
        ensureWithinDeadline();
        shot = await driver.captureFrame({
          format,
          quality,
          timeoutMs: Math.min(frameTimeoutMs, Math.max(1_500, deadline - Date.now())),
        });
        decoded = cropBitmapRect(decodeFrame(shot.data), clip, initialGeo.viewport);
        diffScore = computeBitmapDiffScore(prevDecoded, decoded);
        frameChanged = diffScore >= 0.4;
      }

      if (usedWheelFallback && actualDelta <= 0 && !frameChanged) {
        reachedEnd = true;
        stopReason = 'reached_bottom';
        break;
      }

      if (!frameChanged && actualDelta >= 20) {
        throw new Error(
          `LONG_SCREENSHOT_STALE_FRAME: 页面已滚动 ${actualDelta}px（位置 ${currentScrollTop} -> ${nextTop}），但截图画面未更新，可能渲染已暂停。`,
        );
      }

      let effectiveDeltaCss = actualDelta > 0 ? actualDelta : stepCss;
      if (usedWheelFallback && actualDelta <= 0) {
        const frameRatio = clip.height > 0 ? decoded.height / clip.height : initialGeo.viewport.dpr || 1;
        const estimatedPx = estimateVerticalPixelDisplacement(
          prevDecoded,
          decoded,
          Math.round(Math.min(clip.height * 0.95, stepCss * 1.4) * frameRatio),
        );
        if (estimatedPx && estimatedPx > 0) {
          effectiveDeltaCss = Math.max(4, Math.min(clip.height, Math.round(estimatedPx / frameRatio)));
        }
      }
      frames.push({
        bitmap: decoded,
        actualDeltaCss: effectiveDeltaCss,
        clipHeightCss: clip.height,
      });
      displacements.push({
        frame_index: frames.length - 1,
        scroll_top_before: currentScrollTop,
        scroll_top_after: nextTop,
        actual_delta_css: effectiveDeltaCss,
        capture_ms: Date.now() - frameStart,
        frame_changed: frameChanged,
        diff_score: Number(diffScore.toFixed(2)),
      });

      currentScrollTop = nextTop;
      cumulativeCssHeight += effectiveDeltaCss;

      if (rawInput.end_marker_text || rawInput.end_marker_selector) {
        const postGeo = await driver.evaluateJson<LongScreenshotPageGeometry>(inspectExpr);
        if (postGeo?.found && postGeo.endMarkerMatched) {
          reachedEnd = true;
          stopReason = 'end_marker';
          break;
        }
      }

      if (
        currentScrollHeight > currentClientHeight + 4 &&
        currentScrollTop + currentClientHeight >= currentScrollHeight - 2
      ) {
        reachedEnd = true;
        stopReason = 'reached_bottom';
        break;
      }

      if (frames.length >= maxFrames) {
        reachedEnd = false;
        stopReason = 'max_frames';
        truncatedReason = 'max_frames';
        break;
      }
      if (cumulativeCssHeight >= maxHeightCss) {
        reachedEnd = false;
        stopReason = 'max_height';
        truncatedReason = 'max_height';
        break;
      }
    }
  }

  const pixelRatio = clip.height > 0 ? decoded0.height / clip.height : initialGeo.viewport.dpr || 1;
  const maxOutputPx = Math.min(MAX_SKIA_IMAGE_HEIGHT, Math.round(maxHeightCss * pixelRatio));
  const stitched = stitchVerticalBitmapFrames(frames, maxOutputPx);
  if (stitched.truncatedByMaxHeight) {
    reachedEnd = false;
    stopReason = 'max_height';
    truncatedReason = 'max_height';
  }

  const encodedBuf = encodeBitmap(stitched.bitmap, stitched.width, stitched.height, format, quality);
  mkdirSync(driver.capturesDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const ext = format === 'png' ? 'png' : 'jpg';
  const filename = `long-${stamp}-${randomUUID().slice(0, 6)}.${ext}`;
  const savePath = join(driver.capturesDir, filename);
  writeFileSync(savePath, encodedBuf);

  const meta = driver.getTabMeta();
  const cssHeight = Math.round(stitched.height / Math.max(0.5, pixelRatio));
  const cssWidth = Math.round(stitched.width / Math.max(0.5, pixelRatio));

  return {
    ok: true,
    tab_id: driver.tabId,
    url: meta.url,
    title: meta.title,
    save_path: savePath,
    mime_type: format === 'png' ? 'image/png' : 'image/jpeg',
    width: stitched.width,
    height: stitched.height,
    css_width: cssWidth,
    css_height: cssHeight,
    frames_captured: frames.length,
    reached_end: reachedEnd,
    stop_reason: stopReason,
    ...(truncatedReason ? { truncated_reason: truncatedReason } : {}),
    displacements,
    total_duration_ms: Date.now() - startedAt,
    ...(rawInput.include_base64 === true ? { image_base64: encodedBuf.toString('base64') } : {}),
  };
}

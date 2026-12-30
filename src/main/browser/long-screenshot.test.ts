import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  captureLongScreenshotOnTab,
  computeBitmapDiffScore,
  cropBitmapRect,
  estimateVerticalPixelDisplacement,
  stitchVerticalBitmapFrames,
  type DecodedBitmapFrame,
  type LongScreenshotPageGeometry,
} from './long-screenshot';

function makeSolidFrame(width: number, height: number, r: number, g: number, b: number): DecodedBitmapFrame {
  const bitmap = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const off = i * 4;
    bitmap[off] = b;
    bitmap[off + 1] = g;
    bitmap[off + 2] = r;
    bitmap[off + 3] = 255;
  }
  return { width, height, bitmap };
}

function makeRowStripeFrame(width: number, height: number, startRowValue: number): DecodedBitmapFrame {
  const bitmap = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const val = (startRowValue + y) & 0xff;
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      bitmap[off] = val;
      bitmap[off + 1] = (val + 40) & 0xff;
      bitmap[off + 2] = (val + 80) & 0xff;
      bitmap[off + 3] = 255;
    }
  }
  return { width, height, bitmap };
}

describe('long-screenshot stitching, diff detection, and orchestration', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('computes bitmap diff accurately and stitches overlapped scroll frames without duplicating seams', () => {
    const fA = makeSolidFrame(20, 10, 10, 20, 30);
    const fA2 = makeSolidFrame(20, 10, 10, 20, 30);
    const fB = makeSolidFrame(20, 10, 200, 180, 160);
    expect(computeBitmapDiffScore(fA, fA2)).toBe(0);
    expect(computeBitmapDiffScore(fA, fB)).toBeGreaterThan(100);

    // 10px tall viewport @ 1x DPR; frame 0 covers rows 0..9, frame 1 scrolls 6px so covers rows 6..15.
    // Expected stitched height = 10 + 6 = 16 rows with continuous values 0..15.
    const strip0 = makeRowStripeFrame(4, 10, 0);
    const strip1 = makeRowStripeFrame(4, 10, 6);
    const stitched = stitchVerticalBitmapFrames([
      { bitmap: strip0, actualDeltaCss: 0, clipHeightCss: 10 },
      { bitmap: strip1, actualDeltaCss: 6, clipHeightCss: 10 },
    ]);

    expect(stitched.width).toBe(4);
    expect(stitched.height).toBe(16);
    expect(stitched.truncatedByMaxHeight).toBe(false);
    for (let y = 0; y < 16; y += 1) {
      expect(stitched.bitmap[y * 4 * 4]).toBe(y);
    }

    const clamped = stitchVerticalBitmapFrames(
      [
        { bitmap: strip0, actualDeltaCss: 0, clipHeightCss: 10 },
        { bitmap: strip1, actualDeltaCss: 6, clipHeightCss: 10 },
      ],
      13,
    );
    expect(clamped.height).toBe(13);
    expect(clamped.truncatedByMaxHeight).toBe(true);

    // Retina 2x viewport crop: 200x100 bitmap for 100x50 CSS viewport -> crop { x: 10, y: 5, width: 30, height: 20 } => 60x40 px
    const retinaFrame = makeRowStripeFrame(200, 100, 0);
    const cropped = cropBitmapRect(
      retinaFrame,
      { x: 10, y: 5, width: 30, height: 20 },
      { width: 100, height: 50 },
    );
    expect(cropped.width).toBe(60);
    expect(cropped.height).toBe(40);
    // Pixel displacement estimation on opaque shifted bitmaps (Canvas / virtual scroller)
    const makeRichScene = (shiftY: number): DecodedBitmapFrame => {
      const w = 80;
      const h = 160;
      const bitmap = Buffer.alloc(w * h * 4);
      for (let y = 0; y < h; y += 1) {
        const wy = y + shiftY;
        const band = Math.floor(wy / 18);
        for (let x = 0; x < w; x += 1) {
          const off = (y * w + x) * 4;
          const pattern = ((wy * 7 + x * 13 + band * 53) & 0xff);
          bitmap[off] = pattern;
          bitmap[off + 1] = (pattern ^ (band * 31)) & 0xff;
          bitmap[off + 2] = ((wy * 3 + x * 5) & 0xff);
          bitmap[off + 3] = 255;
        }
      }
      return { width: w, height: h, bitmap };
    };
    expect(estimateVerticalPixelDisplacement(makeRichScene(0), makeRichScene(42), 120)).toBe(42);
  });

  it('captures multi-frame scrollable container to bottom and writes stitched output file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-long-shot-'));
    dirs.push(dir);

    let scrollTop = 0;
    const scrollHeight = 460;
    const clientHeight = 200;
    const framesByScroll = new Map<number, DecodedBitmapFrame>([
      [0, makeRowStripeFrame(40, 240, 0)],
      [160, makeRowStripeFrame(40, 240, 160)],
      [260, makeRowStripeFrame(40, 240, 260)],
    ]);

    const result = await captureLongScreenshotOnTab(
      {
        tabId: 'tab_resume_1',
        getTabMeta: () => ({ url: 'https://hr.example.com/resume/1', title: '候选人简历' }),
        evaluateJson: async <T>(expr: string) => {
          if (expr.includes('endMarkerMatched')) {
            return {
              found: true,
              isWindowScroll: false,
              scrollTop,
              scrollHeight,
              clientHeight,
              clip: { x: 10, y: 20, width: 10, height: 200 },
              viewport: { width: 40, height: 240, dpr: 1 },
              endMarkerMatched: false,
            } satisfies LongScreenshotPageGeometry as T;
          }
          const match = expr.match(/const nextTop = (\d+);/);
          const nextReq = match ? Number(match[1]) : scrollTop + 160;
          const before = scrollTop;
          scrollTop = Math.min(scrollHeight - clientHeight, nextReq);
          return {
            scrollTopBefore: before,
            scrollTopAfter: scrollTop,
            actualDelta: scrollTop - before,
            scrollHeight,
            clientHeight,
          } as T;
        },
        captureFrame: async () => ({
          data: String(scrollTop),
          mimeType: 'image/jpeg',
        }),
        decodeFrame: (token) => framesByScroll.get(Number(token)) ?? makeRowStripeFrame(10, 200, Number(token)),
        encodeBitmap: (buf, w, h) => Buffer.from(`ENCODED:${w}x${h}:${buf.length}`),
        capturesDir: dir,
      },
      {
        target: '.resume-detail',
        scroll_container: '.resume-scroll',
        max_frames: 10,
        wait_ms: 0,
      },
    );

    expect(result.ok).toBe(true);
    expect(result.tab_id).toBe('tab_resume_1');
    expect(result.frames_captured).toBe(3);
    expect(result.reached_end).toBe(true);
    expect(result.stop_reason).toBe('reached_bottom');
    expect(result.height).toBe(460);
    expect(result.displacements.map((d) => d.scroll_top_after)).toEqual([0, 160, 260]);
    expect(existsSync(result.save_path)).toBe(true);
    expect(readFileSync(result.save_path, 'utf8')).toContain('ENCODED:10x460:');
  });

  it('rejects with LONG_SCREENSHOT_STALE_FRAME instead of silently stitching frozen frames', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-long-stale-'));
    dirs.push(dir);
    let scrollTop = 0;
    const frozen = makeSolidFrame(10, 200, 128, 128, 128);

    await expect(
      captureLongScreenshotOnTab(
        {
          tabId: 'tab_stale',
          getTabMeta: () => ({ url: 'https://hr.example.com/resume/2', title: '冻结页面' }),
          evaluateJson: async <T>(expr: string) => {
            if (expr.includes('endMarkerMatched')) {
              return {
                found: true,
                isWindowScroll: true,
                scrollTop,
                scrollHeight: 1000,
                clientHeight: 200,
                clip: { x: 0, y: 0, width: 10, height: 200 },
                viewport: { width: 10, height: 200, dpr: 1 },
                endMarkerMatched: false,
              } as T;
            }
            const before = scrollTop;
            scrollTop += 160;
            return {
              scrollTopBefore: before,
              scrollTopAfter: scrollTop,
              actualDelta: 160,
              scrollHeight: 1000,
              clientHeight: 200,
            } as T;
          },
          captureFrame: vi.fn(async () => ({ data: 'frozen', mimeType: 'image/jpeg' as const })),
          decodeFrame: () => frozen,
          encodeBitmap: (buf) => buf,
          capturesDir: dir,
        },
        { max_frames: 5, wait_ms: 0 },
      ),
    ).rejects.toThrow(/LONG_SCREENSHOT_STALE_FRAME/);
  });

  it('propagates explicit frame timeout errors instead of treating timeouts as reached_bottom', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-long-timeout-'));
    dirs.push(dir);

    await expect(
      captureLongScreenshotOnTab(
        {
          tabId: 'tab_timeout',
          getTabMeta: () => ({ url: 'https://hr.example.com/resume/3', title: '超时页面' }),
          evaluateJson: async <T>() =>
            ({
              found: true,
              isWindowScroll: true,
              scrollTop: 0,
              scrollHeight: 1200,
              clientHeight: 200,
              clip: { x: 0, y: 0, width: 10, height: 200 },
              viewport: { width: 10, height: 200, dpr: 1 },
              endMarkerMatched: false,
            }) as T,
          captureFrame: async () => {
            throw new Error('SCREENSHOT_TIMEOUT: 网页截图超时（10000ms）');
          },
          decodeFrame: () => makeSolidFrame(10, 200, 0, 0, 0),
          encodeBitmap: (buf) => buf,
          capturesDir: dir,
        },
        { max_frames: 5, wait_ms: 0 },
      ),
    ).rejects.toThrow(/SCREENSHOT_TIMEOUT/);
  });
});

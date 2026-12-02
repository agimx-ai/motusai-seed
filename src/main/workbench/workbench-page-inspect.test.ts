import { describe, expect, it } from 'vitest';
import {
  buildWorkbenchPageInspectSummary,
  computeSandboxCaptureRect,
  type WorkbenchPageInspectSnapshot,
} from './workbench-page-inspect.js';

function makeSnapshot(overrides?: Partial<WorkbenchPageInspectSnapshot>): WorkbenchPageInspectSnapshot {
  return {
    appId: 'app-demo',
    bundleSource: 'published',
    bundleHash: 'hash-1',
    theme: 'light',
    locale: 'zh-CN',
    viewport: {
      width: 900,
      height: 700,
      scrollX: 0,
      scrollY: 0,
      scrollWidth: 900,
      scrollHeight: 1200,
    },
    health: {
      hasErrorBoundary: false,
      isBlank: false,
      hasHorizontalOverflow: false,
      overflowPx: 0,
      zeroSizedVisuals: [],
      consoleErrorCount: 1,
      consoleWarnCount: 2,
      uncaughtErrorCount: 0,
    },
    headings: [{ level: 'h1', text: '全渠道库存总览', inViewport: true }],
    activeTabs: ['现货看板'],
    openDialogs: [],
    sections: [
      {
        key: 'overview',
        title: '核心指标',
        inViewport: true,
        rect: { x: 16, y: 16, width: 860, height: 120 },
        textSnippet: '总现货 1,240 件',
        isPlaceholderStub: false,
      },
    ],
    tables: [],
    charts: [{ tag: 'canvas', width: 420, height: 240, inViewport: true, label: '渠道分布' }],
    emptyStates: [],
    visibleTextExcerpt: '全渠道库存总览 总现货 1,240 件',
    consoleErrors: [
      { source: 'console', message: 'Failed to load chart tick', at: '2026-12-02T08:00:00Z' },
    ],
    consoleWarnings: [
      { source: 'console', message: 'Deprecated prop used', at: '2026-12-02T08:00:00Z' },
    ],
    ...overrides,
  };
}

describe('workbench-page-inspect helpers', () => {
  it('computes scaled and clipped sandbox capture rects and rejects hidden or tiny regions', () => {
    expect(computeSandboxCaptureRect({ x: 240, y: 52, width: 820, height: 640 }, [1280, 800], 1)).toEqual({
      x: 240,
      y: 52,
      width: 820,
      height: 640,
    });

    // Respects zoomFactor and clips overflowing/negative edges cleanly
    expect(computeSandboxCaptureRect({ x: -10, y: 40, width: 900, height: 700 }, [1200, 900], 1.25)).toEqual({
      x: 0,
      y: 50,
      width: 1113,
      height: 850,
    });

    expect(computeSandboxCaptureRect({ x: 100.2, y: 100.4, width: 200.3, height: 100.1 }, [1000, 1000], 1.5)).toEqual({
      x: 150,
      y: 150,
      width: 301,
      height: 151,
    });

    // Returns null for hidden, too-small, or missing rects
    expect(computeSandboxCaptureRect({ x: 0, y: 0, width: 12, height: 200 }, [1280, 800], 1)).toBeNull();
    expect(computeSandboxCaptureRect({ x: 1270, y: 0, width: 100, height: 200 }, [1280, 800], 1)).toBeNull();
    expect(computeSandboxCaptureRect(null, [1280, 800], 1)).toBeNull();
    expect(computeSandboxCaptureRect({ x: 10, y: 10, width: 400, height: 400 }, [0, 0], 1)).toBeNull();
  });

  it('merges RPC errors, truncates oversized liveContext, and forwards visual metadata', () => {
    const rpcErrors = Array.from({ length: 12 }, (_, idx) => ({
      type: 'dataset.query',
      target: `ds_${idx}`,
      message: `Query failed #${idx}`,
      at: `2026-12-02T08:00:0${idx}Z`,
    }));

    const summary = buildWorkbenchPageInspectSummary(
      {
        snapshot: makeSnapshot(),
        occludedByFloatingAssistant: true,
        rpcErrors,
      },
      {
        liveContext: {
          activeChannel: 'Tmall',
          longPayload: 'x'.repeat(2000),
        },
        visual: {
          captured: true,
          width: 820,
          height: 640,
        },
      },
    );

    expect(summary.available).toBe(true);
    expect(summary.rpcErrors).toHaveLength(10);
    expect(summary.rpcErrors[0]?.target).toBe('ds_2');
    expect(summary.health.rpcErrorCount).toBe(10);
    expect(summary.health.consoleErrorCount).toBe(1);
    expect(summary.liveContext).toBeDefined();
    expect(summary.liveContext!.length).toBeLessThanOrEqual(1501);
    expect(summary.liveContext!.endsWith('…')).toBe(true);
    expect(summary.visual).toEqual({
      captured: true,
      width: 820,
      height: 640,
      occludedByFloatingAssistant: true,
    });
  });
});

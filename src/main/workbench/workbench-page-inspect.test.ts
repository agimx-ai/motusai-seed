import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: class {},
}));

import {
  buildWorkbenchMirrorHtml,
  buildWorkbenchPageInspectSummary,
  captureWorkbenchMirrorWithElectron,
  computeSandboxCaptureRect,
  type WorkbenchPageInspectSnapshot,
  type WorkbenchPageVisualMirror,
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
          occludedByFloatingAssistant: false,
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
      occludedByFloatingAssistant: false,
    });
  });

  it('builds strict script-free static HTML mirror preserving dark theme, CSS tokens, and styles', () => {
    const mirror: WorkbenchPageVisualMirror = {
      lang: 'zh-CN',
      htmlClass: 'dark',
      htmlStyle: '--background: #09090b; --foreground: #fafafa;',
      bgColor: 'rgb(9, 9, 11)',
      width: 1120,
      height: 820,
      scrollX: 0,
      scrollY: 220,
      scrolledToTarget: true,
      headStyles: ['.chart-box { height: 240px; }'],
      rootHtml: '<div id="root"><h1>看板</h1><script>alert(1)</script></div>',
      portalHtmls: ['<div role="dialog">弹窗</div><script>evil()</script>'],
    };

    const html = buildWorkbenchMirrorHtml(mirror, 'body { font-family: sans-serif; }');
    expect(html).toContain("script-src 'none'");
    expect(html).toContain('<html lang="zh-CN" class="dark" style="--background: #09090b; --foreground: #fafafa;">');
    expect(html).toContain('body { font-family: sans-serif; }');
    expect(html).toContain('#root { padding-bottom: 84px; }');
    expect(html).toContain('#root { transform: translate3d(-0px, -220px, 0); }');
    expect(html).toContain('.chart-box { height: 240px; }');
    expect(html).toContain('<h1>看板</h1>');
    expect(html).toContain('<div role="dialog">弹窗</div>');
    expect(html).not.toContain('alert(1)');
    expect(html).not.toContain('evil()');

    const topHtml = buildWorkbenchMirrorHtml({ ...mirror, scrollX: 0, scrollY: 0 }, '');
    expect(topHtml).toContain('#root { padding-bottom: 84px; }');
    expect(topHtml).not.toContain('translate3d');
  });

  it('captures resized JPEG from offscreen BrowserWindow without relying on requestAnimationFrame or window.scrollTo', async () => {
    const mirror: WorkbenchPageVisualMirror = {
      lang: 'zh-CN',
      htmlClass: 'dark',
      htmlStyle: '--background: #09090b;',
      bgColor: '#09090b',
      width: 1500,
      height: 900,
      scrollX: 0,
      scrollY: 180,
      headStyles: [],
      rootHtml: '<div id="root">content</div>',
      portalHtmls: [],
    };

    const resizeMock = vi.fn(() => ({
      isEmpty: () => false,
      getSize: () => ({ width: 1280, height: 768 }),
      resize: resizeMock,
      toJPEG: () => Buffer.from('mock-jpeg-bytes'),
    }));
    const executeJavaScript = vi.fn().mockResolvedValue(true);
    const loadFile = vi.fn().mockResolvedValue(undefined);
    const destroy = vi.fn();
    let destroyed = false;

    const result = await captureWorkbenchMirrorWithElectron(mirror, {
      baseCss: 'body {}',
      createWindow: () => ({
        loadFile,
        isDestroyed: () => destroyed,
        destroy: () => {
          destroyed = true;
          destroy();
        },
        webContents: {
          executeJavaScript,
          capturePage: async () => ({
            isEmpty: () => false,
            getSize: () => ({ width: 1500, height: 900 }),
            resize: resizeMock,
            toJPEG: () => Buffer.from('mock-jpeg-bytes'),
          }),
          once: vi.fn(),
          removeListener: vi.fn(),
        },
      }),
    });

    expect(loadFile).toHaveBeenCalledTimes(1);
    expect(executeJavaScript).toHaveBeenCalledTimes(1);
    const scriptRun = String(executeJavaScript.mock.calls[0]?.[0]);
    expect(scriptRun).toContain('data-wb-st');
    expect(scriptRun).not.toContain('window.scrollTo');
    expect(scriptRun).not.toContain('requestAnimationFrame');
    expect(resizeMock).toHaveBeenCalledWith({ width: 1280, quality: 'good' });
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      data: Buffer.from('mock-jpeg-bytes').toString('base64'),
      mimeType: 'image/jpeg',
      width: 1280,
      height: 768,
    });
  });
});

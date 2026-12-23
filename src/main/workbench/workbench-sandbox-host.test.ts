import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => '',
  },
}));

import { WORKBENCH_SANDBOX_INDEX_HTML } from '../../shared/workbench-sandbox-document.js';
import {
  WORKBENCH_SANDBOX_CSP,
  WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH,
  WORKBENCH_SANDBOX_IMPORTMAP_JSON,
} from './workbench-sandbox-csp.js';
import {
  diffSectionFingerprints,
  getWorkbenchSandboxBootstrapJs,
  getWorkbenchSandboxIndexHtml,
  normalizeSectionSignatureText,
} from './workbench-sandbox-host.js';

describe('workbench-sandbox-host incremental mount diff', () => {
  it('normalizes whitespace and masks volatile numbers, dates, and currency amounts', () => {
    const a = normalizeSectionSignatureText('  本期概览   417 项 · ¥312,800 · 2026/11/28 15:30:00 · 77.4%  ');
    const b = normalizeSectionSignatureText('本期概览 0 项 · ¥0 · 2026/01/01 00:00:00 · 0.0%');
    expect(a).toBe(b);
    expect(a).toBe('本期概览 # 项 · ¥# · # # · #');
  });

  it('redraws only newly completed sections across multi-stage HMR without re-drawing earlier sections', () => {
    const stage1 = [
      { key: 'overview', signature: 'real::核心概览::本期概览|总申报量::b0:i0:t0:s2::SECTION:2,DIV:4::# 项' },
      { key: 'filters', signature: 'stub:正在构建「筛选工具栏」…' },
      { key: 'details', signature: 'stub:正在构建「需求填报明细」…' },
    ];
    const map1 = new Map<string, string>();
    expect(diffSectionFingerprints(map1, stage1)).toEqual(['overview', 'filters', 'details']);
    for (const entry of stage1) map1.set(entry.key, entry.signature);

    // Stage 2: overview async data loaded in DOM before unmount, then Stage 2 mounts with real filters
    // Synchronous mount signature of overview remains identical, so only filters should be drawn.
    const stage2 = [
      { key: 'overview', signature: 'real::核心概览::本期概览|总申报量::b0:i0:t0:s2::SECTION:2,DIV:4::# 项' },
      { key: 'filters', signature: 'real::筛选条件::筛选条件::b2:i5:t0:s1::DIV:2,FORM:7::需求月份 渠道 查询 重置' },
      { key: 'details', signature: 'stub:正在构建「需求填报明细」…' },
    ];
    expect(diffSectionFingerprints(map1, stage2)).toEqual(['filters']);
    const map2 = new Map(stage2.map((entry) => [entry.key, entry.signature]));

    // Stage 3: details transitions from stub to full table; overview & filters stay untouched.
    const stage3 = [
      stage2[0]!,
      stage2[1]!,
      { key: 'details', signature: 'real::需求填报明细::需求填报明细::b6:i2:t1:s4::DIV:3,TABLE:2::渠道 TC 申报量 单价' },
    ];
    expect(diffSectionFingerprints(map2, stage3)).toEqual(['details']);
    const map3 = new Map(stage3.map((entry) => [entry.key, entry.signature]));

    // Stage 4: closed dialog/popover edit leaves top-level section mount signatures identical.
    expect(diffSectionFingerprints(map3, stage3)).toEqual([]);

    // Stage 5: explicit edit to overview heading/controls triggers redraw ONLY on overview.
    const stage5 = [
      { key: 'overview', signature: 'real::核心概览::本期概览|总申报量|异常预警::b1:i0:t0:s3::SECTION:2,DIV:5::# 项' },
      stage3[1]!,
      stage3[2]!,
    ];
    expect(diffSectionFingerprints(map3, stage5)).toEqual(['overview']);
  });

  it('includes bundleHash dedupe and staging-to-published seamless promotion in sandbox bootstrap and external-friendly CSP in HTML', () => {
    const html = getWorkbenchSandboxIndexHtml();
    const bootstrapJs = getWorkbenchSandboxBootstrapJs();
    const expectedImportMapHash = `sha256-${createHash('sha256')
      .update(WORKBENCH_SANDBOX_IMPORTMAP_JSON)
      .digest('base64')}`;
    expect(WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH).toBe(expectedImportMapHash);
    expect(html).toBe(WORKBENCH_SANDBOX_INDEX_HTML);
    expect(html).toContain('<meta http-equiv="Content-Security-Policy"');
    expect(html).toContain('<meta name="referrer" content="no-referrer" />');
    expect(html).toContain('<script type="module" src="seed-workbench://sandbox/bootstrap.js"></script>');
    expect(html).not.toContain("let activeBundleHash = '';");

    expect(WORKBENCH_SANDBOX_CSP).toContain("script-src 'self' seed-workbench://sandbox");
    expect(WORKBENCH_SANDBOX_CSP).toContain('https: http: blob:');
    expect(WORKBENCH_SANDBOX_CSP).toContain("style-src 'self' seed-workbench://sandbox 'unsafe-inline' https: http: blob: data:");
    expect(WORKBENCH_SANDBOX_CSP).toContain("img-src 'self' seed-workbench://sandbox data: blob: https: http:");
    expect(WORKBENCH_SANDBOX_CSP).toContain("media-src 'self' seed-workbench://sandbox data: blob: https: http:");
    expect(WORKBENCH_SANDBOX_CSP).toContain("font-src 'self' seed-workbench://sandbox data: blob: https: http:");
    expect(WORKBENCH_SANDBOX_CSP).toContain("connect-src 'self' seed-workbench://sandbox https: http: ws: wss: data: blob:");
    expect(WORKBENCH_SANDBOX_CSP).toContain("frame-src 'self' seed-workbench://sandbox https: http: data: blob:");
    expect(WORKBENCH_SANDBOX_CSP).toContain("worker-src 'self' seed-workbench://sandbox blob:");
    expect(WORKBENCH_SANDBOX_CSP).toContain("object-src 'none'");
    expect(WORKBENCH_SANDBOX_CSP).toContain("base-uri 'none'");
    expect(WORKBENCH_SANDBOX_CSP).toContain("form-action 'none'");

    expect(bootstrapJs).toContain("let activeBundleHash = '';");
    expect(bootstrapJs).toContain("if (activeBundleSource === 'staging' && normalizedSource === 'published')");
    expect(bootstrapJs).toContain('function computeSectionMountSignature(el)');
    expect(bootstrapJs).toContain('function detectChangedSectionEntries(prevMap, nextEntries)');
    expect(bootstrapJs).not.toContain('function snapshotSections()');
  });

  it('includes page inspection snapshot collector, read-only visual mirror serializer, runtime error telemetry, and valid JS syntax', () => {
    const bootstrapJs = getWorkbenchSandboxBootstrapJs();
    expect(bootstrapJs).toContain('seed-workbench:page-inspect-request');
    expect(bootstrapJs).toContain('seed-workbench:page-inspect-result');
    expect(bootstrapJs).toContain('seed-workbench:local-prefs-update');
    expect(bootstrapJs).toContain('bridgedLocalStorage');
    expect(bootstrapJs).not.toContain('seed-workbench:viewport-sync');
    expect(bootstrapJs).not.toContain('seed-workbench:viewport-desync');
    expect(bootstrapJs).toContain('function serializeSandboxVisualMirror(');
    expect(bootstrapJs).not.toContain('captureStaticWebSnapshot');
    expect(bootstrapJs).not.toContain('seed-workbench:static-snapshot-request');
    expect(bootstrapJs).not.toContain('function restoreInspectScroll(');
    expect(bootstrapJs).not.toContain('seed-workbench:page-inspect-complete');
    expect(bootstrapJs).toContain('unhandledrejection');
    expect(bootstrapJs).toContain('data-wb-error-boundary');
    expect(bootstrapJs).toContain('ResizeObserver loop');

    const bodyWithoutImports = bootstrapJs
      .split('\n')
      .filter((line) => !/^\s*import\s+/.test(line))
      .join('\n');
    expect(() => new Function(bodyWithoutImports)).not.toThrow();
  });
});

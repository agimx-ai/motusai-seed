import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectSeedAppArchive, packWorkbenchApp } from './seedapp.mjs';
import { verifyWorkbenchApp } from './verify.mjs';

const VALID_META = JSON.stringify(
  {
    id: 'erp-sync-board',
    name: 'ERP 订单同步台',
    description: '带随包跑腿剧本的测试工作台',
    icon: 'layout-grid',
    template: 'blank',
    workbenchApiVersion: 1,
    minSeedVersion: '0.4.0',
  },
  null,
  2,
);

const VALID_APP_TSX = `import { WorkbenchPage } from '@workbench/ui';
export default function App() {
  return <WorkbenchPage><div>Hello ERP Sync</div></WorkbenchPage>;
}
`;

const VALID_PLAYBOOK_YAML = `version: 1
name: ERP 待发货订单采集
description: 按月份抓取 ERP 订单表
site_origin: https://erp.company.com
start_url: https://erp.company.com/orders
risk_level: read
steps:
  - id: s1
    action: navigate
    url: https://erp.company.com/orders
    intent: 打开订单页
  - id: s2
    action: extract
    locator:
      fallback_css: "#ordersTable"
    extract_key: orders
    extract_mode: table
    intent: 提取订单明细表
`;

describe('Workbench bundled playbooks (playbooks/<slug>.yaml)', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it('packs playbooks/*.yaml into .seedapp archives and surfaces bundledPlaybooks on Zero-Trust import inspection', async () => {
    const root = mkdtempSync(join(tmpdir(), 'seedapp-pb-'));
    dirs.push(root);
    const srcDir = join(root, 'src-app');
    const extractDir = join(root, 'extract');
    const wbRoot = join(root, 'wb-root');
    mkdirSync(join(srcDir, 'playbooks'), { recursive: true });
    mkdirSync(wbRoot, { recursive: true });

    writeFileSync(join(srcDir, 'meta.json'), VALID_META, 'utf8');
    writeFileSync(join(srcDir, 'App.tsx'), VALID_APP_TSX, 'utf8');
    writeFileSync(join(srcDir, 'playbooks', 'sync-erp.yaml'), VALID_PLAYBOOK_YAML, 'utf8');
    writeFileSync(
      join(srcDir, 'playbooks', 'sync-erp.snapshots.json'),
      JSON.stringify({
        version: 1,
        playbook_id: 'sync-erp',
        updated_at: '2026-12-25T06:00:00Z',
        snapshots: {
          s1: {
            step_id: 's1',
            data_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
            captured_at: '2026-12-25T06:00:00Z',
          },
          s2: {
            step_id: 's2',
            data_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==',
            rect: { x: 20, y: 120, width: 600, height: 220 },
            viewport: { width: 1000, height: 700 },
            captured_at: '2026-12-25T06:00:01Z',
          },
        },
      }),
      'utf8',
    );

    const archivePath = join(root, 'erp-sync-board.seedapp');
    const packed = await packWorkbenchApp({
      sourceDir: srcDir,
      outputFile: archivePath,
    });
    expect(packed.files).toContain('playbooks/sync-erp.yaml');
    expect(packed.files).toContain('playbooks/sync-erp.snapshots.json');

    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir,
      workbenchRoot: wbRoot,
    });
    expect(inspected.ok).toBe(true);
    expect(inspected.files).toContain('playbooks/sync-erp.yaml');
    expect(inspected.files).toContain('playbooks/sync-erp.snapshots.json');
    expect(inspected.bundledPlaybooks).toEqual([
      {
        slug: 'sync-erp',
        name: 'ERP 待发货订单采集',
        siteOrigin: 'https://erp.company.com',
        riskLevel: 'read',
        stepCount: 2,
        snapshotCount: 2,
      },
    ]);
  });

  it('rejects malicious or non-raster playbook snapshots sidecar files during verification', async () => {
    const root = mkdtempSync(join(tmpdir(), 'seedapp-pb-badsnap-'));
    dirs.push(root);
    const srcDir = join(root, 'src-app');
    const wbRoot = join(root, 'wb-root');
    mkdirSync(join(srcDir, 'playbooks'), { recursive: true });
    mkdirSync(wbRoot, { recursive: true });

    writeFileSync(join(srcDir, 'meta.json'), VALID_META, 'utf8');
    writeFileSync(join(srcDir, 'App.tsx'), VALID_APP_TSX, 'utf8');
    writeFileSync(join(srcDir, 'playbooks', 'sync-erp.yaml'), VALID_PLAYBOOK_YAML, 'utf8');
    writeFileSync(
      join(srcDir, 'playbooks', 'sync-erp.snapshots.json'),
      JSON.stringify({
        version: 1,
        playbook_id: 'sync-erp',
        updated_at: '2026-12-25T06:00:00Z',
        snapshots: {
          s1: {
            step_id: 's1',
            data_url: 'data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Pjwvc2NyaXB0Pjwvc3ZnPg==',
            captured_at: '2026-12-25T06:00:00Z',
          },
        },
      }),
      'utf8',
    );

    const verified = await verifyWorkbenchApp({
      workbenchRoot: wbRoot,
      appId: 'erp-sync-board',
      sourceDir: srcDir,
      runTypecheck: false,
    });
    expect(verified.result.ok).toBe(false);
    expect(verified.result.issues.map((i) => i.message).join('\n')).toContain('raster image');
  });

  it('rejects unsafe playbook YAML (javascript: URL or plaintext password) and forbids frontend imports from playbooks/', async () => {
    const root = mkdtempSync(join(tmpdir(), 'seedapp-pb-bad-'));
    dirs.push(root);
    const srcDir = join(root, 'src-app');
    const wbRoot = join(root, 'wb-root');
    mkdirSync(join(srcDir, 'playbooks'), { recursive: true });
    mkdirSync(wbRoot, { recursive: true });

    writeFileSync(join(srcDir, 'meta.json'), VALID_META, 'utf8');
    writeFileSync(
      join(srcDir, 'App.tsx'),
      `import pb from './playbooks/bad.yaml';\nexport default function App() { return <div>{String(pb)}</div>; }\n`,
      'utf8',
    );
    writeFileSync(
      join(srcDir, 'playbooks', 'bad.yaml'),
      `version: 1\nname: bad\nstart_url: javascript:alert(1)\npassword: supersecret\nsteps:\n  - id: s1\n    action: navigate\n    url: javascript:alert(1)\n`,
      'utf8',
    );

    const verified = await verifyWorkbenchApp({
      workbenchRoot: wbRoot,
      appId: 'erp-sync-board',
      sourceDir: srcDir,
      runTypecheck: false,
    });
    expect(verified.result.ok).toBe(false);
    const messages = verified.result.issues.map((i) => i.message).join('\n');
    expect(messages).toContain('forbidden URI scheme');
    expect(messages).toContain('plaintext passwords');
  });
});

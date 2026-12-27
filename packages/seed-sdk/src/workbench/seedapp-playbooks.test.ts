import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { bootstrapWorkbench } from './bootstrap.mjs';
import { inspectSeedAppArchive, packWorkbenchApp } from './seedapp.mjs';
import { verifyWorkbenchApp } from './verify.mjs';

const VALID_META = JSON.stringify(
  {
    id: 'erp-sync-board',
    name: 'ERP 订单同步台',
    description: '带随包代劳剧本的测试工作台',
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
    action: wait_for
    wait_for_selector: "#ordersTable tbody tr"
    timeout_ms: 10000
    intent: 等待异步订单表渲染
  - id: s3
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
        stepCount: 3,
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

  it('enforces strong browser capability types in verifyWorkbenchApp typecheck (accepts valid args/outputs, rejects extra fields and res.rows)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'seedapp-pb-ts-'));
    dirs.push(root);
    const wbRoot = join(root, 'wb-root');
    const goodDir = join(root, 'good-app');
    const badDir = join(root, 'bad-app');
    mkdirSync(join(goodDir, 'playbooks'), { recursive: true });
    mkdirSync(badDir, { recursive: true });

    await bootstrapWorkbench({ rootDir: wbRoot });

    const metaWithBrowser = JSON.stringify(
      {
        ...JSON.parse(VALID_META),
        capabilities: ['browser'],
      },
      null,
      2,
    );
    writeFileSync(join(goodDir, 'meta.json'), metaWithBrowser, 'utf8');
    writeFileSync(join(goodDir, 'playbooks', 'sync-erp.yaml'), VALID_PLAYBOOK_YAML, 'utf8');
    writeFileSync(
      join(goodDir, 'App.tsx'),
      `import { useSeedCapability, type SeedBrowserTableOutput } from '@workbench/sdk';
import { WorkbenchPage } from '@workbench/ui';
export default function App() {
  const { invoke } = useSeedCapability();
  async function sync() {
    const res = await invoke('browser', 'run_playbook', {
      playbook_id: 'workbench:sync-erp',
      params: { month: '2026-12' },
    });
    if (!res.ok) throw new Error(res.error || 'failed');
    const table = res.outputs.orders as SeedBrowserTableOutput | undefined;
    return table?.rows.length ?? 0;
  }
  return <WorkbenchPage><button onClick={() => void sync()}>Sync</button></WorkbenchPage>;
}
`,
      'utf8',
    );

    const goodResult = await verifyWorkbenchApp({
      workbenchRoot: wbRoot,
      appId: 'erp-sync-board',
      sourceDir: goodDir,
      runTypecheck: true,
    });
    expect(goodResult.result.issues).toEqual([]);
    expect(goodResult.result.ok).toBe(true);

    writeFileSync(join(badDir, 'meta.json'), metaWithBrowser, 'utf8');
    writeFileSync(
      join(badDir, 'App.tsx'),
      `import { useSeedCapability } from '@workbench/sdk';
import { WorkbenchPage } from '@workbench/ui';
export default function App() {
  const { invoke } = useSeedCapability();
  async function sync() {
    const res = await invoke('browser', 'run_playbook', {
      playbook_id: 'workbench:sync-erp',
      trigger_source: 'manual',
    });
    return res.rows;
  }
  return <WorkbenchPage><button onClick={() => void sync()}>Sync</button></WorkbenchPage>;
}
`,
      'utf8',
    );

    const badResult = await verifyWorkbenchApp({
      workbenchRoot: wbRoot,
      appId: 'erp-sync-board',
      sourceDir: badDir,
      runTypecheck: true,
    });
    expect(badResult.result.ok).toBe(false);
    const tsMessages = badResult.result.issues.map((i) => i.message).join('\n');
    expect(tsMessages).toContain('TS2769');
    expect(tsMessages).toContain('TS2339');
  });

  it('typechecks useBrowserPlaybook cleanly and enforces M-3 static authoring guardrails', async () => {
    const root = mkdtempSync(join(tmpdir(), 'seedapp-m3-'));
    dirs.push(root);
    const wbRoot = join(root, 'wb-root');
    const badDir = join(root, 'bad-guardrails');
    const goodDir = join(root, 'good-guardrails');
    mkdirSync(badDir, { recursive: true });
    mkdirSync(goodDir, { recursive: true });

    await bootstrapWorkbench({ rootDir: wbRoot });

    const metaWithBrowser = JSON.stringify(
      {
        ...JSON.parse(VALID_META),
        capabilities: ['browser'],
      },
      null,
      2,
    );

    // 1. Bad app triggers all 4 M-3 guardrails
    writeFileSync(join(badDir, 'meta.json'), metaWithBrowser, 'utf8');
    writeFileSync(
      join(badDir, 'App.tsx'),
      `import { useState } from 'react';
import { useItems, useWorkbenchAction } from '@workbench/sdk';
import { WorkbenchPage } from '@workbench/ui';

export default function App() {
  const [tab, setTab] = useState('overview');
  const { rows, total } = useItems('wb_7af8dea8.shipments', { page: 1, page_size: 20 });

  useWorkbenchAction({
    name: 'sync_shipments',
    description: '同步最新发货数据',
    parameters: ['month'] as unknown as Record<string, unknown>,
    handler: () => {
      setTab('kit');
      return { ok: true };
    },
  });

  return (
    <WorkbenchPage>
      <div>Total: {total ?? '—'} ({tab})</div>
      <select><option value="all">全部</option></select>
      <table><tbody>{rows.map((_, i) => <tr key={i}><td>row</td></tr>)}</tbody></table>
    </WorkbenchPage>
  );
}
`,
      'utf8',
    );

    const badVerify = await verifyWorkbenchApp({
      workbenchRoot: wbRoot,
      appId: 'erp-sync-board',
      sourceDir: badDir,
      runTypecheck: false,
      enforceAuthoringGuardrails: true,
      ownWorkbenchPrefix: 'wb_own12345.',
    });
    expect(badVerify.result.ok).toBe(false);
    const msgs = badVerify.result.issues.map((i) => i.message).join('\n');
    expect(msgs).toContain('Raw HTML <select>');
    expect(msgs).toContain('Raw HTML <table>');
    expect(msgs).toContain('Hardcoded foreign workbench collection "wb_7af8dea8.shipments"');
    expect(msgs).toContain('include_total: true');
    expect(msgs).toContain('not an array');
    expect(msgs).toContain('only switches UI tabs');

    // 2. Clean app using useBrowserPlaybook + @workbench/ui + include_total: true + allowed foreign table passes full typecheck
    writeFileSync(join(goodDir, 'meta.json'), metaWithBrowser, 'utf8');
    writeFileSync(
      join(goodDir, 'App.tsx'),
      `import { useBrowserPlaybook, useItems, useWorkbenchAction } from '@workbench/sdk';
import { DataTable, WorkbenchPage } from '@workbench/ui';

export default function App() {
  const { rows, total } = useItems<Record<string, unknown>>('wb_7af8dea8.shipments', {
    page: 1,
    page_size: 20,
    include_total: true,
  });
  const syncer = useBrowserPlaybook('workbench:sync-erp', {
    columnMap: { 发货单号: 'shipment_no' },
    syncToCollection: 'shipments',
    upsertOn: ['shipment_no'],
  });

  useWorkbenchAction({
    name: 'sync_shipments',
    description: '运行代劳剧本同步发货数据',
    parameters: { type: 'object', properties: { month: { type: 'string' } } },
    handler: async (args) => {
      const res = await syncer.run(args);
      return { ok: true, summary: \`已同步 \${res.rowCount} 条\` };
    },
  });

  return (
    <WorkbenchPage>
      <div>Total: {total ?? 0}</div>
      <DataTable data={rows} columns={[{ accessorKey: 'shipment_no', header: '发货单号' }]} />
    </WorkbenchPage>
  );
}
`,
      'utf8',
    );

    const goodVerify = await verifyWorkbenchApp({
      workbenchRoot: wbRoot,
      appId: 'erp-sync-board',
      sourceDir: goodDir,
      runTypecheck: true,
      enforceAuthoringGuardrails: true,
      ownWorkbenchPrefix: 'wb_own12345.',
      allowedForeignCollections: ['wb_7af8dea8.shipments'],
    });
    expect(goodVerify.result.issues).toEqual([]);
    expect(goodVerify.result.ok).toBe(true);
  });
});

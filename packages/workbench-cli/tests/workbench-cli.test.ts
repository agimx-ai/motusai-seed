import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ZipArchive } from 'archiver';
import { createWriteStream } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { WORKBENCH_TEMPLATE_IDS, type DataCatalog } from '@motus-ai/workbench-sdk/contracts';
import {
  bootstrapWorkbench,
  generateWorkbenchAppFiles,
  inspectSeedAppArchive,
  packWorkbenchApp,
  verifyWorkbenchApp,
} from '../src/index.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const sampleCatalog: DataCatalog = {
  schema_version: 1,
  factory_id: 'factory-a',
  factory_name: '一厂制造中心',
  generated_at: '2026-11-26T00:00:00Z',
  datasets: [
    {
      dataset_id: 'quality.defects_daily',
      display_name: '一车间不良率日报',
      description: '按班次统计的不良率与关键缺陷分布',
      primary_key: 'record_id',
      fields: [
        { name: 'record_id', label: '记录编号', type: 'string', filterable: true, sortable: true, nullable: false, masked: false },
        { name: 'defect_rate', label: '不良率', type: 'number', filterable: true, sortable: true, nullable: false, masked: false },
      ],
      operations: ['read', 'aggregate'],
      cache_policy: { kind: 'no_store' },
      max_page_size: 100,
    },
    {
      dataset_id: 'shift.roster',
      display_name: '排班台账',
      description: '车间班次安排',
      fields: [
        { name: 'shift_id', label: '班次', type: 'string', filterable: true, sortable: false, nullable: false, masked: false },
      ],
      operations: ['read'],
      cache_policy: { kind: 'allow_local' },
      max_page_size: 100,
    },
  ],
};

describe('workbench-cli shared core', () => {
  it('bootstraps a git-backed workbench idempotently with _runtime contracts and data-catalog.md', async () => {
    const root = await makeTempDir('seed-wb-boot-');
    const first = await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    expect(first.initialized).toBe(true);
    expect(first.manifest.apps).toEqual([]);
    const catalogMd = await readFile(join(root, '_runtime', 'data-catalog.md'), 'utf8');
    expect(catalogMd).toContain('quality.defects_daily');
    expect(catalogMd).toContain('no_store');

    const second = await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    expect(second.initialized).toBe(false);
  });

  it.each(WORKBENCH_TEMPLATE_IDS)('scaffolds and compiles the %s template cleanly', async (template) => {
    const root = await makeTempDir(`seed-wb-tpl-${template}-`);
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = `demo-${template}`;
    const generated = generateWorkbenchAppFiles({
      id: appId,
      name: `Demo ${template}`,
      template,
      datasets: template === 'data-dashboard' ? ['quality.defects_daily'] : [],
      catalog: sampleCatalog,
    });
    const appDir = join(root, 'apps', appId);
    await mkdir(appDir, { recursive: true });
    for (const [rel, content] of Object.entries(generated.files)) {
      await writeFile(join(appDir, rel), content, 'utf8');
    }

    const verified = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: appDir,
      catalog: sampleCatalog,
      runTypecheck: true,
    });
    expect(verified.result.ok).toBe(true);
    expect(verified.result.issues).toEqual([]);
    expect(verified.artifacts?.bundleJs).toContain('export');
    expect(verified.artifacts?.bundleHash).toBeTruthy();
  });

  it('blocks non-whitelisted imports, node:* imports, and no_store dataset persistence in sync.ts', async () => {
    const root = await makeTempDir('seed-wb-sec-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'unsafe-app';
    const generated = generateWorkbenchAppFiles({
      id: appId,
      name: 'Unsafe App',
      template: 'blank',
      datasets: ['quality.defects_daily'],
      catalog: sampleCatalog,
    });
    const appDir = join(root, 'apps', appId);
    await mkdir(appDir, { recursive: true });
    for (const [rel, content] of Object.entries(generated.files)) {
      await writeFile(join(appDir, rel), content, 'utf8');
    }
    await writeFile(
      join(appDir, 'App.tsx'),
      `import fs from 'node:fs';\nimport axios from 'axios';\nexport default function App() { return <div>{String(Boolean(fs && axios))}</div>; }\n`,
    );
    await writeFile(
      join(appDir, 'sync.ts'),
      `export const target = 'quality.defects_daily';\n`,
    );

    const verified = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: appDir,
      catalog: sampleCatalog,
      runTypecheck: false,
    });
    expect(verified.result.ok).toBe(false);
    expect(verified.result.issues.some((i) => i.stage === 'security' && i.message.includes('node:*'))).toBe(true);
    expect(verified.result.issues.some((i) => i.stage === 'security' && i.message.includes('axios'))).toBe(true);
    expect(verified.result.issues.some((i) => i.stage === 'cache_policy' && i.message.includes('no_store'))).toBe(true);
  });

  it('packs a .seedapp archive and strips sqlite/untrusted entries during zero-trust inspection', async () => {
    const root = await makeTempDir('seed-wb-pack-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'quality-board';
    const generated = generateWorkbenchAppFiles({
      id: appId,
      name: '质量看板',
      template: 'data-dashboard',
      datasets: ['quality.defects_daily'],
      catalog: sampleCatalog,
    });
    const appDir = join(root, 'apps', appId);
    await mkdir(appDir, { recursive: true });
    for (const [rel, content] of Object.entries(generated.files)) {
      await writeFile(join(appDir, rel), content, 'utf8');
    }

    const archivePath = join(root, 'quality-board.seedapp');
    const packed = await packWorkbenchApp({ sourceDir: appDir, outputFile: archivePath });
    expect(packed.files).toEqual(['App.tsx', 'meta.json', 'schema.ts']);

    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir: join(root, 'extract-clean'),
      workbenchRoot: root,
      catalog: sampleCatalog,
    });
    expect(inspected.ok).toBe(true);
    expect(inspected.requestedDatasets).toEqual(['quality.defects_daily']);
    expect(inspected.rejectedFiles).toEqual([]);

    // Craft a hostile archive with a smuggled data.sqlite and node_modules file
    const hostilePath = join(root, 'hostile.seedapp');
    await new Promise<void>((resolve, reject) => {
      const out = createWriteStream(hostilePath);
      const zip = new ZipArchive({ zlib: { level: 9 } });
      out.on('close', () => resolve());
      out.on('error', reject);
      zip.on('error', reject);
      zip.pipe(out);
      zip.append(generated.files['meta.json']!, { name: 'meta.json' });
      zip.append(generated.files['App.tsx']!, { name: 'App.tsx' });
      zip.append(generated.files['schema.ts']!, { name: 'schema.ts' });
      zip.append('SQLite format 3', { name: 'data.sqlite' });
      zip.append('evil()', { name: 'node_modules/evil/index.js' });
      void zip.finalize();
    });

    const hostile = await inspectSeedAppArchive({
      archivePath: hostilePath,
      extractDir: join(root, 'extract-hostile'),
      workbenchRoot: root,
      catalog: sampleCatalog,
    });
    expect(hostile.ok).toBe(true);
    expect(hostile.rejectedFiles).toEqual(['data.sqlite', 'node_modules/evil/index.js']);
  });
});

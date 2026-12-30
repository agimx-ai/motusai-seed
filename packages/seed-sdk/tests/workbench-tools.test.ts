import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ZipArchive } from 'archiver';
import { createWriteStream } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DatasetDescriptorSchema,
  DatasetRelationSchema,
  WORKBENCH_API_VERSION,
  WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS,
  WORKBENCH_MAX_APPS_PER_ORG,
  WORKBENCH_MAX_FOLDERS_PER_ORG,
  WORKBENCH_TEMPLATE_IDS,
  WorkbenchAppMetaSchema,
  assertWorkbenchOrgAppQuota,
  assertWorkbenchOrgFolderQuota,
  countWorkbenchAppsInOrg,
  countWorkbenchFoldersInOrg,
  normalizeWorkbenchCopilotConfig,
  type DataCatalog,
  type WorkbenchManifestAppEntry,
  type WorkbenchManifestFolderEntry,
} from '../src/workbench/contracts.js';
import {
  SEEDAPP_PREBUILT_BUNDLE_FILE,
  bootstrapWorkbench,
  generateWorkbenchAppFiles,
  inspectSeedAppArchive,
  packWorkbenchApp,
  readWorkbenchManifest,
  verifyWorkbenchApp,
  writeWorkbenchManifest,
  type FetchLike,
} from '../src/workbench/tools.mjs';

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
  relations: [
    {
      from_dataset_id: 'quality.defects_daily',
      from_field: 'record_id',
      to_dataset_id: 'shift.roster',
      to_field: 'shift_id',
      cardinality: 'many_to_one',
      label: '所属班次',
      description: '统计班次不良率时以主表口径为准',
    },
  ],
};

describe('workbench-cli shared core', () => {
  it('bootstraps workbench idempotently with _runtime contracts without creating root .git', async () => {
    const root = await makeTempDir('seed-wb-boot-');
    const first = await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    expect(first.initialized).toBe(true);
    expect(first.manifest.apps).toEqual([]);
    expect(existsSync(join(root, '.git'))).toBe(false);
    expect(existsSync(join(root, '.gitignore'))).toBe(false);
    const catalogMd = await readFile(join(root, '_runtime', 'data-catalog.md'), 'utf8');
    expect(catalogMd).toContain('quality.defects_daily');
    expect(catalogMd).toContain('no_store');
    expect(catalogMd).toContain('数据集关联关系（Entity Relations）');
    expect(catalogMd).toContain('quality.defects_daily.record_id');
    expect(catalogMd).toContain('所属班次');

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
      const dest = join(appDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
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
      const dest = join(appDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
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
      const dest = join(appDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }

    const archivePath = join(root, 'quality-board.seedapp');
    const packed = await packWorkbenchApp({ sourceDir: appDir, outputFile: archivePath });
    expect(packed.files).toEqual([
      'App.tsx',
      'i18n.ts',
      'locales/en-US.json',
      'locales/zh-CN.json',
      'meta.json',
      'schema.ts',
    ]);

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
      for (const [rel, content] of Object.entries(generated.files)) {
        zip.append(content, { name: rel });
      }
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

  it('compiles modular multi-file staging apps (App.tsx + components/*.tsx) in fast preview mode', async () => {
    const root = await makeTempDir('seed-wb-modular-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'modular-board';
    const stagingDir = join(root, '.staging', appId);
    await mkdir(join(stagingDir, 'components'), { recursive: true });
    await writeFile(
      join(stagingDir, 'meta.json'),
      JSON.stringify({ id: appId, name: '模块化看板', description: 'Multi-file HMR test', icon: 'layout-grid', datasets: [], capabilities: [] }),
      'utf8',
    );
    await writeFile(join(stagingDir, 'schema.ts'), 'export default { tables: [] };\n', 'utf8');
    await writeFile(
      join(stagingDir, 'components', 'MetricsSection.tsx'),
      `import React from 'react';\nexport function MetricsSection() { return <section data-section="metrics" className="grid grid-cols-3 gap-4"><div className="rounded-xl p-4">良率 99.4%</div></section>; }\n`,
      'utf8',
    );
    await writeFile(
      join(stagingDir, 'components', 'TaskTable.tsx'),
      `import React from 'react';\nexport function TaskTable() { return <section data-section="table" className="rounded-xl border p-4"><table><tbody><tr><td>工单 #1024</td></tr></tbody></table></section>; }\n`,
      'utf8',
    );
    await writeFile(
      join(stagingDir, 'App.tsx'),
      `import React from 'react';\nimport { MetricsSection } from './components/MetricsSection';\nimport { TaskTable } from './components/TaskTable';\nexport default function App() { return <div className="space-y-4 p-6"><header><h1>模块化看板</h1></header><MetricsSection /><TaskTable /></div>; }\n`,
      'utf8',
    );

    const verified = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: false,
    });
    expect(verified.result.ok).toBe(true);
    expect(verified.artifacts?.bundleJs).toContain('MetricsSection');
    expect(verified.artifacts?.bundleJs).toContain('TaskTable');
    expect(verified.artifacts?.bundleJs).toContain('良率 99.4%');
    expect(verified.artifacts?.bundleHash).toBeTruthy();
  });

  it('preserves strict Input event handler inference and normalizes typecheck file paths', async () => {
    const root = await makeTempDir('seed-wb-input-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'typed-input-app';
    const stagingDir = join(root, '.staging', appId);
    await mkdir(join(stagingDir, 'components'), { recursive: true });
    await writeFile(
      join(stagingDir, 'meta.json'),
      JSON.stringify({ id: appId, name: 'Typed Input', description: 'Typecheck test', icon: 'layout-grid', datasets: [], capabilities: [] }),
      'utf8',
    );
    await writeFile(join(stagingDir, 'schema.ts'), 'export {};\n', 'utf8');
    await writeFile(
      join(stagingDir, 'components', 'Filters.tsx'),
      `import { Input } from '@workbench/ui';
export function Filters({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return <Input value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') onChange(''); }} />;
}
`,
      'utf8',
    );
    await writeFile(
      join(stagingDir, 'App.tsx'),
      `import { useState } from 'react';
import { Filters } from './components/Filters';
export default function App() {
  const [val, setVal] = useState('');
  return <Filters value={val} onChange={setVal} />;
}
`,
      'utf8',
    );

    const pass = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: true,
    });
    expect(pass.result.ok).toBe(true);
    expect(pass.result.issues).toEqual([]);

    await writeFile(
      join(stagingDir, 'components', 'Filters.tsx'),
      `import { Input } from '@workbench/ui';
export function Filters() {
  const fn = (x) => x;
  return <Input value={fn('a')} />;
}
`,
      'utf8',
    );
    const fail = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: true,
    });
    expect(fail.result.ok).toBe(false);
    expect(fail.result.issues.some((i) => i.stage === 'typecheck' && i.file === 'components/Filters.tsx')).toBe(true);
    expect(fail.result.issues.every((i) => !i.file?.includes('..'))).toBe(true);
  });

  it('blocks window.prompt/alert/confirm only when rejectBlockingDialogs is enabled and keeps warning-only compatibility by default', async () => {
    const root = await makeTempDir('seed-wb-prompt-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'prompt-app';
    const stagingDir = join(root, '.staging', appId);
    const appDir = join(root, 'apps', appId);
    await mkdir(stagingDir, { recursive: true });
    await mkdir(appDir, { recursive: true });

    const files: Record<string, string> = {
      'meta.json': JSON.stringify({ id: appId, name: 'Prompt App', description: 'Prompt test', icon: 'layout-grid', datasets: [], capabilities: [] }),
      'schema.ts': 'export {};\n',
      'App.tsx': `export default function App() { return <button onClick={() => window.prompt('Reason')}>Ask</button>; }\n`,
    };
    for (const [rel, content] of Object.entries(files)) {
      await writeFile(join(stagingDir, rel), content, 'utf8');
      await writeFile(join(appDir, rel), content, 'utf8');
    }

    const stagingRes = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: false,
      allowLocalSqlite: false,
      rejectBlockingDialogs: true,
    });
    expect(stagingRes.result.ok).toBe(false);
    expect(stagingRes.result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stage: 'security', severity: 'error', file: 'App.tsx' }),
      ]),
    );

    const compatRes = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: appDir,
      catalog: sampleCatalog,
      runTypecheck: false,
      allowLocalSqlite: false,
    });
    expect(compatRes.result.ok).toBe(true);
    expect(compatRes.result.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ stage: 'security', severity: 'warning', file: 'App.tsx' }),
      ]),
    );
  });

  it('compiles app.css as utilities-only delta without preflight or duplicate base.css classes like .px-3', async () => {
    const root = await makeTempDir('wb-cli-delta-css-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'delta-css-app';
    const appDir = join(root, 'apps', appId);
    await mkdir(appDir, { recursive: true });
    await writeFile(
      join(appDir, 'meta.json'),
      JSON.stringify({ id: appId, name: 'Delta CSS', description: 'Delta CSS test', icon: 'layout-grid', datasets: [], capabilities: [] }),
      'utf8',
    );
    await writeFile(join(appDir, 'schema.ts'), 'export const schema = { tables: [] };\n', 'utf8');
    await writeFile(
      join(appDir, 'App.tsx'),
      `import { SearchInput } from '@workbench/ui';
export default function App() {
  return <div className="px-3 pl-[42px]"><SearchInput value="" onChange={() => {}} /></div>;
}\n`,
      'utf8',
    );

    const verified = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: appDir,
      catalog: sampleCatalog,
      runTypecheck: false,
      allowLocalSqlite: false,
      baseUtilityClasses: new Set(['px-3', 'flex', 'items-center']),
    });
    expect(verified.result.ok).toBe(true);
    const css = verified.artifacts?.appCss ?? '';
    expect(css).toContain('pl-\\[42px\\]');
    expect(css).not.toMatch(/\.px-3\s*\{/);
    expect(css).not.toContain('box-sizing: border-box');
  });

  it('accepts all real lucide-react icons (including trend/refresh/reset icons) and still rejects non-existent hallucinated icons under tsc', async () => {
    const root = await makeTempDir('wb-cli-lucide-tsc-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'lucide-tsc-app';
    const stagingDir = join(root, '.staging', appId);
    await mkdir(stagingDir, { recursive: true });
    await writeFile(
      join(stagingDir, 'meta.json'),
      JSON.stringify({ id: appId, name: 'Lucide Check', description: 'Lucide tsc test', icon: 'trending-up', datasets: [], capabilities: [] }),
      'utf8',
    );
    await writeFile(join(stagingDir, 'schema.ts'), 'export const schema = { tables: [] };\n', 'utf8');
    await writeFile(
      join(stagingDir, 'App.tsx'),
      `import { ArrowDownRight, ArrowUpRight, Minus, RotateCcw, TableIcon } from 'lucide-react';
export default function App() {
  return (
    <div className="flex items-center gap-2">
      <RotateCcw size={14} />
      <ArrowUpRight size={14} />
      <ArrowDownRight size={14} />
      <Minus size={14} />
      <TableIcon size={14} />
    </div>
  );
}
`,
      'utf8',
    );

    const startedAt = performance.now();
    const pass = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: true,
    });
    const elapsedMs = performance.now() - startedAt;
    expect(pass.result.ok).toBe(true);
    expect(pass.result.issues).toEqual([]);
    expect(elapsedMs).toBeLessThan(5000);

    await writeFile(
      join(stagingDir, 'App.tsx'),
      `import { NonExistentMagicWidget } from 'lucide-react';
export default function App() {
  return <NonExistentMagicWidget size={14} />;
}
`,
      'utf8',
    );

    const fail = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: true,
    });
    expect(fail.result.ok).toBe(false);
    expect(fail.result.issues.some((i) => i.stage === 'typecheck' && i.message.includes('TS2305'))).toBe(true);
    expect(fail.result.issues.every((i) => !/\x1b\[/.test(i.message))).toBe(true);
  });

  it('infers contextual types for inline JSX DOM event handlers under strict runTypecheck', async () => {
    const root = await makeTempDir('seed-wb-dom-events-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'dom-events-app';
    const generated = generateWorkbenchAppFiles({
      id: appId,
      name: 'DOM Events App',
      template: 'blank',
      datasets: [],
      catalog: sampleCatalog,
    });
    const stagingDir = join(root, '.staging', appId);
    await mkdir(stagingDir, { recursive: true });
    for (const [rel, content] of Object.entries(generated.files)) {
      const dest = join(stagingDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }

    await writeFile(
      join(stagingDir, 'App.tsx'),
      `import { useState } from 'react';
export default function App() {
  const [text, setText] = useState('');
  return (
    <div
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', 'card-1');
      }}
      onDragOver={(e) => {
        e.preventDefault();
      }}
      onDrop={(e) => {
        e.preventDefault();
        setText(e.dataTransfer.getData('text/plain'));
      }}
      onMouseEnter={(e) => {
        void e.clientX;
      }}
      onMouseMove={(e) => {
        void e.clientY;
      }}
    >
      <div onClick={(e) => e.stopPropagation()}>{text}</div>
      <input value={text} onChange={(e) => setText(e.target.value)} />
    </div>
  );
}
`,
      'utf8',
    );

    const verified = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: true,
    });
    expect(verified.result.ok).toBe(true);
    expect(verified.result.issues).toEqual([]);
  });

  it('produces a smaller bundle without inline sourcemaps when minify is true while preserving default sourcemap output', async () => {
    const root = await makeTempDir('seed-wb-minify-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'minify-app';
    const generated = generateWorkbenchAppFiles({
      id: appId,
      name: 'Minify App',
      template: 'blank',
      datasets: [],
      catalog: sampleCatalog,
    });
    const appDir = join(root, 'apps', appId);
    await mkdir(appDir, { recursive: true });
    for (const [rel, content] of Object.entries(generated.files)) {
      const dest = join(appDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }

    const unminified = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: appDir,
      catalog: sampleCatalog,
      runTypecheck: false,
    });
    expect(unminified.result.ok).toBe(true);
    expect(unminified.artifacts?.bundleJs).toContain('sourceMappingURL=data:');

    const minified = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: appDir,
      catalog: sampleCatalog,
      runTypecheck: false,
      minify: true,
    });
    expect(minified.result.ok).toBe(true);
    expect(minified.artifacts?.bundleJs).not.toContain('sourceMappingURL=data:');
    expect(minified.result.bundleSize!).toBeLessThan(unminified.result.bundleSize!);
    expect(minified.artifacts!.bundleJs.length).toBeLessThan(unminified.artifacts!.bundleJs.length);
  });

  it('typechecks functions/**/*.ts cleanly without leaking into frontend bundle or CSS, rejects frontend->function imports, and round-trips functions in .seedapp', async () => {
    const root = await makeTempDir('seed-wb-fns-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'fn-unified-app';
    const generated = generateWorkbenchAppFiles({
      id: appId,
      name: 'Unified Fn App',
      template: 'blank',
      datasets: [],
      catalog: sampleCatalog,
    });
    const stagingDir = join(root, '.staging', appId);
    await mkdir(stagingDir, { recursive: true });
    for (const [rel, content] of Object.entries(generated.files)) {
      const dest = join(stagingDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }
    await mkdir(join(stagingDir, 'functions', 'scheduler'), { recursive: true });
    await writeFile(
      join(stagingDir, 'functions', 'scheduler', 'function.json'),
      JSON.stringify({ key: 'wb_test.scheduler', slug: 'scheduler', name: '排产调度', execution_mode: 'async' }, null, 2),
      'utf8',
    );
    await writeFile(
      join(stagingDir, 'functions', 'scheduler', 'index.ts'),
      `import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';

export default defineEdgeExtension({
  endpoints: {
    batch_import: {
      executionMode: 'sync',
      handler: async (ctx) => {
        const markerBackendOnlyClass = 'bg-emerald-950/90';
        ctx.progress(100, markerBackendOnlyClass);
        return ctx.items.transaction((tx) => tx.upsertMany('orders', [], ['order_no']));
      },
    },
  },
  hooks: [
    {
      name: 'calc_totals',
      collection: 'orders',
      events: ['beforeCreate', 'beforeUpdate'],
      handler: (ctx) => ({ patch: ctx.trigger.patch ?? {} }),
    },
  ],
});
`,
      'utf8',
    );

    const verified = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: true,
    });
    expect(verified.result.issues).toEqual([]);
    expect(verified.result.ok).toBe(true);
    expect(verified.artifacts?.bundleJs).not.toContain('markerBackendOnlyClass');
    expect(verified.artifacts?.appCss).not.toContain('emerald-950');

    // .seedapp pack + inspect preserves functions/ files
    const archivePath = join(root, 'fn-unified-app.seedapp');
    const packed = await packWorkbenchApp({ sourceDir: stagingDir, outputFile: archivePath });
    expect(packed.files).toContain('functions/scheduler/index.ts');
    expect(packed.files).toContain('functions/scheduler/function.json');

    const extractDir = join(root, 'extracted');
    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir,
      workbenchRoot: root,
      catalog: sampleCatalog,
    });
    expect(inspected.ok).toBe(true);
    expect(inspected.files).toContain('functions/scheduler/index.ts');
    expect(inspected.files).toContain('functions/scheduler/function.json');

    // Invalid TS inside functions/ fails workbench_verify typecheck
    await writeFile(
      join(stagingDir, 'functions', 'scheduler', 'index.ts'),
      `import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';
export default defineEdgeExtension({
  endpoints: {
    broken: async (ctx) => ctx.nonExistentProperty,
  },
});
`,
      'utf8',
    );
    const badFnVerify = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: true,
    });
    expect(badFnVerify.result.ok).toBe(false);
    expect(badFnVerify.result.issues.some((i) => i.stage === 'typecheck' && i.file?.includes('scheduler'))).toBe(true);

    // Frontend directly importing functions/ is rejected
    await writeFile(
      join(stagingDir, 'App.tsx'),
      `import scheduler from './functions/scheduler/index';
export default function App() { return <div>{String(Boolean(scheduler))}</div>; }
`,
      'utf8',
    );
    const badFrontendImport = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: false,
    });
    expect(badFrontendImport.result.ok).toBe(false);
    expect(badFrontendImport.result.issues.some((i) => i.stage === 'bundle' && i.message.includes('Frontend modules cannot import Cloud Function files directly'))).toBe(true);
  });

  it('packs hydrated extraFiles into .seedapp while preserving local files and rejecting unsafe paths', async () => {
    const root = await makeTempDir('seed-wb-pack-extra-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'hydrate-pack-app';
    const generated = generateWorkbenchAppFiles({
      id: appId,
      name: 'Hydrate Pack App',
      template: 'blank',
      datasets: [],
      catalog: sampleCatalog,
    });
    const appDir = join(root, 'apps', appId);
    await mkdir(appDir, { recursive: true });
    for (const [rel, content] of Object.entries(generated.files)) {
      const dest = join(appDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }
    await mkdir(join(appDir, 'functions', 'remote_fn'), { recursive: true });
    await writeFile(join(appDir, 'functions', 'remote_fn', 'local_keep.ts'), 'export const keep = 1;\n', 'utf8');

    const archivePath = join(root, 'hydrated.seedapp');
    const packed = await packWorkbenchApp({
      sourceDir: appDir,
      outputFile: archivePath,
      extraFiles: {
        'functions/remote_fn/index.ts': `import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';
export default defineEdgeExtension({ endpoints: { ping: async () => ({ pong: true }) } });
`,
        'functions/remote_fn/function.json': JSON.stringify({ key: 'wb_x.remote_fn', slug: 'remote_fn', name: 'Remote' }),
        'functions/remote_fn/local_keep.ts': 'SHOULD_NOT_OVERRIDE_DISK',
        '../escape.ts': 'BAD',
        'functions/remote_fn/bad.sqlite': 'BAD',
      },
    });
    expect(packed.files).toContain('functions/remote_fn/index.ts');
    expect(packed.files).toContain('functions/remote_fn/function.json');
    expect(packed.files).toContain('functions/remote_fn/local_keep.ts');
    expect(packed.files).not.toContain('../escape.ts');
    expect(packed.files).not.toContain('functions/remote_fn/bad.sqlite');

    const extractDir = join(root, 'extracted');
    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir,
      workbenchRoot: root,
      catalog: sampleCatalog,
    });
    expect(inspected.ok).toBe(true);
    expect(await readFile(join(extractDir, 'functions', 'remote_fn', 'local_keep.ts'), 'utf8')).toBe('export const keep = 1;\n');
    expect(await readFile(join(extractDir, 'functions', 'remote_fn', 'index.ts'), 'utf8')).toContain('defineEdgeExtension');
  });

  it('validates and bounds WorkbenchCopilotConfig and typechecks useWorkbenchCopilot + action presentation', async () => {
    expect(normalizeWorkbenchCopilotConfig(null)).toBeNull();
    expect(normalizeWorkbenchCopilotConfig({})).toBeNull();
    expect(
      normalizeWorkbenchCopilotConfig({
        name: `  ${'策略助手'.repeat(20)}  `,
        icon: 'INVALID ICON!',
        badge: '  六维联审标签超过长度测试测试测试测试  ',
        placeholder: '  按规则重排…  ',
        instructions: 'A'.repeat(WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS + 50),
        starterPrompts: [
          { label: '', prompt: 'ignored' },
          ...Array.from({ length: 10 }, (_, idx) => ({
            label: `策略-${idx + 1}`,
            prompt: `执行策略 ${idx + 1}`,
          })),
        ],
      }),
    ).toEqual({
      name: '策略助手'.repeat(10),
      badge: '六维联审标签超过长度测试测试测试测试'.slice(0, 24),
      placeholder: '按规则重排…',
      instructions: 'A'.repeat(WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS),
      starterPrompts: Array.from({ length: 8 }, (_, idx) => ({
        label: `策略-${idx + 1}`,
        prompt: `执行策略 ${idx + 1}`,
      })),
    });

    const validNormalized = normalizeWorkbenchCopilotConfig({ icon: 'Sparkles', name: '排产助理' });
    expect(validNormalized).toEqual({ icon: 'sparkles', name: '排产助理' });

    const root = await makeTempDir('seed-wb-copilot-sdk-');
    await bootstrapWorkbench({ rootDir: root, catalog: sampleCatalog });
    const appId = 'copilot-sdk-app';
    const generated = generateWorkbenchAppFiles({
      id: appId,
      name: 'Copilot SDK App',
      template: 'blank',
      datasets: [],
      catalog: sampleCatalog,
    });
    const stagingDir = join(root, '.staging', appId);
    await mkdir(stagingDir, { recursive: true });
    for (const [rel, content] of Object.entries(generated.files)) {
      const dest = join(stagingDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }

    await writeFile(
      join(stagingDir, 'App.tsx'),
      `import { useWorkbenchAction, useWorkbenchCopilot } from '@workbench/sdk';
export default function App() {
  useWorkbenchCopilot({
    name: '预排产策略助理',
    icon: 'sparkles',
    badge: '六维联审',
    placeholder: '输入排产调整指令…',
    instructions: '优先保留已锁定工单，并检查设备与包材约束。',
    starterPrompts: [{ label: '消冲突', prompt: '先消除设备硬冲突' }],
  });
  useWorkbenchAction<{ target: string }>({
    name: 'presched.run_strategy',
    description: 'Run strategy',
    handler: async ({ target }) => ({
      ok: true,
      summary: \`已优化 \${target}\`,
      presentation: {
        metrics: [{ label: '设备硬冲突', before: 1, after: 0, polarity: 'lower-is-better' }],
        actions: [{ label: '撤回本轮', action: 'presched.undo', args: { target }, variant: 'secondary' }],
      },
    }),
  });
  return <div>ok</div>;
}
`,
      'utf8',
    );

    const verified = await verifyWorkbenchApp({
      workbenchRoot: root,
      appId,
      sourceDir: stagingDir,
      catalog: sampleCatalog,
      runTypecheck: true,
    });
    expect(verified.result.ok).toBe(true);
    expect(verified.result.issues).toEqual([]);
  });

  it('accepts uppercase and mixed-case dataset IDs across contracts and templates', () => {
    const descriptor = DatasetDescriptorSchema.parse({
      dataset_id: 'AI_ERP_WH',
      display_name: 'ERP 现存量明细表',
      description: 'ERP inventory snapshot',
      primary_key: 'id',
      fields: [{ name: 'id', label: 'ID', type: 'string' }],
      operations: ['read'],
      cache_policy: { kind: 'no_store' },
    });
    expect(descriptor.dataset_id).toBe('AI_ERP_WH');

    const relation = DatasetRelationSchema.parse({
      from_dataset_id: 'AI_ERP_WH',
      from_field: 'item_code',
      to_dataset_id: 'Scm_View_CPInfo',
      to_field: 'item_code',
    });
    expect(relation.from_dataset_id).toBe('AI_ERP_WH');
    expect(relation.to_dataset_id).toBe('Scm_View_CPInfo');

    const meta = WorkbenchAppMetaSchema.parse({
      id: 'erp-inventory-export',
      name: 'ERP 现存量导出',
      datasets: ['AI_ERP_WH', 'Scm_View_CPInfo'],
      datasetProviders: {
        AI_ERP_WH: 'com.motusai.seed.edge',
        Scm_View_CPInfo: 'com.motusai.seed.edge',
      },
    });
    expect(meta.datasets).toEqual(['AI_ERP_WH', 'Scm_View_CPInfo']);

    const generated = generateWorkbenchAppFiles({
      id: 'erp-inventory-export',
      name: 'ERP 现存量导出',
      template: 'blank',
      datasets: ['AI_ERP_WH'],
      datasetProviders: { AI_ERP_WH: 'com.motusai.seed.edge' },
      catalog: {
        schema_version: 1,
        generated_at: '2026-12-15T00:00:00Z',
        datasets: [descriptor],
      },
    });
    expect(generated.meta.datasets).toEqual(['AI_ERP_WH']);
    expect(generated.meta.datasetProviders).toEqual({ AI_ERP_WH: 'com.motusai.seed.edge' });

    for (const badId of ['', 'has space', 'bad/slash', '中文表名']) {
      expect(() =>
        WorkbenchAppMetaSchema.parse({
          id: 'bad-ds',
          name: 'Bad DS',
          datasets: [badId],
        }),
      ).toThrow();
    }
  });

  it('packs prebuiltBundle in .seedapp and reuses it completely offline without invoking fetchImpl', async () => {
    const root = await makeTempDir('seed-app-prebuilt-offline-');
    await bootstrapWorkbench({ rootDir: root });
    const appDir = join(root, 'apps', 'excel-offline-app');
    await mkdir(appDir, { recursive: true });
    await writeFile(
      join(appDir, 'meta.json'),
      JSON.stringify({
        id: 'excel-offline-app',
        name: 'Excel Offline App',
        dependencies: { exceljs: '4.4.0' },
      }),
      'utf8',
    );
    await writeFile(
      join(appDir, 'App.tsx'),
      `import ExcelJS from 'exceljs';\nexport default function App() { return <div>{String(Boolean(ExcelJS))}</div>; }\n`,
      'utf8',
    );

    const archivePath = join(root, 'excel-offline-app.seedapp');
    const packed = await packWorkbenchApp({
      sourceDir: appDir,
      outputFile: archivePath,
      prebuiltBundle: {
        bundleJs: 'export default function App(){return null;}',
        appCss: '.offline-ok{color:green}',
        bundleHash: 'abc12345deadbeef',
      },
    });
    expect(packed.hasPrebuiltBundle).toBe(true);
    expect(packed.files).not.toContain(SEEDAPP_PREBUILT_BUNDLE_FILE);
    expect(packed.files).toEqual(['App.tsx', 'meta.json']);

    const extractDir = join(root, 'extract-offline');
    const offlineFetch = vi.fn<FetchLike>(async () => {
      throw new Error('offline-no-network');
    });
    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir,
      workbenchRoot: root,
      fetchImpl: offlineFetch,
    });
    expect(inspected.ok).toBe(true);
    expect(offlineFetch).not.toHaveBeenCalled();
    expect(inspected.prebuiltBundle).toEqual({
      bundleJs: 'export default function App(){return null;}',
      appCss: '.offline-ok{color:green}',
      bundleHash: 'abc12345deadbeef',
    });
    expect(inspected.files).toEqual(['App.tsx', 'meta.json']);
    expect(inspected.rejectedFiles).toEqual([]);
    expect(existsSync(join(extractDir, SEEDAPP_PREBUILT_BUNDLE_FILE))).toBe(false);
  });

  it('drops tampered prebuiltBundle on sourceTreeHash mismatch and falls back to fetchImpl dependency resolution', async () => {
    const root = await makeTempDir('seed-app-prebuilt-tamper-');
    await bootstrapWorkbench({ rootDir: root });
    const appDir = join(root, 'apps', 'tamper-app');
    await mkdir(appDir, { recursive: true });
    const metaJson = JSON.stringify({
      id: 'tamper-app',
      name: 'Tamper App',
      dependencies: { exceljs: '4.4.0' },
    });
    await writeFile(join(appDir, 'meta.json'), metaJson, 'utf8');
    await writeFile(
      join(appDir, 'App.tsx'),
      `import ExcelJS from 'exceljs';\nexport default function App() { return <div>{String(Boolean(ExcelJS))}</div>; }\n`,
      'utf8',
    );

    // Craft an archive whose App.tsx differs from the sourceTreeHash recorded in .seedapp-bundle.json
    const tamperedArchivePath = join(root, 'tampered.seedapp');
    await new Promise<void>((resolve, reject) => {
      const out = createWriteStream(tamperedArchivePath);
      const zip = new ZipArchive({ zlib: { level: 9 } });
      out.on('close', () => resolve());
      out.on('error', reject);
      zip.on('error', reject);
      zip.pipe(out);
      zip.append(metaJson, { name: 'meta.json' });
      zip.append(
        `import ExcelJS from 'exceljs';\nexport default function App() { return <div>MODIFIED {String(Boolean(ExcelJS))}</div>; }\n`,
        { name: 'App.tsx' },
      );
      zip.append(
        JSON.stringify({
          version: 1,
          bundleJs: 'console.log("stale");',
          appCss: '',
          bundleHash: 'stale001',
          sourceTreeHash: '0000000000000000000000000000000000000000000000000000000000000000',
        }),
        { name: SEEDAPP_PREBUILT_BUNDLE_FILE },
      );
      void zip.finalize();
    });

    const spyFetch = vi.fn<FetchLike>(async () => {
      throw new Error('fetch-invoked-for-fallback');
    });
    const inspected = await inspectSeedAppArchive({
      archivePath: tamperedArchivePath,
      extractDir: join(root, 'extract-tamper'),
      workbenchRoot: root,
      fetchImpl: spyFetch,
    });
    expect(inspected.ok).toBe(false);
    expect(inspected.prebuiltBundle).toBeUndefined();
    expect(spyFetch).toHaveBeenCalled();
    expect(inspected.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: 'bundle',
          severity: 'error',
          file: 'meta.json',
        }),
      ]),
    );
  });

  it('never bypasses static security checks even with a valid sourceTreeHash-matched prebuiltBundle', async () => {
    const root = await makeTempDir('seed-app-prebuilt-security-');
    await bootstrapWorkbench({ rootDir: root });
    const appDir = join(root, 'apps', 'unsafe-prebuilt-app');
    await mkdir(appDir, { recursive: true });
    await writeFile(
      join(appDir, 'meta.json'),
      JSON.stringify({
        id: 'unsafe-prebuilt-app',
        name: 'Unsafe Prebuilt App',
        dependencies: { exceljs: '4.4.0' },
      }),
      'utf8',
    );
    await writeFile(
      join(appDir, 'App.tsx'),
      `import evil from 'undeclared-pkg';\nexport default function App() { return <div>{String(evil)}</div>; }\n`,
      'utf8',
    );

    const archivePath = join(root, 'unsafe-prebuilt.seedapp');
    const packed = await packWorkbenchApp({
      sourceDir: appDir,
      outputFile: archivePath,
      prebuiltBundle: {
        bundleJs: 'console.log("should-not-pass");',
        appCss: '',
      },
    });
    expect(packed.hasPrebuiltBundle).toBe(true);

    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir: join(root, 'extract-unsafe'),
      workbenchRoot: root,
    });
    expect(inspected.ok).toBe(false);
    expect(inspected.prebuiltBundle).toBeUndefined();
    expect(inspected.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: 'security',
          severity: 'error',
        }),
      ]),
    );
  });

  it('passes custom fetchImpl to ensureAppDependencies for legacy source-only .seedapp archives', async () => {
    const root = await makeTempDir('seed-app-legacy-fetch-');
    await bootstrapWorkbench({ rootDir: root });
    const appDir = join(root, 'apps', 'legacy-deps-app');
    await mkdir(appDir, { recursive: true });
    await writeFile(
      join(appDir, 'meta.json'),
      JSON.stringify({
        id: 'legacy-deps-app',
        name: 'Legacy Deps App',
        dependencies: { exceljs: '4.4.0' },
      }),
      'utf8',
    );
    await writeFile(
      join(appDir, 'App.tsx'),
      `import ExcelJS from 'exceljs';\nexport default function App() { return <div>{String(Boolean(ExcelJS))}</div>; }\n`,
      'utf8',
    );

    const archivePath = join(root, 'legacy-deps.seedapp');
    const packed = await packWorkbenchApp({
      sourceDir: appDir,
      outputFile: archivePath,
    });
    expect(packed.hasPrebuiltBundle).toBe(false);

    const proxyFetch = vi.fn<FetchLike>(async () => {
      throw new Error('custom-proxy-fetch-sentinel');
    });
    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir: join(root, 'extract-legacy'),
      workbenchRoot: root,
      fetchImpl: proxyFetch,
    });
    expect(inspected.ok).toBe(false);
    expect(proxyFetch).toHaveBeenCalled();
    expect(inspected.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          stage: 'bundle',
          severity: 'error',
          message: expect.stringContaining('custom-proxy-fetch-sentinel'),
        }),
      ]),
    );
  });

  it('extracts bundled private collection summaries alongside prebuilt bundles during archive inspection', async () => {
    const root = await makeTempDir('seed-app-collections-');
    await bootstrapWorkbench({ rootDir: root });
    const appDir = join(root, 'apps', 'orders-with-collections');
    await mkdir(appDir, { recursive: true });
    await writeFile(
      join(appDir, 'meta.json'),
      JSON.stringify({ id: 'orders-with-collections', name: '采购订单台' }),
      'utf8',
    );
    await writeFile(
      join(appDir, 'App.tsx'),
      `export default function App() { return <div>Orders</div>; }\n`,
      'utf8',
    );

    const archivePath = join(root, 'orders-with-collections.seedapp');
    const packed = await packWorkbenchApp({
      sourceDir: appDir,
      outputFile: archivePath,
      extraFiles: {
        'collections/purchase_orders.json': JSON.stringify({
          slug: 'purchase_orders',
          display_name: '采购订单主表',
          fields: [
            { name: 'order_no', label: '订单号', type: 'string' },
            { name: 'amount', label: '金额', type: 'decimal' },
          ],
        }),
      },
      prebuiltBundle: {
        bundleJs: 'export default function App(){return null;}',
        appCss: '',
      },
    });
    expect(packed.files).toContain('collections/purchase_orders.json');
    expect(packed.hasPrebuiltBundle).toBe(true);

    const extractDir = join(root, 'extract-collections');
    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir,
      workbenchRoot: root,
    });
    expect(inspected.ok).toBe(true);
    expect(inspected.bundledCollections).toEqual([
      {
        slug: 'purchase_orders',
        displayName: '采购订单主表',
        fieldCount: 2,
        storage: 'edge_collection',
      },
    ]);
  });

  it('enforces workbench app and folder quotas per organization instead of globally across orgs', async () => {
    const root = await makeTempDir('seed-wb-org-quota-');
    await bootstrapWorkbench({ rootDir: root });

    const now = new Date().toISOString();
    const makeApp = (index: number, organizationId?: string): WorkbenchManifestAppEntry => ({
      id: `app-${organizationId ?? 'personal'}-${index}`,
      name: `App ${index}`,
      description: '',
      icon: 'layout-grid',
      pinned: false,
      order: index,
      updatedAt: now,
      ...(organizationId ? { organizationId } : {}),
    });
    const makeFolder = (index: number, organizationId?: string): WorkbenchManifestFolderEntry => ({
      id: `folder-${organizationId ?? 'personal'}-${index}`,
      name: `Folder ${index}`,
      order: index,
      updatedAt: now,
      ...(organizationId ? { organizationId } : {}),
    });

    const orgAApps = Array.from({ length: WORKBENCH_MAX_APPS_PER_ORG }, (_, idx) => makeApp(idx, 'org-a'));
    const orgBApps = Array.from({ length: 26 }, (_, idx) => makeApp(idx, 'org-b'));
    const personalApps = [makeApp(0)];
    const allApps = [...orgAApps, ...orgBApps, ...personalApps];

    const orgAFolders = Array.from({ length: WORKBENCH_MAX_FOLDERS_PER_ORG }, (_, idx) => makeFolder(idx, 'org-a'));
    const orgBFolders = [makeFolder(0, 'org-b')];
    const allFolders = [...orgAFolders, ...orgBFolders];

    // Persisting >64 apps and >128 folders across multiple organizations succeeds cleanly.
    await writeWorkbenchManifest(root, {
      schemaVersion: 1,
      workbenchApiVersion: WORKBENCH_API_VERSION,
      apps: allApps,
      folders: allFolders,
    });
    const reloaded = await readWorkbenchManifest(root);
    expect(reloaded.apps).toHaveLength(WORKBENCH_MAX_APPS_PER_ORG + 27);
    expect(reloaded.folders).toHaveLength(WORKBENCH_MAX_FOLDERS_PER_ORG + 1);
    expect(countWorkbenchAppsInOrg(reloaded.apps, 'org-a')).toBe(WORKBENCH_MAX_APPS_PER_ORG);
    expect(countWorkbenchAppsInOrg(reloaded.apps, 'org-b')).toBe(26);
    expect(countWorkbenchAppsInOrg(reloaded.apps, null)).toBe(1);
    expect(countWorkbenchFoldersInOrg(reloaded.folders ?? [], 'org-a')).toBe(WORKBENCH_MAX_FOLDERS_PER_ORG);
    expect(countWorkbenchFoldersInOrg(reloaded.folders ?? [], 'org-b')).toBe(1);

    // Org A is full -> adding a new app/folder in Org A fails with structured error,
    // while overwriting an existing app in Org A or adding in Org B / personal space succeeds.
    expect(() => assertWorkbenchOrgAppQuota(reloaded.apps, 'org-a')).toThrowError(
      expect.objectContaining({
        code: 'workbench_org_app_limit_reached',
        organizationId: 'org-a',
        currentCount: WORKBENCH_MAX_APPS_PER_ORG,
        limit: WORKBENCH_MAX_APPS_PER_ORG,
      }),
    );
    expect(() =>
      assertWorkbenchOrgAppQuota(reloaded.apps, 'org-a', { replacingAppId: orgAApps[0]!.id }),
    ).not.toThrow();
    expect(() => assertWorkbenchOrgAppQuota(reloaded.apps, 'org-b')).not.toThrow();
    expect(() => assertWorkbenchOrgAppQuota(reloaded.apps, null)).not.toThrow();

    expect(() => assertWorkbenchOrgFolderQuota(reloaded.folders ?? [], 'org-a')).toThrowError(
      expect.objectContaining({
        code: 'workbench_org_folder_limit_reached',
        organizationId: 'org-a',
        currentCount: WORKBENCH_MAX_FOLDERS_PER_ORG,
        limit: WORKBENCH_MAX_FOLDERS_PER_ORG,
      }),
    );
    expect(() => assertWorkbenchOrgFolderQuota(reloaded.folders ?? [], 'org-b')).not.toThrow();
    expect(() => assertWorkbenchOrgFolderQuota(reloaded.folders ?? [], null)).not.toThrow();
  });

  it('preserves an existing corrupted workbench.json instead of silently overwriting it during bootstrap', async () => {
    const root = await makeTempDir('seed-wb-corrupt-');
    const manifestPath = join(root, 'workbench.json');
    const corruptedRaw = '{"schemaVersion": 1, "apps": [';
    await writeFile(manifestPath, corruptedRaw, 'utf8');

    await expect(bootstrapWorkbench({ rootDir: root })).rejects.toThrow();
    expect(await readFile(manifestPath, 'utf8')).toBe(corruptedRaw);
  });
});

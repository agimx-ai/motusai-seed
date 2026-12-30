import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  inspectSeedAppArchive,
  packWorkbenchApp,
  parseSampleDataFile,
  sanitizeSampleDataRow,
  serializeSampleDataFile,
} from './seedapp.mjs';

const VALID_META = JSON.stringify(
  {
    id: 'inventory-template',
    name: '门店巡检模板',
    description: '带示例数据的标准化巡检工作台',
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
  return <WorkbenchPage><div>Hello Template</div></WorkbenchPage>;
}
`;

describe('Workbench template sample-data bundling in .seedapp', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it('strips system fields and sensitive credential-like columns from sample rows', () => {
    const cleaned = sanitizeSampleDataRow({
      id: 'row-1',
      created_at: '2026-01-01T00:00:00Z',
      updated_by: 'alice',
      store_name: '华南一号店',
      score: 96,
      api_key: 'sk-secret',
      admin_password: '123',
      access_token: 'tok-xyz',
    });
    expect(cleaned).toEqual({
      store_name: '华南一号店',
      score: 96,
    });
  });

  it('packs sample-data/*.json and surfaces collections, functions, and sampleDataSummary on inspection', async () => {
    const root = mkdtempSync(join(tmpdir(), 'seedapp-sample-'));
    dirs.push(root);
    const srcDir = join(root, 'src-app');
    const extractDir = join(root, 'extract');
    const wbRoot = join(root, 'wb-root');
    mkdirSync(join(srcDir, 'collections'), { recursive: true });
    mkdirSync(join(srcDir, 'functions', 'daily-summary'), { recursive: true });
    mkdirSync(wbRoot, { recursive: true });

    writeFileSync(join(srcDir, 'meta.json'), VALID_META, 'utf8');
    writeFileSync(join(srcDir, 'App.tsx'), VALID_APP_TSX, 'utf8');
    writeFileSync(
      join(srcDir, 'collections', 'inspections.json'),
      JSON.stringify({
        slug: 'inspections',
        display_name: '巡检记录',
        fields: [
          { name: 'store_name', label: '门店', type: 'string' },
          { name: 'score', label: '得分', type: 'number' },
        ],
      }),
      'utf8',
    );
    writeFileSync(
      join(srcDir, 'functions', 'daily-summary', 'function.json'),
      JSON.stringify({
        slug: 'daily-summary',
        name: '每日汇总',
        description: '自动生成巡检日报',
      }),
      'utf8',
    );
    writeFileSync(
      join(srcDir, 'functions', 'daily-summary', 'index.ts'),
      'export default async function() { return { ok: true }; }\n',
      'utf8',
    );

    const samplePayload = serializeSampleDataFile({
      storage: 'edge_collection',
      slug: 'inspections',
      displayName: '巡检记录',
      rows: [
        { id: '1', store_name: '华南一号店', score: 98, secret_key: 'drop-me' },
        { id: '2', store_name: '华东二号店', score: 92 },
      ],
    });
    expect(samplePayload.rowCount).toBe(2);
    expect(samplePayload.truncated).toBe(false);

    const archivePath = join(root, 'inventory-template.seedapp');
    const packed = await packWorkbenchApp({
      sourceDir: srcDir,
      outputFile: archivePath,
      extraFiles: {
        'sample-data/inspections.json': samplePayload.content,
      },
    });
    expect(packed.files).toContain('sample-data/inspections.json');

    const inspected = await inspectSeedAppArchive({
      archivePath,
      extractDir,
      workbenchRoot: wbRoot,
    });
    expect(inspected.ok).toBe(true);
    expect(inspected.bundledCollections).toEqual([
      {
        slug: 'inspections',
        displayName: '巡检记录',
        fieldCount: 2,
        storage: 'edge_collection',
        sampleRowCount: 2,
      },
    ]);
    expect(inspected.bundledFunctions).toEqual([
      {
        slug: 'daily-summary',
        name: '每日汇总',
        description: '自动生成巡检日报',
      },
    ]);
    expect(inspected.sampleDataSummary).toEqual({
      totalRows: 2,
      collectionCount: 1,
    });

    const parsed = parseSampleDataFile(samplePayload.content, 'inspections');
    expect(parsed?.rows).toEqual([
      { store_name: '华南一号店', score: 98 },
      { store_name: '华东二号店', score: 92 },
    ]);
  });

  it('truncates sample data beyond 200 rows during serialization', () => {
    const manyRows = Array.from({ length: 230 }, (_, idx) => ({ title: `Row ${idx + 1}` }));
    const res = serializeSampleDataFile({
      storage: 'sqlite',
      slug: 'notes',
      rows: manyRows,
    });
    expect(res.rowCount).toBe(200);
    expect(res.truncated).toBe(true);
    const parsed = parseSampleDataFile(res.content, 'notes');
    expect(parsed?.rows).toHaveLength(200);
    expect(parsed?.truncated).toBe(true);
  });
});

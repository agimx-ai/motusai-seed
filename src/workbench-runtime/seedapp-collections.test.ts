import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildBundledCollectionFilesFromCatalog,
  extractBundledCollectionRewrites,
  formatImportedCopyName,
  parseBundledCollectionSpec,
  rewriteBundledCollectionRefsInDir,
  rewriteBundledCollectionRefsInText,
  sanitizeDatasetProvidersForOrg,
} from './seedapp-collections.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

const WORKBENCH_ID = 'wb-uuid-1111';
const ORG_A = 'ed8f512e-8aa9-4665-82e6-faa2ca9999a9';
const ORG_B = '2f36f975-dec2-4d44-8984-975e18d41bfa';

describe('seedapp-collections helpers', () => {
  it('hydrates only workbench-owned private active collections and strips system columns', () => {
    const hydrated = buildBundledCollectionFilesFromCatalog(
      [
        {
          key: 'wb_wbuuid11.orders',
          short_name: 'orders',
          display_name: '生产订单',
          description: '私有排产订单表',
          scope: 'workbench',
          owner_workbench_id: WORKBENCH_ID,
          inherited_from_upstream: false,
          enable_realtime: true,
          unique_keys: [['order_no']],
          fields: [
            { name: 'id', label: 'ID', type: 'string' },
            { name: 'created_at', label: '创建时间', type: 'datetime' },
            { name: 'order_no', label: '订单号', type: 'string', nullable: false, is_unique: true },
            {
              name: 'status',
              label: '状态',
              type: 'enum',
              enum_values_json: ['待排产', '已完成'],
              default_value_json: '待排产',
            },
          ],
        },
        {
          key: 'wb_wbuuid11.local_override',
          short_name: 'local_override',
          display_name: '本地已有表',
          scope: 'workbench',
          owner_workbench_id: WORKBENCH_ID,
          fields: [{ name: 'title', type: 'string' }],
        },
        {
          key: 'wb_upstream.inherited_tbl',
          short_name: 'inherited_tbl',
          display_name: '继承上游表',
          scope: 'workbench',
          owner_workbench_id: WORKBENCH_ID,
          inherited_from_upstream: true,
          fields: [{ name: 'title', type: 'string' }],
        },
        {
          key: 'org.shared_molds',
          short_name: 'shared_molds',
          display_name: '企业共享模具表',
          scope: 'org',
          owner_workbench_id: null,
          fields: [{ name: 'code', type: 'string' }],
        },
        {
          key: 'plg_resume_123456.resumes',
          short_name: 'resumes',
          display_name: '插件简历表',
          scope: 'plugin',
          owner_workbench_id: null,
          fields: [{ name: 'name', type: 'string' }],
        },
      ],
      WORKBENCH_ID,
      new Set(['collections/local_override.json']),
    );

    expect(Object.keys(hydrated)).toEqual(['collections/orders.json']);
    const parsed = parseBundledCollectionSpec(hydrated['collections/orders.json']!, 'orders');
    expect(parsed).toEqual({
      slug: 'orders',
      spec: {
        display_name: '生产订单',
        description: '私有排产订单表',
        unique_keys: [['order_no']],
        enable_realtime: true,
        enable_soft_delete: true,
        fields: [
          {
            name: 'order_no',
            label: '订单号',
            type: 'string',
            nullable: false,
            is_unique: true,
            is_indexed: false,
          },
          {
            name: 'status',
            label: '状态',
            type: 'enum',
            nullable: true,
            is_unique: false,
            is_indexed: false,
            default_value: '待排产',
            enum_values: ['待排产', '已完成'],
          },
        ],
      },
    });
  });

  it('sanitizes stale cross-org datasetProviders while preserving matching-org and non-org providers', () => {
    const input = {
      'erp.orders': `com.motusai.seed.edge.org-${ORG_A}`,
      'plg_resume.items': `com.motusai.seed.edge.org-${ORG_B}`,
      'local.custom': 'com.motusai.custom-plugin',
    };

    const crossToB = sanitizeDatasetProvidersForOrg(input, ORG_B);
    expect(crossToB.changed).toBe(true);
    expect(crossToB.next).toEqual({
      'plg_resume.items': `com.motusai.seed.edge.org-${ORG_B}`,
      'local.custom': 'com.motusai.custom-plugin',
    });

    const personal = sanitizeDatasetProvidersForOrg({ 'erp.orders': `com.motusai.seed.edge.org-${ORG_A}` }, null);
    expect(personal.changed).toBe(true);
    expect(personal.next).toBeUndefined();

    const sameOrg = sanitizeDatasetProvidersForOrg({ 'erp.orders': `com.motusai.seed.edge.org-${ORG_A}` }, ORG_A);
    expect(sameOrg.changed).toBe(false);
  });

  it('formats localized copy titles without duplicating suffixes or exceeding 80 chars', () => {
    expect(formatImportedCopyName('EPL 排产', 'zh-CN')).toBe('EPL 排产（副本）');
    expect(formatImportedCopyName('EPL 排产（副本）', 'zh-CN')).toBe('EPL 排产（副本）');
    expect(formatImportedCopyName('Planning Board', 'en-US')).toBe('Planning Board (Copy)');
    expect(formatImportedCopyName('a'.repeat(80), 'zh-CN').length).toBeLessThanOrEqual(80);
  });

  it('records source_key in hydrated collections and rewrites hardcoded wb_<short8>.<slug> refs safely', async () => {
    const hydrated = buildBundledCollectionFilesFromCatalog(
      [
        {
          key: 'wb_7681a6fc.team_tasks',
          short_name: 'team_tasks',
          display_name: '团队任务',
          scope: 'workbench',
          owner_workbench_id: WORKBENCH_ID,
          fields: [{ name: 'title', type: 'string' }],
        },
      ],
      WORKBENCH_ID,
      new Set(),
    );

    const parsedJson = JSON.parse(hydrated['collections/team_tasks.json']!) as { source_key?: string };
    expect(parsedJson.source_key).toBe('wb_7681a6fc.team_tasks');

    const rewrites = extractBundledCollectionRewrites(hydrated);
    expect(rewrites).toEqual([{ sourceKey: 'wb_7681a6fc.team_tasks', slug: 'team_tasks' }]);

    const dir = await makeTempDir('seed-col-rewrite-');
    await mkdir(join(dir, 'components'), { recursive: true });
    await mkdir(join(dir, 'functions', 'sync'), { recursive: true });
    await mkdir(join(dir, 'collections'), { recursive: true });

    await writeFile(
      join(dir, 'collections', 'team_tasks.json'),
      hydrated['collections/team_tasks.json']!,
      'utf8',
    );
    await writeFile(
      join(dir, 'components', 'TasksSection.tsx'),
      `const COLLECTION = 'wb_7681a6fc.team_tasks';\nconst SHARED = 'org.shared';\nconst OTHER = 'wb_other999.team_tasks';\nconst NO_PARTIAL = 'wb_7681a6fc.team_tasks_extra';\n`,
      'utf8',
    );
    await writeFile(
      join(dir, 'functions', 'sync', 'index.ts'),
      `export const col = "wb_7681a6fc.team_tasks";\n`,
      'utf8',
    );
    await writeFile(
      join(dir, 'meta.json'),
      JSON.stringify({ id: 'copy', datasets: ['wb_7681a6fc.team_tasks', 'org.shared'] }),
      'utf8',
    );

    const changed = await rewriteBundledCollectionRefsInDir(dir, rewrites);
    expect(changed).toBe(true);

    const tasksTsx = await readFile(join(dir, 'components', 'TasksSection.tsx'), 'utf8');
    expect(tasksTsx).toContain(`const COLLECTION = 'team_tasks';`);
    expect(tasksTsx).toContain(`const SHARED = 'org.shared';`);
    expect(tasksTsx).toContain(`const OTHER = 'wb_other999.team_tasks';`);
    expect(tasksTsx).toContain(`const NO_PARTIAL = 'wb_7681a6fc.team_tasks_extra';`);

    const fnTs = await readFile(join(dir, 'functions', 'sync', 'index.ts'), 'utf8');
    expect(fnTs).toBe(`export const col = "team_tasks";\n`);

    const metaJson = await readFile(join(dir, 'meta.json'), 'utf8');
    expect(JSON.parse(metaJson)).toEqual({ id: 'copy', datasets: ['team_tasks', 'org.shared'] });

    // collections/team_tasks.json itself must keep source_key untouched
    const colJsonAfter = await readFile(join(dir, 'collections', 'team_tasks.json'), 'utf8');
    expect(JSON.parse(colJsonAfter).source_key).toBe('wb_7681a6fc.team_tasks');

    // quotedOnly mode for minified prebuilt JS bundles
    const jsRes = rewriteBundledCollectionRefsInText(
      `var c="wb_7681a6fc.team_tasks",d='wb_7681a6fc.team_tasks',e=wb_7681a6fc.team_tasks;`,
      rewrites,
      { quotedOnly: true },
    );
    expect(jsRes.changed).toBe(true);
    expect(jsRes.content).toBe(`var c="team_tasks",d='team_tasks',e=wb_7681a6fc.team_tasks;`);
  });
});

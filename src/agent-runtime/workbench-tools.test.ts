import { describe, expect, it, vi } from 'vitest';
import { buildWorkbenchBuildTools, formatWorkbenchLiveContext } from './workbench-tools.mjs';

describe('workbench-build agent tools', () => {
  it('registers all 11 dedicated workbench tools and forwards structured host operations', async () => {
    const invoke = vi.fn(async (operation: Record<string, unknown>) => ({ ok: true, echoed: operation.type }));
    const tools = buildWorkbenchBuildTools(invoke);
    expect(tools.map((tool) => tool.name)).toEqual([
      'workbench_create_app',
      'workbench_inspect',
      'workbench_write_staging',
      'workbench_verify',
      'workbench_publish',
      'workbench_git_log',
      'workbench_git_diff',
      'workbench_git_revert',
      'workbench_list_attachment',
      'workbench_read_attachment',
      'workbench_preview_dataset',
    ]);

    const previewTool = tools.find((tool) => tool.name === 'workbench_preview_dataset')!;
    await previewTool.execute(
      'call-preview',
      { datasetId: 'mes.work_orders', limit: 3 },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenCalledWith(
      { type: 'dataset.preview', datasetId: 'mes.work_orders', limit: 3 },
      undefined,
    );

    const createTool = tools.find((tool) => tool.name === 'workbench_create_app')!;
    const createResult = await createTool.execute(
      'call-1',
      { id: 'quality-daily', name: '质量日报', template: 'data-dashboard' },
      undefined,
      undefined,
      {} as never,
    );
    expect(invoke).toHaveBeenCalledWith(
      { type: 'app.create', id: 'quality-daily', name: '质量日报', template: 'data-dashboard' },
      undefined,
    );
    expect(createResult.details).toEqual({ ok: true, echoed: 'app.create' });

    const verifyTool = tools.find((tool) => tool.name === 'workbench_verify')!;
    await verifyTool.execute('call-2', { appId: 'quality-daily' }, undefined, undefined, {} as never);
    expect(invoke).toHaveBeenLastCalledWith(
      { type: 'app.verify', appId: 'quality-daily', target: 'staging', runTypecheck: true },
      undefined,
    );
  });

  it('formats live workbench context with DDL, masked samples, commits, runtime error, and catalogs', () => {
    const markdown = formatWorkbenchLiveContext({
      manifest: {
        activeAppId: 'quality-daily',
        apps: [{ id: 'quality-daily', name: '质量日报' }],
      },
      app: {
        appId: 'quality-daily',
        files: { 'App.tsx': 'export default function App() {}', 'schema.ts': 'export default {}' },
        ddl: ['CREATE TABLE notes (id TEXT PRIMARY KEY, body TEXT)'],
        samples: { notes: [{ id: '1', body: 'ok', phone: '138****8000' }] },
        commits: [{ oid: 'abcdef1234567890', message: 'feat(quality-daily): init\n\nbody' }],
        lastRuntimeError: {
          message: 'TypeError: Cannot read properties of undefined',
          stack: 'at App.tsx:12',
          timestamp: '2026-11-26T00:00:00Z',
        },
      },
      dataCatalogMd: '# Enterprise Data Catalog\n## mes.work_orders',
      uiCatalogMd: '# UI Primitives\n- WorkbenchPage',
    });

    expect(markdown).toContain('quality-daily (质量日报)');
    expect(markdown).toContain('CREATE TABLE notes');
    expect(markdown).toContain('138****8000');
    expect(markdown).toContain('abcdef1 feat(quality-daily): init');
    expect(markdown).toContain('Cannot read properties of undefined');
    expect(markdown).toContain('mes.work_orders');
    expect(markdown).toContain('WorkbenchPage');
  });

  it('returns native image content for staged ZIP image reads only when model supports image input', async () => {
    const invoke = vi.fn(async () => ({
      kind: 'image',
      attachmentId: 'att_zip123456',
      path: 'assets/mockup.png',
      mimeType: 'image/png',
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      size: 68,
    }));

    const visionTools = buildWorkbenchBuildTools(invoke, { supportsImageInput: true });
    const visionRead = visionTools.find((tool) => tool.name === 'workbench_read_attachment')!;
    const visionRes = await visionRead.execute(
      'call-img-1',
      { attachmentId: 'att_zip123456', path: 'assets/mockup.png' },
      undefined,
      undefined,
      {} as never,
    );
    expect(visionRes.content).toHaveLength(2);
    expect(visionRes.content[1]).toEqual({
      type: 'image',
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      mimeType: 'image/png',
    });

    const textTools = buildWorkbenchBuildTools(invoke, { supportsImageInput: false });
    const textRead = textTools.find((tool) => tool.name === 'workbench_read_attachment')!;
    const textRes = await textRead.execute(
      'call-img-2',
      { attachmentId: 'att_zip123456', path: 'assets/mockup.png' },
      undefined,
      undefined,
      {} as never,
    );
    expect(textRes.content).toHaveLength(1);
    expect((textRes.content[0] as { text: string }).text).toContain('image_unsupported');
  });
});

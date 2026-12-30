import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalWorkbenchTemplatesStore } from './local-workbench-templates';

const ONE_PIXEL_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';

describe('LocalWorkbenchTemplatesStore', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      rmSync(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it('saves, versions, lists, increments use count, and deletes local personal templates', async () => {
    const root = mkdtempSync(join(tmpdir(), 'seed-local-tpl-'));
    dirs.push(root);
    const archiveSrc = join(root, 'sample.seedapp');
    writeFileSync(archiveSrc, Buffer.from('PK\x03\x04dummy'), 'binary');

    const store = new LocalWorkbenchTemplatesStore(() => root);
    const first = await store.save('org:acme', {
      sourceAppId: 'app-1',
      title: '每日巡检看板',
      description: '标准门店巡检结构',
      icon: 'layout-grid',
      archiveFilePath: archiveSrc,
      coverBase64: ONE_PIXEL_PNG_BASE64,
      publishedTreeHash: 'hash-v1',
      manifestSummary: {
        collections: [{ slug: 'checks', displayName: '巡检记录', fieldCount: 4, sampleRowCount: 3 }],
        playbooks: [],
        functions: [],
        datasets: [],
        capabilities: [],
        includeSampleData: true,
        sampleRowCount: 3,
      },
    });
    expect(first.source).toBe('local');
    expect(first.version).toBe(1);
    expect(first.coverUrl).toMatch(/^data:image\/png;base64,/);
    expect(first.includeSampleData).toBe(true);

    // Updating the same sourceAppId bumps version in place
    const second = await store.save('org:acme', {
      sourceAppId: 'app-1',
      title: '每日巡检看板 v2',
      description: '增加汇总卡片',
      icon: 'layout-grid',
      archiveFilePath: archiveSrc,
      publishedTreeHash: 'hash-v2',
      manifestSummary: first.manifestSummary,
    });
    expect(second.id).toBe(first.id);
    expect(second.version).toBe(2);

    await store.incrementUseCount('org:acme', first.id);
    const listed = await store.list('org:acme', '巡检');
    expect(listed).toHaveLength(1);
    expect(listed[0]?.useCount).toBe(1);
    expect(listed[0]?.title).toBe('每日巡检看板 v2');

    const removed = await store.remove('org:acme', first.id);
    expect(removed).toBe(true);
    expect(await store.list('org:acme')).toHaveLength(0);
  });

  it('persists multiple preview images, preserves existing refs on reorder, and updates coverUrl to index 0', async () => {
    const root = mkdtempSync(join(tmpdir(), 'seed-local-tpl-multi-'));
    dirs.push(root);
    const archiveSrc = join(root, 'multi.seedapp');
    writeFileSync(archiveSrc, Buffer.from('PK\x03\x04dummy'), 'binary');

    const store = new LocalWorkbenchTemplatesStore(() => root);
    const saved = await store.save('org:acme', {
      sourceAppId: 'app-multi',
      title: '多页驾驶舱',
      description: '含概览与详情两页',
      icon: 'layout-grid',
      archiveFilePath: archiveSrc,
      previewImages: [
        { kind: 'upload', base64: ONE_PIXEL_PNG_BASE64, mimeType: 'image/png' },
        { kind: 'upload', base64: ONE_PIXEL_PNG_BASE64, mimeType: 'image/png' },
      ],
      manifestSummary: {
        collections: [],
        playbooks: [],
        functions: [],
        datasets: [],
        capabilities: [],
        includeSampleData: false,
        sampleRowCount: 0,
      },
    });
    expect(saved.previewUrls).toHaveLength(2);
    expect(saved.previewImageRefs).toHaveLength(2);
    expect(saved.coverUrl).toBe(saved.previewUrls?.[0]);

    // Reorder: promote second image to cover via existing ref
    const reordered = await store.save('org:acme', {
      templateId: saved.id,
      sourceAppId: 'app-multi',
      title: '多页驾驶舱',
      description: '更换封面',
      icon: 'layout-grid',
      archiveFilePath: archiveSrc,
      previewImages: [
        { kind: 'existing', ref: saved.previewImageRefs![1]! },
        { kind: 'existing', ref: saved.previewImageRefs![0]! },
      ],
      manifestSummary: saved.manifestSummary,
    });
    expect(reordered.previewImageRefs).toEqual([saved.previewImageRefs![1], saved.previewImageRefs![0]]);
    expect(reordered.previewUrls).toHaveLength(2);
  });
});

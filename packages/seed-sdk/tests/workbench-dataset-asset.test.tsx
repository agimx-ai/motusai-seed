// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataCatalog } from '../src/workbench/contracts.js';
import { formatDataCatalogMarkdown } from '../src/workbench/runtime-docs.js';
import {
  fetchDatasetAsset,
  setWorkbenchBridgeTransport,
  useDatasetAsset,
} from '../src/workbench/sdk.js';

describe('workbench dataset asset SDK & catalog docs', () => {
  let blobSeq = 0;
  let createObjectURLMock: ReturnType<typeof vi.fn>;
  let revokeObjectURLMock: ReturnType<typeof vi.fn>;
  let origCreateObjectURL: typeof URL.createObjectURL;
  let origRevokeObjectURL: typeof URL.revokeObjectURL;

  beforeEach(() => {
    blobSeq = 0;
    origCreateObjectURL = URL.createObjectURL;
    origRevokeObjectURL = URL.revokeObjectURL;
    createObjectURLMock = vi.fn(() => `blob:test-asset-${++blobSeq}`);
    revokeObjectURLMock = vi.fn();
    URL.createObjectURL = createObjectURLMock as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeObjectURLMock as unknown as typeof URL.revokeObjectURL;
  });

  afterEach(() => {
    setWorkbenchBridgeTransport(null);
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  });

  it('fetchDatasetAsset decodes ArrayBuffer, Uint8Array, and base64 payloads into Blob URLs', async () => {
    const rawBytes = new TextEncoder().encode('%PDF-1.7\n');

    setWorkbenchBridgeTransport(async () => ({
      mime_type: 'application/pdf',
      filename: 'resume.pdf',
      size: rawBytes.byteLength,
      data: rawBytes.buffer,
    }));
    const fromAb = await fetchDatasetAsset('hr.resumes', 1, 'attachment_ref');
    expect(fromAb.url).toBe('blob:test-asset-1');
    expect(fromAb.mimeType).toBe('application/pdf');
    expect(fromAb.filename).toBe('resume.pdf');
    expect(fromAb.size).toBe(rawBytes.byteLength);
    fromAb.revoke();
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:test-asset-1');

    setWorkbenchBridgeTransport(async () => ({
      mime_type: 'image/png',
      filename: 'avatar.png',
      size: 4,
      data: new Uint8Array([137, 80, 78, 71]),
    }));
    const fromU8 = await fetchDatasetAsset('hr.resumes', 2, 'avatar');
    expect(fromU8.url).toBe('blob:test-asset-2');
    expect(fromU8.blob.type).toBe('image/png');

    setWorkbenchBridgeTransport(async () => ({
      mime_type: 'application/pdf',
      filename: 'fallback.pdf',
      size: rawBytes.byteLength,
      data_base64: Buffer.from(rawBytes).toString('base64'),
    }));
    const fromB64 = await fetchDatasetAsset('hr.resumes', 3, 'attachment_ref');
    expect(fromB64.url).toBe('blob:test-asset-3');
  });

  it('useDatasetAsset loads, revokes old URLs on param change, drops stale out-of-order responses, and cleans up on unmount', async () => {
    const pendingByRecord = new Map<number, (val: unknown) => void>();
    const transport = vi.fn(
      (req) =>
        new Promise((resolve) => {
          if (req.type === 'dataset.asset.read') {
            pendingByRecord.set(Number(req.recordId), resolve);
          }
        }),
    );
    setWorkbenchBridgeTransport(transport);

    const { result, rerender, unmount } = renderHook(
      ({ recordId, enabled }: { recordId: number | null; enabled: boolean }) =>
        useDatasetAsset('hr.resumes', recordId, 'attachment_ref', { enabled }),
      { initialProps: { recordId: null as number | null, enabled: true } },
    );

    expect(transport).not.toHaveBeenCalled();
    expect(result.current.loading).toBe(false);
    expect(result.current.url).toBeNull();

    rerender({ recordId: 101, enabled: false });
    expect(transport).not.toHaveBeenCalled();

    // Start request 1 for record 101
    rerender({ recordId: 101, enabled: true });
    expect(transport).toHaveBeenCalledTimes(1);

    // Switch quickly to record 202 before 101 resolves -> 101 becomes stale
    rerender({ recordId: 202, enabled: true });
    expect(transport).toHaveBeenCalledTimes(2);

    // Resolve record 202 first (asset-1)
    await act(async () => {
      pendingByRecord.get(202)?.({
        mime_type: 'application/pdf',
        filename: 'r202.pdf',
        size: 8,
        data: new Uint8Array([1, 2, 3, 4]).buffer,
      });
      await Promise.resolve();
    });
    await waitFor(() => expect(result.current.url).toBe('blob:test-asset-1'));
    expect(result.current.filename).toBe('r202.pdf');

    // Now resolve stale record 101 (asset-2) -> immediately revoked and ignored
    await act(async () => {
      pendingByRecord.get(101)?.({
        mime_type: 'application/pdf',
        filename: 'r101.pdf',
        size: 8,
        data: new Uint8Array([5, 6, 7, 8]).buffer,
      });
      await Promise.resolve();
    });
    expect(result.current.url).toBe('blob:test-asset-1');
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:test-asset-2');

    // Unmount revokes active URL
    unmount();
    expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:test-asset-1');
  });

  it('formatDataCatalogMarkdown documents primary_key and useDatasetAsset usage for asset fields', () => {
    const catalog: DataCatalog = {
      schema_version: 1,
      factory_id: 'demo',
      factory_name: 'Demo Factory',
      generated_at: '2026-12-08T00:00:00Z',
      datasets: [
        {
          dataset_id: 'hr.resumes',
          display_name: '招聘简历库',
          description: '',
          primary_key: 'id',
          fields: [
            { name: 'id', label: 'ID', type: 'number', filterable: true, sortable: true, nullable: false, masked: false },
            {
              name: 'attachment_ref',
              label: '简历原件',
              type: 'string',
              filterable: false,
              sortable: false,
              nullable: true,
              masked: false,
              asset: { allowed_mime_types: ['application/pdf', 'image/png'], max_bytes: 20 * 1024 * 1024 },
            },
          ],
          operations: ['read'],
          cache_policy: { kind: 'no_store' },
          max_page_size: 100,
        },
      ],
    };

    const md = formatDataCatalogMarkdown(catalog);
    expect(md).toContain('- 主键字段：`id`');
    expect(md).toContain(
      "附件资产（允许 application/pdf, image/png，请通过 useDatasetAsset('hr.resumes', row.id, 'attachment_ref') 获取受控预览/下载 Blob URL）",
    );
  });
});

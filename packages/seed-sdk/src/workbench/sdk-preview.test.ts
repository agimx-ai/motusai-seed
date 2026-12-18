// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  previewAsset,
  resetWorkbenchSdkRuntimeStateForTest,
  setWorkbenchBridgeTransport,
} from './sdk';

describe('previewAsset SDK bridge & callbacks', () => {
  afterEach(() => {
    resetWorkbenchSdkRuntimeStateForTest();
    setWorkbenchBridgeTransport(null);
  });

  it('normalizes single & multi items, serializes blobs, handles action round-trips via Electron message & Web CustomEvent', async () => {
    const sent: Array<Record<string, unknown>> = [];
    setWorkbenchBridgeTransport(async (req) => {
      sent.push(req as Record<string, unknown>);
      return { ok: true };
    });

    const onAction = vi.fn(async (actionId: string, ctx) => {
      if (actionId === 'jump') {
        await ctx.setIndex(1);
      }
    });
    const onIndexChange = vi.fn();
    const onClose = vi.fn();

    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const handle = await previewAsset(
      [
        {
          kind: 'blob',
          blob: pdfBytes,
          filename: 'contract.pdf',
          mimeType: 'application/pdf',
          title: '采购合同',
        },
        {
          kind: 'file',
          fileId: 'file_001',
          filename: 'appendix.xlsx',
        },
      ],
      {
        watermark: '张三 内部审批',
        allowDownload: false,
        actions: [{ id: 'jump', label: '跳至附件二', variant: 'primary' }],
        onAction,
        onIndexChange,
        onClose,
      },
    );

    const openReq = sent[0]!;
    expect(openReq.type).toBe('ui.preview_asset');
    expect(openReq.sessionId).toBe(handle.sessionId);
    expect(openReq.watermark).toBe('张三 内部审批');
    expect(openReq.allowDownload).toBe(false);
    expect(openReq.hasActionHandler).toBe(true);
    expect((openReq.items as Array<Record<string, unknown>>)[0]!.kind).toBe('blob');
    expect((openReq.items as Array<Record<string, unknown>>)[0]!.data).toBeInstanceOf(ArrayBuffer);

    // Electron style window message (no bridgeToken)
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          channel: 'seed-workbench:preview-event',
          sessionId: handle.sessionId,
          event: 'action',
          actionId: 'jump',
          index: 0,
          callId: 'call-1',
        },
      }),
    );

    await vi.waitFor(() => {
      expect(sent.some((r) => r.type === 'ui.preview_asset.action_result' && r.callId === 'call-1' && r.ok === true)).toBe(true);
    });
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(sent.some((r) => r.type === 'ui.preview_asset.control' && r.action === 'set_index' && r.index === 1)).toBe(true);

    // Forged message WITH bridgeToken on window.message must be ignored
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          channel: 'seed-workbench:preview-event',
          bridgeToken: 'forged',
          sessionId: handle.sessionId,
          event: 'index_changed',
          index: 1,
        },
      }),
    );
    expect(onIndexChange).not.toHaveBeenCalled();

    // Valid Edge Web CustomEvent from sandbox.html
    window.dispatchEvent(
      new CustomEvent('seed-workbench:preview-event', {
        detail: {
          channel: 'seed-workbench:preview-event',
          sessionId: handle.sessionId,
          event: 'index_changed',
          index: 1,
        },
      }),
    );
    expect(onIndexChange).toHaveBeenCalledWith(1);

    await handle.close();
    expect(sent.some((r) => r.type === 'ui.preview_asset.control' && r.action === 'close')).toBe(true);

    window.dispatchEvent(
      new CustomEvent('seed-workbench:preview-event', {
        detail: {
          channel: 'seed-workbench:preview-event',
          sessionId: handle.sessionId,
          event: 'closed',
          index: 1,
        },
      }),
    );
    await handle.closed;
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('rejects blob payloads larger than 50 MB', async () => {
    setWorkbenchBridgeTransport(async () => ({ ok: true }));
    const huge = new Blob([new Uint8Array(10)]);
    Object.defineProperty(huge, 'size', { value: 51 * 1024 * 1024 });

    await expect(
      previewAsset({ kind: 'blob', blob: huge, filename: 'huge.pdf' }),
    ).rejects.toThrow(/50 MB/);
  });
});

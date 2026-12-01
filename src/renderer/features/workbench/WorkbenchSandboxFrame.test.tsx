// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetWorkbenchSandboxHtmlCache, WorkbenchSandboxFrame } from './WorkbenchSandboxFrame';

describe('WorkbenchSandboxFrame in-process srcDoc sandbox', () => {
  afterEach(() => {
    cleanup();
    resetWorkbenchSandboxHtmlCache();
    vi.unstubAllGlobals();
  });

  it('fetches sandbox HTML, mounts cross-origin srcDoc without overlays, and bridges null-origin RPC via *', async () => {
    const html = '<!doctype html><html><body><script type="module" src="seed-workbench://sandbox/bootstrap.js"></script></body></html>';
    const fetchMock = vi.fn().mockResolvedValue(new Response(html, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const kvGet = vi.fn().mockResolvedValue({ ok: true, value: 'saved' });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: kvGet,
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const { container } = render(
      <WorkbenchSandboxFrame
        appId="demo-app"
        bundle={null}
        resolvedTheme="light"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    await waitFor(() => {
      const frame = container.querySelector('iframe');
      expect(frame).not.toBeNull();
    });

    expect(fetchMock).toHaveBeenCalledWith('seed-workbench://sandbox/index.html');
    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe.getAttribute('srcdoc')).toBe(html);
    expect(iframe.getAttribute('src')).toBeNull();
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-downloads');
    expect(iframe.style.opacity).toBe('');
    expect(iframe.style.filter).toBe('');
    expect(iframe.style.transform).toBe('');

    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'null',
          source: fakeContentWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
    });

    const themeMsg = postMessage.mock.calls.find((call) => call[0]?.channel === 'seed-workbench:theme');
    expect(themeMsg?.[1]).toBe('*');

    const localeMsg = postMessage.mock.calls.find((call) => call[0]?.channel === 'seed-workbench:locale');
    expect(localeMsg?.[0]).toEqual({ channel: 'seed-workbench:locale', locale: expect.any(String) });
    expect(localeMsg?.[1]).toBe('*');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'null',
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-1',
            request: { type: 'kv.get', key: 'draft' },
          },
        }),
      );
    });

    await waitFor(() => {
      const rpcReply = postMessage.mock.calls.find((call) => call[0]?.channel === 'seed-workbench:rpc-response');
      expect(rpcReply).toEqual([
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'req-1',
          ok: true,
          result: { ok: true, value: 'saved' },
        },
        '*',
      ]);
    });
  });

  it('falls back to sandbox URL when HTML fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const { container } = render(
      <WorkbenchSandboxFrame
        appId="demo-app"
        bundle={null}
        resolvedTheme="light"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    await waitFor(() => {
      const frame = container.querySelector('iframe');
      expect(frame).not.toBeNull();
    });

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe.getAttribute('src')).toBe('seed-workbench://sandbox/index.html');
    expect(iframe.getAttribute('srcdoc')).toBeNull();
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-downloads allow-same-origin');
  });
});

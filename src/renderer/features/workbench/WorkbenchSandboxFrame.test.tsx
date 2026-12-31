// @vitest-environment jsdom
import { SearchInput, TooltipProvider } from '@motus-ai/seed-sdk/react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../i18n/resources';
import type { WorkbenchCanvasSelection } from './workbench-canvas-context';
import { WorkbenchSandboxFrame } from './WorkbenchSandboxFrame';
import { workbenchSidebar } from './workbench-sidebar-store';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const SANDBOX_OPAQUE_ORIGIN = 'null';
const SANDBOX_TARGET_ORIGIN = '*';

describe('WorkbenchSandboxFrame protocol sandbox', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    workbenchSidebar.resetForTest();
  });

  it('mounts srcDoc opaque sandbox without overlays, rejects non-opaque or foreign-source messages, and bridges RPC', async () => {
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

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe).not.toBeNull();
    expect(iframe.getAttribute('src')).toBeNull();
    const srcDoc = iframe.getAttribute('srcdoc') ?? '';
    expect(srcDoc).toContain('<script type="importmap">');
    expect(srcDoc).toContain('seed-workbench://sandbox/bootstrap.js');
    expect(iframe.getAttribute('sandbox')).toBe('allow-scripts allow-forms allow-downloads allow-popups');
    expect(iframe.style.opacity).toBe('');
    expect(iframe.style.filter).toBe('');
    expect(iframe.style.transform).toBe('');

    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    const otherWindow = { postMessage: vi.fn() } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    // Ignore messages from non-opaque origins or different Window sources
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'https://evil.example',
          source: fakeContentWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: 'seed-workbench://sandbox',
          source: fakeContentWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: otherWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
    });
    expect(postMessage).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
    });

    const themeMsg = postMessage.mock.calls.find((call) => call[0]?.channel === 'seed-workbench:theme');
    expect(themeMsg?.[1]).toBe(SANDBOX_TARGET_ORIGIN);

    const localeMsg = postMessage.mock.calls.find((call) => call[0]?.channel === 'seed-workbench:locale');
    expect(localeMsg?.[0]).toEqual({ channel: 'seed-workbench:locale', locale: expect.any(String) });
    expect(localeMsg?.[1]).toBe(SANDBOX_TARGET_ORIGIN);

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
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
        SANDBOX_TARGET_ORIGIN,
      ]);
    });
  });

  it('pauses sandbox picking while a comment capsule is active and resumes on close or removal', async () => {
    const html = '<!doctype html><html><body></body></html>';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(html, { status: 200 })));
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: vi.fn().mockResolvedValue(undefined),
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
      },
    });

    const i18n = i18next.createInstance();
    await i18n.init({
      lng: 'zh-CN',
      defaultNS: 'app',
      fallbackLng: 'zh-CN',
      resources: seedI18nResources,
      interpolation: { escapeValue: false },
    });

    const sampleSelection: WorkbenchCanvasSelection = {
      id: 'sel-1',
      mode: 'element',
      selector: '#submit-btn',
      tagName: 'button',
      textSnippet: '提交',
      className: 'btn-primary',
      htmlSnippet: '<button id="submit-btn">提交</button>',
      label: '提交按钮',
      rect: { x: 40, y: 60, width: 120, height: 36, viewportWidth: 1200, viewportHeight: 800 },
      anchor: { x: 80, y: 78 },
      visible: true,
    };

    const onActiveSelectionChange = vi.fn();
    const onUpdateSelectionComment = vi.fn();
    const onRemoveSelection = vi.fn();

    const makeElement = (
      selections: WorkbenchCanvasSelection[],
      activeSelectionId: string | null,
    ) => (
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchSandboxFrame
            appId="demo-app"
            bundle={null}
            resolvedTheme="light"
            selectMode={true}
            canvasSelections={selections}
            activeSelectionId={activeSelectionId}
            onActiveSelectionChange={onActiveSelectionChange}
            onUpdateSelectionComment={onUpdateSelectionComment}
            onRemoveSelection={onRemoveSelection}
            onRuntimeError={vi.fn()}
            onRequestAutoFix={vi.fn()}
            onRequestRollback={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>
    );

    const { container, rerender } = render(makeElement([sampleSelection], null));

    await waitFor(() => {
      expect(container.querySelector('iframe')).not.toBeNull();
    });

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
    });

    const getSelectModeMessages = () =>
      postMessage.mock.calls
        .map((call) => call[0])
        .filter((msg) => msg?.channel === 'seed-workbench:select-mode')
        .map((msg) => Boolean(msg.enabled));

    expect(getSelectModeMessages()).toEqual([true]);
    expect(container.querySelector('[data-canvas-comment-backdrop="true"]')).toBeNull();

    // Opening a comment capsule pauses picking
    rerender(makeElement([sampleSelection], 'sel-1'));
    expect(getSelectModeMessages()).toEqual([true, false]);
    const backdrop = container.querySelector('[data-canvas-comment-backdrop="true"]');
    expect(backdrop).not.toBeNull();

    // Clicking outside the comment capsule saves comment and asks parent to close active selection
    fireEvent.click(backdrop!);
    expect(onUpdateSelectionComment).toHaveBeenCalledWith('sel-1', '');
    expect(onActiveSelectionChange).toHaveBeenCalledWith(null);

    // Clearing activeSelectionId resumes picking
    rerender(makeElement([sampleSelection], null));
    expect(getSelectModeMessages()).toEqual([true, false, true]);

    // Re-opening pauses picking, and deleting the selection resumes immediately even if activeSelectionId clears slightly after
    rerender(makeElement([sampleSelection], 'sel-1'));
    expect(getSelectModeMessages()).toEqual([true, false, true, false]);
    rerender(makeElement([], 'sel-1'));
    expect(getSelectModeMessages()).toEqual([true, false, true, false, true]);
  });

  it('keeps newly mounted iframe hidden with opacity-0 until dark theme & bundle mount to prevent cold-start white flash', async () => {
    const html = '<!doctype html><html><body><script type="module" src="seed-workbench://sandbox/bootstrap.js"></script></body></html>';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(html, { status: 200 })));
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCopilotSync: vi.fn().mockResolvedValue(undefined) },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const { container } = render(
      <WorkbenchSandboxFrame
        appId="app-kanban"
        bundle={{
          appId: 'app-kanban',
          bundleHash: 'hash-kanban-1',
          bundleJs: '',
          appCss: '',
          updatedAt: '2026-12-01T10:00:00Z',
          source: 'published',
        }}
        resolvedTheme="dark"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('iframe')).not.toBeNull();
    });

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    expect(iframe.className).toContain('opacity-0');
    expect(iframe.className).toContain('bg-[var(--seed-canvas-bg)]');
    expect(iframe.style.opacity).toBe('');
    expect(iframe.getAttribute('src')).toBeNull();
    expect(iframe.getAttribute('srcdoc')).toContain('seed-workbench://sandbox/bootstrap.js');

    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
    });

    expect(iframe.className).toContain('opacity-0');
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'seed-workbench:theme', theme: 'dark' }),
      SANDBOX_TARGET_ORIGIN,
    );
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'seed-workbench:load', appId: 'app-kanban', bundleHash: 'hash-kanban-1' }),
      SANDBOX_TARGET_ORIGIN,
    );

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:mounted',
            appId: 'app-kanban',
            bundleHash: 'hash-kanban-1',
            source: 'published',
          },
        }),
      );
    });

    expect(iframe.className).toContain('opacity-100');
    expect(iframe.className).not.toContain('opacity-0');
    expect(iframe.style.opacity).toBe('');
  });

  it('forwards inline error details and persists app.runtime_error when auto-fix action is triggered', async () => {
    const html = '<!doctype html><html><body><div id="root"></div></body></html>';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(html, { status: 200 })));
    const workbenchCall = vi.fn().mockResolvedValue({});
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
        workbenchCall,
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const onRequestAutoFix = vi.fn();
    const { container } = render(
      <WorkbenchSandboxFrame
        appId="app-bom"
        bundle={{
          appId: 'app-bom',
          bundleHash: 'hash-bom-1',
          bundleJs: '',
          appCss: '',
          updatedAt: '2026-12-02T00:00:00Z',
          source: 'staging',
        }}
        resolvedTheme="light"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={onRequestAutoFix}
        onRequestRollback={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('iframe')).not.toBeNull();
    });
    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const fakeContentWindow = { postMessage: vi.fn() } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:action',
            action: 'auto-fix',
            appId: 'app-bom',
            source: 'staging',
            error: {
              message: 'rows.filter is not a function',
              stack: 'TypeError: rows.filter is not a function\n    at BomTable (App.tsx:24:18)',
            },
          },
        }),
      );
    });

    expect(workbenchCall).toHaveBeenCalledWith({
      type: 'app.runtime_error',
      appId: 'app-bom',
      message: 'rows.filter is not a function',
      stack: 'TypeError: rows.filter is not a function\n    at BomTable (App.tsx:24:18)',
    });
    expect(onRequestAutoFix).toHaveBeenCalledWith('app-bom', {
      message: 'rows.filter is not a function',
      stack: 'TypeError: rows.filter is not a function\n    at BomTable (App.tsx:24:18)',
      source: 'staging',
    });
  });

  it('renders SearchInput standalone mode with flex container so search icon never overlaps input text', () => {
    const onChange = vi.fn();
    const { container, getByRole } = render(
      <SearchInput value="精油" onChange={onChange} placeholder="搜索 SKU" clearLabel="清除" />,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('flex');
    expect(root.className).toContain('items-center');
    const input = getByRole('searchbox') as HTMLInputElement;
    expect(input.className).toContain('flex-1');
    expect(input.className).not.toContain('pl-9');
    const clearBtn = getByRole('button', { name: '清除' });
    fireEvent.click(clearBtn);
    expect(onChange).toHaveBeenCalledWith('');
  });

  it('forwards workbench.page_inspect_request to sandbox, collects RPC failures, and returns frameRect & occlusion metadata', async () => {
    const html = '<!doctype html><html><body><div id="root"></div></body></html>';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(html, { status: 200 })));

    let subscriber: ((event: Record<string, unknown>) => void) | null = null;
    const workbenchPageInspectResult = vi.fn().mockResolvedValue({ ok: true });
    const workbenchCall = vi.fn().mockRejectedValue(new Error('Dataset query unauthorized'));

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
        workbenchPageInspectResult,
        subscribe(fn: (event: Record<string, unknown>) => void) {
          subscriber = fn;
          return () => {
            subscriber = null;
          };
        },
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const floatingCard = document.createElement('div');
    floatingCard.setAttribute('data-slot', 'workbench-copilot-surface');
    floatingCard.setAttribute('data-state', 'open');
    floatingCard.getBoundingClientRect = () =>
      ({ left: 600, top: 380, right: 960, bottom: 740, width: 360, height: 360, x: 600, y: 380, toJSON() {} }) as DOMRect;
    document.body.appendChild(floatingCard);

    try {
      const { container } = render(
        <WorkbenchSandboxFrame
          appId="app-inspect"
          bundle={null}
          resolvedTheme="light"
          onRuntimeError={vi.fn()}
          onRequestAutoFix={vi.fn()}
          onRequestRollback={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(container.querySelector('iframe')).not.toBeNull();
        expect(subscriber).not.toBeNull();
      });

      const iframe = container.querySelector('iframe') as HTMLIFrameElement;
      const fakeContentWindow = { postMessage: vi.fn() } as unknown as Window;
      Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });
      iframe.getBoundingClientRect = () =>
        ({ left: 120, top: 48, right: 980, bottom: 760, width: 860, height: 712, x: 120, y: 48, toJSON() {} }) as DOMRect;

      // Record a failed RPC request inside the sandbox
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: SANDBOX_OPAQUE_ORIGIN,
            source: fakeContentWindow,
            data: {
              channel: 'seed-workbench:rpc-request',
              requestId: 'rpc-err-1',
              request: { type: 'dataset.query', datasetId: 'oms.inventory' },
            },
          }),
        );
        await Promise.resolve();
      });

      // Dispatch host page inspection request
      act(() => {
        subscriber?.({
          type: 'workbench.page_inspect_request',
          requestId: 'inspect-req-1',
          appId: 'app-inspect',
          selector: '#chart-panel',
        });
      });

      expect((fakeContentWindow.postMessage as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:page-inspect-request',
          requestId: 'inspect-req-1',
          includeVisual: false,
          selector: '#chart-panel',
        },
        SANDBOX_TARGET_ORIGIN,
      );

      // Sandbox posts inspection snapshot back
      const mockSnapshot = { appId: 'app-inspect', theme: 'light' };
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: SANDBOX_OPAQUE_ORIGIN,
            source: fakeContentWindow,
            data: {
              channel: 'seed-workbench:page-inspect-result',
              requestId: 'inspect-req-1',
              ok: true,
              snapshot: mockSnapshot,
            },
          }),
        );
      });

      expect(workbenchPageInspectResult).toHaveBeenCalledTimes(1);
      const callArg = workbenchPageInspectResult.mock.calls[0]?.[0] as {
        requestId: string;
        ok: boolean;
        result: {
          snapshot: unknown;
          frameRect: { x: number; y: number; width: number; height: number };
          occludedByFloatingAssistant: boolean;
          rpcErrors: Array<{ type: string; target?: string; message: string }>;
        };
      };
      expect(callArg.requestId).toBe('inspect-req-1');
      expect(callArg.ok).toBe(true);
      expect(callArg.result.snapshot).toEqual(mockSnapshot);
      expect(callArg.result.frameRect).toEqual({ x: 120, y: 48, width: 860, height: 712 });
      expect(callArg.result.occludedByFloatingAssistant).toBe(true);
      expect(callArg.result.rpcErrors).toHaveLength(1);
      expect(callArg.result.rpcErrors[0]).toMatchObject({
        type: 'dataset.query',
        target: 'oms.inventory',
        message: 'Dataset query unauthorized',
      });

      // Visual inspect keeps the floating surface untouched (zero flicker) and forwards visualMirror to host
      workbenchPageInspectResult.mockClear();
      (fakeContentWindow.postMessage as ReturnType<typeof vi.fn>).mockClear();

      act(() => {
        subscriber?.({
          type: 'workbench.page_inspect_request',
          requestId: 'inspect-vis-2',
          appId: 'app-inspect',
          includeVisual: true,
          selector: '#bottom-chart',
        });
      });

      expect(floatingCard.style.visibility).toBe('');
      expect((fakeContentWindow.postMessage as ReturnType<typeof vi.fn>)).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:page-inspect-request',
          requestId: 'inspect-vis-2',
          includeVisual: true,
          selector: '#bottom-chart',
        },
        SANDBOX_TARGET_ORIGIN,
      );

      const mockMirror = {
        lang: 'zh-CN',
        htmlClass: 'dark',
        htmlStyle: '--background: #09090b;',
        bgColor: 'rgb(9, 9, 11)',
        width: 860,
        height: 712,
        scrollX: 0,
        scrollY: 180,
        scrolledToTarget: true,
        headStyles: [],
        rootHtml: '<div id="root">ok</div>',
        portalHtmls: [],
      };
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: SANDBOX_OPAQUE_ORIGIN,
            source: fakeContentWindow,
            data: {
              channel: 'seed-workbench:page-inspect-result',
              requestId: 'inspect-vis-2',
              ok: true,
              snapshot: mockSnapshot,
              visualMirror: mockMirror,
            },
          }),
        );
      });

      expect(floatingCard.style.visibility).toBe('');
      expect(workbenchPageInspectResult).toHaveBeenCalledTimes(1);
      expect(workbenchPageInspectResult.mock.calls[0]?.[0]).toMatchObject({
        requestId: 'inspect-vis-2',
        ok: true,
        result: {
          snapshot: mockSnapshot,
          visualMirror: mockMirror,
          occludedByFloatingAssistant: true,
        },
      });
    } finally {
      floatingCard.remove();
    }
  });

  it('sends visibility updates, suppresses foreground overlays/shortcuts when inactive, and still handles RPC and copilot actions for its own appId', async () => {
    const html = '<!doctype html><html><body><div id="root"></div></body></html>';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(html, { status: 200 })));

    let subscriber: ((event: Record<string, unknown>) => void) | null = null;
    const workbenchCall = vi.fn().mockResolvedValue({ ok: true, value: 'bg-value' });
    const workbenchCopilotActionResult = vi.fn().mockResolvedValue({ ok: true });
    const workbenchPageInspectResult = vi.fn().mockResolvedValue({ ok: true });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
        workbenchCopilotActionResult,
        workbenchPageInspectResult,
        subscribe(fn: (event: Record<string, unknown>) => void) {
          subscriber = fn;
          return () => {
            subscriber = null;
          };
        },
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const floatingCard = document.createElement('div');
    floatingCard.setAttribute('data-slot', 'workbench-copilot-surface');
    floatingCard.getBoundingClientRect = () =>
      ({ left: 600, top: 380, right: 960, bottom: 740, width: 360, height: 360, x: 600, y: 380, toJSON() {} }) as DOMRect;
    document.body.appendChild(floatingCard);

    const onElementSelected = vi.fn();
    const onShortcutKeyDown = vi.fn();
    window.addEventListener('seed:workbench-shortcut-keydown', onShortcutKeyDown);

    try {
      const { container, rerender } = render(
        <WorkbenchSandboxFrame
          appId="app-bg"
          active={false}
          bundle={null}
          resolvedTheme="light"
          selectMode={true}
          onElementSelected={onElementSelected}
          onRuntimeError={vi.fn()}
          onRequestAutoFix={vi.fn()}
          onRequestRollback={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(container.querySelector('iframe')).not.toBeNull();
        expect(subscriber).not.toBeNull();
      });

      const iframe = container.querySelector('iframe') as HTMLIFrameElement;
      const postMessage = vi.fn();
      const fakeContentWindow = { postMessage } as unknown as Window;
      Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });
      iframe.getBoundingClientRect = () =>
        ({ left: 120, top: 48, right: 980, bottom: 760, width: 860, height: 712, x: 120, y: 48, toJSON() {} }) as DOMRect;

      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: SANDBOX_OPAQUE_ORIGIN,
            source: fakeContentWindow,
            data: { channel: 'seed-workbench:ready' },
          }),
        );
      });

      expect(postMessage).toHaveBeenCalledWith(
        { channel: 'seed-workbench:visibility', visible: false },
        SANDBOX_TARGET_ORIGIN,
      );
      expect(postMessage).toHaveBeenCalledWith(
        { channel: 'seed-workbench:select-mode', enabled: false },
        SANDBOX_TARGET_ORIGIN,
      );

      // Foreground-only events must be suppressed while inactive
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: SANDBOX_OPAQUE_ORIGIN,
            source: fakeContentWindow,
            data: { channel: 'seed-workbench:shortcut', key: 'e', metaKey: true },
          }),
        );
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: SANDBOX_OPAQUE_ORIGIN,
            source: fakeContentWindow,
            data: {
              channel: 'seed-workbench:element-selected',
              selection: { selector: '#card', tagName: 'div', label: 'Card' },
            },
          }),
        );
      });
      expect(onShortcutKeyDown).not.toHaveBeenCalled();
      expect(onElementSelected).not.toHaveBeenCalled();

      // Background RPCs must continue to work for own appId
      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: SANDBOX_OPAQUE_ORIGIN,
            source: fakeContentWindow,
            data: {
              channel: 'seed-workbench:rpc-request',
              requestId: 'bg-rpc-1',
              request: { type: 'kv.get', key: 'pollState' },
            },
          }),
        );
        await Promise.resolve();
      });
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'kv.get',
        appId: 'app-bg',
        key: 'pollState',
      });
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'bg-rpc-1',
          ok: true,
          result: { ok: true, value: 'bg-value' },
        },
        SANDBOX_TARGET_ORIGIN,
      );

      // Background copilot action routes only to matching appId
      act(() => {
        subscriber?.({
          type: 'workbench.copilot_action_request',
          requestId: 'act-other',
          appId: 'app-other',
          action: 'refresh',
          args: {},
        });
        subscriber?.({
          type: 'workbench.copilot_action_request',
          requestId: 'act-bg-1',
          appId: 'app-bg',
          action: 'syncNow',
          args: { force: true },
        });
      });
      expect(postMessage).not.toHaveBeenCalledWith(
        expect.objectContaining({ requestId: 'act-other' }),
        SANDBOX_TARGET_ORIGIN,
      );
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:copilot-action-invoke',
          requestId: 'act-bg-1',
          name: 'syncNow',
          args: { force: true },
        },
        SANDBOX_TARGET_ORIGIN,
      );

      // Background page_inspect_request does not falsely claim occlusion from active floating copilot
      act(() => {
        subscriber?.({
          type: 'workbench.page_inspect_request',
          requestId: 'inspect-bg-1',
          appId: 'app-bg',
        });
      });
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: SANDBOX_OPAQUE_ORIGIN,
            source: fakeContentWindow,
            data: {
              channel: 'seed-workbench:page-inspect-result',
              requestId: 'inspect-bg-1',
              ok: true,
              snapshot: { appId: 'app-bg' },
            },
          }),
        );
      });
      expect(workbenchPageInspectResult).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: 'inspect-bg-1',
          ok: true,
          result: expect.objectContaining({
            occludedByFloatingAssistant: false,
          }),
        }),
      );

      // Switching back to active={true} notifies visibility: true and resumes select mode
      rerender(
        <WorkbenchSandboxFrame
          appId="app-bg"
          active={true}
          bundle={null}
          resolvedTheme="light"
          selectMode={true}
          onElementSelected={onElementSelected}
          onRuntimeError={vi.fn()}
          onRequestAutoFix={vi.fn()}
          onRequestRollback={vi.fn()}
        />,
      );
      expect(postMessage).toHaveBeenCalledWith(
        { channel: 'seed-workbench:visibility', visible: true },
        SANDBOX_TARGET_ORIGIN,
      );
      expect(postMessage).toHaveBeenCalledWith(
        { channel: 'seed-workbench:select-mode', enabled: true },
        SANDBOX_TARGET_ORIGIN,
      );

      // Keeping background running keeps sandbox visible while inactive, without enabling foreground select mode
      postMessage.mockClear();
      rerender(
        <WorkbenchSandboxFrame
          appId="app-bg"
          active={false}
          keepRunningInBackground={true}
          bundle={null}
          resolvedTheme="light"
          selectMode={true}
          onElementSelected={onElementSelected}
          onRuntimeError={vi.fn()}
          onRequestAutoFix={vi.fn()}
          onRequestRollback={vi.fn()}
        />,
      );
      expect(postMessage).toHaveBeenCalledWith(
        { channel: 'seed-workbench:select-mode', enabled: false },
        SANDBOX_TARGET_ORIGIN,
      );
      expect(postMessage).not.toHaveBeenCalledWith(
        { channel: 'seed-workbench:visibility', visible: false },
        SANDBOX_TARGET_ORIGIN,
      );
    } finally {
      window.removeEventListener('seed:workbench-shortcut-keydown', onShortcutKeyDown);
      floatingCard.remove();
    }
  });

  it('bridges sandbox pointerdown to a bubbling pointerdown on the iframe only when active', async () => {
    const html = '<!doctype html><html><body></body></html>';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(html, { status: 200 })));
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCopilotSync: vi.fn().mockResolvedValue(undefined) },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const { container, rerender } = render(
      <WorkbenchSandboxFrame
        appId="app-pointer"
        active={true}
        bundle={null}
        resolvedTheme="light"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('iframe')).not.toBeNull();
    });

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const fakeContentWindow = { postMessage: vi.fn() } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    const docPointerDownTargets: Array<EventTarget | null> = [];
    const onDocumentPointerDown = (event: Event) => {
      docPointerDownTargets.push(event.target);
    };
    document.addEventListener('pointerdown', onDocumentPointerDown);

    try {
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: SANDBOX_OPAQUE_ORIGIN,
            source: fakeContentWindow,
            data: { channel: 'seed-workbench:pointerdown' },
          }),
        );
      });

      expect(docPointerDownTargets).toEqual([iframe]);

      rerender(
        <WorkbenchSandboxFrame
          appId="app-pointer"
          active={false}
          bundle={null}
          resolvedTheme="light"
          onRuntimeError={vi.fn()}
          onRequestAutoFix={vi.fn()}
          onRequestRollback={vi.fn()}
        />,
      );

      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            origin: SANDBOX_OPAQUE_ORIGIN,
            source: fakeContentWindow,
            data: { channel: 'seed-workbench:pointerdown' },
          }),
        );
      });

      expect(docPointerDownTargets).toEqual([iframe]);
    } finally {
      document.removeEventListener('pointerdown', onDocumentPointerDown);
    }
  });

  it('re-posts seed-workbench:theme when themeRevision changes', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('<!doctype html><html><body></body></html>', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: vi.fn().mockResolvedValue({ ok: true }),
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const { container, rerender } = render(
      <WorkbenchSandboxFrame
        appId="theme-sync-app"
        bundle={null}
        resolvedTheme="light"
        themeRevision={1}
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
    });

    const initialCalls = postMessage.mock.calls.filter((call) => call[0]?.channel === 'seed-workbench:theme');
    expect(initialCalls.length).toBeGreaterThanOrEqual(1);

    rerender(
      <WorkbenchSandboxFrame
        appId="theme-sync-app"
        bundle={null}
        resolvedTheme="light"
        themeRevision={2}
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    const updatedCalls = postMessage.mock.calls.filter((call) => call[0]?.channel === 'seed-workbench:theme');
    expect(updatedCalls.length).toBeGreaterThan(initialCalls.length);
  });

  it('fetches and injects per-app workbench plugin theme CSS and clears on follow-app reset', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === 'seed-workbench://sandbox/index.html') {
        return new Response('<!doctype html><html><body></body></html>', { status: 200 });
      }
      if (url === 'seed-plugin://theme-wb-1/themes/command-dark.css') {
        return new Response(':root { --seed-canvas-bg: #0f172a; }\n', { status: 200 });
      }
      return new Response('', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: vi.fn().mockResolvedValue({ ok: true }),
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const plugins = [
      {
        id: 'com.motusai.theme.workbench-dashboards',
        kind: 'theme' as const,
        visibility: 'public' as const,
        name: { en_US: 'Workbench Dashboards', zh_Hans: '看板主题' },
        description: { en_US: 'Dashboards', zh_Hans: '看板主题' },
        labels: ['design' as const],
        version: '0.1.0',
        publisher: 'MotusAI',
        runtimeKind: 'theme' as const,
        themes: [
          {
            id: 'command-dark',
            name: { en_US: 'Command Dark', zh_Hans: '智造大屏' },
            scope: 'workbench' as const,
            modes: ['dark' as const],
            style: 'themes/command-dark.css',
            styleUrl: 'seed-plugin://theme-wb-1/themes/command-dark.css',
            workbench: {
              surface: 'elevated' as const,
              chartColors: ['#38bdf8', '#34d399'],
            },
          },
        ],
        manifestDigest: 'sha256:' + 'f'.repeat(64),
        capabilities: [],
        permissions: [],
        source: 'installed' as const,
        publisherType: 'official' as const,
        status: 'ready' as const,
        enabled: true,
      },
    ];

    const { container, rerender } = render(
      <WorkbenchSandboxFrame
        appId="wb-plugin-theme-app"
        bundle={null}
        resolvedTheme="light"
        workbenchTheme={{
          kind: 'plugin',
          pluginId: 'com.motusai.theme.workbench-dashboards',
          themeId: 'command-dark',
        }}
        plugins={plugins}
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
    });

    await waitFor(() => {
      const matching = postMessage.mock.calls.filter(
        (call) =>
          call[0]?.channel === 'seed-workbench:theme' &&
          call[0]?.theme === 'dark' &&
          typeof call[0]?.themeCss === 'string' &&
          call[0].themeCss.includes('--seed-canvas-bg: #0f172a') &&
          call[0].themeCss.includes('--wb-chart-1: #38bdf8'),
      );
      expect(matching.length).toBeGreaterThanOrEqual(1);
    });

    rerender(
      <WorkbenchSandboxFrame
        appId="wb-plugin-theme-app"
        bundle={null}
        resolvedTheme="light"
        workbenchTheme={{ kind: 'follow-app' }}
        plugins={plugins}
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    await waitFor(() => {
      const lastThemeCall = [...postMessage.mock.calls]
        .reverse()
        .find((call) => call[0]?.channel === 'seed-workbench:theme');
      expect(lastThemeCall?.[0]).toMatchObject({
        channel: 'seed-workbench:theme',
        theme: 'light',
        themeCss: '',
      });
    });
  });

  it('strips electron IPC error wrapper prefixes and reports capability RPC failure/recovery state', async () => {
    const workbenchCall = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          "Error invoking remote method 'seed:workbench:call': Error: 尚未连接到企业内网，请先在插件设置中登录授权。",
        ),
      )
      .mockResolvedValueOnce({ rows: [{ sku: 'A-1' }], total: 1 });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        subscribe: vi.fn(() => () => {}),
      },
    });

    const onCapabilityRpcState = vi.fn();
    const { container } = render(
      <WorkbenchSandboxFrame
        appId="app-rpc-clean"
        bundle={{
          appId: 'app-rpc-clean',
          appCss: '',
          bundleJs: 'export default function App() { return null; }',
          bundleHash: 'hash-rpc-clean',
          updatedAt: '2026-12-07T08:00:00Z',
        }}
        resolvedTheme="light"
        onCapabilityRpcState={onCapabilityRpcState}
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'rpc-clean-1',
            request: { type: 'dataset.query', datasetId: 'oms.inventory' },
          },
        }),
      );
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'rpc-clean-1',
          ok: false,
          error: '尚未连接到企业内网，请先在插件设置中登录授权',
        },
        expect.any(String),
      );
    });
    expect(onCapabilityRpcState).toHaveBeenCalledWith({ appId: 'app-rpc-clean', failed: true });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'rpc-clean-2',
            request: { type: 'dataset.query', datasetId: 'oms.inventory' },
          },
        }),
      );
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'rpc-clean-2',
          ok: true,
          result: { rows: [{ sku: 'A-1' }], total: 1 },
        },
        expect.any(String),
      );
    });
    expect(onCapabilityRpcState).toHaveBeenLastCalledWith({ appId: 'app-rpc-clean', failed: false });
  });

  it('bridges dataset.asset.read requests and transfers decoded ArrayBuffer via postMessage', async () => {
    const samplePdf = Buffer.from('%PDF-1.7\ntest', 'utf8');
    window.motusSeed.workbenchCall = vi.fn().mockResolvedValue({
      dataset_id: 'hr.resumes',
      record_id: '42',
      field: 'attachment_ref',
      mime_type: 'application/pdf',
      filename: '张三简历.pdf',
      size: samplePdf.byteLength,
      data_base64: samplePdf.toString('base64'),
      fetched_at: '2026-12-08T00:00:00Z',
    });

    const { container } = render(
      <WorkbenchSandboxFrame
        appId="app-asset-bridge"
        bundle={{
          appId: 'app-asset-bridge',
          bundleHash: 'hash-asset',
          bundleJs: 'export default function App() { return null; }',
          appCss: '',
          updatedAt: '2026-12-08T00:00:00.000Z',
          source: 'published',
        }}
        resolvedTheme="light"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    await waitFor(() => expect(container.querySelector('iframe')).not.toBeNull());
    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'rpc-asset-1',
            request: {
              type: 'dataset.asset.read',
              datasetId: 'hr.resumes',
              recordId: 42,
              field: 'attachment_ref',
            },
          },
        }),
      );
      await Promise.resolve();
    });

    await waitFor(() => expect(postMessage).toHaveBeenCalled());
    expect(window.motusSeed.workbenchCall).toHaveBeenCalledWith({
      type: 'dataset.asset.read',
      appId: 'app-asset-bridge',
      datasetId: 'hr.resumes',
      recordId: 42,
      field: 'attachment_ref',
    });

    const assetReplyCall = postMessage.mock.calls.find(
      (call) => (call[0] as { requestId?: string })?.requestId === 'rpc-asset-1',
    );
    expect(assetReplyCall).toBeDefined();
    const [payload, targetOrigin, transferables] = assetReplyCall!;
    expect(targetOrigin).toBe(SANDBOX_TARGET_ORIGIN);
    expect(payload).toMatchObject({
      channel: 'seed-workbench:rpc-response',
      requestId: 'rpc-asset-1',
      ok: true,
      result: {
        mime_type: 'application/pdf',
        filename: '张三简历.pdf',
        size: samplePdf.byteLength,
      },
    });
    const transferredBuffer = (payload as { result: { data: ArrayBuffer } }).result.data;
    expect(transferredBuffer).toBeInstanceOf(ArrayBuffer);
    expect(Buffer.from(transferredBuffer)).toEqual(samplePdf);
    expect(transferables).toEqual([transferredBuffer]);
  });

  it('bridges unified edge.command RPCs including files.read binary transfer', async () => {
    const sampleBytes = Buffer.from('hello-edge-file', 'utf8');
    const workbenchCall = vi.fn(async (op: { type: string; command?: { type: string } }) => {
      if (op.type === 'edge.command' && op.command?.type === 'files.read') {
        return {
          mime_type: 'text/plain',
          filename: 'hello.txt',
          size: sampleBytes.byteLength,
          data_base64: sampleBytes.toString('base64'),
        };
      }
      return { collection: 'orders', rows: [{ id: 'o1' }], total: 1, has_more: false };
    });

    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { platform: 'darwin' } });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
      },
    });

    const i18n = i18next.createInstance();
    await i18n.init({
      lng: 'zh-CN',
      defaultNS: 'app',
      fallbackLng: 'zh-CN',
      resources: seedI18nResources,
      interpolation: { escapeValue: false },
    });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchSandboxFrame
            appId="app-edge-cmd"
            bundle={null}
            resolvedTheme="light"
            onRuntimeError={vi.fn()}
            onRequestAutoFix={vi.fn()}
            onRequestRollback={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'rpc-edge-items',
            request: { type: 'edge.command', command: { type: 'items.query', collection: 'orders', query: { page_size: 20 } } },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'rpc-edge-file',
            request: { type: 'edge.command', command: { type: 'files.read', fileId: 'file-1' } },
          },
        }),
      );
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(postMessage.mock.calls.some((call) => call[0]?.requestId === 'rpc-edge-file')).toBe(true),
    );

    const itemsReply = postMessage.mock.calls.find((call) => call[0]?.requestId === 'rpc-edge-items');
    expect(itemsReply?.[0]).toMatchObject({
      channel: 'seed-workbench:rpc-response',
      requestId: 'rpc-edge-items',
      ok: true,
      result: { collection: 'orders', rows: [{ id: 'o1' }], total: 1 },
    });

    const fileReply = postMessage.mock.calls.find((call) => call[0]?.requestId === 'rpc-edge-file')!;
    const [filePayload, origin, transferables] = fileReply;
    expect(origin).toBe(SANDBOX_TARGET_ORIGIN);
    const buf = (filePayload as { result: { data: ArrayBuffer } }).result.data;
    expect(buf).toBeInstanceOf(ArrayBuffer);
    expect(Buffer.from(buf)).toEqual(sampleBytes);
    expect(transferables).toEqual([buf]);
  });

  it('bridges ui.badge RPCs, auto-clears on focus when opted in, and retains sticky badges on unmount', async () => {
    workbenchSidebar.resetForTest({
      loaded: true,
      apps: [
        {
          id: 'app-badge',
          name: '番茄时钟',
          description: '',
          icon: 'timer',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-10T00:00:00Z',
        },
      ],
      activeAppId: 'app-badge',
      creatingNew: false,
    });
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { platform: 'darwin' } });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: vi.fn().mockResolvedValue({}),
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
      },
    });

    const i18n = i18next.createInstance();
    await i18n.init({
      lng: 'zh-CN',
      defaultNS: 'app',
      fallbackLng: 'zh-CN',
      resources: seedI18nResources,
      interpolation: { escapeValue: false },
    });

    const renderFrame = (active: boolean) => (
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchSandboxFrame
            appId="app-badge"
            active={active}
            bundle={null}
            resolvedTheme="light"
            onRuntimeError={vi.fn()}
            onRequestAutoFix={vi.fn()}
            onRequestRollback={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>
    );

    const { container, rerender, unmount } = render(renderFrame(false));
    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    // Background app sets autoClearOnFocus badge
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'rpc-badge-1',
            request: { type: 'ui.badge', count: 12, tone: 'warning', autoClearOnFocus: true },
          },
        }),
      );
      await Promise.resolve();
    });

    await waitFor(() =>
      expect(postMessage.mock.calls.some((call) => call[0]?.requestId === 'rpc-badge-1')).toBe(true),
    );
    expect(workbenchSidebar.snapshot().badgesByAppId['app-badge']).toEqual({
      count: 12,
      dot: false,
      tone: 'warning',
      autoClearOnFocus: true,
      source: 'local',
      updatedAt: expect.any(String),
    });

    // Switching back to active auto-clears
    rerender(renderFrame(true));
    expect(workbenchSidebar.snapshot().badgesByAppId['app-badge']).toBeUndefined();

    // Setting an autoClearOnFocus badge while active clears on window focus
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'rpc-badge-2',
            request: { type: 'ui.badge', count: 0, dot: true, tone: 'danger', autoClearOnFocus: true },
          },
        }),
      );
      await Promise.resolve();
    });
    expect(workbenchSidebar.snapshot().badgesByAppId['app-badge']).toEqual({
      count: 0,
      dot: true,
      tone: 'danger',
      autoClearOnFocus: true,
      source: 'local',
      updatedAt: expect.any(String),
    });
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(workbenchSidebar.snapshot().badgesByAppId['app-badge']).toBeUndefined();

    // Sticky badge remains across active toggle, window focus, and unmount
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'rpc-badge-3',
            request: { type: 'ui.badge', count: 5, tone: 'danger', autoClearOnFocus: false },
          },
        }),
      );
      await Promise.resolve();
    });
    rerender(renderFrame(false));
    rerender(renderFrame(true));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(workbenchSidebar.snapshot().badgesByAppId['app-badge']?.count).toBe(5);

    unmount();
    expect(workbenchSidebar.snapshot().badgesByAppId['app-badge']?.count).toBe(5);
  });

  it('syncs normalized useWorkbenchCopilot config into workbenchSidebar and IPC without breaking plain sync calls', async () => {
    workbenchSidebar.resetForTest({
      loaded: true,
      apps: [
        {
          id: 'app-copilot-sync',
          name: '排产沙盘',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-12T00:00:00Z',
        },
      ],
      activeAppId: 'app-copilot-sync',
      creatingNew: false,
    });
    const workbenchCopilotSync = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { platform: 'darwin' } });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: vi.fn().mockResolvedValue({}),
        workbenchCopilotSync,
      },
    });

    const i18n = i18next.createInstance();
    await i18n.init({
      lng: 'zh-CN',
      defaultNS: 'app',
      fallbackLng: 'zh-CN',
      resources: seedI18nResources,
      interpolation: { escapeValue: false },
    });

    const { container, unmount } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchSandboxFrame
            appId="app-copilot-sync"
            active={true}
            bundle={null}
            resolvedTheme="light"
            onRuntimeError={vi.fn()}
            onRequestAutoFix={vi.fn()}
            onRequestRollback={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );
    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const fakeContentWindow = { postMessage: vi.fn() } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:copilot-sync',
            actions: [{ name: 'presched.run', description: 'Run' }],
            context: { lockCount: 3 },
            copilot: {
              name: '预排产策略助理',
              icon: 'Sparkles',
              badge: '六维联审',
              starterPrompts: [{ label: '消冲突', prompt: '先消除设备硬冲突' }],
            },
          },
        }),
      );
      await Promise.resolve();
    });

    expect(workbenchSidebar.snapshot().copilotConfigsByAppId['app-copilot-sync']).toEqual({
      name: '预排产策略助理',
      icon: 'sparkles',
      badge: '六维联审',
      starterPrompts: [{ label: '消冲突', prompt: '先消除设备硬冲突' }],
    });
    expect(workbenchCopilotSync).toHaveBeenCalledWith({
      appId: 'app-copilot-sync',
      actions: [{ name: 'presched.run', description: 'Run' }],
      context: { lockCount: 3 },
      copilot: {
        name: '预排产策略助理',
        icon: 'sparkles',
        badge: '六维联审',
        starterPrompts: [{ label: '消冲突', prompt: '先消除设备硬冲突' }],
      },
    });

    unmount();
    expect(workbenchSidebar.snapshot().copilotConfigsByAppId['app-copilot-sync']).toBeUndefined();
  });

  it('bridges per-app local preferences via opaque localPrefs updates and restores them on bundle load', async () => {
    const store = new Map<string, string>();
    const memoryStorage: Storage = {
      get length() {
        return store.size;
      },
      clear: () => store.clear(),
      getItem: (k: string) => store.get(k) ?? null,
      key: (i: number) => Array.from(store.keys())[i] ?? null,
      removeItem: (k: string) => {
        store.delete(k);
      },
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
    };
    vi.stubGlobal('localStorage', memoryStorage);
    Object.defineProperty(window, 'localStorage', { configurable: true, value: memoryStorage });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: vi.fn().mockResolvedValue(undefined),
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources });

    localStorage.setItem(
      'seed.workbench.appPrefs.v1:app-prefs-a',
      JSON.stringify({ 'seed_wb_pref:period': '"month"' }),
    );

    const bundleA = {
      appId: 'app-prefs-a',
      bundleHash: 'hash-a',
      bundleJs: '',
      appCss: '',
      manifest: {},
    };
    const view = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchSandboxFrame
            appId="app-prefs-a"
            active={true}
            bundle={bundleA as any}
            resolvedTheme="light"
            onRuntimeError={vi.fn()}
            onRequestAutoFix={vi.fn()}
            onRequestRollback={vi.fn()}
          />
        </TooltipProvider>
      </I18nextProvider>,
    );

    const iframe = view.container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
    });

    const loadCall = postMessage.mock.calls.find((call) => call[0]?.channel === 'seed-workbench:load');
    expect(loadCall?.[0]).toMatchObject({
      channel: 'seed-workbench:load',
      appId: 'app-prefs-a',
      localPrefs: { 'seed_wb_pref:period': '"month"' },
    });
    expect(loadCall?.[1]).toBe(SANDBOX_TARGET_ORIGIN);

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:local-prefs-update',
            appId: 'app-prefs-a',
            entries: { 'seed_wb_pref:period': '"week"', invalidNum: 123 },
          },
        }),
      );
    });

    expect(JSON.parse(localStorage.getItem('seed.workbench.appPrefs.v1:app-prefs-a') ?? '{}')).toEqual({
      'seed_wb_pref:period': '"week"',
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:local-prefs-update',
            appId: 'app-prefs-b',
            entries: { 'seed_wb_pref:filter': '"active"' },
          },
        }),
      );
    });

    expect(JSON.parse(localStorage.getItem('seed.workbench.appPrefs.v1:app-prefs-a') ?? '{}')).toEqual({
      'seed_wb_pref:period': '"week"',
    });
    expect(JSON.parse(localStorage.getItem('seed.workbench.appPrefs.v1:app-prefs-b') ?? '{}')).toEqual({
      'seed_wb_pref:filter': '"active"',
    });
  });

  it('opens WorkbenchAssetPreviewModal for ui.preview_asset, runs action callbacks, and emits close events', async () => {
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: vi.fn(),
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const { container } = render(
      <WorkbenchSandboxFrame
        appId="preview-demo"
        bundle={null}
        resolvedTheme="light"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    const textBytes = new TextEncoder().encode('Hello Unified Preview\nLine 2').buffer;

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-open-1',
            request: {
              type: 'ui.preview_asset',
              sessionId: 'prv-session-1',
              items: [
                {
                  kind: 'blob',
                  data: textBytes,
                  filename: 'readme.txt',
                  mimeType: 'text/plain',
                  size: textBytes.byteLength,
                  title: '合同文本预览',
                },
              ],
              watermark: '内部机密',
              allowDownload: false,
              actions: [{ id: 'approve', label: '审批通过', variant: 'primary' }],
              hasActionHandler: true,
            },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(document.body.textContent).toContain('合同文本预览');
      expect(document.body.textContent).toContain('Hello Unified Preview');
    });

    // Download button must be hidden when allowDownload is false
    expect(document.querySelector('[aria-label="下载附件"]')).toBeNull();

    // Click action button -> sends preview-event action to sandbox -> responds with action_result
    const approveBtn = Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes('审批通过'));
    expect(approveBtn).toBeTruthy();

    act(() => {
      fireEvent.click(approveBtn!);
    });

    await waitFor(() => {
      const actionCall = postMessage.mock.calls.find(
        (call) => call[0]?.channel === 'seed-workbench:preview-event' && call[0]?.event === 'action',
      );
      expect(actionCall).toBeTruthy();
    });

    const callId = postMessage.mock.calls.find(
      (call) => call[0]?.channel === 'seed-workbench:preview-event' && call[0]?.event === 'action',
    )?.[0]?.callId as string;

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-act-res-1',
            request: {
              type: 'ui.preview_asset.action_result',
              sessionId: 'prv-session-1',
              callId,
              ok: true,
            },
          },
        }),
      );
    });

    // Close modal -> sends closed event to sandbox
    const closeBtn = document.querySelector('[aria-label="关闭"]');
    expect(closeBtn).toBeTruthy();
    act(() => {
      fireEvent.click(closeBtn!);
    });

    await waitFor(() => {
      expect(document.querySelector('[data-slot="workbench-asset-preview-modal"]')).toBeNull();
    });
    expect(
      postMessage.mock.calls.some(
        (call) => call[0]?.channel === 'seed-workbench:preview-event' && call[0]?.event === 'closed',
      ),
    ).toBe(true);
  });

  it('forwards user.current RPC to workbenchCall and returns the normalized user payload', async () => {
    const userPayload = {
      id: 'emp-1',
      displayName: '张三',
      username: 'zhangsan',
      avatarUrl: null,
      role: 'member',
      department: '生产部',
      organization: { id: 'plant-a', name: '一厂' },
      source: 'edge',
    };
    const workbenchCall = vi.fn().mockResolvedValue(userPayload);
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const { container } = render(
      <WorkbenchSandboxFrame
        appId="user-demo"
        bundle={null}
        resolvedTheme="light"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-user-1',
            request: { type: 'user.current' },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({ type: 'user.current' });
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'req-user-1',
          ok: true,
          result: userPayload,
        },
        SANDBOX_TARGET_ORIGIN,
      );
    });
  });

  it('forwards org.directory RPC to workbenchCall and returns the directory payload', async () => {
    const directoryPayload = {
      organization_name: '一厂 Edge',
      current_user_id: 'emp-1',
      departments: [],
      unassigned_members: [
        { id: 'emp-1', username: 'zhangsan', display_name: '张三', department: '', role: 'admin' },
      ],
    };
    const workbenchCall = vi.fn().mockResolvedValue(directoryPayload);
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const { container } = render(
      <WorkbenchSandboxFrame
        appId="dir-demo"
        bundle={null}
        resolvedTheme="light"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-dir-1',
            request: { type: 'org.directory' },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({ type: 'org.directory' });
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'req-dir-1',
          ok: true,
          result: directoryPayload,
        },
        SANDBOX_TARGET_ORIGIN,
      );
    });
  });

  it('bridges voice.start, live voice transcripts, voice.stop, and voice.cancel and cancels active session on unmount', async () => {
    const workbenchVoiceStart = vi.fn().mockResolvedValue({ sessionId: 'voice-1' });
    const workbenchVoiceStop = vi.fn().mockResolvedValue({ text: 'hello voice', durationMs: 1200 });
    const workbenchVoiceCancel = vi.fn().mockResolvedValue({ ok: true });
    let subscribedHandler: ((event: Record<string, unknown>) => void) | null = null;
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: vi.fn().mockResolvedValue(undefined),
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
        workbenchVoiceStart,
        workbenchVoiceStop,
        workbenchVoiceCancel,
        subscribe: vi.fn((fn: (event: Record<string, unknown>) => void) => {
          subscribedHandler = fn;
          return () => {
            if (subscribedHandler === fn) subscribedHandler = null;
          };
        }),
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const { container, unmount } = render(
      <WorkbenchSandboxFrame
        appId="voice-demo"
        bundle={null}
        resolvedTheme="light"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-voice-start',
            request: { type: 'voice.start' },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(workbenchVoiceStart).toHaveBeenCalledTimes(1);
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'req-voice-start',
          ok: true,
          result: { sessionId: 'voice-1' },
        },
        SANDBOX_TARGET_ORIGIN,
      );
    });

    act(() => {
      subscribedHandler?.({
        type: 'workbench.voice_transcript',
        sessionId: 'voice-1',
        text: 'hello',
        confirmedText: '',
        interimText: 'hello',
      });
    });

    expect(postMessage).toHaveBeenCalledWith(
      {
        channel: 'seed-workbench:voice-transcript',
        sessionId: 'voice-1',
        text: 'hello',
        confirmedText: '',
        interimText: 'hello',
      },
      SANDBOX_TARGET_ORIGIN,
    );

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-voice-stop',
            request: { type: 'voice.stop', sessionId: 'voice-1' },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(workbenchVoiceStop).toHaveBeenCalledWith('voice-1');
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'req-voice-stop',
          ok: true,
          result: { text: 'hello voice', durationMs: 1200 },
        },
        SANDBOX_TARGET_ORIGIN,
      );
    });

    // Start another session, then verify unmount cancels it
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-voice-start-2',
            request: { type: 'voice.start' },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(workbenchVoiceStart).toHaveBeenCalledTimes(2);
    });

    unmount();
    expect(workbenchVoiceCancel).toHaveBeenCalledWith('voice-1');
  });

  it('bridges ui.copilot_quote and ui.copilot_clear_quotes RPCs and omits entity references from canvas sync-selections', async () => {
    const onCopilotQuote = vi.fn().mockReturnValue({ ok: true, count: 2 });
    const onCopilotClearQuotes = vi.fn();

    const { container } = render(
      <WorkbenchSandboxFrame
        appId="quote-demo"
        bundle={null}
        resolvedTheme="light"
        canvasSelections={[
          {
            id: 'sku:14010002',
            mode: 'entity',
            label: '阿芙11籽眼部精华油',
            selector: '',
            tagName: 'SKU',
            textSnippet: '现货 45 件',
            className: '',
            rect: { x: 0, y: 0, width: 0, height: 0, viewportWidth: 0, viewportHeight: 0 },
            htmlSnippet: '',
            entityKind: 'SKU',
            entitySummary: '现货 45 件',
            visible: false,
          },
          {
            id: 'sel-dom-1',
            mode: 'element',
            label: '销售趋势',
            selector: '#trend',
            tagName: 'section',
            textSnippet: '销售趋势',
            className: '',
            rect: { x: 10, y: 20, width: 300, height: 180, viewportWidth: 1200, viewportHeight: 800 },
            htmlSnippet: '<section id="trend"></section>',
            visible: true,
          },
        ]}
        onCopilotQuote={onCopilotQuote}
        onCopilotClearQuotes={onCopilotClearQuotes}
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: { channel: 'seed-workbench:ready' },
        }),
      );
    });

    await waitFor(() => {
      const syncCall = postMessage.mock.calls.find(
        ([payload]) => (payload as { channel?: string })?.channel === 'seed-workbench:sync-selections',
      );
      expect(syncCall).toBeTruthy();
      expect((syncCall?.[0] as { selections: Array<{ id: string }> }).selections).toEqual([
        expect.objectContaining({ id: 'sel-dom-1', mode: 'element', selector: '#trend' }),
      ]);
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-quote-1',
            request: {
              type: 'ui.copilot_quote',
              references: [
                {
                  id: 'sku:14010002',
                  kind: 'SKU',
                  label: '阿芙11籽眼部精华油',
                  summary: '现货 45 件',
                  data: { stock: 45 },
                },
              ],
              prompt: '核对库存',
              open: true,
            },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(onCopilotQuote).toHaveBeenCalledWith({
        appId: 'quote-demo',
        references: [
          {
            id: 'sku:14010002',
            kind: 'SKU',
            label: '阿芙11籽眼部精华油',
            summary: '现货 45 件',
            data: { stock: 45 },
          },
        ],
        prompt: '核对库存',
        open: true,
      });
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'req-quote-1',
          ok: true,
          result: { ok: true, count: 2 },
        },
        SANDBOX_TARGET_ORIGIN,
      );
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-clear-1',
            request: { type: 'ui.copilot_clear_quotes', ids: ['sku:14010002'] },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(onCopilotClearQuotes).toHaveBeenCalledWith({
        appId: 'quote-demo',
        ids: ['sku:14010002'],
      });
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'req-clear-1',
          ok: true,
          result: { ok: true },
        },
        SANDBOX_TARGET_ORIGIN,
      );
    });
  });

  it('forwards ai.models, ai.generateText, and ai.generateObject (with thinking and images) across the sandbox bridge', async () => {
    const workbenchListModels = vi.fn().mockResolvedValue({
      models: [{ id: 'm-vis', name: 'Vision Model', provider: 'seed', is_default: true, thinking_levels: ['off', 'high'] }],
    });
    const workbenchRunAI = vi
      .fn()
      .mockResolvedValueOnce({
        object: { label: '发票' },
        raw_text: '{"label":"发票"}',
      })
      .mockResolvedValueOnce({
        text: '这是一张清晰的发票。',
        raw_text: '这是一张清晰的发票。',
        reasoning: '看到标题',
      });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: vi.fn().mockResolvedValue(undefined),
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
        workbenchListModels,
        workbenchRunAI,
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

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-ai-models',
            request: { type: 'ai.models', force: true },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-ai-vision',
            request: {
              type: 'ai.generateObject',
              prompt: '识别单据类型',
              model: 'm-vis',
              thinking: 'high',
              maxTokens: 1024,
              jsonSchema: { type: 'object', properties: { label: { type: 'string' } } },
              images: [{ mimeType: 'image/png', data: 'iVBORw0KGgo=' }],
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-ai-text',
            request: {
              type: 'ai.generateText',
              prompt: '描述图片',
              model: 'm-vis',
              thinking: 'off',
              images: [{ mimeType: 'image/png', data: 'iVBORw0KGgo=' }],
            },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(workbenchListModels).toHaveBeenCalledWith({ force: true });
      expect(workbenchRunAI).toHaveBeenNthCalledWith(1, {
        prompt: '识别单据类型',
        model: 'm-vis',
        thinking: 'high',
        maxTokens: 1024,
        jsonSchema: { type: 'object', properties: { label: { type: 'string' } } },
        images: [{ mimeType: 'image/png', data: 'iVBORw0KGgo=' }],
      });
      expect(workbenchRunAI).toHaveBeenNthCalledWith(2, {
        prompt: '描述图片',
        model: 'm-vis',
        thinking: 'off',
        images: [{ mimeType: 'image/png', data: 'iVBORw0KGgo=' }],
      });
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'req-ai-text',
          ok: true,
          result: {
            text: '这是一张清晰的发票。',
            raw_text: '这是一张清晰的发票。',
            reasoning: '看到标题',
          },
        },
        SANDBOX_TARGET_ORIGIN,
      );
    });
  });

  it('forwards ai.retrieval_models, ai.embed, and ai.rerank across the sandbox bridge with appId', async () => {
    const workbenchListRetrievalModels = vi.fn().mockResolvedValue({
      embedding: {
        enabled: true,
        default_model_id: 'qwen3-vl-embedding',
        supports_multimodal: true,
        models: [{ model_id: 'qwen3-vl-embedding', display_name: 'Qwen3 VL Embedding', model_type: 'embedding', supports_multimodal: true, is_default: true }],
      },
      rerank: {
        enabled: true,
        default_model_id: 'qwen3-vl-rerank',
        supports_multimodal: true,
        models: [{ model_id: 'qwen3-vl-rerank', display_name: 'Qwen3 VL Rerank', model_type: 'rerank', supports_multimodal: true, is_default: true }],
      },
    });
    const workbenchEmbedAI = vi.fn().mockResolvedValue({
      model_id: 'qwen3-vl-embedding',
      route: 'multimodal',
      dimensions: 2,
      embeddings: [{ index: 0, values: [0.25, 0.75] }],
    });
    const workbenchRerankAI = vi.fn().mockResolvedValue({
      model_id: 'qwen3-vl-rerank',
      results: [{ index: 1, relevance_score: 0.96 }],
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall: vi.fn().mockResolvedValue(undefined),
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
        workbenchListRetrievalModels,
        workbenchEmbedAI,
        workbenchRerankAI,
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const { container } = render(
      <WorkbenchSandboxFrame
        appId="cap-finder"
        bundle={null}
        resolvedTheme="light"
        onRuntimeError={vi.fn()}
        onRequestAutoFix={vi.fn()}
        onRequestRollback={vi.fn()}
      />,
    );

    const iframe = container.querySelector('iframe') as HTMLIFrameElement;
    const postMessage = vi.fn();
    const fakeContentWindow = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, 'contentWindow', { configurable: true, value: fakeContentWindow });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-retrieval-models',
            request: { type: 'ai.retrieval_models' },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-ai-embed',
            request: {
              type: 'ai.embed',
              inputs: [{ text: '28mm 白色瓶盖', image: 'https://cdn.example.com/cap.png' }],
              model: 'qwen3-vl-embedding',
              dimensions: 1024,
            },
          },
        }),
      );
      window.dispatchEvent(
        new MessageEvent('message', {
          origin: SANDBOX_OPAQUE_ORIGIN,
          source: fakeContentWindow,
          data: {
            channel: 'seed-workbench:rpc-request',
            requestId: 'req-ai-rerank',
            request: {
              type: 'ai.rerank',
              query: { image: 'https://cdn.example.com/query.png' },
              documents: [{ text: 'A' }, { text: 'B', fileId: 'file-2' }],
              topN: 2,
            },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(workbenchListRetrievalModels).toHaveBeenCalledTimes(1);
      expect(workbenchEmbedAI).toHaveBeenCalledWith({
        appId: 'cap-finder',
        inputs: [{ text: '28mm 白色瓶盖', image: 'https://cdn.example.com/cap.png' }],
        model: 'qwen3-vl-embedding',
        dimensions: 1024,
      });
      expect(workbenchRerankAI).toHaveBeenCalledWith({
        appId: 'cap-finder',
        query: { image: 'https://cdn.example.com/query.png' },
        documents: [{ text: 'A' }, { text: 'B', fileId: 'file-2' }],
        topN: 2,
      });
      expect(postMessage).toHaveBeenCalledWith(
        {
          channel: 'seed-workbench:rpc-response',
          requestId: 'req-ai-rerank',
          ok: true,
          result: {
            model_id: 'qwen3-vl-rerank',
            results: [{ index: 1, relevance_score: 0.96 }],
          },
        },
        SANDBOX_TARGET_ORIGIN,
      );
    });
  });
});

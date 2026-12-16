// @vitest-environment jsdom
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import { cleanup, render } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../i18n/resources';
import { WorkbenchPreviewStage } from './WorkbenchPreviewStage';

describe('WorkbenchPreviewStage render resize optimization', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('skips ResizeObserver and delayed settle timers in view mode (editChrome=false)', async () => {
    const PrevResizeObserver = globalThis.ResizeObserver;
    const observeCalls: Element[] = [];
    globalThis.ResizeObserver = class MockResizeObserver {
      observe(target: Element) {
        observeCalls.push(target);
      }
      unobserve() {}
      disconnect() {}
    };

    try {
      Object.defineProperty(window, 'motusWindow', {
        configurable: true,
        value: { platform: 'darwin' },
      });

      const i18n = i18next.createInstance();
      await i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources });
      const onScaleChange = vi.fn();

      const view = render(
        <I18nextProvider i18n={i18n}>
          <TooltipProvider>
            <WorkbenchPreviewStage
              editChrome={false}
              device="desktop"
              onDeviceChange={vi.fn()}
              onScaleChange={onScaleChange}
            >
              <div>content</div>
            </WorkbenchPreviewStage>
          </TooltipProvider>
        </I18nextProvider>,
      );

      expect(observeCalls).toHaveLength(0);
      expect(onScaleChange).toHaveBeenCalledWith(1);
      const viewport = view.container.querySelector('[data-workbench-stage-frame="desktop"] > div') as HTMLElement;
      expect(viewport.style.width).toBe('100%');
      expect(viewport.style.height).toBe('100%');

      view.rerender(
        <I18nextProvider i18n={i18n}>
          <TooltipProvider>
            <WorkbenchPreviewStage
              editChrome={true}
              device="desktop"
              onDeviceChange={vi.fn()}
              onScaleChange={onScaleChange}
            >
              <div>content</div>
            </WorkbenchPreviewStage>
          </TooltipProvider>
        </I18nextProvider>,
      );

      expect(observeCalls.length).toBeGreaterThan(0);
    } finally {
      globalThis.ResizeObserver = PrevResizeObserver;
    }
  });
});

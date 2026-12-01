// @vitest-environment jsdom
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import { cleanup, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../i18n/resources';
import { WorkbenchPreviewStage } from './WorkbenchPreviewStage';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('WorkbenchPreviewStage toolbar copy and responsive controls', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('switches select button copy to exitSelectArea in selectMode and keeps device labels non-wrapping', async () => {
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    const i18n = i18next.createInstance();
    await i18n.init({
      lng: 'zh-CN',
      defaultNS: 'app',
      fallbackLng: 'zh-CN',
      resources: seedI18nResources,
      interpolation: { escapeValue: false },
    });

    const onDeviceChange = vi.fn();
    const onToggleSelectMode = vi.fn();

    const { container, rerender } = render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchPreviewStage
            editChrome={true}
            device="desktop"
            onDeviceChange={onDeviceChange}
            selectMode={false}
            selectionCount={1}
            onToggleSelectMode={onToggleSelectMode}
          >
            <div>stage</div>
          </WorkbenchPreviewStage>
        </TooltipProvider>
      </I18nextProvider>,
    );

    const toolbar = container.querySelector('[data-slot="workbench-stage-toolbar"]');
    expect(toolbar?.className).toContain('@container');

    for (const label of ['桌面', '平板', '手机']) {
      const btn = screen.getByRole('button', { name: label });
      expect(btn.className).toContain('whitespace-nowrap');
    }

    expect(screen.getByText('圈选区域')).toBeTruthy();
    expect(screen.queryByText('退出圈选')).toBeNull();

    rerender(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchPreviewStage
            editChrome={true}
            device="desktop"
            onDeviceChange={onDeviceChange}
            selectMode={true}
            selectionCount={1}
            onToggleSelectMode={onToggleSelectMode}
          >
            <div>stage</div>
          </WorkbenchPreviewStage>
        </TooltipProvider>
      </I18nextProvider>,
    );

    const exitBtn = screen.getByRole('button', { name: '退出圈选' });
    expect(exitBtn.textContent).toContain('退出圈选');
    expect(screen.queryByText('圈选区域')).toBeNull();
    expect(screen.getByText('单击选中元素，或按住拖拽框选画布区域 · Esc 退出')).toBeTruthy();
    // Redundant close icon inside the hint banner is removed
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  });
});

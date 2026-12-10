// @vitest-environment jsdom
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { useEffect } from 'react';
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

  it('keeps toolbar status actionable outside edit mode and collapses after the status is removed', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources });
    const stop = vi.fn();
    const stage = (showStatus: boolean) => (
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchPreviewStage
            editChrome={false}
            device="desktop"
            onDeviceChange={vi.fn()}
            toolbarStatus={showStatus ? <button onClick={stop}>结束调试</button> : null}
          >
            <div>stage</div>
          </WorkbenchPreviewStage>
        </TooltipProvider>
      </I18nextProvider>
    );
    const { container, rerender } = render(stage(true));
    const toolbar = container.querySelector('[data-slot="workbench-stage-toolbar"]')!;
    const stopButton = screen.getByRole('button', { name: '结束调试' });
    expect(toolbar.getAttribute('data-state')).toBe('open');
    expect(toolbar.contains(stopButton)).toBe(true);
    expect(screen.queryByRole('group', { name: '预览设备' })).toBeNull();
    fireEvent.click(stopButton);
    expect(stop).toHaveBeenCalledOnce();
    rerender(stage(false));
    expect(toolbar.getAttribute('data-state')).toBe('closed');
    expect(screen.queryByRole('button', { name: '结束调试' })).toBeNull();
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

  it('supports controlled zoom and orientation without resetting when clicking the active device', async () => {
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
    const onZoomChange = vi.fn();
    const onOrientationChange = vi.fn();

    render(
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchPreviewStage
            editChrome={true}
            device="tablet"
            onDeviceChange={onDeviceChange}
            zoom={1.25}
            onZoomChange={onZoomChange}
            orientation="landscape"
            onOrientationChange={onOrientationChange}
          >
            <div>stage</div>
          </WorkbenchPreviewStage>
        </TooltipProvider>
      </I18nextProvider>,
    );

    const tabletBtn = screen.getByRole('button', { name: '平板' });
    const orientBtn = screen.getByRole('button', { name: '切换横竖屏' });
    const scaleTrigger = screen.getByRole('combobox', { name: '预览缩放比例' });

    expect(tabletBtn.getAttribute('aria-pressed')).toBe('true');
    expect(orientBtn.getAttribute('aria-pressed')).toBe('true');
    expect(scaleTrigger.textContent).toContain('125%');

    // Clicking active device does not wipe zoom/orientation
    fireEvent.click(tabletBtn);
    expect(onDeviceChange).not.toHaveBeenCalled();
    expect(onZoomChange).not.toHaveBeenCalled();
    expect(onOrientationChange).not.toHaveBeenCalled();

    // Toggling orientation reports portrait
    fireEvent.click(orientBtn);
    expect(onOrientationChange).toHaveBeenCalledWith('portrait');

    // Switching to another device resets zoom & orientation
    fireEvent.click(screen.getByRole('button', { name: '手机' }));
    expect(onZoomChange).toHaveBeenCalledWith('auto');
    expect(onOrientationChange).toHaveBeenCalledWith('portrait');
    expect(onDeviceChange).toHaveBeenCalledWith('mobile');
  });

  it('keeps children mounted without remounting across desktop, tablet, mobile, and orientation changes', async () => {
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

    let mountCount = 0;
    let unmountCount = 0;
    function ProbeChild() {
      useEffect(() => {
        mountCount += 1;
        return () => {
          unmountCount += 1;
        };
      }, []);
      return <div data-testid="probe-child">iframe-placeholder</div>;
    }

    const renderStage = (
      device: 'desktop' | 'tablet' | 'mobile',
      orientation: 'portrait' | 'landscape' = 'portrait',
    ) => (
      <I18nextProvider i18n={i18n}>
        <TooltipProvider>
          <WorkbenchPreviewStage
            editChrome={true}
            device={device}
            orientation={orientation}
            onDeviceChange={vi.fn()}
          >
            <ProbeChild />
          </WorkbenchPreviewStage>
        </TooltipProvider>
      </I18nextProvider>
    );

    const { rerender } = render(renderStage('desktop', 'portrait'));
    expect(screen.getByTestId('probe-child')).toBeTruthy();
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);

    rerender(renderStage('tablet', 'portrait'));
    rerender(renderStage('tablet', 'landscape'));
    rerender(renderStage('mobile', 'portrait'));
    rerender(renderStage('mobile', 'landscape'));
    rerender(renderStage('desktop', 'portrait'));

    expect(screen.getByTestId('probe-child')).toBeTruthy();
    expect(mountCount).toBe(1);
    expect(unmountCount).toBe(0);
  });
});

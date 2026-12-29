// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../i18n/resources';
import { WindowChrome, type WindowChromeShellMenu } from './WindowChrome';

afterEach(cleanup);

function setupMotusWindow(platform: NodeJS.Platform) {
  const api = {
    platform,
    minimize: vi.fn(async () => {}),
    toggleMaximize: vi.fn(async () => true),
    toggleFullScreen: vi.fn(async () => true),
    toggleDevTools: vi.fn(async () => {}),
    close: vi.fn(async () => {}),
    isMaximized: vi.fn(async () => false),
    subscribeMaximized: vi.fn(() => () => {}),
    editAction: vi.fn(async () => {}),
  };
  Object.defineProperty(window, 'motusWindow', { configurable: true, value: api });
  return api;
}

function renderChrome(shellMenu?: WindowChromeShellMenu) {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  return render(
    <I18nextProvider i18n={i18n}>
      <WindowChrome shellMenu={shellMenu} />
    </I18nextProvider>,
  );
}

describe('WindowChrome', () => {
  it('keeps macOS drag region untouched even when shellMenu is provided', () => {
    setupMotusWindow('darwin');
    const { container } = renderChrome({
      sidebarCollapsed: false,
      onToggleSidebar: vi.fn(),
      appName: 'MotusAI 小黑',
      appVersion: '0.3.43',
      architecture: 'arm64',
      onNavigate: vi.fn(),
      onOpenDiagnostic: vi.fn(),
    });

    expect(container.querySelector('[data-slot="windows-titlebar"]')).toBeNull();
    expect(screen.queryByRole('menubar')).toBeNull();
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull();
    expect(container.firstElementChild?.className).toContain('[-webkit-app-region:drag]');
  });

  it('renders lightweight overlay controls on Windows without shellMenu (login and startup)', () => {
    setupMotusWindow('win32');
    const { container } = renderChrome();

    expect(container.querySelector('[data-slot="windows-titlebar"]')).toBeNull();
    expect(screen.queryByRole('menubar')).toBeNull();
    expect(screen.getByRole('button', { name: '最小化' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '最大化' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '关闭' })).toBeTruthy();
  });

  it('renders full Windows titlebar with fixed sidebar toggle, menus, window controls, and about dialog', async () => {
    const api = setupMotusWindow('win32');
    const onToggleSidebar = vi.fn();
    const onNavigate = vi.fn();
    const onOpenDiagnostic = vi.fn();

    const { container } = renderChrome({
      sidebarCollapsed: false,
      onToggleSidebar,
      appName: 'MotusAI 小黑',
      appVersion: '0.3.43',
      architecture: 'x64',
      onNavigate,
      onOpenDiagnostic,
    });

    const titlebar = container.querySelector('[data-slot="windows-titlebar"]');
    expect(titlebar).toBeTruthy();
    expect(titlebar?.className).toContain('seed-window-chrome--shell');

    fireEvent.click(screen.getByRole('button', { name: '收起左侧边栏' }));
    expect(onToggleSidebar).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('menuitem', { name: '编辑(E)' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /复制/ }));
    expect(api.editAction).toHaveBeenCalledWith('copy');

    fireEvent.click(screen.getByRole('menuitem', { name: '窗口(W)' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /切换开发者工具/ }));
    expect(api.toggleDevTools).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('menuitem', { name: '窗口(W)' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /切换全屏/ }));
    expect(api.toggleFullScreen).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('menuitem', { name: '帮助(H)' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '键盘快捷键' }));
    expect(onNavigate).toHaveBeenCalledWith('shortcuts');

    fireEvent.click(screen.getByRole('menuitem', { name: '帮助(H)' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '上传诊断包…' }));
    expect(onOpenDiagnostic).toHaveBeenCalledWith('upload');

    fireEvent.click(screen.getByRole('menuitem', { name: '关于(A)' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('关于 MotusAI 小黑');
    expect(dialog.textContent).toContain('版本 0.3.43 · Windows x64');

    expect(within(dialog).queryByRole('button', { name: '通用设置' })).toBeNull();
    expect(within(dialog).queryAllByRole('button')).toHaveLength(0);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '最小化' }));
    expect(api.minimize).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '最大化' }));
    expect(api.toggleMaximize).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(api.close).toHaveBeenCalledOnce();
  });

  it('keeps Windows titlebar below z-50 modal overlays and disables drag hit-testing on dialogs', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/styles.css'), 'utf8');
    const chromeMatch = css.match(/\.seed-window-chrome\s*\{[^}]*z-index:\s*(\d+);/s);
    expect(chromeMatch).not.toBeNull();
    const zIndex = Number(chromeMatch?.[1]);
    expect(zIndex).toBeGreaterThan(45);
    expect(zIndex).toBeLessThan(50);
    expect(css).toMatch(
      /:root\[data-platform='win32'\]\s+\.seed-dialog-overlay,\s*:root\[data-platform='win32'\]\s+\.seed-dialog-content\s*\{[^}]*-webkit-app-region:\s*no-drag;/s,
    );
  });
});

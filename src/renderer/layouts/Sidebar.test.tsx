// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedSnapshot } from '../../shared/contracts';
import { seedI18nResources } from '../i18n/resources';
import { Sidebar } from './Sidebar';

vi.mock('./SidebarNavigation', () => ({ SidebarNavigation: () => null }));
vi.mock('./SidebarQuickActions', () => ({ SidebarQuickActions: () => null }));
vi.mock('./SidebarNotificationBell', () => ({ SidebarNotificationBell: () => null }));

afterEach(cleanup);

function fixture() {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  Object.defineProperty(window, 'motusWindow', { configurable: true, value: { platform: 'darwin' } });
  Object.defineProperty(window, 'motusSeed', { configurable: true, value: {
    personalCreditWallet: vi.fn().mockResolvedValue({ available: 100, total: 100 }),
  } });
  const onLogout = vi.fn();
  const props = { collapsed: false, width: 260, view: 'workbench' as const, loggingOut: false, pluginUpdateCount: 0,
    snapshot: { user: { id: 'fixture', displayName: 'Test user' }, platform: 'darwin', update: { status: 'idle' } } as SeedSnapshot,
    onNavigate: vi.fn(), onOpenPlugin: vi.fn(), onShowPluginUpdates: vi.fn(), onLogout,
    onDownloadUpdate: vi.fn(), onInstallUpdate: vi.fn(), onOpenPersonalWallet: vi.fn(), onToggle: vi.fn() };
  const mount = (loggingOut = false) => <I18nextProvider i18n={i18n}><Sidebar {...props} loggingOut={loggingOut} /></I18nextProvider>;
  const result = render(mount());
  const openConfirmation = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Test user' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '退出登录' }));
    await screen.findByRole('alertdialog', { name: '退出登录' });
  };
  return { ...result, onLogout, openConfirmation, mount };
}

describe('Sidebar logout confirmation', () => {
  it('requires confirmation and allows cancelling without signing out', async () => {
    const { onLogout, openConfirmation } = fixture();
    await openConfirmation();
    expect(onLogout).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(onLogout).not.toHaveBeenCalled();
    await openConfirmation();
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }));
    expect(onLogout).toHaveBeenCalledOnce();
  });

  it('blocks duplicate confirmation and dismissal while signing out', async () => {
    const { onLogout, openConfirmation, rerender, mount } = fixture();
    await openConfirmation();
    rerender(mount(true));
    expect((screen.getByRole('button', { name: '正在退出…' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '取消' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(onLogout).not.toHaveBeenCalled();
  });
});

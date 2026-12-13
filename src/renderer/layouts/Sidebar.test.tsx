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

describe('Sidebar organization switcher in account menu', () => {
  it('shows active organization name and lets platform staff switch organizations from the avatar menu', async () => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { platform: 'darwin' } });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { personalCreditWallet: vi.fn().mockResolvedValue({ available: 100, total: 100 }) },
    });
    const onSelectOrganization = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          collapsed={false}
          width={260}
          view="workbench"
          loggingOut={false}
          pluginUpdateCount={0}
          snapshot={{
            user: { id: 'u-admin', displayName: 'Yeuolir', role: 'admin' },
            platform: 'darwin',
            update: { status: 'idle' },
          } as SeedSnapshot}
          activeOrganization={{ id: 'org-agimx', name: 'AGIMX' }}
          organizations={[
            { id: 'org-agimx', name: 'AGIMX', slug: 'agimx', grantedPluginCount: 2 },
            { id: 'org-sinno', name: 'Sinno VPN', slug: 'sinno', grantedPluginCount: 1 },
          ]}
          onSelectOrganization={onSelectOrganization}
          onNavigate={vi.fn()}
          onOpenPlugin={vi.fn()}
          onShowPluginUpdates={vi.fn()}
          onLogout={vi.fn()}
          onDownloadUpdate={vi.fn()}
          onInstallUpdate={vi.fn()}
          onOpenPersonalWallet={vi.fn()}
          onToggle={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(screen.getByText('AGIMX').getAttribute('data-slot')).toBe('sidebar-active-org-name');
    fireEvent.click(screen.getByRole('button', { name: /Yeuolir/ }));

    expect(screen.getByText('切换组织')).toBeTruthy();
    const agimxItem = screen.getByRole('menuitemradio', { name: 'AGIMX' });
    const sinnoItem = screen.getByRole('menuitemradio', { name: 'Sinno VPN' });
    expect(agimxItem.getAttribute('aria-checked')).toBe('true');
    expect(sinnoItem.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(sinnoItem);
    expect(onSelectOrganization).toHaveBeenCalledWith('org-sinno');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it('hides the organization switcher for regular users while still showing their organization subtitle if present', () => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { platform: 'darwin' } });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { personalCreditWallet: vi.fn().mockResolvedValue({ available: 100, total: 100 }) },
    });
    render(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          collapsed={false}
          width={260}
          view="workbench"
          loggingOut={false}
          pluginUpdateCount={0}
          snapshot={{
            user: { id: 'u-normal', displayName: 'Regular User', role: 'user' },
            platform: 'darwin',
            update: { status: 'idle' },
          } as SeedSnapshot}
          activeOrganization={{ id: 'org-agimx', name: 'AGIMX' }}
          organizations={undefined}
          onNavigate={vi.fn()}
          onOpenPlugin={vi.fn()}
          onShowPluginUpdates={vi.fn()}
          onLogout={vi.fn()}
          onDownloadUpdate={vi.fn()}
          onInstallUpdate={vi.fn()}
          onOpenPersonalWallet={vi.fn()}
          onToggle={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(screen.getByText('AGIMX')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Regular User/ }));
    expect(screen.queryByText('切换组织')).toBeNull();
    expect(screen.queryByRole('menuitemradio')).toBeNull();
  });
});

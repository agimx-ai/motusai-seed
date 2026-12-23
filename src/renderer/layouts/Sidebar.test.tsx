// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
  function mountAdminSidebar(
    organizations = [
      { id: 'org-agimx', name: 'AGIMX', slug: 'agimx', grantedPluginCount: 2 },
      { id: 'org-sinno', name: 'Sinno VPN', slug: 'sinno', grantedPluginCount: 1 },
    ],
  ) {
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
          organizations={organizations}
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
    return { onSelectOrganization };
  }

  it('shows compact switcher trigger and expands organization submenu on hover', async () => {
    const { onSelectOrganization } = mountAdminSidebar();

    expect(screen.getByText('AGIMX').getAttribute('data-slot')).toBe('sidebar-active-org-name');
    fireEvent.click(screen.getByRole('button', { name: /Yeuolir/ }));

    const trigger = screen.getByRole('menuitem', { name: /切换组织/ });
    expect(trigger).toBeTruthy();
    expect(screen.queryByRole('menuitemradio')).toBeNull();

    fireEvent.mouseEnter(trigger);

    const submenu = document.getElementById('account-org-submenu');
    expect(submenu).toBeTruthy();
    const agimxItem = screen.getByRole('menuitemradio', { name: 'AGIMX' });
    const sinnoItem = screen.getByRole('menuitemradio', { name: 'Sinno VPN' });
    expect(agimxItem.getAttribute('aria-checked')).toBe('true');
    expect(sinnoItem.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(sinnoItem);
    expect(onSelectOrganization).toHaveBeenCalledWith('org-sinno');
    await waitFor(() => {
      expect(document.getElementById('account-org-submenu')).toBeNull();
      expect(screen.queryByRole('menu')).toBeNull();
    });
  });

  it('supports click toggle, closes submenu when hovering another menuitem, and handles Escape in two steps', () => {
    mountAdminSidebar();

    fireEvent.click(screen.getByRole('button', { name: /Yeuolir/ }));
    const trigger = screen.getByRole('menuitem', { name: /切换组织/ });

    // Click toggles submenu open and closed
    fireEvent.click(trigger);
    expect(document.getElementById('account-org-submenu')).toBeTruthy();
    fireEvent.click(trigger);
    expect(document.getElementById('account-org-submenu')).toBeNull();

    // Hovering Settings closes open submenu immediately
    fireEvent.mouseEnter(trigger);
    expect(document.getElementById('account-org-submenu')).toBeTruthy();
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: '设置' }));
    expect(document.getElementById('account-org-submenu')).toBeNull();
    expect(document.getElementById('account-menu')).toBeTruthy();

    // First Escape closes submenu only; second Escape closes main account menu
    fireEvent.mouseEnter(trigger);
    expect(document.getElementById('account-org-submenu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.getElementById('account-org-submenu')).toBeNull();
    expect(document.getElementById('account-menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.getElementById('account-menu')).toBeNull();
  });

  it('uses the shared tooltip for both active organization labels without native title hints', async () => {
    mountAdminSidebar();
    const user = userEvent.setup();
    const subtitle = screen.getByText('AGIMX');
    expect(subtitle.hasAttribute('title')).toBe(false);
    await user.hover(subtitle);
    expect((await screen.findByRole('tooltip')).closest('[data-slot="tooltip-content"]')?.className).toContain('seed-tooltip-content');
    await user.unhover(subtitle);

    await user.click(screen.getByRole('button', { name: /Yeuolir/ }));
    const trigger = screen.getByRole('menuitem', { name: /切换组织/ });
    const menuOrganization = within(trigger).getByText('AGIMX');
    expect(menuOrganization.hasAttribute('title')).toBe(false);
    await user.hover(menuOrganization);
    expect((await screen.findByRole('tooltip')).closest('[data-slot="tooltip-content"]')?.className).toContain('seed-tooltip-content');
    expect(document.getElementById('account-org-submenu')).toBeTruthy();
  });

  it('shows search filter in organization submenu when there are 8 or more organizations', () => {
    const manyOrgs = [
      { id: 'org-agimx', name: 'AGIMX', slug: 'agimx', grantedPluginCount: 2 },
      { id: 'org-sinno', name: 'Sinno', slug: 'sinno', grantedPluginCount: 1 },
      { id: 'org-sinno-vpn', name: 'Sinno VPN', slug: 'sinno-vpn', grantedPluginCount: 1 },
      { id: 'org-aisol', name: '爱索尔', slug: 'aisol', grantedPluginCount: 1 },
      { id: 'org-aisol-vpn', name: '爱索尔 VPN', slug: 'aisol-vpn', grantedPluginCount: 1 },
      { id: 'org-wuxi', name: '药明生物', slug: 'wuxi', grantedPluginCount: 1 },
      { id: 'org-alpha', name: 'Alpha Mfg', slug: 'alpha', grantedPluginCount: 1 },
      { id: 'org-beta', name: 'Beta Tech', slug: 'beta', grantedPluginCount: 1 },
    ];
    mountAdminSidebar(manyOrgs);

    fireEvent.click(screen.getByRole('button', { name: /Yeuolir/ }));
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: /切换组织/ }));

    const searchInput = screen.getByRole('searchbox', { name: '搜索组织…' });
    fireEvent.change(searchInput, { target: { value: 'vpn' } });
    expect(screen.getAllByRole('menuitemradio').map((el) => el.textContent)).toEqual(['Sinno VPN', '爱索尔 VPN']);

    fireEvent.change(searchInput, { target: { value: '不存在的组织' } });
    expect(screen.queryByRole('menuitemradio')).toBeNull();
    expect(screen.getByText('未找到匹配的组织')).toBeTruthy();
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
    expect(document.getElementById('account-org-submenu')).toBeNull();
  });

  it('omits the sidebar collapse button from the Windows brand row because it lives in the Windows titlebar', () => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { platform: 'win32' } });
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
            user: { id: 'u-win', displayName: 'Win User', role: 'user' },
            platform: 'win32',
            update: { status: 'idle' },
          } as SeedSnapshot}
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

    expect(screen.queryByRole('button', { name: '收起侧边栏' })).toBeNull();
  });

  it('hides personal credit card, usage ring, low-credit alert, and wallet polling in enterprise Edge mode', async () => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { platform: 'darwin' } });
    const personalCreditWallet = vi.fn().mockResolvedValue({ available: 5, total: 100 });
    Object.defineProperty(window, 'motusSeed', { configurable: true, value: { personalCreditWallet } });
    const onNavigate = vi.fn();
    render(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          collapsed={false}
          width={260}
          view="workbench"
          loggingOut={false}
          pluginUpdateCount={0}
          activeOrganization={{ id: 'org-1', name: 'Agimx' }}
          snapshot={{
            user: { id: 'u-edge', displayName: 'Edge User', role: 'user' },
            platform: 'darwin',
            update: { status: 'idle' },
            enterpriseCloudActive: true,
          } as SeedSnapshot}
          onNavigate={onNavigate}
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

    expect(personalCreditWallet).not.toHaveBeenCalled();
    expect(screen.queryByRole('meter')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Edge User/ }));
    expect(screen.queryByText('积分余额')).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '充值' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /明细/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Edge User/ })).toBeNull();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('omits the duplicate top divider above Switch Organization when personal credits are hidden', () => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { platform: 'darwin' } });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { personalCreditWallet: vi.fn().mockResolvedValue({ available: 100, total: 100 }) },
    });
    const orgs = [
      { id: 'org-1', name: 'Agimx' },
      { id: 'org-2', name: 'Sinno' },
    ];
    const baseProps = {
      collapsed: false,
      width: 260,
      view: 'workbench' as const,
      loggingOut: false,
      pluginUpdateCount: 0,
      activeOrganization: orgs[0],
      organizations: orgs,
      onSelectOrganization: vi.fn(),
      onNavigate: vi.fn(),
      onOpenPlugin: vi.fn(),
      onShowPluginUpdates: vi.fn(),
      onLogout: vi.fn(),
      onDownloadUpdate: vi.fn(),
      onInstallUpdate: vi.fn(),
      onOpenPersonalWallet: vi.fn(),
      onToggle: vi.fn(),
    };

    const hidden = render(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          {...baseProps}
          snapshot={{
            user: { id: 'u-edge', displayName: 'Yeuolir', role: 'admin' },
            platform: 'darwin',
            update: { status: 'idle' },
            enterpriseCloudActive: true,
          } as SeedSnapshot}
        />
      </I18nextProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Yeuolir/ }));
    expect(screen.getByRole('menuitem', { name: /切换组织/ }).parentElement?.className).not.toContain('border-t');
    hidden.unmount();

    render(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          {...baseProps}
          snapshot={{
            user: { id: 'u-edge', displayName: 'Yeuolir', role: 'admin' },
            platform: 'darwin',
            update: { status: 'idle' },
          } as SeedSnapshot}
        />
      </I18nextProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Yeuolir/ }));
    expect(screen.getByRole('menuitem', { name: /切换组织/ }).parentElement?.className).toContain('border-t');
  });
});

describe('Sidebar enterprise branding header', () => {
  function mountWithBranding(options: {
    enterpriseCloudActive?: boolean;
    resolvedTheme?: 'light' | 'dark';
    enterpriseBranding?: SeedSnapshot['enterpriseBranding'];
  }) {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { platform: 'darwin' } });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { personalCreditWallet: vi.fn().mockResolvedValue({ available: 100, total: 100 }) },
    });
    return render(
      <I18nextProvider i18n={i18n}>
        <Sidebar
          collapsed={false}
          width={260}
          view="workbench"
          resolvedTheme={options.resolvedTheme ?? 'light'}
          loggingOut={false}
          pluginUpdateCount={0}
          snapshot={{
            user: { id: 'u-1', displayName: 'Yeuolir' },
            platform: 'darwin',
            update: { status: 'idle' },
            enterpriseCloudActive: options.enterpriseCloudActive ?? false,
            enterpriseBranding: options.enterpriseBranding ?? null,
          } as SeedSnapshot}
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
  }

  it('ignores enterprise branding in personal mode and keeps default app name', () => {
    mountWithBranding({
      enterpriseCloudActive: false,
      enterpriseBranding: {
        mode: 'text',
        name: '华南 AI',
        logoUrl: null,
        logoDarkUrl: null,
        iconUrl: null,
        iconDarkUrl: null,
      },
    });
    expect(screen.getByText('MotusAI 小黑')).toBeTruthy();
    expect(screen.queryByText('华南 AI')).toBeNull();
  });

  it('renders text, icon_text, and dark-mode full_logo in enterprise mode with error fallback', () => {
    const textView = mountWithBranding({
      enterpriseCloudActive: true,
      enterpriseBranding: {
        mode: 'text',
        name: '华南 AI',
        logoUrl: null,
        logoDarkUrl: null,
        iconUrl: null,
        iconDarkUrl: null,
      },
    });
    expect(screen.getByText('华南 AI')).toBeTruthy();
    textView.unmount();

    const iconView = mountWithBranding({
      enterpriseCloudActive: true,
      enterpriseBranding: {
        mode: 'icon_text',
        name: '一厂助手',
        logoUrl: null,
        logoDarkUrl: null,
        iconUrl: 'https://edge.example.com/icon-light.png',
        iconDarkUrl: 'https://edge.example.com/icon-dark.png',
      },
    });
    const iconImg = iconView.container.querySelector('img[src="https://edge.example.com/icon-light.png"]');
    expect(iconImg).toBeTruthy();
    expect(screen.getByText('一厂助手')).toBeTruthy();
    iconView.unmount();

    const logoView = mountWithBranding({
      enterpriseCloudActive: true,
      resolvedTheme: 'dark',
      enterpriseBranding: {
        mode: 'full_logo',
        name: '回退名称',
        logoUrl: 'https://edge.example.com/logo-light.png',
        logoDarkUrl: 'https://edge.example.com/logo-dark.png',
        iconUrl: null,
        iconDarkUrl: null,
      },
    });
    const logoImg = logoView.container.querySelector('img[src="https://edge.example.com/logo-dark.png"]')!;
    expect(logoImg).toBeTruthy();
    expect(screen.queryByText('回退名称')).toBeNull();
    // Simulate broken logo URL -> falls back to brand name text
    fireEvent.error(logoImg);
    expect(screen.getByText('回退名称')).toBeTruthy();
  });
});

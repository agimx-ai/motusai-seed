// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedInstalledPlugin } from '../../shared/contracts';
import { pluginSidebar } from '../features/plugins/plugin-sidebar';
import { seedI18nResources } from '../i18n/resources';
import { SidebarNotificationBell } from './SidebarNotificationBell';

afterEach(() => {
  cleanup();
});

function renderBell(props: {
  pluginUpdateCount?: number;
  experienceTipCount?: number;
  collapsed?: boolean;
  plugins?: readonly Pick<SeedInstalledPlugin, 'id' | 'organization' | 'name'>[];
  debugOrganization?: { id: string; name: string } | null;
  onShowPluginUpdates?: () => void;
  onShowExperienceTips?: () => void;
}) {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  return render(
    <I18nextProvider i18n={i18n}>
      <SidebarNotificationBell
        pluginUpdateCount={props.pluginUpdateCount ?? 0}
        experienceTipCount={props.experienceTipCount ?? 0}
        collapsed={props.collapsed}
        plugins={props.plugins}
        debugOrganization={props.debugOrganization}
        onShowPluginUpdates={props.onShowPluginUpdates ?? vi.fn()}
        onShowExperienceTips={props.onShowExperienceTips ?? vi.fn()}
      />
    </I18nextProvider>,
  );
}

describe('SidebarNotificationBell notification center popover', () => {
  it('opens an empty-state popover when there are no notifications without navigating away', async () => {
    const onShowPluginUpdates = vi.fn();
    const onShowExperienceTips = vi.fn();
    renderBell({ onShowPluginUpdates, onShowExperienceTips });

    const bell = screen.getByRole('button', { name: '通知' });
    bell.getBoundingClientRect = () =>
      ({
        top: 44,
        left: 190,
        right: 218,
        bottom: 72,
        width: 28,
        height: 28,
        x: 190,
        y: 44,
        toJSON: () => ({}),
      }) as DOMRect;
    fireEvent.click(bell);

    const dialog = await screen.findByRole('dialog', { name: '通知' });
    expect(dialog).toBeTruthy();
    expect(dialog.style.left).toBe('74px');
    expect(dialog.style.transformOrigin).toBe('130px 0px');
    expect(dialog.style.top).toBe('74px');
    expect(screen.getByText('暂无新通知')).toBeTruthy();
    expect(screen.getByText('插件更新、技巧动态等提醒会汇总在这里')).toBeTruthy();
    expect(onShowPluginUpdates).not.toHaveBeenCalled();
    expect(onShowExperienceTips).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '通知' })).toBeNull();
    });
  });

  it('lists plugin updates and experience tips, routes on item click, and closes on toggle or collapse', async () => {
    const onShowPluginUpdates = vi.fn();
    const onShowExperienceTips = vi.fn();
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <SidebarNotificationBell
          pluginUpdateCount={2}
          experienceTipCount={3}
          collapsed={false}
          onShowPluginUpdates={onShowPluginUpdates}
          onShowExperienceTips={onShowExperienceTips}
        />
      </I18nextProvider>,
    );

    const bell = screen.getByRole('button', { name: '5 条通知' });
    fireEvent.click(bell);

    expect(await screen.findByRole('dialog', { name: '通知' })).toBeTruthy();
    expect(screen.getByText('有 2 个插件可更新')).toBeTruthy();
    expect(screen.getByText('有 3 条新技巧或投稿动态')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /插件更新/ }));
    expect(onShowPluginUpdates).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '通知' })).toBeNull();
    });

    fireEvent.click(bell);
    expect(await screen.findByRole('dialog', { name: '通知' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /技巧动态/ }));
    expect(onShowExperienceTips).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '通知' })).toBeNull();
    });

    // Toggling open then collapsing sidebar closes popover cleanly
    fireEvent.click(bell);
    expect(await screen.findByRole('dialog', { name: '通知' })).toBeTruthy();
    rerender(
      <I18nextProvider i18n={i18n}>
        <SidebarNotificationBell
          pluginUpdateCount={2}
          experienceTipCount={3}
          collapsed={true}
          onShowPluginUpdates={onShowPluginUpdates}
          onShowExperienceTips={onShowExperienceTips}
        />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '通知' })).toBeNull();
    });
  });

  it('aggregates and renders plugin-registered notifications dynamically and clears when badge becomes 0', async () => {
    const owner = pluginSidebar.attach('com.example.edge');
    const onSelect = vi.fn();
    const handle = owner.api.register({
      id: 'wb-notifications',
      title: '工作台通知',
      description: '有 2 条未读工作台分享或更新',
      icon: 'users',
      badge: 2,
      parent: { host: 'notifications' },
      onSelect,
    });

    try {
      renderBell({ pluginUpdateCount: 1 });
      const bell = screen.getByRole('button', { name: '3 条通知' });
      fireEvent.click(bell);

      expect(await screen.findByRole('dialog', { name: '通知' })).toBeTruthy();
      expect(screen.getByText('工作台通知')).toBeTruthy();
      expect(screen.getByText('有 2 条未读工作台分享或更新')).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: /工作台通知/ }));
      expect(onSelect).toHaveBeenCalledOnce();
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: '通知' })).toBeNull();
      });

      handle.update({ badge: 0 });
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '1 条通知' })).toBeTruthy();
      });
    } finally {
      owner.dispose();
    }
  });

  it('shows distinct organization badges and resolves numeric Lucide icons like share-2 across multi-org plugin instances', async () => {
    const ownerAgimx = pluginSidebar.attach('com.motusai.seed.edge.org-agimx');
    const ownerSinno = pluginSidebar.attach('com.motusai.seed.edge.org-sinno');
    const onSelectAgimx = vi.fn();
    const onSelectSinno = vi.fn();
    ownerAgimx.api.register({
      id: 'workbench-notifications',
      title: '工作台通知',
      description: '有 3 条工作台分享或更新',
      icon: 'share-2',
      badge: 3,
      parent: { host: 'notifications' },
      onSelect: onSelectAgimx,
    });
    ownerSinno.api.register({
      id: 'workbench-notifications',
      title: '工作台通知',
      description: '有 1 条工作台分享或更新',
      icon: 'share-2',
      badge: 1,
      parent: { host: 'notifications' },
      onSelect: onSelectSinno,
    });

    try {
      const plugins = [
        {
          id: 'com.motusai.seed.edge.org-agimx',
          name: { zh_Hans: 'AGIMX 数据网关', en_US: 'AGIMX Data Gateway' },
          organization: { id: 'agimx', name: 'AGIMX' },
        },
        {
          id: 'com.motusai.seed.edge.org-sinno',
          name: { zh_Hans: 'Sinno 数据网关', en_US: 'Sinno Data Gateway' },
          organization: { id: 'sinno', name: 'Sinno' },
        },
      ];
      renderBell({ plugins });

      const bell = screen.getByRole('button', { name: '4 条通知' });
      fireEvent.click(bell);

      const dialog = await screen.findByRole('dialog', { name: '通知' });
      const badges = dialog.querySelectorAll('[data-slot="notification-org-badge"]');
      expect(Array.from(badges).map((node) => node.textContent)).toEqual(['AGIMX', 'Sinno']);
      expect(dialog.querySelectorAll('svg.lucide-share2').length).toBeGreaterThanOrEqual(2);
      expect(dialog.querySelector('svg.lucide-circle')).toBeNull();

      fireEvent.click(screen.getByRole('button', { name: /Sinno/ }));
      expect(onSelectSinno).toHaveBeenCalledOnce();
      expect(onSelectAgimx).not.toHaveBeenCalled();
    } finally {
      ownerAgimx.dispose();
      ownerSinno.dispose();
    }
  });

  it('filters out non-visible org notifications and hides redundant org badge in single-org view', async () => {
    const ownerAgimx = pluginSidebar.attach('com.motusai.seed.edge.org-agimx');
    const ownerSinno = pluginSidebar.attach('com.motusai.seed.edge.org-sinno');
    ownerAgimx.api.register({
      id: 'workbench-notifications',
      title: '工作台通知',
      description: '有 3 条工作台分享或更新',
      icon: 'share-2',
      badge: 3,
      parent: { host: 'notifications' },
      onSelect: vi.fn(),
    });
    ownerSinno.api.register({
      id: 'workbench-notifications',
      title: '工作台通知',
      description: '有 1 条工作台分享或更新',
      icon: 'share-2',
      badge: 1,
      parent: { host: 'notifications' },
      onSelect: vi.fn(),
    });

    try {
      renderBell({
        plugins: [
          {
            id: 'com.motusai.seed.edge.org-agimx',
            name: { zh_Hans: 'AGIMX 数据网关', en_US: 'AGIMX Data Gateway' },
            organization: { id: 'agimx', name: 'AGIMX' },
          },
        ],
        debugOrganization: { id: 'agimx', name: 'AGIMX' },
      });

      const bell = screen.getByRole('button', { name: '3 条通知' });
      fireEvent.click(bell);

      const dialog = await screen.findByRole('dialog', { name: '通知' });
      expect(dialog.querySelectorAll('[data-slot="notification-org-badge"]')).toHaveLength(0);
      expect(screen.getByText('有 3 条工作台分享或更新')).toBeTruthy();
      expect(screen.queryByText('有 1 条工作台分享或更新')).toBeNull();
    } finally {
      ownerAgimx.dispose();
      ownerSinno.dispose();
    }
  });
});

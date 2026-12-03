// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
});

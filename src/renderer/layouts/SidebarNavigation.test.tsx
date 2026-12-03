// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { createPluginResources } from '@motus-ai/seed-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../i18n/resources';
import { pluginSidebar } from '../features/plugins/plugin-sidebar';
import { workbenchSidebar } from '../features/workbench/workbench-sidebar-store';
import { SidebarNavigation } from './SidebarNavigation';

const dispose: Array<() => void> = [];
afterEach(() => {
  cleanup();
  dispose.splice(0).forEach((release) => release());
  workbenchSidebar.resetForTest();
});
function fixture() {
  workbenchSidebar.resetForTest({
    loaded: true,
    activeAppId: 'quality-board',
    creatingNew: false,
    runningAppIds: [],
    apps: [
      {
        id: 'quality-board',
        name: 'Quality Board',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 0,
        updatedAt: '2026-11-26T06:00:00Z',
      },
      {
        id: 'login-demo',
        name: 'Login Prototype',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 1,
        updatedAt: '2026-11-26T05:00:00Z',
      },
    ],
  });
  const resources = createPluginResources('seed-plugin://docs/main.js', ['light.svg', 'dark.svg']);
  const owner = pluginSidebar.attach('com.example.docs', resources.url);
  dispose.push(owner.dispose);
  const other = pluginSidebar.attach('com.example.status');
  dispose.push(other.dispose);
  owner.api.register({ id: 'group', title: 'Documents', icon: 'folder', parent: { host: 'overview' } });
  const action = vi.fn();
  owner.api.register({ id: 'new', title: 'New document', parent: { host: 'overview' }, onSelect: action });
  const handle = owner.api.register({
    id: 'inbox',
    title: 'Inbox',
    parent: { item: 'group' },
    view: 'inbox',
    badge: 2,
  });
  other.api.register({ id: 'monitor', title: 'Monitor', view: 'dashboard' });
  other.api.register({ id: 'quick-chat', title: 'Start group chat', parent: { host: 'quick-actions' }, onSelect: vi.fn() });
  const i18n = i18next.createInstance();
  void i18n.init({ lng: 'en-US', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  const open = vi.fn();
  dispose.push(pluginSidebar.onOpen(open));
  const navigate = vi.fn();
  const result = render(
    <I18nextProvider i18n={i18n}>
      <SidebarNavigation view="plugin-view" selectedKey="com.example.docs:inbox" onNavigate={navigate} onOpenPlugin={open} />
    </I18nextProvider>,
  );
  return { ...result, handle, open, navigate, action };
}
describe('host-rendered plugin and workbench navigation', () => {
  it('executes an action without navigating away from the current page', () => {
    const { action, open, navigate } = fixture();
    fireEvent.click(screen.getByRole('button', { name: 'New document' }));
    expect(action).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Inbox, 2' }).getAttribute('aria-current')).toBe('page');
  });
  it('renders the configured navigation icon', () => {
    const { handle } = fixture();
    act(() => handle.update({ icon: 'messages-square' }));
    const button = screen.getByRole('button', { name: 'Inbox, 2' });
    expect(button.querySelector('svg.lucide-messages-square')).not.toBeNull();
    expect(button.querySelectorAll('img')).toHaveLength(0);
  });
  it('renders theme variants from the owning plugin and supports a single SVG', () => {
    const { handle } = fixture();
    const button = screen.getByRole('button', { name: 'Inbox, 2' });
    act(() => handle.update({ iconAsset: { light: 'light.svg', dark: 'dark.svg' } }));
    expect(button.querySelector('.seed-themed-icon-light')?.getAttribute('src')).toBe('seed-plugin://docs/light.svg');
    expect(button.querySelector('.seed-themed-icon-dark')?.getAttribute('src')).toBe('seed-plugin://docs/dark.svg');
    act(() => handle.update({ iconAsset: { light: 'light.svg' } }));
    expect(button.querySelectorAll('img')).toHaveLength(1);
    expect(button.querySelector('img')?.className).not.toContain('seed-themed-icon-light');
  });
  it('renders New Workbench button, Plugins, Tips, and interactive Workspace apps list', () => {
    const { open, navigate } = fixture();
    const wbAction = vi.fn();
    dispose.push(workbenchSidebar.onAction(wbAction));

    expect(screen.getByRole('button', { name: 'New Workbench' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Plugins' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Tips' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Companion' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Activity log' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start group chat' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Quality Board' }));
    expect(navigate).toHaveBeenCalledWith('workbench');
    expect(wbAction).toHaveBeenCalledWith({ type: 'select', appId: 'quality-board' });

    fireEvent.click(screen.getByRole('button', { name: 'New Workbench' }));
    expect(wbAction).toHaveBeenCalledWith({ type: 'create' });

    fireEvent.click(screen.getByRole('button', { name: 'Monitor' }));
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ pluginId: 'com.example.status', view: 'dashboard' }));
    expect(screen.getByRole('navigation').querySelectorAll('iframe')).toHaveLength(0);
  });
  it('keeps expand controls separate from page actions and updates badges without remounting', () => {
    const { handle, open } = fixture();
    fireEvent.click(screen.getByRole('button', { name: 'Documents' }));
    expect(screen.queryByRole('button', { name: 'Inbox, 2' })).toBeNull();
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Documents' }));
    const button = screen.getByRole('button', { name: 'Inbox, 2' });
    act(() => handle.update({ badge: 4 }));
    expect(screen.getByRole('button', { name: 'Inbox, 4' })).toBe(button);
    act(() => handle.dispose());
    expect(screen.queryByRole('button', { name: 'Inbox, 4' })).toBeNull();
  });

  it('sorts pinned workbench apps first and shows a pin indicator', () => {
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'older-pinned',
      creatingNew: false,
      runningAppIds: [],
      apps: [
        {
          id: 'newer-unpinned',
          name: 'Newer App',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T09:00:00Z',
        },
        {
          id: 'older-pinned',
          name: 'Pinned App',
          description: '',
          icon: 'layout-grid',
          pinned: true,
          order: 1,
          updatedAt: '2026-11-27T09:00:00Z',
        },
      ],
    });
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    render(
      <I18nextProvider i18n={i18n}>
        <SidebarNavigation view="workbench" onNavigate={vi.fn()} onOpenPlugin={vi.fn()} />
      </I18nextProvider>,
    );

    const list = screen.getByRole('list', { name: '工作台' });
    const buttons = Array.from(list.querySelectorAll('button'));
    expect(buttons[0]?.textContent).toContain('Pinned App');
    expect(buttons[1]?.textContent).toContain('Newer App');
    expect(screen.getByLabelText('已置顶')).toBeTruthy();
  });

  it('shows spinning loader in sidebar when pendingAskAppIds is restored from snapshot after restart', () => {
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'quality-board',
      creatingNew: false,
      runningAppIds: [],
      pendingAskAppIds: ['quality-board'],
      apps: [
        {
          id: 'quality-board',
          name: 'Quality Board',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-26T06:00:00Z',
        },
      ],
    });
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    render(
      <I18nextProvider i18n={i18n}>
        <SidebarNavigation view="workbench" onNavigate={vi.fn()} onOpenPlugin={vi.fn()} />
      </I18nextProvider>,
    );

    const button = screen.getByRole('button', { name: 'Quality Board' });
    expect(button.querySelector('.animate-spin')).toBeTruthy();

    act(() => {
      workbenchSidebar.setAppPendingAsk('quality-board', false);
    });
    expect(button.querySelector('.animate-spin')).toBeNull();
  });

  it('colors the leading icon green for running workbenches, reverts to gray when stopped, and dispatches reload/stop from context menu', async () => {
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      runningAppIds: [],
      mountedAppIds: ['app-1', 'app-2'],
      apps: [
        {
          id: 'app-1',
          name: 'Active Workbench',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T09:00:00Z',
        },
        {
          id: 'app-2',
          name: 'Background Workbench',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 1,
          updatedAt: '2026-11-28T08:00:00Z',
        },
        {
          id: 'app-3',
          name: 'Stopped Workbench',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 2,
          updatedAt: '2026-11-28T07:00:00Z',
        },
      ],
    });
    const wbAction = vi.fn();
    dispose.push(workbenchSidebar.onAction(wbAction));

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    render(
      <I18nextProvider i18n={i18n}>
        <SidebarNavigation view="workbench" onNavigate={vi.fn()} onOpenPlugin={vi.fn()} />
      </I18nextProvider>,
    );

    const list = screen.getByRole('list', { name: '工作台' });
    const buttons = Array.from(list.querySelectorAll('button'));
    expect(buttons).toHaveLength(3);
    expect(list.querySelector('[data-workbench-bg-running="true"]')).toBeNull();

    const icon1 = buttons[0]?.querySelector('[data-workbench-running-icon="true"]');
    const icon2 = buttons[1]?.querySelector('[data-workbench-running-icon="true"]');
    const icon3Stopped = buttons[2]?.querySelector('[data-workbench-running-icon="true"]');
    expect(icon1?.className).toContain('text-emerald-600');
    expect(icon2?.className).toContain('text-emerald-600');
    expect(icon3Stopped).toBeNull();
    expect(buttons[2]?.querySelector('span')?.className).toContain('text-foreground/55');

    fireEvent.contextMenu(buttons[1]!, { clientX: 120, clientY: 160 });
    const reloadItem = await screen.findByRole('menuitem', { name: '重新加载' });
    fireEvent.click(reloadItem);
    expect(wbAction).toHaveBeenLastCalledWith({ type: 'reload', appId: 'app-2' });

    fireEvent.contextMenu(buttons[1]!, { clientX: 120, clientY: 160 });
    const stopItem = await screen.findByRole('menuitem', { name: '停止运行' });
    expect(stopItem.className).toContain('text-destructive');
    fireEvent.click(stopItem);
    expect(wbAction).toHaveBeenLastCalledWith({ type: 'stop', appId: 'app-2' });

    // Stopping app-2 reverts its leading icon back to gray immediately
    act(() => {
      workbenchSidebar.setMountedAppIds(['app-1']);
    });
    expect(buttons[1]?.querySelector('[data-workbench-running-icon="true"]')).toBeNull();
    expect(buttons[1]?.querySelector('span')?.className).toContain('text-foreground/55');
  });

  it('shows shimmer skeleton rows while workbench apps have not loaded instead of flashing empty state', () => {
    workbenchSidebar.resetForTest({
      loaded: false,
      apps: [],
      activeAppId: '',
      creatingNew: true,
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <SidebarNavigation view="workbench" onNavigate={vi.fn()} onOpenPlugin={vi.fn()} />
      </I18nextProvider>,
    );

    const skeleton = container.querySelector('[data-slot="workbench-sidebar-skeleton"]');
    expect(skeleton).not.toBeNull();
    expect(skeleton?.getAttribute('role')).toBe('status');
    expect(skeleton?.getAttribute('aria-busy')).toBe('true');
    expect(skeleton?.querySelectorAll('.seed-skeleton-shimmer').length).toBeGreaterThanOrEqual(10);
    expect(screen.queryByText(/暂无应用/)).toBeNull();

    // Once snapshot finishes loading with 0 apps, skeleton clears and empty message appears
    act(() => {
      workbenchSidebar.syncFromSnapshot({
        ready: true,
        rootDir: '',
        manifest: {
          schemaVersion: 1,
          workbenchApiVersion: 1,
          activeAppId: '',
          apps: [],
        },
        catalog: { schema_version: 1, generated_at: '', datasets: [] },
        bundles: {},
        lastRuntimeErrors: {},
        pendingAskAppIds: [],
      });
    });

    expect(container.querySelector('[data-slot="workbench-sidebar-skeleton"]')).toBeNull();
    expect(screen.getByText(/暂无应用/)).toBeTruthy();
  });
});

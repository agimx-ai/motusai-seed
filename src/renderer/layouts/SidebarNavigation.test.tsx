// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { createPluginResources, toast } from '@motus-ai/seed-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../i18n/resources';
import { pluginSidebar } from '../features/plugins/plugin-sidebar';
import { workbenchSidebar, type WorkbenchSidebarAction } from '../features/workbench/workbench-sidebar-store';
import { SidebarNavigation } from './SidebarNavigation';

const originalMotusWindow = (window as { motusWindow?: unknown }).motusWindow;
const dispose: Array<() => void> = [];
afterEach(() => {
  cleanup();
  dispose.splice(0).forEach((release) => release());
  vi.restoreAllMocks();
  if (originalMotusWindow === undefined) {
    delete (window as { motusWindow?: unknown }).motusWindow;
  } else {
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: originalMotusWindow });
  }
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

  it('colors the leading icon blue for running workbenches, reverts to gray when stopped, and dispatches reload/stop from context menu', async () => {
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
    expect(icon1?.className).toContain('text-[#007aff]');
    expect(icon2?.className).toContain('text-[#007aff]');
    expect(icon3Stopped).toBeNull();
    expect(buttons[2]?.querySelector('span')?.className).toContain('text-foreground/55');

    fireEvent.contextMenu(buttons[1]!, { clientX: 120, clientY: 160 });
    const reloadItem = await screen.findByRole('menuitem', { name: '重新加载' });
    fireEvent.click(reloadItem);
    expect(wbAction).toHaveBeenLastCalledWith({ type: 'reload', appId: 'app-2' });

    fireEvent.contextMenu(buttons[1]!, { clientX: 120, clientY: 160 });
    expect(screen.queryByRole('menuitem', { name: '停止运行' })).toBeNull();
    fireEvent.click(await screen.findByRole('menuitem', { name: '后台运行' }));
    expect(wbAction).toHaveBeenLastCalledWith({ type: 'toggle-background-run', appId: 'app-2' });

    act(() => {
      workbenchSidebar.setAppBackgroundRun('app-2', true);
    });
    expect(buttons[1]?.querySelector('[data-workbench-bg-running="true"]')?.getAttribute('title')).toBe('后台运行中');

    fireEvent.contextMenu(buttons[1]!, { clientX: 120, clientY: 160 });
    expect(screen.queryByRole('menuitem', { name: '后台运行' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '关闭后台运行' })).toBeNull();
    const stopItem = await screen.findByRole('menuitem', { name: '停止运行' });
    expect(stopItem.className).toContain('text-destructive');
    fireEvent.click(stopItem);
    expect(wbAction).toHaveBeenLastCalledWith({ type: 'stop', appId: 'app-2' });

    // Unmounted and not background-run shows Open only (neither 后台运行 nor 停止运行)
    fireEvent.contextMenu(buttons[2]!, { clientX: 120, clientY: 180 });
    expect(await screen.findByRole('menuitem', { name: '打开' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: '后台运行' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '停止运行' })).toBeNull();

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
    expect(screen.queryByText(/暂无工作台/)).toBeNull();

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
    expect(screen.getByText(/暂无工作台/)).toBeTruthy();
  });

  it('renders separate New Folder and Import buttons, supports nested folders, pinned-on-top, non-destructive delete, and drag/drop', async () => {
    const workbenchCall = vi.fn(async () => null);
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCall },
    });
    dispose.push(() => {
      delete (window as unknown as { motusSeed?: unknown }).motusSeed;
    });

    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-a',
      creatingNew: false,
      folders: [
        { id: 'f-parent', name: '财务中心', order: 0, updatedAt: '2026-12-07T00:00:00Z' },
        { id: 'f-child', name: '月度对账', parentId: 'f-parent', order: 0, updatedAt: '2026-12-07T00:00:00Z' },
      ],
      apps: [
        {
          id: 'app-pinned',
          name: '置顶协作台',
          description: '',
          icon: 'layout-grid',
          pinned: true,
          folderId: 'f-child',
          order: 0,
          updatedAt: '2026-12-01T00:00:00Z',
        },
        {
          id: 'app-nested',
          name: '对账工具',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          folderId: 'f-child',
          order: 0,
          updatedAt: '2026-12-07T01:00:00Z',
        },
        {
          id: 'app-a',
          name: '根目录看板',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-07T02:00:00Z',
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

    // 4 header icons: New Workbench, Search, New folder, Import .seedapp
    expect(screen.getByRole('button', { name: '新工作台' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '切换排序方式' })).toBeNull();
    expect(screen.getByRole('button', { name: '新建文件夹' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '导入 .seedapp' }));
    expect(wbAction).toHaveBeenCalledWith({ type: 'import' });

    // Pinned app appears at the very top even though it has folderId='f-child'
    const list = screen.getByRole('list', { name: '工作台' });
    const rowButtons = Array.from(list.querySelectorAll('button')).map((el) => el.textContent);
    expect(rowButtons[0]).toContain('置顶协作台');
    expect(rowButtons[1]).toContain('财务中心');
    expect(rowButtons[2]).toContain('月度对账');
    expect(rowButtons[3]).toContain('对账工具');
    expect(rowButtons[4]).toContain('根目录看板');

    // Create a new root folder inline via FolderPlus button
    fireEvent.click(screen.getByRole('button', { name: '新建文件夹' }));
    const newFolderInput = await screen.findByPlaceholderText('输入文件夹名称…');
    fireEvent.change(newFolderInput, { target: { value: '研发工具' } });
    fireEvent.keyDown(newFolderInput, { key: 'Enter' });
    expect(screen.getByRole('button', { name: /研发工具/ })).toBeTruthy();

    // Drag root app into '财务中心' folder
    const rootAppBtn = screen.getByRole('button', { name: /根目录看板/ });
    const parentFolderBtn = screen.getByRole('button', { name: /财务中心/ });
    const parentFolderLi = parentFolderBtn.closest('[data-workbench-folder-id="f-parent"]')!;
    fireEvent.dragStart(rootAppBtn);
    fireEvent.dragOver(parentFolderBtn.parentElement!);
    fireEvent.drop(parentFolderBtn.parentElement!);
    expect(workbenchSidebar.snapshot().apps.find((a) => a.id === 'app-a')?.folderId).toBe('f-parent');
    expect(parentFolderLi.textContent).toContain('根目录看板');

    // Delete non-empty subfolder '月度对账' -> '对账工具' stays intact and moves up to '财务中心'
    fireEvent.contextMenu(screen.getByRole('button', { name: /月度对账/ }), { clientX: 100, clientY: 120 });
    const folderMenu = await screen.findByRole('menu');
    expect(folderMenu.className).toContain('w-max');
    expect(folderMenu.className).not.toContain('min-w-[164px]');
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除文件夹' }));
    expect(screen.queryByRole('button', { name: /月度对账/ })).toBeNull();
    expect(workbenchSidebar.snapshot().apps.find((a) => a.id === 'app-nested')?.folderId).toBe('f-parent');

    // App context menu uses auto width and cascading submenu for '移动到…'
    fireEvent.contextMenu(screen.getByRole('button', { name: /对账工具/ }), { clientX: 100, clientY: 160 });
    const moveTrigger = await screen.findByRole('menuitem', { name: /移动到/ });
    expect(moveTrigger.closest('[role="menu"]')?.className).toContain('w-max');
    expect(document.querySelector('[data-workbench-move-submenu="true"]')).toBeNull();
    fireEvent.mouseEnter(moveTrigger, { clientX: 140, clientY: 180 });
    const submenu = document.querySelector('[data-workbench-move-submenu="true"]');
    expect(submenu).toBeTruthy();
    expect(submenu?.className).toContain('w-max');
    fireEvent.click(await screen.findByRole('menuitem', { name: /研发工具/ }));
    expect(document.querySelector('[data-workbench-move-submenu="true"]')).toBeNull();
    expect(workbenchSidebar.snapshot().apps.find((a) => a.id === 'app-nested')?.name).toBe('对账工具');
    expect(workbenchSidebar.snapshot().apps.find((a) => a.id === 'app-nested')?.folderId).not.toBe('f-parent');
  });

  it('renders top-right icon badges with 9+ cap, aggregates collapsed folder badges, and clears when stopped', () => {
    workbenchSidebar.resetForTest({
      loaded: true,
      apps: [
        {
          id: 'app-timer',
          name: '番茄时钟',
          description: '',
          icon: 'timer',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-10T00:00:00Z',
        },
        {
          id: 'app-dot',
          name: '轻量提醒',
          description: '',
          icon: 'bell',
          pinned: false,
          order: 1,
          updatedAt: '2026-12-10T00:00:00Z',
        },
        {
          id: 'app-child-1',
          name: '库存预警',
          description: '',
          icon: 'gauge',
          pinned: false,
          folderId: 'f-ops',
          order: 0,
          updatedAt: '2026-12-10T00:00:00Z',
        },
        {
          id: 'app-child-2',
          name: '质检日报',
          description: '',
          icon: 'file-text',
          pinned: false,
          folderId: 'f-ops',
          order: 1,
          updatedAt: '2026-12-10T00:00:00Z',
        },
      ],
      folders: [{ id: 'f-ops', name: '运营中心', parentId: null, order: 0, updatedAt: '2026-12-10T00:00:00Z' }],
      activeAppId: 'app-timer',
      creatingNew: false,
      mountedAppIds: ['app-timer', 'app-dot', 'app-child-1', 'app-child-2'],
    });
    act(() => {
      workbenchSidebar.setAppBadge('app-timer', { count: 3 });
      workbenchSidebar.setAppBadge('app-dot', { dot: true, tone: 'warning' });
      workbenchSidebar.setAppBadge('app-child-1', { count: 4, tone: 'info' });
      workbenchSidebar.setAppBadge('app-child-2', { count: 8, tone: 'danger' });
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    render(
      <I18nextProvider i18n={i18n}>
        <SidebarNavigation view="workbench" onNavigate={vi.fn()} onOpenPlugin={vi.fn()} />
      </I18nextProvider>,
    );

    const timerBtn = screen.getByRole('button', { name: '番茄时钟' });
    const timerBadge = timerBtn.querySelector('[data-workbench-badge="3"]');
    expect(timerBadge).toBeTruthy();
    expect(timerBadge?.getAttribute('data-workbench-badge-tone')).toBe('info');
    expect(timerBadge?.className).toContain('bg-info');

    const dotBtn = screen.getByRole('button', { name: '轻量提醒' });
    const dotBadge = dotBtn.querySelector('[data-workbench-badge="dot"]');
    expect(dotBadge).toBeTruthy();
    expect(dotBadge?.getAttribute('data-workbench-badge-tone')).toBe('warning');

    // Expanded folder shows child app badges and hides aggregate folder badge
    const folderBtn = screen.getByRole('button', { name: /运营中心/ });
    expect(folderBtn.querySelector('[data-workbench-badge]')).toBeNull();
    expect(screen.getByRole('button', { name: '库存预警' }).querySelector('[data-workbench-badge="4"]')).toBeTruthy();
    expect(screen.getByRole('button', { name: '质检日报' }).querySelector('[data-workbench-badge="8"]')).toBeTruthy();

    // Collapsing folder aggregates 4 + 8 = 12 -> "9+" with highest priority tone ("danger")
    fireEvent.click(folderBtn);
    const folderBadge = folderBtn.querySelector('[data-workbench-badge="9+"]');
    expect(folderBadge).toBeTruthy();
    expect(folderBadge?.getAttribute('data-workbench-badge-tone')).toBe('danger');

    // Expanding folder again hides aggregate badge and reveals child app badges
    fireEvent.click(folderBtn);
    expect(folderBtn.querySelector('[data-workbench-badge]')).toBeNull();
    expect(screen.getByRole('button', { name: '库存预警' }).querySelector('[data-workbench-badge="4"]')).toBeTruthy();

    // Stopping/unmounting 'app-timer' keeps its persisted badge
    act(() => {
      workbenchSidebar.setMountedAppIds(['app-dot', 'app-child-1', 'app-child-2']);
    });
    expect(screen.getByRole('button', { name: '番茄时钟' }).querySelector('[data-workbench-badge="3"]')).toBeTruthy();

    // Explicitly clearing 'app-timer' badge removes it
    act(() => {
      workbenchSidebar.clearAppBadge('app-timer');
    });
    expect(screen.getByRole('button', { name: '番茄时钟' }).querySelector('[data-workbench-badge]')).toBeNull();
  });

  it('shows shimmer skeleton rows and disables workbench toolbar actions while switching organizations', () => {
    workbenchSidebar.resetForTest({
      loaded: true,
      apps: [
        {
          id: 'app-existing',
          name: '旧组织沙盘',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-14T00:00:00Z',
        },
      ],
      activeAppId: 'app-existing',
      creatingNew: false,
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <SidebarNavigation view="workbench" workbenchLoading onNavigate={vi.fn()} onOpenPlugin={vi.fn()} />
      </I18nextProvider>,
    );

    expect(container.querySelector('[data-slot="workbench-sidebar-skeleton"]')).not.toBeNull();
    expect(screen.queryByText('旧组织沙盘')).toBeNull();
    expect(screen.queryByRole('button', { name: '切换排序方式' })).toBeNull();
    for (const label of ['新工作台', '搜索工作台应用', '新建文件夹', '导入 .seedapp']) {
      expect((screen.getByRole('button', { name: label }) as HTMLButtonElement).disabled).toBe(true);
    }
  });

  it('imports a dropped .seedapp file from the sidebar workbench dropzone without affecting internal reordering', () => {
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-a',
      creatingNew: false,
      apps: [
        {
          id: 'app-a',
          name: '根目录看板',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-14T00:00:00Z',
        },
      ],
      folders: [
        {
          id: 'f-parent',
          name: '财务中心',
          order: 0,
          updatedAt: '2026-12-14T00:00:00Z',
        },
      ],
    });

    const getPathForFile = vi.fn(() => '/tmp/demo.seedapp');
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { getPathForFile },
    });
    const actions: WorkbenchSidebarAction[] = [];
    dispose.push(workbenchSidebar.onAction((action) => actions.push(action)));
    const navigate = vi.fn();

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <SidebarNavigation view="plugins" onNavigate={navigate} onOpenPlugin={vi.fn()} />
      </I18nextProvider>,
    );

    const dropzone = container.querySelector('[data-slot="workbench-sidebar-dropzone"]') as HTMLElement | null;
    expect(dropzone).toBeTruthy();

    // 1. Internal tree drag never triggers the external file drop overlay
    const rootAppBtn = screen.getByRole('button', { name: /根目录看板/ });
    const parentFolderBtn = screen.getByRole('button', { name: /财务中心/ });
    fireEvent.dragStart(rootAppBtn);
    fireEvent.dragOver(parentFolderBtn.parentElement!);
    expect(container.querySelector('[data-slot="workbench-sidebar-drop-overlay"]')).toBeNull();
    fireEvent.drop(parentFolderBtn.parentElement!);
    fireEvent.dragEnd(rootAppBtn);
    expect(workbenchSidebar.snapshot().apps.find((a) => a.id === 'app-a')?.folderId).toBe('f-parent');

    // 2. Dropping a non-.seedapp file hides overlay, warns user, and does not dispatch import
    const warnSpy = vi.spyOn(toast, 'warning').mockImplementation(() => '');
    const txtFile = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    fireEvent.dragEnter(dropzone!, {
      dataTransfer: { types: ['Files'], files: [] },
    });
    expect(container.querySelector('[data-slot="workbench-sidebar-drop-overlay"]')).toBeTruthy();

    fireEvent.drop(dropzone!, {
      dataTransfer: { types: ['Files'], files: [txtFile] },
    });
    expect(container.querySelector('[data-slot="workbench-sidebar-drop-overlay"]')).toBeNull();
    expect(warnSpy).toHaveBeenCalledWith('请拖入 .seedapp 工作台应用包');
    expect(navigate).not.toHaveBeenCalled();
    expect(actions).toHaveLength(0);

    // 3. Dropping a .seedapp file resolves path, navigates to workbench, and dispatches import with archivePath
    const seedAppFile = new File(['zip-bytes'], 'demo.seedapp', { type: 'application/zip' });
    fireEvent.dragOver(dropzone!, {
      dataTransfer: { types: ['Files'], files: [] },
    });
    expect(container.querySelector('[data-slot="workbench-sidebar-drop-overlay"]')).toBeTruthy();

    fireEvent.drop(dropzone!, {
      dataTransfer: { types: ['Files'], files: [seedAppFile] },
    });
    expect(container.querySelector('[data-slot="workbench-sidebar-drop-overlay"]')).toBeNull();
    expect(getPathForFile).toHaveBeenCalledWith(seedAppFile);
    expect(navigate).toHaveBeenCalledWith('workbench');
    expect(actions).toEqual([{ type: 'import', archivePath: '/tmp/demo.seedapp' }]);
  });

  it('hides xiaohei, meeting, workmate, and delegate entries independently when their flags are false', () => {
    const first = render(
      <SidebarNavigation
        view="workbench"
        xiaoheiEnabled={false}
        meetingEnabled={false}
        workmateEnabled={false}
        delegateEnabled={false}
        onNavigate={vi.fn()}
        onOpenPlugin={vi.fn()}
      />,
    );
    expect(first.queryByText('nav.home')).toBeNull();
    expect(first.queryByText('nav.meeting')).toBeNull();
    expect(first.queryByText('nav.workmate')).toBeNull();
    expect(first.queryByText('nav.browserWork')).toBeNull();
    first.unmount();

    const second = render(
      <SidebarNavigation
        view="home"
        xiaoheiEnabled={true}
        meetingEnabled={true}
        workmateEnabled={false}
        delegateEnabled={false}
        onNavigate={vi.fn()}
        onOpenPlugin={vi.fn()}
      />,
    );
    expect(second.getByText('nav.home')).toBeTruthy();
    expect(second.getByText('nav.meeting')).toBeTruthy();
    expect(second.queryByText('nav.workmate')).toBeNull();
    expect(second.queryByText('nav.browserWork')).toBeNull();
    second.unmount();

    const third = render(
      <SidebarNavigation
        view="workmate"
        xiaoheiEnabled={false}
        meetingEnabled={false}
        workmateEnabled={true}
        delegateEnabled={true}
        onNavigate={vi.fn()}
        onOpenPlugin={vi.fn()}
      />,
    );
    expect(third.queryByText('nav.home')).toBeNull();
    expect(third.queryByText('nav.meeting')).toBeNull();
    expect(third.getByText('nav.workmate')).toBeTruthy();
    expect(third.getByText('nav.browserWork')).toBeTruthy();
  });

  it('clears workmate unread badge immediately when activeOrganizationId changes', async () => {
    const originalMotusSeed = (window as { motusSeed?: unknown }).motusSeed;
    let resolveOrg2: ((rooms: Array<{ unread_count: number; pending_receipt_count: number }>) => void) | null = null;
    const workmateListRooms = vi
      .fn()
      .mockResolvedValueOnce([{ unread_count: 2, pending_receipt_count: 1 }])
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOrg2 = resolve;
          }),
      );
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workmateListRooms,
        subscribe: () => () => undefined,
      },
    });
    try {
      const i18n = i18next.createInstance();
      void i18n.init({ lng: 'en-US', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
      const { rerender } = render(
        <I18nextProvider i18n={i18n}>
          <SidebarNavigation
            view="home"
            activeOrganizationId="org-a"
            workmateEnabled={true}
            onNavigate={vi.fn()}
            onOpenPlugin={vi.fn()}
          />
        </I18nextProvider>,
      );

      await act(async () => {
        await Promise.resolve();
      });
      const workmateBtn = screen.getByRole('button', { name: /Workmate/ });
      expect(workmateBtn.textContent).toContain('3');

      // Switching org immediately clears the stale badge BEFORE the new org's request resolves
      rerender(
        <I18nextProvider i18n={i18n}>
          <SidebarNavigation
            view="home"
            activeOrganizationId="org-b"
            workmateEnabled={true}
            onNavigate={vi.fn()}
            onOpenPlugin={vi.fn()}
          />
        </I18nextProvider>,
      );
      expect(screen.getByRole('button', { name: /Workmate/ }).textContent).not.toContain('3');

      await act(async () => {
        resolveOrg2?.([]);
        await Promise.resolve();
      });
      expect(screen.getByRole('button', { name: /Workmate/ }).textContent).not.toContain('3');
    } finally {
      if (originalMotusSeed === undefined) {
        delete (window as { motusSeed?: unknown }).motusSeed;
      } else {
        Object.defineProperty(window, 'motusSeed', { configurable: true, value: originalMotusSeed });
      }
    }
  });

  it('morphs primary and workbench icons from outline to solid and triggers pop only on false -> true transition', () => {
    vi.useFakeTimers();
    try {
      workbenchSidebar.resetForTest({
        loaded: true,
        activeAppId: 'board-a',
        creatingNew: false,
        runningAppIds: [],
        apps: [
          {
            id: 'board-a',
            name: 'Default Grid App',
            description: '',
            icon: 'layout-grid',
            pinned: false,
            order: 0,
            updatedAt: '2026-11-28T09:00:00Z',
          },
          {
            id: 'board-b',
            name: 'Custom Calendar App',
            description: '',
            icon: 'calendar',
            pinned: false,
            order: 1,
            updatedAt: '2026-11-28T08:00:00Z',
          },
        ],
      });
      const i18n = i18next.createInstance();
      void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
      const { rerender } = render(
        <I18nextProvider i18n={i18n}>
          <SidebarNavigation view="home" onNavigate={vi.fn()} onOpenPlugin={vi.fn()} />
        </I18nextProvider>,
      );

      const homeBtn = screen.getByRole('button', { name: '小黑' });
      const meetingBtn = screen.getByRole('button', { name: '面聊' });
      const workmateBtn = screen.getByRole('button', { name: '搭子' });
      const delegateBtn = screen.getByRole('button', { name: '代劳' });
      const pluginsBtn = screen.getByRole('button', { name: '插件' });
      const tipsBtn = screen.getByRole('button', { name: '技巧' });
      const defaultAppBtn = screen.getByRole('button', { name: 'Default Grid App' });
      const customAppBtn = screen.getByRole('button', { name: 'Custom Calendar App' });

      // Initial active item is solid without initial mount pop
      expect(homeBtn.querySelector('[data-icon-state]')?.getAttribute('data-icon-state')).toBe('solid');
      expect(homeBtn.querySelector('[data-icon-pop]')?.getAttribute('data-icon-pop')).toBe('false');
      for (const btn of [meetingBtn, workmateBtn, delegateBtn, pluginsBtn, tipsBtn, defaultAppBtn]) {
        expect(btn.querySelector('[data-icon-state]')?.getAttribute('data-icon-state')).toBe('outline');
        expect(btn.querySelector('[data-icon-pop]')?.getAttribute('data-icon-pop')).toBe('false');
      }

      // Switching from home -> meeting morphs meeting to solid with pop and reverts home to outline
      rerender(
        <I18nextProvider i18n={i18n}>
          <SidebarNavigation view="meeting" onNavigate={vi.fn()} onOpenPlugin={vi.fn()} />
        </I18nextProvider>,
      );
      expect(homeBtn.querySelector('[data-icon-state]')?.getAttribute('data-icon-state')).toBe('outline');
      expect(homeBtn.querySelector('[data-icon-pop]')?.getAttribute('data-icon-pop')).toBe('false');
      const meetingPop = meetingBtn.querySelector('[data-icon-pop]')!;
      expect(meetingBtn.querySelector('[data-icon-state]')?.getAttribute('data-icon-state')).toBe('solid');
      expect(meetingPop.getAttribute('data-icon-pop')).toBe('true');
      expect(meetingPop.className).toContain('seed-sidebar-icon-pop');

      // Pop class clears cleanly after animation window even when reduced-motion skips animationend
      act(() => {
        vi.advanceTimersByTime(260);
      });
      expect(meetingPop.getAttribute('data-icon-pop')).toBe('false');
      expect(meetingPop.className).not.toContain('seed-sidebar-icon-pop');

      // Switching to workbench activates default LayoutGrid app (solid + pop)
      rerender(
        <I18nextProvider i18n={i18n}>
          <SidebarNavigation view="workbench" onNavigate={vi.fn()} onOpenPlugin={vi.fn()} />
        </I18nextProvider>,
      );
      expect(defaultAppBtn.querySelector('[data-icon-state]')?.getAttribute('data-icon-state')).toBe('solid');
      expect(defaultAppBtn.querySelector('[data-icon-pop]')?.getAttribute('data-icon-pop')).toBe('true');
      expect(customAppBtn.querySelector('[data-icon-pop]')?.getAttribute('data-icon-pop')).toBe('false');

      // Switching active workbench app to custom Lucide icon triggers pop and thicker stroke
      act(() => {
        workbenchSidebar.dispatchAction({ type: 'select', appId: 'board-b' });
      });
      expect(defaultAppBtn.querySelector('[data-icon-state]')?.getAttribute('data-icon-state')).toBe('outline');
      expect(customAppBtn.querySelector('[data-icon-pop]')?.getAttribute('data-icon-pop')).toBe('true');
      expect(customAppBtn.querySelector('svg.lucide-calendar')?.getAttribute('stroke-width')).toBe('2.05');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps Xiaohei, Meeting, Workmate, and Delegate pinned while scrolling Plugins, Tips, and Workbenches with a scroll-triggered divider', () => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <SidebarNavigation view="home" onNavigate={vi.fn()} onOpenPlugin={vi.fn()} />
      </I18nextProvider>,
    );

    const pinned = container.querySelector('[data-slot="sidebar-pinned-nav"]') as HTMLElement;
    const scrollRegion = container.querySelector('[data-slot="workbench-apps-scroll"]') as HTMLElement;
    const divider = container.querySelector('[data-slot="sidebar-scroll-divider"]') as HTMLElement;
    expect(pinned).toBeTruthy();
    expect(scrollRegion).toBeTruthy();
    expect(divider).toBeTruthy();

    // Pinned group owns 小黑, 面聊, 搭子, 代劳
    expect(pinned.contains(screen.getByRole('button', { name: '小黑' }))).toBe(true);
    expect(pinned.contains(screen.getByRole('button', { name: '面聊' }))).toBe(true);
    expect(pinned.contains(screen.getByRole('button', { name: '搭子' }))).toBe(true);
    expect(pinned.contains(screen.getByRole('button', { name: '代劳' }))).toBe(true);

    // Secondary nav (插件, 技巧) and sticky 工作台 section header sit inside the scrollable region
    expect(scrollRegion.contains(screen.getByRole('button', { name: '插件' }))).toBe(true);
    expect(scrollRegion.contains(screen.getByRole('button', { name: '技巧' }))).toBe(true);
    const workbenchStickyHeader = scrollRegion.querySelector(
      '[data-slot="workbench-section-sticky-header"]',
    ) as HTMLElement;
    expect(workbenchStickyHeader).toBeTruthy();
    expect(workbenchStickyHeader.className).toContain('sticky');
    expect(workbenchStickyHeader.className).toContain('top-0');
    expect(workbenchStickyHeader.className).toContain('bg-[var(--seed-shell-bg)]');
    expect(workbenchStickyHeader.contains(screen.getByText('工作台'))).toBe(true);
    expect(workbenchStickyHeader.contains(screen.getByRole('button', { name: '新工作台' }))).toBe(true);

    // Expanding inline search keeps the search input inside the sticky 工作台 header
    fireEvent.click(screen.getByRole('button', { name: '搜索工作台应用' }));
    expect(workbenchStickyHeader.contains(screen.getByPlaceholderText('搜索工作台应用'))).toBe(true);

    // Divider stays hidden at scrollTop === 0, fades in on scroll, and hides again at top
    expect(pinned.getAttribute('data-scrolled')).toBe('false');
    expect(divider.className).toContain('opacity-0');

    Object.defineProperty(scrollRegion, 'scrollTop', { value: 32, configurable: true });
    fireEvent.scroll(scrollRegion);
    expect(pinned.getAttribute('data-scrolled')).toBe('true');
    expect(divider.className).toContain('opacity-100');

    Object.defineProperty(scrollRegion, 'scrollTop', { value: 0, configurable: true });
    fireEvent.scroll(scrollRegion);
    expect(pinned.getAttribute('data-scrolled')).toBe('false');
    expect(divider.className).toContain('opacity-0');
  });
});

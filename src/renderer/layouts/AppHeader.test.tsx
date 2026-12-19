// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SeedI18nProvider } from '../i18n';
import { AppHeader } from './AppHeader';
import type { PluginHeaderNavigation } from '../features/plugins/plugin-navigation';
import type { SeedInstalledPlugin } from '../../shared/contracts';
import { workbenchSidebar } from '../features/workbench/workbench-sidebar-store';

afterEach(() => {
  cleanup();
  workbenchSidebar.resetForTest();
});

async function fixture(navigation?: PluginHeaderNavigation, locale = 'zh-CN', platform = 'darwin') {
  window.motusWindow = { platform } as any;
  window.motusSeed = { snapshot: async () => ({ locale, languagePreference: locale }), subscribe: () => () => {} } as any;
  const back = vi.fn();
  const plugin = { id: 'com.example.generic', name: { en_US: 'Assistant', zh_Hans: '个人助理' } } as SeedInstalledPlugin;
  render(<SeedI18nProvider><AppHeader
    sidebarCollapsed={false} view="plugins" selectedPlugin={plugin} pluginNavigation={navigation}
    refreshing={false} onBackToPlugins={back} onRefreshPlugins={vi.fn()} onEditProfile={vi.fn()} onAddCredits={vi.fn()}
  /></SeedI18nProvider>);
  await screen.findByRole('button', { name: locale === 'en-US' ? 'Plugins' : '插件' });
  return { back };
}

describe('product header breadcrumbs', () => {
  it('renders plugin actions in the same header on all platforms', () => {
    const onClick = vi.fn();
    window.motusWindow = { platform: 'win32' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    const plugin = { id: 'com.example.generic' } as SeedInstalledPlugin;
    render(<SeedI18nProvider><AppHeader sidebarCollapsed={false} view="plugin-view" selectedPlugin={plugin} pageTitle="群聊"
      pluginNavigation={{ pluginId: plugin.id, path: [], busy: false, navigate: vi.fn(), actions: [{ id: 'invite', label: '邀请', icon: 'user-plus', onClick }] }}
      refreshing={false} onBackToPlugins={vi.fn()} onRefreshPlugins={vi.fn()} onEditProfile={vi.fn()} onAddCredits={vi.fn()} /></SeedI18nProvider>);
    const invite = screen.getByRole('button', { name: '邀请' });
    expect(invite.hasAttribute('title')).toBe(false);
    const icon = invite.querySelector('svg');
    expect(icon?.getAttribute('width')).toBe('15');
    expect(icon?.getAttribute('stroke-width')).toBe('1.8');
    fireEvent.click(invite);
    expect(onClick).toHaveBeenCalledOnce();
    expect(screen.getByText('群聊')).toBeTruthy();
  });
  it('preserves the existing two-level header for plugins without navigation', async () => {
    const { back } = await fixture();
    expect(screen.getByRole('navigation').querySelectorAll('svg')).toHaveLength(1);
    expect(screen.getByText('个人助理').getAttribute('aria-current')).toBe('page');
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '插件' }));
    expect(back).toHaveBeenCalledOnce();
  });

  it('shows only the back button in the experience tip header', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    const onBack = vi.fn();
    render(<SeedI18nProvider><AppHeader
      sidebarCollapsed={false} view="experience-tips" experienceArticle={{ onBack }}
      refreshing={false} onBackToPlugins={vi.fn()} onRefreshPlugins={vi.fn()} onEditProfile={vi.fn()} onAddCredits={vi.fn()}
    /></SeedI18nProvider>);
    const back = await screen.findByRole('button', { name: '返回使用技巧' });
    expect(screen.getByRole('banner').textContent).toBe('技巧');
    fireEvent.click(back);
    expect(onBack).toHaveBeenCalledOnce();
  });

  it.each(['darwin', 'win32', 'linux'])('renders arbitrary ancestors as keyboard buttons on %s', async (platform) => {
    const navigate = vi.fn(async () => true);
    const { back } = await fixture({ pluginId: 'com.example.generic', busy: false, navigate, path: [
      { id: 'rules', label: 'Rules' }, { id: 'rule', label: 'Morning briefing' }, { id: 'execution', label: 'Execution detail' },
    ] }, 'en-US', platform);
    fireEvent.click(screen.getByRole('button', { name: 'Assistant' }));
    expect(navigate).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole('button', { name: 'Rules' }));
    expect(navigate).toHaveBeenLastCalledWith('rules');
    fireEvent.click(screen.getByRole('button', { name: 'Morning briefing' }));
    expect(navigate).toHaveBeenLastCalledWith('rule');
    expect(screen.queryByRole('button', { name: 'Execution detail' })).toBeNull();
    expect(screen.getByText('Execution detail').getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('navigation').querySelectorAll('svg')).toHaveLength(4);
    fireEvent.click(screen.getByRole('button', { name: 'Plugins' }));
    expect(back).toHaveBeenCalledOnce();
  });

  it('disables plugin navigation while busy and ignores another plugin’s contribution', async () => {
    await fixture({ pluginId: 'com.example.generic', busy: true, navigate: vi.fn(), path: [{ id: 'draft', label: 'Draft' }] });
    expect((screen.getByRole('button', { name: '个人助理' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('navigation').getAttribute('aria-busy')).toBe('true');
    expect((screen.getByRole('button', { name: '插件' }) as HTMLButtonElement).disabled).toBe(false);
    cleanup();
    await fixture({ pluginId: 'com.example.other', busy: false, navigate: vi.fn(), path: [{ id: 'stale', label: 'Stale' }] });
    expect(screen.queryByText('Stale')).toBeNull();
    expect(screen.getByText('个人助理').getAttribute('aria-current')).toBe('page');
  });

  it('renders native heading and breadcrumb with settings action for meeting views', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    const { rerender } = render(<SeedI18nProvider><AppHeader
      sidebarCollapsed={false} view="meeting"
      refreshing={false} onBackToPlugins={vi.fn()} onRefreshPlugins={vi.fn()} onEditProfile={vi.fn()} onAddCredits={vi.fn()}
    /></SeedI18nProvider>);
    expect((await screen.findByRole('heading', { name: '面聊' })).textContent).toBe('面聊');

    const onBack = vi.fn();
    rerender(<SeedI18nProvider><AppHeader
      sidebarCollapsed={false} view="meeting"
      meetingHeader={{ title: '面聊记录 10:29', onBack }}
      refreshing={false} onBackToPlugins={vi.fn()} onRefreshPlugins={vi.fn()} onEditProfile={vi.fn()} onAddCredits={vi.fn()}
    /></SeedI18nProvider>);
    const rootBtn = await screen.findByRole('button', { name: '面聊' });
    expect(screen.getByText('面聊记录 10:29').getAttribute('aria-current')).toBe('page');
    fireEvent.click(rootBtn);
    expect(onBack).toHaveBeenCalledOnce();
  });
});

describe('workbench header actions', () => {
  it('places publish button before edit/exit-edit for unpublished apps', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      editMode: false,
      apps: [
        {
          id: 'app-1',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T00:00:00Z',
        },
      ],
    });

    render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    const editBtn = await screen.findByRole('button', { name: '编辑' });
    const publishBtn = screen.getByRole('button', { name: '发布' });
    expect(editBtn.compareDocumentPosition(publishBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(editBtn);
    const exitEditBtn = await screen.findByRole('button', { name: '退出编辑' });
    const historyBtn = screen.getByRole('button', { name: '历史版本' });
    const moreBtn = screen.getByRole('button', { name: '更多操作' });
    const toggleBuilderBtn = screen.getByRole('button', { name: '收起构建助手' });
    expect(exitEditBtn.compareDocumentPosition(publishBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(publishBtn.compareDocumentPosition(historyBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(historyBtn.compareDocumentPosition(moreBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(moreBtn.compareDocumentPosition(toggleBuilderBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(toggleBuilderBtn);
    const showBuilderBtn = await screen.findByRole('button', { name: '展开构建助手' });
    expect(showBuilderBtn).toBeTruthy();
    fireEvent.click(showBuilderBtn);
    expect(await screen.findByRole('button', { name: '收起构建助手' })).toBeTruthy();
  });

  it('renders exit-edit before published status and dispatches cloud and toggle-builder actions', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      editMode: true,
      apps: [
        {
          id: 'app-1',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T00:00:00Z',
          cloud: {
            workbenchId: 'wb-1',
            dataSpaceId: 'ds-1',
            role: 'owner',
            permission: 'owner',
            dataAccess: 'read_write',
            headSeq: 3,
            isFork: false,
          },
        },
      ],
    });

    const onAction = vi.fn();
    const dispose = workbenchSidebar.onAction(onAction);

    render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    const exitEditBtn = await screen.findByRole('button', { name: '退出编辑' });
    const publishedBtn = screen.getByRole('button', { name: '已发布' });
    expect(exitEditBtn.compareDocumentPosition(publishedBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(publishedBtn);
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'cloud',
        anchor: expect.objectContaining({
          top: expect.any(Number),
          left: expect.any(Number),
        }),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: '收起构建助手' }));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'toggle-builder' });
    dispose();
  });

  it('replaces direct delete button in edit mode with a more menu containing rename, pin, and delete', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      editMode: true,
      apps: [
        {
          id: 'app-1',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T00:00:00Z',
        },
      ],
    });

    const onAction = vi.fn();
    const dispose = workbenchSidebar.onAction(onAction);

    const { rerender } = render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    const exitEditBtn = await screen.findByRole('button', { name: '退出编辑' });
    expect(exitEditBtn.className).toContain('bg-white');
    expect(exitEditBtn.className).toContain('text-foreground');

    const moreBtn = await screen.findByRole('button', { name: '更多操作' });
    expect(screen.queryByRole('button', { name: '删除工作台微应用' })).toBeNull();

    fireEvent.click(moreBtn);
    const menu = await screen.findByRole('menu');
    expect(menu.className).toContain('min-w-[124px]');
    expect(menu.className).not.toContain('min-w-[168px]');
    const renameItem = await screen.findByRole('menuitem', { name: '重命名' });
    const workbenchThemeItem = screen.getByRole('menuitem', { name: '主题' });
    const pinItem = screen.getByRole('menuitem', { name: '置顶' });
    const exportItem = screen.getByRole('menuitem', { name: '导出' });
    expect(screen.queryByRole('menuitem', { name: '导出 .seedapp' })).toBeNull();
    const propertiesItem = screen.getByRole('menuitem', { name: '属性' });
    const deleteItem = screen.getByRole('menuitem', { name: '删除' });
    expect(renameItem).toBeTruthy();
    expect(workbenchThemeItem).toBeTruthy();
    expect(pinItem).toBeTruthy();
    expect(exportItem).toBeTruthy();
    expect(propertiesItem).toBeTruthy();
    expect(deleteItem).toBeTruthy();

    fireEvent.click(exportItem);
    expect(onAction).toHaveBeenLastCalledWith({ type: 'export-seedapp' });

    fireEvent.click(moreBtn);
    fireEvent.click(await screen.findByRole('menuitem', { name: '属性' }));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'properties' });

    fireEvent.click(moreBtn);
    fireEvent.click(await screen.findByRole('menuitem', { name: '重命名' }));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'rename' });

    fireEvent.click(moreBtn);
    fireEvent.click(await screen.findByRole('menuitem', { name: '置顶' }));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'toggle-pin' });

    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      editMode: true,
      apps: [
        {
          id: 'app-1',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: true,
          order: 0,
          updatedAt: '2026-11-28T00:00:00Z',
        },
      ],
    });
    rerender(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }));
    expect(await screen.findByRole('menuitem', { name: '取消置顶' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: '删除' }));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'delete' });

    dispose();
  });

  it('defaults cold start to creatingNew=true and hides per-app title and edit controls on hero view', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      apps: [
        {
          id: 'app-1',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T00:00:00Z',
        },
      ],
    });

    expect(workbenchSidebar.snapshot().creatingNew).toBe(true);

    render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    await waitFor(() => {
      expect(screen.getByRole('banner')).toBeTruthy();
    });
    expect(screen.queryByText('渠道填报工作台')).toBeNull();
    expect(screen.queryByRole('button', { name: '编辑' })).toBeNull();
    expect(screen.queryByRole('button', { name: '历史版本' })).toBeNull();
    expect(screen.queryByRole('button', { name: '发布' })).toBeNull();
    expect(screen.getByRole('button', { name: '团队分享' })).toBeTruthy();
  });

  it('keeps app title visible while hiding studio controls during initial clarifying mode', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      creatingNew: false,
      editMode: true,
      activeAppId: 'app-clarify',
      clarifyingAppIds: ['app-clarify'],
      apps: [
        {
          id: 'app-clarify',
          name: '做个看板',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-29T00:00:00Z',
        },
      ],
    });

    const onAction = vi.fn();
    const dispose = workbenchSidebar.onAction(onAction);

    render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    expect(await screen.findByText('做个看板')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '退出编辑' })).toBeNull();
    expect(screen.queryByRole('button', { name: '发布' })).toBeNull();
    expect(screen.queryByRole('button', { name: '历史版本' })).toBeNull();
    expect(screen.queryByRole('button', { name: '收起构建助手' })).toBeNull();

    const moreBtn = screen.getByRole('button', { name: '更多操作' });
    fireEvent.click(moreBtn);
    fireEvent.click(await screen.findByRole('menuitem', { name: '删除' }));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'delete' });
    dispose();
  });

  it('renders the vector assistant SVG toggle with aria-pressed state in edit mode', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      editMode: true,
      builderPanelOpen: true,
      apps: [
        {
          id: 'app-1',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T00:00:00Z',
        },
      ],
    });

    const onAction = vi.fn();
    const dispose = workbenchSidebar.onAction(onAction);

    const { rerender } = render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    const hideBtn = await screen.findByRole('button', { name: '收起构建助手' });
    expect(hideBtn.getAttribute('aria-pressed')).toBe('true');
    expect(hideBtn.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 466.73 487.04');

    fireEvent.click(hideBtn);
    expect(onAction).toHaveBeenLastCalledWith({ type: 'toggle-builder' });

    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      editMode: true,
      builderPanelOpen: false,
      apps: [
        {
          id: 'app-1',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T00:00:00Z',
        },
      ],
    });

    rerender(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    const showBtn = await screen.findByRole('button', { name: '展开构建助手' });
    expect(showBtn.getAttribute('aria-pressed')).toBe('false');
    expect(showBtn.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 466.73 487.04');
    dispose();
  });

  it('exposes reload and stop actions in the More menu across use mode and edit mode when mounted', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      editMode: false,
      mountedAppIds: ['app-1'],
      apps: [
        {
          id: 'app-1',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T00:00:00Z',
        },
      ],
    });

    const onAction = vi.fn();
    const dispose = workbenchSidebar.onAction(onAction);

    const { rerender } = render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    // Available in Use Mode too: background run and stop running are mutually exclusive
    const useMoreBtn = await screen.findByRole('button', { name: '更多操作' });
    fireEvent.click(useMoreBtn);
    fireEvent.click(await screen.findByRole('menuitem', { name: '重新加载' }));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'reload', appId: 'app-1' });

    fireEvent.click(useMoreBtn);
    expect(screen.queryByRole('menuitem', { name: '停止运行' })).toBeNull();
    fireEvent.click(await screen.findByRole('menuitem', { name: '后台运行' }));
    expect(onAction).toHaveBeenLastCalledWith({ type: 'toggle-background-run', appId: 'app-1' });

    // Once background-run is active, Stop running replaces 后台运行
    workbenchSidebar.setAppBackgroundRun('app-1', true);
    rerender(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: '更多操作' }));
    expect(await screen.findByRole('menuitem', { name: '重新加载' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: '后台运行' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '关闭后台运行' })).toBeNull();
    const stopMenuItem = await screen.findByRole('menuitem', { name: '停止运行' });
    expect(stopMenuItem.className).toContain('text-destructive');
    fireEvent.click(stopMenuItem);
    expect(onAction).toHaveBeenLastCalledWith({ type: 'stop', appId: 'app-1' });

    dispose();
  });

  it('closes more menu on outside pointerdown or window blur', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      editMode: false,
      mountedAppIds: ['app-1'],
      apps: [
        {
          id: 'app-1',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T00:00:00Z',
        },
      ],
    });

    const outsideTarget = document.createElement('div');
    document.body.appendChild(outsideTarget);

    try {
      render(
        <SeedI18nProvider>
          <AppHeader
            sidebarCollapsed={false}
            view="workbench"
            refreshing={false}
            onBackToPlugins={vi.fn()}
            onRefreshPlugins={vi.fn()}
            onEditProfile={vi.fn()}
            onAddCredits={vi.fn()}
          />
        </SeedI18nProvider>,
      );

      const moreBtn = await screen.findByRole('button', { name: '更多操作' });
      fireEvent.click(moreBtn);
      expect(await screen.findByRole('menu')).toBeTruthy();

      act(() => {
        const pointerDown =
          typeof PointerEvent === 'function'
            ? new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
            : new Event('pointerdown', { bubbles: true, cancelable: true });
        outsideTarget.dispatchEvent(pointerDown);
      });

      await waitFor(() => {
        expect(screen.queryByRole('menu')).toBeNull();
      });

      // Trigger button toggle still opens and closes cleanly
      fireEvent.click(moreBtn);
      expect(await screen.findByRole('menu')).toBeTruthy();
      act(() => {
        const triggerPointerDown =
          typeof PointerEvent === 'function'
            ? new PointerEvent('pointerdown', { bubbles: true, cancelable: true })
            : new Event('pointerdown', { bubbles: true, cancelable: true });
        moreBtn.dispatchEvent(triggerPointerDown);
      });
      expect(screen.queryByRole('menu')).toBeTruthy();
      fireEvent.click(moreBtn);
      await waitFor(() => {
        expect(screen.queryByRole('menu')).toBeNull();
      });

      fireEvent.click(moreBtn);
      expect(await screen.findByRole('menu')).toBeTruthy();

      act(() => {
        window.dispatchEvent(new Event('blur'));
      });

      await waitFor(() => {
        expect(screen.queryByRole('menu')).toBeNull();
      });
    } finally {
      outsideTarget.remove();
    }
  });

  it('uses the same justified title-left and actions-right header layout on Windows as macOS', async () => {
    window.motusWindow = { platform: 'win32' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      editMode: false,
      apps: [
        {
          id: 'app-1',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-11-28T00:00:00Z',
        },
      ],
    });

    render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    const header = screen.getByRole('banner');
    expect(header.className).toContain('justify-between');
    const heading = await screen.findByRole('heading', { name: '渠道填报工作台' });
    const editBtn = await screen.findByRole('button', { name: '编辑' });
    expect(heading.parentElement).toBe(header);
    expect(editBtn.closest('header')).toBe(header);
    expect(editBtn.parentElement).not.toBe(heading.parentElement);

    cleanup();
    render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="activity"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
          activityActions={<button type="button">活动操作</button>}
        />
      </SeedI18nProvider>,
    );
    const activityHeader = screen.getByRole('banner');
    expect(activityHeader.className).toContain('justify-between');
    const activityHeading = await screen.findByRole('heading', { name: '活动记录' });
    const activityBtn = screen.getByRole('button', { name: '活动操作' });
    expect(activityHeading.parentElement).toBe(activityHeader);
    expect(activityBtn.parentElement).toBe(activityHeader);
  });

  it('links header cloud button to 发布更新 when owner workbench has unsynced local changes and reverts to 已发布 when synced', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-owner',
      creatingNew: false,
      editMode: false,
      cloudDirtyAppIds: [],
      apps: [
        {
          id: 'app-owner',
          name: '渠道填报工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-08T00:00:00Z',
          cloud: {
            workbenchId: 'wb-owner',
            dataSpaceId: 'ds-owner',
            role: 'owner',
            permission: 'owner',
            dataAccess: 'read_write',
            headSeq: 3,
            isFork: false,
          },
        },
        {
          id: 'app-shared',
          name: '同事分享的工作台',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 1,
          updatedAt: '2026-12-08T00:00:00Z',
          cloud: {
            workbenchId: 'wb-shared',
            dataSpaceId: 'ds-shared',
            role: 'shared',
            permission: 'view_only',
            dataAccess: 'read',
            headSeq: 1,
            isFork: false,
          },
        },
      ],
    });

    render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    expect(await screen.findByRole('button', { name: '已发布' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '发布更新' })).toBeNull();

    act(() => {
      workbenchSidebar.setAppCloudDirty('app-owner', true);
    });
    const updateBtn = await screen.findByRole('button', { name: '发布更新' });
    expect(updateBtn.className).toContain('text-[#007aff]');

    act(() => {
      workbenchSidebar.setAppCloudDirty('app-owner', false);
    });
    expect(await screen.findByRole('button', { name: '已发布' })).toBeTruthy();

    // Shared (non-owner) workbench displays 共享 even if listed in cloudDirtyAppIds
    act(() => {
      workbenchSidebar.setAppCloudDirty('app-shared', true);
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-shared' });
    });
    expect(await screen.findByRole('button', { name: '共享' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '已发布' })).toBeNull();
    expect(screen.queryByRole('button', { name: '发布更新' })).toBeNull();
    // Shared workbench hides edit button, and view_only hides Export in more menu
    expect(screen.queryByRole('button', { name: '编辑' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '更多操作' }));
    await screen.findByRole('menuitem', { name: '属性' });
    expect(screen.queryByRole('menuitem', { name: '导出' })).toBeNull();
    // Close menu before switching apps
    fireEvent.click(screen.getByRole('button', { name: '更多操作' }));

    // Shared workbench with allow_fork still hides edit button, but keeps Export
    act(() => {
      workbenchSidebar.resetForTest({
        loaded: true,
        activeAppId: 'app-shared-forkable',
        creatingNew: false,
        editMode: false,
        apps: [
          {
            id: 'app-shared-forkable',
            name: '允许复制的共享工作台',
            description: '',
            icon: 'layout-grid',
            pinned: false,
            order: 0,
            updatedAt: '2026-12-08T00:00:00Z',
            cloud: {
              workbenchId: 'wb-shared-forkable',
              dataSpaceId: 'ds-shared-forkable',
              role: 'shared',
              permission: 'allow_fork',
              dataAccess: 'read_write',
              headSeq: 2,
              isFork: false,
            },
          },
        ],
      });
    });
    expect(await screen.findByRole('button', { name: '共享' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '编辑' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '更多操作' }));
    expect(await screen.findByRole('menuitem', { name: '导出' })).toBeTruthy();
  });

  it('hides stale workbench title and actions while workbench organization transition is loading', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-1',
      creatingNew: false,
      editMode: false,
      mountedAppIds: ['app-1'],
      apps: [
        {
          id: 'app-1',
          name: '旧组织沙盘',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-14T00:00:00Z',
        },
      ],
    });

    render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          workbenchLoading
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    expect(screen.queryByText('旧组织沙盘')).toBeNull();
    expect(screen.queryByRole('button', { name: '编辑' })).toBeNull();
    expect(screen.queryByRole('button', { name: '发布' })).toBeNull();
    expect(screen.queryByRole('button', { name: '团队分享' })).toBeNull();
    expect(screen.queryByRole('button', { name: '更多操作' })).toBeNull();
  });

  it('uses card header classes on Windows without collapsed left-padding offset and preserves macOS classes', async () => {
    window.motusWindow = { platform: 'win32' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: undefined,
      creatingNew: true,
      editMode: false,
      apps: [],
    });

    const { rerender } = render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed
          view="workbench"
          refreshing={false}
          workbenchLoading
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    const winEmptyHeader = await screen.findByRole('banner');
    expect(winEmptyHeader.className).toContain('seed-app-header--win-card');
    expect(winEmptyHeader.className).toContain('seed-app-header--win-empty');
    expect(winEmptyHeader.className).not.toContain('seed-app-header--window-navigation-collapsed');
    expect(winEmptyHeader.className).not.toContain('seed-app-header--mac');

    rerender(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed
          view="plugins"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );
    const winPluginsHeader = screen.getByRole('banner');
    expect(winPluginsHeader.className).toContain('seed-app-header--win-card');
    expect(winPluginsHeader.className).not.toContain('seed-app-header--win-empty');

    cleanup();
    window.motusWindow = { platform: 'darwin' } as any;
    render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed
          view="plugins"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );
    const macHeader = await screen.findByRole('banner');
    expect(macHeader.className).toContain('seed-app-header--mac');
    expect(macHeader.className).toContain('seed-app-header--sidebar-collapsed');
    expect(macHeader.className).not.toContain('seed-app-header--win-card');
  });

  it('shows 发布 rather than 已发布 for an unpublished draft cloud placeholder (status draft, headSeq 0)', async () => {
    window.motusWindow = { platform: 'darwin' } as any;
    window.motusSeed = { snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }), subscribe: () => () => {} } as any;
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-draft',
      creatingNew: false,
      editMode: true,
      cloudDirtyAppIds: ['app-draft'],
      apps: [
        {
          id: 'app-draft',
          name: '你好',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-16T01:10:00Z',
          cloud: {
            workbenchId: 'wb-draft',
            dataSpaceId: 'ds-draft',
            role: 'owner',
            permission: 'owner',
            dataAccess: 'read_write',
            status: 'draft',
            headSeq: 0,
            isFork: false,
          },
        },
      ],
    });

    render(
      <SeedI18nProvider>
        <AppHeader
          sidebarCollapsed={false}
          view="workbench"
          refreshing={false}
          onBackToPlugins={vi.fn()}
          onRefreshPlugins={vi.fn()}
          onEditProfile={vi.fn()}
          onAddCredits={vi.fn()}
        />
      </SeedI18nProvider>,
    );

    expect(await screen.findByRole('button', { name: '发布' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '已发布' })).toBeNull();
    expect(screen.queryByRole('button', { name: '发布更新' })).toBeNull();

    act(() => {
      workbenchSidebar.resetForTest({
        loaded: true,
        activeAppId: 'app-draft',
        creatingNew: false,
        editMode: true,
        cloudDirtyAppIds: [],
        apps: [
          {
            id: 'app-draft',
            name: '你好',
            description: '',
            icon: 'layout-grid',
            pinned: false,
            order: 0,
            updatedAt: '2026-12-16T01:12:00Z',
            cloud: {
              workbenchId: 'wb-draft',
              dataSpaceId: 'ds-draft',
              role: 'owner',
              permission: 'owner',
              dataAccess: 'read_write',
              status: 'active',
              headSeq: 1,
              isFork: false,
            },
          },
        ],
      });
    });

    expect(await screen.findByRole('button', { name: '已发布' })).toBeTruthy();
  });
});

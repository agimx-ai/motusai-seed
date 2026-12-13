import { createRef, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SeedI18nProvider } from '../i18n';
import { PluginsPage } from './PluginsPage';

const props: ComponentProps<typeof PluginsPage> = {
  appName: 'Seed',
  plugins: [],
  catalogPlugins: [],
  installedLoading: false,
  catalogLoading: false,
  query: '',
  searchRef: createRef(),
  busy: '',
  updateCount: 0,
  obsidian: { busy: false, checking: true, status: null, result: null, updateAvailable: false, async runAction() {} },
  updatesBusy: false,
  installProgress: {},
  hasMore: false,
  loadingMore: false,
  onUpdateAll() {},
  onQueryChange() {},
  onLoadMore() {},
  onSelectPlugin() {},
  onInstall() {},
  onCancelInstall() {},
  onUninstall() {},
};
function render(overrides: Partial<typeof props> = {}) {
  return renderToStaticMarkup(
    <SeedI18nProvider>
      <PluginsPage {...props} {...overrides} />
    </SeedI18nProvider>,
  );
}

describe('Plugin list loading states', () => {
  it('keeps Obsidian installation available without Seed plugins or catalog matches', () => {
    const html = render({ query: 'unmatched' });
    expect(html).toContain('>集成</h3>');
    expect(html).toContain('Obsidian 插件');
    expect(html).toContain('检查中…');
    expect(html).toContain('没有匹配的插件');
  });

  it('keeps the Obsidian vault summary and errors without activation hints', () => {
    const html = render({
      obsidian: {
        ...props.obsidian,
        checking: false,
        status: { state: 'current', installedVersions: ['0.1.86'] },
        result: {
          ok: true,
          vaults: [
            { path: '/new', name: 'New vault', status: 'installed', version: '0.1.86' },
            { path: '/updated', name: 'Updated vault', status: 'updated', version: '0.1.86' },
            { path: '/failed', name: 'Failed vault', status: 'failed', error: 'installFailed' },
          ],
        },
      },
    });
    expect(html).toContain('v0.1.86');
    expect(html).toContain('在 Obsidian 中与 AI 对话、引用笔记并处理任务。安装或更新会应用到本机 Obsidian 仓库列表中的所有仓库。');
    expect(html).toContain('写入失败，请检查仓库权限后重试。');
    expect(html).not.toContain('部分仓库需要');
  });

  it('shows animated installed and catalog placeholders instead of an initial empty message', () => {
    const html = render({ installedLoading: true, catalogLoading: true });
    expect(html.match(/role="status"/g)).toHaveLength(2);
    expect(html.match(/aria-busy="true"/g)).toHaveLength(2);
    expect(html).toContain('正在加载已安装插件');
    expect(html).toContain('正在加载可用插件');
    expect(html).toContain('animate-pulse seed-reduced-motion:animate-none');
    expect(html.match(/<article/g)).toHaveLength(7);
    expect(html).toContain('grid-cols-[minmax(0,1fr)_auto]');
    expect(html).not.toContain('没有匹配的插件');
    expect(html).not.toContain('暂无可用插件');
  });

  it('allows installed data to settle independently of the catalog', () => {
    const html = render({ catalogLoading: true });
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html).not.toContain('正在加载已安装插件');
    expect(html).not.toContain('没有匹配的插件');
  });

  it('shows an empty catalog when there are no search terms', () => {
    const html = render({ query: '  ' });
    expect(html).toContain('暂无可用插件');
    expect(html).not.toContain('没有匹配的插件');
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('animate-pulse');
  });

  it('shows failures instead of skeletons or a misleading empty message', () => {
    const html = render({ installedError: true, catalogError: 'Network unavailable' });
    expect(html.match(/role="alert"/g)).toHaveLength(2);
    expect(html).toContain('插件加载失败');
    expect(html).toContain('Network unavailable');
    expect(html).not.toContain('没有匹配的插件');
    expect(html).not.toContain('暂无可用插件');
    expect(html).not.toContain('role="status"');
  });

  it('uses a loading state while a search is pending, then allows zero matches', () => {
    expect(render({ query: 'unmatched', catalogLoading: true })).not.toContain('没有匹配的插件');
    const html = render({ query: 'unmatched' });
    expect(html).toContain('没有匹配的插件');
    expect(html).not.toContain('暂无可用插件');
  });

  it('waits for remaining pages before showing no matches', () => {
    const html = render({ query: 'unmatched', hasMore: true });
    expect(html).toContain('正在加载可用插件');
    expect(html).not.toContain('没有匹配的插件');
  });

  it('does not duplicate initial skeletons with a pagination spinner', () => {
    const html = render({ catalogLoading: true, loadingMore: true, hasMore: true });
    expect(html).toContain('正在加载可用插件');
    expect(html).not.toContain('正在加载更多');
    expect(html).not.toContain('animate-spin');
  });

  it('renders themes in a unified shelf section without top tabs and keeps variant apply actions in details', () => {
    const functionalCatalogPlugin = {
      id: 'com.motusai.seed.web-search',
      kind: 'plugin' as const,
      visibility: 'public' as const,
      organization: null,
      name: { en_US: 'Web Search', zh_Hans: '网页搜索' },
      description: { en_US: 'Search the web', zh_Hans: '联网搜索' },
      labels: ['search' as const],
      latestVersion: '1.0.0',
      packageSha256: 'a'.repeat(64),
      packageSize: 1024,
      apiVersion: '2' as const,
      minSeedVersion: null,
      compatible: true,
      publishedAt: '2026-01-01T00:00:00.000Z',
      versions: [],
      publisher: 'MotusAI',
      runtimeKind: 'sandboxed-web' as const,
      capabilities: [],
      permissions: [],
      publisherType: 'official' as const,
    };

    const themePlugin = {
      id: 'com.motusai.theme.studio-palettes',
      kind: 'theme' as const,
      visibility: 'public' as const,
      name: { en_US: 'Studio Palettes', zh_Hans: '精选配色' },
      description: { en_US: 'Multi-variant themes', zh_Hans: '多款式主题包' },
      labels: ['design' as const],
      version: '1.0.0',
      publisher: 'MotusAI',
      runtimeKind: 'theme' as const,
      themes: [
        {
          id: 'tokyo-night',
          name: { en_US: 'Tokyo Night', zh_Hans: 'Tokyo Night' },
          modes: ['dark' as const],
          style: 'themes/tokyo-night.css',
          styleUrl: 'seed-plugin://theme-gen/themes/tokyo-night.css',
          preview: { dark: ['#1a1b26', '#24283b', '#7aa2f7'] as [string, string, string] },
        },
      ],
      manifestDigest: 'sha256:' + 'b'.repeat(64),
      capabilities: [],
      permissions: [],
      source: 'installed' as const,
      publisherType: 'official' as const,
      status: 'ready' as const,
      enabled: true,
    };

    const wbThemeCatalogPlugin = {
      ...functionalCatalogPlugin,
      id: 'com.motusai.theme.workbench-dashboards',
      kind: 'theme' as const,
      runtimeKind: 'theme' as const,
      name: { en_US: 'Workbench Dashboards', zh_Hans: '看板主题包' },
      description: { en_US: 'Workbench themes', zh_Hans: '工作台主题包' },
      labels: ['design' as const],
      themes: [
        {
          id: 'command-dark',
          name: { en_US: 'Command Dark', zh_Hans: '智造大屏' },
          scope: 'workbench' as const,
          modes: ['dark' as const],
          style: 'themes/command-dark.css',
        },
      ],
    };

    const appThemeCatalogPlugin = {
      ...functionalCatalogPlugin,
      id: 'com.motusai.theme.warm-paper',
      kind: 'theme' as const,
      runtimeKind: 'theme' as const,
      name: { en_US: 'Warm Paper', zh_Hans: '暖纸阅读' },
      description: { en_US: 'Warm paper theme', zh_Hans: '暖纸主题' },
      labels: ['design' as const],
      themes: [
        {
          id: 'warm-paper',
          name: { en_US: 'Warm Paper', zh_Hans: 'Warm Paper' },
          scope: 'app' as const,
          modes: ['light' as const],
          style: 'themes/warm-paper.css',
        },
      ],
    };

    const listHtml = render({
      plugins: [themePlugin],
      catalogPlugins: [functionalCatalogPlugin, appThemeCatalogPlugin, wbThemeCatalogPlugin],
      themeBindings: { light: { pluginId: themePlugin.id, themeId: 'tokyo-night' }, dark: null },
      onResetThemes: () => {},
    });
    expect(listHtml).not.toContain('role="tablist"');
    expect(listHtml).toContain('>已安装</h3>');
    expect(listHtml).toContain('精选配色');
    expect(listHtml).toContain('恢复默认主题');
    expect(listHtml).toContain('>集成</h3>');
    expect(listHtml).toContain('>能力</h3>');
    expect(listHtml).toContain('网页搜索');
    expect(listHtml).toContain('>主题</h3>');
    expect(listHtml).toContain('暖纸阅读');
    expect(listHtml).toContain('看板主题包');
    expect(listHtml).not.toContain('>客户端</span>');
    expect(listHtml).not.toContain('>工作台</span>');

    const themeCatalogWithReadme = {
      ...appThemeCatalogPlugin,
      readme: { en_US: 'Theme guide', zh_Hans: '主题安装前说明文档' },
    };

    const uninstalledThemeDetailHtml = render({
      catalogPlugins: [themeCatalogWithReadme],
      selectedPlugin: themeCatalogWithReadme,
      resolvedTheme: 'light',
    });
    expect(uninstalledThemeDetailHtml).toContain('主题安装前说明文档');

    const installedThemeWithCatalogHtml = render({
      plugins: [themePlugin],
      catalogPlugins: [{ ...themeCatalogWithReadme, id: themePlugin.id }],
      selectedPlugin: themePlugin,
      resolvedTheme: 'light',
      onApplyThemeBinding: () => {},
    });
    expect(installedThemeWithCatalogHtml).not.toContain('主题安装前说明文档');

    const themeDetailHtml = render({
      plugins: [themePlugin],
      selectedPlugin: themePlugin,
      resolvedTheme: 'light',
      onApplyThemeBinding: () => {},
    });
    expect(themeDetailHtml).toContain('>客户端外观</h3>');
    expect(themeDetailHtml).toContain('Tokyo Night');
    expect(themeDetailHtml).not.toContain('主题款式');
    expect(themeDetailHtml).not.toContain('客户端主题');
    expect(themeDetailHtml).not.toContain('点击样式即可应用');
    expect(themeDetailHtml).toContain('aria-label="Tokyo Night · 应用"');
    expect(themeDetailHtml).not.toContain('仅用于浅色');
    expect(themeDetailHtml).not.toContain('仅用于深色');
    expect(themeDetailHtml).toContain('<svg');
    expect(themeDetailHtml).not.toContain('plugin-view-surface');

    const activeThemeDetailHtml = render({
      plugins: [themePlugin],
      selectedPlugin: themePlugin,
      themeBindings: {
        light: { pluginId: themePlugin.id, themeId: 'tokyo-night' },
        dark: { pluginId: themePlugin.id, themeId: 'tokyo-night' },
      },
      resolvedTheme: 'light',
      onApplyThemeBinding: () => {},
    });
    expect(activeThemeDetailHtml).toContain('aria-label="Tokyo Night · 使用中"');
    expect(activeThemeDetailHtml).not.toContain('当前浅色');
    expect(activeThemeDetailHtml).not.toContain('当前深色');

    const wbThemePlugin = {
      ...themePlugin,
      id: 'com.motusai.theme.workbench-dashboards',
      name: { en_US: 'Workbench Dashboards', zh_Hans: '看板主题包' },
      themes: [
        {
          id: 'command-dark',
          name: { en_US: 'Command Dark', zh_Hans: '智造大屏' },
          scope: 'workbench' as const,
          modes: ['dark' as const],
          style: 'themes/command-dark.css',
        },
      ],
    };

    const workbenchDetailHtml = render({
      plugins: [wbThemePlugin],
      selectedPlugin: wbThemePlugin,
      resolvedTheme: 'light',
      onApplyThemeBinding: () => {},
    });
    expect(workbenchDetailHtml).toContain('>工作台样式</h3>');
    expect(workbenchDetailHtml).not.toContain('工作台主题');
    expect(workbenchDetailHtml).not.toContain('工作台首页或应用「⋯」菜单内选用');
    expect(workbenchDetailHtml).toContain('<svg');
  });
});

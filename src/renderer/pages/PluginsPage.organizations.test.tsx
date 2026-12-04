// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { SeedCatalogPlugin } from '../../shared/contracts';
import { SeedI18nProvider } from '../i18n';
import { PluginsPage } from './PluginsPage';

beforeEach(() => {
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false;
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }),
    subscribe: () => () => {},
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function plugin(id: string, organization: SeedCatalogPlugin['organization'] = null): SeedCatalogPlugin {
  return {
    id,
    visibility: organization ? 'organization' : 'public',
    organization,
    name: { en_US: id, zh_Hans: id },
    description: { en_US: 'Fixture', zh_Hans: '测试' },
    publisher: 'Example',
    publisherType: 'official',
    labels: [],
    latestVersion: '1.0.0',
    packageSha256: 'a'.repeat(64),
    packageSize: 1,
    apiVersion: '2',
    minSeedVersion: '0.3.0',
    runtimeKind: 'native-host',
    permissions: [],
    capabilities: [],
    compatible: true,
    publishedAt: '2026-10-27T00:00:00Z',
    versions: [],
  };
}
const w = { id: 'w', name: '药明康德' },
  a = { id: 'a', name: '爱索尔' },
  g = { id: 'g', name: 'AGIMX' };
const catalog = [plugin('Public'), plugin('IQ', w), plugin('EP', a), plugin('AutoHub', g), plugin('Sinno', g)];
function page(
  catalogPlugins = catalog,
  query = '',
  catalogLoading = false,
  catalogOrganizations?: Array<NonNullable<SeedCatalogPlugin['organization']>>,
  catalogLabels?: string[],
) {
  return (
    <SeedI18nProvider>
      <PluginsPage
        appName="Seed"
        plugins={[]}
        catalogPlugins={catalogPlugins}
        catalogOrganizations={catalogOrganizations}
        catalogLabels={catalogLabels}
        installedLoading={false}
        catalogLoading={catalogLoading}
        query={query}
        searchRef={createRef()}
        busy=""
        updateCount={0}
        obsidian={{ busy: false, checking: true, status: null, result: null, updateAvailable: false, async runAction() {} }}
        updatesBusy={false}
        installProgress={{}}
        hasMore={false}
        loadingMore={false}
        onUpdateAll={() => {}}
        onQueryChange={() => {}}
        onLoadMore={() => {}}
        onSelectPlugin={() => {}}
        onInstall={() => {}}
        onCancelInstall={() => {}}
        onUninstall={() => {}}
      />
    </SeedI18nProvider>
  );
}
function expectPlugins(names: string[]) {
  for (const item of catalog) expect(Boolean(screen.queryByText(item.id))).toBe(names.includes(item.id));
}

it('deduplicates organization tabs and shows only the selected organization, public plugins, or all', () => {
  render(page());
  expect(screen.getAllByRole('button', { name: 'AGIMX' })).toHaveLength(1);
  for (const [organization, names] of [
    [w, ['IQ']],
    [a, ['EP']],
    [g, ['AutoHub', 'Sinno']],
  ] as const) {
    fireEvent.click(screen.getByRole('button', { name: organization.name }));
    expect(screen.getByRole('button', { name: organization.name }).getAttribute('aria-pressed')).toBe('true');
    expectPlugins([...names]);
  }
  fireEvent.click(screen.getByRole('button', { name: '通用插件' }));
  expectPlugins(['Public']);
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  expectPlugins(catalog.map((item) => item.id));
});

it('uses organization IDs even when two organizations have the same name', () => {
  render(page([plugin('IQ', w), plugin('EP', { id: 'other', name: w.name })]));
  const tabs = screen.getAllByRole('button', { name: w.name });
  expect(tabs).toHaveLength(2);
  fireEvent.click(tabs[1]);
  expectPlugins(['EP']);
});

it('shows no matches when a source filter alone excludes every plugin', () => {
  render(page([plugin('IQ', w)]));
  fireEvent.click(screen.getByRole('button', { name: '通用插件' }));
  expect(screen.getByText('没有匹配的插件')).toBeTruthy();
  expect(screen.queryByText('暂无可用插件')).toBeNull();
});

it('keeps search inside the selected organization and preserves selection across catalog reordering', () => {
  const view = render(page());
  fireEvent.click(screen.getByRole('button', { name: 'AGIMX' }));
  view.rerender(page([...catalog].reverse(), 'Sinno'));
  expectPlugins(['Sinno']);
  expect(screen.getByRole('button', { name: 'AGIMX' }).getAttribute('aria-pressed')).toBe('true');
});

it('retains organization tabs and selection when server search only matches another organization', () => {
  const organizations = [w, a, g];
  const view = render(page(catalog, '', false, organizations));
  fireEvent.click(screen.getByRole('button', { name: 'AGIMX' }));
  view.rerender(page([catalog[1]], 'IQ', false, organizations));
  expectPlugins([]);
  expect(screen.getByRole('button', { name: 'AGIMX' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '药明康德' }));
  expectPlugins(['IQ']);
});

it('preserves selection during refresh and falls back to all only when the selected organization is removed', () => {
  const view = render(page());
  fireEvent.click(screen.getByRole('button', { name: 'AGIMX' }));
  view.rerender(page([], '', true));
  view.rerender(page());
  expectPlugins(['AutoHub', 'Sinno']);
  view.rerender(page(catalog.filter((item) => item.organization?.id !== g.id)));
  expect(screen.getByRole('button', { name: '全部' }).getAttribute('aria-pressed')).toBe('true');
  expectPlugins(['Public', 'IQ', 'EP']);
});

it('combines tag, keyword and organization filters and can return to all tags', async () => {
  const user = userEvent.setup();
  const items = [
    { ...plugin('Public'), labels: ['productivity'] as SeedCatalogPlugin['labels'] },
    { ...plugin('IQ', w), labels: ['productivity'] as SeedCatalogPlugin['labels'] },
    { ...plugin('EP', a), labels: ['utilities'] as SeedCatalogPlugin['labels'] },
  ];
  const view = render(page(items));
  await user.click(screen.getByRole('combobox', { name: '按插件标签筛选' }));
  await user.click(screen.getByRole('option', { name: '生产力' }));
  expectPlugins(['Public', 'IQ']);
  fireEvent.click(screen.getByRole('button', { name: w.name }));
  expectPlugins(['IQ']);
  view.rerender(page(items, 'missing'));
  expectPlugins([]);
  view.rerender(page(items));
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  await user.click(screen.getByRole('combobox', { name: '按插件标签筛选' }));
  await user.click(screen.getByRole('option', { name: '全部标签' }));
  expectPlugins(['Public', 'IQ', 'EP']);
});

it('derives and deduplicates tags from the directory and updates them after refresh', async () => {
  const user = userEvent.setup();
  const items = [{ ...plugin('Public'), labels: ['productivity', 'productivity'] as SeedCatalogPlugin['labels'] }];
  const view = render(page(items));
  await user.click(screen.getByRole('combobox', { name: '按插件标签筛选' }));
  expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['全部标签', '生产力']);
  await user.click(screen.getByRole('option', { name: '生产力' }));
  view.rerender(page(items, 'missing', false, undefined, ['productivity', 'utilities']));
  await user.click(screen.getByRole('combobox', { name: '按插件标签筛选' }));
  expect(screen.getByRole('option', { name: '实用工具' })).toBeTruthy();
  await user.click(screen.getByRole('option', { name: '生产力' }));
  view.rerender(page([], '', true, undefined, []));
  expect(screen.getByRole('combobox', { name: '按插件标签筛选' }).textContent).toContain('生产力');
  view.rerender(page([], '', false, undefined, ['utilities']));
  expect(screen.getByRole('combobox', { name: '按插件标签筛选' }).textContent).toContain('全部标签');
  await user.click(screen.getByRole('combobox', { name: '按插件标签筛选' }));
  expect(screen.queryByRole('option', { name: '生产力' })).toBeNull();
  expect(screen.getByRole('option', { name: '实用工具' })).toBeTruthy();
});

it('hides debug organization selector for regular users and lets platform staff switch debug_org_id', async () => {
  const user = userEvent.setup();
  render(page());
  expect(screen.queryByRole('combobox', { name: '调试组织' })).toBeNull();
  cleanup();

  const onDebugOrganizationChange = vi.fn();
  const debugOrganizations = [
    { id: '11111111-1111-4111-8111-111111111111', name: '药明康德', slug: 'wuxi', grantedPluginCount: 3 },
    { id: '22222222-2222-4222-8222-222222222222', name: 'AGIMX', slug: 'agimx', grantedPluginCount: 1 },
  ];
  const view = render(
    <SeedI18nProvider>
      <PluginsPage
        appName="Seed"
        plugins={[]}
        catalogPlugins={catalog}
        installedLoading={false}
        catalogLoading={false}
        query=""
        searchRef={createRef()}
        busy=""
        updateCount={0}
        obsidian={{ busy: false, checking: true, status: null, result: null, updateAvailable: false, async runAction() {} }}
        updatesBusy={false}
        installProgress={{}}
        hasMore={false}
        loadingMore={false}
        debugOrganizations={debugOrganizations}
        debugOrganizationId={null}
        onDebugOrganizationChange={onDebugOrganizationChange}
        onUpdateAll={() => {}}
        onQueryChange={() => {}}
        onLoadMore={() => {}}
        onSelectPlugin={() => {}}
        onInstall={() => {}}
        onCancelInstall={() => {}}
        onUninstall={() => {}}
      />
    </SeedI18nProvider>,
  );

  await user.click(screen.getByRole('combobox', { name: '调试组织' }));
  await user.click(screen.getByRole('option', { name: /药明康德/ }));
  expect(onDebugOrganizationChange).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111');

  view.rerender(
    <SeedI18nProvider>
      <PluginsPage
        appName="Seed"
        plugins={[]}
        catalogPlugins={catalog}
        installedLoading={false}
        catalogLoading={false}
        query=""
        searchRef={createRef()}
        busy=""
        updateCount={0}
        obsidian={{ busy: false, checking: true, status: null, result: null, updateAvailable: false, async runAction() {} }}
        updatesBusy={false}
        installProgress={{}}
        hasMore={false}
        loadingMore={false}
        debugOrganizations={debugOrganizations}
        debugOrganizationId="11111111-1111-4111-8111-111111111111"
        onDebugOrganizationChange={onDebugOrganizationChange}
        onUpdateAll={() => {}}
        onQueryChange={() => {}}
        onLoadMore={() => {}}
        onSelectPlugin={() => {}}
        onInstall={() => {}}
        onCancelInstall={() => {}}
        onUninstall={() => {}}
      />
    </SeedI18nProvider>,
  );

  expect(screen.getByText(/已加载“药明康德”的插件配置与品牌/)).toBeTruthy();
  await user.click(screen.getByRole('combobox', { name: '调试组织' }));
  await user.click(screen.getByRole('option', { name: '全部组织' }));
  expect(onDebugOrganizationChange).toHaveBeenCalledWith(null);
});

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { SeedCatalogPlugin } from '../../shared/contracts'

vi.mock('electron', () => ({ app: { getVersion: () => '0.3.39', getLoginItemSettings: () => ({ openAtLogin: false }), getPreferredSystemLanguages: () => ['zh-CN'], getLocale: () => 'zh-CN' }, BrowserWindow: class {}, powerSaveBlocker: {}, shell: {}, ipcMain: {}, session: {} }))
vi.mock('../app/updater', () => ({ SeedUpdater: class {} }))
import { SeedRuntime } from '../runtime'

function setup() {
  const runtime = Object.assign(Object.create(SeedRuntime.prototype) as SeedRuntime, {
    pluginCatalogStatus: 'loading', installedPluginsStatus: 'loading', remotePluginCatalog: [],
    verifiedCatalogPlugins: new Map(),
    pluginUninstallOperations: new Set(),
    publishSnapshot: vi.fn(async () => {}),
    fetchPluginCatalog: vi.fn(async () => ({ items: [] as SeedCatalogPlugin[] })),
    refreshInstalledEntitlements: vi.fn(async () => {}),
    emit: vi.fn(),
    experienceTipsRouter: { reset: vi.fn() },
    meetingManager: {
      notifyExportersChanged: vi.fn(),
      refreshVoiceprintDirectory: vi.fn(async () => {}),
    },
  })
  return runtime
}

describe('Runtime plugin catalog loading', () => {
  it.each([false, true])('settles installation only after entitlement-triggered activation (failed: %s)', async (failed) => {
    const runtime = setup()
    const id = 'com.example.test'
    const installed = { id, version: '1.1.0', enabled: true, status: 'ready', name: { en_US: 'Test', zh_Hans: 'Test' } }
    let activate!: () => void
    let reject!: (error: Error) => void
    const activation = new Promise<void>((resolve, fail) => { activate = resolve; reject = fail })
    const emit = vi.fn()
    const completed = vi.fn()
    Object.assign(runtime, {
      pluginInstallOperations: new Map(),
      installedPlugins: [installed],
      runtimePlugins: [{ package_id: id, version: '1.1.0' }],
      pluginReloadWork: Promise.resolve(),
      pluginServicesReady: activation,
      authorizedInstalledPluginIds: new Set([id]),
      entitlementsConfirmed: true,
      verifiedCatalogPlugins: new Map([[id, {
        compatible: true, publisherType: 'official', labels: [], visibility: 'public',
        versions: [{ version: '1.1.0', runtimeKind: 'native-host' }],
      }]]),
      pluginInstaller: {
        downloadAndVerify: vi.fn(async () => ({ manifest: { id, version: '1.1.0' } })),
        install: vi.fn(async () => {}),
        listInstalled: vi.fn(async () => [installed]),
      },
      store: { auditSystem: vi.fn(async () => {}) },
      emit,
    })
    const work = runtime.installPlugin(id, '1.1.0')
    void work.then(completed, () => {})
    await vi.waitFor(() => expect(emit).toHaveBeenCalledWith(expect.objectContaining({
      progress: expect.objectContaining({ phase: 'activating' }),
    })))
    expect(completed).not.toHaveBeenCalled()
    expect(emit.mock.calls.some(([event]) => event.progress?.phase === 'completed')).toBe(false)
    if (failed) {
      const rejected = expect(work).rejects.toThrow('Activation failed')
      reject(new Error('Activation failed'))
      await rejected
      expect(emit.mock.calls.some(([event]) => event.progress?.phase === 'completed')).toBe(false)
    } else {
      activate()
      await expect(work).resolves.toBe(true)
      expect(emit.mock.calls.some(([event]) => event.progress?.phase === 'completed')).toBe(true)
    }
  })

  it.each([
    { formalVersion: '1.1.0', developmentVersion: '0.2.0', runtimeVersion: '1.1.0', authorized: true, error: undefined },
    { formalVersion: '1.1.0', developmentVersion: '2.0.0', runtimeVersion: '2.0.0', authorized: true, error: undefined },
    { formalVersion: '1.0.0', developmentVersion: '2.0.0', runtimeVersion: '2.0.0', authorized: true, error: '插件安装状态' },
    { formalVersion: '1.1.0', developmentVersion: '2.0.0', runtimeVersion: '0.1.0', authorized: true, error: '运行时未能载入' },
    { formalVersion: '1.1.0', developmentVersion: '2.0.0', runtimeVersion: '2.0.0', authorized: false, error: '未获得运行权限' },
    { formalVersion: '1.1.0', developmentVersion: '0.2.0', runtimeVersion: '', authorized: true, enabled: false, error: undefined },
  ])('validates the installed release independently of the selected runtime ($developmentVersion/$runtimeVersion/$authorized)', async ({ formalVersion, developmentVersion, runtimeVersion, authorized, error, enabled = true }) => {
    const runtime = setup()
    const id = 'com.example.test'
    const installed = { id, version: formalVersion, enabled, status: 'ready', name: { en_US: 'Test', zh_Hans: 'Test' } }
    const active = { ...installed, source: 'development', version: developmentVersion }
    const auditSystem = vi.fn(async () => {})
    const reloadPlugins = vi.fn(async () => {
      Reflect.set(runtime, 'installedPlugins', [developmentVersion === '0.2.0' ? { ...installed, source: 'installed' } : active])
    })
    Object.assign(runtime, {
      pluginInstallOperations: new Map(),
      installedPlugins: [active],
      runtimePlugins: [{ package_id: id, version: runtimeVersion }],
      authorizedInstalledPluginIds: new Set(authorized ? [id] : []),
      entitlementsConfirmed: true,
      verifiedCatalogPlugins: new Map([[id, {
        compatible: true, publisherType: 'official', labels: [], visibility: 'public',
        versions: [{ version: '1.1.0', runtimeKind: 'native-host' }],
      }]]),
      pluginInstaller: {
        downloadAndVerify: vi.fn(async () => ({ manifest: { id, version: '1.1.0' } })),
        install: vi.fn(async () => {}),
        listInstalled: vi.fn(async () => [installed]),
      },
      store: { auditSystem },
      emit: vi.fn(),
      reloadPlugins,
      configureWorker: vi.fn(),
    })
    if (error) {
      await expect(runtime.installPlugin(id, '1.1.0')).rejects.toThrow(error)
    } else {
      await expect(runtime.installPlugin(id, '1.1.0')).resolves.toBe(true)
      expect(Reflect.get(runtime, 'pluginInstaller').install.mock.calls[0][1]).not.toHaveProperty('enabled')
      if (developmentVersion === '0.2.0') expect(reloadPlugins).toHaveBeenCalledOnce()
      expect(auditSystem).toHaveBeenCalledWith('plugin.install', 'allowed', '已安装 Test（1.1.0）。', undefined,
        expect.objectContaining({ plugin_version: '1.1.0' }))
      expect(Reflect.get(runtime, 'installedPlugins')[0].version).toBe(developmentVersion === '0.2.0' ? formalVersion : developmentVersion)
    }
  })

  it('completes theme package installation without requiring a JS runtime entry', async () => {
    const runtime = setup()
    const id = 'com.motusai.theme.studio'
    const installedTheme = {
      id,
      version: '0.1.0',
      enabled: true,
      status: 'ready',
      kind: 'theme',
      runtimeKind: 'theme',
      name: { en_US: 'Theme Studio', zh_Hans: '主题工坊' },
    }
    const auditSystem = vi.fn(async () => {})
    const reloadPlugins = vi.fn(async () => {
      Reflect.set(runtime, 'installedPlugins', [{ ...installedTheme, source: 'installed' }])
    })
    Object.assign(runtime, {
      pluginInstallOperations: new Map(),
      installedPlugins: [],
      runtimePlugins: [],
      authorizedInstalledPluginIds: new Set([id]),
      entitlementsConfirmed: true,
      verifiedCatalogPlugins: new Map([[id, {
        compatible: true,
        kind: 'theme',
        runtimeKind: 'theme',
        publisherType: 'official',
        labels: ['design'],
        visibility: 'public',
        versions: [{ version: '0.1.0', runtimeKind: 'theme' }],
      }]]),
      pluginInstaller: {
        downloadAndVerify: vi.fn(async () => ({ manifest: { id, version: '0.1.0' } })),
        install: vi.fn(async () => {}),
        listInstalled: vi.fn(async () => [installedTheme]),
      },
      store: { auditSystem },
      emit: vi.fn(),
      reloadPlugins,
      configureWorker: vi.fn(),
    })

    await expect(runtime.installPlugin(id, '0.1.0')).resolves.toBe(true)
    expect(reloadPlugins).toHaveBeenCalledOnce()
    expect(auditSystem).toHaveBeenCalledWith(
      'plugin.install',
      'allowed',
      '已安装 主题工坊（0.1.0）。',
      undefined,
      expect.objectContaining({ plugin_id: id, plugin_version: '0.1.0' }),
    )
  })

  it('does not let a lower development directory bypass authorization for the selected installed release', () => {
    const runtime = setup()
    Object.assign(runtime, {
      installedPlugins: [{ id: 'com.example.test', source: 'installed', version: '1.1.0' }],
      developmentPlugins: { has: () => true },
      authorizedInstalledPluginIds: new Set(),
      entitlementsConfirmed: true,
    })
    expect(Reflect.get(runtime, 'pluginIsAuthorized').call(runtime, 'com.example.test')).toBe(false)
    Reflect.set(runtime, 'installedPlugins', [{ id: 'com.example.test', source: 'development', version: '2.0.0' }])
    expect(Reflect.get(runtime, 'pluginIsAuthorized').call(runtime, 'com.example.test')).toBe(true)
  })

  it('blocks data reset during installation and blocks installation/uninstallation during reset', async () => {
    const runtime = setup()
    Reflect.set(runtime, 'pluginInstallOperations', new Map([['example', {}]]))
    Reflect.set(runtime, 'pluginUninstallOperations', new Set())
    await expect(runtime.resetOrphanedPluginData([])).rejects.toThrow('请稍后')
    Reflect.set(runtime, 'pluginInstallOperations', new Map())
    Reflect.set(runtime, 'pluginUninstallOperations', new Set(['example']))
    await expect(runtime.resetOrphanedPluginData([])).rejects.toThrow('请稍后')
    Reflect.set(runtime, 'resettingPluginData', true)
    await expect(runtime.installPlugin('com.example.test', '1.0.0')).rejects.toThrow('正在重置')
    await expect(runtime.uninstallPlugin('com.example.test')).rejects.toThrow('正在重置')
    Reflect.set(runtime, 'resettingPluginData', false)
    Reflect.set(runtime, 'pluginUninstallOperations', new Set())
    Reflect.set(runtime, 'pluginDataCleaner', () => ({ reset: async () => { throw new Error('Failed cleanup') } }))
    await expect(runtime.resetOrphanedPluginData([])).rejects.toThrow('Failed cleanup')
    expect(Reflect.get(runtime, 'resettingPluginData')).toBe(false)
  })

  it('does not uninstall an automatic update in progress or reinstall a plugin being removed', async () => {
    const runtime = setup()
    Reflect.set(runtime, 'pluginInstallOperations', new Map([['com.example.test', {}]]))
    await expect(runtime.uninstallPlugin('com.example.test')).rejects.toThrow('正在安装或更新')
    Reflect.set(runtime, 'pluginInstallOperations', new Map())
    Reflect.set(runtime, 'pluginUninstallOperations', new Set(['com.example.test']))
    await expect(runtime.installPlugin('com.example.test', '1.1.0')).rejects.toThrow('正在卸载')
  })
  it('starts in loading and reaches ready for a successfully loaded empty catalog', async () => {
    const runtime = setup()
    expect(Reflect.get(runtime, 'pluginCatalogStatus')).toBe('loading')
    expect(Reflect.get(runtime, 'installedPluginsStatus')).toBe('loading')
    const request = runtime.refreshPluginCatalog()
    expect(Reflect.get(runtime, 'pluginCatalogStatus')).toBe('loading')
    await expect(request).resolves.toEqual([])
    expect(Reflect.get(runtime, 'pluginCatalogStatus')).toBe('ready')
    expect(Reflect.get(runtime, 'publishSnapshot')).toHaveBeenCalledTimes(2)
  })

  it('keeps loading until installed authorization has also settled', async () => {
    const runtime = setup()
    const items = [{ id: 'com.example.catalog' }] as SeedCatalogPlugin[]
    Reflect.set(runtime, 'fetchPluginCatalog', vi.fn(async () => ({ items })))
    let finish!: () => void
    Reflect.set(runtime, 'refreshInstalledEntitlements', vi.fn(() => new Promise<void>((resolve) => { finish = resolve })))
    const request = runtime.refreshPluginCatalog()
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    expect(Reflect.get(runtime, 'pluginCatalogStatus')).toBe('loading')
    expect(Reflect.get(runtime, 'remotePluginCatalog')).toEqual([])
    finish()
    await request
    expect(Reflect.get(runtime, 'pluginCatalogStatus')).toBe('ready')
    expect(Reflect.get(runtime, 'remotePluginCatalog')).toEqual(items)
  })

  it('preserves the previous catalog if installed authorization fails before publication', async () => {
    const runtime = setup()
    const previous = [{ id: 'com.example.previous' }]
    Reflect.set(runtime, 'remotePluginCatalog', previous)
    Reflect.set(runtime, 'fetchPluginCatalog', vi.fn(async () => ({ items: [{ id: 'com.example.next' }] })))
    Reflect.set(runtime, 'refreshInstalledEntitlements', vi.fn(async () => { throw new Error('Authorization failed') }))
    await expect(runtime.refreshPluginCatalog()).rejects.toThrow('Authorization failed')
    expect(Reflect.get(runtime, 'remotePluginCatalog')).toBe(previous)
  })

  it('settles failed requests as errors, clears errors on retry, and preserves existing data', async () => {
    const runtime = setup()
    const existing = [{ id: 'example' }]
    Reflect.set(runtime, 'remotePluginCatalog', existing)
    Reflect.set(runtime, 'fetchPluginCatalog', vi.fn(async () => { throw new Error('Network unavailable') }))
    await expect(runtime.refreshPluginCatalog()).rejects.toThrow('Network unavailable')
    expect(Reflect.get(runtime, 'pluginCatalogStatus')).toBe('error')
    expect(Reflect.get(runtime, 'pluginCatalogError')).toBe('Network unavailable')
    expect(Reflect.get(runtime, 'remotePluginCatalog')).toBe(existing)
    Reflect.set(runtime, 'fetchPluginCatalog', vi.fn(async () => ({ items: [] })))
    const retry = runtime.refreshPluginCatalog()
    expect(Reflect.get(runtime, 'pluginCatalogError')).toBeUndefined()
    await retry
    expect(Reflect.get(runtime, 'pluginCatalogStatus')).toBe('ready')
  })

  it('settles installed-list failures independently, including catalog refreshes that skip entitlements', async () => {
    const runtime = setup()
    Reflect.deleteProperty(runtime, 'refreshInstalledEntitlements')
    Reflect.set(runtime, 'readInstalledEntitlements', vi.fn(async () => { throw new Error('Authorization unavailable') }))
    const refreshInstalled = Reflect.get(runtime, 'refreshInstalledEntitlements').bind(runtime) as () => Promise<void>
    await expect(refreshInstalled()).rejects.toThrow('Authorization unavailable')
    expect(Reflect.get(runtime, 'installedPluginsStatus')).toBe('error')
    await runtime.refreshPluginCatalog({ refreshEntitlements: false })
    expect(Reflect.get(runtime, 'pluginCatalogStatus')).toBe('ready')
    expect(Reflect.get(runtime, 'installedPluginsStatus')).toBe('error')
    Reflect.set(runtime, 'readInstalledEntitlements', vi.fn(async () => {}))
    await refreshInstalled()
    expect(Reflect.get(runtime, 'installedPluginsStatus')).toBe('ready')
    Reflect.set(runtime, 'readInstalledEntitlements', vi.fn(async () => { throw new Error('Routine renewal failed') }))
    await expect(refreshInstalled()).rejects.toThrow('Routine renewal failed')
    expect(Reflect.get(runtime, 'installedPluginsStatus')).toBe('ready')
  })

  it('loads organizations for staff, locks into a single active organization with debug_org_id scoping, switches cleanly, and blocks regular users', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const orgB = '22222222-2222-4222-8222-222222222222'
    const instanceA = `com.motusai.gateway.org-${orgA}`
    const instanceB = `com.motusai.gateway.org-${orgB}`
    const fetchCalls: Array<{ url: string; method: string; body?: string }> = []
    const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = input.toString()
      const method = init?.method ?? 'GET'
      const body = typeof init?.body === 'string' ? init.body : undefined
      fetchCalls.push({ url, method, body })
      if (url.endsWith('/debug-organizations')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: orgB, name: '中研', slug: 'sinno', granted_plugin_count: 1 },
              { id: orgA, name: 'AGIMX', slug: 'agimx', granted_plugin_count: 1 },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/plugins?')) {
        const parsed = new URL(url)
        const debugOrgId = parsed.searchParams.get('debug_org_id')
        const targetOrg = debugOrgId === orgB
          ? {
              id: orgB,
              name: '中研',
              display_name: 'Sinno 数据网关',
              description: '中研定制简介',
              plugin_name: { en_US: 'Sinno 数据网关', zh_Hans: 'Sinno 数据网关' },
              plugin_description: { en_US: '中研定制简介', zh_Hans: '中研定制简介' },
            }
          : {
              id: orgA,
              name: 'AGIMX',
              display_name: null,
              description: null,
              plugin_name: { en_US: 'MotusAI Gateway', zh_Hans: 'MotusAI Gateway' },
              plugin_description: { en_US: 'Default desc', zh_Hans: '默认简介' },
            }
        return new Response(
          JSON.stringify({
            items: [
              {
                plugin_id: 'com.motusai.gateway',
                kind: 'plugin',
                visibility: 'organization',
                organization: { id: targetOrg.id, name: targetOrg.name },
                organizations: [targetOrg],
                name: targetOrg.plugin_name,
                description: targetOrg.plugin_description,
                labels: ['utilities'],
                publisher_id: 'motusai',
                publisher_type: 'official',
                latest_version: '1.0.0',
                package_sha256: 'a'.repeat(64),
                package_size: 10,
                api_version: '2',
                min_seed_version: '0.3.0',
                runtime_kind: 'native-host',
                permissions: [],
                capabilities: [],
                compatible: true,
                published_at: '2026-12-11T00:00:00.000Z',
                icon_url: null,
                icon_dark_url: null,
                download_url: 'https://cloud.example.com/dl.seedpkg',
                platform: process.platform === 'win32' || process.platform === 'linux' ? process.platform : 'darwin',
                architecture: process.arch === 'x64' ? 'x64' : 'arm64',
              },
            ],
            next_cursor: null,
          }),
          { status: 200 },
        )
      }
      if (url.endsWith('/entitlements')) {
        const parsedBody = body ? (JSON.parse(body) as { debug_org_id?: string }) : {}
        const targetOrg = parsedBody.debug_org_id === orgB
          ? {
              id: orgB,
              name: '中研',
              branding: { display_name: 'Sinno 数据网关', description: '中研定制简介' },
              managed_config: {
                organization_id: orgB,
                organization_name: '中研',
                revision: 'rev-b',
                values: { origin: 'https://sinno.example.com' },
              },
            }
          : {
              id: orgA,
              name: 'AGIMX',
              managed_config: {
                organization_id: orgA,
                organization_name: 'AGIMX',
                revision: 'rev-a',
                values: { origin: 'https://agimx.example.com' },
              },
            }
        return new Response(
          JSON.stringify({
            items: [
              {
                plugin_id: 'com.motusai.gateway',
                visibility: 'organization',
                authorized: true,
                organization: { id: targetOrg.id, name: targetOrg.name },
                managed_config: targetOrg.managed_config,
                organization_grants: [
                  {
                    organization: { id: targetOrg.id, name: targetOrg.name },
                    ...('branding' in targetOrg && targetOrg.branding ? { branding: targetOrg.branding } : {}),
                    managed_config: targetOrg.managed_config,
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchStub)
    try {
      const runtime = setup()
      const reloadPlugins = vi.fn(async () => {})
      let savedOrgId: string | null = null
      const setActiveOrganizationId = vi.fn(async (_userId: string, orgId: string | null) => {
        savedOrgId = orgId
      })
      const setScope = vi.fn(async () => true)
      Object.assign(runtime, {
        user: { id: 'u-admin', displayName: 'Admin', role: 'admin' },
        debugCatalogOrganizations: [],
        activeOrganizationId: null,
        authorizedInstalledPluginIds: new Set(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        remotePluginCatalogNextCursor: null,
        remotePluginCatalogRevision: '',
        installedPlugins: [],
        workbenchRuntime: {
          setScope,
          call: vi.fn(async () => ({ manifest: { apps: [] } })),
        },
        distribution: {
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        },
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          activeOrganizationId: () => savedOrgId,
          setActiveOrganizationId,
          legacyOrgPluginMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
          legacyWorkbenchOrgMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
          markLegacyWorkbenchOrgMigrated: vi.fn(async () => {}),
        },
        pluginInstaller: {
          listInstalled: vi.fn(async () => [
            { id: instanceA, version: '1.0.0', visibility: 'organization' },
            { id: instanceB, version: '1.0.0', visibility: 'organization' },
          ]),
          syncEntitlements: vi.fn(async () => {}),
        },
        updatePluginsAfterStartup: vi.fn(),
        reloadPlugins,
      })
      Reflect.deleteProperty(runtime, 'fetchPluginCatalog')
      Reflect.deleteProperty(runtime, 'refreshInstalledEntitlements')

      await runtime.refreshPluginCatalog()
      expect(Reflect.get(runtime, 'debugCatalogOrganizations')).toHaveLength(2)
      expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(orgA)
      expect(savedOrgId).toBe(orgA)
      const catalog = Reflect.get(runtime, 'remotePluginCatalog') as SeedCatalogPlugin[]
      expect(
        catalog.map((item) => ({
          id: item.id,
          source: item.sourcePackageId,
          org: item.organization?.name,
          name: item.name.zh_Hans,
        })),
      ).toEqual([
        { id: instanceA, source: 'com.motusai.gateway', org: 'AGIMX', name: 'MotusAI Gateway' },
      ])
      expect(fetchCalls.some((c) => c.url.endsWith('/debug-organizations'))).toBe(true)
      expect(fetchCalls.some((c) => c.url.includes(`/plugins?`) && c.url.includes(`debug_org_id=${orgA}`))).toBe(true)
      const entCall = fetchCalls.filter((c) => c.url.endsWith('/entitlements')).pop()
      expect(JSON.parse(entCall?.body ?? '{}')).toEqual({
        plugin_ids: ['com.motusai.gateway'],
        include_managed_config: true,
        debug_org_id: orgA,
      })
      const authorized = Reflect.get(runtime, 'authorizedInstalledPluginIds') as Set<string>
      expect(authorized.has(instanceA)).toBe(true)
      expect(authorized.has(instanceB)).toBe(false)
      expect(authorized.has('com.motusai.gateway')).toBe(false)

      // Switching active organization scopes catalog, entitlements, workbench, and plugins to orgB
      fetchCalls.length = 0
      reloadPlugins.mockClear()
      await runtime.setActiveOrganization(orgB)
      expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(orgB)
      expect(savedOrgId).toBe(orgB)
      expect(setScope).toHaveBeenCalledWith(orgB)
      expect(fetchCalls.some((c) => c.url.includes(`debug_org_id=${orgB}`))).toBe(true)
      expect(reloadPlugins).toHaveBeenCalledOnce()
      const switchedAuthorized = Reflect.get(runtime, 'authorizedInstalledPluginIds') as Set<string>
      expect(switchedAuthorized.has(instanceB)).toBe(true)
      expect(switchedAuthorized.has(instanceA)).toBe(false)

      // Regular users cannot query debug-organizations or switch active organization
      Reflect.set(runtime, 'user', { id: 'u-normal', displayName: 'User', role: 'user' })
      Reflect.set(runtime, 'activeOrganizationId', null)
      fetchCalls.length = 0
      await runtime.refreshPluginCatalog()
      expect(fetchCalls.some((c) => c.url.endsWith('/debug-organizations'))).toBe(false)
      expect(Reflect.get(runtime, 'debugCatalogOrganizations')).toEqual([])
      await expect(runtime.setActiveOrganization(orgB)).rejects.toThrow('管理员或开发者')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('expands authorized development plugins into per-organization instances, hides legacy bare org installs, and scopes enterprise connectors by active org', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const orgB = '22222222-2222-4222-8222-222222222222'
    const baseId = 'com.motusai.seed.edge'
    const instanceA = `${baseId}.org-${orgA}`
    const instanceB = `${baseId}.org-${orgB}`

    const runtime = setup()
    Object.assign(runtime, {
      stopping: false,
      resettingPluginData: false,
      user: { id: 'u-admin', displayName: 'Admin', role: 'admin' },
      activeOrganizationId: orgA,
      developmentPluginStates: {},
      installedPlugins: [],
      runtimePlugins: [],
      authorizedInstalledPluginIds: new Set([instanceA, instanceB]),
      entitlementsConfirmed: true,
      pluginManagedEntitlements: new Map([
        [
          instanceA,
          {
            organizationId: orgA,
            organizationName: '中研',
            revision: 'rev-a',
            signature: `${orgA}:rev-a`,
            values: { origin: 'https://sinno.example.com' },
            displayName: 'Sinno 数据网关',
          },
        ],
        [
          instanceB,
          {
            organizationId: orgB,
            organizationName: 'AGIMX',
            revision: 'rev-b',
            signature: `${orgB}:rev-b`,
            values: { origin: 'https://agimx.example.com' },
          },
        ],
      ]),
      appliedManagedSignatures: new Map(),
      developmentPlugins: {
        failures: new Map(),
        pruneSnapshots: vi.fn(async () => {}),
        refresh: vi.fn(async () => [
          {
            installed: {
              id: baseId,
              visibility: 'public',
              name: { en_US: 'MotusAI Seed Edge', zh_Hans: 'MotusAI Seed Edge' },
              description: { en_US: 'Edge', zh_Hans: 'Edge' },
              labels: ['utilities'],
              version: '0.1.5',
              publisher: 'motusai',
              manifestDigest: 'digest-1',
              capabilities: [],
              permissions: [],
              source: 'development',
              publisherType: 'official',
              status: 'ready',
              enabled: true,
            },
            runtime: {
              package_id: baseId,
              version: '0.1.5',
              api_version: 2,
              runtime_kind: 'native-host',
              publisher_type: 'official',
              has_service: true,
              permissions: [],
              sdk_manifest: { id: baseId, version: '0.1.5' },
            },
          },
        ]),
      },
      pluginInstaller: {
        pruneInactiveVersions: vi.fn(async () => {}),
        // Legacy bare org installation record should be excluded (A2)
        listInstalled: vi.fn(async () => [
          {
            id: baseId,
            visibility: 'organization',
            name: { en_US: 'Legacy', zh_Hans: 'Legacy' },
            description: { en_US: 'Legacy', zh_Hans: 'Legacy' },
            labels: ['utilities'],
            version: '0.1.4',
            publisher: 'motusai',
            manifestDigest: 'digest-old',
            capabilities: [],
            permissions: [],
            source: 'installed',
            publisherType: 'official',
            status: 'ready',
            enabled: true,
          },
        ]),
        listRuntimePlugins: vi.fn(async () => []),
        listInstalledThemeSources: vi.fn(async () => []),
      },
      publishDevelopmentStatus: vi.fn(async () => {}),
      builtinCapabilities: { runtimeDefinitions: () => [], isBuiltin: () => false },
      store: { builtinTerminalEnabled: () => false, languagePreference: () => 'zh-CN' },
      pluginViewHosts: new Map(),
      pluginCapabilityCatalog: {
        capabilities: (plugin: { package_id: string }) =>
          plugin.package_id.startsWith(baseId) ? [{ id: 'enterprise_data' }] : [],
        remove: vi.fn(),
      },
      pluginBrowserAuthorization: { cancelPlugin: vi.fn() },
      nativeHost: { close: vi.fn(async () => {}) },
      sandboxHost: { configure: vi.fn(async () => {}) },
    })

    const reloadSources = Reflect.get(runtime, 'reloadPluginSources').bind(runtime) as () => Promise<void>
    await reloadSources()

    const installedList = Reflect.get(runtime, 'installedPlugins') as Array<{
      id: string
      sourcePackageId?: string
      organization?: { id: string; name: string } | null
      name: { zh_Hans: string }
    }>
    expect(
      installedList.map((item) => ({
        id: item.id,
        source: item.sourcePackageId,
        org: item.organization?.name,
        name: item.name.zh_Hans,
      })),
    ).toEqual([
      { id: instanceA, source: baseId, org: '中研', name: 'Sinno 数据网关' },
      { id: instanceB, source: baseId, org: 'AGIMX', name: 'MotusAI Seed Edge' },
    ])

    const runtimes = Reflect.get(runtime, 'runtimePlugins') as Array<{ package_id: string }>
    expect(runtimes.map((item) => item.package_id)).toEqual([instanceA, instanceB])

    const findConnectors = Reflect.get(runtime, 'findEnterpriseConnectorPlugins').bind(runtime) as (
      capabilityId?: string,
    ) => Array<{ package_id: string }>
    // Enterprise connectors are strictly scoped to the active organization
    expect(findConnectors('enterprise_data').map((item) => item.package_id)).toEqual([instanceA])

    // Switching active organization scopes enterprise connectors to that org only
    Reflect.set(runtime, 'activeOrganizationId', orgB)
    expect(findConnectors('enterprise_data').map((item) => item.package_id)).toEqual([instanceB])
  })

  it('isolates workbench scope, agent contexts, pendingAskAppIds, and caches when switching active organization', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const orgB = '22222222-2222-4222-8222-222222222222'
    const runtime = setup()
    const setScope = vi.fn(async () => true)
    const allApps = [
      { id: 'app-default', name: 'Default App', description: '', icon: 'layout-grid', pinned: false, order: 0, updatedAt: '', organizationId: orgB },
      { id: 'app-org-a', name: 'Org A App', description: '', icon: 'layout-grid', pinned: false, order: 1, updatedAt: '', organizationId: orgA },
    ]
    const call = vi.fn(async () => {
      const currentScope = Reflect.get(runtime, 'activeOrganizationId') as string | null
      return {
        ready: true,
        rootDir: '/tmp/wb',
        manifest: {
          schemaVersion: 1,
          workbenchApiVersion: 1,
          activeAppId: 'app-default',
          apps: currentScope ? allApps.filter((a) => a.organizationId === currentScope) : allApps,
        },
        catalog: null,
        bundles: {},
        lastRuntimeErrors: {},
      }
    })
    const copilotState = new Map([['app-1', { actions: [], context: { foo: 1 }, updatedAt: '2026-12-11T00:00:00Z' }]])
    const appNames = new Map([['app-1', '旧工作台']])
    Object.assign(runtime, {
      user: { id: 'u-admin', displayName: 'Admin', role: 'admin' },
      debugCatalogOrganizations: [
        { id: orgA, name: 'AGIMX', slug: 'agimx', granted_plugin_count: 1 },
        { id: orgB, name: 'Sinno', slug: 'sinno', granted_plugin_count: 1 },
      ],
      activeOrganizationId: orgB,
      store: { setActiveOrganizationId: vi.fn(async () => {}) },
      refreshPluginCatalog: vi.fn(async () => []),
      refreshInstalledEntitlements: vi.fn(async () => {}),
      reloadPlugins: vi.fn(async () => {}),
      workbenchDatasetCatalogCache: { result: { status: 'ready', datasets: [] }, expiresAt: Date.now() + 60_000 },
      workbenchCopilotState: copilotState,
      workbenchAppNames: appNames,
      workbenchTrayApps: [{ id: 'app-1', name: '旧工作台', pinned: false, order: 0, updatedAt: '' }],
      trayStateChanged: vi.fn(),
      emitWorkbenchDataInvalidation: vi.fn(),
      workbenchRuntime: { setScope, call },
      agentRuntime: {
        call: vi.fn(async () => ({
          context_ids: [
            'workbench-build:app-default',
            'workbench-build:app-org-a',
            `org:${orgB}:workbench-build:app-org-b`,
            `org:${orgA}:workbench-build:global`,
          ],
        })),
      },
    })

    const getContextId = Reflect.get(runtime, 'workbenchAssistantContextId').bind(runtime) as (
      appId?: string,
      profile?: 'workbench-build' | 'workbench-copilot',
    ) => string

    // Initially locked in Org B: pendingAskAppIds and global context are scoped to Org B
    expect(getContextId('app-1', 'workbench-build')).toBe('workbench-build:app-1')
    expect(getContextId(undefined, 'workbench-copilot')).toBe(`org:${orgB}:workbench-copilot:global`)
    const orgBSnap = await runtime.workbenchCall<{ pendingAskAppIds?: string[] }>({ type: 'snapshot' })
    expect(orgBSnap.pendingAskAppIds).toEqual(['app-default'])

    // Switching to Org A clears caches, sets runtime scope, filters pending questions by visible apps, and isolates global context
    await runtime.setActiveOrganization(orgA)
    expect(setScope).toHaveBeenCalledWith(orgA)
    expect(Reflect.get(runtime, 'workbenchDatasetCatalogCache')).toBeNull()
    expect(copilotState.size).toBe(0)
    expect(appNames.size).toBe(0)
    expect(Reflect.get(runtime, 'workbenchTrayApps')).toEqual([])
    expect(getContextId('app-1', 'workbench-build')).toBe('workbench-build:app-1')
    expect(getContextId(undefined, 'workbench-build')).toBe(`org:${orgA}:workbench-build:global`)

    const orgASnap = await runtime.workbenchCall<{ pendingAskAppIds?: string[] }>({ type: 'snapshot' })
    expect(orgASnap.pendingAskAppIds).toEqual(['app-org-a'])

    // Switching back to Org B restores Org B scope
    await runtime.setActiveOrganization(orgB)
    expect(setScope).toHaveBeenLastCalledWith(orgB)
    expect(getContextId(undefined, 'workbench-build')).toBe(`org:${orgB}:workbench-build:global`)
  })

  it('migrates legacy unscoped organization plugins once during readInstalledEntitlements', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-runtime-org-migrate-'))
    const legacyId = 'com.motusai.gateway'
    const orgA = '11111111-1111-4111-8111-111111111111'
    const targetId = `${legacyId}.org-${orgA}`

    const fetchStub = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              plugin_id: legacyId,
              visibility: 'organization',
              authorized: true,
              organization: { id: orgA, name: 'Acme' },
              managed_config: {
                organization_id: orgA,
                organization_name: 'Acme',
                revision: 'rev-1',
                values: { origin: 'https://acme.example.com' },
              },
            },
          ],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchStub)
    try {
      await mkdir(join(userData, 'plugin-data', legacyId), { recursive: true })
      await writeFile(join(userData, 'plugin-data', legacyId, 'state.json'), '{"v":1}\n')

      let installedIds = [legacyId]
      const migrateLegacyPluginId = vi.fn(async (_legacy: string, target: string) => {
        if (!installedIds.includes(target)) installedIds = [...installedIds, target]
        return { migratedInstall: true }
      })
      const configs: Record<string, unknown> = { [`${legacyId}:conn`]: { values: { origin: 'https://acme.example.com' } } }
      const secrets: Record<string, Record<string, string>> = { [legacyId]: { token: 'tok-1' } }
      const migratedMarkers = new Map<string, string>()

      const runtime = setup()
      const reloadPlugins = vi.fn(async () => {})
      Object.assign(runtime, {
        user: { id: 'u-1', displayName: 'User', role: 'user' },
        activeOrganizationId: null,
        authorizedInstalledPluginIds: new Set<string>(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        installedPlugins: [],
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          legacyOrgPluginMigratedAt: vi.fn(async (pluginId: string) => migratedMarkers.get(pluginId)),
          markLegacyOrgPluginMigrated: vi.fn(async (pluginId: string, timestamp: string) => {
            migratedMarkers.set(pluginId, timestamp)
          }),
          pluginConfigurationEntries: (pluginId: string) =>
            Object.entries(configs)
              .filter(([k]) => k.startsWith(`${pluginId}:`))
              .map(([k, value]) => ({ settingId: k.slice(pluginId.length + 1), value })),
          pluginConfiguration: (key: string) => configs[key],
          setPluginConfigurations: vi.fn(async (updates: Record<string, unknown>) => {
            Object.assign(configs, updates)
          }),
          pluginSecretEntries: (pluginId: string) =>
            Object.entries(secrets[pluginId] ?? {}).map(([key, value]) => ({ key, value })),
          pluginSecret: (pluginId: string, key: string) => secrets[pluginId]?.[key],
          setPluginSecret: vi.fn(async (pluginId: string, key: string, value: string) => {
            secrets[pluginId] = { ...(secrets[pluginId] ?? {}), [key]: value }
          }),
          loadPluginData: vi.fn(async () => ({ revision: 0, data: null })),
          savePluginData: vi.fn(async () => ({ revision: 1, data: null })),
          copyLocalClientScopes: vi.fn(async () => 0),
        },
        pluginInstaller: {
          root: join(userData, 'plugins'),
          listInstalled: vi.fn(async () =>
            installedIds.map((id) => ({ id, version: '1.0.0', visibility: 'organization' as const })),
          ),
          syncEntitlements: vi.fn(async () => {}),
          migrateLegacyPluginId,
        },
        reloadPlugins,
      })

      const readEntitlements = Reflect.get(runtime, 'readInstalledEntitlements').bind(runtime) as () => Promise<void>

      // Legacy plugin is migrated once, preserves legacy data, and triggers reload
      reloadPlugins.mockClear()
      await readEntitlements()
      expect(migrateLegacyPluginId).toHaveBeenCalledTimes(1)
      expect(migrateLegacyPluginId).toHaveBeenCalledWith(legacyId, targetId)
      expect(installedIds).toEqual([legacyId, targetId])
      expect(secrets[targetId]?.token).toBe('tok-1')
      expect(secrets[legacyId]?.token).toBe('tok-1')
      expect(configs[`${targetId}:conn`]).toEqual({ values: { origin: 'https://acme.example.com' } })
      expect(migratedMarkers.has(legacyId)).toBe(true)
      expect(reloadPlugins).toHaveBeenCalledOnce()

      // Subsequent refreshes do not re-run migration
      await readEntitlements()
      expect(migrateLegacyPluginId).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
      await rm(userData, { recursive: true, force: true })
    }
  })

  it('deduplicates concurrent readInstalledEntitlements migrations and aborts state mutation if session ends mid-migration', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-runtime-org-migrate-race-'))
    const legacyId = 'com.motusai.gateway'
    const orgA = '11111111-1111-4111-8111-111111111111'
    const targetId = `${legacyId}.org-${orgA}`

    const fetchStub = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              plugin_id: legacyId,
              visibility: 'organization',
              authorized: true,
              organization: { id: orgA, name: 'Acme' },
              managed_config: {
                organization_id: orgA,
                organization_name: 'Acme',
                revision: 'rev-1',
                values: {},
              },
            },
          ],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchStub)
    try {
      let resolveInstallMigration!: (val: { migratedInstall: boolean }) => void
      const migrateLegacyPluginId = vi.fn(
        () =>
          new Promise<{ migratedInstall: boolean }>((resolve) => {
            resolveInstallMigration = resolve
          }),
      )
      let installedIds = [legacyId]
      const migratedMarkers = new Map<string, string>()

      const runtime = setup()
      const reloadPlugins = vi.fn(async () => {})
      const syncEntitlements = vi.fn(async () => {})
      Object.assign(runtime, {
        user: { id: 'u-1', displayName: 'User', role: 'user' },
        activeOrganizationId: null,
        authorizedInstalledPluginIds: new Set<string>(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        installedPlugins: [],
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          legacyOrgPluginMigratedAt: vi.fn(async (pluginId: string) => migratedMarkers.get(pluginId)),
          markLegacyOrgPluginMigrated: vi.fn(async (pluginId: string, timestamp: string) => {
            migratedMarkers.set(pluginId, timestamp)
          }),
          pluginConfigurationEntries: () => [],
          pluginConfiguration: () => undefined,
          setPluginConfigurations: vi.fn(async () => {}),
          pluginSecretEntries: () => [],
          pluginSecret: () => undefined,
          setPluginSecret: vi.fn(async () => {}),
          loadPluginData: vi.fn(async () => ({ revision: 0, data: null })),
          savePluginData: vi.fn(async () => ({ revision: 1, data: null })),
          copyLocalClientScopes: vi.fn(async () => 0),
        },
        pluginInstaller: {
          root: join(userData, 'plugins'),
          listInstalled: vi.fn(async () =>
            installedIds.map((id) => ({ id, version: '1.0.0', visibility: 'organization' as const })),
          ),
          syncEntitlements,
          migrateLegacyPluginId,
        },
        reloadPlugins,
      })

      const readEntitlements = Reflect.get(runtime, 'readInstalledEntitlements').bind(runtime) as () => Promise<void>

      // Two concurrent entitlement refreshes share the same in-flight migration
      const call1 = readEntitlements()
      const call2 = readEntitlements()
      await vi.waitFor(() => {
        expect(migrateLegacyPluginId).toHaveBeenCalledTimes(1)
      })
      installedIds = [legacyId, targetId]
      resolveInstallMigration({ migratedInstall: true })
      await Promise.all([call1, call2])
      expect(migrateLegacyPluginId).toHaveBeenCalledTimes(1)

      // Logout mid-migration aborts before committing authorizedInstalledPluginIds or reloading plugins
      migratedMarkers.clear()
      installedIds = [legacyId]
      reloadPlugins.mockClear()
      syncEntitlements.mockClear()
      Reflect.set(runtime, 'authorizedInstalledPluginIds', new Set<string>())
      const migrateSpy2 = vi.fn(
        () =>
          new Promise<{ migratedInstall: boolean }>((resolve) => {
            resolveInstallMigration = resolve
          }),
      )
      Reflect.get(runtime, 'pluginInstaller').migrateLegacyPluginId = migrateSpy2
      const logoutCall = readEntitlements()
      await vi.waitFor(() => {
        expect(migrateSpy2).toHaveBeenCalledTimes(1)
      })
      // User logs out while migration is finishing
      Reflect.set(runtime, 'user', null)
      resolveInstallMigration({ migratedInstall: true })
      await logoutCall
      expect(syncEntitlements).not.toHaveBeenCalled()
      expect((Reflect.get(runtime, 'authorizedInstalledPluginIds') as Set<string>).size).toBe(0)
      expect(reloadPlugins).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
      await rm(userData, { recursive: true, force: true })
    }
  })

  it('preserves pending legacy organization theme bindings before entitlements load and clears unauthorized ones afterward', async () => {
    const legacyThemeId = 'com.motusai.theme.enterprise'
    const runtime = setup()
    let currentBindings = {
      light: { pluginId: legacyThemeId, themeId: 'brand-light' },
      dark: null,
    }
    const setThemeBindings = vi.fn(async (next: typeof currentBindings) => {
      currentBindings = next
    })

    Object.assign(runtime, {
      stopping: false,
      resettingPluginData: false,
      user: { id: 'u-1', displayName: 'User', role: 'user' },
      activeOrganizationId: null,
      developmentPluginStates: {},
      installedPlugins: [],
      runtimePlugins: [],
      authorizedInstalledPluginIds: new Set<string>(),
      entitlementsConfirmed: false,
      pluginManagedEntitlements: new Map(),
      appliedManagedSignatures: new Map(),
      developmentPlugins: {
        failures: new Map(),
        pruneSnapshots: vi.fn(async () => {}),
        refresh: vi.fn(async () => []),
      },
      pluginInstaller: {
        pruneInactiveVersions: vi.fn(async () => {}),
        listInstalled: vi.fn(async () => [
          {
            id: legacyThemeId,
            visibility: 'organization' as const,
            kind: 'theme' as const,
            runtimeKind: 'theme' as const,
            name: { en_US: 'Brand Theme', zh_Hans: '品牌主题' },
            description: { en_US: 'Theme', zh_Hans: 'Theme' },
            labels: ['design'],
            version: '1.0.0',
            publisher: 'motusai',
            manifestDigest: 'digest-1',
            capabilities: [],
            permissions: [],
            source: 'installed' as const,
            publisherType: 'official' as const,
            status: 'ready' as const,
            enabled: true,
          },
        ]),
        listRuntimePlugins: vi.fn(async () => []),
        listInstalledThemeSources: vi.fn(async () => []),
      },
      publishDevelopmentStatus: vi.fn(async () => {}),
      builtinCapabilities: { runtimeDefinitions: () => [], isBuiltin: () => false },
      store: {
        builtinTerminalEnabled: () => false,
        languagePreference: () => 'zh-CN',
        themeBindings: () => ({ ...currentBindings }),
        setThemeBindings,
      },
      pluginViewHosts: new Map(),
      pluginCapabilityCatalog: { capabilities: () => [], remove: vi.fn() },
      pluginBrowserAuthorization: { cancelPlugin: vi.fn() },
      nativeHost: { close: vi.fn(async () => {}) },
      sandboxHost: { configure: vi.fn(async () => {}) },
    })

    const reloadSources = Reflect.get(runtime, 'reloadPluginSources').bind(runtime) as () => Promise<void>

    // Before entitlements have loaded (entitlementsConfirmed === false), preserve legacy org theme binding
    await reloadSources()
    expect(setThemeBindings).not.toHaveBeenCalled()
    expect(currentBindings.light).toEqual({ pluginId: legacyThemeId, themeId: 'brand-light' })

    // Once entitlements are confirmed and legacy theme is still absent/unauthorized, clear stale binding
    Reflect.set(runtime, 'entitlementsConfirmed', true)
    await reloadSources()
    expect(setThemeBindings).toHaveBeenCalledWith({ light: null, dark: null })
  })

  it('migrates legacy workbenches to userOwnOrganizationId (not client orgs) before locking staff single active organization', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-runtime-wb-migrate-'))
    const alphaClientOrgId = '00000000-0000-4000-8000-000000000001'
    const companyOrgId = 'ed8f512e-8aa9-4665-82e6-faa2ca9999a9'
    const otherOrgId = 'a08ac4dc-f6c8-4346-b7de-c6c813be1cfb'
    const singlePluginOrgId = '18f876e6-70a2-4743-b148-ef5c6d638da4'
    const edgeId = 'com.motusai.seed.edge'
    const iqId = 'com.motusai.seed.iq'

    const fetchStub = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              plugin_id: iqId,
              visibility: 'organization',
              authorized: true,
              organization: { id: singlePluginOrgId, name: 'IQ Org' },
              managed_config: {
                organization_id: singlePluginOrgId,
                organization_name: 'IQ Org',
                revision: 'rev-1',
                values: {},
              },
            },
            {
              plugin_id: edgeId,
              visibility: 'organization',
              authorized: true,
              organization: { id: companyOrgId, name: 'AGIMX' },
              managed_config: {
                organization_id: companyOrgId,
                organization_name: 'AGIMX',
                revision: 'rev-2',
                values: {},
              },
              organization_grants: [
                {
                  organization: { id: companyOrgId, name: 'AGIMX' },
                  managed_config: {
                    organization_id: companyOrgId,
                    organization_name: 'AGIMX',
                    revision: 'rev-2',
                    values: {},
                  },
                },
                {
                  organization: { id: otherOrgId, name: 'Sinno' },
                  managed_config: {
                    organization_id: otherOrgId,
                    organization_name: 'Sinno',
                    revision: 'rev-3',
                    values: {},
                  },
                },
              ],
            },
          ],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchStub)
    try {
      await mkdir(join(userData, 'workbench', 'apps', 'app-1'), { recursive: true })
      await writeFile(
        join(userData, 'workbench', 'workbench.json'),
        JSON.stringify({
          schemaVersion: 1,
          workbenchApiVersion: 1,
          apps: [
            {
              id: 'app-1',
              name: '历史工作台',
              description: '',
              icon: 'layout-grid',
              pinned: false,
              order: 0,
              updatedAt: '2026-12-10T00:00:00.000Z',
            },
          ],
        }),
      )

      let migratedAt: string | undefined
      let savedOrgId: string | null = null
      const setActiveOrganizationId = vi.fn(async (_userId: string, orgId: string | null) => {
        savedOrgId = orgId
      })
      const runtime = setup()
      Object.assign(runtime, {
        user: { id: 'u-staff', displayName: 'Staff', role: 'developer' },
        debugCatalogOrganizations: [
          { id: alphaClientOrgId, name: 'Acme', slug: 'acme', granted_plugin_count: 1 },
          { id: otherOrgId, name: 'Sinno', slug: 'sinno', granted_plugin_count: 1 },
          { id: companyOrgId, name: 'AGIMX', slug: 'agimx', granted_plugin_count: 1 },
        ],
        activeOrganizationId: null,
        authorizedInstalledPluginIds: new Set<string>(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        installedPlugins: [],
        findEnterpriseConnectorPlugins: vi.fn((capId: string) =>
          capId === 'workbench_cloud' ? [{ package_id: `${edgeId}.org-${companyOrgId}` }] : [],
        ),
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          activeOrganizationId: () => savedOrgId,
          setActiveOrganizationId,
          legacyOrgPluginMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
          legacyWorkbenchOrgMigratedAt: vi.fn(async () => migratedAt),
          markLegacyWorkbenchOrgMigrated: vi.fn(async (ts: string) => {
            migratedAt = ts
          }),
        },
        pluginInstaller: {
          root: join(userData, 'plugins'),
          listInstalled: vi.fn(async () => [
            { id: `${iqId}.org-${singlePluginOrgId}`, version: '1.0.0', visibility: 'organization' as const },
            { id: `${edgeId}.org-${companyOrgId}`, version: '0.1.6', visibility: 'organization' as const },
          ]),
          syncEntitlements: vi.fn(async () => {}),
        },
        reloadPlugins: vi.fn(async () => {}),
      })

      const resolveBeforeCatalog = Reflect.get(runtime, 'resolveStaffActiveOrganizationBeforeCatalog').bind(
        runtime,
      ) as () => Promise<void>
      await resolveBeforeCatalog()

      const updatedManifest = JSON.parse(await readFile(join(userData, 'workbench', 'workbench.json'), 'utf8'))
      expect(updatedManifest.apps[0].organizationId).toBe(companyOrgId)
      expect(migratedAt).toBeTruthy()
      expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(companyOrgId)
      expect(savedOrgId).toBe(companyOrgId)
    } finally {
      vi.unstubAllGlobals()
      await rm(userData, { recursive: true, force: true })
    }
  })

  it('skips legacy migration for 0-org staff when isMember is false everywhere and honors isMember true when present', async () => {
    const userData = await mkdtemp(join(tmpdir(), 'seed-runtime-wb-zero-org-'))
    const clientOrgId = '00000000-0000-4000-8000-000000000001'
    const ownOrgId = 'ed8f512e-8aa9-4665-82e6-faa2ca9999a9'
    const edgeId = 'com.motusai.seed.edge'

    const fetchStub = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              plugin_id: edgeId,
              visibility: 'organization',
              authorized: true,
              organization: { id: clientOrgId, name: 'Client A' },
              managed_config: {
                organization_id: clientOrgId,
                organization_name: 'Client A',
                revision: 'rev-1',
                values: {},
              },
              organization_grants: [
                {
                  organization: { id: clientOrgId, name: 'Client A' },
                  managed_config: {
                    organization_id: clientOrgId,
                    organization_name: 'Client A',
                    revision: 'rev-1',
                    values: {},
                  },
                },
                {
                  organization: { id: ownOrgId, name: 'Own Org' },
                  managed_config: {
                    organization_id: ownOrgId,
                    organization_name: 'Own Org',
                    revision: 'rev-2',
                    values: {},
                  },
                },
              ],
            },
          ],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchStub)
    try {
      await mkdir(join(userData, 'workbench', 'apps', 'app-1'), { recursive: true })
      await writeFile(
        join(userData, 'workbench', 'workbench.json'),
        JSON.stringify({
          schemaVersion: 1,
          workbenchApiVersion: 1,
          apps: [
            {
              id: 'app-1',
              name: '历史工作台',
              description: '',
              icon: 'layout-grid',
              pinned: false,
              order: 0,
              updatedAt: '2026-12-10T00:00:00.000Z',
            },
          ],
        }),
      )

      let migratedAt: string | undefined
      let savedOrgId: string | null = null
      const zeroOrgRuntime = setup()
      Object.assign(zeroOrgRuntime, {
        user: { id: 'u-zero', displayName: 'Zero Org Staff', role: 'developer' },
        debugCatalogOrganizations: [
          { id: clientOrgId, name: 'Client A', slug: 'client-a', grantedPluginCount: 1, isMember: false },
          { id: ownOrgId, name: 'Own Org', slug: 'own-org', grantedPluginCount: 1, isMember: false },
        ],
        activeOrganizationId: null,
        authorizedInstalledPluginIds: new Set<string>(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        installedPlugins: [],
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          activeOrganizationId: () => savedOrgId,
          setActiveOrganizationId: vi.fn(async (_u: string, orgId: string | null) => {
            savedOrgId = orgId
          }),
          legacyOrgPluginMigratedAt: vi.fn(async () => undefined),
          legacyWorkbenchOrgMigratedAt: vi.fn(async () => migratedAt),
          markLegacyWorkbenchOrgMigrated: vi.fn(async (ts: string) => {
            migratedAt = ts
          }),
        },
        pluginInstaller: {
          root: join(userData, 'plugins'),
          listInstalled: vi.fn(async () => [{ id: edgeId, version: '0.1.6', visibility: 'organization' as const }]),
          syncEntitlements: vi.fn(async () => {}),
        },
        reloadPlugins: vi.fn(async () => {}),
      })

      await (Reflect.get(zeroOrgRuntime, 'resolveStaffActiveOrganizationBeforeCatalog').bind(
        zeroOrgRuntime,
      ) as () => Promise<void>)()

      const manifestAfterZeroOrg = JSON.parse(await readFile(join(userData, 'workbench', 'workbench.json'), 'utf8'))
      expect(manifestAfterZeroOrg.apps[0].organizationId).toBeUndefined()
      expect(migratedAt).toBeUndefined()
      expect(fetchStub).not.toHaveBeenCalled()
      expect(Reflect.get(zeroOrgRuntime, 'activeOrganizationId')).toBe(clientOrgId)

      // Now simulate a staff account that IS a real member of ownOrgId even though clientOrgId has earlier grants
      savedOrgId = null
      const memberRuntime = setup()
      Object.assign(memberRuntime, {
        user: { id: 'u-member', displayName: 'Member Staff', role: 'admin' },
        debugCatalogOrganizations: [
          { id: clientOrgId, name: 'Client A', slug: 'client-a', grantedPluginCount: 1, isMember: false },
          { id: ownOrgId, name: 'Own Org', slug: 'own-org', grantedPluginCount: 1, isMember: true },
        ],
        activeOrganizationId: null,
        authorizedInstalledPluginIds: new Set<string>(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        installedPlugins: [],
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          activeOrganizationId: () => savedOrgId,
          setActiveOrganizationId: vi.fn(async (_u: string, orgId: string | null) => {
            savedOrgId = orgId
          }),
          legacyOrgPluginMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
          legacyWorkbenchOrgMigratedAt: vi.fn(async () => migratedAt),
          markLegacyWorkbenchOrgMigrated: vi.fn(async (ts: string) => {
            migratedAt = ts
          }),
        },
        pluginInstaller: {
          root: join(userData, 'plugins'),
          listInstalled: vi.fn(async () => [{ id: `${edgeId}.org-${ownOrgId}`, version: '0.1.6', visibility: 'organization' as const }]),
          syncEntitlements: vi.fn(async () => {}),
        },
        reloadPlugins: vi.fn(async () => {}),
      })

      await (Reflect.get(memberRuntime, 'resolveStaffActiveOrganizationBeforeCatalog').bind(
        memberRuntime,
      ) as () => Promise<void>)()

      const manifestAfterMember = JSON.parse(await readFile(join(userData, 'workbench', 'workbench.json'), 'utf8'))
      expect(manifestAfterMember.apps[0].organizationId).toBe(ownOrgId)
      expect(Reflect.get(memberRuntime, 'activeOrganizationId')).toBe(ownOrgId)
      expect(savedOrgId).toBe(ownOrgId)
    } finally {
      vi.unstubAllGlobals()
      await rm(userData, { recursive: true, force: true })
    }
  })

  it('rolls back activeOrganizationId, workbench scope, and persistence when setActiveOrganization fails', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const orgB = '22222222-2222-4222-8222-222222222222'
    const runtime = setup()
    const setScope = vi.fn(async () => true)
    const setActiveOrganizationId = vi.fn(async () => {})
    const publishSnapshot = vi.fn(async () => {})
    Object.assign(runtime, {
      user: { id: 'u-admin', displayName: 'Admin', role: 'admin' },
      debugCatalogOrganizations: [
        { id: orgA, name: 'AGIMX', slug: 'agimx', grantedPluginCount: 1 },
        { id: orgB, name: 'Sinno', slug: 'sinno', grantedPluginCount: 1 },
      ],
      activeOrganizationId: orgA,
      store: { setActiveOrganizationId },
      workbenchRuntime: { setScope, call: vi.fn(async () => ({ manifest: { apps: [] } })) },
      publishSnapshot,
      refreshPluginCatalog: vi.fn(async () => {
        throw new Error('Network unavailable')
      }),
    })

    await expect(runtime.setActiveOrganization(orgB)).rejects.toThrow('Network unavailable')
    expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(orgA)
    expect(setActiveOrganizationId).not.toHaveBeenCalled()
    expect(setScope).toHaveBeenNthCalledWith(1, orgB)
    expect(setScope).toHaveBeenLastCalledWith(orgA)
    expect(publishSnapshot).toHaveBeenCalled()
  })

  it('does not persist target org early when /debug-organizations succeeds but /plugins fails during setActiveOrganization', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const orgB = '22222222-2222-4222-8222-222222222222'
    const fetchStub = vi.fn(async (input: string | URL) => {
      const url = input.toString()
      if (url.endsWith('/debug-organizations')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: orgA, name: 'AGIMX', slug: 'agimx', granted_plugin_count: 1, is_member: true },
              { id: orgB, name: 'Sinno', slug: 'sinno', granted_plugin_count: 1, is_member: false },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/plugins?')) {
        return new Response('Internal Server Error', { status: 500 })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchStub)
    try {
      const runtime = setup()
      let savedOrgId: string | null = orgA
      const setActiveOrganizationId = vi.fn(async (_userId: string, orgId: string | null) => {
        savedOrgId = orgId
      })
      const setScope = vi.fn(async () => true)
      const publishSnapshot = vi.fn(async () => {})
      Object.assign(runtime, {
        user: { id: 'u-admin', displayName: 'Admin', role: 'admin' },
        debugCatalogOrganizations: [
          { id: orgA, name: 'AGIMX', slug: 'agimx', grantedPluginCount: 1, isMember: true },
          { id: orgB, name: 'Sinno', slug: 'sinno', grantedPluginCount: 1, isMember: false },
        ],
        activeOrganizationId: orgA,
        authorizedInstalledPluginIds: new Set(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        remotePluginCatalogNextCursor: null,
        remotePluginCatalogRevision: '',
        installedPlugins: [],
        distribution: {
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        },
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          activeOrganizationId: () => savedOrgId,
          setActiveOrganizationId,
          legacyOrgPluginMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
          legacyWorkbenchOrgMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
        },
        pluginInstaller: {
          listInstalled: vi.fn(async () => []),
          syncEntitlements: vi.fn(async () => {}),
        },
        workbenchRuntime: { setScope, call: vi.fn(async () => ({ manifest: { apps: [] } })) },
        publishSnapshot,
      })
      Reflect.deleteProperty(runtime, 'fetchPluginCatalog')
      Reflect.deleteProperty(runtime, 'refreshInstalledEntitlements')

      await expect(runtime.setActiveOrganization(orgB)).rejects.toThrow()
      expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(orgA)
      expect(savedOrgId).toBe(orgA)
      expect(setActiveOrganizationId).not.toHaveBeenCalledWith('u-admin', orgB)
      expect(setScope).toHaveBeenNthCalledWith(1, orgB)
      expect(setScope).toHaveBeenLastCalledWith(orgA)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('restores saved organization scope and name before initial snapshot and skips unscoped warmup while signed-in org is loading', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const runtime = setup()
    const setScope = vi.fn(async () => true)
    Object.assign(runtime, {
      user: { id: 'u-1', displayName: 'User', role: 'user' },
      activeOrganizationId: null,
      installedPluginsStatus: 'loading',
      workbenchCopilotState: new Map(),
      workbenchAppNames: new Map(),
      workbenchTrayApps: [],
      workbenchRuntime: { setScope },
      store: {
        activeOrganizationId: vi.fn((uid?: string) => (uid === 'u-1' ? orgA : null)),
        activeOrganizationName: vi.fn((uid?: string) => (uid === 'u-1' ? 'AGIMX' : null)),
      },
    })

    const shouldWarmBefore = Reflect.get(runtime, 'shouldWarmWorkbenchSnapshotAtStartup').call(runtime)
    expect(shouldWarmBefore).toBe(false)

    await Reflect.get(runtime, 'restoreActiveOrganizationScope').call(runtime, 'u-1')
    expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(orgA)
    expect(setScope).toHaveBeenCalledWith(orgA)
    expect(Reflect.get(runtime, 'resolveActiveOrganization').call(runtime)).toEqual({
      id: orgA,
      name: 'AGIMX',
    })
    expect(Reflect.get(runtime, 'shouldWarmWorkbenchSnapshotAtStartup').call(runtime)).toBe(true)
  })

  it('persists detected organization id and name for regular enterprise users during readInstalledEntitlements', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const fetchStub = vi.fn(async () =>
      new Response(
        JSON.stringify({
          items: [
            {
              plugin_id: 'com.motusai.edge',
              visibility: 'organization',
              authorized: true,
              organization: { id: orgA, name: 'AGIMX' },
              managed_config: {
                organization_id: orgA,
                organization_name: 'AGIMX',
                revision: 'rev-1',
                values: {},
              },
            },
          ],
        }),
        { status: 200 },
      ),
    )
    vi.stubGlobal('fetch', fetchStub)
    try {
      const runtime = setup()
      const setActiveOrganizationId = vi.fn(async () => {})
      const setScope = vi.fn(async () => true)
      Object.assign(runtime, {
        user: { id: 'u-regular', displayName: 'Regular User', role: 'user' },
        activeOrganizationId: null,
        authorizedInstalledPluginIds: new Set<string>(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        installedPlugins: [],
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          setActiveOrganizationId,
          legacyOrgPluginMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
          legacyWorkbenchOrgMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
        },
        pluginInstaller: {
          listInstalled: vi.fn(async () => []),
          syncEntitlements: vi.fn(async () => {}),
        },
        workbenchRuntime: { setScope },
        reloadPlugins: vi.fn(async () => {}),
      })

      await Reflect.get(runtime, 'readInstalledEntitlements').call(runtime)
      expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(orgA)
      expect(setActiveOrganizationId).toHaveBeenCalledWith('u-regular', orgA, 'AGIMX')
      expect(setScope).toHaveBeenCalledWith(orgA)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('bridges workbench.badges.changed events and cloud.badges.list/clear generically via workbench_cloud providers', async () => {
    const runtime = setup()
    const emit = vi.fn()
    const invokePluginCapability = vi.fn(async (_caller: string, invocation: { method: string; arguments: Record<string, unknown> }) => {
      if (invocation.method === 'list_badges') {
        return {
          badges: [
            {
              workbench_id: 'wb-edge-1',
              count: 4,
              dot: false,
              tone: 'danger',
              auto_clear_on_focus: true,
              updated_at: '2026-12-14T11:00:00.000Z',
            },
          ],
        }
      }
      if (invocation.method === 'clear_badge') {
        return {
          badge: {
            workbench_id: invocation.arguments.workbenchId,
            count: 0,
            dot: false,
            tone: 'danger',
            auto_clear_on_focus: false,
            updated_at: '2026-12-14T11:01:00.000Z',
          },
        }
      }
      return null
    })

    const providerPlugin = { package_id: 'org.connector.custom-cloud', api_version: 2 }
    const roguePlugin = { package_id: 'org.untrusted.other', api_version: 2 }

    Object.assign(runtime, {
      emit,
      runtimePlugins: [providerPlugin, roguePlugin],
      pluginViewHosts: new Map(),
      connector: { invokePluginCapability },
      workbenchRuntime: { call: vi.fn(async () => null) },
      pluginCapabilityCatalog: {
        capabilities: (plugin: { package_id: string }) =>
          plugin.package_id === providerPlugin.package_id
            ? [{ id: 'workbench_cloud', methods: [{ name: 'list_badges' }, { name: 'clear_badge' }] }]
            : [],
      },
      findEnterpriseConnectorPlugins: vi.fn(() => [providerPlugin]),
      findEnterpriseConnectorPlugin: vi.fn((_cap: string, _cfg?: unknown, opts?: { providerPluginId?: string }) =>
        !opts?.providerPluginId || opts.providerPluginId === providerPlugin.package_id ? providerPlugin : undefined,
      ),
    })

    const invokeBroker = Reflect.get(runtime, 'invokePluginBroker').bind(runtime) as (
      packageId: string,
      service: string,
      args: Record<string, unknown>,
    ) => Promise<unknown>

    // Non-provider plugin cannot inject workbench.badges.changed
    await invokeBroker(roguePlugin.package_id, 'seed.plugin-event', {
      name: 'workbench.badges.changed',
      data: {
        mode: 'delta',
        badges: [
          {
            workbench_id: 'wb-spoof',
            count: 99,
            dot: false,
            tone: 'danger',
            auto_clear_on_focus: false,
            updated_at: '2026-12-14T11:00:00.000Z',
          },
        ],
      },
    })
    expect(emit).not.toHaveBeenCalled()

    // Authorized workbench_cloud provider emits delta event to renderer
    await invokeBroker(providerPlugin.package_id, 'seed.plugin-event', {
      name: 'workbench.badges.changed',
      data: {
        mode: 'delta',
        badges: [
          {
            workbench_id: 'wb-edge-1',
            count: 3,
            dot: false,
            tone: 'warning',
            auto_clear_on_focus: false,
            updated_at: '2026-12-14T11:00:30.000Z',
          },
        ],
      },
    })
    expect(emit).toHaveBeenCalledWith({
      type: 'workbench.badges.changed',
      mode: 'delta',
      providerPluginId: providerPlugin.package_id,
      badges: [
        {
          workbench_id: 'wb-edge-1',
          count: 3,
          dot: false,
          tone: 'warning',
          auto_clear_on_focus: false,
          updated_at: '2026-12-14T11:00:30.000Z',
        },
      ],
    })

    // cloud.badges.list pulls snapshots generically and emits snapshot event
    const listRes = await runtime.workbenchCall<{ entries: Array<{ providerPluginId: string; badges: unknown[] }> }>({
      type: 'cloud.badges.list',
    })
    expect(listRes.entries).toHaveLength(1)
    expect(listRes.entries[0]!.providerPluginId).toBe(providerPlugin.package_id)
    expect(emit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'workbench.badges.changed',
        mode: 'snapshot',
        providerPluginId: providerPlugin.package_id,
      }),
    )

    // cloud.badges.clear forwards clear_badge through workbench_cloud capability
    const clearRes = await runtime.workbenchCall<{ ok: boolean }>({
      type: 'cloud.badges.clear',
      workbenchId: 'wb-edge-1',
      providerPluginId: providerPlugin.package_id,
    })
    expect(clearRes.ok).toBe(true)
    expect(invokePluginCapability).toHaveBeenCalledWith(
      'builtin.workbench',
      expect.objectContaining({
        provider_plugin_id: providerPlugin.package_id,
        capability: 'workbench_cloud',
        method: 'clear_badge',
        arguments: { workbenchId: 'wb-edge-1' },
      }),
      ['builtin.workbench'],
    )
  })

  it('waits for plugin services to finish starting before resolving setActiveOrganization and syncing dataset catalog', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const orgB = '22222222-2222-4222-8222-222222222222'
    const runtime = setup()
    let finishServices!: () => void
    const servicesReady = new Promise<void>((resolve) => {
      finishServices = resolve
    })
    const syncCatalog = vi.fn(async () => {})
    Object.assign(runtime, {
      user: { id: 'u-admin', displayName: 'Admin', role: 'admin' },
      debugCatalogOrganizations: [
        { id: orgA, name: 'AGIMX', slug: 'agimx', grantedPluginCount: 1 },
        { id: orgB, name: 'Sinno VPN', slug: 'sinno-vpn', grantedPluginCount: 1 },
      ],
      activeOrganizationId: orgA,
      store: { setActiveOrganizationId: vi.fn(async () => {}) },
      workbenchRuntime: { setScope: vi.fn(async () => true) },
      pluginReloadWork: Promise.resolve(),
      pluginServicesReady: servicesReady,
      refreshPluginCatalog: vi.fn(async () => {}),
      syncWorkbenchDataCatalogBestEffort: syncCatalog,
    })

    let settled = false
    const pending = runtime.setActiveOrganization(orgB).then(() => {
      settled = true
    })

    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(settled).toBe(false)
    expect(syncCatalog).not.toHaveBeenCalled()

    finishServices()
    await pending
    expect(settled).toBe(true)
    expect(syncCatalog).toHaveBeenCalledOnce()
  })

  it('waits on in-flight token refresh and never drops debug organizations or wipes activeOrganizationId during token rotation', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const orgB = '22222222-2222-4222-8222-222222222222'
    let finishRefresh!: (token: string) => void
    let currentSession = {
      accessToken: 'token-old',
      refreshToken: 'refresh-1',
      accessExpiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      refreshExpiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
      user: { id: 'u-dev', displayName: 'Dev', username: 'dev', role: 'developer' as const },
    }
    const runtime = setup()
    const inFlightRefresh = new Promise<string>((resolve) => {
      finishRefresh = (token) => {
        currentSession = { ...currentSession, accessToken: token }
        resolve(token)
      }
    })
    const seenDebugOrgAuthHeaders: string[] = []
    const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = input.toString()
      if (url.endsWith('/debug-organizations')) {
        const headers = init?.headers as Record<string, string> | undefined
        seenDebugOrgAuthHeaders.push(headers?.Authorization ?? '')
        // Simulate another token rotation happening while /debug-organizations is in flight
        currentSession = { ...currentSession, accessToken: 'token-rotated-mid-flight' }
        return new Response(
          JSON.stringify({
            items: [
              { id: orgA, name: 'AGIMX', slug: 'agimx', granted_plugin_count: 1, is_member: true },
              { id: orgB, name: 'Sinno', slug: 'sinno', granted_plugin_count: 1, is_member: false },
            ],
          }),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchStub)
    try {
      Object.assign(runtime, {
        user: currentSession.user,
        cloudRefreshPromise: inFlightRefresh,
        debugCatalogOrganizations: [],
        activeOrganizationId: orgA,
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        store: {
          cloudSession: () => currentSession,
          activeOrganizationId: () => orgA,
        },
      })

      const readDebugOrgs = Reflect.get(runtime, 'readDebugCatalogOrganizations').bind(runtime) as () => Promise<boolean>
      const pending = readDebugOrgs()
      await new Promise((resolve) => setTimeout(resolve, 10))
      // Must wait for the in-flight refresh rather than issuing /debug-organizations with token-old
      expect(seenDebugOrgAuthHeaders).toEqual([])

      finishRefresh('token-fresh')
      const loaded = await pending
      expect(loaded).toBe(true)
      expect(seenDebugOrgAuthHeaders).toEqual(['Bearer token-fresh'])
      expect(Reflect.get(runtime, 'debugCatalogOrganizations')).toHaveLength(2)
      expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(orgA)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('preserves saved activeOrganizationId when /debug-organizations fails and refuses unscoped staff catalog fetch when no org is known', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const requestedPluginUrls: string[] = []
    const fetchStub = vi.fn(async (input: string | URL) => {
      const url = input.toString()
      if (url.endsWith('/debug-organizations')) {
        return new Response('Service Unavailable', { status: 503 })
      }
      if (url.includes('/plugins?')) {
        requestedPluginUrls.push(url)
        return new Response(JSON.stringify({ items: [], next_cursor: null }), { status: 200 })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchStub)
    try {
      // Case 1: activeOrganizationId was restored from store -> /debug-organizations fails -> MUST keep orgA and send debug_org_id
      const runtimeWithSaved = setup()
      Object.assign(runtimeWithSaved, {
        user: { id: 'u-dev', displayName: 'Dev', role: 'developer' },
        debugCatalogOrganizations: [],
        activeOrganizationId: orgA,
        authorizedInstalledPluginIds: new Set(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        remotePluginCatalogNextCursor: null,
        remotePluginCatalogRevision: '',
        installedPlugins: [],
        distribution: {
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        },
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          activeOrganizationId: () => orgA,
        },
        pluginInstaller: { listInstalled: vi.fn(async () => []), syncEntitlements: vi.fn(async () => {}) },
        updatePluginsAfterStartup: vi.fn(),
      })
      Reflect.deleteProperty(runtimeWithSaved, 'fetchPluginCatalog')

      await runtimeWithSaved.refreshPluginCatalog({ refreshEntitlements: false })
      expect(Reflect.get(runtimeWithSaved, 'activeOrganizationId')).toBe(orgA)
      expect(requestedPluginUrls).toHaveLength(1)
      expect(requestedPluginUrls[0]).toContain(`debug_org_id=${orgA}`)

      // Case 2: activeOrganizationId is null and no saved org -> /debug-organizations fails -> MUST throw instead of fetching all orgs
      requestedPluginUrls.length = 0
      const runtimeWithoutSaved = setup()
      Object.assign(runtimeWithoutSaved, {
        user: { id: 'u-dev', displayName: 'Dev', role: 'developer' },
        debugCatalogOrganizations: [],
        activeOrganizationId: null,
        authorizedInstalledPluginIds: new Set(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        remotePluginCatalogNextCursor: null,
        remotePluginCatalogRevision: '',
        installedPlugins: [],
        distribution: {
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        },
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          activeOrganizationId: () => null,
        },
        pluginInstaller: { listInstalled: vi.fn(async () => []), syncEntitlements: vi.fn(async () => {}) },
        updatePluginsAfterStartup: vi.fn(),
      })
      Reflect.deleteProperty(runtimeWithoutSaved, 'fetchPluginCatalog')

      await expect(runtimeWithoutSaved.refreshPluginCatalog({ refreshEntitlements: false })).rejects.toThrow('可用组织')
      expect(requestedPluginUrls).toEqual([])
      expect(Reflect.get(runtimeWithoutSaved, 'pluginCatalogStatus')).toBe('error')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('prevents a slower earlier catalog or entitlement refresh from overwriting a newer organization scope', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const orgB = '22222222-2222-4222-8222-222222222222'
    const instanceA = `com.motusai.gateway.org-${orgA}`
    const instanceB = `com.motusai.gateway.org-${orgB}`

    let resolveSlowOrgACatalog!: () => void
    let resolveSlowOrgAEntitlements!: () => void

    const makeCatalogPayload = (orgId: string, orgName: string) => ({
      items: [
        {
          plugin_id: 'com.motusai.gateway',
          kind: 'plugin',
          visibility: 'organization',
          organization: { id: orgId, name: orgName },
          organizations: [
            {
              id: orgId,
              name: orgName,
              display_name: `${orgName} Gateway`,
              description: `${orgName} desc`,
              plugin_name: { en_US: `${orgName} Gateway`, zh_Hans: `${orgName} Gateway` },
              plugin_description: { en_US: `${orgName} desc`, zh_Hans: `${orgName} desc` },
            },
          ],
          name: { en_US: `${orgName} Gateway`, zh_Hans: `${orgName} Gateway` },
          description: { en_US: `${orgName} desc`, zh_Hans: `${orgName} desc` },
          labels: ['utilities'],
          publisher_id: 'motusai',
          publisher_type: 'official',
          latest_version: '1.0.0',
          package_sha256: 'a'.repeat(64),
          package_size: 10,
          api_version: '2',
          min_seed_version: '0.3.0',
          runtime_kind: 'native-host',
          permissions: [],
          capabilities: [],
          compatible: true,
          published_at: '2026-12-11T00:00:00.000Z',
          icon_url: null,
          icon_dark_url: null,
          download_url: 'https://cloud.example.com/dl.seedpkg',
          platform: process.platform === 'win32' || process.platform === 'linux' ? process.platform : 'darwin',
          architecture: process.arch === 'x64' ? 'x64' : 'arm64',
        },
      ],
      next_cursor: null,
    })

    const makeEntitlementPayload = (orgId: string, orgName: string) => ({
      items: [
        {
          plugin_id: 'com.motusai.gateway',
          visibility: 'organization',
          authorized: true,
          organization: { id: orgId, name: orgName },
          managed_config: {
            organization_id: orgId,
            organization_name: orgName,
            revision: `rev-${orgName}`,
            values: { origin: `https://${orgName}.example.com` },
          },
          organization_grants: [
            {
              organization: { id: orgId, name: orgName },
              managed_config: {
                organization_id: orgId,
                organization_name: orgName,
                revision: `rev-${orgName}`,
                values: { origin: `https://${orgName}.example.com` },
              },
            },
          ],
        },
      ],
    })

    const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = input.toString()
      if (url.endsWith('/debug-organizations')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: orgA, name: 'AGIMX', slug: 'agimx', granted_plugin_count: 1, is_member: true },
              { id: orgB, name: 'Sinno', slug: 'sinno', granted_plugin_count: 1, is_member: false },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/plugins?')) {
        const debugOrgId = new URL(url).searchParams.get('debug_org_id')
        if (debugOrgId === orgA) {
          await new Promise<void>((resolve) => {
            resolveSlowOrgACatalog = resolve
          })
          return new Response(JSON.stringify(makeCatalogPayload(orgA, 'AGIMX')), { status: 200 })
        }
        return new Response(JSON.stringify(makeCatalogPayload(orgB, 'Sinno')), { status: 200 })
      }
      if (url.endsWith('/entitlements')) {
        const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { debug_org_id?: string }) : {}
        if (body.debug_org_id === orgA) {
          await new Promise<void>((resolve) => {
            resolveSlowOrgAEntitlements = resolve
          })
          return new Response(JSON.stringify(makeEntitlementPayload(orgA, 'AGIMX')), { status: 200 })
        }
        return new Response(JSON.stringify(makeEntitlementPayload(orgB, 'Sinno')), { status: 200 })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchStub)
    try {
      const runtime = setup()
      Object.assign(runtime, {
        user: { id: 'u-admin', displayName: 'Admin', role: 'admin' },
        debugCatalogOrganizations: [
          { id: orgA, name: 'AGIMX', slug: 'agimx', grantedPluginCount: 1, isMember: true },
          { id: orgB, name: 'Sinno', slug: 'sinno', grantedPluginCount: 1, isMember: false },
        ],
        debugCatalogOrganizationsLoaded: true,
        activeOrganizationId: orgA,
        authorizedInstalledPluginIds: new Set(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        remotePluginCatalogNextCursor: null,
        remotePluginCatalogRevision: '',
        installedPlugins: [],
        workbenchRuntime: { setScope: vi.fn(async () => true), call: vi.fn(async () => ({ manifest: { apps: [] } })) },
        distribution: {
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        },
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          activeOrganizationId: () => orgA,
          setActiveOrganizationId: vi.fn(async () => {}),
          legacyOrgPluginMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
          legacyWorkbenchOrgMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
        },
        pluginInstaller: {
          listInstalled: vi.fn(async () => [
            { id: instanceA, version: '1.0.0', visibility: 'organization' },
            { id: instanceB, version: '1.0.0', visibility: 'organization' },
          ]),
          syncEntitlements: vi.fn(async () => {}),
        },
        updatePluginsAfterStartup: vi.fn(),
        reloadPlugins: vi.fn(async () => {}),
      })
      Reflect.deleteProperty(runtime, 'fetchPluginCatalog')
      Reflect.deleteProperty(runtime, 'refreshInstalledEntitlements')

      // Start slow orgA catalog refresh and slow orgA entitlement refresh
      const slowCatalog = runtime.refreshPluginCatalog({ refreshEntitlements: false })
      const slowEntitlements = (
        Reflect.get(runtime, 'refreshInstalledEntitlements').bind(runtime) as () => Promise<void>
      )()
      await vi.waitFor(() => {
        expect(resolveSlowOrgACatalog).toBeTypeOf('function')
        expect(resolveSlowOrgAEntitlements).toBeTypeOf('function')
      })

      // Switch to orgB — completes quickly
      await runtime.setActiveOrganization(orgB)
      expect((Reflect.get(runtime, 'remotePluginCatalog') as SeedCatalogPlugin[]).map((p) => p.id)).toEqual([instanceB])
      expect(Array.from(Reflect.get(runtime, 'authorizedInstalledPluginIds') as Set<string>)).toEqual([instanceB])

      // Now slow orgA catalog & entitlement responses arrive late — MUST NOT overwrite orgB
      resolveSlowOrgACatalog()
      resolveSlowOrgAEntitlements()
      await Promise.all([slowCatalog, slowEntitlements])

      expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(orgB)
      expect((Reflect.get(runtime, 'remotePluginCatalog') as SeedCatalogPlugin[]).map((p) => p.id)).toEqual([instanceB])
      expect(Array.from(Reflect.get(runtime, 'authorizedInstalledPluginIds') as Set<string>)).toEqual([instanceB])
      expect(Reflect.get(runtime, 'pluginCatalogStatus')).toBe('ready')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('locks staff into a single organization before startup entitlements and skips duplicate reconcile while startup is in flight', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const orgB = '22222222-2222-4222-8222-222222222222'
    const instanceA = `com.motusai.gateway.org-${orgA}`
    const entitlementBodies: Array<Record<string, unknown>> = []
    const pluginUrls: string[] = []
    const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = input.toString()
      if (url.endsWith('/debug-organizations')) {
        return new Response(
          JSON.stringify({
            items: [
              { id: orgA, name: 'AGIMX', slug: 'agimx', granted_plugin_count: 1, is_member: true },
              { id: orgB, name: 'Sinno', slug: 'sinno', granted_plugin_count: 1, is_member: false },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.endsWith('/entitlements')) {
        const parsed = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
        entitlementBodies.push(parsed)
        return new Response(
          JSON.stringify({
            items: [
              {
                plugin_id: 'com.motusai.gateway',
                visibility: 'organization',
                authorized: true,
                organization: { id: orgA, name: 'AGIMX' },
                managed_config: {
                  organization_id: orgA,
                  organization_name: 'AGIMX',
                  revision: 'rev-a',
                  values: {},
                },
                organization_grants: [
                  {
                    organization: { id: orgA, name: 'AGIMX' },
                    managed_config: {
                      organization_id: orgA,
                      organization_name: 'AGIMX',
                      revision: 'rev-a',
                      values: {},
                    },
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/plugins?')) {
        pluginUrls.push(url)
        return new Response(JSON.stringify({ items: [], next_cursor: null }), { status: 200 })
      }
      throw new Error(`Unexpected URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchStub)
    try {
      const storedSession = {
        accessToken: 'token-old',
        refreshToken: 'refresh-1',
        accessExpiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
        refreshExpiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
        user: { id: 'u-staff', displayName: 'Staff', username: 'staff', role: 'developer' as const },
      }
      const runtime = setup()
      let resolveStartupGate!: () => void
      const startupGate = new Promise<void>((resolve) => {
        resolveStartupGate = resolve
      })
      const currentDistribution = vi.fn(async () => ({
        ver: 3,
        dist_id: 'seed-desktop',
        market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
      }))
      Object.assign(runtime, {
        user: storedSession.user,
        debugCatalogOrganizations: [],
        activeOrganizationId: null,
        authorizedInstalledPluginIds: new Set(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        remotePluginCatalogNextCursor: null,
        remotePluginCatalogRevision: '',
        installedPlugins: [],
        distribution: {
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        },
        currentDistribution,
        cloudAccessToken: vi.fn(async () => {
          await startupGate
          return 'token-fresh'
        }),
        featureFlags: { refresh: vi.fn(async () => {}) },
        announcements: { refresh: vi.fn(async () => {}) },
        updater: { check: vi.fn(async () => false) },
        obsidianPlugin: { invalidateRelease: vi.fn() },
        agentRuntime: { call: vi.fn(async () => ({})) },
        readProfile: vi.fn(async () => storedSession.user),
        waitForPluginServices: vi.fn(async () => {}),
        workbenchRuntime: { setScope: vi.fn(async () => true) },
        store: {
          cloudSession: () => storedSession,
          activeOrganizationId: () => null,
          setActiveOrganizationId: vi.fn(async () => {}),
          legacyOrgPluginMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
          legacyWorkbenchOrgMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
        },
        pluginInstaller: {
          listInstalled: vi.fn(async () => [{ id: instanceA, version: '1.0.0', visibility: 'organization' }]),
          syncEntitlements: vi.fn(async () => {}),
        },
        updatePluginsAfterStartup: vi.fn(),
        reloadPlugins: vi.fn(async () => {}),
      })
      Reflect.deleteProperty(runtime, 'fetchPluginCatalog')
      Reflect.deleteProperty(runtime, 'refreshInstalledEntitlements')

      const refreshStartup = Reflect.get(runtime, 'refreshStartupCloudState').bind(runtime) as (
        session: typeof storedSession,
      ) => Promise<void>
      const reconcile = Reflect.get(runtime, 'reconcileDistributionState').bind(runtime) as () => Promise<void>

      const startupPromise = refreshStartup(storedSession)
      Reflect.set(runtime, 'startupCloudStateInFlight', startupPromise)
      // Simulate distribution WebSocket opening right during startup
      const reconcilePromise = reconcile()

      resolveStartupGate()
      await Promise.all([startupPromise, reconcilePromise])

      // Every non-probe /entitlements call and every /plugins call MUST be scoped to orgA
      const scopedEntitlementCalls = entitlementBodies.filter((body) => body.debug_org_id === orgA)
      expect(scopedEntitlementCalls).toHaveLength(1)
      expect(pluginUrls).toHaveLength(1)
      expect(pluginUrls[0]).toContain(`debug_org_id=${orgA}`)
      expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(orgA)
      expect(Array.from(Reflect.get(runtime, 'authorizedInstalledPluginIds') as Set<string>)).toEqual([instanceA])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('refreshes entitlements automatically when refreshPluginCatalog({ refreshEntitlements: false }) switches away from a removed saved org', async () => {
    const staleOrgId = '99999999-9999-4999-8999-999999999999'
    const orgA = '11111111-1111-4111-8111-111111111111'
    const instanceA = `com.motusai.gateway.org-${orgA}`
    const entitlementDebugOrgIds: Array<string | undefined> = []
    const fetchStub = vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = input.toString()
      if (url.endsWith('/debug-organizations')) {
        return new Response(
          JSON.stringify({
            items: [{ id: orgA, name: 'AGIMX', slug: 'agimx', granted_plugin_count: 1, is_member: true }],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/plugins?')) {
        return new Response(JSON.stringify({ items: [], next_cursor: null }), { status: 200 })
      }
      if (url.endsWith('/entitlements')) {
        const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as { debug_org_id?: string }) : {}
        entitlementDebugOrgIds.push(body.debug_org_id)
        return new Response(
          JSON.stringify({
            items: [
              {
                plugin_id: 'com.motusai.gateway',
                visibility: 'organization',
                authorized: true,
                organization: { id: orgA, name: 'AGIMX' },
                managed_config: {
                  organization_id: orgA,
                  organization_name: 'AGIMX',
                  revision: 'rev-a',
                  values: {},
                },
                organization_grants: [
                  {
                    organization: { id: orgA, name: 'AGIMX' },
                    managed_config: {
                      organization_id: orgA,
                      organization_name: 'AGIMX',
                      revision: 'rev-a',
                      values: {},
                    },
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        )
      }
      throw new Error(`Unexpected URL: ${url}`)
    })
    vi.stubGlobal('fetch', fetchStub)
    try {
      const runtime = setup()
      Object.assign(runtime, {
        user: { id: 'u-staff', displayName: 'Staff', role: 'admin' },
        debugCatalogOrganizations: [],
        activeOrganizationId: staleOrgId,
        entitlementsLoadedScopeKey: `u-staff:staff:${staleOrgId}`,
        authorizedInstalledPluginIds: new Set(),
        pluginManagedEntitlements: new Map(),
        appliedManagedSignatures: new Map(),
        entitlementsConfirmed: false,
        remotePluginCatalogNextCursor: null,
        remotePluginCatalogRevision: '',
        installedPlugins: [],
        workbenchRuntime: { setScope: vi.fn(async () => true) },
        distribution: {
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        },
        currentDistribution: vi.fn(async () => ({
          ver: 3,
          dist_id: 'seed-desktop',
          market_url: 'https://cloud.example.com/api/v2/catalog/seed-desktop/plugins',
        })),
        cloudAccessToken: vi.fn(async () => 'token-1'),
        store: {
          cloudSession: () => ({ accessToken: 'token-1' }),
          activeOrganizationId: () => staleOrgId,
          setActiveOrganizationId: vi.fn(async () => {}),
          legacyOrgPluginMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
          legacyWorkbenchOrgMigratedAt: vi.fn(async () => '2026-12-10T00:00:00.000Z'),
        },
        pluginInstaller: {
          listInstalled: vi.fn(async () => [{ id: instanceA, version: '1.0.0', visibility: 'organization' }]),
          syncEntitlements: vi.fn(async () => {}),
        },
        updatePluginsAfterStartup: vi.fn(),
        reloadPlugins: vi.fn(async () => {}),
      })
      Reflect.deleteProperty(runtime, 'fetchPluginCatalog')
      Reflect.deleteProperty(runtime, 'refreshInstalledEntitlements')

      await runtime.refreshPluginCatalog({ refreshEntitlements: false })
      expect(Reflect.get(runtime, 'activeOrganizationId')).toBe(orgA)
      expect(entitlementDebugOrgIds).toContain(orgA)
      expect(Array.from(Reflect.get(runtime, 'authorizedInstalledPluginIds') as Set<string>)).toEqual([instanceA])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reconciles profile/catalog/entitlements on /api/v1/ws plugin.catalog.changed and reconnect, and validates session on account.session.revoked', async () => {
    const runtime = setup()
    let listener: ((type: string | null, payload?: Record<string, unknown>) => void) | undefined
    const readProfile = vi.fn(async () => ({ id: 'u-1', displayName: 'User', username: 'user', role: 'user' as const }))
    const refreshPluginCatalog = vi.fn(async () => [])
    const cloudAccessToken = vi.fn(async () => 'fresh-token')
    const currentDistribution = vi.fn(async () => ({ ver: 3, dist_id: 'seed-desktop' }))
    const updaterCheck = vi.fn(async () => false)
    const agentCall = vi.fn(async () => ({}))
    const refreshWorkmateNotifications = vi.fn(async () => {})
    Object.assign(runtime, {
      user: { id: 'u-1', displayName: 'User', username: 'user', role: 'user' },
      pluginCatalogRefreshQueue: Promise.resolve(),
      startupCloudStateInFlight: Promise.resolve(),
      store: { cloudSession: () => ({ accessToken: 'active-token' }) },
      cloudResources: {
        watchAccountEvents: (cb: (type: string | null, payload?: Record<string, unknown>) => void) => {
          listener = cb
        },
      },
      readProfile,
      refreshPluginCatalog,
      cloudAccessToken,
      currentDistribution,
      updater: { check: updaterCheck },
      agentRuntime: { call: agentCall },
      refreshWorkmateNotifications,
    })

    ;(Reflect.get(runtime, 'watchCloudAccountEvents').bind(runtime) as () => void)()
    expect(listener).toBeTypeOf('function')

    // Initial /api/v1/ws open during cold startup must NOT trigger duplicate catalog refresh
    listener!(null)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(refreshPluginCatalog).not.toHaveBeenCalled()

    // Targeted plugin.catalog.changed refreshes profile + catalog/entitlements
    Reflect.set(runtime, 'startupCloudStateInFlight', null)
    listener!('plugin.catalog.changed')
    await vi.waitFor(() => {
      expect(readProfile).toHaveBeenCalledTimes(1)
      expect(refreshPluginCatalog).toHaveBeenCalledTimes(1)
    })

    // Subsequent reconnect (type === null) after startup finishes reconciles catalog/entitlements
    listener!(null)
    await vi.waitFor(() => {
      expect(refreshPluginCatalog).toHaveBeenCalledTimes(2)
    })

    // account.session.revoked immediately re-validates the active access token so revoked sessions sign out
    listener!('account.session.revoked', { type: 'account.session.revoked', reason: 'account_disabled' })
    await vi.waitFor(() => {
      expect(cloudAccessToken).toHaveBeenCalledWith('active-token')
    })
    expect(Reflect.get(runtime, 'pendingRevokedReason')).toBe('account_disabled')
  })

  it('surfaces a clear account-disabled message on LoginPage when token refresh is rejected for a disabled account', async () => {
    const runtime = setup()
    const clearCloudSession = vi.fn(async () => undefined)
    const publishSnapshot = vi.fn(async () => undefined)
    const resetCloudResources = vi.fn()
    const clearPluginEntitlements = vi.fn(async () => undefined)
    const fetchMock = vi.fn(async () =>
      Response.json(
        { code: 'account_disabled', message: '该账号已被平台禁用。' },
        { status: 403 },
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const session = {
      accessToken: 'expired-access',
      refreshToken: 'revoked-refresh-token-123456789012345678901234567890',
      accessExpiresAt: new Date(Date.now() - 10_000).toISOString(),
      refreshExpiresAt: new Date(Date.now() + 60_000).toISOString(),
      user: { id: 'u-1', displayName: 'dzj', username: 'dzj', role: 'user' as const },
    }
    Object.assign(runtime, {
      user: session.user,
      store: {
        cloudSession: () => session,
        clearCloudSession,
        languagePreference: () => 'zh-CN',
      },
      currentDistribution: vi.fn(async () => ({
        ver: 3,
        dist_id: 'motusai',
        auth: {
          issuer: 'https://cloud.example.com',
          client_id: 'seed-desktop',
          redirect_uri: 'com.motusai.seed:/oauth/callback',
          authorization_endpoint: 'https://cloud.example.com/api/v1/oauth2/authorize',
          token_endpoint: 'https://cloud.example.com/api/v1/oauth2/token',
          userinfo_endpoint: 'https://cloud.example.com/api/v1/oauth2/userinfo',
          revocation_endpoint: 'https://cloud.example.com/api/v1/oauth2/revoke',
        },
        market_url: null,
        update_url: null,
        events_url: 'https://cloud.example.com/api/v1/distributions/motusai/events',
        exp: Math.floor(Date.now() / 1000) + 300,
      })),
      cloudResources: { reset: resetCloudResources },
      announcements: { clear: vi.fn() },
      featureFlags: { clear: vi.fn(async () => undefined) },
      errorTelemetry: { clear: vi.fn() },
      clearPluginEntitlements,
      publishSnapshot,
      pendingRevokedReason: 'account_disabled',
    })

    try {
      await expect(
        (Reflect.get(runtime, 'refreshCloudAccessToken').bind(runtime) as (s: typeof session) => Promise<string>)(session),
      ).rejects.toThrow('该账号已被平台禁用。')

      expect(clearCloudSession).toHaveBeenCalledTimes(1)
      expect(resetCloudResources).toHaveBeenCalledTimes(1)
      expect(Reflect.get(runtime, 'user')).toBeUndefined()
      expect(Reflect.get(runtime, 'authStatus')).toEqual({
        status: 'error',
        error: '该账号已被平台禁用。',
      })
      expect(Reflect.get(runtime, 'pendingRevokedReason')).toBeNull()
      expect(publishSnapshot).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('refreshes experience tips after plugin services settle on org switch and when an org tips provider publishes capabilities', async () => {
    const orgA = '11111111-1111-4111-8111-111111111111'
    const orgB = '22222222-2222-4222-8222-222222222222'
    const order: string[] = []
    const resetTips = vi.fn(() => order.push('reset'))
    const emit = vi.fn((event: { type: string }) => order.push(`emit:${event.type}`))
    const agentCall = vi.fn(async (op: { type: string }) => {
      order.push(`agent:${op.type}`)
      return { models: [] }
    })
    const runtime = setup()
    Object.assign(runtime, {
      user: { id: 'u-1', displayName: 'Dev', username: 'dev', role: 'developer' },
      activeOrganizationId: orgA,
      debugCatalogOrganizations: [
        { id: orgA, name: 'AGIMX', isMember: true },
        { id: orgB, name: '爱索尔 VPN', isMember: false },
      ],
      experienceTipsRouter: { reset: resetTips },
      store: { setActiveOrganizationId: vi.fn(async () => {}) },
      agentRuntime: { call: agentCall },
      emit,
      meetingManager: { refreshVoiceprintDirectory: vi.fn(async () => {}) },
      syncWorkbenchScope: vi.fn(async () => {}),
      refreshPluginCatalog: vi.fn(async () => []),
      waitForPluginServices: vi.fn(async () => {
        order.push('waitForPluginServices')
      }),
      syncWorkbenchDataCatalogBestEffort: vi.fn(async () => {}),
      syncWorkbenchBadgesBestEffort: vi.fn(async () => ({ entries: [] })),
      refreshEnterpriseBranding: vi.fn(async () => {}),
    })

    await runtime.setActiveOrganization(orgB)
    const waitIdx = order.indexOf('waitForPluginServices')
    const articlesIdx = order.indexOf('emit:experience.articles.changed')
    const modelsIdx = order.indexOf('agent:models.list')
    const modelsEventIdx = order.indexOf('emit:org.models.changed')
    expect(waitIdx).toBeGreaterThanOrEqual(0)
    expect(articlesIdx).toBeGreaterThan(waitIdx)
    expect(modelsIdx).toBeGreaterThan(waitIdx)
    expect(modelsEventIdx).toBeGreaterThan(modelsIdx)

    // Publishing org_experience_tips + workbench_cloud.list_org_models notifies renderer & refreshes models
    emit.mockClear()
    resetTips.mockClear()
    agentCall.mockClear()
    const edgePlugin = {
      package_id: 'com.motusai.seed.edge.org-2',
      version: '0.1.13',
      api_version: 2 as const,
      has_service: true,
      permissions: [],
      capabilities: [],
      consumes: [],
      resources: [],
      sidecars: [],
      runtime_kind: 'native-host' as const,
      publisher_type: 'official' as const,
      root_path: '/edge',
      entry_path: '/edge/main.js',
      sdk_manifest: { id: 'com.motusai.seed.edge.org-2', name: 'Edge', description: 'Edge', author: 'MotusAI', version: '0.1.13', minAppVersion: '0.3.49' },
    }
    Object.assign(runtime, {
      pluginCapabilityCatalog: {
        capabilities: () => [
          {
            id: 'org_experience_tips',
            version: 1,
            methods: [{ name: 'request', risk: 'write', annotations: { 'experience_tips.org_provider': true } }],
          },
          {
            id: 'workbench_cloud',
            version: 1,
            methods: [{ name: 'list_org_models', risk: 'read' }],
          },
        ],
      },
    })
    Reflect.get(runtime, 'notifyDynamicCapabilitiesChangedIfApplicable').call(runtime, edgePlugin)
    expect(resetTips).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenCalledWith({ type: 'experience.articles.changed' })
    expect(emit).toHaveBeenCalledWith({ type: 'experience.comments.changed' })
    expect(agentCall).toHaveBeenCalledWith({ type: 'models.list' })
    expect(emit).toHaveBeenCalledWith({ type: 'org.models.changed' })
  })
})

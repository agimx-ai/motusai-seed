import { describe, expect, it } from 'vitest'
import type { AuditEntry, SeedCatalogPlugin, SeedInstalledPlugin } from '../../../shared/contracts'
import {
  activityCategory,
  activityHeadline,
  activityHierarchy,
  activityRisk,
  buildActivityPluginLookup,
  collapseConsecutiveActivityEntries,
  filterActivityEntries,
  formatActivityDuration,
  groupActivityEntriesByDay,
  pluginActivityPresentation,
  resolveActivityDisplay,
  resolveActivityIcon,
  visibleActivityChildren,
} from './activity-model'

function entry(overrides: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: 'entry-1',
    timestamp: '2026-08-30T08:00:00.000Z',
    source: 'agent',
    operation: 'files.read_file',
    outcome: 'allowed',
    summary: '读取项目文件',
    ...overrides,
  }
}

describe('activity model', () => {
  it('uses localized plugin names and action labels without showing technical IDs in the list', () => {
    const management = entry({
      operation: 'plugin.com.example.tool.management.connect',
      summary: '已执行 com.example.tool 的管理动作 connect。',
      metadata: {
        plugin_id: 'com.example.tool',
        plugin_name_en_us: 'Example Tool',
        plugin_name_zh_hans: '示例工具',
        action_label_en_us: 'Connect',
        action_label_zh_hans: '连接',
      },
    })
    expect(pluginActivityPresentation(management, 'zh-CN')).toEqual({
      key: 'activity.pluginEvent.management.allowed',
      values: { pluginName: '示例工具', actionLabel: '连接', clientName: '客户端' },
    })
    expect(pluginActivityPresentation(management, 'en-US')?.values.pluginName).toBe('Example Tool')
    expect(pluginActivityPresentation(entry({ operation: 'plugin.uninstall', summary: '已卸载 com.example.tool@0.1.1。' }), 'zh-CN')?.values.pluginName).toBe('插件')
    expect(pluginActivityPresentation(entry(), 'zh-CN')).toBeNull()
  })
  it('classifies activity categories and risks', () => {
    expect(activityCategory(entry())).toBe('capabilities')
    expect(activityCategory(entry({ operation: 'recording.start' }))).toBe('capabilities')
    expect(activityCategory(entry({ operation: 'audio.transcription', capability: 'models' }))).toBe('capabilities')
    expect(activityCategory(entry({ operation: 'com.motusai.seed.files.list_directory', capability: 'com.motusai.seed.files' }))).toBe('capabilities')
    expect(activityCategory(entry({ operation: 'com.motusai.seed.audio.capture', capability: 'com.motusai.seed.audio' }))).toBe('capabilities')
    expect(activityCategory(entry({ operation: 'grant.create' }))).toBe('permissions')
    expect(activityCategory(entry({ operation: 'plugin.install' }))).toBe('plugins')
    expect(activityCategory(entry({ source: 'system', operation: 'logs.upload' }))).toBe('system')
    expect(activityRisk(entry({ operation: 'files.trash_path' }))).toBe('write')
    expect(activityRisk(entry({ operation: 'account.logout' }))).toBe('control')
    expect(activityRisk(entry({ operation: 'device.revoke' }))).toBe('control')
    expect(activityRisk(entry({ operation: 'logs.upload' }))).toBe('write')
  })

  it('combines status, risk, category and search filters', () => {
    const entries = [
      entry(),
      entry({ id: 'entry-2', operation: 'files.write_file', relativePath: 'docs/report.md', summary: '写入报告' }),
      entry({ id: 'entry-3', operation: 'recording.start', outcome: 'failed', summary: '录音启动失败' }),
      entry({ id: 'entry-4', operation: 'files.write_file', outcome: 'failed', summary: '写入失败' }),
      entry({ id: 'entry-5', operation: 'agent.run', outcome: 'interrupted', summary: '进程退出' }),
    ]
    expect(filterActivityEntries(entries, {
      category: 'all',
      status: 'attention',
      risk: 'all',
      query: '',
    }).map((item) => item.id)).toEqual(['entry-3', 'entry-4', 'entry-5'])
    expect(filterActivityEntries(entries, {
      category: 'all',
      status: 'all',
      risk: 'write',
      query: '',
    }).map((item) => item.id)).toEqual(['entry-2', 'entry-4'])
    expect(filterActivityEntries(entries, {
      category: 'all',
      status: 'attention',
      risk: 'write',
      query: '',
    }).map((item) => item.id)).toEqual(['entry-4'])
    expect(filterActivityEntries(entries, {
      category: 'capabilities',
      status: 'all',
      risk: 'all',
      query: 'report',
    }).map((item) => item.id)).toEqual(['entry-2'])
  })

  it('groups records by local calendar day', () => {
    const groups = groupActivityEntriesByDay([
      entry(),
      entry({ id: 'entry-2', timestamp: '2026-08-30T12:00:00.000Z' }),
      entry({ id: 'entry-3', timestamp: '2026-08-29T12:00:00.000Z' }),
    ])
    expect(groups.map((group) => group.entries.length)).toEqual([2, 1])
  })

  it('keeps the call tree while collapsing technical broker nodes by default', () => {
    const records = [
      entry({ id: 'root', traceId: 'trace', spanId: 'root', recordKind: 'span' }),
      entry({ id: 'broker', traceId: 'trace', spanId: 'broker', parentSpanId: 'root',
        recordKind: 'span', visibility: 'technical' }),
      entry({ id: 'provider', traceId: 'trace', spanId: 'provider', parentSpanId: 'broker',
        recordKind: 'span', visibility: 'activity' }),
      entry({ id: 'error', traceId: 'trace', parentSpanId: 'broker',
        recordKind: 'event', visibility: 'technical' }),
    ]
    const hierarchy = activityHierarchy(records)
    expect(hierarchy.roots.map((item) => item.id)).toEqual(['root'])
    expect(visibleActivityChildren('root', hierarchy.childrenByParent).map((item) => item.id)).toEqual(['provider'])
  })

  it('shows one request card with nested plugin calls across technical process boundaries', () => {
    const records = [
      entry({ id: 'request', operation: 'iq.generate', traceId: 'trace', spanId: 'request', recordKind: 'span' }),
      entry({ id: 'iq-execute', operation: 'iq.generate', traceId: 'trace', spanId: 'iq-execute',
        parentSpanId: 'request', recordKind: 'span', visibility: 'technical' }),
      entry({ id: 'agent-broker', operation: 'seed.capabilities.invoke', traceId: 'trace', spanId: 'agent-broker',
        parentSpanId: 'iq-execute', recordKind: 'span', visibility: 'technical' }),
      entry({ id: 'agent', operation: 'agent_sessions.messages.submit', traceId: 'trace', spanId: 'agent',
        parentSpanId: 'agent-broker', recordKind: 'span', visibility: 'activity' }),
      entry({ id: 'agent-execute', operation: 'agent_sessions.messages.submit', traceId: 'trace',
        spanId: 'agent-execute', parentSpanId: 'agent', recordKind: 'span', visibility: 'technical' }),
      entry({ id: 'files-broker', operation: 'seed.capabilities.invoke', traceId: 'trace', spanId: 'files-broker',
        parentSpanId: 'agent-execute', recordKind: 'span', visibility: 'technical' }),
      entry({ id: 'files', operation: 'files.list_directory', traceId: 'trace', spanId: 'files',
        parentSpanId: 'files-broker', recordKind: 'span', visibility: 'activity' }),
    ]
    const hierarchy = activityHierarchy(records)
    expect(hierarchy.roots.map((item) => item.id)).toEqual(['request'])
    expect(visibleActivityChildren('request', hierarchy.childrenByParent).map((item) => item.id)).toEqual(['agent'])
    expect(visibleActivityChildren('agent', hierarchy.childrenByParent).map((item) => item.id)).toEqual(['files'])
  })

  it('uses a plugin activity summary instead of a raw local HTTP path for the card headline', () => {
    const request = entry({
      id: 'request',
      operation: 'POST /workspaces/workspace-id/conversations/conversation-id/messages',
      pluginId: 'com.example.agent',
      recordKind: 'span',
    })
    const children = [
      entry({
        id: 'started',
        operation: 'plugin.com.example.agent.conversation.started',
        pluginId: 'com.example.agent',
        recordKind: 'event',
        summary: 'Agent conversation started.',
      }),
      entry({
        id: 'completed',
        operation: 'plugin.com.example.agent.conversation.completed',
        pluginId: 'com.example.agent',
        recordKind: 'event',
        summary: 'Agent conversation completed.',
      }),
    ]

    expect(activityHeadline(request, children)).toBe('Agent conversation completed.')
    expect(activityHeadline(entry({ operation: 'files.read_file', recordKind: 'span' }), children)).toBeUndefined()
  })

  it('resolves human-readable capability names from diagnosticDetails or installed plugin manifests and collapses repeated allowed calls', () => {
    const plugin: SeedInstalledPlugin = {
      id: 'com.example.data',
      visibility: 'public',
      name: { en_US: 'Enterprise Edge', zh_Hans: '企业数据边缘' },
      description: { en_US: 'Data access', zh_Hans: '数据访问' },
      labels: ['business'],
      version: '1.0.0',
      publisher: 'MotusAI',
      manifestDigest: 'sha256:abc',
      capabilities: [
        {
          id: 'enterprise_data',
          version: 1,
          methods: [
            {
              name: 'query_dataset',
              risk: 'read',
              display_name: { en_US: 'Query enterprise dataset', zh_Hans: '查询企业数据集' },
              description: { en_US: 'Query an authorized dataset', zh_Hans: '只读查询企业数据集' },
            },
          ],
        },
      ],
      permissions: [],
      source: 'installed',
      publisherType: 'official',
      status: 'ready',
      enabled: true,
    }
    const lookup = buildActivityPluginLookup([plugin])

    // Historical span missing method_display_name_* falls back generically to installed plugin manifest
    const legacySpan = entry({
      id: 'legacy-1',
      recordKind: 'span',
      pluginId: 'com.example.data',
      operation: 'enterprise_data.query_dataset',
      summary: 'Capability invocation completed.',
      diagnosticDetails: {
        plugin_name_zh_hans: '企业数据边缘',
        plugin_name_en_us: 'Enterprise Edge',
      },
    })
    expect(resolveActivityDisplay(legacySpan, 'zh-CN', { lookup })).toEqual({
      title: '查询企业数据集',
      pluginName: '企业数据边缘',
      callerName: '',
      description: '只读查询企业数据集',
    })
    expect(resolveActivityDisplay(legacySpan, 'en-US', { lookup })).toEqual({
      title: 'Query enterprise dataset',
      pluginName: 'Enterprise Edge',
      callerName: '',
      description: 'Query an authorized dataset',
    })

    // Repeated allowed leaf calls collapse, whereas failed calls stay separate
    const calls = [
      entry({ id: 'c1', timestamp: '2026-12-03T10:33:05Z', pluginId: 'com.example.data', operation: 'enterprise_data.query_dataset', outcome: 'allowed' }),
      entry({ id: 'c2', timestamp: '2026-12-03T10:33:02Z', pluginId: 'com.example.data', operation: 'enterprise_data.query_dataset', outcome: 'allowed' }),
      entry({ id: 'c3', timestamp: '2026-12-03T10:32:00Z', pluginId: 'com.example.data', operation: 'enterprise_data.query_dataset', outcome: 'failed' }),
      entry({ id: 'c4', timestamp: '2026-12-03T10:31:00Z', pluginId: 'com.example.data', operation: 'enterprise_data.query_dataset', outcome: 'allowed' }),
    ]
    const collapsed = collapseConsecutiveActivityEntries(calls, new Map(), (item) =>
      resolveActivityDisplay(item, 'zh-CN', { lookup }).title,
    )
    expect(collapsed).toHaveLength(3)
    expect(collapsed[0]).toMatchObject({ kind: 'collapsed', primary: { id: 'c1' } })
    if (collapsed[0]?.kind === 'collapsed') {
      expect(collapsed[0].entries.map((i) => i.id)).toEqual(['c1', 'c2'])
    }
    expect(collapsed[1]).toMatchObject({ kind: 'single', entry: { id: 'c3' } })
    expect(collapsed[2]).toMatchObject({ kind: 'single', entry: { id: 'c4' } })

    expect(formatActivityDuration(85)).toBe('85ms')
    expect(formatActivityDuration(2400)).toBe('2.4s')
    expect(formatActivityDuration(75_000)).toBe('1m 15s')
    expect(formatActivityDuration(undefined)).toBeUndefined()
  })

  it('resolves built-in capability names, strips machine summaries, and hides raw IDs outside developer mode', () => {
    const legacyBuiltinTerminal = entry({
      id: 'term-1',
      recordKind: 'span',
      pluginId: 'builtin.terminal',
      operation: 'terminal.run_bash_command',
      summary: 'builtin.terminal · terminal.run_bash_command',
      diagnosticDetails: {
        method_description_zh_hans: '执行 Bash 命令，可设置超时时间。',
        method_description_en_us: 'Execute a Bash command with an optional timeout.',
      },
    })

    const lookupWithTools = buildActivityPluginLookup([], {
      run_bash_command: { zh_Hans: '执行 Bash 命令', en_US: 'Run Bash command' },
    })
    expect(resolveActivityDisplay(legacyBuiltinTerminal, 'zh-CN', { lookup: lookupWithTools })).toEqual({
      title: '执行 Bash 命令',
      pluginName: '终端',
      callerName: '',
      description: '执行 Bash 命令，可设置超时时间。',
    })

    // Even without agentToolDisplayNames, falls back cleanly to description instead of mechanical ID summary
    const lookupDefault = buildActivityPluginLookup([])
    expect(resolveActivityDisplay(legacyBuiltinTerminal, 'zh-CN', { lookup: lookupDefault })).toEqual({
      title: '执行 Bash 命令，可设置超时时间',
      pluginName: '终端',
      callerName: '',
    })

    // Unrecognized reverse-domain pluginId is hidden for regular users, shown only in developerMode
    const unknownPluginSpan = entry({
      id: 'unknown-1',
      recordKind: 'span',
      pluginId: 'com.unknown.internal',
      operation: 'internal.sync_index',
      summary: 'com.unknown.internal · internal.sync_index',
    })
    expect(resolveActivityDisplay(unknownPluginSpan, 'zh-CN', { lookup: lookupDefault })).toEqual({
      title: 'sync index',
      pluginName: '',
      callerName: '',
    })
    expect(resolveActivityDisplay(unknownPluginSpan, 'zh-CN', { lookup: lookupDefault, developerMode: true })).toEqual({
      title: 'sync index',
      pluginName: 'com.unknown.internal',
      callerName: '',
    })
  })

  it('resolves real plugin icons, built-in tool icons, agent tool annotations, and category fallbacks', () => {
    const installedPlugin: SeedInstalledPlugin = {
      id: 'com.example.installed',
      visibility: 'public',
      name: { en_US: 'Installed Plugin', zh_Hans: '已安装插件' },
      description: { en_US: 'Installed desc', zh_Hans: '已安装描述' },
      labels: ['business'],
      version: '1.0.0',
      publisher: 'MotusAI',
      manifestDigest: 'sha256:inst',
      iconDataUrl: 'data:image/png;base64,LIGHT',
      iconDarkDataUrl: 'data:image/png;base64,DARK',
      capabilities: [
        {
          id: 'workspace_notes',
          version: 1,
          methods: [
            {
              name: 'search_notes',
              risk: 'read',
              annotations: { 'agent.tool_icon': 'database' },
            },
          ],
        },
      ],
      permissions: [],
      source: 'installed',
      publisherType: 'official',
      status: 'ready',
      enabled: true,
    }
    const noIconPlugin: SeedInstalledPlugin = {
      ...installedPlugin,
      id: 'com.example.toolonly',
      iconDataUrl: undefined,
      iconDarkDataUrl: undefined,
      capabilities: [
        {
          id: 'analytics',
          version: 1,
          methods: [
            {
              name: 'query_metrics',
              risk: 'read',
              annotations: { 'agent.tool_icon': 'database' },
            },
          ],
        },
      ],
    }
    const catalogPlugins: SeedCatalogPlugin[] = [
      {
        id: 'com.example.uninstalled',
        visibility: 'public',
        organization: null,
        name: { en_US: 'Catalog Only', zh_Hans: '历史目录插件' },
        description: { en_US: 'Catalog desc', zh_Hans: '目录描述' },
        labels: ['business'],
        publisher: 'MotusAI',
        publisherType: 'official',
        latestVersion: '1.0.0',
        packageSha256: 'sha256:cat',
        packageSize: 100,
        apiVersion: '2',
        minSeedVersion: null,
        runtimeKind: 'sandboxed-web',
        permissions: [],
        capabilities: [],
        compatible: true,
        publishedAt: '2026-12-01T00:00:00Z',
        iconUrl: 'https://cdn.example.com/icon-light.png',
        iconDarkUrl: 'https://cdn.example.com/icon-dark.png',
        versions: [],
      },
    ]

    const lookup = buildActivityPluginLookup([installedPlugin, noIconPlugin], undefined, {
      catalogPlugins,
      agentToolMeta: { inspect_globe: { icon: 'globe' } },
    })

    // 1. Installed plugin resolves real light/dark plugin icon
    expect(
      resolveActivityIcon(
        entry({ pluginId: 'com.example.installed', operation: 'workspace_notes.search_notes' }),
        'capabilities',
        lookup,
      ),
    ).toEqual({
      kind: 'plugin-image',
      light: 'data:image/png;base64,LIGHT',
      dark: 'data:image/png;base64,DARK',
    })

    // 2. Uninstalled plugin falls back to catalog plugin icon
    expect(
      resolveActivityIcon(
        entry({ pluginId: 'com.example.uninstalled', operation: 'legacy.run' }),
        'capabilities',
        lookup,
      ),
    ).toEqual({
      kind: 'plugin-image',
      light: 'https://cdn.example.com/icon-light.png',
      dark: 'https://cdn.example.com/icon-dark.png',
    })

    // 3. Built-in terminal resolves terminal tool icon
    expect(
      resolveActivityIcon(
        entry({ pluginId: 'builtin.terminal', operation: 'terminal.run_bash_command', outcome: 'failed' }),
        'capabilities',
        lookup,
      ),
    ).toEqual({ kind: 'tool', name: 'terminal' })

    // 4. Built-in files resolves method-specific file/folder tool icons
    expect(
      resolveActivityIcon(
        entry({ pluginId: 'builtin.files', operation: 'files.list_directory' }),
        'capabilities',
        lookup,
      ),
    ).toEqual({ kind: 'tool', name: 'folder' })
    expect(
      resolveActivityIcon(
        entry({ pluginId: 'builtin.files', operation: 'files.read_file' }),
        'capabilities',
        lookup,
      ),
    ).toEqual({ kind: 'tool', name: 'file-text' })
    expect(
      resolveActivityIcon(
        entry({ pluginId: 'builtin.files', operation: 'files.edit_file' }),
        'capabilities',
        lookup,
      ),
    ).toEqual({ kind: 'tool', name: 'file-code' })
    expect(
      resolveActivityIcon(
        entry({ pluginId: 'builtin.files', operation: 'files.search_file_contents' }),
        'capabilities',
        lookup,
      ),
    ).toEqual({ kind: 'tool', name: 'folder-search' })

    // 5. Method annotation / agentToolMeta icon when plugin has no image icon
    expect(
      resolveActivityIcon(
        entry({ pluginId: 'com.example.toolonly', operation: 'analytics.query_metrics' }),
        'capabilities',
        lookup,
      ),
    ).toEqual({ kind: 'tool', name: 'database' })
    expect(
      resolveActivityIcon(
        entry({ pluginId: 'com.unknown.plugin', operation: 'tools.inspect_globe' }),
        'capabilities',
        lookup,
      ),
    ).toEqual({ kind: 'tool', name: 'globe' })

    // 6. Generic category fallback when no plugin icon or tool icon matches
    expect(
      resolveActivityIcon(
        entry({ source: 'system', pluginId: undefined, operation: 'logs.upload' }),
        'system',
        lookup,
      ),
    ).toEqual({ kind: 'category', category: 'system' })
  })
})

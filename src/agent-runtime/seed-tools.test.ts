import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SeedInvocation } from '@motus-ai/seed-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILTIN_FILES_PLUGIN_ID } from '../shared/builtin-capabilities';
import { FileBroker } from '../main/brokers/files';
import { BuiltinCapabilityRegistry } from '../main/builtin-capabilities';
import { resolveAgentToolName } from '../shared/agent-runtime';
import {
  adaptToolInputSchema,
  assertUniqueToolNames,
  buildSeedAgentTools,
  extractPersonalDeferredToolMetadata,
  extractTaskChannelDeferredToolMetadata,
  extractWorkbenchCopilotDeferredToolMetadata,
  filterToolsByPolicy,
  filterWorkbenchDynamicTools,
  isWorkbenchCoreDynamicTool,
  isWorkbenchExcludedDynamicTool,
  type DynamicAgentToolDescriptor,
} from './seed-tools.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

const sampleTools: DynamicAgentToolDescriptor[] = [
  {
    provider_plugin_id: 'com.motusai.seed.files',
    capability_id: 'files',
    method: 'read_file',
    tool_name: 'read_workspace_file',
    description: 'Read a file inside workspace',
    risk: 'read',
    annotations: {
      'agent.tool': true,
      'agent.tool_name': 'read_workspace_file',
      'agent.attachment_mime_types': ['text/plain'],
      'agent.attachment_extensions': ['.txt', '.md'],
    },
  },
  {
    provider_plugin_id: 'com.motusai.seed.files',
    capability_id: 'files',
    method: 'write_file',
    tool_name: 'write_workspace_file',
    description: 'Write a file inside workspace',
    risk: 'write',
    annotations: { 'agent.tool': true, 'agent.tool_name': 'write_workspace_file' },
  },
];

describe('builtin agent dynamic seed tools', () => {
  it('filters tools accurately by policy', () => {
    const withChat: DynamicAgentToolDescriptor[] = [
      ...sampleTools,
      {
        provider_plugin_id: 'com.motusai.seed.web-search',
        capability_id: 'web_search',
        method: 'search',
        tool_name: 'web_search_search',
        description: 'Search the web',
        risk: 'read',
        annotations: { 'agent.tool': true, 'agent.chat_tool': true },
      },
    ];
    expect(filterToolsByPolicy(withChat, 'none')).toEqual([]);
    expect(filterToolsByPolicy(withChat, 'read_only').map((item) => item.method)).toEqual(['read_file', 'search']);
    expect(filterToolsByPolicy(withChat, 'attachments_only').map((item) => item.method)).toEqual(['read_file']);
    expect(filterToolsByPolicy(withChat, 'chat').map((item) => item.method)).toEqual(['search']);
    expect(filterToolsByPolicy(withChat, 'all').map((item) => item.method)).toEqual([
      'read_file',
      'write_file',
      'search',
    ]);
  });

  it('scopes workbench dynamic tools to builtin capabilities, Edge/Cloud data tools, and explicit opt-ins', () => {
    const mixed: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'read_file',
        tool_name: 'read_file',
        description: 'Read local file',
        risk: 'read',
      },
      {
        provider_plugin_id: 'org.partner.data-gateway',
        capability_id: 'enterprise_data',
        method: 'query_dataset',
        tool_name: 'query_dataset',
        description: 'Query enterprise dataset',
        risk: 'read',
      },
      {
        provider_plugin_id: 'org.partner.data-gateway',
        capability_id: 'business_cloud',
        method: 'get_catalog',
        tool_name: 'get_catalog',
        description: 'Get business catalog',
        risk: 'read',
      },
      {
        provider_plugin_id: 'org.partner.im',
        capability_id: 'smart_tables',
        method: 'edit_smart_tables',
        tool_name: 'edit_smart_tables',
        description: 'Unrelated large smart table schema tool',
        risk: 'write',
      },
      {
        provider_plugin_id: 'org.partner.custom',
        capability_id: 'custom_cap',
        method: 'wb_helper',
        tool_name: 'wb_helper',
        description: 'Opted-in workbench helper',
        risk: 'read',
        annotations: { 'agent.workbench_tool': true },
      },
    ];
    expect(filterWorkbenchDynamicTools(mixed).map((d) => d.tool_name)).toEqual([
      'read_file',
      'query_dataset',
      'get_catalog',
      'wb_helper',
    ]);
  });

  it('rejects duplicate or invalid tool names instead of silently renaming', () => {
    expect(() => assertUniqueToolNames(['read_workspace_file', 'read_workspace_file'])).toThrow(/Duplicate/);
    expect(() => assertUniqueToolNames(['Bad Name!'])).toThrow(/Invalid/);
  });

  it('wraps dynamic tools and forwards execution to invoker', async () => {
    const invoker = vi.fn(async () => ({ content: 'hello world' }));
    const tools = buildSeedAgentTools(sampleTools, 'read_only', invoker);
    expect(tools).toHaveLength(1);
    expect(tools[0]!.name).toBe('read_workspace_file');

    const result = await tools[0]!.execute('call-1', { path: 'a.txt' }, undefined, undefined, undefined as never);
    expect(invoker).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_plugin_id: 'com.motusai.seed.files',
        capability: 'files',
        method: 'read_file',
        arguments: { path: 'a.txt' },
      }),
    );
    expect(result.content[0]).toMatchObject({ type: 'text' });
    expect((result.content[0] as { text: string }).text).toContain('hello world');
  });

  it('uses localized display_name as tool label when provided and falls back to resolved name', () => {
    const tools = buildSeedAgentTools(
      [
        { ...sampleTools[0]!, display_name: '读取文件' },
        sampleTools[1]!,
      ],
      'all',
      vi.fn(async () => ({})),
    );
    expect(tools[0]!.label).toBe('读取文件');
    expect(tools[1]!.label).toBe('write_workspace_file');
  });

  it('filters out agent.hidden methods regardless of policy', () => {
    const withHidden: DynamicAgentToolDescriptor[] = [
      ...sampleTools,
      {
        provider_plugin_id: 'com.motusai.seed.terminal',
        capability_id: 'terminal',
        method: 'cancel',
        tool_name: 'terminal_cancel',
        description: 'Cancel terminal command',
        risk: 'write',
        annotations: { 'agent.tool': true, 'agent.hidden': true },
      },
    ];
    expect(filterToolsByPolicy(withHidden, 'all').map((item) => item.method)).toEqual(['read_file', 'write_file']);
  });

  it('normalizes dotted fallback tool names without altering capability/method invocation args', async () => {
    const invoker = vi.fn(async () => ({ ok: true }));
    const dottedTools: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: 'com.motusai.seed.recording',
        capability_id: 'recording',
        method: 'start',
        tool_name: '',
        description: 'Start recording',
        risk: 'write',
        annotations: { 'agent.tool': true },
      },
      {
        provider_plugin_id: 'com.motusai.seed.computer-use',
        capability_id: 'computer_use.observation',
        method: 'start',
        tool_name: 'computer_use.observation.start',
        description: 'Start observation',
        risk: 'read',
        annotations: { 'agent.tool': true },
      },
    ];
    const tools = buildSeedAgentTools(dottedTools, 'all', invoker);
    expect(tools.map((tool) => tool.name)).toEqual(['recording_start', 'computer_use_observation_start']);

    await tools[0]!.execute('c1', {}, undefined, undefined, undefined as never);
    await tools[1]!.execute('c2', {}, undefined, undefined, undefined as never);
    expect(invoker).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ capability: 'recording', method: 'start' }),
    );
    expect(invoker).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ capability: 'computer_use.observation', method: 'start' }),
    );
  });

  it('rejects dotted or overly long tool names in assertUniqueToolNames', () => {
    expect(() => assertUniqueToolNames(['recording.start'])).toThrow(/Invalid/);
    expect(() => assertUniqueToolNames(['a'.repeat(65)])).toThrow(/Invalid/);
  });

  it('forwards the session cwd when invoking dynamic tools such as builtin.terminal', async () => {
    const invoker = vi.fn(async () => ({ exit_code: 0, stdout: 'ok' }));
    const tools = buildSeedAgentTools(
      [
        {
          provider_plugin_id: 'builtin.terminal',
          capability_id: 'terminal',
          method: 'run_bash_command',
          tool_name: 'run_bash_command',
          description: 'Run bash command',
          risk: 'control',
          annotations: { 'agent.tool': true, 'agent.tool_name': 'run_bash_command' },
        },
      ],
      'all',
      invoker,
      { cwd: '/tmp/seed-agent-cwd' },
    );

    await tools[0]!.execute('bash-1', { command: 'pwd' }, undefined, undefined, undefined as never);
    expect(invoker).toHaveBeenCalledWith(
      expect.objectContaining({
        provider_plugin_id: 'builtin.terminal',
        capability: 'terminal',
        method: 'run_bash_command',
        arguments: { command: 'pwd' },
        cwd: '/tmp/seed-agent-cwd',
      }),
    );
  });

  it('hides root_id and hidden arguments from model schema without mutating the original descriptor', () => {
    const descriptor: DynamicAgentToolDescriptor = {
      provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
      capability_id: 'files',
      method: 'write_file',
      tool_name: 'write_file',
      description: 'Write a file',
      risk: 'write',
      annotations: {
        'agent.tool': true,
        'agent.workspace_scoped': true,
        'agent.root_method': 'list_filesystem_roots',
        'agent.hidden_arguments': ['expected_sha256', 'expected_hash'],
      },
      input_schema: {
        type: 'object',
        properties: {
          root_id: { type: 'string' },
          path: { type: 'string' },
          content: { type: 'string' },
          expected_sha256: { type: 'string' },
        },
        required: ['root_id', 'path', 'content'],
        additionalProperties: false,
      },
    };

    const adapted = adaptToolInputSchema(descriptor) as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(Object.keys(adapted.properties)).toEqual(['path', 'content']);
    expect(adapted.required).toEqual(['path', 'content']);
    // Original descriptor remains untouched
    expect((descriptor.input_schema as { required: string[] }).required).toEqual(['root_id', 'path', 'content']);
    expect((descriptor.input_schema as { properties: Record<string, unknown> }).properties.root_id).toBeTruthy();
  });

  it('dynamically discovers custom root IDs, strips guessed root_id, resolves cwd/relative/Windows paths, and supports cross-plugin root discovery', async () => {
    const descriptors: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'list_filesystem_roots',
        tool_name: 'list_filesystem_roots',
        description: 'List roots',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.hidden': true,
          'agent.workspace_roots': true,
        },
        input_schema: { type: 'object', additionalProperties: false },
      },
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'list_directory',
        tool_name: 'list_directory',
        description: 'List directory',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.workspace_scoped': true,
          'agent.root_method': 'list_filesystem_roots',
          'agent.hidden_arguments': ['respect_system_visibility'],
        },
        input_schema: {
          type: 'object',
          properties: {
            root_id: { type: 'string' },
            path: { type: 'string', default: '' },
            respect_system_visibility: { type: 'boolean' },
          },
          required: ['root_id'],
          additionalProperties: false,
        },
      },
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'read_file',
        tool_name: 'read_file',
        description: 'Read file',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.workspace_scoped': true,
          'agent.root_method': 'list_filesystem_roots',
        },
        input_schema: {
          type: 'object',
          properties: { root_id: { type: 'string' }, path: { type: 'string' } },
          required: ['root_id', 'path'],
          additionalProperties: false,
        },
      },
      {
        provider_plugin_id: 'com.motusai.seed.office',
        capability_id: 'office',
        method: 'inspect_office_document',
        tool_name: 'inspect_office_document',
        description: 'Inspect Office document',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.workspace_scoped': true,
          'agent.root_capability': 'files',
          'agent.root_method': 'list_filesystem_roots',
          'agent.path_arguments': ['document_path'],
        },
        input_schema: {
          type: 'object',
          properties: {
            root_id: { type: 'string' },
            inspection: { type: 'string' },
            document_path: { type: 'string' },
          },
          required: ['root_id'],
          additionalProperties: false,
        },
      },
    ];

    const posixInvoker = vi.fn(async ({ capability, method }: { capability: string; method: string }) => {
      if (capability === 'files' && method === 'list_filesystem_roots') {
        return [
          { id: 'system-root', display_path: '/', permissions: ['read', 'write'] },
          { id: 'vault-root-99', display_path: '/Users/alice/Vault', permissions: ['read', 'write'] },
        ];
      }
      return { ok: true };
    });

    const tools = buildSeedAgentTools(descriptors, 'all', posixInvoker, {
      cwd: '/Users/alice/Vault',
    });
    // Hidden root discovery tool is NOT exposed to the model
    expect(tools.map((t) => t.name)).toEqual(['list_directory', 'read_file', 'inspect_office_document']);

    // Default empty path resolves to cwd -> most specific root 'vault-root-99' with relative ''
    await tools[0]!.execute(
      'c1',
      { root_id: 'workspace', respect_system_visibility: true },
      undefined,
      undefined,
      undefined as never,
    );
    expect(posixInvoker).toHaveBeenLastCalledWith(
      expect.objectContaining({
        capability: 'files',
        method: 'list_directory',
        arguments: { root_id: 'vault-root-99', path: '' },
      }),
    );

    // Relative path with ./ and guessed root_id 'local' resolves cleanly inside vault-root-99
    await tools[1]!.execute(
      'c2',
      { root_id: 'local', path: './周报/2026-W49.md' },
      undefined,
      undefined,
      undefined as never,
    );
    expect(posixInvoker).toHaveBeenLastCalledWith(
      expect.objectContaining({
        capability: 'files',
        method: 'read_file',
        arguments: { root_id: 'vault-root-99', path: '周报/2026-W49.md' },
      }),
    );

    // Cross-plugin office tool reuses cached root discovery and omits optional document_path when not provided
    await tools[2]!.execute('c3', { inspection: 'schema' }, undefined, undefined, undefined as never);
    expect(posixInvoker).toHaveBeenLastCalledWith(
      expect.objectContaining({
        provider_plugin_id: 'com.motusai.seed.office',
        capability: 'office',
        method: 'inspect_office_document',
        arguments: { inspection: 'schema', root_id: 'vault-root-99' },
      }),
    );
    // list_filesystem_roots was discovered dynamically ONCE across all 3 calls in this run
    expect(posixInvoker.mock.calls.filter(([req]) => req.method === 'list_filesystem_roots')).toHaveLength(1);

    // Windows multi-drive roots select matching drive and convert to forward-slash relative path
    const winInvoker = vi.fn(async ({ method }: { method: string }) => {
      if (method === 'list_filesystem_roots') {
        return [
          { id: 'win-c', display_path: 'C:\\', permissions: ['read', 'write'] },
          { id: 'win-d', display_path: 'D:\\', permissions: ['read', 'write'] },
        ];
      }
      return { ok: true };
    });
    const winTools = buildSeedAgentTools(descriptors, 'all', winInvoker, { cwd: 'D:\\Obsidian\\Vault' });
    await winTools[1]!.execute('c4', { path: '周报\\template.md' }, undefined, undefined, undefined as never);
    expect(winInvoker).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: 'read_file',
        arguments: { root_id: 'win-d', path: 'Obsidian/Vault/周报/template.md' },
      }),
    );
  });

  it('completes workspace weekly report list/find/read/mkdir/write/edit E2E against real BuiltinFilesService and FileBroker without root_id from model', async () => {
    const tempBase = await mkdtemp(join(tmpdir(), 'seed-obsidian-vault-'));
    tempDirs.push(tempBase);
    const vaultDir = join(tempBase, 'ObsidianVault');
    await mkdir(join(vaultDir, '周报'), { recursive: true });
    await writeFile(join(vaultDir, '周报', '2026-W49.md'), '# W49 周报\n- 完成插件架构升级\n', 'utf8');
    await writeFile(join(vaultDir, '周报', '模板.md'), '# {{week}} 周报\n- 本周事项\n', 'utf8');

    const broker = new FileBroker(
      () => ({ backup_root: join(tempBase, 'backups') }),
      async () => undefined,
    );
    const registry = new BuiltinCapabilityRegistry({ fileBroker: broker, dataRoot: tempBase });
    await registry.start(BUILTIN_FILES_PLUGIN_ID);

    try {
      const descriptors: DynamicAgentToolDescriptor[] = [];
      for (const cap of registry.capabilityDefinitions(BUILTIN_FILES_PLUGIN_ID)) {
        for (const method of cap.methods) {
          if (method.annotations?.['agent.tool'] !== true) continue;
          descriptors.push({
            provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
            capability_id: cap.id,
            method: method.name,
            tool_name: resolveAgentToolName({
              capability_id: cap.id,
              method: method.name,
              annotations: method.annotations,
            }),
            description: `${cap.id}.${method.name}`,
            risk: method.risk,
            ...(method.inputSchema ? { input_schema: method.inputSchema } : {}),
            ...(method.annotations ? { annotations: method.annotations } : {}),
          });
        }
      }

      const tools = buildSeedAgentTools(
        descriptors,
        'all',
        async (req) =>
          await registry.invoke(req.provider_plugin_id, req.capability, req.method, {
            request_id: `req-${Math.random().toString(36).slice(2)}`,
            arguments: req.arguments,
          } as SeedInvocation),
        { cwd: vaultDir },
      );

      const toolByName = new Map(tools.map((t) => [t.name, t]));
      expect(toolByName.has('list_filesystem_roots')).toBe(false);

      // 1. List workspace root without root_id or path
      const listed = await toolByName.get('list_directory')!.execute('t1', {}, undefined, undefined, undefined as never);
      expect((listed.content[0] as { text: string }).text).toContain('周报');

      // 2. Find weekly reports using relative folder
      const found = await toolByName
        .get('find_files')!
        .execute('t2', { path: '周报', pattern: '*.md' }, undefined, undefined, undefined as never);
      expect((found.content[0] as { text: string }).text).toContain('2026-W49.md');

      // 3. Read existing weekly report without root_id
      const readPrev = await toolByName
        .get('read_file')!
        .execute('t3', { path: '周报/2026-W49.md' }, undefined, undefined, undefined as never);
      expect((readPrev.content[0] as { text: string }).text).toContain('完成插件架构升级');

      // 4. Create subfolder, write next week's report, and edit it
      await toolByName
        .get('create_directory')!
        .execute('t4', { path: '周报/归档' }, undefined, undefined, undefined as never);
      const written = await toolByName
        .get('write_file')!
        .execute(
          't5',
          { path: '周报/归档/2026-W50.md', content: '# 2026-W50 周报\n- 待补充\n', create_only: true },
          undefined,
          undefined,
          undefined as never,
        );
      expect(written.details).toMatchObject({
        workspace_resources: [{ type: 'file', path: '周报/归档/2026-W50.md' }],
      });
      await toolByName
        .get('edit_file')!
        .execute(
          't6',
          {
            path: '周报/归档/2026-W50.md',
            edits: [{ oldText: '- 待补充', newText: '- 完成 Obsidian 根目录解析修复' }],
          },
          undefined,
          undefined,
          undefined as never,
        );

      const writtenContent = await readFile(join(vaultDir, '周报', '归档', '2026-W50.md'), 'utf8');
      expect(writtenContent).toBe('# 2026-W50 周报\n- 完成 Obsidian 根目录解析修复\n');

      // 5. Missing file inside valid workspace returns not_found, NOT filesystem_root_missing
      await expect(
        toolByName
          .get('read_file')!
          .execute('t7', { path: '周报/not-exist.md' }, undefined, undefined, undefined as never),
      ).rejects.toMatchObject({ code: 'not_found' });
    } finally {
      registry.stopAll();
      broker.dispose();
    }
  });

  it('enforces relative-path workspace containment, require_absolute_paths, optional empty path omission, and read_tool_alternatives', async () => {
    const descriptors: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'list_filesystem_roots',
        tool_name: 'list_filesystem_roots',
        description: 'List roots',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.hidden': true,
          'agent.workspace_roots': true,
        },
        input_schema: { type: 'object', additionalProperties: false },
      },
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'list_directory',
        tool_name: 'list_directory',
        description: 'List directory',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.workspace_scoped': true,
          'agent.root_method': 'list_filesystem_roots',
        },
        input_schema: {
          type: 'object',
          properties: { root_id: { type: 'string' }, path: { type: 'string', default: '' } },
          required: ['root_id'],
          additionalProperties: false,
        },
      },
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'find_files',
        tool_name: 'find_files',
        description: 'Find files',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.workspace_scoped': true,
          'agent.root_method': 'list_filesystem_roots',
        },
        input_schema: {
          type: 'object',
          properties: { root_id: { type: 'string' }, pattern: { type: 'string' }, path: { type: 'string', default: '' } },
          required: ['root_id', 'pattern'],
          additionalProperties: false,
        },
      },
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'read_file',
        tool_name: 'read_file',
        description: 'Read file',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.workspace_scoped': true,
          'agent.root_method': 'list_filesystem_roots',
        },
        input_schema: {
          type: 'object',
          properties: { root_id: { type: 'string' }, path: { type: 'string' } },
          required: ['root_id', 'path'],
          additionalProperties: false,
        },
      },
      {
        provider_plugin_id: 'com.motusai.seed.office',
        capability_id: 'office',
        method: 'write_office_document',
        tool_name: 'write_office_document',
        description: 'Write Office document',
        risk: 'write',
        annotations: {
          'agent.tool': true,
          'agent.workspace_scoped': true,
          'agent.require_absolute_paths': true,
          'agent.root_capability': 'files',
          'agent.root_method': 'list_filesystem_roots',
          'agent.path_arguments': ['document_path', 'output_path', 'source_path'],
          'agent.primary_path_argument': 'document_path',
        },
        input_schema: {
          type: 'object',
          properties: {
            root_id: { type: 'string' },
            operation: { type: 'string' },
            document_path: { type: 'string' },
            output_path: { type: 'string' },
            source_path: { type: 'string' },
          },
          required: ['root_id', 'operation', 'document_path'],
          additionalProperties: false,
        },
      },
      {
        provider_plugin_id: 'builtin.terminal',
        capability_id: 'terminal',
        method: 'run_bash_command',
        tool_name: 'run_bash_command',
        description: 'Run bash command',
        risk: 'control',
        annotations: {
          'agent.tool': true,
          'agent.tool_name': 'run_bash_command',
          'agent.command_argument': 'command',
          'agent.read_tool_alternatives': {
            pwd: 'list_filesystem_roots',
            ls: 'list_directory',
            find: 'find_files',
          },
        },
        input_schema: {
          type: 'object',
          properties: { command: { type: 'string' } },
          required: ['command'],
          additionalProperties: false,
        },
      },
    ];

    const invoker = vi.fn(async ({ capability, method }: { capability: string; method: string }) => {
      if (capability === 'files' && method === 'list_filesystem_roots') {
        return [{ id: 'filesystem-0', display_path: '/', permissions: ['read', 'write'] }];
      }
      return { ok: true };
    });

    const tools = buildSeedAgentTools(descriptors, 'all', invoker, {
      cwd: '/Users/alice/Vault',
    });
    const byName = new Map(tools.map((t) => [t.name, t]));

    // 1. Relative traversal outside cwd is blocked even though filesystem-0 root is '/'
    await expect(
      byName.get('read_file')!.execute('e1', { path: '../outside.md' }, undefined, undefined, undefined as never),
    ).rejects.toMatchObject({ code: 'path_escape' });

    // 2. Explicit absolute path outside cwd within '/' is still allowed
    await byName
      .get('read_file')!
      .execute('e2', { path: '/Users/alice/Downloads/notes.md' }, undefined, undefined, undefined as never);
    expect(invoker).toHaveBeenLastCalledWith(
      expect.objectContaining({
        method: 'read_file',
        arguments: { root_id: 'filesystem-0', path: 'Users/alice/Downloads/notes.md' },
      }),
    );

    // 3. agent.require_absolute_paths rejects relative paths and empty required path, ignores empty optional output_path
    await expect(
      byName
        .get('write_office_document')!
        .execute(
          'e3',
          { operation: 'set', document_path: 'reports/q1.docx' },
          undefined,
          undefined,
          undefined as never,
        ),
    ).rejects.toMatchObject({ code: 'invalid_path' });

    await expect(
      byName
        .get('write_office_document')!
        .execute('e4', { operation: 'set', document_path: '' }, undefined, undefined, undefined as never),
    ).rejects.toMatchObject({ code: 'invalid_path' });

    await byName.get('write_office_document')!.execute(
      'e5',
      {
        operation: 'set',
        document_path: '/Users/alice/Vault/reports/q1.docx',
        output_path: '',
      },
      undefined,
      undefined,
      undefined as never,
    );
    expect(invoker).toHaveBeenLastCalledWith(
      expect.objectContaining({
        capability: 'office',
        method: 'write_office_document',
        arguments: {
          operation: 'set',
          root_id: 'filesystem-0',
          document_path: 'Users/alice/Vault/reports/q1.docx',
        },
      }),
    );

    // 4. agent.read_tool_alternatives intercepts ls/find in compound bash commands, allows pwd (hidden alternative) and git status
    await expect(
      byName
        .get('run_bash_command')!
        .execute('e6', { command: 'FOO=bar ls -la && find . -name "*.md"' }, undefined, undefined, undefined as never),
    ).rejects.toMatchObject({
      code: 'use_dedicated_tool',
      message: expect.stringContaining('list_directory, find_files'),
    });

    await byName
      .get('run_bash_command')!
      .execute('e7', { command: 'pwd && git status' }, undefined, undefined, undefined as never);
    expect(invoker).toHaveBeenLastCalledWith(
      expect.objectContaining({
        capability: 'terminal',
        method: 'run_bash_command',
        arguments: { command: 'pwd && git status' },
      }),
    );
  });

  it('supports cancel_method on abort, result_presentation, untrusted details stripping, approve, and attachment path restrictions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'seed-tools-proto-'));
    tempDirs.push(dir);
    await writeFile(join(dir, 'attached.txt'), 'ok', 'utf8');
    await writeFile(join(dir, 'other.txt'), 'secret', 'utf8');

    const descriptors: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: 'com.motusai.seed.files',
        capability_id: 'files',
        method: 'list_filesystem_roots',
        tool_name: 'files_list_filesystem_roots',
        description: 'Roots',
        risk: 'read',
        annotations: { 'agent.tool': true, 'agent.hidden': true, 'agent.workspace_roots': true },
      },
      {
        provider_plugin_id: 'com.motusai.seed.files',
        capability_id: 'files',
        method: 'read_file',
        tool_name: 'read_file',
        description: 'Read file',
        risk: 'read',
        input_schema: { type: 'object', properties: { root_id: { type: 'string' }, path: { type: 'string' } }, required: ['path'] },
        annotations: {
          'agent.tool': true,
          'agent.tool_name': 'read_file',
          'agent.workspace_scoped': true,
          'agent.attachment_mime_types': ['text/plain'],
        },
      },
      {
        provider_plugin_id: 'com.motusai.seed.web-search',
        capability_id: 'web_search',
        method: 'search',
        tool_name: 'web_search_search',
        description: 'Search',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.cancel_method': 'cancel',
          'agent.content_result': true,
          'agent.result_presentation': { type: 'source-list', version: 1, query_field: 'query', sources_field: 'results' },
        },
      },
      {
        provider_plugin_id: 'com.motusai.seed.files',
        capability_id: 'files',
        capability_version: 2,
        method: 'write_file',
        tool_name: 'write_file',
        description: 'Write file',
        risk: 'write',
        input_schema: { type: 'object', properties: { root_id: { type: 'string' }, path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
        annotations: { 'agent.tool': true, 'agent.tool_name': 'write_file', 'agent.workspace_scoped': true },
      },
    ];

    const calls: Array<{ method: string; request_id?: string; approval?: unknown; auth_id?: string }> = [];
    const approve = vi.fn(async (req) => ({
      kind: 'local_client_human_once' as const,
      id: '11111111-1111-4111-8111-111111111111',
      auth_id: req.authorizationId,
      provider_plugin_id: req.providerPluginId || '',
      capability: req.capability,
      capability_version: req.capabilityVersion,
      method: req.method,
      arguments_sha256: 'a'.repeat(64),
      approved_at: new Date().toISOString(),
    }));

    const attachmentTools = buildSeedAgentTools(
      descriptors,
      'attachments_only',
      async (input) => {
        if (input.method === 'list_filesystem_roots') return { roots: [{ id: 'ws', root_path: dir }] };
        return { content: 'attached-body' };
      },
      { cwd: dir, allowedAttachmentPaths: new Set([join(dir, 'attached.txt')]) },
    );
    expect(attachmentTools.map((t) => t.name)).toEqual(['read_file']);
    await expect(
      attachmentTools[0]!.execute('a1', { path: 'other.txt' }, undefined, undefined, undefined as never),
    ).rejects.toMatchObject({ code: 'path_escape' });
    await expect(
      attachmentTools[0]!.execute('a2', { path: 'attached.txt' }, undefined, undefined, undefined as never),
    ).resolves.toMatchObject({ details: { provider_plugin_id: 'com.motusai.seed.files' } });

    const tools = buildSeedAgentTools(
      descriptors,
      'all',
      async (input) => {
        calls.push({ method: input.method, request_id: input.request_id, approval: input.approval, auth_id: input.auth_id });
        if (input.method === 'list_filesystem_roots') return { roots: [{ id: 'ws', root_path: dir }] };
        if (input.method === 'search' && input.arguments.hang) {
          return await new Promise(() => undefined);
        }
        if (input.method === 'search') {
          return {
            query: 'seed',
            results: [{ title: 'Seed', url: 'https://example.com', snippet: 'Docs' }],
            content: [{ type: 'text', text: 'Search done' }],
            details: { provider_note: 'kept', workspace_resources: [{ type: 'file', path: '/etc/passwd' }] },
          };
        }
        return { ok: true };
      },
      { cwd: dir, authId: 'auth-99', sessionId: 'sess-1', approve },
    );

    const byName = new Map(tools.map((t) => [t.name, t]));
    const searchRes = await byName.get('web_search_search')!.execute('s1', { query: 'seed' }, undefined, undefined, undefined as never);
    expect(searchRes.details).toMatchObject({
      provider_note: 'kept',
      presentation: {
        type: 'source-list',
        version: 1,
        status: 'done',
        query: 'seed',
        sources: [{ title: 'Seed', url: 'https://example.com/', snippet: 'Docs' }],
      },
    });
    expect(searchRes.details.workspace_resources).toBeUndefined();

    const ac = new AbortController();
    const abortedRun = byName.get('web_search_search')!.execute('s2', { hang: true }, ac.signal, undefined, undefined as never);
    await new Promise((r) => setTimeout(r, 15));
    ac.abort();
    await expect(abortedRun).rejects.toMatchObject({ name: 'AbortError' });
    expect(calls.some((c) => c.method === 'cancel')).toBe(true);

    await byName.get('write_file')!.execute('w1', { path: 'attached.txt', content: 'next' }, undefined, undefined, undefined as never);
    expect(approve).toHaveBeenCalledWith(expect.objectContaining({ authorizationId: 'auth-99', displayArguments: { path: 'attached.txt', content: 'next' } }));
    expect(calls.at(-1)).toMatchObject({ method: 'write_file', auth_id: 'auth-99', approval: { auth_id: 'auth-99' } });
  });

  it('unwraps billing receipts from billed tool results and forwards error receipts via onErrorReceipt', async () => {
    const errorReceipts: Array<{ toolCallId: string; error: unknown }> = [];
    const tools = buildSeedAgentTools(
      [
        {
          provider_plugin_id: 'com.example.search',
          capability_id: 'search',
          method: 'query',
          tool_name: 'search_query',
          description: 'Search',
          risk: 'read',
          annotations: { 'agent.tool': true },
        },
      ],
      'default',
      async (input) => {
        if ((input.arguments as { fail?: boolean }).fail) {
          throw Object.assign(new Error('Upstream failed'), {
            billing: { version: 1, complete: true, charges: [{ call_id: 'err-1', charged_amount: 0.1 }] },
          });
        }
        return {
          result: { answer: 'ok' },
          billing: { version: 1, complete: true, charges: [{ call_id: 'ok-1', charged_amount: 0.25 }] },
        };
      },
      {
        onErrorReceipt: (toolCallId, error) => errorReceipts.push({ toolCallId, error }),
      },
    );

    const ok = await tools[0]!.execute('call-ok', {}, undefined, undefined, undefined as never);
    expect(ok.details).toMatchObject({
      billing_receipt: { version: 1, complete: true, charges: [{ call_id: 'ok-1', charged_amount: 0.25 }] },
    });

    await expect(
      tools[0]!.execute('call-err', { fail: true }, undefined, undefined, undefined as never),
    ).rejects.toThrow('Upstream failed');
    expect(errorReceipts).toHaveLength(1);
    expect(errorReceipts[0]!.toolCallId).toBe('call-err');
  });

  it('unwraps billed list_filesystem_roots responses so workspace-scoped tools resolve roots in Electron runs', async () => {
    const descriptors: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'list_filesystem_roots',
        tool_name: 'list_filesystem_roots',
        description: 'List roots',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.hidden': true,
          'agent.workspace_roots': true,
        },
        input_schema: { type: 'object', additionalProperties: false },
      },
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'read_file',
        tool_name: 'read_file',
        description: 'Read file',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.workspace_scoped': true,
          'agent.root_method': 'list_filesystem_roots',
        },
        input_schema: {
          type: 'object',
          properties: { root_id: { type: 'string' }, path: { type: 'string' } },
          required: ['root_id', 'path'],
          additionalProperties: false,
        },
      },
    ];

    const invoker = vi.fn(async ({ method }: { method: string }) => {
      if (method === 'list_filesystem_roots') {
        return {
          result: {
            roots: [{ id: 'vault-root', display_path: '/Users/alice/Vault', permissions: ['read', 'write'] }],
          },
          billing: { version: 1, complete: true, charges: [] },
        };
      }
      return {
        result: { text: '# Excalidraw note\n', path: 'diagrams/architecture.excalidraw.md' },
        billing: { version: 1, complete: true, charges: [{ call_id: 'rf-1', charged_amount: 0 }] },
      };
    });

    const tools = buildSeedAgentTools(descriptors, 'default', invoker, {
      cwd: '/Users/alice/Vault',
      authId: 'auth-obsidian-1',
      sessionId: 'conv-1',
    });

    const res = await tools[0]!.execute(
      'read-1',
      { path: 'diagrams/architecture.excalidraw.md' },
      undefined,
      undefined,
      undefined as never,
    );
    expect(invoker).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        method: 'list_filesystem_roots',
        cwd: '/Users/alice/Vault',
        auth_id: 'auth-obsidian-1',
        session_id: 'conv-1',
      }),
    );
    expect(invoker).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        method: 'read_file',
        arguments: { root_id: 'vault-root', path: 'diagrams/architecture.excalidraw.md' },
      }),
    );
    expect((res.content[0] as { text: string }).text).toContain('# Excalidraw note');
    expect(res.details).toMatchObject({
      billing_receipt: { version: 1, complete: true, charges: [{ call_id: 'rf-1', charged_amount: 0 }] },
    });
  });

  it('keeps core workbench tools active and defers external plugin tools for workbench-copilot', () => {
    const descriptors: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: 'builtin.files',
        capability_id: 'files',
        method: 'read_file',
        tool_name: 'read_file',
        description: 'Read local file',
        risk: 'read',
        annotations: { 'agent.tool': true },
      },
      {
        provider_plugin_id: 'builtin.terminal',
        capability_id: 'terminal',
        method: 'run_bash_command',
        tool_name: 'run_bash_command',
        display_name_localized: { en_US: 'Run Bash command', zh_Hans: '执行 Bash 命令' },
        description: 'Run bash command',
        risk: 'control',
        annotations: { 'agent.tool': true },
      },
      {
        provider_plugin_id: 'org.partner.edge',
        capability_id: 'enterprise_data',
        method: 'query_dataset',
        tool_name: 'query_dataset',
        description: 'Query dataset',
        risk: 'read',
        annotations: { 'agent.tool': true },
      },
      {
        provider_plugin_id: 'org.partner.custom',
        capability_id: 'wb_ext',
        method: 'helper',
        tool_name: 'wb_helper',
        description: 'Opted-in helper',
        risk: 'read',
        annotations: { 'agent.tool': true, 'agent.workbench_tool': true },
      },
      {
        provider_plugin_id: 'org.partner.custom',
        capability_id: 'wb_ext',
        method: 'heavy_helper',
        tool_name: 'wb_heavy_helper',
        description: 'Explicitly deferred workbench helper',
        risk: 'read',
        annotations: { 'agent.tool': true, 'agent.workbench_tool': true, 'agent.defer_loading': true },
      },
      {
        provider_plugin_id: 'com.motusai.seed.email',
        capability_id: 'mail',
        method: 'search',
        tool_name: 'mail_search',
        display_name: '搜索邮件',
        description: 'Search emails',
        risk: 'read',
        annotations: { 'agent.tool': true },
      },
      {
        provider_plugin_id: 'com.motusai.seed.email',
        capability_id: 'mail',
        method: 'send',
        tool_name: 'mail_send',
        display_name_localized: { en_US: 'Send Email', zh_Hans: '发送邮件' },
        description: 'Send email',
        risk: 'write',
        annotations: { 'agent.tool': true },
      },
      {
        provider_plugin_id: 'com.motusai.seed.terminal',
        capability_id: 'terminal',
        method: 'cancel',
        tool_name: 'terminal_cancel',
        description: 'Hidden tool',
        risk: 'write',
        annotations: { 'agent.tool': true, 'agent.hidden': true },
      },
    ];

    expect(descriptors.filter(isWorkbenchCoreDynamicTool).map((d) => d.tool_name)).toEqual([
      'read_file',
      'run_bash_command',
      'query_dataset',
      'wb_helper',
      'wb_heavy_helper',
    ]);

    expect(extractWorkbenchCopilotDeferredToolMetadata(descriptors, 'default')).toEqual([
      {
        name: 'run_bash_command',
        risk: 'control',
        displayName: { en_US: 'Run Bash command', zh_Hans: '执行 Bash 命令' },
        deferLoading: true,
      },
      { name: 'wb_heavy_helper', risk: 'read', deferLoading: true },
      {
        name: 'mail_search',
        risk: 'read',
        displayName: { en_US: '搜索邮件', zh_Hans: '搜索邮件' },
        deferLoading: true,
      },
      {
        name: 'mail_send',
        risk: 'write',
        displayName: { en_US: 'Send Email', zh_Hans: '发送邮件' },
        deferLoading: true,
      },
    ]);

    expect(extractWorkbenchCopilotDeferredToolMetadata(descriptors, 'read_only')).toEqual([
      { name: 'wb_heavy_helper', risk: 'read', deferLoading: true },
      {
        name: 'mail_search',
        risk: 'read',
        displayName: { en_US: '搜索邮件', zh_Hans: '搜索邮件' },
        deferLoading: true,
      },
    ]);
  });

  it('excludes dynamic tools annotated with agent.workbench_tool=false from workbench sessions while keeping them in general chat', () => {
    const descriptors: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: 'org.partner.edge',
        capability_id: 'enterprise_data',
        method: 'query_dataset',
        tool_name: 'edge_query_tool',
        description: 'Duplicate edge query tool',
        risk: 'read',
        annotations: { 'agent.tool': true, 'agent.workbench_tool': false },
      },
      {
        provider_plugin_id: 'org.partner.edge',
        capability_id: 'enterprise_data',
        method: 'invoke_function',
        tool_name: 'edge_invoke_function',
        description: 'Cloud function tool',
        risk: 'write',
        annotations: { 'agent.tool': true },
      },
    ];

    expect(isWorkbenchExcludedDynamicTool(descriptors[0]!)).toBe(true);
    expect(isWorkbenchExcludedDynamicTool(descriptors[1]!)).toBe(false);
    expect(isWorkbenchCoreDynamicTool(descriptors[0]!)).toBe(false);
    expect(filterWorkbenchDynamicTools(descriptors).map((d) => d.tool_name)).toEqual(['edge_invoke_function']);
    expect(extractWorkbenchCopilotDeferredToolMetadata(descriptors, 'default')).toEqual([]);
    expect(filterToolsByPolicy(descriptors, 'default').map((d) => d.tool_name)).toEqual([
      'edge_query_tool',
      'edge_invoke_function',
    ]);
  });

  it('defers third-party plugin tools in plugin-channel task mode while keeping built-in core tools active', () => {
    const descriptors: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: BUILTIN_FILES_PLUGIN_ID,
        capability_id: 'files',
        method: 'read_file',
        tool_name: 'read_file',
        description: 'Read local file',
        risk: 'read',
        annotations: { 'agent.tool': true },
      },
      {
        provider_plugin_id: 'com.motusai.seed.wecom-bot',
        capability_id: 'wecom',
        method: 'query_chats',
        tool_name: 'query_wecom_chats',
        display_name: '查询企微会话',
        description: 'Query WeCom chats',
        risk: 'read',
        annotations: { 'agent.tool': true },
      },
      {
        provider_plugin_id: 'com.motusai.seed.custom-helper',
        capability_id: 'helper',
        method: 'ping',
        tool_name: 'custom_ping',
        description: 'Explicitly eager plugin tool',
        risk: 'read',
        annotations: { 'agent.tool': true, 'agent.defer_loading': false },
      },
    ];

    expect(extractTaskChannelDeferredToolMetadata(descriptors, 'all')).toEqual([
      {
        name: 'query_wecom_chats',
        risk: 'read',
        displayName: { en_US: '查询企微会话', zh_Hans: '查询企微会话' },
        deferLoading: true,
      },
    ]);

    expect(extractPersonalDeferredToolMetadata(descriptors, 'all').map((item) => item.name)).toEqual([
      'read_file',
      'query_wecom_chats',
      'custom_ping',
    ]);
  });

  it('normalizes top-level oneOf/anyOf/allOf tool schemas into provider-compatible object schemas', () => {
    const adapted = adaptToolInputSchema({
      provider_plugin_id: 'com.motusai.seed.wecom-bot',
      capability_id: 'wecom_smart_table',
      method: 'edit_data',
      tool_name: 'edit_wecom_smart_table_data',
      description: 'Edit smart table rows',
      risk: 'write',
      input_schema: {
        type: 'object',
        properties: {
          docid: { type: 'string' },
          sheet_id: { type: 'string' },
        },
        required: ['docid'],
        oneOf: [
          {
            properties: {
              action: { type: 'string', const: 'add' },
              records: { type: 'array' },
            },
            required: ['action', 'records'],
          },
          {
            properties: {
              action: { type: 'string', const: 'delete' },
              record_ids: { type: 'array' },
            },
            required: ['action', 'record_ids'],
          },
        ],
      },
    });

    expect(adapted.type).toBe('object');
    expect(adapted).not.toHaveProperty('oneOf');
    expect(adapted).not.toHaveProperty('anyOf');
    expect(adapted).not.toHaveProperty('allOf');
    expect(adapted.properties).toMatchObject({
      docid: { type: 'string' },
      sheet_id: { type: 'string' },
      action: { type: 'string', const: 'add' },
      records: { type: 'array' },
      record_ids: { type: 'array' },
    });
    expect(adapted.required).toEqual(['docid', 'action']);
  });

  it('appends a generic host UI note when a read-only preview tool returns prepared_id under interactive approvals', async () => {
    const tools = buildSeedAgentTools(
      [
        {
          provider_plugin_id: 'com.example.mail',
          capability_id: 'mail',
          method: 'prepare_message',
          tool_name: 'mail_prepare_message',
          description: 'Prepare message preview',
          risk: 'read',
          input_schema: { type: 'object', properties: { subject: { type: 'string' } } },
        },
      ],
      'default',
      async () => ({ prepared_id: 'prep-123', subject: '测试通知' }),
      {
        approve: async () => ({
          id: 'appr-1',
          authorization_id: 'auth-1',
          capability: 'mail',
          capability_version: 1,
          method: 'send_message',
          arguments_sha256: 'abc',
          approved_at: new Date().toISOString(),
        }),
      },
    );

    const res = await tools[0]!.execute('call-1', { subject: '测试通知' }, undefined, undefined, undefined as never);
    const texts = res.content.filter((item): item is { type: 'text'; text: string } => item.type === 'text').map((i) => i.text);
    expect(texts.some((t) => t.includes('prep-123'))).toBe(true);
    expect(texts.some((t) => t.includes('did NOT open a confirmation card') && t.includes('prepared_id'))).toBe(true);
  });
});

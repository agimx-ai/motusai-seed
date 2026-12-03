import { describe, expect, it, vi } from 'vitest';
import {
  assertUniqueToolNames,
  buildSeedAgentTools,
  filterToolsByPolicy,
  type DynamicAgentToolDescriptor,
} from './seed-tools.mjs';

const sampleTools: DynamicAgentToolDescriptor[] = [
  {
    provider_plugin_id: 'com.motusai.seed.files',
    capability_id: 'files',
    method: 'read_file',
    tool_name: 'read_workspace_file',
    description: 'Read a file inside workspace',
    risk: 'read',
    annotations: { 'agent.tool': true, 'agent.tool_name': 'read_workspace_file', 'agent.attachment_reader': true },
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
});

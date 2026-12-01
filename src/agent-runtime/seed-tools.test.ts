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
    expect(filterToolsByPolicy(sampleTools, 'none')).toEqual([]);
    expect(filterToolsByPolicy(sampleTools, 'read_only').map((item) => item.method)).toEqual(['read_file']);
    expect(filterToolsByPolicy(sampleTools, 'attachments_only').map((item) => item.method)).toEqual(['read_file']);
    expect(filterToolsByPolicy(sampleTools, 'all').map((item) => item.method)).toEqual(['read_file', 'write_file']);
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
});

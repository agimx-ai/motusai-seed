import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  defineTool,
  truncateHead,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { TSchema } from 'typebox';
import type { BuiltinAgentToolPolicy } from '../shared/agent-runtime.js';

export type DynamicAgentToolDescriptor = {
  provider_plugin_id: string;
  capability_id: string;
  method: string;
  tool_name: string;
  display_name?: string;
  description: string;
  risk: 'read' | 'write' | 'control';
  input_schema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
};

export type DynamicAgentToolInvoker = (input: {
  provider_plugin_id: string;
  capability: string;
  method: string;
  arguments: Record<string, unknown>;
  signal?: AbortSignal;
}) => Promise<unknown>;

const VALID_TOOL_NAME = /^[a-z][a-z0-9_.-]{0,127}$/;

export function resolveToolName(descriptor: DynamicAgentToolDescriptor): string {
  const alias = descriptor.annotations?.['agent.tool_name'];
  if (typeof alias === 'string' && alias.trim()) return alias.trim();
  if (descriptor.tool_name.trim()) return descriptor.tool_name.trim();
  return `${descriptor.capability_id}.${descriptor.method}`;
}

export function assertUniqueToolNames(names: readonly string[]): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (!VALID_TOOL_NAME.test(name)) {
      throw Object.assign(new Error(`Invalid Agent tool name: "${name}"`), { code: 'invalid_agent_tool_name' });
    }
    if (seen.has(name)) {
      throw Object.assign(new Error(`Duplicate Agent tool name: "${name}"`), { code: 'duplicate_agent_tool_name' });
    }
    seen.add(name);
  }
}

export function filterToolsByPolicy(
  descriptors: readonly DynamicAgentToolDescriptor[],
  policy: BuiltinAgentToolPolicy,
): DynamicAgentToolDescriptor[] {
  if (policy === 'none') return [];
  if (policy === 'read_only') {
    return descriptors.filter((item) => item.risk === 'read');
  }
  if (policy === 'attachments_only') {
    return descriptors.filter(
      (item) => item.risk === 'read' && item.annotations?.['agent.attachment_reader'] === true,
    );
  }
  return [...descriptors];
}

function formatToolOutputText(result: unknown): string {
  const raw = typeof result === 'string' ? result : JSON.stringify(result ?? null, null, 2);
  const truncated = truncateHead(raw, { maxBytes: DEFAULT_MAX_BYTES, maxLines: DEFAULT_MAX_LINES });
  if (truncated.truncated) {
    return `${truncated.content}\n\n[Output truncated: showing ${truncated.outputLines}/${truncated.totalLines} lines]`;
  }
  return truncated.content;
}

export function buildSeedAgentTools(
  descriptors: readonly DynamicAgentToolDescriptor[],
  policy: BuiltinAgentToolPolicy,
  invoke: DynamicAgentToolInvoker,
): ToolDefinition[] {
  const selected = filterToolsByPolicy(descriptors, policy);
  if (!selected.length) return [];

  const resolvedNames = selected.map(resolveToolName);
  assertUniqueToolNames(resolvedNames);

  return selected.map((descriptor, index) => {
    const name = resolvedNames[index]!;
    const parameters = (descriptor.input_schema && typeof descriptor.input_schema === 'object'
      ? descriptor.input_schema
      : { type: 'object', properties: {}, additionalProperties: true }) as unknown as TSchema;

    return defineTool({
      name,
      label: descriptor.display_name?.trim() || name,
      description: descriptor.description || `${descriptor.capability_id}.${descriptor.method}`,
      parameters,
      async execute(_toolCallId, params, signal) {
        const args =
          params && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>) : {};
        const output = await invoke({
          provider_plugin_id: descriptor.provider_plugin_id,
          capability: descriptor.capability_id,
          method: descriptor.method,
          arguments: args,
          signal,
        });
        return {
          content: [{ type: 'text', text: formatToolOutputText(output) }],
          details: {
            provider_plugin_id: descriptor.provider_plugin_id,
            capability_id: descriptor.capability_id,
            method: descriptor.method,
          },
        };
      },
    });
  });
}

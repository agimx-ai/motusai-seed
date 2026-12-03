import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  defineTool,
  truncateHead,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { TSchema } from 'typebox';
import { resolveAgentToolName, type BuiltinAgentToolPolicy } from '../shared/agent-runtime.js';
import { ALLOWED_TOOL_IMAGE_MIME_TYPES } from './tool-image-references.mjs';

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
  cwd?: string;
  signal?: AbortSignal;
}) => Promise<unknown>;

export type NormalizedPluginToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

const VALID_TOOL_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export function resolveToolName(descriptor: DynamicAgentToolDescriptor): string {
  return resolveAgentToolName(descriptor);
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
  const visible = descriptors.filter((item) => item.annotations?.['agent.hidden'] !== true);
  if (policy === 'none') return [];
  if (policy === 'read_only') {
    return visible.filter((item) => item.risk === 'read');
  }
  if (policy === 'attachments_only') {
    return visible.filter(
      (item) => item.risk === 'read' && item.annotations?.['agent.attachment_reader'] === true,
    );
  }
  if (policy === 'chat') {
    return visible.filter((item) => item.risk === 'read' && item.annotations?.['agent.chat_tool'] === true);
  }
  return visible;
}

function formatToolOutputText(result: unknown): string {
  const raw = typeof result === 'string' ? result : JSON.stringify(result ?? null, null, 2);
  const truncated = truncateHead(raw, { maxBytes: DEFAULT_MAX_BYTES, maxLines: DEFAULT_MAX_LINES });
  if (truncated.truncated) {
    return `${truncated.content}\n\n[Output truncated: showing ${truncated.outputLines}/${truncated.totalLines} lines]`;
  }
  return truncated.content;
}

export function normalizePluginToolOutput(
  output: unknown,
  supportsImageInput = true,
): NormalizedPluginToolContent[] {
  if (
    output &&
    typeof output === 'object' &&
    !Array.isArray(output) &&
    Array.isArray((output as { content?: unknown }).content)
  ) {
    const rawBlocks = (output as { content: unknown[] }).content;
    const normalized: NormalizedPluginToolContent[] = [];
    for (const part of rawBlocks) {
      if (!part || typeof part !== 'object') continue;
      const item = part as { type?: unknown; text?: unknown; data?: unknown; mimeType?: unknown; mime_type?: unknown };
      if (item.type === 'text' && typeof item.text === 'string') {
        normalized.push({ type: 'text', text: formatToolOutputText(item.text) });
      } else if (item.type === 'image' && typeof item.data === 'string' && item.data) {
        const rawMime =
          typeof item.mimeType === 'string' ? item.mimeType : typeof item.mime_type === 'string' ? item.mime_type : '';
        const mimeType = rawMime.trim().toLowerCase();
        if (!ALLOWED_TOOL_IMAGE_MIME_TYPES.has(mimeType)) continue;
        if (supportsImageInput) {
          normalized.push({ type: 'image', data: item.data, mimeType });
        } else {
          normalized.push({
            type: 'text',
            text: '[Tool returned an image, but the selected model does not support multimodal image input.]',
          });
        }
      }
    }
    if (normalized.length > 0) {
      return normalized;
    }
  }
  return [{ type: 'text', text: formatToolOutputText(output) }];
}

export function buildSeedAgentTools(
  descriptors: readonly DynamicAgentToolDescriptor[],
  policy: BuiltinAgentToolPolicy,
  invoke: DynamicAgentToolInvoker,
  options?: { supportsImageInput?: boolean; cwd?: string },
): ToolDefinition[] {
  const selected = filterToolsByPolicy(descriptors, policy);
  if (!selected.length) return [];

  const resolvedNames = selected.map(resolveToolName);
  assertUniqueToolNames(resolvedNames);
  const supportsImageInput = options?.supportsImageInput ?? true;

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
          ...(options?.cwd ? { cwd: options.cwd } : {}),
          signal,
        });
        return {
          content: normalizePluginToolOutput(output, supportsImageInput),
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

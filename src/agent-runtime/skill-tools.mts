import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  defineTool,
  truncateHead,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { SeedLocalClientCapabilityApproval } from '@motus-ai/seed-sdk';
import { Type } from 'typebox';
import type { CapabilityApprovalInput } from './capability-approval.mjs';
import type { BuiltinSkillRegistry, SkillSourceAttachment } from './skill-registry.mjs';

export const skillManagementPrompt =
  '与用户交谈时如涉及已安装或插件随附的可用 Skills，可按需使用 read_skill_resource 读取 <available_skills> 广告的绝对路径资源。';

export type SkillToolAttachmentSource =
  | SkillSourceAttachment
  | { kind: 'local'; path: string; workspace?: string };

export type CreateSkillToolsOptions = {
  authorizationId?: () => string;
  approve?: (input: CapabilityApprovalInput) => Promise<SeedLocalClientCapabilityApproval>;
  resolveAttachment?: (name: string) => Promise<SkillToolAttachmentSource | undefined>;
  onChanged?: () => Promise<void>;
};

function textWindow(body: string, offsetValue?: number, limitValue?: number) {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const offset = Math.max(1, Math.floor(offsetValue || 1));
  const limit = Math.min(DEFAULT_MAX_LINES, Math.max(1, Math.floor(limitValue || DEFAULT_MAX_LINES)));
  const selected = lines.slice(offset - 1, offset - 1 + limit);
  const measurement = truncateHead(selected.join('\n'), {
    maxBytes: DEFAULT_MAX_BYTES,
    maxLines: DEFAULT_MAX_LINES,
  });
  const consumedLines = measurement.truncated ? measurement.outputLines : selected.length;
  const nextOffset = offset - 1 + consumedLines < lines.length ? offset + consumedLines : null;
  const suffix = nextOffset ? `\n\n[More content available. Continue with offset ${nextOffset}.]` : '';
  return {
    text: `${measurement.content}${suffix}`,
    offset,
    nextOffset,
    truncated: measurement.truncated || nextOffset !== null,
  };
}

export function createSkillResourceTool(
  skills: BuiltinSkillRegistry,
  bundledSkillPaths: readonly string[] = [],
): ToolDefinition {
  const parameters = Type.Object({
    path: Type.String(),
    offset: Type.Optional(Type.Number({ minimum: 1 })),
    limit: Type.Optional(Type.Number({ minimum: 1, maximum: DEFAULT_MAX_LINES })),
  });
  return defineTool({
    name: 'read_skill_resource',
    label: 'Read Skill resource',
    description:
      'Read a text or image resource from an installed or plugin-bundled Skill. Use only an absolute resource path advertised in <available_skills>; use read_file for ordinary workspace files.',
    promptSnippet: 'Use read_skill_resource only for absolute paths inside advertised Skills.',
    parameters,
    executionMode: 'sequential',
    execute: async (_toolCallId, input) => {
      const args = input as { path?: unknown; offset?: number; limit?: number };
      const targetPath = typeof args.path === 'string' ? args.path : '';
      const resource = targetPath ? await skills.readAbsoluteResource(targetPath, bundledSkillPaths) : null;
      if (!resource) {
        throw new Error('The path is not an available Skill resource. Use read_file for a local workspace file.');
      }
      if (resource.kind === 'image') {
        return {
          content: [{ type: 'image' as const, data: resource.body.toString('base64'), mimeType: resource.mimeType }],
          details: { path: targetPath, bytes: resource.body.byteLength, source: 'agent-skill' } as Record<
            string,
            unknown
          >,
        };
      }
      const window = textWindow(resource.body, args.offset, args.limit);
      return {
        content: [{ type: 'text' as const, text: window.text }],
        details: {
          path: targetPath,
          bytes: Buffer.byteLength(resource.body),
          source: 'agent-skill',
          offset: window.offset,
          next_offset: window.nextOffset,
          truncated: window.truncated,
        } as Record<string, unknown>,
      };
    },
  });
}

export function createSkillsListTool(skills: BuiltinSkillRegistry): ToolDefinition {
  return defineTool({
    name: 'skills_list',
    label: 'List Skills',
    description: '列出当前已安装的 Skills。',
    parameters: Type.Object({ query: Type.Optional(Type.String()) }),
    executionMode: 'sequential',
    execute: async (_id, input) => {
      const query = (input.query || '').trim().toLocaleLowerCase();
      const items = (await skills.list())
        .filter(
          (skill) => !query || `${skill.id} ${skill.name} ${skill.description}`.toLocaleLowerCase().includes(query),
        )
        .slice(0, 200);
      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(items.map(({ content: _content, ...skill }) => skill)),
          },
        ],
        details: { count: items.length },
      };
    },
  });
}

export function createSkillTools(
  skills: BuiltinSkillRegistry,
  options?: CreateSkillToolsOptions,
): ToolDefinition[] {
  const list = createSkillsListTool(skills);
  const approve = options?.approve;
  if (!approve) return [list];

  const authorizationId = options.authorizationId ?? (() => '');
  const resolveAttachment = options.resolveAttachment ?? (async () => undefined);
  const onChanged = options.onChanged ?? (async () => undefined);

  const install = defineTool({
    name: 'skills_install',
    label: 'Install Skill',
    description:
      '将 Skill 持久安装到内置 Agent 私有存储。用户提供 GitHub 链接时使用 github；本轮附带 Skill 文件夹、Markdown、ZIP 或 .skill 时使用 attachment，name 填附件本身的准确名称（附带文件夹时填文件夹名，会保留其中的支持文件）。仅在用户直接给出完整 SKILL.md 文本时使用 inline。不要用 Shell 或包管理器安装。',
    parameters: Type.Object({
      source: Type.Union([
        Type.Object({ type: Type.Literal('github'), url: Type.String(), skill: Type.Optional(Type.String()) }),
        Type.Object({ type: Type.Literal('attachment'), name: Type.String(), skill: Type.Optional(Type.String()) }),
        Type.Object({ type: Type.Literal('inline'), id: Type.String(), content: Type.String() }),
      ]),
    }),
    executionMode: 'sequential',
    execute: async (_id, input, signal) => {
      const source = input.source;
      const displayArguments =
        source.type === 'github'
          ? { source: 'github', url: source.url, ...(source.skill ? { skill: source.skill } : {}) }
          : source.type === 'attachment'
            ? { source: 'attachment', name: source.name, ...(source.skill ? { skill: source.skill } : {}) }
            : { source: 'inline', id: source.id };
      await approve({
        providerPluginId: 'builtin.agent',
        capability: 'agent_harness',
        capabilityVersion: 1,
        capabilityLabel: 'Agent Harness',
        method: 'skills.install',
        methodLabel: '安装 Skill',
        displayName: { en_US: 'Install Skill', zh_Hans: '安装 Skill' },
        risk: 'write',
        arguments: input,
        displayArguments,
        authorizationId: authorizationId(),
        ...(signal ? { signal } : {}),
      });
      const skill =
        source.type === 'github'
          ? await skills.installGithub(source.url, source.skill)
          : source.type === 'attachment'
            ? await (async () => {
                const attachment = await resolveAttachment(source.name);
                if (!attachment) {
                  throw new Error(`No supported Skill attachment named "${source.name}" in the current message.`);
                }
                if (attachment.kind === 'local') {
                  return await skills.installLocalAttachment(
                    attachment.path,
                    source.name,
                    source.skill,
                    attachment.workspace,
                    signal,
                  );
                }
                return await skills.installAttachment(attachment, source.skill);
              })()
            : await skills.install(source.id, source.content);
      await onChanged();
      return {
        content: [{ type: 'text' as const, text: `Installed Skill ${skill.name} (${skill.id}).` }],
        details: { id: skill.id, name: skill.name, source: source.type },
      };
    },
  });

  const remove = defineTool({
    name: 'skills_remove',
    label: 'Remove Skill',
    description: '从内置 Agent 私有存储移除一个 Skill。用户表达卸载或删除 Skill 的意图时使用；此操作必须得到用户确认。',
    parameters: Type.Object({ id: Type.String() }),
    executionMode: 'sequential',
    execute: async (_id, input, signal) => {
      await approve({
        providerPluginId: 'builtin.agent',
        capability: 'agent_harness',
        capabilityVersion: 1,
        capabilityLabel: 'Agent Harness',
        method: 'skills.remove',
        methodLabel: '卸载 Skill',
        displayName: { en_US: 'Remove Skill', zh_Hans: '卸载 Skill' },
        risk: 'write',
        arguments: input,
        authorizationId: authorizationId(),
        ...(signal ? { signal } : {}),
      });
      await skills.remove(input.id);
      await onChanged();
      return {
        content: [{ type: 'text' as const, text: `Removed Skill ${input.id}.` }],
        details: { id: input.id },
      };
    },
  });

  return [list, install, remove];
}

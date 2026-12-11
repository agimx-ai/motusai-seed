import { defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { AgentAttachmentStore } from './attachments.mjs';

export const attachmentToolName = 'attachment_read';

export function createAttachmentTool(
  attachments: AgentAttachmentStore,
  authorizationId: () => string,
): ToolDefinition {
  return defineTool({
    name: attachmentToolName,
    label: 'Read temporary attachment',
    description:
      'Read a temporary text or image attachment using the exact opaque attachment_id supplied with a message. Do not guess a filesystem path. Other binary documents require a specialized document tool.',
    parameters: Type.Object(
      {
        attachment_id: Type.String({
          pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$',
        }),
        offset: Type.Optional(Type.Integer({ minimum: 1 })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 2000 })),
      },
      { additionalProperties: false },
    ),
    executionMode: 'sequential',
    execute: async (_toolCallId, args, signal) => {
      signal?.throwIfAborted();
      const result = await attachments.read(args, authorizationId());
      signal?.throwIfAborted();
      return {
        content: result.content.map((item) =>
          'data' in item
            ? { type: 'image' as const, data: item.data, mimeType: item.mime_type }
            : { type: 'text' as const, text: item.text },
        ),
        details: result.details,
      };
    },
  });
}

import type { ExtensionFactory } from '@earendil-works/pi-coding-agent';

export const TOOL_IMAGE_PROTOCOL = 'motusai-tool-image';
export const TOOL_IMAGE_REFERENCES_HEADER = '[motusai-tool-image references]';

export const ALLOWED_TOOL_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

export type ToolResultImageEntry = {
  data: string;
  mimeType: string;
};

const TOOL_IMAGE_DELIVERY_GUIDANCE = [
  '## Tool Image References (`motusai-tool-image:`)',
  '- When a tool result returns images, model context automatically appends exact references under `[motusai-tool-image references]` in the form `motusai-tool-image:<encodedToolCallId>/<imageIndex>`.',
  '- When an image directly supports or illustrates your final answer, cite it inline using standard Markdown image syntax: `![caption](motusai-tool-image:...)`.',
  '- Observation or intermediate inspection images that do not belong in the user-facing deliverable should stay in tool records without being embedded.',
  '- NEVER invent `motusai-tool-image:` references, output raw base64 `data:` URLs, or guess local file paths as Markdown images.',
].join('\n');

export function buildToolImageReference(toolCallId: string, imageIndex: number): string {
  return `${TOOL_IMAGE_PROTOCOL}:${encodeURIComponent(toolCallId)}/${imageIndex}`;
}

export function parseToolImageReference(uri: string): { toolCallId: string; imageIndex: number } | null {
  const prefix = `${TOOL_IMAGE_PROTOCOL}:`;
  if (typeof uri !== 'string' || !uri.startsWith(prefix)) return null;
  const rest = uri.slice(prefix.length);
  const slashIdx = rest.indexOf('/');
  if (slashIdx <= 0) return null;
  const encodedId = rest.slice(0, slashIdx);
  const indexStr = rest.slice(slashIdx + 1);
  if (!encodedId || !/^\d+$/.test(indexStr)) return null;
  let toolCallId: string;
  try {
    toolCallId = decodeURIComponent(encodedId);
  } catch {
    return null;
  }
  if (!toolCallId) return null;
  const imageIndex = Number(indexStr);
  if (!Number.isSafeInteger(imageIndex) || imageIndex < 0) return null;
  return { toolCallId, imageIndex };
}

export function extractToolResultImages(content: unknown): ToolResultImageEntry[] {
  if (!Array.isArray(content)) return [];
  const images: ToolResultImageEntry[] = [];
  for (const part of content) {
    if (!part || typeof part !== 'object') continue;
    const item = part as { type?: unknown; data?: unknown; mimeType?: unknown; mime_type?: unknown };
    if (item.type !== 'image' || typeof item.data !== 'string' || !item.data) continue;
    const rawMime = typeof item.mimeType === 'string' ? item.mimeType : typeof item.mime_type === 'string' ? item.mime_type : '';
    const mimeType = rawMime.trim().toLowerCase();
    if (!ALLOWED_TOOL_IMAGE_MIME_TYPES.has(mimeType)) continue;
    images.push({ data: item.data, mimeType });
  }
  return images;
}

export function createToolImageReferencesExtension(): ExtensionFactory {
  return (pi) => {
    pi.on('before_agent_start', (event) => {
      if (typeof event.systemPrompt === 'string' && event.systemPrompt.includes('`motusai-tool-image:`')) {
        return;
      }
      const basePrompt = typeof event.systemPrompt === 'string' ? event.systemPrompt : '';
      return {
        systemPrompt: basePrompt ? `${basePrompt}\n\n${TOOL_IMAGE_DELIVERY_GUIDANCE}` : TOOL_IMAGE_DELIVERY_GUIDANCE,
      };
    });

    pi.on('context', (event) => {
      if (!Array.isArray(event.messages) || event.messages.length === 0) return;
      let changed = false;

      const messages = event.messages.map((rawMsg) => {
        if (!rawMsg || typeof rawMsg !== 'object') return rawMsg;
        const msg = rawMsg as { role?: unknown; toolCallId?: unknown; content?: unknown };
        if (msg.role !== 'toolResult' || typeof msg.toolCallId !== 'string' || !msg.toolCallId) return rawMsg;
        if (!Array.isArray(msg.content)) return rawMsg;

        const alreadyAnnotated = msg.content.some(
          (part) =>
            part &&
            typeof part === 'object' &&
            (part as { type?: unknown }).type === 'text' &&
            typeof (part as { text?: unknown }).text === 'string' &&
            (part as { text: string }).text.startsWith(TOOL_IMAGE_REFERENCES_HEADER),
        );
        if (alreadyAnnotated) return rawMsg;

        const images = extractToolResultImages(msg.content);
        if (images.length === 0) return rawMsg;

        const lines = images.map(
          (_img, idx) => `- Image ${idx}: ${buildToolImageReference(msg.toolCallId as string, idx)}`,
        );
        changed = true;
        return {
          ...msg,
          content: [
            ...msg.content,
            {
              type: 'text' as const,
              text: `${TOOL_IMAGE_REFERENCES_HEADER}\n${lines.join('\n')}`,
            },
          ],
        };
      });

      return changed ? { messages: messages as typeof event.messages } : undefined;
    });
  };
}

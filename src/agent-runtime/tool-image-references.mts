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
  '- IMPORTANT: Tool call cards in the UI are collapsed by default and tool images inside tool records are NEVER automatically shown to the user. The user can ONLY see an image if you embed it in your reply text using standard Markdown image syntax: `![caption](motusai-tool-image:...)`.',
  '- When an image is needed by the user (e.g., login QR codes, verification codes, key screenshots, charts) or directly supports your final answer, you MUST cite it inline with `![caption](motusai-tool-image:...)`. NEVER claim an image or QR code was "sent above" or "shown above" without embedding the Markdown image in your reply.',
  '- Observation or intermediate inspection images that the user does not need to see should stay in tool records without being embedded.',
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

const TEXT_ONLY_IMAGE_PLACEHOLDER =
  '[Tool returned an image, but the selected model does not support multimodal image input. You cannot inspect its pixels, but you can still show it to the user via its exact motusai-tool-image: reference below.]';

export function createToolImageReferencesExtension(options?: {
  supportsImageInput?: boolean | (() => boolean);
}): ExtensionFactory {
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
      const modelSupportsImages =
        typeof options?.supportsImageInput === 'function'
          ? options.supportsImageInput()
          : (options?.supportsImageInput ?? true);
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
        const images = extractToolResultImages(msg.content);
        const hasRawImages = msg.content.some(
          (part) => part && typeof part === 'object' && (part as { type?: unknown }).type === 'image',
        );
        if (images.length === 0 && (modelSupportsImages || !hasRawImages)) return rawMsg;
        if (alreadyAnnotated && (modelSupportsImages || !hasRawImages)) return rawMsg;

        const baseContent = modelSupportsImages
          ? msg.content
          : msg.content.map((part) =>
              part && typeof part === 'object' && (part as { type?: unknown }).type === 'image'
                ? { type: 'text' as const, text: TEXT_ONLY_IMAGE_PLACEHOLDER }
                : part,
            );
        const lines = images.map(
          (_img, idx) => `- Image ${idx}: ${buildToolImageReference(msg.toolCallId as string, idx)}`,
        );
        const nextContent =
          alreadyAnnotated || images.length === 0
            ? baseContent
            : [
                ...baseContent,
                {
                  type: 'text' as const,
                  text: `${TOOL_IMAGE_REFERENCES_HEADER}\n${lines.join('\n')}`,
                },
              ];
        changed = true;
        return {
          ...msg,
          content: nextContent,
        };
      });

      return changed ? { messages: messages as typeof event.messages } : undefined;
    });
  };
}

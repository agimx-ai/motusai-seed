import { createHash } from 'node:crypto';
import {
  formatDimensionNote,
  resizeImage,
  type ExtensionFactory,
  type ResizedImage,
} from '@earendil-works/pi-coding-agent';

/** Prepare only Pi's model-facing view; durable results and exact image references remain original. */
export const toolImagePreviews: ExtensionFactory = (pi) => {
  const previews = new Map<string, Promise<ResizedImage | null>>();
  pi.on('context', async (event) => {
    const messages = [];
    for (const message of event.messages) {
      if (message.role !== 'toolResult' || !message.content.some((part) => part.type === 'image')) {
        messages.push(message);
        continue;
      }
      const content: typeof message.content = [];
      let imageIndex = 0;
      for (const part of message.content) {
        if (part.type !== 'image') {
          content.push(part);
          continue;
        }
        const index = imageIndex++;
        const key = createHash('sha256').update(part.mimeType).update(part.data).digest('hex');
        let pending = previews.get(key);
        if (!pending) {
          pending = resizeImage(Buffer.from(part.data, 'base64'), part.mimeType).catch(() => null);
          previews.set(key, pending);
          while (previews.size > 8) previews.delete(previews.keys().next().value!);
        }
        const preview = await pending;
        if (!preview) {
          content.push({
            type: 'text',
            text: `[Tool image ${index} omitted from model input: it could not be prepared within inline image limits. The original tool image and any saved file remain available; do not claim to have inspected this image.]`,
          });
          continue;
        }
        content.push({ ...part, data: preview.data, mimeType: preview.mimeType });
        const note = formatDimensionNote(preview);
        if (note) content.push({ type: 'text', text: note });
      }
      messages.push({ ...message, content });
    }
    return { messages };
  });
};

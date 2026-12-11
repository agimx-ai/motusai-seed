import { crc32, deflateSync } from 'node:zlib';
import { resizeImage } from '@earendil-works/pi-coding-agent';
import { describe, expect, it } from 'vitest';
import { toolImagePreviews } from './tool-image-previews.mjs';
import { createToolImageReferencesExtension } from './tool-image-references.mjs';

function tallPng(width = 64, height = 10000) {
  const chunk = (type: string, bytes: Buffer) => {
    const data = Buffer.concat([Buffer.from(type), bytes]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(bytes.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(data));
    return Buffer.concat([length, data, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((width * 3 + 1) * height))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('tool image previews extension', () => {
  it('bounds a tall image while preserving durable original bytes and motusai-tool-image references', async () => {
    const contexts: Array<(event: any) => any> = [];
    const pi = {
      on(event: string, handler: any) {
        if (event === 'context') contexts.push(handler);
      },
    } as any;
    createToolImageReferencesExtension({ supportsImageInput: () => true })(pi);
    toolImagePreviews(pi);

    const original = {
      role: 'toolResult',
      toolCallId: 'long-image',
      toolName: 'read_image',
      timestamp: 1,
      content: [
        { type: 'text', text: 'Original metadata' },
        { type: 'image', data: tallPng().toString('base64'), mimeType: 'image/png' },
      ],
      details: { path: 'original.png', sha256: 'original' },
    };
    const untouched = structuredClone(original);

    const prepare = async () => {
      let messages = [original];
      for (const handler of contexts) {
        messages = (await handler({ messages })).messages;
      }
      return messages;
    };

    const result = await prepare();
    expect(original).toEqual(untouched);
    expect(result[0].details).toEqual(original.details);
    const image: any = result[0].content.find((part: any) => part.type === 'image');
    expect(image.data).not.toBe(original.content[1].data);
    const dimensions = await resizeImage(Buffer.from(image.data, 'base64'), image.mimeType);
    expect(dimensions?.wasResized).toBe(false);
    expect(dimensions?.width).toBeLessThanOrEqual(2000);
    expect(dimensions?.height).toBeLessThanOrEqual(2000);
    expect(JSON.stringify(result)).toContain('original 64x10000');
    expect(JSON.stringify(result)).toContain('motusai-tool-image:long-image/0');
  });

  it('leaves text-only messages and invalid-resize omissions handled gracefully', async () => {
    let handler!: (event: any) => any;
    toolImagePreviews({
      on(_event: string, callback: any) {
        handler = callback;
      },
    } as any);

    const ordinary = {
      role: 'toolResult',
      toolCallId: 'small',
      toolName: 'read_image',
      timestamp: 1,
      content: [{ type: 'image', mimeType: 'image/png', data: tallPng(1, 1).toString('base64') }],
    };
    const user = { role: 'user', content: 'Read the image', timestamp: 1 };
    const result = await handler({ messages: [user, ordinary] });
    expect(result.messages).toEqual([user, ordinary]);
  });
});

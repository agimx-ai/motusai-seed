import { describe, expect, it } from 'vitest';
import {
  PreviewAnnotationExtension,
  normalizePreviewAnnotations,
  previewAnnotationMessageType,
} from './preview-annotations.mjs';

describe('preview annotations v3', () => {
  it('validates and preserves full v3 text, visual bounds, selectors, and canvas objects', () => {
    const normalized = normalizePreviewAnnotations([
      {
        id: 'ann-text',
        path: 'notes/plan.md',
        file_name: 'plan.md',
        file_mtime: 1234,
        view_type: 'markdown',
        comment: 'Tighten this',
        target: {
          type: 'text',
          text: 'draft line',
          source_range: { from: { line: 2, ch: 0 }, to: { line: 2, ch: 10 } },
        },
      },
      {
        id: 'ann-canvas',
        path: 'boards/arch.canvas',
        file_name: 'arch.canvas',
        file_mtime: 5678,
        view_type: 'canvas',
        comment: 'Rename node',
        target: {
          type: 'objects',
          bounds: { x: 0.1, y: 0.2, width: 0.3, height: 0.4 },
          bounds_space: 'preview',
          selector: '.canvas-node',
          frame_selectors: ['iframe.preview'],
          objects: [{ id: 'node-1', kind: 'text', text: 'API' }],
        },
      },
    ]);

    expect(normalized).toHaveLength(2);
    expect(normalized[0]?.target).toMatchObject({
      type: 'text',
      source_range: { from: { line: 2, ch: 0 }, to: { line: 2, ch: 10 } },
    });
    expect(normalized[1]?.target).toMatchObject({
      type: 'objects',
      bounds_space: 'preview',
      selector: '.canvas-node',
      frame_selectors: ['iframe.preview'],
      objects: [{ id: 'node-1', kind: 'text', text: 'API' }],
    });
  });

  it('rejects non-workspace paths and injects custom message once per turn', () => {
    expect(() =>
      normalizePreviewAnnotations([
        {
          id: 'bad',
          path: '../secret.md',
          file_name: 'secret.md',
          file_mtime: 1,
          view_type: 'markdown',
          comment: 'bad',
          target: { type: 'text', text: 'x' },
        },
      ]),
    ).toThrow(/workspace-relative/);

    const ext = new PreviewAnnotationExtension();
    const handlers = new Map<string, () => any>();
    ext.factory({
      on(event: string, fn: () => any) {
        handlers.set(event, fn);
      },
    } as any);

    const parsed = normalizePreviewAnnotations([
      {
        id: 'a1',
        path: 'note.md',
        file_name: 'note.md',
        file_mtime: 1,
        view_type: 'markdown',
        comment: '',
        target: { type: 'text', text: 'hello' },
      },
    ]);
    ext.begin(parsed);
    const first = handlers.get('before_agent_start')?.();
    expect(first?.message?.customType).toBe(previewAnnotationMessageType);
    expect(first?.message?.details).toEqual({ version: 1, annotations: parsed });
    expect(handlers.get('before_agent_start')?.()).toBeUndefined();
  });
});

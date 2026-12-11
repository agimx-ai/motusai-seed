export const previewAnnotationMessageType = 'motusai.preview-annotations.v1';

export type PreviewAnnotation = {
  id: string;
  path: string;
  file_name: string;
  file_mtime: number;
  view_type: string;
  comment: string;
  target: {
    selector?: string;
    frame_selectors?: string[];
    bounds_space?: 'preview' | 'element' | 'scroll-content';
    text?: string;
    tag?: string;
    elements?: Array<{ selector: string; text?: string; tag?: string }>;
    objects?: Array<{ id: string; kind: string; text?: string }>;
  } & (
    | {
        type: 'text';
        text: string;
        source_range?: { from: { line: number; ch: number }; to: { line: number; ch: number } };
      }
    | {
        type: 'element' | 'elements' | 'point' | 'region' | 'object' | 'objects';
        bounds: { x: number; y: number; width: number; height: number };
      }
  );
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid preview annotation.');
  return value as Record<string, unknown>;
}

function cleanString(value: unknown, max: number, required = false): string {
  if (value === undefined && !required) return '';
  if (
    typeof value !== 'string' ||
    value.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value) ||
    (required && !value.trim())
  ) {
    throw new Error('Invalid preview annotation text.');
  }
  return value;
}

/** Selected preview excerpts only; never file bodies, executable HTML, or arbitrary metadata. */
export function normalizePreviewAnnotations(value: unknown): PreviewAnnotation[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20 || JSON.stringify(value).length > 100_000) {
    throw new Error('Too many preview annotations.');
  }
  const ids = new Set<string>();
  return value.map((item) => {
    const source = record(item);
    const id = cleanString(source.id, 128, true);
    if (ids.has(id)) throw new Error('Duplicate preview annotation ID.');
    ids.add(id);
    const path = cleanString(source.path, 2048, true);
    if (
      path.startsWith('/') ||
      /^[a-zA-Z]:/.test(path) ||
      path.includes('\\') ||
      path.split('/').some((part) => !part || part === '.' || part === '..')
    ) {
      throw new Error('Preview annotation path must be workspace-relative.');
    }
    if (typeof source.file_mtime !== 'number' || !Number.isFinite(source.file_mtime) || source.file_mtime < 0) {
      throw new Error('Invalid preview annotation revision.');
    }
    const target = record(source.target);
    const common = {
      id,
      path,
      file_mtime: source.file_mtime,
      file_name: cleanString(source.file_name, 255, true),
      view_type: cleanString(source.view_type, 80, true),
      comment: cleanString(source.comment, 2000, target.type !== 'text').trim(),
    };
    if (target.type === 'text') {
      const text = cleanString(target.text, 2000, true);
      let sourceRange: { from: { line: number; ch: number }; to: { line: number; ch: number } } | undefined;
      if (target.source_range !== undefined) {
        const range = record(target.source_range);
        const position = (posValue: unknown) => {
          const point = record(posValue);
          for (const key of ['line', 'ch']) {
            if (!Number.isSafeInteger(point[key]) || Number(point[key]) < 0) {
              throw new Error('Invalid text selection source range.');
            }
          }
          return { line: Number(point.line), ch: Number(point.ch) };
        };
        sourceRange = { from: position(range.from), to: position(range.to) };
        if (
          sourceRange.from.line > sourceRange.to.line ||
          (sourceRange.from.line === sourceRange.to.line && sourceRange.from.ch >= sourceRange.to.ch)
        ) {
          throw new Error('Invalid text selection source range.');
        }
      }
      return { ...common, target: { type: 'text', text, ...(sourceRange ? { source_range: sourceRange } : {}) } };
    }
    if (!['element', 'elements', 'point', 'region', 'object', 'objects'].includes(String(target.type))) {
      throw new Error('Invalid preview annotation target.');
    }
    const bounds = record(target.bounds);
    for (const key of ['x', 'y', 'width', 'height']) {
      if (
        typeof bounds[key] !== 'number' ||
        !Number.isFinite(bounds[key]) ||
        bounds[key] < 0 ||
        bounds[key] > 1
      ) {
        throw new Error('Invalid preview annotation bounds.');
      }
    }
    if (Number(bounds.x) + Number(bounds.width) > 1.000001 || Number(bounds.y) + Number(bounds.height) > 1.000001) {
      throw new Error('Invalid preview annotation bounds.');
    }
    const selector = cleanString(target.selector, 1500);
    if (
      target.bounds_space !== undefined &&
      !['preview', 'element', 'scroll-content'].includes(String(target.bounds_space))
    ) {
      throw new Error('Invalid preview annotation coordinate space.');
    }
    const text = cleanString(target.text, 2000);
    const tag = cleanString(target.tag, 80);
    if (
      target.frame_selectors !== undefined &&
      (!Array.isArray(target.frame_selectors) || target.frame_selectors.length > 4)
    ) {
      throw new Error('Invalid preview annotation frames.');
    }
    const frames = (target.frame_selectors as unknown[] | undefined)?.map((frame) => cleanString(frame, 1500, true));
    if (target.elements !== undefined && (!Array.isArray(target.elements) || target.elements.length > 20)) {
      throw new Error('Invalid preview annotation elements.');
    }
    const elements = (target.elements as unknown[] | undefined)?.map((element) => {
      const entry = record(element);
      return {
        selector: cleanString(entry.selector, 1500, true),
        text: cleanString(entry.text, 200),
        tag: cleanString(entry.tag, 80),
      };
    });
    let objects: Array<{ id: string; kind: string; text?: string }> | undefined;
    if (target.type === 'object' || target.type === 'objects') {
      if (
        !Array.isArray(target.objects) ||
        !target.objects.length ||
        target.objects.length > 20 ||
        (target.type === 'object' && target.objects.length !== 1)
      ) {
        throw new Error('Invalid preview objects.');
      }
      objects = target.objects.map((entryValue) => {
        const object = record(entryValue);
        const objText = cleanString(object.text, 200);
        return {
          id: cleanString(object.id, 128, true),
          kind: cleanString(object.kind, 80, true),
          ...(objText ? { text: objText } : {}),
        };
      });
      if (new Set(objects.map((object) => object.id)).size !== objects.length) {
        throw new Error('Duplicate preview object ID.');
      }
    }
    return {
      ...common,
      target: {
        type: target.type as 'element' | 'elements' | 'point' | 'region' | 'object' | 'objects',
        bounds: {
          x: Number(bounds.x),
          y: Number(bounds.y),
          width: Number(bounds.width),
          height: Number(bounds.height),
        },
        ...(selector ? { selector } : {}),
        ...(text ? { text } : {}),
        ...(tag ? { tag } : {}),
        ...(target.bounds_space
          ? { bounds_space: target.bounds_space as PreviewAnnotation['target']['bounds_space'] }
          : {}),
        ...(frames?.length ? { frame_selectors: frames } : {}),
        ...(elements?.length ? { elements } : {}),
        ...(objects ? { objects } : {}),
      },
    };
  });
}

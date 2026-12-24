import type { FileUIPart } from 'ai';
import type { TFunction } from 'i18next';
import type { BuiltinAgentModelSummary } from '../../../shared/agent-runtime';
import type { WorkbenchBuildAttachment } from '../../../shared/contracts';
import { hasInlineDatasetToken } from './workbench-mentions';

export const MAX_IMAGE_EDGE_PX = 1600;
export const MAX_TEXT_CHARS = 24_000;
const CARD_PREVIEW_MAX_BYTES = 512 * 1024;
const CARD_IMAGE_PREVIEW_MAX_BYTES = 4 * 1024 * 1024;

export function resolveActiveAgentModel(
  models: BuiltinAgentModelSummary[],
  selectedModelId: string,
): BuiltinAgentModelSummary | undefined {
  if (models.length === 0) return undefined;
  const trimmed = selectedModelId.trim();
  if (trimmed) {
    const exact = models.find((m) => m.id === trimmed || m.name === trimmed);
    if (exact) return exact;
  }
  return models.find((m) => m.is_default) ?? models[0];
}

export function modelSupportsImageInput(model: BuiltinAgentModelSummary | undefined): boolean {
  if (!model?.input_modalities) return true;
  return model.input_modalities.includes('image');
}

export function attachmentsToFileUIParts(attachments?: WorkbenchBuildAttachment[]): FileUIPart[] {
  if (!attachments?.length) return [];
  const files: FileUIPart[] = [];
  for (const item of attachments) {
    if (item.kind !== 'image') continue;
    files.push({
      type: 'file',
      mediaType: item.mimeType,
      filename: item.name,
      url: `data:${item.mimeType};base64,${item.data}`,
    });
  }
  return files;
}

export function parsePromptAttachmentsDisplay(rawText: string): {
  text: string;
  attachedFileNames: string[];
} {
  let cleaned = rawText;
  const attachedFileNames: string[] = [];

  cleaned = cleaned.replace(/\n*<workbench_turn_state>[\s\S]*?<\/workbench_turn_state>\n*/g, '\n');

  cleaned = cleaned.replace(/\n*\[Attached inline vision images:[^\]]*\]\n*/g, '\n');

  cleaned = cleaned.replace(/\n*\[Attached reference images:\s*([^\]]+)\]\n*/g, (_, list: string) => {
    for (const name of list.split(',')) {
      const trimmed = name.trim();
      if (trimmed) attachedFileNames.push(trimmed);
    }
    return '\n';
  });

  cleaned = cleaned.replace(
    /\n*\[Attached reference files\]\n([\s\S]*?)(?=\n*\[(?:Attached workspace files|Referenced live enterprise datasets|Referenced enterprise shared collections|Referenced workbenches|Referenced external resources)|$)/,
    (_, block: string) => {
      const nameRe = /<attached_file name="([^"]*)">/g;
      let match: RegExpExecArray | null;
      while ((match = nameRe.exec(block)) !== null) {
        if (match[1]) attachedFileNames.push(match[1]);
      }
      return '';
    },
  );

  cleaned = cleaned.replace(
    /\n*\[Attached local files[^\]]*\]\n([\s\S]*?)(?=\n*\[(?:Referenced live enterprise datasets|Referenced enterprise shared collections|Referenced workbenches|Referenced external resources)|$)/,
    (_, block: string) => {
      const nameRe = /name="([^"]*)"/g;
      let match: RegExpExecArray | null;
      while ((match = nameRe.exec(block)) !== null) {
        if (match[1]) attachedFileNames.push(match[1]);
      }
      return '';
    },
  );

  cleaned = cleaned.replace(
    /\n*\[Attached workspace files[^\]]*\]\n([\s\S]*?)(?=\n*\[(?:Referenced live enterprise datasets|Referenced enterprise shared collections|Referenced workbenches|Referenced external resources)|$)/,
    (_, block: string) => {
      const nameRe = /name="([^"]*)"/g;
      let match: RegExpExecArray | null;
      while ((match = nameRe.exec(block)) !== null) {
        if (match[1]) attachedFileNames.push(match[1]);
      }
      return '';
    },
  );

  const inlineDatasetMentionPresent = hasInlineDatasetToken(cleaned);

  cleaned = cleaned.replace(
    /\n*\[Referenced live enterprise datasets[^\]]*\]\n([\s\S]*?)(?=\n*\[(?:Referenced enterprise shared collections|Referenced workbenches|Referenced external resources)|$)/,
    (_, block: string) => {
      if (!inlineDatasetMentionPresent) {
        const nameRe = /name="([^"]*)"/g;
        let match: RegExpExecArray | null;
        while ((match = nameRe.exec(block)) !== null) {
          if (match[1]) attachedFileNames.push(match[1]);
        }
      }
      return '';
    },
  );

  cleaned = cleaned.replace(
    /\n*\[Referenced enterprise shared collections[^\]]*\]\n([\s\S]*?)(?=\n*\[(?:Referenced workbenches|Referenced external resources)|$)/,
    (_, block: string) => {
      if (!inlineDatasetMentionPresent) {
        const nameRe = /name="([^"]*)"/g;
        let match: RegExpExecArray | null;
        while ((match = nameRe.exec(block)) !== null) {
          if (match[1]) attachedFileNames.push(match[1]);
        }
      }
      return '';
    },
  );

  cleaned = cleaned.replace(
    /\n*\[Referenced workbenches[^\]]*\]\n([\s\S]*?)(?=\n*\[Referenced external resources|$)/,
    '',
  );

  cleaned = cleaned.replace(/\n*\[Referenced external resources[^\]]*\]\n([\s\S]*)$/, '');

  return {
    text: cleaned.trim(),
    attachedFileNames,
  };
}

export type WorkbenchAttachmentDraft = {
  id: string;
  attachment: Exclude<WorkbenchBuildAttachment, { kind: 'dataset' | 'workbench' | 'resource' }>;
  previewUrl?: string;
  previewText?: string;
};

const SUPPORTED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const TEXT_EXTENSIONS = new Set([
  '.svg',
  '.csv',
  '.tsv',
  '.json',
  '.jsonl',
  '.md',
  '.markdown',
  '.txt',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.less',
  '.xml',
  '.yaml',
  '.yml',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.sql',
  '.sh',
  '.bash',
  '.zsh',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.swift',
  '.c',
  '.cpp',
  '.h',
  '.hpp',
  '.rb',
  '.php',
  '.toml',
  '.ini',
  '.conf',
  '.env',
  '.prisma',
  '.graphql',
  '.vue',
  '.svelte',
  '.log',
]);

export function resolveLocalFilePath(file: File): string {
  try {
    return window.motusWindow?.getPathForFile?.(file) || '';
  } catch {
    return '';
  }
}

export function isSeedAppFile(file: Pick<File, 'name'>): boolean {
  return file.name.trim().toLowerCase().endsWith('.seedapp');
}

export function findSeedAppFileInList(files: FileList | readonly File[] | null | undefined): File | null {
  for (const file of Array.from(files ?? [])) {
    if (isSeedAppFile(file)) {
      return file;
    }
  }
  return null;
}

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Invalid image data'));
    img.src = dataUrl;
  });
}

async function encodeImageAttachment(file: File): Promise<{
  attachment: Extract<WorkbenchBuildAttachment, { kind: 'image' }>;
  previewUrl: string;
}> {
  const rawMime = file.type.toLowerCase();
  const mimeType: Extract<WorkbenchBuildAttachment, { kind: 'image' }>['mimeType'] =
    rawMime === 'image/png' || rawMime === 'image/jpeg' || rawMime === 'image/webp' || rawMime === 'image/gif'
      ? rawMime
      : 'image/png';

  const rawDataUrl = await readFileAsDataUrl(file);
  const commaIdx = rawDataUrl.indexOf(',');
  const rawBase64 = commaIdx >= 0 ? rawDataUrl.slice(commaIdx + 1) : rawDataUrl;

  // Keep GIFs or compact images as-is; downscale oversized high-DPI screenshots safely via offscreen canvas.
  if (mimeType === 'image/gif' || (file.size <= 1_400_000 && rawBase64.length <= 2_000_000)) {
    return {
      attachment: {
        kind: 'image',
        name: file.name || 'image.png',
        mimeType,
        data: rawBase64,
        size: file.size,
      },
      previewUrl: rawDataUrl,
    };
  }

  try {
    const img = await loadImage(rawDataUrl);
    const scale = Math.min(1, MAX_IMAGE_EDGE_PX / Math.max(1, img.naturalWidth, img.naturalHeight));
    const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
    const targetH = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, targetW, targetH);
      const outMime = mimeType === 'image/png' && rawBase64.length <= 3_500_000 ? 'image/png' : 'image/jpeg';
      const encodedUrl = canvas.toDataURL(outMime, 0.86);
      const outBase64 = encodedUrl.slice(encodedUrl.indexOf(',') + 1);
      if (outBase64.length <= 5_800_000) {
        return {
          attachment: {
            kind: 'image',
            name: file.name || 'image.jpg',
            mimeType: outMime,
            data: outBase64,
            size: file.size,
          },
          previewUrl: encodedUrl,
        };
      }
    }
  } catch {
    // Fall back to raw data if within IPC cap
  }

  return {
    attachment: {
      kind: 'image',
      name: file.name || 'image.png',
      mimeType,
      data: rawBase64.slice(0, 5_800_000),
      size: file.size,
    },
    previewUrl: rawDataUrl,
  };
}

export async function readWorkbenchAttachmentsFromFiles(
  fileList: FileList | File[],
  options?: { allowImages?: boolean; modelName?: string; t?: TFunction },
): Promise<{ items: WorkbenchAttachmentDraft[]; warnings: string[] }> {
  const tr = options?.t;
  const files = Array.from(fileList);
  const items: WorkbenchAttachmentDraft[] = [];
  const warnings: string[] = [];

  for (const file of files) {
    const mime = file.type.toLowerCase();
    const ext = getFileExtension(file.name);
    const filePath = resolveLocalFilePath(file);
    const makeId = () => `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    if (SUPPORTED_IMAGE_MIMES.has(mime) || IMAGE_EXTENSIONS.has(ext)) {
      if (options?.allowImages !== false) {
        const encoded = await encodeImageAttachment(file);
        items.push({
          id: makeId(),
          attachment: {
            ...encoded.attachment,
            ...(filePath ? { path: filePath } : {}),
          },
          previewUrl: encoded.previewUrl,
        });
        continue;
      }
      if (filePath) {
        const previewUrl =
          file.size <= CARD_IMAGE_PREVIEW_MAX_BYTES ? await readFileAsDataUrl(file).catch(() => undefined) : undefined;
        items.push({
          id: makeId(),
          attachment: {
            kind: 'local_file',
            path: filePath,
            name: file.name || 'image',
            mimeType: mime || 'application/octet-stream',
            size: file.size,
          },
          ...(previewUrl ? { previewUrl } : {}),
        });
        continue;
      }
      const modelLabel = options?.modelName || tr?.('workbench.builder.defaultModel', '默认模型') || '默认模型';
      warnings.push(
        tr
          ? tr('workbench.attachment.imageUnsupported', {
              model: modelLabel,
              defaultValue: `当前模型「${modelLabel}」不支持图片多模态输入，请切换支持视觉的模型。`,
            })
          : `当前模型「${modelLabel}」不支持图片多模态输入，请切换支持视觉的模型。`,
      );
      continue;
    }

    const isTextLike =
      mime.startsWith('text/') || mime === 'application/json' || mime === 'image/svg+xml' || TEXT_EXTENSIONS.has(ext);
    const isSvg = mime === 'image/svg+xml' || ext === '.svg';

    if (filePath) {
      let previewText: string | undefined;
      let svgPreviewUrl: string | undefined;
      if (isTextLike && file.size > 0 && file.size <= CARD_PREVIEW_MAX_BYTES) {
        try {
          const trimmed = (await file.text()).trim();
          if (trimmed) {
            previewText = trimmed.slice(0, 600);
            if (isSvg && trimmed.includes('<svg')) {
              svgPreviewUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
            }
          }
        } catch {
          // Best-effort thumbnail generation only; path reference still succeeds.
        }
      }
      items.push({
        id: makeId(),
        attachment: {
          kind: 'local_file',
          path: filePath,
          name: file.name || 'attachment',
          mimeType: mime || 'application/octet-stream',
          size: file.size,
        },
        ...(svgPreviewUrl ? { previewUrl: svgPreviewUrl } : {}),
        ...(previewText ? { previewText } : {}),
      });
      continue;
    }

    if (isTextLike) {
      const rawText = await file.text();
      const trimmed = rawText.trim();
      if (!trimmed) {
        warnings.push(
          tr
            ? tr('workbench.attachment.emptyFileSkipped', {
                name: file.name,
                defaultValue: `「${file.name}」内容为空，已跳过`,
              })
            : `「${file.name}」内容为空，已跳过`,
        );
        continue;
      }
      const svgPreviewUrl =
        isSvg && trimmed.includes('<svg') && trimmed.length <= 2_000_000
          ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`
          : undefined;
      const content =
        trimmed.length > MAX_TEXT_CHARS
          ? `${trimmed.slice(0, MAX_TEXT_CHARS)}\n... [truncated after ${MAX_TEXT_CHARS} chars]`
          : trimmed;
      items.push({
        id: makeId(),
        attachment: {
          kind: 'text',
          name: file.name || 'reference.txt',
          mimeType: mime || 'text/plain',
          content,
          size: file.size,
        },
        ...(svgPreviewUrl ? { previewUrl: svgPreviewUrl } : {}),
        previewText: trimmed.slice(0, 600),
      });
      continue;
    }

    warnings.push(
      tr
        ? tr('workbench.attachment.missingLocalPath', {
            name: file.name,
            defaultValue: `未能获取「${file.name}」的本地文件路径，请从本地磁盘拖入或选择该文件。`,
          })
        : `未能获取「${file.name}」的本地文件路径，请从本地磁盘拖入或选择该文件。`,
    );
  }

  return { items, warnings };
}

/**
 * Returns true when a browser drag event carries OS or local files (ignoring plain text/DOM drags).
 */
export function isFileDragEvent(dataTransfer: DataTransfer | null | undefined): boolean {
  if (!dataTransfer) return false;
  const types = Array.from(dataTransfer.types ?? []);
  return types.includes('Files') || (dataTransfer.files?.length ?? 0) > 0;
}

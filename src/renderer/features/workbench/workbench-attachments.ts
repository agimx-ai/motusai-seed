import type { FileUIPart } from 'ai';
import type { BuiltinAgentModelSummary } from '../../../shared/agent-runtime';
import type { WorkbenchBuildAttachment } from '../../../shared/contracts';

export const MAX_WORKBENCH_ATTACHMENTS = 4;
export const MAX_IMAGE_EDGE_PX = 1600;
export const MAX_TEXT_CHARS = 24_000;
export const WORKBENCH_TEXT_ATTACHMENT_ACCEPT = '.svg,.csv,.tsv,.json,.md,.markdown,.txt,.html,.css';
export const WORKBENCH_ATTACHMENT_ACCEPT = `image/png,image/jpeg,image/webp,image/gif,${WORKBENCH_TEXT_ATTACHMENT_ACCEPT}`;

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

  cleaned = cleaned.replace(/\n*\[Attached reference images:\s*([^\]]+)\]\n*/g, (_, list: string) => {
    for (const name of list.split(',')) {
      const trimmed = name.trim();
      if (trimmed) attachedFileNames.push(trimmed);
    }
    return '\n';
  });

  cleaned = cleaned.replace(
    /\n*\[Attached reference files\]\n([\s\S]*)$/,
    (_, block: string) => {
      const nameRe = /<attached_file name="([^"]*)">/g;
      let match: RegExpExecArray | null;
      while ((match = nameRe.exec(block)) !== null) {
        if (match[1]) attachedFileNames.push(match[1]);
      }
      return '';
    },
  );

  return {
    text: cleaned.trim(),
    attachedFileNames,
  };
}

export type WorkbenchAttachmentDraft = {
  id: string;
  attachment: WorkbenchBuildAttachment;
  previewUrl?: string;
};

const SUPPORTED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const TEXT_EXTENSIONS = new Set(['.svg', '.csv', '.tsv', '.json', '.md', '.markdown', '.txt', '.html', '.css', '.xml', '.yaml', '.yml']);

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
  existingCount: number,
  options?: { allowImages?: boolean; modelName?: string },
): Promise<{ items: WorkbenchAttachmentDraft[]; warnings: string[] }> {
  const files = Array.from(fileList);
  const items: WorkbenchAttachmentDraft[] = [];
  const warnings: string[] = [];
  let remaining = Math.max(0, MAX_WORKBENCH_ATTACHMENTS - existingCount);

  for (const file of files) {
    if (remaining <= 0) {
      warnings.push(`最多可同时附加 ${MAX_WORKBENCH_ATTACHMENTS} 个参考文件`);
      break;
    }

    const mime = file.type.toLowerCase();
    const ext = getFileExtension(file.name);

    if (SUPPORTED_IMAGE_MIMES.has(mime)) {
      if (options?.allowImages === false) {
        warnings.push(
          `当前模型「${options.modelName || '默认模型'}」不支持图片输入，已跳过「${file.name}」。请切换支持视觉的模型，或上传文本/数据文件。`,
        );
        continue;
      }
      const encoded = await encodeImageAttachment(file);
      items.push({
        id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        attachment: encoded.attachment,
        previewUrl: encoded.previewUrl,
      });
      remaining -= 1;
      continue;
    }

    if (mime.startsWith('text/') || mime === 'application/json' || mime === 'image/svg+xml' || TEXT_EXTENSIONS.has(ext)) {
      const rawText = await file.text();
      const trimmed = rawText.trim();
      if (!trimmed) {
        warnings.push(`「${file.name}」内容为空，已跳过`);
        continue;
      }
      const content =
        trimmed.length > MAX_TEXT_CHARS
          ? `${trimmed.slice(0, MAX_TEXT_CHARS)}\n... [truncated after ${MAX_TEXT_CHARS} chars]`
          : trimmed;
      items.push({
        id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        attachment: {
          kind: 'text',
          name: file.name || 'reference.txt',
          mimeType: mime || 'text/plain',
          content,
          size: file.size,
        },
      });
      remaining -= 1;
      continue;
    }

    warnings.push(`暂不支持「${file.name}」格式，请上传 PNG/JPG/WebP/SVG 图片或 CSV/JSON/MD/TXT 文件`);
  }

  return { items, warnings };
}

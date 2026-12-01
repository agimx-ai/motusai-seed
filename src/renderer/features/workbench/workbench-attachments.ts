import type { FileUIPart } from 'ai';
import type { BuiltinAgentModelSummary } from '../../../shared/agent-runtime';
import type { WorkbenchBuildAttachment } from '../../../shared/contracts';

export const MAX_WORKBENCH_ATTACHMENTS = 4;
export const MAX_IMAGE_EDGE_PX = 1600;
export const INLINE_TEXT_MAX_CHARS = 12_000;
export const MAX_TEXT_CHARS = 24_000;
export const MAX_STAGED_FILE_BYTES = 25 * 1024 * 1024;
export const WORKBENCH_TEXT_ATTACHMENT_ACCEPT =
  '.zip,.xlsx,.docx,.pdf,.svg,.csv,.tsv,.json,.jsonl,.md,.markdown,.txt,.html,.htm,.css,.scss,.less,.xml,.yaml,.yml,.ts,.tsx,.js,.jsx,.mjs,.cjs,.py,.sql,.sh,.bash,.zsh,.go,.rs,.java,.kt,.swift,.c,.cpp,.h,.hpp,.rb,.php,.toml,.ini,.conf,.env,.prisma,.graphql,.vue,.svelte,.log';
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
    /\n*\[Attached reference files\]\n([\s\S]*?)(?=\n*\[(?:Attached workspace files|Referenced live enterprise datasets)|$)/,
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
    /\n*\[Attached workspace files[^\]]*\]\n([\s\S]*?)(?=\n*\[Referenced live enterprise datasets|$)/,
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
    /\n*\[Referenced live enterprise datasets[^\]]*\]\n([\s\S]*)$/,
    (_, block: string) => {
      const nameRe = /name="([^"]*)"/g;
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
  attachment: Exclude<WorkbenchBuildAttachment, { kind: 'dataset' }>;
  previewUrl?: string;
  previewText?: string;
};

const SUPPORTED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const STAGED_FILE_EXTENSIONS = new Set(['.zip', '.xlsx', '.docx', '.pdf']);
const STAGED_MIME_TYPES = new Set([
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/pdf',
]);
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

async function stageFileViaMain(
  file: File,
): Promise<Extract<WorkbenchBuildAttachment, { kind: 'staged_file' }>> {
  const stageApi = typeof window !== 'undefined' ? window.motusSeed?.workbenchStageAttachment : undefined;
  if (!stageApi) {
    throw new Error('当前环境不支持暂存二进制或大文件附件。');
  }
  let filePath = '';
  try {
    filePath = window.motusWindow?.getPathForFile?.(file) || '';
  } catch {
    filePath = '';
  }
  if (filePath) {
    return await stageApi({
      filePath,
      name: file.name || 'attachment',
      ...(file.type ? { mimeType: file.type } : {}),
    });
  }
  const dataUrl = await readFileAsDataUrl(file);
  const commaIdx = dataUrl.indexOf(',');
  const dataBase64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return await stageApi({
    name: file.name || 'attachment',
    ...(file.type ? { mimeType: file.type } : {}),
    dataBase64,
  });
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

    if (STAGED_FILE_EXTENSIONS.has(ext) || STAGED_MIME_TYPES.has(mime)) {
      if (file.size > MAX_STAGED_FILE_BYTES) {
        warnings.push(`「${file.name}」超过 25 MiB 上限，已跳过`);
        continue;
      }
      try {
        const staged = await stageFileViaMain(file);
        items.push({
          id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          attachment: staged,
        });
        remaining -= 1;
      } catch (err) {
        warnings.push(`无法解析「${file.name}」：${err instanceof Error ? err.message : String(err)}`);
      }
      continue;
    }

    if (mime.startsWith('text/') || mime === 'application/json' || mime === 'image/svg+xml' || TEXT_EXTENSIONS.has(ext)) {
      const rawText = await file.text();
      const trimmed = rawText.trim();
      if (!trimmed) {
        warnings.push(`「${file.name}」内容为空，已跳过`);
        continue;
      }
      const isSvg = mime === 'image/svg+xml' || ext === '.svg';
      const svgPreviewUrl =
        isSvg && trimmed.includes('<svg') && trimmed.length <= 2_000_000
          ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`
          : undefined;
      const previewText = trimmed.slice(0, 600);
      if (
        trimmed.length > INLINE_TEXT_MAX_CHARS &&
        typeof window !== 'undefined' &&
        typeof window.motusSeed?.workbenchStageAttachment === 'function'
      ) {
        if (file.size > MAX_STAGED_FILE_BYTES) {
          warnings.push(`「${file.name}」超过 25 MiB 上限，已跳过`);
          continue;
        }
        try {
          const staged = await stageFileViaMain(file);
          items.push({
            id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            attachment: staged,
            ...(svgPreviewUrl ? { previewUrl: svgPreviewUrl } : {}),
            previewText,
          });
          remaining -= 1;
          continue;
        } catch {
          // Fall back to truncated inline text below if staging fails
        }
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
        ...(svgPreviewUrl ? { previewUrl: svgPreviewUrl } : {}),
        previewText,
      });
      remaining -= 1;
      continue;
    }

    warnings.push(
      `暂不支持「${file.name}」格式，请上传 PNG/JPG/WebP/SVG、ZIP、Excel(.xlsx)、Word(.docx)、PDF 或常见源码/CSV/JSON/MD/TXT 文件`,
    );
  }

  return { items, warnings };
}

export type PreviewFormat =
  | 'pdf'
  | 'docx'
  | 'spreadsheet'
  | 'image'
  | 'audio'
  | 'video'
  | 'markdown'
  | 'json'
  | 'code'
  | 'text'
  | 'unsupported';

const CODE_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'mjs',
  'cjs',
  'jsx',
  'py',
  'sql',
  'yaml',
  'yml',
  'xml',
  'html',
  'htm',
  'css',
  'scss',
  'less',
  'sh',
  'bash',
  'zsh',
  'java',
  'kt',
  'go',
  'rs',
  'c',
  'cpp',
  'h',
  'hpp',
  'ini',
  'toml',
  'conf',
]);

const TEXT_EXTENSIONS = new Set(['txt', 'log', 'env', 'gitignore', 'properties']);

const SPREADSHEET_EXTENSIONS = new Set(['xlsx', 'xls', 'xlsm', 'xlsb', 'ods', 'csv', 'tsv']);

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'ico', 'tif', 'tiff']);

const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus', 'weba']);

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);

function extractExt(filename?: string | null): string {
  const clean = String(filename ?? '')
    .trim()
    .split(/[?#]/)[0] ?? '';
  const dot = clean.lastIndexOf('.');
  if (dot < 0 || dot === clean.length - 1) return '';
  return clean.slice(dot + 1).toLowerCase();
}

export function isCsvLikeFile(mimeType?: string | null, filename?: string | null): boolean {
  const mime = String(mimeType ?? '').trim().toLowerCase().split(';')[0] ?? '';
  const ext = extractExt(filename);
  return mime === 'text/csv' || mime === 'text/tab-separated-values' || ext === 'csv' || ext === 'tsv';
}

export function detectPreviewFormat(mimeType?: string | null, filename?: string | null): PreviewFormat {
  const mime = String(mimeType ?? '').trim().toLowerCase().split(';')[0] ?? '';
  const ext = extractExt(filename);

  // Explicit extension wins over generic binary MIMEs (`application/octet-stream`)
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf';

  if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'docx';
  }
  if (ext === 'doc' || mime === 'application/msword') {
    return 'unsupported';
  }

  if (
    SPREADSHEET_EXTENSIONS.has(ext) ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'application/vnd.ms-excel' ||
    mime === 'application/vnd.oasis.opendocument.spreadsheet' ||
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values'
  ) {
    return 'spreadsheet';
  }

  if (IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) return 'image';
  if (AUDIO_EXTENSIONS.has(ext) || mime.startsWith('audio/')) return 'audio';
  if (VIDEO_EXTENSIONS.has(ext) || mime.startsWith('video/')) return 'video';

  if (ext === 'md' || ext === 'markdown' || mime === 'text/markdown' || mime === 'text/x-markdown') {
    return 'markdown';
  }
  if (ext === 'json' || ext === 'jsonl' || mime === 'application/json' || mime.endsWith('+json')) {
    return 'json';
  }
  if (CODE_EXTENSIONS.has(ext) || mime === 'application/xml' || mime === 'text/html' || mime === 'text/xml') {
    return 'code';
  }
  if (TEXT_EXTENSIONS.has(ext) || mime.startsWith('text/')) {
    return 'text';
  }

  return 'unsupported';
}

export function decodeTextSmart(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('gb18030', { fatal: true }).decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value >= 10 ? value.toFixed(1) : value.toFixed(2)} ${units[idx]}`;
}

export function formatFriendlyFileType(
  mimeType?: string | null,
  filename?: string | null,
  locale?: string,
): string {
  const isZh = (locale ?? 'zh-CN').toLowerCase().startsWith('zh');
  const mime = String(mimeType ?? '').trim().toLowerCase().split(';')[0] ?? '';
  const ext = extractExt(filename);
  const format = detectPreviewFormat(mime, filename);

  if (format === 'pdf') return isZh ? 'PDF 文档 (.pdf)' : 'PDF Document (.pdf)';
  if (format === 'docx') return isZh ? 'Word 文档 (.docx)' : 'Word Document (.docx)';
  if (ext === 'doc' || mime === 'application/msword') {
    return isZh ? 'Word 文档 (.doc)' : 'Word Document (.doc)';
  }

  if (format === 'spreadsheet') {
    if (ext === 'csv' || mime === 'text/csv') return isZh ? 'CSV 表格 (.csv)' : 'CSV Table (.csv)';
    if (ext === 'tsv' || mime === 'text/tab-separated-values') return isZh ? 'TSV 表格 (.tsv)' : 'TSV Table (.tsv)';
    if (ext === 'ods' || mime === 'application/vnd.oasis.opendocument.spreadsheet') {
      return isZh ? '电子表格 (.ods)' : 'Spreadsheet (.ods)';
    }
    if (ext === 'xls' || mime === 'application/vnd.ms-excel') {
      return isZh ? 'Excel 表格 (.xls)' : 'Excel Spreadsheet (.xls)';
    }
    const suffix = ext || 'xlsx';
    return isZh ? `Excel 表格 (.${suffix})` : `Excel Spreadsheet (.${suffix})`;
  }

  if (format === 'image') {
    const imgExt = ext || (mime.startsWith('image/') ? mime.slice(6).replace('+xml', '') : '');
    if (imgExt === 'png') return isZh ? 'PNG 图片 (.png)' : 'PNG Image (.png)';
    if (imgExt === 'jpg' || imgExt === 'jpeg') {
      return isZh ? `JPG 图片 (.${imgExt})` : `JPG Image (.${imgExt})`;
    }
    if (imgExt === 'webp') return isZh ? 'WebP 图片 (.webp)' : 'WebP Image (.webp)';
    if (imgExt === 'svg') return isZh ? 'SVG 矢量图 (.svg)' : 'SVG Vector (.svg)';
    if (imgExt) return isZh ? `图片 (.${imgExt})` : `Image (.${imgExt})`;
    return isZh ? '图片文件' : 'Image File';
  }

  if (format === 'audio') {
    const suffix = ext || (mime.startsWith('audio/') ? mime.slice(6) : '');
    return isZh
      ? suffix
        ? `音频文件 (.${suffix})`
        : '音频文件'
      : suffix
        ? `Audio (.${suffix})`
        : 'Audio File';
  }

  if (format === 'video') {
    const suffix = ext || (mime.startsWith('video/') ? mime.slice(6) : '');
    return isZh
      ? suffix
        ? `视频文件 (.${suffix})`
        : '视频文件'
      : suffix
        ? `Video (.${suffix})`
        : 'Video File';
  }

  if (format === 'markdown') {
    const suffix = ext || 'md';
    return isZh ? `Markdown 文档 (.${suffix})` : `Markdown (.${suffix})`;
  }

  if (format === 'json') {
    const suffix = ext || 'json';
    return isZh ? `JSON 数据 (.${suffix})` : `JSON (.${suffix})`;
  }

  if (format === 'code') {
    const suffix = ext || (mime ? mime.split('/').pop() || 'code' : 'code');
    return isZh ? `代码文件 (.${suffix})` : `Code (.${suffix})`;
  }

  if (format === 'text') {
    const suffix = ext || 'txt';
    return isZh ? `纯文本 (.${suffix})` : `Plain Text (.${suffix})`;
  }

  if (ext) {
    return isZh ? `${ext.toUpperCase()} 文件 (.${ext})` : `${ext.toUpperCase()} File (.${ext})`;
  }
  return mime || (isZh ? '未知格式' : 'Unknown');
}

export function triggerBlobDownload(data: ArrayBuffer | Uint8Array | Blob, filename: string, mimeType?: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob =
    data instanceof Blob
      ? data
      : new Blob([data instanceof Uint8Array ? new Uint8Array(data) : data], {
          type: mimeType || 'application/octet-stream',
        });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename || 'download';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

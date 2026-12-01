import {
  AlertTriangle,
  Database,
  File as FileGenericIcon,
  FileArchive,
  FileAudio,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Image as ImageIcon,
  Play,
  X,
} from 'lucide-react';
import { cn } from '@motus-ai/seed-sdk/react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { WorkbenchDatasetCatalogItem } from '../../../shared/contracts';
import type { WorkbenchAttachmentDraft } from './workbench-attachments';
import { formatDatasetTooltip } from './workbench-mentions';

export type WorkbenchAttachmentTrayProps = {
  attachments: WorkbenchAttachmentDraft[];
  onRemoveAttachment: (id: string) => void;
  datasets?: WorkbenchDatasetCatalogItem[];
  onRemoveDataset?: (datasetId: string) => void;
  imageBlockedWarning?: {
    message: string;
    actionLabel: string;
    onRemoveImages: () => void;
  } | null;
  size?: 'md' | 'sm';
  className?: string;
};

type CardCategory =
  | 'image'
  | 'svg'
  | 'video'
  | 'audio'
  | 'spreadsheet'
  | 'pdf'
  | 'code'
  | 'text'
  | 'archive'
  | 'binary';

const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v']);
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.flac', '.ogg', '.aac']);
const RASTER_IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
const ARCHIVE_EXTENSIONS = new Set(['.zip', '.tar', '.gz', '.tgz', '.7z', '.rar']);

const CODE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.jsonl',
  '.html',
  '.htm',
  '.css',
  '.scss',
  '.less',
  '.xml',
  '.yaml',
  '.yml',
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
]);

function getExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx).toLowerCase() : '';
}

function resolvePreviewUrl(item: WorkbenchAttachmentDraft): string | undefined {
  if (item.previewUrl) return item.previewUrl;
  const rawText = item.attachment.kind === 'text' ? item.attachment.content : item.previewText;
  if (rawText) {
    const trimmed = rawText.trim();
    const ext = getExtension(item.attachment.name);
    if (
      (ext === '.svg' || item.attachment.mimeType === 'image/svg+xml' || trimmed.startsWith('<svg')) &&
      trimmed.includes('<svg') &&
      trimmed.length <= 2_000_000
    ) {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(trimmed)}`;
    }
  }
  return undefined;
}

function classifyCard(item: WorkbenchAttachmentDraft): CardCategory {
  const { attachment } = item;
  const previewUrl = resolvePreviewUrl(item);
  const ext = getExtension(attachment.name);
  const mime = attachment.mimeType.toLowerCase();

  if (ext === '.svg' || mime === 'image/svg+xml') {
    return previewUrl ? 'svg' : 'code';
  }
  if (attachment.kind === 'image' && previewUrl) return 'image';
  if ((RASTER_IMAGE_EXTENSIONS.has(ext) || mime.startsWith('image/')) && previewUrl) {
    return 'image';
  }
  if (VIDEO_EXTENSIONS.has(ext) || mime.startsWith('video/')) return 'video';
  if (AUDIO_EXTENSIONS.has(ext) || mime.startsWith('audio/')) return 'audio';
  if (
    ext === '.xlsx' ||
    ext === '.xls' ||
    ext === '.csv' ||
    ext === '.tsv' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) {
    return 'spreadsheet';
  }
  if (ext === '.pdf' || mime === 'application/pdf') return 'pdf';
  if (ARCHIVE_EXTENSIONS.has(ext) || mime === 'application/zip' || mime === 'application/x-zip-compressed') {
    return 'archive';
  }
  if (CODE_EXTENSIONS.has(ext)) return 'code';
  if (
    attachment.kind === 'text' ||
    ext === '.docx' ||
    ext === '.txt' ||
    ext === '.md' ||
    ext === '.markdown' ||
    ext === '.log' ||
    mime.startsWith('text/') ||
    Boolean(item.previewText)
  ) {
    return 'text';
  }
  return 'binary';
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function splitDelimitedRow(line: string, delimiter: string): string[] {
  return line
    .split(delimiter)
    .slice(0, 3)
    .map((cell) => cell.trim().replace(/^"|"$/g, ''));
}

function parseTableRows(item: WorkbenchAttachmentDraft): { title?: string; rows: string[][] } {
  const rawText = item.previewText ?? (item.attachment.kind === 'text' ? item.attachment.content : '');
  const ext = getExtension(item.attachment.name);
  if (rawText.trim()) {
    const lines = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 4);
    const delimiter = ext === '.tsv' ? '\t' : ',';
    const rows = lines.map((line) => splitDelimitedRow(line, delimiter));
    if (rows.length > 0) return { rows };
  }
  return { rows: [] };
}

function extractTextSnippet(item: WorkbenchAttachmentDraft): string {
  if (item.previewText?.trim()) {
    return item.previewText.trim().split(/\r?\n/).slice(0, 8).join('\n');
  }
  if (item.attachment.kind === 'text') {
    return item.attachment.content.trim().split(/\r?\n/).slice(0, 8).join('\n');
  }
  const extLabel = getExtension(item.attachment.name).replace(/^\./, '').toUpperCase();
  return extLabel ? `${extLabel}\n${formatFileSize(item.attachment.size)}` : item.attachment.name;
}

function renderCardBody(item: WorkbenchAttachmentDraft, category: CardCategory) {
  const previewUrl = resolvePreviewUrl(item);
  if (category === 'image' && previewUrl) {
    return (
      <img
        src={previewUrl}
        alt={item.attachment.name}
        className="h-full w-full object-cover"
      />
    );
  }

  if (category === 'svg' && previewUrl) {
    return (
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black/[0.015] p-1 dark:bg-white/[0.03]">
        <img
          src={previewUrl}
          alt={item.attachment.name}
          className="max-h-full max-w-full object-contain"
        />
      </div>
    );
  }

  if (category === 'spreadsheet') {
    const { title, rows } = parseTableRows(item);
    const fallbackRows = rows.length > 0 ? rows : [[title || 'Sheet 1', 'Col A', 'Col B'], ['', '', ''], ['', '', '']];
    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-black/[0.012] p-1.5 dark:bg-white/[0.025]">
        {title && (
          <div className="mb-1 truncate text-[6px] font-semibold leading-none text-[#15803d] dark:text-[#4ade80]">
            {title}
          </div>
        )}
        <div className="flex flex-col overflow-hidden rounded-[4px] border border-black/[0.07] bg-white/85 dark:border-white/[0.08] dark:bg-black/25">
          {fallbackRows.slice(0, 4).map((row, rowIdx) => (
            <div
              key={rowIdx}
              className={cn(
                'grid grid-cols-3 divide-x divide-black/[0.06] dark:divide-white/[0.07]',
                rowIdx === 0
                  ? 'bg-[#16a34a]/[0.08] font-medium text-black/75 dark:bg-[#4ade80]/[0.12] dark:text-white/80'
                  : 'border-t border-black/[0.05] text-black/55 dark:border-white/[0.06] dark:text-white/60',
              )}
            >
              {[0, 1, 2].map((colIdx) => (
                <span key={colIdx} className="min-w-0 truncate px-1 py-[2px] text-[5.5px] leading-[1.25]">
                  {row[colIdx] || '\u00a0'}
                </span>
              ))}
            </div>
          ))}
        </div>
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3 bg-gradient-to-t from-white/95 to-transparent dark:from-[#1e1f22]/95" />
      </div>
    );
  }

  if (category === 'pdf') {
    return (
      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden bg-black/[0.015] px-2.5 pt-2 pb-1 dark:bg-white/[0.025]">
        <div className="flex h-full w-full flex-col gap-1 rounded-[4px] border border-black/[0.07] bg-white p-1.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-white/[0.08] dark:bg-[#25262b]">
          <div className="flex items-center justify-between gap-1">
            <span className="h-[3px] w-7 rounded-full bg-black/22 dark:bg-white/25" />
            <span className="rounded bg-[#e5484d]/12 px-1 py-[0.5px] text-[5.5px] font-semibold leading-none text-[#e5484d] dark:bg-[#f87171]/18 dark:text-[#f87171]">
              PDF
            </span>
          </div>
          <span className="h-[2.5px] w-full rounded-full bg-black/[0.09] dark:bg-white/[0.12]" />
          <span className="h-[2.5px] w-[82%] rounded-full bg-black/[0.09] dark:bg-white/[0.12]" />
          <div className="mt-0.5 grid flex-1 grid-cols-2 gap-1 rounded-[2px] border border-black/[0.06] p-1 dark:border-white/[0.07]">
            <span className="h-[2.5px] rounded-full bg-black/[0.08] dark:bg-white/[0.10]" />
            <span className="h-[2.5px] rounded-full bg-black/[0.08] dark:bg-white/[0.10]" />
            <span className="h-[2.5px] rounded-full bg-black/[0.06] dark:bg-white/[0.08]" />
            <span className="h-[2.5px] rounded-full bg-black/[0.06] dark:bg-white/[0.08]" />
          </div>
        </div>
      </div>
    );
  }

  if (category === 'video') {
    const extBadge = getExtension(item.attachment.name).replace(/^\./, '').toUpperCase() || 'VIDEO';
    return (
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-gradient-to-br from-[#1f222a] to-[#111318] p-2">
        <span className="grid size-7 place-items-center rounded-full bg-white/16 text-white ring-1 ring-white/20 backdrop-blur-xs">
          <Play className="ml-0.5 size-3.5 fill-current" strokeWidth={1.8} />
        </span>
        <span className="absolute top-1.5 right-1.5 rounded bg-black/45 px-1 py-[1px] text-[6px] font-semibold leading-none tracking-wide text-white/85">
          {extBadge}
        </span>
      </div>
    );
  }

  if (category === 'audio') {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center gap-1 bg-black/[0.015] p-2 dark:bg-white/[0.025]">
        {[3, 6, 9, 5, 8, 4, 6].map((h, idx) => (
          <span
            key={idx}
            style={{ height: `${h * 3}px` }}
            className="w-[2.5px] rounded-full bg-[#0d9488]/65 dark:bg-[#2dd4bf]/70"
          />
        ))}
      </div>
    );
  }

  if (category === 'archive' || category === 'binary') {
    const extBadge = getExtension(item.attachment.name).replace(/^\./, '').slice(0, 6).toUpperCase();
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-black/[0.015] p-2 dark:bg-white/[0.025]">
        <div className="relative flex h-12 w-10 flex-col items-center justify-center gap-1 rounded-[5px] border border-black/[0.08] bg-gradient-to-b from-white to-[#f6f7f9] shadow-[0_1px_3px_rgba(0,0,0,0.05)] dark:border-white/[0.10] dark:from-[#2b2d33] dark:to-[#22242a]">
          <span className="grid size-5 place-items-center rounded-[5px] bg-[#ea7b2f]/14 text-[#ea7b2f] dark:bg-[#fb923c]/18 dark:text-[#fb923c]">
            {category === 'archive' ? (
              <FileArchive className="size-3" strokeWidth={2} />
            ) : (
              <FileGenericIcon className="size-3" strokeWidth={2} />
            )}
          </span>
          {extBadge && (
            <span className="max-w-full truncate px-1 text-[5.5px] font-semibold leading-none text-black/50 dark:text-white/55">
              {extBadge}
            </span>
          )}
        </div>
      </div>
    );
  }

  const snippet = extractTextSnippet(item);
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden px-2 pt-2 pb-1">
      <div className="break-all whitespace-pre-wrap font-mono text-[5.8px] leading-[1.45] text-black/70 dark:text-white/75">
        {snippet}
      </div>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3 bg-gradient-to-t from-white via-white/75 to-transparent dark:from-[#1e1f22] dark:via-[#1e1f22]/75" />
    </div>
  );
}

function renderFooterIcon(category: CardCategory) {
  switch (category) {
    case 'svg':
      return <ImageIcon className="size-3 shrink-0 text-[#e05297] dark:text-[#f472b6]" strokeWidth={2} />;
    case 'video':
      return <Film className="size-3 shrink-0 text-[#e11d48] dark:text-[#fb7185]" strokeWidth={2} />;
    case 'audio':
      return <FileAudio className="size-3 shrink-0 text-[#0d9488] dark:text-[#2dd4bf]" strokeWidth={2} />;
    case 'spreadsheet':
      return <FileSpreadsheet className="size-3 shrink-0 text-[#16a34a] dark:text-[#4ade80]" strokeWidth={2} />;
    case 'pdf':
      return (
        <span className="inline-flex h-3 shrink-0 items-center rounded-[3px] border border-[#e5484d]/45 px-0.5 text-[6px] font-bold leading-none text-[#e5484d] dark:border-[#f87171]/45 dark:text-[#f87171]">
          PDF
        </span>
      );
    case 'code':
      return <FileCode2 className="size-3 shrink-0 text-[#7c3aed] dark:text-[#a78bfa]" strokeWidth={2} />;
    case 'archive':
      return <FileArchive className="size-3 shrink-0 text-[#ea7b2f] dark:text-[#fb923c]" strokeWidth={2} />;
    case 'binary':
      return <FileGenericIcon className="size-3 shrink-0 text-[#ea7b2f] dark:text-[#fb923c]" strokeWidth={2} />;
    case 'text':
    default:
      return <FileText className="size-3 shrink-0 text-[#2b7fff] dark:text-[#60a5fa]" strokeWidth={2} />;
  }
}

function AttachmentPreviewModal({
  item,
  onClose,
}: {
  item: WorkbenchAttachmentDraft;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  const { attachment, previewText } = item;
  const previewUrl = resolvePreviewUrl(item);
  const localPath = 'path' in attachment && typeof attachment.path === 'string' ? attachment.path : undefined;
  const textContent =
    attachment.kind === 'text' ? attachment.content : previewText?.trim() ? previewText : undefined;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('workbench.attachment.previewAria', {
        name: attachment.name,
        defaultValue: `附件预览: ${attachment.name}`,
      })}
      onClick={onClose}
      className="fixed inset-0 z-[130] flex items-center justify-center bg-black/45 p-6 backdrop-blur-[2px]"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="flex max-h-[82vh] w-full max-w-[640px] flex-col overflow-hidden rounded-2xl border border-black/[0.1] bg-white text-foreground shadow-2xl dark:border-white/[0.12] dark:bg-[#1e1f22]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-black/[0.07] px-4 py-3 dark:border-white/[0.08]">
          <div className="min-w-0">
            <div className="truncate text-[13.5px] font-medium text-foreground">{attachment.name}</div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              {formatFileSize(attachment.size)} · {attachment.mimeType}
            </div>
            {localPath && (
              <div className="mt-1 truncate font-mono text-[10.5px] text-muted-foreground/85">{localPath}</div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('workbench.attachment.closePreviewAria', '关闭预览')}
            className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.08]"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-auto p-4">
          {previewUrl ? (
            <div className="flex items-center justify-center rounded-xl bg-black/[0.025] p-3 dark:bg-white/[0.03]">
              <img
                src={previewUrl}
                alt={attachment.name}
                className="max-h-[64vh] max-w-full rounded-lg object-contain"
              />
            </div>
          ) : textContent ? (
            <pre className="max-h-[64vh] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-black/[0.07] bg-black/[0.025] p-3.5 font-mono text-[12px] leading-relaxed text-foreground dark:border-white/[0.08] dark:bg-black/25">
              {textContent}
            </pre>
          ) : (
            <div className="rounded-xl border border-black/[0.07] bg-black/[0.025] p-4 text-[12.5px] leading-relaxed text-muted-foreground dark:border-white/[0.08] dark:bg-white/[0.03]">
              <div>{attachment.name}</div>
              {localPath && <div className="mt-1.5 break-all font-mono text-[11.5px] text-foreground/80">{localPath}</div>}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function WorkbenchAttachmentTray({
  attachments,
  onRemoveAttachment,
  datasets,
  onRemoveDataset,
  imageBlockedWarning,
  size = 'md',
  className,
}: WorkbenchAttachmentTrayProps) {
  const { t } = useTranslation();
  const [previewItem, setPreviewItem] = useState<WorkbenchAttachmentDraft | null>(null);
  const hasDatasets = Boolean(datasets && datasets.length > 0);
  const hasAttachments = attachments.length > 0;

  useEffect(() => {
    if (!previewItem) return;
    if (!attachments.some((item) => item.id === previewItem.id)) {
      setPreviewItem(null);
    }
  }, [attachments, previewItem]);

  if (!hasAttachments && !hasDatasets && !imageBlockedWarning) {
    return null;
  }

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {hasDatasets && (
        <div className="flex flex-wrap items-center gap-1.5">
          {datasets!.map((ds) => (
            <div
              key={ds.datasetId}
              title={formatDatasetTooltip(ds, t)}
              className="inline-flex max-w-[240px] items-center gap-1.5 rounded-full border border-[#007aff]/25 bg-[#007aff]/[0.07] py-0.5 pr-1.5 pl-2 text-xs text-foreground dark:border-[#0a84ff]/30 dark:bg-[#0a84ff]/12"
            >
              <Database size={12} className="shrink-0 text-[#007aff] dark:text-[#0a84ff]" />
              <span className="min-w-0 truncate text-[11.5px] font-medium text-[#0066d6] dark:text-[#66b0ff]">
                {ds.displayName}
              </span>
              {onRemoveDataset && (
                <button
                  type="button"
                  onClick={() => onRemoveDataset(ds.datasetId)}
                  aria-label={t('workbench.attachment.removeAria', {
                    name: ds.displayName,
                    defaultValue: `移除 ${ds.displayName}`,
                  })}
                  className="grid h-4 w-4 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                >
                  <X size={10} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {hasAttachments && (
        <div
          data-slot="workbench-attachment-strip"
          className="-mt-1.5 -mr-1.5 flex items-center gap-2 overflow-x-auto pt-2 pr-2 pb-0.5 pl-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {attachments.map((item) => {
            const category = classifyCard(item);
            const cardTitle =
              item.attachment.kind === 'local_file' ? item.attachment.path : item.attachment.name;
            const showFooter = category !== 'image';
            return (
              <div
                key={item.id}
                data-slot="workbench-attachment-card"
                data-category={category}
                className={cn(
                  'group/att relative shrink-0 select-none',
                  size === 'sm' ? 'h-[78px] w-[82px]' : 'h-[96px] w-[100px]',
                )}
              >
                <button
                  type="button"
                  onClick={() => setPreviewItem(item)}
                  aria-label={t('workbench.attachment.openPreviewAria', {
                    name: item.attachment.name,
                    defaultValue: `预览 ${item.attachment.name}`,
                  })}
                  title={cardTitle}
                  className="relative flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-[12px] border border-black/[0.08] bg-white text-left shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-[border-color,box-shadow] hover:border-black/[0.16] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/40 dark:border-white/[0.10] dark:bg-[#1e1f22] dark:hover:border-white/[0.20]"
                >
                  {renderCardBody(item, category)}
                  {showFooter && (
                    <div className="flex shrink-0 items-center gap-1 border-t border-black/[0.05] bg-white/95 px-1.5 py-1 dark:border-white/[0.06] dark:bg-[#1e1f22]/95">
                      {renderFooterIcon(category)}
                      <span className="min-w-0 flex-1 truncate text-[10.5px] font-medium leading-tight text-black/82 dark:text-white/85">
                        {item.attachment.name}
                      </span>
                    </div>
                  )}
                </button>
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onRemoveAttachment(item.id);
                  }}
                  aria-label={t('workbench.attachment.removeAria', {
                    name: item.attachment.name,
                    defaultValue: `移除 ${item.attachment.name}`,
                  })}
                  className="pointer-events-none absolute -top-1 -right-1 z-10 grid size-4 scale-90 cursor-pointer place-items-center rounded-full bg-[#1f2023] text-white opacity-0 shadow-xs ring-2 ring-white transition-[opacity,transform] duration-150 group-hover/att:pointer-events-auto group-hover/att:scale-100 group-hover/att:opacity-100 group-focus-within/att:pointer-events-auto group-focus-within/att:scale-100 group-focus-within/att:opacity-100 focus-visible:pointer-events-auto focus-visible:scale-100 focus-visible:opacity-100 focus-visible:outline-none dark:bg-[#e5e5ea] dark:text-[#141416] dark:ring-[#18191b]"
                >
                  <X className="size-2.5" strokeWidth={2.1} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {imageBlockedWarning && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11.5px] text-amber-700 dark:text-amber-300">
          <div className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle size={13} className="shrink-0" />
            <span className="truncate">{imageBlockedWarning.message}</span>
          </div>
          <button
            type="button"
            onClick={imageBlockedWarning.onRemoveImages}
            className="shrink-0 cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] font-medium underline-offset-2 hover:underline"
          >
            {imageBlockedWarning.actionLabel}
          </button>
        </div>
      )}

      {previewItem && (
        <AttachmentPreviewModal item={previewItem} onClose={() => setPreviewItem(null)} />
      )}
    </div>
  );
}

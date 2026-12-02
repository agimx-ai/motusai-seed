import type { DynamicToolUIPart } from 'ai';
import {
  ArrowUpRight,
  FileCode2,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Presentation,
  type LucideIcon,
} from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { Tooltip } from '@motus-ai/seed-sdk/react';
import { userFacingErrorMessage } from '../../lib/errors';

export type ExportedFileCardData = {
  fileName: string;
  filePath: string;
  directory?: string;
  format: string;
  sizeBytes?: number;
  rowCount?: number;
  sheetCount?: number;
  truncated?: boolean;
};

export function extractExportedFileResult(part: DynamicToolUIPart): ExportedFileCardData | null {
  if (part.toolName !== 'workbench_export_file' || part.state !== 'output-available') return null;
  let out: unknown = part.output;
  if (typeof out === 'string') {
    try {
      out = JSON.parse(out);
    } catch {
      return null;
    }
  }
  if (!out || typeof out !== 'object' || Array.isArray(out)) return null;
  const rec = out as Record<string, unknown>;
  if (rec.ok !== true || typeof rec.filePath !== 'string' || typeof rec.fileName !== 'string') {
    return null;
  }
  return {
    fileName: rec.fileName,
    filePath: rec.filePath,
    ...(typeof rec.directory === 'string' ? { directory: rec.directory } : {}),
    format: typeof rec.format === 'string' ? rec.format.toLowerCase() : 'file',
    ...(typeof rec.sizeBytes === 'number' ? { sizeBytes: rec.sizeBytes } : {}),
    ...(typeof rec.rowCount === 'number' ? { rowCount: rec.rowCount } : {}),
    ...(typeof rec.sheetCount === 'number' ? { sheetCount: rec.sheetCount } : {}),
    ...(rec.truncated === true ? { truncated: true } : {}),
  };
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function resolveFormatIcon(format: string): LucideIcon {
  switch (format) {
    case 'xlsx':
    case 'csv':
      return FileSpreadsheet;
    case 'pptx':
      return Presentation;
    case 'png':
      return ImageIcon;
    case 'html':
    case 'json':
    case 'jsonl':
      return FileCode2;
    default:
      return FileText;
  }
}

export function WorkbenchExportFileCard({ data }: { data: ExportedFileCardData }) {
  const { t } = useTranslation();
  const [busyAction, setBusyAction] = useState<'open' | 'reveal' | null>(null);
  const Icon = resolveFormatIcon(data.format);
  const formatLabel = (data.format || 'file').toUpperCase();

  const metaParts: string[] = [formatLabel];
  if (typeof data.sheetCount === 'number' && data.sheetCount > 1) {
    metaParts.push(
      String(
        t('workbench.tools.summary.sheetsCount', {
          count: data.sheetCount,
          defaultValue: `${data.sheetCount} 个工作表`,
        }),
      ),
    );
  }
  if (typeof data.rowCount === 'number') {
    metaParts.push(
      String(
        t('workbench.tools.summary.rowsCount', {
          count: data.rowCount,
          defaultValue: `${data.rowCount} 条`,
        }),
      ),
    );
  }
  if (typeof data.sizeBytes === 'number') {
    metaParts.push(formatByteSize(data.sizeBytes));
  }
  if (metaParts.length === 1) {
    metaParts.push(t('workbench.exportCard.savedToDownloads', '已保存至下载目录'));
  }

  const handleAction = async (reveal: boolean) => {
    const opener = window.motusSeed?.workbenchOpenExportedFile;
    if (typeof opener !== 'function' || busyAction) return;
    setBusyAction(reveal ? 'reveal' : 'open');
    try {
      await opener({ filePath: data.filePath, ...(reveal ? { reveal: true } : {}) });
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setBusyAction(null);
    }
  };

  const openLabel = t('workbench.exportCard.openFile', '打开文件');
  const revealLabel = t('workbench.exportCard.revealInFolder', '显示位置');

  return (
    <div
      data-slot="workbench-export-file-card"
      className="my-1 flex items-center gap-2.5 rounded-[12px] border border-black/[0.08] bg-black/[0.018] px-2.5 py-2 transition-colors hover:border-black/[0.14] hover:bg-black/[0.03] dark:border-white/[0.09] dark:bg-white/[0.03] dark:hover:border-white/[0.16] dark:hover:bg-white/[0.055]"
    >
      <button
        type="button"
        disabled={Boolean(busyAction)}
        onClick={() => void handleAction(false)}
        title={data.filePath}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-[8px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/40 disabled:pointer-events-none disabled:opacity-55"
      >
        <span
          aria-hidden="true"
          className="grid size-8 shrink-0 place-items-center rounded-[8px] border border-black/[0.06] bg-white text-black/62 shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-white/[0.08] dark:bg-white/[0.07] dark:text-white/75"
        >
          <Icon size={15} strokeWidth={1.75} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12.5px] font-medium leading-[1.35] text-black/[0.86] dark:text-white/[0.90]">
            {data.fileName}
          </span>
          <span className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] leading-tight text-black/45 tabular-nums dark:text-white/45">
            <span className="truncate">{metaParts.join(' · ')}</span>
            {data.truncated && (
              <span className="shrink-0 rounded bg-black/[0.06] px-1 py-[1px] text-[10px] font-medium text-black/60 dark:bg-white/[0.10] dark:text-white/65">
                {t('workbench.exportCard.truncatedHint', '已达上限截断')}
              </span>
            )}
          </span>
        </span>
      </button>

      <div className="flex shrink-0 items-center gap-0.5">
        <Tooltip content={revealLabel} side="top">
          <button
            type="button"
            aria-label={revealLabel}
            disabled={Boolean(busyAction)}
            onClick={() => void handleAction(true)}
            className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-[8px] text-black/42 transition-colors hover:bg-black/[0.06] hover:text-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/40 disabled:pointer-events-none disabled:opacity-45 dark:text-white/45 dark:hover:bg-white/[0.08] dark:hover:text-white/85"
          >
            <FolderOpen size={14} strokeWidth={1.75} />
          </button>
        </Tooltip>
        <Tooltip content={openLabel} side="top">
          <button
            type="button"
            aria-label={openLabel}
            disabled={Boolean(busyAction)}
            onClick={() => void handleAction(false)}
            className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-[8px] text-black/42 transition-colors hover:bg-black/[0.06] hover:text-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/40 disabled:pointer-events-none disabled:opacity-45 dark:text-white/45 dark:hover:bg-white/[0.08] dark:hover:text-white/85"
          >
            <ArrowUpRight size={14.5} strokeWidth={1.75} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
}

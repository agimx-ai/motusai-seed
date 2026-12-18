import { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType2,
  Maximize2,
  Minimize2,
  RotateCwSquare,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  detectPreviewFormat,
  formatFileSize,
  formatFriendlyFileType,
  triggerBlobDownload,
  type PreviewFormat,
} from './detect.js';
import { DocxViewer } from './DocxViewer.js';
import { ImageViewer } from './ImageViewer.js';
import { MediaViewer } from './MediaViewer.js';
import { PdfViewer } from './PdfViewer.js';
import { SpreadsheetViewer } from './SpreadsheetViewer.js';
import { TextViewer } from './TextViewer.js';
import { WatermarkOverlay } from './WatermarkOverlay.js';

export type PreviewControllerState = {
  format: PreviewFormat;
  pdfNumPages: number;
  setPdfNumPages: (count: number) => void;
  pdfPage: number;
  setPdfPage: (page: number) => void;
  pdfFitMode: 'width' | 'custom';
  setPdfFitMode: (mode: 'width' | 'custom') => void;
  pdfZoom: number;
  setPdfZoom: (zoom: number) => void;
  pdfComputedFitScale: number;
  setPdfComputedFitScale: (scale: number) => void;
  docxZoom: number;
  setDocxZoom: (zoom: number) => void;
  imageZoom: number;
  setImageZoom: (zoom: number) => void;
  imageFitMode: 'fit' | 'actual';
  setImageFitMode: (mode: 'fit' | 'actual') => void;
  rotation: number;
  rotateRight: () => void;
  sheetSearch: string;
  setSheetSearch: (q: string) => void;
  zoomPercent: number;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  resetForItem: (initialPage?: number) => void;
};

export function usePreviewControllerState(
  format: PreviewFormat,
  initialPage?: number,
): PreviewControllerState {
  const [pdfNumPages, setPdfNumPages] = useState(0);
  const [pdfPage, setPdfPage] = useState(initialPage && initialPage > 0 ? Math.floor(initialPage) : 1);
  const [pdfFitMode, setPdfFitMode] = useState<'width' | 'custom'>('width');
  const [pdfZoom, setPdfZoom] = useState(1);
  const [pdfComputedFitScale, setPdfComputedFitScale] = useState(1);
  const [docxZoom, setDocxZoom] = useState(1);
  const [imageZoom, setImageZoom] = useState(1);
  const [imageFitMode, setImageFitMode] = useState<'fit' | 'actual'>('fit');
  const [rotation, setRotation] = useState(0);
  const [sheetSearch, setSheetSearch] = useState('');

  const resetForItem = useCallback((nextInitialPage?: number) => {
    setPdfNumPages(0);
    setPdfPage(nextInitialPage && nextInitialPage > 0 ? Math.floor(nextInitialPage) : 1);
    setPdfFitMode('width');
    setPdfZoom(1);
    setDocxZoom(1);
    setImageZoom(1);
    setImageFitMode('fit');
    setRotation(0);
    setSheetSearch('');
  }, []);

  const zoomPercent =
    format === 'pdf'
      ? Math.round((pdfFitMode === 'width' ? pdfComputedFitScale : pdfZoom) * 100)
      : format === 'docx'
        ? Math.round(docxZoom * 100)
        : Math.round((imageFitMode === 'fit' ? 1 : imageZoom) * 100);

  const zoomIn = useCallback(() => {
    if (format === 'pdf') {
      const base = pdfFitMode === 'width' ? pdfComputedFitScale : pdfZoom;
      setPdfFitMode('custom');
      setPdfZoom(Math.min(2.5, Number((base + 0.15).toFixed(2))));
    } else if (format === 'docx') {
      setDocxZoom((z) => Math.min(2, Number((z + 0.1).toFixed(2))));
    } else if (format === 'image') {
      setImageFitMode('actual');
      setImageZoom((z) => Math.min(4, Number((z + 0.2).toFixed(2))));
    }
  }, [format, pdfFitMode, pdfComputedFitScale, pdfZoom]);

  const zoomOut = useCallback(() => {
    if (format === 'pdf') {
      const base = pdfFitMode === 'width' ? pdfComputedFitScale : pdfZoom;
      setPdfFitMode('custom');
      setPdfZoom(Math.max(0.4, Number((base - 0.15).toFixed(2))));
    } else if (format === 'docx') {
      setDocxZoom((z) => Math.max(0.5, Number((z - 0.1).toFixed(2))));
    } else if (format === 'image') {
      setImageFitMode('actual');
      setImageZoom((z) => Math.max(0.25, Number((z - 0.2).toFixed(2))));
    }
  }, [format, pdfFitMode, pdfComputedFitScale, pdfZoom]);

  const resetZoom = useCallback(() => {
    if (format === 'pdf') {
      setPdfFitMode('width');
      setPdfZoom(1);
    } else if (format === 'docx') {
      setDocxZoom(1);
    } else if (format === 'image') {
      setImageFitMode('fit');
      setImageZoom(1);
    }
  }, [format]);

  const rotateRight = useCallback(() => {
    setRotation((prev) => (prev + 90) % 360);
  }, []);

  return {
    format,
    pdfNumPages,
    setPdfNumPages,
    pdfPage,
    setPdfPage,
    pdfFitMode,
    setPdfFitMode,
    pdfZoom,
    setPdfZoom,
    pdfComputedFitScale,
    setPdfComputedFitScale,
    docxZoom,
    setDocxZoom,
    imageZoom,
    setImageZoom,
    imageFitMode,
    setImageFitMode,
    rotation,
    rotateRight,
    sheetSearch,
    setSheetSearch,
    zoomPercent,
    zoomIn,
    zoomOut,
    resetZoom,
    resetForItem,
  };
}

export function FormatFileIcon({ format, className = 'h-4 w-4' }: { format: PreviewFormat; className?: string }) {
  if (format === 'spreadsheet') return <FileSpreadsheet className={`${className} text-emerald-600 dark:text-emerald-400`} />;
  if (format === 'image') return <FileImage className={`${className} text-sky-600 dark:text-sky-400`} />;
  if (format === 'code' || format === 'json') return <FileCode2 className={`${className} text-violet-600 dark:text-violet-400`} />;
  if (format === 'pdf') return <FileText className={`${className} text-rose-600 dark:text-rose-400`} />;
  if (format === 'docx') return <FileType2 className={`${className} text-blue-600 dark:text-blue-400`} />;
  return <FileText className={`${className} text-muted-foreground`} />;
}

export function hasPreviewFormatControls(format: PreviewFormat): boolean {
  return format === 'pdf' || format === 'image' || format === 'docx' || format === 'spreadsheet';
}

export function PreviewFormatControls({
  controller,
  locale,
  compact = false,
  variant = 'inline',
}: {
  controller: PreviewControllerState;
  locale?: string;
  compact?: boolean;
  variant?: 'inline' | 'floating';
}) {
  const isZh = (locale ?? 'zh-CN').toLowerCase().startsWith('zh');
  const [pageDraft, setPageDraft] = useState(String(controller.pdfPage));

  useEffect(() => {
    setPageDraft(String(controller.pdfPage));
  }, [controller.pdfPage]);

  const { format } = controller;
  const isFloating = variant === 'floating';
  const groupClass = isFloating ? 'inline-flex items-center' : 'inline-flex items-center rounded-[9px] bg-muted/70 p-0.5';
  const iconBtnClass = isFloating
    ? 'grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-40'
    : 'cursor-pointer rounded-md p-1 text-muted-foreground transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-40';
  const divider = isFloating ? <span aria-hidden="true" className="mx-1 h-3.5 w-px bg-border/70" /> : null;

  if (format === 'pdf') {
    const commitPage = () => {
      const parsed = Number.parseInt(pageDraft, 10);
      if (Number.isFinite(parsed) && controller.pdfNumPages > 0) {
        const clamped = Math.max(1, Math.min(controller.pdfNumPages, parsed));
        controller.setPdfPage(clamped);
        setPageDraft(String(clamped));
      } else {
        setPageDraft(String(controller.pdfPage));
      }
    };

    return (
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <div className={groupClass}>
          <button
            type="button"
            disabled={controller.pdfPage <= 1}
            onClick={() => controller.setPdfPage(Math.max(1, controller.pdfPage - 1))}
            aria-label={isZh ? '上一页' : 'Previous page'}
            className={iconBtnClass}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <div className="flex items-center gap-1 px-1.5 font-mono text-[11px] tabular-nums">
            <input
              type="text"
              inputMode="numeric"
              aria-label={isZh ? '页码' : 'Page number'}
              value={pageDraft}
              onChange={(e) => setPageDraft(e.target.value)}
              onBlur={commitPage}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              className={`w-7 rounded bg-transparent text-center text-foreground outline-none focus:ring-1 focus:ring-border ${
                isFloating ? 'focus:bg-muted/80' : 'focus:bg-background'
              }`}
            />
            <span className="text-muted-foreground">/ {controller.pdfNumPages || '–'}</span>
          </div>
          <button
            type="button"
            disabled={controller.pdfNumPages === 0 || controller.pdfPage >= controller.pdfNumPages}
            onClick={() => controller.setPdfPage(Math.min(controller.pdfNumPages, controller.pdfPage + 1))}
            aria-label={isZh ? '下一页' : 'Next page'}
            className={iconBtnClass}
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {divider}

        <div className={groupClass}>
          <button
            type="button"
            onClick={controller.zoomOut}
            aria-label={isZh ? '缩小' : 'Zoom out'}
            className={iconBtnClass}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[44px] text-center font-mono text-[11px] tabular-nums text-foreground">
            {controller.zoomPercent}%
          </span>
          <button
            type="button"
            onClick={controller.zoomIn}
            aria-label={isZh ? '放大' : 'Zoom in'}
            className={iconBtnClass}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>

        {divider}

        <button
          type="button"
          onClick={() => {
            controller.setPdfFitMode(controller.pdfFitMode === 'width' ? 'custom' : 'width');
          }}
          title={isZh ? '适应宽度' : 'Fit width'}
          aria-label={isZh ? '适应宽度' : 'Fit width'}
          className={`inline-flex h-7 cursor-pointer items-center gap-1 px-2.5 text-[11px] transition-colors ${
            isFloating ? 'rounded-full' : 'rounded-[9px]'
          } ${
            controller.pdfFitMode === 'width'
              ? isFloating
                ? 'bg-muted font-medium text-foreground'
                : 'bg-accent font-medium text-foreground'
              : isFloating
                ? 'text-muted-foreground hover:bg-muted/80 hover:text-foreground'
                : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          {controller.pdfFitMode === 'width' ? <Minimize2 className="h-3 w-3" /> : <Maximize2 className="h-3 w-3" />}
          {!compact && <span>{isZh ? '适宽' : 'Fit'}</span>}
        </button>

        {divider}

        <button
          type="button"
          onClick={controller.rotateRight}
          aria-label={isZh ? '旋转 90°' : 'Rotate 90°'}
          title={isZh ? '顺时针旋转 90°' : 'Rotate 90° clockwise'}
          className={
            isFloating
              ? 'grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground'
              : 'inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[9px] bg-muted/70 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'
          }
        >
          <RotateCwSquare className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  if (format === 'image') {
    return (
      <div className="flex flex-wrap items-center gap-1 text-xs">
        <div className={groupClass}>
          <button
            type="button"
            onClick={controller.zoomOut}
            aria-label={isZh ? '缩小' : 'Zoom out'}
            className={iconBtnClass}
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[44px] text-center font-mono text-[11px] tabular-nums text-foreground">
            {controller.imageFitMode === 'fit' ? (isZh ? '适应' : 'Fit') : `${controller.zoomPercent}%`}
          </span>
          <button
            type="button"
            onClick={controller.zoomIn}
            aria-label={isZh ? '放大' : 'Zoom in'}
            className={iconBtnClass}
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
        </div>

        {divider}

        <button
          type="button"
          onClick={() => {
            if (controller.imageFitMode === 'fit') {
              controller.setImageFitMode('actual');
              controller.setImageZoom(1);
            } else {
              controller.setImageFitMode('fit');
            }
          }}
          className={`inline-flex h-7 cursor-pointer items-center px-2.5 text-[11px] transition-colors ${
            isFloating
              ? 'rounded-full text-muted-foreground hover:bg-muted/80 hover:text-foreground'
              : 'rounded-[9px] bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          {controller.imageFitMode === 'fit'
            ? '1:1'
            : compact
              ? isZh
                ? '适应'
                : 'Fit'
              : isZh
                ? '适应画布'
                : 'Fit'}
        </button>

        {divider}

        <button
          type="button"
          onClick={controller.rotateRight}
          aria-label={isZh ? '旋转 90°' : 'Rotate 90°'}
          title={isZh ? '顺时针旋转 90°' : 'Rotate 90° clockwise'}
          className={
            isFloating
              ? 'grid size-7 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground'
              : 'inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-[9px] bg-muted/70 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'
          }
        >
          <RotateCwSquare className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  if (format === 'docx') {
    return (
      <div className={`${groupClass} text-xs`}>
        <button
          type="button"
          onClick={controller.zoomOut}
          aria-label={isZh ? '缩小' : 'Zoom out'}
          className={iconBtnClass}
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={controller.resetZoom}
          className="min-w-[44px] cursor-pointer text-center font-mono text-[11px] tabular-nums text-foreground hover:opacity-75"
        >
          {controller.zoomPercent}%
        </button>
        <button
          type="button"
          onClick={controller.zoomIn}
          aria-label={isZh ? '放大' : 'Zoom in'}
          className={iconBtnClass}
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  if (format === 'spreadsheet') {
    return (
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-muted-foreground" />
        <input
          type="search"
          value={controller.sheetSearch}
          onChange={(e) => controller.setSheetSearch(e.target.value)}
          placeholder={
            compact ? (isZh ? '筛选…' : 'Filter…') : isZh ? '筛选单元格内容…' : 'Filter cells…'
          }
          className={`h-7 rounded-[9px] border border-border/60 bg-muted/50 pl-7 pr-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:bg-background focus:outline-none focus:ring-1 focus:ring-border ${
            compact ? 'w-36 sm:w-44' : 'w-44'
          }`}
        />
      </div>
    );
  }

  return null;
}

export type AssetPreviewCanvasProps = {
  data: ArrayBuffer | Uint8Array | null;
  mimeType: string;
  filename: string;
  size: number;
  loading: boolean;
  error: string | null;
  onRetry?: () => void;
  allowDownload?: boolean;
  watermark?: string;
  initialPage?: number;
  initialSheet?: string;
  cMapUrl?: string;
  locale?: string;
  controller?: PreviewControllerState;
  showInlineToolbar?: boolean;
};

export function AssetPreviewCanvas({
  data,
  mimeType,
  filename,
  size,
  loading,
  error,
  onRetry,
  allowDownload = true,
  watermark,
  initialPage,
  initialSheet,
  cMapUrl,
  locale,
  controller: externalController,
  showInlineToolbar = false,
}: AssetPreviewCanvasProps) {
  const isZh = (locale ?? 'zh-CN').toLowerCase().startsWith('zh');
  const format = detectPreviewFormat(mimeType, filename);
  const internalController = usePreviewControllerState(format, initialPage);
  const controller = externalController ?? internalController;

  if (loading) {
    return (
      <div className="flex h-full min-h-[260px] w-full flex-col items-center justify-center gap-3 p-6">
        <div className="h-28 w-52 animate-pulse rounded-xl bg-muted/75" />
        <div className="h-3 w-36 animate-pulse rounded bg-muted/60" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full min-h-[240px] w-full flex-col items-center justify-center gap-3 p-6 text-center">
        <div className="text-sm font-medium text-destructive">
          {isZh ? '附件加载失败' : 'Failed to load attachment'}
        </div>
        <div className="max-w-md text-xs text-muted-foreground">{error}</div>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
          >
            {isZh ? '重试加载' : 'Retry'}
          </button>
        )}
      </div>
    );
  }

  if (!data || data.byteLength === 0) {
    return (
      <div className="flex h-full min-h-[200px] w-full flex-col items-center justify-center gap-1.5 px-6 text-center text-xs text-muted-foreground">
        <span>
          {data && data.byteLength === 0
            ? isZh
              ? '附件内容为空（0 B），暂无法解析预览'
              : 'Attachment content is empty (0 B)'
            : isZh
              ? '暂无可预览附件'
              : 'No attachment selected'}
        </span>
      </div>
    );
  }

  const handleDownload = () => {
    triggerBlobDownload(data, filename, mimeType);
  };

  const renderContent = () => {
    switch (format) {
      case 'pdf':
        return (
          <PdfViewer
            data={data}
            zoom={controller.pdfZoom}
            fitMode={controller.pdfFitMode}
            rotation={controller.rotation}
            currentPage={controller.pdfPage}
            initialPage={initialPage}
            cMapUrl={cMapUrl}
            locale={locale}
            onDocumentLoad={({ numPages }) => {
              controller.setPdfNumPages(numPages);
            }}
            onPageChange={(page) => controller.setPdfPage(page)}
            onFitScaleComputed={(scale) => controller.setPdfComputedFitScale(scale)}
          />
        );
      case 'docx':
        return <DocxViewer data={data} zoom={controller.docxZoom} locale={locale} />;
      case 'spreadsheet':
        return (
          <SpreadsheetViewer
            data={data}
            filename={filename}
            mimeType={mimeType}
            initialSheet={initialSheet}
            searchQuery={controller.sheetSearch}
            locale={locale}
          />
        );
      case 'image':
        return (
          <ImageViewer
            data={data}
            mimeType={mimeType}
            filename={filename}
            zoom={controller.imageZoom}
            rotation={controller.rotation}
            fitMode={controller.imageFitMode}
            onZoomChange={(z) => {
              controller.setImageFitMode('actual');
              controller.setImageZoom(z);
            }}
          />
        );
      case 'audio':
      case 'video':
        return (
          <MediaViewer
            kind={format}
            data={data}
            mimeType={mimeType}
            filename={filename}
            size={size}
            allowDownload={allowDownload}
          />
        );
      case 'markdown':
      case 'json':
      case 'code':
      case 'text':
        return <TextViewer kind={format} data={data} allowDownload={allowDownload} locale={locale} />;
      default:
        return (
          <div className="flex h-full min-h-[240px] w-full flex-col items-center justify-center gap-4 bg-muted/30 p-6 text-center dark:bg-muted/15">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-border bg-card shadow-xs">
              <FileText className="h-7 w-7 text-muted-foreground" />
            </div>
            <div className="space-y-1">
              <div className="max-w-md truncate text-sm font-medium text-foreground">{filename}</div>
              <div className="text-xs text-muted-foreground" title={mimeType || undefined}>
                {formatFileSize(size)} · {formatFriendlyFileType(mimeType, filename, locale)}
              </div>
              <p className="pt-1 text-xs text-muted-foreground">
                {isZh
                  ? '该文件格式暂不支持在线排版预览，请下载后使用本地应用打开。'
                  : 'Online preview is unavailable for this format. Download to open locally.'}
              </p>
            </div>
            {allowDownload && (
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground shadow-xs hover:opacity-90"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{isZh ? '下载文件' : 'Download File'}</span>
              </button>
            )}
          </div>
        );
    }
  };

  return (
    <div className="relative flex min-h-0 w-full flex-1 flex-col overflow-hidden">
      {showInlineToolbar && format !== 'unsupported' && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/25 px-3 py-1.5">
          <PreviewFormatControls controller={controller} locale={locale} />
        </div>
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {renderContent()}
        <WatermarkOverlay
          text={watermark}
          surface={
            format === 'pdf' || format === 'docx'
              ? 'light-paper'
              : format === 'image'
                ? 'media'
                : 'adaptive'
          }
        />
      </div>
    </div>
  );
}

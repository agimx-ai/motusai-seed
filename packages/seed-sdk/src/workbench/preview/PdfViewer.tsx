import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { loadPdfJs } from './engine-loaders.js';

export type PdfViewerProps = {
  data: ArrayBuffer | Uint8Array;
  zoom: number;
  fitMode: 'width' | 'custom';
  rotation: number;
  currentPage: number;
  initialPage?: number;
  cMapUrl?: string;
  locale?: string;
  onDocumentLoad?: (info: { numPages: number }) => void;
  onPageChange?: (page: number) => void;
  onFitScaleComputed?: (scale: number) => void;
};

type PageMetric = {
  pageNumber: number;
  width: number;
  height: number;
};

export function PdfViewer({
  data,
  zoom,
  fitMode,
  rotation,
  currentPage,
  initialPage,
  cMapUrl,
  locale,
  onDocumentLoad,
  onPageChange,
  onFitScaleComputed,
}: PdfViewerProps) {
  const isZh = (locale ?? 'zh-CN').toLowerCase().startsWith('zh');
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const canvasRefs = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const renderTasksRef = useRef<Map<number, RenderTask>>(new Map());
  const renderedKeysRef = useRef<Map<number, string>>(new Map());
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pageMetrics, setPageMetrics] = useState<PageMetric[]>([]);
  const [containerWidth, setContainerWidth] = useState<number>(820);
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1, 2]));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const programmaticScrollRef = useRef<number | null>(null);
  const lastReportedPageRef = useRef<number>(1);
  const initialScrolledRef = useRef(false);

  const onDocumentLoadRef = useRef(onDocumentLoad);
  onDocumentLoadRef.current = onDocumentLoad;
  const onPageChangeRef = useRef(onPageChange);
  onPageChangeRef.current = onPageChange;
  const onFitScaleComputedRef = useRef(onFitScaleComputed);
  onFitScaleComputedRef.current = onFitScaleComputed;

  // Measure scroll container width for Fit Width scaling
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = el.clientWidth;
      if (next > 80) setContainerWidth(next);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [loading, error]);

  // Load PDF document from an independent copy so cached ArrayBuffers are never detached by workers
  useEffect(() => {
    let cancelled = false;
    let activeTask: { destroy: () => Promise<void> } | null = null;
    let activeDoc: PDFDocumentProxy | null = null;

    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setPageMetrics([]);
    renderedKeysRef.current.clear();
    initialScrolledRef.current = false;

    void (async () => {
      try {
        const pdfjs = await loadPdfJs();
        if (cancelled) return;
        const copy =
          data instanceof Uint8Array
            ? new Uint8Array(data).slice()
            : new Uint8Array(data.slice(0));
        const loadingTask = pdfjs.getDocument({
          data: copy,
          ...(cMapUrl ? { cMapUrl, cMapPacked: true } : {}),
          useSystemFonts: true,
        });
        activeTask = loadingTask;
        const doc = await loadingTask.promise;
        if (cancelled) {
          void doc.destroy();
          return;
        }
        activeDoc = doc;

        const firstPage = await doc.getPage(1);
        const firstViewport = firstPage.getViewport({ scale: 1, rotation: 0 });
        const metrics: PageMetric[] = [];
        // Sample each page viewport size only up to 120 pages eagerly; fallback to page 1 ratio beyond
        const sampleCount = Math.min(doc.numPages, 120);
        for (let i = 1; i <= doc.numPages; i += 1) {
          if (i === 1) {
            metrics.push({ pageNumber: 1, width: firstViewport.width, height: firstViewport.height });
          } else if (i <= sampleCount) {
            const p = await doc.getPage(i);
            const vp = p.getViewport({ scale: 1, rotation: 0 });
            metrics.push({ pageNumber: i, width: vp.width, height: vp.height });
          } else {
            metrics.push({ pageNumber: i, width: firstViewport.width, height: firstViewport.height });
          }
        }
        if (cancelled) {
          void doc.destroy();
          return;
        }

        setPdfDoc(doc);
        setPageMetrics(metrics);
        const targetInitial =
          typeof initialPage === 'number' && initialPage >= 1 && initialPage <= doc.numPages
            ? Math.floor(initialPage)
            : 1;
        setVisiblePages(new Set([Math.max(1, targetInitial - 1), targetInitial, Math.min(doc.numPages, targetInitial + 1)]));
        lastReportedPageRef.current = targetInitial;
        setLoading(false);
        onDocumentLoadRef.current?.({ numPages: doc.numPages });
      } catch (cause) {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      for (const task of renderTasksRef.current.values()) {
        try {
          task.cancel();
        } catch {
          // ignore
        }
      }
      renderTasksRef.current.clear();
      if (activeDoc) {
        void activeDoc.destroy();
      } else if (activeTask) {
        void activeTask.destroy().catch(() => undefined);
      }
    };
  }, [data, cMapUrl, initialPage]);

  const normalizedRotation = ((rotation % 360) + 360) % 360;
  const firstMetric = pageMetrics[0];
  const rotatedBaseWidth = firstMetric
    ? normalizedRotation === 90 || normalizedRotation === 270
      ? firstMetric.height
      : firstMetric.width
    : 595;

  const effectiveScale =
    fitMode === 'width'
      ? Math.max(0.4, Math.min(2.5, (containerWidth - 52) / Math.max(200, rotatedBaseWidth)))
      : zoom;

  useEffect(() => {
    if (fitMode === 'width' && pageMetrics.length > 0) {
      onFitScaleComputedRef.current?.(effectiveScale);
    }
  }, [fitMode, effectiveScale, pageMetrics.length]);

  // Initial jump when initialPage > 1
  useEffect(() => {
    if (!pdfDoc || pageMetrics.length === 0 || initialScrolledRef.current) return;
    initialScrolledRef.current = true;
    const target =
      typeof initialPage === 'number' && initialPage >= 1 && initialPage <= pageMetrics.length
        ? Math.floor(initialPage)
        : 1;
    if (target > 1) {
      const el = pageRefs.current.get(target);
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ block: 'start' });
      }
    }
  }, [pdfDoc, pageMetrics.length, initialPage]);

  // Respond to external currentPage changes (button / input)
  useEffect(() => {
    if (!pdfDoc || pageMetrics.length === 0) return;
    if (lastReportedPageRef.current === currentPage) return;
    lastReportedPageRef.current = currentPage;
    const el = pageRefs.current.get(currentPage);
    if (el && typeof el.scrollIntoView === 'function') {
      programmaticScrollRef.current = currentPage;
      el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      const timer = window.setTimeout(() => {
        if (programmaticScrollRef.current === currentPage) {
          programmaticScrollRef.current = null;
        }
      }, 450);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [currentPage, pdfDoc, pageMetrics.length]);

  // Track visible pages via IntersectionObserver
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root || pageMetrics.length === 0) return;

    if (typeof IntersectionObserver === 'undefined') {
      const all = new Set<number>();
      for (const m of pageMetrics) all.add(m.pageNumber);
      setVisiblePages(all);
      return;
    }

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const num = Number((entry.target as HTMLElement).dataset.pageNumber);
          if (!Number.isFinite(num)) continue;
          if (entry.isIntersecting) ratios.set(num, entry.intersectionRatio);
          else ratios.delete(num);
        }

        if (ratios.size > 0) {
          let bestPage = 1;
          let bestRatio = -1;
          for (const [num, ratio] of ratios.entries()) {
            if (ratio > bestRatio) {
              bestRatio = ratio;
              bestPage = num;
            }
          }

          const expanded = new Set<number>();
          for (const num of ratios.keys()) {
            expanded.add(num);
            if (num > 1) expanded.add(num - 1);
            if (num < pageMetrics.length) expanded.add(num + 1);
          }
          setVisiblePages(expanded);

          if (programmaticScrollRef.current === null && bestPage !== lastReportedPageRef.current) {
            lastReportedPageRef.current = bestPage;
            onPageChangeRef.current?.(bestPage);
          }
        }
      },
      { root, rootMargin: '320px 0px', threshold: [0, 0.2, 0.5, 0.8] },
    );

    for (const m of pageMetrics) {
      const el = pageRefs.current.get(m.pageNumber);
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [pageMetrics]);

  // Render visible canvases when doc / scale / rotation / visiblePages change
  useEffect(() => {
    if (!pdfDoc || pageMetrics.length === 0) return;
    let cancelled = false;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    for (const pageNum of visiblePages) {
      const canvas = canvasRefs.current.get(pageNum);
      if (!canvas) continue;
      const renderKey = `${effectiveScale.toFixed(3)}:${normalizedRotation}:${dpr}`;
      if (renderedKeysRef.current.get(pageNum) === renderKey) continue;

      const prevTask = renderTasksRef.current.get(pageNum);
      if (prevTask) {
        try {
          prevTask.cancel();
        } catch {
          // ignore
        }
        renderTasksRef.current.delete(pageNum);
      }

      void (async () => {
        try {
          const page: PDFPageProxy = await pdfDoc.getPage(pageNum);
          if (cancelled) return;
          const viewport = page.getViewport({ scale: effectiveScale, rotation: normalizedRotation });
          const pixelWidth = Math.max(1, Math.floor(viewport.width * dpr));
          const pixelHeight = Math.max(1, Math.floor(viewport.height * dpr));

          if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
          }
          canvas.style.width = `${Math.round(viewport.width)}px`;
          canvas.style.height = `${Math.round(viewport.height)}px`;

          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          const task = page.render({ canvasContext: ctx, viewport });
          renderTasksRef.current.set(pageNum, task);
          await task.promise;
          if (!cancelled) {
            renderedKeysRef.current.set(pageNum, renderKey);
          }
        } catch (err) {
          const name = (err as { name?: string })?.name;
          if (name !== 'RenderingCancelledException' && !cancelled) {
            // Leave page uncached so next visibility trigger can retry
            renderedKeysRef.current.delete(pageNum);
          }
        } finally {
          renderTasksRef.current.delete(pageNum);
        }
      })();
    }

    return () => {
      cancelled = true;
    };
  }, [pdfDoc, pageMetrics.length, visiblePages, effectiveScale, normalizedRotation]);

  if (loading) {
    return (
      <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-2.5 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
        <span>{isZh ? '正在解析 PDF 文档…' : 'Rendering PDF document…'}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center">
        <div className="text-sm font-medium text-destructive">
          {isZh ? 'PDF 解析失败' : 'Failed to load PDF'}
        </div>
        <div className="max-w-md text-xs text-muted-foreground">{error}</div>
      </div>
    );
  }

  return (
    <div
      ref={scrollContainerRef}
      data-slot="pdf-preview-scroll"
      className="h-full w-full overflow-auto bg-muted/45 px-5 pt-6 pb-16 dark:bg-muted/20"
    >
      <div className="mx-auto flex flex-col items-center gap-5">
        {pageMetrics.map((metric) => {
          const w = normalizedRotation === 90 || normalizedRotation === 270 ? metric.height : metric.width;
          const h = normalizedRotation === 90 || normalizedRotation === 270 ? metric.width : metric.height;
          const rawWidth = Math.max(120, Math.round(w * effectiveScale));
          const rawHeight = Math.max(120, Math.round(h * effectiveScale));
          const maxFitWidth = Math.max(120, containerWidth - 44);
          const pxWidth = fitMode === 'width' ? Math.min(rawWidth, maxFitWidth) : rawWidth;
          const pxHeight =
            fitMode === 'width' && rawWidth > maxFitWidth
              ? Math.max(120, Math.round((rawHeight * pxWidth) / rawWidth))
              : rawHeight;

          return (
            <div
              key={metric.pageNumber}
              ref={(el) => {
                if (el) pageRefs.current.set(metric.pageNumber, el);
                else pageRefs.current.delete(metric.pageNumber);
              }}
              data-page-number={metric.pageNumber}
              className="relative shrink-0 overflow-hidden rounded-md border border-border/50 bg-white shadow-sm"
              style={{ width: `${pxWidth}px`, height: `${pxHeight}px` }}
            >
              <canvas
                ref={(el) => {
                  if (el) canvasRefs.current.set(metric.pageNumber, el);
                  else canvasRefs.current.delete(metric.pageNumber);
                }}
                className="block"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

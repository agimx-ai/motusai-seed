import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { loadDocxPreview } from './engine-loaders.js';

export type DocxViewerProps = {
  data: ArrayBuffer | Uint8Array;
  zoom: number;
  locale?: string;
};

const DOCX_SCOPED_CSS = `
  .seed-docx-host .docx-wrapper {
    background: transparent !important;
    padding: 20px 24px 64px !important;
    display: block !important;
    width: max-content !important;
    min-width: 100% !important;
    box-sizing: border-box !important;
  }
  .seed-docx-host .docx-wrapper > section.docx {
    background: #ffffff !important;
    color: #111827 !important;
    box-shadow: 0 4px 20px rgba(15, 23, 42, 0.08), 0 1px 3px rgba(15, 23, 42, 0.06) !important;
    border-radius: 6px;
    margin: 0 auto 20px !important;
    overflow-wrap: break-word;
  }
  .seed-docx-host .docx-wrapper > section.docx:last-child {
    margin-bottom: 0 !important;
  }
  .dark .seed-docx-host .docx-wrapper > section.docx,
  [data-theme='dark'] .seed-docx-host .docx-wrapper > section.docx {
    box-shadow: 0 6px 28px rgba(0, 0, 0, 0.45), 0 1px 4px rgba(0, 0, 0, 0.35) !important;
  }
`;

export function DocxViewer({ data, zoom, locale }: DocxViewerProps) {
  const isZh = (locale ?? 'zh-CN').toLowerCase().startsWith('zh');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const styleRef = useRef<HTMLDivElement | null>(null);
  const [fitScale, setFitScale] = useState(1);
  const [measuredSize, setMeasuredSize] = useState<{ width: number; height: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const outer = scrollRef.current;
    if (!outer) return;
    const recomputeFit = () => {
      const available = outer.clientWidth;
      const pageEl = hostRef.current?.querySelector('section.docx') as HTMLElement | null;
      const naturalWidth = pageEl ? pageEl.offsetWidth + 48 : hostRef.current?.scrollWidth || 842;
      const naturalHeight = hostRef.current?.scrollHeight || 0;
      if (available > 120 && naturalWidth > available - 8) {
        setFitScale(Math.max(0.45, Math.floor(((available - 8) / naturalWidth) * 1000) / 1000));
      } else {
        setFitScale(1);
      }
      if (naturalWidth > 0 && naturalHeight > 0) {
        setMeasuredSize((prev) =>
          prev && prev.width === naturalWidth && prev.height === naturalHeight
            ? prev
            : { width: naturalWidth, height: naturalHeight },
        );
      }
    };
    recomputeFit();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(recomputeFit);
    ro.observe(outer);
    if (hostRef.current) ro.observe(hostRef.current);
    return () => ro.disconnect();
  }, [loading]);

  useEffect(() => {
    const bodyEl = hostRef.current;
    const styleEl = styleRef.current;
    if (!bodyEl) return;

    let cancelled = false;
    setLoading(true);
    setError(null);
    bodyEl.innerHTML = '';
    if (styleEl) styleEl.innerHTML = '';

    void (async () => {
      try {
        const engine = await loadDocxPreview();
        if (cancelled || !hostRef.current) return;
        const bufferCopy =
          data instanceof Uint8Array
            ? new Uint8Array(data).slice().buffer
            : data.slice(0);
        await engine.renderAsync(bufferCopy, hostRef.current, styleRef.current ?? undefined, {
          className: 'docx',
          inWrapper: true,
          ignoreWidth: false,
          ignoreHeight: false,
          ignoreFonts: false,
          breakPages: true,
          ignoreLastRenderedPageBreak: true,
          experimental: false,
          trimXmlDeclaration: true,
          useBase64URL: true,
        });
        if (cancelled) return;
        const pageNodes = hostRef.current?.querySelectorAll<HTMLElement>('section.docx') ?? [];
        for (const pageNode of pageNodes) {
          const cs = window.getComputedStyle(pageNode);
          const padTop = Number.parseFloat(cs.paddingTop) || 0;
          const padLeft = Number.parseFloat(cs.paddingLeft) || 0;
          if (padTop < 24 && padLeft < 24) {
            pageNode.style.padding = '36px 44px';
          }
        }
        setLoading(false);
      } catch (cause) {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (hostRef.current) hostRef.current.innerHTML = '';
      if (styleRef.current) styleRef.current.innerHTML = '';
    };
  }, [data]);

  const effectiveScale = Number((zoom * fitScale).toFixed(3));

  return (
    <div
      ref={scrollRef}
      data-slot="docx-preview-scroll"
      className="relative h-full w-full overflow-auto bg-muted/45 dark:bg-muted/20"
    >
      <style>{DOCX_SCOPED_CSS}</style>
      {loading && (
        <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-2.5 text-sm text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin text-primary" />
          <span>{isZh ? '正在渲染 Word 文档…' : 'Rendering Word document…'}</span>
        </div>
      )}
      {error && (
        <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center">
          <div className="text-sm font-medium text-destructive">
            {isZh ? 'Word 文档解析失败' : 'Failed to render Word document'}
          </div>
          <div className="max-w-md text-xs text-muted-foreground">{error}</div>
        </div>
      )}
      <div
        className={effectiveScale !== 1 && measuredSize ? 'mx-auto overflow-hidden' : 'mx-auto w-full'}
        style={
          effectiveScale !== 1 && measuredSize
            ? {
                width: `${Math.floor(measuredSize.width * effectiveScale)}px`,
                height: `${Math.ceil(measuredSize.height * effectiveScale)}px`,
              }
            : undefined
        }
      >
        <div
          className="origin-top-left"
          style={
            effectiveScale !== 1
              ? {
                  transform: `scale(${effectiveScale})`,
                  width: measuredSize
                    ? `${measuredSize.width}px`
                    : `${(100 / effectiveScale).toFixed(2)}%`,
                }
              : undefined
          }
        >
          <div ref={styleRef} />
          <div ref={hostRef} className="seed-docx-host min-h-[160px]" />
        </div>
      </div>
    </div>
  );
}

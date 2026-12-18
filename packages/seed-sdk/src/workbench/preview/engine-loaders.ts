import type * as PdfJsType from 'pdfjs-dist';
import type * as XlsxType from '@e965/xlsx';

export type PdfJsEngine = typeof PdfJsType;
export type DocxPreviewEngine = {
  renderAsync: (
    data: Blob | ArrayBuffer | Uint8Array,
    bodyContainer: HTMLElement,
    styleContainer?: HTMLElement,
    userOptions?: Record<string, unknown>,
  ) => Promise<unknown>;
};
export type XlsxEngine = typeof XlsxType;

export type PreviewEngineLoaders = {
  loadPdf?: () => Promise<{ pdfjs: PdfJsEngine; pdfjsWorker?: unknown }>;
  loadDocx?: () => Promise<DocxPreviewEngine>;
  loadXlsx?: () => Promise<XlsxEngine>;
};

let customLoaders: PreviewEngineLoaders = {};
let defaultPdfJsPromise: Promise<PdfJsEngine> | null = null;
let defaultDocxPromise: Promise<DocxPreviewEngine> | null = null;
let defaultXlsxPromise: Promise<XlsxEngine> | null = null;

export function configurePreviewEngineLoaders(loaders: PreviewEngineLoaders): void {
  customLoaders = { ...customLoaders, ...loaders };
  defaultPdfJsPromise = null;
  defaultDocxPromise = null;
  defaultXlsxPromise = null;
}

function attachInThreadWorker(pdfjsWorker: unknown): void {
  if (!pdfjsWorker || typeof pdfjsWorker !== 'object') return;
  const g = globalThis as Record<string, unknown>;
  if (!g.pdfjsWorker) {
    g.pdfjsWorker = pdfjsWorker;
  }
}

export async function loadPdfJs(): Promise<PdfJsEngine> {
  if (customLoaders.loadPdf) {
    const mod = await customLoaders.loadPdf();
    if (mod.pdfjsWorker) attachInThreadWorker(mod.pdfjsWorker);
    return mod.pdfjs;
  }
  if (!defaultPdfJsPromise) {
    defaultPdfJsPromise = (async () => {
      const [pdfjs, workerMod] = await Promise.all([
        import('pdfjs-dist'),
        // @ts-expect-error pdfjs-dist ships minified worker without d.ts
        import('pdfjs-dist/build/pdf.worker.min.mjs'),
      ]);
      attachInThreadWorker(workerMod);
      return pdfjs;
    })().catch((err) => {
      defaultPdfJsPromise = null;
      throw err;
    });
  }
  return defaultPdfJsPromise;
}

export async function loadDocxPreview(): Promise<DocxPreviewEngine> {
  if (customLoaders.loadDocx) {
    return customLoaders.loadDocx();
  }
  if (!defaultDocxPromise) {
    const loader: Promise<DocxPreviewEngine> = import('docx-preview')
      .then((mod) => ({ renderAsync: mod.renderAsync }))
      .catch((err) => {
        defaultDocxPromise = null;
        throw err;
      });
    defaultDocxPromise = loader;
    return loader;
  }
  return defaultDocxPromise;
}

export async function loadXlsxEngine(): Promise<XlsxEngine> {
  if (customLoaders.loadXlsx) {
    return customLoaders.loadXlsx();
  }
  if (!defaultXlsxPromise) {
    defaultXlsxPromise = import('@e965/xlsx').catch((err) => {
      defaultXlsxPromise = null;
      throw err;
    });
  }
  return defaultXlsxPromise;
}

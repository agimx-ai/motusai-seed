import { randomUUID } from 'node:crypto';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserWindow } from 'electron';

export { buildStyledHtml } from './html-builder';

const DEFAULT_VISUAL_RENDER_TIMEOUT_MS = 30_000;

export type VisualRenderWindow = {
  loadFile(filePath: string): Promise<void>;
  setContentSize(width: number, height: number): void;
  isDestroyed(): boolean;
  destroy(): void;
  webContents: {
    printToPDF(options: {
      printBackground?: boolean;
      pageSize?: 'A4' | 'Letter';
      margins?: { top?: number; bottom?: number; left?: number; right?: number };
    }): Promise<Uint8Array>;
    executeJavaScript(code: string): Promise<unknown>;
    capturePage(): Promise<{ toPNG(): Buffer }>;
    once(event: 'render-process-gone', listener: (event: unknown, details: { reason: string }) => void): unknown;
    once(
      event: 'did-fail-load',
      listener: (event: unknown, errorCode: number, errorDescription: string) => void,
    ): unknown;
    removeListener(event: 'render-process-gone' | 'did-fail-load', listener: (...args: any[]) => void): unknown;
  };
};

function createDefaultVisualWindow(): VisualRenderWindow {
  return new BrowserWindow({
    show: false,
    width: 1024,
    height: 768,
    backgroundColor: '#ffffff',
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
}

/**
 * Renders self-contained HTML into `.pdf` or `.png` using a hidden sandboxed Electron `BrowserWindow`,
 * protected by hard timeout and `render-process-gone` / `did-fail-load` guards.
 */
export async function renderHtmlWithElectron(
  html: string,
  format: 'pdf' | 'png',
  options?: { timeoutMs?: number; createWindow?: () => VisualRenderWindow },
): Promise<Buffer> {
  const timeoutMs = Math.max(50, options?.timeoutMs ?? DEFAULT_VISUAL_RENDER_TIMEOUT_MS);
  const tempPath = join(tmpdir(), `seed-export-${randomUUID()}.html`);
  await writeFile(tempPath, html, 'utf8');
  const win = (options?.createWindow ?? createDefaultVisualWindow)();

  let timer: NodeJS.Timeout | null = null;
  let onRenderGone: ((event: unknown, details: { reason: string }) => void) | null = null;
  let onFailLoad: ((event: unknown, errorCode: number, errorDescription: string) => void) | null = null;

  const guardPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      try {
        if (!win.isDestroyed()) {
          win.destroy();
        }
      } catch {
        // Ignore cleanup failure after timeout.
      }
      reject(new Error(`渲染 ${format.toUpperCase()} 超时，请精简导出内容后重试。`));
    }, timeoutMs);
    timer.unref?.();

    onRenderGone = (_event, details) => {
      reject(new Error(`离屏渲染进程异常退出（${details?.reason || 'unknown'}），未影响主界面运行。`));
    };
    win.webContents.once('render-process-gone', onRenderGone);

    onFailLoad = (_event, errorCode, errorDescription) => {
      if (errorCode === -3) return;
      reject(new Error(`渲染 ${format.toUpperCase()} 加载失败（${errorDescription || errorCode}）。`));
    };
    win.webContents.once('did-fail-load', onFailLoad);
  });

  const renderWork = async (): Promise<Buffer> => {
    await win.loadFile(tempPath);
    if (format === 'pdf') {
      const pdfBytes = await win.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
      });
      return Buffer.from(pdfBytes);
    }

    const measuredHeight = await win.webContents
      .executeJavaScript('Math.ceil(document.documentElement.scrollHeight)')
      .catch(() => 768);
    const targetHeight = Math.max(400, Math.min(12_000, Number(measuredHeight) || 768));
    win.setContentSize(1024, targetHeight);
    await new Promise((r) => setTimeout(r, 60));
    const image = await win.webContents.capturePage();
    return image.toPNG();
  };

  try {
    return await Promise.race([renderWork(), guardPromise]);
  } finally {
    if (timer) clearTimeout(timer);
    if (onRenderGone) win.webContents.removeListener('render-process-gone', onRenderGone);
    if (onFailLoad) win.webContents.removeListener('did-fail-load', onFailLoad);
    if (!win.isDestroyed()) {
      win.destroy();
    }
    await rm(tempPath, { force: true }).catch(() => undefined);
  }
}

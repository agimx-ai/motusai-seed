import { fork } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: class {},
  utilityProcess: { fork: vi.fn() },
}));

import type { ExportWorkerChildMessage, ExportWorkerParentMessage } from './export-protocol';
import { WorkbenchExportRunner, type IsolatedExportWorkerProcess } from './export-runner';
import { attachExportWorkerChannel } from './export-worker';
import { renderHtmlWithElectron, type VisualRenderWindow } from './html-visual';
import { WorkbenchLocalFileReader } from '../workbench-attachments';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createInProcessPairedWorker(): {
  worker: IsolatedExportWorkerProcess;
  detach: () => void;
} {
  const toChild = new Set<(msg: ExportWorkerParentMessage) => void>();
  const toParent = new Set<(msg: ExportWorkerChildMessage) => void>();
  const onExit = new Set<(code: number) => void>();
  let exited = false;

  const detach = attachExportWorkerChannel({
    onMessage(handler) {
      toChild.add(handler);
      return () => toChild.delete(handler);
    },
    postMessage(message) {
      for (const listener of [...toParent]) {
        listener(message);
      }
    },
    exit(code) {
      if (exited) return;
      exited = true;
      for (const listener of [...onExit]) {
        listener(code);
      }
    },
  });

  const worker: IsolatedExportWorkerProcess = {
    postMessage(message) {
      for (const listener of [...toChild]) {
        listener(message);
      }
    },
    onMessage(handler) {
      toParent.add(handler);
      return () => toParent.delete(handler);
    },
    onExit(handler) {
      onExit.add(handler);
      return () => onExit.delete(handler);
    },
    kill() {
      detach();
      if (!exited) {
        exited = true;
        for (const listener of [...onExit]) {
          listener(1);
        }
      }
    },
  };

  return { worker, detach };
}

function wrapNodeChildProcess(scriptPath: string, mode: string): IsolatedExportWorkerProcess {
  const child = fork(scriptPath, [mode], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  return {
    postMessage(message) {
      child.send(message);
    },
    onMessage(handler) {
      const listener = (msg: unknown) => handler(msg as ExportWorkerChildMessage);
      child.on('message', listener);
      return () => child.off('message', listener);
    },
    onExit(handler) {
      const listener = (code: number | null) => handler(code ?? 1);
      child.on('exit', listener);
      return () => child.off('exit', listener);
    },
    kill() {
      if (!child.killed) {
        child.kill('SIGKILL');
      }
    },
  };
}

describe('workbench export worker & process isolation runner', () => {
  it('routes datasetQuery pagination and base64 visual rendering through worker protocol end-to-end', async () => {
    const outDir = await makeTempDir('seed-export-runner-e2e-');
    const spawnSpy = vi.fn((_workerPath: string, _options: { maxHeapMb: number }) => createInProcessPairedWorker().worker);
    const runner = new WorkbenchExportRunner({
      spawnWorker: spawnSpy,
    });

    const queryDataset = vi.fn(async (_datasetId: string, query: Record<string, unknown>) => {
      const page = Number(query.page ?? 1);
      if (page === 1) {
        return { rows: [{ sku: 'A01', qty: 10 }, { sku: 'A02', qty: 20 }], has_more: true };
      }
      return { rows: [{ sku: 'A03', qty: 30 }], has_more: false };
    });

    const xlsxRes = await runner.export(
      {
        format: 'xlsx',
        filename: '子进程数据集导出',
        datasetQuery: { datasetId: 'inv.stock' },
      },
      { outputDir: outDir, queryDataset },
    );

    expect(spawnSpy).toHaveBeenCalledWith(expect.any(String), { maxHeapMb: 1024 });
    expect(queryDataset).toHaveBeenCalledTimes(2);
    expect(xlsxRes.fileName).toBe('子进程数据集导出.xlsx');
    expect(xlsxRes.rowCount).toBe(3);

    const reader = new WorkbenchLocalFileReader();
    const readSheet = await reader.read({ path: xlsxRes.filePath });
    expect(readSheet.kind).toBe('xlsx');
    if (readSheet.kind === 'xlsx') {
      expect(readSheet.rows).toHaveLength(3);
      expect(readSheet.rows[2]).toEqual({ sku: 'A03', qty: '30' });
    }

    const renderVisual = vi.fn(async (html: string, format: 'pdf' | 'png') => {
      expect(format).toBe('pdf');
      expect(html).toContain('季度结论');
      return Buffer.from('%PDF-1.7\nworker-ok');
    });

    const pdfRes = await runner.export(
      {
        format: 'pdf',
        filename: '季度结论',
        markdown: '# 季度结论\n\n业务指标达标。',
      },
      { outputDir: outDir, renderVisual },
    );

    expect(renderVisual).toHaveBeenCalledTimes(1);
    expect((await readFile(pdfRes.filePath)).toString('utf8')).toBe('%PDF-1.7\nworker-ok');
  });

  it('isolates crashes, enforces timeouts, limits concurrency, and cleans up on dispose using real OS child processes', async () => {
    const dir = await makeTempDir('seed-export-os-proc-');
    const scriptPath = join(dir, 'fake-export-worker.mjs');
    await writeFile(
      scriptPath,
      [
        "import { writeFileSync } from 'node:fs';",
        "import { join } from 'node:path';",
        'const mode = process.argv[2];',
        "process.on('message', (msg) => {",
        "  if (!msg || msg.type !== 'run') return;",
        "  if (mode === 'ok') {",
        "    const out = join(msg.outputDir, 'isolated.txt');",
        "    writeFileSync(out, 'isolated\\n', 'utf8');",
        "    process.send?.({ type: 'done', ok: true, result: { ok: true, fileName: 'isolated.txt', filePath: out, directory: msg.outputDir, format: 'txt', sizeBytes: 9 } });",
        '    setTimeout(() => process.exit(0), 10);',
        "  } else if (mode === 'crash') {",
        '    process.exit(137);',
        "  } else if (mode === 'hang') {",
        '    setTimeout(() => {}, 30_000);',
        '  }',
        '});',
        '',
      ].join('\n'),
      'utf8',
    );

    // 1. Normal isolated OS child process
    const okRunner = new WorkbenchExportRunner({
      spawnWorker: () => wrapNodeChildProcess(scriptPath, 'ok'),
    });
    const okRes = await okRunner.export({ format: 'txt', filename: 'isolated', content: 'x' }, { outputDir: dir });
    expect(okRes.fileName).toBe('isolated.txt');
    expect(existsSync(okRes.filePath)).toBe(true);

    // 2. Sudden child exit (e.g. OOM exit 137) does not crash parent and rejects cleanly
    const crashRunner = new WorkbenchExportRunner({
      spawnWorker: () => wrapNodeChildProcess(scriptPath, 'crash'),
    });
    await expect(
      crashRunner.export({ format: 'txt', filename: 'boom', content: 'x' }, { outputDir: dir }),
    ).rejects.toThrow('导出进程异常退出（退出码 137）');
    expect(crashRunner.activeCount).toBe(0);

    // 3. Hung worker is killed on timeoutMs
    const hangRunner = new WorkbenchExportRunner({
      timeoutMs: 120,
      spawnWorker: () => wrapNodeChildProcess(scriptPath, 'hang'),
    });
    await expect(
      hangRunner.export({ format: 'txt', filename: 'slow', content: 'x' }, { outputDir: dir }),
    ).rejects.toThrow('导出任务超时，已终止后台导出进程。');
    expect(hangRunner.activeCount).toBe(0);

    // 4. Concurrency guard + dispose() aborts in-flight worker cleanly
    const cappedRunner = new WorkbenchExportRunner({
      maxConcurrent: 1,
      timeoutMs: 10_000,
      spawnWorker: () => wrapNodeChildProcess(scriptPath, 'hang'),
    });
    const inFlight = cappedRunner.export({ format: 'txt', filename: 'first', content: 'x' }, { outputDir: dir });
    await expect(
      cappedRunner.export({ format: 'txt', filename: 'second', content: 'y' }, { outputDir: dir }),
    ).rejects.toThrow('当前同时进行的导出任务过多，请稍后重试。');

    cappedRunner.dispose();
    await expect(inFlight).rejects.toThrow('应用正在关闭，导出任务已取消。');
    expect(cappedRunner.activeCount).toBe(0);
  });

  it('aborts offscreen PDF/PNG render on render-process-gone and timeout while cleaning up temp HTML and window', async () => {
    const createMockWindow = (behavior: 'gone' | 'hang'): {
      win: VisualRenderWindow;
      destroyed: () => boolean;
      loadedPath: () => string | null;
    } => {
      const emitter = new EventEmitter();
      let isGone = false;
      let capturedPath: string | null = null;

      const win: VisualRenderWindow = {
        async loadFile(filePath) {
          capturedPath = filePath;
          if (behavior === 'gone') {
            setTimeout(() => emitter.emit('render-process-gone', {}, { reason: 'oom' }), 15);
          }
          await new Promise<void>(() => undefined);
        },
        setContentSize() {},
        isDestroyed: () => isGone,
        destroy() {
          isGone = true;
        },
        webContents: {
          async printToPDF() {
            return new Uint8Array();
          },
          async executeJavaScript() {
            return 768;
          },
          async capturePage() {
            return { toPNG: () => Buffer.alloc(0) };
          },
          once(event, listener) {
            emitter.once(event, listener);
            return emitter;
          },
          removeListener(event, listener) {
            emitter.removeListener(event, listener);
            return emitter;
          },
        },
      };

      return { win, destroyed: () => isGone, loadedPath: () => capturedPath };
    };

    const goneMock = createMockWindow('gone');
    await expect(
      renderHtmlWithElectron('<html><body>test</body></html>', 'png', {
        timeoutMs: 2_000,
        createWindow: () => goneMock.win,
      }),
    ).rejects.toThrow('离屏渲染进程异常退出（oom），未影响主界面运行。');
    expect(goneMock.destroyed()).toBe(true);
    expect(goneMock.loadedPath()).not.toBeNull();
    expect(existsSync(goneMock.loadedPath()!)).toBe(false);

    const hangMock = createMockWindow('hang');
    await expect(
      renderHtmlWithElectron('<html><body>hang</body></html>', 'pdf', {
        timeoutMs: 80,
        createWindow: () => hangMock.win,
      }),
    ).rejects.toThrow('渲染 PDF 超时，请精简导出内容后重试。');
    expect(hangMock.destroyed()).toBe(true);
    expect(hangMock.loadedPath()).not.toBeNull();
    expect(existsSync(hangMock.loadedPath()!)).toBe(false);
  });
});

import { join } from 'node:path';
import { utilityProcess } from 'electron';
import type { ExportWorkerChildMessage, ExportWorkerParentMessage } from './export-protocol';
import type {
  WorkbenchExportDeps,
  WorkbenchExportInput,
  WorkbenchExportResult,
} from './workbench-exporter';

export type IsolatedExportWorkerProcess = {
  postMessage(message: ExportWorkerParentMessage): void;
  onMessage(handler: (message: ExportWorkerChildMessage) => void): () => void;
  onExit(handler: (code: number) => void): () => void;
  kill(): void;
};

export type WorkbenchExportRunnerOptions = {
  timeoutMs?: number;
  maxConcurrent?: number;
  maxHeapMb?: number;
  workerPath?: string;
  spawnWorker?: (workerPath: string, options: { maxHeapMb: number }) => IsolatedExportWorkerProcess;
};

const DEFAULT_EXPORT_TIMEOUT_MS = 15 * 60 * 1_000;
const DEFAULT_MAX_CONCURRENT_EXPORTS = 3;
const DEFAULT_WORKER_MAX_HEAP_MB = 1024;

function createElectronUtilityWorker(
  workerPath: string,
  options: { maxHeapMb: number },
): IsolatedExportWorkerProcess {
  const child = utilityProcess.fork(workerPath, [], {
    serviceName: 'MotusAI Seed Workbench Exporter',
    execArgv: [`--max-old-space-size=${options.maxHeapMb}`],
    env: {
      ...process.env,
      SEED_EXPORT_WORKER: '1',
    },
  });

  return {
    postMessage(message) {
      child.postMessage(message);
    },
    onMessage(handler) {
      const listener = (raw: unknown) => {
        handler(raw as ExportWorkerChildMessage);
      };
      child.on('message', listener);
      return () => {
        child.off('message', listener);
      };
    },
    onExit(handler) {
      const listener = (code: number) => {
        handler(code);
      };
      child.on('exit', listener);
      return () => {
        child.off('exit', listener);
      };
    },
    kill() {
      try {
        child.kill();
      } catch {
        // Ignore kill errors if process already exited.
      }
    },
  };
}

type ActiveExportJob = {
  worker: IsolatedExportWorkerProcess;
  abort(reason: string): void;
};

/**
 * Runs each heavy export job inside a short-lived, memory-capped Electron `utilityProcess` so CPU-bound
 * OOXML/ZIP generation and potential OOM faults remain completely isolated from the Main process.
 */
export class WorkbenchExportRunner {
  private readonly timeoutMs: number;
  private readonly maxConcurrent: number;
  private readonly maxHeapMb: number;
  private readonly workerPath: string;
  private readonly spawnWorker: (workerPath: string, options: { maxHeapMb: number }) => IsolatedExportWorkerProcess;
  private readonly activeJobs = new Set<ActiveExportJob>();
  private disposed = false;

  constructor(options?: WorkbenchExportRunnerOptions) {
    this.timeoutMs = Math.max(50, options?.timeoutMs ?? DEFAULT_EXPORT_TIMEOUT_MS);
    this.maxConcurrent = Math.max(1, options?.maxConcurrent ?? DEFAULT_MAX_CONCURRENT_EXPORTS);
    this.maxHeapMb = Math.max(64, options?.maxHeapMb ?? DEFAULT_WORKER_MAX_HEAP_MB);
    this.workerPath = options?.workerPath ?? join(__dirname, 'export-worker.js');
    this.spawnWorker = options?.spawnWorker ?? createElectronUtilityWorker;
  }

  get activeCount(): number {
    return this.activeJobs.size;
  }

  async export(input: WorkbenchExportInput, deps: WorkbenchExportDeps): Promise<WorkbenchExportResult> {
    if (this.disposed) {
      throw new Error('应用正在关闭，导出任务已取消。');
    }
    if (this.activeJobs.size >= this.maxConcurrent) {
      throw new Error('当前同时进行的导出任务过多，请稍后重试。');
    }

    const worker = this.spawnWorker(this.workerPath, { maxHeapMb: this.maxHeapMb });

    return await new Promise<WorkbenchExportResult>((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | null = null;
      let unsubMessage: (() => void) | null = null;
      let unsubExit: (() => void) | null = null;

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        this.activeJobs.delete(job);
        unsubMessage?.();
        unsubExit?.();
      };

      const safePost = (message: ExportWorkerParentMessage) => {
        if (settled) return;
        try {
          worker.postMessage(message);
        } catch {
          // Worker exited before host callback finished; exit listener handles rejection.
        }
      };

      const finishResolve = (result: WorkbenchExportResult) => {
        if (settled) return;
        settled = true;
        cleanup();
        const killFallback = setTimeout(() => worker.kill(), 1000);
        killFallback.unref?.();
        resolve(result);
      };

      const finishReject = (error: Error, shouldKill = false) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (shouldKill) {
          worker.kill();
        }
        reject(error);
      };

      const job: ActiveExportJob = {
        worker,
        abort(reason: string) {
          finishReject(new Error(reason), true);
        },
      };
      this.activeJobs.add(job);

      timer = setTimeout(() => {
        finishReject(new Error('导出任务超时，已终止后台导出进程。'), true);
      }, this.timeoutMs);
      timer.unref?.();

      const handleHostCall = async (
        requestId: string,
        fn: () => Promise<unknown>,
      ): Promise<void> => {
        try {
          const result = await fn();
          safePost({ type: 'host.result', requestId, ok: true, result });
        } catch (error) {
          safePost({
            type: 'host.result',
            requestId,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      };

      unsubMessage = worker.onMessage((msg) => {
        if (!msg || typeof msg !== 'object' || settled) return;
        if (msg.type === 'host.queryDataset') {
          void handleHostCall(msg.requestId, async () => {
            if (!deps.queryDataset) {
              throw new Error('当前上下文不支持直接导出企业数据集。');
            }
            return await deps.queryDataset(msg.datasetId, msg.query);
          });
          return;
        }
        if (msg.type === 'host.queryLocalTable') {
          void handleHostCall(msg.requestId, async () => {
            if (!deps.queryLocalTable) {
              throw new Error('当前上下文不支持直接导出本地数据表。');
            }
            return await deps.queryLocalTable(msg.spec);
          });
          return;
        }
        if (msg.type === 'host.renderVisual') {
          void handleHostCall(msg.requestId, async () => {
            if (!deps.renderVisual) {
              throw new Error(`当前运行环境不支持导出 ${msg.format.toUpperCase()} 文件。`);
            }
            const buffer = await deps.renderVisual(msg.html, msg.format);
            return { base64: buffer.toString('base64') };
          });
          return;
        }
        if (msg.type === 'done') {
          if (msg.ok) {
            finishResolve(msg.result);
          } else {
            const err = Object.assign(new Error(msg.error || '导出失败。'), {
              ...(msg.errorCode ? { code: msg.errorCode } : {}),
            });
            finishReject(err, true);
          }
        }
      });

      unsubExit = worker.onExit((code) => {
        if (settled) return;
        finishReject(
          new Error(`导出进程异常退出（退出码 ${code}），可能是导出数据量过大导致内存超限。`),
          false,
        );
      });

      try {
        worker.postMessage({
          type: 'run',
          input,
          outputDir: deps.outputDir,
        });
      } catch (error) {
        finishReject(error instanceof Error ? error : new Error(String(error)), true);
      }
    });
  }

  dispose(): void {
    this.disposed = true;
    for (const job of [...this.activeJobs]) {
      job.abort('应用正在关闭，导出任务已取消。');
    }
  }
}

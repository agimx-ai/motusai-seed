import { randomUUID } from 'node:crypto';
import type { ExportWorkerChildMessage, ExportWorkerParentMessage } from './export-protocol';
import {
  exportWorkbenchFile,
  type ExportDatasetPageResult,
  type ExportLocalTableSpec,
} from './workbench-exporter';

export type ExportWorkerChannel = {
  onMessage(handler: (message: ExportWorkerParentMessage) => void): () => void;
  postMessage(message: ExportWorkerChildMessage): void;
  exit?: (code: number) => void;
};

type PendingHostRequest = {
  resolve(value: unknown): void;
  reject(error: Error): void;
};

export function attachExportWorkerChannel(channel: ExportWorkerChannel): () => void {
  const pendingHostCalls = new Map<string, PendingHostRequest>();
  let running = false;

  const invokeHost = async (
    buildMessage: (requestId: string) => ExportWorkerChildMessage,
  ): Promise<unknown> => {
    const requestId = randomUUID();
    return await new Promise<unknown>((resolve, reject) => {
      pendingHostCalls.set(requestId, { resolve, reject });
      try {
        channel.postMessage(buildMessage(requestId));
      } catch (error) {
        pendingHostCalls.delete(requestId);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  };

  const rejectAllPending = (reason: string): void => {
    for (const [id, entry] of pendingHostCalls) {
      pendingHostCalls.delete(id);
      entry.reject(new Error(reason));
    }
  };

  const unsubscribe = channel.onMessage((raw) => {
    if (!raw || typeof raw !== 'object') return;
    if (raw.type === 'host.result') {
      const pending = pendingHostCalls.get(raw.requestId);
      if (!pending) return;
      pendingHostCalls.delete(raw.requestId);
      if (raw.ok) pending.resolve(raw.result);
      else pending.reject(new Error(raw.error || '宿主服务调用失败。'));
      return;
    }

    if (raw.type !== 'run') return;
    if (running) {
      channel.postMessage({
        type: 'done',
        ok: false,
        error: '导出子进程正在执行其他任务。',
        errorCode: 'export_worker_busy',
      });
      return;
    }
    running = true;

    void exportWorkbenchFile(raw.input, {
      outputDir: raw.outputDir,
      queryDataset: async (datasetId: string, query: Record<string, unknown>) =>
        (await invokeHost((requestId) => ({
          type: 'host.queryDataset',
          requestId,
          datasetId,
          query,
        }))) as ExportDatasetPageResult,
      queryLocalTable: async (spec: ExportLocalTableSpec) =>
        (await invokeHost((requestId) => ({
          type: 'host.queryLocalTable',
          requestId,
          spec,
        }))) as { rows: Array<Record<string, unknown>> },
      renderVisual: async (html: string, format: 'pdf' | 'png') => {
        const res = (await invokeHost((requestId) => ({
          type: 'host.renderVisual',
          requestId,
          html,
          format,
        }))) as { base64?: string } | null;
        if (!res || typeof res.base64 !== 'string') {
          throw new Error('离屏视觉渲染返回结果无效。');
        }
        return Buffer.from(res.base64, 'base64');
      },
    })
      .then((result) => {
        channel.postMessage({ type: 'done', ok: true, result });
        setTimeout(() => channel.exit?.(0), 15).unref?.();
      })
      .catch((error) => {
        rejectAllPending('导出任务已终止。');
        const message = error instanceof Error ? error.message : String(error);
        const errorCode =
          error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
            ? error.code
            : undefined;
        channel.postMessage({
          type: 'done',
          ok: false,
          error: message,
          ...(errorCode ? { errorCode } : {}),
        });
        setTimeout(() => channel.exit?.(1), 15).unref?.();
      });
  });

  return () => {
    unsubscribe();
    rejectAllPending('导出通道已关闭。');
  };
}

type ElectronUtilityParentPort = {
  on(event: 'message', listener: (event: { data: unknown }) => void): void;
  off?(event: 'message', listener: (event: { data: unknown }) => void): void;
  removeListener?(event: 'message', listener: (event: { data: unknown }) => void): void;
  postMessage(message: unknown): void;
};

function bootstrapIfSpawnedWorker(): void {
  if (process.env.SEED_EXPORT_WORKER !== '1') return;

  const proc = process as unknown as {
    parentPort?: ElectronUtilityParentPort;
    send?: (message: unknown) => void;
  };

  let postRaw: ((message: ExportWorkerChildMessage) => void) | null = null;

  if (proc.parentPort) {
    const port = proc.parentPort;
    postRaw = (message) => port.postMessage(message);
    attachExportWorkerChannel({
      onMessage(handler) {
        const listener = (event: { data: unknown }) => {
          handler(event.data as ExportWorkerParentMessage);
        };
        port.on('message', listener);
        return () => {
          port.off?.('message', listener);
          port.removeListener?.('message', listener);
        };
      },
      postMessage(message) {
        port.postMessage(message);
      },
      exit(code) {
        process.exit(code);
      },
    });
  } else if (typeof proc.send === 'function') {
    const sendFn = proc.send.bind(process);
    postRaw = (message) => sendFn(message);
    attachExportWorkerChannel({
      onMessage(handler) {
        const listener = (message: unknown) => {
          handler(message as ExportWorkerParentMessage);
        };
        process.on('message', listener);
        return () => {
          process.off('message', listener);
        };
      },
      postMessage(message) {
        sendFn(message);
      },
      exit(code) {
        process.exit(code);
      },
    });
  } else {
    return;
  }

  const reportFatal = (error: unknown) => {
    try {
      postRaw?.({
        type: 'done',
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        errorCode: 'export_worker_fatal',
      });
    } catch {
      // Ignore secondary IPC errors while crashing.
    }
    setTimeout(() => process.exit(1), 15).unref?.();
  };

  process.on('uncaughtException', reportFatal);
  process.on('unhandledRejection', reportFatal);
}

bootstrapIfSpawnedWorker();

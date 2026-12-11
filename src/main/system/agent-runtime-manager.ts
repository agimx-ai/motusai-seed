import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { utilityProcess, type UtilityProcess } from 'electron';
import type {
  BuiltinAgentOperation,
  BuiltinAgentRunEvent,
  BuiltinAgentRunState,
  BuiltinAgentRuntimeCommand,
  BuiltinAgentRuntimeEvent,
  BuiltinAgentRuntimeStartConfig,
} from '../../shared/agent-runtime';
import type { DiagnosticTraceContext } from '../../shared/diagnostic-trace';

type Pending = { resolve(value: unknown): void; reject(error: Error): void; timer: NodeJS.Timeout };

/**
 * Supervises Seed's built-in pi-agent runtime as an isolated Electron Utility Process.
 * Main never executes pi-agent directly in the Electron main process.
 */
export class AgentRuntimeManager {
  private child: UtilityProcess | null = null;
  private config: BuiltinAgentRuntimeStartConfig | null = null;
  private readyPromise: Promise<{ piVersion: string }> | null = null;
  private resolveReady: ((value: { piVersion: string }) => void) | null = null;
  private rejectReady: ((error: Error) => void) | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private stopping = false;
  private startedAt = 0;
  private retryCount = 0;
  private readonly pending = new Map<string, Pending>();

  constructor(
    private readonly serviceName: string,
    private readonly invokeHost: (
      service: string,
      args: Record<string, unknown>,
      trace?: DiagnosticTraceContext,
    ) => Promise<unknown>,
    private readonly onRunChanged: (ownerId: string, run: BuiltinAgentRunState) => void = () => undefined,
    private readonly onFailure: (event: string, error: Error) => void = () => undefined,
    private readonly onOutput: (stream: 'stdout' | 'stderr', chunk: string) => void = () => undefined,
    private readonly onRunEvent: (
      ownerId: string,
      contextId: string,
      sessionId: string,
      runId: string,
      event: BuiltinAgentRunEvent,
    ) => void = () => undefined,
    private readonly onSkillsChanged: () => void = () => undefined,
  ) {}

  async start(config: BuiltinAgentRuntimeStartConfig): Promise<{ piVersion: string }> {
    this.stopping = false;
    this.config = config;
    if (this.child && this.readyPromise) return await this.readyPromise;
    return await this.spawn();
  }

  configureLocale(locale: string) {
    if (this.config) this.config = { ...this.config, locale };
    this.child?.postMessage({ type: 'configure', locale } satisfies BuiltinAgentRuntimeCommand);
  }

  private spawn(): Promise<{ piVersion: string }> {
    if (!this.config) throw new Error('Built-in Agent Runtime configuration is missing.');
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    const workerPath = join(__dirname, '../../agent-runtime/worker.mjs');
    const child = utilityProcess.fork(workerPath, [], {
      serviceName: `${this.serviceName} Agent Runtime`,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    this.startedAt = Date.now();
    this.readyPromise = new Promise<{ piVersion: string }>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });

    child.stdout?.on('data', (chunk: Buffer) => this.onOutput('stdout', chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => this.onOutput('stderr', chunk.toString('utf8')));
    child.on('message', (message) => {
      void this.handleEvent(child, message as BuiltinAgentRuntimeEvent);
    });
    child.on('exit', (code) => {
      if (this.child !== child) return;
      this.child = null;
      const error = Object.assign(new Error(`内置 Agent 进程已退出（${code}）。`), {
        code: 'agent_runtime_process_gone',
      });
      this.rejectReady?.(error);
      this.readyPromise = null;
      this.resolveReady = null;
      this.rejectReady = null;
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
      this.pending.clear();
      if (this.stopping || !this.config) return;
      this.onFailure('agent_runtime.process.gone', error);
      this.retryCount = Date.now() - this.startedAt > 60_000 ? 0 : this.retryCount + 1;
      const delay = Math.min(30_000, 500 * 2 ** Math.min(this.retryCount, 6));
      this.restartTimer = setTimeout(() => {
        this.restartTimer = null;
        if (!this.stopping && this.config) void this.spawn().catch(() => undefined);
      }, delay);
    });

    const startupTimeout = setTimeout(() => child.kill(), 30_000);
    void this.readyPromise.finally(() => clearTimeout(startupTimeout)).catch(() => undefined);
    child.postMessage({ type: 'start', config: this.config } satisfies BuiltinAgentRuntimeCommand);
    return this.readyPromise;
  }

  private async handleEvent(child: UtilityProcess, event: BuiltinAgentRuntimeEvent) {
    if (this.child !== child) return;
    if (event.type === 'ready') {
      this.resolveReady?.({ piVersion: event.piVersion });
      return;
    }
    if (event.type === 'run.changed') {
      this.onRunChanged(event.owner_id, event.run);
      return;
    }
    if (event.type === 'run.event') {
      this.onRunEvent(event.owner_id, event.context_id, event.session_id, event.run_id, event.event);
      return;
    }
    if (event.type === 'skills.changed') {
      this.onSkillsChanged();
      return;
    }
    if (event.type === 'diagnostic') {
      this.onFailure(
        event.event,
        Object.assign(new Error(event.message), {
          name: event.error_name || 'Error',
          stack: event.error_stack,
        }),
      );
      return;
    }
    if (event.type === 'result') {
      const pending = this.pending.get(event.requestId);
      if (!pending) return;
      this.pending.delete(event.requestId);
      clearTimeout(pending.timer);
      if (event.ok) pending.resolve(event.result);
      else {
        pending.reject(
          Object.assign(new Error(event.error || '内置 Agent 调用失败。'), {
            code: event.errorCode || 'agent_runtime_error',
          }),
        );
      }
      return;
    }
    if (event.type === 'host.invoke') {
      try {
        const result = await this.invokeHost(event.service, event.arguments, event.trace);
        if (this.child === child) {
          child.postMessage({
            type: 'host.result',
            requestId: event.requestId,
            ok: true,
            result,
          } satisfies BuiltinAgentRuntimeCommand);
        }
      } catch (error) {
        if (this.child === child) {
          child.postMessage({
            type: 'host.result',
            requestId: event.requestId,
            ok: false,
            error: error instanceof Error ? error.message : String(error),
            errorCode:
              error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
                ? error.code
                : 'host_service_failed',
            ...(error && typeof error === 'object' && 'billing' in error
              ? { errorBilling: (error as { billing?: unknown }).billing }
              : {}),
          } satisfies BuiltinAgentRuntimeCommand);
        }
      }
    }
  }

  async call<T = unknown>(
    operation: BuiltinAgentOperation,
    signal?: AbortSignal,
    trace?: DiagnosticTraceContext,
  ): Promise<T> {
    signal?.throwIfAborted();
    if (this.stopping) throw new Error('内置 Agent 进程已停止。');
    if (!this.child) {
      if (!this.config) throw new Error('内置 Agent 进程尚未初始化。');
      await this.spawn();
    } else if (this.readyPromise) {
      await this.readyPromise;
    }
    const child = this.child;
    if (!child) throw new Error('内置 Agent 进程不可用。');
    const requestId = randomUUID();
    return await new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        this.child?.postMessage({ type: 'cancel', requestId } satisfies BuiltinAgentRuntimeCommand);
      };
      const cleanup = () => signal?.removeEventListener('abort', onAbort);
      signal?.addEventListener('abort', onAbort, { once: true });
      const timer = setTimeout(() => {
        onAbort();
        cleanup();
        this.pending.delete(requestId);
        reject(Object.assign(new Error('内置 Agent 请求超时。'), { code: 'agent_runtime_timeout' }));
      }, 10 * 60_000);
      this.pending.set(requestId, {
        resolve: (value) => {
          cleanup();
          resolve(value as T);
        },
        reject: (error) => {
          cleanup();
          reject(error);
        },
        timer,
      });
      child.postMessage({ type: 'call', requestId, operation, trace } satisfies BuiltinAgentRuntimeCommand);
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    const child = this.child;
    if (!child) return;
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        if (this.child === child) this.child = null;
        resolve();
      };
      const timeout = setTimeout(() => {
        child.kill();
        finish();
      }, 5_000);
      child.once('exit', finish);
      child.postMessage({ type: 'stop' } satisfies BuiltinAgentRuntimeCommand);
    });
  }
}

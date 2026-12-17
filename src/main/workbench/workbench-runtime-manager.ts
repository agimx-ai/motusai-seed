import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { app, utilityProcess, type UtilityProcess } from 'electron';
import type {
  WorkbenchBundleSource,
  WorkbenchExternalDebugSession,
  WorkbenchPublishedBundle,
  WorkbenchRuntimeCommand,
  WorkbenchRuntimeEvent,
  WorkbenchRuntimeOperation,
  WorkbenchRuntimeStartConfig,
  WorkbenchSeedAppProgress,
} from '../../shared/workbench';
import type { DiagnosticTraceContext } from '../../shared/diagnostic-trace';
import type { ObservationStore } from '../observation-store';

type PendingCall = {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timeout: NodeJS.Timeout;
};

function sanitizeWorkbenchScopeSegment(orgId: string): string {
  const safe = orgId.trim().replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!safe || safe === '.' || safe === '..') {
    throw new Error('Invalid workbench organization scope.');
  }
  return safe;
}

export class WorkbenchRuntimeManager {
  private child: UtilityProcess | null = null;
  private readyPromise: Promise<void> | null = null;
  private readonly pending = new Map<string, PendingCall>();
  private readonly bundles = new Map<string, WorkbenchPublishedBundle>();
  private readonly stagingBundles = new Map<string, WorkbenchPublishedBundle>();
  private readonly expectedExitChildren = new WeakSet<UtilityProcess>();
  private scopeOrgId: string | null = null;
  private stopping = false;
  private restartCount = 0;

  constructor(
    private readonly dataPath: string,
    private readonly getLocale: () => string,
    private readonly invokeHostService: (service: string, args: Record<string, unknown>) => Promise<unknown>,
    private readonly onBundlePublished: (bundle: WorkbenchPublishedBundle) => void,
    private readonly diagnostics?: ObservationStore,
    private readonly onBundlePreview?: (bundle: WorkbenchPublishedBundle) => void,
    private readonly onExternalDebugChanged?: (appId: string, session: WorkbenchExternalDebugSession | null) => void,
    private readonly onSeedAppProgress?: (progress: WorkbenchSeedAppProgress) => void,
  ) {}

  getScope(): string | null {
    return this.scopeOrgId;
  }

  rootDir(): string {
    return join(this.dataPath, 'workbench');
  }

  async setScope(orgId: string | null): Promise<boolean> {
    if (this.stopping) return false;
    const next = orgId?.trim() || null;
    if (next) sanitizeWorkbenchScopeSegment(next);
    if (next === this.scopeOrgId) return false;
    this.scopeOrgId = next;
    if (this.child && this.readyPromise) {
      await this.call({ type: 'scope.set', organizationId: next });
    }
    return true;
  }

  getCachedBundle(appId: string): WorkbenchPublishedBundle | undefined {
    return this.bundles.get(appId);
  }

  async ensureStarted(): Promise<void> {
    if (this.readyPromise) return await this.readyPromise;
    if (this.stopping) throw new Error('Workbench runtime is stopping.');

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const workerPath = join(__dirname, '../../workbench-runtime/worker.mjs');
      const child = utilityProcess.fork(workerPath, [], {
        serviceName: 'MotusAI Seed Workbench Runtime',
        ...(app.isPackaged ? {
          env: {
            ...process.env,
            ESBUILD_BINARY_PATH: join(
              process.resourcesPath,
              'app.asar.unpacked/node_modules/@esbuild',
              `${process.platform}-${process.arch}`,
              process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild',
            ),
          },
        } : {}),
      });
      this.child = child;
      let settled = false;

      const startupTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.readyPromise = null;
        reject(new Error('Workbench runtime startup timed out.'));
        try {
          child.kill();
        } catch {
          // Ignore kill errors.
        }
      }, 20_000);

      child.on('message', (raw: unknown) => {
        const message = raw as WorkbenchRuntimeEvent;
        if (!message || typeof message !== 'object') return;
        if (message.type === 'ready') {
          if (!settled) {
            settled = true;
            clearTimeout(startupTimer);
            this.restartCount = 0;
            resolve();
          }
          return;
        }
        if (message.type === 'result') {
          const entry = this.pending.get(message.requestId);
          if (!entry) return;
          this.pending.delete(message.requestId);
          clearTimeout(entry.timeout);
          if (message.ok) entry.resolve(message.result);
          else {
            entry.reject(
              Object.assign(new Error(message.error || 'Workbench runtime operation failed.'), {
                code: message.errorCode || 'workbench_runtime_error',
              }),
            );
          }
          return;
        }
        if (message.type === 'bundle.published') {
          this.bundles.set(message.bundle.appId, message.bundle);
          this.stagingBundles.delete(message.bundle.appId);
          this.onBundlePublished(message.bundle);
          return;
        }
        if (message.type === 'bundle.staging_preview') {
          this.stagingBundles.set(message.bundle.appId, message.bundle);
          this.onBundlePreview?.(message.bundle);
          return;
        }
        if (message.type === 'external_debug.changed') {
          this.onExternalDebugChanged?.(message.appId, message.session);
          return;
        }
        if (message.type === 'seedapp.progress') {
          this.onSeedAppProgress?.(message.progress);
          return;
        }
        if (message.type === 'host.invoke') {
          void this.invokeHostService(message.service, message.arguments)
            .then((result) => {
              this.post({ type: 'host.result', requestId: message.requestId, ok: true, result });
            })
            .catch((error) => {
              const code =
                error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
                  ? error.code
                  : 'host_service_failed';
              this.post({
                type: 'host.result',
                requestId: message.requestId,
                ok: false,
                error: error instanceof Error ? error.message : String(error),
                errorCode: code,
              });
            });
          return;
        }
        if (message.type === 'diagnostic') {
          this.diagnostics?.record({
            level: 'error',
            source: 'main',
            event: message.event,
            message: message.message,
            ...(message.error_name ? { error_name: message.error_name } : {}),
            ...(message.error_stack ? { error_stack: message.error_stack } : {}),
          });
        }
      });

      child.on('exit', (code) => {
        clearTimeout(startupTimer);
        if (this.child === child) this.child = null;
        this.readyPromise = null;
        const exitError = Object.assign(new Error(`Workbench runtime exited unexpectedly (code ${code}).`), {
          code: 'workbench_runtime_exited',
        });
        if (!settled) {
          settled = true;
          reject(exitError);
        }
        for (const [requestId, entry] of this.pending.entries()) {
          this.pending.delete(requestId);
          clearTimeout(entry.timeout);
          entry.reject(exitError);
        }
        if (!this.stopping && !this.expectedExitChildren.has(child) && code !== 0 && this.restartCount < 3) {
          this.restartCount += 1;
          this.diagnostics?.record({
            level: 'warn',
            source: 'main',
            event: 'workbench_runtime.restarting',
            message: `Workbench runtime exited with code ${code}; restarting (attempt ${this.restartCount}).`,
          });
        }
      });

      const tscBinaryPath = join(
        app.isPackaged ? process.resourcesPath : app.getAppPath(),
        'node_modules',
        '.bin',
        process.platform === 'win32' ? 'tsc.cmd' : 'tsc',
      );
      const startConfig: WorkbenchRuntimeStartConfig = {
        rootDir: this.rootDir(),
        locale: this.getLocale(),
        appVersion: app.getVersion(),
        tscBinaryPath,
        scopeOrgId: this.scopeOrgId,
      };
      this.post({ type: 'start', config: startConfig });
    });

    return await this.readyPromise;
  }

  private post(command: WorkbenchRuntimeCommand) {
    this.child?.postMessage(command);
  }

  async call<T = unknown>(operation: WorkbenchRuntimeOperation, timeoutMs?: number, trace?: DiagnosticTraceContext): Promise<T> {
    await this.ensureStarted();
    const effectiveTimeoutMs =
      timeoutMs ?? (operation.type === 'packages.install' || operation.type === 'seedapp.import' ? 180_000 : 60_000);
    const requestId = randomUUID();
    return await new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(requestId);
        reject(Object.assign(new Error(`Workbench runtime call timed out: ${operation.type}`), { code: 'workbench_timeout' }));
      }, effectiveTimeoutMs);
      this.pending.set(requestId, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timeout,
      });
      this.post({ type: 'call', requestId, operation, ...(trace ? { trace } : {}) });
    });
  }

  async getBundle(
    appId: string,
    source: WorkbenchBundleSource = 'published',
  ): Promise<WorkbenchPublishedBundle | null> {
    if (source === 'staging') {
      const cachedPreview = this.stagingBundles.get(appId);
      if (cachedPreview) return cachedPreview;
      const preview = await this.call<WorkbenchPublishedBundle | null>({ type: 'app.bundle', appId, source: 'staging' });
      if (!preview) return null;
      this.stagingBundles.set(appId, preview);
      return preview;
    }
    const cached = this.bundles.get(appId);
    if (cached) return cached;
    const bundle = await this.call<WorkbenchPublishedBundle>({ type: 'app.bundle', appId, source: 'published' });
    this.bundles.set(appId, bundle);
    return bundle;
  }

  async stop(): Promise<void> {
    this.stopping = true;
    await this.stopWorker();
  }

  private async stopWorker(): Promise<void> {
    const child = this.child;
    this.child = null;
    this.readyPromise = null;
    for (const [requestId, entry] of this.pending.entries()) {
      this.pending.delete(requestId);
      clearTimeout(entry.timeout);
      entry.reject(new Error('Workbench runtime stopped.'));
    }
    if (!child) return;
    this.expectedExitChildren.add(child);
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // Ignore kill errors.
        }
        resolve();
      }, 2_000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        child.postMessage({ type: 'stop' } satisfies WorkbenchRuntimeCommand);
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
}

import Ajv, { type ValidateFunction } from 'ajv';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import * as pluginSdk from '@motus-ai/seed-sdk';
import { pluginBundle, pluginServiceConstructor } from '../shared/plugin-bundle';
import {
  capabilityProtocolDescriptor,
  pluginCapabilitySchema,
  pluginConsumesMethod as canConsume,
} from '../shared/plugin-capability';
import {
  canonicalSeedCapabilityApprovalPayload,
  seedNetworkPermissions,
  type SeedCapabilityHandler,
  type SeedConnectionDescriptor,
  type SeedConnectionHandle,
  type SeedConnectionSnapshot,
  type SeedConnectionStatus,
  type SeedInvocationPrincipal,
  type SeedLocalApiRegistration,
  type SeedPluginCapabilityInvocation,
} from '@motus-ai/seed-sdk';
import type { PluginInvokeContext, PluginHostServices } from './plugin-runtime';
import type {
  CapsPluginDescriptor,
  NativePluginRuntimeSnapshot,
  SeedPluginRuntimeDefinition,
} from '../shared/contracts';
import { resolveSeedLocalizedText } from '../shared/plugin-manifest';
import type { GlobalTaskActivityObserver } from './global-task-activity-observer';
import type { DiagnosticTraceContext, HostDiagnosticEvent } from '../shared/diagnostic-trace';
import { isCreditAmount } from '../shared/credit-amount';
import { BillingReceipt } from './billing-receipt';
import { pluginErrorBilling, pluginErrorCode } from '../shared/plugin-error';
import { BUILTIN_AGENT_STORAGE_ID } from '../shared/agent-runtime';
import type { SeedBilledCapabilityResult } from '@motus-ai/seed-sdk';

type MethodValidators = { input?: ValidateFunction; output?: ValidateFunction };
type InvocationTaskScope = {
  activity: { requestId: string; taskId: string; operation: string };
  observedLocally: boolean;
  pending: number;
  handlerReturned: boolean;
  terminal: boolean;
  failed: boolean;
};
type ConnectionRegistration = {
  snapshot: SeedConnectionSnapshot;
  disposed: boolean;
  reconnect?: () => void | Promise<void>;
  dispose(): Promise<void>;
};

const localApiMethods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', '*']);
const networkPermissions = new Set<string>(seedNetworkPermissions);
const connectionStates = new Set([
  'idle',
  'connecting',
  'connected',
  'reconnecting',
  'disconnecting',
  'disconnected',
  'failed',
]);

function localApiRegistration(
  plugin: SeedPluginRuntimeDefinition,
  registration: SeedLocalApiRegistration,
): SeedLocalApiRegistration {
  if (typeof registration.handle !== 'function')
    throw new Error(`原生插件 ${plugin.package_id} 的本地 HTTP API 缺少处理器。`);
  const origins = [...new Set(registration.allowed_origins)];
  if (
    !origins.length ||
    origins.length > 16 ||
    origins.some(
      (origin) =>
        typeof origin !== 'string' ||
        origin.length > 256 ||
        origin.includes('*') ||
        !/^[a-z][a-z0-9+.-]*:\/\/[^\s/]+$/i.test(origin),
    )
  )
    throw new Error(`原生插件 ${plugin.package_id} 声明了无效的本地 HTTP Origin。`);
  const clientIds = [...new Set(registration.allowed_client_ids)];
  if (!clientIds.length || clientIds.length > 16 || clientIds.some((id) => !/^[a-z0-9][a-z0-9._-]{2,127}$/.test(id))) {
    throw new Error(`原生插件 ${plugin.package_id} 声明了无效的本地客户端 ID。`);
  }
  if (!registration.routes.length || registration.routes.length > 64) {
    throw new Error(`原生插件 ${plugin.package_id} 的本地 HTTP 路由数量无效。`);
  }
  const routes = registration.routes.map((route) => {
    const method = route.method.toUpperCase();
    const segments = route.path.split('/').filter(Boolean);
    const validPath =
      route.path.startsWith('/') &&
      route.path !== '/' &&
      route.path !== '/v1' &&
      !route.path.startsWith('/v1/') &&
      !route.path.includes('?') &&
      !route.path.includes('#') &&
      segments.every(
        (segment, index) =>
          /^[a-zA-Z0-9._-]+$/.test(segment) ||
          /^:[a-zA-Z][a-zA-Z0-9_]*$/.test(segment) ||
          (segment === '*' && index === segments.length - 1),
      );
    if (
      !localApiMethods.has(method) ||
      !validPath ||
      route.path === '/clients/authorize' ||
      (route.activity !== undefined && !['foreground', 'background', 'stream'].includes(route.activity))
    ) {
      throw new Error(`原生插件 ${plugin.package_id} 声明了无效或保留的本地 HTTP 路由：${route.method} ${route.path}`);
    }
    return {
      method,
      path: route.path,
      ...(route.public ? { public: true } : {}),
      ...(route.activity ? { activity: route.activity } : {}),
    };
  });
  const routeKeys = new Set(routes.map((route) => `${route.method}\0${route.path}`));
  if (routeKeys.size !== routes.length) throw new Error(`原生插件 ${plugin.package_id} 重复声明了本地 HTTP 路由。`);
  return { allowed_origins: origins, allowed_client_ids: clientIds, routes, handle: registration.handle };
}

function validatorError(validator: ValidateFunction) {
  return (validator.errors || [])
    .slice(0, 5)
    .map((error) => `${error.instancePath || '/'} ${error.message || '不符合 schema'}`)
    .join('；');
}

function pluginFingerprint(plugin: SeedPluginRuntimeDefinition) {
  return JSON.stringify(plugin);
}

function invocationTaskId(context: PluginInvokeContext) {
  if (!context.context || typeof context.context !== 'object' || Array.isArray(context.context))
    return context.request_id;
  const taskContext = context.context as Record<string, unknown>;
  const taskId = String(taskContext.task_id || taskContext.run_id || '').trim();
  return taskId || context.request_id;
}

function isPluginConsumable(capability: CapsPluginDescriptor) {
  return capability.exposure !== 'local';
}

function isMethodAvailableOnThisPlatform(method: CapsPluginDescriptor['methods'][number]) {
  return !method.platforms || method.platforms.some((platform) => platform === process.platform);
}

function pluginError(error: unknown, capability: CapsPluginDescriptor, locale: string) {
  const source = error instanceof Error ? error : new Error(String(error));
  const code =
    error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
      ? String((error as { code: string }).code)
      : 'plugin_invoke_error';
  const params =
    error &&
    typeof error === 'object' &&
    (error as { params?: unknown }).params &&
    typeof (error as { params?: unknown }).params === 'object'
      ? (error as { params: Record<string, unknown> }).params
      : {};
  const localized = capability.errors?.[code];
  if (!localized) return source;
  const template = resolveSeedLocalizedText(localized, locale, source.message);
  const message = template.replace(/\{([a-z][a-z0-9_.-]*)\}/g, (placeholder, key: string) => {
    const value = params[key];
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : placeholder;
  });
  return Object.assign(new Error(message), {
    code,
    params,
    cause: source,
    ...(source.message && source.message !== message ? { detail: source.message } : {}),
  });
}

/** Protocol router and isolated, class-based plugin service lifecycle host. */
export class SeedPluginHost {
  private readonly services = new Map<string, pluginSdk.PluginService>();
  private readonly registeredCapabilities = new Map<
    string,
    Map<string, { definition: pluginSdk.CapabilityDefinition; descriptor: CapsPluginDescriptor }>
  >();
  private plugins: SeedPluginRuntimeDefinition[] = [];
  private readonly ajv = new Ajv({ allErrors: true, strict: false, validateFormats: false });
  private readonly validators = new Map<string, MethodValidators>();
  private readonly serviceOwners = new Map<string, pluginSdk.Component>();
  private readonly nativeCapabilities = new Map<string, Map<string, SeedCapabilityHandler>>();
  private readonly localApis = new Map<string, SeedLocalApiRegistration>();
  private readonly invocationChain = new AsyncLocalStorage<{ id: string; chain: string[]; active: boolean; signal?: AbortSignal }>();
  private readonly activeInvocationScopes = new Map<string, { id: string; chain: string[]; active: boolean; signal?: AbortSignal }>();
  // Node-free services cannot propagate AsyncLocalStorage ancestry. Retain the
  // conservative wait-graph guard for calls without a traced native lineage.
  private readonly consumptionEdges = new Map<string, Map<string, number>>();

  private reachesConsumer(from: string, target: string, seen = new Set<string>()): boolean {
    if (from === target) return true;
    if (seen.has(from)) return false;
    seen.add(from);
    return [...(this.consumptionEdges.get(from)?.keys() ?? [])].some((next) => this.reachesConsumer(next, target, seen));
  }

  private currentInvocationScope() {
    const scope = this.invocationChain.getStore();
    if (scope?.active) scope.signal?.throwIfAborted();
    return scope?.active ? scope : undefined;
  }

  private async withInvocationScope<T>(chain: string[], work: () => Promise<T>, id: string = randomUUID(), signal?: AbortSignal): Promise<T> {
    const scope = { id, chain, active: true, signal };
    this.activeInvocationScopes.set(id, scope);
    try { return await this.invocationChain.run(scope, work); }
    finally {
      // Async descendants retain the object, but cease to inherit this call after it returns.
      scope.active = false;
      this.activeInvocationScopes.delete(id);
    }
  }
  private readonly diagnosticTrace = new AsyncLocalStorage<DiagnosticTraceContext>();
  private readonly invocationTasks = new AsyncLocalStorage<InvocationTaskScope>();
  private readonly billingReceipts = new AsyncLocalStorage<BillingReceipt>();
  private readonly pluginTaskControllers = new Map<string, Set<AbortController>>();
  private readonly pluginConnections = new Map<string, Map<string, ConnectionRegistration>>();
  private readonly remoteSnapshots = new Map<string, NativePluginRuntimeSnapshot>();
  private remoteConfigurationFingerprint = '';

  constructor(
    private readonly runtime: PluginHostServices,
    private readonly taskActivityObserver?: GlobalTaskActivityObserver,
    private readonly nativeExecution: 'local' | 'remote' = 'local',
    private readonly runtimeChanged?: (packageId: string, snapshot: NativePluginRuntimeSnapshot) => void,
    private readonly cloudBilling = false,
    private readonly hostDiagnostic?: (event: HostDiagnosticEvent) => void,
  ) {}

  activeDiagnosticTrace() {
    return this.diagnosticTrace.getStore();
  }

  async withBillingReceipt(work: () => Promise<unknown>): Promise<SeedBilledCapabilityResult> {
    const parent = this.billingReceipts.getStore();
    const receipt = new BillingReceipt();
    parent?.begin();
    try {
      const result = await this.billingReceipts.run(receipt, work);
      return { result, billing: receipt.snapshot() };
    } catch (error) {
      // Business failure is not billing uncertainty. Charging/transport paths
      // mark uncertainty themselves; preserve their authoritative snapshot.
      throw Object.assign(error instanceof Error ? error : new Error(String(error)), { billing: receipt.snapshot() });
    } finally {
      parent?.merge(receipt.snapshot());
      parent?.end();
    }
  }

  async withDiagnosticTrace<T>(trace: DiagnosticTraceContext | undefined, work: () => Promise<T> | T): Promise<T> {
    return trace ? await this.diagnosticTrace.run(trace, work) : await work();
  }

  private emitHostDiagnostic(event: HostDiagnosticEvent) {
    try {
      this.hostDiagnostic?.(event);
    } catch {
      /* Diagnostics cannot interrupt plugin execution. */
    }
  }

  private finishInvocationScope(scope: InvocationTaskScope) {
    if (scope.terminal || !scope.handlerReturned || scope.pending > 0) return;
    scope.terminal = true;
    if (scope.observedLocally)
      this.taskActivityObserver?.observe(scope.activity, scope.failed ? 'failed' : 'completed');
  }

  private publishRuntime(packageId: string) {
    if (this.nativeExecution === 'local') this.runtimeChanged?.(packageId, this.runtimeSnapshot(packageId));
  }

  private capabilitiesFor(plugin: SeedPluginRuntimeDefinition): CapsPluginDescriptor[] {
    return [
      ...(plugin.runtime_kind === 'native-host' ? [] : plugin.capabilities),
      ...[...(this.registeredCapabilities.get(plugin.package_id)?.values() || [])].map((entry) => entry.descriptor),
    ];
  }

  private prepareCapability(plugin: SeedPluginRuntimeDefinition, source: pluginSdk.CapabilityDefinition) {
    const definition = pluginCapabilitySchema.parse(source);
    const descriptor = capabilityProtocolDescriptor(definition, plugin.sdk_manifest?.translations);
    const validators = new Map<string, MethodValidators>();
    for (const method of descriptor.methods) {
      const checks: MethodValidators = {};
      if (method.inputSchema) checks.input = this.ajv.compile(method.inputSchema);
      if (method.outputSchema) checks.output = this.ajv.compile(method.outputSchema);
      validators.set(`${plugin.package_id}\0${descriptor.id}\0${method.name}`, checks);
    }
    return { definition, descriptor, validators };
  }

  private registerCodeCapability(
    plugin: SeedPluginRuntimeDefinition,
    source: pluginSdk.CapabilityDefinition,
    handler: SeedCapabilityHandler,
  ) {
    if (plugin.api_version !== 2) throw new Error('Code registration requires the class-based plugin API.');
    const { definition, descriptor, validators } = this.prepareCapability(plugin, source);
    if (this.capabilitiesFor(plugin).some((entry) => entry.id === descriptor.id))
      throw new Error('Duplicate capability: ' + descriptor.id);
    if (!handler || typeof handler.invoke !== 'function') throw new Error('Capability implementation is missing.');
    this.validateCapabilityTools(plugin, [...this.capabilitiesFor(plugin), descriptor]);
    const registrations = this.registeredCapabilities.get(plugin.package_id) || new Map();
    const handlers = this.nativeCapabilities.get(plugin.package_id) || new Map();
    if (registrations.size >= 128) throw new Error('Too many registered capabilities.');
    registrations.set(descriptor.id, { definition, descriptor });
    handlers.set(descriptor.id, handler);
    this.registeredCapabilities.set(plugin.package_id, registrations);
    this.nativeCapabilities.set(plugin.package_id, handlers);
    for (const [key, checks] of validators) this.validators.set(key, checks);
    this.publishRuntime(plugin.package_id);
    return () => {
      if (handlers.get(descriptor.id) !== handler) return;
      handlers.delete(descriptor.id);
      registrations.delete(descriptor.id);
      for (const key of validators.keys()) this.validators.delete(key);
      if (!handlers.size) this.nativeCapabilities.delete(plugin.package_id);
      if (!registrations.size) this.registeredCapabilities.delete(plugin.package_id);
      this.publishRuntime(plugin.package_id);
    };
  }

  private validateCapabilityTools(plugin: SeedPluginRuntimeDefinition, capabilities: CapsPluginDescriptor[]) {
    const toolNames = new Set(
      this.plugins
        .filter((owner) => owner.package_id !== plugin.package_id)
        .flatMap((owner) =>
          this.capabilitiesFor(owner).flatMap((capability) =>
            capability.methods
              .filter((method) => isMethodAvailableOnThisPlatform(method) && method.annotations?.['mcp.tool'] === true)
              .map((method) => String(method.annotations?.['mcp.tool_name'] ?? method.name)),
          ),
        ),
    );
    for (const capability of capabilities)
      for (const method of capability.methods) {
        if (!isMethodAvailableOnThisPlatform(method) || method.annotations?.['mcp.tool'] !== true) continue;
        const name = String(method.annotations['mcp.tool_name'] ?? method.name);
        if (toolNames.has(name)) throw new Error('Duplicate MCP tool name: ' + name);
        toolNames.add(name);
      }
  }

  runtimeSnapshot(packageId: string): NativePluginRuntimeSnapshot {
    const localApi = this.localApis.get(packageId);
    return {
      capabilities: [...(this.nativeCapabilities.get(packageId)?.keys() || [])],
      ...(this.registeredCapabilities.has(packageId)
        ? {
            capabilityDefinitions: [...this.registeredCapabilities.get(packageId)!.values()].map(
              (entry) => entry.definition,
            ),
          }
        : {}),
      ...(localApi
        ? {
            localApi: {
              allowed_origins: [...localApi.allowed_origins],
              allowed_client_ids: [...localApi.allowed_client_ids],
              routes: [...localApi.routes],
            },
          }
        : {}),
      connections: this.connectionSnapshots(packageId),
    };
  }

  applyRemoteSnapshot(packageId: string, snapshot: NativePluginRuntimeSnapshot | null) {
    if (this.nativeExecution !== 'remote') throw new Error('Only the Connector can mount remote plugin state.');
    if (!snapshot) {
      this.remoteSnapshots.delete(packageId);
      this.nativeCapabilities.delete(packageId);
      this.registeredCapabilities.delete(packageId);
      for (const key of this.validators.keys()) if (key.startsWith(packageId + '\0')) this.validators.delete(key);
      this.localApis.delete(packageId);
      return;
    }
    const plugin = this.plugins.find((candidate) => candidate.package_id === packageId);
    if (!plugin || plugin.runtime_kind !== 'native-host') return;
    const declaredCapabilities = new Set<string>();
    const registrations = new Map<
      string,
      { definition: pluginSdk.CapabilityDefinition; descriptor: CapsPluginDescriptor }
    >();
    const runtimeValidators = new Map<string, MethodValidators>();
    if (
      !Array.isArray(snapshot.capabilities) ||
      snapshot.capabilities.length > 128 ||
      new Set(snapshot.capabilities).size !== snapshot.capabilities.length ||
      (snapshot.capabilityDefinitions &&
        (plugin.api_version !== 2 ||
          !Array.isArray(snapshot.capabilityDefinitions) ||
          snapshot.capabilityDefinitions.length > 128 ||
          JSON.stringify(snapshot.capabilityDefinitions).length > 2 * 1024 * 1024))
    )
      throw new Error('Invalid runtime capability registrations.');
    for (const source of snapshot.capabilityDefinitions ?? []) {
      const prepared = this.prepareCapability(plugin, source);
      if (declaredCapabilities.has(prepared.descriptor.id) || !snapshot.capabilities.includes(prepared.descriptor.id))
        throw new Error('Duplicate or inactive runtime capability.');
      declaredCapabilities.add(prepared.descriptor.id);
      registrations.set(prepared.descriptor.id, { definition: prepared.definition, descriptor: prepared.descriptor });
      for (const [key, checks] of prepared.validators) runtimeValidators.set(key, checks);
    }
    if (snapshot.capabilities.some((id) => !declaredCapabilities.has(id)))
      throw new Error(`插件 ${packageId} 注册了未声明能力。`);
    this.validateCapabilityTools(
      plugin,
      [...registrations.values()].map((entry) => entry.descriptor),
    );
    if (
      !Array.isArray(snapshot.connections) ||
      snapshot.connections.length > 64 ||
      snapshot.connections.some(
        (connection) =>
          connection.plugin_id !== packageId ||
          !connectionStates.has(connection.state) ||
          !plugin.permissions.includes(connection.permission),
      )
    )
      throw new Error('Invalid runtime connection snapshot.');
    let localRegistration: SeedLocalApiRegistration | undefined;
    const handlers = new Map<string, SeedCapabilityHandler>(
      snapshot.capabilities.map((id) => [
        id,
        {
          invoke: async (method, context) => {
            if (context.signal?.aborted)
              throw Object.assign(new Error('插件调用已取消。'), { code: 'invocation_cancelled' });
            const cancel = () => {
              void this.runtime
                .invoke_host('seed.native.cancel', {
                  package_id: packageId,
                  request_id: context.request_id,
                })
                .catch(() => undefined);
            };
            context.signal?.addEventListener('abort', cancel, { once: true });
            try {
              const includeBilling = Boolean(this.billingReceipts.getStore());
              const response = await this.runtime.invoke_host('seed.native.invoke', {
                package_id: packageId,
                capability: id,
                method,
                invocation: { ...context, signal: undefined },
                chain: this.currentInvocationScope()?.chain || [],
                invocation_scope_id: this.currentInvocationScope()?.id,
                trace: this.activeDiagnosticTrace(),
                include_billing: includeBilling,
              });
              if (!includeBilling) return response;
              const billed = response as SeedBilledCapabilityResult;
              this.billingReceipts.getStore()!.merge(billed.billing);
              return billed.result;
            } catch (error) {
              const receipt = this.billingReceipts.getStore();
              const billing = pluginErrorBilling(error);
              if (billing) receipt?.merge(billing);
              else receipt?.uncertain();
              throw error;
            } finally {
              context.signal?.removeEventListener('abort', cancel);
            }
          },
        },
      ]),
    );
    if (snapshot.localApi) {
      if (!plugin.permissions.includes('local.http-api'))
        throw new Error('Plugin has not declared local HTTP API permission.');
      localRegistration = localApiRegistration(plugin, {
        ...snapshot.localApi,
        handle: async (request, client) => {
          const body =
            request.method === 'GET' || request.method === 'HEAD'
              ? undefined
              : new Uint8Array(await request.arrayBuffer());
          const result = (await this.runtime.invoke_host('seed.native.local-api', {
            package_id: packageId,
            url: request.url,
            method: request.method,
            headers: [...request.headers.entries()],
            body,
            client,
            trace: this.activeDiagnosticTrace(),
          })) as { status: number; headers: Array<[string, string]>; stream_id: string | null };
          const streamId = result.stream_id;
          if (!streamId) return new Response(null, { status: result.status, headers: result.headers });
          let closed = false;
          let streamController: ReadableStreamDefaultController<Uint8Array> | null = null;
          const abort = () => {
            if (!closed) streamController?.error(request.signal.reason);
            close();
          };
          const close = () => {
            if (closed) return;
            closed = true;
            request.signal.removeEventListener('abort', abort);
            void this.runtime
              .invoke_host('seed.native.local-api.close', {
                package_id: packageId,
                stream_id: streamId,
              })
              .catch(() => undefined);
          };
          const stream = new ReadableStream<Uint8Array>({
            start: (controller) => {
              streamController = controller;
              if (request.signal.aborted) {
                controller.error(request.signal.reason);
                close();
              } else request.signal.addEventListener('abort', abort, { once: true });
            },
            pull: async (controller) => {
              if (closed) return;
              try {
                const next = (await this.runtime.invoke_host('seed.native.local-api.read', {
                  package_id: packageId,
                  stream_id: streamId,
                })) as { done: boolean; chunk?: Uint8Array };
                if (closed) return;
                if (next.done) {
                  controller.close();
                  close();
                  return;
                }
                if (!next.chunk) throw new Error('Plugin response stream returned no chunk.');
                controller.enqueue(next.chunk);
              } catch (error) {
                if (!closed) {
                  controller.error(error);
                  close();
                }
              }
            },
            cancel: close,
          });
          return new Response(stream, { status: result.status, headers: result.headers });
        },
      });
    }
    if (registrations.size) this.registeredCapabilities.set(packageId, registrations);
    else this.registeredCapabilities.delete(packageId);
    for (const key of this.validators.keys()) if (key.startsWith(packageId + '\0')) this.validators.delete(key);
    for (const [key, checks] of runtimeValidators) this.validators.set(key, checks);
    this.remoteSnapshots.set(packageId, snapshot);
    this.nativeCapabilities.set(packageId, handlers);
    if (localRegistration) this.localApis.set(packageId, localRegistration);
    else this.localApis.delete(packageId);
  }

  async start(plugins: SeedPluginRuntimeDefinition[]) {
    const mcpNames = new Set<string>();
    for (const plugin of plugins)
      for (const capability of this.capabilitiesFor(plugin))
        for (const method of capability.methods) {
          if (!isMethodAvailableOnThisPlatform(method) || method.annotations?.['mcp.tool'] !== true) continue;
          const name = method.annotations['mcp.tool_name'] ?? method.name;
          if (typeof name !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(name) || mcpNames.has(name)) {
            throw new Error(`MCP 工具名称无效或重复：${String(name)}`);
          }
          mcpNames.add(name);
        }
    const configuration = this.runtime.configuration();
    const remoteConfigurationFingerprint =
      this.nativeExecution === 'remote'
        ? JSON.stringify({
            locale: configuration?.locale,
            pluginDataRoot: configuration?.pluginDataRoot,
          })
        : '';
    const remoteConfigurationChanged =
      this.nativeExecution === 'remote' && this.remoteConfigurationFingerprint !== remoteConfigurationFingerprint;
    const packageIds = new Set<string>();
    for (const plugin of plugins) {
      if (plugin.api_version !== 2) throw new Error('Only Plugin API v2 is supported.');
      if (packageIds.has(plugin.package_id))
        throw Object.assign(new Error(`插件 ID 必须全局唯一：${plugin.package_id}`), { code: 'duplicate_plugin_id' });
      packageIds.add(plugin.package_id);
    }
    const previousPlugins = new Map(this.plugins.map((plugin) => [plugin.package_id, plugin]));
    const nextPlugins = new Map(plugins.map((plugin) => [plugin.package_id, plugin]));
    for (const packageId of new Set([...this.serviceOwners.keys(), ...this.remoteSnapshots.keys()])) {
      const previous = previousPlugins.get(packageId);
      const next = nextPlugins.get(packageId);
      const unchanged = Boolean(
        previous && next && pluginFingerprint(previous) === pluginFingerprint(next) && !remoteConfigurationChanged,
      );
      if (unchanged) continue;
      const registry = this.serviceOwners.get(packageId);
      try {
        await registry?.unload();
      } catch {
        /* Best-effort cleanup before reconfiguration. */
      }
      if (this.remoteSnapshots.has(packageId)) {
        await this.runtime.invoke_host('seed.native.stop', { package_id: packageId });
        this.remoteSnapshots.delete(packageId);
      }
      this.serviceOwners.delete(packageId);
      this.nativeCapabilities.delete(packageId);
      this.registeredCapabilities.delete(packageId);
      this.localApis.delete(packageId);
      this.pluginConnections.delete(packageId);
    }
    this.plugins = [];
    this.validators.clear();
    const failures: Array<{ packageId: string; message: string }> = [];
    for (const plugin of plugins.filter(
      (candidate) => candidate.runtime_kind === 'sandboxed-web' || candidate.runtime_kind === 'native-host',
    )) {
      const pluginCapabilityIds = new Set<string>();
      const pluginValidators = new Map<string, MethodValidators>();
      let loadedOwner: pluginSdk.Component | null = null;
      try {
        for (const capability of this.capabilitiesFor(plugin)) {
          if (pluginCapabilityIds.has(capability.id))
            throw new Error(`插件 ${plugin.package_id} 声明了重复能力：${capability.id}`);
          pluginCapabilityIds.add(capability.id);
          for (const method of capability.methods) {
            const validators: MethodValidators = {};
            if (method.inputSchema) validators.input = this.ajv.compile(method.inputSchema);
            if (method.outputSchema) validators.output = this.ajv.compile(method.outputSchema);
            pluginValidators.set(`${plugin.package_id}\0${capability.id}\0${method.name}`, validators);
          }
        }
        if (plugin.runtime_kind === 'native-host') {
          if (plugin.publisher_type !== 'official')
            throw new Error(`当前 Seed 只允许运行官方 native-host 插件：${plugin.package_id}`);
          if (this.nativeExecution === 'remote') {
            const preserved = this.remoteSnapshots.get(plugin.package_id);
            const snapshot = preserved
              ? preserved
              : ((await this.runtime.invoke_host('seed.native.start', {
                  package_id: plugin.package_id,
                  plugin,
                  configuration: this.runtime.configuration(),
                })) as NativePluginRuntimeSnapshot);
            // The plugin is added to the routing table before its remote registrations are mounted.
            this.plugins.push(plugin);
            for (const [key, validators] of pluginValidators) this.validators.set(key, validators);
            this.applyRemoteSnapshot(plugin.package_id, snapshot);
            continue;
          }
          const preserved = this.serviceOwners.get(plugin.package_id);
          if (preserved) {
            loadedOwner = preserved;
          } else {
            if (plugin.api_version !== 2 || !plugin.sdk_manifest || !plugin.has_service)
              throw new Error('Only class-based PluginService bundles are supported.');
            const url = pathToFileURL(plugin.entry_path);
            url.searchParams.set('generation', randomUUID());
            const Service = pluginServiceConstructor(
              pluginBundle(await import(url.href)),
              { '@motus-ai/seed-sdk': pluginSdk },
              createRequire(url),
              url.href,
            );
            const owner = (loadedOwner = new pluginSdk.Component());
            const configuration = this.runtime.configuration();
            if (!configuration) throw new Error('Plugin runtime configuration is unavailable.');
            const dataPath = join(configuration.pluginDataRoot, plugin.package_id);
            await mkdir(dataPath, { recursive: true });
            const service = owner.addChild(
              new Service(this.serviceContext(plugin, owner, dataPath), plugin.sdk_manifest),
            );
            this.services.set(plugin.package_id, service);
            owner.register(() => {
              if (this.services.get(plugin.package_id) === service) this.services.delete(plugin.package_id);
            });
            await owner.load();
          }
        }
      } catch (error) {
        await Promise.resolve(
          this.runtime.invoke_host('seed.plugin.diagnostic', {
            package_id: plugin.package_id,
            plugin_version: plugin.version,
            entry: {
              level: 'error',
              event: 'plugin.start.failed',
              message: error instanceof Error ? error.message : String(error),
              ...(error instanceof Error ? { error_name: error.name, error_stack: error.stack } : {}),
            },
          }),
        ).catch(() => undefined);
        try {
          await loadedOwner?.unload();
        } catch {
          /* Best-effort cleanup after startup failure. */
        }
        this.serviceOwners.delete(plugin.package_id);
        this.nativeCapabilities.delete(plugin.package_id);
        this.registeredCapabilities.delete(plugin.package_id);
        for (const key of this.validators.keys())
          if (key.startsWith(plugin.package_id + '\0')) this.validators.delete(key);
        this.localApis.delete(plugin.package_id);
        this.pluginConnections.delete(plugin.package_id);
        this.remoteSnapshots.delete(plugin.package_id);
        this.plugins = this.plugins.filter((candidate) => candidate.package_id !== plugin.package_id);
        if (this.nativeExecution === 'remote' && plugin.runtime_kind === 'native-host') {
          this.plugins.push(plugin);
          for (const [key, validators] of pluginValidators) this.validators.set(key, validators);
        }
        failures.push({
          packageId: plugin.package_id,
          message: error instanceof Error ? error.message : String(error),
        });
        continue;
      }
      this.plugins.push(plugin);
      for (const [key, validators] of pluginValidators) this.validators.set(key, validators);
      if (loadedOwner && !this.serviceOwners.has(plugin.package_id))
        this.serviceOwners.set(plugin.package_id, loadedOwner!);
    }
    this.remoteConfigurationFingerprint = remoteConfigurationFingerprint;
    return failures;
  }

  private serviceContext(
    plugin: SeedPluginRuntimeDefinition,
    owner: pluginSdk.Component,
    dataPath: string,
  ): pluginSdk.PluginServices {
    let acceptingHostCalls = true;
    owner.register(() => {
      acceptingHostCalls = false;
    });
    const invokeRuntimeHost = async (service: string, argumentsValue: Record<string, unknown>) => {
      const receipt = this.billingReceipts.getStore();
      const tracksBilling =
        service.startsWith('seed.cloud.relay') ||
        service === 'seed.local.relay' ||
        service === 'seed.capabilities.invoke';
      if (tracksBilling) receipt?.begin();
      try {
        const result = await this.runtime.invoke_host(service, {
          ...argumentsValue,
          package_id: plugin.package_id,
          ...(service === 'seed.audio'
            ? { activity_task_id: this.invocationTasks.getStore()?.activity.taskId }
            : {}),
          ...(['seed.plugin.audit', 'seed.plugin.diagnostic'].includes(service)
            ? { plugin_version: plugin.version, trace: this.activeDiagnosticTrace() }
            : {}),
        });
        if (service.startsWith('seed.cloud.relay')) {
          receipt?.relay(service, result);
          if (service === 'seed.cloud.relay.stream.next' && (result as { done?: boolean }).done) {
            receipt?.endStream(String(argumentsValue.stream_id));
          }
        }
        if (service === 'seed.local.relay') {
          const settlement = result as { call_id?: string; state?: string; charged_amount?: unknown };
          if (
            (settlement.state === 'settled' || settlement.state === 'released') &&
            isCreditAmount(settlement.charged_amount) &&
            settlement.charged_amount >= 0
          ) {
            receipt?.add(settlement.call_id, settlement.charged_amount);
            const trace = this.activeDiagnosticTrace();
            if (trace) trace.credit_charged_amount = settlement.charged_amount;
          } else receipt?.uncertain();
        }
        return result;
      } catch (error) {
        if (tracksBilling) {
          const billing = service === 'seed.capabilities.invoke' ? pluginErrorBilling(error) : undefined;
          if (billing) receipt?.merge(billing);
          else receipt?.uncertain();
        }
        throw error;
      } finally {
        if (tracksBilling) receipt?.end();
      }
    };
    const invokeHost = async (service: string, argumentsValue: Record<string, unknown>) => {
      if (!acceptingHostCalls) throw new Error('Plugin service is no longer active.');
      if (service === 'seed.plugin.invoke' || service.startsWith('seed.plugin-capability.')) {
        throw new Error(`原生插件 ${plugin.package_id} 不能直接调用 Seed 内部能力代理服务。`);
      }
      if (service.startsWith('seed.local-client.')) {
        throw new Error(`原生插件 ${plugin.package_id} 不能直接调用 Seed 内部客户端授权服务。`);
      }
      return await invokeRuntimeHost(service, argumentsValue);
    };
    const pendingAuthorizations = new Set<string>();
    owner.register(async () => {
      await Promise.allSettled(
        [...pendingAuthorizations].map((requestId) =>
          invokeHost('seed.plugin-authorization', {
            operation: 'cancel',
            request_id: requestId,
          }),
        ),
      );
    });
    const registerLocalApi = (registration: SeedLocalApiRegistration) => {
      if (owner.signal.aborted) throw new Error('Plugin service is no longer active.');
      if (!plugin.permissions.includes('local.http-api'))
        throw new Error(`原生插件 ${plugin.package_id} 未声明本地 HTTP API 权限。`);
      if (this.localApis.has(plugin.package_id))
        throw new Error(`原生插件 ${plugin.package_id} 重复注册了本地 HTTP API。`);
      const validated = localApiRegistration(plugin, registration);
      this.localApis.set(plugin.package_id, validated);
      this.publishRuntime(plugin.package_id);
      return () => {
        if (this.localApis.get(plugin.package_id) === validated) this.localApis.delete(plugin.package_id);
        this.publishRuntime(plugin.package_id);
      };
    };
    const configuration = this.runtime.configuration();
    const taskControllers = this.pluginTaskControllers.get(plugin.package_id) || new Set<AbortController>();
    this.pluginTaskControllers.set(plugin.package_id, taskControllers);
    owner.register(() => {
      for (const controller of taskControllers) controller.abort(new Error('Plugin stopped.'));
      taskControllers.clear();
      if (this.pluginTaskControllers.get(plugin.package_id) === taskControllers)
        this.pluginTaskControllers.delete(plugin.package_id);
    });
    const startTask = (input: { id?: string; label?: string; request_id?: string; run_id?: string }) => {
      if (owner.signal.aborted) throw new Error('Plugin service is no longer active.');
      const controller = new AbortController();
      taskControllers.add(controller);
      const scope = this.invocationTasks.getStore();
      if (scope) scope.pending += 1;
      const observesActivity = this.activeDiagnosticTrace()?.activity_visibility !== 'technical';
      const standaloneActivity =
        scope || !observesActivity
          ? undefined
          : {
              requestId: input.request_id || input.id || randomUUID(),
              taskId: input.id || input.run_id || input.request_id || randomUUID(),
              operation: input.label || `${plugin.package_id}.background`,
            };
      if (standaloneActivity) this.taskActivityObserver?.observe(standaloneActivity, 'started');
      let settled = false;
      const settle = (failed: boolean) => {
        if (settled) return;
        settled = true;
        taskControllers.delete(controller);
        if (scope) {
          scope.pending -= 1;
          scope.failed ||= failed;
          this.finishInvocationScope(scope);
        } else if (standaloneActivity) {
          this.taskActivityObserver?.observe(standaloneActivity, failed ? 'failed' : 'completed');
        }
      };
      controller.signal.addEventListener('abort', () => settle(true), { once: true });
      return {
        id: standaloneActivity?.taskId || input.id || scope?.activity.taskId || randomUUID(),
        signal: controller.signal,
        finish: () => settle(false),
        fail: (error?: unknown) => {
          settle(true);
          if (error !== undefined)
            void invokeRuntimeHost('seed.plugin.diagnostic', {
              entry: {
                level: 'error',
                event: 'task.failed',
                message: error instanceof Error ? error.message : String(error),
                ...(error instanceof Error ? { error_name: error.name, error_stack: error.stack } : {}),
                operation: input.id || input.label || 'unnamed',
                request_id: input.request_id,
              },
            }).catch(() => undefined);
        },
      };
    };
    const registerConnection = (descriptor: SeedConnectionDescriptor): SeedConnectionHandle => {
      if (owner.signal.aborted) throw new Error('Plugin service is no longer active.');
      if (!networkPermissions.has(descriptor?.permission)) {
        throw new Error(`插件 ${plugin.package_id} 声明了无效的网络连接权限。`);
      }
      if (!plugin.permissions.includes(descriptor.permission)) {
        throw new Error(`插件 ${plugin.package_id} 未声明连接使用的权限：${descriptor.permission}`);
      }
      const id = descriptor?.id?.trim();
      const transport = descriptor?.transport?.trim();
      if (!id || !/^[a-z][a-z0-9_.-]{0,127}$/.test(id))
        throw new Error(`插件 ${plugin.package_id} 声明了无效的连接 ID。`);
      if (!transport || !/^[a-z][a-z0-9_.+-]{0,63}$/.test(transport))
        throw new Error(`插件 ${plugin.package_id} 声明了无效的连接传输类型。`);
      if (typeof descriptor.close !== 'function')
        throw new Error(`插件 ${plugin.package_id} 的连接 ${id} 缺少 close()。`);
      if (descriptor.label && (!descriptor.label.en_US?.trim() || !descriptor.label.zh_Hans?.trim())) {
        throw new Error(`插件 ${plugin.package_id} 的连接 ${id} 缺少双语名称。`);
      }
      if (descriptor.reconnect !== undefined && typeof descriptor.reconnect !== 'function') {
        throw new Error(`插件 ${plugin.package_id} 的连接 ${id} 提供了无效的重连处理器。`);
      }
      const profile = descriptor.profile;
      if (profile) {
        if (
          !/^[a-z][a-z0-9_.-]{0,127}$/.test(profile.configuration_id) ||
          !/^[a-z][a-z0-9-]{0,127}$/.test(profile.profile_id)
        ) {
          throw new Error(`插件 ${plugin.package_id} 的连接 ${id} 关联了无效的配置档案。`);
        }
      }
      const registrations = this.pluginConnections.get(plugin.package_id) || new Map<string, ConnectionRegistration>();
      if (registrations.has(id)) throw new Error(`插件 ${plugin.package_id} 重复注册连接：${id}`);
      if (registrations.size >= 64) throw new Error(`插件 ${plugin.package_id} 注册的连接数量过多。`);
      this.pluginConnections.set(plugin.package_id, registrations);
      const controller = new AbortController();
      const registration: ConnectionRegistration = {
        disposed: false,
        snapshot: {
          plugin_id: plugin.package_id,
          id,
          transport,
          permission: descriptor.permission,
          ...(descriptor.label ? { label: { ...descriptor.label } } : {}),
          ...(profile ? { profile: { ...profile } } : {}),
          ...(descriptor.reconnect ? { reconnectable: true } : {}),
          state: 'idle',
          changed_at: new Date().toISOString(),
        },
        ...(descriptor.reconnect ? { reconnect: descriptor.reconnect } : {}),
        dispose: async () => {
          if (registration.disposed) return;
          registration.disposed = true;
          controller.abort(new Error('Plugin connection disposed.'));
          if (registrations.get(id) === registration) registrations.delete(id);
          if (!registrations.size && this.pluginConnections.get(plugin.package_id) === registrations) {
            this.pluginConnections.delete(plugin.package_id);
          }
          this.publishRuntime(plugin.package_id);
          await descriptor.close();
        },
      };
      registrations.set(id, registration);
      this.publishRuntime(plugin.package_id);
      owner.register(() => registration.dispose());
      return {
        signal: controller.signal,
        update: (status: SeedConnectionStatus) => {
          if (registration.disposed) throw new Error(`插件连接 ${id} 已注销。`);
          if (!connectionStates.has(status.state)) throw new Error(`插件连接 ${id} 上报了无效状态。`);
          const nextError = status.error ? status.error.slice(0, 1000) : undefined;
          if (registration.snapshot.state === status.state && registration.snapshot.error === nextError) {
            return;
          }
          registration.snapshot = {
            ...registration.snapshot,
            state: status.state,
            changed_at: new Date().toISOString(),
            ...(nextError ? { error: nextError } : {}),
          };
          if (status.state === 'failed' && nextError)
            void invokeRuntimeHost('seed.plugin.diagnostic', {
              entry: {
                level: 'error',
                event: 'connection.failed',
                message: nextError,
                operation: id,
              },
            }).catch(() => undefined);
          if (!nextError) delete registration.snapshot.error;
          this.publishRuntime(plugin.package_id);
        },
        dispose: () => registration.dispose(),
      };
    };
    const remoteCapabilities = pluginSdk.createCapabilityClient(
      (service, args) => invokeRuntimeHost(service, { ...args,
        chain: this.currentInvocationScope()?.chain || [], invocation_scope_id: this.currentInvocationScope()?.id }),
      owner.signal,
    );
    const listCapabilities = async () =>
      this.nativeExecution === 'local' && this.runtimeChanged
        ? ((await remoteCapabilities.list()) as Awaited<ReturnType<typeof this.consumedCapabilities>>)
        : this.consumedCapabilities(plugin);
    const invokeCapability = async (invocation: SeedPluginCapabilityInvocation) => {
      const includeBilling = invocation.include_billing === true || Boolean(this.billingReceipts.getStore());
      const input = { ...invocation, include_billing: includeBilling };
      const remote = this.nativeExecution === 'local' && Boolean(this.runtimeChanged);
      const response = remote
        ? await remoteCapabilities.invoke(input)
        : await (includeBilling
            ? this.withBillingReceipt(() => this.invokeConsumedCapability(plugin, input))
            : this.invokeConsumedCapability(plugin, input));
      if (!includeBilling) return response;
      const billed = response as SeedBilledCapabilityResult;
      if (remote) this.billingReceipts.getStore()?.merge(billed.billing);
      return invocation.include_billing === true ? billed : billed.result;
    };
    return {
      package: {
        package_id: plugin.package_id,
        version: plugin.version,
        data_path: dataPath,
      },
      audit: {
        record: async (entry) => {
          await invokeHost('seed.plugin.audit', { entry });
        },
      },
      diagnostics: {
        report: async (entry) => {
          await invokeRuntimeHost('seed.plugin.diagnostic', { entry });
        },
        error: async (event, error, context) => {
          await invokeRuntimeHost('seed.plugin.diagnostic', {
            entry: {
              level: 'error',
              event,
              message: error instanceof Error ? error.message : String(error),
              ...(error instanceof Error ? { error_name: error.name, error_stack: error.stack } : {}),
              ...context,
            },
          });
        },
      },
      capabilities: pluginSdk.capabilityService(listCapabilities, invokeCapability),
      localApi: { register: registerLocalApi },
      tasks: {
        start: startTask,
        run: async (input, work) => {
          const task = startTask(input);
          try {
            const result = await work(task.signal);
            task.finish();
            return result;
          } catch (error) {
            task.fail(error);
            throw error;
          }
        },
      },
      connections: { register: registerConnection },
      secrets: {
        get: async (key) => {
          const result = (await invokeHost('seed.plugin-secret', { operation: 'get', key })) as { value?: unknown };
          return typeof result.value === 'string' ? result.value : undefined;
        },
        set: async (key, value) => {
          await invokeHost('seed.plugin-secret', { operation: 'set', key, value });
        },
        delete: async (key) => {
          await invokeHost('seed.plugin-secret', { operation: 'delete', key });
        },
      },
      authorization: {
        authorize: async (request, signal) => {
          const permission =
            request.standard === 'oauth2.authorization_code.pkce'
              ? 'authorization.oauth2.pkce'
              : request.standard === 'openid_connect.authorization_code.pkce'
                ? 'authorization.oidc.pkce'
                : '';
          if (!permission || !plugin.permissions.includes(permission)) {
            throw new Error(`插件 ${plugin.package_id} 未声明对应标准的浏览器授权权限。`);
          }
          if (signal?.aborted) throw new Error('插件授权已取消。');
          const requestId = randomUUID();
          pendingAuthorizations.add(requestId);
          const cancel = () => {
            void invokeHost('seed.plugin-authorization', { operation: 'cancel', request_id: requestId });
          };
          signal?.addEventListener('abort', cancel, { once: true });
          try {
            return (await invokeHost('seed.plugin-authorization', {
              operation: 'start',
              request_id: requestId,
              request,
            })) as import('@motus-ai/seed-sdk').SeedBrowserAuthorizationResult;
          } finally {
            signal?.removeEventListener('abort', cancel);
            pendingAuthorizations.delete(requestId);
          }
        },
      },
      invokeHost,
      resources: pluginSdk.createPluginResources(pathToFileURL(plugin.entry_path).href, plugin.resources ?? []),
      locale: configuration?.locale,
      registerCapability: (definition, handler) => {
        if (owner.signal.aborted) throw new Error('Plugin service is no longer active.');
        return this.registerCodeCapability(plugin, definition, handler);
      },
      data: {
        load: async () => (await invokeHost('seed.plugin-data', { operation: 'load' })) as pluginSdk.PluginDataSnapshot,
        save: async (data, revision) =>
          (await invokeHost('seed.plugin-data', { operation: 'save', data, revision })) as pluginSdk.PluginDataSnapshot,
      },
    };
  }

  async stop() {
    for (const controllers of this.pluginTaskControllers.values()) {
      for (const controller of controllers) controller.abort(new Error('Plugin stopped.'));
    }
    this.pluginTaskControllers.clear();
    const cleanup = await Promise.allSettled([
      ...[...this.serviceOwners.values()].map((owner) => owner.unload()),
      ...[...this.remoteSnapshots.keys()].map((packageId) =>
        this.runtime.invoke_host('seed.native.stop', { package_id: packageId }),
      ),
    ]);
    this.plugins = [];
    this.validators.clear();
    this.serviceOwners.clear();
    this.services.clear();
    this.nativeCapabilities.clear();
    this.registeredCapabilities.clear();
    this.localApis.clear();
    this.pluginConnections.clear();
    this.remoteSnapshots.clear();
    this.remoteConfigurationFingerprint = '';
    const failures = cleanup
      .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
      .map((result) => result.reason);
    if (failures.length) throw new AggregateError(failures, 'Plugin cleanup failed.');
  }

  localApi(packageId: string) {
    return this.localApis.get(packageId);
  }

  async callService(packageId: string, method: string, argumentsValue: Record<string, unknown>, signal?: AbortSignal) {
    const service = this.services.get(packageId);
    if (!service) throw new Error('Plugin service is not running.');
    return await service.call(method, argumentsValue, signal);
  }

  connectionSnapshots(packageId?: string) {
    const registrations = packageId
      ? [...(this.pluginConnections.get(packageId)?.values() || [])]
      : [...this.pluginConnections.values()].flatMap((items) => [...items.values()]);
    return [
      ...registrations.map((registration) => ({
        ...registration.snapshot,
        ...(registration.snapshot.label ? { label: { ...registration.snapshot.label } } : {}),
        ...(registration.snapshot.profile ? { profile: { ...registration.snapshot.profile } } : {}),
      })),
      ...[...this.remoteSnapshots.entries()]
        .filter(([id]) => !packageId || id === packageId)
        .flatMap(([, snapshot]) => snapshot.connections),
    ];
  }

  localizeError(packageId: string, code: string, params: Record<string, unknown>, locale: string, fallback: string) {
    const plugin = this.plugins.find((candidate) => candidate.package_id === packageId);
    const capability = plugin && this.capabilitiesFor(plugin).find((candidate) => candidate.errors?.[code]);
    if (!capability) return fallback;
    return pluginError(Object.assign(new Error(fallback), { code, params }), capability, locale).message;
  }

  supports(capability: string, method: string, providerPluginId?: string) {
    const declared = this.methodDescriptor(capability, method, providerPluginId);
    if (!declared) return false;
    return (
      declared.plugin.runtime_kind !== 'native-host' ||
      Boolean(this.nativeCapabilities.get(declared.plugin.package_id)?.has(capability))
    );
  }

  private methodDescriptors(capabilityId: string, methodName: string) {
    return this.plugins.flatMap((plugin) => {
      const capability = this.capabilitiesFor(plugin).find((candidate) => candidate.id === capabilityId);
      const method = capability?.methods.find((candidate) => candidate.name === methodName);
      return capability && method && isMethodAvailableOnThisPlatform(method) ? [{ plugin, capability, method }] : [];
    });
  }

  methodDescriptor(capabilityId: string, methodName: string, providerPluginId?: string) {
    const matches = this.methodDescriptors(capabilityId, methodName);
    if (providerPluginId) return matches.find(({ plugin }) => plugin.package_id === providerPluginId);
    return matches.length === 1 ? matches[0] : undefined;
  }

  resolveMethodDescriptor(capabilityId: string, methodName: string, providerPluginId?: string) {
    const matches = this.methodDescriptors(capabilityId, methodName);
    if (providerPluginId) {
      const selected = matches.find(({ plugin }) => plugin.package_id === providerPluginId);
      if (selected) return selected;
      throw Object.assign(new Error(`插件 ${providerPluginId} 当前未提供能力 ${capabilityId}.${methodName}。`), {
        code: 'capability_provider_unavailable',
      });
    }
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1)
      throw Object.assign(
        new Error(`能力 ${capabilityId}.${methodName} 存在多个提供方，必须指定 provider_plugin_id。`),
        { code: 'capability_provider_required' },
      );
    throw Object.assign(new Error(`当前 Seed 不支持能力 ${capabilityId}.${methodName}。`), {
      code: 'capability_unavailable',
    });
  }

  private consumedCapabilities(consumer: SeedPluginRuntimeDefinition) {
    return this.plugins.flatMap((provider) =>
      provider.package_id === consumer.package_id
        ? []
        : this.capabilitiesFor(provider).flatMap((capability) => {
            if (!isPluginConsumable(capability)) return [];
            const methods = capability.methods.filter(
              (method) => isMethodAvailableOnThisPlatform(method) && canConsume(consumer, capability, method),
            );
            if (!methods.length) return [];
            return [
              {
                id: capability.id,
                version: capability.version,
                provider_plugin_id: provider.package_id,
                provider_plugin: {
                  plugin_id: provider.package_id,
                  name: provider.name
                    ? resolveSeedLocalizedText(provider.name, this.runtime.configuration()?.locale || 'zh-CN')
                    : provider.package_id,
                  ...(provider.icon_data_url ? { icon_data_url: provider.icon_data_url } : {}),
                  ...(provider.icon_dark_data_url ? { icon_dark_data_url: provider.icon_dark_data_url } : {}),
                },
                ...(capability.description
                  ? {
                      description: resolveSeedLocalizedText(
                        capability.description,
                        this.runtime.configuration()?.locale || 'zh-CN',
                      ),
                    }
                  : {}),
                methods: methods.map((method) => ({
                  name: method.name,
                  ...(method.display_name ? { display_name: method.display_name } : {}),
                  risk: method.risk,
                  provider_plugin_id: provider.package_id,
                  ...(method.description
                    ? {
                        description: resolveSeedLocalizedText(
                          method.description,
                          this.runtime.configuration()?.locale || 'zh-CN',
                        ),
                      }
                    : {}),
                  ...(method.inputSchema ? { input_schema: method.inputSchema } : {}),
                  ...(method.outputSchema ? { output_schema: method.outputSchema } : {}),
                  ...(Object.keys(method.annotations || {}).length ? { annotations: method.annotations } : {}),
                })),
              },
            ];
          }),
    );
  }

  mcpTools() {
    return this.plugins
      .flatMap((plugin) =>
        this.capabilitiesFor(plugin).flatMap((capability) => {
          if (
            plugin.runtime_kind === 'native-host' &&
            !this.nativeCapabilities.get(plugin.package_id)?.has(capability.id)
          )
            return [];
          return capability.methods
            .filter((method) => isMethodAvailableOnThisPlatform(method) && method.annotations?.['mcp.tool'] === true)
            .map((method) => ({
              name: String(method.annotations?.['mcp.tool_name'] ?? method.name),
              plugin,
              capability,
              method,
            }));
        }),
      )
      .sort((left, right) => left.name.localeCompare(right.name));
  }

  consumedCapabilitiesByPackage(packageId: string) {
    const plugin =
      this.plugins.find((candidate) => candidate.package_id === packageId) ??
      this.runtime.configuration()?.plugins.find((candidate) => candidate.package_id === packageId);
    if (!plugin) throw new Error(`插件 ${packageId} 当前不可用。`);
    return this.consumedCapabilities(plugin);
  }

  invokeConsumedByPackage(packageId: string, invocation: SeedPluginCapabilityInvocation, _chain: string[], scopeId?: string) {
    const isBuiltinWorkbench = packageId === 'builtin.workbench' || packageId.startsWith('workbench:');
    const isBuiltinExperienceTips = packageId === 'builtin.experience-tips';
    const isBuiltinMeeting = packageId === 'builtin.meeting';
    const plugin: SeedPluginRuntimeDefinition | undefined =
      packageId === BUILTIN_AGENT_STORAGE_ID
        ? {
            api_version: 2,
            has_service: true,
            resources: [],
            sdk_manifest: {
              id: BUILTIN_AGENT_STORAGE_ID,
              name: 'MotusAI Built-in Agent',
              version: '1.0.0',
              minAppVersion: '0.0.0',
              description: 'Built-in Agent Runtime',
              author: 'MotusAI',
            },
            package_id: BUILTIN_AGENT_STORAGE_ID,
            version: '1.0.0',
            publisher_type: 'official',
            runtime_kind: 'native-host',
            root_path: '',
            entry_path: '',
            sidecars: [],
            permissions: [],
            consumes: [
              { match: { method_annotation: 'agent.tool', equals: true } },
              { match: { method_annotation: 'agent.skill_source', equals: true } },
            ],
            capabilities: [],
          }
        : isBuiltinExperienceTips
          ? {
              api_version: 2,
              has_service: true,
              resources: [],
              sdk_manifest: {
                id: 'builtin.experience-tips',
                name: 'MotusAI Experience Tips',
                version: '1.0.0',
                minAppVersion: '0.0.0',
                description: 'Built-in Experience Tips org-provider bridge',
                author: 'MotusAI',
              },
              package_id: 'builtin.experience-tips',
              version: '1.0.0',
              publisher_type: 'official',
              runtime_kind: 'native-host',
              root_path: '',
              entry_path: '',
              sidecars: [],
              permissions: [],
              consumes: [
                { match: { method_annotation: 'experience_tips.org_provider', equals: true } },
                { match: { method_annotation: 'experience_tips.org_comment_image_upload', equals: true } },
              ],
              capabilities: [],
            }
          : isBuiltinMeeting
            ? {
                api_version: 2,
                has_service: true,
                resources: [],
                sdk_manifest: {
                  id: 'builtin.meeting',
                  name: 'MotusAI Meeting',
                  version: '1.0.0',
                  minAppVersion: '0.0.0',
                  description: 'Built-in Meeting org-provider bridge',
                  author: 'MotusAI',
                },
                package_id: 'builtin.meeting',
                version: '1.0.0',
                publisher_type: 'official',
                runtime_kind: 'native-host',
                root_path: '',
                entry_path: '',
                sidecars: [],
                permissions: [],
                consumes: [
                  { match: { method_annotation: 'meeting.org_provider', equals: true } },
                  { capability: 'workbench_cloud', methods: ['get_org_directory'] },
                ],
                capabilities: [],
              }
          : isBuiltinWorkbench
          ? {
              api_version: 2,
              has_service: true,
              resources: [],
              sdk_manifest: {
                id: packageId,
                name: 'MotusAI Built-in Workbench',
                version: '1.0.0',
                minAppVersion: '0.0.0',
                description: 'Built-in Workbench Runtime',
                author: 'MotusAI',
              },
              package_id: packageId,
              version: '1.0.0',
              publisher_type: 'official',
              runtime_kind: 'native-host',
              root_path: '',
              entry_path: '',
              sidecars: [],
              permissions: [],
              consumes: [
                {
                  capability: 'enterprise_data',
                  methods: ['get_catalog', 'query_dataset', 'read_dataset_asset', 'list_flows', 'run_flow'],
                },
                { capability: 'business_cloud', methods: ['get_catalog', 'query_dataset', 'read_dataset_asset'] },
                {
                  capability: 'workbench_cloud',
                  methods: [
                    'list_workbenches',
                    'create_workbench',
                    'get_workbench',
                    'delete_workbench',
                    'create_commit',
                    'list_shares',
                    'upsert_share',
                    'delete_share',
                    'get_org_directory',
                    'sync_shares',
                    'list_web_snapshots',
                    'set_web_snapshots_enabled',
                    'create_web_snapshot',
                    'revoke_web_snapshot',
                    'list_workbench_templates',
                    'get_workbench_template',
                    'get_workbench_template_by_source',
                    'publish_workbench_template',
                    'unpublish_workbench_template',
                    'delete_workbench_template',
                    'instantiate_workbench_template',
                    'clear_workbench_sample_data',
                    'update_workmate_publish',
                    'update_copilot_model',
                    'get_current_user',
                    'get_branding',
                    'list_org_models',
                    'get_ai_usage_summary',
                    'get_ai_usage_records',
                    'ai_stream_start',
                    'ai_stream_next',
                    'ai_stream_close',
                    'ai_speech_stream_start',
                    'ai_transcription_control',
                    'ai_transcription_relay',
                    'ai_web_search',
                    'ai_web_read',
                    'ai_embed',
                    'ai_rerank',
                    'get_ai_capabilities_status',
                    'list_publish_channels',
                    'list_channel_publications',
                    'update_channel_publication',
                    'fork_workbench',
                    'get_sync_status',
                    'get_upstream_diff',
                    'dismiss_sync',
                    'list_data_space_records',
                    'upsert_data_space_record',
                    'delete_data_space_record',
                    'list_notifications',
                    'mark_notification_read',
                    'create_draft_workbench',
                    'get_unified_catalog',
                    'sync_collection_schema',
                    'delete_collection',
                    'edge_command',
                    'get_function',
                    'upsert_workbench_function',
                    'delete_workbench_function',
                    'invoke_function',
                    'get_function_run',
                    'cancel_function_run',
                    'list_function_runs',
                    'list_badges',
                    'clear_badge',
                  ],
                },
                { match: { method_annotation: 'agent.tool', equals: true } },
                { match: { method_annotation: 'mention.source', equals: true } },
                { match: { method_annotation: 'mention.resolve', equals: true } },
              ],
              capabilities: [],
            }
          : (this.plugins.find((candidate) => candidate.package_id === packageId) ??
            this.runtime.configuration()?.plugins.find((candidate) => candidate.package_id === packageId));
    if (!plugin) throw new Error(`插件 ${packageId} 当前不可用。`);
    // The central host owns lineage validity; a serialized chain alone cannot
    // keep a completed request alive or merge independent concurrent requests.
    const parent = scopeId ? this.activeInvocationScopes.get(scopeId) : undefined;
    if (parent && parent.chain.at(-1) !== packageId) throw new Error('Invalid capability invocation scope owner.');
    const work = () => parent?.active
      ? this.invocationChain.run(parent, () => this.invokeConsumedCapability(plugin, invocation))
      : this.withInvocationScope([packageId], () => this.invokeConsumedCapability(plugin, invocation), undefined, invocation.signal);
    return invocation.include_billing === true ? this.withBillingReceipt(work) : work();
  }

  invokeNativeWithChain(
    capability: string,
    method: string,
    context: PluginInvokeContext,
    chain: string[],
    trace?: DiagnosticTraceContext,
    scopeId?: string,
  ) {
    const work = () => this.withInvocationScope(chain, () => this.invoke(capability, method, context), scopeId, context.signal);
    return trace ? this.diagnosticTrace.run(trace, work) : work();
  }

  private async invokeConsumedCapability(
    consumer: SeedPluginRuntimeDefinition,
    invocation: SeedPluginCapabilityInvocation,
  ) {
    const providers = this.methodDescriptors(invocation.capability, invocation.method).filter((candidate) =>
      isPluginConsumable(candidate.capability),
    );
    const declared = invocation.provider_plugin_id
      ? providers.find((candidate) => candidate.plugin.package_id === invocation.provider_plugin_id)
      : providers.length === 1
        ? providers[0]
        : undefined;
    if (!declared && !invocation.provider_plugin_id && providers.length > 1) {
      throw Object.assign(
        new Error(`能力 ${invocation.capability}.${invocation.method} 存在多个提供方，必须指定 provider_plugin_id。`),
        { code: 'capability_provider_required' },
      );
    }
    if (!declared && invocation.provider_plugin_id) {
      throw Object.assign(
        new Error(
          `插件 ${invocation.provider_plugin_id} 当前未提供可供插件调用的能力 ${invocation.capability}.${invocation.method}。`,
        ),
        { code: 'capability_provider_unavailable' },
      );
    }
    if (!declared) {
      throw Object.assign(new Error(`当前没有可供插件调用的能力 ${invocation.capability}.${invocation.method}。`), {
        code: 'capability_unavailable',
      });
    }
    if (!canConsume(consumer, declared.capability, declared.method)) {
      throw Object.assign(
        new Error(`插件 ${consumer.package_id} 未声明使用 ${invocation.capability}.${invocation.method}。`),
        { code: 'capability_not_declared' },
      );
    }
    const providerId = declared.plugin.package_id;
    const chain = this.currentInvocationScope()?.chain || [consumer.package_id];
    const requestId = invocation.request_id || randomUUID();
    if (
      providerId === consumer.package_id ||
      chain.includes(providerId) ||
      (consumer.runtime_kind === 'sandboxed-web' && this.reachesConsumer(providerId, consumer.package_id))
    ) {
      const error = Object.assign(new Error(`已阻止插件能力循环调用：${[...chain, providerId].join(' -> ')}`), {
        code: 'capability_cycle',
      });
      await this.recordCapabilityAudit(consumer, providerId, invocation.capability, invocation.method, declared.method.risk, requestId, 'denied', error);
      throw error;
    }
    const invocationContext =
      invocation.context && typeof invocation.context === 'object' && !Array.isArray(invocation.context)
        ? (invocation.context as Record<string, unknown>)
        : null;
    const localClientContext = invocationContext !== null && 'auth_id' in invocationContext;
    if (
      (declared.method.risk === 'write' || declared.method.risk === 'control') &&
      (localClientContext || invocation.approval)
    ) {
      const authorizationId = localClientContext ? String(invocationContext.auth_id || '') : '';
      if (!invocation.approval || !authorizationId) {
        await this.recordCapabilityAudit(
          consumer,
          providerId,
          invocation.capability,
          invocation.method,
          declared.method.risk,
          requestId,
          'denied',
        );
        throw Object.assign(new Error('本地客户端的逐次审批凭据缺失。'), { code: 'plugin_capability_denied' });
      }
      const argumentsSha256 = createHash('sha256')
        .update(
          canonicalSeedCapabilityApprovalPayload({
            provider_plugin_id: providerId,
            capability: invocation.capability,
            capability_version: declared.capability.version,
            method: invocation.method,
            arguments: invocation.arguments,
          }),
        )
        .digest('hex');
      const response = (await this.runtime.invoke_host('seed.plugin-capability.verify-approval', {
        consumer_plugin_id: consumer.package_id,
        provider_plugin_id: providerId,
        capability: invocation.capability,
        capability_version: declared.capability.version,
        method: invocation.method,
        auth_id: authorizationId,
        arguments_sha256: argumentsSha256,
        approval: invocation.approval,
      })) as { allowed?: unknown };
      if (response.allowed !== true) {
        await this.recordCapabilityAudit(
          consumer,
          providerId,
          invocation.capability,
          invocation.method,
          declared.method.risk,
          requestId,
          'denied',
        );
        throw Object.assign(new Error('本地客户端的逐次审批凭据无效或已失效。'), { code: 'plugin_capability_denied' });
      }
    }
    const quietStreamingRead = isHighFrequencyStreamRead(invocation.method, declared.method.risk);
    const edges = this.consumptionEdges.get(consumer.package_id) ?? new Map<string, number>();
    edges.set(providerId, (edges.get(providerId) ?? 0) + 1);
    this.consumptionEdges.set(consumer.package_id, edges);
    try {
      const result = await this.withInvocationScope([...chain, providerId], () =>
        this.invoke(invocation.capability, invocation.method, {
          request_id: requestId,
          provider_plugin_id: providerId,
          session_id: consumer.package_id,
          ...((invocation.activity === 'background' && declared.method.risk === 'read') || quietStreamingRead
            ? { activity_visibility: 'technical' as const }
            : {}),
          arguments: invocation.arguments,
          context: {
            source: 'plugin',
            caller_plugin_id: consumer.package_id,
            ...(consumer.name
              ? { caller_name_en_us: consumer.name.en_US, caller_name_zh_hans: consumer.name.zh_Hans }
              : {}),
            value: invocation.context,
          },
          principal: { kind: 'plugin', plugin_id: consumer.package_id },
          signal: invocation.signal,
        }),
        undefined,
        invocation.signal,
      );
      if (!quietStreamingRead) {
        await this.recordCapabilityAudit(
          consumer,
          providerId,
          invocation.capability,
          invocation.method,
          declared.method.risk,
          requestId,
          'allowed',
        );
      }
      return result;
    } catch (error) {
      await this.recordCapabilityAudit(
        consumer,
        providerId,
        invocation.capability,
        invocation.method,
        declared.method.risk,
        requestId,
        'failed',
        error,
      );
      throw error;
    } finally {
      const count = (edges.get(providerId) ?? 1) - 1;
      if (count) edges.set(providerId, count);
      else edges.delete(providerId);
      if (!edges.size) this.consumptionEdges.delete(consumer.package_id);
    }
  }

  private async recordCapabilityAudit(
    consumer: SeedPluginRuntimeDefinition,
    providerId: string,
    capability: string,
    method: string,
    risk: 'read' | 'write' | 'control',
    requestId: string,
    outcome: 'allowed' | 'denied' | 'failed',
    error?: unknown,
  ) {
    const errorCode = pluginErrorCode(error);
    await this.runtime.invoke_host('seed.plugin.audit', {
      package_id: consumer.package_id,
      plugin_version: consumer.version,
      trace: this.activeDiagnosticTrace(),
      entry: {
        operation: `capability.${capability}.${method}`,
        outcome,
        risk,
        request_id: requestId,
        ...(errorCode ? { error_code: errorCode } : {}),
        metadata: { provider_plugin_id: providerId, capability_id: capability, capability_method: method },
      },
    });
  }

  async invoke(capability: string, method: string, context: PluginInvokeContext) {
    const parent = this.activeDiagnosticTrace();
    const started = performance.now();
    const plugin =
      this.plugins.find((candidate) => candidate.package_id === context.provider_plugin_id) ||
      this.plugins.find((candidate) => this.capabilitiesFor(candidate).some((item) => item.id === capability));
    const callerId = context.principal?.kind === 'plugin' ? context.principal.plugin_id : undefined;
    const caller = callerId ? this.plugins.find((candidate) => candidate.package_id === callerId) : undefined;
    const methodDescriptor = (plugin ? this.capabilitiesFor(plugin) : [])
      .find((item) => item.id === capability)
      ?.methods.find((item) => item.name === method);
    const quietStreamingRead = isHighFrequencyStreamRead(method, methodDescriptor?.risk);
    const inheritedTechnicalActivity =
      context.activity_visibility === 'technical' ||
      parent?.activity_visibility === 'technical' ||
      quietStreamingRead;
    const technicalSpan =
      inheritedTechnicalActivity || (this.nativeExecution === 'local' && Boolean(parent));
    const trace: DiagnosticTraceContext = {
      trace_id: parent?.trace_id || randomUUID(),
      span_id: randomUUID(),
      ...(parent ? { parent_span_id: parent.span_id } : {}),
      ...(inheritedTechnicalActivity ? { activity_visibility: 'technical' as const } : {}),
    };
    const displayName = methodDescriptor?.display_name;
    const description = methodDescriptor?.description;
    const details = {
      ...(plugin?.name ? { plugin_name_en_us: plugin.name.en_US, plugin_name_zh_hans: plugin.name.zh_Hans } : {}),
      ...(callerId ? { caller_plugin_id: callerId } : {}),
      ...(caller?.name ? { caller_name_en_us: caller.name.en_US, caller_name_zh_hans: caller.name.zh_Hans } : {}),
      ...(displayName
        ? { method_display_name_en_us: displayName.en_US, method_display_name_zh_hans: displayName.zh_Hans }
        : {}),
      ...(description
        ? { method_description_en_us: description.en_US, method_description_zh_hans: description.zh_Hans }
        : {}),
      ...(technicalSpan ? { activity_visibility: 'technical' } : {}),
    };
    const event = this.nativeExecution === 'local' ? 'capability.execute' : 'capability.invoke';
    const base = {
      ...trace,
      plugin_id: plugin?.package_id || context.provider_plugin_id || 'unknown',
      plugin_version: plugin?.version,
      request_id: context.request_id,
      operation: `${capability}.${method}`,
      details,
    };
    if (!quietStreamingRead) {
      this.emitHostDiagnostic({ ...base, phase: 'started', event, message: 'Capability invocation started.' });
    }
    try {
      const result = await this.diagnosticTrace.run(trace, () =>
        this.invokeUntraced(capability, method, context, !technicalSpan),
      );
      if (!quietStreamingRead) {
        this.emitHostDiagnostic({
          ...base,
          phase: 'completed',
          event,
          details: {
            ...details,
            ...(trace.credit_charged_amount !== undefined ? { credit_charged_amount: trace.credit_charged_amount } : {}),
          },
          duration_ms: Math.round(performance.now() - started),
          message: 'Capability invocation completed.',
        });
      }
      return result;
    } catch (error) {
      const original = error instanceof Error && error.cause instanceof Error ? error.cause : error;
      this.emitHostDiagnostic({
        ...base,
        phase: 'failed',
        event,
        duration_ms: Math.round(performance.now() - started),
        error_code: error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined,
        error_name: original instanceof Error ? original.name : undefined,
        error_stack: original instanceof Error ? original.stack : undefined,
        message: original instanceof Error ? original.message : String(original),
      });
      throw error;
    }
  }

  private async invokeUntraced(
    capability: string,
    method: string,
    context: PluginInvokeContext,
    observesActivity: boolean,
  ) {
    const declared = this.resolveMethodDescriptor(capability, method, context.provider_plugin_id);
    const validators = this.validators.get(`${declared.plugin.package_id}\0${capability}\0${method}`);
    if (validators?.input && !validators.input(context.arguments)) {
      const error = new Error(`能力调用参数不符合静态 schema：${validatorError(validators.input)}`) as Error & {
        code?: string;
      };
      error.code = 'invalid_arguments';
      throw error;
    }
    const activity = {
      requestId: context.request_id,
      taskId: invocationTaskId(context),
      operation: `${capability}.${method}`,
    };
    const observedLocally =
      observesActivity && !(this.nativeExecution === 'remote' && declared.plugin.runtime_kind === 'native-host');
    if (observedLocally) this.taskActivityObserver?.observe(activity, 'started');
    const scope: InvocationTaskScope = {
      activity,
      observedLocally,
      pending: 0,
      handlerReturned: false,
      terminal: false,
      failed: false,
    };
    const controller = new AbortController();
    if (context.signal) {
      if (context.signal.aborted) controller.abort(context.signal.reason);
      else context.signal.addEventListener('abort', () => controller.abort(context.signal!.reason), { once: true });
    }
    const principal: SeedInvocationPrincipal = context.principal || { kind: 'seed', surface: 'system' };
    let billingContext: { call_id: string; amount: number; price_revision: number } | undefined;
    let preparingBilling = false;
    // Browser async contexts cannot attribute nested relays/consumption to a single parent receipt.
    // Keep the receipt explicitly incomplete instead of falsely reporting no downstream charges.
    if (
      declared.plugin.runtime_kind === 'sandboxed-web' &&
      (declared.plugin.permissions.includes('cloud.relay') || declared.plugin.consumes.length > 0)
    ) {
      this.billingReceipts.getStore()?.uncertain();
    }
    try {
      const requiresCloudBilling = declared.method.annotations?.['billing.settlement'] === 'cloud_relay';
      preparingBilling = this.cloudBilling && requiresCloudBilling;
      const billing =
        this.cloudBilling && requiresCloudBilling
          ? ((await this.runtime.invoke_host('seed.billing.prepare', {
              invocation_id: randomUUID(),
              plugin_id: declared.plugin.package_id,
              plugin_version: declared.plugin.version,
              capability_id: capability,
              method,
              arguments_sha256: createHash('sha256').update(stableBillingJson(context.arguments)).digest('hex'),
              source_plugin_ids: [...new Set(this.currentInvocationScope()?.chain || [])].filter(
                (pluginId) => pluginId !== declared.plugin.package_id,
              ),
            })) as { billable: boolean; call_id?: string; amount?: number; price_revision?: number })
          : { billable: false };
      billingContext = billing.billable
        ? {
            call_id: String(billing.call_id),
            amount: Number(billing.amount),
            price_revision: Number(billing.price_revision),
          }
        : undefined;
      preparingBilling = false;
      const handler = this.nativeCapabilities.get(declared.plugin.package_id)?.get(capability);
      if (declared.plugin.runtime_kind === 'native-host' && !handler) {
        throw new Error(`插件 ${declared.plugin.package_id} 未注册能力实现：${capability}`);
      }
      controller.signal.throwIfAborted();
      const cancelSandbox = () => {
        void this.runtime
          .invoke_host('seed.plugin.cancel', {
            package_id: declared.plugin.package_id,
            request_id: context.request_id,
          })
          .catch(() => undefined);
      };
      if (!handler) controller.signal.addEventListener('abort', cancelSandbox, { once: true });
      let result: unknown;
      try {
        result = await this.invocationTasks.run(scope, async () =>
          handler
            ? await handler.invoke(method, {
                ...context,
                capability,
                principal,
                signal: controller.signal,
                ...(billingContext ? { billing: billingContext } : {}),
              })
            : await this.runtime.invoke_host('seed.plugin.invoke', {
                package_id: declared.plugin.package_id,
                capability,
                method,
                invocation: {
                  ...context,
                  principal,
                  signal: undefined,
                  ...(billingContext ? { billing: billingContext } : {}),
                },
              }),
        );
      } finally {
        controller.signal.removeEventListener('abort', cancelSandbox);
      }
      if (validators?.output && !validators.output(result)) {
        const error = new Error(`插件返回值不符合静态 schema：${validatorError(validators.output)}`) as Error & {
          code?: string;
        };
        error.code = 'invalid_result';
        throw error;
      }
      if (billingContext) {
        const settlement = (await this.runtime.invoke_host('seed.billing.status', {
          call_id: billingContext.call_id,
        })) as { state?: string; charged_amount?: number | null };
        if (settlement.state !== 'settled') {
          const error = new Error('收费能力尚未获得可信执行端的成功回执，结果不能交付。') as Error & { code?: string };
          error.code = 'credit_execution_unconfirmed';
          throw error;
        }
        if (isCreditAmount(settlement.charged_amount) && settlement.charged_amount >= 0) {
          this.billingReceipts.getStore()?.add(billingContext.call_id, settlement.charged_amount);
          const trace = this.activeDiagnosticTrace();
          if (trace) trace.credit_charged_amount = Number(settlement.charged_amount);
        } else this.billingReceipts.getStore()?.uncertain();
      }
      scope.handlerReturned = true;
      this.finishInvocationScope(scope);
      return result;
    } catch (error) {
      if (preparingBilling) this.billingReceipts.getStore()?.uncertain();
      if (billingContext) {
        const cancelled = await this.runtime
          .invoke_host('seed.billing.cancel', {
            call_id: billingContext.call_id,
          })
          .catch(() => undefined);
        const settlement = (cancelled ||
          (await this.runtime
            .invoke_host('seed.billing.status', {
              call_id: billingContext.call_id,
            })
            .catch(() => undefined))) as { state?: string; charged_amount?: unknown } | undefined;
        if (
          settlement?.state === 'settled' &&
          isCreditAmount(settlement.charged_amount) &&
          settlement.charged_amount >= 0
        ) {
          this.billingReceipts.getStore()?.add(billingContext.call_id, settlement.charged_amount);
        } else if (settlement?.state === 'released' && settlement.charged_amount === 0) {
          this.billingReceipts.getStore()?.add(billingContext.call_id, 0);
        } else this.billingReceipts.getStore()?.uncertain();
      }
      scope.handlerReturned = true;
      scope.failed = true;
      this.finishInvocationScope(scope);
      throw pluginError(error, declared.capability, this.runtime.configuration()?.locale || 'zh-CN');
    }
  }
}

function isHighFrequencyStreamRead(method: string, risk?: 'read' | 'write' | 'control'): boolean {
  return (
    risk === 'read' &&
    (method === 'ai_stream_next' || method.endsWith('_stream_next') || method.endsWith('.stream.next'))
  );
}

function stableBillingJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableBillingJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableBillingJson(item)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

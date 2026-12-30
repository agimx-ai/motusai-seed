import { randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { dialog, type BrowserWindow, type OpenDialogOptions, type Session, type WebContents } from 'electron';
import { z } from 'zod';
import { PluginRpcPeer, type PluginDataSnapshot, type RpcMessage, type SeedPluginManagedConfig } from '@motus-ai/seed-sdk';
import { ipcChannels, type SeedPluginRuntimeDefinition } from '../../shared/contracts';
import type { PluginViewConfiguration, PluginViewEvent, PluginViewStopReason } from '../../shared/plugin-view';

export type PluginViewServices = {
  loadData(packageId: string): Promise<PluginDataSnapshot>;
  saveData(packageId: string, data: unknown, revision: number, assertActive: () => void): Promise<PluginDataSnapshot>;
  call(packageId: string, method: string, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  reloadService?(packageId: string): Promise<void>;
};

export type RegisteredPluginResourceEntry = {
  readonly active: boolean;
  readonly rootPath: string;
  readonly resources: string[];
};

const resources = new WeakMap<Session, Map<string, RegisteredPluginResourceEntry>>();
const filePickerSchema = z.strictObject({
  extensions: z.array(z.string().regex(/^[a-zA-Z0-9]{1,16}$/)).min(1).max(16).optional(),
  multiple: z.boolean().optional(),
});
const directoryPickerSchema = z.strictObject({ defaultPath: z.string().min(1).max(4096).optional() });

function filePickerOptions(args: Record<string, unknown>): OpenDialogOptions {
  const { extensions, multiple } = filePickerSchema.parse(args);
  return {
    properties: multiple ? ['openFile', 'multiSelections'] : ['openFile'],
    ...(extensions ? { filters: [{ name: extensions.join(', '), extensions }] } : {}),
  };
}

async function directoryPickerOptions(args: Record<string, unknown>): Promise<OpenDialogOptions> {
  const { defaultPath } = directoryPickerSchema.parse(args);
  if (defaultPath === undefined) return { properties: ['openDirectory'] };
  if (
    !isAbsolute(defaultPath) ||
    defaultPath.includes('\0') ||
    (process.platform === 'win32' && /^[\\/]$/.test(parse(defaultPath).root))
  )
    throw new Error('Folder selection requires an absolute starting path.');
  const entry = await stat(defaultPath).catch(() => null);
  if (!entry?.isDirectory()) throw new Error('The starting directory is unavailable.');
  return { properties: ['openDirectory'], defaultPath };
}

const contentTypes: Record<string, string> = {
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.gif': 'image/gif',
  '.json': 'application/json',
};

/** Install before creating the product renderer so Chromium knows the resource loader. */
export function registerPluginViewProtocol(session: Session) {
  let entries = resources.get(session);
  if (!entries) {
    entries = new Map();
    resources.set(session, entries);
    session.protocol.handle('seed-plugin', async (request) => {
      try {
        const url = new URL(request.url);
        const current = entries!.get(url.hostname);
        if (!current?.active || request.method !== 'GET') return new Response('Forbidden', { status: 403 });
        const reference = decodeURIComponent(url.pathname).slice(1);
        if (!current.resources.includes(reference)) return new Response('Forbidden', { status: 403 });
        const root = await realpath(current.rootPath);
        const candidate = await realpath(resolve(root, reference));
        const boundary = relative(root, candidate);
        if (!boundary || boundary === '..' || boundary.startsWith('..' + sep))
          return new Response('Forbidden', { status: 403 });
        const bytes = await readFile(candidate);
        if (!current.active) return new Response('Gone', { status: 410 });
        return new Response(bytes, {
          headers: {
            'Content-Type': contentTypes[extname(candidate)] ?? 'application/octet-stream',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-store',
          },
        });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    });
  }
  return entries;
}

export function registerStaticPluginResources(
  session: Session,
  generation: string,
  rootPath: string,
  allowedResources: string[],
): () => void {
  const entries = registerPluginViewProtocol(session);
  let active = true;
  entries.set(generation, {
    get active() {
      return active;
    },
    rootPath,
    resources: [...allowedResources],
  });
  return () => {
    active = false;
    entries.delete(generation);
  };
}

function registerResources(session: Session, host: SeedPluginViewHost) {
  const entries = registerPluginViewProtocol(session);
  entries.set(host.generation, {
    get active() {
      return host.active;
    },
    rootPath: host.plugin.root_path,
    resources: host.plugin.resources ?? ['main.js'],
  });
  return () => entries.delete(host.generation);
}

/** A scoped service/resource broker for trusted DOM plugins, not a rendering surface. */
type MountedPopoverClient = {
  window: BrowserWindow;
  webContents: WebContents;
  token: string;
  rpc: PluginRpcPeer;
};

export class SeedPluginViewHost {
  readonly generation = randomUUID();
  private rpc?: PluginRpcPeer;
  private owner?: BrowserWindow;
  private token?: string;
  private mounted = false;
  private visibilityRevision = 0;
  private stopped = false;
  private selectingFiles = false;
  private releaseResources?: () => void;
  private readonly popoverClients = new Map<string, MountedPopoverClient>();
  private readonly extraSessionReleases = new Map<Session, () => void>();

  get active() {
    return !this.stopped;
  }

  get managedSignature(): string {
    return this.managedOverride?.signature ?? '';
  }

  constructor(
    readonly plugin: SeedPluginRuntimeDefinition,
    private readonly services: PluginViewServices,
    private appearance: Pick<PluginViewConfiguration, 'locale' | 'theme'>,
    private readonly report: (error: Error) => void,
    private readonly managedOverride?: {
      managedConfig?: SeedPluginManagedConfig | null;
      displayName?: string;
      signature?: string;
    },
  ) {
    if (plugin.api_version !== 2 || !plugin.sdk_manifest) throw new Error('Plugin view requires SDK v2.');
  }

  private assertActive() {
    if (this.stopped) throw Object.assign(new Error('Plugin view runtime stopped.'), { code: 'plugin_view_stopped' });
  }

  mount(owner: BrowserWindow, token: string, visible = true): PluginViewConfiguration {
    this.assertActive();
    if (owner.isDestroyed()) throw new Error('Plugin view owner is unavailable.');
    if (this.owner !== owner || this.token !== token) {
      this.mounted = false;
      this.send({ type: 'stop' });
      this.rpc?.close();
      this.releaseResources?.();
      this.owner = owner;
      this.token = token;
      this.releaseResources = registerResources(owner.webContents.session, this);
      this.rpc = new PluginRpcPeer(
        this.generation,
        (message) => this.send({ type: 'message', message }),
        async (method, args, signal) => {
          const assertCurrent = () => {
            this.assertActive();
            if (this.owner !== owner || this.token !== token || owner.isDestroyed() || signal.aborted)
              throw new Error('Plugin view owner is no longer active.');
          };
          assertCurrent();
          const id = this.plugin.package_id;
          if (method === 'runtime.reload') {
            if (!this.services.reloadService) throw new Error('Plugin service reload is unavailable.');
            await this.services.reloadService(id);
            return null;
          }
          if (method === 'data.load') return await this.services.loadData(id);
          if (method === 'data.save') {
            if (!Number.isSafeInteger(args.revision) || Number(args.revision) < 0)
              throw new Error('Invalid data revision.');
            return await this.services.saveData(id, args.data, Number(args.revision), assertCurrent);
          }
          if (method === 'files.pick' || method === 'files.pickDirectory') {
            if (!this.mounted || this.selectingFiles)
              throw new Error('File selection requires a mounted plugin surface.');
            const visibilityRevision = this.visibilityRevision;
            const assertVisible = () => {
              assertCurrent();
              if (!this.mounted || this.visibilityRevision !== visibilityRevision)
                throw new Error('Plugin surface was hidden during file selection.');
            };
            this.selectingFiles = true;
            try {
              const directory = method === 'files.pickDirectory';
              const options = directory ? await directoryPickerOptions(args) : filePickerOptions(args);
              assertVisible();
              const result = await dialog.showOpenDialog(owner, options);
              assertVisible();
              const paths = result.canceled ? [] : result.filePaths;
              return directory ? (paths[0] ?? null) : paths;
            } finally {
              this.selectingFiles = false;
            }
          }
          if (method.startsWith('service.'))
            return await this.services.call(id, method.slice('service.'.length), args, signal);
          throw new Error('Unknown plugin view operation.');
        },
      );
    }
    if (visible) this.mounted = true;
    return this.buildConfiguration();
  }

  private buildConfiguration(): PluginViewConfiguration {
    const base = 'seed-plugin://' + this.generation + '/';
    const baseManifest = this.plugin.sdk_manifest!;
    const manifest = this.managedOverride?.displayName
      ? { ...baseManifest, name: this.managedOverride.displayName }
      : baseManifest;
    return {
      generation: this.generation,
      installationId: this.plugin.installation_id,
      ...(this.managedOverride?.managedConfig !== undefined
        ? { managedConfig: this.managedOverride.managedConfig }
        : {}),
      manifest,
      entryUrl: base + 'main.js',
      resources: this.plugin.resources,
      ...(this.plugin.resources?.includes('styles.css') ? { styleUrl: base + 'styles.css' } : {}),
      ...this.appearance,
    };
  }

  /**
   * Mounts a lightweight secondary popover client (e.g. Delegate's top-most Liquid Glass `popoverView`)
   * without disturbing the primary product window's mounted page/background session.
   */
  mountPopover(owner: BrowserWindow, senderWebContents: WebContents, token: string): PluginViewConfiguration {
    this.assertActive();
    if (owner.isDestroyed() || senderWebContents.isDestroyed()) {
      throw new Error('Plugin popover owner is unavailable.');
    }
    const existing = this.popoverClients.get(token);
    if (existing) {
      return this.buildConfiguration();
    }
    const targetSession = senderWebContents.session;
    if (!this.releaseResources) {
      this.releaseResources = registerResources(targetSession, this);
    } else if (this.owner && !this.owner.isDestroyed() && this.owner.webContents.session !== targetSession) {
      if (!this.extraSessionReleases.has(targetSession)) {
        this.extraSessionReleases.set(targetSession, registerResources(targetSession, this));
      }
    }
    const sendToPopover = (
      event:
        | Omit<Extract<PluginViewEvent, { type: 'message' }>, 'token'>
        | Omit<Extract<PluginViewEvent, { type: 'appearance' }>, 'token'>
        | Omit<Extract<PluginViewEvent, { type: 'stop' }>, 'token'>,
    ) => {
      if (!senderWebContents.isDestroyed()) {
        senderWebContents.send(ipcChannels.pluginViewEvent, { token, ...event });
      }
    };
    const rpc = new PluginRpcPeer(
      this.generation,
      (message) => sendToPopover({ type: 'message', message }),
      async (method, args, signal) => {
        const assertCurrent = () => {
          this.assertActive();
          if (
            !this.popoverClients.has(token) ||
            owner.isDestroyed() ||
            senderWebContents.isDestroyed() ||
            signal.aborted
          ) {
            throw new Error('Plugin popover owner is no longer active.');
          }
        };
        assertCurrent();
        const id = this.plugin.package_id;
        if (method === 'runtime.reload') {
          if (!this.services.reloadService) throw new Error('Plugin service reload is unavailable.');
          await this.services.reloadService(id);
          return null;
        }
        if (method === 'data.load') return await this.services.loadData(id);
        if (method === 'data.save') {
          if (!Number.isSafeInteger(args.revision) || Number(args.revision) < 0)
            throw new Error('Invalid data revision.');
          return await this.services.saveData(id, args.data, Number(args.revision), assertCurrent);
        }
        if (method.startsWith('service.'))
          return await this.services.call(id, method.slice('service.'.length), args, signal);
        throw new Error('Unknown plugin popover operation.');
      },
    );
    this.popoverClients.set(token, { window: owner, webContents: senderWebContents, token, rpc });
    return this.buildConfiguration();
  }

  hasPopover(token: string): boolean {
    return this.popoverClients.has(token);
  }

  unmountPopover(token: string): void {
    const client = this.popoverClients.get(token);
    if (!client) return;
    this.popoverClients.delete(token);
    client.rpc.close();
  }

  async receive(owner: BrowserWindow, token: string, message: unknown) {
    this.assertActive();
    const popoverClient = this.popoverClients.get(token);
    if (popoverClient) {
      if (popoverClient.window !== owner || owner.isDestroyed() || popoverClient.webContents.isDestroyed()) {
        throw new Error('Invalid plugin view owner.');
      }
      const encoded = JSON.stringify(message);
      if (!encoded || encoded.length > 2 * 1024 * 1024) throw new Error('Invalid plugin view message size.');
      await popoverClient.rpc.receive(message as RpcMessage);
      return;
    }
    if (this.owner !== owner || this.token !== token || owner.isDestroyed())
      throw new Error('Invalid plugin view owner.');
    const encoded = JSON.stringify(message);
    if (!encoded || encoded.length > 2 * 1024 * 1024) throw new Error('Invalid plugin view message size.');
    await this.rpc!.receive(message as RpcMessage);
  }

  private send(
    event:
      | Omit<Extract<PluginViewEvent, { type: 'message' }>, 'token'>
      | Omit<Extract<PluginViewEvent, { type: 'appearance' }>, 'token'>
      | Omit<Extract<PluginViewEvent, { type: 'stop' }>, 'token'>,
  ) {
    if (this.owner && this.token && !this.owner.isDestroyed())
      this.owner.webContents.send(ipcChannels.pluginViewEvent, { token: this.token, ...event });
  }

  unmount(): void {
    this.mounted = false;
    this.visibilityRevision++;
  }

  owns(owner: BrowserWindow, token: string): boolean {
    if (!this.active) return false;
    if (this.owner === owner && this.token === token) return true;
    const popoverClient = this.popoverClients.get(token);
    return Boolean(popoverClient && popoverClient.window === owner);
  }

  sendEvent(name: string, data: unknown): void {
    if (!this.active) return;
    if (this.rpc) {
      void this.rpc.call('view.event', { name, data }).catch((error) => {
        if (this.active) this.report(error);
      });
    }
    for (const client of this.popoverClients.values()) {
      void client.rpc.call('view.event', { name, data }).catch(() => undefined);
    }
  }

  setAppearance(appearance: Pick<PluginViewConfiguration, 'locale' | 'theme'>): void {
    this.appearance = appearance;
    if (!this.active) return;
    this.send({ type: 'appearance', appearance });
    for (const client of this.popoverClients.values()) {
      if (!client.webContents.isDestroyed()) {
        client.webContents.send(ipcChannels.pluginViewEvent, {
          token: client.token,
          type: 'appearance',
          appearance,
        });
      }
    }
  }

  async destroy(reason: PluginViewStopReason = 'replaced'): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.send({ type: 'stop', reason });
    for (const client of this.popoverClients.values()) {
      if (!client.webContents.isDestroyed()) {
        client.webContents.send(ipcChannels.pluginViewEvent, {
          token: client.token,
          type: 'stop',
          reason,
        });
      }
      client.rpc.close();
    }
    this.popoverClients.clear();
    this.mounted = false;
    this.rpc?.close();
    this.releaseResources?.();
    for (const release of this.extraSessionReleases.values()) {
      release();
    }
    this.extraSessionReleases.clear();
    this.owner = undefined;
  }
}

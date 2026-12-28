import type { PluginResources, PluginSidebar, PluginSidebarItem } from '@motus-ai/seed-sdk';

type RegisteredItem = PluginSidebarItem & { iconSources?: Readonly<{ light: string; dark?: string }> };
export type PluginSidebarEntry = Readonly<RegisteredItem & { key: string; pluginId: string }>;
type PluginViewTarget = Readonly<{ view: string; params?: Readonly<Record<string, string>> }>;
export type PluginSettingsTarget = Readonly<{ view?: never; params: Readonly<Record<string, string>> }>;
export type PluginPageTarget = PluginViewTarget | PluginSettingsTarget;
export type PluginSidebarRoute = PluginViewTarget & { key: string; pluginId: string; title: string };
type Owner = { items: Map<string, RegisteredItem>; resolveResource?: PluginResources['url'] };
const idPattern = /^[a-z][a-z0-9._-]{0,127}$/;
const workbenchIdPattern = /^[a-zA-Z0-9._-]{1,128}$/;
const hostSlots = new Set(['overview', 'plugins', 'activity', 'quick-actions', 'notifications']);
const empty: readonly PluginSidebarEntry[] = Object.freeze([]);

function validatePageParams(params: Readonly<Record<string, string>>) {
  if (!params || typeof params !== 'object' || Array.isArray(params) || Object.keys(params).length > 16 ||
      Object.entries(params).some(([key, value]) => !idPattern.test(key) || typeof value !== 'string' || value.length > 512))
    throw new Error('Invalid plugin page parameters.');
}

/** Owns only generic navigation metadata. Plugin data and page rendering stay in the plugin. */
export class PluginSidebarRegistry {
  private readonly owners = new Map<string, Owner>();
  private readonly listeners = new Set<() => void>();
  private readonly routeListeners = new Set<(route: PluginSidebarRoute) => void>();
  private readonly settingsListeners = new Set<(pluginId: string, target: PluginSettingsTarget) => void>();
  private readonly workbenchListeners = new Set<(workbenchId: string) => boolean | Promise<boolean>>();
  private readonly meetingListeners = new Set<(meetingId: string) => boolean | Promise<boolean>>();
  private readonly removalListeners = new Set<(key: string) => void>();
  private entries: readonly PluginSidebarEntry[] = empty;
  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  readonly snapshot = () => this.entries;
  onOpen(listener: (route: PluginSidebarRoute) => void) {
    this.routeListeners.add(listener);
    return () => {
      this.routeListeners.delete(listener);
    };
  }
  onOpenSettings(listener: (pluginId: string, target: PluginSettingsTarget) => void) {
    this.settingsListeners.add(listener);
    return () => { this.settingsListeners.delete(listener); };
  }
  onOpenWorkbench(listener: (workbenchId: string) => boolean | Promise<boolean>) {
    this.workbenchListeners.add(listener);
    return () => {
      this.workbenchListeners.delete(listener);
    };
  }
  onOpenMeeting(listener: (meetingId: string) => boolean | Promise<boolean>) {
    this.meetingListeners.add(listener);
    return () => {
      this.meetingListeners.delete(listener);
    };
  }

  /** An item was explicitly removed, rather than temporarily withdrawn during frontend replacement. */
  onRemove(listener: (key: string) => void) {
    this.removalListeners.add(listener);
    return () => {
      this.removalListeners.delete(listener);
    };
  }

  attach(pluginId: string, resolveResource?: PluginResources['url']): {
    api: PluginSidebar;
    openSettings(params?: Readonly<Record<string, string>>): boolean;
    openWorkbench(workbenchId: string): Promise<boolean>;
    openMeeting(meetingId: string): Promise<boolean>;
    dispose(): void;
  } {
    const owner: Owner = { items: new Map(), resolveResource };
    this.owners.set(pluginId, owner);
    this.publish();
    const assertCurrent = () => {
      if (this.owners.get(pluginId) !== owner) throw new Error('Plugin sidebar registration is no longer active.');
    };
    return {
      api: {
        supportsHost: (host) => hostSlots.has(host),
        register: (item) => {
          assertCurrent();
          if (owner.items.has(item.id)) throw new Error('Duplicate plugin navigation item: ' + item.id);
          let current = this.validate(item, owner);
          owner.items.set(current.id, current);
          this.publish();
          let disposed = false;
          return {
            update: (change) => {
              assertCurrent();
              if (disposed || owner.items.get(current.id) !== current)
                throw new Error('Plugin navigation item was removed.');
              const next = this.validate({ ...current, ...change, id: current.id }, owner);
              owner.items.set(current.id, next);
              current = next;
              this.publish();
            },
            dispose: () => {
              if (disposed) return;
              disposed = true;
              if (this.owners.get(pluginId) !== owner || owner.items.get(current.id) !== current) return;
              const removed: string[] = [];
              const remove = (id: string) => {
                for (const child of [...owner.items.values()])
                  if (child.parent && 'item' in child.parent && child.parent.item === id) remove(child.id);
                owner.items.delete(id);
                removed.push(id);
              };
              remove(current.id);
              this.publish();
              for (const id of removed)
                for (const listener of this.removalListeners) listener(pluginId + ':' + id);
            },
          };
        },
        open: async (id) => {
          assertCurrent();
          return this.open(pluginId + ':' + id);
        },
      },
      openSettings: (params = {}) => {
        assertCurrent();
        validatePageParams(params);
        if (!this.settingsListeners.size) return false;
        const target = { params: Object.freeze({ ...params }) };
        for (const listener of this.settingsListeners) listener(pluginId, target);
        return true;
      },
      openWorkbench: async (workbenchId) => {
        assertCurrent();
        const normalized = typeof workbenchId === 'string' ? workbenchId.trim() : '';
        if (!workbenchIdPattern.test(normalized)) throw new Error('Invalid workbench identifier.');
        if (!this.workbenchListeners.size) return false;
        let opened = false;
        for (const listener of this.workbenchListeners) {
          if (await listener(normalized)) opened = true;
        }
        return opened;
      },
      openMeeting: async (meetingId) => {
        assertCurrent();
        const normalized = typeof meetingId === 'string' ? meetingId.trim() : '';
        if (!workbenchIdPattern.test(normalized)) throw new Error('Invalid meeting identifier.');
        if (!this.meetingListeners.size) return false;
        let opened = false;
        for (const listener of this.meetingListeners) {
          if (await listener(normalized)) opened = true;
        }
        return opened;
      },
      dispose: () => {
        if (this.owners.get(pluginId) !== owner) return;
        this.owners.delete(pluginId);
        this.publish();
      },
    };
  }

  open(key: string): boolean {
    const entry = this.entries.find((item) => item.key === key);
    if (entry?.onSelect) {
      entry.onSelect();
      return true;
    }
    if (!entry?.view || !this.routeListeners.size) return false;
    const route: PluginSidebarRoute = {
      key,
      pluginId: entry.pluginId,
      title: entry.title,
      view: entry.view,
      ...(entry.params ? { params: { ...entry.params } } : {}),
    };
    for (const listener of this.routeListeners) listener(route);
    return true;
  }

  private validate(item: PluginSidebarItem, owner: Owner): RegisteredItem {
    if (
      !idPattern.test(item.id) ||
      typeof item.title !== 'string' ||
      !item.title.trim() ||
      item.title.length > 160 ||
      (item.description !== undefined && (typeof item.description !== 'string' || item.description.length > 240)) ||
      (item.view !== undefined && !idPattern.test(item.view)) ||
      (item.onSelect !== undefined && (typeof item.onSelect !== 'function' || item.view !== undefined)) ||
      (item.icon !== undefined && (typeof item.icon !== 'string' || !idPattern.test(item.icon))) ||
      (item.order !== undefined && (!Number.isFinite(item.order) || Math.abs(item.order) > 10000)) ||
      (item.badge !== undefined && (!Number.isSafeInteger(item.badge) || item.badge < 0))
    )
      throw new Error('Invalid plugin navigation item.');
    if (!owner.items.has(item.id) && owner.items.size >= 2000) throw new Error('Too many plugin navigation items.');
    if (item.params !== undefined) {
      if (!item.view || item.onSelect !== undefined) throw new Error('Invalid plugin page parameters.');
      validatePageParams(item.params);
    }
    if (item.parent !== undefined && (!item.parent || typeof item.parent !== 'object'))
      throw new Error('Invalid plugin navigation parent.');
    if (item.parent) {
      if ('host' in item.parent) {
        if (Object.keys(item.parent).length !== 1 || !hostSlots.has(item.parent.host))
          throw new Error('Unknown navigation extension position.');
        if (item.parent.host === 'quick-actions' && (!item.onSelect || item.badge !== undefined))
          throw new Error('Quick actions must be standalone menu actions.');
        if (item.parent.host === 'notifications' && !item.onSelect && !item.view)
          throw new Error('Notification items must provide a view or onSelect handler.');
      } else {
        if (Object.keys(item.parent).length !== 1 || !idPattern.test(item.parent.item))
          throw new Error('Invalid plugin navigation parent.');
        let id: string | undefined = item.parent.item;
        const seen = new Set([item.id]);
        while (id) {
          if (seen.has(id)) throw new Error('Plugin navigation cycle.');
          seen.add(id);
          if (seen.size > 4) throw new Error('Plugin navigation is too deeply nested.');
          const parent = owner.items.get(id);
          if (!parent) throw new Error('Plugin navigation parent is not registered.');
          id = parent.parent && 'item' in parent.parent ? parent.parent.item : undefined;
        }
      }
    }
    // Reparenting a whole branch must also respect the depth of its existing descendants.
    const candidates = new Map(owner.items);
    candidates.set(item.id, item);
    for (const candidate of candidates.values()) {
      let parent = candidate.parent;
      let depth = 1;
      const seen = new Set([candidate.id]);
      while (parent && 'item' in parent) {
        if (seen.has(parent.item)) throw new Error('Plugin navigation cycle.');
        seen.add(parent.item);
        if (++depth > 4) throw new Error('Plugin navigation is too deeply nested.');
        parent = candidates.get(parent.item)?.parent;
        if (parent && 'host' in parent && (parent.host === 'quick-actions' || parent.host === 'notifications'))
          throw new Error('Host slot items cannot contain child navigation items.');
      }
    }
    const { iconAsset } = item;
    let iconSources: RegisteredItem['iconSources'];
    if (iconAsset !== undefined) {
      const resolveResource = owner.resolveResource;
      if (!resolveResource || !iconAsset || typeof iconAsset.light !== 'string' || !iconAsset.light.endsWith('.svg') ||
          (iconAsset.dark !== undefined && (typeof iconAsset.dark !== 'string' || !iconAsset.dark.endsWith('.svg'))))
        throw new Error('Plugin navigation icons must reference declared SVG resources.');
      iconSources = Object.freeze({
        light: resolveResource(iconAsset.light),
        dark: iconAsset.dark === undefined ? undefined : resolveResource(iconAsset.dark),
      });
    }
    return Object.freeze({
      ...item,
      iconAsset: iconAsset && Object.freeze({ light: iconAsset.light, dark: iconAsset.dark }),
      iconSources,
      ...(item.parent ? { parent: Object.freeze({ ...item.parent }) } : {}),
      ...(item.params ? { params: Object.freeze({ ...item.params }) } : {}),
    });
  }

  private publish() {
    this.entries = Object.freeze(
      [...this.owners]
        .flatMap(([pluginId, owner]) =>
          [...owner.items.values()].map((item) => Object.freeze({ ...item, pluginId, key: pluginId + ':' + item.id })),
        )
        .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.key.localeCompare(b.key)),
    );
    for (const listener of this.listeners) listener();
  }
}

export const pluginSidebar = new PluginSidebarRegistry();

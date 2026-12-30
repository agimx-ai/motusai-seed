import type {
  PluginBrowserAction,
  PluginBrowserActionHandle,
  PluginBrowserExtensions,
  PluginBrowserTabContext,
  PluginResources,
} from '@motus-ai/seed-sdk';
import type { BrowserExtensionActionSummary, BrowserWorkStateSnapshot } from '../../../shared/browser-work';

const ID_PATTERN = /^[a-z][a-z0-9._-]{0,127}$/;
const DEFAULT_TAB_CONTEXT: PluginBrowserTabContext = Object.freeze({
  tabId: null,
  url: '',
  title: '',
  isBlank: true,
  isLoading: false,
  mediaCount: 0,
});

type RegisteredAction = PluginBrowserAction & {
  iconSources?: Readonly<{ light: string; dark?: string }>;
};

type Owner = {
  items: Map<string, RegisteredAction>;
  resolveResource?: PluginResources['url'];
};

function contextFromSnapshot(snapshot: BrowserWorkStateSnapshot | null | undefined): PluginBrowserTabContext {
  if (!snapshot) return DEFAULT_TAB_CONTEXT;
  const activeTab = snapshot.tabs.find((t) => t.active) ?? snapshot.tabs[0] ?? null;
  if (!activeTab) return DEFAULT_TAB_CONTEXT;
  return Object.freeze({
    tabId: activeTab.id,
    url: activeTab.url || '',
    title: activeTab.title || '',
    isBlank: Boolean(activeTab.isBlank),
    isLoading: Boolean(activeTab.isLoading),
    mediaCount: activeTab.mediaCount ?? 0,
  });
}

function contextsEqual(a: PluginBrowserTabContext, b: PluginBrowserTabContext): boolean {
  return (
    a.tabId === b.tabId &&
    a.url === b.url &&
    a.title === b.title &&
    a.isBlank === b.isBlank &&
    a.isLoading === b.isLoading &&
    a.mediaCount === b.mediaCount
  );
}

/**
 * Owns Delegate browser toolbar extension registrations (`Plugin.addBrowserAction`) and
 * live read-only active-tab metadata synchronization. Never exposes cookies or page content.
 */
export class PluginBrowserExtensionsRegistry {
  private readonly owners = new Map<string, Owner>();
  private readonly contextListeners = new Set<(ctx: PluginBrowserTabContext) => void>();
  private activeContext: PluginBrowserTabContext = DEFAULT_TAB_CONTEXT;
  private hostSubscribed = false;
  private syncScheduled = false;

  private ensureHostSubscription(): void {
    if (this.hostSubscribed || typeof window === 'undefined') return;
    const api = window.motusSeed;
    if (!api || typeof api.browserWorkGetState !== 'function') return;
    this.hostSubscribed = true;

    const applyState = (snapshot: BrowserWorkStateSnapshot | null | undefined) => {
      const next = contextFromSnapshot(snapshot);
      if (contextsEqual(this.activeContext, next)) return;
      this.activeContext = next;
      for (const listener of this.contextListeners) {
        try {
          listener(next);
        } catch {
          // Isolate plugin listener errors
        }
      }
    };

    void api.browserWorkGetState().then(applyState).catch(() => undefined);
    if (typeof api.subscribe === 'function') {
      api.subscribe((event) => {
        if (event.type === 'browser_work.changed') {
          applyState(event.state);
        }
      });
    }
  }

  private validate(item: PluginBrowserAction, owner: Owner): RegisteredAction {
    if (!item || typeof item !== 'object') throw new Error('Invalid browser action.');
    if (!ID_PATTERN.test(item.id)) throw new Error('Invalid browser action id: ' + item.id);
    const title = String(item.title || '').trim().slice(0, 80);
    if (!title) throw new Error('Browser action title is required.');
    const hasPopover = typeof item.popoverView === 'string' && item.popoverView.trim().length > 0;
    const hasClick = typeof item.onClick === 'function';
    if (hasPopover && hasClick) {
      throw new Error('Browser action cannot specify both popoverView and onClick.');
    }
    if (!hasPopover && !hasClick) {
      throw new Error('Browser action must specify either popoverView or onClick.');
    }

    let iconSources: Readonly<{ light: string; dark?: string }> | undefined;
    if (item.iconAsset?.light && owner.resolveResource) {
      const light = owner.resolveResource(item.iconAsset.light);
      const dark = item.iconAsset.dark ? owner.resolveResource(item.iconAsset.dark) : undefined;
      iconSources = Object.freeze({ light, ...(dark ? { dark } : {}) });
    }

    let badge: number | string | undefined;
    if (typeof item.badge === 'number' && Number.isFinite(item.badge) && item.badge > 0) {
      badge = Math.round(item.badge);
    } else if (typeof item.badge === 'string' && item.badge.trim()) {
      badge = item.badge.trim().slice(0, 4);
    }

    const popoverWidth =
      typeof item.popoverWidth === 'number' && Number.isFinite(item.popoverWidth)
        ? Math.max(300, Math.min(520, Math.round(item.popoverWidth)))
        : undefined;

    return {
      id: item.id,
      title,
      ...(typeof item.description === 'string' && item.description.trim()
        ? { description: item.description.trim().slice(0, 180) }
        : {}),
      ...(typeof item.icon === 'string' && item.icon.trim() ? { icon: item.icon.trim().slice(0, 64) } : {}),
      ...(item.iconAsset ? { iconAsset: item.iconAsset } : {}),
      ...(iconSources ? { iconSources } : {}),
      ...(hasPopover ? { popoverView: item.popoverView!.trim().slice(0, 128) } : {}),
      ...(hasClick ? { onClick: item.onClick } : {}),
      ...(popoverWidth !== undefined ? { popoverWidth } : {}),
      ...(badge !== undefined ? { badge } : {}),
      ...(item.defaultPinned === true ? { defaultPinned: true } : {}),
      ...(typeof item.order === 'number' && Number.isFinite(item.order) ? { order: item.order } : {}),
    };
  }

  private buildSummaries(): BrowserExtensionActionSummary[] {
    const list: BrowserExtensionActionSummary[] = [];
    for (const [pluginId, owner] of this.owners) {
      for (const action of owner.items.values()) {
        list.push({
          key: `${pluginId}:${action.id}`,
          pluginId,
          actionId: action.id,
          title: action.title,
          ...(action.description ? { description: action.description } : {}),
          ...(action.icon ? { icon: action.icon } : {}),
          ...(action.iconSources
            ? {
                iconSources: {
                  light: action.iconSources.light,
                  ...(action.iconSources.dark ? { dark: action.iconSources.dark } : {}),
                },
              }
            : {}),
          ...(action.popoverView ? { popoverView: action.popoverView } : {}),
          ...(action.popoverWidth !== undefined ? { popoverWidth: action.popoverWidth } : {}),
          ...(action.badge !== undefined ? { badge: action.badge } : {}),
          pinned: Boolean(action.defaultPinned),
          ...(action.defaultPinned ? { defaultPinned: true } : {}),
          ...(action.order !== undefined ? { order: action.order } : {}),
        });
      }
    }
    return list.sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.title.localeCompare(b.title));
  }

  private scheduleHostSync(): void {
    if (this.syncScheduled || typeof window === 'undefined') return;
    const syncFn = window.motusSeed?.browserWorkSyncExtensionActions;
    if (typeof syncFn !== 'function') return;
    this.syncScheduled = true;
    queueMicrotask(() => {
      this.syncScheduled = false;
      void syncFn(this.buildSummaries()).catch(() => undefined);
    });
  }

  getActiveTab(): PluginBrowserTabContext {
    this.ensureHostSubscription();
    return this.activeContext;
  }

  onContextChange(listener: (context: PluginBrowserTabContext) => void): () => void {
    this.ensureHostSubscription();
    this.contextListeners.add(listener);
    return () => {
      this.contextListeners.delete(listener);
    };
  }

  triggerAction(actionKey: string): void {
    const idx = actionKey.indexOf(':');
    if (idx <= 0) return;
    const pluginId = actionKey.slice(0, idx);
    const actionId = actionKey.slice(idx + 1);
    const action = this.owners.get(pluginId)?.items.get(actionId);
    if (!action?.onClick) return;
    void Promise.resolve(action.onClick(this.getActiveTab())).catch(() => undefined);
  }

  /**
   * Attaches a plugin to the Delegate extension registry.
   * When `readOnlySurface` is true (used inside the secondary `popoverView`), `register()` returns
   * a harmless no-op handle so re-running `plugin.onload()` to mount the popover view never duplicates
   * or overwrites the main window's registered toolbar actions.
   */
  attach(
    pluginId: string,
    resolveResource?: PluginResources['url'],
    options?: { readOnlySurface?: boolean },
  ): { api: PluginBrowserExtensions; dispose(): void } {
    this.ensureHostSubscription();
    const readOnlySurface = options?.readOnlySurface === true;
    const localListeners = new Set<() => void>();

    if (readOnlySurface) {
      return {
        api: {
          register: () => ({ update: () => {}, dispose: () => {} }),
          getActiveTab: () => this.getActiveTab(),
          onContextChange: (listener) => {
            const off = this.onContextChange(listener);
            localListeners.add(off);
            return () => {
              localListeners.delete(off);
              off();
            };
          },
          closePopover: () => {
            void window.motusSeed?.browserWorkClosePopover?.();
          },
          revealDownload: async (savePath) =>
            Boolean(await window.motusSeed?.browserWorkRevealFile?.(savePath)),
          clearObservedMedia: async (tabId) => {
            await window.motusSeed?.browserWorkClearObservedMedia?.(tabId);
          },
        },
        dispose: () => {
          for (const off of localListeners) off();
          localListeners.clear();
        },
      };
    }

    const owner: Owner = { items: new Map(), resolveResource };
    this.owners.set(pluginId, owner);
    this.scheduleHostSync();

    const assertCurrent = () => {
      if (this.owners.get(pluginId) !== owner) {
        throw new Error('Plugin browser extension registration is no longer active.');
      }
    };

    return {
      api: {
        register: (item): PluginBrowserActionHandle => {
          assertCurrent();
          if (owner.items.has(item.id)) {
            throw new Error('Duplicate browser action id: ' + item.id);
          }
          let current = this.validate(item, owner);
          owner.items.set(current.id, current);
          this.scheduleHostSync();
          let disposed = false;
          return {
            update: (change) => {
              assertCurrent();
              if (disposed || owner.items.get(current.id) !== current) return;
              const next = this.validate({ ...current, ...change, id: current.id }, owner);
              owner.items.set(current.id, next);
              current = next;
              this.scheduleHostSync();
            },
            dispose: () => {
              if (disposed) return;
              disposed = true;
              if (this.owners.get(pluginId) !== owner || owner.items.get(current.id) !== current) return;
              owner.items.delete(current.id);
              this.scheduleHostSync();
            },
          };
        },
        getActiveTab: () => this.getActiveTab(),
        onContextChange: (listener) => {
          const off = this.onContextChange(listener);
          localListeners.add(off);
          return () => {
            localListeners.delete(off);
            off();
          };
        },
        closePopover: () => {
          void window.motusSeed?.browserWorkClosePopover?.();
        },
        revealDownload: async (savePath) =>
          Boolean(await window.motusSeed?.browserWorkRevealFile?.(savePath)),
        clearObservedMedia: async (tabId) => {
          await window.motusSeed?.browserWorkClearObservedMedia?.(tabId);
        },
      },
      dispose: () => {
        for (const off of localListeners) off();
        localListeners.clear();
        if (this.owners.get(pluginId) === owner) {
          this.owners.delete(pluginId);
          this.scheduleHostSync();
        }
      },
    };
  }
}

export const pluginBrowserExtensions = new PluginBrowserExtensionsRegistry();

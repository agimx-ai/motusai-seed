/**
 * Read-only snapshot of the currently active Delegate browser tab exposed to Delegate extensions.
 * Never includes cookies, auth headers, or raw page content.
 */
export type PluginBrowserTabContext = Readonly<{
  tabId: string | null;
  url: string;
  title: string;
  isBlank: boolean;
  isLoading: boolean;
  mediaCount: number;
}>;

/**
 * A Delegate browser toolbar extension contribution registered by plugin code (never by manifest UI declarations).
 * Users can pin/unpin registered actions next to the Delegate address bar and open their Liquid Glass popover.
 */
export type PluginBrowserAction = {
  /** Stable identifier within the owning plugin. */
  id: string;
  /** Display title shown in the Delegate Extensions menu and toolbar tooltip. */
  title: string;
  /** Optional short subtitle shown inside the Delegate Extensions menu. */
  description?: string;
  /** Lucide icon name (for example "clapperboard" or "languages"). Used when no SVG iconAsset is provided. */
  icon?: string;
  /** Package-relative paths to declared SVG resources. Light is reused when dark is omitted. */
  iconAsset?: Readonly<{ light: string; dark?: string }>;
  /** A view type registered with Plugin.registerView(type, creator) to mount inside the Delegate Liquid Glass popover. */
  popoverView?: string;
  /** Execute directly without opening a popover. Mutually exclusive with popoverView. */
  onClick?: (context: PluginBrowserTabContext) => void | Promise<void>;
  /** Preferred popover width in CSS px (clamped by host to 300..520; default 380). */
  popoverWidth?: number;
  /** Optional badge count or short label (up to 4 chars) shown on the pinned toolbar button. */
  badge?: number | string;
  /** Pin to the Delegate address bar by default until the user customizes pin state. */
  defaultPinned?: boolean;
  /** Optional sort order hint inside the Extensions menu. */
  order?: number;
};

export type PluginBrowserActionHandle = {
  update(change: Partial<Omit<PluginBrowserAction, 'id'>>): void;
  dispose(): void;
};

export type PluginBrowserExtensions = {
  register(action: PluginBrowserAction): PluginBrowserActionHandle;
  /** Current active Delegate tab read-only metadata snapshot. */
  getActiveTab(): PluginBrowserTabContext;
  /** Subscribe to active Delegate tab navigation / media-count updates. Returns an unsubscribe function. */
  onContextChange(listener: (context: PluginBrowserTabContext) => void): () => void;
  /** Close the currently open browser extension popover if owned by this plugin. */
  closePopover(): void;
  /** Reveal a file previously saved inside Delegate's managed downloads directory in Finder / Explorer. */
  revealDownload?(savePath: string): Promise<boolean>;
  /** Clear passively observed media entries for a Delegate tab. */
  clearObservedMedia?(tabId?: string): Promise<void>;
};

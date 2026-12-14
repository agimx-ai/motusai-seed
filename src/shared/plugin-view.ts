import type { PluginManifest, RpcMessage, SeedPluginManagedConfig } from '@motus-ai/seed-sdk';

export type PluginViewStopReason = 'replaced' | 'removed';

/** Lifecycle and service messages only. Layout and scrolling never cross IPC. */
export type PluginViewEvent = { token: string } & (
  | { type: 'message'; message: RpcMessage }
  | { type: 'appearance'; appearance: Pick<PluginViewConfiguration, 'locale' | 'theme'> }
  | { type: 'stop'; reason?: PluginViewStopReason }
);

export type PluginViewConfiguration = {
  installationId?: string;
  managedConfig?: SeedPluginManagedConfig | null;
  generation: string;
  manifest: PluginManifest;
  entryUrl: string;
  resources?: string[];
  styleUrl?: string;
  locale: string;
  theme: 'light' | 'dark';
};

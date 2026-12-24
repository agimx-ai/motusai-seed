import {
  createToolSearchExtension,
  type ExtensionAPI,
  type ExtensionFactory,
} from '@earendil-works/pi-coding-agent';
import type { SeedLocalizedText } from '@motus-ai/seed-sdk';

export const deferredToolLoaderName = 'tool_search';

export type DeferredToolMetadata = {
  name: string;
  risk: 'read' | 'write' | 'control';
  displayName?: SeedLocalizedText;
  deferLoading?: boolean;
};

/**
 * Thin policy-scoped bridge around Pi SDK's native `createToolSearchExtension()` (`tool_search`).
 *
 * Deferred capability tools are registered directly with Pi's native `exposure: "deferred"`
 * (so they stay out of initial model tool declarations and remain O(1) in prompt size).
 * When the model calls `tool_search(query, limit)`, Pi's built-in BM25 ranker searches only
 * deferred tools permitted by the current mode/policy (`allowed`) and activates matches via
 * `pi.setActiveTools(...)`, recording the loadout change in the session transcript.
 */
export class DeferredCapabilityTools {
  private deferredNames = new Set<string>();
  private allowed = new Set<string>();

  begin(allowedNames: string[]): string[] {
    this.allowed = new Set(allowedNames);
    const hasSearchableDeferred = allowedNames.some((name) => this.deferredNames.has(name));
    return allowedNames.filter(
      (name) => !this.deferredNames.has(name) && (name !== deferredToolLoaderName || hasSearchableDeferred),
    );
  }

  end(): void {
    this.allowed.clear();
  }

  factory(metadata: () => readonly DeferredToolMetadata[]): ExtensionFactory {
    const officialExtension = createToolSearchExtension();
    return (pi: ExtensionAPI) => {
      this.deferredNames = new Set(metadata().filter((tool) => tool.deferLoading).map((tool) => tool.name));

      const scopedApi = new Proxy(pi, {
        get: (target, prop, receiver) => {
          if (prop === 'getAllTools') {
            return () =>
              target
                .getAllTools()
                .filter((tool) => this.allowed.has(tool.name) && this.deferredNames.has(tool.name));
          }
          if (prop === 'setActiveTools') {
            return (toolNames: string[]) => {
              const filtered = toolNames.filter((name) => this.allowed.has(name));
              target.setActiveTools(filtered);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });

      officialExtension(scopedApi);

      pi.on('session_start', () => {
        this.end();
      });
      pi.on('session_shutdown', () => {
        this.end();
      });
    };
  }
}

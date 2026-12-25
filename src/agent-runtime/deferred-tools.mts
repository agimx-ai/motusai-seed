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
 * Extracts deferred tool names already discovered (via `tool_search`) or called in prior turns
 * of the same session transcript so follow-up turns do not lose previously activated tools.
 */
export function extractActivatedDeferredToolNamesFromMessages(messages: unknown): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(messages)) return names;
  for (const entry of messages) {
    if (!entry || typeof entry !== 'object') continue;
    const msg = entry as {
      role?: unknown;
      toolName?: unknown;
      details?: { loaded?: unknown } | null;
      content?: unknown;
    };
    if (msg.role === 'toolResult' && msg.toolName === deferredToolLoaderName) {
      const loaded = msg.details?.loaded;
      if (Array.isArray(loaded)) {
        for (const item of loaded) {
          if (typeof item === 'string' && item.trim()) names.add(item.trim());
        }
      }
    }
    if (msg.role === 'assistant' && Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (
          block &&
          typeof block === 'object' &&
          (block as { type?: unknown }).type === 'toolCall' &&
          typeof (block as { name?: unknown }).name === 'string'
        ) {
          const name = (block as { name: string }).name.trim();
          if (name && name !== deferredToolLoaderName) names.add(name);
        }
      }
    }
  }
  return names;
}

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
  private sessionActivated = new Set<string>();

  begin(allowedNames: string[], previouslyActivatedNames?: Iterable<string>): string[] {
    this.allowed = new Set(allowedNames);
    if (previouslyActivatedNames) {
      for (const name of previouslyActivatedNames) {
        if (this.deferredNames.has(name)) {
          this.sessionActivated.add(name);
        }
      }
    }
    const hasSearchableDeferred = allowedNames.some((name) => this.deferredNames.has(name));
    const initial = allowedNames.filter(
      (name) =>
        (!this.deferredNames.has(name) || this.sessionActivated.has(name)) &&
        (name !== deferredToolLoaderName || hasSearchableDeferred),
    );
    return initial;
  }

  end(): void {
    this.allowed.clear();
  }

  resetSession(): void {
    this.allowed.clear();
    this.sessionActivated.clear();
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
              for (const name of filtered) {
                if (this.deferredNames.has(name)) this.sessionActivated.add(name);
              }
              target.setActiveTools(filtered);
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });

      officialExtension(scopedApi);

      pi.on('session_start', () => {
        this.resetSession();
      });
      pi.on('session_shutdown', () => {
        this.resetSession();
      });
    };
  }
}

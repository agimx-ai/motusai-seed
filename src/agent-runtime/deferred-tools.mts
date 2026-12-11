import { Type } from 'typebox';
import type { ExtensionAPI, ExtensionFactory } from '@earendil-works/pi-coding-agent';
import type { SeedLocalizedText } from '@motus-ai/seed-sdk';

export const deferredToolLoaderName = 'load_plugin_tools';

export type DeferredToolMetadata = {
  name: string;
  risk: 'read' | 'write' | 'control';
  displayName?: SeedLocalizedText;
  deferLoading?: boolean;
};

/** Pi owns registration and execution; this only selects opted-in tools for the current prompt. */
export class DeferredCapabilityTools {
  private tools = new Map<string, DeferredToolMetadata>();
  private allowed = new Set<string>();
  private pi: ExtensionAPI | undefined;

  begin(allowedNames: string[]): string[] {
    this.allowed = new Set(allowedNames);
    const canLoad = allowedNames.some((name) => this.tools.has(name));
    return allowedNames.filter((name) => !this.tools.has(name) && (name !== deferredToolLoaderName || canLoad));
  }

  end(): void {
    this.allowed.clear();
  }

  factory(metadata: () => readonly DeferredToolMetadata[]): ExtensionFactory {
    return (pi) => {
      this.tools = new Map(metadata().filter((tool) => tool.deferLoading).map((tool) => [tool.name, tool]));
      const catalog = [...this.tools.values()]
        .map((tool) => `${tool.name} [${tool.risk}]: ${tool.displayName?.en_US || tool.name}`)
        .join('\n');
      pi.registerTool({
        name: deferredToolLoaderName,
        label: 'Load Plugin Tools',
        description:
          'Load the parameter schemas of the installed plugin tools needed for this task. ' +
          'Choose exact names from the catalog below. Load only the tools you need; their full schemas become ' +
          'available for your next response. This does not execute an operation or grant permissions. ' +
          'Tools outside the current mode or policy remain unavailable.\n' +
          catalog,
        parameters: Type.Object(
          {
            tool_names: Type.Array(Type.String({ minLength: 1, maxLength: 64 }), {
              minItems: 1,
              maxItems: 8,
              uniqueItems: true,
            }),
          },
          { additionalProperties: false },
        ),
        execute: async (_id, { tool_names }, signal) => {
          signal?.throwIfAborted();
          if (this.pi !== pi || !this.allowed.has(deferredToolLoaderName)) {
            throw new Error('Plugin tool loading is unavailable for this run.');
          }
          const registered = new Set(pi.getAllTools().map((tool) => tool.name));
          for (const name of tool_names) {
            if (!this.tools.has(name) || !this.allowed.has(name) || !registered.has(name)) {
              throw new Error(`Plugin tool is unavailable in the current mode or policy: ${name}`);
            }
          }
          // Validate the entire selection before changing Pi's active tools.
          pi.setActiveTools([...new Set([...pi.getActiveTools(), ...tool_names])]);
          return {
            content: [
              {
                type: 'text',
                text: `Loaded plugin tools: ${tool_names.join(', ')}. Use their declared schemas.`,
              },
            ],
            details: { loaded_tools: tool_names },
          };
        },
      });
      pi.on('session_start', () => {
        this.pi = pi;
        this.end();
      });
      pi.on('session_shutdown', () => {
        if (this.pi === pi) {
          this.pi = undefined;
          this.end();
        }
      });
    };
  }
}

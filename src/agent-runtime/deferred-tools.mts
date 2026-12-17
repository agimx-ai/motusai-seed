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
      const deferredNames = [...this.tools.keys()];
      const toolNameItemSchema =
        deferredNames.length > 0
          ? Type.Unsafe<string>({
              type: 'string',
              enum: deferredNames,
              description: 'Exact deferred plugin/terminal tool name from this enum (never built-in workbench_* tools).',
            })
          : Type.String({ minLength: 1, maxLength: 64 });
      const catalog = [...this.tools.values()]
        .map((tool) => `${tool.name} [${tool.risk}]: ${tool.displayName?.en_US || tool.displayName?.zh_Hans || tool.name}`)
        .join('\n');
      pi.registerTool({
        name: deferredToolLoaderName,
        label: 'Load Plugin Tools',
        description:
          'ONLY call this tool for deferred plugin/terminal tools listed in the catalog below — NEVER pass already-active built-in tools (`workbench_*`, `read`, `list`, `workbench_preview_dataset`, `workbench_query_dataset`, `workbench_export_file`, etc.), which are ALREADY active from turn 1 and can be called directly without loading. ' +
          'Load the parameter schemas of the installed plugin or terminal tools needed for this task, choosing exact names from the catalog below so their schemas become available on your next response. ' +
          'This does not execute an operation or grant permissions. Tools outside the current mode or policy remain unavailable.\n' +
          catalog,
        parameters: Type.Object(
          {
            tool_names: Type.Array(toolNameItemSchema, {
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
          const currentActive = new Set(pi.getActiveTools());
          const toLoad: string[] = [];
          const alreadyActive: string[] = [];
          for (const name of tool_names) {
            if (name === deferredToolLoaderName || !this.allowed.has(name) || !registered.has(name)) {
              throw new Error(`Plugin tool is unavailable in the current mode or policy: ${name}`);
            }
            if (!this.tools.has(name) || currentActive.has(name)) {
              alreadyActive.push(name);
              continue;
            }
            toLoad.push(name);
          }
          // Validate the entire selection before changing Pi's active tools.
          if (toLoad.length > 0) {
            pi.setActiveTools([...new Set([...pi.getActiveTools(), ...toLoad])]);
          }
          const messages: string[] = [];
          if (toLoad.length > 0) {
            messages.push(`Loaded plugin tools: ${toLoad.join(', ')}. Use their declared schemas.`);
          }
          if (alreadyActive.length > 0) {
            messages.push(`Already active and ready to call directly (no loading needed): ${alreadyActive.join(', ')}.`);
          }
          return {
            content: [
              {
                type: 'text',
                text: messages.join(' '),
              },
            ],
            details: {
              loaded_tools: toLoad,
              ...(alreadyActive.length > 0 ? { already_active_tools: alreadyActive } : {}),
            },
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

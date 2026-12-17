import { describe, expect, it } from 'vitest';
import { DeferredCapabilityTools, deferredToolLoaderName } from './deferred-tools.mjs';

describe('DeferredCapabilityTools', () => {
  it('hides deferred tools initially and activates validated selections on demand', async () => {
    const controller = new DeferredCapabilityTools();
    let registeredTool: {
      name: string;
      parameters: { properties: { tool_names: { items: { type?: string; enum?: string[] } } } };
      execute: (id: string, input: { tool_names: string[] }) => Promise<{ details: unknown }>;
    } | null = null;
    const handlers = new Map<string, () => void>();
    let activeTools = ['read_file', deferredToolLoaderName];
    const allTools = [
      { name: 'read_file' },
      { name: deferredToolLoaderName },
      { name: 'mail__send' },
      { name: 'mail__search' },
    ];

    controller.factory(() => [
      { name: 'mail__send', risk: 'write', deferLoading: true },
      { name: 'mail__search', risk: 'read', deferLoading: true },
    ])({
      registerTool(tool: typeof registeredTool) {
        registeredTool = tool;
      },
      on(name: string, fn: () => void) {
        handlers.set(name, fn);
      },
      getAllTools: () => allTools,
      getActiveTools: () => activeTools,
      setActiveTools: (next: string[]) => {
        activeTools = next;
      },
    } as never);

    handlers.get('session_start')?.();

    expect(registeredTool!.parameters.properties.tool_names.items.type).toBe('string');
    expect(registeredTool!.parameters.properties.tool_names.items.enum).toEqual([
      'mail__send',
      'mail__search',
    ]);

    expect(controller.begin(['read_file', 'mail__search', deferredToolLoaderName])).toEqual([
      'read_file',
      deferredToolLoaderName,
    ]);
    expect(controller.begin(['read_file', deferredToolLoaderName])).toEqual(['read_file']);

    controller.begin(['read_file', 'mail__search', deferredToolLoaderName]);
    await expect(registeredTool!.execute('tc-1', { tool_names: ['mail__send'] })).rejects.toThrow(
      'unavailable in the current mode or policy',
    );
    const loaded = await registeredTool!.execute('tc-2', { tool_names: ['mail__search'] });
    expect(loaded.details).toEqual({ loaded_tools: ['mail__search'] });
    expect(activeTools).toEqual(['read_file', deferredToolLoaderName, 'mail__search']);

    const alreadyActiveResult = await registeredTool!.execute('tc-3', { tool_names: ['read_file'] });
    expect(alreadyActiveResult.details).toEqual({
      loaded_tools: [],
      already_active_tools: ['read_file'],
    });
    expect(activeTools).toEqual(['read_file', deferredToolLoaderName, 'mail__search']);
  });
});

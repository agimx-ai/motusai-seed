import { describe, expect, it, vi } from 'vitest';
import {
  createCapabilityTransport,
  createPluginEdgeClient,
} from '../src/edge/index.js';

describe('@motus-ai/seed-sdk/edge plugin client', () => {
  it('createCapabilityTransport preserves legacy string workbenchId and supports enterprise_storage options', async () => {
    const calls: Array<{ capability: string; method: string; args: Record<string, unknown> }> = [];
    const invoke = vi.fn(async (capability: string, method: string, args: Record<string, unknown>) => {
      calls.push({ capability, method, args });
      return { ok: true };
    });

    const wbTransport = createCapabilityTransport(invoke, 'wb-99');
    await wbTransport.request({ type: 'schema.catalog' });

    const pluginTransport = createCapabilityTransport(invoke, {
      capability: 'enterprise_storage',
      workbenchId: 'ignored-wb',
    });
    await pluginTransport.request({ type: 'schema.catalog' });

    expect(calls).toEqual([
      {
        capability: 'workbench_cloud',
        method: 'edge_command',
        args: { command: { type: 'schema.catalog' }, workbenchId: 'wb-99' },
      },
      {
        capability: 'enterprise_storage',
        method: 'edge_command',
        args: { command: { type: 'schema.catalog' } },
      },
    ]);
  });

  it('createPluginEdgeClient invokes enterprise_storage methods and forwards providerPluginId', async () => {
    const invocations: Array<{
      capability: string;
      method: string;
      arguments: Record<string, unknown>;
      provider_plugin_id?: string;
    }> = [];

    const edge = createPluginEdgeClient(
      {
        invoke: async (inv) => {
          invocations.push(inv);
          if (inv.method === 'list_collections') {
            return { collections: [{ key: 'plg_com_acme_hr_a1b2c3.candidates' }] };
          }
          if (inv.method === 'edge_command') {
            const cmd = inv.arguments.command as { type: string };
            if (cmd.type === 'items.create') {
              return { rows: [{ id: 'row-1', name: 'Alice' }] };
            }
            if (cmd.type === 'schema.sync_collection') {
              return { collection: { key: 'plg_com_acme_hr_a1b2c3.candidates' }, action: 'created' };
            }
            if (cmd.type === 'schema.delete_collection') {
              return { deleted: true, key: 'plg_com_acme_hr_a1b2c3.candidates' };
            }
          }
          return {};
        },
      },
      { providerPluginId: 'custom.edge.provider' },
    );

    const synced = await edge.schema.syncCollection({
      name: 'candidates',
      display_name: '候选人',
      default_access: 'org_read_owner_write',
      fields: [{ name: 'name', type: 'string' }],
    });
    expect(synced).toEqual({
      collection: { key: 'plg_com_acme_hr_a1b2c3.candidates' },
      action: 'created',
    });

    const created = await edge.collection<{ id: string; name: string }>('candidates').create({
      name: 'Alice',
    });
    expect(created).toEqual({ id: 'row-1', name: 'Alice' });

    const listed = await edge.listCollections();
    expect(listed).toEqual({
      collections: [{ key: 'plg_com_acme_hr_a1b2c3.candidates' }],
    });

    const deleted = await edge.schema.deleteCollection('candidates', { purgeData: true });
    expect(deleted).toEqual({
      deleted: true,
      key: 'plg_com_acme_hr_a1b2c3.candidates',
    });

    expect(invocations).toEqual([
      {
        capability: 'enterprise_storage',
        method: 'edge_command',
        provider_plugin_id: 'custom.edge.provider',
        arguments: {
          command: {
            type: 'schema.sync_collection',
            spec: {
              name: 'candidates',
              display_name: '候选人',
              default_access: 'org_read_owner_write',
              fields: [{ name: 'name', type: 'string' }],
            },
          },
        },
      },
      {
        capability: 'enterprise_storage',
        method: 'edge_command',
        provider_plugin_id: 'custom.edge.provider',
        arguments: {
          command: {
            type: 'items.create',
            collection: 'candidates',
            item: { name: 'Alice' },
          },
        },
      },
      {
        capability: 'enterprise_storage',
        method: 'list_collections',
        provider_plugin_id: 'custom.edge.provider',
        arguments: {},
      },
      {
        capability: 'enterprise_storage',
        method: 'edge_command',
        provider_plugin_id: 'custom.edge.provider',
        arguments: {
          command: {
            type: 'schema.delete_collection',
            name: 'candidates',
            purge_data: true,
          },
        },
      },
    ]);
  });
});

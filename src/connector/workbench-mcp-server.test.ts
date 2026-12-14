import http from 'node:http';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SeedWorkbenchMcpServer,
  formatExternalDebugClientLabel,
  resolveExternalDebugSource,
} from './workbench-mcp-server';

const EXPECTED_TOOLS = [
  'seed_workbench_list',
  'seed_workbench_create',
  'seed_workbench_open_workspace',
  'seed_workbench_close_workspace',
  'seed_workbench_catalog',
  'seed_workbench_preview_dataset',
  'seed_workbench_sync_collection',
  'seed_workbench_get_function',
  'seed_workbench_sync_function',
  'seed_workbench_delete_function',
  'seed_workbench_test_function',
  'seed_workbench_list_function_runs',
  'seed_workbench_install_packages',
  'seed_workbench_preview',
  'seed_workbench_verify',
  'seed_workbench_inspect_page',
  'seed_workbench_publish',
  'seed_workbench_history',
];

async function startMcpHttpServer(mcpServer: SeedWorkbenchMcpServer): Promise<{ url: string; close: () => Promise<void> }> {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v);
      else if (Array.isArray(v)) headers.set(k, v.join(', '));
    }
    const bodyBuffer = Buffer.concat(chunks);
    const request = new Request(`http://127.0.0.1${req.url || '/mcp/workbench'}`, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' || bodyBuffer.length === 0 ? undefined : bodyBuffer,
    });
    const response = await mcpServer.handle(request);
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}/mcp/workbench`,
    close: async () => {
      await mcpServer.close();
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    },
  };
}

describe('SeedWorkbenchMcpServer', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) {
      await fn();
    }
  });

  it('registers all 18 seed_workbench_* tools and routes payloads cleanly', async () => {
    const invoke = vi.fn(async (op: Record<string, unknown>) => {
      if (op.type === 'dev.list_apps') return { activeAppId: 'demo', apps: [] };
      if (op.type === 'function.sync') return { ok: true, key: op.key };
      return { ok: true, op };
    });

    const mcp = new SeedWorkbenchMcpServer(invoke);
    const srv = await startMcpHttpServer(mcp);
    cleanups.push(srv.close);

    const client = new Client({ name: 'test-codex', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(srv.url)));
    cleanups.push(() => client.close());

    const instructions = client.getInstructions();
    expect(instructions).toContain('https://motusseed.com/llms.txt');
    expect(instructions).toContain('runtimeDir');

    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name)).toEqual(EXPECTED_TOOLS);

    const listResult = await client.callTool({ name: 'seed_workbench_list', arguments: {} });
    expect(listResult.isError).toBeFalsy();
    expect(invoke).toHaveBeenCalledWith({ type: 'dev.list_apps' }, expect.any(AbortSignal));

    const openResult = await client.callTool({
      name: 'seed_workbench_open_workspace',
      arguments: { appId: 'demo', watch: true, focus: false },
    });
    expect(openResult.isError).toBeFalsy();
    expect(invoke).toHaveBeenCalledWith(
      {
        type: 'dev.open_workspace',
        appId: 'demo',
        watch: true,
        focus: false,
        source: {
          id: 'test-codex',
          label: 'Test Codex',
          version: '1.0.0',
          transport: 'mcp',
        },
      },
      expect.any(AbortSignal),
    );

    const closeResult = await client.callTool({
      name: 'seed_workbench_close_workspace',
      arguments: { appId: 'demo' },
    });
    expect(closeResult.isError).toBeFalsy();
    expect(invoke).toHaveBeenCalledWith(
      { type: 'dev.close_workspace', appId: 'demo' },
      expect.any(AbortSignal),
    );
  });

  it('dynamically resolves external debug source from arbitrary MCP clients and headers without hardcoding', async () => {
    expect(formatExternalDebugClientLabel('codex-cli')).toBe('Codex CLI');
    expect(formatExternalDebugClientLabel('Codex MCP Client')).toBe('Codex');
    expect(formatExternalDebugClientLabel('codex-mcp-client')).toBe('Codex');
    expect(formatExternalDebugClientLabel('claude-code')).toBe('Claude Code');
    expect(formatExternalDebugClientLabel('claude-code-mcp-client')).toBe('Claude Code');
    expect(formatExternalDebugClientLabel('Cursor MCP Host')).toBe('Cursor');
    expect(formatExternalDebugClientLabel('Cursor IDE')).toBe('Cursor IDE');
    expect(formatExternalDebugClientLabel('MCP Client')).toBe('MCP Client');
    expect(
      resolveExternalDebugSource({ name: 'codex', version: '2.1.0' }, new Headers({ 'x-seed-client-name': 'Windsurf' })),
    ).toEqual({
      id: 'Windsurf',
      label: 'Windsurf',
      version: '2.1.0',
      transport: 'mcp',
    });

    const invoke = vi.fn(async () => ({ ok: true }));
    const mcp = new SeedWorkbenchMcpServer(invoke);
    const srv = await startMcpHttpServer(mcp);
    cleanups.push(srv.close);

    const client = new Client({ name: 'claude-code', version: '0.9.5' });
    await client.connect(new StreamableHTTPClientTransport(new URL(srv.url)));
    cleanups.push(() => client.close());

    await client.callTool({ name: 'seed_workbench_preview', arguments: { appId: 'demo' } });
    expect(invoke).toHaveBeenCalledWith(
      {
        type: 'dev.preview_staging',
        appId: 'demo',
        source: {
          id: 'claude-code',
          label: 'Claude Code',
          version: '0.9.5',
          transport: 'mcp',
        },
      },
      expect.any(AbortSignal),
    );

    const closeResult = await client.callTool({
      name: 'seed_workbench_close_workspace',
      arguments: { appId: 'demo' },
    });
    expect(closeResult.isError).toBeFalsy();
    expect(invoke).toHaveBeenCalledWith(
      { type: 'dev.close_workspace', appId: 'demo' },
      expect.any(AbortSignal),
    );
  });

  it('blocks confirm_destructive=true on seed_workbench_sync_collection and always passes confirm_destructive=false', async () => {
    const invoke = vi.fn(async (op: Record<string, unknown>) => ({ synced: true, op }));
    const mcp = new SeedWorkbenchMcpServer(invoke);
    const srv = await startMcpHttpServer(mcp);
    cleanups.push(srv.close);

    const client = new Client({ name: 'test-codex', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(srv.url)));
    cleanups.push(() => client.close());

    const blocked = await client.callTool({
      name: 'seed_workbench_sync_collection',
      arguments: {
        appId: 'demo',
        name: 'orders',
        display_name: 'Orders',
        fields: [{ name: 'title', type: 'string' }],
        confirm_destructive: true,
      },
    });
    expect(blocked.isError).toBe(true);
    expect(invoke).not.toHaveBeenCalled();

    const safe = await client.callTool({
      name: 'seed_workbench_sync_collection',
      arguments: {
        appId: 'demo',
        name: 'orders',
        display_name: 'Orders',
        fields: [{ name: 'title', type: 'string' }],
      },
    });
    expect(safe.isError).toBeFalsy();
    expect(invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'collection.sync',
        appId: 'demo',
        spec: expect.objectContaining({
          name: 'orders',
          display_name: 'Orders',
          confirm_destructive: false,
        }),
      }),
      expect.any(AbortSignal),
    );
  });

  it('returns both JSON summary text and base64 image block for seed_workbench_inspect_page(mode="visual")', async () => {
    const invoke = vi.fn(async () => ({
      summary: { appId: 'demo', textSnippet: 'Production Board Ready', errors: [] },
      screenshot: { data: 'aGVsbG8=', mimeType: 'image/png', width: 800, height: 600 },
    }));

    const mcp = new SeedWorkbenchMcpServer(invoke);
    const srv = await startMcpHttpServer(mcp);
    cleanups.push(srv.close);

    const client = new Client({ name: 'test-codex', version: '1.0.0' });
    await client.connect(new StreamableHTTPClientTransport(new URL(srv.url)));
    cleanups.push(() => client.close());

    const res = await client.callTool({
      name: 'seed_workbench_inspect_page',
      arguments: { appId: 'demo', mode: 'visual' },
    });

    expect(invoke).toHaveBeenCalledWith(
      { type: 'page.inspect', appId: 'demo', includeVisual: true },
      expect.any(AbortSignal),
    );
    expect(res.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify({ appId: 'demo', textSnippet: 'Production Board Ready', errors: [] }, null, 2),
      },
      {
        type: 'image',
        data: 'aGVsbG8=',
        mimeType: 'image/png',
      },
    ]);
  });
});

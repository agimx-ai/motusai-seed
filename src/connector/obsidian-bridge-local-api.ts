import { SeedLocalEventStream, type SeedLocalApiRegistration } from '@motus-ai/seed-sdk';
import type { PluginHostServices } from './plugin-runtime';

type ObsidianEventEnvelope = {
  id: number;
  workspace_id: string;
  created_at: string;
  event: Record<string, unknown>;
};

type BridgeHostResponse = {
  status: number;
  body?: unknown;
  raw_body_base64?: string;
  headers?: Record<string, string>;
};

const protocolVersion = 2;
const allowedOrigins = ['app://obsidian.md'];
const allowedClientIds = ['com.motusai.obsidian'];

export class ObsidianBridgeLocalApi {
  private events = new SeedLocalEventStream<ObsidianEventEnvelope>({
    initialId: Date.now() * 1_000,
    historyLimit: 256,
  });

  constructor(private readonly runtime: PluginHostServices) {}

  registration(): SeedLocalApiRegistration {
    return {
      allowed_origins: [...allowedOrigins],
      allowed_client_ids: [...allowedClientIds],
      routes: [
        { method: 'GET', path: '/status', public: true, activity: 'background' },
        { method: 'GET', path: '/workspaces', activity: 'background' },
        { method: 'POST', path: '/workspaces', activity: 'background' },
        { method: 'GET', path: '/events', activity: 'stream' },
        { method: 'GET', path: '/skills', activity: 'background' },
        { method: 'POST', path: '/attachments' },
        { method: 'GET', path: '/attachments/*', activity: 'background' },
        { method: 'DELETE', path: '/attachments/*' },
        { method: 'GET', path: '/workspaces/*', activity: 'background' },
        { method: '*', path: '/workspaces/*' },
      ],
      handle: (request, client) => this.handle(request, client),
    };
  }

  publishEvent(workspaceId: string, event: Record<string, unknown>, transient = false) {
    this.events.publish(
      (eventId) => ({
        id: eventId,
        workspace_id: workspaceId,
        created_at: new Date().toISOString(),
        event,
      }),
      typeof event.type === 'string' ? event.type : 'event',
      transient ? { replay: false } : undefined,
    );
  }

  reset() {
    this.events.close();
    this.events = new SeedLocalEventStream<ObsidianEventEnvelope>({
      initialId: Date.now() * 1_000,
      historyLimit: 256,
    });
  }

  private async handle(
    request: Request,
    authorizedClient: { auth_id: string } | null,
  ): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (method === 'GET' && url.pathname === '/events') {
      if (!authorizedClient) {
        return Response.json(
          { error: { code: 'unauthorized', message: 'A valid authorized local client token is required.' } },
          { status: 401, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      const workspaceId = url.searchParams.get('workspace_id') || '';
      const probe = (await this.runtime.invoke_host('seed.obsidian-bridge.request', {
        kind: 'workspace.exists',
        workspace_id: workspaceId,
      })) as BridgeHostResponse;
      if (probe.status !== 200) {
        return Response.json(
          { error: { code: 'workspace_not_found', message: 'Workspace was not found.' } },
          { status: 404, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      const requestedAfter = url.searchParams.get('after') || request.headers.get('last-event-id');
      const parsedAfter = requestedAfter === null || requestedAfter === '' ? NaN : Number(requestedAfter);
      const after =
        Number.isFinite(parsedAfter) && parsedAfter > 0 ? parsedAfter : this.events.latestId();
      return this.events.response({
        signal: request.signal,
        after,
        filter: (envelope) => envelope.workspace_id === workspaceId,
        ready: { protocol_version: protocolVersion },
      });
    }

    const query: Record<string, string> = {};
    url.searchParams.forEach((value, key) => {
      query[key] = value;
    });

    const headers: Record<string, string> = {};
    for (const name of ['content-type', 'x-seed-attachment-name']) {
      const value = request.headers.get(name);
      if (value) headers[name] = value;
    }

    let rawBodyBase64: string | undefined;
    let jsonBody: Record<string, unknown> | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      if (url.pathname === '/attachments') {
        const buffer = Buffer.from(await request.arrayBuffer());
        rawBodyBase64 = buffer.toString('base64');
      } else {
        const text = await request.text();
        if (text) {
          const parsed = JSON.parse(text);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return Response.json(
              { error: { code: 'invalid_request', message: 'Request body must be a JSON object.' } },
              { status: 400, headers: { 'Cache-Control': 'no-store' } },
            );
          }
          jsonBody = parsed as Record<string, unknown>;
        }
      }
    }

    const result = (await this.runtime.invoke_host('seed.obsidian-bridge.request', {
      kind: 'http',
      method,
      path: url.pathname,
      query,
      headers,
      ...(jsonBody !== undefined ? { body: jsonBody } : {}),
      ...(rawBodyBase64 !== undefined ? { raw_body_base64: rawBodyBase64 } : {}),
      ...(authorizedClient?.auth_id ? { auth_id: authorizedClient.auth_id } : {}),
    })) as BridgeHostResponse;

    if (result.status === 204) {
      return new Response(null, { status: 204 });
    }
    if (result.raw_body_base64 !== undefined) {
      return new Response(Buffer.from(result.raw_body_base64, 'base64'), {
        status: result.status,
        headers: result.headers ?? { 'Cache-Control': 'private, no-store' },
      });
    }
    return Response.json(result.body ?? {}, {
      status: result.status,
      headers: {
        'Cache-Control': 'no-store',
        ...(result.headers ?? {}),
      },
    });
  }
}

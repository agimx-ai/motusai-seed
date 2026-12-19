import type { SeedLocalApiRegistration } from '@motus-ai/seed-sdk';
import type { PluginHostServices } from './plugin-runtime';

type MeetingGatewayHostResponse = {
  status: number;
  body?: Record<string, unknown>;
};

const allowedOrigins = ['app://obsidian.md'];
const allowedClientIds = ['com.motusai.obsidian'];

/** Built-in compatibility shim for `/v1/plugins/com.motusai.seed.recording/*` routing to Seed's native MeetingManager. */
export class MeetingLegacyRecordingLocalApi {
  constructor(private readonly runtime: PluginHostServices) {}

  registration(): SeedLocalApiRegistration {
    return {
      allowed_origins: [...allowedOrigins],
      allowed_client_ids: [...allowedClientIds],
      routes: [
        { method: 'GET', path: '/status', public: true, activity: 'background' },
        { method: 'POST', path: '/start' },
        { method: 'POST', path: '/pause' },
        { method: 'POST', path: '/resume' },
        { method: 'POST', path: '/stop' },
        { method: 'POST', path: '/cancel' },
        { method: 'GET', path: '/sessions', activity: 'background' },
      ],
      handle: (request) => this.handle(request),
    };
  }

  private async handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    let body: Record<string, unknown> | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      const text = await request.text().catch(() => '');
      if (text) {
        try {
          const parsed = JSON.parse(text);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            body = parsed as Record<string, unknown>;
          }
        } catch {
          return Response.json(
            { error: { code: 'invalid_request', message: 'Request body must be valid JSON.' } },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          );
        }
      }
    }

    const result = (await this.runtime.invoke_host('seed.meeting.local-api', {
      scope: 'legacy-recording',
      method,
      path: url.pathname,
      ...(body !== undefined ? { body } : {}),
    })) as MeetingGatewayHostResponse;

    return Response.json(result.body ?? {}, {
      status: result.status,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
}

import { describe, expect, it, vi } from 'vitest';
import type { DiagnosticRecord } from '../observation-store';
import { ClientErrorTelemetry, scrubTelemetryText } from './error-telemetry';

function makeRecord(patch: Partial<DiagnosticRecord> = {}): DiagnosticRecord {
  return {
    schema_version: 1,
    event_id: 'evt-1',
    session_id: 'sess-1',
    timestamp: '2026-12-22T10:00:00.000Z',
    level: 'error',
    source: 'renderer',
    event: 'renderer.error',
    message: 'Failed opening /Users/alice/meeting.wav with Bearer secret-token-12345',
    error_name: 'TypeError',
    error_stack: 'TypeError: boom\n    at start (/Users/alice/app/meeting.js:42:10)',
    ...patch,
  };
}

describe('scrubTelemetryText', () => {
  it('redacts paths, tokens, keys, emails, and query params', () => {
    const result = scrubTelemetryText(
      '/Users/alice/file C:\\Users\\Bob\\x Bearer abcd12345678 sk-abcdef1234567890 a@b.com ?token=xyz',
      500,
    );
    expect(result).not.toContain('alice');
    expect(result).not.toContain('Bob');
    expect(result).not.toContain('abcd12345678');
    expect(result).not.toContain('sk-abcdef1234567890');
    expect(result).not.toContain('a@b.com');
    expect(result).not.toContain('xyz');
  });
});

describe('ClientErrorTelemetry', () => {
  it('sends scrubbed error payloads with flags, plugins, active view, and breadcrumbs', async () => {
    const requests: Array<{ url: string; body: Record<string, unknown>; auth: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
        auth: (init?.headers as Record<string, string>).Authorization ?? '',
      });
      return new Response(JSON.stringify({ accepted: true, group_id: '550e8400-e29b-41d4-a716-446655440000' }), {
        status: 202,
      });
    });

    const telemetry = new ClientErrorTelemetry({
      enabled: () => true,
      userId: () => 'user-1',
      accessToken: async () => 'token-1',
      eventsUrl: async () => 'wss://cloud.example.test/api/v1/distributions/motusai/events',
      appVersion: () => '0.3.48',
      platform: 'darwin',
      arch: 'arm64',
      osRelease: '24.1.0',
      featureFlags: () => ({ xiaohei: true, meeting: true, workmate: false }),
      plugins: () => [{ id: 'com.motusai.seed.agent-harness', version: '0.3.16' }],
      fetch: fetcher as unknown as typeof fetch,
      dedupWindowMs: 60_000,
    });

    telemetry.setActiveView('meeting');
    telemetry.addBreadcrumb('flag', 'changed');
    telemetry.capture(makeRecord());

    await vi.waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]?.url).toBe('https://cloud.example.test/api/v1/distributions/motusai/telemetry/errors');
    expect(requests[0]?.auth).toBe('Bearer token-1');
    expect(requests[0]?.body).toMatchObject({
      level: 'error',
      process: 'renderer',
      event_name: 'renderer.error',
      error_name: 'TypeError',
      app_version: '0.3.48',
      active_view: 'meeting',
      feature_flags: { xiaohei: true, meeting: true, workmate: false },
      plugins: [{ id: 'com.motusai.seed.agent-harness', version: '0.3.16' }],
      count: 1,
    });
    expect(String(requests[0]?.body.message)).not.toContain('alice');
    expect(String(requests[0]?.body.message)).not.toContain('secret-token-12345');
    expect(Array.isArray(requests[0]?.body.breadcrumbs)).toBe(true);
    expect((requests[0]?.body.breadcrumbs as unknown[]).length).toBe(2);
    telemetry.stop();
  });

  it('respects telemetry disabled toggle, ignores non-error levels, and coalesces duplicates', async () => {
    let enabled = false;
    const fetcher = vi.fn(async () => new Response('{}', { status: 202 }));
    const telemetry = new ClientErrorTelemetry({
      enabled: () => enabled,
      userId: () => 'user-1',
      accessToken: async () => 'token-1',
      eventsUrl: async () => 'https://cloud.example.test/api/v1/distributions/motusai/events',
      appVersion: () => '0.3.48',
      featureFlags: () => ({ meeting: true }),
      plugins: () => [],
      fetch: fetcher as unknown as typeof fetch,
      dedupWindowMs: 50,
    });

    telemetry.capture(makeRecord());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).not.toHaveBeenCalled();

    enabled = true;
    telemetry.capture(makeRecord({ level: 'warn' }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(fetcher).not.toHaveBeenCalled();

    // Burst 3 identical errors within dedupWindowMs -> 1 immediate + 1 coalesced with count=2
    telemetry.capture(makeRecord());
    telemetry.capture(makeRecord());
    telemetry.capture(makeRecord());
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2), { timeout: 1_000 });
    const secondCallBody = JSON.parse(String((fetcher.mock.calls[1]?.[1] as RequestInit).body)) as { count: number };
    expect(secondCallBody.count).toBe(2);
    telemetry.stop();
  });
});

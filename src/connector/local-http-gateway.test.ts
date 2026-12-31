import { request as httpRequest } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { SeedLocalApiRegistration } from '@motus-ai/seed-sdk'
import type { CapsRuntimeService } from './caps'
import { SeedLocalHttpGateway } from './local-http-gateway'
import { ObsidianBridgeLocalApi } from './obsidian-bridge-local-api'
import { MeetingLegacyRecordingLocalApi } from './meeting-local-api'
import { LEGACY_AGENT_HARNESS_PLUGIN_ID } from '../shared/agent-runtime'
import { LEGACY_RECORDING_PLUGIN_ID } from '../shared/builtin-capabilities'
import type { SeedPluginHost } from './plugin-host'
import { GlobalTaskActivityObserver } from './global-task-activity-observer'

const origin = 'app://obsidian.md'

function registration(name: string): SeedLocalApiRegistration {
  return {
    allowed_origins: [origin],
    allowed_client_ids: ['com.motusai.obsidian'],
    routes: [
      { method: 'GET', path: '/status', public: true, activity: 'background' },
      { method: 'POST', path: '/echo' },
      { method: 'GET', path: '/events', activity: 'stream' },
      { method: 'GET', path: '/error', public: true },
      { method: 'GET', path: '/throw', public: true },
    ],
    handle: async (request, client) => {
      const url = new URL(request.url)
      if (url.pathname === '/status') return Response.json({ plugin: name })
      if (url.pathname === '/events') return new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('event: ready\ndata: {"ok":true}\n\n'))
          controller.close()
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } })
      if (url.pathname === '/error') return Response.json({ error: { code: 'probe_failed', message: 'fallback detail' } }, { status: 400 })
      if (url.pathname === '/throw') throw new Error('plugin handler failed')
      return Response.json({ plugin: name, client, input: await request.json(), authorization_header: request.headers.get('Authorization') })
    },
  }
}

describe('SeedLocalHttpGateway', () => {
  let gateway: SeedLocalHttpGateway | undefined

  afterEach(async () => gateway?.stop())

  it.each(['auto', 'legacy'] as const)('exposes explicitly registered tools over Streamable HTTP (%s negotiation)', async (mode) => {
    const invoke = vi.fn(async () => ({ answer: 42 }))
    let available = true
    const inputSchema = {
      type: 'object',
      properties: { value: { type: 'number' }, name: { type: 'string' } },
      additionalProperties: false,
      oneOf: [
        { required: ['value'], not: { required: ['name'] } },
        { required: ['name'], not: { required: ['value'] } },
      ],
    }
    const runtime = { configuration: () => null, invoke_host: vi.fn() } as unknown as CapsRuntimeService
    const host = {
      localApi: () => undefined,
      mcpTools: () => available ? [{ name: 'read_probe', plugin: { package_id: 'com.example.probe' },
        capability: { id: 'probe' }, method: { name: 'read_probe', risk: 'read',
          description: { en_US: 'Read probe', zh_Hans: '读取探针' },
          inputSchema,
        } }] : [],
      invoke,
    } as unknown as SeedPluginHost
    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)
    await gateway.start()
    const url = new URL(`http://127.0.0.1:${gateway.port()}/mcp`)
    const client = new Client({ name: 'seed-test', version: '1.0.0' }, { versionNegotiation: { mode } })
    try {
      await client.connect(new StreamableHTTPClientTransport(url))
      expect(client.getProtocolEra()).toBe(mode === 'auto' ? 'modern' : 'legacy')
      expect((await client.listTools()).tools).toMatchObject([{ name: 'read_probe', inputSchema }])
      expect(await client.callTool({ name: 'read_probe', arguments: { value: 3 } })).toMatchObject({
        content: [{ type: 'text', text: '{"answer":42}' }],
      })
      expect(invoke).toHaveBeenCalledWith('probe', 'read_probe', expect.objectContaining({
        provider_plugin_id: 'com.example.probe', arguments: { value: 3 },
      }))
      expect(await client.callTool({ name: 'read_probe', arguments: { value: 'bad' } }))
        .toMatchObject({ isError: true })
      for (const args of [{}, { value: 3, name: 'example' }]) {
        expect(await client.callTool({ name: 'read_probe', arguments: args })).toMatchObject({ isError: true })
      }
      expect(invoke).toHaveBeenCalledTimes(1)
      available = false
      expect((await client.listTools()).tools).toEqual([])
    } finally {
      await client.close()
    }
  })

  it('rejects foreign browser origins at the MCP entrance', async () => {
    const runtime = { configuration: () => null, invoke_host: vi.fn() } as unknown as CapsRuntimeService
    const host = { localApi: () => undefined, mcpTools: () => [] } as unknown as SeedPluginHost
    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)
    await gateway.start()
    const response = await fetch(`http://127.0.0.1:${gateway.port()}/mcp`, {
      method: 'POST', headers: { Origin: 'https://other.example' }, body: '{}',
    })
    expect(response.status).toBe(403)
  })

  it('connects Obsidian to built-in experience tips without registering a plugin route', async () => {
    const invoke = vi.fn(async (service: string, args: Record<string, unknown>) => {
      if (service === 'seed.local-client.authorize') {
        expect(args).toMatchObject({ package_id: 'seed:experience-tips', client_id: 'com.motusai.obsidian', token: 'existing-token' })
        return { id: 'auth', token: args.token }
      }
      if (args.token !== 'existing-token')
        return { ok: false, status: 401, code: 'unauthorized', message: 'Not connected.' }
      return { ok: true, value: args.request }
    })
    const localApi = vi.fn()
    gateway = new SeedLocalHttpGateway(
      { configuration: () => null, invoke_host: invoke } as unknown as CapsRuntimeService,
      () => ({ localApi }) as unknown as SeedPluginHost, 0,
    )
    await gateway.start()
    const base = 'http://127.0.0.1:' + gateway.port() + '/v1/experience-tips'
    const credentials = { client_id: 'com.motusai.obsidian', installation_id: 'installation-id', display_name: 'Obsidian' }
    const post = (path: string, body: object, token = 'existing-token', from = origin) => fetch(base + path, {
      method: 'POST',
      headers: { Origin: from, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    expect((await fetch(base + '/status', { headers: { Origin: 'https://other.example' } })).status).toBe(403)
    expect((await post('/clients/authorize', { ...credentials, client_id: 'com.example.other' })).status).toBe(403)
    expect(invoke).not.toHaveBeenCalled()
    const preflight = await fetch(base + '/prepare', { method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'POST',
    } })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(origin)
    const auth = await post('/clients/authorize', credentials)
    expect(auth.status).toBe(201)
    await expect(auth.json()).resolves.toEqual({ auth_id: 'auth', token: 'existing-token' })
    expect((await post('/prepare', { title: 'Example' }, 'wrong-token')).status).toBe(401)
    const themeUrl = base + '/themes'
    expect((await fetch(themeUrl, { headers: { Origin: origin } })).status).toBe(401)
    const themes = await fetch(themeUrl, { headers: { Origin: origin, Authorization: 'Bearer existing-token' } })
    expect(themes.status).toBe(200)
    await expect(themes.json()).resolves.toEqual({ kind: 'themes' })
    const prepared = await post('/prepare', { title: 'Example' })
    expect(prepared.status).toBe(200)
    await expect(prepared.json()).resolves.toEqual({ kind: 'prepare', body: { title: 'Example' } })
    expect(invoke).toHaveBeenLastCalledWith('seed.experience-tips.request', {
      token: 'existing-token', request: { kind: 'prepare', body: { title: 'Example' } },
    })
    const context = { tip_id: '11111111-1111-4111-8111-111111111111', ticket: '22222222-2222-4222-8222-222222222222' }
    expect((await post('/edit-context', context, 'wrong-token')).status).toBe(401)
    expect((await post('/edit-context', context, 'existing-token', 'https://other.example')).status).toBe(403)
    const editContext = await post('/edit-context', context)
    expect(editContext.status).toBe(200)
    await expect(editContext.json()).resolves.toEqual({ kind: 'edit-context', body: context })
    expect((await post('/articles', {})).status).toBe(404)
    expect(localApi).not.toHaveBeenCalled()
  })

  it('can stop on account logout and restart after a later sign-in', async () => {
    const runtime = {
      configuration: () => null,
      invoke_host: vi.fn(),
    } as unknown as CapsRuntimeService
    const host = { localApi: () => undefined } as unknown as SeedPluginHost
    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)

    await gateway.start()
    expect(gateway.port()).toBeGreaterThan(0)
    await gateway.stop()
    expect(gateway.port()).toBe(0)
    await gateway.start()
    expect(gateway.port()).toBeGreaterThan(0)
  })

  it('keeps plugin-unavailable errors readable by browser clients without relaxing registered routes', async () => {
    const runtime = {
      configuration: () => null,
      invoke_host: vi.fn(),
    } as unknown as CapsRuntimeService
    const host = { localApi: () => undefined } as unknown as SeedPluginHost
    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)
    await gateway.start()

    const unavailable = await fetch(`http://127.0.0.1:${gateway.port()}/v1/plugins/com.example.missing/status`, {
      headers: { Origin: origin },
    })
    expect(unavailable.status).toBe(404)
    expect(unavailable.headers.get('Access-Control-Allow-Origin')).toBe(origin)
    await expect(unavailable.json()).resolves.toEqual({
      error: { code: 'plugin_api_unavailable', message: 'The plugin local API is unavailable.' },
    })
  })

  it('closes active local client streams before restarting after sign-in', async () => {
    const registration: SeedLocalApiRegistration = {
      allowed_origins: [origin],
      allowed_client_ids: ['com.motusai.obsidian'],
      routes: [{ method: 'GET', path: '/events', public: true }],
      handle: async () => new Response(new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('event: ready\ndata: {}\n\n'))
        },
      }), { headers: { 'Content-Type': 'text/event-stream' } }),
    }
    const runtime = {
      configuration: () => null,
      invoke_host: vi.fn(),
    } as unknown as CapsRuntimeService
    const host = {
      localApi: () => registration,
      withDiagnosticTrace: (_trace: unknown, work: () => Promise<unknown>) => work(),
    } as unknown as SeedPluginHost
    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)
    await gateway.start()

    const response = await fetch(`http://127.0.0.1:${gateway.port()}/v1/plugins/com.example.plugin/events`)
    const reader = response.body!.getReader()
    await expect(reader.read()).resolves.toMatchObject({ done: false })

    await expect(gateway.stop()).resolves.toBeUndefined()
    await gateway.start()
    expect(gateway.port()).toBeGreaterThan(0)
    await reader.cancel().catch(() => undefined)
  })

  it('accepts request bodies larger than the previous 8 MiB limit', async () => {
    const registration: SeedLocalApiRegistration = {
      allowed_origins: [origin],
      allowed_client_ids: ['com.motusai.obsidian'],
      routes: [{ method: 'POST', path: '/upload', public: true }],
      handle: async (request) => Response.json({ size: (await request.arrayBuffer()).byteLength }),
    }
    const runtime = {
      configuration: () => null,
      invoke_host: vi.fn(),
    } as unknown as CapsRuntimeService
    const host = { localApi: () => registration, withDiagnosticTrace: (_trace: unknown, work: () => Promise<unknown>) => work() } as unknown as SeedPluginHost
    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)
    await gateway.start()

    const body = new Uint8Array(8 * 1024 * 1024 + 1)
    const response = await fetch(`http://127.0.0.1:${gateway.port()}/v1/plugins/com.example.plugin/upload`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/octet-stream' },
      body,
    })

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toEqual({ size: body.byteLength })
  })

  it('owns one port and dispatches namespaced plugin routes with shared security controls', async () => {
    const registrations = new Map([
      ['com.example.first', registration('first')],
      ['com.example.second', registration('second')],
    ])
    const invoke_host = vi.fn(async (service: string, input: Record<string, unknown>) => {
      if (service === 'seed.local-client.authorize') return { id: 'authorization-1', token: 'authorized-token' }
      if (service === 'seed.local-client.verify') {
        const authorized = input.token === 'authorized-token'
        return { authorized, ...(authorized ? { auth_id: 'authorization-1' } : {}) }
      }
      throw new Error(`Unexpected service: ${service}`)
    })
    const runtime: CapsRuntimeService = {
      configuration: () => null,
      invoke_host,
    }
    const host = {
      localApi: (packageId: string) => registrations.get(packageId),
      withDiagnosticTrace: (_trace: unknown, work: () => Promise<unknown>) => work(),
      localizeError: (_packageId: string, code: string, _params: Record<string, unknown>, locale: string, fallback: string) => (
        code === 'probe_failed' && locale.startsWith('en') ? 'Localized failure.' : fallback
      ),
    } as unknown as SeedPluginHost
    const activityListener = vi.fn()
    const diagnosticListener = vi.fn()
    gateway = new SeedLocalHttpGateway(runtime, () => host, 0, new GlobalTaskActivityObserver(activityListener), diagnosticListener)
    await gateway.start()
    const base = `http://127.0.0.1:${gateway.port()}`

    const systemStatus = await fetch(`${base}/v1/status`)
    await expect(systemStatus.json()).resolves.toMatchObject({ running: true, port: gateway.port() })

    const forbiddenOrigin = await fetch(`${base}/v1/plugins/com.example.first/status`, {
      headers: { Origin: 'https://example.test' },
    })
    expect(forbiddenOrigin.status).toBe(403)
    expect(forbiddenOrigin.headers.get('Access-Control-Allow-Origin')).toBeNull()

    const preflight = await fetch(`${base}/v1/plugins/com.example.first/echo`, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization, content-type, x-seed-attachment-name',
      },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('Access-Control-Allow-Methods')).toContain('PATCH')
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('X-Seed-Attachment-Name')

    const authorization = await fetch(`${base}/v1/plugins/com.example.first/clients/authorize`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: 'com.motusai.obsidian',
        installation_id: 'installation-test',
        display_name: 'MotusAI for Obsidian',
        device_name: 'Duzhijun MacBook Pro',
      }),
    })
    expect(authorization.status).toBe(201)
    expect(invoke_host).toHaveBeenCalledWith('seed.local-client.authorize', expect.objectContaining({
      package_id: 'com.example.first', client_id: 'com.motusai.obsidian', device_name: 'Duzhijun MacBook Pro', token: '',
    }))

    const expandedAuthorization = await fetch(`${base}/v1/plugins/com.example.second/clients/authorize`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: 'Bearer authorized-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: 'com.motusai.obsidian', installation_id: 'installation-test', display_name: 'MotusAI for Obsidian',
      }),
    })
    expect(expandedAuthorization.status).toBe(201)
    expect(invoke_host).toHaveBeenCalledWith('seed.local-client.authorize', expect.objectContaining({
      package_id: 'com.example.second', token: 'authorized-token',
    }))

    const unauthorized = await fetch(`${base}/v1/plugins/com.example.first/echo`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    })
    expect(unauthorized.status).toBe(401)

    const first = await fetch(`${base}/v1/plugins/com.example.first/echo`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: 'Bearer authorized-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ value: 1 }),
    })
    await expect(first.json()).resolves.toMatchObject({
      plugin: 'first', client: { auth_id: 'authorization-1' }, input: { value: 1 }, authorization_header: null,
    })
    expect(first.headers.get('Access-Control-Allow-Origin')).toBe(origin)

    const events = await fetch(`${base}/v1/plugins/com.example.first/events`, {
      headers: { Origin: origin, Authorization: 'Bearer authorized-token' },
    })
    expect(events.headers.get('content-type')).toBe('text/event-stream')
    await expect(events.text()).resolves.toBe('event: ready\ndata: {"ok":true}\n\n')

    const second = await fetch(`${base}/v1/plugins/com.example.second/status`)
    await expect(second.json()).resolves.toEqual({ plugin: 'second' })

    const localizedError = await fetch(`${base}/v1/plugins/com.example.first/error`, {
      headers: { 'Accept-Language': 'en-US' },
    })
    await expect(localizedError.json()).resolves.toEqual({
      error: { code: 'probe_failed', message: 'Localized failure.', detail: 'fallback detail' },
    })

    const thrownError = await fetch(`${base}/v1/plugins/com.example.first/throw`)
    expect(thrownError.status).toBe(400)

    const legacyVersionedRoute = await fetch(`${base}/v1/plugins/com.example.second/v1/status`)
    expect(legacyVersionedRoute.status).toBe(404)

    const activities = activityListener.mock.calls.map(([event]) => event)
    expect(activities).toHaveLength(6)
    expect(activities.map((event) => ({
      phase: event.phase,
      operation: event.operation,
      paired: event.requestId === event.taskId,
    }))).toEqual([
      { phase: 'started', operation: 'com.example.first.local-api.post', paired: true },
      { phase: 'completed', operation: 'com.example.first.local-api.post', paired: true },
      { phase: 'started', operation: 'com.example.first.local-api.get', paired: true },
      { phase: 'failed', operation: 'com.example.first.local-api.get', paired: true },
      { phase: 'started', operation: 'com.example.first.local-api.get', paired: true },
      { phase: 'failed', operation: 'com.example.first.local-api.get', paired: true },
    ])
    const diagnostics = diagnosticListener.mock.calls.map(([event]) => event)
    expect(diagnostics).toHaveLength(10)
    for (let index = 0; index < diagnostics.length; index += 2) {
      expect(diagnostics[index]).toMatchObject({ event: 'local_api.request', phase: 'started' })
      expect(diagnostics[index + 1]).toMatchObject({ event: 'local_api.request',
        trace_id: diagnostics[index].trace_id,
        span_id: diagnostics[index].span_id, request_id: diagnostics[index].request_id })
      expect(diagnostics[index + 1].duration_ms).toBeGreaterThanOrEqual(0)
    }
    expect(diagnostics.filter((event) => event.details?.activity_visibility === 'technical').map((event) => event.operation))
      .toEqual(['GET /events', 'GET /events', 'GET /status', 'GET /status'])
    expect(diagnostics.at(-1).error_stack).toContain('plugin handler failed')
  })

  it('streams framework plugin lifecycle changes and scopes authorization events to one client installation', async () => {
    const runtime = {
      configuration: () => null,
      invoke_host: vi.fn(),
    } as unknown as CapsRuntimeService
    const host = { localApi: () => undefined } as unknown as SeedPluginHost
    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)
    await gateway.start()
    gateway.updatePluginStates([{ plugin_id: 'com.example.plugin', version: '1.0.0', state: 'ready', configuration_revision: 'revision-1' }])
    const preflight = await fetch(`http://127.0.0.1:${gateway.port()}/v1/events`, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization',
      },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe(origin)
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('Authorization')
    const controller = new AbortController()
    const response = await fetch(
      `http://127.0.0.1:${gateway.port()}/v1/events?client_id=com.example.client&installation_id=install-1`,
      { signal: controller.signal },
    )
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const nextData = async () => {
      while (true) {
        const boundary = buffer.indexOf('\n\n')
        if (boundary >= 0) {
          const block = buffer.slice(0, boundary)
          buffer = buffer.slice(boundary + 2)
          const data = block.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n')
          if (data) return JSON.parse(data) as Record<string, unknown>
          continue
        }
        const chunk = await reader.read()
        if (chunk.done) throw new Error('SSE stream closed before the expected event.')
        buffer += decoder.decode(chunk.value, { stream: true }).replaceAll('\r\n', '\n')
      }
    }

    await expect(nextData()).resolves.toMatchObject({
      type: 'gateway.ready',
      protocol_version: 1,
      plugins: [{ plugin_id: 'com.example.plugin', version: '1.0.0', state: 'ready', configuration_revision: 'revision-1' }],
    })
    gateway.updatePluginStates([
      { plugin_id: 'com.example.plugin', version: '1.0.0', state: 'ready', configuration_revision: 'revision-1' },
      { plugin_id: 'com.example.second', version: '1.0.0', state: 'ready' },
    ])
    await expect(nextData()).resolves.toMatchObject({
      type: 'plugin.runtime.changed',
      plugin: { plugin_id: 'com.example.second', version: '1.0.0', state: 'ready' },
    })
    gateway.updatePluginStates([
      { plugin_id: 'com.example.plugin', version: '1.0.0', state: 'ready', configuration_revision: 'revision-2' },
      { plugin_id: 'com.example.second', version: '1.0.0', state: 'ready' },
    ])
    await expect(nextData()).resolves.toEqual({
      type: 'plugin.configuration.changed', plugin_id: 'com.example.plugin', configuration_revision: 'revision-2',
    })
    gateway.publishStateEvent({
      type: 'client.authorization.changed', client_id: 'another-client', installation_id: 'install-2', plugin_ids: [], state: 'authorized',
    })
    gateway.publishStateEvent({
      type: 'client.authorization.changed', client_id: 'com.example.client', installation_id: 'install-1', plugin_ids: ['com.example.plugin'], state: 'authorized',
    })
    await expect(nextData()).resolves.toMatchObject({
      type: 'client.authorization.changed', client_id: 'com.example.client', installation_id: 'install-1', state: 'authorized',
    })
    gateway.updatePluginStates([])
    await expect(nextData()).resolves.toEqual({
      type: 'plugin.runtime.changed', plugin: { plugin_id: 'com.example.plugin', state: 'unavailable' },
    })
    controller.abort()
    await reader.cancel().catch(() => undefined)
  })

  it('connects Obsidian to built-in ObsidianBridgeLocalApi over /v1/plugins/com.motusai.seed.agent-harness/*', async () => {
    const invoke = vi.fn(async (service: string, args: Record<string, unknown>) => {
      if (service === 'seed.local-client.authorize') {
        expect(args).toMatchObject({
          package_id: LEGACY_AGENT_HARNESS_PLUGIN_ID,
          client_id: 'com.motusai.obsidian',
        })
        return { id: 'auth-obs', token: 'obs-token' }
      }
      if (service === 'seed.local-client.verify') {
        return args.token === 'obs-token'
          ? { authorized: true, auth_id: 'auth-obs' }
          : { authorized: false }
      }
      if (service === 'seed.obsidian-bridge.request') {
        if (args.kind === 'workspace.exists') {
          return { status: args.workspace_id === 'ws-1' ? 200 : 404 }
        }
        if (args.path === '/status') {
          return { status: 200, body: { running: true, protocol_version: 2, configured: true, workspace_count: 1 } }
        }
        if (args.method === 'POST' && args.path === '/attachments') {
          return {
            status: 201,
            body: {
              attachment_id: 'att-1',
              name: 'note.md',
              mime_type: 'text/markdown',
              size: Buffer.from(String(args.raw_body_base64 || ''), 'base64').byteLength,
            },
          }
        }
        return { status: 200, body: [] }
      }
      throw new Error(`Unexpected host service: ${service}`)
    })
    const runtime = { configuration: () => null, invoke_host: invoke } as unknown as CapsRuntimeService
    const host = {
      localApi: () => undefined,
      mcpTools: () => [],
      withDiagnosticTrace: (_trace: unknown, run: () => Promise<Response>) => run(),
      localizeError: (_packageId: string, _code: string, _params: unknown, _locale: string, fallback: string) => fallback,
    } as unknown as SeedPluginHost
    const bridgeApi = new ObsidianBridgeLocalApi(runtime)
    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)
    gateway.registerBuiltinLocalApi(LEGACY_AGENT_HARNESS_PLUGIN_ID, bridgeApi.registration())
    await gateway.start()

    const base = `http://127.0.0.1:${gateway.port()}/v1/plugins/${LEGACY_AGENT_HARNESS_PLUGIN_ID}`
    const statusRes = await fetch(`${base}/status`, { headers: { Origin: origin } })
    expect(statusRes.status).toBe(200)
    await expect(statusRes.json()).resolves.toMatchObject({ running: true, protocol_version: 2, configured: true })

    const preflight = await fetch(`${base}/attachments`, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Authorization, Content-Type, X-Seed-Attachment-Name',
      },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toContain('X-Seed-Attachment-Name')

    const authRes = await fetch(`${base}/clients/authorize`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: 'com.motusai.obsidian',
        installation_id: 'obsidian-vault-1234',
        display_name: 'Obsidian Vault',
      }),
    })
    expect(authRes.status).toBe(201)
    await expect(authRes.json()).resolves.toEqual({ auth_id: 'auth-obs', token: 'obs-token' })

    const attachRes = await fetch(`${base}/attachments`, {
      method: 'POST',
      headers: {
        Origin: origin,
        Authorization: 'Bearer obs-token',
        'Content-Type': 'text/markdown',
        'X-Seed-Attachment-Name': encodeURIComponent('note.md'),
      },
      body: '# Hello Obsidian',
    })
    expect(attachRes.status).toBe(201)
    await expect(attachRes.json()).resolves.toMatchObject({ attachment_id: 'att-1', name: 'note.md', size: 16 })

    const controller = new AbortController()
    const sseRes = await fetch(`${base}/events?workspace_id=ws-1`, {
      headers: { Origin: origin, Authorization: 'Bearer obs-token' },
      signal: controller.signal,
    })
    expect(sseRes.status).toBe(200)
    const reader = sseRes.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const nextBlock = async () => {
      while (true) {
        const idx = buffer.indexOf('\n\n')
        if (idx >= 0) {
          const block = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)
          const dataLine = block.split('\n').find((line) => line.startsWith('data:'))
          if (dataLine) return JSON.parse(dataLine.slice(5).trimStart()) as Record<string, unknown>
        }
        const chunk = await reader.read()
        if (chunk.done) throw new Error('Stream ended unexpectedly')
        buffer += decoder.decode(chunk.value, { stream: true }).replaceAll('\r\n', '\n')
      }
    }

    await expect(nextBlock()).resolves.toEqual({ protocol_version: 2 })
    bridgeApi.publishEvent('ws-1', { type: 'run.started', conversation_id: 'c-1', run_id: 'r-1' })
    const firstLive = await nextBlock()
    expect(firstLive).toMatchObject({
      workspace_id: 'ws-1',
      event: { type: 'run.started', conversation_id: 'c-1', run_id: 'r-1' },
    })

    controller.abort()
    await reader.cancel().catch(() => undefined)

    // Reconnecting without an explicit positive `after` must NOT replay historical events.
    bridgeApi.publishEvent('ws-1', { type: 'tool.completed', conversation_id: 'c-1', run_id: 'r-1' })
    const freshController = new AbortController()
    const freshRes = await fetch(`${base}/events?workspace_id=ws-1`, {
      headers: { Origin: origin, Authorization: 'Bearer obs-token' },
      signal: freshController.signal,
    })
    expect(freshRes.status).toBe(200)
    const freshReader = freshRes.body!.getReader()
    let freshBuffer = ''
    const nextFreshBlock = async () => {
      while (true) {
        const idx = freshBuffer.indexOf('\n\n')
        if (idx >= 0) {
          const block = freshBuffer.slice(0, idx)
          freshBuffer = freshBuffer.slice(idx + 2)
          const dataLine = block.split('\n').find((line) => line.startsWith('data:'))
          if (dataLine) return JSON.parse(dataLine.slice(5).trimStart()) as Record<string, unknown>
        }
        const chunk = await freshReader.read()
        if (chunk.done) throw new Error('Fresh stream ended unexpectedly')
        freshBuffer += decoder.decode(chunk.value, { stream: true }).replaceAll('\r\n', '\n')
      }
    }
    // First data block is immediately `ready`, proving earlier buffered events were not replayed.
    await expect(nextFreshBlock()).resolves.toEqual({ protocol_version: 2 })
    freshController.abort()
    await freshReader.cancel().catch(() => undefined)

    // Connecting with an explicit positive `after` cursor resumes strictly after that event id.
    const resumeController = new AbortController()
    const resumeRes = await fetch(`${base}/events?workspace_id=ws-1&after=${encodeURIComponent(String(firstLive.id))}`, {
      headers: { Origin: origin, Authorization: 'Bearer obs-token' },
      signal: resumeController.signal,
    })
    expect(resumeRes.status).toBe(200)
    const resumeReader = resumeRes.body!.getReader()
    let resumeBuffer = ''
    const nextResumeBlock = async () => {
      while (true) {
        const idx = resumeBuffer.indexOf('\n\n')
        if (idx >= 0) {
          const block = resumeBuffer.slice(0, idx)
          resumeBuffer = resumeBuffer.slice(idx + 2)
          const dataLine = block.split('\n').find((line) => line.startsWith('data:'))
          if (dataLine) return JSON.parse(dataLine.slice(5).trimStart()) as Record<string, unknown>
        }
        const chunk = await resumeReader.read()
        if (chunk.done) throw new Error('Resume stream ended unexpectedly')
        resumeBuffer += decoder.decode(chunk.value, { stream: true }).replaceAll('\r\n', '\n')
      }
    }
    await expect(nextResumeBlock()).resolves.toMatchObject({
      workspace_id: 'ws-1',
      event: { type: 'tool.completed', conversation_id: 'c-1', run_id: 'r-1' },
    })
    await expect(nextResumeBlock()).resolves.toEqual({ protocol_version: 2 })
    resumeController.abort()
    await resumeReader.cancel().catch(() => undefined)
    bridgeApi.reset()
  })

  it('mounts /mcp/workbench gated by workbenchMcpEnabled while leaving /mcp unaffected', async () => {
    const invokeHost = vi.fn(async (_service: string, input: { operation?: Record<string, unknown> }) => {
      if (input?.operation?.type === 'dev.list_apps') return { activeAppId: 'epl-plan', apps: [] }
      return { ok: true, op: input?.operation }
    })
    const runtime = { configuration: () => null, invoke_host: invokeHost } as unknown as CapsRuntimeService
    const host = {
      localApi: () => undefined,
      mcpTools: () => [],
      invoke: vi.fn(),
    } as unknown as SeedPluginHost

    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)
    await gateway.start()

    const endpoint = `http://127.0.0.1:${gateway.port()}/mcp/workbench`

    // Disabled by default -> returns 403
    const disabledRes = await fetch(endpoint, { method: 'POST', body: '{}' })
    expect(disabledRes.status).toBe(403)
    expect(await disabledRes.json()).toMatchObject({ error: { code: 'workbench_mcp_disabled' } })

    // Foreign browser Origin rejected -> returns 403
    gateway.setWorkbenchMcpEnabled(true)
    const originRes = await fetch(endpoint, {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: '{}',
    })
    expect(originRes.status).toBe(403)

    // Non-loopback Host rejected -> returns 403 (use node:http because Fetch forbids overriding Host)
    const hostStatus = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        {
          hostname: '127.0.0.1',
          port: gateway!.port(),
          path: '/mcp/workbench',
          method: 'POST',
          headers: {
            Host: 'evil.example:43127',
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        },
      )
      req.on('error', reject)
      req.end('{}')
    })
    expect(hostStatus).toBe(403)

    // Existing /mcp continues returning empty tools independently
    const legacyClient = new Client({ name: 'seed-test', version: '1.0.0' })
    const wbClient = new Client({ name: 'codex-test', version: '1.0.0' })
    try {
      await legacyClient.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${gateway.port()}/mcp`)))
      expect((await legacyClient.listTools()).tools).toEqual([])

      await wbClient.connect(new StreamableHTTPClientTransport(new URL(endpoint)))
      const tools = await wbClient.listTools()
      expect(tools.tools.map((t) => t.name)).toEqual(expect.arrayContaining([
        'seed_workbench_close_workspace',
        'seed_workbench_get_function',
        'seed_workbench_sync_function',
        'seed_workbench_delete_function',
        'seed_workbench_test_function',
        'seed_workbench_list_function_runs',
      ]))

      const res = await wbClient.callTool({ name: 'seed_workbench_list', arguments: {} })
      expect(res.isError).toBeFalsy()
      expect(invokeHost).toHaveBeenCalledWith('seed.workbench.external_mcp', {
        operation: { type: 'dev.list_apps' },
      })
    } finally {
      await legacyClient.close().catch(() => undefined)
      await wbClient.close().catch(() => undefined)
    }
  })

  it('routes authorized POST /v1/meeting/start and legacy com.motusai.seed.recording routes cleanly', async () => {
    const invokeHost = vi.fn(async (service: string, input: Record<string, unknown>) => {
      if (service === 'seed.local-client.verify') {
        if (input.token === 'obs-token' && input.package_id === LEGACY_AGENT_HARNESS_PLUGIN_ID) {
          return { authorized: true, auth_id: 'auth-obs' }
        }
        return { authorized: false }
      }
      if (service === 'seed.meeting.local-api') {
        return {
          status: 200,
          body: { ok: true, scope: input.scope, path: input.path, source: (input.body as Record<string, unknown> | undefined)?.source },
        }
      }
      return {}
    })
    const runtime = { configuration: () => null, invoke_host: invokeHost } as unknown as CapsRuntimeService
    const host = {
      localApi: () => undefined,
      mcpTools: () => [],
      invoke: vi.fn(),
      withDiagnosticTrace: (_trace: unknown, fn: () => Promise<Response>) => fn(),
    } as unknown as SeedPluginHost

    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)
    const legacyApi = new MeetingLegacyRecordingLocalApi(runtime)
    gateway.registerBuiltinLocalApi(LEGACY_RECORDING_PLUGIN_ID, legacyApi.registration())
    await gateway.start()

    const unauthorized = await fetch(`http://127.0.0.1:${gateway.port()}/v1/meeting/start`, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'microphone' }),
    })
    expect(unauthorized.status).toBe(401)

    const started = await fetch(`http://127.0.0.1:${gateway.port()}/v1/meeting/start`, {
      method: 'POST',
      headers: { Origin: origin, Authorization: 'Bearer obs-token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'mixed', title: 'Sync' }),
    })
    expect(started.status).toBe(200)
    await expect(started.json()).resolves.toMatchObject({ ok: true, scope: 'meeting', path: '/start', source: 'mixed' })

    const legacyStatus = await fetch(`http://127.0.0.1:${gateway.port()}/v1/plugins/${LEGACY_RECORDING_PLUGIN_ID}/status`, {
      headers: { Origin: origin },
    })
    expect(legacyStatus.status).toBe(200)
    await expect(legacyStatus.json()).resolves.toMatchObject({ ok: true, scope: 'legacy-recording', path: '/status' })
  })

  it('exposes GET /v1/me only to authorized local clients while keeping GET /v1/status anonymous', async () => {
    const invokeHost = vi.fn(async (service: string, args: Record<string, unknown>) => {
      if (service === 'seed.local-client.verify') {
        const authorized = args.package_id === '*' && args.token === 'valid-local-token'
        return authorized ? { authorized: true, auth_id: 'auth-1' } : { authorized: false }
      }
      if (service === 'seed.local-client.current-user') {
        return {
          authenticated: true,
          user: { id: 'seed-1', display_name: '测试用户', username: 'tester', avatar_url: null },
          organization: { id: 'org-1', name: '一厂' },
          enterprise_cloud_active: true,
          edge_user: {
            id: 'emp-1',
            username: 'zhangsan',
            display_name: '张三',
            role: 'member',
            department: '生产部',
          },
        }
      }
      return {}
    })
    const runtime = { configuration: () => null, invoke_host: invokeHost } as unknown as CapsRuntimeService
    const host = {
      localApi: () => undefined,
      mcpTools: () => [],
      invoke: vi.fn(),
      withDiagnosticTrace: (_trace: unknown, fn: () => Promise<Response>) => fn(),
    } as unknown as SeedPluginHost

    gateway = new SeedLocalHttpGateway(runtime, () => host, 0)
    await gateway.start()

    const statusRes = await fetch(`http://127.0.0.1:${gateway.port()}/v1/status`)
    expect(statusRes.status).toBe(200)
    await expect(statusRes.json()).resolves.toMatchObject({ running: true, protocol_version: 1 })

    const forbiddenOrigin = await fetch(`http://127.0.0.1:${gateway.port()}/v1/me`, {
      headers: { Origin: 'https://evil.example', Authorization: 'Bearer valid-local-token' },
    })
    expect(forbiddenOrigin.status).toBe(403)

    const missingToken = await fetch(`http://127.0.0.1:${gateway.port()}/v1/me`, {
      headers: { Origin: origin },
    })
    expect(missingToken.status).toBe(401)

    const badToken = await fetch(`http://127.0.0.1:${gateway.port()}/v1/me`, {
      headers: { Origin: origin, Authorization: 'Bearer revoked-token' },
    })
    expect(badToken.status).toBe(401)

    const preflight = await fetch(`http://127.0.0.1:${gateway.port()}/v1/me`, {
      method: 'OPTIONS',
      headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' },
    })
    expect(preflight.status).toBe(204)

    const okRes = await fetch(`http://127.0.0.1:${gateway.port()}/v1/me`, {
      headers: { Origin: origin, Authorization: 'Bearer valid-local-token' },
    })
    expect(okRes.status).toBe(200)
    await expect(okRes.json()).resolves.toMatchObject({
      authenticated: true,
      user: { id: 'seed-1', display_name: '测试用户', username: 'tester', avatar_url: null },
      organization: { id: 'org-1', name: '一厂' },
      enterprise_cloud_active: true,
      edge_user: { id: 'emp-1', username: 'zhangsan', display_name: '张三', role: 'member', department: '生产部' },
    })
  })
})

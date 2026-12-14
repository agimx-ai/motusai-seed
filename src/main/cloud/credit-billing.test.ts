import { afterEach, describe, expect, it, vi } from 'vitest'
import { CreditBillingClient } from './credit-billing'

afterEach(() => vi.unstubAllGlobals())

describe('Cloud relay request limits', () => {
  const input = { call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432', plugin_id: 'com.example.plugin',
    capability_id: 'hosted_models', method: 'complete', payload: { text: '' } }

  it.each(['relay', 'startRelayStream'] as const)('forwards a request above 1 MiB through %s', async (method) => {
    const fetchMock = vi.fn<typeof fetch>(async () => method === 'relay'
      ? Response.json({ payload: {} })
      : new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    try {
      await client[method]({ ...input, payload: { text: '内容'.repeat(200_000) } })
      expect(fetchMock).toHaveBeenCalledTimes(method === 'relay' ? 2 : 1)
      expect(Buffer.byteLength(fetchMock.mock.calls[0]![1]!.body as string)).toBeGreaterThan(1024 * 1024)
    } finally { await client.closeAllRelayStreams() }
  })

  it.each(['relay', 'startRelayStream'] as const)('bounds the complete UTF-8 envelope before sending %s', async (method) => {
    const fetchMock = vi.fn()
    const accessToken = vi.fn(async () => 'access-token')
    vi.stubGlobal('fetch', fetchMock)
    const client = new CreditBillingClient('https://cloud.example.com', accessToken)
    const emptyBytes = Buffer.byteLength(JSON.stringify(input))
    const text = '中'.repeat(Math.floor((64 * 1024 * 1024 - emptyBytes) / 3) + 1)
    await expect(client[method]({ ...input, payload: { text } }))
      .rejects.toMatchObject({ code: 'credit_relay_request_too_large' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(accessToken).not.toHaveBeenCalled()
  })

  it.each(['relay', 'startRelayStream'] as const)('preserves an HTTP 413 without a JSON error body from %s', async (method) => {
    const fetchMock = vi.fn(async () => new Response('Request Entity Too Large', { status: 413 }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    await expect(client[method](input)).rejects.toMatchObject({ code: 'credit_relay_request_too_large' })
    expect(fetchMock).toHaveBeenCalledOnce()
  })
})

describe('personal credit wallet', () => {
  it('preserves the authoritative total returned with the existing wallet response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ available: 75.25, total: 100 })));
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token');
    await expect(client.personalWallet()).resolves.toEqual({ available: 75.25, total: 100 });
  });

  it('rejects an invalid total instead of displaying a fabricated percentage', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ available: 75, total: -10 })));
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token');
    await expect(client.personalWallet()).rejects.toThrow();
  });

  it('accepts a wallet balance with two decimal places', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ available: 999.99 })))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    await expect(client.personalWallet()).resolves.toEqual({ available: 999.99 })
  })

  it('loads only the personal wallet using the current Cloud access token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ available: 2340 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }))
    vi.stubGlobal('fetch', fetchMock)

    const client = new CreditBillingClient('https://cloud.example.com/', async () => 'access-token')
    expect(await client.personalWallet()).toEqual({ available: 2340 })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://cloud.example.com/api/v1/credits/wallet')
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ headers: { Authorization: 'Bearer access-token' } })
  })

  it('rejects invalid wallet data instead of showing a misleading balance', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ available: '123' }), { status: 200 })))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    await expect(client.personalWallet()).rejects.toThrow()
  })

  it('refreshes a server-rejected access token once and retries the request', async () => {
    const accessToken = vi.fn(async (rejectedToken?: string) => rejectedToken ? 'fresh-token' : 'expired-token')
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ code: 'invalid_token', message: '登录已失效' }, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ available: 2340 }))
    vi.stubGlobal('fetch', fetchMock)

    const client = new CreditBillingClient('https://cloud.example.com', accessToken)
    await expect(client.personalWallet()).resolves.toEqual({ available: 2340 })
    expect(accessToken).toHaveBeenNthCalledWith(1)
    expect(accessToken).toHaveBeenNthCalledWith(2, 'expired-token')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ headers: { Authorization: 'Bearer expired-token' } })
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ headers: { Authorization: 'Bearer fresh-token' } })
  })

  it('does not refresh for an unrelated authorization failure', async () => {
    const accessToken = vi.fn(async () => 'access-token')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      code: 'plugin_not_authorized', message: '插件未授权',
    }, { status: 401 })))

    const client = new CreditBillingClient('https://cloud.example.com', accessToken)
    await expect(client.personalWallet()).rejects.toMatchObject({ code: 'plugin_not_authorized' })
    expect(accessToken).toHaveBeenCalledOnce()
  })
})

describe('personal credit grants', () => {
  it('loads only grant records and maps the Cloud response for the renderer', async () => {
    const createdAt = '2026-09-21T04:30:00.000Z'
    const fetchMock = vi.fn().mockResolvedValue(Response.json({
      items: [{ id: 'grant-1', amount: 100, reason: '欢迎赠送', created_at: createdAt }],
      next_cursor: '20',
    }))
    vi.stubGlobal('fetch', fetchMock)

    const client = new CreditBillingClient('https://cloud.example.com/', async () => 'access-token')
    await expect(client.personalGrants()).resolves.toEqual({
      items: [{ id: 'grant-1', amount: 100, reason: '欢迎赠送', createdAt }],
      nextCursor: '20',
    })
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://cloud.example.com/api/v1/credits/grants?page_size=20')
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ headers: { Authorization: 'Bearer access-token' } })
  })

  it('sends the pagination cursor without exposing other ledger kinds', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ items: [], next_cursor: null }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    await client.personalGrants('20')
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://cloud.example.com/api/v1/credits/grants?page_size=20&cursor=20')
  })
})

describe('generic Cloud relay client', () => {
  it.each([0, 2, 9.21])('returns actual JSON relay settlement %s separately from payload and quote', async (amount) => {
    const callId = 'a9505c1e-9f5d-4658-a3e1-594a8bab2432'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ payload: { value: 'business' }, billing: { charged_amount: 999 } }))
      .mockResolvedValueOnce(Response.json({ billable: true, call_id: callId, amount: 999,
        charged_amount: amount, price_revision: 1, state: 'settled' }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    await expect(client.relay({ call_id: callId, plugin_id: 'com.example.plugin', capability_id: 'probe', method: 'echo', payload: {} }))
      .resolves.toEqual({ payload: { value: 'business' }, billing: { state: 'settled', call_id: callId, charged_amount: amount } })
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`https://cloud.example.com/api/v1/credits/invocations/${callId}`)
  })

  it.each(['uncertain', 'released', 'lookup_failed'])('does not fabricate JSON relay settlement: %s', async (state) => {
    const fetchMock = vi.fn().mockResolvedValueOnce(Response.json({ payload: { value: 'business' } }))
    if (state === 'lookup_failed') fetchMock.mockRejectedValueOnce(new Error('Offline'))
    else fetchMock.mockResolvedValueOnce(Response.json({ billable: true,
      call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432', amount: 999, charged_amount: 2, price_revision: 1, state }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    await expect(client.relay({ call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432', plugin_id: 'com.example.plugin',
      capability_id: 'probe', method: 'echo', payload: {} })).resolves.toEqual({ payload: { value: 'business' } })
  })
  it('accepts a fractional settled charge from Cloud', async () => {
    const callId = 'a9505c1e-9f5d-4658-a3e1-594a8bab2432'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      billable: true, call_id: callId, amount: 0, charged_amount: 0.01, price_revision: 1, state: 'settled',
    })))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    await expect(client.status(callId)).resolves.toMatchObject({ charged_amount: 0.01 })
  })

  it.each([undefined, null, 'data:image/svg+xml;base64,PHN2Zy8+'])('passes through model metadata and optional dark icon %s without a plugin-specific rule', async (darkIcon) => {
    const catalog = [{ model_id: 'example/model', display_name: 'Example', badge: 'New', icon_data_url: null, display_original_multiplier_basis_points: 10_000,
      ...(darkIcon === undefined ? {} : { icon_dark_data_url: darkIcon }),
      display_discounted_multiplier_basis_points: 3000, max_output_tokens: 4096,
      context_window: 128000, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, supported_parameters: ['tools'],
      reasoning: { supported_efforts: ['low', 'high'], mandatory: false,
        default_enabled: true, default_effort: 'low' } }]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalog)))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    expect(await client.models({ plugin_id: 'com.example.plugin', capability_id: 'hosted_models', method: 'complete' }))
      .toEqual(catalog)
  })

  it('parses organization BYOK models with null credit multipliers', async () => {
    const orgId = '11111111-1111-4111-8111-111111111111'
    const catalog = [{
      model_id: `org:${orgId}:gpt-4o`,
      display_name: 'GPT-4o Enterprise',
      badge: null,
      icon_data_url: null,
      source: 'organization' as const,
      organization_id: orgId,
      organization_name: 'Acme Bio',
      billing_type: 'org_byok' as const,
      display_original_multiplier_basis_points: null,
      display_discounted_multiplier_basis_points: null,
      max_output_tokens: 16384,
      context_window: 128000,
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
      supported_parameters: ['tools'],
      reasoning: null,
    }]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(catalog)))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    expect(await client.models({ plugin_id: 'com.example.plugin', capability_id: 'hosted_models', method: 'complete' }))
      .toEqual(catalog)
  })

  it('pulls Cloud SSE chunks incrementally through an owner-bound stream handle', async () => {
    let sendSecond!: () => void
    const gate = new Promise<void>((resolve) => { sendSecond = resolve })
    const first = 'data: {"choices":[{"delta":{"content":"A"}}]}\n\n'
    const second = 'data: [DONE]\n\n'
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(first))
        void gate.then(() => { controller.enqueue(new TextEncoder().encode(second)); controller.close() })
      },
    }), { headers: { 'Content-Type': 'text/event-stream' } })))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    const input = { call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432', plugin_id: 'com.example.plugin',
      capability_id: 'hosted_models', method: 'complete', payload: { model: 'example/model', stream: true } }
    const { stream_id } = await client.startRelayStream(input)
    await expect(client.nextRelayStream('com.other.plugin', stream_id)).rejects.toThrow()
    const firstChunk = await client.nextRelayStream(input.plugin_id, stream_id)
    if (firstChunk.done) throw new Error('Expected the first chunk')
    expect(Buffer.from(firstChunk.chunk!, 'base64').toString()).toBe(first)
    sendSecond()
    const secondChunk = await client.nextRelayStream(input.plugin_id, stream_id)
    if (secondChunk.done) throw new Error('Expected the second chunk')
    expect(Buffer.from(secondChunk.chunk!, 'base64').toString()).toBe(second)
    expect(await client.nextRelayStream(input.plugin_id, stream_id)).toEqual({ done: true })
    expect(await client.nextRelayStream(input.plugin_id, stream_id)).toEqual({ done: true })
    await expect(client.nextRelayStream('com.other.plugin', stream_id)).rejects.toThrow()
    await client.closeAllRelayStreams()
  })

  it('treats concurrent reads that arrive at EOF as the same completed stream', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start(controller) { controller.close() },
    }), { headers: { 'Content-Type': 'text/event-stream' } })))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    const input = { call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432', plugin_id: 'com.example.plugin',
      capability_id: 'hosted_models', method: 'complete', payload: { model: 'example/model', stream: true } }
    const { stream_id } = await client.startRelayStream(input)

    await expect(Promise.all([
      client.nextRelayStream(input.plugin_id, stream_id),
      client.nextRelayStream(input.plugin_id, stream_id),
    ])).resolves.toEqual([{ done: true }, { done: true }])
    await expect(client.nextRelayStream(input.plugin_id, stream_id)).resolves.toEqual({ done: true })
    await client.closeAllRelayStreams()
  })

  it.each([0, 0.01, 12.34])('returns the actual settled charge %s at EOF and replays it without another lookup', async (amount) => {
    const callId = 'a9505c1e-9f5d-4658-a3e1-594a8bab2432'
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }))
      .mockResolvedValueOnce(Response.json({ billable: true, call_id: callId, amount: 999,
        charged_amount: amount, price_revision: 1, state: 'settled' }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    const { stream_id } = await client.startRelayStream({ call_id: callId, plugin_id: 'com.example.plugin',
      capability_id: 'any_relay', method: 'execute', payload: { stream: true } })
    await client.nextRelayStream('com.example.plugin', stream_id)
    const expected = { done: true, billing: { state: 'settled', call_id: callId, charged_amount: amount } }
    await expect(Promise.all([client.nextRelayStream('com.example.plugin', stream_id),
      client.nextRelayStream('com.example.plugin', stream_id)])).resolves.toEqual([expected, expected])
    await expect(client.nextRelayStream('com.example.plugin', stream_id)).resolves.toEqual(expected)
    await expect(client.nextRelayStream('com.other.plugin', stream_id)).rejects.toThrow()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[0]).toBe(`https://cloud.example.com/api/v1/credits/invocations/${callId}`)
    await client.closeAllRelayStreams()
  })

  it.each([
    { state: 'uncertain', charged_amount: null },
    { state: 'executing', charged_amount: null },
    { state: 'released', charged_amount: 0 },
    { state: 'settled', charged_amount: null },
    { state: 'settled', charged_amount: 0.001 },
    { state: 'settled', charged_amount: -1 },
  ])('does not fabricate a charge for $state / $charged_amount', async (settlement) => {
    const callId = 'a9505c1e-9f5d-4658-a3e1-594a8bab2432'
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response('', { headers: { 'Content-Type': 'text/event-stream' } }))
      .mockResolvedValueOnce(Response.json({ billable: true, call_id: callId, amount: 999,
        price_revision: 1, ...settlement })))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    const { stream_id } = await client.startRelayStream({ call_id: callId, plugin_id: 'com.example.plugin',
      capability_id: 'any_relay', method: 'execute', payload: {} })
    await expect(client.nextRelayStream('com.example.plugin', stream_id)).resolves.toEqual({ done: true })
    await client.closeAllRelayStreams()
  })

  it('keeps a completed response usable when the settlement lookup fails', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response('', { headers: { 'Content-Type': 'text/event-stream' } }))
      .mockRejectedValueOnce(new Error('Cloud unavailable')))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    const { stream_id } = await client.startRelayStream({ call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432',
      plugin_id: 'com.example.plugin', capability_id: 'any_relay', method: 'execute', payload: {} })
    await expect(client.nextRelayStream('com.example.plugin', stream_id)).resolves.toEqual({ done: true })
    await client.closeAllRelayStreams()
  })

  it('makes close idempotent and treats a late owner read as completed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(new ReadableStream({
      start() {},
    }), { headers: { 'Content-Type': 'text/event-stream' } })))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    const input = { call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432', plugin_id: 'com.example.plugin',
      capability_id: 'hosted_models', method: 'complete', payload: { model: 'example/model', stream: true } }
    const { stream_id } = await client.startRelayStream(input)

    await expect(client.closeRelayStream(input.plugin_id, stream_id)).resolves.toEqual({ closed: true })
    await expect(client.closeRelayStream(input.plugin_id, stream_id)).resolves.toEqual({ closed: false })
    await expect(client.nextRelayStream(input.plugin_id, stream_id)).resolves.toEqual({ done: true })
    await expect(client.nextRelayStream('com.other.plugin', stream_id)).rejects.toThrow()
    await client.closeAllRelayStreams()
  })

  it('refreshes a rejected access token before opening a Cloud relay stream', async () => {
    const accessToken = vi.fn(async (rejectedToken?: string) => rejectedToken ? 'fresh-token' : 'expired-token')
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ code: 'invalid_token', message: '登录已失效' }, { status: 401 }))
      .mockResolvedValueOnce(new Response('data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new CreditBillingClient('https://cloud.example.com', accessToken)
    const input = { call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432', plugin_id: 'com.example.plugin',
      capability_id: 'hosted_models', method: 'complete', payload: { model: 'example/model', stream: true } }

    const { stream_id } = await client.startRelayStream(input)
    expect(accessToken).toHaveBeenNthCalledWith(2, 'expired-token')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ headers: { Authorization: 'Bearer fresh-token' } })
    await client.closeRelayStream(input.plugin_id, stream_id)
  })

  it('sends a prepared plugin capability with the current login token', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ payload: { results: [] } }))
    vi.stubGlobal('fetch', fetchMock)
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    const input = { call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432', plugin_id: 'com.example.plugin',
      capability_id: 'search', method: 'run', payload: { query: 'hello' } }
    expect(await client.relay(input)).toEqual({ payload: { results: [] } })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://cloud.example.com/api/v1/credits/relay')
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: 'POST',
      body: JSON.stringify(input), headers: { Authorization: 'Bearer access-token' } })
  })

  it('surfaces an uncertain upstream result rather than assuming the charge was refunded', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      code: 'credit_relay_outcome_uncertain', message: '待核查',
    }, { status: 503 })))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    await expect(client.relay({ call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432',
      plugin_id: 'com.example.plugin', capability_id: 'search', method: 'run', payload: {} }))
      .rejects.toMatchObject({ code: 'credit_relay_outcome_uncertain' })
  })

  it('surfaces nested upstream error messages on HTTP 400 from startRelayStream', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      Response.json(
        { error: { message: 'Invalid parameter: encrypted_content is invalid', type: 'invalid_request_error' } },
        { status: 400 },
      ),
    ))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    await expect(client.startRelayStream({
      call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432',
      plugin_id: 'com.example.plugin',
      capability_id: 'hosted_models',
      method: 'complete',
      payload: { model: 'gpt-6-luna', stream: true },
    })).rejects.toMatchObject({
      code: 'credit_service_error',
      status: 400,
      message: 'Invalid parameter: encrypted_content is invalid',
    })
  })

  it('unwraps OpenRouter error.metadata.raw details when message is generic', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      Response.json(
        {
          error: {
            message: 'Provider returned error',
            metadata: {
              provider_name: 'OpenAI',
              raw: JSON.stringify({ error: { message: 'Duplicate item found' } }),
            },
          },
        },
        { status: 400 },
      ),
    ))
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token')
    await expect(client.startRelayStream({
      call_id: 'a9505c1e-9f5d-4658-a3e1-594a8bab2432',
      plugin_id: 'com.example.plugin',
      capability_id: 'hosted_models',
      method: 'complete',
      payload: { model: 'gpt-6-luna', stream: true },
    })).rejects.toMatchObject({
      code: 'credit_service_error',
      status: 400,
      message: 'OpenAI: Duplicate item found',
    })
  })
})

describe('Cloud credit usage client endpoints', () => {
  it('fetches usageSummary and usageRecords and maps snake_case payloads to camelCase', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          retention_days: 365,
          days: [{ date: '2026-12-03', credits_charged: 12.5, paid_call_count: 4 }],
          by_product: [
            {
              billing_product_id: 'model.generate',
              call_count: 3,
              credits_charged: 10.5,
              prompt_tokens: 1200,
              completion_tokens: 400,
            },
          ],
          by_model: [
            {
              model_id: 'openai/gpt-5',
              billing_product_id: 'model.generate',
              call_count: 3,
              credits_charged: 10.5,
              prompt_tokens: 1200,
              completion_tokens: 400,
              cached_tokens: 300,
            },
          ],
          totals: {
            credits_charged: 12.5,
            paid_call_count: 4,
            prompt_tokens: 1200,
            completion_tokens: 400,
            cached_tokens: 300,
            reasoning_tokens: 50,
          },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          items: [
            {
              id: 'call-1',
              created_at: '2026-12-03T15:00:00.000Z',
              billing_product_id: 'model.generate',
              plugin_id: 'builtin.agent',
              capability_id: 'hosted_models',
              method: 'complete',
              model_id: 'openai/gpt-5',
              charged_amount: 3.25,
              prompt_tokens: 500,
              completion_tokens: 120,
              reasoning_tokens: 20,
              cached_tokens: 100,
              duration_ms: 1450,
            },
          ],
          next_cursor: '25',
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token');
    const summary = await client.usageSummary({ days: 365, tzOffsetMinutes: -480 });
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      'https://cloud.example.com/api/v1/credits/usage/summary?days=365&tz_offset_minutes=-480',
    );
    expect(summary).toMatchObject({
      retentionDays: 365,
      source: 'cloud',
      totals: { creditsCharged: 12.5, paidCallCount: 4, cachedTokens: 300 },
      byModel: [{ modelId: 'openai/gpt-5', creditsCharged: 10.5 }],
    });

    const records = await client.usageRecords({ product: 'model.generate', modelId: 'openai/gpt-5', pageSize: 25 });
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      'https://cloud.example.com/api/v1/credits/usage/records?page_size=25&product=model.generate&model_id=openai%2Fgpt-5',
    );
    expect(records).toEqual({
      items: [
        {
          id: 'call-1',
          createdAt: '2026-12-03T15:00:00.000Z',
          billingProductId: 'model.generate',
          pluginId: 'builtin.agent',
          capabilityId: 'hosted_models',
          method: 'complete',
          modelId: 'openai/gpt-5',
          chargedAmount: 3.25,
          promptTokens: 500,
          completionTokens: 120,
          reasoningTokens: 20,
          cachedTokens: 100,
          durationMs: 1450,
        },
      ],
      nextCursor: '25',
    });
  });
});

describe('organization-scoped plugin billing normalization', () => {
  const basePluginId = 'com.motusai.seed.iq-protocol-generator';
  const orgPluginId = `${basePluginId}.org-11111111-1111-4111-8111-111111111111`;
  const otherOrgPluginId = `${basePluginId}.org-22222222-2222-4222-8222-222222222222`;
  const callId = 'a9505c1e-9f5d-4658-a3e1-594a8bab2432';

  it('normalizes outbound plugin_id and deduplicates source_plugin_ids across Cloud billing endpoints', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ billable: true, call_id: callId, amount: 10, price_revision: 1, state: 'prepared' }))
      .mockResolvedValueOnce(Response.json({ billable: true, call_id: callId, amount: 10, charged_amount: 10, price_revision: 1, state: 'settled' }))
      .mockResolvedValueOnce(Response.json({ payload: { ok: true } }))
      .mockResolvedValueOnce(Response.json({ payload: { value: 'ok' } }))
      .mockResolvedValueOnce(Response.json({ billable: true, call_id: callId, amount: 1, charged_amount: 1, price_revision: 1, state: 'settled' }))
      .mockResolvedValueOnce(Response.json([]));
    vi.stubGlobal('fetch', fetchMock);
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token');

    await client.prepare({
      invocation_id: 'b9505c1e-9f5d-4658-a3e1-594a8bab2432',
      plugin_id: orgPluginId,
      plugin_version: '0.3.8',
      capability_id: 'hosted_models',
      method: 'complete',
      arguments_sha256: 'a'.repeat(64),
      source_plugin_ids: [
        orgPluginId,
        otherOrgPluginId,
        'com.example.caller.org-33333333-3333-4333-8333-333333333333',
      ],
    });
    expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toMatchObject({
      plugin_id: basePluginId,
      source_plugin_ids: [basePluginId, 'com.example.caller'],
    });

    await client.localRelay({
      call_id: callId,
      plugin_id: orgPluginId,
      capability_id: 'generate',
      method: 'start',
      task_id: 'c9505c1e-9f5d-4658-a3e1-594a8bab2432',
      outcome: 'succeeded',
    });
    expect(JSON.parse(fetchMock.mock.calls[1]![1]!.body as string)).toMatchObject({ plugin_id: basePluginId });

    await client.relayControl({
      plugin_id: orgPluginId,
      plugin_version: '0.3.8',
      capability_id: 'audio',
      method: 'transcribe',
      payload: { action: 'Stop' },
    });
    expect(JSON.parse(fetchMock.mock.calls[2]![1]!.body as string)).toMatchObject({ plugin_id: basePluginId });

    await client.relay({
      call_id: callId,
      plugin_id: orgPluginId,
      capability_id: 'hosted_models',
      method: 'complete',
      payload: { messages: [] },
    });
    expect(JSON.parse(fetchMock.mock.calls[3]![1]!.body as string)).toMatchObject({ plugin_id: basePluginId });

    await client.models({
      plugin_id: orgPluginId,
      capability_id: 'hosted_models',
      method: 'complete',
    });
    expect(fetchMock.mock.calls[5]![0]).toBe(
      `https://cloud.example.com/api/v1/credits/relay/models?plugin_id=${encodeURIComponent(basePluginId)}&capability_id=hosted_models&method=complete`,
    );
  });

  it('sends base plugin_id for startRelayStream while isolating local stream ownership by org instance ID', async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response('data: {"ok":true}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const client = new CreditBillingClient('https://cloud.example.com', async () => 'access-token');
    try {
      const { stream_id } = await client.startRelayStream({
        call_id: callId,
        plugin_id: orgPluginId,
        capability_id: 'hosted_models',
        method: 'complete',
        payload: { messages: [] },
      });
      expect(JSON.parse(fetchMock.mock.calls[0]![1]!.body as string)).toMatchObject({ plugin_id: basePluginId });
      await expect(client.nextRelayStream(basePluginId, stream_id)).rejects.toThrow();
      await expect(client.nextRelayStream(otherOrgPluginId, stream_id)).rejects.toThrow();
      await expect(client.closeRelayStream(otherOrgPluginId, stream_id)).resolves.toEqual({ closed: false });
      const first = await client.nextRelayStream(orgPluginId, stream_id);
      expect(first).toEqual({ done: false, chunk: expect.any(String) });
      await expect(client.closeRelayStream(orgPluginId, stream_id)).resolves.toEqual({ closed: true });
    } finally {
      await client.closeAllRelayStreams();
    }
  });
});

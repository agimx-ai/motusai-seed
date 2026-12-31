import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PersonalCreditGrantPage, UsageRecordPage, UsageRecordsQueryInput, UsageSummary } from '../../shared/contracts';
import { isCreditAmount } from '../../shared/credit-amount';
import { basePackageIdOf } from '../../shared/plugin-instance';

const invocationSchema = z.discriminatedUnion('billable', [
  z.object({ billable: z.literal(false) }),
  z.object({
    billable: z.literal(true),
    call_id: z.string().uuid(),
    amount: z.number().nonnegative().refine(isCreditAmount),
    charged_amount: z.number().nonnegative().refine(isCreditAmount).nullable().optional(),
    price_revision: z.number().int().positive(),
    state: z.enum(['prepared', 'executing', 'uncertain', 'settled', 'released']),
  }),
]);

export type BillingPreparation = z.infer<typeof invocationSchema>;
const personalWalletSchema = z.object({
  available: z.number().refine(isCreditAmount),
  total: z.number().nonnegative().refine(isCreditAmount).optional(),
});
export type PersonalCreditWallet = z.infer<typeof personalWalletSchema>;
const personalCreditGrantPageSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().min(1),
      amount: z.number().int().positive(),
      reason: z.string().min(1).max(240),
      created_at: z.string().datetime(),
    }),
  ),
  next_cursor: z.string().nullable(),
});
const usageSummarySchema = z.object({
  retention_days: z.number().int().positive(),
  days: z.array(
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      credits_charged: z.number().nonnegative().refine(isCreditAmount),
      paid_call_count: z.number().int().nonnegative(),
    }),
  ),
  by_product: z.array(
    z.object({
      billing_product_id: z.string().min(1),
      call_count: z.number().int().nonnegative(),
      credits_charged: z.number().nonnegative().refine(isCreditAmount),
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
    }),
  ),
  by_model: z.array(
    z.object({
      model_id: z.string().min(1),
      billing_product_id: z.string().min(1),
      call_count: z.number().int().nonnegative(),
      credits_charged: z.number().nonnegative().refine(isCreditAmount),
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
      cached_tokens: z.number().int().nonnegative(),
    }),
  ),
  totals: z.object({
    credits_charged: z.number().nonnegative().refine(isCreditAmount),
    paid_call_count: z.number().int().nonnegative(),
    prompt_tokens: z.number().int().nonnegative(),
    completion_tokens: z.number().int().nonnegative(),
    cached_tokens: z.number().int().nonnegative(),
    reasoning_tokens: z.number().int().nonnegative(),
  }),
});
const usageRecordPageSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().min(1),
      created_at: z.string().datetime(),
      billing_product_id: z.string().nullable(),
      plugin_id: z.string(),
      capability_id: z.string(),
      method: z.string(),
      model_id: z.string().nullable(),
      charged_amount: z.number().nonnegative().refine(isCreditAmount),
      prompt_tokens: z.number().int().nonnegative().nullable(),
      completion_tokens: z.number().int().nonnegative().nullable(),
      reasoning_tokens: z.number().int().nonnegative().nullable(),
      cached_tokens: z.number().int().nonnegative().nullable(),
      duration_ms: z.number().int().nonnegative().nullable(),
    }),
  ),
  next_cursor: z.string().nullable(),
});
export type BillingRequest = {
  source_plugin_ids?: string[];
  invocation_id: string;
  plugin_id: string;
  plugin_version: string;
  capability_id: string;
  method: string;
  model_id?: string;
  arguments_sha256: string;
};

type AccessTokenProvider = (rejectedToken?: string) => Promise<string>;

const retrievalModelSummarySchema = z.object({
  model_id: z.string(),
  display_name: z.string(),
  model_type: z.enum(['embedding', 'rerank']),
  provider: z.string().optional(),
  supports_multimodal: z.boolean(),
  badge: z.string().nullable().optional(),
  is_default: z.boolean().optional(),
});
const retrievalCatalogSchema = z.object({
  embedding: z.object({
    enabled: z.boolean(),
    configured: z.boolean().optional(),
    default_model_id: z.string(),
    model_id: z.string().optional(),
    supports_multimodal: z.boolean(),
    models: z.array(retrievalModelSummarySchema),
  }),
  rerank: z.object({
    enabled: z.boolean(),
    configured: z.boolean().optional(),
    default_model_id: z.string(),
    model_id: z.string().optional(),
    supports_multimodal: z.boolean(),
    models: z.array(retrievalModelSummarySchema),
  }),
});
export type CloudRetrievalCatalog = z.infer<typeof retrievalCatalogSchema>;
const relaySchema = z.object({ payload: z.unknown() });
// Match Cloud's /credits/relay and /credits/relay/stream HTTP envelope limit.
const RELAY_REQUEST_MAX_BYTES = 64 * 1024 * 1024;
function serializeRelayRequest(input: Record<string, unknown>) {
  const body = JSON.stringify(input);
  if (Buffer.byteLength(body) > RELAY_REQUEST_MAX_BYTES) {
    throw Object.assign(new Error('云转发请求超过大小限制，请减少内容后重试。'), {
      code: 'credit_relay_request_too_large',
    });
  }
  return body;
}

function extractRawMetadataMessage(metadata: Record<string, unknown>): string | undefined {
  const raw = typeof metadata.raw === 'string' ? metadata.raw.trim() : '';
  if (!raw) return undefined;
  let detail = raw;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const parsedNested =
      parsed.error && typeof parsed.error === 'object' ? (parsed.error as Record<string, unknown>) : null;
    if (parsedNested && typeof parsedNested.message === 'string' && parsedNested.message.trim()) {
      detail = parsedNested.message.trim();
    } else if (typeof parsed.message === 'string' && parsed.message.trim()) {
      detail = parsed.message.trim();
    }
  } catch {
    // Keep non-JSON raw text bounded.
  }
  if (detail.length > 300) detail = `${detail.slice(0, 300)}…`;
  const providerName = typeof metadata.provider_name === 'string' ? metadata.provider_name.trim() : '';
  return providerName ? `${providerName}: ${detail}` : detail;
}

function extractErrorMessage(body: Record<string, unknown> | null): string | undefined {
  if (!body) return undefined;
  if (typeof body.message === 'string' && body.message.trim()) return body.message.trim();
  const nested = body.error && typeof body.error === 'object' ? (body.error as Record<string, unknown>) : null;
  if (nested) {
    const metadata =
      nested.metadata && typeof nested.metadata === 'object'
        ? (nested.metadata as Record<string, unknown>)
        : null;
    const rawDetail = metadata ? extractRawMetadataMessage(metadata) : undefined;
    const nestedMsg = typeof nested.message === 'string' ? nested.message.trim() : '';
    if (rawDetail && (!nestedMsg || nestedMsg === 'Provider returned error' || !rawDetail.includes(nestedMsg))) {
      return rawDetail;
    }
    if (nestedMsg) return nestedMsg;
  }
  if (typeof body.error === 'string' && body.error.trim()) return body.error.trim();
  return undefined;
}

function creditRequestError(response: Response, body: Record<string, unknown> | null) {
  const tooLarge = response.status === 413;
  const extractedMessage = extractErrorMessage(body);
  return Object.assign(
    new Error(
      extractedMessage ??
        (tooLarge
          ? '云转发请求超过大小限制，请减少内容后重试。'
          : `积分服务请求失败（${response.status}）。`),
    ),
    {
      status: response.status,
      code: tooLarge
        ? 'credit_relay_request_too_large'
        : typeof body?.code === 'string'
          ? body.code
          : 'credit_service_error',
    },
  );
}

const RELAY_STREAM_TERMINAL_TTL_MS = 60_000;
type RelayStreamEnd = { done: true; billing?: { state: 'settled'; call_id: string; charged_amount: number } };
const relayModelsSchema = z.array(
  z.object({
    model_id: z.string(),
    display_name: z.string(),
    badge: z.string().nullable(),
    icon_data_url: z.string().nullable(),
    icon_dark_data_url: z.string().nullable().optional(),
    source: z.enum(['platform', 'organization']).optional(),
    organization_id: z.string().nullable().optional(),
    organization_name: z.string().nullable().optional(),
    billing_type: z.enum(['credits', 'org_byok']).optional(),
    display_original_multiplier_basis_points: z.number().int().nonnegative().nullable().optional(),
    display_discounted_multiplier_basis_points: z.number().int().nonnegative().nullable().optional(),
    max_output_tokens: z.number().int().positive(),
    context_window: z.number().int().positive(),
    architecture: z
      .object({
        input_modalities: z.array(z.string()),
        output_modalities: z.array(z.string()),
      })
      .nullable(),
    supported_parameters: z.array(z.string()),
    reasoning: z
      .object({
        supported_efforts: z.array(z.string()).nullable().optional(),
        mandatory: z.boolean(),
        default_enabled: z.boolean().nullable(),
        default_effort: z.string().nullable(),
      })
      .nullable(),
  }),
);

export class CreditBillingClient {
  private readonly relayStreams = new Map<
    string,
    {
      packageId: string;
      callId: string;
      reader: ReadableStreamDefaultReader<Uint8Array>;
      controller: AbortController;
      timer: ReturnType<typeof setTimeout>;
      completion?: Promise<RelayStreamEnd>;
    }
  >();
  private readonly terminalRelayStreams = new Map<
    string,
    {
      packageId: string;
      timer: ReturnType<typeof setTimeout>;
      result: RelayStreamEnd;
    }
  >();

  constructor(
    private readonly cloudUrl: string,
    private readonly accessToken: AccessTokenProvider,
  ) {}

  private shouldRefreshAccessToken(response: Response, body: Record<string, unknown> | null) {
    return response.status === 401 && body?.code === 'invalid_token';
  }

  private rememberTerminalRelayStream(packageId: string, streamId: string, result: RelayStreamEnd = { done: true }) {
    const previous = this.terminalRelayStreams.get(streamId);
    if (previous) clearTimeout(previous.timer);
    const timer = setTimeout(() => {
      this.terminalRelayStreams.delete(streamId);
    }, RELAY_STREAM_TERMINAL_TTL_MS);
    timer.unref();
    this.terminalRelayStreams.set(streamId, { packageId, timer, result });
  }

  private terminalRelayStreamResult(packageId: string, streamId: string) {
    const terminal = this.terminalRelayStreams.get(streamId);
    if (!terminal) return undefined;
    if (terminal.packageId !== packageId) throw new Error('云转发流不存在或不属于该插件。');
    return terminal.result;
  }

  private completeRelayStream(packageId: string, streamId: string, result: RelayStreamEnd) {
    const stream = this.relayStreams.get(streamId);
    if (stream?.packageId === packageId) {
      this.relayStreams.delete(streamId);
      clearTimeout(stream.timer);
    }
    this.rememberTerminalRelayStream(packageId, streamId, result);
  }

  private async expireRelayStream(packageId: string, streamId: string) {
    const stream = this.relayStreams.get(streamId);
    if (!stream || stream.packageId !== packageId) return;
    this.relayStreams.delete(streamId);
    clearTimeout(stream.timer);
    stream.controller.abort();
    await stream.reader.cancel().catch(() => undefined);
  }

  private async request<T>(
    path: string,
    schema: z.ZodType<T>,
    options: RequestInit = {},
    timeoutMs = 15_000,
  ): Promise<T> {
    let token = await this.accessToken();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await fetch(`${this.cloudUrl.replace(/\/+$/, '')}/api/v1/credits${path}`, {
        ...options,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
      if (attempt === 0 && this.shouldRefreshAccessToken(response, body)) {
        token = await this.accessToken(token);
        continue;
      }
      if (!response.ok) {
        throw creditRequestError(response, body);
      }
      return schema.parse(body);
    }
    throw new Error('积分服务请求失败。');
  }

  prepare(input: BillingRequest) {
    const normalized: BillingRequest = {
      ...input,
      plugin_id: basePackageIdOf(input.plugin_id),
      ...(input.source_plugin_ids
        ? { source_plugin_ids: [...new Set(input.source_plugin_ids.map(basePackageIdOf))] }
        : {}),
    };
    return this.request('/invocations', invocationSchema, { method: 'POST', body: JSON.stringify(normalized) });
  }

  status(callId: string) {
    return this.request(`/invocations/${encodeURIComponent(callId)}`, invocationSchema);
  }

  cancel(callId: string) {
    return this.request(`/invocations/${encodeURIComponent(callId)}`, invocationSchema, { method: 'DELETE' });
  }

  localRelay(input: {
    call_id: string;
    plugin_id: string;
    capability_id: string;
    method: string;
    task_id: string;
    outcome: 'started' | 'succeeded' | 'failed' | 'cancelled';
  }) {
    return this.request('/local-relay', invocationSchema, {
      method: 'POST',
      body: JSON.stringify({ ...input, plugin_id: basePackageIdOf(input.plugin_id) }),
    });
  }

  async relayControl(input: {
    plugin_id: string;
    plugin_version: string;
    capability_id: string;
    method: string;
    payload: Record<string, unknown>;
  }) {
    try {
      return await this.request(
        '/relay/control',
        relaySchema,
        { method: 'POST', body: serializeRelayRequest({ ...input, plugin_id: basePackageIdOf(input.plugin_id) }) },
        135_000,
      );
    } catch (error) {
      if ((error as { status?: number; code?: string })?.status === 404 &&
          (error as { code?: string }).code === 'credit_service_error') {
        throw Object.assign(new Error('Cloud does not support relay control requests.'), {
          code: 'credit_relay_control_unsupported',
        });
      }
      throw error;
    }
  }

  async relay(input: {
    call_id: string;
    plugin_id: string;
    capability_id: string;
    method: string;
    payload: Record<string, unknown>;
  }) {
    const result = await this.request(
      '/relay',
      relaySchema,
      { method: 'POST', body: serializeRelayRequest({ ...input, plugin_id: basePackageIdOf(input.plugin_id) }) },
      135_000,
    );
    const settlement = await this.status(input.call_id).catch(() => undefined);
    return {
      ...result,
      ...(settlement?.billable &&
      settlement.state === 'settled' &&
      isCreditAmount(settlement.charged_amount) &&
      settlement.charged_amount >= 0
        ? { billing: { state: 'settled' as const, call_id: input.call_id, charged_amount: settlement.charged_amount } }
        : {}),
    };
  }

  async startRelayStream(input: {
    call_id: string;
    plugin_id: string;
    capability_id: string;
    method: string;
    payload: Record<string, unknown>;
  }) {
    const body = serializeRelayRequest({ ...input, plugin_id: basePackageIdOf(input.plugin_id) });
    const controller = new AbortController();
    let token = await this.accessToken();
    const headerTimer = setTimeout(() => controller.abort(), 120_000);
    let response: Response | undefined;
    let responseBody: Record<string, unknown> | null | undefined;
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        responseBody = undefined;
        response = await fetch(`${this.cloudUrl.replace(/\/+$/, '')}/api/v1/credits/relay/stream`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
            'Content-Type': 'application/json',
          },
          body,
          signal: controller.signal,
        });
        if (attempt === 0 && response.status === 401) {
          responseBody = (await response.json().catch(() => null)) as Record<string, unknown> | null;
          if (this.shouldRefreshAccessToken(response, responseBody)) {
            token = await this.accessToken(token);
            continue;
          }
        }
        break;
      }
    } finally {
      clearTimeout(headerTimer);
    }
    if (!response) throw new Error('积分服务请求失败。');
    if (!response.ok) {
      const body = responseBody ?? ((await response.json().catch(() => null)) as Record<string, unknown> | null);
      throw creditRequestError(response, body);
    }
    if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error('云转发没有返回事件流。');
    }
    const streamId = randomUUID();
    const timer = setTimeout(() => {
      void this.expireRelayStream(input.plugin_id, streamId);
    }, 10 * 60_000);
    timer.unref();
    this.relayStreams.set(streamId, {
      packageId: input.plugin_id,
      callId: input.call_id,
      reader: response.body.getReader(),
      controller,
      timer,
    });
    return { stream_id: streamId };
  }

  async nextRelayStream(packageId: string, streamId: string): Promise<RelayStreamEnd | { done: false; chunk: string }> {
    const stream = this.relayStreams.get(streamId);
    if (!stream) {
      const terminal = this.terminalRelayStreamResult(packageId, streamId);
      if (terminal) return terminal;
      throw new Error('云转发流不存在或不属于该插件。');
    }
    if (stream.packageId !== packageId) throw new Error('云转发流不存在或不属于该插件。');
    try {
      const part = await stream.reader.read();
      if (part.done) {
        if (!this.relayStreams.has(streamId)) return { done: true };
        stream.completion ??= (async (): Promise<RelayStreamEnd> => {
          // Cloud settles before ending the response body. Never infer a charge from tokens.
          const settlement = await this.status(stream.callId).catch(() => undefined);
          const result: RelayStreamEnd = { done: true };
          if (
            settlement?.billable &&
            settlement.state === 'settled' &&
            isCreditAmount(settlement.charged_amount) &&
            settlement.charged_amount >= 0
          ) {
            result.billing = { state: 'settled', call_id: stream.callId, charged_amount: settlement.charged_amount };
          }
          if (this.relayStreams.has(streamId)) this.completeRelayStream(packageId, streamId, result);
          return result;
        })();
        return stream.completion;
      }
      return { done: false, chunk: Buffer.from(part.value).toString('base64') };
    } catch (error) {
      await this.closeRelayStream(packageId, streamId);
      throw error;
    }
  }

  async closeRelayStream(packageId: string, streamId: string) {
    const stream = this.relayStreams.get(streamId);
    if (!stream) return { closed: false };
    if (stream.packageId !== packageId) return { closed: false };
    this.relayStreams.delete(streamId);
    clearTimeout(stream.timer);
    this.rememberTerminalRelayStream(packageId, streamId);
    stream.controller.abort();
    await stream.reader.cancel().catch(() => undefined);
    return { closed: true };
  }

  async closePluginRelayStreams(packageId: string) {
    await Promise.all(
      [...this.relayStreams]
        .filter(([, stream]) => stream.packageId === packageId)
        .map(([id]) => this.closeRelayStream(packageId, id)),
    );
  }

  async closeAllRelayStreams() {
    await Promise.all([...this.relayStreams].map(([id, stream]) => this.closeRelayStream(stream.packageId, id)));
    for (const terminal of this.terminalRelayStreams.values()) clearTimeout(terminal.timer);
    this.terminalRelayStreams.clear();
  }

  models(input: { plugin_id: string; capability_id: string; method: string }) {
    const params = new URLSearchParams({ ...input, plugin_id: basePackageIdOf(input.plugin_id) });
    return this.request(`/relay/models?${params.toString()}`, relayModelsSchema, {}, 30_000);
  }

  retrievalModels(): Promise<CloudRetrievalCatalog> {
    return this.request('/retrieval/models', retrievalCatalogSchema, {}, 30_000);
  }

  personalWallet(): Promise<PersonalCreditWallet> {
    return this.request('/wallet', personalWalletSchema);
  }

  async personalGrants(cursor?: string): Promise<PersonalCreditGrantPage> {
    const query = new URLSearchParams({ page_size: '20' });
    if (cursor) query.set('cursor', cursor);
    const page = await this.request(`/grants?${query.toString()}`, personalCreditGrantPageSchema);
    return {
      items: page.items.map((item) => ({
        id: item.id,
        amount: item.amount,
        reason: item.reason,
        createdAt: item.created_at,
      })),
      ...(page.next_cursor ? { nextCursor: page.next_cursor } : {}),
    };
  }

  async usageSummary(options: { days?: number; tzOffsetMinutes?: number } = {}): Promise<Omit<UsageSummary, 'plugins'>> {
    const query = new URLSearchParams({
      days: String(Math.min(Math.max(Math.trunc(options.days ?? 365), 1), 365)),
      tz_offset_minutes: String(Math.min(Math.max(Math.trunc(options.tzOffsetMinutes ?? 0), -840), 840)),
    });
    const summary = await this.request(`/usage/summary?${query.toString()}`, usageSummarySchema);
    return {
      retentionDays: summary.retention_days,
      days: summary.days.map((day) => ({
        date: day.date,
        creditsCharged: day.credits_charged,
        paidCallCount: day.paid_call_count,
      })),
      source: 'cloud',
      byProduct: summary.by_product.map((item) => ({
        billingProductId: item.billing_product_id,
        callCount: item.call_count,
        creditsCharged: item.credits_charged,
        promptTokens: item.prompt_tokens,
        completionTokens: item.completion_tokens,
      })),
      byModel: summary.by_model.map((item) => ({
        modelId: item.model_id,
        billingProductId: item.billing_product_id,
        callCount: item.call_count,
        creditsCharged: item.credits_charged,
        promptTokens: item.prompt_tokens,
        completionTokens: item.completion_tokens,
        cachedTokens: item.cached_tokens,
      })),
      totals: {
        creditsCharged: summary.totals.credits_charged,
        paidCallCount: summary.totals.paid_call_count,
        promptTokens: summary.totals.prompt_tokens,
        completionTokens: summary.totals.completion_tokens,
        cachedTokens: summary.totals.cached_tokens,
        reasoningTokens: summary.totals.reasoning_tokens,
      },
    };
  }

  async usageRecords(input: UsageRecordsQueryInput = {}): Promise<UsageRecordPage> {
    const query = new URLSearchParams({
      page_size: String(Math.min(Math.max(Math.trunc(input.pageSize ?? 25), 1), 100)),
    });
    if (input.cursor) query.set('cursor', input.cursor);
    if (input.product) query.set('product', input.product);
    if (input.modelId) query.set('model_id', input.modelId);
    const page = await this.request(`/usage/records?${query.toString()}`, usageRecordPageSchema);
    return {
      items: page.items.map((item) => ({
        id: item.id,
        createdAt: item.created_at,
        billingProductId: item.billing_product_id,
        pluginId: item.plugin_id,
        capabilityId: item.capability_id,
        method: item.method,
        modelId: item.model_id,
        chargedAmount: item.charged_amount,
        promptTokens: item.prompt_tokens,
        completionTokens: item.completion_tokens,
        reasoningTokens: item.reasoning_tokens,
        cachedTokens: item.cached_tokens,
        durationMs: item.duration_ms,
      })),
      nextCursor: page.next_cursor,
    };
  }
}

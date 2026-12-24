import type {
  WorkbenchCopilotLlmCaller,
  WorkbenchCopilotLlmMessage,
  WorkbenchCopilotLlmToolCall,
  WorkbenchCopilotLlmTurnResponse,
  WorkbenchCopilotModelConfig,
  WorkbenchCopilotToolSpec,
} from './contracts.js';

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

function resolveOpenAiEndpoint(baseUrl: string): string {
  const clean = normalizeBaseUrl(baseUrl);
  if (/\/chat\/completions$/i.test(clean)) return clean;
  if (/\/v\d+$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

function resolveAnthropicEndpoint(baseUrl: string): string {
  const clean = normalizeBaseUrl(baseUrl);
  if (/\/messages$/i.test(clean)) return clean;
  if (/\/v\d+$/i.test(clean)) return `${clean}/messages`;
  return `${clean}/v1/messages`;
}

function normalizeImageMime(raw?: string): string {
  const clean = (raw ?? '').trim().toLowerCase();
  if (clean === 'image/jpg') return 'image/jpeg';
  if (clean.startsWith('image/')) return clean;
  return 'image/png';
}

function normalizeAnthropicImageMediaType(
  raw?: string,
): 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp' {
  const clean = normalizeImageMime(raw);
  if (clean === 'image/jpeg' || clean === 'image/png' || clean === 'image/gif' || clean === 'image/webp') {
    return clean;
  }
  return 'image/png';
}

function safeParseJsonObject(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== 'string') return {};
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function mutateOpenAiPayloadOn400(
  payload: Record<string, unknown>,
  errorText: string,
  state: { appliedReasoningNone: boolean },
): boolean {
  let mutated = false;
  const requiresMaxCompletionTokens =
    /max_completion_tokens|unsupported\s+parameter[^.\n]*max_tokens|['"`]?max_tokens['"`]?\s+is\s+not\s+supported/i.test(
      errorText,
    );
  if (requiresMaxCompletionTokens && payload.max_tokens !== undefined) {
    payload.max_completion_tokens = payload.max_tokens;
    delete payload.max_tokens;
    mutated = true;
  }

  const requiresReasoningEffortNone =
    /set\s+['"`]?reasoning_effort['"`]?\s+to\s+['"`]?none['"`]?|function\s+tools?\s+conflict.*reasoning_effort|reasoning_effort.*conflict.*tools?/i.test(
      errorText,
    );
  const mentionsReasoning = /reasoning|thinking/i.test(errorText);
  if (
    requiresReasoningEffortNone &&
    !state.appliedReasoningNone &&
    payload.reasoning_effort !== 'none'
  ) {
    delete payload.reasoning;
    payload.reasoning_effort = 'none';
    state.appliedReasoningNone = true;
    mutated = true;
  } else if (
    mentionsReasoning &&
    !state.appliedReasoningNone &&
    (payload.reasoning !== undefined || payload.reasoning_effort !== undefined)
  ) {
    delete payload.reasoning;
    delete payload.reasoning_effort;
    mutated = true;
  }

  const unsupportedTemperature =
    /unsupported\s+(?:parameter|value)[^.\n]*temperature|['"`]?temperature['"`]?\s+is\s+not\s+supported|temperature[^.\n]*only.*default/i.test(
      errorText,
    );
  if (unsupportedTemperature && payload.temperature !== undefined) {
    delete payload.temperature;
    mutated = true;
  }

  return mutated;
}

async function callOpenAiCompatible(
  config: WorkbenchCopilotModelConfig,
  messages: WorkbenchCopilotLlmMessage[],
  tools: WorkbenchCopilotToolSpec[],
  signal?: AbortSignal,
): Promise<WorkbenchCopilotLlmTurnResponse> {
  const endpoint = resolveOpenAiEndpoint(config.baseUrl);
  const openAiMessages = messages.map((msg) => {
    if (msg.role === 'assistant' && msg.toolCalls?.length) {
      return {
        role: 'assistant',
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments ?? {}),
          },
        })),
      };
    }
    if (msg.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: msg.toolCallId ?? '',
        content: msg.content,
      };
    }
    if (msg.role === 'user' && msg.images?.length) {
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content) {
        parts.push({ type: 'text', text: msg.content });
      }
      for (const img of msg.images) {
        const mime = normalizeImageMime(img.mimeType);
        parts.push({
          type: 'image_url',
          image_url: { url: `data:${mime};base64,${img.dataBase64}` },
        });
      }
      return {
        role: 'user',
        content: parts,
      };
    }
    return {
      role: msg.role,
      content: msg.content,
    };
  });

  const body: Record<string, unknown> = {
    model: config.modelId,
    messages: openAiMessages,
    stream: false,
    ...(typeof config.maxTokens === 'number' ? { max_tokens: config.maxTokens } : { max_tokens: 2048 }),
    ...(typeof config.temperature === 'number' ? { temperature: config.temperature } : {}),
  };

  if (tools.length > 0) {
    body.tools = tools.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
    body.tool_choice = 'auto';
  }

  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (config.apiKey.trim()) {
    headers.authorization = `Bearer ${config.apiKey.trim()}`;
  }

  const timeoutMs = config.timeoutMs ?? 60_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Model request timed out after ${timeoutMs}ms`)), timeoutMs);
  const onParentAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new Error('Model request aborted');
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const retryState = { appliedReasoningNone: false };
    let response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    let text = await response.text();
    for (let attempt = 0; attempt < 4 && !response.ok && response.status === 400; attempt += 1) {
      if (!mutateOpenAiPayloadOn400(body, text, retryState)) {
        break;
      }
      response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      text = await response.text();
    }
    if (!response.ok) {
      throw new Error(`OpenAI-compatible upstream failed (${response.status}): ${text.slice(0, 400)}`);
    }
    const payload = JSON.parse(text) as {
      choices?: Array<{
        finish_reason?: string;
        message?: {
          content?: string | Array<{ type?: string; text?: string }> | null;
          tool_calls?: Array<{
            id?: string;
            function?: { name?: string; arguments?: string };
          }>;
        };
      }>;
    };
    const choice = payload.choices?.[0];
    const message = choice?.message;
    let content = '';
    if (typeof message?.content === 'string') {
      content = message.content;
    } else if (Array.isArray(message?.content)) {
      content = message.content
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('');
    }
    const toolCalls: WorkbenchCopilotLlmToolCall[] = (message?.tool_calls ?? [])
      .filter((tc) => Boolean(tc.function?.name))
      .map((tc, index) => ({
        id: tc.id?.trim() || `call_${Date.now()}_${index}`,
        name: tc.function!.name!,
        arguments: safeParseJsonObject(tc.function?.arguments),
      }));

    return {
      content: content.trim(),
      toolCalls,
      finishReason: choice?.finish_reason,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

async function callAnthropicMessages(
  config: WorkbenchCopilotModelConfig,
  messages: WorkbenchCopilotLlmMessage[],
  tools: WorkbenchCopilotToolSpec[],
  signal?: AbortSignal,
): Promise<WorkbenchCopilotLlmTurnResponse> {
  const endpoint = resolveAnthropicEndpoint(config.baseUrl);
  const systemParts: string[] = [];
  const anthropicMessages: Array<{ role: 'user' | 'assistant'; content: unknown }> = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      if (msg.content.trim()) systemParts.push(msg.content);
      continue;
    }
    if (msg.role === 'assistant') {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content.trim()) {
        blocks.push({ type: 'text', text: msg.content });
      }
      for (const tc of msg.toolCalls ?? []) {
        blocks.push({
          type: 'tool_use',
          id: tc.id,
          name: tc.name,
          input: tc.arguments ?? {},
        });
      }
      anthropicMessages.push({
        role: 'assistant',
        content: blocks.length ? blocks : [{ type: 'text', text: '' }],
      });
      continue;
    }
    if (msg.role === 'tool') {
      const toolResultBlock = {
        type: 'tool_result',
        tool_use_id: msg.toolCallId ?? '',
        content: msg.content,
      };
      const prev = anthropicMessages[anthropicMessages.length - 1];
      if (prev && prev.role === 'user' && Array.isArray(prev.content)) {
        (prev.content as unknown[]).push(toolResultBlock);
      } else {
        anthropicMessages.push({ role: 'user', content: [toolResultBlock] });
      }
      continue;
    }
    if (msg.images?.length) {
      const blocks: Array<Record<string, unknown>> = msg.images.map((img) => ({
        type: 'image',
        source: {
          type: 'base64',
          media_type: normalizeAnthropicImageMediaType(img.mimeType),
          data: img.dataBase64,
        },
      }));
      if (msg.content) {
        blocks.push({ type: 'text', text: msg.content });
      }
      anthropicMessages.push({ role: 'user', content: blocks });
      continue;
    }
    anthropicMessages.push({ role: 'user', content: msg.content });
  }

  const body: Record<string, unknown> = {
    model: config.modelId,
    max_tokens: config.maxTokens ?? 2048,
    messages: anthropicMessages,
    ...(systemParts.length ? { system: systemParts.join('\n\n') } : {}),
    ...(typeof config.temperature === 'number' ? { temperature: config.temperature } : {}),
  };

  if (tools.length > 0) {
    body.tools = tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.parameters,
    }));
  }

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
  };
  if (config.apiKey.trim()) {
    headers['x-api-key'] = config.apiKey.trim();
  }

  const timeoutMs = config.timeoutMs ?? 60_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`Anthropic request timed out after ${timeoutMs}ms`)), timeoutMs);
  const onParentAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new Error('Anthropic request aborted');
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Anthropic upstream failed (${response.status}): ${text.slice(0, 400)}`);
    }
    const payload = JSON.parse(text) as {
      stop_reason?: string;
      content?: Array<{
        type?: string;
        text?: string;
        id?: string;
        name?: string;
        input?: Record<string, unknown>;
      }>;
    };
    const textParts: string[] = [];
    const toolCalls: WorkbenchCopilotLlmToolCall[] = [];
    for (const block of payload.content ?? []) {
      if (block.type === 'text' && typeof block.text === 'string') {
        textParts.push(block.text);
      } else if (block.type === 'tool_use' && block.name) {
        toolCalls.push({
          id: block.id?.trim() || `toolu_${Date.now()}_${toolCalls.length}`,
          name: block.name,
          arguments: safeParseJsonObject(block.input),
        });
      }
    }
    return {
      content: textParts.join('').trim(),
      toolCalls,
      finishReason: payload.stop_reason,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

export function createWorkbenchCopilotLlmCaller(
  config: WorkbenchCopilotModelConfig,
): WorkbenchCopilotLlmCaller {
  return async ({ messages, tools, signal }) => {
    if (config.protocol === 'anthropic') {
      return callAnthropicMessages(config, messages, tools, signal);
    }
    return callOpenAiCompatible(config, messages, tools, signal);
  };
}

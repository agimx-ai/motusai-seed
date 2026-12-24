import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorkbenchCopilotLlmCaller } from './llm.js';

describe('createWorkbenchCopilotLlmCaller OpenAI compatibility adaptation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('converts max_tokens to max_completion_tokens and sets reasoning_effort=none across consecutive 400 responses', async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      sentBodies.push(parsed);

      if (parsed.max_tokens !== undefined) {
        return new Response(
          JSON.stringify({
            error: {
              message:
                "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
              type: 'invalid_request_error',
              param: 'max_tokens',
              code: 'unsupported_parameter',
            },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      if (parsed.reasoning_effort !== 'none') {
        return new Response(
          JSON.stringify({
            error: {
              message:
                "On this model, function tools conflict with the default 'reasoning_effort' in Chat Completions. To disable reasoning in Chat, set 'reasoning_effort' to 'none'.",
              type: 'invalid_request_error',
            },
          }),
          { status: 400, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          id: 'chatcmpl-luna-copilot',
          choices: [
            {
              finish_reason: 'tool_calls',
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_1',
                    type: 'function',
                    function: {
                      name: 'query_collection',
                      arguments: '{"collection":"orders"}',
                    },
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const caller = createWorkbenchCopilotLlmCaller({
      protocol: 'openai',
      baseUrl: 'https://relay.example.com/v1',
      apiKey: 'sk-test',
      modelId: 'gpt-6-luna',
      maxTokens: 4096,
    });

    const result = await caller({
      messages: [{ role: 'user', content: '查一下订单概览' }],
      tools: [
        {
          name: 'query_collection',
          description: 'Query collection',
          parameters: { type: 'object', properties: { collection: { type: 'string' } } },
        },
      ],
    });

    expect(sentBodies).toHaveLength(3);
    expect(sentBodies[0]!.max_tokens).toBe(4096);
    expect(sentBodies[0]!.max_completion_tokens).toBeUndefined();
    expect(sentBodies[1]!.max_tokens).toBeUndefined();
    expect(sentBodies[1]!.max_completion_tokens).toBe(4096);
    expect(sentBodies[2]!.max_completion_tokens).toBe(4096);
    expect(sentBodies[2]!.reasoning_effort).toBe('none');
    expect(result.toolCalls).toEqual([
      {
        id: 'call_1',
        name: 'query_collection',
        arguments: { collection: 'orders' },
      },
    ]);
  });

  it('strips unsupported temperature on HTTP 400 and succeeds', async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        sentBodies.push(parsed);
        if (parsed.temperature !== undefined) {
          return new Response(
            JSON.stringify({
              error: {
                message: "Unsupported value: 'temperature' does not support 0.2 with this model. Only the default (1) value is supported.",
              },
            }),
            { status: 400, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'stop', message: { content: '完成查询' } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    const caller = createWorkbenchCopilotLlmCaller({
      protocol: 'openai',
      baseUrl: 'https://relay.example.com/v1',
      apiKey: 'sk-test',
      modelId: 'gpt-6-luna',
      temperature: 0.2,
    });

    const result = await caller({
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    });

    expect(sentBodies).toHaveLength(2);
    expect(sentBodies[0]!.temperature).toBe(0.2);
    expect(sentBodies[1]!.temperature).toBeUndefined();
    expect(result.content).toBe('完成查询');
  });
});

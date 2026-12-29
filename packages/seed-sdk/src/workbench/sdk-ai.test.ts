// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  listModels,
  resetWorkbenchSdkRuntimeStateForTest,
  resolveWorkbenchBridgeTimeoutMs,
  setWorkbenchBridgeTransport,
  useModels,
  useWorkbenchAI,
} from './sdk';
import { ModelPicker } from './ui';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('useModels, useWorkbenchAI, and ModelPicker', () => {
  afterEach(() => {
    resetWorkbenchSdkRuntimeStateForTest();
    setWorkbenchBridgeTransport(null);
  });

  it('lists and caches authorized models via ai.models and renders ModelPicker with requireVision filter', async () => {
    const transport = vi.fn(async (req: Record<string, unknown>) => {
      if (req.type === 'ai.models') {
        return {
          models: [
            {
              id: 'edge:factory:deepseek-v4',
              name: 'DeepSeek Flash',
              provider: 'seed',
              source: 'organization',
              organization_name: 'Agimx',
              is_default: true,
              input_modalities: ['text', 'image'],
              thinking_levels: ['off', 'low', 'medium', 'high'],
              default_thinking_level: 'medium',
            },
            {
              id: 'text-only-fast',
              name: 'Text Fast',
              provider: 'openai',
              is_default: false,
              input_modalities: ['text'],
              thinking_levels: ['off'],
            },
          ],
        };
      }
      throw new Error(`unexpected ${req.type}`);
    });
    setWorkbenchBridgeTransport(transport);

    let hookState!: ReturnType<typeof useModels>;
    function Probe() {
      hookState = useModels();
      return React.createElement(ModelPicker, {
        requireVision: true,
        value: 'edge:factory:deepseek-v4',
        thinkingValue: 'medium',
      });
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });
      expect(hookState.models).toHaveLength(2);
      expect(hookState.defaultModel?.id).toBe('edge:factory:deepseek-v4');
      expect(host.textContent).toContain('DeepSeek Flash');
      expect(transport).toHaveBeenCalledTimes(1);

      // Cached subsequent listModels call does not re-hit bridge
      const cached = await listModels();
      expect(cached).toHaveLength(2);
      expect(transport).toHaveBeenCalledTimes(1);

      // forceRefresh re-queries bridge with force: true
      await listModels({ forceRefresh: true });
      expect(transport).toHaveBeenLastCalledWith({ type: 'ai.models', force: true });
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('serializes Blob, File, Data URL, and structured image objects into canonical wire blocks for generateObject and generateText', async () => {
    const transport = vi.fn(async (req: Record<string, unknown>) => {
      if (req.type === 'ai.generateText') {
        return {
          text: '这是质检单图片，核验码 MT-8319',
          reasoning: '查看左上角与正文',
          usage: { prompt_tokens: 120, completion_tokens: 24, total_tokens: 144 },
          model_id: 'edge:factory:deepseek-v4',
          finish_reason: 'stop',
        };
      }
      return {
        object: { verdict: 'ok', count: Array.isArray(req.images) ? req.images.length : 0 },
        raw_text: '{"verdict":"ok"}',
      };
    });
    setWorkbenchBridgeTransport(transport);

    let api!: ReturnType<typeof useWorkbenchAI>;
    function Probe() {
      api = useWorkbenchAI();
      return null;
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });

      const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
      const jpgFile = new File([new Uint8Array([255, 216, 255])], 'sample.jpg', { type: '' });

      let objResult: { object: { verdict: string; count: number }; raw_text: string } | undefined;
      await act(async () => {
        objResult = await api.generateObject<{ verdict: string; count: number }>({
          prompt: '识别图片中的商品标签',
          model: 'edge:factory:deepseek-v4',
          thinking: 'high',
          maxTokens: 2048,
          jsonSchema: { type: 'object', properties: { verdict: { type: 'string' } } },
          images: [
            pngBlob,
            jpgFile,
            'data:image/webp;base64,UklGRg==',
            { mimeType: 'image/jpg', data: 'QUJDRA==' },
            { dataUrl: 'data:image/gif;base64,R0lGODlh' },
            { data: 'data:image/png;base64,iVBORw==' },
          ],
        });
      });

      expect(objResult?.object).toEqual({ verdict: 'ok', count: 6 });
      expect(transport).toHaveBeenCalledWith({
        type: 'ai.generateObject',
        prompt: '识别图片中的商品标签',
        model: 'edge:factory:deepseek-v4',
        thinking: 'high',
        maxTokens: 2048,
        jsonSchema: { type: 'object', properties: { verdict: { type: 'string' } } },
        images: [
          { mimeType: 'image/png', data: 'iVBORw==' },
          { mimeType: 'image/jpeg', data: '/9j/' },
          { mimeType: 'image/webp', data: 'UklGRg==' },
          { mimeType: 'image/jpeg', data: 'QUJDRA==' },
          { mimeType: 'image/gif', data: 'R0lGODlh' },
          { mimeType: 'image/png', data: 'iVBORw==' },
        ],
      });

      let textResult: Awaited<ReturnType<typeof api.generateText>> | undefined;
      await act(async () => {
        textResult = await api.generateText({
          prompt: '直接描述图片',
          model: 'edge:factory:deepseek-v4',
          thinking: 'off',
          images: [pngBlob],
        });
      });
      expect(textResult).toMatchObject({
        text: '这是质检单图片，核验码 MT-8319',
        reasoning: '查看左上角与正文',
        model_id: 'edge:factory:deepseek-v4',
      });
      expect(transport).toHaveBeenLastCalledWith({
        type: 'ai.generateText',
        prompt: '直接描述图片',
        model: 'edge:factory:deepseek-v4',
        thinking: 'off',
        images: [{ mimeType: 'image/png', data: 'iVBORw==' }],
      });
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('rejects unsupported image formats, empty blobs, and >10 images before crossing bridge', async () => {
    const transport = vi.fn();
    setWorkbenchBridgeTransport(transport);

    let api!: ReturnType<typeof useWorkbenchAI>;
    function Probe() {
      api = useWorkbenchAI();
      return null;
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });

      await act(async () => {
        await expect(
          api.generateObject({
            prompt: '识别 SVG',
            jsonSchema: { type: 'object' },
            images: [{ mimeType: 'image/svg+xml', data: 'PHN2Zz48L3N2Zz4=' }],
          }),
        ).rejects.toThrow('mimeType');

        await expect(
          api.generateText({
            prompt: '空图片',
            images: [new Blob([], { type: 'image/png' })],
          }),
        ).rejects.toThrow('为空');

        const elevenImages = Array.from({ length: 11 }, () => 'data:image/png;base64,iVBORw==');
        await expect(
          api.generateText({
            prompt: '超量图片',
            images: elevenImages,
          }),
        ).rejects.toThrow('最多支持单次传入 10 张图片');
      });

      expect(transport).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('uses an extended 180s bridge timeout for ai.generateText and ai.generateObject while keeping 60s for regular bridge calls', () => {
    expect(
      resolveWorkbenchBridgeTimeoutMs({
        type: 'ai.generateText',
        prompt: '看图问答',
      }),
    ).toBe(180_000);
    expect(
      resolveWorkbenchBridgeTimeoutMs({
        type: 'ai.generateObject',
        prompt: '识别图片',
        jsonSchema: { type: 'object' },
      }),
    ).toBe(180_000);
    expect(resolveWorkbenchBridgeTimeoutMs({ type: 'kv.get', key: 'draft' })).toBe(60_000);
  });
});

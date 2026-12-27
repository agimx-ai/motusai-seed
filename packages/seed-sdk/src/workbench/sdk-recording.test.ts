// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetWorkbenchSdkRuntimeStateForTest,
  setWorkbenchBridgeTransport,
  useAudioTranscription,
  useVoiceInput,
} from './sdk';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('Workbench voice input & audio transcription SDK', () => {
  afterEach(() => {
    resetWorkbenchSdkRuntimeStateForTest();
    setWorkbenchBridgeTransport(null);
  });

  it('supports useVoiceInput start -> stop and cancel lifecycle', async () => {
    const transport = vi.fn(async (req: { type: string; sessionId?: string }) => {
      if (req.type === 'voice.start') return { sessionId: 'vs-1' };
      if (req.type === 'voice.stop') return { text: '测试语音内容', durationMs: 1800 };
      if (req.type === 'voice.cancel') return { ok: true };
      throw new Error(`unexpected ${req.type}`);
    });
    setWorkbenchBridgeTransport(transport);

    let api!: ReturnType<typeof useVoiceInput>;
    function Probe() {
      api = useVoiceInput();
      return React.createElement('div', null, api.state);
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });
      expect(host.textContent).toBe('idle');

      await act(async () => {
        await api.start();
      });
      expect(transport).toHaveBeenCalledWith({ type: 'voice.start' });
      expect(host.textContent).toBe('recording');

      await act(async () => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              channel: 'seed-workbench:voice-transcript',
              sessionId: 'vs-1',
              text: '测试语音',
              confirmedText: '',
              interimText: '测试语音',
            },
          }),
        );
      });
      expect(api.transcript).toBe('测试语音');
      expect(api.interimText).toBe('测试语音');

      let stopped: { text: string; durationMs: number } | null = null;
      await act(async () => {
        stopped = await api.stop();
      });
      expect(transport).toHaveBeenCalledWith({ type: 'voice.stop', sessionId: 'vs-1' });
      expect(stopped).toEqual({ text: '测试语音内容', durationMs: 1800 });
      expect(api.lastResult).toEqual({ text: '测试语音内容', durationMs: 1800 });
      expect(api.transcript).toBe('测试语音内容');
      expect(api.interimText).toBe('');
      expect(host.textContent).toBe('idle');

      await act(async () => {
        await api.start();
        await api.cancel();
      });
      expect(transport).toHaveBeenCalledWith({ type: 'voice.cancel', sessionId: 'vs-1' });
      expect(host.textContent).toBe('idle');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it('auto-cancels active voice session on unmount', async () => {
    const transport = vi.fn(async (req: { type: string }) => {
      if (req.type === 'voice.start') return { sessionId: 'vs-unmount' };
      if (req.type === 'voice.cancel') return { ok: true };
      return null;
    });
    setWorkbenchBridgeTransport(transport);

    let api!: ReturnType<typeof useVoiceInput>;
    function Probe() {
      api = useVoiceInput();
      return null;
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Probe));
    });
    await act(async () => {
      await api.start();
    });
    await act(async () => {
      root.unmount();
    });
    host.remove();

    expect(transport).toHaveBeenCalledWith({ type: 'voice.cancel', sessionId: 'vs-unmount' });
  });

  it('forwards useAudioTranscription transcribeBase64 and transcribeFile to recording.transcribe_audio', async () => {
    const mockResult = {
      text: '你好',
      duration_ms: 1200,
      language: 'zh' as const,
      segments: [{ speaker: '说话人 1', speaker_index: 1, start_ms: 0, end_ms: 1200, text: '你好' }],
    };
    const transport = vi.fn().mockResolvedValue(mockResult);
    setWorkbenchBridgeTransport(transport);

    let api!: ReturnType<typeof useAudioTranscription>;
    function Probe() {
      api = useAudioTranscription();
      return null;
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });

      const res1 = await act(async () =>
        api.transcribeBase64({
          audioBase64: 'QUJD',
          filename: 'clip.wav',
          mimeType: 'audio/wav',
          language: 'zh',
          saveToMeeting: true,
          title: '测试音频',
        }),
      );
      expect(res1).toEqual(mockResult);
      expect(transport).toHaveBeenCalledWith({
        type: 'seed.invoke',
        capability: 'recording',
        method: 'transcribe_audio',
        args: {
          audio_base64: 'QUJD',
          filename: 'clip.wav',
          mime_type: 'audio/wav',
          language: 'zh',
          save_to_meeting: true,
          title: '测试音频',
        },
      });

      const file = new File(['ABC'], 'memo.wav', { type: 'audio/wav' });
      const res2 = await act(async () => api.transcribeFile(file, { language: 'auto' }));
      expect(res2).toEqual(mockResult);
      expect(transport).toHaveBeenLastCalledWith({
        type: 'seed.invoke',
        capability: 'recording',
        method: 'transcribe_audio',
        args: {
          audio_base64: btoa('ABC'),
          filename: 'memo.wav',
          mime_type: 'audio/wav',
          language: 'auto',
        },
      });
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});

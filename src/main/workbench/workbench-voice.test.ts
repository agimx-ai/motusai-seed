import { EventEmitter } from 'node:events';
import type { AudioStreamDelivery } from '@motus-ai/seed-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HOSTED_TRANSCRIPTION_CAPABILITY_ID,
  HOSTED_TRANSCRIPTION_METHOD,
  HOSTED_TRANSCRIPTION_PLUGIN_ID,
  encodePcm16Wav,
  transcribeWorkbenchVoicePcm,
  transcribeWorkbenchVoiceStream,
  type WorkbenchVoiceBillingClient,
  type WorkbenchVoiceStreamReader,
} from './workbench-voice';

type MockWebSocketInstance = EventEmitter & {
  readyState: number;
  bufferedAmount: number;
  url: URL | string;
  protocols?: unknown;
  options?: unknown;
  send(data: Buffer | string, opts?: { binary?: boolean }): void;
  terminate(): void;
};

type MockSocketSession = {
  receivedBinary: Buffer[];
  receivedCommands: string[];
  sockets: MockWebSocketInstance[];
  onConnect: (socket: MockWebSocketInstance) => void;
};

const wsMockState = vi.hoisted(() => ({
  activeHandler: null as ((socket: MockWebSocketInstance, url: URL | string, protocols: unknown) => void) | null,
}));

vi.mock('ws', async () => {
  const { EventEmitter: NodeEventEmitter } = await import('node:events');
  class MockWebSocket extends NodeEventEmitter {
    static OPEN = 1;
    static CLOSED = 3;
    readyState = 0;
    bufferedAmount = 0;

    constructor(
      public readonly url: URL | string,
      public readonly protocols?: unknown,
      public readonly options?: unknown,
    ) {
      super();
      queueMicrotask(() => {
        wsMockState.activeHandler?.(this as unknown as MockWebSocketInstance, url, protocols);
      });
    }

    send(data: Buffer | string, _opts?: { binary?: boolean }) {
      if (Buffer.isBuffer(data)) {
        this.emit('client_binary', data);
        return;
      }
      this.emit('client_text', String(data));
    }

    terminate() {
      this.readyState = MockWebSocket.CLOSED;
    }
  }
  return {
    default: MockWebSocket,
    WebSocket: MockWebSocket,
  };
});

function installMockTingwuHandler(
  onMessage: (ws: MockWebSocketInstance, data: Buffer | string, isBinary: boolean) => void,
): MockSocketSession {
  const receivedBinary: Buffer[] = [];
  const receivedCommands: string[] = [];
  const sockets: MockWebSocketInstance[] = [];
  const onConnect = (ws: MockWebSocketInstance) => {
    sockets.push(ws);
    ws.readyState = 1;
    ws.on('client_binary', (buf: Buffer) => {
      receivedBinary.push(buf);
      onMessage(ws, buf, true);
    });
    ws.on('client_text', (text: string) => {
      try {
        const msg = JSON.parse(text) as { header?: { name?: string } };
        if (msg.header?.name) receivedCommands.push(msg.header.name);
      } catch {
        // ignore invalid test command
      }
      onMessage(ws, text, false);
    });
    ws.emit('open');
  };
  wsMockState.activeHandler = onConnect;
  return { receivedBinary, receivedCommands, sockets, onConnect };
}

describe('workbench voice transcription', () => {
  afterEach(() => {
    wsMockState.activeHandler = null;
  });

  it('encodes canonical 16kHz mono PCM16 WAV headers', () => {
    const pcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
    const wav = encodePcm16Wav(pcm, 16_000, 1);
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + pcm.length);
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(16_000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt32LE(40)).toBe(pcm.length);
    expect(wav.subarray(44).equals(pcm)).toBe(true);
  });

  it('transcribes PCM audio through Cloud request_response relay and records billing charge', async () => {
    const onCharge = vi.fn();
    const creditBilling: WorkbenchVoiceBillingClient = {
      relayControl: vi.fn(async () => ({ payload: 'request_response' })),
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000001',
        amount: 1,
        charged_amount: null,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      relay: vi.fn(async () => ({
        payload: { choices: [{ message: { content: '  帮我把这个表格加上分页  ' } }] },
        billing: { state: 'settled' as const, call_id: '00000000-0000-4000-8000-000000000001', charged_amount: 1 },
      })),
      cancel: vi.fn(),
    };

    const text = await transcribeWorkbenchVoicePcm({
      pcm: Buffer.alloc(3200, 1),
      sampleRate: 16_000,
      channels: 1,
      locale: 'zh-CN',
      pluginVersion: '1.0.0',
      creditBilling,
      onCharge,
    });

    expect(text).toBe('帮我把这个表格加上分页');
    expect(creditBilling.prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        plugin_id: HOSTED_TRANSCRIPTION_PLUGIN_ID,
        plugin_version: '1.0.0',
        capability_id: HOSTED_TRANSCRIPTION_CAPABILITY_ID,
        method: HOSTED_TRANSCRIPTION_METHOD,
      }),
    );
    expect(onCharge).toHaveBeenCalledWith(HOSTED_TRANSCRIPTION_PLUGIN_ID, 1);
    expect(creditBilling.cancel).not.toHaveBeenCalled();
  });

  it('cancels billing invocation when Cloud relay fails', async () => {
    const creditBilling: WorkbenchVoiceBillingClient = {
      relayControl: vi.fn(async () => {
        throw Object.assign(new Error('unsupported'), { code: 'credit_relay_control_unsupported' });
      }),
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000002',
        amount: 2,
        charged_amount: null,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      relay: vi.fn(async () => {
        throw new Error('upstream unavailable');
      }),
      cancel: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000002',
        amount: 2,
        charged_amount: null,
        price_revision: 1,
        state: 'released' as const,
      })),
    };

    await expect(
      transcribeWorkbenchVoicePcm({
        pcm: Buffer.alloc(640, 2),
        sampleRate: 16_000,
        channels: 1,
        locale: 'en-US',
        pluginVersion: '1.0.0',
        creditBilling,
      }),
    ).rejects.toThrow('upstream unavailable');

    expect(creditBilling.cancel).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000002');
  });

  it('streams native float32 audio chunks live through Tingwu WS and stops cleanly', async () => {
    const session = installMockTingwuHandler((ws, data, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(String(data)) as { header?: { name?: string } };
      if (msg.header?.name === 'StartTranscription') {
        queueMicrotask(() =>
          ws.emit(
            'message',
            Buffer.from(JSON.stringify({ header: { name: 'TranscriptionStarted', status: 20000000 } })),
            false,
          ),
        );
      } else if (msg.header?.name === 'StopTranscription') {
        queueMicrotask(() => {
          ws.emit(
            'message',
            Buffer.from(
              JSON.stringify({
                header: { name: 'SentenceEnd', status: 20000000 },
                payload: { index: 0, result: '把季度数据做成柱状图' },
              }),
            ),
            false,
          );
          ws.emit(
            'message',
            Buffer.from(JSON.stringify({ header: { name: 'TranscriptionCompleted', status: 20000000 } })),
            false,
          );
        });
      }
    });

    const relayControl = vi.fn(async ({ payload }: { payload: Record<string, unknown> }) => {
      if (payload.transcription_protocol) return { payload: 'speech_transcriber_ws' };
      return { payload: { Code: '0' } };
    });

    const creditBilling: WorkbenchVoiceBillingClient = {
      relayControl,
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000003',
        amount: 1,
        charged_amount: null,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      relay: vi.fn(async () => ({
        payload: {
          Code: '0',
          Data: {
            TaskId: 'task-stream-1',
            MeetingJoinUrl: 'wss://tingwu-realtime-cn-beijing.aliyuncs.com/api/ws/v1?mc=fixture',
          },
        },
        billing: { state: 'settled' as const, call_id: '00000000-0000-4000-8000-000000000003', charged_amount: 1 },
      })),
      cancel: vi.fn(),
    };

    const planar48k = new Float32Array(4800 * 2);
    for (let i = 0; i < planar48k.length; i += 1) planar48k[i] = 0.25;
    const deliveries: AudioStreamDelivery[] = [
      {
        done: false,
        chunks: [
          {
            source: 'microphone',
            sequence: 0,
            sample_offset: 0,
            frames: 4800,
            format: {
              encoding: 'pcm_f32le',
              sample_rate: 48_000,
              channels: 2,
              bits_per_sample: 32,
              layout: 'planar',
            },
            data_base64: Buffer.from(planar48k.buffer).toString('base64'),
          },
        ],
      },
      { done: true, chunks: [] },
    ];

    const reader: WorkbenchVoiceStreamReader = {
      next: vi.fn(async () => deliveries.shift() ?? { done: true, chunks: [] }),
    };

    const text = await transcribeWorkbenchVoiceStream({
      reader,
      locale: 'zh-CN',
      pluginVersion: '1.0.0',
      creditBilling,
    });

    expect(text).toBe('把季度数据做成柱状图');
    expect(session.receivedCommands).toEqual(['StartTranscription', 'StopTranscription']);
    expect(session.receivedBinary.length).toBeGreaterThan(0);
    expect(session.sockets[0]?.protocols).toEqual([]);
    expect(session.sockets[0]?.options).toEqual(
      expect.objectContaining({
        headers: { 'X-NLS-Token': 'default' },
      }),
    );
    const totalSentBytes = session.receivedBinary.reduce((sum, buf) => sum + buf.length, 0);
    expect(totalSentBytes).toBeGreaterThan(0);
    expect(totalSentBytes % 2).toBe(0);
    expect(relayControl).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ operation: 'stop', body: { Input: { TaskId: 'task-stream-1' } } }),
      }),
    );
    expect(relayControl).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: {
          action: 'ReportUsage',
          task_id: 'task-stream-1',
          pcm_bytes: totalSentBytes,
        },
      }),
    );
  });

  it('rejects untrusted non-Tingwu join URLs while still stopping and reporting zero usage', async () => {
    const relayControl = vi.fn(async ({ payload }: { payload: Record<string, unknown> }) =>
      payload.transcription_protocol ? { payload: 'speech_transcriber_ws' } : { payload: { Code: '0' } },
    );
    const creditBilling: WorkbenchVoiceBillingClient = {
      relayControl,
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000006',
        amount: 1,
        charged_amount: null,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      relay: vi.fn(async () => ({
        payload: {
          Code: '0',
          Data: {
            TaskId: 'task-invalid-url-1',
            MeetingJoinUrl: 'wss://evil.example.com/api/ws/v1?mc=fixture',
          },
        },
      })),
      cancel: vi.fn(),
    };

    const pcm = Buffer.alloc(3200, 1);
    const deliveries: AudioStreamDelivery[] = [
      {
        done: false,
        chunks: [
          {
            source: 'microphone',
            sequence: 0,
            sample_offset: 0,
            frames: 1600,
            format: {
              encoding: 'pcm_s16le',
              sample_rate: 16_000,
              channels: 1,
              bits_per_sample: 16,
              layout: 'interleaved',
            },
            data_base64: pcm.toString('base64'),
          },
        ],
      },
      { done: true, chunks: [] },
    ];

    await expect(
      transcribeWorkbenchVoiceStream({
        reader: { next: async () => deliveries.shift() ?? { done: true, chunks: [] } },
        locale: 'zh-CN',
        pluginVersion: '1.0.0',
        creditBilling,
      }),
    ).rejects.toThrow('实时语音转写通道地址无效');

    expect(relayControl).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ operation: 'stop', body: { Input: { TaskId: 'task-invalid-url-1' } } }),
      }),
    );
    expect(relayControl).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: {
          action: 'ReportUsage',
          task_id: 'task-invalid-url-1',
          pcm_bytes: 0,
        },
      }),
    );
  });

  it('supports legacy CloudRelayProtocol Tingwu relay endpoint without ReportUsage', async () => {
    const session = installMockTingwuHandler((ws, data, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(String(data)) as { header?: { name?: string } };
      if (msg.header?.name === 'StartTranscription') {
        queueMicrotask(() =>
          ws.emit(
            'message',
            Buffer.from(JSON.stringify({ header: { name: 'TranscriptionStarted', status: 20000000 } })),
            false,
          ),
        );
      } else if (msg.header?.name === 'StopTranscription') {
        queueMicrotask(() => {
          ws.emit(
            'message',
            Buffer.from(
              JSON.stringify({
                header: { name: 'SentenceEnd', status: 20000000 },
                payload: { index: 0, result: '旧中继协议兼容测试' },
              }),
            ),
            false,
          );
          ws.emit(
            'message',
            Buffer.from(JSON.stringify({ header: { name: 'TranscriptionCompleted', status: 20000000 } })),
            false,
          );
        });
      }
    });

    const relayControl = vi.fn(async ({ payload }: { payload: Record<string, unknown> }) => {
      if (payload.transcription_protocol) return { payload: 'speech_transcriber_ws' };
      return { payload: { Code: '0' } };
    });

    const creditBilling: WorkbenchVoiceBillingClient = {
      relayControl,
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000007',
        amount: 1,
        charged_amount: null,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      relay: vi.fn(async () => ({
        payload: {
          Code: '0',
          Data: {
            TaskId: 'task-legacy-1',
            MeetingJoinUrl: 'wss://cloud.example.com/api/v1/credits/relay/tingwu',
            CloudRelayProtocol: 'tingwu.ticket-123',
          },
        },
      })),
      cancel: vi.fn(),
    };

    const text = await transcribeWorkbenchVoicePcm({
      pcm: Buffer.alloc(3200, 1),
      sampleRate: 16_000,
      channels: 1,
      locale: 'zh-CN',
      pluginVersion: '1.0.0',
      creditBilling,
    });

    expect(text).toBe('旧中继协议兼容测试');
    expect(session.sockets[0]?.protocols).toBe('tingwu.ticket-123');
    expect(relayControl).not.toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ action: 'ReportUsage' }),
      }),
    );
  });

  it.each([
    { locale: 'zh-CN', expected: '语音转写服务返回异常：Gateway idle timeout' },
    { locale: 'en-US', expected: 'Voice transcription error: Gateway idle timeout' },
  ])('unwraps Tingwu TaskFailed errors cleanly for $locale instead of AbortError', async ({ locale, expected }) => {
    installMockTingwuHandler((ws, data, isBinary) => {
      if (isBinary) return;
      const msg = JSON.parse(String(data)) as { header?: { name?: string } };
      if (msg.header?.name === 'StartTranscription') {
        queueMicrotask(() =>
          ws.emit(
            'message',
            Buffer.from(JSON.stringify({ header: { name: 'TranscriptionStarted', status: 20000000 } })),
            false,
          ),
        );
      } else if (msg.header?.name === 'StopTranscription') {
        queueMicrotask(() =>
          ws.emit(
            'message',
            Buffer.from(
              JSON.stringify({
                header: {
                  name: 'TaskFailed',
                  status: 40000004,
                  status_text: 'Gateway idle timeout',
                },
              }),
            ),
            false,
          ),
        );
      }
    });

    const creditBilling: WorkbenchVoiceBillingClient = {
      relayControl: vi.fn(async ({ payload }: { payload: Record<string, unknown> }) =>
        payload.transcription_protocol ? { payload: 'speech_transcriber_ws' } : { payload: { Code: '0' } },
      ),
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000004',
        amount: 1,
        charged_amount: null,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      relay: vi.fn(async () => ({
        payload: {
          Code: '0',
          Data: {
            TaskId: 'task-fail-1',
            MeetingJoinUrl: 'wss://tingwu-realtime-cn-beijing.aliyuncs.com/api/ws/v1?mc=fixture',
          },
        },
      })),
      cancel: vi.fn(),
    };

    const pcm = Buffer.alloc(3200, 1);
    const deliveries: AudioStreamDelivery[] = [
      {
        done: false,
        chunks: [
          {
            source: 'microphone',
            sequence: 0,
            sample_offset: 0,
            frames: 1600,
            format: {
              encoding: 'pcm_s16le',
              sample_rate: 16_000,
              channels: 1,
              bits_per_sample: 16,
              layout: 'interleaved',
            },
            data_base64: pcm.toString('base64'),
          },
        ],
      },
      { done: true, chunks: [] },
    ];

    const failure = transcribeWorkbenchVoiceStream({
      reader: { next: async () => deliveries.shift() ?? { done: true, chunks: [] } },
      locale,
      pluginVersion: '1.0.0',
      creditBilling,
    });

    await expect(failure).rejects.toThrow(expected);
  });

  it('resamples live stream chunks for request_response fallback', async () => {
    const onCharge = vi.fn();
    const creditBilling: WorkbenchVoiceBillingClient = {
      relayControl: vi.fn(async () => ({ payload: 'request_response' })),
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000005',
        amount: 1,
        charged_amount: null,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      relay: vi.fn(async () => ({
        payload: { choices: [{ message: { content: '切换到深色模式' } }] },
        billing: { state: 'settled' as const, call_id: '00000000-0000-4000-8000-000000000005', charged_amount: 1 },
      })),
      cancel: vi.fn(),
    };

    const deliveries: AudioStreamDelivery[] = [
      {
        done: false,
        chunks: [
          {
            source: 'microphone',
            sequence: 0,
            sample_offset: 0,
            frames: 960,
            format: {
              encoding: 'pcm_f32le',
              sample_rate: 48_000,
              channels: 1,
              bits_per_sample: 32,
              layout: 'interleaved',
            },
            data_base64: Buffer.from(new Float32Array(960).fill(0.1).buffer).toString('base64'),
          },
        ],
      },
      { done: true, chunks: [] },
    ];

    const text = await transcribeWorkbenchVoiceStream({
      reader: { next: async () => deliveries.shift() ?? { done: true, chunks: [] } },
      locale: 'zh-CN',
      pluginVersion: '1.0.0',
      creditBilling,
      onCharge,
    });

    expect(text).toBe('切换到深色模式');
    expect(onCharge).toHaveBeenCalledWith(HOSTED_TRANSCRIPTION_PLUGIN_ID, 1);
  });
});

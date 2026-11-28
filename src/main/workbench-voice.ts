import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import WebSocket from 'ws';
import type { CreditBillingClient } from './credit-billing';

export const WORKBENCH_VOICE_OWNER_ID = 'builtin.workbench.voice';
export const HOSTED_TRANSCRIPTION_PLUGIN_ID = 'com.motusai.seed.recording';
export const HOSTED_TRANSCRIPTION_CAPABILITY_ID = 'hosted_transcription';
export const HOSTED_TRANSCRIPTION_METHOD = 'complete';

export type WorkbenchVoiceBillingClient = Pick<
  CreditBillingClient,
  'prepare' | 'cancel' | 'relay' | 'relayControl'
>;

type TranscriptionProtocol = 'speech_transcriber_ws' | 'request_response';

type TingwuRelayResult = {
  Code?: unknown;
  Data?: {
    TaskId?: unknown;
    MeetingJoinUrl?: unknown;
    CloudRelayProtocol?: unknown;
  };
};

type TingwuWsEvent = {
  header?: { name?: string; status?: number };
  payload?: { result?: string; index?: number };
};

export function encodePcm16Wav(pcm: Buffer, sampleRate = 16_000, channels = 1): Buffer {
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function appendSentence(previous: string, nextRaw: string): string {
  const next = nextRaw.trim();
  if (!next) return previous;
  const space = /[A-Za-z0-9][.!?]?$/.test(previous) && /^[A-Za-z0-9]/.test(next) ? ' ' : '';
  return previous + space + next;
}

function validateTingwuRelayUrl(value: string): URL {
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'wss:' && !(local && url.protocol === 'ws:')) ||
    url.pathname !== '/api/v1/credits/relay/tingwu' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('实时语音转写通道地址无效。');
  }
  return url;
}

async function resolveTranscriptionProtocol(
  creditBilling: WorkbenchVoiceBillingClient,
  pluginVersion: string,
): Promise<TranscriptionProtocol> {
  try {
    const response = await creditBilling.relayControl({
      plugin_id: HOSTED_TRANSCRIPTION_PLUGIN_ID,
      plugin_version: pluginVersion,
      capability_id: HOSTED_TRANSCRIPTION_CAPABILITY_ID,
      method: HOSTED_TRANSCRIPTION_METHOD,
      payload: { transcription_protocol: true },
    });
    const protocol = (response as { payload?: unknown } | undefined)?.payload;
    if (protocol === 'speech_transcriber_ws' || protocol === 'request_response') {
      return protocol;
    }
    return 'request_response';
  } catch (error) {
    const failure = error as { code?: string } | null;
    if (failure?.code === 'credit_relay_control_unsupported') {
      return 'request_response';
    }
    throw error;
  }
}

async function prepareAndRelayTranscription(options: {
  creditBilling: WorkbenchVoiceBillingClient;
  pluginVersion: string;
  payload: Record<string, unknown>;
  onCharge?: (pluginId: string, amount: number) => void;
}) {
  const { creditBilling, pluginVersion, payload, onCharge } = options;
  const preparation = await creditBilling.prepare({
    invocation_id: randomUUID(),
    plugin_id: HOSTED_TRANSCRIPTION_PLUGIN_ID,
    plugin_version: pluginVersion,
    capability_id: HOSTED_TRANSCRIPTION_CAPABILITY_ID,
    method: HOSTED_TRANSCRIPTION_METHOD,
    arguments_sha256: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
  });
  if (!preparation.billable) {
    throw Object.assign(new Error('语音转写服务尚未配置积分价格，请稍后重试。'), {
      code: 'credit_price_unavailable',
    });
  }
  try {
    const result = await creditBilling.relay({
      call_id: preparation.call_id,
      plugin_id: HOSTED_TRANSCRIPTION_PLUGIN_ID,
      capability_id: HOSTED_TRANSCRIPTION_CAPABILITY_ID,
      method: HOSTED_TRANSCRIPTION_METHOD,
      payload,
    });
    const billing = 'billing' in result ? result.billing : undefined;
    if (billing) onCharge?.(HOSTED_TRANSCRIPTION_PLUGIN_ID, billing.charged_amount);
    return result;
  } catch (error) {
    await creditBilling.cancel(preparation.call_id).catch(() => undefined);
    throw error;
  }
}

async function transcribeViaTingwuWs(options: {
  pcm: Buffer;
  sampleRate: number;
  locale: string;
  pluginVersion: string;
  creditBilling: WorkbenchVoiceBillingClient;
  signal?: AbortSignal;
  onCharge?: (pluginId: string, amount: number) => void;
}): Promise<string> {
  const { pcm, sampleRate, locale, pluginVersion, creditBilling, signal, onCharge } = options;
  if (!pcm.length) return '';
  signal?.throwIfAborted();

  const sourceLanguage = locale === 'en-US' ? 'en' : 'multilingual';
  const createPayload: Record<string, unknown> = {
    action: 'CreateTask',
    type: 'realtime',
    body: {
      Input: {
        SourceLanguage: sourceLanguage,
        Format: 'pcm',
        SampleRate: sampleRate,
        TaskKey: randomUUID(),
      },
      Parameters: {
        Transcription: {
          OutputLevel: 2,
        },
      },
    },
  };

  const created = await prepareAndRelayTranscription({
    creditBilling,
    pluginVersion,
    payload: createPayload,
    onCharge,
  });
  const response = ((created as { payload?: TingwuRelayResult } | undefined)?.payload ?? {}) as TingwuRelayResult;
  const { TaskId, MeetingJoinUrl, CloudRelayProtocol } = response.Data ?? {};
  if (
    response.Code !== '0' ||
    typeof TaskId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(TaskId) ||
    typeof MeetingJoinUrl !== 'string' ||
    typeof CloudRelayProtocol !== 'string' ||
    !/^tingwu\.[A-Za-z0-9_.-]{1,4090}$/.test(CloudRelayProtocol)
  ) {
    throw new Error('Seed Cloud 实时语音转写当前不可用。');
  }

  const lifetime = new AbortController();
  const abort = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
  const events = new EventEmitter();
  const pushId = randomUUID().replaceAll('-', '');
  const sentences = new Set<number>();
  let transcript = '';
  let lastIntermediate = '';
  const socket = new WebSocket(validateTingwuRelayUrl(MeetingJoinUrl), CloudRelayProtocol, {
    handshakeTimeout: 12_000,
    maxPayload: 1024 * 1024,
    perMessageDeflate: false,
  });

  const stopRemoteTask = async () => {
    await creditBilling
      .relayControl({
        plugin_id: HOSTED_TRANSCRIPTION_PLUGIN_ID,
        plugin_version: pluginVersion,
        capability_id: HOSTED_TRANSCRIPTION_CAPABILITY_ID,
        method: HOSTED_TRANSCRIPTION_METHOD,
        payload: {
          action: 'CreateTask',
          type: 'realtime',
          operation: 'stop',
          body: { Input: { TaskId } },
        },
      })
      .catch(() => undefined);
  };

  const sendCommand = (name: string, payload: Record<string, unknown>) => {
    if (socket.readyState !== WebSocket.OPEN) throw new Error('语音转写连接已断开。');
    socket.send(
      JSON.stringify({
        header: {
          name,
          namespace: 'SpeechTranscriber',
          appkey: 'default',
          task_id: pushId,
          message_id: randomUUID().replaceAll('-', ''),
        },
        payload,
      }),
    );
  };

  const waitEvent = (name: string) => {
    const signalTimeout = AbortSignal.any([abort, AbortSignal.timeout(12_000)]);
    const pending = once(events, name, { signal: signalTimeout });
    void pending.catch(() => undefined);
    return pending;
  };

  const onAbort = () => socket.terminate();
  abort.addEventListener('abort', onAbort, { once: true });
  socket.on('error', () => lifetime.abort(new Error('语音转写连接失败。')));
  socket.on('close', () => lifetime.abort(new Error('语音转写连接已关闭。')));
  socket.on('message', (bytes, binary) => {
    if (binary) return;
    try {
      const event = JSON.parse(bytes.toString()) as TingwuWsEvent;
      const { name, status } = event.header ?? {};
      if (name === 'TaskFailed' || (typeof status === 'number' && status !== 20000000)) {
        lifetime.abort(new Error('语音转写服务返回异常。'));
        return;
      }
      if (name === 'TranscriptionStarted' || name === 'TranscriptionCompleted') {
        events.emit(name);
      }
      const text = event.payload?.result;
      if (typeof text !== 'string') return;
      if (name === 'TranscriptionResultChanged') {
        lastIntermediate = text.trim();
      } else if (name === 'SentenceEnd') {
        const index = event.payload?.index;
        if (index !== undefined) {
          if (sentences.has(index)) return;
          sentences.add(index);
        }
        transcript = appendSentence(transcript, text);
        lastIntermediate = '';
      }
    } catch {
      lifetime.abort(new Error('无法解析语音转写结果。'));
    }
  });

  try {
    await once(socket, 'open', { signal: AbortSignal.any([abort, AbortSignal.timeout(12_000)]) });
    const started = waitEvent('TranscriptionStarted');
    sendCommand('StartTranscription', {
      format: 'pcm',
      sample_rate: sampleRate,
      enable_intermediate_result: true,
    });
    await started;

    // 100ms chunks at 16-bit mono PCM
    const packetBytes = Math.max(320, Math.floor(sampleRate / 10) * 2);
    for (let offset = 0; offset < pcm.length; offset += packetBytes) {
      abort.throwIfAborted();
      socket.send(pcm.subarray(offset, Math.min(offset + packetBytes, pcm.length)), { binary: true });
    }
    const completed = waitEvent('TranscriptionCompleted');
    sendCommand('StopTranscription', {});
    await completed;
    return (transcript || lastIntermediate).trim();
  } finally {
    abort.removeEventListener('abort', onAbort);
    socket.terminate();
    await stopRemoteTask();
  }
}

export async function transcribeWorkbenchVoicePcm(options: {
  pcm: Buffer;
  sampleRate: number;
  channels: number;
  locale: string;
  pluginVersion: string;
  creditBilling: WorkbenchVoiceBillingClient;
  signal?: AbortSignal;
  onCharge?: (pluginId: string, amount: number) => void;
}): Promise<string> {
  const { pcm, sampleRate, channels, locale, pluginVersion, creditBilling, signal, onCharge } = options;
  if (!pcm.length) return '';
  signal?.throwIfAborted();

  const protocol = await resolveTranscriptionProtocol(creditBilling, pluginVersion);
  signal?.throwIfAborted();

  if (protocol === 'speech_transcriber_ws') {
    return await transcribeViaTingwuWs({
      pcm,
      sampleRate,
      locale,
      pluginVersion,
      creditBilling,
      signal,
      onCharge,
    });
  }

  const wav = encodePcm16Wav(pcm, sampleRate, channels);
  const payload: Record<string, unknown> = {
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'input_audio',
            input_audio: { data: `data:audio/wav;base64,${wav.toString('base64')}` },
          },
        ],
      },
    ],
    asr_options: {
      language: locale === 'en-US' ? 'en' : 'auto',
    },
  };

  const result = await prepareAndRelayTranscription({
    creditBilling,
    pluginVersion,
    payload,
    onCharge,
  });
  signal?.throwIfAborted();

  const content = (result.payload as { choices?: Array<{ message?: { content?: unknown } }> } | undefined)?.choices?.[0]
    ?.message?.content;
  return typeof content === 'string' ? content.trim() : '';
}

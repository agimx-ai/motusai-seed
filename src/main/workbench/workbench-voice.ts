import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { AudioStreamDelivery } from '@motus-ai/seed-sdk';
import WebSocket from 'ws';
import { Pcm16MonoResampler } from '../audio/audio-file-output';
import type { CreditBillingClient } from '../cloud/credit-billing';
import {
  formatVoiceMessage,
  workbenchVoiceMessages,
  type WorkbenchVoiceMessages,
} from '../i18n/workbench-voice';

export const WORKBENCH_VOICE_OWNER_ID = 'builtin.workbench.voice';
export const HOSTED_TRANSCRIPTION_PLUGIN_ID = 'com.motusai.seed.recording';
export const HOSTED_TRANSCRIPTION_CAPABILITY_ID = 'hosted_transcription';
export const HOSTED_TRANSCRIPTION_METHOD = 'complete';

const TINGWU_SAMPLE_RATE = 16_000;
const TINGWU_PACKET_BYTES = (TINGWU_SAMPLE_RATE * 2) / 10; // 100ms 16-bit mono PCM
const MAX_REQUEST_RESPONSE_PCM_BYTES = 25 * 1024 * 1024;
const WS_CONNECT_TIMEOUT_MS = 15_000;
const WS_COMPLETE_TIMEOUT_MS = 20_000;
const WS_HIGH_WATER_BYTES = 256 * 1024;

export type WorkbenchVoiceBillingClient = Pick<
  CreditBillingClient,
  'prepare' | 'cancel' | 'relay' | 'relayControl'
>;

export type WorkbenchVoiceStreamReader = {
  next(): Promise<AudioStreamDelivery>;
};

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
  header?: {
    name?: string;
    status?: number;
    status_text?: string;
    status_message?: string;
  };
  payload?: { result?: string; index?: number };
};

export function encodePcm16Wav(pcm: Buffer, sampleRate = TINGWU_SAMPLE_RATE, channels = 1): Buffer {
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

function validateTingwuRelayUrl(value: string, messages: WorkbenchVoiceMessages): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(messages.invalidRelayUrl);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'wss:' && !(local && url.protocol === 'ws:')) ||
    url.pathname !== '/api/v1/credits/relay/tingwu' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(messages.invalidRelayUrl);
  }
  return url;
}

function validateTingwuDirectUrl(value: string, messages: WorkbenchVoiceMessages): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(messages.invalidRelayUrl);
  }
  const testLocal =
    process.env.NODE_ENV === 'test' &&
    url.protocol === 'ws:' &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    (!testLocal &&
      (url.protocol !== 'wss:' || !/^tingwu-realtime-[a-z0-9-]+\.aliyuncs\.com$/.test(url.host))) ||
    url.pathname !== '/api/ws/v1' ||
    !url.searchParams.get('mc') ||
    url.username ||
    url.password ||
    url.hash
  ) {
    throw new Error(messages.invalidRelayUrl);
  }
  return url;
}

function unwrapVoiceAbortError(
  error: unknown,
  lifetimeSignal: AbortSignal,
  userSignal: AbortSignal | undefined,
  messages: WorkbenchVoiceMessages,
  timeoutMessage?: string,
): Error {
  if (userSignal?.aborted) {
    return userSignal.reason instanceof Error ? userSignal.reason : new Error(messages.cancelled);
  }
  if (lifetimeSignal.aborted && lifetimeSignal.reason instanceof Error) {
    return lifetimeSignal.reason;
  }
  const cause = (error as { cause?: unknown } | null)?.cause;
  if (
    (error instanceof Error && error.name === 'TimeoutError') ||
    (cause instanceof Error && cause.name === 'TimeoutError')
  ) {
    return new Error(timeoutMessage || messages.timeout);
  }
  if (cause instanceof Error && cause.name !== 'AbortError') {
    return cause;
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return new Error(timeoutMessage || messages.interrupted);
  }
  return error instanceof Error ? error : new Error(String(error));
}

async function awaitOnceEvent(
  emitter: EventEmitter,
  eventName: string,
  abortSignal: AbortSignal,
  timeoutMs: number,
  lifetimeSignal: AbortSignal,
  userSignal: AbortSignal | undefined,
  messages: WorkbenchVoiceMessages,
  timeoutMessage: string,
): Promise<unknown[]> {
  try {
    return await once(emitter, eventName, {
      signal: AbortSignal.any([abortSignal, AbortSignal.timeout(timeoutMs)]),
    });
  } catch (error) {
    throw unwrapVoiceAbortError(error, lifetimeSignal, userSignal, messages, timeoutMessage);
  }
}

async function raceWithAbort<T>(
  promise: Promise<T>,
  abortSignal: AbortSignal,
  lifetimeSignal: AbortSignal,
  userSignal: AbortSignal | undefined,
  messages: WorkbenchVoiceMessages,
): Promise<T> {
  if (abortSignal.aborted) {
    throw unwrapVoiceAbortError(abortSignal.reason, lifetimeSignal, userSignal, messages);
  }
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(unwrapVoiceAbortError(abortSignal.reason, lifetimeSignal, userSignal, messages));
    abortSignal.addEventListener('abort', onAbort, { once: true });
  });
  void aborted.catch(() => undefined);
  try {
    return await Promise.race([promise, aborted]);
  } finally {
    if (onAbort) abortSignal.removeEventListener('abort', onAbort);
  }
}

async function sendSocketPacketWithBackpressure(
  socket: WebSocket,
  packet: Buffer,
  abortSignal: AbortSignal,
  lifetimeSignal: AbortSignal,
  userSignal: AbortSignal | undefined,
  messages: WorkbenchVoiceMessages,
): Promise<void> {
  if (!packet.length) return;
  while (socket.readyState === WebSocket.OPEN && socket.bufferedAmount > WS_HIGH_WATER_BYTES) {
    if (abortSignal.aborted) {
      throw unwrapVoiceAbortError(abortSignal.reason, lifetimeSignal, userSignal, messages);
    }
    try {
      await delay(15, undefined, { signal: abortSignal });
    } catch (error) {
      throw unwrapVoiceAbortError(error, lifetimeSignal, userSignal, messages);
    }
  }
  if (abortSignal.aborted) {
    throw unwrapVoiceAbortError(abortSignal.reason, lifetimeSignal, userSignal, messages);
  }
  if (socket.readyState !== WebSocket.OPEN) {
    throw lifetimeSignal.reason instanceof Error
      ? lifetimeSignal.reason
      : new Error(messages.disconnected);
  }
  socket.send(packet, { binary: true });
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
  messages: WorkbenchVoiceMessages;
  onCharge?: (pluginId: string, amount: number) => void;
}) {
  const { creditBilling, pluginVersion, payload, messages, onCharge } = options;
  const preparation = await creditBilling.prepare({
    invocation_id: randomUUID(),
    plugin_id: HOSTED_TRANSCRIPTION_PLUGIN_ID,
    plugin_version: pluginVersion,
    capability_id: HOSTED_TRANSCRIPTION_CAPABILITY_ID,
    method: HOSTED_TRANSCRIPTION_METHOD,
    arguments_sha256: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
  });
  if (!preparation.billable) {
    throw Object.assign(new Error(messages.priceUnavailable), {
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

async function openAndPumpTingwuWs(options: {
  sampleRate: number;
  locale: string;
  pluginVersion: string;
  creditBilling: WorkbenchVoiceBillingClient;
  messages: WorkbenchVoiceMessages;
  signal?: AbortSignal;
  onCharge?: (pluginId: string, amount: number) => void;
  pumpAudio: (ctx: {
    sendPcm16Chunk: (pcm16: Buffer) => Promise<void>;
    abort: AbortSignal;
    lifetimeSignal: AbortSignal;
  }) => Promise<number>;
}): Promise<string> {
  const { sampleRate, locale, pluginVersion, creditBilling, messages, signal, onCharge, pumpAudio } = options;
  if (signal?.aborted) {
    throw unwrapVoiceAbortError(signal.reason, signal, signal, messages);
  }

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
    messages,
    onCharge,
  });
  const response = ((created as { payload?: TingwuRelayResult } | undefined)?.payload ?? {}) as TingwuRelayResult;
  const { TaskId, MeetingJoinUrl, CloudRelayProtocol } = response.Data ?? {};
  const hasRelayProtocol = CloudRelayProtocol !== undefined && CloudRelayProtocol !== null;
  if (
    response.Code !== '0' ||
    typeof TaskId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(TaskId) ||
    typeof MeetingJoinUrl !== 'string' ||
    (hasRelayProtocol &&
      (typeof CloudRelayProtocol !== 'string' || !/^tingwu\.[A-Za-z0-9_.-]{1,4090}$/.test(CloudRelayProtocol)))
  ) {
    throw new Error(messages.realtimeUnavailable);
  }

  const lifetime = new AbortController();
  const abort = signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal;
  const events = new EventEmitter();
  const pushId = randomUUID().replaceAll('-', '');
  const sentences = new Set<number>();
  let transcript = '';
  let lastIntermediate = '';
  let completedSeen = false;
  let sentPcmBytes = 0;
  let socket: WebSocket | undefined;
  let onAbort: (() => void) | undefined;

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

  const reportRemoteUsage = async () => {
    if (hasRelayProtocol) return;
    const normalizedBytes = Math.max(0, sentPcmBytes - (sentPcmBytes % 2));
    await creditBilling
      .relayControl({
        plugin_id: HOSTED_TRANSCRIPTION_PLUGIN_ID,
        plugin_version: pluginVersion,
        capability_id: HOSTED_TRANSCRIPTION_CAPABILITY_ID,
        method: HOSTED_TRANSCRIPTION_METHOD,
        payload: {
          action: 'ReportUsage',
          task_id: TaskId,
          pcm_bytes: normalizedBytes,
        },
      })
      .catch(() => undefined);
  };

  try {
    const activeSocket = hasRelayProtocol
      ? new WebSocket(validateTingwuRelayUrl(MeetingJoinUrl, messages), CloudRelayProtocol as string, {
          handshakeTimeout: WS_CONNECT_TIMEOUT_MS,
          maxPayload: 1024 * 1024,
          perMessageDeflate: false,
        })
      : new WebSocket(validateTingwuDirectUrl(MeetingJoinUrl, messages), [], {
          headers: { 'X-NLS-Token': 'default' },
          handshakeTimeout: WS_CONNECT_TIMEOUT_MS,
          maxPayload: 1024 * 1024,
          perMessageDeflate: false,
        });
    socket = activeSocket;

    const sendCommand = (name: string, payload: Record<string, unknown>) => {
      if (activeSocket.readyState !== WebSocket.OPEN) {
        throw lifetime.signal.reason instanceof Error
          ? lifetime.signal.reason
          : new Error(messages.disconnected);
      }
      activeSocket.send(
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

    onAbort = () => activeSocket.terminate();
    abort.addEventListener('abort', onAbort, { once: true });
    activeSocket.on('error', (error) => {
      console.warn('[workbench-voice] Tingwu WS error:', error.message);
      if (!lifetime.signal.aborted) {
        lifetime.abort(new Error(messages.connectFailed));
      }
    });
    activeSocket.on('close', (code, reason) => {
      if (completedSeen || lifetime.signal.aborted || signal?.aborted) return;
      const detail = reason?.toString('utf8')?.trim();
      if (code !== 1000) {
        console.warn('[workbench-voice] Tingwu WS closed unexpectedly:', code, detail || '(no reason)');
      }
      lifetime.abort(new Error(code === 1013 ? messages.busy : messages.closed));
    });
    activeSocket.on('message', (bytes, binary) => {
      if (binary) return;
      try {
        const event = JSON.parse(bytes.toString()) as TingwuWsEvent;
        const { name, status, status_text, status_message } = event.header ?? {};
        if (name === 'TaskFailed' || (typeof status === 'number' && status !== 20000000)) {
          const statusDetail =
            (typeof status_text === 'string' && status_text.trim()) ||
            (typeof status_message === 'string' && status_message.trim()) ||
            '';
          console.warn('[workbench-voice] Tingwu task failed:', status, statusDetail);
          if (!lifetime.signal.aborted) {
            lifetime.abort(
              new Error(
                statusDetail
                  ? formatVoiceMessage(messages.taskFailedWithDetail, statusDetail)
                  : messages.taskFailed,
              ),
            );
          }
          return;
        }
        if (name === 'TranscriptionStarted') {
          events.emit(name);
        } else if (name === 'TranscriptionCompleted') {
          completedSeen = true;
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
        if (!lifetime.signal.aborted) {
          lifetime.abort(new Error(messages.parseFailed));
        }
      }
    });

    const sendPcm16Chunk = async (pcm16: Buffer) => {
      for (let offset = 0; offset < pcm16.length; offset += TINGWU_PACKET_BYTES) {
        const packet = pcm16.subarray(offset, Math.min(offset + TINGWU_PACKET_BYTES, pcm16.length));
        await sendSocketPacketWithBackpressure(activeSocket, packet, abort, lifetime.signal, signal, messages);
        sentPcmBytes += packet.length;
      }
    };

    await awaitOnceEvent(
      activeSocket,
      'open',
      abort,
      WS_CONNECT_TIMEOUT_MS,
      lifetime.signal,
      signal,
      messages,
      messages.connectTimeout,
    );
    const started = awaitOnceEvent(
      events,
      'TranscriptionStarted',
      abort,
      WS_CONNECT_TIMEOUT_MS,
      lifetime.signal,
      signal,
      messages,
      messages.startTimeout,
    );
    sendCommand('StartTranscription', {
      format: 'pcm',
      sample_rate: sampleRate,
      enable_intermediate_result: true,
    });
    await started;

    const totalBytes = await pumpAudio({
      sendPcm16Chunk,
      abort,
      lifetimeSignal: lifetime.signal,
    });
    if (!totalBytes) {
      return '';
    }

    const completed = awaitOnceEvent(
      events,
      'TranscriptionCompleted',
      abort,
      WS_COMPLETE_TIMEOUT_MS,
      lifetime.signal,
      signal,
      messages,
      messages.completeTimeout,
    );
    sendCommand('StopTranscription', {});
    await completed;
    return (transcript || lastIntermediate).trim();
  } catch (error) {
    throw unwrapVoiceAbortError(error, lifetime.signal, signal, messages);
  } finally {
    if (onAbort) abort.removeEventListener('abort', onAbort);
    socket?.terminate();
    await Promise.all([stopRemoteTask(), reportRemoteUsage()]);
  }
}

async function relayRequestResponseWav(options: {
  wav: Buffer;
  locale: string;
  pluginVersion: string;
  creditBilling: WorkbenchVoiceBillingClient;
  messages: WorkbenchVoiceMessages;
  signal?: AbortSignal;
  onCharge?: (pluginId: string, amount: number) => void;
}): Promise<string> {
  const { wav, locale, pluginVersion, creditBilling, messages, signal, onCharge } = options;
  const dummyLifetime = new AbortController();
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
    messages,
    onCharge,
  });
  if (signal?.aborted) {
    throw unwrapVoiceAbortError(signal.reason, dummyLifetime.signal, signal, messages);
  }
  const content = (result.payload as { choices?: Array<{ message?: { content?: unknown } }> } | undefined)?.choices?.[0]
    ?.message?.content;
  return typeof content === 'string' ? content.trim() : '';
}

async function pumpReaderToRequestResponse(options: {
  reader: WorkbenchVoiceStreamReader;
  locale: string;
  pluginVersion: string;
  creditBilling: WorkbenchVoiceBillingClient;
  messages: WorkbenchVoiceMessages;
  signal?: AbortSignal;
  onCharge?: (pluginId: string, amount: number) => void;
}): Promise<string> {
  const { reader, locale, pluginVersion, creditBilling, messages, signal, onCharge } = options;
  const dummyLifetime = new AbortController();
  const resampler = new Pcm16MonoResampler();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  while (true) {
    const delivery = signal
      ? await raceWithAbort(reader.next(), signal, dummyLifetime.signal, signal, messages)
      : await reader.next();
    for (const chunk of delivery.chunks) {
      const pcm = resampler.push(Buffer.from(chunk.data_base64, 'base64'), chunk.format);
      if (!pcm.length) continue;
      if (totalBytes + pcm.length > MAX_REQUEST_RESPONSE_PCM_BYTES) {
        throw new Error(messages.audioTooLong);
      }
      chunks.push(pcm);
      totalBytes += pcm.length;
    }
    if (delivery.done) break;
  }

  const tail = resampler.finish();
  if (tail.length && totalBytes + tail.length <= MAX_REQUEST_RESPONSE_PCM_BYTES) {
    chunks.push(tail);
    totalBytes += tail.length;
  }
  if (!totalBytes) return '';

  const wav = encodePcm16Wav(Buffer.concat(chunks, totalBytes), TINGWU_SAMPLE_RATE, 1);
  return await relayRequestResponseWav({
    wav,
    locale,
    pluginVersion,
    creditBilling,
    messages,
    signal,
    onCharge,
  });
}

export async function transcribeWorkbenchVoiceStream(options: {
  reader: WorkbenchVoiceStreamReader;
  locale: string;
  pluginVersion: string;
  creditBilling: WorkbenchVoiceBillingClient;
  signal?: AbortSignal;
  onCharge?: (pluginId: string, amount: number) => void;
}): Promise<string> {
  const { reader, locale, pluginVersion, creditBilling, signal, onCharge } = options;
  const messages = workbenchVoiceMessages(locale);
  if (signal?.aborted) {
    throw unwrapVoiceAbortError(signal.reason, signal, signal, messages);
  }

  const protocol = await resolveTranscriptionProtocol(creditBilling, pluginVersion);
  if (signal?.aborted) {
    throw unwrapVoiceAbortError(signal.reason, signal, signal, messages);
  }

  if (protocol === 'request_response') {
    return await pumpReaderToRequestResponse({ ...options, messages });
  }

  return await openAndPumpTingwuWs({
    sampleRate: TINGWU_SAMPLE_RATE,
    locale,
    pluginVersion,
    creditBilling,
    messages,
    signal,
    onCharge,
    pumpAudio: async ({ sendPcm16Chunk, abort, lifetimeSignal }) => {
      const resampler = new Pcm16MonoResampler();
      let totalBytes = 0;
      while (true) {
        const delivery = await raceWithAbort(reader.next(), abort, lifetimeSignal, signal, messages);
        for (const chunk of delivery.chunks) {
          const pcm = resampler.push(Buffer.from(chunk.data_base64, 'base64'), chunk.format);
          if (!pcm.length) continue;
          totalBytes += pcm.length;
          await sendPcm16Chunk(pcm);
        }
        if (delivery.done) break;
      }
      const tail = resampler.finish();
      if (tail.length) {
        totalBytes += tail.length;
        await sendPcm16Chunk(tail);
      }
      return totalBytes;
    },
  });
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
  const messages = workbenchVoiceMessages(locale);
  if (signal?.aborted) {
    throw unwrapVoiceAbortError(signal.reason, signal, signal, messages);
  }

  const protocol = await resolveTranscriptionProtocol(creditBilling, pluginVersion);
  if (signal?.aborted) {
    throw unwrapVoiceAbortError(signal.reason, signal, signal, messages);
  }

  if (protocol === 'speech_transcriber_ws') {
    return await openAndPumpTingwuWs({
      sampleRate,
      locale,
      pluginVersion,
      creditBilling,
      messages,
      signal,
      onCharge,
      pumpAudio: async ({ sendPcm16Chunk }) => {
        await sendPcm16Chunk(pcm);
        return pcm.length;
      },
    });
  }

  const wav = encodePcm16Wav(pcm, sampleRate, channels);
  return await relayRequestResponseWav({
    wav,
    locale,
    pluginVersion,
    creditBilling,
    messages,
    signal,
    onCharge,
  });
}

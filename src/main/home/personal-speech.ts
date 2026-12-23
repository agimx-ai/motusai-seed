import { createHash, randomUUID } from 'node:crypto';
import type { CreditBillingClient } from '../cloud/credit-billing';
import {
  cleanSpokenFragment,
  splitSpokenReplySentences,
} from '../../shared/home-speech-chunker';

export const BUILTIN_SPEECH_PLUGIN_ID = 'builtin.speech';
export const BUILTIN_SPEECH_CAPABILITY_ID = 'speech';
export const BUILTIN_SPEECH_METHOD = 'synthesize';
export const MIMO_TTS_SAMPLE_RATE = 24_000;
const MAX_CONCURRENT_SYNTHESIS = 2;

const DEFAULT_STYLE_PROMPT =
  '用沉稳、自然、像熟人助理聊天的口吻朗读，语速适中、吐字清晰，不要播音腔。';

export type PersonalSpeechEvent =
  | { type: 'chunk'; streamId: string; pcmBase64: string; sampleRate: number }
  | { type: 'end'; streamId: string }
  | { type: 'error'; streamId: string; message: string; unavailable?: boolean }
  | { type: 'stopped'; streamId: string };

export type PersonalSpeechBillingClient = Pick<
  CreditBillingClient,
  'prepare' | 'cancel' | 'startRelayStream' | 'nextRelayStream' | 'closeRelayStream'
>;

type SentenceSlot = {
  seq: number;
  text: string;
  status: 'queued' | 'running' | 'done' | 'error';
  bufferedChunks: string[];
  enqueuedAt: number;
  preparedAt?: number;
  streamOpenedAt?: number;
  firstChunkLogged?: boolean;
  relayStreamId?: string;
  callId?: string;
  error?: { message: string; unavailable: boolean };
};

type SpeechSession = {
  streamId: string;
  voice: string;
  style: string;
  slots: SentenceSlot[];
  nextEmitSeq: number;
  runningCount: number;
  finalized: boolean;
  aborted: boolean;
  emittedAnyChunk: boolean;
};

/**
 * Converts a complete Markdown reply into a single concise spoken string.
 * Internally delegates to the shared StreamingSpeechChunker so table/code stripping matches live streaming.
 */
export function prepareSpokenReplyText(raw: string, maxChars = 260): string {
  return splitSpokenReplySentences(raw, maxChars).join('');
}

/** Extracts base64 PCM/audio payload from one OpenAI-compatible MiMo TTS SSE JSON frame. */
export function extractSpeechDeltaBase64(dataLine: string): string | null {
  const trimmed = dataLine.trim();
  if (!trimmed || trimmed === '[DONE]') return null;
  try {
    const parsed = JSON.parse(trimmed) as {
      choices?: Array<{
        delta?: { audio?: { data?: unknown } };
        message?: { audio?: { data?: unknown } };
      }>;
    };
    const choice = parsed?.choices?.[0];
    const deltaData = choice?.delta?.audio?.data;
    if (typeof deltaData === 'string' && deltaData.length > 0) return deltaData;
    const msgData = choice?.message?.audio?.data;
    if (typeof msgData === 'string' && msgData.length > 0) return msgData;
    return null;
  } catch {
    return null;
  }
}

function isUnavailableError(err: unknown): boolean {
  const code = (err as { code?: string })?.code ?? '';
  const status = (err as { status?: number })?.status;
  return (
    code === 'credit_relay_not_configured' ||
    code === 'edge_speech_not_configured' ||
    code === 'enterprise_cloud_credits_disabled' ||
    code === 'enterprise_capability_unavailable' ||
    code === 'service_unavailable' ||
    code === 'plugin_not_published' ||
    code === 'plugin_not_authorized' ||
    status === 503
  );
}

/**
 * Streaming Sentence-Pipelined MiMo V2.5 TTS Synthesizer:
 * - Accepts live sentences via `enqueue()` while the LLM is still streaming tokens,
 *   OR splits a completed reply via `speak()` into ordered low-latency sentences.
 * - Pre-synthesizes up to 2 sentences concurrently over HTTP `stream: true` with the same voice & style.
 * - Streams active sentence PCM16 chunks immediately to the renderer, while buffering the concurrently
 *   pre-synthesizing next sentence so sentence boundaries play back-to-back with 0ms gap.
 * - `stop()` instantaneously aborts all active & queued HTTP streams for clean barge-in.
 */
export class PersonalSpeechSynthesizer {
  private session: SpeechSession | null = null;

  constructor(
    private readonly options: {
      appVersion: string;
      billing: PersonalSpeechBillingClient;
      canUseCloudCredits?: () => boolean;
      emit: (event: PersonalSpeechEvent) => void;
    },
  ) {}

  async enqueue(input: {
    streamId: string;
    text: string;
    voice?: string;
    style?: string;
  }): Promise<{ streamId: string; seq: number; queuedText: string }> {
    const clean = cleanSpokenFragment(input.text);
    const streamId = input.streamId.trim() || randomUUID();
    if (!clean) {
      return { streamId, seq: -1, queuedText: '' };
    }

    if (this.session && this.session.streamId !== streamId) {
      await this.stop();
    }

    if (!this.session) {
      this.session = {
        streamId,
        voice: input.voice?.trim() || 'mimo_default',
        style: input.style?.trim() || DEFAULT_STYLE_PROMPT,
        slots: [],
        nextEmitSeq: 0,
        runningCount: 0,
        finalized: false,
        aborted: false,
        emittedAnyChunk: false,
      };
    }

    const session = this.session;
    const seq = session.slots.length;
    session.slots.push({
      seq,
      text: clean,
      status: 'queued',
      bufferedChunks: [],
      enqueuedAt: Date.now(),
    });

    this.pump(session);
    return { streamId, seq, queuedText: clean };
  }

  async finish(streamId: string): Promise<{ ok: true }> {
    const session = this.session;
    if (!session || session.streamId !== streamId) {
      return { ok: true };
    }
    session.finalized = true;
    this.advanceAndMaybeComplete(session);
    return { ok: true };
  }

  /** One-shot speak for a completed reply: splits into low-latency sentences & pipelines them concurrently. */
  async speak(input: { streamId?: string; text: string; voice?: string; style?: string }): Promise<{
    streamId: string;
    spokenText: string;
  }> {
    const sentences = splitSpokenReplySentences(input.text);
    if (sentences.length === 0) {
      throw new Error('没有可朗读的文本内容。');
    }

    await this.stop();
    const streamId = input.streamId?.trim() || randomUUID();
    for (const sentence of sentences) {
      await this.enqueue({
        streamId,
        text: sentence,
        ...(input.voice ? { voice: input.voice } : {}),
        ...(input.style ? { style: input.style } : {}),
      });
    }
    await this.finish(streamId);
    return { streamId, spokenText: sentences.join('') };
  }

  async stop(targetStreamId?: string): Promise<void> {
    const current = this.session;
    if (!current) return;
    if (targetStreamId && current.streamId !== targetStreamId) return;
    current.aborted = true;
    this.session = null;

    await Promise.all(
      current.slots.map(async (slot) => {
        if (slot.relayStreamId) {
          await this.options.billing
            .closeRelayStream(BUILTIN_SPEECH_PLUGIN_ID, slot.relayStreamId)
            .catch(() => undefined);
        } else if (slot.callId && slot.status === 'running') {
          await this.options.billing.cancel(slot.callId).catch(() => undefined);
        }
      }),
    );

    this.options.emit({ type: 'stopped', streamId: current.streamId });
  }

  dispose(): void {
    void this.stop();
  }

  private pump(session: SpeechSession): void {
    if (session.aborted) return;
    while (session.runningCount < MAX_CONCURRENT_SYNTHESIS) {
      const nextSlot = session.slots.find((slot) => slot.status === 'queued');
      if (!nextSlot) break;
      nextSlot.status = 'running';
      session.runningCount += 1;
      void this.runSentenceSlot(session, nextSlot);
    }
  }

  private async runSentenceSlot(session: SpeechSession, slot: SentenceSlot): Promise<void> {
    try {
      if (this.options.canUseCloudCredits && !this.options.canUseCloudCredits()) {
        slot.status = 'error';
        slot.error = { message: '当前账号环境暂未开启云端语音合成。', unavailable: true };
        return;
      }

      const payload: Record<string, unknown> = {
        messages: [
          { role: 'user', content: session.style },
          { role: 'assistant', content: slot.text },
        ],
        audio: {
          format: 'pcm16',
          voice: session.voice,
        },
        stream: true,
      };

      const prepared = await this.options.billing.prepare({
        invocation_id: randomUUID(),
        plugin_id: BUILTIN_SPEECH_PLUGIN_ID,
        plugin_version: this.options.appVersion,
        capability_id: BUILTIN_SPEECH_CAPABILITY_ID,
        method: BUILTIN_SPEECH_METHOD,
        arguments_sha256: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
      });
      if (session.aborted) {
        if (prepared.billable) {
          await this.options.billing.cancel(prepared.call_id).catch(() => undefined);
        }
        return;
      }
      if (!prepared.billable) {
        slot.status = 'error';
        slot.error = { message: '云端语音合成服务暂未就绪。', unavailable: true };
        return;
      }
      slot.preparedAt = Date.now();
      slot.callId = prepared.call_id;

      const opened = await this.options.billing.startRelayStream({
        call_id: prepared.call_id,
        plugin_id: BUILTIN_SPEECH_PLUGIN_ID,
        capability_id: BUILTIN_SPEECH_CAPABILITY_ID,
        method: BUILTIN_SPEECH_METHOD,
        payload,
      });
      if (session.aborted) {
        await this.options.billing
          .closeRelayStream(BUILTIN_SPEECH_PLUGIN_ID, opened.stream_id)
          .catch(() => undefined);
        return;
      }
      slot.streamOpenedAt = Date.now();
      slot.relayStreamId = opened.stream_id;

      const decoder = new TextDecoder('utf-8');
      let sseBuffer = '';

      while (!session.aborted) {
        const part = await this.options.billing.nextRelayStream(
          BUILTIN_SPEECH_PLUGIN_ID,
          opened.stream_id,
        );
        if (session.aborted) return;
        if (part.done) {
          if (sseBuffer.trim()) {
            this.flushSseLines(session, slot, `${sseBuffer}\n`);
          }
          break;
        }
        const bytes = Buffer.from(part.chunk, 'base64');
        sseBuffer += decoder.decode(bytes, { stream: true });
        const lastNewline = sseBuffer.lastIndexOf('\n');
        if (lastNewline >= 0) {
          const complete = sseBuffer.slice(0, lastNewline + 1);
          sseBuffer = sseBuffer.slice(lastNewline + 1);
          this.flushSseLines(session, slot, complete);
        }
      }

      if (!session.aborted) {
        slot.status = 'done';
      }
    } catch (err) {
      if (session.aborted) return;
      const msg = err instanceof Error ? err.message : String(err);
      slot.status = 'error';
      slot.error = { message: msg, unavailable: isUnavailableError(err) };
    } finally {
      session.runningCount = Math.max(0, session.runningCount - 1);
      if (!session.aborted) {
        this.advanceAndMaybeComplete(session);
        this.pump(session);
      }
    }
  }

  private flushSseLines(session: SpeechSession, slot: SentenceSlot, text: string): void {
    for (const rawLine of text.split(/\r?\n/)) {
      if (session.aborted) return;
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const pcmBase64 = extractSpeechDeltaBase64(line.slice(5));
      if (!pcmBase64) continue;
      if (slot.seq === session.nextEmitSeq) {
        if (slot.seq === 0 && !slot.firstChunkLogged && !process.env.VITEST) {
          slot.firstChunkLogged = true;
          const nowMs = Date.now();
          console.info('[home.speech] main slot0 first PCM', {
            chars: Array.from(slot.text).length,
            prepareMs: slot.preparedAt ? slot.preparedAt - slot.enqueuedAt : undefined,
            relayOpenMs:
              slot.streamOpenedAt && slot.preparedAt ? slot.streamOpenedAt - slot.preparedAt : undefined,
            firstPcmAfterOpenMs: slot.streamOpenedAt ? nowMs - slot.streamOpenedAt : undefined,
            totalMs: nowMs - slot.enqueuedAt,
          });
        }
        session.emittedAnyChunk = true;
        this.options.emit({
          type: 'chunk',
          streamId: session.streamId,
          pcmBase64,
          sampleRate: MIMO_TTS_SAMPLE_RATE,
        });
      } else {
        slot.bufferedChunks.push(pcmBase64);
      }
    }
  }

  private advanceAndMaybeComplete(session: SpeechSession): void {
    if (session.aborted) return;

    while (session.nextEmitSeq < session.slots.length) {
      const current = session.slots[session.nextEmitSeq]!;

      // Flush any chunks buffered while this slot was pre-synthesizing ahead of its turn
      if (current.bufferedChunks.length > 0) {
        const queued = current.bufferedChunks.splice(0, current.bufferedChunks.length);
        for (const pcmBase64 of queued) {
          session.emittedAnyChunk = true;
          this.options.emit({
            type: 'chunk',
            streamId: session.streamId,
            pcmBase64,
            sampleRate: MIMO_TTS_SAMPLE_RATE,
          });
        }
      }

      if (current.status === 'done') {
        session.nextEmitSeq += 1;
        continue;
      }

      if (current.status === 'error') {
        // If the very first sentence failed due to unavailable service (and nothing played yet), abort session cleanly
        if (!session.emittedAnyChunk && current.error?.unavailable) {
          session.aborted = true;
          if (this.session?.streamId === session.streamId) {
            this.session = null;
          }
          this.options.emit({
            type: 'error',
            streamId: session.streamId,
            message: current.error.message,
            unavailable: true,
          });
          return;
        }
        // Otherwise gracefully skip this single failed sentence so the rest of the reply continues uninterrupted
        session.nextEmitSeq += 1;
        continue;
      }

      // Current slot is still queued or running -> wait for it before emitting later slots
      break;
    }

    if (session.finalized && session.nextEmitSeq >= session.slots.length) {
      if (this.session?.streamId === session.streamId) {
        this.session = null;
      }
      if (!session.emittedAnyChunk) {
        const firstErr = session.slots.find((s) => s.error)?.error;
        if (firstErr) {
          this.options.emit({
            type: 'error',
            streamId: session.streamId,
            message: firstErr.message,
            unavailable: firstErr.unavailable,
          });
          return;
        }
      }
      this.options.emit({ type: 'end', streamId: session.streamId });
    }
  }
}

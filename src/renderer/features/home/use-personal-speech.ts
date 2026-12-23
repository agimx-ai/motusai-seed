import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@motus-ai/seed-sdk';
import { StreamingSpeechChunker } from '../../../shared/home-speech-chunker';

const VOICE_REPLY_STORAGE_KEY = 'seed:home:voice-reply-enabled';

function readStoredVoiceReplyEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(VOICE_REPLY_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

function decodePcm16Base64ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = window.atob(base64);
  const byteLength = binary.length - (binary.length % 2);
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = new Float32Array(new ArrayBuffer((byteLength / 2) * 4));
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = view.getInt16(i * 2, true) / 32768;
  }
  return samples;
}

function newStreamId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `speech-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export type PersonalSpeechState = 'idle' | 'loading' | 'speaking';

export function usePersonalSpeech() {
  const [voiceReplyEnabled, setVoiceReplyEnabledState] = useState<boolean>(readStoredVoiceReplyEnabled);
  const [state, setState] = useState<PersonalSpeechState>('idle');
  const [activeTurnId, setActiveTurnId] = useState<string | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const scheduledSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);
  const activeStreamIdRef = useRef<string | null>(null);
  const streamEndedRef = useRef(false);
  const manualRequestRef = useRef(false);

  // Live streaming turn state (token-by-token -> StreamingSpeechChunker -> concurrent MiMo pre-synthesis)
  const streamingRef = useRef<{
    turnId: string;
    streamId: string;
    chunker: StreamingSpeechChunker;
    sawDeltaForMessage: boolean;
    enqueuedCount: number;
    finished: boolean;
  } | null>(null);
  const latencyRef = useRef<{
    streamId: string;
    turnStartedAt: number;
    firstDeltaAt?: number;
    firstEnqueueAt?: number;
    firstClauseChars?: number;
    loggedFirstAudio?: boolean;
  } | null>(null);

  const warmUpAudioContext = useCallback((sampleRate = 24_000): AudioContext | null => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    let ctx = audioCtxRef.current;
    if (!ctx || ctx.state === 'closed') {
      ctx = new AudioCtx({ sampleRate });
      audioCtxRef.current = ctx;
      if (typeof ctx.createAnalyser === 'function') {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.62;
        analyser.connect(ctx.destination);
        analyserRef.current = analyser;
      } else {
        analyserRef.current = null;
      }
    }
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    return ctx;
  }, []);

  const setVoiceReplyEnabled = useCallback((next: boolean) => {
    setVoiceReplyEnabledState(next);
    try {
      window.localStorage.setItem(VOICE_REPLY_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage unavailable in restricted contexts
    }
  }, []);

  const stopAudioPlaybackOnly = useCallback(() => {
    for (const source of scheduledSourcesRef.current) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    scheduledSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const stop = useCallback(() => {
    const streamId = activeStreamIdRef.current ?? streamingRef.current?.streamId ?? null;
    activeStreamIdRef.current = null;
    streamingRef.current = null;
    latencyRef.current = null;
    streamEndedRef.current = true;
    stopAudioPlaybackOnly();
    setState('idle');
    setActiveTurnId(null);
    if (streamId && typeof window.motusSeed?.homePersonalSpeakStop === 'function') {
      void window.motusSeed.homePersonalSpeakStop(streamId).catch(() => undefined);
    }
  }, [stopAudioPlaybackOnly]);

  const schedulePcmChunk = useCallback(
    (streamId: string, pcmBase64: string, sampleRate: number) => {
      if (activeStreamIdRef.current !== streamId) return;
      const ctx = warmUpAudioContext(sampleRate);
      if (!ctx) return;

      const samples = decodePcm16Base64ToFloat32(pcmBase64);
      if (samples.length === 0) return;

      const lat = latencyRef.current;
      if (lat && lat.streamId === streamId && !lat.loggedFirstAudio) {
        lat.loggedFirstAudio = true;
        const nowMs = Date.now();
        console.info('[home.speech] renderer first audio', {
          firstClauseChars: lat.firstClauseChars,
          turnToFirstDeltaMs: lat.firstDeltaAt ? lat.firstDeltaAt - lat.turnStartedAt : undefined,
          firstDeltaToFirstClauseMs:
            lat.firstDeltaAt && lat.firstEnqueueAt ? lat.firstEnqueueAt - lat.firstDeltaAt : undefined,
          firstClauseToFirstAudioMs: lat.firstEnqueueAt ? nowMs - lat.firstEnqueueAt : undefined,
          firstDeltaToFirstAudioMs: lat.firstDeltaAt ? nowMs - lat.firstDeltaAt : undefined,
        });
      }

      const buffer = ctx.createBuffer(1, samples.length, sampleRate);
      buffer.copyToChannel(samples, 0);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(analyserRef.current ?? ctx.destination);

      const now = ctx.currentTime;
      const leadSec = nextStartTimeRef.current <= now ? 0.005 : 0.02;
      const startAt = Math.max(now + leadSec, nextStartTimeRef.current);
      nextStartTimeRef.current = startAt + buffer.duration;

      scheduledSourcesRef.current.add(source);
      setState('speaking');
      source.onended = () => {
        scheduledSourcesRef.current.delete(source);
        try {
          source.disconnect();
        } catch {
          // Ignore disconnect errors
        }
        if (
          activeStreamIdRef.current === streamId &&
          streamEndedRef.current &&
          scheduledSourcesRef.current.size === 0
        ) {
          activeStreamIdRef.current = null;
          setState('idle');
          setActiveTurnId(null);
        }
      };
      source.start(startAt);
    },
    [warmUpAudioContext],
  );

  useEffect(() => {
    if (typeof window.motusSeed?.subscribe !== 'function') return;
    return window.motusSeed.subscribe((ev) => {
      if (ev.type !== 'home.speech') return;
      const payload = ev.event;
      if (payload.streamId !== activeStreamIdRef.current) return;

      if (payload.type === 'chunk') {
        schedulePcmChunk(payload.streamId, payload.pcmBase64, payload.sampleRate);
      } else if (payload.type === 'end') {
        streamEndedRef.current = true;
        if (scheduledSourcesRef.current.size === 0) {
          activeStreamIdRef.current = null;
          setState('idle');
          setActiveTurnId(null);
        }
      } else if (payload.type === 'stopped') {
        activeStreamIdRef.current = null;
        streamingRef.current = null;
        streamEndedRef.current = true;
        stopAudioPlaybackOnly();
        setState('idle');
        setActiveTurnId(null);
      } else if (payload.type === 'error') {
        activeStreamIdRef.current = null;
        streamingRef.current = null;
        streamEndedRef.current = true;
        stopAudioPlaybackOnly();
        setState('idle');
        setActiveTurnId(null);
        if (manualRequestRef.current) {
          toast.error(payload.unavailable ? '语音播报暂不可用，请确认云端 MiMo TTS 配置。' : payload.message);
        }
      }
    });
  }, [schedulePcmChunk, stopAudioPlaybackOnly]);

  useEffect(() => {
    return () => {
      stop();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        void audioCtxRef.current.close().catch(() => undefined);
      }
      audioCtxRef.current = null;
      analyserRef.current = null;
    };
  }, [stop]);

  const enqueueSentences = useCallback((sentences: string[]) => {
    const active = streamingRef.current;
    if (!active || sentences.length === 0) return;
    if (typeof window.motusSeed?.homePersonalSpeakEnqueue !== 'function') return;

    for (const sentence of sentences) {
      if (!sentence.trim()) continue;
      active.enqueuedCount += 1;
      if (active.enqueuedCount === 1) {
        activeStreamIdRef.current = active.streamId;
        streamEndedRef.current = false;
        manualRequestRef.current = false;
        if (latencyRef.current && latencyRef.current.streamId === active.streamId) {
          latencyRef.current.firstEnqueueAt = Date.now();
          latencyRef.current.firstClauseChars = Array.from(sentence).length;
        }
        setActiveTurnId(active.turnId);
        setState((prev) => (prev === 'idle' ? 'loading' : prev));
      }
      void window.motusSeed
        .homePersonalSpeakEnqueue({ streamId: active.streamId, text: sentence })
        .catch(() => undefined);
    }
  }, []);

  const beginStreamingTurn = useCallback(
    (turnId: string) => {
      stop();
      warmUpAudioContext();
      const streamId = newStreamId();
      streamingRef.current = {
        turnId,
        streamId,
        chunker: new StreamingSpeechChunker(),
        sawDeltaForMessage: false,
        enqueuedCount: 0,
        finished: false,
      };
      latencyRef.current = {
        streamId,
        turnStartedAt: Date.now(),
      };
    },
    [stop, warmUpAudioContext],
  );

  const pushStreamingDelta = useCallback(
    (turnId: string, delta: string) => {
      const active = streamingRef.current;
      if (!active || active.turnId !== turnId || active.finished || !delta) return;
      if (latencyRef.current && latencyRef.current.streamId === active.streamId && !latencyRef.current.firstDeltaAt) {
        latencyRef.current.firstDeltaAt = Date.now();
      }
      active.sawDeltaForMessage = true;
      const sentences = active.chunker.push(delta);
      enqueueSentences(sentences);
    },
    [enqueueSentences],
  );

  const finishStreamingTurn = useCallback(
    (turnId: string) => {
      const active = streamingRef.current;
      if (!active || active.turnId !== turnId || active.finished) return;
      active.finished = true;
      const tail = active.chunker.flush();
      enqueueSentences(tail);
      const count = active.enqueuedCount;
      const sid = active.streamId;
      streamingRef.current = null;
      if (count > 0 && typeof window.motusSeed?.homePersonalSpeakFinish === 'function') {
        void window.motusSeed.homePersonalSpeakFinish(sid).catch(() => undefined);
      }
    },
    [enqueueSentences],
  );

  const commitStreamingMessage = useCallback(
    (turnId: string, fullText: string, stopReason?: string) => {
      const active = streamingRef.current;
      if (!active || active.turnId !== turnId || active.finished) return;
      if (!active.sawDeltaForMessage && fullText.trim()) {
        enqueueSentences(active.chunker.push(fullText));
      }
      enqueueSentences(active.chunker.flush());
      active.sawDeltaForMessage = false;
      if (stopReason === 'toolUse') {
        active.chunker.resetTurnState();
      } else {
        finishStreamingTurn(turnId);
      }
    },
    [enqueueSentences, finishStreamingTurn],
  );

  const speak = useCallback(
    async (text: string, turnId: string, options?: { manual?: boolean; voice?: string }) => {
      const clean = text.trim();
      if (!clean || typeof window.motusSeed?.homePersonalSpeak !== 'function') return;
      stop();
      warmUpAudioContext();
      const streamId = newStreamId();
      activeStreamIdRef.current = streamId;
      manualRequestRef.current = Boolean(options?.manual);
      streamEndedRef.current = false;
      latencyRef.current = {
        streamId,
        turnStartedAt: Date.now(),
        firstEnqueueAt: Date.now(),
        firstClauseChars: Array.from(clean).length,
      };
      setState('loading');
      setActiveTurnId(turnId);
      try {
        const res = await window.motusSeed.homePersonalSpeak({
          streamId,
          text: clean,
          ...(options?.voice ? { voice: options.voice } : {}),
        });
        if (activeStreamIdRef.current === streamId && res.streamId) {
          activeStreamIdRef.current = res.streamId;
        }
      } catch (err) {
        if (activeStreamIdRef.current === streamId) {
          activeStreamIdRef.current = null;
          setState('idle');
          setActiveTurnId(null);
        }
        if (options?.manual) {
          toast.error(err instanceof Error ? err.message : '暂时无法播报语音');
        }
      }
    },
    [stop, warmUpAudioContext],
  );

  return {
    voiceReplyEnabled,
    setVoiceReplyEnabled,
    state,
    activeTurnId,
    analyserRef,
    beginStreamingTurn,
    pushStreamingDelta,
    commitStreamingMessage,
    finishStreamingTurn,
    speak,
    stop,
  };
}

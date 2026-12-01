import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { userFacingErrorMessage } from '../../lib/errors';

export type WorkbenchVoiceState = 'idle' | 'starting' | 'listening' | 'transcribing';

export function appendVoiceTranscript(current: string, transcript: string): string {
  const next = transcript.trim();
  if (!next) return current;
  if (!current.trim()) return next;
  const trimmedEnd = current.replace(/[ \t]+$/, '');
  const needsSpace =
    /[A-Za-z0-9.,!?:;)]$/.test(trimmedEnd) && /^[A-Za-z0-9]/.test(next);
  return `${trimmedEnd}${needsSpace ? ' ' : current.endsWith('\n') ? '' : ' '}${next}`;
}

export function formatVoiceDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function useWorkbenchVoice({
  onTranscript,
}: {
  onTranscript: (text: string) => void;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<WorkbenchVoiceState>('idle');
  const [durationSec, setDurationSec] = useState(0);
  const stateRef = useRef<WorkbenchVoiceState>('idle');
  const opSeqRef = useRef(0);
  const sessionIdRef = useRef<string | null>(null);
  const levelRef = useRef(0);
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;

  const updateState = useCallback((next: WorkbenchVoiceState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.motusSeed?.subscribe) return;
    return window.motusSeed.subscribe((event) => {
      if (event.type === 'workbench.voice_level' && event.sessionId === sessionIdRef.current) {
        levelRef.current = event.level;
      }
    });
  }, []);

  useEffect(() => {
    if (state !== 'listening') {
      if (state === 'idle') setDurationSec(0);
      return;
    }
    setDurationSec(0);
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      setDurationSec(Math.floor((Date.now() - startedAt) / 1000));
    }, 250);
    return () => window.clearInterval(timer);
  }, [state]);

  useEffect(() => {
    return () => {
      const sid = sessionIdRef.current;
      sessionIdRef.current = null;
      if (sid || stateRef.current !== 'idle') {
        void window.motusSeed?.workbenchVoiceCancel?.(sid ?? undefined).catch(() => undefined);
      }
    };
  }, []);

  const start = useCallback(async () => {
    if (stateRef.current !== 'idle') return;
    const api = window.motusSeed?.workbenchVoiceStart;
    if (!api) {
      toast.error(t('workbench.voice.unsupported', '当前环境不支持语音输入'));
      return;
    }
    const opSeq = ++opSeqRef.current;
    levelRef.current = 0;
    updateState('starting');
    try {
      const res = await api();
      if (opSeqRef.current !== opSeq) {
        void window.motusSeed?.workbenchVoiceCancel?.(res.sessionId).catch(() => undefined);
        return;
      }
      sessionIdRef.current = res.sessionId;
      updateState('listening');
    } catch (error) {
      if (opSeqRef.current !== opSeq) return;
      sessionIdRef.current = null;
      levelRef.current = 0;
      updateState('idle');
      toast.error(userFacingErrorMessage(error));
    }
  }, [t, updateState]);

  const stop = useCallback(async () => {
    const sid = sessionIdRef.current;
    if (stateRef.current !== 'listening' || !sid) return;
    const api = window.motusSeed?.workbenchVoiceStop;
    if (!api) return;
    const opSeq = ++opSeqRef.current;
    updateState('transcribing');
    levelRef.current = 0;
    try {
      const result = await api(sid);
      if (opSeqRef.current !== opSeq) return;
      sessionIdRef.current = null;
      updateState('idle');
      const text = result.text.trim();
      if (text) {
        onTranscriptRef.current(text);
      } else {
        toast.info(t('workbench.voice.noSpeech', '未识别到清晰语音，请重试'));
      }
    } catch (error) {
      if (opSeqRef.current !== opSeq) return;
      sessionIdRef.current = null;
      updateState('idle');
      toast.error(userFacingErrorMessage(error));
    }
  }, [t, updateState]);

  const cancel = useCallback(async () => {
    if (stateRef.current === 'idle') return;
    opSeqRef.current += 1;
    const sid = sessionIdRef.current;
    sessionIdRef.current = null;
    levelRef.current = 0;
    updateState('idle');
    await window.motusSeed?.workbenchVoiceCancel?.(sid ?? undefined).catch(() => undefined);
  }, [updateState]);

  const toggle = useCallback(() => {
    if (stateRef.current === 'idle') {
      void start();
    } else if (stateRef.current === 'listening') {
      void stop();
    } else if (stateRef.current === 'starting') {
      void cancel();
    }
  }, [cancel, start, stop]);

  return {
    state,
    durationSec,
    levelRef,
    start,
    stop,
    cancel,
    toggle,
  };
}

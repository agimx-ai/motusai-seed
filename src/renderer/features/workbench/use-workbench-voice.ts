import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { userFacingErrorMessage } from '../../lib/errors';

export type WorkbenchVoiceState = 'idle' | 'starting' | 'listening' | 'transcribing';

export function needsVoiceWordSpace(before: string, after: string): boolean {
  const left = before.replace(/[ \t]+$/, '');
  const right = after.trimStart();
  if (!left || !right) return false;
  return /[A-Za-z0-9.,!?:;)]$/.test(left) && /^[A-Za-z0-9]/.test(right);
}

export function appendVoiceTranscript(current: string, transcript: string): string {
  const next = transcript.trim();
  if (!next) return current;
  if (!current.trim()) return next;
  const trimmedEnd = current.replace(/[ \t]+$/, '');
  const space = needsVoiceWordSpace(trimmedEnd, next) ? ' ' : '';
  return `${trimmedEnd}${space}${next}`;
}

export function replaceTextRangeWithVoice(
  current: string,
  start: number,
  end: number,
  insertion: string,
): { value: string; nextStart: number; nextEnd: number } {
  const safeStart = Math.max(0, Math.min(current.length, start));
  const safeEnd = Math.max(safeStart, Math.min(current.length, end));
  const before = current.slice(0, safeStart);
  const after = current.slice(safeEnd);
  const trimmed = insertion.trim();
  if (!trimmed) {
    return { value: before + after, nextStart: safeStart, nextEnd: safeStart };
  }
  const leadSpace = !before.endsWith(' ') && !before.endsWith('\n') && needsVoiceWordSpace(before, trimmed) ? ' ' : '';
  const trailSpace =
    !after.startsWith(' ') && !after.startsWith('\n') && needsVoiceWordSpace(trimmed, after) ? ' ' : '';
  const inserted = `${leadSpace}${trimmed}${trailSpace}`;
  const value = `${before}${inserted}${after}`;
  const nextEnd = safeStart + inserted.length;
  return { value, nextStart: safeStart, nextEnd };
}

export type UseWorkbenchVoiceOptions = {
  /** Called immediately as each finalized sentence arrives during live dictation. */
  onCommitDelta?: (delta: string) => void;
  /** Called once when capture completes with the complete final transcript (e.g. Push-to-Talk). */
  onTranscript?: (text: string) => void;
  /** Whether to show a toast when stopped with no speech recognized (defaults to true). */
  notifyNoSpeech?: boolean;
};

export function useWorkbenchVoice({
  onCommitDelta,
  onTranscript,
  notifyNoSpeech = true,
}: UseWorkbenchVoiceOptions = {}) {
  const { t } = useTranslation();
  const [state, setState] = useState<WorkbenchVoiceState>('idle');
  const [confirmedText, setConfirmedText] = useState('');
  const [interimText, setInterimText] = useState('');
  const [liveText, setLiveText] = useState('');
  const stateRef = useRef<WorkbenchVoiceState>('idle');
  const opSeqRef = useRef(0);
  const sessionIdRef = useRef<string | null>(null);
  const levelRef = useRef(0);
  const committedTextRef = useRef('');
  const onCommitDeltaRef = useRef(onCommitDelta);
  onCommitDeltaRef.current = onCommitDelta;
  const onTranscriptRef = useRef(onTranscript);
  onTranscriptRef.current = onTranscript;
  const notifyNoSpeechRef = useRef(notifyNoSpeech);
  notifyNoSpeechRef.current = notifyNoSpeech;

  const updateState = useCallback((next: WorkbenchVoiceState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const resetTranscriptState = useCallback(() => {
    committedTextRef.current = '';
    setConfirmedText('');
    setInterimText('');
    setLiveText('');
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.motusSeed?.subscribe) return;
    return window.motusSeed.subscribe((event) => {
      if (event.type === 'workbench.voice_level' && event.sessionId === sessionIdRef.current) {
        levelRef.current = event.level;
        return;
      }
      if (event.type === 'workbench.voice_transcript' && event.sessionId === sessionIdRef.current) {
        setConfirmedText(event.confirmedText);
        setInterimText(event.interimText);
        setLiveText(event.text);
        if (event.delta) {
          committedTextRef.current = event.confirmedText;
          onCommitDeltaRef.current?.(event.delta);
        }
      }
    });
  }, []);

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
    resetTranscriptState();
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
      resetTranscriptState();
      updateState('idle');
      toast.error(userFacingErrorMessage(error));
    }
  }, [resetTranscriptState, t, updateState]);

  const stop = useCallback(async (): Promise<string> => {
    const sid = sessionIdRef.current;
    if (stateRef.current !== 'listening' || !sid) return '';
    const api = window.motusSeed?.workbenchVoiceStop;
    if (!api) return '';
    const opSeq = ++opSeqRef.current;
    updateState('transcribing');
    levelRef.current = 0;
    try {
      const result = await api(sid);
      if (opSeqRef.current !== opSeq) return '';
      const finalText = result.text.trim();
      const alreadyCommitted = committedTextRef.current;
      sessionIdRef.current = null;
      resetTranscriptState();
      updateState('idle');

      if (onCommitDeltaRef.current && finalText) {
        let remainder = '';
        if (!alreadyCommitted) {
          remainder = finalText;
        } else if (finalText.startsWith(alreadyCommitted)) {
          remainder = finalText.slice(alreadyCommitted.length).trimStart();
        } else if (finalText !== alreadyCommitted) {
          remainder = finalText;
        }
        if (remainder) {
          onCommitDeltaRef.current(remainder);
        }
      }

      const resolvedText = finalText || alreadyCommitted;
      if (resolvedText) {
        onTranscriptRef.current?.(resolvedText);
      } else if (notifyNoSpeechRef.current) {
        toast.info(t('workbench.voice.noSpeech', '未识别到清晰语音，请重试'));
      }
      return resolvedText;
    } catch (error) {
      if (opSeqRef.current !== opSeq) return '';
      sessionIdRef.current = null;
      resetTranscriptState();
      updateState('idle');
      toast.error(userFacingErrorMessage(error));
      return '';
    }
  }, [resetTranscriptState, t, updateState]);

  const cancel = useCallback(async () => {
    if (stateRef.current === 'idle') return;
    opSeqRef.current += 1;
    const sid = sessionIdRef.current;
    sessionIdRef.current = null;
    levelRef.current = 0;
    resetTranscriptState();
    updateState('idle');
    await window.motusSeed?.workbenchVoiceCancel?.(sid ?? undefined).catch(() => undefined);
  }, [resetTranscriptState, updateState]);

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
    confirmedText,
    interimText,
    liveText,
    levelRef,
    start,
    stop,
    cancel,
    toggle,
  };
}

export function useTextareaVoiceDictation({
  textareaRef,
  valueRef,
  onValueChange,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | HTMLInputElement | null>;
  valueRef: MutableRefObject<string>;
  onValueChange: (next: string) => void;
}) {
  const interimRangeRef = useRef<{ start: number; end: number } | null>(null);
  const onValueChangeRef = useRef(onValueChange);
  onValueChangeRef.current = onValueChange;

  const applyRange = useCallback(
    (text: string, keepAsInterim: boolean) => {
      const current = valueRef.current;
      const el = textareaRef.current;
      const existing = interimRangeRef.current;
      const isFocused = typeof document !== 'undefined' && el !== null && document.activeElement === el;
      const start = existing
        ? existing.start
        : isFocused && typeof el.selectionStart === 'number'
          ? el.selectionStart
          : current.length;
      const end = existing
        ? existing.end
        : isFocused && typeof el.selectionEnd === 'number'
          ? el.selectionEnd
          : start;

      const replaced = replaceTextRangeWithVoice(current, start, end, text);
      if (keepAsInterim && text.trim()) {
        interimRangeRef.current = { start: replaced.nextStart, end: replaced.nextEnd };
      } else {
        interimRangeRef.current = null;
      }
      if (replaced.value !== current) {
        valueRef.current = replaced.value;
        onValueChangeRef.current(replaced.value);
        requestAnimationFrame(() => {
          const node = textareaRef.current;
          if (node && document.activeElement === node) {
            node.setSelectionRange(replaced.nextEnd, replaced.nextEnd);
          }
        });
      }
    },
    [textareaRef, valueRef],
  );

  const voice = useWorkbenchVoice({
    onCommitDelta: (delta) => {
      applyRange(delta, false);
    },
  });

  useEffect(() => {
    if (voice.state !== 'listening' && voice.state !== 'transcribing') {
      if (interimRangeRef.current) {
        applyRange('', false);
      }
      return;
    }
    if (voice.interimText || interimRangeRef.current) {
      applyRange(voice.interimText, Boolean(voice.interimText));
    }
  }, [applyRange, voice.interimText, voice.state]);

  const markManualEdit = useCallback(() => {
    interimRangeRef.current = null;
  }, []);

  return { voice, markManualEdit };
}

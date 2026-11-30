import { ArrowUp, Loader2, Mic, Paperclip, Square, X } from 'lucide-react';
import {
  useEffect,
  useRef,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ModelPicker,
  Tooltip,
  cn,
  useReducedMotion,
  type ModelPickerThinkingLabels,
  type PickerModel,
} from '@motus-ai/seed-sdk/react';
import { WorkbenchVoiceBeam } from '../features/workbench/WorkbenchVoiceBeam';
import {
  appendVoiceTranscript,
  formatVoiceDuration,
  useWorkbenchVoice,
} from '../features/workbench/use-workbench-voice';

export type PromptComposerProps = {
  value: string;
  onChange: (value: string, selectionStart: number) => void;
  onTextareaClick?: (selectionStart: number) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  placeholder?: string;
  ghostSuggestion?: string;
  ghostHintLabel?: string;
  rows?: number;
  disabled?: boolean;
  textareaClassName?: string;
  bodyOverride?: ReactNode;
  onSubmit: (event: FormEvent) => void;
  onPaste?: (event: ClipboardEvent<HTMLFormElement>) => void;
  onDragOver?: (event: DragEvent<HTMLFormElement>) => void;
  onDragLeave?: (event: DragEvent<HTMLFormElement>) => void;
  onDrop?: (event: DragEvent<HTMLFormElement>) => void;
  dragActive?: boolean;
  onAttachClick?: () => void;
  attachLabel?: string;
  attachDisabled?: boolean;
  models?: PickerModel[];
  modelValue?: string;
  onModelChange?: (id: string) => void;
  modelDisabled?: boolean;
  modelPickerSize?: 'sm' | 'md';
  modelAriaLabelPrefix?: string;
  thinkingValue?: string;
  onThinkingChange?: (level: string) => void;
  thinkingLabels?: ModelPickerThinkingLabels;
  rightActions?: ReactNode;
  hideSubmitButton?: boolean;
  submitDisabled?: boolean;
  submitLoading?: boolean;
  streaming?: boolean;
  submitLabel?: string;
  stopLabel?: string;
  hiddenInputs?: ReactNode;
  headerSlot?: ReactNode;
  overlaySlot?: ReactNode;
  wrapSurface?: (node: ReactNode) => ReactNode;
  compact?: boolean;
  className?: string;
  voiceEnabled?: boolean;
  voiceDisabled?: boolean;
  voiceShortcutLabel?: string;
  voiceTriggerSeq?: number;
  voiceResetKey?: string;
  resolvedTheme?: 'light' | 'dark';
  onVoiceTranscript?: (transcript: string) => void;
};

/**
 * Reusable AI prompt composer aligned 1:1 with the RareUI ModelPicker demo container:
 * rounded-[22px] crisp surface, Paperclip attach trigger, adjacent ModelPicker pill,
 * built-in voice dictation beam & trigger, and monochrome circular send/stop button.
 */
export function PromptComposer({
  value,
  onChange,
  onTextareaClick,
  onKeyDown,
  textareaRef,
  placeholder,
  ghostSuggestion,
  ghostHintLabel = 'Tab',
  rows = 2,
  disabled = false,
  textareaClassName,
  bodyOverride,
  onSubmit,
  onPaste,
  onDragOver,
  onDragLeave,
  onDrop,
  dragActive = false,
  onAttachClick,
  attachLabel = '添加附件',
  attachDisabled = false,
  models,
  modelValue,
  onModelChange,
  modelDisabled = false,
  modelPickerSize = 'md',
  modelAriaLabelPrefix,
  thinkingValue,
  onThinkingChange,
  thinkingLabels,
  rightActions,
  hideSubmitButton = false,
  submitDisabled = false,
  submitLoading = false,
  streaming = false,
  submitLabel = '发送',
  stopLabel = '停止',
  hiddenInputs,
  headerSlot,
  overlaySlot,
  wrapSurface,
  compact = false,
  className,
  voiceEnabled = true,
  voiceDisabled = false,
  voiceShortcutLabel,
  voiceTriggerSeq = 0,
  voiceResetKey,
  resolvedTheme = 'light',
  onVoiceTranscript,
}: PromptComposerProps) {
  const reducedMotion = useReducedMotion();
  const internalTextareaRef = useRef<HTMLTextAreaElement>(null);
  const resolvedTextareaRef = textareaRef ?? internalTextareaRef;
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onVoiceTranscriptRef = useRef(onVoiceTranscript);
  onVoiceTranscriptRef.current = onVoiceTranscript;

  const voice = useWorkbenchVoice({
    onTranscript: (text) => {
      if (onVoiceTranscriptRef.current) {
        onVoiceTranscriptRef.current(text);
      } else {
        const nextValue = appendVoiceTranscript(valueRef.current, text);
        onChangeRef.current(nextValue, nextValue.length);
      }
      requestAnimationFrame(() => {
        const el = resolvedTextareaRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      });
    },
  });

  const isVoiceListening = voiceEnabled && (voice.state === 'starting' || voice.state === 'listening');
  const isVoiceTranscribing = voiceEnabled && voice.state === 'transcribing';
  const isVoiceMode = isVoiceListening || isVoiceTranscribing;

  const lastVoiceResetKeyRef = useRef(voiceResetKey);
  useEffect(() => {
    if (voiceResetKey === lastVoiceResetKeyRef.current) return;
    lastVoiceResetKeyRef.current = voiceResetKey;
    if (voiceEnabled) {
      void voice.cancel();
    }
  }, [voice, voiceEnabled, voiceResetKey]);

  useEffect(() => {
    if (!voiceEnabled && voice.state !== 'idle') {
      void voice.cancel();
    }
  }, [voice, voiceEnabled]);

  const lastVoiceTriggerRef = useRef(voiceTriggerSeq);
  useEffect(() => {
    if (voiceTriggerSeq === lastVoiceTriggerRef.current) return;
    lastVoiceTriggerRef.current = voiceTriggerSeq;
    if (!voiceEnabled || disabled || voiceDisabled || streaming || submitLoading) return;
    voice.toggle();
  }, [disabled, streaming, submitLoading, voice, voiceDisabled, voiceEnabled, voiceTriggerSeq]);

  useEffect(() => {
    if (!isVoiceListening) return;
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        void voice.cancel();
      }
    };
    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => window.removeEventListener('keydown', handleWindowKeyDown, true);
  }, [isVoiceListening, voice]);

  const trimmedGhost = ghostSuggestion?.trim() ?? '';
  const showGhostSuggestion = Boolean(trimmedGhost && !value && !disabled && !isVoiceMode);

  const formContent = (
    <form
      onSubmit={onSubmit}
      onPaste={onPaste}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn('relative flex flex-col', compact ? 'p-2' : 'p-2')}
    >
      {hiddenInputs}

      {headerSlot}

      {isVoiceMode ? (
        <div
          className={cn(
            'flex items-center justify-between gap-2 px-2.5',
            compact ? 'min-h-[28px] pt-1.5 pb-2.5' : 'min-h-[68px] pt-2 pb-3.5',
          )}
        >
          <span
            className={cn(
              'truncate text-black/55 dark:text-white/55',
              compact ? 'text-[13px]' : 'text-[14px] font-normal',
            )}
          >
            {isVoiceTranscribing
              ? '正在识别语音…'
              : voice.state === 'starting'
                ? '正在打开麦克风…'
                : 'Listening...'}
          </span>
          <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-black/45 dark:text-white/45">
            {formatVoiceDuration(voice.durationSec)}
          </span>
        </div>
      ) : bodyOverride ? (
        bodyOverride
      ) : (
        <div className="grid w-full [&>*]:col-start-1 [&>*]:row-start-1">
          <textarea
            ref={resolvedTextareaRef}
            rows={rows}
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value, event.target.selectionStart ?? event.target.value.length)}
            onClick={(event) => {
              const el = event.currentTarget;
              onTextareaClick?.(el.selectionStart ?? el.value.length);
            }}
            onKeyDown={onKeyDown}
            placeholder={showGhostSuggestion ? '' : placeholder}
            className={cn(
              'block w-full resize-none bg-transparent font-normal text-black/[0.84] placeholder:text-black/38 focus:outline-none disabled:opacity-50 dark:text-white/[0.90] dark:placeholder:text-white/38',
              compact
                ? 'max-h-28 px-2.5 pt-1.5 pb-2.5 text-[13.5px] leading-5'
                : 'px-2.5 pt-2 pb-3.5 text-[14px] leading-[1.55]',
              textareaClassName,
            )}
          />
          {showGhostSuggestion && (
            <div
              data-slot="prompt-composer-ghost"
              aria-hidden="true"
              className={cn(
                'pointer-events-none select-none overflow-hidden font-normal text-black/38 dark:text-white/38',
                compact
                  ? 'max-h-28 px-2.5 pt-1.5 pb-2.5 text-[13.5px] leading-5'
                  : 'px-2.5 pt-2 pb-3.5 text-[14px] leading-[1.55]',
                textareaClassName,
              )}
            >
              <span className="line-clamp-2 break-words">
                <span>{trimmedGhost}</span>
                <kbd className="ml-1.5 inline-flex align-baseline rounded-[5px] border border-black/[0.12] bg-black/[0.04] px-1.5 py-[1px] font-sans text-[10px] font-medium leading-[14px] text-black/48 dark:border-white/[0.14] dark:bg-white/[0.07] dark:text-white/50">
                  {ghostHintLabel}
                </kbd>
              </span>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-1">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {onAttachClick && (
            <Tooltip content={attachLabel}>
              <button
                type="button"
                onClick={onAttachClick}
                disabled={attachDisabled || isVoiceMode}
                aria-label={attachLabel}
                className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-black/45 transition-colors hover:bg-black/[0.05] hover:text-black/75 disabled:pointer-events-none disabled:opacity-40 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80"
              >
                <Paperclip className="size-4" strokeWidth={1.85} />
              </button>
            </Tooltip>
          )}
          {models && models.length > 0 && (
            <ModelPicker
              models={models}
              value={modelValue}
              onChange={onModelChange}
              disabled={modelDisabled || isVoiceMode}
              size={modelPickerSize}
              triggerClassName="h-7"
              ariaLabelPrefix={modelAriaLabelPrefix}
              thinkingValue={thinkingValue}
              onThinkingChange={onThinkingChange}
              thinkingLabels={thinkingLabels}
            />
          )}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {isVoiceMode ? (
            <>
              <Tooltip content="完成语音输入" shortcut={voiceShortcutLabel}>
                <button
                  type="button"
                  disabled={isVoiceTranscribing || voice.state === 'starting'}
                  onClick={() => void voice.stop()}
                  aria-label="完成语音输入"
                  className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-black text-white transition-opacity hover:opacity-85 disabled:opacity-50 dark:bg-white dark:text-black"
                >
                  {isVoiceTranscribing || voice.state === 'starting' ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Mic className="size-3.5" strokeWidth={2} />
                  )}
                </button>
              </Tooltip>
              <Tooltip content="取消语音输入" shortcut="Esc">
                <button
                  type="button"
                  onClick={() => void voice.cancel()}
                  aria-label="取消语音输入"
                  className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-black/45 transition-colors hover:bg-black/[0.05] hover:text-black/75 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80"
                >
                  <X className="size-3.5" strokeWidth={2} />
                </button>
              </Tooltip>
            </>
          ) : (
            <>
              {rightActions}

              {voiceEnabled && !streaming && !submitLoading && (
                <Tooltip content="语音输入" shortcut={voiceShortcutLabel}>
                  <button
                    type="button"
                    disabled={disabled || voiceDisabled}
                    onClick={() => void voice.start()}
                    aria-label="语音输入"
                    className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-black/45 transition-colors hover:bg-black/[0.05] hover:text-black/75 disabled:pointer-events-none disabled:opacity-40 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80"
                  >
                    <Mic className="size-4" strokeWidth={1.85} />
                  </button>
                </Tooltip>
              )}

              {!hideSubmitButton && (
                <Tooltip content={!streaming && submitDisabled ? undefined : (streaming ? stopLabel : submitLabel)}>
                  <button
                    type="submit"
                    disabled={!streaming && submitDisabled}
                    aria-label={streaming ? stopLabel : submitLabel}
                    className={cn(
                      'grid size-7 shrink-0 place-items-center rounded-full bg-black text-white transition-opacity dark:bg-white dark:text-black',
                      !streaming && submitDisabled ? 'cursor-not-allowed opacity-30' : 'cursor-pointer hover:opacity-85',
                    )}
                  >
                    {streaming ? (
                      <Square className="size-2.5 fill-current" strokeWidth={0} />
                    ) : submitLoading ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <ArrowUp className="size-3.5" strokeWidth={2.2} />
                    )}
                  </button>
                </Tooltip>
              )}
            </>
          )}
        </div>
      </div>
    </form>
  );

  const wrappedForm = wrapSurface ? wrapSurface(formContent) : formContent;
  const surfaceRadiusClass = compact ? 'rounded-[14px]' : 'rounded-[22px]';
  const surfaceBody = voiceEnabled ? (
    <WorkbenchVoiceBeam
      active={isVoiceListening}
      processing={isVoiceTranscribing}
      levelRef={voice.levelRef}
      theme={resolvedTheme}
      reducedMotion={reducedMotion}
      roundedClassName={surfaceRadiusClass}
      type="default"
    >
      {wrappedForm}
    </WorkbenchVoiceBeam>
  ) : (
    wrappedForm
  );

  const surfaceShell = (
    <div
      className={cn(
        'relative border bg-white transition-colors dark:bg-[#1a1a1a]',
        surfaceRadiusClass,
        compact
          ? 'shadow-[0_2px_10px_-4px_rgba(10,10,12,0.08)] dark:shadow-[0_4px_14px_-4px_rgba(0,0,0,0.45)]'
          : 'shadow-[0_8px_30px_-12px_rgba(0,0,0,0.12)] dark:shadow-[0_12px_36px_-12px_rgba(0,0,0,0.55)]',
        dragActive
          ? 'border-[#007aff]/50 bg-[#007aff]/[0.02] dark:border-[#0a84ff]/55'
          : 'border-black/[0.08] focus-within:border-black/[0.15] dark:border-white/[0.08] dark:focus-within:border-white/[0.16]',
      )}
    >
      {surfaceBody}
    </div>
  );

  return (
    <div data-slot="prompt-composer" className={cn('relative w-full', className)}>
      {overlaySlot}
      {surfaceShell}
    </div>
  );
}

export default PromptComposer;

import { ArrowUp, Loader2, Paperclip, Square } from 'lucide-react';
import type {
  ClipboardEvent,
  DragEvent,
  FormEvent,
  KeyboardEvent,
  ReactNode,
  RefObject,
} from 'react';
import { Tooltip, cn } from '@motus-ai/seed-sdk/react';
import { ModelPicker, type PickerModel } from './ModelPicker';

export type PromptComposerProps = {
  value: string;
  onChange: (value: string, selectionStart: number) => void;
  onTextareaClick?: (selectionStart: number) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  placeholder?: string;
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
};

/**
 * Reusable AI prompt composer aligned 1:1 with the RareUI ModelPicker demo container:
 * rounded-[22px] crisp surface, Paperclip attach trigger, adjacent ModelPicker pill,
 * and monochrome circular send/stop button.
 */
export function PromptComposer({
  value,
  onChange,
  onTextareaClick,
  onKeyDown,
  textareaRef,
  placeholder,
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
}: PromptComposerProps) {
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

      {bodyOverride ? (
        bodyOverride
      ) : (
        <textarea
          ref={textareaRef}
          rows={rows}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value, event.target.selectionStart ?? event.target.value.length)}
          onClick={(event) => {
            const el = event.currentTarget;
            onTextareaClick?.(el.selectionStart ?? el.value.length);
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className={cn(
            'block w-full resize-none bg-transparent text-black/90 placeholder:text-black/35 focus:outline-none disabled:opacity-50 dark:text-white/90 dark:placeholder:text-white/35',
            compact
              ? 'max-h-28 px-2.5 pt-1.5 pb-2.5 text-[13.5px] leading-5'
              : 'px-2.5 pt-2 pb-4 text-[15px] leading-relaxed',
            textareaClassName,
          )}
        />
      )}

      <div className="flex items-center gap-1">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {onAttachClick && (
            <Tooltip content={attachLabel}>
              <button
                type="button"
                onClick={onAttachClick}
                disabled={attachDisabled}
                aria-label={attachLabel}
                className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-black/45 transition-colors hover:bg-black/[0.05] hover:text-black/75 disabled:pointer-events-none disabled:opacity-40 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80"
              >
                <Paperclip className="size-4" strokeWidth={2} />
              </button>
            </Tooltip>
          )}
          {models && models.length > 0 && (
            <ModelPicker
              models={models}
              value={modelValue}
              onChange={onModelChange}
              disabled={modelDisabled}
              size={modelPickerSize}
              ariaLabelPrefix={modelAriaLabelPrefix}
            />
          )}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {rightActions}

          {!hideSubmitButton && (
            <button
              type="submit"
              disabled={!streaming && submitDisabled}
              title={streaming ? stopLabel : submitLabel}
              aria-label={streaming ? stopLabel : submitLabel}
              className={cn(
                'grid size-8 shrink-0 place-items-center rounded-full bg-black text-white transition-opacity dark:bg-white dark:text-black',
                !streaming && submitDisabled ? 'cursor-not-allowed opacity-30' : 'cursor-pointer hover:opacity-85',
              )}
            >
              {streaming ? (
                <Square className="size-3 fill-current" strokeWidth={0} />
              ) : submitLoading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <ArrowUp className="size-4" strokeWidth={2} />
              )}
            </button>
          )}
        </div>
      </div>
    </form>
  );

  const surfaceShell = (
    <div
      className={cn(
        'relative rounded-[22px] border bg-white shadow-[0_8px_30px_-12px_rgba(0,0,0,0.12)] transition-colors dark:bg-[#1a1a1a] dark:shadow-[0_12px_36px_-12px_rgba(0,0,0,0.55)]',
        dragActive
          ? 'border-[#007aff]/50 bg-[#007aff]/[0.02] dark:border-[#0a84ff]/55'
          : 'border-black/[0.08] focus-within:border-black/[0.15] dark:border-white/[0.08] dark:focus-within:border-white/[0.16]',
      )}
    >
      {wrapSurface ? wrapSurface(formContent) : formContent}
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

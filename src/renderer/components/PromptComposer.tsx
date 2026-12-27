import { ArrowUp, Loader2, Maximize2, Mic, Minimize2, Paperclip, Square } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type SubmitEvent,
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
import type { InlinePromptEntity } from '../features/workbench/workbench-mentions';
import { WorkbenchVoiceBeam } from '../features/workbench/WorkbenchVoiceBeam';
import {
  appendVoiceTranscript,
  useWorkbenchVoice,
} from '../features/workbench/use-workbench-voice';
import {
  PromptRichEditor,
  type PromptRichEditorHandle,
  type PromptRichMentionMatch,
} from './PromptRichEditor';

export type { PromptRichEditorHandle, PromptRichMentionMatch };

const EXPAND_HEIGHT_TRANSITION = 'height 260ms cubic-bezier(0.22, 1, 0.36, 1)';
export const MIN_READABLE_MODEL_LABEL_PX = 32;
export const MODEL_PICKER_ICON_ONLY_HYSTERESIS = 6;

function getExpandedTargetHeight(compact: boolean, expandedMaxHeight?: number): number {
  const viewportHeight = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 900;
  const defaultCap = compact ? 380 : 520;
  const cap = expandedMaxHeight !== undefined ? Math.min(defaultCap, expandedMaxHeight) : defaultCap;
  return Math.round(Math.min(viewportHeight * (compact ? 0.52 : 0.64), cap));
}

export type PromptComposerProps = {
  value: string;
  onChange: (value: string) => void;
  onMentionMatch?: (match: PromptRichMentionMatch | null) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  editorRef?: RefObject<PromptRichEditorHandle | null>;
  getEntityTooltip?: (kind: InlinePromptEntity['kind'], id: string) => string | undefined;
  placeholder?: string;
  ghostSuggestion?: string;
  ghostHintLabel?: string;
  disabled?: boolean;
  textareaClassName?: string;
  maxHeight?: number;
  expandedMaxHeight?: number;
  variant?: 'card' | 'embedded';
  expandable?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  onExpandTransitionEnd?: (expanded: boolean) => void;
  expandLabel?: string;
  collapseLabel?: string;
  bodyOverride?: ReactNode;
  onSubmit: (event: SubmitEvent<HTMLFormElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLFormElement>) => void;
  onDragOver?: (event: DragEvent<HTMLFormElement>) => void;
  onDragLeave?: (event: DragEvent<HTMLFormElement>) => void;
  onDrop?: (event: DragEvent<HTMLFormElement>) => void;
  dragActive?: boolean;
  onAttachClick?: () => void;
  attachLabel?: string;
  attachDisabled?: boolean;
  leftActions?: ReactNode;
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
  allowSubmitWhileStreaming?: boolean;
  onStop?: () => void;
  submitLabel?: string;
  streamingSubmitLabel?: string;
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
};

/**
 * Reusable AI prompt composer aligned 1:1 with the RareUI ModelPicker demo container:
 * rounded-[22px] crisp surface, Paperclip attach trigger, adjacent ModelPicker pill,
 * built-in voice dictation beam & trigger, and monochrome circular send/stop button.
 */
export function PromptComposer({
  value,
  onChange,
  onMentionMatch,
  onKeyDown,
  editorRef,
  getEntityTooltip,
  placeholder,
  ghostSuggestion,
  ghostHintLabel = 'Tab',
  disabled = false,
  textareaClassName,
  maxHeight,
  expandedMaxHeight,
  variant = 'card',
  expandable = true,
  expanded,
  onExpandedChange,
  onExpandTransitionEnd,
  expandLabel,
  collapseLabel,
  bodyOverride,
  onSubmit,
  onPaste,
  onDragOver,
  onDragLeave,
  onDrop,
  dragActive = false,
  onAttachClick,
  attachLabel,
  attachDisabled = false,
  leftActions,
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
  allowSubmitWhileStreaming = false,
  onStop,
  submitLabel,
  streamingSubmitLabel,
  stopLabel,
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
}: PromptComposerProps) {
  const reducedMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const internalEditorRef = useRef<PromptRichEditorHandle>(null);
  const resolvedEditorRef = editorRef ?? internalEditorRef;
  const placeholderSizerRef = useRef<HTMLDivElement>(null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const pendingSubmitAfterVoiceRef = useRef(false);

  const voice = useWorkbenchVoice({
    onCommitDelta: (delta) => {
      const inserted = resolvedEditorRef.current?.insertVoiceText(delta);
      if (inserted === null || inserted === undefined) {
        onChangeRef.current(appendVoiceTranscript(valueRef.current, delta));
      }
    },
  });

  const { t } = useTranslation();
  const resolvedExpandLabel = expandLabel ?? t('workbench.composer.expand', '展开输入框');
  const resolvedCollapseLabel = collapseLabel ?? t('workbench.composer.collapse', '收起输入框');
  const resolvedAttachLabel = attachLabel ?? t('workbench.composer.attach', '添加附件');
  const resolvedSubmitLabel = submitLabel ?? t('workbench.builder.send', '发送');
  const resolvedStopLabel = stopLabel ?? t('workbench.builder.stop', '停止');
  const isVoiceListening = voiceEnabled && (voice.state === 'starting' || voice.state === 'listening');
  const isVoiceTranscribing = voiceEnabled && voice.state === 'transcribing';
  const voiceInterimText = voiceEnabled ? voice.interimText : '';
  const hasVisibleContent = Boolean(value || voiceInterimText);

  const [innerExpanded, setInnerExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [modelIconOnly, setModelIconOnly] = useState(false);
  const leftSlotRef = useRef<HTMLDivElement>(null);
  const attachBtnRef = useRef<HTMLButtonElement>(null);
  const leftActionsRef = useRef<HTMLDivElement>(null);
  const modelMinWidthRef = useRef<number | null>(null);
  const isExpanded = expandable ? (expanded ?? innerExpanded) : false;
  const resolvedMaxHeight = maxHeight ?? (compact ? 160 : 220);
  const showExpandToggle = expandable && !bodyOverride && (isExpanded || isOverflowing);
  const trimmedGhost = ghostSuggestion?.trim() ?? '';
  const showGhostSuggestion = Boolean(trimmedGhost && !hasVisibleContent && !disabled && !isVoiceListening);
  const hasHeaderSlot = Boolean(headerSlot);
  const showPlaceholderSizer = Boolean(!hasVisibleContent && !showGhostSuggestion && placeholder && !bodyOverride);
  const textareaMetricClassName = cn(
    compact
      ? hasHeaderSlot
        ? 'min-h-[48px] pt-1 pb-2 text-[13.5px] leading-5'
        : 'min-h-[56px] pt-1.5 pb-2 text-[13.5px] leading-5'
      : hasHeaderSlot
        ? 'min-h-[52px] pt-1.5 pb-2.5 text-[14px] leading-[1.55]'
        : 'min-h-[64px] pt-2 pb-2.5 text-[14px] leading-[1.55]',
    textareaClassName,
  );

  const prevExpandedRef = useRef(isExpanded);
  const prevValueRef = useRef(value);
  const isHeightTransitioningRef = useRef(false);
  const heightTransitionCleanupRef = useRef<(() => void) | null>(null);
  const lastObservedWidthRef = useRef<number | null>(null);
  const onExpandTransitionEndRef = useRef(onExpandTransitionEnd);
  onExpandTransitionEndRef.current = onExpandTransitionEnd;

  const cancelActiveHeightTransition = useCallback((el?: HTMLElement | null) => {
    heightTransitionCleanupRef.current?.();
    heightTransitionCleanupRef.current = null;
    isHeightTransitioningRef.current = false;
    if (el) {
      el.style.transition = '';
    }
  }, []);

  const startHeightTransition = useCallback(
    (el: HTMLElement, fromHeight: number, toHeight: number, onFinish: () => void) => {
      cancelActiveHeightTransition(el);
      el.style.transition = 'none';
      el.style.height = `${fromHeight}px`;
      void el.offsetHeight;
      el.style.transition = EXPAND_HEIGHT_TRANSITION;
      el.style.height = `${toHeight}px`;
      isHeightTransitioningRef.current = true;

      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        el.removeEventListener('transitionend', handleTransitionEnd);
        if (timerId !== undefined) {
          clearTimeout(timerId);
          timerId = undefined;
        }
      };
      const finalize = () => {
        if (settled) return;
        settled = true;
        cleanup();
        heightTransitionCleanupRef.current = null;
        isHeightTransitioningRef.current = false;
        el.style.transition = '';
        onFinish();
      };
      const handleTransitionEnd = (event: TransitionEvent) => {
        if (event.target === el && event.propertyName === 'height') {
          finalize();
        }
      };
      el.addEventListener('transitionend', handleTransitionEnd);
      timerId = setTimeout(finalize, 300);
      heightTransitionCleanupRef.current = () => {
        if (settled) return;
        settled = true;
        cleanup();
      };
    },
    [cancelActiveHeightTransition],
  );

  const setExpandedState = useCallback(
    (next: boolean) => {
      if (expanded === undefined) {
        setInnerExpanded(next);
      }
      onExpandedChange?.(next);
    },
    [expanded, onExpandedChange],
  );

  useEffect(() => () => heightTransitionCleanupRef.current?.(), []);

  const hasModels = Boolean(models && models.length > 0);
  const activePickerModel = models?.find((m) => m.id === modelValue) ?? models?.[0];
  const hasThinkingBadge = Boolean(
    onThinkingChange && activePickerModel && (activePickerModel.thinkingLevels?.length ?? 0) > 1,
  );
  const hasAttachAction = Boolean(onAttachClick);
  const hasLeftActions = Boolean(leftActions);
  const modelDisplayKey = `${activePickerModel?.id ?? ''}:${activePickerModel?.name ?? ''}:${thinkingValue ?? ''}:${hasThinkingBadge ? '1' : '0'}:${modelPickerSize}:${compact ? '1' : '0'}`;

  useLayoutEffect(() => {
    modelMinWidthRef.current = null;
    setModelIconOnly(false);
  }, [modelDisplayKey]);

  useLayoutEffect(() => {
    const leftSlotEl = leftSlotRef.current;
    if (!hasModels || !leftSlotEl) {
      modelMinWidthRef.current = null;
      setModelIconOnly(false);
      return;
    }
    const measure = () => {
      const slotWidth = leftSlotEl.getBoundingClientRect().width;
      if (slotWidth <= 0) return;
      const attachWidth = attachBtnRef.current
        ? attachBtnRef.current.getBoundingClientRect().width + 4
        : 0;
      const leftActionsWidth = leftActionsRef.current
        ? leftActionsRef.current.getBoundingClientRect().width + 4
        : 0;
      const availableForModel = Math.floor(slotWidth - attachWidth - leftActionsWidth);

      const triggerEl = leftSlotEl.querySelector<HTMLElement>('[data-slot="model-picker"] button');
      if (triggerEl && triggerEl.getAttribute('data-icon-only') !== 'true') {
        const labelEl = triggerEl.querySelector<HTMLElement>('[data-slot="model-picker-label"]');
        const triggerRenderedWidth = Math.max(triggerEl.getBoundingClientRect().width, triggerEl.scrollWidth);
        const currentLabelWidth = labelEl ? labelEl.clientWidth : 0;
        const naturalLabelWidth = labelEl ? labelEl.scrollWidth : 0;
        const chromeWidth = Math.max(0, triggerRenderedWidth - currentLabelWidth);
        const measuredMinWidth = Math.ceil(
          chromeWidth + Math.min(naturalLabelWidth, MIN_READABLE_MODEL_LABEL_PX),
        );
        if (measuredMinWidth > 0) {
          modelMinWidthRef.current = measuredMinWidth;
        }
      }

      const requiredWidth = modelMinWidthRef.current;
      if (requiredWidth === null) return;

      setModelIconOnly((prev) =>
        prev
          ? availableForModel < requiredWidth + MODEL_PICKER_ICON_ONLY_HYSTERESIS
          : availableForModel < requiredWidth,
      );
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(leftSlotEl);
    return () => ro.disconnect();
  }, [hasAttachAction, hasLeftActions, hasModels, modelDisplayKey, modelIconOnly]);

  const syncTextareaLayout = useCallback(() => {
    const el = resolvedEditorRef.current?.getElement() ?? null;
    const expandedChanged = prevExpandedRef.current !== isExpanded;
    const valueChanged = prevValueRef.current !== value;
    prevExpandedRef.current = isExpanded;
    prevValueRef.current = value;
    if (!el || bodyOverride) {
      return;
    }

    if (!expandedChanged && !valueChanged && isHeightTransitioningRef.current && !reducedMotion) {
      return;
    }

    const fromHeight =
      expandedChanged && !reducedMotion ? el.getBoundingClientRect().height || el.offsetHeight : 0;

    if (isExpanded) {
      el.style.minHeight = '';
      el.style.overflowY = 'auto';
      const toHeight = getExpandedTargetHeight(compact, expandedMaxHeight);
      if (expandedChanged && !reducedMotion && fromHeight > 0 && Math.abs(toHeight - fromHeight) > 1) {
        setIsOverflowing(hasVisibleContent && el.scrollHeight > toHeight + 1);
        startHeightTransition(el, fromHeight, toHeight, () => {
          setIsOverflowing(hasVisibleContent && el.scrollHeight > el.clientHeight + 1);
          onExpandTransitionEndRef.current?.(true);
        });
      } else if (!isHeightTransitioningRef.current || reducedMotion) {
        cancelActiveHeightTransition(el);
        el.style.height = `${toHeight}px`;
        setIsOverflowing(hasVisibleContent && el.scrollHeight > el.clientHeight + 1);
        if (expandedChanged) {
          onExpandTransitionEndRef.current?.(true);
        }
      }
      return;
    }

    cancelActiveHeightTransition(el);
    const computed = window.getComputedStyle(el);
    const minHeight = Number.parseFloat(computed.minHeight) || 0;

    el.style.transition = 'none';
    el.style.minHeight = '0px';
    el.style.height = '0px';
    const naturalHeight = el.scrollHeight;
    el.style.minHeight = '';

    const placeholderHeight = showPlaceholderSizer
      ? Math.max(placeholderSizerRef.current?.scrollHeight ?? 0, placeholderSizerRef.current?.offsetHeight ?? 0)
      : 0;
    const ghostHeight = showGhostSuggestion
      ? Math.max(ghostRef.current?.scrollHeight ?? 0, ghostRef.current?.offsetHeight ?? 0)
      : 0;
    const measuredHeight = Math.max(naturalHeight, placeholderHeight, ghostHeight);

    if (measuredHeight <= 0) {
      el.style.transition = '';
      el.style.height = '';
      el.style.overflowY = '';
      setIsOverflowing(false);
      if (expandedChanged) {
        onExpandTransitionEndRef.current?.(false);
      }
      return;
    }

    const nextHeight = Math.min(resolvedMaxHeight, Math.max(minHeight, measuredHeight));
    const overflowing = hasVisibleContent && naturalHeight > resolvedMaxHeight;
    setIsOverflowing(overflowing);

    if (expandedChanged && !reducedMotion && fromHeight > 0 && Math.abs(nextHeight - fromHeight) > 1) {
      el.style.overflowY = 'hidden';
      startHeightTransition(el, fromHeight, nextHeight, () => {
        el.style.overflowY = overflowing ? 'auto' : 'hidden';
        onExpandTransitionEndRef.current?.(false);
      });
    } else {
      el.style.transition = '';
      el.style.height = `${nextHeight}px`;
      el.style.overflowY = overflowing ? 'auto' : 'hidden';
      if (expandedChanged) {
        onExpandTransitionEndRef.current?.(false);
      }
    }
  }, [
    bodyOverride,
    cancelActiveHeightTransition,
    compact,
    expandedMaxHeight,
    hasHeaderSlot,
    hasVisibleContent,
    isExpanded,
    placeholder,
    reducedMotion,
    resolvedEditorRef,
    resolvedMaxHeight,
    showGhostSuggestion,
    showPlaceholderSizer,
    startHeightTransition,
    trimmedGhost,
    value,
    voiceInterimText,
  ]);

  useLayoutEffect(() => {
    syncTextareaLayout();
  }, [syncTextareaLayout, showExpandToggle]);

  useEffect(() => {
    if (!isExpanded || typeof window === 'undefined') {
      return;
    }
    const handleWindowResize = () => {
      const el = resolvedEditorRef.current?.getElement() ?? null;
      if (!el || isHeightTransitioningRef.current) return;
      el.style.height = `${getExpandedTargetHeight(compact, expandedMaxHeight)}px`;
      setIsOverflowing(el.scrollHeight > el.clientHeight + 1);
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, [compact, expandedMaxHeight, isExpanded, resolvedEditorRef]);

  useEffect(() => {
    const el = resolvedEditorRef.current?.getElement() ?? null;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      if (isHeightTransitioningRef.current) {
        return;
      }
      const width = entries[0]?.contentRect.width ?? el.clientWidth;
      if (lastObservedWidthRef.current !== null && Math.abs(width - lastObservedWidthRef.current) < 1) {
        return;
      }
      lastObservedWidthRef.current = width;
      syncTextareaLayout();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [resolvedEditorRef, syncTextareaLayout]);

  const stopVoiceAndSubmit = useCallback(() => {
    if (voice.state === 'listening') {
      pendingSubmitAfterVoiceRef.current = true;
      void voice.stop();
      return true;
    }
    if (voice.state === 'transcribing') {
      pendingSubmitAfterVoiceRef.current = true;
      return true;
    }
    if (voice.state === 'starting') {
      void voice.cancel();
    }
    return false;
  }, [voice]);

  useEffect(() => {
    if (voice.state !== 'idle' || !pendingSubmitAfterVoiceRef.current) return;
    pendingSubmitAfterVoiceRef.current = false;
    formRef.current?.requestSubmit();
  }, [voice.state]);

  const handleFormSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    if (voiceEnabled && stopVoiceAndSubmit()) {
      event.preventDefault();
      return;
    }
    onSubmit(event);
    if (isExpanded) {
      setExpandedState(false);
    }
  };

  const lastVoiceResetKeyRef = useRef(voiceResetKey);
  useEffect(() => {
    if (voiceResetKey === lastVoiceResetKeyRef.current) return;
    lastVoiceResetKeyRef.current = voiceResetKey;
    pendingSubmitAfterVoiceRef.current = false;
    if (voiceEnabled) {
      void voice.cancel();
    }
  }, [voice, voiceEnabled, voiceResetKey]);

  useEffect(() => {
    if (!voiceEnabled && voice.state !== 'idle') {
      pendingSubmitAfterVoiceRef.current = false;
      void voice.cancel();
    }
  }, [voice, voiceEnabled]);

  const focusEditorForVoice = useCallback(() => {
    const el = resolvedEditorRef.current?.getElement();
    if (!el || document.activeElement !== el) {
      resolvedEditorRef.current?.focus('end');
    }
  }, [resolvedEditorRef]);

  const lastVoiceTriggerRef = useRef(voiceTriggerSeq);
  useEffect(() => {
    if (voiceTriggerSeq === lastVoiceTriggerRef.current) return;
    lastVoiceTriggerRef.current = voiceTriggerSeq;
    if (!voiceEnabled || disabled || voiceDisabled || streaming || submitLoading) return;
    if (voice.state === 'idle') {
      focusEditorForVoice();
    }
    voice.toggle();
  }, [disabled, focusEditorForVoice, streaming, submitLoading, voice, voiceDisabled, voiceEnabled, voiceTriggerSeq]);

  useEffect(() => {
    if (!isVoiceListening) return;
    const handleWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        pendingSubmitAfterVoiceRef.current = false;
        if (voice.state === 'listening') {
          void voice.stop();
        } else {
          void voice.cancel();
        }
      }
    };
    window.addEventListener('keydown', handleWindowKeyDown, true);
    return () => window.removeEventListener('keydown', handleWindowKeyDown, true);
  }, [isVoiceListening, voice]);

  const isEmbedded = variant === 'embedded';
  const effectiveSubmitDisabled = submitDisabled && !voiceInterimText.trim();

  const formContent = (
    <form
      ref={formRef}
      onSubmit={handleFormSubmit}
      onPaste={onPaste}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={
        isEmbedded
          ? cn('relative flex flex-col px-2.5 py-2 transition-colors', dragActive && 'bg-[#007aff]/[0.05]')
          : cn('relative flex flex-col', compact ? 'p-2' : 'p-2')
      }
    >
      {hiddenInputs}

      {headerSlot}

      {bodyOverride ? (
        bodyOverride
      ) : (
        <div className="relative w-full">
          {showExpandToggle && (
            <div data-slot="prompt-composer-expand" className="absolute top-0 right-0 z-10">
              <Tooltip content={isExpanded ? resolvedCollapseLabel : resolvedExpandLabel}>
                <button
                  type="button"
                  aria-label={isExpanded ? resolvedCollapseLabel : resolvedExpandLabel}
                  aria-expanded={isExpanded}
                  onClick={() => {
                    setExpandedState(!isExpanded);
                    requestAnimationFrame(() => resolvedEditorRef.current?.focus());
                  }}
                  className="grid size-7 cursor-pointer place-items-center rounded-full text-black/45 transition-colors hover:bg-black/[0.05] hover:text-black/75 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80"
                >
                  {isExpanded ? (
                    <Minimize2 className="size-3.5" strokeWidth={2} />
                  ) : (
                    <Maximize2 className="size-3.5" strokeWidth={2} />
                  )}
                </button>
              </Tooltip>
            </div>
          )}
          <div className="grid w-full [&>*]:col-start-1 [&>*]:row-start-1">
            <PromptRichEditor
              ref={resolvedEditorRef}
              value={value}
              voiceInterimText={voiceInterimText}
              disabled={disabled}
              ariaLabel={placeholder}
              onChange={onChange}
              onMentionMatch={onMentionMatch}
              getEntityTooltip={getEntityTooltip}
              onKeyDown={(event) => {
                if (
                  voiceEnabled &&
                  (voice.state === 'listening' || voice.state === 'transcribing') &&
                  event.key === 'Enter' &&
                  !event.shiftKey &&
                  !event.isComposing &&
                  !containerRef.current?.querySelector('[role="listbox"], [role="menu"], [role="option"]')
                ) {
                  event.preventDefault();
                  stopVoiceAndSubmit();
                  return;
                }
                onKeyDown?.(event);
                if (!event.defaultPrevented && event.key === 'Escape' && isExpanded) {
                  event.preventDefault();
                  setExpandedState(false);
                }
              }}
              className={cn(
                'block font-normal text-black/[0.84] focus:outline-none dark:text-white/[0.90]',
                disabled && 'opacity-50',
                showExpandToggle
                  ? cn(
                      'mr-2 w-[calc(100%-8px)] pl-1.5 [&::-webkit-scrollbar-track]:mt-[30px] [&::-webkit-scrollbar-track]:mb-1',
                      isOverflowing ? 'pr-4' : 'pr-7',
                    )
                  : 'w-full px-1.5',
                textareaMetricClassName,
                isExpanded && 'overflow-y-auto',
              )}
            />
            {showPlaceholderSizer && (
              <div
                ref={placeholderSizerRef}
                data-slot="prompt-composer-placeholder-sizer"
                aria-hidden="true"
                style={{ maxHeight: resolvedMaxHeight }}
                className={cn(
                  'pointer-events-none w-full select-none overflow-hidden whitespace-pre-wrap break-words font-normal px-1.5 text-black/38 dark:text-white/38',
                  textareaMetricClassName,
                )}
              >
                {placeholder}
              </div>
            )}
            {showGhostSuggestion && (
              <div
                ref={ghostRef}
                data-slot="prompt-composer-ghost"
                aria-hidden="true"
                className={cn(
                  'pointer-events-none select-none overflow-hidden font-normal text-black/38 dark:text-white/38',
                  showExpandToggle ? 'pr-9 pl-1.5' : 'px-1.5',
                  textareaMetricClassName,
                )}
              >
                <span className="line-clamp-2 break-words">
                  <span>{trimmedGhost}</span>
                  <kbd className="relative -top-[1px] ml-1.5 inline-flex h-[17px] items-center justify-center align-middle rounded-[5px] border border-black/[0.12] bg-black/[0.04] px-1.5 font-sans text-[10px] font-medium leading-none text-black/48 dark:border-white/[0.14] dark:bg-white/[0.07] dark:text-white/50">
                    {ghostHintLabel}
                  </kbd>
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="flex items-center gap-1">
        <div ref={leftSlotRef} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
          {onAttachClick && (
            <Tooltip content={resolvedAttachLabel}>
              <button
                ref={attachBtnRef}
                type="button"
                onClick={onAttachClick}
                disabled={attachDisabled}
                aria-label={resolvedAttachLabel}
                className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-black/45 transition-colors hover:bg-black/[0.05] hover:text-black/75 disabled:pointer-events-none disabled:opacity-40 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80"
              >
                <Paperclip className="size-4" strokeWidth={1.85} />
              </button>
            </Tooltip>
          )}
          {leftActions && (
            <div ref={leftActionsRef} className="flex shrink-0 items-center gap-1">
              {leftActions}
            </div>
          )}
          {models && models.length > 0 && (
            <ModelPicker
              models={models}
              value={modelValue}
              onChange={onModelChange}
              disabled={modelDisabled}
              size={modelPickerSize}
              iconOnly={modelIconOnly}
              className={modelIconOnly ? 'shrink-0' : 'min-w-0 shrink'}
              triggerClassName={
                modelIconOnly
                  ? 'h-7 w-7'
                  : cn('h-7 min-w-0 max-w-full', compact && 'gap-1.5 px-1.5')
              }
              ariaLabelPrefix={modelAriaLabelPrefix}
              thinkingValue={thinkingValue}
              onThinkingChange={onThinkingChange}
              thinkingLabels={thinkingLabels}
            />
          )}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {rightActions}

          {voiceEnabled && !streaming && !submitLoading && (
            <Tooltip
              content={
                isVoiceListening || isVoiceTranscribing
                  ? t('workbench.voice.stop', '停止语音输入')
                  : t('workbench.voice.input', '语音输入')
              }
              shortcut={voiceShortcutLabel}
            >
              <button
                type="button"
                disabled={disabled || voiceDisabled || isVoiceTranscribing}
                aria-pressed={isVoiceListening}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  pendingSubmitAfterVoiceRef.current = false;
                  if (voice.state === 'idle') {
                    focusEditorForVoice();
                  }
                  voice.toggle();
                }}
                aria-label={
                  isVoiceListening || isVoiceTranscribing
                    ? t('workbench.voice.stop', '停止语音输入')
                    : t('workbench.voice.input', '语音输入')
                }
                className={cn(
                  'relative grid size-7 shrink-0 cursor-pointer place-items-center rounded-full transition-colors disabled:pointer-events-none disabled:opacity-45',
                  isVoiceListening
                    ? 'bg-rose-500/12 text-rose-600 hover:bg-rose-500/20 dark:bg-rose-500/20 dark:text-rose-400 dark:hover:bg-rose-500/28'
                    : 'text-black/45 hover:bg-black/[0.05] hover:text-black/75 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80',
                )}
              >
                {voice.state === 'starting' || isVoiceTranscribing ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : voice.state === 'listening' ? (
                  <Square className="size-2.5 fill-current" strokeWidth={0} />
                ) : (
                  <Mic className="size-4" strokeWidth={1.85} />
                )}
              </button>
            </Tooltip>
          )}

          {!hideSubmitButton && (
            streaming && allowSubmitWhileStreaming && !effectiveSubmitDisabled ? (
              <div className="flex shrink-0 items-center gap-1">
                {onStop && (
                  <Tooltip content={resolvedStopLabel}>
                    <button
                      type="button"
                      onClick={onStop}
                      aria-label={resolvedStopLabel}
                      className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full border border-black/[0.09] bg-black/[0.04] text-black/75 transition-colors hover:bg-black/[0.08] hover:text-black dark:border-white/[0.12] dark:bg-white/[0.08] dark:text-white/80 dark:hover:bg-white/[0.14] dark:hover:text-white"
                    >
                      <Square className="size-2.5 fill-current" strokeWidth={0} />
                    </button>
                  </Tooltip>
                )}
                <Tooltip content={streamingSubmitLabel ?? resolvedSubmitLabel}>
                  <button
                    type="submit"
                    aria-label={streamingSubmitLabel ?? resolvedSubmitLabel}
                    className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full bg-black text-white transition-opacity hover:opacity-85 dark:bg-white dark:text-black"
                  >
                    <ArrowUp className="size-3.5" strokeWidth={2.2} />
                  </button>
                </Tooltip>
              </div>
            ) : (
              <Tooltip content={!streaming && effectiveSubmitDisabled ? undefined : (streaming ? resolvedStopLabel : resolvedSubmitLabel)}>
                <button
                  type="submit"
                  disabled={!streaming && effectiveSubmitDisabled}
                  aria-label={streaming ? resolvedStopLabel : resolvedSubmitLabel}
                  className={cn(
                    'grid size-7 shrink-0 place-items-center rounded-full bg-black text-white transition-opacity dark:bg-white dark:text-black',
                    !streaming && effectiveSubmitDisabled ? 'cursor-not-allowed opacity-30' : 'cursor-pointer hover:opacity-85',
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
            )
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
      roundedClassName={isEmbedded ? '' : surfaceRadiusClass}
      type="default"
    >
      {wrappedForm}
    </WorkbenchVoiceBeam>
  ) : (
    wrappedForm
  );

  const surfaceShell = isEmbedded ? (
    surfaceBody
  ) : (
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
    <div ref={containerRef} data-slot="prompt-composer" className={cn('relative w-full', className)}>
      {overlaySlot}
      {surfaceShell}
    </div>
  );
}

export default PromptComposer;

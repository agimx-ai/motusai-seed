import { Tooltip, useReducedMotion } from '@motus-ai/seed-sdk/react';
import { ArrowUp, Loader2, Mic, Square, Trash2 } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { WorkbenchVoiceBeam } from '../features/workbench/WorkbenchVoiceBeam';
import { useTextareaVoiceDictation } from '../features/workbench/use-workbench-voice';

export type CanvasCommentPillProps = {
  /** Stable selection ID — changing it re-syncs the draft and focuses the textarea. */
  selectionId: string;
  index: number;
  label: string;
  comment: string;
  variant?: 'annotation' | 'reference';
  resolvedTheme: 'light' | 'dark';
  inverseZoom?: number;
  voiceShortcutLabel?: string;
  onChangeComment: (nextComment: string) => void;
  onSaveAndClose: (trimmedComment: string) => void;
  onCancel: () => void;
  onRemove: () => void;
  onVoiceActiveChange?: (active: boolean) => void;
};

/**
 * Shared frosted-glass voice-enabled comment pill reused by both
 * Workbench (`WorkbenchCanvasCommentOverlay`) and Delegate ("代劳", `BrowserPopoverOverlay`).
 */
export function CanvasCommentPill({
  selectionId,
  index,
  label,
  comment,
  variant = 'annotation',
  resolvedTheme,
  inverseZoom,
  voiceShortcutLabel,
  onChangeComment,
  onSaveAndClose,
  onCancel,
  onRemove,
  onVoiceActiveChange,
}: CanvasCommentPillProps) {
  const { t } = useTranslation();
  const isReference = variant === 'reference';
  const reducedMotion = useReducedMotion();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [draftComment, setDraftComment] = useState(comment);
  const draftCommentRef = useRef(draftComment);
  draftCommentRef.current = draftComment;

  const { voice, markManualEdit } = useTextareaVoiceDictation({
    textareaRef: inputRef,
    valueRef: draftCommentRef,
    onValueChange: (next) => {
      setDraftComment(next);
      onChangeComment(next);
    },
  });

  const isVoiceListening = voice.state === 'starting' || voice.state === 'listening';
  const isVoiceTranscribing = voice.state === 'transcribing';
  const isVoiceActive = isVoiceListening || isVoiceTranscribing;
  const trimmedDraft = draftComment.trim();

  useEffect(() => {
    onVoiceActiveChange?.(isVoiceActive);
  }, [isVoiceActive, onVoiceActiveChange]);

  useEffect(() => {
    markManualEdit();
    draftCommentRef.current = comment;
    setDraftComment(comment);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 10);
    return () => {
      window.clearTimeout(timer);
      void voice.cancel();
    };
    // Sync draft only when switching active selectionId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectionId]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [draftComment, selectionId, voice.state]);

  const handleSubmit = async (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (voice.state === 'listening') {
      await voice.stop();
    } else if (voice.state === 'starting') {
      await voice.cancel();
    } else if (voice.state === 'transcribing') {
      return;
    }
    onSaveAndClose(draftCommentRef.current.trim());
  };

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, scale: 0.95, y: 4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.16, ease: [0.22, 1, 0.36, 1] }}
      className="min-w-[280px] max-w-[340px] rounded-[22px] bg-white/90 text-foreground backdrop-blur-2xl backdrop-saturate-150 shadow-[0_1px_2px_rgba(15,23,42,0.08),0_12px_28px_-6px_rgba(15,23,42,0.18),0_26px_54px_-12px_rgba(15,23,42,0.24),0_0_0_1px_rgba(15,23,42,0.10),inset_0_1px_0_rgba(255,255,255,0.95)] dark:bg-[#22242a]/90 dark:text-white dark:shadow-[0_2px_6px_rgba(0,0,0,0.45),0_14px_32px_-6px_rgba(0,0,0,0.62),0_28px_60px_-12px_rgba(0,0,0,0.75),0_0_0_1px_rgba(255,255,255,0.14),inset_0_1px_0_rgba(255,255,255,0.14)]"
      style={inverseZoom ? { zoom: inverseZoom } : undefined}
    >
      <WorkbenchVoiceBeam
        active={isVoiceListening}
        processing={isVoiceTranscribing}
        levelRef={voice.levelRef}
        theme={resolvedTheme}
        reducedMotion={reducedMotion}
        type="default"
        roundedClassName="rounded-[22px]"
      >
        <form
          onSubmit={(event) => void handleSubmit(event)}
          onClick={(event) => event.stopPropagation()}
          className="flex min-h-11 items-end gap-1.5 rounded-[22px] bg-transparent py-1.5 pr-1.5 pl-2.5"
        >
          <Tooltip
            content={t('workbench.commentOverlay.removeTarget', {
              label,
              defaultValue: `移除「${label}」`,
            })}
          >
            <button
              type="button"
              onClick={onRemove}
              aria-label={t('workbench.commentOverlay.removeSelectionAria', {
                index,
                defaultValue: `移除选区 ${index}`,
              })}
              className="mt-0.5 grid h-7 w-7 shrink-0 cursor-pointer place-items-center self-start rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-destructive dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-rose-300"
            >
              <Trash2 size={14} />
            </button>
          </Tooltip>

          <textarea
            ref={inputRef}
            rows={1}
            value={draftComment}
            onChange={(event) => {
              markManualEdit();
              const val = event.target.value;
              draftCommentRef.current = val;
              setDraftComment(val);
              onChangeComment(val);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                if (voice.state === 'listening') {
                  void voice.stop();
                } else if (voice.state === 'starting') {
                  void voice.cancel();
                } else {
                  onCancel();
                }
                return;
              }
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.stopPropagation();
                void handleSubmit();
              }
            }}
            aria-label={
              isReference
                ? t('workbench.commentOverlay.addReferenceNoteAria', {
                    label,
                    defaultValue: `为引用「${label}」补充说明`,
                  })
                : t('workbench.commentOverlay.addCommentAria', {
                    label,
                    defaultValue: `为「${label}」添加评论`,
                  })
            }
            placeholder={
              isReference
                ? t('workbench.commentOverlay.referencePlaceholder', '补充说明或提问要求…')
                : t('workbench.commentOverlay.placeholder', '添加评论或操作要求…')
            }
            className="my-auto max-h-32 min-w-0 flex-1 resize-none bg-transparent py-[5px] text-[13px] leading-[21px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none dark:text-white dark:placeholder:text-white/45"
          />

          <div className="flex shrink-0 items-center gap-1 self-end">
            <Tooltip
              content={
                isVoiceActive
                  ? t('workbench.voice.stop', '停止语音输入')
                  : t('workbench.voice.comment', '语音评论')
              }
              shortcut={voiceShortcutLabel}
            >
              <button
                type="button"
                disabled={isVoiceTranscribing}
                aria-pressed={isVoiceListening}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  if (voice.state === 'idle') {
                    const el = inputRef.current;
                    if (el && document.activeElement !== el) {
                      el.focus();
                      el.setSelectionRange(el.value.length, el.value.length);
                    }
                  }
                  voice.toggle();
                }}
                aria-label={
                  isVoiceActive
                    ? t('workbench.voice.stop', '停止语音输入')
                    : t('workbench.voice.comment', '语音评论')
                }
                className={`grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full transition-colors disabled:opacity-55 ${
                  isVoiceListening
                    ? 'bg-rose-500/15 text-rose-600 hover:bg-rose-500/22 dark:bg-rose-500/22 dark:text-rose-400 dark:hover:bg-rose-500/30'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground dark:text-white/75 dark:hover:bg-white/12 dark:hover:text-white'
                }`}
              >
                {voice.state === 'starting' || isVoiceTranscribing ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : voice.state === 'listening' ? (
                  <Square size={10} className="fill-current" strokeWidth={0} />
                ) : (
                  <Mic size={14} />
                )}
              </button>
            </Tooltip>
            <Tooltip
              content={
                isReference
                  ? t('workbench.commentOverlay.saveReferenceNote', '保存说明')
                  : t('workbench.commentOverlay.saveComment', '保存评论')
              }
              shortcut="Enter"
            >
              <button
                type="submit"
                aria-label={
                  isReference
                    ? t('workbench.commentOverlay.saveReferenceNote', '保存说明')
                    : t('workbench.commentOverlay.saveComment', '保存评论')
                }
                className={`grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full transition-colors ${
                  trimmedDraft
                    ? 'bg-[#007aff] text-white shadow-[0_4px_12px_-2px_rgba(0,122,255,0.48)] hover:opacity-90 dark:bg-[#0a84ff]'
                    : 'bg-slate-900/[0.07] text-slate-500 hover:bg-slate-900/[0.12] hover:text-slate-800 dark:bg-white/18 dark:text-white/80 dark:hover:bg-white/28'
                }`}
              >
                <ArrowUp size={15} strokeWidth={2.2} />
              </button>
            </Tooltip>
          </div>
        </form>
      </WorkbenchVoiceBeam>
    </motion.div>
  );
}

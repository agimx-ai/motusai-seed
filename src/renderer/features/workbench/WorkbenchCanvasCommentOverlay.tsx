import { Tooltip, useReducedMotion } from '@motus-ai/seed-sdk/react';
import { ArrowUp, Check, Loader2, Mic, Trash2, X } from 'lucide-react';
import { motion } from 'motion/react';
import {
  useEffect,
  useRef,
  useState,
  type SubmitEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { WorkbenchVoiceBeam } from './WorkbenchVoiceBeam';
import {
  appendVoiceTranscript,
  formatVoiceDuration,
  useWorkbenchVoice,
} from './use-workbench-voice';
import type { WorkbenchCanvasSelection } from './workbench-canvas-context';

type WorkbenchCanvasCommentOverlayProps = {
  selections: readonly WorkbenchCanvasSelection[];
  activeSelectionId: string | null;
  resolvedTheme: 'light' | 'dark';
  previewScale?: number;
  voiceShortcutLabel?: string;
  onActiveSelectionChange: (id: string | null) => void;
  onUpdateComment: (id: string, comment: string) => void;
  onRemoveSelection: (id: string) => void;
};

/**
 * Floating blue teardrop comment pins and dark frosted voice-enabled comment pill
 * rendered over the sandboxed workbench viewport for multi-region inspection.
 */
export function WorkbenchCanvasCommentOverlay({
  selections,
  activeSelectionId,
  resolvedTheme,
  previewScale = 1,
  voiceShortcutLabel,
  onActiveSelectionChange,
  onUpdateComment,
  onRemoveSelection,
}: WorkbenchCanvasCommentOverlayProps) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [draftComment, setDraftComment] = useState('');
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 1200,
    height: 800,
  });

  const activeSelection = selections.find((item) => item.id && item.id === activeSelectionId) ?? null;

  const voice = useWorkbenchVoice({
    onTranscript: (text) => {
      setDraftComment((prev) => {
        const next = appendVoiceTranscript(prev, text);
        if (activeSelectionId) {
          onUpdateComment(activeSelectionId, next);
        }
        return next;
      });
      window.setTimeout(() => inputRef.current?.focus(), 0);
    },
  });

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const width = Math.max(240, el.clientWidth);
      const height = Math.max(200, el.clientHeight);
      setContainerSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!activeSelectionId) {
      setDraftComment('');
      void voice.cancel();
      return;
    }
    const target = selections.find((item) => item.id === activeSelectionId);
    setDraftComment(target?.comment ?? '');
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 10);
    return () => window.clearTimeout(timer);
    // Sync draft only when activeSelectionId switches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSelectionId]);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [draftComment, activeSelectionId, voice.state]);

  if (selections.length === 0) return null;

  const safeScale = previewScale > 0.2 && Number.isFinite(previewScale) ? previewScale : 1;
  const inverseZoom = safeScale !== 1 ? 1 / safeScale : undefined;
  const isVoiceListening = voice.state === 'starting' || voice.state === 'listening';
  const isVoiceTranscribing = voice.state === 'transcribing';
  const isVoiceMode = isVoiceListening || isVoiceTranscribing;
  const trimmedDraft = draftComment.trim();

  const handleSaveAndClose = (event?: SubmitEvent<HTMLFormElement>) => {
    event?.preventDefault();
    if (!activeSelection?.id) return;
    onUpdateComment(activeSelection.id, trimmedDraft);
    onActiveSelectionChange(null);
  };

  return (
    <div
      ref={containerRef}
      className="pointer-events-none absolute inset-0 z-20 overflow-visible"
    >
      {activeSelection && (
        <div
          data-canvas-comment-backdrop="true"
          aria-hidden="true"
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
            if (!isVoiceMode) {
              handleSaveAndClose();
            }
          }}
          className="pointer-events-auto absolute inset-0 z-0"
        />
      )}
      {selections.map((item, idx) => {
        if (!item.id || item.visible === false) return null;
        const index = idx + 1;
        const isActive = item.id === activeSelectionId;
        const hasComment = Boolean(item.comment?.trim());

        const anchorX = item.anchor?.x ?? item.rect.x + Math.min(28, item.rect.width * 0.25);
        const anchorY = item.anchor?.y ?? item.rect.y + Math.min(24, item.rect.height * 0.35);
        const pinX = Math.max(18, Math.min(containerSize.width - 18, anchorX));
        const pinY = Math.max(18, Math.min(containerSize.height - 18, anchorY));

        const estPillW = 310 * (inverseZoom ?? 1);
        const estPillH = 54 * (inverseZoom ?? 1);
        const openLeft = pinX + estPillW + 24 > containerSize.width && pinX > estPillW + 20;
        const clampedTop = Math.max(10 + estPillH / 2, Math.min(containerSize.height - 10 - estPillH / 2, pinY));

        return (
          <div
            key={item.id}
            data-canvas-comment-pin={item.id}
            className={`pointer-events-none absolute ${isActive ? 'z-30' : 'z-10'}`}
            style={{ left: `${pinX}px`, top: `${pinY}px` }}
          >
            {/* Blue Teardrop Pin */}
            <div
              className="pointer-events-auto relative -translate-x-1/2 -translate-y-1/2"
              style={inverseZoom ? { zoom: inverseZoom } : undefined}
            >
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onActiveSelectionChange(isActive ? null : item.id!);
                }}
                aria-label={
                  hasComment
                    ? t('workbench.commentOverlay.selectionAriaWithComment', {
                        index,
                        label: item.label,
                        comment: item.comment,
                        defaultValue: `选区 ${index}：${item.label}（${item.comment}）`,
                      })
                    : t('workbench.commentOverlay.selectionAria', {
                        index,
                        label: item.label,
                        defaultValue: `选区 ${index}：${item.label}`,
                      })
                }
                aria-expanded={isActive}
                title={
                  hasComment
                    ? `${item.label}：${item.comment}`
                    : t('workbench.commentOverlay.clickToComment', {
                        label: item.label,
                        defaultValue: `${item.label} · 点击添加评论`,
                      })
                }
                className={`group relative grid h-7 w-7 cursor-pointer place-items-center rounded-full rounded-bl-[4px] border-2 border-white bg-[#2b92ff] text-[11px] font-semibold text-white shadow-[0_6px_18px_-3px_rgba(43,146,255,0.58)] transition-transform hover:scale-105 ${
                  isActive ? 'scale-110 ring-2 ring-[#2b92ff]/35' : ''
                }`}
              >
                <span className="tabular-nums leading-none">{index}</span>
              </button>
            </div>

            {/* Active Frosted Pill Comment Composer */}
            {isActive && (
              <div
                className="pointer-events-auto absolute z-30"
                style={{
                  top: `${clampedTop - pinY}px`,
                  ...(openLeft
                    ? { right: `${18 * (inverseZoom ?? 1)}px` }
                    : { left: `${18 * (inverseZoom ?? 1)}px` }),
                  transform: 'translateY(-50%)',
                }}
              >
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
                      onSubmit={handleSaveAndClose}
                      onClick={(event) => event.stopPropagation()}
                      className="flex min-h-11 items-end gap-1.5 rounded-[22px] bg-transparent py-1.5 pr-1.5 pl-2.5"
                    >
                      <Tooltip
                        content={t('workbench.commentOverlay.removeTarget', {
                          label: item.label,
                          defaultValue: `移除「${item.label}」`,
                        })}
                      >
                        <button
                          type="button"
                          onClick={() => onRemoveSelection(item.id!)}
                          aria-label={t('workbench.commentOverlay.removeSelectionAria', {
                            index,
                            defaultValue: `移除选区 ${index}`,
                          })}
                          className="mt-0.5 grid h-7 w-7 shrink-0 cursor-pointer place-items-center self-start rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-destructive dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-rose-300"
                        >
                          <Trash2 size={14} />
                        </button>
                      </Tooltip>

                      {isVoiceMode ? (
                        <div className="flex min-h-8 min-w-0 flex-1 items-center justify-between gap-2 px-1">
                          <span className="truncate text-[12.5px] text-foreground/85 dark:text-white/85">
                            {isVoiceTranscribing
                              ? t('workbench.voice.transcribing', '正在识别语音…')
                              : voice.state === 'starting'
                                ? t('workbench.voice.starting', '正在打开麦克风…')
                                : t('workbench.voice.listening', '正在聆听…')}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground dark:text-white/60">
                            {formatVoiceDuration(voice.durationSec)}
                          </span>
                        </div>
                      ) : (
                        <textarea
                          ref={inputRef}
                          rows={1}
                          value={draftComment}
                          onChange={(event) => {
                            const val = event.target.value;
                            setDraftComment(val);
                            onUpdateComment(item.id!, val);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') {
                              event.preventDefault();
                              event.stopPropagation();
                              onActiveSelectionChange(null);
                              return;
                            }
                            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                              event.preventDefault();
                              event.stopPropagation();
                              handleSaveAndClose();
                            }
                          }}
                          aria-label={t('workbench.commentOverlay.addCommentAria', {
                            label: item.label,
                            defaultValue: `为「${item.label}」添加评论`,
                          })}
                          className="my-auto max-h-32 min-w-0 flex-1 resize-none bg-transparent py-[5px] text-[13px] leading-[21px] text-foreground placeholder:text-muted-foreground/75 focus:outline-none dark:text-white dark:placeholder:text-white/45"
                        />
                      )}

                      <div className="flex shrink-0 items-center gap-1 self-end">
                        {isVoiceMode ? (
                          <>
                            <Tooltip content={t('workbench.voice.cancel', '取消语音输入')} shortcut="Esc">
                              <button
                                type="button"
                                onClick={() => void voice.cancel()}
                                aria-label={t('workbench.voice.cancel', '取消语音输入')}
                                className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground dark:text-white/70 dark:hover:bg-white/10 dark:hover:text-white"
                              >
                                <X size={14} />
                              </button>
                            </Tooltip>
                            <Tooltip content={t('workbench.voice.finish', '完成语音输入')} shortcut={voiceShortcutLabel}>
                              <button
                                type="button"
                                disabled={isVoiceTranscribing || voice.state === 'starting'}
                                onClick={() => void voice.stop()}
                                aria-label={t('workbench.voice.finish', '完成语音输入')}
                                className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full bg-[#007aff] text-white shadow-[0_4px_12px_-2px_rgba(0,122,255,0.48)] transition-opacity hover:opacity-90 disabled:opacity-55 dark:bg-[#0a84ff]"
                              >
                                {isVoiceTranscribing || voice.state === 'starting' ? (
                                  <Loader2 size={14} className="animate-spin" />
                                ) : (
                                  <Check size={14} strokeWidth={2.3} />
                                )}
                              </button>
                            </Tooltip>
                          </>
                        ) : (
                          <>
                            <Tooltip content={t('workbench.voice.comment', '语音评论')} shortcut={voiceShortcutLabel}>
                              <button
                                type="button"
                                onClick={() => void voice.start()}
                                aria-label={t('workbench.voice.comment', '语音评论')}
                                className="grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground dark:text-white/75 dark:hover:bg-white/12 dark:hover:text-white"
                              >
                                <Mic size={14} />
                              </button>
                            </Tooltip>
                            <Tooltip content={t('workbench.commentOverlay.saveComment', '保存评论')} shortcut="Enter">
                              <button
                                type="submit"
                                aria-label={t('workbench.commentOverlay.saveComment', '保存评论')}
                                className={`grid h-8 w-8 shrink-0 cursor-pointer place-items-center rounded-full transition-colors ${
                                  trimmedDraft
                                    ? 'bg-[#007aff] text-white shadow-[0_4px_12px_-2px_rgba(0,122,255,0.48)] hover:opacity-90 dark:bg-[#0a84ff]'
                                    : 'bg-slate-900/[0.07] text-slate-500 hover:bg-slate-900/[0.12] hover:text-slate-800 dark:bg-white/18 dark:text-white/80 dark:hover:bg-white/28'
                                }`}
                              >
                                <ArrowUp size={15} strokeWidth={2.2} />
                              </button>
                            </Tooltip>
                          </>
                        )}
                      </div>
                    </form>
                  </WorkbenchVoiceBeam>
                </motion.div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

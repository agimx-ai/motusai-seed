import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleStop,
  Loader2,
  Minus,
  PenLine,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DynamicToolUIPart } from 'ai';
import { cn, Tooltip, useReducedMotion } from '@motus-ai/seed-sdk/react';
import type {
  BuiltinAgentPendingQuestion,
  BuiltinAgentQuestionResponseItem,
} from '../../../shared/agent-runtime';

type WorkbenchQuestionCardProps = {
  question: BuiltinAgentPendingQuestion;
  compact?: boolean;
  submitting?: boolean;
  onSubmit: (answers: BuiltinAgentQuestionResponseItem[]) => void;
  onSkip: () => void;
  onStop?: () => void;
};

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

/**
 * Interactive single-step (`x / n`) clarification card rendered in place of the composer when either
 * Edit Mode (`workbench-build`) or Business Copilot (`workbench-copilot`) awaits `ask_user`.
 */
export function WorkbenchQuestionCard({
  question,
  compact = false,
  submitting = false,
  onSubmit,
  onSkip,
  onStop,
}: WorkbenchQuestionCardProps) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [otherTexts, setOtherTexts] = useState<Record<string, string>>({});
  const [stepIndex, setStepIndex] = useState(0);
  const [slideDir, setSlideDir] = useState<1 | -1>(1);
  const autoAdvanceTimerRef = useRef<number | null>(null);

  const clearAutoAdvance = () => {
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  };

  useEffect(() => {
    clearAutoAdvance();
    setSelections({});
    setOtherTexts({});
    setStepIndex(0);
    setSlideDir(1);
    return () => clearAutoAdvance();
  }, [question.question_id]);

  const total = question.questions.length;
  const hasMultiple = total > 1;
  const safeIndex = total > 0 ? Math.min(Math.max(stepIndex, 0), total - 1) : 0;
  const currentItem = total > 0 ? question.questions[safeIndex] : undefined;
  const isFirst = safeIndex === 0;
  const isLast = safeIndex >= total - 1;

  const isQuestionAnswered = (item: BuiltinAgentPendingQuestion['questions'][number]): boolean => {
    const picked = selections[item.id]?.length ?? 0;
    const custom = (otherTexts[item.id] ?? '').trim().length > 0;
    return picked > 0 || custom;
  };

  const currentAnswered = currentItem ? isQuestionAnswered(currentItem) : false;

  const goToStep = (nextIndex: number) => {
    clearAutoAdvance();
    const clamped = Math.min(Math.max(nextIndex, 0), Math.max(total - 1, 0));
    if (clamped === safeIndex) return;
    setSlideDir(clamped > safeIndex ? 1 : -1);
    setStepIndex(clamped);
  };

  const toggleOption = (questionId: string, label: string, multiSelect: boolean) => {
    if (submitting) return;
    const current = selections[questionId] ?? [];
    const willSelect = !current.includes(label);
    setSelections((prev) => {
      const latest = prev[questionId] ?? [];
      if (multiSelect) {
        const next = latest.includes(label)
          ? latest.filter((item) => item !== label)
          : [...latest, label];
        return { ...prev, [questionId]: next };
      }
      return {
        ...prev,
        [questionId]: latest.includes(label) ? [] : [label],
      };
    });

    if (!multiSelect && willSelect && !isLast) {
      clearAutoAdvance();
      autoAdvanceTimerRef.current = window.setTimeout(() => {
        autoAdvanceTimerRef.current = null;
        setSlideDir(1);
        setStepIndex((prev) => Math.min(prev + 1, Math.max(total - 1, 0)));
      }, 160);
    }
  };

  const canSubmit = total > 0 && question.questions.every(isQuestionAnswered);

  const handleConfirm = () => {
    if (!canSubmit || submitting) return;
    const answers: BuiltinAgentQuestionResponseItem[] = question.questions.map((item) => {
      const custom = (otherTexts[item.id] ?? '').trim();
      return {
        question_id: item.id,
        question: item.question,
        selected: selections[item.id] ?? [],
        ...(custom ? { other_text: custom } : {}),
      };
    });
    onSubmit(answers);
  };

  const picked = currentItem ? selections[currentItem.id] ?? [] : [];
  const customText = currentItem ? otherTexts[currentItem.id] ?? '' : '';
  const multi = Boolean(currentItem?.multi_select);
  const explicitTitle = question.title?.trim() ?? '';
  const showHeaderRow = Boolean(explicitTitle) || hasMultiple;

  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (event: KeyboardEvent) => {
    if (submitting || event.defaultPrevented || event.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isEditableKeyboardTarget(event.target)) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      onSkip();
      return;
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      if (!isLast && currentAnswered) {
        event.preventDefault();
        goToStep(safeIndex + 1);
      } else if (isLast && canSubmit) {
        event.preventDefault();
        handleConfirm();
      }
      return;
    }

    if (/^[1-9]$/.test(event.key) && currentItem) {
      const idx = Number(event.key) - 1;
      const opt = currentItem.options[idx];
      if (opt) {
        event.preventDefault();
        toggleOption(currentItem.id, opt.label, multi);
      }
    }
  };

  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, []);

  return (
    <div
      role="region"
      aria-label={explicitTitle || t('workbench.question.defaultAria', '需要你确认细节')}
      data-slot="workbench-question-card"
      className={cn(
        'rounded-2xl border border-black/[0.08] bg-card shadow-[var(--overlay-shadow)] dark:border-white/[0.1]',
        compact ? 'p-3' : 'p-4',
      )}
    >
      {showHeaderRow && (
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate text-[11px] font-medium text-muted-foreground/80">
            {explicitTitle}
          </span>
          {hasMultiple && (
            <div
              data-slot="question-stepper"
              className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-border/75 bg-muted/65 px-1 py-0.5 text-[11px] font-medium text-muted-foreground"
            >
              <button
                type="button"
                disabled={submitting || isFirst}
                onClick={() => goToStep(safeIndex - 1)}
                aria-label={t('workbench.question.prev', '上一题')}
                className="grid size-4.5 cursor-pointer place-items-center rounded-full transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
              >
                <ChevronLeft size={12} strokeWidth={2.2} />
              </button>
              <span
                data-slot="question-step-counter"
                className="min-w-[2.25rem] px-0.5 text-center font-medium tabular-nums text-foreground/85"
              >
                {safeIndex + 1} / {total}
              </span>
              <button
                type="button"
                disabled={submitting || isLast}
                onClick={() => goToStep(safeIndex + 1)}
                aria-label={t('workbench.question.next', '下一题')}
                className="grid size-4.5 cursor-pointer place-items-center rounded-full transition-colors hover:bg-background hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
              >
                <ChevronRight size={12} strokeWidth={2.2} />
              </button>
            </div>
          )}
        </div>
      )}

      {currentItem && (
        <div className={cn('overflow-x-hidden overflow-y-auto pr-0.5', compact ? 'max-h-[260px]' : 'max-h-[min(48vh,360px)]')}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={currentItem.id}
              initial={reducedMotion ? false : { opacity: 0, x: slideDir * 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, x: slideDir * -14 }}
              transition={{ duration: reducedMotion ? 0 : 0.14, ease: 'easeOut' }}
            >
              <div
                className={cn(
                  'mb-2.5 flex items-baseline justify-between gap-2 font-semibold leading-snug text-foreground',
                  compact ? 'text-[13.5px]' : 'text-[14px]',
                )}
              >
                <span>
                  {hasMultiple ? `${safeIndex + 1}. ` : ''}
                  {currentItem.question}
                </span>
                {multi && (
                  <span className="shrink-0 rounded-full bg-black/[0.045] px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground dark:bg-white/[0.08]">
                    {t('workbench.question.multiSelect', '可多选')}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-0.5">
                {currentItem.options.map((opt, idx) => {
                  const active = picked.includes(opt.label);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={submitting}
                      aria-pressed={active}
                      onClick={() => toggleOption(currentItem.id, opt.label, multi)}
                      className={cn(
                        'flex w-full cursor-pointer items-start gap-2.5 rounded-[11px] px-2.5 py-2 text-left transition-colors disabled:opacity-55',
                        active
                          ? 'bg-[#007aff]/[0.08] text-foreground dark:bg-[#0a84ff]/[0.14]'
                          : 'text-foreground/85 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'mt-0.5 grid size-5 shrink-0 place-items-center rounded-[6px] text-[10.5px] font-medium tabular-nums transition-colors',
                          active
                            ? 'bg-[#007aff] text-white dark:bg-[#0a84ff]'
                            : 'bg-black/[0.045] text-muted-foreground/80 dark:bg-white/[0.07]',
                        )}
                      >
                        {active ? (
                          <Check size={11} strokeWidth={2.75} />
                        ) : idx < 9 ? (
                          idx + 1
                        ) : (
                          '•'
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13px] leading-snug font-medium">{opt.label}</span>
                        {opt.description && (
                          <span className="mt-0.5 block text-[11.5px] leading-snug text-muted-foreground">
                            {opt.description}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>

              {currentItem.allow_other !== false && (
                <div
                  className={cn(
                    'mt-0.5 flex items-center gap-2.5 rounded-[11px] px-2.5 py-2 transition-colors',
                    customText.trim()
                      ? 'bg-[#007aff]/[0.06] dark:bg-[#0a84ff]/[0.12]'
                      : 'bg-black/[0.025] focus-within:bg-black/[0.045] dark:bg-white/[0.03] dark:focus-within:bg-white/[0.06]',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'grid size-5 shrink-0 place-items-center rounded-[6px] transition-colors',
                      customText.trim()
                        ? 'bg-[#007aff] text-white dark:bg-[#0a84ff]'
                        : 'bg-black/[0.045] text-muted-foreground/75 dark:bg-white/[0.07]',
                    )}
                  >
                    <PenLine size={11} />
                  </span>
                  <input
                    type="text"
                    disabled={submitting}
                    value={customText}
                    onChange={(event) => {
                      clearAutoAdvance();
                      setOtherTexts((prev) => ({ ...prev, [currentItem.id]: event.target.value }));
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                        if (!isLast && currentAnswered) {
                          event.preventDefault();
                          goToStep(safeIndex + 1);
                        } else if (isLast && canSubmit) {
                          event.preventDefault();
                          handleConfirm();
                        }
                      }
                    }}
                    placeholder={t('workbench.question.otherPlaceholder', '其他 / 自定义补充说明…')}
                    aria-label={t('workbench.question.otherAria', {
                      question: currentItem.question,
                      defaultValue: `${currentItem.question} 自定义补充`,
                    })}
                    className="w-full bg-transparent text-[12.5px] text-foreground outline-none placeholder:text-muted-foreground/70 disabled:opacity-55"
                  />
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between gap-2 pt-0.5">
        <div>
          {onStop && (
            <Tooltip content={t('workbench.question.stopTooltip', '停止本次运行')} side="top">
              <button
                type="button"
                disabled={submitting}
                onClick={onStop}
                aria-label={t('workbench.question.stop', '停止')}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium text-destructive/85 transition-colors hover:bg-destructive/[0.08] hover:text-destructive disabled:opacity-50 dark:text-rose-400/90 dark:hover:bg-rose-500/[0.14] dark:hover:text-rose-300"
              >
                <CircleStop size={14} strokeWidth={2} />
                <span>{t('workbench.question.stop', '停止')}</span>
              </button>
            </Tooltip>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <Tooltip content={t('workbench.question.skipTooltip', '跳过提问，按默认方案继续')} side="top">
            <button
              type="button"
              disabled={submitting}
              onClick={onSkip}
              className="inline-flex h-7 cursor-pointer items-center rounded-full px-2.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.08]"
            >
              <span>{t('workbench.question.skip', '跳过')}</span>
            </button>
          </Tooltip>
          {!isLast ? (
            <button
              type="button"
              disabled={submitting || !currentAnswered}
              onClick={() => goToStep(safeIndex + 1)}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-full px-3 text-[11.5px] font-medium transition-colors',
                submitting || !currentAnswered
                  ? 'cursor-not-allowed bg-black/[0.06] text-black/30 dark:bg-white/[0.08] dark:text-white/30'
                  : 'cursor-pointer bg-foreground text-background hover:opacity-85',
              )}
            >
              <span>{t('workbench.question.next', '下一题')}</span>
              <ChevronRight size={12.5} />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting || !canSubmit}
              onClick={handleConfirm}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-full px-3.5 text-[11.5px] font-medium transition-colors',
                submitting || !canSubmit
                  ? 'cursor-not-allowed bg-black/[0.06] text-black/30 dark:bg-white/[0.08] dark:text-white/30'
                  : 'cursor-pointer bg-foreground text-background hover:opacity-85',
              )}
            >
              {submitting && <Loader2 size={12} className="animate-spin" />}
              <span>{t('workbench.question.confirm', '确认')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Compact persisted/live inline summary rendered inside assistant chat messages for `ask_user` calls.
 */
export function WorkbenchAnsweredQuestionSummary({ part }: { part: DynamicToolUIPart }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);

  if (part.state === 'input-streaming' || part.state === 'input-available') {
    return null;
  }

  if (part.state === 'output-error') {
    return (
      <div className="w-full py-0.5">
        <div
          data-slot="workbench-answered-question-summary"
          className="inline-flex max-w-full select-none items-center gap-1.5 px-0.5 py-0.5 text-left text-[12px] text-muted-foreground"
        >
          <span
            aria-hidden="true"
            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-muted/75 text-muted-foreground"
          >
            <X size={10.5} strokeWidth={2.2} />
          </span>
          <span className="truncate">{t('workbench.question.cancelledCompact', '已取消确认')}</span>
        </div>
      </div>
    );
  }

  const inputObj = part.input && typeof part.input === 'object' ? (part.input as Record<string, unknown>) : null;
  const fallbackTitle = typeof inputObj?.title === 'string' ? inputObj.title.trim() : '';
  const outObj =
    part.state === 'output-available' && part.output && typeof part.output === 'object'
      ? (part.output as { status?: unknown; answers?: unknown })
      : null;
  const skipped = outObj?.status === 'skipped';

  if (skipped) {
    return (
      <div className="w-full py-0.5">
        <div
          data-slot="workbench-answered-question-summary"
          className="inline-flex max-w-full select-none items-center gap-1.5 px-0.5 py-0.5 text-left text-[12px] text-muted-foreground"
        >
          <span
            aria-hidden="true"
            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-muted/75 text-muted-foreground"
          >
            <Minus size={10.5} strokeWidth={2.2} />
          </span>
          <span className="truncate">{t('workbench.question.skippedCompact', '已按默认方案继续')}</span>
        </div>
      </div>
    );
  }

  const rawAnswers = Array.isArray(outObj?.answers)
    ? (outObj.answers as Array<{ question?: unknown; selected?: unknown; other_text?: unknown }>)
    : [];

  const parsedAnswers = rawAnswers.map((ans, idx) => {
    const qText =
      typeof ans.question === 'string' && ans.question.trim()
        ? ans.question.trim()
        : t('workbench.question.questionIndex', { index: idx + 1, defaultValue: `问题 ${idx + 1}` });
    const selected = Array.isArray(ans.selected)
      ? ans.selected.map(String).map((item) => item.trim()).filter(Boolean)
      : [];
    const other = typeof ans.other_text === 'string' ? ans.other_text.trim() : '';
    const combined = [
      ...selected,
      ...(other
        ? [
            selected.length > 0
              ? t('workbench.question.otherPrefix', { text: other, defaultValue: `补充：${other}` })
              : other,
          ]
        : []),
    ];
    const previewItems = [...selected, ...(other ? [other] : [])];
    return { question: qText, combined, previewItems };
  });

  const allPreviewItems = parsedAnswers.flatMap((entry) => entry.previewItems);
  const joiner = i18n.language?.toLowerCase().startsWith('zh') ? '、' : ', ';
  const basePreview = allPreviewItems.slice(0, 2).join(joiner);
  const preview =
    allPreviewItems.length > 2
      ? t('workbench.question.previewMore', { preview: basePreview, defaultValue: `${basePreview} 等` })
      : allPreviewItems.length > 0
        ? basePreview
        : fallbackTitle;

  const statusLabel =
    parsedAnswers.length > 1
      ? t('workbench.question.confirmedMultiple', {
          count: parsedAnswers.length,
          defaultValue: `已确认 ${parsedAnswers.length} 项`,
        })
      : t('workbench.question.confirmedSingle', '已确认');

  const leadingCheckBadge = (
    <span
      aria-hidden="true"
      className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-muted/75 text-foreground/75"
    >
      <Check size={10.5} strokeWidth={2.4} />
    </span>
  );

  if (parsedAnswers.length === 0) {
    return (
      <div className="w-full py-0.5">
        <div
          data-slot="workbench-answered-question-summary"
          className="inline-flex max-w-full select-none items-center gap-1.5 px-0.5 py-0.5 text-left text-[12px] text-muted-foreground"
        >
          {leadingCheckBadge}
          <span className="shrink-0">{statusLabel}</span>
          {preview && (
            <>
              <span aria-hidden="true" className="shrink-0 opacity-50">
                ·
              </span>
              <span className="min-w-0 truncate text-foreground/85">{preview}</span>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full py-0.5">
      <button
        type="button"
        aria-expanded={open}
        data-slot="workbench-answered-question-summary"
        onClick={() => setOpen((prev) => !prev)}
        className="group inline-flex max-w-full cursor-pointer select-none items-center gap-1.5 rounded-md px-0.5 py-0.5 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
      >
        {leadingCheckBadge}
        <span className="shrink-0">{statusLabel}</span>
        {preview && (
          <>
            <span aria-hidden="true" className="shrink-0 opacity-50">
              ·
            </span>
            <span className="min-w-0 truncate text-foreground/85">{preview}</span>
          </>
        )}
        {open ? (
          <ChevronDown size={12} className="shrink-0 opacity-70 group-hover:opacity-100" />
        ) : (
          <ChevronRight size={12} className="shrink-0 opacity-70 group-hover:opacity-100" />
        )}
      </button>

      {open && (
        <div className="mt-1.5 ml-1.5 space-y-2 border-l border-border/75 pl-3">
          {parsedAnswers.map((entry, idx) => (
            <div key={idx}>
              <span className="block text-[11.5px] leading-snug text-muted-foreground">{entry.question}</span>
              {entry.combined.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {entry.combined.map((label, cIdx) => (
                    <span
                      key={cIdx}
                      className="inline-flex rounded-md bg-muted/70 px-1.5 py-0.5 text-[11px] font-medium text-foreground/90"
                    >
                      {label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

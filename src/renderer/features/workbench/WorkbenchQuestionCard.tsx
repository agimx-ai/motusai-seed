import { Check, ChevronLeft, ChevronRight, HelpCircle, Loader2, SkipForward, Square } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { DynamicToolUIPart } from 'ai';
import { cn, useReducedMotion } from '@motus-ai/seed-sdk/react';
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

  return (
    <div
      role="region"
      aria-label={question.title || t('workbench.question.defaultAria', '需要你确认细节')}
      data-slot="workbench-question-card"
      className={cn(
        'rounded-2xl border border-black/[0.08] bg-card shadow-[0_8px_28px_-12px_rgba(0,0,0,0.16)] dark:border-white/[0.1] dark:shadow-[0_12px_32px_-12px_rgba(0,0,0,0.55)]',
        compact ? 'p-2.5' : 'p-3.5',
      )}
    >
      <div className="mb-2.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#007aff]/12 text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#60a5fa]">
            <HelpCircle size={12.5} />
          </span>
          <span className="truncate text-[12.5px] font-semibold text-foreground">
            {question.title || t('workbench.question.defaultTitle', '需要你确认以下问题')}
          </span>
        </div>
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

      {currentItem && (
        <div className={cn('overflow-y-auto pr-0.5', compact ? 'max-h-[260px]' : 'max-h-[min(48vh,360px)]')}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={currentItem.id}
              initial={reducedMotion ? false : { opacity: 0, x: slideDir * 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reducedMotion ? undefined : { opacity: 0, x: slideDir * -14 }}
              transition={{ duration: reducedMotion ? 0 : 0.14, ease: 'easeOut' }}
              className="space-y-2"
            >
              <div className="flex items-baseline justify-between gap-2 text-[12.5px] font-medium text-foreground">
                <span>
                  {hasMultiple ? `${safeIndex + 1}. ` : ''}
                  {currentItem.question}
                </span>
                {multi && (
                  <span className="shrink-0 text-[10.5px] font-normal text-muted-foreground">
                    {t('workbench.question.multiSelect', '可多选')}
                  </span>
                )}
              </div>
              <div className="grid gap-1.5">
                {currentItem.options.map((opt) => {
                  const active = picked.includes(opt.label);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={submitting}
                      aria-pressed={active}
                      onClick={() => toggleOption(currentItem.id, opt.label, multi)}
                      className={cn(
                        'flex w-full cursor-pointer items-start gap-2 rounded-xl border px-2.5 py-2 text-left transition-colors disabled:opacity-55',
                        active
                          ? 'border-[#007aff]/55 bg-[#007aff]/[0.08] text-foreground dark:border-[#0a84ff]/60 dark:bg-[#0a84ff]/[0.14]'
                          : 'border-border/80 bg-background/70 text-foreground/85 hover:border-border hover:bg-muted/60',
                      )}
                    >
                      <span
                        className={cn(
                          'mt-0.5 grid size-3.5 shrink-0 place-items-center border transition-colors',
                          multi ? 'rounded-[4px]' : 'rounded-full',
                          active
                            ? 'border-[#007aff] bg-[#007aff] text-white dark:border-[#0a84ff] dark:bg-[#0a84ff]'
                            : 'border-muted-foreground/45 bg-transparent',
                        )}
                      >
                        {active &&
                          (multi ? (
                            <Check size={9.5} strokeWidth={3} />
                          ) : (
                            <span className="size-1.5 rounded-full bg-white" />
                          ))}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12.5px] leading-snug font-medium">{opt.label}</span>
                        {opt.description && (
                          <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                            {opt.description}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
              {currentItem.allow_other !== false && (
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
                  className="w-full rounded-xl border border-border/80 bg-background px-2.5 py-1.5 text-[12px] text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-[#007aff]/60 disabled:opacity-55"
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      )}

      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border/65 pt-2.5">
        <div>
          {onStop && (
            <button
              type="button"
              disabled={submitting}
              onClick={onStop}
              aria-label={t('workbench.question.stop', '停止')}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <Square size={9.5} className="fill-current" />
              <span>{t('workbench.question.stop', '停止')}</span>
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onSkip}
            className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
          >
            <SkipForward size={12} />
            <span>{t('workbench.question.skip', '跳过')}</span>
          </button>
          {!isLast ? (
            <button
              type="button"
              disabled={submitting || !currentAnswered}
              onClick={() => goToStep(safeIndex + 1)}
              className={cn(
                'inline-flex h-7 items-center gap-1 rounded-full px-3 text-[11.5px] font-medium transition-opacity',
                submitting || !currentAnswered
                  ? 'cursor-not-allowed bg-foreground/20 text-foreground/45'
                  : 'cursor-pointer bg-black text-white hover:opacity-85 dark:bg-white dark:text-black',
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
                'inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[11.5px] font-medium transition-opacity',
                submitting || !canSubmit
                  ? 'cursor-not-allowed bg-foreground/20 text-foreground/45'
                  : 'cursor-pointer bg-black text-white hover:opacity-85 dark:bg-white dark:text-black',
              )}
            >
              {submitting && <Loader2 size={12} className="animate-spin" />}
              <span>{t('workbench.question.confirm', '确认并继续')}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Compact persisted/live summary block rendered inside assistant chat messages for `ask_user` calls.
 */
export function WorkbenchAnsweredQuestionSummary({ part }: { part: DynamicToolUIPart }) {
  const { t } = useTranslation();
  const inputObj = part.input && typeof part.input === 'object' ? (part.input as Record<string, unknown>) : null;
  const title =
    typeof inputObj?.title === 'string' && inputObj.title.trim()
      ? inputObj.title.trim()
      : t('workbench.question.fallbackTitle', '澄清问题');

  if (part.state === 'input-streaming' || part.state === 'input-available') {
    return null;
  }

  if (part.state === 'output-error') {
    return (
      <div className="my-1 rounded-xl border border-border/75 bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
        {t('workbench.question.cancelled', { title, defaultValue: `已取消确认：${title}` })}
      </div>
    );
  }

  const outObj =
    part.state === 'output-available' && part.output && typeof part.output === 'object'
      ? (part.output as { status?: unknown; answers?: unknown })
      : null;
  const skipped = outObj?.status === 'skipped';
  const answers = Array.isArray(outObj?.answers)
    ? (outObj.answers as Array<{ question?: unknown; selected?: unknown; other_text?: unknown }>)
    : [];

  return (
    <div className="my-1 rounded-xl border border-border/75 bg-muted/35 px-2.5 py-2 text-[11.5px]">
      <div className="flex items-center gap-1.5 font-medium text-foreground/85">
        <HelpCircle size={12.5} className="shrink-0 text-muted-foreground" />
        <span className="truncate">
          {skipped
            ? t('workbench.question.skippedSummary', {
                title,
                defaultValue: `${title}（已跳过，按默认方案继续）`,
              })
            : title}
        </span>
      </div>
      {!skipped && answers.length > 0 && (
        <div className="mt-1.5 space-y-1">
          {answers.map((ans, idx) => {
            const qText =
              typeof ans.question === 'string'
                ? ans.question
                : t('workbench.question.questionIndex', { index: idx + 1, defaultValue: `问题 ${idx + 1}` });
            const selected = Array.isArray(ans.selected) ? ans.selected.map(String).filter(Boolean) : [];
            const other = typeof ans.other_text === 'string' ? ans.other_text.trim() : '';
            const combined = [
              ...selected,
              ...(other ? [t('workbench.question.otherPrefix', { text: other, defaultValue: `补充：${other}` })] : []),
            ];
            return (
              <div key={idx} className="flex flex-col gap-0.5 text-muted-foreground">
                <span className="text-[11px]">{qText}</span>
                <div className="flex flex-wrap gap-1">
                  {combined.map((label, cIdx) => (
                    <span
                      key={cIdx}
                      className="inline-flex rounded-md border border-border/80 bg-background px-1.5 py-0.5 text-[11px] font-medium text-foreground"
                    >
                      {label}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

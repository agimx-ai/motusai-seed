import type { DynamicToolUIPart } from 'ai';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CircleStop,
  Compass,
  Loader2,
  MessageSquarePlus,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn, Tooltip, useReducedMotion } from '@motus-ai/seed-sdk/react';
import {
  PRESENT_PLAN_APPROVE_VALUE,
  PRESENT_PLAN_DECISION_QUESTION_ID,
  PRESENT_PLAN_REVISE_VALUE,
  type BuiltinAgentPendingQuestion,
  type BuiltinAgentQuestionResponseItem,
} from '../../../shared/agent-runtime';
import { MessageResponse } from './ai-elements/Message';

const LEGACY_PLAN_APPROVE_LABEL = '确认并开始构建';

function extractPendingPlanContent(question: BuiltinAgentPendingQuestion, fallbackTitle: string) {
  const title = question.title?.trim() || fallbackTitle;
  const summary = question.plan_summary?.trim() || '';
  const steps = Array.isArray(question.plan_steps)
    ? question.plan_steps.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  const markdown = question.plan_markdown?.trim() || '';
  return { title, summary, steps, markdown };
}

export type WorkbenchPlanDocumentProps = {
  question: BuiltinAgentPendingQuestion;
  compact?: boolean;
};

/**
 * Full-height inline plan document rendered inside the scrollable conversation stream
 * so the user can read the complete proposal naturally without a small nested scroll box.
 */
export function WorkbenchPlanDocument({ question, compact = false }: WorkbenchPlanDocumentProps) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const containerRef = useRef<HTMLDivElement>(null);
  const { title, summary, steps, markdown } = extractPendingPlanContent(
    question,
    t('workbench.planCard.title', '构建方案确认'),
  );

  useEffect(() => {
    const rafId = window.requestAnimationFrame(() => {
      if (typeof containerRef.current?.scrollIntoView === 'function') {
        containerRef.current.scrollIntoView({
          block: 'start',
          behavior: reducedMotion ? 'auto' : 'smooth',
        });
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [question.tool_call_id, reducedMotion]);

  return (
    <motion.div
      ref={containerRef}
      data-testid="workbench-plan-document"
      initial={reducedMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="scroll-mt-3 overflow-hidden rounded-2xl border border-black/[0.08] bg-card shadow-[0_1px_2px_rgba(0,0,0,0.03)] dark:border-white/[0.1]"
    >
      <div
        className={cn(
          'flex items-center justify-between gap-2 border-b border-black/[0.06] dark:border-white/[0.08]',
          compact ? 'px-3.5 pt-3 pb-2.5' : 'px-5 pt-4 pb-3',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Compass className="size-4 shrink-0 text-muted-foreground/75" />
          <span
            className={cn(
              'truncate font-semibold tracking-[-0.01em] text-foreground',
              compact ? 'text-[13.5px]' : 'text-[15px]',
            )}
          >
            {title}
          </span>
        </div>
        <span className="shrink-0 rounded-full bg-black/[0.045] px-2 py-0.5 text-[11px] font-medium text-muted-foreground dark:bg-white/[0.08]">
          {t('workbench.planCard.badge', '待确认')}
        </span>
      </div>

      <div className={cn(compact ? 'space-y-3 px-3.5 py-3 text-[12.5px]' : 'space-y-3.5 px-5 py-4 text-[13px]')}>
        {summary && <p className="leading-[1.65] text-foreground/90">{summary}</p>}

        {steps.length > 0 && (
          <ol className="space-y-1.5">
            {steps.map((step, idx) => (
              <li
                key={`${idx}-${step.slice(0, 24)}`}
                className="flex items-start gap-2 leading-relaxed text-foreground/90"
              >
                <span className="mt-0.5 inline-flex size-4.5 shrink-0 items-center justify-center rounded-full bg-black/[0.045] text-[10.5px] font-medium tabular-nums text-muted-foreground dark:bg-white/[0.08]">
                  {idx + 1}
                </span>
                <span className="min-w-0 flex-1">{step}</span>
              </li>
            ))}
          </ol>
        )}

        {markdown && (
          <div
            className={cn(
              Boolean(summary || steps.length > 0) && 'border-t border-black/[0.06] pt-3.5 dark:border-white/[0.08]',
            )}
          >
            <MessageResponse className={compact ? 'text-[12.5px]' : 'text-[13px]'}>{markdown}</MessageResponse>
          </div>
        )}
      </div>
    </motion.div>
  );
}

export type WorkbenchPlanCardProps = {
  question: BuiltinAgentPendingQuestion;
  compact?: boolean;
  submitting?: boolean;
  onSubmit: (answers: BuiltinAgentQuestionResponseItem[]) => Promise<void> | void;
  onDismiss?: () => void;
};

/**
 * Compact bottom confirmation bar paired with `WorkbenchPlanDocument`.
 * Allows stopping the run, expanding an inline revision note, or confirming build execution.
 */
export function WorkbenchPlanCard({
  question,
  compact = false,
  submitting = false,
  onSubmit,
  onDismiss,
}: WorkbenchPlanCardProps) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const [reviseOpen, setReviseOpen] = useState(false);
  const [reviseNote, setReviseNote] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setReviseOpen(false);
    setReviseNote('');
  }, [question.tool_call_id]);

  useEffect(() => {
    if (!reviseOpen) return;
    const id = window.setTimeout(() => textareaRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [reviseOpen]);

  const decisionQuestionText = t('workbench.planCard.decisionPrompt', '是否按此方案开始构建？');

  const handleApprove = async () => {
    if (submitting) return;
    await onSubmit([
      {
        question_id: PRESENT_PLAN_DECISION_QUESTION_ID,
        question: decisionQuestionText,
        selected: [PRESENT_PLAN_APPROVE_VALUE],
      },
    ]);
  };

  const handleSubmitRevise = async () => {
    if (submitting) return;
    const note = reviseNote.trim();
    if (!note) return;
    await onSubmit([
      {
        question_id: PRESENT_PLAN_DECISION_QUESTION_ID,
        question: decisionQuestionText,
        selected: [PRESENT_PLAN_REVISE_VALUE],
        other_text: note,
      },
    ]);
  };

  const stopButton = onDismiss ? (
    <Tooltip content={t('workbench.question.stopTooltip', '停止本次运行')} side="top">
      <button
        type="button"
        disabled={submitting}
        onClick={onDismiss}
        aria-label={t('workbench.question.stop', '停止')}
        className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium text-destructive/85 transition-colors hover:bg-destructive/[0.08] hover:text-destructive disabled:opacity-50 dark:text-rose-400/90 dark:hover:bg-rose-500/[0.14] dark:hover:text-rose-300"
      >
        <CircleStop size={14} strokeWidth={2} />
        <span>{t('workbench.question.stop', '停止')}</span>
      </button>
    </Tooltip>
  ) : null;

  return (
    <motion.div
      data-testid="workbench-plan-card"
      initial={reducedMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reducedMotion ? undefined : { opacity: 0, y: 6 }}
      transition={{ duration: reducedMotion ? 0 : 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="overflow-hidden rounded-2xl border border-black/[0.08] bg-card shadow-[var(--overlay-shadow)] dark:border-white/[0.1]"
    >
      {reviseOpen ? (
        <motion.div
          key="plan-revise"
          initial={reducedMotion ? false : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reducedMotion ? 0 : 0.14, ease: 'easeOut' }}
          className={compact ? 'p-3' : 'p-3.5'}
        >
          <textarea
            ref={textareaRef}
            value={reviseNote}
            disabled={submitting}
            onChange={(event) => setReviseNote(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                setReviseOpen(false);
              } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void handleSubmitRevise();
              }
            }}
            rows={compact ? 2 : 3}
            placeholder={t(
              'workbench.planCard.revisePlaceholder',
              '说说你想调整的地方，例如界面布局、数据结构或交互方式…',
            )}
            className="w-full resize-none rounded-xl border border-black/[0.08] bg-black/[0.02] px-3 py-2 text-[12.5px] leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:border-foreground/30 focus:bg-background focus:outline-none dark:border-white/[0.1] dark:bg-white/[0.03]"
          />
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <div>{stopButton}</div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setReviseOpen(false)}
                className="inline-flex h-7 cursor-pointer items-center rounded-full px-3 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-40 dark:hover:bg-white/[0.08]"
              >
                {t('common.cancel', '取消')}
              </button>
              <button
                type="button"
                disabled={submitting || !reviseNote.trim()}
                onClick={() => void handleSubmitRevise()}
                className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[11.5px] font-medium text-background transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {submitting && <Loader2 className="size-3 animate-spin" />}
                <span>{t('workbench.planCard.submitRevise', '提交修改意见')}</span>
              </button>
            </div>
          </div>
        </motion.div>
      ) : (
        <div className={cn('flex flex-wrap items-center justify-between gap-2', compact ? 'px-3 py-2.5' : 'px-3.5 py-2.5')}>
          <div>{stopButton}</div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              data-testid="workbench-plan-revise-btn"
              onClick={() => setReviseOpen(true)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-black/[0.1] bg-background px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-black/[0.04] disabled:opacity-45 dark:border-white/[0.12] dark:hover:bg-white/[0.06]"
            >
              <MessageSquarePlus className="size-3.5 text-muted-foreground" />
              <span>{t('workbench.planCard.reviseAction', '补充修改')}</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              data-testid="workbench-plan-approve-btn"
              onClick={() => void handleApprove()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[12px] font-medium text-background transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Check size={13} strokeWidth={2.25} />
              )}
              <span>{t('workbench.planCard.approveAction', '确认并开始构建')}</span>
            </button>
          </div>
        </div>
      )}
    </motion.div>
  );
}

function parsePlanPartInput(input: unknown): {
  title: string;
  summary: string;
  steps: string[];
  markdown: string;
} {
  if (!input || typeof input !== 'object') {
    return { title: '', summary: '', steps: [], markdown: '' };
  }
  const rec = input as Record<string, unknown>;
  const title = typeof rec.title === 'string' ? rec.title.trim() : '';
  const summary = typeof rec.summary === 'string' ? rec.summary.trim() : '';
  const markdown = typeof rec.plan_markdown === 'string' ? rec.plan_markdown.trim() : '';
  const steps = Array.isArray(rec.steps)
    ? rec.steps.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];
  return { title, summary, steps, markdown };
}

function parsePlanPartOutput(output: unknown): {
  approved: boolean;
  revisedNote?: string;
} | null {
  if (!output || typeof output !== 'object') return null;
  const rec = output as Record<string, unknown>;
  if (rec.status === 'approved' || rec.decision === 'approve' || rec.approved === true) {
    return { approved: true };
  }
  if (rec.status === 'revise' || rec.decision === 'revise' || rec.approved === false) {
    const rawFeedback =
      typeof rec.feedback === 'string' && rec.feedback.trim()
        ? rec.feedback.trim()
        : typeof rec.note === 'string' && rec.note.trim()
          ? rec.note.trim()
          : undefined;
    return {
      approved: false,
      ...(rawFeedback ? { revisedNote: rawFeedback } : {}),
    };
  }
  const answers = Array.isArray(rec.answers) ? rec.answers : [];
  const first = answers[0] && typeof answers[0] === 'object' ? (answers[0] as Record<string, unknown>) : null;
  if (!first) return null;
  const selected = Array.isArray(first.selected) ? first.selected : [];
  const otherText = typeof first.other_text === 'string' ? first.other_text.trim() : '';
  const approved =
    !otherText &&
    (selected.includes(PRESENT_PLAN_APPROVE_VALUE) || selected.includes(LEGACY_PLAN_APPROVE_LABEL));
  return {
    approved,
    ...(otherText ? { revisedNote: otherText } : {}),
  };
}

export function WorkbenchAnsweredPlanSummary({ part }: { part: DynamicToolUIPart }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const parsedInput = parsePlanPartInput(part.input);
  const parsedOutput = part.state === 'output-available' ? parsePlanPartOutput(part.output) : null;
  const title = parsedInput.title || t('workbench.planCard.title', '构建方案');
  const hasDetails =
    parsedInput.summary.length > 0 ||
    parsedInput.steps.length > 0 ||
    parsedInput.markdown.length > 0 ||
    Boolean(parsedOutput?.revisedNote);

  return (
    <div
      data-testid="workbench-answered-plan-summary"
      className="overflow-hidden rounded-2xl border border-black/[0.08] bg-muted/25 text-[12px] dark:border-white/[0.1]"
    >
      <button
        type="button"
        disabled={!hasDetails}
        onClick={() => hasDetails && setExpanded((prev) => !prev)}
        className={cn(
          'flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors',
          hasDetails ? 'hover:bg-muted/40' : 'cursor-default',
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Compass className="size-3.5 shrink-0 text-muted-foreground/75" />
          <span className="truncate font-medium text-foreground">{title}</span>
        </div>
        {(parsedOutput || hasDetails) && (
          <div className="flex shrink-0 items-center gap-2">
            {parsedOutput && (
              <span
                className={cn(
                  'inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                  parsedOutput.approved
                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
                )}
              >
                {parsedOutput.approved
                  ? t('workbench.planCard.statusApproved', '已确认构建')
                  : t('workbench.planCard.statusRevised', '已提出修改')}
              </span>
            )}
            {hasDetails && (
              <span className="shrink-0 text-muted-foreground">
                {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </span>
            )}
          </div>
        )}
      </button>

      {expanded && hasDetails && (
        <div className="space-y-2 border-t border-black/[0.06] px-3 py-2.5 text-[12px] dark:border-white/[0.08]">
          {parsedInput.summary && (
            <p className="leading-relaxed text-foreground/90">{parsedInput.summary}</p>
          )}
          {parsedInput.steps.length > 0 && (
            <ol className="space-y-1 text-foreground/85">
              {parsedInput.steps.map((step, idx) => (
                <li key={`${idx}-${step.slice(0, 20)}`} className="flex items-start gap-1.5">
                  <span className="font-mono text-[11px] text-muted-foreground">{idx + 1}.</span>
                  <span className="min-w-0 flex-1">{step}</span>
                </li>
              ))}
            </ol>
          )}
          {parsedInput.markdown && (
            <div
              className={cn(
                Boolean(parsedInput.summary || parsedInput.steps.length > 0) &&
                  'border-t border-black/[0.06] pt-2 dark:border-white/[0.08]',
              )}
            >
              <MessageResponse className="text-[11.5px]">{parsedInput.markdown}</MessageResponse>
            </div>
          )}
          {parsedOutput?.revisedNote && (
            <div className="rounded-lg bg-amber-500/8 px-2.5 py-1.5 text-[11.5px] text-foreground/90">
              <span className="font-medium text-amber-700 dark:text-amber-300">
                {t('workbench.planCard.reviseLabel', '修改意见：')}
              </span>
              {parsedOutput.revisedNote}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

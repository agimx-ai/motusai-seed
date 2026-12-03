import type { DynamicToolUIPart } from 'ai';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Loader2,
  MessageSquarePlus,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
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

export type WorkbenchPlanCardProps = {
  question: BuiltinAgentPendingQuestion;
  submitting?: boolean;
  onSubmit: (answers: BuiltinAgentQuestionResponseItem[]) => Promise<void> | void;
  onDismiss?: () => void;
};

export function WorkbenchPlanCard({
  question,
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

  const title = question.title?.trim() || t('workbench.planCard.title', '构建方案确认');
  const summary = question.plan_summary?.trim() || '';
  const steps = Array.isArray(question.plan_steps)
    ? question.plan_steps.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  const markdown = question.plan_markdown?.trim() || '';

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

  return (
    <motion.div
      data-testid="workbench-plan-card"
      initial={reducedMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reducedMotion ? undefined : { opacity: 0, y: 6 }}
      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="flex flex-col overflow-hidden rounded-[20px] border border-border/80 bg-card shadow-[0_8px_28px_rgba(0,0,0,0.08)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 border-b border-border/60 bg-muted/25 px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-[#007aff]/12 text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]">
            <Compass className="size-3.5" />
          </span>
          <span className="truncate text-[13px] font-semibold text-foreground">{title}</span>
          <span className="shrink-0 rounded-full bg-[#007aff]/10 px-2 py-0.5 text-[10.5px] font-medium text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]">
            {t('workbench.planCard.badge', '待确认')}
          </span>
        </div>
        {onDismiss && (
          <Tooltip content={t('common.close', '关闭')} side="left">
            <button
              type="button"
              onClick={onDismiss}
              disabled={submitting}
              aria-label={t('common.close', '关闭')}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
            >
              <X className="size-3.5" />
            </button>
          </Tooltip>
        )}
      </div>

      {/* Scrollable plan details */}
      <div className="max-h-[280px] space-y-2.5 overflow-x-hidden overflow-y-auto px-3.5 py-3 text-[12.5px]">
        {summary && (
          <p className="font-medium leading-relaxed text-foreground">{summary}</p>
        )}

        {steps.length > 0 && (
          <ol className="space-y-1.5">
            {steps.map((step, idx) => (
              <li key={`${idx}-${step.slice(0, 24)}`} className="flex items-start gap-2 text-[12px] leading-relaxed text-foreground/90">
                <span className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold text-muted-foreground">
                  {idx + 1}
                </span>
                <span className="min-w-0 flex-1">{step}</span>
              </li>
            ))}
          </ol>
        )}

        {markdown && (
          <div className="rounded-xl border border-border/50 bg-muted/20 px-3 py-2">
            <MessageResponse className="text-[12px]">{markdown}</MessageResponse>
          </div>
        )}
      </div>

      {/* Inline revise input */}
      <AnimatePresence initial={false}>
        {reviseOpen && (
          <motion.div
            initial={reducedMotion ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reducedMotion ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: 0.16 }}
            className="overflow-hidden border-t border-border/60 bg-muted/15 px-3.5 py-2.5"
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
                } else if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  void handleSubmitRevise();
                }
              }}
              rows={2}
              placeholder={t(
                'workbench.planCard.revisePlaceholder',
                '说说你想调整的地方，例如界面布局、数据结构或交互方式…',
              )}
              className="w-full resize-none rounded-xl border border-border/80 bg-background px-2.5 py-2 text-[12px] leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:border-[#007aff]/60 focus:outline-none"
            />
            <div className="mt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setReviseOpen(false)}
                className="inline-flex h-7 items-center rounded-lg px-2.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              >
                {t('common.cancel', '取消')}
              </button>
              <button
                type="button"
                disabled={submitting || !reviseNote.trim()}
                onClick={() => void handleSubmitRevise()}
                className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-foreground px-3 text-[11.5px] font-medium text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {submitting && <Loader2 className="size-3 animate-spin" />}
                <span>{t('workbench.planCard.submitRevise', '提交修改意见')}</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Primary actions */}
      {!reviseOpen && (
        <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/15 px-3.5 py-2.5">
          <button
            type="button"
            disabled={submitting}
            data-testid="workbench-plan-revise-btn"
            onClick={() => setReviseOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-border/80 bg-background px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-muted/70 disabled:opacity-40"
          >
            <MessageSquarePlus className="size-3.5 text-muted-foreground" />
            <span>{t('workbench.planCard.reviseAction', '补充修改')}</span>
          </button>
          <button
            type="button"
            disabled={submitting}
            data-testid="workbench-plan-approve-btn"
            onClick={() => void handleApprove()}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#007aff] px-3.5 text-[12px] font-medium text-white shadow-xs transition-colors hover:bg-[#006be0] disabled:opacity-50 dark:bg-[#0a84ff] dark:hover:bg-[#1a8eff]"
          >
            {submitting ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" />
            )}
            <span>{t('workbench.planCard.approveAction', '确认并开始构建')}</span>
          </button>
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
      className="my-1.5 overflow-hidden rounded-2xl border border-border/70 bg-muted/25 text-[12px]"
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
          <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-md bg-[#007aff]/10 text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]">
            <Compass className="size-3" />
          </span>
          <span className="truncate font-medium text-foreground">{title}</span>
          {parsedOutput && (
            <span
              className={cn(
                'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                parsedOutput.approved
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'bg-amber-500/12 text-amber-700 dark:text-amber-300',
              )}
            >
              {parsedOutput.approved && <Check className="size-2.5" />}
              {parsedOutput.approved
                ? t('workbench.planCard.statusApproved', '已确认构建')
                : t('workbench.planCard.statusRevised', '已提出修改')}
            </span>
          )}
        </div>
        {hasDetails && (
          <span className="shrink-0 text-muted-foreground">
            {expanded ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
          </span>
        )}
      </button>

      {expanded && hasDetails && (
        <div className="space-y-2 border-t border-border/50 px-3 py-2.5 text-[12px]">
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
            <div className="rounded-lg border border-border/40 bg-background/60 px-2.5 py-2">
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

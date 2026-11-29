import { Check, HelpCircle, Loader2, SkipForward } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { DynamicToolUIPart } from 'ai';
import { cn } from '@motus-ai/seed-sdk/react';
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
};

/**
 * Interactive multi-question clarification card shown directly above the composer when either
 * Edit Mode (`workbench-build`) or Business Copilot (`workbench-copilot`) invokes `ask_user`.
 */
export function WorkbenchQuestionCard({
  question,
  compact = false,
  submitting = false,
  onSubmit,
  onSkip,
}: WorkbenchQuestionCardProps) {
  const [selections, setSelections] = useState<Record<string, string[]>>({});
  const [otherTexts, setOtherTexts] = useState<Record<string, string>>({});

  useEffect(() => {
    setSelections({});
    setOtherTexts({});
  }, [question.question_id]);

  const toggleOption = (questionId: string, label: string, multiSelect: boolean) => {
    if (submitting) return;
    setSelections((prev) => {
      const current = prev[questionId] ?? [];
      if (multiSelect) {
        const next = current.includes(label)
          ? current.filter((item) => item !== label)
          : [...current, label];
        return { ...prev, [questionId]: next };
      }
      return {
        ...prev,
        [questionId]: current.includes(label) ? [] : [label],
      };
    });
  };

  const canSubmit =
    question.questions.length > 0 &&
    question.questions.every((item) => {
      const picked = selections[item.id]?.length ?? 0;
      const custom = (otherTexts[item.id] ?? '').trim().length > 0;
      return picked > 0 || custom;
    });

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

  return (
    <div
      role="region"
      aria-label={question.title || '需要你确认细节'}
      data-slot="workbench-question-card"
      className={cn(
        'rounded-2xl border border-black/[0.08] bg-card shadow-[0_8px_28px_-12px_rgba(0,0,0,0.16)] dark:border-white/[0.1] dark:shadow-[0_12px_32px_-12px_rgba(0,0,0,0.55)]',
        compact ? 'p-2.5' : 'p-3',
      )}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#007aff]/12 text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#60a5fa]">
            <HelpCircle size={12.5} />
          </span>
          <span className="truncate text-[12.5px] font-semibold text-foreground">
            {question.title || '需要你确认以下问题'}
          </span>
        </div>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground">
          {question.questions.length} 项
        </span>
      </div>

      <div className={cn('space-y-3 overflow-y-auto pr-0.5', compact ? 'max-h-[240px]' : 'max-h-[320px]')}>
        {question.questions.map((item, qIndex) => {
          const picked = selections[item.id] ?? [];
          const customText = otherTexts[item.id] ?? '';
          const multi = Boolean(item.multi_select);
          return (
            <div key={item.id} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 text-[12px] font-medium text-foreground">
                <span>
                  {question.questions.length > 1 ? `${qIndex + 1}. ` : ''}
                  {item.question}
                </span>
                {multi && (
                  <span className="shrink-0 text-[10.5px] font-normal text-muted-foreground">可多选</span>
                )}
              </div>
              <div className="grid gap-1">
                {item.options.map((opt) => {
                  const active = picked.includes(opt.label);
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      disabled={submitting}
                      aria-pressed={active}
                      onClick={() => toggleOption(item.id, opt.label, multi)}
                      className={cn(
                        'flex w-full cursor-pointer items-start gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-colors disabled:opacity-55',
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
                        <span className="block text-[12px] leading-snug font-medium">{opt.label}</span>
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
              {item.allow_other !== false && (
                <input
                  type="text"
                  disabled={submitting}
                  value={customText}
                  onChange={(event) =>
                    setOtherTexts((prev) => ({ ...prev, [item.id]: event.target.value }))
                  }
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && canSubmit) {
                      event.preventDefault();
                      handleConfirm();
                    }
                  }}
                  placeholder="其他 / 自定义补充说明…"
                  aria-label={`${item.question} 自定义补充`}
                  className="w-full rounded-xl border border-border/80 bg-background px-2.5 py-1.5 text-[12px] text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-[#007aff]/60 disabled:opacity-55"
                />
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-border/65 pt-2">
        <button
          type="button"
          disabled={submitting}
          onClick={onSkip}
          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full px-2.5 text-[11.5px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
        >
          <SkipForward size={12} />
          <span>跳过</span>
        </button>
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
          <span>确认并继续</span>
        </button>
      </div>
    </div>
  );
}

/**
 * Compact persisted/live summary block rendered inside assistant chat messages for `ask_user` calls.
 */
export function WorkbenchAnsweredQuestionSummary({ part }: { part: DynamicToolUIPart }) {
  const inputObj = part.input && typeof part.input === 'object' ? (part.input as Record<string, unknown>) : null;
  const title = typeof inputObj?.title === 'string' && inputObj.title.trim() ? inputObj.title.trim() : '澄清问题';

  if (part.state === 'input-streaming' || part.state === 'input-available') {
    return (
      <div className="my-1 flex items-center gap-2 rounded-xl border border-[#007aff]/30 bg-[#007aff]/[0.07] px-2.5 py-2 text-[12px] text-[#0066d6] dark:border-[#0a84ff]/35 dark:text-[#66b0ff]">
        <HelpCircle size={13.5} className="shrink-0" />
        <span className="truncate font-medium">等待你确认：{title}</span>
      </div>
    );
  }

  if (part.state === 'output-error') {
    return (
      <div className="my-1 rounded-xl border border-border/75 bg-muted/45 px-2.5 py-1.5 text-[11.5px] text-muted-foreground">
        已取消确认：{title}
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
        <span className="truncate">{skipped ? `${title}（已跳过，按默认方案继续）` : title}</span>
      </div>
      {!skipped && answers.length > 0 && (
        <div className="mt-1.5 space-y-1">
          {answers.map((ans, idx) => {
            const qText = typeof ans.question === 'string' ? ans.question : `问题 ${idx + 1}`;
            const selected = Array.isArray(ans.selected) ? ans.selected.map(String).filter(Boolean) : [];
            const other = typeof ans.other_text === 'string' ? ans.other_text.trim() : '';
            const combined = [...selected, ...(other ? [`补充：${other}`] : [])];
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

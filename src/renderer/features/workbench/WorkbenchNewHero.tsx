import { ArrowUp, ChevronDown, LayoutGrid, Loader2, Plus, Sparkles, Upload } from 'lucide-react';
import { motion } from 'motion/react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  useReducedMotion,
} from '@motus-ai/seed-sdk/react';
import { WORKBENCH_TEMPLATE_IDS, type WorkbenchTemplateId } from '@motus-ai/workbench-sdk/contracts';
import type { BuiltinAgentModelSummary } from '../../../shared/agent-runtime';
import { AppLogo } from '../../components/AppBrand';

export const WORKBENCH_COMPOSER_SPRING = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 32,
  mass: 0.85,
};

type WorkbenchNewHeroProps = {
  busy: boolean;
  onSubmitPrompt: (input: { prompt: string; template: WorkbenchTemplateId; model?: string }) => void;
  onImportSeedApp: () => void;
};

export function WorkbenchNewHero({ busy, onSubmitPrompt, onImportSeedApp }: WorkbenchNewHeroProps) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const [prompt, setPrompt] = useState('');
  const [template, setTemplate] = useState<WorkbenchTemplateId>('blank');
  const [models, setModels] = useState<BuiltinAgentModelSummary[]>([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
    void window.motusSeed
      ?.agentSettingsSnapshot()
      .then((snap) => setModels(snap.models ?? []))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const submitText = (text: string, overrideTemplate?: WorkbenchTemplateId) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    onSubmitPrompt({
      prompt: trimmed,
      template: overrideTemplate ?? template,
      ...(selectedModel ? { model: selectedModel } : {}),
    });
  };

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitText(prompt);
  };

  const quickExamples: Array<{ label: string; prompt: string; template: WorkbenchTemplateId }> = [
    {
      label: t('workbench.hero.examples.dashboardLabel'),
      prompt: t('workbench.hero.examples.dashboardPrompt'),
      template: 'data-dashboard',
    },
    {
      label: t('workbench.hero.examples.crudLabel'),
      prompt: t('workbench.hero.examples.crudPrompt'),
      template: 'crud-table',
    },
    {
      label: t('workbench.hero.examples.splitLabel'),
      prompt: t('workbench.hero.examples.splitPrompt'),
      template: 'split-workspace',
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center px-6 pb-12">
      {/* Brand Title Row */}
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reducedMotion ? undefined : { opacity: 0, y: -12 }}
        transition={{ duration: reducedMotion ? 0 : 0.22 }}
        className="mb-7 flex items-center gap-2.5"
      >
        <div className="flex h-8 w-7 shrink-0 items-center justify-center overflow-visible text-foreground">
          <div className="origin-center scale-[0.52]">
            <AppLogo />
          </div>
        </div>
        <h2 className="m-0 text-[24px] font-semibold tracking-tight text-foreground">
          {t('workbench.hero.title')}
        </h2>
        <span className="rounded-full border border-border bg-secondary px-2 py-0.5 text-[11px] font-medium text-secondary-foreground">
          {t('workbench.hero.badge')}
        </span>
      </motion.div>

      {/* Centered Composer Card (morphs smoothly to bottom floating pill via shared layoutId) */}
      <motion.form
        layoutId={reducedMotion ? undefined : 'workbench-composer-shell'}
        transition={WORKBENCH_COMPOSER_SPRING}
        onSubmit={handleFormSubmit}
        className="w-full max-w-[680px] rounded-[22px] border border-border bg-card shadow-[0_6px_28px_-12px_rgba(0,0,0,0.12)] transition-colors focus-within:border-ring"
      >
        <textarea
          ref={textareaRef}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submitText(prompt);
            }
          }}
          placeholder={t('workbench.hero.placeholder')}
          rows={3}
          disabled={busy}
          className="block w-full resize-none bg-transparent px-5 pt-4 pb-2 text-[14px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-60"
        />

        <div className="flex items-center justify-between gap-3 px-3.5 pb-3 pt-1">
          {/* Left Controls: + menu & template mode selector */}
          <div className="relative flex items-center gap-2" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              disabled={busy}
              aria-label={t('workbench.hero.moreOptions')}
              aria-expanded={menuOpen}
              className="grid h-8 w-8 place-items-center rounded-full border border-border bg-muted/50 text-foreground transition-colors hover:bg-muted disabled:opacity-50"
            >
              <Plus size={15} strokeWidth={2} />
            </button>

            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              disabled={busy}
              className="inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground disabled:opacity-50"
            >
              <LayoutGrid size={13} />
              <span>{t(`workbench.templates.${template}`)}</span>
              <ChevronDown size={12} />
            </button>

            {menuOpen && (
              <div className="absolute bottom-10 left-0 z-30 w-60 rounded-xl border border-border bg-card p-1.5 shadow-xl">
                <div className="px-2.5 py-1 text-[10.5px] font-medium uppercase tracking-wider text-muted-foreground">
                  {t('workbench.createModal.templateLabel')}
                </div>
                {WORKBENCH_TEMPLATE_IDS.map((tpl) => (
                  <button
                    key={tpl}
                    type="button"
                    onClick={() => {
                      setTemplate(tpl);
                      setMenuOpen(false);
                    }}
                    className={`flex w-full flex-col items-start rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                      template === tpl
                        ? 'bg-accent font-medium text-accent-foreground'
                        : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                    }`}
                  >
                    <span>{t(`workbench.templates.${tpl}`)}</span>
                    <span className="line-clamp-1 text-[10.5px] opacity-75">
                      {t(`workbench.templates.${tpl}Desc`)}
                    </span>
                  </button>
                ))}
                <div className="my-1 border-t border-border" />
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onImportSeedApp();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-foreground transition-colors hover:bg-muted"
                >
                  <Upload size={13} />
                  <span>{t('workbench.importSeedApp')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Right Controls: Model Picker + Circular Send Button */}
          <div className="flex items-center gap-2">
            {models.length > 0 && (
              <Select
                value={selectedModel || '__default__'}
                onValueChange={(val) => setSelectedModel(val === '__default__' ? '' : val)}
                disabled={busy}
              >
                <SelectTrigger
                  size="sm"
                  aria-label={t('workbench.builder.defaultModel')}
                  className="h-8 w-auto max-w-[190px] rounded-full border-transparent bg-transparent px-2.5 text-xs text-muted-foreground shadow-none hover:bg-muted/60 hover:text-foreground"
                >
                  <SelectValue placeholder={t('workbench.builder.defaultModel')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__default__">{t('workbench.builder.defaultModel')}</SelectItem>
                  {models.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name || m.id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button
              type="submit"
              size="icon"
              disabled={busy || !prompt.trim()}
              aria-label={t('workbench.builder.send')}
              className="rounded-full"
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : <ArrowUp size={16} strokeWidth={2.2} />}
            </Button>
          </div>
        </div>
      </motion.form>

      {/* Quick Start Prompt Pills */}
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reducedMotion ? undefined : { opacity: 0, y: 8 }}
        transition={{ duration: reducedMotion ? 0 : 0.2 }}
        className="mt-4 flex max-w-[680px] flex-wrap items-center justify-center gap-2"
      >
        {quickExamples.map((item) => (
          <button
            key={item.label}
            type="button"
            disabled={busy}
            onClick={() => submitText(item.prompt, item.template)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-card/80 px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-muted/50 hover:text-foreground disabled:opacity-50"
          >
            <Sparkles size={12} className="text-foreground/70" />
            <span>{item.label}</span>
          </button>
        ))}
      </motion.div>
    </div>
  );
}

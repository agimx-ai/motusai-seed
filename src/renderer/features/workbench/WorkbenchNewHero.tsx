import {
  AlertTriangle,
  Check,
  Database,
  FileArchive,
  FileSpreadsheet,
  FileText,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { resolvePreferredThinkingLevel, useReducedMotion } from '@motus-ai/seed-sdk/react';
import type { BuiltinAgentModelSummary } from '../../../shared/agent-runtime';
import type {
  WorkbenchBuildAttachment,
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
} from '../../../shared/contracts';
import { AppLogo } from '../../components/AppBrand';
import { PromptComposer } from '../../components/PromptComposer';
import {
  buildAgentCapabilityLabels,
  buildAgentPickerModels,
  buildAgentThinkingLabels,
} from '../../components/agent-model-picker';
import {
  MAX_WORKBENCH_ATTACHMENTS,
  WORKBENCH_ATTACHMENT_ACCEPT,
  WORKBENCH_TEXT_ATTACHMENT_ACCEPT,
  modelSupportsImageInput,
  readWorkbenchAttachmentsFromFiles,
  resolveActiveAgentModel,
  type WorkbenchAttachmentDraft,
} from './workbench-attachments';
import {
  MAX_WORKBENCH_DATASET_MENTIONS,
  applyMentionSelection,
  datasetItemToAttachment,
  detectActiveMention,
  filterDatasetsByQuery,
  formatDatasetTooltip,
  type ActiveMentionMatch,
} from './workbench-mentions';
import { WorkbenchMentionPopover } from './WorkbenchMentionPopover';
import { WorkbenchStyleThumbnail } from './WorkbenchStyleThumbnail';
import {
  HERO_COMPOSER_SCOPE,
  clearComposerDraft,
  readComposerDraft,
  readHeroPreferences,
  writeComposerDraft,
  writeHeroModel,
  writeHeroStyleId,
  writeHeroThinking,
} from './workbench-composer-store';
import {
  WORKBENCH_STYLE_PRESETS,
  getWorkbenchStylePreset,
  type WorkbenchStylePresetId,
} from './workbench-style-presets';

export const WORKBENCH_COMPOSER_SPRING = {
  type: 'spring' as const,
  stiffness: 320,
  damping: 32,
  mass: 0.85,
};

type WorkbenchNewHeroProps = {
  busy: boolean;
  resolvedTheme?: 'light' | 'dark';
  voiceShortcutLabel?: string;
  voiceTriggerSeq?: number;
  onSubmitPrompt: (input: {
    prompt: string;
    styleId: WorkbenchStylePresetId;
    stylePrompt: string;
    attachments?: WorkbenchBuildAttachment[];
    model?: string;
    thinking?: string;
  }) => void;
};

export function WorkbenchNewHero({
  busy,
  resolvedTheme = 'light',
  voiceShortcutLabel,
  voiceTriggerSeq = 0,
  onSubmitPrompt,
}: WorkbenchNewHeroProps) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const initialDraft = useMemo(() => readComposerDraft(HERO_COMPOSER_SCOPE), []);
  const initialHeroPrefs = useMemo(() => readHeroPreferences(), []);
  const [prompt, setPrompt] = useState(initialDraft.text);
  const [styleId, setStyleId] = useState<WorkbenchStylePresetId>(initialHeroPrefs.styleId);
  const [models, setModels] = useState<BuiltinAgentModelSummary[]>([]);
  const [selectedModel, setSelectedModel] = useState(initialHeroPrefs.model);
  const [selectedThinking, setSelectedThinking] = useState(initialHeroPrefs.thinking);
  const [attachments, setAttachments] = useState<WorkbenchAttachmentDraft[]>(initialDraft.attachments);
  const [selectedDatasets, setSelectedDatasets] = useState<WorkbenchDatasetCatalogItem[]>(initialDraft.selectedDatasets);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionMatch, setMentionMatch] = useState<ActiveMentionMatch | null>(null);
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [datasetCatalog, setDatasetCatalog] = useState<WorkbenchDatasetCatalogResult | null>(null);
  const [datasetLoading, setDatasetLoading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [composerExpanded, setComposerExpanded] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeModel = resolveActiveAgentModel(models, selectedModel);
  const supportsVision = modelSupportsImageInput(activeModel);
  const pickerModels = useMemo(
    () =>
      buildAgentPickerModels(models, {
        resolvedTheme,
        visionTagLabel: t('workbench.hero.visionModelTag'),
        textOnlyTagLabel: t('workbench.hero.textOnlyModelTag'),
        thinkingTagLabel: t('workbench.thinking.capabilityTag'),
        capabilityLabels: buildAgentCapabilityLabels(t),
      }),
    [models, resolvedTheme, t],
  );
  const thinkingLabels = useMemo(() => buildAgentThinkingLabels(t), [t]);
  const hasImageAttachments = attachments.some((item) => item.attachment.kind === 'image');
  const imageBlockedByModel = hasImageAttachments && !supportsVision;
  const selectedDatasetIds = useMemo(
    () => new Set(selectedDatasets.map((d) => d.datasetId)),
    [selectedDatasets],
  );
  const filteredDatasets = useMemo(
    () => filterDatasetsByQuery(datasetCatalog?.datasets ?? [], mentionMatch?.query ?? ''),
    [datasetCatalog?.datasets, mentionMatch?.query],
  );

  const loadDatasetCatalog = useCallback(async (refresh = false) => {
    const api = window.motusSeed?.workbenchListDatasets;
    if (!api) return;
    setDatasetLoading(true);
    try {
      const result = await api({ refresh });
      setDatasetCatalog(result);
    } catch (err) {
      setDatasetCatalog({
        status: 'error',
        datasets: [],
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setDatasetLoading(false);
    }
  }, []);

  const syncMentionFromText = useCallback(
    (nextValue: string, caretIndex: number) => {
      const match = detectActiveMention(nextValue, caretIndex);
      if (match) {
        setMentionMatch(match);
        setMentionActiveIndex(0);
        setMentionOpen(true);
        if (!datasetCatalog && !datasetLoading) {
          void loadDatasetCatalog(false);
        }
      } else {
        setMentionMatch((prev) => {
          if (prev) setMentionOpen(false);
          return null;
        });
      }
    },
    [datasetCatalog, datasetLoading, loadDatasetCatalog],
  );

  const handleSelectDataset = useCallback(
    (item: WorkbenchDatasetCatalogItem) => {
      const fromTyping = mentionMatch !== null;
      if (fromTyping) {
        const applied = applyMentionSelection(prompt, mentionMatch);
        setPrompt(applied.nextText);
        setMentionMatch(null);
        setMentionOpen(false);
        setSelectedDatasets((prev) => {
          if (prev.some((d) => d.datasetId === item.datasetId)) return prev;
          if (prev.length >= MAX_WORKBENCH_DATASET_MENTIONS) {
            toast.warning(t('workbench.mention.maxSelectedWarning', { max: MAX_WORKBENCH_DATASET_MENTIONS }));
            return prev;
          }
          return [...prev, item];
        });
        requestAnimationFrame(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(applied.nextCaret, applied.nextCaret);
          }
        });
      } else {
        setSelectedDatasets((prev) => {
          if (prev.some((d) => d.datasetId === item.datasetId)) {
            return prev.filter((d) => d.datasetId !== item.datasetId);
          }
          if (prev.length >= MAX_WORKBENCH_DATASET_MENTIONS) {
            toast.warning(t('workbench.mention.maxSelectedWarning', { max: MAX_WORKBENCH_DATASET_MENTIONS }));
            return prev;
          }
          return [...prev, item];
        });
      }
    },
    [mentionMatch, prompt, t],
  );

  useEffect(() => {
    textareaRef.current?.focus();
    void window.motusSeed
      ?.agentSettingsSnapshot()
      .then((snap) => {
        const nextModels = snap.models ?? [];
        setModels(nextModels);
        if (nextModels.length > 0) {
          let resolvedId = '';
          setSelectedModel((curr) => {
            if (curr && !nextModels.some((m) => m.id === curr)) {
              writeHeroModel('');
              resolvedId = '';
              return '';
            }
            resolvedId = curr;
            return curr;
          });
          const resolvedMeta = resolveActiveAgentModel(nextModels, resolvedId);
          setSelectedThinking((curr) => {
            const valid = resolvePreferredThinkingLevel(
              resolvedMeta?.thinking_levels,
              curr,
              resolvedMeta?.default_thinking_level,
            );
            if (valid !== curr) writeHeroThinking(valid);
            return valid;
          });
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    writeComposerDraft(HERO_COMPOSER_SCOPE, {
      text: prompt,
      selectedDatasets,
      attachments,
    });
  }, [attachments, prompt, selectedDatasets]);

  const handleSelectModel = useCallback((value: string) => {
    const nextModel = value === '__default__' ? '' : value;
    setSelectedModel(nextModel);
    writeHeroModel(nextModel);
  }, []);

  const handleSelectThinking = useCallback((level: string) => {
    setSelectedThinking(level);
    writeHeroThinking(level);
  }, []);

  const handleSelectStyle = useCallback((nextStyleId: WorkbenchStylePresetId) => {
    setStyleId(nextStyleId);
    writeHeroStyleId(nextStyleId);
  }, []);

  const appendFiles = async (fileList: FileList | File[]) => {
    const { items, warnings } = await readWorkbenchAttachmentsFromFiles(fileList, attachments.length, {
      allowImages: supportsVision,
      modelName: activeModel?.name || activeModel?.id,
    });
    for (const msg of warnings) toast.warning(msg);
    if (items.length > 0) {
      setAttachments((prev) => [...prev, ...items].slice(0, MAX_WORKBENCH_ATTACHMENTS));
    }
  };

  const handlePaste = (event: ClipboardEvent<HTMLFormElement>) => {
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      event.preventDefault();
      void appendFiles(files);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLFormElement>) => {
    if (busy) return;
    if (event.dataTransfer?.types?.includes('Files')) {
      event.preventDefault();
      setDragActive(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLFormElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node)) {
      setDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLFormElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (busy) return;
    if (event.dataTransfer?.files?.length) {
      void appendFiles(event.dataTransfer.files);
    }
  };

  const submitText = (text: string) => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0 && selectedDatasets.length === 0) || busy) return;
    if (imageBlockedByModel) {
      toast.warning(
        t('workbench.hero.imageUnsupportedWarning', {
          model: activeModel?.name || activeModel?.id || t('workbench.builder.defaultModel'),
        }),
      );
      return;
    }
    const preset = getWorkbenchStylePreset(styleId);
    const effectivePrompt =
      trimmed ||
      (selectedDatasets.length > 0
        ? '请基于我引用的真实企业数据集构建这个工作台应用。'
        : '请参考我上传的附件来构建这个工作台应用。');
    const outgoingAttachments: WorkbenchBuildAttachment[] = [
      ...attachments.map((item) => item.attachment),
      ...selectedDatasets.map(datasetItemToAttachment),
    ];
    clearComposerDraft(HERO_COMPOSER_SCOPE);
    setPrompt('');
    setAttachments([]);
    setSelectedDatasets([]);
    setMentionOpen(false);
    setMentionMatch(null);
    setComposerExpanded(false);
    const activeThinking = resolvePreferredThinkingLevel(
      activeModel?.thinking_levels,
      selectedThinking,
      activeModel?.default_thinking_level,
    );
    onSubmitPrompt({
      prompt: effectivePrompt,
      styleId,
      stylePrompt: preset.systemDirective,
      ...(outgoingAttachments.length > 0 ? { attachments: outgoingAttachments } : {}),
      ...(selectedModel ? { model: selectedModel } : {}),
      ...(activeThinking ? { thinking: activeThinking } : {}),
    });
  };

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitText(prompt);
  };

  return (
    <div className="@container flex h-full min-h-0 flex-1 flex-col items-center justify-center px-6 pb-10 sm:px-8">
      {/* Brand Title Row */}
      {!composerExpanded && (
        <motion.h2
          initial={reducedMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reducedMotion ? undefined : { opacity: 0, y: -12 }}
          transition={{ duration: reducedMotion ? 0 : 0.22 }}
          className="workbench-hero-title m-0 mb-7 flex items-center gap-2.5 text-[24px] font-semibold tracking-tight text-foreground @5xl:mb-8 @5xl:text-[26px]"
        >
          <AppLogo />
          <span>{t('workbench.hero.title')}</span>
        </motion.h2>
      )}

      {/* Centered Composer Card (morphs smoothly to bottom floating pill via shared layoutId) */}
      <motion.div
        layoutId={reducedMotion ? undefined : 'workbench-composer-shell'}
        transition={WORKBENCH_COMPOSER_SPRING}
        className="relative w-full max-w-[clamp(560px,62cqi,740px)]"
      >
        <PromptComposer
          value={prompt}
          textareaClassName="min-h-[58px] @5xl:min-h-[72px]"
          expanded={composerExpanded}
          onExpandedChange={setComposerExpanded}
          onChange={(val, caretIndex) => {
            setPrompt(val);
            syncMentionFromText(val, caretIndex);
          }}
          onTextareaClick={(caretIndex) => syncMentionFromText(prompt, caretIndex)}
          onKeyDown={(event) => {
            if (mentionOpen) {
              if (event.key === 'Escape') {
                event.preventDefault();
                setMentionOpen(false);
                setMentionMatch(null);
                return;
              }
              if (event.key === 'ArrowDown' && filteredDatasets.length > 0) {
                event.preventDefault();
                setMentionActiveIndex((prev) => (prev + 1) % filteredDatasets.length);
                return;
              }
              if (event.key === 'ArrowUp' && filteredDatasets.length > 0) {
                event.preventDefault();
                setMentionActiveIndex((prev) => (prev - 1 + filteredDatasets.length) % filteredDatasets.length);
                return;
              }
              if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.nativeEvent.isComposing) {
                const candidate = filteredDatasets[mentionActiveIndex];
                if (candidate) {
                  event.preventDefault();
                  handleSelectDataset(candidate);
                  return;
                }
              }
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submitText(prompt);
            }
          }}
          textareaRef={textareaRef}
          placeholder={dragActive ? t('workbench.hero.dropFiles') : t('workbench.hero.placeholder')}
          rows={2}
          disabled={busy}
          resolvedTheme={resolvedTheme}
          voiceDisabled={busy}
          voiceShortcutLabel={voiceShortcutLabel}
          voiceTriggerSeq={voiceTriggerSeq}
          onSubmit={handleFormSubmit}
          onPaste={handlePaste}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          dragActive={dragActive}
          onAttachClick={() => fileInputRef.current?.click()}
          attachLabel={supportsVision ? t('workbench.hero.attachFiles') : t('workbench.hero.attachTextFiles')}
          attachDisabled={busy}
          models={models.length > 0 ? pickerModels : undefined}
          modelValue={activeModel?.id ?? ''}
          onModelChange={handleSelectModel}
          modelDisabled={busy}
          modelPickerSize="md"
          modelAriaLabelPrefix={t('workbench.builder.defaultModel')}
          thinkingValue={selectedThinking}
          onThinkingChange={handleSelectThinking}
          thinkingLabels={thinkingLabels}
          submitLoading={busy}
          submitDisabled={
            busy ||
            (!prompt.trim() && attachments.length === 0 && selectedDatasets.length === 0) ||
            imageBlockedByModel
          }
          submitLabel={t('workbench.builder.send')}
          hiddenInputs={
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept={supportsVision ? WORKBENCH_ATTACHMENT_ACCEPT : WORKBENCH_TEXT_ATTACHMENT_ACCEPT}
              onChange={(event) => {
                if (event.target.files?.length) void appendFiles(event.target.files);
                event.target.value = '';
              }}
              className="hidden"
              aria-hidden="true"
            />
          }
          headerSlot={
            attachments.length > 0 || selectedDatasets.length > 0 || imageBlockedByModel ? (
              <div className="flex flex-col gap-2 px-2.5 pt-2 pb-1">
                {(attachments.length > 0 || selectedDatasets.length > 0) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedDatasets.map((ds) => (
                      <div
                        key={ds.datasetId}
                        title={formatDatasetTooltip(ds)}
                        className="inline-flex max-w-[240px] items-center gap-1.5 rounded-xl border border-[#007aff]/25 bg-[#007aff]/[0.07] py-1 pr-2 pl-2 text-xs text-foreground dark:border-[#0a84ff]/30 dark:bg-[#0a84ff]/12"
                      >
                        <Database size={13} className="shrink-0 text-[#007aff] dark:text-[#0a84ff]" />
                        <span className="min-w-0 truncate text-[11.5px] font-medium text-[#0066d6] dark:text-[#66b0ff]">
                          {ds.displayName}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedDatasets((prev) => prev.filter((item) => item.datasetId !== ds.datasetId))
                          }
                          aria-label={`移除 ${ds.displayName}`}
                          className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                        >
                          <X size={11} />
                        </button>
                      </div>
                    ))}
                    {attachments.map((item) => {
                      const format = item.attachment.kind === 'staged_file' ? item.attachment.format : null;
                      const chipTitle =
                        item.attachment.kind === 'staged_file' ? item.attachment.summary : item.attachment.name;
                      return (
                        <div
                          key={item.id}
                          title={chipTitle}
                          className="group relative inline-flex max-w-[200px] items-center gap-2 rounded-xl border border-border bg-muted/45 py-1 pr-2 pl-1.5 text-xs text-foreground"
                        >
                          {item.attachment.kind === 'image' && item.previewUrl ? (
                            <img
                              src={item.previewUrl}
                              alt={item.attachment.name}
                              className="h-7 w-7 shrink-0 rounded-lg border border-border/60 object-cover"
                            />
                          ) : (
                            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-background text-muted-foreground">
                              {format === 'zip' ? (
                                <FileArchive size={14} />
                              ) : format === 'xlsx' ? (
                                <FileSpreadsheet size={14} />
                              ) : (
                                <FileText size={14} />
                              )}
                            </span>
                          )}
                          <span className="min-w-0 truncate text-[11.5px] font-medium">{item.attachment.name}</span>
                          <button
                            type="button"
                            onClick={() => setAttachments((prev) => prev.filter((a) => a.id !== item.id))}
                            aria-label={`移除 ${item.attachment.name}`}
                            className="grid h-4 w-4 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
                          >
                            <X size={11} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {imageBlockedByModel && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11.5px] text-amber-700 dark:text-amber-300">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <AlertTriangle size={13} className="shrink-0" />
                      <span className="truncate">
                        {t('workbench.hero.imageUnsupportedWarning', {
                          model: activeModel?.name || activeModel?.id || t('workbench.builder.defaultModel'),
                        })}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((item) => item.attachment.kind !== 'image'))}
                      className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium underline-offset-2 hover:underline"
                    >
                      {t('workbench.hero.removeImages')}
                    </button>
                  </div>
                )}
              </div>
            ) : undefined
          }
          overlaySlot={
            <WorkbenchMentionPopover
              open={mentionOpen}
              query={mentionMatch?.query ?? ''}
              catalog={datasetCatalog}
              loading={datasetLoading}
              selectedDatasetIds={selectedDatasetIds}
              activeIndex={mentionActiveIndex}
              onActiveIndexChange={setMentionActiveIndex}
              onSelect={handleSelectDataset}
              onRefresh={() => void loadDatasetCatalog(true)}
              onClose={() => {
                setMentionOpen(false);
                setMentionMatch(null);
              }}
              placement="bottom"
            />
          }
        />
      </motion.div>

      {/* Site Visual Style Presets Row (5-column mini website snapshot cards) */}
      {!composerExpanded && (
        <motion.div
          initial={reducedMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reducedMotion ? undefined : { opacity: 0, y: 8 }}
          transition={{ duration: reducedMotion ? 0 : 0.2 }}
          role="radiogroup"
          aria-label={t('workbench.hero.styleLabel')}
          className="mt-5 grid w-full max-w-[clamp(560px,62cqi,740px)] grid-cols-5 gap-2.5"
        >
          {WORKBENCH_STYLE_PRESETS.map((preset) => {
            const active = preset.id === styleId;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busy}
                onClick={() => handleSelectStyle(preset.id)}
                className={`group relative flex w-full cursor-pointer flex-col overflow-hidden rounded-[12px] border p-1.5 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/40 disabled:opacity-50 ${
                  active
                    ? 'border-border/80 bg-card shadow-[0_2px_8px_-4px_rgba(0,0,0,0.08)] dark:shadow-[0_4px_12px_-4px_rgba(0,0,0,0.45)]'
                    : 'border-border/75 bg-card/65 hover:border-border hover:bg-card'
                }`}
              >
                <div className="relative aspect-[16/10] w-full overflow-hidden rounded-[7px] border border-black/[0.06] dark:border-white/[0.08]">
                  <WorkbenchStyleThumbnail presetId={preset.id} />
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1 right-1 grid size-4 place-items-center rounded-full bg-foreground text-background shadow-xs"
                    >
                      <Check size={10} strokeWidth={2.75} />
                    </span>
                  )}
                </div>
                <span
                  className={`mt-1.5 block w-full truncate text-center text-[11.5px] leading-tight ${
                    active ? 'font-medium text-foreground' : 'text-muted-foreground group-hover:text-foreground'
                  }`}
                >
                  {t(preset.labelKey)}
                </span>
              </button>
            );
          })}
        </motion.div>
      )}
    </div>
  );
}

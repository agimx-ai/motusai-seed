import { Check } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type SubmitEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { cn, resolvePreferredThinkingLevel, useReducedMotion } from '@motus-ai/seed-sdk/react';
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
  type ActiveMentionMatch,
} from './workbench-mentions';
import { WorkbenchAttachmentTray } from './WorkbenchAttachmentTray';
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
  const [composerOverlayActive, setComposerOverlayActive] = useState(false);
  const [collapsedSlotHeight, setCollapsedSlotHeight] = useState<number | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerAnchorRef = useRef<HTMLDivElement>(null);

  const handleComposerExpandedChange = useCallback(
    (nextExpanded: boolean) => {
      if (nextExpanded) {
        if (!composerOverlayActive) {
          const anchorHeight = composerAnchorRef.current?.getBoundingClientRect().height;
          if (anchorHeight && anchorHeight > 0) {
            setCollapsedSlotHeight(anchorHeight);
          }
          setComposerOverlayActive(true);
        }
        setComposerExpanded(true);
      } else {
        setComposerExpanded(false);
        if (reducedMotion) {
          setComposerOverlayActive(false);
          setCollapsedSlotHeight(null);
        }
      }
    },
    [composerOverlayActive, reducedMotion],
  );

  const handleComposerExpandTransitionEnd = useCallback((expandedNow: boolean) => {
    if (!expandedNow) {
      setComposerOverlayActive(false);
      setCollapsedSlotHeight(null);
    }
  }, []);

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
    const { items, warnings } = await readWorkbenchAttachmentsFromFiles(fileList, {
      allowImages: supportsVision,
      modelName: activeModel?.name || activeModel?.id,
      t,
    });
    for (const msg of warnings) toast.warning(msg);
    if (items.length > 0) {
      setAttachments((prev) => [...prev, ...items]);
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
        ? t('workbench.assistant.defaultHeroPromptDataset', '请基于我引用的真实企业数据集构建这个工作台应用。')
        : t('workbench.assistant.defaultHeroPromptAttachment', '请参考我上传的附件来构建这个工作台应用。'));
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

  const handleFormSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    submitText(prompt);
  };

  return (
    <div className="@container flex h-full min-h-0 flex-1 flex-col items-center justify-center px-6 pb-10 sm:px-8">
      {/* Brand Title Row (stays stationary in layout and fades cleanly during overlay expand) */}
      <h2
        aria-hidden={composerOverlayActive || undefined}
        className={cn(
          'workbench-hero-title m-0 mb-7 flex items-center gap-2.5 text-[24px] font-semibold tracking-tight text-foreground transition-opacity duration-150 @5xl:mb-8 @5xl:text-[26px]',
          composerOverlayActive && 'pointer-events-none opacity-0',
        )}
      >
        <AppLogo />
        <span>{t('workbench.hero.title')}</span>
      </h2>

      <div
        ref={composerAnchorRef}
        style={composerOverlayActive && collapsedSlotHeight ? { height: `${collapsedSlotHeight}px` } : undefined}
        className="relative z-10 w-full max-w-[clamp(560px,62cqi,740px)]"
      >
        <div className={cn('w-full', composerOverlayActive && 'absolute top-1/2 left-0 -translate-y-1/2')}>
          <PromptComposer
            value={prompt}
            textareaClassName={
              attachments.length > 0 ? 'min-h-[44px] @5xl:min-h-[52px]' : 'min-h-[58px] @5xl:min-h-[72px]'
            }
            expanded={composerExpanded}
            onExpandedChange={handleComposerExpandedChange}
            onExpandTransitionEnd={handleComposerExpandTransitionEnd}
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
              <WorkbenchAttachmentTray
                attachments={attachments}
                onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
                datasets={selectedDatasets}
                onRemoveDataset={(datasetId) =>
                  setSelectedDatasets((prev) => prev.filter((item) => item.datasetId !== datasetId))
                }
                imageBlockedWarning={
                  imageBlockedByModel
                    ? {
                        message: t('workbench.hero.imageUnsupportedWarning', {
                          model: activeModel?.name || activeModel?.id || t('workbench.builder.defaultModel'),
                        }),
                        actionLabel: t('workbench.hero.removeImages'),
                        onRemoveImages: () =>
                          setAttachments((prev) => prev.filter((item) => item.attachment.kind !== 'image')),
                      }
                    : null
                }
                size="md"
                className="px-0.5 pt-0 pb-0.5"
              />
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
        </div>
      </div>

      {/* Site Visual Style Presets Row (stays stationary in layout and fades cleanly during overlay expand) */}
      <div
        role="radiogroup"
        aria-label={t('workbench.hero.styleLabel')}
        aria-hidden={composerOverlayActive || undefined}
        className={cn(
          'mt-5 grid w-full max-w-[clamp(560px,62cqi,740px)] grid-cols-5 gap-2.5 transition-opacity duration-150',
          composerOverlayActive && 'pointer-events-none opacity-0',
        )}
      >
        {WORKBENCH_STYLE_PRESETS.map((preset) => {
          const active = preset.id === styleId;
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={composerOverlayActive ? -1 : undefined}
              disabled={busy || composerOverlayActive}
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
      </div>
    </div>
  );
}

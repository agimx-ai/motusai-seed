import {
  AlertTriangle,
  ArrowUp,
  Database,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Loader2,
  Plus,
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
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
  useReducedMotion,
} from '@motus-ai/seed-sdk/react';
import type { BuiltinAgentModelSummary } from '../../../shared/agent-runtime';
import type {
  WorkbenchBuildAttachment,
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
} from '../../../shared/contracts';
import { AppLogo } from '../../components/AppBrand';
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
import {
  DEFAULT_WORKBENCH_STYLE_ID,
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
  onSubmitPrompt: (input: {
    prompt: string;
    styleId: WorkbenchStylePresetId;
    stylePrompt: string;
    attachments?: WorkbenchBuildAttachment[];
    model?: string;
  }) => void;
};

export function WorkbenchNewHero({ busy, onSubmitPrompt }: WorkbenchNewHeroProps) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const [prompt, setPrompt] = useState('');
  const [styleId, setStyleId] = useState<WorkbenchStylePresetId>(DEFAULT_WORKBENCH_STYLE_ID);
  const [models, setModels] = useState<BuiltinAgentModelSummary[]>([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [attachments, setAttachments] = useState<WorkbenchAttachmentDraft[]>([]);
  const [selectedDatasets, setSelectedDatasets] = useState<WorkbenchDatasetCatalogItem[]>([]);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionMatch, setMentionMatch] = useState<ActiveMentionMatch | null>(null);
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [datasetCatalog, setDatasetCatalog] = useState<WorkbenchDatasetCatalogResult | null>(null);
  const [datasetLoading, setDatasetLoading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeModel = resolveActiveAgentModel(models, selectedModel);
  const supportsVision = modelSupportsImageInput(activeModel);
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
      .then((snap) => setModels(snap.models ?? []))
      .catch(() => undefined);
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
    setMentionOpen(false);
    setMentionMatch(null);
    onSubmitPrompt({
      prompt: effectivePrompt,
      styleId,
      stylePrompt: preset.systemDirective,
      ...(outgoingAttachments.length > 0 ? { attachments: outgoingAttachments } : {}),
      ...(selectedModel ? { model: selectedModel } : {}),
    });
  };

  const handleFormSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitText(prompt);
  };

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
        onPaste={handlePaste}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`relative w-full max-w-[680px] rounded-[22px] border bg-card shadow-[0_6px_28px_-12px_rgba(0,0,0,0.12)] transition-colors ${
          dragActive ? 'border-[#007aff]/60 bg-[#007aff]/[0.03] dark:border-[#0a84ff]/60' : 'border-border'
        }`}
      >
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

        {(attachments.length > 0 || selectedDatasets.length > 0) && (
          <div className="flex flex-wrap items-center gap-2 px-4 pt-3.5 pb-0.5">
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
                  onClick={() => setSelectedDatasets((prev) => prev.filter((item) => item.datasetId !== ds.datasetId))}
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
          <div className="mx-4 mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11.5px] text-amber-700 dark:text-amber-300">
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

        <textarea
          ref={textareaRef}
          value={prompt}
          onChange={(event) => {
            const val = event.target.value;
            setPrompt(val);
            syncMentionFromText(val, event.target.selectionStart ?? val.length);
          }}
          onClick={(event) => {
            const el = event.currentTarget;
            syncMentionFromText(el.value, el.selectionStart ?? el.value.length);
          }}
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
          placeholder={dragActive ? t('workbench.hero.dropFiles') : t('workbench.hero.placeholder')}
          rows={3}
          disabled={busy}
          className="block w-full resize-none bg-transparent px-5 pt-4 pb-2 text-[14px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-60"
        />

        <div className="flex items-center justify-between gap-3 px-3.5 pb-3 pt-1">
          {/* Left Controls: + direct file upload button */}
          <div className="flex items-center gap-2">
            <Tooltip content={supportsVision ? t('workbench.hero.attachFiles') : t('workbench.hero.attachTextFiles')}>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
                aria-label={supportsVision ? t('workbench.hero.attachFiles') : t('workbench.hero.attachTextFiles')}
                className="grid h-8 w-8 place-items-center rounded-full border border-border bg-muted/50 text-foreground transition-colors hover:bg-muted disabled:opacity-50"
              >
                <Plus size={15} strokeWidth={2} />
              </button>
            </Tooltip>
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
                  <SelectValue placeholder={t('workbench.builder.defaultModel')}>
                    {selectedModel ? activeModel?.name || activeModel?.id : t('workbench.builder.defaultModel')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__default__">{t('workbench.builder.defaultModel')}</SelectItem>
                  {models.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      <span className="flex w-full items-center justify-between gap-2">
                        <span className="truncate">{m.name || m.id}</span>
                        {modelSupportsImageInput(m) ? (
                          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            <ImageIcon size={10} />
                            {t('workbench.hero.visionModelTag')}
                          </span>
                        ) : (
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {t('workbench.hero.textOnlyModelTag')}
                          </span>
                        )}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button
              type="submit"
              size="icon"
              disabled={busy || (!prompt.trim() && attachments.length === 0 && selectedDatasets.length === 0) || imageBlockedByModel}
              aria-label={t('workbench.builder.send')}
              className="rounded-full"
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : <ArrowUp size={16} strokeWidth={2.2} />}
            </Button>
          </div>
        </div>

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
      </motion.form>

      {/* Site Visual Style Presets Row (replaces redundant business quick prompts) */}
      <motion.div
        initial={reducedMotion ? false : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={reducedMotion ? undefined : { opacity: 0, y: 8 }}
        transition={{ duration: reducedMotion ? 0 : 0.2 }}
        role="radiogroup"
        aria-label={t('workbench.hero.styleLabel')}
        className="mt-4 flex max-w-[680px] flex-wrap items-center justify-center gap-2"
      >
        {WORKBENCH_STYLE_PRESETS.map((preset) => {
          const active = preset.id === styleId;
          return (
            <Tooltip key={preset.id} content={t(preset.descKey)}>
              <button
                type="button"
                role="radio"
                aria-checked={active}
                disabled={busy}
                onClick={() => setStyleId(preset.id)}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-xs transition-all disabled:opacity-50 ${
                  active
                    ? 'border-foreground/30 bg-card font-medium text-foreground shadow-xs'
                    : 'border-border/75 bg-card/65 text-muted-foreground hover:border-border hover:bg-card hover:text-foreground'
                }`}
              >
                <span className="inline-flex items-center -space-x-1" aria-hidden="true">
                  {preset.swatches.map((hex, idx) => (
                    <span
                      key={idx}
                      className="inline-block h-2.5 w-2.5 rounded-full ring-1 ring-black/10 dark:ring-white/15"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </span>
                <span>{t(preset.labelKey)}</span>
              </button>
            </Tooltip>
          );
        })}
      </motion.div>
    </div>
  );
}

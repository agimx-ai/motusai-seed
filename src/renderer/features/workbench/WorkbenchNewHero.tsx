import { ChevronLeft, ChevronRight, Upload } from 'lucide-react';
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
import {
  DUAL_MODEL_VIRTUAL_PROFILE_ID,
  type BuiltinAgentModelSummary,
  type WorkbenchBuildMode,
} from '../../../shared/agent-runtime';
import type {
  WorkbenchBuildAttachment,
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogResult,
  WorkbenchMentionSourceItem,
} from '../../../shared/contracts';
import { AppLogo } from '../../components/AppBrand';
import {
  PromptComposer,
  type PromptRichEditorHandle,
  type PromptRichMentionMatch,
} from '../../components/PromptComposer';
import {
  buildAgentCapabilityLabels,
  buildAgentPickerModels,
  buildAgentThinkingLabels,
} from '../../components/agent-model-picker';
import {
  findSeedAppFileInList,
  isFileDragEvent,
  modelSupportsImageInput,
  readWorkbenchAttachmentsFromFiles,
  resolveActiveAgentModel,
  resolveLocalFilePath,
  type WorkbenchAttachmentDraft,
} from './workbench-attachments';
import {
  MAX_WORKBENCH_APP_MENTIONS,
  MAX_WORKBENCH_DATASET_MENTIONS,
  MAX_WORKBENCH_RESOURCE_MENTIONS,
  datasetItemToAttachment,
  extractInlineDatasetIds,
  extractInlineResourceRefIds,
  extractInlineWorkbenchRefIds,
  filterDatasetsForMention,
  formatDatasetTooltip,
  formatInlineDatasetRef,
  formatInlineResourceRef,
  formatResourceTooltip,
  formatWorkbenchTooltip,
  parseInlineDatasetRef,
  parseInlineResourceRef,
  parsePluginMentionTab,
  resolveMentionProviders,
  resourceItemToAttachment,
  workbenchCandidateToAttachment,
  type WorkbenchMentionCandidate,
} from './workbench-mentions';
import { useWorkbenchMentionSources } from './use-workbench-mention-sources';
import { WorkbenchAttachmentTray } from './WorkbenchAttachmentTray';
import { WorkbenchBuildModeToggle } from './WorkbenchBuildModeToggle';
import {
  WorkbenchMentionPopover,
  computeVisibleMentionItems,
  type WorkbenchMentionTab,
} from './WorkbenchMentionPopover';
import { WorkbenchSlashCommandPopover } from './WorkbenchSlashCommandPopover';
import {
  matchWorkbenchSlashQuery,
  parseWorkbenchSlashCommand,
  type WorkbenchSlashCommandItem,
} from './workbench-build-mode';
import {
  WorkbenchPluginThemeThumbnail,
  WorkbenchStyleThumbnail,
} from './WorkbenchStyleThumbnail';
import type { WorkbenchThemeBinding } from '@motus-ai/seed-sdk/workbench/contracts';
import type { SeedInstalledPlugin } from '../../../shared/contracts';
import {
  HERO_COMPOSER_SCOPE,
  clearComposerDraft,
  readComposerDraft,
  readHeroPreferences,
  writeComposerDraft,
  writeHeroBuildMode,
  writeHeroModel,
  writeHeroStyleId,
  writeHeroThinking,
} from './workbench-composer-store';
import {
  WORKBENCH_STYLE_PRESETS,
  buildWorkbenchStyleDirective,
  collectInstalledWorkbenchThemes,
  getWorkbenchStylePreset,
  parseWorkbenchThemeKey,
  type WorkbenchStylePresetId,
} from './workbench-style-presets';
import { resolveSeedLocalizedText } from '../../../shared/plugin-manifest';
import type { SeedLocale } from '../../../shared/contracts';

type WorkbenchNewHeroProps = {
  busy: boolean;
  resolvedTheme?: 'light' | 'dark';
  plugins?: readonly SeedInstalledPlugin[];
  workbenches?: WorkbenchMentionCandidate[];
  workbenchesLoading?: boolean;
  onRefreshWorkbenches?: () => void;
  voiceShortcutLabel?: string;
  voiceTriggerSeq?: number;
  onSubmitPrompt: (input: {
    prompt: string;
    styleId: WorkbenchStylePresetId;
    stylePrompt: string;
    workbenchTheme: WorkbenchThemeBinding;
    buildMode?: WorkbenchBuildMode;
    attachments?: WorkbenchBuildAttachment[];
    model?: string;
    thinking?: string;
  }) => void;
  onImportSeedAppArchive?: (archivePath: string) => void;
};

export function WorkbenchNewHero({
  busy,
  resolvedTheme = 'light',
  plugins,
  workbenches,
  workbenchesLoading = false,
  onRefreshWorkbenches,
  voiceShortcutLabel,
  voiceTriggerSeq = 0,
  onSubmitPrompt,
  onImportSeedAppArchive,
}: WorkbenchNewHeroProps) {
  const { t, i18n } = useTranslation();
  const locale: SeedLocale = (i18n.resolvedLanguage || i18n.language || '').startsWith('en') ? 'en-US' : 'zh-CN';
  const reducedMotion = useReducedMotion();
  const initialDraft = useMemo(() => readComposerDraft(HERO_COMPOSER_SCOPE), []);
  const initialHeroPrefs = useMemo(() => readHeroPreferences(), []);
  const [prompt, setPrompt] = useState(initialDraft.text);
  const [buildMode, setBuildMode] = useState<WorkbenchBuildMode>(initialHeroPrefs.buildMode);
  const [styleId, setStyleId] = useState<WorkbenchStylePresetId>(initialHeroPrefs.styleId);
  const [models, setModels] = useState<BuiltinAgentModelSummary[]>([]);
  const [selectedModel, setSelectedModel] = useState(initialHeroPrefs.model);
  const [selectedThinking, setSelectedThinking] = useState(initialHeroPrefs.thinking);
  const selectedModelRef = useRef(selectedModel);
  selectedModelRef.current = selectedModel;
  const selectedThinkingRef = useRef(selectedThinking);
  selectedThinkingRef.current = selectedThinking;
  const [attachments, setAttachments] = useState<WorkbenchAttachmentDraft[]>(initialDraft.attachments);
  const [knownDatasetsById, setKnownDatasetsById] = useState<Record<string, WorkbenchDatasetCatalogItem>>(() => {
    const map: Record<string, WorkbenchDatasetCatalogItem> = {};
    for (const d of initialDraft.selectedDatasets) {
      if (d.providerPluginId) {
        map[formatInlineDatasetRef(d.datasetId, d.providerPluginId)] = d;
      }
      if (!map[d.datasetId]) map[d.datasetId] = d;
    }
    return map;
  });
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionMatch, setMentionMatch] = useState<PromptRichMentionMatch | null>(null);
  const [mentionProviderId, setMentionProviderId] = useState<string | null>(null);
  const [mentionTab, setMentionTab] = useState<WorkbenchMentionTab>('all');
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [knownWorkbenchesByRefId, setKnownWorkbenchesByRefId] = useState<
    Record<string, WorkbenchMentionCandidate>
  >({});
  const mentionWasOpenRef = useRef(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);
  const [slashDismissedQuery, setSlashDismissedQuery] = useState<string | null>(null);
  const [datasetCatalog, setDatasetCatalog] = useState<WorkbenchDatasetCatalogResult | null>(null);
  const [datasetLoading, setDatasetLoading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [composerExpanded, setComposerExpanded] = useState(false);
  const [composerOverlayActive, setComposerOverlayActive] = useState(false);
  const [collapsedSlotHeight, setCollapsedSlotHeight] = useState<number | null>(null);
  const [themeScrollState, setThemeScrollState] = useState({ canScrollLeft: false, canScrollRight: false });

  const editorRef = useRef<PromptRichEditorHandle>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const composerAnchorRef = useRef<HTMLDivElement>(null);
  const themeStripRef = useRef<HTMLDivElement>(null);

  const installedWorkbenchThemes = useMemo(() => collectInstalledWorkbenchThemes(plugins), [plugins]);
  const hasWorkbenchThemes = installedWorkbenchThemes.length > 0;
  const activeStyleKey =
    hasWorkbenchThemes && installedWorkbenchThemes.some((item) => item.key === styleId) ? styleId : 'follow-app';

  const updateThemeScrollState = useCallback(() => {
    const el = themeStripRef.current;
    if (!el) {
      setThemeScrollState({ canScrollLeft: false, canScrollRight: false });
      return;
    }
    const maxScrollLeft = el.scrollWidth - el.clientWidth;
    const canScrollLeft = maxScrollLeft > 1 && el.scrollLeft > 1;
    const canScrollRight = maxScrollLeft > 1 && el.scrollLeft < maxScrollLeft - 1;
    setThemeScrollState((prev) =>
      prev.canScrollLeft === canScrollLeft && prev.canScrollRight === canScrollRight
        ? prev
        : { canScrollLeft, canScrollRight },
    );
  }, []);

  useEffect(() => {
    if (!hasWorkbenchThemes) {
      setThemeScrollState({ canScrollLeft: false, canScrollRight: false });
      return undefined;
    }
    updateThemeScrollState();
    const el = themeStripRef.current;
    if (!el) return undefined;
    const handleScroll = () => updateThemeScrollState();
    el.addEventListener('scroll', handleScroll, { passive: true });
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver === 'function') {
      observer = new ResizeObserver(() => updateThemeScrollState());
      observer.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', handleScroll);
      observer?.disconnect();
    };
  }, [hasWorkbenchThemes, installedWorkbenchThemes.length, updateThemeScrollState]);

  const scrollThemeStrip = useCallback(
    (direction: -1 | 1) => {
      const el = themeStripRef.current;
      if (!el) return;
      el.scrollBy({
        left: direction * 240,
        behavior: reducedMotion ? 'auto' : 'smooth',
      });
    },
    [reducedMotion],
  );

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
  const referencedDatasetIds = useMemo(() => extractInlineDatasetIds(prompt), [prompt]);
  const selectedDatasetIds = useMemo(() => new Set(referencedDatasetIds), [referencedDatasetIds]);
  const selectedDatasets = useMemo(
    () =>
      referencedDatasetIds.flatMap((id) => {
        const item = knownDatasetsById[id] ?? knownDatasetsById[parseInlineDatasetRef(id).datasetId];
        return item ? [item] : [];
      }),
    [knownDatasetsById, referencedDatasetIds],
  );
  useEffect(() => {
    if (!workbenches?.length) return;
    setKnownWorkbenchesByRefId((prev) => {
      const next = { ...prev };
      for (const wb of workbenches) {
        next[wb.refId] = wb;
        if (wb.appId) next[wb.appId] = wb;
      }
      return next;
    });
  }, [workbenches]);
  const referencedWorkbenchIds = useMemo(() => extractInlineWorkbenchRefIds(prompt), [prompt]);
  const selectedWorkbenchIds = useMemo(() => new Set(referencedWorkbenchIds), [referencedWorkbenchIds]);
  const selectedWorkbenches = useMemo(
    () =>
      referencedWorkbenchIds.flatMap((refId) => {
        const item = knownWorkbenchesByRefId[refId];
        return item ? [item] : [];
      }),
    [knownWorkbenchesByRefId, referencedWorkbenchIds],
  );
  const activePluginMentionSourceKey = parsePluginMentionTab(mentionTab);
  const {
    mentionSources,
    mentionSourcesLoading,
    knownResourcesByRefId,
    hierarchyState,
    loadMentionSources,
    toggleFolderExpanded,
    setFolderExpanded,
    registerKnownResource,
  } = useWorkbenchMentionSources({
    open: mentionOpen,
    query: mentionMatch?.query ?? '',
    activeSourceKey: activePluginMentionSourceKey,
  });
  const referencedResourceRefIds = useMemo(() => extractInlineResourceRefIds(prompt), [prompt]);
  const selectedResourceRefIds = useMemo(() => new Set(referencedResourceRefIds), [referencedResourceRefIds]);
  const selectedResources = useMemo(
    () =>
      referencedResourceRefIds.flatMap((refId) => {
        const known = knownResourcesByRefId[refId];
        if (known) return [known];
        const parsed = parseInlineResourceRef(refId);
        const providerPluginId = parsed.sourceKey.split('/')[0] || '';
        if (!parsed.sourceKey || !parsed.itemId || !providerPluginId) return [];
        return [
          {
            sourceKey: parsed.sourceKey,
            providerPluginId,
            providerName: providerPluginId,
            tabLabel: providerPluginId,
            itemId: parsed.itemId,
            label: parsed.itemId,
          },
        ];
      }),
    [knownResourcesByRefId, referencedResourceRefIds],
  );
  const mentionProviders = useMemo(() => resolveMentionProviders(datasetCatalog), [datasetCatalog]);
  const activeMentionProviderId =
    mentionProviders.length > 1 &&
    mentionProviderId &&
    mentionProviders.some((provider) => provider.pluginId === mentionProviderId)
      ? mentionProviderId
      : null;
  const filteredDatasets = useMemo(
    () =>
      filterDatasetsForMention(
        datasetCatalog?.datasets ?? [],
        mentionMatch?.query ?? '',
        activeMentionProviderId,
      ),
    [activeMentionProviderId, datasetCatalog?.datasets, mentionMatch?.query],
  );
  const visibleMentionState = useMemo(
    () =>
      computeVisibleMentionItems({
        activeTab: workbenches !== undefined || mentionSources.length > 0 ? mentionTab : 'datasets',
        query: mentionMatch?.query ?? '',
        workbenches,
        datasets: datasetCatalog?.status === 'ready' ? filteredDatasets : [],
        mentionSources,
        hierarchyState,
      }),
    [
      datasetCatalog?.status,
      filteredDatasets,
      hierarchyState,
      mentionMatch?.query,
      mentionSources,
      mentionTab,
      workbenches,
    ],
  );
  const slashMatch = useMemo(
    () => (!mentionOpen ? matchWorkbenchSlashQuery(prompt) : null),
    [mentionOpen, prompt],
  );
  const slashOpen = Boolean(
    slashMatch && slashMatch.items.length > 0 && slashDismissedQuery !== slashMatch.query,
  );
  const safeSlashActiveIndex = slashMatch && slashMatch.items.length > 0
    ? Math.min(slashActiveIndex, slashMatch.items.length - 1)
    : 0;

  const handleSelectBuildMode = useCallback((nextMode: WorkbenchBuildMode) => {
    const resolved: WorkbenchBuildMode = nextMode === 'plan' ? 'plan' : 'direct';
    setBuildMode(resolved);
    writeHeroBuildMode(resolved);
  }, []);

  const handleSelectSlashCommand = useCallback((item: WorkbenchSlashCommandItem) => {
    handleSelectBuildMode(item.mode);
    setPrompt('');
    setSlashDismissedQuery(null);
    setSlashActiveIndex(0);
    requestAnimationFrame(() => {
      editorRef.current?.focus('end');
    });
  }, [handleSelectBuildMode]);

  const loadDatasetCatalog = useCallback(async (refresh = false) => {
    const api = window.motusSeed?.workbenchListDatasets;
    if (!api) return;
    setDatasetLoading(true);
    try {
      const result = await api({ refresh });
      setDatasetCatalog(result);
      if (result.datasets?.length) {
        setKnownDatasetsById((prev) => {
          const next = { ...prev };
          for (const item of result.datasets) {
            if (item.providerPluginId) {
              next[formatInlineDatasetRef(item.datasetId, item.providerPluginId)] = item;
            }
            if (!next[item.datasetId]) {
              next[item.datasetId] = item;
            }
          }
          return next;
        });
      }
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

  const handleMentionMatch = useCallback(
    (match: PromptRichMentionMatch | null) => {
      if (match) {
        const opening = !mentionWasOpenRef.current;
        mentionWasOpenRef.current = true;
        setMentionMatch(match);
        setMentionActiveIndex(0);
        setMentionOpen(true);
        if ((opening || !datasetCatalog) && !datasetLoading) {
          void loadDatasetCatalog(false);
        }
      } else {
        mentionWasOpenRef.current = false;
        setMentionMatch((prev) => {
          if (prev) {
            setMentionOpen(false);
            setMentionProviderId(null);
            setMentionTab('all');
          }
          return null;
        });
      }
    },
    [datasetCatalog, datasetLoading, loadDatasetCatalog],
  );

  const handleSelectDataset = useCallback(
    (item: WorkbenchDatasetCatalogItem) => {
      const entityId =
        mentionProviders.length > 1 && item.providerPluginId
          ? formatInlineDatasetRef(item.datasetId, item.providerPluginId)
          : item.datasetId;
      if (
        !referencedDatasetIds.includes(entityId) &&
        referencedDatasetIds.length >= MAX_WORKBENCH_DATASET_MENTIONS
      ) {
        toast.warning(
          t('workbench.mention.maxSelectedWarning', { max: MAX_WORKBENCH_DATASET_MENTIONS }),
        );
        return;
      }
      setKnownDatasetsById((prev) => ({
        ...prev,
        [entityId]: item,
        ...(!prev[item.datasetId] ? { [item.datasetId]: item } : {}),
      }));
      editorRef.current?.insertInlineEntity(
        { kind: 'dataset', id: entityId, label: item.displayName },
        mentionMatch,
      );
      mentionWasOpenRef.current = false;
      setMentionMatch(null);
      setMentionOpen(false);
      setMentionProviderId(null);
      setMentionTab('all');
    },
    [mentionMatch, mentionProviders.length, referencedDatasetIds, t],
  );

  const handleSelectWorkbench = useCallback(
    (item: WorkbenchMentionCandidate) => {
      if (
        !referencedWorkbenchIds.includes(item.refId) &&
        referencedWorkbenchIds.length >= MAX_WORKBENCH_APP_MENTIONS
      ) {
        toast.warning(
          t('workbench.mention.maxWorkbenchesWarning', {
            max: MAX_WORKBENCH_APP_MENTIONS,
            defaultValue: `单次最多可同时引用 ${MAX_WORKBENCH_APP_MENTIONS} 个工作台`,
          }),
        );
        return;
      }
      setKnownWorkbenchesByRefId((prev) => ({
        ...prev,
        [item.refId]: item,
        ...(item.appId ? { [item.appId]: item } : {}),
      }));
      editorRef.current?.insertInlineEntity(
        { kind: 'workbench', id: item.refId, label: item.name },
        mentionMatch,
      );
      mentionWasOpenRef.current = false;
      setMentionMatch(null);
      setMentionOpen(false);
      setMentionProviderId(null);
      setMentionTab('all');
    },
    [mentionMatch, referencedWorkbenchIds, t],
  );

  const handleSelectResource = useCallback(
    (item: WorkbenchMentionSourceItem) => {
      const refId = formatInlineResourceRef(item.sourceKey, item.itemId);
      if (
        !referencedResourceRefIds.includes(refId) &&
        referencedResourceRefIds.length >= MAX_WORKBENCH_RESOURCE_MENTIONS
      ) {
        toast.warning(
          t('workbench.mention.maxResourcesWarning', {
            max: MAX_WORKBENCH_RESOURCE_MENTIONS,
            defaultValue: `单次最多可同时引用 ${MAX_WORKBENCH_RESOURCE_MENTIONS} 条外部资料`,
          }),
        );
        return;
      }
      registerKnownResource(item);
      editorRef.current?.insertInlineEntity(
        { kind: 'resource', id: refId, label: item.label },
        mentionMatch,
      );
      mentionWasOpenRef.current = false;
      setMentionMatch(null);
      setMentionOpen(false);
      setMentionProviderId(null);
      setMentionTab('all');
    },
    [mentionMatch, referencedResourceRefIds, registerKnownResource, t],
  );

  const getEntityTooltip = useCallback(
    (kind: 'dataset' | 'workbench' | 'user' | 'resource', id: string) => {
      if (kind === 'workbench') {
        const wb = knownWorkbenchesByRefId[id];
        return wb ? formatWorkbenchTooltip(wb, 'build', t) : id;
      }
      if (kind === 'resource') {
        const res = knownResourcesByRefId[id];
        return res ? formatResourceTooltip(res) : parseInlineResourceRef(id).itemId;
      }
      if (kind === 'user') return id;
      const item = knownDatasetsById[id] ?? knownDatasetsById[parseInlineDatasetRef(id).datasetId];
      return item ? formatDatasetTooltip(item, t) : parseInlineDatasetRef(id).datasetId;
    },
    [knownDatasetsById, knownResourcesByRefId, knownWorkbenchesByRefId, t],
  );

  const syncAgentSettings = useCallback((dualEnabledJustActivated = false) => {
    void window.motusSeed
      ?.agentSettingsSnapshot()
      .then((snap) => {
        const nextModels = snap.models ?? [];
        setModels(nextModels);
        if (nextModels.length > 0) {
          const currentModel = selectedModelRef.current;
          const hasVirtual = nextModels.some((m) => m.id === DUAL_MODEL_VIRTUAL_PROFILE_ID);
          let resolvedId = currentModel;
          if (dualEnabledJustActivated && snap.dual_model_routing?.enabled && hasVirtual) {
            writeHeroModel('');
            resolvedId = DUAL_MODEL_VIRTUAL_PROFILE_ID;
          } else if (currentModel && !nextModels.some((m) => m.id === currentModel)) {
            writeHeroModel('');
            resolvedId = '';
          } else if (!currentModel && snap.dual_model_routing?.enabled && hasVirtual) {
            resolvedId = DUAL_MODEL_VIRTUAL_PROFILE_ID;
          }
          selectedModelRef.current = resolvedId;
          setSelectedModel(resolvedId);
          const resolvedMeta = resolveActiveAgentModel(nextModels, resolvedId);
          const currentThinking = selectedThinkingRef.current;
          const validThinking = resolvePreferredThinkingLevel(
            resolvedMeta?.thinking_levels,
            currentThinking,
            resolvedMeta?.default_thinking_level,
          );
          if (validThinking !== currentThinking) {
            selectedThinkingRef.current = validThinking;
            writeHeroThinking(validThinking);
          }
          setSelectedThinking(validThinking);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    editorRef.current?.focus();
    syncAgentSettings(false);
    let lastFocusRefreshAt = Date.now();
    const onSettingsUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ dualEnabledJustActivated?: boolean }>).detail;
      lastFocusRefreshAt = Date.now();
      syncAgentSettings(Boolean(detail?.dualEnabledJustActivated));
    };
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefreshAt < 3000) return;
      lastFocusRefreshAt = now;
      syncAgentSettings(false);
    };
    window.addEventListener('seed:agent-settings-updated', onSettingsUpdated);
    window.addEventListener('focus', onFocus);
    const unsubscribe =
      typeof window.motusSeed?.subscribe === 'function'
        ? window.motusSeed.subscribe((event) => {
            if (event.type === 'org.models.changed') {
              lastFocusRefreshAt = Date.now();
              syncAgentSettings(false);
            }
          })
        : undefined;
    return () => {
      window.removeEventListener('seed:agent-settings-updated', onSettingsUpdated);
      window.removeEventListener('focus', onFocus);
      unsubscribe?.();
    };
  }, [syncAgentSettings]);

  useEffect(() => {
    writeComposerDraft(HERO_COMPOSER_SCOPE, {
      text: prompt,
      selectedDatasets,
      attachments,
    });
  }, [attachments, prompt, selectedDatasets]);

  const handleSelectModel = useCallback((value: string) => {
    const nextModel = value === '__default__' ? '' : value;
    selectedModelRef.current = nextModel;
    setSelectedModel(nextModel);
    writeHeroModel(nextModel);
  }, []);

  const handleSelectThinking = useCallback((level: string) => {
    selectedThinkingRef.current = level;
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

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    if (busy || !isFileDragEvent(event.dataTransfer)) return;
    event.preventDefault();
    setDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (busy || !isFileDragEvent(event.dataTransfer)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && event.currentTarget.contains(nextTarget)) return;
    setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    if (!isFileDragEvent(event.dataTransfer)) return;
    event.preventDefault();
    setDragActive(false);
    if (busy) return;
    const files = event.dataTransfer?.files;
    if (!files?.length) return;
    if (onImportSeedAppArchive) {
      const seedAppFile = findSeedAppFileInList(files);
      if (seedAppFile) {
        const archivePath = resolveLocalFilePath(seedAppFile);
        if (!archivePath) {
          toast.error(
            t('workbench.attachment.missingLocalPath', {
              name: seedAppFile.name,
              defaultValue: `未能获取「${seedAppFile.name}」的本地文件路径，请从本地磁盘拖入或选择该文件。`,
            }),
          );
          return;
        }
        onImportSeedAppArchive(archivePath);
        return;
      }
    }
    void appendFiles(files);
  };

  useEffect(() => {
    if (!dragActive) return;
    const clearDrag = () => setDragActive(false);
    window.addEventListener('dragend', clearDrag);
    window.addEventListener('blur', clearDrag);
    return () => {
      window.removeEventListener('dragend', clearDrag);
      window.removeEventListener('blur', clearDrag);
    };
  }, [dragActive]);

  const submitText = (text: string) => {
    const parsed = parseWorkbenchSlashCommand(text);
    if (
      parsed.modeOverride &&
      !parsed.cleanText.trim() &&
      attachments.length === 0 &&
      selectedDatasets.length === 0 &&
      selectedWorkbenches.length === 0 &&
      selectedResources.length === 0
    ) {
      handleSelectBuildMode(parsed.modeOverride);
      setPrompt('');
      return;
    }
    const effectiveBuildMode = parsed.modeOverride ?? buildMode;
    if (parsed.modeOverride) {
      handleSelectBuildMode(parsed.modeOverride);
    }
    const trimmed = parsed.cleanText.trim();
    if (
      (!trimmed &&
        attachments.length === 0 &&
        selectedDatasets.length === 0 &&
        selectedWorkbenches.length === 0 &&
        selectedResources.length === 0) ||
      busy
    )
      return;
    if (imageBlockedByModel) {
      toast.warning(
        t('workbench.hero.imageUnsupportedWarning', {
          model: activeModel?.name || activeModel?.id || t('workbench.builder.defaultModel'),
        }),
      );
      return;
    }
    const installedOption = installedWorkbenchThemes.find((item) => item.key === styleId);
    const effectiveStyleId = installedOption ? styleId : 'follow-app';
    const workbenchTheme = parseWorkbenchThemeKey(effectiveStyleId);
    const stylePrompt = installedOption
      ? buildWorkbenchStyleDirective(
          resolveSeedLocalizedText(installedOption.variant.name, locale),
          installedOption.variant.workbench,
        )
      : getWorkbenchStylePreset(effectiveStyleId).systemDirective;
    const effectivePrompt =
      trimmed ||
      (selectedWorkbenches.length > 0
        ? t('workbench.assistant.defaultHeroPromptWorkbench', '请参考并融合我引用的工作台构建这个新工作台应用。')
        : selectedDatasets.length > 0
          ? t('workbench.assistant.defaultHeroPromptDataset', '请基于我引用的真实企业数据集构建这个工作台应用。')
          : selectedResources.length > 0
            ? t('workbench.assistant.defaultHeroPromptResource', '请参考我引用的外部资料内容构建这个新工作台应用。')
            : t('workbench.assistant.defaultHeroPromptAttachment', '请参考我上传的附件来构建这个工作台应用。'));
    const outgoingAttachments: WorkbenchBuildAttachment[] = [
      ...attachments.map((item) => item.attachment),
      ...selectedDatasets.map(datasetItemToAttachment),
      ...selectedWorkbenches.map(workbenchCandidateToAttachment),
      ...selectedResources.map(resourceItemToAttachment),
    ];
    clearComposerDraft(HERO_COMPOSER_SCOPE);
    setPrompt('');
    setAttachments([]);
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
      styleId: effectiveStyleId,
      stylePrompt,
      workbenchTheme,
      buildMode: effectiveBuildMode,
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
    <div
      data-slot="workbench-hero-dropzone"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative @container flex h-full min-h-0 flex-1 flex-col items-center justify-center px-6 pb-10 sm:px-8"
    >
      {dragActive && !busy && (
        <div
          data-slot="workbench-drop-overlay"
          aria-hidden="true"
          className="pointer-events-none absolute inset-4 z-40 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#007aff]/45 bg-background/75 px-6 text-center backdrop-blur-[2px] dark:border-[#0a84ff]/55"
        >
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[#007aff]/25 bg-[#007aff]/10 text-[#007aff] dark:border-[#0a84ff]/30 dark:text-[#4da3ff]">
            <Upload size={20} />
          </div>
          <p className="m-0 text-[14px] font-medium text-foreground">
            {onImportSeedAppArchive ? t('workbench.hero.dropFilesOrSeedApp') : t('workbench.hero.dropFiles')}
          </p>
          <p className="m-0 max-w-[320px] text-[12px] text-muted-foreground">
            {supportsVision ? t('workbench.hero.attachFiles') : t('workbench.hero.attachTextFiles')}
          </p>
        </div>
      )}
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
          onChange={(val) => {
            setPrompt(val);
            setSlashDismissedQuery(null);
            setSlashActiveIndex(0);
          }}
          onMentionMatch={handleMentionMatch}
          getEntityTooltip={getEntityTooltip}
          onKeyDown={(event) => {
            if (mentionOpen) {
              const flatItems = visibleMentionState.flatItems;
              if (event.key === 'Escape') {
                event.preventDefault();
                mentionWasOpenRef.current = false;
                setMentionOpen(false);
                setMentionMatch(null);
                setMentionProviderId(null);
                setMentionTab('all');
                return;
              }
              if (event.key === 'ArrowDown' && flatItems.length > 0) {
                event.preventDefault();
                setMentionActiveIndex((prev) => (prev + 1) % flatItems.length);
                return;
              }
              if (event.key === 'ArrowUp' && flatItems.length > 0) {
                event.preventDefault();
                setMentionActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
                return;
              }
              if (event.key === 'ArrowRight' && !(mentionMatch?.query ?? '') && flatItems.length > 0) {
                const candidate = flatItems[mentionActiveIndex];
                if (candidate?.kind === 'resource-folder' && !candidate.expanded) {
                  event.preventDefault();
                  setFolderExpanded(candidate.sourceKey, candidate.item.itemId, true);
                  return;
                }
              }
              if (event.key === 'ArrowLeft' && !(mentionMatch?.query ?? '') && flatItems.length > 0) {
                const candidate = flatItems[mentionActiveIndex];
                if (candidate?.kind === 'resource-folder' && candidate.expanded) {
                  event.preventDefault();
                  setFolderExpanded(candidate.sourceKey, candidate.item.itemId, false);
                  return;
                }
                if (
                  (candidate?.kind === 'resource-folder' || candidate?.kind === 'resource') &&
                  candidate.parentFolderId
                ) {
                  const parentIdx = flatItems.findIndex(
                    (entry) =>
                      entry.kind === 'resource-folder' &&
                      entry.item.itemId === candidate.parentFolderId,
                  );
                  if (parentIdx >= 0) {
                    event.preventDefault();
                    setMentionActiveIndex(parentIdx);
                    return;
                  }
                }
              }
              if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.isComposing) {
                const candidate = flatItems[mentionActiveIndex];
                if (candidate) {
                  event.preventDefault();
                  if (candidate.kind === 'workbench') {
                    handleSelectWorkbench(candidate.item);
                  } else if (candidate.kind === 'resource-folder') {
                    toggleFolderExpanded(candidate.sourceKey, candidate.item.itemId);
                  } else if (candidate.kind === 'resource') {
                    handleSelectResource(candidate.item);
                  } else {
                    handleSelectDataset(candidate.item);
                  }
                  return;
                }
              }
            }
            if (slashOpen && slashMatch) {
              if (event.key === 'Escape') {
                event.preventDefault();
                setSlashDismissedQuery(slashMatch.query);
                return;
              }
              if (event.key === 'ArrowDown' && slashMatch.items.length > 0) {
                event.preventDefault();
                setSlashActiveIndex((prev) => (prev + 1) % slashMatch.items.length);
                return;
              }
              if (event.key === 'ArrowUp' && slashMatch.items.length > 0) {
                event.preventDefault();
                setSlashActiveIndex((prev) => (prev - 1 + slashMatch.items.length) % slashMatch.items.length);
                return;
              }
              if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && !event.isComposing) {
                const candidate = slashMatch.items[safeSlashActiveIndex] ?? slashMatch.items[0];
                if (candidate) {
                  event.preventDefault();
                  handleSelectSlashCommand(candidate);
                  return;
                }
              }
            }
            if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
              event.preventDefault();
              submitText(prompt);
            }
          }}
          editorRef={editorRef}
          placeholder={dragActive ? t('workbench.hero.dropFiles') : t('workbench.hero.placeholder')}
          disabled={busy}
          resolvedTheme={resolvedTheme}
          voiceDisabled={busy}
          voiceShortcutLabel={voiceShortcutLabel}
          voiceTriggerSeq={voiceTriggerSeq}
          onSubmit={handleFormSubmit}
          onPaste={handlePaste}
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
          rightActions={
            <WorkbenchBuildModeToggle
              value={buildMode}
              onChange={handleSelectBuildMode}
              disabled={busy}
            />
          }
          submitLoading={busy}
          submitDisabled={
            busy ||
            (!prompt.trim() &&
              attachments.length === 0 &&
              selectedDatasets.length === 0 &&
              selectedWorkbenches.length === 0 &&
              selectedResources.length === 0) ||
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
            attachments.length > 0 || imageBlockedByModel ? (
              <WorkbenchAttachmentTray
                attachments={attachments}
                onRemoveAttachment={(id) => setAttachments((prev) => prev.filter((a) => a.id !== id))}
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
            <>
              <WorkbenchMentionPopover
                open={mentionOpen}
                query={mentionMatch?.query ?? ''}
                catalog={datasetCatalog}
                loading={datasetLoading}
                selectedDatasetIds={selectedDatasetIds}
                selectedProviderId={activeMentionProviderId}
                onSelectedProviderChange={(next) => {
                  setMentionProviderId(next);
                  setMentionActiveIndex(0);
                }}
                workbenches={workbenches}
                workbenchesLoading={workbenchesLoading}
                selectedWorkbenchIds={selectedWorkbenchIds}
                onSelectWorkbench={handleSelectWorkbench}
                mentionSources={mentionSources}
                mentionSourcesLoading={mentionSourcesLoading}
                hierarchyState={hierarchyState}
                selectedResourceRefIds={selectedResourceRefIds}
                onSelectResource={handleSelectResource}
                onToggleResourceFolder={toggleFolderExpanded}
                mentionMode="build"
                activeTab={mentionTab}
                onActiveTabChange={(tab) => {
                  setMentionTab(tab);
                  setMentionActiveIndex(0);
                }}
                activeIndex={mentionActiveIndex}
                onActiveIndexChange={setMentionActiveIndex}
                onSelect={handleSelectDataset}
                onRefresh={() => {
                  void loadDatasetCatalog(true);
                  void loadMentionSources({ refresh: true, query: mentionMatch?.query ?? '' });
                  onRefreshWorkbenches?.();
                }}
                onClose={() => {
                  mentionWasOpenRef.current = false;
                  setMentionOpen(false);
                  setMentionMatch(null);
                  setMentionProviderId(null);
                  setMentionTab('all');
                }}
                placement="bottom"
              />
              <WorkbenchSlashCommandPopover
                open={slashOpen}
                items={slashMatch?.items ?? []}
                activeMode={buildMode}
                activeIndex={safeSlashActiveIndex}
                onActiveIndexChange={setSlashActiveIndex}
                onSelect={handleSelectSlashCommand}
                onClose={() => setSlashDismissedQuery(slashMatch?.query ?? '/')}
                placement="bottom"
              />
            </>
          }
        />
        </div>
      </div>

      {/* Single-row horizontal workbench theme strip (only shown when workbench theme plugins are installed) */}
      {hasWorkbenchThemes && (
        <div
          className={cn(
            'mt-5 flex w-full max-w-[clamp(560px,62cqi,740px)] items-start gap-2 transition-opacity duration-150',
            composerOverlayActive && 'pointer-events-none opacity-0',
          )}
        >
          <div className="flex w-7 shrink-0 justify-center pt-[18px]">
            {themeScrollState.canScrollLeft && (
              <button
                type="button"
                tabIndex={composerOverlayActive ? -1 : undefined}
                disabled={busy || composerOverlayActive}
                aria-label={t('workbench.hero.scrollThemesLeft')}
                onClick={() => scrollThemeStrip(-1)}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-border/85 bg-card/95 text-foreground shadow-sm transition-colors hover:bg-muted disabled:opacity-50"
              >
                <ChevronLeft size={14} aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="relative min-w-0 flex-1 overflow-hidden">
            <div
              ref={themeStripRef}
              data-slot="workbench-theme-strip"
              className="w-full overflow-x-auto py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              <div
                role="radiogroup"
                aria-label={t('workbench.hero.styleLabel')}
                aria-hidden={composerOverlayActive || undefined}
                className="mx-auto flex w-max flex-nowrap items-start gap-3 px-1"
              >
                {(() => {
                  const cardButtonClass =
                    'group relative flex w-[84px] shrink-0 cursor-pointer flex-col items-center rounded-[10px] text-left transition-opacity duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/40 disabled:opacity-50';
                  const cardFrameClass = (active: boolean) =>
                    cn(
                      'relative aspect-[16/10] w-full overflow-hidden rounded-[8px] transition-all duration-150',
                      active
                        ? 'border border-[#007aff]/75 opacity-100 saturate-100 ring-[2.5px] ring-[#007aff]/14 shadow-[0_2px_6px_-2px_rgba(0,122,255,0.18)] dark:border-[#0a84ff]/80 dark:ring-[#0a84ff]/20'
                        : 'border border-black/[0.07] opacity-70 saturate-[0.75] group-hover:border-black/[0.14] group-hover:opacity-95 group-hover:saturate-100 dark:border-white/[0.1] dark:group-hover:border-white/[0.2]',
                    );
                  const cardLabelClass = (active: boolean) =>
                    cn(
                      'mt-1.5 block w-full truncate text-center text-[11px] leading-tight transition-colors',
                      active ? 'font-medium text-[#007aff] dark:text-[#4da3ff]' : 'text-muted-foreground/85 group-hover:text-foreground',
                    );
                  return (
                    <>
                      {WORKBENCH_STYLE_PRESETS.map((preset) => {
                        const active = preset.id === activeStyleKey;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            tabIndex={composerOverlayActive ? -1 : undefined}
                            disabled={busy || composerOverlayActive}
                            onClick={() => handleSelectStyle(preset.id)}
                            className={cardButtonClass}
                          >
                            <div className={cardFrameClass(active)}>
                              <WorkbenchStyleThumbnail presetId={preset.id} />
                            </div>
                            <span className={cardLabelClass(active)}>{t(preset.labelKey)}</span>
                          </button>
                        );
                      })}
                      {installedWorkbenchThemes.map((option) => {
                        const active = option.key === activeStyleKey;
                        const label = resolveSeedLocalizedText(option.variant.name, locale);
                        return (
                          <button
                            key={option.key}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            tabIndex={composerOverlayActive ? -1 : undefined}
                            disabled={busy || composerOverlayActive}
                            onClick={() => handleSelectStyle(option.key)}
                            className={cardButtonClass}
                          >
                            <div className={cardFrameClass(active)}>
                              <WorkbenchPluginThemeThumbnail variant={option.variant} resolvedTheme={resolvedTheme} />
                            </div>
                            <span className={cardLabelClass(active)}>{label}</span>
                          </button>
                        );
                      })}
                    </>
                  );
                })()}
              </div>
            </div>
            {themeScrollState.canScrollLeft && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-gradient-to-r from-[var(--seed-canvas-bg)] to-transparent"
              />
            )}
            {themeScrollState.canScrollRight && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-[var(--seed-canvas-bg)] to-transparent"
              />
            )}
          </div>
          <div className="flex w-7 shrink-0 justify-center pt-[18px]">
            {themeScrollState.canScrollRight && (
              <button
                type="button"
                tabIndex={composerOverlayActive ? -1 : undefined}
                disabled={busy || composerOverlayActive}
                aria-label={t('workbench.hero.scrollThemesRight')}
                onClick={() => scrollThemeStrip(1)}
                className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-border/85 bg-card/95 text-foreground shadow-sm transition-colors hover:bg-muted disabled:opacity-50"
              >
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

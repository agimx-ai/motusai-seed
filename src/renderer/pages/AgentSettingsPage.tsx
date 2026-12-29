import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from '@motus-ai/seed-sdk';
import {
  Button,
  Input,
  ModelPicker,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@motus-ai/seed-sdk/react';
import {
  DUAL_MODEL_VIRTUAL_PROVIDER,
  type BuiltinAgentApprovalMode,
  type BuiltinAgentCustomProviderId,
  type BuiltinAgentMemoryMode,
  type BuiltinAgentSettingsSnapshot,
} from '../../shared/agent-runtime';
import { buildAgentCapabilityLabels, buildAgentPickerModels } from '../components/agent-model-picker';
import { SettingsRow } from '../components/SettingsControls';
import { userFacingErrorMessage } from '../lib/errors';

const BROWSER_FAST_MODEL_PATTERN =
  /(?:^|[-_./\s])(flash|mini|haiku|fast|lite|turbo|small|nano)(?:$|[-_./\s\d])/i;

const CUSTOM_PROVIDER_OPTIONS: Array<{ value: BuiltinAgentCustomProviderId; label: string }> = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'google', label: 'Google Gemini' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'dashscope', label: 'DashScope (Qwen)' },
  { value: 'xiaomi', label: 'Xiaomi' },
  { value: 'openai-completions', label: 'OpenAI Compatible' },
];

export function AgentSettingsPage({
  resolvedTheme = 'light',
  builtinTerminalEnabled = true,
  builtinTerminalBusy = false,
  onBuiltinTerminalChange,
  agentApprovalMode = 'request_approval',
  agentApprovalModeBusy = false,
  onAgentApprovalModeChange,
  delegateEnabled = true,
}: {
  resolvedTheme?: 'light' | 'dark';
  builtinTerminalEnabled?: boolean;
  builtinTerminalBusy?: boolean;
  onBuiltinTerminalChange?: () => void;
  agentApprovalMode?: BuiltinAgentApprovalMode;
  agentApprovalModeBusy?: boolean;
  onAgentApprovalModeChange?: (mode: BuiltinAgentApprovalMode) => void;
  delegateEnabled?: boolean;
}) {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState<BuiltinAgentSettingsSnapshot | null>(null);
  const [browserExecutorModelId, setBrowserExecutorModelId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [addingCustom, setAddingCustom] = useState(false);
  const [draftProvider, setDraftProvider] = useState<BuiltinAgentCustomProviderId>('openai');
  const [draftModel, setDraftModel] = useState('');
  const [draftBaseUrl, setDraftBaseUrl] = useState('');
  const [draftApiKey, setDraftApiKey] = useState('');
  const [draftContextWindow, setDraftContextWindow] = useState('');
  const [draftMaxOutputTokens, setDraftMaxOutputTokens] = useState('');

  const load = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(undefined);
    try {
      const next = forceRefresh
        ? await window.motusSeed.agentSettingsSnapshot({ forceRefresh: true })
        : await window.motusSeed.agentSettingsSnapshot();
      setSnapshot(next);
      if (delegateEnabled && typeof window.motusSeed?.browserWorkGetState === 'function') {
        void window.motusSeed
          .browserWorkGetState()
          .then((browserState) => {
            setBrowserExecutorModelId(browserState.settings.executorModelProfileId ?? '');
          })
          .catch(() => undefined);
      }
    } catch (reason) {
      setError(userFacingErrorMessage(reason));
    } finally {
      setLoading(false);
    }
  }, [delegateEnabled]);

  useEffect(() => {
    void load();
    let lastFocusRefreshAt = Date.now();
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefreshAt < 3000) return;
      lastFocusRefreshAt = now;
      void load();
    };
    window.addEventListener('focus', onFocus);
    const unsubscribe =
      typeof window.motusSeed?.subscribe === 'function'
        ? window.motusSeed.subscribe((event) => {
            if (event.type === 'org.models.changed' || event.type === 'agent.skills.changed') {
              lastFocusRefreshAt = Date.now();
              void load();
            } else if (event.type === 'browser_work.changed') {
              setBrowserExecutorModelId(event.state.settings.executorModelProfileId ?? '');
            }
          })
        : undefined;
    return () => {
      window.removeEventListener('focus', onFocus);
      unsubscribe?.();
    };
  }, [load]);

  const handleSelectDefault = async (profileId: string) => {
    setBusyAction('default-model');
    try {
      await window.motusSeed.agentSelectDefaultModel(profileId);
      await load();
      toast.success(t('notifications.settingUpdated'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSelectBrowserExecutorModel = async (profileId: string) => {
    if (typeof window.motusSeed?.browserWorkUpdateSettings !== 'function') return;
    setBusyAction('browser-executor-model');
    try {
      const next = await window.motusSeed.browserWorkUpdateSettings({
        executorModelProfileId: profileId,
      });
      setBrowserExecutorModelId(next.executorModelProfileId ?? '');
      toast.success(t('notifications.settingUpdated'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveDualRouting = async (next: {
    enabled: boolean;
    planner_model_profile_id?: string;
    executor_model_profile_id?: string;
  }) => {
    if (!snapshot) return;
    const dualEnabledJustActivated = next.enabled && !Boolean(snapshot.dual_model_routing?.enabled);
    setBusyAction('dual-routing');
    try {
      const result = await window.motusSeed.agentSaveDualModelRouting({
        enabled: next.enabled,
        planner_model_profile_id: next.planner_model_profile_id ?? '',
        executor_model_profile_id: next.executor_model_profile_id ?? '',
      });
      setSnapshot((current) =>
        current
          ? {
              ...current,
              dual_model_routing: result.dual_model_routing,
            }
          : current,
      );
      await load();
      window.dispatchEvent(
        new CustomEvent('seed:agent-settings-updated', {
          detail: { dualEnabledJustActivated },
        }),
      );
      toast.success(t('notifications.settingUpdated'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyAction(null);
    }
  };

  const parseOptionalPositiveInt = (raw: string, min: number, max: number): number | null | undefined => {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    if (!/^\d+$/.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
  };

  const handleAddCustomModel = async () => {
    if (!snapshot) return;
    if (!draftModel.trim() || !draftApiKey.trim()) {
      toast.error(t('agentSettings.customModelIncomplete'));
      return;
    }
    const parsedContextWindow = parseOptionalPositiveInt(draftContextWindow, 4_096, 10_000_000);
    const parsedMaxOutputTokens = parseOptionalPositiveInt(draftMaxOutputTokens, 256, 1_000_000);
    if (parsedContextWindow === null || parsedMaxOutputTokens === null) {
      toast.error(t('agentSettings.customModelLimitsInvalid'));
      return;
    }
    setBusyAction('save-custom');
    try {
      const existing = snapshot.custom_profiles.map((item) => ({
        id: item.id,
        provider: item.provider,
        model: item.model,
        base_url: item.base_url,
        ...(item.context_window !== undefined ? { context_window: item.context_window } : {}),
        ...(item.max_output_tokens !== undefined ? { max_output_tokens: item.max_output_tokens } : {}),
      }));
      const nextId = `custom-${Date.now().toString(36)}`;
      await window.motusSeed.agentSaveCustomModels({
        profiles: [
          ...existing,
          {
            id: nextId,
            provider: draftProvider,
            model: draftModel.trim(),
            base_url: draftBaseUrl.trim(),
            api_key: draftApiKey.trim(),
            ...(parsedContextWindow !== undefined ? { context_window: parsedContextWindow } : {}),
            ...(parsedMaxOutputTokens !== undefined ? { max_output_tokens: parsedMaxOutputTokens } : {}),
          },
        ],
        default_profile_id: snapshot.default_model_profile_id || nextId,
      });
      setDraftModel('');
      setDraftBaseUrl('');
      setDraftApiKey('');
      setDraftContextWindow('');
      setDraftMaxOutputTokens('');
      setAddingCustom(false);
      await load();
      toast.success(t('notifications.settingUpdated'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveCustomModel = async (id: string) => {
    if (!snapshot) return;
    setBusyAction(`remove-model-${id}`);
    try {
      const remaining = snapshot.custom_profiles
        .filter((item) => item.id !== id)
        .map((item) => ({
          id: item.id,
          provider: item.provider,
          model: item.model,
          base_url: item.base_url,
          ...(item.context_window !== undefined ? { context_window: item.context_window } : {}),
          ...(item.max_output_tokens !== undefined ? { max_output_tokens: item.max_output_tokens } : {}),
        }));
      await window.motusSeed.agentSaveCustomModels({
        profiles: remaining,
        default_profile_id: snapshot.default_model_profile_id === id ? '' : snapshot.default_model_profile_id,
      });
      await load();
      toast.success(t('notifications.settingUpdated'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyAction(null);
    }
  };

  const handleMemoryModeChange = async (mode: BuiltinAgentMemoryMode) => {
    setBusyAction('memory-mode');
    try {
      const memory = await window.motusSeed.agentSetMemoryMode(mode);
      setSnapshot((current) => (current ? { ...current, memory } : current));
      toast.success(t('notifications.settingUpdated'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveMemory = async (id: string) => {
    if (!snapshot) return;
    setBusyAction(`remove-memory-${id}`);
    try {
      const memory = await window.motusSeed.agentRemoveMemory(id, snapshot.memory.revision);
      setSnapshot((current) => (current ? { ...current, memory } : current));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyAction(null);
    }
  };

  const handleClearMemory = async () => {
    if (!snapshot) return;
    setBusyAction('clear-memory');
    try {
      const memory = await window.motusSeed.agentClearMemory(snapshot.memory.revision);
      setSnapshot((current) => (current ? { ...current, memory } : current));
      toast.success(t('notifications.settingUpdated'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyAction(null);
    }
  };

  const handleRemoveSkill = async (id: string) => {
    setBusyAction(`remove-skill-${id}`);
    try {
      const { skills } = await window.motusSeed.agentRemoveSkill(id);
      setSnapshot((current) => (current ? { ...current, skills } : current));
      toast.success(t('notifications.settingUpdated'));
    } catch (reason) {
      toast.error(userFacingErrorMessage(reason));
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !snapshot) {
    return (
      <section className="mx-auto w-full max-w-[730px] pt-7">
        <div className="rounded-[16px] border border-border bg-card p-6 text-[13px] text-muted-foreground">
          {t('agentSettings.loading')}
        </div>
      </section>
    );
  }

  if (error && !snapshot) {
    return (
      <section className="mx-auto w-full max-w-[730px] pt-7">
        <div className="flex items-center justify-between gap-4 rounded-[16px] border border-border bg-card p-5">
          <div className="text-[13px] text-destructive">{error}</div>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            <RefreshCw size={14} />
            {t('agentSettings.retry')}
          </Button>
        </div>
      </section>
    );
  }

  const physicalModels = (snapshot?.models ?? []).filter(
    (model) => model.provider !== DUAL_MODEL_VIRTUAL_PROVIDER,
  );
  const pickerModels = buildAgentPickerModels(physicalModels, {
    resolvedTheme,
    capabilityLabels: buildAgentCapabilityLabels(t),
  });
  const dualRouting = snapshot?.dual_model_routing;
  const dualEnabled = Boolean(dualRouting?.enabled);
  const fallbackPhysicalModelId = snapshot?.default_model_profile_id || physicalModels[0]?.id || '';
  const plannerModelId =
    (dualRouting?.planner_model_profile_id &&
    physicalModels.some((model) => model.id === dualRouting.planner_model_profile_id)
      ? dualRouting.planner_model_profile_id
      : '') || fallbackPhysicalModelId;
  const executorModelId =
    (dualRouting?.executor_model_profile_id &&
    physicalModels.some((model) => model.id === dualRouting.executor_model_profile_id)
      ? dualRouting.executor_model_profile_id
      : '') || fallbackPhysicalModelId;
  const fallbackBrowserFastModelId =
    (dualEnabled &&
    dualRouting?.executor_model_profile_id &&
    physicalModels.some((model) => model.id === dualRouting.executor_model_profile_id)
      ? dualRouting.executor_model_profile_id
      : '') ||
    physicalModels.find(
      (model) =>
        BROWSER_FAST_MODEL_PATTERN.test(model.model || model.name || '') &&
        Array.isArray(model.input_modalities) &&
        model.input_modalities.includes('image'),
    )?.id ||
    physicalModels.find((model) => BROWSER_FAST_MODEL_PATTERN.test(model.model || model.name || ''))?.id ||
    fallbackPhysicalModelId;
  const resolvedBrowserExecutorModelId =
    (browserExecutorModelId && physicalModels.some((model) => model.id === browserExecutorModelId)
      ? browserExecutorModelId
      : '') || fallbackBrowserFastModelId;

  return (
    <section className="mx-auto w-full max-w-[730px] pt-7 seed-full-motion:animate-[rise_.25s_ease_both]">
      <section className="mb-10">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[14px] font-medium">{t('agentSettings.modelsTitle')}</h2>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setAddingCustom((open) => !open)}
            disabled={Boolean(busyAction)}
          >
            <Plus size={14} />
            {t('agentSettings.addCustomModel')}
          </Button>
        </div>
        <div className="rounded-[16px] border border-border bg-card px-4">
          <SettingsRow
            title={t('agentSettings.defaultModel')}
            description={t('agentSettings.defaultModelDesc')}
            action={
              pickerModels.length ? (
                <ModelPicker
                  size="form"
                  className="max-w-[260px]"
                  models={pickerModels}
                  value={snapshot?.default_model_profile_id || pickerModels[0]?.id || ''}
                  disabled={busyAction === 'default-model'}
                  ariaLabelPrefix={t('agentSettings.defaultModel')}
                  appearance={resolvedTheme}
                  onChange={(value) => void handleSelectDefault(value)}
                />
              ) : snapshot?.model_catalog?.status === 'loading' ? (
                <span className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
                  <Loader2 size={12} className="animate-spin" />
                  {t('agentSettings.modelsLoading', '正在加载可用模型…')}
                </span>
              ) : snapshot?.model_catalog?.status === 'unauthenticated' ? (
                <span className="text-[12px] text-amber-600 dark:text-amber-400">
                  {t('agentSettings.modelsUnauthenticated', '企业数据网关未登录或会话已过期，请先登录网关后重试')}
                </span>
              ) : snapshot?.model_catalog?.status === 'error' ? (
                <span className="text-[12px] leading-5 text-amber-600 dark:text-amber-400">
                  {t('agentSettings.modelsLoadFailed', '暂时无法获取可用模型，请确认内网或 VPN 正常后重试')}
                  <button
                    type="button"
                    onClick={() => void load(true)}
                    disabled={loading}
                    aria-label={t('agentSettings.retry')}
                    title={t('agentSettings.retry')}
                    className="relative -top-[1.5px] ml-0.5 inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded align-middle text-amber-600 transition-colors hover:bg-amber-500/15 disabled:opacity-50 dark:text-amber-400"
                  >
                    <RefreshCw size={12} className={loading ? 'animate-spin' : undefined} aria-hidden="true" />
                  </button>
                </span>
              ) : (
                <span className="text-[12px] text-muted-foreground">{t('agentSettings.noModels')}</span>
              )
            }
          />
          <SettingsRow
            title={t('agentSettings.dualModel.toggleTitle')}
            description={t('agentSettings.dualModel.toggleDesc')}
            action={
              <Switch
                checked={dualEnabled}
                disabled={busyAction === 'dual-routing' || !pickerModels.length}
                aria-label={t('agentSettings.dualModel.toggleTitle')}
                onCheckedChange={(checked) =>
                  void handleSaveDualRouting({
                    enabled: checked,
                    planner_model_profile_id: plannerModelId,
                    executor_model_profile_id: executorModelId,
                  })
                }
              />
            }
          />
          {dualEnabled && pickerModels.length > 0 && (
            <>
              <SettingsRow
                title={t('agentSettings.dualModel.plannerModel')}
                description={t('agentSettings.dualModel.plannerModelDesc')}
                action={
                  <ModelPicker
                    size="form"
                    className="max-w-[260px]"
                    models={pickerModels}
                    value={plannerModelId}
                    disabled={busyAction === 'dual-routing'}
                    ariaLabelPrefix={t('agentSettings.dualModel.plannerModel')}
                    appearance={resolvedTheme}
                    onChange={(value) =>
                      void handleSaveDualRouting({
                        enabled: true,
                        planner_model_profile_id: value,
                        executor_model_profile_id: executorModelId,
                      })
                    }
                  />
                }
              />
              <SettingsRow
                title={t('agentSettings.dualModel.executorModel')}
                description={t('agentSettings.dualModel.executorModelDesc')}
                action={
                  <ModelPicker
                    size="form"
                    className="max-w-[260px]"
                    models={pickerModels}
                    value={executorModelId}
                    disabled={busyAction === 'dual-routing'}
                    ariaLabelPrefix={t('agentSettings.dualModel.executorModel')}
                    appearance={resolvedTheme}
                    onChange={(value) =>
                      void handleSaveDualRouting({
                        enabled: true,
                        planner_model_profile_id: plannerModelId,
                        executor_model_profile_id: value,
                      })
                    }
                  />
                }
              />
            </>
          )}
          {delegateEnabled && (
            <SettingsRow
              title={t('agentSettings.browserExecutorModel')}
              description={t('agentSettings.browserExecutorModelDesc')}
              action={
                pickerModels.length ? (
                  <ModelPicker
                    size="form"
                    className="max-w-[260px]"
                    models={pickerModels}
                    value={resolvedBrowserExecutorModelId}
                    disabled={busyAction === 'browser-executor-model'}
                    ariaLabelPrefix={t('agentSettings.browserExecutorModel')}
                    appearance={resolvedTheme}
                    onChange={(value) => void handleSelectBrowserExecutorModel(value)}
                  />
                ) : (
                  <span className="text-[12px] text-muted-foreground">{t('agentSettings.noModels')}</span>
                )
              }
            />
          )}
          {addingCustom && (
            <div className="grid gap-3 border-b border-border py-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Select
                  value={draftProvider}
                  onValueChange={(value) => setDraftProvider(value as BuiltinAgentCustomProviderId)}
                >
                  <SelectTrigger className="h-9 w-full text-[13px]" aria-label={t('agentSettings.provider')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CUSTOM_PROVIDER_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  className="h-9 text-[13px]"
                  placeholder={t('agentSettings.modelPlaceholder')}
                  value={draftModel}
                  onChange={(event) => setDraftModel(event.target.value)}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  type="password"
                  className="h-9 text-[13px]"
                  placeholder={t('agentSettings.apiKeyPlaceholder')}
                  value={draftApiKey}
                  onChange={(event) => setDraftApiKey(event.target.value)}
                />
                <Input
                  className="h-9 text-[13px]"
                  placeholder={t('agentSettings.baseUrlPlaceholder')}
                  value={draftBaseUrl}
                  onChange={(event) => setDraftBaseUrl(event.target.value)}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Input
                  type="number"
                  min={4096}
                  max={10000000}
                  className="h-9 text-[13px]"
                  placeholder={t('agentSettings.contextWindowPlaceholder')}
                  value={draftContextWindow}
                  onChange={(event) => setDraftContextWindow(event.target.value)}
                />
                <Input
                  type="number"
                  min={256}
                  max={1000000}
                  className="h-9 text-[13px]"
                  placeholder={t('agentSettings.maxOutputTokensPlaceholder')}
                  value={draftMaxOutputTokens}
                  onChange={(event) => setDraftMaxOutputTokens(event.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="sm" onClick={() => setAddingCustom(false)}>
                  {t('common.cancel')}
                </Button>
                <Button
                  size="sm"
                  disabled={busyAction === 'save-custom'}
                  onClick={() => void handleAddCustomModel()}
                >
                  {busyAction === 'save-custom' && <Loader2 className="size-3.5 animate-spin" />}
                  {t('common.save')}
                </Button>
              </div>
            </div>
          )}
          {(snapshot?.custom_profiles ?? []).map((profile) => {
            const limitParts = [
              profile.context_window !== undefined
                ? t('agentSettings.contextWindowSummary', { count: profile.context_window })
                : null,
              profile.max_output_tokens !== undefined
                ? t('agentSettings.maxOutputTokensSummary', { count: profile.max_output_tokens })
                : null,
            ].filter(Boolean);
            const description = [profile.base_url || t('agentSettings.customModelConfigured'), ...limitParts].join(' · ');
            return (
            <SettingsRow
              key={profile.id}
              title={`${profile.model} (${profile.provider})`}
              description={description}
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busyAction === `remove-model-${profile.id}`}
                  onClick={() => void handleRemoveCustomModel(profile.id)}
                >
                  {busyAction === `remove-model-${profile.id}` ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Trash2 size={14} />
                  )}
                  {t('agentSettings.remove')}
                </Button>
              }
            />
            );
          })}
        </div>
      </section>

      <section className="mb-10">
        <h2 className="mb-4 text-[14px] font-medium">{t('agentSettings.toolsTitle')}</h2>
        <div className="rounded-[16px] border border-border bg-card px-4">
          <SettingsRow
            title={t('settings.builtinTerminal')}
            description={t('settings.builtinTerminalDescription')}
            action={
              <Switch
                checked={builtinTerminalEnabled}
                disabled={builtinTerminalBusy || !onBuiltinTerminalChange}
                onCheckedChange={onBuiltinTerminalChange}
                aria-label={t('settings.builtinTerminal')}
              />
            }
          />
          <SettingsRow
            title={t('agentSettings.copilotApprovalMode', '业务助手默认权限')}
            description={`${
              agentApprovalMode === 'full_access'
                ? t('workbench.approval.modeFullAccessDesc', '所有操作直接执行，不再弹出确认')
                : agentApprovalMode === 'auto_write'
                  ? t('workbench.approval.modeAutoWriteDesc', '常规写入自动执行，系统控制仍需确认')
                  : t('workbench.approval.modeRequestApprovalDesc', '写入与系统控制操作前先询问你')
            } · ${t('agentSettings.copilotApprovalModeHint', '可在单个会话中随时切换覆盖')}`}
            action={
              <Tabs
                value={agentApprovalMode}
                onValueChange={(nextMode) => {
                  if (agentApprovalModeBusy || !onAgentApprovalModeChange) return;
                  if (nextMode === 'request_approval' || nextMode === 'auto_write' || nextMode === 'full_access') {
                    onAgentApprovalModeChange(nextMode);
                  }
                }}
              >
                <TabsList
                  size="sm"
                  aria-label={t('agentSettings.copilotApprovalMode', '业务助手默认权限')}
                  className={agentApprovalModeBusy || !onAgentApprovalModeChange ? 'pointer-events-none opacity-60' : undefined}
                >
                  <TabsTrigger value="request_approval" disabled={agentApprovalModeBusy || !onAgentApprovalModeChange}>
                    {t('workbench.approval.modeRequestApproval', '请求确认')}
                  </TabsTrigger>
                  <TabsTrigger value="auto_write" disabled={agentApprovalModeBusy || !onAgentApprovalModeChange}>
                    {t('workbench.approval.modeAutoWrite', '智能自动')}
                  </TabsTrigger>
                  <TabsTrigger value="full_access" disabled={agentApprovalModeBusy || !onAgentApprovalModeChange}>
                    {t('workbench.approval.modeFullAccess', '完全放行')}
                  </TabsTrigger>
                </TabsList>
              </Tabs>
            }
          />
        </div>
      </section>

      <section className="mb-10">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[14px] font-medium">{t('agentSettings.memoryTitle')}</h2>
          {Boolean(snapshot?.memory.entries.length) && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busyAction === 'clear-memory'}
              onClick={() => void handleClearMemory()}
            >
              {busyAction === 'clear-memory' && <Loader2 className="size-3.5 animate-spin" />}
              {t('agentSettings.clearMemory')}
            </Button>
          )}
        </div>
        <div className="rounded-[16px] border border-border bg-card px-4">
          <SettingsRow
            title={t('agentSettings.memoryMode')}
            description={t('agentSettings.memoryModeDesc')}
            action={
              <Tabs
                value={snapshot?.memory.mode ?? 'manual'}
                onValueChange={(mode) => void handleMemoryModeChange(mode as BuiltinAgentMemoryMode)}
              >
                <TabsList size="sm" aria-label={t('agentSettings.memoryMode')}>
                  <TabsTrigger value="manual">{t('agentSettings.memoryManual')}</TabsTrigger>
                  <TabsTrigger value="read_only">{t('agentSettings.memoryReadOnly')}</TabsTrigger>
                  <TabsTrigger value="off">{t('agentSettings.memoryOff')}</TabsTrigger>
                </TabsList>
              </Tabs>
            }
          />
          {(snapshot?.memory.entries ?? []).map((entry) => (
            <SettingsRow
              key={entry.id}
              title={entry.content}
              description={entry.category}
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busyAction === `remove-memory-${entry.id}`}
                  onClick={() => void handleRemoveMemory(entry.id)}
                >
                  {busyAction === `remove-memory-${entry.id}` ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Trash2 size={14} />
                  )}
                  {t('agentSettings.remove')}
                </Button>
              }
            />
          ))}
        </div>
      </section>

      <section className="mb-12">
        <h2 className="mb-4 text-[14px] font-medium">{t('agentSettings.skillsTitle')}</h2>
        <div className="rounded-[16px] border border-border bg-card px-4">
          {!snapshot?.skills.length ? (
            <div className="py-5 text-[13px] text-muted-foreground">{t('agentSettings.noSkills')}</div>
          ) : (
            snapshot.skills.map((skill) => (
              <SettingsRow
                key={skill.id}
                title={skill.name}
                description={skill.description || skill.id}
                action={
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busyAction === `remove-skill-${skill.id}`}
                    onClick={() => void handleRemoveSkill(skill.id)}
                  >
                    {busyAction === `remove-skill-${skill.id}` ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <Trash2 size={14} />
                    )}
                    {t('agentSettings.remove')}
                  </Button>
                }
              />
            ))
          )}
        </div>
      </section>
    </section>
  );
}

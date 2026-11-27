import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from '@motus-ai/seed-sdk';
import {
  ActionButton,
  SegmentedControl,
  SelectControl,
  type SelectControlOption,
} from '@motus-ai/seed-sdk/react';
import type {
  BuiltinAgentCustomProviderId,
  BuiltinAgentMemoryMode,
  BuiltinAgentSettingsSnapshot,
} from '../../shared/agent-runtime';
import { SettingsRow } from '../components/SettingsControls';
import { userFacingErrorMessage } from '../lib/errors';

const CUSTOM_PROVIDER_OPTIONS: Array<SelectControlOption<BuiltinAgentCustomProviderId>> = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'google', label: 'Google Gemini' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'dashscope', label: 'DashScope (Qwen)' },
  { value: 'xiaomi', label: 'Xiaomi' },
  { value: 'openai-completions', label: 'OpenAI Compatible' },
];

export function AgentSettingsPage() {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState<BuiltinAgentSettingsSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const [addingCustom, setAddingCustom] = useState(false);
  const [draftProvider, setDraftProvider] = useState<BuiltinAgentCustomProviderId>('openai');
  const [draftModel, setDraftModel] = useState('');
  const [draftBaseUrl, setDraftBaseUrl] = useState('');
  const [draftApiKey, setDraftApiKey] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(undefined);
    try {
      const next = await window.motusSeed.agentSettingsSnapshot();
      setSnapshot(next);
    } catch (reason) {
      setError(userFacingErrorMessage(reason));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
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

  const handleAddCustomModel = async () => {
    if (!snapshot) return;
    if (!draftModel.trim() || !draftApiKey.trim()) {
      toast.error(t('agentSettings.customModelIncomplete'));
      return;
    }
    setBusyAction('save-custom');
    try {
      const existing = snapshot.custom_profiles.map((item) => ({
        id: item.id,
        provider: item.provider,
        model: item.model,
        base_url: item.base_url,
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
          },
        ],
        default_profile_id: snapshot.default_model_profile_id || nextId,
      });
      setDraftModel('');
      setDraftBaseUrl('');
      setDraftApiKey('');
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
          <ActionButton icon={<RefreshCw size={14} />} onClick={() => void load()}>
            {t('agentSettings.retry')}
          </ActionButton>
        </div>
      </section>
    );
  }

  const modelOptions: Array<SelectControlOption<string>> = (snapshot?.models ?? []).map((item) => ({
    value: item.id,
    label: `${item.name} (${item.provider})`,
  }));

  return (
    <section className="mx-auto w-full max-w-[730px] pt-7 seed-full-motion:animate-[rise_.25s_ease_both]">
      <section className="mb-10">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[14px] font-medium">{t('agentSettings.modelsTitle')}</h2>
          <ActionButton
            icon={<Plus size={14} />}
            onClick={() => setAddingCustom((open) => !open)}
            disabled={Boolean(busyAction)}
          >
            {t('agentSettings.addCustomModel')}
          </ActionButton>
        </div>
        <div className="rounded-[16px] border border-border bg-card px-4">
          <SettingsRow
            title={t('agentSettings.defaultModel')}
            description={t('agentSettings.defaultModelDesc')}
            action={
              modelOptions.length ? (
                <SelectControl
                  label={t('agentSettings.defaultModel')}
                  value={snapshot?.default_model_profile_id || modelOptions[0]!.value}
                  options={modelOptions}
                  disabled={busyAction === 'default-model'}
                  onValueChange={(value) => void handleSelectDefault(value)}
                />
              ) : (
                <span className="text-[12px] text-muted-foreground">{t('agentSettings.noModels')}</span>
              )
            }
          />
          {addingCustom && (
            <div className="grid gap-3 border-b border-border py-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <SelectControl
                  label={t('agentSettings.provider')}
                  value={draftProvider}
                  options={CUSTOM_PROVIDER_OPTIONS}
                  onValueChange={setDraftProvider}
                />
                <input
                  className="h-9 rounded-[8px] border border-border bg-background px-3 text-[13px] text-foreground outline-none focus:border-primary"
                  placeholder={t('agentSettings.modelPlaceholder')}
                  value={draftModel}
                  onChange={(event) => setDraftModel(event.target.value)}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <input
                  type="password"
                  className="h-9 rounded-[8px] border border-border bg-background px-3 text-[13px] text-foreground outline-none focus:border-primary"
                  placeholder={t('agentSettings.apiKeyPlaceholder')}
                  value={draftApiKey}
                  onChange={(event) => setDraftApiKey(event.target.value)}
                />
                <input
                  className="h-9 rounded-[8px] border border-border bg-background px-3 text-[13px] text-foreground outline-none focus:border-primary"
                  placeholder={t('agentSettings.baseUrlPlaceholder')}
                  value={draftBaseUrl}
                  onChange={(event) => setDraftBaseUrl(event.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2">
                <ActionButton tone="ghost" onClick={() => setAddingCustom(false)}>
                  {t('common.cancel')}
                </ActionButton>
                <ActionButton
                  tone="primary"
                  busy={busyAction === 'save-custom'}
                  onClick={() => void handleAddCustomModel()}
                >
                  {t('common.save')}
                </ActionButton>
              </div>
            </div>
          )}
          {(snapshot?.custom_profiles ?? []).map((profile) => (
            <SettingsRow
              key={profile.id}
              title={`${profile.model} (${profile.provider})`}
              description={profile.base_url || t('agentSettings.customModelConfigured')}
              action={
                <ActionButton
                  tone="ghost"
                  icon={<Trash2 size={14} />}
                  busy={busyAction === `remove-model-${profile.id}`}
                  onClick={() => void handleRemoveCustomModel(profile.id)}
                >
                  {t('agentSettings.remove')}
                </ActionButton>
              }
            />
          ))}
        </div>
      </section>

      <section className="mb-10">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[14px] font-medium">{t('agentSettings.memoryTitle')}</h2>
          {Boolean(snapshot?.memory.entries.length) && (
            <ActionButton
              tone="ghost"
              busy={busyAction === 'clear-memory'}
              onClick={() => void handleClearMemory()}
            >
              {t('agentSettings.clearMemory')}
            </ActionButton>
          )}
        </div>
        <div className="rounded-[16px] border border-border bg-card px-4">
          <SettingsRow
            title={t('agentSettings.memoryMode')}
            description={t('agentSettings.memoryModeDesc')}
            action={
              <SegmentedControl
                label={t('agentSettings.memoryMode')}
                value={snapshot?.memory.mode ?? 'manual'}
                options={[
                  { value: 'manual', label: t('agentSettings.memoryManual') },
                  { value: 'read_only', label: t('agentSettings.memoryReadOnly') },
                  { value: 'off', label: t('agentSettings.memoryOff') },
                ]}
                onValueChange={(mode) => void handleMemoryModeChange(mode)}
              />
            }
          />
          {(snapshot?.memory.entries ?? []).map((entry) => (
            <SettingsRow
              key={entry.id}
              title={entry.content}
              description={entry.category}
              action={
                <ActionButton
                  tone="ghost"
                  icon={<Trash2 size={14} />}
                  busy={busyAction === `remove-memory-${entry.id}`}
                  onClick={() => void handleRemoveMemory(entry.id)}
                >
                  {t('agentSettings.remove')}
                </ActionButton>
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
                  <ActionButton
                    tone="ghost"
                    icon={<Trash2 size={14} />}
                    busy={busyAction === `remove-skill-${skill.id}`}
                    onClick={() => void handleRemoveSkill(skill.id)}
                  >
                    {t('agentSettings.remove')}
                  </ActionButton>
                }
              />
            ))
          )}
        </div>
      </section>
    </section>
  );
}

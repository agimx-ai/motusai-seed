import type { WorkbenchAssistantProfile } from '../../../shared/agent-runtime';
import type { WorkbenchDatasetCatalogItem } from '../../../shared/contracts';
import type { WorkbenchAttachmentDraft } from './workbench-attachments';
import {
  DEFAULT_WORKBENCH_STYLE_ID,
  WORKBENCH_STYLE_PRESETS,
  type WorkbenchStylePresetId,
} from './workbench-style-presets';

const DRAFTS_STORAGE_KEY = 'seed.workbench.composerDrafts.v1';
const PREFS_STORAGE_KEY = 'seed.workbench.composerPrefs.v1';
const MAX_STORED_DRAFTS = 40;
const MAX_STORED_ASSISTANT_MODELS = 80;

export const HERO_COMPOSER_SCOPE = 'hero';

export function assistantScopeKey(profile: WorkbenchAssistantProfile, appId: string): string {
  return `${profile}:${appId}`;
}

export type WorkbenchComposerDraft = {
  text: string;
  selectedDatasets: WorkbenchDatasetCatalogItem[];
  attachments: WorkbenchAttachmentDraft[];
};

type StoredDraftRecord = {
  text: string;
  selectedDatasets: WorkbenchDatasetCatalogItem[];
  updatedAt: number;
};

type StoredPreferencesRecord = {
  heroModel?: string;
  heroThinking?: string;
  heroStyleId?: WorkbenchStylePresetId;
  assistantModels?: Record<string, { model: string; thinking?: string; updatedAt: number }>;
};

const memoryAttachmentDrafts = new Map<string, WorkbenchAttachmentDraft[]>();
const fallbackStorage = new Map<string, string>();

function usableLocalStorage(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    if (
      typeof localStorage.getItem !== 'function' ||
      typeof localStorage.setItem !== 'function' ||
      typeof localStorage.removeItem !== 'function'
    ) {
      return null;
    }
    return localStorage;
  } catch {
    return null;
  }
}

function readRawKey(key: string): string | null {
  const storage = usableLocalStorage();
  if (storage) {
    try {
      return storage.getItem(key);
    } catch {
      // Fall through to in-memory fallback
    }
  }
  return fallbackStorage.get(key) ?? null;
}

function writeRawKey(key: string, value: string | null): void {
  const storage = usableLocalStorage();
  if (storage) {
    try {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
      return;
    } catch {
      // Fall through to in-memory fallback
    }
  }
  if (value === null) fallbackStorage.delete(key);
  else fallbackStorage.set(key, value);
}

function readDraftsMap(): Record<string, StoredDraftRecord> {
  try {
    const raw = readRawKey(DRAFTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, StoredDraftRecord>;
  } catch {
    return {};
  }
}

function writeDraftsMap(map: Record<string, StoredDraftRecord>): void {
  const entries = Object.entries(map).filter(
    ([, item]) => item && (Boolean(item.text) || (Array.isArray(item.selectedDatasets) && item.selectedDatasets.length > 0)),
  );
  entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
  const trimmed = Object.fromEntries(entries.slice(0, MAX_STORED_DRAFTS));
  if (Object.keys(trimmed).length === 0) {
    writeRawKey(DRAFTS_STORAGE_KEY, null);
  } else {
    writeRawKey(DRAFTS_STORAGE_KEY, JSON.stringify(trimmed));
  }
}

function readPrefs(): StoredPreferencesRecord {
  try {
    const raw = readRawKey(PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as StoredPreferencesRecord;
  } catch {
    return {};
  }
}

function writePrefs(prefs: StoredPreferencesRecord): void {
  const nextModels = { ...(prefs.assistantModels ?? {}) };
  const modelEntries = Object.entries(nextModels).sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
  const prunedModels = Object.fromEntries(modelEntries.slice(0, MAX_STORED_ASSISTANT_MODELS));
  const payload: StoredPreferencesRecord = {
    ...(prefs.heroModel ? { heroModel: prefs.heroModel } : {}),
    ...(prefs.heroThinking ? { heroThinking: prefs.heroThinking } : {}),
    ...(prefs.heroStyleId ? { heroStyleId: prefs.heroStyleId } : {}),
    ...(Object.keys(prunedModels).length > 0 ? { assistantModels: prunedModels } : {}),
  };
  if (Object.keys(payload).length === 0) {
    writeRawKey(PREFS_STORAGE_KEY, null);
  } else {
    writeRawKey(PREFS_STORAGE_KEY, JSON.stringify(payload));
  }
}

function isValidStyleId(value: unknown): value is WorkbenchStylePresetId {
  return typeof value === 'string' && WORKBENCH_STYLE_PRESETS.some((preset) => preset.id === value);
}

export function readComposerDraft(scopeKey: string): WorkbenchComposerDraft {
  if (!scopeKey) return { text: '', selectedDatasets: [], attachments: [] };
  const map = readDraftsMap();
  const stored = map[scopeKey];
  const attachments = memoryAttachmentDrafts.get(scopeKey);
  return {
    text: typeof stored?.text === 'string' ? stored.text : '',
    selectedDatasets: Array.isArray(stored?.selectedDatasets) ? [...stored.selectedDatasets] : [],
    attachments: attachments ? [...attachments] : [],
  };
}

export function writeComposerDraft(scopeKey: string, draft: WorkbenchComposerDraft): void {
  if (!scopeKey) return;
  if (draft.attachments.length > 0) {
    memoryAttachmentDrafts.set(scopeKey, [...draft.attachments]);
  } else {
    memoryAttachmentDrafts.delete(scopeKey);
  }
  const map = readDraftsMap();
  if (draft.text.length > 0 || draft.selectedDatasets.length > 0) {
    map[scopeKey] = {
      text: draft.text,
      selectedDatasets: [...draft.selectedDatasets],
      updatedAt: Date.now(),
    };
  } else {
    delete map[scopeKey];
  }
  writeDraftsMap(map);
}

export function clearComposerDraft(scopeKey: string): void {
  if (!scopeKey) return;
  memoryAttachmentDrafts.delete(scopeKey);
  const map = readDraftsMap();
  if (scopeKey in map) {
    delete map[scopeKey];
    writeDraftsMap(map);
  }
}

export function readHeroPreferences(): { model: string; thinking: string; styleId: WorkbenchStylePresetId } {
  const prefs = readPrefs();
  return {
    model: typeof prefs.heroModel === 'string' ? prefs.heroModel : '',
    thinking: typeof prefs.heroThinking === 'string' ? prefs.heroThinking : '',
    styleId: isValidStyleId(prefs.heroStyleId) ? prefs.heroStyleId : DEFAULT_WORKBENCH_STYLE_ID,
  };
}

export function writeHeroModel(model: string): void {
  const prefs = readPrefs();
  if (model) {
    prefs.heroModel = model;
  } else {
    delete prefs.heroModel;
  }
  writePrefs(prefs);
}

export function writeHeroThinking(thinking: string): void {
  const prefs = readPrefs();
  if (thinking) {
    prefs.heroThinking = thinking;
  } else {
    delete prefs.heroThinking;
  }
  writePrefs(prefs);
}

export function writeHeroStyleId(styleId: WorkbenchStylePresetId): void {
  if (!isValidStyleId(styleId)) return;
  const prefs = readPrefs();
  prefs.heroStyleId = styleId;
  writePrefs(prefs);
}

export function readAssistantModel(profile: WorkbenchAssistantProfile, appId: string): string {
  if (!appId) return '';
  const prefs = readPrefs();
  const entry = prefs.assistantModels?.[assistantScopeKey(profile, appId)];
  return typeof entry?.model === 'string' ? entry.model : '';
}

export function writeAssistantModel(profile: WorkbenchAssistantProfile, appId: string, model: string): void {
  if (!appId) return;
  const prefs = readPrefs();
  const assistantModels = { ...(prefs.assistantModels ?? {}) };
  const key = assistantScopeKey(profile, appId);
  const existingThinking = assistantModels[key]?.thinking;
  if (model || existingThinking) {
    assistantModels[key] = {
      model,
      ...(existingThinking ? { thinking: existingThinking } : {}),
      updatedAt: Date.now(),
    };
  } else {
    delete assistantModels[key];
  }
  prefs.assistantModels = assistantModels;
  writePrefs(prefs);
}

export function readAssistantThinking(profile: WorkbenchAssistantProfile, appId: string): string {
  if (!appId) return '';
  const prefs = readPrefs();
  const entry = prefs.assistantModels?.[assistantScopeKey(profile, appId)];
  return typeof entry?.thinking === 'string' ? entry.thinking : '';
}

export function writeAssistantThinking(profile: WorkbenchAssistantProfile, appId: string, thinking: string): void {
  if (!appId) return;
  const prefs = readPrefs();
  const assistantModels = { ...(prefs.assistantModels ?? {}) };
  const key = assistantScopeKey(profile, appId);
  const existingModel = typeof assistantModels[key]?.model === 'string' ? assistantModels[key].model : '';
  if (existingModel || thinking) {
    assistantModels[key] = {
      model: existingModel,
      ...(thinking ? { thinking } : {}),
      updatedAt: Date.now(),
    };
  } else {
    delete assistantModels[key];
  }
  prefs.assistantModels = assistantModels;
  writePrefs(prefs);
}

export function clearAppComposerState(appId: string): void {
  if (!appId) return;
  const scopes = [
    assistantScopeKey('workbench-build', appId),
    assistantScopeKey('workbench-copilot', appId),
  ];
  const drafts = readDraftsMap();
  let draftsChanged = false;
  for (const scope of scopes) {
    memoryAttachmentDrafts.delete(scope);
    if (scope in drafts) {
      delete drafts[scope];
      draftsChanged = true;
    }
  }
  if (draftsChanged) writeDraftsMap(drafts);

  const prefs = readPrefs();
  if (prefs.assistantModels) {
    const assistantModels = { ...prefs.assistantModels };
    let prefsChanged = false;
    for (const scope of scopes) {
      if (scope in assistantModels) {
        delete assistantModels[scope];
        prefsChanged = true;
      }
    }
    if (prefsChanged) {
      prefs.assistantModels = assistantModels;
      writePrefs(prefs);
    }
  }
}

export function resetWorkbenchComposerStoreForTest(): void {
  memoryAttachmentDrafts.clear();
  fallbackStorage.clear();
  writeRawKey(DRAFTS_STORAGE_KEY, null);
  writeRawKey(PREFS_STORAGE_KEY, null);
}

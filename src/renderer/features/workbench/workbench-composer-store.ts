import type {
  WorkbenchAssistantProfile,
  WorkbenchBuildAttachment,
  WorkbenchBuildMode,
} from '../../../shared/agent-runtime';
import type { WorkbenchDatasetCatalogItem } from '../../../shared/contracts';
import type { WorkbenchAttachmentDraft } from './workbench-attachments';
import type { WorkbenchCanvasSelection } from './workbench-canvas-context';
import {
  DEFAULT_WORKBENCH_STYLE_ID,
  isValidWorkbenchStyleKey,
  type WorkbenchStylePresetId,
} from './workbench-style-presets';

const DRAFTS_STORAGE_KEY = 'seed.workbench.composerDrafts.v1';
const PREFS_STORAGE_KEY = 'seed.workbench.composerPrefs.v1';
const MAX_STORED_DRAFTS = 40;
const MAX_STORED_ASSISTANT_MODELS = 80;
const MAX_STORED_IMAGE_BASE64_CHARS = 2_200_000;
const MAX_STORED_PREVIEW_URL_CHARS = 131_072;

export const HERO_COMPOSER_SCOPE = 'hero';

export function assistantScopeKey(
  profile: WorkbenchAssistantProfile,
  appId: string,
  orgScope?: string,
): string {
  const normalizedOrg = typeof orgScope === 'string' ? orgScope.trim() : '';
  if (normalizedOrg && normalizedOrg !== 'default') {
    return `${normalizedOrg}:${profile}:${appId}`;
  }
  return `${profile}:${appId}`;
}

export type WorkbenchComposerDraft = {
  text: string;
  selectedDatasets: WorkbenchDatasetCatalogItem[];
  attachments: WorkbenchAttachmentDraft[];
};

export type WorkbenchQueuedMessage = {
  id: string;
  rawText: string;
  encodedText: string;
  previewText: string;
  buildMode?: WorkbenchBuildMode;
  attachments: WorkbenchBuildAttachment[];
  draftAttachments: WorkbenchAttachmentDraft[];
  selectedDatasets: WorkbenchDatasetCatalogItem[];
  canvasSelections: WorkbenchCanvasSelection[];
  createdAt: number;
};

type StoredDraftRecord = {
  text: string;
  selectedDatasets: WorkbenchDatasetCatalogItem[];
  attachments?: WorkbenchAttachmentDraft[];
  updatedAt: number;
};

type StoredPreferencesRecord = {
  heroModel?: string;
  heroThinking?: string;
  heroStyleId?: WorkbenchStylePresetId;
  heroBuildMode?: WorkbenchBuildMode;
  assistantModels?: Record<
    string,
    { model: string; thinking?: string; buildMode?: WorkbenchBuildMode; updatedAt: number }
  >;
};

const memoryAttachmentDrafts = new Map<string, WorkbenchAttachmentDraft[]>();
const memoryQueuedMessages = new Map<string, WorkbenchQueuedMessage[]>();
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

function serializeAttachmentDraftsForStorage(
  attachments: readonly WorkbenchAttachmentDraft[],
  compactImagesOnly = false,
): WorkbenchAttachmentDraft[] {
  const result: WorkbenchAttachmentDraft[] = [];
  for (const item of attachments) {
    if (!item || typeof item.id !== 'string' || !item.id || !item.attachment) continue;
    const { attachment, previewUrl, previewText } = item;
    if (attachment.kind === 'image') {
      if (!compactImagesOnly && attachment.data.length <= MAX_STORED_IMAGE_BASE64_CHARS) {
        result.push({
          id: item.id,
          attachment: {
            kind: 'image',
            name: attachment.name,
            mimeType: attachment.mimeType,
            data: attachment.data,
            size: attachment.size,
            ...(attachment.path ? { path: attachment.path } : {}),
          },
        });
      } else if (attachment.path) {
        result.push({
          id: item.id,
          attachment: {
            kind: 'local_file',
            path: attachment.path,
            name: attachment.name,
            mimeType: attachment.mimeType,
            size: attachment.size,
          },
        });
      }
      continue;
    }
    if (attachment.kind === 'local_file' || attachment.kind === 'text') {
      const compactPreviewUrl =
        !compactImagesOnly && typeof previewUrl === 'string' && previewUrl.length <= MAX_STORED_PREVIEW_URL_CHARS
          ? previewUrl
          : undefined;
      const compactPreviewText =
        typeof previewText === 'string' && previewText ? previewText.slice(0, 600) : undefined;
      result.push({
        id: item.id,
        attachment: { ...attachment },
        ...(compactPreviewUrl ? { previewUrl: compactPreviewUrl } : {}),
        ...(compactPreviewText ? { previewText: compactPreviewText } : {}),
      });
    }
  }
  return result;
}

function deserializeAttachmentDraftsFromStorage(raw: unknown): WorkbenchAttachmentDraft[] {
  if (!Array.isArray(raw)) return [];
  const validImageMimes = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
  const result: WorkbenchAttachmentDraft[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Partial<WorkbenchAttachmentDraft>;
    if (typeof candidate.id !== 'string' || !candidate.id || !candidate.attachment || typeof candidate.attachment !== 'object') {
      continue;
    }
    const att = candidate.attachment as Record<string, unknown>;
    const previewText = typeof candidate.previewText === 'string' ? candidate.previewText : undefined;
    if (
      att.kind === 'image' &&
      typeof att.name === 'string' &&
      typeof att.mimeType === 'string' &&
      validImageMimes.has(att.mimeType) &&
      typeof att.data === 'string' &&
      att.data.length > 0 &&
      typeof att.size === 'number'
    ) {
      const mimeType = att.mimeType as 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
      const reconstructedPreviewUrl =
        typeof candidate.previewUrl === 'string' && candidate.previewUrl
          ? candidate.previewUrl
          : `data:${mimeType};base64,${att.data}`;
      result.push({
        id: candidate.id,
        attachment: {
          kind: 'image',
          name: att.name,
          mimeType,
          data: att.data,
          size: att.size,
          ...(typeof att.path === 'string' && att.path ? { path: att.path } : {}),
        },
        previewUrl: reconstructedPreviewUrl,
      });
    } else if (
      att.kind === 'local_file' &&
      typeof att.path === 'string' &&
      att.path &&
      typeof att.name === 'string' &&
      typeof att.mimeType === 'string' &&
      typeof att.size === 'number'
    ) {
      result.push({
        id: candidate.id,
        attachment: {
          kind: 'local_file',
          path: att.path,
          name: att.name,
          mimeType: att.mimeType,
          size: att.size,
        },
        ...(typeof candidate.previewUrl === 'string' && candidate.previewUrl ? { previewUrl: candidate.previewUrl } : {}),
        ...(previewText ? { previewText } : {}),
      });
    } else if (
      att.kind === 'text' &&
      typeof att.name === 'string' &&
      typeof att.mimeType === 'string' &&
      typeof att.content === 'string' &&
      att.content.length > 0 &&
      typeof att.size === 'number'
    ) {
      result.push({
        id: candidate.id,
        attachment: {
          kind: 'text',
          name: att.name,
          mimeType: att.mimeType,
          content: att.content,
          size: att.size,
          ...(typeof att.path === 'string' && att.path ? { path: att.path } : {}),
        },
        ...(typeof candidate.previewUrl === 'string' && candidate.previewUrl ? { previewUrl: candidate.previewUrl } : {}),
        ...(previewText ? { previewText } : {}),
      });
    }
  }
  return result;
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
  const pruneAndTrim = (source: Record<string, StoredDraftRecord>, compactImagesOnly: boolean) => {
    const entries = Object.entries(source)
      .map(([key, item]) => {
        if (!item) return null;
        const compactedAttachments =
          Array.isArray(item.attachments) && item.attachments.length > 0
            ? compactImagesOnly
              ? serializeAttachmentDraftsForStorage(item.attachments, true)
              : item.attachments
            : undefined;
        const nextItem: StoredDraftRecord = {
          text: typeof item.text === 'string' ? item.text : '',
          selectedDatasets: Array.isArray(item.selectedDatasets) ? item.selectedDatasets : [],
          ...(compactedAttachments && compactedAttachments.length > 0 ? { attachments: compactedAttachments } : {}),
          updatedAt: item.updatedAt ?? Date.now(),
        };
        if (
          !nextItem.text &&
          nextItem.selectedDatasets.length === 0 &&
          (!nextItem.attachments || nextItem.attachments.length === 0)
        ) {
          return null;
        }
        return [key, nextItem] as const;
      })
      .filter((entry): entry is readonly [string, StoredDraftRecord] => entry !== null);

    entries.sort((a, b) => (b[1].updatedAt ?? 0) - (a[1].updatedAt ?? 0));
    return Object.fromEntries(entries.slice(0, MAX_STORED_DRAFTS));
  };

  const trimmed = pruneAndTrim(map, false);
  if (Object.keys(trimmed).length === 0) {
    writeRawKey(DRAFTS_STORAGE_KEY, null);
    return;
  }

  const storage = usableLocalStorage();
  const payload = JSON.stringify(trimmed);
  if (!storage) {
    fallbackStorage.set(DRAFTS_STORAGE_KEY, payload);
    return;
  }

  try {
    storage.setItem(DRAFTS_STORAGE_KEY, payload);
  } catch {
    const compact = pruneAndTrim(map, true);
    if (Object.keys(compact).length === 0) {
      writeRawKey(DRAFTS_STORAGE_KEY, null);
      return;
    }
    const compactPayload = JSON.stringify(compact);
    try {
      storage.setItem(DRAFTS_STORAGE_KEY, compactPayload);
    } catch {
      fallbackStorage.set(DRAFTS_STORAGE_KEY, compactPayload);
    }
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
    ...(prefs.heroBuildMode === 'plan' ? { heroBuildMode: 'plan' } : {}),
    ...(Object.keys(prunedModels).length > 0 ? { assistantModels: prunedModels } : {}),
  };
  if (Object.keys(payload).length === 0) {
    writeRawKey(PREFS_STORAGE_KEY, null);
  } else {
    writeRawKey(PREFS_STORAGE_KEY, JSON.stringify(payload));
  }
}

function isValidStyleId(value: unknown): value is WorkbenchStylePresetId {
  return isValidWorkbenchStyleKey(value);
}

export function readComposerDraft(scopeKey: string): WorkbenchComposerDraft {
  if (!scopeKey) return { text: '', selectedDatasets: [], attachments: [] };
  const map = readDraftsMap();
  const stored = map[scopeKey];
  const cachedAttachments = memoryAttachmentDrafts.get(scopeKey);
  const attachments = cachedAttachments
    ? [...cachedAttachments]
    : deserializeAttachmentDraftsFromStorage(stored?.attachments);
  if (!cachedAttachments && attachments.length > 0) {
    memoryAttachmentDrafts.set(scopeKey, [...attachments]);
  }
  return {
    text: typeof stored?.text === 'string' ? stored.text : '',
    selectedDatasets: Array.isArray(stored?.selectedDatasets) ? [...stored.selectedDatasets] : [],
    attachments,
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
  const storedAttachments = serializeAttachmentDraftsForStorage(draft.attachments);
  if (draft.text.length > 0 || draft.selectedDatasets.length > 0 || storedAttachments.length > 0) {
    map[scopeKey] = {
      text: draft.text,
      selectedDatasets: [...draft.selectedDatasets],
      ...(storedAttachments.length > 0 ? { attachments: storedAttachments } : {}),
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

export function loadQueuedMessages(scopeKey: string): WorkbenchQueuedMessage[] {
  if (!scopeKey) return [];
  return [...(memoryQueuedMessages.get(scopeKey) ?? [])];
}

export function saveQueuedMessages(scopeKey: string, items: readonly WorkbenchQueuedMessage[]): void {
  if (!scopeKey) return;
  if (items.length === 0) {
    memoryQueuedMessages.delete(scopeKey);
  } else {
    memoryQueuedMessages.set(scopeKey, [...items]);
  }
}

export function clearQueuedMessages(scopeKey: string): void {
  if (!scopeKey) return;
  memoryQueuedMessages.delete(scopeKey);
}

export function readHeroPreferences(): {
  model: string;
  thinking: string;
  styleId: WorkbenchStylePresetId;
  buildMode: WorkbenchBuildMode;
} {
  const prefs = readPrefs();
  return {
    model: typeof prefs.heroModel === 'string' ? prefs.heroModel : '',
    thinking: typeof prefs.heroThinking === 'string' ? prefs.heroThinking : '',
    styleId: isValidStyleId(prefs.heroStyleId) ? prefs.heroStyleId : DEFAULT_WORKBENCH_STYLE_ID,
    buildMode: prefs.heroBuildMode === 'plan' ? 'plan' : 'direct',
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

export function writeHeroBuildMode(mode: WorkbenchBuildMode): void {
  const prefs = readPrefs();
  if (mode === 'plan') {
    prefs.heroBuildMode = 'plan';
  } else {
    delete prefs.heroBuildMode;
  }
  writePrefs(prefs);
}

function updateAssistantEntry(
  profile: WorkbenchAssistantProfile,
  appId: string,
  patch: { model?: string; thinking?: string; buildMode?: WorkbenchBuildMode },
  orgScope?: string,
): void {
  if (!appId) return;
  const prefs = readPrefs();
  const assistantModels = { ...(prefs.assistantModels ?? {}) };
  const key = assistantScopeKey(profile, appId, orgScope);
  const current = assistantModels[key];
  const nextModel = patch.model !== undefined ? patch.model : typeof current?.model === 'string' ? current.model : '';
  const nextThinking =
    patch.thinking !== undefined ? patch.thinking : typeof current?.thinking === 'string' ? current.thinking : '';
  const nextBuildMode: WorkbenchBuildMode | undefined =
    patch.buildMode !== undefined
      ? patch.buildMode === 'plan'
        ? 'plan'
        : undefined
      : current?.buildMode === 'plan'
        ? 'plan'
        : undefined;

  if (nextModel || nextThinking || nextBuildMode === 'plan') {
    assistantModels[key] = {
      model: nextModel,
      ...(nextThinking ? { thinking: nextThinking } : {}),
      ...(nextBuildMode === 'plan' ? { buildMode: 'plan' } : {}),
      updatedAt: Date.now(),
    };
  } else {
    delete assistantModels[key];
  }
  prefs.assistantModels = assistantModels;
  writePrefs(prefs);
}

export function readAssistantModel(
  profile: WorkbenchAssistantProfile,
  appId: string,
  orgScope?: string,
): string {
  if (!appId) return '';
  const prefs = readPrefs();
  const entry = prefs.assistantModels?.[assistantScopeKey(profile, appId, orgScope)];
  return typeof entry?.model === 'string' ? entry.model : '';
}

export function writeAssistantModel(
  profile: WorkbenchAssistantProfile,
  appId: string,
  model: string,
  orgScope?: string,
): void {
  updateAssistantEntry(profile, appId, { model }, orgScope);
}

export function readAssistantThinking(
  profile: WorkbenchAssistantProfile,
  appId: string,
  orgScope?: string,
): string {
  if (!appId) return '';
  const prefs = readPrefs();
  const entry = prefs.assistantModels?.[assistantScopeKey(profile, appId, orgScope)];
  return typeof entry?.thinking === 'string' ? entry.thinking : '';
}

export function writeAssistantThinking(
  profile: WorkbenchAssistantProfile,
  appId: string,
  thinking: string,
  orgScope?: string,
): void {
  updateAssistantEntry(profile, appId, { thinking }, orgScope);
}

export function readAssistantBuildMode(
  profile: WorkbenchAssistantProfile,
  appId: string,
  orgScope?: string,
): WorkbenchBuildMode {
  if (!appId || profile !== 'workbench-build') return 'direct';
  const prefs = readPrefs();
  const entry = prefs.assistantModels?.[assistantScopeKey(profile, appId, orgScope)];
  return entry?.buildMode === 'plan' ? 'plan' : 'direct';
}

export function writeAssistantBuildMode(
  profile: WorkbenchAssistantProfile,
  appId: string,
  mode: WorkbenchBuildMode,
  orgScope?: string,
): void {
  if (!appId || profile !== 'workbench-build') return;
  updateAssistantEntry(profile, appId, { buildMode: mode }, orgScope);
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
    memoryQueuedMessages.delete(scope);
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
    const suffixes = scopes.map((scope) => `:${scope}`);
    for (const key of Object.keys(assistantModels)) {
      if (scopes.includes(key) || suffixes.some((suffix) => key.endsWith(suffix))) {
        delete assistantModels[key];
        prefsChanged = true;
      }
    }
    if (prefsChanged) {
      prefs.assistantModels = assistantModels;
      writePrefs(prefs);
    }
  }
}

export function clearMemoryComposerDraftCacheForTest(): void {
  memoryAttachmentDrafts.clear();
  memoryQueuedMessages.clear();
}

export function resetWorkbenchComposerStoreForTest(): void {
  memoryAttachmentDrafts.clear();
  memoryQueuedMessages.clear();
  fallbackStorage.clear();
  writeRawKey(DRAFTS_STORAGE_KEY, null);
  writeRawKey(PREFS_STORAGE_KEY, null);
}

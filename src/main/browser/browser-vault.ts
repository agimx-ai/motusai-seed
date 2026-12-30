import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { safeStorage } from 'electron';
import type {
  BrowserBookmarkImportResult,
  BrowserBookmarkItem,
  BrowserClearDataOptions,
  BrowserCredentialSummary,
  BrowserCsvImportResult,
  BrowserHistoryEntry,
  BrowserOmniboxSuggestion,
  BrowserPersistedTabsState,
  BrowserSettingsState,
} from '../../shared/browser-work';
import { readExternalBrowserBookmarks } from './bookmark-importer';
import { normalizeHttpOrigin, parsePasswordCsv } from './csv-password-parser';

export type VaultCipher = {
  isAvailable(): boolean;
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
};

const defaultElectronCipher: VaultCipher = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plaintext: string) => safeStorage.encryptString(plaintext).toString('base64'),
  decrypt: (ciphertext: string) => safeStorage.decryptString(Buffer.from(ciphertext, 'base64')),
};

type StoredCredentialRecord = {
  id: string;
  origin: string;
  url: string;
  label: string;
  username: string;
  encryptedPassword: string;
  createdAt: string;
  updatedAt: string;
};

type PersistedVaultFile = {
  version: 1;
  credentials: StoredCredentialRecord[];
};

type PersistedBrowserDataFile = {
  version: 1;
  bookmarks: BrowserBookmarkItem[];
  history: BrowserHistoryEntry[];
  settings: BrowserSettingsState;
  sessionTabs?: BrowserPersistedTabsState;
};

const MAX_PERSISTED_TABS = 20;

function formatDisplayUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.host.replace(/^www\./i, '');
    const path = parsed.pathname === '/' ? '' : parsed.pathname;
    const suffix = `${path}${parsed.search}`;
    return `${host}${suffix}` || rawUrl;
  } catch {
    return rawUrl.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
  }
}

function sanitizeFaviconUrl(raw?: string): string | undefined {
  const clean = (raw ?? '').trim();
  if (!clean || clean.length > 2000) return undefined;
  if (clean.startsWith('http://') || clean.startsWith('https://') || clean.startsWith('data:image/')) {
    return clean;
  }
  return undefined;
}

const DEFAULT_SETTINGS: BrowserSettingsState = {
  homeUrl: '',
  autoPromptSavePassword: true,
  executorModelProfileId: '',
  defaultDevicePreset: 'desktop',
  glowPreset: 'aurora',
};

const MAX_HISTORY_ENTRIES = 1_500;
const MAX_BOOKMARKS = 1_000;

function toSummary(record: StoredCredentialRecord): BrowserCredentialSummary {
  return {
    id: record.id,
    origin: record.origin,
    url: record.url,
    label: record.label,
    username: record.username,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

/**
 * Local encrypted credential vault & browser metadata store for Delegate.
 * Passwords are encrypted via Electron safeStorage (Keychain / DPAPI) and never exposed
 * to renderer summaries or LLM contexts.
 */
export class BrowserVaultStore {
  private readonly vaultPath: string;
  private readonly dataPath: string;
  private readonly cipher: VaultCipher;
  private credentials: StoredCredentialRecord[] = [];
  private bookmarks: BrowserBookmarkItem[] = [];
  private history: BrowserHistoryEntry[] = [];
  private settings: BrowserSettingsState = { ...DEFAULT_SETTINGS };
  private sessionTabs: BrowserPersistedTabsState = { tabs: [], activeIndex: 0 };

  constructor(storageRoot: string, cipher: VaultCipher = defaultElectronCipher) {
    this.vaultPath = join(storageRoot, 'vault.json');
    this.dataPath = join(storageRoot, 'browser-data.json');
    this.cipher = cipher;
    this.load();
  }

  private load(): void {
    if (existsSync(this.vaultPath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.vaultPath, 'utf8')) as Partial<PersistedVaultFile>;
        if (Array.isArray(parsed.credentials)) {
          this.credentials = parsed.credentials.filter(
            (item): item is StoredCredentialRecord =>
              Boolean(item && typeof item.id === 'string' && typeof item.origin === 'string' && typeof item.encryptedPassword === 'string'),
          );
        }
      } catch {
        this.credentials = [];
      }
    }

    if (existsSync(this.dataPath)) {
      try {
        const parsed = JSON.parse(readFileSync(this.dataPath, 'utf8')) as Partial<PersistedBrowserDataFile>;
        if (Array.isArray(parsed.bookmarks)) {
          this.bookmarks = parsed.bookmarks.slice(0, MAX_BOOKMARKS);
        }
        if (Array.isArray(parsed.history)) {
          this.history = parsed.history.slice(0, MAX_HISTORY_ENTRIES);
        }
        if (parsed.settings && typeof parsed.settings === 'object') {
          const s = parsed.settings as Partial<BrowserSettingsState>;
          this.settings = {
            homeUrl: typeof s.homeUrl === 'string' ? s.homeUrl : DEFAULT_SETTINGS.homeUrl,
            autoPromptSavePassword:
              typeof s.autoPromptSavePassword === 'boolean'
                ? s.autoPromptSavePassword
                : DEFAULT_SETTINGS.autoPromptSavePassword,
            executorModelProfileId:
              typeof s.executorModelProfileId === 'string'
                ? s.executorModelProfileId
                : DEFAULT_SETTINGS.executorModelProfileId,
            defaultDevicePreset:
              s.defaultDevicePreset === 'desktop' ||
              s.defaultDevicePreset === 'mobile' ||
              s.defaultDevicePreset === 'tablet'
                ? s.defaultDevicePreset
                : DEFAULT_SETTINGS.defaultDevicePreset,
            glowPreset:
              s.glowPreset === 'aurora' ||
              s.glowPreset === 'halo' ||
              s.glowPreset === 'frost' ||
              s.glowPreset === 'spark'
                ? s.glowPreset
                : DEFAULT_SETTINGS.glowPreset,
          };
        }
        if (parsed.sessionTabs && Array.isArray(parsed.sessionTabs.tabs)) {
          const validTabs = parsed.sessionTabs.tabs
            .filter((t) => Boolean(t && typeof t.url === 'string' && normalizeHttpOrigin(t.url)))
            .slice(0, MAX_PERSISTED_TABS)
            .map((t) => ({
              url: normalizeHttpOrigin(t.url)!.url,
              title: typeof t.title === 'string' && t.title.trim() ? t.title.trim() : formatDisplayUrl(t.url),
              ...(sanitizeFaviconUrl(t.faviconUrl) ? { faviconUrl: sanitizeFaviconUrl(t.faviconUrl) } : {}),
            }));
          const rawIdx = typeof parsed.sessionTabs.activeIndex === 'number' ? parsed.sessionTabs.activeIndex : 0;
          this.sessionTabs = {
            tabs: validTabs,
            activeIndex: Math.max(0, Math.min(Math.max(0, validTabs.length - 1), rawIdx)),
          };
        }
      } catch {
        this.bookmarks = [];
        this.history = [];
        this.settings = { ...DEFAULT_SETTINGS };
        this.sessionTabs = { tabs: [], activeIndex: 0 };
      }
    }
  }

  private saveVault(): void {
    mkdirSync(dirname(this.vaultPath), { recursive: true });
    const payload: PersistedVaultFile = {
      version: 1,
      credentials: this.credentials,
    };
    writeFileSync(this.vaultPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
  }

  private saveData(): void {
    mkdirSync(dirname(this.dataPath), { recursive: true });
    const payload: PersistedBrowserDataFile = {
      version: 1,
      bookmarks: this.bookmarks.slice(0, MAX_BOOKMARKS),
      history: this.history.slice(0, MAX_HISTORY_ENTRIES),
      settings: this.settings,
      sessionTabs: this.sessionTabs,
    };
    writeFileSync(this.dataPath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
  }

  private requireCipher(): void {
    if (!this.cipher.isAvailable()) {
      throw new Error('当前系统安全加密存储不可用，无法保存或读取密码凭据。');
    }
  }

  listCredentials(): BrowserCredentialSummary[] {
    return this.credentials
      .map(toSummary)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  matchCredentialsForUrl(rawUrl: string): BrowserCredentialSummary[] {
    const normalized = normalizeHttpOrigin(rawUrl);
    if (!normalized) return [];
    return this.credentials
      .filter((item) => item.origin === normalized.origin)
      .map(toSummary)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  saveCredential(input: {
    id?: string;
    url: string;
    label?: string;
    username: string;
    password: string;
  }): BrowserCredentialSummary {
    this.requireCipher();
    const normalized = normalizeHttpOrigin(input.url);
    if (!normalized) {
      throw new Error('请输入有效的 HTTP/HTTPS 网址。');
    }
    const password = input.password;
    if (!password) {
      throw new Error('密码不能为空。');
    }
    const username = input.username.trim();
    const label = (input.label?.trim() || normalized.host);
    const now = new Date().toISOString();
    const encryptedPassword = this.cipher.encrypt(password);

    const existing =
      (input.id ? this.credentials.find((item) => item.id === input.id) : undefined) ??
      this.credentials.find((item) => item.origin === normalized.origin && item.username === username);

    if (existing) {
      existing.url = normalized.url;
      existing.origin = normalized.origin;
      existing.label = label;
      existing.username = username;
      existing.encryptedPassword = encryptedPassword;
      existing.updatedAt = now;
      this.saveVault();
      return toSummary(existing);
    }

    const record: StoredCredentialRecord = {
      id: `cred_${randomUUID().slice(0, 12)}`,
      origin: normalized.origin,
      url: normalized.url,
      label,
      username,
      encryptedPassword,
      createdAt: now,
      updatedAt: now,
    };
    this.credentials.unshift(record);
    this.saveVault();
    return toSummary(record);
  }

  deleteCredential(id: string): boolean {
    const before = this.credentials.length;
    this.credentials = this.credentials.filter((item) => item.id !== id);
    if (this.credentials.length !== before) {
      this.saveVault();
      return true;
    }
    return false;
  }

  /**
   * Decrypts a credential ONLY when the target page's exact origin matches the stored origin.
   * Result MUST be consumed solely in Electron main process for CDP autofill.
   */
  decryptCredentialForExactOrigin(
    credentialId: string,
    targetPageUrl: string,
  ): { username: string; password: string; label: string; origin: string } {
    this.requireCipher();
    const target = normalizeHttpOrigin(targetPageUrl);
    if (!target) {
      throw new Error('当前页面不是有效的 HTTP/HTTPS 网页，拒绝自动填充凭据。');
    }
    const record = this.credentials.find((item) => item.id === credentialId);
    if (!record) {
      throw new Error('未找到对应的已保存凭据。');
    }
    if (record.origin !== target.origin) {
      throw new Error(`域名不匹配（凭据属于 ${record.origin}，当前页面为 ${target.origin}），已阻止跨站填充。`);
    }
    const password = this.cipher.decrypt(record.encryptedPassword);
    return {
      username: record.username,
      password,
      label: record.label,
      origin: record.origin,
    };
  }

  async importPasswordsCsvFile(input: {
    filePath: string;
    deleteSourceAfterImport: boolean;
  }): Promise<BrowserCsvImportResult> {
    this.requireCipher();
    const content = await readFile(input.filePath, 'utf8');
    const parsed = parsePasswordCsv(content);
    let importedCount = 0;
    let updatedCount = 0;
    const now = new Date().toISOString();

    for (const item of parsed.records) {
      const encryptedPassword = this.cipher.encrypt(item.password);
      const existing = this.credentials.find(
        (cred) => cred.origin === item.origin && cred.username === item.username,
      );
      if (existing) {
        existing.url = item.url;
        existing.label = item.label || existing.label;
        existing.encryptedPassword = encryptedPassword;
        existing.updatedAt = now;
        updatedCount += 1;
      } else {
        this.credentials.push({
          id: `cred_${randomUUID().slice(0, 12)}`,
          origin: item.origin,
          url: item.url,
          label: item.label,
          username: item.username,
          encryptedPassword,
          createdAt: now,
          updatedAt: now,
        });
        importedCount += 1;
      }
    }

    if (importedCount > 0 || updatedCount > 0) {
      this.saveVault();
    }

    let deletedSourceFile = false;
    if (input.deleteSourceAfterImport) {
      try {
        unlinkSync(input.filePath);
        deletedSourceFile = true;
      } catch {
        deletedSourceFile = false;
      }
    }

    return {
      importedCount,
      updatedCount,
      skippedCount: parsed.skippedCount,
      deletedSourceFile,
      totalCredentials: this.credentials.length,
    };
  }

  listBookmarks(): BrowserBookmarkItem[] {
    return [...this.bookmarks];
  }

  addBookmark(input: {
    title: string;
    url: string;
    faviconUrl?: string;
    folder?: string;
    source?: 'manual' | 'chrome' | 'edge';
  }): BrowserBookmarkItem {
    const normalized = normalizeHttpOrigin(input.url);
    if (!normalized) {
      throw new Error('请输入有效的 HTTP/HTTPS 网址。');
    }
    const cleanFavicon = sanitizeFaviconUrl(input.faviconUrl);
    const existing = this.bookmarks.find((item) => item.url === normalized.url);
    if (existing) {
      existing.title = input.title.trim() || existing.title;
      if (cleanFavicon) existing.faviconUrl = cleanFavicon;
      if (input.folder !== undefined) existing.folder = input.folder.trim() || undefined;
      this.saveData();
      return { ...existing };
    }
    const item: BrowserBookmarkItem = {
      id: `bm_${randomUUID().slice(0, 12)}`,
      title: input.title.trim() || normalized.host,
      url: normalized.url,
      ...(cleanFavicon ? { faviconUrl: cleanFavicon } : {}),
      ...(input.folder?.trim() ? { folder: input.folder.trim() } : {}),
      source: input.source ?? 'manual',
      createdAt: new Date().toISOString(),
    };
    this.bookmarks.unshift(item);
    if (this.bookmarks.length > MAX_BOOKMARKS) {
      this.bookmarks = this.bookmarks.slice(0, MAX_BOOKMARKS);
    }
    this.saveData();
    return { ...item };
  }

  removeBookmark(id: string): boolean {
    const before = this.bookmarks.length;
    this.bookmarks = this.bookmarks.filter((item) => item.id !== id);
    if (this.bookmarks.length !== before) {
      this.saveData();
      return true;
    }
    return false;
  }

  async importExternalBookmarks(source: 'chrome' | 'edge'): Promise<BrowserBookmarkImportResult> {
    const items = await readExternalBrowserBookmarks(source);
    const existingUrls = new Set(this.bookmarks.map((item) => item.url));
    let importedCount = 0;
    let skippedCount = 0;
    const now = new Date().toISOString();

    for (const item of items) {
      if (existingUrls.has(item.url) || this.bookmarks.length >= MAX_BOOKMARKS) {
        skippedCount += 1;
        continue;
      }
      existingUrls.add(item.url);
      this.bookmarks.push({
        id: `bm_${randomUUID().slice(0, 12)}`,
        title: item.title,
        url: item.url,
        ...(item.folder ? { folder: item.folder } : {}),
        source,
        createdAt: now,
      });
      importedCount += 1;
    }

    if (importedCount > 0) {
      this.saveData();
    }

    return {
      source,
      importedCount,
      skippedCount,
      totalBookmarks: this.bookmarks.length,
    };
  }

  recordVisit(url: string, title: string, faviconUrl?: string): void {
    const normalized = normalizeHttpOrigin(url);
    if (!normalized) return;
    const cleanFavicon = sanitizeFaviconUrl(faviconUrl);
    const now = new Date().toISOString();
    const existing = this.history.find((item) => item.url === normalized.url);
    if (existing) {
      existing.title = title.trim() || existing.title || normalized.host;
      if (cleanFavicon) existing.faviconUrl = cleanFavicon;
      existing.visitedAt = now;
      existing.visitCount += 1;
      this.history = [existing, ...this.history.filter((item) => item.id !== existing.id)];
    } else {
      this.history.unshift({
        id: `hist_${randomUUID().slice(0, 12)}`,
        url: normalized.url,
        title: title.trim() || normalized.host,
        ...(cleanFavicon ? { faviconUrl: cleanFavicon } : {}),
        visitedAt: now,
        visitCount: 1,
      });
      if (this.history.length > MAX_HISTORY_ENTRIES) {
        this.history = this.history.slice(0, MAX_HISTORY_ENTRIES);
      }
    }
    this.saveData();
  }

  updateFavicon(url: string, faviconUrl: string): void {
    const normalized = normalizeHttpOrigin(url);
    const cleanFavicon = sanitizeFaviconUrl(faviconUrl);
    if (!normalized || !cleanFavicon) return;
    let dirty = false;
    const hist = this.history.find((item) => item.url === normalized.url);
    if (hist && hist.faviconUrl !== cleanFavicon) {
      hist.faviconUrl = cleanFavicon;
      dirty = true;
    }
    const bm = this.bookmarks.find((item) => item.url === normalized.url);
    if (bm && bm.faviconUrl !== cleanFavicon) {
      bm.faviconUrl = cleanFavicon;
      dirty = true;
    }
    if (dirty) this.saveData();
  }

  getOmniboxSuggestions(query?: string, limit = 8): BrowserOmniboxSuggestion[] {
    const q = (query ?? '').trim().toLowerCase();
    const capped = Math.max(1, Math.min(20, limit));
    const now = Date.now();
    const byUrl = new Map<string, { item: BrowserOmniboxSuggestion; score: number }>();

    const scoreCandidate = (title: string, url: string, displayUrl: string, visitCount: number, visitedAtMs: number, isBookmark: boolean): number | null => {
      const lowerTitle = title.toLowerCase();
      const lowerDisplay = displayUrl.toLowerCase();
      const lowerUrl = url.toLowerCase();

      let matchScore = 0;
      if (q) {
        if (lowerDisplay.startsWith(q)) matchScore = 120;
        else if (lowerTitle.startsWith(q)) matchScore = 100;
        else if (lowerDisplay.includes(q)) matchScore = 70;
        else if (lowerTitle.includes(q)) matchScore = 60;
        else if (lowerUrl.includes(q)) matchScore = 40;
        else return null;
      }

      const ageHours = Math.max(0, (now - visitedAtMs) / 3_600_000);
      const recencyBonus = visitedAtMs > 0 ? 35 / (1 + ageHours / 24) : 0;
      const freqBonus = Math.min(25, Math.log2(Math.max(1, visitCount) + 1) * 6);
      const bookmarkBonus = isBookmark ? 8 : 0;
      return matchScore + recencyBonus + freqBonus + bookmarkBonus;
    };

    for (const h of this.history) {
      const displayUrl = formatDisplayUrl(h.url);
      const visitedAtMs = Date.parse(h.visitedAt) || 0;
      const score = scoreCandidate(h.title, h.url, displayUrl, h.visitCount, visitedAtMs, false);
      if (score === null) continue;
      byUrl.set(h.url, {
        item: {
          id: h.id,
          url: h.url,
          displayUrl,
          title: h.title || displayUrl,
          ...(h.faviconUrl ? { faviconUrl: h.faviconUrl } : {}),
          source: 'history',
          visitCount: h.visitCount,
          visitedAt: h.visitedAt,
        },
        score,
      });
    }

    for (const bm of this.bookmarks) {
      const displayUrl = formatDisplayUrl(bm.url);
      const existing = byUrl.get(bm.url);
      if (existing) {
        if (!existing.item.faviconUrl && bm.faviconUrl) {
          existing.item.faviconUrl = bm.faviconUrl;
        }
        existing.score += 10;
        continue;
      }
      const createdMs = Date.parse(bm.createdAt) || 0;
      const score = scoreCandidate(bm.title, bm.url, displayUrl, 1, createdMs * 0.5, true);
      if (score === null) continue;
      byUrl.set(bm.url, {
        item: {
          id: bm.id,
          url: bm.url,
          displayUrl,
          title: bm.title || displayUrl,
          ...(bm.faviconUrl ? { faviconUrl: bm.faviconUrl } : {}),
          source: 'bookmark',
        },
        score,
      });
    }

    return [...byUrl.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, capped)
      .map((entry) => entry.item);
  }

  getSessionTabs(): BrowserPersistedTabsState {
    return {
      tabs: this.sessionTabs.tabs.map((t) => ({ ...t })),
      activeIndex: this.sessionTabs.activeIndex,
    };
  }

  saveSessionTabs(state: BrowserPersistedTabsState): void {
    const validTabs = state.tabs
      .filter((t) => Boolean(t && typeof t.url === 'string' && normalizeHttpOrigin(t.url)))
      .slice(0, MAX_PERSISTED_TABS)
      .map((t) => ({
        url: normalizeHttpOrigin(t.url)!.url,
        title: t.title.trim() || formatDisplayUrl(t.url),
        ...(sanitizeFaviconUrl(t.faviconUrl) ? { faviconUrl: sanitizeFaviconUrl(t.faviconUrl) } : {}),
      }));
    const activeIndex =
      validTabs.length > 0 ? Math.max(0, Math.min(validTabs.length - 1, state.activeIndex)) : 0;
    const next: BrowserPersistedTabsState = { tabs: validTabs, activeIndex };
    if (JSON.stringify(next) === JSON.stringify(this.sessionTabs)) return;
    this.sessionTabs = next;
    this.saveData();
  }

  listHistory(query?: string, limit = 100): BrowserHistoryEntry[] {
    const q = (query ?? '').trim().toLowerCase();
    const capped = Math.max(1, Math.min(500, limit));
    const filtered = q
      ? this.history.filter(
          (item) => item.url.toLowerCase().includes(q) || item.title.toLowerCase().includes(q),
        )
      : this.history;
    return filtered.slice(0, capped).map((item) => ({ ...item }));
  }

  clearStoredData(options: BrowserClearDataOptions): void {
    let dirty = false;
    if (options.history) {
      this.history = [];
      dirty = true;
    }
    if (dirty) this.saveData();
  }

  getSettings(): BrowserSettingsState {
    return { ...this.settings };
  }

  updateSettings(patch: Partial<BrowserSettingsState>): BrowserSettingsState {
    this.settings = {
      ...this.settings,
      ...(typeof patch.homeUrl === 'string' ? { homeUrl: patch.homeUrl.trim() } : {}),
      ...(typeof patch.autoPromptSavePassword === 'boolean'
        ? { autoPromptSavePassword: patch.autoPromptSavePassword }
        : {}),
      ...(typeof patch.executorModelProfileId === 'string'
        ? { executorModelProfileId: patch.executorModelProfileId.trim() }
        : {}),
      ...(patch.defaultDevicePreset === 'desktop' ||
      patch.defaultDevicePreset === 'mobile' ||
      patch.defaultDevicePreset === 'tablet'
        ? { defaultDevicePreset: patch.defaultDevicePreset }
        : {}),
      ...(patch.glowPreset === 'aurora' ||
      patch.glowPreset === 'halo' ||
      patch.glowPreset === 'frost' ||
      patch.glowPreset === 'spark'
        ? { glowPreset: patch.glowPreset }
        : {}),
      ...(Array.isArray(patch.pinnedExtensionKeys)
        ? {
            pinnedExtensionKeys: [
              ...new Set(
                patch.pinnedExtensionKeys
                  .filter((k): k is string => typeof k === 'string' && k.trim().length > 0)
                  .map((k) => k.trim())
                  .slice(0, 64),
              ),
            ],
          }
        : {}),
    };
    this.saveData();
    return { ...this.settings };
  }
}

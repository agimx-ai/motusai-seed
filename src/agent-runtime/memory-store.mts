import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type {
  BuiltinAgentMemoryAttachment,
  BuiltinAgentMemoryEntry,
  BuiltinAgentMemoryLayer,
  BuiltinAgentMemoryMode,
  BuiltinAgentMemoryStatus,
  BuiltinAgentMemoryView,
} from '../shared/agent-runtime.js';

export type MemoryCategory = BuiltinAgentMemoryEntry['category'];
export type MemorySource = BuiltinAgentMemoryEntry['source'];
export type MemoryToken = { generation: number };
export type MemoryInput = {
  id?: string;
  expected_revision?: number;
  content: string;
  category?: MemoryCategory;
  locked?: boolean;
};
export type MemoryOperation = {
  token: MemoryToken;
  operation_id: string;
  source: MemorySource;
  signal?: AbortSignal;
};

type MemoryReceipt = { id: string; digest: string; result: Record<string, unknown> };
type MemoryFileState = {
  schema_version: 1;
  revision: number;
  generation: number;
  entries: BuiltinAgentMemoryEntry[];
  receipts: MemoryReceipt[];
};

const MAXIMUM_FILE_BYTES = 4 * 1024 * 1024;
const MAXIMUM_ENTRIES = 1000;
const MAXIMUM_CONTENT_LENGTH = 2000;
const MAX_RECENT_ENTRIES = 30;
const MAXIMUM_ATTACHMENTS_PER_ENTRY = 4;
const MAXIMUM_ATTACHMENT_NAME_LENGTH = 160;
const MAXIMUM_ATTACHMENT_MIME_LENGTH = 80;
const MAXIMUM_ATTACHMENT_THUMBNAIL_CHARS = 96_000;
const MAXIMUM_ATTACHMENT_TEXT_PREVIEW_CHARS = 2000;
const MAXIMUM_ATTACHMENT_PATH_LENGTH = 512;
const CATEGORIES = new Set<string>(['preference', 'fact', 'convention']);
const LAYERS = new Set<string>(['identity', 'principle', 'recent']);
const STATUSES = new Set<string>(['proposed', 'confirmed']);
const DEFAULT_RECENT_TTL_MS = 7 * 86_400_000;
const SAFE_THUMBNAIL_DATA_URL_RE = /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u;
const CONTROL_CHARS_GLOBAL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/gu;

function sanitizeAttachments(raw: unknown): BuiltinAgentMemoryAttachment[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const result: BuiltinAgentMemoryAttachment[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Partial<BuiltinAgentMemoryAttachment>;
    if (typeof rec.name !== 'string') continue;
    const name = rec.name.trim();
    if (!name || name.length > MAXIMUM_ATTACHMENT_NAME_LENGTH || CONTROL_CHARS_RE.test(name)) continue;
    const kind = rec.kind === 'image' ? 'image' : rec.kind === 'file' ? 'file' : null;
    if (!kind) continue;
    const key = `${kind}:${name}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const mimeType =
      typeof rec.mime_type === 'string' &&
      rec.mime_type.trim() &&
      rec.mime_type.trim().length <= MAXIMUM_ATTACHMENT_MIME_LENGTH &&
      !CONTROL_CHARS_RE.test(rec.mime_type)
        ? rec.mime_type.trim()
        : undefined;
    const thumbnail =
      kind === 'image' &&
      typeof rec.thumbnail_data_url === 'string' &&
      rec.thumbnail_data_url.length <= MAXIMUM_ATTACHMENT_THUMBNAIL_CHARS &&
      SAFE_THUMBNAIL_DATA_URL_RE.test(rec.thumbnail_data_url)
        ? rec.thumbnail_data_url
        : undefined;
    const textPreview =
      kind === 'file' && typeof rec.text_preview === 'string' && rec.text_preview.trim()
        ? rec.text_preview
            .replace(CONTROL_CHARS_GLOBAL_RE, '')
            .replace(SECRET_PATTERN, '[已脱敏]')
            .trim()
            .slice(0, MAXIMUM_ATTACHMENT_TEXT_PREVIEW_CHARS)
        : undefined;
    const localPath =
      typeof rec.local_path === 'string' &&
      rec.local_path.trim() &&
      rec.local_path.trim().length <= MAXIMUM_ATTACHMENT_PATH_LENGTH &&
      !CONTROL_CHARS_RE.test(rec.local_path)
        ? rec.local_path.trim()
        : undefined;

    result.push({
      name,
      kind,
      ...(mimeType ? { mime_type: mimeType } : {}),
      ...(thumbnail ? { thumbnail_data_url: thumbnail } : {}),
      ...(textPreview ? { text_preview: textPreview } : {}),
      ...(localPath ? { local_path: localPath } : {}),
    });
    if (result.length >= MAXIMUM_ATTACHMENTS_PER_ENTRY) break;
  }
  return result.length > 0 ? result : undefined;
}

function mergeAttachments(
  existing: readonly BuiltinAgentMemoryAttachment[] | undefined,
  incoming: readonly BuiltinAgentMemoryAttachment[] | undefined,
): BuiltinAgentMemoryAttachment[] | undefined {
  if (!incoming || incoming.length === 0) return existing && existing.length > 0 ? [...existing] : undefined;
  if (!existing || existing.length === 0) return [...incoming].slice(0, MAXIMUM_ATTACHMENTS_PER_ENTRY);
  // Prefer incoming attachments first (latest turn), keeping prior distinct items up to cap
  return sanitizeAttachments([...incoming, ...existing]);
}

function inferLayerFromCategory(category: MemoryCategory): BuiltinAgentMemoryLayer {
  return category === 'fact' ? 'identity' : 'principle';
}

function normalizeOrganizationId(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128 || CONTROL_CHARS_RE.test(trimmed)) return null;
  return trimmed;
}

function matchesOrganizationScope(
  entry: BuiltinAgentMemoryEntry,
  organizationId: string | null | undefined,
): boolean {
  if (organizationId === undefined) return true;
  const entryOrg = normalizeOrganizationId(entry.organization_id) ?? null;
  const layer =
    entry.layer && LAYERS.has(entry.layer) ? entry.layer : inferLayerFromCategory(entry.category);
  // Short-term episodic (`recent`) memories are strictly bound to their organization (or personal mode `null`)
  // so legacy unscoped or cross-org episodes never bleed into another enterprise organization.
  if (layer === 'recent') {
    return entryOrg === (organizationId ?? null);
  }
  if (entryOrg === null) return true;
  return organizationId !== null && entryOrg === organizationId;
}

function normalizeEntry(entry: BuiltinAgentMemoryEntry): BuiltinAgentMemoryEntry {
  const layer: BuiltinAgentMemoryLayer =
    entry.layer && LAYERS.has(entry.layer) ? entry.layer : inferLayerFromCategory(entry.category);
  const status: BuiltinAgentMemoryStatus =
    entry.status && STATUSES.has(entry.status) ? entry.status : 'confirmed';
  const organizationId = normalizeOrganizationId(entry.organization_id);
  const attachments = sanitizeAttachments(entry.attachments);
  return {
    id: entry.id,
    revision: entry.revision,
    content: entry.content,
    category: entry.category,
    layer,
    status,
    ...(organizationId !== undefined ? { organization_id: organizationId } : {}),
    ...(entry.expires_at !== undefined ? { expires_at: entry.expires_at } : {}),
    ...(attachments ? { attachments } : {}),
    locked: entry.locked,
    created_at: entry.created_at,
    updated_at: entry.updated_at,
    source: entry.source,
  };
}

function isExpiredRecent(entry: BuiltinAgentMemoryEntry, nowMs: number): boolean {
  if ((entry.layer ?? inferLayerFromCategory(entry.category)) !== 'recent') return false;
  if (!entry.expires_at) return false;
  const exp = Date.parse(entry.expires_at);
  return Number.isFinite(exp) && exp <= nowMs;
}
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const SECRET_PATTERN =
  /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk|ghp|github_pat|xox[baprs])[-_][a-z0-9_-]{16,}|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+|(?:password|api[_ -]?key|access[_ -]?token|密码|验证码|密钥)\s*(?:[:：=]|\bis\b|是|为)\s*\S+/iu;

const emptyState = (): MemoryFileState => ({
  schema_version: 1,
  revision: 0,
  generation: 0,
  entries: [],
  receipts: [],
});

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const normalized = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, ' ').trim();
const isNonNegativeInt = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;
const isIsoDate = (value: unknown): value is string =>
  typeof value === 'string' && ISO_DATE_PATTERN.test(value) && Number.isFinite(Date.parse(value));

function validateContent(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > MAXIMUM_CONTENT_LENGTH ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)
  ) {
    throw new Error('Memory content must contain 1–2000 characters of plain text.');
  }
  if (SECRET_PATTERN.test(value)) {
    throw new Error('Secrets and credentials cannot be stored in global memory.');
  }
  return value.trim();
}

function validateSource(value: unknown): value is MemorySource {
  if (!value || typeof value !== 'object') return false;
  const source = value as MemorySource;
  return (
    ['conversation', 'management', 'observer'].includes(source.kind) &&
    (source.session_id === undefined || (typeof source.session_id === 'string' && source.session_id.length <= 128)) &&
    (source.run_id === undefined || (typeof source.run_id === 'string' && source.run_id.length <= 128)) &&
    (source.pattern_key === undefined || (typeof source.pattern_key === 'string' && source.pattern_key.length <= 160))
  );
}

function validateState(value: unknown): MemoryFileState {
  const state = value as MemoryFileState;
  if (
    !state ||
    state.schema_version !== 1 ||
    !isNonNegativeInt(state.revision) ||
    !isNonNegativeInt(state.generation) ||
    !Array.isArray(state.entries) ||
    state.entries.length > MAXIMUM_ENTRIES ||
    !Array.isArray(state.receipts) ||
    state.receipts.length > 256
  ) {
    throw new Error('Invalid global memory state.');
  }
  const ids = new Set<string>();
  for (const entry of state.entries) {
    if (
      !UUID_PATTERN.test(entry.id) ||
      ids.has(entry.id) ||
      !isNonNegativeInt(entry.revision) ||
      entry.revision < 1 ||
      !CATEGORIES.has(entry.category) ||
      (entry.layer !== undefined && !LAYERS.has(entry.layer)) ||
      (entry.status !== undefined && !STATUSES.has(entry.status)) ||
      (entry.organization_id !== undefined &&
        entry.organization_id !== null &&
        (typeof entry.organization_id !== 'string' ||
          entry.organization_id.length > 128 ||
          CONTROL_CHARS_RE.test(entry.organization_id))) ||
      (entry.expires_at !== undefined && entry.expires_at !== null && !isIsoDate(entry.expires_at)) ||
      typeof entry.locked !== 'boolean' ||
      !isIsoDate(entry.created_at) ||
      !isIsoDate(entry.updated_at) ||
      !validateSource(entry.source)
    ) {
      throw new Error('Invalid global memory entry.');
    }
    validateContent(entry.content);
    ids.add(entry.id);
  }
  for (const receipt of state.receipts) {
    if (
      !/^[a-f0-9]{64}$/.test(receipt.id) ||
      !/^[a-f0-9]{64}$/.test(receipt.digest) ||
      !receipt.result ||
      typeof receipt.result !== 'object' ||
      Array.isArray(receipt.result)
    ) {
      throw new Error('Invalid global memory receipt.');
    }
  }
  const nowMs = Date.now();
  return {
    ...state,
    entries: state.entries
      .map((entry) => normalizeEntry(entry))
      .filter((entry) => !isExpiredRecent(entry, nowMs)),
  };
}

export class BuiltinMemoryStore {
  private state: MemoryFileState = emptyState();
  private mode: BuiltinAgentMemoryMode = 'manual';
  private queue: Promise<unknown> = Promise.resolve();
  private unavailable = false;

  constructor(private readonly filePath: string) {}

  async initialize(initialMode: BuiltinAgentMemoryMode = 'manual'): Promise<void> {
    this.mode = initialMode;
    this.unavailable = false;
    await mkdir(dirname(this.filePath), { recursive: true });
    try {
      if ((await stat(this.filePath)).size > MAXIMUM_FILE_BYTES) {
        throw new Error('Global memory exceeds its storage limit.');
      }
      const raw = await readFile(this.filePath, 'utf8');
      this.state = validateState(JSON.parse(raw));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.state = emptyState();
      } else {
        this.unavailable = true;
      }
    }
    if (!this.unavailable) {
      const directory = dirname(this.filePath);
      const prefix = `${basename(this.filePath)}.`;
      const files = await readdir(directory).catch(() => [] as string[]);
      await Promise.all(
        files
          .filter(
            (name) =>
              name.startsWith(prefix) &&
              name.endsWith('.tmp') &&
              UUID_PATTERN.test(name.slice(prefix.length, -4)),
          )
          .map((name) => rm(join(directory, name), { force: true }).catch(() => undefined)),
      );
    }
  }

  setMode(mode: BuiltinAgentMemoryMode) {
    this.mode = mode;
  }

  getMode(): BuiltinAgentMemoryMode {
    return this.mode;
  }

  status() {
    return {
      available: !this.unavailable,
      revision: this.state.revision,
      generation: this.state.generation,
      count: this.state.entries.length,
    };
  }

  token(): MemoryToken {
    this.assertAvailable();
    return { generation: this.state.generation };
  }

  async flush(): Promise<void> {
    await this.queue;
  }

  view(organizationId?: string | null): BuiltinAgentMemoryView {
    const nowMs = Date.now();
    return {
      mode: this.mode,
      revision: this.state.revision,
      entries: structuredClone(
        this.state.entries
          .map((entry) => normalizeEntry(entry))
          .filter((entry) => !isExpiredRecent(entry, nowMs) && matchesOrganizationScope(entry, organizationId)),
      ),
    };
  }

  list(organizationId?: string | null): BuiltinAgentMemoryEntry[] {
    this.assertAvailable();
    const nowMs = Date.now();
    return structuredClone(
      this.state.entries
        .map((entry) => normalizeEntry(entry))
        .filter((entry) => !isExpiredRecent(entry, nowMs) && matchesOrganizationScope(entry, organizationId)),
    );
  }

  get(id: string, organizationId?: string | null): BuiltinAgentMemoryEntry | undefined {
    this.assertAvailable();
    const entry = this.state.entries.find((item) => item.id === id);
    if (!entry) return undefined;
    const normalizedEntry = normalizeEntry(entry);
    if (isExpiredRecent(normalizedEntry, Date.now())) return undefined;
    if (!matchesOrganizationScope(normalizedEntry, organizationId)) return undefined;
    return structuredClone(normalizedEntry);
  }

  private liveConfirmedEntries(
    nowMs = Date.now(),
    organizationId?: string | null,
  ): BuiltinAgentMemoryEntry[] {
    return this.state.entries
      .map((entry) => normalizeEntry(entry))
      .filter(
        (entry) =>
          entry.status !== 'proposed' &&
          !isExpiredRecent(entry, nowMs) &&
          matchesOrganizationScope(entry, organizationId),
      );
  }

  formatForSystemPrompt(organizationId?: string | null): string {
    if (this.unavailable || this.mode === 'off' || !this.state.entries.length) return '';
    const active = this.liveConfirmedEntries(Date.now(), organizationId);
    if (!active.length) return '';
    const lines = active.map((entry) => `- [${entry.layer}/${entry.category}] ${entry.content}`);
    return `\n\n## Shared Memory\n${lines.join('\n')}`;
  }

  search(query = '', limit = 20, offset = 0, organizationId?: string | null) {
    this.assertAvailable();
    if (
      typeof query !== 'string' ||
      query.length > 200 ||
      !isNonNegativeInt(limit) ||
      limit < 1 ||
      limit > 100 ||
      !isNonNegativeInt(offset)
    ) {
      throw new Error('Invalid memory search bounds.');
    }
    const needle = normalized(query);
    const words = [
      ...new Set([
        needle,
        ...Array.from(new Intl.Segmenter(undefined, { granularity: 'word' }).segment(needle))
          .filter((part) => part.isWordLike)
          .map((part) => part.segment),
      ]),
    ]
      .filter(Boolean)
      .slice(0, 24);
    const scored = this.liveConfirmedEntries(Date.now(), organizationId)
      .map((entry) => {
        const text = normalized(entry.content);
        return {
          entry,
          score: words.reduce((score, word, index) => score + (text.includes(word) ? (index === 0 ? 8 : 1) : 0), 0),
        };
      })
      .filter((item) => !words.length || item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          b.entry.updated_at.localeCompare(a.entry.updated_at) ||
          a.entry.id.localeCompare(b.entry.id),
      );
    return {
      entries: structuredClone(scored.slice(offset, offset + limit).map((item) => item.entry)),
      total: scored.length,
      revision: this.state.revision,
      next_offset: offset + limit < scored.length ? offset + limit : null,
    };
  }

  recall(query: string, maximumCharacters = 4000, organizationId?: string | null) {
    this.assertAvailable();
    const active = this.liveConfirmedEntries(Date.now(), organizationId);
    // Bucket 1: durable identity, locked rules, and core principles/preferences
    const core = active
      .filter(
        (entry) =>
          entry.layer !== 'recent' &&
          (entry.locked || entry.layer === 'identity' || entry.layer === 'principle' || entry.category === 'preference'),
      )
      .sort(
        (a, b) =>
          Number(b.locked) - Number(a.locked) ||
          Number(b.layer === 'identity') - Number(a.layer === 'identity') ||
          b.updated_at.localeCompare(a.updated_at),
      )
      .slice(0, 6);
    // Bucket 2: underwater short-term working memory (`recent`), always injected so
    // anaphoric follow-ups ("把刚才那个发给老张") work even with zero keyword overlap
    const recent = active
      .filter((entry) => entry.layer === 'recent')
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
      .slice(0, 4);
    // Bucket 3: query-relevant matches across remaining active memories
    const relevant = query.trim() ? this.search(query.slice(0, 200), 10, 0, organizationId).entries : [];

    const selected: BuiltinAgentMemoryEntry[] = [];
    const seen = new Set<string>();
    let length = 0;

    const pushWithinBudget = (entries: readonly BuiltinAgentMemoryEntry[], cap: number) => {
      for (const entry of entries) {
        if (seen.has(entry.id)) continue;
        const size = JSON.stringify(entry.content).length + 120;
        if (length + size > cap) continue;
        seen.add(entry.id);
        selected.push(entry);
        length += size;
      }
    };

    // Reserve dedicated room so long identity/principle entries never starve recent context
    const coreCap = recent.length > 0 ? Math.max(800, Math.floor(maximumCharacters * 0.55)) : maximumCharacters;
    pushWithinBudget(core, coreCap);
    pushWithinBudget(recent, maximumCharacters);
    pushWithinBudget(relevant, maximumCharacters);
    return { revision: this.state.revision, entries: structuredClone(selected) };
  }

  private assertAvailable() {
    if (this.unavailable) {
      throw new Error('Global memory is unavailable. Repair its saved state before writing; it has not been reset.');
    }
  }

  private assertCurrent(operation: MemoryOperation) {
    this.assertAvailable();
    operation.signal?.throwIfAborted();
    if (operation.token.generation !== this.state.generation) {
      throw new Error(
        'Global memory was deleted or cleared after this request began. Only a fresh explicit user request may save memory again.',
      );
    }
  }

  private receipt(method: string, input: unknown, operation: MemoryOperation) {
    if (!operation.operation_id || operation.operation_id.length > 500 || !validateSource(operation.source)) {
      throw new Error('Invalid memory operation context.');
    }
    const id = sha256(`${method}\0${operation.operation_id}`);
    const digest = sha256(JSON.stringify(input));
    const previous = this.state.receipts.find((item) => item.id === id);
    if (previous && previous.digest !== digest) {
      throw new Error('A memory operation cannot be reused with different arguments.');
    }
    return { id, digest, previous: previous?.result };
  }

  private async commitState(
    nextBase: MemoryFileState,
    receipt?: { id: string; digest: string; result: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<void> {
    const next: MemoryFileState = {
      ...nextBase,
      revision: nextBase.revision + 1,
      receipts: receipt
        ? [...nextBase.receipts, { id: receipt.id, digest: receipt.digest, result: receipt.result }].slice(-256)
        : nextBase.receipts,
    };
    const body = JSON.stringify(next);
    if (Buffer.byteLength(body) > MAXIMUM_FILE_BYTES) {
      throw new Error('Global memory exceeds its storage limit.');
    }
    await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
    const tempPath = `${this.filePath}.${randomUUID()}.tmp`;
    try {
      const handle = await open(tempPath, 'wx', 0o600);
      try {
        await handle.writeFile(body, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      signal?.throwIfAborted();
      await rename(tempPath, this.filePath);
      this.state = next;
    } finally {
      await rm(tempPath, { force: true }).catch(() => undefined);
    }
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  async save(input: MemoryInput, operation: MemoryOperation): Promise<{ id: string; revision: number }> {
    return await this.enqueue(async () => {
      this.assertCurrent(operation);
      const content = validateContent(input.content);
      if (input.expected_revision !== undefined && !input.id) {
        throw new Error('An entry ID is required when supplying a memory revision.');
      }
      if (input.category !== undefined && !CATEGORIES.has(input.category)) {
        throw new Error('Invalid memory category.');
      }
      if (input.locked !== undefined && typeof input.locked !== 'boolean') {
        throw new Error('Invalid memory lock.');
      }
      const receipt = this.receipt('save', input, operation);
      if (receipt.previous) return receipt.previous as { id: string; revision: number };
      const previous = input.id ? this.state.entries.find((entry) => entry.id === input.id) : undefined;
      if (input.id && (!previous || input.expected_revision !== previous.revision)) {
        throw new Error('Memory changed or was deleted. Read it again before editing.');
      }
      const duplicate =
        !input.id && this.state.entries.find((entry) => normalized(entry.content) === normalized(content));
      const now = new Date().toISOString();
      const entry: BuiltinAgentMemoryEntry = duplicate || {
        id: previous?.id || randomUUID(),
        revision: (previous?.revision || 0) + 1,
        content,
        category: input.category || previous?.category || 'fact',
        locked: input.locked ?? previous?.locked ?? false,
        created_at: previous?.created_at || now,
        updated_at: now,
        source: structuredClone(operation.source),
      };
      const entries = duplicate
        ? this.state.entries
        : [...this.state.entries.filter((item) => item.id !== entry.id), entry];
      if (entries.length > MAXIMUM_ENTRIES) {
        throw new Error('Global memory is full. Remove obsolete entries before saving more.');
      }
      const result = { id: entry.id, revision: entry.revision };
      await this.commitState(
        { ...this.state, entries },
        { id: receipt.id, digest: receipt.digest, result },
        operation.signal,
      );
      return result;
    });
  }

  async removeEntry(
    input: { id: string; expected_revision: number },
    operation: MemoryOperation,
  ): Promise<{ removed: boolean }> {
    return await this.enqueue(async () => {
      this.assertAvailable();
      operation.signal?.throwIfAborted();
      const receipt = this.receipt('delete', input, operation);
      if (receipt.previous) return receipt.previous as { removed: boolean };
      const entry = this.state.entries.find((item) => item.id === input.id);
      if (!entry || entry.revision !== input.expected_revision) {
        throw new Error('Memory changed or was deleted. Read it again before deleting.');
      }
      const nextBase: MemoryFileState = {
        ...this.state,
        generation: this.state.generation + 1,
        entries: this.state.entries.filter((item) => item.id !== input.id),
        receipts: this.state.receipts.filter((item) => item.result.id !== input.id),
      };
      const result = { removed: true };
      await this.commitState(nextBase, { id: receipt.id, digest: receipt.digest, result }, operation.signal);
      return result;
    });
  }

  async add(input: {
    content: string;
    category?: BuiltinAgentMemoryEntry['category'];
    source: BuiltinAgentMemoryEntry['source'];
  }): Promise<BuiltinAgentMemoryEntry> {
    const content = validateContent(input.content);
    return await this.enqueue(async () => {
      this.assertAvailable();
      const now = new Date().toISOString();
      const entry: BuiltinAgentMemoryEntry = {
        id: randomUUID(),
        revision: 1,
        content,
        category: input.category ?? 'preference',
        locked: false,
        created_at: now,
        updated_at: now,
        source: input.source,
      };
      if (this.state.entries.length + 1 > MAXIMUM_ENTRIES) {
        throw new Error('Global memory is full. Remove obsolete entries before saving more.');
      }
      await this.commitState({
        ...this.state,
        entries: [...this.state.entries, entry],
      });
      return structuredClone(entry);
    });
  }

  async upsertEntry(input: {
    id?: string;
    expected_revision?: number;
    content: string;
    category?: BuiltinAgentMemoryEntry['category'];
    layer?: BuiltinAgentMemoryLayer;
    status?: BuiltinAgentMemoryStatus;
    organization_id?: string | null;
    view_organization_id?: string | null;
    locked?: boolean;
    expires_at?: string | null;
    attachments?: BuiltinAgentMemoryAttachment[];
    source?: BuiltinAgentMemoryEntry['source'];
  }): Promise<BuiltinAgentMemoryView> {
    const content = validateContent(input.content);
    const category = input.category && CATEGORIES.has(input.category) ? input.category : 'preference';
    const layer: BuiltinAgentMemoryLayer =
      input.layer && LAYERS.has(input.layer) ? input.layer : inferLayerFromCategory(category);
    const source: BuiltinAgentMemoryEntry['source'] = input.source ?? { kind: 'management' };
    const status: BuiltinAgentMemoryStatus =
      input.status && STATUSES.has(input.status)
        ? input.status
        : source.kind === 'observer' && layer === 'principle'
          ? 'proposed'
          : 'confirmed';
    const explicitOrgId = normalizeOrganizationId(input.organization_id);
    const viewOrgId =
      input.view_organization_id !== undefined
        ? normalizeOrganizationId(input.view_organization_id)
        : explicitOrgId;
    const attachments = sanitizeAttachments(input.attachments);

    return await this.enqueue(async () => {
      this.assertAvailable();
      const now = new Date();
      const nowIso = now.toISOString();
      const nowMs = now.getTime();
      const liveEntries = this.state.entries
        .map((entry) => normalizeEntry(entry))
        .filter((entry) => !isExpiredRecent(entry, nowMs));

      if (input.id) {
        if (input.expected_revision !== undefined && this.state.revision !== input.expected_revision) {
          throw Object.assign(new Error('Shared memory revision conflict.'), {
            code: 'memory_revision_conflict',
          });
        }
        const existing = liveEntries.find((entry) => entry.id === input.id);
        if (!existing) {
          throw Object.assign(new Error('Shared memory entry not found.'), {
            code: 'memory_not_found',
          });
        }
        const nextOrgId =
          explicitOrgId !== undefined ? explicitOrgId : (existing.organization_id ?? null);
        const conflict = liveEntries.find(
          (entry) =>
            entry.id !== existing.id &&
            (entry.organization_id ?? null) === nextOrgId &&
            normalized(entry.content) === normalized(content),
        );
        if (conflict) {
          throw new Error('An identical memory entry already exists.');
        }
        const nextCategory =
          input.category && CATEGORIES.has(input.category) ? input.category : existing.category;
        const nextLayer: BuiltinAgentMemoryLayer =
          input.layer && LAYERS.has(input.layer) ? input.layer : (existing.layer ?? inferLayerFromCategory(nextCategory));
        const nextStatus: BuiltinAgentMemoryStatus =
          input.status && STATUSES.has(input.status) ? input.status : (existing.status ?? 'confirmed');
        const nextExpiresAt =
          input.expires_at !== undefined
            ? input.expires_at
            : nextLayer === 'recent'
              ? existing.expires_at ?? new Date(nowMs + DEFAULT_RECENT_TTL_MS).toISOString()
              : null;
        const nextAttachments =
          input.attachments !== undefined ? attachments : existing.attachments;
        const metadataOnlyBackfill =
          content === existing.content &&
          input.attachments !== undefined &&
          input.category === undefined &&
          input.layer === undefined &&
          input.status === undefined &&
          input.locked === undefined &&
          input.expires_at === undefined;
        const updated: BuiltinAgentMemoryEntry = {
          ...existing,
          content,
          category: nextCategory,
          layer: nextLayer,
          status: nextStatus,
          ...(nextOrgId !== null ? { organization_id: nextOrgId } : { organization_id: null }),
          locked: input.locked ?? existing.locked,
          expires_at: nextExpiresAt,
          ...(nextAttachments ? { attachments: nextAttachments } : {}),
          revision: existing.revision + 1,
          updated_at: metadataOnlyBackfill ? existing.updated_at : nowIso,
        };
        await this.commitState({
          ...this.state,
          generation: this.state.generation + 1,
          entries: liveEntries.map((entry) => (entry.id === existing.id ? updated : entry)),
        });
        return this.view(viewOrgId);
      }

      const targetOrgId = explicitOrgId ?? null;
      const expiresAt =
        input.expires_at !== undefined
          ? input.expires_at
          : layer === 'recent'
            ? new Date(nowMs + DEFAULT_RECENT_TTL_MS).toISOString()
            : null;

      // For `recent` episodic digests with a stable pattern_key (e.g. `personal.episode:<sessionId>`),
      // update the existing entry in place within the same org scope so follow-ups refresh instead of duplicating.
      const existingByPattern =
        layer === 'recent' && source.pattern_key
          ? liveEntries.find(
              (entry) =>
                entry.layer === 'recent' &&
                (entry.organization_id ?? null) === targetOrgId &&
                entry.source?.pattern_key === source.pattern_key,
            )
          : undefined;
      if (existingByPattern) {
        const mergedAttachments = mergeAttachments(existingByPattern.attachments, attachments);
        const updatedEntry: BuiltinAgentMemoryEntry = {
          ...existingByPattern,
          content,
          category,
          layer: 'recent',
          status,
          ...(targetOrgId !== null ? { organization_id: targetOrgId } : { organization_id: null }),
          expires_at: expiresAt,
          ...(mergedAttachments ? { attachments: mergedAttachments } : {}),
          revision: existingByPattern.revision + 1,
          updated_at: nowIso,
          source,
        };
        const updatedList = liveEntries.map((item) => (item.id === existingByPattern.id ? updatedEntry : item));
        await this.commitState({
          ...this.state,
          entries: updatedList,
        });
        return this.view(viewOrgId);
      }

      const duplicate = liveEntries.find(
        (entry) =>
          (entry.organization_id ?? null) === targetOrgId &&
          (normalized(entry.content) === normalized(content) ||
            (source.pattern_key && entry.source?.pattern_key === source.pattern_key)),
      );
      if (duplicate) return this.view(viewOrgId);

      const entry: BuiltinAgentMemoryEntry = {
        id: randomUUID(),
        revision: 1,
        content,
        category,
        layer,
        status,
        ...(targetOrgId !== null ? { organization_id: targetOrgId } : { organization_id: null }),
        expires_at: expiresAt,
        ...(attachments ? { attachments } : {}),
        locked: Boolean(input.locked),
        created_at: nowIso,
        updated_at: nowIso,
        source,
      };
      let nextEntries = [...liveEntries, entry];
      if (layer === 'recent') {
        const scopedRecentEntries = nextEntries
          .filter((item) => item.layer === 'recent' && (item.organization_id ?? null) === targetOrgId)
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
        if (scopedRecentEntries.length > MAX_RECENT_ENTRIES) {
          const dropIds = new Set(scopedRecentEntries.slice(MAX_RECENT_ENTRIES).map((item) => item.id));
          nextEntries = nextEntries.filter((item) => !dropIds.has(item.id));
        }
      }
      if (nextEntries.length > MAXIMUM_ENTRIES) {
        throw new Error('Global memory is full. Remove obsolete entries before saving more.');
      }
      await this.commitState({
        ...this.state,
        entries: nextEntries,
      });
      return this.view(viewOrgId);
    });
  }

  async confirm(
    id: string,
    expectedRevision: number,
    organizationId?: string | null,
  ): Promise<BuiltinAgentMemoryView> {
    return await this.enqueue(async () => {
      this.assertAvailable();
      if (this.state.revision !== expectedRevision) {
        throw Object.assign(new Error('Shared memory revision conflict.'), { code: 'memory_revision_conflict' });
      }
      const nowIso = new Date().toISOString();
      let found = false;
      const next = this.state.entries.map((entry) => {
        if (entry.id !== id) return entry;
        found = true;
        const norm = normalizeEntry(entry);
        return {
          ...norm,
          status: 'confirmed' as const,
          revision: norm.revision + 1,
          updated_at: nowIso,
        };
      });
      if (!found) {
        throw Object.assign(new Error('Shared memory entry not found.'), { code: 'memory_not_found' });
      }
      await this.commitState({
        ...this.state,
        generation: this.state.generation + 1,
        entries: next,
      });
      return this.view(organizationId);
    });
  }

  async reject(
    id: string,
    expectedRevision: number,
    organizationId?: string | null,
  ): Promise<BuiltinAgentMemoryView> {
    return await this.remove(id, expectedRevision, organizationId);
  }

  async remove(
    id: string,
    expectedRevision: number,
    organizationId?: string | null,
  ): Promise<BuiltinAgentMemoryView> {
    return await this.enqueue(async () => {
      this.assertAvailable();
      if (this.state.revision !== expectedRevision) {
        throw Object.assign(new Error('Shared memory revision conflict.'), { code: 'memory_revision_conflict' });
      }
      const next = this.state.entries.filter((entry) => entry.id !== id);
      if (next.length === this.state.entries.length) {
        throw Object.assign(new Error('Shared memory entry not found.'), { code: 'memory_not_found' });
      }
      await this.commitState({
        ...this.state,
        generation: this.state.generation + 1,
        entries: next,
        receipts: this.state.receipts.filter((item) => item.result.id !== id),
      });
      return this.view(organizationId);
    });
  }

  async clear(
    expectedRevision: number,
    organizationId?: string | null,
  ): Promise<BuiltinAgentMemoryView> {
    return await this.enqueue(async () => {
      this.assertAvailable();
      if (this.state.revision !== expectedRevision) {
        throw Object.assign(new Error('Shared memory revision conflict.'), { code: 'memory_revision_conflict' });
      }
      const retained =
        organizationId === undefined
          ? []
          : this.state.entries.filter((entry) => !matchesOrganizationScope(normalizeEntry(entry), organizationId));
      const retainedIds = new Set(retained.map((entry) => entry.id));
      await this.commitState({
        ...this.state,
        generation: this.state.generation + 1,
        entries: retained,
        receipts:
          organizationId === undefined
            ? []
            : this.state.receipts.filter(
                (item) => typeof item.result.id === 'string' && retainedIds.has(item.result.id),
              ),
      });
      return this.view(organizationId);
    });
  }
}

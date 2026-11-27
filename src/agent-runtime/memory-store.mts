import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { BuiltinAgentMemoryEntry, BuiltinAgentMemoryMode, BuiltinAgentMemoryView } from '../shared/agent-runtime.js';

type MemoryFileState = {
  schema_version: 1;
  revision: number;
  generation: number;
  entries: BuiltinAgentMemoryEntry[];
  receipts: Array<{ id: string; digest: string; result: Record<string, unknown> }>;
};

const emptyState = (): MemoryFileState => ({
  schema_version: 1,
  revision: 0,
  generation: 0,
  entries: [],
  receipts: [],
});

const SECRET_PATTERN =
  /-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk|ghp|github_pat|xox[baprs])[-_][a-z0-9_-]{16,}|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+|(?:password|api[_ -]?key|access[_ -]?token|密码|验证码|密钥)\s*(?:[:：=]|\bis\b|是|为)\s*\S+/iu;

export class BuiltinMemoryStore {
  private state: MemoryFileState = emptyState();
  private mode: BuiltinAgentMemoryMode = 'manual';
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  async initialize(initialMode: BuiltinAgentMemoryMode = 'manual'): Promise<void> {
    this.mode = initialMode;
    await mkdir(dirname(this.filePath), { recursive: true });
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<MemoryFileState>;
      if (parsed && parsed.schema_version === 1 && Array.isArray(parsed.entries)) {
        this.state = {
          schema_version: 1,
          revision: Number.isSafeInteger(parsed.revision) ? Number(parsed.revision) : 0,
          generation: Number.isSafeInteger(parsed.generation) ? Number(parsed.generation) : 0,
          entries: parsed.entries,
          receipts: Array.isArray(parsed.receipts) ? parsed.receipts : [],
        };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      this.state = emptyState();
    }
  }

  setMode(mode: BuiltinAgentMemoryMode) {
    this.mode = mode;
  }

  getMode(): BuiltinAgentMemoryMode {
    return this.mode;
  }

  view(): BuiltinAgentMemoryView {
    return {
      mode: this.mode,
      revision: this.state.revision,
      entries: structuredClone(this.state.entries),
    };
  }

  formatForSystemPrompt(): string {
    if (this.mode === 'off' || !this.state.entries.length) return '';
    const lines = this.state.entries.map((entry) => `- [${entry.category}] ${entry.content}`);
    return `\n\n## Shared Memory\n${lines.join('\n')}`;
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tempPath = `${this.filePath}.${randomUUID()}.tmp`;
    await writeFile(tempPath, `${JSON.stringify(this.state, null, 2)}\n`, 'utf8');
    await rename(tempPath, this.filePath);
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async add(input: {
    content: string;
    category?: BuiltinAgentMemoryEntry['category'];
    source: BuiltinAgentMemoryEntry['source'];
  }): Promise<BuiltinAgentMemoryEntry> {
    const content = input.content.trim();
    if (!content || content.length > 2000) throw new Error('Memory content must be 1-2000 characters.');
    if (SECRET_PATTERN.test(content)) throw new Error('Secrets and credentials cannot be stored in shared memory.');
    return await this.enqueue(async () => {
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
      this.state.entries.push(entry);
      this.state.revision += 1;
      await this.persist();
      return structuredClone(entry);
    });
  }

  async remove(id: string, expectedRevision: number): Promise<BuiltinAgentMemoryView> {
    return await this.enqueue(async () => {
      if (this.state.revision !== expectedRevision) {
        throw Object.assign(new Error('Shared memory revision conflict.'), { code: 'memory_revision_conflict' });
      }
      const next = this.state.entries.filter((entry) => entry.id !== id);
      if (next.length === this.state.entries.length) {
        throw Object.assign(new Error('Shared memory entry not found.'), { code: 'memory_not_found' });
      }
      this.state.entries = next;
      this.state.revision += 1;
      await this.persist();
      return this.view();
    });
  }

  async clear(expectedRevision: number): Promise<BuiltinAgentMemoryView> {
    return await this.enqueue(async () => {
      if (this.state.revision !== expectedRevision) {
        throw Object.assign(new Error('Shared memory revision conflict.'), { code: 'memory_revision_conflict' });
      }
      this.state.entries = [];
      this.state.revision += 1;
      this.state.generation += 1;
      await this.persist();
      return this.view();
    });
  }
}

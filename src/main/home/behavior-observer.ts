import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { BuiltinAgentMemoryEntry } from '../../shared/agent-runtime';

export type BehaviorEventKind =
  | 'signal.dismissed'
  | 'signal.resolved'
  | 'signal.action'
  | 'workbench.opened'
  | 'home.chat_prompt';

/**
 * Computes a stable category-level pattern key for home signal feedback so repeated user actions
 * across different instances of the same signal family (e.g. multiple low-priority reminders from
 * the same plugin/task/source) consolidate properly instead of fragmenting by per-item UUID.
 */
export function buildStableSignalPatternKey(
  kind: 'signal.dismissed' | 'signal.resolved' | 'signal.action',
  input: {
    signal_id: string;
    source_kind: string;
    provider_plugin_id?: string;
    signal_key?: string;
    task_id?: string;
    workbench_id?: string;
  },
): string {
  const clean = (value?: string) => (value ?? '').trim().slice(0, 48);
  if (input.source_kind === 'provider') {
    const provider = clean(input.provider_plugin_id) || 'plugin';
    const key = clean(input.signal_key) || clean(input.signal_id);
    return `${kind}:provider:${provider}:${key}`;
  }
  if (input.source_kind === 'automation') {
    const taskId = clean(input.task_id) || clean(input.signal_key).replace(/^automation:/, '') || clean(input.signal_id);
    return `${kind}:automation:${taskId}`;
  }
  if (input.source_kind === 'meeting') {
    return `${kind}:meeting:action_item`;
  }
  if (input.source_kind === 'workmate') {
    const scope = clean(input.workbench_id) || clean(input.signal_key) || 'receipt';
    return `${kind}:workmate:${scope}`;
  }
  return `${kind}:local:${clean(input.signal_key) || clean(input.signal_id)}`;
}

export type BehaviorEventRecord = {
  id: string;
  kind: BehaviorEventKind;
  pattern_key: string;
  label: string;
  metadata?: Record<string, string | number | boolean>;
  created_at: string;
};

export type ProposedPrincipleCandidate = {
  pattern_key: string;
  content: string;
  category: 'preference';
  layer: 'principle';
  status: 'proposed';
  occurrences: number;
};

const MAX_EVENTS = 500;
const RETENTION_DAYS = 14;
const CONSOLIDATION_WINDOW_DAYS = 7;
const MIN_PATTERN_OCCURRENCES = 3;
const DEFAULT_SUPPRESS_DAYS = 30;

const SENSITIVE_KEY_PATTERN = /(token|secret|password|credential|api[_-]?key|cookie|auth)/i;

function sanitizeMetadata(
  raw: Record<string, unknown> | undefined,
): Record<string, string | number | boolean> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= 12) break;
    if (SENSITIVE_KEY_PATTERN.test(key)) continue;
    if (typeof value === 'string') {
      out[key] = value.slice(0, 120);
      count += 1;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
      count += 1;
    } else if (typeof value === 'boolean') {
      out[key] = value;
      count += 1;
    }
  }
  return count > 0 ? out : undefined;
}

function buildPatternSentence(kind: BehaviorEventKind, label: string, occurrences: number): string {
  const cleanLabel = label.trim().slice(0, 80);
  switch (kind) {
    case 'signal.dismissed':
      return `近期已连续 ${occurrences} 次忽略「${cleanLabel}」类提醒，建议后续降低其优先级或折叠展示。`;
    case 'signal.resolved':
      return `近期已连续 ${occurrences} 次快速处理完成「${cleanLabel}」类事项，可保持优先提醒。`;
    case 'workbench.opened':
      return `近 7 天已打开「${cleanLabel}」工作台 ${occurrences} 次，建议在今日首页置顶关联信号。`;
    default:
      return `近期重复出现 ${occurrences} 次操作习惯：「${cleanLabel}」。`;
  }
}

/**
 * Pure 0-token consolidation of local user behavior events into `proposed` principle candidates.
 * Never auto-confirms entries — candidates must be confirmed by the user in MemoryDrawer.
 */
export function consolidateBehaviorObservations(
  events: readonly BehaviorEventRecord[],
  existingEntries: readonly BuiltinAgentMemoryEntry[],
  now = new Date(),
  suppressedPatterns?: ReadonlySet<string>,
): ProposedPrincipleCandidate[] {
  const cutoffMs = now.getTime() - CONSOLIDATION_WINDOW_DAYS * 86_400_000;
  const knownPatternKeys = new Set(
    existingEntries
      .map((entry) => entry.source?.pattern_key)
      .filter((key): key is string => typeof key === 'string' && key.length > 0),
  );
  if (suppressedPatterns) {
    for (const key of suppressedPatterns) knownPatternKeys.add(key);
  }
  const knownContents = new Set(
    existingEntries.map((entry) => entry.content.normalize('NFKC').toLowerCase().trim()),
  );

  const grouped = new Map<
    string,
    { kind: BehaviorEventKind; label: string; count: number; latestAt: number }
  >();

  for (const event of events) {
    const ts = Date.parse(event.created_at);
    if (!Number.isFinite(ts) || ts < cutoffMs) continue;
    const key = event.pattern_key.trim();
    if (!key || knownPatternKeys.has(key)) continue;
    const prev = grouped.get(key);
    if (prev) {
      prev.count += 1;
      if (ts > prev.latestAt) {
        prev.latestAt = ts;
        prev.label = event.label || prev.label;
      }
    } else {
      grouped.set(key, {
        kind: event.kind,
        label: event.label || key,
        count: 1,
        latestAt: ts,
      });
    }
  }

  const candidates: ProposedPrincipleCandidate[] = [];
  for (const [patternKey, group] of grouped.entries()) {
    if (group.count < MIN_PATTERN_OCCURRENCES) continue;
    if (
      group.kind !== 'signal.dismissed' &&
      group.kind !== 'signal.resolved' &&
      group.kind !== 'workbench.opened'
    ) {
      continue;
    }
    const content = buildPatternSentence(group.kind, group.label, group.count);
    const normalizedContent = content.normalize('NFKC').toLowerCase().trim();
    if (knownContents.has(normalizedContent)) continue;
    candidates.push({
      pattern_key: patternKey,
      content,
      category: 'preference',
      layer: 'principle',
      status: 'proposed',
      occurrences: group.count,
    });
  }

  candidates.sort((a, b) => b.occurrences - a.occurrences);
  return candidates.slice(0, 5);
}

export class BehaviorObserver {
  private loadPromise: Promise<void> | null = null;
  private events: BehaviorEventRecord[] = [];
  private suppressedPatterns: Record<string, string> = {};
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  private async ensureLoaded(): Promise<void> {
    if (!this.loadPromise) {
      this.loadPromise = (async () => {
        try {
          const raw = await readFile(this.filePath, 'utf8');
          const parsed = JSON.parse(raw) as {
            events?: BehaviorEventRecord[];
            suppressed_patterns?: Record<string, string>;
          };
          const nowMs = Date.now();
          if (Array.isArray(parsed.events)) {
            const cutoff = nowMs - RETENTION_DAYS * 86_400_000;
            this.events = parsed.events
              .filter((item) => item && typeof item.pattern_key === 'string' && Date.parse(item.created_at) >= cutoff)
              .slice(-MAX_EVENTS);
          }
          if (parsed.suppressed_patterns && typeof parsed.suppressed_patterns === 'object') {
            const clean: Record<string, string> = {};
            for (const [key, expiresIso] of Object.entries(parsed.suppressed_patterns)) {
              if (typeof expiresIso === 'string' && Date.parse(expiresIso) > nowMs) {
                clean[key] = expiresIso;
              }
            }
            this.suppressedPatterns = clean;
          }
        } catch {
          this.events = [];
          this.suppressedPatterns = {};
        }
      })();
    }
    await this.loadPromise;
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(
        tmpPath,
        JSON.stringify({
          version: 1,
          events: this.events,
          suppressed_patterns: this.suppressedPatterns,
        }),
        'utf8',
      );
      await rename(tmpPath, this.filePath);
    } finally {
      await rm(tmpPath, { force: true }).catch(() => undefined);
    }
  }

  /**
   * Suppresses a previously ignored proposed memory pattern for `ttlDays` (default 30d)
   * so clicking "忽略" genuinely stops the Personal Agent from re-proposing the same suggestion.
   */
  async suppressPattern(patternKey: string, ttlDays = DEFAULT_SUPPRESS_DAYS, now = new Date()): Promise<void> {
    const cleanKey = patternKey.trim().slice(0, 160);
    if (!cleanKey) return;
    const run = async () => {
      await this.ensureLoaded();
      const nowMs = now.getTime();
      const next: Record<string, string> = {};
      for (const [k, exp] of Object.entries(this.suppressedPatterns)) {
        if (Date.parse(exp) > nowMs) next[k] = exp;
      }
      next[cleanKey] = new Date(nowMs + Math.max(1, ttlDays) * 86_400_000).toISOString();
      this.suppressedPatterns = next;
      await this.persist();
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    await next;
  }

  async listSuppressedPatterns(now = new Date()): Promise<Set<string>> {
    await this.ensureLoaded();
    const nowMs = now.getTime();
    const active = new Set<string>();
    for (const [k, exp] of Object.entries(this.suppressedPatterns)) {
      if (Date.parse(exp) > nowMs) active.add(k);
    }
    return active;
  }

  async record(input: {
    kind: BehaviorEventKind;
    pattern_key: string;
    label: string;
    metadata?: Record<string, unknown>;
  }): Promise<BehaviorEventRecord> {
    const cleanKey = input.pattern_key.trim().slice(0, 120);
    const cleanLabel = input.label.trim().slice(0, 120) || cleanKey;
    const now = new Date();
    const id = createHash('sha256')
      .update(`${input.kind}:${cleanKey}:${now.getTime()}:${Math.random()}`)
      .digest('hex')
      .slice(0, 16);
    const record: BehaviorEventRecord = {
      id,
      kind: input.kind,
      pattern_key: cleanKey,
      label: cleanLabel,
      ...(sanitizeMetadata(input.metadata) ? { metadata: sanitizeMetadata(input.metadata) } : {}),
      created_at: now.toISOString(),
    };

    const run = async () => {
      await this.ensureLoaded();
      const cutoff = now.getTime() - RETENTION_DAYS * 86_400_000;
      this.events = [...this.events, record]
        .filter((item) => Date.parse(item.created_at) >= cutoff)
        .slice(-MAX_EVENTS);
      await this.persist();
      return record;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return await next;
  }

  async listRecent(): Promise<BehaviorEventRecord[]> {
    await this.ensureLoaded();
    const cutoff = Date.now() - RETENTION_DAYS * 86_400_000;
    return this.events.filter((item) => Date.parse(item.created_at) >= cutoff);
  }

  async consolidate(
    existingEntries: readonly BuiltinAgentMemoryEntry[],
    now = new Date(),
  ): Promise<ProposedPrincipleCandidate[]> {
    const [recent, suppressed] = await Promise.all([
      this.listRecent(),
      this.listSuppressedPatterns(now),
    ]);
    return consolidateBehaviorObservations(recent, existingEntries, now, suppressed);
  }
}

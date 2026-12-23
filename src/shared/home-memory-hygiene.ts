import type { BuiltinAgentMemoryEntry } from './agent-runtime';

const TEMPORARY_FOCUS_HINT_RE =
  /(?:本周|这周|近期|阶段性重点|正在跟进|本月|这几天|这阵子|截止|前完成|暂定|临时|最近在盯)/;

const STALE_FOCUS_DAYS = 14;

/**
 * Identifies confirmed long-term memories that describe a temporary/time-bound focus
 * (e.g. "近期重点跟进「华南新能源科技」...") and have not been updated or referenced in
 * recent impressions for >= 14 days, so the Personal Agent can gently ask whether to keep or forget.
 */
export function isStaleTemporaryFocusMemory(
  entry: BuiltinAgentMemoryEntry,
  recentEntries: readonly BuiltinAgentMemoryEntry[],
  now = new Date(),
): boolean {
  if (entry.status === 'proposed' || entry.locked) return false;
  if (entry.layer === 'recent') return false;
  if (!TEMPORARY_FOCUS_HINT_RE.test(entry.content)) return false;

  const updatedMs = Date.parse(entry.updated_at || entry.created_at);
  if (!Number.isFinite(updatedMs)) return false;
  const ageMs = now.getTime() - updatedMs;
  if (ageMs < STALE_FOCUS_DAYS * 86_400_000) return false;

  // If any quoted focus entity or order/project code inside this memory still appears in active
  // recent impressions, it is still actively being worked on -> not stale.
  const tokens: string[] = [];
  for (const m of entry.content.matchAll(/「([^」]{2,20})」/g)) {
    if (m[1]) tokens.push(m[1].toLowerCase());
  }
  for (const m of entry.content.matchAll(/\b(?:PRJ|MO|PO|SO|WO)-[A-Z0-9-]{2,20}\b/gi)) {
    tokens.push(m[0].toLowerCase());
  }
  if (tokens.length > 0 && recentEntries.length > 0) {
    const recentCorpus = recentEntries
      .filter((item) => item.layer === 'recent')
      .map((item) => item.content.toLowerCase())
      .join('\n');
    if (tokens.some((token) => recentCorpus.includes(token))) {
      return false;
    }
  }
  return true;
}

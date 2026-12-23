import type { BuiltinAgentMemoryEntry } from '../../shared/agent-runtime';
import type { MeetingRecord } from '../../shared/meeting';
import type { BehaviorEventRecord, ProposedPrincipleCandidate } from './behavior-observer';

const REFLECTION_WINDOW_DAYS = 14;
const MIN_DISTINCT_SOURCES = 3;
const MAX_ACTIVE_FOCUS_PROPOSALS = 2;

const GENERIC_STOP_ENTITIES = new Set([
  '小黑',
  '工作台',
  '面聊',
  '面聊记录',
  '面聊纪要',
  '搭子',
  '定时任务',
  '透明记忆',
  '待办事项',
  '今日简报',
  '每日早报',
  '业务助手',
  '个人助理',
  '记住',
  '提醒',
  '巡检',
  '汇报',
  '总结',
  '已脱敏',
  '测试',
  '你好',
  '我的',
  '首页',
  '插件',
]);

const QUOTED_ENTITY_RE = /「([^「」\n]{2,18})」/g;
const CODE_ENTITY_RE = /\b(?:PRJ|MO|PO|SO|WO)-[A-Z0-9]{2,}(?:-[A-Z0-9]+)?\b/gi;
const ORG_PHRASE_RE =
  /([\u4e00-\u9fa5]{2,7}(?:科技|部件|机电|集团|团队|项目|中心|车间|产线|公司|事业部|工厂|园区))/g;

const LEADING_FILLER_RE =
  /^(?:顺便|然后|另外|查一下|查下|看看|看下|帮我查|帮我对比|对比一下|对比|跟进|关于|确认|同步给|同步|发给|发到|通知|告诉|转给|交给|汇报给|在|把|将|给|向|让|与|和|对|针对|联系|提醒|检查|排查|分析|整理|有关|来自|推进|的)/;

function cleanEntityCandidate(raw: string, stripLeadingFiller = false): string | null {
  let text = raw.trim().replace(/[，。！？、,.!?；;：:（）()[\]'"\s]+$/g, '');
  text = text.replace(/^[，。！？、,.!?；;：:（）()[\]'"\s]+/g, '');
  if (stripLeadingFiller) {
    for (let i = 0; i < 4; i += 1) {
      const next = text.replace(LEADING_FILLER_RE, '').trim();
      if (next === text) break;
      text = next;
    }
    const prepIdx = Math.max(text.lastIndexOf('给'), text.lastIndexOf('的'), text.lastIndexOf('向'));
    if (prepIdx >= 0 && text.length - prepIdx - 1 >= 4) {
      text = text.slice(prepIdx + 1);
    }
  }
  if (text.length < 2 || text.length > 18) return null;
  if (/^\d+$/.test(text)) return null;
  if (/^面聊记录\s*\d{2}:\d{2}$/.test(text)) return null;
  if (GENERIC_STOP_ENTITIES.has(text)) return null;
  return text;
}

export function extractFocusEntities(text: string): string[] {
  const found = new Map<string, string>();
  const add = (raw: string, stripLeadingFiller = false) => {
    const cleaned = cleanEntityCandidate(raw, stripLeadingFiller);
    if (!cleaned) return;
    const key = cleaned.normalize('NFKC').toLowerCase();
    if (!found.has(key)) found.set(key, cleaned);
  };

  for (const m of text.matchAll(QUOTED_ENTITY_RE)) {
    if (m[1]) add(m[1], false);
  }
  for (const m of text.matchAll(CODE_ENTITY_RE)) {
    if (m[0]) add(m[0].toUpperCase(), false);
  }
  for (const m of text.matchAll(ORG_PHRASE_RE)) {
    if (m[1]) add(m[1], true);
  }
  return [...found.values()];
}

type FocusSourceItem = {
  sourceId: string;
  channel: 'episode' | 'meeting' | 'workbench';
  timestampMs: number;
  text: string;
};

/**
 * Pure 0-token semantic focus reflector:
 * Scans the past 14 days of underwater recent episodes, completed meetings, and frequent
 * workbench visits to surface recurring concrete business focuses (e.g. a customer, project,
 * or order code appearing across 3+ distinct interactions) as gentle `proposed` memories.
 *
 * Respects existing long-term memories, suppressed (previously ignored) pattern keys, and
 * strictly caps active unconfirmed focus proposals to avoid nagging.
 */
export function reflectRecurringFocuses(input: {
  entries: readonly BuiltinAgentMemoryEntry[];
  meetings?: readonly MeetingRecord[];
  behaviorEvents?: readonly BehaviorEventRecord[];
  suppressedPatterns?: ReadonlySet<string>;
  now?: Date;
}): ProposedPrincipleCandidate[] {
  const now = input.now ?? new Date();
  const cutoffMs = now.getTime() - REFLECTION_WINDOW_DAYS * 86_400_000;

  // Never crowd the user with too many pending focus suggestions at once
  const activeFocusProposals = input.entries.filter(
    (entry) =>
      entry.status === 'proposed' &&
      typeof entry.source?.pattern_key === 'string' &&
      entry.source.pattern_key.startsWith('focus:'),
  ).length;
  const remainingSlots = Math.max(0, MAX_ACTIVE_FOCUS_PROPOSALS - activeFocusProposals);
  if (remainingSlots === 0) return [];

  const knownPatternKeys = new Set<string>(input.suppressedPatterns ?? []);
  for (const entry of input.entries) {
    if (entry.source?.pattern_key) knownPatternKeys.add(entry.source.pattern_key);
  }

  const existingLongTermCorpus = input.entries
    .filter((entry) => entry.layer !== 'recent')
    .map((entry) => entry.content.normalize('NFKC').toLowerCase())
    .join('\n');

  const sources: FocusSourceItem[] = [];

  // 1. Recent underwater episodes
  for (const entry of input.entries) {
    if (entry.layer !== 'recent') continue;
    const ts = Date.parse(entry.updated_at || entry.created_at);
    if (!Number.isFinite(ts) || ts < cutoffMs) continue;
    sources.push({
      sourceId: `episode:${entry.id}`,
      channel: 'episode',
      timestampMs: ts,
      text: entry.content,
    });
  }

  // 2. Recent completed meetings (title + overview + action items)
  for (const meeting of input.meetings ?? []) {
    if (meeting.status !== 'completed') continue;
    const ts = Date.parse(meeting.ended_at || meeting.updated_at || meeting.created_at);
    if (!Number.isFinite(ts) || ts < cutoffMs) continue;
    const parts = [
      meeting.title || '',
      meeting.summary?.overview || '',
      ...(meeting.summary?.action_items ?? []).map((item) => item.text || ''),
    ].filter(Boolean);
    if (parts.length === 0) continue;
    sources.push({
      sourceId: `meeting:${meeting.id}`,
      channel: 'meeting',
      timestampMs: ts,
      text: parts.join('\n'),
    });
  }

  // 3. Frequent workbench opens (extract concrete workbench names)
  for (const event of input.behaviorEvents ?? []) {
    if (event.kind !== 'workbench.opened') continue;
    const ts = Date.parse(event.created_at);
    if (!Number.isFinite(ts) || ts < cutoffMs) continue;
    const label = event.label?.trim();
    if (!label) continue;
    sources.push({
      sourceId: `wb:${event.id}`,
      channel: 'workbench',
      timestampMs: ts,
      text: `「${label}」`,
    });
  }

  const stats = new Map<
    string,
    {
      display: string;
      sourceIds: Set<string>;
      channels: Set<FocusSourceItem['channel']>;
      latestMs: number;
    }
  >();

  for (const src of sources) {
    const entities = extractFocusEntities(src.text);
    for (const entity of entities) {
      const key = entity.normalize('NFKC').toLowerCase();
      let bucket = stats.get(key);
      if (!bucket) {
        bucket = {
          display: entity,
          sourceIds: new Set(),
          channels: new Set(),
          latestMs: src.timestampMs,
        };
        stats.set(key, bucket);
      }
      bucket.sourceIds.add(src.sourceId);
      bucket.channels.add(src.channel);
      if (src.timestampMs > bucket.latestMs) {
        bucket.latestMs = src.timestampMs;
        bucket.display = entity;
      }
    }
  }

  const ranked = [...stats.entries()]
    .map(([key, bucket]) => ({
      key,
      patternKey: `focus:${key.slice(0, 64)}`,
      display: bucket.display,
      count: bucket.sourceIds.size,
      channels: bucket.channels,
      latestMs: bucket.latestMs,
    }))
    .filter((item) => {
      if (item.count < MIN_DISTINCT_SOURCES) return false;
      // Require at least one conversational/meeting touchpoint (pure workbench clicks are already handled by behavior observer)
      if (!item.channels.has('episode') && !item.channels.has('meeting')) return false;
      if (knownPatternKeys.has(item.patternKey)) return false;
      if (existingLongTermCorpus.includes(item.key)) return false;
      return true;
    })
    .sort((a, b) => b.count - a.count || b.latestMs - a.latestMs);

  const candidates: ProposedPrincipleCandidate[] = [];
  for (const item of ranked) {
    if (candidates.length >= remainingSlots) break;
    const channelHint =
      item.channels.has('episode') && item.channels.has('meeting')
        ? '对话与面聊'
        : item.channels.has('meeting')
          ? '面聊'
          : '对话';
    candidates.push({
      pattern_key: item.patternKey,
      content: `近期多次跟进「${item.display}」（${channelHint}提及 ${item.count} 次），设为阶段性重点关注，汇报时优先留意关联动态。`,
      category: 'preference',
      layer: 'principle',
      status: 'proposed',
      occurrences: item.count,
    });
  }

  return candidates;
}

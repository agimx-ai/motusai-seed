import type { BuiltinAgentMemoryEntry } from '../../shared/agent-runtime';
import type { WorkmateReceipt } from '../../shared/workmate-contracts';
import type {
  HomeBriefingSnapshot,
  HomeCollision,
  HomeDispatcherTarget,
  HomeIdentity,
  HomeProviderError,
  HomeSignalCard,
  HomeSignalSeverity,
} from '../../shared/home-contracts';

const SEVERITY_RANK: Record<HomeSignalSeverity, number> = {
  urgent: 4,
  high: 3,
  normal: 2,
  info: 1,
};

export type HomePreferenceRule = {
  kind: 'demote' | 'promote';
  pattern_key: string;
};

/**
 * Extracts deterministic ranking rules from user-confirmed memory entries produced by BehaviorObserver.
 * Unconfirmed (`proposed`) entries are strictly ignored until explicitly accepted by the user.
 */
export function extractHomePreferenceRules(
  entries: readonly BuiltinAgentMemoryEntry[],
): HomePreferenceRule[] {
  const rules: HomePreferenceRule[] = [];
  const seen = new Set<string>();
  for (const entry of entries) {
    if (entry.status === 'proposed') continue;
    const key = entry.source?.pattern_key?.trim();
    if (!key || seen.has(key)) continue;
    if (key.startsWith('signal.dismissed:')) {
      seen.add(key);
      rules.push({ kind: 'demote', pattern_key: key });
    } else if (key.startsWith('signal.resolved:') || key.startsWith('workbench.opened:')) {
      seen.add(key);
      rules.push({ kind: 'promote', pattern_key: key });
    }
  }
  return rules;
}

function cardMatchesPreferenceRule(card: HomeSignalCard, rule: HomePreferenceRule): boolean {
  const key = rule.pattern_key;
  if (key.startsWith('workbench.opened:')) {
    const target = key.slice('workbench.opened:'.length).trim();
    if (!target) return false;
    return (
      card.workbench_id === target ||
      card.deep_link?.appId === target ||
      card.workbench_name === target ||
      card.source_label === target
    );
  }
  const colonIdx = key.indexOf(':');
  if (colonIdx < 0) return false;
  const suffix = key.slice(colonIdx + 1);
  if (suffix.startsWith('provider:') && card.source_kind === 'provider') {
    const expected = `provider:${(card.provider_plugin_id ?? 'plugin').trim().slice(0, 48)}:${(card.signal_key || card.id).trim().slice(0, 48)}`;
    return suffix === expected;
  }
  if (suffix.startsWith('automation:') && card.source_kind === 'automation') {
    const taskId = (card.task_id || card.signal_key.replace(/^automation:/, '') || card.id).trim().slice(0, 48);
    return suffix === `automation:${taskId}`;
  }
  if (suffix === 'meeting:action_item' && card.source_kind === 'meeting') {
    return true;
  }
  if (suffix.startsWith('workmate:') && card.source_kind === 'workmate') {
    const scope = (card.workbench_id || card.signal_key || 'receipt').trim().slice(0, 48);
    return suffix === `workmate:${scope}`;
  }
  return suffix === card.id || suffix === card.signal_key;
}

function preferenceRankAdjustment(
  card: HomeSignalCard,
  rules: readonly HomePreferenceRule[] | undefined,
): number {
  if (!rules || rules.length === 0) return 0;
  let score = 0;
  for (const rule of rules) {
    if (!cardMatchesPreferenceRule(card, rule)) continue;
    if (rule.kind === 'demote') {
      // Safety guardrail: never demote urgent alerts or hard cross-workbench collisions
      if (card.severity !== 'urgent' && (card.collision_keys?.length ?? 0) === 0) {
        score -= 1.5;
      }
    } else if (rule.kind === 'promote') {
      score += 0.8;
    }
  }
  return score;
}

export type HomeProviderResult = {
  provider_plugin_id: string;
  provider_name: string;
  identity?: Partial<HomeIdentity> | null;
  cards?: HomeSignalCard[];
  collisions?: HomeCollision[];
  error?: string;
};

/**
 * Pure aggregator merging org/plugin signal providers and local meeting signals.
 * Zero plugin IDs or customer business rules are hardcoded here.
 */
export function mergeHomeBriefingSources(input: {
  fallbackIdentity: HomeIdentity;
  providerResults: readonly HomeProviderResult[];
  meetingSignals: readonly HomeSignalCard[];
  automationSignals?: readonly HomeSignalCard[];
  workbenchBadgeSignals?: readonly HomeSignalCard[];
  workmateReceipts?: readonly WorkmateReceipt[];
  dismissedLocalIds?: ReadonlySet<string>;
  preferenceRules?: readonly HomePreferenceRule[];
  dispatchers: readonly HomeDispatcherTarget[];
  now?: Date;
}): HomeBriefingSnapshot {
  const now = input.now ?? new Date();
  let identity: HomeIdentity = { ...input.fallbackIdentity };
  const cards: HomeSignalCard[] = [];
  const collisions: HomeCollision[] = [];
  const providerErrors: HomeProviderError[] = [];
  const seenCardIds = new Set<string>();
  const seenCollisionKeys = new Set<string>();
  const seenProviderWorkbenchIds = new Set<string>();

  for (const res of input.providerResults) {
    if (res.error) {
      providerErrors.push({
        provider_plugin_id: res.provider_plugin_id,
        provider_name: res.provider_name,
        message: res.error,
      });
      continue;
    }

    if (res.identity && identity.source === 'local') {
      identity = {
        display_name: res.identity.display_name?.trim() || identity.display_name,
        department: res.identity.department ?? identity.department,
        position: res.identity.position ?? identity.position,
        role_tier:
          res.identity.role_tier === 'executive' ||
          res.identity.role_tier === 'manager' ||
          res.identity.role_tier === 'specialist'
            ? res.identity.role_tier
            : identity.role_tier,
        responsibility_summary:
          res.identity.responsibility_summary ?? identity.responsibility_summary,
        org_name: res.identity.org_name ?? identity.org_name,
        source: 'provider',
      };
    }

    for (const rawCard of res.cards ?? []) {
      const cardId = String(rawCard.id ?? '').trim();
      if (!cardId || seenCardIds.has(cardId)) continue;
      seenCardIds.add(cardId);
      const wbId = (rawCard.workbench_id ?? rawCard.deep_link?.appId ?? '').trim();
      if (wbId) seenProviderWorkbenchIds.add(wbId);
      cards.push({
        ...rawCard,
        source_kind: 'provider',
        provider_plugin_id: res.provider_plugin_id,
        provider_name: res.provider_name,
      });
    }

    for (const col of res.collisions ?? []) {
      const key = String(col.cross_key ?? '').trim().toUpperCase();
      if (!key || seenCollisionKeys.has(key)) continue;
      seenCollisionKeys.add(key);
      collisions.push(col);
    }
  }

  for (const receipt of input.workmateReceipts ?? []) {
    if (receipt.status !== 'pending') continue;
    const cardId = `workmate-receipt:${receipt.id}`;
    if (seenCardIds.has(cardId)) continue;
    seenCardIds.add(cardId);
    cards.push({
      id: cardId,
      source_kind: 'workmate',
      workbench_id: receipt.workbench_id,
      workbench_name: receipt.workbench_title,
      receipt_id: receipt.id,
      room_id: receipt.room_id,
      signal_key: `receipt:${receipt.id}`,
      mode: 'decision',
      severity: 'high',
      title: receipt.title,
      summary: receipt.summary,
      source_label: receipt.room_title || receipt.workbench_title || '工作搭子',
      owner_name: receipt.requester_name,
      certainty: 'computed',
      actions: [
        { id: 'accept', label: '确认执行', kind: 'receipt_accept', primary: true },
        { id: 'defer', label: '暂缓处理', kind: 'receipt_defer' },
        { id: 'reject', label: '拒绝', kind: 'receipt_reject' },
        { id: 'open_room', label: '进入会话', kind: 'open_workmate' },
      ],
      deep_link: {
        target: 'workmate',
        roomId: receipt.room_id,
      },
      updated_at: receipt.updated_at,
    });
  }

  for (const autoCard of input.automationSignals ?? []) {
    if (input.dismissedLocalIds?.has(autoCard.id)) continue;
    if (seenCardIds.has(autoCard.id)) continue;
    seenCardIds.add(autoCard.id);
    const wbId = (autoCard.workbench_id ?? autoCard.deep_link?.appId ?? '').trim();
    if (wbId) seenProviderWorkbenchIds.add(wbId);
    cards.push(autoCard);
  }

  for (const badgeCard of input.workbenchBadgeSignals ?? []) {
    if (input.dismissedLocalIds?.has(badgeCard.id)) continue;
    if (seenCardIds.has(badgeCard.id)) continue;
    const wbId = (badgeCard.workbench_id ?? badgeCard.deep_link?.appId ?? '').trim();
    if (wbId && seenProviderWorkbenchIds.has(wbId)) continue;
    seenCardIds.add(badgeCard.id);
    cards.push(badgeCard);
  }

  for (const localCard of input.meetingSignals) {
    if (input.dismissedLocalIds?.has(localCard.id)) continue;
    if (seenCardIds.has(localCard.id)) continue;
    seenCardIds.add(localCard.id);
    cards.push(localCard);
  }

  cards.sort((a, b) => {
    const rankA = SEVERITY_RANK[a.severity] + preferenceRankAdjustment(a, input.preferenceRules);
    const rankB = SEVERITY_RANK[b.severity] + preferenceRankAdjustment(b, input.preferenceRules);
    if (rankB !== rankA) return rankB - rankA;
    const colDiff = ((b.collision_keys?.length ?? 0) > 0 ? 1 : 0) - ((a.collision_keys?.length ?? 0) > 0 ? 1 : 0);
    if (colDiff !== 0) return colDiff;
    return Date.parse(b.updated_at || '') - Date.parse(a.updated_at || '');
  });

  collisions.sort(
    (a, b) => SEVERITY_RANK[b.highest_severity] - SEVERITY_RANK[a.highest_severity],
  );

  const counts = {
    total: cards.length,
    urgent: cards.filter((c) => c.severity === 'urgent').length,
    high: cards.filter((c) => c.severity === 'high').length,
    decision: cards.filter((c) => c.mode === 'decision').length,
    execution: cards.filter((c) => c.mode === 'execution').length,
    action_queue: cards.filter((c) => c.mode === 'action_queue').length,
    verified: cards.filter((c) => c.certainty === 'verified').length,
    collisions: collisions.length,
  };

  const allClear = cards.length === 0;
  let summary = '今日暂无待处理异常或待办，一切平稳有序。';
  if (!allClear) {
    const workmateCount = cards.filter((c) => c.source_kind === 'workmate').length;
    const automationCount = cards.filter((c) => c.source_kind === 'automation').length;
    const meetingCount = cards.filter((c) => c.source_kind === 'meeting').length;
    const providerCount = cards.filter((c) => c.source_kind === 'provider').length;
    const badgeCount = cards.filter(
      (c) => c.source_kind === 'local' && c.id.startsWith('workbench-badge:'),
    ).length;
    const parts: string[] = [];
    if (counts.collisions > 0) parts.push(`${counts.collisions} 项跨台关联冲突`);
    if (counts.urgent > 0) parts.push(`${counts.urgent} 项紧急`);
    if (workmateCount > 0) parts.push(`${workmateCount} 项搭子待确认`);
    if (automationCount > 0) parts.push(`${automationCount} 项定时巡检发现`);
    if (providerCount > 0 && counts.urgent === 0) parts.push(`${providerCount} 项业务信号`);
    if (badgeCount > 0) parts.push(`${badgeCount} 个工作台有异常提醒`);
    if (meetingCount > 0) parts.push(`${meetingCount} 项面聊待办`);

    if (meetingCount === counts.total) {
      summary = `今日有 ${meetingCount} 项面聊待办待跟进，随时可以交给小黑处理。`;
    } else if (parts.length > 0) {
      summary = `今日共有 ${counts.total} 项值得关注（${parts.join('，')}）。`;
    } else {
      summary = `今日共有 ${counts.total} 项待办事项。`;
    }
  }

  return {
    generated_at: now.toISOString(),
    identity,
    all_clear: allClear,
    summary,
    counts,
    collisions,
    cards,
    dispatchers: [...input.dispatchers],
    provider_errors: providerErrors,
  };
}

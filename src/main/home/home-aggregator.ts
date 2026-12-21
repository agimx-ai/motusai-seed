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
  workmateReceipts?: readonly WorkmateReceipt[];
  dismissedLocalIds?: ReadonlySet<string>;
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
    cards.push(autoCard);
  }

  for (const localCard of input.meetingSignals) {
    if (input.dismissedLocalIds?.has(localCard.id)) continue;
    if (seenCardIds.has(localCard.id)) continue;
    seenCardIds.add(localCard.id);
    cards.push(localCard);
  }

  cards.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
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
    const parts: string[] = [];
    if (counts.collisions > 0) parts.push(`${counts.collisions} 项跨台关联冲突`);
    if (counts.urgent > 0) parts.push(`${counts.urgent} 项紧急`);
    if (counts.high > 0) parts.push(`${counts.high} 项高优先`);
    if (parts.length === 0) parts.push(`${counts.total} 项待办事项`);
    summary = `今日共有 ${counts.total} 项值得关注（${parts.join('，')}）。`;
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

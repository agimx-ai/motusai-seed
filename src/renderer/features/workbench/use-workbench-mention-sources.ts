import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  WorkbenchMentionSourceItem,
  WorkbenchMentionSourceResult,
} from '../../../shared/contracts';
import { formatInlineResourceRef } from './workbench-mentions';

const LIVE_SEARCH_DEBOUNCE_MS = 180;

export function hierarchyNodeCacheKey(sourceKey: string, parentId = ''): string {
  return `${sourceKey}::${parentId}`;
}

export type WorkbenchMentionHierarchyState = {
  childrenByNodeKey: Record<string, WorkbenchMentionSourceItem[]>;
  loadingNodeKeys: ReadonlySet<string>;
  expandedFolderIdsBySource: Record<string, ReadonlySet<string>>;
};

export function useWorkbenchMentionSources(options: {
  open: boolean;
  query: string;
  activeSourceKey: string | null;
}) {
  const { open, query, activeSourceKey } = options;
  const [mentionSources, setMentionSources] = useState<WorkbenchMentionSourceResult[]>([]);
  const [mentionSourcesLoading, setMentionSourcesLoading] = useState(false);
  const [knownResourcesByRefId, setKnownResourcesByRefId] = useState<
    Record<string, WorkbenchMentionSourceItem>
  >({});
  const [childrenByNodeKey, setChildrenByNodeKey] = useState<
    Record<string, WorkbenchMentionSourceItem[]>
  >({});
  const [loadingNodeKeys, setLoadingNodeKeys] = useState<Set<string>>(() => new Set());
  const [expandedFolderIdsBySource, setExpandedFolderIdsBySource] = useState<
    Record<string, Set<string>>
  >({});
  const [treeEpoch, setTreeEpoch] = useState(0);

  const loadedOnceRef = useRef(false);
  const wasOpenRef = useRef(false);
  const lastFetchedAtRef = useRef<string | null>(null);
  const reqSeqRef = useRef(0);
  const nodeReqSeqRef = useRef<Record<string, number>>({});
  const lastFetchedQueryRef = useRef<string | null>(null);
  const childrenByNodeKeyRef = useRef(childrenByNodeKey);
  childrenByNodeKeyRef.current = childrenByNodeKey;
  const expandedRef = useRef(expandedFolderIdsBySource);
  expandedRef.current = expandedFolderIdsBySource;
  const mentionSourcesRef = useRef(mentionSources);
  mentionSourcesRef.current = mentionSources;

  const rememberItems = useCallback((sources: WorkbenchMentionSourceResult[]) => {
    let hasAny = false;
    for (const entry of sources) {
      if (entry.items.some((item) => item.itemKind !== 'folder')) {
        hasAny = true;
        break;
      }
    }
    if (!hasAny) return;
    setKnownResourcesByRefId((prev) => {
      const next = { ...prev };
      for (const entry of sources) {
        for (const item of entry.items) {
          if (item.itemKind === 'folder') continue;
          next[formatInlineResourceRef(item.sourceKey, item.itemId)] = item;
        }
      }
      return next;
    });
  }, []);

  const loadHierarchyNode = useCallback(
    async (sourceKey: string, parentId = '', opts?: { refresh?: boolean }) => {
      const api = window.motusSeed?.workbenchListMentionSources;
      if (!api || !sourceKey) return;
      const nodeKey = hierarchyNodeCacheKey(sourceKey, parentId);
      const seq = (nodeReqSeqRef.current[nodeKey] ?? 0) + 1;
      nodeReqSeqRef.current[nodeKey] = seq;
      setLoadingNodeKeys((prev) => {
        const next = new Set(prev);
        next.add(nodeKey);
        return next;
      });
      try {
        const result = await api({
          sourceKey,
          mode: 'hierarchy',
          parentId,
          ...(opts?.refresh ? { refresh: true } : {}),
        });
        if (nodeReqSeqRef.current[nodeKey] !== seq) return;
        const incoming = Array.isArray(result?.sources) ? result.sources : [];
        const matched =
          incoming.find((entry) => entry.source.sourceKey === sourceKey) ?? incoming[0];
        if (!matched) return;
        setChildrenByNodeKey((prev) => ({
          ...prev,
          [nodeKey]: matched.items,
        }));
        rememberItems([matched]);
        if (matched.status !== 'ready') {
          setMentionSources((prev) =>
            prev.map((entry) =>
              entry.source.sourceKey === sourceKey
                ? { ...entry, status: matched.status, message: matched.message }
                : entry,
            ),
          );
        }
      } catch {
        // Keep existing cached nodes cleanly on transient errors
      } finally {
        if (nodeReqSeqRef.current[nodeKey] === seq) {
          setLoadingNodeKeys((prev) => {
            if (!prev.has(nodeKey)) return prev;
            const next = new Set(prev);
            next.delete(nodeKey);
            return next;
          });
        }
      }
    },
    [rememberItems],
  );

  const loadMentionSources = useCallback(
    async (opts?: { refresh?: boolean; query?: string; sourceKey?: string }) => {
      const api = window.motusSeed?.workbenchListMentionSources;
      if (!api) return;
      const reqSeq = ++reqSeqRef.current;
      const trimmedQuery = opts?.query?.trim() || '';
      const targetSourceKey = opts?.sourceKey?.trim() || '';
      setMentionSourcesLoading(true);
      try {
        const result = await api({
          ...(trimmedQuery ? { query: trimmedQuery } : {}),
          ...(targetSourceKey ? { sourceKey: targetSourceKey } : {}),
          ...(opts?.refresh ? { refresh: true } : {}),
        });
        if (reqSeq !== reqSeqRef.current) return;
        loadedOnceRef.current = true;
        lastFetchedQueryRef.current = trimmedQuery;
        const incoming = Array.isArray(result?.sources) ? result.sources : [];
        if (targetSourceKey) {
          setMentionSources((prev) => {
            if (prev.length === 0) return incoming;
            const byKey = new Map(incoming.map((entry) => [entry.source.sourceKey, entry]));
            const merged = prev.map((entry) => byKey.get(entry.source.sourceKey) ?? entry);
            for (const entry of incoming) {
              if (!merged.some((candidate) => candidate.source.sourceKey === entry.source.sourceKey)) {
                merged.push(entry);
              }
            }
            return merged;
          });
        } else {
          setMentionSources(incoming);
        }
        rememberItems(incoming);

        const isFullFlatSnapshot = !trimmedQuery && !targetSourceKey;
        const snapshotChanged = Boolean(
          isFullFlatSnapshot &&
            result?.fetchedAt &&
            lastFetchedAtRef.current !== null &&
            lastFetchedAtRef.current !== result.fetchedAt,
        );
        if (isFullFlatSnapshot && result?.fetchedAt) {
          lastFetchedAtRef.current = result.fetchedAt;
        }

        if ((opts?.refresh || snapshotChanged) && !trimmedQuery) {
          const hierarchicalSources = incoming.filter(
            (entry) => entry.source.supportsHierarchy && entry.status === 'ready',
          );
          if (hierarchicalSources.length > 0 || snapshotChanged) {
            const refreshedKeys = new Set(
              (snapshotChanged ? incoming : hierarchicalSources).map((entry) => entry.source.sourceKey),
            );
            setChildrenByNodeKey((prev) => {
              const next: Record<string, WorkbenchMentionSourceItem[]> = {};
              for (const [key, value] of Object.entries(prev)) {
                const prefix = key.slice(0, key.indexOf('::'));
                if (!refreshedKeys.has(prefix)) {
                  next[key] = value;
                }
              }
              return next;
            });
            setTreeEpoch((prev) => prev + 1);
            for (const entry of hierarchicalSources) {
              const sourceKey = entry.source.sourceKey;
              if (activeSourceKey === sourceKey) {
                void loadHierarchyNode(sourceKey, '', { refresh: Boolean(opts?.refresh) });
                const expandedSet = expandedRef.current[sourceKey];
                if (expandedSet) {
                  for (const folderId of expandedSet) {
                    void loadHierarchyNode(sourceKey, folderId, { refresh: Boolean(opts?.refresh) });
                  }
                }
              }
            }
          }
        }
      } catch {
        // Keep existing sources cleanly if a transient refresh fails
      } finally {
        if (reqSeq === reqSeqRef.current) {
          setMentionSourcesLoading(false);
        }
      }
    },
    [activeSourceKey, loadHierarchyNode, rememberItems],
  );

  // Sync on every popover open (main process caches 15s and invalidates on plugin settings save)
  // and trigger debounced server-side search when typing `@query`.
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    const justOpened = !wasOpenRef.current;
    wasOpenRef.current = true;
    const trimmed = query.trim();
    if (!loadedOnceRef.current || justOpened) {
      void loadMentionSources({ query: trimmed || undefined });
      return;
    }
    const supportsSearch = mentionSources.some((entry) => entry.source.supportsSearch);
    if (!supportsSearch) return;
    if (trimmed === lastFetchedQueryRef.current) return;
    if (!trimmed) {
      void loadMentionSources({
        ...(activeSourceKey ? { sourceKey: activeSourceKey } : {}),
      });
      return;
    }
    const timer = window.setTimeout(() => {
      void loadMentionSources({
        query: trimmed || undefined,
        ...(activeSourceKey ? { sourceKey: activeSourceKey } : {}),
      });
    }, LIVE_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [activeSourceKey, loadMentionSources, mentionSources, open, query]);

  // Auto-load root directory level when opening a hierarchical plugin tab without a search query
  useEffect(() => {
    if (!open || query.trim() || !activeSourceKey) return;
    const matched = mentionSources.find((entry) => entry.source.sourceKey === activeSourceKey);
    if (!matched?.source.supportsHierarchy || matched.status !== 'ready') return;
    const rootKey = hierarchyNodeCacheKey(activeSourceKey, '');
    if (Object.prototype.hasOwnProperty.call(childrenByNodeKeyRef.current, rootKey)) return;
    void loadHierarchyNode(activeSourceKey, '');
  }, [activeSourceKey, loadHierarchyNode, mentionSources, open, query, treeEpoch]);

  const setFolderExpanded = useCallback(
    (sourceKey: string, folderId: string, expanded: boolean) => {
      setExpandedFolderIdsBySource((prev) => {
        const current = prev[sourceKey];
        const isCurrentlyExpanded = Boolean(current?.has(folderId));
        if (isCurrentlyExpanded === expanded) return prev;
        const nextSet = new Set(current);
        if (expanded) {
          nextSet.add(folderId);
        } else {
          nextSet.delete(folderId);
        }
        return { ...prev, [sourceKey]: nextSet };
      });
      if (expanded) {
        const nodeKey = hierarchyNodeCacheKey(sourceKey, folderId);
        if (!Object.prototype.hasOwnProperty.call(childrenByNodeKeyRef.current, nodeKey)) {
          void loadHierarchyNode(sourceKey, folderId);
        }
      }
    },
    [loadHierarchyNode],
  );

  const toggleFolderExpanded = useCallback(
    (sourceKey: string, folderId: string) => {
      const isExpanded = Boolean(expandedRef.current[sourceKey]?.has(folderId));
      setFolderExpanded(sourceKey, folderId, !isExpanded);
    },
    [setFolderExpanded],
  );

  const registerKnownResource = useCallback((item: WorkbenchMentionSourceItem) => {
    if (item.itemKind === 'folder') return;
    setKnownResourcesByRefId((prev) => ({
      ...prev,
      [formatInlineResourceRef(item.sourceKey, item.itemId)]: item,
    }));
  }, []);

  const hierarchyState = useMemo<WorkbenchMentionHierarchyState>(
    () => ({
      childrenByNodeKey,
      loadingNodeKeys,
      expandedFolderIdsBySource,
    }),
    [childrenByNodeKey, expandedFolderIdsBySource, loadingNodeKeys],
  );

  return {
    mentionSources,
    mentionSourcesLoading,
    knownResourcesByRefId,
    hierarchyState,
    loadMentionSources,
    toggleFolderExpanded,
    setFolderExpanded,
    registerKnownResource,
  };
}

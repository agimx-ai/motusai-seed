import type { TFunction } from 'i18next';
import type { WorkbenchManifest } from '@motus-ai/seed-sdk/workbench/contracts';
import type {
  WorkbenchBuildAttachment,
  WorkbenchDatasetCatalogItem,
  WorkbenchDatasetCatalogProvider,
  WorkbenchDatasetCatalogResult,
  WorkbenchMentionSourceItem,
} from '../../../shared/contracts';

export type WorkbenchMentionLocalAppEntry = WorkbenchManifest['apps'][number];

export const MAX_WORKBENCH_DATASET_MENTIONS = 8;
export const MAX_WORKBENCH_APP_MENTIONS = 8;
export const MAX_WORKBENCH_RESOURCE_MENTIONS = 8;
export const PLUGIN_MENTION_TAB_PREFIX = 'plugin:' as const;

export type InlinePromptEntity = {
  kind: 'dataset' | 'workbench' | 'user' | 'resource';
  id: string;
  label: string;
};

export function parseInlineEntityKind(raw: string | null | undefined): InlinePromptEntity['kind'] {
  if (raw === 'workbench') return 'workbench';
  if (raw === 'user') return 'user';
  if (raw === 'resource') return 'resource';
  return 'dataset';
}

export function toPluginMentionTab(sourceKey: string): `plugin:${string}` {
  return `${PLUGIN_MENTION_TAB_PREFIX}${sourceKey}`;
}

export function parsePluginMentionTab(tab: string): string | null {
  return tab.startsWith(PLUGIN_MENTION_TAB_PREFIX)
    ? tab.slice(PLUGIN_MENTION_TAB_PREFIX.length) || null
    : null;
}

export type WorkbenchMentionCandidate = {
  refId: string;
  source: 'local' | 'cloud';
  appId?: string;
  cloudWorkbenchId?: string;
  providerPluginId?: string;
  name: string;
  description?: string;
  icon?: string;
  permission: 'owner' | 'allow_fork' | 'view_only';
  ownerDisplayName?: string;
  isCloudOnly?: boolean;
};

export type CloudWorkbenchMentionSummary = {
  id: string;
  title: string;
  description?: string;
  owner_display_name?: string;
  owner_username?: string;
  head_seq?: number;
  status?: 'active' | 'draft' | 'archived';
  public_access?: 'none' | 'view_only' | 'collaborate';
  access?: {
    role?: 'owner' | 'shared';
    permission?: 'owner' | 'view_only' | 'allow_fork';
  };
};

export type InlineTextSegment =
  | { type: 'text'; text: string }
  | { type: 'entity'; entity: InlinePromptEntity };

export type ActiveMentionMatch = {
  startIndex: number;
  endIndex: number;
  query: string;
};

export const MENTION_BOUNDARY_RE = /[\s,.;:!?(\[{'"，。！？、；：（【「『]/;
const INLINE_ENTITY_TOKEN_SOURCE = '@\\[([^\\]]+)\\]\\((dataset|workbench|user|resource):([^\\s)]+)\\)';

function encodeInlineResourceSegment(raw: string): string {
  return encodeURIComponent(raw).replace(/\(/g, '%28').replace(/\)/g, '%29');
}

export function formatInlineResourceRef(sourceKey: string, itemId: string): string {
  return `${encodeInlineResourceSegment(sourceKey.trim())}::${encodeInlineResourceSegment(itemId.trim())}`;
}

export function parseInlineResourceRef(rawRef: string): { sourceKey: string; itemId: string } {
  const trimmed = rawRef.trim();
  const sep = trimmed.indexOf('::');
  if (sep > 0) {
    try {
      return {
        sourceKey: decodeURIComponent(trimmed.slice(0, sep)),
        itemId: decodeURIComponent(trimmed.slice(sep + 2)),
      };
    } catch {
      return {
        sourceKey: trimmed.slice(0, sep),
        itemId: trimmed.slice(sep + 2),
      };
    }
  }
  return { sourceKey: '', itemId: trimmed };
}

export function formatInlineDatasetRef(datasetId: string, providerPluginId?: string): string {
  const parsed = providerPluginId ? { datasetId, providerPluginId } : parseInlineDatasetRef(datasetId);
  const safeId = parsed.datasetId.trim().replace(/[)\s@]/g, '');
  const safeProvider = parsed.providerPluginId?.trim().replace(/[)\s@]/g, '');
  return safeProvider ? `${safeId}@${safeProvider}` : safeId;
}

export function parseInlineDatasetRef(rawRef: string): { datasetId: string; providerPluginId?: string } {
  const trimmed = rawRef.trim();
  const sepIndex = trimmed.indexOf('@');
  if (sepIndex > 0) {
    const datasetId = trimmed.slice(0, sepIndex).trim();
    const providerPluginId = trimmed.slice(sepIndex + 1).trim();
    if (datasetId && providerPluginId) {
      return { datasetId, providerPluginId };
    }
  }
  return { datasetId: trimmed };
}

function sanitizeInlineLabel(label: string, fallback: string): string {
  const safeLabel = (label || fallback)
    .replace(/[\r\n]+/g, ' ')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .trim();
  return safeLabel || fallback;
}

export function formatInlineWorkbenchRef(
  source: 'local' | 'cloud',
  id: string,
  providerPluginId?: string,
): string {
  const safeId = id.trim().replace(/[)\s@]/g, '');
  if (source === 'local') {
    return `local:${safeId}`;
  }
  const safeProvider = providerPluginId?.trim().replace(/[)\s@]/g, '');
  return safeProvider ? `cloud:${safeId}@${safeProvider}` : `cloud:${safeId}`;
}

export function parseInlineWorkbenchRef(rawRef: string): {
  source: 'local' | 'cloud';
  id: string;
  providerPluginId?: string;
} {
  const trimmed = rawRef.trim();
  if (trimmed.startsWith('local:')) {
    return { source: 'local', id: trimmed.slice('local:'.length).trim() };
  }
  if (trimmed.startsWith('cloud:')) {
    const body = trimmed.slice('cloud:'.length).trim();
    const sep = body.indexOf('@');
    if (sep > 0) {
      const id = body.slice(0, sep).trim();
      const providerPluginId = body.slice(sep + 1).trim();
      if (id && providerPluginId) {
        return { source: 'cloud', id, providerPluginId };
      }
    }
    return { source: 'cloud', id: body };
  }
  return { source: 'local', id: trimmed };
}

export function formatInlineDatasetToken(
  datasetId: string,
  displayName: string,
  providerPluginId?: string,
): string {
  const safeRef = formatInlineDatasetRef(datasetId, providerPluginId);
  return `@[${sanitizeInlineLabel(displayName, safeRef)}](dataset:${safeRef})`;
}

export function formatInlineWorkbenchToken(refId: string, name: string): string {
  const safeRef = refId.trim().replace(/[)\s]/g, '');
  return `@[${sanitizeInlineLabel(name, safeRef)}](workbench:${safeRef})`;
}

export function formatInlineUserToken(userId: string, name: string): string {
  const safeRef = userId.trim().replace(/[)\s@]/g, '');
  if (!safeRef) return name;
  return `@[${sanitizeInlineLabel(name, safeRef)}](user:${safeRef})`;
}

export function formatInlineResourceToken(refId: string, label: string): string {
  const safeRef = refId.trim().replace(/[)\s]/g, '');
  if (!safeRef) return label;
  return `@[${sanitizeInlineLabel(label, safeRef)}](resource:${safeRef})`;
}

export function formatInlineEntityToken(
  kind: InlinePromptEntity['kind'],
  id: string,
  label: string,
): string {
  if (kind === 'workbench') return formatInlineWorkbenchToken(id, label);
  if (kind === 'user') return formatInlineUserToken(id, label);
  if (kind === 'resource') return formatInlineResourceToken(id, label);
  return formatInlineDatasetToken(id, label);
}

export function parseInlinePromptTokens(text: string): InlineTextSegment[] {
  if (!text) return [];
  const regex = new RegExp(INLINE_ENTITY_TOKEN_SOURCE, 'g');
  const segments: InlineTextSegment[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > cursor) {
      segments.push({ type: 'text', text: text.slice(cursor, match.index) });
    }
    const label = match[1]?.trim() ?? '';
    const kind = parseInlineEntityKind(match[2]);
    const id = match[3]?.trim() ?? '';
    if (id && label) {
      segments.push({ type: 'entity', entity: { kind, id, label } });
    } else {
      segments.push({ type: 'text', text: match[0] });
    }
    cursor = regex.lastIndex;
  }
  if (cursor < text.length) {
    segments.push({ type: 'text', text: text.slice(cursor) });
  }
  return segments;
}

export function parseInlineDatasetTokens(text: string): InlineTextSegment[] {
  return parseInlinePromptTokens(text);
}

export function extractInlineDatasetIds(text: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const seg of parseInlinePromptTokens(text)) {
    if (seg.type !== 'entity' || seg.entity.kind !== 'dataset') continue;
    if (seen.has(seg.entity.id)) continue;
    seen.add(seg.entity.id);
    ids.push(seg.entity.id);
  }
  return ids;
}

export function extractInlineWorkbenchRefIds(text: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const seg of parseInlinePromptTokens(text)) {
    if (seg.type !== 'entity' || seg.entity.kind !== 'workbench') continue;
    if (seen.has(seg.entity.id)) continue;
    seen.add(seg.entity.id);
    ids.push(seg.entity.id);
  }
  return ids;
}

export function extractInlineResourceRefIds(text: string): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const seg of parseInlinePromptTokens(text)) {
    if (seg.type !== 'entity' || seg.entity.kind !== 'resource') continue;
    if (seen.has(seg.entity.id)) continue;
    seen.add(seg.entity.id);
    ids.push(seg.entity.id);
  }
  return ids;
}

export function stripInlinePromptTokens(text: string): string {
  return parseInlinePromptTokens(text)
    .map((seg) => (seg.type === 'entity' ? seg.entity.label : seg.text))
    .join('');
}

export function formatInlineDatasetPlainText(text: string): string {
  return parseInlinePromptTokens(text)
    .map((seg) => (seg.type === 'entity' ? `@${seg.entity.label}` : seg.text))
    .join('');
}

export function stripInlineDatasetTokens(text: string): string {
  return stripInlinePromptTokens(text);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatInlineDatasetHtml(text: string): string | undefined {
  if (!hasInlineDatasetToken(text)) return undefined;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  return lines
    .map((line) => {
      const inner = parseInlinePromptTokens(line)
        .map((seg) =>
          seg.type === 'entity'
            ? `<span data-inline-entity="${seg.entity.kind}" data-entity-id="${escapeHtml(seg.entity.id)}" data-entity-label="${escapeHtml(seg.entity.label)}" contenteditable="false">@${escapeHtml(seg.entity.label)}</span>`
            : escapeHtml(seg.text),
        )
        .join('');
      return `<p>${inner}</p>`;
    })
    .join('');
}

const HTML_BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);

export function parseInlineDatasetHtml(html: string): string | null {
  if (!html || !html.includes('data-inline-entity') || typeof DOMParser === 'undefined') {
    return null;
  }

  let fragment = html;
  const startToken = '<!--StartFragment-->';
  const endToken = '<!--EndFragment-->';
  const startIdx = fragment.indexOf(startToken);
  const endIdx = fragment.indexOf(endToken);
  if (startIdx >= 0 && endIdx > startIdx) {
    fragment = fragment.slice(startIdx + startToken.length, endIdx);
  }

  const doc = new DOMParser().parseFromString(fragment, 'text/html');
  if (!doc?.body) return null;

  let foundEntity = false;

  const isOnlyEmptyLineBreak = (el: Element): boolean => {
    const nonEmpty = Array.from(el.childNodes).filter(
      (child) => !(child.nodeType === 3 && (child.textContent ?? '') === ''),
    );
    return nonEmpty.length === 1 && nonEmpty[0]!.nodeType === 1 && (nonEmpty[0] as Element).tagName === 'BR';
  };

  const serializeChildren = (container: Node): string => {
    const childNodes = Array.from(container.childNodes);
    const hasBlockChild = childNodes.some(
      (child) => child.nodeType === 1 && HTML_BLOCK_TAGS.has((child as Element).tagName),
    );

    if (!hasBlockChild) {
      let out = '';
      for (const child of childNodes) {
        out += serializeNode(child);
      }
      return out;
    }

    const blocks: string[] = [];
    let inlineBuffer = '';
    const flushInline = () => {
      if (inlineBuffer.length > 0) {
        blocks.push(inlineBuffer);
        inlineBuffer = '';
      }
    };

    for (const child of childNodes) {
      if (child.nodeType === 1 && HTML_BLOCK_TAGS.has((child as Element).tagName)) {
        flushInline();
        blocks.push(serializeNode(child));
      } else if (child.nodeType === 3) {
        const text = (child.textContent ?? '').replace(/\r\n?/g, '\n');
        // Ignore pretty-printed whitespace between sibling block elements.
        if (/^\s*$/.test(text)) continue;
        inlineBuffer += text;
      } else {
        inlineBuffer += serializeNode(child);
      }
    }
    flushInline();
    return blocks.join('\n');
  };

  const serializeNode = (node: Node): string => {
    if (node.nodeType === 3) {
      return (node.textContent ?? '').replace(/\r\n?/g, '\n');
    }
    if (node.nodeType !== 1) return '';
    const el = node as Element;
    if (el.hasAttribute('data-inline-entity')) {
      const kind = parseInlineEntityKind(el.getAttribute('data-inline-entity'));
      const id = (el.getAttribute('data-entity-id') ?? '').trim();
      const attrLabel = (el.getAttribute('data-entity-label') ?? '').trim();
      const fallbackLabel = (el.textContent ?? '').trim().replace(/^@/, '').trim();
      const label = attrLabel || fallbackLabel || id;
      if (id) {
        foundEntity = true;
        return formatInlineEntityToken(kind, id, label);
      }
    }
    if (el.tagName === 'BR') {
      return '\n';
    }
    if (HTML_BLOCK_TAGS.has(el.tagName) && isOnlyEmptyLineBreak(el)) {
      return '';
    }
    return serializeChildren(el);
  };

  const result = serializeChildren(doc.body);
  return foundEntity ? result : null;
}

export function hasInlineDatasetToken(text: string): boolean {
  return new RegExp(INLINE_ENTITY_TOKEN_SOURCE).test(text);
}

/**
 * Detects an active `@query` mention token directly before `caretIndex`.
 * Ignores email-like tokens such as `user@example.com`.
 */
export function detectActiveMention(text: string, caretIndex: number): ActiveMentionMatch | null {
  const safeCaret = Math.max(0, Math.min(text.length, caretIndex));
  const minLookback = Math.max(0, safeCaret - 48);

  for (let i = safeCaret - 1; i >= minLookback; i -= 1) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      return null;
    }
    if (ch === '@') {
      if (i > 0 && !MENTION_BOUNDARY_RE.test(text[i - 1]!)) {
        return null;
      }
      return {
        startIndex: i,
        endIndex: safeCaret,
        query: text.slice(i + 1, safeCaret),
      };
    }
  }
  return null;
}

function getDatasetMatchRank(item: WorkbenchDatasetCatalogItem, q: string): number {
  const name = item.displayName.toLowerCase();
  const id = item.datasetId.toLowerCase();
  if (name === q || id === q) return 0;
  if (name.startsWith(q) || id.startsWith(q)) return 1;
  if (name.includes(q) || id.includes(q)) return 2;
  if (
    item.description.toLowerCase().includes(q) ||
    item.providerName?.toLowerCase().includes(q) ||
    item.providerOrganizationName?.toLowerCase().includes(q) ||
    item.fields.some(
      (field) => field.name.toLowerCase().includes(q) || field.label.toLowerCase().includes(q),
    )
  ) {
    return 3;
  }
  return -1;
}

/**
 * Filters datasets case-insensitively across display name, dataset_id, description,
 * provider display name / organization name, and field names/labels, ranking exact/prefix
 * displayName/datasetId hits ahead of description/field matches while keeping each provider group contiguous.
 */
export function filterDatasetsByQuery(
  datasets: WorkbenchDatasetCatalogItem[],
  query: string,
): WorkbenchDatasetCatalogItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return datasets;
  const groups = new Map<string, Array<{ item: WorkbenchDatasetCatalogItem; rank: number; index: number }>>();
  datasets.forEach((item, index) => {
    const rank = getDatasetMatchRank(item, q);
    if (rank < 0) return;
    const providerKey = item.providerPluginId || '';
    const bucket = groups.get(providerKey);
    if (bucket) {
      bucket.push({ item, rank, index });
    } else {
      groups.set(providerKey, [{ item, rank, index }]);
    }
  });
  const sorted: WorkbenchDatasetCatalogItem[] = [];
  for (const bucket of groups.values()) {
    bucket.sort((a, b) => a.rank - b.rank || a.index - b.index);
    for (const entry of bucket) {
      sorted.push(entry.item);
    }
  }
  return sorted;
}

export function resolveMentionProviders(
  catalog: WorkbenchDatasetCatalogResult | null,
): WorkbenchDatasetCatalogProvider[] {
  if (!catalog) return [];
  if (Array.isArray(catalog.providers) && catalog.providers.length > 0) {
    return catalog.providers;
  }
  const map = new Map<string, WorkbenchDatasetCatalogProvider>();
  for (const item of catalog.datasets ?? []) {
    const key = item.providerPluginId || '__default__';
    const existing = map.get(key);
    if (existing) {
      existing.datasetCount += 1;
      continue;
    }
    map.set(key, {
      pluginId: key,
      displayName: item.providerName || item.factoryName || catalog.factoryName || key,
      ...(item.providerOrganizationId ? { organizationId: item.providerOrganizationId } : {}),
      ...(item.providerOrganizationName ? { organizationName: item.providerOrganizationName } : {}),
      datasetCount: 1,
    });
  }
  return Array.from(map.values());
}

export function filterDatasetsForMention(
  datasets: WorkbenchDatasetCatalogItem[],
  query: string,
  providerPluginId?: string | null,
): WorkbenchDatasetCatalogItem[] {
  const scoped = providerPluginId
    ? datasets.filter((item) => item.providerPluginId === providerPluginId)
    : datasets;
  return filterDatasetsByQuery(scoped, query);
}

export function datasetItemToAttachment(
  item: WorkbenchDatasetCatalogItem,
): Extract<WorkbenchBuildAttachment, { kind: 'dataset' }> {
  return {
    kind: 'dataset',
    datasetId: item.datasetId,
    displayName: item.displayName,
    ...(item.providerPluginId ? { providerPluginId: item.providerPluginId } : {}),
    ...(item.providerName ? { providerName: item.providerName } : {}),
    ...(item.description ? { description: item.description } : {}),
    ...(item.sourceKind ? { sourceKind: item.sourceKind } : {}),
    ...(item.collectionScope ? { collectionScope: item.collectionScope } : {}),
    ...(item.managedOperations?.length ? { managedOperations: item.managedOperations } : {}),
    cachePolicy: item.cachePolicy,
    operations: item.operations,
    fields: item.fields.slice(0, 200).map((f) => ({
      name: f.name,
      label: f.label,
      type: f.type,
      ...(f.filterable !== undefined ? { filterable: f.filterable } : {}),
      ...(f.sortable !== undefined ? { sortable: f.sortable } : {}),
      ...(f.masked !== undefined ? { masked: f.masked } : {}),
      ...(f.enum_values?.length ? { enum_values: f.enum_values } : {}),
    })),
    ...(item.relations?.length
      ? {
          relations: item.relations.slice(0, 40).map((r) => ({
            from_dataset_id: r.from_dataset_id,
            from_field: r.from_field,
            to_dataset_id: r.to_dataset_id,
            to_field: r.to_field,
            cardinality: r.cardinality,
            label: r.label,
            ...(r.description ? { description: r.description } : {}),
          })),
        }
      : {}),
  };
}

export function formatDatasetTooltip(item: WorkbenchDatasetCatalogItem, t?: TFunction): string {
  const sampleFields = item.fields
    .slice(0, 5)
    .map((f) => `${f.label || f.name}(${f.name})`)
    .join('、');
  const joinedRelations = item.relations
    ?.slice(0, 3)
    .map((r) => `${r.from_dataset_id}.${r.from_field} -> ${r.to_dataset_id}.${r.to_field}`)
    .join('; ');
  const relationSummary = item.relations?.length
    ? (t
        ? `${t('workbench.mention.relationsPrefix', {
            items: joinedRelations,
            defaultValue: `关联: ${joinedRelations}`,
          })}${
            item.relations.length > 3
              ? t('workbench.mention.relationsMore', {
                  count: item.relations.length,
                  defaultValue: ` 等 ${item.relations.length} 条`,
                })
              : ''
          }`
        : `关联: ${joinedRelations}${item.relations.length > 3 ? ` 等 ${item.relations.length} 条` : ''}`)
    : '';
  const fieldSummary = sampleFields
    ? (t
        ? `${t('workbench.mention.fieldsPrefix', {
            items: sampleFields,
            defaultValue: `字段: ${sampleFields}`,
          })}${
            item.fields.length > 5
              ? t('workbench.mention.fieldsMore', {
                  count: item.fields.length,
                  defaultValue: ` 等 ${item.fields.length} 个`,
                })
              : ''
          }`
        : `字段: ${sampleFields}${item.fields.length > 5 ? ` 等 ${item.fields.length} 个` : ''}`)
    : '';
  const providerLabel = item.providerName
    ? item.providerOrganizationName &&
      !item.providerName.toLocaleLowerCase().includes(item.providerOrganizationName.toLocaleLowerCase())
      ? `${item.providerName} (${item.providerOrganizationName})`
      : item.providerName
    : '';
  const providerSummary = providerLabel
    ? t
      ? t('workbench.mention.providerSourcePrefix', {
          name: providerLabel,
          defaultValue: `来源: ${providerLabel}`,
        })
      : `来源: ${providerLabel}`
    : '';
  return [
    `${item.displayName} (${item.datasetId})`,
    providerSummary,
    item.description || '',
    fieldSummary,
    relationSummary,
  ]
    .filter(Boolean)
    .join('\n');
}

function getWorkbenchMatchRank(item: WorkbenchMentionCandidate, q: string): number {
  const name = item.name.toLowerCase();
  const ref = item.refId.toLowerCase();
  const appId = item.appId?.toLowerCase() ?? '';
  if (name === q || ref === q || appId === q) return 0;
  if (name.startsWith(q) || appId.startsWith(q)) return 1;
  if (name.includes(q) || appId.includes(q)) return 2;
  if (
    item.description?.toLowerCase().includes(q) ||
    item.ownerDisplayName?.toLowerCase().includes(q)
  ) {
    return 3;
  }
  return -1;
}

export function buildWorkbenchMentionCandidates(input: {
  localApps?: readonly WorkbenchMentionLocalAppEntry[];
  cloudOwned?: readonly CloudWorkbenchMentionSummary[];
  cloudShared?: readonly CloudWorkbenchMentionSummary[];
  cloudProviderPluginId?: string | null;
  excludeAppId?: string | null;
}): WorkbenchMentionCandidate[] {
  const localApps = input.localApps ?? [];
  const cloudOwned = input.cloudOwned ?? [];
  const cloudShared = input.cloudShared ?? [];
  const excludeAppId = input.excludeAppId?.trim() || '';
  const defaultProviderId = input.cloudProviderPluginId?.trim() || undefined;

  const cloudMetaById = new Map<string, { item: CloudWorkbenchMentionSummary; isOwned: boolean }>();
  for (const item of cloudOwned) {
    if (item?.id) cloudMetaById.set(item.id, { item, isOwned: true });
  }
  for (const item of cloudShared) {
    if (item?.id && !cloudMetaById.has(item.id)) {
      cloudMetaById.set(item.id, { item, isOwned: false });
    }
  }

  const boundCloudIds = new Set<string>();
  const excludedEntry = excludeAppId
    ? localApps.find((app) => app.id === excludeAppId)
    : undefined;
  if (excludedEntry?.cloud?.workbenchId) {
    boundCloudIds.add(excludedEntry.cloud.workbenchId);
  }

  const candidates: WorkbenchMentionCandidate[] = [];
  for (const app of localApps) {
    if (!app?.id) continue;
    if (app.cloud?.workbenchId) {
      boundCloudIds.add(app.cloud.workbenchId);
    }
    if (excludeAppId && app.id === excludeAppId) continue;

    const cloudMeta = app.cloud?.workbenchId ? cloudMetaById.get(app.cloud.workbenchId) : undefined;
    const permission: 'owner' | 'allow_fork' | 'view_only' =
      app.cloud?.role === 'shared'
        ? app.cloud.permission === 'allow_fork'
          ? 'allow_fork'
          : 'view_only'
        : 'owner';
    const providerPluginId = app.cloud?.providerPluginId || defaultProviderId;
    const refId = formatInlineWorkbenchRef('local', app.id);

    candidates.push({
      refId,
      source: 'local',
      appId: app.id,
      ...(app.cloud?.workbenchId ? { cloudWorkbenchId: app.cloud.workbenchId } : {}),
      ...(providerPluginId ? { providerPluginId } : {}),
      name: app.name || cloudMeta?.item.title || app.id,
      ...(app.description || cloudMeta?.item.description
        ? { description: app.description || cloudMeta?.item.description }
        : {}),
      ...(app.icon ? { icon: app.icon } : {}),
      permission,
      ...(cloudMeta?.item.owner_display_name || cloudMeta?.item.owner_username
        ? { ownerDisplayName: cloudMeta.item.owner_display_name || cloudMeta.item.owner_username }
        : {}),
      isCloudOnly: false,
    });
  }

  const appendCloudCandidate = (item: CloudWorkbenchMentionSummary, isOwned: boolean) => {
    if (!item?.id || boundCloudIds.has(item.id)) return;
    if (
      item.status === 'draft' ||
      item.status === 'archived' ||
      (typeof item.head_seq === 'number' && item.head_seq <= 0)
    ) {
      return;
    }
    boundCloudIds.add(item.id);
    const permission: 'owner' | 'allow_fork' | 'view_only' =
      isOwned || item.access?.role === 'owner' || item.access?.permission === 'owner'
        ? 'owner'
        : item.access?.permission === 'allow_fork' || item.public_access === 'collaborate'
          ? 'allow_fork'
          : 'view_only';
    const refId = formatInlineWorkbenchRef('cloud', item.id, defaultProviderId);
    candidates.push({
      refId,
      source: 'cloud',
      cloudWorkbenchId: item.id,
      ...(defaultProviderId ? { providerPluginId: defaultProviderId } : {}),
      name: item.title || item.id,
      ...(item.description ? { description: item.description } : {}),
      permission,
      ...(item.owner_display_name || item.owner_username
        ? { ownerDisplayName: item.owner_display_name || item.owner_username }
        : {}),
      isCloudOnly: true,
    });
  };

  for (const item of cloudOwned) appendCloudCandidate(item, true);
  for (const item of cloudShared) appendCloudCandidate(item, false);

  candidates.sort((a, b) => {
    const score = (c: WorkbenchMentionCandidate) =>
      c.permission === 'owner' ? (c.isCloudOnly ? 1 : 0) : c.permission === 'allow_fork' ? 2 : 3;
    return score(a) - score(b);
  });

  return candidates;
}

export function filterWorkbenchesForMention(
  items: WorkbenchMentionCandidate[],
  query: string,
): WorkbenchMentionCandidate[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;
  return items
    .map((item, index) => ({ item, rank: getWorkbenchMatchRank(item, q), index }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.item);
}

export function workbenchCandidateToAttachment(
  item: WorkbenchMentionCandidate,
): Extract<WorkbenchBuildAttachment, { kind: 'workbench' }> {
  return {
    kind: 'workbench',
    source: item.source,
    refId: item.refId,
    ...(item.appId ? { appId: item.appId } : {}),
    ...(item.cloudWorkbenchId ? { cloudWorkbenchId: item.cloudWorkbenchId } : {}),
    ...(item.providerPluginId ? { providerPluginId: item.providerPluginId } : {}),
    name: item.name,
    ...(item.description ? { description: item.description } : {}),
    ...(item.icon ? { icon: item.icon } : {}),
    permission: item.permission,
  };
}

function getResourceMatchRank(item: WorkbenchMentionSourceItem, q: string): number {
  const label = item.label.toLowerCase();
  const subtitle = item.subtitle?.toLowerCase() ?? '';
  const itemId = item.itemId.toLowerCase();
  if (label === q || itemId === q) return 0;
  if (label.startsWith(q)) return 1;
  if (label.includes(q)) return 2;
  if (subtitle.includes(q) || itemId.includes(q) || item.description?.toLowerCase().includes(q)) return 3;
  return -1;
}

export function filterMentionSourceItems(
  items: readonly WorkbenchMentionSourceItem[],
  query: string,
): WorkbenchMentionSourceItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...items];
  return items
    .map((item, index) => ({ item, rank: getResourceMatchRank(item, q), index }))
    .filter((entry) => entry.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.item);
}

export function resourceItemToAttachment(
  item: WorkbenchMentionSourceItem,
): Extract<WorkbenchBuildAttachment, { kind: 'resource' }> {
  const refId = formatInlineResourceRef(item.sourceKey, item.itemId);
  return {
    kind: 'resource',
    refId,
    sourceKey: item.sourceKey,
    providerPluginId: item.providerPluginId,
    providerName: item.providerName,
    tabLabel: item.tabLabel,
    itemId: item.itemId,
    label: item.label,
    ...(item.subtitle ? { subtitle: item.subtitle } : {}),
    ...(item.description ? { description: item.description } : {}),
    ...(item.uri ? { uri: item.uri } : {}),
  };
}

export function formatResourceTooltip(item: WorkbenchMentionSourceItem): string {
  return [
    `${item.label} · ${item.tabLabel || item.providerName}`,
    item.subtitle || '',
    item.description || '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function formatWorkbenchTooltip(
  item: WorkbenchMentionCandidate,
  mode: 'build' | 'copilot',
  t?: TFunction,
): string {
  const permLabel =
    mode === 'copilot'
      ? t?.('workbench.mention.badgeDataAndApi', '数据与能力') ?? '数据与能力'
      : item.permission === 'owner'
        ? t?.('workbench.mention.badgeOwner', '我的') ?? '我的'
        : item.permission === 'allow_fork'
          ? t?.('workbench.mention.badgeAllowFork', '可引用源码') ?? '可引用源码'
          : t?.('workbench.mention.badgeViewOnly', '仅数据与能力') ?? '仅数据与能力';
  const ownerLine = item.ownerDisplayName
    ? t?.('workbench.mention.workbenchOwnerPrefix', {
        name: item.ownerDisplayName,
        defaultValue: `作者: ${item.ownerDisplayName}`,
      }) ?? `作者: ${item.ownerDisplayName}`
    : '';
  return [
    `${item.name} · ${permLabel}`,
    ownerLine,
    item.description || '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function deriveWorkbenchInitialAppName(prompt: string, fallback = '新微应用'): string {
  const withoutTokens = stripInlinePromptTokens(prompt)
    .replace(/^\/plan\s+/i, '')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const quotedTitle = withoutTokens.match(/「([^」]{2,18})」/)?.[1]?.trim();
  if (quotedTitle) {
    return quotedTitle;
  }
  let cleaned = withoutTokens;
  const prefixRe =
    /^(?:请|帮我|给我|帮忙|把|将|基于|参考|结合|融合|做一个|构建一个|创建一个|build\s+a\s+|create\s+a\s+)\s*/i;
  for (let i = 0; i < 4; i += 1) {
    const next = cleaned.replace(prefixRe, '').trim();
    if (next === cleaned) break;
    cleaned = next;
  }
  const short = cleaned.slice(0, 18).trim();
  return short || fallback;
}
